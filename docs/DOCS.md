# PlayLogix: project guide

A coding-practice and hackathon platform: LeetCode-style problems, a code judge, timed hackathons with a live leaderboard, study lists and AI help. This guide describes what exists today, how to run and operate it, and what is left to do.

**Contents:** [1 Status](#1-status) · [2 Architecture](#2-architecture) · [3 Repository map](#3-repository-map) · [4 Features](#4-features) · [5 Run it locally](#5-run-it-locally) · [6 Configuration](#6-configuration) · [7 API reference](#7-api-reference) · [8 Rules the app enforces](#8-rules-the-app-enforces) · [9 Scripts](#9-scripts) · [10 Judge0](#10-judge0-the-code-judge) · [11 The AWS server](#11-the-aws-server) · [12 Still to do: the website](#12-still-to-do-the-website) · [13 Costs and safety](#13-costs-and-safety) · [14 Troubleshooting](#14-troubleshooting) · [15 Known limits](#15-known-limits)

---

## 1. Status

| Part | State |
|---|---|
| App code (frontend, backend, judge, AI, hackathons, lists) | Done and tested locally |
| Code, pushed to the fork's `playlogix-rebrand-and-deploy` branch | Done |
| API and code judge on AWS (Sydney), with HTTPS | **Live** (see section 11) |
| 2-hour auto-stop and a monthly budget alert | Set up |
| Website on Vercel | **Live** (address in `MY-DEPLOYMENT.md`) |
| API allows the website (CORS) | Done and verified |
| Supabase Site URL and Redirect URLs | Done and verified (section 12) |
| Supabase email sender for real users | **To verify** (section 12) |
| Light themes and the mobile layout | **Not reviewed yet** (section 15) |
| Pull request to the original repository | Not opened |

## 2. Architecture

```
 Browser ──► Vercel (React site, free)
                │  HTTPS, VITE_API_URL
                ▼
        https://<name>.duckdns.org  ──►  Caddy (HTTPS proxy)
                                            │
                                            ▼
                                   FastAPI API (Python) ──► Supabase (login + Postgres database)
                                            │
                                            ├──► AI service (Groq / GitHub Models / Gemini)
                                            ▼
                                   Judge0 server + workers ──► Postgres + Redis  (private, never exposed)
```

- The **website** is a static React app. It talks to the API and to Supabase directly for sign-in.
- The **API** checks every request's Supabase token, runs code through Judge0, and calls the AI service. Judge0 is only reachable from the API.
- **Everything on the AWS server** (Caddy, API, Judge0, its database and queue) runs in Docker Compose from `deploy/`.

## 3. Repository map

| Path | What it is |
|---|---|
| `frontend/` | React + TypeScript + Vite site (Tailwind 4, GSAP, Monaco editor) |
| `frontend/src/features/` | Pages: landing, auth, dashboard, workspace (editor), problem, console, admin |
| `frontend/src/contexts/` | Auth, theme and shared problems/solved state |
| `frontend/src/components/liquid-glass/` | Vendored glass UI components (MIT, from bilalgursen/liquid-glass) |
| `backend/main.py` | FastAPI app: evaluate, problems, profile |
| `backend/routers/` | `ai.py` (analysis, generation, drafts) and `hackathons.py` |
| `backend/core/` | `judge.py`, `driver.py` (per-language test harness), `llm.py` (AI providers), `problem_generator.py`, `security.py`, `ratelimit.py` |
| `backend/database/` | SQLAlchemy models, connection, migrations |
| `backend/data/` | `company_problems.py` (23 problems) and `lists/blind75.json` (75 topics) |
| `deploy/` | Docker Compose bundle, Caddy, Judge0 image scripts, VM setup script |
| `dev.sh` | One command to start, stop and check the local stack |
| `docs/` | This guide, `DEPLOY.md`, `AWS-LAUNCH-CHECKLIST.md` |

## 4. Features

- **Problems and judge:** write code in the browser (Python, JavaScript, C, C++, Java) and run or submit against test cases. Solved problems are tracked per user; points count once per problem.
- **Dashboard:** progress by difficulty, saved problems, difficulty filter, company filter with small company logos, theme picker, collapsible sidebar.
- **Lists:** study lists (the Blind 75 topics) and per-company lists with progress bars.
- **Hackathons:** admins create timed contests; users join, solve inside the window and climb a live leaderboard (section 8).
- **AI:** a Complexity tab (Big-O time and space with an explanation) and an admin generator that writes company-style problems, each verified in Judge0 before it is saved as a draft.
- **Admin:** create, publish and delete problems and hackathons; generate AI drafts. The first account to sign in becomes admin.
- **Look:** orange brand, glossy icon, Apple-style glass buttons and cards, eight themes (light and dark).

## 5. Run it locally

Needs Docker Desktop (for Judge0), Node 18+ and Python 3.9+.

```bash
./dev.sh            # start Judge0, backend and frontend
./dev.sh status     # what is running
./dev.sh stop       # stop all three
./dev.sh restart
./dev.sh logs       # follow backend and frontend logs
```

- Open **http://localhost:5173** (or `127.0.0.1:5173`). Browser storage is **per address**: `localhost` and `127.0.0.1` are different sites, so saved bookmarks, theme and the login session do not carry across them. Stick to one.
- On the first run `dev.sh` creates the Python environment and installs frontend packages, and builds or fetches the slim Judge0 image (section 10). Logs go to `.dev/`.
- Health check for the judge: `cd backend && source .venv/bin/activate && python check_judge0.py` runs a real program in all five languages.

## 6. Configuration

### Backend: `backend/.env` (copy from `backend/.env.example`)

| Variable | Meaning |
|---|---|
| `SUPABASE_URL`, `SUPABASE_ANON_KEY` | Your Supabase project (Settings, API) |
| `DATABASE_URL` | Supabase **Session pooler** connection string (host ends in `pooler.supabase.com`). Empty means a local SQLite file |
| `LLM_PROVIDER` | `gemini` (default), `github` or `openai` (any OpenAI-style API, for example Groq) |
| `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` | For `openai`. Groq: `https://api.groq.com/openai/v1` and a model id from `python list_models.py` |
| `GITHUB_MODELS_TOKEN`, `LLM_MODEL` | For `github` |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | For `gemini` |
| `JUDGE0_URL` | Defaults to `http://localhost:2358`. On the server Compose sets it to the private Judge0 container |
| `JUDGE0_AUTH_TOKEN` | Only if Judge0 is exposed publicly (it should not be) |
| `CORS_ORIGINS` | Comma-separated website addresses allowed to call the API. Needs your Vercel address in production |
| `RESEND_API_KEY` | Optional, for email |

Set secrets safely without opening the file: `python set_secret.py LLM_API_KEY` (hidden prompt, real terminal only).

### Frontend: `frontend/.env`

`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_API_URL` (the API address for deployed builds; empty locally). Vite reads these only at start-up, so restart after editing.

### AI services

All AI calls go through one function (`core/llm.py`). It asks for JSON that matches a schema and the callers validate it, so a weaker model is caught, not trusted. Run `python list_models.py` to see valid model ids.
- **Groq** (`openai` provider) is configured and working, with `openai/gpt-oss-120b`. Free limits are small (about five requests a minute for this model).
- **GitHub Models** is supported but its address returned a plain `OK` instead of real answers from this network, so it was not usable here.
- **Gemini** works with a key from a project that has credits or free quota; a depleted prepaid balance returns HTTP 402.

## 7. API reference

All routes need a Supabase login token unless noted. Interactive docs are at `/docs` on the API.

| Method and path | What it does |
|---|---|
| `GET /api/problems` | Published problems (no login needed) |
| `POST /api/problems`, `DELETE /api/problems/{id}` | Create and delete (admin) |
| `POST /api/evaluate` | Run code against a problem's tests. Optional `hackathon_id` makes it a contest submission |
| `GET, PUT /api/me` | Profile |
| `GET /api/me/solved` | Ids of problems the user fully solved |
| `POST /api/analyze` | Big-O analysis of code |
| `GET /api/admin/problems` | All problems including drafts (admin) |
| `POST /api/admin/problems/{id}/publish` | Publish a draft (admin) |
| `POST /api/admin/generate-problems` | AI problem generation into drafts (admin) |
| `GET /api/hackathons`, `GET /api/hackathons/{id}` | List and details |
| `POST /api/hackathons/{id}/join` | Join a contest |
| `GET /api/hackathons/{id}/leaderboard` | Ranking |
| `POST /api/admin/hackathons`, `DELETE /api/admin/hackathons/{id}` | Create and delete (admin) |

## 8. Rules the app enforces

- **Points:** a problem awards points only the first time it is fully solved. Resubmitting does not add more.
- **Drafts** (AI-generated problems) are invisible to normal users, in lists and in evaluate or analyze, until an admin publishes them.
- **Rate limits (per user, in memory):** evaluate 30 a minute, analyze 10 a minute, generate 5 an hour.
- **Hackathon scoring:** points per solved problem (set by the admin), then total time as the tiebreaker. Time is minutes from the start to each first accepted answer, plus **5 minutes per wrong submission** before it. Only **Submit** counts; **Run** never does. Problems are hidden until the start. Submissions outside the window, from non-participants, or for other problems are rejected.
- **Generated problems:** each reference solution runs against its own tests in Judge0. A problem is saved only if every test passes, or if at most one test in five (and at least five tests pass) was a plain wrong answer, in which case those tests are dropped. Crashes, compile errors and timeouts reject it. They are "company-style", not real interview questions, and ship Python starter code only.
- **Company labels** show the style of question commonly practised for that company, not a record of real interviews.

## 9. Scripts

| Script | Use |
|---|---|
| `dev.sh` | Start, stop, check the whole local stack |
| `backend/check_judge0.py` | Run a program in each supported language |
| `backend/list_models.py` | List model ids for the configured AI service |
| `backend/set_secret.py NAME` | Save a value into `backend/.env` at a hidden prompt |
| `backend/seed_company_problems.py` | Add the 23 company-tagged problems (verified in Judge0; `--dry-run`, `--draft`, `--remove`) |
| `backend/generate_lists.py blind75` | Fill a study list with AI-written, verified problems (resumes; stops cleanly on rate limits) |
| `backend/fix_problem_data.py` | Rename stored starter and solution functions to match the judge's target function (`--apply` to save) |
| `deploy/setup-vm.sh` | One-command server setup (installs Docker, asks for keys, starts everything, installs auto-stop) |
| `deploy/slim-judge0.sh` | Build the slim Judge0 image from the stock one |
| `deploy/ensure-judge0-image.sh` | Use the local slim image, else pull a published one, else build |
| `deploy/publish-judge0-slim.sh` | Export the slim image as a file or push it to a registry |
| `deploy/duckdns.sh` | Point the free DuckDNS name at the server's current IP (runs at every boot) |

## 10. Judge0 (the code judge)

- **Slim image:** the stock community image is 14.2 GB because it holds about 60 languages. The slim image (3.6 GB, 881 MB as a file) keeps only Python 3.8, Node 12, GCC 9.2 (C and C++), Java 13 and Judge0's own Ruby. Other languages stop working in it.
- **The 1000-submission limit (fixed):** Judge0 uses each submission's id as its sandbox box number and the image allowed only 1000 boxes, so every run after the 1000th stored submission failed with INTERNAL ERROR ("No such file or directory /box/script.py"). `deploy/isolate.cf` raises the limit and Compose mounts it. Each test case is one submission, so this matters on a real site.
- **Memory:** under a burst of 60 mixed submissions the workers used about 2 GB and the stack about 3 GB, so a server needs 4 GB at least; 8 GB is comfortable.
- **Sharing the slim image:** `./publish-judge0-slim.sh --file` (receiver: `gunzip -c judge0-slim-cgv2.tar.gz | docker load`) or `--push ghcr.io/<user>/judge0-slim:cgv2`. Judge0 is GPL-3.0 and its compilers have their own licences: check before publishing publicly.
- Judge0 is never exposed to the internet in this setup.

## 11. The AWS server

An x86 Ubuntu 24.04 server in the Sydney region runs the whole Docker stack. Real ids, addresses and your account details are in `docs/MY-DEPLOYMENT.md` (kept on your Mac, not in Git).

| Setting | Value |
|---|---|
| Type | `m7i-flex.large` (2 vCPU, 8 GB), free-tier eligible |
| Disk | 30 GB gp3 |
| Network | Automatic public IP (it **changes** on every start), no Elastic IP |
| Firewall | 80 and 443 open to everyone, 22 only from the owner's IP |
| Address | A free DuckDNS name, updated at every boot by `duckdns.sh` |
| HTTPS | Caddy gets a Let's Encrypt certificate automatically |
| Auto-stop | The server powers off 2 hours after each boot (`playlogix-autostop` service) |

### Routine

1. **Start:** AWS console → EC2 → Instances → Start, or
   `aws ec2 start-instances --instance-ids <instance-id> --profile <profile> --region ap-southeast-2`
2. **Wait about 2 minutes.** The address updates, containers start by themselves (`restart: always`), and HTTPS becomes ready.
3. **Use it.** It stops itself two hours after boot.
4. **Longer session:** on the server `sudo shutdown -h +120`. Cancel the stop: `sudo shutdown -c`. Stop now: `sudo shutdown -h now`.
5. **Connect:** `ssh -i ~/.ssh/playlogix-key.pem ubuntu@<current public IP>` (find the IP in the console, or `aws ec2 describe-instances`).
6. **Containers not up?** `cd ~/PlayLogix/deploy && sudo docker compose up -d`.
7. **Update the code:** on the server `cd ~/PlayLogix && git pull && cd deploy && sudo docker compose up -d --build`.
8. **Change a setting** (for example the Vercel address): re-run the setup command; press Enter on every prompt to keep the saved value. Or edit `~/PlayLogix/backend/.env` on the server and then run `cd ~/PlayLogix/deploy && sudo docker compose up -d --force-recreate api`. A plain restart is **not enough**: the container reads `.env` only when it is created.
9. **No reinstalling is ever needed.** Setup is a one-time job. On every start these come back by themselves: Docker, all six containers (`restart: always`), the DuckDNS update (cron at boot) and the auto-stop timer. These stay on the disk while the server is stopped: the Judge0 image, the code, the three settings files and the Judge0 database. A full stop-and-start cycle has not been tested end to end; the settings that make it work were checked.
10. **AWS commands say "credentials expired":** run `aws login --profile <profile>` (about every 12 hours).

The setup command (it needs the code pushed to the fork's branch):
```bash
bash <(curl -fsSL https://raw.githubusercontent.com/techwros-200/PlayLogix/playlogix-rebrand-and-deploy/deploy/setup-vm.sh)
```

### Teardown (stops every charge)

EC2 → Instances → Terminate (the disk deletes with it); then delete the key pair and the security group. Nothing else was created except the budget, which is free.

## 12. The website and Supabase

### What is done
1. **Vercel:** the fork's `main` branch was fast-forwarded to match `playlogix-rebrand-and-deploy`, so Vercel's default branch already has the right code. Import the fork, Root Directory `frontend`, and set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_URL=https://<your-name>.duckdns.org` (no trailing slash). Vercel's import screen has no branch picker; it uses the default branch.
2. **Build fix:** Vercel installs with **yarn** because `frontend/yarn.lock` is in the repo. `@monaco-editor/react` lists `monaco-editor` only as a peer dependency, which npm installs automatically and yarn does not, so the build failed with `Cannot find module 'monaco-editor'`. It is now a direct dependency in `package.json` and both lockfiles. Keep both lockfiles in sync (`npm install` updates both).
3. **API allows the website:** `CORS_ORIGINS` on the server lists the Vercel address plus the two localhost addresses, and the API container was recreated. Without it browsers block every call ("Failed to fetch").
4. **Supabase, Authentication, URL Configuration:** Site URL is the Vercel address; Redirect URLs include `https://<app>.vercel.app/**`, `http://localhost:5173/**` and `http://127.0.0.1:5173/**`. The app asks for each confirmation link to return to the site the user signed up on (`/auth`, via `emailRedirectTo`), but Supabase only honours addresses on that list; anything else falls back to the Site URL (its default is `http://localhost:3000`, which is why confirmation emails once pointed at localhost).

### Check Supabase's redirect settings without the dashboard
This asks Supabase where it would send a confirmation link, using a dummy token. It sends no email.
```bash
SB=https://<project-ref>.supabase.co
# the Site URL (where it falls back to)
curl -s -o /dev/null -D - "$SB/auth/v1/verify?token=x&type=signup" | grep -i ^location
# is this address accepted? it prints the address when allowed, the Site URL when refused
curl -s -o /dev/null -D - --get "$SB/auth/v1/verify" --data-urlencode token=x --data-urlencode type=signup \
  --data-urlencode "redirect_to=https://<app>.vercel.app/auth" | grep -i ^location
```

### Still to do
1. **Check email delivery:** Supabase's built-in sender is meant for testing and, as I understand it, may only deliver to people in your organisation. Verify under Authentication, SMTP Settings, then either add a real sender (you already have a Resend key) or turn off "Confirm email". Test with a second real address before sharing the site.
2. **Test the live site end to end:** sign up (the first account becomes admin), confirm the email, solve a problem, try the Complexity tab, create a hackathon.
3. **Optional:** open the pull request from the fork's branch to the original repository.
4. **Pushing changes:** push to both so they stay identical: `git push fork HEAD:main HEAD:playlogix-rebrand-and-deploy`. Vercel rebuilds on a push to `main`.

## 13. Costs and safety

| Item | Price (Sydney, on-demand) |
|---|---|
| Server `m7i-flex.large` | $0.1197 per hour |
| Public IPv4 address | about $0.005 per hour while running |
| 30 GB disk | about $2.90 a month, even while stopped |

- One 2-hour session is about **$0.25**. The free plan gives **$100 of credit** that expires on its end date (see `MY-DEPLOYMENT.md`); about $17 of that is the disk over six months.
- A **monthly budget** emails at 50%, 80% and 100% of $15 (and on a forecast over $15), counted **before credits**.
- **Never** add an Elastic IP, load balancer or NAT gateway for this project: they bill even when the server is off.
- **Secrets** live in `backend/.env`, `frontend/.env` and `deploy/.env` (all git-ignored) and on the server. Never paste a key into chat or commit it. If a key was shown anywhere, revoke and recreate it.

## 14. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| "Failed to fetch" on sign-in | `VITE_SUPABASE_URL` was still the placeholder, or `VITE_API_URL` is wrong. Fix the `.env`/Vercel value and restart |
| "Failed to fetch" on the live site only | The API sends no CORS permission for the site: `CORS_ORIGINS` on the server lacks the Vercel address, or the API container was not recreated after editing it (section 11, step 8). Check: `curl -s -D - -o /dev/null -H "Origin: https://<app>.vercel.app" https://<api>/api/problems \| grep -i access-control-allow-origin` |
| Vercel build fails with `Cannot find module 'monaco-editor'` | Yarn does not install peer dependencies. `monaco-editor` must be a direct dependency (section 12, item 2) |
| AI error "address was not found" / "no model" | `LLM_BASE_URL` has a typo (a stray `]` from a paste once made every call go to a nonexistent address). The app now strips pasted debris and reports a bad address separately from a bad model |
| Profile photo upload fails or hangs | The Supabase storage bucket `avatars` must exist and be public (the sign-up error message says so). `backend/create_bucket.py` and `fix_bucket.py` are older helpers for this |
| Blank white page | `VITE_SUPABASE_ANON_KEY` is empty (the client throws at start-up) |
| "AI service is not configured" | One of `LLM_BASE_URL`, `LLM_API_KEY`, `LLM_MODEL` is empty (provider `openai`). Restart the backend after editing `.env` |
| AI error 402 | The Google project has no credits (Gemini). Add credits or use a key from a project with free quota |
| AI replies `OK` / "unreadable response" | Something on the network returns a stub instead of the service. Try another network or provider |
| Every code run fails with INTERNAL ERROR | Judge0's 1000-box limit. Check `deploy/isolate.cf` is mounted (section 10) |
| Server container crashes on `psycopg` | SQLAlchemy 2.1 reads `postgresql://` as the v3 driver. The app now names the psycopg2 driver explicitly |
| `https://<name>.duckdns.org` does not load | Wait 2 more minutes; `cat ~/duckdns.log` should say `OK`; `sudo docker compose logs caddy api` |
| DuckDNS says `KO` | The name is not a subdomain you added (an `@` means your account name, not the subdomain), or the token is wrong |
| SSH refused | Your home IP changed; update the security group's port-22 rule or use EC2 Instance Connect |
| The server stopped by itself | The 2-hour safety stop. Start it again |
| Confirmation link opens localhost | Supabase Site URL / Redirect URLs not set (section 12) |
| Saved items or login vanished | Browser storage is per address (`localhost` vs `127.0.0.1`), and some data (bookmarks, submission history) is stored only in the browser, see section 15 |
| "Problem Not Found" flash | Fixed: problems load once for the whole app with one loader |

## 15. Known limits

- **Bookmarks, recent problems and submission history are stored only in the browser.** They are lost on a new browser, device or address. Solved status is in the database. Moving them to the database is the next improvement.
- **Generated problems are Python-only.** The 23 company problems have Python and JavaScript. Most of the original 13 also have C++ and Java; a few have only some of the four.
- **The 2-hour server** is an event server, not always-on.
- **The Judge0 slim image** supports five languages only.
- **Rate limits are in memory** per backend instance; a multi-instance setup would need a shared store.
- **Themes and mobile have not been reviewed.** The light themes (Peacock, Sakura, Daylight, Contrast) and the phone layout were not checked after the later changes. One known mismatch: the glossy primary button is orange in every theme. Frost, the default, looks right.
- **Free tiers** (Groq, Supabase, Vercel) have limits that change; Supabase free projects pause after a week of inactivity.
