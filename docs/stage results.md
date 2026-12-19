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

The repository already contains a working-shaped foundation for the SelfHeal concept: a simulated TicketHub service, Redis-backed queue and worker, chaos scenarios, a LangGraph agent API, risk-based approval flow, checkout-based verification and a React/Vite operator console.

The main remaining engineering gaps are:
1. Olostep is described in `docs/CONTRACT.md`, but its API is not yet wired into the agent workflow.
2. The console needs a clear panel for external evidence and source links.
3. LLM configuration needs to be made reproducible through the environment template.
4. The current agent uses a rule-based action choice even when an LLM response is available; action selection should be improved and safely validated.
5. Full end-to-end runtime testing and deployed-demo verification must be performed and recorded.

This is a source review snapshot, not a claim that all components have passed live tests.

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

**Status:** Implemented in source; partially implemented in decision quality; runtime not verified.

**Present**
- FastAPI agent API.
- LangGraph workflow stages for detection, investigation, hypothesis, planning, authorisation, action, verification and reporting/escalation.
- Incident event model.
- Incident snapshot and SSE stream.
- Approval endpoints.
- Retry/action-history handling.

**Important limitation**
- The current hypothesis code computes a rule-based fallback action and assigns that action as the selected action even if the LLM returns a different action. The LLM contributes summary/reason text, but its action choice is not currently authoritative.
- The optional `scenario_hint` can influence rule-based diagnosis. A blind diagnosis test without a hint is required.

**Remaining**
- Make LLM action a candidate only.
- Validate it against evidence, allow-list and policy.
- Keep deterministic fallback.
- Test LLM outage, malformed output and contradictory output.
- Test diagnosis without scenario hint.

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
- Production static build command documented.

**Remaining**
- Test real API mode with both backends running.
- Improve visual hierarchy for the live judge demonstration.
- Add Olostep evidence/source panel.
- Make mock mode unmistakable.
- Test SSE reconnect and disconnected-backend behaviour.
- Build and serve production static assets.

### Stage 9 — LLM integration

**Status:** Partially implemented; configuration needs completion; runtime not verified.

**Present**
- Source contains provider calls for Gemini and OpenAI.
- LLM response parsing.
- Rule-based fallback when provider configuration/call fails.

**Known issue**
- Root `.env.example` currently contains `LLM_API_KEY` and `SERVICE_URL`, but the code also reads `LLM_PROVIDER`. A fresh setup using only the example file will not enable the LLM provider path.

**Remaining**
- Add `LLM_PROVIDER` to the environment template.
- Document provider-specific setup.
- Test both successful LLM response and fallback.
- Correct the action-candidate validation described in Stage 5.
- Do not commit real API keys.

### Stage 10 — Olostep integration

**Status:** Documented / specified; not implemented in reviewed agent source.

**Present**
- `docs/CONTRACT.md` describes:
  - `OLOSTEP_API_KEY`;
  - `OLOSTEP_ENABLED=1`;
  - `external_evidence` event;
  - source fields;
  - maximum three calls per incident;
  - placement after observation and before hypothesis.

**Not yet present in reviewed agent source**
- Olostep API client.
- Search request.
- Optional scrape request.
- Result normalisation.
- LangGraph external-evidence node.
- Emitted `external_evidence` event from a real Olostep response.
- Dashboard display of external sources.

**Implementation plan**
- Use Olostep Search to discover relevant public documentation.
- Optionally scrape one or two selected pages for Markdown.
- Sanitise all queries and never send secrets/customer data.
- Treat results as untrusted context.
- Continue local diagnosis if Olostep is disabled or unavailable.
- Add visible source links to the incident timeline.

**Acceptance evidence required**
- A real incident ID with an `external_evidence` event.
- At least one source URL visible in the console.
- A test proving the incident continues when Olostep is disabled/unavailable.

### Stage 11 — Testing and evaluation

**Status:** Test material exists; complete end-to-end results not verified.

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
| LLM provider calls | Partially implemented/configuration gap | Not verified here |
| LLM action selection | Incomplete | Not verified here |
| Risk policy | Implemented | Not verified here |
| Human approval | Implemented | Not verified here |
| Corrective actions | Implemented | Not verified here |
| Checkout verification | Implemented | Not verified here |
| React dashboard | Implemented | Not verified here |
| Mock mode | Implemented | Not verified here |
| Olostep API | Not implemented in agent source | Not verified |
| Olostep dashboard panel | Not implemented | Not verified |
| Complete e2e evaluation | Not established | Not verified |
| Production deployment | Not established | Not verified |

## 5. Actual test results log

**Do not pre-fill this table with assumed passes.** Add rows only after running the test.

| Test ID | Date/time | Commit SHA | Scenario | Expected result | Actual result | Status | Evidence |
|---|---|---|---|---|---|---|---|
| T01 | Pending | Pending | Healthy baseline | No recovery required | Not run | Not run | Pending |
| T02 | Pending | Pending | Poison message | Dead-letter + verified recovery | Not run | Not run | Pending |
| T03 | Pending | Pending | Slow DB | Clear lock + verified recovery | Not run | Not run | Pending |
| T04 | Pending | Pending | Corrupt queue | Approval required; denial escalates | Not run | Not run | Pending |
| T05 | Pending | Pending | Medium-risk denial | No action; escalation | Not run | Not run | Pending |
| T06 | Pending | Pending | High-risk denial | No purge; escalation | Not run | Not run | Pending |
| T07 | Pending | Pending | LLM unavailable | Safe fallback | Not run | Not run | Pending |
| T08 | Pending | Pending | Olostep unavailable | Local workflow continues | Not run | Not run | Pending |
| T09 | Pending | Pending | Olostep enabled | Evidence event and sources visible | Not run | Not run | Pending |
| T10 | Pending | Pending | Failed verification | Not marked resolved | Not run | Not run | Pending |
| T11 | Pending | Pending | Deployed demo | Complete scenario works remotely | Not run | Not run | Pending |

## 6. Current blockers and next actions

| Priority | Task | Suggested owner |
|---|---|---|
| P0 | Make fresh-clone environment setup reproducible | Adarsh + Priyanshu |
| P0 | Run all three service chaos scenarios | Priyanshu |
| P0 | Complete and test end-to-end recovery flow | Pari + Priyanshu |
| P0 | Implement Olostep client and agent node | Pari |
| P0 | Render Olostep evidence and sources in console | Yash |
| P0 | Test approval/denial and verification failure | Adarsh + Pari |
| P1 | Complete LLM environment configuration and action validation | Pari |
| P1 | Improve judge-facing dashboard layout | Yash |
| P1 | Prepare protected deployment and runbook | Priyanshu + Adarsh |
| P1 | Record test evidence and final screenshots | Adarsh + all |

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

The project should not yet be described as fully completed or production-deployed. Olostep integration, dashboard evidence presentation, LLM action validation, complete end-to-end test evidence and protected deployment remain work items. Update this document as the team runs tests and merges changes.

---

## 9. Review references

- Repository README: https://github.com/adarshpatil-07/selfheal-agent
- API contract: https://github.com/adarshpatil-07/selfheal-agent/blob/main/docs/CONTRACT.md
- Agent workflow: https://github.com/adarshpatil-07/selfheal-agent/blob/main/agent/main.py
- Service Compose: https://github.com/adarshpatil-07/selfheal-agent/blob/main/service/docker-compose.yml
- Console README: https://github.com/adarshpatil-07/selfheal-agent/blob/main/console/README.md
