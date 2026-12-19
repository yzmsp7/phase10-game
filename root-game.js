'use strict';
// Root 可玩的引擎入口：回合骨架 + 共用持續效果 + 派系回合的登記處。server 之後 require('./root-game')。
// 它把一切裝進 root.js 的 module 物件（掛鉤 + 包過的 view / autoPlay）並原樣匯出，所以 create / act / leave / autoPlay / view 的介面不變。
// 貓咪貴族的回合在 root-marquise.js，飛鷹王朝的在 root-eyrie.js，森林聯盟的在 root-alliance.js，神秘遊俠的在 root-vagabond.js。
//
// ---- 回合狀態 ----
// g.phase = 'birdsong' | 'daylight' | 'evening'；g.active = 回合玩家的座位 index（每個傍晚後換下一位還在局內的人，換人時 turnNo 一定遞增）。
// g.ts = 這位玩家這一回合的暫時狀態，每回合重建：{ seat, step, once, ...派系欄位 }，全公開（view.ts）、不放祕密。祕密放本人的 player 物件（Codebreakers 的 p.peek）。
// 另一份每回合狀態是核心的 g.crafted，回合開始時用 R.resetCrafting 清掉。
// view：核心的 view.turn 是「現在要做決定的人 id」（server 與前端靠它），保留不動；回合資訊在 view.ts = { phase, ...g.ts }，自己的 Codebreakers 結果在 view.peek（別人看不到）。
// 每個成功的自由動作都會 turnNo++，server 的倒數就是每個動作重算，不會整個白天只有一份時間。
//
// ---- 階段流水線（g.ts.step）----
//   birdsong: bank → enter → free    bank = 支配卡勝利檢查（3.3.1，鳥歌一開始、任何效果之前），再排 Better Burrow Bank 的待決定；enter = 派系的 enter.birdsong（可再排待決定）；free = 選用的自由動作，沒有可用的就自動進白天
//   daylight: warren → enter → play  warren = Command Warren 的待決定；進 enter 時 step 先設成 'play'，派系的 enter.daylight 可以把它改成自己的 step（例如 'craft'）；之後等玩家 end-phase
//   evening:  cobbler → enter → discard → end   全自動，只停在待決定：Cobbler、派系 enter.evening 排的、棄牌到 5 張；end 換下一位
// 骨架保留的 step 名：bank enter free warren play cobbler discard end。派系自己的 step 用別的名字，由它的 drive 推進。
//
// ---- 派系接口（同一個 faction 登記兩次 = 後者覆蓋前者）----
//   T.turn(faction, {
//     ts?: (g, p) => ({...})                     回合開始時併進 g.ts 的派系欄位
//     enter?: { birdsong?, daylight?, evening? }(g, p)   進入該階段（共用的開頭效果之後）時呼叫一次，可以 R.ask 待決定。evening 只做派系自己的（抽牌／得分），棄牌由骨架接著做
//     drive?: (g, p) => bool                     pending 清空、而 ts.step 是派系自己的 step 時輪詢，推進了就回傳 true。做完用 T.endPhase(g) 交棒（鳥鳴改回 g.ts.step = 'free' 讓骨架接）
//     auto?: (g, p) => bool                      超時代打：沒有待決定又輪到他時先問這個，做了事就回傳 true；沒回傳 true 就用 end-phase，被拒絕就強制進下一階段（保證計時器推得動）
//   })
//   T.act(name, { phase, steps?, faction? }, (g, p, a) => {})   登記自由動作。phase 可為陣列；steps = 允許的 g.ts.step；faction 省略 = 兩派共用，同名動作各派可各登記一個
//   T.endPhase(g)　T.begin(g, seat)　T.enter(g, phase)　T.idle = 能 end-phase 的 step 集合　T.turns = 登記表
//   小工具：T.CL T.byId T.enemies T.foesAt T.has T.log T.onMap(g, pid, type) T.clearing(c)（玩家送來的空地編號先過它，不是整數或不存在就丟使用者錯誤）
//   選對象（3 人以上）：動作多一個選填欄位 target（對方玩家 id）。T.pickTarget(given, cands)：只有一個合法對象可省略，多個沒給就丟「請選擇對象」，給了要在名單內；T.targetWhy 是同一套判斷回傳字串（給 why 這類不丟錯的地方用）。
//     名單 cands 只准用公開資訊算（誰還在局內、手牌張數、棋盤），不准看對手手牌內容：T.enemies = 還在局內的敵人、T.foesAt(g, pid, c) = 戰鬥的合法對象（空地有你的戰士、且他有棋子）、T.battleTarget(g, p, c, given) = 戰鬥動作用的完整版。
//   共用動作：end-phase、activate-dominance（3.3.1）、take-dominance（3.3.4），都不佔行動數
// 例（一個迷你派系；真的範本看 root-marquise.js / root-eyrie.js。跨回合保留的狀態放玩家物件 p.xxx，不要放 g.ts，g.ts 每回合重建）：
//   exports.install = (R, T) => {
//     T.turn('eyrie', {
//       ts: () => ({ done: [] }),
//       enter: { birdsong: (g, p) => { g.ts.step = 'decree-add'; }, daylight: (g, p) => { g.ts.step = 'decree'; }, evening: (g, p) => { /* 7.6.1 得分、7.6.2 抽牌 */ } },
//       drive: (g, p) => { if (g.ts.step !== 'decree') return false; /* 逐張 R.ask(g, p.id, 'decree-resolve') */ T.endPhase(g); return true; },
//     });
//     T.act('decree-add', { phase: 'birdsong', steps: ['decree-add'], faction: 'eyrie' }, (g, p, a) => { /* 7.4.2 */ g.ts.step = 'free'; });
//     T.act('craft', { phase: 'daylight', steps: ['decree'], faction: 'eyrie' }, (g, p, a) => R.craft(g, p.id, a.card, a.clearings));
//     R.PENDING['decree-resolve'] = { respond() {}, auto: () => ({ type: 'decree-resolve' }) };
//   };
//
const { randomInt } = require('node:crypto');
const R = require('./root');
const D = require('./root-data');
const { err } = require('./game');

