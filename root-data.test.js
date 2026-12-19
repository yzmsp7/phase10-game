'use strict';
// root-data.js 的不變量與總數檢查。node root-data.test.js，沒框架。
const assert = require('node:assert/strict');
const R = require('./root-data');

const count = (arr, key) => arr.reduce((m, x) => { const k = key(x); m[k] = (m[k] || 0) + 1; return m; }, {});
const costKey = (c) => c.cost.join('+');

// 官方編號示意圖的 18 條道路（逐條讀圖，並用圖同構檢查驗證過）。注意 7-11 之間只有河流、不是道路，曾被誤寫成道路。
const OFFICIAL_EDGES = ['1-5','1-9','1-10','2-5','2-6','2-10','3-6','3-7','3-11','4-8','4-9','4-12','6-11','7-8','7-12','9-12','10-12','11-12'].sort();

// ---- 地圖不變量（獨立成函式，下面的反向測試會餵壞資料進來）----
function checkMap(map, ruins) {
  const cs = map.slice(1);
  assert.equal(cs.length, 12, '12 個空地');
  cs.forEach((c, i) => assert.equal(c.id, i + 1));
  const edges = new Set();
  for (const c of cs) {
    for (const n of c.adj) {
      assert.notEqual(n, c.id, `${c.id} 不該連自己`);
      assert.ok(map[n].adj.includes(c.id), `鄰接不對稱 ${c.id}-${n}`);
      edges.add(Math.min(c.id, n) + '-' + Math.max(c.id, n));
    }
    assert.equal(new Set(c.adj).size, c.adj.length, `${c.id} 鄰居重複`);
  }
  assert.equal(edges.size, 18, '無向邊數');
  assert.deepEqual([...edges].sort(), OFFICIAL_EDGES, '道路要跟官方示意圖逐條一致');
  assert.equal(cs.reduce((a, c) => a + c.slots, 0), 22, '格位總數');
  assert.deepEqual(count(cs, (c) => c.suit), { fox: 4, bunny: 4, mouse: 4 }, '花色各 4');
  assert.deepEqual(cs.filter((c) => c.ruin).map((c) => c.id), ruins, '廢墟位置');
  for (const c of cs.filter((x) => x.ruin)) assert.ok(c.slots >= 1, `廢墟 ${c.id} 要有格位`);
}

checkMap(R.MAP, [6, 10, 11, 12]);
assert.equal(R.MAP[0], null);
assert.deepEqual(R.MAP[11], { id: 11, suit: 'mouse', slots: 3, adj: [3, 6, 12], ruin: true, river: true });
assert.deepEqual(R.MAP[5], { id: 5, suit: 'bunny', slots: 2, adj: [1, 2], ruin: false, river: true });
assert.deepEqual(R.RIVER, [5, 10, 11, 7, 4]);
assert.deepEqual(R.MAP.slice(1).filter((c) => c.river).map((c) => c.id).sort((a, b) => a - b), [4, 5, 7, 10, 11]);
assert.deepEqual(R.CORNERS, [1, 2, 3, 4]);
assert.deepEqual(R.OPPOSITE, { 1: 3, 2: 4, 3: 1, 4: 2 });
for (const c of R.CORNERS) assert.equal(R.OPPOSITE[R.OPPOSITE[c]], c, '對角是對稱的');
assert.equal(R.openSlots(11), 2); // 3 格 - 廢墟
assert.equal(R.openSlots(10), 1);
assert.equal(R.openSlots(1), 1); // 無廢墟
assert.equal(R.openSlots(5), 2);
assert.equal(R.MAP.slice(1).reduce((a, c) => a + R.openSlots(c.id), 0), 22 - 4, '開局可蓋格位 = 22 - 4 廢墟');

// 反向：壞資料一定要被抓到（證明 checkMap 會失敗）
{
  const bad = structuredClone(R.MAP);
  bad[1].adj = bad[1].adj.filter((n) => n !== 5); // 拿掉單向 → 不對稱
  assert.throws(() => checkMap(bad, [6, 10, 11, 12]), /鄰接不對稱/);
  const bad2 = structuredClone(R.MAP);
  bad2[3].slots = 2; // 格位總數變 23
  assert.throws(() => checkMap(bad2, [6, 10, 11, 12]), /格位總數/);
  const bad3 = structuredClone(R.MAP);
  bad3[2].suit = 'fox'; // 花色比例壞掉
  assert.throws(() => checkMap(bad3, [6, 10, 11, 12]), /花色各 4/);
  assert.throws(() => checkMap(R.MAP, [6, 10, 11]), /廢墟位置/);
  const bad4 = structuredClone(R.MAP); // 把河流誤當道路（7-11）要被抓到
  bad4[7].adj.push(11); bad4[11].adj.push(7);
  assert.throws(() => checkMap(bad4, [6, 10, 11, 12]), /無向邊數/);
}

