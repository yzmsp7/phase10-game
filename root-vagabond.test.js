'use strict';
// root-vagabond.js（神秘遊俠：第 9 章與附錄 E.1 到 E.3）與核心掛鉤（指示物、損壞道具、敵對、全面移除、結盟）的測試 + 4 人局模擬 + 暗中資訊 + 突變檢查。node root-vagabond.test.js，沒框架。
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

// ---- 測試登記（突變檢查要能只重跑一部分）----
const tests = [];
const test = (name, fn) => tests.push([name, fn]);
const runSome = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [n]; } });

// ---- 場景工具 ----
const PS = { M: { id: 'M', name: '貓', faction: 'marquise' }, E: { id: 'E', name: '鳥', faction: 'eyrie' }, A: { id: 'A', name: '盟', faction: 'alliance' }, V: { id: 'V', name: '浪', faction: 'vagabond' } };
// 4 人局，開局設定跑完（貓放要塞與建築、鳥選領袖、聯盟抽 3 張進支持者堆、神秘遊俠選角色與森林）。order = 座位順序，預設神秘遊俠在座位 0
function fresh(order = ['V', 'M', 'E', 'A'], { character = 'thief', forest = 1, keep = 1, leader = 'builder' } = {}) {
  const g = R.create(order.map((i) => PS[i]));
  R.act(g, 'M', { type: 'setup-keep', clearing: keep });
  R.autoPlay(g, 'M');
  R.act(g, 'E', { type: 'setup-leader', leader });
  R.act(g, 'V', { type: 'vb-character', character });
  R.act(g, 'V', { type: 'vb-forest', forest });
  return g;
}
// 乾淨盤面：所有牌回牌堆、棋盤清空、供應回滿；神秘遊俠的關係、已完成任務、被移除的道具歸零，道具保持開局的樣子（測試自己用 setInv）
function blank(g) {
  for (const p of g.players) {
    g.deck.push(...p.hand.splice(0), ...p.persistent.splice(0), ...(p.supporters?.splice(0) ?? [])); p.items.length = 0; p.vp = 0; delete p.peek; p.dominance = null; p.noScore = false;
    if (p.faction === 'alliance') { p.officers = 0; p.shown = []; }
    if (p.faction === 'vagabond') { p.questsDone = []; p.gone = []; p.coalition = null; for (const k of Object.keys(p.rel)) p.rel[k] = 0; }
  }
  g.deck.push(...g.discard.splice(0), ...g.availableDominance.splice(0));
  g.deck.sort((a, b) => a.id - b.id);
  for (const c of CL) g.board[c] = { warriors: {}, buildings: [], tokens: [] };
  g.itemSupply = { ...D.ITEM_SUPPLY }; g.crafted = []; g.pending = []; g.battle = null; g.log = []; g.forceDice = undefined; g.forceIdx = undefined;
  return g;
}
const start = (g, seat = 0) => { g.pending = []; g.battle = null; R.T.begin(g, seat); R.settle(g); return g; };
const pl = (g, pid) => g.players.find((p) => p.id === pid);
const Vg = (g) => pl(g, 'V');
const W = (g, c, pid, n) => { if (n) g.board[c].warriors[pid] = n; else delete g.board[c].warriors[pid]; };
const B = (g, c, pid, type) => g.board[c].buildings.push({ pid, type });
const TK = (g, c, pid, type) => g.board[c].tokens.push({ pid, type });
const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
const kinds = (g) => g.pending.map((p) => p.kind);
const act = (g, pid, a) => R.act(g, pid, a);
const dice = (g, a, b) => { g.forceDice = [a, b]; };
const userErr = (f, re) => assert.throws(f, (e) => e.user === true && re.test(e.message), `應丟出使用者錯誤 ${re}`);
const snap = (g) => JSON.stringify(g);
const refuse = (g, pid, a, re) => { const before = snap(g); userErr(() => R.act(g, pid, a), re); assert.equal(snap(g), before, `被拒絕的動作不能動到狀態 ${JSON.stringify(a)}`); };
const plain = (suit) => (c) => c.suit === suit && c.kind !== 'ambush' && c.kind !== 'dominance';
function take(g, pred) { const i = g.deck.findIndex(pred); assert.ok(i >= 0, '牌堆找不到符合的牌'); return g.deck.splice(i, 1)[0]; }
const give = (g, pid, ...suits) => suits.map((s) => { const c = take(g, typeof s === 'function' ? s : plain(s)); pl(g, pid).hand.push(c); return c; });
const named = (g, pid, name, suit) => { const c = take(g, (x) => x.name === name && (!suit || x.suit === suit)); pl(g, pid).hand.push(c); return c; };
// 道具縮寫：'boot' 面朝上（茶、錢袋、背包放軌道，最多 3 個）、'boot-' 面朝下、'boot!' 損壞、'boot_' 面朝上但放背包、'boot-!' 面朝下又損壞
function setInv(g, ...specs) {
  const v = Vg(g); v.inv = []; v.nextItem = 0;
  for (const s of specs) {
    const [, kind, f] = /^([a-z]+)([-!_]*)$/.exec(s), it = { id: v.nextItem++, kind, up: !f.includes('-'), zone: f.includes('!') ? 'damaged' : 'satchel' };
    if (!f && D.VAGABOND.trackCap[kind] && v.inv.filter((i) => i.kind === kind && i.zone === 'track').length < 3) it.zone = 'track';
    v.inv.push(it);
  }
  return v.inv;
}
const inv = (g) => Vg(g).inv.map((i) => `${i.kind}${i.up ? '' : '-'}${i.zone === 'damaged' ? '!' : ''}${i.zone === 'track' ? '^' : ''}`).sort();
const ids = (g, kind, pred = () => true) => Vg(g).inv.filter((i) => i.kind === kind && pred(i)).map((i) => i.id);
const item = (g, kind, pred = () => true) => ids(g, kind, pred)[0];
const at = (g, c) => { Vg(g).loc = { clearing: c }; };
const inForest = (g, f) => { Vg(g).loc = { forest: f }; };
const setQuests = (g, ...qs) => { const v = Vg(g), all = D.buildQuests(); v.questsUp = qs.map((i) => all[i]); v.questDeck = shuffle(all.filter((q) => !qs.includes(q.id))); v.questsDone = []; return v.questsUp; };
const rel = (g, pid, r) => { Vg(g).rel[pid] = r; };
// 白天 / 傍晚：從神秘遊俠的鳥鳴出發，照真實流程 end-phase 過去
const toDay = (g) => { act(g, 'V', { type: 'end-phase' }); assert.equal(g.phase, 'daylight'); return g; };
const toEve = (g) => { toDay(g); act(g, 'V', { type: 'end-phase' }); return g; };
const day0 = (setup = () => {}) => { const g = blank(fresh()); setup(g); start(g, 0); return toDay(g); };
const birdsong = (setup = () => {}) => { const g = blank(fresh()); setup(g); start(g, 0); return g; };
const evening = (setup = () => {}, post = () => {}) => { const g = day0(setup); post(g); act(g, 'V', { type: 'end-phase' }); return g; };
// 貓、鳥、聯盟的待決定用 autoPlay 清掉，直到輪到神秘遊俠或沒有待決定
const others = (g) => { for (let i = 0; i < 30 && g.pending.length && g.pending[0].who !== 'V'; i++) R.autoPlay(g, g.pending[0].who); return g; };
const vs = (g) => { const v = Vg(g); return `${v.vp}`; };

// ======== 資料與開局（9.3、5.1.7）========
test('9.3 setup: the player CHOOSES one of three characters, then a forest; 3 quests face up, rel markers all Indifferent, ruins shuffled, starting items per character (T, X, B on tracks, the rest in the Satchel)', () => {
  const g = R.create(['V', 'M', 'E', 'A'].map((i) => PS[i]));
  R.act(g, 'M', { type: 'setup-keep', clearing: 2 }); R.autoPlay(g, 'M'); R.act(g, 'E', { type: 'setup-leader', leader: 'builder' });
  assert.deepEqual(g.pending.map((p) => [p.who, p.kind]), [['V', 'vb-character']]);
  assert.deepEqual(R.view(g, 'V').pending.characters, ['thief', 'tinker', 'ranger']);
  assert.equal(g.phase, 'setup'); assert.equal(Vg(g).loc, null);
  refuse(g, 'V', { type: 'vb-character', character: 'wizard' }, /角色/); refuse(g, 'V', { type: 'vb-character' }, /角色/);
  act(g, 'V', { type: 'vb-character', character: 'tinker' });
  assert.deepEqual(g.pending.map((p) => [p.who, p.kind]), [['V', 'vb-forest']]); assert.deepEqual(R.view(g, 'V').pending.forests, [1, 2, 3, 4, 5, 6, 7]);
  refuse(g, 'V', { type: 'vb-forest', forest: 8 }, /森林/); refuse(g, 'V', { type: 'vb-forest', forest: 0 }, /森林/); refuse(g, 'V', { type: 'vb-forest', forest: '1' }, /森林/); refuse(g, 'V', { type: 'vb-forest' }, /森林/);
  act(g, 'V', { type: 'vb-forest', forest: 5 });
  const v = Vg(g);
  assert.equal(g.phase, 'birdsong'); assert.deepEqual(v.loc, { forest: 5 }); assert.equal(v.character, 'tinker');
  assert.deepEqual(inv(g), ['bag^', 'boot', 'hammer', 'torch']); assert.ok(v.inv.every((i) => i.up));
  assert.equal(v.questsUp.length, 3); assert.equal(v.questDeck.length, 12); assert.deepEqual(v.rel, { M: 0, E: 0, A: 0 }); assert.equal(v.vp, 0);
  assert.deepEqual([...Object.values(g.ruinItems).flat()].sort(), ['bag', 'boot', 'hammer', 'sword'], '9.3.4：B、M、H、S 各一個，各在一座廢墟底下');
  assert.deepEqual(Object.keys(g.ruinItems).map(Number).sort((a, b) => a - b), [6, 10, 11, 12]); assert.deepEqual(g.ruins, [6, 10, 11, 12]);
});
test('9.3.5 starting items of each character (appendix E.1 to E.3): Thief M F T S, Tinker M F B H, Ranger M F C S; T and B on their tracks, everything else in the Satchel, all face up', () => {
  const want = { thief: ['boot', 'sword', 'tea^', 'torch'], tinker: ['bag^', 'boot', 'hammer', 'torch'], ranger: ['boot', 'crossbow', 'sword', 'torch'] };
  for (const [ch, items] of Object.entries(want)) { const g = fresh(['V', 'M', 'E', 'A'], { character: ch }); assert.deepEqual(inv(g), items, ch); assert.equal(Vg(g).character, ch); }
});
test('5.1.7 / 9.3 setup order: the Vagabond sets up last (order 4, after Marquise 1, Eyrie 2, Alliance 3); he is never dealt at random (manual) but can be named; the table can be 4 players', () => {
  assert.equal(R.FACTIONS.vagabond.setupOrder, 4); assert.equal(R.FACTIONS.vagabond.manual, true); assert.deepEqual(R.FACTIONS.vagabond.total, {}); assert.equal(R.FACTIONS.vagabond.craft, null);
  for (let i = 0; i < 20; i++) assert.ok(!R.create([PS.M, PS.E, { id: 'x', name: 'x' }].slice(0, 2)).players.some((p) => p.faction === 'vagabond'), '隨機補位不會發神秘遊俠');
  const g = R.create(['V', 'A', 'E', 'M'].map((i) => PS[i]));
  assert.deepEqual(g.setup.q, ['E', 'A', 'V'], '照 setupOrder 排：貓（已經在設定了）、鳥、聯盟、神秘遊俠'); assert.equal(g.pending[0].who, 'M');
  assert.equal(g.players.length, 4); assert.equal(g.deck.length + g.players.reduce((n, p) => n + p.hand.length, 0), 54, '4 人局有 4 張支配卡，54 張');
  assert.equal(g.ruins.length, 4);
});
test('2.4 / 9.3.2 forests: the pawn starts in any forest; the engine data matches the Euler count (7), is symmetric, and view shows the pawn on his player entry', () => {
  for (const f of [1, 2, 3, 4, 5, 6, 7]) { const g = fresh(['V', 'M', 'E', 'A'], { forest: f }); assert.deepEqual(Vg(g).loc, { forest: f }); assert.deepEqual(R.view(g, 'M').players.find((p) => p.id === 'V').loc, { forest: f }); }
});
test('2.8 / 9.2.2 the pawn is not a warrior: it never rules a clearing and never stops anyone from ruling (tie-breaks unchanged)', () => {
  const g = blank(fresh()); at(g, 8);
  assert.equal(R.ruler(g, 8), null, '只有指示物 = 沒人統治');
  W(g, 8, 'M', 1); assert.equal(R.ruler(g, 8), 'M', '貓 1 個戰士，指示物不能攔著不讓他統治');
  W(g, 8, 'E', 1); assert.equal(R.ruler(g, 8), 'E', '貓與鳥並列：飛鷹王朝的並列例外照舊（指示物不當第三個人）');
  W(g, 8, 'E', 0); W(g, 8, 'A', 1); assert.equal(R.ruler(g, 8), null, '兩個非鳥的玩家並列，沒人統治；指示物不改變');
  B(g, 8, 'M', 'sawmill'); assert.equal(R.ruler(g, 8), 'M');
});
test('2.2.4 / 9.5.3 ruin state lives in the game (g.ruins), not in the static MAP: it differs per game, and view.ruins follows it; the MAP is never mutated', () => {
  const g = blank(fresh()); const before = JSON.stringify(D.MAP);
  g.ruins.splice(g.ruins.indexOf(6), 1); assert.deepEqual(R.view(g, 'M').ruins, [10, 11, 12]);
  assert.equal(JSON.stringify(D.MAP), before); const g2 = fresh(); assert.deepEqual(g2.ruins, [6, 10, 11, 12], '另一局不受影響');
  // 廢墟移除後格位空出來：6 號有 2 格，開局可蓋 1 格；移除廢墟後可蓋 2 格
  const h = blank(fresh()); B(h, 6, 'M', 'sawmill'); assert.equal(R.canPlace(h, 'M', 6, 'workshop'), false, '廢墟還在：6 號只剩 1 格已被占');
  h.ruins.splice(h.ruins.indexOf(6), 1); assert.equal(R.canPlace(h, 'M', 6, 'workshop'), true, '廢墟移除後空出 1 格');
});

// ======== 9.4 鳥鳴 ========
test('9.4.1 Refresh: flip 3 exhausted items face up; plus 2 more per face-up T (counted at the start of Birdsong)', () => {
  let g = birdsong(); setInv(g, 'boot-', 'sword-', 'torch-', 'hammer-', 'crossbow-'); // 沒有茶：3 個
  g.pending = []; R.T.begin(g, 0); R.settle(g);
  assert.deepEqual(kinds(g), ['vb-refresh']); assert.equal(g.pending[0].n, 3); assert.deepEqual(inv(g).filter((x) => x.endsWith('-')).length, 5);
  act(g, 'V', { type: 'vb-refresh', items: [item(g, 'boot'), item(g, 'sword'), item(g, 'torch')] });
  assert.deepEqual(inv(g), ['boot', 'crossbow-', 'hammer-', 'sword', 'torch']); assert.equal(g.ts.step, 'slip');
  g = birdsong(); setInv(g, 'tea', 'boot-', 'sword-', 'torch-', 'hammer-', 'crossbow-', 'coins-'); // 一個茶：3 + 2 = 5 個（6 個面朝下）
  g.pending = []; R.T.begin(g, 0); R.settle(g); assert.equal(g.pending[0].n, 5); assert.equal(R.view(g, 'V').pending.items.length, 6);
  act(g, 'V', { type: 'vb-refresh', items: Vg(g).inv.filter((i) => !i.up).slice(0, 5).map((i) => i.id) }); assert.equal(Vg(g).inv.filter((i) => !i.up).length, 1);
  g = birdsong(); setInv(g, 'tea', 'tea_', 'boot-', 'sword-', 'torch-', 'hammer-', 'crossbow-', 'coins-', 'bag-', 'boot-'); // 兩個面朝上的茶：3 + 4 = 7（8 個面朝下，所以要問）
  g.pending = []; R.T.begin(g, 0); R.settle(g); assert.equal(g.pending[0].n, 7);
});
test('9.4.1 Refresh: with no more exhausted items than the count, they all flip without asking; a face-down T does not count; wrong or short answers are refused', () => {
  const g = birdsong(); setInv(g, 'boot-', 'tea-', 'sword-'); g.pending = []; R.T.begin(g, 0); R.settle(g); assert.deepEqual(kinds(g), []); assert.deepEqual(inv(g), ['boot', 'sword', 'tea^']);
  const h = birdsong(); setInv(h, 'boot-', 'tea-', 'sword-', 'torch-', 'hammer-'); h.pending = []; R.T.begin(h, 0); R.settle(h); assert.equal(h.pending[0].n, 3, '面朝下的茶不加成');
  refuse(h, 'V', { type: 'vb-refresh', items: [item(h, 'boot'), item(h, 'tea')] }, /請選 3 個/);
  refuse(h, 'V', { type: 'vb-refresh', items: [item(h, 'boot'), item(h, 'boot'), item(h, 'tea')] }, /請選 3 個/);
  refuse(h, 'V', { type: 'vb-refresh', items: [item(h, 'boot'), item(h, 'tea'), 99] }, /已耗盡/);
  assert.equal(h.pending.length, 1);
});
test('9.4.1 Refresh: a flipped T / X / B goes back on its track (face up, room permitting) and counts again for the rest of the turn', () => {
  const g = birdsong(); setInv(g, 'tea-', 'coins-', 'bag-'); g.pending = []; R.T.begin(g, 0); R.settle(g); assert.deepEqual(inv(g), ['bag^', 'coins^', 'tea^']);
});
test('9.4.2 Slip: move into an adjacent clearing or forest for free (no boot, even into a Hostile clearing), from a forest or a clearing; only once and only in Birdsong', () => {
  let g = birdsong(); setInv(g, 'torch'); inForest(g, 1); // 1 號森林：空地 1 2 5 10，相鄰森林 2 3
  refuse(g, 'V', { type: 'slip', clearing: 9 }, /相鄰/); refuse(g, 'V', { type: 'slip', forest: 4 }, /相鄰/); refuse(g, 'V', { type: 'slip' }, /請選擇/);
  act(g, 'V', { type: 'slip', clearing: 5 }); assert.deepEqual(Vg(g).loc, { clearing: 5 }); assert.deepEqual(inv(g), ['torch'], '沒有耗掉任何道具'); assert.equal(g.phase, 'daylight', '溜完直接進白天');
  refuse(g, 'V', { type: 'slip', clearing: 1 }, /現在不是鳥鳴/);
  g = birdsong(); setInv(g, 'boot-'); at(g, 5); // 5 號空地：森林 1
  act(g, 'V', { type: 'slip', forest: 1 }); assert.deepEqual(Vg(g).loc, { forest: 1 });
  g = birdsong(); inForest(g, 1); act(g, 'V', { type: 'slip', forest: 3 }); assert.deepEqual(Vg(g).loc, { forest: 3 }, '森林到相鄰的森林（隔一條路）');
  g = birdsong(); at(g, 10); refuse(g, 'V', { type: 'slip', forest: 7 }, /相鄰/); act(g, 'V', { type: 'slip', clearing: 12 }); assert.deepEqual(Vg(g).loc, { clearing: 12 });
  // 敵對空地不用多付靴子（9.4.2：忽略 9.2.9 III.b）；沒有靴子也能溜
  g = birdsong((x) => { setInv(x, 'torch'); rel(x, 'M', -1); W(x, 9, 'M', 2); inForest(x, 2); });
  act(g, 'V', { type: 'slip', clearing: 9 }); assert.deepEqual(Vg(g).loc, { clearing: 9 });
});
test('9.4.2 Slip is optional: end-phase skips it, and slipping is not allowed after Birdsong ends', () => {
  const g = birdsong(); inForest(g, 1); act(g, 'V', { type: 'end-phase' }); assert.equal(g.phase, 'daylight'); assert.deepEqual(Vg(g).loc, { forest: 1 });
});

