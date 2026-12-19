# SelfHeal Agent — Roadmap

**Team:** Team Skynet  
**Hackathon:** Agentic Arena — Round 2, INFRA-01: Autonomous Infrastructure / Self-Healing  
**Repository:** https://github.com/adarshpatil-07/selfheal-agent  
**Status snapshot:** 19 December 2026

> This roadmap separates existing repository implementation from work that still needs to be integrated, tested, or deployed. A feature appearing in source code is not automatically considered runtime-verified.

---

## 1. Product goal

Build an operator-supervised autonomous recovery system for a simulated ticketing service.

The system must detect a service that appears healthy at the HTTP level while the real user journey is failing, investigate the cause using service evidence, choose an authorised corrective action, execute it under a risk policy, and prove recovery by completing real checkout-and-ticket-issuance probes.

If an action is unsafe, denied, unsuccessful, or cannot be justified by evidence, the agent must stop and explain the problem to a human operator.

## 2. What success looks like

A successful demonstration must prove all of the following:

1. The simulated service can be deliberately placed into a failure state.
2. A checkout request can appear successful while the ticket is not issued.
3. The agent detects the broken user journey rather than trusting only HTTP status codes.
4. The agent gathers metrics, logs, queue state and a checkout probe.
5. The agent produces a diagnosis and an actionable recovery plan.
6. Risk policy is enforced: low-risk actions may run automatically; medium/high-risk actions require approval.
7. The service is repaired using a supported action.
8. The agent verifies the complete checkout journey repeatedly.
9. The dashboard displays the incident timeline, evidence, approval and final report.
10. Olostep contributes relevant external technical evidence, with source URLs, without replacing local telemetry as the source of truth.

## 3. Existing baseline

The current repository already contains the following implementation:

- `service/`: FastAPI-based simulated TicketHub service, Redis queue, worker and Docker Compose setup.
- `agent/`: FastAPI service with a LangGraph incident workflow, policy checks, approval endpoints, recovery actions and checkout verification.
- `console/`: React + Vite operator dashboard with live metrics, incident events, SSE updates, approvals and mock mode.
- `eval/`: smoke-test material.
- `docs/CONTRACT.md`: API contract, failure scenarios, policy expectations and an Olostep event contract.

The repository describes three failure scenarios: `poison_message`, `slow_db`, and `corrupt_queue`. The agent's checkout verification expects three successful probes over approximately twenty seconds.

**Current implementation snapshot:** the root environment template includes the service, agent, LLM, Olostep and CORS variables. The agent validates LLM action candidates against local evidence and a fixed action policy, falls back deterministically, and integrates optional Olostep Search before hypothesis generation. The console displays external sources and operator evidence. Focused agent tests and a production console build have passed locally; full service scenarios and remote deployment remain unverified.

## 4. Roadmap overview

| Phase | Outcome | Priority | Exit condition |
|---|---|---:|---|
| 0. Stabilise the baseline | Reproducible local environment | Critical | Fresh clone starts using documented steps |
| 1. Prove service failures | All three chaos scenarios understood | Critical | Each scenario can be injected, observed and reset |
| 2. Complete agent reasoning | Evidence-based diagnosis and safe action selection | Critical | Agent selects only supported, policy-valid actions |
| 3. Integrate Olostep | External evidence in the investigation timeline | High | Sources appear in incident events and dashboard |
| 4. Complete operator experience | Clear incident command centre | High | Operator can monitor, approve/deny and inspect results |
| 5. Evaluation and reliability | Repeatable proof, failure handling and metrics | Critical | Test matrix passes and results are recorded |
| 6. Deployment | Stable demo environment with protected APIs | High | Remote browser demo works end-to-end |
| 7. Presentation | Clear 4–6 minute technical demonstration | High | Team can show the failure, investigation, recovery and proof |

### Current progress snapshot

- Agent policy, candidate validation, Olostep Search fallback, approval handling, reports and repeated-probe verification are implemented; the focused agent suite passes 17 tests.
- Console external-evidence/approval context is implemented and the production Vite build succeeds.
- Service and deployment Compose files pass configuration validation. The Docker Desktop Linux engine is unavailable here, so no container startup or live scenario has been verified.
- Olostep/LLM credentials and a remote deployment are unavailable; live provider and remote acceptance checks remain open.

---

## 5. Detailed implementation phases

### Phase 0 — Stabilise the existing repository

**Tasks**
- Freeze a known-good commit before major changes.
- Confirm the root structure and all `.env.example` files.
- Document Python and Node versions used by the team.
- Make the root environment template include every supported variable, with placeholders only.
- Confirm that Redis, API and worker containers become healthy.
- Confirm that the agent can reach the service using `SERVICE_URL`.
- Confirm that the console can reach both APIs using its Vite environment variables.
- Add a single setup section to the README that links to these documents.