const CL = D.MAP.slice(1).map((c) => c.id);
const PHASE_NAME = { birdsong: '鳥鳴', daylight: '白天', evening: '傍晚' };
const FIRST = { birdsong: 'bank', daylight: 'warren', evening: 'cobbler' };

const byId = (g, pid) => g.players.find((p) => p.id === pid);
const enemies = (g, pid) => g.players.filter((q) => q.id !== pid && q.in); // 離開的人不再是合法對象
const foe = (g, pid) => (q) => q.coalition !== pid && byId(g, pid).coalition !== q.id; // 2.7：敵人 = 沒有和你結盟的另一位玩家（9.2.8）。只有牌面寫「敵人」的效果用它；戰鬥與 Codebreakers 寫的是「另一位玩家」，不用
const has = (p, name) => p.persistent.some((c) => c.name === name);
const log = (g, m) => { g.log.push(m); if (g.log.length > 50) g.log.shift(); };
const onMap = (g, pid, type) => R.FACTIONS[byId(g, pid).faction].total[type] - R.supply(g, pid, type);
const wAt = (g, c, pid) => g.board[c].warriors[pid] || 0;
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色
const clearing = (c) => (Number.isInteger(c) && D.MAP[c] ? c : err('空地不存在')); // 玩家送來的空地編號一律先過這關：MAP['length'] 也是真值，核心的 !MAP[c] 擋不住

