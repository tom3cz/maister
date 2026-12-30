#!/bin/bash
# setup.sh <new work folder outside any repository>: copies what the runs need. The hidden tests and the results stay here.
set -e; H=$(cd "$(dirname "$0")" && pwd); W=$1; [ -n "$W" ] && [ ! -e "$W" ] || { echo "usage: setup.sh <new folder>"; exit 2; }
mkdir -p "$W"/{task,tools,projects,evidence,iso,logs}; W=$(cd "$W" && pwd)
git -C "$W" rev-parse >/dev/null 2>&1 && { echo "$W is inside a repository"; exit 2; }
cp -r "$H/kit" "$W/kit"; cp -r "$H/task/project" "$H/task/ticket.md" "$W/task/"; cp -r "$H"/tools/openspec-{skills,project} "$W/tools/"
tar -xzf "$H/tools/maister3-3.1.0.tar.gz" -C "$W/tools"
npm install --silent --no-audit --no-fund --ignore-scripts --prefix "$W/tools/openspec-cli" @fission-ai/openspec@2.5.0
if [ -n "$SUPERPOWERS" ]; then git clone -q --depth 1 --branch "$SUPERPOWERS" https://github.com/obra/superpowers "$W/tools/superpowers"; fi
python3 - "$W" <<'P'
import json,os,shutil,sys
w=sys.argv[1]
for name,arm in json.load(open(w+'/kit/arms.json')).items():
    c=f'{w}/config-{name}/opencode'; os.makedirs(c+'/plugins')
    if arm.get('maister3'): shutil.copytree(w+'/tools/plugins/maister3',c+'/plugins/maister3')
    deny=[{"action":a,"resource":"*","effect":"deny"} for a in ("websearch","webfetch")]
    conf={"model":"claude-agent/haiku","small_model":"claude-agent/haiku","experimental":{"todo":True,"subagent_depth":2},"permissions":deny}
    if arm.get('plugins'): conf["plugins"]=[p.replace('$WORK',w) for p in arm['plugins']]
    json.dump(conf,open(c+'/opencode.json','w'),indent=1)
P
echo "ready: $W"
