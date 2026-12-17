import { parseArgs } from "node:util";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openLab } from "./lab.js";
import { runTransfer, type Stage } from "./transfer.js";
import { vectors, type Case } from "./vectors.js";

const usage =
  "npm run harness -- --binary PATH --work NEW_DIR [--case small|compress|below|exact|above|resume] [--port 19000] [--timeout 600] [--sam-port PORT --nodes LAB_NODES_DAT]";

function bounded(raw: string, max: number) {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) throw new Error("Invalid number");
  return n;
}

async function main() {
  const { values: args } = parseArgs({
    options: {
      binary: { type: "string" },
      work: { type: "string" },
      case: { type: "string", default: "small" },
      port: { type: "string", default: "19000" },
      timeout: { type: "string", default: "600" },
      "sam-port": { type: "string" },
      nodes: { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (args.help) {
    console.log(usage);
    return;
  }
  if (
    !args.binary ||
    !args.work ||
    !Object.hasOwn(vectors, args.case) ||
    Boolean(args["sam-port"]) !== Boolean(args.nodes)
  )
    throw new Error(usage);
  const options = {
    root: args.work,
    binary: args.binary,
    apiPort: bounded(args.port, 65533),
    sam:
      args["sam-port"] && args.nodes
        ? {
            host: "127.0.0.1",
            port: bounded(args["sam-port"], 65535),
            seeds: args.nodes,
          }
        : undefined,
  };
  const mode = options.sam ? "external-sam" : "loopback";
  const started = Date.now();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, bounded(args.timeout, 86400) * 1000);
  process.on("SIGINT", abort);
  process.on("SIGTERM", abort);
  const stages: { name: Stage; elapsedMs: number }[] = [];
  function stage(name: Stage) {
    const event = { name, elapsedMs: Date.now() - started };
    stages.push(event);
    console.error(JSON.stringify(event));
  }
  let lab: Awaited<ReturnType<typeof openLab>> | undefined;
  let evidence;
  let failure;
  stage("setup");
  try {
    lab = await openLab(options, controller.signal);
    evidence = await runTransfer(
      lab.diagnostics,
      vectors[args.case as Case],
      controller.signal,
      stage,
    );
  } catch (error) {
    failure = {
      stage: stages.at(-1)?.name,
      reason: controller.signal.aborted ? "aborted or timed out" : String(error),
    };
  } finally {
    controller.abort();
    stage("shutdown");
    try {
      await lab?.close();
    } catch {
      failure = { stage: "shutdown", reason: "Could not stop every managed node" };
    }
    clearTimeout(timer);
    process.off("SIGINT", abort);
    process.off("SIGTERM", abort);
  }
  if (failure || !evidence) process.exitCode = 1;
  const report = {
    mode,
    fixture: args.case,
    passed: !!evidence && !failure,
    stages,
    evidence,
    failure,
    elapsedMs: Date.now() - started,
  };
  if (lab)
    await writeFile(join(options.root, "result.json"), JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
      mode: 0o600,
    });
  console.log(JSON.stringify(report));
}

main().catch((error) => {
  console.error(String(error));
  console.error(usage);
  process.exitCode = 1;
});
