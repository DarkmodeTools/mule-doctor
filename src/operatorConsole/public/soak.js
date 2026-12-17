/* global document, window */
import { fetchJson, postJson } from "./api.js";
const byId = (id) => document.getElementById(id);
function element(type, text, cls) {
  const node = document.createElement(type);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function badge(text) {
  return element("span", text, "badge " + text);
}
function seconds(ms) {
  if (!Number.isFinite(ms)) return "—";
  const s = Math.floor(ms / 1000);
  return s >= 3600
    ? Math.floor(s / 3600) + "h " + Math.floor((s / 60) % 60) + "m"
    : s >= 60
      ? Math.floor(s / 60) + "m " + (s % 60) + "s"
      : s + "s";
}
function size(n) {
  if (!Number.isFinite(n)) return "—";
  if (n < 1024) return Math.round(n) + " B";
  return n < 1048576 ? (n / 1024).toFixed(1) + " KiB" : (n / 1048576).toFixed(1) + " MiB";
}
const time = (iso) => new Date(iso).toLocaleString();
function table(id, heads, rows, empty) {
  const root = byId(id);
  if (!rows.length) {
    root.replaceChildren(element("p", empty, "empty note"));
    return;
  }
  const t = element("table");
  const head = t.createTHead().insertRow();
  heads.forEach((name) => head.append(element("th", name)));
  const body = t.createTBody();
  for (const values of rows) {
    const tr = body.insertRow();
    for (const value of values) tr.insertCell().append(value ?? "—");
  }
  root.replaceChildren(t);
}
function trend(values) {
  if (values.length < 2) return "—";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("width", "112");
  svg.setAttribute("height", "26");
  const low = Math.min(...values),
    high = Math.max(...values);
  const line = document.createElementNS(svg.namespaceURI, "polyline");
  line.setAttribute("stroke", "#078278");
  line.setAttribute("stroke-width", "2");
  line.setAttribute("fill", "none");
  line.setAttribute(
    "points",
    values
      .map(
        (v, i) =>
          (i * 110) / (values.length - 1) +
          1 +
          "," +
          (23 - ((v - low) * 20) / Math.max(1, high - low)),
      )
      .join(" "),
  );
  svg.setAttribute("aria-label", "Memory range " + size(low * 1024) + " to " + size(high * 1024));
  svg.append(line);
  return svg;
}
let selected,
  revision,
  busy = false,
  loading = false,
  latest;
function notice(msg) {
  byId("notice").hidden = !msg;
  byId("notice").textContent = msg;
}
function renderReview(data) {
  const { incidents, history } = data;
  const list = [...incidents].sort(
    (a, b) =>
      Number(a.state === "verified") - Number(b.state === "verified") ||
      a.severity.localeCompare(b.severity),
  );
  const row = list.find((r) => r.id === selected) ?? list[0];
  byId("detail").hidden = !row;
  const queue = byId("queue");
  if (!row) {
    queue.replaceChildren(element("p", "No incidents recorded.", "note"));
    return;
  }
  if (selected !== row.id || revision !== row.occurrences) byId("reference").value = "";
  selected = row.id;
  revision = row.occurrences;
  queue.replaceChildren(
    ...list.map((r) => {
      const b = element("button");
      b.setAttribute("aria-pressed", String(r.id === row.id));
      b.append(
        badge(r.severity),
        "  " + r.code.replaceAll("_", " "),
        element("p", r.clients.join(" · ") + " / " + r.state, "note"),
      );
      b.onclick = () => {
        if (!busy) {
          selected = r.id;
          revision = undefined;
          renderReview(data);
        }
      };
      return b;
    }),
  );
  const facts = byId("facts");
  const detail = element("details");
  detail.open = !!facts.querySelector("details[open]");
  detail.append(
    element("summary", "Evidence and review history"),
    element(
      "pre",
      JSON.stringify({ first: row.first, latest: row.latest, history: row.history }, null, 2),
    ),
  );
  facts.replaceChildren(
    element("strong", row.code.replaceAll("_", " ") + " · " + row.state),
    element("p", row.id, "note"),
    element(
      "p",
      row.clients.join(" + ") +
        " · " +
        row.occurrences +
        " occurrence(s) · " +
        row.latest.stage +
        " in cycle " +
        row.latest.cycle,
    ),
    element("p", "First " + time(row.firstSeen) + " · Last " + time(row.lastSeen), "note"),
    detail,
  );
  const investigation = history.find(
    (item) => item.id === row.id && item.occurrences === row.occurrences,
  );
  if (investigation?.advice) {
    const a = investigation.advice;
    facts.append(
      element("p", "Suggested check · " + a.nextCheck),
      element("p", "Evidence · " + a.evidence + " observation(s)", "note"),
    );
    if (a.context) {
      const telemetry = element("details");
      telemetry.append(
        element("summary", "Cited telemetry"),
        element("pre", JSON.stringify(a.context, null, 2)),
      );
      facts.append(telemetry);
    }
    if (a.alternative) facts.append(element("p", "Alternative · " + a.alternative, "note"));
  } else if (investigation)
    facts.append(
      element("p", "Investigation " + investigation.outcome + ". No accepted advice.", "note"),
    );
  const next = { open: "acknowledge", acknowledged: "resolve", resolved: "verify" }[row.state];
  byId("action").hidden = !next;
  byId("transition").textContent = next?.toUpperCase() ?? "Verified";
  byId("transition").disabled = busy;
  byId("transition").value = next ?? "";
  byId("investigate").disabled = busy || !data.enabled || row.state === "resolved";
  byId("help").textContent =
    next === "verify"
      ? "Verify only after checking a separate passing regression run. The original verdict stays unchanged."
      : next
        ? "Use a short reference without secrets. Refreshing evidence clears a pending reference."
        : "Verification recorded. The original verdict stays unchanged.";
}
function render(data) {
  latest = data;
  const { run: r, samples, transfers, history, incidents } = data;
  const status = data.stale ? "stale" : r.status;
  byId("status").className = "badge " + status;
  byId("status").textContent = status;
  byId("mode").textContent = r.mode + " / " + r.clients.length + " clients";
  byId("run").textContent = r.id + " · Started " + time(r.startedAt);
  const open = incidents.filter((i) => i.state !== "verified");
  const elapsed = r.workloadStartedMs == null ? 0 : Math.max(0, r.elapsedMs - r.workloadStartedMs);
  byId("metrics").replaceChildren(
    ...[
      ["Workload", seconds(elapsed), "Window " + seconds(r.durationMs)],
      ["Verified", r.completed, r.failed + " failed attempts"],
      [
        "Delivered",
        size(r.bytes),
        elapsed ? size((1000 * r.bytes) / elapsed) + "/s across window" : "Awaiting readiness",
      ],
      [
        "Needs review",
        open.length,
        open.filter((i) => ["P0", "P1"].includes(i.severity)).length + " critical or high",
      ],
    ].map(([title, value, note]) => {
      const card = element("div", null, "metric");
      card.append(element("span", title), element("strong", value), element("p", note, "note"));
      return card;
    }),
  );
  const sample = samples.at(-1),
    clients = sample?.clients ?? r.clients;
  byId("snapshot").textContent = sample
    ? "Last sample " + time(sample.at) + " · " + r.restarts + " planned restarts completed"
    : "Waiting for a sample";
  const finished = ["passed", "cancelled", "failed"].includes(r.status);
  table(
    "process",
    ["Client", "Process", "At sample", "CPU", "RSS", "Memory trend", "Open FDs"],
    clients.map((c) => {
      const values = samples
        .map((s) => s.clients.find((n) => n.id === c.id && n.pid === c.pid)?.rssKiB)
        .filter(Number.isFinite);
      const stopped = finished && r.clients.find((a) => a.id === c.id)?.running === false;
      return [
        c.id,
        stopped ? "Stopped" : c.pid,
        badge(c.ready ? "ready" : c.running ? "warming" : "offline"),
        c.cpuPct != null ? c.cpuPct + "%" : "—",
        size(c.rssKiB * 1024),
        trend(values),
        c.fds,
      ];
    }),
    "Waiting for processes.",
  );
  table(
    "kad",
    ["Client", "Peers", "Queries", "Matched", "Timeouts", "SAM desyncs"],
    clients.map((c) => [c.id, c.peers, c.sent, c.matched, c.timeouts, c.samDesync]),
    "Awaiting KAD samples.",
  );
  byId("batch").textContent =
    "Cycle " + r.cycle + " · " + seconds(r.intervalMs) + " between batches";
  byId("active").replaceChildren(
    ...r.active.map((t) =>
      element(
        "p",
        t.publisher +
          " → " +
          t.searcher +
          " · " +
          t.stage +
          " · " +
          size(t.bytes) +
          " of " +
          size(t.size),
      ),
    ),
  );
  table(
    "attempts",
    ["Cycle", "Publisher → receiver", "Size", "Elapsed", "Result", "Evidence"],
    transfers.map((t) => [
      t.cycle,
      t.publisher + " → " + t.searcher,
      size(t.size),
      seconds(t.elapsedMs),
      badge(t.passed ? "passed" : "failed"),
      t.passed ? "SHA-256 verified" : t.stage + " · " + t.code,
    ]),
    "No finished attempts yet.",
  );
  byId("delivery").textContent = data.notifications
    ? "P0/P1 webhook enabled"
    : "External alerts off";
  byId("model").textContent = data.automatic
    ? "Automatic review"
    : data.enabled
      ? "Manual review"
      : "Model off";
  table(
    "audit",
    ["Time", "Incident", "Trigger", "Model", "Tokens", "Duration", "Result"],
    history.map((h) => [
      time(h.at),
      h.id.slice(0, 8),
      h.trigger,
      h.model,
      h.tokens,
      h.durationMs + " ms",
      badge(h.outcome),
    ]),
    "No model requests recorded.",
  );
  renderReview(data);
}
async function refresh() {
  if (loading || busy) return;
  loading = true;
  try {
    const data = await fetchJson("/api/soak");
    if (!busy) {
      render(data);
      notice(
        data.stale
          ? "Telemetry has stopped updating. Verify the writer before trusting this run."
          : "",
      );
    }
  } catch {
    notice("Run data unavailable. Showing the last successful snapshot.");
  } finally {
    loading = false;
  }
}
async function perform(action) {
  if (busy || loading) return;
  const reference = byId("reference").value;
  busy = true;
  renderReview(latest);
  let message;
  try {
    const result = await postJson("/api/soak", {
      id: selected,
      occurrences: revision,
      action,
      reference,
    });
    byId("reference").value = "";
    message = result.outcome ? "Investigation " + result.outcome : "Review saved";
  } catch (error) {
    message = error.message;
  } finally {
    busy = false;
    await refresh();
    notice(message);
    byId("help").textContent = message;
  }
}
byId("action").onsubmit = (event) => {
  event.preventDefault();
  void perform(byId("transition").value);
};
byId("investigate").onclick = () => perform("investigate");
byId("refresh").onclick = refresh;
void refresh();
window.setInterval(refresh, 10000);
