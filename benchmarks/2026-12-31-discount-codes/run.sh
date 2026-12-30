#!/bin/bash
# run.sh <work folder> <minutes per run> <run id>... : a run id is <arm>-<number>, such as superpowers-1. All named runs go at the same time; use at most 4.
W=$(cd "$1" && pwd); M=$2; shift 2; cd "$W/kit"
for r in "$@"; do timeout $((M * 60 + 300)) node bench.mjs "$r" "${r%-*}" "$M" > "$W/logs/$r.log" 2>&1 & sleep 1; done; wait
