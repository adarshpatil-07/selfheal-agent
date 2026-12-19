# SelfHeal Agent — Stage Results

**Team:** Team Skynet  
**Hackathon:** Agentic Arena — Round 2, INFRA-01  
**Repository:** https://github.com/adarshpatil-07/selfheal-agent  
**Review snapshot:** 19 December 2026

---

## 1. Purpose

This document records what is present in the repository, what has been described by the project contract, what remains to be implemented, and what has actually been tested.

**Status definitions**

- **Implemented in source:** Relevant code or configuration exists in the repository.
- **Documented / specified:** The design or API contract describes it, but implementation was not confirmed.
- **Partially implemented:** Some of the capability exists, but important behaviour is missing.
- **Not implemented in reviewed source:** No implementation was found during this review.
- **Runtime not verified:** Source exists, but no successful execution/test evidence is recorded here.
- **Passed:** Only use after a test has actually been run and evidence recorded.

Do not change a status to `Passed` based only on code inspection.

## 2. Executive summary

The repository contains the simulated TicketHub service, Redis-backed worker, chaos scenarios, LangGraph agent, risk-based approvals, checkout verification, React/Vite console, optional Olostep Search integration and deployment templates. The LLM action is treated as a candidate and checked against evidence and policy. Incident reports include local evidence, external references, approval decisions, actions, verification and remaining risk.

Focused agent unit tests and a production console build have passed locally. Live service scenarios, Olostep API calls, and remote deployment remain unverified. Docker is installed but its Linux engine is not running in this environment, and no provider credentials are configured. This is not a claim of full end-to-end completion.

## 3. Stage-by-stage results

### Stage 1 — Project foundation and repository structure

**Status:** Implemented in source; runtime not verified.

**Present**
- Repository structure separates `service/`, `agent/`, `console/`, `docs/` and `eval/`.
- README identifies the project as SelfHeal Agent / Team Skynet / INFRA-01.
- API contract describes service and agent ports and core endpoints.

**Evidence**
- Root README and `docs/CONTRACT.md`.

**Remaining**
- Ensure the root README has one complete, tested fresh-clone setup path.
- Record exact Python, Node and Docker versions used by the team.

### Stage 2 — TicketHub simulated service

**Status:** Implemented in source; runtime not verified.

**Present**
- FastAPI ticketing service.
- Redis queue.
- Background worker.
- SQLite persistence configuration.
- Docker Compose for Redis, API and worker.
- Public event, checkout and order lookup contract.
- Admin metrics, logs, queue and recovery-action contract.

**Remaining**
- Run service containers from a clean clone.
- Confirm health, checkout, queue processing and persistence.
- Record actual outputs and screenshots.

### Stage 3 — Chaos/failure simulation

**Status:** Implemented in source; runtime not verified.

**Scenarios described by the contract**
- `poison_message`
- `slow_db`
- `corrupt_queue`
- `reset`

**Expected behaviour**
- Poison message blocks queue processing and can leave orders confirmed without tickets.
- Slow DB creates ticket insertion delay/timeout symptoms.
- Corrupt queue introduces malformed messages and requires a destructive cleanup action.

**Remaining**
- Run each scenario separately.
- Capture metrics/log/queue evidence before and after injection.
- Confirm reset restores a clean baseline.
- Do not mark any scenario passed until observed.

### Stage 4 — Monitoring and evidence collection

**Status:** Implemented in source; runtime not verified.

**Present**
- Custom metrics endpoint.
- API and worker log endpoints.
- Queue inspection endpoint.
- Worker liveness/heartbeat and queue-age fields in the API contract.
- Agent detection uses metrics, queue state and a real checkout probe.

**Remaining**
- Confirm metric values change correctly during each scenario.
- Confirm dashboard displays the most useful signals.
- Prometheus/Grafana/OpenTelemetry are not established as part of the current implementation; they remain optional enhancements, not completed integrations.

### Stage 5 — LangGraph recovery agent

