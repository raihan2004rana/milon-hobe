#!/usr/bin/env bash
# Milon Hobe — PostgreSQL Encrypted Custom-Format Backup Script (Production Reference)
# Requires: DATABASE_URL, BACKUP_DIR, optional GPG_RECIPIENT or AGE_RECIPIENT.
# NEVER run against an unintended database. Store backups in restricted off-host encrypted storage.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_DIR:?BACKUP_DIR is required}"

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT_FILE="${BACKUP_DIR}/milon_hobe_${TIMESTAMP}.dump"

mkdir -p "${BACKUP_DIR}"
umask 077

pg_dump --format=custom --no-owner --no-acl --file="${OUT_FILE}" "${DATABASE_URL}"
sha256sum "${OUT_FILE}" > "${OUT_FILE}.sha256"

if [ -n "${GPG_RECIPIENT:-}" ]; then
  gpg --batch --yes --encrypt --recipient "${GPG_RECIPIENT}" --output "${OUT_FILE}.gpg" "${OUT_FILE}"
  rm -f "${OUT_FILE}"
  echo "Encrypted backup created: ${OUT_FILE}.gpg"
else
  echo "WARNING: Unencrypted backup created at ${OUT_FILE}. Set GPG_RECIPIENT or encrypt at storage layer."
fi
