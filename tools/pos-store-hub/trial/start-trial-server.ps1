# Two-PC store hub trial: the stand-in "cloud" on PC A (docs/standalone-pos/STORE_HUB_TWO_PC_TEST.html).
#   - a second backend on 8081 against a copied database (never testdb, never the 8080 backend)
#   - the built Retail + /pos/ apps on http://127.0.0.1:8090 (tools/pos-parity/server.cjs)
# "Cutting the internet" in the trial = closing the 8090 window this script opens.
# PC B reaches 8090 through a port relay on 8091 that this script adds (admin) when -Lan is given.
param(
  [string]$Database = 'billbull_hub_trial_20261130',
  [string]$KeysDir = "$env:USERPROFILE\BillBullHubTrial\keys",
  [switch]$Lan,
  [switch]$StopLan,
  [switch]$InternetOnly   # restore the "internet" (8090) after a cut, leaving the backend running
)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path "$PSScriptRoot\..\..\..").Path

if ($StopLan) {
  netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=8091 | Out-Null
  netsh advfirewall firewall delete rule name="BillBull hub trial 8091" | Out-Null
  Write-Host 'LAN relay on 8091 removed.'
  exit 0
}
if ($Database -eq 'testdb') { throw 'Use a copied database, never testdb.' }
if (-not (Test-Path "$KeysDir\$Database.p8")) { throw "No signing key $KeysDir\$Database.p8 (the key must be the one that minted this database's offline key)." }
foreach ($dist in "$repo\billbull-frontend\dist\index.html", "$repo\billbull-frontend\apps\pos\dist\index.html") {
  if (-not (Test-Path $dist)) { throw "Build the frontend first (npm run build; npm run build:pos): $dist missing" }
}

if ($Lan) {
  netsh interface portproxy delete v4tov4 listenaddress=0.0.0.0 listenport=8091 2>$null | Out-Null
  netsh interface portproxy add v4tov4 listenaddress=0.0.0.0 listenport=8091 connectaddress=127.0.0.1 connectport=8090 | Out-Null
  netsh advfirewall firewall delete rule name="BillBull hub trial 8091" 2>$null | Out-Null
  netsh advfirewall firewall add rule name="BillBull hub trial 8091" dir=in action=allow protocol=TCP localport=8091 profile=private | Out-Null
  Write-Host 'LAN relay: other PCs reach the trial server on port 8091 of this PC.'
}

# Each window runs a small generated script, so no quoting survives two command lines.
function Start-Window([string]$Name, [string]$Title, [string]$Dir, [string]$Command) {
  $file = Join-Path $env:TEMP "billbull-hub-trial-$Name.ps1"
  Set-Content -Path $file -Encoding UTF8 -Value @(
    "`$host.UI.RawUI.WindowTitle = '$Title'",
    "Set-Location -LiteralPath '$Dir'",
    $Command
  )
  Start-Process powershell -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$file`"")
}
function Test-Port([int]$Port) {
  $client = New-Object System.Net.Sockets.TcpClient
  try { $client.Connect('127.0.0.1', $Port); return $true } catch { return $false } finally { $client.Dispose() }
}
function Start-Internet {
  Start-Window 'internet' 'TRIAL internet - close this window to cut the internet' "$repo\tools\pos-parity" `
    "node server.cjs '$repo\billbull-frontend' 8090 http://127.0.0.1:8081"
}
if ($InternetOnly) { Start-Internet; Write-Host 'Internet restored (8090).'; exit 0 }

$backendArgs = @(
  '--server.port=8081',
  "--spring.datasource.url=jdbc:postgresql://localhost:5432/$Database",
  '--spring.datasource.username=postgres', '--spring.datasource.password=admin',
  '--spring.flyway.locations=filesystem:src/main/resources/db/migration',
  '--pos.offline.enabled=true',
  "--pos.offline.signing-key-dir=$KeysDir"
) -join ' '
if (Test-Port 8081) { throw 'Something already listens on 8081. Stop the old trial backend first.' }
Start-Window 'backend' "TRIAL backend 8081 ($Database)" "$repo\billbull-backend" `
  "mvn -o spring-boot:run '-Dspring-boot.run.arguments=$backendArgs'"
Write-Host 'Waiting for the backend on 8081 (first start can take a few minutes)...'
$deadline = (Get-Date).AddMinutes(6)
while (-not (Test-Port 8081)) {
  if ((Get-Date) -gt $deadline) { throw 'The backend did not start: see its window.' }
  Start-Sleep -Seconds 3
}
if (-not (Test-Port 8090)) { Start-Internet }
Write-Host 'Trial server: Retail http://localhost:8090/  till http://localhost:8090/pos/'
Write-Host 'Internet cut = close the "TRIAL internet" window. Restore = this script with -InternetOnly.'
