# Maister 3.x → OpenCode V2 conversion report

- Source: `/mnt/data/maister-master-extract/maister-master/plugins/maister`
- Plugin root: ``
- Version: `3.0.0`
- Agents converted: 29
- Skills converted: 22
- Commands converted: 4
- Commands excluded: work.md
- Root runtime modules copied: 9
- Claude hook/reference files retained but not executed: 8
- MCP config: none found in source plugin root

## Important architecture changes handled

- Added the v3 root `lib/` runtime modules under `plugins/maister-compatibility/lib/`.
- Rewrote relative imports in skill scripts that previously resolved to the plugin-root `lib/`.
- Preserved all skill resource files and assets, not only SKILL.md.
- Converted CLAUDE.md references and claude-md-template names to AGENTS.md / agents-md-template.
- Preserved source hooks for audit, but did not execute Claude hook scripts.
- Retained Maister engine host dispatch as `claude`; upstream engine does not declare `opencode` as a supported host. Runtime model dispatch needs validation.
- Claude-only agent metadata such as color, literal model aliases and skill allowlists is not silently claimed as ported; relevant omissions are listed in warnings.
- Claude `user-invocable` / `argument-hint` skill metadata has no direct OpenCode frontmatter equivalent; invocation and argument behavior must be checked in the active client.

## Skill content preservation audit

- `skills/codebase-analyzer/SKILL.md`: 168 source body lines → 168 converted body lines
- `skills/development/SKILL.md`: 57 source body lines → 57 converted body lines
- `skills/docs-manager/SKILL.md`: 325 source body lines → 325 converted body lines
- `skills/implementation-plan-executor/SKILL.md`: 141 source body lines → 141 converted body lines
- `skills/implementation-verifier/SKILL.md`: 189 source body lines → 189 converted body lines
- `skills/init/SKILL.md`: 335 source body lines → 335 converted body lines
- `skills/migration/SKILL.md`: 48 source body lines → 48 converted body lines
- `skills/mockup-studio/SKILL.md`: 320 source body lines → 320 converted body lines
- `skills/orchestrator-framework/SKILL.md`: 63 source body lines → 63 converted body lines
- `skills/performance/SKILL.md`: 47 source body lines → 47 converted body lines
- `skills/product-design/SKILL.md`: 50 source body lines → 50 converted body lines
- `skills/quick-bugfix/SKILL.md`: 191 source body lines → 191 converted body lines
- `skills/quick-design/SKILL.md`: 132 source body lines → 132 converted body lines
- `skills/quick-dev/SKILL.md`: 18 source body lines → 18 converted body lines
- `skills/quick-plan/SKILL.md`: 18 source body lines → 18 converted body lines
- `skills/research/SKILL.md`: 56 source body lines → 56 converted body lines
- `skills/run/SKILL.md`: 262 source body lines → 262 converted body lines
- `skills/standards-discover/SKILL.md`: 214 source body lines → 214 converted body lines
- `skills/standards-update/SKILL.md`: 277 source body lines → 277 converted body lines
- `skills/update-branch/SKILL.md`: 192 source body lines → 192 converted body lines
- `skills/workflow-author/SKILL.md`: 361 source body lines → 361 converted body lines
- `skills/workflow-engine/SKILL.md`: 308 source body lines → 308 converted body lines

## Warnings

- agents/docs-operator.md: source skills allowlist has no one-to-one OpenCode frontmatter equivalent; delegated agent skill access must be checked at runtime
- agents/project-analyzer.md: source model 'haiku' was not copied literally; use the workflow engine model/effort dispatch and verify it with the configured OpenCode provider
- skills/codebase-analyzer/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/development/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/docs-manager/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/implementation-plan-executor/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/implementation-verifier/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/init/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/migration/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/mockup-studio/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/orchestrator-framework/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/performance/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/product-design/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/quick-bugfix/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/quick-design/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/quick-dev/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/quick-plan/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/research/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/run/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/run/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/standards-update/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/update-branch/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/workflow-author/SKILL.md: Claude argument-hint metadata was omitted; preserve argument handling from the skill body
- skills/workflow-author/SKILL.md: Claude user-invocable='true' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client
- skills/workflow-engine/SKILL.md: Claude user-invocable='false' has no direct OpenCode skill frontmatter equivalent; invocation is controlled by the active agent/client

## Static validation and runtime smoke tests

Static checks verify output counts, frontmatter, prefixed IDs, resource preservation, workflow skill targets, runtime lib relocation/imports, no active Claude-only tool identifiers, and V2 plugin API markers. When Node.js is available, `node --check` parses every active runtime `.mjs` file without executing it. Static checks do not prove OpenCode runtime compatibility or type-check the V2 plugin against the installed SDK.

1. Run `opencode --version` and confirm V2 (2.x).
2. Run `Install-Global-Maister.ps1` from PowerShell 5.1+ or PowerShell 7.
3. Restart OpenCode; inspect startup logs for plugin/config errors.
4. Confirm all `maister-*` agents and skills are discoverable.
5. Run `node $HOME/.config/opencode/skills/maister-workflow-engine/scripts/workflow.mjs validate --definition=$HOME/.config/opencode/skills/maister-workflow-engine/workflows/development.yml --short` and confirm all root-lib imports resolve.
6. Test a simple skill, a nested subagent delegation, `question`, todo replacement and a mandatory gate in a disposable project.
7. Verify compaction continuity and destructive-command denial without executing a destructive command.
8. Verify model/effort dispatch separately; source Maister 3.x has no native OpenCode host.
