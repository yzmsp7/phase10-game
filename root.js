'use strict';
// Root（Leder Games）規則引擎核心（純邏輯，無 I/O）：棋盤、統治、移動、戰鬥狀態機、製作、牌堆、支配卡、view。介面同 ninja.js（create / act / leave / autoPlay / view）。
// 秋季地圖，2 到 4 人（3 人以上牌堆加入 4 張支配卡，5.1.3）。四個派系登記於 FACTIONS。回合流程（貓咪貴族的鳥鳴/白天/傍晚、飛鷹王朝的詔令/動亂）不在這裡，之後的單元用下面的掛鉤接上來，不必改本檔：
//   ACT[type] = (g, p, a) => {}                      自由動作。只有 g.active 的玩家、且沒有待決定時才會被叫到；要扣行動數就在這裡呼叫 move / startBattle / craft
//   PENDING[kind] = { respond, auto, view, stale?, empty? }  待決定。玩家的回覆動作 type 就是 kind；respond 要先驗證再改狀態（丟錯 = 沒動），act 會在 respond 成功後把它從佇列移除；stale 回傳 true = 排到它時已無意義，settle 直接丟掉（只能看公開資訊）；empty(g, pend, p) 回傳 true = 本人沒有任何合法的非放棄回覆（誘餌，見下）
//   DRIVERS.push((g) => bool)                        pending 清空時輪詢；推進了就回傳 true。核心的戰鬥 driver 排第一，所以戰鬥中不會跑到階段流程
//   FACTIONS[f].init(g, p) / .start(g, p)            建立玩家時 / 開局設定全部完成時
//   FACTIONS[f].setupOrder / .setup(g, p)            5.1.7 設定順序（數字，小的先；貓 1、鷹 2）/ 輪到這一派設定時呼叫：排自己的待決定（回傳值若是字串，會用「；」接在上一步的 log 後面）；沒有待決定就直接換下一派。這一派的最後一個待決定回覆要呼叫 setupDone(g, 這一步的 log)
//   START.push((g) => {})                            開局設定全部完成後（所有 start 之後）呼叫一次；回合骨架在這裡開第一個回合
//   FACTIONS[f].name                                 log 用的派系名（沒有就用鍵）
//   PRIVATE.push('欄位')                             view 不給別人看的玩家欄位（預設只有 hand）
//   FACTIONS[f].guerrilla                            true = 防守時高低骰對調（8.2.2）　.held(p, type)：這種棋子有多少個不在地圖也不在供應區（林地同盟的軍官）
//   FACTIONS[f].removed(g, p, c, gone, by)           p 的棋子 gone（[{type}]）在空地 c 被玩家 by 移除之後呼叫（基地、同情標記的連鎖）　.entered(g, p, c, mover)：別人的戰士移進空地 c 之後，對每個「不是移動者」的玩家呼叫（憤怒）
//   FACTIONS[f].manual                               true = create 隨機補派系時不會抽到他，只有玩家明確指定才會出現（還沒開放給 2 人局的派系）
//   神秘遊俠的掛鉤（9.2）：他的指示物不是戰士，所以這些都是選用的，沒定義就走原本的路徑，別的派系完全不變
//   FACTIONS[f].pawn(p, c)                           p 的指示物（不是戰士）在不在空地 c：算「在空地裡」，可發動戰鬥、可被選為戰鬥對象（4.3、9.2.2）
//   FACTIONS[f].cap(g, p, b)                         戰鬥中 p 的最大擲骰命中（預設 = 空地裡的戰士數）；0 同時代表毫無防備（4.3.2 III、9.2.4）
//   FACTIONS[f].hits = { ask(g, p, b, n), apply(g, p, b) }  受擊方式不是移除戰士與建築（9.2.7 損壞道具）：ask 在需要選擇時自己排待決定，apply 結算並回傳 { warriors, pieces, log? }
//   FACTIONS[f].dealt(g, p, q, c, r)                 p 在空地 c 移除了 q 的棋子 r = { warriors, pieces } 之後呼叫（strike 是唯一出口）　.swept(g, p, c)：「移除空地裡所有敵方棋子」波及 p（9.2.2 I）　.battleEnd(g, p, b)　.gain(g, p, item)：製作的道具放哪（預設進製作道具箱 p.items）
// 例：R.ACT.march = (g, p, a) => R.move(g, p.id, a.from, a.to, a.n);
//     R.PENDING['decree-resolve'] = { respond(g, pend, p, a) { /* 驗證 */ }, auto: (g, pend, p) => ({ type: 'decree-resolve', ... }), view: (g, pend, p) => ({ options: [...] }) };
//     R.DRIVERS.push((g) => { if (g.phase !== 'birdsong' || g.step) return false; /* 自動做鳥鳴 */ g.phase = 'daylight'; return true; });
//     const init = R.FACTIONS.eyrie.init; R.FACTIONS.eyrie.init = (g, p) => { init(g, p); p.decree = []; };   // init 已經用來設 leader，包起來不要蓋掉
//     R.PRIVATE.push('supporters');
// 約定：g.turn 是座位 index（server.js 用 g.players[g.turn].id）；g.active 是回合玩家的座位 index；pending[0] 是唯一能被回答的決定；棋子供應量由 board 現算，不存。
// 暗中資訊（1.2.1 手牌只有張數是公開的）：伏擊、反制、野戰醫院「每次都問」，要不要問只看公開資訊（攻擊方有沒有 Scouting Party、有沒有真的打出伏擊、要塞還在不在、有沒有貓咪貴族戰士被移除），不看手牌。
//   沒有可打的牌時，這題是「誘餌」：pending 的公開部分仍只有 { who, kind }（含 inBattle），empty: true 只出現在本人那份 view。放棄不寫 log、不動任何狀態，所以旁人在 view / log / 棄牌堆 / seq / turnNo 上分不出誘餌和真問題。
//   給 server 計時用的 API：decoy(g) = 目前的第一個待決定是誘餌；DECOY_MS = [最短, 最長] 毫秒（預設 900..4500，貼近真人思考時間，可改）。
//   server 遇到 decoy(g)：等 DECOY_MS 之間的隨機延遲再呼叫 autoPlay(g, pid)，auto 對誘餌的回覆就是放棄。真人也一樣：真人秒按放棄就洩漏了「他手上沒牌」，所以 PENDING[kind].empty 有定義的種類（可能是誘餌的種類），不論這次是真是假，owner 的任何回覆都要等到同一個隨機時間點才處理。
//   核心不含計時器、Date、I/O，延遲由 server 抽。decoy(g) 的結果不能放進給別人的廣播（只有本人那份 view 有 empty）。
//   之後的單元新增「是否出現取決於手牌」的 PENDING 時，也要每次都問、用 stale 只看公開資訊、用 empty 標誘餌，不然會重新洩漏。
// 支配卡（3.3）：手牌裡的支配卡是私有的；啟動後放在 p.dominance（公開）並設 p.noScore（分數標記被移除，score() 變成不動作）。
//   花掉或棄掉的牌一律走 toDiscard：支配卡進 g.availableDominance（地圖旁的可被拿取區，公開），其他進 g.discard。draw 洗回牌堆的只有 g.discard，可被拿取區不洗回去。
const { randomInt } = require('node:crypto');
const { err, shuffle } = require('./game');
const { MAP, CORNERS, OPPOSITE, openSlots, buildDeck, ITEM_SUPPLY, MARQUISE, EYRIE, ALLIANCE, LEADERS, WIN_VP, HAND_LIMIT, START_HAND, MAX_ROLL } = require('./root-data');

