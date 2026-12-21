'use strict';
// 貓咪貴族的回合（規則書 6.4 鳥鳴、6.5 白天、6.6 傍晚）。install(R, T)：R = root.js 的 module 物件，T = root-game.js 回合骨架的工具與登記處。
// 白天的 ts.step：'craft'（6.5 開頭：可製作任意張）→ 第一個行動做完就變 'actions'，之後製作會被拒絕。
// 每個行動：先驗證（丟錯 = 沒動、不扣行動數），最後才結算並扣 1。spend-bird 不是行動，不扣也不結束製作。
const D = require('./root-data');
const { err } = require('./game');
const { MAP, MARQUISE: M } = D;

const TYPES = ['sawmill', 'workshop', 'recruiter'];
const NAME = { sawmill: '鋸木廠', workshop: '工坊', recruiter: '招募所' };
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色（伏擊牌也算花色，2.1.5）

function install(R, T) {
  const { CL } = T;
  const count = (g, pid, c, type) => g.board[c].buildings.filter((b) => b.pid === pid && b.type === type).length;
  const spots = (g, pid, type) => CL.flatMap((c) => Array(count(g, pid, c, type)).fill(c)); // 每棟建築一項，同空地的會重複
  const woodAt = (g, pid, c) => g.board[c].tokens.filter((t) => t.pid === pid && t.type === 'wood').length;
  const inHand = (p, id) => p.hand.find((c) => c.id === id) ?? err('你沒有這張牌');
  const discard = (g, p, card) => { p.hand.splice(p.hand.indexOf(card), 1); R.toDiscard(g, card); }; // 支配卡進可被拿取區（3.3.3）
  // 一個行動：先看行動數，fn 驗證並結算（丟錯 = 什麼都沒變），成功才扣 1，並放棄還沒用的第二次移動（6.5.2）、結束製作步驟
  const spend = (g, fn) => {
    if (g.ts.actionsLeft < 1) err('行動數不足');
    fn();
    g.ts.actionsLeft--; g.ts.marchLeft = 0; g.ts.step = 'actions';
  };

  T.turn('marquise', {
    ts: () => ({ actionsLeft: M.actions, marchLeft: 0, recruited: false }),
    enter: {
      birdsong(g, p) { // 6.4：每間鋸木廠放 1 個木頭；供應不夠就由玩家選
        const mills = spots(g, p.id, 'sawmill'), room = R.supply(g, p.id, 'wood');
        if (mills.length <= room) for (const c of mills) R.place(g, p.id, c, 'wood');
        else if (room > 0) R.ask(g, p.id, 'place-wood', { n: room });
      },
      daylight(g) { g.ts.step = 'craft'; },
      evening(g, p) { // 6.6：抽 1 張加每個已翻開的加抽格；超過 5 張的棄牌由骨架接著做
        g.ts.marchLeft = 0; // 結束白天 = 放棄沒用的第二次移動（6.5.2）
        R.draw(g, p.id, D.marquiseDraw(T.onMap(g, p.id, 'recruiter')));
      },
    },
  });

  R.PENDING['place-wood'] = {
    view: (g, pend, p) => ({ n: pend.n, clearings: spots(g, p.id, 'sawmill') }),
    auto: (g, pend, p) => ({ type: 'place-wood', clearings: spots(g, p.id, 'sawmill').slice(0, pend.n) }),
    respond(g, pend, p, a) {
      const left = spots(g, p.id, 'sawmill'), pick = a.clearings;
      if (!Array.isArray(pick) || pick.length !== pend.n) err(`木頭不夠每間鋸木廠放，請選 ${pend.n} 間`);
      for (const c of pick) { const i = left.indexOf(c); if (i < 0) err('選的空地沒有這麼多鋸木廠'); left.splice(i, 1); }
      for (const c of pick) R.place(g, p.id, c, 'wood');
      const amounts=[...new Set(pick)].map(c=>'空地 '+c+' ×'+pick.filter(x=>x===c).length);
      T.log(g, p.name+' 生產木材，'+amounts.join('、'));
    },
  };

  const day = { phase: 'daylight', faction: 'marquise' };

  // ---- 製作（6.2.1、6.5 開頭）----
  T.act('craft', day, (g, p, a) => {
    if (g.ts.step !== 'craft') err('製作要在行動之前');
    R.craft(g, p.id, a.card, a.clearings);
  });

  // ---- 額外行動：花一張鳥牌 +1（不是行動）----
  T.act('spend-bird', day, (g, p, a) => {
    const card = inHand(p, a.card);
    if (card.suit !== 'bird') err('只能花鳥牌換額外行動');
    discard(g, p, card);
    g.ts.actionsLeft += M.birdBonus;
    T.log(g, p.name+' 花鳥牌增加 '+M.birdBonus+' 次行動');
  });

  // ---- 6.5.1 戰鬥 ----
  T.act('battle', day, (g, p, a) => spend(g, () => { const c = T.clearing(a.clearing); R.startBattle(g, p.id, c, T.battleTarget(g, p, c, a.target)); }));

  // ---- 6.5.2 行軍：最多兩次移動。第一次扣 1 個行動並留下一次免費的；做別的行動或結束白天就作廢 ----
  T.act('march', day, (g, p, a) => {
    const from = T.clearing(a.from), to = T.clearing(a.to);
    if (g.ts.marchLeft > 0) { R.move(g, p.id, from, to, a.n); g.ts.marchLeft = 0; return; }
    spend(g, () => R.move(g, p.id, from, to, a.n));
    g.ts.marchLeft = 1;
  });

  // Each recruiter has one slot. Legacy clients omit clearings and keep the deterministic default.
  T.act('recruit', day, (g, p, a) => spend(g, () => {
    if (g.ts.recruited) err('每回合只能招募一次');
    const at = spots(g, p.id, 'recruiter');
    if (!at.length) err('地圖上沒有招募所');
    const n = Math.min(at.length, R.supply(g, p.id, 'warrior'));
    if (!n) err('供應區沒有戰士了');
    const slots = [...at], selected = a.clearings ?? at.slice(0, n);
    if (!Array.isArray(selected) || selected.length !== n) err('請為每名可招募的戰士選擇招募所');
    for (const c of selected) {
      const index = slots.indexOf(c);
      if (index < 0) err('這裡沒有可用的招募所');
      slots.splice(index, 1);
    }
    for (const c of selected) R.place(g, p.id, c, 'warrior', 1);
    T.log(g, p.name + ' 在空地 ' + selected.join('、') + ' 招募戰士');
    g.ts.recruited = true;
  }));

  // ---- 6.5.4 建造 ----
  // 蓋的是軌道上最左邊剩下的那棟：地圖上有 onMap 棟 = 它在第 onMap 格（開局已有 1 棟在地圖上，所以第一次蓋是第 1 格）。花費與得分都看這一格
  // 木頭可以來自選定空地，以及和它連成一片、全由你統治的空地（6.5.4 II）
  function payment(g, pid, c, cost, wood) {
    if (typeof wood !== 'object' || wood === null || Array.isArray(wood)) err('木頭要用 { 空地: 數量 } 指定');
    const comp = new Set([c]), q = [c];
    for (const x of q) for (const y of MAP[x].adj) if (!comp.has(y) && R.ruler(g, y) === pid) { comp.add(y); q.push(y); }
    const use = {};
    for (const [k, n] of Object.entries(wood)) {
      const x = Number(k);
      if (!Number.isInteger(n) || n < 0) err('木頭數量要是 0 以上的整數');
      if (!n) continue;
      if (!comp.has(x)) err(`空地 ${k} 的木頭不能用：它要和建造的空地連成一片你統治的空地`);
      use[x] = (use[x] || 0) + n;
    }
    for (const [x, n] of Object.entries(use)) if (n > woodAt(g, pid, Number(x))) err(`空地 ${x} 沒有 ${n} 個木頭`);
    const sum = Object.values(use).reduce((s, n) => s + n, 0);
    if (sum !== cost) err(`這棟建築要付 ${cost} 個木頭，你付了 ${sum} 個`);
    return use;
  }
  T.act('build', day, (g, p, a) => spend(g, () => {
    const type = a.building, c = T.clearing(a.clearing); // 欄位叫 building：act 的 a.type 已經是動作名稱
    if (!TYPES.includes(type)) err('請選擇鋸木廠、工坊或招募所');
    const onMap = T.onMap(g, p.id, type);
    if (onMap >= M.supply[type]) err(`${NAME[type]}已經全部蓋在地圖上了`);
    if (R.ruler(g, c) !== p.id) err('你必須統治這個空地才能建造');
    if (!R.canPlace(g, p.id, c, type)) err('這個空地沒有空格位，或供應區沒有這種建築了');
    const use = payment(g, p.id, c, M.costs[onMap], a.wood ?? {});
    for (const [x, n] of Object.entries(use)) { // 付木頭：直接從標記清單拿掉
      const tokens = g.board[x].tokens;
      for (let i = 0; i < n; i++) tokens.splice(tokens.findIndex((t) => t.pid === p.id && t.type === 'wood'), 1);
    }
    R.place(g, p.id, c, type);
    const sources=Object.entries(use).map(([x,n])=>'空地 '+x+' ×'+n);
    T.log(g, p.name+' 在空地 '+c+' 建造'+NAME[type]+(sources.length?'，使用木材 '+sources.join('、'):''));
    R.score(g, p.id, M.points[type][onMap], `建造${NAME[type]}`);
  }));

  // ---- 6.5.5 加班：花一張同花色的牌，在那裡的鋸木廠放 1 個木頭 ----
  T.act('overwork', day, (g, p, a) => spend(g, () => {
    const c = T.clearing(a.clearing), card = inHand(p, a.card);
    if (!fits(card, MAP[c].suit)) err('要花一張和這個空地同花色的牌（鳥牌通用）');
    if (!count(g, p.id, c, 'sawmill')) err('這個空地沒有你的鋸木廠');
    if (!R.canPlace(g, p.id, c, 'wood')) err('供應區沒有木頭了');
    discard(g, p, card);
    R.place(g, p.id, c, 'wood');
    T.log(g, p.name+' 在空地 '+c+' 加班，生產 1 木材');
  }));
}

module.exports = { install };
