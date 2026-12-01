#!/usr/bin/env bash
# Venue-laptop round trip on two real databases. Needs the main server running on $BASE against ./e2e.db
# (e.g. the e2e server on http://localhost:3322 after `npm run test:e2e:db`). Usage: BASE=http://localhost:3322 bash tests/venue/run.sh
set -euo pipefail
BASE="${BASE:-http://localhost:3322}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
step() { echo "== $*"; }
step "1. export a venue pack from the main database"
DATABASE_URL=file:./e2e.db npx tsx --tsconfig tsconfig.json tests/venue/roundtrip.ts export "$TMP/pack.json"
step "2. load it into an empty venue-laptop database"
DATABASE_URL="file:$TMP/venue.db" npx prisma db push --skip-generate >/dev/null
DATABASE_URL="file:$TMP/venue.db" npx tsx --tsconfig tsconfig.json scripts/venue-import.ts "$TMP/pack.json"
step "3. check in, start, score to a finish, submit and approve at the venue"
OUT=$(DATABASE_URL="file:$TMP/venue.db" UPLOAD_DIR="$TMP/uploads" npx tsx --tsconfig tsconfig.json tests/venue/roundtrip.ts score "$TMP/pack.json")
echo "$OUT"
EXPECT=$(echo "$OUT" | sed -E 's/^venue: //')
step "4. upload to the main server"
DATABASE_URL="file:$TMP/venue.db" npx tsx --tsconfig tsconfig.json scripts/venue-push.ts "$TMP/pack.json" "$BASE" | tail -1
step "5. the main database has the same result, events and check-in"
DATABASE_URL=file:./e2e.db npx tsx --tsconfig tsconfig.json tests/venue/roundtrip.ts check "$TMP/pack.json" "$EXPECT, attendance 1"
step "6. uploading again adds nothing"
DATABASE_URL="file:$TMP/venue.db" npx tsx --tsconfig tsconfig.json scripts/venue-push.ts "$TMP/pack.json" "$BASE" | tail -1
DATABASE_URL=file:./e2e.db npx tsx --tsconfig tsconfig.json tests/venue/roundtrip.ts check "$TMP/pack.json" "$EXPECT, attendance 1"
echo "Venue round trip: OK"
