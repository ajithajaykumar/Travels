#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
set -a
# shellcheck disable=SC1091
source "${ROOT_DIR}/.env"
set +a

BACKUP_DIR="${ROOT_DIR}/backups"
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/aurelia_${STAMP}.dump.gz"

echo "Creating compressed PostgreSQL backup at ${OUT_FILE}..."
docker exec aurelia-postgres pg_dump -U "${POSTGRES_OWNER_USER}" -d "${POSTGRES_DB}" -Fc | gzip > "${OUT_FILE}"
chmod 600 "${OUT_FILE}"
echo "Backup complete: ${OUT_FILE}"
