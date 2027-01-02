# Milon Hobe — PostgreSQL Backup Script (Windows PowerShell Reference)
# Usage:
#   $env:DATABASE_URL="postgresql://..."
#   $env:BACKUP_DIR="D:\secure-backups\milon-hobe"
#   .\infrastructure\scripts\backup-postgres.ps1
# Store backups in encrypted, access-restricted off-host storage. Never commit backups to Git.

param(
  [string]$DatabaseUrl = $env:DATABASE_URL,
  [string]$BackupDir = $env:BACKUP_DIR
)

$ErrorActionPreference = 'Stop'

if ([string]::IsNullOrWhiteSpace($DatabaseUrl)) {
  throw 'DATABASE_URL is required.'
}
if ([string]::IsNullOrWhiteSpace($BackupDir)) {
  throw 'BACKUP_DIR is required.'
}

New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
$timestamp = (Get-Date).ToUniversalTime().ToString('yyyyMMddTHHmmssZ')
$outFile = Join-Path $BackupDir "milon_hobe_$timestamp.dump"

& pg_dump --format=custom --no-owner --no-acl --file=$outFile $DatabaseUrl
if ($LASTEXITCODE -ne 0) {
  throw "pg_dump failed with exit code $LASTEXITCODE"
}

$hash = (Get-FileHash -Path $outFile -Algorithm SHA256).Hash.ToLower()
"$hash  $(Split-Path $outFile -Leaf)" | Set-Content -Path "$outFile.sha256" -Encoding Ascii

Write-Host "Backup created: $outFile"
Write-Host "SHA-256 checksum saved: $outFile.sha256"
Write-Warning 'Encrypt this dump before copying to off-host retention storage.'
