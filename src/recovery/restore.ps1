# CheKakDroidTrim emergency kit. No device writes without -Apply and confirmation.
[CmdletBinding()]
param([switch]$Apply)
$ErrorActionPreference = 'Stop'
$serial = '@SERIAL@'
$profileId = '@USER@'
$generation = '@GENERATION@'
$sdk = '@SDK@'
$build = '@BUILD@'
$packages = '@PACKAGES@'.Split(' ')
$adbPath = (Get-Command adb -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
function Invoke-KitAdb {
    $reply = $null | & $adbPath -s $serial @args
    if ($LASTEXITCODE -ne 0) { throw "ADB failed: $args" }
    return $reply
}
function Get-KitIdentity($active, $dump) {
    $ids = @{}
    $used = @{}
    $invalid = 'Profile identity unavailable or changed'
    foreach ($line in $dump) {
        if ($line -cnotmatch '^\s*UserInfo\{.*serialNo=') { continue }
        if ($line -cnotmatch '^\s*UserInfo\{(0|[1-9][0-9]*):.*:[a-fA-F0-9]+\}([^}]*)$') { throw $invalid }
        $id = $Matches[1]
        $numbers = @($Matches[2] -split '\s+' | Where-Object { $_ -clike 'serialNo=*' })
        if ($numbers.Count -ne 1 -or $numbers[0] -cnotmatch '^serialNo=(0|[1-9][0-9]*)$') { throw $invalid }
        $number = $Matches[1]
        if ([double]$id -gt 2147483647 -or [double]$number -gt 2147483647 -or
            $ids.ContainsKey($id) -or $used.ContainsKey($number)) { throw $invalid }
        $ids[$id] = $number
        $used[$number] = $true
    }
    if ($ids[$profileId] -cne $generation -or !$ids.ContainsKey($active)) { throw $invalid }
    return "$active/$($ids[$active])"
}
function Assert-KitTarget {
    if (((Invoke-KitAdb get-state) -join "`n") -cne 'device') { throw 'Device unavailable' }
    if (((Invoke-KitAdb shell getprop ro.build.fingerprint) -join "`n") -cne $build) { throw 'Build mismatch' }
    if (((Invoke-KitAdb shell getprop ro.build.version.sdk) -join "`n") -cne $sdk) { throw 'SDK mismatch' }
    $active = (Invoke-KitAdb shell am get-current-user) -join "`n"
    if ($active -cnotmatch '^[0-9]+$') { throw 'Foreground profile unavailable' }
    $users = @(Invoke-KitAdb shell pm list users)
    foreach ($id in @($profileId, $active)) {
        if (@($users | Where-Object {
            $_.TrimStart().StartsWith("UserInfo{${id}:", [StringComparison]::Ordinal)
        }).Count -ne 1) { throw 'Profile unavailable' }
    }
    $dump = @(Invoke-KitAdb shell dumpsys user)
    $identity = Get-KitIdentity $active $dump
    if ($script:foreground -and $script:foreground -cne $identity) { throw 'Foreground profile changed' }
    $script:foreground = $identity
}
function Test-KitPackage {
    $rows = @(Invoke-KitAdb shell pm list packages -s @args --user $profileId $pkg)
    foreach ($row in $rows) {
        if ($row -and $row -cnotmatch '^package:[a-zA-Z0-9._-]+$') { throw 'Cannot read package state' }
    }
    $count = @($rows -ceq "package:$pkg").Count
    if ($count -gt 1) { throw 'Cannot read package state' }
    return $count
}
function Get-KitState {
    $flags = "$(Test-KitPackage -u)$(Test-KitPackage)$(Test-KitPackage -e)$(Test-KitPackage -d)"
    switch ($flags) {
        '1110' { return 'Enabled' }
        '1101' { return 'Disabled' }
        '1000' { return 'Uninstalled' }
        default { throw "Unclear system package state: $pkg" }
    }
}
$script:foreground = $null
Assert-KitTarget
Write-Output "SDK $sdk, foreground profile/serial $script:foreground"
$preview = [System.Collections.Generic.Queue[string]]::new()
Write-Output "Target $serial #$profileId" "Build $build"
foreach ($pkg in $packages) {
    $current = Get-KitState
    $preview.Enqueue($current)
    Write-Output "$pkg $current -> Enabled"
}
if (-not $Apply) {
    Write-Output 'Preview only. To restore run .\restore.ps1 -Apply'
    return
}
$answer = Read-Host "Type RESTORE $serial #$profileId to enable the listed packages"
if ($answer -cne "RESTORE $serial #$profileId") { throw 'Cancelled' }
Assert-KitTarget
foreach ($pkg in $packages) {
    $current = Get-KitState
    if ($current -cne $preview.Dequeue()) { throw "Package state changed: $pkg" }
    $preview.Enqueue($current)
}
foreach ($pkg in $packages) {
    Assert-KitTarget
    $current = Get-KitState
    if ($current -cne $preview.Dequeue()) { throw "Package state changed: $pkg" }
    if ($current -eq 'Uninstalled') {
        Assert-KitTarget
        Invoke-KitAdb shell pm install-existing --user $profileId $pkg
        $current = Get-KitState
    }
    if ($current -eq 'Disabled') {
        Assert-KitTarget
        Invoke-KitAdb shell pm enable --user $profileId $pkg
    }
    if ((Get-KitState) -ne 'Enabled') { throw "Restore not verified: $pkg" }
    Assert-KitTarget
    Write-Output "Verified Enabled $pkg"
}
foreach ($pkg in $packages) {
    if ((Get-KitState) -cne 'Enabled') { throw "Final verification failed: $pkg" }
}
Assert-KitTarget
Write-Output 'Batch verified'
