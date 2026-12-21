param(
  [Parameter(Mandatory=$true)][string]$NodeBinary,
  [Parameter(Mandatory=$true)][string]$NodeLicense,
  [Parameter(Mandatory=$true)][string]$Destination,
  [ValidateSet('Core','Personal')][string]$Edition='Core',
  [string[]]$FirstPartyPackages=@(),
  [string]$FrontendRoot,
  [string]$LauncherBinary
)
$ErrorActionPreference = 'Stop'
$app = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$package = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json
if(!$FrontendRoot){$FrontendRoot=Join-Path $app 'dist'}
if(!$LauncherBinary){$LauncherBinary=Join-Path $app 'DM工坊.exe'}
$version = $package.version
# Official win-x64/node.exe from the Node.js v24.16.0 release.
if ((Get-FileHash -LiteralPath $NodeBinary).Hash -ne 'B3094D0B49F9AD602262A9921551737BB97637C05DD357A06AE98188D7290AA3') { throw 'Unverified Node runtime.' }
if ((Get-Item -LiteralPath $NodeLicense).Length -lt 1000) { throw 'Missing Node license.' }
$dest = [IO.Path]::GetFullPath($Destination)
[IO.Directory]::CreateDirectory($dest) | Out-Null
if ($Edition -eq 'Personal' -and !$FirstPartyPackages.Count) {throw 'Select at least one approved first-party package.'}
if ($Edition -eq 'Core' -and $FirstPartyPackages.Count) {throw 'Core packages do not include plugin runtimes.'}
$suffix=if ($Edition -eq 'Personal') {'-personal'} else {''}
# Public archive name. The on-disk data directory stays DMWorkbench so existing installs keep their files.
$zip = Join-Path $dest "dm-gongfang-$version$suffix-windows-x64.zip"
if (Test-Path -LiteralPath $zip) {throw 'Package already exists.'}
$stage = Join-Path ([IO.Path]::GetTempPath()) ('dm-package-'+[guid]::NewGuid())
[IO.Directory]::CreateDirectory($stage) | Out-Null
function Add-File([string]$source,[string]$name) {
  $target = Join-Path $stage $name
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -ErrorAction Stop
}
try {
  & $NodeBinary (Join-Path $PSScriptRoot 'build-knowledge.mjs') (Join-Path $stage 'integration')
  if($LASTEXITCODE -ne 0){throw 'Knowledge codecs could not be bundled.'}
  foreach($file in @('integration/qc.js','integration/local-desks.js','integration/workflow-presets.js','integration/clinical-policy.js','integration/proxy.js','integration/crf-intake.js','integration/crf-intake.py','integration/sop-forms.js','integration/knowledge-batch.js','integration/knowledge.js','integration/knowledge-adapters.js','integration/review.js','integration/mcp.js')){Add-File (Join-Path $app $file) $file}
  foreach ($file in @('DM工坊.exe','README.md','PROJECT_HANDOFF.md','package.json','integration/server.js','integration/data-root.js','integration/services.js','integration/ledger.js','integration/catalog.js','integration/files.js','integration/workflow.js','integration/workspace.js','integration/backup.js','integration/plugin-contract.js','integration/plugin-host.js','integration/plugin-archive.js','integration/plugin-trust.json','integration/job-isolation.js','integration/plugin-runner.mjs')) {
    if($file -eq 'DM工坊.exe'){Add-File $LauncherBinary $file}
    else{Add-File (Join-Path $app $file) $file}
  }
  $html = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $FrontendRoot 'index.html')
  foreach($asset in @('task-steps.xlsx','index.html','zongzi.png')){Add-File (Join-Path $FrontendRoot $asset) ('dist/'+$asset)}
  Add-File (Join-Path $app 'integration/runs.js') 'integration/runs.js'
  $assets = [regex]::Matches($html,'(?:src|href)="/assets/(index-[\w-]+\.(?:js|css))"')
  if ($assets.Count -ne 2) { throw 'Unexpected frontend asset list.' }
  foreach ($asset in $assets) {
    $name = 'dist/assets/'+$asset.Groups[1].Value
    Add-File (Join-Path $FrontendRoot ('assets/'+$asset.Groups[1].Value)) $name
  }
  Add-File $NodeBinary 'runtime/node.exe'
  Add-File $NodeLicense 'licenses/Node.txt'
  if ($Edition -eq 'Personal'){
    $plugins=[IO.Directory]::CreateDirectory((Join-Path $stage 'optional'))
    foreach($bundle in $FirstPartyPackages){
      & $NodeBinary (Join-Path $PSScriptRoot 'stage-first-party.mjs') $bundle $plugins.FullName
      if($LASTEXITCODE -ne 0){throw 'First-party payload verification failed.'}
    }
  }
  foreach ($dep in @('react','react-dom','scheduler','read-excel-file','fflate','saxen','worker-f','unzipper-esm','papaparse')) { Add-File (Join-Path $app "node_modules/$dep/LICENSE") "licenses/$dep.txt" }
  & $NodeBinary (Join-Path $PSScriptRoot 'audit-release.mjs') $stage $Edition
  if($LASTEXITCODE -ne 0){throw 'Release audit failed.'}
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  [IO.Compression.ZipFile]::CreateFromDirectory($stage,$zip)
  $digest=(Get-FileHash -LiteralPath $zip).Hash.ToLowerInvariant()
  [IO.File]::WriteAllText("$zip.sha256",($digest+'  '+[IO.Path]::GetFileName($zip)+[Environment]::NewLine),[Text.Encoding]::ASCII)
  Write-Output $zip
} finally {
  $resolved=(Resolve-Path -LiteralPath $stage).Path
  if ([IO.Path]::GetDirectoryName($resolved) -eq (Resolve-Path -LiteralPath ([IO.Path]::GetTempPath())).Path.TrimEnd('\') -and [IO.Path]::GetFileName($resolved) -match '^dm-package-[0-9a-f-]{36}$') { Remove-Item -LiteralPath $resolved -Recurse -Force }
}
