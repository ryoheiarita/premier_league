#!/usr/bin/env node
// プレミアリーグ公式API（footballapi.pulselive.com）から試合結果・スタメン・スタッツを取り込む。
//
//   node tools/fetch-matches.js            差分だけ取り込んで data/ を更新
//   node tools/fetch-matches.js --all      全試合を強制的に取り直す
//   node tools/fetch-matches.js --watch    常駐して「試合前・開始・ハーフタイム・終了」を自動反映
//   node tools/fetch-matches.js --watch --deploy   反映のたびに tools/deploy.js も実行
//
// 常駐（--watch --deploy）は Windows 側の PC で動かす運用。詳細は README。
//
// 出力:
//   data/results.js           全試合のスコア・進行状況の索引（軽いので常時読み込む）
//   data/matches/<id>.json    1試合ぶんの詳細（スタメン・サブ・スタッツ・イベント）。マッチページで都度取得

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// IPv6 の経路が無い環境だと、Node の fetch が IPv6 アドレスを掴んだまま
// ETIMEDOUT で固まる（curl -6 が即失敗する環境で再現）。
// IPv4 を先に引き、Happy Eyeballs も切って必ず IPv4 で繋ぐ。
require('dns').setDefaultResultOrder('ipv4first');
require('net').setDefaultAutoSelectFamily(false);

const ROOT = path.resolve(__dirname, '..');
const OUT_INDEX = path.join(ROOT, 'data/results.js');
const OUT_DIR = path.join(ROOT, 'data/matches');

const API = 'https://footballapi.pulselive.com/football';
const COMP = 1;          // Premier League
const SEASON = 841;      // 2026/27
const HEADERS = {
  Origin: 'https://www.premierleague.com',
  Referer: 'https://www.premierleague.com/',
  'User-Agent': 'Mozilla/5.0',
};

// スタメンは概ねキックオフの1時間前に出る。少し早めから見張る
const PRE_MIN = 75;
// 試合が終わってからもスタッツが確定するまで少し追う
const POST_MIN = 30;
const MIN = 60 * 1000;

// 取得間隔
const LIVE_POLL = 1 * MIN;    // 進行中
const PRE_POLL = 5 * MIN;     // キックオフ待ち
const RETRY_POLL = 20 * 1000; // 取得に失敗したとき

// デプロイの間引き。スコア・状態（未開催→進行中→終了）・出来事（得点/カード/交代）が
// 動いたときは即、それ以外（時計やスタッツだけの更新）はこの間隔を空ける。
//   Pages の「月500」はGit連携のCIビルドに対する制限で、deploy.js の Direct Upload
//   （wrangler pages deploy）は現状そこに計上されないため、枠のための我慢は不要。
//   ただし将来 Direct Upload 側にも別枠が来る可能性はあるので、無闇には打たない。
// 環境変数 PL_DEPLOY_GAP_MIN で分単位で変えられる。0 にすると毎回デプロイする。
const DEPLOY_GAP = (Number(process.env.PL_DEPLOY_GAP_MIN) || 3) * MIN;

const args = process.argv.slice(2);
const has = (f) => args.includes(f);

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* ---------- API ---------- */

async function api(url, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetch(url, { headers: HEADERS });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // 途中で切れたレスポンスが来ることがあるので、本文を見てから parse する
      const text = await res.text();
      if (!text) throw new Error('空のレスポンス');
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(`JSONとして読めない（${text.length}バイト）`);
      }
    } catch (e) {
      if (i >= tries) throw new Error(`${url} — ${e.message}`);
      await new Promise((r) => setTimeout(r, 900 * i));
    }
  }
}

// 全380試合の一覧（節・キックオフ・スコア・進行状況）
async function listFixtures() {
  const out = [];
  for (let page = 0; ; page++) {
    const d = await api(`${API}/fixtures?comps=${COMP}&compSeasons=${SEASON}`
      + `&page=${page}&pageSize=100&sort=asc&statuses=U,L,C`);
    out.push(...d.content);
    if (page + 1 >= d.pageInfo.numPages) break;
  }
  return out;
}

/* ---------- 変換 ---------- */

const abbrOf = (t) => t.team.club.abbr;
const num = (v) => (typeof v === 'number' ? v : null);

