'use strict';
// 房間 / 邀請 / 即時同步。HTTP POST 送動作，SSE 推送狀態。零依賴。
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomInt, randomUUID } = require('node:crypto');
const G = require('./game');
const F = require('./fuji');
const C = require('./cats');
const M = require('./manila');
const MA = require('./magical');
const NJ = require('./ninja');
const RT = require('./root-game');
const RK = require('./rummikub');
const rootTable = require('./root-table');
const saves = require('./root-saves');

const TURN_SEC = 60; // 每回合預設秒數；建房時可改（10–600），手機切去 LINE 回訊息再回來要來得及，所以下限不能太短
const KINDS = { phase10: { eng: G, min: 2, max: 6 }, fuji: { eng: F, min: 3, max: 8 }, cats: { eng: C, min: 3, max: 6 }, manila: { eng: M, min: 3, max: 5 }, magical: { eng: MA, min: 2, max: 6 }, ninja: { eng: NJ, min: 4, max: 11 }, root: { eng: RT, min: 2, max: 4 }, rummikub: { eng: RK, min: 2, max: 4 } }; // 遊戲種類：規則引擎（同一組介面 create/act/leave/autoPlay/view）與人數；新增遊戲在這裡加一行
const K = (room) => KINDS[room.kind];
const EMOJI = ['😮', '😡', '😂', '👏', '😭', '😎', '🙏', '😴']; // 白名單；index.html 有同一份，改的時候兩邊一起改
const RULES = ['catchUp', 'first', 'rv', 'sh', 'xn', 'xc']; // 建房時可開的特殊規則（見 game.js），全部預設關 = 標準 Phase 10；index.html 有同一份鍵名，test.js 會比對
const BOT_NAMES = ['老船長(電腦)', '海盜王(電腦)', '香料商(電腦)', '黑市通(電腦)'];
const MA_BOT_NAMES = ['閃電豹(電腦)', '火箭龜(電腦)', '香蕉俠(電腦)', '魔術兔(電腦)', '狂野喵(電腦)'];
const RK_BOT_NAMES = ['拉密博士(電腦)', '破冰高手(電腦)', '順子大師(電腦)'];
const rooms = new Map();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

function defaultExtra(kind, b = {}) {
  if (kind === 'phase10') {
    const target = b.target ?? 10;
    if (!Number.isInteger(target) || target < 1 || target > 10) G.err('目標階段要在 1–10 之間');
    if (b.rules != null && (typeof b.rules !== 'object' || Array.isArray(b.rules))) G.err('規則格式不對');
    return { target, rules: Object.fromEntries(RULES.map((k) => [k, b.rules?.[k] === true])) };
  }
  if (kind === 'cats') {
    const rounds = b.rounds ?? C.DEFAULT_ROUNDS;
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 10) G.err('遊戲輪數要在 1–10 之間');
    return { rounds };
  }
  if (kind === 'manila') return { pirateKick: b.pirateKick === true };
  if (kind === 'magical') {
    const schedule = b.schedule ?? 'std';
    if (!Object.hasOwn(MA.SCHEDULES, schedule)) G.err('無效的賽程組合');
    return { schedule, double3p: b.double3p === true };
  }
  if (kind === 'rummikub') {
    const meldMin = b.meldMin ?? RK.DEFAULT_MELD;
    if (![0, 20, 30].includes(meldMin)) G.err('破冰門檻必須是 0、20 或 30 分');
    const rounds = b.rounds ?? RK.DEFAULT_ROUNDS;
    if (!Number.isInteger(rounds) || rounds < 1 || rounds > 5) G.err('遊戲局數要在 1–5 之間');
    return { meldMin, rounds };
  }
  return {};
}

function pushBot(room) {
  const used = new Set(room.players.map((x) => x.name));
  const pool = room.kind === 'magical' ? MA_BOT_NAMES : room.kind === 'rummikub' ? RK_BOT_NAMES : BOT_NAMES;
  let name = pool.find((n) => !used.has(n));
  if (!name) { let k = 1; while (used.has(`電腦${k}`)) k++; name = `電腦${k}`; }
  room.players.push({ id: randomUUID().slice(0, 8), token: null, name, bot: true });
}

function rootBot(room, key) {
  if (typeof key !== 'string' || !Object.hasOwn(RT.FACTIONS, key)) G.err('請指定電腦派系');
  if (room.players.some(x=>x.faction===key)) G.err('這個派系已被選取');
  pushBot(room);
  const bot=room.players.at(-1), base=RT.FACTIONS[key].name+'電腦';
  bot.faction=key;
  let name=base, n=1;
  while(room.players.some(p=>p!==bot && p.name===name)) name=base+(++n);
  bot.name=name;
}
function difficulty(level='normal') {
  if (!['easy','normal','hard'].includes(level)) G.err('請選擇電腦難度');
  return level;
}