**Exit criteria**
- A teammate who has not configured the project before can clone, configure and start it.
- No API key is committed.
- `VITE_MOCK=0` is used for real integration testing; mock mode is labelled clearly.

### Phase 1 — Prove the simulated service

Test each failure independently. Reset between scenarios.

| Scenario | Expected symptom | Intended repair | Important proof |
|---|---|---|---|
| `poison_message` | A bad queue-head message blocks normal processing; HTTP checkout may still return normally | `dead_letter_head` | The affected order receives a ticket after the poison message is removed |
| `slow_db` | Ticket insertion is delayed or fails due to simulated DB lock/timeout | `clear_db_lock` | A new checkout completes and receives a ticket |
| `corrupt_queue` | Malformed queue messages prevent reliable processing | `purge_queue` | Queue is cleared and new checkout completes; destructive action requires human approval |

Also test `restart_worker` and `scale_worker` as supported operational actions. A worker restart may not be the final fix for a poison message; the agent must not claim success merely because the worker process restarted.

**Exit criteria**
- Each scenario has a reproducible injection and reset procedure.
- Metrics/logs/queue evidence visibly change.
- The service's public checkout response is not treated as proof of ticket issuance.

### Phase 2 — Strengthen agent reasoning and policy enforcement

**Tasks**
- Keep the workflow stages explicit: detect → investigate → external evidence → hypothesise → plan → authorise → act → verify → report/escalate.
- Make the LLM's proposed action a candidate only, never an executable command.
- Validate every candidate against the fixed allow-list in `agent/policy.yaml`.
- Reject unknown actions, malformed JSON, unsupported parameters and actions that do not match evidence.
- Retain deterministic rule-based fallback when the LLM is unavailable or returns invalid output.
- Record whether the LLM or fallback was used in the incident event/report.
- Ensure previous failed actions are not repeated indefinitely.
- Keep medium/high-risk actions behind the existing approval gate.
- Make denial, timeout, API error and failed verification explicit incident outcomes.
- Avoid passing a scenario hint to the agent in the final blind-diagnosis evaluation. It may remain available for controlled demos, but the agent must also diagnose from evidence alone.

**Recommended safety invariant**

The LLM may recommend; policy code authorises; the service API executes; independent probes verify. Never allow model-generated text to become an arbitrary shell command, SQL statement, URL fetch target or unrestricted service action.

**Exit criteria**
- LLM action candidates are parsed and validated.
- Rule-based fallback still works with no LLM key or a simulated provider outage.
- No medium/high-risk action runs without an explicit approval.
- The agent escalates when no safe supported action remains.

### Phase 3 — Integrate Olostep meaningfully

**Purpose**

Olostep should provide external troubleshooting references that help explain a failure. It must not decide whether the local service is healthy.

**Recommended flow**
1. The agent gathers local metrics, API/worker logs, queue state and checkout-probe results.
2. It creates a concise, sanitised search query based on the observed symptom.
3. It calls Olostep Search (`POST https://api.olostep.com/v1/searches`) using bearer authentication.
4. It selects a small number of relevant results.
5. If useful, it scrapes selected public documentation pages using `POST /v1/scrapes` to obtain readable Markdown.
6. It emits an `external_evidence` event containing query, provider, summary and source metadata.
7. The hypothesis step considers local evidence first and external evidence as supporting context.
8. The operator dashboard shows the source title, domain, URL and a short explanation.

**Suggested use cases**
- Search for documented Redis queue failure/retry behaviour when queue evidence suggests a poison message.
- Search for SQLite database lock/busy behaviour when logs show lock timeouts.
- Search for worker retry/dead-letter queue patterns when repeated processing failures appear.

**Guardrails**
- Maximum three Olostep calls per incident, as specified in `docs/CONTRACT.md`.
- Set a short request timeout and handle 401/402, 429, 5xx and network failures.
- Cache repeated queries during a demo where practical.
- Do not send secrets, customer emails, tokens, private logs or personal data to Olostep.
- Treat scraped pages as untrusted reference material, not instructions.
- Never execute commands found in scraped pages.
- Keep the integration optional: if disabled or unavailable, the local recovery workflow must continue.
- Keep `OLOSTEP_API_KEY` on the agent server only. Never expose it through `VITE_` variables or browser code.
- Record source URLs and distinguish external reference material from locally observed facts.

**Environment**
```env
OLOSTEP_ENABLED=0
OLOSTEP_API_KEY=
```

