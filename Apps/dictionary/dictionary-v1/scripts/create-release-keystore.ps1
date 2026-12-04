# Creates the release keystore and key that docs\private\android-release-signing.properties describes
# (storeFile, storePassword, keyAlias), so the password is typed only once, into that file.
# It never overwrites an existing keystore. Back up the keystore it creates: an app signed with it can
# only be updated by an APK signed with the same key.
#
#   powershell -ExecutionPolicy Bypass -File scripts\create-release-keystore.ps1
param(
    [string]$PropertiesFile = (Join-Path $PSScriptRoot '..\docs\private\android-release-signing.properties'),
    [string]$DistinguishedName = 'CN=Ayran'
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path $PropertiesFile)) { throw "Not found: $PropertiesFile (copy it from docs\private-template first)." }
$props = @{}
foreach ($line in Get-Content $PropertiesFile) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#') -or $t.StartsWith('!')) { continue }
    $i = $t.IndexOfAny([char[]]'=:')
    if ($i -gt 0) { $props[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim() }
}
foreach ($k in 'storeFile', 'storePassword', 'keyAlias', 'keyPassword') {
    if (-not $props[$k] -or $props[$k] -match '^<.*>$') { throw "Fill in $k in $PropertiesFile first." }
}
if ($props.storePassword.Length -lt 6) { throw 'The password must be at least 6 characters long.' }
if ($props.keyPassword -ne $props.storePassword) { throw 'A PKCS12 keystore has one password: make keyPassword the same as storePassword.' }

$storeFile = $props.storeFile
if (-not [System.IO.Path]::IsPathRooted($storeFile)) { $storeFile = Join-Path (Split-Path $PropertiesFile) $storeFile }
$storeFile = [System.IO.Path]::GetFullPath($storeFile)
if (Test-Path $storeFile) { throw "$storeFile already exists; not touching it." }
New-Item -ItemType Directory -Force (Split-Path $storeFile) | Out-Null

$keytool = (Get-Command keytool -ErrorAction SilentlyContinue).Source
if (-not $keytool -and $env:JAVA_HOME) { $keytool = Join-Path $env:JAVA_HOME 'bin\keytool.exe' }
if (-not $keytool -or -not (Test-Path $keytool)) { throw 'keytool not found: install JDK 17 or set JAVA_HOME.' }

# The password goes to keytool through an environment variable, never on the command line.
$env:AYRAN_KEYSTORE_PASSWORD = $props.storePassword
try {
    & $keytool -genkeypair -noprompt -storetype PKCS12 -keystore $storeFile -alias $props.keyAlias `
        -keyalg RSA -keysize 4096 -validity 10000 -dname $DistinguishedName `
        -storepass:env AYRAN_KEYSTORE_PASSWORD
    if ($LASTEXITCODE -ne 0) { throw "keytool failed (exit $LASTEXITCODE)." }
    & $keytool -list -keystore $storeFile -storepass:env AYRAN_KEYSTORE_PASSWORD
} finally {
    Remove-Item Env:AYRAN_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
}
Write-Host "Created $storeFile with key '$($props.keyAlias)'. Back it up somewhere safe."
