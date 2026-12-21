# SelfHeal — Agentic Self-Healing Infrastructure

**SelfHeal is an operator-supervised agentic system that detects service failures, investigates their causes, plans corrective actions, and verifies recovery.**

It addresses a reliability problem that traditional health checks often miss: **a service can be online and return successful responses while the user's actual operation is failing.**

SelfHeal demonstrates this through TicketHub, a simulated ticketing platform where checkout can succeed and an order can be created, but the background worker fails to issue the ticket. Instead of checking availability alone, SelfHeal investigates and verifies the complete checkout-to-ticket journey.

> **Implementation status:** The repository includes the TicketHub service, LangGraph agent, risk-based approval workflow, recovery operations, checkout verification, Olostep Search integration, and operator console. Unit tests and the production console build have been run. Live service scenarios and remote deployment have not been verified in this environment. See [stage results](docs/stage%20results.md) for test evidence and remaining blockers.

---

## Highlights

| | |
|---|---|
| **Beyond health checks** | Detects failures in actual user operations, even when the service appears healthy. |
| **Agentic investigation** | Collects metrics, logs, queue information and checkout evidence to investigate incidents. |
| **Controlled recovery** | Plans corrective actions using LLM-assisted reasoning and deterministic fallback. |
| **Human-in-the-loop safety** | Applies risk-based authorization, requiring approval for medium- and high-risk operations. |
| **Recovery verification** | Runs repeated checkout probes and verifies that tickets are actually issued. |
| **Incident visibility** | Provides an operator console with live incident events, evidence, approvals and outcomes. |
| **External research** | Integrates optional Olostep Search for supporting technical references. |

## How it works

SelfHeal follows an investigation-to-recovery workflow:

```mermaid
flowchart TD
    A["Service failure"] --> B["Detect"]
    B --> C["Investigate"]
    C --> D["Gather evidence"]
    D --> E["Hypothesise"]
    E --> F["Plan recovery"]
    F --> G{"Risk assessment"}
    G -->|"Low risk"| H["Automatic authorisation"]
    G -->|"Medium / High risk"| I["Human approval"]
    I -->|"Denied"| J["Escalate"]
    I -->|"Approved"| K["Execute recovery"]
    H --> K
    K --> L["Verify user journey"]
    L --> M{"Verification passed?"}
    M -->|"Yes"| N["Resolve incident"]
    M -->|"No"| O["Retry safely or escalate"]
```

| Stage | What happens |
|---|---|
| **1. Detect** | Identifies service degradation through metrics, worker status, queue state and checkout probes. |
| **2. Investigate** | Collects logs, service metrics, queue information and operation results. |
| **3. Gather evidence** | Optionally retrieves external technical references through Olostep Search. |
| **4. Hypothesise** | Uses LLM-assisted reasoning and deterministic fallback to identify possible causes. |
| **5. Plan** | Selects a supported recovery operation based on the investigation. |
| **6. Authorise** | Applies the risk policy and requests human approval when required. |
| **7. Execute** | Performs the authorised recovery operation through the TicketHub service. |
| **8. Verify** | Runs three successful checkout probes, approximately ten seconds apart, before resolving the incident. |

A successful recovery action is not considered proof of recovery. The actual user operation must work.

## See it in action: TicketHub

TicketHub simulates a ticketing platform with event browsing, seat selection, checkout, order creation and background ticket processing.

The central failure is a silent processing failure:

| System observation | Result |
|---|---|
| API response | `200 OK` |
| Order creation | Successful |
| Background processing | Stalled |
| Ticket issuance | Failed |
| User experience | Ticket not received |

SelfHeal investigates this mismatch rather than relying on the API response alone.

### Supported failure scenarios

| Scenario | Problem | Recovery operation |
|---|---|---|
| `poison_message` | A problematic queue message blocks worker processing. | `dead_letter_head` |
| `slow_db` | Database lock or timeout symptoms interrupt ticket insertion. | `clear_db_lock` |
| `corrupt_queue` | Malformed queue messages disrupt processing. | `purge_queue` |

