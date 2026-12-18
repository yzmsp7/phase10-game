'use strict';
// root-eyrie.js（林地王朝的回合：鳥鳴加命令、白天製作與逐欄執行、動亂、傍晚）的測試 + 隨機模擬 + 突變檢查。node root-eyrie.test.js，沒框架。
// 測試名稱開頭是規則書條號（Law of Root, Oct 2020）；核心（root.js）與骨架（root-game.js）的規則測試在 root.test.js / root-game.test.js，不重複。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { shuffle } = require('./game');

let R = require('./root-game'); // 真的引擎（含真的 Eyrie 回合）；突變檢查時會暫時換成被改壞的副本
const CL = Array.from({ length: 12 }, (_, i) => i + 1);
const COLS = D.DECREE_ORDER, LEADER_KEYS = Object.keys(D.LEADERS);
const ORDERS = [['marquise', 'eyrie'], ['eyrie', 'marquise']];

// ---- 測試登記（突變檢查要能只重跑一部分）----
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const runSome = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });

// ---- 場景工具（跟 root-game.test.js 同一套，多了 Eyrie 專用的）----
const PS = { marquise: { id: 'M', name: '貓', faction: 'marquise' }, eyrie: { id: 'E', name: '鳥', faction: 'eyrie' } };
function fresh({ keep = 1, leader = 'builder', order = ['eyrie', 'marquise'] } = {}) {
  const g = R.create(order.map((f) => PS[f]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep });
  R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  return g;
}
function blank(g) { // 所有牌回牌堆、棋盤清空、供應回滿（命令表與領袖不動）
  for (const p of g.players) { g.deck.push(...p.hand.splice(0), ...p.persistent.splice(0)); p.items.length = 0; p.vp = 0; delete p.peek; }
  g.deck.push(...g.discard.splice(0));
  g.deck.sort((a, b) => a.id - b.id);
  for (const c of CL) g.board[c] = { warriors: {}, buildings: [], tokens: [] };
  g.itemSupply = { ...D.ITEM_SUPPLY }; g.crafted = []; g.pending = []; g.battle = null; g.log = []; g.forceDice = undefined;
  return g;
}
const start = (g, seat = 0) => { g.pending = []; g.battle = null; R.T.begin(g, seat); R.settle(g); return g; }; // 以目前盤面開始 seat 的新回合，自動跑到第一個停點
const W = (g, c, pid, n) => { g.board[c].warriors[pid] = n; };
const B = (g, c, pid, type) => g.board[c].buildings.push({ pid, type });
const TK = (g, c, pid, type) => g.board[c].tokens.push({ pid, type });
const pl = (g, pid) => g.players.find((p) => p.id === pid);
function give(g, pid, name, suit) {
  const i = g.deck.findIndex((c) => c.name === name && (!suit || c.suit === suit));
  assert.ok(i >= 0, `牌堆沒有 ${name} ${suit ?? ''}`);
  const [c] = g.deck.splice(i, 1);
  pl(g, pid).hand.push(c);
  return c;
}
function perm(g, pid, name) { const c = give(g, pid, name); const p = pl(g, pid); p.hand.splice(p.hand.indexOf(c), 1); p.persistent.push(c); return c; }
function onTop(g, name, suit) { const i = g.deck.findIndex((c) => c.name === name && (!suit || c.suit === suit)); assert.ok(i >= 0); g.deck.push(...g.deck.splice(i, 1)); }
const dice = (g, a, b) => { g.forceDice = [a, b]; };
const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
const bt = (g, c, pid, type) => g.board[c].buildings.filter((b) => b.pid === pid && (!type || b.type === type)).length;
const kinds = (g) => g.pending.map((p) => p.kind);
const act = (g, pid, a) => R.act(g, pid, a);
const userErr = (f, re) => assert.throws(f, (e) => e.user === true && re.test(e.message), `應丟出使用者錯誤 ${re}`);
const snap = (g) => JSON.stringify(g);
const refuse = (g, pid, a, re) => { const before = snap(g); userErr(() => R.act(g, pid, a), re); assert.equal(snap(g), before, `被拒絕的動作不能動到狀態 ${JSON.stringify(a)}`); };
const clearDecoys = (g) => { const out = []; while (g.pending.length && R.decoy(g)) { out.push(g.pending[0].kind); R.autoPlay(g, g.pending[0].who); } return out; };
const E = (g) => pl(g, 'E');
const decreeCards = (e) => COLS.flatMap((c) => e.decree[c]);
const names = (cards) => cards.map((c) => c.name);

// Eyrie 白天：乾淨盤面、E 在座位 0（預設）。setup 在回合開始前擺；直接跳過鳥鳴（免得緊急命令抽到不確定的牌）。
// Loyal Vizier 一定在命令表上（真的遊戲也是）；viz 省略 = 預先標記為「這回合已執行」好讓測試不用理它們（動亂時照樣計分、搬家）；viz: true = 它們也要被執行
function dayG(setup = () => {}, { leader = 'builder', viz = false, order = ['eyrie', 'marquise'] } = {}) {
  const g = blank(fresh({ leader, order })), e = E(g);
  setup(g);
  g.pending = []; g.battle = null;
  R.T.begin(g, g.players.indexOf(e)); g.phase = 'daylight'; g.ts.step = 'decree-craft';
  if (!viz) g.ts.done.push(...decreeCards(e).filter((x) => x.vizier).map((x) => x.id));
  R.settle(g);
  return g;
}
const SUITS = ['fox', 'bunny', 'mouse', 'bird'];
const put = (g, col, name, suit) => { // 直接把牌放進命令表。name 也可以直接寫花色（挑牌堆裡第一張該花色的非伏擊牌，同花色要好幾張時用）
  const c = SUITS.includes(name) ? (() => { const i = g.deck.findIndex((x) => x.suit === name && x.kind !== 'ambush'); const [x] = g.deck.splice(i, 1); pl(g, 'E').hand.push(x); return x; })() : give(g, 'E', name, suit), e = E(g);
  e.hand.splice(e.hand.indexOf(c), 1); e.decree[col].push(c); return c;
};
const real = (g, col) => E(g).decree[col].filter((x) => !x.vizier); // 命令表某欄上不含 Vizier 的牌
const run = (g, card, params) => act(g, 'E', { type: 'decree', card: card.id, ...params });
const go = (g) => act(g, 'E', { type: 'decree-go' });
const addCards = (...pairs) => ({ type: 'decree-add', cards: pairs.map(([card, col]) => ({ card: card.id, col })) });
const end = (g) => act(g, 'M', { type: 'end-phase' }); // 侯爵夫人（座位 1）結束階段

// ======== 開局 7.3.3 / 7.3.4 ========
test('7.3.4 Loyal Viziers: 2 bird cards (outside the 50-card deck) tucked into the chosen leader\'s columns, public; 7.3.3 leader slot filled, nobody deposed (every leader, both seat orders)', () => {
  for (const order of ORDERS) for (const L of LEADER_KEYS) {
    const g = fresh({ leader: L, order }), e = E(g);
    assert.deepEqual(Object.keys(e.decree), COLS, '命令表的欄由左到右');
    const vz = COLS.flatMap((c) => e.decree[c].map((x) => [c, x]));
    assert.equal(vz.length, 2);
    assert.deepEqual(vz.map(([c]) => c).sort(), [...D.LEADERS[L].viziers].sort(), `${L} 的 Vizier 欄位`);
    for (const [, x] of vz) { assert.equal(x.name, 'Loyal Vizier'); assert.equal(x.suit, 'bird'); assert.equal(x.vizier, true); }
    assert.deepEqual(vz.map(([, x]) => x.id).sort((a, b) => a - b), [50, 51]);
    const inGame = [...g.deck, ...g.discard, ...g.players.flatMap((p) => [...p.hand, ...p.persistent])].map((c) => c.id).sort((a, b) => a - b);
    assert.deepEqual(inGame, Array.from({ length: 50 }, (_, i) => i), 'Vizier 不在 50 張牌裡');
    assert.equal(e.leader, L); assert.deepEqual(e.deposed, []);
    const v = R.view(g, 'M').players.find((p) => p.id === 'E');
    assert.deepEqual(COLS.flatMap((c) => v.decree[c].map((x) => x.name)), ['Loyal Vizier', 'Loyal Vizier'], '命令表是公開的'); assert.equal(v.leader, L);
  }
});

