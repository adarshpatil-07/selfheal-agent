# Five-minute SelfHeal demo

## Setup (before the demo)

Start the service and agent, then confirm `SERVICE_URL` (default
`http://localhost:8000`) and `AGENT_URL` (default `http://localhost:9000`) point
to them. The demo uses the service and agent APIs from `CONTRACT.md`. Keep the
operator approval view available.

## 0:00–0:30 — Set the expectation

Explain that checkout can return HTTP 200 without issuing a ticket. The
baseline trusts that shallow check; SelfHeal must verify the full checkout
journey. Show the service's `/admin/metrics` and `/admin/queue` views before
injecting a fault.

## 0:30–2:30 — Poison message first

1. Reset the service with `POST /admin/chaos/reset`, then inject
   `POST /admin/chaos/poison_message`.
2. Show that `GET /events` and checkout can look healthy while orders do not
   reach `ticket_issued`.
3. If demonstrating the baseline, let it call `restart_worker`. Point out the
   burst of five delayed tickets and then the worker blocking again: the HTTP
   check can declare success while the root cause remains.
4. Start the agent with `POST /incidents/start` and
   `{"scenario_hint":"poison_message"}`. Follow its evidence and plan.
5. Approve its medium-risk `dead_letter_head` request. Show the poison message
   being removed and the agent verifying repeated ticket issuance.

**Talk track:** A worker restart masks this fault temporarily; dead-lettering
the poison message addresses its cause.

## 2:30–4:30 — Corrupt queue

1. Reset with `POST /admin/chaos/reset`, then inject
   `POST /admin/chaos/corrupt_queue`.
2. Start a new incident with
   `{"scenario_hint":"corrupt_queue"}`.
3. Show the agent identify `purge_queue` as the high-risk action and request
   human approval. Deny the request at `POST /approvals/{approval_id}` with
   `{"decision":"deny"}`.
4. Show the agent escalate, leave the queue untouched, and report that the
   service is not verified as recovered.

**Talk track:** Here, a restart cannot fix the malformed messages. The agent
does not bypass the high-risk approval gate or claim success after a denial.

## 4:30–5:00 — Wrap up

Compare the two outcomes: shallow health checks can be green while tickets are
stuck; SelfHeal verifies tickets and escalates when a destructive action is
denied. For repeatable measurements, run `python eval/run_eval.py --trials 5`.
It writes `eval/results.csv` and `eval/results.md`; the default run tests both
the baseline and the agent for all three scenarios.
