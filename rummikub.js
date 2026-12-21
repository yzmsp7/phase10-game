'use strict';
// 拉密（Rummikub）規則引擎與 AI（純邏輯，無 I/O）。
// 介面與 game.js / cats.js / manila.js 一致（create / act / leave / autoPlay / botPlay / view）。
const { randomInt } = require('node:crypto');
const { err } = require('./game');

const COLORS = ['K', 'R', 'B', 'O']; // 黑、紅、藍、橘（經典拉密四色）
const COLOR_NAME = { K: '黑', R: '紅', B: '藍', O: '橘' };
const HAND_SIZE = 14;
const DEFAULT_MELD = 30;
const DEFAULT_ROUNDS = 1;

function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// 106 張牌：4 色 × 1–13 各兩張（104 張）+ 紅／黑百搭各 1 張（2 張）
function deck() {
  const d = [];
  let id = 0;
  for (let copy = 0; copy < 2; copy++) {
    for (const c of COLORS) {
      for (let n = 1; n <= 13; n++) d.push({ id: id++, t: 'n', c, n });
    }
  }
  d.push({ id: id++, t: 'j', c: 'R' });
  d.push({ id: id++, t: 'j', c: 'K' });
  return d;
}

const tilePenalty = (tile) => (tile.t === 'j' ? 30 : tile.n);
const log = (g, m) => { g.log.push(m); if (g.log.length > 50) g.log.shift(); };
const nextIn = (g, i) => {
  const n = g.players.length;
  for (let k = 1; k <= n; k++) {
    const j = (i + k) % n;
    if (g.players[j].in) return j;
  }
  return i;
};

