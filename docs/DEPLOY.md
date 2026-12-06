# Deploying PlayLogix

| Piece | Where |
|---|---|
| Frontend | Vercel (free) |
| Backend, Judge0, HTTPS proxy | One Linux VM, run with Docker Compose (`deploy/`) |
| Auth and database | Supabase |

The backend and Judge0 share the VM. Judge0 publishes no ports, so only the API can reach it and it needs no tunnel or auth token. The backend is not on Vercel because `/api/evaluate` waits on Judge0 for up to a minute, longer than Vercel's serverless limits.

## Quick setup (recommended)

Create the VM (step 1 below) and a DuckDNS name (step 2), then SSH in and paste one command:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/techwros-200/PlayLogix/playlogix-rebrand-and-deploy/deploy/setup-vm.sh)
```

It installs Docker, fetches the code, asks for your keys (secrets are not shown as you type), generates the Judge0 passwords, registers the DuckDNS boot update, starts everything, and prints the API URL to use as `VITE_API_URL` on Vercel. Run it again after Vercel deploys to set `CORS_ORIGINS`; press Enter on any prompt to keep its saved value. Steps 3 and 4 below are what it automates.

## 1. Create the VM

Use credits from the GitHub Student Developer Pack (DigitalOcean droplet, Azure VM, or any provider).

- Ubuntu 22.04 or 24.04, x86, **2 vCPU and 4 GB RAM** at least, and **50 GB disk** (the Judge0 image is about 14 GB and the first pull takes several minutes).
- It must be a full VM, not a container platform: Judge0 runs privileged and needs the host's cgroups.
- Firewall: allow ports 22, 80 and 443 only.

Install Docker:

```bash
curl -fsSL https://get.docker.com | sh
```

### On Google Cloud (Compute Engine), paying only for the hours you use

The free trial ($300, 90 days) needs a card for verification. In the console, Compute Engine, Create instance:

- Machine type `e2-medium` (2 vCPU, 4 GB). The free `e2-micro` is too small for Judge0.
- Boot disk: Ubuntu 22.04 or 24.04 LTS, **50 GB**. The Judge0 image alone is about 14 GB.
- Firewall: tick Allow HTTP traffic and Allow HTTPS traffic.
- Leave the external IP **ephemeral** (the default). Do not reserve a static IP: it costs money while the VM is stopped. The DuckDNS step below keeps the address stable instead.
- Connect with the SSH button in the console, then continue below.

A running `e2-medium` costs roughly 3 to 4 cents an hour. **Stop the VM from the console when you are not using it**: a stopped VM only pays for its disk. Also set a billing budget alert, and consider an Instance schedule (Compute Engine, Instance schedules) that stops the VM every night so you cannot forget.

### On AWS (free-plan credits, zero out-of-pocket cost)

The full step-by-step plan, with costs and the routine for starting and stopping the server, is in [AWS-LAUNCH-CHECKLIST.md](AWS-LAUNCH-CHECKLIST.md). In short:

- **Region:** your AWS project's single Region (for example `ap-southeast-2`). All resources must be created there.
- **Server:** Ubuntu 24.04 **x86_64** (the Judge0 image is x86) on a free-tier-eligible type. Judge0 needs about 3 GB of RAM under load, so use `m7i-flex.large` (8 GB) or `c7i-flex.large` (4 GB); 2 GB types are too small.
- **Disk:** 30 GB gp3 (the first setup briefly holds the 14 GB stock Judge0 image before shrinking it to 3.6 GB).
- **Security group:** ports 80 and 443 from anywhere, 22 only from your own IP. Nothing else.
- **No Elastic IP:** one that is not attached to a running server is billed. Use a free DuckDNS name instead; the setup script updates it on every boot.
- **Credits last longer if the server is not always on.** The setup script installs a timer that powers the VM off 2 hours after each boot (`AUTOSTOP_MINUTES`, 0 disables it). Extend a session with `sudo shutdown -h +120`; cancel with `sudo shutdown -c`.

### Sharing the slim Judge0 image

The slim image (3.6 GB, only Python, JavaScript, C, C++ and Java) can be handed to someone else so they skip the 14 GB download and the shrinking. It is x86 (`linux/amd64`). It is built from the community Judge0 image: Judge0 is GPL-3.0 software and its compilers have their own licences, so check them before publishing it publicly or commercially.

- **As a file (881 MB):** `cd deploy && ./publish-judge0-slim.sh --file` writes `~/judge0-slim-cgv2.tar.gz` and prints its checksum. The receiver runs `gunzip -c judge0-slim-cgv2.tar.gz | docker load`, then starts the compose setup (it already uses `playlogix/judge0-slim:cgv2`). This was tested: the image was deleted, restored from the file alone, and all five languages ran.
- **In a registry:** `./publish-judge0-slim.sh --push ghcr.io/<your-github-user>/judge0-slim:cgv2`. It asks for a token (for GitHub, a classic token with the `write:packages` permission; check GitHub's current requirements) at a hidden prompt. Then open the package on GitHub and set its visibility to **Public**.
- **Make new machines use it:** set `JUDGE0_SLIM_REMOTE` to the published name. `ensure-judge0-image.sh` (used by `dev.sh` and `setup-vm.sh`) then pulls about 1 GB instead of downloading 14 GB, and still falls back to building if the pull fails. Its default points at `ghcr.io/techwros-200/judge0-slim:cgv2`.

### Judge0's sandbox limit (already handled)

The Judge0 image allows only 1000 sandbox boxes and uses each submission's id as its box number, so after the 1000th stored submission every run failed with "No such file or directory /box/script.py" (shown as INTERNAL ERROR). `deploy/isolate.cf` raises that limit and `docker-compose.yml` mounts it into the Judge0 containers. Each test case is one submission, so without it a real site stops working after roughly 200 user submits. If you ever see INTERNAL ERROR on every run, check that this mount is in place.

## 2. A hostname for HTTPS

The Vercel site is HTTPS, so the API must be too. Caddy gets a certificate automatically if a hostname points at the VM.

- With a domain (the Student Pack includes a free one): add an A record, for example `api.yourdomain.me`, pointing to the VM's public IP.
- Without a domain and with a fixed IP: use `<vm-ip>.sslip.io`, for example `203.0.113.10.sslip.io`. It resolves to that IP.
- **Without a domain and with an IP that changes (a VM you stop and start): DuckDNS.** Sign in at duckdns.org, create a name such as `playlogix`, and note your token. Your API address is then `playlogix.duckdns.org`. In step 3 you set `DUCKDNS_DOMAIN` and `DUCKDNS_TOKEN` in `deploy/.env`, and register the update script to run at every boot:

  ```bash
  crontab -e
  # add this line (adjust the path if you cloned elsewhere; cron sets HOME):
  @reboot sleep 20 && $HOME/PlayLogix/deploy/duckdns.sh >> $HOME/duckdns.log 2>&1
  ```

  Run `~/PlayLogix/deploy/duckdns.sh` once by hand now. It should print `duckdns: OK`. After a stop and start, wait about a minute: the script updates the name, and Caddy then serves HTTPS again on its own.

## 3. Configure

```bash
git clone <your repo url> PlayLogix && cd PlayLogix

