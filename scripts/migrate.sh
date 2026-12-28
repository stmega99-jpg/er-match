#!/usr/bin/env bash
# Apply db/migrations/*.sql in order. Needs DATABASE_URL and psql.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}"
for f in "$(dirname "$0")"/../db/migrations/*.sql; do
  echo "applying $f"
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done
