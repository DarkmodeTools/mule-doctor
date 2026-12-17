import { join } from "node:path";
import { appendFile, open, unlink, readFile } from "node:fs/promises";
import { IncidentStore, atomicJson, type Incident } from "../incidents/store.js";
import { facts, validate, type Model } from "./model.js";
import { LlmInvocationGate } from "../llm/invocationGate.js";
import { RequestError } from "../operatorConsole/http.js";
import { readTailLines } from "../operatorConsole/files.js";

export type Audit = {
  id: string;
  occurrences: number;
  at: string;
  durationMs: number;
  model: string;
  tokens?: number;
  trigger: "automatic" | "operator";
  outcome: "accepted" | "rejected" | "unavailable" | "stale";
  advice?: ReturnType<typeof validate>;
};
interface Options {
  model?: Model;
  auto?: boolean;
  notify?: (row: Incident) => Promise<void>;
}

export class Investigations {
  readonly store: IncidentStore;
  private gate = new LlmInvocationGate();
  private timer?: NodeJS.Timeout;
  private running = false;
  constructor(
    readonly root: string,
    private opts: Options = {},
  ) {
    this.store = new IncidentStore(root);
  }
  get enabled() {
    return Boolean(this.opts.model);
  }
  get automatic() {
    return Boolean(this.opts.auto && this.opts.model);
  }
  get notifications() {
    return Boolean(this.opts.notify);
  }
  async history() {
    const lines = await readTailLines(join(this.root, "investigations.jsonl"), 100, 256 * 1024);
    return lines.map((line) => JSON.parse(line) as Audit).reverse();
  }
  private async current(id: string, occurrences: number) {
    const row = (await this.store.list()).find((r) => r.id === id);
    if (!row || row.occurrences !== occurrences || !["open", "acknowledged"].includes(row.state))
      throw new RequestError(409, "Incident changed. Refresh before investigating.");
    return row;
  }
  async investigate(id: string, occurrences: number, trigger: Audit["trigger"] = "operator") {
    const model = this.opts.model;
    if (!model) throw new RequestError(409, "Model investigations are disabled");
    const row = await this.current(id, occurrences);
    const samples = await readTailLines(join(this.root, "samples.jsonl"), 60, 256 * 1024);
    const input = facts(
      row,
      samples.map((line) => JSON.parse(line)),
    );
    const decision = this.gate.tryAcquire([
      { key: "incident", cooldownMs: 30000 },
      { key: "incident/" + id, cooldownMs: 300000 },
    ]);
    if (!decision.ok)
      throw new RequestError(429, "Investigation busy. Retry in " + decision.retryAfterSec + "s");
    const start = Date.now();
    const audit: Audit = {
      id,
      occurrences,
      model: model.name,
      trigger,
      at: new Date(start).toISOString(),
      durationMs: 0,
      outcome: "unavailable",
    };
    try {
      try {
        const response = await model.ask(input);
        audit.tokens = response.tokens;
        audit.outcome = "rejected";
        const advice = validate(input, response.raw);
        audit.outcome = "stale";
        await this.current(id, occurrences);
        audit.advice = advice;
        audit.outcome = "accepted";
      } catch {
        /* Discard provider errors, raw text and stale recommendations. */
      }
      audit.durationMs = Date.now() - start;
      await appendFile(join(this.root, "investigations.jsonl"), JSON.stringify(audit) + "\n", {
        mode: 0o600,
      });
      return audit;
    } finally {
      decision.lease.release();
    }
  }
  start() {
    if (this.timer || (!this.automatic && !this.notifications)) return;
    const tick = () => void this.scan().catch(() => console.warn("Incident scan unavailable"));
    tick();
    this.timer = setInterval(tick, 15000);
  }
  stop() {
    clearInterval(this.timer);
    this.timer = undefined;
  }
  async scan() {
    if (this.running) return;
    this.running = true;
    const path = join(this.root, "triage-delivery.json");
    const lock = path + ".lock";
    try {
      const handle = await open(lock, "wx", 0o600);
      await handle.close();
      try {
        let events: Record<string, string> = {};
        try {
          events = JSON.parse(await readFile(path, "utf8"));
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
        }
        const rows = (await this.store.list())
          .filter((row) => row.state === "open")
          .sort((a, b) => a.severity.localeCompare(b.severity));
        // One attempt per opening, including after restart. Manual retry is explicit.
        for (const row of rows) {
          const key = row.id + "/" + row.history.length;
          if (this.opts.notify && ["P0", "P1"].includes(row.severity) && !events["notify/" + key]) {
            facts(row);
            events["notify/" + key] = "attempted";
            await atomicJson(path, events);
            try {
              await this.opts.notify(row);
              events["notify/" + key] = "sent";
            } catch {
              events["notify/" + key] = "failed";
            }
            await atomicJson(path, events);
          }
          if (this.automatic && !events["model/" + key]) {
            events["model/" + key] = "attempted";
            await atomicJson(path, events);
            try {
              const audit = await this.investigate(row.id, row.occurrences, "automatic");
              events["model/" + key] = audit.outcome;
            } catch (error) {
              if (error instanceof RequestError && [429, 409].includes(error.statusCode))
                delete events["model/" + key];
              else events["model/" + key] = "failed";
            }
            await atomicJson(path, events);
            break;
          }
        }
      } finally {
        await unlink(lock);
      }
    } finally {
      this.running = false;
    }
  }
}
