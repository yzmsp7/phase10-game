'use strict';
// root-game.js（回合骨架 + 共用持續效果）與 root-marquise.js（侯爵夫人回合）的測試 + 隨機模擬 + 突變檢查。node root-game.test.js，沒框架。
// 測試名稱開頭是規則書條號（Law of Root, Oct 2020）；核心（root.js）的規則測試在 root.test.js，不重複。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { shuffle } = require('./game');

// 骨架測試用自己的 Eyrie 回合（跟 EYRIE_STUB 同樣的行為，寫在這裡）：4c 換掉真的 Eyrie 後，這個檔案只需要刪掉 'stub:' 那一個測試
const testEyrie = (R) => ({ enter: { evening(g, p) { const n = R.T.onMap(g, p.id, 'roost'); R.score(g, p.id, D.eyrieScore(n), 'test'); R.draw(g, p.id, D.eyrieDraw(n)); } } });
const REGISTERED = new Map(); // 每份 root-game 副本登記的真 Eyrie 回合（'stub:' 測試與突變檢查要用）
const useTestEyrie = (M) => { REGISTERED.set(M, M.T.turns.eyrie); M.T.turn('eyrie', testEyrie(M)); return M; };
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
const day = (setup = () => {}, o = {}) => { const g = blank(fresh(o)); start(g); setup(g); return g; }; // 乾淨盤面、侯爵夫人（座位 0）的白天；盤面在開始後才擺，鳥鳴的木頭不會干擾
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
  end(g, 'E'); assert.equal(g.active, 1); assert.equal(g.ts.actionsLeft, 3); assert.equal(wood(g, 1), 1, '侯爵夫人鳥鳴：鋸木廠放木頭（要塞在 1 號，起始鋸木廠自動放在那）');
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
  W(g, 8, 'E', 1); // M 1 vs E 1：並列，林地王朝統治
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
test('4.1 / 6.5 craft: a refused action does not end the craft step, and neither does spending a bird; Eyrie stub has no crafting', () => {
  const g = day((x) => { B(x, 2, 'M', 'workshop'); give(x, 'M', 'Root Tea', 'mouse'); give(x, 'M', 'Birdy Bindle'); });
  refuse(g, 'M', { type: 'march', from: 7, to: 3, n: 1 }, /沒有這麼多戰士/); assert.equal(g.ts.step, 'craft');
  act(g, 'M', { type: 'spend-bird', card: pl(g, 'M').hand[1].id }); assert.equal(g.ts.step, 'craft');
  act(g, 'M', { type: 'craft', card: pl(g, 'M').hand[0].id, clearings: [2] }); assert.equal(pl(g, 'M').items.length, 1);
  const e = blank(fresh({ order: ['eyrie', 'marquise'] })); B(e, 7, 'E', 'roost'); start(e); const t = give(e, 'E', 'Root Tea', 'mouse');
  refuse(e, 'E', { type: 'craft', card: t.id, clearings: [7] }, /你的陣營不能做這個動作/);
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
  act(g, 'E', { type: 'tax-collector', clearing: 8 }); assert.equal(w(g, 8, 'E'), 0); assert.equal(pl(g, 'E').hand.length, 1); assert.deepEqual(g.pending, [], 'Eyrie 移除自己的戰士不會觸發侯爵夫人的野戰醫院');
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
  // 林地王朝的 stub 回合：什麼戰略動作都不能做，只能結束；傍晚 1 個棲木 = 0 分、抽 1 張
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

// ======== Eyrie stub（4c 會刪掉這一段）與 plug-in 契約 ========
test('stub: eyrie turn is a placeholder until 4c', () => { // 4c：整個刪掉這個測試（與 root-game.js 的 EYRIE_STUB 區塊）
  R.T.turn('eyrie', REGISTERED.get(R));
  try { stubBody(); } finally { R.T.turn('eyrie', testEyrie(R)); }
});
function stubBody() {
  const g = blank(fresh({ order: ['eyrie', 'marquise'] })); B(g, 2, 'E', 'roost'); B(g, 5, 'E', 'roost'); B(g, 9, 'E', 'roost'); W(g, 2, 'E', 3); start(g); // 3 個棲木：+2 分、抽 2 張
  assert.equal(g.phase, 'daylight'); assert.equal(g.ts.step, 'play'); assert.equal(g.ts.actionsLeft, undefined, 'stub 沒有派系欄位');
  for (const a of [{ type: 'march', from: 2, to: 5, n: 1 }, { type: 'recruit' }, { type: 'battle', clearing: 2 }, { type: 'build', building: 'roost', clearing: 6 }, { type: 'craft', card: 0, clearings: [] }, { type: 'spend-bird', card: 0 }, { type: 'overwork', card: 0, clearing: 2 }]) refuse(g, 'E', a, /不能做這個動作/);
  perm(g, 'E', 'Stand and Deliver!'); // 共用持續效果在 stub 的白天仍可用的（Codebreakers）
  perm(g, 'E', 'Codebreakers'); give(g, 'M', 'Anvil'); act(g, 'E', { type: 'codebreakers' }); assert.equal(R.view(g, 'E').peek.cards.length, 1);
  end(g, 'E');
  assert.equal(pl(g, 'E').vp, D.eyrieScore(3)); assert.equal(pl(g, 'E').hand.length, D.eyrieDraw(3)); assert.equal(g.active, 1); assert.equal(g.ts.actionsLeft, 3);
  for (let n = 0; n <= 7; n++) { const h = blank(fresh({ order: ['eyrie', 'marquise'] })); for (let i = 0; i < n; i++) B(h, CL[i], 'E', 'roost'); start(h); end(h, 'E'); assert.equal(pl(h, 'E').vp, D.eyrieScore(n), `${n} 個棲木的得分`); assert.equal(pl(h, 'E').hand.length, Math.min(5, D.eyrieDraw(n)), `${n} 個棲木的抽牌（上限 5）`); }
  const d = blank(fresh({ order: ['eyrie', 'marquise'] })); R.draw(d, 'E', 5); start(d); end(d, 'E'); assert.deepEqual(kinds(d), ['discard'], 'stub 的傍晚也要棄到 5 張'); R.autoPlay(d, 'E'); assert.equal(d.active, 1);
}
test('plug-in: unit 4c replaces the Eyrie stub through T.turn / T.act / T.idle with no edit to the skeleton or the Marquise module, and a whole turn plays on', () => {
  const real = R; R = loadFresh({}); // 全新的一份引擎（登記不會漏到別的測試），而且裝的是真的 EYRIE_STUB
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
    T.act('craft', { phase: 'daylight', steps: ['decree'], faction: 'eyrie' }, (g, p, a) => R.craft(g, p.id, a.card, a.clearings)); // 同名動作：侯爵夫人的 craft 照舊，Eyrie 用自己登記的
    R.PENDING['decree-resolve'] = { respond() { resolved++; }, auto: () => ({ type: 'decree-resolve' }) };
    const g = blank(fresh({ order: ['eyrie', 'marquise'] })); log.length = 0; start(g); // fresh() 已經用新登記開過第一個回合，記錄清掉重來
    assert.equal(g.phase, 'birdsong'); assert.equal(g.ts.step, 'decree-add'); assert.deepEqual(g.ts.decree, []);
    refuse(g, 'E', { type: 'end-phase' }, /不能結束這個階段/); refuse(g, 'E', { type: 'decree-go' }, /現在不是白天|現在不能這樣做/); refuse(g, 'M', { type: 'decree-add', card: 1 }, /還沒輪到/);
    act(g, 'E', { type: 'decree-add', card: 7 }); assert.deepEqual(g.ts.decree, [7]); assert.equal(g.phase, 'daylight', '骨架的 free 步驟：沒有選用效果就進白天');
    assert.equal(g.ts.step, 'decree'); refuse(g, 'E', { type: 'decree-add', card: 7 }, /現在不是鳥鳴/);
    B(g, 7, 'E', 'roost'); const tea = give(g, 'E', 'Root Tea', 'mouse'); act(g, 'E', { type: 'craft', card: tea.id, clearings: [7] }); assert.deepEqual(pl(g, 'E').items, ['tea'], '同名的 craft 登記給 Eyrie（7 號是老鼠）');
    act(g, 'E', { type: 'decree-go' }); assert.deepEqual(kinds(g), ['decree-resolve']); assert.equal(g.turn, 0); act(g, 'E', { type: 'decree-resolve' });
    assert.equal(resolved, 1); assert.equal(g.active, 1, '傍晚自己跑完，換侯爵夫人');
    assert.equal(pl(g, 'E').hand.length, 2); assert.deepEqual(log, ['birdsong', 'daylight', 'evening']); assert.equal(g.ts.actionsLeft, 3, '換成侯爵夫人的回合');
    end(g); assert.equal(g.active, 0); assert.equal(g.ts.step, 'decree-add', '下一個 Eyrie 回合重建 ts');
    const hand = pl(g, 'E').hand.length; R.autoPlay(g, 'E'); assert.equal(g.phase, 'daylight', 'end-phase 被拒絕時，autoPlay 硬推進下一階段，計時器推得動'); assert.equal(pl(g, 'E').hand.length, hand);
    act(g, 'E', { type: 'decree-go' }); R.autoPlay(g, 'E'); assert.equal(g.pending.length, 0); assert.equal(g.active, 1);
    end(g); autoOn = true; R.autoPlay(g, 'E'); assert.deepEqual(g.ts.decree, [0], 'auto 掛鉤替他做了必做的步驟'); assert.equal(g.phase, 'daylight');
    assert.equal(T.turns.eyrie === stub, false); assert.ok(T.turns.marquise, '侯爵夫人的登記沒被動到');
    T.turn('eyrie', stub); // 4c 的契約：登記一行，換回去也一行
    const back = blank(fresh({ order: ['eyrie', 'marquise'] })); start(back); assert.equal(back.ts.step, 'play', '換回原本的登記');
  } finally { R = real; }
});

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
    try { if (fuzzGame().status === 'over') over++; } catch (e) { console.error('FUZZ 失敗的狀態：', JSON.stringify(CUR)); throw e; }
  }
  assert.ok(over > 0, '模擬中至少有一局打到 30 分結束');
  for (const k of ['march', 'build', 'recruit', 'craft', 'battle', 'overwork', 'spend-bird', 'tax-collector', 'codebreakers', 'stand-and-deliver', 'royal-claim', 'end-phase', 'refused', 'autoPlay', 'peek', 'pending:field-hospital', 'pending:discard', 'pending:place-wood', 'pending:burrow-bank', 'pending:command-warren', 'pending:cobbler', 'pending:ambush']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  // 核心的 hits / foil 是罕見路徑（要防守方戰士不夠、剩下的棋子又有不同種類），root.test.js 的核心模擬刻意覆蓋；這裡只計數、不要求，免得隨機抽中才過
  if (process.env.ROOT_FUZZ_STATS) console.log('fuzz 覆蓋', over, '局結束', Date.now() - t0, 'ms', JSON.stringify(seen));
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
  ['root-game.js', 'R.draw(g, p.id, 1); R.draw(g, enemy(g, p.id).id, 1);', 'R.draw(g, p.id, 1);', /^Better Burrow Bank/, 'Better Burrow Bank: the enemy does not draw'],
  ['root-game.js', "if (p.faction === 'marquise') R.ask(g, p.id, 'field-hospital'", "if (false) R.ask(g, p.id, 'field-hospital'", /^Tax Collector/, 'Tax Collector never triggers Field Hospitals'],
  ['root-game.js', 'CL.filter((c) => R.ruler(g, c) === p.id).length', 'CL.filter((c) => R.ruler(g, c) === p.id).length * 2', /^Royal Claim/, 'Royal Claim scores double'],
  ['root-game.js', 'g.ts.step = \'end\'; R.discardDownTo(g, p.id, D.HAND_LIMIT);', "g.ts.step = 'end';", /^6\.6 evening: more than 5/, 'hand limit not enforced'],
  ['root-game.js', 'if (freeLeft(g, p)) return false; T.endPhase(g); return true;', 'return false;', /^1\.5 birdsong runs straight/, 'birdsong never auto-advances'],
  ['root-game.js', '    h.fn(g, p, a);\n    g.turnNo++;', '    h.fn(g, p, a);', /^1\.5 every successful free action bumps turnNo/, 'free actions do not restart the timer'],
  ['root-game.js', "if (!phases.includes(g.phase)) err(", 'if (false) err(', /^1\.5 wrong phase and wrong player/, 'phase gate removed'],
  ['root-game.js', "delete g.players[g.active].peek;", '', /^Codebreakers/, 'peek survives the end of the turn'],
  ['root-game.js', "R.score(g, p.id, D.eyrieScore(n), '棲木（7.6.1）');", '', /^stub: eyrie turn/, 'Eyrie stub does not score roosts'],
];
test('mutation: deliberately broken copies of root-game.js / root-marquise.js make the matching tests fail', () => {
  const real = R; let caught = 0;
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
  } finally { R = real; }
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