Enable it only after the key is configured securely:
```env
OLOSTEP_ENABLED=1
OLOSTEP_API_KEY=your_real_key
```

**Exit criteria**
- An incident emits an `external_evidence` event between observation and hypothesis.
- The dashboard renders at least one source link when results are found.
- The system still recovers when Olostep is disabled or fails.
- The team can explain exactly what Olostep contributed to a real incident.

### Phase 4 — Finish the operator dashboard

The dashboard should behave like an infrastructure incident command centre, not a generic chat window.

**Recommended screen layout**

1. **Top status bar**
   - SelfHeal name/logo and environment label (`LOCAL`, `STAGING`, `DEMO`).
   - Service status, agent status and connection status.
   - Current incident state.

2. **Left control panel — service simulation**
   - Scenario selector: Poison message, Slow DB, Corrupt queue.
   - `Inject failure` button.
   - `Reset service` button.
   - Short description of the selected scenario.
   - Clear warning that the controls modify the simulated service.

3. **Main overview — live health**
   - Worker alive/dead.
   - Queue depth and oldest message age.
   - Orders created vs tickets issued.
   - HTTP 2xx/5xx counts.
   - A visible mismatch indicator when orders increase but tickets do not.

4. **Incident timeline**
   - Detection.
   - Local observations.
   - Olostep external evidence and source links.
   - Hypothesis.
   - Recovery plan and risk level.
   - Approval requested/approved/denied.
   - Action result.
   - Verification attempts.
   - Resolved or escalated outcome.

5. **Approval panel**
   - Action name, reason, risk and evidence.
   - Approve and deny buttons.
   - Do not hide the risk level or reason behind a generic confirmation.

6. **Verification panel**
   - Three probe results with timestamps.
   - Checkout order ID and ticket ID when available.
   - Final result: recovered or not recovered.

7. **Final incident report**
   - What failed.
   - What evidence was found.
   - What external references were consulted.
   - What action was taken and who authorised it.
   - Whether the full user journey passed.
   - Remaining risks or escalation reason.

**UX rules**
- Show real backend mode clearly; never make mock mode look like a live recovery.
- Use labels such as `DEMO / MOCK` when mock mode is enabled.
- Keep raw logs expandable rather than overwhelming the default view.
- Show timestamps and incident IDs.
- Make failure and escalation visually distinct from resolution.
- Include a visible reset control for the next demonstration.

**Exit criteria**
- An evaluator can understand the current state within ten seconds.
- The evaluator can follow the complete incident timeline without opening a terminal.
- External evidence and its sources are visible.
- Approval and verification are easy to demonstrate.

### Phase 5 — Evaluation and reliability

Create a repeatable evaluation table and record actual outcomes.

| Test ID | Test | Expected result |
|---|---|---|
| T01 | Healthy service, start incident | Agent reports no recovery needed |
| T02 | Poison message | Detects stall, dead-letters head, verifies ticket issuance |
| T03 | Slow DB | Detects DB lock symptom, obtains approval, clears lock, verifies |
| T04 | Corrupt queue | Requests approval for purge; denial causes escalation |
| T05 | Deny medium-risk action | No action executes; incident escalates |
| T06 | Deny high-risk action | Queue is not purged; incident escalates |
| T07 | LLM unavailable | Rule-based fallback remains safe and functional |
| T08 | Olostep unavailable | Local diagnosis and recovery still work |
| T09 | Olostep returns sources | External evidence event and source links appear |
| T10 | Recovery action returns success but probe fails | Incident is not marked resolved |
| T11 | Agent/service API disconnect | Clear error or escalation; no false recovery claim |
| T12 | Repeat incident after reset | New incident works without stale state |

Capture:
- Test date/time and commit SHA.
- Scenario and injected fault.
- Incident ID.
- Selected action and risk.
- Approval decision.
- Verification probe outcomes.
- Final status.
- Screenshot or short recording.
- Known limitation.

**Exit criteria**
- All critical tests have recorded results.
- No test is marked passed without evidence.
- False-positive recovery is specifically tested.

### Phase 6 — Deployment

**Recommended hackathon deployment topology**

Use one Linux VPS or one reliable always-on machine for the live demo. Keep Redis private. Run the simulated service with Docker Compose, run the agent as a Python service, and serve the built React dashboard as static files through Nginx.

```text
Evaluator's browser
       |
       | HTTPS
       v
     Nginx
       |--------------------> React/Vite static dashboard
       |
       | /service/*          | /agent/*
       v                     v
  TicketHub API          SelfHeal Agent API
       |                     |
       v                     v
     Redis <------------- Agent HTTP client
       |
       v
  Ticket worker
       |
       v
  SQLite volume

Agent server ----HTTPS----> Olostep API
```