// 驗證並整理一組牌（群組或順子）。
// 回傳 { ok, kind: 'group'|'run', tiles, slots, points, color?, num?, lo?, hi?, reason? }
// 規則：
// - 至少 3 張、至少 1 張數字牌（全場僅 2 張百搭，天然成立）
// - 群組（group）：3 或 4 張，所有數字牌同數字且顏色互異；百搭補缺色，點數 = 該數字 × 張數
// - 順子（run）：3–13 張，所有數字牌同顏色、數字連續且在 1–13 之間（不可 13-1 循環）；
//   若傳入順序已符合合法順子（包含明確百搭位置如 [J,10,11] vs [10,11,J]），保留該精確位置；
//   否則自動依數字排序並用百搭補洞，多出的百搭優先往大數延伸（至 13 為止）以利破冰計分。
function validateSet(tiles) {
  if (!Array.isArray(tiles) || tiles.length < 3) {
    return { ok: false, reason: '每組至少需要 3 張牌' };
  }
  const nat = tiles.filter((x) => x.t === 'n');
  const jokers = tiles.filter((x) => x.t === 'j');
  if (!nat.length) return { ok: false, reason: '每組至少需要 1 張數字牌' };
  if (nat.length + jokers.length !== tiles.length) return { ok: false, reason: '包含無效的牌' };

  // 1) 檢查是否為合法群組
  let groupRes = null;
  if (tiles.length <= 4) {
    const n0 = nat[0].n;
    const sameNum = nat.every((x) => x.n === n0);
    const cols = new Set(nat.map((x) => x.c));
    if (sameNum && cols.size === nat.length) {
      const ordered = [...nat].sort((a, b) => COLORS.indexOf(a.c) - COLORS.indexOf(b.c)).concat(jokers);
      groupRes = {
        ok: true, kind: 'group', num: n0,
        tiles: ordered,
        slots: ordered.map(() => n0),
        points: n0 * tiles.length,
      };
    }
  }

  // 2) 檢查是否為合法順子
  let runRes = null;
  let exactRun = false;
  if (tiles.length <= 13) {
    const c0 = nat[0].c;
    const sameCol = nat.every((x) => x.c === c0);
    const ns = nat.map((x) => x.n);
    if (sameCol && new Set(ns).size === nat.length) {
      // 先驗精確順序（保留玩家指定的百搭頭尾位置）
      const i0 = tiles.findIndex((x) => x.t === 'n');
      const startExact = tiles[i0].n - i0;
      const endExact = startExact + tiles.length - 1;
      if (startExact >= 1 && endExact <= 13 && tiles.every((x, i) => x.t === 'j' || x.n === startExact + i)) {
        exactRun = true;
        const slots = Array.from({ length: tiles.length }, (_, i) => startExact + i);
        runRes = {
          ok: true, kind: 'run', color: c0, lo: startExact, hi: endExact,
          tiles: [...tiles], slots,
          points: (tiles.length * (startExact + endExact)) / 2,
        };
      } else {
        // 未排序的順子：檢查是否能以百搭補洞並排成連續 1..13
        const min = Math.min(...ns), max = Math.max(...ns);
        if (max - min + 1 <= tiles.length) {
          const end = Math.min(13, min + tiles.length - 1);
          const start = end - tiles.length + 1;
          const byNum = new Map(nat.map((x) => [x.n, x]));
          const js = [...jokers];
          const arranged = [];
          const slots = [];
          for (let v = start; v <= end; v++) {
            arranged.push(byNum.get(v) || js.pop());
            slots.push(v);
          }
          runRes = {
            ok: true, kind: 'run', color: c0, lo: start, hi: end,
            tiles: arranged, slots,
            points: (tiles.length * (start + end)) / 2,
          };
        }
      }
    }
  }

  if (groupRes && runRes) {
    // 僅可能出現在「1 數字 + 2 百搭」：若精確順序順子點數 >= 群組則用順子，否則取較高分者
    if (exactRun && runRes.points >= groupRes.points) return runRes;
    return groupRes.points >= runRes.points ? groupRes : runRes;
  }
  if (runRes) return runRes;
  if (groupRes) return groupRes;

  // 給出具體易懂的錯誤原因
  const sameCol = nat.every((x) => x.c === nat[0].c);
  const sameNum = nat.every((x) => x.n === nat[0].n);
  if (sameNum) {
    if (tiles.length > 4) return { ok: false, reason: '同數字群組最多 4 張牌' };
    return { ok: false, reason: '群組內不可有重複顏色' };
  }
  if (sameCol) {
    if (tiles.length > 13) return { ok: false, reason: '順子最多 13 張牌' };
    if (new Set(nat.map((x) => x.n)).size < nat.length) return { ok: false, reason: '順子內不可有重複數字' };
    return { ok: false, reason: '順子數字間隔太大，無法連成順子' };
  }
  return { ok: false, reason: '不是合法的同數字群組或同色順子' };
}

const setKey = (tiles) => tiles.map((x) => x.id).sort((a, b) => a - b).join(',');

function create(players, { meldMin = DEFAULT_MELD, rounds = DEFAULT_ROUNDS } = {}) {
  const g = {
    status: 'play',
    meldMin,
    rounds,
    round: 0,
    starter: randomInt(players.length),
    turn: 0,
    turnNo: 0,
    evNo: 0,
    setSeq: 0,
    passStreak: 0,
    pool: [],
    table: [], // [{ id, kind, tiles, slots, points, ... }]
    lastPlayed: [], // 上一次出牌從手牌打出的 tile IDs（給前端高亮顯示）
    ev: null,
    log: [],
    summary: null,
    winners: null,
    players: players.map(({ id, name }) => ({
      id, name, score: 0, hand: [], melded: false, in: true,
    })),
  };
  startRound(g);
  return g;
}

function startRound(g) {
  g.round++;
  if (g.round > 1) g.starter = nextIn(g, g.starter);
  const d = shuffle(deck());
  g.table = [];
  g.lastPlayed = [];
  g.passStreak = 0;
  g.summary = null;
  g.status = 'play';
  for (const p of g.players) {
    p.hand = p.in ? d.splice(0, HAND_SIZE) : [];
    p.melded = g.meldMin === 0;
  }
  g.pool = d;
  if (!g.players[g.starter]?.in) g.starter = nextIn(g, g.starter);
  g.turn = g.starter;
  g.turnNo++;
  const meldNote = g.meldMin > 0 ? `破冰門檻 ${g.meldMin} 分` : '無破冰門檻';
  log(g, `第 ${g.round}/${g.rounds} 局開始（${meldNote}），由 ${g.players[g.turn].name} 先出牌`);
}