// ---- 牌組 ----
const deck = R.buildDeck();
assert.equal(deck.length, 50);
assert.deepEqual(deck.map((c) => c.id), Array.from({ length: 50 }, (_, i) => i), 'id 唯一且連續');
assert.deepEqual(R.buildDeck(), deck, '決定性，不洗牌');
deck[0].cost.push('x'); deck[0].name = 'mutated';
assert.notEqual(R.buildDeck()[0].name, 'mutated', '每次回傳新物件');
const fresh = R.buildDeck();
assert.deepEqual(count(fresh, (c) => c.suit), { fox: 13, bunny: 12, mouse: 12, bird: 13 });
assert.deepEqual(count(fresh, (c) => c.kind), { item: 20, persistent: 22, oneshot: 3, ambush: 5 });
assert.equal(fresh.filter((c) => c.kind !== 'ambush').length, 45, '可製作 45 張');
for (const c of fresh.filter((x) => x.kind === 'ambush')) assert.deepEqual(c.cost, [], '伏擊不能製作');
for (const c of fresh.filter((x) => x.kind !== 'ambush')) assert.ok(c.cost.length >= 1);

const groups = count(fresh, costKey);
assert.deepEqual(groups, {
  mouse: 11, bunny: 4, fox: 5, 'mouse+mouse': 2, 'bunny+bunny': 9, 'fox+fox': 5,
  'mouse+mouse+mouse': 3, 'bunny+bunny+bunny': 1, 'fox+fox+fox': 1, 'fox+bunny+mouse': 3,
  'wild+wild+wild+wild': 1, '': 5,
});

// 道具供應 12 個；各費用組「道具供應 × VP」的最大總分
assert.deepEqual(R.ITEM_SUPPLY, { tea: 2, bag: 2, boot: 2, hammer: 1, sword: 2, crossbow: 1, coins: 2 });
assert.equal(Object.values(R.ITEM_SUPPLY).reduce((a, b) => a + b, 0), 12);
assert.deepEqual(R.ITEM_VP, { tea: 2, bag: 1, boot: 1, hammer: 2, sword: 2, crossbow: 1, coins: 3 });
const itemCards = fresh.filter((c) => c.kind === 'item');
for (const c of itemCards) assert.equal(c.vp, R.ITEM_VP[c.item], `${c.name} vp`);
const maxVp = {};
for (const item of new Set(itemCards.map((c) => c.item))) {
  const k = costKey(itemCards.find((c) => c.item === item)); // 同種道具的製作費都相同
  assert.ok(itemCards.filter((c) => c.item === item).every((c) => costKey(c) === k), `${item} 費用一致`);
  maxVp[k] = (maxVp[k] || 0) + R.ITEM_SUPPLY[item] * R.ITEM_VP[item];
}
assert.deepEqual(maxVp, { mouse: 6, bunny: 2, fox: 3, 'bunny+bunny': 6, 'fox+fox': 4 });

// 任務書特別更正的幾張（容易記錯）
const by = (name) => fresh.filter((c) => c.name === name);
assert.deepEqual(by('Tax Collector').map((c) => c.suit), ['fox', 'fox', 'fox']);
assert.deepEqual(by('Tax Collector')[0].cost, ['fox', 'bunny', 'mouse']);
assert.deepEqual(by('Brutal Tactics').map((c) => c.suit), ['bird', 'bird']);
assert.deepEqual(by('Stand and Deliver!').map((c) => c.suit), ['fox', 'fox']);
assert.match(by('Royal Claim')[0].text, /^In Birdsong/);
assert.deepEqual(by('Royal Claim')[0].cost, ['wild', 'wild', 'wild', 'wild']);
assert.deepEqual(by('Root Tea').map((c) => c.suit), ['fox', 'bunny', 'mouse']);
assert.deepEqual(by('Crossbow').map((c) => c.suit), ['mouse', 'bird']);
assert.deepEqual(count(fresh.filter((c) => c.kind === 'ambush'), (c) => c.suit), { fox: 1, bunny: 1, mouse: 1, bird: 2 });
for (const s of ['fox', 'bunny', 'mouse']) {
  const [f] = fresh.filter((c) => c.kind === 'oneshot' && c.suit === s);
  assert.deepEqual(f.cost, [s, s, s]);
  assert.match(f.text, new RegExp(`${s} clearings`));
}
for (const c of fresh) assert.ok(c.kind === 'item' ? c.item && !c.text : c.text && !c.item, `${c.name} 欄位`);

