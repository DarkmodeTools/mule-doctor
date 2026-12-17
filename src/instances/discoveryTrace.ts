import type { RustMuleKeywordHit } from "../api/rustMuleClientTypes.js";

export function measurement(n: unknown) {
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : undefined;
}

export function keywordId(id: unknown) {
  return typeof id === "string" && /^[a-f0-9]{32}$/i.test(id) ? id.toLowerCase() : undefined;
}

// Assign each hit to its first failing check. Never journal raw responses.
export function classifyHits(rows: RustMuleKeywordHit[], id: string, size: number, name: string) {
  const counts = {
    total: rows.length,
    originMismatch: 0,
    idMismatch: 0,
    sizeMismatch: 0,
    nameMismatch: 0,
    matched: 0,
  };
  for (const row of rows) {
    if (row.origin !== "network") counts.originMismatch++;
    else if (row.file_id_hex?.toLowerCase() !== id) counts.idMismatch++;
    else if (row.file_size !== size) counts.sizeMismatch++;
    else if (row.filename !== name) counts.nameMismatch++;
    else counts.matched++;
  }
  return counts;
}

export type SharedAction = "reindex" | "republish_sources" | "republish_keywords";

export type Checkpoint =
  | {
      event: "action_error";
      action: SharedAction;
      httpStatus?: number;
      cooldownRemainingSecs?: number;
    }
  | {
      event: "action";
      action: SharedAction;
      cooldownRemainingSecs?: number;
      succeeded: boolean;
      queued?: number;
      failed?: number;
    }
  | { event: "publication"; keywordAck: boolean; sourceAck?: boolean; keywordId?: string }
  | { event: "dispatch"; keywordId?: string }
  | ({ event: "results"; terminal: boolean } & ReturnType<typeof classifyHits>)
  | {
      event:
        | "indexed"
        | "preparation_timeout"
        | "timed_out"
        | "completed_empty"
        | "found"
        | "source_queued"
        | "source_available"
        | "verified";
    };
export type Trace = (point: Checkpoint) => void;

export function remainingCooldown(until: unknown) {
  const seconds = measurement(until);
  return seconds === undefined ? undefined : Math.max(0, seconds - Math.floor(Date.now() / 1000));
}
