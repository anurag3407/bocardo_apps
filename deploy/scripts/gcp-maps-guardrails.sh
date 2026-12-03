#!/usr/bin/env bash
# Google Maps cost guardrails for the bocardo GCP project. Run once from your own machine with
# gcloud logged in as the project owner; safe to re-run (it sets values, it does not add).
#
#   bash deploy/scripts/gcp-maps-guardrails.sh                     quotas + billing budget alert
#   ANDROID_SHA1=AA:BB:... bash deploy/scripts/gcp-maps-guardrails.sh   also lock the Android key
#
# What it does:
#  1. Per-API daily quotas. A hard backstop about 3x above the API's own MAPS_DAILY_* budgets,
#     which fail open if Redis is down. Paid Places features the code never calls are set to 0,
#     so a leaked or misused key cannot run them up.
#  2. A monthly billing budget with email alerts at 50 / 90 / 100 % (alerts only; Google never
#     stops billing on a budget, which is why the quotas exist).
#  3. Optionally: restrict "Bocardo Android apps (Maps SDK)" to the three package names signed
#     with your RELEASE keystore. Do not use the React Native debug key (5E:8F:16:06:…:F6:25):
#     it is public.
set -Eeuo pipefail

PROJECT="${PROJECT:-bocardo}"
BUDGET_INR="${BUDGET_INR:-5000}"
ANDROID_KEY_UID="${ANDROID_KEY_UID:-3d83397c-4377-4b60-bc5f-575bd13e3092}"

token="$(gcloud auth print-access-token)"
base="https://serviceusage.googleapis.com/v1beta1/projects/$PROJECT/services"

cap() { # service metric per-day-limit
  local svc="$1" metric="$2" value="$3" m out
  m="$(printf '%s' "$svc/$metric" | sed 's#/#%2F#g')"
  out="$(curl -sS -X POST -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    "$base/$svc/consumerQuotaMetrics/$m/limits/%2Fd%2Fproject/consumerOverrides?force=true" \
    -d "{\"overrideValue\":\"$value\"}")"
  if grep -q '"error"' <<<"$out"; then
    # an override already exists: update it in place
    local name
    name="$(curl -sS -H "Authorization: Bearer $token" \
      "$base/$svc/consumerQuotaMetrics/$m/limits/%2Fd%2Fproject/consumerOverrides" |
      sed -n 's/.*"name": "\([^"]*consumerOverrides[^"]*\)".*/\1/p' | head -1)"
    [[ -n "$name" ]] || { echo "  ✗ $svc/$metric: $out" >&2; return 1; }
    curl -sS -X PATCH -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
      "https://serviceusage.googleapis.com/v1beta1/$name?force=true" -d "{\"overrideValue\":\"$value\"}" >/dev/null
  fi
  echo "  ✓ $svc/$metric = $value/day"
}

echo "== 1. daily quota caps"
cap places.googleapis.com AutocompletePlacesRequest 6000
cap places.googleapis.com GetPlaceRequest 1500
cap places.googleapis.com SearchTextRequest 0
cap places.googleapis.com SearchNearbyRequest 0
cap places.googleapis.com GetPhotoMediaRequest 0
cap routes.googleapis.com compute_routes_requests 3000
cap routes.googleapis.com compute_route_matrix_elements 5000
cap geocoding-backend.googleapis.com billable_default 1000
cap maps-backend.googleapis.com billable_default 1000

echo "== 2. billing budget alert (₹$BUDGET_INR / month)"
account="$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)' | sed 's#billingAccounts/##')"
gcloud services enable billingbudgets.googleapis.com --project "$PROJECT"
if gcloud billing budgets list --billing-account="$account" --format='value(displayName)' 2>/dev/null | grep -qx 'Bocardo monthly'; then
  echo "  budget 'Bocardo monthly' already exists"
else
  gcloud billing budgets create --billing-account="$account" --display-name='Bocardo monthly' \
    --budget-amount="${BUDGET_INR}INR" --filter-projects="projects/$PROJECT" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.9 --threshold-rule=percent=1.0 \
    --threshold-rule=percent=1.0,basis=forecasted-spend
  echo "  ✓ alerts go to the billing account's admins by email"
fi

if [[ -n "${ANDROID_SHA1:-}" ]]; then
  echo "== 3. Android Maps key → release-signed apps only"
  [[ "$ANDROID_SHA1" =~ ^([0-9A-Fa-f]{2}:){19}[0-9A-Fa-f]{2}$ ]] || { echo "ANDROID_SHA1 must look like AA:BB:…(20 bytes)" >&2; exit 1; }
  # test builds (app.bocardo.*.test) are signed with the public React Native debug key; the
  # Android Maps SDK is free, so letting those packages use the key costs nothing
  DEBUG_SHA1="5E:8F:16:06:2E:A3:CD:2C:4A:0D:54:78:76:BA:A6:F3:8C:AB:F6:25"
  [[ "$(tr '[:lower:]' '[:upper:]' <<<"$ANDROID_SHA1")" != "$DEBUG_SHA1" ]] ||
    { echo "that is the public React Native debug key; use the release keystore's SHA-1" >&2; exit 1; }
  gcloud services api-keys update "$ANDROID_KEY_UID" --project "$PROJECT" \
    --allowed-application="sha1_fingerprint=$ANDROID_SHA1,package_name=app.bocardo.customer" \
    --allowed-application="sha1_fingerprint=$ANDROID_SHA1,package_name=app.bocardo.rider" \
    --allowed-application="sha1_fingerprint=$ANDROID_SHA1,package_name=app.bocardo.restaurant" \
    --allowed-application="sha1_fingerprint=$DEBUG_SHA1,package_name=app.bocardo.customer.test" \
    --allowed-application="sha1_fingerprint=$DEBUG_SHA1,package_name=app.bocardo.rider.test" \
    --allowed-application="sha1_fingerprint=$DEBUG_SHA1,package_name=app.bocardo.restaurant.test"
  echo "  ✓ restricted (release apps + the .test builds, which are debug-signed)"
fi
echo "done"
