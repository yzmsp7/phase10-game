'use strict';
// Root（Leder Games）靜態資料：Autumn 地圖、50 張牌組、Marquise de Cat、Eyrie Dynasties、Woodland Alliance 與 Vagabond 陣營板。純資料 + 小工具，無 I/O、無亂數。
// 數字來自官方圖與牌庫；沒給的東西一律不補（骰面分佈、道具牌 text 等）。

// ---- 地圖（Autumn，12 個空地）----
// [id, 花色, 格位數, 相鄰空地]。河流不是道路，只標哪些空地在河線上。
const RAW = [
  [1, 'fox', 1, [5, 9, 10]],
  [2, 'mouse', 2, [5, 6, 10]],
  [3, 'bunny', 1, [6, 7, 11]],
  [4, 'bunny', 1, [8, 9, 12]],
  [5, 'bunny', 2, [1, 2]],
  [6, 'fox', 2, [2, 3, 11]],
  [7, 'mouse', 2, [3, 8, 12]],
  [8, 'fox', 2, [4, 7]],
  [9, 'mouse', 2, [1, 4, 12]],
  [10, 'bunny', 2, [1, 2, 12]],
  [11, 'mouse', 3, [3, 6, 12]],
  [12, 'fox', 2, [4, 7, 9, 10, 11]],
];
const RUINS = [6, 10, 11, 12]; // 廢墟各佔一個格位
const RIVER = [5, 10, 11, 7, 4]; // 河線順序
const CORNERS = [1, 2, 3, 4]; // 左上、右上、右下、左下
const OPPOSITE = { 1: 3, 2: 4, 3: 1, 4: 2 };
const MAP = [null, ...RAW.map(([id, suit, slots, adj]) => ({ id, suit, slots, adj, ruin: RUINS.includes(id), river: RIVER.includes(id) }))]; // MAP[id]，0 號不用
const openSlots = (id) => MAP[id].slots - (MAP[id].ruin ? 1 : 0); // 開局可蓋的格位 = 格位 - 廢墟

