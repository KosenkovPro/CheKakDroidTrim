# Never run against a user's desktop or an existing installation.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:RUNNER_ARCH -ne 'X64' -or $env:GITHUB_REPOSITORY -ne 'KosenkovPro/CheKakDroidTrim' -or
    $env:GITHUB_WORKFLOW -ne 'Windows update handoff') {
    throw 'Only run in the disposable Windows update workflow'
}
$homeDir = Join-Path $env:LOCALAPPDATA 'store.chekak.droidtrim'
$installed = Join-Path $env:LOCALAPPDATA 'CheKakDroidTrim/CheKakDroidTrim.exe'
$reference = Join-Path $env:RUNNER_TEMP 'CheKakDroidTrim_2.10.0_x64-portable.exe'
if ((Test-Path -LiteralPath $homeDir) -or (Test-Path -LiteralPath $installed)) { throw 'Expected a fresh runner' }
if ((Get-FileHash $reference).Hash -ne 'd123fca59a4cfa203f4815adc64cfaeca934e93135050b1ac8fbc84def34b7ae') { throw 'Unexpected reference' }
$initial = (Resolve-Path 'target/release/bundle/nsis/CheKakDroidTrim_2.11.0_x64-setup.exe').Path
$proc = Start-Process -FilePath $initial -ArgumentList '/S /NS' -WindowStyle Hidden -PassThru
if (!$proc.WaitForExit(180000) -or $proc.ExitCode -ne 0) { throw 'Baseline installation failed' }
$baseline = (Get-FileHash -LiteralPath $installed).Hash
node docs/check-nsis.cjs $installed 'target/release/CheKakDroidTrim.exe'
if ($LASTEXITCODE) { throw 'Baseline mismatch' }
Write-Output 'PASS baseline v2.11.0 installed'
node packaging/windows/update-handoff.cjs
if ($LASTEXITCODE) { throw 'WebView2 handoff failed' }
$ownerId = [int](Get-Content -LiteralPath "$env:RUNNER_TEMP/trim-app.pid" -Raw)
$name = 'CheKakDroidTrim_2.10.0_x64-setup.exe'
$sha = 'c39df855c534fd6028eb7819c123b8140a9b9df70fba35a449f733dacf86e78f'
$stage = @(Get-ChildItem -LiteralPath $homeDir -Directory -Filter 'release-*')
if ($stage.Count -ne 1) { throw 'Expected one staged installer' }
$setup = Join-Path $stage[0].FullName $name
if ((Get-FileHash -LiteralPath $setup).Hash -ne $sha) { throw 'Installer mismatch' }
$child = @(Get-CimInstance Win32_Process -Filter "ParentProcessId=$ownerId" | Where-Object { $_.ExecutablePath -eq $setup })
if ($child.Count -ne 1) { throw 'Expected the verified installer as a direct child of the application' }
$wizard = Get-Process -Id $child[0].ProcessId
if ($wizard.Path -ne $setup) { throw 'Unexpected wizard identity' }
Write-Output 'PASS verified installer launched directly by the app'
# Do not automate system-wide keyboard input. End only this lab wizard and
# run the exact same staged bytes in silent mode on the disposable machine.
$wizard.Kill()
if (!$wizard.WaitForExit(15000)) { throw 'Wizard did not exit' }
if ((Get-FileHash -LiteralPath $setup).Hash -ne $sha) { throw 'Installer changed before silent install' }
$proc = Start-Process -FilePath $setup -ArgumentList '/S /NS' -WindowStyle Hidden -PassThru
if (!$proc.WaitForExit(180000) -or $proc.ExitCode -ne 0) { throw 'NSIS install failed' }
if ((Get-FileHash -LiteralPath $installed).Hash -eq $baseline) { throw 'Expected a changed executable' }
node docs/check-nsis.cjs $installed $reference
if ($LASTEXITCODE) { throw 'Unexpected NSIS payload' }
Write-Output 'PASS installed payload matches the attested Windows release'
