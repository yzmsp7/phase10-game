'use strict';
// root.js 核心的規則測試 + 隨機模擬 + 突變檢查。node root.test.js，沒框架。測試名稱開頭是規則書條號（Law of Root, Oct 2020）。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { shuffle } = require('./game');

let R = require('./root'); // 突變檢查時會暫時換成被改壞的副本
const CL = Array.from({ length: 12 }, (_, i) => i + 1);

// ---- 測試登記（突變檢查要能只重跑一部分）----
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const runSome = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });

// ---- 場景工具 ----
const names = (g, pid) => g.players.find((p) => p.id === pid).name;
function fresh({ keep = 1, leader = 'builder', order = ['marquise', 'eyrie'] } = {}) {
  const ps = { marquise: { id: 'M', name: '貓', faction: 'marquise' }, eyrie: { id: 'E', name: '鳥', faction: 'eyrie' } };
  const g = R.create(order.map((f) => ps[f]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep });
  R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  return g;
}
// 清空成乾淨的測試盤面：所有牌回牌堆、棋盤清空、供應回滿
function blank(g) {
  for (const p of g.players) { g.deck.push(...p.hand.splice(0), ...p.persistent.splice(0)); p.items.length = 0; p.vp = 0; }
  g.deck.push(...g.discard.splice(0));
  g.deck.sort((a, b) => a.id - b.id);
  for (const c of CL) g.board[c] = { warriors: {}, buildings: [], tokens: [] };
  g.itemSupply = { ...D.ITEM_SUPPLY }; g.crafted = []; g.pending = []; g.battle = null; g.log = [];
  return g;
}
const W = (g, c, pid, n) => { g.board[c].warriors[pid] = n; };
const B = (g, c, pid, type) => g.board[c].buildings.push({ pid, type });
const T = (g, c, pid, type) => g.board[c].tokens.push({ pid, type });
function give(g, pid, name, suit) {
  const i = g.deck.findIndex((c) => c.name === name && (!suit || c.suit === suit));
  assert.ok(i >= 0, `牌堆沒有 ${name} ${suit ?? ''}`);
  const [c] = g.deck.splice(i, 1);
  g.players.find((p) => p.id === pid).hand.push(c);
  return c;
}
function perm(g, pid, name) { const c = give(g, pid, name); const p = g.players.find((x) => x.id === pid); p.hand.splice(p.hand.indexOf(c), 1); p.persistent.push(c); return c; }
const pl = (g, pid) => g.players.find((p) => p.id === pid);
const leader = (g, l) => { pl(g, 'E').leader = l; };
const dice = (g, a, b) => { g.forceDice = [a, b]; };
const kinds = (g) => g.pending.map((p) => p.kind);
const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
const bt = (g, c, pid) => [...g.board[c].buildings, ...g.board[c].tokens].filter((x) => x.pid === pid).map((x) => x.type);
// 一個 8 號空地（狐狸）的戰鬥：M 攻擊 E
const brawl = (g, aw, dw, a = 'M', d = 'E') => { W(g, 8, a, aw); W(g, 8, d, dw); };
const userErr = (f, re) => assert.throws(f, (e) => e.user === true && re.test(e.message));
// 誘餌（本人沒有任何可打的牌的問題，只能放棄）一律放棄、真的決定留著。規則測試只關心結果，所以開戰與回答之後用 sb / ac；專門測誘餌的測試直接用 R.startBattle / R.act
const clearDecoys = (g) => { const out = []; while (g.pending.length && R.decoy(g)) { out.push(g.pending[0].kind); R.autoPlay(g, g.pending[0].who); } return out; }; // 回傳放棄掉的誘餌種類
const sb = (g, a, c, d) => { R.startBattle(g, a, c, d); return clearDecoys(g); };
const ac = (g, pid, a) => { R.act(g, pid, a); return clearDecoys(g); };

// ======== 開局（5.1、6.3、7.3）========
test('5.1 / 6.3.2-6.3.3 garrison: 11 warriors, none in the clearing opposite the keep, for every corner', () => {
  for (const k of D.CORNERS) {
    const g = fresh({ keep: k }), opp = D.OPPOSITE[k];
    assert.equal(R.keepClearing(g), k);
    assert.equal(R.supply(g, 'M', 'warrior'), 25 - 11);
    for (const c of CL) assert.equal(w(g, c, 'M'), c === opp ? 0 : 1, `空地 ${c}`);
  }
});
test('6.3.4 starting buildings: one of each, in keep or adjacent clearings, within open slots; keep token takes no slot', () => {
  const g = R.create([{ id: 'M', name: '貓', faction: 'marquise' }, { id: 'E', name: '鳥', faction: 'eyrie' }]);
  R.act(g, 'M', { type: 'setup-keep', clearing: 1 }); // 1 號只有 1 格，相鄰 5(2 格) 9(2) 10(1，廢墟)
  const bad = (placements, re) => userErr(() => R.act(g, 'M', { type: 'setup-buildings', placements }), re);
  bad([{ type: 'sawmill', clearing: 1 }, { type: 'workshop', clearing: 1 }, { type: 'recruiter', clearing: 5 }], /空格位/); // 1 號只有 1 格
  bad([{ type: 'sawmill', clearing: 5 }, { type: 'workshop', clearing: 5 }, { type: 'recruiter', clearing: 5 }], /空格位/);
  bad([{ type: 'sawmill', clearing: 2 }, { type: 'workshop', clearing: 5 }, { type: 'recruiter', clearing: 5 }], /相鄰/);
  bad([{ type: 'sawmill', clearing: 5 }, { type: 'sawmill', clearing: 5 }, { type: 'recruiter', clearing: 9 }], /各放 1 個/);
  bad([{ type: 'sawmill', clearing: 10 }, { type: 'workshop', clearing: 10 }, { type: 'recruiter', clearing: 9 }], /空格位/); // 10 號廢墟佔掉一格
  assert.equal(g.pending[0].kind, 'setup-buildings', '錯誤回覆不會動到狀態');
  R.act(g, 'M', { type: 'setup-buildings', placements: [{ type: 'sawmill', clearing: 1 }, { type: 'workshop', clearing: 5 }, { type: 'recruiter', clearing: 5 }] });
  assert.deepEqual(bt(g, 1, 'M').sort(), ['keep', 'sawmill']);
  assert.deepEqual(bt(g, 5, 'M').sort(), ['recruiter', 'workshop']);
});
test('7.3.2 Eyrie roost + 6 warriors go in the corner opposite the keep; 7.3.3 leader must be one of the four', () => {
  for (const k of D.CORNERS) {
    const g = R.create([{ id: 'M', name: '貓', faction: 'marquise' }, { id: 'E', name: '鳥', faction: 'eyrie' }]);
    R.act(g, 'M', { type: 'setup-keep', clearing: k });
    R.autoPlay(g, 'M');
    const o = D.OPPOSITE[k];
    assert.equal(w(g, o, 'E'), 6);
    assert.deepEqual(bt(g, o, 'E'), ['roost']);
    assert.equal(R.supply(g, 'E', 'warrior'), 14);
    assert.equal(R.supply(g, 'E', 'roost'), 6);
    userErr(() => R.act(g, 'E', { type: 'setup-leader', leader: 'nobody' }), /領袖/);
    R.act(g, 'E', { type: 'setup-leader', leader: 'despot' });
    assert.equal(pl(g, 'E').leader, 'despot');
  }
});
test('5.1.3-5.1.5 setup: 3-card hands, 44-card deck, 4 ruins, 12 items; game starts at birdsong with seat 0 active', () => {
  const g = fresh();
  assert.deepEqual(g.players.map((p) => p.hand.length), [3, 3]);
  assert.equal(g.deck.length, 44);
  assert.equal(g.deck.length + g.players.reduce((n, p) => n + p.hand.length, 0), 50);
  assert.equal(CL.filter((c) => D.MAP[c].ruin).length, 4);
  assert.equal(R.view(g, 'M').ruins.length, 4);
  assert.equal(Object.values(g.itemSupply).reduce((a, b) => a + b, 0), 12);
  assert.deepEqual(g.itemSupply, D.ITEM_SUPPLY);
  assert.equal(g.phase, 'birdsong'); assert.equal(g.active, 0); assert.equal(g.turn, 0); assert.deepEqual(g.pending, []);
  assert.equal(g.status, 'play'); assert.equal(g.winners, null);
  assert.ok(!g.deck.some((c) => c.suit === 'dominance' || c.kind === 'dominance'));
});
test('turn / turnNo semantics through setup: turn = seat of pending head, turnNo strictly rises with each new decision', () => {
  const g = R.create([{ id: 'E', name: '鳥', faction: 'eyrie' }, { id: 'M', name: '貓', faction: 'marquise' }]); // 貓在座位 1
  assert.equal(pl(g, 'M').faction, 'marquise');
  assert.equal(g.turn, 1, 'turn 是座位 index，不是 pid');
  assert.equal(g.players[g.turn].id, 'M', 'server.js 用 g.players[g.turn].id');
  const seen = [g.turnNo];
  R.act(g, 'M', { type: 'setup-keep', clearing: 3 }); assert.equal(g.turn, 1); assert.equal(g.pending[0].kind, 'setup-buildings'); seen.push(g.turnNo);
  R.autoPlay(g, 'M'); assert.equal(g.turn, 0); assert.equal(g.pending[0].kind, 'setup-leader'); seen.push(g.turnNo);
  R.autoPlay(g, 'E'); assert.equal(g.turn, g.active); assert.equal(g.pending.length, 0); seen.push(g.turnNo);
  assert.ok(seen.every((n, i) => i === 0 || n > seen[i - 1]), `turnNo ${seen}`);
  const before = g.turnNo; R.settle(g); assert.equal(g.turnNo, before, 'settle 不改變就不遞增');
});
test('create: preselected factions are honoured, otherwise exactly one of each; wrong lobby input is a user error', () => {
  const a = R.create([{ id: 'x', name: 'x', faction: 'eyrie' }, { id: 'y', name: 'y' }]);
  assert.deepEqual(a.players.map((p) => p.faction), ['eyrie', 'marquise']);
  for (let i = 0; i < 20; i++) assert.deepEqual(R.create([{ id: 'x', name: 'x' }, { id: 'y', name: 'y' }]).players.map((p) => p.faction).sort(), ['eyrie', 'marquise']);
  userErr(() => R.create([{ id: 'x', name: 'x', faction: 'eyrie' }, { id: 'y', name: 'y', faction: 'eyrie' }]), /不同/);
  userErr(() => R.create([{ id: 'x', name: 'x' }]), /2 位/);
});
test('state is plain JSON: a mid-battle game survives a JSON round trip and keeps playing', () => {
  const g = blank(fresh()); brawl(g, 3, 2); const a = give(g, 'E', 'Ambush', 'fox'); dice(g, 1, 1); sb(g, 'M', 8, 'E');
  const copy = JSON.parse(JSON.stringify(g)); assert.deepEqual(copy, g);
  ac(copy, 'E', { type: 'ambush', card: a.id }); assert.equal(copy.battle, null); assert.deepEqual([w(copy, 8, 'M'), w(copy, 8, 'E')], [0, 1], '伏擊 2 命中後 M 剩 1，再擲 1/1：互相 1 命中');
});

