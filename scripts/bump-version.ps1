# Gives every script and stylesheet link in index.html a new ?v= stamp, so after a release
# browsers fetch the new files together instead of mixing cached old ones with new ones.
# Run before committing a release:  powershell -ExecutionPolicy Bypass -File scripts\bump-version.ps1
$root = Split-Path $PSScriptRoot -Parent
$file = Join-Path $root "index.html"
$stamp = Get-Date -Format "yyyy-MM-dd-HHmm"
$enc = New-Object System.Text.UTF8Encoding($false)
$html = [IO.File]::ReadAllText($file, $enc)
$html = [regex]::Replace($html, '((?:src|href)="(?:js/[\w-]+\.js|styles\.css))\?v=[\w-]+"', "`$1?v=$stamp`"")
[IO.File]::WriteAllText($file, $html, $enc)
Write-Host "index.html now uses ?v=$stamp"
