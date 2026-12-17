# Verified Rust-Mule transfers

Run on a trusted host with Node.js 20.19 or newer and a Rust-Mule executable with peer transfers. The reference build is [Rust-Mule PR #81 at 715479f](https://github.com/DarkmodeTools/rust-mule/commit/715479fc3abdfee6af40f9480c7333d68a88b817). The harness uses the executable, configuration, files and HTTP API. It runs independently of the agent, Docker, OpenAI and Mattermost.

## Run one case

From the mule-doctor checkout, with Rust-Mule checked out alongside it, build and run as follows.

```sh
cargo build --locked --release --manifest-path ../rust-mule/Cargo.toml --bin rust-mule
npm ci
npm run build
npm run harness -- --binary ../rust-mule/target/release/rust-mule --work ./trial-01 --case small
```

Use a **new** working directory for each run. The parent must exist. The harness refuses to overwrite a directory. It keeps private keys, API tokens and logs there after stopping the children. Keep it private and outside version control. Only root-level `trial-*/` directories are ignored automatically.

The default API ports are 19000 through 19002 on loopback. Set `--port` to the first of three free consecutive ports. Each parallel run needs its own ports and directory. Allow several minutes for bootstrap. The default overall timeout is 600 seconds. Override it with `--timeout SECONDS` up to 86400. Discovery has its own 180-second limit. Ctrl+C or SIGTERM requests cancellation and cleanup.

| Case       |      Bytes | Purpose                                                       |
| ---------- | ---------: | ------------------------------------------------------------- |
| `small`    |     65,537 | Initial check with deterministic pseudorandom bytes           |
| `compress` |    262,144 | Highly compressible input                                     |
| `below`    |  9,727,999 | One byte short of a part                                      |
| `exact`    |  9,728,000 | Exact part with the empty trailing eD2k digest                |
| `above`    |  9,728,001 | One byte in the second part                                   |
| `resume`   | 19,521,537 | Multi-part pseudorandom payload for future interruption tests |

All cases run uninterrupted using native download storage. A pass does not establish compression on the wire, restart recovery, legacy metadata compatibility or interoperability with an original iMule peer.

## What a pass means

1. Three Rust-Mule processes start with independent state and tokens. Each must expose ready status and searches.
2. The publisher indexes one generated file with a unique keyword. Its size and eD2k ID must match a known vector. The harness waits for shared actions to finish, the keyword acknowledgement for this run and a source publication response.
3. A different node searches. Only a network hit with the same name, size and eD2k ID counts. The harness checks source availability, requesting a lookup if necessary.
4. The searcher starts a download via `POST /api/v1/downloads`. A pre-existing output, a changed download slot or a failed download fails the run. The completed row may disappear between polls.
5. The publisher's `/api/v1/uploads` entry must report a shared file, enough requested bytes and zero requests for zero-filled data. The received file must be regular with the expected length and independently checked SHA-256.
6. The harness stops all three instances on success or failure.

Progress events on stderr include the stage and elapsed milliseconds. The final stdout line contains JSON. Once setup succeeds, the harness also writes `result.json` to the run directory. Use the exit code and `passed` for automation. A failure includes the stage and reason. If setup fails, inspect stderr and stdout. Review reports before sharing, especially error messages.

A fast transfer can have `peakPolledBytes` equal to zero. The upload counter `requestedBytes` can include retries. Neither counter alone proves delivery. See [the vectors](../src/harness/vectors.ts) for the expected digests and byte generation.

## Transport and scope

The default relay binds only to loopback and forwards opaque datagrams and streams between lab destinations. It implements the subset of SAM 3.0 needed for this test. Rust-Mule performs KAD, search and peer transfers. The publisher and searcher each seed from the index node. The index seeds from both. Loopback runs space background routing requests by 300 seconds to reduce contention for the small set of peers. The relay uses synthetic identities and provides no I2P encryption, anonymity or realistic tunnel timing.

To exercise a real SAM bridge, use **only an isolated private I2P lab** with reachable lab bootstrap peers. The bridge can reach its configured network even if its listener is local. Verify isolation before use. The harness cannot verify the router's network membership. Supply both options together.

```sh
npm run harness -- --binary ../rust-mule/target/release/rust-mule --work ./trial-02 \
  --sam-port 7656 --nodes /path/to/private-lab/nodes.dat --timeout 1200
```

External mode connects to the local bridge over TCP, copies the supplied contacts into each profile's primary and fallback seed files and leaves routing settings at their defaults. The lab must support simultaneous sessions. Do not supply production profiles, public seed lists or personal files.

## Failure review

Inspect the incident IDs in the report with the [incident review CLI](triage.md). Keep the original verdict when recording a fix or an independent retest.
