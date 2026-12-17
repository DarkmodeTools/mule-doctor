# Handoff

## Milestone 1 of 3 · feature/persistent-incident-triage

Base is the open verified transfer harness in #119. See [review sequence and incident policy](../triage.md). This branch adds a per-run ledger, typed integrity failures and human review. No external services are required.

- Node 20 passed all 234 checks in the test suite. A one-second loopback deadline produced a P1 readiness incident, a failed verdict and three stopped nodes.
- Retain the original failed report and use an independent regression run reference when verifying a fix. Review is an operator attestation.
- Next, keep the lab alive across transfers. Rotate fresh payloads, sample every process, and use the same incident store for threshold violations. Keep run IDs and private profiles separate.
- External SAM, Docker and extended endurance remain unverified.
