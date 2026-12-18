'use strict';
// 林地王朝的回合（規則書 7.2 到 7.8）。install(R, T)：R = root.js 的 module 物件，T = root-game.js 回合骨架的工具與登記處。
// 狀態：命令表跨回合保留，所以放玩家物件（全公開，牌面朝上）：p.decree = { recruit: [牌], move: [], battle: [], build: [] }（欄名見 D.DECREE_ORDER）、
//   p.leader（目前領袖；動亂選新領袖的空檔是 null）、p.deposed（已廢黜、蓋住的領袖）。Loyal Vizier 是 vizier: true 的鳥牌，id 接在 50 張牌後面，不在牌堆裡。
// 每回合進度在 g.ts（公開）：g.ts.done = 這回合已執行的命令表牌 id。「目前是哪一欄」是衍生值：由左到右第一個還有沒執行的牌的欄，每次現算（front）。
// 白天的 ts.step：'decree-craft'（7.5.1，可製作）→ 第一張命令執行（或 decree-go）後變 'decree'（7.5.2）→ 沒辦法完整做動作就 'turmoil'（7.7）→ 骨架進傍晚。
//   這些 step 都不在 T.idle，所以 end-phase 不能跳過命令表。鳥鳴的 step 是 'decree-add'（7.4.2），加完才回骨架的 'free'。
// 每個動作：先驗證（丟錯 = 沒動），最後才結算。動亂只由 drive 觸發（這一欄剩下的牌全都做不了），玩家不能挑一張做不了的牌來觸發。
// 暗中資訊：手牌是私有的，其餘（命令表、領袖、棋盤）全公開。這裡新增的決定都只看公開資訊：命令表加牌的步驟看「手牌張數」（1.2.1 公開），新棲木與換領袖只看棋盤與領袖。
const D = require('./root-data');
const { err } = require('./game');
const { MAP, EYRIE, LEADERS, DECREE_ORDER: ORDER } = D;

const NAME = { recruit: '招募', move: '移動', battle: '戰鬥', build: '建造' };
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色
const VIZIER_ID = D.buildDeck().length; // Loyal Vizier 的 id 從 50 起
const viziers = () => [0, 1].map((i) => ({ id: VIZIER_ID + i, name: 'Loyal Vizier', suit: 'bird', kind: 'vizier', vizier: true, cost: [] }));
const emptyDecree = () => Object.fromEntries(ORDER.map((c) => [c, []]));

// 把兩張 Vizier 塞進目前領袖指定的欄（7.3.4 / 7.7.3）；cards 預設是命令表上現有的（動亂時搬家）
function tuck(p, cards = ORDER.flatMap((c) => p.decree[c].filter((x) => x.vizier))) {
  for (const c of ORDER) p.decree[c] = p.decree[c].filter((x) => !x.vizier);
  LEADERS[p.leader].viziers.forEach((col, i) => p.decree[col].push(cards[i]));
}

