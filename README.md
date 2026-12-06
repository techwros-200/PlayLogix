<div align="center">
  <img src="frontend/public/logo.svg" alt="PlayLogix Logo" width="150" />
  <h1>PlayLogix</h1>
  <p><strong>Hackathon Made Easy</strong></p>
</div>

## 🌟 Overview

**PlayLogix** is a modern, feature-rich platform designed to make organizing, managing, and participating in hackathons an absolute breeze. With a sleek dark-mode UI, it provides everything a hacker or organizer needs to ensure a seamless hackathon experience.

## 📸 Screenshots

![PlayLogix Dashboard](docs/screenshot.png)

## 🚀 Features

- **Intuitive Dashboard:** Keep track of active hackathons, participant stats, and upcoming events.
- **Sleek UI:** A carefully crafted dark mode interface with vibrant neon accents.
- **Organizer Tools:** Simplified tools to manage submissions, judging, and team formations.
- **Real-Time Updates:** Stay in the loop with instant notifications and updates.

## 🧭 Using the main features

- **Hackathons:** admins create a timed contest (title, start and end, a set of problems). Users join, solve the problems inside the window, and climb a live leaderboard ranked by points, then total time (each wrong submission adds 5 minutes). Problems stay hidden until the contest starts. Only **Submit** counts toward a contest; **Run** never does.
- **Lists:** study lists (for example Blind 75) and company lists, each with your solved progress. Company names show a small logo.
- **Complexity tab:** Big-O analysis of your solution from an AI service (GitHub Models, Gemini or any OpenAI-style API).
- **Generate problems (admin):** the AI writes company-style problems; each reference solution is verified in Judge0 before it is saved as a draft for review.

### Choosing the AI service

Set `LLM_PROVIDER` in `backend/.env`:

- `github` (free with a GitHub account): create a fine-grained token at github.com/settings/personal-access-tokens with the **Models: read** permission and set `GITHUB_MODELS_TOKEN`. Run `python list_models.py` to see the model ids for `LLM_MODEL` (default `openai/gpt-4.1-mini`). Free limits are small and per day, so large runs may need more than one day.
- `gemini`: set `GEMINI_API_KEY` (and `GEMINI_MODEL`).
- `openai`: any OpenAI-style service such as Groq or OpenRouter: set `LLM_BASE_URL`, `LLM_API_KEY` and `LLM_MODEL`.

### Filling the Blind 75 list

Set up an AI service in `backend/.env` (see below), start everything with `./dev.sh`, then:

```bash
cd backend && source .venv/bin/activate
python generate_lists.py blind75 --limit 10     # next 10 problems, saved as hidden drafts
python generate_lists.py blind75 --publish      # or publish straight away
```

Each problem is verified in Judge0 first; the script retries on rate limits, stops cleanly if the AI service (or its daily limit) or Judge0 is unavailable, and resumes where it stopped. Review drafts under Admin and publish them.

### Hiring assessment API

PlayLogix exposes a JSON provider API under `/api/integrations/v1`. Admins issue a separate key for each partner in `/admin` → **Partner API Tokens**, with a request limit and expiry. Requests use `Authorization: Bearer <PARTNER_API_KEY>`. The legacy `PLAYLOGIX_API_KEY` is imported once on startup and receives a 100,000-request lifetime limit and one-year expiry. Set `PLAYLOGIX_APP_URL` to the deployed frontend origin in `backend/.env`.

See the [SwiftHyre integration guide](docs/SWIFTHYRE-INTEGRATION.md) for the production base URL, complete request and result schemas, candidate flow, webhook behavior, and error handling.

Create an assessment:

```http
POST /api/integrations/v1/assessments
Content-Type: application/json
Authorization: Bearer <PARTNER_API_KEY>
```

```json
{
  "candidate_id": "app-8f3c1b2a",
  "candidate_name": "Ada Lovelace",
  "candidate_email": "ada@example.com",
  "difficulty_level": "medium",
  "dsa_count": 2,
  "aptitude": true,
  "callback_url": "https://swift-hyre.example/api/public/coding/playlogix/webhook"
}
```

The response contains `provider_assessment_id` and a candidate-facing `assessment_link`. Candidates sign in with the invited, email-verified PlayLogix address and accept the assessment guidelines before starting. The full-screen assessment shows one easy, medium, or hard coding question at a time, with 30 minutes per question; five optional aptitude questions share a five-minute total limit. Coding questions rotate toward the least-used published problems, and aptitude questions come from a rotating bank. Tab changes, page refreshes, and leaving full-screen are counted; the fifth violation cancels the attempt. Copy/paste is allowed in the code editor, while normal dashboard navigation remains disabled during an active assessment. Coding runs show up to three sample test results before submission; submitting confirms receipt without revealing the score, and the finished screen does not show scores or results. PlayLogix evaluates submissions through its internal Judge0 service; partner keys do not grant direct Judge0 access. Set `PLAYLOGIX_WEBHOOK_SECRET` to enable callbacks; callback URLs must use HTTPS and resolve to public IP addresses.

