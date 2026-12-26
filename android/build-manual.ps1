# Build the kiosk APK without Gradle, using only SDK build-tools + a JDK.
#
# Why not Gradle: on this machine the Gradle distribution and AGP cache are not
# present, and pulling them costs ~1GB. The app has zero third-party deps, so
# aapt2 + javac + d8 + apksigner is enough and takes seconds.
#
# Usage:  pwsh -File build-manual.ps1

param(
  [string]$Sdk = "E:\Android\Sdk",
  [string]$Jbr = "C:\Program Files\Android\Android Studio\jbr",
  [string]$Python = "C:\Users\Administrator\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe",
  [string]$AppPackage = "com.fc.screen",
  [string]$Out = "$PSScriptRoot\build-manual"
)

# Keep "Continue": native tools (javac) write warnings to stderr, and with
# "Stop" PowerShell 5.1 turns those into terminating errors. Exit codes are
# checked explicitly in Run().
$ErrorActionPreference = "Continue"

$bt         = Join-Path $Sdk "build-tools\36.0.0"
$androidJar = Join-Path $Sdk "platforms\android-34\android.jar"
$src        = Join-Path $PSScriptRoot "app\src\main"

foreach ($p in @($bt, $androidJar, $src)) {
  if (-not (Test-Path $p)) { throw "missing: $p" }
}

$env:JAVA_HOME = $Jbr
$env:Path = "$Jbr\bin;$bt;" + $env:Path

function Write-Utf8NoBom([string]$path, [string]$text) {
  $enc = New-Object System.Text.UTF8Encoding($false)
  [System.IO.File]::WriteAllText($path, $text, $enc)
}

function Run([string]$exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "$exe failed with exit code $LASTEXITCODE" }
}