function newRoom(kind, turn, extra, pub = false) {
  let code;
  do { code = Array.from({ length: 4 }, () => CODE_CHARS[randomInt(CODE_CHARS.length)]).join(''); } while (rooms.has(code));
  const r = { code, kind, pub: !!pub, players: [], host: null, settings: { turn, ...extra }, // extra：phase10 才有 target、rules；富士流沒有額外設定
     game: null, rx: [], clients: new Map(), touched: Date.now(), timer: null, botTimer: null, dl: null };
  rooms.set(code, r);
  return r;
}

function addPlayer(room, name) {
  name = String(name ?? '').trim().slice(0, 12);
  if (!name) G.err('請輸入名字');
  if (room.players.some((p) => p.name === name)) G.err('房間裡已經有人用這個名字');
  const p = { id: randomUUID().slice(0, 8), token: randomUUID(), name };
  room.players.push(p);
  room.host ??= p.id;
  return p;
}

// Root 伏擊/反制/野戰醫院/憤怒「一律問」（PENDING[kind].empty 是函式的種類，之後新增的也自動算）：真人若秒回 = 沒牌，所以這幾種題目不論真假，答覆都等到 DECOY_MS 內同一組隨機時間點才處理（root.js 檔頭有說明）。
// 其他種類的待決定、其他遊戲都不受影響。
// 取捨（已知、刻意）：真的有牌可選的真人，超過 DECOY_MS 還沒答，就一直等到他答（或整局的回合倒數逾時，那條走一般代打）。不能在 4.5 秒到點時替他放棄，那等於默默剝奪他的選擇。
// 代價：答得特別慢，只可能是「真的有牌」的人，所以「超過 DECOY_MS 還在想」會洩漏有牌；不超過的人，真假分不出來（test.js 有實測）。
const maskable = (room) => {
  const g = room.game, head = g?.status === 'play' && K(room).eng.PENDING && g.pending?.[0];
  return !!head && typeof K(room).eng.PENDING[head.kind]?.empty === 'function' && head;
};
const maskDelay = (room) => { const [lo, hi] = K(room).eng.DECOY_MS; return lo + randomInt(hi - lo + 1); };

const online = (room, id) => room.players.some((p) => p.id === id && p.bot) || (room.clients.get(id)?.size ?? 0) > 0;
const isBot = (room, id) => room.players.some((p) => p.id === id && p.bot);

function snapshot(room, pid) {
  return {
    ...saves.seat(room,pid),
    ...(room.waitingForSeats ? {waitingForSeats:true} : {}),
    code: room.code, kind: room.kind, pub: !!room.pub, min: K(room).min, max: K(room).max, me: pid, host: room.host, settings: room.settings,
    turnLeft: room.dl && Math.max(0, room.dl.at - Date.now()), // 剩餘毫秒（不傳絕對時間，免得被手機時鐘誤差影響）
    players: room.players.map((p) => ({ id: p.id, name: p.name, bot: !!p.bot, online: online(room, p.id), ...(room.kind === 'root' ? { faction: p.faction ?? null } : {}) })),
    ...(room.kind === 'root' ? { factions: rootTable.catalog.factions } : {}), // 等待室的派系選單：永遠讀引擎登記的派系，新增派系（例如神秘遊俠）不必改 server；manual = 不會被隨機發到，只有自己選才玩得到
    rx: room.rx, // 最近 5 筆表情；seq 遞增，前端只播自己沒看過的
    game: room.game ? K(room).eng.view(room.game, pid) : null,
  };
}

function roomPreview(room) {
  const hostName = room.players.find((p) => p.id === room.host)?.name ?? room.players[0]?.name ?? '';
  const bots = room.players.filter((p) => p.bot).length;
  return {
    code: room.code, kind: room.kind, pub: !!room.pub, host: hostName,
    count: room.players.length, humans: room.players.length - bots, bots,
    min: K(room).min, max: K(room).max, playing: !!room.game, full: room.players.length >= K(room).max,
    players: room.players.map((p) => ({ name: p.name, bot: !!p.bot, online: online(room, p.id) })),
    touched: room.touched,
  };
}

function broadcast(room) {
  room.touched = Date.now();
  watch(room); // 先定好期限，快照才帶得到剩餘秒數
  for (const [pid, set] of room.clients) {
    const data = `data: ${JSON.stringify(snapshot(room, pid))}\n\n`;
    for (const res of set) res.write(data);
  }
}

