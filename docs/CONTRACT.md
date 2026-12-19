# SelfHeal API Contract v1 (follow exactly)
Ports: service 8000, agent 9000, console 5173. Env: SERVICE_URL, AGENT_URL. CORS open on both APIs.

## Service (TicketHub)
Public:
- GET /events -> [{id,name,seats_left}]
- POST /checkout {event_id,seat,email} -> 200 {order_id,status:"confirmed"} (200 even if the ticket is never issued)
- GET /orders/{order_id} -> {order_id,status:"confirmed"|"ticket_issued",ticket_id|null}
Admin (JSON):
- GET /admin/metrics -> {requests_total,http_2xx,http_5xx,orders_total,tickets_issued_total,queue_depth,oldest_msg_age_s,dead_letter_depth,worker_alive,worker_heartbeat_age_s}
- GET /admin/logs?source=api|worker&tail=100 -> {lines:[str]}
- GET /admin/queue -> {depth,oldest_age_s,head:{id,attempts,last_error}|null,dead_letter_depth}
- POST /admin/actions/{name} -> {action,ok,detail}
  restart_worker (low), clear_db_lock (medium), dead_letter_head (medium), scale_worker?n= (medium), purge_queue (high)
- POST /admin/chaos/{scenario} -> {scenario,injected:true}; scenarios: poison_message | slow_db | corrupt_queue | reset
Scenarios:
- poison_message: worker blocks on one bad message; checkout still returns 200; restart releases a burst of 5 delayed tickets then blocks again; real fix = dead_letter_head.
- slow_db: ticket inserts time out; fix = clear_db_lock.
- corrupt_queue: many malformed messages; only purge_queue fully fixes it, so a human must approve; otherwise the agent escalates.

## Agent
- POST /incidents/start {scenario_hint?} -> {incident_id}
- GET /incidents/{id} -> {incident_id,status:"investigating"|"awaiting_approval"|"verifying"|"resolved"|"escalated",events:[Event],report|null}
- GET /incidents/{id}/stream -> SSE, each data = Event JSON
- GET /approvals/pending -> [{approval_id,incident_id,action,risk,reason}]
- POST /approvals/{approval_id} {decision:"approve"|"deny"}
Event: {incident_id,ts,type,title,detail,risk?:"low"|"medium"|"high",data?:{}}
types: detected, observation, hypothesis, plan, approval_requested, approval_resolved, action, verification, escalation, resolved, report
Policy: low auto-runs; medium and high need human approval.
Verification: full checkout probe passes 3 times over ~20s.

## Olostep (agent only)
Env: OLOSTEP_API_KEY, OLOSTEP_ENABLED=1
New event type: external_evidence
data: {query, provider:"olostep", cached:bool, summary, sources:[{title,url,snippet}]}
Emitted after "observation" and before "hypothesis". Max 3 Olostep calls per incident.