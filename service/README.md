# TicketHub service

TicketHub is the simulated ticketing service used by SelfHeal. It provides the
public checkout and order APIs, Redis-backed ticket jobs and admin controls,
and SQLite order storage shared by the API and worker containers.

## Run

From this directory:

```sh
docker compose up --build
```

The API listens on `http://localhost:8000`. Check `GET /health` for readiness.
The worker uses Compose's `restart: always` policy, including when
`POST /admin/actions/restart_worker` asks it to exit.

## Smoke test

With the Compose stack running in another terminal:

```sh
python smoke_test.py
```

The test injects a poison message, verifies a checkout remains confirmed while
ticket processing is stalled, dead-letters the blocked message, and verifies
that the ticket is issued afterward.

## Admin controls

- `GET /admin/metrics`, `GET /admin/logs?source=api|worker&tail=100`,
  `GET /admin/queue`
- `POST /admin/actions/restart_worker`
- `POST /admin/actions/clear_db_lock`
- `POST /admin/actions/dead_letter_head`
- `POST /admin/actions/scale_worker?n=2`
- `POST /admin/actions/purge_queue`
- `POST /admin/chaos/poison_message`
- `POST /admin/chaos/slow_db`
- `POST /admin/chaos/corrupt_queue`
- `POST /admin/chaos/reset`
