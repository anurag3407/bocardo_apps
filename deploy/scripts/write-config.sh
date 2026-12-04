#!/usr/bin/env bash
# Writes the host config from GitHub secrets/variables, so nobody has to SSH in to edit files.
#
#   API_ENV_FILE    (secret)   full contents of the API's .env; skipped when empty, keeping the file on disk
#   SUPABASE_SEND_SMS_HOOK_SECRET, DEV_OTP_WEBHOOK_URL, FIREBASE_SERVICE_ACCOUNT_BASE64, SUPABASE_SERVICE_ROLE_KEY (secrets, optional) upserted into api.env
#   GOOGLE_MAPS_API_KEY (secret) + GEO_PROVIDER / MAPS_ROUTING_TIER (variables, optional)  upserted into api.env
#   SENTRY_DSN, POSTHOG_API_KEY, POSTHOG_PERSONAL_API_KEY, SENTRY_AUTH_TOKEN (secrets, optional) and
#   POSTHOG_HOST, POSTHOG_PROJECT_ID, SENTRY_ORG (variables, optional)            upserted into api.env (telemetry)
#   TURN_SECRET     (secret, optional) enables the coturn relay: writes shared/turn.env and TURN_* into api.env
#                   (TURN_URLS / TURN_EXTERNAL_IP variables override the auto-detected public IP)
#   API_DOMAIN      (variable) e.g. api.bocardo.in — must resolve to this VPS
#   ACME_EMAIL      (variable) Let's Encrypt account email
#   API_REPLICAS, API_MEMORY_LIMIT, API_CPUS, API_HEAP_MB, DRAIN_SECONDS   (variables, optional)
set -Eeuo pipefail
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"

: "${API_DOMAIN:?set the API_DOMAIN repository variable}"
: "${ACME_EMAIL:?set the ACME_EMAIL repository variable}"

# deploy.env is `source`d by bash (lib.sh) and the domains land in the Caddyfile, so only accept
# values of the expected shape: a repository variable must never become shell or Caddy syntax.
check() { [[ -z "$2" || "$2" =~ $3 ]] || die "$1='$2' is not valid (expected $3)"; }
check API_DOMAIN "$API_DOMAIN" '^[A-Za-z0-9.-]+$'
check ADMIN_DOMAIN "${ADMIN_DOMAIN:-}" '^[A-Za-z0-9.-]+$'
check ACME_EMAIL "$ACME_EMAIL" '^[^[:space:]@\$`"'"'"';]+@[A-Za-z0-9.-]+$'
check API_REPLICAS "${API_REPLICAS:-}" '^[1-9][0-9]?$'
check API_MEMORY_LIMIT "${API_MEMORY_LIMIT:-}" '^[0-9]+[kmgKMG]?$'
check API_CPUS "${API_CPUS:-}" '^[0-9]+(\.[0-9]+)?$'
check API_HEAP_MB "${API_HEAP_MB:-}" '^[0-9]+$'
check DRAIN_SECONDS "${DRAIN_SECONDS:-}" '^[0-9]+$'

mkdir -p "$SHARED_DIR" "$STATE_DIR"
umask 077

if [[ -n "${API_ENV_FILE:-}" ]]; then
  # Keep the host's DEPLOY_SECRET across a rewrite unless the secret supplies one: the running API
  # and publish-apk.sh must agree on it, and regenerating it on every write broke APK publishing.
  old_deploy_secret="$(grep -E '^DEPLOY_SECRET=' "$SHARED_DIR/api.env" 2>/dev/null | tail -n1 || true)"
  # strip CRLF from values pasted on Windows/macOS editors
  printf '%s\n' "$API_ENV_FILE" | tr -d '\r' >"$SHARED_DIR/api.env.tmp"
  if [[ -n "$old_deploy_secret" ]] && ! grep -q '^DEPLOY_SECRET=' "$SHARED_DIR/api.env.tmp"; then
    printf '%s\n' "$old_deploy_secret" >>"$SHARED_DIR/api.env.tmp"
  fi
  mv -f "$SHARED_DIR/api.env.tmp" "$SHARED_DIR/api.env"
  log "api.env updated from the API_ENV_FILE secret"
elif [[ -s "$SHARED_DIR/api.env" ]]; then
  log "API_ENV_FILE secret is empty; keeping the existing api.env"
else
  die "no API env: add the API_ENV_FILE secret (contents of a production api/.env)"
fi

# Operator-managed values travel as their own small secrets, so nobody has to re-paste the whole
# env file just to rotate the SMS hook secret. Empty secrets leave the existing value untouched.
apply_secret() {
  local key="$1" value="$2" tmp="$SHARED_DIR/api.env.merge"
  [[ -z "$value" ]] && return 0
  grep -v "^${key}=" "$SHARED_DIR/api.env" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  mv -f "$tmp" "$SHARED_DIR/api.env"
}
apply_secret SUPABASE_SEND_SMS_HOOK_SECRET "${SUPABASE_SEND_SMS_HOOK_SECRET:-}"
apply_secret DEV_OTP_WEBHOOK_URL "${DEV_OTP_WEBHOOK_URL:-}"
apply_secret FIREBASE_SERVICE_ACCOUNT_BASE64 "${FIREBASE_SERVICE_ACCOUNT_BASE64:-}"
apply_secret SUPABASE_SERVICE_ROLE_KEY "${SUPABASE_SERVICE_ROLE_KEY:-}"

