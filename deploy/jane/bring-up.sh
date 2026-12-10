#!/usr/bin/env bash
# Bring the rakazo stack up on Jane, in dependency order, without the three
# mistakes that left the first attempt crash-looping.
#
#   sudo ./deploy/jane/bring-up.sh              # deploy
#   sudo ./deploy/jane/bring-up.sh --status     # read-only status
#   sudo ./deploy/jane/bring-up.sh --fresh      # destroy the half-built stack first
#
# ---------------------------------------------------------------------------
# Why this script exists
#
# The first attempt left postgres in `Restarting (2)` with
#
#     sh: 0: cannot open /run/rakazo-secrets/start: No such file
#
# That message looks like a missing dependency, so the natural reading is that
# the `secrets` service never ran. The compose file is not at fault: it declares
#
#     postgres:
#       depends_on:
#         secrets:
#           condition: service_completed_successfully
#
# and `up -d <service>` starts dependencies by default. Three things undid that:
#
#   1. `up -d --no-deps postgres` was run. `--no-deps` is the one flag that
#      switches this protection off. Never use it here.
#   2. `nohup ... &` inside an SSH exec channel gets killed when the channel
#      closes. `secrets`, `data-init` and `migrate` are `restart: "no"` one-shot
#      jobs, so a killed one never comes back and leaves its container stuck in
#      `Created`. The `secrets-postgres` volume stays empty and every service
#      that mounts it fails to find its entrypoint wrapper.
#   3. A timed-out `--dry-run` was still running and holding the same compose
#      project lock, which makes a later `up -d` fail in ways that do not say so.
#
# So: no `--no-deps`, no bare `nohup`, and every one-shot job is checked for
# exit 0 before the next stage begins.
# ---------------------------------------------------------------------------
set -euo pipefail

REPO=${RAKAZO_ROOT:-$(cd "$(dirname "$0")/../../.." && pwd)}
COMPOSE=${COMPOSE_FILE:-infra/compose/docker-compose.standalone.yml}
ENVFILE=${ENV_FILE:-deploy/jane/.env}
PROJECT=${PROJECT_NAME:-ai-workforce-rakazo}
LOG=/tmp/rakazo-up.log

# REPO defaults to the checkout this script is vendored into, so that
# ops/deploy.sh and a hand-run invocation agree on where the compose file and
# .env live. Set RAKAZO_ROOT to run it from a standalone clone instead.
# Project name is passed explicitly and never derived: Docker volume names come
# from -p, and the compose file's own `name: rakazo` is not what the volumes are
# called. Renaming it orphans pgdata and every secrets-* volume.

# The services that must be running for the workbench to be usable. `tailscale`
# and `tailscale-ingress` stay out: they are behind a compose profile.
ONESHOTS=(secrets data-init migrate)
DAEMONS=(postgres supervisor api worker web)

C=(docker compose -p "$PROJECT" -f "$COMPOSE" --env-file "$ENVFILE")

cd "$REPO"

# ------------------------------------------------------------------ status

status() {
  printf '=== containers ===\n'
  docker ps -a --filter "name=$PROJECT" \
    --format '  {{.Names}}\t{{.Status}}\t{{.Image}}' || true
  printf '\n=== volumes ===\n'
  docker volume ls --format '{{.Name}}' | grep "^${PROJECT}_" | sed 's/^/  /' || true
  printf '\n=== did the secrets get written? ===\n'
  # This is the check that would have caught the crash loop immediately: the
  # start wrapper has to exist in the volume postgres reads it from.
  if docker volume inspect "${PROJECT}_secrets-postgres" >/dev/null 2>&1; then
    docker run --rm -v "${PROJECT}_secrets-postgres:/s:ro" busybox:1 sh -c \
      'ls -l /s 2>/dev/null | sed "s/^/  /"' || echo '  (cannot read)'
  else
    echo "  volume ${PROJECT}_secrets-postgres does not exist yet"
  fi
}

# ------------------------------------------------------------- prerequisites

prerequisites() {
  [ -f "$ENVFILE" ] || { echo "missing $ENVFILE (cp .env.jane.example .env, chmod 600, fill REQUIRED)" >&2; exit 1; }

  # A secret that never got a value is the other way to get an empty
  # POSTGRES_PASSWORD, and it fails later and somewhere else.
  local missing
  missing=$(grep -E '^[A-Z_]+= *($|#[[:space:]]*REQUIRED)' "$ENVFILE" \
    | cut -d= -f1 | grep -v '^#' || true)
  if [ -n "$missing" ]; then
    echo "these are still empty in $ENVFILE:" >&2
    printf '  %s\n' $missing >&2
    exit 1
  fi

  # Compose checks the base file's variables before it merges the overlay, so a
  # wrong -f here fails in a way that points at the env file instead.
  docker compose version >/dev/null 2>&1 || { echo "docker compose not available" >&2; exit 1; }
}

# ------------------------------------------------------------- stale state

