'use strict';
// root-game.js（回合骨架 + 共用持續效果）與 root-marquise.js（貓咪貴族回合）的測試 + 隨機模擬 + 突變檢查。node root-game.test.js，沒框架。
// 測試名稱開頭是規則書條號（Law of Root, Oct 2020）；核心（root.js）的規則測試在 root.test.js，不重複。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { shuffle } = require('./game');

// 骨架測試用自己的 Eyrie 回合（只有傍晚 7.6，沒有命令表）：骨架與貓咪貴族的測試不必受真的 Eyrie（root-eyrie.js，測試在 root-eyrie.test.js）影響
const testEyrie = (R) => ({ enter: { evening(g, p) { const n = R.T.onMap(g, p.id, 'roost'); R.score(g, p.id, D.eyrieScore(n), 'test'); R.draw(g, p.id, D.eyrieDraw(n)); } } });
const useTestEyrie = (M) => { M.T.turn('eyrie', testEyrie(M)); return M; };
let R = useTestEyrie(require('./root-game')); // 突變檢查時會暫時換成被改壞的副本
const CL = Array.from({ length: 12 }, (_, i) => i + 1);
const MAPADJ = Object.fromEntries(CL.map((c) => [c, D.MAP[c].adj]));

// ---- 測試登記（突變檢查要能只重跑一部分）----
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const runSome = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });

// ---- 場景工具 ----
const PS = { marquise: { id: 'M', name: '貓', faction: 'marquise' }, eyrie: { id: 'E', name: '鳥', faction: 'eyrie' } };
function fresh({ keep = 1, leader = 'builder', order = ['marquise', 'eyrie'] } = {}) {
  const g = R.create(order.map((f) => PS[f]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep });
  R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  return g;
}
// 清空成乾淨的測試盤面：所有牌回牌堆、棋盤清空、供應回滿
function blank(g) {
  for (const p of g.players) { g.deck.push(...p.hand.splice(0), ...p.persistent.splice(0)); p.items.length = 0; p.vp = 0; delete p.peek; }
  g.deck.push(...g.discard.splice(0));
  g.deck.sort((a, b) => a.id - b.id);
  for (const c of CL) g.board[c] = { warriors: {}, buildings: [], tokens: [] };
  g.itemSupply = { ...D.ITEM_SUPPLY }; g.crafted = []; g.pending = []; g.battle = null; g.log = []; g.forceDice = undefined;
  return g;
}
const start = (g, seat = 0) => { g.pending = []; g.battle = null; R.T.begin(g, seat); R.settle(g); return g; }; // 以目前盤面開始 seat 的新回合，自動跑到第一個停點
const day = (setup = () => {}, o = {}) => { const g = blank(fresh(o)); start(g); setup(g); return g; }; // 乾淨盤面、貓咪貴族（座位 0）的白天；盤面在開始後才擺，鳥鳴的木頭不會干擾
const W = (g, c, pid, n) => { g.board[c].warriors[pid] = n; };
const B = (g, c, pid, type) => g.board[c].buildings.push({ pid, type });
const TK = (g, c, pid, type, n = 1) => { for (let i = 0; i < n; i++) g.board[c].tokens.push({ pid, type }); };
function give(g, pid, name, suit) {
  const i = g.deck.findIndex((c) => c.name === name && (!suit || c.suit === suit));
  assert.ok(i >= 0, `牌堆沒有 ${name} ${suit ?? ''}`);
  const [c] = g.deck.splice(i, 1);
  pl(g, pid).hand.push(c);
  return c;
}
function perm(g, pid, name) { const c = give(g, pid, name); const p = pl(g, pid); p.hand.splice(p.hand.indexOf(c), 1); p.persistent.push(c); return c; }
function onTop(g, name, suit) { const i = g.deck.findIndex((c) => c.name === name && (!suit || c.suit === suit)); assert.ok(i >= 0); g.deck.push(...g.deck.splice(i, 1)); } // 讓下一張抽到的是它
const pl = (g, pid) => g.players.find((p) => p.id === pid);
const dice = (g, a, b) => { g.forceDice = [a, b]; };
const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
const wood = (g, c) => g.board[c].tokens.filter((t) => t.type === 'wood').length;
const woodTotal = (g) => CL.reduce((n, c) => n + wood(g, c), 0);
const bt = (g, c, pid, type) => g.board[c].buildings.filter((b) => b.pid === pid && (!type || b.type === type)).length;
const kinds = (g) => g.pending.map((p) => p.kind);
const act = (g, pid, a) => R.act(g, pid, a);
const userErr = (f, re) => assert.throws(f, (e) => e.user === true && re.test(e.message), `應丟出使用者錯誤 ${re}`);
const snap = (g) => JSON.stringify(g);
// 這個動作被拒絕，而且完全沒動到狀態
const refuse = (g, pid, a, re) => { const before = snap(g); userErr(() => R.act(g, pid, a), re); assert.equal(snap(g), before, `被拒絕的動作不能動到狀態 ${JSON.stringify(a)}`); };
const ts = (g) => g.ts;
const end = (g, pid = 'M') => act(g, pid, { type: 'end-phase' });
// 核心「一律問」：沒牌可打的伏擊 / 反制 / 野戰醫院仍會問一次（誘餌）。把排在最前面的誘餌全部放棄，回傳放棄掉的種類（跟 root.test.js 同一個做法）
const clearDecoys = (g) => { const out = []; while (g.pending.length && R.decoy(g)) { out.push(g.pending[0].kind); R.autoPlay(g, g.pending[0].who); } return out; };

// ======== 骨架：回合順序與 turn / turnNo（1.5）========
test('1.5 turn rotation: seat 0 starts, turns alternate, g.turn is the decider seat index, turnNo rises with every new turn (both seat orders)', () => {
  for (const order of [['marquise', 'eyrie'], ['eyrie', 'marquise']]) {
    const g = fresh({ order }), a = g.players[0], b = g.players[1];
    assert.equal(g.active, 0); assert.equal(g.turn, 0); assert.equal(g.ts.seat, 0); assert.equal(g.phase, 'daylight', '鳥鳴沒有選用效果，自動跳過');
    assert.equal(g.ts.step, a.faction === 'marquise' ? 'craft' : 'play');
    const seen = [g.turnNo];
    end(g, a.id);
    assert.equal(g.active, 1); assert.equal(g.turn, 1); assert.equal(g.ts.seat, 1); assert.equal(g.phase, 'daylight'); assert.equal(g.players[g.turn].id, b.id, 'server.js 用 g.players[g.turn].id'); seen.push(g.turnNo);
    end(g, b.id);
    assert.equal(g.active, 0); assert.equal(g.turn, 0); assert.equal(g.ts.seat, 0); seen.push(g.turnNo);
    assert.ok(seen.every((n, i) => i === 0 || n > seen[i - 1]), `turnNo ${seen}`);
  }
});
test('1.5 g.turn points at the pending decider, not the active player; turnNo rises when a new decision starts', () => {
  const g = blank(fresh()); perm(g, 'M', 'Command Warren'); W(g, 8, 'M', 2); W(g, 8, 'E', 1); start(g);
  assert.deepEqual(kinds(g), ['command-warren']); assert.equal(g.turn, 0); const no = g.turnNo;
  act(g, 'M', { type: 'command-warren', clearing: null }); assert.ok(g.turnNo > no);
  const g2 = blank(fresh()); give(g2, 'E', 'Ambush', 'fox'); W(g2, 8, 'M', 2); W(g2, 8, 'E', 1); start(g2); dice(g2, 0, 0);
  act(g2, 'M', { type: 'battle', clearing: 8 }); assert.deepEqual(kinds(g2), ['ambush']); assert.equal(g2.turn, 1); assert.equal(g2.active, 0);
});
test('1.5 birdsong runs straight through to daylight when no optional effect is usable', () => {
  let g = blank(fresh()); start(g); assert.equal(g.phase, 'daylight');
  g = blank(fresh()); perm(g, 'M', 'Royal Claim'); start(g); assert.equal(g.phase, 'daylight', 'Royal Claim 沒有統治的空地 = 沒東西可領，不停');
  g = blank(fresh()); perm(g, 'M', 'Stand and Deliver!'); start(g); assert.equal(g.phase, 'daylight', '敵人沒手牌 = 不能用，不停');
  g = blank(fresh()); B(g, 2, 'M', 'sawmill'); start(g); assert.equal(g.phase, 'daylight'); assert.equal(wood(g, 2), 1, '木頭是自動放的');
});
test('1.5 birdsong stops for Royal Claim or Stand and Deliver!, and moves on by itself once the last one is used', () => {
  let g = blank(fresh()); perm(g, 'M', 'Royal Claim'); W(g, 5, 'M', 1); start(g);
  assert.equal(g.phase, 'birdsong'); assert.equal(g.ts.step, 'free'); assert.deepEqual(g.pending, []);
  end(g); assert.equal(g.phase, 'daylight');
  g = blank(fresh()); perm(g, 'M', 'Stand and Deliver!'); give(g, 'E', 'Anvil'); start(g); assert.equal(g.phase, 'birdsong');
  act(g, 'M', { type: 'stand-and-deliver' }); assert.equal(g.phase, 'daylight', '最後一個選用效果用完，自動進白天');
  g = blank(fresh()); perm(g, 'M', 'Stand and Deliver!'); perm(g, 'M', 'Royal Claim'); give(g, 'E', 'Anvil'); W(g, 5, 'M', 1); start(g);
  act(g, 'M', { type: 'royal-claim' }); assert.equal(g.phase, 'birdsong', 'Stand and Deliver! 還沒用');
  act(g, 'M', { type: 'stand-and-deliver' }); assert.equal(g.phase, 'daylight');
});
test('1.5 daylight ends only by end-phase; evening never stops without a pending (discard is the only stop)', () => {
  let g = blank(fresh()); W(g, 5, 'M', 1); start(g); assert.equal(g.phase, 'daylight');
  R.settle(g); assert.equal(g.phase, 'daylight', '白天不會自己結束'); assert.equal(g.active, 0);
  end(g); assert.equal(g.active, 1); assert.deepEqual(g.pending, [], '傍晚沒有停下來');
  g = blank(fresh()); R.draw(g, 'M', 5); start(g); end(g);
  assert.equal(g.phase, 'evening'); assert.deepEqual(kinds(g), ['discard']); assert.equal(g.active, 0); assert.equal(g.turn, 0);
  R.autoPlay(g, 'M'); assert.equal(g.active, 1); assert.equal(pl(g, 'M').hand.length, 5);
});
test('1.5 g.ts is rebuilt every turn: once-flags, actions, recruit flag and crafting pieces all reset', () => {
  const g = blank(fresh()); B(g, 2, 'M', 'workshop'); B(g, 2, 'M', 'recruiter'); W(g, 2, 'M', 3); perm(g, 'M', 'Tax Collector'); perm(g, 'M', 'Codebreakers');
  start(g); const tea = give(g, 'M', 'Root Tea', 'mouse'); const old = g.ts;
  act(g, 'M', { type: 'craft', card: tea.id, clearings: [2] }); act(g, 'M', { type: 'tax-collector', clearing: 2 }); act(g, 'M', { type: 'codebreakers' }); act(g, 'M', { type: 'recruit' });
  assert.equal(g.crafted.length, 1); assert.deepEqual(g.ts.once, { taxCollector: true, codebreakers: true }); assert.equal(g.ts.recruited, true); assert.equal(g.ts.actionsLeft, 2);
  end(g); end(g, 'E');
  assert.equal(g.active, 0); assert.notEqual(g.ts, old, '新物件'); assert.deepEqual(g.ts.once, {}); assert.equal(g.ts.recruited, false); assert.equal(g.ts.actionsLeft, 3); assert.equal(g.ts.step, 'craft');
  assert.deepEqual(g.crafted.filter((x) => x.pid === 'M'), [], '製作點重置');
  act(g, 'M', { type: 'tax-collector', clearing: 2 }); act(g, 'M', { type: 'codebreakers' }); // 新回合又能各用一次
});
test('1.5 wrong phase and wrong player are user errors that change nothing', () => {
  const g = blank(fresh()); perm(g, 'M', 'Royal Claim'); W(g, 5, 'M', 1); B(g, 5, 'M', 'workshop'); start(g);
  assert.equal(g.phase, 'birdsong');
  refuse(g, 'E', { type: 'end-phase' }, /還沒輪到/);
  for (const a of [{ type: 'build', building: 'sawmill', clearing: 5, wood: {} }, { type: 'march', from: 5, to: 2, n: 1 }, { type: 'recruit' }, { type: 'craft', card: 0, clearings: [] }, { type: 'battle', clearing: 5 }, { type: 'overwork', card: 0, clearing: 5 }, { type: 'spend-bird', card: 0 }, { type: 'tax-collector', clearing: 5 }, { type: 'codebreakers' }]) refuse(g, 'M', a, /現在不是白天/);
  refuse(g, 'M', { type: 'nope' }, /未知的動作/);
  end(g); assert.equal(g.phase, 'daylight');
  refuse(g, 'M', { type: 'royal-claim' }, /現在不是鳥鳴/); refuse(g, 'M', { type: 'stand-and-deliver' }, /現在不是鳥鳴/);
  refuse(g, 'E', { type: 'march', from: 5, to: 2, n: 1 }, /還沒輪到/);
  end(g); end(g, 'E'); // 回到 M 的鳥鳴（Royal Claim 還在）…E 的回合是 stub
  const h = blank(fresh()); R.draw(h, 'M', 5); start(h); end(h); assert.deepEqual(kinds(h), ['discard']);
  refuse(h, 'M', { type: 'end-phase' }, /先回應/); refuse(h, 'E', { type: 'discard', cards: [] }, /還沒輪到/);
});
test('1.5 / 5.1.7 both seat orders: the Eyrie in seat 0 plays the stub turn first, then the Marquise starts her first turn with birdsong wood', () => {
  const g = fresh({ order: ['eyrie', 'marquise'] });
  assert.equal(g.active, 0); assert.equal(g.players[0].faction, 'eyrie'); assert.equal(g.ts.step, 'play'); assert.ok(!('actionsLeft' in g.ts));
  assert.equal(wood(g, 1), 0);
  end(g, 'E'); assert.equal(g.active, 1); assert.equal(g.ts.actionsLeft, 3); assert.equal(wood(g, 1), 1, '貓咪貴族鳥鳴：鋸木廠放木頭（要塞在 1 號，起始鋸木廠自動放在那）');
  const m = fresh({ keep: 3, order: ['marquise', 'eyrie'] });
  assert.equal(m.active, 0); assert.equal(m.players[0].faction, 'marquise'); assert.equal(woodTotal(m), 1);
});

// ======== 6.4 鳥鳴：木頭 ========
test('6.4 birdsong: one wood per sawmill at its own clearing (two sawmills in one clearing = two wood)', () => {
  const g = blank(fresh()); B(g, 2, 'M', 'sawmill'); B(g, 2, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); B(g, 5, 'M', 'workshop'); start(g);
  assert.equal(wood(g, 2), 2); assert.equal(wood(g, 5), 1); assert.equal(R.supply(g, 'M', 'wood'), 5); assert.deepEqual(g.pending, []); assert.equal(g.phase, 'daylight');
});
test('6.4 birdsong: wood supply is 8; if it is short the Marquise chooses where it goes (decision), if it is exactly enough or empty nothing is asked', () => {
  let g = blank(fresh()); B(g, 2, 'M', 'sawmill'); B(g, 2, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); TK(g, 9, 'M', 'wood', 6); start(g);
  assert.deepEqual(kinds(g), ['place-wood']); assert.equal(g.phase, 'birdsong'); assert.equal(g.turn, 0);
  const v = R.view(g, 'M').pending; assert.equal(v.n, 2); assert.deepEqual(v.clearings, [2, 2, 5]); assert.deepEqual(R.view(g, 'E').pending, { who: 'M', kind: 'place-wood' });
  refuse(g, 'M', { type: 'place-wood', clearings: [2] }, /請選 2 間/);
  refuse(g, 'M', { type: 'place-wood', clearings: [5, 5] }, /沒有這麼多鋸木廠/);
  refuse(g, 'M', { type: 'place-wood', clearings: [9, 2] }, /沒有這麼多鋸木廠/);
  act(g, 'M', { type: 'place-wood', clearings: [5, 2] }); assert.equal(wood(g, 5), 1); assert.equal(wood(g, 2), 1); assert.equal(R.supply(g, 'M', 'wood'), 0); assert.equal(g.phase, 'daylight');
  g = blank(fresh()); B(g, 2, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); TK(g, 9, 'M', 'wood', 5); start(g); R.autoPlay(g, 'M');
  assert.deepEqual(g.pending, [], '剛好 3 個供應、3 間鋸木廠：不問'); // 5 個在地圖上，剩 3
  g = blank(fresh()); B(g, 2, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); B(g, 5, 'M', 'sawmill'); TK(g, 9, 'M', 'wood', 6); start(g); assert.deepEqual(kinds(g), ['place-wood']); R.autoPlay(g, 'M');
  assert.deepEqual([wood(g, 2), wood(g, 5)], [1, 1], 'autoPlay：依空地順序放前 2 間'); assert.equal(R.supply(g, 'M', 'wood'), 0);
  g = blank(fresh()); B(g, 2, 'M', 'sawmill'); TK(g, 9, 'M', 'wood', 8); start(g); assert.deepEqual(g.pending, []); assert.equal(wood(g, 2), 0, '供應是 0：不放'); assert.equal(g.phase, 'daylight');
});

// ======== 6.5 白天：行動數 ========
const bigBoard = (g) => { // 一個什麼行動都能做的盤面：8 號有 M 戰士與 M 鋸木廠（已有 1 木頭）、E 戰士；M 手上有狐狸牌；招募所在 2
  W(g, 8, 'M', 4); W(g, 8, 'E', 2); B(g, 8, 'M', 'sawmill'); TK(g, 8, 'M', 'wood', 2); B(g, 2, 'M', 'recruiter'); W(g, 7, 'M', 3); give(g, 'M', 'Anvil'); dice(g, 0, 0);
};
const ACTIONS = {
  battle: () => ({ type: 'battle', clearing: 8 }),
  march: () => ({ type: 'march', from: 7, to: 3, n: 1 }),
  recruit: () => ({ type: 'recruit' }),
  build: () => ({ type: 'build', building: 'recruiter', clearing: 8, wood: { 8: 1 } }), // 2 號已有 1 個招募所，第 2 個花 1 木頭
  overwork: (g) => ({ type: 'overwork', card: pl(g, 'M').hand[0].id, clearing: 8 }),
};
test('6.5 each of battle / march / recruit / build / overwork costs exactly one action; craft and spend-bird cost none', () => {
  for (const [name, mk] of Object.entries(ACTIONS)) {
    const g = day(bigBoard); assert.equal(g.ts.actionsLeft, 3);
    act(g, 'M', mk(g)); assert.equal(g.ts.actionsLeft, 2, name); assert.equal(R.view(g, 'M').ts.actionsLeft, 2);
  }
  const g = day((x) => { B(x, 2, 'M', 'workshop'); give(x, 'M', 'Birdy Bindle'); give(x, 'M', 'Root Tea', 'mouse'); });
  act(g, 'M', { type: 'craft', card: pl(g, 'M').hand[1].id, clearings: [2] }); assert.equal(g.ts.actionsLeft, 3);
  act(g, 'M', { type: 'spend-bird', card: pl(g, 'M').hand[0].id }); assert.equal(g.ts.actionsLeft, 4);
});
test('6.5 three actions, then everything is refused with 行動數不足 and nothing changes; a refused action costs nothing', () => {
  const g = day((x) => { bigBoard(x); give(x, 'M', 'Root Tea', 'mouse'); });
  refuse(g, 'M', { type: 'march', from: 1, to: 5, n: 1 }, /沒有這麼多戰士/); assert.equal(g.ts.actionsLeft, 3, '失敗不扣行動');
  refuse(g, 'M', { type: 'battle', clearing: 9 }, /沒有戰士/); assert.equal(g.ts.actionsLeft, 3);
  act(g, 'M', ACTIONS.recruit()); act(g, 'M', ACTIONS.build()); act(g, 'M', ACTIONS.overwork(g)); assert.equal(g.ts.actionsLeft, 0);
  for (const a of [ACTIONS.battle(), ACTIONS.march(), ACTIONS.recruit(), ACTIONS.build(), { type: 'overwork', card: pl(g, 'M').hand[0].id, clearing: 8 }]) refuse(g, 'M', a, /行動數不足/);
  end(g); assert.equal(g.active, 1);
});
test('6.5 bird cards: each spent bird gives +1 action without costing one (ambush birds too); other suits are refused and keep the card', () => {
  const g = day((x) => { W(x, 7, 'M', 5); give(x, 'M', 'Birdy Bindle'); give(x, 'M', 'Ambush', 'bird'); give(x, 'M', 'Ambush', 'fox'); give(x, 'M', 'Anvil'); });
  const [bindle, amb, foxAmb, anvil] = pl(g, 'M').hand;
  refuse(g, 'M', { type: 'spend-bird', card: foxAmb.id }, /鳥牌/); refuse(g, 'M', { type: 'spend-bird', card: anvil.id }, /鳥牌/); refuse(g, 'M', { type: 'spend-bird', card: 9999 }, /沒有這張牌/);
  act(g, 'M', { type: 'spend-bird', card: bindle.id }); assert.equal(g.ts.actionsLeft, 4); assert.equal(g.ts.step, 'craft', '花鳥牌不是行動，不結束製作');
  act(g, 'M', { type: 'spend-bird', card: amb.id }); assert.equal(g.ts.actionsLeft, 5);
  assert.deepEqual(g.discard.map((c) => c.id), [bindle.id, amb.id]); assert.equal(pl(g, 'M').hand.length, 2);
  for (let i = 0; i < 5; i++) { act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); act(g, 'M', { type: 'march', from: 3, to: 7, n: 1 }); } // 每組：1 個行動 + 免費的第二次移動
  assert.equal(g.ts.actionsLeft, 0); refuse(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }, /行動數不足/);
  refuse(g, 'M', { type: 'spend-bird', card: foxAmb.id }, /鳥牌/); // 手上已沒有鳥牌可花
});

