import { HttpError } from "../api/rustMuleClientShared.js";
import {
  classifyHits,
  keywordId,
  measurement,
  remainingCooldown,
  type SharedAction,
  type Trace,
} from "./discoveryTrace.js";
import type {
  ManagedDiscoverabilityCheckResult,
  ManagedDiscoverabilityStateSample,
  ManagedSharedFixtureSnapshot,
} from "../types/contracts.js";
import type { SearchHealthLog } from "../searchHealth/searchHealthLog.js";
import { ManagedInstanceDiagnosticsService } from "./managedInstanceDiagnostics.js";
import { ManagedInstanceSharingService } from "./managedInstanceSharing.js";

const DEFAULT_POLL_INTERVAL_MS = 2_000;
const DEFAULT_TIMEOUT_MS = 60_000;

export interface RunControlledDiscoverabilityCheckInput {
  publisherInstanceId: string;
  searcherInstanceId: string;
  fixtureId?: string;
  /** Optional trusted test vector supplied by the local transfer runner. */
  vector?: { payload: Buffer; fileId: string };
  trace?: Trace;
  signal?: AbortSignal;
  timeoutMs?: number;
  pollIntervalMs?: number;
}

export class ManagedInstanceDiscoverabilityService {
  private readonly diagnostics: ManagedInstanceDiagnosticsService;
  private readonly sharing: ManagedInstanceSharingService;
  private readonly searchHealthLog: SearchHealthLog | undefined;

  constructor(
    diagnostics: ManagedInstanceDiagnosticsService,
    sharing: ManagedInstanceSharingService,
    searchHealthLog?: SearchHealthLog,
  ) {
    this.diagnostics = diagnostics;
    this.sharing = sharing;
    this.searchHealthLog = searchHealthLog;
  }