**Status:** Implemented in source; focused unit tests passed; service runtime not verified.

**Present**
- FastAPI agent API.
- LangGraph workflow stages for detection, investigation, hypothesis, planning, authorisation, action, verification and reporting/escalation.
- Incident event model.
- Incident snapshot and SSE stream.
- Approval endpoints.
- Retry/action-history handling.

**Safety behaviour**
- An LLM-proposed action is accepted only when it is on the fixed allow-list, supported by current local evidence, and has not already been attempted.
- Deterministic rule-based selection remains available when the LLM is unavailable or returns malformed output.
- Scenario hints are excluded from action-selection evidence; blind-diagnosis tests are included.

**Remaining**
- Full runtime diagnosis without scenario hints still needs a live service run.

### Stage 6 — Risk policy and human approval

**Status:** Implemented in source; runtime not verified.

**Policy defined**
| Action | Risk | Approval |
|---|---|---|
| `restart_worker` | Low | Automatic |
| `clear_db_lock` | Medium | Required |
| `dead_letter_head` | Medium | Required |
| `scale_worker` | Medium | Required |
| `purge_queue` | High | Required |

**Present**
- Policy file validation.
- Low-risk auto-authorisation.
- Approval request and wait flow for medium/high risk.
- Approve/deny API contract.

**Remaining**
- Test approval and denial for medium-risk actions.
- Test high-risk purge denial and prove no purge happens.
- Test agent restart while approval is pending.
- Consider approval expiry/timeout behaviour.

### Stage 7 — Corrective actions and recovery verification

**Status:** Implemented in source; runtime not verified.

**Present**
- Agent calls supported TicketHub admin action endpoints.
- Full checkout probe creates an order and waits for ticket issuance.
- Verification is designed to require three successful probes at approximately ten-second intervals.
- Failed verification can lead to another attempt or escalation.

**Remaining**
- Run all action/scenario combinations.
- Test an action endpoint returning success while checkout still fails.
- Confirm the agent never reports resolved without the required successful probes.
- Record order IDs, ticket IDs and probe timestamps.

### Stage 8 — Operator dashboard

**Status:** Implemented in source; runtime not verified.

**Present**
- React + Vite single-page application.
- Service scenario controls.
- Service reset.
- Metrics polling.
- Incident snapshot and SSE updates.
- Pending approval list and approve/deny controls.
- Final report rendering.
- Scripted mock mode.
- External evidence panel with query, summary, source links and snippets.
- Approval panel displays action risk, expected impact and relevant telemetry.
- Mock reports explicitly state that no real verification occurred.

**Remaining**
- Test real API mode with both backends running.
- Test SSE reconnect and disconnected-backend behaviour.
- Build and serve production static assets in the target environment.

### Stage 9 — LLM integration

**Status:** Implemented in source; provider calls not live-verified.

**Present**
- Source contains provider calls for Gemini and OpenAI.
- LLM response parsing.
- Rule-based fallback when provider configuration/call fails.

**Configuration**
- Root `.env.example` contains `LLM_PROVIDER`, `LLM_API_KEY` and `AGENT_URL`. No live provider key is configured in this environment.

**Remaining**
- Live Gemini/OpenAI calls and successful response parsing need provider credentials for runtime verification.
- Fallback, malformed output and contradictory candidate paths are covered by local unit tests.
- No real API key is committed.

### Stage 10 — Olostep integration

**Status:** Implemented in source; live API not verified.

**Present**
- `agent/olostep_client.py` calls the official `POST /v1/searches` endpoint, sanitises symptom queries, normalises HTTPS sources, handles unavailable/disabled states and enforces a three-call per-incident limit.
- The LangGraph emits `external_evidence` after local observation and before hypothesis generation; the console displays the query and source links.
- Automated tests cover query sanitisation, source filtering, disabled mode, call limit and network failure fallback.
- Optional scraping is not implemented. A configured key is required to verify live source retrieval.

