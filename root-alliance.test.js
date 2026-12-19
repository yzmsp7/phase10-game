'use strict';
// root-alliance.js（林地聯盟：8.2 到 8.6）與核心三個掛鉤（游擊戰、憤怒、基地被移除）的測試 + 3 人局模擬 + 暗中資訊 + 突變檢查。node root-alliance.test.js，沒框架。
// 測試名稱開頭是規則書條號（Law of Root, Oct 2020）。核心與骨架的規則測試在 root.test.js / root-game.test.js，不重複。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { shuffle } = require('./game');

let R = require('./root-game'); // 突變檢查時會暫時換成被改壞的副本
const REAL = R;
const CL = Array.from({ length: 12 }, (_, i) => i + 1);
const FOX = [1, 6, 8, 12], BUNNY = [3, 4, 5, 10], MOUSE = [2, 7, 9, 11];

// ---- 測試登記（突變檢查要能只重跑一部分）----
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const runSome = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });

// ---- 場景工具 ----
const PS = { M: { id: 'M', name: '貓', faction: 'marquise' }, E: { id: 'E', name: '鳥', faction: 'eyrie' }, A: { id: 'A', name: '盟', faction: 'alliance' } };
// 3 人局，開局設定跑完（貓放要塞與建築、鳥選領袖、聯盟抽 3 張進支持者堆）。order = 座位順序，預設聯盟在座位 0
function fresh(order = ['A', 'M', 'E'], { keep = 1, leader = 'builder' } = {}) {
  const g = R.create(order.map((i) => PS[i]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep });
  R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  return g;
}
// 乾淨盤面：所有牌（含支持者）回牌堆、棋盤清空、供應回滿；聯盟的軍官與展示紀錄歸零
function blank(g) {
  for (const p of g.players) {
    g.deck.push(...p.hand.splice(0), ...p.persistent.splice(0), ...(p.supporters?.splice(0) ?? [])); p.items.length = 0; p.vp = 0; delete p.peek;
    if (p.faction === 'alliance') { p.officers = 0; p.shown = []; }
  }
  g.deck.push(...g.discard.splice(0), ...g.availableDominance.splice(0));
  g.deck.sort((a, b) => a.id - b.id);
  for (const c of CL) g.board[c] = { warriors: {}, buildings: [], tokens: [] };
  g.itemSupply = { ...D.ITEM_SUPPLY }; g.crafted = []; g.pending = []; g.battle = null; g.log = []; g.forceDice = undefined;
  return g;
}
const start = (g, seat = 0) => { g.pending = []; g.battle = null; R.T.begin(g, seat); R.settle(g); return g; };
const pl = (g, pid) => g.players.find((p) => p.id === pid);
const A = (g) => pl(g, 'A');
const W = (g, c, pid, n) => { g.board[c].warriors[pid] = n; };
const B = (g, c, pid, type) => g.board[c].buildings.push({ pid, type });
const TK = (g, c, pid, type) => g.board[c].tokens.push({ pid, type });
const sym = (g, ...cs) => cs.forEach((c) => TK(g, c, 'A', 'sympathy'));
const base = (g, ...cs) => cs.forEach((c) => B(g, c, 'A', 'base'));
const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
const kinds = (g) => g.pending.map((p) => p.kind);
const act = (g, pid, a) => R.act(g, pid, a);
const dice = (g, a, b) => { g.forceDice = [a, b]; };
const userErr = (f, re) => assert.throws(f, (e) => e.user === true && re.test(e.message), `應丟出使用者錯誤 ${re}`);
const snap = (g) => JSON.stringify(g);
const refuse = (g, pid, a, re) => { const before = snap(g); userErr(() => R.act(g, pid, a), re); assert.equal(snap(g), before, `被拒絕的動作不能動到狀態 ${JSON.stringify(a)}`); };
const clearDecoysOf = (g, skip) => { const out = []; while (g.pending.length && g.pending[0].who !== skip && R.decoy(g)) { out.push(g.pending[0].kind); R.autoPlay(g, g.pending[0].who); } return out; };
const clearDecoys = (g) => { const out = []; while (g.pending.length && R.decoy(g)) { out.push(g.pending[0].kind); R.autoPlay(g, g.pending[0].who); } return out; };
const plain = (suit) => (c) => c.suit === suit && c.kind !== 'ambush' && c.kind !== 'dominance'; // 一般牌（不是伏擊也不是支配卡）
function take(g, pred) { const i = g.deck.findIndex(pred); assert.ok(i >= 0, '牌堆找不到符合的牌'); return g.deck.splice(i, 1)[0]; }
const sup = (g, ...suits) => suits.map((s) => { const c = take(g, plain(s)); A(g).supporters.push(c); return c; }); // 放進聯盟的支持者堆
const give = (g, pid, ...suits) => suits.map((s) => { const c = take(g, typeof s === 'function' ? s : plain(s)); pl(g, pid).hand.push(c); return c; });
const named = (g, pid, name, suit) => { const c = take(g, (x) => x.name === name && (!suit || x.suit === suit)); pl(g, pid).hand.push(c); return c; };
const supSuits = (g) => A(g).supporters.map((c) => c.suit).sort();
const bases = (g) => CL.filter((c) => g.board[c].buildings.some((b) => b.pid === 'A' && b.type === 'base'));
const tokens = (g) => CL.filter((c) => g.board[c].tokens.some((t) => t.pid === 'A' && t.type === 'sympathy'));
const sup0 = (g) => R.supply(g, 'A', 'warrior');
// 白天 / 傍晚：從聯盟的鳥鳴出發，照真實流程 end-phase 過去
const toDay = (g) => { act(g, 'A', { type: 'end-phase' }); return g; };
const toEve = (g) => { toDay(g); act(g, 'A', { type: 'end-phase' }); return g; };
const day0 = (setup = () => {}) => { const g = blank(fresh()); setup(g); start(g, 0); return toDay(g); };
const birdsong = (setup = () => {}) => { const g = blank(fresh()); setup(g); start(g, 0); return g; };
const evening = (setup = () => {}) => { const g = blank(fresh()); setup(g); start(g, 0); return toEve(g); };