// ---- 牌組（50 張，不含 dominance；3 人以上用 buildDeck({ dominance: true }) 加上 4 張支配卡，共 54 張，5.1.3）----
const ITEM_VP = { tea: 2, bag: 1, boot: 1, hammer: 2, sword: 2, crossbow: 1, coins: 3 };
const ITEM_SUPPLY = { tea: 2, bag: 2, boot: 2, hammer: 1, sword: 2, crossbow: 1, coins: 2 }; // 共 12 個
const F = 'fox', B = 'bunny', M = 'mouse';
// [名稱, {花色: 張數}, 種類, 製作費, 道具種類或效果文字]
const DEFS = [
  ['Root Tea', { fox: 1, bunny: 1, mouse: 1 }, 'item', [M], 'tea'],
  ['Travel Gear', { fox: 1, mouse: 1 }, 'item', [B], 'boot'],
  ['A Visit to Friends', { bunny: 1 }, 'item', [B], 'boot'],
  ['Woodland Runners', { bird: 1 }, 'item', [B], 'boot'],
  ['Gently Used Knapsack', { fox: 1 }, 'item', [M], 'bag'],
  ["Smuggler's Trail", { bunny: 1 }, 'item', [M], 'bag'],
  ['Mouse-in-a-Sack', { mouse: 1 }, 'item', [M], 'bag'],
  ['Birdy Bindle', { bird: 1 }, 'item', [M], 'bag'],
  ['Anvil', { fox: 1 }, 'item', [F], 'hammer'],
  ['Foxfolk Steel', { fox: 1 }, 'item', [F, F], 'sword'],
  ['Sword', { mouse: 1 }, 'item', [F, F], 'sword'],
  ['Arms Trader', { bird: 1 }, 'item', [F, F], 'sword'],
  ['Crossbow', { mouse: 1, bird: 1 }, 'item', [F], 'crossbow'],
  ['Protection Racket', { fox: 1 }, 'item', [B, B], 'coins'],
  ['Bake Sale', { bunny: 1 }, 'item', [B, B], 'coins'],
  ['Investments', { mouse: 1 }, 'item', [B, B], 'coins'],
  ['Brutal Tactics', { bird: 2 }, 'persistent', [F, F], 'In battle as attacker, may deal an extra hit, but defender scores one point.'],
  ['Tax Collector', { fox: 3 }, 'persistent', [F, B, M], 'Once in Daylight, you may remove a warrior of your faction from a clearing on the map to draw one card.'],
  ['Cobbler', { bunny: 2 }, 'persistent', [B, B], 'At start of Evening, may take a move.'],
  ['Command Warren', { bunny: 2 }, 'persistent', [B, B], 'At start of Daylight, may initiate a battle.'],
  ['Better Burrow Bank', { bunny: 2 }, 'persistent', [B, B], 'At start of Birdsong, you may draw one card. If you do, choose an enemy to draw one card.'],
  ['Stand and Deliver!', { fox: 2 }, 'persistent', [M, M, M], 'Once in Birdsong, you may take a random card from an enemy. If you do, they score one point.'],
  ['Codebreakers', { mouse: 2 }, 'persistent', [M], 'Once in Daylight, may look at another player\'s hand.'],
  ['Scouting Party', { mouse: 2 }, 'persistent', [M, M], 'As attacker in battle, you are not affected by ambush cards.'],
  ['Armorers', { bird: 2 }, 'persistent', [F], 'In battle, may discard this to ignore all rolled hits taken.'],
  ['Sappers', { bird: 2 }, 'persistent', [M], 'In battle as defender, may discard this to deal an extra hit.'],
  ['Royal Claim', { bird: 1 }, 'persistent', ['wild', 'wild', 'wild', 'wild'], 'In Birdsong, may discard this to score one point per clearing you rule.'],
  ['Favor of the Foxes', { fox: 1 }, 'oneshot', [F, F, F], 'Remove all enemy pieces in fox clearings, then discard.'],
  ['Favor of the Rabbits', { bunny: 1 }, 'oneshot', [B, B, B], 'Remove all enemy pieces in bunny clearings, then discard.'],
  ['Favor of the Mice', { mouse: 1 }, 'oneshot', [M, M, M], 'Remove all enemy pieces in mouse clearings, then discard.'],
  ['Ambush', { fox: 1, bunny: 1, mouse: 1, bird: 2 }, 'ambush', [], 'At start of battle, defender may play to deal two immediate hits, then discard. Cancel if attacker plays matching ambush.'], // 不可製作
];

// 支配卡（2.1.6、3.3）：狐、兔、鼠、鳥各 1 張。id 接在 Loyal Vizier（50、51，root-eyrie.js）後面，所以是 52..55。不能製作（cost 空）
const DOMINANCE_ID = 52;
const DOMINANCE_SUITS = ['fox', 'bunny', 'mouse', 'bird'];
const dominanceText = (suit) => `You win the game if you rule ${suit === 'bird' ? 'two opposite corners' : `three ${suit} clearings`} at the start of your Birdsong.`;

// 依表順序展開，id = 0..49；不洗牌（洗牌留給引擎）。每次回傳新物件，改它不會污染資料表。{ dominance: true } 另外附上 4 張支配卡（id 52..55，放在最後）
function buildDeck({ dominance = false } = {}) {
  const deck = DEFS.flatMap(([name, suits, kind, cost, extra]) =>
    Object.entries(suits).flatMap(([suit, copies]) =>
      Array.from({ length: copies }, () => ({
        name, suit, kind, cost: [...cost],
        ...(kind === 'item' ? { item: extra, vp: ITEM_VP[extra] } : { text: extra }),
      })))).map((c, id) => ({ id, ...c }));
  if (dominance) deck.push(...DOMINANCE_SUITS.map((suit, i) => ({ id: DOMINANCE_ID + i, name: 'Dominance', suit, kind: 'dominance', cost: [], text: dominanceText(suit) })));
  return deck;
}