### Stage 11 — Testing and evaluation

**Status:** Focused agent tests and console production build passed; full end-to-end results not verified.

**Present**
- An evaluation/smoke-test area exists.
- The repository includes a service smoke-test script described in the source review.

**Not established by this review**
- Passing results for all three chaos scenarios.
- Full agent + service + console end-to-end run.
- Approval/denial test results.
- Olostep live integration results.
- LLM provider live results.
- Production deployment results.

**Required evidence**
- Test ID.
- Date/time.
- Commit SHA.
- Scenario.
- Incident ID.
- Expected result.
- Actual result.
- Pass/fail.
- Screenshot/log snippet.

### Stage 12 — Deployment

**Status:** Local run instructions partially documented; full production deployment not established.

**Present**
- Docker Compose for TicketHub, Redis and worker.
- Agent dependencies and FastAPI application source.
- Console local dev instructions.
- Console static production build command.
- Environment variable examples for console.

**Not established**
- Full production Compose stack for all components.
- Agent Dockerfile or systemd service file.
- Nginx configuration.
- TLS.
- Authentication/access control for admin and agent endpoints.
- Production CORS allow-list.
- CI/CD deployment workflow.
- A verified public production URL.

**Required before claiming deployed**
- Deploy all required components.
- Protect admin/chaos/approval endpoints.
- Verify service-to-agent connectivity.
- Verify browser-to-API connectivity.
- Run at least one full recovery scenario on the deployed environment.
- Record deployed URL, commit SHA, test date and result. Do not put secrets in this document.

---

## 4. Current feature matrix

| Feature | Source status | Runtime status |
|---|---|---|
| TicketHub API | Implemented | Not verified here |
| Redis queue | Implemented/configured | Not verified here |
| Worker | Implemented | Not verified here |
| SQLite persistence | Configured | Not verified here |
| Poison-message scenario | Implemented by contract/source review | Not verified here |
| Slow DB scenario | Implemented by contract/source review | Not verified here |
| Corrupt queue scenario | Implemented by contract/source review | Not verified here |
| Custom metrics/logs/queue inspection | Implemented | Not verified here |
| LangGraph workflow | Implemented | Not verified here |
| LLM provider calls | Implemented with fallback | Live provider not verified |
| LLM action selection | Candidate validation implemented | Unit tested; live scenario not verified |
| Risk policy | Implemented | Not verified here |
| Human approval | Implemented | Not verified here |
| Corrective actions | Implemented | Not verified here |
| Checkout verification | Implemented | Not verified here |
| React dashboard | Implemented | Not verified here |
| Mock mode | Implemented | Not verified here |
| Olostep Search API | Implemented in agent source | Unit tested; live API not verified |
| Olostep dashboard panel | Implemented | Production build tested |
| Complete e2e evaluation | Not established | Not verified |
| Production deployment templates | Present | Docker engine unavailable; not deployed |

## 5. Actual test results log

**Do not pre-fill this table with assumed passes.** Add rows only after running the test.

