# Soak dashboard and incident investigations

Use the [soak runner](soak.md) to create a run. The dashboard attaches to one existing trusted directory, including a completed run. It never takes over the client processes.

## Local operator

Build with Node 20.19 or newer. Set a private operator token through your secret manager or read it interactively. In Bash, for example, run the following from the checkout.

```bash
npm ci
npm run build
read -rsp 'Operator token ' MULE_DOCTOR_UI_AUTH_TOKEN
export MULE_DOCTOR_UI_AUTH_TOKEN
npm run dashboard -- ./trial-soak-01
```

Open [the loopback console](http://127.0.0.1:18080/) and sign in. Change the port with `MULE_DOCTOR_UI_PORT`. The token protects both viewing and review. Keep the listener on a trusted machine. The standalone dashboard does not require a model, webhook, Rust-Mule API token or running client. It serves only the dashboard, static console assets and authentication routes. A stale or unavailable snapshot warrants checking the writer and host directly.

To use the existing full agent instead, enable its authenticated console and set `MULE_DOCTOR_SOAK_DIR` to the run path visible inside that process. Follow the **Soak dashboard** link or visit `/soak`. The full agent keeps its own startup requirements and observer schedule. Use one dashboard process per run.

## Reading the evidence

The page refreshes every ten seconds. The overview uses the workload window after bootstrap. A batch can finish past that window. Client state, KAD counters, SAM framing and process measurements show the latest sample with up to 60 recent samples for trends. A stopped process may have been ready at its last sample. The transfers panel shows the 30 most recent finished attempts and the current batch. The audit lists up to 100 investigations. Journal tails are capped at 256 KiB each.

The [incident workflow](triage.md) requires a short reference at every transition. Follow the evidence, reproduce the failure, then record the fix and a separate successful regression check. The console rejects stale occurrence counts. A verified incident leaves a failed run failed.

## Optional investigation and alert delivery

The standalone model default is off. For explicit operator investigation, set `MULE_DOCTOR_TRIAGE_MODEL=manual` and supply `OPENAI_API_KEY` securely. Select an open or acknowledged incident and choose **Investigate**. Use `auto` for event-driven investigations of open incidents, including pre-existing incidents. The default model is `gpt-5-mini`. An override via `OPENAI_MODEL` must support structured output.

The model gets the fixed code and severity, occurrence count, first and latest numeric or digest evidence, up to two preceding same-cycle samples for the affected clients and a bounded list of diagnostic checks. Client labels, PIDs, paths, secrets, operator notes, file contents and raw logs are excluded. The API call requests no storage, disables retries, uses a 20-second timeout and caps completion tokens at 1,500. No model tools are registered. Locally validated choices can only rank relevant checks and cite supplied facts. Invalid responses, unavailable providers and changed evidence are recorded without publishing advice. A suggestion does not establish a root cause.

A separate explicit `MULE_DOCTOR_TRIAGE_WEBHOOK` enables HTTPS Mattermost notifications for open P0/P1 incidents. It sends only severity, code, incident UUID and cycle. It operates independently of the model. Do not enable either integration without authorization to share that data. Existing observer reports remain separate.

Automatic delivery scans every 15 seconds and reserves one attempt per opening in `triage-delivery.json`. Failures require operator review. A stale lock after forced termination should be handled like the incident ledger lock. Inspect delivery status before any manual retry. A shared in-process gate permits one investigation at a time with a 30-second cooldown and five minutes per incident. The audit in `investigations.jsonl` records timing, trigger, outcomes, model and available token counts. Raw completions and provider errors are discarded. Protect the entire run directory.
