#!/usr/bin/env bash
# Context size of the running Claude Code session = tokens sent with its last request,
# read from the session transcript on disk. Thresholds: CLAUDE.md, "Лимит контекста".
python3 - <<'PY'
import glob, json, os, sys
fs = sorted(glob.glob(os.path.expanduser('~/.claude/projects/*/*.jsonl')), key=os.path.getmtime)
if not fs:
    sys.exit('no transcript found')
for line in reversed(open(fs[-1], encoding='utf-8').read().splitlines()):
    try:
        d = json.loads(line)
    except ValueError:
        continue
    u = (d.get('message') or {}).get('usage') if d.get('type') == 'assistant' and not d.get('isSidechain') else None
    if u:
        n = u.get('input_tokens', 0) + u.get('cache_read_input_tokens', 0) + u.get('cache_creation_input_tokens', 0)
        verdict = 'OK' if n < 200_000 else 'WRAP UP: finish this step only (>=200k)' if n < 250_000 else 'STOP: handoff, report, stop (>=250k)'
        print(f'context {n} tokens: {verdict}')
        break
else:
    sys.exit('no usage in transcript yet')
PY