// ======== 7.4 鳥鳴 ========
test('7.4.1 emergency orders: with no cards in hand draw one; with cards, draw nothing', () => {
  let g = blank(fresh()); onTop(g, 'Anvil'); start(g);
  assert.equal(g.phase, 'birdsong'); assert.equal(g.ts.step, 'decree-add'); assert.deepEqual(names(E(g).hand), ['Anvil']);
  g = blank(fresh()); give(g, 'E', 'Root Tea', 'mouse'); give(g, 'E', 'Sword'); const deck = g.deck.length; start(g);
  assert.equal(E(g).hand.length, 2); assert.equal(g.deck.length, deck); assert.equal(g.ts.step, 'decree-add');
  g = blank(fresh()); g.discard.push(...g.deck.splice(0)); start(g); assert.equal(E(g).hand.length, 1, '牌堆空了先洗棄牌堆（2.1.2）再抽'); // 2.1.2
});
test('7.4.1 / 7.4.2 nothing to draw (deck and discard both empty) and still no card: nothing can be added, birdsong moves on to daylight', () => {
  const g = blank(fresh()); B(g, 2, 'E', 'roost'); g.deck.length = 0; g.discard.length = 0; start(g);
  assert.equal(E(g).hand.length, 0); assert.equal(g.phase, 'daylight'); assert.equal(g.ts.step, 'decree-craft'); assert.deepEqual(g.pending, []);
});
test('7.4.2 add to the decree: one or two cards, each to any column, a column holds any number; the rest stay in hand and the decree is public', () => {
  const g = blank(fresh()); B(g, 9, 'E', 'roost'); const a = give(g, 'E', 'Anvil'), b = give(g, 'E', 'Sword'), c = give(g, 'E', 'Root Tea', 'mouse'); start(g);
  refuse(g, 'E', { type: 'decree-add', cards: [] }, /1 或 2 張/);
  refuse(g, 'E', { type: 'decree-add', cards: 'x' }, /1 或 2 張/);
  refuse(g, 'E', addCards([a, 'recruit'], [b, 'move'], [c, 'build']), /1 或 2 張/);
  refuse(g, 'E', addCards([a, 'nope']), /欄位/);
  refuse(g, 'E', { type: 'decree-add', cards: [{ card: 49, col: 'move' }] }, /沒有這張牌/);
  refuse(g, 'E', { type: 'decree-add', cards: [null] }, /欄位|沒有這張牌/);
  refuse(g, 'E', addCards([a, 'move'], [a, 'build']), /同一張牌/);
  refuse(g, 'M', addCards([a, 'move']), /還沒輪到/);
  act(g, 'E', addCards([a, 'build'], [b, 'build'])); // 同一欄放 2 張
  assert.deepEqual(names(real(g, 'build')), ['Anvil', 'Sword']); assert.deepEqual(names(E(g).hand), ['Root Tea']);
  assert.equal(g.phase, 'daylight', '加完且沒有選用效果，進白天'); assert.equal(g.ts.step, 'decree-craft');
  assert.deepEqual(names(R.view(g, 'M').players.find((p) => p.id === 'E').decree.build), ['Anvil', 'Sword'], '對手看得到');
  const h = blank(fresh()); B(h, 9, 'E', 'roost'); const x = give(h, 'E', 'Anvil'); give(h, 'E', 'Sword'); start(h); act(h, 'E', addCards([x, 'recruit'])); assert.deepEqual(names(real(h, 'recruit')), ['Anvil'], '只加 1 張也可以'); assert.equal(E(h).hand.length, 1);
  for (const col of COLS) { const k = blank(fresh()); B(k, 9, 'E', 'roost'); const y = give(k, 'E', 'Anvil'); start(k); act(k, 'E', addCards([y, col])); assert.ok(E(k).decree[col].includes(y), `${col} 欄`); }
});
test('7.4.2 only one of the added cards may be a bird card (ambush cards of the bird suit are birds; a fox ambush is not); the decree must be added to before birdsong ends', () => {
  const g = blank(fresh()); B(g, 9, 'E', 'roost'); const b1 = give(g, 'E', 'Birdy Bindle'), b2 = give(g, 'E', 'Arms Trader'), amb = give(g, 'E', 'Ambush', 'bird'), fox = give(g, 'E', 'Ambush', 'fox'), tea = give(g, 'E', 'Root Tea', 'mouse'); start(g);
  refuse(g, 'E', addCards([b1, 'move'], [b2, 'move']), /最多只能加 1 張鳥牌/);
  refuse(g, 'E', addCards([amb, 'move'], [b1, 'build']), /最多只能加 1 張鳥牌/);
  refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/);
  refuse(g, 'E', { type: 'decree-go' }, /現在不是白天/); refuse(g, 'E', { type: 'craft', card: tea.id, clearings: [] }, /現在不是白天/); refuse(g, 'E', { type: 'decree', card: b1.id, clearing: 1 }, /現在不是白天/);
  act(g, 'E', addCards([fox, 'move'], [amb, 'battle'])); assert.deepEqual(real(g, 'move').map((c) => c.id), [fox.id]); assert.deepEqual(real(g, 'battle').map((c) => c.id), [amb.id], '一張鳥牌加一張非鳥牌');
  const h = blank(fresh()); B(h, 9, 'E', 'roost'); const only = give(h, 'E', 'Birdy Bindle'); start(h); act(h, 'E', addCards([only, 'build'])); assert.equal(real(h, 'build').length, 1, '只加 1 張鳥牌也可以');
});
test('7.4.3 a new roost: with no roost on the map, place 1 roost and 3 warriors in the clearing with the fewest warriors (all players\' warriors count); after the cards are added', () => {
  const g = blank(fresh()); for (const c of CL) if (c !== 8) W(g, c, 'M', 1); const a = give(g, 'E', 'Anvil'); start(g);
  assert.equal(bt(g, 8, 'E', 'roost'), 0, '7.4.2 之前還沒放'); act(g, 'E', addCards([a, 'move']));
  assert.deepEqual([bt(g, 8, 'E', 'roost'), w(g, 8, 'E')], [1, 3]); assert.deepEqual(g.pending, []);
  assert.equal(CL.reduce((n, c) => n + bt(g, c, 'E', 'roost'), 0), 1);
  const h = blank(fresh()); W(h, 7, 'M', 5); for (const c of CL) if (c !== 7 && c !== 2) W(h, c, 'E', 1); W(h, 2, 'E', 2); const b = give(h, 'E', 'Anvil'); start(h); act(h, 'E', addCards([b, 'move']));
  assert.deepEqual(kinds(h), ['new-roost'], '所有玩家的戰士都算：7 號有 5 個貓；最少的是並列的 1');
  assert.deepEqual(h.pending[0].options.sort((x, y) => x - y), [1, 3, 4, 5, 6, 8, 9, 10, 11, 12]); assert.equal(h.pending[0].who, 'E');
  const x = blank(fresh()); for (const c of CL) if (c !== 8) W(x, c, 'E', 1); const x1 = give(x, 'E', 'Anvil'); start(x); act(x, 'E', addCards([x1, 'move'])); assert.equal(bt(x, 8, 'E', 'roost'), 1, '自己的戰士也算在內：8 號是 0');
});
test('7.4.3 new roost: a tie is chosen by the player (only among the tied clearings); a roost already on the map means no new roost', () => {
  const g = blank(fresh()); const a = give(g, 'E', 'Anvil'); start(g); act(g, 'E', addCards([a, 'move']));
  assert.deepEqual(kinds(g), ['new-roost']); assert.equal(g.turn, g.players.findIndex((p) => p.id === 'E')); assert.equal(g.phase, 'birdsong');
  assert.deepEqual(g.pending[0].options, CL, '空盤面：全部並列');
  assert.deepEqual(R.view(g, 'E').pending.options, CL); assert.equal(R.view(g, 'M').pending.options, undefined, '細節只給本人');
  refuse(g, 'M', { type: 'new-roost', clearing: 4 }, /還沒輪到/); refuse(g, 'E', { type: 'new-roost', clearing: 99 }, /戰士最少/); refuse(g, 'E', { type: 'end-phase' }, /先回應/);
  act(g, 'E', { type: 'new-roost', clearing: 4 }); assert.deepEqual([bt(g, 4, 'E', 'roost'), w(g, 4, 'E')], [1, 3]); assert.equal(g.phase, 'daylight');
  const h = blank(fresh()); B(h, 9, 'E', 'roost'); const b = give(h, 'E', 'Anvil'); start(h); act(h, 'E', addCards([b, 'move'])); assert.deepEqual(h.pending, []); assert.equal(bt(h, 9, 'E', 'roost'), 1); assert.equal(CL.reduce((n, c) => n + bt(h, c, 'E', 'roost'), 0), 1);
  const u = blank(fresh()); for (const c of CL) W(u, c, 'M', 1); W(u, 6, 'M', 0); delete u.board[6].warriors.M; const u1 = give(u, 'E', 'Anvil'); start(u); act(u, 'E', addCards([u1, 'move'])); assert.equal(bt(u, 6, 'E', 'roost'), 1, '唯一最少的自動放');
});
test('7.4.3 new roost: only clearings where the roost can be placed are compared (full slots and the keep clearing are skipped); fewer than 3 warriors left in supply places what is left (2.5)', () => {
  const g = blank(fresh()); for (const c of CL) if (c !== 8 && c !== 1 && c !== 6) W(g, c, 'M', 1);
  B(g, 8, 'M', 'sawmill'); B(g, 8, 'M', 'workshop'); TK(g, 1, 'M', 'keep'); B(g, 6, 'M', 'recruiter'); // 8 滿格、1 是要塞（E 不能放）、6 有廢墟又蓋了一棟 = 滿格；都是 0 個戰士，但不能放
  const a = give(g, 'E', 'Anvil'); start(g); act(g, 'E', addCards([a, 'move']));
  assert.deepEqual(kinds(g), ['new-roost']); assert.ok([1, 6, 8].every((c) => !g.pending[0].options.includes(c)), `選項 ${g.pending[0].options}`); assert.equal(g.pending[0].options.length, 9);
  const h = blank(fresh()); for (const c of CL) if (c !== 12) W(h, c, 'M', 1); W(h, 3, 'E', 18); const b = give(h, 'E', 'Anvil'); start(h); act(h, 'E', addCards([b, 'move']));
  assert.deepEqual([bt(h, 12, 'E', 'roost'), w(h, 12, 'E')], [1, 2], '供應只剩 2 個戰士：放 2 個');
  const z = blank(fresh()); for (const c of CL) if (c !== 12) W(z, c, 'M', 1); W(z, 3, 'E', 10); W(z, 4, 'E', 10); const z1 = give(z, 'E', 'Anvil'); start(z); act(z, 'E', addCards([z1, 'move'])); // 20 個戰士都在地圖上
  assert.deepEqual([bt(z, 12, 'E', 'roost'), w(z, 12, 'E')], [1, 0], '供應是 0 個戰士：只放棲木，不丟錯'); assert.equal(z.phase, 'daylight');
  const f = blank(fresh()); const types = ['sawmill', 'workshop', 'recruiter']; let k = 0; for (const c of CL) for (let i = 0; i < D.openSlots(c); i++) B(f, c, 'M', types[Math.floor(k++ / 6)]);
  assert.equal(k, 18); const c1 = give(f, 'E', 'Anvil'); start(f); act(f, 'E', addCards([c1, 'move'])); assert.equal(CL.reduce((n, c) => n + bt(f, c, 'E', 'roost'), 0), 0, '整張地圖沒有空格：放不了，不卡住'); assert.equal(f.phase, 'daylight');
});

// ======== 7.5.1 製作 ========
test('7.5.1 / 7.2.1 craft: roosts craft before the decree is resolved; the first decree action (or decree-go) closes crafting; a refused craft does not close it; Marquise-only actions are refused', () => {
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); B(x, 2, 'E', 'roost'); give(x, 'E', 'Root Tea', 'mouse'); give(x, 'E', 'Anvil'); put(x, 'recruit', 'mouse'); put(x, 'recruit', 'bird'); }, { leader: 'commander' });
  const [tea, anvil] = E(g).hand;
  assert.equal(g.ts.step, 'decree-craft');
  refuse(g, 'E', { type: 'craft', card: anvil.id, clearings: [2] }, /花色/); assert.equal(g.ts.step, 'decree-craft');
  act(g, 'E', { type: 'craft', card: tea.id, clearings: [7] }); assert.deepEqual(E(g).items, ['tea']); assert.equal(g.ts.step, 'decree-craft', '製作不關閉製作步驟');
  refuse(g, 'E', { type: 'craft', card: anvil.id, clearings: [7] }, /每個製作點每回合只能用一次|花色/);
  refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/);
  refuse(g, 'E', { type: 'recruit' }, /不能做這個動作/); refuse(g, 'E', { type: 'spend-bird', card: anvil.id }, /不能做這個動作/); refuse(g, 'E', { type: 'march', from: 1, to: 5, n: 1 }, /不能做這個動作/);
  run(g, real(g, 'recruit')[0], { clearing: 7 }); assert.equal(g.ts.step, 'decree');
  refuse(g, 'E', { type: 'craft', card: anvil.id, clearings: [2] }, /製作要在執行命令之前/);
  const h = dayG((x) => { B(x, 7, 'E', 'roost'); give(x, 'E', 'Root Tea', 'mouse'); put(x, 'recruit', 'mouse'); });
  go(h); assert.equal(h.ts.step, 'decree'); refuse(h, 'E', { type: 'craft', card: E(h).hand[0].id, clearings: [7] }, /製作要在執行命令之前/);
  refuse(h, 'E', { type: 'decree-go' }, /現在不能這樣做/);
});
test('7.2.3 / 7.8.1 craft scoring: an item is worth only 1 VP to the Eyrie unless the leader is the Builder (the card\'s VP); persistent effects score nothing', () => {
  for (const [leader, vp] of [['builder', 2], ['charismatic', 1], ['commander', 1], ['despot', 1]]) {
    const g = dayG((x) => { B(x, 7, 'E', 'roost'); give(x, 'E', 'Root Tea', 'mouse'); }, { leader });
    act(g, 'E', { type: 'craft', card: E(g).hand[0].id, clearings: [7] }); assert.equal(E(g).vp, vp, leader);
  }
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); give(x, 'E', 'Cobbler'); }, { leader: 'builder' }); B(g, 3, 'E', 'roost'); B(g, 5, 'E', 'roost'); // Cobbler 要 2 個兔子製作點；3、5 是兔子
  act(g, 'E', { type: 'craft', card: E(g).hand[0].id, clearings: [3, 5] }); assert.deepEqual(names(E(g).persistent), ['Cobbler']); assert.equal(E(g).vp, 0);
});