A reset operation is available to restore the simulation to a clean state.

## Safety and human approval

Recovery operations are governed by an application-defined risk policy.

| Operation | Risk level | Authorization |
|---|---|---|
| `restart_worker` | Low | Automatic, subject to policy |
| `clear_db_lock` | Medium | Human approval |
| `dead_letter_head` | Medium | Human approval |
| `scale_worker` | Medium | Human approval |
| `purge_queue` | High | Human approval |

**Safety principles**

- The LLM can recommend recovery actions but cannot authorize them.
- Risk classification is determined by application policy, not model output.
- Only explicitly supported recovery operations can execute.
- Denied actions must never be executed.
- Recovery must be independently verified.
- Failed verification must never be reported as successful recovery.

## Architecture

```mermaid
flowchart TB
    U["Operator / Evaluator"] --> UI["React + Vite Console"]

    UI --> S["TicketHub FastAPI"]
    UI --> A["SelfHeal Agent API"]

    S --> R["Redis Queue"]
    R --> W["Background Worker"]
    W --> DB["SQLite"]

    A --> LG["LangGraph Workflow"]
    A -->|"Metrics, logs, probes"| S

    LG --> LLM["Gemini / OpenAI"]
    LG -.-> O["Olostep Search"]
    LG --> P["Risk Policy + Approval"]

    P -->|"Authorised actions"| S

    A --> E["Incident Events + Reports"]
    E --> UI
```

| Component | Responsibility |
|---|---|
| **TicketHub API** | Simulated ticketing service, checkout, health, metrics and administrative operations. |
| **Redis** | Asynchronous ticket-processing queue. |
| **Background Worker** | Processes jobs and issues tickets. |
| **SQLite** | Stores simulated order and ticket data. |
| **Agent API** | Manages incidents, events and approval requests. |
| **LangGraph** | Orchestrates investigation and recovery stages. |
| **LLM Provider** | Assists with evidence analysis, hypotheses and recovery planning. |
| **Olostep** | Optional external technical research. |
| **Operator Console** | Displays system health, incidents, evidence, approvals and verification results. |

## Tech stack

| Layer | Technology |
|---|---|
| Backend | Python, FastAPI |
| Agent orchestration | LangGraph |
| Queue | Redis |
| Database | SQLite |
| Background processing | Python |
| LLM integration | Gemini / OpenAI API |
| External research | Olostep Search |
| Frontend | React, Vite |
| Infrastructure | Docker Compose |
| Web server | Nginx |

## Quick start

### Prerequisites

- Git
- Docker Engine and Docker Compose
- Python compatible with project dependencies
- Node.js and npm
- Optional LLM API key
- Optional Olostep API key

### 1. Clone the repository

```bash
git clone https://github.com/adarshpatil-07/selfheal-agent.git
cd selfheal-agent
```

### 2. Configure environment variables

```bash
cp .env.example .env
```

Review the environment variables before starting the services. Never commit API keys or the `.env` file.

### 3. Start TicketHub

```bash
cd service
docker compose up --build -d
```

Check service status:

```bash
docker compose ps
```

View logs:

```bash
docker compose logs -f api worker
```

### 4. Start the agent

Open another terminal from the repository root:

```bash
cd agent
python -m venv .venv
```

Activate the environment.

**Windows PowerShell**

```powershell
.venv\Scripts\Activate.ps1
```

**Linux / macOS**

```bash
source .venv/bin/activate
```

Install dependencies and start the agent:

```bash
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 9000
```

### 5. Start the operator console

Open another terminal:

```bash
cd console
npm ci
```

Create the local environment file:

```bash
cp .env.example .env
```

Configure real-backend mode:

```env
VITE_SERVICE_URL=http://localhost:8000
VITE_AGENT_URL=http://localhost:9000
VITE_MOCK=0
```

Start the development server:

```bash
npm run dev -- --host 0.0.0.0
```

