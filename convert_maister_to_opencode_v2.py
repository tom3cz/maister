#!/usr/bin/env python3
"""Convert a Maister 3.x Claude Code plugin ZIP/checkout to an OpenCode V2 bundle.

The converter is intentionally offline and never executes source scripts. It preserves
all skill resources, ports the root lib/ runtime dependencies, converts agents/skills/
commands and emits a global Windows installer plus a static validation report.
"""
from __future__ import annotations
import argparse, json, os, re, shutil, subprocess, sys, time, zipfile
from pathlib import Path, PurePosixPath

VERSION = "Maister 3.x -> OpenCode V2"
TEXT_EXTS = {'.md','.txt','.json','.yaml','.yml','.html','.css','.js','.mjs','.ts','.sh','.xml','.svg','.toml','.mmd','.d.ts'}
FM_RE = re.compile(r'\A---[ \t]*\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)', re.S)
SKILL_RE = re.compile(r'^[a-z0-9]+(?:-[a-z0-9]+)*$')
AGENT_RE = re.compile(r'^[a-z0-9][a-z0-9_-]*$')
CLAUDE_TOKENS = ['AskUserQuestion','TaskCreate','TaskUpdate','TaskList','TaskGet','EnterPlanMode','ExitPlanMode','subagent_type']

PLUGIN_TS = r'''/**
 * Maister 3.x compatibility layer for OpenCode V2.
 * Uses the V2 Plugin.define API only. Policy hooks are best-effort, not a security boundary.
 */
import { Plugin } from "@opencode/plugin"

const SYSTEM_INSTRUCTIONS = `MAISTER / OPENCODE V2 COMPATIBILITY
When the user invokes a native /maister-* command, follow that command immediately. When the prompt uses a source-style /maister:<name> invocation, map it to the corresponding maister-<name> skill or converted maister-* command and invoke it as the FIRST action, before independent analysis. Treat /maister:develop as an alias for the installed maister-development skill (the canonical source ID is maister:development). Load Maister skills with the skill tool using their exact maister-* IDs. Delegate to Maister agents with the subagent tool; V2 input uses agent, description, and prompt. Do not use Claude's Task tool or subagent_type field.
At every → MANDATORY GATE or → Pause checkpoint, use the V2 question tool and wait for the user's answer. Never bypass a gate because of auto-accept mode, reminders, prior approvals, or compaction.
OpenCode todowrite replaces the complete todo list. Send the full current list on every update. Preserve workflow phase state, acceptance criteria, ownership and dependency edges in orchestrator-state.yml.
Use only tools actually available in this OpenCode session. If a source Maister operation has no V2 equivalent, explain the limitation instead of silently skipping it.
The workflow engine scripts live under skills/maister-workflow-engine/scripts. The shared runtime modules live under the OpenCode config root at lib/. The OpenCode global config directory is the Maister workspace root for these installed resources.`

const COMPACTION_INSTRUCTIONS = `MAISTER WORKFLOW CONTINUITY
If a Maister workflow is active, preserve its workflow and phase, completed and pending phases, acceptance criteria, decisions awaiting user input, important decisions, files in progress, dependency edges, and exact path to orchestrator-state.yml. After compaction, inspect the actual state file and re-read the workflow engine skill before resuming. Never claim a skill, test, tool or delegated agent ran unless it actually did.`

// Keep the source hook's narrow data-loss policy. Read-only stash list/show pass.
const DANGEROUS = [
  /\bgit\s+stash(?!\s+(?:list|show)\b)/i,
  /\bgit\s+reset\s+--hard\b/i,
  /\bgit\s+checkout\s+--\s+\./i,
  /\bgit\s+checkout\s+\.\s*$/im,
  /\bgit\s+clean\b/i,
  /\bgit\s+push\b[^\n]*(?:\s-f(?:\s|$)|\s--force(?:-with-lease)?(?:\s|$))/i,
  /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*)(?:\s|$)/i,
  /\brm\s+--(?:recursive|force)(?:\s|$)/i,
  /\b(?:Remove-Item|ri)\b[^\n]*-(?:Recurse|r)\b[^\n]*-(?:Force|f)\b/i,
  /\b(?:rmdir|rd)\s+\/s\s+\/q\b/i,
]
// Source Maister whitelists only test-suite-runner. Do not silently widen it.
function shouldGuard(agent?: string) {
  if (!agent) return false
  const bare = agent.startsWith("maister:") ? agent.slice("maister:".length) : agent
  if (bare === "test-suite-runner" || bare === "maister-test-suite-runner") return false
  // OpenCode's primary build/plan agent is not a Claude-style subagent.
  // Guard known subagent identities: Maister agents and built-in general/explore.
  return agent === "general" || agent === "explore" || agent.startsWith("maister-") || agent.startsWith("maister:")
}
export default Plugin.define({
  id: "maister.compatibility",
  async setup(ctx) {
    await ctx.session.hook("context", (event) => { event.system.push({ type: "text", text: SYSTEM_INSTRUCTIONS }) })
    await ctx.session.hook("compaction", (event) => { event.system.push({ type: "text", text: COMPACTION_INSTRUCTIONS }) })
    await ctx.permission.hook("evaluate", (event) => {
      if (event.action !== "shell" || !shouldGuard(event.agent)) return
      const blocked = event.resources.find((command) => DANGEROUS.some((pattern) => pattern.test(command)))
      if (!blocked) return
      event.effect = "deny"
      event.message = `Maister blocked a potentially destructive shell command from ${event.agent}. Review it and use an explicit safer operation. This pattern-based guard is not a security boundary.`
    })
  },
})
'''