// ---- Marquise de Cat ----
const M = R.MARQUISE;
assert.deepEqual(M.supply, { warriors: 25, wood: 8, sawmill: 6, workshop: 6, recruiter: 6, keep: 1 });
assert.deepEqual(M.costs, [0, 1, 2, 3, 3, 4]);
assert.deepEqual(M.points.sawmill, [0, 1, 2, 3, 4, 5]);
assert.deepEqual(M.points.workshop, [0, 2, 2, 3, 4, 5]);
assert.deepEqual(M.points.recruiter, [0, 1, 2, 3, 3, 4]);
for (const t of ['sawmill', 'workshop', 'recruiter']) assert.equal(M.points[t].length, M.supply[t], `${t} 軌道長度 = 供應量`);
// Player Aid：招募所加抽在 spot #3 與 #5（1 起算）= index 2、4
assert.deepEqual(M.drawSpaces.map((i) => i + 1), [3, 5]);
// taken = 招募所已蓋到地圖上的數量；index k 在 taken >= k+1 時翻開
assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map(R.marquiseDraw), [1, 1, 1, 2, 2, 3, 3]);
assert.equal(M.marquiseDraw, R.marquiseDraw);
assert.throws(() => R.marquiseDraw(7), RangeError);
assert.throws(() => R.marquiseDraw(-1), RangeError);
assert.deepEqual(M.setup, { garrison: 1, skipOpposite: true, buildings: { sawmill: 1, workshop: 1, recruiter: 1 } });
// 開局駐軍：12 個空地 - 1（keep 對角的角落）= 11 兵
assert.equal(R.MAP.slice(1).length - 1, 11);
assert.equal(M.actions, 3);
assert.equal(M.birdBonus, 1);

// ---- Eyrie Dynasties ----
const E = R.EYRIE;
assert.deepEqual(E.supply, { warriors: 20, roosts: 7 });
assert.deepEqual(E.points, [0, 1, 2, 3, 4, 4, 5]);
assert.equal(E.points.length, E.supply.roosts);
assert.deepEqual(E.drawSpaces, [2, 5]);
// n = 地圖上的棲木數；得分 = 最右空格 = points[n-1]
assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(R.eyrieScore), [0, 0, 1, 2, 3, 4, 4, 5]);
assert.equal(R.eyrieScore(5), 4, 'Player Aid：5 個棲木 = +4 分');
assert.equal(R.eyrieScore(6), 4, '派系板 Setup (B)：軌道最左格開局是空的 → 6 個棲木在地圖上 = +4');
assert.equal(R.eyrieScore(7), 5, '派系板：7 個棲木 = 最右空格 = +5');
assert.deepEqual([0, 1, 2, 3, 4, 5, 6, 7].map(R.eyrieDraw), [1, 1, 1, 2, 2, 2, 3, 3]);
assert.equal(E.eyrieScore, R.eyrieScore);
assert.equal(E.eyrieDraw, R.eyrieDraw);
assert.throws(() => R.eyrieScore(8), RangeError);
assert.throws(() => R.eyrieDraw(-1), RangeError);
assert.deepEqual(R.DECREE_ORDER, ['recruit', 'move', 'battle', 'build']);
assert.equal(E.DECREE_ORDER, R.DECREE_ORDER);
assert.deepEqual(Object.keys(R.LEADERS), ['builder', 'charismatic', 'commander', 'despot']);
assert.deepEqual(Object.fromEntries(Object.entries(R.LEADERS).map(([k, v]) => [k, v.viziers])), {
  builder: ['recruit', 'move'], charismatic: ['recruit', 'battle'], commander: ['move', 'battle'], despot: ['move', 'build'],
});
for (const l of Object.values(R.LEADERS)) {
  assert.equal(new Set(l.viziers).size, 2, '兩張 vizier 在不同欄');
  for (const col of l.viziers) assert.ok(R.DECREE_ORDER.includes(col));
}
assert.equal(E.disdainVp, 1);