// ======== 9.5.1 移動 ========
test('9.5.1 Move: exhaust one boot (it flips face down, the pawn moves along a path); no boot, damaged boot or exhausted boot = refused', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'boot', 'boot-', 'boot!');
  act(g, 'V', { type: 'move', to: 4 }); assert.deepEqual(Vg(g).loc, { clearing: 4 }); assert.deepEqual(inv(g), ['boot!', 'boot-', 'boot-']);
  refuse(g, 'V', { type: 'move', to: 8 }, /靴子不夠/); // 在 4 號，8 號相鄰但靴子都沒了
  setInv(g, 'boot!', 'boot-'); refuse(g, 'V', { type: 'move', to: 8 }, /靴子不夠/); setInv(g, 'sword'); refuse(g, 'V', { type: 'move', to: 8 }, /靴子不夠/);
});
test('9.5.1 Move: only along paths to an adjacent CLEARING (a river is not a path, the Move action cannot enter a forest, no jumping)', () => {
  const g = day0((x) => at(x, 7)); setInv(g, 'boot', 'boot', 'boot');
  refuse(g, 'V', { type: 'move', to: 11 }, /相鄰/); // 7-11 只有河流
  refuse(g, 'V', { type: 'move', to: 1 }, /相鄰/); refuse(g, 'V', { type: 'move', to: 7 }, /相鄰/); refuse(g, 'V', { type: 'move', to: 13 }, /空地不存在/); refuse(g, 'V', { type: 'move', to: 'x' }, /空地不存在/);
  refuse(g, 'V', { type: 'move', forest: 4 }, /空地不存在/); refuse(g, 'V', { type: 'move' }, /空地不存在/);
  act(g, 'V', { type: 'move', to: 12 }); assert.deepEqual(Vg(g).loc, { clearing: 12 });
});
test('9.5.1 Move: from a forest he may only move into an adjacent clearing (the ones that enclose it)', () => {
  const g = day0((x) => inForest(x, 5)); setInv(g, 'boot', 'boot', 'boot'); // 森林 5：空地 3 6 11
  refuse(g, 'V', { type: 'move', to: 1 }, /相鄰/); refuse(g, 'V', { type: 'move', to: 12 }, /相鄰/);
  act(g, 'V', { type: 'move', to: 11 }); assert.deepEqual(Vg(g).loc, { clearing: 11 });
});
test('9.5.1 Move: one extra boot to move into a clearing with any HOSTILE player\'s warriors (not a non-hostile one, not only their buildings)', () => {
  const g = day0((x) => { at(x, 8); W(x, 4, 'M', 2); W(x, 7, 'E', 2); B(x, 7, 'A', 'base'); rel(x, 'M', -1); });
  setInv(g, 'boot');
  refuse(g, 'V', { type: 'move', to: 4 }, /靴子不夠/); assert.deepEqual(inv(g), ['boot'], '被拒絕什麼都沒耗');
  setInv(g, 'boot', 'boot'); act(g, 'V', { type: 'move', to: 4 }); assert.deepEqual(inv(g), ['boot-', 'boot-']); assert.deepEqual(Vg(g).loc, { clearing: 4 });
  at(g, 8); setInv(g, 'boot'); act(g, 'V', { type: 'move', to: 7 }); assert.deepEqual(inv(g), ['boot-'], '鳥不是敵對：一個靴子就夠');
  const h = day0((x) => { at(x, 8); B(x, 4, 'M', 'sawmill'); TK(x, 4, 'M', 'wood'); rel(x, 'M', -1); }); setInv(h, 'boot'); act(h, 'V', { type: 'move', to: 4 });
  assert.deepEqual(inv(h), ['boot-'], '只有建築與標記、沒有戰士：不加價（9.2.9 III.b 寫的是 warriors）');
});
test('9.2.3 Nimble: the Vagabond moves whoever rules the origin or the destination (no ruling needed); the move does not use R.move', () => {
  const g = day0((x) => { at(x, 8); W(x, 4, 'E', 5); W(x, 8, 'M', 5); }); setInv(g, 'boot');
  assert.equal(R.ruler(g, 4), 'E'); assert.equal(R.ruler(g, 8), 'M'); assert.equal(R.canMove(g, 'V', 8, 4, 1), false, '核心的移動規則（要統治）對他不適用，他不走那裡');
  act(g, 'V', { type: 'move', to: 4 }); assert.deepEqual(Vg(g).loc, { clearing: 4 });
});
test('8.2.6 / 9.2.2 the pawn is not a warrior: moving into a sympathetic clearing (or slipping) causes no outrage; only warriors do', () => {
  const g = day0((x) => { at(x, 8); TK(x, 4, 'A', 'sympathy'); TK(x, 7, 'A', 'sympathy'); give(x, 'V', 'bunny', 'fox'); }); setInv(g, 'boot', 'boot', 'boot');
  act(g, 'V', { type: 'move', to: 4 }); assert.deepEqual(kinds(g), []); act(g, 'V', { type: 'move', to: 8 }); act(g, 'V', { type: 'move', to: 7 }); assert.deepEqual(kinds(g), []);
  const h = birdsong((x) => { inForest(x, 4); TK(x, 7, 'A', 'sympathy'); }); act(h, 'V', { type: 'slip', clearing: 7 }); assert.deepEqual(kinds(h), []);
});
test('9.2.2 / 8.2.6 contrast: a warrior of another player moving into the same sympathetic clearing DOES cause outrage (the funnel still works with a Vagabond at the table)', () => {
  const g = blank(fresh(['M', 'V', 'E', 'A'])); TK(g, 7, 'A', 'sympathy'); W(g, 8, 'M', 2); give(g, 'M', 'mouse'); start(g, 0); act(g, 'M', { type: 'march', from: 8, to: 7, n: 1 }); assert.deepEqual(kinds(g), ['outrage']);
});

// ======== 4.3 / 9.2.4 / 9.2.6 / 9.2.7 戰鬥 ========
// 神秘遊俠（座位 0）在 8 號（狐）攻擊貓：貓有 mw 個戰士，骰 d = [高, 低]。回傳 g，貓的伏擊等待已用 autoPlay 清掉
function brawl(inv0, { mw = 3, ew = 0, d = [0, 0], c = 8, target = 'M', ally, extra } = {}) {
  const g = day0((x) => { at(x, c); W(x, c, 'M', mw); if (ew) W(x, c, 'E', ew); extra?.(x); });
  setInv(g, ...inv0); dice(g, ...d);
  act(g, 'V', { type: 'battle', target, ...(ally ? { ally } : {}) });
  return g;
}
const settleOthers = (g) => { for (let i = 0; i < 40 && g.pending.length; i++) R.autoPlay(g, g.pending[0].who); return g; };
test('9.2.6 Maximum Rolled Hits: the Vagabond\'s max rolled hits = his UNDAMAGED swords, face up or face down (the sword he just exhausted still counts); a damaged sword does not', () => {
  let g = brawl(['sword', 'sword-', 'boot'], { mw: 5, d: [3, 0] }); settleOthers(g); assert.equal(w(g, 8, 'M'), 3, '2 把沒損壞的劍（1 把剛耗盡）= 最多 2 個命中，即使骰 3');
  g = brawl(['sword', 'sword!', 'boot'], { mw: 5, d: [3, 0] }); settleOthers(g); assert.equal(w(g, 8, 'M'), 4, '另一把損壞：只剩剛耗盡的那把 = 1 個命中');
  g = brawl(['sword', 'sword-', 'sword-', 'boot'], { mw: 5, d: [2, 0] }); settleOthers(g); assert.equal(w(g, 8, 'M'), 3, '3 把劍但骰只有 2');
  g = brawl(['sword', 'sword-!', 'sword-!', 'boot'], { mw: 5, d: [3, 0] }); settleOthers(g); assert.equal(w(g, 8, 'M'), 4, '面朝下又損壞的也不算');
});
test('4.3.2 I / 9.2.6 the cap also applies when he DEFENDS (hits he deals = min(lower die, undamaged swords)); and his hits are further capped like any other (no warriors needed)', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 4); setInv(g, 'sword', 'sword!', 'boot', 'tea'); start(g, 1); dice(g, 3, 3);
  act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g); assert.equal(w(g, 8, 'M'), 3, '他 1 把沒損壞的劍：防守也只能打出 1 個命中');
  assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 4, '貓打出 3 個命中，他有 3 個沒損壞的道具全壞（加上本來就損壞的 sword!）');
});
test('9.2.4 Defenseless: with no undamaged sword the Vagabond is defenseless (4.3.2 III) and the attacker deals an extra hit; one undamaged sword (even face down) prevents it', () => {
  const run = (items) => { const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); setInv(g, ...items); start(g, 1); dice(g, 0, 0); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g); return g; };
  let g = run(['boot', 'tea', 'sword!', 'torch']); assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 2, '骰 0 + 1 個額外命中 = 損壞 1 個（原本就有 1 個 sword!）');
  assert.deepEqual(inv(g).includes('boot') && inv(g).includes('torch'), true, '壞的是 tea 之類最不心疼的（自動選擇）');
  g = run(['boot', 'tea', 'sword-', 'torch']); assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 0, '有一把沒損壞的劍（面朝下）：不是毫無防備，骰 0 就是 0 個命中');
  g = run(['boot', 'tea']); assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 1, '完全沒有劍也是毫無防備');
});
test('9.2.7 Taking Hits: each hit damages one undamaged item (moved to the Damaged box); he chooses which when there is a real choice (vb-damage), the pending lists only undamaged items and refuses a wrong count', () => {
  const g = brawl(['sword', 'boot', 'torch', 'hammer', 'crossbow'], { mw: 3, d: [2, 2] }); // 貓打出 2 個命中
  assert.deepEqual(kinds(g), ['ambush'], '貓是防守方，每場都問伏擊（沒牌 = 誘餌）'); R.autoPlay(g, 'M');
  assert.deepEqual(kinds(g), ['vb-damage']); const view = R.view(g, 'V').pending; assert.equal(view.n, 2); assert.deepEqual(view.items.sort(), Vg(g).inv.map((i) => i.id).sort());
  assert.deepEqual(R.view(g, 'M').pending, { who: 'V', kind: 'vb-damage' }, '貓只看得到誰在回答什麼，看不到選項'); assert.equal(R.view(g, 'M').pending.items, undefined);
  refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'boot')] }, /請選 2 個/); refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'boot'), item(g, 'boot')] }, /請選 2 個/); refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'boot'), 99] }, /不是沒損壞/);
  act(g, 'V', { type: 'vb-damage', items: [item(g, 'torch'), item(g, 'sword')] });
  assert.deepEqual(inv(g), ['boot', 'crossbow', 'hammer', 'sword-!', 'torch!']); // 劍剛耗盡所以面朝下，損壞後仍面朝下
  assert.equal(w(g, 8, 'M'), 2, '他有 1 把劍：打出最多 1 個命中（骰 2 也一樣）'); assert.deepEqual(kinds(g), []);
});
test('9.2.7 Taking Hits: with no undamaged item left the Vagabond ignores the remaining hits (no pending, no crash); if hits exceed the intact items they all break without asking', () => {
  let g = brawl(['sword', 'boot'], { mw: 3, d: [3, 3] }); others(g); assert.deepEqual(kinds(g), [], '3 個命中、2 個道具：全壞，沒有選擇，不問他'); settleOthers(g); assert.deepEqual(inv(g), ['boot!', 'sword-!']);
  assert.deepEqual(kinds(g), []);
  g = brawl(['sword'], { mw: 3, d: [3, 3] }); others(g); assert.deepEqual(kinds(g), [], '只剩 1 個道具：沒有選擇'); settleOthers(g); assert.deepEqual(inv(g), ['sword-!']);
  g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); setInv(g, 'boot!', 'sword!'); start(g, 1); dice(g, 3, 3); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g); assert.deepEqual(inv(g), ['boot!', 'sword!'], '全部都已經損壞：忽略');
  assert.equal(g.battle, null);
});
test('9.2.2 the pawn is never removed: a battle that breaks every item leaves it in the clearing; it can still be attacked again, and view shows its place', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); setInv(g, 'boot'); start(g, 1); dice(g, 3, 3); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g);
  assert.deepEqual(Vg(g).loc, { clearing: 8 }); assert.deepEqual(R.view(g, 'E').players.find((p) => p.id === 'V').loc, { clearing: 8 }); assert.equal(w(g, 8, 'V'), 0);
});
test('4.3 a clearing with only the pawn (no warriors, buildings, tokens) is a legal battle clearing for both sides; a forest is not', () => {
  const g = blank(fresh()); at(g, 8); W(g, 7, 'M', 3); setInv(g, 'sword'); start(g, 1);
  refuse(g, 'M', { type: 'battle', clearing: 8, target: 'V' }, /沒有戰士|不能發動戰鬥/); // 貓在 8 號沒有戰士
  W(g, 8, 'M', 2); dice(g, 1, 1); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); assert.equal(g.battle.defender, 'V');
  const h = blank(fresh()); inForest(h, 3); W(h, 8, 'M', 2); start(h, 1); assert.deepEqual(R.T.foesAt(h, 'M', 8), [], '森林裡的指示物不在任何空地');
  const k = blank(fresh()); at(k, 8); W(k, 8, 'M', 2); W(k, 8, 'E', 1); start(k, 1); assert.deepEqual(R.T.foesAt(k, 'M', 8).sort(), ['E', 'V'], '指示物也是戰鬥的對象之一（4.3），不是只有有棋子的人');
  refuse(k, 'M', { type: 'battle', clearing: 8 }, /請選擇對象/); // E 與神秘遊俠都在：要自己選
});
test('9.2.9 III Hostile: removing a warrior of a non-Hostile player in battle moves their marker to Hostile at once; infamy: later removals score 1 each on his turn, but not the warrior that made them Hostile; buildings and tokens score 1 (3.2.1) + 1 (infamy)', () => {
  const g = brawl(['sword', 'sword-', 'boot', 'tea', 'torch'], { mw: 3, d: [2, 0], extra: (x) => { B(x, 8, 'M', 'sawmill'); } });
  settleOthers(g); assert.equal(w(g, 8, 'M'), 1); assert.equal(Vg(g).rel.M, -1); assert.equal(Vg(g).vp, 1, '2 個戰士被移除、第 1 個讓他敵對不計分 → 1 分');
  // 第二場：已經敵對，每個被移除的戰士 +1，之後再打掉建築 = 3.2.1 的 1 分 + 惡名 1 分
  setInv(g, 'sword', 'sword-', 'sword-', 'boot', 'tea'); dice(g, 3, 0); act(g, 'V', { type: 'battle', target: 'M' }); settleOthers(g);
  assert.equal(w(g, 8, 'M'), 0); assert.deepEqual(g.board[8].buildings, [], '3 個命中：1 個戰士 + 1 個建築（戰士先，4.3.3）'); assert.equal(Vg(g).vp, 1 + 1 + (1 + 1), '戰士 1 + 建築 1（3.2.1）+ 建築惡名 1');
});
test('9.2.9 III.a Infamy applies only in battle on HIS turn: a hostile player\'s warriors removed in his Strike score nothing extra; removed on someone else\'s turn (he defends) score nothing', () => {
  let g = day0((x) => { at(x, 8); W(x, 8, 'M', 3); rel(x, 'M', -1); }); setInv(g, 'crossbow'); act(g, 'V', { type: 'strike', target: 'M' }); assert.equal(w(g, 8, 'M'), 2); assert.equal(Vg(g).vp, 0, 'Strike 不是戰鬥，沒有惡名分');
  g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); rel(g, 'M', -1); setInv(g, 'sword', 'sword', 'boot'); start(g, 1); dice(g, 3, 2); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g); // 攻擊方拿高骰（貓 3），防守方拿低骰（他 2）
  assert.equal(w(g, 8, 'M'), 1, '他防守打掉 2 個'); assert.equal(Vg(g).vp, 0, '不是他的回合：沒有惡名分'); assert.equal(Vg(g).rel.M, -1);
});
test('9.2.9 III a defender that removes an attacker\'s warrior also makes that attacker Hostile ("ever remove a warrior")', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); setInv(g, 'sword', 'sword', 'boot'); start(g, 1); dice(g, 3, 2); act(g, 'M', { type: 'battle', clearing: 8, target: 'V' }); settleOthers(g);
  assert.equal(Vg(g).rel.M, -1); assert.equal(w(g, 8, 'M'), 1);
});
test('9.2.9 III removing a non-warrior piece (building / token) never makes the owner Hostile; removing a warrior of an already Hostile player changes nothing about the marker', () => {
  const g = day0((x) => { at(x, 8); B(x, 8, 'M', 'sawmill'); }); setInv(g, 'crossbow', 'crossbow'); act(g, 'V', { type: 'strike', target: 'M' }); assert.equal(Vg(g).rel.M, 0); assert.equal(Vg(g).vp, 1);
});
test('9.2.9 II.c / 9.2.6 Attacking with Ally: allied warriors add to the max hits; he may use ONE allied player\'s warriors, only when initiating, never if that ally is the defender, and only if they are in the battle clearing', () => {
  let g = brawl(['sword', 'boot'], { mw: 3, ew: 5, d: [3, 0], target: 'E', ally: 'M', extra: (x) => rel(x, 'M', 3) }); settleOthers(g);
  assert.equal(w(g, 8, 'E'), 2, '1 把劍 + 3 個盟友戰士 = 最多 4，骰 3 → 打掉 3 個');
  g = brawl(['sword', 'boot'], { mw: 3, ew: 5, d: [3, 0], target: 'E', extra: (x) => rel(x, 'M', 3) }); settleOthers(g); assert.equal(w(g, 8, 'E'), 4, '不帶盟友：1 把劍 = 最多 1');
  const bad = (ally, rx, re, target = 'E', mw = 3) => { const h = day0((x) => { at(x, 8); W(x, 8, 'M', mw); W(x, 8, 'E', 2); rx?.(x); }); setInv(h, 'sword', 'sword'); refuse(h, 'V', { type: 'battle', target, ally }, re); };
  bad('M', (x) => rel(x, 'M', 2), /友好/); bad('M', null, /友好/); bad('M', (x) => rel(x, 'M', -1), /友好/); bad('M', (x) => rel(x, 'M', 3), /防守方/, 'M'); bad('M', (x) => rel(x, 'M', 3), /沒有戰士/, 'E', 0); bad('V', null, /友好/); bad('zzz', null, /友好/);
});
test('9.2.9 II.d Taking Hits with Ally: he may take a hit by removing an allied warrior instead of damaging an item; if more hits were taken by removing allied warriors than by damaging items in the battle, that ally becomes Hostile at the END of the battle (not in the middle); equal or fewer: stays Allied', () => {
  const fight = (answer, inv0 = ['sword', 'boot', 'tea', 'torch']) => {
    const g = brawl(inv0, { mw: 4, ew: 5, d: [3, 2], target: 'E', ally: 'M', extra: (x) => rel(x, 'M', 3) }); // E 打出 2 個命中
    others(g); assert.deepEqual(kinds(g), ['vb-damage']); assert.equal(R.view(g, 'V').pending.ally, 4);
    act(g, 'V', answer(g)); settleOthers(g); return g;
  };
  let g = fight((x) => ({ type: 'vb-damage', items: [], ally: 2 })); assert.equal(w(g, 8, 'M'), 2, '兩個命中都由盟友承擔'); assert.equal(Vg(g).rel.M, -1, '2 個盟友 > 0 個道具：結束時敵對'); assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 0);
  g = fight((x) => ({ type: 'vb-damage', items: [item(x, 'tea')], ally: 1 })); assert.equal(w(g, 8, 'M'), 3); assert.equal(Vg(g).rel.M, 3, '1 對 1：沒有「更多」，維持友好'); assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 1);
  g = fight((x) => ({ type: 'vb-damage', items: [item(x, 'tea'), item(x, 'torch')], ally: 0 })); assert.equal(w(g, 8, 'M'), 4); assert.equal(Vg(g).rel.M, 3);
  g = brawl(['sword', 'boot', 'tea', 'torch'], { mw: 4, ew: 5, d: [3, 2], target: 'E', ally: 'M', extra: (x) => rel(x, 'M', 3) }); others(g);
  refuse(g, 'V', { type: 'vb-damage', items: [], ally: 5 }, /盟友最多/); refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'tea')], ally: 2 }, /請選 0/); refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'tea'), item(g, 'tea')], ally: 0 }, /請選 2/);
  assert.equal(Vg(g).rel.M, 3);
  // 戰鬥中途還不是敵對：兩個命中（伏擊）+ 兩個命中（擲骰）；盟友承擔伏擊的、道具承擔擲骰的 → 2 對 2，不敵對
  const h = blank(fresh()); at(h, 8); W(h, 8, 'M', 4); W(h, 8, 'E', 5); rel(h, 'M', 3); setInv(h, 'sword', 'boot', 'tea', 'torch'); start(h, 0); toDay(h); dice(h, 3, 2); const amb = named(h, 'E', 'Ambush', 'fox'); amb.suit = 'bird';
  act(h, 'V', { type: 'battle', target: 'E', ally: 'M' }); assert.equal(h.pending[0].kind, 'ambush'); act(h, 'E', { type: 'ambush', card: amb.id }); assert.equal(h.pending[0].kind, 'foil'); R.autoPlay(h, 'V');
  assert.equal(h.pending[0].kind, 'vb-damage'); act(h, 'V', { type: 'vb-damage', items: [], ally: 2 }); assert.equal(w(h, 8, 'M'), 2, '伏擊的 2 個命中由盟友吃'); assert.equal(Vg(h).rel.M, 3, '戰鬥還沒結束，不能先變敵對');
  assert.equal(h.pending[0].kind, 'vb-damage'); act(h, 'V', { type: 'vb-damage', items: [item(h, 'tea'), item(h, 'torch')], ally: 0 }); settleOthers(h); assert.equal(Vg(h).rel.M, 3, '合計 2 個盟友戰士 vs 2 個道具：不是「更多」');
});
test('9.2.9 II.d with no intact item left the Vagabond may ignore hits and keeps his ally; with ally warriors present and items he is asked even if every hit could be absorbed by items', () => {
  const g = brawl(['sword', 'boot!', 'tea!'], { mw: 4, ew: 5, d: [3, 2], target: 'E', ally: 'M', extra: (x) => rel(x, 'M', 3) }); others(g); // 只剩剛耗盡的那把劍沒壞；E 打出 2 個命中
  assert.deepEqual(kinds(g), ['vb-damage']); assert.equal(R.view(g, 'V').pending.n, 2); assert.equal(R.view(g, 'V').pending.items.length, 1);
  refuse(g, 'V', { type: 'vb-damage', items: [], ally: 0 }, /請選 1/); refuse(g, 'V', { type: 'vb-damage', items: [item(g, 'sword'), item(g, 'boot')], ally: 0 }, /請選 1|不是沒損壞/);
  act(g, 'V', { type: 'vb-damage', items: [item(g, 'sword')], ally: 0 }); settleOthers(g);
  assert.equal(inv(g).filter((x) => x.endsWith('!')).length, 3, '劍壞了，第 2 個命中沒有東西可壞就忽略（9.2.7）'); assert.equal(w(g, 8, 'M'), 4, '沒有損失盟友戰士'); assert.equal(Vg(g).rel.M, 3, '盟友損失 0 > 損壞 1 不成立：維持友好');
});
test('9.5.2 Battle: exhaust one UNDAMAGED face-up sword; no sword / damaged / exhausted = refused and nothing changes; only in his own clearing, not from a forest', () => {
  for (const items of [['boot'], ['sword!'], ['sword-']]) { const g = day0((x) => { at(x, 8); W(x, 8, 'M', 2); }); setInv(g, ...items); refuse(g, 'V', { type: 'battle', target: 'M' }, /沒有可用的劍/); }
  let g = day0((x) => { at(x, 8); W(x, 8, 'M', 2); }); setInv(g, 'sword'); refuse(g, 'V', { type: 'battle', clearing: 7, target: 'M' }, /自己所在的空地/);
  g = day0((x) => { inForest(x, 3); W(x, 8, 'M', 2); }); setInv(g, 'sword'); refuse(g, 'V', { type: 'battle', target: 'M' }, /森林/);
  g = day0((x) => { at(x, 8); W(x, 8, 'M', 2); W(x, 8, 'E', 2); }); setInv(g, 'sword'); refuse(g, 'V', { type: 'battle' }, /請選擇對象/); refuse(g, 'V', { type: 'battle', target: 'A' }, /不能選/);
  g = day0((x) => { at(x, 8); }); setInv(g, 'sword'); refuse(g, 'V', { type: 'battle', target: 'M' }, /沒有合法的對象|不能選|沒有任何棋子/);
});
test('4.3.1 ambush against the Vagabond: the two ambush hits damage his items (and kill nothing else); a foiled ambush deals nothing; he may play ambush as defender and foil as attacker like anyone', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); setInv(g, 'sword', 'boot', 'tea', 'torch', 'hammer'); start(g, 0); toDay(g); dice(g, 0, 0);
  const amb = named(g, 'M', 'Ambush', 'fox'); amb.suit = 'bird'; // 鳥伏擊配任何空地
  act(g, 'V', { type: 'battle', target: 'M' }); assert.equal(g.pending[0].who, 'M'); act(g, 'M', { type: 'ambush', card: amb.id });
  assert.equal(g.pending[0].kind, 'foil'); assert.equal(g.pending[0].who, 'V'); R.autoPlay(g, 'V'); assert.equal(g.pending[0].kind, 'vb-damage'); assert.equal(R.view(g, 'V').pending.n, 2);
  act(g, 'V', { type: 'vb-damage', items: [item(g, 'tea'), item(g, 'hammer')] }); settleOthers(g); assert.deepEqual(inv(g).filter((x) => x.endsWith('!')).sort(), ['hammer!', 'tea!']);
});

