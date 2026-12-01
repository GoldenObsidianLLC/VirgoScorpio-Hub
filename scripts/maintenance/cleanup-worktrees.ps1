#requires -Version 5.1
<#
.SYNOPSIS
    Audits and conservatively removes old, clean, merged Git worktrees under .worktrees.
.DESCRIPTION
    Defaults to Audit mode. Apply mode only removes registered linked worktrees whose
    HEAD is already reachable from origin/main, whose HEAD reflog has been inactive
    for the configured period, and which contain no user changes, sensitive ignored
    data, nested worktrees, submodules, or lock state. Branch refs are never deleted.
    Git's --force option is never used.
#>
[CmdletBinding()]
param(
    [ValidateSet('Audit', 'Apply')]
    [string]$Mode = 'Audit',

    [ValidateRange(1, 3650)]
    [int]$MinIdleDays = 45,

    [ValidateRange(1, 25)]
    [int]$MaxRemovals = 3,

    [switch]$RefreshMain,

    [string]$RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Invoke-Git {
    param(
        [Parameter(Mandatory = $true)][string]$WorkingDirectory,
        [Parameter(Mandatory = $true)][string[]]$GitArguments
    )

    try {
        $raw = @(& git -C $WorkingDirectory @GitArguments 2>&1)
        $code = $LASTEXITCODE
        $lines = @($raw | ForEach-Object { $_.ToString() })
        return [pscustomobject]@{
            ExitCode = [int]$code
            Lines = [string[]]$lines
        }
    }
    catch {
        return [pscustomobject]@{
            ExitCode = 127
            Lines = [string[]]@($_.Exception.Message)
        }
    }
}

function Test-PathWithin {
    param([string]$Child, [string]$Parent)

    $parentPrefix = $Parent.TrimEnd([char[]]@('\', '/')) + [IO.Path]::DirectorySeparatorChar
    return $Child.StartsWith($parentPrefix, [StringComparison]::OrdinalIgnoreCase)
}

function Test-DisposableIgnoredPath {
    param([string]$RelativePath)

    $normalized = $RelativePath.Trim().Trim('"').Replace('\', '/').TrimStart('/')
    if ([string]::IsNullOrWhiteSpace($normalized)) { return $false }

    # Only known rebuildable dependency, test and compiler outputs may be discarded
    # with an otherwise clean, merged, inactive worktree. Never include env, var,
    # artifacts, databases, logs or arbitrary user-generated folders here.
    if ($normalized -match '(^|/)node_modules(/|$)') { return $true }

    $cacheDirectoryNames = @(
        'coverage',
        'playwright-report',
        'test-results',
        'blob-report',
        'dist',
        'build',
        '.cache',
        '.turbo',
        '.vite',
        '.parcel-cache',
        '.next',
        '.nuxt',
        '.svelte-kit'
    )

    foreach ($segment in $normalized.Split('/')) {
        if ($cacheDirectoryNames -contains $segment) {
            return $true
        }
    }

    if ($normalized -match '\.tsbuildinfo$') { return $true }
    return $false
}

function Get-UnsafeStatusLines {
    param([string[]]$StatusLines)

    $unsafe = New-Object 'System.Collections.Generic.List[string]'
    foreach ($statusLine in $StatusLines) {
        if ([string]::IsNullOrWhiteSpace($statusLine) -or $statusLine.Length -lt 3) { continue }
        $xy = $statusLine.Substring(0, 2)
        $relativePath = $statusLine.Substring(3)

        if ($xy -eq '!!' -and (Test-DisposableIgnoredPath -RelativePath $relativePath)) {
            continue
        }
        $unsafe.Add($statusLine) | Out-Null
    }
    return [string[]]$unsafe.ToArray()
}


function Get-DisposableIgnoredPaths {
    param([string[]]$StatusLines)

    $paths = New-Object 'System.Collections.Generic.List[string]'
    foreach ($statusLine in $StatusLines) {
        if ([string]::IsNullOrWhiteSpace($statusLine) -or $statusLine.Length -lt 3) { continue }
        if ($statusLine.Substring(0, 2) -ne '!!') { continue }

        $relativePath = $statusLine.Substring(3).Trim().Trim('"').Replace('\', '/').TrimStart('/').TrimEnd('/')
        if ([string]::IsNullOrWhiteSpace($relativePath)) { continue }
        if (!(Test-DisposableIgnoredPath -RelativePath $relativePath)) { continue }
        if (!$paths.Contains($relativePath)) { $paths.Add($relativePath) }
    }

    return [string[]]$paths.ToArray()
}

function Remove-DisposableIgnoredCaches {
    param(
        [Parameter(Mandatory = $true)][string]$WorktreePath,
        [string[]]$RelativePaths
    )

    # Preflight every allowlisted path before deleting any cache. A reparse point
    # anywhere in the cache tree causes a fail-closed skip; it is never followed.
    $targets = New-Object 'System.Collections.Generic.List[object]'
    foreach ($relativePath in $RelativePaths) {
        $normalized = $relativePath.Replace('/', [IO.Path]::DirectorySeparatorChar)
        $fullPath = [IO.Path]::GetFullPath((Join-Path $WorktreePath $normalized))
        if (!(Test-PathWithin -Child $fullPath -Parent $WorktreePath)) {
            throw "Disposable cache path escapes its worktree: $relativePath"
        }
        if (!(Test-Path -LiteralPath $fullPath)) { continue }

        $cursor = [IO.Path]::GetFullPath($WorktreePath)
        foreach ($segment in $relativePath.Split('/')) {
            $cursor = Join-Path $cursor $segment
            if (!(Test-Path -LiteralPath $cursor)) { break }
            $item = Get-Item -LiteralPath $cursor -Force -ErrorAction Stop
            if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                throw "Disposable cache contains a symbolic link or reparse point: $relativePath"
            }
        }

        $item = Get-Item -LiteralPath $fullPath -Force -ErrorAction Stop
        if ($item.PSIsContainer) {
            $pending = New-Object 'System.Collections.Generic.Stack[string]'
            $pending.Push($fullPath)
            while ($pending.Count -gt 0) {
                $directory = $pending.Pop()
                $children = @(Get-ChildItem -LiteralPath $directory -Force -ErrorAction Stop)
                foreach ($child in $children) {
                    if ($child.Name -match '^(?:\.git|\.svn|\.hg|\.env(?:\..*)?|\.npmrc|\.pypirc|credentials(?:\..*)?|id_(?:rsa|ed25519)(?:\.pub)?)$|\.(?:pem|key|pfx|p12|keystore|crt|cer|der)$') {
                        throw "Cache contains Git metadata, credentials, or a key/certificate file: $($child.FullName)"
                    }
                    if (($child.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
                        throw "Disposable cache contains a symbolic link or reparse point: $($child.FullName)"
                    }
                    if ($child.PSIsContainer) { $pending.Push($child.FullName) }
                }
            }
        }

        $targets.Add([pscustomobject]@{
            Path = $fullPath
            RelativePath = $relativePath
        }) | Out-Null
    }

    $removed = New-Object 'System.Collections.Generic.List[string]'
    foreach ($target in $targets) {
        Remove-Item -LiteralPath $target.Path -Recurse -Force -ErrorAction Stop
        if (Test-Path -LiteralPath $target.Path) {
            throw "Disposable cache still exists after removal: $($target.RelativePath)"
        }
        $removed.Add($target.RelativePath) | Out-Null
    }

    return [string[]]$removed.ToArray()
}


function Add-Decision {
    param(
        [System.Collections.Generic.List[object]]$List,
        [string]$Path,
        [string]$Branch,
        [string]$Decision,
        [string]$Reason,
        [object]$IdleDays = $null
    )

    $roundedIdle = $null
    if ($null -ne $IdleDays) { $roundedIdle = [math]::Round([double]$IdleDays, 1) }

    $List.Add([pscustomobject]@{
        Path = $Path
        Branch = $Branch
        Decision = $Decision
        Reason = $Reason
        IdleDays = $roundedIdle
    }) | Out-Null
}

$root = [IO.Path]::GetFullPath($RepositoryRoot)
$worktreesRoot = [IO.Path]::GetFullPath((Join-Path $root '.worktrees'))
$logDirectory = Join-Path $root 'var\worktree-cleanup'
$startedAt = [DateTime]::UtcNow
$exitCode = 0
$lockStream = $null
$eligible = New-Object 'System.Collections.Generic.List[object]'
$skipped = New-Object 'System.Collections.Generic.List[object]'
$removed = New-Object 'System.Collections.Generic.List[object]'
$failed = New-Object 'System.Collections.Generic.List[object]'
$errors = New-Object 'System.Collections.Generic.List[string]'
$pruneLines = @()
$fetchLines = @()
$reportPath = $null

try {
    if (!(Test-Path -LiteralPath $root -PathType Container)) {
        throw "Repository root does not exist: $root"
    }
    if (!(Test-Path -LiteralPath (Join-Path $root '.git'))) {
        throw "Repository root does not contain a .git directory or file: $root"
    }

    New-Item -ItemType Directory -Path $logDirectory -Force | Out-Null

    $lockPath = Join-Path $logDirectory 'cleanup.lock'
    $lockStream = [IO.File]::Open(
        $lockPath,
        [IO.FileMode]::OpenOrCreate,
        [IO.FileAccess]::ReadWrite,
        [IO.FileShare]::None
    )

    $topLevel = Invoke-Git -WorkingDirectory $root -GitArguments @('rev-parse', '--show-toplevel')
    if ($topLevel.ExitCode -ne 0) {
        throw "Git could not validate the repository root: $($topLevel.Lines -join ' ')"
    }
    $resolvedTopLevel = [IO.Path]::GetFullPath($topLevel.Lines[-1])
    if (!$resolvedTopLevel.Equals($root, [StringComparison]::OrdinalIgnoreCase)) {
        throw "RepositoryRoot resolves to '$resolvedTopLevel', not '$root'."
    }

    $remoteUrl = Invoke-Git -WorkingDirectory $root -GitArguments @('remote', 'get-url', 'origin')
    if ($remoteUrl.ExitCode -ne 0 -or $remoteUrl.Lines.Count -eq 0) {
        throw "The origin remote is not configured. Cleanup is fail-closed."
    }
    $normalizedOrigin = $remoteUrl.Lines[-1].Trim().Replace('\', '/')
    if ($normalizedOrigin -notmatch '^(?:https?://github\.com/|ssh://git@github\.com/|git@github\.com/)GoldenObsidianLLC/VirgoScorpio-Hub(?:\.git)?$') {
        throw "Origin does not point to GoldenObsidianLLC/VirgoScorpio-Hub. Refusing cleanup."
    }

    if ($RefreshMain) {
        $fetch = Invoke-Git -WorkingDirectory $root -GitArguments @(
            'fetch', '--no-tags', 'origin',
            '+refs/heads/main:refs/remotes/origin/main'
        )
        $fetchLines = @($fetch.Lines)
        if ($fetch.ExitCode -ne 0) {
            throw "Refreshing origin/main failed. No worktrees were removed. $($fetch.Lines -join ' ')"
        }
    }

    $mainRef = 'refs/remotes/origin/main'
    $mainExists = Invoke-Git -WorkingDirectory $root -GitArguments @(
        'show-ref', '--verify', '--quiet', $mainRef
    )
    if ($mainExists.ExitCode -ne 0) {
        throw "The local $mainRef ref is missing. Run with -RefreshMain; cleanup is fail-closed."
    }

    $listing = Invoke-Git -WorkingDirectory $root -GitArguments @('worktree', 'list', '--porcelain')
    if ($listing.ExitCode -ne 0) {
        throw "Could not enumerate registered worktrees: $($listing.Lines -join ' ')"
    }

    $worktreeRecords = New-Object 'System.Collections.Generic.List[object]'
    $current = $null

    foreach ($line in $listing.Lines) {
        if ($line -match '^worktree (.+)$') {
            if ($null -ne $current) { $worktreeRecords.Add($current) | Out-Null }
            $current = [ordered]@{
                Path = $Matches[1]
                Head = ''
                Branch = ''
                Locked = $false
                Prunable = $false
            }
            continue
        }
        if ($null -eq $current) { continue }

        if ($line -match '^HEAD ([0-9a-fA-F]+)$') {
            $current.Head = $Matches[1]
        }
        elseif ($line -match '^branch refs/heads/(.+)$') {
            $current.Branch = $Matches[1]
        }
        elseif ($line -eq 'locked' -or $line -match '^locked ') {
            $current.Locked = $true
        }
        elseif ($line -eq 'prunable' -or $line -match '^prunable ') {
            $current.Prunable = $true
        }
        elseif ([string]::IsNullOrWhiteSpace($line)) {
            $worktreeRecords.Add($current) | Out-Null
            $current = $null
        }
    }
    if ($null -ne $current) { $worktreeRecords.Add($current) | Out-Null }

    $registeredPaths = @(
        foreach ($record in $worktreeRecords) {
            try { [IO.Path]::GetFullPath($record.Path) } catch { }
        }
    )

    foreach ($record in $worktreeRecords) {
        $candidatePath = [IO.Path]::GetFullPath($record.Path)

        # This automation never touches the primary checkout or registered worktrees outside .worktrees.
        if (!(Test-PathWithin -Child $candidatePath -Parent $worktreesRoot)) { continue }

        if (!(Test-Path -LiteralPath $candidatePath -PathType Container)) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Registered path is missing; leave metadata to Git prune.'
            continue
        }

        if ($record.Locked) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Git worktree is locked.'
            continue
        }

        if ($record.Prunable) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Git marks this worktree prunable; metadata cleanup is handled separately.'
            continue
        }

        if ([string]::IsNullOrWhiteSpace($record.Branch)) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Detached or unattached worktree; manual review is required.'
            continue
        }

        if ($record.Branch -match '^(main|master)$') {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Protected main/master branch.'
            continue
        }

        $item = Get-Item -LiteralPath $candidatePath -Force
        if (($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Worktree root is a reparse point or symbolic link.'
            continue
        }

        $nestedRegistered = @(
            $registeredPaths | Where-Object {
                !$_.Equals($candidatePath, [StringComparison]::OrdinalIgnoreCase) -and
                (Test-PathWithin -Child $_ -Parent $candidatePath)
            }
        )
        if ($nestedRegistered.Count -gt 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Contains one or more registered nested worktrees.'
            continue
        }

        $nestedFolder = Join-Path $candidatePath '.worktrees'
        if (Test-Path -LiteralPath $nestedFolder -PathType Container) {
            $nestedEntries = @(Get-ChildItem -LiteralPath $nestedFolder -Force -ErrorAction Stop)
            if ($nestedEntries.Count -gt 0) {
                Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Contains a non-empty nested .worktrees folder.'
                continue
            }
        }

        # Git refuses to remove linked worktrees that contain submodules. Detect gitlinks up front.
        $index = Invoke-Git -WorkingDirectory $candidatePath -GitArguments @('ls-files', '--stage')
        if ($index.ExitCode -ne 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Could not inspect the index for submodules.'
            continue
        }
        $gitlinks = @($index.Lines | Where-Object { $_ -match '^160000\s' })
        if ($gitlinks.Count -gt 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Contains a Git submodule; manual submodule-aware retirement is required.'
            continue
        }

        # Preserve every modified, staged, untracked, or non-cache ignored path.
        $status = Invoke-Git -WorkingDirectory $candidatePath -GitArguments @(
            'status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching'
        )
        if ($status.ExitCode -ne 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Git status failed; worktree state is unknown.'
            continue
        }

        $unsafeStatus = @(Get-UnsafeStatusLines -StatusLines $status.Lines)
        if ($unsafeStatus.Count -gt 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' (
                'Contains changes or ignored user data: ' + ($unsafeStatus -join '; ')
            )
            continue
        }

        if ([string]::IsNullOrWhiteSpace($record.Head)) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Worktree HEAD could not be resolved.'
            continue
        }

        $gitDirectory = Invoke-Git -WorkingDirectory $candidatePath -GitArguments @(
            'rev-parse', '--absolute-git-dir'
        )
        if ($gitDirectory.ExitCode -ne 0 -or $gitDirectory.Lines.Count -eq 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Could not locate per-worktree Git metadata.'
            continue
        }

        $headLogPath = Join-Path $gitDirectory.Lines[-1] 'logs\HEAD'
        if (!(Test-Path -LiteralPath $headLogPath -PathType Leaf)) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'HEAD reflog is unavailable; last activity cannot be established.'
            continue
        }

        $lastActivity = (Get-Item -LiteralPath $headLogPath).LastWriteTimeUtc
        $idleDays = ([DateTime]::UtcNow - $lastActivity).TotalDays
        if ($idleDays -lt $MinIdleDays) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' "Last HEAD activity is newer than $MinIdleDays days." $idleDays
            continue
        }

        # Require the exact worktree HEAD to be reachable from the refreshed mainline.
        $merged = Invoke-Git -WorkingDirectory $root -GitArguments @(
            'merge-base', '--is-ancestor', $record.Head, $mainRef
        )
        if ($merged.ExitCode -eq 1) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'HEAD is not an ancestor of origin/main; branch may contain unmerged work.'
            continue
        }
        if ($merged.ExitCode -ne 0) {
            Add-Decision $skipped $candidatePath $record.Branch 'SKIP' 'Could not prove HEAD is reachable from origin/main.'
            continue
        }

        $eligible.Add([pscustomobject]@{
            Path = $candidatePath
            Branch = $record.Branch
            Head = $record.Head
            LastActivityUtc = $lastActivity
            IdleDays = [math]::Round($idleDays, 1)
        }) | Out-Null
    }

    $eligible = @($eligible | Sort-Object LastActivityUtc)

    if ($Mode -eq 'Apply') {
        $removedCount = 0
        foreach ($candidate in $eligible) {
            if ($removedCount -ge $MaxRemovals) { break }

            if (!(Test-Path -LiteralPath $candidate.Path -PathType Container)) {
                Add-Decision $failed $candidate.Path $candidate.Branch 'FAILED' 'Path disappeared after audit.'
                continue
            }

            # Re-check all changed and ignored user data immediately before removal.
            $statusNow = Invoke-Git -WorkingDirectory $candidate.Path -GitArguments @(
                'status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching'
            )
            if ($statusNow.ExitCode -ne 0) {
                Add-Decision $skipped $candidate.Path $candidate.Branch 'SKIP' 'Git status failed during final re-check; no removal attempted.' $candidate.IdleDays
                continue
            }
            $unsafeNow = @(Get-UnsafeStatusLines -StatusLines $statusNow.Lines)
            if ($unsafeNow.Count -gt 0) {
                Add-Decision $skipped $candidate.Path $candidate.Branch 'SKIP' 'Worktree changed after audit; no removal attempted.' $candidate.IdleDays
                continue
            }

            $cachePaths = @(Get-DisposableIgnoredPaths -StatusLines $statusNow.Lines)
            $cachesPurged = @()
            if ($cachePaths.Count -gt 0) {
                try {
                    $cachesPurged = @(Remove-DisposableIgnoredCaches -WorktreePath $candidate.Path -RelativePaths $cachePaths)
                }
                catch {
                    Add-Decision $skipped $candidate.Path $candidate.Branch 'SKIP' (
                        'Disposable cache preflight/removal failed; worktree preserved: ' + $_.Exception.Message
                    ) $candidate.IdleDays
                    continue
                }
            }

            # Recheck after cache deletion so new/unignored user data still blocks retirement.
            $statusAfterCachePurge = Invoke-Git -WorkingDirectory $candidate.Path -GitArguments @(
                'status', '--porcelain=v1', '--untracked-files=all', '--ignored=matching'
            )
            if ($statusAfterCachePurge.ExitCode -ne 0) {
                Add-Decision $skipped $candidate.Path $candidate.Branch 'SKIP' 'Git status failed after disposable cache removal; no worktree removal attempted.' $candidate.IdleDays
                continue
            }
            $unsafeAfterCachePurge = @(Get-UnsafeStatusLines -StatusLines $statusAfterCachePurge.Lines)
            if ($unsafeAfterCachePurge.Count -gt 0) {
                Add-Decision $skipped $candidate.Path $candidate.Branch 'SKIP' 'Non-cache user data appeared or remained after cache removal; worktree preserved.' $candidate.IdleDays
                continue
            }

            $remove = Invoke-Git -WorkingDirectory $root -GitArguments @(
                'worktree', 'remove', $candidate.Path
            )
            if ($remove.ExitCode -eq 0) {
                $removed.Add([pscustomobject]@{
                    Path = $candidate.Path
                    Branch = $candidate.Branch
                    Head = $candidate.Head
                    IdleDays = $candidate.IdleDays
                    CachesPurged = @($cachesPurged)
                }) | Out-Null
                $removedCount++
            }
            else {
                Add-Decision $failed $candidate.Path $candidate.Branch 'FAILED' (
                    'Git refused non-forced removal: ' + ($remove.Lines -join ' ')
                ) $candidate.IdleDays
            }
        }
    }

    if ($Mode -eq 'Apply') {
        $prune = Invoke-Git -WorkingDirectory $root -GitArguments @(
            'worktree', 'prune', '--expire=30.days.ago', '--verbose'
        )
    }
    else {
        $prune = Invoke-Git -WorkingDirectory $root -GitArguments @(
            'worktree', 'prune', '--dry-run', '--verbose'
        )
    }
    $pruneLines = @($prune.Lines)
    if ($prune.ExitCode -ne 0) {
        $errors.Add('Git worktree prune returned a non-zero exit code: ' + ($prune.Lines -join ' ')) | Out-Null
        $exitCode = 1
    }
}
catch {
    $errors.Add($_.Exception.Message) | Out-Null
    $exitCode = 1
    Write-Host ("ERROR: " + $_.Exception.Message) -ForegroundColor Red
}
finally {
    $completedAt = [DateTime]::UtcNow
    $report = [ordered]@{
        SchemaVersion = 1
        Mode = $Mode
        RepositoryRoot = $root
        MainlineRef = 'refs/remotes/origin/main'
        RefreshMain = [bool]$RefreshMain
        MinIdleDays = $MinIdleDays
        MaxRemovals = $MaxRemovals
        StartedAtUtc = $startedAt.ToString('o')
        CompletedAtUtc = $completedAt.ToString('o')
        Eligible = @($eligible)
        Removed = @($removed)
        Skipped = @($skipped)
        Failed = @($failed)
        FetchOutput = @($fetchLines)
        PruneOutput = @($pruneLines)
        Errors = @($errors)
    }

    if (Test-Path -LiteralPath $logDirectory -PathType Container) {
        $stamp = $completedAt.ToString('yyyyMMdd-HHmmss')
        $reportPath = Join-Path $logDirectory "worktree-cleanup-$stamp.json"
        try {
            $report | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath $reportPath -Encoding UTF8
        }
        catch {
            Write-Host ("Could not write cleanup report: " + $_.Exception.Message) -ForegroundColor Red
            $exitCode = 1
        }
    }

    if ($null -ne $lockStream) {
        $lockStream.Dispose()
    }
}

Write-Host ""
Write-Host "Worktree cleanup mode: $Mode"
Write-Host "Eligible: $(@($eligible).Count) | Removed: $(@($removed).Count) | Skipped: $(@($skipped).Count) | Failed: $(@($failed).Count)"
if ($null -ne $reportPath) { Write-Host "Report: $reportPath" }
if ($Mode -eq 'Audit') {
    Write-Host 'Audit only. No worktrees were removed.'
}
if ($exitCode -ne 0) { exit $exitCode }
