#!/usr/bin/env node
// 公開対象だけを .deploy/ に集めて Cloudflare Pages へ送る。
// 認証は掛けていない（URL を知っている人だけが見る想定）。
// 検索避けは index.html の meta robots と _headers の X-Robots-Tag。
//
// シェルに依存しないよう Node で書いてある（Mac / Windows 共通）。
//   node tools/deploy.js

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, '.deploy');

const FILES = ['index.html', '_headers'];
const DIRS = ['assets', 'data'];

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
FILES.forEach((f) => fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f)));
DIRS.forEach((d) => fs.cpSync(path.join(ROOT, d), path.join(OUT, d), { recursive: true }));

// IPv6 の経路が無い環境だと wrangler（Node）が IPv6 を掴んで fetch failed になる。
// 明示的に IPv4 を先に使い、Happy Eyeballs も切っておく。
const NODE_OPTIONS = ['--dns-result-order=ipv4first', '--no-network-family-autoselection',
  process.env.NODE_OPTIONS].filter(Boolean).join(' ');

// Windows の npx は npx.cmd なので shell 経由で起動する
const r = spawnSync(
  'npx',
  ['wrangler', 'pages', 'deploy', '--project-name', 'premier-league-2627', '--branch', 'main'],
  { cwd: ROOT, stdio: 'inherit', shell: true, env: { ...process.env, NODE_OPTIONS } },
);
process.exit(r.status == null ? 1 : r.status);