// ---- 小工具 ----
const CLEARINGS = MAP.slice(1).map((c) => c.id);
const EYRIE_START = 6; // 7.3.2：開局棲木所在空地的戰士數
const MAX_PLAYERS = 4;
const BUILDINGS = new Set(['sawmill', 'workshop', 'recruiter', 'roost', 'base']);
const { warriors: mw, ...mrest } = MARQUISE.supply;
// total = 該陣營每種棋子的總量；craft = 製作用的棋子種類（建築或標記，6.2.1 / 7.2.1 / 8.2.1）
const FACTIONS = {
  marquise: { name: '貓咪貴族', setupOrder: 1, setup: (g, p) => { ask(g, p.id, 'setup-keep'); }, total: { warrior: mw, ...mrest }, craft: 'workshop' },
  eyrie: { name: '飛鷹王朝', setupOrder: 2, setup: eyrieSetup, total: { warrior: EYRIE.supply.warriors, roost: EYRIE.supply.roosts }, craft: 'roost', init: (g, p) => { p.leader = null; } },
  // 森林聯盟（8.x）：回合在 root-alliance.js。軍官（officers）是在軍官箱的戰士：不在地圖也不在供應區，所以 held 把它從供應區扣掉。manual：還沒開放給 2 人局，隨機補派系不會抽到
  alliance: { name: '森林聯盟', setupOrder: 3, total: { warrior: ALLIANCE.supply.warriors, base: ALLIANCE.supply.bases, sympathy: ALLIANCE.supply.sympathy }, craft: 'sympathy', guerrilla: true, manual: true, held: (p, type) => (type === 'warrior' ? p.officers : 0), init: (g, p) => { p.supporters = []; p.officers = 0; } },
  // 神秘遊俠（第 9 章）：回合與規則在 root-vagabond.js。沒有戰士、建築、標記（指示物在 p.loc，道具在 p.inv），所以 total 是空的；不走核心的建築製作（craft: null）。manual：只有玩家明確指定才會出現
  vagabond: { name: '神秘遊俠', setupOrder: 4, total: {}, craft: null, manual: true },
};
const PRIVATE = ['hand'];

const log = (g, m) => { g.logNo=(g.logNo ?? g.log.length)+1; g.log.push(m); if (g.log.length > 50) g.log.shift(); };
const byId = (g, pid) => g.players.find((p) => p.id === pid);
const seat = (g, pid) => g.players.findIndex((p) => p.id === pid);
const has = (p, name) => p.persistent.some((c) => c.name === name); // 持續效果是公開的
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色
// 2.1.3 / 3.3.3：花掉或棄掉的牌都走這裡（不要直接 push g.discard）。支配卡不進棄牌堆，改放可被拿取區
const toDiscard = (g, card) => (card.kind === 'dominance' ? g.availableDominance : g.discard).push(card);
const warriors = (g, c, pid) => g.board[c].warriors[pid] || 0;
const piecesAt = (g, c, pid) => [...g.board[c].buildings, ...g.board[c].tokens].filter((x) => x.pid === pid); // 建築在前、標記在後
const keepClearing = (g) => CLEARINGS.find((c) => g.board[c].tokens.some((t) => t.type === 'keep')) ?? null; // 要塞被移除就是 null（6.2.2 永久移出遊戲）

function addW(g, c, pid, d) {
  const w = g.board[c].warriors, n = (w[pid] || 0) + d;
  if (n < 0) throw new Error(`空地 ${c} 的戰士數量不能為負`);
  if (n) w[pid] = n; else delete w[pid];
}
function onBoard(g, pid, type) {
  let n = 0;
  for (const c of CLEARINGS) {
    const cell = g.board[c];
    n += type === 'warrior' ? cell.warriors[pid] || 0 : [...cell.buildings, ...cell.tokens].filter((x) => x.pid === pid && x.type === type).length;
  }
  return n;
}
const supply = (g, pid, type) => { const p = byId(g, pid), f = FACTIONS[p.faction]; return f.total[type] - onBoard(g, pid, type) - (f.held?.(p, type) ?? 0); };

function score(g, pid, n, why) {
  const p = byId(g, pid);
  if (p.noScore) return; // 3.3.1：啟動支配卡就移除了計分標記，不能再得分（也不會被扣分）
  p.vp = Math.max(0, p.vp + n); // 分數不會低於 0
  if (n) log(g, `${p.name} ${n > 0 ? '+' : ''}${n} 分（${why}）`);
}

// 2.1.2：牌堆空了立刻把棄牌堆洗成新牌堆；兩邊都空就抽不到
function draw(g, pid, n = 1) {
  const got = [];
  while (got.length < n) {
    if (!g.deck.length) { if (!g.discard.length) break; g.deck = shuffle(g.discard); g.discard = []; }
    got.push(g.deck.pop());
  }
  byId(g, pid).hand.push(...got);
  return got;
}
function takeCard(p, id) {
  const i = p.hand.findIndex((c) => c.id === id);
  return i < 0 ? null : p.hand.splice(i, 1)[0];
}
const pickCard = (options, id) => (id == null ? null : options.find((x) => x.id === id) ?? err('這張牌現在不能打出')); // null = 放棄

// ---- 待決定佇列 ----
function ask(g, who, kind, extra = {}) {
  const pend = { id: ++g.seq, who, kind, ...extra, ...(g.battle ? { inBattle: true } : {}) };
  g.pending.push(pend);
  return pend;
}
// 手牌超過上限時問玩家要丟哪些（7.6.2 / 6.6）。由回合單元在傍晚呼叫
function discardDownTo(g, pid, n = HAND_LIMIT) {
  if (byId(g, pid).hand.length > n) ask(g, pid, 'discard', { keep: n });
}

