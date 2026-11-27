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

const jaName = (name) => NAME_JA[name] || null;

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

/* ---------- state ---------- */

// team は2つのタブで共通。対戦表側の「クラブ別」もこの team を使う。
// selected はユーザーが実際にクラブを選んだときだけ入る（初回アクセス時は未選択＝null）
const state = {
  view: 'squad',
  team: 'ARS',
  selected: null,
  fxMode: 'mw',
};

function selectTeam(id) {
  state.team = id;
  state.selected = id;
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

/* ---------- club rail ---------- */

// 左サイドのクラブバー（通常はエンブレムのみ、バーにホバーで名前が重なって出る）
function renderRail() {
  const rail = document.getElementById('rail');
  rail.innerHTML = '';
  TEAMS.forEach((t) => {
    const item = el('button', 'club-item' + (t.id === state.selected ? ' active' : ''));
    item.title = t.ja;
    item.append(badgeEl(t.id), el('span', 'label', t.ja));
    item.onclick = () => {
      selectTeam(t.id);
      // 対戦表タブではそのクラブに絞り込んだ日程に切り替える
      if (state.view === 'fixtures') state.fxMode = 'team';
      render();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    };
    rail.append(item);
  });
}

/* ---------- pitch ---------- */

// 丸い顔アイコン（写真が無ければクラブカラー地にイニシャル）
function faceEl(p, team, cls) {
  const url = photoUrl(p.name);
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

function renderPitch(team) {
  const wrap = el('div', 'pitch-wrap');
  const pitch = el('div', 'pitch');
  pitch.append(el('div', 'formation-tag', team.formation));
  pitch.append(el('div', 'pitch-hint', '選手をクリックでプロフィール'));

  const slots = FORMATIONS[team.formation];
  const squad = squadOf(team);

  team.xi.forEach((no, i) => {
    const p = squad.find((s) => s.no === no);
    if (!p) return;
    const [role, x, y] = slots[i];
    const tok = el('div', 'token');
    tok.style.left = x + '%';
    tok.style.top = y + '%';
    tok.style.animationDelay = i * 35 + 'ms';

    tok.append(faceEl(p, team, 'shirt'));
    tok.append(el('span', 'nchip', String(p.no)));
    tok.append(el('div', 'nm', surname(p.name)));

    const sub = el('div', 'sub');
    sub.append(el('span', 'fl', nat(p.nat)[1]));
    sub.append(el('span', 'ja', shortJa(p.name) || p.pos));
    tok.append(sub);

    tok.title = `${p.name}${jaName(p.name) ? ' / ' + jaName(p.name) : ''} — ${ROLE_JA[role] || role}`;
    tok.onclick = () => openPlayer(p, team, role);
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
    const list = squad.filter((p) => p.pos === pos).sort((a, b) => a.no - b.no);
    if (!list.length) return;
    panel.append(el('div', 'group-label', pos));

    const grid = el('div', 'prow-grid');
    list.forEach((p) => {
      const row = el('div', 'prow' + (team.xi.includes(p.no) ? ' is-xi' : ''));

      const who = el('div', 'who');
      who.append(faceEl(p, team, 'face'));

      const names = el('div', 'nm');
      names.append(el('div', 'en', p.name));
      const sub = el('div', 'sub');
      sub.append(el('span', 'fl', nat(p.nat)[1]));
      sub.append(el('span', 'ja', jaName(p.name) || p.pos));
      names.append(sub);
      who.append(names);

      row.append(who, el('div', 'no', String(p.no)));
      row.onclick = () => openPlayer(p, team, null);
      grid.append(row);
    });
    panel.append(grid);
  });

  return panel;
}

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

  // 左カラム = クラブ見出し + スクワッド一覧 + 補足情報 / 右カラム = ピッチ（固定表示）
  const left = el('div', 'left-col');
  left.append(head, renderSquadPanel(team), info);

  const layout = el('div', 'pitch-layout');
  layout.append(left, renderPitch(team));

  root.append(layout);
  fitPitch();
  fitTeamName();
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
  if (window.innerWidth <= 1180) {
    // 1カラム時はピッチが一覧の下に来るのでビューポート基準にする
    root.style.setProperty('--pitch-h', `min(851px, ${window.innerHeight - 32}px)`);
    return;
  }
  const hdr = document.querySelector('header.site').offsetHeight;
  const h = Math.min(851, window.innerHeight - hdr - PITCH_GAP * 2);
  root.style.setProperty('--pitch-h', Math.max(420, Math.round(h)) + 'px');
}

addEventListener('resize', () => { fitPitch(); fitTeamName(); });

/* ---------- player modal ---------- */

function playerAvatar(p) {
  const url = photoUrl(p.name);
  const av = el('div', 'avatar');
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
  const [natJa, flag] = nat(p.nat);
  const brand = teamColor(team);
  card.style.setProperty('--accent', readable(brand));
  card.style.setProperty('--brand', brand);
  card.innerHTML = '';

  const top = el('div', 'card-top');
  const close = el('button', 'close', '&times;');
  close.onclick = closePlayer;
  top.append(close);

  const row = el('div', 'top-row');
  row.append(playerAvatar(p));

  const info = el('div', 'top-info');
  info.append(el('div', 'num', String(p.no)));
  info.append(el('h3', null, p.name));
  const ja = jaName(p.name);
  if (ja) info.append(el('div', 'ja-name', ja));

  const tags = el('div', 'tags');
  const clubTag = el('span', 'tag club');
  clubTag.append(badgeEl(team.id, 15), document.createTextNode(team.ja));
  tags.append(clubTag);
  tags.append(el('span', 'tag', POS_JA[p.pos] || p.pos));
  if (role) tags.append(el('span', 'tag', ROLE_JA[role] || role));
  info.append(tags);

  row.append(info);
  top.append(row);

  const body = el('div', 'card-body');

  const credit = photoCredit(p.name);
  if (credit) info.append(el('div', 'credit', `写真: ${credit}`));

  const f1 = el('div', 'field');
  f1.append(el('div', 'k', 'Nationality / 国籍'));
  f1.append(el('div', 'nat-line', `<span style="font-size:22px">${flag}</span><span>${natJa}</span>`));
  body.append(f1);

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
    ul.append(cur);
    f2.append(ul);
  } else {
    f2.append(el('div', 'empty', 'データなし'));
  }
  body.append(f2);

  card.append(top, body);
  ov.classList.add('open');
}