// ---- 登記處 ----
const TURNS = {}, HANDLERS = {};
// 選對象（方案 B）：cands 是合法名單（只准用公開資訊算）。沒給 target：只有一個對象就用他；給了：要在名單內
const targetWhy = (given, cands) => (given == null ? (cands.length === 1 ? null : cands.length ? '請選擇對象' : '沒有合法的對象') : cands.includes(given) ? null : '這個對象現在不能選');
const pickTarget = (given, cands) => { const bad = targetWhy(given, cands); if (bad) err(bad); return given ?? cands[0]; };
const choice = (key, cands) => (cands.length > 1 ? { [key]: cands } : {}); // view 只在「真的有得選」（2 個以上合法對象）時給名單，所以 2 人局的 view 形狀不變
const pawn = (g, c, pid) => !!R.FACTIONS[byId(g, pid).faction].pawn?.(byId(g, pid), c); // 神秘遊俠的指示物不是戰士（9.2.2），但算「在空地裡」：能發動戰鬥，也能被當成戰鬥對象（4.3）
const piecesOf = (g, c, pid) => wAt(g, c, pid) || pawn(g, c, pid) || [...g.board[c].buildings, ...g.board[c].tokens].some((x) => x.pid === pid);
// 戰鬥的合法對象：該空地有你的戰士（或指示物）、且他有棋子（或指示物）的敵人
const foesAt = (g, pid, c) => (wAt(g, c, pid) || pawn(g, c, pid) ? enemies(g, pid).filter((q) => piecesOf(g, c, q.id)).map((q) => q.id) : []);
// 沒有任何合法對象時，把第一位敵人交給 startBattle，讓核心丟出原本的錯誤（沒有戰士 / 沒有棋子）
const battleTarget = (g, p, c, given) => { const foes = foesAt(g, p.id, c); return foes.length ? pickTarget(given, foes) : given ?? enemies(g, p.id)[0]?.id; };
const T = { CL, byId, enemies, foesAt, targetWhy, pickTarget, battleTarget, has, log, onMap, clearing, turns: TURNS, idle: new Set(['free', 'play', 'craft', 'actions']) }; // idle = 「在等玩家」的 step，只有這些 step 能 end-phase；派系自己的等人 step 要加進來
T.turn = (faction, def) => { TURNS[faction] = def; };
T.act = (name, { phase, steps, faction = '*' }, fn) => {
  (HANDLERS[name] ??= {})[faction] = { phase, steps, fn };
  R.ACT[name] ??= (g, p, a) => { // 閘門：陣營、階段、步驟；核心已保證是回合玩家且沒有待決定
    const h = HANDLERS[name][p.faction] ?? HANDLERS[name]['*'] ?? err('你的陣營不能做這個動作');
    const phases = [].concat(h.phase ?? Object.keys(PHASE_NAME));
    if (!phases.includes(g.phase)) err(phases.length === 1 ? `現在不是${PHASE_NAME[phases[0]]}` : '現在不能這樣做');
    if (h.steps && !h.steps.includes(g.ts.step)) err('現在不能這樣做');
    h.fn(g, p, a);
    g.turnNo++;
  };
};

// ---- 回合推進 ----
T.enter = (g, phase) => { g.phase = phase; g.ts.step = FIRST[phase]; };
T.endPhase = (g) => T.enter(g, g.phase === 'birdsong' ? 'daylight' : 'evening');
T.begin = (g, seat) => {
  const p = g.players[seat];
  g.active = seat;
  R.resetCrafting(g, p.id);
  g.ts = { seat, step: FIRST.birdsong, once: {}, ...TURNS[p.faction]?.ts?.(g, p) };
  g.phase = 'birdsong';
};
// 下一位還在局內的座位（離開的人跳過）；沒有人在局內 = -1
const nextSeat = (g) => { const n = g.players.length; for (let i = 1; i <= n; i++) { const s = (g.active + i) % n; if (g.players[s].in) return s; } return -1; };
const nextTurn = (g) => {
  delete g.players[g.active].peek; // Codebreakers 只看到這個回合結束
  T.begin(g, nextSeat(g));
};

// 選用效果的合法選項（沒有選項就不問，免得玩家按一個沒用的鈕）
const battles = (g, p) => CL.filter((c) => foesAt(g, p.id, c).length); // Command Warren：有我的戰士、且敵人有東西的空地
const moves = (g, p) => CL.flatMap((from) => (wAt(g, from, p.id) ? D.MAP[from].adj.filter((to) => R.canMove(g, p.id, from, to, 1)).map((to) => ({ from, to, max: wAt(g, from, p.id) })) : []));
const withCards = (g, pid) => enemies(g, pid).filter((q) => q.hand.length > 0).map((q) => q.id); // Stand and Deliver! 的合法對象：手牌張數是公開的（1.2.1），不看內容
const takeFrom = (g, pid) => withCards(g, pid).filter((id) => foe(g, pid)(byId(g, id))); // Stand and Deliver! 的「敵人」不含結盟的人
const freeLeft = (g, p) => (has(p, 'Stand and Deliver!') && !g.ts.once.standAndDeliver && takeFrom(g, p.id).length > 0)
  || (has(p, 'Royal Claim') && CL.some((c) => R.ruler(g, c) === p.id));