// ---- 統治（2.8、7.2.2）----
// 戰士 + 建築最多的人；並列 = 沒人統治，但飛鷹王朝並列最多也算統治（空地不算）
function ruler(g, c) {
  const cell = g.board[c], n = (p) => (cell.warriors[p.id] || 0) + cell.buildings.filter((b) => b.pid === p.id).length;
  const top = Math.max(...g.players.map(n));
  if (top === 0) return null;
  const lead = g.players.filter((p) => n(p) === top);
  if (lead.length === 1) return lead[0].id;
  return lead.find((p) => p.faction === 'eyrie')?.id ?? null;
}

// ---- 放置（6.2.2 要塞空地只有貓咪貴族能放、2.2.3 格位）----
function placeError(g, pid, c, type) {
  const p = byId(g, pid);
  if (!p?.in) return '你不在這局遊戲中';
  if (!MAP[c]) return '空地不存在';
  if (!Object.hasOwn(FACTIONS[p.faction].total, type)) return '你的陣營沒有這種棋子';
  if (type === 'keep') return '要塞標記只能在開局放置';
  if (p.faction !== 'marquise' && keepClearing(g) === c) return '只有貓咪貴族能在要塞所在的空地放置棋子';
  if (supply(g, pid, type) < 1) return '供應區沒有這種棋子了';
  if (BUILDINGS.has(type) && MAP[c].slots - (g.ruins.includes(c) ? 1 : 0) - g.board[c].buildings.length < 1) return '這個空地沒有空格位'; // 廢墟會被神秘遊俠的探索移除，所以看 g.ruins 不看 MAP
  return null;
}
const canPlace = (g, pid, c, type) => !placeError(g, pid, c, type);
// 戰士一次放 n 個，供應不夠就放最多能放的（2.5）。回傳實際放了幾個
function place(g, pid, c, type, n = 1) {
  const bad = placeError(g, pid, c, type);
  if (bad) err(bad);
  if (type === 'warrior') { n = Math.min(n, supply(g, pid, type)); addW(g, c, pid, n); return n; }
  g.board[c][BUILDINGS.has(type) ? 'buildings' : 'tokens'].push({ pid, type });
  return 1;
}
// 依序移除 hits 個棋子：戰士先、再建築與標記（chosen 指定種類，沒指定就取前面的）。回傳 { warriors, pieces }
// 敵方棋子被移除的唯一出口（戰鬥、Favor、起義都走這裡）：by = 動手的玩家 id；有建築或標記被移除就叫受害派系的 removed 掛鉤（基地被拆、同情標記被拆的連鎖，8.2.4 / 8.2.6）
function strike(g, c, pid, hits, chosen, by) {
  const vq = byId(g, pid), custom = FACTIONS[vq.faction].hits;
  if (custom && g.battle?.take?.[pid]) return custom.apply(g, vq, g.battle, hits); // 神秘遊俠的受擊是損壞道具（9.2.7），不是移除棋子；只有戰鬥的結算會走這裡（sweep 對他是 0 個棋子，走下面的原路）
  const cell = g.board[c], w = Math.min(hits, warriors(g, c, pid));
  addW(g, c, pid, -w);
  const gone = [];
  for (const t of chosen ?? piecesAt(g, c, pid).slice(0, hits - w).map((x) => x.type)) {
    for (const list of [cell.buildings, cell.tokens]) {
      const i = list.findIndex((x) => x.pid === pid && x.type === t);
      if (i < 0) continue;
      // craft() uses matching pieces from left to right. Removing the first
      // retires its use and shifts every surviving piece one slot left.
      if (t === FACTIONS[vq.faction].craft) {
        g.crafted = g.crafted.filter(x => {
          if (x.pid !== pid || x.clearing !== c) return true;
          if (!x.index) return false;
          x.index--;
          return true;
        });
      }
      gone.push(...list.splice(i, 1));
      break;
    }
  }
  if (gone.length) { const q = byId(g, pid); FACTIONS[q.faction].removed?.(g, q, c, gone, by); }
  const dealer = by == null ? null : byId(g, by);
  if (dealer && (w || gone.length)) FACTIONS[dealer.faction].dealt?.(g, dealer, byId(g, pid), c, { warriors: w, pieces: gone }); // 9.2.9 III：神秘遊俠移除戰士就讓對方變敵對
  return { warriors: w, pieces: gone };
}
// 移除空地 c 的所有敵方棋子（Favor、森林聯盟的起義）：每個建築或標記給 p 1 分（3.2.1）。回傳被移除的貓咪貴族戰士數：野戰醫院由呼叫端在全部移除完後才問
function sweep(g, c, p, why) {
  let lost = 0;
  for (const q of g.players.filter((x) => x !== p && x.coalition !== p.id && p.coalition !== x.id)) { // 2.7 結盟的人不是敵人（9.2.8）
    const r = strike(g, c, q.id, warriors(g, c, q.id) + piecesAt(g, c, q.id).length, undefined, p.id);
    score(g, p.id, r.pieces.length, why);
    if (q.faction === 'marquise') lost += r.warriors;
    FACTIONS[q.faction].swept?.(g, q, c);
  }
  return lost;
}

// ---- 移動（4.2）----
function moveError(g, pid, from, to, n) {
  if (!byId(g, pid)?.in) return '你不在這局遊戲中';
  if (!MAP[from] || !MAP[to]) return '空地不存在';
  if (!MAP[from].adj.includes(to)) return '只能移到相鄰的空地（河流不是道路）';
  if (!Number.isInteger(n) || n < 1) return '至少要移動 1 個戰士';
  if (warriors(g, from, pid) < n) return '出發的空地沒有這麼多戰士';
  if (ruler(g, from) !== pid && ruler(g, to) !== pid) return '你必須統治出發或目的空地';
  return null;
}
const canMove = (g, pid, from, to, n = 1) => !moveError(g, pid, from, to, n);
function move(g, pid, from, to, n) {
  const bad = moveError(g, pid, from, to, n);
  if (bad) err(bad);
  addW(g, from, pid, -n);
  addW(g, to, pid, n); // 6.2.2：可以移進要塞空地，只有「放置」被禁止
  log(g, `${byId(g, pid).name} 把 ${n} 個戰士從 ${from} 移到 ${to}`);
  for (const q of g.players) if (q.id !== pid && q.in) FACTIONS[q.faction].entered?.(g, q, to, byId(g, pid)); // 8.2.6 憤怒：別人的戰士移進他的同情空地
}
// 神秘遊俠帶著盟友的戰士走（9.2.9 II.b）：不檢查統治（輕盈），戰士是 pid 的、動手搬的是 mover，所以憤怒找 mover（8.2.6 的「他們」是移動的人，1.1.4）
function shift(g, pid, from, to, n, mover) {
  addW(g, from, pid, -n);
  addW(g, to, pid, n); // 6.2.2：可以移進要塞空地，只有「放置」被禁止
  log(g, `${byId(g, mover).name} 帶著 ${byId(g, pid).name} 的 ${n} 個戰士從 ${from} 移到 ${to}`);
  for (const q of g.players) if (q.id !== mover && q.in) FACTIONS[q.faction].entered?.(g, q, to, byId(g, mover));
}

