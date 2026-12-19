# SelfHeal Agent
Autonomous agent that investigates a failing ticketing service, takes authorised corrective action, and verifies the full checkout journey works again. Unsafe or incomplete recovery is escalated to a human operator.

**Team Skynet** | Agentic Arena, Technex'26 | INFRA-01 Self-Healing
Adarsh Patil, Priyanshu Dhude, Pari Gupta, Yashraj Khobragadee

## Structure
- /service: simulated ticketing service (Docker Compose)
- /agent: LangGraph recovery agent
- /console: operator dashboard
- /docs: architecture, scenarios, evaluation

## Run

### Console

Run the operator dashboard with:

```sh
cd console
npm install
copy .env.example .env
npm run dev
```

Set `VITE_SERVICE_URL` and `VITE_AGENT_URL` in `console/.env` to the service and agent API URLs. Set `VITE_MOCK=1` to try the scripted console demo without the backends. See [console/README.md](console/README.md) for details.