// 每一步：推進了或排了待決定就回傳 true；在等人就回傳 false
const STEP = {
  birdsong: {
    bank(g, p) {
      if (dominanceWins(g, p)) { R.win(g, p.id, `${p.name} 的支配卡（${p.dominance.suit}）達成勝利條件，獲勝`); return true; } // 3.3.1 I、II：鳥歌開始時，在任何鳥歌效果之前
      g.ts.step = 'enter'; if (has(p, 'Better Burrow Bank')) R.ask(g, p.id, 'burrow-bank'); return true;
    },
    enter(g, p) { g.ts.step = 'free'; TURNS[p.faction]?.enter?.birdsong?.(g, p); return true; },
    free(g, p) { if (freeLeft(g, p)) return false; T.endPhase(g); return true; },
  },
  daylight: {
    warren(g, p) { g.ts.step = 'enter'; if (has(p, 'Command Warren') && battles(g, p).length) R.ask(g, p.id, 'command-warren'); return true; },
    enter(g, p) { g.ts.step = 'play'; TURNS[p.faction]?.enter?.daylight?.(g, p); return true; },
    play: () => false,
  },
  evening: {
    cobbler(g, p) { g.ts.step = 'enter'; if (has(p, 'Cobbler') && moves(g, p).length) R.ask(g, p.id, 'cobbler'); return true; },
    enter(g, p) { g.ts.step = 'discard'; TURNS[p.faction]?.enter?.evening?.(g, p); return true; },
    discard(g, p) { g.ts.step = 'end'; R.discardDownTo(g, p.id, D.HAND_LIMIT); return true; },
    end(g) { nextTurn(g); return true; },
  },
};
R.DRIVERS.push((g) => {
  if (g.status !== 'play' || !g.ts) return false;
  const p = g.players[g.active];
  if (!p.in) { if (nextSeat(g) < 0) return false; nextTurn(g); return true; } // 回合玩家離開了：交給下一位還在局內的人
  return STEP[g.phase][g.ts.step]?.(g, p) ?? TURNS[p.faction]?.drive?.(g, p) ?? false;
});

// 開局設定完成：各派的 start 都跑完之後，核心呼叫 START，由回合骨架開第一個回合（座位 0 先手）
R.START.push((g) => T.begin(g, g.active));

// ---- 共用的待決定（持續效果的開頭選用效果；回覆 type = kind，放棄永遠合法）----
R.PENDING['burrow-bank'] = { // 4.1.3 Better Burrow Bank：我抽 1，選一位敵人也抽 1（3 人以上要給 target）
  view: (g, pend, p) => choice('targets', enemies(g, p.id).filter(foe(g, p.id)).map((q) => q.id)),
  auto: () => ({ type: 'burrow-bank', use: false }),
  respond(g, pend, p, a) {
    if (a.use !== true) return;
    const e = byId(g, pickTarget(a.target, enemies(g, p.id).filter(foe(g, p.id)).map((q) => q.id))); // 先驗證再動手
    R.draw(g, p.id, 1); R.draw(g, e.id, 1);
    log(g, `${p.name} 使用 Better Burrow Bank，與 ${e.name} 各抽 1 張`);
  },
};
R.PENDING['command-warren'] = { // Command Warren：白天開始時免費發動一場戰鬥（不花行動）
  view: (g, pend, p) => ({ clearings: battles(g, p), ...(battles(g, p).some((c) => foesAt(g, p.id, c).length > 1) ? { targets: Object.fromEntries(battles(g, p).map((c) => [c, foesAt(g, p.id, c)])) } : {}) }),
  auto: () => ({ type: 'command-warren', clearing: null }),
  respond(g, pend, p, a) {
    if (a.clearing == null) return;
    const c = clearing(a.clearing);
    R.startBattle(g, p.id, c, battleTarget(g, p, c, a.target)); // 此時這題還在佇列頭，startBattle 裡的 settle 不會推進；act 把它移掉後才開打
  },
};
R.PENDING.cobbler = { // Cobbler：傍晚開始時免費移動一次
  view: (g, pend, p) => ({ moves: moves(g, p) }),
  auto: () => ({ type: 'cobbler', from: null }),
  respond(g, pend, p, a) { if (a.from != null) R.move(g, p.id, clearing(a.from), clearing(a.to), a.n); },
};