// 回合倒數與電腦玩家排程：每個回合（g.turnNo）開始時定下期限，其餘廣播只重掛 timer 不重設；
// 沒在玩或全員離線就凍結，有人回來時重新計時。
function watch(room) {
  clearTimeout(room.timer);
  clearTimeout(room.botTimer);
  const g = room.game;
  const anyHumanOnline = [...room.clients.values()].some((s) => s.size);
  if (!g || !anyHumanOnline) { room.dl = null; return; }

  if (room.waitingForSeats) {
    if (room.players.some(p=>!online(room,p.id))) { room.dl=null; return; }
    room.waitingForSeats=false;
  }

  // 馬尼拉／瘋狂運動會結算畫面：電腦玩家自動按下準備，但仍等所有真人玩家按開始
  if ((g.status === 'roundEnd' && room.kind === 'manila') || (g.status === 'raceEnd' && room.kind === 'magical')) {
    room.dl = null;
    const pendingBots = g.players.filter((p) => p.in && isBot(room, p.id) && !g.nextReady.includes(p.id));
    if (pendingBots.length) {
      const delay = room.settings.botDelay ?? 700;
      room.botTimer = setTimeout(() => {
        if (room.game !== g || (g.status !== 'roundEnd' && g.status !== 'raceEnd')) return;
        for (const b of pendingBots) {
          if (g.status !== 'roundEnd' && g.status !== 'raceEnd') break;
          try { K(room).eng.act(g, b.id, { type: 'next' }); } catch (e) { console.error(e); }
        }
        broadcast(room);
      }, delay);
      room.botTimer.unref();
    }
    return;
  }

  if (g.status !== 'play') { room.dl = null; return; }
  const no = g.turnNo, cur = g.players[g.turn].id;
  const mk = maskable(room);
  if (mk && room.held?.no === no && room.held.expired && !room.held.action && !isBot(room, cur) && !K(room).eng.decoy(g)) { /* 已過隨機窗口、真人真的有選擇：往下走一般回合倒數 */ }
  else if (mk) { // 遮蔽題：到點才處理。真人答了就在 room.held 裡存著，到點一起執行；沒答就代打（放棄/auto）
    room.dl = null;
    if (room.held?.no !== no) room.held = { no, at: Date.now() + maskDelay(room), action: null };
    room.botTimer = setTimeout(() => {
      if (room.game !== g || g.status !== 'play' || g.turnNo !== no) return;
      const h = room.held;
      // 到點：已經答了就執行；誘餌與電腦代答（誘餌只能放棄，沒有東西可剝奪）；真人面對「真的有牌可選」的題目不代答，繼續等他（見下面的取捨）
      if (!h?.action && !(isBot(room, cur) || K(room).eng.decoy(g))) { room.held = { ...h, expired: true }; return watch(room); } // 交回一般回合倒數：逾時才代打，不會永遠卡住
      room.held = null;
      try {
        if (h?.action) K(room).eng.act(g, cur, h.action); else K(room).eng.autoPlay(g, cur);
      } catch (e) { if (!e.user) console.error(e); try { K(room).eng.autoPlay(g, cur); } catch {} } // 答覆在等待期間失效：退回代打，不卡住
      broadcast(room);
    }, Math.max(0, room.held.at - Date.now()));
    room.botTimer.unref();
    return;
  }
  // 轉折卡可連抽。保留翻牌和閱讀時間，避免電腦的下一次擲骰蓋掉卡片。
  const twistMs = room.kind === 'magical' ? g.twistAnimMs || 0 : 0;

  // 瘋狂運動會選秀比骰階段：等所有真人按確認才進入選秀；電腦玩家於骰子落地後自動確認
  if (room.kind === 'magical' && g.stage === 'rollOff') {
    room.dl = null;
    const pendingBots = g.players.filter((p) => p.in && isBot(room, p.id) && !g.rollOff.ready.includes(p.id));
    if (pendingBots.length) {
      const delay = room.settings.botDelay ?? 1300;
      room.botTimer = setTimeout(() => {
        if (room.game !== g || g.status !== 'play' || g.stage !== 'rollOff') return;
        for (const b of pendingBots) {
          if (g.stage !== 'rollOff') break;
          try { MA.botPlay(g, b.id); } catch (e) { console.error(e); }
        }
        broadcast(room);
      }, delay);
      room.botTimer.unref();
    }
    return;
  }

  // 瘋狂運動會同時秘密選選手階段：電腦玩家自動挑選本場出戰選手，同時照常對真人倒數
  if (room.kind === 'magical' && g.stage === 'select') {
    const pendingBots = g.players.filter((p) => p.in && isBot(room, p.id) && !p.selected);
    if (pendingBots.length) {
      const delay = room.settings.botDelay ?? 650;
      room.botTimer = setTimeout(() => {
        if (room.game !== g || g.status !== 'play' || g.stage !== 'select') return;
        for (const b of pendingBots) {
          if (g.stage !== 'select') break;
          try { MA.botPlay(g, b.id); } catch (e) { console.error(e); }
        }
        broadcast(room);
      }, delay);
      room.botTimer.unref();
    }
  }

  // 輪到電腦玩家時自動執行 AI 決策（留出足夠閱讀其他玩家動作大通知與 3D 擲骰、逐格移動動畫的時間）
  const botPlay = room.kind === 'root' ? rootTable.botPlay : K(room).eng.botPlay;
  if (isBot(room, cur) && botPlay && !(room.kind === 'magical' && g.stage === 'select')) {
    room.dl = null;
    const maDelay = g.stage === 'race' ? Math.min(5500, Math.max(1800, (g.lastAnimMs || 0) + 650)) : 950;
    const baseDelay = room.settings.botDelay ?? (room.kind === 'magical' ? maDelay + twistMs : (g.ev?.kind === 'roll' ? 3400 : 1350));
    room.botTimer = setTimeout(() => {
      if (room.game !== g || g.status !== 'play' || g.turnNo !== no) return;
      try { if(room.kind==='root') botPlay(g, cur, room.settings.difficulty); else botPlay(g, cur); } catch (e) { console.error(e); try { K(room).eng.autoPlay(g, cur); } catch {} }
      broadcast(room);
    }, baseDelay);
    room.botTimer.unref();
    return;
  }

  if (room.settings.practice) { room.dl = null; return; }
  if (room.dl?.no !== no) room.dl = { no, at: Date.now() + room.settings.turn * 1000 + twistMs };
  room.timer = setTimeout(() => {
    if (room.game !== g || g.status !== 'play' || g.turnNo !== no) return;
    room.dl = null; // 代打若失敗（牌堆空）也會重新倒數，不會空轉
    try { K(room).eng.autoPlay(g, cur); } catch (e) { console.error(e); }
    broadcast(room);
  }, Math.max(0, room.dl.at - Date.now()));
  room.timer.unref();
}