// ---- 共用常數 ----
const WIN_VP = 30;
const DOMINANCE_VP = 10; // 3.3.1：分數至少 10 才能啟動支配卡
const HAND_LIMIT = 5;
const START_HAND = 3;
const MAX_ROLL = 3; // ponytail: 使用者說骰子是「12 面、值 0~3」，照每個值 3 面推定 = 均勻 0..3（引擎擲骰 = randomInt(0, 4)）；面值若不均勻就改這裡

const upTo = (n, max) => { if (!Number.isInteger(n) || n < 0 || n > max) throw new RangeError(`${n} 超出 0..${max}`); return n; };
// 加抽圖示在第 k 格（index），那格被拿走（uncovered）後才生效：taken >= k+1
const bonus = (spaces, taken) => 1 + spaces.filter((k) => taken >= k + 1).length;

// ---- Marquise de Cat ----
// 建築軌道各 6 格（index 0 從左），蓋最左邊剩下的一棟。costs = 花費木頭，三種建築共用；points = 蓋下時得分（被翻開那格的值）。
// 招募所（recruiter）的加抽在 index 2、4（Player Aid：spot #3 and #5）。
const MARQUISE = {
  supply: { warriors: 25, wood: 8, sawmill: 6, workshop: 6, recruiter: 6, keep: 1 },
  costs: [0, 1, 2, 3, 3, 4],
  points: { sawmill: [0, 1, 2, 3, 4, 5], workshop: [0, 2, 2, 3, 4, 5], recruiter: [0, 1, 2, 3, 3, 4] },
  drawSpaces: [2, 4],
  // 開局設定（之後的里程碑才實作）：keep 放任一角落；除了 keep 對角那個角落，每個空地駐 1 兵（11 兵）；鋸木廠、工坊、招募所各 1 放在 keep 或相鄰空地
  setup: { garrison: 1, skipOpposite: true, buildings: { sawmill: 1, workshop: 1, recruiter: 1 } },
  actions: 3, // 白天基本行動數
  birdBonus: 1, // 每花一張鳥牌 +1 行動
};
// 傍晚抽牌 = 1 + 已翻開的加抽格；taken = 已蓋到地圖上的招募所數（0..6）
const marquiseDraw = (taken) => bonus(MARQUISE.drawSpaces, upTo(taken, 6));
MARQUISE.marquiseDraw = marquiseDraw;

// ---- Eyrie Dynasties ----
// 棲木軌道 7 格；開局 1 棲木在地圖上、6 在軌道。地圖上有 n 個棲木 = 空格 index 0..n-1，傍晚得分 = 最右空格的值 = points[n-1]（n=0 得 0）。
// 加抽在 index 2、5，空了才生效。Player Aid：5 個棲木 = +4。
// 偏移已用派系板 Setup (B) 確認：「Fill your Roosts track with roosts except for the leftmost space」→ 開局最左格（+0）空著，擺棲木從最左拿，所以 n 個在地圖上時最右空格 = index n-1（6 個 +4、7 個 +5）。
const DECREE_ORDER = ['recruit', 'move', 'battle', 'build']; // 由左到右依序執行
// viziers = 該領袖的兩張 Loyal Vizier（鳥牌）放在哪兩欄
const LEADERS = {
  builder: { name: 'Builder', viziers: ['recruit', 'move'], text: 'Ignores Disdain for Trade when crafting.' },
  charismatic: { name: 'Charismatic', viziers: ['recruit', 'battle'], text: 'Recruit places two warriors.' },
  commander: { name: 'Commander', viziers: ['move', 'battle'], text: 'As attacker, deal an extra hit.' },
  despot: { name: 'Despot', viziers: ['move', 'build'], text: 'Score 1 VP if you remove at least one enemy building or token in battle.' },
};
const EYRIE = {
  supply: { warriors: 20, roosts: 7 },
  points: [0, 1, 2, 3, 4, 4, 5],
  drawSpaces: [2, 5],
  disdainVp: 1, // Disdain for Trade：製作道具固定得 1 分（Builder 例外，照牌面）
  turmoilLossPerBird: 1, // Turmoil：命令表上每張鳥牌（含 vizier）扣 1 分，清空命令表（vizier 留下）、換領袖、白天結束
  // Lords of the Forest：戰士+建築數並列最多就算統治；空地不統治
  DECREE_ORDER, LEADERS,
};
const eyrieScore = (n) => (upTo(n, 7) ? EYRIE.points[n - 1] : 0);
const eyrieDraw = (n) => bonus(EYRIE.drawSpaces, upTo(n, 7));
EYRIE.eyrieScore = eyrieScore;
EYRIE.eyrieDraw = eyrieDraw;

