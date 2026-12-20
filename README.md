# SelfHeal — An Agentic Self-Healing Infrastructure System

**Agentic Arena · Round 2 · INFRA-01: Autonomous Infrastructure**  
**Team:** Team Skynet  
**Repository:** https://github.com/adarshpatil-07/selfheal-agent

SelfHeal is an operator-supervised agentic system that detects service failures, investigates their causes, recommends and performs policy-approved recovery actions, and verifies that the actual user journey works again.

The project addresses a common reliability gap: **an application can return a successful HTTP response while the user's operation has still failed.**

Our simulated ticketing platform, TicketHub, demonstrates this problem. A checkout request may return successfully and create an order even though the background worker never issues the ticket. SelfHeal looks beyond basic uptime checks and verifies the complete checkout-to-ticket journey.

> **Implementation status:** The repository contains the TicketHub service, LangGraph agent, risk-based approval flow, checkout verification, Olostep Search integration, operator dashboard, and protected deployment templates. Unit tests and the production console build have been run; live service scenarios and remote deployment are not verified in this environment. See [`docs/stage results.md`](docs/stage%20results.md) for evidence and remaining blockers.

---

## Contents

- [The problem](#the-problem)
- [How it works](#how-it-works)
- [Architecture](#architecture)
- [Failure scenarios](#failure-scenarios)
- [Risk and human approval](#risk-and-human-approval)
- [Technology stack](#technology-stack)
- [Repository structure](#repository-structure)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Dashboard and demo](#dashboard-and-demo)
- [Olostep integration](#olostep-integration)
- [Testing](#testing)
- [Deployment](#deployment)
- [Team responsibilities](#team-responsibilities)
- [Documentation](#documentation)
- [Safety and limitations](#safety-and-limitations)

## The problem

Traditional health checks often answer: “Is the application responding?”

But the important question is: “Can the user successfully complete the operation?”

A ticketing service may return `200 OK`, create an order and still fail to issue a ticket because a background worker is stuck or the queue contains a problematic message.

This creates a silent failure:

- The API appears healthy.
- The checkout request appears successful.
- The order exists.
- The ticket is missing.
- The user's journey is broken.

SelfHeal detects this gap, investigates the service and attempts a controlled recovery.

## How it works

```mermaid
flowchart TD
    A["Failure injected / service issue"] --> B["Detect"]
    B --> C["Investigate local evidence"]
    C --> D["External evidence — Olostep"]
    D --> E["Hypothesise"]
    E --> F["Plan recovery"]
    F --> G{"Risk policy"}
    G -->|"Low risk"| H["Automatic authorisation"]
    G -->|"Medium / High risk"| I["Human approval"]
    I -->|"Denied"| J["Escalate"]
    I -->|"Approved"| K["Execute recovery action"]
    H --> K
    K --> L["Verify complete checkout journey"]
    L --> M{"Three successful probes?"}
    M -->|"Yes"| N["Resolved + incident report"]
    M -->|"No"| O["Retry safely or escalate"]
```

1. **Detect:** Check metrics, worker status, queue state and a real checkout probe. Look for orders created without tickets being issued.
2. **Investigate:** Collect service metrics, API/worker logs, queue information and probe results.
3. **External evidence:** Optional Olostep Search retrieves public technical references. Local telemetry remains the source of truth for TicketHub's state.
4. **Hypothesise and plan:** Use LLM-assisted reasoning and deterministic fallback to formulate a diagnosis and recovery plan.
5. **Authorise:** Apply the fixed risk policy. Medium- and high-risk actions require human approval.
6. **Act:** Call only supported TicketHub recovery operations.
7. **Verify:** Re-test the complete checkout-to-ticket journey. A successful action response alone is not proof of recovery.
8. **Report or escalate:** Resolve only after verification passes; otherwise explain the remaining problem and escalate.

The current workflow is designed around three successful verification probes, approximately ten seconds apart.

## Architecture

```mermaid
flowchart TB
    U["Operator / Evaluator"] --> UI["React + Vite Console"]
    UI -->|"Service API"| S["TicketHub FastAPI"]
    UI -->|"Agent API / SSE"| A["SelfHeal Agent API"]
    S --> R["Redis Queue"]
    R --> W["Background Worker"]
    W --> DB["SQLite"]
    A -->|"Metrics, logs, queue, probes"| S
    A --> LG["LangGraph Workflow"]
    LG --> LLM["Gemini / OpenAI API"]
    LG -.-> O["Olostep Search / Scrape"]
    LG --> P["Risk Policy + Approval"]
    P -->|"Approved action"| S
    A --> E["Incident Events + Report"]
    E --> UI
```

| Component | Responsibility |
|---|---|
| TicketHub API | Simulates event browsing, checkout, orders, health, metrics, logs and admin operations |
| Redis | Holds asynchronous ticket-processing jobs |
| Worker | Processes jobs and issues tickets |
| SQLite | Stores simulated order and ticket state |
| Agent API | Starts incidents, exposes incident state/events and manages approvals |
| LangGraph | Orchestrates investigation and recovery stages |
| LLM provider | Assists with evidence summaries, hypotheses and plans |
| Olostep | Supplies external technical references when integrated and enabled |
| Operator Console | Shows health, incidents, evidence, approvals and verification |

## Failure scenarios

TicketHub supports three simulated failure scenarios:

| Scenario | Simulated problem | Intended recovery |
|---|---|---|
| `poison_message` | A problematic queue message blocks normal worker processing | `dead_letter_head` |
| `slow_db` | Database lock/timeout symptoms interrupt ticket insertion | `clear_db_lock` |
| `corrupt_queue` | Malformed queue messages disrupt processing | `purge_queue` |

A reset operation is available to return the simulation to a clean state.

For the poison-message scenario, the key symptom is:

```text
Orders created:  increases
Tickets issued:  does not increase
Checkout probe:  cannot find an issued ticket
```

After authorised recovery, the expected result is:

```text
New checkout:    completes
Ticket issued:   yes
Verification:    3 successful probes
Incident:        resolved
```

These are expected outcomes, not a claim that every scenario has passed a live test. Check the stage-results document for actual test status.

## Risk and human approval

| Action | Risk | Approval |
|---|---|---|
| `restart_worker` | Low | Automatic, subject to policy |
| `clear_db_lock` | Medium | Required |
| `dead_letter_head` | Medium | Required |
| `scale_worker` | Medium | Required |
| `purge_queue` | High | Required |

Safety rules:

- The LLM may recommend an action but cannot authorise it.
- Only supported actions can execute.
- Risk is determined by application policy, never by model output.
- Medium- and high-risk actions require explicit approval.
- A denied action must not execute.
- Recovery must be independently verified.
- Failed verification must not be reported as success.

## Technology stack

| Layer | Technology |
|---|---|
| Backend and agent APIs | Python, FastAPI |
| Agent orchestration | LangGraph |
| Queue | Redis |
| Database | SQLite |
| Worker | Python |
| LLM | Gemini / OpenAI API |
| Web research | Optional Olostep Search integration |
| Frontend | React, Vite |
| Local infrastructure | Docker Compose |
| Production web server | Nginx |

Prometheus, Grafana and OpenTelemetry were suggested tools in the problem statement; they are not mandatory components of the current implementation.

## Repository structure

```text
selfheal-agent/
├── agent/
│   ├── main.py
│   ├── olostep_client.py
│   ├── test_agent.py
│   ├── Dockerfile
│   ├── policy.yaml
│   └── requirements.txt
├── service/
│   ├── app.py
│   ├── worker.py
│   ├── Dockerfile
│   └── docker-compose.yml
├── console/
│   ├── src/
│   ├── package.json
│   ├── .env.example
│   └── README.md
├── eval/
├── deploy/
│   ├── docker-compose.yml
│   ├── nginx.conf
│   └── README.md
├── docs/
│   ├── CONTRACT.md
│   ├── roadmap.md
│   ├── Technical Specification & Development Plan.md
│   └── stage results.md
├── .env.example
└── README.md
```

This is a high-level map of the main areas; the actual repository tree is authoritative.

## Getting started

### Prerequisites

- Git
- Docker Engine and Docker Compose plugin
- Python compatible with the project dependencies
- Node.js and npm compatible with the Vite project
- An optional supported LLM API key
- An optional Olostep API key for external search evidence

### 1. Clone the repository

```bash
git clone https://github.com/adarshpatil-07/selfheal-agent.git
cd selfheal-agent
```

### 2. Configure the root environment

```bash
cp .env.example .env
```

Review the variables in the configuration section. Do not commit `.env` or real API keys.

### 3. Start TicketHub, Redis and the worker

```bash
cd service
docker compose up --build -d
docker compose ps
```

Follow the logs:

```bash
docker compose logs -f api worker
```

The service Compose configuration publishes the TicketHub API on port `8000`. Redis is intended to be accessed through the Docker network, not directly from the public internet.

### 4. Start the SelfHeal agent

Open a second terminal at the repository root:

```bash
cd agent
python -m venv .venv
```

Activate the environment.

**Linux / macOS**

```bash
source .venv/bin/activate
```

**Windows PowerShell**

```powershell
.venv\Scripts\Activate.ps1
```

Install dependencies and start the API:

```bash
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 9000
```

When the service and agent run on the same machine, the agent should be configured with `SERVICE_URL=http://localhost:8000`.

### 5. Start the operator console

Open a third terminal:

```bash
cd console
npm ci
cp .env.example .env
```

For local real-backend mode, configure:

```env
VITE_SERVICE_URL=http://localhost:8000
VITE_AGENT_URL=http://localhost:9000
VITE_MOCK=0
```

Start Vite:

```bash
npm run dev -- --host 0.0.0.0
```

Open the local URL printed by Vite, commonly `http://localhost:5173`.

> Check the current `.env.example`, Compose files and component READMEs as implementation changes. Use real-backend mode for integration testing. Mock mode is for a clearly labelled scripted demonstration only.

## Configuration

### Root `.env`

Example variables used by the agent:

```env
SERVICE_URL=http://localhost:8000
AGENT_URL=http://localhost:9000

LLM_PROVIDER=gemini
LLM_API_KEY=

OLOSTEP_ENABLED=0
OLOSTEP_API_KEY=
CORS_ORIGINS=http://localhost:5173,http://localhost:4173
```

The source supports `gemini` and `openai`; if either provider is unset or unavailable, the agent falls back to deterministic reasoning. Olostep Search is optional, disabled by default, and uses no raw logs in its query.

### Console `.env`

```env
VITE_SERVICE_URL=http://localhost:8000
VITE_AGENT_URL=http://localhost:9000
VITE_MOCK=0
```

**Never put secrets in variables prefixed with `VITE_`.** They are embedded in the browser bundle.

### Olostep

To enable external search, configure the key on the agent server only:

```env
OLOSTEP_ENABLED=1
OLOSTEP_API_KEY=your_olostep_api_key
```

The agent emits an external-evidence event even when search is disabled or unavailable, and continues with local telemetry. Search is bounded to three calls per incident. Never add the key to a `VITE_` variable.

## Dashboard and demo

The dashboard is intended to be the primary operator and evaluator interface. Its target layout includes:

1. **System status:** service, worker and agent connectivity.
2. **Failure simulation:** scenario selection, inject and reset controls.
3. **Live metrics:** orders, tickets, queue depth, worker status and request errors.
4. **Incident timeline:** detection, investigation, hypothesis, plan, action and outcome.
5. **External evidence:** Olostep query, source titles, domains and links when available.
6. **Human approval:** action, risk, explanation, approve and deny controls.
7. **Verification:** three probe results, timestamps and ticket IDs.
8. **Incident report:** hypothesis, evidence, action, approval and final outcome.

### Recommended judge-facing walkthrough

**Primary demo — poison-message recovery**

1. Show the dashboard and healthy baseline.
2. Inject `poison_message`.
3. Explain how checkout can appear successful while the ticket is missing.
4. Show the agent detecting the mismatch.
5. Show local evidence and the optional Olostep references.
6. Show the `dead_letter_head` plan and its medium-risk classification.
7. Approve the action.
8. Show the recovery action result.
9. Show three successful checkout verification probes.
10. Open the incident report and explain why recovery is confirmed.

**Secondary demo — deny a high-risk action**

1. Inject `corrupt_queue`.
2. Show the proposed `purge_queue` action and high-risk classification.
3. Deny approval.
4. Show that the purge is not executed and the incident is escalated.

The dashboard should be the primary presentation surface. Use terminal output only when it helps explain a technical detail.

## Olostep integration

Olostep is intended to provide external web data to the investigation workflow.

- Website: https://www.olostep.com/
- Documentation: https://docs.olostep.com/
- Search API: https://www.olostep.com/api-endpoints/searches
- Scrape API: https://www.olostep.com/api-endpoints/scrapes

Intended flow:

1. Gather local metrics, logs, queue information and checkout-probe evidence.
2. Build a sanitised technical query from observed symptoms.
3. Search relevant public documentation with Olostep.
4. Page scraping is optional and is not part of the current agent implementation.
5. Emit an `external_evidence` incident event with source metadata.
6. Display source links in the dashboard.
7. Use the results as supporting context for hypothesis and planning.

Olostep must not replace local monitoring or decide whether TicketHub has recovered.

The integration should be optional and resilient. If Olostep is disabled, unavailable or out of credits, SelfHeal must continue using local evidence. Limit calls per incident as specified in [`docs/CONTRACT.md`](docs/CONTRACT.md), and never send secrets or sensitive customer data to the provider.

## Testing

The evaluation suite should cover:

| Test | Expected behaviour |
|---|---|
| Healthy baseline | Agent identifies that recovery is not required |
| Poison message | Detects stall, obtains approval, repairs and verifies |
| Slow DB | Detects database symptoms, obtains approval, repairs and verifies |
| Corrupt queue | Requests high-risk approval; denial prevents purge |
| Medium-risk denial | No action executes; incident escalates |
| High-risk denial | Queue is not purged; incident escalates |
| LLM unavailable | Safe deterministic fallback remains available |
| Olostep unavailable | Local investigation and recovery continue |
| Verification failure | Incident is not marked resolved |
| Action API failure | Error is recorded and escalated |
| Repeated incident | New incident works after reset without stale state |

Record test commands, dates, commit SHAs, actual outputs and evidence in [`docs/stage results.md`](docs/stage%20results.md). Do not mark a test as passed merely because implementation code exists.

## Deployment

The intended production-style demo topology is a single Linux VM:

- Nginx serves the built React dashboard.
- Nginx proxies requests to TicketHub and the agent APIs.
- TicketHub, Redis and the worker communicate over a private Docker network.
- The agent communicates with TicketHub over the private network.
- The agent calls configured LLM and Olostep APIs over outbound HTTPS.
- SQLite and Redis use appropriate persistent volumes.

The detailed plan is in [`docs/Technical Specification & Development Plan.md`](docs/Technical%20Specification%20%26%20Development%20Plan.md).

The deployment templates include the agent/console containers, Nginx, HTTPS certificate mounts, Basic Auth, CORS configuration and health checks. Validate them on a running Linux Docker host before relying on them for a demo.

### Security requirements

- Do not expose Redis publicly.
- Protect administrative, chaos, incident and approval endpoints.
- Restrict CORS to the dashboard origin.
- Keep LLM and Olostep credentials server-side.
- Use HTTPS for remote access.
- Use synthetic demonstration data.
- Protect destructive recovery operations.
- Do not accept arbitrary scrape URLs from untrusted users.

A deployment guide is not proof of a live deployment. Record a public URL and successful end-to-end test only after verifying them.

## Team responsibilities

Proposed task ownership based on the team's available hardware:

| Member | Machine | Primary responsibility |
|---|---|---|
| Pari | RTX 3050, 16 GB RAM | Agent reasoning, Olostep/LLM runtime validation |
| Priyanshu | Intel i5-10310U, 16 GB RAM | TicketHub backend, Redis/worker, Docker and service reliability |
| Yash | Intel i5-1135G7, 8 GB RAM | React dashboard, incident timeline and frontend integration |
| Adarsh | Intel i3-2328M, 8 GB RAM | Integration coordination, evaluation, documentation and demo preparation |

The final application should not depend on local GPU inference. Hosted LLM APIs and deterministic fallback allow it to run on ordinary hardware.

## Documentation

| Document | Purpose |
|---|---|
| [`docs/roadmap.md`](docs/roadmap.md) | Milestones, priorities and development sequence |
| [`docs/Technical Specification & Development Plan.md`](docs/Technical%20Specification%20%26%20Development%20Plan.md) | Architecture, APIs, implementation and deployment plan |
| [`docs/stage results.md`](docs/stage%20results.md) | Implementation status, test evidence, blockers and release checklist |
| [`docs/CONTRACT.md`](docs/CONTRACT.md) | Service and agent API contract |

Keep these files updated as the implementation changes. Source code and the API contract remain authoritative for exact runtime behaviour.

## Safety and limitations

SelfHeal is a controlled demonstration system for a simulated service. It is not an autonomous remediation platform for arbitrary production infrastructure.

- The recovery action set is intentionally limited.
- Human approval is required for medium- and high-risk actions.
- LLM output must be validated and is never trusted as executable instruction.
- Olostep content is untrusted external evidence.
- The current implementation may keep incident and approval state in process memory; restarting the agent can affect active incidents.
- Mock mode is not evidence of a real recovery.
- A successful recovery action does not prove that the user journey has recovered.
- Production use requires stronger authentication, persistent incident state, access controls, monitoring and operational review.

---

## Contributors

- [adarshpatil-07](https://github.com/adarshpatil-07)
- [MithunX7](https://github.com/MithunX7)

---

## The core idea

**SelfHeal does not just ask whether a service is alive. It asks whether the user can complete the operation.**

It investigates the failure, uses evidence to select a safe corrective action, keeps humans in control of risky operations, and verifies recovery before declaring success.

**Build. Deploy. Prove.**
