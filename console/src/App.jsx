import React, { useCallback, useEffect, useRef, useState } from "react";

const SERVICE_URL = (import.meta.env.VITE_SERVICE_URL || "http://localhost:8000").replace(/\/+$/, "");
const AGENT_URL = (import.meta.env.VITE_AGENT_URL || "http://localhost:9000").replace(/\/+$/, "");
const MOCK_MODE = import.meta.env.VITE_MOCK === "1";
const ENVIRONMENT = import.meta.env.VITE_ENVIRONMENT || (MOCK_MODE ? "DEMO" : "LOCAL");
const SCENARIOS = ["poison_message", "slow_db", "corrupt_queue"];

const EVENT_STYLE = {
  detected: { icon: "D", label: "Detected" },
  observation: { icon: "O", label: "Observation" },
  external_evidence: { icon: "E", label: "External evidence" },
  hypothesis: { icon: "H", label: "Hypothesis" },
  plan: { icon: "P", label: "Plan" },
  approval_requested: { icon: "A", label: "Approval" },
  approval_resolved: { icon: "A", label: "Approval decision" },
  action: { icon: "A", label: "Action" },
  verification: { icon: "V", label: "Verification" },
  escalation: { icon: "X", label: "Escalation" },
  resolved: { icon: "R", label: "Resolved" },
  report: { icon: "R", label: "Report" },
};

const STATUS_COPY = {
  investigating: "Investigating",
  awaiting_approval: "Awaiting approval",
  verifying: "Verifying recovery",
  resolved: "Resolved",
  escalated: "Escalated",
};

const EXECUTION_STAGES = [
  { label: "Signal", types: ["detected"] },
  { label: "Evidence", types: ["observation", "external_evidence"] },
  { label: "Assessment", types: ["hypothesis"] },
  { label: "Plan", types: ["plan"] },
  { label: "Approval", types: ["approval_requested", "approval_resolved"] },
  { label: "Action", types: ["action"] },
  { label: "Verification", types: ["verification"] },
  { label: "Outcome", types: ["resolved", "escalation", "report"] },
];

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
  if (!markdown) return <p className="report-placeholder">The agent’s final report will appear here.</p>;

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
      const level = heading[1].length + 2;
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