// ---- Woodland Alliance ----
// 同情標記軌道 10 格（index 0 從左）。地圖上已有 k 個標記時，下一個是軌道上最左邊剩下的那個 = index k：
// 花費 = 印在它上面的支持者張數 costs[k]；得分 = 拿走它之後露出來那一格的數字 points[k]（它自己蓋住的那格）。這跟侯爵夫人建築軌道（points[type][onMap]）同一個讀法，
// 不是林地王朝傍晚的「最右空格」（那個是 points[n-1]，7.6.1 的字面）：8.4.2 III 與 8.6.1 IV 寫的是「the space uncovered」，也就是剛拿走的那一個。
// 數字讀自官方派系板圖並經使用者確認：花費 1,1,1,2,2,2,3,3,3,3；得分 0,1,1,1,2,2,3,4,4,4。
// 基地不在軌道上：3 個基地（狐、兔、鼠）開局放在基地箱，一個花色一個；每個基地有 1 個加抽圖示，只有基地在地圖上才算（使用者確認）。
const ALLIANCE = {
  supply: { warriors: 10, bases: 3, sympathy: 10 },
  baseSuits: ['fox', 'bunny', 'mouse'],
  costs: [1, 1, 1, 2, 2, 2, 3, 3, 3, 3],
  points: [0, 1, 1, 1, 2, 2, 3, 4, 4, 4],
  stackCap: 5, // 8.2.3 I：地圖上沒有基地時支持者最多 5 張
  martialLaw: 3, // 8.4.2 II.a：另一位玩家在目標空地至少 3 個戰士
  startSupporters: 3, // 8.3.4
  revoltCost: 2, // 8.4.1 II
};
const allianceCost = (k) => ALLIANCE.costs[upTo(k, 9)];
const alliancePoints = (k) => ALLIANCE.points[upTo(k, 9)];
const allianceDraw = (bases) => 1 + upTo(bases, 3); // 8.6.2：抽 1 張，再加每個「在地圖上」的基地 1 張
ALLIANCE.allianceCost = allianceCost;
ALLIANCE.alliancePoints = alliancePoints;
ALLIANCE.allianceDraw = allianceDraw;

// ---- Vagabond（第 9 章與附錄 E，只含基本遊戲的三個角色）----
// 森林（2.4）：Autumn 地圖有 7 個森林，各被一圈空地圍住（18 條道路 - 12 個空地 + 1 = 7，歐拉公式）。圍住的空地與相鄰的森林對照實體地圖，由使用者確認。
const FOREST_CLEARINGS = { 1: [1, 2, 5, 10], 2: [1, 9, 10, 12], 3: [2, 6, 10, 11, 12], 4: [3, 7, 11, 12], 5: [3, 6, 11], 6: [4, 9, 12], 7: [4, 7, 8, 12] };
const FOREST_LINKS = [[1, 2], [1, 3], [2, 3], [2, 6], [3, 4], [3, 5], [4, 5], [4, 7], [6, 7]]; // 2.4.1：只隔一條道路的兩個森林相鄰
const FOREST_ADJ = {}, CLEARING_FORESTS = {};
for (const f of Object.keys(FOREST_CLEARINGS)) FOREST_ADJ[f] = [];
for (const [a, b] of FOREST_LINKS) { FOREST_ADJ[a].push(b); FOREST_ADJ[b].push(a); }
for (const c of MAP.slice(1).map((x) => x.id)) CLEARING_FORESTS[c] = Object.keys(FOREST_CLEARINGS).filter((f) => FOREST_CLEARINGS[f].includes(c)).map(Number);
for (const f of Object.keys(FOREST_ADJ)) FOREST_ADJ[f].sort((a, b) => a - b);

