import test from "node:test";
import assert from "node:assert/strict";
import { parseOptions } from "../../dist/soak/options.js";
import { freshVector } from "../../dist/soak/workload.js";
import { timeline, kadStatus, distanceOrder } from "../../dist/soak/kadEvidence.js";
import { classifyHits, keywordId } from "../../dist/instances/discoveryTrace.js";
import { generate } from "../../dist/harness/vectors.js";

const args = ["--binary", process.execPath, "--work", "kad-test"];
const options = (name, ...extra) => parseOptions([...args, "--kad-case", name, ...extra]);
const forward = { publisher: "publisher", searcher: "searcher" };
const reverse = { publisher: "searcher", searcher: "publisher" };
const other = { publisher: "peer1", searcher: "peer2" };

test("KAD controls change only the selected factors and keep each payload fresh", async () => {
  const plain = parseOptions(args);
  assert.equal(plain.schedule, undefined);
  assert.equal(plain.interval, 600000);
  assert.equal((await freshVector(2)).size, 262144);
  for (const [name, pair, size] of [
    ["repeat-small", forward, 65537],
    ["reverse-small", reverse, 65537],
    ["repeat-large", forward, 262144],
    ["reverse-large", reverse, 262144],
  ]) {
    const o = options(name);
    assert.equal(o.clients, 3);
    assert.equal(o.parallel, 1);
    assert.equal(o.interval, 25000);
    assert.equal(o.schedule.attempts, 2);
    assert.deepEqual(o.schedule.batches, [
      { pairs: [forward], size: 65537 },
      { pairs: [pair], size },
    ]);
    const v = await freshVector(2, size);
    assert.equal(generate(v).length, size);
    assert.notEqual(v.id, (await freshVector(2, size)).id);
  }
});

test("source controls hold the topology, second pair and payload size fixed", () => {
  for (const [name, pairs] of [
    ["source-alone", [[other]]],
    ["source-serial", [[forward], [other]]],
    ["source-parallel", [[forward, other]]],
  ]) {
    const o = options(name);
    assert.equal(o.clients, 5);
    assert.equal(o.parallel, name === "source-parallel" ? 2 : 1);
    assert.equal(o.schedule.attempts, pairs.flat().length);
    assert.deepEqual(
      o.schedule.batches,
      pairs.map((batch) => ({ pairs: batch, size: 65537 })),
    );
  }
});

test("diagnostics reject unknown schedules, conflicting options and external bridges", () => {
  for (const name of ["", "toString", "__proto__", "custom"]) assert.throws(() => options(name));
  for (const flags of [
    ["--restart-every", "1"],
    ["--parallel", "1"],
    ["--clients", "3"],
    ["--sam-port", "7656", "--nodes", "nodes.dat"],
    ["--port", "65532"],
  ])
    assert.throws(() => options("source-serial", ...flags));
});

test("counts partition exact network hits without retaining filenames or raw metadata", () => {
  const id = "a".repeat(32);
  const hit = {
    file_id_hex: id.toUpperCase(),
    file_size: 12,
    filename: "private",
    origin: "network",
  };
  const rows = [
    hit,
    { ...hit, origin: "local" },
    { ...hit, origin: undefined },
    { ...hit, file_id_hex: "b".repeat(32) },
    { ...hit, file_size: 99 },
    { ...hit, filename: "other" },
  ];
  assert.deepEqual(classifyHits(rows, id, 12, "private"), {
    total: 6,
    matched: 1,
    originMismatch: 2,
    idMismatch: 1,
    sizeMismatch: 1,
    nameMismatch: 1,
  });
  assert.equal(keywordId("secret"), undefined);
  assert.equal(keywordId(id.toUpperCase()), id);
  assert.deepEqual(
    kadStatus({
      uptime_secs: 45,
      new_sources: 0,
      secret: 123,
      recv_search_ress: -1,
      source_search_hits: "private",
      sent_search_key_reqs: 1.5,
    }),
    { uptime_secs: 45, new_sources: 0 },
  );
});

test("timeline keeps changes to acknowledgements and every queued source lookup", () => {
  let ms = 0;
  const { trace, events } = timeline(() => ms++);
  trace({ event: "publication", keywordAck: false });
  trace({ event: "publication", keywordAck: false });
  trace({ event: "publication", keywordAck: true, sourceAck: false });
  trace({ event: "publication", keywordAck: true, sourceAck: true });
  trace({ event: "source_queued" });
  trace({ event: "source_queued" });
  assert.deepEqual(
    events.map((row) => row.event),
    ["publication", "publication", "publication", "source_queued", "source_queued"],
  );
  assert.equal(events.at(-1).atMs, 4);
});

test("KAD distance order uses all 128 bits and returns only aliases", () => {
  const aliases = ["a", "b", "index"];
  const ids = ["e".repeat(32), "f".repeat(31) + "0", "f".repeat(31) + "1"];
  assert.deepEqual(distanceOrder(aliases, ids, "f".repeat(32)), ["index", "b", "a"]);
  assert.deepEqual(distanceOrder(aliases, ids, ids[0]), ["a", "b", "index"]);
  assert.equal(distanceOrder(aliases, ids, undefined), undefined);
  assert.equal(distanceOrder(aliases, undefined, ids[0]), undefined);
  assert.equal(distanceOrder(aliases, ids, "untrusted"), undefined);
});
