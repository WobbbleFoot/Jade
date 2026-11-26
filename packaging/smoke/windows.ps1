# Windows packaging smoke test (P16.02).
#  - NSIS: silent per-user install, then check the .apkg/.colpkg associations and the athena://
#    URL protocol in the registry, the installed exe and legal files; then silent uninstall.
#  - MSI: administrative extract (no install), then check the exe and legal files are in the
#    package and the Extension/Registry tables declare the associations and the scheme.
#
#   pwsh packaging/smoke/windows.ps1 [-Bundle <dir>]
param([string]$Bundle)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
if (-not $Bundle) {
  $target = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { Join-Path $root 'target' }
  $Bundle = Join-Path $target 'release\bundle'
}
$script:fails = 0
function Pass($m) { Write-Host "  ok    $m" }
function Fail($m) { Write-Host "  FAIL  $m"; $script:fails++ }
function Check($cond, $m) { if ($cond) { Pass $m } else { Fail $m } }

function Check-Legal($dir, $label) {
  foreach ($f in 'LICENSE', 'THIRD_PARTY_NOTICES.md') {
    $hit = Get-ChildItem -Path $dir -Recurse -File -Filter $f -ErrorAction SilentlyContinue |
      Where-Object { $_.Directory.Name -eq 'legal' -and $_.Length -gt 1000 } | Select-Object -First 1
    Check ([bool]$hit) "$label legal\$f"
  }
}

# ---- NSIS ----
$setup = Get-ChildItem (Join-Path $Bundle 'nsis') -Filter '*-setup.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($setup) {
  Write-Host "nsis: $($setup.Name)"
  $p = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
  Check ($p.ExitCode -eq 0) "silent install exit code ($($p.ExitCode))"
  $conf = Get-Content (Join-Path $root 'app\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json
  $installDir = Join-Path $env:LOCALAPPDATA $conf.productName
  $exe = Get-ChildItem $installDir -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
  Check ([bool]$exe) "app exe installed in $installDir"
  Check-Legal $installDir 'nsis'
  foreach ($ext in '.apkg', '.colpkg') {
    Check (Test-Path "Registry::HKEY_CLASSES_ROOT\$ext") "association $ext registered"
  }
  $proto = "Registry::HKEY_CLASSES_ROOT\athena"
  Check ((Test-Path $proto) -and ($null -ne (Get-ItemProperty $proto -Name 'URL Protocol' -ErrorAction SilentlyContinue))) 'athena:// URL protocol registered'
  $uninstaller = Get-ChildItem $installDir -Filter 'uninstall*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($uninstaller) { Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -Wait | Out-Null }
} else { Fail 'no NSIS installer found' }

# ---- MSI ----
$msi = Get-ChildItem (Join-Path $Bundle 'msi') -Filter '*.msi' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($msi) {
  Write-Host "msi: $($msi.Name)"
  $extract = Join-Path $env:RUNNER_TEMP 'athena-msi'
  if (-not $env:RUNNER_TEMP) { $extract = Join-Path ([IO.Path]::GetTempPath()) 'athena-msi' }
  $p = Start-Process msiexec.exe -ArgumentList '/a', "`"$($msi.FullName)`"", '/qn', "TARGETDIR=`"$extract`"" -Wait -PassThru
  Check ($p.ExitCode -eq 0) "administrative extract exit code ($($p.ExitCode))"
  Check ([bool](Get-ChildItem $extract -Recurse -Filter '*.exe' -ErrorAction SilentlyContinue)) 'app exe in package'
  Check-Legal $extract 'msi'

  $installer = New-Object -ComObject WindowsInstaller.Installer
  $db = $installer.GetType().InvokeMember('OpenDatabase', 'InvokeMethod', $null, $installer, @($msi.FullName, 0))
  function Query($sql) {
    $rows = @()
    try {
      $view = $db.GetType().InvokeMember('OpenView', 'InvokeMethod', $null, $db, @($sql))
      $view.GetType().InvokeMember('Execute', 'InvokeMethod', $null, $view, $null) | Out-Null
      while ($rec = $view.GetType().InvokeMember('Fetch', 'InvokeMethod', $null, $view, $null)) {
        $rows += $rec.GetType().InvokeMember('StringData', 'GetProperty', $null, $rec, 1)
      }
    } catch { }
    return $rows
  }
  $exts = Query 'SELECT `Extension` FROM `Extension`'
  $keys = Query 'SELECT `Key` FROM `Registry`'
  foreach ($ext in 'apkg', 'colpkg') {
    Check (($exts -contains $ext) -or ($keys | Where-Object { $_ -like "*.$ext*" })) "msi declares .$ext"
  }
  Check ([bool]($keys | Where-Object { $_ -match '(^|\\)athena($|\\)' })) 'msi registers athena://'
} else { Fail 'no MSI found' }

Write-Host ''
if ($script:fails -gt 0) { Write-Host "windows smoke: $($script:fails) failure(s)"; exit 1 }
Write-Host 'windows smoke: ok'
exit 0
