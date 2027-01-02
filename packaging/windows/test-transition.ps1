param([Parameter(Mandatory)][ValidateSet('x64','arm64')][string]$Architecture)
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:RUNNER_ARCH -ne $Architecture -or $env:GITHUB_REPOSITORY -ne 'KosenkovPro/CheKakDroidTrim') {
    throw 'Only run on the disposable Windows runner for this repository'
}
$versions = [ordered]@{
    '2.13.0' = '6ff2dbbc1c828a506746e5c668f0181bf8a84f5f'
    '3.0.0' = 'f92e5639b5b9490a2e92029a27a3a42d8c7388b8'
}
$sequence = '2.13.0','3.0.0','2.13.0'
if ($env:TRIM_CANDIDATE) {
    $versions.Remove('2.13.0')
    $versions['3.1.0'] = $env:GITHUB_SHA
    $sequence = '3.0.0','3.1.0','3.0.0'
}
$repo = $env:GITHUB_REPOSITORY
$dest = Join-Path $env:RUNNER_TEMP 'trim-msi-transition'
$homeDir = Join-Path $env:LOCALAPPDATA 'store.chekak.droidtrim'
$exe = Join-Path $env:ProgramFiles 'CheKakDroidTrim/CheKakDroidTrim.exe'
foreach ($file in $dest, $homeDir, $exe) {
    if (Test-Path -LiteralPath $file) { throw "Expected a clean runner at $file" }
}
New-Item -ItemType Directory -Path $dest | Out-Null
$suffixes = @('-portable.exe','_en-US.msi','_ru-RU.msi','-setup.exe')
foreach ($version in $versions.Keys) {
    foreach ($suffix in $suffixes) {
        $name = "CheKakDroidTrim_${version}_${Architecture}$suffix"
        $path = Join-Path $dest $name
        if ($env:TRIM_CANDIDATE -and $version -eq '3.1.0') {
            Copy-Item -LiteralPath (Join-Path $env:TRIM_CANDIDATE $name) -Destination $path
            continue
        }
        gh release download "v$version" --repo $repo --pattern $name --dir $dest
        if ($LASTEXITCODE) { throw "Download failed for $name" }
        gh attestation verify $path --repo $repo --source-ref refs/heads/main --source-digest $versions[$version] --signer-workflow "$repo/.github/workflows/release.yml"
        if ($LASTEXITCODE) { throw "Unverified asset $name" }
    }
}
# The app stores device modes outside Program Files. Seed a read-only test
# preference and a backup marker. These checks do not require a WebView or ADB.
New-Item -ItemType Directory -Path $homeDir | Out-Null
$hash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([Text.Encoding]::UTF8.GetBytes('emulator-5584'))).ToLowerInvariant()
$mode = Join-Path $homeDir "mode-$hash"
$backup = Join-Path $homeDir 'backups/marker.json'
New-Item -ItemType Directory -Path (Split-Path $backup) | Out-Null
[IO.File]::WriteAllText($mode, 'read')
[IO.File]::WriteAllText($backup, '{"fixture":true}')
function Assert-TrimFixture {
    if ([IO.File]::ReadAllText($mode) -cne 'read' -or [IO.File]::ReadAllText($backup) -cne '{"fixture":true}') {
        throw 'Installer modified the device mode or backup marker'
    }
}
function Invoke-TrimPackage([string]$operation, [string]$path) {
    $process = Start-Process msiexec.exe -ArgumentList "$operation `"$path`" /qn /norestart" -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(180000) -or $process.ExitCode -ne 0) {
        throw "MSI $operation failed for $path with exit code $($process.ExitCode)"
    }
    Assert-TrimFixture
}
foreach ($language in 'en-US','ru-RU') {
    $installed = $null
    try {
        foreach ($version in $sequence) {
            $prefix = Join-Path $dest "CheKakDroidTrim_${version}_${Architecture}"
            $msi = "${prefix}_$language.msi"
            Invoke-TrimPackage /i $msi
            $installed = $msi
            node docs/check-nsis.cjs $exe "$prefix-portable.exe" MSI
            if ($LASTEXITCODE) { throw 'Installed binary does not match the attested portable binary' }
            python -I "reference-$version/packaging/check-reference.py" $exe
            if ($LASTEXITCODE) { throw 'Installed CLI or MCP failed' }
            Write-Output "PASS $Architecture $language $version"
        }
    } finally {
        if ($installed) { Invoke-TrimPackage /x $installed }
    }
    if (Test-Path -LiteralPath $exe) { throw 'MSI uninstall left the application executable' }
}
$nsisExe = Join-Path $env:LOCALAPPDATA 'CheKakDroidTrim/CheKakDroidTrim.exe'
if (Test-Path -LiteralPath $nsisExe) { throw 'Unexpected NSIS installation' }
foreach ($version in $sequence) {
    $prefix = Join-Path $dest "CheKakDroidTrim_${version}_${Architecture}"
    $process = Start-Process -FilePath "$prefix-setup.exe" -ArgumentList '/S /NS' -WindowStyle Hidden -PassThru
    if (!$process.WaitForExit(180000) -or $process.ExitCode -ne 0) { throw 'NSIS transition failed' }
    Assert-TrimFixture
    node docs/check-nsis.cjs $nsisExe "$prefix-portable.exe"
    if ($LASTEXITCODE) { throw 'Unexpected NSIS application payload' }
    python -I "reference-$version/packaging/check-reference.py" $nsisExe
    if ($LASTEXITCODE) { throw 'NSIS reference mode failed' }
    Write-Output "PASS $Architecture NSIS $version"
}