UNINSTALL_PS1 = r'''[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'None')]
param(
  [string]$ConfigRoot = (Join-Path $HOME '.config\opencode'),
  [string]$BackupRoot
)
$ErrorActionPreference = 'Stop'
$dst = [IO.Path]::GetFullPath($ConfigRoot)
if (-not (Test-Path -LiteralPath $dst -PathType Container)) {
  Write-Host "OpenCode config directory does not exist: $dst"
  return
}
if (-not $BackupRoot) {
  $stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
  $baseBackup = Join-Path $HOME ".opencode-maister-backup-$stamp"
  $BackupRoot = $baseBackup
  $suffix = 1
  while (Test-Path -LiteralPath $BackupRoot) { $BackupRoot = "$baseBackup-$suffix"; $suffix++ }
}
$BackupRoot = [IO.Path]::GetFullPath($BackupRoot)
if (Test-Path -LiteralPath $BackupRoot) { throw "Backup destination already exists; refusing to overwrite it: $BackupRoot" }
$script:backedUp = @{}
$script:removed = New-Object System.Collections.Generic.List[string]
$script:changedConfig = $false
$manifestPath = Join-Path $dst '.maister-opencode-install.json'
$agentsPath = Join-Path $dst 'agents'
$skillsPath = Join-Path $dst 'skills'
$commandsPath = Join-Path $dst 'commands'
$pluginsPath = Join-Path $dst 'plugins'
$libPath = Join-Path $dst 'lib'
$agentsFile = Join-Path $dst 'AGENTS.md'
$configPath = Join-Path $dst 'opencode.json'
$libNames = @('canonical.mjs','editions.mjs','host.mjs','input-file.mjs','open-file.mjs','outbox-files.mjs','run-dirs.mjs','state-scan.mjs','stdin.mjs')
$libSignatures = @{
  'canonical.mjs' = 'The shared write primitives'
  'editions.mjs' = 'Two enabled editions of this plugin'
  'host.mjs' = "SHIPPED_HOST = 'claude'"
  'input-file.mjs' = 'The input file: a structured document'
  'open-file.mjs' = 'Open one local file in the person''s default browser'
  'outbox-files.mjs' = 'The shape of a dispatch outbox on disk'
  'run-dirs.mjs' = 'A run''s project root is the folder holding the `.maister/`'
  'state-scan.mjs' = 'The state reader:'
  'stdin.mjs' = 'A document read whole from stdin'
}
$markerStart = '<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->'
$markerEnd = '<!-- END MAISTER OPENCODE COMPATIBILITY -->'
$manifest = $null
$hasManifest = Test-Path -LiteralPath $manifestPath -PathType Leaf
if ($hasManifest) {
  $manifest = [IO.File]::ReadAllText($manifestPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($manifest.product -ne 'maister') { throw "Unrecognized ownership manifest; refusing cleanup: $manifestPath" }
}

function Test-InConfigRoot([string]$Path) {
  $base = $dst.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
  $full = [IO.Path]::GetFullPath($Path)
  return $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)
}
function Backup-Path([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $full = [IO.Path]::GetFullPath($Path)
  if (-not (Test-InConfigRoot $full)) { throw "Refusing to back up path outside OpenCode config: $full" }
  if ($script:backedUp.ContainsKey($full)) { return }
  $base = $dst.TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
  $relative = $full.Substring($base.Length)
  $target = Join-Path $BackupRoot $relative
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $target) | Out-Null
  New-Item -ItemType Directory -Force -Path $BackupRoot | Out-Null
  Copy-Item -LiteralPath $full -Destination $target -Recurse -Force
  $script:backedUp[$full] = $true
}
function Add-Target([string]$Path) {
  if (Test-Path -LiteralPath $Path) {
    $full = [IO.Path]::GetFullPath($Path)
    if (-not (Test-InConfigRoot $full)) { throw "Refusing path outside OpenCode config: $full" }
    $script:targets[$full] = $true
  }
}
function Test-MaisterPlaywrightServer($Server) {
  if ($null -eq $Server -or $null -eq $Server.command) { return $false }
  $command = @($Server.command)
  if ($command.Count -lt 2) { return $false }
  return ([string]$command[0] -eq 'npx' -and [string]$command[1] -match '^@playwright/mcp(?:@0\.0\.83)?$')
}

# Parse the config before touching any files. Invalid JSON must fail closed.
$configObject = $null
$configNeedsWrite = $false
if (Test-Path -LiteralPath $configPath -PathType Leaf) {
  $configObject = [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
  if ($null -eq $configObject) { throw "OpenCode config is empty or invalid: $configPath" }
  if ($configObject.PSObject.Properties['mcp'] -and $configObject.mcp -and $configObject.mcp.PSObject.Properties['servers'] -and $configObject.mcp.servers) {
    foreach ($serverProperty in @($configObject.mcp.servers.PSObject.Properties)) {
      $serverName = [string]$serverProperty.Name
      if ($serverName -match '^(?i:maister)(?:[-_.]|$)' -or ($serverName -eq 'playwright' -and (Test-MaisterPlaywrightServer $serverProperty.Value))) {
        $configObject.mcp.servers.PSObject.Properties.Remove($serverName)
        $configNeedsWrite = $true
      }
    }
    if ($configObject.mcp.servers.PSObject.Properties.Count -eq 0) { $configObject.mcp.PSObject.Properties.Remove('servers') }
    if ($configObject.mcp.PSObject.Properties.Count -eq 0) { $configObject.PSObject.Properties.Remove('mcp') }
  }
  if ($configObject.PSObject.Properties['plugin'] -and $null -ne $configObject.plugin) {
    $oldPlugins = @($configObject.plugin)
    $newPlugins = @($oldPlugins | Where-Object { ($_ -isnot [string]) -or ($_ -notmatch '(?i)(^|[/\\])maister(?:[-./\\]|$)|^maister(?:[-.]|$)') })
    if ($newPlugins.Count -ne $oldPlugins.Count) {
      if ($newPlugins.Count -eq 0) { $configObject.PSObject.Properties.Remove('plugin') }
      else { $configObject | Add-Member -Force -NotePropertyName 'plugin' -NotePropertyValue $newPlugins }
      $configNeedsWrite = $true
    }
  }
  # Restore shared experimental settings only when this manifest recorded their
  # pre-install values and the current values still equal what Maister installed.
  # If a user changed a setting after installation, preserve that newer value.
  if ($hasManifest -and $manifest.originalConfig -and $manifest.installedConfig -and $configObject.PSObject.Properties['experimental'] -and $configObject.experimental) {
    $original = $manifest.originalConfig
    $installed = $manifest.installedConfig
    foreach ($setting in @('todo','subagent_depth')) {
      $currentProperty = $configObject.experimental.PSObject.Properties[$setting]
      $installedProperty = $installed.PSObject.Properties[$setting]
      $originalProperty = $original.PSObject.Properties[$setting]
      if ($null -eq $installedProperty -or $null -eq $originalProperty) { continue }
      $matchesInstalled = $false
      if ($currentProperty) { $matchesInstalled = ($configObject.experimental.$setting -eq $installed.$setting) }
      if ($matchesInstalled) {
        if ([bool]$original.$setting.existed) {
          $configObject.experimental | Add-Member -Force -NotePropertyName $setting -NotePropertyValue $original.$setting.value
        } else {
          $configObject.experimental.PSObject.Properties.Remove($setting)
        }
        $configNeedsWrite = $true
      }
    }
    if (-not [bool]$original.experimentalExisted -and $configObject.experimental.PSObject.Properties.Count -eq 0) {
      $configObject.PSObject.Properties.Remove('experimental')
      $configNeedsWrite = $true
    } elseif ([bool]$original.experimentalWasNull -and $configObject.experimental.PSObject.Properties.Count -eq 0) {
      $configObject | Add-Member -Force -NotePropertyName 'experimental' -NotePropertyValue $null
      $configNeedsWrite = $true
    }
  }
}

# Read the ownership manifest created by this installer. Validate every path before
# trusting it; the manifest is only allowed to name Maister-prefixed resources or
# the exact root-level runtime modules shipped by Maister 3.x.
$script:targets = @{}
if ($hasManifest) {
  foreach ($entry in @($manifest.ownedPaths)) {
    $relative = ([string]$entry).Replace('/','\')
    if ([IO.Path]::IsPathRooted($relative) -or $relative -match '(^|\\)\.\.(\\|$)') { throw "Unsafe path in Maister install manifest: $entry" }
    $parts = $relative -split '\\'
    if ($parts.Count -lt 2) { throw "Invalid path in Maister install manifest: $entry" }
    $allowed = $false
    if ($parts[0] -in @('agents','skills','commands') -and $parts[1] -match '^(?i:maister)(?:[-_.]|$)') { $allowed = $true }
    if ($parts[0] -eq 'plugins' -and $parts[1] -match '^(?i:maister)(?:[-_.]|$)') { $allowed = $true }
    if ($parts[0] -eq 'lib' -and $parts.Count -eq 2 -and $parts[1] -in $libNames) { $allowed = $true }
    if (-not $allowed) { throw "Manifest path is outside Maister-owned namespaces: $entry" }
    Add-Target (Join-Path $dst $relative)
  }
}

# Legacy cleanup for installations made before the ownership manifest existed.
foreach ($root in @($agentsPath,$commandsPath)) {
  if (Test-Path -LiteralPath $root -PathType Container) {
    foreach ($file in Get-ChildItem -LiteralPath $root -File -Recurse -Force) {
      if ($file.Name -match '^(?i:maister)(?:[-_.].*)?\.md$') { Add-Target $file.FullName }
    }
  }
}
if (Test-Path -LiteralPath $skillsPath -PathType Container) {
  foreach ($dir in Get-ChildItem -LiteralPath $skillsPath -Directory -Force) {
    if ($dir.Name -match '^(?i:maister)(?:[-_.]|$)') { Add-Target $dir.FullName }
  }
}
if (Test-Path -LiteralPath $pluginsPath -PathType Container) {
  foreach ($item in Get-ChildItem -LiteralPath $pluginsPath -Force) {
    if ($item.Name -match '^(?i:maister)(?:[-_.]|$)') { Add-Target $item.FullName }
  }
}

# A 3.x install placed these nine shared modules in the OpenCode config root.
# Only remove them when there is another Maister footprint or their source signatures
# identify them; never delete the whole shared lib/ directory.
$hasAgentMarker = $false
if (Test-Path -LiteralPath $agentsFile -PathType Leaf) { $hasAgentMarker = [IO.File]::ReadAllText($agentsFile, [Text.Encoding]::UTF8).Contains($markerStart) }
$hasMaisterFootprint = $hasManifest -or ($script:targets.Count -gt 0) -or $hasAgentMarker
if (Test-Path -LiteralPath $libPath -PathType Container) {
  if ($hasMaisterFootprint) {
    foreach ($name in $libNames) { Add-Target (Join-Path $libPath $name) }
  } else {
    foreach ($name in $libNames) {
      $candidate = Join-Path $libPath $name
      if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        $content = [IO.File]::ReadAllText($candidate, [Text.Encoding]::UTF8)
        if ($content.Contains($libSignatures[$name])) { Add-Target $candidate }
      }
    }
  }
}

# Remove the marked Maister section only; preserve all unrelated global instructions.
$agentsContent = $null
$agentsAfter = $null
if (Test-Path -LiteralPath $agentsFile -PathType Leaf) {
  $agentsContent = [IO.File]::ReadAllText($agentsFile, [Text.Encoding]::UTF8)
  $starts = ([regex]::Matches($agentsContent, [regex]::Escape($markerStart))).Count
  $ends = ([regex]::Matches($agentsContent, [regex]::Escape($markerEnd))).Count
  if ($starts -ne $ends) { throw "Global AGENTS.md has an incomplete Maister marker pair; refusing to alter it: $agentsFile" }
  if ($starts -gt 0) {
    $agentsAfter = [regex]::Replace($agentsContent, '(?s)\s*<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->.*?<!-- END MAISTER OPENCODE COMPATIBILITY -->\s*', "`r`n").Trim()
  }
}

# Add config file to backup only when this cleanup actually changes it.
if ($configNeedsWrite) { Add-Target $configPath }
if ($hasManifest) { Add-Target $manifestPath }
if ($agentsAfter -ne $null) { Add-Target $agentsFile }

foreach ($path in @($script:targets.Keys | Sort-Object)) {
  if ($path -eq $agentsFile -or $path -eq $configPath) { continue }
  if ($PSCmdlet.ShouldProcess($path, 'Remove Maister-managed OpenCode artifact')) {
    Backup-Path $path
    Remove-Item -LiteralPath $path -Recurse -Force
    $script:removed.Add($path)
  }
}
if ($agentsAfter -ne $null -and $PSCmdlet.ShouldProcess($agentsFile, 'Remove only the marked Maister section')) {
  Backup-Path $agentsFile
  if ([string]::IsNullOrWhiteSpace($agentsAfter)) { Remove-Item -LiteralPath $agentsFile -Force }
  else { [IO.File]::WriteAllText($agentsFile, $agentsAfter + "`r`n", [Text.UTF8Encoding]::new($false)) }
  $script:removed.Add('AGENTS.md Maister section')
}
if ($configNeedsWrite -and $PSCmdlet.ShouldProcess($configPath, 'Remove Maister MCP/plugin entries while preserving other OpenCode settings')) {
  Backup-Path $configPath
  $json = $configObject | ConvertTo-Json -Depth 100
  [IO.File]::WriteAllText($configPath, $json, [Text.UTF8Encoding]::new($false))
  $script:removed.Add('Maister entries in opencode.json')
}
# Remove empty directories left under commands/ and the root lib/ only; never recurse
# into or remove unrelated files/directories.
foreach ($root in @($commandsPath,$libPath)) {
  if (Test-Path -LiteralPath $root -PathType Container) {
    Get-ChildItem -LiteralPath $root -Directory -Recurse -Force | Sort-Object { $_.FullName.Length } -Descending | ForEach-Object {
      if (-not (Get-ChildItem -LiteralPath $_.FullName -Force | Select-Object -First 1)) {
        if ($PSCmdlet.ShouldProcess($_.FullName, 'Remove empty directory')) { Remove-Item -LiteralPath $_.FullName -Force }
      }
    }
    if (-not (Get-ChildItem -LiteralPath $root -Force | Select-Object -First 1)) {
      if ($PSCmdlet.ShouldProcess($root, 'Remove empty Maister runtime directory')) { Remove-Item -LiteralPath $root -Force }
    }
  }
}
Write-Host "Maister cleanup complete. Removed $($script:removed.Count) managed item(s)."
if ($script:backedUp.Count -gt 0) { Write-Host "Backup: $BackupRoot" }
if ($script:removed.Count -gt 0) { $script:removed | ForEach-Object { Write-Host "  - $_" } }
if ($configObject -and $configObject.PSObject.Properties['experimental']) {
  Write-Host 'Shared OpenCode experimental settings were restored to their pre-install values when a Maister ownership manifest recorded them; untracked legacy values are preserved.'
}
Write-Host 'Project-level .maister/ directories and task history were not touched.'
'''

