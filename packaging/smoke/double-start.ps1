# Two launches of the app close together, each with a file, must leave one process with one visible
# main window that answers, and both files must reach its page (START-LINKS). For the Windows CI
# job: the second launch's message can reach the first process while it is still building its
# window, so each round starts the second one a little later.
#
#   pnpm -C app tauri build --debug --no-bundle     (a plain cargo build has no page in it)
#   powershell packaging/smoke/double-start.ps1 -Exe target/debug/jade-app.exe
#
# The files are found by name through UI Automation: the Import sheet shows the first one, and the
# other one once that sheet is cancelled. Written for Windows PowerShell 5.1, so ASCII only.
# It starts the real app on the user's real profile and ends it by force: CI only.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
if (-not $env:CI) { throw 'CI only: this opens and kills the app on your own profile.' }
$Exe = (Resolve-Path $Exe).Path
$process = [IO.Path]::GetFileNameWithoutExtension($Exe)
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$conf = Get-Content (Join-Path $root 'app/src-tauri/tauri.conf.json') -Raw | ConvertFrom-Json
$title = $conf.app.windows[0].title

Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
public static class AppWindows {
  delegate bool EnumProc(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr data);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint process);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int max);
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr w, IntPtr l, uint flags, uint ms, out IntPtr result);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  public static bool Visible(IntPtr window) { return IsWindowVisible(window); }
  public static IntPtr[] Titled(int process, string title) {
    var found = new List<IntPtr>();
    EnumWindows((window, data) => {
      uint owner;
      GetWindowThreadProcessId(window, out owner);
      if (owner == (uint)process) {
        var text = new StringBuilder(256);
        GetWindowText(window, text, text.Capacity);
        if (text.ToString() == title) found.Add(window);
      }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
  // WM_NULL: only a thread that still runs its message loop returns from it.
  public static bool Answers(IntPtr window) {
    IntPtr result;
    return SendMessageTimeout(window, 0, IntPtr.Zero, IntPtr.Zero, 0, 10000, out result) != IntPtr.Zero;
  }
}
'@

$files = foreach ($n in 'one', 'two', 'three') {
  $path = Join-Path ([IO.Path]::GetTempPath()) "double start $n.apkg"
  Set-Content -Path $path -Value 'not a deck: the Import sheet only shows its name'
  $path
}
function Start-App($file) { Start-Process -FilePath $Exe -ArgumentList "`"$file`"" -PassThru }
function Running { @(Get-Process -Name $process -ErrorAction SilentlyContinue) }

# What is wrong now, or nothing.
function Problem {
  $running = @(Running)
  if ($running.Count -ne 1) { return "$($running.Count) processes" }
  $windows = @([AppWindows]::Titled($running[0].Id, $title))
  if ($windows.Count -ne 1) { return "$($windows.Count) main windows" }
  if (-not [AppWindows]::Visible($windows[0])) { return 'the main window is hidden' }
  if (-not [AppWindows]::Answers($windows[0])) { return 'the main window does not answer' }
}

# Waits until $test gives something other than nothing or $false, and returns it.
function Wait-For($seconds, [scriptblock]$test) {
  $deadline = (Get-Date).AddSeconds($seconds)
  do {
    $got = & $test
    if ($got) { return $got }
    Start-Sleep -Milliseconds 500
  } while ((Get-Date) -lt $deadline)
}

# The elements of the main window's page with one of these exact names.
function Find-Named([string[]]$names) {
  $running = @(Running)
  if ($running.Count -ne 1) { return }
  $windows = @([AppWindows]::Titled($running[0].Id, $title))
  if ($windows.Count -ne 1) { return }
  $main = [Windows.Automation.AutomationElement]::FromHandle($windows[0])
  foreach ($name in $names) {
    $byName = New-Object Windows.Automation.PropertyCondition(
      [Windows.Automation.AutomationElement]::NameProperty, $name)
    $main.FindFirst([Windows.Automation.TreeScope]::Descendants, $byName)
  }
}

function Press($name, $seconds) {
  $button = Wait-For $seconds { Find-Named $name }
  if (-not $button) { return $false }
  $pattern = [Windows.Automation.InvokePattern]::Pattern
  $button.GetCurrentPattern($pattern).Invoke()
  return $true
}

# The page's own words, so a changed text can't make this check fail or pass by itself.
$locales = Join-Path $root 'app/src/i18n/locales/en'
$welcome = Get-Content (Join-Path $locales 'onboarding.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$import = Get-Content (Join-Path $locales 'import.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$cancel = $import.'import.common.cancel'

function Stop-App {
  Running | Stop-Process -Force
  if (-not (Wait-For 20 { @(Running).Count -eq 0 })) { throw "$process does not end" }
  Start-Sleep -Seconds 2 # the web view's own processes let go of its data folder
}

# The files shown: the sheet's, then, that sheet cancelled, the one that waited behind it.
function Missing-File([string[]]$names) {
  $first = Wait-For 60 { Find-Named $names | Select-Object -First 1 }
  if (-not $first) { return 'no file reached the Import sheet' }
  $shown = $first.Current.Name
  $rest = @($names | Where-Object { $_ -ne $shown })
  if (-not (Press $cancel 10)) { return "no $cancel button beside $shown" }
  if (-not (Wait-For 20 { (Find-Named $rest) -and -not (Find-Named $shown) })) {
    return "only $shown arrived, not $rest"
  }
}

# A new profile shows the welcome first, and files wait behind it: go through it once.
if (@(Running).Count -ne 0) { throw "$process already runs" }
$null = Start-Process -FilePath $Exe -PassThru
if (Press $welcome.'onboarding.skip' 60) {
  $empty = $welcome.'onboarding.choose.empty'
  $button = Wait-For 20 {
    $running = @(Running)
    $main = [Windows.Automation.AutomationElement]::FromHandle(
      @([AppWindows]::Titled($running[0].Id, $title))[0])
    $buttons = New-Object Windows.Automation.PropertyCondition(
      [Windows.Automation.AutomationElement]::ControlTypeProperty,
      [Windows.Automation.ControlType]::Button)
    $main.FindAll([Windows.Automation.TreeScope]::Descendants, $buttons) |
      Where-Object { $_.Current.Name.StartsWith($empty) } | Select-Object -First 1
  }
  if (-not $button) { throw 'the welcome has no way to start empty' }
  $button.GetCurrentPattern([Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Seconds 3 # it saves that the welcome is over
} else {
  Write-Host '  note  no welcome was shown: this profile is not new, or the page did not load'
}
Stop-App

$failed = 0
foreach ($delay in 0, 50, 150, 300, 600, 1000, 2000) {
  $null = Start-App $files[0]
  if ($delay) { Start-Sleep -Milliseconds $delay }
  $null = Start-App $files[1]

  $null = Wait-For 60 { -not (Problem) }
  $problem = Problem
  if (-not $problem) { $problem = Missing-File @($files[0..1] | Split-Path -Leaf) }
  if (-not $problem) {
    # A third launch gets through and leaves, and the first one is still well.
    $third = Start-App $files[2]
    if (-not $third.WaitForExit(20000)) { $problem = 'a third launch did not leave' }
    else { $problem = Problem }
  }
  if ($problem) { Write-Host "::error::second launch after $delay ms: $problem"; $failed++ }
  else { Write-Host "  ok    second launch after $delay ms: one process, one visible window that answers, both files" }

  Stop-App
}
Remove-Item $files -ErrorAction SilentlyContinue
exit [int]($failed -gt 0)
