param([switch]$Remove)
# Install Maister 3.x into OpenCode's plugins folder (Windows PowerShell 5.1+ or PowerShell 7).
#
#   ./Install-Maister3.ps1           copy plugins/maister3/ of this bundle to the plugins folder
#   ./Install-Maister3.ps1 -Remove   move the installed folder to a backup and install nothing
#
# The plugins folder is $XDG_CONFIG_HOME/opencode/plugins, or ~/.config/opencode/plugins when that
# variable is not set. An installed copy is first moved to ~/.opencode-maister3-backup-<date>, outside
# the plugins folder, where OpenCode would load it. Nothing else is changed: installing is the same as
# copying the folder by hand.
$ErrorActionPreference = 'Stop'

$src = Join-Path (Join-Path $PSScriptRoot 'plugins') 'maister3'
$configBase = if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $HOME '.config' }
$config = Join-Path $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($configBase) 'opencode'
$plugins = Join-Path $config 'plugins'
$dst = Join-Path $plugins 'maister3'
$restart = 'Next: close OpenCode, run `opencode service restart`, then start OpenCode.'
$installed = Test-Path -LiteralPath $dst

# Move the installed folder to a new backup folder and return that folder.
function Move-ToBackup {
  $base = Join-Path $HOME ('.opencode-maister3-backup-' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
  $backup = $base
  $n = 0
  while (Test-Path -LiteralPath $backup) { $n++; $backup = "$base-$n" }
  [void][IO.Directory]::CreateDirectory($backup)
  Move-Item -LiteralPath $dst -Destination (Join-Path $backup 'maister3')
  return $backup
}

if ($Remove) {
  if (-not $installed) {
    Write-Host "There is nothing to remove: $dst is not there."
    exit 0
  }
  $backup = Move-ToBackup
  Write-Host "Removed $dst. It is kept in $backup"
  Write-Host $restart
  exit 0
}

if (-not (Test-Path -LiteralPath (Join-Path $src 'plugin.mjs'))) {
  throw "The bundle is incomplete: plugin.mjs is missing in '$src'. Nothing was changed."
}
if ($installed -and (Get-Item -LiteralPath $src -Force).FullName -eq (Get-Item -LiteralPath $dst -Force).FullName) {
  throw "'$dst' is this bundle's own folder, so there is nothing to copy. Nothing was changed."
}

# The new copy is made beside the plugins folder first, so a failed copy leaves the installed one.
[void][IO.Directory]::CreateDirectory($plugins)
$stage = Join-Path $config ".maister3-install-$PID"
if (Test-Path -LiteralPath $stage) { throw "'$stage' is in the way; delete it and run this script again. Nothing was changed." }
$backup = $null
try {
  Copy-Item -LiteralPath $src -Destination $stage -Recurse
  if ($installed) { $backup = Move-ToBackup }
  Move-Item -LiteralPath $stage -Destination $dst
} catch {
  $where = if ($backup) { " The earlier copy is in $backup." } else { '' }
  [Console]::Error.WriteLine("ERROR: the install stopped: $($_.Exception.Message).$where")
  exit 1
} finally {
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
}

if ($backup) { Write-Host "The earlier copy is kept in $backup" }
Write-Host "Maister 3.x installed in $dst"
Write-Host $restart