// ======== 統治（2.8、7.2.2）========
test('2.8 ruler: most warriors + buildings; tokens do not count', () => {
  const g = blank(fresh());
  assert.equal(R.ruler(g, 5), null, '空地沒人統治');
  W(g, 5, 'M', 2); W(g, 5, 'E', 1); assert.equal(R.ruler(g, 5), 'M');
  B(g, 5, 'E', 'roost'); assert.equal(R.ruler(g, 5), 'E', '2 vs 2 並列：林地王朝統治（7.2.2）');
  T(g, 5, 'M', 'wood'); T(g, 5, 'M', 'wood'); T(g, 5, 'M', 'keep'); B(g, 5, 'M', 'sawmill'); assert.equal(R.ruler(g, 5), 'M', '建築算、標記不算：3 vs 2');
  W(g, 9, 'M', 1); W(g, 9, 'E', 1); T(g, 9, 'M', 'wood');
  assert.equal(R.ruler(g, 9), 'E', '並列時 Eyrie 統治，標記不改變');
});
test('2.8 / 7.2.2 Eyrie rule a clearing when tied for most; empty clearing is never ruled; pure ties without Eyrie do not exist at 2 players', () => {
  const g = blank(fresh());
  W(g, 4, 'M', 2); W(g, 4, 'E', 2); assert.equal(R.ruler(g, 4), 'E');
  W(g, 4, 'E', 1); assert.equal(R.ruler(g, 4), 'M');
  W(g, 4, 'E', 3); assert.equal(R.ruler(g, 4), 'E');
  B(g, 3, 'E', 'roost'); assert.equal(R.ruler(g, 3), 'E', '只有建築也算統治');
  assert.equal(R.ruler(g, 2), null, '空地：沒有人');
  T(g, 2, 'M', 'wood'); assert.equal(R.ruler(g, 2), null, '只有標記：沒有人');
});

// ======== 移動（4.2、6.2.2）========
test('4.2 move: needs adjacency (rivers are not paths), n >= 1, enough warriors, and ruling origin or destination', () => {
  const g = blank(fresh());
  W(g, 7, 'M', 3);
  assert.equal(R.canMove(g, 'M', 7, 11, 1), false, '7-11 只有河流');
  assert.equal(R.canMove(g, 'M', 7, 3, 1), true);
  assert.equal(R.canMove(g, 'M', 7, 3, 0), false);
  assert.equal(R.canMove(g, 'M', 7, 3, 4), false);
  assert.equal(R.canMove(g, 'M', 7, 5, 1), false, '不相鄰');
  userErr(() => R.move(g, 'M', 7, 11, 1), /相鄰/);
  R.move(g, 'M', 7, 3, 2);
  assert.equal(w(g, 7, 'M'), 1); assert.equal(w(g, 3, 'M'), 2);
  R.move(g, 'M', 3, 7, 2); assert.equal(w(g, 3, 'M'), 0); assert.ok(!('M' in g.board[3].warriors), '歸零就刪掉欄位');
});
test('4.2.1 move: you must rule the origin, the destination, or both', () => {
  const g = blank(fresh());
  W(g, 8, 'M', 1); W(g, 8, 'E', 2); W(g, 7, 'E', 3); // M 在 8 沒統治、在 7 也沒統治
  assert.equal(R.canMove(g, 'M', 8, 7, 1), false);
  userErr(() => R.move(g, 'M', 8, 7, 1), /統治/);
  W(g, 4, 'M', 0); assert.equal(R.canMove(g, 'M', 8, 4, 1), false, '8 被 E 統治、4 空地沒人統治');
  W(g, 8, 'M', 2); assert.equal(R.canMove(g, 'E', 8, 7, 1), true, 'E 統治 8');
  W(g, 8, 'M', 3); assert.equal(R.canMove(g, 'M', 8, 4, 2), true, 'M 統治 8');
  assert.equal(R.canMove(g, 'M', 8, 4, 3), true);
  const g2 = blank(g); W(g2, 8, 'M', 1); W(g2, 8, 'E', 2); T(g2, 4, 'M', 'wood'); B(g2, 4, 'M', 'sawmill');
  assert.equal(R.canMove(g2, 'M', 8, 4, 1), true, '統治目的地（有建築）也可以');
});
test('6.2.2 keep clearing: only the Marquise may place pieces there, but anyone may move in', () => {
  const g = blank(fresh({ keep: 1 })); T(g, 1, 'M', 'keep');
  assert.equal(R.canPlace(g, 'E', 1, 'warrior'), false);
  assert.equal(R.canPlace(g, 'E', 1, 'roost'), false);
  userErr(() => R.place(g, 'E', 1, 'warrior', 1), /要塞/);
  assert.equal(R.canPlace(g, 'M', 1, 'warrior'), true);
  assert.equal(R.canPlace(g, 'E', 5, 'warrior'), true);
  W(g, 5, 'E', 2); W(g, 5, 'M', 1);
  assert.equal(R.canMove(g, 'E', 5, 1, 2), true, '可以移進去');
  R.move(g, 'E', 5, 1, 2); assert.equal(w(g, 1, 'E'), 2);
  g.board[1].tokens = []; assert.equal(R.canPlace(g, 'E', 1, 'warrior'), true, '要塞被移除後限制消失');
  assert.equal(R.canPlace(g, 'M', 1, 'keep'), false, '要塞只能在開局放');
});
test('2.2.3 place: buildings need an open slot (ruins fill slots) and a piece left in supply; warriors clamp to supply (2.5)', () => {
  const g = blank(fresh({ keep: 1 }));
  assert.equal(R.canPlace(g, 'E', 10, 'roost'), true); B(g, 10, 'E', 'roost');
  assert.equal(R.canPlace(g, 'M', 10, 'sawmill'), false, '10 號 2 格 - 廢墟 - 1 棟 = 0');
  assert.equal(R.canPlace(g, 'M', 10, 'warrior'), true);
  assert.equal(R.canPlace(g, 'M', 5, 'roost'), false, '陣營沒有這種棋子');
  W(g, 2, 'E', 18); assert.equal(R.place(g, 'E', 3, 'warrior', 5), 2, '供應只剩 2 個');
  assert.equal(R.supply(g, 'E', 'warrior'), 0);
  assert.equal(R.canPlace(g, 'E', 3, 'warrior'), false);
});

