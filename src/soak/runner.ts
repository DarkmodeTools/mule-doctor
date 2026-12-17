import { timeline, republishCooldown, failureDetails, distanceOrder } from "./kadEvidence.js";
import { appendFile, mkdir, rename } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { openLab } from "../harness/lab.js";
import { DiscoveryMiss, ready, runTransfer, type Stage } from "../harness/transfer.js";
import { IncidentStore, atomicJson } from "../incidents/store.js";
import { IntegrityError, failureCode, policy } from "../incidents/policy.js";
import { sample, Thresholds, type Sample } from "./telemetry.js";
import { freshVector, pairs } from "./workload.js";
import type { Options } from "./options.js";

type Lab = Awaited<ReturnType<typeof openLab>>;
export interface RunState {
  id: string;
  startedAt: string;
  mode: string;
  kadCase?: string;
  expectedAttempts?: number;
  durationMs: number;
  intervalMs: number;
  sampleMs: number;
  status: "starting" | "running" | "stopping" | "cancelled" | "failed" | "passed";
  sampledAt?: string;
  workloadStartedMs?: number;
  parallel: number;
  restartEvery: number;
  samples: number;
  timeoutMs: number;
  elapsedMs: number;
  cycle: number;
  bytes: number;
  completed: number;
  failed: number;
  restarts: number;
  clients: Sample[];
  active: { publisher: string; searcher: string; stage: Stage; bytes: number; size: number }[];
}

