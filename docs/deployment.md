---
title: Deployment
---

How to host the canvas site on a Linux VPS with a fully automated, stateless
setup. State lives in two git repos; the VPS only hosts Docker + a GitHub
Actions runner. Losing the VPS means re-running one bootstrap command on a
fresh box — no manual recovery of cached data, no DB to restore.

## The shape of the deploy

```
┌──────────────────────────┐        ┌──────────────────────────┐
│  this repo (the site)    │        │  your vault (content)    │
│  github.com/you/quartz-… │        │  github.com/you/vault    │
└──────────┬───────────────┘        └──────────┬───────────────┘
           │ push                              │ push
           │                                   │ → repository_dispatch
           ▼                                   ▼
┌────────────────────────────────────────────────────────────────┐
│  GitHub Actions  (self-hosted runner on your VPS)              │
│  .github/workflows/deploy.yml → runs deploy/scripts/deploy.sh  │
└────────────────────────┬───────────────────────────────────────┘
                         ▼
┌────────────────────────────────────────────────────────────────┐
│  VPS                                                           │
│  /opt/quartz-canvas/site     ← clone of site repo              │
│  /opt/quartz-canvas/content  ← clone of vault                  │
│  docker image quartz-canvas  ← Caddy + built static site       │
│  Caddy on :80 / :443         ← auto-HTTPS via Let's Encrypt    │
└────────────────────────────────────────────────────────────────┘
```

Everything in the VPS column is reproducible from the two git repos plus
a single bootstrap command. The only state Caddy keeps on disk is the ACME
account / cert cache (volume `caddy_data`). If it's lost, Caddy re-issues on
next start. Mind the Let's Encrypt rate limit (~50 certs/registered
domain/week) if you rebuild the VPS frequently — for that case use the
ACME staging environment while testing.

## What you need

- A Linux VPS (Debian/Ubuntu recommended). Root SSH access. Ports 80/443
  open to the world.
- A domain pointing at the VPS (A/AAAA records). Optional but needed for
  HTTPS.
- A GitHub account with two repos:
  - The **site repo** (this fork).
  - The **content repo** (your vault — markdown + `.tldr` + `.assets/`).

## Step 1 — first-time bootstrap

On the VPS:

```bash
# Get a runner registration token at
# https://github.com/<owner>/<site-repo>/settings/actions/runners/new
# (copy the value after `--token` from the snippet GitHub shows).
TOKEN=...

curl -fsSL https://raw.githubusercontent.com/<owner>/<site-repo>/<branch>/deploy/scripts/bootstrap.sh \
  | sudo bash -s -- \
    --site-repo https://github.com/<owner>/<site-repo> \
    --branch v4 \
    --runner-token "$TOKEN"
```

What this does (`deploy/scripts/bootstrap.sh`):

1. Installs Docker + the compose plugin.
2. Clones the site repo into `/opt/quartz-canvas/site`.
3. Creates a `deploy/.env` from the template.
4. Downloads the official GitHub Actions runner into
   `/opt/quartz-canvas/runner`, registers it as `<hostname>-quartz` with
   labels `self-hosted,Linux,quartz`, installs it as a systemd service
   running as root (single-tenant VPS; runner needs docker anyway).
5. Symlinks `/usr/local/bin/qdeploy` → the management menu.

Then edit `/opt/quartz-canvas/site/deploy/.env`:

```ini
DOMAIN=notes.example.com
ACME_EMAIL=you@example.com
CONTENT_REPO=https://github.com/<owner>/<vault-repo>.git
CONTENT_BRANCH=main
```

Run the first deploy:

```bash
qdeploy deploy
```

That clones the content repo, builds the Docker image, starts Caddy. Visit
your domain — the site should be up with HTTPS.

## Step 2 — automatic redeploys

The site is now built by a self-hosted runner triggered on:

- A push to the site repo (this fork) — covered by the included
  `.github/workflows/deploy.yml`.
- A push to the content repo — needs a one-time hook in that repo.

### Trigger redeploy on content push

Add this to your **content** repo at `.github/workflows/notify-site.yml`:

```yaml
name: Notify site repo
on:
  push:
    branches: [main]
jobs:
  trigger:
    runs-on: ubuntu-latest
    steps:
      - name: Fire repository_dispatch
        env:
          GH_TOKEN: ${{ secrets.SITE_DEPLOY_TOKEN }}
        run: |
          curl -fsSL -X POST \
            -H "Authorization: Bearer $GH_TOKEN" \
            -H "Accept: application/vnd.github+json" \
            "https://api.github.com/repos/<OWNER>/<SITE-REPO>/dispatches" \
            -d '{"event_type": "content-updated"}'
```