The assessment finishes automatically after the final timed section. Coding scores use each question's best recorded test-case percentage; skipped or timed-out questions score zero. Fetch results with `GET /api/integrations/v1/assessments/{provider_assessment_id}/results` and the same bearer key. It returns `pending`, `in_progress`, `completed`, or `cancelled`. Completed results include a normalized `score`, `dsa_score`, optional `aptitude_score`, integrity violation count, and summary/details. On completion, PlayLogix sends that result as JSON with `X-Playlogix-Secret`; transient connection errors, HTTP 429, and HTTP 5xx responses are retried up to three times with short backoff. Redirects are not followed.

## 🛠️ Technology Stack

- **Frontend:** React, TypeScript, Vite
- **Backend:** Python, FastAPI, SQLite, SQLAlchemy

## 📦 Getting Started

### Prerequisites
- Node.js (v18+)
- Python (3.9+)

### Configuration

Copy the example env files and fill in your Supabase values:
```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```
Set `JUDGE0_URL` in `backend/.env` if Judge0 isn't at `http://localhost:2358`.

### Installation

1. **Clone the repository:**
   ```bash
   git clone https://github.com/your-username/PlayLogix.git
   cd PlayLogix
   ```

2. **Frontend Setup:**
   ```bash
   cd frontend
   npm install
   npm run dev
   ```

3. **Backend Setup:**
   ```bash
   cd backend
   python -m venv .venv
   # On Windows use: .venv\Scripts\activate
   # On macOS/Linux use: source .venv/bin/activate
   pip install -r requirements.txt
   uvicorn main:app --reload
   ```

## 🚀 Deployment

See [docs/DEPLOY.md](docs/DEPLOY.md) for hosting the frontend on Vercel, the backend on Render, and Judge0 on a VM or your own PC.

## ⚖️ Local Judge0 Setup Guide for WSL 2 (Cgroup v2 Fixes)

Our platform utilizes **Judge0** as a secure, asynchronous microservices pipeline for code execution. It is configured to run seamlessly inside a Windows Subsystem for Linux (WSL 2) environment, bypassing common `cgroup v2` errors.

### 🏗️ System Architecture

When you submit code to Judge0, it flows through a secure, asynchronous microservices pipeline:

1. **Judge0 Server:** The REST API layer that handles requests, authenticates schemas, and serves states.
2. **Postgres DB:** Stores relational execution records, tokens, and tracking configurations.
3. **Redis Queue:** Acts as the high-speed task broker between the API gateway and the sandbox runner.
4. **Judge0 Workers:** Sidekiq background consumers that pull execution tokens, pass source code to the secure isolation engine (`isolate`), and save raw streams.

### ⚙️ Configuration Files

#### 1. `docker-compose.yml`
This setup relies on the community-maintained `mrkushalsm/judge0:cgv2` image layers and binds the worker engines directly to the host's root cgroups using `cgroup: host`.

```yaml
version: "2.4"

x-logging:
  &default-logging
  logging:
    driver: json-file
    options:
      max-size: 100m

services:
  db:
    image: postgres:13.0
    env_file: judge0.conf
    volumes:
      - postgres-data:/var/lib/postgresql/data
    <<: *default-logging
    restart: always

  redis:
    image: redis:6.0
    command: redis-server --requirepass "LGnDghPHqTzyMmzan4yvN8AztqM4bg59"
    volumes:
      - redis-data:/data
    <<: *default-logging
    restart: always

  server:
    image: mrkushalsm/judge0:cgv2
    env_file: judge0.conf
    ports:
      - "2358:2358"
    privileged: true
    volumes:
      - ./judge0.conf:/judge0.conf:ro
      - /sys/fs/cgroup:/sys/fs/cgroup:rw
    depends_on:
      - db
      - redis
    <<: *default-logging
    restart: always

  workers:
    image: mrkushalsm/judge0:cgv2
    command: ["./scripts/workers"]
    cgroup: host
    env_file: judge0.conf
    privileged: true
    volumes:
      - ./judge0.conf:/judge0.conf:ro
      - /sys/fs/cgroup:/sys/fs/cgroup:rw
    depends_on:
      - db
      - redis
    <<: *default-logging
    restart: always

volumes:
  postgres-data:
  redis-data:
```

#### 2. Environment Configurations (`.env` & `judge0.conf`)
Ensure both `.env` and `judge0.conf` are perfectly identical and sit in your workspace root directory:
```bash
cp judge0.conf .env
```

### 🛠️ Deployment Routine
1. **Hard-Reset the Workspace State:**
   ```bash
   docker compose down --volumes --remove-orphans
   docker network prune -f
   ```
2. **Boot Core Cache Datastores First:** `docker compose up -d db redis`
3. **Wait 10s for initialization.**
4. **Deploy Main Engine:** `docker compose up -d`

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

## 📝 License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