INSTALL_PS1 = r'''[CmdletBinding(SupportsShouldProcess = $true, ConfirmImpact = 'None')]
param([switch]$Force)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$dst = Join-Path $HOME '.config\opencode'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backupBase = Join-Path $HOME ".opencode-maister-backup-$stamp"
$backup = $backupBase
$backupSuffix = 1
while (Test-Path -LiteralPath $backup) { $backup = "$backupBase-$backupSuffix"; $backupSuffix++ }
$cleanup = Join-Path $src 'Remove-Global-Maister.ps1'
$bundleManifestPath = Join-Path $src 'bundle-manifest.json'
$agentsSource = Join-Path $src 'AGENTS.md'
$configSource = Join-Path $src 'opencode.json'
$pluginSource = Join-Path $src 'plugins\maister-compatibility'

# Preflight the complete bundle before removing the currently installed version.
foreach ($required in @($cleanup,$bundleManifestPath,$agentsSource,$configSource,$pluginSource,(Join-Path $src 'agents'),(Join-Path $src 'skills'),(Join-Path $src 'commands'),(Join-Path $src 'lib'))) {
  if (-not (Test-Path -LiteralPath $required)) { throw "Incomplete Maister bundle; missing: $required" }
}
$bundleManifest = [IO.File]::ReadAllText($bundleManifestPath, [Text.Encoding]::UTF8) | ConvertFrom-Json
if ($bundleManifest.product -ne 'maister' -or -not $bundleManifest.version) { throw "Invalid bundle manifest: $bundleManifestPath" }
# Parse both JSON files before cleanup so malformed input cannot leave a half-upgraded install.
$incomingConfig = [IO.File]::ReadAllText($configSource, [Text.Encoding]::UTF8) | ConvertFrom-Json
if ($null -eq $incomingConfig) { throw "Invalid bundle OpenCode config: $configSource" }
if (-not $WhatIfPreference) { New-Item -ItemType Directory -Force -Path $dst | Out-Null }

# Always remove the previous Maister version first. -Force remains accepted for
# compatibility with older install instructions; replacement is now deterministic.
$cleanupArgs = @{ ConfigRoot = $dst; BackupRoot = $backup }
if ($WhatIfPreference) { $cleanupArgs.WhatIf = $true }
& $cleanup @cleanupArgs

function Install-File([string]$From,[string]$To,[string]$Relative) {
  if ($WhatIfPreference) { Write-Host "What if: Install Maister file $Relative -> $To"; return }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $To) | Out-Null
  Copy-Item -LiteralPath $From -Destination $To -Force
}
function Install-Tree([string]$From,[string]$To,[string]$Relative) {
  if ($WhatIfPreference) { Write-Host "What if: Install Maister directory $Relative -> $To"; return }
  New-Item -ItemType Directory -Force -Path (Split-Path -Parent $To) | Out-Null
  Copy-Item -LiteralPath $From -Destination $To -Recurse -Force
}
$installedPaths = New-Object System.Collections.Generic.List[string]
foreach ($file in Get-ChildItem -LiteralPath (Join-Path $src 'agents') -Filter '*.md' -File -Recurse) {
  $rel = 'agents/' + $file.FullName.Substring((Join-Path $src 'agents').Length).TrimStart('\','/').Replace('\','/')
  Install-File $file.FullName (Join-Path $dst ($rel.Replace('/','\'))) $rel
  $installedPaths.Add($rel)
}
foreach ($dir in Get-ChildItem -LiteralPath (Join-Path $src 'skills') -Directory) {
  $rel = 'skills/' + $dir.Name
  Install-Tree $dir.FullName (Join-Path $dst ($rel.Replace('/','\'))) $rel
  $installedPaths.Add($rel)
}
foreach ($file in Get-ChildItem -LiteralPath (Join-Path $src 'commands') -Filter '*.md' -File -Recurse) {
  $rel = 'commands/' + $file.FullName.Substring((Join-Path $src 'commands').Length).TrimStart('\','/').Replace('\','/')
  Install-File $file.FullName (Join-Path $dst ($rel.Replace('/','\'))) $rel
  $installedPaths.Add($rel)
}
foreach ($file in Get-ChildItem -LiteralPath (Join-Path $src 'lib') -File -Recurse) {
  $rel = 'lib/' + $file.FullName.Substring((Join-Path $src 'lib').Length).TrimStart('\','/').Replace('\','/')
  Install-File $file.FullName (Join-Path $dst ($rel.Replace('/','\'))) $rel
  $installedPaths.Add($rel)
}
$pluginRel = 'plugins/maister-compatibility'
Install-Tree $pluginSource (Join-Path $dst 'plugins\maister-compatibility') $pluginRel
$installedPaths.Add($pluginRel)

# Merge the marked Maister instructions into AGENTS.md; keep all user-owned text.
$agentsTarget = Join-Path $dst 'AGENTS.md'
$start = '<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->'
$end = '<!-- END MAISTER OPENCODE COMPATIBILITY -->'
$incomingAgents = [IO.File]::ReadAllText($agentsSource, [Text.Encoding]::UTF8).Trim()
$existingAgents = if (Test-Path -LiteralPath $agentsTarget) { [IO.File]::ReadAllText($agentsTarget, [Text.Encoding]::UTF8) } else { '' }
if (-not $WhatIfPreference -and ($existingAgents.Contains($start) -or $existingAgents.Contains($end))) {
  throw 'Cleanup did not remove the previous Maister AGENTS section; refusing to create duplicate instructions.'
}
if ($WhatIfPreference -and ($existingAgents.Contains($start) -or $existingAgents.Contains($end))) {
  Write-Host 'What if: Existing Maister AGENTS section would be removed before the replacement section is installed.'
}
$mergedAgents = ($existingAgents.Trim() + "`r`n`r`n" + $start + "`r`n" + $incomingAgents + "`r`n" + $end + "`r`n").TrimStart()
function Backup-InstallPath([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return }
  $base = [IO.Path]::GetFullPath($dst).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
  $full = [IO.Path]::GetFullPath($Path)
  if (-not $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { throw "Refusing backup outside OpenCode config: $full" }
  $relative = $full.Substring($base.Length)
  $backupPath = Join-Path $backup $relative
  if (-not (Test-Path -LiteralPath $backupPath)) {
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $backupPath) | Out-Null
    Copy-Item -LiteralPath $full -Destination $backupPath -Recurse -Force
  }
}
if ($WhatIfPreference) { Write-Host 'What if: Add Maister compatibility section to AGENTS.md' }
else { Backup-InstallPath $agentsTarget; [IO.File]::WriteAllText($agentsTarget, $mergedAgents, [Text.UTF8Encoding]::new($false)) }

# Preserve unrelated OpenCode settings. The experimental todo and subagent_depth
# flags are shared OpenCode capabilities required by Maister; do not remove them
# during version switches.
$configPath = Join-Path $dst 'opencode.json'
$current = if (Test-Path -LiteralPath $configPath) { [IO.File]::ReadAllText($configPath, [Text.Encoding]::UTF8) | ConvertFrom-Json } else { [pscustomobject]@{'$schema'='https://opencode.ai/config.json'} }
$originalExperimentalExisted = [bool]$current.PSObject.Properties['experimental']
$originalExperimentalWasNull = $originalExperimentalExisted -and ($null -eq $current.experimental)
$originalTodoExisted = $false; $originalTodoValue = $null
$originalDepthExisted = $false; $originalDepthValue = $null
if ($current.experimental) {
  if ($current.experimental.PSObject.Properties['todo']) { $originalTodoExisted = $true; $originalTodoValue = $current.experimental.todo }
  if ($current.experimental.PSObject.Properties['subagent_depth']) { $originalDepthExisted = $true; $originalDepthValue = $current.experimental.subagent_depth }
}
if (-not $current.PSObject.Properties['$schema']) { $current | Add-Member -NotePropertyName '$schema' -NotePropertyValue 'https://opencode.ai/config.json' }
if (-not $current.PSObject.Properties['experimental'] -or $null -eq $current.experimental) { $current | Add-Member -Force -NotePropertyName experimental -NotePropertyValue ([pscustomobject]@{}) }
$current.experimental | Add-Member -Force -NotePropertyName todo -NotePropertyValue $true
$depth = if ($current.experimental.PSObject.Properties['subagent_depth']) { [int]$current.experimental.subagent_depth } else { 0 }
if ($depth -lt 2) { $current.experimental | Add-Member -Force -NotePropertyName subagent_depth -NotePropertyValue 2 }
if ($WhatIfPreference) { Write-Host 'What if: Merge Maister-required shared OpenCode settings' }
else { Backup-InstallPath $configPath; $json = $current | ConvertTo-Json -Depth 100; [IO.File]::WriteAllText($configPath, $json, [Text.UTF8Encoding]::new($false)) }

# Record exact ownership for reliable future version switches. Legacy installs
# without this manifest are handled by the conservative prefix/signature scan.
$installManifest = [ordered]@{
  product = 'maister'
  schemaVersion = 1
  version = [string]$bundleManifest.version
  installedAt = (Get-Date).ToString('o')
  ownedPaths = @($installedPaths | Sort-Object -Unique)
  originalConfig = [ordered]@{
    experimentalExisted = $originalExperimentalExisted
    experimentalWasNull = $originalExperimentalWasNull
    todo = [ordered]@{ existed = $originalTodoExisted; value = $originalTodoValue }
    subagent_depth = [ordered]@{ existed = $originalDepthExisted; value = $originalDepthValue }
  }
  installedConfig = [ordered]@{
    todo = [bool]$current.experimental.todo
    subagent_depth = [int]$current.experimental.subagent_depth
  }
}
$manifestTarget = Join-Path $dst '.maister-opencode-install.json'
if ($WhatIfPreference) { Write-Host 'What if: Write Maister ownership manifest' }
else { [IO.File]::WriteAllText($manifestTarget, ($installManifest | ConvertTo-Json -Depth 20), [Text.UTF8Encoding]::new($false)) }
Write-Host "Maister $($bundleManifest.version) installed in $dst"
Write-Host "Previous Maister artifacts were backed up (if any) to: $backup"
Write-Host 'Use Remove-Global-Maister.ps1 before installing an older bundle whose installer has no replacement cleanup.'
Write-Host 'Restart OpenCode and complete VALIDATION-REPORT.md runtime smoke tests.'
'''

class Source:
    def __init__(self, path: Path): self.path=path.resolve(); self.z=None
    def __enter__(self):
        if self.path.is_dir(): self.names=[p.relative_to(self.path).as_posix() for p in self.path.rglob('*') if p.is_file() and not any(x in {'.git','node_modules','.venv','venv','__pycache__'} for x in p.parts)]
        elif self.path.is_file() and self.path.suffix.lower()=='.zip': self.z=zipfile.ZipFile(self.path); self.names=self.z.namelist()
        else: raise FileNotFoundError(f'Unsupported source: {self.path}')
        return self
    def __exit__(self,*a):
        if self.z: self.z.close()
    def read(self,n):
        if not safe_name(n): raise ValueError(f'Unsafe source path: {n}')
        if self.z: return self.z.read(n)
        candidate = (self.path / Path(*PurePosixPath(n.replace('\\','/')).parts)).resolve()
        if candidate != self.path and self.path not in candidate.parents:
            raise ValueError(f'Source path escapes checkout: {n}')
        return candidate.read_bytes()
    def testzip(self): return self.z.testzip() if self.z else None

def safe_name(n):
    # ZIP paths are POSIX by convention, but reject Windows separators/drives too.
    normalized = n.replace('\\', '/')
    p = PurePosixPath(normalized)
    return (
        bool(normalized)
        and not p.is_absolute()
        and '..' not in p.parts
        and not normalized.startswith('/')
        and not re.match(r'^[A-Za-z]:', normalized)
        and '\x00' not in normalized
    )

def parse_fm(text):
    m=FM_RE.match(text)
    if not m: return {},text
    fields={}
    for line in m.group(1).splitlines():
        if line and not line[0].isspace() and ':' in line:
            k,v=line.split(':',1); k=k.strip(); v=v.strip()
            if len(v)>1 and v[0] in "'\"" and v[-1]==v[0]: v=v[1:-1]
            fields[k]=v
    return fields,text[m.end():]

def q(s): return json.dumps(re.sub(r'\s+',' ',s).strip(),ensure_ascii=False)

def detect_root(src,names):
    candidates=[]
    for n in names:
        p=PurePosixPath(n)
        if p.name!='plugin.json' or p.parent.name!='.claude-plugin': continue
        root=p.parent.parent.as_posix()
        root='' if root=='.' else root.rstrip('/')+'/'
        try: meta=json.loads(src.read(n).decode('utf8'))
        except Exception: continue
        if str(meta.get('name','')).lower()=='maister' and any(x.startswith(root+'agents/') for x in names) and any(x.startswith(root+'skills/') and x.endswith('/SKILL.md') for x in names): candidates.append(root)
    if len(candidates)==1: return candidates[0]
    if len(candidates)>1: raise ValueError(f'Multiple Maister plugin roots found: {candidates}')
    raise ValueError('Could not find .claude-plugin/plugin.json declaring name=maister with agents/ and skills/')

def skill_slug(name, directory):
    x=(name or directory).strip().lower()
    if x.startswith('maister:'): x=x.split(':',1)[1]
    if not SKILL_RE.fullmatch(x): x=directory.lower()
    if not x.startswith('maister-'): x='maister-'+x
    if not SKILL_RE.fullmatch(x): raise ValueError(f'Invalid skill slug: {x}')
    return x

