import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename, open, unlink, stat } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { join } from "node:path";
import { policy, evidenceOf, type Code, type Evidence } from "./policy.js";

type Action = "acknowledge" | "resolve" | "verify";
type State = "open" | "acknowledged" | "resolved" | "verified";
type History = { at: string; action: Action | "detected" | "reopened"; reference?: string };
export type Incident = {
  id: string;
  code: Code;
  severity: (typeof policy)[Code];
  clients: string[];
  state: State;
  firstSeen: string;
  lastSeen: string;
  occurrences: number;
  first: Evidence;
  latest: Evidence;
  history: History[];
};

export async function atomicJson(path: string, value: unknown) {
  const tmp = path + "." + randomUUID() + ".tmp";
  try {
    await writeFile(tmp, JSON.stringify(value) + "\n", { flag: "wx", mode: 0o600 });
    await rename(tmp, path);
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

export class IncidentStore {
  readonly path: string;
  constructor(root: string) {
    this.path = join(root, "incidents.json");
  }

  async list(): Promise<Incident[]> {
    try {
      const raw = JSON.parse(await readFile(this.path, "utf8"));
      if (raw.version !== 1 || !Array.isArray(raw.incidents))
        throw Error("Invalid incident ledger");
      return raw.incidents;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
      await stat(join(this.path, ".."));
      return [];
    }
  }

  private async change(edit: (rows: Incident[]) => Incident) {
    // One writer across CLI, sampler and console. A stale lock requires operator inspection.
    const lock = this.path + ".lock";
    for (let i = 0; ; i++) {
      try {
        const handle = await open(lock, "wx", 0o600);
        await handle.close();
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST" || i >= 100) throw e;
        await delay(20);
      }
    }
    try {
      const rows = await this.list();
      const updated = edit(rows);
      await atomicJson(this.path, { version: 1, incidents: rows });
      return updated;
    } finally {
      await unlink(lock);
    }
  }

  async record(code: Code, affected: string[], input: Evidence) {
    const clients = [...new Set(affected)].sort();
    if (
      !Object.hasOwn(policy, code) ||
      !clients.length ||
      clients.some((c) => !/^[a-z0-9_-]{1,48}$/.test(c))
    )
      throw Error("Invalid incident identity");
    const latest = evidenceOf(input);
    return this.change((rows) => {
      const at = new Date().toISOString();
      const previous = rows.find(
        (r) =>
          r.code === code && r.clients.join(",") === clients.join(",") && r.state !== "verified",
      );
      if (previous) {
        if (previous.state === "resolved") {
          previous.history.push({ action: "reopened", at });
          previous.state = "open";
        }
        previous.latest = latest;
        previous.lastSeen = at;
        previous.occurrences++;
        return previous;
      }
      const row: Incident = {
        id: randomUUID(),
        code,
        severity: policy[code],
        clients,
        state: "open",
        firstSeen: at,
        lastSeen: at,
        occurrences: 1,
        first: latest,
        latest,
        history: [{ at, action: "detected" }],
      };
      rows.push(row);
      return row;
    });
  }

  async review(id: string, action: Action, reference: string, occurrences: number) {
    if (typeof reference !== "string" || !/^[a-zA-Z0-9_.#-]{1,80}$/.test(reference))
      throw Error("Provide a short review or regression reference");
    return this.change((rows) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.occurrences !== occurrences)
        throw Error("Unknown or changed incident. Refresh before review");
      const next =
        action === "acknowledge" && row.state === "open"
          ? "acknowledged"
          : action === "resolve" && row.state === "acknowledged"
            ? "resolved"
            : action === "verify" && row.state === "resolved"
              ? "verified"
              : undefined;
      if (!next) throw Error("Invalid incident transition");
      row.state = next;
      row.history.push({ action, reference, at: new Date().toISOString() });
      return row;
    });
  }
}
