/* ===========================================================
   Premier League 2026-27 — Formation Viewer
   =========================================================== */

const byId = Object.fromEntries(TEAMS.map((t) => [t.id, t]));

/* ---------- helpers ---------- */

const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};

const nat = (code) => NATIONS[code] || [code, '🏳️'];

/* ---------- 表記ゆれを吸収した名前の突き合わせ ---------- */

// 公式APIの試合データは一部の名前から発音記号を落としてくる
// （Đorđe Petrović → Djordje Petrovic）。データ側は Wikipedia 由来の正確な表記を
// 残したいので、引くときだけ正規化したキーでも探せるようにする。
const FOLD = { đ: 'd', ø: 'o', ł: 'l', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe' };

const normName = (s) => String(s || '').normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .toLowerCase()
  .replace(/[đøłıßæœ]/g, (c) => FOLD[c] || c)
  .replace(/[^a-z ]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// 元のキーを引けるよう「正規化した名前 → 元の名前」を作る
const normIndex = (obj) => {
  const m = new Map();
  Object.keys(obj).forEach((k) => { if (!m.has(normName(k))) m.set(normName(k), k); });
  return m;
};

const JA_NORM = normIndex(NAME_JA);
const PHOTO_NORM = normIndex(PLAYER_PHOTO);

const jaName = (name) => NAME_JA[name] || NAME_JA[JA_NORM.get(normName(name))] || null;

// 写真は photos.js のキーに合わせてから引く
const photoKey = (name) => (PLAYER_PHOTO[name] ? name : (PHOTO_NORM.get(normName(name)) || name));

const player = (row) => ({
  no: row[0], name: row[1], pos: row[2], nat: row[3],
  prev: (row[4] || '').split(',').map((s) => s.trim()).filter(Boolean),
});

const squadOf = (team) => team.squad.map(player);

// 表示用の短い名前：日本語表記があれば「姓」にあたる部分を使う
const shortJa = (name) => {
  const ja = jaName(name);
  if (!ja) return null;
  if (/[一-龠々]/.test(ja) && ja.includes(' ')) return ja.split(' ')[1]; // 日本人選手は姓
  const parts = ja.split('・');
  return parts.length > 1 ? parts.slice(1).join('・') : ja;
};

const surname = (name) => {
  const parts = name.split(' ');
  return parts.length === 1 ? name : parts.slice(1).join(' ');
};

const teamColor = (team) => (TEAM_BRAND[team.id] || {}).color || team.color;

// 暗すぎる公式カラーは文字色として読めないので明度を持ち上げる
function readable(hex) {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  let r = parseInt(h.slice(0, 2), 16) / 255;
  let g = parseInt(h.slice(2, 4), 16) / 255;
  let b = parseInt(h.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let l = (max + min) / 2;
  let s = 0, hue = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) hue = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) hue = (b - r) / d + 2;
    else hue = (r - g) / d + 4;
    hue *= 60;
  }
  if (l >= 0.46) return hex;
  return `hsl(${Math.round(hue)}deg ${Math.round(Math.max(s, 0.35) * 100)}% 62%)`;
}

const fmtDate = (iso) => {
  const [, m, d] = iso.split('-');
  return `${Number(m)}月${Number(d)}日`;
};

const WD = ['日', '月', '火', '水', '木', '金', '土'];
const fmtDateFull = (iso) => {
  const dt = new Date(iso + 'T12:00:00');
  return `${iso.slice(0, 4)}.${iso.slice(5, 7)}.${iso.slice(8, 10)} (${WD[dt.getDay()]})`;
};

const initials = (name) => name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

/* ---------- 生年月日・加入日 ---------- */

const playerMeta = (name) => (typeof PLAYER_META !== 'undefined' && PLAYER_META[name]) || null;

// '1995-09-15' → '1995/09/15 (30歳)'。年齢は表示時点で計算する
function birthLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const now = new Date();
  let age = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) age--;
  return `${iso.replace(/-/g, '/')} (${age}歳)`;
}

// '2024-07-04' → '2024年7月'
function joinLabel(iso) {
  if (!iso) return '';
  const [y, m] = iso.split('-').map(Number);
  return `${y}年${m}月`;
}

/* ---------- 日本時間への換算 ---------- */

// FIXTURES はイギリス現地時間（夏時間 BST = UTC+1 / 冬時間 GMT = UTC+0）で入っている。
// 表示は全部日本時間（UTC+9）にするので、ここで一度だけ変換した SCHEDULE を使う。

