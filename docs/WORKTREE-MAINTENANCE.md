# Local Git Worktree Maintenance

## Current audit snapshot — 1 December 2026 America/Chicago

The current local audit was run after fetching `origin/main` at `5ee7993ed45f5c8f2b9ed692a84d5b959204d3a9` (PR #364). It enumerated **187 registered worktrees**: **184** under the repository's managed `.worktrees/` directory and three externally located worktrees. None met the 45-day inactivity threshold for whole-worktree retirement; the oldest observed HEAD reflog activity was approximately 24.2 days. Git's `worktree prune --dry-run --verbose` reported no stale metadata.

The cache inventory found **56 recognized generated-cache directories across 53 managed worktrees**. Two clean, mainline-merged and inactive `node_modules` caches were removed in the one-time cleanup; a third targeted cache was already absent at final verification. All three audited paths are now absent. No whole worktree or branch was removed. Dirty/untracked worktrees, unmerged HEADs, recent activity, nested worktrees, submodules, externally located worktrees and ambiguous cache entries were preserved. The existing `.gitignore` already excludes `node_modules/`, coverage, Playwright reports, test results, temporary files, generated evidence and `var/`; the current update adds conventional generated build/compiler caches.

The weekly scheduled task described below is **not installed by this change**. After reviewing the scripts, the local Windows checkout owner may install it explicitly from PowerShell. The task runs with the current user's limited privileges and never uses forced worktree removal or deletes branch refs.


## Purpose

Keep the local VirgoScorpio-Hub checkout collection from accumulating obsolete review, repair, and post-merge worktrees. This is a **local Windows workflow**: GitHub-hosted Actions cannot see worktrees on the developer's PC.

The automation manages registered linked worktrees only. It does not delete branches, prune remote branches, modify the primary checkout, run git clean, or use git worktree remove --force.

## Current cleanup outcome

The first historical cleanup batch removed nine candidates. Four worktrees resisted normal Git removal because they contain the EnginEx Git submodule:

- docs-f1-30-mainline-readiness-2026-11-14
- docs-f1-39-mainline-evidence-2026-11-16
- docs-f1-40-postmerge-mainline-evidence-2026-11-16
- f1-77-postmerge-evidence-2026-11-27

These are intentionally not force-removed by the automated workflow. Retire submodule-bearing worktrees through an explicit, separately reviewed submodule-aware procedure. The worktree docs-f1-40-mainline-evidence-2026-11-16 also had an untracked .tmp-mainline-693 directory and remains protected.

## Safety policy

The cleanup script defaults to **Audit**. Apply mode is deliberately conservative and processes only registered worktrees beneath .worktrees/ that meet every condition:

1. The worktree is unlocked, exists, and is not a reparse point or symbolic link.
2. It has an attached branch other than main/master, is not the primary checkout, and has no registered or physical nested worktrees. Detached/unattached worktrees are skipped.
3. Its index contains no Git submodule entries (mode 160000).
4. Git status is clean. Only known rebuildable dependency, test and compiler outputs (node_modules, coverage, Playwright reports, test-results, blob-report, dist, build, .cache, .turbo, .vite, .parcel-cache, .next, .nuxt, .svelte-kit and *.tsbuildinfo) are permitted as ignored content. .env, var, artifacts, local databases, logs, uploads and other ignored data cause a skip.
5. Its per-worktree logs/HEAD reflog has had no activity for at least 45 days.
6. The exact worktree HEAD is an ancestor of refs/remotes/origin/main. A branch containing unique commits is retained. Squash-merged branches that are not ancestors are intentionally skipped for manual review.
7. Before removal, the script repeats the status check. In Apply mode it preflights only allowlisted ignored cache paths, refuses any cache tree containing a symbolic link/reparse point, nested Git metadata, credential file, or key/certificate file, removes those regenerable caches, and runs Git status again. Only then does it invoke ordinary git worktree remove with no force option. A failed preflight, changed status, or Git refusal preserves the worktree; only the already-validated generated caches may have been removed.
8. At most three worktrees are removed per scheduled run. Local branch refs are preserved.

Both modes verify that origin points to the Golden Obsidian LLC VirgoScorpio-Hub GitHub repository. In Apply mode the script fetches only origin/main (no remote pruning), then runs git worktree prune --expire=30.days.ago. In Audit mode it never removes worktrees; it fetches only when -RefreshMain is supplied and always uses git worktree prune --dry-run.

## Run an audit

From the repository root in PowerShell:

~~~powershell
.\scripts\maintenance\cleanup-worktrees.ps1 -Mode Audit
~~~

Refresh the mainline ref before auditing, without removing anything:

~~~powershell
.\scripts\maintenance\cleanup-worktrees.ps1 -Mode Audit -RefreshMain
~~~

Reports are written to the Git-ignored var\worktree-cleanup\ directory as timestamped JSON.

## Install the autonomous weekly workflow

Run once as the Windows user who owns the checkout:

~~~powershell
.\scripts\maintenance\install-worktree-cleanup-task.ps1
~~~

This registers a current-user, limited-privilege Task Scheduler task named \VirgoScorpioHub-WorktreeCleanup. It runs every Sunday at 3:30 AM, starts when available after a missed run, and requires that the user be logged on. Each run refreshes origin/main and applies the policy above.

The schedule can be disabled without modifying the repository:

~~~powershell
.\scripts\maintenance\install-worktree-cleanup-task.ps1 -Uninstall
~~~

To run the scheduled policy immediately:

~~~powershell
$Task = Get-ScheduledTask -TaskName 'VirgoScorpioHub-WorktreeCleanup' -TaskPath '\'
Start-ScheduledTask -InputObject $Task
~~~

Inspect task state and the latest report:

~~~powershell
Get-ScheduledTaskInfo -TaskName 'VirgoScorpioHub-WorktreeCleanup' -TaskPath '\'
Get-ChildItem .\var\worktree-cleanup\*.json | Sort-Object LastWriteTime -Descending | Select-Object -First 5
~~~

## Manual retirement of submodule-bearing worktrees

The four worktrees above are not candidates for unattended cleanup. Git reports that worktrees containing submodules cannot be removed using the normal worktree-remove path in this checkout. Do not solve this with --force, Remove-Item, rmdir, or git clean. First inspect the submodule state and any local changes; then plan explicit deinitialization/retirement while preserving the pinned vendor/enginex commit and any local modifications. Keep these directories until that separate procedure is reviewed.

## Operational invariants

- Never delete local or remote branches as part of worktree cleanup.
- Never automatically remove open/unmerged work: reachability from origin/main is mandatory.
- Never force-remove a worktree.
- Never automatically remove a worktree that has submodules, nested worktrees, ignored non-cache user data, symbolic links/reparse points in cache trees, or uncertain Git state.
- Never include worktrees outside the repository's .worktrees/ directory in unattended cleanup.
- Keep the primary checkout and any externally located linked worktrees under manual control.
- Review the JSON audit after the first scheduled run and periodically thereafter.