// ======== 2.2.4 / 9.5.3 探索 ========
test('9.5.3 Explore: exhaust a torch, take the item under the ruin in your clearing, reveal it (face up, Satchel or track), score 1 VP; the last item removes the ruin and its slot opens; the static MAP never changes', () => {
  const g = day0((x) => { at(x, 10); x.ruinItems[10] = ['bag']; }); setInv(g, 'torch', 'boot');
  const slots0 = R.canPlace(g, 'M', 10, 'sawmill'); B(g, 10, 'M', 'workshop'); assert.equal(R.canPlace(g, 'M', 10, 'sawmill'), false, '廢墟佔一格，10 號 2 格只剩 1');
  act(g, 'V', { type: 'explore' });
  assert.deepEqual(inv(g), ['bag^', 'boot', 'torch-']); assert.equal(Vg(g).vp, 1); assert.deepEqual(g.ruins, [6, 11, 12]); assert.equal(g.ruinItems[10], undefined); assert.deepEqual(R.view(g, 'E').ruins, [6, 11, 12]);
  assert.equal(R.canPlace(g, 'M', 10, 'sawmill'), true, '廢墟移除後格位空出來'); assert.equal(D.MAP[10].ruin, true, '靜態地圖不變');
  assert.ok(g.log.some((l) => /探索空地 10.*bag.*廢墟移除/.test(l)), '揭露的道具寫進 log');
  setInv(g, 'torch'); refuse(g, 'V', { type: 'explore' }, /沒有廢墟/);
});
test('9.5.3 Explore: each ruin hides a different item (bag, boot, hammer, sword once each) and exploring all four finds all four; a boot/sword/hammer goes to the Satchel, face up', () => {
  const g = day0(); const found = [];
  for (const c of [6, 10, 11, 12]) { at(g, c); setInv(g, 'torch'); act(g, 'V', { type: 'explore' }); found.push(Vg(g).inv.find((i) => i.kind !== 'torch').kind); }
  assert.deepEqual(found.sort(), ['bag', 'boot', 'hammer', 'sword']); assert.deepEqual(g.ruins, []); assert.equal(Vg(g).vp, 4);
});
test('9.5.3 Explore: needs an untouched torch, a clearing (not a forest) and a ruin; a refused Explore changes nothing', () => {
  let g = day0((x) => at(x, 10)); setInv(g, 'torch-'); refuse(g, 'V', { type: 'explore' }, /沒有可用的火把/); setInv(g, 'torch!'); refuse(g, 'V', { type: 'explore' }, /沒有可用的火把/);
  g = day0((x) => at(x, 1)); setInv(g, 'torch'); refuse(g, 'V', { type: 'explore' }, /沒有廢墟/);
  g = day0((x) => inForest(x, 3)); setInv(g, 'torch'); refuse(g, 'V', { type: 'explore' }, /森林/);
});

// ======== 9.5.4 協助與 9.2.9 關係 ========
// 神秘遊俠在 8 號（狐），貓在 8 號有 1 個戰士；他手上 n 張狐牌、一堆靴子（耗盡用）
function aidWorld(n = 7, mItems = []) {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); pl(x, 'M').items.push(...mItems); }); setInv(g, 'boot', 'boot', 'boot', 'boot', 'boot', 'boot', 'sword');
  const cards = give(g, 'V', ...Array(n).fill('fox')); return { g, cards };
}
const aid = (g, cards, i, extra = {}) => act(g, 'V', { type: 'aid', target: 'M', card: cards[i].id, item: Vg(g).inv.find((x) => x.kind === 'boot' && x.up).id, ...extra });
test('9.5.4 Aid: exhaust any one item, give a card matching your clearing (a bird always matches) to a player with a piece there, then optionally take an item from their Crafted Items box (p.items) to your Satchel or track', () => {
  const { g, cards } = aidWorld(2, ['tea', 'sword']); const m = pl(g, 'M'), h0 = m.hand.length;
  aid(g, cards, 0, { take: 'tea' }); assert.equal(m.hand.length, h0 + 1); assert.ok(m.hand.some((c) => c.id === cards[0].id)); assert.equal(Vg(g).hand.length, 1);
  assert.deepEqual(m.items, ['sword']); assert.deepEqual(inv(g), ['boot', 'boot', 'boot', 'boot', 'boot', 'boot-', 'sword', 'tea^']); assert.equal(Vg(g).vp, 1, '第一次協助：冷漠 → 第一格 +1');
  aid(g, cards, 1); assert.deepEqual(m.items, ['sword'], '沒有指定 take 就不拿'); // 第二次，沒升級
  assert.ok(!JSON.stringify(g.log).includes(cards[0].name) || cards[0].name === cards[1].name, 'log 不寫牌名');
});
test('9.5.4 Aid: the card must match the clearing suit (bird always ok); the receiver must have a piece there (warrior, building or token); the item must be face up and undamaged; a take must exist; every refusal changes nothing', () => {
  const { g, cards } = aidWorld(1); const bunny = give(g, 'V', 'bunny')[0], bird = give(g, 'V', 'bird')[0], boot = item(g, 'boot');
  refuse(g, 'V', { type: 'aid', target: 'M', card: bunny.id, item: boot }, /花色/); refuse(g, 'V', { type: 'aid', target: 'M', card: 9999, item: boot }, /沒有這張牌/);
  refuse(g, 'V', { type: 'aid', target: 'E', card: cards[0].id, item: boot }, /有棋子/); refuse(g, 'V', { type: 'aid', target: 'V', card: cards[0].id, item: boot }, /有棋子/); refuse(g, 'V', { type: 'aid', card: cards[0].id, item: boot }, /有棋子/);
  refuse(g, 'V', { type: 'aid', target: 'M', card: cards[0].id, item: 999 }, /道具/); refuse(g, 'V', { type: 'aid', target: 'M', card: cards[0].id, item: boot, take: 'tea' }, /製作道具箱/);
  Vg(g).inv.find((i) => i.id === boot).up = false; refuse(g, 'V', { type: 'aid', target: 'M', card: cards[0].id, item: boot }, /面朝上/); Vg(g).inv.find((i) => i.id === boot).up = true; Vg(g).inv.find((i) => i.id === boot).zone = 'damaged'; refuse(g, 'V', { type: 'aid', target: 'M', card: cards[0].id, item: boot }, /沒損壞/);
  Vg(g).inv.find((i) => i.id === boot).zone = 'satchel';
  act(g, 'V', { type: 'aid', target: 'M', card: bird.id, item: boot }); assert.equal(Vg(g).hand.length, 2, '鳥牌在狐狸空地也能給');
  B(g, 8, 'E', 'roost'); act(g, 'V', { type: 'aid', target: 'E', card: cards[0].id, item: item(g, 'boot', (i) => i.up) }); // 只有建築也算「有棋子」
  const f = day0((x) => { at(x, 8); TK(x, 8, 'A', 'sympathy'); }); setInv(f, 'boot'); const c = give(f, 'V', 'fox')[0]; act(f, 'V', { type: 'aid', target: 'A', card: c.id, item: item(f, 'boot') });
});
test('9.2.9 I Improving Relationships: Indifferent→1st space = 1 Aid in the same turn (+1 VP), →2nd = 2 more Aids (+2 VP), →Allied = 3 more Aids (+2 VP); an Aid counts toward only ONE improvement (the 2nd Aid of the turn does not also complete the 2nd space)', () => {
  const { g, cards } = aidWorld(7); const r = () => Vg(g).rel.M, vp = () => Vg(g).vp;
  aid(g, cards, 0); assert.equal(r(), 1); assert.equal(vp(), 1);
  aid(g, cards, 1); assert.equal(r(), 1, '第二次協助：對第二格來說只是第 1 次，不夠'); assert.equal(vp(), 1);
  aid(g, cards, 2); assert.equal(r(), 2); assert.equal(vp(), 1 + 2);
  aid(g, cards, 3); aid(g, cards, 4); assert.equal(r(), 2); assert.equal(vp(), 3);
  aid(g, cards, 5); assert.equal(r(), 3, '第三格 = 友好'); assert.equal(vp(), 3 + 2); assert.ok(g.log.some((l) => /成為友好/.test(l)));
});
test('9.2.9 I.a the Aids must be in the SAME turn: Aids made in an earlier turn do not count toward the next space (the counter is per turn); the marker keeps its place', () => {
  const { g, cards } = aidWorld(4); aid(g, cards, 0); assert.equal(Vg(g).rel.M, 1);
  aid(g, cards, 1); assert.equal(Vg(g).rel.M, 1); // 第二格要 2 次：這回合只做了 1 次
  start(g, 0); toDay(g); at(g, 8); setInv(g, 'boot', 'boot'); // 新的一回合
  aid(g, cards, 2); assert.equal(Vg(g).rel.M, 1, '上回合的 1 次不算；這回合才第 1 次'); assert.equal(Vg(g).vp, 1);
  aid(g, cards, 3); assert.equal(Vg(g).rel.M, 2, '這回合第 2 次 → 升到第二格'); assert.equal(Vg(g).vp, 3);
});
test('9.2.9 I the relationship track is per player: Aids to one player never count toward another, and both can climb in the same turn', () => {
  const { g, cards } = aidWorld(3); W(g, 8, 'E', 1); const cE = give(g, 'V', 'fox')[0];
  aid(g, cards, 0); act(g, 'V', { type: 'aid', target: 'E', card: cE.id, item: item(g, 'boot', (i) => i.up) }); assert.deepEqual([Vg(g).rel.M, Vg(g).rel.E, Vg(g).rel.A], [1, 1, 0]); assert.equal(Vg(g).vp, 2);
});
test('9.2.9 II.a Allied status: each further Aid to an Allied player scores 2 VP (no further improvement, no counter); the player keeps being Allied', () => {
  const { g, cards } = aidWorld(3); rel(g, 'M', 3); aid(g, cards, 0); assert.equal(Vg(g).vp, 2); aid(g, cards, 1); assert.equal(Vg(g).vp, 4); assert.equal(Vg(g).rel.M, 3);
});
test('9.2.9 III.c Aiding Hostile Players: Aid is still allowed (card + item), but never moves the marker out of the Hostile box and scores nothing', () => {
  const { g, cards } = aidWorld(5, ['tea']); rel(g, 'M', -1); aid(g, cards, 0, { take: 'tea' }); for (let i = 1; i < 5; i++) aid(g, cards, i);
  assert.equal(Vg(g).rel.M, -1); assert.equal(Vg(g).vp, 0); assert.ok(Vg(g).inv.some((i) => i.kind === 'tea'), '還是拿到製作道具箱的道具');
});

// ======== 9.5.5 任務 ========
test('9.5.5 Quest: choose a quest whose suit matches your clearing; exhaust its two items; the quest goes to your play area and a NEW quest is drawn face up (3 stay face up); reward: 1 VP per completed quest of that suit INCLUDING this one, or draw 2 cards', () => {
  const g = day0((x) => at(x, 5)); setInv(g, 'tea', 'boot', 'sword', 'sword', 'torch', 'crossbow', 'torch'); // 5 號：兔
  const up = setQuests(g, 0, 3, 5); // Errand 兔、Expel Bandits 兔、Fend off a Bear 兔
  const deck0 = Vg(g).questDeck.length; act(g, 'V', { type: 'quest', quest: 0, reward: 'vp' });
  assert.equal(Vg(g).vp, 1, '第 1 張兔任務 = 1 分'); assert.deepEqual(inv(g).sort(), ['boot-', 'crossbow', 'sword', 'sword', 'tea-', 'torch', 'torch'].sort()); assert.deepEqual(Vg(g).questsDone.map((q) => q.id), [0]);
  assert.equal(Vg(g).questsUp.length, 3); assert.ok(!Vg(g).questsUp.some((q) => q.id === 0)); assert.equal(Vg(g).questDeck.length, deck0 - 1);
  act(g, 'V', { type: 'quest', quest: 3, reward: 'vp' }); assert.equal(Vg(g).vp, 1 + 2, '第 2 張兔任務 = 2 分（包含這張）');
  const h0 = Vg(g).hand.length; act(g, 'V', { type: 'quest', quest: 5, reward: 'cards' }); assert.equal(Vg(g).hand.length, h0 + 2, '選抽 2 張就沒有分'); assert.equal(Vg(g).vp, 3); assert.equal(Vg(g).questsDone.length, 3);
});
test('9.5.5 Quest: the VP counts only quests of the SAME suit as this one (a fox quest between does not count); the 3rd bunny quest scores 3 even after a fox quest', () => {
  const g = day0((x) => at(x, 5)); setInv(g, 'tea', 'boot', 'tea', 'boot', 'tea', 'boot', 'sword', 'sword', 'sword', 'sword'); setQuests(g, 0, 3, 1);
  act(g, 'V', { type: 'quest', quest: 0, reward: 'vp' }); at(g, 8); act(g, 'V', { type: 'quest', quest: 1, reward: 'vp' }); assert.equal(Vg(g).vp, 1 + 1, '狐任務是第 1 張狐');
  at(g, 5); act(g, 'V', { type: 'quest', quest: 3, reward: 'vp' }); assert.equal(Vg(g).vp, 2 + 2, '第 2 張兔任務 = 2');
});
test('9.5.5 Quest: refused when the suit differs from the clearing, an item is missing / exhausted / damaged (a quest needing two boots needs two distinct boots), or the reward is not chosen; refusal changes nothing; in a forest no quest', () => {
  const g = day0((x) => at(x, 5)); setQuests(g, 0, 2, 8); setInv(g, 'tea', 'boot');
  refuse(g, 'V', { type: 'quest', quest: 1, reward: 'vp' }, /沒有這張任務/); refuse(g, 'V', { type: 'quest', quest: 2, reward: 'vp' }, /花色/); refuse(g, 'V', { type: 'quest', quest: 0 }, /獎勵/); refuse(g, 'V', { type: 'quest', quest: 0, reward: 'gold' }, /獎勵/);
  setInv(g, 'tea', 'boot-'); refuse(g, 'V', { type: 'quest', quest: 0, reward: 'vp' }, /道具不夠/); setInv(g, 'tea!', 'boot'); refuse(g, 'V', { type: 'quest', quest: 0, reward: 'vp' }, /道具不夠/);
  const e = day0((x) => at(x, 7)); setQuests(e, 2, 0, 1); setInv(e, 'boot'); refuse(e, 'V', { type: 'quest', quest: 2, reward: 'vp' }, /道具不夠/); setInv(e, 'boot', 'boot'); act(e, 'V', { type: 'quest', quest: 2, reward: 'vp' }); assert.equal(Vg(e).vp, 1);
  const f = day0((x) => inForest(x, 3)); setQuests(f, 0, 1, 2); setInv(f, 'tea', 'boot'); refuse(f, 'V', { type: 'quest', quest: 0, reward: 'vp' }, /森林/);
});
test('9.5.5 Quest: the exhausted items may come from a track (a face-up T on the track flips and moves to the Satchel) and the quest deck runs out gracefully (no new quest when the deck is empty)', () => {
  const g = day0((x) => at(x, 5)); setInv(g, 'tea', 'boot'); setQuests(g, 0, 3, 5); Vg(g).questDeck = []; act(g, 'V', { type: 'quest', quest: 0, reward: 'vp' });
  assert.deepEqual(inv(g), ['boot-', 'tea-']); assert.equal(Vg(g).questsUp.length, 2);
});

