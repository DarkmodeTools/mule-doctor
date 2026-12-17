import type { Trace } from "../instances/discoveryTrace.js";
import { IntegrityError } from "../incidents/policy.js";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { ManagedInstanceDiscoverabilityService } from "../instances/managedInstanceDiscoverability.js";
import { ManagedInstanceSharingService } from "../instances/managedInstanceSharing.js";
import type { ManagedInstanceDiagnosticsService } from "../instances/managedInstanceDiagnostics.js";
import type { RustMuleClient } from "../api/rustMuleClient.js";
import { generate, outputExists, verifyOutput, type Vector } from "./vectors.js";

export class DiscoveryMiss extends Error {
  constructor(readonly outcome: "timed_out" | "completed_empty") {
    super("No matching network result: " + outcome);
  }
}

export type Stage =
  | "setup"
  | "readiness"
  | "discovery"
  | "sources"
  | "download"
  | "verification"
  | "shutdown";

export async function ready(
  client: RustMuleClient,
  signal: AbortSignal,
  assertRunning: () => Promise<void>,
) {
  while (true) {
    signal.throwIfAborted();
    await assertRunning();
    try {
      await client.loadToken();
      if ((await client.getReadiness()).ready) return;
    } catch {
      // The token may rotate during a controlled restart.
    }
    await delay(1000, undefined, { signal });
  }
}

export async function runTransfer(
  diagnostics: ManagedInstanceDiagnosticsService,
  vector: Vector,
  signal: AbortSignal,
  stage: (name: Stage) => void,
  pair = { publisher: "publisher", searcher: "searcher" },
  progress?: (bytes: number) => void,
  trace?: Trace,
) {
  const publisher = await diagnostics.getInstanceRecord(pair.publisher);
  const searcher = await diagnostics.getInstanceRecord(pair.searcher);
  const index = diagnostics.getClientForInstance(await diagnostics.getInstanceRecord("index"));
  const sender = diagnostics.getClientForInstance(publisher);
  const receiver = diagnostics.getClientForInstance(searcher);
  stage("readiness");
  const check = (id: string) => async () => {
    const record = await diagnostics.getInstanceRecord(id);
    if (record.status !== "running") throw new Error(id + " exited before readiness");
  };
  await Promise.all([
    ready(sender, signal, check(publisher.id)),
    ready(receiver, signal, check(searcher.id)),
    ready(index, signal, check("index")),
  ]);
  signal.throwIfAborted();
  const discovery = new ManagedInstanceDiscoverabilityService(
    diagnostics,
    new ManagedInstanceSharingService(diagnostics),
  );
  stage("discovery");
  const result = await discovery.runControlledCheck({
    publisherInstanceId: publisher.id,
    searcherInstanceId: searcher.id,
    fixtureId: vector.name,
    vector: { payload: generate(vector), fileId: vector.id },
    signal,
    pollIntervalMs: 500,
    timeoutMs: 180_000,
    trace,
  });
  if (result.outcome !== "found") throw new DiscoveryMiss(result.outcome);
  signal.throwIfAborted();
  stage("sources");
  let nextRequest = 0;
  while (!(await receiver.hasSources(vector.id))) {
    signal.throwIfAborted();
    if (Date.now() >= nextRequest) {
      await receiver.searchSources(vector.id, vector.size);
      trace?.({ event: "source_queued" });
      nextRequest = Date.now() + 30_000;
    }
    await delay(500, undefined, { signal });
  }

  trace?.({ event: "source_available" });
  stage("download");
  const name = result.fixture.fileName;
  const output = join(searcher.runtime.stateDir, "incoming", name);
  if (await outputExists(output)) throw new Error("Stale output");
  const upload = async () =>
    (await sender.getUploads()).find((u) => u.file_hash_md4_hex === vector.id);
  const before = await upload();
  if (before && before.requested_bytes_total !== 0)
    throw new Error("Unexpected upload before request");
  signal.throwIfAborted();
  const item = await receiver.createDownload(name, vector.id, vector.size);
  if (
    item.file_name !== name ||
    item.file_hash_md4_hex !== vector.id ||
    item.file_size !== vector.size ||
    !Number.isInteger(item.part_number)
  )
    throw new Error("Wrong download identity");

  let peak = 0;
  while (!(await outputExists(output))) {
    signal.throwIfAborted();
    const row = (await receiver.getDownloads()).downloads.find(
      (d) => d.part_number === item.part_number,
    );
    // Completed rows can disappear before the next poll.
    if (row) {
      if (
        row.file_hash_md4_hex !== vector.id ||
        row.file_name !== name ||
        row.file_size !== vector.size
      )
        throw new Error("Download slot changed");
      if (["failed", "cancelled", "error", "paused"].includes(String(row.state)))
        throw new Error("Download stopped");
      if (typeof row.downloaded_bytes === "number" && row.downloaded_bytes > peak) {
        peak = row.downloaded_bytes;
        progress?.(peak);
      }
    }
    await delay(500, undefined, { signal });
  }
  stage("verification");
  const sent = await upload();
  if (typeof sent?.zero_fill_requests_total === "number" && sent.zero_fill_requests_total > 0)
    throw new IntegrityError("Publisher reported a zero-filled upload");
  if (
    !sent ||
    sent.last_payload_source !== "shared_file" ||
    sent.zero_fill_requests_total !== 0 ||
    typeof sent.requested_bytes_total !== "number" ||
    sent.requested_bytes_total < vector.size
  )
    throw new Error("Missing publisher evidence or zero-filled upload");
  await verifyOutput(output, vector);
  signal.throwIfAborted();
  trace?.({ event: "verified" });
  return {
    fileName: name,
    fileId: vector.id,
    size: vector.size,
    sha256: vector.sha256,
    peakPolledBytes: peak,
    requestedBytes: sent.requested_bytes_total,
    matchingHits: result.resultCount,
  };
}