// ---- 支配卡（2.1.6、3.3、5.1.3）----
{
  const plain = R.buildDeck(), full = R.buildDeck({ dominance: true }), doms = full.filter((c) => c.kind === 'dominance');
  assert.equal(plain.length, 50, '預設（2 人局）仍是 50 張');
  assert.ok(plain.every((c) => c.kind !== 'dominance'), '預設牌堆沒有支配卡');
  assert.equal(full.length, 54, '3 人以上：50 + 4 張支配卡');
  assert.deepEqual(full.slice(0, 50), plain, '前 50 張與預設牌堆逐張相同');
  assert.deepEqual(count(full, (c) => c.suit), { fox: 14, bunny: 13, mouse: 13, bird: 14 }, '狐 13+1、兔 12+1、鼠 12+1、鳥 13+1');
  assert.deepEqual(doms.map((c) => c.suit), ['fox', 'bunny', 'mouse', 'bird'], '狐、兔、鼠、鳥各 1 張');
  assert.deepEqual(doms.map((c) => c.id), [52, 53, 54, 55], 'id 接在 Loyal Vizier（50、51）後面');
  assert.equal(new Set(full.map((c) => c.id)).size, 54, 'id 唯一');
  assert.ok(!full.some((c) => c.id === 50 || c.id === 51), '不與 Loyal Vizier 的 50、51 衝突');
  assert.equal(R.DOMINANCE_ID, 52);
  for (const c of doms) { assert.equal(c.name, 'Dominance'); assert.deepEqual(c.cost, [], '不能製作（2.1.6）'); assert.ok(!('item' in c)); }
  assert.equal(doms[3].text, 'You win the game if you rule two opposite corners at the start of your Birdsong.', '卡片庫 ROOT-67');
  assert.equal(doms[0].text, 'You win the game if you rule three fox clearings at the start of your Birdsong.', '卡片庫 ROOT-69');
  assert.equal(doms[1].text, 'You win the game if you rule three bunny clearings at the start of your Birdsong.', '卡片庫 ROOT-68');
  assert.equal(doms[2].text, 'You win the game if you rule three mouse clearings at the start of your Birdsong.', '卡片庫 ROOT-70');
  full[0].name = 'mutated'; assert.notEqual(R.buildDeck({ dominance: true })[0].name, 'mutated', '每次回傳新物件');
  assert.equal(R.DOMINANCE_VP, 10, '3.3.1：至少 10 分才能啟動');
}

// ---- Woodland Alliance（8.2、8.3、8.4.2、8.6.2）----
// 數字讀自官方派系板圖並經使用者確認；逐格 pin 住，改任何一格都要有人看著圖改。
{
  const A = R.ALLIANCE;
  assert.deepEqual(A.supply, { warriors: 10, bases: 3, sympathy: 10 }, '8.3：10 戰士、3 基地、10 同情標記');
  assert.deepEqual(A.baseSuits, ['fox', 'bunny', 'mouse'], '基地花色各一個（沒有鳥）');
  assert.deepEqual(A.costs, [1, 1, 1, 2, 2, 2, 3, 3, 3, 3], '8.4.2 II：標記上方印的支持者花費，index 0 在最左');
  assert.deepEqual(A.points, [0, 1, 1, 1, 2, 2, 3, 4, 4, 4], '8.4.2 III：拿走該標記後露出來那一格的分數（跟貓咪貴族建築軌道同一個讀法：index = 放之前地圖上已有的標記數；不是 Eyrie 傍晚的最右空格）');
  assert.equal(A.costs.length, A.supply.sympathy); assert.equal(A.points.length, A.supply.sympathy);
  assert.equal(A.stackCap, 5, '8.2.3 I'); assert.equal(A.martialLaw, 3, '8.4.2 II.a'); assert.equal(A.startSupporters, 3, '8.3.4'); assert.equal(A.revoltCost, 2, '8.4.1 II');
  for (let k = 0; k < 10; k++) { assert.equal(R.allianceCost(k), A.costs[k]); assert.equal(R.alliancePoints(k), A.points[k]); }
  assert.deepEqual([0, 1, 2, 3].map(R.allianceDraw), [1, 2, 3, 4], '8.6.2：1 + 在地圖上的基地數（還在基地箱的不算）');
  for (const f of [R.allianceCost, R.alliancePoints]) for (const bad of [-1, 10, 1.5, NaN, '3']) assert.throws(() => f(bad), RangeError);
  for (const bad of [-1, 4, 0.5]) assert.throws(() => R.allianceDraw(bad), RangeError);
}

