param(
    [string]$RepoName = "rapid-word-retriever"
)

$ErrorActionPreference = "Stop"

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $ProjectRoot

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " NeuroRetriever (빠른 단어 인출기) - Public GitHub Publisher" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

gh auth status *> $null
if ($LASTEXITCODE -ne 0) {
    Write-Error "GitHub CLI is not authenticated. Run 'gh auth login' first."
    exit 1
}

$Owner = (gh api user --jq ".login").Trim()
Write-Host "[1/3] Authenticated as @$Owner" -ForegroundColor Green

$repoExists = $false
try {
    gh repo view "$Owner/$RepoName" *> $null
    if ($LASTEXITCODE -eq 0) {
        $repoExists = $true
    }
} catch {
    $repoExists = $false
}

if (-not $repoExists) {
    Write-Host "[2/3] Creating public repository '$Owner/$RepoName' and pushing 'main'..." -ForegroundColor Cyan
    gh repo create $RepoName --public --source=. --remote=origin --push --description "빠른 단어 인출기 (NeuroRetriever) — 1·2·3단어 분리 인출, ms/WPM 커스텀 속도 조절, 초성 선행 인출 및 망각곡선 SRS 기반 장기기억 고속 안착 트레이너"
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to create or push GitHub repository."
        exit 1
    }
} else {
    Write-Host "[2/3] Pushing updates to '$Owner/$RepoName'..." -ForegroundColor Cyan
    $remoteUrl = "https://github.com/$Owner/$RepoName.git"
    $existingRemotes = git remote
    if ($existingRemotes -contains "origin") {
        git remote set-url origin $remoteUrl
    } else {
        git remote add origin $remoteUrl
    }
    git push -u origin main
}

Write-Host "[3/3] Enabling GitHub Pages (branch: main, path: /)..." -ForegroundColor Cyan
try {
    gh api "repos/$Owner/$RepoName/pages" -X POST -f build_type=legacy -f "source[branch]=main" -f "source[path]=/" *> $null
} catch {
    Write-Host "      (GitHub Pages already active or initializing.)" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "==========================================================" -ForegroundColor Green
Write-Host " Published Successfully!" -ForegroundColor Green
Write-Host " - Public Repo  : https://github.com/$Owner/$RepoName" -ForegroundColor White
Write-Host " - GitHub Pages : https://$Owner.github.io/$RepoName/" -ForegroundColor Yellow
Write-Host "==========================================================" -ForegroundColor Green