// ---- 戰鬥（4.3）----
// g.battle = { clearing, attacker, defender, step, ambush, foil, roll, hit, armor, take, choice, next, despot }
//   hit[pid] = { rolled, extra } 是 pid「打出去」的命中；armor[pid] = pid 無視受到的擲骰命中；take[pid] = pid 這一輪要承受的命中數
// step 由 battleDriver 在 pending 清空時推進；需要人決定的步驟 ask 之後把 step 指到下一步，回覆只改 g.battle 的欄位
const other = (b, pid) => (pid === b.attacker ? b.defender : b.attacker);
const ambushCards = (g, pid, c) => byId(g, pid).hand.filter((x) => x.kind === 'ambush' && fits(x, MAP[c].suit)); // 鳥伏擊配任何空地
const hospitalCards = (m, c) => m.hand.filter((x) => fits(x, MAP[c].suit));
const die = (g) => (g.forceDice?.length ? g.forceDice.shift() : randomInt(MAX_ROLL + 1)); // forceDice：測試用

const pawn = (g, pid, c) => !!FACTIONS[byId(g, pid).faction].pawn?.(byId(g, pid), c);
// extra = 併進 g.battle 的欄位（神秘遊俠的 ally）
function startBattle(g, aid, c, did, extra) {
  const a = byId(g, aid), d = byId(g, did);
  if (!a?.in || !d?.in) err('玩家不存在');
  if (aid === did) err('不能攻擊自己');
  if (g.battle) err('已經有戰鬥正在進行');
  if (!MAP[c]) err('空地不存在');
  if (!warriors(g, c, aid) && !pawn(g, aid, c)) err('你在那個空地沒有戰士，不能發動戰鬥');
  if (!warriors(g, c, did) && !piecesAt(g, c, did).length && !pawn(g, did, c)) err('防守方在那個空地沒有任何棋子');
  g.battle = { clearing: c, attacker: aid, defender: did, step: 'ambush', ambush: null, foil: null, roll: null, hit: null, armor: {}, take: null, choice: {}, next: null, despot: {}, ...extra };
  log(g, `${a.name} 在空地 ${c} 對 ${d.name} 發動戰鬥`);
  settle(g); // 推到第一個需要人決定的地方（也可能整場自動打完）
}

// 攻擊方可用 Brutal Tactics（+1 命中、防守方得 1 分）；任一方可用 Armorers（無視受到的擲骰命中，沒有命中可擋就不問）；防守方可用 Sappers（+1 命中）
function effectOptions(g, b, pid) {
  const p = byId(g, pid), atk = pid === b.attacker, out = [];
  if (atk && has(p, 'Brutal Tactics')) out.push('Brutal Tactics');
  if (has(p, 'Armorers') && b.hit[other(b, pid)].rolled > 0) out.push('Armorers');
  if (!atk && has(p, 'Sappers')) out.push('Sappers');
  return out;
}
const EFFECT = {
  'Brutal Tactics': (g, b, p) => { b.hit[p.id].extra++; score(g, b.defender, 1, 'Brutal Tactics'); },
  Armorers: (g, b, p) => { discardPersistent(g, p, 'Armorers'); b.armor[p.id] = true; },
  Sappers: (g, b, p) => { discardPersistent(g, p, 'Sappers'); b.hit[p.id].extra++; },
};
function discardPersistent(g, p, name) {
  for (const c of p.persistent.splice(p.persistent.findIndex((x) => x.name === name), 1)) toDiscard(g, c);
}

// 4.3.3：受擊方在「戰士不夠吃、且剩下的建築/標記有不同種類可選」時才有真正的選擇
const needsChoice = (g, c, pid, rem) => {
  const mine = piecesAt(g, c, pid);
  return rem > 0 && rem < mine.length && new Set(mine.map((x) => x.type)).size > 1;
};
function dealHits(g, b, take, next) {
  b.take = Object.fromEntries(Object.entries(take).filter(([, n]) => n > 0));
  b.choice = {}; b.next = next;
  b.step = Object.keys(b.take).length ? 'choose' : next;
}
// 6.2.3：任何情況移除貓咪貴族戰士都能花一張同花色牌送回要塞。每次都問（沒有可花的牌就是誘餌）；只有要塞沒了（公開）才在 settle 被 stale 丟掉
function hospital(g, c, n) {
  const m = g.players.find((p) => p.faction === 'marquise' && p.in);
  if (m && n > 0) ask(g, m.id, 'field-hospital', { clearing: c, n });
}