function install(R, T) {
  const { CL } = T;
  const w = (g, c, pid) => g.board[c].warriors[pid] || 0;
  const roostAt = (g, p, c) => g.board[c].buildings.some((b) => b.pid === p.id && b.type === 'roost');
  const total = (g, c) => Object.values(g.board[c].warriors).reduce((s, n) => s + n, 0); // 所有玩家的戰士（7.4.3 fewest warriors 字面）
  const clear = (c) => ({ clearing: T.clearing(c) });

  // ---- 命令表的四種動作（7.5.2 I 到 IV）----
  // cands = 所有可能的參數（只用來列舉）；args = 把玩家送來的資料整理並驗證格式；why = 回傳不能做的原因（null = 能做）；run = 結算。
  // 「能不能做」只有 why 一份：drive 判斷動亂、auto 挑動作、act 驗證都靠它，不會彼此不一致。
  const COL = {
    recruit: {
      cands: () => CL.map((clearing) => ({ clearing })), args: (a) => clear(a.clearing),
      why(g, p, card, { clearing: c }) {
        if (!fits(card, MAP[c].suit)) return '招募：空地花色和這張牌不符';
        if (!roostAt(g, p, c)) return '招募：那個空地沒有你的棲木';
        if (!R.canPlace(g, p.id, c, 'warrior')) return '供應區沒有戰士了，或這是要塞所在的空地';
        return null;
      },
      run(g, p, card, { clearing: c }) { // 7.8.2 Charismatic 放 2 個；供應不夠就放最多能放的（2.5，至少 1 個 why 已保證）
        const n = R.place(g, p.id, c, 'warrior', p.leader === 'charismatic' ? 2 : 1);
        T.log(g, `${p.name} 招募：在空地 ${c} 放 ${n} 個戰士`);
      },
    },
    move: {
      cands: () => CL.flatMap((from) => MAP[from].adj.map((to) => ({ from, to, n: 1 }))), // 能移 n 個就能移 1 個，列舉用 1
      args: (a) => ({ from: T.clearing(a.from), to: T.clearing(a.to), n: a.n }),
      why(g, p, card, { from, to, n }) {
        if (!fits(card, MAP[from].suit)) return '移動：出發空地的花色和這張牌不符';
        if (!Number.isInteger(n) || n < 1) return '至少要移動 1 個戰士';
        if (w(g, from, p.id) < n) return '出發的空地沒有這麼多戰士';
        if (!MAP[from].adj.includes(to)) return '只能移到相鄰的空地（河流不是道路）';
        return R.canMove(g, p.id, from, to, n) ? null : '你必須統治出發或目的空地';
      },
      run: (g, p, card, { from, to, n }) => R.move(g, p.id, from, to, n),
    },
    battle: {
      cands: (g, p) => CL.flatMap((clearing) => T.foesAt(g, p.id, clearing).map((target) => ({ clearing, target }))), // 每個（空地, 對象）一項，所以 options 給 autoPlay 的第一項就帶了 target
      args: (a) => ({ ...clear(a.clearing), target: a.target }),
      why(g, p, card, { clearing: c, target }) {
        const foes = T.foesAt(g, p.id, c); // 這個空地有你的戰士、且有棋子的敵人
        if (!fits(card, MAP[c].suit)) return '戰鬥：空地花色和這張牌不符';
        if (!w(g, c, p.id)) return '你在那個空地沒有戰士，不能發動戰鬥';
        if (!foes.length) return '對手在那個空地沒有任何棋子';
        return T.targetWhy(target, foes);
      },
      run: (g, p, card, { clearing: c, target }) => R.startBattle(g, p.id, c, T.pickTarget(target, T.foesAt(g, p.id, c))),
    },
    build: {
      cands: () => CL.map((clearing) => ({ clearing })), args: (a) => clear(a.clearing),
      why(g, p, card, { clearing: c }) {
        if (!fits(card, MAP[c].suit)) return '建造：空地花色和這張牌不符';
        if (R.ruler(g, c) !== p.id) return '建造：你必須統治這個空地才能建造棲木';
        if (roostAt(g, p, c)) return '這個空地已經有你的棲木了';
        if (!R.canPlace(g, p.id, c, 'roost')) return '這個空地沒有空格位，或棲木已經全部蓋在地圖上，或這是要塞所在的空地';
        return null;
      },
      run(g, p, card, { clearing: c }) { R.place(g, p.id, c, 'roost'); T.log(g, `${p.name} 建造：在空地 ${c} 放 1 個棲木`); },
    },
  };
  const options = (g, p, col, card) => COL[col].cands(g, p).filter((a) => !COL[col].why(g, p, card, a));
  const feasible = (g, p, col, card) => COL[col].cands(g, p).some((a) => !COL[col].why(g, p, card, a));
  // 7.5.2：由左到右第一個還有沒執行的牌的欄；全做完 = null
  const front = (g, p) => {
    for (const col of ORDER) {
      const left = p.decree[col].filter((c) => !g.ts.done.includes(c.id));
      if (left.length) return { col, left };
    }
    return null;
  };

  // ---- 7.4.3 新棲木 ----
  // ponytail: 「戰士最少」照字面算所有玩家的戰士，只在「放得下棲木」的空地之間比（要塞所在的空地戰士也放不進去，排除）；戰士供應不足 3 個就放最多能放的（2.5），不因此改選空地
  function newRoost(g, p) {
    if (T.onMap(g, p.id, 'roost')) return;
    const ok = CL.filter((c) => R.canPlace(g, p.id, c, 'roost')); // 要塞所在的空地 canPlace 本來就會擋
    if (!ok.length) { T.log(g, `${p.name} 沒有地方放新棲木`); return; }
    const low = Math.min(...ok.map((c) => total(g, c))), spots = ok.filter((c) => total(g, c) === low);
    if (spots.length === 1) placeRoost(g, p, spots[0]); else R.ask(g, p.id, 'new-roost', { options: spots });
  }
  function placeRoost(g, p, c) {
    R.place(g, p.id, c, 'roost');
    const n = Math.min(3, R.supply(g, p.id, 'warrior'));
    if (n) R.place(g, p.id, c, 'warrior', n);
    T.log(g, `${p.name} 沒有棲木：在空地 ${c} 放 1 個棲木與 ${n} 個戰士`);
  }
  R.PENDING['new-roost'] = {
    view: (g, pend) => ({ options: pend.options }),
    auto: (g, pend) => ({ type: 'new-roost', clearing: pend.options[0] }),
    respond(g, pend, p, a) {
      if (!pend.options.includes(a.clearing)) err('請從戰士最少的空地中選一個');
      placeRoost(g, p, a.clearing);
    },
  };

  // ---- 7.7 動亂 ----
  function turmoil(g, p) {
    const birds = ORDER.flatMap((c) => p.decree[c]).filter((c) => c.suit === 'bird').length; // 含 Loyal Vizier
    T.log(g, `${p.name} 無法完整執行命令，陷入動亂`);
    R.score(g, p.id, -Math.min(p.vp, EYRIE.turmoilLossPerBird * birds), '動亂：命令表上的鳥牌'); // 7.7.1。分數不會低於 0（核心 score 也會夾住；這裡先夾好，log 才不會寫多扣的）
    for (const c of ORDER) { for (const x of p.decree[c].filter((y) => !y.vizier)) R.toDiscard(g, x); p.decree[c] = p.decree[c].filter((x) => x.vizier); } // 7.7.2；toDiscard：命令表上若有支配卡（7.4.2 字面上手牌的任何牌都能加），照 3.3.3 進可被拿取區
    p.deposed.push(p.leader); p.leader = null; // 7.7.3：目前領袖蓋住放一旁
    let opts = Object.keys(LEADERS).filter((l) => !p.deposed.includes(l));
    if (!opts.length) { p.deposed = []; opts = Object.keys(LEADERS); } // 7.7.3 I：全部翻回面朝上（照字面包含剛廢黜的這位）
    R.ask(g, p.id, 'new-leader', { options: opts }); // 玩家選；只剩一位面朝上也照問，流程一致
    g.ts.step = 'turmoil'; // 新領袖選好後 drive 接著做 7.7.4
  }
  function setLeader(g, p, l) { p.leader = l; tuck(p); T.log(g, `${p.name} 的新領袖是 ${LEADERS[l].name}`); }
  R.PENDING['new-leader'] = {
    view: (g, pend) => ({ options: pend.options }),
    auto: (g, pend) => ({ type: 'new-leader', leader: pend.options[0] }),
    respond(g, pend, p, a) {
      if (!pend.options.includes(a.leader)) err('請從面朝上的領袖中選一位');
      setLeader(g, p, a.leader);
    },
  };

  // ---- 回合 ----
  T.turn('eyrie', {
    ts: () => ({ done: [] }),
    enter: {
      birdsong(g, p) { // 7.4.1：手牌是 0 張就抽 1 張；7.4.2 由 decree-add 動作（或手牌仍是空的由 drive 跳過）、7.4.3 接在後面
        if (!p.hand.length) { R.draw(g, p.id, 1); T.log(g, `${p.name} 沒有手牌，抽 1 張（緊急命令）`); }
        g.ts.step = 'decree-add';
      },
      daylight(g) { g.ts.step = 'decree-craft'; },
      evening(g, p) { // 7.6.1 得分、7.6.2 抽牌；棄牌到 5 張由骨架接著做
        const n = T.onMap(g, p.id, 'roost');
        R.score(g, p.id, D.eyrieScore(n), '棲木（7.6.1）');
        R.draw(g, p.id, D.eyrieDraw(n));
      },
    },
    drive(g, p) {
      const s = g.ts;
      if (s.step === 'decree-add') { // 手牌抽完還是空的（牌堆與棄牌堆都空）才不用加；否則等玩家
        if (p.hand.length) return false;
        newRoost(g, p); s.step = 'free'; return true;
      }
      if (s.step === 'turmoil') { T.endPhase(g); return true; } // 7.7.4：結束白天，進傍晚
      if (s.step !== 'decree') return false;
      const f = front(g, p);
      if (!f) { T.endPhase(g); return true; } // 命令表全部執行完
      if (f.left.some((c) => feasible(g, p, f.col, c))) return false; // 還有能做的牌：等玩家選
      turmoil(g, p); return true;
    },
    auto(g, p) { // 超時代打：加 1 張牌（盡量非鳥牌）、不製作、每張牌選第一個合法行動、動亂選第一位領袖（由 PENDING.auto）。做了事才回傳 true
      const s = g.ts;
      if (s.step === 'decree-add' && p.hand.length) {
        const card = p.hand.find((c) => c.suit !== 'bird') ?? p.hand[0];
        R.act(g, p.id, { type: 'decree-add', cards: [{ card: card.id, col: ORDER.find((c) => feasible(g, p, c, card)) ?? ORDER[0] }] });
      } else if (s.step === 'decree-craft') R.act(g, p.id, { type: 'decree-go' });
      else if (s.step === 'decree') {
        const f = front(g, p), card = f?.left.find((c) => feasible(g, p, f.col, c));
        if (!card) R.settle(g); // drive 會處理（動亂或進傍晚）
        else R.act(g, p.id, { type: 'decree', card: card.id, ...options(g, p, f.col, card)[0] });
      } else return false;
      return true;
    },
  });

  // ---- 動作 ----
  T.act('decree-add', { phase: 'birdsong', steps: ['decree-add'], faction: 'eyrie' }, (g, p, a) => { // 7.4.2：加 1 或 2 張，最多 1 張鳥牌，每張任選一欄
    if (!Array.isArray(a.cards) || a.cards.length < 1 || a.cards.length > 2) err('要加 1 或 2 張牌到命令表');
    const picks = a.cards.map((x) => ({
      card: p.hand.find((c) => c.id === x?.card) ?? err('你沒有這張牌'),
      col: ORDER.includes(x?.col) ? x.col : err('請選擇命令表的欄位'),
    }));
    if (new Set(picks.map((x) => x.card)).size < picks.length) err('同一張牌不能加兩次');
    if (picks.filter((x) => x.card.suit === 'bird').length > 1) err('最多只能加 1 張鳥牌');
    for (const { card, col } of picks) { p.hand.splice(p.hand.indexOf(card), 1); p.decree[col].push(card); T.log(g, `${p.name} 把 ${card.name}（${card.suit}）加到命令表的${NAME[col]}欄`); }
    newRoost(g, p); // 7.4.3 在 7.4.2 之後
    g.ts.step = 'free';
  });
  T.act('craft', { phase: 'daylight', faction: 'eyrie' }, (g, p, a) => { // 7.5.1 / 7.2.1：只能在執行命令之前
    if (g.ts.step !== 'decree-craft') err('製作要在執行命令之前');
    R.craft(g, p.id, a.card, a.clearings);
  });
  T.act('decree-go', { phase: 'daylight', steps: ['decree-craft'], faction: 'eyrie' }, (g) => { g.ts.step = 'decree'; }); // 不製作了（或製作完了），開始執行命令
  T.act('decree', { phase: 'daylight', steps: ['decree-craft', 'decree'], faction: 'eyrie' }, (g, p, a) => { // 7.5.2：一次選「哪張牌 + 參數」
    const f = front(g, p) ?? err('命令表已經全部執行完了');
    const hit = ORDER.flatMap((col) => p.decree[col].map((card) => ({ col, card }))).find((x) => x.card.id === a.card) ?? err('命令表上沒有這張牌');
    if (g.ts.done.includes(hit.card.id)) err('這張牌這回合已經執行過了');
    if (hit.col !== f.col) err(`要先把「${NAME[f.col]}」欄的牌全部執行完`);
    const args = COL[hit.col].args(a), bad = COL[hit.col].why(g, p, hit.card, args);
    if (bad) err(bad);
    g.ts.done.push(hit.card.id); g.ts.step = 'decree'; // 先記起來再結算：戰鬥會在 startBattle 裡推進，那時 drive 要看到這張已經執行
    COL[hit.col].run(g, p, hit.card, args);
  });

  // ---- 玩家物件 ----
  const F = R.FACTIONS.eyrie, init = F.init, start = F.start;
  F.init = (g, p) => { init?.(g, p); p.decree = emptyDecree(); p.deposed = []; }; // 包住核心的 init（它設 leader）
  F.start = (g, p) => { tuck(p, viziers()); start?.(g, p); }; // 7.3.4：領袖選好之後（開局設定完成）放 Vizier，再讓骨架開第一個回合
}

module.exports = { install };
