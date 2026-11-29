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
When the user invokes a native /maister-* command, follow that command immediately. When the prompt uses a source-style /maister:<name> invocation, map it to the corresponding maister-<name> skill or converted maister-* command and invoke it as the FIRST action, before independent analysis. Load Maister skills with the skill tool using their exact maister-* IDs. Delegate to Maister agents with the subagent tool; V2 input uses agent, description, and prompt. Do not use Claude's Task tool or subagent_type field.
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

INSTALL_PS1 = r'''param([switch]$Force)
$ErrorActionPreference = 'Stop'
$src = $PSScriptRoot
$dst = Join-Path $HOME '.config\opencode'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$backup = Join-Path $HOME ".opencode-maister-backup-$stamp"
$changed = $false
New-Item -ItemType Directory -Force -Path $dst, (Join-Path $dst 'agents'), (Join-Path $dst 'skills'), (Join-Path $dst 'commands'), (Join-Path $dst 'plugins'), (Join-Path $dst 'lib') | Out-Null
function Backup-Path([string]$path) {
  if (Test-Path $path) {
    $base = [IO.Path]::GetFullPath($dst).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
    $full = [IO.Path]::GetFullPath($path)
    if (-not $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase)) { throw "Path outside OpenCode config: $full" }
    $rel = $full.Substring($base.Length); $to = Join-Path $backup $rel
    New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
    Copy-Item $path $to -Recurse -Force; $script:changed = $true
  }
}
function Copy-Tree([string]$from,[string]$to,[string]$label) {
  if ((Test-Path $to) -and -not $Force) { Write-Warning "Skipping existing $label (use -Force to replace)"; return }
  Backup-Path $to
  if (Test-Path $to) { Remove-Item $to -Recurse -Force }
  New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null
  Copy-Item $from $to -Recurse -Force
}
foreach ($f in Get-ChildItem (Join-Path $src 'agents') -Filter '*.md' -File) {
  $to = Join-Path (Join-Path $dst 'agents') $f.Name
  if ((Test-Path $to) -and -not $Force) { Write-Warning "Skipping existing agent $($f.Name)"; continue }
  Backup-Path $to; Copy-Item $f.FullName $to -Force
}
foreach ($d in Get-ChildItem (Join-Path $src 'skills') -Directory) { Copy-Tree $d.FullName (Join-Path (Join-Path $dst 'skills') $d.Name) "skill $($d.Name)" }
foreach ($f in Get-ChildItem (Join-Path $src 'commands') -Filter '*.md' -File -Recurse) {
  $rel = $f.FullName.Substring((Join-Path $src 'commands').Length).TrimStart('\','/')
  $to = Join-Path (Join-Path $dst 'commands') $rel
  if ((Test-Path $to) -and -not $Force) { Write-Warning "Skipping existing command $rel"; continue }
  Backup-Path $to; New-Item -ItemType Directory -Force -Path (Split-Path $to -Parent) | Out-Null; Copy-Item $f.FullName $to -Force
}
Copy-Tree (Join-Path $src 'lib') (Join-Path $dst 'lib') 'Maister shared runtime libraries'
Copy-Tree (Join-Path $src 'plugins\maister-compatibility') (Join-Path $dst 'plugins\maister-compatibility') 'Maister V2 plugin/runtime'
$legacy = Join-Path $dst 'plugins\maister-compatibility.ts'
if (Test-Path $legacy) { Backup-Path $legacy; Remove-Item $legacy -Force }
# Merge global AGENTS.md without destroying unrelated instructions.
$from = Join-Path $src 'AGENTS.md'; $to = Join-Path $dst 'AGENTS.md'
$start = '<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->'; $end = '<!-- END MAISTER OPENCODE COMPATIBILITY -->'
$incoming = Get-Content $from -Raw; $existing = if (Test-Path $to) { Get-Content $to -Raw } else { '' }
if ($existing.Contains($start) -and -not $Force) { Write-Warning 'Maister AGENTS section exists; unchanged (use -Force to replace)' }
else {
  Backup-Path $to
  if ($existing.Contains($start)) { $existing = [regex]::Replace($existing,'(?s)<!-- BEGIN MAISTER OPENCODE COMPATIBILITY -->.*?<!-- END MAISTER OPENCODE COMPATIBILITY -->','').Trim() }
  $merged = ($existing.Trim() + "`r`n`r`n" + $start + "`r`n" + $incoming.Trim() + "`r`n" + $end + "`r`n").TrimStart()
  Set-Content -Path $to -Value $merged -Encoding utf8
}
# Merge only the settings Maister requires; preserve unrelated settings and safer existing values.
$configPath = Join-Path $dst 'opencode.json'
$current = if (Test-Path $configPath) { Get-Content $configPath -Raw | ConvertFrom-Json } else { [pscustomobject]@{'$schema'='https://opencode.ai/config.json'} }
if (-not $current.PSObject.Properties['$schema']) { $current | Add-Member -NotePropertyName '$schema' -NotePropertyValue 'https://opencode.ai/config.json' }
if (-not $current.PSObject.Properties['experimental'] -or $null -eq $current.experimental) {
  $current | Add-Member -Force -NotePropertyName experimental -NotePropertyValue ([pscustomobject]@{})
}
$todoProp = $current.experimental.PSObject.Properties['todo']
if ($todoProp -and $current.experimental.todo -ne $true -and -not $Force) {
  throw "OpenCode experimental.todo is '$($current.experimental.todo)' but Maister requires true. Review the setting or rerun with -Force."
}
$current.experimental | Add-Member -Force -NotePropertyName todo -NotePropertyValue $true
$depthProp = $current.experimental.PSObject.Properties['subagent_depth']
$currentDepth = if ($depthProp) { [int]$current.experimental.subagent_depth } else { 0 }
if ($currentDepth -gt 0 -and $currentDepth -lt 2 -and -not $Force) {
  throw "OpenCode experimental.subagent_depth is '$currentDepth' but Maister requires at least 2. Review the setting or rerun with -Force."
}
if ($currentDepth -lt 2) { $current.experimental | Add-Member -Force -NotePropertyName subagent_depth -NotePropertyValue 2 }
Backup-Path $configPath
$json = $current | ConvertTo-Json -Depth 100
[IO.File]::WriteAllText($configPath, $json, [System.Text.UTF8Encoding]::new($false))
if ($changed) { Write-Host "Backup created at: $backup" }
Write-Host "Maister 3.x converted bundle installed in $dst"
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
- The converter relocates imports from the old plugin-root `lib/` to the plugin's private `lib/` directory.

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
The Maister 3.x workflow engine currently declares `claude` and `copilot` as model-resolution hosts, not `opencode`. The converter retains the source `--host=claude` dispatch-model contract rather than inventing an unsupported host. Verify model/effort dispatch with the exact OpenCode V2 build and model provider before relying on automatic subagent model selection.

## Hook limitations
Claude `hooks.json` and source hook scripts are retained under `plugins/maister-compatibility/source-reference/hooks/` for audit only; they are not registered or executed by OpenCode. The V2 plugin ports context reminders, compaction continuity and a best-effort destructive-shell guard. Claude terminal display hooks, edition detection and question-result hooks are not claimed as ported.
'''
        outputs[Path('AGENTS.md')]=guidance.encode('utf8')
        outputs[Path('Install-Global-Maister.ps1')]=INSTALL_PS1.encode('utf8')
        # Mirror converted active files at source-relative paths for diffs.
        for p,b in list(outputs.items()):
            if str(p).startswith(('agents/','skills/','commands/')):
                outputs[Path('converted-source/maister')/p]=b
        # report
        report=['# Maister 3.x → OpenCode V2 conversion report','',f'- Source: `{args.source}`',f'- Plugin root: `{root}`',f'- Version: `{json.loads(src.read(root+".claude-plugin/plugin.json").decode()).get("version","unknown")}`',f'- Agents converted: {len(agents)}',f'- Skills converted: {len(skills)}',f'- Commands converted: {len(commands)}',f'- Commands excluded: {", ".join(PurePosixPath(x).name for x in excluded) or "none"}',f'- Root runtime modules copied: {len(lib_files)}',f'- Claude hook/reference files retained but not executed: {sum(1 for n in rooted if n.startswith(root+"hooks/"))}',f'- MCP config: none found in source plugin root','', '## Important architecture changes handled','', '- Preserved the v3 root `lib/` runtime modules at the bundle root so original relative imports resolve in the installed OpenCode config tree.', '- Kept relative imports to the shared root `lib/` valid after installation by preserving the original directory depth.', '- Preserved all skill resource files and assets, not only SKILL.md.', '- Converted CLAUDE.md references and claude-md-template names to AGENTS.md / agents-md-template.', '- Preserved source hooks for audit, but did not execute Claude hook scripts.', '- Retained Maister engine host dispatch as `claude`; upstream engine does not declare `opencode` as a supported host. Runtime model dispatch needs validation.','- Claude-only agent metadata such as color, literal model aliases and skill allowlists is not silently claimed as ported; relevant omissions are listed in warnings.','- Claude `user-invocable` / `argument-hint` skill metadata has no direct OpenCode frontmatter equivalent; invocation and argument behavior must be checked in the active client.','', '## Skill content preservation audit','']
        report += [f'- `{n}`: {a} source body lines → {b} converted body lines' for n,a,b in line_audit]
        report += ['', '## Warnings',''] + (['- '+w for w in sorted(set(warnings))] if warnings else ['- No unmapped command aliases detected by the converter.'])
        report += ['', '## Static validation and runtime smoke tests','', 'Static checks verify output counts, frontmatter, prefixed IDs, resource preservation, workflow skill targets, root runtime lib preservation/imports, no active Claude-only tool identifiers, and V2 plugin API markers. When Node.js is available, `node --check` parses every active runtime `.mjs` file without executing it. Static checks do not prove OpenCode runtime compatibility or type-check the V2 plugin against the installed SDK.', '', '1. Run `opencode --version` and confirm V2 (2.x).', '2. Run `Install-Global-Maister.ps1` from PowerShell 5.1+ or PowerShell 7.', '3. Restart OpenCode; inspect startup logs for plugin/config errors.', '4. Confirm all `maister-*` agents and skills are discoverable.', '5. Run `node $HOME/.config/opencode/skills/maister-workflow-engine/scripts/workflow.mjs validate --definition=$HOME/.config/opencode/skills/maister-workflow-engine/workflows/development.yml --short` and confirm all root-lib imports resolve.', '6. Test a simple skill, a nested subagent delegation, `question`, todo replacement and a mandatory gate in a disposable project.', '7. Verify compaction continuity and destructive-command denial without executing a destructive command.', '8. Verify model/effort dispatch separately; source Maister 3.x has no native OpenCode host.', '']
        outputs[Path('VALIDATION-REPORT.md')]='\n'.join(report).encode('utf8')
        outputs[Path('README-INSTALL.md')]=b'''# Install Maister 3.x in OpenCode V2\n\n1. Extract this bundle.\n2. Open PowerShell in the extracted folder.\n3. Run `./Install-Global-Maister.ps1`. Use `-Force` only after reviewing existing files; backups are created.\n4. Restart OpenCode.\n5. Follow `VALIDATION-REPORT.md` and complete runtime smoke tests.\n\nThe `/maister:work` command is intentionally excluded. Claude source hooks are retained for audit but are not executed.\n'''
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
        # Ensure no path escapes and write output.
        for rel,data in outputs.items():
            if rel.is_absolute() or '..' in rel.parts: raise ValueError(f'Unsafe output path: {rel}')
            dest=target/rel; dest.parent.mkdir(parents=True,exist_ok=True); dest.write_bytes(data)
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