Open the local URL printed by Vite, commonly:

`http://localhost:5173`

For additional configuration details, refer to the component READMEs and `.env.example` files.

## Configuration

SelfHeal supports Gemini and OpenAI as LLM providers, with deterministic fallback when an LLM provider is unavailable.

Example root environment configuration:

```env
SERVICE_URL=http://localhost:8000
AGENT_URL=http://localhost:9000

LLM_PROVIDER=gemini
LLM_API_KEY=

OLOSTEP_ENABLED=0
OLOSTEP_API_KEY=

CORS_ORIGINS=http://localhost:5173,http://localhost:4173
```

Olostep Search is optional and disabled by default. When enabled, its credentials must remain on the agent server.

```env
OLOSTEP_ENABLED=1
OLOSTEP_API_KEY=your_olostep_api_key
```

Local service telemetry remains the source of truth. External research is supplementary and must not determine whether a service has recovered.

**Security:** Never expose API credentials through frontend `VITE_` environment variables.

## Testing

The evaluation suite is intended to cover the following behaviours:

| Scenario | Expected behaviour |
|---|---|
| Healthy baseline | No unnecessary recovery action. |
| Poison message | Detect, investigate, obtain approval, recover and verify. |
| Slow database | Identify database symptoms and attempt controlled recovery. |
| Corrupt queue | Require high-risk approval before purge. |
| Approval denied | Prevent the requested operation from executing. |
| LLM unavailable | Continue with deterministic fallback. |
| Olostep unavailable | Continue with local evidence. |
| Verification failure | Do not resolve the incident. |
| Recovery API failure | Record the failure and escalate. |

Test results and implementation evidence are maintained in [docs/stage results.md](docs/stage%20results.md).

## Repository structure

<details>
<summary>View repository structure</summary>

```text
selfheal-agent/
├── agent/
│   ├── main.py
│   ├── olostep_client.py
│   ├── test_agent.py
│   ├── policy.yaml
│   ├── Dockerfile
│   └── requirements.txt
│
├── service/
│   ├── app.py
│   ├── worker.py
│   ├── Dockerfile
│   └── docker-compose.yml
│
├── console/
│   ├── src/
│   ├── package.json
│   ├── .env.example
│   └── README.md
│
├── eval/
│
├── deploy/
│   ├── docker-compose.yml
│   ├── nginx.conf
│   └── README.md
│
├── docs/
│   ├── CONTRACT.md
│   ├── roadmap.md
│   ├── Technical Specification & Development Plan.md
│   └── stage results.md
│
├── .env.example
└── README.md
```

</details>

## Documentation

| Document | Description |
|---|---|
| [API Contract](docs/CONTRACT.md) | Service and agent API contract. |
| [Roadmap](docs/roadmap.md) | Development milestones and priorities. |
| [Technical Specification](docs/Technical%20Specification%20%26%20Development%20Plan.md) | Detailed architecture, implementation and deployment plan. |
| [Stage Results](docs/stage%20results.md) | Implementation status, test evidence and remaining blockers. |

## Limitations

SelfHeal is currently a controlled demonstration system built around a simulated service. It is not intended for unrestricted autonomous remediation of production infrastructure.

- Recovery operations are limited to explicitly supported actions.
- Medium- and high-risk actions require human approval.
- LLM output is treated as untrusted input.
- External research is supplementary to local telemetry.
- Incident and approval state may be held in process memory; restarting the agent can affect active incidents.
- Mock mode is not evidence of real recovery.
- Production use requires stronger authentication, persistent incident state, access controls and operational monitoring.

---

## Contributors

- [adarshpatil-07](https://github.com/adarshpatil-07)
- [MithunX7](https://github.com/MithunX7)
- [gpari4348-sudo](https://github.com/gpari4348-sudo)
- [rkyash34](https://github.com/rkyash34)
  
---

<p align="center">
  <b>SelfHeal — Don't just check whether the service is alive. Verify that it actually works.</b>
</p>
