# Opens a Stockwatch backup on this computer.
# Usage (in PowerShell, in the stockwatch folder):
#   .\scripts\open-backup.ps1 "$HOME\Downloads\stockwatch-backup-2026-12-02.zip"
# It asks for your backup password, then unpacks the backup into a folder next to the file.
# Nothing is sent anywhere.
param([Parameter(Mandatory = $true)][string]$File)

$ErrorActionPreference = "Stop"
$openssl = "C:\Program Files\Git\usr\bin\openssl.exe"
if (-not (Test-Path $openssl)) { throw "Couldn't find openssl. It comes with Git for Windows; install Git first." }
$File = (Resolve-Path $File).Path

# GitHub downloads arrive as a .zip holding the encrypted file.
$work = Join-Path (Split-Path $File) ([IO.Path]::GetFileNameWithoutExtension($File) + "-opened")
New-Item -ItemType Directory -Force $work | Out-Null
$enc = $File
if ($File -like "*.zip") {
  Expand-Archive -Path $File -DestinationPath $work -Force
  $enc = (Get-ChildItem $work -Filter *.tgz.enc | Select-Object -First 1).FullName
  if (-not $enc) { throw "No backup inside that zip." }
}

$sec = Read-Host "Backup password" -AsSecureString
$env:SW_BACKUP_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringAuto([Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec))
try {
  $tgz = Join-Path $work "backup.tgz"
  & $openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -pass env:SW_BACKUP_PASSWORD -in $enc -out $tgz
  if ($LASTEXITCODE -ne 0) { throw "Wrong password, or the file is damaged." }
} finally {
  Remove-Item Env:SW_BACKUP_PASSWORD
}
tar -xzf $tgz -C $work
Remove-Item $tgz
Write-Host ""
Write-Host "Opened into: $work"
Write-Host "  public.dump   all Stockwatch tables, rules and functions"
Write-Host "  auth.dump     the sign-in accounts"
Write-Host "  users.csv     list of accounts (id, email)"
Write-Host "  restored.txt  what the nightly check restored (tables and row counts)"
Write-Host "Keep this folder private: it holds your business data. Delete it when you're done."
