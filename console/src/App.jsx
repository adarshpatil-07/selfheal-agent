import React, { useCallback, useEffect, useRef, useState } from "react";

const SERVICE_URL = (import.meta.env.VITE_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, "");
const AGENT_URL = (import.meta.env.VITE_AGENT_URL || "http://localhost:9000").replace(/\/+$/, "");
const MOCK_MODE = import.meta.env.VITE_MOCK === "1";
const ENVIRONMENT = import.meta.env.VITE_ENVIRONMENT || (MOCK_MODE ? "DEMO" : "LOCAL");
const SCENARIOS = ["poison_message", "slow_db", "corrupt_queue"];

const EVENT_STYLE = {
  detected: { icon: "!", label: "Detected" },
  observation: { icon: "◉", label: "Observation" },
  external_evidence: { icon: "↗", label: "External evidence" },
  hypothesis: { icon: "?", label: "Hypothesis" },
  plan: { icon: "↗", label: "Plan" },
  approval_requested: { icon: "Ⅱ", label: "Approval" },
  approval_resolved: { icon: "✓", label: "Approval decision" },
  action: { icon: "⚙", label: "Action" },
  verification: { icon: "⌕", label: "Verification" },
  escalation: { icon: "↑", label: "Escalation" },
  resolved: { icon: "✓", label: "Resolved" },
  report: { icon: "▤", label: "Report" },
};

const STATUS_COPY = {
  investigating: "Investigating",
  awaiting_approval: "Awaiting approval",
  verifying: "Verifying recovery",
  resolved: "Resolved",
  escalated: "Escalated",
};

function eventKey(event) {
  return [event.ts, event.type, event.title, event.detail].join("|");
}

function mergeEvents(current, incoming) {
  const known = new Set(current.map(eventKey));
  return [...current, ...incoming.filter((event) => !known.has(eventKey(event)))];
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(body || `Request failed (${response.status})`);
  }
  return response.status === 204 ? null : response.json();
}

function formatNumber(value) {
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString() : "—";
}

function formatAge(value) {
  const seconds = Number(value);
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
}

function formatTime(value) {
  if (!value) return "Just now";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function safeSourceUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

function sourceDomain(value) {
  return safeSourceUrl(value)?.hostname || "External source";
}

function reportText(value) {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    return value.markdown || value.content || value.text || JSON.stringify(value, null, 2);
  }
  return "";
}

function InlineMarkdown({ text }) {
  const pieces = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return pieces.map((piece, index) => {
    if (piece.startsWith("**") && piece.endsWith("**")) {
      return <strong key={index}>{piece.slice(2, -2)}</strong>;
    }
    if (piece.startsWith("`") && piece.endsWith("`")) {
      return <code key={index}>{piece.slice(1, -1)}</code>;
    }
    if (piece.startsWith("*") && piece.endsWith("*")) {
      return <em key={index}>{piece.slice(1, -1)}</em>;
    }
    return piece;
  });
}

function MarkdownReport({ markdown }) {
  if (!markdown) return <p className="report-placeholder">The agent's final report will appear here.</p>;

  const blocks = [];
  let paragraph = [];
  let list = [];
  let code = [];
  let inCode = false;
  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push(<p key={`p-${blocks.length}`}>{paragraph.join(" ")}</p>);
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list.length) {
      blocks.push(
        <ul key={`ul-${blocks.length}`}>
          {list.map((line, index) => <li key={index}><InlineMarkdown text={line} /></li>)}
        </ul>,
      );
      list = [];
    }
  };

  String(markdown).split(/\r?\n/).forEach((line) => {
    if (line.trim().startsWith("```")) {
      flushParagraph();
      flushList();
      if (inCode) {
        blocks.push(<pre key={`code-${blocks.length}`}><code>{code.join("\n")}</code></pre>);
        code = [];
      }
      inCode = !inCode;
      return;
    }
    if (inCode) {
      code.push(line);
      return;
    }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    const bullet = line.match(/^\s*[-*]\s+(.+)$/);
    if (!line.trim()) {
      flushParagraph();
      flushList();
    } else if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      const Tag = `h${level}`;
      blocks.push(<Tag key={`h-${blocks.length}`}><InlineMarkdown text={heading[2]} /></Tag>);
    } else if (bullet) {
      flushParagraph();
      list.push(bullet[1]);
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  });
  flushParagraph();
  flushList();
  if (code.length) blocks.push(<pre key={`code-${blocks.length}`}><code>{code.join("\n")}</code></pre>);
  return <div className="markdown-report">{blocks}</div>;
}