// その月の最終日曜（UTC）
const lastSundayUtc = (year, month) => {
  const d = new Date(Date.UTC(year, month + 1, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d;
};

// イギリスの夏時間は3月最終日曜 01:00 UTC から10月最終日曜 01:00 UTC まで
const isBST = (ms) => {
  const y = new Date(ms).getUTCFullYear();
  const start = lastSundayUtc(y, 2).setUTCHours(1, 0, 0, 0);
  const end = lastSundayUtc(y, 9).setUTCHours(1, 0, 0, 0);
  return ms >= start && ms < end;
};

// 日をまたぐ試合（金曜20:00 BST → 土曜4:00 JST など）があるので日付ごと返す
function toJst(iso, time) {
  if (!time) return [iso, ''];
  const [y, m, d] = iso.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const naive = Date.UTC(y, m - 1, d, hh, mm);
  const jst = new Date(naive - (isBST(naive) ? 3600000 : 0) + 9 * 3600000);
  const pad = (n) => String(n).padStart(2, '0');
  return [
    `${jst.getUTCFullYear()}-${pad(jst.getUTCMonth() + 1)}-${pad(jst.getUTCDate())}`,
    `${pad(jst.getUTCHours())}:${pad(jst.getUTCMinutes())}`,
  ];
}

const SCHEDULE = FIXTURES.map(([mw, date, h, a, time]) => {
  const [jd, jt] = toJst(date, time);
  return [mw, jd, h, a, jt];
});

/* ---------- state ---------- */

// 選択中のクラブは全画面で共通。ヘッダー右上のクラブ選択が唯一の切り替え口。
const state = {
  view: 'fixtures',    // squad / fixtures / match / table（起動時は日程＝ファーストビュー）
  team: 'ARS',
  fxOnly: false,       // 日程を選択中のクラブだけに絞るか
  match: null,         // マッチページで表示中の SCHEDULE の1行
  mtab: 'lineup',      // マッチページのタブ: lineup / events / stats
  mStep: null,         // マッチページのステップバーで選んだ分（null なら最終）
  fmTeam: null,        // フォーメーション履歴の選択を持っているクラブ
  fmSel: null,         // 選択中の試合キー（null なら予想布陣）
  fmStep: null,        // ステップバーで選んだ分（null なら最終）
};

function selectTeam(id) {
  state.team = id;
}

/* ---------- badge ---------- */

// size を省略した場合は CSS 側の --bs に任せる
function badgeEl(teamId, size) {
  const wrap = el('span', 'badge');
  if (size) wrap.style.setProperty('--bs', size + 'px');
  wrap.style.setProperty('--fb', (TEAM_BRAND[teamId] || {}).color || '#2a2e38');
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.alt = '';
  img.src = badgeUrl(teamId);
  img.onerror = () => {
    img.remove();
    wrap.textContent = teamId;
    wrap.classList.add('fallback');
  };
  wrap.append(img);
  return wrap;
}

/* ---------- クラブ選択（ヘッダー右上） ---------- */

// スマホ判定は各所のレイアウト計算で使う
const isMobile = () => window.matchMedia('(max-width: 767px)').matches;

// エンブレム＋3文字の略称＋シェブロン。押すとクラブ一覧のダイアログが開く
function renderTeamSel() {
  const btn = document.getElementById('teamsel');
  btn.innerHTML = '';
  btn.title = byId[state.team].ja;
  btn.append(badgeEl(state.team, 34), el('span', 'ab', state.team));
  const chev = document.createElement('img');
  chev.className = 'chev';
  chev.src = 'assets/figma/chevron-down.svg';
  chev.alt = '';
  chev.width = 20;
  chev.height = 20;
  btn.append(chev);
  btn.onclick = openTeamPicker;
}

/* ---------- club picker (全画面のクラブ一覧) ---------- */

function openTeamPicker() {
  let tp = document.getElementById('teampick');
  if (!tp) {
    tp = el('div', 'teampick');
    tp.id = 'teampick';
    tp.addEventListener('click', (e) => { if (e.target === tp) closeTeamPicker(); });
    document.body.append(tp);
  }
  tp.innerHTML = '';

  const card = el('div', 'tp-card');
  card.append(el('div', 'tp-head', '<div class="tp-title">クラブを選択</div>'));

  const grid = el('div', 'tp-grid');
  TEAMS.forEach((t) => {
    const b = el('button', 'tp-item' + (t.id === state.team ? ' on' : ''));
    b.append(badgeEl(t.id, 44), el('span', 'tp-name', t.ja));
    b.onclick = () => {
      selectTeam(t.id);
      // マッチページ・順位表からはそのクラブのフォーメーションビューへ抜ける
      if (state.view === 'match' || state.view === 'table') { state.view = 'squad'; state.match = null; }
      // Quiz は選び直したクラブでスタート画面に戻す
      if (state.view === 'quiz') quiz.phase = 'start';
      closeTeamPicker();
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    grid.append(b);
  });
  card.append(grid);

  // 閉じるボタンは選手ダイアログと同じく、カードの外に出して画面左下に浮かせる
  const close = el('button', 'close');
  close.append(el('span', 'x', '\u00d7'), document.createTextNode('閉じる'));
  close.onclick = closeTeamPicker;

  tp.append(card, close);
  tp.classList.add('open');
  document.body.classList.add('no-scroll');
}

function closeTeamPicker() {
  const tp = document.getElementById('teampick');
  if (tp) tp.classList.remove('open');
  document.body.classList.remove('no-scroll');
}

/* ---------- pitch ---------- */

// 丸い顔アイコン（写真が無ければクラブカラー地にイニシャル）
function faceEl(p, team, cls) {
  const url = photoUrl(photoKey(p.name));
  const box = el('div', cls);
  box.style.setProperty('--brand', teamColor(team));
  if (!url) {
    box.textContent = initials(p.name);
    return box;
  }
  box.classList.add('photo');
  const img = document.createElement('img');
  img.loading = 'lazy';
  img.alt = '';
  img.src = url;
  img.onerror = () => {
    box.classList.remove('photo');
    img.remove();
    box.textContent = initials(p.name);
  };
  box.append(img);
  return box;
}

/* ---------- ピッチの向き ---------- */

// PC（2カラムになる幅）では横向き。スマホ・タブレットは従来どおり縦向き
const isLandscape = () => (window.innerWidth || 1280) > 1180;

// 縦向きの座標（x=左右 / y=自陣90〜敵陣10）を、向きに合わせて画面座標へ。
// 横向きは絵を90度右に回した配置なので (x, y) → (100 - y, x)。
// 攻める方向が上から右へ変わり、チームから見た左サイドが画面の上に来る
const place = (x, y) => (isLandscape() ? [100 - y, x] : [x, y]);

// 公式の登録では同じ背番号が2人にまたがることがある（退団予定の選手が残っている等）。
// 布陣のポジションに合うほうを選ぶ
const ROLE_POS = {
  GK: 'GK', LB: 'DF', RB: 'DF', CB: 'DF', LWB: 'DF', RWB: 'DF',
  DM: 'MF', CM: 'MF', AM: 'MF', LM: 'MF', RM: 'MF',
  LW: 'FW', RW: 'FW', ST: 'FW',
};

function pickByNumber(squad, no, role) {
  const hits = squad.filter((s) => s.no === no);
  if (hits.length < 2) return hits[0];
  return hits.find((s) => s.pos === ROLE_POS[role]) || hits[0];
}

function renderPitch(team) {
  const wrap = el('div', 'pitch-wrap');
  const pitch = el('div', 'pitch' + (isLandscape() ? ' h' : ''));
  pitch.append(el('div', 'formation-tag', team.formation));
  pitch.append(el('div', 'pitch-hint', '選手をクリックでプロフィール'));

  const slots = FORMATIONS[team.formation];
  const squad = squadOf(team);

  team.xi.forEach((no, i) => {
    const [role, x, y] = slots[i];
    const p = pickByNumber(squad, no, role);
    if (!p) return;
    const tok = pitchToken(p, team, role);
    const [left, top] = place(x, y);
    tok.style.left = left + '%';
    tok.style.top = top + '%';
    tok.style.animationDelay = i * 35 + 'ms';
    pitch.append(tok);
  });

  wrap.append(pitch);
  return wrap;
}

// ピッチ上の選手トークン。予想布陣にも実際のスタメンにも使う。
// swapped が真なら「交代で入った選手」として番号の左に ⇄ を出す
function pitchToken(p, team, role, swapped) {
  const tok = el('div', 'token');
  tok.append(faceEl(p, team, 'shirt'));
  const chip = el('span', 'nchip' + (swapped ? ' sub' : ''));
  if (swapped) chip.append(el('span', 'sw', '⇄'));
  chip.append(document.createTextNode(p.no == null ? '–' : String(p.no)));
  tok.append(chip);
  tok.append(el('div', 'nm', surname(p.name)));

  const sub = el('div', 'sub');
  sub.append(el('span', 'fl', natOf(p)[1]));
  sub.append(el('span', 'ja', shortJa(p.name) || p.pos));
  tok.append(sub);

  tok.title = `${p.name}${jaName(p.name) ? ' / ' + jaName(p.name) : ''}`
    + (role ? ` — ${ROLE_JA[role] || role}` : '');
  tok.onclick = () => openPlayer(p, team, role);
  return tok;
}

// 公式APIのフォーメーション列を、1チームぶんでピッチ全面に置く座標へ。
// 座標の範囲は data/formations.js の手書き定義に合わせてある（GK y=89 / 最前線 y=13）
function teamSpots(rows) {
  const R = rows.length;
  const out = [];
  rows.forEach((row, i) => {
    const line = [...row].reverse();      // 公式APIは各列が「右サイド → 左サイド」の順
    const y = R > 1 ? 89 - (i * 76) / (R - 1) : 50;
    line.forEach((no, j) => {
      const n = line.length;
      out.push([no, n === 1 ? 50 : 13 + (j * 74) / (n - 1), y]);
    });
  });
  return out;
}

// 実際の出場メンバーでピッチを描く。交代があればそれを反映した現在の11人になる
function renderXiPitch(team, data, upto) {
  const live = liveXi(data, team.id, upto);
  if (!live) return renderPitch(team);

  const { rows, byNo, formation, swaps, camein } = live;
  const wrap = el('div', 'pitch-wrap');
  const pitch = el('div', 'pitch' + (isLandscape() ? ' h' : ''));
  pitch.append(el('div', 'formation-tag', formation || ''));
  pitch.append(el('div', 'pitch-hint', stepHint(upto, swaps)));

  const placed = new Set();
  teamSpots(rows).forEach(([no, x, y], i) => {
    const p = byNo.get(no);
    if (!p || placed.has(no)) return;
    placed.add(no);
    const tok = pitchToken(p, team, null, camein.has(no));
    const [left, top] = place(x, y);
    tok.style.left = left + '%';
    tok.style.top = top + '%';
    tok.style.animationDelay = i * 35 + 'ms';
    pitch.append(tok);
  });

  wrap.append(pitch);
  return wrap;
}

/* ---------- squad panel ---------- */

function renderSquadPanel(team) {
  const squad = squadOf(team);
  const panel = el('div', 'panel');
  panel.append(el('h3', null, 'Full squad'));
  panel.append(el('div', 'cnt', `登録 ${squad.length} 名 ／ XI 表記はスターティング予想`));

  ['GK', 'DF', 'MF', 'FW'].forEach((pos) => {
    // 背番号が未定の選手（登録直後）は末尾に置く
    const list = squad.filter((p) => p.pos === pos)
      .sort((a, b) => (a.no ?? 999) - (b.no ?? 999));
    if (!list.length) return;
    panel.append(el('div', 'group-label', pos));

    const grid = el('div', 'prow-grid');
    list.forEach((p) => {
      const row = el('div', 'prow' + (team.xi.includes(p.no) ? ' is-xi' : ''));

      const who = el('div', 'who');
      who.append(faceEl(p, team, 'face'));

      const names = el('div', 'nm');
      // 英語表記の上にカタカナ読み
      names.append(el('div', 'ja-top', jaName(p.name) || ''));
      names.append(el('div', 'en', p.name));
      const sub = el('div', 'sub');
      sub.append(el('span', 'fl', natOf(p)[1]));
      sub.append(el('span', 'pos', p.pos));
      sub.append(el('span', 'num', p.no == null ? '#–' : '#' + p.no));
      names.append(sub);
      who.append(names);

      row.append(who, el('div', 'no', p.no == null ? '–' : String(p.no)));
      row.onclick = () => openPlayer(p, team, null);
      grid.append(row);
    });
    panel.append(grid);
  });

  return panel;
}

/* ---------- フォーメーション履歴 ---------- */

// 索引に入っている布陣（tools/fetch-matches.js が試合ごとに書き込む）を節順に並べる。
// 詳細JSONは読まないので、38節ぶん並べても追加のリクエストは発生しない。
const keyOfFx = (fx) => `${fx[0]}|${fx[2]}|${fx[3]}`;

const formationLog = (teamId) => SCHEDULE
  .filter((f) => f[2] === teamId || f[3] === teamId)
  .map((f) => {
    const [mw, , h, a] = f;
    const r = resultOf(mw, h, a);
    const home = h === teamId;
    const formation = r && (home ? r[6] : r[7]);
    if (!formation) return null;
    return { fx: f, r, home, opp: home ? a : h, formation };
  })
  .filter(Boolean);

// 得失点から勝敗を出す
function outcome(r, home) {
  if (r[2] == null || r[3] == null) return null;
  const gf = home ? r[2] : r[3];
  const ga = home ? r[3] : r[2];
  if (gf > ga) return ['win', '勝'];
  if (gf < ga) return ['lose', '敗'];
  return ['draw', '分'];
}

// 履歴の1行ぶんの中身（ドロップダウンの見出しと項目で共通）
function fmRow(item) {
  const { fx, r, home, opp, formation } = item;
  const [mw, date] = fx;
  const frag = document.createDocumentFragment();

  frag.append(el('span', 'mw', `第${mw}節`));
  frag.append(el('span', 'd', `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`));
  frag.append(el('span', 'ha' + (home ? ' h' : ''), home ? 'H' : 'A'));

  const vs = el('span', 'vs');
  vs.append(badgeEl(opp, 18), el('span', 'ab', opp));
  frag.append(vs);

  frag.append(el('span', 'fm', formation));

  const res = el('span', 'res');
  if (r[2] != null && r[3] != null) {
    const gf = home ? r[2] : r[3];
    const ga = home ? r[3] : r[2];
    res.append(el('span', 'sc', `${gf}-${ga}`));
    const oc = outcome(r, home);
    if (oc) res.append(el('span', 'dot ' + oc[0]));
  }
  frag.append(res);
  return frag;
}

// ピッチのすぐ上に置くドロップダウン。幅はピッチと同じ、閉じているときは1行だけ
function renderFormationSelect(team, log, onPick) {
  const wrap = el('div', 'fmsel');
  const cur = log.find((i) => keyOfFx(i.fx) === state.fmSel) || log[log.length - 1];

  const btn = el('button', 'fmsel-btn');
  btn.append(fmRow(cur));
  const chev = document.createElement('img');
  chev.className = 'chev';
  chev.src = 'assets/figma/chevron-down.svg';
  chev.alt = '';
  chev.width = 18;
  chev.height = 18;
  btn.append(chev);
  btn.onclick = (e) => {
    e.stopPropagation();
    const open = wrap.classList.contains('open');
    closeFmSel();
    if (!open) wrap.classList.add('open');
  };

  // 新しい試合ほど上
  const menu = el('div', 'fmsel-menu');
  [...log].reverse().forEach((item) => {
    const it = el('button', 'fmsel-item' + (keyOfFx(item.fx) === keyOfFx(cur.fx) ? ' on' : ''));
    it.append(fmRow(item));
    it.onclick = () => { closeFmSel(); onPick(item); };
    menu.append(it);
  });

  wrap.append(btn, menu);
  return wrap;
}

const closeFmSel = () => document.querySelectorAll('.fmsel.open')
  .forEach((n) => n.classList.remove('open'));

document.addEventListener('click', closeFmSel);

/* ---------- team view ---------- */

function renderTeam() {
  const team = byId[state.team];
  const root = document.getElementById('view');
  const brand = teamColor(team);
  root.innerHTML = '';
  root.style.setProperty('--accent', readable(brand));
  root.style.setProperty('--brand', brand);

  const head = el('div', 'team-head');
  head.append(badgeEl(team.id, 74));

  const title = el('div', 'team-title');
  title.append(el('h2', null, team.ja), el('div', 'en', team.name));
  head.append(title);

  // 監督・スタジアム・戦力メモは選手一覧の下へ（ファーストビューを全クラブ共通の見た目にするため）
  const info = el('div', 'team-info');
  const meta = el('div', 'team-meta');
  [
    ['Manager', `${team.manager} ${nat(team.managerNat)[1]}`],
    ['Stadium', team.stadium],
    ['Formation', team.formation],
  ].forEach(([k, v]) => {
    const m = el('div', 'meta-item');
    m.append(el('div', 'k', k), el('div', 'v', v));
    meta.append(m);
  });
  info.append(meta, el('div', 'team-note', team.note));

  // 左カラム = クラブ見出し + スクワッド一覧 + 補足情報
  // 右カラム = フォーメーション履歴 + ピッチ + 試合情報ボタン（固定表示）
  const left = el('div', 'left-col');
  left.append(head, renderSquadPanel(team), info);

  const col = el('div', 'pitch-col');
  const layout = el('div', 'pitch-layout');
  layout.append(left, col);

  root.append(layout);
  buildFormationColumn(team, col);
  fitTeamName();
}

// 右カラムを組み立てる。履歴カードを押すと、このカラムだけ描き直してピッチが入れ替わる
function buildFormationColumn(team, col) {
  const log = formationLog(team.id);

  // クラブを切り替えたら選択もリセットする。既定は最新の試合
  const latest = log.length ? keyOfFx(log[log.length - 1].fx) : null;
  if (state.fmTeam !== team.id) {
    state.fmTeam = team.id;
    state.fmSel = latest;
  }
  if (state.fmSel && !log.some((i) => keyOfFx(i.fx) === state.fmSel)) state.fmSel = latest;

  const paint = () => {
    col.innerHTML = '';

    if (log.length) {
      col.append(renderFormationSelect(team, log, (item) => {
        state.fmSel = keyOfFx(item.fx);
        state.fmStep = null;
        paint();
      }));
    }

    const slot = el('div', 'pitch-slot');
    col.append(slot);

    const settle = () => { fitPitch(); relayoutSteps(); };

    const item = log.find((i) => keyOfFx(i.fx) === state.fmSel);
    if (!item) {
      slot.append(renderPitch(team));          // まだ試合が無ければ予想布陣
      settle();
      return;
    }

    const draw = (data) => {
      col.querySelectorAll('.stepbar').forEach((n) => n.remove());
      const steps = subSteps(data, team.id);
      // 選んだ時点が今の試合に無ければ最終（＝全部反映）に戻す
      const last = steps.length ? steps[steps.length - 1].min : 0;
      if (state.fmStep == null || !steps.some((st) => st.min === state.fmStep)) {
        if (state.fmStep !== 0) state.fmStep = last;
      }
      const bar = renderStepBar(data, team.id, state.fmStep, (min) => {
        state.fmStep = min;
        draw(data);
      });
      if (bar) col.insertBefore(bar, slot);

      // 最後のステップ＝いまの11人なので、そのときは分を渡さず「現在」と出す
      slot.innerHTML = '';
      slot.append(renderXiPitch(team, data, state.fmStep === last ? null : state.fmStep));
      settle();
    };

    // 終了した試合は MATCH_CACHE に残るので、2回目以降は取りに行かずに切り替わる
    const cached = MATCH_CACHE.get(item.r[0]);
    if (cached) {
      draw(cached);
    } else {
      slot.append(renderPitch(team));          // 読み込み中は予想布陣を出しておく
      loadMatch(item.r[0])
        .then((d) => { if (state.fmSel === keyOfFx(item.fx)) draw(d); })
        .catch(() => {});
    }

    const cta = el('button', 'match-cta', '試合情報を見る');
    cta.onclick = () => openMatch(item.fx);
    col.append(cta);
    settle();
  };

  paint();
}

// 見出しの高さは全クラブ共通に固定しているので、長いクラブ名は文字サイズを詰めて1行に収める
function fitTeamName() {
  const h2 = document.querySelector('.team-title h2');
  if (!h2) return;
  const head = h2.closest('.team-head');
  const badge = head.querySelector('.badge');
  h2.style.fontSize = '';
  const avail = head.clientWidth - (badge ? badge.getBoundingClientRect().width : 0) - 15;
  const w = h2.scrollWidth;
  if (w > avail && avail > 0) {
    h2.style.fontSize = Math.max(24, Math.floor(48 * (avail / w))) + 'px';
  }
}

// ピッチは右カラムに固定表示。ヘッダーの下 40px から始まり、下端も 40px 空ける
const PITCH_GAP = 40;

function fitPitch() {
  const root = document.documentElement;
  // タブが裏に居ると innerWidth/Height が 0 で返ることがあるので既定値で受ける
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;

  if (vw <= 767) {
    // Figma 1117:58 は 357.824 x 566。横幅からその比率で高さを決める
    const w = Math.min(538, Math.max(320, vw - 32));
    root.style.setProperty('--pitch-h', Math.round(w * (566 / 357.824)) + 'px');
    return;
  }
  if (vw <= 1180) {
    // 1カラム時はピッチが一覧の下に来るのでビューポート基準にする
    root.style.setProperty('--pitch-h', `min(851px, ${vh - 32}px)`);
    return;
  }
  const hdr = document.querySelector('header.site').offsetHeight;
  // 右カラムにはピッチの上下に履歴カードと試合情報ボタンが乗るので、その分を引く
  const col = document.querySelector('.pitch-col');
  const extra = col
    ? [...col.children]
      .filter((c) => !c.classList.contains('pitch-slot'))
      .reduce((n, c) => n + c.offsetHeight + 12, 0)
    : 0;
  const avail = vh - hdr - PITCH_GAP * 2 - extra;

  // 横向きはカラムの実幅から縦横比（538:851）で高さを決める
  const w = col ? col.clientWidth : 0;
  const h = w
    ? Math.min(Math.round(w * (538 / 851)), avail)
    : Math.min(851, avail);
  root.style.setProperty('--pitch-h', Math.max(320, Math.round(h)) + 'px');
}

let wasMobile = isMobile();
let wasLandscape = isLandscape();
addEventListener('resize', () => {
  fitPitch();
  fitMatchPitch();
  fitTeamName();
  relayoutSteps();
  // 向きが変わると座標の取り方ごと変わるので描き直す
  if (isMobile() !== wasMobile || isLandscape() !== wasLandscape) {
    wasMobile = isMobile();
    wasLandscape = isLandscape();
    render();
  }
});

/* ---------- player modal ---------- */

// 詳細ダイアログ左側の写真カラム
function playerAvatar(p) {
  const url = photoUrl(photoKey(p.name));
  const av = el('div', 'card-photo');
  if (!url) {
    av.classList.add('noimg');
    av.textContent = initials(p.name);
    return av;
  }
  const img = document.createElement('img');
  img.alt = p.name;
  img.src = url;
  img.onerror = () => {
    img.remove();
    av.classList.add('noimg');
    av.textContent = initials(p.name);
  };
  av.append(img);
  return av;
}

function openPlayer(p, team, role) {
  const ov = document.getElementById('overlay');
  const card = document.getElementById('card');
  const [natJa, flag] = natOf(p);
  const brand = teamColor(team);
  card.style.setProperty('--accent', readable(brand));
  card.style.setProperty('--brand', brand);
  card.innerHTML = '';

  // 閉じるボタンはカードの外（オーバーレイ直下）に置いて、中身のスクロールと切り離す
  const old = ov.querySelector(':scope > .close');
  if (old) old.remove();
  const close = el('button', 'close');
  close.append(el('span', 'x', '\u00d7'), document.createTextNode('閉じる'));
  close.onclick = closePlayer;
  ov.append(close);

  // 左=写真 / 右=情報 の2カラム
  const grid = el('div', 'card-grid');
  grid.append(playerAvatar(p));

  const info = el('div', 'card-info');
  const head = el('div', 'info-head');
  head.append(el('div', 'num', String(p.no)));
  head.append(el('h3', null, p.name));
  const ja = jaName(p.name);
  if (ja) head.append(el('div', 'ja-name', ja));

  const tags = el('div', 'tags');
  const clubTag = el('span', 'tag club');
  clubTag.append(badgeEl(team.id, 15), document.createTextNode(team.ja));
  tags.append(clubTag);
  tags.append(el('span', 'tag', POS_JA[p.pos] || p.pos));
  if (role) tags.append(el('span', 'tag', ROLE_JA[role] || role));
  head.append(tags);
  info.append(head);

  const body = el('div', 'card-body');

  const f1 = el('div', 'field');
  f1.append(el('div', 'k', 'Nationality / 国籍'));
  f1.append(el('div', 'nat-line', `<span style="font-size:22px">${flag}</span><span>${natJa}</span>`));
  body.append(f1);

  const meta = playerMeta(p.name);
  if (meta && meta[0]) {
    const fb = el('div', 'field');
    fb.append(el('div', 'k', 'Born / 生年月日'));
    fb.append(el('div', 'born-line', birthLabel(meta[0])));
    body.append(fb);
  }

  const f2 = el('div', 'field');
  f2.append(el('div', 'k', 'Career / 過去所属クラブ'));
  if (p.prev.length) {
    const ul = el('ul', 'timeline');
    p.prev.forEach((c) => {
      const li = el('li');
      li.append(el('span', 'club', c));
      const lg = leagueLabel(c);
      if (lg) li.append(el('span', 'lg', lg));
      ul.append(li);
    });
    const cur = el('li', 'now');
    cur.append(el('span', 'club', `${team.ja}（現所属）`));
    cur.append(el('span', 'lg', leagueLabel(team.ja) || 'イングランド 1部・プレミアリーグ'));
    if (meta && meta[1]) cur.append(el('span', 'since', `${joinLabel(meta[1])} 加入`));
    ul.append(cur);
    f2.append(ul);
  } else {
    f2.append(el('div', 'empty', 'データなし'));
  }
  body.append(f2);

  const credit = photoCredit(photoKey(p.name));
  if (credit) body.append(el('div', 'credit', `写真: ${credit}`));

  info.append(body);
  grid.append(info);
  card.append(grid);
  ov.classList.add('open');
}

function closePlayer() {
  document.getElementById('overlay').classList.remove('open');
}

/* ---------- fixtures ---------- */

const fmtDateWd = (iso) => {
  const dt = new Date(iso + 'T12:00:00');
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} ${WD[dt.getDay()]}曜`;
};

// 日程1行（Figma node 1037:1099）
function matchRow(fx) {
  const [mw, date, h, a, time] = fx;
  const r = resultOf(mw, h, a);
  const row = el('div', 'match' + (isLive(r) ? ' is-live' : '') + (isDone(r) ? ' is-done' : ''));
  row.title = `${byId[h].ja} vs ${byId[a].ja} — 第${mw}節 ${fmtDateFull(date)}${time ? ' ' + time : ''}`;
  row.onclick = () => openMatch(fx);

  // クラブカラーのぼかしは、右上で選択しているクラブの側だけ出す
  [['home', h], ['away', a]].forEach(([side, id]) => {
    if (id !== state.team) return;
    const g = el('span', 'glow ' + side);
    g.style.background = readable(teamColor(byId[id]));
    row.append(g);
  });

  // 略称は選択中のクラブだけ 100%、それ以外は 30%
  row.append(el('span', 'abbr home' + (h === state.team ? ' on' : ''), h));
  row.append(el('span', 'abbr away' + (a === state.team ? ' on' : ''), a));

  // 日付が必ず中央、エンブレムはどの行でも同じ位置になるよう固定幅グリッドで組む
  const center = el('div', 'center');

  // 太字はPCでクラブ名の略記、スマホでは3文字の略称（CSSで出し分ける）。
  // クラブ名は押せない。行のどこを押してもマッチページへ飛ぶ
  const teamName = (id, side) => {
    const n = el('div', 'tname ' + side);
    n.append(
      el('span', 'tab3', id),
      el('span', 'tshort', byId[id].short),
      el('span', 'tsub', byId[id].ja),
    );
    return n;
  };
  const hn = teamName(h, 'h');
  const an = teamName(a, 'a');

  const when = el('div', 'when');
  when.append(el('div', 'mw', `第${mw}節`));
  if (hasScore(r)) {
    when.append(el('div', 'sc', `${r[2]} - ${r[3]}`));
    const tag = statusTag(r, fx);
    when.append(tag || el('div', 't', fmtDateWd(date)));
  } else {
    when.append(
      el('div', 'd', fmtDateWd(date)),
      el('div', 't', time ? `${time}~` : ''),
    );
  }

  center.append(hn, badgeEl(h, 45), when, badgeEl(a, 45), an);
  row.append(center);
  return row;
}

function renderByMatchweek(root) {
  const mws = [...new Set(SCHEDULE.map((f) => f[0]))];
  mws.forEach((mw) => {
    const list = SCHEDULE.filter((f) => f[0] === mw);
    const block = el('div', 'mw-block');
    const head = el('div', 'mw-head');
    const dates = [...new Set(list.map((f) => f[1]))].sort();
    head.append(
      el('div', 'n', `第 ${mw} 節`),
      el('div', 'd', dates.length > 1
        ? `${fmtDateFull(dates[0])} 〜 ${fmtDate(dates[dates.length - 1])}`
        : fmtDateFull(dates[0])),
    );
    block.append(head);
    list.forEach((f) => block.append(matchRow(f)));
    root.append(block);
  });
}

function renderByTeam(root, id) {
  const t = byId[id];
  const list = SCHEDULE.filter((f) => f[2] === id || f[3] === id);
  const block = el('div', 'mw-block');
  const head = el('div', 'mw-head');
  head.append(el('div', 'n', `${t.ja} — 全 ${list.length} 試合`), el('div', 'd', '左がホーム'));
  block.append(head);
  list.forEach((f) => block.append(matchRow(f)));
  root.append(block);
}

function renderFixtures() {
  const root = document.getElementById('view');
  root.innerHTML = '';
  root.style.setProperty('--accent', '#d8b26a');

  const team = byId[state.team];

  // 既定は全試合。チェックを入れると選択中のクラブの試合だけに絞る
  const bar = el('div', 'toolbar');
  const label = el('label', 'check' + (state.fxOnly ? ' on' : ''));
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = state.fxOnly;
  cb.onchange = () => { state.fxOnly = cb.checked; render(); };
  label.append(cb, el('span', 'bx'), el('span', 'tx', `${team.ja}の試合だけ`));
  bar.append(label);
  root.append(bar);

  if (state.fxOnly) renderByTeam(root, state.team);
  else renderByMatchweek(root);

  centerLatestMatch(root);
}

// 全380試合を頭から見せても仕方ないので、「いま」の試合を画面中央に置く。
// 進行中 → 直近の未消化 → 最後に終わった試合、の順で狙う
function centerLatestMatch(root) {
  const rows = [...root.querySelectorAll('.match')];
  if (!rows.length) return;

  const live = rows.findIndex((r) => r.classList.contains('is-live'));
  let i = live;
  if (i < 0) i = rows.findIndex((r) => !r.classList.contains('is-done'));   // 次の試合
  if (i < 0) i = rows.length - 1;                                          // 全部終わっていれば最後

  const target = rows[i];
  target.classList.add('is-now');
  // レイアウトが固まってから位置を出す
  requestAnimationFrame(() => {
    const box = target.getBoundingClientRect();
    const y = box.top + window.scrollY - (window.innerHeight - box.height) / 2;
    window.scrollTo({ top: Math.max(0, Math.round(y)), behavior: 'auto' });
  });
}

/* ---------- 試合結果・マッチページ ---------- */

// data/results.js（全試合の索引）と data/matches/<id>.json（1試合の詳細）を使う。
// 索引は軽いので常時読み込み、詳細はマッチページを開いたときだけ取りに行く。

const resultOf = (mw, h, a) =>
  (typeof RESULTS !== 'undefined' && RESULTS[`${mw}|${h}|${a}`]) || null;

// "52'00" → "52'"
const minuteOf = (clock) => (clock ? clock.split("'")[0] + "'" : '');

const isLive = (r) => !!r && r[1] === 'L';
const isDone = (r) => !!r && r[1] === 'C';
// キックオフ前でも公式APIは 0-0 を返してくるので、状態も見てからスコア扱いにする
const hasScore = (r) => !!r && r[1] !== 'U' && r[2] != null && r[3] != null;

const HALF_TIME = 15;

// SCHEDULE の行は日本時間に直したあとの値なので、9時間戻せば実時刻になる
const kickoffMs = (fx) => {
  const [, date, , , time] = fx;
  if (!time) return null;
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm) - 9 * 3600000;
};

// 表示する試合時間。アディショナルタイムは見ずキックオフからの経過分だけで出し、
// 後半はハーフタイムの15分を引く。API の時計は取得した瞬間で止まるのでこちらを使う
function liveMinute(fx, r) {
  const ko = kickoffMs(fx);
  if (ko == null) return null;
  const mins = Math.floor((Date.now() - ko) / 60000) + 1;
  if (mins < 1) return null;
  if (Number(r[5]) >= 2) return Math.min(90, Math.max(46, mins - HALF_TIME));
  return Math.min(45, mins);
}

// 30秒ごとに時計だけ書き換えるので、作ったバッジを覚えておく
const liveTags = [];

// 進行状況のバッジ（進行中は緑で経過分、終了はグレー）
function statusTag(r, fx) {
  if (isDone(r)) return el('span', 'mstat done', '終了');
  if (!isLive(r)) return null;
  const tag = el('span', 'mstat live');
  const paint = () => {
    const m = fx ? liveMinute(fx, r) : null;
    tag.textContent = m ? `${m}'` : (minuteOf(r[4]) || 'LIVE');
  };
  paint();
  if (fx) liveTags.push(paint);
  return tag;
}

setInterval(() => liveTags.forEach((paint) => paint()), 30000);

/* ---------- 選手の名寄せ ---------- */

// 公式APIはスクワッド一覧に無い選手（移籍直後など）も返してくるので、
// 見つからなければAPIの情報だけで最低限のプロフィールを組み立てる。
const SQUAD_INDEX = (() => {
  const m = new Map();
  TEAMS.forEach((t) => t.squad.forEach((row) => {
    if (!m.has(row[1])) m.set(row[1], player(row));
    const k = normName(row[1]);
    if (!m.has(k)) m.set(k, player(row));   // 発音記号の違いを吸収するための別キー
  }));
  return m;
})();

const squadPlayer = (name) => SQUAD_INDEX.get(name) || SQUAD_INDEX.get(normName(name)) || null;

const API_POS = { G: 'GK', D: 'DF', M: 'MF', F: 'FW' };

const flagFromIso = (iso) => {
  const code = NATION_ISO2[iso];
  if (code && NATIONS[code]) return NATIONS[code][1];
  if (/^[A-Z]{2}$/.test(iso || '')) {
    return String.fromCodePoint(...[...iso].map((c) => 127397 + c.charCodeAt(0)));
  }
  return '🏳️';
};

// [日本語の国名, 国旗]。スクワッドに無い選手は英語の国名のまま出す
const natOf = (p) => {
  if (p.nat && NATIONS[p.nat]) return NATIONS[p.nat];
  return [p.natLabel || p.nat || '—', p.flag || '🏳️'];
};

function matchPlayer(entry) {
  const known = squadPlayer(entry.name);
  if (known) return { ...known, no: entry.no, mpos: entry.pos, captain: !!entry.c };
  const code = NATION_ISO2[entry.iso];
  return {
    no: entry.no,
    name: entry.name,
    pos: API_POS[entry.pos] || entry.pos,
    nat: code || null,
    natLabel: code ? null : entry.country,
    flag: flagFromIso(entry.iso),
    prev: [],
    mpos: entry.pos,
    captain: !!entry.c,
  };
}

/* ---------- 詳細JSONの取得 ---------- */

const MATCH_CACHE = new Map();

async function loadMatch(id, fresh) {
  if (!fresh && MATCH_CACHE.has(id)) return MATCH_CACHE.get(id);
  const res = await fetch(`data/matches/${id}.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  // 終了した試合はもう変わらないので覚えておく
  if (data.status === 'C') MATCH_CACHE.set(id, data);
  return data;
}

/* ---------- ピッチ上の座標 ---------- */

// 公式APIの formation.players は各列を「右サイド → 左サイド」の順で返す。
// 上へ攻めるホームは並びを反転し、下へ攻めるアウェイはそのまま左から並べる。
function pitchSpots(rows, side) {
  const spots = [];
  const R = rows.length;
  rows.forEach((row, i) => {
    const line = side === 'home' ? [...row].reverse() : row;
    const t = R > 1 ? i / (R - 1) : 0;
    const y = side === 'home' ? 92 - t * 37 : 8 + t * 37;
    line.forEach((no, j) => {
      const n = line.length;
      spots.push([no, n === 1 ? 50 : 14 + (j * 72) / (n - 1), y]);
    });
  });
  return spots;
}

// フォーメーション情報が来なかったときは GK/DF/MF/FW で並べる
const rowsFromXi = (xi) => ['G', 'D', 'M', 'F']
  .map((k) => xi.filter((p) => p.pos === k).map((p) => p.no))
  .filter((r) => r.length);

// "90+5'00" → 95 / "62'00" → 62
function clockMin(label) {
  if (!label) return null;
  const head = String(label).split("'")[0];
  return head.split('+').reduce((n, v) => n + (Number(v) || 0), 0);
}

// 交代を反映した、その時点でピッチに立っている11人。
// 退いた選手の枠に入った選手をそのまま差し込むので、布陣の形は崩れない。
// upto に分を渡すと、その時点までの交代だけを反映する（ステップバー用）
function liveXi(data, teamId, upto) {
  const lu = (data.lineups || {})[teamId];
  if (!lu || !lu.xi || !lu.xi.length) return null;
  const limit = upto == null ? Infinity : upto;

  const rows = (lu.rows && lu.rows.length >= 2)
    ? lu.rows.map((r) => [...r])
    : rowsFromXi(lu.xi);

  const byName = new Map([...(lu.xi || []), ...(lu.subs || [])].map((p) => [p.name, p]));
  const camein = new Set();     // 交代で入った選手の背番号
  let swaps = 0;

  // イベント順に処理するので、途中出場の選手がさらに交代しても追随する
  (data.events || []).forEach((e) => {
    if (e.type !== 'S' || e.team !== teamId) return;
    if ((Number(e.min) || 0) > limit) return;
    const came = byName.get(e.player);
    const went = byName.get(e.other);
    if (!came || !went) return;
    for (const row of rows) {
      const i = row.indexOf(went.no);
      if (i >= 0) {
        row[i] = came.no;
        camein.add(came.no);
        camein.delete(went.no);
        swaps++;
        break;
      }
    }
  });

  const byNo = new Map();
  [...(lu.xi || []), ...(lu.subs || [])].forEach((entry) => {
    if (!byNo.has(entry.no)) byNo.set(entry.no, matchPlayer(entry));
  });

  return { rows, byNo, formation: lu.formation, swaps, camein };
}

/* ---------- 交代のステップバー ---------- */

// 試合の長さ（分）。アディショナルタイムぶんも入れる
function matchLength(data) {
  const ev = (data.events || []).reduce((n, e) => Math.max(n, Number(e.min) || 0), 0);
  return Math.max(90, ev, clockMin(data.clock) || 0);
}

// 交代のあった分でまとめる。teamId を渡すとそのチームだけ
function subSteps(data, teamId) {
  const byMin = new Map();
  (data.events || []).forEach((e) => {
    if (e.type !== 'S') return;
    if (teamId && e.team !== teamId) return;
    const m = Number(e.min) || 0;
    if (!byMin.has(m)) byMin.set(m, []);
    byMin.get(m).push(e);
  });
  return [...byMin.entries()].sort((a, b) => a[0] - b[0]).map(([min, list]) => ({ min, list }));
}

// ピッチの上に置く。0分（スタメン）と交代のあった分に印を打ち、押すとその時点の布陣になる
function renderStepBar(data, teamId, current, onPick) {
  const steps = subSteps(data, teamId);
  if (!steps.length) return null;

  const total = matchLength(data);
  const bar = el('div', 'stepbar');
  bar.dataset.total = total;
  bar.append(el('div', 'track'));

  const all = [{ min: 0, list: [] }, ...steps];
  all.forEach(({ min, list }) => {
    const b = el('button', 'step' + (min === current ? ' on' : ''));
    b.dataset.min = min;
    b.style.left = Math.min(100, (min / total) * 100) + '%';   // layoutSteps が px で置き直す

    // 印の色はそのチームのクラブカラー。両チーム混在の分は白のまま
    const teams = [...new Set(list.map((e) => e.team))];
    if (teams.length === 1 && byId[teams[0]]) {
      b.style.setProperty('--sc', readable(teamColor(byId[teams[0]])));
    }

    b.append(el('span', 'dot'), el('span', 'lb', min === 0 ? 'START' : `${min}'`));
    b.title = min === 0
      ? 'スターティングメンバー'
      : list.map((e) => `${min}' ${jaName(e.player) || e.player} ← ${jaName(e.other) || e.other}`).join('\n');
    b.onclick = () => onPick(min);
    bar.append(b);
  });

  bar.append(el('div', 'end', `${total > 90 ? `90+${total - 90}` : total}'`));

  // DOM に入った直後に呼び出し側が relayoutSteps() する。
  // ここの rAF はフォント読み込みで幅が変わったときの追従用（裏タブでは発火しないことがある）
  requestAnimationFrame(() => requestAnimationFrame(() => layoutSteps(bar)));

  return bar;
}