// ======== 6.5.2 行軍 ========
test('6.5.2 march: the first move costs 1 action and leaves one free move; the second move is optional', () => {
  const g = day((x) => { W(x, 7, 'M', 3); });
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 2 }); assert.equal(g.ts.actionsLeft, 2); assert.equal(g.ts.marchLeft, 1); assert.equal(w(g, 3, 'M'), 2);
  act(g, 'M', { type: 'march', from: 3, to: 6, n: 1 }); assert.equal(g.ts.actionsLeft, 2, '第二次移動免費'); assert.equal(g.ts.marchLeft, 0); assert.deepEqual([w(g, 3, 'M'), w(g, 6, 'M'), w(g, 7, 'M')], [1, 1, 1]);
  act(g, 'M', { type: 'march', from: 6, to: 2, n: 1 }); assert.equal(g.ts.actionsLeft, 1, '第三次移動 = 新的行軍行動');
  assert.equal(R.view(g, 'M').ts.marchLeft, 1);
  const h = day((x) => { W(x, 7, 'M', 3); }); act(h, 'M', { type: 'march', from: 7, to: 3, n: 1 }); end(h); assert.equal(h.active, 1, '不用第二次移動也能直接結束');
});
test('6.5.2 march: an illegal move changes nothing and neither costs an action nor eats the free move; the free move is still a legal move', () => {
  const g = day((x) => { W(x, 7, 'M', 3); W(x, 8, 'M', 1); W(x, 8, 'E', 2); });
  refuse(g, 'M', { type: 'march', from: 7, to: 11, n: 1 }, /相鄰/); assert.equal(g.ts.actionsLeft, 3);
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 });
  refuse(g, 'M', { type: 'march', from: 8, to: 4, n: 1 }, /統治/); assert.equal(g.ts.marchLeft, 1, '第二次移動還在'); assert.equal(g.ts.actionsLeft, 2);
  act(g, 'M', { type: 'march', from: 3, to: 7, n: 1 }); assert.equal(g.ts.marchLeft, 0);
});
test('6.5.2 march: taking any other action forfeits the unused second move', () => {
  const g = day((x) => { W(x, 7, 'M', 5); B(x, 2, 'M', 'recruiter'); });
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); act(g, 'M', ACTIONS.recruit()); assert.equal(g.ts.marchLeft, 0); assert.equal(g.ts.actionsLeft, 1);
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); assert.equal(g.ts.actionsLeft, 0, '不是免費的：recruit 之後的行軍是新行動'); assert.equal(g.ts.marchLeft, 1);
  act(g, 'M', { type: 'march', from: 3, to: 7, n: 1 }); // 用掉最後的第二次移動
  refuse(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }, /行動數不足/);
});
test('6.5.2 march: with no actions left a pending free move still works, a new march does not', () => {
  const g = day((x) => { W(x, 7, 'M', 9); });
  for (let i = 0; i < 2; i++) { act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); act(g, 'M', { type: 'march', from: 3, to: 7, n: 1 }); }
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); assert.equal(g.ts.actionsLeft, 0); assert.equal(g.ts.marchLeft, 1);
  act(g, 'M', { type: 'march', from: 3, to: 6, n: 1 }); refuse(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }, /行動數不足/);
});

// ======== 6.5.3 招募 ========
test('6.5.3 recruit: one warrior at each recruiter, once per turn; a second recruit is refused and costs nothing', () => {
  const g = day((x) => { B(x, 2, 'M', 'recruiter'); B(x, 2, 'M', 'recruiter'); B(x, 5, 'M', 'recruiter'); });
  act(g, 'M', { type: 'recruit' }); assert.deepEqual([w(g, 2, 'M'), w(g, 5, 'M')], [2, 1]); assert.equal(g.ts.recruited, true); assert.equal(g.ts.actionsLeft, 2);
  refuse(g, 'M', { type: 'recruit' }, /只能招募一次/); assert.equal(g.ts.actionsLeft, 2);
  const none = day(() => {}); refuse(none, 'M', { type: 'recruit' }, /沒有招募所/); assert.equal(none.ts.actionsLeft, 3); assert.equal(none.ts.recruited, false);
});
test('6.5.3 / 2.5 recruit is limited by the warrior supply (25); an empty supply is refused', () => {
  const g = day((x) => { for (const [c, n] of [[1, 12], [4, 10]]) W(x, c, 'M', n); for (const c of [2, 5, 9, 12, 8]) B(x, c, 'M', 'recruiter'); }); // 22 個在地圖上，剩 3
  assert.equal(R.supply(g, 'M', 'warrior'), 3);
  act(g, 'M', { type: 'recruit' }); assert.equal(R.supply(g, 'M', 'warrior'), 0); assert.deepEqual([2, 5, 8, 9, 12].map((c) => w(g, c, 'M')), [1, 1, 1, 0, 0], '供應不夠：依空地順序放前 3 間'); assert.equal(g.ts.actionsLeft, 2);
  const h = day((x) => { W(x, 1, 'M', 25); B(x, 2, 'M', 'recruiter'); });
  refuse(h, 'M', { type: 'recruit' }, /沒有戰士/); assert.equal(h.ts.actionsLeft, 3); assert.equal(h.ts.recruited, false);
});
test('6.2.2 / 6.5.3 recruit may place in the keep clearing even when the enemy rules it', () => {
  const g = day((x) => { TK(x, 2, 'M', 'keep'); B(x, 2, 'M', 'recruiter'); W(x, 2, 'E', 3); });
  assert.equal(R.ruler(g, 2), 'E'); act(g, 'M', { type: 'recruit' }); assert.equal(w(g, 2, 'M'), 1);
});

// ======== 6.5.4 建造 ========
// 地圖上先放好 onMap 棟同類建築（放在 1~7 號，不碰 8 號），8 號有 1 個 M 戰士統治，並有 cost 個木頭
const buildAt = (type, onMap) => day((g) => {
  for (let i = 0; i < onMap; i++) B(g, [1, 2, 3, 4, 5][i], 'M', type);
  W(g, 8, 'M', 1); TK(g, 8, 'M', 'wood', D.MARQUISE.costs[onMap]);
});
test('6.5.4 build: cost = costs[onMap] and VP = points[type][onMap] for every building type with 1..5 already on the map', () => {
  for (const type of ['sawmill', 'workshop', 'recruiter']) {
    for (let onMap = 1; onMap <= 5; onMap++) {
      const g = buildAt(type, onMap), cost = D.MARQUISE.costs[onMap];
      act(g, 'M', { type: 'build', building: type, clearing: 8, wood: { 8: cost } });
      assert.equal(pl(g, 'M').vp, D.MARQUISE.points[type][onMap], `${type} onMap=${onMap} 的得分`);
      assert.equal(bt(g, 8, 'M', type), 1); assert.equal(wood(g, 8), 0, `${type} onMap=${onMap} 付了 ${cost} 個木頭`); assert.equal(g.ts.actionsLeft, 2); assert.equal(R.supply(g, 'M', type), 6 - onMap - 1);
    }
  }
  assert.deepEqual([1, 2, 3, 3, 4], [1, 2, 3, 4, 5].map((n) => D.MARQUISE.costs[n]), '花費表本身');
});
test('6.5.4 build: the cost is in the right column, one wood short or one wood too many is refused', () => {
  const g = buildAt('workshop', 3); // 第 4 間：花費 3、得 3（workshop points[3]）
  refuse(g, 'M', { type: 'build', building: 'workshop', clearing: 8, wood: { 8: 2 } }, /要付 3 個木頭，你付了 2 個/);
  TK(g, 8, 'M', 'wood', 1); refuse(g, 'M', { type: 'build', building: 'workshop', clearing: 8, wood: { 8: 4 } }, /要付 3 個木頭，你付了 4 個/);
  act(g, 'M', { type: 'build', building: 'workshop', clearing: 8, wood: { 8: 3 } }); assert.equal(wood(g, 8), 1); assert.equal(pl(g, 'M').vp, 3);
});
test('6.5.4 build: the first building of a type that is missing from the map costs nothing and scores nothing; all six on the map refuses', () => {
  const g = day((x) => { W(x, 8, 'M', 1); TK(x, 8, 'M', 'wood', 1); });
  refuse(g, 'M', { type: 'build', building: 'recruiter', clearing: 8, wood: { 8: 1 } }, /要付 0 個木頭，你付了 1 個/);
  act(g, 'M', { type: 'build', building: 'recruiter', clearing: 8, wood: {} }); assert.equal(pl(g, 'M').vp, 0); assert.equal(wood(g, 8), 1); assert.equal(g.ts.actionsLeft, 2);
  act(g, 'M', { type: 'build', building: 'sawmill', clearing: 8 }); assert.equal(bt(g, 8, 'M', 'sawmill'), 1, 'wood 省略 = 空表');
  const h = day((x) => { for (const c of [1, 2, 3, 4, 5, 6]) B(x, c, 'M', 'sawmill'); W(x, 8, 'M', 1); TK(x, 8, 'M', 'wood', 4); });
  refuse(h, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 4 } }, /全部蓋在地圖上/);
  refuse(h, 'M', { type: 'build', building: 'castle', clearing: 8, wood: {} }, /鋸木廠、工坊或招募所/);
});
test('6.5.4 I-II build: you must rule the clearing, and it needs an open slot (ruins fill a slot)', () => {
  const g = buildAt('sawmill', 1); W(g, 8, 'E', 3);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1 } }, /統治/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 9, wood: { 8: 1 } }, /統治/); // 空地沒人統治
  W(g, 8, 'E', 1); // M 1 vs E 1：並列，飛鷹王朝統治
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1 } }, /統治/);
  delete g.board[8].warriors.E;
  W(g, 1, 'M', 1); // 1 號只有 1 格，已有鋸木廠
  refuse(g, 'M', { type: 'build', building: 'workshop', clearing: 1, wood: {} }, /空格位/);
  B(g, 10, 'M', 'workshop'); W(g, 10, 'M', 1); // 10 號 2 格 - 廢墟 - 1 棟 = 0
  refuse(g, 'M', { type: 'build', building: 'workshop', clearing: 10, wood: {} }, /空格位/);
  act(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1 } }); assert.equal(bt(g, 8, 'M', 'sawmill'), 1);
  assert.equal(g.ts.actionsLeft, 2);
});
test('6.5.4 II build: wood may come from the chosen clearing and from clearings connected to it through clearings you rule, never through an enemy-ruled one', () => {
  const setup = (rule7) => day((g) => {
    B(g, 1, 'M', 'sawmill'); B(g, 2, 'M', 'sawmill'); // 第 3 棟鋸木廠：花費 2
    W(g, 8, 'M', 1); W(g, 7, 'M', rule7 ? 1 : 1); W(g, 3, 'M', 1);
    if (!rule7) W(g, 7, 'E', 2); // E 統治 7，擋在 8 與 3 之間
    TK(g, 7, 'M', 'wood', 1); TK(g, 3, 'M', 'wood', 1); TK(g, 8, 'M', 'wood', 1); TK(g, 5, 'M', 'wood', 1);
  });
  let g = setup(true); // 8 - 7 - 3 都是 M 統治
  act(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 7: 1, 3: 1 } }); assert.deepEqual([wood(g, 7), wood(g, 3), wood(g, 8)], [0, 0, 1], '鄰近的 7 與隔一站的 3 都能用');
  g = setup(true); refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1, 5: 1 } }, /空地 5 的木頭不能用/); // 5 沒連到
  g = setup(false); // 7 被 E 統治
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1, 7: 1 } }, /空地 7 的木頭不能用/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1, 3: 1 } }, /空地 3 的木頭不能用/);
  g = setup(false); delete g.board[7].warriors.E; W(g, 7, 'E', 1); // 並列 = E 統治，一樣擋住
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1, 3: 1 } }, /空地 3 的木頭不能用/);
  g = setup(true); act(g, 'M', { type: 'build', building: 'sawmill', clearing: 3, wood: { 8: 1, 7: 1 } }); assert.equal(bt(g, 3, 'M', 'sawmill'), 1, '從 3 號蓋，8 與 7 一樣連得到');
});
test('6.5.4 II build: the wood map must be exact: overdrawn, negative, fractional or non-object payments are refused and change nothing', () => {
  const g = buildAt('sawmill', 2); // 第 3 棟：花費 2；8 號有 2 個木頭
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 3, 7: -1 } }, /0 以上/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1.5 } }, /0 以上/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: [8, 8] }, /指定/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: 2 }, /指定/);
  W(g, 7, 'M', 1); refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1, 7: 1 } }, /空地 7 沒有 1 個木頭/);
  refuse(g, 'M', { type: 'build', building: 'sawmill', clearing: 13, wood: { 8: 2 } }, /空地不存在/);
  act(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 2, 7: 0 } }); assert.equal(wood(g, 8), 0);
});
test('6.2.2 / 6.5.4 build: the Marquise may build in the keep clearing, even if she rules it with a single warrior', () => {
  const g = day((x) => { TK(x, 1, 'M', 'keep'); W(x, 1, 'M', 1); W(x, 1, 'E', 0); });
  act(g, 'M', { type: 'build', building: 'recruiter', clearing: 1 }); assert.equal(bt(g, 1, 'M', 'recruiter'), 1); assert.equal(g.board[1].tokens.filter((t) => t.type === 'keep').length, 1, '要塞標記不佔格位');
});
test('6.5.4 wood is real tokens: payment comes out of board[c].tokens, other tokens stay', () => {
  const g = buildAt('sawmill', 1); TK(g, 8, 'M', 'keep'); act(g, 'M', { type: 'build', building: 'sawmill', clearing: 8, wood: { 8: 1 } });
  assert.deepEqual(g.board[8].tokens.map((t) => t.type), ['keep']); assert.equal(R.supply(g, 'M', 'wood'), 8);
});

// ======== 6.5.5 加班 ========
test('6.5.5 overwork: spend a card matching the sawmill clearing (bird is wild) for 1 wood; needs a sawmill there and wood in supply', () => {
  const g = day((x) => { B(x, 8, 'M', 'sawmill'); W(x, 8, 'M', 1); give(x, 'M', 'Anvil'); give(x, 'M', 'Root Tea', 'mouse'); give(x, 'M', 'Birdy Bindle'); B(x, 7, 'M', 'workshop'); });
  const [fox, mouse, bird] = pl(g, 'M').hand;
  refuse(g, 'M', { type: 'overwork', card: mouse.id, clearing: 8 }, /同花色/);
  refuse(g, 'M', { type: 'overwork', card: fox.id, clearing: 7 }, /同花色/); // 7 號是老鼠，且沒有鋸木廠
  refuse(g, 'M', { type: 'overwork', card: mouse.id, clearing: 7 }, /沒有你的鋸木廠/);
  refuse(g, 'M', { type: 'overwork', card: 9999, clearing: 8 }, /沒有這張牌/);
  refuse(g, 'M', { type: 'overwork', card: fox.id, clearing: 0 }, /空地不存在/);
  assert.equal(g.ts.actionsLeft, 3);
  act(g, 'M', { type: 'overwork', card: fox.id, clearing: 8 }); assert.equal(wood(g, 8), 1); assert.equal(g.ts.actionsLeft, 2); assert.ok(g.discard.some((c) => c.id === fox.id)); assert.equal(pl(g, 'M').hand.length, 2);
  act(g, 'M', { type: 'overwork', card: bird.id, clearing: 8 }); assert.equal(wood(g, 8), 2, '鳥牌當狐狸用'); assert.equal(g.ts.actionsLeft, 1);
  const h = day((x) => { B(x, 8, 'M', 'sawmill'); give(x, 'M', 'Anvil'); TK(x, 9, 'M', 'wood', 8); });
  refuse(h, 'M', { type: 'overwork', card: pl(h, 'M').hand[0].id, clearing: 8 }, /沒有木頭/); assert.equal(h.ts.actionsLeft, 3); assert.equal(pl(h, 'M').hand.length, 1);
});

// ======== 6.5 / 4.1 製作只能在行動之前 ========
test('4.1 / 6.5 craft: any number of cards before the first action, each workshop once; the first action ends crafting for good', () => {
  const g = day((x) => { B(x, 2, 'M', 'workshop'); B(x, 2, 'M', 'workshop'); B(x, 5, 'M', 'workshop'); B(x, 8, 'M', 'recruiter'); W(x, 7, 'M', 3); give(x, 'M', 'Root Tea', 'mouse'); give(x, 'M', 'Mouse-in-a-Sack'); give(x, 'M', 'Gently Used Knapsack'); give(x, 'M', 'Anvil'); });
  const [a, b, c, d] = pl(g, 'M').hand;
  act(g, 'M', { type: 'craft', card: a.id, clearings: [2] }); act(g, 'M', { type: 'craft', card: b.id, clearings: [2] }); assert.equal(g.ts.actionsLeft, 3, '製作不花行動'); assert.equal(g.ts.step, 'craft');
  refuse(g, 'M', { type: 'craft', card: c.id, clearings: [2] }, /每個製作點每回合只能用一次/);
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); assert.equal(g.ts.step, 'actions');
  refuse(g, 'M', { type: 'craft', card: d.id, clearings: [5] }, /製作要在行動之前/);
  refuse(g, 'M', { type: 'craft', card: c.id, clearings: [5] }, /製作要在行動之前/);
  assert.equal(pl(g, 'M').items.length, 2);
});
test('4.1 / 6.5 craft: a refused action does not end the craft step, and neither does spending a bird; the test Eyrie turn (no decree step) cannot craft', () => {
  const g = day((x) => { B(x, 2, 'M', 'workshop'); give(x, 'M', 'Root Tea', 'mouse'); give(x, 'M', 'Birdy Bindle'); });
  refuse(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }, /沒有這麼多戰士/); assert.equal(g.ts.step, 'craft');
  act(g, 'M', { type: 'spend-bird', card: pl(g, 'M').hand[1].id }); assert.equal(g.ts.step, 'craft');
  act(g, 'M', { type: 'craft', card: pl(g, 'M').hand[0].id, clearings: [2] }); assert.equal(pl(g, 'M').items.length, 1);
  const e = blank(fresh({ order: ['eyrie', 'marquise'] })); B(e, 7, 'E', 'roost'); start(e); const t = give(e, 'E', 'Root Tea', 'mouse');
  refuse(e, 'E', { type: 'craft', card: t.id, clearings: [7] }, /製作要在執行命令之前/); // 真的 Eyrie（root-eyrie.js）登記了 craft，測試用的 Eyrie 回合沒有 decree-craft 步驟，所以訊息是步驟錯誤而不是陣營錯誤
});

// ======== 6.6 傍晚 ========
test('6.6 evening draw: 1 + uncovered draw bonus for 0..6 recruiters on the map', () => {
  for (let n = 0; n <= 6; n++) {
    const g = blank(fresh()); start(g); for (let i = 0; i < n; i++) B(g, CL[i], 'M', 'recruiter');
    end(g); assert.equal(g.active, 1); assert.equal(pl(g, 'M').hand.length, D.marquiseDraw(n), `${n} 個招募所`); assert.deepEqual(g.pending, []);
  }
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => D.marquiseDraw(n)), [1, 1, 1, 2, 2, 3, 3]);
});
test('6.6 evening: more than 5 cards means a discard decision (owner picks), the turn passes only after it; exactly 5 is fine', () => {
  let g = blank(fresh()); R.draw(g, 'M', 4); start(g); end(g); assert.deepEqual(g.pending, []); assert.equal(pl(g, 'M').hand.length, 5); assert.equal(g.active, 1);
  g = blank(fresh()); R.draw(g, 'M', 5); B(g, 2, 'M', 'recruiter'); B(g, 5, 'M', 'recruiter'); B(g, 9, 'M', 'recruiter'); start(g); end(g); // 5 + 2 = 7
  assert.deepEqual(kinds(g), ['discard']); assert.equal(R.view(g, 'M').pending.n, 2); assert.equal(g.phase, 'evening'); assert.equal(g.active, 0);
  const ids = pl(g, 'M').hand.slice(0, 2).map((c) => c.id);
  refuse(g, 'M', { type: 'discard', cards: [ids[0]] }, /2 張/);
  act(g, 'M', { type: 'discard', cards: ids }); assert.equal(pl(g, 'M').hand.length, 5); assert.equal(g.active, 1); assert.ok(ids.every((id) => g.discard.some((c) => c.id === id)));
});

