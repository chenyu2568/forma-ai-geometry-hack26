$ErrorActionPreference = 'Stop'
Set-Location (Split-Path $PSScriptRoot -Parent)
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
$port = if ($env:FORMA_PORT) { $env:FORMA_PORT } else { '10020' }
Write-Host "Forma: http://localhost:$port"