// 画面にあるステップバーを全部引き直す
const relayoutSteps = () => document.querySelectorAll('.stepbar').forEach(layoutSteps);

// 交代が続いた分は目盛りが密になって印とラベルが重なる。
// 位置は厳密でなくてよいので、最小間隔を確保して左右にずらす。
// それでも入りきらない場合だけ、選択中を優先してラベルを隠す
const STEP_GAP = 34;

function layoutSteps(bar) {
  const items = [...bar.querySelectorAll('.step')];
  if (!items.length) return;

  const cs = getComputedStyle(bar);
  const padL = parseFloat(cs.paddingLeft) || 0;
  const padR = parseFloat(cs.paddingRight) || 0;
  const w = bar.clientWidth - padL - padR;
  if (w <= 0) return;

  const total = Number(bar.dataset.total) || 90;
  const pos = items.map((b) => (Number(b.dataset.min) / total) * w);

  // 左から最小間隔を確保 → 右端をはみ出したら右から押し戻す
  for (let i = 1; i < pos.length; i++) pos[i] = Math.max(pos[i], pos[i - 1] + STEP_GAP);
  if (pos[pos.length - 1] > w) {
    pos[pos.length - 1] = w;
    for (let i = pos.length - 2; i >= 0; i--) pos[i] = Math.min(pos[i], pos[i + 1] - STEP_GAP);
  }

  items.forEach((b, i) => { b.style.left = `${padL + pos[i]}px`; });

  // ずらしても足りないときの保険（幅に対してステップが多すぎる場合）
  items.forEach((b) => { b.querySelector('.lb').style.visibility = ''; });
  const box = new Map(items.map((b) => [b, b.querySelector('.lb').getBoundingClientRect()]));
  if (![...box.values()].some((r) => r.width)) return;
  const shown = [];
  [...items]
    .sort((a, b) => (b.classList.contains('on') ? 1 : 0) - (a.classList.contains('on') ? 1 : 0))
    .forEach((b) => {
      const r = box.get(b);
      const fits = shown.every((o) => r.left > o.right + 4 || r.right < o.left - 4);
      b.querySelector('.lb').style.visibility = fits ? '' : 'hidden';
      if (fits) shown.push(r);
    });
}