if (Test-Path $Out) { Remove-Item $Out -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Out, "$Out\gen", "$Out\classes", "$Out\dex" | Out-Null

# ---------------------------------------------------------------- 1. manifest
# aapt2 link requires the legacy 'package' attribute, while AGP 8 expects
# 'namespace' in build.gradle instead. Inject it into a build-time copy so the
# Gradle path stays intact.
$manifestSrc = Get-Content (Join-Path $src "AndroidManifest.xml") -Raw
$manifestBuild = $manifestSrc -replace "<manifest\s", "<manifest package=`"$AppPackage`" "
if ($manifestBuild -eq $manifestSrc) { throw "could not inject package attribute" }
Write-Utf8NoBom (Join-Path $Out "AndroidManifest.xml") $manifestBuild
Write-Host "[1/7] manifest package -> $AppPackage"

# ---------------------------------------------------------------- 2. resources
Push-Location $src
try {
  Run (Join-Path $bt "aapt2.exe") @("compile", "--dir", "res", "-o", (Join-Path $Out "res.zip"))
} finally { Pop-Location }
Write-Host "[2/7] resources compiled"

# ---------------------------------------------------------------- 3. link
Run (Join-Path $bt "aapt2.exe") @(
  "link",
  "-o", (Join-Path $Out "base.apk"),
  "-I", $androidJar,
  "--manifest", (Join-Path $Out "AndroidManifest.xml"),
  "-R", (Join-Path $Out "res.zip"),
  "-A", (Join-Path $src "assets"),
  "--java", (Join-Path $Out "gen"),
  "--min-sdk-version", "21",
  "--target-sdk-version", "33",
  "--version-code", "1",
  "--version-name", "1.0",
  "--auto-add-overlay"
)
Write-Host "[3/7] linked base.apk"

# ---------------------------------------------------------------- 4. javac
$javaFiles = @(Get-ChildItem (Join-Path $src "java") -Recurse -Filter *.java | ForEach-Object { $_.FullName })
$rJava = @(Get-ChildItem (Join-Path $Out "gen") -Recurse -Filter R.java | ForEach-Object { $_.FullName })
if ($javaFiles.Count -eq 0) { throw "no java sources" }

$javacArgs = @(
  "-source", "8", "-target", "8",
  "-bootclasspath", $androidJar,
  "-encoding", "UTF-8",
  "-Xlint:-options",
  "-d", (Join-Path $Out "classes")
) + $rJava + $javaFiles

Run (Join-Path $Jbr "bin\javac.exe") $javacArgs
Write-Host ("[4/7] javac ok, {0} source files" -f $javaFiles.Count)

# ---------------------------------------------------------------- 5. d8
$classFiles = @(Get-ChildItem (Join-Path $Out "classes") -Recurse -Filter *.class | ForEach-Object { $_.FullName })
Run (Join-Path $bt "d8.bat") (@("--min-api", "21", "--lib", $androidJar, "--output", (Join-Path $Out "dex")) + $classFiles)
Write-Host ("[5/7] dex ok")

# ---------------------------------------------------------------- 6. package
$dex = Join-Path $Out "dex\classes.dex"
$apkUnsigned = Join-Path $Out "unsigned.apk"

# Repackaging is delegated to Python (tools/repack_apk.py) for two reasons:
#   1) aapt2 on Windows writes asset entry names with backslashes, and
#      AssetManager looks names up literally by '/', so the page loads blank;
#   2) resources.arsc must be STORED or API 30+ refuses to install.
# .NET's CompressionLevel.NoCompression did NOT actually store the entry here
# (zipalign still reported "OK - compressed"), so zipfile takes over.
if (-not (Test-Path $Python)) { throw "python not found: $Python" }
$repack = Join-Path $PSScriptRoot "tools\repack_apk.py"
& $Python $repack (Join-Path $Out "base.apk") $apkUnsigned $dex
if ($LASTEXITCODE -ne 0) { throw "repack failed" }

Add-Type -AssemblyName System.IO.Compression.FileSystem | Out-Null
$check = [System.IO.Compression.ZipFile]::OpenRead($apkUnsigned)
try {
  $names = @($check.Entries | ForEach-Object { $_.FullName })
} finally { $check.Dispose() }
if ($names -notcontains "classes.dex") { throw "classes.dex missing from package" }
if ($names -notcontains "assets/www/index.html") { throw "asset path not normalized" }
if (($names | Where-Object { $_ -match "\\" }).Count -gt 0) { throw "backslash entries remain" }

$aligned = Join-Path $Out "aligned.apk"
Run (Join-Path $bt "zipalign.exe") @("-p", "-f", "4", $apkUnsigned, $aligned)

# zipalign also prints "OK" for compressed entries, so a passing check does not
# prove resources.arsc is stored. Assert the exact wording.
$alignReport = (& (Join-Path $bt "zipalign.exe") -c -v 4 $aligned 2>&1) -join "`n"
if ($alignReport -match "resources\.arsc \(OK - compressed\)") {
  throw "resources.arsc still compressed; API 30+ will refuse to install"
}
Write-Host "[6/7] packaged + aligned (resources.arsc stored)"

# ---------------------------------------------------------------- 7. sign
$ks = Join-Path $Out "debug.keystore"
Run (Join-Path $Jbr "bin\keytool.exe") @(
  "-genkeypair", "-keystore", $ks,
  "-storepass", "android", "-keypass", "android",
  "-alias", "androiddebugkey",
  "-dname", "CN=Android Debug,O=Android,C=US",
  "-keyalg", "RSA", "-keysize", "2048", "-validity", "10000"
)

$final = Join-Path $PSScriptRoot "app-debug.apk"
Run (Join-Path $bt "apksigner.bat") @(
  "sign",
  "--ks", $ks,
  "--ks-pass", "pass:android",
  "--key-pass", "pass:android",
  "--out", $final,
  $aligned
)
Run (Join-Path $bt "apksigner.bat") @("verify", "--verbose", $final)
Write-Host "[7/7] signed"

# ---------------------------------------------------------------- report
$info = Get-Item $final
Write-Host ""
Write-Host "APK: $final"
Write-Host ("size: {0} KB" -f [math]::Round($info.Length / 1KB, 1))
Write-Host ""
& (Join-Path $bt "aapt2.exe") dump badging $final | Select-Object -First 4