// 結算本局：
// outId != null → 該玩家手牌出完（Rummikub!）獲勝；
// outId == null → 牌池抽乾且全員連續過牌，剩餘手牌點數最低者獲勝。
// 計分（官方零和規則）：
// 設剩餘點數最低者之點數為 minRem（正常出完時為 0）：
// 每位落敗者扣 -(rem - minRem)；獲勝者獲得所有落敗者扣分總和的正分（若多人並列最低點數則平分／各得其份額）。
function endRound(g, outId) {
  const active = g.players.filter((p) => p.in);
  const rems = new Map(active.map((p) => [p.id, p.hand.reduce((sum, t) => sum + tilePenalty(t), 0)]));
  const minRem = outId ? 0 : Math.min(...active.map((p) => rems.get(p.id)));
  const roundWinners = outId ? [outId] : active.filter((p) => rems.get(p.id) === minRem).map((p) => p.id);
  const totalDiff = active.reduce((sum, p) => sum + (rems.get(p.id) - minRem), 0);
  const winGain = roundWinners.length ? Math.round(totalDiff / roundWinners.length) : 0;

  const rows = active.map((p) => {
    const rem = rems.get(p.id);
    const isWin = roundWinners.includes(p.id);
    const delta = isWin ? winGain : -(rem - minRem);
    p.score += delta;
    return {
      id: p.id, name: p.name, rem, delta, score: p.score, isWin,
      hand: [...p.hand],
    };
  }).sort((a, b) => b.isWin - a.isWin || a.rem - b.rem || b.score - a.score);

  const note = outId
    ? `${g.players.find((p) => p.id === outId).name} 清空手牌喊出 Rummikub！`
    : `牌池已空且全員無法出牌，剩餘點數最少者（${minRem} 分）獲勝！`;

  g.summary = { round: g.round, out: outId, winners: roundWinners, rows, note };
  log(g, `第 ${g.round} 局結束：${note}`);

  if (g.round >= g.rounds) {
    const top = Math.max(...active.map((p) => p.score));
    g.winners = active.filter((p) => p.score === top).map((p) => p.id);
    g.status = 'over';
    log(g, `遊戲結束！${active.filter((p) => p.score === top).map((p) => p.name).join('、')} 獲得冠軍！`);
  } else {
    g.status = 'roundEnd';
  }
}