// ======== 共用持續效果（4.1.3）========
test('Better Burrow Bank: at the start of Birdsong the owner may draw 1, and then the enemy draws 1; declining or autoPlay changes nothing; it comes before the wood', () => {
  let g = blank(fresh()); perm(g, 'M', 'Better Burrow Bank'); B(g, 2, 'M', 'sawmill'); start(g);
  assert.deepEqual(kinds(g), ['burrow-bank']); assert.equal(g.phase, 'birdsong'); assert.equal(wood(g, 2), 0, '木頭排在它後面'); assert.deepEqual(R.view(g, 'M').pending, { who: 'M', kind: 'burrow-bank' });
  act(g, 'M', { type: 'burrow-bank', use: true }); assert.equal(pl(g, 'M').hand.length, 1); assert.equal(pl(g, 'E').hand.length, 1); assert.equal(wood(g, 2), 1); assert.equal(g.phase, 'daylight');
  g = blank(fresh()); perm(g, 'M', 'Better Burrow Bank'); start(g); act(g, 'M', { type: 'burrow-bank', use: false }); assert.deepEqual([pl(g, 'M').hand.length, pl(g, 'E').hand.length], [0, 0]);
  g = blank(fresh()); perm(g, 'M', 'Better Burrow Bank'); start(g); R.autoPlay(g, 'M'); assert.deepEqual([pl(g, 'M').hand.length, pl(g, 'E').hand.length], [0, 0]); assert.equal(g.phase, 'daylight');
  g = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(g, 'E', 'Better Burrow Bank'); start(g); assert.deepEqual(kinds(g), ['burrow-bank'], '兩派共用'); act(g, 'E', { type: 'burrow-bank', use: true }); assert.deepEqual([pl(g, 'M').hand.length, pl(g, 'E').hand.length], [1, 1]);
  g = blank(fresh()); perm(g, 'E', 'Better Burrow Bank'); start(g); assert.deepEqual(g.pending, [], '只有自己的回合才問');
  refuse(blank(fresh()), 'M', { type: 'burrow-bank', use: true }, /未知的動作|現在要先回應|還沒輪到/);
});
test('Command Warren: at the start of Daylight the owner may start a battle for free (no action), crafting stays open; declining is always legal', () => {
  const setup = () => { const g = blank(fresh()); perm(g, 'M', 'Command Warren'); W(g, 8, 'M', 3); W(g, 8, 'E', 2); B(g, 2, 'M', 'workshop'); dice(g, 1, 0); return g; };
  let g = setup(); start(g);
  assert.equal(g.phase, 'daylight'); assert.deepEqual(kinds(g), ['command-warren']); assert.deepEqual(R.view(g, 'M').pending.clearings, [8]); assert.equal(R.view(g, 'E').pending.clearings, undefined);
  refuse(g, 'M', { type: 'command-warren', clearing: 9 }, /沒有戰士/);
  act(g, 'M', { type: 'command-warren', clearing: 8 });
  assert.deepEqual(kinds(g), ['ambush']); assert.ok(R.decoy(g), 'E 沒有伏擊牌：仍然要問，但只能放棄（誘餌）'); assert.deepEqual(clearDecoys(g), ['ambush']);
  assert.equal(g.battle, null); assert.equal(w(g, 8, 'E'), 1, '攻擊方擲 1 → E 少 1 個'); assert.equal(w(g, 8, 'M'), 3, '防守方擲 0'); assert.equal(g.ts.actionsLeft, 3, '不花行動'); assert.equal(g.ts.step, 'craft', '之後還能製作');
  g = setup(); start(g); act(g, 'M', { type: 'command-warren', clearing: null }); assert.equal(w(g, 8, 'E'), 2); assert.equal(g.ts.actionsLeft, 3);
  g = setup(); start(g); R.autoPlay(g, 'M'); assert.deepEqual(g.pending, []); assert.equal(w(g, 8, 'E'), 2);
  g = setup(); delete g.board[8].warriors.E; start(g); assert.deepEqual(g.pending, [], '沒有可打的對象就不問'); assert.equal(g.phase, 'daylight');
  g = setup(); give(g, 'E', 'Ambush', 'fox'); start(g); act(g, 'M', { type: 'command-warren', clearing: 8 }); assert.deepEqual(kinds(g), ['ambush'], '免費戰鬥照樣有伏擊'); assert.equal(g.turn, 1);
  R.autoPlay(g, 'E'); assert.equal(g.battle, null); assert.equal(g.ts.actionsLeft, 3);
});
test('Cobbler: at the start of Evening the owner may take one free move (4.2 rules apply); decline, autoPlay and "no legal move" all pass on without a stop', () => {
  const setup = () => { const g = blank(fresh()); perm(g, 'M', 'Cobbler'); W(g, 8, 'M', 3); W(g, 8, 'E', 0); start(g); return g; };
  let g = setup(); end(g);
  assert.equal(g.phase, 'evening'); assert.deepEqual(kinds(g), ['cobbler']); assert.equal(g.active, 0); assert.ok(R.view(g, 'M').pending.moves.some((m) => m.from === 8 && m.to === 4 && m.max === 3));
  refuse(g, 'M', { type: 'cobbler', from: 8, to: 11, n: 1 }, /相鄰/); refuse(g, 'M', { type: 'cobbler', from: 8, to: 4, n: 4 }, /沒有這麼多/); assert.deepEqual(kinds(g), ['cobbler']);
  act(g, 'M', { type: 'cobbler', from: 8, to: 4, n: 2 }); assert.deepEqual([w(g, 8, 'M'), w(g, 4, 'M')], [1, 2]); assert.equal(g.active, 1); assert.equal(pl(g, 'M').hand.length, 1, '之後照常抽牌');
  g = setup(); end(g); act(g, 'M', { type: 'cobbler', from: null }); assert.equal(w(g, 8, 'M'), 3); assert.equal(g.active, 1);
  g = setup(); end(g); R.autoPlay(g, 'M'); assert.equal(w(g, 8, 'M'), 3); assert.equal(g.active, 1);
  g = blank(fresh()); perm(g, 'M', 'Cobbler'); start(g); end(g); assert.equal(g.active, 1, '沒有戰士可移就不問');
  g = setup(); W(g, 4, 'E', 5); W(g, 8, 'E', 4); end(g); // 8 被 E 統治：沒有任何一步可走？8→4：兩邊都不統治
  assert.equal(g.active, 1, '兩邊都不統治，沒有合法移動');
  g = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(g, 'E', 'Cobbler'); W(g, 8, 'E', 2); start(g); end(g, 'E'); assert.deepEqual(kinds(g), ['cobbler'], '兩派共用'); assert.equal(g.turn, 0);
});
test('Stand and Deliver!: once in Birdsong take a random card from the enemy hand and the enemy scores 1; an empty enemy hand is refused and consumes nothing', () => {
  const g = blank(fresh()); perm(g, 'M', 'Stand and Deliver!'); perm(g, 'M', 'Royal Claim'); W(g, 5, 'M', 1);
  start(g); assert.equal(g.phase, 'birdsong');
  refuse(g, 'M', { type: 'stand-and-deliver' }, /沒有手牌/); assert.equal(g.ts.once.standAndDeliver, undefined);
  const cards = ['Anvil', 'Bake Sale', 'Sword'].map((n) => give(g, 'E', n));
  act(g, 'M', { type: 'stand-and-deliver' });
  assert.equal(pl(g, 'E').hand.length, 2); assert.equal(pl(g, 'M').hand.length, 1); assert.ok(cards.some((c) => c.id === pl(g, 'M').hand[0].id)); assert.equal(pl(g, 'E').vp, 1); assert.equal(g.ts.once.standAndDeliver, true);
  refuse(g, 'M', { type: 'stand-and-deliver' }, /已經用過/); assert.equal(pl(g, 'E').hand.length, 2);
  const h = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(h, 'E', 'Stand and Deliver!'); give(h, 'M', 'Anvil'); start(h); act(h, 'E', { type: 'stand-and-deliver' }); assert.equal(pl(h, 'E').hand.length, 1); assert.equal(pl(h, 'M').vp, 1, '兩派共用');
  const picked = new Set();
  for (let i = 0; i < 60 && picked.size < 3; i++) { const k = blank(fresh()); perm(k, 'M', 'Stand and Deliver!'); const cs = ['Anvil', 'Bake Sale', 'Sword'].map((n) => give(k, 'E', n)); start(k); act(k, 'M', { type: 'stand-and-deliver' }); picked.add(pl(k, 'M').hand[0].id); assert.ok(cs.length === 3); }
  assert.equal(picked.size, 3, '三張都有機會被抽中 = 真的隨機');
});
test('Royal Claim: in Birdsong discard it to score 1 per clearing you rule (tied Eyrie rules, empty clearings do not count); nothing to score is refused', () => {
  const g = blank(fresh()); perm(g, 'M', 'Royal Claim'); perm(g, 'M', 'Stand and Deliver!'); give(g, 'E', 'Anvil'); W(g, 5, 'M', 2); W(g, 6, 'M', 1); B(g, 9, 'M', 'sawmill'); W(g, 8, 'E', 3); W(g, 7, 'M', 1); W(g, 7, 'E', 1);
  start(g); assert.equal(g.phase, 'birdsong');
  act(g, 'M', { type: 'royal-claim' }); assert.equal(pl(g, 'M').vp, 3, '5、6、9（8 是 E 的、7 平手給 E）');
  assert.ok(!pl(g, 'M').persistent.some((c) => c.name === 'Royal Claim')); assert.ok(g.discard.some((c) => c.name === 'Royal Claim'));
  refuse(g, 'M', { type: 'royal-claim' }, /沒有 Royal Claim/);
  const h = blank(fresh()); perm(h, 'M', 'Royal Claim'); perm(h, 'M', 'Stand and Deliver!'); give(h, 'E', 'Anvil'); start(h); refuse(h, 'M', { type: 'royal-claim' }, /沒有統治/); assert.ok(pl(h, 'M').persistent.some((c) => c.name === 'Royal Claim'), '沒領到就不丟');
  const e = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(e, 'E', 'Royal Claim'); B(e, 3, 'E', 'roost'); W(e, 5, 'E', 1); W(e, 5, 'M', 1); start(e); act(e, 'E', { type: 'royal-claim' }); assert.equal(pl(e, 'E').vp, 2, 'Eyrie 平手也統治');
  const w30 = blank(fresh()); perm(w30, 'M', 'Royal Claim'); W(w30, 5, 'M', 1); pl(w30, 'M').vp = 29; start(w30); act(w30, 'M', { type: 'royal-claim' }); assert.equal(w30.status, 'over'); assert.deepEqual(w30.winners, ['M']);
});
test('Tax Collector: once in Daylight remove one of your own warriors from the map to draw 1; the Marquise may then use Field Hospitals for it (6.2.3 read literally)', () => {
  const setup = () => { const g = blank(fresh()); perm(g, 'M', 'Tax Collector'); TK(g, 1, 'M', 'keep'); W(g, 8, 'M', 2); start(g); return g; };
  let g = setup(); const anvil = give(g, 'M', 'Anvil'); onTop(g, 'Root Tea', 'mouse');
  refuse(g, 'M', { type: 'tax-collector', clearing: 9 }, /沒有你的戰士/); refuse(g, 'M', { type: 'tax-collector', clearing: 0 }, /空地不存在/);
  act(g, 'M', { type: 'tax-collector', clearing: 8 });
  assert.equal(w(g, 8, 'M'), 1); assert.equal(pl(g, 'M').hand.length, 2); assert.deepEqual(kinds(g), ['field-hospital'], '自己移除也是移除'); assert.deepEqual(R.view(g, 'M').pending.cards, [anvil.id], '8 號是狐狸空地：只有狐狸牌（老鼠牌不行）');
  act(g, 'M', { type: 'field-hospital', card: anvil.id }); assert.equal(w(g, 1, 'M'), 1); assert.equal(pl(g, 'M').hand.length, 1); assert.equal(g.ts.actionsLeft, 3, '免費，不花行動');
  refuse(g, 'M', { type: 'tax-collector', clearing: 8 }, /已經用過/);
  g = setup(); onTop(g, 'Root Tea', 'mouse'); act(g, 'M', { type: 'tax-collector', clearing: 8 }); assert.deepEqual(kinds(g), ['field-hospital'], '沒有可花的牌：仍然要問（不然「有沒有被問」就洩漏手牌）'); assert.ok(R.decoy(g)); assert.deepEqual(R.view(g, 'M').pending.cards, []); assert.deepEqual(clearDecoys(g), ['field-hospital']); assert.equal(w(g, 1, 'M'), 0, '放棄誘餌：沒有戰士被放回'); assert.equal(pl(g, 'M').hand.length, 1);
  g = setup(); onTop(g, 'Anvil'); act(g, 'M', { type: 'tax-collector', clearing: 8 }); assert.deepEqual(kinds(g), ['field-hospital'], '剛抽到的牌也可以拿來付野戰醫院（抽牌在移除之後，6.2.3 沒限制花哪張）');
  g = setup(); give(g, 'M', 'Anvil'); onTop(g, 'Root Tea', 'mouse'); act(g, 'M', { type: 'tax-collector', clearing: 8 }); act(g, 'M', { type: 'field-hospital', card: null }); assert.equal(w(g, 1, 'M'), 0);
  g = setup(); g.board[1].tokens = []; give(g, 'M', 'Anvil'); onTop(g, 'Foxfolk Steel'); act(g, 'M', { type: 'tax-collector', clearing: 8 }); assert.deepEqual(g.pending, [], '要塞已移除：不問');
  g = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(g, 'E', 'Tax Collector'); W(g, 8, 'E', 1); TK(g, 1, 'M', 'keep'); give(g, 'M', 'Anvil'); start(g); onTop(g, 'Foxfolk Steel');
  act(g, 'E', { type: 'tax-collector', clearing: 8 }); assert.equal(w(g, 8, 'E'), 0); assert.equal(pl(g, 'E').hand.length, 1); assert.deepEqual(g.pending, [], 'Eyrie 移除自己的戰士不會觸發貓咪貴族的野戰醫院');
  g = setup(); W(g, 8, 'M', 5); onTop(g, 'Root Tea', 'mouse'); act(g, 'M', { type: 'tax-collector', clearing: 8 }); assert.equal(w(g, 8, 'M'), 4); assert.equal(g.ts.once.taxCollector, true);
  const nope = blank(fresh()); start(nope); W(nope, 8, 'M', 1); refuse(nope, 'M', { type: 'tax-collector', clearing: 8 }, /你沒有 Tax Collector/);
});
test('Codebreakers: once in Daylight look at the enemy hand; the result is private to the owner, cleared at the end of the turn, and never in the other player\'s view', () => {
  const g = blank(fresh()); perm(g, 'M', 'Codebreakers'); const [a, b] = ['Foxfolk Steel', 'Mouse-in-a-Sack'].map((n) => give(g, 'E', n)); start(g);
  assert.equal(R.view(g, 'M').peek, undefined);
  act(g, 'M', { type: 'codebreakers' });
  assert.deepEqual(pl(g, 'M').peek.cards.map((c) => c.name), ['Foxfolk Steel', 'Mouse-in-a-Sack']); assert.equal(pl(g, 'M').peek.of, 'E');
  const mv = R.view(g, 'M'), ev = R.view(g, 'E');
  assert.deepEqual(mv.peek.cards.map((c) => c.name), [a.name, b.name]);
  const noOwnHand = (v) => JSON.stringify({ ...v, hand: undefined }); // E 自己的手牌當然在 E 的 view 裡；其餘任何地方都不能帶出牌名或 peek
  for (const n of ['Foxfolk Steel', 'Mouse-in-a-Sack', 'peek']) assert.ok(!noOwnHand(ev).includes(n), `E 的 view（扣掉自己的手牌）不該含 ${n}`);
  assert.ok(!('peek' in ev));
  assert.ok(!JSON.stringify(mv.players.find((p) => p.id === 'M')).includes('Foxfolk'), 'players 公開欄位裡也不能有 peek');
  assert.ok(!('peek' in mv.players.find((p) => p.id === 'M')), 'pub() 過濾掉 peek');
  assert.ok(!JSON.stringify(R.view(g, 'nobody')).includes('Foxfolk'));
  refuse(g, 'M', { type: 'codebreakers' }, /已經用過/);
  end(g); end(g, 'E');
  assert.equal(pl(g, 'M').peek, undefined, '回合結束就清掉'); assert.equal(R.view(g, 'M').peek, undefined);
  const e = blank(fresh({ order: ['eyrie', 'marquise'] })); perm(e, 'E', 'Codebreakers'); give(e, 'M', 'Anvil'); start(e); act(e, 'E', { type: 'codebreakers' });
  assert.deepEqual(R.view(e, 'E').peek.cards.map((c) => c.name), ['Anvil']); assert.ok(!('peek' in R.view(e, 'M'))); assert.ok(!noOwnHand(R.view(e, 'M')).includes('peek')); assert.ok(!JSON.stringify(R.view(e, 'E').players).includes('Anvil'), '兩派共用；Anvil 只在 peek 裡');
});

// ======== view / 隱私 ========
test('view: ts is public turn info (phase, step, actionsLeft, marchLeft, recruited, once); core view.turn stays the decider id; hands stay hidden', () => {
  const g = day((x) => { give(x, 'E', 'Anvil'); give(x, 'M', 'Sword'); W(x, 7, 'M', 2); });
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 });
  for (const pid of ['M', 'E', 'nobody']) {
    const v = R.view(g, pid);
    assert.deepEqual(v.ts, { phase: 'daylight', seat: 0, step: 'actions', once: {}, actionsLeft: 2, marchLeft: 1, recruited: false });
    assert.equal(v.turn, 'M'); assert.equal(v.active, 'M'); assert.equal(v.phase, 'daylight');
    for (const q of v.players) assert.ok(!('hand' in q) && !('peek' in q), '玩家欄位沒有手牌或 peek');
    JSON.stringify(v);
  }
  assert.ok(!JSON.stringify(R.view(g, 'M')).includes('Anvil')); assert.ok(!JSON.stringify(R.view(g, 'E')).includes('Sword'));
  R.view(g, 'M').ts.once.x = 1; assert.deepEqual(g.ts.once, {}, 'view 是複本，改它不影響遊戲');
  assert.equal(R.view(R.create([PS.marquise, PS.eyrie]), 'M').ts, null, '開局設定中沒有回合狀態');
});
test('view: the opponent hand never leaks across a whole scripted game, including peeks, stolen cards and pendings', () => {
  const g = blank(fresh()); perm(g, 'M', 'Codebreakers'); perm(g, 'E', 'Codebreakers'); perm(g, 'M', 'Stand and Deliver!');
  const secret = ['Foxfolk Steel', 'Bake Sale', 'Arms Trader'].map((n) => give(g, 'E', n)); give(g, 'M', 'Sword');
  start(g); act(g, 'M', { type: 'stand-and-deliver' }); // 偷走一張：E 的 view 不能多出 M 手上的牌名
  const names = (v) => JSON.stringify({ ...v, hand: undefined, peek: undefined, discard: undefined });
  const stolen = pl(g, 'M').hand.find((c) => secret.some((s) => s.id === c.id));
  assert.ok(!names(R.view(g, 'E')).includes(stolen.name) || pl(g, 'E').hand.length === 3, '偷走的牌不在 E 手上，E 的 view（扣掉自己的手牌）不該再出現它');
  assert.ok(!names(R.view(g, 'E')).includes('Sword'));
  act(g, 'M', { type: 'codebreakers' });
  const ev = JSON.stringify(R.view(g, 'E')); assert.ok(!ev.includes('Sword'), 'E 看不到 M 的手牌'); assert.ok(!ev.includes('"peek"'));
  const mv = R.view(g, 'M'); assert.equal(mv.players.find((p) => p.id === 'E').handCount, 2); assert.ok(!JSON.stringify(mv.players).includes('Bake Sale'));
});

