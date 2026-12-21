# Run from the repository root after cargo tauri build --bundles nsis,msi.
[CmdletBinding()]
param(
    [ValidateSet('x64','arm64')][string]$Architecture = 'x64',
    [string]$ReleaseDirectory = 'target/release',
    [string]$Destination = 'target/windows-dist'
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$config = Get-Content tauri.conf.json -Raw | ConvertFrom-Json
$version = $config.version
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw 'Expected a stable three-part package version' }
$base = "CheKakDroidTrim_$($version)_$Architecture"
$exe = Join-Path $ReleaseDirectory 'CheKakDroidTrim.exe'
$bytes = [IO.File]::ReadAllBytes((Resolve-Path $exe).Path)
$pe = [BitConverter]::ToInt32($bytes, 60)
$machine = @{x64=0x8664;arm64=0xaa64}[$Architecture]
if ([BitConverter]::ToUInt32($bytes,$pe) -ne 0x4550 -or [BitConverter]::ToUInt16($bytes,$pe+4) -ne $machine) {
    throw 'Architecture mismatch'
}
$tools = Get-ChildItem "$env:LOCALAPPDATA/tauri/WixTools*/dark.exe" | Sort-Object FullName -Descending | Select-Object -First 1
$sdk = Get-ChildItem ([IO.Path]::Combine([Environment]::GetFolderPath('ProgramFilesX86'),'Windows Kits','10','bin','10.*','x64','makeappx.exe')) |
    Sort-Object { [version]$_.Directory.Parent.Name } -Descending | Select-Object -First 1
if (!$tools -or !$sdk) { throw 'WiX dark.exe and Windows SDK MakeAppx.exe are required' }
$work = New-Item -ItemType Directory -Path (Join-Path 'target' ([guid]::NewGuid().ToString()))
$out = New-Item -ItemType Directory -Path (Join-Path $work.FullName 'out')
$portable = Join-Path $out.FullName "$base-portable.exe"
Copy-Item -LiteralPath $exe -Destination $portable
Copy-Item -LiteralPath (Join-Path $ReleaseDirectory "bundle/nsis/$base-setup.exe") -Destination $out.FullName
$ids = @()
$installer = New-Object -ComObject WindowsInstaller.Installer
foreach ($language in @('en-US','ru-RU')) {
    $file = "$($base)_$language.msi"
    $msi = Join-Path $ReleaseDirectory "bundle/msi/$file"
    $extract = Join-Path $work.FullName $language
    & $tools.FullName -nologo -sui -x $extract $msi -o "$extract.wxs"
    if ($LASTEXITCODE) { throw "Failed to extract $file" }
    $metadata = ([xml](Get-Content "$extract.wxs" -Raw)).Wix.Product
    $lcid = [Globalization.CultureInfo]::GetCultureInfo($language).LCID
    if ($metadata.Language -ne "$lcid" -or $metadata.Version -ne $version -or
        $metadata.Name -ne $config.productName -or $metadata.Manufacturer -ne $config.bundle.publisher -or
        [guid]$metadata.UpgradeCode -ne [guid]$config.bundle.windows.wix.upgradeCode -or $ids -contains $metadata.Id) {
        throw "Unexpected Windows Installer metadata for $file"
    }
    $ids += $metadata.Id
    $db = $installer.OpenDatabase((Resolve-Path $msi).Path, 0)
    # dark.exe omits the platform attribute from decompiled ARM64 packages.
    $template = $db.SummaryInformation(0).Property(7)
    if ($template.Split(';')[0] -ne $Architecture) { throw "Wrong MSI platform in $file ($template)" }
    $view = $db.OpenView('SELECT `Value` FROM `Property` WHERE `Property` = ''WIXUI_EXITDIALOGOPTIONALCHECKBOXTEXT''')
    $view.Execute()
    $row = $view.Fetch()
    $expectedLabel = if ($language -eq 'ru-RU') { 'Запустить CheKakDroidTrim' } else { 'Launch CheKakDroidTrim' }
    if (!$row -or $row.StringData(1) -cne $expectedLabel) { throw "Incorrect localized launch text in $file" }
    $view.Close()
    node docs/check-nsis.cjs (Join-Path $extract 'File/Path') $portable MSI
    if ($LASTEXITCODE) { throw "Invalid embedded binary in $file" }
    Copy-Item -LiteralPath $msi -Destination $out.FullName
}
$stage = Join-Path $work.FullName 'stage'
$assets = New-Item -ItemType Directory -Path (Join-Path $stage 'Assets')
Copy-Item -LiteralPath $portable -Destination (Join-Path $stage 'CheKakDroidTrim.exe')
Copy-Item -LiteralPath icons/128x128.png -Destination (Join-Path $assets.FullName 'Square44x44Logo.png')
Copy-Item -LiteralPath icons/128x128.png -Destination (Join-Path $assets.FullName 'StoreLogo.png')
Copy-Item -LiteralPath 'icons/128x128@2x.png' -Destination (Join-Path $assets.FullName 'Square150x150Logo.png')
$manifest = (Get-Content "$PSScriptRoot/AppxManifest.xml" -Raw).Replace('@VERSION@',"$version.0").Replace('@ARCH@',$Architecture)
$identity = ([xml]$manifest).Package.Identity
if ($identity.Name -ne $config.identifier -or $identity.Publisher -ne "CN=$($config.bundle.publisher)") {
    throw 'MSIX identity mismatch'
}
Set-Content -LiteralPath (Join-Path $stage 'AppxManifest.xml') -Value $manifest -Encoding utf8
$msix = Join-Path $out.FullName "$base-unsigned.msix"
& $sdk.FullName pack /d $stage /p $msix /h SHA256
if ($LASTEXITCODE) { throw 'MSIX packaging failed' }
python "$PSScriptRoot/msix.py" $msix
if ($LASTEXITCODE) { throw 'MSIX content verification failed' }
$unpacked = Join-Path $work.FullName 'unpacked'
& $sdk.FullName unpack /p $msix /d $unpacked
if ($LASTEXITCODE) { throw 'MSIX extraction failed' }
foreach ($inputFile in Get-ChildItem -LiteralPath $stage -Recurse -File) {
    $relative = [IO.Path]::GetRelativePath($stage,$inputFile.FullName)
    $resultFile = Join-Path $unpacked $relative
    if ((Get-FileHash -LiteralPath $inputFile.FullName).Hash -ne (Get-FileHash -LiteralPath $resultFile).Hash) {
        throw "MSIX content mismatch for $relative"
    }
}
$null = New-Item -ItemType Directory -Force -Path $Destination
foreach ($asset in Get-ChildItem -LiteralPath $out.FullName -File) {
    if (!$asset.Length) { throw "Empty package $asset" }
    Copy-Item -LiteralPath $asset.FullName -Destination $Destination
    Write-Output "$($asset.Name) $($asset.Length) bytes"
}
