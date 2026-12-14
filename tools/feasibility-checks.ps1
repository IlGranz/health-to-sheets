# Feasibility checks for the "Samsung Health -> Google Sheets" project.
# Read-only: it queries public registries/APIs and, if a phone is connected
# via adb, reads a few system properties. It writes nothing anywhere.
# Run from the repository root: powershell -ExecutionPolicy Bypass -File .\tools\feasibility-checks.ps1

[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$ErrorActionPreference = 'Continue'
# GitHub allows 60 anonymous API calls per hour. If the GitHub CLI is logged in, use its token
# (kept in memory only) to get the higher authenticated limit.
$ghHeaders = @{ 'User-Agent' = 'feasibility-check' }
if (Get-Command gh -ErrorAction SilentlyContinue) {
    $tok = gh auth token 2>$null
    if ($LASTEXITCODE -eq 0 -and $tok) { $ghHeaders['Authorization'] = "Bearer $tok" }
}
function Write-Section($t) { Write-Host "`n=== $t ===" -ForegroundColor Cyan }

# T1 - Health Connect Jetpack library: stable version and license
Write-Section 'T1 Health Connect client library (Google Maven)'
$meta = [xml](Invoke-WebRequest -UseBasicParsing 'https://dl.google.com/android/maven2/androidx/health/connect/connect-client/maven-metadata.xml').Content
$versions = $meta.metadata.versioning.versions.version
$stable = $versions | Where-Object { $_ -match '^\d+\.\d+\.\d+$' } | Select-Object -Last 1
Write-Host "Latest stable: $stable   Latest overall: $($versions | Select-Object -Last 1)"
$pomResp = Invoke-WebRequest -UseBasicParsing "https://dl.google.com/android/maven2/androidx/health/connect/connect-client/$stable/connect-client-$stable.pom"
$pomText = if ($pomResp.Content -is [byte[]]) { [Text.Encoding]::UTF8.GetString($pomResp.Content) } else { $pomResp.Content }
$pom = [xml]$pomText
Write-Host "License: $($pom.project.licenses.license.name)"

# T2 - Phone connected via adb: model, Android version, Health Connect, Samsung Health
Write-Section 'T2 Connected phone (adb, read-only)'
if (Get-Command adb -ErrorAction SilentlyContinue) {
    $dev = (adb devices) | Select-String '\tdevice$'
    if ($dev) {
        Write-Host "Manufacturer: $(adb shell getprop ro.product.manufacturer)"
        Write-Host "Model:        $(adb shell getprop ro.product.model)"
        Write-Host "Android:      $(adb shell getprop ro.build.version.release) (API $(adb shell getprop ro.build.version.sdk))"
        # Health Connect (system module), Health Connect APK, Samsung Health, and "Health Data Export" (teqxnology)
        foreach ($p in 'com.google.android.healthconnect.controller','com.google.android.apps.healthdata','com.sec.android.app.shealth','com.teqxnology.healthdataexport') {
            $v = (adb shell dumpsys package $p) | Select-String 'versionName=' | Select-Object -First 1
            if ($v) { Write-Host "$p -> $($v.ToString().Trim())" } else { Write-Host "$p -> not installed" }
        }
    } else { Write-Host 'No device in "adb devices": connect the phone to rerun this part.' }
} else { Write-Host 'adb not found: install Android platform-tools to rerun this part.' }

# T3 - Existing open-source projects on GitHub (license, stars, last push)
Write-Section 'T3 Existing projects on GitHub'
$repos = 'teqxnology/healthexport','c0t0ber/samsung-health-bridge','kopolot/hc-sheets-sync','mcnaveen/health-connect-webhook','angeloanan/healthconnectexports','ShuchirJ/HCGateway','AyraHikari/HealthConnect_to_HomeAssistant'
foreach ($r in $repos) {
    try {
        $j = Invoke-RestMethod "https://api.github.com/repos/$r" -Headers $ghHeaders
        $lic = if ($j.license) { $j.license.spdx_id } else { 'NONE' }
        '{0,-45} stars={1,-5} license={2,-12} pushed={3} archived={4}' -f $r, $j.stargazers_count, $lic, $j.pushed_at, $j.archived
    } catch { "$r -> error: $($_.Exception.Message)" }
}
Write-Host "`nWhat teqxnology/healthexport (the 'Health Data Export' app) actually contains:"
$c = Invoke-RestMethod 'https://api.github.com/repos/teqxnology/healthexport/contents' -Headers $ghHeaders
Write-Host ("  files: " + (($c | ForEach-Object { $_.name }) -join ', '))
foreach ($q in '"health connect" sheets in:name,description', 'samsung health sheets in:name,description') {
    Write-Host "`nSearch: $q"
    $s = Invoke-RestMethod ("https://api.github.com/search/repositories?q=" + [uri]::EscapeDataString($q) + "&sort=stars&per_page=10") -Headers $ghHeaders
    Write-Host "Total results: $($s.total_count)"
    $s.items | ForEach-Object { '{0,-50} stars={1,-5} license={2,-12} pushed={3}' -f $_.full_name, $_.stargazers_count, $(if ($_.license) { $_.license.spdx_id } else { 'NONE' }), $_.pushed_at }
}

# T4 - Cross-platform options: Flutter "health" and React Native "react-native-health-connect"
Write-Section 'T4 Cross-platform libraries'
$pub = Invoke-RestMethod 'https://pub.dev/api/packages/health'
Write-Host "Flutter health: latest $($pub.latest.version), homepage $($pub.latest.pubspec.homepage)"
try {
    $lic = Invoke-RestMethod 'https://api.github.com/repos/carp-dk/carp-health-flutter/license' -Headers $ghHeaders
    Write-Host "  repo license: $($lic.license.spdx_id)"
} catch { Write-Host "  repo license: error $($_.Exception.Message)" }
$npm = Invoke-RestMethod 'https://registry.npmjs.org/react-native-health-connect/latest'
Write-Host "react-native-health-connect: $($npm.version), license $($npm.license)"

# T5 - Local build toolchain (only meaningful on the developer's PC)
Write-Section 'T5 Local Android toolchain'
$sdk = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } else { "$env:LOCALAPPDATA\Android\Sdk" }
if (Test-Path "$sdk\platforms") {
    Write-Host ("SDK platforms:   " + ((Get-ChildItem "$sdk\platforms").Name -join ', '))
    Write-Host ("Build-tools:     " + ((Get-ChildItem "$sdk\build-tools").Name -join ', '))
} else { Write-Host "Android SDK not found at $sdk" }
$java = if ($env:JAVA_HOME) { "$env:JAVA_HOME\bin\java.exe" } else { 'java' }
Write-Host "Java:            $((& $java -version 2>&1 | Select-Object -First 1))"
Write-Host 'Requirement (connect-client >= 1.1.0): compileSdk 36 and AGP >= 8.9.1'