// ======== 7.5.2 命令表 ========
test('7.5.2 I recruit: place a warrior in a clearing with your roost whose suit matches the card; a bird card matches any suit', () => {
  const g = dayG((x) => { B(x, 1, 'E', 'roost'); B(x, 2, 'E', 'roost'); W(x, 1, 'E', 1); put(x, 'recruit', 'fox'); put(x, 'recruit', 'bird'); });
  const [anvil, bindle] = real(g, 'recruit');
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 2 }, /花色/); refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 12 }, /沒有你的棲木/);
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 99 }, /空地不存在/); refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 'x' }, /空地不存在/); refuse(g, 'E', { type: 'decree', card: anvil.id }, /空地不存在/);
  refuse(g, 'E', { type: 'decree', card: 999, clearing: 1 }, /命令表上沒有這張牌/); refuse(g, 'M', { type: 'decree', card: anvil.id, clearing: 1 }, /還沒輪到/);
  run(g, anvil, { clearing: 1 }); assert.equal(w(g, 1, 'E'), 2); assert.ok(g.ts.done.includes(anvil.id)); assert.equal(g.phase, 'daylight');
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 1 }, /已經執行過/);
  run(g, bindle, { clearing: 2 }); assert.equal(w(g, 2, 'E'), 1, '鳥牌配任何花色（2 號是老鼠）');
  assert.equal(g.active, 1, '命令表做完，進傍晚，換貓'); assert.deepEqual(real(g, 'recruit').map((c) => c.id), [anvil.id, bindle.id], '命令表的牌留著');
});
test('7.5.2 I / 7.8.2 Charismatic places two warriors per Recruit (only what the supply has left, 2.5); only the Charismatic', () => {
  const mk = (leader, onBoard) => dayG((x) => { B(x, 1, 'E', 'roost'); if (onBoard) W(x, 5, 'E', onBoard); put(x, 'recruit', 'fox'); }, { leader });
  let g = mk('charismatic', 0); run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.equal(w(g, 1, 'E'), 2);
  g = mk('builder', 0); run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.equal(w(g, 1, 'E'), 1);
  g = mk('charismatic', 19); run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.equal(w(g, 1, 'E'), 1, '供應只剩 1 個：放 1 個');
  g = mk('charismatic', 20); go(g); assert.deepEqual(kinds(g), ['new-leader'], '供應是 0 個戰士：完全做不了 = 動亂');
});
test('7.5.2 II move: from a clearing matching the card suit, at least one warrior, adjacent, you must rule the origin or the destination (tied Eyrie rules); a bird card matches any origin', () => {
  const g = dayG((x) => { W(x, 1, 'E', 3); W(x, 5, 'E', 1); put(x, 'move', 'fox'); put(x, 'move', 'bird'); });
  const [anvil, bindle] = real(g, 'move');
  refuse(g, 'E', { type: 'decree', card: anvil.id, from: 5, to: 2, n: 1 }, /花色/); refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 5, n: 0 }, /至少/);
  refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 5, n: 4 }, /沒有這麼多/); refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 7, n: 1 }, /相鄰/);
  refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 99, n: 1 }, /空地不存在/); refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 5 }, /至少/); refuse(g, 'E', { type: 'decree', card: anvil.id, from: 1, to: 5, n: 1.5 }, /至少/);
  run(g, anvil, { from: 1, to: 5, n: 2 }); assert.deepEqual([w(g, 1, 'E'), w(g, 5, 'E')], [1, 3]);
  run(g, bindle, { from: 5, to: 2, n: 3 }); assert.deepEqual([w(g, 5, 'E'), w(g, 2, 'E')], [0, 3], '鳥牌：5 號是兔子也能出發');
  const r = dayG((x) => { W(x, 1, 'E', 2); W(x, 1, 'M', 3); W(x, 5, 'M', 1); W(x, 6, 'E', 1); W(x, 2, 'E', 1); put(x, 'move', 'fox'); put(x, 'move', 'fox'); });
  refuse(r, 'E', { type: 'decree', card: real(r, 'move')[0].id, from: 1, to: 5, n: 1 }, /統治/);
  run(r, real(r, 'move')[0], { from: 6, to: 2, n: 1 }); assert.equal(w(r, 2, 'E'), 2, '出發的 6 號沒有別人 = 我統治');
  const t = dayG((x) => { W(x, 1, 'E', 2); W(x, 1, 'M', 2); put(x, 'move', 'fox'); }); run(t, real(t, 'move')[0], { from: 1, to: 5, n: 2 }); assert.equal(w(t, 5, 'E'), 2, '平手 = Eyrie 統治（7.2.2）');
  const d = dayG((x) => { W(x, 1, 'E', 2); W(x, 1, 'M', 3); W(x, 5, 'E', 1); put(x, 'move', 'fox'); }); run(d, real(d, 'move')[0], { from: 1, to: 5, n: 1 }); assert.equal(w(d, 5, 'E'), 2, '我統治目的地也行');
});
test('7.5.2 III battle: in a clearing matching the card suit where you have warriors and the enemy has a piece; the battle runs its pendings, then the decree goes on', () => {
  const g = dayG((x) => { W(x, 8, 'E', 3); W(x, 8, 'M', 1); W(x, 5, 'E', 2); W(x, 1, 'E', 2); W(x, 7, 'E', 2); B(x, 7, 'M', 'sawmill'); put(x, 'battle', 'fox'); put(x, 'battle', 'mouse'); });
  const [anvil, sword] = real(g, 'battle');
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 5 }, /花色/); refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 12 }, /沒有戰士/); refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 1 }, /沒有任何棋子/);
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 99 }, /空地不存在/);
  dice(g, 0, 0); run(g, anvil, { clearing: 8 }); assert.ok(g.battle); assert.deepEqual(kinds(g), ['ambush']); assert.equal(g.turn, 1, '防守方先決定');
  refuse(g, 'E', { type: 'decree', card: sword.id, clearing: 7 }, /還沒輪到/); refuse(g, 'M', { type: 'decree', card: sword.id, clearing: 7 }, /先回應/);
  assert.deepEqual(clearDecoys(g), ['ambush']); assert.equal(g.battle, null); assert.deepEqual(g.pending, []); assert.equal(g.phase, 'daylight');
  dice(g, 0, 0); run(g, sword, { clearing: 7 }); clearDecoys(g); assert.equal(bt(g, 7, 'M'), 0, '毫無防禦：多 1 擊，鋸木廠被移除'); assert.equal(E(g).vp, 1, '3.2.1');
  assert.equal(g.active, 1, '命令表做完，進傍晚');
  const s = dayG((x) => { perm(x, 'E', 'Scouting Party'); W(x, 8, 'E', 1); W(x, 8, 'M', 3); put(x, 'battle', 'fox'); }); dice(s, 3, 3); go(s); run(s, real(s, 'battle')[0], { clearing: 8 });
  assert.equal(s.battle, null, 'Scouting Party：整場自動打完'); assert.equal(w(s, 8, 'E'), 0); assert.deepEqual(s.pending, [], '這張牌已經執行了，不是動亂'); assert.equal(s.active, 1); assert.equal(E(s).leader, 'builder');
  const t = dayG((x) => { W(x, 8, 'E', 1); W(x, 8, 'M', 3); put(x, 'battle', 'fox'); put(x, 'battle', 'fox'); }); dice(t, 3, 3); run(t, real(t, 'battle')[0], { clearing: 8 }); clearDecoys(t);
  assert.deepEqual(kinds(t), ['new-leader'], '戰士被打光，同欄剩下的牌做不了 = 動亂');
});
test('7.5.2 IV build: a roost in a clearing you rule (tied counts) whose suit matches the card, with no roost of yours, an open slot, and a roost in supply', () => {
  const g = dayG((x) => { W(x, 12, 'E', 2); W(x, 12, 'M', 1); W(x, 9, 'E', 1); W(x, 9, 'M', 2); W(x, 11, 'E', 1); W(x, 11, 'M', 1); put(x, 'build', 'fox'); put(x, 'build', 'mouse'); });
  const [anvil, sword] = real(g, 'build');
  refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 9 }, /花色/); refuse(g, 'E', { type: 'decree', card: sword.id, clearing: 9 }, /統治/); refuse(g, 'E', { type: 'decree', card: anvil.id, clearing: 1 }, /統治/);
  run(g, anvil, { clearing: 12 }); assert.equal(bt(g, 12, 'E', 'roost'), 1); assert.equal(g.phase, 'daylight');
  run(g, sword, { clearing: 11 }); assert.equal(bt(g, 11, 'E', 'roost'), 1, '11 號平手：Eyrie 統治'); assert.equal(g.active, 1);
  const h = dayG((x) => { W(x, 12, 'E', 2); B(x, 12, 'E', 'roost'); put(x, 'build', 'fox'); }); refuse(h, 'E', { type: 'decree', card: real(h, 'build')[0].id, clearing: 12 }, /已經有/);
  const f = dayG((x) => { W(x, 12, 'E', 2); B(x, 12, 'M', 'sawmill'); put(x, 'build', 'fox'); }); refuse(f, 'E', { type: 'decree', card: real(f, 'build')[0].id, clearing: 12 }, /空格位/); // 12 號 2 格 - 廢墟 - 鋸木廠
  const s = dayG((x) => { for (const c of [2, 3, 4, 5, 7, 8, 9]) B(x, c, 'E', 'roost'); W(x, 12, 'E', 2); put(x, 'build', 'fox'); }); go(s); assert.deepEqual(kinds(s), ['new-leader'], '棲木全部在地圖上：做不了 = 動亂');
  const k = dayG((x) => { W(x, 12, 'E', 2); TK(x, 12, 'M', 'keep'); put(x, 'build', 'fox'); }); go(k); assert.deepEqual(kinds(k), ['new-leader'], '要塞所在的空地不能放（6.2.2）');
});
test('7.5.2 columns resolve left to right (recruit, move, battle, build), the cards of one column in any order, each exactly once; empty columns are skipped', () => {
  const g = dayG((x) => { B(x, 1, 'E', 'roost'); B(x, 5, 'E', 'roost'); W(x, 7, 'E', 2); W(x, 12, 'E', 2); put(x, 'build', 'fox'); put(x, 'move', 'mouse'); put(x, 'recruit', 'fox'); put(x, 'recruit', 'bunny'); });
  const [a1, b1] = real(g, 'recruit'), [mv] = real(g, 'move'), [bd] = real(g, 'build');
  refuse(g, 'E', { type: 'decree', card: mv.id, from: 7, to: 3, n: 1 }, /先把「招募」欄/); refuse(g, 'E', { type: 'decree', card: bd.id, clearing: 12 }, /先把「招募」欄/);
  run(g, b1, { clearing: 5 }); refuse(g, 'E', { type: 'decree', card: mv.id, from: 7, to: 3, n: 1 }, /先把「招募」欄/); refuse(g, 'E', { type: 'decree', card: b1.id, clearing: 5 }, /已經執行過/);
  run(g, a1, { clearing: 1 }); refuse(g, 'E', { type: 'decree', card: bd.id, clearing: 12 }, /先把「移動」欄/);
  run(g, mv, { from: 7, to: 3, n: 1 }); run(g, bd, { clearing: 12 }); assert.equal(g.active, 1);
  const h = dayG((x) => { W(x, 12, 'E', 2); put(x, 'build', 'fox'); }); run(h, real(h, 'build')[0], { clearing: 12 }); assert.equal(bt(h, 12, 'E', 'roost'), 1, '前面三欄都沒牌：直接做第四欄');
  const e = dayG(() => {}); go(e); assert.equal(e.active, 1, '空命令表：什麼都不用做，進傍晚（不是動亂）'); assert.equal(E(e).leader, 'builder');
});
test('7.5.2 / 7.7 you cannot choose a card you cannot take; turmoil comes only when every remaining card of the column fails, right when that happens', () => {
  const g = dayG((x) => { B(x, 1, 'E', 'roost'); W(x, 4, 'E', 2); put(x, 'recruit', 'fox'); put(x, 'recruit', 'mouse'); put(x, 'move', 'mouse'); put(x, 'build', 'fox'); });
  const [anvil, sword] = real(g, 'recruit');
  go(g); assert.deepEqual(g.pending, [], '還有做得了的牌：不動亂'); assert.equal(g.phase, 'daylight');
  refuse(g, 'E', { type: 'decree', card: sword.id, clearing: 1 }, /花色/); assert.equal(E(g).leader, 'builder');
  run(g, anvil, { clearing: 1 }); assert.deepEqual(kinds(g), ['new-leader'], 'Sword 做不了 → 馬上動亂'); assert.equal(g.ts.step, 'turmoil');
  const h = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'fox'); put(x, 'move', 'mouse'); }); run(h, real(h, 'recruit')[0], { clearing: 1 }); assert.deepEqual(kinds(h), ['new-leader'], '下一欄整欄做不了也動亂');
  const k = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'fox'); put(x, 'recruit', 'fox'); }); run(k, real(k, 'recruit')[1], { clearing: 1 }); assert.deepEqual(k.pending, []); run(k, real(k, 'recruit')[0], { clearing: 1 }); assert.equal(k.active, 1, '兩張都做完，沒動亂');
  const o = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'mouse'); put(x, 'recruit', 'fox'); }); go(o); assert.deepEqual(o.pending, [], '第一張做不了、第二張做得了：不動亂'); run(o, real(o, 'recruit')[1], { clearing: 1 }); assert.deepEqual(kinds(o), ['new-leader'], '剩下的第一張也做不了 = 動亂');
});
test('7.7.1 humiliate: lose 1 VP per bird card on the decree, Loyal Viziers and cards already resolved included; the score never goes below 0', () => {
  const mk = (vp) => dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); put(x, 'build', 'bird'); put(x, 'move', 'bird'); put(x, 'move', 'mouse'); x.players.find((p) => p.id === 'E').vp = vp; }, { leader: 'commander', viz: true });
  let g = mk(5); go(g); assert.equal(E(g).vp, 5 - 4, '2 個 Vizier + 2 張鳥牌');
  g = mk(2); go(g); assert.equal(E(g).vp, 0, '不會低於 0'); assert.ok(g.log.some((l) => l.includes('-2 分')) && !g.log.some((l) => l.includes('-4 分')), '只記實際扣掉的');
  g = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'bird'); put(x, 'recruit', 'mouse'); x.players.find((p) => p.id === 'E').vp = 5; }); run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.equal(E(g).vp, 5 - 3, '已經執行過的鳥牌也算：Vizier 2 張 + 剛執行的 1 張');
  g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); x.players.find((p) => p.id === 'E').vp = 5; }); go(g); assert.equal(E(g).vp, 5 - 2, '命令表上只有 2 張 Vizier（鳥牌）：扣 2');
  const e = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { viz: true, leader: 'despot' }); go(e); assert.equal(E(e).vp, 0, '只有 Vizier，分數本來就是 0');
});
test('7.7.2 purge: every card on the decree except the Loyal Viziers goes to the discard pile (resolved ones too); the Viziers stay', () => {
  const g = dayG((x) => { B(x, 1, 'E', 'roost'); W(x, 1, 'M', 5); put(x, 'recruit', 'fox'); put(x, 'move', 'mouse'); put(x, 'build', 'bird'); put(x, 'build', 'bunny'); }, { leader: 'builder' }); // 1 號被貓統治：移動做不了
  const before = COLS.flatMap((c) => real(g, c)).map((c) => c.id).sort((a, b) => a - b);
  run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.deepEqual(kinds(g), ['new-leader']);
  assert.deepEqual(g.discard.map((c) => c.id).sort((a, b) => a - b), before, '4 張（含已執行的）都進棄牌堆'); assert.deepEqual(COLS.flatMap((c) => E(g).decree[c]).map((c) => c.vizier), [true, true]);
  assert.ok(!g.discard.some((c) => c.vizier), 'Vizier 不會進棄牌堆');
});
test('7.7.3 depose: the leader is flipped face down (public), a new one is chosen from those face up, the Loyal Viziers tuck into the new leader\'s columns', () => {
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'builder' }); go(g);
  assert.deepEqual(kinds(g), ['new-leader']); assert.equal(E(g).leader, null); assert.deepEqual(E(g).deposed, ['builder']); assert.equal(g.turn, g.players.findIndex((p) => p.id === 'E'));
  assert.deepEqual(g.pending[0].options, ['charismatic', 'commander', 'despot']); assert.deepEqual(R.view(g, 'E').pending.options, ['charismatic', 'commander', 'despot']);
  refuse(g, 'E', { type: 'new-leader', leader: 'builder' }, /面朝上/); refuse(g, 'E', { type: 'new-leader', leader: 'nobody' }, /面朝上/); refuse(g, 'E', { type: 'new-leader' }, /面朝上/);
  refuse(g, 'M', { type: 'new-leader', leader: 'despot' }, /還沒輪到/); refuse(g, 'E', { type: 'end-phase' }, /先回應/); refuse(g, 'E', { type: 'decree-go' }, /先回應/);
  act(g, 'E', { type: 'new-leader', leader: 'despot' });
  assert.equal(E(g).leader, 'despot'); assert.deepEqual(E(g).deposed, ['builder']);
  const cols = COLS.filter((c) => E(g).decree[c].some((x) => x.vizier)); assert.deepEqual(cols, D.LEADERS.despot.viziers, 'Vizier 搬到 despot 指定的欄（移動、建造）');
  assert.deepEqual(COLS.map((c) => E(g).decree[c].length), [0, 1, 0, 1]);
  assert.deepEqual(R.view(g, 'M').players.find((p) => p.id === 'E').deposed, ['builder'], '蓋住的領袖是公開的');
  // 第二次、第三次動亂：面朝上的越來越少
  const h = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'builder' }); E(h).deposed = ['charismatic']; go(h); assert.deepEqual(h.pending[0].options, ['commander', 'despot']);
  const i = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'builder' }); E(i).deposed = ['charismatic', 'commander']; go(i); assert.deepEqual(i.pending[0].options, ['despot']); act(i, 'E', { type: 'new-leader', leader: 'despot' }); assert.equal(E(i).leader, 'despot');
});
test('7.7.3 I a new clutch: with no leader face up, flip them all face up (literal: all four, the just-deposed one included), then choose', () => {
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'commander' }); E(g).deposed = ['builder', 'charismatic', 'despot']; go(g);
  assert.deepEqual(g.pending[0].options, LEADER_KEYS, '四位全部翻回面朝上，包含剛廢黜的 commander'); assert.deepEqual(E(g).deposed, [], '沒有蓋住的領袖了');
  act(g, 'E', { type: 'new-leader', leader: 'commander' }); assert.equal(E(g).leader, 'commander'); assert.deepEqual(COLS.filter((c) => E(g).decree[c].some((x) => x.vizier)), D.LEADERS.commander.viziers);
  const h = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'despot' }); E(h).deposed = ['builder', 'charismatic', 'commander']; go(h); assert.deepEqual(h.pending[0].options, LEADER_KEYS); act(h, 'E', { type: 'new-leader', leader: 'builder' }); assert.deepEqual(E(h).deposed, []);
  const k = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'builder' }); // 連續 5 次動亂：不會卡住，領袖永遠唯一
  for (let i = 0; i < 5; i++) {
    go(k); assert.deepEqual(kinds(k), ['new-leader']); act(k, 'E', { type: 'new-leader', leader: k.pending[0].options[0] }); assert.equal(k.active, 1);
    assert.equal(new Set([E(k).leader, ...E(k).deposed]).size, E(k).deposed.length + 1); assert.ok(E(k).deposed.length <= 3);
    end(k); k.board[7].buildings = k.board[7].buildings.filter((x) => x.pid !== 'E'); // 下一個 Eyrie 回合：沒有棲木，任何招募都做不了 = 再一次動亂
    start(k, 0); k.phase = 'daylight'; k.ts.step = 'decree-craft'; put(k, 'recruit', 'fox'); R.settle(k);
  }
});
test('7.7.4 rest: turmoil ends Daylight and Evening begins (7.6 scoring and drawing happen as usual), no more decree actions this turn', () => {
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); B(x, 2, 'E', 'roost'); B(x, 5, 'E', 'roost'); put(x, 'recruit', 'fox'); put(x, 'build', 'mouse'); x.players.find((p) => p.id === 'E').vp = 0; }, { leader: 'builder' });
  go(g); act(g, 'E', { type: 'new-leader', leader: 'despot' });
  assert.equal(g.active, 1, '白天結束、傍晚跑完，換貓'); assert.equal(E(g).vp, D.eyrieScore(3)); assert.equal(E(g).hand.length, D.eyrieDraw(3)); assert.deepEqual(g.pending, []);
  assert.equal(g.ts.seat, 1, '新回合是貓的'); refuse(g, 'E', { type: 'decree', card: 0, clearing: 1 }, /還沒輪到/);
});
test('7.8 leaders: after turmoil the new leader\'s ability is the one in force (Builder craft VP, Commander extra hit, Despot extra point, Charismatic double recruit); the old one is gone', () => {
  const turmoilTo = (from, to) => { const g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: from }); go(g); act(g, 'E', { type: 'new-leader', leader: to }); assert.equal(E(g).leader, to); return g; };
  const craftVp = (g) => { const before = E(g).vp; B(g, 7, 'E', 'roost'); const tea = give(g, 'E', 'Root Tea', 'mouse'); R.craft(g, 'E', tea.id, [7]); return E(g).vp - before; };
  assert.equal(craftVp(turmoilTo('commander', 'builder')), 2, 'Builder：無視 Disdain，得卡面 2 分'); assert.equal(craftVp(turmoilTo('builder', 'commander')), 1, '離開 Builder 後只得 1 分');
  const hits = (g) => { blank(g); W(g, 8, 'E', 3); W(g, 8, 'M', 3); dice(g, 1, 1); R.startBattle(g, 'E', 8, 'M'); clearDecoys(g); return 3 - w(g, 8, 'M'); };
  assert.equal(hits(turmoilTo('builder', 'commander')), 2, 'Commander：攻擊多 1 擊'); assert.equal(hits(turmoilTo('commander', 'builder')), 1, '離開 Commander 後沒有');
  const despot = (g) => { blank(g); W(g, 8, 'E', 2); B(g, 8, 'M', 'sawmill'); dice(g, 0, 0); R.startBattle(g, 'E', 8, 'M'); clearDecoys(g); return E(g).vp; };
  assert.equal(despot(turmoilTo('builder', 'despot')), 2, 'Despot：移除建築 +1（加上 3.2.1 的 1）'); assert.equal(despot(turmoilTo('despot', 'builder')), 1);
  const g = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'charismatic' }); run(g, real(g, 'recruit')[0], { clearing: 1 }); assert.equal(w(g, 1, 'E'), 2);
  const h = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'fox'); put(x, 'recruit', 'mouse'); }, { leader: 'charismatic' }); run(h, real(h, 'recruit')[0], { clearing: 1 }); assert.deepEqual(kinds(h), ['new-leader'], '動亂');
  act(h, 'E', { type: 'new-leader', leader: 'builder' }); const j = dayG((x) => { B(x, 1, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'builder' }); run(j, real(j, 'recruit')[0], { clearing: 1 }); assert.equal(w(j, 1, 'E'), 1);
});

