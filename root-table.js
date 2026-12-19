'use strict';
const R = require('./root-game');
const D = require('./root-data');
const choices = require('./assets/woodland/choices');
const {randomInt} = require('node:crypto');

// This whitelist is serialized for the browser. Never include live decks or hidden state.
const catalog = {
  map:D.MAP, river:D.RIVER, forests:D.FOREST_CLEARINGS, links:D.FOREST_ADJ,
  near:D.CLEARING_FORESTS, cat:D.MARQUISE, alliance:D.ALLIANCE, track:D.VAGABOND.trackCap,
  get factions() { return Object.entries(R.FACTIONS).map(([key,f])=>({key,name:f.name ?? key,manual:!!f.manual})); }
};

// One decision per tick. Use only this seat's view. Normal human timeouts keep their old behavior.
function botPlay(g,pid) {
  if (g.status!=='play' || g.players[g.turn].id!==pid) return;
  const faction=g.players[g.turn].faction;
  if (g.pending.length || faction==='vagabond') return R.autoPlay(g,pid);
  const v=R.view(g,pid), path=[];
  const preference={
    marquise:['craft','build','recruit','battle','overwork','march','end-phase'],
    eyrie:['craft','decree-add','decree','decree-go','end-phase'],
    alliance:['revolt','spread','craft','train','mobilize','end-phase']
  }[faction];
  for (;;) {
    const {options,action}=choices.draft(v,catalog,path);
    if (action) return R.act(g,pid,action);
    if (!options.length) return R.autoPlay(g,pid);
    let i=randomInt(options.length);
    if (!path.length) {
      const mode=preference.find(k=>options.some(o=>o.value===k));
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
    path.push(i);
  }
}
module.exports={catalog,botPlay};
