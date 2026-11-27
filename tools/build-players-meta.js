// 選手の生年月日と現クラブへの加入日を集めて data/players-meta.js を作る。
//   生年月日: fantasy.premierleague.com（birth_date）→ 無ければ premierleague.com 公式API（birth.date）
//   加入日  : fantasy.premierleague.com（team_join_date）※公式APIには無いので FPL のみ
//
// 使い方:
//   curl -s 'https://fantasy.premierleague.com/api/bootstrap-static/' -o /tmp/fpl.json
//   node tools/build-players-meta.js /tmp/fpl.json /tmp/plplayers.json
const fs = require('fs');

const evalFile = (path, name) => new Function(fs.readFileSync(path, 'utf8') + `\nreturn ${name};`)();

const TEAMS = evalFile('data/teams.js', 'TEAMS');
const PHOTOS = evalFile('data/photos.js', 'PLAYER_PHOTO');
const fpl = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const plapi = JSON.parse(fs.readFileSync(process.argv[3], 'utf8'));

// 表記ゆれ対策：アクセント・記号を落として比較する
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/[^a-z ]/g, '').replace(/\s+/g, ' ').trim();

const put = (map, key, val) => { if (key && !map.has(key)) map.set(key, val); };

// --- FPL 側の索引 ---
const fplByCode = new Map();
const fplByName = new Map();
for (const e of fpl.elements) {
  fplByCode.set(e.code, e);
  put(fplByName, norm(`${e.first_name} ${e.second_name}`), e);
  put(fplByName, norm(e.web_name), e);
  put(fplByName, norm(e.second_name), e);
}

// --- 公式API側の索引（altIds.opta は 'p' + FPLコード） ---
const plByCode = new Map();
const plByName = new Map();
for (const p of plapi) {
  const opta = (p.altIds || {}).opta;
  if (opta) plByCode.set(Number(String(opta).replace(/^p/, '')), p);
  const n = p.name || {};
  put(plByName, norm(n.display || ''), p);
  put(plByName, norm(`${n.first || ''} ${n.last || ''}`), p);
  put(plByName, norm(n.last || ''), p);
}

// '15 September 1995' → '1995-09-15'
const MONTHS = ['January','February','March','April','May','June','July','August','September','October','November','December'];
const parseLabel = (label) => {
  const m = /^(\d{1,2}) (\w+) (\d{4})$/.exec(label || '');
  if (!m) return '';
  const mi = MONTHS.indexOf(m[2]);
  if (mi < 0) return '';
  return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
};

const lookup = (map, name) => map.get(norm(name))
  || map.get(norm(name.split(' ').slice(1).join(' ')))
  || map.get(norm(name.split(' ').pop()));

// 当サイトとAPIで綴りが違う選手だけ FPL コードで明示的に対応づける
const ALIAS = {
  'Yehor Yarmolyuk': 508395,   // API 表記: Yehor Yarmoliuk
  'Florentino Luís': 216055,   // API 表記: Florentino / Florentino Ibrain Morris Luís
};

const out = {};
const missing = [];
const src = { fpl: 0, pl: 0 };
let joins = 0;

for (const t of TEAMS) {
  for (const row of t.squad) {
    const name = row[1];
    const ph = PHOTOS[name];
    const code = ALIAS[name] || (Array.isArray(ph) ? ph[0] : null);

    const e = (code && fplByCode.get(code)) || lookup(fplByName, name);
    const p = (code && plByCode.get(code)) || lookup(plByName, name);

    let birth = (e && e.birth_date) || '';
    if (birth) src.fpl++;
    if (!birth && p) { birth = parseLabel((p.birth || {}).date && p.birth.date.label); if (birth) src.pl++; }

    const join = (e && e.team_join_date) || '';
    if (join) joins++;
    if (!birth && !join) { missing.push(`${t.id} ${name}`); continue; }
    out[name] = [birth, join];
  }
}

const total = TEAMS.reduce((n, t) => n + t.squad.length, 0);
console.error(`total=${total} birth=${src.fpl + src.pl} (fpl=${src.fpl} plapi=${src.pl}) join=${joins} missing=${missing.length}`);
if (missing.length) console.error(missing.join('\n'));

const body = Object.entries(out)
  .map(([k, v]) => `  ${JSON.stringify(k)}: ['${v[0]}', '${v[1]}'],`).join('\n');
fs.writeFileSync('data/players-meta.js', `// 選手の生年月日と現所属クラブへの加入日
// [生年月日 YYYY-MM-DD, 加入日 YYYY-MM-DD]（不明は空文字）
// 出典: fantasy.premierleague.com/api/bootstrap-static（birth_date / team_join_date）
//       premierleague.com 公式API footballapi.pulselive.com（FPL に居ない選手の生年月日）
// 生成: node tools/build-players-meta.js <bootstrap-static.json> <plplayers.json>

const PLAYER_META = {
${body}
};
`);
