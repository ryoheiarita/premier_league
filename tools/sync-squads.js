#!/usr/bin/env node
// premierleague.com の公式APIから現在のスクワッドを取り込んで data/teams.js を更新する。
// 移籍で入れ替わった選手（加入・退団）と背番号の変更を拾うのが目的。
//
//   node tools/sync-squads.js            差分を表示するだけ（ファイルは書き換えない）
//   node tools/sync-squads.js --write    data/teams.js を書き換える
//   node tools/sync-squads.js --write --photos --meta
//                                        写真コード・生年月日も追記する
//
// 日本語表記（data/names-ja.js）と過去所属クラブは自動で埋められないので、
// 足りないぶんは最後にまとめて出力する。手で足すこと。

const fs = require('fs');
const path = require('path');

// IPv6 の経路が無い環境だと、Node の fetch が IPv6 アドレスを掴んだまま
// ETIMEDOUT で固まる（curl -6 が即失敗する環境で再現）。
// IPv4 を先に引き、Happy Eyeballs も切って必ず IPv4 で繋ぐ。
require('dns').setDefaultResultOrder('ipv4first');
require('net').setDefaultAutoSelectFamily(false);

const ROOT = path.resolve(__dirname, '..');
const API = 'https://footballapi.pulselive.com/football';
const SEASON = 841;
const HEADERS = {
  Origin: 'https://www.premierleague.com',
  Referer: 'https://www.premierleague.com/',
  'User-Agent': 'Mozilla/5.0',
};

const args = process.argv.slice(2);
const has = (f) => args.includes(f);

const evalFile = (p, name) => new Function(fs.readFileSync(path.join(ROOT, p), 'utf8') + `\nreturn ${name};`)();

const TEAMS = evalFile('data/teams.js', 'TEAMS');
const NAME_JA = evalFile('data/names-ja.js', 'NAME_JA');
const PHOTOS = evalFile('data/photos.js', 'PLAYER_PHOTO');
const META = evalFile('data/players-meta.js', 'PLAYER_META');
const NATION_ISO2 = evalFile('data/nations.js', 'NATION_ISO2');

const POS = { G: 'GK', D: 'DF', M: 'MF', F: 'FW' };
const POS_ORDER = { GK: 0, DF: 1, MF: 2, FW: 3 };

// 公式APIは一部の選手名から発音記号を落としてくる（Đorđe Petrović → Djordje Petrovic）。
// 同じ選手を「退団＋加入」と誤判定しないよう、比較用のキーに正規化する。
const FOLD = { đ: 'd', Đ: 'd', ø: 'o', Ø: 'o', ł: 'l', Ł: 'l', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe' };
const norm = (s) => s.normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[đĐøØłŁıßæœ]/g, (c) => FOLD[c] || c)
  .toLowerCase()
  .replace(/[^a-z ]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// 表記ゆれの吸収。公式APIは登録名の省略や翻字ゆれもあるので、
// 選手コードで同定できない分はここで拾う（拾った組はレポートに出す）。
const lev = (a, b) => {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1,
        d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return d[a.length][b.length];
};

const startsLike = (a, b) => a === b || a.startsWith(b) || b.startsWith(a);

// 「Reinildo」と「Reinildo Mandava」、「Dan Ballard」と「Daniel Ballard」、
// 「Yarmoliuk」と「Yarmolyuk」あたりを同じ選手とみなす
function sameGuy(a, b) {
  const ta = a.split(' ');
  const tb = b.split(' ');
  const short = ta.length <= tb.length ? ta : tb;
  const long = ta.length <= tb.length ? tb : ta;
  // 短いほうの語がすべて長いほうに（前方一致で）含まれる
  if (short.every((w) => long.some((v) => startsLike(v, w)))) return true;
  // 名の頭が一致していて、姓の綴りが2文字以内の違い
  return startsLike(ta[0], tb[0]) && lev(ta[ta.length - 1], tb[tb.length - 1]) <= 2;
}

// 公式APIのスクワッドに紛れ込んでいる、明らかに別カテゴリの登録。
// 見つけたらここに足す（理由をコメントで残すこと）。
const EXCLUDE = new Set([
  'Natalia Ramos',   // リヴァプール。女子チームの選手が男子のスクワッドに混ざっている
]);

async function api(url, tries = 3) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (i >= tries) throw new Error(`${url} — ${e.message}`);
      await new Promise((r) => setTimeout(r, 700 * i));
    }
  }
}