// ======== 戰鬥（4.3）========
test('4.3 startBattle validates attacker warriors, defender pieces, distinct players', () => {
  const g = blank(fresh());
  userErr(() => R.startBattle(g, 'M', 8, 'E'), /沒有戰士/);
  W(g, 8, 'M', 1); userErr(() => R.startBattle(g, 'M', 8, 'E'), /沒有任何棋子/);
  userErr(() => R.startBattle(g, 'M', 8, 'M'), /自己/);
  T(g, 8, 'M', 'wood'); userErr(() => R.startBattle(g, 'E', 8, 'M'), /沒有戰士/); // E 沒有戰士，不能當攻擊方
  assert.equal(g.battle, null, '驗證失敗不留下半個戰鬥');
});
test('4.3.2 I maximum rolled hits equal the warriors you have there (attacker and defender)', () => {
  let g = blank(fresh()); brawl(g, 1, 5); dice(g, 3, 0); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'E'), 4, '攻擊方擲 3 但只有 1 個戰士 → 1 命中'); assert.equal(w(g, 8, 'M'), 1);
  g = blank(fresh()); brawl(g, 5, 1); dice(g, 3, 2); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'M'), 4, '防守方擲 2 但只有 1 個戰士 → 1 命中'); assert.equal(w(g, 8, 'E'), 0);
});
test('4.3.2 attacker takes the higher die, defender the lower; equal dice = equal hits', () => {
  let g = blank(fresh()); brawl(g, 5, 5); dice(g, 1, 3); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'E'), 2); assert.equal(w(g, 8, 'M'), 4);
  g = blank(fresh()); brawl(g, 5, 5); dice(g, 2, 2); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'E'), 3); assert.equal(w(g, 8, 'M'), 3);
});
test('4.3.2 II extra hits are not capped by warriors (Commander as attacker, Sappers as defender)', () => {
  let g = blank(fresh()); leader(g, 'commander'); brawl(g, 1, 3, 'E', 'M'); dice(g, 3, 3); sb(g, 'E', 8, 'M');
  assert.equal(w(g, 8, 'M'), 1, '1 擲骰命中（被 1 個戰士封頂）+ 1 Commander = 2'); assert.equal(w(g, 8, 'E'), 0);
  g = blank(fresh()); perm(g, 'E', 'Sappers'); brawl(g, 3, 1); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  assert.deepEqual(kinds(g), ['battle-effects']); ac(g, 'E', { type: 'battle-effects', use: ['Sappers'] });
  assert.equal(w(g, 8, 'M'), 2, '擲 0 但 Sappers 額外 1 命中');
});
test('4.3.2 III defenseless: a defender with no warriors gives the attacker an extra hit', () => {
  const g = blank(fresh()); W(g, 8, 'M', 1); B(g, 8, 'E', 'roost'); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  assert.deepEqual(bt(g, 8, 'E'), [], '擲骰 0 命中，全靠 Defenseless 的額外 1 命中'); assert.equal(pl(g, 'M').vp, 1);
});
test('4.3.1 ambush played: defender deals two hits to the attacker immediately, then discards the card', () => {
  const g = blank(fresh()); brawl(g, 3, 2); const a = give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0);
  sb(g, 'M', 8, 'E');
  assert.deepEqual(kinds(g), ['ambush']); assert.equal(g.players[g.turn].id, 'E');
  ac(g, 'E', { type: 'ambush', card: a.id });
  assert.equal(w(g, 8, 'M'), 1); assert.equal(w(g, 8, 'E'), 2); assert.ok(g.discard.some((c) => c.id === a.id)); assert.equal(pl(g, 'E').hand.length, 0);
  assert.equal(g.battle, null, '之後正常擲骰結算完畢');
});
test('4.3.1 ambush may be declined; only a card matching the clearing suit (or a bird) is offered', () => {
  let g = blank(fresh()); brawl(g, 3, 2); const m = give(g, 'E', 'Ambush', 'mouse'); dice(g, 0, 0);
  R.startBattle(g, 'M', 8, 'E'); assert.deepEqual(kinds(g), ['ambush'], '8 號是狐狸空地：老鼠伏擊不能用，但還是要問（誘餌），不然旁人從有沒有被問就知道他有沒有伏擊');
  assert.deepEqual(R.view(g, 'E').pending, { who: 'E', kind: 'ambush', cards: [], empty: true }); assert.deepEqual(R.view(g, 'M').pending, { who: 'E', kind: 'ambush' });
  userErr(() => R.act(g, 'E', { type: 'ambush', card: m.id }), /不能打出/); R.act(g, 'E', { type: 'ambush', card: null }); assert.equal(g.battle, null); assert.ok(pl(g, 'E').hand.includes(m));
  g = blank(fresh()); brawl(g, 3, 2); give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  ac(g, 'E', { type: 'ambush', card: null }); assert.equal(w(g, 8, 'M'), 3); assert.equal(pl(g, 'E').hand.length, 1, '放棄 = 留著牌');
  g = blank(fresh()); brawl(g, 3, 2); give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  userErr(() => ac(g, 'E', { type: 'ambush', card: 9999 }), /不能打出/);
});
test('4.3.1 I ambush foiled: attacker cancels with a matching ambush; both ambush cards are discarded', () => {
  const g = blank(fresh()); brawl(g, 3, 2); const a = give(g, 'E', 'Ambush', 'fox'); const f = give(g, 'M', 'Ambush', 'bird'); dice(g, 0, 0);
  sb(g, 'M', 8, 'E'); ac(g, 'E', { type: 'ambush', card: a.id });
  assert.deepEqual(kinds(g), ['foil']); assert.equal(g.players[g.turn].id, 'M');
  ac(g, 'M', { type: 'foil', card: f.id });
  assert.equal(w(g, 8, 'M'), 3, '伏擊被抵銷，沒有 2 命中'); assert.deepEqual(g.discard.map((c) => c.id).sort(), [a.id, f.id].sort());
  const g2 = blank(fresh()); brawl(g2, 3, 2); const a2 = give(g2, 'E', 'Ambush', 'fox'); give(g2, 'M', 'Ambush', 'bird'); dice(g2, 0, 0);
  sb(g2, 'M', 8, 'E'); ac(g2, 'E', { type: 'ambush', card: a2.id }); ac(g2, 'M', { type: 'foil', card: null });
  assert.equal(w(g2, 8, 'M'), 1, '攻擊方放棄反制：吃 2 命中'); assert.equal(g2.discard.length, 1);
});
test('4.3.1 Scouting Party: attacker is not affected by ambush cards (no ambush decision at all)', () => {
  const g = blank(fresh()); brawl(g, 3, 2); perm(g, 'M', 'Scouting Party'); const a = give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0);
  R.startBattle(g, 'M', 8, 'E'); assert.deepEqual(g.pending, []); assert.equal(w(g, 8, 'M'), 3); assert.ok(pl(g, 'E').hand.includes(a));
});
test('4.3.1 / 2.1.1 bird ambush matches any clearing', () => {
  for (const c of [8, 3, 7]) {
    const g = blank(fresh()); W(g, c, 'M', 2); W(g, c, 'E', 1); give(g, 'E', 'Ambush', 'bird'); dice(g, 0, 0);
    sb(g, 'M', c, 'E'); assert.deepEqual(kinds(g), ['ambush'], `空地 ${c}`);
  }
});
test('4.3.1 attacker with no warriors left after an ambush ends the battle immediately (no dice rolled)', () => {
  const g = blank(fresh()); brawl(g, 2, 2); const a = give(g, 'E', 'Ambush', 'fox'); g.forceDice = [3, 3];
  sb(g, 'M', 8, 'E'); ac(g, 'E', { type: 'ambush', card: a.id });
  assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 8, 'E'), 2, '防守方毫髮無傷'); assert.deepEqual(g.forceDice, [3, 3], '沒有擲骰'); assert.equal(g.battle, null);
});
test('4.3.3 hits remove warriors first, then buildings and tokens', () => {
  let g = blank(fresh()); W(g, 8, 'M', 3); W(g, 8, 'E', 1); B(g, 8, 'E', 'roost'); dice(g, 1, 0); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'E'), 0); assert.deepEqual(bt(g, 8, 'E'), ['roost'], '1 命中只吃戰士'); assert.equal(pl(g, 'M').vp, 0);
  g = blank(fresh()); W(g, 8, 'M', 3); W(g, 8, 'E', 1); B(g, 8, 'E', 'roost'); dice(g, 2, 0); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'E'), 0); assert.deepEqual(bt(g, 8, 'E'), []); assert.equal(pl(g, 'M').vp, 1, '3.2.1 拆掉 1 個建築 = 1 分');
});
test('4.3.3 the defender chooses which buildings/tokens go when hits exceed warriors; invalid choices change nothing', () => {
  const g = blank(fresh()); W(g, 8, 'E', 3); W(g, 8, 'M', 1); B(g, 8, 'M', 'sawmill'); T(g, 8, 'M', 'wood'); dice(g, 2, 0);
  sb(g, 'E', 8, 'M');
  assert.deepEqual(kinds(g), ['hits']); assert.equal(g.players[g.turn].id, 'M');
  const v = R.view(g, 'M').pending; assert.equal(v.n, 1); assert.deepEqual(v.options, ['sawmill', 'wood']);
  userErr(() => ac(g, 'M', { type: 'hits', pieces: [] }), /1 個/);
  userErr(() => ac(g, 'M', { type: 'hits', pieces: ['keep'] }), /不在這個空地/);
  userErr(() => ac(g, 'M', { type: 'hits', pieces: ['wood', 'sawmill'] }), /1 個/);
  assert.equal(w(g, 8, 'M'), 1, '還沒結算');
  ac(g, 'M', { type: 'hits', pieces: ['wood'] });
  assert.equal(w(g, 8, 'M'), 0); assert.deepEqual(bt(g, 8, 'M'), ['sawmill']); assert.equal(pl(g, 'E').vp, 1);
});
test('4.3.3 no hits decision is created when there is nothing to choose (same type, or everything must go)', () => {
  let g = blank(fresh()); W(g, 8, 'E', 3); W(g, 8, 'M', 1); T(g, 8, 'M', 'wood'); T(g, 8, 'M', 'wood'); dice(g, 2, 0); sb(g, 'E', 8, 'M');
  assert.equal(g.battle, null); assert.deepEqual(bt(g, 8, 'M'), ['wood']); assert.equal(pl(g, 'E').vp, 1);
  g = blank(fresh()); W(g, 8, 'E', 3); B(g, 8, 'M', 'sawmill'); T(g, 8, 'M', 'wood'); dice(g, 3, 0); sb(g, 'E', 8, 'M');
  assert.deepEqual(bt(g, 8, 'M'), []); assert.equal(pl(g, 'E').vp, 2);
});
test('4.3.3 both sides choose: attacker answers first, nothing applies until both answered (machinery test with a fabricated Eyrie token; unreachable with real pieces)', () => {
  const g = blank(fresh()); W(g, 8, 'M', 3); B(g, 8, 'M', 'sawmill'); T(g, 8, 'M', 'wood'); W(g, 8, 'E', 3); B(g, 8, 'E', 'roost'); T(g, 8, 'E', 'wood');
  perm(g, 'M', 'Brutal Tactics'); perm(g, 'E', 'Sappers'); dice(g, 3, 3); sb(g, 'M', 8, 'E');
  ac(g, 'M', { type: 'battle-effects', use: ['Brutal Tactics'] }); ac(g, 'E', { type: 'battle-effects', use: ['Sappers'] });
  assert.deepEqual(g.pending.map((p) => p.who), ['M', 'E'], '攻擊方先、防守方後');
  ac(g, 'M', { type: 'hits', pieces: ['wood'] });
  assert.deepEqual([w(g, 8, 'M'), w(g, 8, 'E')], [3, 3], '防守方還沒回答，兩邊都不結算'); assert.equal(g.pending[0].who, 'E');
  ac(g, 'E', { type: 'hits', pieces: ['roost'] });
  assert.deepEqual([w(g, 8, 'M'), w(g, 8, 'E')], [0, 0]); assert.deepEqual(bt(g, 8, 'M'), ['sawmill']); assert.deepEqual(bt(g, 8, 'E'), ['wood']);
  assert.deepEqual([pl(g, 'M').vp, pl(g, 'E').vp], [1, 2], 'M 拆了 1 個、E 拆了 1 個；再加上 Brutal Tactics 給 E 的 1 分');
});
test('4.3.3 only the side with a real choice is asked (Eyrie has one building type, so it is never asked)', () => {
  const g = blank(fresh()); leader(g, 'commander');
  W(g, 8, 'E', 3); B(g, 8, 'E', 'roost'); W(g, 8, 'M', 3); B(g, 8, 'M', 'sawmill'); T(g, 8, 'M', 'wood'); perm(g, 'E', 'Sappers'); perm(g, 'M', 'Brutal Tactics');
  dice(g, 3, 3); // 雙方各擲 3；M 再加 Brutal +1 = 4，E 擲 3 + Commander（E 是防守方不加）+ Sappers +1 = 4 → 兩邊都吃 4 命中，3 個戰士 + 1 個建築/標記
  sb(g, 'M', 8, 'E');
  ac(g, 'M', { type: 'battle-effects', use: ['Brutal Tactics'] }); ac(g, 'E', { type: 'battle-effects', use: ['Sappers'] });
  assert.deepEqual(kinds(g), ['hits'], 'E 只有 roost 一個建築，不用選；只有 M 要選'); assert.equal(g.pending[0].who, 'M');
  assert.equal(w(g, 8, 'M'), 3, '尚未結算');
  ac(g, 'M', { type: 'hits', pieces: ['sawmill'] });
  assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 8, 'E'), 0); assert.deepEqual(bt(g, 8, 'M'), ['wood']); assert.deepEqual(bt(g, 8, 'E'), []);
});
test('3.2.1 / 7.8.4 Despot scores +1 once per battle when it removes at least one building or token', () => {
  let g = blank(fresh()); leader(g, 'despot'); W(g, 8, 'E', 2); B(g, 8, 'M', 'sawmill'); B(g, 8, 'M', 'workshop'); dice(g, 3, 0); sb(g, 'E', 8, 'M');
  assert.equal(pl(g, 'E').vp, 3, '2 個建築 2 分 + Despot 1 分（只一次）');
  g = blank(fresh()); leader(g, 'builder'); W(g, 8, 'E', 2); B(g, 8, 'M', 'sawmill'); B(g, 8, 'M', 'workshop'); dice(g, 3, 0); sb(g, 'E', 8, 'M');
  assert.equal(pl(g, 'E').vp, 2, '非 Despot 沒有加成');
  g = blank(fresh()); leader(g, 'despot'); W(g, 8, 'E', 3); W(g, 8, 'M', 1); dice(g, 3, 0); sb(g, 'E', 8, 'M');
  assert.equal(pl(g, 'E').vp, 0, '只殺戰士不算');
  g = blank(fresh()); leader(g, 'despot'); W(g, 8, 'M', 3); W(g, 8, 'E', 1); T(g, 8, 'M', 'wood'); dice(g, 0, 3); sb(g, 'M', 8, 'E');
  assert.equal(pl(g, 'E').vp, 0, 'Despot 當防守方只吃到戰士：沒有拆到建築或標記'); assert.equal(pl(g, 'M').vp, 0);
});
test('7.8.3 Commander deals an extra hit as attacker only', () => {
  let g = blank(fresh()); leader(g, 'commander'); brawl(g, 3, 3, 'E', 'M'); dice(g, 1, 1); sb(g, 'E', 8, 'M');
  assert.equal(w(g, 8, 'M'), 1, '1 擲骰 + 1 Commander'); assert.equal(w(g, 8, 'E'), 2);
  g = blank(fresh()); leader(g, 'commander'); brawl(g, 3, 3); dice(g, 1, 1); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'M'), 2, '防守時沒有額外命中'); assert.equal(w(g, 8, 'E'), 2);
});
test('Brutal Tactics (card): attacker may deal an extra hit, defender scores 1 VP; never offered to the defender', () => {
  let g = blank(fresh()); perm(g, 'M', 'Brutal Tactics'); brawl(g, 3, 3); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  assert.deepEqual(R.view(g, 'M').pending.options, ['Brutal Tactics']);
  ac(g, 'M', { type: 'battle-effects', use: ['Brutal Tactics'] });
  assert.equal(w(g, 8, 'E'), 2); assert.equal(pl(g, 'E').vp, 1); assert.equal(pl(g, 'M').persistent.length, 1, '不是丟棄型');
  g = blank(fresh()); perm(g, 'M', 'Brutal Tactics'); brawl(g, 3, 3); dice(g, 0, 0); sb(g, 'M', 8, 'E'); ac(g, 'M', { type: 'battle-effects', use: [] });
  assert.equal(w(g, 8, 'E'), 3); assert.equal(pl(g, 'E').vp, 0, '不用就不給分');
  g = blank(fresh()); perm(g, 'E', 'Brutal Tactics'); brawl(g, 3, 3); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  assert.deepEqual(g.pending, [], '防守方不能用（只有攻擊方）');
});
test('Armorers (card): ignore ALL rolled hits you would take, but not extra hits and not ambush hits', () => {
  let g = blank(fresh()); leader(g, 'commander'); perm(g, 'M', 'Armorers'); brawl(g, 3, 3, 'E', 'M'); dice(g, 3, 2); sb(g, 'E', 8, 'M');
  assert.deepEqual(kinds(g), ['battle-effects']); ac(g, 'M', { type: 'battle-effects', use: ['Armorers'] });
  assert.equal(w(g, 8, 'M'), 2, '擲骰 3 命中全擋掉，只吃 Commander 的 1 額外命中'); assert.equal(w(g, 8, 'E'), 1);
  assert.equal(pl(g, 'M').persistent.length, 0); assert.ok(g.discard.some((c) => c.name === 'Armorers'), 'Armorers 是丟棄型');
  g = blank(fresh()); perm(g, 'E', 'Armorers'); brawl(g, 3, 3); const a = give(g, 'M', 'Ambush', 'fox'); dice(g, 3, 3);
  sb(g, 'E', 8, 'M'); ac(g, 'M', { type: 'ambush', card: a.id });
  assert.equal(w(g, 8, 'E'), 1, '伏擊的 2 命中立刻打下去，Armorers 擋不到');
  assert.deepEqual(kinds(g), ['battle-effects']); ac(g, 'E', { type: 'battle-effects', use: ['Armorers'] });
  assert.equal(w(g, 8, 'E'), 1, '之後 M 的 3 個擲骰命中被 Armorers 擋掉'); assert.equal(w(g, 8, 'M'), 2, 'E 只剩 1 個戰士 → 擲骰命中封頂 1，M 照樣吃');
});
test('Armorers is not offered when the enemy rolls no hits; Sappers is defender-only and discarded when used', () => {
  let g = blank(fresh()); perm(g, 'M', 'Armorers'); brawl(g, 3, 3, 'E', 'M'); dice(g, 0, 0); sb(g, 'E', 8, 'M');
  assert.deepEqual(g.pending, [], '沒有命中可擋');
  g = blank(fresh()); perm(g, 'M', 'Sappers'); brawl(g, 3, 3); dice(g, 0, 0); sb(g, 'M', 8, 'E');
  assert.deepEqual(g.pending, [], 'Sappers 只有防守方能用，M 是攻擊方');
  g = blank(fresh()); perm(g, 'M', 'Sappers'); brawl(g, 3, 3, 'E', 'M'); dice(g, 0, 0); sb(g, 'E', 8, 'M');
  ac(g, 'M', { type: 'battle-effects', use: ['Sappers'] }); assert.equal(w(g, 8, 'E'), 2); assert.equal(pl(g, 'M').persistent.length, 0);
  userErr(() => { g = blank(fresh()); perm(g, 'M', 'Sappers'); brawl(g, 3, 3, 'E', 'M'); dice(g, 0, 0); sb(g, 'E', 8, 'M'); ac(g, 'M', { type: 'battle-effects', use: ['Armorers'] }); }, /不能使用/);
});
test('4.3.3 hits are simultaneous: both sides can be wiped out', () => {
  const g = blank(fresh()); brawl(g, 2, 2); B(g, 8, 'E', 'roost'); dice(g, 3, 3); sb(g, 'M', 8, 'E');
  assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 8, 'E'), 0); assert.deepEqual(bt(g, 8, 'E'), ['roost'], '2 命中剛好殺 2 個戰士，建築還在');
});
test('3.1 victory is checked after the battle: both reach 30 at once -> the active player wins', () => {
  for (const active of [0, 1]) {
    const g = blank(fresh()); g.active = active;
    W(g, 8, 'M', 1); B(g, 8, 'M', 'sawmill'); W(g, 8, 'E', 1); B(g, 8, 'E', 'roost'); perm(g, 'M', 'Brutal Tactics'); perm(g, 'E', 'Sappers');
    pl(g, 'M').vp = 29; pl(g, 'E').vp = 28; dice(g, 3, 3);
    sb(g, 'M', 8, 'E');
    ac(g, 'M', { type: 'battle-effects', use: ['Brutal Tactics'] }); // E 28 -> 29
    ac(g, 'E', { type: 'battle-effects', use: ['Sappers'] });
    assert.equal(g.status, 'over'); assert.deepEqual(g.winners, [active === 0 ? 'M' : 'E']);
    assert.equal(pl(g, 'M').vp, 30); assert.equal(pl(g, 'E').vp, 30);
    userErr(() => ac(g, 'M', { type: 'x' }), /不在進行中/);
  }
});
test('3.1 a player who reaches 30 wins immediately, mid-battle', () => {
  const g = blank(fresh()); W(g, 8, 'M', 1); perm(g, 'M', 'Brutal Tactics'); W(g, 8, 'E', 3); pl(g, 'E').vp = 29; dice(g, 0, 0);
  sb(g, 'M', 8, 'E'); ac(g, 'M', { type: 'battle-effects', use: ['Brutal Tactics'] });
  assert.equal(g.status, 'over'); assert.deepEqual(g.winners, ['E']); assert.deepEqual(g.pending, []); assert.equal(g.battle, null);
});
test('6.2.3 Field Hospitals: spend a matching or bird card to return the removed warriors to the keep clearing', () => {
  const g = blank(fresh()); T(g, 1, 'M', 'keep'); W(g, 1, 'E', 5);
  W(g, 8, 'M', 2); W(g, 8, 'E', 3); const fox = give(g, 'M', 'Anvil'); const mouse = give(g, 'M', 'Root Tea', 'mouse'); const bird = give(g, 'M', 'Birdy Bindle'); dice(g, 2, 0);
  sb(g, 'E', 8, 'M');
  assert.deepEqual(kinds(g), ['field-hospital']); const v = R.view(g, 'M').pending;
  assert.deepEqual(v.cards.sort(), [fox.id, bird.id].sort(), '8 號是狐狸空地：狐狸與鳥牌，不含老鼠'); assert.equal(v.n, 2);
  userErr(() => ac(g, 'M', { type: 'field-hospital', card: mouse.id }), /不能打出/);
  ac(g, 'M', { type: 'field-hospital', card: bird.id });
  assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 1, 'M'), 2, '回到要塞空地（就算 E 在那裡有 5 個戰士）'); assert.ok(g.discard.some((c) => c.id === bird.id)); assert.equal(pl(g, 'M').hand.length, 2);
});
test('6.2.3 Field Hospitals may be declined, and without a matching card the question is still asked but can only be declined (decoy)', () => {
  let g = blank(fresh()); T(g, 1, 'M', 'keep'); W(g, 8, 'M', 2); W(g, 8, 'E', 3); give(g, 'M', 'Anvil'); dice(g, 2, 0); sb(g, 'E', 8, 'M');
  ac(g, 'M', { type: 'field-hospital', card: null }); assert.equal(w(g, 1, 'M'), 0); assert.equal(pl(g, 'M').hand.length, 1);
  g = blank(fresh()); T(g, 1, 'M', 'keep'); W(g, 8, 'M', 2); W(g, 8, 'E', 3); const tea = give(g, 'M', 'Root Tea', 'mouse'); dice(g, 2, 0); R.startBattle(g, 'E', 8, 'M'); assert.deepEqual(kinds(g), ['ambush'], 'M 是防守方：伏擊誘餌先問'); R.autoPlay(g, 'M');
  assert.deepEqual(kinds(g), ['field-hospital']); assert.ok(R.decoy(g)); assert.deepEqual(R.view(g, 'M').pending, { who: 'M', kind: 'field-hospital', clearing: 8, n: 2, cards: [], empty: true });
  assert.deepEqual(R.view(g, 'E').pending, { who: 'M', kind: 'field-hospital' }); userErr(() => R.act(g, 'M', { type: 'field-hospital', card: tea.id }), /不能打出/);
  R.autoPlay(g, 'M'); assert.deepEqual(g.pending, []); assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 1, 'M'), 0); assert.ok(pl(g, 'M').hand.includes(tea));
});
test('6.2.3 Field Hospitals also protect an attacker hit by an ambush, before the roll', () => {
  const g = blank(fresh()); T(g, 1, 'M', 'keep'); brawl(g, 3, 2); const a = give(g, 'E', 'Ambush', 'fox'); const c = give(g, 'M', 'Anvil'); dice(g, 0, 0);
  sb(g, 'M', 8, 'E'); ac(g, 'E', { type: 'ambush', card: a.id });
  assert.deepEqual(kinds(g), ['field-hospital']); ac(g, 'M', { type: 'field-hospital', card: c.id });
  assert.equal(w(g, 1, 'M'), 2); assert.equal(w(g, 8, 'M'), 1, '剩下的 1 個戰士繼續打'); assert.equal(g.battle, null);
});
test('6.2.2 removing the keep removes it for good and disables Field Hospitals', () => {
  const g = blank(fresh()); T(g, 1, 'M', 'keep'); W(g, 1, 'M', 1); W(g, 1, 'E', 3); give(g, 'M', 'Anvil'); dice(g, 2, 0);
  sb(g, 'E', 1, 'M');
  assert.equal(R.keepClearing(g), null); assert.deepEqual(g.pending, [], '沒有要塞，不問野戰醫院'); assert.equal(pl(g, 'E').vp, 1, '要塞也是標記，拆掉 +1 分');
  assert.equal(w(g, 1, 'M'), 0);
  assert.equal(R.canPlace(g, 'M', 1, 'keep'), false, '不能再放回去');
});
test('4.3 autoPlay answers the head decision safely (decline ambush / foil / effects / hospital)', () => {
  const g = blank(fresh()); T(g, 1, 'M', 'keep'); brawl(g, 3, 2); give(g, 'E', 'Ambush', 'fox'); give(g, 'M', 'Anvil'); dice(g, 1, 1);
  R.autoPlay(g, 'M'); assert.deepEqual(g.pending, [], '沒有 pending：不丟錯、不動作');
  sb(g, 'M', 8, 'E'); R.autoPlay(g, 'M'); assert.equal(g.pending[0].kind, 'ambush', '不是他的決定：不動作');
  R.autoPlay(g, 'E'); assert.equal(pl(g, 'E').hand.length, 1, '放棄伏擊');
  assert.equal(g.pending[0].kind, 'field-hospital'); assert.equal(w(g, 8, 'M'), 2, '擲 1、1：M 吃 1 命中');
  R.autoPlay(g, 'M'); assert.equal(g.battle, null); assert.equal(w(g, 1, 'M'), 0, '放棄野戰醫院'); assert.equal(pl(g, 'M').hand.length, 1);
});