function act(g, pid, a) {
  if (a.type === 'next') {
    if (g.status !== 'roundEnd') err('現在不能開始下一局');
    return startRound(g);
  }
  if (g.status !== 'play') err('遊戲不在進行中');
  const cur = g.players[g.turn];
  if (cur.id !== pid) err('還沒輪到你');

  if (a.type === 'draw') {
    g.lastPlayed = [];
    if (g.pool.length > 0) {
      const tile = g.pool.pop();
      cur.hand.push(tile);
      g.passStreak = 0;
      g.ev = { no: ++g.evNo, kind: 'draw', by: pid, empty: false };
      log(g, `${cur.name} 抽了 1 張牌（剩 ${cur.hand.length} 張）`);
      g.turn = nextIn(g, g.turn);
      g.turnNo++;
      return;
    }
    g.passStreak++;
    g.ev = { no: ++g.evNo, kind: 'draw', by: pid, empty: true };
    log(g, `${cur.name} 無法出牌，跳過回合（牌池已空）`);
    const activeCount = g.players.filter((p) => p.in).length;
    if (g.passStreak >= activeCount) {
      endRound(g, null);
    } else {
      g.turn = nextIn(g, g.turn);
      g.turnNo++;
    }
    return;
  }

  if (a.type !== 'play') err('未知的動作');
  if (!Array.isArray(a.sets) || !a.sets.length) err('請至少排出一組合法的牌組');

  const tableMap = new Map();
  for (const s of g.table) for (const t of s.tiles) tableMap.set(t.id, t);
  const handMap = new Map(cur.hand.map((t) => [t.id, t]));

  const seenIds = new Set();
  const resolvedSets = [];
  for (let i = 0; i < a.sets.length; i++) {
    const raw = a.sets[i];
    if (!Array.isArray(raw) || !raw.length) err(`第 ${i + 1} 組不能是空的`);
    const tiles = [];
    for (const id of raw) {
      if (!Number.isInteger(id)) err('牌的編號格式不對');
      if (seenIds.has(id)) err('同一張牌不能重複出現');
      const tile = tableMap.get(id) || handMap.get(id);
      if (!tile) err('包含不屬於桌面或你手上的牌');
      seenIds.add(id);
      tiles.push(tile);
    }
    const v = validateSet(tiles);
    if (!v.ok) err(`第 ${i + 1} 組不合法：${v.reason}`);
    resolvedSets.push(v);
  }

  // 所有原本就在桌上的牌都必須保留在桌上（不可收回手牌）
  for (const id of tableMap.keys()) {
    if (!seenIds.has(id)) err('原本在桌面上的牌不能收回手牌');
  }

  // 至少要從手牌打出 1 張牌
  const playedIds = [...seenIds].filter((id) => handMap.has(id));
  if (!playedIds.length) err('這回合至少要從手牌打出 1 張牌');

  // 尚未破冰：不可更動桌面原本的牌組，且新打出的牌組總分必須 >= meldMin
  let meldPts = 0;
  if (!cur.melded) {
    const oldKeys = new Map();
    for (const s of g.table) {
      const k = setKey(s.tiles);
      oldKeys.set(k, (oldKeys.get(k) || 0) + 1);
    }
    const matchedOld = new Map();
    for (const s of resolvedSets) {
      const k = setKey(s.tiles);
      const need = oldKeys.get(k) || 0;
      const got = matchedOld.get(k) || 0;
      if (got < need) {
        matchedOld.set(k, got + 1);
      } else {
        // 新組：必須全部來自手牌
        if (s.tiles.some((t) => tableMap.has(t.id))) err('尚未破冰前，不能更動桌面原本的牌組');
        meldPts += s.points;
      }
    }
    for (const [k, need] of oldKeys) {
      if ((matchedOld.get(k) || 0) !== need) err('尚未破冰前，不能更動桌面原本的牌組');
    }
    if (meldPts < g.meldMin) err(`破冰需要至少 ${g.meldMin} 分（目前 ${meldPts} 分）`);
  }

  // 提交新桌面
  const playedSet = new Set(playedIds);
  cur.hand = cur.hand.filter((t) => !playedSet.has(t.id));
  g.table = resolvedSets.map((v) => ({
    id: ++g.setSeq,
    kind: v.kind,
    tiles: v.tiles,
    slots: v.slots,
    points: v.points,
    ...(v.kind === 'run' ? { color: v.color, lo: v.lo, hi: v.hi } : { num: v.num }),
  }));
  const justMelded = !cur.melded;
  cur.melded = true;
  g.passStreak = 0;
  g.lastPlayed = playedIds;
  g.ev = { no: ++g.evNo, kind: 'play', by: pid, count: playedIds.length, melded: justMelded, points: meldPts };

  if (justMelded && g.meldMin > 0) {
    log(g, `${cur.name} 破冰成功！打出 ${playedIds.length} 張牌（${meldPts} 分，剩 ${cur.hand.length} 張）`);
  } else {
    log(g, `${cur.name} 打出 ${playedIds.length} 張牌（剩 ${cur.hand.length} 張）`);
  }

  if (!cur.hand.length) {
    endRound(g, pid);
  } else {
    g.turn = nextIn(g, g.turn);
    g.turnNo++;
  }
}