# ── Google Maps (server key, IP-restricted to this VPS) ────────────────────────
apply_secret GOOGLE_MAPS_API_KEY "${GOOGLE_MAPS_API_KEY:-}"
if [[ -n "${GOOGLE_MAPS_API_KEY:-}" ]]; then
  apply_secret GEO_PROVIDER "${GEO_PROVIDER:-google}"
  apply_secret MAPS_ROUTING_TIER "${MAPS_ROUTING_TIER:-essentials}"
fi

# ── Telemetry: Sentry (errors) + PostHog (analytics); the console reads both back ─
apply_secret SENTRY_DSN "${SENTRY_DSN:-}"
apply_secret SENTRY_AUTH_TOKEN "${SENTRY_AUTH_TOKEN:-}"
apply_secret SENTRY_ORG "${SENTRY_ORG:-}"
apply_secret POSTHOG_API_KEY "${POSTHOG_API_KEY:-}"
apply_secret POSTHOG_PERSONAL_API_KEY "${POSTHOG_PERSONAL_API_KEY:-}"
apply_secret POSTHOG_PROJECT_ID "${POSTHOG_PROJECT_ID:-}"
if [[ -n "${POSTHOG_API_KEY:-}" ]]; then
  apply_secret POSTHOG_HOST "${POSTHOG_HOST:-https://us.i.posthog.com}"
fi

# ── TURN relay for in-app calls ────────────────────────────────────────────────
if [[ -n "${TURN_SECRET:-}" ]]; then
  turn_ip="${TURN_EXTERNAL_IP:-}"
  if [[ -z "$turn_ip" ]]; then
    # GCE metadata first, then a public echo service
    turn_ip="$(curl -fsS -m 3 -H 'Metadata-Flavor: Google' \
      http://169.254.169.254/computeMetadata/v1/instance/network-interfaces/0/access-configs/0/external-ip 2>/dev/null \
      || curl -fsS -m 5 https://api.ipify.org 2>/dev/null || true)"
  fi
  [[ "$turn_ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die "could not determine the public IPv4 for TURN; set the TURN_EXTERNAL_IP variable"
  printf 'TURN_SECRET=%s\nTURN_REALM=%s\nTURN_EXTERNAL_IP=%s\n' "$TURN_SECRET" "${TURN_REALM:-bocardo.in}" "$turn_ip" >"$SHARED_DIR/turn.env.tmp"
  mv -f "$SHARED_DIR/turn.env.tmp" "$SHARED_DIR/turn.env"
  apply_secret TURN_SECRET "$TURN_SECRET"
  apply_secret TURN_URLS "${TURN_URLS:-turn:${turn_ip}:3478?transport=udp,turn:${turn_ip}:3478?transport=tcp}"
  log "TURN relay configured for $turn_ip"
fi

# The release endpoint must not share APP_SECRET with delivery-OTP derivation.
# Generate once per host when the operator has not supplied a dedicated secret;
# publish-apk.sh reads the same value from this file.
if ! grep -q '^DEPLOY_SECRET=' "$SHARED_DIR/api.env"; then
  printf 'DEPLOY_SECRET=%s\n' "$(openssl rand -hex 32)" >>"$SHARED_DIR/api.env"
  log "generated DEPLOY_SECRET in api.env (release publishing only)"
fi

public_url="$(sed -n 's/^API_PUBLIC_URL=//p' "$SHARED_DIR/api.env" | tail -1 | tr -d "\"'")"
if [[ "$public_url" != "https://$API_DOMAIN" ]]; then
  warn "API_PUBLIC_URL is '$public_url' but API_DOMAIN is '$API_DOMAIN'; QStash callbacks go to API_PUBLIC_URL"
fi

if [[ -n "${ADMIN_ENV_FILE:-}" ]]; then
  printf '%s\n' "$ADMIN_ENV_FILE" | tr -d '\r' >"$SHARED_DIR/admin.env.tmp"
  mv -f "$SHARED_DIR/admin.env.tmp" "$SHARED_DIR/admin.env"
  log "admin.env updated from the ADMIN_ENV_FILE secret"
fi

cat >"$SHARED_DIR/deploy.env.tmp" <<EOF
# Written by deploy/scripts/write-config.sh from repository variables. Edits here are overwritten.
API_DOMAIN=$API_DOMAIN
ADMIN_DOMAIN=${ADMIN_DOMAIN:-admin.bocardo.in}
ACME_EMAIL=$ACME_EMAIL
API_REPLICAS=${API_REPLICAS:-2}
API_MEMORY_LIMIT=${API_MEMORY_LIMIT:-512m}
API_CPUS=${API_CPUS:-1.0}
API_HEAP_MB=${API_HEAP_MB:-384}
DRAIN_SECONDS=${DRAIN_SECONDS:-15}
EOF
mv -f "$SHARED_DIR/deploy.env.tmp" "$SHARED_DIR/deploy.env"
log "deploy.env written (domain $API_DOMAIN, ${API_REPLICAS:-2} replicas)"
