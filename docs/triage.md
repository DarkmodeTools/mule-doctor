# Harness milestones and incident review

The three milestones landed after the verified transfer harness in #119. See the [handoff](governance/handoff.md) for qualification results.

| Milestone | Deliverable | Acceptance check |
| --- | --- | --- |
| 1. Incident detection | Durable evidence, fixed severity, deduplication and operator decisions | A failed run leaves a reviewable incident after restart. New evidence invalidates stale reviews. |
| 2. Soak orchestration | Long-lived clients, rotating workloads and per-client measurements | Complete repeated transfers on one set of processes, detect failures and stop cleanly. |
| 3. Operator dashboard | Correlated measurements, incidents and validated investigations | Invalid model output cannot change findings, severity, workflow or the run verdict. |

## Incident policy

Each working directory owns its incident history. A single transfer failure produces an incident ID in `result.json` after successful setup. If startup fails after creating the directory, check `incidents.json` directly. A pre-existing directory is never claimed. A manual interruption alone does not raise a fault.

| Priority | Observable condition | Action |
| --- | --- | --- |
| P0 | Wrong output digest, unexpected output type or length, file replacement, or confirmed zero-filled upload | Stop the affected run. Preserve both payloads for comparison. |
| P1 | Setup, process exit, unavailability or shutdown failure | Check process and readiness evidence. |
| P2 | Discovery, source lookup or transfer failure, stalled progress, loss of peers or missing restart or diagnostic coverage | Inspect KAD, upload and download observations together. |
| P3 | Sustained memory growth | Compare process samples with baseline before diagnosing a leak. |

The [KAD cases](kad-diagnostics.md) distinguish active republish cooldowns and missing scheduled attempts as separate P2 incidents.

The single-transfer runner observes phase failures. Continuous observations such as peer loss require the soak sampler. Absence of publisher evidence fails verification without asserting data corruption. A timeout during readiness indicates the configured deadline expired, which can happen during normal bootstrap.

## Operator workflow

Build with `npm run build`. List incidents, then use the returned UUID and current occurrence count. Replace the sample references with your ticket, fix and successful regression run IDs.

```sh
npm run incidents -- ./trial-01 list
npm run incidents -- ./trial-01 acknowledge "$ID" 1 issue-42
npm run incidents -- ./trial-01 resolve "$ID" 1 fix-abc123
npm run incidents -- ./trial-01 verify "$ID" 1 regression-03
```

References allow letters, numbers, dots, dashes, underscores and # up to 80 characters. Verification is a human attestation after reviewing an independent rerun. It preserves the original failed verdict. A recurrence before verification reopens a resolved incident. A recurrence after verification gets a new ID. Repeated observations of the same code and sorted client set keep the first and latest evidence, count and decision history.

## Storage

Keep run directories private. Incident evidence is limited to stage, timing, counts, sizes and digests. Use opaque references without secrets. Atomic replacement and an exclusive lock serialize cooperating local writers. A writer killed during a change can leave `incidents.json.lock`. Stop writers, inspect and back up the ledger, then clear a confirmed stale lock. A malformed ledger blocks updates. Preserve it for recovery. The store assumes a trusted local filesystem and does not provide a tamper-proof audit log.