function matchToken(p, team, side, rate, swapped) {
  const tok = el('div', 'mtoken ' + side);
  const ico = el('div', 'ico');
  ico.append(faceEl(p, team, 'shirt'));
  const badge = rateBadge(rate);
  if (badge) ico.append(badge);
  tok.append(ico);
  const chip = el('span', 'nchip' + (swapped ? ' sub' : ''));
  if (swapped) chip.append(el('span', 'sw', '⇄'));
  chip.append(document.createTextNode(p.no == null ? '–' : String(p.no)));
  tok.append(chip);
  // キャプテンマークが名前の省略で切れないよう、名前だけを省略対象にする
  const nm = el('div', 'nm');
  nm.append(el('span', 't', shortJa(p.name) || surname(p.name)));
  if (p.captain) nm.append(el('span', 'cap', 'C'));
  tok.append(nm);
  tok.title = `${p.name}${jaName(p.name) ? ' / ' + jaName(p.name) : ''}`;
  tok.onclick = () => openPlayer(p, team, null);
  return tok;
}

function renderMatchPitch(data, rates, upto) {
  const wrap = el('div', 'mpitch-wrap');
  const pitch = el('div', 'pitch mpitch' + (isLandscape() ? ' h' : ''));

  let swaps = 0;

  [['home', data.home], ['away', data.away]].forEach(([side, id]) => {
    const team = byId[id];
    const live = liveXi(data, id, upto);
    if (!team || !live) return;
    const { rows, byNo } = live;
    swaps += live.swaps;

    const tag = el('div', 'mform ' + side);
    tag.append(badgeEl(id, 22), el('span', null, live.formation || ''));
    pitch.append(tag);

    const placed = new Set();
    pitchSpots(rows, side).forEach(([no, x, y], i) => {
      const p = byNo.get(no);
      if (!p || placed.has(no)) return;
      placed.add(no);
      const tok = matchToken(p, team, side, rates.get(p.name), live.camein.has(no));
      const [left, top] = place(x, y);
      tok.style.left = left + '%';
      tok.style.top = top + '%';
      tok.style.animationDelay = i * 25 + 'ms';
      pitch.append(tok);
    });
  });

  if (swaps || upto != null) {
    pitch.append(el('div', 'pitch-hint', stepHint(upto, swaps)));
  }

  wrap.append(pitch);
  return wrap;
}