// ======== 製作（4.1）========
const crafter = () => { const g = blank(fresh()); return g; };
test('4.1.1 craft: activate workshops whose clearing suits cover the cost; the card suit is irrelevant', () => {
  const g = crafter(); B(g, 2, 'M', 'workshop'); B(g, 3, 'M', 'workshop'); // 2 老鼠、3 兔子
  const tea = give(g, 'M', 'Root Tea', 'fox'); // 狐狸花色的牌，費用是老鼠
  userErr(() => R.craft(g, 'M', tea.id, [3]), /花色/);
  userErr(() => R.craft(g, 'M', tea.id, [2, 3]), /要啟動 1 個/);
  userErr(() => R.craft(g, 'M', tea.id, [12]), /製作點/);
  R.craft(g, 'M', tea.id, [2]);
  assert.deepEqual(pl(g, 'M').items, ['tea']); assert.equal(g.itemSupply.tea, 1); assert.equal(pl(g, 'M').vp, 2); assert.ok(g.discard.includes(tea)); assert.equal(pl(g, 'M').hand.length, 0);
  assert.deepEqual(g.crafted, [{ pid: 'M', clearing: 2, index: 0 }]);
});
test('4.1.1 craft: bird cards cost what the card says (Woodland Runners needs a rabbit piece), multi-piece costs need matching suits', () => {
  const g = crafter(); B(g, 8, 'M', 'workshop'); B(g, 12, 'M', 'workshop'); B(g, 4, 'M', 'workshop'); B(g, 2, 'M', 'workshop');
  const runners = give(g, 'M', 'Woodland Runners'); const sword = give(g, 'M', 'Sword');
  userErr(() => R.craft(g, 'M', runners.id, [8]), /花色/);
  R.craft(g, 'M', runners.id, [4]);
  userErr(() => R.craft(g, 'M', sword.id, [8, 2]), /花色/);
  R.craft(g, 'M', sword.id, [8, 12]);
  assert.deepEqual(pl(g, 'M').items, ['boot', 'sword']);
});
test('4.1.1 craft: a wild (any-suit) cost takes any four pieces; fewer or unavailable pieces fail', () => {
  const g = crafter(); for (const c of [8, 4, 2, 5]) B(g, c, 'M', 'workshop'); const claim = give(g, 'M', 'Royal Claim');
  userErr(() => R.craft(g, 'M', claim.id, [8, 4, 2]), /4 個/);
  userErr(() => R.craft(g, 'M', claim.id, [8, 4, 2, 12]), /製作點/);
  R.craft(g, 'M', claim.id, [8, 4, 2, 5]);
  assert.equal(pl(g, 'M').persistent[0].name, 'Royal Claim'); assert.equal(g.crafted.length, 4);
});
test('4.1.1 craft: each crafting piece may be activated once per turn, until reset', () => {
  const g = crafter(); B(g, 2, 'M', 'workshop'); const t1 = give(g, 'M', 'Root Tea', 'mouse'); const t2 = give(g, 'M', 'Mouse-in-a-Sack');
  R.craft(g, 'M', t1.id, [2]);
  userErr(() => R.craft(g, 'M', t2.id, [2]), /每個製作點每回合只能用一次/);
  assert.equal(pl(g, 'M').hand.length, 1, '失敗不扣牌'); assert.equal(g.crafted.length, 1);
  R.resetCrafting(g, 'M'); R.craft(g, 'M', t2.id, [2]); assert.equal(pl(g, 'M').items.length, 2);
  const g2 = crafter(); B(g2, 2, 'M', 'workshop'); B(g2, 2, 'M', 'workshop'); // 同一空地兩間工坊 = 兩個製作點
  const a = give(g2, 'M', 'Root Tea', 'mouse'), b = give(g2, 'M', 'Mouse-in-a-Sack'); R.craft(g2, 'M', a.id, [2]); R.craft(g2, 'M', b.id, [2]);
  userErr(() => R.craft(g2, 'M', give(g2, 'M', 'Gently Used Knapsack').id, [2]), /每個製作點每回合只能用一次/);
  userErr(() => R.craft(g2, 'M', give(g2, 'M', 'Birdy Bindle').id, [2, 2]), /要啟動 1 個/);
});
test('4.1.1 craft: Marquise activates workshops, Eyrie activates roosts; never the other faction\'s pieces', () => {
  const g = crafter(); B(g, 2, 'M', 'sawmill'); B(g, 7, 'E', 'roost'); const tea = give(g, 'M', 'Root Tea', 'mouse'); const bag = give(g, 'E', 'Mouse-in-a-Sack');
  userErr(() => R.craft(g, 'M', tea.id, [2]), /製作點/); userErr(() => R.craft(g, 'M', tea.id, [7]), /製作點/);
  userErr(() => R.craft(g, 'E', bag.id, [2]), /製作點/); R.craft(g, 'E', bag.id, [7]); assert.deepEqual(pl(g, 'E').items, ['bag']);
  userErr(() => R.craft(g, 'E', 999, [7]), /沒有這張牌/);
});
test('4.1.2 item supply exhaustion: an item no longer in the supply cannot be crafted (nothing is spent)', () => {
  const g = crafter(); B(g, 8, 'M', 'workshop'); const anvil = give(g, 'M', 'Anvil'); g.itemSupply.hammer = 0;
  userErr(() => R.craft(g, 'M', anvil.id, [8]), /供應區/);
  assert.ok(pl(g, 'M').hand.includes(anvil)); assert.deepEqual(g.crafted, []); assert.equal(pl(g, 'M').vp, 0);
  g.itemSupply.hammer = 1; R.craft(g, 'M', anvil.id, [8]); assert.equal(g.itemSupply.hammer, 0); assert.equal(pl(g, 'M').vp, 2);
});
test('4.1.4 no duplicate persistent effects; failed craft spends nothing', () => {
  const g = crafter(); B(g, 8, 'M', 'workshop'); B(g, 12, 'M', 'workshop'); const a1 = give(g, 'M', 'Armorers'), a2 = give(g, 'M', 'Armorers');
  R.craft(g, 'M', a1.id, [8]); assert.equal(pl(g, 'M').persistent.length, 1);
  userErr(() => R.craft(g, 'M', a2.id, [12]), /相同/);
  assert.ok(pl(g, 'M').hand.includes(a2)); assert.equal(g.crafted.length, 1);
  B(g, 2, 'M', 'workshop'); B(g, 2, 'M', 'workshop'); R.craft(g, 'M', give(g, 'M', 'Scouting Party').id, [2, 2]); // 不同名稱的持續效果可以並存
  assert.equal(pl(g, 'M').persistent.length, 2);
});
test('3.2.2 / 7.2.3 / 7.8.1 craft scoring: Marquise gets the card VP; Eyrie only 1 (Disdain for Trade) unless Builder', () => {
  let g = crafter(); B(g, 3, 'M', 'workshop'); B(g, 4, 'M', 'workshop'); R.craft(g, 'M', give(g, 'M', 'Investments').id, [3, 4]); assert.equal(pl(g, 'M').vp, 3);
  g = crafter(); leader(g, 'commander'); B(g, 3, 'E', 'roost'); B(g, 4, 'E', 'roost'); R.craft(g, 'E', give(g, 'E', 'Investments').id, [3, 4]); assert.equal(pl(g, 'E').vp, 1);
  g = crafter(); leader(g, 'builder'); B(g, 3, 'E', 'roost'); B(g, 4, 'E', 'roost'); R.craft(g, 'E', give(g, 'E', 'Investments').id, [3, 4]); assert.equal(pl(g, 'E').vp, 3);
  g = crafter(); leader(g, 'despot'); B(g, 8, 'E', 'roost'); R.craft(g, 'E', give(g, 'E', 'Anvil').id, [8]); assert.equal(pl(g, 'E').vp, 1, 'Anvil 卡面 2 分，Eyrie 只得 1');
  g = crafter(); B(g, 8, 'M', 'workshop'); R.craft(g, 'M', give(g, 'M', 'Anvil').id, [8]); assert.equal(pl(g, 'M').vp, 2, '對照：Marquise 得卡面 2 分');
});
test('4.1.2 / 3.2.1 Favor: removes every enemy piece in clearings of its suit, scores buildings and tokens, then is discarded', () => {
  const g = crafter(); for (const c of [6, 8, 12]) B(g, c, 'E', 'roost');
  T(g, 1, 'M', 'keep'); W(g, 1, 'M', 2); W(g, 6, 'M', 1); B(g, 8, 'M', 'sawmill'); T(g, 8, 'M', 'wood'); B(g, 12, 'M', 'workshop'); W(g, 3, 'M', 4); W(g, 12, 'E', 2);
  const f = give(g, 'E', 'Favor of the Foxes'); R.craft(g, 'E', f.id, [6, 8, 12]);
  for (const c of [1, 6, 8, 12]) assert.deepEqual([w(g, c, 'M'), bt(g, c, 'M')], [0, []], `空地 ${c}`);
  assert.equal(w(g, 3, 'M'), 4, '兔子空地不受影響'); assert.equal(w(g, 12, 'E'), 2, '自己的棋子不動'); assert.deepEqual(bt(g, 8, 'E'), ['roost']);
  assert.equal(pl(g, 'E').vp, 4, '鋸木廠、木頭、工坊、要塞 = 4 分（戰士不算分）'); assert.ok(g.discard.includes(f));
  assert.equal(R.keepClearing(g), null);
});
test('6.2.3 Favor that removes Marquise warriors lets Field Hospitals trigger per clearing while the keep survives', () => {
  const g = crafter(); for (const c of [6, 8, 12]) B(g, c, 'E', 'roost');
  T(g, 3, 'M', 'keep'); W(g, 6, 'M', 1); W(g, 8, 'M', 2); give(g, 'M', 'Anvil'); give(g, 'M', 'Foxfolk Steel');
  R.craft(g, 'E', give(g, 'E', 'Favor of the Foxes').id, [6, 8, 12]); R.settle(g);
  assert.deepEqual(kinds(g), ['field-hospital', 'field-hospital']); assert.equal(g.pending[0].who, 'M');
  assert.deepEqual([g.pending[0].clearing, g.pending[0].n], [6, 1]); assert.deepEqual([g.pending[1].clearing, g.pending[1].n], [8, 2]);
  R.act(g, 'M', { type: 'field-hospital', card: R.view(g, 'M').pending.cards[0] }); R.act(g, 'M', { type: 'field-hospital', card: null });
  assert.deepEqual(g.pending, []); assert.equal(w(g, 3, 'M'), 1, '第一個問的 6 號救回 1 個，第二個（8 號 2 個）放棄');
});
test('6.2.3 a queued Field Hospitals decision stays (as a decoy) once its card is gone, and is dropped only when the public keep is gone', () => {
  let g = crafter(); for (const c of [6, 8, 12]) B(g, c, 'E', 'roost');
  T(g, 3, 'M', 'keep'); W(g, 6, 'M', 1); W(g, 8, 'M', 2); give(g, 'M', 'Anvil'); // 只有一張牌，兩個空地都想救
  R.craft(g, 'E', give(g, 'E', 'Favor of the Foxes').id, [6, 8, 12]); R.settle(g);
  assert.equal(g.pending.length, 2); R.act(g, 'M', { type: 'field-hospital', card: R.view(g, 'M').pending.cards[0] });
  assert.deepEqual(kinds(g), ['field-hospital'], '第二個仍然要問：丟掉它就等於告訴對手「他手上沒有第二張可用的牌」'); assert.ok(R.decoy(g)); assert.equal(R.view(g, 'M').pending.empty, true);
  assert.deepEqual(R.view(g, 'E').pending, { who: 'M', kind: 'field-hospital' }); R.autoPlay(g, 'M'); assert.deepEqual(g.pending, []); assert.equal(w(g, 3, 'M'), 1);
  g = crafter(); T(g, 3, 'M', 'keep'); W(g, 3, 'M', 1); W(g, 6, 'M', 1); give(g, 'M', 'Anvil'); R.ask(g, 'M', 'field-hospital', { clearing: 6, n: 1 }); g.board[3].tokens = []; R.settle(g);
  assert.deepEqual(g.pending, [], '要塞沒了不問（要塞在不在是公開的）');
});
test('2.1.5 / 4.1 ambush cards cannot be crafted', () => {
  const g = crafter(); B(g, 8, 'M', 'workshop'); const a = give(g, 'M', 'Ambush', 'fox'); userErr(() => R.craft(g, 'M', a.id, []), /伏擊/); userErr(() => R.craft(g, 'M', a.id, [8]), /伏擊/);
});