| Test ID | Date/time | Commit SHA | Scenario | Expected result | Actual result | Status | Evidence |
|---|---|---|---|---|---|---|---|
| U01 | 2026-12-19 18:18 +05:30 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Agent unit suite | Safety checks and fallbacks pass | 17 tests pass | Passed | `python -m unittest discover -s agent -p 'test_*.py' -v` |
| U02 | 2026-12-19 18:18 +05:30 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Console production build | Vite creates static bundle | Build succeeds | Passed | `npm run build` in `console/` |
| U03 | 2026-12-19 18:18 +05:30 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Service/deploy runtime | Docker Compose services start | Compose config validation succeeds; Docker Desktop Linux engine is unavailable | Blocked | `docker compose config --quiet`; `docker ps` could not connect to `dockerDesktopLinuxEngine` |
| T01 | Pending | Pending | Healthy baseline | No recovery required | Not run | Not run | Pending |
| T02 | Pending | Pending | Poison message | Dead-letter + verified recovery | Not run | Not run | Pending |
| T03 | Pending | Pending | Slow DB | Clear lock + verified recovery | Not run | Not run | Pending |
| T04 | Pending | Pending | Corrupt queue | Approval required; denial escalates | Not run | Not run | Pending |
| T05 | 2026-12-19 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Medium-risk denial (unit) | No action is authorised | Denial returns `authorized: false`; no action event emitted | Passed (unit) | U01 |
| T06 | Pending | Pending | High-risk denial | No purge; escalation | Not run | Not run | Pending |
| T07 | 2026-12-19 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | LLM unavailable/malformed output (unit) | Safe fallback | Deterministic action selected | Passed (unit) | U01 |
| T08 | 2026-12-19 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Olostep unavailable (unit) | Local workflow continues | Client returns unavailable without raising | Passed (client unit) | U01 |
| T09 | Pending | Pending | Olostep enabled | Evidence event and sources visible | Not run | Not run | Pending |
| T10 | 2026-12-19 | `8c9ecafc6a0770be0ac4358973b1b876447c9bb0` + uncommitted changes | Stall returns during verification (unit) | Not marked resolved | Three probes run; returned stall makes verification fail | Passed (unit) | U01 |
| T11 | Pending | Pending | Deployed demo | Complete scenario works remotely | Not run | Not run | Pending |

## 6. Current blockers and next actions

| Priority | Task | Suggested owner |
|---|---|---|
| P0 | Start Docker Desktop/Linux engine and run the service, all chaos scenarios and full recovery flows | Priyanshu + Pari |
| P0 | Verify live Olostep Search with a valid server-side key | Pari |
| P0 | Exercise real API mode, SSE reconnect and approvals in a browser | Yash |
| P0 | Run end-to-end approval/denial and returned-stall scenarios | Adarsh + Pari |
| P1 | Verify live Gemini/OpenAI paths with credentials | Pari |
| P1 | Validate the protected deployment Compose stack on Linux and deploy only when infrastructure is available | Priyanshu + Adarsh |
| P1 | Capture final live-demo evidence and screenshots | Adarsh + all |

## 7. Release checklist

- [ ] All changes merged into the release branch.
- [ ] No API keys or `.env` files committed.
- [ ] Fresh clone tested.
- [ ] Redis/API/worker start successfully.
- [ ] Agent starts and reaches TicketHub.
- [ ] Console runs in real API mode.
- [ ] All three chaos scenarios tested.
- [ ] Approval and denial tested.
- [ ] Verification failure tested.
- [ ] Olostep event and sources tested.
- [ ] Olostep-disabled fallback tested.
- [ ] LLM-enabled and LLM-fallback paths tested.
- [ ] Production build created.
- [ ] Deployed endpoints protected.
- [ ] One full deployed recovery scenario passed.
- [ ] Final screenshots/recording saved.
- [ ] Commit SHA and deployed URL recorded.

## 8. Final status statement

As of the repository review snapshot dated 19 December 2026, SelfHeal has a substantial implementation foundation: simulated service, queue/worker, chaos scenarios, LangGraph orchestration, policy-based approvals, checkout verification and an operator dashboard are present in source.

The project should not yet be described as fully end-to-end tested or production-deployed. Core agent safety, Olostep fallback, report details and console build have focused test evidence. Live Docker-backed scenarios, live provider calls, browser integration and remote deployment remain open.

---

## 9. Review references

- Repository README: https://github.com/adarshpatil-07/selfheal-agent
- API contract: https://github.com/adarshpatil-07/selfheal-agent/blob/main/docs/CONTRACT.md
- Agent workflow: https://github.com/adarshpatil-07/selfheal-agent/blob/main/agent/main.py
- Service Compose: https://github.com/adarshpatil-07/selfheal-agent/blob/main/service/docker-compose.yml
- Console README: https://github.com/adarshpatil-07/selfheal-agent/blob/main/console/README.md