// ======== 7.6 傍晚 ========
test('7.6 evening: score the rightmost empty roost space (0 roosts = 0) and draw 1 plus uncovered draw bonuses; over 5 cards you discard down to 5 (0..7 roosts)', () => {
  for (let n = 0; n <= 7; n++) {
    const g = dayG((x) => { for (let i = 0; i < n; i++) B(x, CL[i], 'E', 'roost'); }); go(g);
    assert.equal(E(g).vp, D.eyrieScore(n), `${n} 個棲木的得分`); assert.equal(E(g).hand.length, Math.min(5, D.eyrieDraw(n)), `${n} 個棲木的抽牌`); assert.equal(g.active, 1);
  }
  const d = dayG(() => {}); R.draw(d, 'E', 4); go(d); assert.deepEqual(d.pending, []); assert.equal(E(d).hand.length, 5, '4 + 1 = 5 張，不用棄'); const d6 = dayG(() => {}); R.draw(d6, 'E', 5); go(d6); assert.deepEqual(kinds(d6), ['discard'], '5 + 1 = 6 張，要棄 1 張');
  const o = dayG((x) => { for (const c of [1, 2, 3, 4, 5, 6]) B(x, c, 'E', 'roost'); }); R.draw(o, 'E', 4); go(o); assert.deepEqual(kinds(o), ['discard']); assert.equal(o.pending[0].who, 'E'); R.autoPlay(o, 'E'); assert.equal(E(o).hand.length, 5); assert.equal(o.active, 1);
});
test('7.4 / 7.5 / 7.6 a whole turn through the real turn flow: birdsong add, craft, every column, evening; the decree persists into the next Eyrie turn and is resolved again', () => {
  const g = blank(fresh({ leader: 'charismatic' })); B(g, 1, 'E', 'roost'); B(g, 2, 'E', 'roost'); W(g, 1, 'E', 3); W(g, 1, 'M', 1); give(g, 'E', 'Anvil'); give(g, 'E', 'Root Tea', 'mouse'); start(g);
  const [anvil, tea] = E(g).hand; act(g, 'E', addCards([anvil, 'move'])); assert.equal(g.phase, 'daylight');
  act(g, 'E', { type: 'craft', card: tea.id, clearings: [2] }); assert.equal(E(g).vp, 1); go(g);
  const vz = E(g).decree.recruit[0], vb = E(g).decree.battle[0];
  run(g, vz, { clearing: 2 }); assert.equal(w(g, 2, 'E'), 2, 'Charismatic 招募 2 個'); assert.equal(g.ts.done.length, 1);
  refuse(g, 'E', { type: 'decree', card: vb.id, clearing: 1 }, /先把「移動」欄/);
  run(g, anvil, { from: 1, to: 5, n: 1 }); assert.deepEqual([w(g, 1, 'E'), w(g, 5, 'E')], [2, 1]);
  dice(g, 0, 0); run(g, vb, { clearing: 1 }); clearDecoys(g); assert.deepEqual([g.battle, g.pending], [null, []]);
  assert.equal(g.active, 1, '傍晚自己跑完，換侯爵夫人'); assert.equal(E(g).vp, 1 + D.eyrieScore(2)); assert.equal(E(g).hand.length, D.eyrieDraw(2));
  end(g); assert.equal(g.active, 0); assert.equal(g.phase, 'birdsong'); assert.deepEqual(g.ts.done, [], '新回合的進度重來');
  assert.deepEqual([real(g, 'move')[0].id, E(g).decree.recruit.length, E(g).decree.battle.length], [anvil.id, 1, 1], '命令表跨回合保留（Anvil 與兩張 Vizier 都還在）');
  const next = E(g).hand[0]; act(g, 'E', addCards([next, 'build'])); go(g);
  run(g, E(g).decree.recruit[0], { clearing: 1 }); assert.equal(w(g, 1, 'E'), 4, '上回合的牌這回合又要執行一次');
});

