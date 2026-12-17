# Handoff

## KAD discovery diagnostics

The four harness PRs below landed in order on `main` through [358190c](https://github.com/DarkmodeTools/mule-doctor/commit/358190cc792dbf599116b9d3ed7d58efda6ade40). PR Check and Docker Build passed for each merge. #121 required test retries. The [fixed loopback cases](../kad-diagnostics.md) add diagnostics on top of that baseline.

### Observations on 17 December 2026

The original 80-second workload on merged main verified A → B and timed out after 180 seconds of reverse discovery. During development of this diagnostic branch we ran three randomized, fresh labs per direction and size combination. All twelve first transfers verified. At a 25-second interval the second attempts showed three distinct outcomes.

- All six same-direction attempts stopped after indexing. Follow-up traces for both sizes captured HTTP 429 on `republish_sources` with 242 and 271 seconds left. The server reported 300-second source and 900-second keyword cooldowns. Repeat the four controls with a 16-minute interval before comparing network outcomes across directions.
- Three small reversals verified. Three large reversals reached both publication acknowledgements, dispatched the matching keyword, then returned zero hits for 180 seconds. A fresh large reversal subsequently verified, so size alone cannot explain the failures.
- In the initial six reversals the synthetic index was closest by keyword XOR distance in every success. The new receiver was closest in every timeout. These rankings were reconstructed from synthetic lab IDs. The timeline now includes the same alias rankings. In the first status window of each timed-out run, the original publisher and the index each recorded one new stored keyword hit. These aggregate observations cannot identify the exact stored tuples.

The first five-client comparison verified C → D both in sequence and in parallel. The solo run stopped during publication before search dispatch. This leaves the earlier source lookup failure unresolved. Compare only attempts that reached the source stage. A deliberately short diagnostic window correctly failed with `schedule_incomplete`.

These development runs used the same Rust-Mule revision as the previous pilots, independent synthetic loopback labs, native storage, five-second sampling and five-minute attempt budgets. They do not qualify external SAM, public I2P, legacy storage or overnight reliability. On Node 20, typechecking, lint and 253 tests passed.

### Next action

Use a Rust-Mule lab trace to compare actual peer selection, publication ACKs, accepted keyword rows, query sends, shaper decisions and accepted replies per target. Test whether the only node storing a record is the future receiver. Check whether competing jobs suppress sends to the other peers. Keep store and hit-cache evidence separate. Preserve validation and network-origin requirements. The observations do not establish a regression in [Rust-Mule #81](https://github.com/DarkmodeTools/rust-mule/pull/81). The diagnostic branch makes no Rust-Mule changes.

## Merged harness milestones

| Dependency | Change | Operator guide |
| --- | --- | --- |
| [#119](https://github.com/DarkmodeTools/mule-doctor/pull/119) | Verified standalone transfer | [Transfer harness](../transfer-harness.md) |
| [#121](https://github.com/DarkmodeTools/mule-doctor/pull/121) | Fixed severity, incident evidence and ordered human decisions | [Triage](../triage.md) |
| [#122](https://github.com/DarkmodeTools/mule-doctor/pull/122) | Long-lived clients, sampler, rotating and parallel workloads | [Soak](../soak.md) |
| [#123](https://github.com/DarkmodeTools/mule-doctor/pull/123) | Authenticated run view and opt-in schema-validated investigations | [Dashboard](../dashboard.md) |

### Earlier development pilots

Node 20 passed typechecking, lint and all 246 tests. Local Chromium verified login, recommendations with a stub model, 390-pixel layout and acknowledgement through verification on a disposable copy. The failed run remained failed. No provider calls, webhook deliveries, public I2P, external SAM, original iMule, Docker or overnight load were exercised in these checks.

Development pilots used synthetic data, the loopback relay and [Rust-Mule 715479f](https://github.com/DarkmodeTools/rust-mule/commit/715479fc3abdfee6af40f9480c7333d68a88b817). All five initial transfers matched independently recomputed MD4 and SHA-256 values. All managed processes stopped. The pilots informed implementation changes and are not qualification runs on the final tree.

| Pilot | Observation |
| --- | --- |
| Three processes, 25-second interval | First transfer passed. Reverse discovery hit the 180-second deadline despite a keyword acknowledgement. |
| Five processes, two concurrent pairs | One transfer passed. The second pair reached source lookup but did not complete within its five-minute transfer budget. |
| Short restart window | Initial source lookup consumed much of the window. No restart occurred. This exposed a missed coverage check. The runner now fails an unexercised restart request. |
| Longer restart window | Process ID changed and readiness returned. The reverse keyword search still timed out. |
| Three processes, 90-second interval | Initial transfer passed. Reverse search again timed out with no matching network result. |

The original observer still produces free-text reports for one target. The incident path is separate. Automatic model checks and P0/P1 alerts are opt-in. Check the delivery ledger and audit before retrying a failed or interrupted request.
