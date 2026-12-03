#!/usr/bin/env bash
# Copy a freshly built release APK onto the VPS release host, register it with the API, and verify both are live.
# Usage: publish-apk.sh <customer|restaurant|rider> <version> <versionCode> <apkPath> [force:true|false] [releaseNotes]
set -euo pipefail

APP="${1:?app required (customer|restaurant|rider)}"
VERSION="${2:?version required}"
VERSION_CODE="${3:?versionCode required}"
APK_PATH="${4:?apk path required}"
FORCE="${5:-false}"
RELEASE_NOTES="${6:-}"

case "$APP" in
  customer|restaurant|rider) ;;
  *) echo "error: invalid app '$APP'" >&2; exit 1 ;;
esac
[[ -f "$APK_PATH" ]] || { echo "error: APK not found at $APK_PATH" >&2; exit 1; }
[[ "$VERSION_CODE" =~ ^[0-9]+$ ]] || { echo "error: versionCode must be numeric" >&2; exit 1; }

# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
load_config

install -d -m 755 "$RELEASES_DIR"
FILE_NAME="bocardo-${APP}-${VERSION}.apk"
LATEST_NAME="bocardo-${APP}-latest.apk"
install -m 644 "$APK_PATH" "$RELEASES_DIR/$FILE_NAME"
install -m 644 "$APK_PATH" "$RELEASES_DIR/$LATEST_NAME"

