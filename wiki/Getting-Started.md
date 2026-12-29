# Getting Started

Welcome to Pingora Proxy Manager! This guide will help you get your proxy up and running in minutes.

## Table of Contents
1. [Prerequisites](#prerequisites)
2. [Installation](#installation)
3. [First Login](#first-login)
4. [Creating Your First Proxy Host](#creating-your-first-proxy-host)

## Prerequisites
- [Docker](https://docs.docker.com/get-docker/) and [Docker Compose](https://docs.docker.com/compose/install/) installed.
- Ports 80 and 443 available for the proxy.
- Port 81 available for the management dashboard.

## Installation

### Using Docker Compose (Recommended)
From the repository root, configure [authentication](Deployment.md#authentication) and use the following Compose settings.

```yaml
services:
  pingora-proxy:
    build: .
    container_name: pingora-proxy
    restart: always
    ports:
      - "80:8080"   # HTTP Proxy
      - "443:443"   # HTTPS Proxy
      - "81:81"     # Dashboard/API
    volumes:
      - ./data:/app/data
      - ./letsencrypt:/etc/letsencrypt
      - ./logs:/app/logs
    environment:
      - JWT_SECRET=${JWT_SECRET:?Set JWT_SECRET}
      - PPM_INITIAL_ADMIN_PASSWORD=${PPM_INITIAL_ADMIN_PASSWORD:-}
      - RUST_LOG=info
```

Run the container:
```bash
docker compose up -d
```

If you plan to use Let's Encrypt, keep both volumes mounted. `/app/data` stores app state and copied certificates, while `/etc/letsencrypt` stores Certbot account data, renewal metadata, and the live certificate tree used during issuance and renewal.

## First Login
1. Open your browser and navigate to `http://your-server-ip:81`.
2. Sign in as `admin` with the password supplied in `PPM_INITIAL_ADMIN_PASSWORD`.
3. Remove the bootstrap password from the container environment and recreate the container. Keep `JWT_SECRET` stable across restarts.

## Creating Your First Proxy Host
1. Go to the **Proxy Hosts** tab.
2. Click **Add Proxy Host**.
3. Enter your domain (e.g., `app.example.com`).
4. Enter the **Forward Host** (e.g., `192.168.1.10`) and **Forward Port** (e.g., `3000`).
5. Click **Save**.
6. Your application should now be accessible via `http://app.example.com`.

---
Next: [[Configuration Guide]]
