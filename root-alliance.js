'use strict';
// 林地聯盟的回合（規則書 8.2 到 8.6）。install(R, T)：R = root.js 的 module 物件，T = root-game.js 回合骨架的工具與登記處。
// 狀態：p.supporters（支持者堆，8.2.3，私有）、p.officers（軍官箱裡的戰士數，公開）、p.shown（最近幾次被憤怒展示給他的手牌，私有）。基地、同情標記、戰士都在地圖上（board）；
//   基地箱 = 還沒蓋到地圖上的花色（基地花色 = 它所在空地的花色）；軍官不在地圖也不在供應區（root.js 的 FACTIONS.alliance.held 把它從供應區扣掉）。
// 每回合進度在 g.ts（公開）：鳥鳴 'revolt'（8.4.1，可重複）→ 第一次擴散同情後變 'spread'（8.4.2，之後不能再起義，照 8.4「依序兩步」字面）；白天 'play'（8.5 任意順序）；
//   傍晚 'ops'（8.6.1 軍事行動）→ 骨架的 'discard'。g.ts.ops = 這回合已做幾個軍事行動，上限是「現在」的軍官數。
// 傍晚的軍事行動用待決定 'ops' 一次答一個行動（op: move / battle / recruit / organize / end），做完會再問；沒有任何合法行動或軍官用完就不問，直接抽牌。
//   原因：骨架的 autoPlay 在傍晚只會 settle，自由動作做不完就推不動計時器；待決定有 auto，所以逾時一定走得完。
// 暗中資訊：支持者堆背面朝下，只有自己看得到內容，張數公開（view.players[i].supporterCount；實體堆疊看得出高度，規則沒說是祕密）。花掉或被棄掉的支持者進棄牌堆（1.2.2 公開）。
//   憤怒（8.2.6）：被問的人「每次都問」，要不要問只看公開資訊（動作與空地的同情標記），沒有相符的牌時是誘餌（PENDING.outrage.empty，只有本人那份 view 有 empty），所以伺服器照既有機制延遲代答。
//   問完之後的結果是規則本身就公開的：交了牌 = 他的手牌少 1 張；沒有相符的牌 = 牌堆少 1 張、手牌不變、log 寫「展示手牌」。所以旁人事後會知道「他沒有那個花色也沒有鳥牌」，這是規則的後果，不是實作洩漏。
//   被展示的手牌只寫進聯盟玩家的 p.shown（view.shown），旁人只看得到 log 的一行「展示了手牌」；交出的牌是哪一張，旁人只知道「花色相符或是鳥牌」，log 不寫牌名。
const D = require('./root-data');
const { err } = require('./game');
const { MAP, ALLIANCE: A } = D;

const SHOWN_KEEP = 5;
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色（支持者與憤怒的牌都用這個）

