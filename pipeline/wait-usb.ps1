$ErrorActionPreference = 'Stop'
$src = 'E:\fc\usb'
$deadline = (Get-Date).AddMinutes(60)
$done = $false

Write-Output ("Waiting for removable drive... {0}" -f (Get-Date))

while (-not $done -and (Get-Date) -lt $deadline) {
  $drives = @(Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=2' -ErrorAction SilentlyContinue |
    Where-Object { $_.DeviceID -and (Test-Path ($_.DeviceID + '\')) })

  foreach ($d in $drives) {
    $root = $d.DeviceID + '\'
    try {
      Copy-Item (Join-Path $src 'fc-dashboard.apk') $root -Force
      Copy-Item (Join-Path $src 'fc') $root -Recurse -Force
      $txt = Get-ChildItem $src -Filter '*.txt' | Select-Object -First 1
      if ($txt) { Copy-Item -LiteralPath $txt.FullName -Destination $root -Force }
      $ok = (Test-Path ($root + 'fc-dashboard.apk')) -and (Test-Path ($root + 'fc\web\index.html'))
      if ($ok) {
        $size = (Get-Item ($root + 'fc-dashboard.apk')).Length
        $hashU = (Get-FileHash ($root + 'fc-dashboard.apk') -Algorithm SHA256).Hash
        $hashP = (Get-FileHash (Join-Path $src 'fc-dashboard.apk') -Algorithm SHA256).Hash
        Write-Output ("COPIED to {0} at {1}, apk={2} bytes, hashMatch={3}" -f $root, (Get-Date), $size, ($hashU -eq $hashP))
        if ($hashU -eq $hashP) { $done = $true; break }
      }
    } catch {
      Write-Output ("copy error on {0}: {1}" -f $root, $_.Exception.Message)
    }
  }

  if (-not $done) { Start-Sleep -Seconds 2 }
}

if (-not $done) {
  Write-Output 'TIMEOUT: no removable drive detected'
  exit 1
}
