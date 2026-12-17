import { mkdir, copyFile, appendFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { InstanceManager } from "../instances/instanceManager.js";
import { materializeRuntimePaths } from "../instances/instanceManagerPlanning.js";
import { ManagedInstanceDiagnosticsService } from "../instances/managedInstanceDiagnostics.js";
import { startLoopback } from "./loopback.js";

export interface LabOptions {
  root: string;
  binary: string;
  apiPort: number;
  clients?: number;
  sam?: { host: string; port: number; seeds: string };
}

export async function openLab(
  options: LabOptions,
  signal?: AbortSignal,
  created?: (root: string) => void,
) {
  const count = options.clients ?? 3;
  if (!Number.isInteger(count) || count < 3 || count > 8) throw Error("Invalid client count");
  const root = resolve(options.root);
  await mkdir(root, { mode: 0o700 });
  created?.(root);
  const manager = new InstanceManager({
    dataDir: root,
    instanceRootDir: join(root, "nodes"),
    rustMuleBinaryPath: resolve(options.binary),
    apiPortStart: options.apiPort,
    apiPortEnd: options.apiPort + count - 1,
  });
  await manager.initialize();
  const records = await manager.createPlannedInstances([
    { id: "publisher" },
    { id: "searcher" },
    { id: "index" },
    ...Array.from({ length: count - 3 }, (_, i) => ({ id: "peer" + (i + 1) })),
  ]);
  const bridge = options.sam
    ? undefined
    : await startLoopback(records.map((record) => record.runtime.stateDir));
  const close = async () => {
    try {
      const stopped = await Promise.allSettled(records.map((r) => manager.stopInstance(r.id)));
      if (stopped.some((r) => r.status === "rejected"))
        throw new Error("Failed to stop lab processes");
    } finally {
      bridge?.close();
    }
  };
  try {
    for (const [i, record] of records.entries()) {
      signal?.throwIfAborted();
      if (options.sam) {
        for (const name of ["nodes.dat", "nodes.initseed.dat", "nodes.fallback.dat"]) {
          await copyFile(options.sam.seeds, join(record.runtime.stateDir, name));
        }
      }
      await materializeRuntimePaths(record, {
        sam: {
          host: options.sam?.host ?? "127.0.0.1",
          port: options.sam?.port ?? bridge?.ports[i],
          datagramTransport: "tcp",
        },
        general: { logLevel: "info", logToFile: false, downloadStorage: "native" },
        api: { authMode: "headless_remote" },
      });
      if (bridge) {
        // Space background routing refreshes in this tiny lab. A refresh can
        // otherwise take the query budget every time a keyword job runs.
        await appendFile(
          record.runtime.configPath,
          "\n[kad]\nservice_req_min_interval_secs = 300\n",
        );
      }
      await manager.startInstance(record.id);
    }
    return {
      records,
      loopbackKadIds: bridge?.kadIds,
      restart: (id: string) => manager.restartInstance(id),
      diagnostics: new ManagedInstanceDiagnosticsService(manager, { httpTimeoutMs: 5000 }, signal),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
