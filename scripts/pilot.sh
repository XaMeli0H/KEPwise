#!/bin/zsh
# KEPwise pilot launcher.
# Ensures Docker + local Supabase + a production build are up, then runs the
# Next.js production server on :3000 (served to the team over Wi-Fi at
# http://MacBook-Pro-Ruslan.local:3000). Invoked by the com.kepwise.pilot
# LaunchAgent at login and kept alive (auto-restart on crash / after reboot).
set -u
PROJECT="/Users/ruslan/Projects/kepwise"
export PATH="/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
cd "$PROJECT" || exit 1

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

# 1. Docker must be running for local Supabase.
if ! docker info >/dev/null 2>&1; then
  log "Docker not running — launching Docker Desktop…"
  open -a Docker || true
  for _ in {1..60}; do
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
fi
if ! docker info >/dev/null 2>&1; then
  log "Docker still not up after wait — aborting (launchd will retry)."
  exit 1
fi
log "Docker is up."

# 2. Local Supabase (idempotent — no-op if already running).
log "Ensuring Supabase is up…"
npx supabase start || true

# 3. Production build must exist (safety net; normally built ahead of time).
if [ ! -f "$PROJECT/.next/BUILD_ID" ]; then
  log "No production build found — building…"
  npm run build || { log "Build failed — aborting."; exit 1; }
fi

# 4. Run the production server in the foreground so launchd supervises it.
log "Starting Next production server on :3000…"
exec npm run start