function MetricCard({ label, value, note, tone = "" }) {
  return (
    <div className={`metric-card ${tone}`}>
      <span className="metric-label">{label}</span>
      <strong className="metric-value">{value}</strong>
      <span className="metric-note">{note}</span>
    </div>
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
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#overview" aria-label="SelfHeal Operations home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span className="brand-copy"><strong>SelfHeal</strong><span>Operations</span></span>
        </a>
        <nav className="side-nav" aria-label="Workspace navigation">
          <a href="#overview"><span className="nav-glyph" aria-hidden="true">01</span>Overview</a>
          <a href="#telemetry"><span className="nav-glyph" aria-hidden="true">02</span>Telemetry</a>
          <a href="#execution"><span className="nav-glyph" aria-hidden="true">03</span>Agent execution</a>
          <a href="#approval"><span className="nav-glyph" aria-hidden="true">04</span>Approval</a>
          <a href="#activity"><span className="nav-glyph" aria-hidden="true">05</span>Live activity</a>
          <a href="#evidence"><span className="nav-glyph" aria-hidden="true">06</span>Evidence</a>
          <a href="#verification"><span className="nav-glyph" aria-hidden="true">07</span>Verification</a>
          <a href="#report"><span className="nav-glyph" aria-hidden="true">08</span>Recovery report</a>
        </nav>
        <div className="sidebar-footer">
          <span className="sidebar-caption">Environment</span>
          <span className={`environment-pill ${MOCK_MODE ? "mock" : ""}`}>
            {MOCK_MODE ? "Mock mode" : `${ENVIRONMENT} environment`}
          </span>
        </div>
      </aside>

      <header className="topbar">
        <div className="topbar-title">
          <span>Incident response</span>
          <span className="topbar-separator">/</span>
          <strong>Operations</strong>
        </div>
        <div className="topbar-right">
          <div className="service-statuses" aria-label="Service connections">
            <span className={`connection-pill ${MOCK_MODE ? "mock" : metricsError ? "disconnected" : "connected"}`}>
              <i />Service {MOCK_MODE ? "mock" : metricsError ? "offline" : metrics ? "connected" : "checking"}
            </span>
            <span className={`connection-pill ${MOCK_MODE ? "mock" : metricsError ? "disconnected" : metrics ? "connected" : ""}`}>
              <i />Queue store {MOCK_MODE ? "mock" : metricsError ? "unavailable" : metrics ? "connected" : "checking"}
            </span>
            <span className={`connection-pill ${agentHealth === "offline" ? "disconnected" : agentHealth === "connected" ? "connected" : ""}`}>
              <i />Agent {agentHealth === "mock" ? "mock" : agentHealth === "unknown" ? "checking" : agentHealth}
            </span>
            <span className={`connection-pill ${MOCK_MODE ? "mock" : workerAlive === false ? "disconnected" : workerAlive === true ? "connected" : ""}`}>
              <i />Worker {MOCK_MODE ? "mock" : workerAlive == null ? "unknown" : workerAlive ? "online" : "offline"}
            </span>
          </div>
          <span className={`stream-indicator stream-${streamState}`}>
            {incidentId
              ? streamState === "live" ? "Stream live" : streamState === "reconnecting" ? "Reconnecting" : streamState === "mock" ? "Scripted demo" : "Connecting"
              : "No active stream"}
          </span>
        </div>
      </header>

      <main className="main-column">
      <section className="page-heading" id="overview">
        <div>
          <h1>Incident operations</h1>
          <p>Monitor service health and guide evidence-based recovery.</p>
        </div>
        <div className="last-updated">
          {metricsError ? "Metrics unavailable" : "Metrics refresh every 2s"}
        </div>
      </section>

      <section className="control-panel panel" id="controls">
        <div className="control-copy">
          <strong>Start an investigation</strong>
          <span>Inject the selected service scenario and ask the agent to investigate.</span>
        </div>
        <div className="control-actions">
          <label className="scenario-select">
            <span>Scenario</span>
            <select value={scenario} onChange={(event) => setScenario(event.target.value)} disabled={busy !== ""}>
              {SCENARIOS.map((item) => <option value={item} key={item}>{item.replaceAll("_", " ")}</option>)}
            </select>
          </label>
          <button type="button" className="button button-primary" onClick={handleStart} disabled={busy !== ""}>
            {busy === "start" ? <span className="spinner" aria-hidden="true" /> : null}
            {busy === "start" ? "Starting…" : "Start incident"}
          </button>
          <button type="button" className="button button-secondary" onClick={handleReset} disabled={busy !== ""}>
            {busy === "reset" ? <span className="spinner dark" aria-hidden="true" /> : null}
            Reset scenario
          </button>
        </div>
      </section>

      {(error || message) && (
        <div className={`notice ${error ? "notice-error" : "notice-success"}`} role={error ? "alert" : "status"}>
          <span>{error ? "Request failed" : "Update"}</span>
          <p>{error || message}</p>
          <button type="button" className="notice-dismiss" onClick={() => { setError(""); setMessage(""); }} aria-label="Dismiss message">×</button>
        </div>
      )}

      <section className="metrics-section" id="telemetry">
        <div className="section-heading">
          <div>
            <h2>Live telemetry</h2>
          </div>
          {metricsError && <span className="inline-error">{metricsError}</span>}
        </div>
        {orderTicketGap > 0 && (
          <div className="mismatch-alert" role="status">
            <strong>Order and ticket totals differ</strong>
            <span>{formatNumber(orderTicketGap)} accepted order(s) have not yet produced a ticket.</span>
          </div>
        )}
        <div className="metrics-grid">
          {metrics ? (
            <>
              <MetricCard label="Accepted orders" value={formatNumber(metricValues.orders_total)} note="Total orders" />
              <MetricCard label="Tickets issued" value={formatNumber(metricValues.tickets_issued_total)} note="Delivered tickets" />
              <MetricCard label="Queue depth" value={formatNumber(metricValues.queue_depth)} note="Messages waiting" tone={Number(metricValues.queue_depth) > 0 ? "metric-warn" : ""} />
              <MetricCard label="Oldest message" value={formatAge(metricValues.oldest_msg_age_s)} note="Current queue age" />
              <MetricCard label="Worker" value={workerAlive == null ? "Unknown" : workerAlive ? "Online" : "Offline"} note={workerAlive == null ? "No heartbeat available" : `Heartbeat ${formatAge(metricValues.worker_heartbeat_age_s)} ago`} tone={workerAlive === false ? "metric-danger" : ""} />
              <MetricCard label="Dead-letter queue" value={formatNumber(metricValues.dead_letter_depth)} note="Messages held for review" tone={Number(metricValues.dead_letter_depth) > 0 ? "metric-warn" : ""} />
            </>
          ) : metricsError ? (
            <div className="metrics-unavailable" role="status">Service metrics could not be loaded. Check the service connection and retry.</div>
          ) : (
            <div className="metrics-loading" role="status" aria-label="Loading service metrics">
              {["orders", "tickets", "queue", "age", "worker", "dead-letter queue"].map((item) => (
                <div className="metric-skeleton" key={item}><span /><strong /><small /></div>
              ))}
            </div>
          )}
        </div>
        {metrics && (
          <div className="telemetry-summary">
            <span>Requests <strong>{formatNumber(metricValues.requests_total)}</strong></span>
            <span>HTTP 2xx <strong>{formatNumber(metricValues.http_2xx)}</strong></span>
            <span>HTTP 5xx <strong>{formatNumber(metricValues.http_5xx)}</strong></span>
          </div>
        )}
      </section>

      <section className="incident-layout">
        <div className="incident-column">
          <div className={`status-banner status-${incidentStatus || "idle"}`}>
            <div className="status-copy">
              <strong>{MOCK_MODE && incidentStatus === "resolved" ? "Demo complete" : STATUS_COPY[incidentStatus] || "No active incident"}</strong>
              <span>{incidentId ? `Incident ID ${incidentId}` : "Start a scenario to begin an investigation."}</span>
            </div>
            <span className={`incident-state-label ${MOCK_MODE && incidentStatus === "resolved" ? "status-mock" : `status-${incidentStatus || "idle"}`}`}>
              {MOCK_MODE && incidentStatus === "resolved" ? "Simulation only" : STATUS_COPY[incidentStatus] || "Idle"}
            </span>
          </div>

          <section className="execution-panel panel" id="execution">
            <div className="panel-heading">
              <div>
                <h2>Recovery process</h2>
              </div>
              {incidentId && <span className={`stream-indicator stream-${streamState}`}>{streamState === "live" ? "Live event stream" : streamState === "reconnecting" ? "Reconnecting" : streamState === "mock" ? "Scripted demo" : "Connecting"}</span>}
            </div>
            {events.length === 0 ? (
              <p className="panel-empty">Execution stages appear here as the agent records incident events.</p>
            ) : (
              <ol className="execution-steps">
                {EXECUTION_STAGES.map((stage, index) => {
                  const stageEvents = events.filter((event) => stage.types.includes(event.type));
                  const latestEvent = stageEvents[stageEvents.length - 1];
                  return (
                    <li className={`execution-step ${latestEvent ? "step-recorded" : ""}`} key={stage.label}>
                      <span className="step-number">{String(index + 1).padStart(2, "0")}</span>
                      <div className="step-copy">
                        <strong>{stage.label}</strong>
                        <span>{latestEvent ? latestEvent.title || EVENT_STYLE[latestEvent.type]?.label || latestEvent.type : "No event recorded"}</span>
                      </div>
                      <span className="step-count">{stageEvents.length ? `${stageEvents.length} ${stageEvents.length === 1 ? "event" : "events"}` : "—"}</span>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <span className="anchor-target" id="approval" />
          {showApprovalCard && (
            <section className="approval-card panel">
              <div className="approval-heading">
                <div>
                  <h2>Approval request</h2>
                </div>
                <span className="approval-state">Pending decision</span>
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
                        <p><strong>Expected impact</strong>{context.expected_impact || "No expected impact was recorded."}</p>
                        {Object.keys(evidence).length > 0 && (
                          <p><strong>Evidence at request</strong>Orders {formatNumber(evidenceMetrics.orders_total)}, tickets {formatNumber(evidenceMetrics.tickets_issued_total)}, queue depth {formatNumber(evidenceQueue.depth)}, oldest message {formatAge(evidenceQueue.oldest_age_s)}.</p>
                        )}
                      </div>
                    )}
                    <div className="approval-footer">
                      <span className={`risk-badge risk-${approval.risk || "medium"}`}>{approval.risk || "medium"} risk</span>
                      <div className="approval-buttons">
                        <button type="button" className="button button-deny" onClick={() => handleApproval(approval, "deny")} disabled={busy !== ""}>Reject</button>
                        <button type="button" className="button button-approve" onClick={() => handleApproval(approval, "approve")} disabled={busy !== ""}>
                          {busy === approval.approval_id ? "Submitting…" : "Approve action"}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              }) : (
                <div className="approval-request">
                  <div className="approval-action">Waiting for approval details</div>
                  <p>The incident requested operator approval. Pending details have not arrived yet and will refresh with the next incident update.</p>
                </div>
              )}
            </section>
          )}

          <section className="timeline-section panel" id="activity">
            <div className="panel-heading">
              <div>
                <h2>Live activity</h2>
              </div>
              {events.length > 0 && <span className="event-count">{events.length} {events.length === 1 ? "event" : "events"}</span>}
            </div>
            {events.length === 0 ? (
              <div className="empty-timeline">
              <strong>Waiting for incident events</strong>
              <p>Agent observations, decisions, service actions, and verification results will appear here.</p>
              </div>
            ) : (
              <div className="timeline">
                {events.map((event, index) => {
                  const style = EVENT_STYLE[event.type] || { icon: "·", label: event.type || "Event" };
                  const approval = pendingForIncident.find((item) => item.approval_id === event.data?.approval_id)
                    || (event.type === "approval_requested" && pendingForIncident.length === 1 ? pendingForIncident[0] : null);
                  return (
                    <article className={`timeline-item event-${event.type} ${MOCK_MODE && event.type === "resolved" ? "event-mock" : ""}`} key={`${eventKey(event)}-${index}`}>
                      <div className="timeline-marker" aria-hidden="true">{style.icon}</div>
                      <div className="timeline-content">
                        <div className="timeline-meta">
                          <span className="event-type">{style.label}</span>
                          <time>{formatTime(event.ts)}</time>
                        </div>
                        <h3>{event.title || style.label}</h3>
                        {event.detail && <p>{event.detail}</p>}
                        {event.data?.action && <span className="event-data">Action: {String(event.data.action).replaceAll("_", " ")}</span>}
                        {event.data?.attempt != null && <span className="event-data">Attempt {event.data.attempt}</span>}
                        {event.data?.decision && <span className="event-data">Decision: {event.data.decision}</span>}
                        {event.data?.probe_number != null && (
                          <span className="event-data">
                            Probe {event.data.probe_number} of 3
                            {event.data.probe?.order_id ? `, order ${event.data.probe.order_id}` : ""}
                            {event.data.probe?.ticket_id ? `, ticket ${event.data.probe.ticket_id}` : ""}
                          </span>
                        )}
                        {event.data?.result && typeof event.data.result === "object" && (
                          <span className={`event-result ${event.data.result.ok === false ? "result-failed" : event.data.result.ok === true ? "result-passed" : ""}`}>
                            {event.data.result.detail || (typeof event.data.result.ok === "boolean" ? event.data.result.ok ? "Action succeeded" : "Action failed" : "")}
                          </span>
                        )}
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

          <section className="evidence-section panel" id="evidence">
            <div className="panel-heading">
              <div>
                <h2>Evidence</h2>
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

          <section className="verification-section panel" id="verification">
            <div className="panel-heading">
              <div>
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
              <h2>Final report</h2>
            </div>
          </div>
          <div className={`report-body ${report ? "" : "report-empty"}`} id="report">
            <MarkdownReport markdown={report} />
          </div>
          {incidentStatus === "resolved" && MOCK_MODE && (
            <div className="report-footnote demo-footnote"><span>Demo</span> Scripted sequence complete. No service recovery was performed or verified.</div>
          )}
          {incidentStatus === "resolved" && !MOCK_MODE && (
            <div className="report-footnote"><span>✓</span> Recovery verified by the agent</div>
          )}
          {incidentStatus === "escalated" && (
            <div className="report-footnote escalation-footnote"><span>!</span> Human intervention required</div>
          )}
        </aside>
      </section>

      <footer className="page-footer">
        <span>SelfHeal incident response console</span>
        {MOCK_MODE ? (
          <span>Scripted mock data</span>
        ) : (
          <span className="endpoint-list">
            <span>Service {SERVICE_URL}</span>
            <span>Agent {AGENT_URL}</span>
          </span>
        )}
      </footer>
      </main>
    </div>
  );
}

export default App;
