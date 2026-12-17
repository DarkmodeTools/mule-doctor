import { kadSchedule } from "./kadCases.js";
import { parseArgs } from "node:util";
import { resolve } from "node:path";

function count(raw: string, max: number) {
  if (!/^[1-9]\d*$/.test(raw) || Number(raw) > max) throw Error("Invalid count or port");
  return Number(raw);
}

export function duration(raw: string, max = 72 * 3600) {
  const match = /^([1-9]\d*)(s|m|h)$/.exec(raw);
  if (!match) throw Error("Duration must end in s, m or h");
  const n = Number(match[1]) * (match[2] === "h" ? 3600 : match[2] === "m" ? 60 : 1);
  if (n > max) throw Error("Duration exceeds limit");
  return n * 1000;
}

export function parseOptions(args: string[]) {
  const { values: v } = parseArgs({
    args,
    options: {
      binary: { type: "string" },
      work: { type: "string" },
      clients: { type: "string" },
      "kad-case": { type: "string" },
      duration: { type: "string", default: "1h" },
      interval: { type: "string" },
      sample: { type: "string", default: "30s" },
      timeout: { type: "string", default: "10m" },
      port: { type: "string", default: "19000" },
      "restart-every": { type: "string" },
      "sam-port": { type: "string" },
      nodes: { type: "string" },
      parallel: { type: "string" },
    },
  });
  if (!v.binary || !v.work || !!v["sam-port"] !== !!v.nodes)
    throw Error("Provide --binary and --work. External mode requires both --sam-port and --nodes");
  const schedule = kadSchedule(v["kad-case"]);
  if (
    schedule &&
    [v.clients, v.parallel, v["restart-every"], v.nodes, v["sam-port"]].some((x) => x !== undefined)
  )
    throw Error(
      "--kad-case controls clients and parallelism and requires loopback without restarts",
    );
  const clients = schedule?.clients ?? count(v.clients ?? "3", 8),
    interval = duration(v.interval ?? (schedule ? "25s" : "10m")),
    sample = duration(v.sample, 300),
    durationMs = duration(v.duration);
  if (clients < 3 || interval < 10000 || sample < 5000 || Math.ceil(durationMs / interval) > 1500)
    throw Error("Need 3–8 clients, interval >=10s, sample >=5s and <=1500 cycles");
  const restartEvery = v["restart-every"] ? count(v["restart-every"], 1500) : 0;
  if (restartEvery * interval >= durationMs) throw Error("Window too short for requested restart");
  return {
    root: resolve(v.work),
    binary: resolve(v.binary),
    clients,
    apiPort: count(v.port, 65536 - clients),
    durationMs,
    interval,
    sample,
    timeout: duration(v.timeout, 3600),
    schedule,
    parallel: schedule?.parallel ?? count(v.parallel ?? "1", Math.floor((clients - 1) / 2)),
    restartEvery,
    sam:
      v["sam-port"] && v.nodes
        ? { host: "127.0.0.1", port: count(v["sam-port"], 65535), seeds: resolve(v.nodes) }
        : undefined,
  };
}
export type Options = ReturnType<typeof parseOptions>;
