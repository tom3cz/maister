#!/usr/bin/env bash
set -euo pipefail
. "$(dirname "$0")/common.sh"
# Headless-browser probes in the official Playwright image. Usage: run-playwright.sh <command...>   (default: version)
AUDIT_TOOL=playwright
AUDIT_ENV=(PLAYWRIGHT_BROWSERS_PATH=/ms-playwright NODE_PATH=/opt/pw/node_modules)
AUDIT_MOUNTS=("$AUDIT_VENDOR/playwright/node_modules:/opt/pw/node_modules:ro")
AUDIT_MEMORY=4g
AUDIT_ENTRYPOINT=node
[ $# -gt 0 ] || set -- -e 'console.log("playwright-core", require("playwright-core/package.json").version)'
audit_run "$PLAYWRIGHT_IMAGE" "$@"