# A timed-out invocation leaves a process holding this project's lock. Killing
# by exact match on the project name is safe: nothing else in this project uses
# that string, and unlike a bare `pkill -f dry-run` it cannot match this script.
clear_stale() {
  local pids
  pids=$(pgrep -f "compose -p $PROJECT" || true)
  [ -z "$pids" ] && { echo 'no stale compose processes'; return; }
  echo "killing stale compose processes: $(echo $pids | tr '\n' ' ')"
  for p in $pids; do sudo kill "$p" 2>/dev/null || true; done
  sleep 3
  pids=$(pgrep -f "compose -p $PROJECT" || true)
  [ -n "$pids" ] && { echo "still alive: $pids — kill them by hand" >&2; exit 1; }
}

# ------------------------------------------------------------ one-shot jobs

# Wait for a one-shot container to finish. `restart: "no"` means a failure here
# is final: there is no later retry to hide it, so report the log instead of
# moving on and letting a dependent service fail confusingly.
wait_oneshot() {
  local svc=$1 name="${PROJECT}-${1}-1" tries=${2:-60} state rc
  for _ in $(seq 1 "$tries"); do
    state=$(docker inspect -f '{{.State.Status}}' "$name" 2>/dev/null || echo missing)
    case "$state" in
      exited)
        rc=$(docker inspect -f '{{.State.ExitCode}}' "$name")
        if [ "$rc" -eq 0 ]; then
          printf '  %-12s exit 0\n' "$svc"
          return 0
        fi
        printf '  %-12s FAILED exit %s\n\n--- log ---\n' "$svc" "$rc"
        docker logs --tail 20 "$name" 2>&1 | sed 's/^/  /' || true
        return 1
        ;;
      running) printf '.'; sleep 2; continue ;;
      missing) sleep 2; continue ;;
      created)
        # Stuck in Created is the signature of a killed `up -d`. Start it rather
        # than waiting for something that is not coming.
        echo "  $svc is stuck in Created; starting it"
        docker start "$name" >/dev/null || true
        sleep 2; continue
        ;;
      *) echo "  $svc state=$state" >&2; docker logs --tail 20 "$name" 2>&1 | sed 's/^/  /' || true; return 1 ;;
    esac
  done
  echo "  $svc did not finish in $((tries * 2))s" >&2
  docker logs --tail 20 "$name" 2>&1 | sed 's/^/  /' || true
  return 1
}

# --------------------------------------------------------------------- main

case "${1:-}" in
  --status) status; exit 0 ;;
esac

if [ "$(id -u)" -ne 0 ]; then
  exec sudo "$0" "$@"
fi

prerequisites

if [ "${1:-}" = "--fresh" ]; then
  echo "== destroying the partial stack (volumes are kept) =="
  "${C[@]}" down --remove-orphans 2>&1 | tail -5 || true
  # down leaves the one-shot containers behind in Created, and a Created
  # container is reused rather than recreated, so remove them explicitly.
  docker ps -aq --filter "name=$PROJECT" | while read -r c; do
    [ -n "$c" ] && docker rm -f "$c" >/dev/null 2>&1 || true
  done
fi

echo "== 1. clear stale compose processes =="
clear_stale

echo
echo "== 2. one-shot jobs, in order, each verified before the next =="
# secrets and data-init have no depends_on between them, but migrate needs
# postgres healthy, so postgres comes first here even though it is a daemon.
for svc in "${ONESHOTS[@]}"; do
  echo "-- $svc"
  # --no-deps is deliberately absent. `-d` alone resolves the dependency graph.
  "${C[@]}" up -d "$svc" 2>&1 | tail -3
  wait_oneshot "$svc"
done

echo
echo "== 3. daemons =="
# Order matters: supervisor must be healthy before api (api depends on it), and
# api must be healthy before web and worker. Passing them all at once would let
# compose start them in parallel, which is fine, but naming them keeps the log
# readable and lets a failure be attributed.
for svc in "${DAEMONS[@]}"; do
  echo "-- $svc"
  "${C[@]}" up -d "$svc" 2>&1 | tail -3
done

echo
echo "== 4. wait for health =="
for _ in $(seq 1 45); do
  unhealthy=$(docker ps --filter "name=$PROJECT" \
    --format '{{.Names}}' | while read -r c; do
      h=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$c")
      [ "$h" = "starting" ] && echo "$c"
    done | wc -l)
  [ "$unhealthy" -eq 0 ] && break
  printf '.'; sleep 4
done
echo

echo "== 5. result =="
docker ps -a --filter "name=$PROJECT" \
  --format '  {{.Names}}\t{{.Status}}' || true

echo
echo "== 6. the check that proves the secrets reached postgres =="
docker run --rm -v "${PROJECT}_secrets-postgres:/s:ro" busybox:1 \
  sh -c 'test -s /s/start && echo "  OK: /run/rakazo-secrets/start exists" || echo "  FAIL: no start wrapper"'

echo
echo "== 7. endpoints =="
curl -fsS -m 10 -k https://192.168.100.62:6443/realms/ai-workforce/.well-known/openid-configuration \
  >/dev/null && echo '  Keycloak OIDC discovery: 200' || echo '  Keycloak OIDC discovery: FAILED'
curl -fsS -m 10 http://192.168.30.231:4000/health/liveliness >/dev/null \
  && echo '  LiteLLM gateway: reachable' || echo '  LiteLLM gateway: unreachable'

echo
echo "Done. If any container is not Up (healthy), run: $0 --status"