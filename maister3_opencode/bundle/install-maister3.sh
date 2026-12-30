#!/usr/bin/env bash
# Install Maister 3.x into OpenCode's plugins folder on Linux and macOS.
#
# Usage: bash install-maister3.sh [--remove]
#   (no option)  copy plugins/maister3/ of this bundle to the plugins folder
#   --remove     move the installed folder to a backup and install nothing
#
# The plugins folder is $XDG_CONFIG_HOME/opencode/plugins, or ~/.config/opencode/plugins when that
# variable is not set. An installed copy is first moved to ~/.opencode-maister3-backup-<date>, outside
# the plugins folder, where OpenCode would load it. Nothing else is changed: installing is the same as
# copying the folder by hand.
set -euo pipefail

refuse() {
  printf 'ERROR: %s\nNothing was changed.\n' "$1" >&2
  exit 2
}

remove=no
for argument in "$@"; do
  case "$argument" in
    --remove) remove=yes ;;
    *) refuse "unknown option '$argument'; the only option is --remove" ;;
  esac
done
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || refuse "the home folder HOME is not set or does not exist"

case "${BASH_SOURCE[0]}" in
  */*) script_dir="${BASH_SOURCE[0]%/*}" ;;
  *) script_dir=. ;;
esac
src="$script_dir/plugins/maister3"
config="${XDG_CONFIG_HOME:-$HOME/.config}/opencode"
dst="$config/plugins/maister3"
restart='Next: close OpenCode, run `opencode service restart`, then start OpenCode.'

installed=no
if [ -e "$dst" ] || [ -L "$dst" ]; then installed=yes; fi

# Move the installed folder to a new backup folder, and set `backup` to it.
move_to_backup() {
  local base n=0
  base="$HOME/.opencode-maister3-backup-$(date +%Y%m%d-%H%M%S)"
  backup="$base"
  while ! mkdir -- "$backup" 2>/dev/null; do
    n=$((n + 1))
    [ "$n" -lt 100 ] || refuse "no backup folder could be made at $base"
    backup="$base-$n"
  done
  # A folder moves to another parent only when it can be written.
  if [ ! -L "$dst" ]; then chmod u+w -- "$dst"; fi
  mv -- "$dst" "$backup/maister3"
}

if [ "$remove" = yes ]; then
  if [ "$installed" = no ]; then
    printf 'There is nothing to remove: %s is not there.\n' "$dst"
    exit 0
  fi
  move_to_backup
  printf 'Removed %s. It is kept in %s\n%s\n' "$dst" "$backup" "$restart"
  exit 0
fi

[ -f "$src/plugin.mjs" ] || refuse "the bundle is incomplete: $src/plugin.mjs is missing"
if [ "$installed" = yes ] && [ "$src" -ef "$dst" ]; then
  refuse "$dst is this bundle's own folder, so there is nothing to copy"
fi

# The new copy is made beside the plugins folder first, so a failed copy leaves the installed one.
mkdir -p -- "$config/plugins"
stage="$config/.maister3-install-$$"
[ ! -e "$stage" ] || refuse "$stage is in the way; delete it and run this script again"
trap 'if [ -d "$stage" ]; then chmod -R u+w -- "$stage"; rm -r -- "$stage"; fi' EXIT
cp -R -- "$src" "$stage"
chmod -R u+w -- "$stage"

backup=
if [ "$installed" = yes ]; then move_to_backup; fi
if ! mv -- "$stage" "$dst"; then
  printf 'ERROR: the new copy could not be moved to %s.%s\n' "$dst" "${backup:+ The earlier copy is in $backup}" >&2
  exit 1
fi

if [ -n "$backup" ]; then printf 'The earlier copy is kept in %s\n' "$backup"; fi
printf 'Maister 3.x installed in %s\n%s\n' "$dst" "$restart"