// ======== 牌堆與棄牌（2.1.2、7.6.2）========
test('2.1.2 draw takes from the top; an empty deck is reshuffled from the discard immediately; both empty draws what exists', () => {
  const g = blank(fresh()); const top = g.deck[g.deck.length - 1];
  assert.equal(R.draw(g, 'M', 1)[0], top);
  g.discard = g.deck.splice(0, 10); g.deck.length = 2; const total = 12;
  assert.equal(R.draw(g, 'M', 5).length, 5); assert.equal(g.deck.length + g.discard.length + pl(g, 'M').hand.length - 1, total - 0, '牌沒有消失');
  g.deck = []; g.discard = []; assert.equal(R.draw(g, 'M', 3).length, 0);
});
test('7.6.2 discardDownTo asks only when over the limit; the owner picks which cards; autoPlay discards some legal set', () => {
  const g = blank(fresh()); const m = pl(g, 'M'); R.draw(g, 'M', 5); R.discardDownTo(g, 'M', 5); assert.deepEqual(g.pending, []);
  R.draw(g, 'M', 2); R.discardDownTo(g, 'M', 5); R.settle(g); assert.deepEqual(kinds(g), ['discard']); assert.equal(g.players[g.turn].id, 'M');
  userErr(() => R.act(g, 'M', { type: 'discard', cards: [m.hand[0].id] }), /2 張/);
  userErr(() => R.act(g, 'M', { type: 'discard', cards: [m.hand[0].id, m.hand[0].id] }), /2 張/);
  const ids = [m.hand[1].id, m.hand[4].id]; R.act(g, 'M', { type: 'discard', cards: ids });
  assert.equal(m.hand.length, 5); assert.deepEqual(g.discard.map((c) => c.id), ids);
  R.draw(g, 'M', 1); R.discardDownTo(g, 'M', 5); R.settle(g); R.autoPlay(g, 'M'); assert.equal(m.hand.length, 5); assert.deepEqual(g.pending, []);
});

