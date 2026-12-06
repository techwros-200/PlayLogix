#!/usr/bin/env bash
# One-shot setup for a fresh Ubuntu VM: installs Docker, fetches PlayLogix, asks for your keys,
# starts the API + Judge0 + HTTPS proxy, and keeps a free DuckDNS name pointed at the VM.
# Safe to run again: it updates the code and keeps any value you press Enter on.
#
#   bash <(curl -fsSL https://raw.githubusercontent.com/techwros-200/PlayLogix/playlogix-rebrand-and-deploy/deploy/setup-vm.sh)
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/techwros-200/PlayLogix.git}"
BRANCH="${BRANCH:-playlogix-rebrand-and-deploy}"
DIR="${DIR:-$HOME/PlayLogix}"
# Safety net for pay-per-hour clouds with limited credits: the VM powers itself off this many minutes after the
# setup finishes and after every later boot. 0 disables it. Extend a session with: sudo shutdown -h +120
AUTOSTOP_MINUTES="${AUTOSTOP_MINUTES:-120}"

say() { printf '\n==> %s\n' "$*"; }

# get_env FILE KEY -> current value, or empty
get_env() {
  [ -f "$1" ] || return 0
  sed -n "s/^$2=//p" "$1" | head -n1
}

# set_env FILE KEY VALUE -> write KEY=VALUE, replacing an existing line. Values are passed through the
# environment so characters like / & | in passwords and URLs cannot break the edit.
set_env() {
  FILE="$1" KEY="$2" VAL="$3" python3 - <<'PY'
import os, re
f, k, v = os.environ["FILE"], os.environ["KEY"], os.environ["VAL"]
lines = open(f).read().splitlines() if os.path.exists(f) else []
out, done = [], False
for line in lines:
    if re.match(r"^%s=" % re.escape(k), line):
        out.append("%s=%s" % (k, v)); done = True
    else:
        out.append(line)
if not done:
    out.append("%s=%s" % (k, v))
open(f, "w").write("\n".join(out) + "\n")
PY
}

# ask FILE KEY "Prompt" [secret] -> prompt, keep the current value on Enter, then save it
ask() {
  local file="$1" key="$2" prompt="$3" secret="${4:-}" cur val hint=""
  cur="$(get_env "$file" "$key")"
  if [ -n "$cur" ]; then
    if [ -n "$secret" ]; then hint=" [Enter keeps the saved value]"; else hint=" [$cur]"; fi
  fi
  if [ -n "$secret" ]; then
    read -r -s -p "$prompt$hint: " val < /dev/tty; echo
  else
    read -r -p "$prompt$hint: " val < /dev/tty
  fi
  [ -n "$val" ] || val="$cur"
  set_env "$file" "$key" "$val"
}

install_autostop() {
  [ "$AUTOSTOP_MINUTES" != "0" ] || { say "Auto-stop is disabled (AUTOSTOP_MINUTES=0)"; return; }
  say "Installing the auto-stop timer: this VM powers off $AUTOSTOP_MINUTES minutes after each boot"
  sudo tee /etc/systemd/system/playlogix-autostop.service >/dev/null <<UNIT
[Unit]
Description=Power off this VM $AUTOSTOP_MINUTES minutes after boot, to protect cloud credits
After=network-online.target

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'shutdown -h +$AUTOSTOP_MINUTES "PlayLogix auto-stop. Extend: sudo shutdown -h +120. Cancel: sudo shutdown -c"'

[Install]
WantedBy=multi-user.target
UNIT
  sudo systemctl daemon-reload
  sudo systemctl enable playlogix-autostop.service >/dev/null 2>&1
  # Start it now too, so the first session after setup is protected as well.
  sudo systemctl restart playlogix-autostop.service
  echo "Shutdown is scheduled for $(date -d "+$AUTOSTOP_MINUTES minutes" '+%H:%M' 2>/dev/null || echo "in $AUTOSTOP_MINUTES minutes"). Extend it with: sudo shutdown -h +120   Cancel it with: sudo shutdown -c"
}