function closePlayer() {
  document.getElementById('overlay').classList.remove('open');
}

/* ---------- fixtures ---------- */

function teamBtn(id, key) {
  const t = byId[id];
  const b = el('button', null, key === 'short' ? t.short : t.ja);
  b.onclick = () => {
    selectTeam(id);
    state.view = 'squad';
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  return b;
}

const fmtDateWd = (iso) => {
  const dt = new Date(iso + 'T12:00:00');
  return `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))} ${WD[dt.getDay()]}曜`;
};

// 日程1行（Figma node 1037:1099）
function matchRow(fx) {
  const [mw, date, h, a] = fx;
  const row = el('div', 'match');
  row.title = `${byId[h].ja} vs ${byId[a].ja} — 第${mw}節 ${fmtDateFull(date)}`;

  // 左右端のクラブカラーのグロー
  [['home', h], ['away', a]].forEach(([side, id]) => {
    const g = el('span', 'glow ' + side);
    g.style.background = readable(teamColor(byId[id]));
    row.append(g);
  });

  // 略称。サイドバーで選択中のクラブだけ 100%、それ以外は 30%（未選択時は全部 30%）
  row.append(el('span', 'abbr home' + (h === state.selected ? ' on' : ''), h));
  row.append(el('span', 'abbr away' + (a === state.selected ? ' on' : ''), a));

  // 日付が必ず中央、エンブレムはどの行でも同じ位置になるよう固定幅グリッドで組む
  const center = el('div', 'center');

  const hn = teamBtn(h, 'short');
  hn.className = 'tname h';
  const an = teamBtn(a, 'short');
  an.className = 'tname a';

  const when = el('div', 'when');
  const res = RESULTS[`${h}-${a}`];
  if (res) {
    when.classList.add('done');
    when.append(el('div', 'score', `${res[0]} - ${res[1]}`), el('div', 't', `第${mw}節 · ${fmtDateWd(date)}`));
  } else {
    when.append(el('div', 'd', fmtDateWd(date)), el('div', 't', `第${mw}節`));
  }

  center.append(hn, badgeEl(h, 45), when, badgeEl(a, 45), an);
  row.append(center);
  return row;
}

function renderByMatchweek(root) {
  const mws = [...new Set(FIXTURES.map((f) => f[0]))];
  mws.forEach((mw) => {
    const list = FIXTURES.filter((f) => f[0] === mw);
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
  const list = FIXTURES.filter((f) => f[2] === id || f[3] === id);
  const block = el('div', 'mw-block');
  const head = el('div', 'mw-head');
  head.append(el('div', 'n', `${t.ja} — 全 ${list.length} 試合`), el('div', 'd', '左がホーム'));
  block.append(head);
  list.forEach((f) => block.append(matchRow(f)));
  root.append(block);
}

function renderMatrix(root) {
  const scroll = el('div', 'grid-scroll');
  const table = el('table', 'matrix');

  const thead = el('thead');
  const hr = el('tr');
  hr.append(el('th', null, 'HOME \\ AWAY'));
  TEAMS.forEach((t) => {
    const th = el('th');
    th.append(badgeEl(t.id, 20));
    th.title = t.ja;
    hr.append(th);
  });
  thead.append(hr);

  const tbody = el('tbody');
  TEAMS.forEach((h) => {
    const tr = el('tr');
    const th = el('th');
    th.append(badgeEl(h.id, 18), document.createTextNode(h.ja));
    tr.append(th);
    TEAMS.forEach((a) => {
      if (h.id === a.id) {
        tr.append(el('td', 'self', '—'));
        return;
      }
      const fx = FIXTURES.find((f) => f[2] === h.id && f[3] === a.id);
      const td = el('td', 'cell', fx ? String(fx[0]) : '');
      if (fx) td.title = `${h.ja} vs ${a.ja} — 第${fx[0]}節 ${fmtDateFull(fx[1])}`;
      tr.append(td);
    });
    tbody.append(tr);
  });

  table.append(thead, tbody);
  scroll.append(table);
  root.append(scroll);
  root.append(el('div', 'legend', '数字＝そのカードが開催される節。行がホーム、列がアウェイ。セルにカーソルを合わせると日付が出ます。'));
}

function renderFixtures() {
  const root = document.getElementById('view');
  root.innerHTML = '';
  root.style.setProperty('--accent', '#d8b26a');

  const bar = el('div', 'toolbar');
  const seg = el('div', 'seg');
  [['mw', '節ごと'], ['team', 'クラブ別'], ['grid', '対戦表マトリクス']].forEach(([k, label]) => {
    const b = el('button', state.fxMode === k ? 'active' : '', label);
    b.onclick = () => {
      state.fxMode = k;
      // クラブ別は必ず1クラブに絞り込む表示なので、そのクラブを選択状態にする
      if (k === 'team') selectTeam(state.team);
      render();
    };
    seg.append(b);
  });
  bar.append(seg);

  if (state.fxMode === 'team') {
    const sel = el('select', 'sel');
    TEAMS.forEach((t) => {
      const o = el('option', null, t.ja);
      o.value = t.id;
      if (t.id === state.team) o.selected = true;
      sel.append(o);
    });
    sel.onchange = () => { selectTeam(sel.value); render(); };
    bar.append(sel);
  }

  root.append(bar);

  if (state.fxMode === 'mw') renderByMatchweek(root);
  else if (state.fxMode === 'team') renderByTeam(root, state.team);
  else renderMatrix(root);
}

/* ---------- shell ---------- */

function renderTabs() {
  document.querySelectorAll('.tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.view === state.view);
    b.onclick = () => { state.view = b.dataset.view; render(); };
  });
}

function render() {
  renderTabs();
  renderRail();
  if (state.view === 'squad') renderTeam();
  else renderFixtures();
}

// ヘッダーが画面上に残っている高さを --hdr-off として公開する。
// クラブバー（左）とピッチ（右）がこれを見て貼り付き位置を決める。
(function trackHeader() {
  const header = document.querySelector('header.site');
  const place = () => {
    const off = Math.max(0, header.offsetHeight - window.scrollY);
    document.documentElement.style.setProperty('--hdr-off', off + 'px');
  };
  addEventListener('scroll', place, { passive: true });
  addEventListener('resize', place);
  place();
})();

document.getElementById('overlay').addEventListener('click', (e) => {
  if (e.target.id === 'overlay') closePlayer();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePlayer();
});

render();