const iso = (code) => NATION_ISO2[code] || code;

// JSの文字列リテラルに落とす（クラブ名にアポストロフィが入ることがある）
const q = (v) => (v.includes("'") ? JSON.stringify(v) : `'${v}'`);

async function main() {
  const teamsRes = await api(`${API}/compseasons/${SEASON}/teams`);
  const list = Array.isArray(teamsRes) ? teamsRes : teamsRes.content;
  const idByAbbr = Object.fromEntries(list.map((t) => [t.club.abbr, t.id]));

  const report = { added: [], gone: [], renum: [], noJa: [], noPhoto: [], brokenXi: [], fuzzy: [], dupNo: [] };
  const photoAdd = [];
  const metaAdd = [];
  let src = fs.readFileSync(path.join(ROOT, 'data/teams.js'), 'utf8');

  for (const team of TEAMS) {
    const teamId = idByAbbr[team.id];
    if (!teamId) { console.log(`  ${team.id} は公式APIに見つからない`); continue; }

    const staff = await api(`${API}/teams/${teamId}/compseasons/${SEASON}/staff?compSeasons=${SEASON}&altIds=true&pageSize=100`);
    const players = staff.players || [];

    const oldByNorm = new Map(team.squad.map((r) => [norm(r[1]), r]));
    // 写真コード（FPLの選手コード）でも同定できるようにしておく
    const oldByCode = new Map();
    team.squad.forEach((r) => {
      const ph = PHOTOS[r[1]];
      if (Array.isArray(ph) && typeof ph[0] === 'number') oldByCode.set(ph[0], r);
    });

    const used = new Set();
    const rows = players.filter((p) => !EXCLUDE.has(p.name.display)).map((p) => {
      const apiName = p.name.display;
      const no = p.info.shirtNum != null ? p.info.shirtNum : null;
      const pos = POS[p.info.position] || 'MF';
      const nat = iso((p.nationalTeam || {}).isoCode || '');
      const opta = (p.altIds || {}).opta;
      const code = opta ? Number(String(opta).replace(/^p/, '')) : null;

      // 既存の選手かどうかは 選手コード → 正規化した名前 → 表記ゆれ の順で見る
      let old = (code != null && oldByCode.get(code)) || oldByNorm.get(norm(apiName)) || null;
      if (!old) {
        const cand = team.squad.filter((r) => !used.has(r[1]) && sameGuy(norm(r[1]), norm(apiName)));
        if (cand.length === 1) {
          old = cand[0];
          report.fuzzy.push(`${team.id} ${old[1]} ≒ ${apiName}`);
        }
      }
      if (old) used.add(old[1]);

      // 名前は既存のものを優先する。公式APIより Wikipedia 由来の表記のほうが
      // 発音記号まで正確なことが多いため（Petrović / Kadıoğlu など）
      const name = old ? old[1] : apiName;
      const prev = old ? old[4] : '';

      if (!old) report.added.push(`${team.id} #${no ?? '–'} ${name} (${pos}/${nat})`);
      else if (old[0] !== no) report.renum.push(`${team.id} ${name}: ${old[0]} → ${no ?? '–'}`);

      if (!NAME_JA[name]) report.noJa.push(`  '${name.replace(/'/g, "\\'")}': '',   // ${team.ja} ${pos} ${nat}`);

      if (!PHOTOS[name] && code != null) {
        report.noPhoto.push(`${team.id} ${name}`);
        photoAdd.push(`  '${name.replace(/'/g, "\\'")}': [${code}],`);
      }
      const born = p.birth && p.birth.date ? new Date(p.birth.date.millis).toISOString().slice(0, 10) : null;
      if (!META[name] && born) metaAdd.push(`  ${JSON.stringify(name)}: ['${born}', null],`);

      return [no, name, pos, nat, prev];
    });

    team.squad.forEach((r) => { if (!used.has(r[1])) report.gone.push(`${team.id} ${r[1]}`); });

    // GK → DF → MF → FW、同じポジション内は背番号順（未定は末尾）
    rows.sort((a, b) => POS_ORDER[a[2]] - POS_ORDER[b[2]] || (a[0] ?? 999) - (b[0] ?? 999));

    const nums = new Set(rows.map((r) => r[0]));
    (team.xi || []).forEach((n) => {
      if (!nums.has(n)) report.brokenXi.push(`${team.id} xi の背番号 ${n} が在籍していない`);
    });

    // 公式の登録では同じ番号が2人にまたがることがある（退団予定の選手が残っている等）
    const seen = new Map();
    rows.forEach((r) => {
      if (r[0] == null) return;
      if (seen.has(r[0])) report.dupNo.push(`${team.id} #${r[0]} ${seen.get(r[0])} / ${r[1]}`);
      seen.set(r[0], r[1]);
    });

    // 該当クラブの squad ブロックだけ差し替える
    const body = rows.map((r) =>
      `      [${r[0] == null ? 'null' : r[0]}, ${q(r[1])}, '${r[2]}', '${r[3]}', ${q(r[4] || '')}],`).join('\n');
    const head = `    id: '${team.id}',`;
    const at = src.indexOf(head);
    if (at < 0) { console.log(`  ${team.id} のブロックが見つからない`); continue; }
    const s0 = src.indexOf('    squad: [', at);
    const s1 = src.indexOf('\n    ],', s0);
    src = src.slice(0, s0) + '    squad: [\n' + body + src.slice(s1);

    console.log(`${team.id} ${players.length}名`);
  }

  const out = (title, arr) => {
    if (!arr.length) return;
    console.log(`\n--- ${title} (${arr.length}) ---`);
    arr.forEach((l) => console.log(l));
  };
  out('表記ゆれとして同一人物にまとめた組', report.fuzzy);
  out('加入', report.added);
  out('退団', report.gone);
  out('背番号の変更', report.renum);
  out('予想スタメン(xi)が壊れたクラブ', report.brokenXi);
  out('背番号が重複している登録（描画時はポジションで選び分ける）', report.dupNo);
  out('カタカナ表記が無い選手 — data/names-ja.js に足す', report.noJa);

  if (has('--write')) {
    fs.writeFileSync(path.join(ROOT, 'data/teams.js'), src);
    console.log('\ndata/teams.js を更新した');

    if (has('--photos') && photoAdd.length) {
      // ファイル末尾ではなく PLAYER_PHOTO の閉じ括弧の直前に入れる
      // （このファイルには後ろに photoUrl / photoCredit も入っている）
      const p = path.join(ROOT, 'data/photos.js');
      let t = fs.readFileSync(p, 'utf8');
      const start = t.indexOf('const PLAYER_PHOTO = {');
      const i = t.indexOf('\n};', start);
      if (start < 0 || i < 0) throw new Error('data/photos.js の PLAYER_PHOTO を見つけられない');
      t = t.slice(0, i) + '\n\n  /* --- 公式APIのスクワッドから自動追加 --- */\n'
        + photoAdd.join('\n') + t.slice(i);
      fs.writeFileSync(p, t);
      console.log(`data/photos.js に ${photoAdd.length} 件追加した`);
    }
    if (has('--meta') && metaAdd.length) {
      const p = path.join(ROOT, 'data/players-meta.js');
      let t = fs.readFileSync(p, 'utf8');
      const i = t.lastIndexOf('};');
      t = t.slice(0, i) + metaAdd.join('\n') + '\n' + t.slice(i);
      fs.writeFileSync(p, t);
      console.log(`data/players-meta.js に ${metaAdd.length} 件追加した`);
    }
  } else {
    console.log('\n（--write を付けると data/teams.js を書き換えます）');
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
