# Activates repository-managed Git hooks (including .githooks/pre-push) on Windows.
$ErrorActionPreference = "Stop"

$repoRoot = (& git rev-parse --show-toplevel).Trim()
if ($LASTEXITCODE -ne 0 -or [string]::IsNullOrWhiteSpace($repoRoot)) {
    throw "Failed to resolve Git repository root."
}

$hooksPath = ($repoRoot -replace "\\", "/") + "/.githooks"

$worktreeConfigured = $false
$prevErrorAction = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
    & git -C $repoRoot config extensions.worktreeConfig true 2>$null
    if ($LASTEXITCODE -eq 0) {
        & git -C $repoRoot config --worktree core.hooksPath $hooksPath 2>$null
        if ($LASTEXITCODE -eq 0) {
            $worktreeConfigured = $true
            Write-Host "Configured worktree-scoped core.hooksPath=$hooksPath for $repoRoot"
        }
    }
} finally {
    $ErrorActionPreference = $prevErrorAction
}

if (-not $worktreeConfigured) {
    & git -C $repoRoot config core.hooksPath $hooksPath
    if ($LASTEXITCODE -ne 0) {
        throw "Failed to configure core.hooksPath=$hooksPath"
    }
    Write-Host "Configured core.hooksPath=$hooksPath for $repoRoot"
}

$agyCmd = Get-Command agy -ErrorAction SilentlyContinue
$localAgy = if ($env:LOCALAPPDATA) { Join-Path $env:LOCALAPPDATA "agy\bin\agy.exe" } else { "" }
if (-not $agyCmd -and (-not $localAgy -or -not (Test-Path $localAgy))) {
    Write-Warning "'agy' CLI not found in PATH. Install Antigravity CLI before pushing."
}