const STEP = {
  ambush(g, b) { // 4.3.1：Scouting Party（持續效果，公開）讓攻擊方不受伏擊影響；其餘每場都問，不看防守方手牌
    b.step = 'roll';
    if (has(byId(g, b.attacker), 'Scouting Party')) return;
    ask(g, b.defender, 'ambush'); b.step = 'ambushed';
  },
  ambushed(g, b) { // 伏擊有沒有打出是公開的（棄牌堆、view.battle.ambush），打出了就一定問攻擊方，不看他手牌
    if (b.ambush == null) b.step = 'roll';
    else { ask(g, b.attacker, 'foil'); b.step = 'foiled'; }
  },
  foiled(g, b) { b.step = b.foil != null ? 'roll' : 'strike'; },
  strike(g, b) { dealHits(g, b, { [b.attacker]: 2 }, 'struck'); log(g, `${byId(g, b.defender).name} 的伏擊造成 2 個命中`); },
  struck(g, b) { b.step = warriors(g, b.clearing, b.attacker) || pawn(g, b.attacker, b.clearing) ? 'roll' : 'end'; }, // 4.3.1：攻擊方戰士與指示物全沒了就立刻結束（指示物移除不掉）
  roll(g, b) {
    // Interactive tables stop here. No die is sampled until this decision
    // clears, including when a masked ambush answer is validated on a copy.
    b.step = 'throwDice';
    if (g.manualDice) ask(g, b.attacker, 'battle-roll');
  },
  throwDice(g, b) { // 4.3.2：高的給攻擊方、低的給防守方；擲骰命中不超過己方戰士數，額外命中不受限
    const cap = (pid) => FACTIONS[byId(g, pid).faction].cap?.(g, byId(g, pid), b) ?? warriors(g, b.clearing, pid); // 神秘遊俠：最大命中 = 未損壞的劍（9.2.6），0 = 毫無防備（9.2.4）
    const [d1, d2] = [die(g), die(g)], aw = cap(b.attacker), dw = cap(b.defender);
    const atk = byId(g, b.attacker), hi = Math.max(d1, d2), lo = Math.min(d1, d2), inv = FACTIONS[byId(g, b.defender).faction].guerrilla; // 8.2.2：防守方是森林聯盟時，高骰給防守方、低骰給攻擊方
    b.roll = [d1, d2];
    // Public outcome survives battles that resolve entirely between two snapshots.
    g.lastRoll = { id: (g.lastRoll?.id ?? 0) + 1, clearing: b.clearing, attacker: b.attacker, defender: b.defender, dice: b.roll };
    b.hit = {
      [b.attacker]: { rolled: Math.min(inv ? lo : hi, aw), extra: (dw === 0 ? 1 : 0) + (atk.faction === 'eyrie' && atk.leader === 'commander' ? 1 : 0) }, // 4.3.2 III Defenseless、7.8.3 Commander
      [b.defender]: { rolled: Math.min(inv ? hi : lo, dw), extra: 0 },
    };
    b.armor = {};
    log(g, `擲骰 ${d1}、${d2}`);
    b.step = 'effects';
  },
  effects(g, b) {
    b.step = 'resolve';
    for (const pid of [b.attacker, b.defender]) if (effectOptions(g, b, pid).length) ask(g, pid, 'battle-effects');
  },
  resolve(g, b) {
    const take = {};
    for (const pid of [b.attacker, b.defender]) { const h = b.hit[other(b, pid)]; take[pid] = (b.armor[pid] ? 0 : h.rolled) + h.extra; }
    if (g.lastRoll) g.lastRoll.hits = { ...take };
    dealHits(g, b, take, 'end');
  },
  choose(g, b) {
    b.step = 'apply';
    for (const pid of [b.attacker, b.defender]) {
      const q = byId(g, pid), hits = FACTIONS[q.faction].hits;
      if (hits) { if (b.take[pid]) hits.ask(g, q, b, b.take[pid]); continue; } // 神秘遊俠：損壞道具，要不要選自己判斷
      const rem = (b.take[pid] ?? 0) - warriors(g, b.clearing, pid);
      if (needsChoice(g, b.clearing, pid, rem)) ask(g, pid, 'hits', { n: rem });
    }
  },
  apply(g, b) { // 4.3.3：同時結算，之後才算分與野戰醫院
    const c = b.clearing, got = {};
    for (const pid of [b.attacker, b.defender]) if (b.take[pid]) got[pid] = strike(g, c, pid, b.take[pid], b.choice[pid], other(b, pid));
    for (const pid of [b.attacker, b.defender]) {
      const r = got[pid];
      if (!r) continue;
      const dealer = byId(g, other(b, pid)), n = r.pieces.length;
      log(g, r.log ?? `${byId(g, pid).name} 失去 ${r.warriors} 個戰士${n ? `、${n} 個建築或標記（${r.pieces.map((x) => x.type).join('、')}）` : ''}`);
      score(g, dealer.id, n, '移除敵方建築或標記'); // 3.2.1
      if (n && dealer.faction === 'eyrie' && dealer.leader === 'despot' && !b.despot[dealer.id]) { b.despot[dealer.id] = true; score(g, dealer.id, 1, 'Despot'); } // 7.8.4 每場戰鬥一次
    }
    for (const pid of [b.attacker, b.defender]) if (got[pid] && byId(g, pid).faction === 'marquise') hospital(g, c, got[pid].warriors);
    b.step = b.next;
  },
  end(g, b) { for (const pid of [b.attacker, b.defender]) { const q = byId(g, pid); FACTIONS[q.faction].battleEnd?.(g, q, b); } g.battle = null; }, // 9.2.9 II.d 帶盟友打仗，戰鬥結束才算他是否變敵對
};
const battleDriver = (g) => { if (!g.battle) return false; STEP[g.battle.step](g, g.battle); return true; };

// ---- 製作（4.1）----
// 每種牌：check 在動手前驗證（丟錯 = 什麼都沒變）、apply 結算效果並處理牌的去向
const CRAFT = {
  item: {
    check: (g, p, card) => g.itemSupply[card.item] > 0 || err('道具供應區已經沒有這個道具，不能製作'), // 4.1.2
    apply(g, p, card) {
      g.itemSupply[card.item]--; (FACTIONS[p.faction].gain ?? ((g2, q, item) => q.items.push(item)))(g, p, card.item); // 神秘遊俠直接放進背包（9.2.1）
      score(g, p.id, p.faction === 'eyrie' && p.leader !== 'builder' ? EYRIE.disdainVp : card.vp, `製作 ${card.name}`); // 3.2.2；7.2.3 Disdain for Trade、7.8.1 Builder 例外
      toDiscard(g, card);
    },
  },
  persistent: {
    check: (g, p, card) => !has(p, card.name) || err('你已經有一張相同的持續效果了'), // 4.1.4
    apply: (g, p, card) => { p.persistent.push(card); },
  },
  oneshot: { // Favor：移除該花色空地裡所有敵方棋子，每個建築/標記 1 分
    check: () => true,
    apply(g, p, card) {
      toDiscard(g, card);
      const lost = [];
      for (const c of CLEARINGS.filter((x) => MAP[x].suit === card.suit)) { const n = sweep(g, c, p, card.name); if (n) lost.push([c, n]); }
      for (const [c, n] of lost) hospital(g, c, n); // 全部移除完才問，要塞被打掉就不問
    },
  },
};
// clearings = 要啟動的製作點所在空地（同一空地有幾個製作建築就可以重複列幾次）；順序不拘，花色湊得出費用即可，'wild' 費用吃任何花色
function craft(g, pid, cardId, clearings) {
  const p = byId(g, pid);
  if (!p?.in) err('你不在這局遊戲中');
  const card = p.hand.find((c) => c.id === cardId) ?? err('你沒有這張牌');
  if (card.kind === 'ambush') err('伏擊牌不能製作');
  if (card.kind === 'dominance') err('支配卡不能製作'); // 2.1.6
  if (!Array.isArray(clearings) || clearings.length !== card.cost.length) err(`這張牌要啟動 ${card.cost.length} 個製作點`);
  const piece = FACTIONS[p.faction].craft, spent = [];
  for (const c of clearings) {
    const have = g.board[c] ? piecesAt(g, c, pid).filter((x) => x.type === piece).length : 0; // 製作點可以是建築，也可以是標記（森林聯盟的同情標記）
    const used = g.crafted.filter((x) => x.pid === pid && x.clearing === c).length + spent.filter((x) => x.clearing === c).length;
    if (used >= have) err(`空地 ${c} 沒有可啟動的製作點（每個製作點每回合只能用一次）`);
    spent.push({ pid, clearing: c, index: used });
  }
  const need = {}, got = {};
  for (const s of card.cost) if (s !== 'wild') need[s] = (need[s] || 0) + 1;
  for (const c of clearings) got[MAP[c].suit] = (got[MAP[c].suit] || 0) + 1;
  if (!Object.entries(need).every(([s, k]) => (got[s] || 0) >= k)) err('製作點的花色湊不出這張牌的費用'); // 長度已相等，剩下的製作點剛好補 wild
  CRAFT[card.kind].check(g, p, card);
  p.hand.splice(p.hand.indexOf(card), 1);
  g.crafted.push(...spent);
  log(g, `${p.name} 製作了 ${card.name}`);
  CRAFT[card.kind].apply(g, p, card);
}
const resetCrafting = (g, pid) => { g.crafted = g.crafted.filter((x) => x.pid !== pid); };

