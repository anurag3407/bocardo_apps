#!/usr/bin/env bash
# Build and release the Bocardo Admin Panel on this host, wired into Caddy at ADMIN_DOMAIN.
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

SHA=""
TAG=""
while (($#)); do
  case "$1" in
    --sha) SHA="${2:?--sha needs a value}"; shift 2 ;;
    --image-tag) TAG="${2:?--image-tag needs a value}"; shift 2 ;;
    *) die "unknown argument: $1" ;;
  esac
done

load_config
[[ -s "$SHARED_DIR/admin.env" ]] || die "missing $SHARED_DIR/admin.env"
take_lock
cd "$REPO_ROOT"

# Load NEXT_PUBLIC_* build-time args from admin.env
set -a
# shellcheck disable=SC1091
source "$SHARED_DIR/admin.env"
set +a

: "${NEXT_PUBLIC_API_URL:?NEXT_PUBLIC_API_URL is required in admin.env}"
: "${NEXT_PUBLIC_SUPABASE_URL:?NEXT_PUBLIC_SUPABASE_URL is required in admin.env}"
: "${NEXT_PUBLIC_SUPABASE_ANON_KEY:?NEXT_PUBLIC_SUPABASE_ANON_KEY is required in admin.env}"

SHA="${SHA:-$(git -C "$REPO_ROOT" rev-parse HEAD 2>/dev/null || echo manual)}"
TAG="${TAG:-${SHA:0:12}}"

group "docker build $ADMIN_IMAGE:$TAG"
DOCKER_BUILDKIT=1 docker build \
  --pull \
  --build-arg "GIT_SHA=$SHA" \
  --build-arg "NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL" \
  --build-arg "NEXT_PUBLIC_SUPABASE_URL=$NEXT_PUBLIC_SUPABASE_URL" \
  --build-arg "NEXT_PUBLIC_SUPABASE_ANON_KEY=$NEXT_PUBLIC_SUPABASE_ANON_KEY" \
  --build-arg "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=${NEXT_PUBLIC_GOOGLE_MAPS_API_KEY:-}" \
  --build-arg "NEXT_PUBLIC_POSTHOG_KEY=${NEXT_PUBLIC_POSTHOG_KEY:-}" \
  --build-arg "NEXT_PUBLIC_POSTHOG_HOST=${NEXT_PUBLIC_POSTHOG_HOST:-https://us.i.posthog.com}" \
  --build-arg "NEXT_PUBLIC_SENTRY_DSN=${NEXT_PUBLIC_SENTRY_DSN:-}" \
  --build-arg "NEXT_PUBLIC_RELEASE=bocardo-admin@${SHA:0:12}" \
  --build-arg "SENTRY_ORG=${SENTRY_ORG:-}" \
  ${SENTRY_AUTH_TOKEN:+--secret "id=sentry_token,env=SENTRY_AUTH_TOKEN"} \
  --tag "$ADMIN_IMAGE:$TAG" \
  "$REPO_ROOT/admin-panel"
endgroup

docker network inspect "$EDGE_NETWORK" >/dev/null 2>&1 || docker network create "$EDGE_NETWORK" >/dev/null

# Ensure Caddyfile has the admin block and reload Caddy if changed
sed -e "s/__API_DOMAIN__/$API_DOMAIN/g" -e "s/__ADMIN_DOMAIN__/$ADMIN_DOMAIN/g" -e "s/__ACME_EMAIL__/$ACME_EMAIL/g" "$CADDY_TEMPLATE" >"$CADDY_DIR/Caddyfile.next"
if ! cmp -s "$CADDY_DIR/Caddyfile.next" "$CADDY_DIR/Caddyfile" 2>/dev/null; then
  if caddy_running; then
    docker exec "$CADDY_CONTAINER" caddy validate --config /etc/caddy/Caddyfile.next --adapter caddyfile >/dev/null ||
      die "new Caddyfile failed validation"
    mv -f "$CADDY_DIR/Caddyfile.next" "$CADDY_DIR/Caddyfile"
    caddy_reload
    log "Caddyfile updated and reloaded"
  else
    mv -f "$CADDY_DIR/Caddyfile.next" "$CADDY_DIR/Caddyfile"
  fi
else
  rm -f "$CADDY_DIR/Caddyfile.next"
fi

group "start bocardo-admin"
# Keep the running image reference so a bad release can be rolled back.
previous_ref="$(docker inspect -f '{{.Config.Image}}' bocardo-admin 2>/dev/null || true)"
IMAGE_TAG="$TAG" docker compose -p bocardo-admin -f "$ADMIN_COMPOSE" up -d --no-build --force-recreate --remove-orphans
endgroup

wait_healthy() {
  local deadline=$((SECONDS + 120)) state status health
  while :; do
    state="$(docker inspect -f '{{.State.Status}} {{.State.Health.Status}}' bocardo-admin 2>/dev/null || echo 'missing none')"
    read -r status health <<<"$state"
    [[ "$health" == healthy ]] && return 0
    [[ "$status" == running ]] || return 1
    ((SECONDS < deadline)) || return 1
    sleep 2
  done
}

if ! wait_healthy; then
  if [[ -n "$previous_ref" && "$previous_ref" == *:* ]]; then
    prev_tag="${previous_ref##*:}"
    warn "bocardo-admin $TAG is unhealthy — rolling back to $prev_tag"
    IMAGE_TAG="$prev_tag" docker compose -p bocardo-admin -f "$ADMIN_COMPOSE" up -d --no-build --force-recreate --remove-orphans || true
    wait_healthy || warn "rollback container is also unhealthy; manual intervention needed"
  else
    die "bocardo-admin not healthy after 120s and no previous image is available to roll back to"
  fi
fi
log "bocardo-admin healthy"

if caddy_running; then
  code="$(curl -sS -o /dev/null -w '%{http_code}' --max-time 5 --resolve "$ADMIN_DOMAIN:443:127.0.0.1" "https://$ADMIN_DOMAIN/api/health" 2>/dev/null || echo 000)"
  if [[ "$code" == 200 ]]; then
    log "https://$ADMIN_DOMAIN/api/health returned 200"
  else
    warn "TLS check via Caddy returned HTTP $code (ensure DNS for $ADMIN_DOMAIN points to this VPS for Let's Encrypt)"
  fi
fi

# Keep newest 3 admin images
n=0
while read -r old_tag; do
  n=$((n + 1))
  [[ $n -le 3 || "$old_tag" == "$TAG" ]] && continue
  docker rmi "$ADMIN_IMAGE:$old_tag" >/dev/null 2>&1 || true
done < <(docker image ls "$ADMIN_IMAGE" --format '{{.CreatedAt}}\t{{.Tag}}' | sort -r | cut -f2)

log "released admin $TAG — https://$ADMIN_DOMAIN"