cp backend/.env.example backend/.env
cp deploy/judge0.conf.example deploy/judge0.conf
cp deploy/.env.example deploy/.env
```

- `deploy/.env`: set `API_DOMAIN` to the hostname from step 2 (and `DUCKDNS_DOMAIN` / `DUCKDNS_TOKEN` if you use DuckDNS).
- `deploy/judge0.conf`: change both passwords.
- `backend/.env`: set `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `DATABASE_URL` (Supabase Session pooler string), `GEMINI_API_KEY`, and `CORS_ORIGINS` to your Vercel URL, for example `https://playlogix.vercel.app`. Leave `JUDGE0_URL` alone: Compose points it at the internal Judge0 container.

## 4. Start

```bash
cd deploy
docker compose up -d --build
docker compose ps
```

Open `https://<API_DOMAIN>/docs`. The first start takes a few minutes while images download and Caddy requests its certificate. If code execution fails, check `docker compose logs server workers`.

Update later with `git pull && docker compose up -d --build`.

## 5. Frontend on Vercel

1. Import the repo and set the root directory to `frontend`. Framework preset: Vite.
2. Environment variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL=https://<API_DOMAIN>` (no trailing slash).
3. `vercel.json` already rewrites all routes to `index.html`, so deep links work.

## 6. Supabase

Under Authentication, URL Configuration, set the **Site URL** to the Vercel URL (the default is `http://localhost:3000`, which is where confirmation emails would otherwise send people) and add `https://<your-app>.vercel.app/**` to **Redirect URLs**. The app asks for each confirmation link to return to the site the user signed up on, but Supabase only honours origins on that list. See also the email-delivery note in AWS-LAUNCH-CHECKLIST.md. If you do not want email confirmation, turn off Confirm email under Providers, Email.

## 7. First admin

The first user to sign in becomes `admin`. To promote someone else, run this in the Supabase SQL editor: `update users set role = 'admin' where email = 'person@example.com';`. Do not use `backend/set_admin.py` for this: it promotes every user and only works on the local SQLite file.

## AI features

Choose the service with `LLM_PROVIDER` in `backend/.env`: `github` (GitHub Models, free with a GitHub account, needs `GITHUB_MODELS_TOKEN` with the Models: read permission), `gemini` (`GEMINI_API_KEY`) or `openai` (any OpenAI-style API: `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL`). Free tiers have small daily limits.


- **Complexity tab** in the problem workspace calls `POST /api/analyze` (10 per minute per user, cached by code).
- **Generate with AI** on the admin page calls `POST /api/admin/generate-problems` (admin only, 5 per hour). Every generated problem's reference solution is run in Judge0 against its own test cases, and only passing problems are saved, as drafts. Publish a draft after reviewing it. Generated problems are company-style, not real interview questions, and currently ship Python starter code only.

## Running Judge0 on your own PC instead

Not recommended for a public site, but possible: run the compose setup from the README locally, expose port 2358 with a Cloudflare Tunnel, and set `AUTHN_HEADER=X-Auth-Token` and `AUTHN_TOKEN=<random>` in `judge0.conf`. Set the same value as `JUDGE0_AUTH_TOKEN` on the backend and `JUDGE0_URL` to the tunnel URL. Code execution only works while the PC and tunnel are up; otherwise the API answers 503 "The code judge is offline".
