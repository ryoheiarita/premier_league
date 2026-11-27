#!/usr/bin/env python3
"""FPL 公開API から終了済みの試合結果を取得して data/results.js を作り直し、
index.html のキャッシュ用クエリ (?v=) を更新する。

    python3 scripts/update_results.py
"""
import datetime
import json
import pathlib
import re
import sys
import time

sys.stdout.reconfigure(encoding='utf-8')
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
API = 'https://fantasy.premierleague.com/api/'


def get(path):
    req = urllib.request.Request(API + path, headers={'User-Agent': 'football-search-updater'})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def main():
    teams = {t['id']: t['short_name'] for t in get('bootstrap-static/')['teams']}
    known = set(re.findall(r"id: '([A-Z]{3})'", (ROOT / 'data/teams.js').read_text(encoding='utf-8')))
    if set(teams.values()) != known:
        raise SystemExit(f'クラブ略称が teams.js と一致しない: {set(teams.values()) ^ known}')

    fin = [f for f in get('fixtures/') if f['finished'] or f['finished_provisional']]
    fin.sort(key=lambda f: (f['event'] or 0, f['kickoff_time']))
    last = max(f['kickoff_time'] for f in fin)[:10] if fin else '-'

    lines = [
        '// プレミアリーグ 2026-27 試合結果（終了した試合のみ）',
        "// キー: 'ホーム-アウェイ' → [ホーム得点, アウェイ得点]",
        f'// 出典: Fantasy Premier League 公開API / 最新試合日 {last} / 取得 {datetime.date.today()} / {len(fin)}試合',
        '// 更新: python3 scripts/update_results.py',
        '',
        'const RESULTS = {',
    ]
    for f in fin:
        lines.append(f"  '{teams[f['team_h']]}-{teams[f['team_a']]}': [{f['team_h_score']}, {f['team_a_score']}],")
    lines += ['};', '']
    out = ROOT / 'data/results.js'
    new = '\n'.join(lines)
    old = out.read_text(encoding='utf-8') if out.exists() else ''
    strip = lambda s: re.sub(r'/ 取得 [\d-]+ ', '', s)
    if strip(old) == strip(new):
        print(f'変更なし ({len(fin)}試合, 最新 {last})')
        return
    out.write_text(new, encoding='utf-8', newline='\n')

    idx = ROOT / 'index.html'
    html = re.sub(r'\?v=\d+', f'?v={int(time.time())}', idx.read_text(encoding='utf-8'))
    idx.write_text(html, encoding='utf-8', newline='\n')
    print(f'更新: {len(fin)}試合, 最新 {last}')


if __name__ == '__main__':
    main()
