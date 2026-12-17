# Reproducing KAD discovery and source failures

Use these fixed workloads to distinguish a repeat-transfer failure from a direction, size or concurrency effect. They use the [soak runner](soak.md), native storage, synthetic data and a closed loopback SAM relay. Every run starts fresh clients. A run keeps those clients alive across batches. No external router, provider or webhook is needed.

## Run one case

Use Node 20.19 or newer and a [compatible Rust-Mule build](transfer-harness.md). Record both revisions and the binary digest. Start with an unused private directory and free consecutive API ports.

```sh
npm ci
npm run build
npm run soak -- --binary ../rust-mule/target/release/rust-mule \
  --work ./kad-reverse-small-01 --port 19520 --kad-case reverse-small \
  --interval 25s --sample 5s --timeout 5m
```

The case selects client count, pair order, parallelism and payload sizes. Omit `--clients`, `--parallel`, `--restart-every`, `--sam-port` and `--nodes`. Without `--kad-case` the normal rotating workload and its defaults apply.

The index seeds the lab. A is `publisher`, B is `searcher`, C is `peer1` and D is `peer2`. These client names remain fixed as their roles change. Each attempt gets a fresh keyword, file ID and independently checked digest. After verification the runner archives the sender's shared file. Received files remain in the incoming directory.

| Case              | Clients including index | First batch                        | Second batch         |
| ----------------- | ----------------------- | ---------------------------------- | -------------------- |
| `repeat-small`    | 3                       | A → B, 65,537 bytes                | A → B, 65,537 bytes  |
| `reverse-small`   | 3                       | A → B, 65,537 bytes                | B → A, 65,537 bytes  |
| `repeat-large`    | 3                       | A → B, 65,537 bytes                | A → B, 262,144 bytes |
| `reverse-large`   | 3                       | A → B, 65,537 bytes                | B → A, 262,144 bytes |
| `source-alone`    | 5                       | C → D, 65,537 bytes                | —                    |
| `source-serial`   | 5                       | A → B, 65,537 bytes                | C → D, 65,537 bytes  |
| `source-parallel` | 5                       | A → B and C → D, 65,537 bytes each | —                    |

**Choose the interval for the question.** The 25-second setting reproduces the short pilot. With [Rust-Mule 715479f](https://github.com/DarkmodeTools/rust-mule/blob/715479fc3abdfee6af40f9480c7333d68a88b817/src/shared_ops.rs#L16-L17) this intentionally exercises an active cooldown on a repeat publisher. Source republishing has a 300-second hold and keyword republishing a 900-second hold. A blocked attempt gives no evidence about network discovery. To compare discovery after those holds expire, use `--interval 16m` for **all four** three-client cases. Keep the default one-hour workload window. Check the server's reported cooldowns if testing a different revision. Do not disable rate limits or extend the discovery deadline.

Use three fresh runs per direction and size combination in randomized order. Compare second attempts only after confirming the first transfer succeeded. For the five-client controls, compare C → D across the three schedules. Hold timing and build settings fixed and keep failures in the record.

A case stops after its last batch. The default between-batch delay is 25 seconds. The duration window still limits batch starts after readiness. A window that expires before all scheduled attempts raises a P2 `schedule_incomplete` incident. Interruptions and fatal failures retain their existing handling. An attempt has a separate 180-second discovery deadline covering preparation, acknowledgement waits and keyword search. The overall transfer timeout also includes source lookup, download and verification.

## Read the evidence

1. Check `result.json` for `kadCase`, `expectedAttempts`, completed and failed counts, process cleanup and verdict. Match `transfers.jsonl` and `kad.jsonl` by cycle and file ID. Parallel attempts can finish out of order.
2. Each attempted transfer writes one timeline to `kad.jsonl` as it exits. Add event `atMs` to attempt `startMs` to align it with run-relative sample times. The timeline records action outcomes and queue counts from `/shared/actions`, exact local indexing, and publication flags from `/searches` and `/shared`. Source acknowledgement is checked only after keyword acknowledgement. An absent flag means unobserved. A `preparation_timeout` precedes search dispatch.
3. An `action_error` records the action, HTTP status if known and remaining seconds from the previous action snapshot when available. A republish HTTP 429 with a positive matching cooldown raises `publication_cooldown` (P2). Other rejections retain the stage classification. The optional `failure` field distinguishes HTTP errors, request timeouts, attempt deadlines, cancellation and other failures without logging error text.
4. Compare the keyword IDs, when available, at publication and dispatch. Dispatch records acceptance by the HTTP API. It cannot establish datagram delivery. Each changed result snapshot from `/searches/{id}` partitions hits by the first mismatch in origin, file ID, size and filename. Only an exact network hit counts. A `timed_out` outcome follows dispatch. A zero total distinguishes absence of returned hits from rejected hits.
5. Each `source_queued` records a successful queue response from `POST /kad/search_sources`. A matching file with a usable source from `GET /kad/sources/{file_id}` produces `source_available`. This can occur before a queue request if a source already exists. The `verified` event requires uploader evidence, no zero fill and verified bytes. Use the final verdict for archive and shutdown errors.
6. In `samples.jsonl`, inspect each client's `kad` fields from `/status`. Compare successive snapshots by client, PID and `uptime_secs`. Multiple samples can repeat a reporting window, and fast runs can end before a refresh. Read the keyword store and hit cache sizes as separate gauges. Count window events such as `recv_publish_key_reqs`, `sent_search_key_reqs` and `source_search_misses` at most once per window. Omitted values are unknown. The counters aggregate all jobs on that client.

The timeline excludes raw API responses, credentials, destinations, filenames and packet bodies. Keep the full lab directory private. The ordinary runtime files contain authentication material. No timeline contents are sent to the model.

## Compare placement

`keywordDistanceOrder` and `fileDistanceOrder` rank every synthetic lab client by unsigned 128-bit XOR distance to the dispatched keyword and file ID respectively. The first alias is closest. The keyword ranking is absent without a valid dispatch ID. These rankings use the relay's generated public node IDs. They include both endpoints, even the client performing the operation. Exclude the sender when considering remote publication candidates and the receiver when considering remote search candidates. Actual routing eligibility, peer health, pacing and successful sends can all change the order. The runner never decodes SAM datagrams or logs node IDs.

## Interpretation limits

A publication acknowledgement does not identify which node stored the exact tuple. A bootstrap seed can be bypassed. Window counts alone cannot map a packet to a job. Keep the relay opaque. When per-key evidence is needed, request an authenticated lab-only diagnostic from Rust-Mule that reports publication and search targets by opaque peer alias, send decisions, accepted rows and response matches. Avoid polling the keyword result cache on an index as evidence of its publication store. Reads can affect keyword interest.
