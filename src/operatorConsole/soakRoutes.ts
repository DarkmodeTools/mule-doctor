import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { readTailLines } from "./files.js";
import { RequestError, sendJson } from "./http.js";
import { Investigations } from "../investigations/service.js";
import { openAiModel } from "../investigations/model.js";
import type { RunState } from "../soak/runner.js";

export function dashboardFor(root: string, env = process.env) {
  const mode = env.MULE_DOCTOR_TRIAGE_MODEL ?? "off";
  if (!["off", "manual", "auto"].includes(mode)) throw Error("Invalid triage model mode");
  const key = env.OPENAI_API_KEY;
  if (mode !== "off" && !key) throw Error("OPENAI_API_KEY must be configured for triage");
  const webhook = env.MULE_DOCTOR_TRIAGE_WEBHOOK;
  if (webhook && new URL(webhook).protocol !== "https:")
    throw Error("Triage webhook requires HTTPS");
  return new Investigations(resolve(root), {
    model: mode !== "off" && key ? openAiModel(key, env.OPENAI_MODEL) : undefined,
    auto: mode === "auto",
    notify: webhook
      ? async (row) => {
          const response = await fetch(webhook, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            redirect: "error",
            signal: AbortSignal.timeout(5000),
            body: JSON.stringify({
              text:
                "mule-doctor " +
                row.severity +
                " · " +
                row.code +
                " · incident " +
                row.id +
                " · cycle " +
                row.latest.cycle,
            }),
          });
          await response.body?.cancel();
          if (!response.ok) throw Error("Notification rejected");
        }
      : undefined,
  });
}

async function command(req: IncomingMessage) {
  if (!req.headers["content-type"]?.startsWith("application/json"))
    throw new RequestError(415, "JSON required");
  let text = "";
  req.setEncoding("utf8");
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 2048) throw new RequestError(413, "Payload too large");
  }
  try {
    const { id, occurrences, action, reference } = JSON.parse(text);
    if (typeof id !== "string" || !Number.isSafeInteger(occurrences) || occurrences < 1)
      throw Error();
    if (
      action !== "investigate" &&
      (!["acknowledge", "resolve", "verify"].includes(action) || typeof reference !== "string")
    )
      throw Error();
    return { id, occurrences, action, reference };
  } catch {
    throw new RequestError(400, "Invalid incident command");
  }
}

export async function dashboardData(service: Investigations) {
  const tail = async (name: string, n: number) =>
    (await readTailLines(join(service.root, name + ".jsonl"), n, 256 * 1024)).map((line) =>
      JSON.parse(line),
    );
  const [run, incidents, history, samples, transfers] = await Promise.all([
    readFile(join(service.root, "soak.json"), "utf8").then((data) => JSON.parse(data) as RunState),
    service.store.list(),
    service.history(),
    tail("samples", 60),
    tail("transfers", 30),
  ]);
  const stale =
    ["starting", "running", "stopping"].includes(run.status) &&
    Date.now() - (Date.parse(run.sampledAt ?? run.startedAt) || 0) >
      Math.max(30000, run.sampleMs * 3);
  return {
    run,
    stale,
    incidents,
    history,
    samples,
    transfers: transfers.reverse(),
    enabled: service.enabled,
    automatic: service.automatic,
    notifications: service.notifications,
  };
}

export async function soakRoute(
  service: Investigations | undefined,
  req: IncomingMessage,
  res: ServerResponse,
) {
  if (!service) throw new RequestError(404, "No soak configured");
  try {
    if (req.method === "GET") {
      sendJson(res, 200, await dashboardData(service));
      return;
    }
    if (req.method !== "POST") throw new RequestError(405, "Unsupported method");
    const { id, action, occurrences, reference } = await command(req);
    if (action === "investigate") {
      sendJson(res, 200, await service.investigate(id, occurrences));
      return;
    }
    try {
      sendJson(res, 200, await service.store.review(id, action, reference, occurrences));
    } catch {
      throw new RequestError(409, "Review rejected. Check the reference and refresh the incident.");
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(503, "Run data unavailable. Check the selected run and retry.");
  }
}
