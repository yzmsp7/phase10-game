'use strict';

const { randomInt } = require('node:crypto');
const { err } = require('./game');
const { twists, whirls } = require('./second-wind-data');
const portals = new Map(whirls.flatMap(([a,b]) => [[a,b],[b,a]]));
const numbers = [1,2,3,4,5,6];

module.exports = function secondWind({
  RACER_MAP, emit, log, playerOf, racerOf, indexOf, activeRacers, activePlayers, leadRacers, lastRacers,
  hasPower: has, racersWithPower, orderByTurn, syncTurn, racerLabel: label, totalPoints, addBronze,
  moveRacer: move, warpRacer: warp, triggerScoocher, finishRace, handleCrossFinish, startRacerTurn,
  advanceBeforeRace,
}) {
  const others = (g, r) => activeRacers(g).filter(x => x !== r);
  const powered = (g, id) => racersWithPower(g, id, g.activeRacerId);
  const raw = (r, id) => (r.copiedPower || r.base) === id || r.gained?.includes(id);
  const muted = (g, r) => activeRacers(g).some(x => x.pos < r.pos && raw(x, 'null_void'));
  const card = (g, id) => g.sw.cards.includes(id);
  const queuedMove = (g, r, delta, reason) => g.queue.push({kind:'move', racerId:r.id, delta, reason});
  const enqueue = (g, op, data = {}) => g.queue.push({kind:'sw', op, ...data});
  const near = (a, b) => Math.abs(a.pos - b.pos) <= 1;
  const targets = (g, list) => list.map(x => [x.id, label(g,x) + ' · ' + x.pos + ' 格']);
  const skip = ['skip','略過'];
  const dice = ns => ns.map(n => [n, String(n)]);
  function tell(g, r, text, tone = 'blue') {
    const title = r ? label(g,r) + ' ' + text : text;
    log(g, title);
    emit(g, {kind:'power', by:r?.ownerId, racer:r?.base, title, tone});
  }
  function reset(g) {
    g.sw = {cards:[], tokens:[], fixed:{}, order:[], turns:0, repeats:{}, wolf:null};
  }
  function lineup(p) {
    const entries = p.selected.map(base => ({base}));
    for (const extra of p.extras || []) if (!entries.some(x => x.base === extra.base)) entries.push(extra);
    p.extras = [];
    return p.lineupOrder.map(id => entries.find(x => x.base === id));
  }
  function prepare(g) {
    g.sw.order = g.racers.map(r => r.id);
    for (const r of g.racers) {
      r.gained ||= [];
      if (r.base === 'rerunner') playerOf(g,r.ownerId).repeatRacer = r.base;
    }
  }
  // 只將選項送給回應者。暗選骰點、交換市集的答案留在伺服器。
  function ask(g, r, op, title, options, pid = r.ownerId) {
    g.prompt = {kind:'wind', pid, racerId:r.id, op, title, options, last:g.turnCtx?.roll,
      targets:options.map(([v]) => v).filter(v => racerOf(g,v))};
    syncTurn(g);
    g.turnNo++;
    return true;
  }
  function before(g, r, id) {
    if (id === 'nepo') r.pos = 12;
    if (id === 'hog_knight') r.hogs = 1;
    if (id === 'soulmate' || id === 'understudy') {
      const list = others(g,r).filter(x => id === 'understudy' || x.ownerId !== r.ownerId);
      if (list.length) return ask(g,r,id,id === 'soulmate' ? '選擇靈魂伴侶' : '選擇要複製的選手',targets(g,list));
    }
    return false;
  }
  function eliminate(g, r, reason) {
    if (!r.active) return;
    r.active = false;
    r.eliminated = true;
    g.firstEliminatedOwner ||= r.ownerId;
    g.eliminated.push(r.id);
    tell(g,r,'因「' + reason + '」淘汰','red');
  }
  function checkEnd(g) {
    if (g.sw.restart) {
      delete g.sw.restart;
      advanceBeforeRace(g);
      return true;
    }
    const left = activeRacers(g);
    if (left.length > 1) return false;
    if (left.length) {
      const r = left[0];
      r.active = false;
      r.finished = true;
      r.finishOrder = g.finishers.push(r.id);
      tell(g,r,'是唯一留在場上的選手，獲得第 ' + r.finishOrder + ' 名','gold');
    }
    finishRace(g);
    if (g.sw.restart) return checkEnd(g);
    return true;
  }
  function stalled(g,r) {
    // 固定骰點、跳過回合等可能造成永久循環。保留不同局面的次數，避免遞迴無限進行。
    const key = [r.id, g.sw.cards.join(','), g.sw.wolf, ...g.racers.map(x =>
      [x.pos,x.tripped,x.active,x.ownerId,x.copiedPower,x.gained?.length,x.hogs,x.beast].join('/'))].join('|');
    const n = g.sw.repeats[key] = (g.sw.repeats[key] || 0) + 1;
    if (++g.sw.turns < 400 && n < (card(g,'fixed') ? 5 : 12)) return false;
    log(g,'賽況持續循環，結束本場並保留已取得的獎項。');
    return true;
  }
  function start(g,r,c) {
    if (c.started) return false;
    c.started = true;
    const rest = others(g,r);
    if (has(g,r,'spoilsport') && rest.every(x => x.pos >= r.pos + 5)) {
      addBronze(g,r.ownerId,3);
      tell(g,r,'翻桌取消本場，獲得 3 分','gold');
      finishRace(g);
      return true;
    }
    if (has(g,r,'speed_demon') && rest.every(x => x.pos <= r.pos - 4)) {
      eliminate(g,r,'領先至少 4 格');
      return true;
    }
    const partner = racerOf(g,r.soulmate);
    if (has(g,r,'soulmate') && partner?.active && Math.abs(partner.pos-r.pos) <= 5 && partner.pos !== r.pos)
      warp(g,r,partner.pos);
    for (const op of ['diva','kingtripper','kraken','tail']) {
      if (has(g,r,op)) enqueue(g,op,{id:r.id});
    }
    return !!g.queue.length;
  }
  function queued(g,t) {
    const r = racerOf(g,t.id);
    if (t.op === 'twist') return draw(g,r);
    if (t.op === 'land') {
      if (r.active && r.pos === t.pos) {
        if (r.pos >= 30) handleCrossFinish(g,r);
        else if (!landing(g,r,r.pos,{})) g.queue.push({kind:'stopCheck', racerId:r.id, pos:r.pos});
      }
      return false;
    }
    if (!r?.active) return false;
    if (t.op === 'nemesis') return ask(g,r,'nemesis','對手骰出 ' + t.rolls.join('、') + '，要跟骰嗎？',[[1,'跟骰'],skip]);
    if (!has(g,r,t.op)) return false;
    switch (t.op) {
      case 'diva': {
        const last = lastRacers(g);
        const candidates = (last.includes(r) ? leadRacers(g) : last).filter(x => x !== r);
        if (!candidates.length || candidates[0].pos === r.pos) break;
        if (candidates.length === 1) swapPlaces(g,r,candidates[0]);
        else return ask(g,r,'diva','選擇換位對象',targets(g,candidates));
        break;
      }
      case 'kingtripper':
        return ask(g,r,t.op,'要絆倒哪位領先者？',[...targets(g,leadRacers(g)),skip]);
      case 'kraken':
        if (!r.krakenUsed) return ask(g,r,t.op,'每場限一次，要召回並絆倒其他選手嗎？',[[1,'召回全場'],skip]);
        break;
      case 'tail': {
        const to = Math.min(...others(g,r).filter(x => x.pos > r.pos).map(x => x.pos)) - 1;
        if (to < 30 && to > r.pos) return ask(g,r,t.op,'要跟上前方選手嗎？',[[to,'傳送到第 ' + to + ' 格'],skip]);
        break;
      }
    }
    return false;
  }
  function swapPlaces(g,r,x) {
    const pos = r.pos;
    warp(g,r,x.pos,{simultaneous:true});
    warp(g,x,pos,{simultaneous:true});
    tell(g,r,'與' + label(g,x) + '互換位置');
  }
  function roll(g,r) {
    if (powered(g,'stunner').some(x => x !== r && near(x,r))) return 1;
    let d = g.sw.fixed[r.ownerId] || randomInt(1,7);
    const poopers = powered(g,'party_pooper');
    while (d === 6 && poopers.length) {
      for (const x of poopers) queuedMove(g,x,1,'掃興鬼強制重骰');
      d = randomInt(1,7);
    }
    return d;
  }
  const canMole = (g,r) => has(g,r,'mole') && !others(g,r).some(x => near(x,r));
  function chooseMain(g,r,c) {
    if (has(g,r,'cheatah')) return ask(g,r,'cheatah','暗選點數，由右手邊的玩家猜測',dice(numbers));
    return false;
  }
  function afterRoll(g,r,c) {
    if (has(g,r,'dice_guy') && !c.dice) {
      c.dice = [c.roll,...Array.from({length:5},() => roll(g,r))];
      const options = numbers.filter(n => c.dice.filter(d => d === n).length >= 2);
      log(g,label(g,r) + ' 擲出 ' + c.dice.join('、'));
      if (!options.length) {
        c.phase = 'turnEnd';
        tell(g,r,'六骰都不同，無法移動');
        return true;
      }
      return ask(g,r,'dice_guy','六骰 ' + c.dice.join(' · ') + '，選重複點數',dice(options));
    }
    const critic = powered(g,'critic').find(x => x.pos < r.pos && !c.beforeDone[x.id]);
    if (critic) {
      c.beforeDone[critic.id] = true;
      return ask(g,critic,'critic',label(g,r) + ' 擲出 ' + c.roll + '，要他重骰嗎？',[[1,'要求重骰'],skip]);
    }
    return false;
  }
  function commit(g,r,c) {
    if (has(g,r,'showoff') && !c.stopRoll) {
      c.dice ||= [c.roll];
      const sum = c.dice.reduce((a,b) => a+b,0);
      return ask(g,r,'showoff','已累計 ' + sum + ' 格，再擲必須大於 ' + c.roll,[[1,'再擲一次'],[0,'走 ' + sum + ' 格']]);
    }
    const rolls = c.dice || [c.roll];
    c.rolls = rolls;
    for (const x of powered(g,'nemesis')) if (x !== r) enqueue(g,'nemesis',{id:x.id,rolls});
    if (has(g,r,'icarus') && rolls.includes(6)) {
      eliminate(g,r,'伊卡洛斯骰出 6');
      return true;
    }
    if (rolls.some(d => d <= 2)) {
      if (has(g,r,'mush') && g.deck.length) {
        const id = g.deck.shift();
        r.gained.push(id);
        tell(g,r,'吸收了' + RACER_MAP[id].name);
      }
      if (has(g,r,'bite_mark') && !r.beast) {
        r.beast = true;
        tell(g,r,'變身大嘴狼人！');
      }
    }
    if (has(g,r,'athlete')) {
      switch (c.roll) {
        case 1: c.special = 7; break;
        case 2:
          for (const x of lastRacers(g)) if (x !== r) warp(g,x,r.pos,{simultaneous:true});
          c.phase = 'turnEnd';
          return true;
        case 3:
          c.phase = 'turnEnd';
          return ask(g,r,'athlete','傳到哪位選手身邊並絆倒同格對手？',targets(g,others(g,r)));
        case 4: c.extraTurn = true; break;
        case 5:
          for (const x of leadRacers(g)) queuedMove(g,x,-5,'全能選手');
          c.phase = 'turnEnd';
          return true;
        case 6: c.tripPassed = true; break;
      }
    }
    return false;
  }
  function stepkid(g,r) {
    const list = g.sw.order.map(id => racerOf(g,id));
    const i = list.indexOf(r);
    return [...list.slice(i+1),...list.slice(0,i)].find(x => !x.eliminated);
  }
  function distance(g,r,c,base,mod,notes) {
    const last = lastRacers(g).includes(r);
    const dog = has(g,r,'blunderdog');
    let backwards = dog && !last;
    if (c.rolls?.includes(3)) for (const x of powered(g,'saboteur')) if (x !== r) backwards = !backwards;
    let n = c.mole ? 6 : c.special || (c.stopRoll ? c.dice.reduce((a,b) => a+b,0) : base);
    if (dog && last) n *= 3;
    if (r.tripped && has(g,r,'penguin')) { n *= 2; r.tripped = false; }
    function bonus(name,amount) {
      if (!amount) return;
      mod += amount;
      notes.push(name + (amount > 0 ? '+' : '') + amount);
    }
    if (has(g,r,'icarus')) bonus('伊卡洛斯',3);
    if (has(g,r,'gloth')) bonus('厭世樹懶',-1);
    if (has(g,r,'overtaker')) bonus('超車手',others(g,r).filter(x => x.pos > r.pos).length);
    if (has(g,r,'speed_demon')) bonus('飆速魔',totalPoints(playerOf(g,r.ownerId)));
    if (muted(g,r)) bonus('虛無',-1);
    if (card(g,'belt')) bonus('輸送帶',3);
    bonus('野豬',2 * (r.hogs || 0));
    for (const dad of powered(g,'stepdad')) if (stepkid(g,dad) === r) bonus('繼父',2);
    return Math.max(0,n+mod) * (backwards ? -1 : 1);
  }
  function passing(g,r,from,to,opts) {
    const passed = others(g,r).filter(x => (x.pos-from)*(x.pos-to) < 0);
    if (passed.length && opts.isMain && has(g,r,'streaker')) {
      addBronze(g,r.ownerId,1);
      tell(g,r,'超車 +1 分','gold');
    }
    for (const x of passed) {
      if (has(g,x,'penguin')) x.tripped = true;
      if (opts.isMain && g.turnCtx?.tripPassed) x.tripped = true;
      if (r.beast && !muted(g,r)) eliminate(g,x,'大嘴狼人');
    }
  }
  function landing(g,r,pos,opts) {
    if (g.track === 'whirly' && portals.has(pos) && !opts.viaWhirl) {
      const dest = portals.get(pos);
      log(g,label(g,r) + ' 通過漩渦 ' + pos + ' → ' + dest);
      warp(g,r,dest,{...opts,viaWhirl:true});
      return true;
    }
    const i = g.sw.tokens.indexOf(pos);
    if (i >= 0) {
      g.sw.tokens.splice(i,1);
      addBronze(g,r.ownerId,1);
      tell(g,r,'撿到 1 分','gold');
    }
    if (card(g,'bugs') && pos >= 28) {
      queuedMove(g,r,-5,'終點蟲災');
      return true;
    }
    return opts.simultaneous;
  }
  function stop(g,r) {
    for (const x of others(g,r).filter(x => x.pos === r.pos)) {
      if (x.hogs) {
        r.hogs = (r.hogs || 0) + x.hogs;
        x.hogs = 0;
        tell(g,r,'搶到野豬坐騎');
      }
      if (has(g,x,'hotel')) {
        if (addBronze(g,r.ownerId,-1)) {
          addBronze(g,x.ownerId,1);
          tell(g,r,'支付 1 分給' + label(g,x));
        } else {
          r.tripped = true;
          tell(g,r,'付不起住宿費，絆倒了');
        }
      }
    }
  }
  function follow(g,c) {
    for (const [id,n] of c.follow) queuedMove(g,racerOf(g,id),n,'宿敵跟骰');
    c.follow = null;
  }
  function end(g,r,c) {
    if (c.follow) {
      follow(g,c);
      return true;
    }
    if (c.ended) return false;
    c.ended = true;
    if (has(g,r,'hopfrog') && others(g,r).some(x => x.pos === r.pos+1)) {
      c.extraTurn = true;
      tell(g,r,'連跳，再行動一次');
    }
    if (has(g,r,'hose')) {
      const d = roll(g,r);
      const hit = others(g,r).filter(x => x.pos > r.pos && x.pos <= r.pos+d);
      for (const x of hit) x.tripped = true;
      tell(g,r,'水柱射程 ' + d + ' 格，絆倒 ' + hit.length + ' 人');
    }
    if (has(g,r,'switcharoo')) {
      const list = others(g,r).filter(x => near(x,r));
      if (list.length) return ask(g,r,'switcharoo','要和誰交換控制權？',[...targets(g,list),skip]);
    }
    return !!g.queue.length;
  }
  function afterTurn(g,c) {
    if (c.after) return false;
    c.after = true;
    if (card(g,'lab')) {
      const wolf = racerOf(g,g.sw.wolf);
      if (wolf?.active) queuedMove(g,wolf,roll(g,wolf),'大嘴狼人追擊');
      else if (typeof g.sw.wolf === 'number' && g.sw.wolf < 30) {
        const from = g.sw.wolf;
        g.sw.wolf += roll(g,{pos:from});
        log(g,'大嘴狼人追擊至第 ' + Math.min(30,g.sw.wolf) + ' 格');
        for (const x of activeRacers(g)) if (x.pos > from && x.pos < g.sw.wolf) eliminate(g,x,'大嘴狼人');
      }
    }
    if (card(g,'curse')) g.sw.skip = roll(g,racerOf(g,c.racerId));
    return !!g.queue.length;
  }
  function advance(g) {
    const order = g.sw.order;
    let i = order.indexOf(g.sw.swapSlot || g.activeRacerId);
    g.sw.swapSlot = null;
    for (let k = 0; k < 60; k++) {
      i = (i + 1 + (g.sw.skip || 0)) % order.length;
      g.sw.skip = 0;
      const r = racerOf(g,order[i]);
      if (!r.active) {
        if (card(g,'curse')) g.sw.skip = roll(g,r);
        continue;
      }
      g.activePlayerIdx = indexOf(g,r.ownerId);
      return startRacerTurn(g,r);
    }
    log(g,'詛咒陷入循環，結束本場。');
    finishRace(g);
  }
  function cross(g,r) {
    if (g.finishers.length) return false;
    const copy = powered(g,'doppel')[0];
    if (copy) {
      eliminate(g,r,'冒牌貨');
      copy.copiedPower = r.copiedPower || r.base;
      if (copy !== r) tell(g,copy,'奪得' + RACER_MAP[copy.copiedPower].name + '的能力');
      return true;
    }
    for (const dad of powered(g,'stepdad')) if (stepkid(g,dad) === r) {
      addBronze(g,dad.ownerId,3);
      tell(g,dad,'繼子奪冠 +3 分','gold');
    }
    return false;
  }
  function finish(g) {
    for (const r of powered(g,'gloth')) if (r.pos <= 15) {
      addBronze(g,r.ownerId,3);
      tell(g,r,'留在第二個彎道以內 +3 分','gold');
    }
    if (card(g,'finale') && g.finishers.length === 2 && g.finishers[0] !== g.finishers[1]) {
      const finalists = g.finishers.map(id => racerOf(g,id));
      reset(g);
      g.sw.final = true;
      g.racers = finalists.map(({id,ownerId,base},slot) => ({
        id,ownerId,base,slot,pos:15,active:true,tripped:false,finished:false,eliminated:false,gained:[],
      }));
      g.finishers = [];
      g.activePlayerIdx = indexOf(g,g.racers[0].ownerId);
      g.activeRacerId = null;
      g.stage = 'beforeRace';
      prepare(g);
      g.queue = g.racers.map(r => ({kind:'beforeRace',racerId:r.id}));
      // 先退出當前移動，再由主迴圈初始化加賽。
      g.sw.restart = true;
      tell(g,null,'巔峰對決開始！加賽勝者獨得金銀獎。','gold');
      return true;
    }
    if (g.sw.final && g.finishers.length) g.finishers = [g.finishers[0],g.finishers[0]];
    for (const p of activePlayers(g)) {
      if (p.repeatRacer && !p.extras?.some(x => x.base === p.repeatRacer)) (p.extras ||= []).push({base:p.repeatRacer});
    }
    return false;
  }
  // 第 13、14 格之間的轉折線。卡片按順序結算，移動或淘汰後不再處理舊落點。
  function crossTwist(g,r,from,to) {
    if (g.track !== 'twisty' || g.sw.cards.length || g.sw.final || from >= 14 || to < 14) return false;
    g.queue.unshift({kind:'sw',op:'twist',id:r.id},{kind:'sw',op:'land',id:r.id,pos:to});
    return true;
  }
  function draw(g,r) {
    const id = g.twists.shift();
    if (!id) return false;
    g.sw.cards.push(id);
    const [title,sub] = twists[id];
    const duration = id === 'chaos' ? 2400 : 3200;
    emit(g,{kind:'twist',card:id,number:g.sw.cards.length,racer:r.base,racerId:r.id,by:r.ownerId,duration});
    g.twistAnimMs = (g.twistAnimMs || 0) + duration;
    log(g,'轉折 · ' + title + '　' + sub);
    const all = orderByTurn(g,activeRacers(g),g.activeRacerId);
    switch (id) {
      case 'pinata':
        for (let n=13;n<30;n++) if (!all.some(x => x.pos === n)) g.sw.tokens.push(n);
        break;
      case 'mirror':
        g.sw.tokens = g.sw.tokens.map(x => 30-x);
        for (const x of all) {
          const from = x.pos;
          x.pos = 30-from;
          emit(g,{kind:'warp',by:x.ownerId,racerId:x.id,racer:x.base,from,to:x.pos});
        }
        for (const x of all) if (x.pos === 30 && g.status === 'play' && !g.sw.restart) handleCrossFinish(g,x);
        break;
      case 'chaos':
        g.queue.unshift(...[1,2].map(() => ({kind:'sw',op:'twist',id:r.id})));
        break;
      case 'belt':
        for (const x of all) warp(g,x,1,{simultaneous:true});
        break;
      case 'lab': {
        const bite = all.find(x => x.base === 'bite_mark');
        g.sw.wolf = bite ? bite.id : 0;
        if (bite) { bite.beast = true; warp(g,bite,0); }
        break;
      }
      case 'swap':
        g.sw.offers = [];
        for (const p of activePlayers(g)) {
          if (all.some(x => x.ownerId === p.id) && g.deck.length)
            g.sw.offers.push({pid:p.id,base:g.deck.shift()});
        }
        return offer(g);
      case 'chicken':
        g.queue.unshift(...lastRacers(g).map(x => ({kind:'move',racerId:x.id,delta:7,reason:title})));
        break;
      case 'fixed':
        for (const p of activePlayers(g)) g.sw.fixed[p.id] = randomInt(1,7);
        log(g,'固定骰點　' + activePlayers(g).map(p => p.name + ' ' + g.sw.fixed[p.id]).join('、'));
        break;
      case 'imp':
        eliminate(g,r,title);
        (playerOf(g,r.ownerId).extras ||= []).push({base:r.base,gained:[...r.gained]});
        break;
    }
    return false;
  }
  function offer(g) {
    for (const o of g.sw.offers) {
      const mine = activeRacers(g).filter(x => x.ownerId === o.pid);
      if (mine.length && !o.choice) {
        const info = RACER_MAP[o.base];
        return ask(g,mine[0],'swap','抽到' + info.name + '（' + info.desc + '）要替換誰？',[...targets(g,mine),skip]);
      }
    }
    for (const o of g.sw.offers) {
      const x = racerOf(g,o.choice);
      if (!x?.active) continue;
      const old = label(g,x);
      Object.assign(x,{base:o.base,copiedPower:null,gained:[],beast:false,soulmate:null});
      if (o.base === 'rerunner') playerOf(g,o.pid).repeatRacer = o.base;
      tell(g,x,'接替了' + old);
    }
    delete g.sw.offers;
    return false;
  }
  function answer(g,pr,a) {
    if (a.type !== 'wind' || a.turn !== g.turnNo || !pr.options.some(([v]) => v === a.value)) err('選項無效或回合已更新');
    const r = racerOf(g,pr.racerId), c = g.turnCtx;
    const v = a.value, x = racerOf(g,v);
    g.prompt = null;
    if (pr.op === 'swap') {
      g.sw.offers.find(o => o.pid === pr.pid).choice = v;
      return offer(g);
    }
    if (!r.active || v === 'skip' || (x && !x.active)) return;
    if (g.stage === 'race' && !['guess','skip'].includes(pr.op)) triggerScoocher(g,r,pr.op);
    switch (pr.op) {
      case 'soulmate': r.soulmate = x.id; tell(g,r,'選定伴侶 ' + label(g,x)); break;
      case 'understudy':
        r.copiedPower = x.base === 'understudy' ? x.copiedPower : x.base;
        if (!r.copiedPower) break;
        tell(g,r,'複製了' + RACER_MAP[x.base].name);
        if (r.copiedPower !== 'understudy') g.queue.unshift({kind:'beforeRace',racerId:r.id});
        break;
      case 'diva': swapPlaces(g,r,x); break;
      case 'kingtripper': x.tripped = true; tell(g,x,'被國王絆倒'); break;
      case 'kraken':
        r.krakenUsed = true;
        for (const other of others(g,r)) {
          other.tripped = true;
          warp(g,other,r.pos,{simultaneous:true});
        }
        tell(g,r,'召回並絆倒全場');
        break;
      case 'tail': warp(g,r,v); break;
      case 'cheatah': {
        c.secret = v;
        const ps = activePlayers(g), i = ps.indexOf(playerOf(g,r.ownerId));
        return ask(g,r,'guess','猜中作弊豹的暗選點數就能阻止牠！',dice(numbers),ps[(i+ps.length-1)%ps.length].id);
      }
      case 'guess':
        c.finalRoll = c.secret;
        c.phase = v === c.secret ? 'turnEnd' : 'doMainMove';
        tell(g,r,'暗選 ' + c.secret + '，對手猜 ' + v + (v === c.secret ? '，停在原地' : '，成功前進'));
        break;
      case 'critic':
        c.roll = roll(g,racerOf(g,c.racerId));
        c.dice = null;
        tell(g,r,'要求重骰，得到 ' + c.roll);
        break;
      case 'dice_guy': c.roll = v; break;
      case 'showoff':
        if (!v) c.stopRoll = true;
        else {
          const d = roll(g,r);
          c.dice.push(d);
          if (d <= c.roll) {
            c.phase = 'turnEnd';
            tell(g,r,'加骰 ' + d + ' 沒有變大，停在原地','red');
          } else {
            c.roll = d;
            tell(g,r,'加骰成功！' + c.dice.join(' + '),'gold');
          }
        }
        break;
      case 'athlete':
        for (const other of others(g,r)) if (other.pos === x.pos) other.tripped = true;
        warp(g,r,x.pos);
        break;
      case 'nemesis': {
        const d = roll(g,r), hit = c.rolls.includes(d);
        tell(g,r,'跟骰 ' + d + (hit ? '，命中！' : '，未命中'));
        if (hit) (c.follow ||= []).push([r.id,d]);
        break;
      }
      case 'switcharoo': {
        [r.ownerId,x.ownerId] = [x.ownerId,r.ownerId];
        [r.slot,x.slot] = [x.slot,r.slot];
        const order = g.sw.order, i = order.indexOf(r.id), j = order.indexOf(x.id);
        [order[i],order[j]] = [order[j],order[i]];
        g.sw.swapSlot = x.id;
        tell(g,r,'交換控制權，現在由 ' + playerOf(g,r.ownerId).name + ' 控制');
        break;
      }
    }
  }
  function bot(pr,turn) {
    let value = pr.options[0][0];
    if (['cheatah','guess'].includes(pr.op)) value = randomInt(1,7);
    if (pr.op === 'dice_guy') value = pr.options.at(-1)[0];
    if (pr.op === 'showoff') value = Number(pr.last <= 3);
    if (pr.op === 'critic' && pr.last <= 3) value = 'skip';
    if (['swap','switcharoo','kraken'].includes(pr.op) && randomInt(3)) value = 'skip';
    return {type:'wind',value,turn};
  }
  function view(g,me) {
    const sw = g.sw;
    if (!sw) return null;
    return {cards:sw.cards,tokens:sw.tokens,fixed:sw.fixed,wolf:sw.wolf,final:sw.final,
      extras:me?.extras?.map(x => x.base) || []};
  }
  return {reset,lineup,prepare,before,muted,checkEnd,stalled,start,queued,chooseMain,canMole,roll,
    afterRoll,commit,distance,eliminate,passing,landing,stop,follow,end,afterTurn,advance,cross,finish,
    crossTwist,answer,bot,view};
};