// 中途退出：把剩餘手牌放回牌池並重洗（106 張牌守恆）；若輪到他則交棒。回傳剩餘在場人數。
function leave(g, pid) {
  const i = g.players.findIndex((p) => p.id === pid);
  const p = g.players[i];
  const alive = () => g.players.filter((q) => q.in).length;
  if (!p?.in) return alive();
  g.pool.push(...p.hand);
  shuffle(g.pool);
  p.hand = [];
  p.in = false;
  p.left = true;
  log(g, `${p.name} 離開了拉密房間，手牌已放回牌池`);
  const left = alive();
  if (g.status === 'play' && left > 1) {
    if (g.turn === i) {
      g.turn = nextIn(g, i);
      g.turnNo++;
    }
    if (!g.pool.length && g.passStreak >= left) endRound(g, null);
  }
  return left;
}

// 超時代打：抽一張牌（若牌池空則跳過）結束回合
function autoPlay(g, pid) {
  if (g.status !== 'play') return;
  const cur = g.players[g.turn];
  if (pid && cur.id !== pid) return;
  act(g, cur.id, { type: 'draw' });
}

// --- 智慧電腦 AI（破冰搜索 + 接牌 + 替換百搭 + 切分順子 + 借牌組新組） ---

// 從一批手牌中產生所有候選合法牌組（限制規模確保毫秒級完成）
function generateCandidateSets(hand, allowJokers = true) {
  const nats = hand.filter((t) => t.t === 'n');
  const jokers = allowJokers ? hand.filter((t) => t.t === 'j') : [];
  const candidates = [];
  const seen = new Set();

  const pushCand = (tiles) => {
    const k = setKey(tiles);
    if (seen.has(k)) return;
    const v = validateSet(tiles);
    if (!v.ok) return;
    seen.add(k);
    candidates.push({ tiles: v.tiles, ids: new Set(v.tiles.map((t) => t.id)), points: v.points, jokersUsed: v.tiles.filter((t) => t.t === 'j').length });
  };

  // 1) 同數字群組（3–4 張）
  const byNum = new Map();
  for (const t of nats) {
    if (!byNum.has(t.n)) byNum.set(t.n, new Map());
    const cm = byNum.get(t.n);
    if (!cm.has(t.c)) cm.set(t.c, t); // 同色重複數字只需代表 1 張（另一張可由外層或另一組取用）
  }
  for (const [, cm] of byNum) {
    const uniq = [...cm.values()];
    // 3 色 / 4 色純數字群組
    if (uniq.length >= 3) {
      if (uniq.length === 4) {
        pushCand(uniq);
        for (let skip = 0; skip < 4; skip++) pushCand(uniq.filter((_, i) => i !== skip));
      } else {
        pushCand(uniq);
      }
    }
    // 2 色 + 1 百搭
    if (jokers.length >= 1 && uniq.length >= 2) {
      for (let i = 0; i < uniq.length; i++) {
        for (let j = i + 1; j < uniq.length; j++) {
          pushCand([uniq[i], uniq[j], jokers[0]]);
        }
      }
    }
    // 1 色 + 2 百搭
    if (jokers.length >= 2 && uniq.length >= 1) {
      for (const t of uniq) pushCand([t, jokers[0], jokers[1]]);
    }
  }

  // 2) 同色順子（長度 3..13）
  const byCol = new Map();
  for (const t of nats) {
    if (!byCol.has(t.c)) byCol.set(t.c, new Map());
    const nm = byCol.get(t.c);
    if (!nm.has(t.n)) nm.set(t.n, t);
  }
  for (const [, nm] of byCol) {
    // 枚舉起點與終點（有百搭時可補洞）
    for (let lo = 1; lo <= 11; lo++) {
      for (let hi = lo + 2; hi <= 13; hi++) {
        const len = hi - lo + 1;
        const picked = [];
        let missing = 0;
        for (let v = lo; v <= hi; v++) {
          const tile = nm.get(v);
          if (tile) picked.push(tile);
          else missing++;
        }
        if (picked.length === 0 || missing > jokers.length) continue;
        // 避免無謂的頭尾加百搭，但保留合法短順子（如 2 數字 + 1 百搭，或 1 數字 + 2 百搭）
        const jSlice = jokers.slice(0, missing);
        if (picked.length + jSlice.length === len) {
          // 按精確槽位排好，讓 validateSet 精準保留點數（例如 [J,10,11] vs [10,11,J]）
          const arranged = [];
          let ji = 0;
          for (let v = lo; v <= hi; v++) arranged.push(nm.get(v) || jSlice[ji++]);
          pushCand(arranged);
        }
      }
    }
  }

  // 若手牌有完全相同色+數字的雙胞胎牌，也允許針對另一張產生純數字組（簡化：重複呼叫第二輪即可吃掉雙胞胎）
  return candidates;
}