// ---- 共用的自由動作（每回合一次的旗標在 g.ts.once）----
const need = (p, name) => { if (!has(p, name)) err(`你沒有 ${name}`); };
const first = (g, key) => { if (g.ts.once[key]) err('這個效果這回合已經用過了'); };
T.act('end-phase', { phase: ['birdsong', 'daylight'] }, (g) => {
  if (!T.idle.has(g.ts.step)) err('現在不能結束這個階段');
  T.endPhase(g);
});
T.act('stand-and-deliver', { phase: 'birdsong' }, (g, p, a) => { // 從一位敵人手上隨機拿一張，他得 1 分
  need(p, 'Stand and Deliver!'); first(g, 'standAndDeliver');
  const cands = takeFrom(g, p.id);
  if (!cands.length) err('對手沒有手牌');
  const e = byId(g, pickTarget(a.target, cands));
  p.hand.push(...e.hand.splice(randomInt(e.hand.length), 1));
  g.ts.once.standAndDeliver = true;
  log(g, `${p.name} 使用 Stand and Deliver!，從 ${e.name} 手上拿走 1 張牌`);
  R.score(g, e.id, 1, 'Stand and Deliver!');
});
T.act('royal-claim', { phase: 'birdsong' }, (g, p) => { // 丟棄它，每統治一個空地得 1 分
  need(p, 'Royal Claim');
  const n = CL.filter((c) => R.ruler(g, c) === p.id).length;
  if (!n) err('你沒有統治任何空地');
  for (const c of p.persistent.splice(p.persistent.findIndex((x) => x.name === 'Royal Claim'), 1)) R.toDiscard(g, c);
  R.score(g, p.id, n, 'Royal Claim');
});
T.act('tax-collector', { phase: 'daylight' }, (g, p, a) => { // 從地圖上移除自己的 1 個戰士，抽 1 張
  need(p, 'Tax Collector'); first(g, 'taxCollector');
  if (!wAt(g, clearing(a.clearing), p.id)) err('那個空地沒有你的戰士');
  const w = g.board[a.clearing].warriors;
  if (!--w[p.id]) delete w[p.id];
  g.ts.once.taxCollector = true;
  R.draw(g, p.id, 1);
  log(g, `${p.name} 使用 Tax Collector，從空地 ${a.clearing} 移除 1 個戰士並抽 1 張`);
  if (p.faction === 'marquise') R.ask(g, p.id, 'field-hospital', { clearing: a.clearing, n: 1 }); // 6.2.3 照字面：「任何」戰士被移除都算，包含自己移除
});
T.act('codebreakers', { phase: 'daylight' }, (g, p, a) => { // 看一位敵人的手牌；只存在本人的 p.peek，回合結束清掉
  need(p, 'Codebreakers'); first(g, 'codebreakers');
  const e = byId(g, pickTarget(a.target, enemies(g, p.id).map((q) => q.id)));
  p.peek = { of: e.id, cards: e.hand.map((c) => ({ name: c.name, suit: c.suit })), turnNo: g.turnNo };
  g.ts.once.codebreakers = true;
  log(g, `${p.name} 使用 Codebreakers 看了 ${e.name} 的手牌`);
});

