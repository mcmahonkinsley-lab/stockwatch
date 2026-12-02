#!/usr/bin/env bash
# Prints what's in a database (scripts/backup-counts.sql). Usage: backup-counts.sh <connection string>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
psql "$1" -At -q -v ON_ERROR_STOP=1 -f "$here/backup-counts.sql" | grep -E '^(table|policies|functions|triggers|views) '