// マッチページに出す基本スタッツだけ拾う（公式APIは1試合で130項目返してくる）
const STATS = [
  'possession_percentage', 'total_scoring_att', 'ontarget_scoring_att', 'blocked_scoring_att',
  'total_pass', 'accurate_pass', 'total_cross', 'accurate_cross', 'corner_taken',
  'total_offside', 'fk_foul_lost', 'total_yel_card', 'total_red_card',
  'total_tackle', 'won_tackle', 'interception', 'total_clearance', 'saves',
  'duel_won', 'duel_lost', 'aerial_won', 'aerial_lost', 'touches', 'touches_in_opp_box',
  'big_chance_created', 'big_chance_missed', 'expected_goals',
];

function pickStats(entry) {
  if (!entry || !entry.M) return null;
  const out = {};
  for (const s of entry.M) if (STATS.includes(s.name)) out[s.name] = s.value;
  return Object.keys(out).length ? out : null;
}

const personRow = (p) => {
  const n = p.nationalTeam || {};
  const row = { no: p.matchShirtNumber, name: p.name.display, pos: p.matchPosition };
  if (n.isoCode) row.iso = n.isoCode;
  if (n.country) row.country = n.country;
  if (p.captain) row.c = true;
  return row;
};

function teamList(tl) {
  const byId = new Map();
  for (const p of [...tl.lineup, ...tl.substitutes]) byId.set(p.id, p);
  const rows = (tl.formation && tl.formation.players ? tl.formation.players : [])
    .map((row) => row.map((id) => (byId.get(id) || {}).matchShirtNumber).filter((n) => n != null));
  return {
    formation: tl.formation ? tl.formation.label : null,
    rows,                                   // フォーメーションの列ごとの背番号（GK → 前線）
    xi: tl.lineup.map(personRow),
    subs: tl.substitutes.map(personRow),
  };
}

// 得点・カード・交代。personId → 背番号+名前、teamId → クラブ略称 に解決しておく
function events(fx, whoById, abbrByTeamId) {
  const raw = [];
  for (const e of fx.events || []) {
    if (!['G', 'O', 'P', 'B', 'S'].includes(e.type)) continue;
    const who = whoById.get(e.personId);
    const other = whoById.get(e.assistId);
    raw.push({
      min: e.clock ? e.clock.label.split("'")[0] : null,
      type: e.type,
      kind: e.description || null,          // B なら 'Y' / 'R'、S なら 'ON' / 'OFF'
      team: abbrByTeamId.get(String(e.teamId)) || null,
      player: who ? who.name.display : null,
      no: who ? who.matchShirtNumber : null,
      other: other ? other.name.display : null,
      otherNo: other ? other.matchShirtNumber : null,
      score: e.score ? [e.score.homeScore, e.score.awayScore] : null,
    });
  }

  // 交代は ON と OFF が別イベントで届くので、続けて並ぶ同チームの組を1行にまとめる
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const e = raw[i];
    if (e.type !== 'S' || e.kind !== 'ON') { out.push(e); continue; }
    const j = raw.findIndex((o, k) => k > i && o.type === 'S' && o.kind === 'OFF' && o.team === e.team);
    if (j < 0) { out.push(e); continue; }
    const off = raw.splice(j, 1)[0];
    out.push({ ...e, kind: null, other: off.player, otherNo: off.no });
  }
  return out;
}

async function buildDetail(fx) {
  const detail = await api(`${API}/fixtures/${fx.id}`);
  let stats = null;
  try {
    stats = (await api(`${API}/stats/match/${fx.id}`)).data;
  } catch (e) {
    log('  stats 取得失敗', fx.id, e.message);
  }

  const [home, away] = detail.teams;
  const abbrByTeamId = new Map(detail.teams.map((t) => [String(t.team.id), abbrOf(t)]));

  const whoById = new Map();
  for (const tl of detail.teamLists || []) {
    for (const p of [...tl.lineup, ...tl.substitutes]) whoById.set(p.id, p);
  }

  const lineups = {};
  for (const tl of detail.teamLists || []) {
    const abbr = abbrByTeamId.get(String(tl.teamId));
    if (abbr) lineups[abbr] = teamList(tl);
  }

  const teamStats = {};
  for (const [teamId, entry] of Object.entries(stats || {})) {
    const abbr = abbrByTeamId.get(String(teamId));
    const picked = pickStats(entry);
    if (abbr && picked) teamStats[abbr] = picked;
  }

  const officials = (detail.matchOfficials || [])
    .filter((o) => o.role === 'MAIN')
    .map((o) => (o.name && o.name.display) || o.name);

  return {
    id: fx.id,
    mw: fx.gameweek.gameweek,
    home: abbrOf(home),
    away: abbrOf(away),
    status: detail.status,
    phase: detail.phase != null ? String(detail.phase) : null,
    clock: detail.clock ? detail.clock.label : null,
    score: [num(home.score), num(away.score)],
    ht: detail.halfTimeScore ? [detail.halfTimeScore.homeScore, detail.halfTimeScore.awayScore] : null,
    kickoff: detail.kickoff ? detail.kickoff.millis : null,
    ground: detail.ground ? detail.ground.name : null,
    attendance: detail.attendance || null,
    referee: officials[0] || null,
    lineups,
    stats: Object.keys(teamStats).length ? teamStats : null,
    events: events(detail, whoById, abbrByTeamId),
    updated: Date.now(),
  };
}

