# Multi-client soak runs

Use a trusted machine with Node 20.19 or newer, a compatible Rust-Mule executable and space for private files. See the [transfer guide](transfer-harness.md) for the reference build. Use a fresh root for every run.

```sh
npm ci
npm run build
npm run soak -- --binary ../rust-mule/target/release/rust-mule --work ./trial-soak-01 \
  --clients 3 --duration 30m --interval 2m --sample 15s
```

The default relay is closed to outbound I2P. To test a real bridge, add both `--sam-port 7656 --nodes /absolute/path/to/lab/nodes.dat`. Verify the local router and bootstrap peers belong to an isolated lab. This option can publish synthetic data to whichever network the router reaches. Use one run per external router because session names are shared across runs.

## Workload

The client count includes one dedicated index. The other nodes rotate publisher and searcher roles. Each pair gets fresh, unpredictable 65,537 or 262,144 byte input. The runner computes a single-part eD2k ID and SHA-256 independently, waits for publication and network discovery and verifies publisher counters and received bytes. Verified publisher files move to the private archive before the next reindex. Received files stay in each node's incoming directory.

| Option | Default | Meaning |
| --- | --- | --- |
| `--clients` | 3 | 3–8 processes, including the index |
| `--parallel` | 1 | Disjoint transfer pairs per batch. Two pairs need at least five clients |
| `--duration` | 1h | Workload window after all clients are ready, up to 72h |
| `--interval` | 10m | Delay after each batch, minimum 10s. Configure at most 1,500 batches |
| `--sample` | 30s | Delay after each sample, from 5s through 5m |
| `--timeout` | 10m | Bootstrap, restart readiness or individual transfer deadline, up to 1h |
| `--port` | 19000 | First of one consecutive loopback API port per process |
| `--restart-every` | disabled | Restart the next batch's first receiver every N completed batches and wait for readiness |

Use positive whole numbers with s, m or h for time values. A batch already started may finish after the window. Discovery also has its own 180-second deadline. If restart testing is enabled, the run fails with a P2 incident when no restart occurs. Restart exercises process and session recovery between batches. Interrupted file resume needs a separate test. Native storage only.

## Fixed KAD workloads

The [KAD guide](kad-diagnostics.md) covers the seven loopback-only schedules, attempt coverage, timelines and status windows enabled by `--kad-case`.

## Measurements and verdict

- `soak.json` is the latest atomic snapshot. Check its sample timestamp to detect a stopped writer. The terminal snapshot reports the post-shutdown state.
- `samples.jsonl` contains observations from every client including readiness, peers, cumulative KAD query/response and timeout counters, SAM framing desynchronizations when available, and active transfers. Use deltas within a PID. CPU percentage and resident memory come from ps, open descriptors from Linux procfs or macOS lsof. Missing counters stay absent.
- `transfers.jsonl` records completed or failed attempts, endpoints, timing and evidence. Divide verified bytes by elapsed time for end-to-end throughput, including discovery.
- `incidents.json` follows the [review policy](triage.md). Process exit or three consecutive unavailable samples after startup stop the run. Three consecutive observations without peers raise P2. Three samples at least 64 MiB above the first ready RSS raise P3 for review. A restart resets the client baseline. A download without progress for 120 seconds raises P2.
- `result.json` is written after cleanup. A pass requires at least one verified transfer, no failed attempts, successful cleanup and no P0–P2 incidents. P0 and P1 stop the run. P2 remains a failure even if later transfers work. P3 alone is advisory. Exit codes are 0 for pass, 1 for failure and 130 for operator cancellation without a prior failure.

Keep the directory private. Limit disk use by planning up to 512 KiB per successful pair per batch plus logs, metadata and telemetry. Retained failures may also use storage. Do not run a full day until the short loopback check, external bridge pilot and disk budget are satisfactory. A local pass does not qualify router stability, mixed-client interoperability or public-network load.