// ======== 暗中資訊 ========
test('1.2.1 privacy: the opponent never sees the Eyrie hand (only the count), everything else of the decree is public; two worlds differing only in the Eyrie hand look the same to the Marquise', () => {
  const mk = (names) => { const g = blank(fresh({ order: ['marquise', 'eyrie'] })); for (const [n, s] of names) give(g, 'E', n, s); B(g, 3, 'E', 'roost'); W(g, 3, 'E', 2); return g; };
  const A = mk([['Foxfolk Steel'], ['Sword'], ['Root Tea', 'mouse']]), Bw = mk([['Birdy Bindle'], ['Arms Trader'], ['Woodland Runners']]);
  for (const g of [A, Bw]) { start(g, 1); }
  const seen = (g) => JSON.stringify(R.view(g, 'M'));
  assert.equal(seen(A), seen(Bw), '鳥鳴開始時，貓的 view 跟 E 的手牌無關');
  for (const n of ['Foxfolk Steel', 'Sword', 'Birdy Bindle', 'Arms Trader', 'Woodland Runners']) assert.ok(!seen(A).includes(n), `view 洩漏 ${n}`);
  const vE = R.view(A, 'E'); assert.deepEqual(names(vE.hand), ['Foxfolk Steel', 'Sword', 'Root Tea']);
  const vM = R.view(A, 'M'); assert.equal(vM.players.find((p) => p.id === 'E').hand, undefined); assert.equal(vM.players.find((p) => p.id === 'E').handCount, 3);
  act(A, 'E', addCards([E(A).hand[0], 'battle'])); const after = R.view(A, 'M'); assert.deepEqual(names(after.players.find((p) => p.id === 'E').decree.battle), ['Foxfolk Steel'], '命令表是公開的');
  assert.equal(after.players.find((p) => p.id === 'E').handCount, 2); assert.ok(!JSON.stringify(after.hand).includes('Sword'));
  assert.ok(!JSON.stringify(after.players).includes('Sword'), '沒加進命令表的牌不洩漏');
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); give(x, 'E', 'Sword'); }); go(g); const v2 = R.view(g, 'M'); assert.deepEqual(v2.pending, { who: 'E', kind: 'new-leader' }, '貓只知道誰在決定什麼'); assert.ok(!JSON.stringify(v2).includes('"options"'));
  assert.deepEqual(R.view(g, 'E').pending.options, ['charismatic', 'commander', 'despot']);
});
test('1.2.1 privacy: whether a decision is asked never depends on the Eyrie hand contents (only on its size, public), so adding to the decree and turmoil look identical for any hand', () => {
  for (const hand of [[['Birdy Bindle'], ['Arms Trader']], [['Anvil'], ['Sword']], [['Ambush', 'bird'], ['Ambush', 'fox']]]) {
    const g = blank(fresh({ order: ['marquise', 'eyrie'] })); for (const [n, s] of hand) give(g, 'E', n, s); B(g, 3, 'E', 'roost'); start(g, 1);
    assert.equal(g.ts.step, 'decree-add'); assert.deepEqual(g.pending, []); assert.equal(g.turn, 1); assert.equal(g.phase, 'birdsong');
  }
});