/* ---------- 選手評価 ---------- */

// 公式APIは選手ごとのレーティングも個人スタッツも配信していないので、
// 取得できるもの（得点・アシスト・カード・交代・チームの失点と結果）から
// このアプリで組み立てた簡易評価。6.0 を基準に加減点する。
const RATE_BASE = 6.0;
const GOAL_BY_POS = { G: 1.5, D: 1.3, M: 1.1, F: 0.95 };
const CS_BY_POS = { G: 0.8, D: 0.6, M: 0.2, F: 0 };
const CONCEDE_BY_POS = { G: 0.15, D: 0.1, M: 0, F: 0 };

function matchRatings(data) {
  if (!data.lineups || data.status === 'U') return new Map();

  const FT = 90;
  const rec = new Map();

  Object.entries(data.lineups).forEach(([teamId, lu]) => {
    (lu.xi || []).forEach((p) => rec.set(p.name, { team: teamId, pos: p.pos, on: 0, off: FT, pts: 0 }));
    (lu.subs || []).forEach((p) => rec.set(p.name, { team: teamId, pos: p.pos, on: null, off: FT, pts: 0 }));
  });

  (data.events || []).forEach((e) => {
    const min = Number(e.min);
    const who = rec.get(e.player);
    if (e.type === 'S') {
      if (who) who.on = Number.isFinite(min) ? min : 0;          // 入った選手
      const off = rec.get(e.other);
      if (off) off.off = Number.isFinite(min) ? min : FT;        // 退いた選手
      return;
    }
    if (!who) return;
    if (e.type === 'G' || e.type === 'P') {
      who.pts += GOAL_BY_POS[who.pos] || 1;
      const as = rec.get(e.other);
      if (as) as.pts += 0.7;
    } else if (e.type === 'O') {
      who.pts -= 1.5;
    } else if (e.type === 'B') {
      who.pts += e.kind === 'R' ? -1.5 : -0.3;
    }
  });

  const conceded = { [data.home]: data.score[1] || 0, [data.away]: data.score[0] || 0 };
  const result = (teamId) => {
    const [h, a] = data.score;
    if (h == null || a == null) return 0;
    const gf = teamId === data.home ? h : a;
    const ga = teamId === data.home ? a : h;
    return gf > ga ? 0.3 : gf === ga ? 0.1 : -0.1;
  };

  const out = new Map();
  rec.forEach((r, name) => {
    if (r.on == null) return;                                    // 出番が無かった控えは付けない
    const mins = Math.max(0, Math.min(FT, r.off) - r.on);
    if (mins <= 0) return;
    // 出場が短い選手はチーム全体の要因（結果・完封・失点）を割り引く
    const share = Math.min(1, mins / 60);
    const ga = conceded[r.team] || 0;
    let v = RATE_BASE + r.pts + result(r.team) * share;
    if (ga === 0) v += (CS_BY_POS[r.pos] || 0) * share;
    else v -= (CONCEDE_BY_POS[r.pos] || 0) * ga * share;
    out.set(name, { v: Math.round(Math.min(10, Math.max(4, v)) * 10) / 10, mins });
  });
  return out;
}

// ピッチの下に出す説明。ラベルが隠れても、いま何分時点を見ているか分かるようにする
function stepHint(upto, swaps) {
  if (upto === 0) return 'キックオフ時点のスターティングメンバー';
  if (upto == null) {
    return swaps ? `交代 ${swaps} 件を反映した現在の11人` : '選手をクリックでプロフィール';
  }
  return `${upto}分時点の11人（交代 ${swaps} 件を反映）`;
}

const rateClass = (v) => (v >= 8 ? 'hi' : v >= 7 ? 'good' : v >= 6 ? 'mid' : 'low');

// アイコンの右上に評価を重ねる
function rateBadge(entry) {
  if (!entry) return null;
  return el('span', 'rate ' + rateClass(entry.v), entry.v.toFixed(1));
}

/* ---------- 控え ---------- */

function subsList(data, id, rates) {
  const team = byId[id];
  const lu = data.lineups[id] || {};
  const col = el('div', 'msubs-col');

  const head = el('div', 'msubs-head');
  head.append(badgeEl(id, 24), el('span', null, team ? team.ja : id));
  col.append(head);

  const list = lu.subs || [];
  if (!list.length) {
    col.append(el('div', 'mempty', '控えの発表待ち'));
    return col;
  }

  // スクワッド一覧と同じカード（.prow-grid）を使う。スマホでは2カラムに落ちる
  const grid = el('div', 'prow-grid');
  list.map(matchPlayer).forEach((p) => {
    const row = el('div', 'prow');
    const who = el('div', 'who');
    const ico = el('div', 'ico');
    ico.append(faceEl(p, team, 'face'));
    const badge = rateBadge(rates.get(p.name));
    if (badge) ico.append(badge);
    who.append(ico);
    const names = el('div', 'nm');
    names.append(el('div', 'ja-top', jaName(p.name) || ''));
    names.append(el('div', 'en', p.name));
    const sub = el('div', 'sub');
    sub.append(el('span', 'fl', natOf(p)[1]));
    sub.append(el('span', 'pos', p.pos));
    sub.append(el('span', 'num', p.no == null ? '#–' : '#' + p.no));
    names.append(sub);
    who.append(names);
    row.append(who, el('div', 'no', p.no == null ? '–' : String(p.no)));
    row.onclick = () => openPlayer(p, team || byId[data.home], null);
    grid.append(row);
  });
  col.append(grid);
  return col;
}

/* ---------- チームスタッツ ---------- */

// 「基本的な」項目だけ。公式APIは1試合130項目返してくるので絞る
const STAT_ROWS = [
  ['possession_percentage', 'ボール支配率', '%'],
  ['total_scoring_att', 'シュート'],
  ['ontarget_scoring_att', '枠内シュート'],
  ['__pass', 'パス成功率', '%'],
  ['total_cross', 'クロス'],
  ['corner_taken', 'コーナーキック'],
  ['total_offside', 'オフサイド'],
  ['fk_foul_lost', 'ファウル'],
  ['total_yel_card', 'イエローカード'],
  ['total_red_card', 'レッドカード'],
];

