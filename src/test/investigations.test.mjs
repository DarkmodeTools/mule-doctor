import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Investigations } from "../../dist/investigations/service.js";
import { facts, validate } from "../../dist/investigations/model.js";
import { OperatorConsoleServer } from "../../dist/operatorConsole/server.js";
import { dashboardFor } from "../../dist/operatorConsole/soakRoutes.js";
const evidence = {
  stage: "verification",
  cycle: 2,
  elapsedMs: 1500,
  actualSha256: "a".repeat(64),
  secret: "do-not-share",
};
const valid = {
  severity: "P0",
  code: "integrity",
  evidence: "latest",
  nextCheck: "payload",
  alternative: "progress",
};
async function setup(t, opts = {}) {
  const root = await mkdtemp(join(tmpdir(), "dashboard-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const service = new Investigations(root, opts);
  const row = await service.store.record("integrity", ["receiver"], evidence);
  const run = {
    id: "first",
    status: "running",
    sampleMs: 1000,
    startedAt: new Date(0).toISOString(),
  };
  await writeFile(join(root, "soak.json"), JSON.stringify(run));
  return { root, service, row };
}
test("the incident schema forbids arbitrary text, severity changes, new facts and invalid citations", async (t) => {
  const { row } = await setup(t);
  const f = facts(row);
  assert.ok(!JSON.stringify(f).includes("receiver"));
  assert.ok(!JSON.stringify(f).includes("do-not-share"));
  for (const value of [
    "Healthy.",
    null,
    { ...valid, severity: "P3" },
    { ...valid, state: "verified" },
    { ...valid, nextCheck: "restart" },
    { ...valid, alternative: "payload" },
    { ...valid, evidence: "fake" },
    { ...valid, code: "setup" },
  ])
    assert.throws(() => validate(f, JSON.stringify(value)));
  assert.match(validate(f, JSON.stringify(valid)).nextCheck, /hashes/);
});
test("invalid output cannot change an incident or leak through the audit", async (t) => {
  const { service, row } = await setup(t, {
    model: { name: "fake", ask: async () => ({ raw: "Healthy. do-not-share" }) },
  });
  const audit = await service.investigate(row.id, 1);
  assert.equal(audit.outcome, "rejected");
  assert.deepEqual((await service.store.list())[0], row);
  assert.ok(!JSON.stringify(await service.history()).includes("do-not-share"));
  await assert.rejects(service.investigate(row.id, 1), { statusCode: 429 });
});
test("new evidence invalidates an in-flight response", async (t) => {
  const { service, row } = await setup(t, {
    model: {
      name: "fake",
      ask: async () => {
        await service.store.record("integrity", ["receiver"], evidence);
        return { raw: JSON.stringify(valid) };
      },
    },
  });
  const audit = await service.investigate(row.id, 1);
  assert.equal(audit.outcome, "stale");
  assert.equal(audit.advice, undefined);
});
test("automatic alerts and investigations deduplicate across scans and restarts", async (t) => {
  let sent = 0,
    asked = 0;
  const opts = {
    auto: true,
    notify: async () => {
      sent++;
    },
    model: {
      name: "fake",
      ask: async () => {
        asked++;
        return { raw: JSON.stringify(valid), tokens: 23 };
      },
    },
  };
  const { root, service, row } = await setup(t, opts);
  await service.scan();
  await new Investigations(root, opts).scan();
  assert.equal(asked, 1);
  assert.equal(sent, 1);
  assert.equal((await service.history())[0].tokens, 23);
  assert.equal((await service.history())[0].outcome, "accepted");
  await service.store.review(row.id, "acknowledge", "issue-1", 1);
  await service.store.review(row.id, "resolve", "fix-1", 1);
  await service.store.record("integrity", ["receiver"], evidence);
  await new Investigations(root, opts).scan();
  assert.equal(asked, 2);
  assert.equal(sent, 2);
});
test("dashboard defaults to local review, rejects cross-origin, stale and out-of-order commands", async (t) => {
  const { root, row } = await setup(t);
  const dashboard = dashboardFor(root, {});
  assert.equal(dashboard.enabled, false);
  assert.throws(() => dashboardFor(root, { MULE_DOCTOR_TRIAGE_MODEL: "auto" }));
  const options = {
    port: 0,
    dashboard,
    dashboardOnly: true,
    getAppLogs: () => [],
    llmLogDir: "",
    proposalDir: "",
    rustMuleLogPath: "",
  };
  assert.throws(() => new OperatorConsoleServer(options), /authentication/);
  const server = new OperatorConsoleServer({ ...options, authToken: "test-secret" });
  await server.start();
  t.after(() => server.stop());
  const base = server.publicAddress(),
    url = base + "/api/soak";
  const headers = { authorization: "Bearer test-secret", "content-type": "application/json" };
  assert.equal((await fetch(url)).status, 401);
  assert.equal((await fetch(base + "/api/health", { headers })).status, 404);
  assert.match(await (await fetch(base, { headers })).text(), /Soak dashboard/);
  const data = await (await fetch(url, { headers })).json();
  assert.equal(data.stale, true);
  assert.equal(data.incidents.length, 1);
  const review = (action, occurrences = 1, origin = base) =>
    fetch(url, {
      method: "POST",
      headers: { ...headers, origin },
      body: JSON.stringify({ action, occurrences, id: row.id, reference: "test-1" }),
    });
  assert.equal((await review("acknowledge", 1, "https://example.org")).status, 403);
  assert.equal((await review("investigate")).status, 409);
  assert.equal((await review("verify")).status, 409);
  assert.equal((await review("acknowledge", 2)).status, 409);
  assert.equal((await review("acknowledge")).status, 200);
  assert.equal(
    JSON.parse(await readFile(join(root, "incidents.json"), "utf8")).incidents[0].state,
    "acknowledged",
  );
});

test("only relevant samples can support a telemetry citation and raw fields stay private", async (t) => {
  const { row } = await setup(t);
  const sample = {
    cycle: 2,
    elapsedMs: 1000,
    clients: [
      { id: "receiver", peers: 4, pid: 1722, token: "private", running: true, ready: true },
      { id: "other", peers: 99 },
    ],
  };
  const f = facts(row, [sample, { ...sample, cycle: 1 }, { ...sample, elapsedMs: 2000 }]);
  const reply = JSON.stringify({ ...valid, evidence: "telemetry" });
  assert.throws(() => validate(facts(row), reply));
  assert.deepEqual(validate(f, reply).context, [
    { elapsedMs: 1000, clients: [{ peers: 4, running: true, ready: true }] },
  ]);
});