/* ---------- 索引 ---------- */

const evalFile = (p, name) => new Function(fs.readFileSync(p, 'utf8') + `\nreturn ${name};`)();

const readIndex = () => {
  try { return evalFile(OUT_INDEX, 'RESULTS'); } catch { return {}; }
};

const keyOf = (mw, home, away) => `${mw}|${home}|${away}`;

// 索引に載せる布陣。詳細ファイルがあればそこから読む
function formationsOf(id, home, away) {
  const file = path.join(OUT_DIR, `${id}.json`);
  if (!fs.existsSync(file)) return [null, null];
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    const get = (abbr) => ((d.lineups || {})[abbr] || {}).formation || null;
    return [get(home), get(away)];
  } catch {
    return [null, null];
  }
}

function writeIndex(index) {
  const keys = Object.keys(index).sort((a, b) => {
    const [ma] = a.split('|'), [mb] = b.split('|');
    return Number(ma) - Number(mb) || a.localeCompare(b);
  });
  const body = keys.map((k) => `  '${k}': ${JSON.stringify(index[k])},`).join('\n');
  const src = `// 全試合のスコアと進行状況の索引。tools/fetch-matches.js が生成する（手で編集しない）
// キー: '節|ホーム|アウェイ'
// 値  : [試合ID, 状態(U=未開催 / L=進行中 / C=終了), ホーム得点, アウェイ得点, 時計表示, 進行フェーズ,
//        ホームの布陣, アウェイの布陣] ※布陣は判明したときだけ付く
// 生成: ${new Date().toISOString()}

const RESULTS = {
${body}
};
`;
  fs.writeFileSync(OUT_INDEX, src);
}

/* ---------- 1回ぶんの取り込み ---------- */

async function runOnce() {
  const now = Date.now();
  const fixtures = await listFixtures();
  const index = readIndex();
  let changed = 0;
  let important = false;

  for (const fx of fixtures) {
    const home = abbrOf(fx.teams[0]);
    const away = abbrOf(fx.teams[1]);
    const k = keyOf(fx.gameweek.gameweek, home, away);
    const prev = index[k] || null;
    const ko = fx.kickoff ? fx.kickoff.millis : null;
    const file = path.join(OUT_DIR, `${fx.id}.json`);
    const hasFile = fs.existsSync(file);

    // 詳細を取りに行くか判定する
    const nearKickoff = ko != null && now >= ko - PRE_MIN * MIN && now <= ko + POST_MIN * MIN;
    let want = false;
    if (has('--all')) want = fx.status !== 'U' || nearKickoff;
    else if (fx.status === 'L') want = true;                       // 進行中は毎回
    else if (fx.status === 'C') want = !hasFile || !prev || prev[1] !== 'C';
    else if (fx.status === 'U') want = nearKickoff;                // 試合前のメンバー発表

    if (want) {
      try {
        const detail = await buildDetail(fx);
        const before = hasFile ? fs.readFileSync(file, 'utf8') : '';
        const after = JSON.stringify(detail, null, 1);
        // updated だけの差分では書き換えない
        const strip = (s) => s.replace(/"updated": \d+/, '');
        if (strip(before) !== strip(after)) {
          // 得点・カード・交代が増えたらすぐ出したい更新とみなす。
          // 時計やスタッツだけの更新とは扱いを分ける
          let prevEvents = 0;
          try { prevEvents = (JSON.parse(before).events || []).length; } catch { prevEvents = 0; }
          if ((detail.events || []).length > prevEvents) important = true;

          fs.writeFileSync(file, after);
          changed++;
          const xi = Object.values(detail.lineups).map((l) => l.xi.length).join('/');
          log(`  更新 ${k} ${detail.score[0] ?? '-'}-${detail.score[1] ?? '-'} `
            + `[${detail.status}${detail.clock ? ' ' + detail.clock : ''}] XI ${xi || 'なし'}`);
        }
      } catch (e) {
        log('  失敗', k, e.message);
      }
    }

    const row = [
      fx.id,
      fx.status,
      num(fx.teams[0].score),
      num(fx.teams[1].score),
      fx.clock ? fx.clock.label : null,
      fx.phase != null ? String(fx.phase) : null,
    ];
    // 布陣は判明した試合だけ。未開催の行を無駄に太らせない
    const [fH, fA] = formationsOf(fx.id, home, away);
    if (fH || fA) row.push(fH, fA);

    if (!prev || JSON.stringify(prev) !== JSON.stringify(row)) {
      // 状態（未開催→進行中→終了）とスコアが動いたときだけ「すぐ出したい更新」とみなす
      if (!prev || prev[1] !== row[1] || prev[2] !== row[2] || prev[3] !== row[3]) important = true;
      index[k] = row;
      changed++;
    }
  }

  if (changed) writeIndex(index);
  return { changed, important, fixtures };
}