# Keep only the newest 5 versioned APKs per app so VPS disk stays bounded
mapfile -t old_apks < <(ls -1t "$RELEASES_DIR"/bocardo-"${APP}"-[0-9]*.apk 2>/dev/null | tail -n +6 || true)
if (( ${#old_apks[@]} > 0 )); then
  rm -f "${old_apks[@]}"
fi

APK_URL="https://${API_DOMAIN}/releases/${FILE_NAME}"

# Optional: serve APKs from Cloudflare R2 (free egress, CDN) instead of the VPS. ~190 MB per download
# otherwise leaves the VPS as paid egress and competes with API traffic. Enabled when all of
# R2_ENDPOINT, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and APK_PUBLIC_BASE_URL are set.
# The VPS copy above stays as a fallback for /releases/ links already in the wild.
if [[ -n "${R2_BUCKET:-}" && -n "${R2_ENDPOINT:-}" && -n "${R2_ACCESS_KEY_ID:-}" && -n "${R2_SECRET_ACCESS_KEY:-}" && -n "${APK_PUBLIC_BASE_URL:-}" ]]; then
  [[ "$APK_PUBLIC_BASE_URL" =~ ^https://[A-Za-z0-9.-]+(/[A-Za-z0-9._/-]*)?$ ]] || die "APK_PUBLIC_BASE_URL must be an https URL"
  [[ "$R2_BUCKET" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || die "R2_BUCKET '$R2_BUCKET' is not a bucket name"
  r2_put() {
    # credentials reach the container through the environment, never argv
    AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID" AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY" docker run --rm \
      -e AWS_ACCESS_KEY_ID -e AWS_SECRET_ACCESS_KEY -e AWS_DEFAULT_REGION=auto \
      -e AWS_REQUEST_CHECKSUM_CALCULATION=when_required -e AWS_RESPONSE_CHECKSUM_VALIDATION=when_required \
      -v "$RELEASES_DIR:/data:ro" amazon/aws-cli:2.43.2 \
      s3 cp "/data/$1" "s3://$R2_BUCKET/$1" --endpoint-url "$R2_ENDPOINT" \
      --content-type application/vnd.android.package-archive --cache-control "$2" --only-show-errors
  }
  r2_put "$FILE_NAME" "public, max-age=31536000, immutable" || die "upload of $FILE_NAME to R2 failed"
  r2_put "$LATEST_NAME" "public, max-age=300" || die "upload of $LATEST_NAME to R2 failed"
  APK_URL="${APK_PUBLIC_BASE_URL%/}/${FILE_NAME}"
  log "uploaded ${FILE_NAME} to R2 bucket ${R2_BUCKET}"
fi
# the VPS copy is checked through local Caddy; an R2 URL is checked over the internet
resolve=()
[[ "$APK_URL" == "https://${API_DOMAIN}/"* ]] && resolve=(--resolve "${API_DOMAIN}:443:127.0.0.1")

read_secret() {
  local name="$1"
  local line value
  line="$(grep -E "^${name}=" "$SHARED_DIR/api.env" | tail -n1 || true)"
  value="${line#${name}=}"
  value="${value%\"}"; value="${value#\"}"
  value="${value%\'}"; value="${value#\'}"
  printf '%s' "$value"
}

# Prefer the dedicated release secret; fall back to APP_SECRET for hosts that
# have not been migrated yet.
DEPLOY_SECRET="$(read_secret DEPLOY_SECRET)"
if [[ -z "$DEPLOY_SECRET" ]]; then
  DEPLOY_SECRET="$(read_secret APP_SECRET)"
  warn "DEPLOY_SECRET missing from api.env; falling back to APP_SECRET"
fi
[[ -n "$DEPLOY_SECRET" ]] || die "DEPLOY_SECRET/APP_SECRET missing from $SHARED_DIR/api.env"

json_payload() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
app, version, vc, apk_url, force, notes = sys.argv[1:7]
body = {"app": app, "version": version, "versionCode": int(vc), "apkUrl": apk_url, "force": force == "true"}
if notes.strip():
    body["releaseNotes"] = notes.strip()
sys.stdout.write(json.dumps(body))
' "$@"
  else
    node -e '
const [app, version, vc, apkUrl, force, notes] = process.argv.slice(1);
const body = { app, version, versionCode: Number(vc), apkUrl, force: force === "true" };
if (notes && notes.trim()) body.releaseNotes = notes.trim();
process.stdout.write(JSON.stringify(body));
' "$@"
  fi
}

verify_app_config() {
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import json, sys
cfg = json.loads(sys.argv[1])
if cfg.get("latestVersion") != sys.argv[2] or cfg.get("apkUrl") != sys.argv[3]:
    sys.stderr.write(f"app-config mismatch: {cfg}\n")
    sys.exit(1)
' "$@"
  else
    node -e '
const cfg = JSON.parse(process.argv[1]);
if (cfg.latestVersion !== process.argv[2] || cfg.apkUrl !== process.argv[3]) {
  console.error("app-config mismatch:", cfg);
  process.exit(1);
}
' "$@"
  fi
}

PAYLOAD="$(json_payload "$APP" "$VERSION" "$VERSION_CODE" "$APK_URL" "$FORCE" "$RELEASE_NOTES")"

# Private temp files: the secret goes to curl through a header file, not argv (visible in `ps`).
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"
printf 'x-deploy-secret: %s\n' "$DEPLOY_SECRET" >"$work/headers"

# Wait up to 240s in case a concurrent API · deploy is reloading Caddy or swapping containers
deadline=$((SECONDS + 240))
while (( SECONDS < deadline )); do
  if curl -fsI "${resolve[@]}" "$APK_URL" >/dev/null 2>&1; then
    break
  fi
  sleep 3
done
curl -fsI "${resolve[@]}" "$APK_URL" >/dev/null || die "APK not reachable at $APK_URL"

deadline=$((SECONDS + 240))
status=""
while (( SECONDS < deadline )); do
  status="$(curl -sS -o "$work/resp.json" -w '%{http_code}' \
    --resolve "${API_DOMAIN}:443:127.0.0.1" \
    -X POST "https://${API_DOMAIN}/internal/releases" \
    -H 'content-type: application/json' \
    -H "@$work/headers" \
    -d "$PAYLOAD" || true)"
  if [[ "$status" == "200" || "$status" == "201" ]]; then
    break
  fi
  sleep 3
done
if [[ "$status" != "200" && "$status" != "201" ]]; then
  cat "$work/resp.json" >&2 || true
  die "POST /internal/releases failed with HTTP $status"
fi

# Verify live public /app-config endpoint returns the newly published version
cfg_json="$(curl -fsS --resolve "${API_DOMAIN}:443:127.0.0.1" "https://${API_DOMAIN}/app-config/${APP}")"
verify_app_config "$cfg_json" "$VERSION" "$APK_URL"

log "published ${APP} v${VERSION} (${VERSION_CODE}) -> ${APK_URL}"
