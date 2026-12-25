<#
.SYNOPSIS
  Configure the Android toolchain for Struct Mobile and optionally build it.

.DESCRIPTION
  Sets JAVA_HOME / ANDROID_HOME / NDK_HOME for the current PowerShell session,
  makes sure the Rust Android targets are installed, then can initialize, run
  or build the Tauri Android app.

.PARAMETER Task
  env   (default) only configure and report the environment
  init  create the Android Studio project (src-tauri/gen/android)
  build produce an APK (debug by default) or AAB
  dev   run on a connected device / emulator

.EXAMPLE
  ./scripts/android-build.ps1

.EXAMPLE
  ./scripts/android-build.ps1 -Task build -Release -Aab

.EXAMPLE
  ./scripts/android-build.ps1 -Task dev
#>
param(
  [ValidateSet("env", "init", "build", "dev")]
  [string]$Task = "env",
  [string]$JavaHome = $env:JAVA_HOME,
  [string]$AndroidHome = $env:ANDROID_HOME,
  [string]$NdkVersion = "27.2.12479018",
  [switch]$Aab,
  [switch]$Release
)

$ErrorActionPreference = "Stop"

# Discover the usual Windows install locations when nothing is set.
if (-not $JavaHome) {
  $candidates = if ($IsWindows) {
    @(
      "C:\Program Files\Android\Android Studio\jbr",
      "C:\Program Files\Eclipse Adoptium\jdk-17*",
      "$env:LOCALAPPDATA\Programs\Eclipse Adoptium\jdk-17*"
    )
  } else {
    @(
      "/usr/lib/jvm/java-17-openjdk-amd64",
      "/usr/lib/jvm/java-17-openjdk-*",
      "/opt/android-studio/jbr",
      "$env:HOME/.local/share/JetBrains/Toolbox/apps/android-studio/jbr",
      "$env:HOME/android-studio/jbr"
    )
  }
  foreach ($candidate in $candidates) {
    $found = Get-Item $candidate -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $JavaHome = $found.FullName; break }
  }
}
if (-not $AndroidHome) {
  $candidates = if ($IsWindows) {
    @("$env:LOCALAPPDATA\Android\Sdk", "C:\Android\Sdk")
  } else {
    @("$env:HOME/Android/sdk", "$env:HOME/Android/Sdk", "$env:HOME/android-sdk", "/opt/android-sdk")
  }
  foreach ($candidate in $candidates) {
    if (Test-Path $candidate) { $AndroidHome = $candidate; break }
  }
}

if (-not $JavaHome -or -not (Test-Path $JavaHome)) {
  throw "Java not found. Install JDK 17 (Android Studio's bundled JBR works) and pass -JavaHome."
}
if (-not $AndroidHome -or -not (Test-Path $AndroidHome)) {
  throw "Android SDK not found. Install it with Android Studio and pass -AndroidHome."
}

$NdkHome = Join-Path $AndroidHome "ndk\$NdkVersion"
if (-not (Test-Path $NdkHome)) {
  Write-Warning "NDK $NdkVersion not found at $NdkHome. Install it with: sdkmanager ""ndk;$NdkVersion"""
}

$env:JAVA_HOME = $JavaHome
$env:ANDROID_HOME = $AndroidHome
$env:ANDROID_SDK_ROOT = $AndroidHome
$env:NDK_HOME = $NdkHome
$pathSeparator = if ($IsWindows) { ";" } else { ":" }
$env:PATH = "$JavaHome/bin$pathSeparator$AndroidHome/platform-tools$pathSeparator$env:PATH"

Write-Host "JAVA_HOME    = $env:JAVA_HOME"
Write-Host "ANDROID_HOME = $env:ANDROID_HOME"
Write-Host "NDK_HOME     = $env:NDK_HOME"

# Make sure every Android Rust target is present.
$targets = @(
  "aarch64-linux-android",
  "armv7-linux-androideabi",
  "i686-linux-android",
  "x86_64-linux-android"
)
$installed = @(& rustup target list --installed 2>$null)
$missing = @($targets | Where-Object { $_ -notin $installed })
if ($missing.Count -gt 0) {
  Write-Host "Adding Rust targets: $($missing -join ', ')"
  & rustup target add @missing
}

Push-Location (Join-Path $PSScriptRoot "..")
try {
  switch ($Task) {
    "env" { Write-Host "Environment ready." }
    "init" { & npx tauri android init }
    "dev" { & npx tauri android dev }
    "build" {
      $tauriArgs = @("tauri", "android", "build")
      if (-not $Release) { $tauriArgs += "--debug" }
      $tauriArgs += if ($Aab) { "--aab" } else { "--apk" }
      & npx @tauriArgs
      if (-not $Aab -and $Release) {
        $unsigned = Get-ChildItem (Join-Path $PSScriptRoot "..\src-tauri\gen\android\app\build\outputs\apk") -Recurse -Filter "app-universal-release-unsigned.apk" | Select-Object -First 1
        if ($unsigned) {
          Copy-Item $unsigned.FullName (Join-Path $PSScriptRoot "..\StructMobile-release-unsigned.apk") -Force
          Write-Host "Copied unsigned release APK to StructMobile-release-unsigned.apk"
        }
      }
    }
  }
}
finally {
  Pop-Location
}
