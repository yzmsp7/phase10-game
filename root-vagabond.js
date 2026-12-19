'use strict';
// 神秘遊俠的回合（規則書第 9 章與附錄 E.1 到 E.3，只含基本遊戲的三個角色）。install(R, T)：R = root.js 的 module 物件，T = root-game.js 回合骨架的工具與登記處。
// 狀態都在玩家物件 p（公開，只有 questDeck 私有）：p.character、p.loc = { clearing } | { forest }（指示物不是戰士，9.2.2）、p.inv = [{ id, kind, up, zone }]（zone = satchel | track | damaged；up = false 是已耗盡）、
//   p.rel = { 玩家 id: 0..3 | -1 }（0 冷漠、1 到 2 升級格、3 友好、-1 敵對箱）、p.questsUp（3 張面朝上）/ p.questsDone / p.questDeck（牌序是祕密，連他自己也不知道，9.3.3）、p.coalition（9.2.8 結盟的對象）。
//   廢墟：g.ruins（核心，公開：哪些空地還有廢墟）、g.ruinItems = { 空地: [道具] }（祕密：只有引擎知道，探索時才揭露，9.3.4）。製作道具箱就是每個玩家的 p.items（4.1.2），協助（9.5.4）從那裡拿。
// 每回合進度在 g.ts：鳥鳴 'slip'（9.4.2，可略過）→ 骨架 'free'；白天骨架的 'play'；傍晚 'hand'（抽牌後棄牌）→ 'cap'（9.6.4 道具上限）→ 骨架 'end'。g.ts.aids[pid] = 這回合對 pid 還沒拿去升級的協助次數（9.2.9 I.a）。
// 指示物不走核心的 R.move：不是戰士，所以不用統治（9.2.3 輕盈）、也不會觸發 FACTIONS[f].entered（憤怒只管戰士，8.2.6）。帶盟友的戰士走才用 R.shift。
// 動作（白天，都是回合玩家的自由動作，payload 欄位）：move{to, ally?{pid,n}} battle{target?, ally?} explore aid{target, card, item, take?} quest{quest, reward:'vp'|'cards'} strike{target?, piece?} repair{item} craft{card} special{target | card | items?}（Steal / Day Labor / Hideout）、
//   arrange{item, to:'track'|'satchel'}（任何階段）、activate-dominance{card, target?}；鳥鳴 slip{clearing | forest, ally?}。待決定：vb-character、vb-forest、vb-refresh{items}、vb-damage{items, ally}、vb-sweep{items}、vb-trim{items}。道具的 id 在 p.inv。
// ponytail: 面朝上、沒損壞的茶、錢袋、背包能隨時在軌道與背包間搬（9.2.5 III），引擎在「拿到、翻回、修好、傍晚抽牌前」自動放上軌道（上軌道只有好處：不佔道具上限、背包 +2、X 加抽牌）；arrange 只給想自己搬的玩家。
// 暗中資訊：道具、關係、任務全是公開的（在他的板上）。祕密只有兩個：任務牌堆的順序、廢墟底下的道具；偷來與協助給出去的牌名只有收牌的人知道，log 不寫。沒有任何一個決定取決於別人的手牌，所以不需要誘餌。
const { randomInt } = require('node:crypto');
const D = require('./root-data');
const { err, shuffle } = require('./game');
const { MAP, VAGABOND: V } = D;

const HOSTILE = V.relations.hostile, ALLIED = V.relations.allied;
const fits = (card, suit) => card.suit === suit || card.suit === 'bird'; // 2.1.1 鳥牌是萬用花色
const PRIORITY = ['torch', 'boot', 'sword', 'crossbow', 'hammer', 'tea', 'bag', 'coins']; // 機器人翻面時的先後（越前面越想先用）
const KINDS = ['coins', 'tea', 'bag', 'hammer', 'crossbow', 'boot', 'torch', 'sword']; // 機器人受損時的先後（越前面越不心疼）

