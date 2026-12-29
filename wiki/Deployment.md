# Deployment Guide

Best practices for deploying Pingora Proxy Manager in a production environment.

## Table of Contents
- [Docker Deployment](#docker-deployment)
- [Persistence](#persistence)
- [Security](#security)
- [Performance Tuning](#performance-tuning)

## Docker Deployment
Using Docker is the recommended way to deploy.

### Sample `docker-compose.yml`
```yaml
services:
  pingora-proxy:
    build: .
    container_name: pingora-proxy
    restart: always
    network_mode: host # Recommended for L4 streams and performance
    volumes:
      - ./data:/app/data
      - ./letsencrypt:/etc/letsencrypt
      - ./logs:/app/logs
    environment:
      - JWT_SECRET=${JWT_SECRET:?Set JWT_SECRET}
      - PPM_INITIAL_ADMIN_PASSWORD=${PPM_INITIAL_ADMIN_PASSWORD:-}
      - RUST_LOG=warn # Reduce log noise in production
```

## Authentication

Provide a unique random `JWT_SECRET` of at least 32 bytes at runtime. Generate one
with `openssl rand -hex 32` and store it in a secret manager or a private `.env`
file in the repository root. Keep the same value across restarts. A missing, short
or legacy example key stops startup. Rotating the key requires everyone to sign in again.

On a new database, set `PPM_INITIAL_ADMIN_PASSWORD` to a separate password from a
password manager. All new dashboard passwords require at least 12 characters
excluding surrounding whitespace and at most 72 UTF-8 bytes. After the first successful
login, remove this variable and recreate the container. Never commit runtime secrets.

Before upgrading, back up SQLite. If the original admin still uses the legacy default
password, change it before upgrading or provide `PPM_INITIAL_ADMIN_PASSWORD` to
replace it at startup. Otherwise startup stops. A customized password is never
overwritten and deleting the bootstrap account does not cause it to be recreated.
The migration adds a per-user session version. Old tokens require a new login.

## Persistence
It is crucial to mount the `/app/data` volume. This directory contains:
- `data.db`: The SQLite database with all your configurations.
- `certs/`: All generated SSL certificates and private keys.

Without this volume, all your settings and certificates will be lost when the container is deleted.

For Let's Encrypt, you should also persist `/etc/letsencrypt`. Certbot stores ACME account metadata, renewal configuration, archive material, and the `live/` symlinks there. Without it, container restarts can break renewals even if `/app/data` is preserved.

## Security
1. **JWT Secret**: Always change the `JWT_SECRET` environment variable to a unique, random string.
2. **Dashboard Port**: By default, the dashboard is on port 81. Consider restricting access to this port via a firewall or a VPN.
3. **Running as Non-Root**: The Docker image is designed to run with necessary capabilities to bind to ports 80/443 without being full root where possible, but `network_mode: host` usually requires higher privileges.
4. **Trusted Proxy Headers**: If PPM is behind another reverse proxy/load balancer, set `PPM_TRUSTED_PROXY_IPS` (or `TRUSTED_PROXY_IPS`) to the IP addresses of the immediate upstream proxy hop. By default, only loopback (`127.0.0.1`, `::1`) is trusted for forwarded headers.
5. **HTTP-01 Validation**: Let's Encrypt must be able to reach PPM on external port 80. PPM intercepts `/.well-known/acme-challenge/*` before normal host routing and HTTPS redirect handling.

### Trusted Proxy Example

```yaml
environment:
  - PPM_TRUSTED_PROXY_IPS=127.0.0.1,10.0.0.10
```

Without this setting in proxied deployments, `X-Forwarded-For` and `X-Forwarded-Proto` may be ignored, which can change ACL and SSL-force behavior.

## Performance Tuning
Pingora is highly efficient, but you can optimize it further:
- **File Descriptors**: Ensure your host system has a high enough limit for open files (`ulimit -n`).
- **CPU Pinning**: For extreme performance, consider pinning the process to specific CPU cores.
- **Log Rotation**: Logs can grow quickly. Ensure you have a log rotation mechanism in place (the app logs to `logs/access.log`).

## Troubleshooting
If you encounter issues binding to port 443:
- Check if another service (like Nginx or Apache) is already using it.
- Ensure the user running the container has the `CAP_NET_BIND_SERVICE` capability.