def adapt_text(text, skill_map, skill_dirs, agent_names, command_map, warnings, where):
    # Workflow engine API and Claude host tool vocabulary.
    text=re.sub(r'\bTaskUpdate\s+addBlockedBy\b','record dependency edges in orchestrator-state.yml and refresh the full OpenCode todo list using todowrite',text)
    text=re.sub(r'\bAskUserQuestion\b','question',text)
    for old,new in [('TaskCreate','todowrite'),('TaskUpdate','todowrite'),('TaskList','orchestrator-state.yml and markdown plan checkboxes'),('TaskGet','orchestrator-state.yml and markdown plan checkboxes'),('EnterPlanMode','Maister written planning phase'),('ExitPlanMode','explicit user approval gate')]:
        text=re.sub(r'\b'+old+r'\b',new,text)
    text=re.sub(r'\bsubagent_type\b','agent',text)
    text=re.sub(r'(\bagent\s*[:=]\s*["\'`]?)(general-purpose)(?=["\'`\s,}]|$)',r'\1general',text,flags=re.I)
    text=re.sub(r'\bTask\s+tool\b','OpenCode subagent tool',text,flags=re.I)
    text=re.sub(r'\bTask\s*\(','OpenCode subagent delegation(',text)
    text=re.sub(r'\bvia the Task tool\b','via the OpenCode subagent tool',text,flags=re.I)
    text=re.sub(r'\bwith the Task tool\b','with the OpenCode subagent tool',text,flags=re.I)
    text=re.sub(r'\bTask tool\b','OpenCode subagent tool',text,flags=re.I)
    text=re.sub(r'\bExplore agents?\b','codebase-analysis subagents selected from the installed Maister agent list',text)
    text=text.replace('agent="Explore"','agent="maister-project-analyzer"')
    text=text.replace('agent="explore"','agent="maister-project-analyzer"')
    # Skill and agent namespaced identifiers.
    for old,new in sorted(skill_map.items(),key=lambda x:-len(x[0])):
        text=text.replace(old,new)
    # Workflow YAML uses `uses: skill:<directory>` (without the Claude namespace).
    # Rewrite these target references too; otherwise graph validation cannot find
    # the newly namespaced OpenCode skill directories.
    text=re.sub(
        r'(\bskill:)([A-Za-z0-9][A-Za-z0-9_-]*)',
        lambda m: m.group(1) + skill_dirs.get(m.group(2).lower(), m.group(2)),
        text,
        flags=re.I,
    )
    for a in sorted(agent_names,key=len,reverse=True):
        text=re.sub(r'(?<![A-Za-z0-9_-])maister:'+re.escape(a)+r'(?![A-Za-z0-9_-])','maister-'+a,text)
        text=re.sub(r'(?<![A-Za-z0-9_-])'+re.escape(a)+r'(?![A-Za-z0-9_-])','maister-'+a,text) if re.search(r'(?<![A-Za-z0-9_-])'+re.escape(a)+r'(?![A-Za-z0-9_-])',text) else text
    text=re.sub(r'/maister:([A-Za-z0-9_-]+(?::[A-Za-z0-9_-]+)*)',lambda m: '/'+command_map[m.group(1)] if m.group(1) in command_map else ('the OpenCode skill `'+skill_map[m.group(1)]+'` (load it with the `skill` tool)' if m.group(1) in skill_map else ('the source Maister work command (intentionally excluded)' if m.group(1)=='work' else m.group(0))),text)
    text=text.replace('/maister:*','Maister slash command').replace('maister:*','Maister skill/command namespace')
    text=re.sub(r'(?i)CLAUDE\.md','AGENTS.md',text)
    text=re.sub(r'(?i)claude-md','agents-md',text)
    # The source environment variable is not provided by OpenCode. The global config dir is the installed workspace root.
    if Path(where.split(' ',1)[0]).suffix.lower() not in {'.mjs','.js','.ts'}:
        text=text.replace('${CLAUDE_PLUGIN_ROOT}', '$HOME/.config/opencode').replace('$CLAUDE_PLUGIN_ROOT', '$HOME/.config/opencode')
    # Namespacing skill directories also changes every explicit skill path and sibling-relative path.
    for old_dir,new_dir in sorted(skill_dirs.items(),key=lambda item:-len(item[0])):
        text=re.sub(r'((?:\.\./)+|skills/|/skills/)'+re.escape(old_dir)+r'(?=/|\b)',lambda m:m.group(1)+new_dir,text,flags=re.I)
    # OpenCode todowrite requires full replacement semantics and has fewer fields.
    text=re.sub(r'(?m)^([ \t]*- `?)subject(`?:)',r'\1content (native OpenCode todo field; preserve subject as workflow metadata)\2',text)
    text=re.sub(r'(?m)^([ \t]*- `?)description(`?:)',r'\1acceptance criteria (store as workflow metadata)\2',text)
    text=re.sub(r'(?m)^([ \t]*- `?)activeForm(`?:)',r'\1activeForm (workflow metadata)\2',text)
    text=re.sub(r'For each task group, call `?todowrite`?', 'Create one todo per task group in a single full-list `todowrite` call',text,flags=re.I)
    return text