# T6 - Stack fit: owner's design system "quiete" and the React Native Health Connect library
Write-Section 'T6 Stack fit (quiete + react-native-health-connect)'
$qc = Invoke-RestMethod 'https://api.github.com/repos/IlGranz/quiete/contents/package.json' -Headers $ghHeaders
$q = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($qc.content)) | ConvertFrom-Json
Write-Host "quiete $($q.version): '$($q.description)', license field: $($q.license)"
$qr = Invoke-RestMethod 'https://api.github.com/repos/IlGranz/quiete' -Headers $ghHeaders
Write-Host ("quiete repo license: " + $(if ($qr.license) { $qr.license.spdx_id } else { 'NONE' }))
foreach ($v in '5.2.0','6.0.0') {
    $p = Invoke-RestMethod "https://registry.npmjs.org/react-native-health-connect/$v"
    Write-Host "react-native-health-connect $v : license $($p.license), peer react-native $($p.peerDependencies.'react-native')"
}
$c = Invoke-RestMethod 'https://api.github.com/repos/matinzd/react-native-health-connect/contents/src/constants.ts?ref=v5.2.0' -Headers $ghHeaders
$src = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($c.content))
Write-Host ("v5.2.0 constants: " + (($src -split "`n" | Select-String 'READ_HEALTH_DATA_(HISTORY|IN_BACKGROUND)' | ForEach-Object { $_.ToString().Trim() }) -join ' '))

# T7 - Health Connect status on the phone (adb, read-only): who writes data, and the observed read/write quotas.
# It shows no health values: dumpsys only reports metadata. "cmd healthconnect" can only read test records of
# the shell package, so the owner's data cannot be read from the PC.
Write-Section 'T7 Health Connect status (adb dumpsys, read-only)'
if ((Get-Command adb -ErrorAction SilentlyContinue) -and ((adb devices) | Select-String '\tdevice$')) {
    $dump = adb shell dumpsys healthconnect
    $app = $null
    foreach ($line in $dump) {
        if ($line -match '^\s+- (\S+) \((.*)\)') { $app = "$($Matches[1]) ($($Matches[2]))" }
        elseif ($line -match 'Contributed Data: (\w+)') { Write-Host ("{0,-60} contributes data: {1}" -f $app, $Matches[1]) }
    }
    Write-Host ''
    $dump | Select-String 'UID \d+ \(|READS_PER|WRITES_PER' | ForEach-Object { Write-Host $_.ToString().TrimEnd() }
} else { Write-Host 'No device in "adb devices": connect the phone to rerun this part.' }