function install(R, T) {
  const { CL } = T;
  const F = R.FACTIONS.alliance;
  const wAt = (g, c, pid) => g.board[c].warriors[pid] || 0;
  const sympathetic = (g, p, c) => g.board[c].tokens.some((t) => t.pid === p.id && t.type === 'sympathy'); // 8.2.5 II
  const basesAt = (g, p) => CL.filter((c) => g.board[c].buildings.some((b) => b.pid === p.id && b.type === 'base')); // 地圖上的基地所在空地
  const built = (g, p) => new Set(basesAt(g, p).map((c) => MAP[c].suit)); // 已蓋的基地花色
  const cap = (g, p) => (basesAt(g, p).length ? Infinity : A.stackCap); // 8.2.3 I
  const allied = (g) => g.players.find((p) => p.faction === 'alliance' && p.in);
  const alog = T.log;

  // ---- 支持者堆（8.2.3）----
  function stack(g, p, cards) { for (const c of cards) if (p.supporters.length < cap(g, p)) p.supporters.push(c); else R.toDiscard(g, c); } // 放不下的牌棄掉
  function drawToStack(g, p, n) { // 從牌堆抽到支持者堆（8.3.4、8.2.6）：用核心的 draw（含洗牌），再從手牌尾端搬過去
    const got = R.draw(g, p.id, n);
    p.hand.splice(p.hand.length - got.length, got.length);
    stack(g, p, got);
    return got.length;
  }
  // 要花 n 張相符的支持者：先驗證，回傳要花的牌（還沒動）。ids 沒給就自動挑，同花色優先、鳥牌留著
  function pay(p, suit, n, ids) {
    const ok = p.supporters.filter((c) => fits(c, suit));
    if (ok.length < n) err(`支持者不夠：要 ${n} 張${suit}（鳥牌通用），只有 ${ok.length} 張`);
    if (ids == null) return [...ok.filter((c) => c.suit !== 'bird'), ...ok.filter((c) => c.suit === 'bird')].slice(0, n);
    if (!Array.isArray(ids) || ids.length !== n || new Set(ids).size !== n) err(`請選 ${n} 張支持者`);
    return ids.map((id) => ok.find((c) => c.id === id) ?? err('這張支持者不能用在這裡'));
  }
  function spend(g, p, cards) { for (const c of cards) { p.supporters.splice(p.supporters.indexOf(c), 1); R.toDiscard(g, c); } }

  // ---- 8.4.1 起義 ----
  function revoltPlan(g, p, a) {
    const c = T.clearing(a.clearing), suit = MAP[c].suit;
    if (!sympathetic(g, p, c)) err('起義要選有你的同情標記的空地');
    if (built(g, p).has(suit)) err('這個花色的基地已經在地圖上了，不能再起義');
    return { c, suit, cards: pay(p, suit, A.revoltCost, a.cards) };
  }
  T.act('revolt', { phase: 'birdsong', steps: ['revolt'], faction: 'alliance' }, (g, p, a) => {
    const { c, suit, cards } = revoltPlan(g, p, a);
    spend(g, p, cards);
    const lost = R.sweep(g, c, p, '起義'); // 移除所有敵方棋子，每個建築或標記 1 分（3.2.1）；要塞也會被移除，所以不擋後面的放置（6.2.2）
    R.place(g, p.id, c, 'base');
    const n = Math.min(CL.filter((x) => MAP[x].suit === suit && sympathetic(g, p, x)).length, R.supply(g, p.id, 'warrior')); // 基地放下之後才算；供應不夠就放最多能放的（2.5）
    if (n) R.place(g, p.id, c, 'warrior', n);
    const officer = R.supply(g, p.id, 'warrior') > 0; // 最後才放進軍官箱
    if (officer) p.officers++;
    if (lost) R.hospital(g, c, lost); // 6.2.3：全部移除完才問
    alog(g, `${p.name} 在空地 ${c} 起義：放下基地與 ${n} 個戰士${officer ? '，並多 1 名軍官' : ''}`);
  });

  // ---- 8.4.2 擴散同情 ----
  // ponytail: 戒嚴照字面讀成「另一位玩家」單獨有至少 3 個戰士；兩位敵人各 2 個不算。要改成加總就把 some 換成加總。離開的玩家留在地圖上的戰士一樣算
  const martial = (g, p, c) => g.players.some((q) => q !== p && wAt(g, c, q.id) >= A.martialLaw);
  function spreadPlan(g, p, a) {
    const c = T.clearing(a.clearing), k = T.onMap(g, p.id, 'sympathy');
    if (R.supply(g, p.id, 'sympathy') < 1) err('同情標記已經全部放到地圖上了');
    if (sympathetic(g, p, c)) err('一個空地只能有一個同情標記');
    const sym = CL.filter((x) => sympathetic(g, p, x));
    if (sym.length && !sym.some((x) => MAP[x].adj.includes(c))) err('要選和同情空地相鄰的空地（一個同情空地都沒有時才能選任何空地）');
    if (!R.canPlace(g, p.id, c, 'sympathy')) err('要塞所在的空地只有侯爵夫人能放置棋子（6.2.2）');
    return { c, k, cards: pay(p, MAP[c].suit, D.allianceCost(k) + (martial(g, p, c) ? 1 : 0), a.cards) };
  }
  T.act('spread', { phase: 'birdsong', steps: ['revolt', 'spread'], faction: 'alliance' }, (g, p, a) => {
    const { c, k, cards } = spreadPlan(g, p, a);
    spend(g, p, cards);
    R.place(g, p.id, c, 'sympathy');
    R.score(g, p.id, D.alliancePoints(k), '同情標記');
    g.ts.step = 'spread';
    alog(g, `${p.name} 在空地 ${c} 放下同情標記（花 ${cards.length} 張支持者）`);
  });

  // ---- 8.5 白天 ----
  T.act('craft', { phase: 'daylight', faction: 'alliance' }, (g, p, a) => R.craft(g, p.id, a.card, a.clearings)); // 8.5.1：啟動同情標記（核心的 craft 用 FACTIONS.alliance.craft = 'sympathy'）
  T.act('mobilize', { phase: 'daylight', faction: 'alliance' }, (g, p, a) => { // 8.5.2：手牌一張加進支持者堆；放不下就是棄掉（8.2.3 I）
    const card = p.hand.find((c) => c.id === a.card) ?? err('你沒有這張牌');
    p.hand.splice(p.hand.indexOf(card), 1);
    stack(g, p, [card]);
    alog(g, `${p.name} 動員了 1 張牌`);
  });
  function trainPlan(g, p, a) {
    const card = p.hand.find((c) => c.id === a.card) ?? err('你沒有這張牌'), suits = built(g, p);
    if (!suits.size) err('地圖上沒有基地，不能訓練');
    if (card.suit !== 'bird' && !suits.has(card.suit)) err('要花一張和已蓋基地同花色的牌（鳥牌通用）'); // 8.5.3：花色要對上「已經蓋在地圖上」的基地
    if (R.supply(g, p.id, 'warrior') < 1) err('供應區沒有戰士了');
    return card;
  }
  T.act('train', { phase: 'daylight', faction: 'alliance' }, (g, p, a) => { // 8.5.3
    const card = trainPlan(g, p, a);
    p.hand.splice(p.hand.indexOf(card), 1); R.toDiscard(g, card);
    p.officers++;
    alog(g, `${p.name} 訓練了 1 名軍官`);
  });

  // ---- 8.6.1 軍事行動 ----
  const spots = (g, p) => CL.flatMap((from) => (wAt(g, from, p.id) ? MAP[from].adj.filter((to) => R.canMove(g, p.id, from, to, 1)).map((to) => ({ from, to, max: wAt(g, from, p.id) })) : []));
  function cands(g, p) { // 所有合法的軍事行動（只看公開資訊）
    const tokens = R.supply(g, p.id, 'sympathy') > 0;
    return {
      moves: spots(g, p),
      battles: CL.flatMap((clearing) => T.foesAt(g, p.id, clearing).map((target) => ({ clearing, target }))),
      recruit: basesAt(g, p).filter((c) => R.canPlace(g, p.id, c, 'warrior')),
      organize: tokens ? CL.filter((c) => wAt(g, c, p.id) && !sympathetic(g, p, c) && R.canPlace(g, p.id, c, 'sympathy')) : [],
    };
  }
  const canOp = (g, p) => g.ts.ops < p.officers && Object.values(cands(g, p)).some((l) => l.length);
  function finishEvening(g, p) { // 8.6.2：抽 1 張，再加每個「在地圖上」的基地 1 張；棄到 5 張由骨架接著做（支持者不算手牌）
    const n = D.allianceDraw(basesAt(g, p).length);
    R.draw(g, p.id, n);
    alog(g, `${p.name} 抽 ${n} 張牌`);
    g.ts.step = 'discard';
  }
  R.PENDING.ops = {
    view: (g, pend, p) => ({ left: p.officers - g.ts.ops, ...cands(g, p) }),
    auto(g, pend, p) { const c = cands(g, p); return c.organize.length ? { type: 'ops', op: 'organize', clearing: c.organize[0] } : c.recruit.length ? { type: 'ops', op: 'recruit', clearing: c.recruit[0] } : { type: 'ops', op: 'end' }; },
    respond(g, pend, p, a) {
      if (a.op === 'end') { finishEvening(g, p); return; }
      if (g.ts.ops >= p.officers) err('軍官的行動數用完了');
      if (a.op === 'move') R.move(g, p.id, T.clearing(a.from), T.clearing(a.to), a.n);
      else if (a.op === 'battle') { const c = T.clearing(a.clearing); R.startBattle(g, p.id, c, T.battleTarget(g, p, c, a.target)); } // 這題還在佇列頭，startBattle 裡的 settle 不會推進；act 把它移掉後才開打
      else if (a.op === 'recruit') {
        const c = T.clearing(a.clearing);
        if (!basesAt(g, p).includes(c)) err('只能在有你的基地的空地招募');
        R.place(g, p.id, c, 'warrior', 1);
        alog(g, `${p.name} 在空地 ${c} 招募 1 個戰士`);
      } else if (a.op === 'organize') {
        const c = T.clearing(a.clearing), k = T.onMap(g, p.id, 'sympathy');
        if (!wAt(g, c, p.id)) err('那個空地沒有你的戰士');
        if (sympathetic(g, p, c)) err('一個空地只能有一個同情標記');
        if (R.supply(g, p.id, 'sympathy') < 1) err('同情標記已經全部放到地圖上了');
        if (!R.canPlace(g, p.id, c, 'sympathy')) err('要塞所在的空地只有侯爵夫人能放置棋子（6.2.2）');
        const w = g.board[c].warriors; if (!--w[p.id]) delete w[p.id]; // 移除自己的 1 個戰士（回供應區）；不花支持者、不受戒嚴影響
        R.place(g, p.id, c, 'sympathy');
        R.score(g, p.id, D.alliancePoints(k), '組織');
        alog(g, `${p.name} 在空地 ${c} 組織：放下同情標記`);
      } else err('請選擇移動、戰鬥、招募、組織或結束');
      g.ts.ops++;
    },
  };

  // ---- 回合 ----
  T.turn('alliance', {
    ts: () => ({ ops: 0 }),
    enter: {
      birdsong(g) { g.ts.step = 'revolt'; },
      evening(g) { g.ts.step = 'ops'; },
    },
    drive(g, p) {
      if (g.ts.step !== 'ops') return false;
      if (canOp(g, p)) R.ask(g, p.id, 'ops'); else finishEvening(g, p);
      return true;
    },
    auto(g, p) { // 超時代打：能起義就起義、能擴散就擴散；白天訓練、手牌多就動員（不動鳥牌）。每次只做一件事，做了才回傳 true
      const tryAct = (a) => { try { R.act(structuredClone(g), p.id, a); } catch (e) { if (!e.user) throw e; return false; } R.act(g, p.id, a); return true; };
      const hand = [...p.hand.filter((c) => c.suit !== 'bird'), ...p.hand.filter((c) => c.suit === 'bird')];
      if (g.phase === 'birdsong') {
        if (g.ts.step === 'revolt') for (const clearing of CL) if (tryAct({ type: 'revolt', clearing })) return true;
        for (const clearing of CL) if (tryAct({ type: 'spread', clearing })) return true;
      } else if (g.phase === 'daylight') {
        for (const c of hand) if (tryAct({ type: 'train', card: c.id })) return true;
        if (hand.length > 2 && hand[0].suit !== 'bird') return tryAct({ type: 'mobilize', card: hand[0].id });
      }
      return false;
    },
  });
  T.idle.add('revolt'); T.idle.add('spread'); // 這兩個步驟在等玩家，可以 end-phase

  // ---- 8.2.4 基地被移除 ----
  R.PENDING['supporters-trim'] = { // 最後一個基地離開、支持者超過 5 張：自己選要棄哪些。是否問只看公開資訊（張數與基地）
    stale: (g, pend) => g.players.find((q) => q.id === pend.who).supporters.length <= pend.keep,
    view: (g, pend, p) => ({ n: p.supporters.length - pend.keep, cards: p.supporters.map((c) => c.id) }),
    auto: (g, pend, p) => ({ type: 'supporters-trim', cards: p.supporters.slice(pend.keep).map((c) => c.id) }), // 留最早的 5 張
    respond(g, pend, p, a) {
      const n = p.supporters.length - pend.keep, ids = a.cards;
      if (!Array.isArray(ids) || ids.length !== n || new Set(ids).size !== n || ids.some((id) => !p.supporters.some((c) => c.id === id))) err(`請選擇 ${n} 張要棄掉的支持者`);
      spend(g, p, ids.map((id) => p.supporters.find((c) => c.id === id)));
      alog(g, `${p.name} 沒有基地，支持者棄到 ${pend.keep} 張`);
    },
  };
  function baseRemoved(g, p, suit) {
    const gone = p.supporters.filter((c) => fits(c, suit)); // 含鳥牌
    spend(g, p, gone);
    const lose = Math.ceil(p.officers / 2); // 一半，進位：回供應區
    p.officers -= lose;
    alog(g, `${p.name} 的${suit}基地被移除：棄 ${gone.length} 張支持者、失去 ${lose} 名軍官`);
    if (!basesAt(g, p).length && p.supporters.length > A.stackCap) R.ask(g, p.id, 'supporters-trim', { keep: A.stackCap });
  }

  // ---- 8.2.6 憤怒 ----
  const outrageCards = (p, c) => p.hand.filter((x) => fits(x, MAP[c].suit));
  const outrage = (g, c, by) => R.ask(g, by, 'outrage', { clearing: c }); // by 一定是「另一位玩家」：removed 的 by 是動手的人、entered 不會叫到移動者自己；聯盟玩家離開的情況交給 stale
  R.PENDING.outrage = {
    stale: (g) => !allied(g), // 聯盟玩家已經離開
    empty: (g, pend, p) => !outrageCards(p, pend.clearing).length,
    view: (g, pend, p) => ({ clearing: pend.clearing, cards: outrageCards(p, pend.clearing).map((x) => x.id) }),
    auto: (g, pend, p) => { const o = outrageCards(p, pend.clearing); return { type: 'outrage', card: (o.find((x) => x.suit !== 'bird') ?? o[0])?.id ?? null }; },
    respond(g, pend, p, a) {
      const o = outrageCards(p, pend.clearing), al = allied(g);
      if (o.length) {
        const card = a.card == null ? (o.length === 1 ? o[0] : err('請選擇要交出的牌')) : o.find((x) => x.id === a.card) ?? err('要交一張花色和這個空地相符的牌（鳥牌通用）給支持者堆'); // 只有一張相符就不必指定（自動）；不能放棄
        p.hand.splice(p.hand.indexOf(card), 1);
        stack(g, al, [card]);
        alog(g, `${p.name} 的行動引起憤怒：交了 1 張牌給 ${al.name} 的支持者堆`);
      } else {
        if (a.card != null) err('你沒有花色相符的牌，不能交別的牌');
        al.shown.push({ of: p.id, cards: p.hand.map((x) => ({ id: x.id, name: x.name, suit: x.suit, kind: x.kind })) }); // 只有聯盟玩家看得到（PRIVATE）
        al.shown.splice(0, al.shown.length - SHOWN_KEEP); // ponytail: 只留最近 SHOWN_KEEP 次展示，聯盟玩家要的話自己記；要完整紀錄就去掉這行
        drawToStack(g, al, 1);
        alog(g, `${p.name} 的行動引起憤怒：沒有相符的牌，手牌展示給 ${al.name}，${al.name} 從牌堆抽 1 張進支持者堆`);
      }
    },
  };

  // ---- 掛進核心 ----
  F.setup = (g, p) => { drawToStack(g, p, A.startSupporters); return `${p.name} 抽 ${A.startSupporters} 張牌放進支持者堆`; }; // 8.3.4；沒有地圖上的設定
  F.removed = (g, p, c, gone, by) => { // 敵人移除了聯盟的建築或標記（戰鬥、Favor、其他效果都走核心的 strike）
    for (const x of gone) {
      if (x.type === 'base') baseRemoved(g, p, MAP[c].suit);
      else if (x.type === 'sympathy') outrage(g, c, by);
    }
  };
  F.entered = (g, p, c, mover) => { if (sympathetic(g, p, c)) outrage(g, c, mover.id); }; // 別人的戰士移進同情空地（放置不算，所以招募、建造不會觸發）
  const init = F.init;
  F.init = (g, p) => { init?.(g, p); p.shown = []; };
  R.PRIVATE.push('supporters', 'shown');

  // ---- view ----
  const view0 = R.view;
  R.view = (g, pid) => {
    const v = view0(g, pid), me = g.players.find((p) => p.id === pid);
    for (const q of v.players) { const x = g.players.find((p) => p.id === q.id); if (x.faction === 'alliance') q.supporterCount = x.supporters.length; } // 張數公開，內容不公開
    if (me?.faction === 'alliance') { v.supporters = me.supporters.map((c) => ({ ...c })); v.shown = structuredClone(me.shown); }
    return v;
  };
}

module.exports = { install };
