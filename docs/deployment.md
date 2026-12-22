# Configuration & Deployment

[Back to README](../README.md)

## Configuration

All settings are configured via environment variables (`apps/server/src/config.ts`). Sign-ups are closed by default (`ALLOW_SIGNUPS=false`); passwords use PBKDF2-SHA256 (600,000 iterations), sessions use 30-day `HttpOnly` cookies, and 5 failed attempts lock sign-in for 1 minute.

### Server settings

| Variable | Default | Description |
|---|---|---|
| `PORT` / `HOST` | `8787` / `localhost` | Listen port and bind address (`0.0.0.0` in Docker) |
| `DATA_DIR` | `apps/server/data` | SQLite database directory (`oilrig.db`), `/data` in Docker, or `:memory:` |
| `STATIC_DIR` | `apps/client/dist/client` | Built client directory served by Node |
| `PUBLIC_ORIGIN` | *(unset)* | Public URL (e.g. `https://rig.example.com`). **Required behind a TLS proxy.** |
| `ALLOW_SIGNUPS` | `false` | Set to `true` to open `/signup` |

### World settings

| Variable | Default | Description |
|---|---|---|
| `DAY_LENGTH_MINUTES` | `120` | Real minutes per in-game day |
| `REAL_TIME` | `false` | Sync clock to real time off Rio de Janeiro |
| `TIME_OFFSET_HOURS` | `0` | Offset applied to the in-game clock |
| `WEATHER_SEED` | `1337` | Seed for the deterministic weather forecast |
| `DRONE_STAY_MINUTES` | `12` | Minutes the unpiloted Manta stays parked before departing |
| `DRONE_AWAY_MINUTES` | `3` | Minutes the Manta stays away per autonomous trip |
| `DRONE_START_AWAY` | `false` | Start the world with the Manta away from the pad |
| `DRONE_FIRST_ARRIVAL_MINUTES` | `1` | Delay before first arrival when `DRONE_START_AWAY=true` |
| `AGENTS_PER_KEY` / `MAX_AGENTS` | `3` / `24` | Max concurrent AI avatars per API key and globally |
| `AGENT_IDLE_MINUTES` | `30` | Idle timeout before inactive agents leave and empty SSE streams close |

## Docker

The included [Dockerfile](../Dockerfile) builds the Vite client and runs the Node 24 server as user `node` on port `8787` with a built-in `/healthz` healthcheck and `/data` volume.

```bash
docker build -t oilrig .
docker run -d --name oilrig --restart unless-stopped \
  -p 127.0.0.1:8787:8787 \
  -v oilrig-data:/data \
  -e PUBLIC_ORIGIN=https://rig.example.com \
  oilrig
```

### Creating initial accounts

Sign-ups are closed by default (`ALLOW_SIGNUPS=false`), so a fresh `oilrig-data` volume starts with no accounts and `/signup` will return *"Sign-ups are closed."* To create accounts:

1. Start the container with `-e ALLOW_SIGNUPS=true` added to the `docker run` command above.
2. Create your account(s) at `https://rig.example.com/signup`.
3. Recreate the container without `ALLOW_SIGNUPS=true` (keeping `-v oilrig-data:/data` so the database persists) to close `/signup` again:
   ```bash
   docker rm -f oilrig
   docker run -d --name oilrig --restart unless-stopped \
     -p 127.0.0.1:8787:8787 \
     -v oilrig-data:/data \
     -e PUBLIC_ORIGIN=https://rig.example.com \
     oilrig
   ```

> [!IMPORTANT]
> WebGPU requires HTTPS. Terminate TLS in a reverse proxy (Caddy, Traefik, Nginx, or Coolify), set `PUBLIC_ORIGIN` to the public `https://` origin, forward WebSocket upgrades on `/ws`, and disable response buffering on `/api/v1/events` and `/mcp`.

## Coolify & CI deployment

When deploying on **Coolify** using the **Dockerfile** build pack:

| Setting | Value |
|---|---|
| Ports Exposes | `8787` |
| Domain | `https://rig.example.com` |
| Environment | `PUBLIC_ORIGIN=https://rig.example.com` (and temporarily `ALLOW_SIGNUPS=true` to create accounts) |
| Persistent Storage | Volume mounted at `/data` (not a root-owned host bind mount) |
| Dashboard Healthcheck | Disabled (the image's built-in `HEALTHCHECK` handles it) |

Every push to `main` that passes CI is deployed: the `deploy` job in [check.yml](../.github/workflows/check.yml) pins the Coolify app to the commit that passed, deploys it, waits for the deployment, and then points the app back at `HEAD`, so Coolify's own Deploy button still ships the latest `main`. It uses a token (write and deploy permissions) kept in the `COOLIFY_TOKEN` repository secret.

## Post-deploy verification & logs

Run the end-to-end smoke check against a live deployment:

```bash
SMOKE_URL=https://rig.example.com SMOKE_USER=you SMOKE_PASSWORD=... pnpm smoke
```

Browsers without WebGPU report their failure cause once to `POST /refused` (logged without IPs or accounts):

```bash
docker logs oilrig 2>&1 | grep -F '[refused]'
```