// 關房間：先推一筆 { closed } 讓前端顯示原因並退出，再斷線、刪房。
function close(room, why) {
  clearTimeout(room.timer);
  clearTimeout(room.botTimer);
  rooms.delete(room.code); // 先刪房：res.end() 會觸發 req 'close' → broadcast，那時 rooms.has 必須已是 false
  for (const set of room.clients.values()) for (const res of set) { res.write(`data: ${JSON.stringify({ closed: why })}\n\n`); res.end(); }
}

// 引擎拒絕開局後，Root 再解釋原因給房主：派系總數不夠，或沒選的人發不到（manual 的派系只有自己選才會出現）。名稱都讀引擎登記的派系，不寫死；回傳 null = 不是這兩個原因，照引擎的訊息
function rootDealGap(room) {
  const F = RT.FACTIONS, keys = Object.keys(F), taken = room.players.map((x) => x.faction).filter(Boolean), name = (f) => F[f].name ?? f;
  if (room.players.length > keys.length) return `派系不夠：${room.players.length} 位玩家，但目前只有 ${keys.length} 個派系可以玩`;
  const need = room.players.length - taken.length, free = keys.filter((f) => !F[f].manual && !taken.includes(f)).length, hand = keys.filter((f) => F[f].manual && !taken.includes(f));
  if (need <= free) return null;
  return `還有 ${need} 位玩家沒選派系，但能隨機發的派系只剩 ${free} 個（${hand.map(name).join('、')}不會被隨機發到）：請有人自己選${hand.map(name).join('或')}`;
}