function install(R, T) {
  const F = R.FACTIONS.vagabond, { byId } = T;
  const slog = T.log;

  // ---- 道具（9.2.5）----
  const intact = (p) => p.inv.filter((i) => i.zone !== 'damaged');
  const tracked = (p, kind) => p.inv.filter((i) => i.zone === 'track' && i.kind === kind).length;
  const room = (p, it) => !!V.trackCap[it.kind] && it.up && tracked(p, it.kind) < V.trackCap[it.kind]; // 9.3.5 I：每條軌道最多 3 個，只放面朝上的 T、X、B
  // 新道具與修好的道具：能放軌道就放軌道，不然放背包。軌道與背包之間可以自由搬（arrange），所以自動選軌道不吃虧
  const place = (p, it) => { it.zone = room(p, it) ? 'track' : 'satchel'; };
  function give(p, kind) { const it = { id: p.nextItem++, kind, up: true, zone: 'satchel' }; place(p, it); p.inv.push(it); return it; }
  const ready = (p, kind) => p.inv.filter((i) => i.kind === kind && i.up && i.zone !== 'damaged').sort((a, b) => (a.zone === 'satchel' ? 0 : 1) - (b.zone === 'satchel' ? 0 : 1)); // 背包的先用：留著軌道上的 X、B 繼續算加成
  const canSpend = (p, kinds) => { const need = {}; for (const k of kinds) need[k] = (need[k] || 0) + 1; return Object.entries(need).every(([k, n]) => ready(p, k).length >= n); };
  const flip = (it) => { it.up = false; if (it.zone === 'track') it.zone = 'satchel'; }; // 9.5：耗盡軌道上的 X、T、B 就搬進背包
  function spend(p, kinds) { const used = []; for (const k of kinds) used.push(ready(p, k).find((i) => !used.includes(i))); used.forEach(flip); }
  const damageItems = (p, its) => { for (const it of its) it.zone = 'damaged'; };
  const autoDamage = (p, n) => [...intact(p)].sort((a, b) => (a.up - b.up) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)).slice(0, n); // 先壞已耗盡的
  const park = (p) => { for (const it of p.inv) if (it.zone === 'satchel' && room(p, it)) it.zone = 'track'; };
  const loose = (p) => p.inv.filter((i) => i.zone !== 'track'); // 9.6.4：背包與損壞箱
  const limit = (p) => V.itemLimit + V.itemLimitPerBag * p.inv.filter((i) => i.kind === 'bag' && i.zone === 'track' && i.up).length;
  const pickIds = (list, ids, n, what) => { // 玩家送來一串道具 id，要剛好 n 個、不重複、都在 list 裡
    if (!Array.isArray(ids) || ids.length !== n || new Set(ids).size !== n) err(`請選 ${n} 個${what}`);
    return ids.map((id) => list.find((i) => i.id === id) ?? err(`選的道具不是${what}`));
  };

  // ---- 位置 ----
  const needClearing = (p) => p.loc.clearing ?? err('你在森林裡，這個動作要在空地做');
  const suitOf = (c) => MAP[c].suit;
  const near = (p) => (p.loc.clearing ? { clearings: MAP[p.loc.clearing].adj, forests: D.CLEARING_FORESTS[p.loc.clearing] } : { clearings: D.FOREST_CLEARINGS[p.loc.forest], forests: D.FOREST_ADJ[p.loc.forest] });
  const hasPiece = (g, c, pid) => (g.board[c].warriors[pid] || 0) > 0 || g.board[c].buildings.some((x) => x.pid === pid) || g.board[c].tokens.some((x) => x.pid === pid);
  const withPieces = (g, p, c) => g.players.filter((q) => q.id !== p.id && q.in && hasPiece(g, c, q.id)).map((q) => q.id);
  const hostile = (p, pid) => p.rel[pid] === HOSTILE;
  const hostileAt = (g, p, c) => g.players.some((q) => q.id !== p.id && hostile(p, q.id) && (g.board[c].warriors[q.id] || 0) > 0); // 9.2.9 III.b

  const setRel = (g, p, pid, r) => { p.rel[pid] = r; if (g.ts.aids) delete g.ts.aids[pid]; }; // 關係變了，之前累積的協助次數作廢（9.2.9 I.a 只算「現在這一格」的升級）
  // 9.2.9 II.b：移動（含溜進空地）時，可以從出發空地帶一位友好玩家的戰士同行。先驗證，回傳 { q, from, n }
  function allyPlan(g, p, spec) {
    if (spec == null) return null;
    const q = g.players.find((x) => x.id === spec.pid && x.id !== p.id && x.in), from = p.loc.clearing;
    if (!q || p.rel[q.id] !== ALLIED) err('只能帶友好玩家的戰士');
    if (!from) err('森林裡沒有戰士可以帶');
    if (!Number.isInteger(spec.n) || spec.n < 1 || (g.board[from].warriors[q.id] || 0) < spec.n) err('出發的空地沒有這麼多盟友的戰士');
    return { q, from, n: spec.n };
  }

  // ---- 開局（9.3）：角色 → 森林，其餘（任務、廢墟、道具、關係）在選完森林後一次結算 ----
  F.init = (g, p) => {
    const ruinItems = shuffle([...V.ruinItems]); // 9.3.4：祕密洗牌，連神秘遊俠自己也不知道哪個在哪
    g.ruinItems = Object.fromEntries(g.ruins.map((c, i) => [c, [ruinItems[i]]]));
    Object.assign(p, { character: null, loc: null, inv: [], nextItem: 0, rel: Object.fromEntries(g.players.filter((q) => q !== p).map((q) => [q.id, 0])), questDeck: shuffle(D.buildQuests()), questsUp: [], questsDone: [], coalition: null, gone: [] }); // gone = 9.6.4 永久移除的道具（公開）
  };
  F.setup = (g, p) => { R.ask(g, p.id, 'vb-character'); };
  R.PENDING['vb-character'] = { // 9.3.1、9.3.5
    view: () => ({ characters: Object.keys(V.characters) }),
    auto: () => ({ type: 'vb-character', character: Object.keys(V.characters)[0] }),
    respond(g, pend, p, a) {
      if (typeof a.character !== 'string' || !Object.hasOwn(V.characters, a.character)) err('請選擇一個角色');
      p.character = a.character;
      for (const k of V.characters[a.character].items) give(p, k); // 9.3.5：起始道具全部面朝上，T、X、B 上軌道，其他進背包
      R.ask(g, p.id, 'vb-forest');
      g.setup.said.push(`${p.name} 選擇了角色 ${V.characters[a.character].name}`);
    },
  };
  R.PENDING['vb-forest'] = { // 9.3.2
    view: () => ({ forests: Object.keys(D.FOREST_CLEARINGS).map(Number) }),
    auto: () => ({ type: 'vb-forest', forest: 1 }),
    respond(g, pend, p, a) {
      if (!Number.isInteger(a.forest) || !D.FOREST_CLEARINGS[a.forest]) err('請選擇一個森林');
      p.loc = { forest: a.forest };
      for (let i = 0; i < V.questsFaceUp; i++) p.questsUp.push(p.questDeck.pop()); // 9.3.3
      g.setup.said.push(`${p.name} 把指示物放在森林 ${a.forest}`);
    },
  };

  // ---- 8.x 沒有，這裡是 9.4 鳥鳴 ----
  const exhausted = (p) => p.inv.filter((i) => !i.up); // 9.4.1 字面：任何面朝下的道具（損壞箱裡的也算，翻面後仍是損壞）
  R.PENDING['vb-refresh'] = {
    view: (g, pend, p) => ({ n: pend.n, items: exhausted(p).map((i) => i.id) }),
    auto: (g, pend, p) => ({ type: 'vb-refresh', items: exhausted(p).sort((a, b) => ((a.zone === 'damaged') - (b.zone === 'damaged')) || PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind)).slice(0, pend.n).map((i) => i.id) }),
    respond(g, pend, p, a) {
      const its = pickIds(exhausted(p), a.items, pend.n, '已耗盡的道具');
      for (const it of its) it.up = true;
      park(p);
      slog(g, `${p.name} 翻回 ${its.length} 個道具`);
    },
  };
  T.act('slip', { phase: 'birdsong', steps: ['slip'], faction: 'vagabond' }, (g, p, a) => { // 9.4.2：不花靴子，也不付敵對的額外靴子
    const n = near(p), inClearing = a.clearing != null;
    if (inClearing) { if (!Number.isInteger(a.clearing) || !n.clearings.includes(a.clearing)) err('只能溜到相鄰的空地或森林'); }
    else if (a.forest != null) { if (!Number.isInteger(a.forest) || !n.forests.includes(a.forest)) err('只能溜到相鄰的空地或森林'); }
    else err('請選擇要溜進的空地或森林');
    const ally = inClearing ? allyPlan(g, p, a.ally) : a.ally == null ? null : err('帶盟友要溜進空地');
    const from = p.loc.clearing;
    p.loc = inClearing ? { clearing: a.clearing } : { forest: a.forest };
    g.ts.step = 'free';
    slog(g, `${p.name} 溜進${inClearing ? `空地 ${a.clearing}` : `森林 ${a.forest}`}`);
    if (ally) R.shift(g, ally.q.id, from, a.clearing, ally.n, p.id);
  });
  T.idle.add('slip');

  // ---- 9.5 白天 ----
  const dayAct = (name, fn) => T.act(name, { phase: 'daylight', faction: 'vagabond' }, fn);
  dayAct('move', (g, p, a) => { // 9.5.1：一個靴子，目的地有任何敵對玩家的戰士再加一個；不能進森林；輕盈（9.2.3）不看誰統治
    const to = T.clearing(a.to);
    if (!near(p).clearings.includes(to)) err('只能移到相鄰的空地（河流不是道路，也不能用移動進森林）');
    const cost = hostileAt(g, p, to) ? 2 : 1;
    if (ready(p, 'boot').length < cost) err(`靴子不夠：要 ${cost} 個面朝上、沒損壞的靴子`);
    const ally = allyPlan(g, p, a.ally);
    spend(p, Array(cost).fill('boot'));
    p.loc = { clearing: to };
    slog(g, `${p.name} 移到空地 ${to}`);
    if (ally) R.shift(g, ally.q.id, ally.from, to, ally.n, p.id);
  });
  dayAct('battle', (g, p, a) => { // 9.5.2：一個劍；4.3 的「有戰士或指示物」由核心的 pawn 掛鉤接
    const c = needClearing(p);
    if (a.clearing != null && a.clearing !== c) err('神秘遊俠只能在自己所在的空地戰鬥');
    if (!canSpend(p, ['sword'])) err('沒有可用的劍（要面朝上、沒損壞）');
    const target = T.pickTarget(a.target, T.foesAt(g, p.id, c));
    let ally;
    if (a.ally != null) { // 9.2.9 II.c：只有發動戰鬥的時候；盟友不能是防守方
      const q = g.players.find((x) => x.id === a.ally && x.id !== p.id && x.in);
      if (!q || p.rel[q.id] !== ALLIED) err('只能借用友好玩家的戰士');
      if (q.id === target) err('友好玩家是防守方時不能把他的戰士當自己的');
      if (!(g.board[c].warriors[q.id] || 0)) err('那位盟友在戰鬥的空地沒有戰士');
      ally = q.id;
    }
    spend(p, ['sword']);
    R.startBattle(g, p.id, c, target, ally ? { ally } : undefined);
  });
  dayAct('explore', (g, p) => { // 9.5.3
    const c = needClearing(p);
    if (!g.ruins.includes(c)) err('這個空地沒有廢墟');
    if (!canSpend(p, ['torch'])) err('沒有可用的火把');
    spend(p, ['torch']);
    const kind = g.ruinItems[c].shift();
    give(p, kind);
    if (!g.ruinItems[c].length) { delete g.ruinItems[c]; g.ruins.splice(g.ruins.indexOf(c), 1); } // 拿走最後一個就移除廢墟（格位空出來）
    slog(g, `${p.name} 探索空地 ${c} 的廢墟，找到 ${kind}${g.ruins.includes(c) ? '' : '，廢墟移除了'}`);
    R.score(g, p.id, 1, '探索');
  });
  dayAct('aid', (g, p, a) => { // 9.5.4
    const c = needClearing(p), q = g.players.find((x) => x.id === a.target && x.id !== p.id && x.in);
    if (!q || !hasPiece(g, c, q.id)) err('要協助在這個空地有棋子的玩家');
    const card = p.hand.find((x) => x.id === a.card) ?? err('你沒有這張牌');
    if (!fits(card, suitOf(c))) err('要給一張花色和所在空地相符的牌（鳥牌通用）');
    const it = p.inv.find((i) => i.id === a.item && i.up && i.zone !== 'damaged') ?? err('請選一個面朝上、沒損壞的道具來耗盡');
    const take = a.take ?? null;
    if (take != null && !q.items.includes(take)) err('對方的製作道具箱沒有這個道具');
    flip(it);
    p.hand.splice(p.hand.indexOf(card), 1); q.hand.push(card); // 牌名只有收牌的人知道
    if (take != null) { q.items.splice(q.items.indexOf(take), 1); give(p, take); }
    slog(g, `${p.name} 協助 ${q.name}，給了 1 張牌${take != null ? `，拿走製作道具箱的 ${take}` : ''}`);
    const r = p.rel[q.id];
    if (r === ALLIED) R.score(g, p.id, V.relations.alliedAidVp, '協助友好玩家'); // 9.2.9 II.a
    else if (r !== HOSTILE) { // 9.2.9 I：同一回合協助夠次數才升一格；一次協助只算一次升級
      const n = g.ts.aids[q.id] = (g.ts.aids[q.id] || 0) + 1;
      if (n >= V.relations.aids[r]) { setRel(g, p, q.id, r + 1); slog(g, `${p.name} 與 ${q.name} 的關係升級${r + 1 === ALLIED ? '，成為友好' : ''}`); R.score(g, p.id, V.relations.points[r], '關係升級'); }
    }
  });
  dayAct('quest', (g, p, a) => { // 9.5.5
    const c = needClearing(p), qi = p.questsUp.findIndex((x) => x.id === a.quest);
    if (qi < 0) err('沒有這張任務');
    const q = p.questsUp[qi];
    if (q.suit !== suitOf(c)) err('任務的花色要和你所在的空地一樣');
    if (!canSpend(p, q.items)) err('任務要的道具不夠（要面朝上、沒損壞）');
    if (a.reward !== 'vp' && a.reward !== 'cards') err('請選擇獎勵：vp（每張已完成的同花色任務 1 分）或 cards（抽 2 張）');
    spend(p, q.items);
    p.questsUp.splice(qi, 1); p.questsDone.push(q);
    const fresh = p.questDeck.pop(); if (fresh) p.questsUp.push(fresh);
    slog(g, `${p.name} 完成任務 ${q.name}（${q.suit}）`);
    if (a.reward === 'vp') R.score(g, p.id, p.questsDone.filter((x) => x.suit === q.suit).length, '任務'); else R.draw(g, p.id, V.questDraw);
  });
  dayAct('strike', (g, p, a) => { // 9.5.6：移除一個戰士；他沒有戰士才能改移除一個建築或標記
    const c = needClearing(p), q = byId(g, T.pickTarget(a.target, withPieces(g, p, c)));
    if (!canSpend(p, ['crossbow'])) err('沒有可用的十字弓');
    let chosen;
    if ((g.board[c].warriors[q.id] || 0) && a.piece != null) err('對方在這個空地有戰士，只能移除戰士');
    if (!(g.board[c].warriors[q.id] || 0)) {
      const mine = [...g.board[c].buildings, ...g.board[c].tokens].filter((x) => x.pid === q.id).map((x) => x.type);
      chosen = [a.piece ?? mine[0]];
      if (!mine.includes(chosen[0])) err('那個建築或標記不在這個空地');
    }
    spend(p, ['crossbow']);
    const r = R.strike(g, c, q.id, 1, chosen, p.id); // 移除敵方的唯一出口：憤怒、基地、敵對都在裡面
    R.score(g, p.id, r.pieces.length, '移除敵方建築或標記'); // 3.2.1
    if (q.faction === 'marquise' && r.warriors) R.hospital(g, c, r.warriors);
    slog(g, `${p.name} 在空地 ${c} 射擊 ${q.name}，移除 ${r.warriors ? '1 個戰士' : r.pieces[0].type}`);
  });
  dayAct('repair', (g, p, a) => { // 9.5.7
    const it = p.inv.find((i) => i.id === a.item && i.zone === 'damaged') ?? err('請選一個損壞的道具');
    if (!canSpend(p, ['hammer'])) err('沒有可用的錘子');
    spend(p, ['hammer']);
    place(p, it);
    slog(g, `${p.name} 修好了 1 個 ${it.kind}`);
  });
  dayAct('craft', (g, p, a) => { // 9.2.1、9.5.8：每個製作費要一個錘子，錘子都是所在空地的花色；不走核心的建築製作
    const c = needClearing(p), card = p.hand.find((x) => x.id === a.card) ?? err('你沒有這張牌');
    if (card.kind === 'ambush') err('伏擊牌不能製作');
    if (card.kind === 'dominance') err('支配卡不能製作');
    if (card.cost.some((s) => s !== 'wild' && s !== suitOf(c))) err('錘子都是所在空地的花色，這張牌有別的花色的製作費');
    const hammers = card.cost.map(() => 'hammer');
    if (!canSpend(p, hammers)) err('錘子不夠');
    R.CRAFT[card.kind].check(g, p, card);
    spend(p, hammers);
    p.hand.splice(p.hand.indexOf(card), 1);
    slog(g, `${p.name} 製作了 ${card.name}`);
    R.CRAFT[card.kind].apply(g, p, card);
  });
  T.act('arrange', { faction: 'vagabond' }, (g, p, a) => { // 9.2.5 III：面朝上、沒損壞的 T、X、B 可以隨時在軌道與背包之間搬
    const it = p.inv.find((i) => i.id === a.item) ?? err('沒有這個道具');
    if (!V.trackCap[it.kind]) err('只有茶、錢袋和背包能放在軌道上');
    if (!it.up || it.zone === 'damaged') err('只能搬面朝上、沒損壞的道具');
    if (a.to === 'track') { if (it.zone === 'track') err('已經在軌道上了'); if (tracked(p, it.kind) >= V.trackCap[it.kind]) err('這條軌道滿了'); it.zone = 'track'; }
    else if (a.to === 'satchel') { if (it.zone !== 'track') err('已經在背包裡了'); it.zone = 'satchel'; }
    else err('請選擇 track 或 satchel');
  });

  // ---- 9.5.9 特殊動作（附錄 E）：每個角色先驗證、回傳結算函式 ----
  const SPECIAL = {
    thief(g, p, a) { // E.1.2
      const c = needClearing(p), q = byId(g, T.pickTarget(a.target, withPieces(g, p, c)));
      if (!q.hand.length) err('對方沒有手牌');
      return () => { const [card] = q.hand.splice(g.forceIdx?.length ? g.forceIdx.shift() : randomInt(q.hand.length), 1); p.hand.push(card); slog(g, `${p.name} 從 ${q.name} 手上偷了 1 張牌`); }; // 牌名只有他知道
    },
    tinker(g, p, a) { // E.2.2
      const c = needClearing(p), card = g.discard.find((x) => x.id === a.card && fits(x, suitOf(c))) ?? err('棄牌堆沒有這張符合空地花色的牌（鳥牌一律可以拿）');
      return () => { g.discard.splice(g.discard.indexOf(card), 1); p.hand.push(card); slog(g, `${p.name} 從棄牌堆拿了 1 張牌`); };
    },
    ranger(g, p, a) { // E.3.2：修好三個（不夠三個就全修），然後立刻結束白天
      const dmg = p.inv.filter((i) => i.zone === 'damaged'), n = Math.min(V.restRepairs, dmg.length), its = pickIds(dmg, a.items ?? dmg.slice(0, n).map((i) => i.id), n, '損壞的道具'); // 沒指定就修最前面的
      return () => { for (const it of its) place(p, it); slog(g, `${p.name} 躲起來修好了 ${its.length} 個道具，結束白天`); T.endPhase(g); };
    },
  };
  dayAct('special', (g, p, a) => {
    const run = SPECIAL[p.character](g, p, a);
    if (!canSpend(p, ['torch'])) err('沒有可用的火把');
    spend(p, ['torch']);
    run();
  });

  // ---- 9.2.8 支配卡與結盟：4 人以上，神秘遊俠啟動支配卡改成跟分數最少的玩家結盟 ----
  T.act('activate-dominance', { phase: 'daylight', faction: 'vagabond' }, (g, p, a) => {
    if (p.dominance) err('你已經啟動了一張支配卡，不能換成別張');
    if (p.vp < D.DOMINANCE_VP) err(`要至少 ${D.DOMINANCE_VP} 分才能啟動支配卡`);
    const card = p.hand.find((c) => c.id === a.card && c.kind === 'dominance') ?? err('你手上沒有這張支配卡');
    let partner = null; // 9.2.8 只寫 4 人以上才結盟；少於 4 人照 3.3.1 一般規則只是啟動（他不統治空地，標準的勝利條件他永遠達不成）
    if (g.players.length >= 4) {
      const others = g.players.filter((q) => q.id !== p.id && q.in), low = Math.min(...others.map((q) => q.vp)), tied = others.filter((q) => q.vp === low);
      partner = tied.length === 1 && a.target == null ? tied[0] : tied.find((q) => q.id === a.target) ?? err('請從分數最少的玩家中選一位結盟');
      if (partner.dominance) err('不能和已經啟動支配卡的玩家結盟');
    }
    p.hand.splice(p.hand.indexOf(card), 1);
    p.dominance = card; p.noScore = true; // 3.3.1：放進打出區、移除計分標記
    if (partner) { p.coalition = partner.id; if (hostile(p, partner.id)) setRel(g, p, partner.id, 0); } // 9.2.8；9.2.9 III.d 敵對的對象結盟後回到冷漠
    slog(g, `${p.name} 啟動了支配卡（${card.suit}）${partner ? `，與 ${partner.name} 結盟` : ''}，不能再得分`);
  });

  // ---- 9.2.2 / 9.2.4 / 9.2.6 / 9.2.7 / 9.2.9 戰鬥（核心掛鉤）----
  F.pawn = (p, c) => p.loc?.clearing === c;
  F.cap = (g, p, b) => p.inv.filter((i) => i.kind === 'sword' && i.zone !== 'damaged').length + (b.attacker === p.id && b.ally ? g.board[b.clearing].warriors[b.ally] || 0 : 0); // 9.2.6、9.2.9 II.c；0 = 毫無防備（9.2.4）
  const opponent = (b, pid) => (pid === b.attacker ? b.defender : b.attacker);
  R.PENDING['vb-damage'] = { // 9.2.7：每個命中損壞一個道具；帶著盟友時可以改成移除盟友的戰士（9.2.9 II.d）
    view: (g, pend, p) => ({ n: pend.n, ally: pend.ally, items: intact(p).map((i) => i.id) }),
    auto: (g, pend, p) => ({ type: 'vb-damage', items: autoDamage(p, pend.n).map((i) => i.id), ally: 0 }),
    respond(g, pend, p, a) {
      const k = a.ally ?? 0;
      if (!Number.isInteger(k) || k < 0 || k > Math.min(pend.n, pend.ally)) err('盟友最多只能承受這麼多命中');
      const its = pickIds(intact(p), a.items ?? [], Math.min(pend.n - k, intact(p).length), '沒損壞的道具'); // 沒移給盟友的命中一定要損壞道具；沒道具可壞就忽略
      g.battle.choice[p.id] = { items: its.map((i) => i.id), ally: k };
    },
  };
  F.hits = {
    ask(g, p, b, n) { // 沒有選擇（每個命中只能壞一個、而且壞的就是全部）就不問
      const u = intact(p).length, ally = b.attacker === p.id && b.ally ? g.board[b.clearing].warriors[b.ally] || 0 : 0;
      if (u > n || (ally > 0 && u > 0)) R.ask(g, p.id, 'vb-damage', { n, ally });
    },
    apply(g, p, b, n) {
      const ch = b.choice[p.id] ?? { items: autoDamage(p, n).map((i) => i.id), ally: 0 };
      const its = ch.items.map((id) => p.inv.find((i) => i.id === id));
      damageItems(p, its);
      if (ch.ally) { R.strike(g, b.clearing, b.ally, ch.ally, [], opponent(b, p.id)); if (byId(g, b.ally).faction === 'marquise') R.hospital(g, b.clearing, ch.ally); } // 動手的是敵人，所以不算神秘遊俠移除盟友（9.2.9 II.d 蓋過 III）
      b.dmg = (b.dmg ?? 0) + its.length; b.allyLost = (b.allyLost ?? 0) + ch.ally;
      return { warriors: ch.ally, pieces: [], log: `${p.name} 損壞了 ${its.length} 個道具${ch.ally ? `，盟友失去 ${ch.ally} 個戰士` : ''}` };
    },
  };
  F.dealt = (g, p, q, c, r) => { // p 在空地 c 移除了 q 的棋子 r
    const wasHostile = hostile(p, q.id);
    if (r.warriors && !wasHostile) { setRel(g, p, q.id, HOSTILE); slog(g, `${q.name} 對 ${p.name} 變成敵對`); } // 9.2.9 III
    const free = r.warriors && !wasHostile ? 1 : 0; // 讓他變敵對的那個戰士不計分
    if (g.battle && g.players[g.active].id === p.id && p.rel[q.id] === HOSTILE) R.score(g, p.id, r.warriors - free + r.pieces.length, '惡名'); // 9.2.9 III.a：戰鬥中、自己的回合；建築與標記的 1 分核心已經給了，這裡再加
  };
  F.battleEnd = (g, p, b) => { // 9.2.9 II.d：移除盟友戰士的次數比損壞道具多，盟友在戰鬥結束時變敵對
    if (b.attacker === p.id && b.ally && (b.allyLost ?? 0) > (b.dmg ?? 0)) { setRel(g, p, b.ally, HOSTILE); slog(g, `${byId(g, b.ally).name} 對 ${p.name} 變成敵對（盟友損失太重）`); }
  };

  // ---- 9.2.2 I 全面移除 ----
  R.PENDING['vb-sweep'] = {
    view: (g, pend, p) => ({ n: pend.n, items: intact(p).map((i) => i.id) }),
    auto: (g, pend, p) => ({ type: 'vb-sweep', items: autoDamage(p, pend.n).map((i) => i.id) }),
    respond(g, pend, p, a) { damageItems(p, pickIds(intact(p), a.items ?? [], Math.min(pend.n, intact(p).length), '沒損壞的道具')); slog(g, `${p.name} 損壞了 ${Math.min(pend.n, a.items?.length ?? 0)} 個道具`); },
  };
  F.swept = (g, p, c) => { // 規則沒說誰挑，照 9.2.7 由神秘遊俠自己挑；不夠三個壞就全壞，不必問
    if (p.loc?.clearing !== c) return;
    const u = intact(p), n = V.fullRemovalDamage;
    if (u.length <= n) { damageItems(p, u); slog(g, `${p.name} 受到全面移除，損壞 ${u.length} 個道具`); } else R.ask(g, p.id, 'vb-sweep', { n });
  };
  F.gain = (g, p, item) => { give(p, item); }; // 9.2.1：製作的道具直接放進他的板

  // ---- 回合 ----
  R.PENDING['vb-trim'] = { // 9.6.4：背包與損壞箱超過上限，自己選要永久移除的
    stale: (g, pend) => { const p = byId(g, pend.who); return loose(p).length <= limit(p); },
    view: (g, pend, p) => ({ n: loose(p).length - limit(p), items: loose(p).map((i) => i.id) }),
    auto: (g, pend, p) => ({ type: 'vb-trim', items: [...loose(p)].sort((a, b) => ((b.zone === 'damaged') - (a.zone === 'damaged')) || (a.up - b.up) || KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind)).slice(0, loose(p).length - limit(p)).map((i) => i.id) }),
    respond(g, pend, p, a) {
      const its = pickIds(loose(p), a.items, loose(p).length - limit(p), '背包或損壞箱裡的道具');
      p.inv = p.inv.filter((i) => !its.includes(i)); p.gone.push(...its.map((i) => i.kind)); // 永久移出遊戲，不回供應區
      slog(g, `${p.name} 的道具超過上限，永久移除 ${its.length} 個`);
    },
  };
  const damaged = (p) => p.inv.filter((i) => i.zone === 'damaged');
  T.turn('vagabond', {
    ts: () => ({ aids: {} }),
    enter: {
      birdsong(g, p) { // 9.4.1 字面：每個「面朝上」的茶（不論在軌道、背包或損壞箱）翻 2 個，再翻 3 個
        const n = V.refreshPerTea * p.inv.filter((i) => i.kind === 'tea' && i.up).length + V.refreshBase, down = exhausted(p);
        if (down.length <= n) { for (const i of down) i.up = true; park(p); } else R.ask(g, p.id, 'vb-refresh', { n });
        g.ts.step = 'slip';
      },
      evening(g, p) { // 9.6.1 休息、9.6.2 抽牌；9.6.3 棄牌與 9.6.4 上限在 drive
        if (p.loc.forest) { const dmg = damaged(p); for (const i of dmg) { i.up = true; place(p, i); } if (dmg.length) slog(g, `${p.name} 在森林休息，修好了 ${dmg.length} 個道具`); }
        park(p);
        R.draw(g, p.id, 1 + p.inv.filter((i) => i.kind === 'coins' && i.zone === 'track' && i.up).length);
        g.ts.step = 'hand';
      },
    },
    drive(g, p) {
      if (g.ts.step === 'hand') { R.discardDownTo(g, p.id, D.HAND_LIMIT); g.ts.step = 'cap'; return true; }
      if (g.ts.step === 'cap') { if (loose(p).length > limit(p)) R.ask(g, p.id, 'vb-trim', {}); g.ts.step = 'end'; return true; }
      return false;
    },
    auto(g, p) { // 超時代打（也是 autoPlay 的機器人）：每次只做一件事，做了才回傳 true。每個動作都耗一個道具，所以一定停得下來
      const go = (a) => { try { R.act(g, p.id, a); } catch (e) { if (!e.user) throw e; return false; } return true; }; // 被拒絕的動作不動狀態（驗證先於結算）
      const c = p.loc.clearing, pick = (l) => l[randomInt(l.length)];
      if (g.phase === 'birdsong') return !c ? false : damaged(p).length ? go({ type: 'slip', forest: D.CLEARING_FORESTS[c][0] }) : false; // 有損壞就躲進森林，傍晚休息
      if (g.phase !== 'daylight') return false;
      if (!c) { if (damaged(p).length) return false; return go({ type: 'move', to: pick(D.FOREST_CLEARINGS[p.loc.forest]) }); }
      const ruin = g.ruins.includes(c), foes = withPieces(g, p, c), mine = p.hand.filter((x) => fits(x, suitOf(c)));
      if (ruin && go({ type: 'explore' })) return true;
      for (const q of p.questsUp) if (go({ type: 'quest', quest: q.id, reward: 'vp' })) return true; // 機器人只拿分；抽 2 張的路徑由 fuzz 的隨機動作蓋到
      for (const x of p.hand) if (go({ type: 'craft', card: x.id })) return true;
      if (mine.length > 1 && foes.length) for (const it of [...p.inv].reverse()) { const q = byId(g, pick(foes)); if (go({ type: 'aid', target: q.id, card: mine[0].id, item: it.id, take: q.items[0] ?? null })) return true; }
      for (const it of damaged(p)) if (go({ type: 'repair', item: it.id })) return true;
      if (p.character === 'thief' && foes.length && go({ type: 'special', target: pick(foes) })) return true;
      if (p.character === 'tinker') { const d = g.discard.find((x) => fits(x, suitOf(c))); if (d && go({ type: 'special', card: d.id })) return true; }
      if (foes.length && randomInt(3) === 0) { if (go({ type: 'strike', target: pick(foes) })) return true; if (go({ type: 'battle', target: pick(foes), ally: p.rel[foes[0]] === ALLIED ? foes[0] : undefined })) return true; }
      if (p.character === 'ranger' && damaged(p).length > 1 && go({ type: 'special' })) return true;
      return damaged(p).length ? false : go({ type: 'move', to: pick(MAP[c].adj) });
    },
  });

  // ---- view：任務牌堆的張數公開，順序不公開（questDeck 在 PRIVATE）----
  R.PRIVATE.push('questDeck');
  const view0 = R.view;
  R.view = (g, pid) => {
    const v = view0(g, pid);
    for (const q of v.players) { const x = byId(g, q.id); if (x.faction === 'vagabond') q.questDeckCount = x.questDeck.length; }
    return v;
  };
}

module.exports = { install };