main() {
  local warn_fixed_ip=""
  [ "$(id -u)" -ne 0 ] || { echo "Run this as your normal user, not root (it uses sudo where needed)."; exit 1; }

  say "Installing Docker and git"
  command -v git >/dev/null || { sudo apt-get update -y && sudo apt-get install -y git; }
  command -v docker >/dev/null || curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker "$USER" || true

  say "Fetching PlayLogix ($BRANCH)"
  if [ -d "$DIR/.git" ]; then
    git -C "$DIR" fetch -q origin "$BRANCH" && git -C "$DIR" checkout -q "$BRANCH" && git -C "$DIR" pull -q --ff-only origin "$BRANCH"
  else
    git clone -q -b "$BRANCH" "$REPO_URL" "$DIR"
  fi

  local BE="$DIR/backend/.env" DEP="$DIR/deploy/.env" J0="$DIR/deploy/judge0.conf"
  [ -f "$BE" ]  || cp "$DIR/backend/.env.example" "$BE"
  [ -f "$DEP" ] || cp "$DIR/deploy/.env.example" "$DEP"
  [ -f "$J0" ]  || cp "$DIR/deploy/judge0.conf.example" "$J0"
  chmod 600 "$BE" "$DEP" "$J0"

  say "Your settings (secret values are not shown as you type)"
  while :; do
    ask "$DEP" DUCKDNS_DOMAIN "DuckDNS subdomain without .duckdns.org (press Enter to skip if this VM has a fixed IP, like an AWS Elastic IP)"
    local name
    name="$(get_env "$DEP" DUCKDNS_DOMAIN | tr 'A-Z' 'a-z')"
    set_env "$DEP" DUCKDNS_DOMAIN "$name"
    if [ -z "$name" ] || printf '%s' "$name" | grep -Eq '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$'; then break; fi
    echo "'$name' cannot be a DuckDNS subdomain: use only letters, numbers and hyphens (no @ or dots)."
    echo "It is the name listed under 'domains' on duckdns.org (add one there if the list is empty), not your account name."
    set_env "$DEP" DUCKDNS_DOMAIN ""
  done
  if [ -n "$(get_env "$DEP" DUCKDNS_DOMAIN)" ]; then
    ask "$DEP" DUCKDNS_TOKEN "DuckDNS token" secret
    set_env "$DEP" API_DOMAIN "$(get_env "$DEP" DUCKDNS_DOMAIN).duckdns.org"
  else
    local ip
    ip="$(curl -fsS --max-time 10 https://checkip.amazonaws.com | tr -d '[:space:]')"
    [ -n "$ip" ] || { echo "Could not work out this VM's public IP. Set a DuckDNS name instead."; exit 1; }
    set_env "$DEP" API_DOMAIN "$ip.sslip.io"
    warn_fixed_ip="$ip"
  fi
  ask "$BE" SUPABASE_URL      "Supabase URL (https://xxxx.supabase.co)"
  ask "$BE" SUPABASE_ANON_KEY "Supabase anon / publishable key" secret
  ask "$BE" DATABASE_URL      "Supabase Session-pooler connection string" secret
  [ -n "$(get_env "$BE" LLM_PROVIDER)" ] || set_env "$BE" LLM_PROVIDER github
  ask "$BE" LLM_PROVIDER      "AI service: github (free), gemini or openai"
  case "$(get_env "$BE" LLM_PROVIDER)" in
    gemini) ask "$BE" GEMINI_API_KEY "Gemini API key (Enter to skip the AI features)" secret ;;
    openai)
      while :; do
        ask "$BE" LLM_BASE_URL "OpenAI-style base URL (for example https://api.groq.com/openai/v1)"
        if printf '%s' "$(get_env "$BE" LLM_BASE_URL)" | grep -Eq '^https?://[^][[:space:]<>"'"'"'()]+$'; then break; fi
        echo "That does not look like a plain web address (no spaces, brackets or quotes). Example: https://api.groq.com/openai/v1"
        set_env "$BE" LLM_BASE_URL ""
      done
      ask "$BE" LLM_API_KEY  "API key" secret
      ask "$BE" LLM_MODEL    "Model name" ;;
    *) ask "$BE" GITHUB_MODELS_TOKEN "GitHub token with Models: read (Enter to skip the AI features)" secret ;;
  esac
  ask "$BE" CORS_ORIGINS      "Your Vercel URL (leave blank for now, run this script again after Vercel deploys)"

  # Judge0's database and queue passwords: generate them once, never reuse the example values.
  if grep -q "change-me" "$J0"; then
    set_env "$J0" REDIS_PASSWORD "$(openssl rand -hex 16)"
    set_env "$J0" POSTGRES_PASSWORD "$(openssl rand -hex 16)"
  fi

  if [ -n "$(get_env "$DEP" DUCKDNS_DOMAIN)" ]; then
    say "Pointing $(get_env "$DEP" API_DOMAIN) at this VM, and again on every boot"
    chmod +x "$DIR/deploy/duckdns.sh"
    "$DIR/deploy/duckdns.sh" || {
      echo "DuckDNS rejected the update. Check that '$(get_env "$DEP" DUCKDNS_DOMAIN)' is listed under 'domains' on duckdns.org and that the token is the one at the top of that page, then run this script again."
      exit 1
    }
    ( crontab -l 2>/dev/null | grep -v "duckdns.sh" || true
      echo "@reboot sleep 20 && $DIR/deploy/duckdns.sh >> $HOME/duckdns.log 2>&1" ) | crontab -
  else
    say "Using $(get_env "$DEP" API_DOMAIN) (fixed IP)"
    echo "This works only while the VM keeps the IP $warn_fixed_ip. On AWS, attach an Elastic IP before relying on it."
  fi

  say "Getting the slim Judge0 image (a published copy if there is one, otherwise a one-time 14 GB download that shrinks to 3.6 GB; allow 10 minutes or more)"
  sudo JUDGE0_IMAGE="playlogix/judge0-slim:cgv2" "$DIR/deploy/ensure-judge0-image.sh"
  set_env "$DEP" JUDGE0_IMAGE "playlogix/judge0-slim:cgv2"
  say "Starting everything"
  ( cd "$DIR/deploy" && sudo docker compose up -d --build )

  install_autostop

  local url="https://$(get_env "$DEP" API_DOMAIN)"
  say "Waiting for $url/docs"
  for _ in $(seq 1 30); do
    if curl -fsS -o /dev/null --max-time 5 "$url/docs"; then
      printf '\nDone. API is live: %s/docs\n' "$url"
      printf 'Vercel needs: VITE_API_URL=%s\n' "$url"
      return 0
    fi
    sleep 6
  done
  printf '\nThe containers are started but %s/docs did not answer yet.\n' "$url"
  printf 'Check: cd %s/deploy && sudo docker compose ps && sudo docker compose logs caddy api\n' "$DIR"
}

[ "${PLAYLOGIX_SETUP_SOURCE_ONLY:-}" = "1" ] || main "$@"
