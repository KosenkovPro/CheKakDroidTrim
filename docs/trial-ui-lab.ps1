# Isolated test build, Api36, com.android.egg and profile 0 only.
$ErrorActionPreference="Stop"
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes
$exe=$env:TRIM_COVERAGE_EXE
if(!([Text.Encoding]::ASCII.GetString([IO.File]::ReadAllBytes($exe)).Contains("store.chekak.droidtrim.coveragetest300"))){throw "Wrong build"}
$env:WEBVIEW2_USER_DATA_FOLDER=Join-Path $env:TEMP "trial300-standalone"
$env:WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--disable-gpu --lang=en-US"
function Confirm-LabScope {
  node -e 'require("./docs/tasks-lab.cjs").guard()'
  if ($LASTEXITCODE) {throw "Needs isolated Api36"}
}
function Invoke-LabTrial($tool,$options,$steps){
 Confirm-LabScope
 $options.serial="emulator-5584"
 if($tool -ne "policy"){$options.user=0; $options.packages=@("com.android.egg")}
 $request=($options|ConvertTo-Json -Compress).Replace('"','\"')
 $out="$pwd/target/trial300-$tool.json"
 $proc=Start-Process -FilePath $exe -ArgumentList "--call $tool $request --allow-tools $tool" -PassThru -WindowStyle Hidden -RedirectStandardOutput $out -RedirectStandardError "$pwd/target/trial300-$tool.err"
 $root=[System.Windows.Automation.AutomationElement]::RootElement
 $condition=[System.Windows.Automation.PropertyCondition]::new([System.Windows.Automation.AutomationElement]::ProcessIdProperty,$proc.Id)
 try{
 foreach($step in $steps){
  $sent=$false
  for($i=0;$i -lt 160;$i++){
   if($proc.HasExited){break}
   Start-Sleep -Milliseconds 400
   $window=$root.FindFirst([System.Windows.Automation.TreeScope]::Children,$condition)
   if(!$window){continue}
   $elements=$window.FindAll([System.Windows.Automation.TreeScope]::Descendants,[System.Windows.Automation.Condition]::TrueCondition)
   $text=($elements|ForEach-Object {$_.Current.Name}) -join " "
   if(!$text.Contains($step[0])){continue}
   $button=$elements|Where-Object {$_.Current.Name -eq $step[1] -and $_.Current.IsEnabled -and $_.Current.ControlType.ProgrammaticName -eq "ControlType.Button"}|Select-Object -Last 1
   if(!$button){continue}
   if(!$text.Contains("emulator-5584") -or ($tool -ne "policy" -and !$text.Contains("com.android.egg"))){throw "Target mismatch"}
   Confirm-LabScope
   $button.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
   Write-Host "PASS $tool $($step[0])"
   $sent=$true
   break
  }
  if(!$sent){throw "Missing $($step[0]) for $tool"}
 }
 if(!$proc.WaitForExit(150000) -or $proc.ExitCode -ne 0){throw "Call failed $tool"}
 return Get-Content -Raw $out|ConvertFrom-Json
 }finally{if(!$proc.HasExited){$proc.Kill()}}
}
$archive=Invoke-LabTrial "backup_apk" @{} (,@("APK → PC","Confirm"))
if(!$archive.archiveId){throw "Missing APK"}
Write-Host "PASS verified target archive id"

$wizard=@(@("Check profile and apps","Next"),@("What could stop working","Next"),@("Backup and trial disable","Back up and disable"),@("Back up and disable these apps?","Allow once"))
$trial=Invoke-LabTrial "safe_apply" @{to="Disabled";wizard=$true;once=$true;trialDays=1} $wizard
if(!$trial.applied -or !$trial.reviewAfter -or !$trial.snapshot){throw "Trial failed"}
try{
 Confirm-LabScope
 $state=& $exe --call rollback '{"serial":"emulator-5584","user":0,"action":"list","recoveryCenter":true}' --access inspect |ConvertFrom-Json
 if(!$state.operations -or $state.operations[0].snapshot -ne $trial.snapshot -or $state.operations[0].resume[0] -ne "com.android.egg"){throw "Missing review"}
 Write-Host "PASS recovery center and trial identity"
 $steps=@(@("Check profile and apps","Next"),@("What could stop working","Next"),@("Verify again","Verify backup"),@("Approval covers only this operation","Allow once"),@($trial.snapshot,"Cancel"))
 $reject=Invoke-LabTrial "safe_apply" @{to="Uninstalled";wizard=$true;once=$true;resume=$trial.snapshot} $steps
 if($reject.applied -ne $false -or $reject.error -notmatch 'cancelled'){throw "Expected refusal"}
 Confirm-LabScope
 if((adb -s emulator-5584 shell pm list packages -d --user 0 com.android.egg) -ne "package:com.android.egg"){throw "Unexpected state"}
 Write-Host "PASS refusal left trial disabled"
}finally{
 try{
  $null=Invoke-LabTrial "policy" @{mode="safe"} (,@("Allow device changes?","Confirm"))
  $restored=Invoke-LabTrial "emergency_restore" @{snapshot=$trial.snapshot} (,@("Enable selected packages?","Confirm"))
  if(!$restored.recovery.complete){throw "Restore incomplete"}
  Write-Host "PASS restored via trial snapshot"
 }finally{
  Confirm-LabScope
  $null=& $exe --call policy '{"serial":"emulator-5584","mode":"read"}'
  if($LASTEXITCODE){throw "Cannot return to read only"}
 }
}
