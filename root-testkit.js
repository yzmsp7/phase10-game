'use strict';
// Root 多人局的測試工具，只給 root*.test.js 用，不進正式引擎、不是測試檔（node 不會單獨跑它）。
// 正式的 FACTIONS 目前只有貓與鷹，所以 3、4 人局要靠這裡的假派系 test-a / test-b 才開得起來：
// 鳥歌自動過、白天只能 end-phase / march / battle、傍晚抽 1 張。register(R) 把它們登記進 R（root.js 或 root-game.js 的 module 物件），回傳還原函式；測試結束一定要呼叫，R 是共用的。
const FAKES = { 'test-a': 3, 'test-b': 4 }; // 鍵 = 派系，值 = setupOrder（貓 1、鷹 2 之後）

function register(R) {
  const T = R.T, saved = {};
  for (const [k, order] of Object.entries(FAKES)) {
    saved[k] = { f: R.FACTIONS[k], t: T?.turns[k] };
    R.FACTIONS[k] = { name: k, setupOrder: order, total: { warrior: 10 }, craft: 'workshop' };
    if (!T) continue; // 只有核心（沒有回合骨架）時，只登記派系
    T.turn(k, { enter: { evening: (g, p) => { R.draw(g, p.id, 1); } } });
    T.act('march', { phase: 'daylight', faction: k }, (g, p, a) => R.move(g, p.id, T.clearing(a.from), T.clearing(a.to), a.n));
    T.act('battle', { phase: 'daylight', faction: k }, (g, p, a) => { const c = T.clearing(a.clearing); R.startBattle(g, p.id, c, T.battleTarget(g, p, c, a.target)); });
  }
  return () => {
    for (const k of Object.keys(FAKES)) {
      if (saved[k].f) R.FACTIONS[k] = saved[k].f; else delete R.FACTIONS[k];
      if (!T) continue;
      if (saved[k].t) T.turns[k] = saved[k].t; else delete T.turns[k];
    }
  };
}

module.exports = { FAKES, register };