// ---- Vagabond（9.2、9.3、附錄 E）----
{
  const V = R.VAGABOND, KINDS = Object.keys(R.ITEM_TOTAL);
  // 森林（2.4）：7 個，由 18 條道路 - 12 個空地 + 1（歐拉公式）推出，圍住的空地與相鄰森林由使用者對照實體地圖確認
  assert.equal(Object.keys(R.FOREST_CLEARINGS).length, 18 - 12 + 1, '森林數 = 道路 - 空地 + 1');
  assert.deepEqual(R.FOREST_CLEARINGS, { 1: [1, 2, 5, 10], 2: [1, 9, 10, 12], 3: [2, 6, 10, 11, 12], 4: [3, 7, 11, 12], 5: [3, 6, 11], 6: [4, 9, 12], 7: [4, 7, 8, 12] });
  assert.deepEqual(R.FOREST_ADJ, { 1: [2, 3], 2: [1, 3, 6], 3: [1, 2, 4, 5], 4: [3, 5, 7], 5: [3, 4], 6: [2, 7], 7: [4, 6] }, '相鄰森林（隔一條路）：1~2 1~3 2~3 2~6 3~4 3~5 4~5 4~7 6~7');
  assert.deepEqual(R.CLEARING_FORESTS, { 1: [1, 2], 2: [1, 3], 3: [4, 5], 4: [6, 7], 5: [1], 6: [3, 5], 7: [4, 7], 8: [7], 9: [2, 6], 10: [1, 2, 3], 11: [3, 4, 5], 12: [2, 3, 4, 6, 7] }, '空地 → 森林');
  for (const [f, cs] of Object.entries(R.FOREST_CLEARINGS)) { // 兩個方向一致
    for (const c of cs) assert.ok(R.CLEARING_FORESTS[c].includes(+f), `森林 ${f} 圍住 ${c}，但 ${c} 的森林表沒有 ${f}`);
    for (const g of R.FOREST_ADJ[f]) assert.ok(R.FOREST_ADJ[g].includes(+f), `森林鄰接不對稱 ${f}-${g}`);
    assert.ok(cs.length >= 3, '一圈至少 3 個空地');
    for (const i of cs.keys()) assert.ok(R.MAP[cs[i]].adj.some((n) => cs.includes(n)), `森林 ${f} 圍住的空地 ${cs[i]} 要和同一圈的另一個空地有路相連`);
  }
  for (const [c, fs] of Object.entries(R.CLEARING_FORESTS)) for (const f of fs) assert.ok(R.FOREST_CLEARINGS[f].includes(+c));
  assert.equal(Object.values(R.CLEARING_FORESTS).reduce((n, a) => n + a.length, 0), Object.values(R.FOREST_CLEARINGS).reduce((n, a) => n + a.length, 0), '兩個方向的總邊數相同');
  assert.equal(Object.values(R.FOREST_ADJ).reduce((n, a) => n + a.length, 0) / 2, 9, '9 對相鄰森林');
  // 道具（附錄 B.1.2 共 23 個）：供應區 12 + 廢墟 4（R）+ 角色卡起始道具（S，全部角色的聯集）
  assert.deepEqual(R.ITEM_TOTAL, { boot: 4, sword: 4, bag: 4, hammer: 3, tea: 3, coins: 2, crossbow: 2, torch: 1 });
  assert.equal(Object.values(R.ITEM_TOTAL).reduce((a, b) => a + b, 0), 23);
  const startUnion = {};
  for (const ch of Object.values(V.characters)) for (const k of new Set(ch.items)) startUnion[k] = 1;
  for (const k of KINDS) assert.equal((R.ITEM_SUPPLY[k] || 0) + V.ruinItems.filter((x) => x === k).length + (startUnion[k] || 0), R.ITEM_TOTAL[k], `${k}：供應 + 廢墟 + 起始 = 總數`);
  assert.deepEqual([...V.ruinItems].sort(), ['bag', 'boot', 'hammer', 'sword'], '9.3.4：B、M、H、S 各一個');
  assert.deepEqual(V.trackCap, { tea: 3, coins: 3, bag: 3 }, '9.3.5 I');
  // 角色（附錄 E，對照三張角色卡）
  assert.deepEqual(Object.keys(V.characters), ['thief', 'tinker', 'ranger']);
  assert.deepEqual(V.characters.thief, { name: 'Thief', items: ['boot', 'torch', 'tea', 'sword'], action: 'Steal' });
  assert.deepEqual(V.characters.tinker, { name: 'Tinker', items: ['boot', 'torch', 'bag', 'hammer'], action: 'Day Labor' });
  assert.deepEqual(V.characters.ranger, { name: 'Ranger', items: ['boot', 'torch', 'crossbow', 'sword'], action: 'Hideout' });
  for (const ch of Object.values(V.characters)) { assert.equal(ch.items.length, 4); assert.ok(ch.items.includes('torch') && ch.items.includes('boot')); assert.ok(ch.items.every((k) => KINDS.includes(k))); }
  // 任務牌（15 張，逐張對照牌面）：總數與每花色張數，打錯一個字就會掉
  const Q = R.buildQuests();
  assert.equal(Q.length, 15); assert.deepEqual(Q.map((q) => q.id), [...Q.keys()]);
  assert.deepEqual(count(Q, (q) => q.suit), { bunny: 5, fox: 5, mouse: 5 }, '每花色 5 張');
  assert.deepEqual(count(Q, (q) => q.name), { Errand: 2, Escort: 1, 'Expel Bandits': 2, 'Fend off a Bear': 2, Fundraising: 1, 'Give a Speech': 2, 'Guard Duty': 2, 'Logistics Help': 2, 'Repair a Shed': 1 });
  assert.deepEqual(Q.map((q) => `${q.name}/${q.suit}/${q.items.join('+')}`), [
    'Errand/bunny/tea+boot', 'Errand/fox/tea+boot', 'Escort/mouse/boot+boot', 'Expel Bandits/bunny/sword+sword', 'Expel Bandits/mouse/sword+sword',
    'Fend off a Bear/bunny/torch+crossbow', 'Fend off a Bear/mouse/torch+crossbow', 'Fundraising/fox/tea+coins', 'Give a Speech/bunny/torch+tea', 'Give a Speech/fox/torch+tea',
    'Guard Duty/bunny/torch+sword', 'Guard Duty/mouse/torch+sword', 'Logistics Help/fox/boot+bag', 'Logistics Help/mouse/boot+bag', 'Repair a Shed/fox/torch+hammer']);
  assert.equal(Q.filter((q) => q.items.includes('torch')).length, 7, '火把出現在 7 張任務');
  assert.deepEqual(count(Q.flatMap((q) => q.items), (x) => x), { boot: 6, tea: 5, sword: 6, torch: 7, crossbow: 2, coins: 1, bag: 2, hammer: 1 }, '30 個要求的道具');
  assert.ok(Q.every((q) => q.items.length === 2));
  Q[0].items.push('x'); assert.equal(R.buildQuests()[0].items.length, 2, '每次回傳新物件');
  // 關係軌道（9.2.9）：冷漠 + 3 個升級格，最後是友好；同回合協助 1、2、3 次，得 1、2、2 分；友好後每次協助 2 分
  assert.deepEqual(V.relations, { aids: [1, 2, 3], points: [1, 2, 2], allied: 3, alliedAidVp: 2, hostile: -1 });
  assert.equal(V.relations.aids.length, V.relations.allied);
  assert.deepEqual([V.questsFaceUp, V.refreshBase, V.refreshPerTea, V.itemLimit, V.itemLimitPerBag, V.restRepairs, V.fullRemovalDamage, V.questDraw], [3, 3, 2, 6, 2, 3, 3, 2]);
}

// ---- 其他常數 ----
assert.equal(R.WIN_VP, 30);
assert.equal(R.HAND_LIMIT, 5);
assert.equal(R.START_HAND, 3);
assert.equal(R.MAX_ROLL, 3);

console.log('root-data.test.js: all passed');