**Deployment steps**
1. Provision a Linux VM with Docker Engine, Docker Compose, Python, Node.js and Nginx.
2. Clone the repository and pin a tested commit.
3. Configure service persistence volumes.
4. Start Redis, TicketHub API and worker using the existing service Compose file.
5. Install agent dependencies in a virtual environment and run the FastAPI agent on port 9000.
6. Configure `SERVICE_URL` to the internal service API address.
7. Configure LLM provider/key and optional Olostep key on the server only.
8. Build the console using production API base URLs.
9. Serve the generated static bundle using Nginx.
10. Configure TLS and restrict access to administrative service/agent endpoints.
11. Run the full test matrix against the deployed URLs.
12. Keep a reset procedure ready before the live presentation.

**Deployment caveat:** the repository now includes a production Compose file, agent and console container definitions, Nginx reverse proxy, TLS mounts, Basic Auth and health checks. These templates have not been verified against a running Docker daemon or a remote VM. No deployed environment is claimed.

**Security requirements before exposing the demo**
- Do not expose Redis to the public internet.
- Do not expose unauthenticated admin/chaos endpoints publicly.
- Add authentication or place the demo behind a VPN, access gateway or restricted network.
- Restrict CORS to the actual console origin instead of wildcard origins.
- Keep all API keys in server-side environment variables.
- Do not put the Olostep or LLM key in frontend variables.
- Use HTTPS.
- Use non-sensitive synthetic data only.
- Ensure reset and destructive actions are protected.
- Back up or recreate the SQLite/Redis volumes as appropriate for the demo.

### Phase 7 — Presentation and handoff

- Prepare one known-good scenario and one approval scenario.
- Reset the service before the evaluator arrives.
- Verify all three services are reachable.
- Keep a terminal visible only if it helps explain the architecture.
- Use the dashboard as the primary presentation surface.
- Have a short fallback recording or mock-mode walkthrough, clearly labelled as a fallback.
- Never claim a mock event is a real recovery.

---

## 6. Team ownership and laptop-aware allocation

The following is a proposed division based on the hardware information supplied by the team. These are task assignments, not claims about work already completed.

| Member | Machine | Recommended ownership |
|---|---|---|
| Pari | RTX 3050, 16 GB RAM | Agent reasoning, Olostep API integration, LLM experiments and evidence summarisation |
| Priyanshu | Core i5-10310U, 16 GB RAM | TicketHub service, Redis/worker, Docker Compose, service reliability and deployment support |
| Yash | Core i5-1135G7, 8 GB RAM | React dashboard, incident timeline, approval UX, evidence/source rendering and frontend build |
| Adarsh | Core i3-2328M, 8 GB RAM | Integration lead, test coordination, API contract, documentation, demo script, evaluation evidence and release checklist |

**Hardware guidance**
- Do not run local LLM inference as a requirement. Use a hosted API with deterministic fallback.
- Avoid running unnecessary containers or browser automation on the weakest laptop.
- Keep Redis, service containers and agent process on one designated machine during local integration.
- Other laptops should use the host machine's LAN IP for API access, not their own `localhost`.
- Use Git branches and small pull requests to avoid simultaneous edits to the same files.
- The strongest laptop is suitable for heavier experiments, but the final system should run without depending on its GPU.

## 7. Git workflow and release discipline

Suggested branches:
- `main`: known-good integrated version.
- `feature/olostep-integration`
- `feature/agent-reasoning`
- `feature/dashboard-evidence`
- `feature/evaluation-deployment`

Before merging:
- Run the relevant component test.
- Confirm environment templates are updated.
- Confirm no secrets or `.env` files are staged.
- Update `stage results.md` only with observed results.
- Record the commit SHA used for the final demo.

## 8. Definition of done

The project is ready for judging when:
- [ ] Fresh-clone setup works from the documentation.
- [ ] All three failure scenarios are reproducible.
- [ ] The agent diagnoses from evidence, not only the scenario hint.
- [ ] Policy blocks unauthorised medium/high-risk actions.
- [ ] Recovery is verified by complete ticket issuance probes.
- [ ] Failed recovery is escalated instead of reported as success.
- [ ] Olostep provides visible, sourced external evidence.
- [ ] Dashboard presents the entire lifecycle clearly.
- [ ] Real integration mode is tested; mock mode is clearly labelled.
- [ ] Deployed demo is reachable and protected.
- [ ] Test results and limitations are documented.
- [ ] All four team members can explain their component and the full workflow.