// ---- 開局設定（5.1.7：照 setupOrder 一派接一派）----
// g.setup = { q: 還沒設定的玩家 id（照 setupOrder 排好）, said: 這一步要寫進 log 的片段 }。待決定清空時由 setupDriver 推進：叫下一派的 setup 排它的待決定，全部做完就開始正式回合
const say = (g, msg) => { g.setup.said.push(msg); };
function eyrieHome(g, p, c) { // 7.3.2：1 個棲木與 6 個戰士
  place(g, p.id, c, 'roost'); place(g, p.id, c, 'warrior', EYRIE_START);
  ask(g, p.id, 'setup-leader');
  return `${p.name} 在空地 ${c} 放下棲木與 ${EYRIE_START} 個戰士`;
}
function eyrieSetup(g, p) { // 在要塞對角的角落；沒有貓咪貴族（沒有要塞）就由玩家選角落
  const kc = keepClearing(g);
  if (kc == null) { ask(g, p.id, 'setup-corner'); return null; }
  return eyrieHome(g, p, OPPOSITE[kc]);
}
function beginGame(g) { // 開局設定完成，進入正式回合（階段流程由回合單元的 START 接手）
  g.phase = 'birdsong'; g.active = Math.max(0, g.players.findIndex((p) => p.in)); // 座位 0 先手；他若已離開就是第一個還在局內的人
  for (const q of g.players) if (q.in) FACTIONS[q.faction].start?.(g, q);
  for (const f of START) f(g);
  const line = g.setup.said.splice(0).join('；');
  log(g, line ? `${line}，遊戲開始` : '遊戲開始');
}
function setupDriver(g) {
  if (g.phase !== 'setup' || g.pending.length) return false;
  while (!g.pending.length) {
    const id = g.setup.q.shift();
    if (id === undefined) { beginGame(g); return true; }
    const p = byId(g, id), more = p.in && FACTIONS[p.faction].setup?.(g, p); // 離開的人不設定
    if (more) say(g, more);
  }
  if (g.setup.said.length) log(g, g.setup.said.splice(0).join('；'));
  return true;
}
// ---- 待決定的回覆 ----
// respond 先驗證再改狀態；auto 回傳一個合法的預設回覆（走 act，所以一樣會被驗證）；view 回傳只給本人看的細節
const PENDING = {
  'setup-keep': { // 6.3.2、6.3.3
    view: () => ({ corners: CORNERS }),
    auto: () => ({ type: 'setup-keep', clearing: CORNERS[0] }),
    respond(g, pend, p, a) {
      if (!CORNERS.includes(a.clearing)) err('要塞要放在四個角落之一');
      g.board[a.clearing].tokens.push({ pid: p.id, type: 'keep' });
      for (const c of CLEARINGS) if (c !== OPPOSITE[a.clearing]) place(g, p.id, c, 'warrior', MARQUISE.setup.garrison);
      ask(g, p.id, 'setup-buildings');
      log(g, `${p.name} 把要塞放在空地 ${a.clearing}，並在其他空地（除了對角 ${OPPOSITE[a.clearing]}）各駐 1 個戰士`);
    },
  },
  'setup-buildings': { // 6.3.4，接著 7.3.2 飛鷹王朝的棲木與戰士
    view: (g) => ({ clearings: [keepClearing(g), ...MAP[keepClearing(g)].adj], types: Object.keys(MARQUISE.setup.buildings) }),
    auto(g) {
      const kc = keepClearing(g), spots = [kc, ...MAP[kc].adj], room = Object.fromEntries(spots.map((c) => [c, openSlots(c)]));
      return { type: 'setup-buildings', placements: Object.keys(MARQUISE.setup.buildings).map((type) => { const clearing = spots.find((c) => room[c] > 0); room[clearing]--; return { type, clearing }; }) };
    },
    respond(g, pend, p, a) {
      const kc = keepClearing(g), ok = [kc, ...MAP[kc].adj], pl = a.placements, types = Object.keys(MARQUISE.setup.buildings), used = {};
      if (!Array.isArray(pl) || pl.length !== types.length || !types.every((t) => pl.filter((x) => x?.type === t).length === 1)) err('要各放 1 個鋸木廠、工坊和招募所');
      for (const { clearing } of pl) {
        if (!ok.includes(clearing)) err('只能放在要塞所在或相鄰的空地');
        used[clearing] = (used[clearing] || 0) + 1;
        if (used[clearing] > openSlots(clearing) - g.board[clearing].buildings.length) err(`空地 ${clearing} 沒有這麼多空格位`);
      }
      for (const { type, clearing } of pl) place(g, p.id, clearing, type);
      say(g, `${p.name} 放好了起始建築`); // 接著由 setupDriver 叫下一派（飛鷹王朝）設定，兩段 log 併成一行
    },
  },
  'setup-corner': { // 7.3.2：貓咪貴族不在局內時，棲木與戰士放在自己選的角落
    view: () => ({ corners: CORNERS }),
    auto: () => ({ type: 'setup-corner', clearing: CORNERS[0] }),
    respond(g, pend, p, a) {
      if (!CORNERS.includes(a.clearing)) err('請選擇四個角落之一');
      say(g, eyrieHome(g, p, a.clearing));
    },
  },
  'setup-leader': { // 7.3.3；牌已在建立時發好（5.1.3）
    view: () => ({ leaders: Object.keys(LEADERS) }),
    auto: () => ({ type: 'setup-leader', leader: Object.keys(LEADERS)[0] }),
    respond(g, pend, p, a) {
      if (!Object.hasOwn(LEADERS, a.leader)) err('請選擇一位領袖');
      p.leader = a.leader;
      say(g, `${p.name} 選擇了領袖 ${LEADERS[a.leader].name}`); // 輪到下一派或全部設定完，由 setupDriver 接手
    },
  },
  ambush: {
    empty: (g, pend, p) => !ambushCards(g, p.id, g.battle.clearing).length,
    view: (g, pend, p) => ({ cards: ambushCards(g, p.id, g.battle.clearing).map((x) => x.id) }),
    auto: () => ({ type: 'ambush', card: null }),
    respond(g, pend, p, a) {
      const b = g.battle, card = pickCard(ambushCards(g, p.id, b.clearing), a.card);
      if (!card) return; // 放棄不寫 log：寫了等於公開「他有可打的伏擊」
      takeCard(p, card.id); toDiscard(g, card); b.ambush = card.id;
      log(g, `${p.name} 打出伏擊`);
    },
  },
  foil: {
    empty: (g, pend, p) => !ambushCards(g, p.id, g.battle.clearing).length,
    view: (g, pend, p) => ({ cards: ambushCards(g, p.id, g.battle.clearing).map((x) => x.id) }),
    auto: () => ({ type: 'foil', card: null }),
    respond(g, pend, p, a) {
      const b = g.battle, card = pickCard(ambushCards(g, p.id, b.clearing), a.card);
      if (!card) return;
      takeCard(p, card.id); toDiscard(g, card); b.foil = card.id;
      log(g, `${p.name} 反制了伏擊`);
    },
  },
  'battle-roll': {
    auto: () => ({ type: 'battle-roll' }),
    respond() {}, // Only the trigger comes from the player. STEP.throwDice owns both values.
  },
  'battle-effects': {
    view: (g, pend, p) => ({ options: effectOptions(g, g.battle, p.id) }),
    auto: () => ({ type: 'battle-effects', use: [] }),
    respond(g, pend, p, a) {
      const b = g.battle, opts = effectOptions(g, b, p.id), use = a.use ?? [];
      if (!Array.isArray(use) || new Set(use).size !== use.length || use.some((n) => !opts.includes(n))) err('這些效果現在不能使用');
      for (const n of opts.filter((x) => use.includes(x))) { EFFECT[n](g, b, p); log(g, `${p.name} 使用 ${n}`); } // 固定先 Brutal 再 Armorers/Sappers，跟玩家填的順序無關
    },
  },
  hits: {
    view: (g, pend, p) => ({ n: pend.n, options: piecesAt(g, g.battle.clearing, p.id).map((x) => x.type) }),
    auto: (g, pend, p) => ({ type: 'hits', pieces: piecesAt(g, g.battle.clearing, p.id).slice(0, pend.n).map((x) => x.type) }),
    respond(g, pend, p, a) {
      const b = g.battle, left = piecesAt(g, b.clearing, p.id).map((x) => x.type), pick = a.pieces;
      if (!Array.isArray(pick) || pick.length !== pend.n) err(`請選擇 ${pend.n} 個要移除的建築或標記`);
      for (const t of pick) { const i = left.indexOf(t); if (i < 0) err('選的棋子不在這個空地'); left.splice(i, 1); }
      b.choice[p.id] = pick;
    },
  },
  'field-hospital': {
    stale: (g) => !keepClearing(g), // 只看公開資訊：要塞還在不在
    empty: (g, pend, p) => !hospitalCards(p, pend.clearing).length,
    view: (g, pend, p) => ({ clearing: pend.clearing, n: pend.n, cards: hospitalCards(p, pend.clearing).map((x) => x.id) }),
    auto: () => ({ type: 'field-hospital', card: null }),
    respond(g, pend, p, a) {
      const card = pickCard(hospitalCards(p, pend.clearing), a.card), kc = keepClearing(g);
      if (!card) return;
      if (!kc) err('要塞已經被移除，野戰醫院失效');
      takeCard(p, card.id); toDiscard(g, card);
      const n = place(g, p.id, kc, 'warrior', pend.n); // 6.2.2：貓咪貴族在被敵人統治的要塞空地也能放
      log(g, `${p.name} 花一張牌讓 ${n} 個戰士回到要塞（空地 ${kc}）`);
    },
  },
  discard: {
    stale: (g, pend) => byId(g, pend.who).hand.length <= pend.keep,
    view: (g, pend, p) => ({ n: p.hand.length - pend.keep }),
    auto: (g, pend, p) => ({ type: 'discard', cards: p.hand.slice(0, p.hand.length - pend.keep).map((x) => x.id) }),
    respond(g, pend, p, a) {
      const n = p.hand.length - pend.keep, ids = a.cards;
      if (!Array.isArray(ids) || ids.length !== n || new Set(ids).size !== n || ids.some((id) => !p.hand.some((c) => c.id === id))) err(`請選擇 ${n} 張要棄掉的牌`);
      for (const id of ids) toDiscard(g, takeCard(p, id));
      log(g, `${p.name} 棄了 ${n} 張牌`);
    },
  },
};

