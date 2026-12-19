# Protected single-VM deployment

This deployment serves the built dashboard and proxies service/agent APIs
through one Nginx endpoint. Redis, TicketHub and the agent have no published
host ports. Nginx requires HTTPS and HTTP Basic Authentication for the UI and
all API routes, including chaos, admin and approval operations.

## Requirements

- Linux VM with Docker Engine and the Docker Compose plugin.
- A DNS name pointing to the VM.
- TLS certificate and private key for that name.
- `htpasswd` to create the operator credential file.

Do not expose Redis, TicketHub, or the agent ports publicly. Nginx Basic Auth
protects the demo endpoints; use a VPN/access gateway and unique credentials
for a public evaluation. This is a demo deployment, not a substitute for
application-level identity, authorization roles, or audit retention.

## Configure

1. Copy the root `.env.example` to `.env`. Keep it out of Git and configure
   `LLM_PROVIDER`, `LLM_API_KEY`, and optionally `OLOSTEP_ENABLED=1` plus
   `OLOSTEP_API_KEY`. Keys remain server-side.
2. Set `CORS_ORIGINS=https://your-demo.example` and
   `VITE_ENVIRONMENT=DEMO` in `.env`.
3. Place the certificate chain at `deploy/certs/fullchain.pem` and its key at
   `deploy/certs/privkey.pem`. Restrict private-key file permissions.
4. Create `deploy/secrets/htpasswd` with a strong operator password. Example:

   ```sh
   mkdir -p deploy/secrets deploy/certs
   htpasswd -c deploy/secrets/htpasswd operator
   ```

5. Start from the repository root:

   ```sh
   docker compose --env-file .env -f deploy/docker-compose.yml up --build -d
   docker compose --env-file .env -f deploy/docker-compose.yml ps
   ```

6. Open `https://your-demo.example`, authenticate, and verify service and agent
   status in the dashboard. Run one scenario end to end before the presentation.

`docker-compose.yml` publishes only Nginx on ports 80 and 443. Port 80 redirects
to HTTPS; `/healthz` is an unauthenticated container health endpoint and does
not expose application data. Browser API paths are `/service/...` and
`/agent/...`.

## Operations

Reset the simulated service from the dashboard or call the protected
`POST /service/admin/chaos/reset` endpoint. Inspect logs with:

```sh
docker compose --env-file .env -f deploy/docker-compose.yml logs -f ticket-api ticket-worker agent console
```

Back up the `orders_data` and `redis_data` volumes before preserving demo state.
For a clean synthetic demo, reset through the service API; do not casually
delete persistent volumes. To stop the stack:

```sh
docker compose --env-file .env -f deploy/docker-compose.yml down
```

The agent keeps incident and approval state in process memory. Run exactly one
agent replica and do not restart it during an active incident. No deployment
is claimed until this configuration is provisioned and tested on the target VM.
