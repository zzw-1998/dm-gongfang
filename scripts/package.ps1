param(
  [Parameter(Mandatory=$true)][string]$NodeBinary,
  [Parameter(Mandatory=$true)][string]$NodeLicense,
  [Parameter(Mandatory=$true)][string]$Destination,
  [ValidateSet('Core','Personal','Team')][string]$Edition='Core',
  [string[]]$FirstPartyPackages=@(),
  [string[]]$ComponentFiles=@(),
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
if ($Edition -eq 'Team' -and !$FirstPartyPackages.Count) {throw 'Select at least one approved first-party package.'}
if ($Edition -eq 'Core' -and $FirstPartyPackages.Count) {throw 'Core packages do not include plugin runtimes.'}
if ($ComponentFiles.Count -and $Edition -ne 'Team') {throw 'Component files belong to the Team edition.'}
$suffix=switch ($Edition) { 'Personal' {'-personal'} 'Team' {'-team'} default {''} }
# Public archive name. The on-disk data directory stays DMWorkbench so existing installs keep their files.
$zip = Join-Path $dest "dm-gongfang-$version$suffix-windows-x64.zip"
if (Test-Path -LiteralPath $zip) {throw 'Package already exists.'}
$stage = Join-Path ([IO.Path]::GetTempPath()) ('dm-package-'+[guid]::NewGuid())
[IO.Directory]::CreateDirectory($stage) | Out-Null
function Stage-Path([string]$name) {
  if ($Edition -eq 'Team' -and $name -ne 'DM工坊.exe') { return ('app/' + $name) }
  return $name
}
function Add-File([string]$source,[string]$name) {
  $target = Join-Path $stage $name
  [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target)) | Out-Null
  Copy-Item -LiteralPath $source -Destination $target -ErrorAction Stop
}
try {
  $codecDir = if ($Edition -eq 'Team') { Join-Path $stage 'app\integration' } else { Join-Path $stage 'integration' }
  & $NodeBinary (Join-Path $PSScriptRoot 'build-knowledge.mjs') $codecDir
  if($LASTEXITCODE -ne 0){throw 'Knowledge codecs could not be bundled.'}
  foreach($file in @('integration/qc.js','integration/local-desks.js','integration/workflow-presets.js','integration/clinical-policy.js','integration/proxy.js','integration/crf-intake.js','integration/crf-intake.py','integration/sop-forms.js','integration/knowledge-batch.js','integration/knowledge.js','integration/knowledge-adapters.js','integration/review.js','integration/mcp.js','integration/layout.js','integration/components.js')){Add-File (Join-Path $app $file) (Stage-Path $file)}
  foreach ($file in @('DM工坊.exe','README.md','PROJECT_HANDOFF.md','package.json','integration/server.js','integration/data-root.js','integration/services.js','integration/ledger.js','integration/catalog.js','integration/files.js','integration/workflow.js','integration/workspace.js','integration/backup.js','integration/plugin-contract.js','integration/plugin-host.js','integration/plugin-archive.js','integration/plugin-trust.json','integration/job-isolation.js','integration/plugin-runner.mjs')) {
    if($file -eq 'DM工坊.exe'){Add-File $LauncherBinary (Stage-Path $file)}
    else{Add-File (Join-Path $app $file) (Stage-Path $file)}
  }
  $html = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $FrontendRoot 'index.html')
  foreach($asset in @('task-steps.xlsx','index.html','zongzi.png')){Add-File (Join-Path $FrontendRoot $asset) (Stage-Path ('dist/'+$asset))}
  Add-File (Join-Path $app 'integration/runs.js') (Stage-Path 'integration/runs.js')
  $assets = [regex]::Matches($html,'(?:src|href)="/assets/(index-[\w-]+\.(?:js|css))"')
  if ($assets.Count -ne 2) { throw 'Unexpected frontend asset list.' }
  foreach ($asset in $assets) {
    $name = 'dist/assets/'+$asset.Groups[1].Value
    Add-File (Join-Path $FrontendRoot ('assets/'+$asset.Groups[1].Value)) (Stage-Path $name)
  }
  Add-File $NodeBinary (Stage-Path 'runtime/node.exe')
  Add-File $NodeLicense (Stage-Path 'licenses/Node.txt')
  if ($Edition -eq 'Personal'){
    $plugins=[IO.Directory]::CreateDirectory((Join-Path $stage 'optional'))
    foreach($bundle in $FirstPartyPackages){
      & $NodeBinary (Join-Path $PSScriptRoot 'stage-first-party.mjs') $bundle $plugins.FullName
      if($LASTEXITCODE -ne 0){throw 'First-party payload verification failed.'}
    }
  }
  if ($Edition -eq 'Team'){
    $utf8 = New-Object System.Text.UTF8Encoding $false
    [IO.File]::WriteAllText((Join-Path $stage 'app\app.json'), ('{"layer":"software","app":"dm-gongfang","version":"'+$version+'"}'), $utf8)
    $readme = @"
DM 工坊 $version（Team）

安装目录分为四层，请保持这个结构：
- app\ 是软件本体。请保持完整，不要改动其中的文件。
- components\ 是组件目录。每个 JSON 文件是一个组件。
- plugins\ 是已核验的第一方插件。
- data\ 不在安装包中。首次双击「DM工坊.exe」后，软件会在同级自动生成 data\，用来保存本机项目。

增加组件：把 *.workflow.json、*.form.json 或 *.addon.json 放进 components\，然后重新打开软件。
移除组件：删除对应的 JSON 文件。内置流程包请在软件中停用，不要删除 app\。
请不要把项目数据库、办公文档或密钥放进安装目录。
"@
    [IO.File]::WriteAllText((Join-Path $stage 'README-使用说明.txt'), ($readme.Trim() + [Environment]::NewLine), $utf8)
    $generator = Join-Path ([IO.Path]::GetTempPath()) ('dm-components-' + [guid]::NewGuid().ToString() + '.mjs')
    @'
import {mkdirSync, writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
const root = process.argv[2], dir = process.argv[3], plugins = process.argv[4];
const presets = await import(pathToFileURL(join(root, 'integration/workflow-presets.js')).href);
const layout = await import(pathToFileURL(join(root, 'integration/layout.js')).href);
mkdirSync(dir, {recursive: true});
mkdirSync(plugins, {recursive: true});
writeFileSync(join(dir, 'components.json'), JSON.stringify(layout.componentsMarker(), null, 2));
writeFileSync(join(plugins, 'plugins.json'), JSON.stringify(layout.pluginsMarker(), null, 2));
for (const pack of presets.builtinWorkflowPacks()) writeFileSync(join(dir, pack.id + '.workflow.json'), JSON.stringify(pack, null, 2));
'@ | Set-Content -LiteralPath $generator -Encoding UTF8
    try {
      & $NodeBinary $generator $app (Join-Path $stage 'components') (Join-Path $stage 'plugins')
      if ($LASTEXITCODE -ne 0) { throw 'Built-in workflow components could not be written.' }
    } finally {
      if (Test-Path -LiteralPath $generator) { Remove-Item -LiteralPath $generator -Force }
    }
    foreach ($component in $ComponentFiles) {
      $leaf = [IO.Path]::GetFileName($component)
      if ($leaf -notmatch '^(?!\.)[^\\/]+\.(workflow|form|addon)\.json$') { throw "Unsupported component file: $leaf" }
      $target = Join-Path $stage ("components\" + $leaf)
      if (Test-Path -LiteralPath $target) { throw "Component file already staged: $leaf" }
      Copy-Item -LiteralPath $component -Destination $target -ErrorAction Stop
    }
    $pluginRoot = [IO.Directory]::CreateDirectory((Join-Path $stage 'plugins'))
    foreach ($bundle in $FirstPartyPackages) {
      & $NodeBinary (Join-Path $PSScriptRoot 'stage-first-party.mjs') $bundle $pluginRoot.FullName
      if ($LASTEXITCODE -ne 0) { throw 'First-party payload verification failed.' }
    }
  }
  foreach ($dep in @('react','react-dom','scheduler','read-excel-file','fflate','saxen','worker-f','unzipper-esm','papaparse')) { Add-File (Join-Path $app "node_modules/$dep/LICENSE") (Stage-Path "licenses/$dep.txt") }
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
