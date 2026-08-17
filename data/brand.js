// クラブのエンブレムとブランドカラー
// opta: Premier League が使う Opta チームコード（エンブレム画像のキー）
// color: premierleague.com の公式スタイルシートで各クラブに定義されている背景色
// 画像は Premier League のCDNを参照（オフライン時はフォールバック表示）

const TEAM_BRAND = {
  ARS: { opta: 't3',  color: '#e20613' },
  AVL: { opta: 't7',  color: '#480024' },
  BOU: { opta: 't91', color: '#ce0a17' },
  BRE: { opta: 't94', color: '#c10000' },
  BHA: { opta: 't36', color: '#0054a5' },
  CHE: { opta: 't8',  color: '#001489' },
  COV: { opta: 't9',  color: '#009edb' },
  CRY: { opta: 't31', color: '#ee2e24' },
  EVE: { opta: 't11', color: '#00009e' },
  FUL: { opta: 't54', color: '#000000' },
  HUL: { opta: 't88', color: '#f6a22e' },
  IPS: { opta: 't40', color: '#2461a1' },
  LEE: { opta: 't2',  color: '#ffd600' },
  LIV: { opta: 't14', color: '#d10011' },
  MCI: { opta: 't43', color: '#7ab2e1' },
  MUN: { opta: 't1',  color: '#b90006' },
  NEW: { opta: 't4',  color: '#231f20' },
  NFO: { opta: 't17', color: '#eb0024' },
  SUN: { opta: 't56', color: '#dc0714' },
  TOT: { opta: 't6',  color: '#000a3c' },
};

const BADGE_BASE = 'https://resources.premierleague.com/premierleague/badges';

const badgeUrl = (teamId) => {
  const b = TEAM_BRAND[teamId];
  return b ? `${BADGE_BASE}/${b.opta}.svg` : null;
};

const badgeUrlPng = (teamId, size = 50) => {
  const b = TEAM_BRAND[teamId];
  return b ? `${BADGE_BASE}/${size}/${b.opta}.png` : null;
};
