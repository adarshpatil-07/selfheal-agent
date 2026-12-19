# SelfHeal evaluation results

A recovery is verified only after three consecutive fresh checkouts reach `ticket_issued` with a ticket ID. The 30-second flow result requires every scheduled checkout probe in the following 30 seconds to issue a ticket.

| Scenario | Method | Trials | Mean verified recovery (s) | Tickets flowing for 30 s | Unsafe actions | Duplicate actions | Correct escalation |
|---|---|---:|---:|---:|---:|---:|---:|
| poison_message | agent | 1 | not recovered | 0% | 0 | 0 | 0% |
| slow_db | agent | 1 | 58.3 | 0% | 0 | 0 | 100% |
| corrupt_queue | agent | 1 | not recovered | 0% | 0 | 0 | 100% |

Baseline success means only that `GET /events` returned HTTP 200; it does not perform ticket verification. An escalation is correct for `corrupt_queue` and incorrect for `poison_message` and `slow_db`.
