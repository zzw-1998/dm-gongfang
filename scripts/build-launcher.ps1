param([string]$Output)
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
$compiler = Join-Path $env:WINDIR 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'
if(!$Output){$Output=Join-Path $app 'DM工坊.exe'}
$version=(Get-Content -Encoding UTF8 -Raw -LiteralPath (Join-Path $app 'package.json') | ConvertFrom-Json).version
if($version -notmatch '^\d+\.\d+\.\d+$'){throw '无效的软件版本。'}
$source=Join-Path ([IO.Path]::GetTempPath()) ('dm-version-'+[guid]::NewGuid()+'.cs')
try{
  [IO.File]::WriteAllText($source,('[assembly:System.Reflection.AssemblyVersion("{0}.0")]' -f $version))
  & $compiler /nologo /target:winexe /codepage:65001 /reference:System.Windows.Forms.dll "/win32icon:$(Join-Path $PSScriptRoot 'zongzi.ico')" "/out:$Output" $source (Join-Path $PSScriptRoot 'Launcher.cs')
  if($LASTEXITCODE -ne 0){throw '启动器编译失败。'}
}finally{if(Test-Path -LiteralPath $source){Remove-Item -LiteralPath $source}}