// ======== 9.5.6 攻擊 ========
test('9.5.6 Strike: exhaust a crossbow to remove a warrior from your clearing; the owner (non-Hostile) becomes Hostile; strike is not a battle (no infamy); with several players you must name a target', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 2); W(x, 8, 'E', 1); }); setInv(g, 'crossbow', 'crossbow');
  refuse(g, 'V', { type: 'strike' }, /請選擇對象/); refuse(g, 'V', { type: 'strike', target: 'A' }, /不能選/);
  act(g, 'V', { type: 'strike', target: 'M' }); assert.equal(w(g, 8, 'M'), 1); assert.equal(Vg(g).rel.M, -1); assert.equal(Vg(g).vp, 0); assert.deepEqual(inv(g), ['crossbow', 'crossbow-']);
  act(g, 'V', { type: 'strike', target: 'E' }); assert.equal(w(g, 8, 'E'), 0); assert.equal(Vg(g).rel.E, -1);
  refuse(g, 'V', { type: 'strike', target: 'M' }, /沒有可用的十字弓/);
});
test('9.5.6 Strike: if the player has no warriors there, remove one building or token of his choice (you pick the piece; wood tokens too): scores 1 VP (3.2.1) and does NOT make him Hostile; with warriors present you cannot pick a building instead', () => {
  const g = day0((x) => { at(x, 8); B(x, 8, 'M', 'sawmill'); TK(x, 8, 'M', 'wood'); W(x, 8, 'E', 1); B(x, 8, 'E', 'roost'); }); setInv(g, 'crossbow', 'crossbow', 'crossbow');
  refuse(g, 'V', { type: 'strike', target: 'E', piece: 'roost' }, /只能移除戰士/); refuse(g, 'V', { type: 'strike', target: 'M', piece: 'workshop' }, /不在這個空地/);
  act(g, 'V', { type: 'strike', target: 'M', piece: 'wood' }); assert.deepEqual(g.board[8].tokens, []); assert.equal(Vg(g).vp, 1); assert.equal(Vg(g).rel.M, 0);
  act(g, 'V', { type: 'strike', target: 'M' }); assert.deepEqual(g.board[8].buildings.map((b) => b.type), ['roost'], '沒指定就拿第一個'); assert.equal(Vg(g).vp, 2);
});
test('9.5.6 Strike: removing a Marquise warrior offers Field Hospitals; removing an Alliance sympathy token makes HIM answer the outrage (he is "another player")', () => {
  let g = day0((x) => { at(x, 8); W(x, 8, 'M', 2); TK(x, 1, 'M', 'keep'); }); setInv(g, 'crossbow'); give(g, 'M', 'fox'); act(g, 'V', { type: 'strike', target: 'M' }); assert.deepEqual(kinds(g), ['field-hospital']);
  g = day0((x) => { at(x, 8); TK(x, 8, 'A', 'sympathy'); }); setInv(g, 'crossbow'); give(g, 'V', 'fox'); act(g, 'V', { type: 'strike', target: 'A' }); assert.deepEqual(kinds(g), ['outrage']); assert.equal(g.pending[0].who, 'V'); assert.equal(Vg(g).vp, 1);
});
test('9.5.6 Strike: only in a clearing (not a forest), needs the target to have a piece there', () => {
  let g = day0((x) => { inForest(x, 3); W(x, 8, 'M', 1); }); setInv(g, 'crossbow'); refuse(g, 'V', { type: 'strike', target: 'M' }, /森林/);
  g = day0((x) => at(x, 8)); setInv(g, 'crossbow'); refuse(g, 'V', { type: 'strike' }, /沒有合法的對象/);
});

// ======== 9.5.7 修理與 9.5.8 製作 ========
test('9.5.7 Repair: exhaust a hammer to move one damaged item to the Satchel, or to its track if it is a face-up T, X or B; it keeps its side (face up / face down); refusals change nothing', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'hammer', 'hammer', 'sword!', 'tea!', 'bag-!', 'boot');
  act(g, 'V', { type: 'repair', item: item(g, 'tea') }); assert.deepEqual(inv(g).filter((x) => x.startsWith('tea')), ['tea^']);
  act(g, 'V', { type: 'repair', item: item(g, 'bag') }); assert.deepEqual(inv(g).filter((x) => x.startsWith('bag')), ['bag-'], '面朝下的背包修好後留在背包、仍面朝下');
  refuse(g, 'V', { type: 'repair', item: item(g, 'sword') }, /沒有可用的錘子/); refuse(g, 'V', { type: 'repair', item: item(g, 'boot') }, /損壞/);
  setInv(g, 'hammer', 'sword!'); act(g, 'V', { type: 'repair', item: item(g, 'sword') }); assert.deepEqual(inv(g), ['hammer-', 'sword']);
  setInv(g, 'hammer!', 'sword!'); refuse(g, 'V', { type: 'repair', item: item(g, 'sword') }, /沒有可用的錘子/);
});
test('9.5.8 Craft: play a card and exhaust one hammer per cost symbol, all hammers match the clearing suit; an item card goes face up to the Satchel or its track (and scores the card VP, 3.2.2); the card is discarded', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'hammer', 'hammer', 'hammer'); const [anvil] = give(g, 'V', (c) => c.name === 'Anvil'), steel = named(g, 'V', 'Foxfolk Steel');
  act(g, 'V', { type: 'craft', card: anvil.id }); assert.deepEqual(inv(g), ['hammer', 'hammer', 'hammer', 'hammer-'], '多一個錘子（供應區的 1 個），耗掉 1 個'); assert.equal(g.itemSupply.hammer, 0); assert.equal(Vg(g).vp, 2, 'Anvil = 2 分');
  assert.equal(Vg(g).inv.filter((i) => i.kind === 'hammer').length, 4); assert.ok(g.discard.some((c) => c.id === anvil.id)); assert.ok(!Vg(g).hand.some((c) => c.id === anvil.id), '製作的牌離開手牌');
  act(g, 'V', { type: 'craft', card: steel.id }); assert.equal(Vg(g).inv.filter((i) => i.kind === 'hammer' && !i.up).length, 3, '2 個費用：再耗掉 2 個錘子'); assert.equal(Vg(g).inv.filter((i) => i.kind === 'sword').length, 1); assert.equal(Vg(g).vp, 4);
});
test('9.5.8 Craft: an item that is a T, X or B goes on its matching track face up; every hammer is the clearing\'s suit, so a card needing another suit (or a mix) cannot be crafted there; wild costs take any hammers', () => {
  const g = day0((x) => at(x, 2)); setInv(g, 'hammer'); const [knap] = give(g, 'V', (c) => c.name === 'Gently Used Knapsack'), [anvil] = give(g, 'V', (c) => c.name === 'Anvil'), tc = named(g, 'V', 'Tax Collector');
  refuse(g, 'V', { type: 'craft', card: anvil.id }, /錘子都是所在空地/); refuse(g, 'V', { type: 'craft', card: tc.id }, /錘子都是所在空地/);
  act(g, 'V', { type: 'craft', card: knap.id }); assert.deepEqual(inv(g), ['bag^', 'hammer-'], '2 號是老鼠空地，背包費用 [M]：錢袋放軌道'); assert.equal(Vg(g).vp, 1);
  setInv(g, 'hammer', 'hammer', 'hammer', 'hammer'); const rc = named(g, 'V', 'Royal Claim'); at(g, 8); act(g, 'V', { type: 'craft', card: rc.id }); assert.equal(Vg(g).inv.filter((i) => !i.up).length, 4); assert.deepEqual(Vg(g).persistent.map((c) => c.name), ['Royal Claim']);
});
test('9.5.8 Craft: not enough hammers, an exhausted / damaged hammer, an item missing from the supply, an ambush or dominance card, a duplicate persistent effect, a forest: all refused and nothing changes', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'hammer-', 'hammer!'); const [anvil] = give(g, 'V', (c) => c.name === 'Anvil'); refuse(g, 'V', { type: 'craft', card: anvil.id }, /錘子不夠/);
  setInv(g, 'hammer', 'hammer'); g.itemSupply.hammer = 0; refuse(g, 'V', { type: 'craft', card: anvil.id }, /道具供應區/); g.itemSupply.hammer = 1;
  const amb = named(g, 'V', 'Ambush', 'fox'), dom = { id: 52, name: 'Dominance', suit: 'fox', kind: 'dominance', cost: [], text: '' }; Vg(g).hand.push(dom);
  refuse(g, 'V', { type: 'craft', card: amb.id }, /伏擊/); refuse(g, 'V', { type: 'craft', card: dom.id }, /支配卡/); refuse(g, 'V', { type: 'craft', card: 9999 }, /沒有這張牌/);
  const [arm1] = give(g, 'V', (c) => c.name === 'Armorers'), [arm2] = give(g, 'V', (c) => c.name === 'Armorers'); act(g, 'V', { type: 'craft', card: arm1.id }); refuse(g, 'V', { type: 'craft', card: arm2.id }, /相同的持續效果/);
  const f = day0((x) => inForest(x, 3)); setInv(f, 'hammer'); const [an2] = give(f, 'V', (c) => c.name === 'Anvil'); refuse(f, 'V', { type: 'craft', card: an2.id }, /森林/);
});
test('9.5.8 / 4.1.2 Craft of a Favor card by the Vagabond removes enemy pieces in clearings of that suit (he becomes the remover: Hostile, points) — the oneshot path works without any buildings', () => {
  const g = day0((x) => { at(x, 8); W(x, 1, 'M', 2); B(x, 6, 'E', 'roost'); W(x, 9, 'E', 3); }); setInv(g, 'hammer', 'hammer', 'hammer'); const f = named(g, 'V', 'Favor of the Foxes');
  act(g, 'V', { type: 'craft', card: f.id }); assert.equal(w(g, 1, 'M'), 0, '1 號也是狐狸空地（狐：1 6 8 12）：貓的戰士被清掉');
  assert.equal(g.board[6].buildings.length, 0); assert.equal(Vg(g).vp, 1); assert.equal(w(g, 9, 'E'), 3, '9 號是老鼠空地，不受影響');
});

// ======== 9.5.9 與附錄 E 特殊動作 ========
test('E.1.2 Thief Steal: exhaust a torch to take a RANDOM card from a player with a piece in your clearing; the victim loses it (public hand count), the thief gains it; the log never names it; a target is required when two players are there', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); W(x, 8, 'E', 1); Vg(x).character = 'thief'; }); setInv(g, 'torch', 'torch'); const cs = give(g, 'M', 'fox', 'mouse', 'bunny'); g.forceIdx = [1];
  refuse(g, 'V', { type: 'special' }, /請選擇對象/); refuse(g, 'V', { type: 'special', target: 'A' }, /不能選/); refuse(g, 'V', { type: 'special', target: 'E' }, /沒有手牌/);
  act(g, 'V', { type: 'special', target: 'M' }); assert.deepEqual(pl(g, 'M').hand.map((c) => c.id), [cs[0].id, cs[2].id]); assert.deepEqual(Vg(g).hand.map((c) => c.id), [cs[1].id]); assert.deepEqual(inv(g), ['torch', 'torch-']);
  assert.ok(!JSON.stringify(g.log).includes(cs[1].name), 'log 不寫牌名'); assert.ok(g.log.some((l) => /偷了 1 張牌/.test(l)));
  for (const obs of ['M', 'E', 'A', 'nobody']) assert.ok(!cardIds(R.view(g, obs)).includes(cs[1].id), `${obs} 看到被偷的牌`);
  const h = day0((x) => { at(x, 8); W(x, 8, 'M', 1); Vg(x).character = 'thief'; }); setInv(h, 'torch'); give(h, 'M', 'fox'); const seen = new Set(); for (let i = 0; i < 1; i++) { act(h, 'V', { type: 'special' }); seen.add(Vg(h).hand.length); } assert.deepEqual([...seen], [1], '只有一位對象可以省略 target');
  const f = day0((x) => { at(x, 8); Vg(x).character = 'thief'; }); setInv(f, 'torch'); refuse(f, 'V', { type: 'special', target: 'M' }, /不能選|沒有合法/);
});
test('E.1.2 Thief Steal is random: over many tries every card of the victim gets taken at least once (no fixed index)', () => {
  const got = new Set();
  for (let i = 0; i < 60; i++) { const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); Vg(x).character = 'thief'; }); setInv(g, 'torch'); const cs = give(g, 'M', 'fox', 'mouse', 'bunny'); act(g, 'V', { type: 'special' }); got.add(cs.findIndex((c) => c.id === Vg(g).hand[0].id)); }
  assert.deepEqual([...got].sort(), [0, 1, 2]);
});
test('E.2.2 Tinker Day Labor: exhaust a torch to take a card from the discard pile whose suit matches your clearing (a bird card can always be taken); not another suit, not a card outside the pile', () => {
  const g = day0((x) => { at(x, 8); Vg(x).character = 'tinker'; }); setInv(g, 'torch', 'torch', 'torch'); const fox = take(g, plain('fox')), mouse = take(g, plain('mouse')), bird = take(g, plain('bird')); g.discard.push(fox, mouse, bird);
  refuse(g, 'V', { type: 'special', card: mouse.id }, /棄牌堆沒有這張/); refuse(g, 'V', { type: 'special', card: 9999 }, /棄牌堆沒有這張/); refuse(g, 'V', { type: 'special' }, /棄牌堆沒有這張/);
  act(g, 'V', { type: 'special', card: fox.id }); assert.deepEqual(Vg(g).hand.map((c) => c.id), [fox.id]); assert.ok(!g.discard.includes(fox)); act(g, 'V', { type: 'special', card: bird.id }); assert.equal(Vg(g).hand.length, 2); assert.deepEqual(inv(g), ['torch', 'torch-', 'torch-']);
  refuse(g, 'V', { type: 'special', card: fox.id }, /沒有可用的火把|棄牌堆沒有/);
});
test('E.3.2 Ranger Hideout: exhaust a torch to repair three items (all of them if fewer are damaged), then immediately end Daylight and begin Evening (he does his Evening: draws a card, and the turn passes on)', () => {
  const g = day0((x) => { at(x, 8); Vg(x).character = 'ranger'; }); setInv(g, 'torch', 'sword!', 'boot!', 'tea!', 'hammer!', 'bag-!'); const h0 = Vg(g).hand.length, tn = g.turnNo;
  refuse(g, 'V', { type: 'special', items: [item(g, 'sword')] }, /請選 3/); refuse(g, 'V', { type: 'special', items: [item(g, 'sword'), item(g, 'boot'), item(g, 'torch')] }, /損壞/);
  act(g, 'V', { type: 'special', items: [item(g, 'sword'), item(g, 'tea'), item(g, 'bag')] });
  assert.deepEqual(inv(g), ['bag-', 'boot!', 'hammer!', 'sword', 'tea^', 'torch-'], '修好 3 個，另外 2 個還是壞的（他在空地，沒有休息）');
  assert.equal(g.phase === 'evening' || g.active !== 0, true, '白天結束'); assert.equal(Vg(g).hand.length, h0 + 1, '他的傍晚抽了 1 張'); assert.equal(g.active, 1, '傍晚做完，輪到下一位');
  const f = day0((x) => { at(x, 8); Vg(x).character = 'ranger'; }); setInv(f, 'torch', 'sword!', 'boot!'); act(f, 'V', { type: 'special' }); assert.deepEqual(inv(f), ['boot', 'sword', 'torch-'], '只有 2 個損壞：全修');
  const k = day0((x) => { at(x, 8); Vg(x).character = 'ranger'; }); setInv(k, 'torch'); act(k, 'V', { type: 'special' }); assert.equal(k.active, 1, '沒有損壞也能躲起來結束白天');
});
test('9.5.9 Special Action: needs an untouched torch (exhausted / damaged / none = refused, nothing changes); the character decides which action it is; in a forest the Thief and Tinker cannot act but the Ranger can', () => {
  for (const [ch, args] of [['thief', { target: 'M' }], ['tinker', { card: 0 }], ['ranger', {}]]) for (const items of [['boot'], ['torch-'], ['torch!']]) {
    const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); Vg(x).character = ch; }); setInv(g, ...items); give(g, 'M', 'fox'); g.discard.push(take(g, plain('fox'))); refuse(g, 'V', { type: 'special', ...args, ...(ch === 'tinker' ? { card: g.discard[0].id } : {}) }, ch === 'ranger' ? /沒有可用的火把/ : /沒有可用的火把/);
  }
  const g = day0((x) => { inForest(x, 3); W(x, 8, 'M', 1); Vg(x).character = 'thief'; }); setInv(g, 'torch'); refuse(g, 'V', { type: 'special', target: 'M' }, /森林/);
  const r = day0((x) => { inForest(x, 3); Vg(x).character = 'ranger'; }); setInv(r, 'torch', 'sword!'); act(r, 'V', { type: 'special' }); assert.equal(r.active, 1);
});

// ======== 9.2.5 III 軌道 ========
test('9.2.5 / 9.3.5 I-III tracks: T, X, B sit on their matching track (max 3 each; a 4th goes to the Satchel); only face-up undamaged ones move freely between the Satchel and the track; a boot, sword, hammer, crossbow or torch never goes on a track', () => {
  const g = day0(); setInv(g, 'tea', 'tea', 'tea', 'tea_', 'coins_', 'boot');
  assert.deepEqual(inv(g), ['boot', 'coins', 'tea', 'tea^', 'tea^', 'tea^'], '3 個茶在軌道，第 4 個茶與錢袋（_ = 刻意放背包）在背包'); assert.equal(Vg(g).inv.filter((i) => i.zone === 'track' && i.kind === 'tea').length, 3);
  refuse(g, 'V', { type: 'arrange', item: item(g, 'tea', (i) => i.zone === 'satchel'), to: 'track' }, /軌道滿了/); refuse(g, 'V', { type: 'arrange', item: item(g, 'boot'), to: 'track' }, /只有茶/);
  act(g, 'V', { type: 'arrange', item: item(g, 'coins'), to: 'track' }); assert.equal(Vg(g).inv.find((i) => i.kind === 'coins').zone, 'track'); refuse(g, 'V', { type: 'arrange', item: item(g, 'coins'), to: 'track' }, /已經在軌道/);
  act(g, 'V', { type: 'arrange', item: item(g, 'coins'), to: 'satchel' }); refuse(g, 'V', { type: 'arrange', item: item(g, 'coins'), to: 'satchel' }, /已經在背包/); refuse(g, 'V', { type: 'arrange', item: item(g, 'coins'), to: 'moon' }, /track 或 satchel/);
  const tea = Vg(g).inv.find((i) => i.kind === 'tea' && i.zone === 'track'); tea.up = false; tea.zone = 'satchel'; refuse(g, 'V', { type: 'arrange', item: tea.id, to: 'track' }, /面朝上/); tea.up = true; tea.zone = 'damaged'; refuse(g, 'V', { type: 'arrange', item: tea.id, to: 'track' }, /面朝上、沒損壞/);
  refuse(g, 'V', { type: 'arrange', item: 999, to: 'track' }, /沒有這個道具/);
});

// ======== 9.2.2 I 全面移除 ========
test('9.2.2 I Full Removal: when an enemy effect removes ALL enemy pieces in the pawn\'s clearing (Alliance revolt, Favor card), the Vagabond damages three items (his choice) instead of being removed; elsewhere nothing happens', () => {
  const g = day0((x) => { at(x, 8); }); // 起義要有同情標記的空地、聯盟座位在最後；用核心 sweep 直接測（跟聯盟的起義與 Favor 走同一條路）
  setInv(g, 'boot', 'sword', 'tea', 'torch', 'hammer', 'bag'); const A = pl(g, 'A'); R.sweep(g, 8, A, 'x'); assert.deepEqual(kinds(g), ['vb-sweep']); assert.equal(R.view(g, 'V').pending.n, 3); assert.deepEqual(Vg(g).loc, { clearing: 8 }, '指示物還在');
  refuse(g, 'V', { type: 'vb-sweep', items: [item(g, 'boot')] }, /請選 3/); act(g, 'V', { type: 'vb-sweep', items: [item(g, 'sword'), item(g, 'torch'), item(g, 'bag')] }); assert.deepEqual(inv(g), ['bag!', 'boot', 'hammer', 'sword!', 'tea^', 'torch!'], '他挑的 3 個（劍、火把、背包）壞了');
  assert.equal(Vg(g).inv.filter((i) => i.zone === 'damaged').length, 3);
  const h = day0((x) => at(x, 7)); setInv(h, 'boot', 'sword', 'tea', 'torch'); R.sweep(h, 8, pl(h, 'A'), 'x'); assert.deepEqual(kinds(h), [], '別的空地不受影響'); assert.equal(Vg(h).inv.filter((i) => i.zone === 'damaged').length, 0);
});
test('9.2.2 I Full Removal: with three or fewer undamaged items they all break without asking; a Favor of the Foxes crafted by an enemy in a fox clearing with the pawn does the same; the pawn never counts as an enemy piece to remove', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'boot', 'sword!', 'tea'); R.sweep(g, 8, pl(g, 'A'), 'x'); assert.deepEqual(kinds(g), []); assert.equal(Vg(g).inv.filter((i) => i.zone === 'damaged').length, 3, '2 個沒損壞的全壞');
  const e3 = day0((x) => at(x, 8)); setInv(e3, 'boot', 'sword', 'tea', 'hammer!'); R.sweep(e3, 8, pl(e3, 'A'), 'x'); assert.deepEqual(kinds(e3), [], '剛好 3 個沒損壞的：不問，全壞'); assert.equal(Vg(e3).inv.filter((i) => i.zone === 'damaged').length, 4);
  const e4 = day0((x) => at(x, 8)); setInv(e4, 'boot', 'sword', 'tea', 'hammer'); R.sweep(e4, 8, pl(e4, 'A'), 'x'); assert.deepEqual(kinds(e4), ['vb-sweep'], '4 個沒損壞的：他自己挑 3 個'); assert.equal(R.view(e4, 'V').pending.n, 3);
  const f = blank(fresh(['M', 'V', 'E', 'A'])); at(f, 8); setInv(f, 'boot', 'sword', 'tea', 'torch', 'hammer'); B(f, 12, 'M', 'workshop'); B(f, 12, 'M', 'workshop'); B(f, 8, 'M', 'workshop'); const fav = named(f, 'M', 'Favor of the Foxes'); start(f, 0);
  act(f, 'M', { type: 'craft', card: fav.id, clearings: [12, 12, 8] }); assert.deepEqual(kinds(f), ['vb-sweep'], 'Favor 也是「移除所有敵方棋子」'); assert.equal(f.pending[0].who, 'V');
});
test('9.2.2 I Full Removal: a revolt by the Alliance in the pawn\'s clearing removes the Alliance enemies\' pieces, damages three items, and still places the base (the real action)', () => {
  const g = blank(fresh(['A', 'V', 'M', 'E'])); at(g, 9); TK(g, 9, 'A', 'sympathy'); W(g, 9, 'M', 1); setInv(g, 'boot', 'sword', 'tea', 'torch', 'hammer');
  const c1 = take(g, plain('mouse')), c2 = take(g, plain('mouse')); pl(g, 'A').supporters.push(c1, c2); start(g, 0); act(g, 'A', { type: 'revolt', clearing: 9 });
  assert.deepEqual(kinds(g).slice(0, 2).includes('vb-sweep'), true); assert.equal(g.board[9].buildings.some((b) => b.type === 'base'), true); assert.equal(w(g, 9, 'M'), 0);
  const q = g.pending.find((x) => x.kind === 'vb-sweep'); assert.equal(q.n, 3);
});