const QUIET = Symbol('quiet'); // 動作回傳它 = 狀態沒變，不推快照也不重掛計時器（窗口的計時器在題目出現時就掛好了，見 act 的遮蔽答覆）
const actions = {
  rootSave: saves.save,
  rootContinue(room,p) {
    if (!room.waitingForSeats || room.host!==p.id) G.err('僅房主可以提前恢復對局');
    room.waitingForSeats=false;
  },
  settings(room, p, b) {
    if (room.host !== p.id) G.err('只有房主可以改設定');
    if (room.game) G.err('遊戲進行中不能改設定');
    const level = room.kind==='root' && b.difficulty!==undefined ? difficulty(b.difficulty) : undefined;
    if (b.turn !== undefined) {
      if (!Number.isInteger(b.turn) || b.turn < 10 || b.turn > 600) G.err('每回合秒數要在 10–600 之間');
      room.settings.turn = b.turn;
    }
    if (level) room.settings.difficulty=level;
    if (typeof b.pub === 'boolean') room.pub = b.pub;
    if (room.kind === 'phase10' && Number.isInteger(b.target) && b.target >= 1 && b.target <= 10) room.settings.target = b.target;
    if (room.kind === 'phase10' && b.rules && typeof b.rules === 'object' && !Array.isArray(b.rules)) {
      for (const k of RULES) if (typeof b.rules[k] === 'boolean') room.settings.rules[k] = b.rules[k];
    }
    if (room.kind === 'cats' && Number.isInteger(b.rounds) && b.rounds >= 1 && b.rounds <= 10) room.settings.rounds = b.rounds;
    if (room.kind === 'manila' && typeof b.pirateKick === 'boolean') room.settings.pirateKick = b.pirateKick;
    if (room.kind === 'magical') {
      if (typeof b.schedule === 'string' && Object.hasOwn(MA.SCHEDULES, b.schedule)) room.settings.schedule = b.schedule;
      if (typeof b.double3p === 'boolean') room.settings.double3p = b.double3p;
    }
    if (room.kind === 'rummikub') {
      if ([0, 20, 30].includes(b.meldMin)) room.settings.meldMin = b.meldMin;
      if (Number.isInteger(b.rounds) && b.rounds >= 1 && b.rounds <= 5) room.settings.rounds = b.rounds;
    }
  },
  changeKind(room, p, b) {
    if (room.host !== p.id) G.err('只有房主可以更換遊戲');
    if (room.game) G.err('遊戲進行中不能更換遊戲');
    const kind = b.kind;
    if (!Object.hasOwn(KINDS, kind)) G.err('不支援的遊戲');
    if (kind === room.kind) return;
    const humans = room.players.filter((x) => !x.bot);
    if (humans.length > KINDS[kind].max) G.err(`目前有 ${humans.length} 位玩家，超過該遊戲上限（${KINDS[kind].max} 人）`);
    const supportsBot = kind === 'manila' || kind === 'magical' || kind === 'rummikub';
    if (!supportsBot) {
      room.players = humans;
    } else if (room.players.length > KINDS[kind].max) {
      // 保留所有真人，必要時裁減多餘的電腦玩家
      const bots = room.players.filter((x) => x.bot).slice(0, KINDS[kind].max - humans.length);
      room.players = [...humans, ...bots];
    }
    delete room.checkpoint; delete room.restored;
    room.kind = kind;
    for (const x of room.players) delete x.faction; // 派系選擇只屬於 Root 的等待室，換遊戲再換回來不該留著舊的
    room.settings = { turn: room.settings.turn, ...defaultExtra(kind) };
  },
  rename(room, p, b) {
    if (room.game) G.err('遊戲進行中不能改名字');
    const name = String(b.name ?? '').trim().slice(0, 12);
    if (!name) G.err('請輸入名字');
    if (room.players.some((x) => x !== p && x.name === name)) G.err('房間裡已經有人用這個名字');
    p.name = name;
  },
  kick(room, p, b) {
    if (room.host !== p.id) G.err('只有房主可以移出玩家');
    if (room.game) G.err('遊戲進行中不能移出玩家');
    const idx = room.players.findIndex((x) => x.id === b.id);
    if (idx < 0) G.err('找不到該玩家');
    const target = room.players[idx];
    if (target.id === p.id) G.err('不能移出自己');
    room.players.splice(idx, 1);
    const set = room.clients.get(target.id);
    if (set) {
      for (const res of set) { res.write(`data: ${JSON.stringify({ closed: '你已被房主移出房間' })}\n\n`); res.end(); }
      room.clients.delete(target.id);
    }
  },
  addBot(room, p, b) {
    if (!['manila','magical','root','rummikub'].includes(room.kind)) G.err('這個遊戲不支援電腦玩家');
    if (room.host !== p.id) G.err('只有房主可以新增電腦玩家');
    if (room.game) G.err('遊戲進行中不能新增電腦玩家');
    if (room.players.length >= K(room).max) G.err(`房間已滿（最多 ${K(room).max} 人）`);
    if(room.kind==='root') rootBot(room,b.faction); else pushBot(room);
  },
  removeBot(room, p, b) {
    if (!['manila','magical','root','rummikub'].includes(room.kind)) G.err('這個遊戲不支援電腦玩家');
    if (room.host !== p.id) G.err('只有房主可以移除電腦玩家');
    if (room.game) G.err('遊戲進行中不能移除電腦玩家');
    const idx = b.id
      ? room.players.findIndex((x) => x.bot && x.id === b.id)
      : room.players.findLastIndex((x) => x.bot);
    if (idx < 0) G.err('找不到可移除的電腦玩家');
    room.players.splice(idx, 1);
  },
  shuffle(room, p) { // 隨機排座位：座位 = room.players 的順序，G.create 照這個順序發牌、輪流
    if (room.host !== p.id) G.err('只有房主可以排位子');
    if (room.game) G.err('遊戲進行中不能排位子');
    const a = room.players;
    for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  },
  faction(room, p, b) { // Root：等待室每人選派系，null = 隨機；不能選別人選走的。開局前隨時可改，離開房間或被移出就放掉（選擇存在玩家物件上）
    if (room.kind !== 'root') G.err('這個遊戲沒有派系可選');
    if (room.game) G.err('遊戲進行中不能換派系');
    const f = b.faction ?? null;
    if (f !== null && (typeof f !== 'string' || !Object.hasOwn(RT.FACTIONS, f))) G.err('未知的派系'); // 型別也要擋：['marquise'] 會被 hasOwn 轉成字串放行，之後跟 'marquise' 比不相等，同一派系就能被兩個人選走
    if (f !== null && room.players.some((x) => x !== p && x.faction === f)) G.err('這個派系已經有人選了');
    p.faction = f;
  },
  start(room, p) {
    if (room.host !== p.id) G.err('只有房主可以開始');
    if (room.game) G.err('遊戲已經開始');
    if (room.players.length < K(room).min) G.err(`至少要 ${K(room).min} 人才能開始`);
    try { room.game = K(room).eng.create(room.players, room.settings); } // Root 的 create 會讀 players[i].faction（沒選 = 隨機）
    catch (e) { const why = e.user && room.kind === 'root' && rootDealGap(room); if (why) G.err(why); throw e; } // 能不能開由引擎決定；被拒絕時 Root 多說一句人話。game 還是 null、沒有任何計時器
    if (room.kind === 'root') room.game.manualDice = true;
    delete room.checkpoint; delete room.restored;
    room.held = null; // 遮蔽答覆跟著題目走：上一局留下的（尤其 expired 的）若剛好和新局的 turnNo 相同，新局的遮蔽題會被當成「窗口已過」而秒處理
  },
  act(room, p, b) {
    if (!room.game) G.err('遊戲還沒開始');
    if (room.waitingForSeats) G.err('正在等待其他玩家讀檔');
    if (room.kind === 'root' && b.version != null && b.version !== room.game.turnNo) G.err('局勢已改變，請重新選擇');
    const mk = maskable(room);
    if (mk && mk.who === p.id) { // 遮蔽題：先檢查是不是在回答這一題，再存起來等計時器；不立刻改狀態，也不立刻廣播
      const a = b.action ?? {};
      if (a.type !== mk.kind) G.err('現在要先回應待決定的事');
      if (room.held?.no === room.game.turnNo && room.held.action) G.err('你已經回答了，等一下');
      if (room.held?.expired && room.held.no === room.game.turnNo) { K(room).eng.act(room.game, p.id, a); room.held = null; return; } // 窗口已過：直接處理
      K(room).eng.act(structuredClone(room.game), p.id, a); // 在複本上試跑：亂填的牌、不能打的牌現在就丟使用者錯誤，原狀態不動。只有答的本人看得到這個錯誤
      if (room.held?.no !== room.game.turnNo) room.held = { no: room.game.turnNo, at: Date.now() + maskDelay(room), action: null }; // 沒有、或是上一題留下的（沒人在線時 watch 不會換掉它）就開新窗口：答覆要掛在這一題上，不能被默默丟掉
      room.held.action = a;
      return QUIET; // 不廣播：狀態沒變，但多推一筆快照，所有旁觀者就量得到他在第幾毫秒答的，秒答 = 沒牌
    }
    K(room).eng.act(room.game, p.id, b.action ?? {});
  },
  react(room, p, b) { // 表情：不是遊戲規則，只是暫時事件，不進 game、不存檔
    if (!EMOJI.includes(b.e)) G.err('不支援的表情');
    if (Date.now() - (p.rxAt ?? 0) < 1000) G.err('表情送太快了');
    p.rxAt = Date.now();
    room.rx = [...room.rx, { seq: (room.rx.at(-1)?.seq ?? 0) + 1, by: p.id, e: b.e }].slice(-5);
  },
  back(room, p) { // 遊戲結束後回到房間
    if (room.host !== p.id) G.err('只有房主可以操作');
    if (room.game?.status !== 'over') G.err('遊戲還沒結束');
    room.game = null;
    delete room.checkpoint; delete room.restored;
    if (room.settings.practice) actions.start(room, p);
  },
  leave(room, p) {
    const playing = room.game && room.game.status !== 'over';
    // 遊戲中途退出：牌放回棄牌堆、輪次換人；只剩 1 人就關房間（一個人沒辦法玩）
    if (playing && K(room).eng.leave(room.game, p.id) < 2) return close(room, `${p.name} 離開了，只剩一人，房間已關閉`);
    room.players = room.players.filter((x) => x !== p);
    room.clients.get(p.id)?.forEach((res) => res.end());
    room.clients.delete(p.id);
    if (!room.players.some((x) => !x.bot)) {
      clearTimeout(room.timer);
      clearTimeout(room.botTimer);
      return rooms.delete(room.code);
    }
    if (room.host === p.id) room.host = room.players.find((x) => !x.bot)?.id ?? null;
  },
};

