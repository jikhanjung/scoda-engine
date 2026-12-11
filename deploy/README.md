# SCODA Web Viewer — Docker Deployment

Read-only production deployment for `.scoda` data packages.
All packages from the SCODA Hub are automatically downloaded at Docker build time — no manual file preparation needed.

## Quick Start

```bash
# 1. Copy environment template
cp .env.example .env

# 2. (Optional) Set default package to serve (baked into image)
#    If not set, the first package found is used.
# echo "DEFAULT_PACKAGE=trilobase" >> .env

# 3. Build and start (Hub packages are fetched during build)
docker compose up --build -d

# 4. (Optional) Override at runtime without rebuilding
# SCODA_PACKAGE=other-pkg docker compose up -d

# 5. Verify
curl http://127.0.0.1:8081/healthz
```

The viewer will be available at `http://127.0.0.1:8081` (or the address set in `SCODA_PUBLIC_PORT`). It listens on localhost only by default; put a reverse proxy in front, or set `SCODA_PUBLIC_PORT=8081` to listen on all interfaces.

## Configuration

### Build-time

| Variable | Default | Description |
|----------|---------|-------------|
| `DEFAULT_PACKAGE` | _(auto)_ | Default package to serve (baked into image). If empty, first package is used |
| `hub_ca` (build secret) | _(none)_ | CA bundle (PEM) for the build-time package fetch, for a TLS-inspecting proxy. See [Behind a TLS-inspecting proxy](#behind-a-tls-inspecting-proxy) |
| `SCODA_HUB_SSL_VERIFY` (build arg) | `1` | `0` turns TLS verification off for the build-time fetch only. Prefer the `hub_ca` secret |

### Runtime (override without rebuild)

| Variable | Default | Description |
|----------|---------|-------------|
| `SCODA_PACKAGE` | _from build_ | Override active package at runtime |
| `SCODA_PUBLIC_PORT` | `127.0.0.1:8081` | Host address and port (`[ip:]port`). Default is localhost only |
| `SCODA_WORKERS` | `2` | Gunicorn worker count |
| `SCODA_LOG_LEVEL` | `info` | Log level (debug, info, warning, error) |
| `SCODA_ENABLE_MCP` | `0` | `1` serves MCP at `/mcp` (Streamable HTTP, stateless; works with several workers) |
| `SCODA_OVERLAY_READONLY` | `1` | Overlay DBs (annotations, preferences) are shared by every visitor; `1` refuses writes (web API 403, MCP annotation write tools hidden). `0` allows them |
| `SCODA_HUB_SSL_CERT` | _(none)_ | CA bundle (PEM) path inside the container for the Hub sync |

Packages and overlay DBs live in the named volume `scoda-data` (`/data`), so they
survive `docker compose up -d` with a new image. A new volume is seeded from the
image's `/data`; after that the Hub sync keeps it current.

### Behind a TLS-inspecting proxy

If the network re-signs TLS (institutional inspection proxy), give the build and the
server a CA bundle that trusts the proxy *and* the public roots (some hosts may not
be intercepted) — e.g. the host's system bundle. Put this in
`deploy/docker-compose.override.yml` (gitignored; compose loads it automatically):

```yaml
services:
  app:
    build:
      secrets: [hub_ca]
    environment:
      - SCODA_HUB_SSL_CERT=/etc/scoda/hub-ca.pem
    volumes:
      - /etc/ssl/certs/ca-certificates.crt:/etc/scoda/hub-ca.pem:ro
secrets:
  hub_ca:
    file: /etc/ssl/certs/ca-certificates.crt
```

## Architecture

```
Internet → :80 → [ single container: scoda-server ]
                   ├── nginx (port 80)
                   │     static files, gzip, reverse proxy
                   └── gunicorn (127.0.0.1:8000)
                         uvicorn workers, SCODA_MODE=viewer
                         All Hub packages baked into /data/
```

- **Single container**: nginx and gunicorn run together — nginx as daemon, gunicorn as PID 1
- **Build time**: `fetch_packages.py` downloads all latest `.scoda` packages from the Hub (with SHA-256 verification)
- **nginx**: Serves `/static/` directly (7-day cache), proxies API requests to gunicorn on localhost
- **gunicorn**: uvicorn workers, scans `/data/` for `.scoda` packages, serves one selected via `SCODA_PACKAGE`

## Docker Hub

Published image: `honestjung/scoda-server`

```bash
# Pull and run (default port 80)
docker run -d -p 80:80 --name scoda-server honestjung/scoda-server

# Custom port (e.g. 8080)
docker run -d -p 8080:80 --name scoda-server honestjung/scoda-server
# → http://<host>:8080
```

### Pushing a new version

```bash
docker tag scoda-server honestjung/scoda-server:<version>
docker tag scoda-server honestjung/scoda-server:latest
docker push honestjung/scoda-server:<version>
docker push honestjung/scoda-server:latest
```

## Health Check

```bash
curl http://127.0.0.1:8081/healthz
# → {"status":"ok","engine_version":"0.1.4","mode":"viewer"}
```

## HTTPS Setup

1. Place your SSL certificate and key files accessible to the container
2. Edit `nginx/nginx.conf` — uncomment the HTTPS section at the bottom
3. Update `docker-compose.yml` to expose port 443 and mount the certificate files
4. Restart: `docker compose up -d`

## Stopping

```bash
docker compose down
```