const statVal = (s, key) => {
  if (!s) return null;
  if (key !== '__pass') return s[key] != null ? s[key] : null;
  if (!s.total_pass) return null;
  return Math.round((s.accurate_pass / s.total_pass) * 1000) / 10;
};

function renderStats(data) {
  const sec = el('section', 'mstats');
  const sh = data.stats && data.stats[data.home];
  const sa = data.stats && data.stats[data.away];
  if (!sh && !sa) return null;

  STAT_ROWS.forEach(([key, label, unit]) => {
    const vh = statVal(sh, key);
    const va = statVal(sa, key);
    if (vh == null && va == null) return;
    if (!vh && !va) return;                      // 0対0の項目は出さない

    const h = vh || 0, a = va || 0;
    const total = h + a;
    const row = el('div', 'mstat-row');

    const top = el('div', 'mstat-top');
    top.append(
      el('span', 'v h', h + (unit || '')),
      el('span', 'k', label),
      el('span', 'v a', a + (unit || '')),
    );

    const bar = el('div', 'mstat-bar');
    const bh = el('span', 'h');
    const ba = el('span', 'a');
    bh.style.width = (total ? (h / total) * 100 : 50) + '%';
    ba.style.width = (total ? (a / total) * 100 : 50) + '%';
    bh.style.background = readable(teamColor(byId[data.home]));
    ba.style.background = readable(teamColor(byId[data.away]));
    bar.append(bh, ba);

    row.append(top, bar);
    sec.append(row);
  });

  if (sh && sh.total_pass) {
    sec.append(el('div', 'mstat-note',
      `パス成功率の内訳 — ${byId[data.home].ja} ${sh.accurate_pass}/${sh.total_pass}`
      + (sa && sa.total_pass ? ` ／ ${byId[data.away].ja} ${sa.accurate_pass}/${sa.total_pass}` : '')));
  }
  return sec;
}

/* ---------- 試合状況（得点・カード・交代） ---------- */

// 出場した選手を名前で引けるようにしておく（アイコンとプロフィールに使う）
function matchRoster(data) {
  const m = new Map();
  Object.entries(data.lineups || {}).forEach(([id, lu]) => {
    [...(lu.xi || []), ...(lu.subs || [])].forEach((entry) => {
      m.set(entry.name, { p: matchPlayer(entry), team: byId[id] });
    });
  });
  return m;
}

function renderEvents(data) {
  const list = (data.events || []).filter((e) => ['G', 'O', 'P', 'B', 'S'].includes(e.type));
  if (!list.length) {
    return el('div', 'mempty', data.status === 'U'
      ? 'キックオフ前です。'
      : 'まだ得点・カード・交代はありません。');
  }

  const roster = matchRoster(data);
  const sec = el('section', 'mevents');

  // 選手アイコン。出来事の印はアイコンの右下に重ねる（得点=ボール / カード / 交代=↑↓）
  const iconOf = (name, teamId, badge, small) => {
    const hit = roster.get(name);
    const team = (hit && hit.team) || byId[teamId] || byId[data.home];
    const p = (hit && hit.p) || { name: name || '?' };
    const box = el('div', 'ico' + (small ? ' sm' : ''));
    box.append(faceEl(p, team, 'face'));
    if (badge) box.append(el('span', 'evb ' + badge[0], badge[1]));
    return box;
  };

  const badgeFor = (e) => {
    if (e.type === 'B') return e.kind === 'R' ? ['red', ''] : ['yellow', ''];
    if (e.type === 'S') return ['in', '↑'];
    return ['goal', '⚽'];
  };

  list.forEach((e) => {
    const side = e.team === data.home ? 'h' : 'a';
    const row = el('div', 'mev ' + side);

    const who = el('div', 'who');
    who.append(iconOf(e.player, e.team, badgeFor(e)));

    const txt = el('div', 'txt');
    const nm = el('div', 'nm');
    nm.append(el('span', 'n', jaName(e.player) || e.player || ''));
    if (e.type === 'P') nm.append(el('span', 'kind', 'PK'));
    if (e.type === 'O') nm.append(el('span', 'kind', 'OG'));
    // スコアは得点のときだけ添える（カードや交代に付けても意味がない）
    if (e.score && ['G', 'O', 'P'].includes(e.type)) {
      nm.append(el('span', 'sc', `${e.score[0]}-${e.score[1]}`));
    }
    txt.append(nm);

    if (e.other) {
      const as = el('div', 'as');
      if (e.type === 'S') {
        // 交代は player が入った選手（緑↑）、other が退いた選手（赤↓）
        as.append(iconOf(e.other, e.team, ['out', '↓'], true));
        as.append(el('span', null, jaName(e.other) || e.other));
      } else {
        as.append(el('span', null, `assist ${jaName(e.other) || e.other}`));
      }
      txt.append(as);
    }

    who.append(txt);
    row.append(el('div', 'min', e.min != null ? `${e.min}'` : ''), who);

    const hit = roster.get(e.player);
    if (hit) {
      row.classList.add('tap');
      row.onclick = () => openPlayer(hit.p, hit.team, null);
    }
    sec.append(row);
  });
  return sec;
}

/* ---------- スコアボード ---------- */

function scoreboard(fx, data) {
  const [mw, date, h, a, time] = fx;
  const r = resultOf(mw, h, a);
  const head = el('div', 'mhead');

  [['home', h], ['away', a]].forEach(([side, id]) => {
    const g = el('span', 'glow ' + side);
    g.style.background = readable(teamColor(byId[id]));
    head.append(g);
  });

  const line = el('div', 'mhead-line');

  const hs = el('button', 'mteam h');
  hs.append(badgeEl(h, 64), el('span', 'nm', byId[h].ja));
  hs.onclick = () => { selectTeam(h); state.view = 'squad'; render(); scrollTop(); };

  const as = el('button', 'mteam a');
  as.append(badgeEl(a, 64), el('span', 'nm', byId[a].ja));
  as.onclick = () => { selectTeam(a); state.view = 'squad'; render(); scrollTop(); };

  const mid = el('div', 'mscore');
  if (hasScore(r)) {
    mid.append(el('div', 'sc', `${r[2]} - ${r[3]}`));
    const tag = statusTag(r, fx);
    if (tag) mid.append(tag);
    if (data && data.ht) mid.append(el('div', 'ht', `HT ${data.ht[0]}-${data.ht[1]}`));
  } else {
    mid.append(el('div', 'ko', time ? `${time}` : '—'));
    mid.append(el('span', 'mstat soon', 'キックオフ前'));
  }
  line.append(hs, mid, as);

  const meta = el('div', 'mmeta');
  const bits = [`第${mw}節`, fmtDateFull(date)];
  if (data && data.ground) bits.push(data.ground);
  if (data && data.attendance) bits.push(`観客 ${data.attendance.toLocaleString()}人`);
  if (data && data.referee) bits.push(`主審 ${data.referee}`);
  bits.forEach((b) => meta.append(el('span', null, b)));

  head.append(line, meta);
  return head;
}

/* ---------- マッチページ ---------- */

const scrollTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });

let matchTimer = null;

function openMatch(fx) {
  state.view = 'match';
  state.match = fx;
  state.mStep = null;
  render();
  scrollTop();
}

function backFromMatch() {
  state.view = 'fixtures';
  state.match = null;
  render();
}

const MATCH_TABS = [
  ['lineup', 'メンバー'],
  ['events', '試合状況'],
  ['stats', 'スタッツ'],
];

// メンバー：ピッチ上のスタメン＋両チームの控え
function tabLineup(data, host) {
  const frag = document.createDocumentFragment();
  const hasXi = Object.values(data.lineups || {}).some((l) => l.xi && l.xi.length);
  if (!hasXi) {
    frag.append(el('div', 'mempty', 'メンバーはまだ発表されていません（通常キックオフの約1時間前）。'));
    return frag;
  }
  const rates = matchRatings(data);

  // 交代のステップバー。押すとその時点の11人に切り替わる
  const steps = subSteps(data);
  const last = steps.length ? steps[steps.length - 1].min : 0;
  if (state.mStep == null || !steps.some((st) => st.min === state.mStep)) {
    if (state.mStep !== 0) state.mStep = last;
  }
  const bar = renderStepBar(data, null, state.mStep, (min) => {
    state.mStep = min;
    host();
  });
  if (bar) frag.append(bar);

  frag.append(renderMatchPitch(data, rates, state.mStep === last ? null : state.mStep));
  frag.append(el('h3', 'msec-title', '控え'));
  const subs = el('div', 'msubs');
  subs.append(subsList(data, data.home, rates), subsList(data, data.away, rates));
  frag.append(subs);
  if (rates.size) {
    frag.append(el('div', 'rate-note',
      'アイコン右上の数字は選手評価です。公式には配信されていないため、'
      + '得点・アシスト・カード・出場時間・チームの失点と結果からこのアプリで算出しています。'));
  }
  return frag;
}

function renderMatch() {
  const fx = state.match;
  const root = document.getElementById('view');
  root.innerHTML = '';
  root.style.setProperty('--accent', '#d8b26a');

  const [mw, , h, a] = fx;
  const r = resultOf(mw, h, a);

  const page = el('div', 'mpage');
  page.append(scoreboard(fx, null));
  const body = el('div', 'mbody', '<div class="mempty">読み込み中…</div>');
  root.append(page);

  const back = el('button', 'mback');
  back.append(el('span', 'ar', '←'), document.createTextNode('対戦表へ戻る'));
  back.onclick = backFromMatch;
  root.append(back);

  if (!r) {
    page.append(el('div', 'mempty', 'この試合のデータはまだありません。'));
    return;
  }

  // タブ（メンバー / 試合状況 / スタッツ）。データ待ちの間も出しておく
  const bar = el('div', 'mtabs');
  const seg = el('div', 'seg');
  const buttons = new Map();
  MATCH_TABS.forEach(([key, label]) => {
    const b = el('button', state.mtab === key ? 'active' : '', label);
    b.onclick = () => {
      state.mtab = key;
      buttons.forEach((btn, k) => btn.classList.toggle('active', k === key));
      paint();
    };
    buttons.set(key, b);
    seg.append(b);
  });
  bar.append(seg);
  page.append(bar, body);

  let data = null;

  function paint() {
    body.innerHTML = '';
    if (!data) { body.append(el('div', 'mempty', '読み込み中…')); return; }
    if (state.mtab === 'events') {
      body.append(renderEvents(data));
    } else if (state.mtab === 'stats') {
      body.append(renderStats(data) || el('div', 'mempty', data.status === 'U'
        ? 'キックオフ後に配信されます。'
        : 'スタッツはまだ配信されていません。'));
    } else {
      body.append(tabLineup(data, paint));
      fitMatchPitch();
      relayoutSteps();
    }
  }

  const fill = (fresh) => {
    if (state.view !== 'match' || state.match !== fx) return;
    data = fresh;
    page.replaceChild(scoreboard(fx, data), page.firstChild);
    paint();
  };

  loadMatch(r[0], isLive(r))
    .then(fill)
    .catch(() => {
      // キックオフ前はまだ詳細ファイルが無いのが普通なので、失敗扱いにしない
      body.innerHTML = `<div class="mempty">${r[1] === 'U'
        ? 'メンバーとスタッツはキックオフが近づくと表示されます（メンバー発表は通常キックオフの約1時間前）。'
        : 'この試合の詳細を読み込めませんでした。'}</div>`;
    });

  // 進行中の試合は自動で追いかける（tools/fetch-matches.js --watch が書き換えたぶんを拾う）
  clearInterval(matchTimer);
  if (isLive(r)) {
    matchTimer = setInterval(() => {
      if (state.view !== 'match' || state.match !== fx) { clearInterval(matchTimer); return; }
      loadMatch(r[0], true).then(fill).catch(() => {});
    }, 60000);
  }
}