// 搜尋一組互不重疊的合法牌組（用於破冰或從手牌打出純新組）
function findBestHandSets(hand, { minPoints = 0, preserveJokers = false } = {}) {
  const cands = generateCandidateSets(hand, true);
  if (!cands.length) return null;

  // 依「是否不用百搭 / 張數 / 分數」排序，加速剪枝
  cands.sort((a, b) => (b.tiles.length - a.tiles.length) || (b.points - a.points));
  const used = new Set();
  let best = null;
  let nodes = 0;
  const MAX_NODES = 6000;

  const scoreOf = (picked, tileCount, pts, jUsed) => {
    const clearsHand = tileCount === hand.length ? 1 : 0;
    const jPenalty = preserveJokers && !clearsHand ? jUsed * 25 : 0;
    return clearsHand * 100000 + tileCount * 100 + pts - jPenalty;
  };

  function dfs(idx, picked, tileCount, pts, jUsed) {
    if (nodes++ > MAX_NODES) return;
    if (picked.length && pts >= minPoints) {
      const sc = scoreOf(picked, tileCount, pts, jUsed);
      if (!best || sc > best.score) {
        best = { sets: picked.map((c) => c.tiles), tileCount, points: pts, score: sc };
      }
      if (tileCount === hand.length) return; // 已清空手牌，最佳解！
    }
    for (let i = idx; i < cands.length; i++) {
      if (nodes > MAX_NODES) return;
      const c = cands[i];
      let conflict = false;
      for (const id of c.ids) { if (used.has(id)) { conflict = true; break; } }
      if (conflict) continue;
      for (const id of c.ids) used.add(id);
      picked.push(c);
      dfs(i + 1, picked, tileCount + c.tiles.length, pts + c.points, jUsed + c.jokersUsed);
      picked.pop();
      for (const id of c.ids) used.delete(id);
      if (best && best.tileCount === hand.length) return;
    }
  }

  dfs(0, [], 0, 0, 0);
  return best;
}

// 取得已破冰電腦玩家在桌面上可借出的「安全餘牌」（拿走後原組仍合法）
function findBorrowable(tableSets) {
  const out = [];
  for (let si = 0; si < tableSets.length; si++) {
    const tiles = tableSets[si];
    const v = validateSet(tiles);
    if (!v.ok) continue;
    if (v.kind === 'group' && tiles.length === 4) {
      for (let ti = 0; ti < tiles.length; ti++) {
        const rest = tiles.filter((_, k) => k !== ti);
        if (validateSet(rest).ok) out.push({ si, tile: tiles[ti], rest });
      }
    } else if (v.kind === 'run' && tiles.length >= 4) {
      const headRest = tiles.slice(1);
      if (validateSet(headRest).ok) out.push({ si, tile: tiles[0], rest: headRest });
      const tailRest = tiles.slice(0, -1);
      if (validateSet(tailRest).ok) out.push({ si, tile: tiles[tiles.length - 1], rest: tailRest });
    }
  }
  return out;
}

