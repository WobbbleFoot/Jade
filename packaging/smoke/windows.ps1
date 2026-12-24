# Windows packaging smoke test (P16.02).
#  - NSIS: silent per-user install, then check the .apkg/.colpkg associations and the jade://
#    URL protocol in the registry, the installed exe and legal files; then silent uninstall.
#    The uninstaller's own window is opened too: its checkbox must say what it deletes, fit, and be
#    off (SAFE-EDGES). In CI it is then ticked, to see that only this app id's folders go.
#  - MSI: administrative extract (no install), then check the exe and legal files are in the
#    package, the Extension/Registry tables declare the associations and the scheme, and nothing in
#    it names the app's data folder (an MSI uninstall keeps the data).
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

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class Dialogs {
  delegate bool EnumProc(IntPtr window, IntPtr data);
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, EnumProc f, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll")] static extern bool GetClientRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PostMessage(IntPtr window, uint message, IntPtr w, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, StringBuilder l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll", EntryPoint = "SendMessageTimeoutW")] static extern IntPtr SendMessageTimeoutPtr(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  // WM_GETTEXT: GetWindowText can't read a control of another process.
  static string Text(IntPtr window) {
    var text = new StringBuilder(512);
    IntPtr result;
    SendMessageTimeout(window, 0x000D, (IntPtr)text.Capacity, text, 2, 5000, out result);
    return text.ToString();
  }
  // The dialog of the process that has a control with this text, and that control.
  public static IntPtr[] Find(int process, string text) {
    var found = new List<IntPtr>();
    EnumWindows((window, data) => {
      uint owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner == (uint)process) {
        EnumChildWindows(window, (child, more) => {
          if (found.Count == 0 && Text(child) == text) { found.Add(window); found.Add(child); }
          return true;
        }, IntPtr.Zero);
      }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  public static int Width(IntPtr window) { Rect r; GetClientRect(window, out r); return r.Right; }
  public static long Checked(IntPtr box) { // BM_GETCHECK; -1: no answer
    IntPtr result;
    return SendMessageTimeoutPtr(box, 0x00F0, IntPtr.Zero, IntPtr.Zero, 2, 5000, out result) == IntPtr.Zero ? -1 : (long)result;
  }
  public static void Check(IntPtr box) { // BM_SETCHECK
    IntPtr result;
    SendMessageTimeoutPtr(box, 0x00F1, (IntPtr)1, IntPtr.Zero, 2, 5000, out result);
  }
  public static void Command(IntPtr dialog, int id) { PostMessage(dialog, 0x0111, (IntPtr)id, IntPtr.Zero); } // WM_COMMAND
}
'@

# In place (`_?=`): without it the uninstaller goes on in a copy of itself that nobody waits for.
function Start-Uninstaller($exe, $dir, [string[]]$more) {
  Start-Process -FilePath $exe -ArgumentList (@($more) + "_?=$dir" | Where-Object { $_ }) -PassThru
}

# The uninstaller's window. With $delete the checkbox is ticked and the uninstall runs, otherwise it is closed.
function Check-Uninstaller($exe, $dir, [bool]$delete, [string[]]$own) {
  $texts = Get-Content (Join-Path $root 'packaging\windows\English.nsh') -Raw
  $text = [regex]::Match($texts, '(?m)^LangString deleteAppData \S+ "(.+)"\s*$').Groups[1].Value
  $p = Start-Uninstaller $exe $dir
  $found = @()
  for ($i = 0; $i -lt 60 -and $found.Count -eq 0; $i++) {
    Start-Sleep -Milliseconds 500
    $found = @([Dialogs]::Find($p.Id, $text))
  }
  Check ($text -and $found.Count -eq 2) "the uninstaller's checkbox says: $text"
  if ($found.Count -eq 2) {
    $dialog, $box = $found
    Check ([Dialogs]::Checked($box) -eq 0) 'the checkbox is off'
    # 20 pixels for the box itself; NSIS dialogs use MS Shell Dlg 8.
    $font = New-Object System.Drawing.Font 'Microsoft Sans Serif', 8.25
    $needs = [System.Windows.Forms.TextRenderer]::MeasureText($text, $font).Width + 20
    $has = [Dialogs]::Width($box)
    Check ($needs -le $has) "the text fits ($needs of $has pixels)"
    if ($delete) {
      [Dialogs]::Check($box)
      [Dialogs]::Command($dialog, 1) # Uninstall
      for ($i = 0; $i -lt 120 -and ($own | Where-Object { Test-Path $_ }); $i++) { Start-Sleep -Milliseconds 500 }
    } else {
      [Dialogs]::Command($dialog, 2) # Cancel
    }
    Start-Sleep -Seconds 2
  }
  if (-not $p.HasExited) { Stop-Process -Id $p.Id -Force }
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
  $proto = "Registry::HKEY_CLASSES_ROOT\jade"
  Check ((Test-Path $proto) -and ($null -ne (Get-ItemProperty $proto -Name 'URL Protocol' -ErrorAction SilentlyContinue))) 'jade:// URL protocol registered'
  $uninstaller = Get-ChildItem $installDir -Filter 'uninstall*.exe' -ErrorAction SilentlyContinue | Select-Object -First 1
  Check ([bool]$uninstaller) 'uninstaller installed'
  if ($uninstaller) {
    $id = $conf.identifier
    $own = (Join-Path $env:APPDATA $id), (Join-Path $env:LOCALAPPDATA $id)
    # Never on a machine where the app was used: ticking the box deletes its data.
    $try = $env:CI -and -not ($own | Where-Object { Test-Path $_ })
    if ($try) {
      # Folders that must stay: the earlier app id's (if this is not it), and one with a longer name.
      $migrate = Get-Content (Join-Path $root 'app\src-tauri\src\profile\migrate.rs') -Raw
      $before = [regex]::Match($migrate, 'PREVIOUS_APP_ID: &str = "([^"]+)"').Groups[1].Value
      Check ([bool]$before) 'the earlier app id is known'
      $others = @("$id.other", $before) | Where-Object { $_ -and $_ -ne $id } |
        ForEach-Object { (Join-Path $env:APPDATA $_), (Join-Path $env:LOCALAPPDATA $_) } |
        Where-Object { -not (Test-Path $_) }
      foreach ($dir in @($own) + @($others)) {
        New-Item -ItemType Directory -Force (Join-Path $dir 'profiles') | Out-Null
        Set-Content (Join-Path $dir 'profiles\test.txt') 'kept or not'
      }
      $kept = { param($dirs) -not ($dirs | Where-Object { -not (Test-Path (Join-Path $_ 'profiles\test.txt')) }) }
      (Start-Uninstaller $uninstaller.FullName $installDir '/S').WaitForExit(120000) | Out-Null
      Check (& $kept (@($own) + @($others))) 'a silent uninstall keeps the data'
      Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait
      Check-Uninstaller $uninstaller.FullName $installDir $true $own
      Check (-not ($own | Where-Object { Test-Path $_ })) "with the checkbox on, the data of $id is deleted"
      Check (& $kept $others) "and nothing else is ($($others.Count) other folders)"
      $others | ForEach-Object { Remove-Item -Recurse -Force $_ }
    } else {
      Check-Uninstaller $uninstaller.FullName $installDir $false $own
      (Start-Uninstaller $uninstaller.FullName $installDir '/S').WaitForExit(120000) | Out-Null
    }
    # Run in place, it can't delete itself.
    Remove-Item -Recurse -Force $installDir -ErrorAction SilentlyContinue
  }
} else { Fail 'no NSIS installer found' }

# ---- MSI ----
$msi = Get-ChildItem (Join-Path $Bundle 'msi') -Filter '*.msi' -ErrorAction SilentlyContinue | Select-Object -First 1
if ($msi) {
  Write-Host "msi: $($msi.Name)"
  $extract = Join-Path $env:RUNNER_TEMP 'jade-msi'
  if (-not $env:RUNNER_TEMP) { $extract = Join-Path ([IO.Path]::GetTempPath()) 'jade-msi' }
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
  Check ([bool]($keys | Where-Object { $_ -match '(^|\\)jade($|\\)' })) 'msi registers jade://'
  $id = (Get-Content (Join-Path $root 'app\src-tauri\tauri.conf.json') -Raw | ConvertFrom-Json).identifier
  $folders = Query 'SELECT `DefaultDir` FROM `Directory`'
  $actions = Query 'SELECT `Target` FROM `CustomAction`'
  Check ($folders.Count -gt 0) "msi folders read ($($folders.Count))"
  Check (-not (@($folders) + @($actions) | Where-Object { $_ -like "*$id*" })) 'msi leaves the data folder alone'
} else { Fail 'no MSI found' }

Write-Host ''
if ($script:fails -gt 0) { Write-Host "windows smoke: $($script:fails) failure(s)"; exit 1 }
Write-Host 'windows smoke: ok'
exit 0