function body(req) {
  return new Promise((resolve, reject) => {
    let s = '';
    req.on('data', (d) => { s += d; if (s.length > 10_000) { reject(Object.assign(new Error('too big'), { user: true })); req.destroy(); } });
    req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch { reject(Object.assign(new Error('bad json'), { user: true })); } });
  });
}

const json = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
const findAuth = (code, token) => {
  const room = rooms.get(String(code ?? '').toUpperCase());
  const p = room?.players.find((x) => !x.bot && x.token === token);
  return p ? { room, p } : null;
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (req.method === 'GET' && url.pathname === '/assets/woodland/catalog.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end('const RootCatalog=' + JSON.stringify(rootTable.catalog) + ';');
    }
    // Standalone art preview. Only public static data, no rooms, hands or game actions.
    if (req.method === 'GET' && url.pathname === '/assets/woodland/world.json') {
      const { MAP, RIVER } = require('./root-data');
      const factions = Object.entries(RT.FACTIONS).sort((a,b) => a[1].setupOrder - b[1].setupOrder)
        .map(([id, { name }]) => ({ id, name }));
      return json(res, 200, { map: MAP.slice(1), river: RIVER, factions });
    }
    if (req.method === 'GET' && (url.pathname === '/woodland' ||
        /^\/assets\/woodland\/(?:(?:layout|table|choices|live|art|controls|sound|dice)\.js|table\.css|three\.js|models\.js|forest\.js|stage\.js|stage\.css|THREE-LICENSE\.txt)$/.test(url.pathname))) {
      const file = url.pathname === '/woodland' ? 'stage.html' : path.basename(url.pathname);
      const mime = { '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.txt': 'text/plain' };
      res.writeHead(200, { 'content-type': mime[path.extname(file)] + '; charset=utf-8', 'cache-control': 'no-cache' });
      return res.end(fs.readFileSync(path.join(__dirname, 'assets', 'woodland', file)));
    }
    if (req.method === 'GET' && url.pathname === '/second-wind-data.js') {
      res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'second-wind-data.js')));
    }
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      return res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
    }
    if (req.method === 'GET' && url.pathname.startsWith('/assets/')) {
      const rel = url.pathname.slice('/assets/'.length);
      if (!/^[a-zA-Z0-9_/-]+\.(jpg|jpeg|png|webp|svg)$/.test(rel)) return json(res, 404, { error: 'not found' });
      const file = path.join(__dirname, 'assets', rel);
      if (!fs.existsSync(file)) return json(res, 404, { error: 'not found' });
      const mime = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml' }[rel.split('.').pop()];
      res.writeHead(200, { 'content-type': mime, 'cache-control': 'public, max-age=86400' });
      return res.end(fs.readFileSync(file));
    }
    if (req.method === 'GET' && url.pathname === '/api/lan') { // 本機開發用：localhost 開的頁面拿區網 IP 組邀請連結／QR。只回應本機請求，部署後（請求來自 proxy）一律 null，不洩漏內網位址
      const local = /^(::1|127\.|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');
      const ips = local ? Object.values(os.networkInterfaces()).flat().filter((i) => i.family === 'IPv4' && !i.internal).map((i) => i.address) : [];
      return json(res, 200, { ip: ips.find((a) => /^(192\.168|10)\./.test(a)) ?? ips[0] ?? null }); // 優先一般家用網段，避開 docker／VPN 的位址
    }
    if (req.method === 'GET' && url.pathname === '/api/rooms') { // 公開等待中的房間列表（不含已開局或久未互動的房間）
      const now = Date.now();
      const list = [...rooms.values()]
        .filter((r) => r.pub && !r.game && r.players.some((p) => !p.bot) && ([...r.clients.values()].some((s) => s.size) || now - r.touched < 900_000))
        .sort((a, b) => b.touched - a.touched)
        .map(roomPreview);
      return json(res, 200, { rooms: list });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/api/room/')) { // 邀請連結或輸入代碼時的只讀房間預覽
      const code = url.pathname.slice('/api/room/'.length).toUpperCase();
      const r = rooms.get(code);
      if (!r) return json(res, 404, { exists: false, error: '找不到這個房間，可能已關閉或代碼有誤' });
      return json(res, 200, { exists: true, ...roomPreview(r) });
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      const a = findAuth(url.searchParams.get('code'), url.searchParams.get('token'));
      if (!a) return json(res, 404, { error: '房間不存在或已過期' });
      const { room, p } = a;
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      if (!room.clients.has(p.id)) room.clients.set(p.id, new Set());
      room.clients.get(p.id).add(res);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => {
        clearInterval(ping);
        room.clients.get(p.id)?.delete(res);
        if (rooms.has(room.code)) broadcast(room);
      });
      return broadcast(room);
    }
    if (req.method === 'POST' && url.pathname.startsWith('/api/')) {
      const b = await body(req), name = url.pathname.slice(5);
      if (name === 'rootLoad') return json(res,200,saves.resume(b,rooms,newRoom));
      if (name === 'create' || name === 'join') {
        let room;
        if (name === 'create') {
          const kind = b.kind ?? 'phase10';
          if (!Object.hasOwn(KINDS, kind)) G.err('不支援的遊戲');
          const turn = b.turn ?? TURN_SEC;
          if (!Number.isInteger(turn) || turn < 10 || turn > 600) G.err('每回合秒數要在 10–600 之間');
          const extra = defaultExtra(kind, b);
          if (kind === 'root' && b.practice != null) {
            if (typeof b.practice !== 'string' || !Object.hasOwn(RT.FACTIONS, b.practice)) G.err('請選擇練習派系');
            extra.practice = true; extra.difficulty=difficulty(b.difficulty);
          }
          room = newRoom(kind, turn, extra, !extra.practice && b.pub === true);
        } else {
          room = rooms.get(String(b.code ?? '').toUpperCase());
          if (!room) G.err('找不到這個房間');
          if (room.game) G.err('遊戲已經開始，無法加入');
          if (room.players.length >= K(room).max) G.err(`房間已滿（最多 ${K(room).max} 人）`);
        }
        let p;
        try { p = addPlayer(room, b.name); } catch (e) { if (!room.players.length) rooms.delete(room.code); throw e; }
        if (name === 'create' && room.settings.practice) {
          p.faction = b.practice;
          for (const {key} of rootTable.catalog.factions) if (key!==p.faction) rootBot(room,key);
          actions.start(room, p);
        }
        if (name === 'create' && Number.isInteger(b.bots) && b.bots > 0 && (room.kind === 'manila' || room.kind === 'magical' || room.kind === 'rummikub')) {
          const cnt = Math.min(b.bots, K(room).max - room.players.length);
          for (let i = 0; i < cnt; i++) pushBot(room);
        }
        return json(res, 200, { code: room.code, token: p.token, kind: room.kind });
      }
      const a = findAuth(b.code, b.token);
      if (!a) return json(res, 404, { error: '房間不存在或已過期' });
      if (!actions[name]) return json(res, 404, { error: 'unknown' });
      if (actions[name](a.room, a.p, b) !== QUIET && rooms.has(a.room.code)) broadcast(a.room);
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) {
    if (e.user) return json(res, 400, { error: e.message });
    console.error(e);
    json(res, 500, { error: '伺服器錯誤' });
  }
});

// 清掉沒人連線超過 1 小時的房間
setInterval(() => {
  for (const [code, r] of rooms) if (![...r.clients.values()].some((s) => s.size) && Date.now() - r.touched > 3_600_000) rooms.delete(code);
}, 600_000).unref();

if (require.main === module) {
  const port = process.env.PORT || 3000;
  server.listen(port, '0.0.0.0', () => console.log(`Phase 10 / 富士流 / 貓貓食堂 / 馬尼拉 / 瘋狂運動會 / 忍者之夜 / Root / 拉密 →http://localhost:${port}`));
}
module.exports = Object.assign(server, { rooms }); // rooms 只給測試改狀態用
