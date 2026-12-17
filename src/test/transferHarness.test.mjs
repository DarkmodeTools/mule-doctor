import test from "node:test";
import { connect } from "node:net";
import { once } from "node:events";
import { startLoopback } from "../../dist/harness/loopback.js";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { vectors, generate, verifyOutput } from "../../dist/harness/vectors.js";
import { runTransfer } from "../../dist/harness/transfer.js";
import { renderManagedRustMuleConfig } from "../../dist/instances/rustMuleConfig.js";

async function temp(t) {
  const root = await mkdtemp(join(tmpdir(), "doctor-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("six known vectors reproduce the expected SHA-256 digests", () => {
  assert.equal(Object.keys(vectors).length, 6);
  for (const vector of Object.values(vectors)) assert.equal(generate(vector).length, vector.size);
});

test("verification rejects truncation, one byte corruption and a symbolic link", async (t) => {
  const dir = await temp(t);
  const file = join(dir, "out");
  const bytes = generate(vectors.small);
  await writeFile(file, bytes);
  await verifyOutput(file, vectors.small);
  await symlink(file, join(dir, "link"));
  await assert.rejects(verifyOutput(join(dir, "link"), vectors.small), /type or size/);
  bytes[10] ^= 1;
  await writeFile(file, bytes);
  await assert.rejects(verifyOutput(file, vectors.small), /SHA-256 mismatch/);
  await writeFile(file, bytes.subarray(1));
  await assert.rejects(verifyOutput(file, vectors.small), /type or size/);
});

test("templates explicitly support queue limits, SX1 and staged legacy storage", () => {
  const base = {
    instanceId: "test",
    apiPort: 19000,
    runtime: { sharedDir: "/shared", stateDir: "/state" },
  };
  const config = renderManagedRustMuleConfig({
    ...base,
    template: {
      sam: { maxActiveUploads: 1, peerSourceExchange: true },
      general: { downloadStorage: "imule" },
    },
  });
  assert.match(config, /max_active_uploads = 1/);
  assert.match(config, /peer_source_exchange = true/);
  assert.match(config, /download_storage = "imule"/);
  for (const n of [0, 0.1, 65536])
    assert.throws(() =>
      renderManagedRustMuleConfig({ ...base, template: { sam: { maxActiveUploads: n } } }),
    );
  assert.throws(() =>
    renderManagedRustMuleConfig({ ...base, template: { general: { downloadStorage: "bogus" } } }),
  );
});

async function trial(t, mode, trace) {
  const dir = await temp(t);
  const sharedDir = join(dir, "shared");
  const incoming = join(dir, "incoming");
  await mkdir(incoming);
  const v = vectors.small;
  let sourcesFound = false,
    issued = false,
    action,
    query;
  const fake = {
    async loadToken() {},
    async getReadiness() {
      return { ready: true };
    },
    async getPeers() {
      return [];
    },
    async getSharedFiles() {
      const names = await readdir(sharedDir);
      return {
        files: [
          {
            file_name: names[0],
            file_size: v.size,
            file_hash_md4_hex: v.id,
            source_publish_response_received: true,
          },
        ],
      };
    },
    async getSharedActions() {
      return { actions: [{ action, state: "succeeded", queued_total: 1 }] };
    },
    async getDownloads() {
      return { downloads: [] };
    },
    async reindexShared() {
      action = "reindex";
    },
    async republishSources() {
      action = "republish_sources";
    },
    async republishKeywords() {
      action = "republish_keywords";
    },
    async getSearches() {
      return {
        searches: [
          { keyword_label: (await readdir(sharedDir))[0].split(".")[0], got_publish_ack: true },
        ],
      };
    },
    async startKeywordSearch(input) {
      query = input.query;
      assert.match(query, /^md[0-9a-f]{24}$/);
      return { keyword_id_hex: "a".repeat(32) };
    },
    async getSearchDetail() {
      return {
        search: { state: "complete" },
        hits: [
          {
            filename: query + ".bin",
            file_size: v.size,
            file_id_hex: v.id,
            origin: "network",
          },
        ],
      };
    },
    async searchSources(id, size) {
      assert.equal(id, v.id);
      assert.equal(size, v.size);
      sourcesFound = true;
      if (mode === "stale") await writeFile(join(incoming, query + ".bin"), generate(v));
    },
    async hasSources() {
      return sourcesFound;
    },
    async getUploads() {
      return issued
        ? [
            {
              file_hash_md4_hex: v.id,
              requested_bytes_total: v.size,
              zero_fill_requests_total: mode === "zero" ? 1 : 0,
              last_payload_source: "shared_file",
            },
          ]
        : [];
    },
    async createDownload(name, id, size) {
      issued = true;
      const bytes = generate(v);
      if (mode === "corrupt") bytes[0] ^= 1;
      await writeFile(join(incoming, name), bytes);
      return { part_number: 1, file_name: name, file_hash_md4_hex: id, file_size: size };
    },
  };
  const diagnostics = {
    async getInstanceRecord(id) {
      return { id, status: "running", runtime: { sharedDir, stateDir: dir } };
    },
    getClientForInstance() {
      return fake;
    },
  };
  return runTransfer(
    diagnostics,
    v,
    AbortSignal.timeout(8000),
    () => {},
    undefined,
    undefined,
    trace,
  );
}

test("a fast transfer can complete between polls but still needs independent proof", async (t) => {
  const events = [];
  const result = await trial(t, "ok", (point) => events.push(point));
  assert.deepEqual(
    events.map((p) => p.event),
    [
      "action",
      "indexed",
      "action",
      "action",
      "publication",
      "dispatch",
      "results",
      "found",
      "source_queued",
      "source_available",
      "verified",
    ],
  );
  assert.equal(events[4].sourceAck, true);
  assert.equal(events[4].keywordAck, true);
  assert.equal(events[6].matched, 1);
  assert.ok(!JSON.stringify(events).includes(result.fileName));
  assert.equal(result.size, 65537);
  assert.equal(result.peakPolledBytes, 0);
  assert.equal(result.matchingHits, 1);
  await assert.rejects(trial(t, "zero"), /zero-filled/);
  await assert.rejects(trial(t, "stale"), /Stale output/);
  await assert.rejects(trial(t, "corrupt"), /SHA-256/);
});

test(
  "loopback delivers fragmented binary frames to the named peer and closes active sockets",
  { timeout: 5000 },
  async (t) => {
    const dirs = await Promise.all([temp(t), temp(t), temp(t)]);
    const bridge = await startLoopback(dirs);
    t.after(() => bridge.close());
    for (const [i, dir] of dirs.entries()) {
      const prefs = await readFile(join(dir, "preferencesKad.dat"));
      const words = [2, 6, 10, 14].map((offset) =>
        prefs.readUInt32LE(offset).toString(16).padStart(8, "0"),
      );
      assert.equal(bridge.kadIds[i], words.join(""));
    }
    async function open(port) {
      const socket = connect(port, "127.0.0.1");
      const input = socket[Symbol.asyncIterator]();
      let data = Buffer.alloc(0);
      async function read(n) {
        while (n === undefined ? !data.includes(10) : data.length < n) {
          const next = await input.next();
          assert.equal(next.done, false);
          data = Buffer.concat([data, next.value]);
        }
        const count = n ?? data.indexOf(10) + 1;
        const bytes = data.subarray(0, count);
        data = data.subarray(count);
        return bytes;
      }
      socket.write("HELLO VERSION MIN=3.0 MAX=3.0\nDEST GENERATE\n");
      assert.match((await read()).toString(), /RESULT=OK/);
      const [, pub, secret] = /^DEST REPLY PUB=(\S+) PRIV=(\S+)/.exec((await read()).toString());
      socket.write("SESSION CREATE STYLE=DATAGRAM DESTINATION=" + secret + "\n");
      assert.match((await read()).toString(), /RESULT=OK/);
      return { socket, read, pub };
    }
    const [a, b, c] = await Promise.all(bridge.ports.map(open));
    const bytes = Buffer.from([0, 10, 255, 13, 0, 10]);
    a.socket.write("DATAGRAM SEND DESTINATION=" + b.pub + " SIZE=6\n");
    a.socket.write(bytes.subarray(0, 2));
    a.socket.write(
      Buffer.concat([
        bytes.subarray(2),
        Buffer.from("DATAGRAM SEND DESTINATION=" + c.pub + " SIZE=1\nX"),
      ]),
    );
    assert.equal(
      (await b.read()).toString(),
      "DATAGRAM RECEIVED DESTINATION=" + a.pub + " SIZE=6\n",
    );
    assert.deepEqual(await b.read(6), bytes);
    assert.equal(
      (await c.read()).toString(),
      "DATAGRAM RECEIVED DESTINATION=" + a.pub + " SIZE=1\n",
    );
    assert.equal((await c.read(1)).toString(), "X");
    const closed = [a, b, c].map(({ socket }) => once(socket, "close"));
    bridge.close();
    await Promise.all(closed);
  },
);