// ======== 資訊可見度（1.2.1、1.2.2）========
test('1.2 view: own hand in full, opponents only handCount; pending details only for the owner; no hidden-card leak mid-battle', () => {
  const g = blank(fresh()); brawl(g, 3, 2); const amb = give(g, 'E', 'Ambush', 'fox'); give(g, 'E', 'Bake Sale'); give(g, 'E', 'Codebreakers'); give(g, 'M', 'Root Tea', 'mouse'); dice(g, 1, 1);
  R.startBattle(g, 'M', 8, 'E');
  const mv = R.view(g, 'M'), ev = R.view(g, 'E'), s = JSON.stringify(mv);
  for (const n of ['Ambush', 'Bake Sale', 'Codebreakers']) assert.ok(!s.includes(n), `M 的 view 不該含 E 的手牌 ${n}`);
  assert.equal(mv.players.find((p) => p.id === 'E').handCount, 3); assert.ok(!('hand' in mv.players.find((p) => p.id === 'E')));
  assert.deepEqual(mv.hand.map((c) => c.name), ['Root Tea']); assert.equal(ev.hand.length, 3);
  assert.deepEqual(mv.pending, { who: 'E', kind: 'ambush' }); assert.deepEqual(ev.pending, { who: 'E', kind: 'ambush', cards: [amb.id] });
  assert.equal(mv.turn, 'E'); assert.equal(mv.active, 'M'); assert.equal(typeof mv.deck, 'number'); assert.equal(mv.deck, g.deck.length);
  assert.ok(Array.isArray(mv.discard)); assert.deepEqual(mv.itemSupply, D.ITEM_SUPPLY); assert.equal(mv.status, 'play'); assert.equal(mv.winners, null);
  assert.deepEqual(mv.board, g.board);
  R.act(g, 'E', { type: 'ambush', card: amb.id });
  assert.ok(R.view(g, 'M').discard.some((c) => c.id === amb.id), '打出的伏擊進公開棄牌堆');
  const pv = (() => { const g2 = blank(fresh()); perm(g2, 'E', 'Armorers'); return R.view(g2, 'M').players.find((p) => p.id === 'E'); })();
  assert.deepEqual(pv.persistent.map((c) => c.name), ['Armorers'], '持續效果是公開的');
});
test('view reveals the game state to an observer id without leaking any hand', () => {
  const g = blank(fresh()); give(g, 'M', 'Anvil'); const v = R.view(g, 'nobody');
  assert.deepEqual(v.hand, []); assert.ok(!JSON.stringify(v).includes('Anvil'));
});

