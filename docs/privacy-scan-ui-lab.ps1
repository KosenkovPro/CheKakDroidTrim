# Disposable Api36 only. Run from repository root on Windows with an English WebView2 locale.
$ErrorActionPreference="Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
node -e 'require("./docs/tasks-lab.cjs").guard()'
if ($LASTEXITCODE) {throw "Needs isolated Api36"}
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:TEMP "registry-lab-300-isolated"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu"
$proc=Start-Process -FilePath "$pwd/target/debug/CheKakDroidTrim.exe" -WindowStyle Hidden -PassThru
try {
Start-Sleep -Seconds 7
$proc.Refresh()
if ($proc.HasExited) {throw "App exited"}
$root=[System.Windows.Automation.AutomationElement]::RootElement
$condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
$window=$root.FindFirst([System.Windows.Automation.TreeScope]::Children,$condition)
if (!$window) {throw "No app window"}
function Get-LabElements {
  $window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
}
$elements=Get-LabElements
function Invoke-LabButton($label) {
  Write-Output "Waiting for $label"
  for ($attempt=0;$attempt -lt 20;$attempt++){
    $button=Get-LabElements | Where-Object {$_.Current.Name -eq $label -and $_.Current.IsEnabled -and $_.Current.ControlType.ProgrammaticName -eq "ControlType.Button"} | Select-Object -First 1
    if($button){break}
    Start-Sleep -Milliseconds 500
  }
  if(!$button){throw "Missing enabled button $label"}
  $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
  Start-Sleep -Milliseconds 800
}
Invoke-LabButton "Privacy"
function Get-Field($id) {
  $window.FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::AutomationIdProperty,$id))
}
function Get-Result {
  (Get-Field "regCounts").FindFirst([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition).Current.Name
}
$initial=Get-Result
if ($initial -notmatch "^\d{3} / ") {throw "Missing lab inventory"}
Write-Output $initial
(Get-Field "regQuery").GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue("com.android.egg")
Start-Sleep -Milliseconds 500
if ((Get-Result) -notmatch "^1 / ") {throw "Missing Android package"}
Start-Sleep -Milliseconds 400
Invoke-LabButton "Analyze APK and DEX"
for ($i=0;$i -lt 35;$i++) {
    $result=Get-LabElements | Where-Object {$_.Current.Name -match "Local analysis.*com.android.egg"}
    if($result){break}
    Start-Sleep -Milliseconds 400
}
if(!$result) {throw "Missing privacy report"}
if(!(Get-LabElements | Where-Object {$_.Current.Name -match "classes.dex"})) {throw "No DEX evidence"}
Write-Output "PASS WebView2 installed APK and DEX"
Invoke-LabButton "← Back"
Invoke-LabButton "Start observation"
for ($i=0;$i -lt 55;$i++) {
    $observed=Get-LabElements | Where-Object {$_.Current.Name -match "Observation.*com.android.egg"}
    if($observed){break}
    Start-Sleep -Milliseconds 400
}
if(!$observed -or !(Get-LabElements | Where-Object {$_.Current.Name -match "Session traffic"})) {throw "Missing observation"}
Write-Output "PASS WebView2 dynamic observation and UID traffic"
Invoke-LabButton "← Back"
(Get-Field "regScope").GetCurrentPattern([System.Windows.Automation.ExpandCollapsePattern]::Pattern).Expand()
Start-Sleep -Milliseconds 400
$all=Get-LabElements | Where-Object {$_.Current.Name -eq "All records"} | Select-Object -First 1
$all.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
Start-Sleep -Milliseconds 500
(Get-Field "regQuery").GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue("dac55a0d17b1edf7e7286b48cfbd70c7c52fbb32a00af062c68830a437c47959")
Start-Sleep -Milliseconds 700
if ((Get-Result) -notmatch "^1 / 300 " -or !(Get-LabElements | Where-Object {$_.Current.Name -match "QUERY_ALL_PACKAGES"})) {throw "Missing F-Droid build"}
Write-Output "PASS WebView2 F-Droid static inventory evidence by APK digest"
Start-Sleep -Milliseconds 500
(Get-Field "regQuery").GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).SetValue("otello.dgis.ru")
Start-Sleep -Milliseconds 500
if ((Get-Result) -notmatch "^1 / 300 .*Studied 288 .*Same publisher 12") {throw "Unexpected publisher card"}
Invoke-LabButton "2ГИС · Study"
if ((Get-Result) -notmatch "^1 / 300 " -or !(Get-LabElements | Where-Object {$_.Current.Name -match "TRANSPORT_VPN"})) {throw "Exact link did not open the study"}
Write-Output "PASS WebView2 locale en, live profile, catalog, publisher, exact match and technical evidence"
} finally {if (!$proc.HasExited) {$proc.Kill()}}
