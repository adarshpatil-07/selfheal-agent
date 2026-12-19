# SelfHeal Console

The operator console is a Vite + React single-page app for the SelfHeal service and agent. It follows the API contract in [`../docs/CONTRACT.md`](../docs/CONTRACT.md) and uses plain CSS without a component framework.

## Run locally

```sh
cd console
npm install
copy .env.example .env
npm run dev
```

Set these Vite environment variables in `console/.env` before starting the dev server:

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_SERVICE_URL` | `http://localhost:8000` | TicketHub service API |
| `VITE_AGENT_URL` | `http://localhost:9000` | SelfHeal agent API |
| `VITE_MOCK` | `0` | Set to `1` for the scripted, backend-free demo |

The service and agent APIs must allow browser requests from the console origin. Vite reads environment variables at startup, so restart the dev server after changing them.

## Features

- Starts an incident by injecting the selected service chaos scenario and then asking the agent to investigate.
- Resets the service chaos scenario with `POST /admin/chaos/reset`.
- Polls service metrics every two seconds.
- Loads the incident snapshot, listens to its SSE stream, and relies on `EventSource` automatic reconnection after disconnects.
- Displays pending approvals and submits approve/deny decisions to the agent.
- Renders the final report's common Markdown headings, lists, emphasis, inline code, and fenced code blocks.
- In mock mode, plays a scripted investigation through an approval request. Approve to see the simulated verification and final report, or deny to see escalation.

Build the static production bundle with `npm run build`.