  async runControlledCheck(
    input: RunControlledDiscoverabilityCheckInput,
  ): Promise<ManagedDiscoverabilityCheckResult> {
    const timeoutMs = clampInt(input.timeoutMs, DEFAULT_TIMEOUT_MS, 1_000, 15 * 60_000);
    const pollIntervalMs = clampInt(input.pollIntervalMs, DEFAULT_POLL_INTERVAL_MS, 100, 30_000);
    const deadline = Date.now() + timeoutMs;
    const checkDeadline = () => {
      input.signal?.throwIfAborted();
      if (Date.now() >= deadline) {
        input.trace?.({ event: "preparation_timeout" });
        throw new Error("Fixture preparation timed out");
      }
    };
    const publisherRecord = await this.diagnostics.getInstanceRecord(input.publisherInstanceId);
    const searcherRecord = await this.diagnostics.getInstanceRecord(input.searcherInstanceId);
    if (publisherRecord.id === searcherRecord.id) {
      throw new Error("Publisher and searcher must be distinct instances");
    }
    const publisherClient = this.diagnostics.getClientForInstance(publisherRecord);
    const searcherClient = this.diagnostics.getClientForInstance(searcherRecord);
    await Promise.all([publisherClient.loadToken(), searcherClient.loadToken()]);

    const [publisherReadiness, searcherReadiness] = await Promise.all([
      publisherClient.getReadiness(),
      searcherClient.getReadiness(),
    ]);
    if (!publisherReadiness.ready) {
      throw new Error(
        `publisher instance ${publisherRecord.id} is not ready for discoverability checks`,
      );
    }
    if (!searcherReadiness.ready) {
      throw new Error(
        `searcher instance ${searcherRecord.id} is not ready for discoverability checks`,
      );
    }

    const [publisherPeers, searcherPeers] = await Promise.all([
      publisherClient.getPeers(),
      searcherClient.getPeers(),
    ]);

    checkDeadline();
    const fixture = await this.sharing.ensureFixture(publisherRecord.id, {
      fixtureId: input.fixtureId,
      fresh: true,
      payload: input.vector?.payload,
    });
    const publisherSharedBefore = await captureFixtureSnapshot(
      this.sharing,
      publisherRecord.id,
      fixture.fileName,
    );
    const runAction = async (name: SharedAction, start: () => Promise<void>) => {
      checkDeadline();
      try {
        await start();
      } catch (error) {
        const previous = publisherSharedBefore.actions.find(
          (item) => (item.action ?? item.kind) === name,
        );
        input.trace?.({
          event: "action_error",
          action: name,
          httpStatus: error instanceof HttpError ? error.status : undefined,
          cooldownRemainingSecs: remainingCooldown(previous?.cooldown_until_unix_secs),
        });
        throw error;
      }
      // Rust-Mule returns HTTP 202 while the action is still running.
      for (;;) {
        checkDeadline();
        const { actions } = await publisherClient.getSharedActions();
        const action = actions.find((item) => (item.action ?? item.kind) === name);
        if (action?.state !== "running")
          input.trace?.({
            event: "action",
            action: name,
            succeeded: action?.state === "succeeded" && !action.failed_total,
            cooldownRemainingSecs: remainingCooldown(action?.cooldown_until_unix_secs),
            queued: measurement(action?.queued_total),
            failed: measurement(action?.failed_total),
          });
        if (action?.state === "succeeded" && !action.failed_total) {
          if (name !== "reindex" && action.queued_total === 0)
            throw new Error("Empty publish queue: " + name);
          return;
        }
        if (action?.state !== "running")
          throw new Error("Shared action failed or unavailable: " + name);
        await sleep(pollIntervalMs);
      }
    };
    await runAction("reindex", () => this.sharing.triggerReindex(publisherRecord.id));
    const indexed = await captureFixtureSnapshot(
      this.sharing,
      publisherRecord.id,
      fixture.fileName,
    );
    const id = sharedId(indexed.file);
    if (
      !id ||
      sharedSize(indexed.file) !== fixture.sizeBytes ||
      (input.vector && id !== input.vector.fileId)
    ) {
      throw new Error("Indexed fixture is missing or has the wrong size or eD2k ID");
    }
    input.trace?.({ event: "indexed" });
    await runAction("republish_sources", () =>
      this.sharing.triggerRepublishSources(publisherRecord.id),
    );
    // Separate source and keyword jobs so that back-to-back requests
    // do not compete for the same per-peer query budget.
    await sleep(Math.min(pollIntervalMs, 500));
    await runAction("republish_keywords", () =>
      this.sharing.triggerRepublishKeywords(publisherRecord.id),
    );
    {
      // Let a third node index the keyword before the searcher queries it.
      for (;;) {
        checkDeadline();
        const { searches } = await publisherClient.getSearches();
        const ack = searches.find(
          (row) => row.keyword_label === fixture.token && row.got_publish_ack === true,
        );
        let sourceAck: boolean | undefined;
        if (ack && input.vector) {
          const { files } = await publisherClient.getSharedFiles();
          sourceAck = files.some(
            (file) => sharedId(file) === id && file.source_publish_response_received === true,
          );
        }
        input.trace?.({
          event: "publication",
          keywordAck: !!ack,
          keywordId: keywordId(ack?.keyword_id_hex),
          sourceAck,
        });
        if (ack && (!input.vector || sourceAck)) break;
        await sleep(pollIntervalMs);
      }
    }
    const publisherSharedAfter = await captureFixtureSnapshot(
      this.sharing,
      publisherRecord.id,
      fixture.fileName,
    );

    if (
      sharedId(publisherSharedAfter.file) !== id ||
      sharedSize(publisherSharedAfter.file) !== fixture.sizeBytes
    ) {
      throw new Error("Published fixture changed during discovery");
    }
    checkDeadline();
    const dispatch = await searcherClient.startKeywordSearch({ query: fixture.token });
    const searchId = dispatch.search_id_hex ?? dispatch.keyword_id_hex;
    if (!searchId) {
      throw new Error(
        `search dispatch did not return a search identifier: ${JSON.stringify(dispatch)}`,
      );
    }

    input.trace?.({ event: "dispatch", keywordId: keywordId(dispatch.keyword_id_hex) });
    const dispatchedAt = new Date().toISOString();
    await this.searchHealthLog?.appendControlledDiscoverabilityDispatch({
      publisherInstanceId: publisherRecord.id,
      searcherInstanceId: searcherRecord.id,
      fixture,
      query: fixture.token,
      dispatch,
      publisherReadiness,
      searcherReadiness,
      publisherPeerCount: publisherPeers.length,
      searcherPeerCount: searcherPeers.length,
      dispatchedAt,
    });
    const states: ManagedDiscoverabilityStateSample[] = [];

    const result = {
      publisherInstanceId: publisherRecord.id,
      searcherInstanceId: searcherRecord.id,
      fixture,
      query: fixture.token,
      dispatchedAt,
      searchId,
      readinessAtDispatch: {
        publisherStatusReady: publisherReadiness.statusReady,
        publisherSearchesReady: publisherReadiness.searchesReady,
        publisherReady: publisherReadiness.ready,
        searcherStatusReady: searcherReadiness.statusReady,
        searcherSearchesReady: searcherReadiness.searchesReady,
        searcherReady: searcherReadiness.ready,
      },
      peerCountAtDispatch: { publisher: publisherPeers.length, searcher: searcherPeers.length },
      publisherSharedBefore,
      publisherSharedAfter,
      states,
    };
    while (true) {
      input.signal?.throwIfAborted();
      const detail = await searcherClient.getSearchDetail(searchId);
      const state = typeof detail.search.state === "string" ? detail.search.state : "unknown";
      const counts = classifyHits(detail.hits, id, fixture.sizeBytes, fixture.fileName);
      const hits = counts.matched;
      input.trace?.({ event: "results", terminal: isTerminalSearchState(state), ...counts });
      pushState(states, { observedAt: new Date().toISOString(), state, hits });
      const outcome =
        Date.now() >= deadline
          ? "timed_out"
          : hits
            ? "found"
            : isTerminalSearchState(state)
              ? "completed_empty"
              : undefined;
      if (outcome) {
        input.trace?.({ event: outcome });
        return { ...result, resultCount: hits, outcome, finalState: state };
      }
      await sleep(Math.min(pollIntervalMs, deadline - Date.now()));
    }
  }
}

