param(
    [switch]$CheckOnly
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$BackendDir = Join-Path $RepoRoot "backend"
$WebDir = Join-Path $RepoRoot "web"
$PythonExe = Join-Path $BackendDir ".venv\Scripts\python.exe"
$NodeDir = Join-Path $env:LOCALAPPDATA "Programs\nodejs"

if (Test-Path $NodeDir) {
    $env:PATH = "$NodeDir;$env:PATH"
}

$NpmCmd = (Get-Command npm.cmd -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source)
if (-not (Test-Path $PythonExe)) {
    throw "Backend venv Python not found at $PythonExe"
}
if (-not $NpmCmd) {
    throw "npm.cmd not found. Restart your terminal or ensure Node.js is installed in $NodeDir"
}

if ($CheckOnly) {
    Write-Output "RepoRoot: $RepoRoot"
    Write-Output "PythonExe: $PythonExe"
    Write-Output "NpmCmd: $NpmCmd"
    exit 0
}

Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$BackendDir'; & '$PythonExe' -m uvicorn baymax.api.main:app --port 8000 --reload"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "Set-Location '$BackendDir'; & '$PythonExe' -m baymax.agent.worker dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$env:PATH = '$NodeDir;' + `$env:PATH; Set-Location '$WebDir'; npm.cmd run dev"

Write-Output "Started BAYMAX backend (:8000), agent worker, and web (:3000)."