// ======== 完整一回合（腳本）========
test('scripted: setup via autoPlay, then a full Marquise turn (wood, craft, build, march, recruit, end), her evening, and the Eyrie stub turn; VP, board and hands asserted', () => {
  const g = R.create([PS.marquise, PS.eyrie]);
  act(g, 'M', { type: 'setup-keep', clearing: 1 }); R.autoPlay(g, 'M'); act(g, 'E', { type: 'setup-leader', leader: 'builder' });
  assert.deepEqual([bt(g, 1, 'M', 'sawmill'), bt(g, 5, 'M', 'workshop'), bt(g, 5, 'M', 'recruiter')], [1, 1, 1], 'autoPlay 的起始建築：鋸木廠在要塞 1，工坊與招募所在 5');
  assert.equal(g.phase, 'daylight'); assert.equal(wood(g, 1), 1, '鳥鳴自動放 1 個木頭'); assert.equal(g.active, 0); assert.equal(pl(g, 'M').hand.length, 3);
  const m = pl(g, 'M'), e0 = pl(g, 'E'); g.deck.push(...m.hand.splice(0), ...e0.hand.splice(0)); g.deck.sort((x, y) => x.id - y.id); const visit = give(g, 'M', 'A Visit to Friends'); // 手牌換成確定的一張：兔子花色的道具，5 號是兔子空地
  act(g, 'M', { type: 'craft', card: visit.id, clearings: [5] });
  assert.deepEqual(m.items, ['boot']); assert.equal(m.vp, 1); assert.equal(m.hand.length, 0); assert.equal(g.ts.actionsLeft, 3);
  act(g, 'M', { type: 'build', building: 'sawmill', clearing: 9, wood: { 1: 1 } }); // 第 2 棟鋸木廠：花費 1，從相鄰且統治的 1 號拿；得 1 分；9 號有 M 的 1 個戰士
  assert.equal(m.vp, 2); assert.equal(bt(g, 9, 'M', 'sawmill'), 1); assert.equal(wood(g, 1), 0); assert.equal(g.ts.actionsLeft, 2); assert.equal(g.ts.step, 'actions');
  act(g, 'M', { type: 'march', from: 4, to: 8, n: 1 }); assert.deepEqual([w(g, 4, 'M'), w(g, 8, 'M')], [0, 2]); assert.equal(g.ts.actionsLeft, 1); assert.equal(g.ts.marchLeft, 1);
  act(g, 'M', { type: 'recruit' }); assert.equal(w(g, 5, 'M'), 2); assert.equal(g.ts.actionsLeft, 0); assert.equal(g.ts.marchLeft, 0);
  end(g);
  assert.equal(m.hand.length, 1, '傍晚：1 個招募所在地圖上，抽 1 張'); assert.equal(g.active, 1); assert.equal(g.phase, 'daylight'); assert.equal(g.turn, 1);
  // 飛鷹王朝的 stub 回合：什麼戰略動作都不能做，只能結束；傍晚 1 個棲木 = 0 分、抽 1 張
  const e = pl(g, 'E'), eHand = e.hand.length;
  refuse(g, 'E', { type: 'march', from: 3, to: 6, n: 1 }, /不能做這個動作/); refuse(g, 'E', { type: 'recruit' }, /不能做這個動作/);
  end(g, 'E');
  assert.equal(g.active, 0); assert.equal(e.hand.length, eHand + 1); assert.equal(e.vp, 0); assert.equal(m.vp, 2);
  assert.equal(g.phase, 'daylight'); assert.deepEqual([wood(g, 1), wood(g, 9)], [1, 1], '第二回合鳥鳴：兩間鋸木廠各放 1 個'); assert.equal(g.ts.actionsLeft, 3); assert.equal(g.ts.step, 'craft');
});

// ======== 邊界：玩家送來的垃圾資料 ========
test('boundary: junk clearing ids, cards and payloads are user errors that change nothing (never a TypeError)', () => {
  const g = day((x) => { W(x, 7, 'M', 3); B(x, 8, 'M', 'sawmill'); B(x, 2, 'M', 'workshop'); perm(x, 'M', 'Tax Collector'); give(x, 'M', 'Anvil'); });
  const junk = ['length', '8', 1.5, null, undefined, 0, 13, -1, {}, [8]];
  for (const c of junk) {
    for (const a of [{ type: 'battle', clearing: c }, { type: 'march', from: c, to: 3, n: 1 }, { type: 'march', from: 7, to: c, n: 1 }, { type: 'build', building: 'sawmill', clearing: c, wood: {} }, { type: 'overwork', card: pl(g, 'M').hand[0].id, clearing: c }, { type: 'tax-collector', clearing: c }, { type: 'craft', card: pl(g, 'M').hand[0].id, clearings: [c] }]) refuse(g, 'M', a, /./);
  }
  for (const a of [{ type: 'march', from: 7, to: 3, n: 'x' }, { type: 'march', from: 7, to: 3 }, { type: 'build', clearing: 8 }, { type: 'build', building: 'sawmill', clearing: 8, wood: null }, { type: 'craft', card: 'x', clearings: 'y' }, { type: 'overwork' }, { type: 'spend-bird' }, { type: '__proto__' }, { type: 'constructor' }, {}, null]) refuse(g, 'M', a, /./);
  assert.equal(g.ts.actionsLeft, 3);
  const h = blank(fresh()); perm(h, 'M', 'Cobbler'); W(h, 8, 'M', 2); start(h); end(h);
  for (const c of junk.filter((x) => x != null)) refuse(h, 'M', { type: 'cobbler', from: c, to: 4, n: 1 }, /./); // from: null / undefined 是放棄
});

// ======== 骨架：autoPlay、turnNo、leave ========
test('1.5 every successful free action bumps turnNo (the server timer restarts per action); a refused one does not', () => {
  const g = day((x) => { W(x, 7, 'M', 3); });
  const a = g.turnNo; refuse(g, 'M', { type: 'march', from: 7, to: 11, n: 1 }, /相鄰/); assert.equal(g.turnNo, a);
  act(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }); assert.ok(g.turnNo > a);
  const b = g.turnNo; act(g, 'M', { type: 'march', from: 3, to: 6, n: 1 }); assert.ok(g.turnNo > b);
});
test('autoPlay: answers its own pending, otherwise ends the active player\'s phase; other players, finished games and foreign pendings are no-ops; it never throws', () => {
  let g = day((x) => { W(x, 7, 'M', 3); });
  const before = snap(g); R.autoPlay(g, 'E'); assert.equal(snap(g), before, '不是他的回合：什麼都不做');
  R.autoPlay(g, 'M'); assert.equal(g.active, 1); assert.equal(g.phase, 'daylight', '白天直接結束，傍晚自己跑完');
  g = blank(fresh()); perm(g, 'M', 'Royal Claim'); W(g, 5, 'M', 1); start(g); assert.equal(g.phase, 'birdsong'); R.autoPlay(g, 'M'); assert.equal(g.phase, 'daylight'); assert.equal(pl(g, 'M').vp, 0, '不領 Royal Claim（放棄選用效果）');
  g = blank(fresh()); W(g, 8, 'M', 2); W(g, 8, 'E', 1); give(g, 'E', 'Ambush', 'fox'); start(g); act(g, 'M', { type: 'battle', clearing: 8 });
  const mid = snap(g); R.autoPlay(g, 'M'); assert.equal(snap(g), mid, '待決定是 E 的：M 的 autoPlay 不動'); R.autoPlay(g, 'E'); assert.equal(g.battle, null);
  R.autoPlay(g, 'nobody'); g.status = 'over'; R.autoPlay(g, 'M'); R.autoPlay(g, 'E');
  g = R.create([PS.marquise, PS.eyrie]); const s0 = snap(g); R.autoPlay(g, 'E'); assert.equal(snap(g), s0, '開局設定中輪不到他');
});
test('autoPlay alone can run a whole game from create() forward: setup, then turn after turn for both seats, without an exception', () => {
  for (const order of [['marquise', 'eyrie'], ['eyrie', 'marquise']]) {
    const g = R.create(order.map((f) => PS[f])); let turns = 0, ts0 = null;
    for (let i = 0; i < 400 && g.status === 'play'; i++) {
      R.autoPlay(g, g.players[g.turn].id);
      if (g.ts && g.ts !== ts0) { ts0 = g.ts; turns++; }
      assert.ok(g.players[g.turn]);
    }
    assert.ok(turns > 100, `autoPlay 只走了 ${turns} 個回合`); assert.equal(g.status, 'play');
    assert.ok(g.players.every((p) => p.hand.length <= 5 + 3), '手牌上限有在運作');
  }
});
test('1.5 leave: the active player quitting does not throw or loop; the game stays readable', () => {
  const g = day(); assert.equal(R.leave(g, 'M'), 1); R.settle(g); assert.ok(R.view(g, 'E')); R.autoPlay(g, 'M'); R.autoPlay(g, 'E');
});

// ======== plug-in 契約 ========
test('plug-in: a faction turn replaces another through T.turn / T.act / T.idle with no edit to the skeleton or the Marquise module, and a whole turn plays on', () => {
  const real = R; R = loadFresh({}); // 全新的一份引擎（登記不會漏到別的測試），而且裝的是真的 Eyrie 回合
  const T = R.T, stub = T.turns.eyrie, log = []; let resolved = 0, autoOn = false;
  try {
    T.turn('eyrie', { // 一個迷你的「詔令」：鳥鳴加牌 → 白天按 decree-go 逐張決議 → 傍晚抽 2 張
      ts: () => ({ decree: [] }),
      enter: {
        birdsong(g) { log.push('birdsong'); g.ts.step = 'decree-add'; },
        daylight(g) { log.push('daylight'); g.ts.step = 'decree'; },
        evening(g, p) { log.push('evening'); R.draw(g, p.id, 2); },
      },
      auto(g) { if (!autoOn || g.ts.step !== 'decree-add') return false; g.ts.decree.push(0); g.ts.step = 'free'; return true; }, // 超時代打的派系掛鉤：替玩家補上必做的詔令
      drive(g, p) {
        if (g.ts.step === 'resolving') { R.ask(g, p.id, 'decree-resolve'); g.ts.step = 'resolved'; return true; }
        if (g.ts.step === 'resolved') { T.endPhase(g); return true; }
        return false;
      },
    });
    T.idle.add('decree');
    T.act('decree-add', { phase: 'birdsong', steps: ['decree-add'], faction: 'eyrie' }, (g, p, a) => { g.ts.decree.push(a.card); g.ts.step = 'free'; });
    T.act('decree-go', { phase: 'daylight', steps: ['decree'], faction: 'eyrie' }, (g) => { g.ts.step = 'resolving'; });
    T.act('craft', { phase: 'daylight', steps: ['decree'], faction: 'eyrie' }, (g, p, a) => R.craft(g, p.id, a.card, a.clearings)); // 同名動作：貓咪貴族的 craft 照舊，Eyrie 用自己登記的
    R.PENDING['decree-resolve'] = { respond() { resolved++; }, auto: () => ({ type: 'decree-resolve' }) };
    const g = blank(fresh({ order: ['eyrie', 'marquise'] })); log.length = 0; start(g); // fresh() 已經用新登記開過第一個回合，記錄清掉重來
    assert.equal(g.phase, 'birdsong'); assert.equal(g.ts.step, 'decree-add'); assert.deepEqual(g.ts.decree, []);
    refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/); refuse(g, 'E', { type: 'decree-go' }, /現在不是白天|現在不能這樣做/); refuse(g, 'M', { type: 'decree-add', card: 1 }, /還沒輪到/);
    act(g, 'E', { type: 'decree-add', card: 7 }); assert.deepEqual(g.ts.decree, [7]); assert.equal(g.phase, 'daylight', '骨架的 free 步驟：沒有選用效果就進白天');
    assert.equal(g.ts.step, 'decree'); refuse(g, 'E', { type: 'decree-add', card: 7 }, /現在不是鳥鳴/);
    B(g, 7, 'E', 'roost'); const tea = give(g, 'E', 'Root Tea', 'mouse'); act(g, 'E', { type: 'craft', card: tea.id, clearings: [7] }); assert.deepEqual(pl(g, 'E').items, ['tea'], '同名的 craft 登記給 Eyrie（7 號是老鼠）');
    act(g, 'E', { type: 'decree-go' }); assert.deepEqual(kinds(g), ['decree-resolve']); assert.equal(g.turn, 0); act(g, 'E', { type: 'decree-resolve' });
    assert.equal(resolved, 1); assert.equal(g.active, 1, '傍晚自己跑完，換貓咪貴族');
    assert.equal(pl(g, 'E').hand.length, 2); assert.deepEqual(log, ['birdsong', 'daylight', 'evening']); assert.equal(g.ts.actionsLeft, 3, '換成貓咪貴族的回合');
    end(g); assert.equal(g.active, 0); assert.equal(g.ts.step, 'decree-add', '下一個 Eyrie 回合重建 ts');
    const hand = pl(g, 'E').hand.length; R.autoPlay(g, 'E'); assert.equal(g.phase, 'daylight', 'end-phase 被拒絕時，autoPlay 硬推進下一階段，計時器推得動'); assert.equal(pl(g, 'E').hand.length, hand);
    act(g, 'E', { type: 'decree-go' }); R.autoPlay(g, 'E'); assert.equal(g.pending.length, 0); assert.equal(g.active, 1);
    end(g); autoOn = true; R.autoPlay(g, 'E'); assert.deepEqual(g.ts.decree, [0], 'auto 掛鉤替他做了必做的步驟'); assert.equal(g.phase, 'daylight');
    assert.equal(T.turns.eyrie === stub, false); assert.ok(T.turns.marquise, '貓咪貴族的登記沒被動到');
    T.turn('eyrie', stub); // 契約：登記一行，換回去也一行
    const back = blank(fresh({ order: ['eyrie', 'marquise'] })); start(back); assert.equal(back.ts.step, 'decree-add', '換回原本的登記（真的 Eyrie：鳥鳴先加命令）');
  } finally { R = real; }
});

// ======== 3 到 4 人：派系分配、設定順序、對象選擇、支配卡、離開（單元 M1）========
// 正式的 FACTIONS 只有貓與鷹，多人局用 root-testkit.js 的假派系 test-a / test-b（鳥歌自動過、傍晚抽 1 張）。這個檔的 Eyrie 是只有傍晚的 stub（真的 Eyrie 在 root-eyrie.test.js）。每個測試用 multi() 包起來，結束一定還原
const kit = require('./root-testkit');
const POOL = { M: { id: 'M', name: '貓', faction: 'marquise' }, E: { id: 'E', name: '鳥', faction: 'eyrie' }, A: { id: 'A', name: '甲', faction: 'test-a' }, B: { id: 'B', name: '乙', faction: 'test-b' } };
function multi(fn) { const undo = kit.register(R); try { return fn(); } finally { undo(); } }
// n 人局（貓、鳥、test-a、test-b 取前 n 個，或 order 指定），開局設定跑完，進第一個回合
function game(n, { keep = 1, order, leader = 'builder' } = {}) {
  const g = R.create((order ?? ['M', 'E', 'A', 'B'].slice(0, n)).map((i) => POOL[i]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep }); R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  return g;
}
// 乾淨盤面的 n 人局（所有牌回牌堆），座位 o.seat（預設 0）開始一個新回合，停在第一個停點
const dayN = (n, setup = () => {}, o = {}) => { const g = blank(game(n, o)); g.availableDominance = []; start(g, o.seat ?? 0); setup(g); return g; };
const cardsOf = (g) => [...g.deck, ...g.discard, ...g.availableDominance, ...g.players.flatMap((p) => [...p.hand, ...p.persistent, ...(p.dominance ? [p.dominance] : []), ...(p.decree ? Object.values(p.decree).flat().filter((c) => !c.vizier) : [])])]; // Loyal Vizier（id 50、51）在命令表上，不算在 50 / 54 張裡
function dom(g, pid, suit) { const i = g.deck.findIndex((c) => c.kind === 'dominance' && c.suit === suit); assert.ok(i >= 0, `牌堆沒有 ${suit} 支配卡`); const [c] = g.deck.splice(i, 1); pl(g, pid).hand.push(c); return c; }
const availDom = (g, suit) => { g.availableDominance.push(...g.deck.splice(g.deck.findIndex((c) => c.kind === 'dominance' && c.suit === suit), 1)); return g.availableDominance.at(-1); };
const view = (g, pid) => R.view(g, pid);
const fought = (g, aName, dName) => g.log.some((l) => l === `${aName} 在空地 ${l.match(/空地 (\d+)/)?.[1]} 對 ${dName} 發動戰鬥`); // 戰鬥打的是誰（看公開的 log，不看會自己打完的 g.battle）
const dominated = (g) => g.discard.filter((c) => c.kind === 'dominance').length;