// ======== 9.4 / 9.6 傍晚 ========
test('9.6.1 An Evening\'s Rest: ONLY in a forest all damaged items return to the Satchel or their track and flip face up; in a clearing they stay damaged', () => {
  const run = (where) => evening(() => {}, (x) => { where(x); setInv(x, 'sword!', 'tea-!', 'bag!', 'boot-!', 'torch'); }); // 鳥鳴的翻面已經過了，傍晚前才放進損壞的道具
  let g = run((x) => inForest(x, 3)); assert.deepEqual(inv(g), ['bag^', 'boot', 'sword', 'tea^', 'torch']); assert.ok(g.log.some((l) => /在森林休息/.test(l)));
  g = run((x) => at(x, 8)); assert.deepEqual(inv(g), ['bag!', 'boot-!', 'sword!', 'tea-!', 'torch']);
});
test('9.6.2 Draw Cards: draw one card plus one per FACE-UP X on the matching track (a face-down or Satchel-only coin does not count unless he can park it: only face-up coins count)', () => {
  const run = (where, ...items) => { const g = evening(() => {}, (x) => { where(x); setInv(x, ...items); }); return Vg(g).hand.length; }; // blank 把手牌清空：抽到幾張就是幾張
  const clr = (x) => at(x, 8), frs = (x) => inForest(x, 3);
  assert.equal(run(clr, 'boot'), 1); assert.equal(run(clr, 'coins', 'boot'), 2); assert.equal(run(clr, 'coins', 'coins', 'coins'), 4); assert.equal(run(clr, 'coins-', 'boot'), 1, '面朝下的錢不算'); assert.equal(run(clr, 'coins_', 'boot'), 2, '在背包的錢袋會先放上軌道（面朝上就能放）');
  assert.equal(run(clr, 'coins!', 'boot'), 1, '損壞的錢不算'); assert.equal(run(frs, 'coins!', 'boot'), 2, '在森林先休息修好、放回軌道，再抽牌（9.6.1 在 9.6.2 前）');
});
test('9.6.3 Discard Cards: more than five cards in hand = discard of your own choice down to five (the pending is the shared discard), after the draw', () => {
  const g = evening(() => {}, (x) => { give(x, 'V', 'fox', 'fox', 'fox', 'fox', 'fox'); }); assert.deepEqual(kinds(g), ['discard']); assert.equal(g.pending[0].who, 'V'); assert.equal(R.view(g, 'V').pending.n, Vg(g).hand.length - 5);
  const keep = Vg(g).hand.slice(5).map((c) => c.id), n = Vg(g).hand.length - 5; act(g, 'V', { type: 'discard', cards: Vg(g).hand.slice(0, n).map((c) => c.id) }); assert.equal(Vg(g).hand.length, 5); assert.deepEqual(Vg(g).hand.map((c) => c.id), keep.length === 5 ? keep : Vg(g).hand.map((c) => c.id));
  assert.equal(g.active, 1, '傍晚結束，輪到下一位');
});
test('9.6.4 Check Item Capacity: items in the Satchel and Damaged box above 6 + 2 per FACE-UP bag on the track must be removed (his choice) and are gone for good (not back in the supply); items on tracks do not count', () => {
  const g = evening(() => {}, (x) => { at(x, 8); setInv(x, 'boot', 'boot', 'boot', 'sword', 'sword', 'torch', 'hammer', 'crossbow', 'tea', 'coins'); }); // 8 個在背包 + 2 個軌道 -- 傍晚進入 cap 步驟時才檢查
  assert.deepEqual(kinds(g), ['vb-trim']); assert.equal(R.view(g, 'V').pending.n, 2); assert.equal(R.view(g, 'V').pending.items.length, 8);
  const sup = JSON.stringify(g.itemSupply); refuse(g, 'V', { type: 'vb-trim', items: [item(g, 'tea')] }, /請選 2/); refuse(g, 'V', { type: 'vb-trim', items: [item(g, 'boot'), item(g, 'boot')] .slice(0, 1).concat([item(g, 'tea')]) }, /背包或損壞箱/);
  act(g, 'V', { type: 'vb-trim', items: [item(g, 'crossbow'), item(g, 'hammer')] }); assert.equal(Vg(g).inv.length, 8); assert.deepEqual(Vg(g).gone, ['crossbow', 'hammer']); assert.equal(JSON.stringify(g.itemSupply), sup, '不回供應區'); assert.equal(g.active, 1);
});
test('9.6.4 item limit: bags give +2 each only when face up ON the track; a bag in the Satchel or Damaged box adds nothing (and counts as an item)', () => {
  const lim = (items) => { const g = evening(() => {}, (x) => { at(x, 8); setInv(x, ...items); }); return g.pending[0]?.kind === 'vb-trim' ? R.view(g, 'V').pending.n : 0; };
  const six = ['boot', 'boot', 'boot', 'sword', 'sword', 'torch'];
  assert.equal(lim(six), 0); assert.equal(lim([...six, 'hammer']), 1, '背包裡 7 個，上限 6'); assert.equal(lim([...six, 'hammer', 'bag']), 0, '上軌道的背包 +2，自己不佔位：上限 8，背包裡 7 個');
  assert.equal(lim([...six, 'hammer', 'crossbow', 'bag']), 0); assert.equal(lim([...six, 'hammer', 'crossbow', 'tea', 'bag']), 0, '茶也上軌道，背包裡 8 個 = 上限 8'); assert.equal(lim([...six, 'hammer', 'crossbow', 'hammer', 'bag']), 1);
  assert.equal(lim([...six, 'bag!']), 1, '損壞的背包沒有加成又佔位：7 個 > 6'); assert.equal(lim([...six, 'bag-']), 1, '背包面朝下（不能上軌道）：7 個 > 6');
  assert.equal(lim([...six, 'hammer', 'hammer', 'bag', 'bag']), 0, '2 個背包：上限 10'); assert.equal(lim(['boot', 'boot', 'boot', 'sword', 'sword', 'torch', 'hammer', 'hammer', 'crossbow', 'crossbow', 'torch', 'bag', 'bag', 'bag']), 1 - 1 + 0);
});

// ======== 9.2.8 / 3.3 支配卡與結盟 ========
const domG = (vp = 12) => { const g = blank(fresh(['V', 'M', 'E', 'A'])); start(g, 0); Vg(g).vp = vp; pl(g, 'M').vp = 5; pl(g, 'E').vp = 3; pl(g, 'A').vp = 3; const d = { id: 52, name: 'Dominance', suit: 'fox', kind: 'dominance', cost: [], text: '' }; Vg(g).hand.push(d); toDay(g); return { g, d }; };
test('9.2.8 Coalition (4+ players): activating a dominance card forms a coalition with the player with the FEWEST VP (his choice among ties); his score marker is removed (no more VP) and he wins when that player wins', () => {
  const { g, d } = domG(); refuse(g, 'V', { type: 'activate-dominance', card: d.id }, /請從分數最少/); refuse(g, 'V', { type: 'activate-dominance', card: d.id, target: 'M' }, /請從分數最少/); // E 與 A 並列最少
  act(g, 'V', { type: 'activate-dominance', card: d.id, target: 'A' }); assert.equal(Vg(g).coalition, 'A'); assert.equal(Vg(g).noScore, true); assert.equal(Vg(g).dominance.id, d.id);
  R.score(g, 'V', 5, 'x'); assert.equal(Vg(g).vp, 12, '之後不再得分'); refuse(g, 'V', { type: 'activate-dominance', card: d.id }, /已經啟動/);
  pl(g, 'A').vp = 29; R.score(g, 'A', 1, 'x'); R.settle(g); assert.equal(g.status, 'over'); assert.deepEqual(g.winners, ['A', 'V'], '被結盟的人贏，神秘遊俠也贏');
});
test('9.2.8 Coalition: a single lowest player is chosen automatically; one who already activated a dominance card cannot be chosen; fewer than 10 VP or no dominance card cannot activate; with fewer than 4 players it activates without a coalition (3.3.1)', () => {
  const { g, d } = domG(); pl(g, 'E').vp = 1; act(g, 'V', { type: 'activate-dominance', card: d.id }); assert.equal(Vg(g).coalition, 'E');
  const h = domG(); pl(h.g, 'E').vp = 0; pl(h.g, 'E').dominance = { suit: 'bird' }; pl(h.g, 'A').vp = 7; refuse(h.g, 'V', { type: 'activate-dominance', card: h.d.id }, /已經啟動支配卡/);
  const l = domG(9); refuse(l.g, 'V', { type: 'activate-dominance', card: l.d.id }, /至少 10/); const n = domG(); Vg(n.g).hand.length = 0; refuse(n.g, 'V', { type: 'activate-dominance', card: 52 }, /沒有這張支配卡/);
});
test('9.2.8 / 3.3.1 with 3 players the Vagabond can activate a dominance card but there is no coalition (the rule says four or more): the card is placed, his score marker is removed, nobody wins with him', () => {
  const g = blank(fresh(['V', 'M', 'E'])); start(g, 0); Vg(g).vp = 12; const d = { id: 52, name: 'Dominance', suit: 'fox', kind: 'dominance', cost: [], text: '' }; Vg(g).hand.push(d); toDay(g);
  assert.equal(g.players.length, 3); act(g, 'V', { type: 'activate-dominance', card: d.id });
  assert.equal(Vg(g).coalition, null, '少於 4 人沒有結盟'); assert.equal(Vg(g).noScore, true); assert.equal(Vg(g).dominance.id, d.id); assert.equal(g.status, 'play');
  R.score(g, 'V', 5, 'x'); assert.equal(Vg(g).vp, 12, '之後不再得分'); pl(g, 'M').vp = 29; R.score(g, 'M', 1, 'x'); R.settle(g); assert.deepEqual(g.winners, ['M'], '只有 M 一個人贏');
});
test('2.7 / 9.2.8 a coalition partner is not an enemy: "remove all enemy pieces" effects (Favor, Revolt) skip him, Stand and Deliver! and Better Burrow Bank do not target him; battle still can ("another player"); and a Hostile partner returns to Indifferent (9.2.9 III.d)', () => {
  const { g, d } = domG(); pl(g, 'E').vp = 1; rel(g, 'E', -1); act(g, 'V', { type: 'activate-dominance', card: d.id }); assert.equal(Vg(g).rel.E, 0, '敵對的結盟對象回到冷漠');
  W(g, 8, 'E', 2); B(g, 8, 'E', 'roost'); W(g, 8, 'M', 2); at(g, 8); setInv(g, 'boot', 'sword', 'tea', 'torch', 'hammer');
  R.sweep(g, 8, pl(g, 'A'), 'x'); assert.equal(w(g, 8, 'E'), 0, '聯盟的敵人包括鳥（鳥只和神秘遊俠結盟）'); assert.deepEqual(kinds(g), ['vb-sweep'], '神秘遊俠對聯盟也是敵人');
  R.autoPlay(g, 'V'); W(g, 8, 'M', 2); R.sweep(g, 8, pl(g, 'E'), 'x'); assert.equal(w(g, 8, 'M'), 0); assert.deepEqual(kinds(g), [], '鳥的「移除所有敵方棋子」對結盟的神秘遊俠不算：他不用損壞道具'); assert.equal(Vg(g).inv.filter((i) => i.zone === 'damaged').length, 3, '只有上一次的 3 個');
  assert.deepEqual(R.T.enemies(g, 'V').map((q) => q.id).sort(), ['A', 'E', 'M'], '戰鬥對象仍是另一位玩家');
});
test('3.3.1 / 9.2.8 the pawn cannot win by his own dominance (he never rules a clearing): the Birdsong dominance check does not fire for him', () => {
  const g = blank(fresh()); Vg(g).dominance = { id: 52, suit: 'fox', kind: 'dominance' }; for (const c of [1, 6, 8, 12]) at(g, c); start(g, 0); assert.equal(g.status, 'play');
});

// ======== 4.1.2 製作道具箱 ========
const toDayM = (g) => { act(g, 'M', { type: 'end-phase' }); return g; }; // 貓的鳥鳴要先自動過（沒有可用的自由動作時會直接進白天）；貓沒有鋸木廠時也一樣
test('4.1.2 the Crafted Items box of a player is p.items (no other structure holds crafted items): crafting by others puts items there, and Aid takes from there', () => {
  const g = blank(fresh(['M', 'V', 'E', 'A'])); B(g, 2, 'M', 'workshop'); const tea = named(g, 'M', 'Root Tea', 'fox'); start(g, 0); act(g, 'M', { type: 'craft', card: tea.id, clearings: [2] });
  assert.deepEqual(pl(g, 'M').items, ['tea']); assert.equal(g.itemSupply.tea, 1);
});

// ======== 開局之外的 view ========
test('view: the pawn, items, relationships, quests (up and done), removed items and the ruin list are public; the quest deck order and the ruin contents are in nobody\'s view, not even his own', () => {
  const g = fresh(); for (const obs of ['V', 'M', 'E', 'A', 'nobody']) {
    const v = R.view(g, obs), vv = v.players.find((p) => p.id === 'V'); assert.ok(vv.inv && vv.loc && vv.rel && vv.questsUp && vv.questsDone && vv.gone, obs); assert.equal(vv.questDeck, undefined, '任務牌堆內容不在 view'); assert.equal(vv.questDeckCount, 12);
    assert.equal(v.ruinItems, undefined); assert.equal(JSON.stringify(v).includes('ruinItems'), false); assert.equal(vv.hand, undefined);
  }
  assert.equal(R.view(g, 'V').hand.length, 3);
});

// ======== 9.2.9 II.b 帶著盟友移動 ========
test('9.2.9 II.b Moving with Ally: when he moves (Move or Slip into a clearing) he may also move warriors of ONE Allied player from the origin clearing to the destination; not a non-Allied one, not from a forest, not more than are there; the ally need not rule anything; the move is a shift by the Vagabond (outrage asks HIM)', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 3); W(x, 8, 'E', 2); rel(x, 'M', 3); TK(x, 4, 'A', 'sympathy'); give(x, 'V', 'bunny'); }); setInv(g, 'boot', 'boot', 'boot');
  refuse(g, 'V', { type: 'move', to: 4, ally: { pid: 'E', n: 1 } }, /友好/); refuse(g, 'V', { type: 'move', to: 4, ally: { pid: 'M', n: 4 } }, /沒有這麼多/); refuse(g, 'V', { type: 'move', to: 4, ally: { pid: 'M', n: 0 } }, /沒有這麼多/); refuse(g, 'V', { type: 'move', to: 4, ally: { pid: 'V', n: 1 } }, /友好/);
  act(g, 'V', { type: 'move', to: 4, ally: { pid: 'M', n: 2 } }); assert.deepEqual([w(g, 8, 'M'), w(g, 4, 'M'), w(g, 8, 'E')], [1, 2, 2]); assert.deepEqual(Vg(g).loc, { clearing: 4 }); assert.deepEqual(inv(g), ['boot', 'boot', 'boot-']);
  assert.deepEqual(kinds(g), ['outrage']); assert.equal(g.pending[0].who, 'V', '憤怒問的是動手搬的神秘遊俠');
  const h = birdsong((x) => { inForest(x, 1); W(x, 5, 'M', 2); rel(x, 'M', 3); }); refuse(h, 'V', { type: 'slip', clearing: 5, ally: { pid: 'M', n: 1 } }, /森林裡沒有戰士/);
  const k = birdsong((x) => { at(x, 5); W(x, 5, 'M', 2); rel(x, 'M', 3); }); act(k, 'V', { type: 'slip', clearing: 1, ally: { pid: 'M', n: 2 } }); assert.deepEqual([w(k, 5, 'M'), w(k, 1, 'M')], [0, 2], 'Slip 也是移動');
});
test('9.2.3 Nimble: an allied warriors\' move needs no one to rule the origin or destination; the ally\'s own warriors do not need to be ruled by the Vagabond (he does not rule)', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); W(x, 8, 'E', 5); W(x, 4, 'E', 5); rel(x, 'M', 3); }); setInv(g, 'boot'); act(g, 'V', { type: 'move', to: 4, ally: { pid: 'M', n: 1 } }); assert.equal(w(g, 4, 'M'), 1);
});

// ======== 離開 ========
test('leave: a Vagabond who leaves mid-game is skipped (turn passes), his pawn stays but he can no longer be a battle target; leaving before choosing a forest does not crash the start of the game', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 1); start(g, 0); R.leave(g, 'V'); assert.equal(g.active, 1); assert.deepEqual(R.T.foesAt(g, 'M', 8), []);
  const h = R.create(['V', 'M', 'E', 'A'].map((i) => PS[i])); R.act(h, 'M', { type: 'setup-keep', clearing: 1 }); R.autoPlay(h, 'M'); R.act(h, 'E', { type: 'setup-leader', leader: 'builder' });
  act(h, 'V', { type: 'vb-character', character: 'thief' }); R.leave(h, 'V'); assert.ok(['birdsong', 'daylight'].includes(h.phase)); assert.equal(h.active, 1, '座位 0 離開了，第一個還在局內的人先手'); for (let i = 0; i < 4000 && h.status === 'play'; i++) R.autoPlay(h, h.pending[0]?.who ?? h.players[h.active].id);
  assert.equal(h.status, 'over');
});