// 道具共 23 個（附錄 B.1.2）；開局供應區只有 12 個（ITEM_SUPPLY），其餘是 4 個廢墟道具（R）與角色卡的起始道具（S）
const ITEM_TOTAL = { boot: 4, sword: 4, bag: 4, hammer: 3, tea: 3, coins: 2, crossbow: 2, torch: 1 };
const QUESTS = [ // [名稱, 花色, 兩個要消耗的道具]；牌面對照過 15 張圖
  ['Errand', 'bunny', ['tea', 'boot']], ['Errand', 'fox', ['tea', 'boot']], ['Escort', 'mouse', ['boot', 'boot']],
  ['Expel Bandits', 'bunny', ['sword', 'sword']], ['Expel Bandits', 'mouse', ['sword', 'sword']],
  ['Fend off a Bear', 'bunny', ['torch', 'crossbow']], ['Fend off a Bear', 'mouse', ['torch', 'crossbow']],
  ['Fundraising', 'fox', ['tea', 'coins']], ['Give a Speech', 'bunny', ['torch', 'tea']], ['Give a Speech', 'fox', ['torch', 'tea']],
  ['Guard Duty', 'bunny', ['torch', 'sword']], ['Guard Duty', 'mouse', ['torch', 'sword']],
  ['Logistics Help', 'fox', ['boot', 'bag']], ['Logistics Help', 'mouse', ['boot', 'bag']], ['Repair a Shed', 'fox', ['torch', 'hammer']],
];
const buildQuests = () => QUESTS.map(([name, suit, items], id) => ({ id, name, suit, items: [...items] })); // 每次回傳新物件，不洗牌
const VAGABOND = {
  trackCap: { tea: 3, coins: 3, bag: 3 }, // 9.3.5 I：T、X、B 各有一條軌道，每條最多 3 個
  ruinItems: ['bag', 'boot', 'hammer', 'sword'], // 9.3.4：標 R 的四個道具
  characters: { // E.1 到 E.3：起始道具（標 S）與特殊動作
    thief: { name: 'Thief', items: ['boot', 'torch', 'tea', 'sword'], action: 'Steal' },
    tinker: { name: 'Tinker', items: ['boot', 'torch', 'bag', 'hammer'], action: 'Day Labor' },
    ranger: { name: 'Ranger', items: ['boot', 'torch', 'crossbow', 'sword'], action: 'Hideout' },
  },
  questsFaceUp: 3, // 9.3.3
  refreshBase: 3, refreshPerTea: 2, // 9.4.1：每個面朝上的茶翻 2 個，再翻 3 個
  itemLimit: 6, itemLimitPerBag: 2, // 9.6.4
  restRepairs: 3, // E.3.2 Hideout
  fullRemovalDamage: 3, // 9.2.2 I
  questDraw: 2, // 9.5.5
  // 9.2.9：關係軌道 = 冷漠（起點）+ 3 個升級格，最後一格是友好；另有獨立的敵對箱。下標 k = 從第 k 格升到第 k+1 格：同一回合要協助幾次、升上去得幾分（使用者對照實體板確認）
  relations: { aids: [1, 2, 3], points: [1, 2, 2], allied: 3, alliedAidVp: 2, hostile: -1 }, // hostile = 關係標記在敵對箱（不在軌道上）的記號值
};

module.exports = {
  MAP, CORNERS, OPPOSITE, RIVER, openSlots,
  ITEM_SUPPLY, ITEM_VP, buildDeck,
  MARQUISE, marquiseDraw, EYRIE, eyrieScore, eyrieDraw, DECREE_ORDER, LEADERS, ALLIANCE, allianceCost, alliancePoints, allianceDraw,
  VAGABOND, FOREST_CLEARINGS, FOREST_ADJ, CLEARING_FORESTS, ITEM_TOTAL, QUESTS, buildQuests,
  WIN_VP, DOMINANCE_VP, DOMINANCE_ID, HAND_LIMIT, START_HAND, MAX_ROLL,
};
