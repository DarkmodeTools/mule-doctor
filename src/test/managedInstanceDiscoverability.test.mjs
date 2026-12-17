import { HttpError } from "../../dist/api/rustMuleClientShared.js";
import { republishCooldown, failureDetails } from "../../dist/soak/kadEvidence.js";
import test from "node:test";
import assert from "node:assert/strict";
import { ManagedInstanceDiscoverabilityService } from "../../dist/instances/managedInstanceDiscoverability.js";

const id = "f".repeat(32);
const token = "md112233";
const fixture = { token, fileName: token + ".txt", sizeBytes: 64 };
const hit = { filename: fixture.fileName, file_size: 64, origin: "network", file_id_hex: id };
const options = {
  publisherInstanceId: "publisher",
  searcherInstanceId: "searcher",
  pollIntervalMs: 100,
  timeoutMs: 2000,
};

function setup({
  hits = [hit],
  nested = false,
  fail = false,
  absent = false,
  staleAck = false,
  rejectPublish = false,
} = {}) {
  const calls = [],
    dispatches = [];
  let action,
    waited = false;
  const client = {
    async loadToken() {},
    async getReadiness() {
      return { ready: true, statusReady: true, searchesReady: true };
    },
    async getSearches() {
      return {
        searches: [{ keyword_label: staleAck ? "previous" : token, got_publish_ack: true }],
      };
    },
    async getPeers() {
      return [{ id: "peer" }];
    },
    async getSharedActions() {
      if (action === "reindex" && !waited) {
        waited = true;
        calls.push("running");
        return { actions: [{ action, state: "running" }] };
      }
      calls.push(action + "-done");
      return {
        actions: [
          { action, state: fail ? "failed" : "succeeded", failed_total: 0, queued_total: 1 },
        ],
      };
    },
    async startKeywordSearch({ query }) {
      assert.equal(query, token);
      calls.push("search");
      return { keyword_id_hex: id };
    },
    async getSearchDetail(searchId) {
      assert.equal(searchId, id);
      return { search: { state: "complete" }, hits };
    },
  };
  const diagnostics = {
    async getInstanceRecord(id) {
      return { id };
    },
    getClientForInstance() {
      return client;
    },
  };
  const sharing = {
    async getOverview() {
      const file = nested
        ? { identity: { file_id_hex: id, file_name: fixture.fileName, file_size: 64 } }
        : { file_name: fixture.fileName, file_size: 64, file_hash_md4_hex: id };
      return {
        files: absent || !waited ? [] : [file],
        actions: rejectPublish
          ? [
              {
                action: "republish_sources",
                cooldown_until_unix_secs: Math.floor(Date.now() / 1000) + 250,
                last_error: "private",
              },
            ]
          : [],
        downloads: [],
      };
    },
    async ensureFixture(_id, params) {
      assert.equal(params.fresh, true);
      return fixture;
    },
    async triggerReindex() {
      calls.push((action = "reindex"));
    },
    async triggerRepublishSources() {
      if (rejectPublish) throw new HttpError("POST", "private", 429);
      calls.push((action = "republish_sources"));
    },
    async triggerRepublishKeywords() {
      calls.push((action = "republish_keywords"));
    },
  };
  const service = new ManagedInstanceDiscoverabilityService(diagnostics, sharing, {
    async appendControlledDiscoverabilityDispatch(record) {
      dispatches.push(record);
    },
  });
  return { calls, dispatches, service };
}

test("waits for each action, snapshots flat metadata and records the dispatch", async () => {
  const { service, calls, dispatches } = setup({ hits: [{ ...hit, origin: "local" }, hit] });
  const result = await service.runControlledCheck(options);
  assert.deepEqual(calls, [
    "reindex",
    "running",
    "reindex-done",
    "republish_sources",
    "republish_sources-done",
    "republish_keywords",
    "republish_keywords-done",
    "search",
  ]);
  assert.equal(result.outcome, "found");
  assert.equal(result.resultCount, 1);
  assert.equal(result.publisherSharedBefore.file, undefined);
  assert.equal(result.publisherSharedAfter.file.file_hash_md4_hex, id);
  assert.equal(dispatches.length, 1);
  assert.equal(dispatches[0].query, token);
  assert.equal(dispatches[0].publisherInstanceId, "publisher");
  assert.equal(dispatches[0].searcherInstanceId, "searcher");
});

test("nested publisher identity remains supported", async () => {
  const { service } = setup({ nested: true });
  assert.equal((await service.runControlledCheck(options)).outcome, "found");
});

test("local, unrelated, wrong-size, wrong-name and unclassified hits do not pass", async () => {
  const { service } = setup({
    hits: [
      { ...hit, origin: "local" },
      { ...hit, origin: undefined },
      { ...hit, file_id_hex: "0".repeat(32) },
      { ...hit, file_size: 1 },
      { ...hit, filename: "other.bin" },
    ],
  });
  const result = await service.runControlledCheck(options);
  assert.equal(result.outcome, "completed_empty");
  assert.equal(result.resultCount, 0);
  assert.equal(result.states[0].hits, 0);
});

test("rejects missing files, failed work and self-discovery before publication", async () => {
  for (const config of [{ absent: true }, { fail: true }]) {
    const { service, calls } = setup(config);
    await assert.rejects(service.runControlledCheck(options), /fixture|action/);
    assert.ok(!calls.includes("republish_sources"));
  }
  const { service, calls } = setup();
  await assert.rejects(
    service.runControlledCheck({ ...options, searcherInstanceId: "publisher" }),
    /distinct/,
  );
  assert.equal(calls.length, 0);
});

test("an acknowledgement for another keyword cannot trigger a search", async () => {
  const { service, calls } = setup({ staleAck: true });
  const events = [];
  await assert.rejects(
    service.runControlledCheck({
      ...options,
      timeoutMs: 1000,
      trace: (point) => events.push(point),
    }),
    /timed out/,
  );
  assert.equal(events.at(-1).event, "preparation_timeout");
  assert.equal(
    events.some((p) => p.event === "dispatch"),
    false,
  );
  assert.ok(events.some((p) => p.event === "publication" && p.keywordAck === false));
  assert.ok(calls.includes("republish_keywords-done"));
  assert.ok(!calls.includes("search"));
});

test("a cooldown needs a rejected republish and a live deadline and never records the URL", async () => {
  const { service, calls } = setup({ rejectPublish: true });
  const events = [];
  await assert.rejects(
    service.runControlledCheck({ ...options, trace: (p) => events.push(p) }),
    (err) => {
      assert.deepEqual(failureDetails(err, false, false), { kind: "http", status: 429 });
      return err instanceof HttpError;
    },
  );
  const last = events.at(-1);
  assert.equal(last.event, "action_error");
  assert.equal(last.action, "republish_sources");
  assert.ok(republishCooldown(last) > 0);
  for (const change of [
    { action: "reindex" },
    { httpStatus: 409 },
    { cooldownRemainingSecs: 0 },
    { cooldownRemainingSecs: undefined },
  ])
    assert.equal(republishCooldown({ ...last, ...change }), undefined);
  assert.ok(!JSON.stringify(events).includes("private"));
  assert.ok(!calls.includes("search"));
});