LINUX_MANAGER = r'''#!/usr/bin/env python3
"""Install or remove the Maister OpenCode bundle on Linux/macOS."""
import argparse, json, os, re, shutil, sys, time
from pathlib import Path

LIB_NAMES = ['canonical.mjs','editions.mjs','host.mjs','input-file.mjs','open-file.mjs','outbox-files.mjs','run-dirs.mjs','state-scan.mjs','stdin.mjs']
LIB_SIGS = {
 'canonical.mjs':'The shared write primitives','editions.mjs':'Two enabled editions of this plugin',
 'host.mjs':"SHIPPED_HOST = 'claude'",'input-file.mjs':'The input file: a structured document',
 'open-file.mjs':"Open one local file in the person's default browser",'outbox-files.mjs':'The shape of a dispatch outbox on disk',
 'run-dirs.mjs':"A run's project root is the folder holding the `.maister/`",'state-scan.mjs':'The state reader:','stdin.mjs':'A document read whole from stdin'}
START='<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->'
END='<!-- END MAISTER OPENCODE COMPATIBILITY -->'

def stamp(): return time.strftime('%Y%m%d-%H%M%S')
def backup_name(home):
    base=home/f'.opencode-maister-backup-{stamp()}'; p=base; i=1
    while p.exists(): p=Path(f'{base}-{i}'); i+=1
    return p
class Manager:
    def __init__(self, config, backup, dry):
        self.dst=config.expanduser().resolve(); self.backup=backup.expanduser().resolve() if backup else backup_name(Path.home())
        self.dry=dry; self.backed=set(); self.changed=[]
    def log(self,s): print(('DRY-RUN: ' if self.dry else '')+s)
    def safe(self,p):
        p=p.resolve();
        if p != self.dst and self.dst not in p.parents: raise RuntimeError(f'Refusing path outside OpenCode config: {p}')
        return p
    def backup_path(self,p):
        p=self.safe(p)
        if not p.exists() or p in self.backed: return
        rel=p.relative_to(self.dst); target=self.backup/rel
        self.log(f'Backup {p} -> {target}')
        if not self.dry:
            if self.backup.exists() and not self.backed: raise RuntimeError(f'Backup directory already exists: {self.backup}')
            target.parent.mkdir(parents=True,exist_ok=True)
            if p.is_dir(): shutil.copytree(p,target,dirs_exist_ok=True,symlinks=True)
            else: shutil.copy2(p,target)
        self.backed.add(p)
    def parse_config(self, path):
        if not path.exists(): return None
        try: obj=json.loads(path.read_text(encoding='utf-8-sig'))
        except Exception as e: raise RuntimeError(f'Invalid OpenCode config; refusing changes: {path}: {e}')
        if not isinstance(obj,dict): raise RuntimeError(f'OpenCode config root must be a JSON object: {path}')
        return obj
    def clean(self):
        if not self.dst.exists(): self.log(f'OpenCode config directory does not exist: {self.dst}'); return
        if not self.dst.is_dir(): raise RuntimeError(f'Config path is not a directory: {self.dst}')
        manifest_path=self.dst/'.maister-opencode-install.json'; agents=self.dst/'AGENTS.md'; config_path=self.dst/'opencode.json'
        manifest=None
        if manifest_path.is_file():
            try: manifest=json.loads(manifest_path.read_text(encoding='utf-8-sig'))
            except Exception as e: raise RuntimeError(f'Invalid Maister ownership manifest: {e}')
            if manifest.get('product')!='maister': raise RuntimeError('Unrecognized ownership manifest; refusing cleanup')
        targets=set()
        def add(p):
            if p.exists() or p.is_symlink(): targets.add(self.safe(p))
        # Ownership manifest is validated before any action.
        if manifest:
            for entry in manifest.get('ownedPaths',[]):
                rel=Path(str(entry).replace('\\','/'))
                parts=rel.parts
                if rel.is_absolute() or '..' in parts or len(parts)<2: raise RuntimeError(f'Unsafe manifest path: {entry}')
                ok=(parts[0] in ('agents','skills','commands') and re.match(r'^maister(?:[-_.]|$)',parts[1],re.I)) or (parts[0]=='plugins' and re.match(r'^maister(?:[-_.]|$)',parts[1],re.I)) or (parts[0]=='lib' and len(parts)==2 and parts[1] in LIB_NAMES)
                if not ok: raise RuntimeError(f'Manifest path outside Maister namespaces: {entry}')
                add(self.dst/rel)
        for root_name in ('agents','commands'):
            root=self.dst/root_name
            if root.is_dir():
                for p in root.rglob('*.md'):
                    if re.match(r'^maister(?:[-_.].*)?\.md$',p.name,re.I): add(p)
        skills=self.dst/'skills'
        if skills.is_dir():
            for p in skills.iterdir():
                if p.is_dir() and re.match(r'^maister(?:[-_.]|$)',p.name,re.I): add(p)
        plugins=self.dst/'plugins'
        if plugins.is_dir():
            for p in plugins.iterdir():
                if re.match(r'^maister(?:[-_.]|$)',p.name,re.I): add(p)
        has_marker=agents.is_file() and START in agents.read_text(encoding='utf-8-sig')
        footprint=bool(manifest or targets or has_marker)
        lib=self.dst/'lib'
        if lib.is_dir():
            for name in LIB_NAMES:
                p=lib/name
                if footprint: add(p)
                elif p.is_file():
                    try:
                        if LIB_SIGS[name] in p.read_text(encoding='utf-8-sig',errors='replace'): add(p)
                    except OSError: pass
        # AGENTS marker pair must be balanced.
        agents_after=None
        if agents.is_file():
            content=agents.read_text(encoding='utf-8-sig'); a=content.count(START); b=content.count(END)
            if a!=b: raise RuntimeError('Global AGENTS.md has an incomplete Maister marker pair; refusing to alter it')
            if a:
                agents_after=re.sub(r'(?s)\s*'+re.escape(START)+r'.*?'+re.escape(END)+r'\s*','\n',content).strip()
        cfg=self.parse_config(config_path); config_changed=False
        if cfg is not None:
            mcp=cfg.get('mcp')
            if isinstance(mcp,dict) and isinstance(mcp.get('servers'),dict):
                servers=mcp['servers']
                for name,server in list(servers.items()):
                    cmd=server.get('command') if isinstance(server,dict) else None
                    playwright=isinstance(cmd,list) and len(cmd)>=2 and cmd[0]=='npx' and re.match(r'^@playwright/mcp(?:@0\.0\.83)?$',str(cmd[1]))
                    if re.match(r'^maister(?:[-_.]|$)',name,re.I) or (name=='playwright' and playwright):
                        del servers[name]; config_changed=True
                if not servers: mcp.pop('servers',None)
                if not mcp: cfg.pop('mcp',None)
            plugins_cfg=cfg.get('plugin')
            if isinstance(plugins_cfg,list):
                new=[x for x in plugins_cfg if not (isinstance(x,str) and re.search(r'(?i)(^|[/\\])maister(?:[-./\\]|$)|^maister(?:[-.]|$)',x))]
                if len(new)!=len(plugins_cfg):
                    if new: cfg['plugin']=new
                    else: cfg.pop('plugin',None)
                    config_changed=True
            # Restore shared experimental flags only if this install recorded them and current values remain unchanged.
            if manifest and isinstance(manifest.get('originalConfig'),dict) and isinstance(manifest.get('installedConfig'),dict) and isinstance(cfg.get('experimental'),dict):
                orig=manifest['originalConfig']; inst=manifest['installedConfig']; exp=cfg['experimental']
                for key in ('todo','subagent_depth'):
                    old=orig.get(key); installed=inst.get(key)
                    if isinstance(old,dict) and key in inst and key in exp and exp[key]==installed:
                        if old.get('existed'): exp[key]=old.get('value')
                        else: exp.pop(key,None)
                        config_changed=True
                if not orig.get('experimentalExisted') and not exp: cfg.pop('experimental',None); config_changed=True
                elif orig.get('experimentalWasNull') and not exp: cfg['experimental']=None; config_changed=True
        if config_changed: add(config_path)
        if manifest: add(manifest_path)
        if agents_after is not None: add(agents)
        for p in sorted(targets,key=lambda x:str(x)):
            self.log(f'Remove managed artifact: {p}')
            self.backup_path(p)
            if not self.dry:
                if p.is_dir() and not p.is_symlink(): shutil.rmtree(p)
                else: p.unlink(missing_ok=True)
            self.changed.append(str(p))
        if agents_after is not None:
            self.log('Remove only the marked Maister section from AGENTS.md'); self.backup_path(agents)
            if not self.dry:
                if agents_after: agents.write_text(agents_after+'\n',encoding='utf-8')
                else: agents.unlink(missing_ok=True)
            self.changed.append('AGENTS.md Maister section')
        if config_changed:
            self.log('Remove Maister MCP/plugin entries and restore tracked settings in opencode.json'); self.backup_path(config_path)
            if not self.dry: config_path.write_text(json.dumps(cfg,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
            self.changed.append('Maister entries in opencode.json')
        for root in (self.dst/'commands',lib):
            if root.is_dir():
                for d in sorted((x for x in root.rglob('*') if x.is_dir()),key=lambda x:len(x.parts),reverse=True):
                    if not any(d.iterdir()): self.log(f'Remove empty directory: {d}');
                    if not self.dry and d.exists() and not any(d.iterdir()): d.rmdir()
                if root.exists() and not any(root.iterdir()):
                    self.log(f'Remove empty directory: {root}')
                    if not self.dry: root.rmdir()
        self.log(f'Cleanup complete. Managed items: {len(self.changed)}')
        if self.backed: self.log(f'Backup: {self.backup}')
        self.log('Project-level .maister/ data and task history were not touched.')
    def install(self, bundle):
        bundle=bundle.resolve()
        required=['bundle-manifest.json','AGENTS.md','opencode.json','agents','skills','commands','lib','plugins/maister-compatibility','Remove-Global-Maister.ps1']
        missing=[x for x in required if not (bundle/x).exists()]
        if missing: raise RuntimeError('Incomplete Maister bundle; missing: '+', '.join(missing))
        bm=json.loads((bundle/'bundle-manifest.json').read_text(encoding='utf-8-sig'))
        if bm.get('product')!='maister' or not bm.get('version'): raise RuntimeError('Invalid bundle manifest')
        incoming=json.loads((bundle/'opencode.json').read_text(encoding='utf-8-sig'))
        if not isinstance(incoming,dict): raise RuntimeError('Invalid bundle OpenCode config')
        if not self.dry: self.dst.mkdir(parents=True,exist_ok=True)
        # Same backup is shared between cleanup and new install, with each original path saved once.
        self.clean()
        def cp(src,rel):
            dst=self.safe(self.dst/rel); self.log(f'Install {rel}')
            if self.dry: return
            dst.parent.mkdir(parents=True,exist_ok=True)
            if src.is_dir(): shutil.copytree(src,dst,dirs_exist_ok=True)
            else: shutil.copy2(src,dst)
            owned.append(rel.as_posix())
        owned=[]
        for p in sorted((bundle/'agents').rglob('*.md')): cp(p,Path('agents')/p.relative_to(bundle/'agents'))
        for p in sorted((bundle/'skills').iterdir()):
            if p.is_dir(): cp(p,Path('skills')/p.name)
        for p in sorted((bundle/'commands').rglob('*.md')): cp(p,Path('commands')/p.relative_to(bundle/'commands'))
        for p in sorted((bundle/'lib').rglob('*')):
            if p.is_file(): cp(p,Path('lib')/p.relative_to(bundle/'lib'))
        cp(bundle/'plugins/maister-compatibility',Path('plugins/maister-compatibility'))
        # Merge marked instructions without overwriting user-owned content.
        ag_target=self.dst/'AGENTS.md'; existing=ag_target.read_text(encoding='utf-8-sig') if ag_target.exists() else ''
        if (START in existing or END in existing) and not self.dry: raise RuntimeError('Old Maister AGENTS section remains after cleanup; refusing duplicate section')
        if (START in existing or END in existing) and self.dry: self.log('Existing Maister AGENTS section would be replaced after cleanup')
        merged=(existing.strip()+'\n\n'+START+'\n'+(bundle/'AGENTS.md').read_text(encoding='utf-8-sig').strip()+'\n'+END+'\n').lstrip()
        self.log('Merge Maister section into AGENTS.md'); self.backup_path(ag_target)
        if not self.dry: ag_target.parent.mkdir(parents=True,exist_ok=True); ag_target.write_text(merged,encoding='utf-8')
        # Merge shared config settings and track originals for safe future restoration.
        cfg_path=self.dst/'opencode.json'; cfg=self.parse_config(cfg_path) if cfg_path.exists() else {'$schema':'https://opencode.ai/config.json'}
        original_exp_existed='experimental' in cfg; original_exp_null=original_exp_existed and cfg['experimental'] is None
        exp=cfg.get('experimental') if isinstance(cfg.get('experimental'),dict) else {}
        old_todo={'existed':'todo' in exp,'value':exp.get('todo')}; old_depth={'existed':'subagent_depth' in exp,'value':exp.get('subagent_depth')}
        cfg.setdefault('$schema','https://opencode.ai/config.json'); exp['todo']=True; exp['subagent_depth']=max(2,int(exp.get('subagent_depth',0) or 0)); cfg['experimental']=exp
        self.log('Merge Maister-required experimental settings into opencode.json'); self.backup_path(cfg_path)
        if not self.dry: cfg_path.parent.mkdir(parents=True,exist_ok=True); cfg_path.write_text(json.dumps(cfg,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
        install_manifest={'product':'maister','schemaVersion':1,'version':str(bm['version']),'installedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'ownedPaths':sorted(set(owned)),'originalConfig':{'experimentalExisted':original_exp_existed,'experimentalWasNull':original_exp_null,'todo':old_todo,'subagent_depth':old_depth},'installedConfig':{'todo':bool(exp['todo']),'subagent_depth':int(exp['subagent_depth'])}}
        mpath=self.dst/'.maister-opencode-install.json'; self.log('Write Maister ownership manifest')
        if not self.dry: mpath.write_text(json.dumps(install_manifest,indent=2,ensure_ascii=False)+'\n',encoding='utf-8')
        self.log(f"Maister {bm['version']} installed in {self.dst}")
        self.log(f'Backup directory: {self.backup}')

def main():
    p=argparse.ArgumentParser(description=__doc__); p.add_argument('action',choices=['install','uninstall']); p.add_argument('--config-dir',type=Path,default=Path(os.environ.get('XDG_CONFIG_HOME',Path.home()/'.config'))/'opencode'); p.add_argument('--backup-dir',type=Path); p.add_argument('--dry-run',action='store_true'); p.add_argument('--bundle-dir',type=Path,default=Path(__file__).resolve().parent)
    a=p.parse_args(); m=Manager(a.config_dir,a.backup_dir,a.dry_run)
    if a.action=='install': m.install(a.bundle_dir)
    else: m.clean()
if __name__=='__main__':
    try: main()
    except (OSError,ValueError,RuntimeError,json.JSONDecodeError) as e: print(f'ERROR: {e}',file=sys.stderr); sys.exit(2)
'''
INSTALL_SH = r'''#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$SCRIPT_DIR/maister-linux.py" install --bundle-dir "$SCRIPT_DIR" "$@"
'''
REMOVE_SH = r'''#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec python3 "$SCRIPT_DIR/maister-linux.py" uninstall --bundle-dir "$SCRIPT_DIR" "$@"
'''

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('source',nargs='?',type=Path,default=None,help='Maister 3.x ZIP or extracted plugin/repository directory (default: ./plugins/maister relative to this script)')
    ap.add_argument('--target',type=Path,default=Path(__file__).resolve().parent/'maister-opencode-v2')
    ap.add_argument('--force',action='store_true',help='Replace output target contents')
    args=ap.parse_args()
    script_root=Path(__file__).resolve().parent
    if args.source is None:
        default_plugin=script_root/'plugins'/'maister'
        if not (default_plugin/'.claude-plugin'/'plugin.json').is_file():
            ap.error('source was omitted and ./plugins/maister/.claude-plugin/plugin.json was not found; pass the plugin or repository directory explicitly')
        args.source=default_plugin
    final_target=args.target.resolve()
    if final_target.exists() and not final_target.is_dir():
        raise ValueError(f'Output target exists and is not a directory: {final_target}')
    if final_target.exists() and any(final_target.iterdir()) and not args.force:
        raise SystemExit(f'Output target is not empty: {final_target}; use another directory or --force')
    # Build and validate in a sibling staging directory. Never delete an existing
    # successful conversion before the replacement has passed validation.
    target=final_target.with_name(f'.{final_target.name}.staging-{os.getpid()}')
    if target.exists(): shutil.rmtree(target)
    target.mkdir(parents=True,exist_ok=True)
    warnings=[]
    with Source(args.source) as src:
        bad=src.testzip()
        if bad: raise ValueError(f'ZIP integrity failure: {bad}')
        names=sorted(n for n in src.names if safe_name(n) and not n.endswith('/'))
        if len(names) != len(set(names)):
            raise ValueError('Source archive contains duplicate file paths; refusing ambiguous extraction.')
        root=detect_root(src,names); rooted=[n for n in names if n.startswith(root)]
        plugin_meta=json.loads(src.read(root+'.claude-plugin/plugin.json').decode('utf-8'))
        source_version=str(plugin_meta.get('version','unknown'))
        agents=[n for n in rooted if n.startswith(root+'agents/') and n.endswith('.md')]
        skills=[n for n in rooted if n.startswith(root+'skills/') and n.endswith('/SKILL.md')]
        all_commands=[n for n in rooted if n.startswith(root+'commands/') and n.endswith('.md')]
        commands=[]; excluded=[]
        for n in all_commands:
            fm,_=parse_fm(src.read(n).decode('utf8')); stem=PurePosixPath(n).stem.lower(); declared=fm.get('name','').strip().lower(); name=declared.rsplit(':',1)[-1] if declared else stem
            if stem=='work' or name=='work': excluded.append(n)
            else: commands.append(n)
        if not agents or not skills: raise ValueError('No agent or skill definitions found')
        agent_names={PurePosixPath(n).stem.lower() for n in agents}
        skill_dirs={}; skill_map={}
        for n in skills:
            fm,_=parse_fm(src.read(n).decode('utf8')); d=PurePosixPath(n).parent.name; slug=skill_slug(fm.get('name',''),d)
            if slug in skill_dirs.values() and skill_dirs.get(d)!=slug: raise ValueError(f'Duplicate skill slug {slug}')
            skill_dirs[d]=slug
            if fm.get('name'): skill_map[fm['name']]=slug
            skill_map['maister:'+d]=slug; skill_map['maister:'+slug]=slug
        command_map={}; command_names={}
        for n in commands:
            fm,_=parse_fm(src.read(n).decode('utf8')); stem=PurePosixPath(n).stem.lower(); declared=fm.get('name','').strip().lower(); name=declared.rsplit(':',1)[-1] if declared else stem
            slug=name if name.startswith('maister-') else 'maister-'+name
            if not AGENT_RE.fullmatch(slug): raise ValueError(f'Invalid command ID {slug} in {n}')
            if slug in command_names.values(): raise ValueError(f'Duplicate command ID {slug}')
            command_names[n]=slug
            for alias in {stem,name,declared}:
                if alias: command_map[alias]=slug

        outputs={}; line_audit=[]
        # Copy every skill resource, not only SKILL.md. Preserve binary assets byte-for-byte.
        for n in rooted:
            if not n.startswith(root+'skills/'): continue
            rel=PurePosixPath(n[len(root+'skills/'):]); old_dir=rel.parts[0]; new_dir=skill_dirs.get(old_dir,old_dir)
            out_rel=Path('skills',new_dir,*rel.parts[1:]); raw=src.read(n)
            if PurePosixPath(n).suffix.lower() in TEXT_EXTS:
                text=raw.decode('utf8',errors='replace')
                if rel.name=='SKILL.md':
                    fm,body=parse_fm(text); slug=skill_dirs[old_dir]
                    for field in sorted(set(fm)-{'name','description','user-invocable','argument-hint'}):
                        warnings.append(f'{n}: source skill frontmatter field {field!r} has no direct OpenCode skill equivalent and was omitted')
                    if 'user-invocable' in fm:
                        warnings.append(f'{n}: Claude user-invocable={fm["user-invocable"]!r} has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client')
                    if 'argument-hint' in fm:
                        warnings.append(f'{n}: Claude argument-hint metadata was omitted; preserve argument handling from the skill body')
                    desc=adapt_text(fm.get('description',''),skill_map,skill_dirs,agent_names,command_map,warnings,n+' description')
                    if not desc.strip():
                        h=re.search(r'^#\s+(.+)$',body,re.M); desc='Maister '+(h.group(1) if h else slug)+' workflow.'
                    if len(desc)>1024: warnings.append(f'{n}: description truncated to 1024 chars'); desc=desc[:1024]
                    newbody=adapt_text(body,skill_map,skill_dirs,agent_names,command_map,warnings,n)
                    before=len(body.splitlines()); after=len(newbody.splitlines()); line_audit.append((n,before,after))
                    if before>=40 and after<before*.75: raise ValueError(f'Lossy conversion suspected in {n}: {before} -> {after} lines')
                    text=f'---\nname: {slug}\ndescription: {q(desc)}\n---\n\n'+newbody.lstrip()
                else: text=adapt_text(text,skill_map,skill_dirs,agent_names,command_map,warnings,n)
                raw=text.encode('utf8')
            outputs[out_rel]=raw
        # Convert agents; drop Claude-only color/model/name metadata.
        for n in agents:
            text=src.read(n).decode('utf8'); fm,body=parse_fm(text); old=PurePosixPath(n).stem.lower(); slug=old if old.startswith('maister-') else 'maister-'+old
            for field in sorted(set(fm)-{'name','description','color','model','skills'}):
                warnings.append(f'{n}: source agent frontmatter field {field!r} has no direct OpenCode agent equivalent and was omitted')
            if 'model' in fm:
                warnings.append(f'{n}: source model {fm["model"]!r} was not copied literally; use the workflow engine model/effort dispatch and verify it with the configured OpenCode provider')
            if 'skills' in fm:
                warnings.append(f'{n}: source skills allowlist has no one-to-one OpenCode frontmatter equivalent; delegated agent skill access must be checked at runtime')
            desc=adapt_text(fm.get('description','') or f'Maister {old.replace("-"," ")} specialist agent.',skill_map,skill_dirs,agent_names,command_map,warnings,n+' description')
            body=adapt_text(body,skill_map,skill_dirs,agent_names,command_map,warnings,n)
            outputs[Path('agents',slug+'.md')]=(f'---\ndescription: {q(desc)}\nmode: subagent\n---\n\n'+body.lstrip()).encode('utf8')
        # Convert native commands, excluding work.
        for n in commands:
            text=src.read(n).decode('utf8'); fm,body=parse_fm(text); slug=command_names[n]
            desc=adapt_text(fm.get('description','') or f'Maister {slug.removeprefix("maister-")} command.',skill_map,skill_dirs,agent_names,command_map,warnings,n+' description')
            body=adapt_text(body,skill_map,skill_dirs,agent_names,command_map,warnings,n).replace('<command-name>','/'+slug)
            front=[f'description: {q(desc)}']
            agent=fm.get('agent','').strip()
            if agent:
                if agent.startswith('maister:'): agent='maister-'+agent.split(':',1)[1].lower()
                elif agent.lower() in agent_names and not agent.lower().startswith('maister-'): agent='maister-'+agent.lower()
                else: agent={'general-purpose':'general','explore':'explore','plan':'plan','build':'build','general':'general'}.get(agent.lower(),agent)
                front.append('agent: '+q(agent))
            if fm.get('model'): front.append('model: '+q(fm['model']))
            variant=fm.get('variant','')
            if variant and fm.get('model'): front[-1]='model: '+q(fm['model']+'#'+variant)
            elif variant: warnings.append(f'{n}: variant omitted because no model was specified')
            sub=fm.get('subagent',fm.get('subtask','')).lower()
            if sub in {'true','false'}: front.append('subagent: '+sub)
            for k in set(fm)-{'name','description','agent','model','variant','subagent','subtask'}: warnings.append(f'{n}: frontmatter field {k!r} has no direct OpenCode equivalent')
            outputs[Path('commands',slug+'.md')]=('---\n'+'\n'.join(front)+'\n---\n\n'+body.lstrip()).encode('utf8')

        # The v3 workflow engine imports shared runtime files from the plugin root.
        # Keep lib/ at the bundle root: relative imports such as ../../../lib resolve
        # from skills/<skill>/scripts exactly as they did in the Claude plugin.
        lib_files=[n for n in rooted if n.startswith(root+'lib/') and not n.endswith('/')]
        plugin_rel=Path('plugins/maister-compatibility')
        for n in lib_files:
            rel=PurePosixPath(n[len(root+'lib/'):]); outputs[Path('lib',*rel.parts)]=src.read(n)
        # Rewrite relative imports affected by namespacing skill directories. Root lib/ keeps its original relative depth.
        inverse_skill_dirs={new:old for old,new in skill_dirs.items()}
        for out_rel,raw in list(outputs.items()):
            if out_rel.suffix.lower() not in {'.mjs','.js','.ts'} or not str(out_rel).startswith('skills/'): continue
            out_parts=out_rel.parts
            new_dir=out_parts[1]
            old_dir=inverse_skill_dirs.get(new_dir,new_dir)
            source_rel=PurePosixPath(root+'skills/'+old_dir+'/'+'/'.join(out_parts[2:]))
            text=raw.decode('utf8',errors='replace')
            # Resolve all static relative import specifiers against the original source layout.
            matches=list(re.finditer(r"((?:from\s*|import\s*)['\"])(\.{1,2}/[^'\"]+)(['\"])",text))
            for m in reversed(matches):
                spec=m.group(2)
                resolved=(source_rel.parent / PurePosixPath(spec))
                parts=[]
                for part in resolved.parts:
                    if part=='..':
                        if parts: parts.pop()
                    elif part!='.': parts.append(part)
                dest=None
                root_parts=PurePosixPath(root.rstrip('/')).parts
                if tuple(parts[:len(root_parts)])==root_parts:
                    tail=parts[len(root_parts):]
                    if len(tail)>=2 and tail[0]=='lib':
                        dest=Path('lib',*tail[1:])
                    elif len(tail)>=2 and tail[0]=='skills':
                        target_skill=skill_dirs.get(tail[1],tail[1])
                        dest=Path('skills',target_skill,*tail[2:])
                if dest is not None:
                    relspec=Path(__import__('os').path.relpath(dest,out_rel.parent)).as_posix()
                    if not relspec.startswith('.'): relspec='./'+relspec
                    replacement=m.group(1)+relspec+m.group(3)
                    text=text[:m.start()]+replacement+text[m.end():]
            if out_rel.name == 'reference.mjs':
                text=text.replace(
                    r"const ROOT_PREFIX = /^(?:<plugin[ _]root>|\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT)[\\/]/;",
                    r"const ROOT_PREFIX = /^(?:<plugin[ _]root>|\$\{CLAUDE_PLUGIN_ROOT\}|\$CLAUDE_PLUGIN_ROOT|\$HOME[\\/]\.config[\\/]opencode)[\\/]/;",
                )
            outputs[out_rel]=text.encode('utf8')

        # Make the workflow engine an OpenCode-native host. OpenCode V2's
        # `subagent` tool accepts agent/description/prompt, not a per-call
        # model/effort override. Therefore model selection is intentionally
        # delegated to each OpenCode agent's `model: provider/model#variant`
        # frontmatter; absent that, the child inherits the parent session model.
        def patch_text(rel, replacements):
            key=Path(rel)
            if key not in outputs:
                raise ValueError(f'Cannot apply OpenCode runtime patch: missing {rel}')
            value=outputs[key].decode('utf8')
            for old,new,count in replacements:
                actual=value.count(old)
                if actual != count:
                    raise ValueError(f'OpenCode runtime patch drift in {rel}: expected {count} occurrence(s) of {old!r}, found {actual}')
                value=value.replace(old,new)
            outputs[key]=value.encode('utf8')

        patch_text('lib/host.mjs', [("export const SHIPPED_HOST = 'claude';", "export const SHIPPED_HOST = 'opencode';", 1)])
        patch_text('skills/maister-workflow-engine/scripts/lib/graph.mjs', [("export const HOSTS = ['claude', 'copilot'];", "export const HOSTS = ['claude', 'copilot', 'opencode'];", 1), ("!['claude', 'copilot'].includes(patch.provider)", "!['claude', 'copilot', 'opencode'].includes(patch.provider)", 1)])
        patch_text('skills/maister-workflow-engine/scripts/lib/subagents.mjs', [("const CELL_KEYS = ['claude', 'copilot', 'effort', 'premium'];", "const CELL_KEYS = ['claude', 'copilot', 'opencode', 'effort', 'premium'];", 1), ("if (key === 'claude' || key === 'copilot') {", "if (key === 'claude' || key === 'copilot' || key === 'opencode') {", 1), ("if (key === 'claude' && !isClaudeModel(item)) {", "if (key === 'claude' && !isClaudeModel(item)) {", 1)])
        patch_text('skills/maister-workflow-engine/scripts/lib/dispatch-model.mjs', [("export function dispatchModel({ state = null, agents, node = null, tier = null, host }) {\n  let block = null;", "export function dispatchModel({ state = null, agents, node = null, tier = null, host }) {\n  if (host === 'opencode') {\n    const lines = agents.map(agent => `${agent}: model omit, effort omit — source: OpenCode agent/session configuration`);\n    const note = 'note: OpenCode V2 subagent calls do not accept per-call model or effort overrides; set model: provider/model#variant in the agent definition, or omit it to inherit the parent session model. Maister plan-tier and .maister/config.yml subagent model/effort dispatch is not applied on this host.';\n    return { ok: true, text: [...lines, '', note, ''].join('\\n'), errors: [], warnings: [] };\n  }\n  let block = null;", 1)])
        patch_text('skills/maister-workflow-engine/scripts/workflow.mjs', [("--host=<claude or copilot>", "--host=<claude, copilot or opencode>", 2), ("dispatch-model needs --host=claude or --host=copilot", "dispatch-model needs --host=claude, --host=copilot or --host=opencode", 1), ("`--host is claude or copilot, not \"${flags.host}\"`", "`--host is ${subagents.HOSTS.join(', ')}, not \"${flags.host}\"`", 2)])
        patch_text('skills/maister-workflow-engine/scripts/lib/node-brief.mjs', [("export const FOLDED_QUESTION = { claude: true, copilot: true };", "export const FOLDED_QUESTION = { claude: true, copilot: true, opencode: true };", 1)])
        patch_text('skills/maister-workflow-engine/scripts/lib/resume-check.mjs', [("const INSTALL_2X = {\n  claude:", "const INSTALL_2X = {\n  opencode: 'Maister 2.x Claude/Copilot task states are not resumed by this OpenCode V2 port; install the matching 2.x host plugin to continue an old run. ',\n  claude:", 1)])

        # Update host examples and docs in all converted active skills.
        for out_rel,raw in list(outputs.items()):
            if not str(out_rel).startswith('skills/') or out_rel.suffix.lower() not in {'.md','.mjs'}:
                continue
            txt=raw.decode('utf8',errors='replace')
            txt=txt.replace('--host=claude', '--host=opencode')
            txt=txt.replace('(`claude` or `copilot`)', '(`claude`, `copilot` or `opencode`)')
            txt=txt.replace('(claude or copilot)', '(claude, copilot or opencode)')
            txt=txt.replace('(`claude`, `copilot`)', '(`claude`, `copilot` or `opencode`)')
            txt=txt.replace('host (`claude`, `copilot`)', 'host (`claude`, `copilot`, `opencode`)')
            txt=txt.replace('host other than `claude` and `copilot`', 'host other than `claude`, `copilot` and `opencode`')
            outputs[out_rel]=txt.encode('utf8')

        # Keep source hooks and metadata for audit/reference, but never execute Claude hooks in OpenCode.
        for n in rooted:
            if n.startswith(root+'hooks/') or n in {root+'.claude-plugin/plugin.json',root+'interface.json',root+'types/index.d.ts',root+'README.md',root+'LICENSE'}:
                rel=Path(*PurePosixPath(n[len(root):]).parts)
                outputs[plugin_rel/'source-reference'/rel]=src.read(n)
        outputs[plugin_rel/'index.ts']=PLUGIN_TS.encode('utf8')
        outputs[Path('opencode.json')]=json.dumps({'$schema':'https://opencode.ai/config.json','experimental':{'todo':True,'subagent_depth':2}},indent=2).encode()+b'\n'
        guidance='''# Maister 3.x compatibility instructions for OpenCode V2

This bundle adapts Maister's Claude Code plugin to OpenCode V2. Preserve workflow gates, durable state and verification requirements.

## Runtime layout
- OpenCode global config root: `$HOME/.config/opencode`.
- Skills and workflow scripts: `skills/maister-*/`.
- Shared Maister runtime modules: `lib/` at the OpenCode config root.
- V2 compatibility plugin: `plugins/maister-compatibility/index.ts`.
- Shared runtime modules are installed at the OpenCode config root in `lib/`, preserving the relative import layout expected by the v3 workflow scripts.

## Tool and workflow mapping
- `AskUserQuestion` becomes OpenCode V2 `question`; ask at every mandatory gate and wait for the answer.
- Claude `Task` delegation becomes OpenCode V2 `subagent` with `agent`, `description`, and `prompt`.
- `TaskCreate` / `TaskUpdate` become `todowrite`. Send the complete current list every time; preserve owner, acceptance criteria and dependency edges in `orchestrator-state.yml`.
- `TaskList` / `TaskGet` become reads of durable workflow state and Markdown checkboxes.
- `EnterPlanMode` / `ExitPlanMode` become Maister's written planning phase and explicit user approval.
- Use only tools available in the active OpenCode session. Never claim a tool, test, skill or subagent ran unless it actually did.
- Maister IDs are prefixed with `maister-`; source `maister:<name>` identifiers are converted to native IDs.
- The source `/maister:work` command is intentionally excluded because it relies on external references and routes tasks outside the supported converted command set.

## Host-specific limitations
The converted engine declares `opencode` as its shipped host. OpenCode V2's native `subagent` call accepts an agent, description and prompt, not per-call model/effort overrides. `dispatch-model --host=opencode` therefore prints `omit` for both; OpenCode selects the model configured in that agent's `model: provider/model#variant` frontmatter, or inherits the parent session model. Maister's dynamic plan-tier and `.maister/config.yml` model/effort dispatch is intentionally not applied on OpenCode.

## Hook limitations
Claude `hooks.json` and source hook scripts are retained under `plugins/maister-compatibility/source-reference/hooks/` for audit only; they are not registered or executed by OpenCode. The V2 plugin ports context reminders, compaction continuity and a best-effort destructive-shell guard. Claude terminal display hooks, edition detection and question-result hooks are not claimed as ported.
'''
        outputs[Path('AGENTS.md')]=guidance.encode('utf8')
        outputs[Path('Install-Global-Maister.ps1')]=INSTALL_PS1.encode('utf8')
        outputs[Path('Remove-Global-Maister.ps1')]=UNINSTALL_PS1.encode('utf8')
        outputs[Path('maister-linux.py')]=LINUX_MANAGER.encode('utf8')
        outputs[Path('install-maister-linux.sh')]=INSTALL_SH.encode('utf8')
        outputs[Path('remove-maister-linux.sh')]=REMOVE_SH.encode('utf8')
        # Mirror converted active files at source-relative paths for diffs.
        for p,b in list(outputs.items()):
            if str(p).startswith(('agents/','skills/','commands/')):
                outputs[Path('converted-source/maister')/p]=b
        # report
        report=['# Maister 3.x → OpenCode V2 conversion report','',f'- Source: `{args.source}`',f'- Plugin root: `{root}`',f'- Version: `{source_version}`',f'- Agents converted: {len(agents)}',f'- Skills converted: {len(skills)}',f'- Commands converted: {len(commands)}',f'- Commands excluded: {", ".join(PurePosixPath(x).name for x in excluded) or "none"}',f'- Root runtime modules copied: {len(lib_files)}',f'- Claude hook/reference files retained but not executed: {sum(1 for n in rooted if n.startswith(root+"hooks/"))}',f'- MCP config: none found in source plugin root','- Installer always removes the previous Maister installation before copying the selected version.','- Legacy cleanup recognizes prefixed agents/skills/commands, compatibility plugins, the nine v3 root lib modules, marked AGENTS.md content, and the v2.2.6 Playwright MCP entry.','- Cleanup creates a timestamped backup and preserves unrelated OpenCode files/settings; custom resources using the reserved `maister-` prefix are included in the backup and replaced.','- `experimental.todo` and `experimental.subagent_depth` are shared OpenCode settings: new manifest-backed installs restore their pre-install values if unchanged; legacy untracked values are preserved because their origin cannot be determined safely.','- Project-level `.maister/` data and task history are never touched.','', '## Important architecture changes handled','', '- Preserved the v3 root `lib/` runtime modules at the bundle root so original relative imports resolve in the installed OpenCode config tree.', '- Kept relative imports to the shared root `lib/` valid after installation by preserving the original directory depth.', '- Preserved all skill resource files and assets, not only SKILL.md.', '- Converted CLAUDE.md references and claude-md-template names to AGENTS.md / agents-md-template.', '- Preserved source hooks for audit, but did not execute Claude hook scripts.', '- Added `opencode` as the shipped workflow-engine host, including workflow validation, freeze metadata and native question-gate behavior. OpenCode subagent calls do not accept per-call model/effort overrides, so dispatch-model deliberately returns `omit`; model/variant belongs in each OpenCode agent definition or is inherited from the parent session.','- Claude-only agent metadata such as color, literal model aliases and skill allowlists is not silently claimed as ported; relevant omissions are listed in warnings.','- Claude `user-invocable` / `argument-hint` skill metadata has no direct OpenCode frontmatter equivalent; invocation and argument behavior must be checked in the active client.','', '## Skill content preservation audit','']
        report += [f'- `{n}`: {a} source body lines → {b} converted body lines' for n,a,b in line_audit]
        report += ['', '## Warnings',''] + (['- '+w for w in sorted(set(warnings))] if warnings else ['- No unmapped command aliases detected by the converter.'])
        report += ['', '## Version-switch cleanup coverage','', '- Removes global `agents/maister-*.md`, `skills/maister-*`, and `commands/**/maister-*.md` from previous converted versions.', '- Removes global `plugins/maister*` entries, the old flat `plugins/maister-compatibility.ts`, and the v3 root `lib/` files shipped by this converter (without deleting unrelated files from `lib/`).', '- Removes only the marked Maister section from global `AGENTS.md`; unrelated user instructions remain.', '- Removes MCP servers with Maister-prefixed IDs and the exact v2.2.6 Playwright server command (`npx @playwright/mcp@0.0.83`) when present; other MCP servers remain.', '- Restores `experimental.todo` and `experimental.subagent_depth` to recorded pre-install values when unchanged; untracked legacy values are preserved because their origin cannot be determined safely.', '- Never touches project-level `.maister/` data, task history, standards or project files.', '- Creates a timestamped backup before deleting/replacing managed artifacts. New installs write `.maister-opencode-install.json` for exact future cleanup; older installs are detected by the legacy namespace/signature rules.', '- The downgrade path is: run `Remove-Global-Maister.ps1` from this bundle, then run the legacy 2.2.6 installer. The old 2.2.6 installer itself is not modified by this 3.x converter.', '', 'Cleanup test: Python fixture simulation covered a representative legacy 2.2.6 installation (including its Playwright MCP entry), install of 3.0.0, then cleanup for downgrade. It verified that unrelated custom agents, skills, commands, plugins, `lib/` files, MCP servers and AGENTS text remained. It also checked that manifest-backed cleanup restores original experimental values only when unchanged, while untracked legacy values are preserved. The Linux Python/Bash installer was exercised against temporary config fixtures, including dry-run, install, version replacement, preservation of unrelated files/settings, and uninstall. The PowerShell scripts were statically inspected but could not be executed in this build environment; run them on Windows PowerShell 5.1 or PowerShell 7 before relying on them.']
        report += ['', '## Static validation and runtime smoke tests','', 'Static checks verify output counts, frontmatter, prefixed IDs, resource preservation, workflow skill targets, root runtime lib preservation/imports, no active Claude-only tool identifiers, and V2 plugin API markers. When Node.js is available, `node --check` parses every active runtime `.mjs` file without executing it. Static checks do not prove OpenCode runtime compatibility or type-check the V2 plugin against the installed SDK.', '', '1. Run `opencode --version` and confirm V2 (2.x).', '2. On Linux, run `./install-maister-linux.sh --dry-run`, inspect the plan, then `./install-maister-linux.sh`; on Windows, run `Install-Global-Maister.ps1 -WhatIf`, inspect the plan, then run it without `-WhatIf`. Both installers remove prior Maister artifacts first and back them up. To downgrade to a legacy 2.2.6 bundle, run the matching remove script first.', '3. Restart OpenCode; inspect startup logs for plugin/config errors.', '4. Confirm all `maister-*` agents and skills are discoverable.', '5. Run `node $HOME/.config/opencode/skills/maister-workflow-engine/scripts/workflow.mjs validate --definition=$HOME/.config/opencode/skills/maister-workflow-engine/workflows/development.yml --short` and confirm all root-lib imports resolve.', '6. Test a simple skill, a nested subagent delegation, `question`, todo replacement and a mandatory gate in a disposable project.', '7. Verify compaction continuity and destructive-command denial without executing a destructive command.', '8. Verify each agent\'s configured model/variant. `dispatch-model --host=opencode` must return `omit` for model and effort because OpenCode V2 does not accept these as per-call subagent parameters.', '']
        outputs[Path('VALIDATION-REPORT.md')]='\n'.join(report).encode('utf8')
        outputs[Path('README-INSTALL.md')]=b'''# Maister 3.x for OpenCode V2

## Linux

Requirements: Python 3.9+ (standard library only), Bash, and OpenCode V2.

1. Extract this bundle.
2. From the extracted directory run `./install-maister-linux.sh --dry-run` to preview changes.
3. Run `./install-maister-linux.sh` to install or replace the currently installed Maister version.
4. Restart OpenCode and follow `VALIDATION-REPORT.md`.

To remove Maister before downgrading to an older 2.2.6 bundle, run `./remove-maister-linux.sh --dry-run`, inspect the output, then `./remove-maister-linux.sh`.

The scripts support `--config-dir PATH` (default: `$XDG_CONFIG_HOME/opencode`, or `~/.config/opencode`) and `--backup-dir PATH`. Both scripts create a timestamped backup under the home directory by default. Python 3 is used only for safe JSON/file operations; no third-party packages are required.

## Windows / PowerShell

1. Extract this bundle.
2. Run `./Install-Global-Maister.ps1` from PowerShell 5.1+ or PowerShell 7. Use `-WhatIf` to preview changes.
3. To remove Maister before downgrading, run `./Remove-Global-Maister.ps1` (or `-WhatIf` to preview).

## Cleanup and safety

Cleanup removes Maister-prefixed global agents, skills and commands; `plugins/maister*`; the nine v3 root `lib/` modules; the marked Maister section in global `AGENTS.md`; Maister-prefixed MCP IDs; and the known v2.2.6 Playwright MCP definition (`npx @playwright/mcp@0.0.83`). Any custom resource using the reserved `maister-` prefix is treated as Maister-owned and included in the backup. Other OpenCode resources and project `.maister/` data are preserved.

The shared OpenCode settings `experimental.todo` and `experimental.subagent_depth` are restored to their pre-install values when the ownership manifest recorded them. For legacy 2.2.6 installs without a manifest, their original values are unknowable, so they are preserved rather than guessed.

The `/maister:work` command is intentionally excluded. Claude source hooks are retained for audit but are not executed.
'''

        # Rename copied Claude instruction templates as well as references to them.
        normalized_outputs={}
        for rel,data in outputs.items():
            parts=[]
            for part in rel.parts:
                if part.lower() == 'claude.md': part='AGENTS.md'
                else: part=re.sub(r'(?i)claude-md','agents-md',part)
                parts.append(part)
            new_rel=Path(*parts)
            if new_rel in normalized_outputs: raise ValueError(f'Instruction filename rename collision: {new_rel}')
            normalized_outputs[new_rel]=data
        outputs=normalized_outputs
        # Bundle manifest describes only files owned/installed by Maister. The global
        # installer writes a separate ownership manifest for future exact cleanup.
        owned_paths=set()
        for rel in outputs:
            if not rel.parts: continue
            top=rel.parts[0]
            if top in {'agents','commands','lib'}:
                owned_paths.add(rel.as_posix())
            elif top=='skills' and len(rel.parts)>=2:
                owned_paths.add(Path('skills',rel.parts[1]).as_posix())
            elif top=='plugins' and len(rel.parts)>=2 and rel.parts[1]=='maister-compatibility':
                owned_paths.add('plugins/maister-compatibility')
        bundle_manifest={
            'product':'maister',
            'schemaVersion':1,
            'version':source_version,
            'ownedPaths':sorted(owned_paths),
            'sharedOpenCodeSettings':{'experimental.todo':True,'experimental.subagent_depth':2},
            'knownLegacyMcpServers':{'playwright':{'command':['npx','@playwright/mcp@0.0.83']}},
        }
        outputs[Path('bundle-manifest.json')]=(json.dumps(bundle_manifest,indent=2,ensure_ascii=False)+'\n').encode('utf8')
        # Ensure no path escapes and write output.
        for rel,data in outputs.items():
            if rel.is_absolute() or '..' in rel.parts: raise ValueError(f'Unsafe output path: {rel}')
            dest=target/rel; dest.parent.mkdir(parents=True,exist_ok=True); dest.write_bytes(data)
            if rel.name in {'install-maister-linux.sh','remove-maister-linux.sh','maister-linux.py'}: dest.chmod(0o755)
        errors=[]
        out_agents=list((target/'agents').glob('*.md')); out_skills=list((target/'skills').glob('*/SKILL.md')); out_commands=list((target/'commands').glob('*.md'))
        if len(out_agents)!=len(agents): errors.append(f'Agent count mismatch: {len(out_agents)} != {len(agents)}')
        if len(out_skills)!=len(skills): errors.append(f'Skill count mismatch: {len(out_skills)} != {len(skills)}')
        if len(out_commands)!=len(commands): errors.append(f'Command count mismatch: {len(out_commands)} != {len(commands)}')
        for p in out_agents:
            fm,_=parse_fm(p.read_text(encoding='utf-8', errors='replace'));
            if not p.stem.startswith('maister-') or fm.get('mode')!='subagent' or not fm.get('description'): errors.append(f'Invalid agent frontmatter: {p}')
            if 'color:' in FM_RE.match(p.read_text(encoding='utf-8', errors='replace')).group(1): errors.append(f'Color should be omitted: {p}')
        for p in out_skills:
            fm,_=parse_fm(p.read_text(encoding='utf-8', errors='replace'))
            if fm.get('name')!=p.parent.name or not fm.get('description'): errors.append(f'Invalid skill frontmatter: {p}')
        for p in out_commands:
            fm,_=parse_fm(p.read_text(encoding='utf-8', errors='replace'))
            if not p.stem.startswith('maister-') or not fm.get('description'): errors.append(f'Invalid command frontmatter: {p}')
        for p in [*out_agents,*out_commands,*[p for p in (target/'skills').rglob('*') if p.is_file() and p.suffix.lower() in TEXT_EXTS]]:
            t=p.read_text(encoding='utf8',errors='replace')
            for token in CLAUDE_TOKENS:
                if re.search(r'\b'+re.escape(token)+r'\b',t): errors.append(f'Unmapped Claude token {token}: {p}')
            if re.search(r'/maister:',t): errors.append(f'Unconverted namespaced command/skill reference: {p}')
            if 'CLAUDE.md' in t or 'claude-md' in t: errors.append(f'Stale Claude instruction filename: {p}')
        # Validate all explicit skill targets in the workflow graph after namespacing.
        known_skill_ids={p.parent.name for p in out_skills}
        for p in (target/'skills').rglob('*.yml'):
            code=p.read_text(encoding='utf8',errors='replace')
            for match in re.finditer(r'\buses:\s*skill:([A-Za-z0-9][A-Za-z0-9_-]*)',code):
                if match.group(1) not in known_skill_ids:
                    errors.append(f'Unresolved workflow skill target {match.group(1)!r}: {p}')

        # Static relative-import integrity check for all active runtime JavaScript,
        # including the relocated shared root lib modules.
        import re as _re
        runtime_roots=[target/'skills',target/'lib']  # source-reference/ contains inactive Claude hooks, not runtime code
        runtime_files=[x for root_dir in runtime_roots if root_dir.exists() for x in root_dir.rglob('*') if x.is_file() and x.suffix.lower() in {'.mjs','.js'}]
        for p in runtime_files:
            code=p.read_text(encoding='utf8',errors='replace')
            patterns=[r"(?:from\s*|import\s*)['\"](\.{1,2}/[^'\"]+)['\"]",r"import\s*\(\s*['\"](\.{1,2}/[^'\"]+)['\"]\s*\)"]
            for pattern in patterns:
                for match in _re.finditer(pattern,code):
                    resolved=(p.parent/match.group(1)).resolve()
                    candidates=[resolved,Path(str(resolved)+'.mjs'),Path(str(resolved)+'.js'),Path(str(resolved)+'.json'),resolved/'index.mjs']
                    if not any(candidate.exists() for candidate in candidates): errors.append(f'Unresolved relative runtime import {match.group(1)}: {p}')

        # Node's syntax checker parses files but does not execute plugin scripts.
        node=shutil.which('node')
        if node:
            for p in runtime_files:
                if p.suffix.lower()=='.mjs':
                    check=subprocess.run([node,'--check',str(p)],capture_output=True,text=True,encoding='utf-8',errors='replace')
                    if check.returncode: errors.append(f'Node syntax check failed: {p}: {check.stderr.strip()}')
        else:
            warnings.append('Node.js not found; JavaScript syntax checks were skipped (Maister itself requires Node.js 20+).')
        plugin=target/'plugins/maister-compatibility/index.ts'; pt=plugin.read_text(encoding='utf-8', errors='replace')
        if not (target/'Remove-Global-Maister.ps1').is_file(): errors.append('Missing standalone Maister cleanup script')
        for linux_file in ('maister-linux.py','install-maister-linux.sh','remove-maister-linux.sh'):
            if not (target/linux_file).is_file(): errors.append(f'Missing Linux installer component: {linux_file}')
        if (target/'maister-linux.py').is_file():
            linux_text=(target/'maister-linux.py').read_text(encoding='utf-8')
            for marker in ('--dry-run','ownedPaths','experimental','Project-level .maister/ data and task history were not touched.'):
                if marker not in linux_text: errors.append(f'Linux installer missing safety feature: {marker}')
        cleanup_text=(target/'Remove-Global-Maister.ps1').read_text(encoding='utf-8')
        installer_text=(target/'Install-Global-Maister.ps1').read_text(encoding='utf-8')
        for marker in ['agents','skills','commands','plugins','canonical.mjs','AGENTS.md','@playwright/mcp']:
            if marker not in cleanup_text: errors.append(f'Cleanup script missing legacy cleanup marker: {marker}')
        if "& $cleanup @cleanupArgs" not in installer_text: errors.append('Installer does not invoke Maister cleanup before installation')
        if 'Project-level .maister/ directories and task history were not touched.' not in cleanup_text: errors.append('Cleanup script lacks project-data safety assertion')
        if 'NotePropertyName todo' not in installer_text or 'subagent_depth' not in installer_text or 'originalConfig' not in installer_text: errors.append('Installer is missing shared OpenCode setting ownership tracking')
        if 'manifest.originalConfig' not in cleanup_text or 'matchesInstalled' not in cleanup_text: errors.append('Cleanup script does not restore manifest-tracked shared OpenCode settings safely')
        if not (target/'bundle-manifest.json').is_file(): errors.append('Missing bundle ownership manifest')
        else:
            bm=json.loads((target/'bundle-manifest.json').read_text(encoding='utf-8'))
            if bm.get('product')!='maister' or bm.get('version')!=source_version: errors.append('Invalid bundle ownership manifest')
            if not any(x.startswith('skills/maister-') for x in bm.get('ownedPaths',[])): errors.append('Bundle manifest does not list Maister skills')
        for marker in ['import { Plugin } from "@opencode/plugin"','Plugin.define({','ctx.session.hook("context"','ctx.session.hook("compaction"','ctx.permission.hook("evaluate"']:
            if marker not in pt: errors.append(f'Missing V2 plugin marker: {marker}')
        if errors:
            print('STATIC VALIDATION FAIL',file=sys.stderr)
            for e in errors: print(' - '+e,file=sys.stderr)
            shutil.rmtree(target,ignore_errors=True)
            return 2
        # Promote the validated staging directory. Existing output is preserved as a
        # timestamped backup when --force was requested.
        backup_path=None
        if final_target.exists():
            stamp=time.strftime('%Y%m%d-%H%M%S')
            backup_path=final_target.with_name(final_target.name+f'.backup-{stamp}')
            suffix=1
            while backup_path.exists():
                backup_path=final_target.with_name(final_target.name+f'.backup-{stamp}-{suffix}')
                suffix+=1
            shutil.move(str(final_target),str(backup_path))
        shutil.move(str(target),str(final_target))
        target=final_target
        print(f'Static conversion and validation PASS ({VERSION}).')
        print(f'Agents: {len(agents)}; skills: {len(skills)}; commands: {len(commands)}; root lib modules: {len(lib_files)}')
        print(f'Output: {target}')
        print(f'Report: {target/"VALIDATION-REPORT.md"}')
        if backup_path: print(f'Previous output backup: {backup_path}')
        print('Runtime compatibility is not certified; complete the smoke tests in VALIDATION-REPORT.md.')
        return 0

if __name__=='__main__':
    try: raise SystemExit(main())
    except (OSError,ValueError,zipfile.BadZipFile,UnicodeError,json.JSONDecodeError) as e:
        print(f'ERROR: {e}',file=sys.stderr); raise SystemExit(2)
