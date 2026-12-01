#requires -Version 5.1
<#
.SYNOPSIS
    Installs or removes the current user's weekly VirgoScorpio Hub worktree cleanup task.
#>
[CmdletBinding(SupportsShouldProcess = $true)]
param(
    [switch]$Uninstall,
    [string]$TaskName = 'VirgoScorpioHub-WorktreeCleanup',
    [string]$TaskPath = '\'
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

if (!(Get-Module -ListAvailable -Name ScheduledTasks)) {
    throw 'The Windows ScheduledTasks module is not available on this computer.'
}

$cleanupScript = Join-Path $PSScriptRoot 'cleanup-worktrees.ps1'

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -ErrorAction SilentlyContinue
    if ($null -eq $existing) {
        Write-Host "Scheduled task not found: $TaskPath$TaskName"
        return
    }

    if ($PSCmdlet.ShouldProcess("$TaskPath$TaskName", 'Unregister scheduled worktree cleanup task')) {
        Unregister-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -Confirm:$false
        Write-Host 'Scheduled cleanup task removed. Existing worktrees and logs were not changed.'
    }
    return
}

if (!(Test-Path -LiteralPath $cleanupScript -PathType Leaf)) {
    throw "Cleanup script is missing: $cleanupScript"
}

$powerShellExe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
if (!(Test-Path -LiteralPath $powerShellExe -PathType Leaf)) {
    throw "Windows PowerShell executable not found: $powerShellExe"
}

$arguments = '-NoProfile -NonInteractive -File "{0}" -Mode Apply -MinIdleDays 45 -MaxRemovals 3 -RefreshMain' -f $cleanupScript
$workingDirectory = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$action = New-ScheduledTaskAction -Execute $powerShellExe -Argument $arguments -WorkingDirectory $workingDirectory
$triggerTime = [DateTime]::Today.AddHours(3).AddMinutes(30)
$trigger = New-ScheduledTaskTrigger -Weekly -DaysOfWeek Sunday -At $triggerTime
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries

$task = New-ScheduledTask -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Conservative weekly cleanup of old, clean VirgoScorpio Hub linked worktrees already merged into origin/main. Never uses git worktree remove --force, deletes branch refs, or removes submodule worktrees.'

if ($PSCmdlet.ShouldProcess("$TaskPath$TaskName", 'Register weekly current-user worktree cleanup task')) {
    Register-ScheduledTask -TaskName $TaskName -TaskPath $TaskPath -InputObject $task -Force | Out-Null
    Write-Host "Installed: $TaskPath$TaskName"
    Write-Host 'Schedule: Sundays at 3:30 AM; starts when available if the computer was off.'
    Write-Host 'Runs only in the current user logon session with limited privileges.'
    Write-Host 'Policy: origin/main merged, clean, idle >=45 days, max 3 removals/run, no submodules/nested worktrees/user data.'
    Write-Host 'Audit report and run logs: var\worktree-cleanup\'
}