// ======== act / leave / hooks ========
test('act: only the pending head owner may answer, with the right kind; free actions need the active seat and a registered handler', () => {
  const g = blank(fresh()); brawl(g, 3, 2); give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0); R.startBattle(g, 'M', 8, 'E');
  userErr(() => R.act(g, 'M', { type: 'ambush', card: null }), /還沒輪到/);
  userErr(() => R.act(g, 'E', { type: 'foil', card: null }), /先回應/);
  userErr(() => R.act(g, 'nobody', { type: 'ambush' }), /不在這局/);
  R.act(g, 'E', { type: 'ambush', card: null });
  userErr(() => R.act(g, 'E', { type: 'march' }), /還沒輪到/);
  userErr(() => R.act(g, 'M', { type: 'march' }), /未知的動作/);
});
test('hooks: a later unit can register ACT / PENDING / DRIVERS without editing the core', () => {
  const g = blank(fresh()); W(g, 7, 'M', 3);
  R.ACT.march = (g2, p, a) => R.move(g2, p.id, a.from, a.to, a.n);
  R.PENDING['t-kind'] = { respond(g2, pend, p, a) { if (a.ok !== true) throw Object.assign(new Error('no'), { user: true }); g2.hooked = true; }, auto: () => ({ type: 't-kind', ok: true }), view: () => ({ hint: 1 }) };
  const drv = (g2) => { if (!g2.wantAsk) return false; g2.wantAsk = false; R.ask(g2, 'E', 't-kind'); return true; };
  R.DRIVERS.push(drv);
  try {
    R.act(g, 'M', { type: 'march', from: 7, to: 3, n: 2 }); assert.equal(w(g, 3, 'M'), 2);
    userErr(() => R.act(g, 'E', { type: 'march', from: 7, to: 3, n: 1 }), /還沒輪到/);
    g.wantAsk = true; R.settle(g); assert.equal(g.pending[0].kind, 't-kind'); assert.equal(g.turn, 1); const no = g.turnNo;
    assert.deepEqual(R.view(g, 'E').pending, { who: 'E', kind: 't-kind', hint: 1 });
    R.autoPlay(g, 'E'); assert.equal(g.hooked, true); assert.equal(g.turn, g.active); assert.ok(g.turnNo > no);
  } finally { delete R.ACT.march; delete R.PENDING['t-kind']; R.DRIVERS.splice(R.DRIVERS.indexOf(drv), 1); }
});
test('leave: marks the player out, drops their decisions, aborts a battle they were in, returns who is left', () => {
  let g = blank(fresh()); brawl(g, 3, 2); give(g, 'E', 'Ambush', 'fox'); dice(g, 0, 0); R.startBattle(g, 'M', 8, 'E');
  assert.equal(R.leave(g, 'E'), 1); assert.equal(pl(g, 'E').in, false); assert.deepEqual(g.pending, []); assert.equal(g.battle, null); assert.ok(g.players[g.turn]);
  assert.equal(R.leave(g, 'E'), 1, '重複離開不會多算'); assert.equal(R.leave(g, 'nobody'), 1);
  g = fresh(); assert.equal(R.leave(g, 'M'), 1);
  const g3 = R.create([{ id: 'M', name: '貓', faction: 'marquise' }, { id: 'E', name: '鳥', faction: 'eyrie' }]); assert.equal(R.leave(g3, 'E'), 1); assert.deepEqual(kinds(g3), ['setup-keep'], '別人的決定留著');
  userErr(() => R.act(g3, 'E', { type: 'setup-keep', clearing: 1 }), /不在這局/);
});

// ======== 隨機模擬 ========
function invariants(g) {
  const cards = [...g.deck, ...g.discard, ...g.players.flatMap((p) => [...p.hand, ...p.persistent])].map((c) => c.id).sort((a, b) => a - b);
  assert.deepEqual(cards, Array.from({ length: 50 }, (_, i) => i), '每張牌恰在一處');
  const tot = {};
  for (const c of CL) {
    const cell = g.board[c];
    for (const [pid, n] of Object.entries(cell.warriors)) { assert.ok(Number.isInteger(n) && n > 0, `空地 ${c} ${pid} 戰士 ${n}`); tot[pid + ':warrior'] = (tot[pid + ':warrior'] || 0) + n; }
    const slots = cell.buildings.length; assert.ok(slots <= D.openSlots(c), `空地 ${c} 建築 ${slots} > 格位 ${D.openSlots(c)}`);
    for (const x of [...cell.buildings, ...cell.tokens]) tot[x.pid + ':' + x.type] = (tot[x.pid + ':' + x.type] || 0) + 1;
  }
  for (const p of g.players) {
    const total = { marquise: { warrior: 25, sawmill: 6, workshop: 6, recruiter: 6, wood: 8, keep: 1 }, eyrie: { warrior: 20, roost: 7 } }[p.faction];
    for (const [k, n] of Object.entries(tot)) if (k.startsWith(p.id + ':')) assert.ok(n <= (total[k.slice(p.id.length + 1)] ?? 0), `${k} 超過供應 ${n}`);
    assert.ok(Number.isInteger(p.vp) && p.vp >= 0, `vp ${p.vp}`);
    assert.equal(new Set(p.persistent.map((c) => c.name)).size, p.persistent.length, '持續效果不重複');
  }
  const items = Object.fromEntries(Object.keys(D.ITEM_SUPPLY).map((k) => [k, g.itemSupply[k] + g.players.flatMap((p) => p.items).filter((x) => x === k).length]));
  assert.deepEqual(items, D.ITEM_SUPPLY, '道具供應 + 已製作 = 12');
  assert.ok(Number.isInteger(g.turn) && g.turn >= 0 && g.turn < g.players.length, `turn ${g.turn}`);
  if (g.status === 'play') assert.equal(g.turn, g.pending.length ? g.players.findIndex((p) => p.id === g.pending[0].who) : g.active);
  if (g.battle) assert.ok(g.pending.length, '戰鬥進行中一定有人在等決定');
  if (g.status === 'over') assert.deepEqual([g.pending.length, g.battle], [0, null]);
  assert.ok(g.log.length <= 50);
}
const rnd = (n) => randomInt(n);
const pick = (a) => a[rnd(a.length)];
const sample = (a, k) => shuffle([...a]).slice(0, k);

