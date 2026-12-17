# Handoff

## Milestone 3 of 3 · feature/soak-dashboard-investigations

Review and merge in order. Keep the stack open until the individual changes have been reviewed. Check the base and file list before each merge. The workflows currently target main, so retarget and run CI before merging each milestone.

| Dependency | Change | Operator guide |
| --- | --- | --- |
| [#119](https://github.com/DarkmodeTools/mule-doctor/pull/119) | Verified standalone transfer | [Transfer harness](../transfer-harness.md) |
| [#121](https://github.com/DarkmodeTools/mule-doctor/pull/121) | Fixed severity, incident evidence and ordered human decisions | [Triage](../triage.md) |
| [#122](https://github.com/DarkmodeTools/mule-doctor/pull/122) | Long-lived clients, sampler, rotating and parallel workloads | [Soak](../soak.md) |
| This branch | Authenticated run view and opt-in schema-validated investigations | [Dashboard](../dashboard.md) |

### Verification and open issues

Node 20 passed typechecking, lint and all 246 tests. Local Chromium verified login, recommendations with a stub model, 390-pixel layout and acknowledgement through verification on a disposable copy. The failed run remained failed. No provider calls, webhook deliveries, public I2P, external SAM, original iMule, Docker or overnight load were exercised in these checks.

Development pilots used synthetic data, the loopback relay and [Rust-Mule 715479f](https://github.com/DarkmodeTools/rust-mule/commit/715479fc3abdfee6af40f9480c7333d68a88b817). All five initial transfers matched independently recomputed MD4 and SHA-256 values. All managed processes stopped. The pilots informed implementation changes and are not qualification runs on the final tree.

| Pilot | Observation |
| --- | --- |
| Three processes, 25-second interval | First transfer passed. Reverse discovery hit the 180-second deadline despite a keyword acknowledgement. |
| Five processes, two concurrent pairs | One transfer passed. The second pair reached source lookup but did not complete within its five-minute transfer budget. |
| Short restart window | Initial source lookup consumed much of the window. No restart occurred. This exposed a missed coverage check. The runner now fails an unexercised restart request. |
| Longer restart window | Process ID changed and readiness returned. The reverse keyword search still timed out. |
| Three processes, 90-second interval | Initial transfer passed. Reverse search again timed out with no matching network result. |

### Next investigation

Reproduce the reverse discovery timeout before scheduling a long soak. Compare the acknowledged keyword, index storage observations, receiver search state and source counters at the same cycle. Separate same-direction repeats from role rotation and compare loopback with a private real bridge. Keep the network-origin, file identity and integrity checks intact. Existing evidence does not isolate Rust-Mule, relay topology or pacing as the cause.

The original observer still produces free-text reports for one target. The incident path is separate. Automatic model checks and P0/P1 alerts are opt-in. Check the delivery ledger and audit before retrying a failed or interrupted request.