// 自由動作：核心不登記任何一個。移動、戰鬥、製作都要看階段與行動數，由回合單元包一層再掛進來
const ACT = {};
// 每次 pending 清空後輪詢；核心只有戰鬥。回合單元 push 自己的 driver
const DRIVERS = [battleDriver, setupDriver];
const START = []; // 開局設定全部完成後呼叫一次 (g) => {}

// 3.1：到 30 分立刻獲勝；同時到的人，輪到回合的人贏
function win(g, pid, msg) { g.status = 'over'; g.winners = [pid, ...g.players.filter((q) => q.coalition === pid).map((q) => q.id)]; g.pending = []; g.battle = null; log(g, msg); } // 9.2.8 神秘遊俠結盟的對象贏了，他也贏
function checkWin(g) {
  if (g.status !== 'play') return;
  const top = g.players.filter((p) => p.in && p.vp >= WIN_VP);
  if (!top.length) return;
  const w = top.find((p) => seat(g, p.id) === g.active) ?? top[0];
  win(g, w.id, `${w.name} 達到 ${w.vp} 分，獲勝`);
}

// 把能自動前進的推到底，停在需要人決定的地方；之後重算 g.turn / g.turnNo
function settle(g) {
  checkWin(g);
  for (let guard = 0; g.status === 'play'; guard++) {
    while (g.pending.length && PENDING[g.pending[0].kind].stale?.(g, g.pending[0])) g.pending.shift(); // 排隊期間已經沒有選項的決定（例如野戰醫院的牌被前一個用掉）直接丟掉
    if (g.pending.length || !DRIVERS.some((d) => d(g))) break;
    if (guard > 1000) throw new Error('settle 迴圈沒有收斂');
    checkWin(g);
  }
  const head = g.pending[0];
  if (g.status === 'play') g.turn = head ? seat(g, head.who) : g.active;
  const sig = [g.turn, head?.id ?? 0, g.active, g.phase].join(); // 換人、換決定、換階段都重設倒數
  if (sig !== g.sig) { g.sig = sig; g.turnNo++; }
}

