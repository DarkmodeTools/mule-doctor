import type { Stage } from "../harness/transfer.js";

// Facts are collected by the runner. Operators and models never assign severity.
export const policy = {
  integrity: "P0",
  process_exit: "P1",
  unavailable: "P1",
  shutdown: "P1",
  setup: "P1",
  transfer: "P2",
  discovery: "P2",
  stalled: "P2",
  publication_cooldown: "P2",
  schedule_incomplete: "P2",
  restart_missing: "P2",
  peer_loss: "P2",
  memory_growth: "P3",
} as const;

export type Code = keyof typeof policy;
export type Evidence = {
  stage: Stage | "sampling";
  cycle: number;
  elapsedMs: number;
  searchOutcome?: "timed_out" | "completed_empty";
  cooldownRemainingSecs?: number;
  expectedBytes?: number;
  observedBytes?: number;
  consecutive?: number;
  rssKiB?: number;
  baselineKiB?: number;
  peers?: number;
  fixtureId?: string;
  expectedSha256?: string;
  actualSha256?: string;
};

export class IntegrityError extends Error {
  constructor(
    message: string,
    readonly actualSha256?: string,
    readonly observedBytes?: number,
  ) {
    super(message);
  }
}

export function failureCode(stage: Stage, error: unknown): Code {
  if (error instanceof IntegrityError) return "integrity";
  switch (stage) {
    case "setup":
    case "shutdown":
      return stage;
    case "readiness":
      return "unavailable";
    case "discovery":
    case "sources":
      return "discovery";
    default:
      return "transfer";
  }
}

// Explicit projection keeps log text, tokens, command lines and local paths out of reports.
export function evidenceOf(input: Evidence): Evidence {
  const { stage, cycle, elapsedMs } = input;
  if (
    ![
      "setup",
      "readiness",
      "discovery",
      "sources",
      "download",
      "verification",
      "shutdown",
      "sampling",
    ].includes(stage)
  )
    throw Error("Invalid incident stage");
  const result: Evidence = { stage, cycle, elapsedMs };
  if (input.searchOutcome === "timed_out" || input.searchOutcome === "completed_empty")
    result.searchOutcome = input.searchOutcome;
  for (const key of [
    "cycle",
    "elapsedMs",
    "cooldownRemainingSecs",
    "expectedBytes",
    "observedBytes",
    "consecutive",
    "rssKiB",
    "baselineKiB",
    "peers",
  ] as const) {
    const n = input[key];
    if (n === undefined && key !== "cycle" && key !== "elapsedMs") continue;
    if (n === undefined || !Number.isSafeInteger(n) || n < 0)
      throw Error("Invalid incident measurement");
    result[key] = n;
  }
  for (const key of ["expectedSha256", "actualSha256", "fixtureId"] as const) {
    const value = input[key];
    if (value !== undefined) {
      if (!/^[a-f0-9]+$/.test(value) || value.length !== (key === "fixtureId" ? 32 : 64))
        throw Error("Invalid digest");
      result[key] = value;
    }
  }
  return result;
}