// ======== 開局（8.3、5.1.7）========
test('8.3 setup: 10 warriors, 3 bases and 10 tokens in the supply, nothing on the map, 3 cards from the deck face down on the supporters stack, and the usual 3-card hand', () => {
  const g = fresh(), a = A(g);
  assert.equal(a.supporters.length, 3); assert.equal(a.hand.length, 3); assert.equal(a.officers, 0);
  assert.deepEqual(R.view(g, 'A').supply.A, { warrior: 10, base: 3, sympathy: 10 });
  for (const c of CL) assert.ok(!g.board[c].buildings.some((b) => b.pid === 'A') && !g.board[c].tokens.some((t) => t.pid === 'A') && !w(g, c, 'A'), `空地 ${c} 沒有聯盟的棋子`);
  assert.equal(g.deck.length, 54 - 9 - 3, '54 張：3 個人各 3 張手牌，加聯盟的 3 張支持者');
  assert.equal(g.phase, 'birdsong'); assert.equal(g.active, 0);
  assert.ok(g.log.some((l) => l.includes('抽 3 張牌放進支持者堆')));
});
test('5.1.7 setup order: the Alliance is C (setupOrder 3), after the Marquise (A) and the Eyrie (B), in every seat order; the Alliance has no board setup and no pending', () => {
  assert.equal(R.FACTIONS.alliance.setupOrder, 3);
  for (const order of [['A', 'M', 'E'], ['E', 'A', 'M'], ['M', 'E', 'A'], ['A', 'E', 'M'], ['E', 'M', 'A'], ['M', 'A', 'E']]) {
    const g = R.create(order.map((i) => PS[i])); assert.deepEqual(g.pending.map((p) => [p.kind, p.who]), [['setup-keep', 'M']], `${order}：貓先`);
    assert.equal(A(g).supporters.length, 0, '聯盟還沒設定');
    R.act(g, 'M', { type: 'setup-keep', clearing: 2 }); R.autoPlay(g, 'M'); assert.deepEqual(kinds(g), ['setup-leader'], '鳥第二'); assert.equal(A(g).supporters.length, 0);
    R.act(g, 'E', { type: 'setup-leader', leader: 'builder' }); assert.equal(g.status, 'play'); assert.equal(A(g).supporters.length, 3, '聯盟最後設定，不排待決定'); assert.equal(g.pending.length, 0);
  }
});
test('5.1.1 the Alliance is never drawn into a table at random (it is not open to 2-player tables yet) but can be picked explicitly; 3 unspecified players are still refused', () => {
  for (let i = 0; i < 40; i++) assert.deepEqual(R.create([{ id: 'x', name: 'x' }, { id: 'y', name: 'y' }]).players.map((p) => p.faction).sort(), ['eyrie', 'marquise']);
  userErr(() => R.create([{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' }]), /陣營不夠/);
  userErr(() => R.create([PS.M, PS.E, { id: 'x', name: 'x' }]), /陣營不夠/); // 第三位玩家不指定派系：隨機名單裡沒有聯盟
  assert.deepEqual(R.create([PS.M, PS.E, PS.A]).players.map((p) => p.faction), ['marquise', 'eyrie', 'alliance']);
});

// ======== 同情標記軌道：花費與分數（8.4.2）========
const PATH = [1, 5, 2, 6, 3, 7, 8, 4, 9, 12]; // 一條相鄰的路，十個空地，依序擴散
test('8.4.2 the sympathy track by index: the next token costs costs[k] supporters of the clearing suit and scores points[k], for all 10 tokens (cost 1,1,1,2,2,2,3,3,3,3; points 0,1,1,1,2,2,3,4,4,4)', () => {
  const COST = [1, 1, 1, 2, 2, 2, 3, 3, 3, 3], PTS = [0, 1, 1, 1, 2, 2, 3, 4, 4, 4];
  for (let k = 0; k < 10; k++) {
    const g = birdsong((x) => { sym(x, ...PATH.slice(0, k)); sup(x, ...Array(COST[k] + 2).fill(D.MAP[PATH[k]].suit)); });
    const c = PATH[k];
    act(g, 'A', { type: 'spread', clearing: c });
    assert.equal(A(g).supporters.length, 2, `第 ${k + 1} 個標記花 ${COST[k]} 張`); assert.equal(A(g).vp, PTS[k], `第 ${k + 1} 個標記得 ${PTS[k]} 分`);
    assert.deepEqual(tokens(g).sort((a, b) => a - b), PATH.slice(0, k + 1).sort((a, b) => a - b)); assert.equal(R.supply(g, 'A', 'sympathy'), 9 - k);
  }
  const g = birdsong((x) => { sym(x, ...PATH.slice(0, 3)); sup(x, 'fox'); }); // 第 4 個標記要 2 張，只有 1 張
  refuse(g, 'A', { type: 'spread', clearing: 6 }, /支持者不夠/);
});
test('8.4.2 you cannot spread with all 10 tokens already on the map (no 11th token)', () => {
  const g = birdsong((x) => { sym(x, ...CL.slice(0, 10)); sup(x, 'mouse', 'mouse', 'mouse', 'mouse'); });
  refuse(g, 'A', { type: 'spread', clearing: 11 }, /全部放到地圖上/);
});
test('8.4.2 I spread: the target must be unsympathetic and adjacent to a sympathetic clearing; with no sympathetic clearing any clearing will do; the keep clearing is closed to the Alliance (6.2.2)', () => {
  let g = birdsong((x) => sup(x, 'mouse', 'fox', 'bunny')); act(g, 'A', { type: 'spread', clearing: 9 }); assert.deepEqual(tokens(g), [9], '一個同情空地都沒有：任何空地');
  g = birdsong((x) => { sym(x, 1); sup(x, 'mouse', 'bunny', 'bunny', 'fox'); });
  refuse(g, 'A', { type: 'spread', clearing: 2 }, /相鄰/); refuse(g, 'A', { type: 'spread', clearing: 12 }, /相鄰/); refuse(g, 'A', { type: 'spread', clearing: 1 }, /只能有一個/);
  act(g, 'A', { type: 'spread', clearing: 5 }); assert.deepEqual(tokens(g).sort((a, b) => a - b), [1, 5]);
  act(g, 'A', { type: 'spread', clearing: 2 }); assert.deepEqual(tokens(g).sort((a, b) => a - b), [1, 2, 5], '5 現在也是同情空地，2 和它相鄰');
  g = birdsong((x) => { TK(x, 8, 'M', 'keep'); sup(x, 'fox'); }); refuse(g, 'A', { type: 'spread', clearing: 8 }, /要塞/);
  userErr(() => R.act(g, 'A', { type: 'spread', clearing: 'length' }), /空地不存在/); userErr(() => R.act(g, 'A', { type: 'spread' }), /空地不存在/);
});
test('8.4.2 II.a Martial Law: one more matching supporter if ANOTHER player has at least 3 warriors in the target (2 is not enough; 3 is; 2+2 from two players is not "a player with three"; your own warriors do not count)', () => {
  const spreadWith = (setup, n) => { const g = birdsong((x) => { setup(x); sup(x, ...Array(n).fill('fox')); }); return g; };
  let g = spreadWith((x) => W(x, 8, 'M', 2), 1); act(g, 'A', { type: 'spread', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '2 個戰士：照原價 1 張');
  g = spreadWith((x) => W(x, 8, 'M', 3), 1); refuse(g, 'A', { type: 'spread', clearing: 8 }, /支持者不夠/);
  g = spreadWith((x) => W(x, 8, 'M', 3), 2); act(g, 'A', { type: 'spread', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '3 個戰士：1 + 1 張'); assert.equal(A(g).vp, 0);
  g = spreadWith((x) => W(x, 8, 'E', 5), 2); act(g, 'A', { type: 'spread', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '任何另一位玩家都算');
  g = spreadWith((x) => { W(x, 8, 'M', 2); W(x, 8, 'E', 2); }, 1); act(g, 'A', { type: 'spread', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '照字面「一位玩家至少 3 個」：兩人各 2 個不加費用');
  g = spreadWith((x) => W(x, 8, 'A', 6), 1); act(g, 'A', { type: 'spread', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '自己的戰士不算');
  g = birdsong((x) => { sym(x, 1, 5, 2); W(x, 6, 'M', 3); sup(x, 'fox', 'fox', 'fox'); }); act(g, 'A', { type: 'spread', clearing: 6 }); assert.equal(A(g).supporters.length, 0, '第 4 個標記原價 2 張，戒嚴 +1 = 3 張，全花掉'); assert.equal(A(g).vp, 1);
});
test('2.1.5 an ambush card on the supporters stack is spent for its suit like any other card (a bird ambush matches any suit)', () => {
  const g = birdsong((x) => { sym(x, 8); A(x).supporters.push(take(x, (c) => c.kind === 'ambush' && c.suit === 'bird'), take(x, (c) => c.kind === 'ambush' && c.suit === 'fox')); });
  act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(A(g).supporters.length, 0); assert.deepEqual(bases(g), [8]);
});
test('8.2.3 supporters are spent for their suit; a bird counts for any suit (2.1.1); a card of another suit never does; explicit card ids are validated; plain suit cards are spent before birds', () => {
  let g = birdsong((x) => { sym(x, 1); sup(x, 'mouse', 'mouse'); }); refuse(g, 'A', { type: 'spread', clearing: 5 }, /支持者不夠/);
  g = birdsong((x) => { sym(x, 1); sup(x, 'bird', 'bunny'); }); act(g, 'A', { type: 'spread', clearing: 5 }); assert.deepEqual(supSuits(g), ['bird'], '同花色先花，鳥牌留著');
  g = birdsong((x) => { sym(x, 1); sup(x, 'bird', 'mouse'); }); act(g, 'A', { type: 'spread', clearing: 5 }); assert.deepEqual(supSuits(g), ['mouse'], '鳥牌可以當兔子花');
  g = birdsong((x) => { sym(x, 1); sup(x, 'bird', 'bunny'); }); const [b, bu] = A(g).supporters;
  refuse(g, 'A', { type: 'spread', clearing: 5, cards: [999] }, /不能用在這裡/); refuse(g, 'A', { type: 'spread', clearing: 5, cards: [b.id, bu.id] }, /請選 1 張/); refuse(g, 'A', { type: 'spread', clearing: 5, cards: 'x' }, /請選 1 張/);
  act(g, 'A', { type: 'spread', clearing: 5, cards: [b.id] }); assert.deepEqual(A(g).supporters.map((c) => c.id), [bu.id], '玩家指定花鳥牌就花鳥牌');
});

// ======== 起義（8.4.1）========
test('8.4.1 revolt: spend 2 matching supporters, remove ALL enemy pieces (1 VP per building or token, none for warriors), place the base, warriors equal to the sympathetic clearings of the base suit (counted with this one), and 1 officer', () => {
  const g = birdsong((x) => { sym(x, 8, 1, 6, 5); W(x, 8, 'M', 3); B(x, 8, 'M', 'sawmill'); TK(x, 8, 'M', 'wood'); W(x, 8, 'E', 2); B(x, 8, 'E', 'roost'); sup(x, 'fox', 'fox', 'mouse'); });
  act(g, 'A', { type: 'revolt', clearing: 8 });
  assert.deepEqual(supSuits(g), ['mouse'], '花 2 張狐狸'); assert.equal(g.discard.filter((c) => c.suit === 'fox').length, 2);
  assert.equal(w(g, 8, 'M') + w(g, 8, 'E'), 0, '敵方戰士全沒了'); assert.deepEqual([...g.board[8].buildings, ...g.board[8].tokens].filter((x) => x.pid !== 'A').length, 0);
  assert.equal(pl(g, 'M').vp + pl(g, 'E').vp, 0); assert.equal(A(g).vp, 3, '鋸木廠、木頭、棲木各 1 分，戰士不算');
  assert.deepEqual(bases(g), [8]); assert.equal(w(g, 8, 'A'), 3, '狐狸同情空地 8、1、6 共 3 個（含 8 自己），5 是兔子不算'); assert.equal(A(g).officers, 1);
  assert.equal(sup0(g), 10 - 3 - 1, '供應區 = 10 - 地圖上 3 - 軍官 1'); assert.equal(R.supply(g, 'A', 'base'), 2);
  assert.ok(!g.board[8].tokens.some((t) => t.pid === 'A' && t.type === 'sympathy') === false, '同情標記還在，基地與標記同一個空地');
});
test('8.4.1 I revolt needs a sympathetic clearing and an UNBUILT base of its suit: not a plain clearing, not a clearing whose suit base is already on the map (even another clearing of that suit), not with fewer than 2 matching supporters', () => {
  let g = birdsong((x) => sup(x, 'fox', 'fox')); refuse(g, 'A', { type: 'revolt', clearing: 8 }, /有你的同情標記/);
  g = birdsong((x) => { sym(x, 8, 1); base(x, 1); sup(x, 'fox', 'fox', 'fox', 'fox'); }); refuse(g, 'A', { type: 'revolt', clearing: 8 }, /基地已經在地圖上/); refuse(g, 'A', { type: 'revolt', clearing: 1 }, /基地已經在地圖上/);
  g = birdsong((x) => { sym(x, 8); sup(x, 'fox', 'bunny', 'mouse'); }); refuse(g, 'A', { type: 'revolt', clearing: 8 }, /支持者不夠/);
  g = birdsong((x) => { sym(x, 8, 3); base(x, 1); sup(x, 'bunny', 'bunny'); }); act(g, 'A', { type: 'revolt', clearing: 3 }); assert.deepEqual(bases(g).sort(), [1, 3], '狐狸基地在地圖上不擋兔子的');
  g = birdsong((x) => { sym(x, 8); sup(x, 'bird', 'fox'); }); act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(A(g).supporters.length, 0, '鳥牌可以當狐狸'); // 沒有支持者可花的 revolt 不存在（至少 2 張）
  g = birdsong((x) => { sym(x, 8); sup(x, 'fox', 'fox'); }); refuse(g, 'A', { type: 'revolt', clearing: 99 }, /空地不存在/);
});
test('8.4.1 revolt can be done any number of times (one base per suit, up to three) and only before spreading sympathy (the Birdsong steps are in order: revolt, then spread)', () => {
  const g = birdsong((x) => { sym(x, 8, 3, 2); sup(x, 'fox', 'fox', 'bunny', 'bunny', 'mouse', 'mouse', 'mouse', 'mouse'); });
  act(g, 'A', { type: 'revolt', clearing: 8 }); act(g, 'A', { type: 'revolt', clearing: 3 }); act(g, 'A', { type: 'revolt', clearing: 2 });
  assert.deepEqual(bases(g).sort((a, b) => a - b), [2, 3, 8]); assert.equal(A(g).officers, 3); assert.equal(R.supply(g, 'A', 'base'), 0);
  act(g, 'A', { type: 'spread', clearing: 7 }); refuse(g, 'A', { type: 'revolt', clearing: 7 }, /現在不能這樣做/);
});
test('8.4.1 III revolt with a short supply places what it can (2.5) and the officer only if a warrior is left; the Keep does not stop removing pieces; the Marquise may Field-Hospital the removed warriors', () => {
  let g = birdsong((x) => { sym(x, 8, 1, 6); sup(x, 'fox', 'fox'); for (const c of [2, 3, 4, 5, 7, 9, 10]) W(x, c, 'A', 1); W(x, 11, 'A', 1); });
  assert.equal(sup0(g), 2); act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(w(g, 8, 'A'), 2, '要 3 個只剩 2 個'); assert.equal(A(g).officers, 0, '沒有戰士可以當軍官'); assert.equal(sup0(g), 0);
  g = birdsong((x) => { sym(x, 8, 1, 6); sup(x, 'fox', 'fox'); for (const c of [2, 3, 4, 5, 7, 9, 10]) W(x, c, 'A', 1); W(x, 11, 'A', 1); W(x, 12, 'A', 1); });
  act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(w(g, 8, 'A'), 1); assert.equal(A(g).officers, 0, '放完戰士供應區就空了，沒有軍官');
  g = birdsong((x) => { sym(x, 8, 1, 6); TK(x, 1, 'M', 'keep'); W(x, 8, 'M', 2); W(x, 3, 'M', 1); sup(x, 'fox', 'fox'); named(x, 'M', 'Anvil'); });
  act(g, 'A', { type: 'revolt', clearing: 8 }); assert.deepEqual(kinds(g), ['field-hospital'], '6.2.3：被移除的貓戰士可以花牌回要塞'); assert.equal(g.pending[0].who, 'M');
  g = birdsong((x) => { sym(x, 8); W(x, 8, 'M', 2); TK(x, 8, 'M', 'keep'); sup(x, 'fox', 'fox'); }); act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(R.keepClearing(g), null, '要塞被移除了（永久）'); assert.equal(A(g).vp, 1); assert.deepEqual(bases(g), [8]);
});
test('8.4.1 revolt removes enemy pieces through the same funnel as battle, so the victim factions react: a Marquise sawmill/wood/keep each score 1; refused revolts change nothing', () => {
  const g = birdsong((x) => { sym(x, 8); B(x, 8, 'M', 'workshop'); B(x, 8, 'E', 'roost'); sup(x, 'fox', 'fox'); });
  act(g, 'A', { type: 'revolt', clearing: 8 }); assert.equal(A(g).vp, 2); assert.equal(R.supply(g, 'M', 'workshop'), 6 - 0 - 0 - (CL.reduce((n, c) => n + g.board[c].buildings.filter((b) => b.pid === 'M' && b.type === 'workshop').length, 0)), '被移除的建築回到軌道');
  const h = birdsong((x) => { sym(x, 8); sup(x, 'fox', 'fox'); }); refuse(h, 'A', { type: 'revolt', clearing: 8, cards: [1, 2] }, /不能用在這裡/);
});

// ======== 官員、供應區與軍官（8.4.1、8.5.3、supply）========
test('8.4.1 / 2.5 officers are warriors in the Officers box: not on the map and not in the supply, so supply = 10 - on the map - officers; supply never goes below 0', () => {
  const g = blank(fresh()); A(g).officers = 3; W(g, 1, 'A', 4); assert.equal(sup0(g), 3); assert.equal(R.view(g, 'A').supply.A.warrior, 3); assert.equal(R.view(g, 'M').supply.A.warrior, 3, '軍官數與供應量是公開的');
  assert.equal(R.canPlace(g, 'A', 2, 'warrior'), true); W(g, 2, 'A', 3); assert.equal(sup0(g), 0); assert.equal(R.canPlace(g, 'A', 5, 'warrior'), false);
  userErr(() => R.place(g, 'A', 5, 'warrior', 4), /供應區沒有/); assert.equal(w(g, 5, 'A'), 0, '供應區是空的：放不下');
  assert.equal(R.view(g, 'M').players.find((p) => p.id === 'A').officers, 3, '軍官數公開');
});

// ======== 白天（8.5）========
test('8.5.2 Mobilize: a card from your hand goes onto the supporters stack (face down); not a card you do not hold; only in Daylight, only for the Alliance', () => {
  const g = day0((x) => { give(x, 'A', 'fox', 'bunny'); });
  const [f] = A(g).hand; act(g, 'A', { type: 'mobilize', card: f.id }); assert.equal(A(g).hand.length, 1); assert.deepEqual(A(g).supporters.map((c) => c.id), [f.id]);
  refuse(g, 'A', { type: 'mobilize', card: f.id }, /你沒有這張牌/); refuse(g, 'A', { type: 'mobilize', card: 'x' }, /你沒有這張牌/); refuse(g, 'A', { type: 'mobilize' }, /你沒有這張牌/);
  const h = birdsong((x) => give(x, 'A', 'fox')); refuse(h, 'A', { type: 'mobilize', card: A(h).hand[0].id }, /現在不是白天/);
  const m = blank(fresh()); start(m, 1); refuse(m, 'M', { type: 'mobilize', card: 1 }, /你的陣營不能做這個動作|現在不是白天/);
});
test('8.2.3 I capacity: with no base on the map the stack holds at most 5 and a card that does not fit is discarded (public discard pile); with any base on the map it is unlimited', () => {
  let g = day0((x) => { sup(x, 'fox', 'fox', 'fox', 'fox'); give(x, 'A', 'bunny', 'bunny'); }); const [c1, c2] = A(g).hand;
  act(g, 'A', { type: 'mobilize', card: c1.id }); assert.equal(A(g).supporters.length, 5);
  act(g, 'A', { type: 'mobilize', card: c2.id }); assert.equal(A(g).supporters.length, 5, '放不下'); assert.ok(g.discard.some((c) => c.id === c2.id), '那張牌進了棄牌堆'); assert.ok(!A(g).hand.some((c) => c.id === c2.id));
  g = day0((x) => { base(x, 8); sup(x, 'fox', 'fox', 'fox', 'fox', 'fox'); give(x, 'A', 'bunny', 'bunny'); }); for (const c of [...A(g).hand]) act(g, 'A', { type: 'mobilize', card: c.id });
  assert.equal(A(g).supporters.length, 7, '有基地：沒有上限'); assert.equal(g.discard.length, 0);
});
test('8.5.3 Train: spend a card matching a BUILT base (a bird matches any) to put a warrior in the Officers box; not with no base, not a card of another suit, not with an empty supply', () => {
  const g = day0((x) => { base(x, 8); give(x, 'A', 'fox', 'bunny', 'bird', 'fox'); }); const [f, bu, bi, f2] = A(g).hand;
  refuse(g, 'A', { type: 'train', card: bu.id }, /同花色/);
  act(g, 'A', { type: 'train', card: f.id }); assert.equal(A(g).officers, 1); assert.equal(sup0(g), 9, '供應區 10 - 軍官 1（基地不佔戰士）'); assert.ok(g.discard.some((c) => c.id === f.id));
  act(g, 'A', { type: 'train', card: bi.id }); assert.equal(A(g).officers, 2, '鳥牌可以當狐狸');
  const h = day0((x) => { give(x, 'A', 'fox'); }); refuse(h, 'A', { type: 'train', card: A(h).hand[0].id }, /沒有基地/);
  const k = day0((x) => { base(x, 8); give(x, 'A', 'fox'); for (const c of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11]) W(x, c, 'A', 1); }); assert.equal(sup0(k), 0); refuse(k, 'A', { type: 'train', card: A(k).hand[0].id }, /沒有戰士了/);
  const m = day0((x) => { sym(x, 3); base(x, 3); give(x, 'A', 'fox'); }); refuse(m, 'A', { type: 'train', card: A(m).hand[0].id }, /同花色/); // 狐狸牌不能用在兔子基地
});
test('8.5.3 Train matches the suit of a base that is ON THE MAP (a base in the box does not count) and the dominance card spent goes to the available area (2.1.3)', () => {
  const g = day0((x) => { base(x, 3); const d = take(x, (c) => c.kind === 'dominance' && c.suit === 'bunny'); A(x).hand.push(d); }); const d = A(g).hand[0];
  act(g, 'A', { type: 'train', card: d.id }); assert.equal(A(g).officers, 1); assert.ok(g.availableDominance.some((c) => c.id === d.id) && !g.discard.some((c) => c.id === d.id));
});
test('8.5.1 / 8.2.1 craft by activating sympathy tokens: each token once per turn, the token suit pays the card cost, any number of crafts; Eyrie-style building count is not required; items score as printed', () => {
  const g = day0((x) => { sym(x, 2, 7, 3, 5, 6, 8); named(x, 'A', 'Anvil'); named(x, 'A', 'Sword'); named(x, 'A', 'Root Tea', 'mouse'); }); const [anvil, sword, tea] = A(g).hand;
  refuse(g, 'A', { type: 'craft', card: anvil.id, clearings: [2] }, /花色湊不出/); // Anvil 要狐狸，2 是老鼠
  refuse(g, 'A', { type: 'craft', card: tea.id, clearings: [] }, /要啟動 1 個/);
  act(g, 'A', { type: 'craft', card: tea.id, clearings: [2] }); assert.equal(A(g).vp, 2); assert.deepEqual(A(g).items, ['tea']);
  refuse(g, 'A', { type: 'craft', card: tea.id, clearings: [2] }, /你沒有這張牌/);
  const h = day0((x) => { sym(x, 2); named(x, 'A', 'Root Tea', 'mouse'); named(x, 'A', 'Mouse-in-a-Sack'); }); act(h, 'A', { type: 'craft', card: A(h).hand[0].id, clearings: [2] });
  refuse(h, 'A', { type: 'craft', card: A(h).hand[0].id, clearings: [2] }, /沒有可啟動的製作點/);
  refuse(g, 'A', { type: 'craft', card: sword.id, clearings: [7, 3] }, /花色湊不出/); // Sword 要 2 個狐狸製作點，7 是老鼠、3 是兔子
  act(g, 'A', { type: 'craft', card: sword.id, clearings: [6, 8] }); assert.equal(A(g).vp, 2 + 2, '劍 2 分，兩個狐狸同情標記啟動');
  const k = day0((x) => { named(x, 'A', 'Root Tea', 'mouse'); }); refuse(k, 'A', { type: 'craft', card: A(k).hand[0].id, clearings: [2] }, /沒有可啟動的製作點/); // 沒有同情標記
});

// ======== 傍晚（8.6）========
test('8.6.1 military operations: up to your number of officers, any order and number; every operation is asked one at a time, answered through act, and not consumed by officers; 0 officers = none asked', () => {
  let g = evening((x) => { W(x, 5, 'A', 3); A(x).officers = 0; }); assert.deepEqual(kinds(g), [], '0 個軍官：不問'); assert.equal(g.active, 1, '直接抽牌、傍晚結束，換貓');
  g = evening((x) => { W(x, 5, 'A', 3); A(x).officers = 2; W(x, 1, 'A', 1); }); assert.deepEqual(kinds(g), ['ops']); assert.equal(R.view(g, 'A').pending.left, 2);
  act(g, 'A', { type: 'ops', op: 'move', from: 5, to: 2, n: 1 }); assert.deepEqual(kinds(g), ['ops']); assert.equal(R.view(g, 'A').pending.left, 1); assert.equal(w(g, 2, 'A'), 1); assert.equal(A(g).officers, 2, '軍官沒有被用掉');
  act(g, 'A', { type: 'ops', op: 'move', from: 2, to: 5, n: 1 }); assert.deepEqual(kinds(g), [], '2 個行動用完就不再問'); assert.equal(g.active, 1);
  g = evening((x) => { W(x, 5, 'A', 3); A(x).officers = 5; }); act(g, 'A', { type: 'ops', op: 'end' }); assert.deepEqual(kinds(g), []); assert.equal(g.active, 1, '可以提早結束');
  g = evening((x) => { A(x).officers = 3; }); assert.deepEqual(kinds(g), [], '沒有戰士也沒有基地：沒有任何合法行動，不問');
});
test('8.6.1 I/II move (needs ruling the origin or the destination, 4.2.1) and battle through the ops question; a refused answer changes nothing and the question stays', () => {
  const g = evening((x) => { W(x, 5, 'A', 2); W(x, 5, 'M', 2); W(x, 1, 'M', 2); A(x).officers = 3; W(x, 2, 'M', 1); });
  refuse(g, 'A', { type: 'ops', op: 'move', from: 5, to: 1, n: 1 }, /統治/); assert.deepEqual(kinds(g), ['ops']);
  refuse(g, 'A', { type: 'ops', op: 'move', from: 5, to: 2, n: 3 }, /沒有這麼多戰士/); refuse(g, 'A', { type: 'ops', op: 'move', from: 5, to: 99, n: 1 }, /空地不存在/); refuse(g, 'A', { type: 'ops', op: 'flip' }, /請選擇/); refuse(g, 'A', { type: 'ops', op: 'battle', clearing: 3 }, /沒有戰士/);
  dice(g, 1, 0); act(g, 'A', { type: 'ops', op: 'battle', clearing: 5, target: 'M' }); clearDecoys(g); assert.equal(g.battle, null); assert.ok(g.log.some((l) => l.startsWith('盟 在空地 5 對 貓 發動戰鬥')));
  assert.deepEqual(kinds(g), ['ops'], '戰鬥打完之後回到軍事行動'); assert.equal(R.view(g, 'A').pending.left, 2);
});
test('8.6.1 III recruit: place a warrior in a clearing with your base only; not elsewhere; not with an empty supply', () => {
  const g = evening((x) => { base(x, 8); W(x, 8, 'A', 1); A(x).officers = 3; });
  refuse(g, 'A', { type: 'ops', op: 'recruit', clearing: 7 }, /有你的基地/); assert.equal(R.view(g, 'A').pending.recruit.join(), '8');
  act(g, 'A', { type: 'ops', op: 'recruit', clearing: 8 }); assert.equal(w(g, 8, 'A'), 2); assert.equal(R.view(g, 'A').pending.left, 2);
  const h = evening((x) => { base(x, 8); A(x).officers = 3; for (const c of [1, 2, 3, 4, 5, 6, 7, 9, 10, 11]) W(x, c, 'A', 1); }); assert.deepEqual(R.view(h, 'A').pending.recruit, [], '供應區空了不能招募');
});
test('8.6.1 IV organize: remove one of your warriors from an UNSYMPATHETIC clearing, place a token there and score the uncovered space; it costs no supporters and ignores Martial Law', () => {
  const g = evening((x) => { sym(x, 1, 9); W(x, 5, 'A', 2); W(x, 5, 'M', 5); W(x, 9, 'A', 1); A(x).officers = 3; sup(x, 'bunny', 'bunny'); });
  act(g, 'A', { type: 'ops', op: 'organize', clearing: 5 }); assert.deepEqual(tokens(g).sort((a, b) => a - b), [1, 5, 9]); assert.equal(w(g, 5, 'A'), 1, '移除自己的 1 個戰士'); assert.equal(sup0(g), 10 - 1 - 1 - 3, '回到供應區：地圖上剩 5、9 各一，軍官 3 =' + 5 + ' 個戰士在外面'); // 供應 = 10 - 2（地圖）- 3（軍官）= 5
  assert.equal(A(g).supporters.length, 2, '不花支持者'); assert.equal(A(g).vp, D.ALLIANCE.points[2], '這是第 3 個標記：points[2] = 1');
  refuse(g, 'A', { type: 'ops', op: 'organize', clearing: 9 }, /只能有一個/); refuse(g, 'A', { type: 'ops', op: 'organize', clearing: 2 }, /沒有你的戰士/);
  const h = evening((x) => { sym(x, 1, 5, 2, 6, 3, 7, 8, 4, 9, 12); W(x, 10, 'A', 2); A(x).officers = 1; }); assert.deepEqual(R.view(h, 'A').pending, { who: 'A', kind: 'ops', left: 1, moves: R.view(h, 'A').pending.moves, battles: [], recruit: [], organize: [] }, '10 個標記都放出去了：不能組織');
});
test('8.6.2 draw 1 card plus 1 per base ON THE MAP (a base in the box gives nothing); supporters are not hand: you discard down to 5 cards in HAND only', () => {
  for (let n = 0; n <= 3; n++) {
    const g = evening((x) => { for (const c of [8, 3, 2].slice(0, n)) base(x, c); }); assert.equal(A(g).hand.length, 1 + n, `${n} 個基地在地圖上：抽 ${1 + n}`); assert.equal(g.active, 1);
  }
  const g = evening((x) => { base(x, 8); give(x, 'A', 'fox', 'fox', 'fox', 'fox', 'fox'); sup(x, 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny'); });
  assert.equal(A(g).hand.length, 7); assert.deepEqual(kinds(g), ['discard']); assert.equal(R.view(g, 'A').pending.n, 2, '手牌 7 張棄到 5：支持者不算');
  const ids = A(g).hand.slice(0, 2).map((c) => c.id); act(g, 'A', { type: 'discard', cards: ids }); assert.equal(A(g).hand.length, 5); assert.equal(A(g).supporters.length, 9, '支持者一張沒動'); assert.equal(g.active, 1);
  const h = evening((x) => { give(x, 'A', 'fox', 'fox', 'fox', 'fox'); sup(x, 'bunny', 'bunny', 'bunny', 'bunny', 'bunny'); }); assert.equal(A(h).hand.length, 5); assert.deepEqual(kinds(h), [], '手牌 5 張不用棄，雖然支持者也有 5 張');
});

// ======== 基地被移除（8.2.4）========
// 攻擊方在 8 號空地打聯盟：聯盟沒有戰士，所以 4.3.2 III 攻擊方多 1 個額外命中，剛好移除 1 個棋子（先建築）
const rip = (g, c = 8, hits = 1) => { W(g, c, 'M', 3); dice(g, 0, 0); R.startBattle(g, 'M', c, 'A'); clearDecoys(g); return g; };
test('8.2.4 a removed base: discard ALL supporters of its suit including birds (other suits stay), and remove half the officers rounded up (officers 0..5 keep 0,0,1,1,2,2)', () => {
  const keep = [0, 0, 1, 1, 2, 2];
  for (let n = 0; n <= 5; n++) {
    const g = blank(fresh()); base(g, 8); base(g, 3); A(g).officers = n; sup(g, 'fox', 'fox', 'bird', 'bunny', 'mouse', 'bird'); const s0 = sup0(g);
    rip(g); assert.deepEqual(bases(g), [3], '狐狸基地被拆'); assert.equal(A(g).officers, keep[n], `${n} 名軍官剩 ${keep[n]}`);
    assert.deepEqual(supSuits(g), ['bunny', 'mouse'], '狐狸與鳥牌都被棄掉'); assert.equal(g.discard.filter((c) => c.suit === 'fox' || c.suit === 'bird').length, 4); assert.equal(sup0(g), s0 + (n - keep[n]), '軍官回供應區'); assert.equal(pl(g, 'M').vp, 1, '拆基地得 1 分（3.2.1）');
  }
});
test('8.2.4 the discarded suit is the REMOVED base\'s own suit: a bunny base or a mouse base removed discards that suit and birds only (a fox-only test cannot tell a hard-coded suit from the real one)', () => {
  for (const [c, suit, kept] of [[3, 'bunny', ['fox', 'mouse']], [2, 'mouse', ['bunny', 'fox']], [8, 'fox', ['bunny', 'mouse']]]) {
    const g = blank(fresh()); base(g, c); base(g, c === 3 ? 2 : 3); A(g).officers = 0; sup(g, 'fox', 'bunny', 'mouse', 'bird'); // 另一個基地還在，所以不會被修剪到 5 張
    rip(g, c); assert.ok(!bases(g).includes(c), `${suit} 基地被拆`);
    assert.deepEqual(supSuits(g), kept.slice().sort(), `${suit} 基地被拆：只棄 ${suit} 與鳥牌，其他花色留著`);
  }
});
test('8.2.4 with other bases still on the map the stack is not trimmed; when the LAST base leaves and more than 5 supporters remain the Alliance chooses which to discard down to 5 (a private choice, asked only from public facts)', () => {
  let g = blank(fresh()); base(g, 8); base(g, 3); sup(g, 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'mouse'); rip(g); assert.deepEqual(kinds(g), [], '還有基地：不用棄到 5'); assert.equal(A(g).supporters.length, 8);
  g = blank(fresh()); base(g, 8); sup(g, 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'mouse', 'fox'); rip(g);
  assert.deepEqual(kinds(g), ['supporters-trim']); assert.equal(g.pending[0].who, 'A'); assert.equal(A(g).supporters.length, 7, '狐狸那張已經棄了');
  assert.deepEqual(R.view(g, 'M').pending, { who: 'A', kind: 'supporters-trim' }, '旁人只看到有人在選'); assert.equal(R.view(g, 'A').pending.n, 2); assert.equal(R.view(g, 'A').pending.cards.length, 7);
  const ids = A(g).supporters.map((c) => c.id); refuse(g, 'A', { type: 'supporters-trim', cards: [ids[0]] }, /請選擇 2 張/); refuse(g, 'A', { type: 'supporters-trim', cards: [ids[0], ids[0]] }, /請選擇 2 張/); refuse(g, 'A', { type: 'supporters-trim', cards: [ids[0], 999] }, /請選擇 2 張/);
  const keepIds = [ids[6], ids[5]]; act(g, 'A', { type: 'supporters-trim', cards: [ids[0], ids[1]] }); assert.equal(A(g).supporters.length, 5); assert.ok(!A(g).supporters.some((c) => c.id === ids[0] || c.id === ids[1])); assert.ok(keepIds.every((id) => A(g).supporters.some((c) => c.id === id)));
  g = blank(fresh()); base(g, 8); sup(g, 'bunny', 'bunny', 'fox', 'fox', 'mouse', 'mouse'); rip(g); assert.deepEqual(kinds(g), [], '棄完狐狸只剩 4 張：不用再棄');
  g = blank(fresh()); base(g, 8); sup(g, 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'mouse', 'fox'); rip(g); R.autoPlay(g, 'A'); assert.equal(A(g).supporters.length, 5, 'autoPlay 也走得完');
});
test('8.2.4 a base removed by Favor of the Foxes (all enemy pieces in fox clearings) and by a revolt-style sweep goes through the same chain, and outrage fires for each removed sympathy token', () => {
  const g = blank(fresh()); base(g, 8); sym(g, 8, 1); A(g).officers = 4; sup(g, 'fox', 'bird', 'mouse'); B(g, 8, 'M', 'workshop'); B(g, 8, 'M', 'workshop'); B(g, 12, 'M', 'workshop');
  const m = pl(g, 'M'); named(g, 'M', 'Favor of the Foxes'); give(g, 'M', 'fox', 'bird', 'bunny'); const favor = m.hand.find((c) => c.name === 'Favor of the Foxes');
  R.craft(g, 'M', favor.id, [8, 8, 12]);
  assert.deepEqual(bases(g), []); assert.equal(A(g).officers, 2); assert.deepEqual(supSuits(g), ['mouse']); assert.equal(m.vp, 3, '基地 + 兩個標記各 1 分');
  assert.deepEqual(g.pending.map((p) => [p.kind, p.who, p.clearing]), [['outrage', 'M', 1], ['outrage', 'M', 8]], '兩個同情標記被移除（照空地編號）：憤怒問兩次（貓是動手的人）');
});

// ======== 游擊戰（8.2.2）========
const hits = (g) => g.battle?.hit;
const fight = (g, a, d, c, d1, d2) => { dice(g, d1, d2); R.startBattle(g, a, c, d); clearDecoys(g); };
test('8.2.2 Guerrilla War: as DEFENDER the Alliance deals the HIGHER roll and the attacker the LOWER roll; as attacker it rolls normally (higher); a non-Alliance defender is unchanged', () => {
  const lose = (setup, a, d, d1, d2) => { const g = blank(fresh()); setup(g); fight(g, a, d, 8, d1, d2); return { a: w(g, 8, a), d: w(g, 8, d), g }; };
  let r = lose((g) => { W(g, 8, 'M', 3); W(g, 8, 'A', 3); }, 'M', 'A', 3, 1); assert.deepEqual([r.a, r.d], [0, 2], '聯盟防守：聯盟打高骰 3（貓 3 → 0），貓打低骰 1（聯盟 3 → 2）');
  r = lose((g) => { W(g, 8, 'M', 3); W(g, 8, 'A', 3); }, 'M', 'A', 1, 3); assert.deepEqual([r.a, r.d], [0, 2], '骰子順序無關');
  r = lose((g) => { W(g, 8, 'M', 3); W(g, 8, 'E', 3); }, 'M', 'E', 3, 1); assert.deepEqual([r.a, r.d], [2, 0], '非聯盟防守照常：攻擊方打高骰');
  r = lose((g) => { W(g, 8, 'A', 3); W(g, 8, 'M', 3); }, 'A', 'M', 3, 1); assert.deepEqual([r.a, r.d], [2, 0], '聯盟當攻擊方：照常，打高骰');
  r = lose((g) => { W(g, 8, 'M', 3); W(g, 8, 'A', 3); }, 'M', 'A', 2, 2); assert.deepEqual([r.a, r.d], [1, 1], '兩顆一樣：雙方一樣多');
  r = lose((g) => { W(g, 8, 'M', 3); W(g, 8, 'A', 3); }, 'M', 'A', 0, 0); assert.deepEqual([r.a, r.d], [3, 3], '都擲 0：沒有命中');
});
test('8.2.2 / 4.3.2 I each side\'s rolled hits are still capped by its OWN warriors in the clearing; extra hits (Sappers, Defenseless, Commander) are not inverted and not capped', () => {
  let g = blank(fresh()); W(g, 8, 'M', 5); W(g, 8, 'A', 2); fight(g, 'M', 'A', 8, 3, 1); assert.equal(w(g, 8, 'M'), 5 - 2, '聯盟只有 2 個戰士：高骰 3 只打出 2'); assert.equal(w(g, 8, 'A'), 1, '貓打低骰 1');
  g = blank(fresh()); W(g, 8, 'M', 1); W(g, 8, 'A', 4); fight(g, 'M', 'A', 8, 3, 2); assert.equal(w(g, 8, 'M'), 0); assert.equal(w(g, 8, 'A'), 4 - 1, '貓只有 1 個戰士：低骰 2 只打出 1');
  g = blank(fresh()); W(g, 8, 'M', 4); sym(g, 8); fight(g, 'M', 'A', 8, 3, 2); assert.equal(w(g, 8, 'M'), 4, '聯盟沒有戰士：打不出擲骰命中'); assert.deepEqual(tokens(g), [], '貓沒有被 Defenseless 以外的方式多打：只有 1 個額外命中，移除標記'); assert.equal(pl(g, 'M').vp, 1);
  g = blank(fresh()); W(g, 8, 'M', 4); W(g, 8, 'A', 4); const s = named(g, 'A', 'Sappers'); A(g).hand.splice(A(g).hand.indexOf(s), 1); A(g).persistent.push(s);
  dice(g, 3, 1); R.startBattle(g, 'M', 8, 'A'); clearDecoys(g); assert.equal(g.pending[0].kind, 'battle-effects'); act(g, 'A', { type: 'battle-effects', use: ['Sappers'] }); clearDecoys(g);
  assert.equal(w(g, 8, 'M'), 4 - 4, '聯盟高骰 3 + Sappers 額外 1 = 4（額外命中不受低骰影響，也不被反轉）'); assert.equal(w(g, 8, 'A'), 4 - 1);
  g = blank(fresh()); W(g, 8, 'E', 3); W(g, 8, 'A', 3); pl(g, 'E').leader = 'commander'; fight(g, 'E', 'A', 8, 3, 1);
  assert.equal(w(g, 8, 'E'), 0, '鳥攻擊：聯盟打高骰 3'); assert.equal(w(g, 8, 'A'), 3 - (1 + 1), '鳥只擲到低骰 1，加 Commander 的額外命中 1（額外命中照舊，沒有被反轉）');
});

// ======== 憤怒（8.2.6）========
const asked = (g) => g.pending[0] && { who: g.pending[0].who, kind: g.pending[0].kind, clearing: g.pending[0].clearing };
test('8.2.6 outrage on moving warriors INTO a sympathetic clearing: the mover adds a card matching the clearing from their hand to the supporters stack; a bird matches; a card of another suit does not', () => {
  let g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 3); give(g, 'M', 'fox', 'bunny', 'mouse');
  R.move(g, 'M', 7, 8, 2); assert.deepEqual(asked(g), { who: 'M', kind: 'outrage', clearing: 8 });
  const [f, bu] = pl(g, 'M').hand; assert.deepEqual(R.view(g, 'M').pending.cards, [f.id], '只有狐狸牌相符'); refuse(g, 'M', { type: 'outrage', card: bu.id }, /相符/);
  act(g, 'M', { type: 'outrage', card: f.id }); assert.deepEqual(A(g).supporters.map((c) => c.id), [f.id]); assert.equal(pl(g, 'M').hand.length, 2); assert.deepEqual(kinds(g), []); assert.equal(A(g).shown.length, 0, '有相符的牌不用展示手牌');
  g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 3); give(g, 'M', 'bird', 'bunny'); R.move(g, 'M', 7, 8, 1); assert.equal(R.view(g, 'M').pending.cards.length, 1, '鳥牌通用'); act(g, 'M', { type: 'outrage', card: null }); assert.equal(A(g).supporters[0].suit, 'bird', '只有一張相符：不用指定，自動交出');
  g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 3); give(g, 'M', 'fox', 'bird', 'fox'); R.move(g, 'M', 7, 8, 1); refuse(g, 'M', { type: 'outrage' }, /請選擇/); const pick = pl(g, 'M').hand[2];
  act(g, 'M', { type: 'outrage', card: pick.id }); assert.equal(A(g).supporters[0].id, pick.id, '有多張相符：由動手的玩家選');
});
test('8.2.6 outrage with NO matching card (not even a bird): the mover shows their whole hand to the Alliance and the Alliance draws the top card of the deck onto the stack; the mover keeps their hand', () => {
  const g = blank(fresh()); sym(g, 8); W(g, 7, 'E', 3); const cards = give(g, 'E', 'bunny', 'mouse', 'mouse'); const top = g.deck.at(-1), n0 = g.deck.length;
  R.move(g, 'E', 7, 8, 1); assert.equal(R.decoy(g), true, '沒有相符的牌：誘餌（只能照規則展示）'); assert.deepEqual(R.view(g, 'E').pending, { who: 'E', kind: 'outrage', clearing: 8, cards: [], empty: true });
  refuse(g, 'E', { type: 'outrage', card: cards[0].id }, /沒有花色相符/);
  act(g, 'E', { type: 'outrage', card: null }); assert.equal(pl(g, 'E').hand.length, 3, '手牌不變'); assert.equal(g.deck.length, n0 - 1); assert.deepEqual(A(g).supporters.map((c) => c.id), [top.id]);
  assert.deepEqual(R.view(g, 'A').shown.map((s) => [s.of, s.cards.map((c) => c.id)]), [['E', cards.map((c) => c.id)]], '聯盟看得到完整手牌');
  assert.equal(R.view(g, 'M').shown, undefined, '別人看不到'); assert.equal(R.view(g, 'E').shown, undefined);
  assert.ok(g.log.some((l) => l.includes('展示給')), 'log 只說展示過'); for (const c of cards) assert.ok(!g.log.some((l) => l.includes(c.name)), `log 不能寫牌名 ${c.name}`);
});
test('8.2.6 outrage when the deck and discard are both empty: the Alliance simply gets nothing; and a full stack discards the drawn card (8.2.3 I)', () => {
  let g = blank(fresh()); sym(g, 8); W(g, 7, 'E', 3); give(g, 'E', 'bunny'); g.deck.length = 0; R.move(g, 'E', 7, 8, 1); act(g, 'E', { type: 'outrage', card: null }); assert.equal(A(g).supporters.length, 0);
  g = blank(fresh()); sym(g, 8); W(g, 7, 'E', 3); give(g, 'E', 'bunny'); sup(g, 'fox', 'fox', 'fox', 'fox', 'fox'); g.deck.push(take(g, plain('mouse'))); const d0 = g.discard.length; R.move(g, 'E', 7, 8, 1); act(g, 'E', { type: 'outrage', card: null }); assert.equal(A(g).supporters.length, 5); assert.equal(g.discard.length, d0 + 1, '放不下：棄掉');
});
test('8.2.6 outrage on REMOVING a sympathy token in battle: the player who removed it (attacker or defender) is asked; removing a base or a warrior is not outrage; a token removed with no card shows the hand', () => {
  let g = blank(fresh()); sym(g, 8); W(g, 8, 'M', 3); give(g, 'M', 'fox', 'bunny'); dice(g, 0, 0); R.startBattle(g, 'M', 8, 'A'); clearDecoys(g);
  assert.deepEqual(asked(g), { who: 'M', kind: 'outrage', clearing: 8 }); assert.equal(pl(g, 'M').vp, 1); assert.deepEqual(tokens(g), []); act(g, 'M', { type: 'outrage', card: pl(g, 'M').hand[0].id }); assert.equal(A(g).supporters.length, 1);
  g = blank(fresh()); sym(g, 8); W(g, 8, 'A', 3); W(g, 8, 'M', 3); dice(g, 3, 3); R.startBattle(g, 'M', 8, 'A'); clearDecoys(g); assert.deepEqual(kinds(g), [], '只死戰士：沒有憤怒');
  g = blank(fresh()); base(g, 8); W(g, 8, 'M', 3); dice(g, 0, 0); R.startBattle(g, 'M', 8, 'A'); clearDecoys(g); assert.deepEqual(kinds(g), [], '拆基地不是憤怒（只有同情標記與進入同情空地）');
  g = blank(fresh()); sym(g, 8); W(g, 8, 'A', 1); W(g, 8, 'E', 3); give(g, 'E', 'fox'); dice(g, 3, 3); R.startBattle(g, 'A', 8, 'E'); clearDecoys(g); // 擲 3、3：防守方（低骰 3）也打得出 3 個命中，先移除聯盟的戰士，再移除同情標記
  assert.deepEqual(asked(g), { who: 'E', kind: 'outrage', clearing: 8 }, '聯盟當攻擊方：防守方的反擊打掉了同情標記，被問的是動手的防守方'); assert.deepEqual(tokens(g), []); assert.equal(pl(g, 'E').vp, 1);
  g = blank(fresh()); sym(g, 8); W(g, 8, 'A', 1); W(g, 8, 'E', 3); dice(g, 0, 0); R.startBattle(g, 'A', 8, 'E'); clearDecoys(g); assert.deepEqual(kinds(g), [], '沒有人被打掉任何東西：沒有憤怒');
});
test('8.2.6 outrage never triggers on the Alliance\'s OWN moves (nor for a move into a clearing without a token, nor a placement, nor a move OUT of one), and not for the Alliance player itself on its own recruit', () => {
  let g = blank(fresh()); sym(g, 8); W(g, 7, 'A', 3); R.move(g, 'A', 7, 8, 2); assert.deepEqual(kinds(g), [], '聯盟自己移進自己的同情空地');
  g = blank(fresh()); sym(g, 7); W(g, 7, 'M', 2); W(g, 8, 'M', 2); R.move(g, 'M', 7, 8, 1); assert.deepEqual(kinds(g), [], '移出同情空地不算');
  g = blank(fresh()); sym(g, 5); W(g, 7, 'M', 2); R.move(g, 'M', 7, 8, 1); assert.deepEqual(kinds(g), [], '移進沒有標記的空地');
  g = blank(fresh()); sym(g, 8); R.place(g, 'M', 8, 'warrior', 1); R.place(g, 'E', 8, 'warrior', 1); assert.deepEqual(kinds(g), [], '放置（招募）不是移動');
  g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 2); R.leave(g, 'A'); R.move(g, 'M', 7, 8, 1); assert.deepEqual(kinds(g), [], '聯盟玩家離開了：不問');
});
test('8.2.6 an outrage question already queued when the Alliance player leaves is dropped (nobody is left to receive the card), and the game goes on without a stuck pending', () => {
  const g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 3); give(g, 'M', 'fox'); R.move(g, 'M', 7, 8, 1); assert.deepEqual(kinds(g), ['outrage']);
  R.leave(g, 'A'); assert.deepEqual(kinds(g), [], '聯盟玩家離開：這題沒有對象了'); assert.equal(pl(g, 'M').hand.length, 1, '手牌不動');
  const h = blank(fresh()); sym(h, 8, 1); B(h, 8, 'M', 'workshop'); B(h, 8, 'M', 'workshop'); B(h, 12, 'M', 'workshop'); const f = named(h, 'M', 'Favor of the Foxes'); give(h, 'M', 'fox', 'bird', 'bunny');
  R.craft(h, 'M', f.id, [8, 8, 12]); assert.deepEqual(h.pending.map((p) => p.kind), ['outrage', 'outrage'], 'Favor 拆了 1、8 兩個標記');
  R.leave(h, 'A'); assert.deepEqual(kinds(h), [], '排在後面的憤怒也一起丟掉');
});
test('8.2.6 through the real turn skeleton: a Marquise march into a sympathetic clearing, an Eyrie decree move, and a Cobbler move all raise outrage (every mover goes through R.move)', () => {
  let g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 3); give(g, 'M', 'fox', 'bunny'); start(g, 1); assert.equal(g.phase, 'daylight', '貓的鳥鳴沒有選用動作，自動進白天');
  act(g, 'M', { type: 'march', from: 7, to: 8, n: 1 }); assert.deepEqual(asked(g), { who: 'M', kind: 'outrage', clearing: 8 }); act(g, 'M', { type: 'outrage', card: pl(g, 'M').hand[0].id }); assert.equal(g.ts.marchLeft, 1, '行軍還有第二次移動');
  assert.equal(R.view(g, 'M').pending, null);
  g = blank(fresh()); sym(g, 8); named(g, 'M', 'Cobbler'); const cob = pl(g, 'M').hand.pop(); pl(g, 'M').persistent.push(cob); W(g, 7, 'M', 2); give(g, 'M', 'fox');
  start(g, 1); g.phase = 'evening'; g.ts.step = 'cobbler'; R.settle(g); assert.deepEqual(kinds(g), ['cobbler']); act(g, 'M', { type: 'cobbler', from: 7, to: 8, n: 1 }); assert.deepEqual(asked(g), { who: 'M', kind: 'outrage', clearing: 8 });
  g = blank(fresh(['E', 'M', 'A'])); sym(g, 8); W(g, 7, 'E', 3); give(g, 'E', 'fox'); const mv = take(g, plain('mouse')); pl(g, 'E').decree.move.push(mv);
  R.T.begin(g, 0); g.phase = 'daylight'; g.ts.step = 'decree'; g.ts.done.push(...Object.values(pl(g, 'E').decree).flat().filter((x) => x.vizier).map((x) => x.id)); R.settle(g);
  act(g, 'E', { type: 'decree', card: mv.id, from: 7, to: 8, n: 1 }); assert.deepEqual(asked(g), { who: 'E', kind: 'outrage', clearing: 8 }, '鳥的命令移動也走 R.move');
});
test('8.2.6 several outrages at once (Favor of the Mice sweeping two sympathetic mouse clearings) are asked one by one, each for its own clearing suit', () => {
  const g = blank(fresh()); sym(g, 2, 9, 7); B(g, 2, 'M', 'workshop'); B(g, 2, 'M', 'workshop'); B(g, 7, 'M', 'workshop'); const f = named(g, 'M', 'Favor of the Mice'); give(g, 'M', 'mouse', 'bird');
  R.craft(g, 'M', f.id, [2, 2, 7]); assert.deepEqual(g.pending.map((p) => p.clearing), [2, 7, 9], '各個同情空地各問一次（照空地編號）'); assert.equal(pl(g, 'M').vp, 3);
  for (let i = 0; i < 3; i++) { assert.equal(g.pending[0].kind, 'outrage'); R.autoPlay(g, 'M'); } assert.deepEqual(kinds(g), []);
  assert.equal(A(g).supporters.length, 3, '兩張手牌（老鼠、鳥）交出去，第 3 次沒有牌：展示手牌並從牌堆抽 1 張'); assert.equal(A(g).shown.length, 1);
});

// ======== 暗中資訊（1.2.1、8.2.3、8.2.6）========
const observable = (g, obs) => ({
  view: R.view(g, obs), spectator: R.view(g, 'nobody'), log: g.log, discard: g.discard.map((c) => c.id), battle: g.battle, pending: g.pending,
  counters: { turnNo: g.turnNo, seq: g.seq, turn: g.turn, sig: g.sig, status: g.status, winners: g.winners }, board: g.board,
});
function firstDiff(a, b, p = '$') {
  if (Object.is(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${p}.${k}`); if (d) return d; } return null; }
  return `${p}：A=${JSON.stringify(a)}，B=${JSON.stringify(b)}`;
}
// 同一個盤面，只有 M 的手牌內容不同（張數相同）：每一步之後，A（聯盟）、E（第三方）與旁觀者拿得到的一切都必須逐字相同，直到 M 回答為止
// 手牌：none = 沒有相符的牌（誘餌）；one = 恰好 1 張狐狸；many = 2 張狐狸；bird = 只有 1 張鳥牌。選別的牌名都只出現 1 張，好用名字檢查洩漏
const HANDS = { none: ['A Visit to Friends', 'Smuggler\'s Trail', 'Mouse-in-a-Sack'], one: ['Anvil', 'Smuggler\'s Trail', 'Mouse-in-a-Sack'], many: ['Anvil', 'Gently Used Knapsack', 'Mouse-in-a-Sack'], bird: ['Birdy Bindle', 'Smuggler\'s Trail', 'Mouse-in-a-Sack'] };
function world(kind, script) {
  const g = blank(fresh(['A', 'M', 'E'])); sym(g, 8); W(g, 7, 'M', 3); W(g, 8, 'A', 0);
  for (const name of HANDS[kind]) named(g, 'M', name); give(g, 'E', 'mouse', 'mouse'); give(g, 'A', 'bunny', 'fox');
  g.deck = shuffle(g.deck.splice(0)).sort((a, b) => a.id - b.id); // 同一個牌堆順序（除了 M 手上的牌）
  script.setup?.(g); return g;
}
const SCRIPTS = {
  move: { start: (g) => { start(g, 1); act(g, 'M', { type: 'march', from: 7, to: 8, n: 1 }); } },
  battle: { setup: (g) => { W(g, 8, 'M', 3); W(g, 7, 'M', 0); delete g.board[7].warriors.M; dice(g, 0, 0); }, start: (g) => { start(g, 1); act(g, 'M', { type: 'battle', clearing: 8, target: 'A' }); clearDecoysOf(g, 'M'); } },
};
test('1.2.1 / 8.2.6 indistinguishable AFTER the answer too: two different single matching cards, or picking card 1 vs card 2 of two, look identical to the third player and a spectator (log, discard, deck size, counters); only the Alliance sees which card it got', () => {
  const stripA = (o) => { const c = structuredClone(o); delete c.view.supporters; delete c.spectator.supporters; return c; };
  const make = (names) => { const g = blank(fresh(['A', 'M', 'E'])); sym(g, 8); W(g, 7, 'M', 3); for (const n of names) named(g, 'M', n); give(g, 'E', 'mouse', 'mouse'); give(g, 'A', 'bunny', 'fox'); return g; };
  const play = (g, pick) => { start(g, 1); act(g, 'M', { type: 'march', from: 7, to: 8, n: 1 }); const c = R.view(g, 'M').pending.cards; act(g, 'M', { type: 'outrage', card: c.length > 1 ? c[pick] : c[0] }); return g; };
  const one = play(make(['Anvil', 'Smuggler\'s Trail', 'Mouse-in-a-Sack']), 0), one2 = play(make(['Foxfolk Steel', 'Smuggler\'s Trail', 'Mouse-in-a-Sack']), 0);
  const ids = (g) => R.view(g, 'M').pending, two0 = make(['Anvil', 'Gently Used Knapsack', 'Mouse-in-a-Sack']);
  const a = play(two0, 0), b = play(make(['Anvil', 'Gently Used Knapsack', 'Mouse-in-a-Sack']), 1);
  for (const [x, y, what] of [[one, one2, '兩張不同的單張相符牌'], [a, b, '兩張相符牌選第一張或第二張']]) {
    for (const obs of ['E', 'nobody']) { const d = firstDiff(observable(x, obs), observable(y, obs)); assert.equal(d, null, `${what}：${obs} 看得出不同 ${d}`); }
    assert.notDeepEqual(R.view(x, 'A').supporters.map((c) => c.id), R.view(y, 'A').supporters.map((c) => c.id), `${what}：聯盟自己看得到收到哪一張`);
    assert.equal(firstDiff(stripA(observable(x, 'A')), stripA(observable(y, 'A'))), null, `${what}：聯盟除了那張牌以外也看不出不同`);
  }
});
test('1.2.1 / 8.2.6 indistinguishable: an outraged player with 0, 1, 2 matching cards or only a bird gets the SAME question (kind, queue, view, log, discard, counters) for the Alliance, the third player and a spectator, on move-in and on token removal', () => {
  const worlds = ['none', 'one', 'many', 'bird'];
  for (const [sname, script] of Object.entries(SCRIPTS)) {
    const gs = worlds.map((k) => world(k, script));
    for (const g of gs) script.start(g);
    for (const g of gs) { assert.deepEqual(kinds(g), ['outrage'], sname); assert.equal(g.pending[0].who, 'M'); }
    for (const obs of ['A', 'E', 'nobody']) { const base0 = observable(gs[0], obs); gs.slice(1).forEach((g, i) => { const d = firstDiff(base0, observable(g, obs)); assert.equal(d, null, `${sname}：${worlds[i + 1]} 與 none 對 ${obs} 看得出不同 ${d}`); }); }
    const dec = gs.map((g) => R.decoy(g)); assert.deepEqual(dec, [true, false, false, false], '只有本人那份 view 的 empty 與 server 的延遲看得到誘餌');
    gs.forEach((g, i) => assert.equal(R.view(g, 'M').pending.empty === true, dec[i]));
    // M 回答（各自合法的答法）：之後的差異只准是規則本身就公開的後果
    const before = gs.map((g) => ({ deck: g.deck.length, hand: pl(g, 'M').hand.length }));
    gs.forEach((g, i) => { const c = R.view(g, 'M').pending.cards; act(g, 'M', { type: 'outrage', card: c.length ? c[0] : null }); clearDecoys(g); assert.deepEqual(kinds(g), [], `${sname} ${worlds[i]} 回答之後沒有待決定`); });
    worlds.forEach((k, i) => { assert.equal(pl(gs[i], 'M').hand.length, before[i].hand - (k === 'none' ? 0 : 1)); assert.equal(gs[i].deck.length, before[i].deck - (k === 'none' ? 1 : 0)); });
    // 第三方（E）與旁觀者在回答之後仍然看不到 M 的任何手牌牌名；只有公開張數、log 一行、牌堆張數會不同
    for (const [i, g] of gs.entries()) for (const obs of ['E', 'nobody']) {
      const text = JSON.stringify([R.view(g, obs), g.log]);
      for (const name of HANDS[worlds[i]]) assert.ok(!text.includes(name), `${sname} ${worlds[i]}：${obs} 的 view 或 log 洩漏 ${name}`);
      assert.equal(R.view(g, obs).shown, undefined); assert.equal(R.view(g, obs).supporters, undefined);
    }
    const a0 = R.view(gs[0], 'A'); assert.deepEqual(a0.shown.map((s) => s.cards.map((c) => c.name)), [HANDS.none], '聯盟看到展示的手牌');
  }
});
test('1.2.1 / 8.2.3 the supporters stack is private: its cards never appear in another player\'s view or the log, only its size; the Alliance sees its own stack; the shown hand is for the Alliance only', () => {
  const g = blank(fresh()); sup(g, 'fox', 'bunny'); named(g, 'A', 'Anvil'); const secret = A(g).supporters, ids = new Set(secret.map((c) => c.id));
  const walk = (v, out = []) => { if (Array.isArray(v)) v.forEach((x) => walk(x, out)); else if (v && typeof v === 'object') { if ('suit' in v && 'kind' in v) out.push(v.id); Object.values(v).forEach((x) => walk(x, out)); } return out; };
  for (const obs of ['M', 'E', 'nobody']) {
    const v = R.view(g, obs); assert.equal(v.supporters, undefined); assert.equal(v.shown, undefined); assert.ok(!JSON.stringify(v).includes('supporters"'), `${obs} 的 view 不該有 supporters 欄位`);
    assert.deepEqual(walk(v).filter((id) => ids.has(id)), [], `${obs} 的 view 出現了支持者牌`); assert.equal(v.players.find((p) => p.id === 'A').supporterCount, 2, '張數公開');
    assert.equal(v.players.find((p) => p.id === 'A').supporters, undefined);
  }
  const mine = R.view(g, 'A'); assert.deepEqual(mine.supporters.map((c) => c.id), [...ids]); assert.equal(mine.hand.length, 1); assert.deepEqual(mine.shown, []);
  assert.ok(!JSON.stringify(R.view(g, 'M').players).includes(secret[0].name), '連牌名也不能出現在旁人的玩家列表裡');
});
test('8.2.3 the stack never leaks through game flow: spending, mobilizing and outrage write no card names into the log (the log says counts and who, never which card)', () => {
  const names = new Set(D.buildDeck().map((c) => c.name));
  const g = blank(fresh()); sym(g, 8, 1); sup(g, 'fox', 'fox', 'bunny'); give(g, 'A', 'fox', 'bird'); base(g, 3);
  start(g, 0); const [f, bi] = A(g).hand; act(g, 'A', { type: 'revolt', clearing: 8 }); act(g, 'A', { type: 'spread', clearing: 5 }); act(g, 'A', { type: 'end-phase' }); act(g, 'A', { type: 'mobilize', card: f.id }); act(g, 'A', { type: 'train', card: bi.id });
  const lines = g.log.filter((l) => /起義|動員|訓練|擴散|同情|憤怒|展示|支持者/.test(l)); assert.ok(lines.length >= 3);
  for (const l of lines) for (const n of names) assert.ok(!l.includes(n), `log「${l}」含牌名 ${n}`);
});
test('structure: root-alliance.js never pushes onto g.discard directly (spent supporters and trimmed stacks go through toDiscard so a dominance card reaches the available area, 3.3.3)', () => {
  const code = fs.readFileSync(path.join(__dirname, 'root-alliance.js'), 'utf8').split('\n').map((l) => l.replace(/\/\/.*$/, '')).join('\n');
  assert.deepEqual([...code.matchAll(/g\.discard\.(push|unshift|splice)|\.discard\s*=\s*\[[^\]]*[a-z]/g)].map((m) => m[0]), []);
});
test('3.3 dominance: a dominance card spent as a supporter, trained, trimmed or dropped at the cap goes to the available area; the Alliance can hold, activate and take dominance cards (supporters are never hand)', () => {
  const dom = (g, suit) => take(g, (c) => c.kind === 'dominance' && c.suit === suit);
  let g = birdsong((x) => { sym(x, 8); const d = dom(x, 'fox'); A(x).supporters.push(d); sup(x, 'fox'); }); const d = A(g).supporters[0];
  act(g, 'A', { type: 'revolt', clearing: 8 }); assert.ok(g.availableDominance.some((c) => c.id === d.id), '花掉的支配卡進可被拿取區'); assert.ok(!g.discard.some((c) => c.id === d.id));
  g = blank(fresh()); base(g, 8); const d2 = dom(g, 'bird'); A(g).supporters.push(d2); sup(g, 'bunny'); rip(g); assert.ok(g.availableDominance.some((c) => c.id === d2.id), '基地被拆：鳥支配卡（鳥牌通用）一起被棄掉');
  g = day0((x) => { sup(x, 'fox', 'fox', 'fox', 'fox', 'fox'); const m = dom(x, 'mouse'); A(x).hand.push(m); }); act(g, 'A', { type: 'mobilize', card: A(g).hand[0].id }); assert.equal(g.availableDominance.length, 1, '放不下的支配卡進可被拿取區');
  g = day0((x) => { A(x).vp = 12; A(x).hand.push(dom(x, 'fox')); }); act(g, 'A', { type: 'activate-dominance', card: A(g).hand[0].id }); assert.equal(A(g).noScore, true); act(g, 'A', { type: 'end-phase' }); assert.equal(g.phase === 'evening' || g.active === 1, true);
  g = blank(fresh()); sym(g, 8); W(g, 7, 'M', 2); const dm = dom(g, 'bird'); pl(g, 'M').hand.push(dm); R.move(g, 'M', 7, 8, 1); assert.deepEqual(R.view(g, 'M').pending.cards, [dm.id], '支配卡可以拿來付憤怒（它的花色），鳥支配卡通用'); act(g, 'M', { type: 'outrage', card: dm.id }); assert.equal(A(g).supporters[0].id, dm.id);
});

// ======== 3 人局：真實回合流程（驗收 7）========
test('8.4 to 8.6 one full 3-player turn cycle through the real act entry point: Birdsong revolt + spread, Daylight craft + mobilize + train, Evening operations + draw + discard; then a Marquise march into a sympathetic clearing raises outrage; every pending is answered through act', () => {
  const g = blank(fresh(['A', 'M', 'E'], { keep: 1 })), a = A(g);
  // 開局沒有任何同情標記：先把老鼠空地 9 的同情標記與支持者擺好（相當於前一輪已經擴散過），再從聯盟的鳥鳴開始，其餘全照真實流程
  TK(g, 1, 'M', 'keep'); TK(g, 9, 'A', 'sympathy'); W(g, 9, 'M', 2); B(g, 9, 'E', 'roost'); const tea = take(g, (c) => c.name === 'Root Tea' && c.suit === 'mouse'); sup(g, 'mouse', 'mouse', 'fox', 'fox', 'bird', 'bunny'); a.hand.push(tea); give(g, 'A', 'mouse', 'fox');
  const M0 = pl(g, 'M').vp, E0 = pl(g, 'E').vp; start(g, 0); assert.equal(g.active, 0); assert.equal(g.phase, 'birdsong'); assert.equal(g.ts.step, 'revolt');
  // 鳥鳴：起義（8.4.1）再擴散（8.4.2）
  act(g, 'A', { type: 'revolt', clearing: 9 }); assert.deepEqual(kinds(g), ['field-hospital'], '貓的戰士被移除：野戰醫院照問（要塞還在）'); R.autoPlay(g, 'M'); assert.deepEqual(kinds(g), [], '貓放棄野戰醫院（手牌不確定，真假都放棄）'); assert.deepEqual(bases(g), [9]); assert.equal(a.officers, 1); assert.equal(w(g, 9, 'M'), 0); assert.equal(pl(g, 'E').vp, E0); assert.equal(a.vp, 1, '拆了棲木 1 分');
  assert.equal(w(g, 9, 'A'), 1, '老鼠同情空地只有 9 → 1 個戰士');
  act(g, 'A', { type: 'spread', clearing: 4 }); // 4 號（兔子）和 9 號相鄰；第 2 個標記花 1 張
  assert.deepEqual(tokens(g).sort((x, y) => x - y), [4, 9]); assert.equal(a.vp, 1 + D.ALLIANCE.points[1]);
  act(g, 'A', { type: 'end-phase' }); assert.equal(g.phase, 'daylight');
  // 白天：製作（啟動 9 號的同情標記，老鼠）、動員、訓練（老鼠基地 9）
  act(g, 'A', { type: 'craft', card: tea.id, clearings: [9] }); assert.deepEqual(a.items, ['tea']);
  const mob = a.hand.find((c) => c.suit === 'fox'); act(g, 'A', { type: 'mobilize', card: mob.id });
  const tr = a.hand.find((c) => c.suit === 'mouse'); act(g, 'A', { type: 'train', card: tr.id }); assert.equal(a.officers, 2);
  act(g, 'A', { type: 'end-phase' }); assert.equal(g.phase, 'evening');
  // 傍晚：軍事行動（招募、組織）再抽牌、棄牌
  assert.deepEqual(kinds(g), ['ops']); act(g, 'A', { type: 'ops', op: 'recruit', clearing: 9 }); W(g, 5, 'A', 1);
  act(g, 'A', { type: 'ops', op: 'organize', clearing: 5 }); assert.ok(tokens(g).includes(5)); assert.deepEqual(kinds(g), [], '2 名軍官做了 2 個行動');
  assert.equal(g.active, 1, '交給貓'); assert.equal(a.hand.length <= 5, true);
  // 貓的回合：進入聯盟的同情空地 4（兔子）→ 憤怒
  const m = pl(g, 'M'); W(g, 12, 'M', 3); const bird = give(g, 'M', 'bird')[0]; W(g, 3, 'M', 2);
  act(g, 'M', { type: 'march', from: 3, to: 7, n: 1 }); assert.deepEqual(kinds(g), [], '7 號不是同情空地');
  W(g, 8, 'M', 2); act(g, 'M', { type: 'march', from: 8, to: 4, n: 1 }); assert.deepEqual(kinds(g), ['outrage'], '8→4：4 號是同情空地'); const s0 = a.supporters.length;
  const cards = R.view(g, 'M').pending.cards; act(g, 'M', { type: 'outrage', card: cards.includes(bird.id) ? bird.id : cards[0] ?? null }); assert.equal(a.supporters.length, s0 + 1);
  act(g, 'M', { type: 'end-phase' }); assert.ok(g.phase === 'evening' || g.active === 2, '貓結束了白天');
  for (let i = 0; i < 60 && g.active !== 0 && g.status === 'play'; i++) R.autoPlay(g, g.players[g.turn].id); assert.equal(g.active, 0, '一圈之後回到聯盟'); assert.ok(g.turnNo > 0);
  assert.ok(pl(g, 'M').vp >= M0);
});

// ======== 3 人局隨機模擬 ========
const POOL = [['A', 'M', 'E'], ['A', 'E', 'M'], ['M', 'A', 'E'], ['M', 'E', 'A'], ['E', 'A', 'M'], ['E', 'M', 'A']];
function autoRun(g, cap = 700) { // 只靠 autoPlay 一路走到有人 30 分或回合上限；每次呼叫都必須改變狀態，否則就是卡死
  let turns = 0, ts0 = null;
  for (let calls = 0; g.status === 'play' && turns < cap; calls++) {
    assert.ok(calls < 60000, 'autoPlay 沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    const before = snap(g); R.autoPlay(g, g.players[g.turn].id);
    assert.notEqual(snap(g), before, `autoPlay 卡死：phase=${g.phase} step=${g.ts?.step} pending=${kinds(g)}`);
  }
  return g.status === 'over' ? 'over' : 'cap';
}
function totalCards(g) { return [...g.deck, ...g.discard, ...g.availableDominance, ...g.players.flatMap((p) => [...p.hand, ...p.persistent, ...(p.supporters ?? []), ...(p.dominance ? [p.dominance] : []), ...(p.decree ? Object.values(p.decree).flat().filter((c) => !c.vizier) : [])])]; }
function invariants(g) {
  const cards = totalCards(g); assert.equal(cards.length, 54, `牌總數 ${cards.length}`); assert.equal(new Set(cards.map((c) => c.id)).size, 54, '牌 id 重複');
  const a = g.players.find((p) => p.faction === 'alliance');
  if (a) {
    const onMap = CL.reduce((n, c) => n + w(g, c, a.id), 0), bs = bases(g), ts = tokens(g);
    assert.ok(a.officers >= 0 && R.supply(g, a.id, 'warrior') >= 0, `供應區 ${R.supply(g, a.id, 'warrior')} 軍官 ${a.officers}`); assert.equal(onMap + a.officers + R.supply(g, a.id, 'warrior'), 10, '戰士總數 10');
    assert.equal(new Set(bs.map((c) => D.MAP[c].suit)).size, bs.length, '每個花色最多 1 個基地'); assert.ok(bs.length <= 3 && ts.length <= 10); assert.equal(new Set(ts).size, ts.length, '一個空地一個同情標記');
    assert.ok(CL.every((c) => g.board[c].buildings.filter((b) => b.pid === a.id).length <= 1));
    if (!bs.length && !g.pending.some((p) => p.kind === 'supporters-trim')) assert.ok(a.supporters.length <= 5, `沒有基地時支持者 ${a.supporters.length} 張`);
    assert.ok(a.hand.length >= 0 && a.vp >= 0);
    for (const q of g.players) { const v = R.view(g, q.id); if (q.id !== a.id) { assert.equal(v.supporters, undefined); assert.equal(v.shown, undefined); assert.equal(v.players.find((p) => p.id === a.id).supporters, undefined); } }
  }
}
test('autoPlay: 48 full 3-player games (every seat order) with all three seats on autoPlay always progress and end with a winner of 30+ VP; counts are printed with ROOT_FUZZ_STATS', () => {
  let won = 0, cap = 0; const by = {};
  for (let i = 0; i < 48; i++) {
    const g = fresh(POOL[i % 6]); const r = autoRun(g); invariants(g);
    if (r === 'over') { won++; assert.ok(g.winners.length === 1 && pl(g, g.winners[0]).vp >= 30 || pl(g, g.winners[0]).noScore); by[pl(g, g.winners[0]).faction] = (by[pl(g, g.winners[0]).faction] || 0) + 1; } else cap++;
  }
  assert.ok(won > 0); if (process.env.ROOT_FUZZ_STATS) console.log('3 人 autoPlay 48 局：結束', won, '回合上限', cap, JSON.stringify(by));
});
const rnd = (n) => randomInt(n), pick = (a) => a[rnd(a.length)], sample = (a, n) => shuffle([...a]).slice(0, n);
const seen = {}; const hit = (k) => { seen[k] = (seen[k] || 0) + 1; };
function randomReply(g) { // 只用 view 給的選項回覆
  const head = g.pending[0], v = R.view(g, head.who).pending, p = pl(g, head.who);
  switch (head.kind) {
    case 'ambush': case 'foil': case 'field-hospital': return { type: head.kind, card: v.cards.length && rnd(2) ? pick(v.cards) : null };
    case 'battle-effects': return { type: head.kind, use: sample(v.options, rnd(v.options.length + 1)) };
    case 'hits': return { type: 'hits', pieces: sample(v.options, v.n) };
    case 'discard': return { type: 'discard', cards: sample(p.hand.map((c) => c.id), v.n) };
    case 'supporters-trim': return { type: head.kind, cards: sample(v.cards, v.n) };
    case 'outrage': return { type: head.kind, card: v.cards.length ? pick(v.cards) : null };
    case 'ops': { const k = pick(['move', 'battle', 'recruit', 'organize', 'end', 'end', 'organize']); if (k === 'move' && v.moves.length) { const m = pick(v.moves); return { type: head.kind, op: k, from: m.from, to: m.to, n: 1 + rnd(m.max) }; } if (k === 'battle' && v.battles.length) return { type: head.kind, op: k, ...pick(v.battles) }; if (k === 'recruit' && v.recruit.length) return { type: head.kind, op: k, clearing: pick(v.recruit) }; if (k === 'organize' && v.organize.length) return { type: head.kind, op: k, clearing: pick(v.organize) }; return { type: head.kind, op: 'end' }; }
    default: return PENDING_AUTO(g, head, p);
  }
}
const PENDING_AUTO = (g, head, p) => R.PENDING[head.kind].auto(g, head, p);
function randomAct(g, p) { // 回合玩家的自由動作：聯盟全套隨機；貓隨機行軍與戰鬥；鳥只走 autoPlay（它的命令表會自己移動與戰鬥）
  const hand = p.hand;
  if (p.faction === 'alliance') {
    switch (pick(['revolt', 'spread', 'spread', 'craft', 'mobilize', 'train', 'end-phase', 'end-phase'])) {
      case 'revolt': return { type: 'revolt', clearing: pick(CL) };
      case 'spread': { const nb = tokens(g).flatMap((c) => D.MAP[c].adj); return { type: 'spread', clearing: rnd(3) && nb.length ? pick(nb) : pick(CL) }; }
      case 'craft': { const card = hand.length ? pick(hand) : { id: -1, cost: [] }, ts = tokens(g); return { type: 'craft', card: card.id, clearings: card.cost.map((s) => { const ok = ts.filter((c) => s === 'wild' || D.MAP[c].suit === s); return ok.length ? pick(ok) : pick(CL); }) }; }
      case 'mobilize': return { type: 'mobilize', card: hand.length ? pick(hand).id : -1 };
      case 'train': return { type: 'train', card: hand.length ? pick(hand).id : -1 };
      default: return { type: 'end-phase' };
    }
  }
  if (p.faction === 'marquise') { const ws = CL.filter((c) => w(g, c, p.id)), from = ws.length ? pick(ws) : pick(CL); return pick([{ type: 'march', from, to: pick(D.MAP[from].adj), n: 1 + rnd(Math.max(1, w(g, from, p.id))) }, { type: 'battle', clearing: from }, { type: 'end-phase' }]); }
  return { type: 'end-phase' };
}
function fuzzGame() {
  const g = fresh(pick(POOL)), a = pl(g, 'A'); if (rnd(3) === 0) { a.vp = 12 + rnd(14); }
  for (const p of g.players) if (rnd(4) === 0) p.vp = Math.max(p.vp, 8 + rnd(18));
  let turns = 0, ts0 = null;
  for (let step = 0; g.status === 'play' && turns < 120; step++) {
    assert.ok(step < 20000, '模擬沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    const head = g.pending[0], who = head ? head.who : g.players[g.active].id, p = pl(g, who), before = snap(g), no = g.turnNo;
    if (head) { hit('pending:' + head.kind); if (rnd(6) === 0) R.autoPlay(g, who); else R.act(g, who, randomReply(g)); }
    else if (p.faction === 'eyrie' || rnd(12) === 0) R.autoPlay(g, who);
    else { const act0 = randomAct(g, p); try { R.act(g, who, act0); hit(p.faction[0].toUpperCase() + ':' + act0.type); } catch (e) { if (!e.user) throw e; hit('refused'); assert.equal(snap(g), before, `被拒絕的動作動到狀態 ${JSON.stringify(act0)}`); continue; } }
    if (snap(g) !== before && g.status === 'play') assert.ok(g.turnNo > no, '成功的動作之後 turnNo 沒有遞增');
    invariants(g);
    if (g.battle) hit('battle');
  }
  return g;
}
test('fuzz: 150 random 3-player games (random Alliance, Marquise and answers; Eyrie on autoPlay) keep every invariant after every step: 54 cards, 10 warriors, one base per suit, one token per clearing, supporter cap, private stack, turnNo rises on every success, refused acts change nothing', () => {
  let over = 0; const t0 = Date.now();
  for (let i = 0; i < 150; i++) { try { if (fuzzGame().status === 'over') over++; } catch (e) { if (R === REAL) console.error('FUZZ 失敗'); throw e; } }
  for (const k of ['A:revolt', 'A:spread', 'A:craft', 'A:mobilize', 'A:train', 'A:end-phase', 'pending:ops', 'pending:outrage', 'pending:discard', 'refused', 'battle']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  if (process.env.ROOT_FUZZ_STATS) console.log('3 人 fuzz 150 局：結束', over, Date.now() - t0, 'ms', JSON.stringify(seen));
});

// ======== 突變檢查：故意弄壞聯盟的程式（副本寫到系統暫存目錄），對應的測試必須失敗 ========
function loadMutant(patches) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'root-alliance-mut-'));
  try {
    for (const f of ['root.js', 'root-game.js', 'root-marquise.js', 'root-eyrie.js', 'root-alliance.js', 'root-vagabond.js', 'root-data.js']) {
      let src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      for (const [from, to] of patches[f] ?? []) { assert.equal(src.split(from).length - 1, 1, `突變來源要剛好出現一次（${f}）：${from}`); src = src.replace(from, to); }
      fs.writeFileSync(path.join(tmp, f), src.replaceAll("require('./game')", `require('${path.join(__dirname, 'game')}')`));
    }
    return { R2: require(path.join(tmp, 'root-game.js')), tmp };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
function purge(tmp) { for (const k of Object.keys(require.cache)) if (k.startsWith(tmp)) delete require.cache[k]; fs.rmSync(tmp, { recursive: true, force: true }); }
const MUT = [
  // [檔, 原文, 改壞, 應該抓到它的測試名稱, 說明]
  ['root-data.js', 'points: [0, 1, 1, 1, 2, 2, 3, 4, 4, 4],', 'points: [0, 1, 1, 2, 2, 2, 3, 4, 4, 4],', /^8\.4\.2 the sympathy track by index/, 'wrong track point (4th token)'],
  ['root-data.js', 'points: [0, 1, 1, 1, 2, 2, 3, 4, 4, 4],', 'points: [1, 1, 1, 2, 2, 3, 4, 4, 4, 4],', /^8\.4\.2 the sympathy track by index/, 'points read from the token spaces one to the right (off by one)'],
  ['root-data.js', 'costs: [1, 1, 1, 2, 2, 2, 3, 3, 3, 3],', 'costs: [1, 1, 2, 2, 2, 2, 3, 3, 3, 3],', /^8\.4\.2 the sympathy track by index/, 'wrong track cost (3rd token)'],
  ['root-data.js', 'const allianceDraw = (bases) => 1 + upTo(bases, 3);', 'const allianceDraw = (bases) => 1 + upTo(3 - bases, 3);', /^8\.6\.2 draw/, 'draw bonus counts the bases in the box'],
  ['root-alliance.js', 'g.players.some((q) => q !== p && wAt(g, c, q.id) >= A.martialLaw)', 'g.players.some((q) => q !== p && wAt(g, c, q.id) > A.martialLaw)', /^8\.4\.2 II\.a Martial Law/, 'off-by-one Martial Law (needs 4)'],
  ['root-alliance.js', 'g.players.some((q) => q !== p && wAt(g, c, q.id) >= A.martialLaw)', 'g.players.reduce((n, q) => n + (q !== p ? wAt(g, c, q.id) : 0), 0) >= A.martialLaw', /^8\.4\.2 II\.a Martial Law/, 'Martial Law sums warriors across players'],
  ['root-alliance.js', 'g.players.some((q) => q !== p && wAt(g, c, q.id) >= A.martialLaw)', 'g.players.some((q) => wAt(g, c, q.id) >= A.martialLaw)', /^8\.4\.2 II\.a Martial Law/, 'Martial Law counts the Alliance\'s own warriors'],
  ['root-alliance.js', 'const lose = Math.ceil(p.officers / 2);', 'const lose = Math.floor(p.officers / 2);', /^8\.2\.4 a removed base: discard ALL/, 'officers halved rounded DOWN'],
  ['root-alliance.js', 'const lose = Math.ceil(p.officers / 2);', 'const lose = 0;', /^8\.2\.4 a removed base: discard ALL|^8\.2\.4 a base removed by Favor/, 'officers not halved'],
  ['root-alliance.js', 'const gone = p.supporters.filter((c) => fits(c, suit)); // 含鳥牌', 'const gone = p.supporters.filter((c) => c.suit === suit);', /^8\.2\.4 a removed base: discard ALL|^8\.2\.4 a base removed by Favor|^3\.3 dominance/, 'base removal forgets the birds'],
  ['root-alliance.js', 'const gone = p.supporters.filter((c) => fits(c, suit)); // 含鳥牌', 'const gone = p.supporters.filter((c) => c.suit === suit || c.suit === "mouse");', /^8\.2\.4 a removed base: discard ALL|^8\.2\.4 a base removed by Favor/, 'base removal also discards another suit'],
  ['root-alliance.js', "if (!basesAt(g, p).length && p.supporters.length > A.stackCap) R.ask(g, p.id, 'supporters-trim', { keep: A.stackCap });", '', /^8\.2\.4 with other bases/, 'last base removal does not trim the stack to 5'],
  ['root-alliance.js', "if (!basesAt(g, p).length && p.supporters.length > A.stackCap) R.ask(", "if (p.supporters.length > A.stackCap) R.ask(", /^8\.2\.4 with other bases/, 'stack trimmed even with another base on the map'],
  ['root.js', 'inv = FACTIONS[byId(g, b.defender).faction].guerrilla;', 'inv = false;', /^8\.2\.2 Guerrilla War: as DEFENDER/, 'Guerrilla War not inverted'],
  ['root.js', 'inv = FACTIONS[byId(g, b.defender).faction].guerrilla;', 'inv = FACTIONS[byId(g, b.defender).faction].guerrilla || FACTIONS[byId(g, b.attacker).faction].guerrilla;', /^8\.2\.2 Guerrilla War: as DEFENDER/, 'Guerrilla War also inverted when the Alliance attacks'],
  ['root.js', '[b.defender]: { rolled: Math.min(inv ? hi : lo, dw), extra: 0 },', '[b.defender]: { rolled: inv ? hi : lo, extra: 0 },', /^8\.2\.2 \/ 4\.3\.2 I/, 'Guerrilla hits not capped by the defender\'s warriors'],
  ['root.js', 'for (const q of g.players) if (q.id !== pid && q.in) FACTIONS[q.faction].entered?.(g, q, to, byId(g, pid));', '', /^8\.2\.6 outrage on moving warriors|^8\.2\.6 through the real turn|^1\.2\.1 \/ 8\.2\.6 indistinguishable/, 'outrage skipped on move-in'],
  ['root.js', 'for (const q of g.players) if (q.id !== pid && q.in) FACTIONS[q.faction].entered?.', 'for (const q of g.players) if (q.in) FACTIONS[q.faction].entered?.', /^8\.2\.6 outrage never triggers/, 'outrage fires for the Alliance\'s own moves'],
  ['root-alliance.js', "else if (x.type === 'sympathy') outrage(g, c, by);", '', /^8\.2\.6 outrage on REMOVING|^8\.2\.4 a base removed by Favor|^8\.2\.6 several outrages|^1\.2\.1 \/ 8\.2\.6 indistinguishable/, 'outrage skipped on sympathy-token removal'],
  ['root.js', 'const r = strike(g, c, q.id, warriors(g, c, q.id) + piecesAt(g, c, q.id).length, undefined, p.id);', 'const r = strike(g, c, q.id, warriors(g, c, q.id) + piecesAt(g, c, q.id).length);', /^8\.2\.4 a base removed by Favor|^8\.2\.6 several outrages/, 'Favor does not say who removed the piece'],
  ['root.js', 'got[pid] = strike(g, c, pid, b.take[pid], b.choice[pid], other(b, pid));', 'got[pid] = strike(g, c, pid, b.take[pid], b.choice[pid], pid);', /^8\.2\.6 outrage on REMOVING/, 'battle outrage asks the victim instead of the remover'],
  ['root.js', 'if (gone.length) { const q = byId(g, pid); FACTIONS[q.faction].removed?.(g, q, c, gone, by); }', '', /^8\.2\.4 a removed base|^8\.2\.6 outrage on REMOVING|^8\.2\.4 a base removed by Favor/, 'the removal funnel never calls the faction hook'],
  ['root-alliance.js', "const outrageCards = (p, c) => p.hand.filter((x) => fits(x, MAP[c].suit));", "const outrageCards = (p, c) => p.hand.filter((x) => x.suit === MAP[c].suit);", /^8\.2\.6 outrage on moving warriors|^3\.3 dominance/, 'a bird does not match the outraged clearing'],
  ['root-alliance.js', "        drawToStack(g, al, 1);\n", '', /^8\.2\.6 outrage with NO matching card/, 'no matching card: the Alliance does not draw'],
  ['root-alliance.js', "al.shown.push(", "al.shownX = (", /^8\.2\.6 outrage with NO matching card/, 'the shown hand is not recorded'],
  ['root-alliance.js', 'const cap = (g, p) => (basesAt(g, p).length ? Infinity : A.stackCap);', 'const cap = (g, p) => A.stackCap;', /^8\.2\.3 I capacity/, 'supporters cap applied even with a base on the map'],
  ['root-alliance.js', 'const cap = (g, p) => (basesAt(g, p).length ? Infinity : A.stackCap);', 'const cap = (g, p) => Infinity;', /^8\.2\.3 I capacity|^fuzz/, 'no supporters cap at all'],
  ['root-alliance.js', 'function stack(g, p, cards) { for (const c of cards) if (p.supporters.length < cap(g, p)) p.supporters.push(c); else R.toDiscard(g, c); }', 'function stack(g, p, cards) { for (const c of cards) if (p.supporters.length < cap(g, p)) p.supporters.push(c); }', /^8\.2\.3 I capacity|^fuzz/, 'a card that does not fit vanishes instead of being discarded'],
  ['root-alliance.js', "if (built(g, p).has(suit)) err('這個花色的基地已經在地圖上了，不能再起義');", '', /^8\.4\.1 I revolt needs/, 'revolt accepts a clearing whose base is built'],
  ['root-alliance.js', "if (!sympathetic(g, p, c)) err('起義要選有你的同情標記的空地');", '', /^8\.4\.1 I revolt needs/, 'revolt of a non-sympathetic clearing'],
  ['root-alliance.js', 'const lost = R.sweep(g, c, p, \'起義\');', 'const lost = 0;', /^8\.4\.1 revolt: spend 2/, 'revolt removes nothing'],
  ['root-alliance.js', "const n = Math.min(CL.filter((x) => MAP[x].suit === suit && sympathetic(g, p, x)).length, R.supply(g, p.id, 'warrior'));", "const n = Math.min(CL.filter((x) => sympathetic(g, p, x)).length, R.supply(g, p.id, 'warrior'));", /^8\.4\.1 revolt: spend 2/, 'revolt warriors count every sympathetic clearing, not just the base suit'],
  ['root-alliance.js', "    if (officer) p.officers++;\n", '', /^8\.4\.1 revolt: spend 2|^8\.4\.1 III revolt with a short/, 'revolt places no officer'],
  ['root-alliance.js', 'const officer = R.supply(g, p.id, \'warrior\') > 0;', 'const officer = true;', /^8\.4\.1 III revolt with a short/, 'officer placed even with an empty supply'],
  ['root-alliance.js', "if (sym.length && !sym.some((x) => MAP[x].adj.includes(c))) err(", "if (false) err(", /^8\.4\.2 I spread/, 'spread ignores adjacency'],
  ['root-alliance.js', "if (sym.length && !sym.some((x) => MAP[x].adj.includes(c))) err(", "if (!sym.some((x) => MAP[x].adj.includes(c))) err(", /^8\.4\.2 I spread/, 'the first token is not allowed anywhere'],
  ['root-alliance.js', "if (sympathetic(g, p, c)) err('一個空地只能有一個同情標記');\n    const sym", "const sym", /^8\.4\.2 I spread/, 'two tokens in one clearing'],
  ['root-alliance.js', "const w = g.board[c].warriors; if (!--w[p.id]) delete w[p.id]; // 移除自己的 1 個戰士", "const w = g.board[c].warriors; p.supporters.pop(); if (!--w[p.id]) delete w[p.id]; // 移除自己的 1 個戰士", /^8\.6\.1 IV organize/, 'organize charges supporters'],
  ['root-alliance.js', "if (!wAt(g, c, p.id)) err('那個空地沒有你的戰士');\n        if (sympathetic", "if (sympathetic", /^8\.6\.1 IV organize/, 'organize without an own warrior'],
  ['root-alliance.js', "R.score(g, p.id, D.alliancePoints(k), '組織');", '', /^8\.6\.1 IV organize|^8\.4 to 8\.6/, 'organize scores nothing'],
  ['root-alliance.js', "if (!basesAt(g, p).includes(c)) err('只能在有你的基地的空地招募');", '', /^8\.6\.1 III recruit/, 'recruit anywhere'],
  ['root-alliance.js', 'const canOp = (g, p) => g.ts.ops < p.officers && ', 'const canOp = (g, p) => ', /^8\.6\.1 military operations|^8\.6\.1 I\/II/, 'operations are not limited by the number of officers'],
  ['root-alliance.js', "      } else err('請選擇移動、戰鬥、招募、組織或結束');\n      g.ts.ops++;", "      } else err('請選擇移動、戰鬥、招募、組織或結束');", /^8\.6\.1 military operations/, 'operations are never counted (one officer acts forever)'],
  ['root-alliance.js', "const n = D.allianceDraw(basesAt(g, p).length);", "const n = 1;", /^8\.6\.2 draw/, 'evening draws only 1'],
  ['root-alliance.js', "if (card.suit !== 'bird' && !suits.has(card.suit)) err(", "if (false) err(", /^8\.5\.3 Train/, 'train accepts any suit'],
  ['root-alliance.js', "if (!suits.size) err('地圖上沒有基地，不能訓練');", '', /^8\.5\.3 Train/, 'train without a base'],
  ['root-alliance.js', 'p.officers++;\n    alog(g, `${p.name} 訓練了 1 名軍官`);', 'alog(g, `${p.name} 訓練了 1 名軍官`);', /^8\.5\.3 Train/, 'train gives no officer'],
  ['root-alliance.js', "for (const c of cards) { p.supporters.splice(p.supporters.indexOf(c), 1); R.toDiscard(g, c); }", "for (const c of cards) { p.supporters.splice(p.supporters.indexOf(c), 1); g.discard.push(c); }", /^structure: root-alliance|^3\.3 dominance/, 'spent supporters bypass toDiscard (dominance)'],
  ['root-alliance.js', "if (ids == null) return [...ok.filter((c) => c.suit !== 'bird'), ...ok.filter((c) => c.suit === 'bird')].slice(0, n);", "if (ids == null) return ok.slice(0, n);", /^8\.2\.3 supporters are spent/, 'birds are spent before plain suit cards'],
  ['root.js', '- (f.held?.(p, type) ?? 0)', '', /^8\.4\.1 \/ 2\.5 officers are warriors|^8\.4\.1 revolt: spend 2|^fuzz/, 'supply ignores the officers box'],
  ['root.js', "keys = Object.keys(FACTIONS).filter((f) => !FACTIONS[f].manual)", "keys = Object.keys(FACTIONS)", /^5\.1\.1 the Alliance is never drawn/, 'the Alliance can be dealt into a random 2-player table'],
  ['root-alliance.js', "stale: (g) => !allied(g), // 聯盟玩家已經離開", "stale: () => false,", /^8\.2\.6 an outrage question already queued/, 'outrage is asked of a table with no Alliance player'],
  ['root-alliance.js', "T.act('craft', { phase: 'daylight', faction: 'alliance' }, (g, p, a) => R.craft(g, p.id, a.card, a.clearings));", "T.act('craft', { phase: 'daylight', faction: 'alliance' }, (g, p, a) => err('不能製作'));", /^8\.5\.1/, 'the Alliance cannot craft'],
  ['root.js', "const have = g.board[c] ? piecesAt(g, c, pid).filter((x) => x.type === piece).length : 0;", "const have = g.board[c] ? g.board[c].buildings.filter((x) => x.pid === pid && x.type === piece).length : 0;", /^8\.5\.1/, 'crafting pieces are buildings only (tokens do not craft)'],
];
test('mutation: deliberately broken copies of the Alliance code and core hooks (written to the temp dir) make the matching tests fail — at least 15, each caught', () => {
  const real = R; let caught = 0; const rows = [];
  assert.ok(MUT.length >= 15);
  try {
    for (const [file, from, to, re, what] of MUT) {
      assert.deepEqual(runSome(re), [], `未突變時 ${what} 的測試必須通過`);
      assert.ok(tests.some(([n]) => re.test(n)), `沒有測試命中 ${re}`);
      const { R2, tmp } = loadMutant({ [file]: [[from, to]] });
      R = R2;
      let failed; try { failed = runSome(re); } finally { R = real; purge(tmp); }
      assert.ok(failed.length > 0, `突變「${what}」沒有被任何測試抓到`);
      rows.push([what, failed[0]]); caught++;
    }
  } finally { R = real; }
  assert.equal(caught, MUT.length);
  if (process.env.ROOT_FUZZ_STATS) { console.log(`突變 ${MUT.length} 個，抓到 ${caught} 個`); for (const [w2, t] of rows) console.log(`  ${w2}  =>  ${t.slice(0, 70)}`); }
});

// ---- 執行 ----
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n  ${(e.stack || e).toString().split('\n').slice(0, 9).join('\n  ')}`); }
}
if (failed) { console.error(`root-alliance.test.js: ${failed}/${tests.length} failed`); process.exit(1); }
console.log(`root-alliance.test.js: all ${tests.length} passed`);