function MetricCard({ label, value, note, icon, tone = "" }) {
  return (
    <article className={`metric-card ${tone}`}>
      <div className="metric-top">
        <span className="metric-label">{label}</span>
        <span className="metric-icon" aria-hidden="true">{icon}</span>
      </div>
      <strong className="metric-value">{value}</strong>
      <span className="metric-note">{note}</span>
    </article>
  );
}

function App() {
  const [scenario, setScenario] = useState(SCENARIOS[0]);
  const [metrics, setMetrics] = useState(null);
  const [metricsError, setMetricsError] = useState("");
  const [agentHealth, setAgentHealth] = useState("unknown");
  const [incidentId, setIncidentId] = useState("");
  const [incidentStatus, setIncidentStatus] = useState("");
  const [events, setEvents] = useState([]);
  const [report, setReport] = useState("");
  const [pendingApprovals, setPendingApprovals] = useState([]);
  const [handledApprovalIds, setHandledApprovalIds] = useState([]);
  const [busy, setBusy] = useState("");
  const [streamState, setStreamState] = useState("idle");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const mockTimers = useRef([]);
  const mockStartedAt = useRef(Date.now());

  const clearMockTimers = useCallback(() => {
    mockTimers.current.forEach(window.clearTimeout);
    mockTimers.current = [];
  }, []);

  const addEvent = useCallback((event) => {
    setEvents((current) => mergeEvents(current, [event]));
    if (event.type === "approval_requested") setIncidentStatus("awaiting_approval");
    if (event.type === "verification") setIncidentStatus("verifying");
    if (event.type === "resolved") setIncidentStatus("resolved");
    if (event.type === "escalation") setIncidentStatus("escalated");
    if (event.type === "report") {
      setReport(reportText(event.data?.report || event.data?.markdown || event.detail || ""));
    }
  }, []);

  const fetchIncident = useCallback(async (id) => {
    const result = await requestJson(`${AGENT_URL}/incidents/${encodeURIComponent(id)}`);
    setIncidentStatus(result.status || "");
    setEvents((current) => mergeEvents(current, Array.isArray(result.events) ? result.events : []));
    if (result.report) setReport(reportText(result.report));
    return result;
  }, []);

  const fetchPendingApprovals = useCallback(async (id) => {
    const result = await requestJson(`${AGENT_URL}/approvals/pending`);
    setPendingApprovals(Array.isArray(result)
      ? result.filter((approval) => approval.incident_id === id)
      : []);
  }, []);

  useEffect(() => {
    let active = true;
    const loadMetrics = async () => {
      if (MOCK_MODE) {
        if (!active) return;
        const elapsed = Math.floor((Date.now() - mockStartedAt.current) / 1000);
        setMetrics({
          orders_total: 128 + Math.floor(elapsed / 12),
          tickets_issued_total: 119 + Math.floor(elapsed / 25),
          queue_depth: incidentStatus === "awaiting_approval" ? 9 : incidentStatus === "resolved" ? 0 : 4,
          oldest_msg_age_s: incidentStatus === "resolved" ? 0 : 12 + (elapsed % 30),
          worker_alive: incidentStatus !== "awaiting_approval",
          worker_heartbeat_age_s: incidentStatus === "awaiting_approval" ? 38 : 2,
          http_2xx: 514 + elapsed,
          http_5xx: incidentStatus === "resolved" ? 0 : 7,
        });
        setMetricsError("");
        return;
      }
      try {
        const result = await requestJson(`${SERVICE_URL}/admin/metrics`);
        if (active) {
          setMetrics(result);
          setMetricsError("");
        }
      } catch (requestError) {
        if (active) setMetricsError(requestError.message || "Could not load service metrics.");
      }
    };

    loadMetrics();
    const timer = window.setInterval(loadMetrics, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [incidentStatus]);

  useEffect(() => {
    let active = true;
    const checkAgent = async () => {
      if (MOCK_MODE) {
        if (active) setAgentHealth("mock");
        return;
      }
      try {
        await requestJson(`${AGENT_URL}/health`);
        if (active) setAgentHealth("connected");
      } catch {
        if (active) setAgentHealth("offline");
      }
    };
    checkAgent();
    const timer = window.setInterval(checkAgent, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!incidentId || MOCK_MODE) {
      setStreamState(MOCK_MODE ? "mock" : "idle");
      return undefined;
    }

    let active = true;
    setStreamState("connecting");
    fetchIncident(incidentId).catch((requestError) => {
      if (active) setError(`Could not load incident: ${requestError.message}`);
    });
    fetchPendingApprovals(incidentId).catch((requestError) => {
      if (active) setError(`Could not load pending approvals: ${requestError.message}`);
    });

    const stream = new EventSource(`${AGENT_URL}/incidents/${encodeURIComponent(incidentId)}/stream`);
    stream.onopen = () => {
      if (active) setStreamState("live");
    };
    stream.onmessage = (messageEvent) => {
      try {
        const event = JSON.parse(messageEvent.data);
        addEvent(event);
        if (event.type === "approval_requested") {
          fetchPendingApprovals(incidentId).catch((requestError) => {
            if (active) setError(`Could not load pending approvals: ${requestError.message}`);
          });
        }
        fetchIncident(incidentId).catch((requestError) => {
          if (active) setError(`Could not refresh incident status: ${requestError.message}`);
        });
      } catch (parseError) {
        setError(`Received an invalid incident event: ${parseError.message}`);
      }
    };
    stream.onerror = () => {
      if (active) setStreamState("reconnecting");
    };
    const statusTimer = window.setInterval(() => {
      fetchIncident(incidentId).catch((requestError) => {
        if (active) setError(`Could not refresh incident status: ${requestError.message}`);
      });
    }, 5000);

    return () => {
      active = false;
      stream.close();
      window.clearInterval(statusTimer);
    };
  }, [incidentId, addEvent, fetchIncident, fetchPendingApprovals]);

  const startMockIncident = (selectedScenario) => {
    clearMockTimers();
    const id = `mock-${Date.now()}`;
    const approvalId = `${id}-approval`;
    setIncidentId(id);
    setIncidentStatus("investigating");
    setEvents([]);
    setReport("");
    setPendingApprovals([]);
    setHandledApprovalIds([]);
    setMessage("Mock incident started. Scripted events are playing.");
    setError("");

    const scripted = [
      [350, { type: "detected", title: `${selectedScenario} detected`, detail: "Checkout requests are succeeding, but ticket delivery is outside its expected recovery window.", risk: "medium" }],
      [1100, { type: "observation", title: "Queue backlog is growing", detail: "The service is accepting orders while the worker falls behind on ticket issuance.", risk: "low" }],
      [2050, { type: "hypothesis", title: "Worker is blocked on a problematic message", detail: "A stalled queue consumer is the likely cause of delayed ticket delivery.", risk: "medium" }],
      [3050, { type: "plan", title: "Recover the worker", detail: "Restart the worker, then run checkout probes to verify ticket issuance.", risk: "medium" }],
      [4100, {
        type: "approval_requested",
        title: "Approval required: restart worker",
        detail: "The proposed recovery action needs an operator's approval before it can run.",
        risk: "medium",
        data: { approval_id: approvalId, action: "restart_worker", reason: "Restarting can release delayed tickets but may leave a poison message blocking the queue." },
      }],
    ];
    scripted.forEach(([delay, event]) => {
      const timer = window.setTimeout(() => {
        addEvent({ incident_id: id, ts: new Date().toISOString(), ...event });
        if (event.type === "approval_requested") {
          setPendingApprovals([{
            approval_id: approvalId,
            incident_id: id,
            action: "restart_worker",
            risk: "medium",
            reason: event.data.reason,
          }]);
        }
      }, delay);
      mockTimers.current.push(timer);
    });
  };

  const handleStart = async () => {
    setBusy("start");
    setError("");
    setMessage("");
    setEvents([]);
    setIncidentId("");
    setIncidentStatus("");
    setReport("");
    setPendingApprovals([]);
    setHandledApprovalIds([]);
    if (MOCK_MODE) {
      startMockIncident(scenario);
      setBusy("");
      return;
    }
    let chaosInjected = false;
    try {
      await requestJson(`${SERVICE_URL}/admin/chaos/${encodeURIComponent(scenario)}`, { method: "POST" });
      chaosInjected = true;
      const result = await requestJson(`${AGENT_URL}/incidents/start`, {
        method: "POST",
        body: JSON.stringify({ scenario_hint: scenario }),
      });
      if (!result.incident_id) throw new Error("Agent response did not include an incident_id.");
      setIncidentId(result.incident_id);
      setIncidentStatus("investigating");
      setMessage(`Incident ${result.incident_id} started.`);
    } catch (requestError) {
      setError(chaosInjected
        ? `Chaos was injected, but the agent could not start the incident: ${requestError.message}`
        : `Could not inject chaos: ${requestError.message}`);
    } finally {
      setBusy("");
    }
  };

  const handleReset = async () => {
    setBusy("reset");
    setError("");
    setMessage("");
    if (MOCK_MODE) {
      clearMockTimers();
      setIncidentId("");
      setIncidentStatus("");
      setEvents([]);
      setReport("");
      setPendingApprovals([]);
      setHandledApprovalIds([]);
      setStreamState("mock");
      setMessage("Mock incident reset.");
      setBusy("");
      return;
    }
    try {
      await requestJson(`${SERVICE_URL}/admin/chaos/reset`, { method: "POST" });
      setIncidentId("");
      setIncidentStatus("");
      setEvents([]);
      setReport("");
      setPendingApprovals([]);
      setHandledApprovalIds([]);
      setMessage("Chaos scenario reset.");
    } catch (requestError) {
      setError(`Could not reset scenario: ${requestError.message}`);
    } finally {
      setBusy("");
    }
  };

  const finishMockApproval = (decision, approval) => {
    setPendingApprovals([]);
    setHandledApprovalIds((current) => [...new Set([...current, approval.approval_id])]);
    const timestamp = new Date().toISOString();
    addEvent({
      incident_id: incidentId,
      ts: timestamp,
      type: "approval_resolved",
      title: `Approval ${decision === "approve" ? "granted" : "denied"}`,
      detail: `${approval.action} was ${decision === "approve" ? "approved" : "denied"} by the operator.`,
      risk: approval.risk,
      data: { approval_id: approval.approval_id, decision },
    });
    if (decision === "deny") {
      const escalation = window.setTimeout(() => {
        addEvent({ incident_id: incidentId, ts: new Date().toISOString(), type: "escalation", title: "Recovery escalated", detail: "The proposed action was denied. A human operator must choose the next recovery step.", risk: "high" });
        setReport("# Incident escalated\n\nThe proposed recovery action was denied. No change was made to the worker. Please review the queue and choose a safe remediation.");
      }, 500);
      mockTimers.current.push(escalation);
      return;
    }

    const followup = [
      [500, { type: "action", title: "Mock action illustration (not executed)", detail: "This scripted event did not call the service or restart a worker.", risk: "medium" }],
      [1350, { type: "verification", title: "Mock verification illustration (not run)", detail: "This scripted event does not perform checkout probes or verify ticket issuance.", risk: "low" }],
      [1900, { type: "resolved", title: "Mock scenario complete (not a recovery)", detail: "Demo sequence ended. No service recovery was performed or verified.", risk: "low" }],
      [2050, { type: "report", title: "Mock-only report ready", detail: "# MOCK MODE — Scripted demonstration\n\n**Outcome:** Simulation only. No corrective action was executed and no real checkout or ticket issuance was verified.\n\n- The timeline is scripted sample data.\n- No service recovery is claimed.", data: { report: "# MOCK MODE — Scripted demonstration\n\n**Outcome:** Simulation only. No corrective action was executed and no real checkout or ticket issuance was verified.\n\n- The timeline is scripted sample data.\n- No service recovery is claimed." } }],
    ];
    followup.forEach(([delay, event]) => {
      const timer = window.setTimeout(() => addEvent({ incident_id: incidentId, ts: new Date().toISOString(), ...event }), delay);
      mockTimers.current.push(timer);
    });
  };

  const handleApproval = async (approval, decision) => {
    setBusy(approval.approval_id);
    setError("");
    if (MOCK_MODE) {
      finishMockApproval(decision, approval);
      setBusy("");
      return;
    }
    try {
      await requestJson(`${AGENT_URL}/approvals/${encodeURIComponent(approval.approval_id)}`, {
        method: "POST",
        body: JSON.stringify({ decision }),
      });
      setHandledApprovalIds((current) => [...new Set([...current, approval.approval_id])]);
      setPendingApprovals((current) => current.filter((item) => item.approval_id !== approval.approval_id));
      setMessage(`Approval ${decision === "approve" ? "granted" : "denied"}.`);
      await fetchIncident(incidentId);
      await fetchPendingApprovals(incidentId);
    } catch (requestError) {
      setError(`Could not submit approval: ${requestError.message}`);
    } finally {
      setBusy("");
    }
  };

  const metricValues = metrics || {};
  const workerAlive = metricValues.worker_alive;
  const orderTicketGap = Math.max(
    0,
    Number(metricValues.orders_total || 0) - Number(metricValues.tickets_issued_total || 0),
  );
  const externalEvidenceEvents = events.filter((event) => event.type === "external_evidence");
  const verificationEvents = events.filter((event) => event.type === "verification");
  const pendingForIncident = pendingApprovals.filter((approval) => approval.incident_id === incidentId);
  const resolvedApprovalIds = new Set(events
    .filter((event) => event.type === "approval_resolved")
    .map((event) => event.data?.approval_id)
    .filter(Boolean));
  handledApprovalIds.forEach((id) => resolvedApprovalIds.add(id));
  const showApprovalCard = pendingForIncident.length > 0 || events.some((event) =>
    event.type === "approval_requested"
    && event.data?.approval_id
    && !resolvedApprovalIds.has(event.data.approval_id),
  );

  return (
    <main className="app-shell">
      <header className="topbar">
        <a className="brand" href="#" aria-label="SelfHeal Console home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /></span>
          <span>selfheal<span className="brand-light">/console</span></span>
        </a>
        <div className="topbar-right">
          <span className={`environment-pill ${MOCK_MODE ? "mock" : ""}`}>
            <span className="environment-dot" />{MOCK_MODE ? "MOCK MODE" : `${ENVIRONMENT} environment`}
          </span>
          <div className="service-statuses" aria-label="Service connections">
            <span className={`connection-pill ${metricsError ? "disconnected" : "connected"}`}>
              <i />TicketHub {metricsError ? "offline" : metrics ? "connected" : "checking"}
            </span>
            <span className={`connection-pill ${metricsError ? "disconnected" : metrics ? "connected" : ""}`}>
              <i />Redis {metricsError ? "unavailable" : metrics ? "connected" : "checking"}
            </span>
            <span className={`connection-pill ${agentHealth === "offline" ? "disconnected" : agentHealth === "connected" ? "connected" : ""}`}>
              <i />Agent {agentHealth === "mock" ? "mock" : agentHealth}
            </span>
            <span className={`connection-pill ${workerAlive === false ? "disconnected" : workerAlive === true ? "connected" : ""}`}>
              <i />Worker {workerAlive == null ? "unknown" : workerAlive ? "online" : "offline"}
            </span>
            <span className={`connection-pill ${incidentStatus === "escalated" ? "disconnected" : incidentStatus === "resolved" ? "connected" : ""}`}>
              <i />Incident {STATUS_COPY[incidentStatus] || "idle"}
            </span>
          </div>
          <span className="operator-avatar" title="Operator">OP</span>
        </div>
      </header>

      <section className="page-heading">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> OPERATIONS / INCIDENT RESPONSE</div>
          <h1>Service health</h1>
          <p>Monitor the ticketing service and guide safe, verified recovery.</p>
        </div>
        <div className="last-updated">
          <span className={`live-pulse ${metricsError ? "offline" : ""}`} />
          {metricsError ? "Metrics unavailable" : "Metrics refresh every 2s"}
        </div>
      </section>

      <section className="control-panel panel">
        <div className="control-copy">
          <span className="section-kicker">INCIDENT CONTROLS</span>
          <strong>Trigger a recovery scenario</strong>
          <span>Start chaos injection and have the agent investigate.</span>
        </div>
        <div className="control-actions">
          <label className="scenario-select">
            <span className="sr-only">Scenario</span>
            <select value={scenario} onChange={(event) => setScenario(event.target.value)} disabled={busy !== ""}>
              {SCENARIOS.map((item) => <option value={item} key={item}>{item.replaceAll("_", " ")}</option>)}
            </select>
            <span className="select-chevron" aria-hidden="true">⌄</span>
          </label>
          <button className="button button-primary" onClick={handleStart} disabled={busy !== ""}>
            {busy === "start" ? <span className="spinner" /> : <span aria-hidden="true">＋</span>}
            {busy === "start" ? "Starting…" : "Start incident"}
          </button>
          <button className="button button-secondary" onClick={handleReset} disabled={busy !== ""}>
            {busy === "reset" ? <span className="spinner dark" /> : <span aria-hidden="true">↻</span>}
            Reset
          </button>
        </div>
      </section>

      {(error || message) && (
        <div className={`notice ${error ? "notice-error" : "notice-success"}`} role={error ? "alert" : "status"}>
          <span aria-hidden="true">{error ? "!" : "✓"}</span>
          {error || message}
          <button className="notice-dismiss" onClick={() => { setError(""); setMessage(""); }} aria-label="Dismiss">×</button>
        </div>
      )}

      <section className="metrics-section">
        <div className="section-heading">
          <div>
            <span className="section-kicker">LIVE TELEMETRY</span>
            <h2>Service metrics</h2>
          </div>
          {metricsError && <span className="inline-error">{metricsError}</span>}
        </div>
        {orderTicketGap > 0 && (
          <div className="mismatch-alert" role="status">
            <strong>Silent failure signal</strong>
            <span>{formatNumber(orderTicketGap)} accepted order(s) have not yet produced a ticket.</span>
          </div>
        )}
        <div className="metrics-grid">
          <MetricCard label="Orders" value={formatNumber(metricValues.orders_total)} note="Total accepted" icon="↗" />
          <MetricCard label="Tickets issued" value={formatNumber(metricValues.tickets_issued_total)} note="Successfully delivered" icon="✳" />
          <MetricCard label="Queue depth" value={formatNumber(metricValues.queue_depth)} note="Messages waiting" icon="≋" tone={Number(metricValues.queue_depth) > 0 ? "metric-warn" : ""} />
          <MetricCard label="Oldest message" value={formatAge(metricValues.oldest_msg_age_s)} note="Queue message age" icon="◷" />
          <MetricCard label="Worker status" value={workerAlive == null ? "—" : workerAlive ? "Healthy" : "Offline"} note={workerAlive == null ? "Awaiting telemetry" : `Heartbeat ${formatAge(metricValues.worker_heartbeat_age_s)} ago`} icon={workerAlive ? "✓" : "!"} tone={workerAlive === false ? "metric-danger" : ""} />
          <MetricCard label="HTTP responses" value={<span className="response-values"><span>{formatNumber(metricValues.http_2xx)} <small>2xx</small></span><i /><span className="response-error">{formatNumber(metricValues.http_5xx)} <small>5xx</small></span></span>} note="Successful vs failed" icon="⇄" />
        </div>
      </section>

      <section className="incident-layout">
        <div className="incident-column">
          <div className={`status-banner status-${incidentStatus || "idle"}`}>
            <div className="status-icon" aria-hidden="true">{incidentStatus === "resolved" ? "✓" : incidentStatus === "escalated" ? "↑" : incidentStatus === "awaiting_approval" ? "Ⅱ" : incidentStatus ? "◌" : "—"}</div>
            <div className="status-copy">
              <span className="section-kicker">INCIDENT STATUS</span>
              <strong>{STATUS_COPY[incidentStatus] || "No active incident"}</strong>
              <span>{incidentId ? `ID ${incidentId}` : "Start a scenario to begin an investigation."}</span>
            </div>
            {incidentId && (
              <span className={`stream-indicator stream-${streamState}`}>
                <i />{streamState === "live" ? "Live updates" : streamState === "reconnecting" ? "Reconnecting" : streamState === "mock" ? "Scripted demo" : "Connecting"}
              </span>
            )}
          </div>

          {showApprovalCard && (
            <section className="approval-card panel">
              <div className="approval-heading">
                <span className="approval-icon" aria-hidden="true">Ⅱ</span>
                <div>
                  <span className="section-kicker">OPERATOR ACTION REQUIRED</span>
                  <h3>Approval request</h3>
                </div>
                <span className="risk-badge risk-medium">Approval pending</span>
              </div>
              {pendingForIncident.length > 0 ? pendingForIncident.map((approval) => {
                const requestEvent = events.find((event) =>
                  event.type === "approval_requested"
                  && event.data?.approval_id === approval.approval_id,
                );
                const context = requestEvent?.data || {};
                const evidence = context.evidence || {};
                const evidenceMetrics = evidence.metrics || {};
                const evidenceQueue = evidence.queue || {};
                return (
                  <div className="approval-request" key={approval.approval_id}>
                    <div className="approval-action">{approval.action.replaceAll("_", " ")}</div>
                    <p>{approval.reason || "The agent is requesting permission to proceed with this action."}</p>
                    {requestEvent && (
                      <div className="approval-context">
                        <p><strong>Expected impact:</strong> {context.expected_impact || "Apply the proposed recovery action."}</p>
                        <p><strong>Evidence:</strong> orders {formatNumber(evidenceMetrics.orders_total)}, tickets {formatNumber(evidenceMetrics.tickets_issued_total)}, queue depth {formatNumber(evidenceQueue.depth)}, oldest message {formatAge(evidenceQueue.oldest_age_s)}.</p>
                      </div>
                    )}
                    <div className="approval-footer">
                      <span className={`risk-badge risk-${approval.risk || "medium"}`}>{approval.risk || "medium"} risk</span>
                      <div className="approval-buttons">
                        <button className="button button-deny" onClick={() => handleApproval(approval, "deny")} disabled={busy !== ""}>Deny</button>
                        <button className="button button-approve" onClick={() => handleApproval(approval, "approve")} disabled={busy !== ""}>
                          {busy === approval.approval_id ? "Submitting…" : "Approve action"}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }) : (
                <div className="approval-request">
                  <div className="approval-action">Waiting for approval details</div>
                  <p>The incident requested operator approval. The pending approval is not available yet; it will be refreshed with the next incident update.</p>
                </div>
              )}
            </section>
          )}

          <section className="timeline-section panel">
            <div className="panel-heading">
              <div>
                <span className="section-kicker">INVESTIGATION</span>
                <h2>Live timeline</h2>
              </div>
              {events.length > 0 && <span className="event-count">{events.length} {events.length === 1 ? "event" : "events"}</span>}
            </div>
            {events.length === 0 ? (
              <div className="empty-timeline">
                <div className="empty-graphic"><span>◷</span><i /><i /><i /></div>
                <strong>Waiting for incident activity</strong>
                <p>Agent observations, decisions, and recovery actions will appear here.</p>
              </div>
            ) : (
              <div className="timeline">
                {events.map((event, index) => {
                  const style = EVENT_STYLE[event.type] || { icon: "·", label: event.type || "Event" };
                  const approval = pendingForIncident.find((item) => item.approval_id === event.data?.approval_id)
                    || (event.type === "approval_requested" && pendingForIncident.length === 1 ? pendingForIncident[0] : null);
                  return (
                    <article className={`timeline-item event-${event.type}`} key={`${eventKey(event)}-${index}`}>
                      <div className="timeline-marker" aria-hidden="true">{style.icon}</div>
                      <div className="timeline-content">
                        <div className="timeline-meta">
                          <span className="event-type">{style.label}</span>
                          <time>{formatTime(event.ts)}</time>
                        </div>
                        <h3>{event.title || style.label}</h3>
                        {event.detail && <p>{event.detail}</p>}
                        {event.type === "external_evidence" && Array.isArray(event.data?.sources) && (
                          <ul className="timeline-source-list">
                            {event.data.sources.map((source, sourceIndex) => {
                              const url = safeSourceUrl(source.url);
                              return url ? (
                                <li key={`${source.url}-${sourceIndex}`}>
                                  <a href={url.href} target="_blank" rel="noreferrer noopener">
                                    {source.title || sourceDomain(source.url)}
                                  </a>
                                </li>
                              ) : null;
                            })}
                          </ul>
                        )}
                        <div className="timeline-badges">
                          {event.risk && <span className={`risk-badge risk-${event.risk}`}>{event.risk} risk</span>}
                          {event.type === "approval_requested" && approval && <span className="risk-badge risk-medium">Action: {approval.action.replaceAll("_", " ")}</span>}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>

          <section className="evidence-section panel">
            <div className="panel-heading">
              <div>
                <span className="section-kicker">OLoSTEP / WEB RESEARCH</span>
                <h2>External evidence</h2>
              </div>
              <span className="evidence-count">{externalEvidenceEvents.reduce(
                (total, event) => total + (event.data?.sources?.length || 0),
                0,
              )} sources</span>
            </div>
            {externalEvidenceEvents.length === 0 ? (
              <p className="panel-empty">No external research recorded for this incident. Local service telemetry remains the source of truth.</p>
            ) : externalEvidenceEvents.map((event, eventIndex) => (
              <div className="evidence-entry" key={`${eventKey(event)}-${eventIndex}`}>
                <p>{event.data?.summary || event.detail}</p>
                {event.data?.query && <div className="evidence-query"><strong>Search:</strong> {event.data.query}</div>}
                {Array.isArray(event.data?.sources) && event.data.sources.map((source, sourceIndex) => {
                  const url = safeSourceUrl(source.url);
                  if (!url) return null;
                  return (
                    <article className="source-card" key={`${source.url}-${sourceIndex}`}>
                      <div className="source-domain">{sourceDomain(source.url)}</div>
                      <a href={url.href} target="_blank" rel="noreferrer noopener">{source.title || sourceDomain(source.url)}</a>
                      {source.snippet && <p>{source.snippet}</p>}
                    </article>
                  );
                })}
              </div>
            ))}
            <p className="evidence-disclaimer">External references are untrusted context. Local TicketHub telemetry determines incident state and recovery.</p>
          </section>

          <section className="verification-section panel">
            <div className="panel-heading">
              <div>
                <span className="section-kicker">END-TO-END PROOF</span>
                <h2>Recovery verification</h2>
              </div>
              <span className="evidence-count">{verificationEvents.length} probes</span>
            </div>
            {verificationEvents.length === 0 ? (
              <p className="panel-empty">No recovery probes have been recorded.</p>
            ) : (
              <div className="probe-list">
                {verificationEvents.map((event, index) => {
                  const result = event.data || {};
                  const probe = result.probe || {};
                  const isProbe = Number.isInteger(result.probe_number);
                  const passed = result.ok === true || result.passed === true;
                  return (
                    <article className={`probe-row ${passed ? "probe-pass" : "probe-fail"}`} key={`${eventKey(event)}-${index}`}>
                      <span className="probe-status">{passed ? "PASS" : "FAIL"}</span>
                      <div>
                        <strong>{isProbe ? `Probe ${result.probe_number}` : "Action result"}</strong>
                        <span>{probe.order_id ? `Order ${probe.order_id}` : event.detail}</span>
                        {probe.ticket_id && <span>Ticket {probe.ticket_id}</span>}
                        <time>{formatTime(event.ts)}</time>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <aside className="report-panel panel">
          <div className="panel-heading">
            <div>
              <span className="section-kicker">INCIDENT SUMMARY</span>
              <h2>Final report</h2>
            </div>
            <span className="report-icon" aria-hidden="true">▤</span>
          </div>
          <div className={`report-body ${report ? "" : "report-empty"}`}>
            <MarkdownReport markdown={report} />
          </div>
          {incidentStatus === "resolved" && (
            <div className="report-footnote"><span>✓</span> Recovery verified by the agent</div>
          )}
          {incidentStatus === "escalated" && (
            <div className="report-footnote escalation-footnote"><span>!</span> Human intervention required</div>
          )}
        </aside>
      </section>

      <footer className="page-footer">
        <span><span className="footer-mark">S</span> SelfHeal <span className="footer-divider">/</span> Incident response console</span>
        <span>{MOCK_MODE ? "Local mock data" : `Service ${SERVICE_URL} · Agent ${AGENT_URL}`}</span>
      </footer>
    </main>
  );
}

export default App;