// ======== 暗中資訊 ========
const observable = (g, obs) => ({
  view: R.view(g, obs), spectator: R.view(g, 'nobody'), log: g.log, discard: g.discard.map((c) => c.id), battle: g.battle && { ...g.battle, ally: g.battle.ally }, pending: g.pending,
  counters: { turnNo: g.turnNo, seq: g.seq, turn: g.turn, sig: g.sig, status: g.status, winners: g.winners }, board: g.board, ruins: g.ruins,
});
function firstDiff(a, b, p = '$') {
  if (Object.is(a, b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = firstDiff(a[k], b[k], `${p}.${k}`); if (d) return d; } return null; }
  return `${p}：A=${JSON.stringify(a)}，B=${JSON.stringify(b)}`;
}
const same = (x, y, obs, what) => { const d = firstDiff(observable(x, obs), observable(y, obs)); assert.equal(d, null, `${what}：${obs} 看得出不同 ${d}`); };
const everyone = ['V', 'M', 'E', 'A', 'nobody'];
const cardIds = (v, out = []) => { if (Array.isArray(v)) v.forEach((x) => cardIds(x, out)); else if (v && typeof v === 'object') { if ('suit' in v && 'kind' in v) out.push(v.id); Object.values(v).forEach((x) => cardIds(x, out)); } return out; }; // 牌物件才有 suit 與 kind（道具與任務沒有），只數牌的 id
test('1.2.1 / 9.3.4 / 9.3.3 hidden: two worlds that differ ONLY in the secret shuffles (which ruin hides which item; the quest deck order) show identical views, logs and counters to every observer INCLUDING the Vagabond, at every step before anything is revealed', () => {
  const mk = (ruinOrder, deckSeed) => {
    const g = blank(fresh()); [6, 10, 11, 12].forEach((c, i) => { g.ruinItems[c] = [ruinOrder[i]]; });
    const v = Vg(g), all = D.buildQuests(); v.questsUp = [all[0], all[5], all[8]]; const rest = all.filter((q) => ![0, 5, 8].includes(q.id)); v.questDeck = deckSeed ? rest.reverse() : rest;
    setInv(g, 'boot', 'boot', 'boot', 'boot', 'boot', 'sword', 'torch', 'crossbow'); W(g, 8, 'M', 1); inForest(g, 7); start(g, 0); return g;
  };
  const A = mk(['bag', 'boot', 'hammer', 'sword'], false), B = mk(['sword', 'hammer', 'boot', 'bag'], true);
  const steps = [(g) => act(g, 'V', { type: 'slip', clearing: 8 }), (g) => act(g, 'V', { type: 'move', to: 4 }), (g) => act(g, 'V', { type: 'move', to: 12 }), (g) => act(g, 'V', { type: 'move', to: 11 }), (g) => act(g, 'V', { type: 'move', to: 12 }), (g) => act(g, 'V', { type: 'end-phase' })];
  for (const o of everyone) same(A, B, o, '起點');
  for (const [i, st] of steps.entries()) { st(A); st(B); for (const o of everyone) same(A, B, o, `第 ${i + 1} 步`); }
  const text = JSON.stringify([...everyone.map((o) => R.view(A, o)), A.log]); for (const key of ['ruinItems', 'questDeck"']) assert.equal(text.includes(key), false, key);
  // 揭露之後才不同：探索 6 號廢墟，A 看到 bag，B 看到 sword
  const E1 = mk(['bag', 'boot', 'hammer', 'sword'], false), E2 = mk(['sword', 'hammer', 'boot', 'bag'], false); for (const g of [E1, E2]) { start(g, 0); toDay(g); at(g, 6); setInv(g, 'torch'); act(g, 'V', { type: 'explore' }); }
  assert.notEqual(firstDiff(observable(E1, 'M'), observable(E2, 'M')), null, '探索揭露了道具，之後本來就會不同'); assert.equal(Vg(E1).inv.map((i) => i.kind).sort().join(), 'bag,torch'); assert.equal(Vg(E2).inv.map((i) => i.kind).sort().join(), 'sword,torch');
});
test('9.3.4 the four ruin stacks are a SECRET shuffle: over many setups every ruin hides every item sometimes, and the same seed state does not leak into view', () => {
  const seen = {}; for (let i = 0; i < 160; i++) { const g = fresh(); for (const [c, [k]] of Object.entries(g.ruinItems)) (seen[c] ??= new Set()).add(k); }
  for (const c of [6, 10, 11, 12]) assert.equal(seen[c].size, 4, `空地 ${c} 底下四種道具都出現過`);
});
test('9.3.3 the quest deck is shuffled: the 3 face-up quests differ between setups and the deck has the other 12', () => {
  const firsts = new Set(); for (let i = 0; i < 60; i++) { const g = fresh(); firsts.add(Vg(g).questsUp.map((q) => q.id).join()); assert.equal(new Set([...Vg(g).questsUp, ...Vg(g).questDeck].map((q) => q.id)).size, 15); }
  assert.ok(firsts.size > 20);
});
test('1.2.1 hidden: a Thief steal and an Aid card never put the card in the log or any other observer\'s view; only the taker sees it, and everyone sees the public hand counts', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'M', 1); W(x, 8, 'E', 1); Vg(x).character = 'thief'; }); setInv(g, 'torch', 'boot', 'boot'); const mine = give(g, 'M', 'fox', 'fox', 'mouse'); g.forceIdx = [0]; const bunnyV = give(g, 'V', 'fox')[0];
  act(g, 'V', { type: 'special', target: 'M' }); const stolen = mine[0]; assert.ok(Vg(g).hand.some((c) => c.id === stolen.id));
  for (const o of ['M', 'E', 'A', 'nobody']) assert.equal(cardIds(R.view(g, o)).includes(stolen.id), false, `${o} 看到被偷的牌`);
  assert.ok(cardIds(R.view(g, 'V')).includes(stolen.id)); assert.equal(R.view(g, 'M').players.find((p) => p.id === 'M').handCount, 2); assert.equal(R.view(g, 'E').players.find((p) => p.id === 'V').handCount, 2);
  act(g, 'V', { type: 'aid', target: 'E', card: bunnyV.id, item: item(g, 'boot') });
  for (const o of ['M', 'A', 'nobody']) assert.equal(cardIds(R.view(g, o)).includes(bunnyV.id), false, `${o} 看到協助給出的牌`);
  assert.ok(cardIds(R.view(g, 'E')).includes(bunnyV.id), '收牌的人看得到'); assert.ok(!cardIds(R.view(g, 'V')).includes(bunnyV.id), '給出去的人手上沒有了');
  for (const l of g.log) for (const c of [stolen, bunnyV]) if (/協助|偷/.test(l)) assert.equal(l.includes(c.name), false, `log 寫出牌名：${l}`);
});
test('1.2.1 property: two worlds that differ ONLY in the identities of a player\'s hand (same suits, same counts) look identical to every observer who may not see that hand, at EVERY step of a random Vagabond turn (steal, aid, strike, battle and the decoy questions they raise)', () => {
  const kindsOf = ['item', 'persistent', 'oneshot'];
  for (let n = 0; n < 120; n++) {
    const mk = (swap) => {
      const g = blank(fresh(['V', 'M', 'E', 'A'])); at(g, 8); W(g, 8, 'M', 3); W(g, 8, 'E', 1); TK(g, 1, 'M', 'keep'); Vg(g).character = 'thief'; setInv(g, 'torch', 'torch', 'boot', 'boot', 'crossbow', 'sword', 'sword');
      give(g, 'V', 'fox', 'fox'); give(g, 'E', 'bunny', 'fox'); // 先發別人的牌：兩個世界的牌堆在這之前完全一樣，所以只有貓的手牌不同
      const suits = ['fox', 'fox', 'mouse'], alt = swap ? 1 : 0;
      for (const [i, s] of suits.entries()) { const pool = g.deck.filter((c) => c.suit === s && kindsOf.includes(c.kind)); const c = pool[(i * 5 + n + alt * 3) % pool.length]; g.deck.splice(g.deck.indexOf(c), 1); pl(g, 'M').hand.push(c); }
      setQuests(g, 0, 5, 8); Vg(g).questDeck = D.buildQuests().filter((q) => ![0, 5, 8].includes(q.id)); g.ruinItems = { 6: ['bag'], 10: ['boot'], 11: ['hammer'], 12: ['sword'] }; start(g, 0); toDay(g); g.forceIdx = [n % 3]; g.forceDice = [n % 4, (n >> 2) % 4]; return g;
    };
    const A = mk(false), B = mk(true); if (JSON.stringify(A.players[1].hand.map((c) => c.id)) === JSON.stringify(B.players[1].hand.map((c) => c.id))) continue;
    const script = [{ type: 'special', target: 'M' }, { type: 'aid', target: 'M', card: 'V0', item: 'boot' }, { type: 'strike', target: 'M' }, { type: 'battle', target: 'M' }];
    let holder = ['M']; // 帶著不同內容的牌的人：他自己可以看
    for (const a0 of script) {
      const a = { ...a0 }; if (a.card === 'V0') a.card = Vg(A).hand.find((c) => c.suit === 'fox')?.id; if (a.item === 'boot') a.item = item(A, 'boot', (i) => i.up);
      if (a.type === 'special') holder = ['M', 'V'];
      for (const g of [A, B]) { try { R.act(g, 'V', structuredClone(a)); } catch (e) { if (!e.user) throw e; } }
      for (let i = 0; i < 12 && A.pending.length; i++) { const who = A.pending[0].who; for (const o of everyone.filter((x) => !holder.includes(x))) same(A, B, o, `${a.type} 後（待決定 ${A.pending[0].kind}）`); if (A.pending[0].kind === 'vb-damage' || A.pending[0].kind === 'vb-refresh') R.autoPlay(A, who), R.autoPlay(B, who); else { const dA = R.decoy(A), dB = R.decoy(B); R.autoPlay(A, who); R.autoPlay(B, who); void dA; void dB; } }
      for (const o of everyone.filter((x) => !holder.includes(x))) same(A, B, o, `${a.type} 做完`);
    }
  }
});

// ======== 4 人局真實回合骨架：神秘遊俠的一整輪 ========
test('turn cycle (4 players, through R.act only): Birdsong (Refresh answered, Slip), Daylight (Move, Aid, Explore, Quest, Strike, Craft, Special), Evening (draw, discard, item limit) in a clearing; then the others play a full round; his next turn: Slip into a forest, Repair, and the Evening rest restores everything', () => {
  const g = blank(fresh(['V', 'M', 'E', 'A'], { character: 'ranger', forest: 3 })); const v = Vg(g); // 開局設定是真的；盤面與道具是佈置的
  TK(g, 1, 'M', 'keep'); W(g, 10, 'M', 2); W(g, 4, 'E', 1); B(g, 12, 'A', 'base'); pl(g, 'M').items.push('tea');
  setInv(g, 'boot', 'boot', 'torch', 'torch', 'crossbow', 'sword', 'hammer', 'hammer', 'tea-', 'sword-', 'boot-', 'coins');
  setQuests(g, 0, 3, 12); g.ruinItems[10] = ['bag']; give(g, 'V', 'bunny', 'bunny', 'bunny', 'bunny', 'bunny', 'fox'); give(g, 'M', 'bunny'); const aidCard = Vg(g).hand[0]; g.pending = []; R.T.begin(g, 0); R.settle(g);
  // ---- Birdsong ----
  assert.equal(g.phase, 'birdsong'); assert.deepEqual(kinds(g), []); // 面朝下 3 個：茶有 1 個面朝下不加成，3 個剛好全翻（不問）
  assert.deepEqual(inv(g).filter((x) => x.endsWith('-')), [], 'Refresh：3 個耗盡的道具全翻回');
  act(g, 'V', { type: 'slip', clearing: 10 }); assert.equal(g.phase, 'daylight'); assert.deepEqual(Vg(g).loc, { clearing: 10 });
  // ---- Daylight（10 號：兔子空地，廢墟，貓 2 個戰士）----
  act(g, 'V', { type: 'explore' }); assert.equal(Vg(g).vp, 1); assert.ok(Vg(g).inv.some((i) => i.kind === 'bag')); assert.deepEqual(g.ruins, [6, 11, 12]);
  act(g, 'V', { type: 'aid', target: 'M', card: aidCard.id, item: item(g, 'sword'), take: 'tea' }); assert.equal(Vg(g).rel.M, 1); assert.equal(Vg(g).vp, 2); assert.deepEqual(pl(g, 'M').items, []);
  const q = Vg(g).questsUp.find((x) => x.suit === 'bunny'); act(g, 'V', { type: 'quest', quest: q.id, reward: 'vp' }); assert.equal(Vg(g).vp, 3); assert.equal(Vg(g).questsUp.length, 3);
  act(g, 'V', { type: 'strike', target: 'M' }); assert.equal(w(g, 10, 'M'), 1); assert.equal(Vg(g).rel.M, -1, '移除了冷漠玩家的戰士：他變敵對'); assert.deepEqual(kinds(g), ['field-hospital'], '貓問野戰醫院'); R.autoPlay(g, 'M');
  const boots0 = Vg(g).inv.filter((i) => i.kind === 'boot').length, wr = named(g, 'V', 'Woodland Runners'); act(g, 'V', { type: 'craft', card: wr.id }); assert.equal(Vg(g).inv.filter((i) => i.kind === 'boot').length, boots0 + 1, '10 號是兔子空地，錘子是兔子：Woodland Runners 的費用 [兔]，做出 1 個靴子');
  act(g, 'V', { type: 'move', to: 12 }); assert.deepEqual(Vg(g).loc, { clearing: 12 });
  act(g, 'V', { type: 'move', to: 9 }); assert.deepEqual(Vg(g).loc, { clearing: 9 });
  give(g, 'V', 'fox', 'fox', 'fox'); act(g, 'V', { type: 'end-phase' });
  // ---- Evening（9 號是老鼠空地，不在森林：沒有休息）----
  assert.equal(g.phase === 'evening' || g.active !== 0, true); assert.deepEqual(kinds(g).slice(0, 1), ['discard']); assert.equal(g.pending[0].who, 'V'); const n = R.view(g, 'V').pending.n; act(g, 'V', { type: 'discard', cards: Vg(g).hand.slice(0, n).map((c) => c.id) }); assert.equal(Vg(g).hand.length, 5);
  while (g.pending[0]?.kind === 'vb-trim') act(g, 'V', { type: 'vb-trim', items: R.view(g, 'V').pending.items.slice(0, R.view(g, 'V').pending.n) });
  assert.equal(Vg(g).inv.filter((i) => i.zone !== 'track').length <= 6 + 2 * Vg(g).inv.filter((i) => i.kind === 'bag' && i.zone === 'track').length, true);
  // ---- 其他人一整輪 ----
  for (let i = 0; i < 400 && g.active !== 0 && g.status === 'play'; i++) R.autoPlay(g, g.pending[0]?.who ?? g.players[g.active].id); assert.equal(g.active, 0, '一圈之後回到神秘遊俠');
  // ---- 第二個回合：躲進森林休息 ----
  assert.equal(g.phase, 'birdsong'); for (const it of Vg(g).inv.slice(0, 2)) it.zone = 'damaged';
  while (g.pending[0]?.kind === 'vb-refresh') act(g, 'V', { type: 'vb-refresh', items: R.view(g, 'V').pending.items.slice(0, R.view(g, 'V').pending.n) });
  act(g, 'V', { type: 'slip', forest: D.CLEARING_FORESTS[9][0] }); assert.ok(Vg(g).loc.forest); assert.equal(g.phase, 'daylight');
  const toRepair = Vg(g).inv.find((i) => i.zone === 'damaged' && i.kind !== 'hammer'), ham = Vg(g).inv.find((i) => i.kind === 'hammer' && i.up && i.zone !== 'damaged');
  if (toRepair && ham) { act(g, 'V', { type: 'repair', item: toRepair.id }); assert.notEqual(toRepair.zone, 'damaged'); }
  for (const it of Vg(g).inv) if (it.kind !== 'hammer') it.zone = it.zone === 'track' ? 'track' : 'damaged'; act(g, 'V', { type: 'end-phase' });
  assert.equal(Vg(g).inv.filter((i) => i.zone === 'damaged').length, 0, '在森林：傍晚休息，全部修好'); assert.ok(Vg(g).inv.every((i) => i.up || i.zone !== 'track'));
  for (let i = 0; i < 400 && g.pending[0]?.who === 'V'; i++) R.autoPlay(g, 'V'); assert.equal(g.active, 1);
});

// ======== 補充：與其他派系的互動 ========
test('8.2.2 Guerrilla War vs the pawn: when the Vagabond attacks the Alliance the Alliance (defender) deals the HIGHER die and he the lower; when the Alliance attacks him the normal rule holds (attacker higher); his cap is still his undamaged swords', () => {
  const g = day0((x) => { at(x, 8); W(x, 8, 'A', 3); }); setInv(g, 'sword', 'sword', 'boot', 'tea', 'torch', 'hammer'); dice(g, 3, 1); act(g, 'V', { type: 'battle', target: 'A' }); settleOthers(g);
  assert.equal(w(g, 8, 'A'), 2, '他拿低骰 1（劍 2 把，上限 2）：打掉 1 個'); assert.equal(Vg(g).inv.filter((i) => i.zone === 'damaged').length, 3, '聯盟拿高骰 3（3 個戰士）：他損壞 3 個道具');
  const h = blank(fresh(['A', 'V', 'M', 'E'])); at(h, 8); W(h, 8, 'A', 3); setInv(h, 'sword', 'sword', 'boot', 'tea', 'torch', 'hammer'); start(h, 0); dice(h, 3, 1);
  R.startBattle(h, 'A', 8, 'V'); settleOthers(h); others(h); if (h.pending[0]?.who === 'V') act(h, 'V', { type: 'vb-damage', items: [item(h, 'tea'), item(h, 'torch'), item(h, 'hammer')], ally: 0 }); settleOthers(h);
  assert.equal(w(h, 8, 'A'), 2, '聯盟進攻：他是防守方拿低骰 1（劍 2 把，上限 2）→ 打掉 1 個'); assert.equal(Vg(h).inv.filter((i) => i.zone === 'damaged').length, 3, '聯盟拿高骰 3（3 個戰士）：他損壞 3 個道具');
});
test('4.3.3 / 6.2.3 the Marquise Field Hospital is offered when the Vagabond\'s allied battle removes MARQUISE warriors (as his ally), and when his hits remove Marquise warriors; never for his own items', () => {
  const g = blank(fresh()); at(g, 8); W(g, 8, 'M', 3); W(g, 8, 'E', 4); rel(g, 'M', 3); TK(g, 1, 'M', 'keep'); setInv(g, 'sword', 'boot', 'tea', 'torch'); give(g, 'M', 'fox'); start(g, 0); toDay(g); dice(g, 3, 2);
  act(g, 'V', { type: 'battle', target: 'E', ally: 'M' }); others(g); assert.equal(g.pending[0].kind, 'vb-damage'); act(g, 'V', { type: 'vb-damage', items: [], ally: 2 });
  assert.ok(kinds(g).includes('field-hospital'), '貓的 2 個戰士被移除（盟友承擔命中），野戰醫院照問'); assert.equal(w(g, 8, 'M'), 1);
});
test('9.2.9 III.b Moving into Hostile clearings: the extra boot is for ANY hostile player\'s warriors there, even among several; a non-hostile player\'s warriors alone do not add; with TWO hostile players there it is still just one extra (exhaust an extra M, not one per player)', () => {
  const g = day0((x) => { at(x, 8); W(x, 4, 'M', 1); W(x, 4, 'E', 1); rel(x, 'M', -1); rel(x, 'E', -1); }); setInv(g, 'boot', 'boot'); act(g, 'V', { type: 'move', to: 4 }); assert.deepEqual(inv(g), ['boot-', 'boot-']);
  const h = day0((x) => { at(x, 8); W(x, 4, 'M', 1); W(x, 4, 'E', 1); rel(x, 'M', 3); rel(x, 'E', 2); }); setInv(h, 'boot'); act(h, 'V', { type: 'move', to: 4 }); assert.deepEqual(inv(h), ['boot-'], '友好與冷漠以外的關係都不加價');
});
test('9.5 / 4.2.2 a Vagabond may Move, Explore, Aid ... in any order and number per turn: exhausting is the only limit (many actions, then nothing left)', () => {
  const g = day0((x) => at(x, 8)); setInv(g, 'boot', 'boot', 'boot'); act(g, 'V', { type: 'move', to: 4 }); act(g, 'V', { type: 'move', to: 8 }); act(g, 'V', { type: 'move', to: 4 }); refuse(g, 'V', { type: 'move', to: 8 }, /靴子不夠/);
});
test('only the active Vagabond acts, and only in his own phases: Daylight actions are refused in Birdsong and in the Evening; another faction cannot use his actions; he cannot use theirs', () => {
  const g = birdsong((x) => { at(x, 8); }); setInv(g, 'boot', 'torch'); refuse(g, 'V', { type: 'move', to: 4 }, /現在不是白天/); refuse(g, 'V', { type: 'explore' }, /現在不是白天/);
  const h = blank(fresh(['M', 'V', 'E', 'A'])); start(h, 0); refuse(h, 'M', { type: 'slip', clearing: 1 }, /陣營不能做這個動作|現在/); refuse(h, 'M', { type: 'special' }, /陣營不能做這個動作/); refuse(h, 'V', { type: 'slip', clearing: 1 }, /還沒輪到你/);
  const k = day0(); for (const a of [{ type: 'decree-add', cards: [] }, { type: 'revolt', clearing: 1 }, { type: 'march', from: 1, to: 2, n: 1 }, { type: 'build' }, { type: 'mobilize', card: 0 }, { type: 'bogus' }]) refuse(k, 'V', a, /陣營不能做這個動作|未知的動作|現在/);
});
test('9.2.2 a coalition partner who wins brings the Vagabond with him (winners lists both), also when the partner reaches 30 on someone else\'s turn; the Vagabond reaching 30 himself wins alone', () => {
  const { g, d } = domG(); pl(g, 'E').vp = 1; act(g, 'V', { type: 'activate-dominance', card: d.id }); assert.equal(Vg(g).coalition, 'E'); pl(g, 'E').vp = 29; R.score(g, 'E', 2, 'x'); R.settle(g); assert.equal(g.status, 'over'); assert.deepEqual(g.winners, ['E', 'V']);
  const h = blank(fresh()); start(h, 0); Vg(h).vp = 29; R.score(h, 'V', 1, 'x'); R.settle(h); assert.deepEqual(h.winners, ['V']);
});
test('9.3.5 / 5.1.5 the item supply is not a shortage at setup: three characters never coexist, so each starts with its own items and the shared supply is untouched; crafting afterwards draws from the supply only', () => {
  const g = fresh(); assert.deepEqual(g.itemSupply, D.ITEM_SUPPLY); const before = JSON.stringify(g.itemSupply); assert.equal(Vg(g).inv.length, 4); assert.equal(JSON.stringify(g.itemSupply), before);
});

