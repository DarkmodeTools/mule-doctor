import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { IncidentStore } from "../../dist/incidents/store.js";
import { failureCode, IntegrityError } from "../../dist/incidents/policy.js";
import { generate, vectors, verifyOutput } from "../../dist/harness/vectors.js";
async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "doctor-triage-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { store: new IncidentStore(root), root };
}
const evidence = {
  stage: "verification",
  elapsedMs: 50,
  cycle: 1,
  expectedBytes: 65537,
  secret: "DO_NOT_LOG",
};
test("integrity overrides phase and reports actual digest without recording raw data", async (t) => {
  const { store, root } = await setup(t);
  const data = generate(vectors.small);
  data[0] ^= 1;
  const out = join(root, "file");
  await writeFile(out, data);
  await assert.rejects(
    verifyOutput(out, vectors.small),
    (e) =>
      e instanceof IntegrityError &&
      e.actualSha256.length === 64 &&
      failureCode("download", e) === "integrity",
  );
  assert.equal(failureCode("verification", new Error("SHA-256 mismatch")), "transfer");
  const row = await store.record("integrity", ["a", "b"], evidence);
  assert.equal(row.severity, "P0");
  assert.ok(!(await readFile(store.path, "utf8")).includes("DO_NOT_LOG"));
  assert.equal((await stat(store.path)).mode & 0o777, 0o600);
});
test("concurrent writers preserve first and latest facts and isolate client groups", async (t) => {
  const { store, root } = await setup(t);
  await Promise.all(
    Array.from({ length: 6 }, (_, i) =>
      new IncidentStore(root).record("discovery", i % 2 ? ["a", "b"] : ["b", "a", "b"], evidence),
    ),
  );
  await store.record("discovery", ["a"], evidence);
  const rows = await store.list();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].occurrences, 6);
  assert.equal(rows[0].severity, "P2");
  await assert.rejects(store.record("transfer", ["a"], { ...evidence, cycle: NaN }));
  await assert.rejects(store.record("P0", ["a"], evidence));
});
test("review requires current evidence and ordered human actions, recurrence reopens a resolution", async (t) => {
  const { store } = await setup(t);
  const record = () => store.record("process_exit", ["a"], evidence);
  const { id } = await record();
  const review = (action, n = 1) => store.review(id, action, "run-02", n);
  await assert.rejects(review("verify"));
  await review("acknowledge");
  await record();
  await assert.rejects(review("resolve"));
  await review("resolve", 2);
  const again = await record();
  assert.equal(again.state, "open");
  assert.equal(again.history.at(-1).action, "reopened");
  await review("acknowledge", 3);
  await review("resolve", 3);
  assert.equal((await review("verify", 3)).state, "verified");
  assert.notEqual((await record()).id, id);
});
test("refuses to overwrite a broken ledger", async (t) => {
  const { store } = await setup(t);
  await writeFile(store.path, "bad");
  await assert.rejects(store.record("setup", ["index"], evidence));
  assert.equal(await readFile(store.path, "utf8"), "bad");
});
