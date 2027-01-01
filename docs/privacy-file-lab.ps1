# Windows-only test using an APK from the isolated Api36 emulator.
$ErrorActionPreference="Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
node -e 'require("./docs/tasks-lab.cjs").guard()'
if ($LASTEXITCODE) {throw "Expected isolated Api36"}
$pkg=(adb -s emulator-5584 shell pm path --user 0 com.android.egg).Trim().Substring(8)
if ($pkg -notmatch '^/[A-Za-z0-9._/-]+\.apk$') {throw "Expected base APK"}
adb -s emulator-5584 pull "$pkg" target/ck212.apk
if ($LASTEXITCODE) {throw "Copy failed"}
python -c "import zipfile,pathlib;pathlib.Path('target/ck212.dex').write_bytes(zipfile.ZipFile('target/ck212.apk').read('classes.dex'))"
if ($LASTEXITCODE) {throw "DEX extraction failed"}
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:TEMP "privacy-picker-212"
$root=[System.Windows.Automation.AutomationElement]::RootElement
function Find-LabControl($window,$id) {
    $cond=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,$id)
    $type=if ($id -eq "1") {"ControlType.Button"} else {"ControlType.Edit"}
    $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,$cond) | Where-Object {$_.Current.ControlType.ProgrammaticName -eq $type} | Select-Object -First 1
}
function Select-LabFile($proc,$ext) {
        $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
        $edit=$null
        for ($i=0;$i -lt 180 -and !$edit;$i++) {
            Start-Sleep -Milliseconds 300
            if ($proc.HasExited){throw "No picker"}
            foreach($window in $root.FindAll([System.Windows.Automation.TreeScope]::Children,$condition)){
                if($window.Current.ClassName -eq "#32770"){
                    $edit=Find-LabControl $window "1148"
                    if($edit){break}
                }
            }
        }
        if(!$edit){throw "Expected file name editor"}
        $path=(Resolve-Path "target/ck212.$ext").Path
        $edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue($path)
        Start-Sleep -Milliseconds 400
        $open=Find-LabControl $window "1"
        Write-Output "Picker $ext $($open.Current.Name) $($edit.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value -eq $path)"
        $open.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
}
foreach($ext in "apk","dex"){
    $argsList='--call privacy_file {} --allow-tools privacy_file'
    $proc=Start-Process -FilePath "$pwd/target/debug/CheKakDroidTrim.exe" -WindowStyle Hidden -ArgumentList $argsList -PassThru -RedirectStandardOutput "$pwd/target/pick-$ext.json" -RedirectStandardError "$pwd/target/pick-$ext.err"
    try {
        Select-LabFile $proc $ext
        if(!$proc.WaitForExit(30000) -or $proc.ExitCode -ne 0){throw "File analysis failed"}
        $r=Get-Content "target/pick-$ext.json" -Raw | ConvertFrom-Json
        if($r.parts[0].sha256 -ne (Get-FileHash "target/ck212.$ext").Hash -or $r.dexCount -ne 1 -or $r.runtimeVerified -ne $false){throw "Evidence mismatch"}
        if($ext -eq "apk"){$dex=$r.parts[0].dex[0].sha256}
        elseif($dex -ne $r.parts[0].sha256 -or $r.comparison.status -ne "standalone"){throw "Wrong DEX or registry identity"}
        Write-Output "PASS local picker $ext"
    } finally {if(!$proc.HasExited){$proc.Kill()}}
}

$info=[System.Diagnostics.ProcessStartInfo]::new()
$info.FileName="$pwd/target/debug/CheKakDroidTrim.exe"
$info.Arguments="--mcp --allow-tools privacy_file"
$info.UseShellExecute=$false
$info.CreateNoWindow=$true
$info.RedirectStandardInput=$true
$info.RedirectStandardOutput=$true
$info.StandardOutputEncoding=[System.Text.Encoding]::UTF8
$proc=[System.Diagnostics.Process]::Start($info)
function Read-LabReply {
    $line=$proc.StandardOutput.ReadLineAsync()
    if (!$line.Wait(60000)) {throw "No MCP reply"}
    $line.Result | ConvertFrom-Json -AsHashtable
}
try {
    $proc.StandardInput.WriteLine('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-11-25","capabilities":{},"clientInfo":{"name":"privacy-lab","version":"1"}}}')
    if ((Read-LabReply).id -ne 1) {throw "MCP initialization"}
    $proc.StandardInput.WriteLine('{"jsonrpc":"2.0","method":"notifications/initialized"}')
    foreach ($ext in "apk","dex") {
        $proc.StandardInput.WriteLine('{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"privacy_file","arguments":{}}}')
        Select-LabFile $proc $ext
        $reply=Read-LabReply
        if ($reply.id -ne 2 -or $reply.result.isError) {throw "MCP error"}
        $data=$reply.result.content[0].text | ConvertFrom-Json
        $expected=Get-Content "target/pick-$ext.json" -Raw | ConvertFrom-Json
        if (($data | ConvertTo-Json -Depth 40 -Compress) -cne ($expected | ConvertTo-Json -Depth 40 -Compress)) {throw "Different CLI/MCP report"}
        Write-Output "PASS CLI/MCP picker $ext"
    }
    $proc.StandardInput.Close()
    if(!$proc.WaitForExit(30000) -or $proc.ExitCode -ne 0){throw "MCP shutdown"}
} finally {if (!$proc.HasExited){$proc.Kill()}}