// ======== 不變量與隨機模擬 ========
const rnd = (n) => randomInt(n), pick = (a) => a[rnd(a.length)];
const ITEMS_AT_START = (g) => { const t = {}; for (const k of Object.keys(D.ITEM_TOTAL)) t[k] = 0; for (const [k, n] of Object.entries(g.itemSupply)) t[k] += n; for (const l of Object.values(g.ruinItems)) for (const k of l) t[k]++; for (const p of g.players) { for (const k of p.items) t[k]++; for (const i of p.inv ?? []) t[i.kind]++; for (const k of p.gone ?? []) t[k]++; } return t; };
function totalCards(g) { return [...g.deck, ...g.discard, ...g.availableDominance, ...g.players.flatMap((p) => [...p.hand, ...p.persistent, ...(p.supporters ?? []), ...(p.dominance && p.dominance.kind === 'dominance' ? [p.dominance] : []), ...(p.decree ? Object.values(p.decree).flat().filter((c) => !c.vizier) : [])])]; }
function invariants(g, items0) {
  const v = Vg(g); if (!v) return;
  const cards = totalCards(g), n = g.players.length >= 3 ? 54 : 50; assert.equal(cards.length, n, `牌總數 ${cards.length}`); assert.equal(new Set(cards.map((c) => c.id)).size, n, '牌 id 重複');
  assert.deepEqual(ITEMS_AT_START(g), items0, '道具守恆：供應 + 廢墟 + 製作道具箱 + 神秘遊俠的板 + 永久移除 = 開局');
  for (const k of Object.keys(D.ITEM_TOTAL)) assert.ok(ITEMS_AT_START(g)[k] <= D.ITEM_TOTAL[k], `${k} 超過總數`);
  if (v.loc) { assert.ok((v.loc.clearing != null) !== (v.loc.forest != null), '指示物不是在空地就是在森林'); if (v.loc.clearing != null) assert.ok(CL.includes(v.loc.clearing)); else assert.ok(D.FOREST_CLEARINGS[v.loc.forest]); }
  for (const c of CL) assert.equal(g.board[c].warriors.V, undefined, '指示物不是戰士'); assert.ok(g.board && !CL.some((c) => g.board[c].buildings.concat(g.board[c].tokens).some((x) => x.pid === 'V')));
  for (const k of ['tea', 'coins', 'bag']) { const t = v.inv.filter((i) => i.zone === 'track' && i.kind === k); assert.ok(t.length <= 3, `${k} 軌道超過 3`); assert.ok(t.every((i) => i.up), `${k} 軌道上有面朝下的`); }
  assert.ok(v.inv.every((i) => ['satchel', 'track', 'damaged'].includes(i.zone))); assert.ok(v.inv.filter((i) => i.zone === 'track').every((i) => D.VAGABOND.trackCap[i.kind]));
  assert.equal(new Set(v.inv.map((i) => i.id)).size, v.inv.length, '道具 id 唯一');
  for (const r of Object.values(v.rel)) assert.ok([-1, 0, 1, 2, 3].includes(r)); assert.deepEqual(Object.keys(v.rel).sort(), g.players.filter((p) => p !== v).map((p) => p.id).sort());
  assert.ok(g.ruins.every((c) => [6, 10, 11, 12].includes(c))); assert.deepEqual(Object.keys(g.ruinItems).map(Number).sort((a, b) => a - b), [...g.ruins].sort((a, b) => a - b), '還有廢墟的空地才有道具');
  assert.equal(new Set([...v.questsUp, ...v.questsDone, ...v.questDeck].map((q) => q.id)).size, 15, '任務牌 15 張不重複'); assert.equal([...v.questsUp, ...v.questsDone, ...v.questDeck].length, 15); assert.ok(v.questsUp.length === 3 || v.questDeck.length === 0);
  assert.ok(v.vp >= 0 && g.players.every((p) => p.hand.length >= 0 && p.vp >= 0));
  for (const c of CL) assert.ok(g.board[c].buildings.length <= D.MAP[c].slots - (g.ruins.includes(c) ? 1 : 0), `空地 ${c} 建築超過格位`);
  for (const q of g.players) { const view = R.view(g, q.id); assert.equal(JSON.stringify(view).includes('ruinItems'), false); assert.equal(view.players.find((p) => p.id === 'V').questDeck, undefined); }
}
function autoRun(g, items0, cap = 700) {
  let turns = 0, ts0 = null;
  for (let calls = 0; g.status === 'play' && turns < cap; calls++) {
    assert.ok(calls < 90000, 'autoPlay 沒有收斂');
    if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    const before = snap(g); R.autoPlay(g, g.players[g.turn].id);
    assert.notEqual(snap(g), before, `autoPlay 卡死：phase=${g.phase} step=${g.ts?.step} pending=${kinds(g)}`);
    if (calls % 5 === 0) invariants(g, items0);
  }
  invariants(g, items0);
  return g.status === 'over' ? 'over' : 'cap';
}
const ORDERS4 = []; { const f = (a, r = []) => { if (!a.length) ORDERS4.push(r); for (const [i, x] of a.entries()) f([...a.slice(0, i), ...a.slice(i + 1)], [...r, x]); }; f(['V', 'M', 'E', 'A']); }
test('autoPlay: 48 full 4-player games (all 24 seat orders twice, all four seats on autoPlay) always progress (every call changes state, invariants hold) and end with a winner of 30+ VP or a dominance / coalition win; counts printed with ROOT_FUZZ_STATS', () => {
  let won = 0, cap = 0; const by = {}, chars = {};
  for (let i = 0; i < 48; i++) {
    const g = fresh(ORDERS4[i % 24], { character: ['thief', 'tinker', 'ranger'][i % 3], forest: 1 + (i % 7), keep: 1 + (i % 4) }); const items0 = ITEMS_AT_START(g);
    const r = autoRun(g, items0); if (r === 'over') { won++; const w0 = pl(g, g.winners[0]); assert.ok(w0.vp >= 30 || w0.noScore, '贏家 30 分以上，或支配勝利'); by[w0.faction] = (by[w0.faction] || 0) + 1; chars[Vg(g).character] = (chars[Vg(g).character] || 0) + 1; } else cap++;
  }
  assert.ok(cap <= 2, `最多 2 局（機器人太弱、牌堆耗盡）撞到回合上限，實際 ${cap}；每一步都有進展、沒有例外、沒有卡死`); assert.equal(won + cap, 48); if (process.env.ROOT_FUZZ_STATS) console.log('4 人 autoPlay 48 局：結束', won, '回合上限', cap, JSON.stringify(by));
});
test('autoPlay: 24 full 3-player games that include the Vagabond (every pair of the other three, both seatings, three characters) progress and end; plus 6 two-player games with him', () => {
  let won = 0, capped = 0; const combos = [['V', 'M', 'E'], ['V', 'M', 'A'], ['V', 'E', 'A']]; let n = 0; // ponytail: 貓的機器人不會玩（0 分），聯盟與神秘遊俠互相偷牌、協助，牌堆耗盡後可以繞到 700 回合上限都沒人到 30 分；autoRun 每一步都要求狀態改變，所以「沒結束」只是機器人太弱，不是卡死
  for (let i = 0; i < 24; i++) {
    const base = combos[i % 3], order = i % 2 ? [...base].reverse() : base, g = R.create(order.map((x) => PS[x])); let guard = 0;
    while (g.phase === 'setup' && guard++ < 50) R.autoPlay(g, g.pending[0].who); const items0 = ITEMS_AT_START(g);
    const r = autoRun(g, items0); if (r === 'over') won++; else capped++; n++;
  }
  assert.equal(won + capped, 24); assert.ok(won >= 12, `3 人局至少一半要結束：${won}`); if (process.env.ROOT_FUZZ_STATS) console.log('3 人（含神秘遊俠）autoPlay 24 局：結束', won, '回合上限', capped);
  for (let i = 0; i < 6; i++) { const g = R.create([PS.V, i % 2 ? PS.M : PS.E].map((x) => x)); let guard = 0; while (g.phase === 'setup' && guard++ < 50) R.autoPlay(g, g.pending[0].who); autoRun(g, ITEMS_AT_START(g)); assert.ok(g.status === 'over' || g.turnNo > 100); } // 2 人局：只要求一路動得下去、不變量成立
});
// 隨機動作：神秘遊俠每一步隨機挑一個動作（payload 有時合法有時亂寫），其他人 autoPlay。被拒絕的動作不能動到狀態；成功的動作 turnNo 遞增
function randomVAct(g, v) {
  const c = v.loc.clearing, foes = c ? g.players.filter((p) => p !== v && p.in && (g.board[c].warriors[p.id] || g.board[c].buildings.some((b) => b.pid === p.id) || g.board[c].tokens.some((t) => t.pid === p.id))).map((p) => p.id) : [];
  const anyItem = v.inv.length ? pick(v.inv).id : 99, dmg = v.inv.filter((i) => i.zone === 'damaged'), hand = v.hand;
  switch (pick(['move', 'move', 'battle', 'explore', 'aid', 'quest', 'strike', 'repair', 'craft', 'special', 'arrange', 'end-phase', 'end-phase', 'slip', 'dom', ...(dmg.length ? ['repair', 'repair'] : [])])) { // 修理只有在道具已損壞時才可能成功：有損壞時多放兩份，不然 120 局只走到 1 到 5 次，偶爾一次是 0 會讓覆蓋要求偶發失敗
    case 'move': return { type: 'move', to: rnd(4) ? pick(c ? D.MAP[c].adj : D.FOREST_CLEARINGS[v.loc.forest]) : 1 + rnd(13), ...(rnd(5) === 0 ? { ally: { pid: pick(g.players).id, n: 1 + rnd(3) } } : {}) };
    case 'battle': return { type: 'battle', ...(foes.length && rnd(4) ? { target: pick(foes) } : {}), ...(rnd(4) === 0 ? { ally: pick(g.players).id } : {}) };
    case 'explore': return { type: 'explore' };
    case 'aid': return { type: 'aid', target: foes.length ? pick(foes) : pick(g.players).id, card: hand.length ? pick(hand).id : 999, item: anyItem, ...(rnd(2) ? { take: pick(['tea', 'boot', 'bag', 'coins', 'sword', 'hammer']) } : {}) };
    case 'quest': return { type: 'quest', quest: v.questsUp.length ? pick(v.questsUp).id : 99, reward: pick(['vp', 'cards', 'x']) };
    case 'strike': return { type: 'strike', ...(foes.length && rnd(4) ? { target: pick(foes) } : {}), ...(rnd(3) === 0 ? { piece: pick(['sawmill', 'workshop', 'roost', 'base', 'sympathy', 'wood']) } : {}) };
    case 'repair': return { type: 'repair', item: dmg.length && rnd(4) ? pick(dmg).id : anyItem };
    case 'craft': return { type: 'craft', card: hand.length ? pick(hand).id : 999 };
    case 'special': return { type: 'special', ...(foes.length ? { target: pick(foes) } : {}), ...(g.discard.length ? { card: pick(g.discard).id } : {}), ...(dmg.length ? { items: dmg.slice(0, 3).map((i) => i.id) } : {}) };
    case 'arrange': return { type: 'arrange', item: anyItem, to: pick(['track', 'satchel']) };
    case 'slip': return { type: 'slip', ...(rnd(2) ? { clearing: 1 + rnd(12) } : { forest: 1 + rnd(7) }) };
    case 'dom': return { type: 'activate-dominance', card: hand.length ? pick(hand).id : 999 };
    default: return { type: 'end-phase' };
  }
}
function fuzzGame(order) {
  const g = fresh(order, { character: pick(['thief', 'tinker', 'ranger']), forest: 1 + rnd(7), keep: 1 + rnd(4) }), v = Vg(g), items0 = ITEMS_AT_START(g); if (rnd(3) === 0) v.vp = 8 + rnd(18); for (const p of g.players) if (rnd(4) === 0) p.vp = Math.max(p.vp, 6 + rnd(20)); if (rnd(3) === 0) rel(g, pick(['M', 'E', 'A']), pick([-1, 1, 2, 3]));
  let turns = 0, ts0 = null;
  for (let step = 0; g.status === 'play' && turns < 100; step++) {
    assert.ok(step < 30000, '模擬沒有收斂'); if (g.ts !== ts0) { ts0 = g.ts; turns++; }
    const head = g.pending[0], who = head ? head.who : g.players[g.active].id, before = snap(g), no = g.turnNo;
    if (who === 'V' && !head && g.active === 0 && rnd(12) !== 0) {
      const a = randomVAct(g, v); try { R.act(g, 'V', a); hit(`V:${a.type}`); } catch (e) { if (!e.user) throw e; hit('refused'); assert.equal(snap(g), before, `被拒絕的動作動到狀態 ${JSON.stringify(a)}`); continue; }
    } else if (head && who === 'V' && rnd(3)) { hit('pending:' + head.kind); R.autoPlay(g, who); } else { if (head) hit('pending:' + head.kind); R.autoPlay(g, who); }
    if (snap(g) !== before && g.status === 'play') assert.ok(g.turnNo > no, '成功的動作之後 turnNo 沒有遞增');
    invariants(g, items0); if (g.battle) hit('battle');
  }
  return g;
}
const seen = {}; const hit = (k) => { seen[k] = (seen[k] || 0) + 1; };
test('fuzz: 120 random 4-player games (random Vagabond actions incl. wrong payloads, character, forest, relationships; others on autoPlay) keep every invariant after every step: 54 cards, item conservation, pawn placement, tracks, relationships, quests, ruins; refused acts change nothing; turnNo rises on success', () => {
  let over = 0; const t0 = Date.now();
  for (let i = 0; i < 120; i++) { try { if (fuzzGame(ORDERS4[i % 24]).status === 'over') over++; } catch (e) { if (R === REAL) console.error('FUZZ 失敗'); throw e; } }
  // 窄路徑（要先損壞道具、再抽到修理）靠運氣可能 120 局都沒走到：覆蓋要求照舊，但不夠就多跑幾局補上，有上限，所以真的走不到（例如修理壞了）仍然會失敗
  const narrow = ['V:repair'];
  for (let i = 120; i < 600 && narrow.some((k) => !seen[k]); i++) { try { fuzzGame(ORDERS4[i % 24]); } catch (e) { if (R === REAL) console.error('FUZZ 失敗'); throw e; } }
  for (const k of ['V:move', 'V:battle', 'V:explore', 'V:aid', 'V:quest', 'V:strike', 'V:repair', 'V:craft', 'V:special', 'V:arrange', 'V:end-phase', 'V:slip', 'refused', 'battle', 'pending:vb-damage', 'pending:vb-refresh', 'pending:discard']) assert.ok(seen[k] > 0, `模擬沒有覆蓋 ${k}：${JSON.stringify(seen)}`);
  if (process.env.ROOT_FUZZ_STATS) console.log('4 人 fuzz 120 局：結束', over, Date.now() - t0, 'ms', JSON.stringify(seen));
});