function sharedId(file?: Record<string, unknown>): string | undefined {
  const nested = file?.identity as Record<string, unknown> | undefined;
  const id = file?.file_hash_md4_hex ?? file?.file_id_hex ?? nested?.file_id_hex;
  return typeof id === "string" && /^[a-f0-9]{32}$/i.test(id) ? id.toLowerCase() : undefined;
}

function sharedSize(file?: Record<string, unknown>): unknown {
  return file?.file_size ?? (file?.identity as Record<string, unknown> | undefined)?.file_size;
}

function isTerminalSearchState(state: string): boolean {
  const normalized = state.toLowerCase();
  return normalized === "completed" || normalized === "complete" || normalized === "done";
}

function pushState(
  states: ManagedDiscoverabilityStateSample[],
  sample: ManagedDiscoverabilityStateSample,
): void {
  const last = states.at(-1);
  if (last && last.state === sample.state && last.hits === sample.hits) {
    return;
  }
  states.push(sample);
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function captureFixtureSnapshot(
  sharing: ManagedInstanceSharingService,
  instanceId: string,
  fileName: string,
): Promise<ManagedSharedFixtureSnapshot> {
  const overview = await sharing.getOverview(instanceId);
  const file = overview.files.find((entry) => {
    const identity =
      typeof entry["identity"] === "object" && entry["identity"] !== null
        ? (entry["identity"] as Record<string, unknown>)
        : undefined;
    return (entry.file_name ?? identity?.file_name) === fileName;
  });
  return {
    file,
    actions: overview.actions,
    downloads: overview.downloads,
  };
}