export async function soak(opts: Options, interrupt: AbortSignal) {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const state: RunState = {
    id: randomUUID(),
    startedAt: new Date().toISOString(),
    kadCase: opts.schedule?.name,
    expectedAttempts: opts.schedule?.attempts,
    mode: opts.sam ? "external-sam" : "loopback",
    durationMs: opts.durationMs,
    intervalMs: opts.interval,
    sampleMs: opts.sample,
    status: "starting",
    samples: 0,
    parallel: opts.parallel,
    restartEvery: opts.restartEvery,
    timeoutMs: opts.timeout,
    elapsedMs: 0,
    cycle: 0,
    bytes: 0,
    completed: 0,
    failed: 0,
    restarts: 0,
    clients: [],
    active: [],
  };
  const root = opts.root;
  const store = new IncidentStore(root);
  const stop = new AbortController();
  const signal = AbortSignal.any([interrupt, stop.signal]);
  const thresholds = new Thresholds();
  const archive = join(root, "archive");
  const journal = (name: string, value: unknown) =>
    appendFile(join(root, name + ".jsonl"), JSON.stringify(value) + "\n", { mode: 0o600 });
  const snapshot = () => atomicJson(join(root, "soak.json"), { ...state, elapsedMs: elapsed() });
  let owned = false,
    failed = false,
    booting = true,
    restarting: string | undefined;
  let phase: Stage = "setup";
  let sampler: Promise<void> | undefined;
  let opened: Lab | undefined;
  let ids: string[] = [];
  async function monitor(lab: Lab) {
    while (!signal.aborted) {
      const excluded = restarting;
      const clients = await Promise.all(
        ids.map((id) => sample(lab.diagnostics, id, !!opts.schedule)),
      );
      if (signal.aborted) return;
      state.samples++;
      state.clients = clients;
      state.sampledAt = new Date().toISOString();
      await journal("samples", {
        cycle: state.cycle,
        at: state.sampledAt,
        elapsedMs: elapsed(),
        clients,
        active: state.active,
      });
      for (const row of clients) {
        if (excluded === row.id || restarting === row.id || (booting && row.running)) continue;
        for (const alert of thresholds.observe(row)) {
          await store.record(alert.code, [row.id], {
            stage: "sampling",
            cycle: state.cycle,
            elapsedMs: elapsed(),
            rssKiB: row.rssKiB,
            baselineKiB: alert.baselineKiB,
            peers: row.peers,
            consecutive: alert.consecutive,
          });
          if (policy[alert.code] === "P1") {
            failed = true;
            stop.abort();
            return;
          }
        }
      }
      await snapshot();
      await sleep(opts.sample, undefined, { signal });
    }
  }

  async function warm(lab: Lab, id: string, deadline: AbortSignal) {
    const diag = lab.diagnostics;
    await ready(diag.getClientForInstance(await diag.getInstanceRecord(id)), deadline, async () => {
      if ((await diag.getInstanceRecord(id)).status !== "running") throw Error("Node exited");
    });
  }

  async function transfer(lab: Lab, pair: { publisher: string; searcher: string }) {
    const vector = await freshVector(state.cycle, opts.schedule?.batches[state.cycle - 1].size);
    const task = { ...pair, stage: "readiness" as Stage, bytes: 0, size: vector.size };
    state.active.push(task);
    const began = elapsed();
    const history = opts.schedule ? timeline(() => elapsed() - began) : undefined;
    let failure: ReturnType<typeof failureDetails> | undefined;
    const affected = [pair.publisher, pair.searcher];
    const event = {
      cycle: state.cycle,
      ...pair,
      startedAt: new Date().toISOString(),
      fileId: vector.id,
      size: vector.size,
      sha256: vector.sha256,
    };
    const limit = AbortSignal.timeout(opts.timeout);
    let lastProgress = began;
    const stalled = new AbortController();
    const guard = setInterval(() => {
      if (task.stage === "download" && elapsed() - lastProgress >= 120000) stalled.abort();
    }, 1000);
    try {
      const evidence = await runTransfer(
        lab.diagnostics,
        vector,
        AbortSignal.any([signal, limit, stalled.signal]),
        (stage) => {
          task.stage = stage;
          lastProgress = elapsed();
        },
        pair,
        (bytes) => {
          task.bytes = bytes;
          lastProgress = elapsed();
        },
        history?.trace,
      );
      const publisher = lab.records.find((row) => row.id === pair.publisher)!;
      // Retain verified bytes outside the share so reindex cannot republish old jobs.
      await rename(
        join(publisher.runtime.sharedDir, evidence.fileName),
        join(archive, vector.id + ".bin"),
      );
      await journal("transfers", {
        ...event,
        passed: true,
        elapsedMs: elapsed() - began,
        evidence,
      });
      state.completed++;
      state.bytes += vector.size;
    } catch (error) {
      if (history) failure = failureDetails(error, limit.aborted, signal.aborted);
      if (signal.aborted && !(error instanceof IntegrityError)) return;
      state.failed++;
      const cooldownRemainingSecs = republishCooldown(history?.events.at(-1));
      const code =
        error instanceof IntegrityError
          ? "integrity"
          : stalled.signal.aborted
            ? "stalled"
            : cooldownRemainingSecs
              ? "publication_cooldown"
              : failureCode(task.stage, error);
      if (policy[code] === "P0" || policy[code] === "P1") {
        failed = true;
        stop.abort();
      }
      const incident = await store.record(code, affected, {
        stage: task.stage,
        cycle: state.cycle,
        elapsedMs: elapsed(),
        cooldownRemainingSecs,
        searchOutcome: error instanceof DiscoveryMiss ? error.outcome : undefined,
        fixtureId: vector.id,
        expectedSha256: vector.sha256,
        expectedBytes: vector.size,
        observedBytes: error instanceof IntegrityError ? error.observedBytes : task.bytes,
        actualSha256: error instanceof IntegrityError ? error.actualSha256 : undefined,
      });
      await journal("transfers", {
        ...event,
        passed: false,
        elapsedMs: elapsed() - began,
        stage: task.stage,
        incidentId: incident.id,
        code,
      });
    } finally {
      clearInterval(guard);
      state.active = state.active.filter((entry) => entry !== task);
      if (history) {
        const dispatch = history.events.find((e) => e.event === "dispatch");
        await journal("kad", {
          runId: state.id,
          kadCase: state.kadCase,
          ...event,
          startMs: began,
          elapsedMs: elapsed() - began,
          lastStage: task.stage,
          failure,
          keywordDistanceOrder: distanceOrder(ids, lab.loopbackKadIds, dispatch?.keywordId),
          fileDistanceOrder: distanceOrder(ids, lab.loopbackKadIds, vector.id),
          events: history.events,
        });
      }
    }
  }
  try {
    interrupt.throwIfAborted();
    const lab = (opened = await openLab(opts, signal, () => {
      owned = true;
    }));
    await mkdir(archive, { mode: 0o700 });
    ids = lab.records.map((row) => row.id);
    await snapshot();
    phase = "readiness";
    sampler = monitor(lab).catch((error) => {
      if (signal.aborted && error.name === "AbortError") return;
      failed = true;
      stop.abort();
      console.error("Sampling failed");
    });
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(opts.timeout)]);
    await Promise.all(ids.map((id) => warm(lab, id, deadline)));
    booting = false;
    state.status = "running";
    state.workloadStartedMs = elapsed();
    const end = state.workloadStartedMs + opts.durationMs;
    while (elapsed() < end && !signal.aborted) {
      const planned = opts.schedule?.batches[state.cycle];
      state.cycle++;
      const batch = planned?.pairs ?? pairs(ids, state.cycle, opts.parallel);
      if (opts.restartEvery && state.cycle > 1 && (state.cycle - 1) % opts.restartEvery === 0) {
        phase = "readiness";
        restarting = batch[0].searcher;
        thresholds.reset(restarting);
        await lab.restart(restarting);
        await warm(lab, restarting, AbortSignal.any([signal, AbortSignal.timeout(opts.timeout)]));
        state.restarts++;
        restarting = undefined;
      }
      phase = "download";
      const results = await Promise.allSettled(batch.map((pair) => transfer(lab, pair)));
      const rejection = results.find((r) => r.status === "rejected");
      if (rejection) throw rejection.reason;
      if (signal.aborted || state.cycle === opts.schedule?.batches.length) break;
      await sleep(Math.min(opts.interval, Math.max(0, end - elapsed())), undefined, { signal });
    }
  } catch (error) {
    if (!signal.aborted) {
      failed = true;
      if (owned)
        await store.record(
          failureCode(phase, error),
          restarting ? [restarting] : ids.length ? ids : ["lab"],
          { stage: phase, cycle: state.cycle, elapsedMs: elapsed() },
        );
      else throw error;
    }
  } finally {
    state.status = "stopping";
    stop.abort();
    await sampler;
    try {
      await opened?.close();
    } catch {
      failed = true;
      await store.record("shutdown", ids, {
        stage: "shutdown",
        cycle: state.cycle,
        elapsedMs: elapsed(),
      });
    }
  }
  if (
    !failed &&
    !interrupt.aborted &&
    opts.schedule &&
    state.completed + state.failed !== opts.schedule.attempts
  ) {
    failed = true;
    await store.record("schedule_incomplete", ids, {
      stage: "setup",
      cycle: state.cycle,
      elapsedMs: elapsed(),
    });
  }
  // A short window can expire before a requested restart ever happens.
  if (!failed && !interrupt.aborted && opts.restartEvery && state.restarts === 0) {
    failed = true;
    await store.record("restart_missing", ids, {
      stage: "readiness",
      cycle: state.cycle,
      elapsedMs: elapsed(),
    });
  }
  const incidents = await store.list();
  if (opened) state.clients = await Promise.all(ids.map((id) => sample(opened!.diagnostics, id)));
  failed ||= state.failed > 0 || incidents.some((i) => i.severity !== "P3");
  state.status = failed
    ? "failed"
    : interrupt.aborted
      ? "cancelled"
      : state.completed
        ? "passed"
        : "failed";
  state.elapsedMs = elapsed();
  await snapshot();
  await atomicJson(join(root, "result.json"), {
    ...state,
    passed: state.status === "passed",
    incidentIds: incidents.map((i) => i.id),
  });
  return state;
}
