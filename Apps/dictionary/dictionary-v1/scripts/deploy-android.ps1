# Builds the signed release APK and installs it on the phone connected over USB (with USB debugging on).
#
#   powershell -ExecutionPolicy Bypass -File scripts\deploy-android.ps1            # arm64 phones (nearly all)
#   powershell -ExecutionPolicy Bypass -File scripts\deploy-android.ps1 -Target armv7
#
# Needs docs\private\android-release-signing.properties and the keystore it names (see docs\private-template).
param([string]$Target = "aarch64")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

if (-not (Test-Path "$root\docs\private\android-release-signing.properties")) {
    throw "No release keystore settings: copy docs\private-template\android-release-signing.properties to docs\private\ and fill it in."
}
if (-not $env:ANDROID_HOME) { $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk" }
if (-not $env:NDK_HOME) {
    $ndk = Get-ChildItem "$env:ANDROID_HOME\ndk" -Directory | Sort-Object Name -Descending | Select-Object -First 1
    if (-not $ndk) { throw "No Android NDK under $env:ANDROID_HOME\ndk." }
    $env:NDK_HOME = $ndk.FullName
}
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"

$devices = & $adb devices | Select-Object -Skip 1 | Where-Object { $_ -match "\tdevice$" }
if (-not $devices) { throw "No phone connected (adb devices lists none). Connect it with USB debugging on." }

Push-Location "$root\src-tauri"
try {
    cargo tauri android build --apk --target $Target
    if ($LASTEXITCODE -ne 0) { throw "The build failed." }
} finally {
    Pop-Location
}

$apk = Get-ChildItem "$root\src-tauri\gen\android\app\build\outputs\apk" -Recurse -Filter "*-release.apk" |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $apk) { throw "No signed release APK was produced (an '-unsigned' one means the keystore settings weren't found)." }

Write-Host "Installing $($apk.FullName)"
& $adb install -r $apk.FullName
if ($LASTEXITCODE -ne 0) {
    throw "Install failed. If an earlier build was signed with another key, uninstall it first: adb uninstall com.ayran.dictionary"
}
& $adb shell monkey -p com.ayran.dictionary -c android.intent.category.LAUNCHER 1 | Out-Null
Write-Host "Installed and started."