/* ---------- 次に見るべき時刻 ---------- */

// 「試合前・開始・ハーフタイム・終了」はキックオフ前後の窓を見ていれば全部拾える。
//   進行中           … 1分（得点・カード・交代をその場で拾う）
//   キックオフ待ち   … 5分（動くのはメンバー発表だけなので細かく見ても意味がない）
//   試合が無い時間帯 … 次の窓の頭まで（最長60分）
function nextDelay(fixtures) {
  const now = Date.now();
  if (fixtures.some((f) => f.status === 'L')) return LIVE_POLL;

  let soonest = Infinity;
  for (const f of fixtures) {
    if (f.status !== 'U' || !f.kickoff) continue;
    const start = f.kickoff.millis - PRE_MIN * MIN;
    if (start > now) soonest = Math.min(soonest, start);
    else if (f.kickoff.millis + (POST_MIN + 130) * MIN > now) return PRE_POLL; // 窓の中
  }
  if (soonest === Infinity) return 60 * MIN;
  return Math.max(MIN, Math.min(soonest - now, 60 * MIN));
}

/* ---------- main ---------- */

let lastDeploy = 0;
let failStreak = 0;

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  for (;;) {
    let fixtures = [];
    let failed = false;
    try {
      const r = await runOnce();
      fixtures = r.fixtures;
      if (r.changed) {
        log(`${r.changed} 件反映${r.important ? '（スコア・状態・出来事が変化）' : ''}`);
        const due = r.important || Date.now() - lastDeploy >= DEPLOY_GAP;
        if (has('--deploy') && due) {
          try {
            // シェルを介さず Node で直接叩く（Windows は .sh を実行できないため）
            execFileSync(process.execPath, [path.join(ROOT, 'tools/deploy.js')],
              { cwd: ROOT, stdio: 'inherit' });
            lastDeploy = Date.now();
          } catch (e) {
            log('デプロイ失敗', e.message);
          }
        } else if (has('--deploy')) {
          log(`デプロイは見送り（前回から ${Math.round((Date.now() - lastDeploy) / MIN)} 分）`);
        }
      } else {
        log('変更なし');
      }
    } catch (e) {
      failed = true;
      log('取り込み失敗', e.message);
    }

    if (!has('--watch')) return;
    // 失敗したときの fixtures は空。そのまま間隔を計算すると
    // 「進行中の試合なし」と誤判定して長時間眠ってしまうので、短く刻んで再挑戦する
    failStreak = failed ? failStreak + 1 : 0;
    // 連続で落ちるときは少しずつ間隔を伸ばす（最大2分）
    const wait = failed
      ? Math.min(RETRY_POLL * Math.min(failStreak, 6), 2 * MIN)
      : nextDelay(fixtures);
    log(failed
      ? `取得に失敗したので ${Math.round(wait / 1000)} 秒後に再挑戦（連続 ${failStreak} 回）`
      : `次の確認まで ${Math.round(wait / MIN)} 分`);
    await new Promise((r) => setTimeout(r, wait));
  }
}

main().catch((e) => { console.error(e); process.exit(1); });