// ---- 支配卡（3.3）：啟動與拿取都在白天、不佔行動數，兩派共用 ----
// 勝利條件（3.3.1 I、II）：狐／兔／鼠 = 統治 3 個該花色的空地；鳥 = 統治兩個對角的角落
function dominanceWins(g, p) {
  const suit = p.dominance?.suit;
  if (!suit) return false;
  if (suit === 'bird') return D.CORNERS.some((c) => R.ruler(g, c) === p.id && R.ruler(g, D.OPPOSITE[c]) === p.id);
  return CL.filter((c) => D.MAP[c].suit === suit && R.ruler(g, c) === p.id).length >= 3;
}
T.act('activate-dominance', { phase: 'daylight' }, (g, p, a) => { // 3.3.1：放進打出區、移除計分標記（之後 R.score 對他不動作）
  if (p.dominance) err('你已經啟動了一張支配卡，不能換成別張'); // 3.3.2
  if (p.vp < D.DOMINANCE_VP) err(`要至少 ${D.DOMINANCE_VP} 分才能啟動支配卡`);
  const card = p.hand.find((c) => c.id === a.card && c.kind === 'dominance') ?? err('你手上沒有這張支配卡');
  p.hand.splice(p.hand.indexOf(card), 1);
  p.dominance = card; p.noScore = true; // vp 留著給畫面顯示（凍結在啟動時的分數）
  log(g, `${p.name} 啟動了支配卡（${card.suit}），不能再得分`);
});
T.act('take-dominance', { phase: 'daylight' }, (g, p, a) => { // 3.3.4：花一張同花色的牌（鳥牌通用，2.1.1），從可被拿取區拿一張進手牌
  const avail = g.availableDominance.find((c) => c.id === a.card) ?? err('可被拿取區沒有這張支配卡');
  const pay = p.hand.find((c) => c.id === a.pay) ?? err('你沒有這張牌');
  if (!fits(pay, avail.suit)) err('要花一張相同花色的牌（鳥牌通用）');
  p.hand.splice(p.hand.indexOf(pay), 1); R.toDiscard(g, pay); // 付出去的若也是支配卡，照 3.3.3 進可被拿取區
  g.availableDominance.splice(g.availableDominance.indexOf(avail), 1); p.hand.push(avail);
  log(g, `${p.name} 花一張牌從可被拿取區拿走了支配卡（${avail.suit}）`);
});

// ---- view / autoPlay ----
R.PRIVATE.push('peek');
const view0 = R.view;
R.view = (g, pid) => {
  const v = view0(g, pid), me = byId(g, pid);
  v.ts = g.ts ? { phase: g.phase, ...structuredClone(g.ts) } : null;
  v.turnNo = g.turnNo;
  v.rulers = Object.fromEntries(CL.map(c => [c, R.ruler(g, c)]));
  if (me) {
    v.spentCraft = g.crafted.filter(x => x.pid === pid).map(x => x.clearing);
    v.moves = moves(g, me);
    v.foes = Object.fromEntries(CL.map(c => [c, foesAt(g, pid, c)]));
    v.canEnd = T.idle.has(g.ts?.step) && ['birdsong', 'daylight'].includes(g.phase);
  }
  if (me?.peek) v.peek = structuredClone(me.peek);
  return v;
};
// 超時代打：有待決定就交給核心（只答自己的）；沒有待決定且輪到他，就放棄選用效果、結束階段
const autoPlay0 = R.autoPlay;
R.autoPlay = (g, pid) => {
  if (g.status !== 'play') return;
  if (g.pending.length) return autoPlay0(g, pid);
  const p = g.ts && g.players[g.active];
  if (!p || p.id !== pid) return;
  if (g.phase === 'evening') return R.settle(g); // 傍晚自己會跑完；萬一停了就推一下，不能走下面的 endPhase（會重跑傍晚）
  if (TURNS[p.faction]?.auto?.(g, p)) return R.settle(g);
  try { R.act(g, pid, { type: 'end-phase' }); } catch (e) {
    if (!e.user) throw e;
    T.endPhase(g); R.settle(g); // 派系自己的 step 不讓 end-phase：硬推到下一階段，保證計時器一定能把遊戲往前推
  }
};

// ---- 派系回合 ----
require('./root-marquise').install(R, T);
require('./root-eyrie').install(R, T);
require('./root-alliance').install(R, T);
require('./root-vagabond').install(R, T);

R.T = T;
module.exports = R;
