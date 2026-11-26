# Windows build doctor (P16.08, docs/BUILDING.md). Checks every prerequisite and prints the
# exact fix for anything missing.
#
#   powershell -ExecutionPolicy Bypass -File tools\doctor.ps1 [-Strict]
param([switch]$Strict)
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot

$rustVersion = (Select-String -Path "$root\rust-toolchain.toml" -Pattern '^channel\s*=\s*"(.+)"').Matches[0].Groups[1].Value
$nodeMajor = (Get-Content "$root\.nvmrc" -Raw).Trim().TrimStart('v')
$pnpmVersion = (Select-String -Path "$root\app\package.json" -Pattern '"packageManager":\s*"pnpm@([^"]+)"').Matches[0].Groups[1].Value
$justVersion = '1.59.0'
$nextestVersion = '0.9.152'
$denyVersion = '0.21.0'

$script:fails = 0
$script:warns = 0
function Ok($what) { Write-Host "  ok      $what" -ForegroundColor Green }
function Bad($what, $fix) {
  Write-Host "  MISSING $what" -ForegroundColor Red
  Write-Host "          fix: $fix"
  $script:fails++
}
function Opt($what, $fix) {
  if ($Strict) { Bad $what $fix; return }
  Write-Host "  optional $what" -ForegroundColor Yellow
  Write-Host "          fix: $fix"
  $script:warns++
}
function Have($cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

Write-Host "Athena build doctor (Windows)`n"
Write-Host "Toolchains"
if (Have rustup) {
  if ((rustup toolchain list) -match "^$([regex]::Escape($rustVersion))") { Ok "Rust $rustVersion (rust-toolchain.toml)" }
  else { Bad "Rust $rustVersion toolchain" "rustup toolchain install $rustVersion --profile minimal -c rustfmt -c clippy" }
} else { Bad 'rustup' 'winget install --id Rustlang.Rustup -e' }

if (Have node) {
  $v = (node --version).Trim()
  if ($v -match "^v$nodeMajor\.") { Ok "Node $v (.nvmrc: $nodeMajor)" }
  else { Bad "Node $nodeMajor (found $v)" "winget install --id OpenJS.NodeJS.LTS -e  # or nvm-windows: nvm install $nodeMajor" }
} else { Bad "Node $nodeMajor" 'winget install --id OpenJS.NodeJS.LTS -e' }

if ((Have pnpm) -and ((pnpm --version).Trim() -eq $pnpmVersion)) { Ok "pnpm $pnpmVersion" }
elseif (Have corepack) { Bad "pnpm $pnpmVersion" "corepack enable; corepack prepare pnpm@$pnpmVersion --activate" }
else { Bad "pnpm $pnpmVersion" 'npm install -g corepack; corepack enable' }

Write-Host "`nDisk space"
$minGb = if ($env:ATHENA_MIN_FREE_GB) { [int]$env:ATHENA_MIN_FREE_GB } else { 15 }
$drive = (Get-Item $root).PSDrive
$freeGb = [math]::Floor($drive.Free / 1GB)
if ($freeGb -lt $minGb) { Bad "at least $minGb GB free on $($drive.Name): (have $freeGb GB)" 'free space, or set CARGO_TARGET_DIR to a bigger disk; a build uses ~10 GB of target\' }
else { Ok "$freeGb GB free (need $minGb GB)" }

Write-Host "`nPlatform"
$vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
$msvc = $null
if (Test-Path $vswhere) {
  $msvc = & $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
}
if ($msvc) { Ok "MSVC C++ build tools ($msvc)" }
else { Bad 'MSVC C++ build tools' 'winget install --id Microsoft.VisualStudio.2022.BuildTools -e --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"' }

$wv2Keys = @(
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
  'HKLM:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}',
  'HKCU:\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}'
)
if ($wv2Keys | Where-Object { Test-Path $_ }) { Ok 'WebView2 runtime' }
else { Bad 'WebView2 runtime' 'winget install --id Microsoft.EdgeWebView2Runtime -e' }

Write-Host "`nDev and check tools (needed for 'just check', not for building)"
if (Have just) { Ok "just $((just --version).Trim())" } else { Opt "just $justVersion" "cargo install just --locked --version $justVersion" }
cargo nextest --version *> $null
if ($LASTEXITCODE -eq 0) { Ok 'cargo-nextest' } else { Opt "cargo-nextest $nextestVersion" "cargo install cargo-nextest --locked --version $nextestVersion" }
cargo deny --version *> $null
if ($LASTEXITCODE -eq 0) { Ok 'cargo-deny' } else { Opt "cargo-deny $denyVersion" "cargo install cargo-deny --locked --version $denyVersion" }
if (Have bash) { Ok 'bash (Git Bash, for tools/*.sh)' } else { Opt 'bash (for tools/build-release.sh and gates)' 'winget install --id Git.Git -e' }

Write-Host ''
if ($script:fails -gt 0) {
  Write-Host "doctor: $($script:fails) required prerequisite(s) missing. Run the fixes above, then re-run tools\doctor.ps1."
  exit 1
}
Write-Host "doctor: ready to build ($($script:warns) optional tool(s) missing)."
exit 0
