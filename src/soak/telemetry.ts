import { kadStatus } from "./kadEvidence.js";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { readdir } from "node:fs/promises";
import type { ManagedInstanceDiagnosticsService } from "../instances/managedInstanceDiagnostics.js";
import type { Code } from "../incidents/policy.js";

const run = promisify(execFile);
async function resources(pid: number) {
  const args = ["-p", String(pid), "-o", "rss=,pcpu="];
  const stats: { rssKiB?: number; cpuPct?: number; fds?: number } = {};
  const opts = { timeout: 2000, maxBuffer: 512000, env: { ...process.env, LC_ALL: "C" } };
  try {
    const { stdout } = await run("ps", args, opts);
    const [rss, cpu] = stdout.trim().split(/\s+/).map(Number);
    if (Number.isSafeInteger(rss) && rss > 0) stats.rssKiB = rss;
    if (Number.isFinite(cpu) && cpu >= 0) stats.cpuPct = cpu;
  } catch {
    /* optional platform counters */
  }
  try {
    if (process.platform === "linux") stats.fds = (await readdir("/proc/" + pid + "/fd")).length;
    if (process.platform === "darwin") {
      const { stdout } = await run("/usr/sbin/lsof", ["-nP", "-p", String(pid), "-Ff"], opts);
      stats.fds = stdout.split("\n").filter((line) => /^f\d+/.test(line)).length;
    }
  } catch {
    /* leave unsupported metrics absent */
  }
  return stats;
}

export interface Sample {
  id: string;
  running: boolean;
  ready: boolean;
  pid?: number;
  rssKiB?: number;
  cpuPct?: number;
  fds?: number;
  peers?: number;
  sent?: number;
  matched?: number;
  timeouts?: number;
  samDesync?: number;
  kad?: Record<string, number>;
}

export async function sample(
  diagnostics: ManagedInstanceDiagnosticsService,
  id: string,
  diagnostic = false,
): Promise<Sample> {
  const record = await diagnostics.getInstanceRecord(id);
  const pid = record.currentProcess?.pid;
  if (record.status !== "running" || !pid) return { id, running: false, ready: false };
  const client = diagnostics.getClientForInstance(record);
  const result: Sample = { id, pid, running: true, ready: false };
  const metrics = resources(pid);
  try {
    await client.loadToken();
    const { ready, status } = await client.getReadiness();
    const counter = (name: string) => (typeof status[name] === "number" ? status[name] : undefined);
    result.ready = ready;
    if (diagnostic) result.kad = kadStatus(status);
    result.sent = counter("sent_reqs_total");
    result.matched = counter("tracked_out_matched_total");
    result.timeouts = counter("timeouts_total");
    result.samDesync = counter("sam_framing_desync_total");
    if (ready) result.peers = (await client.getPeers(true)).length;
  } catch {
    /* API availability is independent of OS process state. */
  }
  return { ...result, ...(await metrics) };
}

export class Thresholds {
  private history = new Map<
    string,
    { pid?: number; baseline?: number; missing: number; empty: number; growth: number }
  >();
  reset(id: string) {
    this.history.delete(id);
  }
  observe(row: Sample) {
    const alerts: { code: Code; consecutive: number; baselineKiB?: number }[] = [];
    if (!row.running)
      return [{ code: "process_exit" as Code, consecutive: 1, baselineKiB: undefined }];
    const prev = this.history.get(row.id);
    const state =
      prev && prev.pid === row.pid
        ? prev
        : {
            pid: row.pid,
            baseline: undefined as number | undefined,
            missing: 0,
            empty: 0,
            growth: 0,
          };
    if (row.ready) state.baseline ??= row.rssKiB;
    state.missing = row.ready ? 0 : state.missing + 1;
    state.empty = row.ready && row.peers === 0 ? state.empty + 1 : 0;
    state.growth =
      state.baseline && row.rssKiB && row.rssKiB >= state.baseline + 65536 ? state.growth + 1 : 0;
    if (state.missing >= 3) alerts.push({ code: "unavailable", consecutive: state.missing });
    if (state.empty >= 3) alerts.push({ code: "peer_loss", consecutive: state.empty });
    if (state.growth >= 3)
      alerts.push({
        code: "memory_growth",
        consecutive: state.growth,
        baselineKiB: state.baseline,
      });
    this.history.set(row.id, state);
    return alerts;
  }
}
