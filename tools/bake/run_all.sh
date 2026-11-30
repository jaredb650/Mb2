#!/bin/sh
# Re-bake every character atlas. usage: tools/bake/run_all.sh /path/to/MindlessBrawler [qa-dir]
cd "$(dirname "$0")/../.." || exit 1
node tools/bake/export_moves.js || exit 1
# generated animations: rebuild their sheets from the clips (tools/gen)
for j in tools/gen/jobs/*.json; do [ -f "$j" ] && python3 tools/gen/gen.py cut "$(basename "$j" .json)" >/dev/null; done
if [ -n "$2" ]; then python3 -u tools/bake/bake.py --src "$1" --qa "$2"; else python3 -u tools/bake/bake.py --src "$1"; fi