// マッチページのピッチは22人並ぶので、通常のピッチより縦をかなり長く取る。
// 選手トークンの寸法は cqh（ピッチ高さの%）なので、縦が短いと列同士が重なってしまう
function fitMatchPitch() {
  // タブが裏に居ると innerWidth/Height が 0 で返ることがあるので既定値で受ける
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  const root = document.documentElement;

  if (isLandscape()) {
    // 横向きは本文の幅いっぱいに広げ、縦横比（538:851）から高さを出す
    const box = document.querySelector('.mbody');
    const w = Math.min(1100, (box && box.clientWidth) || 900);
    root.style.setProperty('--mpitch-w', w + 'px');
    root.style.setProperty('--mpitch-h', Math.round(w * (538 / 851)) + 'px');
    return;
  }

  const w = Math.min(538, Math.max(320, vw - 32));
  const h = vw <= 767
    ? Math.round(w * 2)
    : Math.max(860, Math.min(1040, Math.round(vh * 1.2)));
  root.style.setProperty('--mpitch-w', '538px');
  root.style.setProperty('--mpitch-h', Math.max(560, h) + 'px');
}

/* ---------- 順位表 ---------- */

// 終了した試合だけを集計する。SCHEDULE は節順なので form もそのまま時系列になる
function standings() {
  const rows = new Map(TEAMS.map((t) => [t.id, {
    id: t.id, p: 0, w: 0, d: 0, l: 0, gf: 0, ga: 0, pts: 0, form: [],
  }]));

  SCHEDULE.forEach(([mw, , h, a]) => {
    const r = resultOf(mw, h, a);
    if (!r || r[1] !== 'C' || r[2] == null || r[3] == null) return;
    const H = rows.get(h);
    const A = rows.get(a);
    if (!H || !A) return;

    H.p++; A.p++;
    H.gf += r[2]; H.ga += r[3];
    A.gf += r[3]; A.ga += r[2];

    if (r[2] > r[3]) {
      H.w++; A.l++; H.pts += 3; H.form.push('win'); A.form.push('lose');
    } else if (r[2] < r[3]) {
      A.w++; H.l++; A.pts += 3; A.form.push('win'); H.form.push('lose');
    } else {
      H.d++; A.d++; H.pts++; A.pts++; H.form.push('draw'); A.form.push('draw');
    }
  });

  // 勝点 → 得失点差 → 総得点 の順。並びが決まらない分はクラブ名で固定する
  return [...rows.values()].sort((x, y) =>
    y.pts - x.pts
    || (y.gf - y.ga) - (x.gf - x.ga)
    || y.gf - x.gf
    || byId[x.id].ja.localeCompare(byId[y.id].ja, 'ja'));
}

const TABLE_COLS = [
  ['p', '試合'], ['w', '勝'], ['d', '分'], ['l', '敗'],
  ['gf', '得点'], ['ga', '失点'], ['gd', '得失'], ['pts', '勝点'],
];

function renderTable() {
  const root = document.getElementById('view');
  root.innerHTML = '';
  root.style.setProperty('--accent', '#d8b26a');

  const rows = standings();
  const played = rows.reduce((n, r) => n + r.p, 0) / 2;

  const head = el('div', 'mw-head');
  head.append(el('div', 'n', '順位表'), el('div', 'd', `${played} 試合終了時点`));
  root.append(head);

  const scroll = el('div', 'rank-scroll');
  const table = el('table', 'ranking');

  const thead = el('thead');
  const hr = el('tr');
  hr.append(el('th', 'pos', '#'), el('th', 'club', 'クラブ'));
  TABLE_COLS.forEach(([k, label]) => hr.append(el('th', 'num ' + k, label)));
  hr.append(el('th', 'form', '直近'));
  thead.append(hr);

  const tbody = el('tbody');
  rows.forEach((r, i) => {
    const t = byId[r.id];
    // 強調するのは右上で選択しているクラブだけ。左端にそのクラブカラーのぼかしを敷く
    const tr = el('tr', r.id === state.team ? 'on' : '');
    if (r.id === state.team) tr.style.setProperty('--tc', readable(teamColor(t)));

    tr.append(el('td', 'pos', String(i + 1)));

    const club = el('td', 'club');
    club.append(badgeEl(r.id, 22), el('span', 'nm', t.ja), el('span', 'ab', r.id));
    tr.append(club);

    TABLE_COLS.forEach(([k]) => {
      const v = k === 'gd' ? r.gf - r.ga : r[k];
      const td = el('td', 'num ' + k, k === 'gd' && v > 0 ? `+${v}` : String(v));
      tr.append(td);
    });

    const form = el('td', 'form');
    r.form.slice(-5).forEach((f) => form.append(el('span', 'dot ' + f)));
    tr.append(form);

    tr.onclick = () => {
      selectTeam(r.id);
      state.view = 'squad';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    tbody.append(tr);
  });

  table.append(thead, tbody);
  scroll.append(table);
  root.append(scroll);
  root.append(el('div', 'legend',
    '終了した試合のみを集計しています。並びは勝点 → 得失点差 → 総得点の順。'
    + '色が付いている行は、右上で選択しているクラブです。'));
}

/* ---------- Quiz ---------- */

// 選手カードの6項目（写真 / ポジション / 名前 / 背番号 / 所属クラブ / 前所属クラブ）の
// どれかを隠して4択にする。隠した項目がそのまま答えになる。
// 所属クラブだけは1クラブに絞ると答えが自明なので、全クラブのときだけ出す。

const QUIZ_LEN = 10;

const quiz = {
  phase: 'start',    // start / play / result
  teamId: null,      // null なら全クラブ
  qs: [],
  i: 0,
  score: 0,
  picked: null,      // 選んだ選択肢の位置（未回答なら null）
};

const shuffle = (arr) => {
  const r = [...arr];
  for (let i = r.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [r[i], r[j]] = [r[j], r[i]];
  }
  return r;
};

const sample = (arr, n) => shuffle(arr).slice(0, n);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const YOUTH = '下部組織出身';

// 「チェルシー(下部)」のような注記は選択肢では落とす。
// 正解にだけ注記が付いていると、そこが手がかりになってしまうため
const cleanClub = (c) => c.replace(/\s*[(（][^)）]*[)）]\s*/g, '').trim();

// 日本語のクラブ名 → PLのチームID。前所属クラブの名前からエンブレムを引くのに使う
const PL_BY_JA = Object.fromEntries(TEAMS.map((t) => [t.ja, t.id]));

// クラブに付ける印。PLの20クラブはエンブレム、それ以外はリーグの国旗。
// 国外クラブのエンブレムはどのデータ元にも無いので国旗で代用している
function clubMark(clubName, size) {
  const base = cleanClub(clubName);
  const id = PL_BY_JA[base];
  if (id) return badgeEl(id, size);

  const info = CLUB_LEAGUE[base.replace(/\s*\(下部\)\s*$/, '')];
  const flag = info && (NATIONS[info[0]] || [])[1];
  const m = el('span', 'cmark');
  if (size) m.style.setProperty('--bs', size + 'px');
  m.textContent = flag || '⚽';
  return m;
}

// 前所属クラブの選択肢に使う名前の一覧（全クラブ分をまとめたもの）
const PREV_CLUBS = (() => {
  const set = new Set();
  TEAMS.forEach((t) => t.squad.forEach((row) => {
    (row[4] || '').split(',').map((s) => cleanClub(s.trim()))
      .filter((c) => c && c !== YOUTH)
      .forEach((c) => set.add(c));
  }));
  return [...set];
})();

// 出題対象の選手。teamId が null なら全クラブ
const quizPool = (teamId) => (teamId ? [byId[teamId]] : TEAMS)
  .flatMap((t) => t.squad.map((row) => ({ p: player(row), team: t })));

function makeQuestion(kind, pool, used) {
  const fresh = pool.filter((x) => !used.has(x.p.name));
  if (!fresh.length || pool.length < 4) return null;

  if (kind === 'photo') {
    const a = pick(fresh);
    const others = sample(pool.filter((x) => x.p.name !== a.p.name), 3);
    if (others.length < 3) return null;
    const options = shuffle([a, ...others]);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(a) };
  }

  if (kind === 'pos') {
    const a = pick(fresh);
    const options = shuffle(['GK', 'DF', 'MF', 'FW']);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(a.p.pos) };
  }

  if (kind === 'name') {
    const a = pick(fresh);
    const others = sample(pool.filter((x) => x.p.name !== a.p.name), 3);
    if (others.length < 3) return null;
    const options = shuffle([a, ...others]);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(a) };
  }

  if (kind === 'num') {
    // 背番号が未定（null）の選手は出題も誤答にも使わない
    const cands = fresh.filter((x) => x.p.no != null);
    if (!cands.length) return null;
    const a = pick(cands);
    // 誤答は同じプールの選手が実際に付けている番号から。ありえない番号を並べない
    const wrong = [...new Set(pool.map((x) => x.p.no).filter((no) => no != null && no !== a.p.no))];
    const others = sample(wrong, 3);
    if (others.length < 3) return null;
    const options = shuffle([a.p.no, ...others]);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(a.p.no) };
  }

  if (kind === 'club') {
    const a = pick(fresh);
    const others = sample(TEAMS.filter((t) => t.id !== a.team.id), 3);
    const options = shuffle([a.team, ...others]);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(a.team) };
  }

  if (kind === 'prev') {
    const cands = fresh.filter((x) => x.p.prev.some((c) => c !== YOUTH));
    if (!cands.length) return null;
    const a = pick(cands);
    const history = a.p.prev.map(cleanClub);
    const real = cleanClub(pick(a.p.prev.filter((c) => c !== YOUTH)));
    // その選手の経歴にも現所属にも無いクラブを誤答にする
    // エンブレムが出るのはPLの20クラブだけ。正解だけエンブレム付き（あるいは正解だけ国旗）に
    // なるとそれ自体が手がかりになるので、誤答も正解と同じ側から選んで絵柄を揃える。
    // リーグ名が引けない名前（「ベルギー各クラブ」）も、1つだけ2行目が無いと目立つので誤答には使わない
    const samePL = (c) => !!PL_BY_JA[cleanClub(c)] === !!PL_BY_JA[real];
    const wrong = PREV_CLUBS.filter((c) =>
      !history.includes(c) && c !== a.team.ja && leagueLabel(c) && samePL(c));
    const others = sample(wrong, 3);
    if (others.length < 3) return null;
    const options = shuffle([real, ...others]);
    return { kind, key: a.p.name, subject: a, options, answer: options.indexOf(real) };
  }
  return null;
}

function buildQuiz(teamId) {
  const pool = quizPool(teamId);
  // 所属クラブは1クラブだけだと答えが自明なので外す
  const kinds = teamId
    ? ['photo', 'pos', 'name', 'num', 'prev']
    : ['photo', 'pos', 'name', 'num', 'prev', 'club'];

  const qs = [];
  const used = new Set();
  for (let guard = 0; qs.length < QUIZ_LEN && guard < 500; guard++) {
    const q = makeQuestion(pick(kinds), pool, used);
    if (!q) continue;
    qs.push(q);
    used.add(q.key);
  }
  return qs;
}

/* ---------- 出題の見た目 ---------- */