function randomWorld(g) {
  blank(g);
  const M = pl(g, 'M'), E = pl(g, 'E');
  if (rnd(5)) T(g, pick(D.CORNERS), 'M', 'keep');
  for (const [pid, type] of [['M', 'sawmill'], ['M', 'workshop'], ['M', 'recruiter'], ['E', 'roost']]) for (let i = rnd(7); i > 0; i--) { const c = pick(CL); if (R.canPlace(g, pid, c, type)) R.place(g, pid, c, type); }
  for (let i = rnd(6); i > 0; i--) { const c = pick(CL); if (R.canPlace(g, 'M', c, 'wood')) R.place(g, 'M', c, 'wood'); }
  for (const c of CL) for (const pid of ['M', 'E']) if (rnd(3) && R.canPlace(g, pid, c, 'warrior')) R.place(g, pid, c, 'warrior', 1 + rnd(4));
  g.deck = shuffle(g.deck);
  for (const p of [M, E]) {
    R.draw(g, p.id, rnd(8));
    for (const name of sample(['Armorers', 'Sappers', 'Brutal Tactics', 'Scouting Party', 'Codebreakers', 'Cobbler'], rnd(4))) { const i = g.deck.findIndex((c) => c.name === name); if (i >= 0 && !p.persistent.some((c) => c.name === name)) p.persistent.push(...g.deck.splice(i, 1)); }
  }
  if (rnd(3) === 0) { // 偏向罕見路徑：Favor 加上同花色的 3 個製作點、雙方都有伏擊牌（才會走到反制）
    const p = pick([M, E]), suit = pick(['fox', 'bunny', 'mouse']), i = g.deck.findIndex((c) => c.kind === 'oneshot' && c.suit === suit);
    if (i >= 0) { p.hand.push(...g.deck.splice(i, 1)); for (const c of CL.filter((x) => D.MAP[x].suit === suit).slice(0, 3)) if (R.canPlace(g, p.id, c, p === M ? 'workshop' : 'roost')) R.place(g, p.id, c, p === M ? 'workshop' : 'roost'); }
    for (const q of [M, E]) for (let n = rnd(3); n > 0; n--) { const j = g.deck.findIndex((c) => c.kind === 'ambush'); if (j >= 0) q.hand.push(...g.deck.splice(j, 1)); }
  }
  E.leader = pick(Object.keys(D.LEADERS)); M.vp = rnd(30); E.vp = rnd(30); g.active = rnd(2);
  g.itemSupply = { ...D.ITEM_SUPPLY }; R.settle(g); // active 改過，重算 turn
}
const randomReply = (g) => { // 只用 view 給的合法選項回覆，順便走一遍 view 的程式
  const head = g.pending[0], v = R.view(g, head.who).pending, p = pl(g, head.who);
  switch (head.kind) {
    case 'ambush': case 'foil': case 'field-hospital': return { type: head.kind, card: rnd(2) && v.cards.length ? pick(v.cards) : null };
    case 'battle-effects': return { type: head.kind, use: sample(v.options, rnd(v.options.length + 1)) };
    case 'hits': return { type: 'hits', pieces: sample(v.options, v.n) };
    case 'discard': return { type: 'discard', cards: sample(p.hand.map((c) => c.id), v.n) };
    default: throw new Error(`沒處理 ${head.kind}`);
  }
};
let CUR = null; // 目前這局，失敗時印出來
const seen = {}; // 覆蓋率：每種待決定、成功的製作、各種結果各出現幾次
const hit = (k) => { seen[k] = (seen[k] || 0) + 1; };
function fuzzGame() {
  const g = fresh({ keep: pick(D.CORNERS), leader: pick(Object.keys(D.LEADERS)), order: rnd(2) ? ['marquise', 'eyrie'] : ['eyrie', 'marquise'] });
  CUR = g; invariants(g);
  for (let round = 0; round < 6 && g.status === 'play'; round++) {
    randomWorld(g); invariants(g);
    for (let k = 0; k < 8 && g.status === 'play'; k++) { // 隨機製作、移動（允許被拒絕，不允許弄壞狀態）
      const p = pick(g.players), card = p.hand.length ? pick(p.hand) : null;
      if (card) { try { R.craft(g, p.id, card.id, card.cost.map((s) => pick(CL.filter((c) => s === 'wild' || D.MAP[c].suit === s)))); R.settle(g); hit('craft:' + card.kind); } catch (e) { if (!e.user) throw e; } }
      invariants(g);
      while (g.pending.length && g.status === 'play') { hit('pending:' + g.pending[0].kind); R.act(g, g.pending[0].who, randomReply(g)); invariants(g); }
      const from = pick(CL), to = pick(MAPADJ[from]); if (R.canMove(g, p.id, from, to, 1)) R.move(g, p.id, from, to, 1 + rnd(w(g, from, p.id)));
      invariants(g);
    }
    if (g.status !== 'play') break;
    const A = pick(g.players), Dd = g.players.find((p) => p !== A), spots = CL.filter((c) => w(g, c, A.id) && (w(g, c, Dd.id) || bt(g, c, Dd.id).length));
    if (!spots.length) continue;
    R.startBattle(g, A.id, pick(spots), Dd.id); hit('battle'); invariants(g);
    if (rnd(3) === 0) { R.discardDownTo(g, pick(g.players).id, rnd(6)); R.settle(g); }
    for (let step = 0; g.pending.length && g.status === 'play'; step++) {
      assert.ok(step < 50, '戰鬥沒收斂');
      hit('pending:' + g.pending[0].kind); const who = g.pending[0].who; if (rnd(4) === 0) R.autoPlay(g, who); else R.act(g, who, randomReply(g));
      invariants(g);
      const v = R.view(g, 'M'), e = R.view(g, 'E'); // 每步都檢查 view 不洩漏
      for (const [mine, other] of [[v, 'E'], [e, 'M']]) { assert.ok(!('hand' in mine.players.find((x) => x.id === other))); JSON.stringify(mine); }
    }
    if (g.status === 'play') assert.deepEqual([g.battle, g.pending], [null, []]);
  }
  return g;
}
const MAPADJ = Object.fromEntries(CL.map((c) => [c, D.MAP[c].adj]));
test('fuzz: 300 random games keep every invariant after every step (cards, pieces, slots, items, turn, vp)', () => {
  let over = 0;
  for (let i = 0; i < 300; i++) {
    let g;
    try { g = fuzzGame(); if (g.status === 'over') over++; } catch (e) { console.error('FUZZ 失敗的狀態：', JSON.stringify(CUR)); throw e; }
  }
  assert.ok(over > 0, '模擬中至少有一局打到 30 分結束（0 局 = 隨機輸入沒覆蓋到勝利檢查）');
  for (const k of ['battle', 'pending:ambush', 'pending:foil', 'pending:battle-effects', 'pending:hits', 'pending:field-hospital', 'pending:discard', 'craft:item', 'craft:persistent', 'craft:oneshot']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  if (process.env.ROOT_FUZZ_STATS) console.log('fuzz 覆蓋', over, '局結束', JSON.stringify(seen));
});

// ======== 突變檢查：故意弄壞規則，對應的測試必須失敗 ========
const SRC = fs.readFileSync(path.join(__dirname, 'root.js'), 'utf8');
function mutate(from, to) {
  assert.equal(SRC.split(from).length - 1, 1, `突變來源要剛好出現一次：${from}`);
  const file = path.join(__dirname, 'root.mutant.js'), m = new Module(file, module);
  m.filename = file; m.paths = Module._nodeModulePaths(__dirname);
  m._compile(SRC.replace(from, to), file);
  return m.exports;
}
const MUTANTS = [
  ["lead.find((p) => p.faction === 'eyrie')?.id ?? null", 'null', /^2\.8/, 'ruler ignores the Eyrie tie rule'],
  ['const cell = g.board[c], w = Math.min(hits, warriors(g, c, pid));', 'const cell = g.board[c], w = 0;', /^4\.3\.3 hits remove warriors/, 'hits remove buildings before warriors'],
  ['(dw === 0 ? 1 : 0)', '0', /^4\.3\.2 III/, 'defenseless gives no extra hit'],
  ['(b.armor[pid] ? 0 : h.rolled) + h.extra', 'b.armor[pid] ? 0 : h.rolled + h.extra', /^Armorers/, 'Armorers also ignores extra hits'],
  ["if (ruler(g, from) !== pid && ruler(g, to) !== pid) return '你必須統治出發或目的空地';", '', /^4\.2\.1/, 'move ignores the must-rule requirement'],
  ['if (used >= have) err(', 'if (false) err(', /^4\.1\.1 craft: each crafting piece/, 'crafting pieces can be reused in a turn'],
  ['stale: (g) => !keepClearing(g),', 'stale: (g) => false,', /^6\.2\.2 removing the keep/, 'Field Hospitals still work without a keep'],
  ["p.faction !== 'marquise' && keepClearing(g) === c", 'false', /^6\.2\.2 keep clearing/, 'anyone may place in the keep clearing'],
  ['b.step = b.foil != null', 'b.step = true', /^4\.3\.1 I ambush foiled/, 'foiling an ambush has no effect'],
];
test('mutation: deliberately broken copies of the engine make the matching tests fail', () => {
  const real = R;
  try {
    for (const [from, to, re, what] of MUTANTS) {
      assert.deepEqual(runSome(re), [], `未突變時 ${what} 的測試必須通過`);
      assert.ok(tests.some(([n]) => re.test(n)), `沒有測試命中 ${re}`);
      R = mutate(from, to);
      const failed = runSome(re);
      R = real;
      assert.ok(failed.length > 0, `突變「${what}」沒有被任何測試抓到`);
    }
  } finally { R = real; }
});

// ---- 執行 ----
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n  ${(e.stack || e).toString().split('\n').slice(0, 6).join('\n  ')}`); }
}
if (failed) { console.error(`root.test.js: ${failed}/${tests.length} failed`); process.exit(1); }
console.log(`root.test.js: all ${tests.length} passed`);