// ---- 5.1 建立 ----
test('5.1.1 create: 2 to 4 players; fewer or more is refused; missing factions are filled from the unused ones and never duplicated', () => multi(() => {
  userErr(() => R.create([{ id: 'x', name: 'x' }]), /至少要 2 位/); userErr(() => R.create([1, 2, 3, 4, 5].map((i) => ({ id: 'p' + i, name: 'p' + i }))), /最多 4 位/);
  userErr(() => R.create([PS.marquise, PS.marquise]), /不同/); userErr(() => R.create([{ id: 'x', name: 'x', faction: 'nope' }, PS.eyrie]), /未知/);
  for (let i = 0; i < 30; i++) {
    const g = R.create([{ id: 'a', name: 'a', faction: 'test-b' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' }, { id: 'd', name: 'd' }]);
    assert.deepEqual(g.players.map((p) => p.faction).sort(), ['eyrie', 'marquise', 'test-a', 'test-b']); assert.equal(g.players[0].faction, 'test-b', '指定的保留');
  }
  assert.equal(new Set(R.create([{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' }]).players.map((p) => p.faction)).size, 3);
}));
test('5.1.1 create: with only the two real factions registered, a 3- or 4-player game is refused with a message that names the shortage', () => {
  userErr(() => R.create([PS.marquise, PS.eyrie, { id: 'x', name: 'x' }]), /陣營不夠/);
  userErr(() => R.create([{ id: 'a', name: 'a' }, { id: 'b', name: 'b' }, { id: 'c', name: 'c' }, { id: 'd', name: 'd' }]), /陣營不夠/);
});
test('5.1.3 the deck: 2 players = 50 cards with no dominance; 3 or 4 players = 54 with the four dominance cards; every player draws 3', () => multi(() => {
  const two = fresh(), three = game(3), four = game(4);
  for (const [g, total] of [[two, 50], [three, 54], [four, 54]]) { assert.equal(cardsOf(g).length, total); assert.equal(new Set(cardsOf(g).map((c) => c.id)).size, total); assert.ok(g.players.every((p) => p.hand.length === 3)); }
  assert.equal(cardsOf(two).filter((c) => c.kind === 'dominance').length, 0, '2 人局沒有支配卡'); assert.deepEqual(cardsOf(three).filter((c) => c.kind === 'dominance').map((c) => c.suit).sort(), ['bird', 'bunny', 'fox', 'mouse']);
  assert.deepEqual(three.availableDominance, []); assert.deepEqual(view(three, 'M').availableDominance, []);
}));
test('5.1.7 setup order is data-driven: setupOrder decides who sets up first in any seat order; the 2-player log text is unchanged', () => multi(() => {
  for (const order of [['M', 'E', 'A', 'B'], ['B', 'A', 'E', 'M'], ['A', 'M', 'B', 'E']]) {
    const g = R.create(order.map((i) => POOL[i])); assert.deepEqual(g.pending.map((p) => [p.kind, p.who]), [['setup-keep', 'M']], `${order}：貓先（setupOrder 1）`);
    R.act(g, 'M', { type: 'setup-keep', clearing: 2 }); R.autoPlay(g, 'M');
    assert.deepEqual(g.pending.map((p) => [p.kind, p.who]), [['setup-leader', 'E']], '鳥第二，棲木放在要塞對角 4'); assert.equal(w(g, 4, 'E'), 6); assert.equal(g.phase, 'setup', '領袖還沒選，設定沒完');
    R.act(g, 'E', { type: 'setup-leader', leader: 'despot' });
    assert.equal(g.active, 0, '座位 0 先手'); assert.equal(g.ts.seat, 0); assert.equal(g.status, 'play'); assert.notEqual(g.phase, 'setup');
    assert.deepEqual(g.log.slice(-2), ['貓 放好了起始建築；鳥 在空地 4 放下棲木與 6 個戰士', '鳥 選擇了領袖 Despot，遊戲開始']);
  }
  const two = fresh({ keep: 1 }); assert.deepEqual(two.log.slice(-2), ['貓 放好了起始建築；鳥 在空地 3 放下棲木與 6 個戰士', '鳥 選擇了領袖 Builder，遊戲開始'], '跟 2 人局以前一字不差（要塞 1 的對角是 3）');
}));
test('7.3.2 the Eyrie without the Marquise (no keep) picks the corner for its roost and 6 warriors; autoPlay takes the first corner', () => multi(() => {
  const g = R.create([POOL.E, POOL.A, POOL.B]);
  assert.deepEqual(g.pending.map((p) => [p.kind, p.who]), [['setup-corner', 'E']]); assert.deepEqual(view(g, 'E').pending.corners, [1, 2, 3, 4]);
  refuse(g, 'E', { type: 'setup-corner', clearing: 6 }, /四個角落/); R.act(g, 'E', { type: 'setup-corner', clearing: 2 });
  assert.equal(w(g, 2, 'E'), 6); assert.deepEqual(kinds(g), ['setup-leader']); R.act(g, 'E', { type: 'setup-leader', leader: 'builder' }); assert.equal(g.status, 'play'); assert.equal(g.active, 0);
  const h = R.create([POOL.E, POOL.A]); R.autoPlay(h, 'E'); assert.equal(w(h, 1, 'E'), 6); assert.equal(h.pending[0].kind, 'setup-leader');
}));

// ---- 選對象（方案 B）----
test('target: pickTarget — one candidate may be omitted, several need a choice, a given one must be on the list, none is an error', () => {
  const T = R.T;
  assert.equal(T.pickTarget(undefined, ['x']), 'x'); assert.equal(T.pickTarget('x', ['x']), 'x'); assert.equal(T.pickTarget('y', ['x', 'y']), 'y');
  userErr(() => T.pickTarget(undefined, ['x', 'y']), /請選擇對象/); userErr(() => T.pickTarget('z', ['x', 'y']), /不能選/); userErr(() => T.pickTarget('z', ['x']), /不能選/); userErr(() => T.pickTarget(undefined, []), /沒有合法/);
  assert.equal(T.targetWhy(null, ['x']), null); assert.match(T.targetWhy(null, ['x', 'y']), /請選擇對象/);
});
test('target: Marquise battle with two enemies in the clearing needs a target; a wrong one changes nothing; the right one fights that enemy; one enemy may be omitted', () => multi(() => {
  const set = (x) => { W(x, 8, 'M', 4); W(x, 8, 'E', 2); W(x, 8, 'A', 2); W(x, 5, 'M', 2); W(x, 5, 'E', 1); dice(x, 0, 0); }, g = dayN(3, set);
  refuse(g, 'M', { type: 'battle', clearing: 8 }, /請選擇對象/); assert.equal(g.ts.actionsLeft, 3, '沒給對象不扣行動');
  refuse(g, 'M', { type: 'battle', clearing: 8, target: 'M' }, /不能選/); refuse(g, 'M', { type: 'battle', clearing: 8, target: 'nobody' }, /不能選/); refuse(g, 'M', { type: 'battle', clearing: 5, target: 'A' }, /不能選/); // A 在 5 號沒有棋子
  act(g, 'M', { type: 'battle', clearing: 8, target: 'A' }); assert.equal(g.battle.defender, 'A', '打的是 A，不是 E'); assert.ok(fought(g, '貓', '甲')); assert.equal(g.ts.actionsLeft, 2);
  const h = dayN(3, set); act(h, 'M', { type: 'battle', clearing: 5 }); assert.equal(h.battle.defender, 'E', '這個空地只有一位敵人：可省略');
}));
test('target: a battle with nobody to hit still reports the original errors (no warriors / no pieces), not a target error', () => multi(() => {
  const g = dayN(3, (x) => { W(x, 8, 'M', 2); W(x, 9, 'E', 2); });
  refuse(g, 'M', { type: 'battle', clearing: 8 }, /沒有任何棋子/); refuse(g, 'M', { type: 'battle', clearing: 9 }, /沒有戰士/); refuse(g, 'M', { type: 'battle', clearing: 8, target: 'E' }, /沒有任何棋子/);
}));
test('target: a player who left is not a legal target (and a lone remaining enemy may be omitted again)', () => multi(() => {
  const g = dayN(3, (x) => { W(x, 8, 'M', 4); W(x, 8, 'E', 2); W(x, 8, 'A', 2); dice(x, 0, 0); });
  assert.deepEqual(R.T.foesAt(g, 'M', 8).sort(), ['A', 'E']); R.leave(g, 'A'); assert.deepEqual(R.T.foesAt(g, 'M', 8), ['E']);
  refuse(g, 'M', { type: 'battle', clearing: 8, target: 'A' }, /不能選/); act(g, 'M', { type: 'battle', clearing: 8 }); assert.equal(g.battle.defender, 'E');
}));
test('target: Command Warren in a clearing with two enemies needs a target; the view lists targets per clearing only when there is a choice, and only to its owner', () => multi(() => {
  const g = blank(game(3)); perm(g, 'M', 'Command Warren'); W(g, 8, 'M', 3); W(g, 8, 'E', 1); W(g, 8, 'A', 1); W(g, 5, 'M', 1); W(g, 5, 'E', 1); start(g); dice(g, 0, 0);
  assert.deepEqual(kinds(g), ['command-warren']); const v = view(g, 'M').pending; assert.deepEqual(v.clearings.sort(), [5, 8]); assert.deepEqual(v.targets[8].sort(), ['A', 'E']); assert.deepEqual(v.targets[5], ['E']); assert.ok(!('targets' in view(g, 'E').pending));
  refuse(g, 'M', { type: 'command-warren', clearing: 8 }, /請選擇對象/); refuse(g, 'M', { type: 'command-warren', clearing: 8, target: 'M' }, /不能選/); assert.deepEqual(kinds(g), ['command-warren'], '被拒絕後問題還在');
  act(g, 'M', { type: 'command-warren', clearing: 8, target: 'E' }); assert.equal(g.battle.defender, 'E');
  const h = blank(game(3)); perm(h, 'M', 'Command Warren'); W(h, 5, 'M', 1); W(h, 5, 'E', 1); start(h); dice(h, 0, 0); assert.ok(!('targets' in view(h, 'M').pending), '沒有要選的：view 不多一個欄位'); act(h, 'M', { type: 'command-warren', clearing: 5 }); assert.equal(h.battle.defender, 'E');
}));
test('target: Better Burrow Bank — the enemy who also draws is chosen; a wrong or missing target changes nothing; only the chosen one draws; the 2-player view and flow are unchanged', () => multi(() => {
  const g = blank(game(3)); perm(g, 'M', 'Better Burrow Bank'); start(g);
  assert.deepEqual(kinds(g), ['burrow-bank']); assert.deepEqual(view(g, 'M').pending.targets.sort(), ['A', 'E']); assert.ok(!('targets' in view(g, 'E').pending));
  refuse(g, 'M', { type: 'burrow-bank', use: true }, /請選擇對象/); refuse(g, 'M', { type: 'burrow-bank', use: true, target: 'M' }, /不能選/); refuse(g, 'M', { type: 'burrow-bank', use: true, target: 'x' }, /不能選/);
  act(g, 'M', { type: 'burrow-bank', use: true, target: 'A' }); assert.deepEqual([pl(g, 'M').hand.length, pl(g, 'E').hand.length, pl(g, 'A').hand.length], [1, 0, 1]); assert.ok(g.log.some((l) => /貓 使用 Better Burrow Bank，與 甲 各抽 1 張/.test(l)));
  const h = blank(game(3)); perm(h, 'M', 'Better Burrow Bank'); start(h); act(h, 'M', { type: 'burrow-bank', use: false }); assert.deepEqual(h.pending, [], '放棄不需要對象'); assert.equal(pl(h, 'A').hand.length, 0);
  const t = blank(fresh()); perm(t, 'M', 'Better Burrow Bank'); start(t); assert.deepEqual(R.view(t, 'M').pending, { who: 'M', kind: 'burrow-bank' }); act(t, 'M', { type: 'burrow-bank', use: true }); assert.equal(pl(t, 'E').hand.length, 1);
}));
test('target: Stand and Deliver! — only enemies with cards are legal (the count is public, the content is not looked at); one candidate may be omitted', () => multi(() => {
  const g = blank(game(4)); perm(g, 'M', 'Stand and Deliver!'); give(g, 'E', 'Anvil'); give(g, 'B', 'Ambush', 'fox'); start(g); // A 沒有牌；B 手上只有一張伏擊（內容不影響名單）
  assert.equal(g.phase, 'birdsong'); refuse(g, 'M', { type: 'stand-and-deliver' }, /請選擇對象/); refuse(g, 'M', { type: 'stand-and-deliver', target: 'A' }, /不能選/); refuse(g, 'M', { type: 'stand-and-deliver', target: 'M' }, /不能選/); assert.equal(g.ts.once.standAndDeliver, undefined, '被拒絕不消耗');
  act(g, 'M', { type: 'stand-and-deliver', target: 'B' }); assert.equal(pl(g, 'M').hand.length, 1); assert.equal(pl(g, 'B').hand.length, 0); assert.equal(pl(g, 'B').vp, 1); assert.equal(pl(g, 'E').vp, 0, '只有被拿牌的人得分');
  const h = blank(game(4)); perm(h, 'M', 'Stand and Deliver!'); give(h, 'B', 'Anvil'); start(h); act(h, 'M', { type: 'stand-and-deliver' }); assert.equal(pl(h, 'B').vp, 1, '只有一位手上有牌：可省略');
  const none = blank(game(4)); perm(none, 'M', 'Stand and Deliver!'); start(none); assert.equal(none.phase, 'daylight', '沒有人有牌：不停');
  const left = blank(game(3)); perm(left, 'M', 'Stand and Deliver!'); give(left, 'E', 'Anvil'); R.leave(left, 'E'); start(left); assert.equal(left.phase, 'daylight', '有牌的人已離開：不是合法對象');
}));
test('target: Codebreakers shows the hand of the chosen enemy only, names whose it is, and keeps it private', () => multi(() => {
  const g = blank(game(3)); perm(g, 'M', 'Codebreakers'); const a = give(g, 'A', 'Sword'), e = give(g, 'E', 'Anvil'); start(g);
  refuse(g, 'M', { type: 'codebreakers' }, /請選擇對象/); refuse(g, 'M', { type: 'codebreakers', target: 'M' }, /不能選/); assert.equal(g.ts.once.codebreakers, undefined, '被拒絕不消耗');
  act(g, 'M', { type: 'codebreakers', target: 'A' }); assert.equal(view(g, 'M').peek.of, 'A'); assert.deepEqual(view(g, 'M').peek.cards.map((c) => c.name), [a.name]); assert.ok(!JSON.stringify(view(g, 'M').peek).includes(e.name));
  assert.ok(!('peek' in view(g, 'E')) && !('peek' in view(g, 'A')));
  const h = blank(fresh()); perm(h, 'M', 'Codebreakers'); give(h, 'E', 'Anvil'); start(h); act(h, 'M', { type: 'codebreakers' }); assert.equal(view(h, 'M').peek.of, 'E', '2 人局不必給對象');
}));
test('target: autoPlay never gets stuck on a choice — burrow-bank and command-warren are declined, and a timed-out Marquise ends her phase', () => multi(() => {
  const g = blank(game(3)); perm(g, 'M', 'Better Burrow Bank'); perm(g, 'M', 'Command Warren'); W(g, 8, 'M', 3); W(g, 8, 'E', 1); W(g, 8, 'A', 1); start(g);
  R.autoPlay(g, 'M'); assert.deepEqual(kinds(g), ['command-warren']); R.autoPlay(g, 'M'); assert.deepEqual(g.pending, []); assert.equal(g.battle, null); R.autoPlay(g, 'M'); assert.equal(g.active, 1);
}));

// ---- 3.3 支配卡 ----
test('3.3.1 activate: needs 10 VP, the card in hand and Daylight; it takes no action; the card goes to the play area; the card is public afterwards', () => multi(() => {
  const g = dayN(3, (x) => { pl(x, 'M').vp = 9; dom(x, 'M', 'fox'); }), c = pl(g, 'M').hand[0];
  refuse(g, 'M', { type: 'activate-dominance', card: c.id }, /至少 10 分/); pl(g, 'M').vp = 10; refuse(g, 'M', { type: 'activate-dominance', card: 9999 }, /沒有這張支配卡/);
  const anvil = give(g, 'M', 'Anvil'); refuse(g, 'M', { type: 'activate-dominance', card: anvil.id }, /沒有這張支配卡/);
  const n = g.ts.actionsLeft, no = g.turnNo; act(g, 'M', { type: 'activate-dominance', card: c.id });
  assert.equal(g.ts.actionsLeft, n, '不佔行動數'); assert.ok(g.turnNo > no); assert.equal(pl(g, 'M').dominance.id, c.id); assert.equal(pl(g, 'M').noScore, true); assert.ok(!pl(g, 'M').hand.some((x) => x.id === c.id)); assert.equal(pl(g, 'M').vp, 10, 'vp 留著給畫面顯示');
  const v = view(g, 'E').players.find((p) => p.id === 'M'); assert.equal(v.dominance.id, c.id); assert.equal(v.noScore, true); assert.equal(v.vp, 10);
  const night = dayN(3, (x) => { pl(x, 'M').vp = 12; dom(x, 'M', 'fox'); x.phase = 'birdsong'; x.ts.step = 'free'; }); refuse(night, 'M', { type: 'activate-dominance', card: pl(night, 'M').hand[0].id }, /現在不是白天/);
}));
test('3.3.1 activate: both factions can (the Eyrie too) and only on your own turn', () => multi(() => {
  const g = dayN(3, (x) => { pl(x, 'E').vp = 11; dom(x, 'E', 'bird'); x.phase = 'daylight'; x.ts.step = 'play'; }, { order: ['E', 'M', 'A'] });
  act(g, 'E', { type: 'activate-dominance', card: pl(g, 'E').hand[0].id }); assert.equal(pl(g, 'E').dominance.suit, 'bird');
  const h = dayN(3, (x) => { pl(x, 'E').vp = 11; dom(x, 'E', 'bird'); }); refuse(h, 'E', { type: 'activate-dominance', card: pl(h, 'E').hand[0].id }, /還沒輪到/);
}));
test('3.3.1 after activating you can no longer score: every source of points is a no-op, nothing is logged, nothing can lower the marker, and 30 is no longer reachable', () => multi(() => {
  const g = dayN(3, (x) => { pl(x, 'M').vp = 10; dom(x, 'M', 'fox'); give(x, 'M', 'Root Tea', 'mouse'); B(x, 2, 'M', 'workshop'); });
  act(g, 'M', { type: 'activate-dominance', card: pl(g, 'M').hand.find((c) => c.kind === 'dominance').id });
  const before = g.log.length; R.score(g, 'M', 5, 'test'); R.score(g, 'M', -3, 'test'); assert.equal(pl(g, 'M').vp, 10); assert.equal(g.log.length, before, '不寫得分的 log');
  act(g, 'M', { type: 'craft', card: pl(g, 'M').hand.find((c) => c.name === 'Root Tea').id, clearings: [2] }); assert.equal(pl(g, 'M').vp, 10, '製作道具也不得分'); assert.ok(g.log.at(-1).includes('製作了 Root Tea') && !g.log.some((l) => /分（製作/.test(l)));
  const f = dayN(3, (x) => { pl(x, 'M').vp = 29; dom(x, 'M', 'fox'); }); act(f, 'M', { type: 'activate-dominance', card: pl(f, 'M').hand[0].id }); R.score(f, 'M', 5, 'x'); assert.equal(f.status, 'play'); assert.equal(pl(f, 'M').vp, 29);
  const b = dayN(3, (x) => { pl(x, 'M').vp = 10; dom(x, 'M', 'fox'); W(x, 8, 'M', 3); B(x, 8, 'E', 'roost'); dice(x, 0, 0); }); act(b, 'M', { type: 'activate-dominance', card: pl(b, 'M').hand[0].id });
  act(b, 'M', { type: 'battle', clearing: 8 }); clearDecoys(b); assert.equal(bt(b, 8, 'E', 'roost'), 0, '敵人的棲木被打掉了'); assert.equal(pl(b, 'M').vp, 10, '3.2.1 的得分不再發生');
}));
test('3.3.2 an activated dominance card cannot be replaced, does not count against the hand limit, and is never thrown away', () => multi(() => {
  const g = dayN(3, (x) => { pl(x, 'M').vp = 10; dom(x, 'M', 'fox'); dom(x, 'M', 'bunny'); }); const [f, b] = pl(g, 'M').hand;
  act(g, 'M', { type: 'activate-dominance', card: f.id }); refuse(g, 'M', { type: 'activate-dominance', card: b.id }, /不能換成別張/); assert.equal(pl(g, 'M').dominance.id, f.id);
  const k = dayN(3, (x) => { pl(x, 'M').vp = 10; dom(x, 'M', 'fox'); }); act(k, 'M', { type: 'activate-dominance', card: pl(k, 'M').hand[0].id }); R.draw(k, 'M', 4); end(k);
  assert.equal(pl(k, 'M').hand.length, 5, '4 + 傍晚抽 1 = 5 張：不超過上限'); assert.deepEqual(kinds(k), [], '啟動的支配卡不佔手牌額度');
  const j = dayN(3, (x) => { pl(x, 'M').vp = 10; dom(x, 'M', 'fox'); }); act(j, 'M', { type: 'activate-dominance', card: pl(j, 'M').hand[0].id }); R.draw(j, 'M', 5); end(j);
  assert.deepEqual(kinds(j), ['discard']); assert.equal(view(j, 'M').pending.n, 1, '6 張只要棄 1 張（啟動的牌不算）'); R.autoPlay(j, 'M'); assert.equal(pl(j, 'M').dominance.suit, 'fox', '啟動的牌還在打出區'); assert.ok(!j.discard.some((c) => c.id === pl(j, 'M').dominance.id) && !j.availableDominance.some((c) => c.id === pl(j, 'M').dominance.id), '沒被丟掉');
}));
test('3.3.3 a dominance card spent for its suit goes to the available area and never the discard pile — Overwork, spent bird, Field Hospitals, the 5-card hand limit', () => multi(() => {
  const avail = (g) => g.availableDominance.map((c) => c.suit);
  { const g = dayN(3, (x) => { B(x, 8, 'M', 'sawmill'); dom(x, 'M', 'fox'); }); act(g, 'M', { type: 'overwork', clearing: 8, card: pl(g, 'M').hand[0].id }); assert.deepEqual(avail(g), ['fox'], 'Overwork'); assert.equal(dominated(g), 0); assert.equal(wood(g, 8), 1); }
  { const g = dayN(3, (x) => { dom(x, 'M', 'bird'); }); act(g, 'M', { type: 'spend-bird', card: pl(g, 'M').hand[0].id }); assert.deepEqual(avail(g), ['bird'], '花鳥牌換額外行動'); assert.equal(g.ts.actionsLeft, 4); assert.equal(dominated(g), 0); }
  { const g = dayN(3, (x) => { TK(x, 1, 'M', 'keep'); W(x, 8, 'M', 3); W(x, 8, 'E', 1); dice(x, 0, 3); }), c = dom(g, 'M', 'fox'); R.startBattle(g, 'E', 8, 'M'); // E 攻擊（E 打 3 個命中，M 防守）：貓有戰士被打掉，才問野戰醫院
    for (let i = 0; i < 20 && g.pending.length && g.pending[0].kind !== 'field-hospital'; i++) R.autoPlay(g, g.pending[0].who);
    assert.equal(g.pending[0]?.kind, 'field-hospital', '走到野戰醫院'); assert.ok(view(g, 'M').pending.cards.includes(c.id)); act(g, 'M', { type: 'field-hospital', card: c.id }); assert.deepEqual(avail(g), ['fox'], 'Field Hospitals'); assert.equal(dominated(g), 0); }
  { const g = dayN(3, (x) => { dom(x, 'M', 'fox'); R.draw(x, 'M', 5); }); end(g); assert.equal(g.pending[0].kind, 'discard'); const over = view(g, 'M').pending.n, d = pl(g, 'M').hand.find((c) => c.kind === 'dominance'), rest = pl(g, 'M').hand.filter((c) => c !== d).slice(0, over - 1).map((c) => c.id); const restCards = rest.map((id) => pl(g, 'M').hand.find((c) => c.id === id)), expected = [d, ...restCards].filter((c) => c.kind === 'dominance').map((c) => c.suit).sort(); act(g, 'M', { type: 'discard', cards: [d.id, ...rest] }); assert.deepEqual(avail(g).sort(), expected, '超過上限時棄掉的每一張支配卡都進可被拿取區'); assert.ok(avail(g).includes('fox')); assert.equal(dominated(g), 0); }
}));
test('3.3.3 dominance cards cannot be crafted (2.1.6)', () => multi(() => {
  const g = dayN(3, (x) => { for (const c of [2, 5, 9]) B(x, c, 'M', 'workshop'); dom(x, 'M', 'mouse'); }); refuse(g, 'M', { type: 'craft', card: pl(g, 'M').hand[0].id, clearings: [] }, /支配卡不能製作/); assert.equal(pl(g, 'M').hand.length, 1);
}));
test('3.3.4 take: during Daylight, spend a card of the same suit (bird is wild) to take an available dominance card into hand; no action cost; the spent card is discarded', () => multi(() => {
  const mk = () => dayN(3, (x) => { availDom(x, 'mouse'); give(x, 'M', 'Anvil'); give(x, 'M', 'Sword'); give(x, 'M', 'Birdy Bindle'); });
  const g = mk(), card = g.availableDominance[0], [anvil, sword] = pl(g, 'M').hand;
  refuse(g, 'M', { type: 'take-dominance', card: card.id, pay: anvil.id }, /相同花色/); refuse(g, 'M', { type: 'take-dominance', card: 9999, pay: sword.id }, /沒有這張支配卡/); refuse(g, 'M', { type: 'take-dominance', card: card.id, pay: 9999 }, /沒有這張牌/); refuse(g, 'M', { type: 'take-dominance', card: card.id }, /沒有這張牌/);
  const n = g.ts.actionsLeft; act(g, 'M', { type: 'take-dominance', card: card.id, pay: sword.id }); assert.equal(g.ts.actionsLeft, n, '不佔行動數'); assert.ok(pl(g, 'M').hand.some((c) => c.id === card.id), '進手牌'); assert.deepEqual(g.availableDominance, []); assert.ok(g.discard.some((c) => c.id === sword.id), '付出的牌進棄牌堆');
  const h = mk(); act(h, 'M', { type: 'take-dominance', card: h.availableDominance[0].id, pay: pl(h, 'M').hand[2].id }); assert.ok(pl(h, 'M').hand.some((c) => c.kind === 'dominance'), '鳥牌通用');
  const e = mk(); e.phase = 'birdsong'; e.ts.step = 'free'; refuse(e, 'M', { type: 'take-dominance', card: e.availableDominance[0].id, pay: pl(e, 'M').hand[1].id }, /現在不是白天/);
}));
test('3.3.4 take: paying with another dominance card puts that one in the available area (3.3.3), so the cards swap places', () => multi(() => {
  const g = dayN(3, (x) => { availDom(x, 'fox'); dom(x, 'M', 'bird'); }), mine = pl(g, 'M').hand.find((c) => c.kind === 'dominance'), theirs = g.availableDominance[0]; // 鳥牌通用，所以手上的鳥支配卡可以付去換狐支配卡
  act(g, 'M', { type: 'take-dominance', card: theirs.id, pay: mine.id }); assert.deepEqual(g.availableDominance.map((c) => c.id), [mine.id], '付出的支配卡進可被拿取區'); assert.ok(pl(g, 'M').hand.some((c) => c.id === theirs.id)); assert.ok(!pl(g, 'M').hand.some((c) => c.id === mine.id)); assert.equal(dominated(g), 0);
}));
test('3.3.3 reshuffle: when the deck runs out only the discard pile is shuffled back; available dominance cards stay where they are', () => multi(() => {
  const g = dayN(3, (x) => { availDom(x, 'bird'); }), keep = g.availableDominance[0].id; g.discard = g.deck.splice(0);
  R.draw(g, 'M', 100); assert.deepEqual(g.availableDominance.map((c) => c.id), [keep]); assert.ok(!pl(g, 'M').hand.some((c) => c.id === keep), '可被拿取區的牌沒被抽走'); assert.equal(pl(g, 'M').hand.length, 53, '54 張 - 可被拿取區 1 張 = 53 張都進了手牌'); assert.equal(g.deck.length + g.discard.length, 0);
  assert.equal(cardsOf(g).length, 54);
}));
const winG = (suit, setup) => dayN(3, (x) => { const m = pl(x, 'M'); m.dominance = dom(x, 'M', suit); m.hand.splice(m.hand.indexOf(m.dominance), 1); m.noScore = true; m.vp = 12; setup(x); }); // M 已啟動支配卡；再擺盤面
const atBirdsong = (g) => { g.pending = []; g.phase = 'birdsong'; g.ts.step = 'bank'; R.settle(g); return g; };
function winCase(suit, ok, no, label) {
  for (const [setup, expect] of [[ok, true], [no, false]]) {
    const g = atBirdsong(winG(suit, setup)); assert.equal(g.status, expect ? 'over' : 'play', `${label} ${expect ? '應該贏' : '不該贏'}`);
    if (expect) { assert.deepEqual(g.winners, ['M']); assert.deepEqual(g.pending, []); assert.ok(g.log.at(-1).includes('支配卡'), g.log.at(-1)); }
  }
}
const SUIT = { fox: [1, 6, 8, 12], bunny: [3, 4, 5, 10], mouse: [2, 7, 9, 11] };
test('3.3.1 I fox / bunny / mouse dominance: you win by ruling three clearings of that suit at the start of your Birdsong; two, a tie, or other suits do not count; a building counts toward ruling', () => multi(() => {
  for (const [suit, cs] of Object.entries(SUIT)) {
    assert.ok(cs.every((c) => D.MAP[c].suit === suit));
    const others = Object.entries(SUIT).filter(([s]) => s !== suit).flatMap(([, v]) => v);
    winCase(suit, (x) => { for (const c of cs.slice(0, 3)) W(x, c, 'M', 1); }, (x) => { for (const c of cs.slice(0, 2)) W(x, c, 'M', 1); for (const c of cs.slice(2)) { W(x, c, 'M', 1); W(x, c, 'E', 1); } }, `${suit} 三個 / 兩個加並列`);
    winCase(suit, (x) => { for (const c of cs.slice(0, 2)) W(x, c, 'M', 1); B(x, cs[2], 'M', 'sawmill'); }, (x) => { for (const c of cs.slice(0, 2)) W(x, c, 'M', 1); for (const c of others) W(x, c, 'M', 3); }, `${suit} 建築也算統治 / 別的花色統治再多也不算`);
  }
}));
test('3.3.1 II bird dominance: you win by ruling two clearings in opposite corners (1-3 or 2-4); adjacent corners, a tie, or no corner at all do not count', () => multi(() => {
  winCase('bird', (x) => { W(x, 1, 'M', 1); W(x, 3, 'M', 1); }, (x) => { W(x, 1, 'M', 1); W(x, 2, 'M', 1); W(x, 3, 'E', 1); }, '1-3');
  winCase('bird', (x) => { W(x, 2, 'M', 1); B(x, 4, 'M', 'workshop'); }, (x) => { W(x, 2, 'M', 1); W(x, 3, 'M', 1); W(x, 4, 'E', 1); W(x, 4, 'M', 1); }, '2-4（並列 = 沒人統治）');
  winCase('bird', (x) => { for (const c of D.CORNERS) W(x, c, 'M', 1); }, (x) => { for (const c of CL.filter((y) => !D.CORNERS.includes(y))) W(x, c, 'M', 2); }, '四個角落 / 整張圖都統治但沒有角落');
}));
test('3.3.1 a dominance card only wins once it is activated, only at the start of Birdsong, and only for the Birdsong owner', () => multi(() => {
  const held = dayN(3, (x) => { dom(x, 'M', 'fox'); for (const c of [1, 6, 8]) W(x, c, 'M', 1); }); atBirdsong(held); assert.equal(held.status, 'play', '手上有但沒啟動');
  const day = winG('fox', (x) => { for (const c of [1, 6, 8]) W(x, c, 'M', 1); }); R.settle(day); assert.equal(day.status, 'play', '白天不判勝利');
  const other = winG('fox', (x) => { for (const c of [1, 6, 8]) W(x, c, 'M', 1); }); other.pending = []; other.active = 1; other.ts.seat = 1; other.phase = 'birdsong'; other.ts.step = 'bank'; R.settle(other); assert.equal(other.status, 'play', '輪到別人的鳥歌不算他的');
}));
test('3.3.1 timing: the win is judged at the very start of Birdsong, before any Birdsong effect — no Better Burrow Bank question, no wood, no Royal Claim', () => multi(() => {
  const g = winG('fox', (x) => { for (const c of [1, 6, 8]) W(x, c, 'M', 1); perm(x, 'M', 'Better Burrow Bank'); perm(x, 'M', 'Royal Claim'); B(x, 2, 'M', 'sawmill'); }), vp = pl(g, 'M').vp;
  const asked = [], ask0 = R.ask; R.ask = (...x) => { asked.push(x[2]); return ask0(...x); }; // 偷看有哪些待決定被排進佇列（勝利會清掉佇列，光看 g.pending 看不出有沒有問過）
  try { end(g); end(g, 'E'); end(g, 'A'); } finally { R.ask = ask0; } // 一整輪之後回到 M 的鳥歌
  assert.equal(g.status, 'over'); assert.deepEqual(g.winners, ['M']); assert.equal(wood(g, 2), 0, '鳥歌的木頭還沒放'); assert.deepEqual(g.pending, []); assert.ok(!asked.includes('burrow-bank'), 'Better Burrow Bank 連問都沒問'); assert.equal(pl(g, 'M').vp, vp);
  userErr(() => R.act(g, 'M', { type: 'end-phase' }), /不在進行中/); assert.deepEqual(view(g, 'E').winners, ['M']);
  const p = winG('bird', (x) => { W(x, 1, 'M', 1); W(x, 3, 'M', 1); }); end(p); end(p, 'E'); end(p, 'A'); assert.equal(p.status, 'over');
}));

// ---- 離開與交棒 ----
const beginSeats = (fn) => { const T = R.T, b0 = T.begin, seats = []; T.begin = (g, seat) => { seats.push(seat); return b0(g, seat); }; try { fn(); } finally { T.begin = b0; } return seats; }; // 記下每個「真的開始的回合」的座位：離開的人不該有自己的回合
test('leave: the turn passes over players who left; their pieces stay on the map; they are never a decider or a target; two players left still play; a leaver never gets a turn of their own', () => multi(() => {
  const g = dayN(4, (x) => { W(x, 8, 'A', 3); W(x, 8, 'M', 2); }); assert.equal(g.active, 0);
  const seats = beginSeats(() => { assert.equal(R.leave(g, 'A'), 3); end(g); end(g, 'E'); end(g, 'B'); }); assert.deepEqual(seats, [1, 3, 0], '座位 2（A，離開）從來沒有開始過回合：M → E → B → M');
  const g0 = dayN(4, (x) => { W(x, 8, 'A', 3); W(x, 8, 'M', 2); }); assert.equal(R.leave(g0, 'A'), 3); assert.equal(w(g, 8, 'A'), 3, '棋子留在地圖上'); assert.equal(pl(g, 'A').in, false);
  end(g0); assert.equal(g0.active, 1); end(g0, 'E'); assert.equal(g0.active, 3, '跳過離開的 A（座位 2），輪到 B'); assert.equal(g0.turn, 3); end(g0, 'B'); assert.equal(g0.active, 0);
  assert.equal(R.leave(g0, 'B'), 2); assert.equal(g0.status, 'play'); end(g0); assert.equal(g0.active, 1); end(g0, 'E'); assert.equal(g0.active, 0, '剩 2 人：照樣輪流');
}));
test('leave: the active player quitting hands the turn straight to the next player still in; the turn they were in never resumes', () => multi(() => {
  const g = dayN(4, () => {}, { seat: 1 }); assert.equal(g.active, 1); const no = g.turnNo;
  assert.equal(R.leave(g, 'E'), 3); assert.equal(g.active, 2, '座位 1 離開：交給座位 2'); assert.equal(g.turn, 2); assert.equal(g.ts.seat, 2); assert.ok(g.turnNo > no);
  R.autoPlay(g, 'A'); assert.equal(g.active, 3); R.autoPlay(g, 'B'); assert.equal(g.active, 0);
  const h = dayN(3); assert.equal(R.leave(h, 'M'), 2); assert.equal(h.active, 1); assert.equal(h.ts.seat, 1);
}));
test('leave: a leaver\'s own decisions are dropped, someone else\'s stay, and a battle they were in is aborted', () => multi(() => {
  const g = blank(game(4)); perm(g, 'M', 'Better Burrow Bank'); start(g); assert.deepEqual(kinds(g), ['burrow-bank']); R.leave(g, 'A'); assert.deepEqual(kinds(g), ['burrow-bank'], '別人的決定留著'); assert.equal(R.leave(g, 'M'), 2); assert.deepEqual(g.pending, [], '自己的決定被丟掉'); assert.equal(g.active, 1, '回合交給下一位還在局內的人');
  const h = dayN(3, (x) => { W(x, 8, 'M', 3); W(x, 8, 'A', 2); dice(x, 0, 0); }); act(h, 'M', { type: 'battle', clearing: 8, target: 'A' }); assert.ok(h.battle); R.leave(h, 'A'); assert.equal(h.battle, null); assert.ok(h.players[h.turn].in);
}));
test('leave during setup: that faction is skipped and the others still finish setup', () => multi(() => {
  const g = R.create([POOL.M, POOL.E, POOL.A]); R.leave(g, 'M'); R.settle(g); // 貓離開：不設定；鳥沒有要塞，自選角落
  assert.equal(g.pending[0]?.kind, 'setup-corner', '貓在放要塞之前就離開：沒有要塞，鳥自選角落（7.3.2）'); R.autoPlay(g, 'E'); R.autoPlay(g, 'E'); assert.equal(g.status, 'play'); assert.equal(g.active, 1, '座位 0 離開，先手是第一個還在局內的人');
  const h = R.create([POOL.E, POOL.M, POOL.A]); R.act(h, 'M', { type: 'setup-keep', clearing: 1 }); assert.deepEqual(kinds(h), ['setup-buildings']); R.leave(h, 'E'); assert.deepEqual(kinds(h), ['setup-buildings'], '別人的設定決定留著');
  assert.deepEqual(beginSeats(() => R.autoPlay(h, 'M')), [1], '第一個回合直接從座位 1 開始，離開的座位 0 從來沒有開始過');
  assert.equal(h.phase !== 'setup', true, '鳥離開了：貓設定完就開局'); assert.equal(h.status, 'play'); assert.deepEqual(h.pending, []); assert.equal(h.active, 1, '座位 0（鳥）離開，先手是第一個還在局內的人');
  const k = R.create([POOL.M, POOL.E, POOL.A]); R.act(k, 'M', { type: 'setup-keep', clearing: 1 }); R.leave(k, 'M'); assert.equal(k.status, 'play'); assert.deepEqual(kinds(k), ['setup-leader'], '貓走了，鳥的棲木照樣放在要塞對角（要塞已經放下了）'); R.autoPlay(k, 'E'); assert.equal(k.phase !== 'setup', true); assert.equal(k.active, 1);
}));
test('leave: when one is left R.leave returns 1 (the server closes the room) and the game stays readable', () => multi(() => {
  const g = dayN(3); assert.equal(R.leave(g, 'A'), 2); assert.equal(R.leave(g, 'E'), 1); R.autoPlay(g, 'M'); assert.ok(R.view(g, 'M'));
}));

// ---- view 與隱藏資訊 ----
test('view: players carry dominance / noScore (the card only once activated), availableDominance is public; a dominance card in hand is invisible to everyone else; the 2-player view only gains fields', () => multi(() => {
  const g = dayN(3, (x) => { dom(x, 'M', 'fox'); availDom(x, 'bird'); });
  for (const pid of ['E', 'A', 'nobody']) { const v = view(g, pid); assert.ok(!JSON.stringify(v).includes('three fox clearings'), `${pid} 看得到 M 手上的支配卡`); assert.equal(v.players.find((p) => p.id === 'M').dominance, null); assert.equal(v.players.find((p) => p.id === 'M').handCount, 1); assert.deepEqual(v.availableDominance.map((c) => c.suit), ['bird']); }
  assert.ok(view(g, 'M').hand.some((c) => c.kind === 'dominance'), '自己看得到');
  const two = view(fresh(), 'M'); assert.deepEqual(two.availableDominance, []); assert.deepEqual(two.players.map((p) => [p.dominance, p.noScore]), [[null, false], [null, false]]);
}));
test('autoPlay (timeout) never activates or takes a dominance card, even when every player could — and it never gets stuck with one in hand', () => multi(() => {
  for (let i = 0; i < 12; i++) {
    const g = R.create([POOL.M, POOL.E, POOL.A].sort(() => Math.random() - 0.5)); R.act(g, 'M', { type: 'setup-keep', clearing: 1 }); R.autoPlay(g, 'M'); R.act(g, 'E', { type: 'setup-leader', leader: 'builder' });
    for (const p of g.players) g.deck.push(...p.hand.splice(0)); g.availableDominance = []; // 牌全部回牌堆，再由我們分配：每人 1 張支配卡 + 可被拿取區 1 張
    const take = () => g.deck.splice(g.deck.findIndex((c) => c.kind === 'dominance'), 1)[0];
    for (const p of g.players) { p.vp = 12; p.hand.push(take()); }
    const left = take(); g.availableDominance.push(left); g.deck = shuffle(g.deck);
    for (let steps = 0; steps < 400 && g.status === 'play'; steps++) R.autoPlay(g, g.players[g.turn].id);
    assert.ok(g.players.every((p) => p.dominance === null && p.noScore === false), '超時代打不會啟動支配卡'); assert.ok(g.availableDominance.some((c) => c.id === left.id), '可被拿取區的牌沒被拿走（也不會被洗回去）');
    assert.ok(g.turnNo > 20, '遊戲一直在往前走，沒有卡住');
  }
}));
const seen2 = (g, obs) => ({ view: R.view(g, obs), spectator: R.view(g, 'nobody'), log: g.log, discard: g.discard.map((c) => c.id), avail: g.availableDominance.map((c) => c.id), pending: g.pending, board: g.board, c: [g.turnNo, g.seq, g.turn, g.sig, g.status, g.active, g.phase], p: g.players.map((p) => [p.vp, p.hand.length, p.noScore, p.dominance?.id ?? null, p.persistent.map((c) => c.id)]) });
test('hidden: two worlds that differ only in M\'s hand (a dominance card vs an ordinary card) look identical to everyone else for a whole round, and a refused activation changes nothing', () => multi(() => {
  const mk = (names) => { const g = blank(game(3)); for (const n of names) n === 'dom' ? dom(g, 'M', 'fox') : give(g, 'M', n); give(g, 'E', 'Anvil'); give(g, 'A', 'Sword'); return start(g); };
  const gA = mk(['dom', 'Travel Gear', 'Bake Sale']), gB = mk(['Root Tea', 'Birdy Bindle', 'Crossbow']);
  assert.notDeepEqual(pl(gA, 'M').hand.map((c) => c.kind), pl(gB, 'M').hand.map((c) => c.kind)); gA.deck = gB.deck = gA.deck.slice(); gB.deck = gA.deck.slice(); // 兩邊同一副牌堆順序，之後抽到的牌也一樣
  const eq = (what) => { for (const obs of ['E', 'A']) { const a = JSON.stringify(seen2(gA, obs)), b = JSON.stringify(seen2(gB, obs)); if (a !== b) { const x = seen2(gA, obs), y = seen2(gB, obs); const k = Object.keys(x).find((key) => JSON.stringify(x[key]) !== JSON.stringify(y[key])); assert.fail(`${what}：${obs} 看得出兩個世界不同（${k}）`); } } };
  eq('開局'); for (const g of [gA, gB]) { pl(g, 'M').vp = 3; }
  for (const g of [gA, gB]) { const before = snap(g); userErr(() => R.act(g, 'M', { type: 'activate-dominance', card: pl(g, 'M').hand[0].id }), /./); assert.equal(snap(g), before, '被拒絕的啟動不動狀態'); }
  eq('M 試著啟動被拒絕'); for (const [pid, who] of [['M', 'M'], ['E', 'E'], ['A', 'A']]) { for (const g of [gA, gB]) act(g, who, { type: 'end-phase' }); eq(`${pid} 結束白天`); }
}));
const probeT = (g) => Object.fromEntries(['M', 'E', 'A', 'B', undefined, 'zzz'].map((t) => { try { R.act(structuredClone(g), 'M', { type: 'stand-and-deliver', ...(t ? { target: t } : {}) }); return [String(t), 'ok']; } catch (e) { return [String(t), e.message]; } })); // 每個 target 試一遍（在複本上），回傳「接受 / 錯誤訊息」
test('hidden: the Stand and Deliver! target list depends only on public hand COUNTS — two worlds with the same counts and different cards accept exactly the same targets with the same errors', () => multi(() => {
  const mk = (hands) => { const g = blank(game(4)); perm(g, 'M', 'Stand and Deliver!'); for (const [pid, names] of Object.entries(hands)) for (const n of names) give(g, pid, n); return start(g); };
  const mkDom = (domAt) => { const g = blank(game(4)); perm(g, 'M', 'Stand and Deliver!'); for (const pid of ['E', 'A', 'B']) { if (pid === domAt) dom(g, pid, 'fox'); else if (pid !== 'A') give(g, pid, 'Anvil'); } return start(g); }; // A 永遠 0 張；另一位手上「只有支配卡」vs「只有普通牌」：張數相同，內容不同
  assert.deepEqual(probeT(mkDom('E')), probeT(mkDom('B')), '支配卡在 E 手上或 B 手上，能選的對象一模一樣（因為兩人都是 1 張）'); for (const w of ['E', 'B']) assert.equal(probeT(mkDom(w)).E, 'ok'), assert.equal(probeT(mkDom(w)).B, 'ok');
  const gA = mk({ E: ['Anvil'], A: [], B: ['Ambush'] }), gB = mk({ E: ['Ambush'], A: [], B: ['Root Tea'] });
  assert.deepEqual(probeT(gA), probeT(gB)); assert.equal(probeT(gA).A, '這個對象現在不能選', '0 張牌的不是對象'); assert.equal(probeT(gA).E, 'ok');
  for (const t of ['E', 'B']) assert.equal(probeT(gA)[t], 'ok');
  // Better Burrow Bank 的名單只看誰在局內
  const bA = blank(game(3)); perm(bA, 'M', 'Better Burrow Bank'); give(bA, 'E', 'Anvil'); const bB = blank(game(3)); perm(bB, 'M', 'Better Burrow Bank'); give(bB, 'E', 'Ambush'); start(bA); start(bB);
  assert.deepEqual(view(bA, 'M').pending.targets, view(bB, 'M').pending.targets);
}));

// ======== 隨機模擬 ========
const rnd = (n) => randomInt(n);
const pick = (a) => a[rnd(a.length)];
const sample = (a, k) => shuffle([...a]).slice(0, k);
function invariants(g) {
  const cards = [...g.deck, ...g.discard, ...g.players.flatMap((p) => [...p.hand, ...p.persistent])].map((c) => c.id).sort((a, b) => a - b);
  assert.deepEqual(cards, Array.from({ length: 50 }, (_, i) => i), '每張牌恰在一處');
  const tot = {};
  for (const c of CL) {
    const cell = g.board[c];
    for (const [pid, n] of Object.entries(cell.warriors)) { assert.ok(Number.isInteger(n) && n > 0, `空地 ${c} ${pid} 戰士 ${n}`); tot[pid + ':warrior'] = (tot[pid + ':warrior'] || 0) + n; }
    assert.ok(cell.buildings.length <= D.openSlots(c), `空地 ${c} 建築 ${cell.buildings.length} > 格位 ${D.openSlots(c)}`);
    for (const x of [...cell.buildings, ...cell.tokens]) tot[x.pid + ':' + x.type] = (tot[x.pid + ':' + x.type] || 0) + 1;
  }
  for (const p of g.players) {
    const total = { marquise: { warrior: 25, sawmill: 6, workshop: 6, recruiter: 6, wood: 8, keep: 1 }, eyrie: { warrior: 20, roost: 7 } }[p.faction];
    for (const [k, n] of Object.entries(tot)) if (k.startsWith(p.id + ':')) assert.ok(n <= (total[k.slice(p.id.length + 1)] ?? 0), `${k} 超過供應 ${n}`);
    assert.ok(Number.isInteger(p.vp) && p.vp >= 0, `vp ${p.vp}`);
    assert.equal(new Set(p.persistent.map((c) => c.name)).size, p.persistent.length, '持續效果不重複');
    if (p.peek) assert.equal(g.players[g.active], p, 'peek 只存在回合玩家身上');
  }
  const items = Object.fromEntries(Object.keys(D.ITEM_SUPPLY).map((k) => [k, g.itemSupply[k] + g.players.flatMap((p) => p.items).filter((x) => x === k).length]));
  assert.deepEqual(items, D.ITEM_SUPPLY, '道具供應 + 已製作 = 12');
  assert.ok(Number.isInteger(g.turn) && g.turn >= 0 && g.turn < g.players.length, `turn ${g.turn}`);
  if (g.status === 'play') {
    assert.equal(g.turn, g.pending.length ? g.players.findIndex((p) => p.id === g.pending[0].who) : g.active);
    assert.ok(g.ts, 'g.ts 在遊戲進行中一定存在'); assert.ok(['birdsong', 'daylight', 'evening'].includes(g.phase), `phase ${g.phase}`); assert.equal(g.ts.seat, g.active);
    if (g.players[g.active].faction === 'marquise') { assert.ok(g.ts.actionsLeft >= 0, `actionsLeft ${g.ts.actionsLeft}`); assert.ok(g.ts.marchLeft === 0 || g.ts.marchLeft === 1); }
  }
  if (g.battle) assert.ok(g.pending.length, '戰鬥進行中一定有人在等決定');
  if (g.status === 'over') assert.deepEqual([g.pending.length, g.battle], [0, null]);
  assert.ok(g.log.length <= 50);
}
const seen = {}; // 覆蓋率
const hit = (k) => { seen[k] = (seen[k] || 0) + 1; };
const myW = (g, p) => CL.filter((c) => w(g, c, p.id));
function randomAction(g, p) { // 看盤面造一個「多半合法」的動作；不合法的由 act 丟使用者錯誤
  const m = p.faction === 'marquise', hand = p.hand, card = hand.length ? pick(hand) : { id: -1, cost: [] };
  const ws = myW(g, p), at = (type) => CL.filter((c) => g.board[c].buildings.some((b) => b.pid === p.id && b.type === type));
  const kind = pick(['march', 'march', 'battle', 'recruit', 'build', 'build', 'build', 'overwork', 'craft', 'craft', 'bird', 'tax-collector', 'codebreakers', 'stand-and-deliver', 'royal-claim', 'end-phase', 'end-phase']);
  switch (kind) {
    case 'march': { const from = ws.length ? pick(ws) : pick(CL); return { type: 'march', from, to: pick(MAPADJ[from]), n: 1 + rnd(Math.max(1, w(g, from, p.id))) }; }
    case 'battle': return { type: 'battle', clearing: ws.length ? pick(ws) : pick(CL) };
    case 'recruit': return { type: 'recruit' };
    case 'build': {
      const building = pick(['sawmill', 'workshop', 'recruiter']), ruled = CL.filter((c) => R.ruler(g, c) === p.id), clearing = ruled.length && rnd(8) ? pick(ruled) : pick(CL);
      const cost = D.MARQUISE.costs[Math.min(5, CL.reduce((n, c) => n + g.board[c].buildings.filter((b) => b.pid === p.id && b.type === building).length, 0))], wood = {};
      for (const c of shuffle([clearing, ...CL])) { const have = g.board[c].tokens.filter((t) => t.pid === p.id && t.type === 'wood').length, need = cost - Object.values(wood).reduce((a, b) => a + b, 0); if (need > 0 && have) wood[c] = Math.min(have, need); }
      return { type: 'build', building, clearing, wood };
    }
    case 'overwork': { const sm = at('sawmill'); return { type: 'overwork', card: card.id, clearing: sm.length ? pick(sm) : pick(CL) }; }
    case 'craft': { const wk = at(m ? 'workshop' : 'roost'); return { type: 'craft', card: card.id, clearings: card.cost.map((s) => { const ok = wk.filter((c) => s === 'wild' || D.MAP[c].suit === s); return ok.length ? pick(ok) : pick(CL); }) }; }
    case 'bird': return { type: 'spend-bird', card: (hand.find((c) => c.suit === 'bird') ?? card).id };
    case 'tax-collector': return { type: 'tax-collector', clearing: ws.length ? pick(ws) : pick(CL) };
    default: return { type: kind };
  }
}
function randomReply(g) { // 只用 view 給的選項回覆
  const head = g.pending[0], v = R.view(g, head.who).pending, p = pl(g, head.who);
  switch (head.kind) {
    case 'ambush': case 'foil': case 'field-hospital': return { type: head.kind, card: v.cards.length && rnd(2) ? pick(v.cards) : null }; // 誘餌題的 cards 是空的，只能放棄
    case 'battle-effects': return { type: head.kind, use: sample(v.options, rnd(v.options.length + 1)) };
    case 'hits': return { type: 'hits', pieces: sample(v.options, v.n) };
    case 'discard': return { type: 'discard', cards: sample(p.hand.map((c) => c.id), v.n) };
    case 'place-wood': return { type: head.kind, clearings: sample(v.clearings, v.n) };
    case 'burrow-bank': return { type: head.kind, use: rnd(2) === 0 };
    case 'command-warren': return { type: head.kind, clearing: v.clearings.length && rnd(3) ? pick(v.clearings) : null };
    case 'cobbler': { if (!v.moves.length || !rnd(3)) return { type: head.kind, from: null }; const m = pick(v.moves); return { type: head.kind, from: m.from, to: m.to, n: 1 + rnd(m.max) }; }
    default: throw new Error(`沒處理 ${head.kind}`);
  }
}
const GIFTS = ['Better Burrow Bank', 'Command Warren', 'Cobbler', 'Stand and Deliver!', 'Royal Claim', 'Tax Collector', 'Codebreakers', 'Scouting Party', 'Armorers', 'Sappers', 'Brutal Tactics'];
let CUR = null; // 目前這局，失敗時印出來
let QUIET = false; // 突變檢查時隨機模擬本來就會失敗，不印診斷
function fuzzGame() {
  const g = fresh({ keep: pick(D.CORNERS), leader: pick(Object.keys(D.LEADERS)), order: rnd(2) ? ['marquise', 'eyrie'] : ['eyrie', 'marquise'] });
  CUR = g;
  for (const p of g.players) for (const name of sample(GIFTS, rnd(4))) { const i = g.deck.findIndex((c) => c.name === name); if (i >= 0 && !p.persistent.some((c) => c.name === name)) p.persistent.push(...g.deck.splice(i, 1)); } // 讓各種持續效果都有機會被用到
  if (rnd(3) === 0) for (let i = 3 + rnd(4); i > 0; i--) { const c = pick(CL); if (R.canPlace(g, 'M', c, 'wood')) R.place(g, 'M', c, 'wood'); } // 木頭不夠放的情況
  if (rnd(3) === 0) pl(g, 'M').vp = 20 + rnd(9); // 讓一部分的局真的打到 30 分
  R.settle(g); invariants(g);
  let turns = 0, ts0 = null;
  for (let step = 0; g.status === 'play' && turns <= 120; step++) {
    assert.ok(step < 6000, '模擬沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; if (turns > 120) break; }
    const head = g.pending[0], who = head ? head.who : g.players[g.active].id, p = pl(g, who);
    if (head) {
      hit('pending:' + head.kind);
      if (rnd(6) === 0) { R.autoPlay(g, who); hit('autoPlay'); } else { const a = randomReply(g); R.act(g, who, a); }
    } else if (rnd(25) === 0) { R.autoPlay(g, who); hit('autoPlay'); } else {
      const a = randomAction(g, p), before = rnd(3) === 0 ? snap(g) : null;
      try { R.act(g, who, a); hit(a.type); } catch (e) { if (!e.user) throw e; hit('refused'); if (before) assert.equal(snap(g), before, `被拒絕的動作動到狀態 ${JSON.stringify(a)}`); }
    }
    invariants(g);
    if (g.battle) hit('battle');
    for (const q of g.players) if (q.peek) { // 隱私：對手的 view 不能有 peek
      const ov = R.view(g, g.players.find((x) => x !== q).id); assert.ok(!('peek' in ov) && !JSON.stringify(ov).includes('"peek"'), 'peek 洩漏給對手'); hit('peek');
    }
    if (step % 7 === 0) for (const q of g.players) { const v = R.view(g, q.id); JSON.stringify(v); assert.ok(v.players.every((x) => !('hand' in x) && !('peek' in x)), 'players 公開欄位含手牌或 peek'); }
  }
  return g;
}
test('fuzz: 200 random two-player games keep every invariant after every step (cards, pieces, slots, items, turn, ts, wood, privacy)', () => {
  let over = 0, t0 = Date.now();
  for (let i = 0; i < 200; i++) {
    try { if (fuzzGame().status === 'over') over++; } catch (e) { if (!QUIET) console.error('FUZZ 失敗的狀態：', JSON.stringify(CUR)); throw e; }
  }
  assert.ok(over > 0, '模擬中至少有一局打到 30 分結束');
  for (const k of ['march', 'build', 'recruit', 'craft', 'battle', 'overwork', 'spend-bird', 'tax-collector', 'codebreakers', 'stand-and-deliver', 'royal-claim', 'end-phase', 'refused', 'autoPlay', 'peek', 'pending:field-hospital', 'pending:discard', 'pending:place-wood', 'pending:burrow-bank', 'pending:command-warren', 'pending:cobbler', 'pending:ambush']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  // 核心的 hits / foil 是罕見路徑（要防守方戰士不夠、剩下的棋子又有不同種類），root.test.js 的核心模擬刻意覆蓋；這裡只計數、不要求，免得隨機抽中才過
  if (process.env.ROOT_FUZZ_STATS) console.log('fuzz 覆蓋', over, '局結束', Date.now() - t0, 'ms', JSON.stringify(seen));
});

// ======== 2 到 4 人隨機模擬（M1）：支配卡、選對象、離開，每一步檢查不變量 ========
// 多人局用假派系（root-testkit.js）。假派系白天能 march / battle / end-phase，加上共用的 activate-dominance / take-dominance。
function invariantsM(g, ctx) {
  const all = [...g.deck, ...g.discard, ...g.availableDominance, ...g.players.flatMap((p) => [...p.hand, ...p.persistent, ...(p.dominance ? [p.dominance] : [])])].map((c) => c.id);
  const decree = g.players.flatMap((p) => (p.decree ? Object.values(p.decree).flat() : [])), viz = decree.filter((c) => c.vizier), rest = decree.filter((c) => !c.vizier).map((c) => c.id);
  const ids = [...all, ...rest].sort((a, b) => a - b), total = g.players.length >= 3 ? 54 : 50;
  const want = [...Array.from({ length: 50 }, (_, i) => i), ...(total === 54 ? [52, 53, 54, 55] : [])]; // id 不連續：50、51 是 Loyal Vizier（在命令表，不算在牌堆的總數裡），支配卡是 52 到 55
  assert.deepEqual(ids, want, `${g.players.length} 人：${total} 張牌每張恰在一處（手牌 + 牌堆 + 棄牌 + 可被拿取區 + 打出區 + 持續效果 + 命令表）`);
  assert.equal(new Set(all).size, all.length, '沒有重複'); assert.ok(viz.every((c) => c.id >= 50 && c.id <= 51), 'Loyal Vizier 只有 50、51（支配卡用 52 到 55）');
  if (g.players.length === 2) { assert.ok(![...all, ...rest].some((id) => id >= 50), '2 人局沒有支配卡'); assert.deepEqual(g.availableDominance, []); }
  assert.ok(g.discard.every((c) => c.kind !== 'dominance'), '支配卡不會在棄牌堆');
  assert.ok(g.availableDominance.every((c) => c.kind === 'dominance' && c.id >= 52), '可被拿取區只放支配卡');
  for (const p of g.players) {
    assert.ok(p.dominance === null || (p.dominance.kind === 'dominance' && p.noScore === true), '啟動 = 打出區有牌且 noScore'); assert.ok(p.noScore === !!p.dominance, 'noScore 只因啟動而來');
    assert.ok(!p.hand.concat(p.persistent).some((c) => c.kind === 'dominance' && c === p.dominance), '啟動的牌不在手牌裡');
    if (p.dominance) assert.equal(p.vp, ctx.frozen[p.id] ?? (ctx.frozen[p.id] = p.vp), '啟動之後分數不變');
    if (p.dominance) assert.ok(p.vp >= D.DOMINANCE_VP, '啟動時至少 10 分');
  }
  assert.ok(Number.isInteger(g.turn) && g.players[g.turn], 'g.turn 是座位'); assert.ok(g.players[g.active].in || g.players.filter((p) => p.in).length < 2, 'g.active 是還在局內的人');
  if (g.status === 'play') assert.ok(g.players[g.turn].in, '輪到決定的人還在局內');
  assert.ok(g.turnNo >= ctx.no, 'turnNo 不倒退'); ctx.no = g.turnNo;
  for (const p of g.players) assert.ok(Number.isInteger(p.vp) && p.vp >= 0);
  assert.ok(g.log.length <= 50);
}
// 每種待決定用 view 給的選項回覆（多人版）
function replyM(g) {
  const head = g.pending[0], v = R.view(g, head.who).pending, p = pl(g, head.who);
  switch (head.kind) {
    case 'burrow-bank': return { type: head.kind, use: rnd(2) === 0, ...(v.targets && rnd(4) ? { target: pick(v.targets) } : {}) }; // 偶爾沒給對象：只有一位能省略，多位會被拒絕
    case 'command-warren': { const cs = v.clearings; if (!cs.length || !rnd(3)) return { type: head.kind, clearing: null }; const c = pick(cs); return { type: head.kind, clearing: c, ...(v.targets?.[c]?.length > 1 ? { target: pick(v.targets[c]) } : {}) }; }
    case 'setup-corner': return { type: head.kind, clearing: pick(v.corners) };
    default: return randomReply(g);
  }
}
function actionM(g, p) {
  const ws = myW(g, p), kind = pick(['march', 'march', 'battle', 'battle', 'end-phase', 'end-phase', 'end-phase', 'activate', 'take', 'sad', 'cb', 'spend']);
  const foes = g.players.filter((q) => q !== p && q.in);
  switch (kind) {
    case 'march': { const from = ws.length ? pick(ws) : pick(CL); return { type: 'march', from, to: pick(MAPADJ[from]), n: 1 + rnd(Math.max(1, w(g, from, p.id))) }; }
    case 'battle': { const c = ws.length ? pick(ws) : pick(CL), f = R.T.foesAt(g, p.id, c); return { type: 'battle', clearing: c, ...(f.length && rnd(3) ? { target: pick(f) } : rnd(5) === 0 ? { target: pick(foes).id } : {}) }; }
    case 'activate': { const c = p.hand.find((x) => x.kind === 'dominance'); return { type: 'activate-dominance', card: (c ?? pick(p.hand.length ? p.hand : [{ id: -1 }])).id }; }
    case 'take': return { type: 'take-dominance', card: (g.availableDominance.length ? pick(g.availableDominance) : { id: 52 }).id, pay: (p.hand.length ? pick(p.hand) : { id: -1 }).id };
    case 'sad': return { type: 'stand-and-deliver', ...(rnd(2) ? { target: pick(foes).id } : {}) };
    case 'cb': return { type: 'codebreakers', ...(rnd(2) ? { target: pick(foes).id } : {}) };
    case 'spend': return { type: 'spend-bird', card: (p.hand.find((c) => c.suit === 'bird') ?? { id: -1 }).id };
    default: return { type: 'end-phase' };
  }
}
const SEATING = [['M', 'E'], ['E', 'M'], ['M', 'E', 'A'], ['A', 'M', 'E'], ['E', 'A', 'M'], ['M', 'E', 'A', 'B'], ['B', 'E', 'A', 'M'], ['A', 'B', 'M', 'E']];
let CURM = null; const seenM = {}; const hitM = (k) => { seenM[k] = (seenM[k] || 0) + 1; };
function fuzzGameM(maxTurns = 90) {
  const order = pick(SEATING), n = order.length, g = game(n, { order, keep: pick(D.CORNERS), leader: pick(Object.keys(D.LEADERS)) }); CURM = g;
  g.availableDominance.length = 0; const ctx = { frozen: {}, no: g.turnNo };
  for (const p of g.players) for (const name of sample(GIFTS, rnd(4))) { const i = g.deck.findIndex((c) => c.name === name); if (i >= 0 && !p.persistent.some((c) => c.name === name)) p.persistent.push(...g.deck.splice(i, 1)); }
  if (n >= 3) for (const p of g.players) { if (rnd(2)) { const i = g.deck.findIndex((c) => c.kind === 'dominance'); if (i >= 0) p.hand.push(...g.deck.splice(i, 1)); } if (rnd(2)) p.vp = 8 + rnd(25); } // 讓支配卡有機會被啟動、也有機會直接到 30
  for (const p of g.players) if (rnd(3) === 0) for (let i = 1 + rnd(3); i > 0; i--) { const c = pick(CL); if (R.canPlace(g, p.id, c, 'warrior')) R.place(g, p.id, c, 'warrior', 1 + rnd(4)); } // 多一點戰士，戰鬥與統治才有機會發生
  R.settle(g); invariantsM(g, ctx);
  let turns = 0, ts0 = null, left = 0;
  for (let step = 0; g.status === 'play' && turns <= maxTurns; step++) {
    assert.ok(step < 9000, '模擬沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    if (n >= 3 && left < n - 2 && rnd(160) === 0) { const q = pick(g.players.filter((x) => x.in)); R.leave(g, q.id); left++; hitM('leave'); invariantsM(g, ctx); if (g.status !== 'play') break; continue; }
    const head = g.pending[0], who = head ? head.who : g.players[g.active].id, p = pl(g, who);
    if (!p.in) { R.settle(g); assert.ok(g.players[g.turn].in || g.status !== 'play', '離開的人不能卡住遊戲'); continue; }
    const before = rnd(3) === 0 ? snap(g) : null;
    try {
      if (head) { hitM('pending:' + head.kind); if (rnd(6) === 0) { R.autoPlay(g, who); hitM('autoPlay'); } else R.act(g, who, replyM(g)); }
      else if (rnd(20) === 0) { R.autoPlay(g, who); hitM('autoPlay'); }
      else { const a = actionM(g, p); R.act(g, who, a); hitM(a.type); if (a.type === 'battle' && a.target) hitM('battle:target'); }
    } catch (e) { if (!e.user) throw e; hitM('refused'); if (before) assert.equal(snap(g), before, '被拒絕的動作動到狀態'); }
    invariantsM(g, ctx);
    if (g.battle) hitM('battle');
    if (n >= 3 && step % 9 === 0) for (const q of g.players) { // 隱私：別人的 view 看不到我手上的支配卡內容與 peek
      const v = R.view(g, q.id), json = JSON.stringify(v); assert.ok(v.players.every((x) => !('hand' in x) && !('peek' in x)));
      for (const o of g.players) if (o !== q) for (const c of o.hand.filter((x) => x.kind === 'dominance')) assert.ok(!json.includes(`"id":${c.id},"name":"Dominance"`) || g.availableDominance.some((x) => x.id === c.id) || o.dominance?.id === c.id, '手上的支配卡洩漏給別人');
    }
  }
  return g;
}
test('fuzz (M1): 240 random games with 2, 3 and 4 players (the test factions fill the table) keep every invariant after every step — 54-card conservation, dominance never in the discard, frozen score after activation, active and turn are players still in, turnNo never goes back, refused acts change nothing', () => multi(() => {
  const by = {}; let t0 = Date.now();
  for (let i = 0; i < 240; i++) {
    let g; try { g = fuzzGameM(); } catch (e) { if (!QUIET) console.error('FUZZ(M1) 失敗的狀態：', JSON.stringify(CURM)); throw e; }
    const k = g.players.length + '人'; (by[k] ??= { n: 0, over: 0, dom: 0 }).n++; if (g.status === 'over') by[k].over++; if (g.players.some((p) => p.dominance)) by[k].dom++;
  }
  for (const k of ['activate-dominance', 'take-dominance', 'refused', 'autoPlay', 'march', 'battle', 'end-phase', 'battle:target', 'pending:burrow-bank', 'pending:command-warren', 'pending:discard', 'leave', 'stand-and-deliver', 'codebreakers']) assert.ok(seenM[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seenM)}`);
  for (const k of ['2人', '3人', '4人']) assert.ok(by[k]?.n >= 20, `${k} 的局數太少：${JSON.stringify(by)}`);
  assert.ok(by['3人'].dom + by['4人'].dom > 0, '至少有一局有人啟動支配卡');
  if (process.env.ROOT_FUZZ_STATS) console.log('fuzz(M1) 局數與結束', JSON.stringify(by), Date.now() - t0, 'ms', JSON.stringify(seenM));
}));

// ======== M1 突變檢查：故意弄壞多人／支配卡的規則（副本寫到系統暫存目錄），對應的測試必須失敗 ========
// 四個引擎檔（root.js、root-game.js、root-marquise.js、root-eyrie.js）每次都複製一份到暫存目錄、套上突變、require 進來，跟正在跑的那一份互不污染。
const os = require('node:os');
function loadMutant(patches) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'root-m1-mut-'));
  try {
    for (const f of ['root.js', 'root-game.js', 'root-marquise.js', 'root-eyrie.js', 'root-alliance.js', 'root-vagabond.js', 'root-data.js']) {
      let src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      for (const [from, to] of patches[f] ?? []) { assert.equal(src.split(from).length - 1, 1, `突變來源要剛好出現一次（${f}）：${from}`); src = src.replace(from, to); }
      fs.writeFileSync(path.join(tmp, f), src.replaceAll("require('./game')", `require('${path.join(__dirname, 'game')}')`));
    }
    const R2 = require(path.join(tmp, 'root-game.js'));
    return { R2, tmp };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
function purge(tmp) { for (const k of Object.keys(require.cache)) if (k.startsWith(tmp)) delete require.cache[k]; fs.rmSync(tmp, { recursive: true, force: true }); }
const MUT_M = [
  // [檔, 原文, 改壞, 應該抓到它的測試名稱, 說明]
  ['root.js', "const toDiscard = (g, card) => (card.kind === 'dominance' ? g.availableDominance : g.discard).push(card);", 'const toDiscard = (g, card) => g.discard.push(card);', /^3\.3\.3 a dominance card spent|^3\.3\.3 toDiscard|^3\.3\.3 every place|^fuzz \(M1\)/, '支配卡進了棄牌堆而不是可被拿取區'],
  ['root.js', "if (p.noScore) return;", '', /^3\.3\.1 after activating|^3\.3\.1 score\(\)|^fuzz \(M1\)/, '啟動後仍然得分'],
  ['root.js', "if (card.kind === 'dominance') err('支配卡不能製作'); // 2.1.6", '', /^3\.3\.3 dominance cards cannot be crafted|^2\.1\.6/, '支配卡可以被製作'],
  ['root.js', "deck: shuffle(buildDeck({ dominance: players.length >= 3 })),", 'deck: shuffle(buildDeck({ dominance: true })),', /^5\.1\.3 the deck|^5\.1 create|^fuzz \(M1\)/, '2 人局也放進支配卡'],
  ['root.js', "deck: shuffle(buildDeck({ dominance: players.length >= 3 })),", 'deck: shuffle(buildDeck({ dominance: false })),', /^5\.1\.3 the deck|^5\.1 create|^fuzz \(M1\)/, '3 到 4 人局沒有支配卡'],
  ['root.js', "if (!g.deck.length) { if (!g.discard.length) break; g.deck = shuffle(g.discard); g.discard = []; }", "if (!g.deck.length) { if (!g.discard.length && !g.availableDominance.length) break; g.deck = shuffle([...g.discard, ...g.availableDominance]); g.discard = []; g.availableDominance = []; }", /^3\.3\.3 reshuffle|^fuzz \(M1\)/, '可被拿取區的牌被洗回牌堆'],
  ['root.js', "const free = shuffle(keys.filter((f) => !taken.includes(f)));", "const free = shuffle(keys.slice());", /^5\.1\.1 create/, '補派系時不排除已被選走的（會重複）'],
  ['root.js', ".sort((a, b) => (FACTIONS[facs[a]].setupOrder ?? 99) - (FACTIONS[facs[b]].setupOrder ?? 99));", ".sort((a, b) => a - b);", /^5\.1\.7 setup order|^5\.1\.7 the setup chain/, '設定順序用座位而不是 setupOrder'],
  ['root-game.js', "if (dominanceWins(g, p)) { R.win(g, p.id, `${p.name} 的支配卡（${p.dominance.suit}）達成勝利條件，獲勝`); return true; }", '', /^3\.3\.1 (I|II)|^3\.3\.1 timing|^3\.3\.1 a dominance card only|^fuzz \(M1\)/, '勝利檢查被拿掉'],
  ['root-game.js', "      if (dominanceWins(g, p)) {", "      if (g.ts.once.late && dominanceWins(g, p)) {", /^3\.3\.1 (I|II)|^3\.3\.1 timing|^fuzz \(M1\)/, '勝利檢查不在鳥歌開始（改成永遠不跑）'],
  ['root-game.js', "    bank(g, p) {\n      if (dominanceWins(g, p))", "    bank(g, p) {\n      g.ts.step = 'enter'; if (has(p, 'Better Burrow Bank')) R.ask(g, p.id, 'burrow-bank');\n      if (dominanceWins(g, p))", /^3\.3\.1 timing/, '勝利檢查排在 Better Burrow Bank 之後（不是鳥歌的最前面）'],
  ['root-game.js', "if (suit === 'bird') return D.CORNERS.some((c) => R.ruler(g, c) === p.id && R.ruler(g, D.OPPOSITE[c]) === p.id);", "if (suit === 'bird') return D.CORNERS.filter((c) => R.ruler(g, c) === p.id).length >= 2;", /^3\.3\.1 II/, '鳥支配只要統治任兩個角落（不必對角）'],
  ['root-game.js', ".length >= 3;\n}", ".length >= 2;\n}", /^3\.3\.1 I fox/, '狐兔鼠支配只要 2 個空地'],
  ['root-game.js', "CL.filter((c) => D.MAP[c].suit === suit && R.ruler(g, c) === p.id)", "CL.filter((c) => R.ruler(g, c) === p.id)", /^3\.3\.1 I fox/, '狐兔鼠支配不看花色'],
  ['root-game.js', "if (p.vp < D.DOMINANCE_VP) err(", "if (false) err(", /^3\.3\.1 activate/, '分數不足 10 也能啟動'],
  ['root-game.js', "if (p.dominance) err('你已經啟動了一張支配卡，不能換成別張'); // 3.3.2", "", /^3\.3\.2 an activated/, '可以換成別張支配卡'],
  ['root-game.js', "p.dominance = card; p.noScore = true;", "p.dominance = card;", /^3\.3\.1 (activate|after)|^fuzz \(M1\)/, '啟動沒有移除計分標記'],
  ['root-game.js', "if (!fits(pay, avail.suit)) err('要花一張相同花色的牌（鳥牌通用）');", "", /^3\.3\.4 take: during/, '拿取不檢查花色'],
  ['root-game.js', "p.hand.splice(p.hand.indexOf(pay), 1); R.toDiscard(g, pay);", "p.hand.splice(p.hand.indexOf(pay), 1); g.discard.push(pay);", /^3\.3\.4 take: paying/, '付出的支配卡進了棄牌堆'],
  ['root-game.js', "const withCards = (g, pid) => enemies(g, pid).filter((q) => q.hand.length > 0).map((q) => q.id);", "const withCards = (g, pid) => enemies(g, pid).filter((q) => q.hand.some((c) => c.kind !== 'ambush')).map((q) => q.id);", /^hidden: the Stand and Deliver!|^target: Stand and Deliver!/, 'Stand and Deliver! 的名單用了手牌內容（沒有非伏擊牌的人被排除）'],
  ['root-game.js', "const pickTarget = (given, cands) => { const bad = targetWhy(given, cands); if (bad) err(bad); return given ?? cands[0]; };", "const pickTarget = (given, cands) => { if (given == null) return cands[0]; const bad = targetWhy(given, cands); if (bad) err(bad); return given; };", /^target: pickTarget|^target: Marquise battle|^target: Stand and Deliver!|^target: Better Burrow/, '多個對象沒給 target 時不丟錯（預設第一個）'],
  ['root-game.js', "(given == null ? (cands.length === 1 ? null : cands.length ? '請選擇對象' : '沒有合法的對象') : cands.includes(given) ? null : '這個對象現在不能選')", "(given == null ? (cands.length ? '請選擇對象' : '沒有合法的對象') : cands.includes(given) ? null : '這個對象現在不能選')", /^target: pickTarget|^target: Marquise battle|^target: Stand and Deliver!/, '只有一個對象時也要求給 target（不能省略）'],
  ['root-game.js', "(given == null ? (cands.length === 1 ? null : cands.length ? '請選擇對象' : '沒有合法的對象') : cands.includes(given) ? null : '這個對象現在不能選')", "(given == null ? (cands.length === 1 ? null : cands.length ? '請選擇對象' : '沒有合法的對象') : null)", /^target: pickTarget|^target: Marquise battle|^target: Stand and Deliver!|^target: Better Burrow|^target: Codebreakers/, '給了不在名單裡的 target 也放行'],
  ['root-game.js', "const enemies = (g, pid) => g.players.filter((q) => q.id !== pid && q.in);", "const enemies = (g, pid) => g.players.filter((q) => q.id !== pid);", /^target: a player who left|^target: Stand and Deliver!|^leave: /, '離開的人還是合法對象'],
  ['root-game.js', "const foes = foesAt(g, p.id, c); return foes.length ? pickTarget(given, foes) : given ?? enemies(g, p.id)[0]?.id;", "return given ?? enemies(g, p.id)[0]?.id;", /^target: Marquise battle|^target: Command Warren|^target: Better Burrow/, '戰鬥的對象沒有驗證（不檢查對方在那個空地有沒有棋子）'],
  ['root-game.js', "T.begin(g, nextSeat(g));", "T.begin(g, (g.active + 1) % g.players.length);", /^leave: the turn passes|^leave: the active player/, 'leave 後輪到離線的人'],
  ['root-game.js', "if (!p.in) { if (nextSeat(g) < 0) return false; nextTurn(g); return true; }", "if (!p.in) return false;", /^leave: the active player|^fuzz \(M1\)/, '回合玩家離開時沒有交棒'],
  ['root-game.js', "R.draw(g, p.id, 1); R.draw(g, e.id, 1);", "R.draw(g, p.id, 1); R.draw(g, enemies(g, p.id)[0].id, 1);", /^target: Better Burrow Bank/, 'Better Burrow Bank 永遠讓第一位敵人抽（不看 target）'],
  ['root-game.js', "const e = byId(g, pickTarget(a.target, enemies(g, p.id).map((q) => q.id)));\n  p.peek", "const e = enemies(g, p.id)[0];\n  p.peek", /^target: Codebreakers/, 'Codebreakers 永遠看第一位敵人（不看 target）'],
  ['root-game.js', "const choice = (key, cands) => (cands.length > 1 ? { [key]: cands } : {});", "const choice = (key, cands) => ({ [key]: cands });", /^3 到 4 人|^target: Better Burrow Bank|^1\.5 Better Burrow|^Better Burrow Bank/, '2 人局的 view 多了 targets 欄位（形狀改變）'],
  ['root-marquise.js', "const discard = (g, p, card) => { p.hand.splice(p.hand.indexOf(card), 1); R.toDiscard(g, card); };", "const discard = (g, p, card) => { p.hand.splice(p.hand.indexOf(card), 1); g.discard.push(card); };", /^3\.3\.3 a dominance card spent|^fuzz \(M1\)/, 'Overwork／花鳥牌繞過 toDiscard'],
  ['root.js', "g.active = Math.max(0, g.players.findIndex((p) => p.in));", "g.active = 0;", /^leave during setup/, '座位 0 在設定中離開，先手還是座位 0'],
  ['root.js', "const p = byId(g, id), more = p.in && FACTIONS[p.faction].setup?.(g, p);", "const p = byId(g, id), more = FACTIONS[p.faction].setup?.(g, p);", /^leave during setup|^fuzz \(M1\)/, '離開的人還是被叫去設定'],
];
test('mutation (M1): deliberately broken copies (written to the temp dir) of the multi-player and dominance rules make the matching tests fail — at least 15, each caught', () => {
  const real = R, testsAll = tests.filter(([n]) => !/^mutation/.test(n)); let caught = 0; const uncaught = []; QUIET = true;
  assert.ok(MUT_M.length >= 15, `突變要至少 15 個，現在 ${MUT_M.length}`);
  try {
    for (const [file, from, to, re, what] of MUT_M) {
      assert.deepEqual(testsAll.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } }), [], `未突變時「${what}」對應的測試必須通過`);
      assert.ok(testsAll.some(([n]) => re.test(n)), `沒有測試命中 ${re}（${what}）`);
      const { R2, tmp } = loadMutant({ [file]: [[from, to]] });
      try {
        R = R2; // 測試用 R 與 kit 都換成突變版；套件登記的 Eyrie 回合是 stub，跟 useTestEyrie 一樣
        useTestEyrie(R2);
        const failed = testsAll.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });
        if (failed.length) caught++; else uncaught.push(what);
      } finally { R = real; purge(tmp); }
    }
  } finally { R = real; QUIET = false; }
  assert.deepEqual(uncaught, [], `沒被抓到的突變：${uncaught.join('；')}`); assert.equal(caught, MUT_M.length);
  if (process.env.ROOT_FUZZ_STATS) console.log(`M1 突變 ${MUT_M.length} 個，抓到 ${caught} 個`);
});

// ======== 突變檢查：故意弄壞 root-marquise.js / root-game.js，對應的測試必須失敗 ========
// 每個突變都載入一份全新的 root.js + 被改過的檔案，不會污染正在跑的那一份
function loadFresh(patches) {
  const cache = {};
  const load = (file, deps) => {
    let src = fs.readFileSync(path.join(__dirname, file), 'utf8');
    for (const [from, to] of patches[file] ?? []) { assert.equal(src.split(from).length - 1, 1, `突變來源要剛好出現一次：${from}`); src = src.replace(from, to); }
    const f = path.join(__dirname, file.replace('.js', '.mutant.js')), m = new Module(f, module);
    m.filename = f; m.paths = Module._nodeModulePaths(__dirname);
    const req = m.require.bind(m);
    m.require = (id) => deps[id] ?? (id === './root-marquise' ? (cache.marquise ??= load('root-marquise.js', deps)) : req(id));
    m._compile(src, f);
    return m.exports;
  };
  const root = load('root.js', {});
  return load('root-game.js', { './root': root });
}
const Module = require('node:module');
const MUTANTS = [
  ['root-marquise.js', 'M.costs[onMap], a.wood', 'M.costs[onMap + 1], a.wood', /^6\.5\.4 build: cost = costs|^6\.5\.4 build: the cost is in the right column/, 'build reads the wrong cost column'],
  ['root-marquise.js', 'M.points[type][onMap]', 'M.points[type][onMap - 1]', /^6\.5\.4 build: cost = costs/, 'build scores from the wrong VP column'],
  ['root-marquise.js', "const n = Math.min(at.length, R.supply(g, p.id, 'warrior'));", 'const n = at.length;', /^6\.5\.3 \/ 2\.5 recruit is limited/, 'recruit ignores the warrior supply'],
  ['root-marquise.js', 'if (g.ts.recruited) err(', 'if (false) err(', /^6\.5\.3 recruit: one warrior/, 'recruit can be taken twice a turn'],
  ['root-marquise.js', 'if (!comp.has(x)) err(', 'if (false) err(', /^6\.5\.4 II build: wood may come/, 'wood from clearings that are not connected through ruled ones'],
  ['root-marquise.js', 'g.ts.actionsLeft += M.birdBonus;', 'g.ts.actionsLeft += 0;', /^6\.5 bird cards/, 'bird extra action ignored'],
  ['root-marquise.js', "if (g.ts.step !== 'craft') err('製作要在行動之前');", '', /^4\.1 \/ 6\.5 craft: any number/, 'craft allowed after actions'],
  ['root-marquise.js', "D.marquiseDraw(T.onMap(g, p.id, 'recruiter'))", '1', /^6\.6 evening draw/, 'evening draw without the recruiter bonus'],
  ['root-marquise.js', 'g.ts.actionsLeft--; g.ts.marchLeft = 0;', 'g.ts.actionsLeft--;', /^6\.5\.2 march: taking any other action forfeits/, 'march second move not forfeited'],
  ['root-marquise.js', "if (R.ruler(g, c) !== p.id) err('你必須統治這個空地才能建造');", '', /^6\.5\.4 I-II build: you must rule/, 'build without ruling the clearing'],
  ['root-marquise.js', 'if (!fits(card, MAP[c].suit)) err(', 'if (false) err(', /^6\.5\.5 overwork/, 'overwork accepts any card suit'],
  ['root-marquise.js', 'for (let i = 0; i < n; i++) tokens.splice(', 'for (let i = 0; i < 0; i++) tokens.splice(', /^6\.5\.4 wood is real tokens|^6\.5\.4 build: cost = costs/, 'build does not remove the paid wood'],
  ['root-marquise.js', 'if (g.ts.actionsLeft < 1) err(', 'if (false) err(', /^6\.5 three actions/, 'actions are not limited'],
  ['root-marquise.js', 'if (mills.length <= room) for', 'if (true) for', /^6\.4 birdsong: wood supply is 8/, 'wood ignores the supply cap'],
  ['root-game.js', 'once: {}, ...TURNS', 'once: g.ts?.once ?? {}, ...TURNS', /^1\.5 g\.ts is rebuilt/, 'once-flags are not reset between turns'],
  ['root-game.js', "if (has(p, 'Cobbler') && moves(g, p).length) R.ask(g, p.id, 'cobbler');", '', /^Cobbler/, 'Cobbler skipped'],
  ['root-game.js', "R.PRIVATE.push('peek');", '', /^Codebreakers/, 'peek is a public player field'],
  ['root-game.js', 'if (me?.peek) v.peek = structuredClone(me.peek);', 'const o = g.players.find((q) => q.peek); if (o) v.peek = structuredClone(o.peek);', /^Codebreakers/, 'peek leaks to the opponent in view()'],
  ['root-game.js', "R.score(g, e.id, 1, 'Stand and Deliver!');", '', /^Stand and Deliver!/, 'Stand and Deliver! gives the enemy no point'],
  ['root-game.js', 'R.draw(g, p.id, 1); R.draw(g, e.id, 1);', 'R.draw(g, p.id, 1);', /^Better Burrow Bank/, 'Better Burrow Bank: the enemy does not draw'],
  ['root-game.js', "if (p.faction === 'marquise') R.ask(g, p.id, 'field-hospital'", "if (false) R.ask(g, p.id, 'field-hospital'", /^Tax Collector/, 'Tax Collector never triggers Field Hospitals'],
  ['root-game.js', 'CL.filter((c) => R.ruler(g, c) === p.id).length', 'CL.filter((c) => R.ruler(g, c) === p.id).length * 2', /^Royal Claim/, 'Royal Claim scores double'],
  ['root-game.js', 'g.ts.step = \'end\'; R.discardDownTo(g, p.id, D.HAND_LIMIT);', "g.ts.step = 'end';", /^6\.6 evening: more than 5/, 'hand limit not enforced'],
  ['root-game.js', 'if (freeLeft(g, p)) return false; T.endPhase(g); return true;', 'return false;', /^1\.5 birdsong runs straight/, 'birdsong never auto-advances'],
  ['root-game.js', '    h.fn(g, p, a);\n    g.turnNo++;', '    h.fn(g, p, a);', /^1\.5 every successful free action bumps turnNo/, 'free actions do not restart the timer'],
  ['root-game.js', "if (!phases.includes(g.phase)) err(", 'if (false) err(', /^1\.5 wrong phase and wrong player/, 'phase gate removed'],
  ['root-game.js', "delete g.players[g.active].peek;", '', /^Codebreakers/, 'peek survives the end of the turn'],
];
test('mutation: deliberately broken copies of root-game.js / root-marquise.js make the matching tests fail', () => {
  const real = R; let caught = 0; QUIET = true;
  try {
    for (const [file, from, to, re, what] of MUTANTS) {
      assert.deepEqual(runSome(re), [], `未突變時 ${what} 的測試必須通過`);
      assert.ok(tests.some(([n]) => re.test(n)), `沒有測試命中 ${re}`);
      R = useTestEyrie(loadFresh({ [file]: [[from, to]] }));
      const failed = runSome(re);
      R = real;
      assert.ok(failed.length > 0, `突變「${what}」沒有被任何測試抓到`);
      caught++;
    }
  } finally { R = real; QUIET = false; }
  assert.equal(caught, MUTANTS.length);
  if (process.env.ROOT_FUZZ_STATS) console.log(`突變 ${MUTANTS.length} 個，抓到 ${caught} 個`);
});

// ---- 執行 ----
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n  ${(e.stack || e).toString().split('\n').slice(0, 7).join('\n  ')}`); }
}
if (failed) { console.error(`root-game.test.js: ${failed}/${tests.length} failed`); process.exit(1); }
console.log(`root-game.test.js: all ${tests.length} passed`);
