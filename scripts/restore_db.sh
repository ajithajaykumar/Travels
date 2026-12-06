#!/usr/bin/env bash
set -euo pipefail

if [[ $# -lt 1 ]]; then
  echo "Usage: $0 <path-to-backup.dump.gz> [target-db]" >&2
  exit 1
fi

BACKUP_FILE="$1"
ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
set -a
# shellcheck disable=SC1091
source "${ROOT_DIR}/.env"
set +a
TARGET_DB="${2:-${POSTGRES_DB}}"

echo "Restoring ${BACKUP_FILE} into database ${TARGET_DB}..."
gunzip -c "${BACKUP_FILE}" | docker exec -i aurelia-postgres pg_restore -U "${POSTGRES_OWNER_USER}" -d "${TARGET_DB}" --clean --if-exists --no-owner
echo "Restore complete."