`SITE_DEPLOY_TOKEN` is a fine-grained GitHub PAT scoped to the **site
repo** with **Contents: read** and **Metadata: read** plus the
**repository_dispatch** permission. Store it as a repository secret in
the content repo.

Now any push to either repo lands on the runner within seconds. The runner
calls `deploy/scripts/deploy.sh` on the VPS; no SSH from CI involved.

## Step 3 — managing the running deploy

`qdeploy` opens an interactive menu (status, deploy, logs, restart, update,
edit .env, uninstall). It also accepts subcommands:

```bash
qdeploy status         # containers + runner + last deploy
qdeploy deploy         # full pipeline (what the runner runs)
qdeploy logs -f        # tail Caddy logs
qdeploy restart        # restart Caddy without rebuilding
qdeploy update         # pull this repo, self-update the script
qdeploy uninstall      # stop containers, remove runner service
```

## What the deploy script actually does

`deploy/scripts/deploy.sh`, in order:

1. **Site repo** — `git fetch && pull --ff-only`. Skipped if detached.
2. **Content repo** — clone (depth 1) or fetch + hard reset to remote tip
   of `$CONTENT_BRANCH`.
3. **Stage** — `rsync` content into `site/content/` (excludes `.git`,
   `.github`, `.obsidian`).
4. **Build** — `docker build` with the `deploy/Dockerfile`. Tagged with a
   timestamp and `latest`.
5. **Restart** — `docker compose up -d --remove-orphans` using
   `deploy/docker-compose.yml`.
6. **Health check** — polls `http://localhost/` for 30s. On failure dumps
   the last 50 log lines and exits non-zero.
7. **Cleanup** — `docker image prune -f` to reclaim dangling images.

Each step prints a coloured status block. Failures abort the pipeline with
a useful error and the runner job goes red.

## Migrating to a new VPS

1. Spin up the new VPS, point DNS at it.
2. Get a fresh runner token from GitHub.
3. Run the same one-liner from Step 1.
4. Copy your `deploy/.env` over (or re-edit by hand — it's 4 lines).
5. `qdeploy deploy`.
6. Once the new VPS is serving, in the old VPS run `qdeploy uninstall` and
   power it off. The old runner will auto-deregister after ~14 days, or
   remove it manually in GitHub's runner UI.

No databases, no rsyncs of cached assets, no manual cert dance. The two
repos are the entire state.

## Layout reference

```
/opt/quartz-canvas/
├── site/                # this repo
│   ├── deploy/
│   │   ├── Dockerfile
│   │   ├── docker-compose.yml
│   │   ├── Caddyfile
│   │   ├── .env             # local, git-ignored
│   │   └── scripts/         # deploy.sh, manage.sh, bootstrap.sh, lib.sh
│   └── content/             # populated by deploy.sh, never committed
├── content/                 # clone of vault repo (source of truth)
└── runner/                  # GitHub Actions runner binary + config

/usr/local/bin/qdeploy       # → site/deploy/scripts/manage.sh
```

Everything under `/opt/quartz-canvas/` is owned by root — no separate
runner user, no permission gymnastics. The systemd service for the runner
also runs as root.

## Troubleshooting

- **Caddy can't get a cert.** Confirm DNS resolves to the VPS and ports
  80/443 are open. `qdeploy logs` shows ACME errors.
- **Runner never picks up the job.** `systemctl status 'actions.runner.*'`
  on the VPS. If the service isn't there, re-run bootstrap with a fresh
  `--runner-token`.
- **`docker: permission denied`.** The runner runs as root after the new
  bootstrap, so this shouldn't happen. If you migrated from an older
  bootstrap that used the `quartz-runner` user, run
  `sudo chown -R root:root /opt/quartz-canvas` and re-run bootstrap.
- **`git fatal: detected dubious ownership`.** Same root cause as above —
  the older bootstrap left files owned by `quartz-runner`. Fix with the
  chown command, then `git -C /opt/quartz-canvas/site pull`.
- **Stuck on a bad deploy.** `qdeploy logs` to see what Caddy says. The
  previous image is still tagged with its timestamp:
  `docker images quartz-canvas` then
  `docker tag quartz-canvas:<old> quartz-canvas:latest && qdeploy restart`.
- **Want to test without HTTPS first.** Set `DOMAIN=:80` in `.env`,
  redeploy. Visit `http://<vps-ip>/`.
