# Handoff

## Milestone 2 of 3 · feature/multi-client-soak

This branch builds on [#121](https://github.com/DarkmodeTools/mule-doctor/pull/121) and the open transfer harness in #119. Review the [plan and thresholds](../triage.md) and [soak instructions](../soak.md) before use.

- Install the updated lockfile. The hash-wasm dependency computes fresh single-part IDs. Run the CLI against disposable profiles. The default workload keeps three processes alive, rotates two roles and reserves the third for indexing.
- Read the atomic snapshot for current state, the sample and transfer journals for history and the final result for the verdict. A stale snapshot without a result needs investigation.
- Next, attach an authenticated dashboard to an operator-selected run. Keep model investigations separate from severity, review transitions and verification. Never send runtime directories, keys or raw logs to the model.
- External SAM, interrupted transfer resume, original iMule peers and overnight endurance remain separate gates.

Node 20 passed 240 tests. A three-process loopback trial verified the first payload, then the reverse-direction search timed out at 180 seconds despite a publisher acknowledgement. The runner retained a P2 discovery failure and stopped the clients. Check the search and publishing evidence before assigning the cause to Rust-Mule or to the small topology. The new searchOutcome field distinguishes a dispatched miss from preparation failure. Ctrl+C yielded exit code 130 and three stopped nodes. A separate short pilot exhausted the workload window without a requested restart, so the runner now rejects that outcome.