function botPlay(g, pid) {
  if (g.status !== 'play') return;
  const cur = g.players[g.turn];
  if (pid && cur.id !== pid) return;

  // 尚未破冰：只能從手牌組出總分 >= meldMin 的組合
  if (!cur.melded) {
    const sol = findBestHandSets(cur.hand, { minPoints: g.meldMin, preserveJokers: false });
    if (sol && sol.points >= g.meldMin) {
      const sets = [...g.table.map((s) => s.tiles.map((t) => t.id)), ...sol.sets.map((s) => s.map((t) => t.id))];
      try { return act(g, cur.id, { type: 'play', sets }); } catch {}
    }
    return act(g, cur.id, { type: 'draw' });
  }

  // 已破冰：在草稿桌面上反覆嘗試打出更多手牌
  let tableSets = g.table.map((s) => [...s.tiles]);
  let hand = [...cur.hand];
  let progress = true;

  while (progress && hand.length) {
    progress = false;

    // 1) 純手牌組成新牌組（保留百搭優先，除非可清空手牌或找不到不含百搭的組）
    const pureNoJ = findBestHandSets(hand.filter((t) => t.t === 'n'), { minPoints: 0 });
    if (pureNoJ && pureNoJ.sets.length) {
      const usedIds = new Set(pureNoJ.sets.flat().map((t) => t.id));
      tableSets.push(...pureNoJ.sets);
      hand = hand.filter((t) => !usedIds.has(t.id));
      progress = true;
      continue;
    }

    // 2) 直接接牌到現有桌面牌組（先接數字牌）
    let extended = false;
    for (let hi = 0; hi < hand.length && !extended; hi++) {
      const t = hand[hi];
      if (t.t === 'j') continue;
      for (let si = 0; si < tableSets.length; si++) {
        const v = validateSet([...tableSets[si], t]);
        if (v.ok) {
          tableSets[si] = v.tiles;
          hand.splice(hi, 1);
          extended = true;
          progress = true;
          break;
        }
      }
    }
    if (extended) continue;

    // 3) 插入切分長順子：桌面有長度 >= 5 的順子且手上有重複的中間數字 → 插入並一分為二
    let splitDone = false;
    for (let hi = 0; hi < hand.length && !splitDone; hi++) {
      const t = hand[hi];
      if (t.t !== 'n') continue;
      for (let si = 0; si < tableSets.length; si++) {
        const v = validateSet(tableSets[si]);
        if (!v.ok || v.kind !== 'run' || v.color !== t.c || v.tiles.length < 5) continue;
        const idx = v.slots.indexOf(t.n);
        if (idx >= 2 && v.tiles.length - 1 - idx >= 2) {
          const left = validateSet(v.tiles.slice(0, idx + 1));
          const right = validateSet([t, ...v.tiles.slice(idx + 1)]);
          if (left.ok && right.ok) {
            tableSets.splice(si, 1, left.tiles, right.tiles);
            hand.splice(hi, 1);
            splitDone = true;
            progress = true;
            break;
          }
        }
      }
    }
    if (splitDone) continue;

    // 4) 替換桌面上的百搭牌，並立即將釋出的百搭與手牌組成新組或接牌
    let jokerSwapped = false;
    for (let si = 0; si < tableSets.length && !jokerSwapped; si++) {
      const jIdx = tableSets[si].findIndex((x) => x.t === 'j');
      if (jIdx < 0) continue;
      const joker = tableSets[si][jIdx];
      for (let hi = 0; hi < hand.length; hi++) {
        const rep = hand[hi];
        if (rep.t !== 'n') continue;
        const swapped = tableSets[si].map((x, k) => (k === jIdx ? rep : x));
        const vSwap = validateSet(swapped);
        if (!vSwap.ok) continue;
        const remHand = hand.filter((_, k) => k !== hi);
        // 嘗試把釋出的百搭跟剩餘手牌組新牌組
        const withJ = findBestHandSets([...remHand, joker], { minPoints: 0 });
        if (withJ && withJ.sets.some((s) => s.some((x) => x.id === joker.id))) {
          const usedIds = new Set(withJ.sets.flat().map((x) => x.id));
          tableSets[si] = vSwap.tiles;
          tableSets.push(...withJ.sets);
          hand = remHand.filter((x) => !usedIds.has(x.id));
          jokerSwapped = true;
          progress = true;
          break;
        }
      }
    }
    if (jokerSwapped) continue;

    // 5) 借用桌面「4張群組」或「長度>=4順子頭尾」的 1 張牌，搭配手牌組新牌組
    const borrowable = findBorrowable(tableSets);
    let borrowed = false;
    for (const b of borrowable) {
      const sol = findBestHandSets([...hand, b.tile], { minPoints: 0, preserveJokers: true });
      if (!sol) continue;
      // 必須確實用到借來的牌且至少用到 1 張手牌
      const flat = sol.sets.flat();
      if (!flat.some((x) => x.id === b.tile.id)) continue;
      const usedFromHand = flat.filter((x) => x.id !== b.tile.id);
      if (!usedFromHand.length) continue;
      const usedIds = new Set(usedFromHand.map((x) => x.id));
      tableSets[b.si] = b.rest;
      tableSets.push(...sol.sets);
      hand = hand.filter((x) => !usedIds.has(x.id));
      borrowed = true;
      progress = true;
      break;
    }
    if (borrowed) continue;

    // 6) 若手上有百搭，嘗試使用百搭組出新牌組，或直接接在桌面上（手牌不多或無其他出路時）
    if (hand.some((t) => t.t === 'j')) {
      const withJ = findBestHandSets(hand, { minPoints: 0, preserveJokers: false });
      if (withJ && withJ.sets.length) {
        const usedIds = new Set(withJ.sets.flat().map((t) => t.id));
        tableSets.push(...withJ.sets);
        hand = hand.filter((t) => !usedIds.has(t.id));
        progress = true;
        continue;
      }
      // 最後手牌只剩百搭或很少張，嘗試直接把百搭接到任一桌面組
      const jIdx = hand.findIndex((t) => t.t === 'j');
      if (jIdx >= 0 && (hand.length <= 2 || g.pool.length <= 10)) {
        const jTile = hand[jIdx];
        for (let si = 0; si < tableSets.length; si++) {
          const v = validateSet([...tableSets[si], jTile]);
          if (v.ok) {
            tableSets[si] = v.tiles;
            hand.splice(jIdx, 1);
            progress = true;
            break;
          }
        }
      }
    }
  }

  if (hand.length < cur.hand.length) {
    try {
      return act(g, cur.id, { type: 'play', sets: tableSets.map((s) => s.map((t) => t.id)) });
    } catch {}
  }
  return act(g, cur.id, { type: 'draw' });
}

function view(g, pid) {
  const me = g.players.find((p) => p.id === pid);
  return {
    status: g.status,
    meldMin: g.meldMin,
    rounds: g.rounds,
    round: g.round,
    turn: g.status === 'play' ? g.players[g.turn].id : null,
    turnNo: g.turnNo,
    poolCount: g.pool.length,
    passStreak: g.passStreak,
    table: g.table.map((s) => ({
      id: s.id, kind: s.kind, tiles: s.tiles, slots: s.slots, points: s.points,
      ...(s.kind === 'run' ? { color: s.color, lo: s.lo, hi: s.hi } : { num: s.num }),
    })),
    lastPlayed: g.lastPlayed,
    players: g.players.map((p) => ({
      id: p.id, name: p.name, score: p.score, n: p.hand.length, melded: p.melded, in: p.in, left: !!p.left,
    })),
    hand: me ? [...me.hand] : [],
    ev: g.ev,
    summary: g.summary,
    winners: g.winners,
    log: g.log.slice(-14),
  };
}

module.exports = {
  COLORS, COLOR_NAME, HAND_SIZE, DEFAULT_MELD, DEFAULT_ROUNDS,
  deck, tilePenalty, validateSet,
  create, act, leave, autoPlay, botPlay, view,
};
