#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env"
PYTHON_BIN="${ROOT_DIR}/backend/.venv/bin/python3"
if [[ ! -x "${PYTHON_BIN}" ]]; then
  PYTHON_BIN="python3"
fi

# Parse .env safely without executing values as shell code
while IFS= read -r line || [[ -n "$line" ]]; do
  [[ -z "$line" || "$line" == \#* ]] && continue
  if [[ "$line" =~ ^([A-Za-z_][A-Za-z0-9_]*)=(.*)$ ]]; then
    key="${BASH_REMATCH[1]}"
    val="${BASH_REMATCH[2]}"
    val="${val%\"}"
    val="${val#\"}"
    val="${val%\'}"
    val="${val#\'}"
    export "$key=$val"
  fi
done < "${ENV_FILE}"

if [[ -z "${BACKUP_ENCRYPTION_KEY:-}" ]]; then
  echo "ERROR: BACKUP_ENCRYPTION_KEY must be set in .env for authenticated AES-256-GCM backups." >&2
  exit 1
fi

BACKUP_DIR="${ROOT_DIR}/backups"
mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}"

STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
TMP_GZ="$(mktemp "${BACKUP_DIR}/.tmp_${STAMP}_XXXXXX.dump.gz")"
OUT_FILE="${BACKUP_DIR}/aurelia_${STAMP}.dump.gz.gcm"
trap 'rm -f "${TMP_GZ}"' EXIT

echo "Creating AES-256-GCM authenticated encrypted PostgreSQL backup at ${OUT_FILE}..."
docker exec aurelia-postgres pg_dump -U "${POSTGRES_OWNER_USER}" -d "${POSTGRES_DB}" -Fc | gzip -c > "${TMP_GZ}"
"${PYTHON_BIN}" "${ROOT_DIR}/scripts/backup_crypto.py" encrypt "${TMP_GZ}" "${OUT_FILE}"
rm -f "${TMP_GZ}"
chmod 600 "${OUT_FILE}"
echo "Backup complete: ${OUT_FILE}"
