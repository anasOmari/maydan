#!/usr/bin/env bash
# Maydan smoke checks (T25) — run against local or staging API.
#   BASE_URL=https://api.example.com ./scripts/smoke.sh
set -uo pipefail
base="${BASE_URL:-http://localhost:3000}"
fail=0
check() { # name expected_status path
  code="$(curl -s -o /dev/null -w '%{http_code}' "${base}$3")"
  if [ "${code}" = "$2" ]; then echo "OK: $1 -> ${code}"; else echo "FAIL: $1 -> ${code} (expected $2)"; fail=1; fi
}
check "auth/me without token rejected" 401 /auth/me
check "farm listings public, cheapest first" 200 "/listings?section=farm"
check "tourism listings public" 200 "/listings?section=tourism"
check "market listings public" 200 "/listings?section=market"
check "farm listings paginated" 200 "/listings?section=farm&page=1&limit=20"
check "invalid pagination rejected" 400 "/listings?section=farm&limit=51"
check "farm listings search + price range" 200 "/listings?section=farm&q=test&minPrice=0&maxPrice=1000"
check "invalid price range rejected" 400 "/listings?section=farm&minPrice=200&maxPrice=100"
check "invalid price rejected" 400 "/listings?section=farm&minPrice=-1"
# q=احمد (percent-encoded): Arabic-normalized search endpoint accepts it
check "arabic normalized search" 200 "/listings?section=farm&q=%D8%A7%D8%AD%D9%85%D8%AF"
check "browse newest + verified only" 200 "/listings?section=farm&sort=newest&verifiedOnly=true"
check "browse highest price" 200 "/listings?section=farm&sort=price_desc"
check "invalid sort rejected" 400 "/listings?section=farm&sort=price_asc"
check "invalid verifiedOnly rejected" 400 "/listings?section=farm&verifiedOnly=yes"
# T48: creating a booking without a token is rejected (overlap itself
# needs an authenticated dated booking, covered by unit tests).
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/bookings")"
if [ "${code}" = 401 ]; then echo "OK: create booking without token rejected -> ${code}"; else echo "FAIL: create booking without token -> ${code} (expected 401)"; fail=1; fi
# T51-T53: abuse-guarded endpoints reject unauthenticated calls
# (OTP cap / report dedup / chat flood need auth+DB, covered by unit tests).
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/trust/reports")"
if [ "${code}" = 401 ]; then echo "OK: create report without token rejected -> ${code}"; else echo "FAIL: create report without token -> ${code} (expected 401)"; fail=1; fi
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/chat/start")"
if [ "${code}" = 401 ]; then echo "OK: start chat without token rejected -> ${code}"; else echo "FAIL: start chat without token -> ${code} (expected 401)"; fail=1; fi
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"planCode":"pro_farm"}' "${base}/subscriptions")"
if [ "${code}" = 401 ]; then echo "OK: subscribe without token rejected -> ${code}"; else echo "FAIL: subscribe without token -> ${code} (expected 401)"; fail=1; fi
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/listings")"
if [ "${code}" = 401 ]; then echo "OK: create listing without token rejected -> ${code}"; else echo "FAIL: create listing without token -> ${code} (expected 401)"; fail=1; fi
# T57-T59: favorites / role assignment / KYC guards reject unauthenticated
# calls (eligibility, banned and cap rules need auth+DB, covered by unit tests).
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/trust/favorites")"
if [ "${code}" = 401 ]; then echo "OK: favorite without token rejected -> ${code}"; else echo "FAIL: favorite without token -> ${code} (expected 401)"; fail=1; fi
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{"code":"merchant"}' "${base}/users/me/roles")"
if [ "${code}" = 401 ]; then echo "OK: add role without token rejected -> ${code}"; else echo "FAIL: add role without token -> ${code} (expected 401)"; fail=1; fi
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/kyc/documents")"
if [ "${code}" = 401 ]; then echo "OK: KYC submit without token rejected -> ${code}"; else echo "FAIL: KYC submit without token -> ${code} (expected 401)"; fail=1; fi
# T60-T62: push-token / review / complete guards reject unauthenticated
# calls (caps, rating bounds, atomic settlement need auth+DB, unit tests).
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/notifications/push-token")"
if [ "${code}" = 401 ]; then echo "OK: push token without token rejected -> ${code}"; else echo "FAIL: push token without token -> ${code} (expected 401)"; fail=1; fi
# T63-T65: delegate accept rejects unauthenticated; health stays up and
# rate-limit headers present on a normal route.
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' -d '{}' "${base}/bookings/00000000-0000-0000-0000-000000000000/delegate/accept")"
if [ "${code}" = 401 ]; then echo "OK: delegate accept without token rejected -> ${code}"; else echo "FAIL: delegate accept without token -> ${code} (expected 401)"; fail=1; fi
check "health endpoint" 200 /health
# T66-T68: readiness gate, request-id header, unified error contract.
check "ready endpoint" 200 /ready
if curl -s -D - -o /dev/null "${base}/health" | grep -qi '^x-request-id:'; then echo "OK: x-request-id header present"; else echo "FAIL: x-request-id header missing"; fail=1; fi
err_body="$(curl -s "${base}/no-such-route-t68")"
case "${err_body}" in *'"statusCode":404'*'"requestId"'*) echo "OK: error contract 404 with requestId";; *) echo "FAIL: error contract body: ${err_body}"; fail=1;; esac
if curl -s -D - -o /dev/null "${base}/listings?section=farm" | grep -qi '^x-ratelimit-remaining:'; then echo "OK: rate-limit header present"; else echo "FAIL: rate-limit header missing"; fail=1; fi
[ "${fail}" = 0 ] && echo "OK: smoke passed (${base})" || { echo "FAIL: smoke"; exit 1; }