const QUIZ_ASK = {
  photo: 'この選手の写真はどれ？',
  pos: 'この選手のポジションは？',
  name: 'この選手は誰？',
  num: 'この選手の背番号は？',
  club: 'この選手の所属クラブは？',
  prev: 'この選手が過去に所属していたクラブは？',
};

// 問題文側に出す手がかり。隠した項目は出さない
function quizPrompt(q) {
  const { p, team } = q.subject;
  const box = el('div', 'q-prompt');

  if (q.kind !== 'photo') {
    const face = faceEl(p, team, 'qface');
    box.append(face);
  }

  const lines = el('div', 'q-lines');
  if (q.kind !== 'name' && q.kind !== 'photo') {
    lines.append(el('div', 'q-name', jaName(p.name) || p.name));
    lines.append(el('div', 'q-en', p.name));
  }
  if (q.kind === 'photo') {
    lines.append(el('div', 'q-name', jaName(p.name) || p.name));
    lines.append(el('div', 'q-en', p.name));
  }

  const tags = el('div', 'q-tags');
  if (q.kind !== 'pos') tags.append(el('span', 'tag', POS_JA[p.pos] || p.pos));
  if (q.kind !== 'num' && p.no != null) tags.append(el('span', 'tag num', '#' + p.no));
  if (q.kind !== 'club') {
    const c = el('span', 'tag club');
    c.append(badgeEl(team.id, 15), document.createTextNode(team.ja));
    tags.append(c);
  }
  if (tags.children.length) lines.append(tags);

  box.append(lines);
  return box;
}

// クラブの選択肢のラベル。クラブ名の下にリーグ名（「スペイン 1部・ラ・リーガ」）を添える
function clubLabel(clubName) {
  const w = el('span', 'q-lb');
  w.append(el('span', 'ja', clubName));
  const lg = PL_BY_JA[clubName] ? (leagueLabel(clubName) || 'イングランド 1部・プレミアリーグ')
                                : leagueLabel(clubName);
  if (lg) w.append(el('span', 'en', lg));
  return w;
}

function quizOption(q, opt, idx) {
  const b = el('button', 'q-opt' + (q.kind === 'photo' ? ' photo' : ''));

  if (q.kind === 'photo') {
    b.append(faceEl(opt.p, opt.team, 'qface'));
  } else if (q.kind === 'pos') {
    b.append(el('span', 'q-lb', POS_JA[opt] || opt));
  } else if (q.kind === 'name') {
    const w = el('span', 'q-lb');
    w.append(el('span', 'ja', jaName(opt.p.name) || opt.p.name));
    w.append(el('span', 'en', opt.p.name));
    b.append(w);
  } else if (q.kind === 'num') {
    b.append(el('span', 'q-lb num', String(opt)));
  } else if (q.kind === 'club') {
    b.append(badgeEl(opt.id, 26), clubLabel(opt.ja));
  } else if (q.kind === 'prev') {
    b.append(clubMark(opt, 26), clubLabel(opt));
  } else {
    b.append(el('span', 'q-lb', opt));
  }

  if (quiz.picked != null) {
    b.disabled = true;
    if (idx === q.answer) b.classList.add('right');
    else if (idx === quiz.picked) b.classList.add('wrong');
  } else {
    b.onclick = () => {
      quiz.picked = idx;
      if (idx === q.answer) quiz.score++;
      renderQuiz();
    };
  }
  return b;
}

/* ---------- 画面 ---------- */

function renderQuizStart(root) {
  const team = byId[state.team];
  const box = el('div', 'q-start');
  box.append(el('h2', 'q-title', 'Quiz'));
  box.append(el('p', 'q-desc',
    `写真・ポジション・名前・背番号・所属クラブ・前所属クラブのどれかを隠して4択で出題します。全${QUIZ_LEN}問。`));

  const mine = el('button', 'q-go');
  mine.append(badgeEl(team.id, 34), el('span', 'lb', `${team.ja} で挑戦`),
    el('span', 'sub', `登録 ${team.squad.length} 名から出題`));
  mine.onclick = () => startQuiz(team.id);

  const all = el('button', 'q-go alt');
  all.append(el('span', 'lb', '全20クラブで挑戦'),
    el('span', 'sub', '所属クラブを当てる問題も出ます'));
  all.onclick = () => startQuiz(null);

  box.append(mine, all);
  box.append(el('div', 'q-note',
    'クラブを変えるときは右上のクラブ選択から。写真は Premier League 公式CDN と Wikimedia Commons のものです。'));
  root.append(box);
}

function renderQuizPlay(root) {
  const q = quiz.qs[quiz.i];
  if (!q) { quiz.phase = 'result'; return renderQuiz(); }

  const head = el('div', 'q-head');
  head.append(el('div', 'q-count', `${quiz.i + 1} / ${quiz.qs.length}`));
  const bar = el('div', 'q-bar');
  const fill = el('span');
  fill.style.width = ((quiz.i + (quiz.picked != null ? 1 : 0)) / quiz.qs.length) * 100 + '%';
  bar.append(fill);
  head.append(bar);
  head.append(el('div', 'q-score', `${quiz.score} 問正解`));
  root.append(head);

  const card = el('div', 'q-card');
  card.append(el('div', 'q-ask', QUIZ_ASK[q.kind]));
  card.append(quizPrompt(q));
  root.append(card);

  const opts = el('div', 'q-opts' + (q.kind === 'photo' ? ' photo' : ''));
  q.options.forEach((opt, i) => opts.append(quizOption(q, opt, i)));
  root.append(opts);

  if (quiz.picked != null) {
    const ok = quiz.picked === q.answer;
    const res = el('div', 'q-feedback ' + (ok ? 'ok' : 'ng'));
    res.append(el('span', 'mk', ok ? '正解' : '不正解'));
    if (!ok) res.append(el('span', 'ans', quizAnswerText(q)));
    root.append(res);

    const next = el('button', 'q-next', quiz.i + 1 >= quiz.qs.length ? '結果を見る' : '次の問題へ');
    next.onclick = () => {
      quiz.picked = null;
      quiz.i++;
      if (quiz.i >= quiz.qs.length) quiz.phase = 'result';
      renderQuiz();
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    root.append(next);
  }
}

// 不正解のときに出す「正解はこれ」
function quizAnswerText(q) {
  const a = q.options[q.answer];
  if (q.kind === 'pos') return POS_JA[a] || a;
  if (q.kind === 'num') return '背番号 ' + a;
  if (q.kind === 'club') return a.ja;
  if (q.kind === 'prev') return a;
  return jaName(a.p.name) || a.p.name;
}

function renderQuizResult(root) {
  const total = quiz.qs.length;
  const pct = total ? quiz.score / total : 0;
  const label = pct === 1 ? '全問正解' : pct >= 0.8 ? 'かなり詳しい' : pct >= 0.5 ? 'まずまず' : 'もう一度どうぞ';

  const box = el('div', 'q-result');
  box.append(el('div', 'q-big', `${quiz.score} / ${total}`));
  box.append(el('div', 'q-label', label));
  if (quiz.teamId) {
    const t = el('div', 'q-of');
    t.append(badgeEl(quiz.teamId, 22), document.createTextNode(byId[quiz.teamId].ja));
    box.append(t);
  } else {
    box.append(el('div', 'q-of', '全20クラブ'));
  }

  const again = el('button', 'q-next', 'もう一度挑戦');
  again.onclick = () => startQuiz(quiz.teamId);
  const back = el('button', 'q-next alt', 'クラブを選び直す');
  back.onclick = () => { quiz.phase = 'start'; renderQuiz(); };
  box.append(again, back);
  root.append(box);
}

function startQuiz(teamId) {
  quiz.teamId = teamId;
  quiz.qs = buildQuiz(teamId);
  quiz.i = 0;
  quiz.score = 0;
  quiz.picked = null;
  quiz.phase = quiz.qs.length ? 'play' : 'start';
  renderQuiz();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function renderQuiz() {
  const root = document.getElementById('view');
  root.innerHTML = '';
  root.style.setProperty('--accent', '#d8b26a');
  const wrap = el('div', 'quiz');
  root.append(wrap);

  if (quiz.phase === 'play') renderQuizPlay(wrap);
  else if (quiz.phase === 'result') renderQuizResult(wrap);
  else renderQuizStart(wrap);
}

/* ---------- shell ---------- */

/* ---------- 画面下のタブバー ---------- */

const ICONS = {
  // ユニフォーム / カレンダー / 表彰台
  squad: '<path d="M9 3 4 5.6l1.6 4.2L8.2 9.2V21h7.6V9.2l2.6.6L20 5.6 15 3a3 3 0 0 1-6 0Z"/>',
  fixtures: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10.5h18M8 3v4M16 3v4"/>',
  table: '<path d="M3.5 20.5h17"/><rect x="9.5" y="6.5" width="5" height="14"/>'
    + '<rect x="3.5" y="11.5" width="5" height="9"/><rect x="15.5" y="9.5" width="5" height="11"/>',
  quiz: '<circle cx="12" cy="12" r="9"/>'
    + '<path d="M9.7 9.3a2.4 2.4 0 1 1 3.2 2.3c-.8.3-1.1.9-1.1 1.7v.3"/>'
    + '<path d="M11.95 16.9h.1"/>',
};

const TABS = [
  ['squad', 'Teams'],
  ['fixtures', 'Matches'],
  ['table', 'Ranking'],
  ['quiz', 'Quiz'],
];

function renderTabs() {
  const bar = document.getElementById('tabbar');
  // マッチページは日程から開くので Schedule を点けたままにする
  const active = state.view === 'match' ? 'fixtures' : state.view;
  bar.innerHTML = '';
  TABS.forEach(([view, label]) => {
    const b = el('button', 'tabitem' + (view === active ? ' active' : ''));
    b.innerHTML = `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor"`
      + ` stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICONS[view]}</svg>`;
    b.append(el('span', 'lb', label));
    b.onclick = () => {
      if (state.view === view) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
      state.view = view;
      state.match = null;
      render();
      window.scrollTo({ top: 0, behavior: 'auto' });
    };
    bar.append(b);
  });
}

function render() {
  liveTags.length = 0;
  renderTabs();
  renderTeamSel();
  document.body.classList.toggle('on-match', state.view === 'match');
  if (state.view === 'squad') renderTeam();
  else if (state.view === 'match') renderMatch();
  else if (state.view === 'table') renderTable();
  else if (state.view === 'quiz') renderQuiz();
  else renderFixtures();
  placeHeader();
}

// ヘッダーは固定なので高さは常に一定。本文の上余白（--hdr-h）と、
// 右カラムの貼り付き位置（--hdr-off）がこれを見る。
let placeHeader = () => {};

(function trackHeader() {
  const header = document.querySelector('header.site');
  const place = () => {
    const h = header.offsetHeight;
    document.documentElement.style.setProperty('--hdr-h', h + 'px');
    document.documentElement.style.setProperty('--hdr-off', h + 'px');
  };
  addEventListener('resize', place);
  // エンブレムやフォントの読み込みで高さが変わるので実測を追い続ける
  if (window.ResizeObserver) new ResizeObserver(place).observe(header);
  placeHeader = place;
  place();
})();

document.getElementById('overlay').addEventListener('click', (e) => {
  if (e.target.id === 'overlay') closePlayer();
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const overlayOpen = document.getElementById('overlay').classList.contains('open');
  closePlayer();
  closeTeamPicker();
  closeFmSel();
  // ダイアログが開いていなければ Esc でマッチページを閉じる
  if (!overlayOpen && state.view === 'match') backFromMatch();
});

render();