// ======== autoPlay（超時代打）========
test('autoPlay (timeout): adds one non-bird card if there is one, skips crafting, takes the first legal action for each card, picks the first face-up leader; never throws, always moves forward', () => {
  let g = blank(fresh()); B(g, 9, 'E', 'roost'); give(g, 'E', 'Birdy Bindle'); give(g, 'E', 'Anvil'); start(g); const n = E(g).hand.length;
  R.autoPlay(g, 'E'); assert.equal(E(g).hand.length, n - 1); assert.deepEqual(names(COLS.flatMap((c) => E(g).decree[c]).filter((c) => !c.vizier)), ['Anvil'], '盡量不加鳥牌'); assert.equal(g.ts.step, 'decree-craft');
  g = blank(fresh()); B(g, 9, 'E', 'roost'); give(g, 'E', 'Birdy Bindle'); give(g, 'E', 'Arms Trader'); start(g); R.autoPlay(g, 'E'); assert.equal(E(g).hand.length, 1, '只有鳥牌：加 1 張（不會加 2 張鳥牌）');
  g = dayG((x) => { B(x, 7, 'E', 'roost'); give(x, 'E', 'Root Tea', 'mouse'); put(x, 'recruit', 'fox'); put(x, 'recruit', 'mouse'); }); R.autoPlay(g, 'E'); assert.equal(g.ts.step, 'decree'); assert.equal(E(g).items.length, 0, '不製作');
  const second = real(g, 'recruit')[1].id; R.autoPlay(g, 'E'); assert.equal(g.ts.done.length, 3, '2 張 Vizier 預先標記 + 1'); assert.equal(g.ts.done[2], second, '第一張（狐狸，7 號是老鼠）做不了，選第一張做得了的');
  R.autoPlay(g, 'E'); assert.equal(g.active, 1, '做完命令表，傍晚自己跑完');
  g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }, { leader: 'commander' }); R.autoPlay(g, 'E'); assert.deepEqual(kinds(g), ['new-leader'], '不製作、開始執行命令：7 號是老鼠，狐狸牌做不了，馬上動亂'); const before = snap(g); R.autoPlay(g, 'M'); assert.equal(snap(g), before, '不是他的決定');
  R.autoPlay(g, 'E'); assert.equal(E(g).leader, 'builder', '第一位面朝上的領袖'); assert.equal(g.active, 1);
  g = blank(fresh()); for (const c of CL) if (c !== 8 && c !== 9) W(g, c, 'M', 1); give(g, 'E', 'Anvil'); start(g); R.autoPlay(g, 'E'); assert.deepEqual(kinds(g), ['new-roost']); R.autoPlay(g, 'E'); assert.equal(bt(g, 8, 'E', 'roost'), 1, '第一個並列的空地');
  g = dayG(() => {}); R.autoPlay(g, 'E'); assert.equal(g.active, 1, '空命令表');
});
test('autoPlay: end-phase never skips the decree (decree steps are not idle); the timer fallback still moves every Eyrie step forward', () => {
  for (const s of ['decree-add', 'decree-craft', 'decree', 'turmoil']) assert.ok(!R.T.idle.has(s), `${s} 不能是 idle`);
  let g = blank(fresh()); give(g, 'E', 'Anvil'); start(g); refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/);
  g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'mouse'); }); refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/); go(g); refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/);
  g = dayG((x) => { B(x, 7, 'E', 'roost'); put(x, 'recruit', 'fox'); }); go(g); refuse(g, 'E', { type: 'end-phase' }, /先回應/);
});
function autoRun(g, turnCap = 400) { // 只靠 autoPlay 一路走到有人 30 分或回合上限；每次呼叫都必須改變狀態（或遊戲已結束），否則就是卡死
  let turns = 0, ts0 = null;
  for (let calls = 0; g.status === 'play' && turns < turnCap; calls++) {
    assert.ok(calls < 30000, 'autoPlay 沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    const before = snap(g); R.autoPlay(g, g.players[g.turn].id);
    assert.notEqual(snap(g), before, `autoPlay 卡死：phase=${g.phase} step=${g.ts?.step} pending=${kinds(g)}`);
  }
  return g.status === 'over' ? 'over' : 'cap';
}
test('autoPlay: 40 full games from the start with both players on autoPlay, both seat orders, always progress and end with a winner of 30+ VP (or the turn cap)', () => {
  let won = 0;
  for (let i = 0; i < 40; i++) {
    const g = R.create((i % 2 ? ORDERS[0] : ORDERS[1]).map((f) => PS[f]));
    if (autoRun(g) === 'over') { won++; assert.ok(g.winners.length === 1 && pl(g, g.winners[0]).vp >= 30); }
  }
  assert.ok(won > 0, '至少有一局打到 30 分');
});

// ======== 邊界：玩家送來的垃圾資料 ========
test('boundary: junk cards, clearings, columns and payloads are user errors that change nothing (never a TypeError)', () => {
  const g = dayG((x) => { B(x, 7, 'E', 'roost'); W(x, 7, 'E', 2); give(x, 'E', 'Root Tea', 'mouse'); put(x, 'recruit', 'fox'); put(x, 'move', 'mouse'); put(x, 'battle', 'mouse'); put(x, 'build', 'mouse'); });
  const card = real(g, 'recruit')[0];
  for (const a of [{ type: 'decree' }, { type: 'decree', card: null }, { type: 'decree', card: 'x' }, { type: 'decree', card: {} }, { type: 'decree', card: card.id, clearing: {} }, { type: 'decree', card: card.id, clearing: [] }, { type: 'decree', card: card.id, clearing: 'length' }, { type: 'decree', card: card.id, clearing: -1 }, { type: 'decree', card: card.id, clearing: 1.5 }, { type: 'decree', card: card.id, clearing: NaN },
    { type: 'craft' }, { type: 'craft', card: 'x', clearings: 5 }, { type: 'craft', card: E(g).hand[0].id }, { type: 'decree-add' }, { type: 'new-leader' }, { type: 'new-roost' }, { type: 'toString' }, { type: '__proto__' }]) refuse(g, 'E', a, /./);
  const m = dayG((x) => { W(x, 1, 'E', 2); put(x, 'move', 'fox'); }), mv = real(m, 'move')[0];
  for (const a of [{ from: 'x', to: 5, n: 1 }, { from: 1, to: {}, n: 1 }, { from: 1, to: 5, n: '1' }, { from: 1, to: 5, n: -1 }, { from: 1, to: 5, n: Infinity }, { from: 1, to: 5, n: null }, { to: 5, n: 1 }, { from: 1, n: 1 }]) refuse(m, 'E', { type: 'decree', card: mv.id, ...a }, /空地不存在|至少|沒有這麼多/);
});

// ======== 3 到 4 人（M1）：Eyrie 戰鬥命令要選對象；支配卡在命令表上被動亂清掉 ========
// 假派系 test-a 只在這些測試裡登記（root-testkit.js），結束就還原。真的 Eyrie 回合；多人局用 R.create 直接開，跟 fresh() 同一套開局
const kit = require('./root-testkit');
const POOL3 = { M: { id: 'M', name: '貓', faction: 'marquise' }, E: { id: 'E', name: '鳥', faction: 'eyrie' }, A: { id: 'A', name: '甲', faction: 'test-a' } };
function multi3(fn) { const undo = kit.register(R); try { return fn(); } finally { undo(); } }
function game3(order = ['E', 'M', 'A'], leader = 'builder') {
  const g = R.create(order.map((i) => POOL3[i])); R.act(g, 'M', { type: 'setup-keep', clearing: 1 }); R.autoPlay(g, 'M'); R.act(g, 'E', { type: 'setup-leader', leader }); return g;
}
function day3(setup = () => {}) { // E 在座位 0，白天，命令表只有 Vizier（預先標記為已執行）
  const g = blank(game3()), e = E(g); g.availableDominance = []; setup(g); g.pending = []; g.battle = null;
  R.T.begin(g, 0); g.phase = 'daylight'; g.ts.step = 'decree-craft'; g.ts.done.push(...decreeCards(e).filter((x) => x.vizier).map((x) => x.id)); R.settle(g); return g;
}
const fought = (g, aName, dName) => g.log.some((l) => /在空地 \d+ 對 .* 發動戰鬥/.test(l) && l.startsWith(`${aName} `) && l.includes(`對 ${dName} 發動`));
test('7.5.2 III battle with 3 players: two enemies with pieces in the clearing need a target; a wrong or missing one is refused without burning the card; the options list each (clearing, target)', () => multi3(() => {
  const g = day3((x) => { W(x, 8, 'E', 4); W(x, 8, 'M', 2); W(x, 8, 'A', 2); W(x, 5, 'E', 2); W(x, 5, 'M', 1); put(x, 'battle', 'fox'); put(x, 'battle', 'mouse'); });
  const [fox, mouse] = real(g, 'battle'); go(g);
  refuse(g, 'E', { type: 'decree', card: fox.id, clearing: 8 }, /請選擇對象/); refuse(g, 'E', { type: 'decree', card: fox.id, clearing: 8, target: 'E' }, /不能選/); refuse(g, 'E', { type: 'decree', card: fox.id, clearing: 8, target: 'zzz' }, /不能選/);
  refuse(g, 'E', { type: 'decree', card: mouse.id, clearing: 5, target: 'A' }, /花色/); assert.ok(!g.ts.done.includes(fox.id), '被拒絕的命令不算執行');
  dice(g, 0, 0); run(g, fox, { clearing: 8, target: 'A' }); assert.equal(g.battle.defender, 'A', '打的是 A'); assert.ok(fought(g, '鳥', '甲')); clearDecoys(g);
}));
test('7.5.2 III battle with 3 players: one enemy in the clearing needs no target; a player who left is not a target; autoPlay picks the first legal (clearing, target) and never stalls', () => multi3(() => {
  const g = day3((x) => { W(x, 8, 'E', 4); W(x, 8, 'M', 2); put(x, 'battle', 'fox'); }); dice(g, 0, 0); go(g); run(g, real(g, 'battle')[0], { clearing: 8 }); assert.equal(g.battle.defender, 'M', '只有一位敵人：可省略'); clearDecoys(g);
  const h = day3((x) => { W(x, 8, 'E', 4); W(x, 8, 'M', 2); W(x, 8, 'A', 2); put(x, 'battle', 'fox'); }); go(h); R.leave(h, 'A'); run(h, real(h, 'battle')[0], { clearing: 8 }); assert.equal(h.battle.defender, 'M', '離開的人不是對象，剩一位可省略'); clearDecoys(h);
  const k = day3((x) => { W(x, 8, 'E', 4); W(x, 8, 'M', 2); W(x, 8, 'A', 2); put(x, 'battle', 'fox'); }); dice(k, 0, 0);
  for (let i = 0; i < 30 && k.status === 'play' && k.active === 0; i++) R.autoPlay(k, k.players[k.turn].id);
  assert.notEqual(k.active, 0, '超時代打走得完這個回合'); assert.ok(k.log.some((l) => /發動戰鬥/.test(l)), 'autoPlay 的戰鬥命令選了第一個合法對象，不是被動亂');
}));
test('7.5.2 III battle: with 2 players the decree battle action needs no target and the options are exactly the old clearing-only shape plus the single target', () => {
  const g = dayG((x) => { W(x, 8, 'E', 3); W(x, 8, 'M', 1); put(x, 'battle', 'fox'); }); go(g); dice(g, 0, 0);
  refuse(g, 'E', { type: 'decree', card: real(g, 'battle')[0].id, clearing: 8, target: 'E' }, /不能選/); run(g, real(g, 'battle')[0], { clearing: 8 }); assert.equal(g.battle.defender, 'M'); clearDecoys(g);
});
test('3.3.3 turmoil: a dominance card that sits in the decree (7.4.2 lets you add any hand card) goes to the available area, not the discard pile; the Viziers stay', () => multi3(() => {
  const g = day3((x) => { x.deck.sort((a, b) => a.id - b.id); }), e = E(g), d = g.deck.splice(g.deck.findIndex((c) => c.kind === 'dominance'), 1)[0], fox = g.deck.splice(g.deck.findIndex((c) => c.suit === 'fox' && c.kind !== 'ambush'), 1)[0];
  e.decree.build.push(d, fox); g.ts.done = decreeCards(e).filter((x) => x.vizier).map((x) => x.id); g.ts.step = 'decree'; // 建造欄只剩做不了的牌（沒有棲木、沒有統治）→ 動亂
  R.settle(g); assert.deepEqual(kinds(g), ['new-leader']); assert.ok(g.availableDominance.some((c) => c.id === d.id), '支配卡進可被拿取區'); assert.ok(!g.discard.some((c) => c.id === d.id)); assert.ok(g.discard.some((c) => c.id === fox.id), '其他牌進棄牌堆');
  assert.equal(decreeCards(e).filter((c) => c.vizier).length, 2);
}));
test('3.3.1 an Eyrie that activates a dominance card can no longer score — Evening roost points and Disdain-for-Trade crafting are no-ops', () => multi3(() => {
  const g = day3((x) => { E(x).vp = 10; B(x, 3, 'E', 'roost'); B(x, 6, 'E', 'roost'); B(x, 8, 'E', 'roost'); put(x, 'build', 'fox'); }), e = E(g), c = g.deck.splice(g.deck.findIndex((x) => x.kind === 'dominance'), 1)[0]; e.hand.push(c);
  act(g, 'E', { type: 'activate-dominance', card: c.id }); assert.equal(e.dominance.id, c.id); assert.equal(e.noScore, true);
  g.ts.done.push(...decreeCards(e).map((x) => x.id)); R.settle(g); assert.equal(e.vp, 10, '傍晚的棲木得分被忽略'); assert.ok(!g.log.some((l) => /鳥 \+\d+ 分（棲木/.test(l)));
}));

// ======== 隨機模擬 ========
const rnd = (n) => randomInt(n);
const pick = (a) => a[rnd(a.length)];
const sample = (a, k) => shuffle([...a]).slice(0, k);
const MAPADJ = Object.fromEntries(CL.map((c) => [c, D.MAP[c].adj]));
function invariants(g) {
  const E0 = g.players.find((p) => p.faction === 'eyrie'), M0 = g.players.find((p) => p.faction === 'marquise');
  const ids = [...g.deck, ...g.discard, ...g.players.flatMap((p) => [...p.hand, ...p.persistent])].map((c) => c.id);
  assert.ok(!ids.some((id) => id >= 50), 'Loyal Vizier 只能在命令表上');
  const all = [...ids, ...decreeCards(E0).map((c) => c.id)].sort((a, b) => a - b);
  assert.deepEqual(all, Array.from({ length: 52 }, (_, i) => i), '50 張牌 + 2 張 Vizier，每張恰在一處');
  assert.deepEqual(Object.keys(E0.decree), COLS, '命令表只有合法欄、順序固定');
  const tot = {};
  for (const c of CL) {
    const cell = g.board[c];
    for (const [pid, n] of Object.entries(cell.warriors)) { assert.ok(Number.isInteger(n) && n > 0, `空地 ${c} ${pid} 戰士 ${n}`); tot[pid + ':warrior'] = (tot[pid + ':warrior'] || 0) + n; }
    assert.ok(cell.buildings.length <= D.openSlots(c), `空地 ${c} 建築超過格位`);
    assert.ok(cell.buildings.filter((b) => b.pid === 'E').length <= 1, `空地 ${c} 有兩個棲木`);
    for (const x of [...cell.buildings, ...cell.tokens]) tot[x.pid + ':' + x.type] = (tot[x.pid + ':' + x.type] || 0) + 1;
  }
  assert.ok((tot['E:warrior'] || 0) <= 20, `戰士 ${tot['E:warrior']} > 20`); assert.ok((tot['E:roost'] || 0) <= 7, `棲木 ${tot['E:roost']} > 7`);
  for (const [k, n] of Object.entries(tot)) if (k.startsWith('M:')) assert.ok(n <= { warrior: 25, sawmill: 6, workshop: 6, recruiter: 6, wood: 8, keep: 1 }[k.slice(2)], `${k} 超過供應`);
  for (const p of g.players) { assert.ok(Number.isInteger(p.vp) && p.vp >= 0, `vp ${p.vp}`); assert.equal(new Set(p.persistent.map((c) => c.name)).size, p.persistent.length); }
  // 領袖唯一：目前領袖 + 蓋住的領袖互不重複；動亂選新領袖的空檔 leader 是 null
  const pend = g.pending.some((q) => q.kind === 'new-leader');
  assert.ok(E0.leader === null ? pend : LEADER_KEYS.includes(E0.leader), `leader ${E0.leader}`);
  assert.equal(new Set([E0.leader, ...E0.deposed]).size, E0.deposed.length + 1, '領袖唯一'); assert.ok(E0.deposed.every((l) => LEADER_KEYS.includes(l)));
  if (E0.leader) { // Vizier 在目前領袖指定的欄（動亂途中例外：廢黜到選新領袖之間）
    const where = COLS.flatMap((c) => E0.decree[c].filter((x) => x.vizier).map(() => c)).sort();
    assert.deepEqual(where, [...D.LEADERS[E0.leader].viziers].sort(), `Vizier 的欄位 ${E0.leader}`);
  }
  assert.equal(decreeCards(E0).filter((c) => c.vizier).length, 2);
  const items = Object.fromEntries(Object.keys(D.ITEM_SUPPLY).map((k) => [k, g.itemSupply[k] + g.players.flatMap((p) => p.items).filter((x) => x === k).length]));
  assert.deepEqual(items, D.ITEM_SUPPLY);
  assert.ok(Number.isInteger(g.turn) && g.turn >= 0 && g.turn < 2);
  if (g.status === 'play') {
    assert.equal(g.turn, g.pending.length ? g.players.findIndex((p) => p.id === g.pending[0].who) : g.active);
    assert.ok(g.ts && g.ts.seat === g.active);
    if (g.players[g.active] === E0) {
      assert.ok(Array.isArray(g.ts.done) && new Set(g.ts.done).size === g.ts.done.length, 'done 不重複');
      const dc = decreeCards(E0).map((c) => c.id); assert.ok(g.ts.done.every((id) => dc.includes(id) || g.ts.step === 'turmoil' || g.phase === 'evening'), 'done 是命令表上的牌');
      if (g.ts.step === 'decree' && g.phase === 'daylight') { // 由左到右：有沒執行的牌的欄，右邊不能有已執行的牌
        const left = COLS.map((c) => E0.decree[c].some((x) => !g.ts.done.includes(x.id))), doneIn = COLS.map((c) => E0.decree[c].some((x) => g.ts.done.includes(x.id)));
        COLS.forEach((c, i) => { if (left[i]) assert.ok(!doneIn.slice(i + 1).some(Boolean), `欄序：${c} 還有牌沒執行，右邊卻有執行過的`); });
      }
    }
  }
  if (g.battle) assert.ok(g.pending.length);
  if (g.status === 'over') assert.deepEqual([g.pending.length, g.battle], [0, null]);
  assert.ok(g.log.length <= 50);
}
const seen = {};
const hit = (k) => { seen[k] = (seen[k] || 0) + 1; };
const myW = (g, pid) => CL.filter((c) => w(g, c, pid));
// 獨立的「做得了嗎」：在複製的狀態上真的試一遍每個候選（不靠 root-eyrie.js 內部的任何函式），回傳第一個做得了的 decree 動作
function doableAct(g) {
  const e = E(g), col = COLS.find((c) => e.decree[c].some((x) => !g.ts.done.includes(x.id)));
  if (!col) return null;
  const cands = col === 'move' ? CL.flatMap((from) => MAPADJ[from].map((to) => ({ from, to, n: 1 }))) : CL.map((clearing) => ({ clearing }));
  for (const card of shuffle(e.decree[col].filter((x) => !g.ts.done.includes(x.id)))) for (const p of shuffle(cands)) {
    const a = { type: 'decree', card: card.id, ...p }, h = structuredClone(g);
    try { R.act(h, 'E', a); return a; } catch (err) { if (!err.user) throw err; }
  }
  return null;
}
function eyrieAct(g, e) {
  const hand = e.hand, s = g.ts.step, k = rnd(10);
  if (g.phase === 'birdsong' && s === 'decree-add') {
    const n = k < 7 ? 1 + rnd(2) : k < 9 ? 2 + rnd(2) : 0, cards = sample(hand, Math.min(n, hand.length)).map((c) => ({ card: c.id, col: k === 9 ? 'zzz' : pick(COLS) }));
    return { type: 'decree-add', cards: k === 9 && rnd(2) ? [] : cards };
  }
  if (g.phase === 'birdsong') return { type: pick(['end-phase', 'end-phase', 'royal-claim', 'stand-and-deliver']) };
  if (s === 'decree-craft' && k < 3) { const card = hand.length ? pick(hand) : { id: -1, cost: [] }, rs = CL.filter((c) => g.board[c].buildings.some((b) => b.pid === 'E')); return { type: 'craft', card: card.id, clearings: card.cost.map((su) => { const ok = rs.filter((c) => su === 'wild' || D.MAP[c].suit === su); return ok.length ? pick(ok) : pick(CL); }) }; }
  if (s === 'decree-craft' && k < 5) return { type: 'decree-go' };
  if (k < 6) { const a = doableAct(g); if (a) return a; }
  const cards = decreeCards(e), left = COLS.map((c) => e.decree[c].filter((x) => !g.ts.done.includes(x.id))).find((l) => l.length) ?? cards, card = pick(rnd(4) ? left : cards), col = COLS.find((c) => e.decree[c].includes(card)), ws = myW(g, 'E');
  const from = ws.length && rnd(5) ? pick(ws) : pick(CL);
  if (col === 'move') return { type: 'decree', card: card.id, from, to: pick(MAPADJ[from]), n: 1 + rnd(Math.max(1, w(g, from, 'E'))) };
  return { type: 'decree', card: card.id, clearing: col === 'battle' ? from : pick(CL) };
}
function marquiseAct(g, p) {
  const ws = myW(g, 'M'), at = (type) => CL.filter((c) => g.board[c].buildings.some((b) => b.pid === 'M' && b.type === type)), hand = p.hand, card = hand.length ? pick(hand) : { id: -1, cost: [] };
  switch (pick(['march', 'march', 'battle', 'battle', 'recruit', 'build', 'overwork', 'craft', 'end-phase', 'end-phase'])) {
    case 'march': { const from = ws.length ? pick(ws) : pick(CL); return { type: 'march', from, to: pick(MAPADJ[from]), n: 1 + rnd(Math.max(1, w(g, from, 'M'))) }; }
    case 'battle': return { type: 'battle', clearing: ws.length ? pick(ws) : pick(CL) };
    case 'recruit': return { type: 'recruit' };
    case 'build': { const building = pick(['sawmill', 'workshop', 'recruiter']), clearing = pick(CL), wood = {}; for (const c of CL) { const have = g.board[c].tokens.filter((t) => t.pid === 'M' && t.type === 'wood').length; if (have && !Object.keys(wood).length) wood[c] = Math.min(have, 1 + rnd(3)); } return { type: 'build', building, clearing, wood }; }
    case 'overwork': { const sm = at('sawmill'); return { type: 'overwork', card: card.id, clearing: sm.length ? pick(sm) : pick(CL) }; }
    case 'craft': { const wk = at('workshop'); return { type: 'craft', card: card.id, clearings: card.cost.map((s) => { const ok = wk.filter((c) => s === 'wild' || D.MAP[c].suit === s); return ok.length ? pick(ok) : pick(CL); }) }; }
    default: return { type: 'end-phase' };
  }
}
function randomReply(g) { // 只用 view 給的選項回覆
  const head = g.pending[0], v = R.view(g, head.who).pending, p = pl(g, head.who);
  switch (head.kind) {
    case 'ambush': case 'foil': case 'field-hospital': return { type: head.kind, card: v.cards.length && rnd(2) ? pick(v.cards) : null };
    case 'battle-effects': return { type: head.kind, use: sample(v.options, rnd(v.options.length + 1)) };
    case 'hits': return { type: 'hits', pieces: sample(v.options, v.n) };
    case 'discard': return { type: 'discard', cards: sample(p.hand.map((c) => c.id), v.n) };
    case 'place-wood': return { type: head.kind, clearings: sample(v.clearings, v.n) };
    case 'burrow-bank': return { type: head.kind, use: rnd(2) === 0 };
    case 'command-warren': return { type: head.kind, clearing: v.clearings.length && rnd(3) ? pick(v.clearings) : null };
    case 'cobbler': { if (!v.moves.length || !rnd(3)) return { type: head.kind, from: null }; const m = pick(v.moves); return { type: head.kind, from: m.from, to: m.to, n: 1 + rnd(m.max) }; }
    case 'new-roost': return { type: head.kind, clearing: pick(v.options) };
    case 'new-leader': return { type: head.kind, leader: pick(v.options) };
    default: throw new Error(`沒處理 ${head.kind}`);
  }
}
const GIFTS = ['Better Burrow Bank', 'Command Warren', 'Cobbler', 'Stand and Deliver!', 'Royal Claim', 'Tax Collector', 'Codebreakers', 'Scouting Party', 'Armorers', 'Sappers', 'Brutal Tactics'];
let CUR = null;
function fuzzGame() {
  const order = rnd(2) ? ORDERS[0] : ORDERS[1], g = fresh({ keep: pick(D.CORNERS), leader: pick(LEADER_KEYS), order });
  CUR = g; const e = E(g);
  for (const p of g.players) for (const name of sample(GIFTS, rnd(4))) { const i = g.deck.findIndex((c) => c.name === name); if (i >= 0 && !p.persistent.some((c) => c.name === name)) p.persistent.push(...g.deck.splice(i, 1)); }
  if (rnd(3) === 0) pl(g, 'M').vp = 20 + rnd(9);
  if (rnd(3) === 0) e.vp = 10 + rnd(18);
  if (rnd(4) === 0) for (const c of CL) g.board[c].buildings = g.board[c].buildings.filter((b) => b.pid !== 'E'); // 沒有棲木：走 7.4.3
  if (rnd(4) === 0) e.deposed = sample(LEADER_KEYS.filter((l) => l !== e.leader), rnd(3)); // 動亂時有機會走到 New Clutch
  R.settle(g); invariants(g);
  let turns = 0, ts0 = null, lastNo = g.turnNo;
  for (let step = 0; g.status === 'play' && turns <= 130; step++) {
    assert.ok(step < 7000, '模擬沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; if (turns > 130) break; }
    const head = g.pending[0], who = head ? head.who : g.players[g.active].id, p = pl(g, who), before = snap(g), no = g.turnNo, leader0 = e.leader, deposed0 = e.deposed.length;
    if (head) {
      hit('pending:' + head.kind);
      if (rnd(6) === 0) { R.autoPlay(g, who); hit('autoPlay'); } else R.act(g, who, randomReply(g));
    } else if (rnd(20) === 0) { R.autoPlay(g, who); hit('autoPlay'); } else {
      const a = p === e ? eyrieAct(g, e) : marquiseAct(g, p);
      try { R.act(g, who, a); hit((p === e ? 'E:' : 'M:') + a.type + (a.type === 'decree' ? ':' + COLS.find((c) => E(g).decree[c].some((x) => x.id === a.card)) : '')); } catch (err) { if (!err.user) throw err; hit('refused'); assert.equal(snap(g), before, `被拒絕的動作動到狀態 ${JSON.stringify(a)}`); continue; }
    }
    if (snap(g) !== before && g.status === 'play') assert.ok(g.turnNo > no, `成功的動作之後 turnNo 沒有遞增（${g.turnNo} <= ${no}）`);
    assert.ok(g.turnNo >= lastNo, 'turnNo 不能倒退'); lastNo = g.turnNo;
    if (e.deposed.length > deposed0 || (e.deposed.length === 0 && deposed0 > 0 && e.leader !== leader0)) hit('depose');
    if (g.pending[0]?.kind === 'new-leader' && g.pending[0].options.length === LEADER_KEYS.length && head?.kind !== 'new-leader') hit('newClutch'); // 7.7.3 I：四位全部面朝上
    invariants(g);
    if (g.ts?.step === 'decree' && g.phase === 'daylight' && g.status === 'play' && !g.pending.length && g.players[g.active] === e && rnd(3) === 0) assert.ok(doableAct(g), '停在命令步驟時，一定有一張牌做得了（否則早該動亂或結束）');
    if (g.battle) hit('battle');
    if (step % 5 === 0) for (const q of g.players) { const v = R.view(g, q.id), ev = v.players.find((x) => x.id === 'E'); JSON.stringify(v); assert.ok(ev.hand === undefined && ev.handCount === pl(g, 'E').hand.length, 'view 洩漏 E 的手牌'); assert.deepEqual(ev.decree, E(g).decree, '命令表是公開的'); if (q.id === 'M') assert.ok(v.hand.every((c) => pl(g, 'M').hand.some((x) => x.id === c.id))); }
    if (rnd(120) === 0 && g.status === 'play') { hit('autoRun'); autoRun(structuredClone(g), 400); } // 隨機的中途狀態（可能卡在任何決定上）也能只靠 autoPlay 一路走到有人 30 分或回合上限
  }
  return g;
}
test('fuzz: 200+ random two-player games (both seat orders) keep every invariant after every step; refused acts change nothing; turnNo rises on every new decision; no view leaks the Eyrie hand', () => {
  let over = 0, t0 = Date.now();
  for (let i = 0; i < 220; i++) { try { if (fuzzGame().status === 'over') over++; } catch (e) { console.error('FUZZ 失敗的狀態：', JSON.stringify(CUR)); throw e; } }
  assert.ok(over > 0, '模擬中至少有一局打到 30 分結束');
  for (const k of ['E:decree-add', 'E:craft', 'E:decree-go', 'E:decree:recruit', 'E:decree:move', 'E:decree:battle', 'E:decree:build', 'refused', 'autoPlay', 'depose', 'newClutch', 'autoRun', 'pending:new-leader', 'pending:new-roost', 'pending:discard', 'pending:ambush']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  if (process.env.ROOT_FUZZ_STATS) console.log('fuzz 覆蓋', over, '局結束', Date.now() - t0, 'ms', JSON.stringify(seen));
});

// ======== 突變檢查：故意弄壞 root-eyrie.js（副本寫到系統暫存目錄），對應的測試必須失敗 ========
function loadFresh(patches) {
  const cache = {}, tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'root-eyrie-mut-'));
  try {
    let src = fs.readFileSync(path.join(__dirname, 'root-eyrie.js'), 'utf8');
    for (const [from, to] of patches) { assert.equal(src.split(from).length - 1, 1, `突變來源要剛好出現一次：${from}`); src = src.replace(from, to); }
    const mut = path.join(tmp, 'root-eyrie.js');
    fs.writeFileSync(mut, src.replaceAll("require('./", `require('${__dirname}/`));
    delete require.cache[mut];
    const eyrie = require(mut);
    const load = (file, deps) => {
      const f = path.join(__dirname, file.replace('.js', '.mutant.js')), m = new Module(f, module);
      m.filename = f; m.paths = Module._nodeModulePaths(__dirname);
      const req = m.require.bind(m);
      m.require = (id) => deps[id] ?? (id === './root-marquise' ? (cache.marquise ??= load('root-marquise.js', deps)) : req(id));
      m._compile(fs.readFileSync(path.join(__dirname, file), 'utf8'), f);
      return m.exports;
    };
    const root = load('root.js', {});
    delete require.cache[mut];
    return load('root-game.js', { './root': root, './root-eyrie': eyrie });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
const MUTANTS = [
  ["if (!fits(card, MAP[c].suit)) return '招募：空地花色和這張牌不符';", '', /^7\.5\.2 I recruit/, 'Recruit ignores the suit'],
  ["if (!roostAt(g, p, c)) return '招募：那個空地沒有你的棲木';", '', /^7\.5\.2 I recruit/, 'Recruit without a roost'],
  ["if (!Number.isInteger(n) || n < 1) return '至少要移動 1 個戰士';", '', /^7\.5\.2 II move/, 'Move without at least 1 warrior'],
  ["if (!fits(card, MAP[from].suit)) return '移動：出發空地的花色和這張牌不符';", '', /^7\.5\.2 II move/, 'Move ignores the suit'],
  ["return R.canMove(g, p.id, from, to, n) ? null : '你必須統治出發或目的空地';", 'return null;', /^7\.5\.2 II move/, 'Move without the ruling rule'],
  ["if (!fits(card, MAP[c].suit)) return '戰鬥：空地花色和這張牌不符';", '', /^7\.5\.2 III battle/, 'Battle ignores the suit'],
  ["if (R.ruler(g, c) !== p.id) return '建造：你必須統治這個空地才能建造棲木';", '', /^7\.5\.2 IV build/, 'Build without ruling'],
  ["if (roostAt(g, p, c)) return '這個空地已經有你的棲木了';", '', /^7\.5\.2 IV build/, 'Build on a clearing that already has a roost'],
  ["R.score(g, p.id, -Math.min(p.vp, EYRIE.turmoilLossPerBird * birds), '動亂：命令表上的鳥牌');", '', /^7\.7\.1/, 'Turmoil does not cost the bird points'],
  ["filter((c) => c.suit === 'bird').length; // 含 Loyal Vizier", 'filter((c) => c.vizier).length;', /^7\.7\.1/, 'Turmoil counts only the Viziers'],
  ["EYRIE.turmoilLossPerBird * birds", "EYRIE.turmoilLossPerBird * birds * 2", /^7\.7\.1/, 'Turmoil costs double'],
  ["for (const x of p.decree[c].filter((y) => !y.vizier)) R.toDiscard(g, x); p.decree[c] = p.decree[c].filter((x) => x.vizier);", 'for (const x of p.decree[c]) R.toDiscard(g, x); p.decree[c] = [];', /^7\.7\.2/, 'Turmoil discards the Viziers too'],
  ["for (const x of p.decree[c].filter((y) => !y.vizier)) R.toDiscard(g, x); p.decree[c] = p.decree[c].filter((x) => x.vizier);", '', /^7\.7\.2/, 'Turmoil does not purge the decree'],
  ["R.ask(g, p.id, 'new-leader', { options: opts }); // 玩家選；只剩一位面朝上也照問，流程一致\n    g.ts.step = 'turmoil';", "setLeader(g, p, p.deposed[0]); g.ts.step = 'turmoil';", /^7\.7\.3 depose/, 'Turmoil does not change the leader (new one is the deposed)'],
  ["p.deposed.push(p.leader); p.leader = null;", 'p.leader = null;', /^7\.7\.3/, 'The deposed leader is not remembered'],
  ["let opts = Object.keys(LEADERS).filter((l) => !p.deposed.includes(l));", 'let opts = Object.keys(LEADERS);', /^7\.7\.3 depose/, 'A deposed leader can be chosen again'],
  ["if (!opts.length) { p.deposed = []; opts = Object.keys(LEADERS); }", 'if (!opts.length) opts = Object.keys(LEADERS);', /^7\.7\.3 I/, 'New Clutch does not flip the leaders back up'],
  ["if (!opts.length) { p.deposed = []; opts = Object.keys(LEADERS); }", "if (!opts.length) { const last = p.deposed[p.deposed.length - 1]; p.deposed = []; opts = Object.keys(LEADERS).filter((l) => l !== last); }", /^7\.7\.3 I/, 'New Clutch excludes the leader just deposed'],
  ["LEADERS[p.leader].viziers.forEach((col, i) => p.decree[col].push(cards[i]));", 'LEADERS[p.leader].viziers.forEach((col, i) => p.decree[LEADERS[p.leader].viziers[0]].push(cards[i]));', /^7\.3\.4|^7\.7\.3 depose/, 'Both Viziers go to the first column'],
  ["if (!Array.isArray(a.cards) || a.cards.length < 1 || a.cards.length > 2)", "if (!Array.isArray(a.cards) || a.cards.length < 1 || a.cards.length > 3)", /^7\.4\.2 add to the decree/, '7.4.2 allows 3 cards'],
  ["if (!Array.isArray(a.cards) || a.cards.length < 1 || a.cards.length > 2)", "if (!Array.isArray(a.cards) || a.cards.length > 2)", /^7\.4\.2 add to the decree/, '7.4.2 allows adding nothing'],
  ["if (picks.filter((x) => x.card.suit === 'bird').length > 1) err('最多只能加 1 張鳥牌');", '', /^7\.4\.2 only one/, '7.4.2 allows two bird cards'],
  ["if (picks.filter((x) => x.card.suit === 'bird').length > 1)", "if (picks.filter((x) => x.card.suit === 'bird' && x.card.kind !== 'ambush').length > 1)", /^7\.4\.2 only one/, '7.4.2 does not count bird ambush cards as birds'],
  ["if (g.ts.step !== 'decree-craft') err('製作要在執行命令之前');", '', /^7\.5\.1/, 'Crafting stays open after the decree started'],
  ["g.ts.done.push(hit.card.id); g.ts.step = 'decree'; // 先記起來再結算", "g.ts.done.push(hit.card.id); // 先記起來再結算", /^7\.5\.1/, 'The first decree action does not close crafting'],
  ["p.leader === 'charismatic' ? 2 : 1", '1', /^7\.5\.2 I \/ 7\.8\.2/, 'Charismatic places only one warrior'],
  ["p.leader === 'charismatic' ? 2 : 1", '2', /^7\.5\.2 I \/ 7\.8\.2/, 'Everybody recruits two warriors'],
  ["const low = Math.min(...ok.map((c) => total(g, c)))", "const low = Math.max(...ok.map((c) => total(g, c)))", /^7\.4\.3/, 'New Roost goes where there are the most warriors'],
  ["const total = (g, c) => Object.values(g.board[c].warriors).reduce((s, n) => s + n, 0);", "const total = (g, c) => w(g, c, g.players.find((q) => q.faction === 'marquise').id);", /^7\.4\.3 a new roost/, 'New Roost counts only the Marquise warriors'],
  ["const ok = CL.filter((c) => R.canPlace(g, p.id, c, 'roost'));", "const ok = CL;", /^7\.4\.3 new roost: only clearings/, 'New Roost picks clearings where the pieces do not fit'],
  ["R.place(g, p.id, c, 'roost');\n    const n = Math.min(3, R.supply(g, p.id, 'warrior'));", "R.place(g, p.id, c, 'roost');\n    const n = 3;", /^7\.4\.3 new roost: only clearings/, 'New Roost ignores the warrior supply'],
  ["if (T.onMap(g, p.id, 'roost')) return;\n    const ok", "const ok", /^7\.4\.3 new roost: a tie/, 'New Roost even with a roost on the map'],
  ["if (!p.hand.length) { R.draw(g, p.id, 1);", "if (false) { R.draw(g, p.id, 1);", /^7\.4\.1 emergency/, 'No emergency draw'],
  ["R.score(g, p.id, D.eyrieScore(n), '棲木（7.6.1）');", '', /^7\.6 evening/, 'Evening does not score roosts'],
  ["R.draw(g, p.id, D.eyrieDraw(n));", 'R.draw(g, p.id, 1);', /^7\.6 evening/, 'Evening ignores the draw bonuses'],
  ["for (const col of ORDER) {\n      const left", "for (const col of [...ORDER].reverse()) {\n      const left", /^7\.5\.2 columns|^7\.7\.3 depose/, 'The decree resolves right to left'],
  ["if (hit.col !== f.col) err(`要先把「${NAME[f.col]}」欄的牌全部執行完`);", '', /^7\.5\.2 columns/, 'A later column can be resolved first'],
  ["if (g.ts.done.includes(hit.card.id)) err('這張牌這回合已經執行過了');", '', /^7\.5\.2 I recruit|^7\.5\.2 columns/, 'A card can be resolved twice'],
  ["if (f.left.some((c) => feasible(g, p, f.col, c))) return false;", "if (f.left.every((c) => feasible(g, p, f.col, c))) return false;", /^7\.5\.2 \/ 7\.7 you cannot/, 'Turmoil as soon as any card of the column fails'],
  ["if (f.left.some((c) => feasible(g, p, f.col, c))) return false;", "if (feasible(g, p, f.col, f.left[0])) return false;", /^7\.5\.2 \/ 7\.7 you cannot/, 'Turmoil judged by the first card only'],
  ["const args = COL[hit.col].args(a), bad = COL[hit.col].why(g, p, hit.card, args);\n    if (bad) err(bad);", "const args = COL[hit.col].args(a), bad = COL[hit.col].why(g, p, hit.card, args);\n    if (bad) { g.ts.done.push(hit.card.id); err(bad); }", /^7\.5\.2 I recruit/, 'A refused action still marks the card as resolved'],
  ["g.ts.done.push(hit.card.id); g.ts.step = 'decree'; // 先記起來再結算：戰鬥會在 startBattle 裡推進，那時 drive 要看到這張已經執行\n    COL[hit.col].run(g, p, hit.card, args);", "COL[hit.col].run(g, p, hit.card, args); g.ts.done.push(hit.card.id); g.ts.step = 'decree';", /^7\.5\.2 III battle/, 'The card is marked only after the battle (premature turmoil)'],
  ["T.act('decree-go', {", "T.idle.add('decree'); T.idle.add('decree-craft'); T.idle.add('decree-add'); T.act('decree-go', {", /^autoPlay: end-phase never skips/, 'end-phase can skip the decree'],
  ["} else if (s.step === 'decree-craft') R.act(g, p.id, { type: 'decree-go' });", "} else if (s.step === 'decree-craft') { /* stuck */ }", /^autoPlay: 40 full games|^autoPlay \(timeout\)/, 'autoPlay is stuck in the craft step'],
  ["else R.act(g, p.id, { type: 'decree', card: card.id, ...options(g, p, f.col, card)[0] });", "else R.act(g, p.id, { type: 'decree', card: card.id });", /^autoPlay \(timeout\)|^autoPlay: 40 full games/, 'autoPlay sends a broken decree action'],
  ["const card = p.hand.find((c) => c.suit !== 'bird') ?? p.hand[0];", "const card = p.hand.find((c) => c.suit === 'bird') ?? p.hand[0];", /^autoPlay \(timeout\)/, 'autoPlay prefers a bird card'],
  ["auto: (g, pend) => ({ type: 'new-leader', leader: pend.options[0] }),", "auto: (g, pend) => ({ type: 'new-leader', leader: 'nobody' }),", /^autoPlay \(timeout\)|^autoPlay: 40 full games/, 'autoPlay cannot pick a new leader'],
  ["R.PENDING['new-roost'] = {", "R.PRIVATE.push('decree'); R.PENDING['new-roost'] = {", /^1\.2\.1 privacy|^7\.3\.4/, 'The decree is hidden from the opponent'],
  ["if (p.hand.length) return false;\n        newRoost(g, p); s.step = 'free'; return true;", "return false;", /^7\.4\.1 \/ 7\.4\.2 nothing to draw/, 'An empty hand stalls birdsong'],
  ["g.ts.done.push(hit.card.id); g.ts.step = 'decree'; //", "g.ts.step = 'decree'; //", /^7\.5\.2 I recruit|^7\.5\.2 columns/, 'Resolved cards are not remembered'],
  ["if (s.step === 'turmoil') { T.endPhase(g); return true; }", "if (s.step === 'turmoil') { return false; }", /^7\.7\.4/, 'Turmoil does not end daylight'],
  ["F.start = (g, p) => { tuck(p, viziers()); start?.(g, p); };", "F.start = (g, p) => { start?.(g, p); };", /^7\.3\.4/, 'The Viziers are never tucked'],

  ["for (const x of p.decree[c].filter((y) => !y.vizier)) R.toDiscard(g, x); p.decree[c] = p.decree[c].filter((x) => x.vizier);", "for (const x of p.decree[c].filter((y) => !y.vizier)) g.discard.push(x); p.decree[c] = p.decree[c].filter((x) => x.vizier);", /^3\.3\.3 turmoil/, 'Turmoil sends a decree dominance card to the discard pile'],
  ["run: (g, p, card, { clearing: c, target }) => R.startBattle(g, p.id, c, T.pickTarget(target, T.foesAt(g, p.id, c))),", "run: (g, p, card, { clearing: c, target }) => R.startBattle(g, p.id, c, T.foesAt(g, p.id, c)[0]),", /^7\.5\.2 III battle with 3 players: two enemies/, 'The Eyrie battle decree ignores the chosen target'],
  ["return T.targetWhy(target, foes);", "return null;", /^7\.5\.2 III battle with 3 players: two enemies/, 'The Eyrie battle decree accepts a target that is not on the list'],
  ["cands: (g, p) => CL.flatMap((clearing) => T.foesAt(g, p.id, clearing).map((target) => ({ clearing, target }))),", "cands: (g, p) => CL.map((clearing) => ({ clearing })),", /^7\.5\.2 III battle with 3 players: one enemy|^autoPlay/, 'The Eyrie battle options carry no target, so autoPlay cannot pick a legal one'],
];
test('mutation: deliberately broken copies of root-eyrie.js (written to the temp dir) make the matching tests fail', () => {
  const real = R; let caught = 0;
  try {
    for (const [from, to, re, what] of MUTANTS) {
      assert.deepEqual(runSome(re), [], `未突變時 ${what} 的測試必須通過`);
      assert.ok(tests.some(([n]) => re.test(n)), `沒有測試命中 ${re}`);
      R = loadFresh([[from, to]]);
      const failed = runSome(re);
      R = real;
      assert.ok(failed.length > 0, `突變「${what}」沒有被任何測試抓到`);
      caught++;
    }
  } finally { R = real; }
  assert.equal(caught, MUTANTS.length);
  if (process.env.ROOT_FUZZ_STATS) console.log(`突變 ${MUTANTS.length} 個，抓到 ${caught} 個`);
});

// ---- 執行 ----
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n  ${(e.stack || e).toString().split('\n').slice(0, 7).join('\n  ')}`); }
}
if (failed) { console.error(`root-eyrie.test.js: ${failed}/${tests.length} failed`); process.exit(1); }
console.log(`root-eyrie.test.js: all ${tests.length} passed`);
