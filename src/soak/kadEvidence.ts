import { HttpError, RequestTimeoutError } from "../api/rustMuleClientShared.js";
import { measurement, keywordId, type Checkpoint } from "../instances/discoveryTrace.js";

// /status mixes refresh-window counts and live gauges. Uptime identifies repeated snapshots.
export function kadStatus(status: Record<string, unknown>) {
  const fields = [
    "uptime_secs",
    "sent_search_key_reqs",
    "recv_search_key_reqs",
    "sent_publish_key_reqs",
    "recv_publish_key_reqs",
    "recv_publish_key_decode_failures",
    "sent_publish_key_ress",
    "recv_publish_key_ress",
    "new_store_keyword_hits",
    "store_keyword_hits_total",
    "keyword_results",
    "new_keyword_results",
    "keyword_hits_total",
    "recv_search_ress",
    "sent_publish_source_reqs",
    "recv_publish_source_reqs",
    "source_store_files",
    "sent_search_source_reqs",
    "recv_search_source_reqs",
    "source_search_hits",
    "source_search_misses",
    "source_search_results_served",
    "new_sources",
    "source_search_batch_candidates",
    "source_search_batch_send_fail",
    "outbound_shaper_delayed",
    "outbound_shaper_drop_global_cap",
    "outbound_shaper_drop_peer_cap",
    "dropped_undecipherable",
    "dropped_unparsable",
  ];
  const result: Record<string, number> = {};
  for (const key of fields) {
    const n = measurement(status[key]);
    if (n !== undefined) result[key] = n;
  }
  return result;
}

export function timeline(elapsed: () => number) {
  const events: (Checkpoint & { atMs: number })[] = [];
  let last = "";
  function trace(point: Checkpoint) {
    const key = JSON.stringify(point);
    if (key === last && (point.event === "results" || point.event === "publication")) return;
    last = key;
    events.push({ atMs: elapsed(), ...point });
  }
  return { events, trace };
}

// Distinguish a rejected republish from a missed KAD search. HTTP 429 alone
// could also be a general API rate limit.
export function republishCooldown(last?: Checkpoint) {
  return last?.event === "action_error" &&
    last.action !== "reindex" &&
    last.httpStatus === 429 &&
    (last.cooldownRemainingSecs ?? 0) > 0
    ? last.cooldownRemainingSecs
    : undefined;
}

export function failureDetails(error: unknown, deadline: boolean, cancelled: boolean) {
  if (error instanceof HttpError) return { kind: "http", status: error.status };
  if (deadline) return { kind: "attempt_timeout" };
  if (cancelled) return { kind: "cancelled" };
  if (error instanceof RequestTimeoutError) return { kind: "request_timeout" };
  return { kind: "other" };
}

// Geometric order over the entire synthetic lab, including both workers.
// This cannot tell us which peers were eligible, contacted or acknowledged.
export function distanceOrder(aliases: string[], ids: string[] | undefined, target?: string) {
  if (!target || !keywordId(target) || !ids || ids.length !== aliases.length) return;
  const key = BigInt("0x" + target);
  const distances = ids.map((id, i) => ({ alias: aliases[i], distance: key ^ BigInt("0x" + id) }));
  distances.sort((a, b) => (a.distance < b.distance ? -1 : a.distance > b.distance ? 1 : 0));
  return distances.map((row) => row.alias);
}
