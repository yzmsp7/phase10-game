'use strict';
const R = require('./root-game');
const D = require('./root-data');
const choices = require('./assets/woodland/choices');
const {randomInt} = require('node:crypto');

// This whitelist is serialized for the browser. Never include live decks or hidden state.
const catalog = {
  cards:D.buildDeck({dominance:true}), // Fixed reference order, independent of every room.
  map:D.MAP, river:D.RIVER, forests:D.FOREST_CLEARINGS, links:D.FOREST_ADJ,
  near:D.CLEARING_FORESTS, cat:D.MARQUISE, roostPoints:D.EYRIE.points, alliance:D.ALLIANCE, track:D.VAGABOND.trackCap,
  get factions() { return Object.entries(R.FACTIONS).map(([key,f])=>({key,name:f.name ?? key,manual:!!f.manual})); }
};

// One decision per tick. Use only this seat's view. Normal human timeouts keep their old behavior.
// Rank only visible material, movement and the bot's own cards. Never simulate an
// opponent's hidden choices or inspect upcoming dice / decks.
function rank(v,mode,option,trail) {
  const k=option.value, me=v.me, c=option.loc?.startsWith('c')?Number(option.loc.slice(1)):null;
  const card=v.hand.find(x=>x.id===option.cardId);
  if(card && mode==='craft') return (card.vp||0)*4+(card.kind==='oneshot'?25:0);
  if(card && mode==='decree-add') return card.suit==='bird'?10:0;
  if(card) return -(card.vp||0)-(card.suit==='bird'?3:0);
  if(mode==='build' && D.MARQUISE.points[k]) {
    const n=6-v.supply[me][k];
    return 3*D.MARQUISE.points[k][n]+(k==='sawmill'&&n<3?6:0);
  }
  const q=v.players.find(p=>p.id===k);
  if(q) return q.vp;
  if(c) {
    const cell=v.board[c], power=cell.warriors[me]||0;
    const structures=cell.buildings.filter(b=>b.pid!==me).length;
    const opposition=Math.max(0,...v.players.filter(p=>p.id!==me).map(p=>cell.warriors[p.id]||0));
    if(mode==='battle'||mode==='revolt') return structures*6+(mode==='battle'?power-opposition:opposition);
    if(mode==='move'||mode==='slip') return v.ruins.includes(c)?10:structures;
    if(mode==='spread') return D.MAP[c].adj.length+opposition;
    if(mode==='march') return trail.length===1?power:(v.rulers[c]===me?0:4)+structures;
    return power-opposition+D.MAP[c].slots;
  }
  return 0;
}
function botPlay(g,pid,level='normal') {
  if (g.status!=='play' || g.players[g.turn].id!==pid) return;
  const faction=g.players[g.turn].faction;
  const hard=level==='hard';
  if (g.pending.length) {
    const p=g.pending[0];
    if(hard && ['ambush','foil','field-hospital'].includes(p.kind)) {
      const {cards}=R.view(g,pid).pending;
      if(cards.length) return R.act(g,pid,{type:p.kind,card:cards[0]});
    }
    return R.autoPlay(g,pid);
  }
  if(faction==='vagabond'&&!hard) return R.autoPlay(g,pid);
  const v=R.view(g,pid), path=[];
  const preference={
    vagabond:['explore','quest','repair','craft','aid','strike','battle','slip','move','end-phase'],
    marquise:['craft','build','recruit','battle','overwork','march','end-phase'],
    eyrie:['craft','decree-add','decree','decree-go','end-phase'],
    alliance:['revolt','spread','craft','train','mobilize','end-phase']
  }[faction];
  for (;;) {
    const {options,action,trail}=choices.draft(v,catalog,path);
    if (action) return R.act(g,pid,action);
    if (!options.length) return R.autoPlay(g,pid);
    let i=randomInt(options.length);
    if (!path.length) {
      const available=preference.filter(k=>options.some(o=>o.value===k));
      const mode=level==='easy' && available.length ? available[randomInt(available.length)] : available[0];
      if (!mode) return R.autoPlay(g,pid);
      i=options.findIndex(o=>o.value===mode);
    } else if (v.ts.step==='decree-add') {
      // Keep the decree short, leave bird cards as flexible orders.
      if (options.some(o=>o.value===null)) i=options.findIndex(o=>o.value===null);
      else if (options.some(o=>o.value==='build')) {
        const decree=v.players.find(q=>q.id===pid).decree;
        const k=!decree.build.length?'build':!decree.recruit.length?'recruit':'move';
        i=options.findIndex(o=>o.value===k);
      }
    }
    if (hard && path.length && (v.ts.step!=='decree-add'||path.length===1)) {
      const ranks=options.map(o=>rank(v,trail[0].value,o,trail));
      i=ranks.indexOf(Math.max(...ranks));
    }
    path.push(i);
  }
}
module.exports={catalog,botPlay};