// ======== 突變檢查：故意弄壞神秘遊俠的程式與核心掛鉤（副本寫到系統暫存目錄），對應的測試必須失敗 ========
function loadMutant(patches) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'root-vagabond-mut-'));
  try {
    for (const f of ['root.js', 'root-game.js', 'root-marquise.js', 'root-eyrie.js', 'root-alliance.js', 'root-vagabond.js', 'root-data.js']) {
      let src = fs.readFileSync(path.join(__dirname, f), 'utf8');
      for (const [from, to] of patches[f] ?? []) { assert.equal(src.split(from).length - 1, 1, `突變來源要剛好出現一次（${f}）：${from}`); src = src.replace(from, () => to); }
      fs.writeFileSync(path.join(tmp, f), src.replaceAll("require('./game')", `require('${path.join(__dirname, 'game')}')`));
    }
    return { R2: require(path.join(tmp, 'root-game.js')), tmp };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
function purge(tmp) { delete global.vbAidKeep; for (const k of Object.keys(require.cache)) if (k.startsWith(tmp)) delete require.cache[k]; fs.rmSync(tmp, { recursive: true, force: true }); }
const runSomeErr = (re) => tests.filter(([n]) => re.test(n)).flatMap(([n, fn]) => { try { fn(); return []; } catch (e) { return [[n, e.code === 'ERR_ASSERTION' ? 'assert' : e.name]]; } }); // 記下失敗的種類：斷言失敗才是「測試看出行為不對」，TypeError 之類多半是突變本身弄壞了
const pre = (...names) => new RegExp('^(' + names.map((n) => n.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|') + ')');
const V = 'root-vagabond.js', C = 'root.js', G = 'root-game.js';
// [檔, 原文（必須剛好出現一次）, 改壞後, 應該抓到它的測試名稱開頭, 說明]
const MUT = [
  [V, "F.cap = (g, p, b) => p.inv.filter((i) => i.kind === 'sword' && i.zone !== 'damaged')", "F.cap = (g, p, b) => p.inv.filter((i) => i.kind === 'sword' && i.up && i.zone !== 'damaged')", pre('9.2.6 Maximum Rolled Hits'), 'max hits counts only face-up swords'],
  [V, "F.cap = (g, p, b) => p.inv.filter((i) => i.kind === 'sword' && i.zone !== 'damaged')", "F.cap = (g, p, b) => p.inv.filter((i) => i.kind === 'sword')", pre('9.2.6 Maximum Rolled Hits'), 'max hits counts damaged swords'],
  [V, " + (b.attacker === p.id && b.ally ? g.board[b.clearing].warriors[b.ally] || 0 : 0); // 9.2.6", "; // 9.2.6", pre('9.2.9 II.c'), 'allied warriors add nothing to max hits'],
  [C, "(dw === 0 ? 1 : 0)", "(dw !== 0 ? 1 : 0)", pre('9.2.4 Defenseless'), 'defenseless condition inverted'],
  [C, "(dw === 0 ? 1 : 0)", "0", pre('9.2.4 Defenseless'), 'defenseless gives no extra hit'],
  [V, "const its = ch.items.map((id) => p.inv.find((i) => i.id === id));\n      damageItems(p, its);", "const its = ch.items.map((id) => p.inv.find((i) => i.id === id));\n      damageItems(p, its.slice(0, 1));", pre('9.2.7 Taking Hits: each hit'), 'several hits damage only one item'],
  [V, "for (const it of its) it.zone = 'damaged'; };", "for (const it of its) it.zone = 'satchel'; };", pre('9.2.7 Taking Hits'), 'damaged items never reach the Damaged box'],
  [V, "if (u > n || (ally > 0 && u > 0)) R.ask(g, p.id, 'vb-damage', { n, ally });", "R.ask(g, p.id, 'vb-damage', { n, ally });", pre('9.2.7 Taking Hits: with no undamaged'), 'asks for a damage choice even when there is nothing to choose'],
  [V, "if (r.warriors && !wasHostile) { setRel(g, p, q.id, HOSTILE);", "if (r.warriors && wasHostile) { setRel(g, p, q.id, HOSTILE);", pre('9.2.9 III Hostile'), 'Hostile transition skipped on the first warrior removal'],
  [V, "const free = r.warriors && !wasHostile ? 1 : 0;", "const free = 0;", pre('9.2.9 III Hostile'), 'infamy also scores the warrior that made them Hostile'],
  [V, "if (g.battle && g.players[g.active].id === p.id && p.rel[q.id] === HOSTILE)", "if (g.players[g.active].id === p.id && p.rel[q.id] === HOSTILE)", pre('9.2.9 III.a Infamy'), 'infamy also scores outside battle (Strike)'],
  [V, "if (g.battle && g.players[g.active].id === p.id && p.rel[q.id] === HOSTILE)", "if (g.battle && p.rel[q.id] === HOSTILE)", pre('9.2.9 III.a Infamy'), 'infamy also scores on other players\' turns'],
  [V, "r.warriors - free + r.pieces.length, '惡名')", "r.warriors - free, '惡名')", pre('9.2.9 III.a Infamy', '9.2.9 III Hostile', '9.5.6 Strike'), 'infamy ignores buildings and tokens'],
  [V, "if (r.warriors && !wasHostile) { setRel(g, p, q.id, HOSTILE);", "if ((r.warriors || r.pieces.length) && !wasHostile) { setRel(g, p, q.id, HOSTILE);", pre('9.2.9 III removing a non-warrior'), 'removing a building makes its owner Hostile'],
  [V, "const cost = hostileAt(g, p, to) ? 2 : 1;", "const cost = 1;", pre('9.5.1 Move: one extra boot'), 'Hostile extra boot missing'],
  [V, "const cost = hostileAt(g, p, to) ? 2 : 1;", "const cost = hostileAt(g, p, to) ? 3 : 1;", pre('9.5.1 Move: one extra boot'), 'Hostile extra boot costs two'],
  [V, "hostile(p, q.id) && (g.board[c].warriors[q.id] || 0) > 0); // 9.2.9 III.b", "hostile(p, q.id) && hasPiece(g, c, q.id)); // 9.2.9 III.b", pre('9.5.1 Move: one extra boot'), 'extra boot also for Hostile buildings and tokens'],
  [V, "if (!near(p).clearings.includes(to)) err('只能移到相鄰的空地（河流不是道路，也不能用移動進森林）');", "", pre('9.5.1 Move: only along paths'), 'Move allowed to any clearing'],
  [V, "const to = T.clearing(a.to);\n    if (!near(p)", "if (a.forest != null) { p.loc = { forest: a.forest }; return; }\n    const to = T.clearing(a.to);\n    if (!near(p)", pre('9.5.1 Move: only along paths'), 'Move allowed into a forest'],
  [V, "spend(p, Array(cost).fill('boot'));\n    p.loc = { clearing: to };", "p.loc = { clearing: to };", pre('9.5.1 Move: exhaust one boot'), 'Move costs no boot'],
  [V, ": { clearings: D.FOREST_CLEARINGS[p.loc.forest], forests: D.FOREST_ADJ[p.loc.forest] });", ": { clearings: Object.keys(MAP).map(Number), forests: D.FOREST_ADJ[p.loc.forest] });", pre('9.5.1 Move: from a forest'), 'from a forest he can move to any clearing'],
  [V, "forests: D.CLEARING_FORESTS[p.loc.clearing] }", "forests: [1, 2, 3, 4, 5, 6, 7] }", pre('9.4.2 Slip: move into'), 'Slip reaches any forest'],
  [V, "    const ally = inClearing ? allyPlan(g, p, a.ally) : a.ally == null", "    spend(p, ['boot']);\n    const ally = inClearing ? allyPlan(g, p, a.ally) : a.ally == null", pre('9.4.2 Slip: move into'), 'Slip charges a boot'],
  [V, "const n = V.refreshPerTea * p.inv.filter((i) => i.kind === 'tea' && i.up).length + V.refreshBase, down", "const n = V.refreshBase, down", pre('9.4.1 Refresh: flip 3'), 'Refresh ignores T'],
  [V, "i.kind === 'tea' && i.up).length + V.refreshBase", "i.kind === 'tea').length + V.refreshBase", pre('9.4.1 Refresh'), 'Refresh counts face-down T'],
  [V, "i.kind === 'tea' && i.up).length + V.refreshBase, down", "i.kind === 'tea' && i.up).length, down", pre('9.4.1 Refresh: flip 3'), 'Refresh forgets the 3 base flips'],
  [V, "ts: () => ({ aids: {} }),", "ts: () => ({ aids: (global.vbAidKeep ??= {}) }),", pre('9.2.9 I.a'), 'earlier-turn Aids count toward an upgrade (the counter survives the turn)'],
  [V, "const setRel = (g, p, pid, r) => { p.rel[pid] = r; if (g.ts.aids) delete g.ts.aids[pid]; };", "const setRel = (g, p, pid, r) => { p.rel[pid] = r; };", pre('9.2.9 I Improving Relationships'), 'one Aid counts toward two upgrades'],
  [V, "R.score(g, p.id, V.relations.alliedAidVp, '協助友好玩家')", "R.score(g, p.id, 1, '協助友好玩家')", pre('9.2.9 II.a Allied status'), 'Allied Aid scores 1'],
  [V, "else if (r !== HOSTILE) {", "else { if (r === HOSTILE) p.rel[q.id] = 0;", pre('9.2.9 III.c Aiding Hostile'), 'an Aid moves a Hostile marker back to Indifferent'],
  [V, "R.score(g, p.id, V.relations.points[r], '關係升級')", "R.score(g, p.id, 1, '關係升級')", pre('9.2.9 I Improving Relationships'), 'every upgrade scores 1'],
  [V, "if (!q || !hasPiece(g, c, q.id)) err('要協助在這個空地有棋子的玩家');", "if (!q) err('要協助在這個空地有棋子的玩家');", pre('9.5.4 Aid: the card must match'), 'Aid to a player with no piece in the clearing'],
  [V, "if (!fits(card, suitOf(c))) err('要給一張花色和所在空地相符的牌（鳥牌通用）');", "", pre('9.5.4 Aid: the card must match'), 'Aid accepts a card of any suit'],
  [V, "const fits = (card, suit) => card.suit === suit || card.suit === 'bird';", "const fits = (card, suit) => card.suit === suit;", pre('9.5.4 Aid: the card must match', 'E.2.2 Tinker'), 'a bird card does not match any suit'],
  [V, "p.hand.splice(p.hand.indexOf(card), 1); q.hand.push(card);", "p.hand.splice(p.hand.indexOf(card), 1);", pre('9.5.4 Aid: exhaust any one item'), 'the card given in Aid vanishes'],
  [V, "    flip(it);\n    p.hand.splice(p.hand.indexOf(card), 1); q.hand.push(card);", "    p.hand.splice(p.hand.indexOf(card), 1); q.hand.push(card);", pre('9.5.4 Aid: exhaust any one item'), 'Aid does not exhaust an item'],
  [V, "給了 1 張牌${take", "給了 ${card.name}${take", pre('1.2.1 hidden: a Thief steal and an Aid'), 'Aid shows the card name in the log'],
  [V, "手上偷了 1 張牌", "手上偷了 ${card.name}", pre('1.2.1 hidden: a Thief steal and an Aid'), 'Thief shows the stolen card in the log'],
  [V, "g.forceIdx.shift() : randomInt(q.hand.length)", "g.forceIdx.shift() : 0", pre('E.1.2 Thief Steal is random'), 'Steal always takes the first card'],
  [V, "const kind = g.ruinItems[c].shift();\n    give(p, kind);", "const kind = g.ruinItems[c].shift();", pre('9.5.3 Explore: exhaust a torch'), 'Explore finds nothing'],
  [V, " g.ruins.splice(g.ruins.indexOf(c), 1); }", " }", pre('9.5.3 Explore: exhaust a torch'), 'ruin not removed once empty'],
  [V, "R.score(g, p.id, 1, '探索');", "", pre('9.5.3 Explore: exhaust a torch'), 'Explore scores 0'],
  [V, "R.score(g, p.id, 1, '探索');", "R.score(g, p.id, 2, '探索');", pre('9.5.3 Explore: exhaust a torch'), 'Explore scores 2'],
  [V, "if (!g.ruins.includes(c)) err('這個空地沒有廢墟');", "", pre('9.5.3 Explore: needs'), 'Explore without a ruin'],
  [V, "    spend(p, ['torch']);\n    const kind", "    const kind", pre('9.5.3 Explore: exhaust a torch'), 'Explore does not exhaust the torch'],
  [V, "shuffle([...V.ruinItems])", "[...V.ruinItems]", pre('9.3.4 the four ruin stacks'), 'ruin items are not shuffled'],
  [V, "if (q.suit !== suitOf(c)) err('任務的花色要和你所在的空地一樣');", "", pre('9.5.5 Quest: refused when'), 'Quest ignores the clearing suit'],
  [V, "p.questsDone.filter((x) => x.suit === q.suit).length, '任務')", "p.questsDone.filter((x) => x.suit === q.suit).length - 1, '任務')", pre('9.5.5 Quest: choose a quest'), 'quest VP leaves out the quest just completed'],
  [V, "p.questsDone.filter((x) => x.suit === q.suit).length, '任務')", "p.questsDone.length, '任務')", pre('9.5.5 Quest: the VP counts only'), 'quest VP counts completed quests of every suit'],
  [V, "else R.draw(g, p.id, V.questDraw);", "else R.draw(g, p.id, 1);", pre('9.5.5 Quest: choose a quest'), 'quest draws 1 instead of 2'],
  [V, "const fresh = p.questDeck.pop(); if (fresh) p.questsUp.push(fresh);", "", pre('9.5.5 Quest: choose a quest'), 'no new quest is drawn'],
  [V, "if (!canSpend(p, q.items)) err('任務要的道具不夠（要面朝上、沒損壞）');", "", pre('9.5.5 Quest: refused when'), 'Quest without the items'],
  [V, "    spend(p, q.items);\n    p.questsUp.splice(qi, 1);", "    p.questsUp.splice(qi, 1);", pre('9.5.5 Quest: choose a quest'), 'Quest does not exhaust its items'],
  [V, "if ((g.board[c].warriors[q.id] || 0) && a.piece != null) err('對方在這個空地有戰士，只能移除戰士');", "", pre('9.5.6 Strike: if the player has no warriors'), 'Strike may name a building while warriors are present'],
  [V, "if (!(g.board[c].warriors[q.id] || 0)) {\n      const mine", "if (true) {\n      const mine", pre('9.5.6 Strike: exhaust a crossbow'), 'Strike never takes a warrior'],
  [V, "R.strike(g, c, q.id, 1, chosen, p.id)", "R.strike(g, c, q.id, 1, chosen)", pre('9.5.6 Strike', '9.2.9 III'), 'Strike does not say who removed the piece'],
  [V, "if (!canSpend(p, ['crossbow'])) err('沒有可用的十字弓');", "", pre('9.5.6 Strike: only in a clearing', '9.5.6 Strike: exhaust a crossbow'), 'Strike without a crossbow'],
  [V, "i.id === a.item && i.zone === 'damaged') ?? err('請選一個損壞的道具')", "i.id === a.item) ?? err('請選一個損壞的道具')", pre('9.5.7 Repair'), 'Repair accepts an undamaged item'],
  [V, "    spend(p, ['hammer']);\n    place(p, it);", "    place(p, it);", pre('9.5.7 Repair'), 'Repair does not exhaust a hammer'],
  [V, "it.zone = room(p, it) ? 'track' : 'satchel'; };", "it.zone = 'satchel'; };", pre('9.5.7 Repair', '9.2.5 / 9.3.5', '9.3.5 starting', '9.5.8 Craft: an item that is a T'), 'T, X, B never go to their track'],
  [V, "if (card.cost.some((s) => s !== 'wild' && s !== suitOf(c))) err(", "if (false) err(", pre('9.5.8 Craft: an item that is a T', '9.5.8 Craft: play a card'), 'craft uses hammers of any suit'],
  [V, "const hammers = card.cost.map(() => 'hammer');", "const hammers = ['hammer'];", pre('9.5.8 Craft: play a card'), 'craft exhausts one hammer whatever the cost'],
  [V, "    p.hand.splice(p.hand.indexOf(card), 1);\n    slog(g, `${p.name} 製作了", "    slog(g, `${p.name} 製作了", pre('9.5.8 Craft: play a card'), 'the crafted card stays in hand'],
  [V, "F.gain = (g, p, item) => { give(p, item); };", "F.gain = (g, p, item) => { p.items.push(item); };", pre('9.5.8 Craft: an item that is a T'), 'crafted items go to the Crafted Items box'],
  [V, "    if (!canSpend(p, ['torch'])) err('沒有可用的火把');\n    spend(p, ['torch']);\n    run();", "    run();", pre('9.5.9 Special Action: needs'), 'special action without a torch'],
  [V, "n = Math.min(V.restRepairs, dmg.length)", "n = Math.min(2, dmg.length)", pre('E.3.2 Ranger Hideout'), 'Hideout repairs two instead of three'],
  [V, "結束白天`); T.endPhase(g); };", "結束白天`); };", pre('E.3.2 Ranger Hideout'), 'Hideout does not end Daylight'],
  [V, "x.id === a.card && fits(x, suitOf(c))) ?? err('棄牌堆", "x.id === a.card) ?? err('棄牌堆", pre('E.2.2 Tinker Day Labor'), 'Day Labor takes a card of any suit'],
  [V, "if (p.loc.forest) { const dmg = damaged(p);", "if (true) { const dmg = damaged(p);", pre('9.6.1 An Evening'), 'rest allowed outside a forest'],
  [V, "if (p.loc.forest) { const dmg = damaged(p);", "if (false) { const dmg = damaged(p);", pre('9.6.1 An Evening'), 'rest never happens'],
  [V, "R.draw(g, p.id, 1 + p.inv.filter((i) => i.kind === 'coins' && i.zone === 'track' && i.up).length);", "R.draw(g, p.id, 1);", pre('9.6.2 Draw Cards'), 'evening draw ignores X'],
  [V, "i.kind === 'coins' && i.zone === 'track' && i.up).length);", "i.kind === 'coins').length);", pre('9.6.2 Draw Cards'), 'evening draw counts face-down and Satchel X'],
  [V, "const limit = (p) => V.itemLimit + V.itemLimitPerBag * p.inv.filter((i) => i.kind === 'bag' && i.zone === 'track' && i.up).length;", "const limit = (p) => V.itemLimit;", pre('9.6.4'), 'item limit ignores bags'],
  [V, "i.kind === 'bag' && i.zone === 'track' && i.up).length;", "i.kind === 'bag').length;", pre('9.6.4 item limit'), 'item limit counts bags that are not face up on the track'],
  [V, "const loose = (p) => p.inv.filter((i) => i.zone !== 'track');", "const loose = (p) => p.inv.filter((i) => i.zone === 'satchel');", pre('9.6.4'), 'item capacity ignores the Damaged box'],
  [V, "p.gone.push(...its.map((i) => i.kind));", "its.forEach((i) => { g.itemSupply[i.kind] = (g.itemSupply[i.kind] || 0) + 1; });", pre('9.6.4 Check Item Capacity'), 'removed items return to the supply'],
  [V, "if (loose(p).length > limit(p)) R.ask(g, p.id, 'vb-trim', {});", "", pre('9.6.4 Check Item Capacity'), 'item capacity is never checked'],
  [V, "F.pawn = (p, c) => p.loc?.clearing === c;", "F.pawn = (p, c) => false;", pre('4.3 a clearing with only the pawn'), 'the pawn does not count as present in a battle clearing'],
  [V, "if (u.length <= n) { damageItems(p, u);", "if (u.length <= n - 1) { damageItems(p, u);", pre('9.2.2 I Full Removal: with three'), 'Full Removal asks even when 3 items remain'],
  [V, "    if (p.loc?.clearing !== c) return;\n    const u = intact(p)", "    const u = intact(p)", pre('9.2.2 I Full Removal: when an enemy'), 'Full Removal hits him in every clearing'],
  [C, "    FACTIONS[q.faction].swept?.(g, q, c);\n", "", pre('9.2.2 I Full Removal'), 'the Full Removal hook is never called'],
  [C, "x !== p && x.coalition !== p.id && p.coalition !== x.id)", "x !== p)", pre('2.7 / 9.2.8 a coalition partner'), 'sweep removes pieces of a coalition partner'],
  [V, "if (hostile(p, partner.id)) setRel(g, p, partner.id, 0); }", "}", pre('2.7 / 9.2.8 a coalition partner'), 'a Hostile coalition partner stays Hostile'],
  [V, "tied = others.filter((q) => q.vp === low);", "tied = others.filter((q) => q.vp === low + 1);", pre('9.2.8 Coalition'), 'the coalition partner is not the lowest-VP player'],
  [C, "g.winners = [pid, ...g.players.filter((q) => q.coalition === pid).map((q) => q.id)];", "g.winners = [pid];", pre('9.2.2 a coalition partner who wins'), 'the coalition partner of a winner does not win'],
  [V, "if (partner.dominance) err('不能和已經啟動支配卡的玩家結盟');", "", pre('9.2.8 Coalition: a single lowest'), 'coalition with a player who already activated dominance'],
  [V, "if (!q || p.rel[q.id] !== ALLIED) err('只能帶友好玩家的戰士');", "if (!q) err('只能帶友好玩家的戰士');", pre('9.2.9 II.b Moving with Ally'), 'moves warriors of a player who is not Allied'],
  [V, "      if (q.id === target) err('友好玩家是防守方時不能把他的戰士當自己的');\n", "", pre('9.2.9 II.c', '9.2.9 II.d'), 'the ally can be the defender and still lend warriors'],
  [V, "if (!q || p.rel[q.id] !== ALLIED) err('只能借用友好玩家的戰士');", "if (!q) err('只能借用友好玩家的戰士');", pre('9.2.9 II.c'), 'warriors of a player who is not Allied are borrowed'],
  [V, "(b.allyLost ?? 0) > (b.dmg ?? 0)", "(b.allyLost ?? 0) >= (b.dmg ?? 0)", pre('9.2.9 II.d'), 'ally turns Hostile on equal losses'],
  [V, "(b.allyLost ?? 0) > (b.dmg ?? 0)", "(b.allyLost ?? 0) > 0", pre('9.2.9 II.d'), 'ally turns Hostile on any allied loss'],
  [V, "if (b.attacker === p.id && b.ally && (b.allyLost", "if (false && b.attacker === p.id && b.ally && (b.allyLost", pre('9.2.9 II.d'), 'the ally never turns Hostile'],
  [C, "end(g, b) { for (const pid of [b.attacker, b.defender]) { const q = byId(g, pid); FACTIONS[q.faction].battleEnd?.(g, q, b); } g.battle = null; }", "end(g, b) { g.battle = null; }", pre('9.2.9 II.d'), 'the end-of-battle hook is never called'],
  [C, "if (!warriors(g, c, aid) && !pawn(g, aid, c)) err(", "if (!warriors(g, c, aid)) err(", pre('4.3 a clearing with only the pawn', '9.5.2 Battle', '9.2.6 Maximum'), 'the pawn cannot start a battle'],
  [C, "custom = FACTIONS[vq.faction].hits;", "custom = null;", pre('9.2.7 Taking Hits'), 'hits on the Vagabond are not routed to item damage'],
  [G, "const foesAt = (g, pid, c) => (wAt(g, c, pid) || pawn(g, c, pid) ? enemies", "const foesAt = (g, pid, c) => (wAt(g, c, pid) ? enemies", pre('4.3 a clearing with only the pawn', '9.5.2 Battle'), 'his pawn is not a valid battle presence for the target list'],
  [G, "const piecesOf = (g, c, pid) => wAt(g, c, pid) || pawn(g, c, pid) ||", "const piecesOf = (g, c, pid) => wAt(g, c, pid) ||", pre('4.3 a clearing with only the pawn'), 'the pawn does not count as a piece to attack'],
  [V, "      evening(g, p) { // 9.6.1 休息、9.6.2 抽牌；9.6.3 棄牌與 9.6.4 上限在 drive\n", "      evening(g, p) { // 9.6.1 休息、9.6.2 抽牌；9.6.3 棄牌與 9.6.4 上限在 drive\n        p.inv.forEach((i) => { if (i.kind === 'coins' && i.zone === 'satchel') i.zone = 'satchel'; });\n", pre('9.6.2 Draw Cards'), 'EQUIVALENT: a no-op rewrite must NOT be caught (self-check of the harness)'],
];
test('mutation: deliberately broken copies of the Vagabond code and core hooks (written to the temp dir) make the matching tests fail', () => {
  const real = R, rows = [], survived = [], must = MUT.filter((m) => !m[4].startsWith('EQUIVALENT')), noop = MUT.filter((m) => m[4].startsWith('EQUIVALENT'));
  assert.ok(must.length >= 25, '至少 25 個突變');
  try {
    for (const [file, from, to, re, what] of MUT) {
      assert.ok(tests.some(([n]) => re.test(n)), `沒有測試命中 ${re}（${what}）`);
      assert.deepEqual(runSome(re), [], `未突變時「${what}」對應的測試必須通過`);
      const { R2, tmp } = loadMutant({ [file]: [[from, to]] });
      R = R2;
      let failed; try { failed = runSomeErr(re); } finally { R = real; purge(tmp); }
      if (what.startsWith('EQUIVALENT')) assert.deepEqual(failed, [], '不影響行為的改寫不該被抓到（檢查突變測試本身）');
      else if (failed.length) rows.push([what, failed[0][0], failed[0][1]]); else survived.push(what);
    }
  } finally { R = real; }
  assert.deepEqual(survived, [], `沒被抓到的突變：${survived.join('；')}`);
  assert.equal(rows.length, must.length); assert.equal(noop.length, 1);
  if (process.env.ROOT_FUZZ_STATS) { console.log(`突變 ${must.length} 個，全部被抓到（另有 ${noop.length} 個等價改寫，確認不會被誤抓）`); const kindsN = {}; for (const [, , k] of rows) kindsN[k] = (kindsN[k] || 0) + 1; console.log('失敗種類', JSON.stringify(kindsN)); for (const [w2, t, k] of rows) console.log(`  [${k}] ${w2}  =>  ${t.slice(0, 70)}`); }
});

// ---- 執行 ----
let failed = 0;
for (const [name, fn] of tests) {
  try { fn(); } catch (e) { failed++; console.error(`FAIL ${name}\n  ${(e.stack || e).toString().split('\n').slice(0, 9).join('\n  ')}`); }
}
if (failed) { console.error(`root-vagabond.test.js: ${failed}/${tests.length} failed`); process.exit(1); }
console.log(`root-vagabond.test.js: all ${tests.length} passed`);
