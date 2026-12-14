# PowerShell script to start DocSpace Backend and Frontend on Windows

$rootDir = Split-Path -Parent $PSScriptRoot
$backendDir = Join-Path $rootDir "backend"
$pidsDir = Join-Path $rootDir ".pids"
$logsDir = Join-Path $rootDir "logs"

New-Item -ItemType Directory -Force -Path $pidsDir | Out-Null
New-Item -ItemType Directory -Force -Path $logsDir | Out-Null

Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  Starting DocSpace Platform Servers (Windows) " -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan

$envLocal = Join-Path $rootDir ".env.development.local"
if (-not (Test-Path $envLocal)) {
    Set-Content -Path $envLocal -Value @(
        "# Keep NEXT_PUBLIC_API_URL empty so browser requests use same-origin /api/v1/* proxy",
        "NEXT_PUBLIC_API_URL=",
        "BACKEND_INTERNAL_URL=http://127.0.0.1:8000"
    )
    Write-Host "[i] Created .env.development.local using same-origin /api/v1/* proxy -> http://127.0.0.1:8000" -ForegroundColor Gray
} else {
    $envLines = @(Get-Content -Path $envLocal)
    $updated = $false
    $newLines = @(foreach ($line in $envLines) {
        if ($line -match '^NEXT_PUBLIC_API_URL=http://(localhost|127\.0\.0\.1):8000\s*$') {
            $updated = $true
            "NEXT_PUBLIC_API_URL="
        } else {
            $line
        }
    })
    if ($updated) {
        if (-not ($newLines | Where-Object { $_ -match '^BACKEND_INTERNAL_URL=' })) {
            $newLines += "BACKEND_INTERNAL_URL=http://127.0.0.1:8000"
        }
        Set-Content -Path $envLocal -Value $newLines
        Write-Host "[i] Migrated .env.development.local to same-origin /api/v1/* proxy -> http://127.0.0.1:8000" -ForegroundColor Gray
    }
}

# 1. Check Backend (Port 8000)
$backendConn = Get-NetTCPConnection -LocalPort 8000 -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -gt 0 } | Select-Object -First 1
if ($backendConn) {
    Write-Host "[!] Backend port 8000 is already in use by PID $($backendConn.OwningProcess)." -ForegroundColor Yellow
} else {
    Write-Host "[*] Starting FastAPI Backend on port 8000..." -ForegroundColor Green
    $pythonExe = Join-Path $backendDir ".venv\Scripts\python.exe"
    if (-not (Test-Path $pythonExe)) {
        $pythonExe = "python"
    }
    
    $backendProcess = Start-Process -FilePath $pythonExe `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--app-dir", "`"$backendDir`"", "--host", "0.0.0.0", "--port", "8000", "--reload" `
        -WorkingDirectory $backendDir `
        -RedirectStandardOutput (Join-Path $logsDir "backend.log") `
        -RedirectStandardError (Join-Path $logsDir "backend-error.log") `
        -WindowStyle Hidden `
        -PassThru

    Set-Content -Path (Join-Path $pidsDir "backend.pid") -Value $backendProcess.Id
    Write-Host "   [OK] Backend started (PID: $($backendProcess.Id))" -ForegroundColor Green
}

# 2. Check Frontend (Port 3000)
$frontendConn = Get-NetTCPConnection -LocalPort 3000 -ErrorAction SilentlyContinue | Where-Object { $_.OwningProcess -gt 0 } | Select-Object -First 1
if ($frontendConn) {
    Write-Host "[!] Frontend port 3000 is already in use by PID $($frontendConn.OwningProcess)." -ForegroundColor Yellow
} else {
    Write-Host "[*] Starting Next.js Frontend on port 3000..." -ForegroundColor Green
    
    $npmCmd = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npmCmd) { $npmCmd = "npm.cmd" }
    
    $frontendProcess = Start-Process -FilePath $npmCmd `
        -ArgumentList "run", "dev" `
        -WorkingDirectory $rootDir `
        -RedirectStandardOutput (Join-Path $logsDir "frontend.log") `
        -RedirectStandardError (Join-Path $logsDir "frontend-error.log") `
        -WindowStyle Hidden `
        -PassThru

    Set-Content -Path (Join-Path $pidsDir "frontend.pid") -Value $frontendProcess.Id
    Write-Host "   [OK] Frontend started (PID: $($frontendProcess.Id))" -ForegroundColor Green
}

Write-Host ""
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  DocSpace Platform is Live!" -ForegroundColor Cyan
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  Frontend Web:       http://localhost:3000" -ForegroundColor White
Write-Host "  Backend API:        http://localhost:8000" -ForegroundColor White
Write-Host "  API Docs (Swagger): http://localhost:8000/docs" -ForegroundColor White
Write-Host "  To stop servers:    powershell -File scripts/stop-servers.ps1" -ForegroundColor Yellow
Write-Host "==================================================" -ForegroundColor Cyan