// ---- 建立 ----
// players[i] = { id, name, faction? }；座位照陣列順序（誰先手由 server 的排位子決定，5.1.1）。派系沒指定的從還沒被選的隨機補
function create(players) {
  if (!Array.isArray(players) || players.length < 2) err('至少要 2 位玩家');
  if (players.length > MAX_PLAYERS) err(`最多 ${MAX_PLAYERS} 位玩家`);
  const want = players.map((p) => p.faction || null), keys = Object.keys(FACTIONS).filter((f) => !FACTIONS[f].manual), taken = want.filter(Boolean); // manual 的派系不在隨機補位的名單裡
  if (taken.some((f) => !Object.hasOwn(FACTIONS, f))) err('未知的陣營');
  if (new Set(taken).size < taken.length) err('玩家要選不同的陣營');
  const free = shuffle(keys.filter((f) => !taken.includes(f)));
  if (free.length < want.length - taken.length) err(`陣營不夠分：${players.length} 位玩家，但只有 ${keys.length} 個陣營`);
  const facs = want.map((f) => f ?? free.pop());
  const g = {
    status: 'play', phase: 'setup', active: 0, turn: 0, turnNo: 0, sig: '', seq: 0, winners: null, log: [],
    players: players.map(({ id, name }, i) => ({ id, name, faction: facs[i], vp: 0, hand: [], persistent: [], items: [], in: true, dominance: null, noScore: false })),
    board: Object.fromEntries(CLEARINGS.map((c) => [c, { warriors: {}, buildings: [], tokens: [] }])),
    deck: shuffle(buildDeck({ dominance: players.length >= 3 })), discard: [], availableDominance: [], itemSupply: { ...ITEM_SUPPLY }, // 5.1.3 發牌（2 人局移除支配卡）、5.1.4 廢墟（地圖資料已含）、5.1.5 道具供應
    pending: [], battle: null, crafted: [], ruins: CLEARINGS.filter((c) => MAP[c].ruin), // 廢墟會被神秘遊俠移除，所以狀態在 g 不在 MAP
    setup: { q: setupSeats(facs).map((i) => players[i].id), said: [] },
  };
  for (const p of g.players) { draw(g, p.id, START_HAND); FACTIONS[p.faction].init?.(g, p); }
  log(g, `遊戲建立：${g.players.map((p) => `${p.name}（${FACTIONS[p.faction].name ?? p.faction}）`).join('、')}`);
  settle(g); // setupDriver 從 setupOrder 最小的一派開始（5.1.7 設定順序：貓咪貴族 A、飛鷹王朝 B…）
  return g;
}
const setupSeats = (facs) => facs.map((f, i) => i).sort((a, b) => (FACTIONS[facs[a]].setupOrder ?? 99) - (FACTIONS[facs[b]].setupOrder ?? 99)); // 座位 index，照 5.1.7 設定順序排；同序（不該有）保持座位順序

function act(g, pid, a) {
  const p = byId(g, pid);
  if (!p?.in) err('你不在這局遊戲中');
  if (g.status !== 'play') err('遊戲不在進行中');
  const head = g.pending[0];
  if (head) {
    if (head.who !== pid) err('還沒輪到你');
    if (a?.type !== head.kind) err('現在要先回應待決定的事');
    PENDING[head.kind].respond(g, head, p, a);
    g.pending.splice(g.pending.indexOf(head), 1);
  } else {
    if (seat(g, pid) !== g.active) err('還沒輪到你');
    if (!Object.hasOwn(ACT, a?.type)) err('未知的動作');
    ACT[a.type](g, p, a);
  }
  settle(g);
}

// 中途退出：丟掉他的待決定（設定中途離開 = 他那一派不再設定，setupDriver 跳過他）；戰鬥的參與者走了就中止戰鬥。回傳剩下人數，不足 2 人由 server 關房
function leave(g, pid) {
  const p = byId(g, pid), left = () => g.players.filter((q) => q.in).length;
  if (!p?.in) return left();
  p.in = false;
  log(g, `${p.name} 離開了遊戲`);
  g.pending = g.pending.filter((x) => x.who !== pid);
  if (g.battle && (g.battle.attacker === pid || g.battle.defender === pid)) { g.battle = null; g.pending = g.pending.filter((x) => !x.inBattle); }
  if (left() > 1 && g.status === 'play') settle(g); // 回合玩家離開時，回合骨架的 driver 會交棒給下一位還在局內的人；他的棋子與手牌留著（規則書沒說離開怎麼辦）。剩 1 人由 server 關房
  return left();
}

// 目前的第一個待決定是誘餌（本人沒有任何合法的非放棄回覆）。server 用它決定要不要延遲代答，見檔頭
const DECOY_MS = [900, 4500];
function decoy(g) {
  const head = g.status === 'play' && g.pending[0];
  return !!head && !!PENDING[head.kind].empty?.(g, head, byId(g, head.who));
}

// 超時代打：只回答目前的待決定（放棄伏擊/反制/醫院/效果，其餘選第一個合法選項）。階段層級的預設（結束回合）是回合單元的事；沒有待決定就什麼都不做
function autoPlay(g, pid) {
  const head = g.pending[0];
  if (g.status !== 'play' || !head || head.who !== pid) return;
  act(g, pid, PENDING[head.kind].auto(g, head, byId(g, pid)));
}

// ---- view ----
// 自己的手牌完整，別人只有張數（1.2.1）；待決定只有第一個，細節只給本人；打出的伏擊已在棄牌堆（公開）
const pub = (p) => ({ ...Object.fromEntries(Object.entries(p).filter(([k]) => !PRIVATE.includes(k))), handCount: p.hand.length });
function view(g, pid) {
  const me = byId(g, pid), head = g.pending[0], b = g.battle;
  const own = head?.who === pid ? { ...PENDING[head.kind].view?.(g, head, me), ...(decoy(g) ? { empty: true } : {}) } : {}; // empty 只有本人看得到
  return {
    status: g.status, winners: g.winners, phase: g.phase, me: pid,
    active: g.players[g.active].id, turn: g.players[g.turn].id,
    players: g.players.map(pub),
    hand: me ? [...me.hand] : [],
    board: g.board, ruins: [...g.ruins],
    supply: Object.fromEntries(g.players.map((p) => [p.id, Object.fromEntries(Object.keys(FACTIONS[p.faction].total).map((t) => [t, supply(g, p.id, t)]))])),
    itemSupply: g.itemSupply, deck: g.deck.length, discard: g.discard, availableDominance: g.availableDominance, log: g.log.slice(-30), logNo: g.logNo ?? g.log.length,
    pending: head ? { who: head.who, kind: head.kind, ...own } : null,
    battle: b && { clearing: b.clearing, attacker: b.attacker, defender: b.defender, ambush: b.ambush, foil: b.foil, roll: b.roll },
  };
}

module.exports = {
  create, act, leave, autoPlay, view, settle, decoy, DECOY_MS, log,
  ruler, canMove, move, canPlace, place, supply, keepClearing,
  startBattle, craft, resetCrafting, draw, discardDownTo, score, ask, toDiscard, win, sweep, hospital, shift, strike, CRAFT,
  ACT, PENDING, DRIVERS, START, FACTIONS, PRIVATE,
};
