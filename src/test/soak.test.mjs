import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { md4 } from "hash-wasm";
import { parseOptions } from "../../dist/soak/options.js";
import { pairs, freshVector } from "../../dist/soak/workload.js";
import { Thresholds, sample } from "../../dist/soak/telemetry.js";
import { soak } from "../../dist/soak/runner.js";
import { generate, vectors } from "../../dist/harness/vectors.js";
const args = ["--binary", process.execPath, "--work", "trial-01"];
test("bounded settings reject invalid endpoint combinations and unbounded work", () => {
  const opts = parseOptions([
    ...args,
    "--clients",
    "5",
    "--parallel",
    "2",
    "--duration",
    "48h",
    "--restart-every",
    "2",
  ]);
  assert.equal(opts.durationMs, 172800000);
  assert.equal(opts.restartEvery, 2);
  assert.equal(opts.sam, undefined);
  for (const extra of [
    ["--duration", "10m", "--restart-every", "1"],
    ["--clients", "2"],
    ["--clients", "9"],
    ["--duration", "73h"],
    ["--parallel", "2"],
    ["--duration", "24h", "--interval", "10s"],
    ["--sample", "1s"],
    ["--sam-port", "7656"],
    ["--nodes", "external.dat"],
    ["--port", "65534"],
  ])
    assert.throws(() => parseOptions([...args, ...extra]));
});
test("rotate endpoints without reusing a client or the index within a concurrent batch", () => {
  const ids = ["a", "b", "index", "c", "d"];
  const seen = new Set();
  for (let n = 1; n <= 4; n++) {
    const batch = pairs(ids, n, 2);
    seen.add(batch[0].publisher);
    assert.deepEqual(batch.flatMap((p) => [p.publisher, p.searcher]).sort(), ["a", "b", "c", "d"]);
  }
  assert.equal(seen.size, 4);
  assert.throws(() => pairs(ids, 1, 3));
});
test("fresh single part payloads have independently calculated file IDs and hashes", async () => {
  assert.equal(await md4(generate(vectors.small)), vectors.small.id);
  const first = await freshVector(1),
    second = await freshVector(1);
  assert.notEqual(first.id, second.id);
  for (const v of [first, second, await freshVector(2)]) {
    const bytes = generate(v);
    assert.equal(await md4(bytes), v.id);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), v.sha256);
  }
});
test("thresholds track consecutive evidence by process, reset at recovery and distinguish missing counters", () => {
  const t = new Thresholds();
  const row = { id: "a", pid: 1, running: true, ready: true, peers: 3, rssKiB: 12000 };
  const observe = (values) => t.observe({ ...row, ...values }).map((a) => a.code);
  assert.deepEqual(observe({}), []);
  const loss = { peers: 0, rssKiB: 90000 };
  for (let i = 0; i < 2; i++) assert.deepEqual(observe(loss), []);
  assert.deepEqual(observe(loss), ["peer_loss", "memory_growth"]);
  assert.deepEqual(observe({ ...loss, pid: 2 }), []);
  for (let i = 0; i < 4; i++) assert.deepEqual(observe({ peers: undefined }), []);
  for (let i = 0; i < 2; i++) assert.deepEqual(observe({ ready: false }), []);
  assert.deepEqual(observe({ ready: false }), ["unavailable"]);
  assert.deepEqual(observe({ running: false }), ["process_exit"]);
  t.reset("a");
  assert.deepEqual(observe({ ready: false }), []);
});
test("catalog exit is a process fault, independent of API readiness", async () => {
  const diag = { getInstanceRecord: async () => ({ status: "stopped" }) };
  assert.deepEqual(await sample(diag, "a"), { id: "a", running: false, ready: false });
});
test("a startup failure preserves the original incident and refuses directory reuse", async (t) => {
  const parent = await mkdtemp(join(tmpdir(), "soak-"));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, "trial");
  const opts = { ...parseOptions(args), root, binary: join(parent, "missing") };
  const result = await soak(opts, new AbortController().signal);
  assert.equal(result.status, "failed");
  const read = async (file) => JSON.parse(await readFile(join(root, file), "utf8"));
  const { incidents } = await read("incidents.json");
  assert.equal(incidents[0].code, "setup");
  assert.equal(incidents[0].severity, "P1");
  assert.equal((await read("result.json")).passed, false);
  await writeFile(join(root, "sentinel"), "private");
  await assert.rejects(soak(opts, new AbortController().signal), /EEXIST/);
  assert.equal(await readFile(join(root, "sentinel"), "utf8"), "private");
  assert.deepEqual((await read("incidents.json")).incidents, incidents);
});
