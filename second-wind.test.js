'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const MA = require('./magical');

const players = n => Array.from({length:n},(_,i) => ({id:'p'+i, name:'玩家'+i}));
function race(ids, schedule = 'twisty') {
  const g = MA.create(players(ids.length),{schedule});
  while (g.stage === 'rollOff' || g.stage === 'draft') MA.botPlay(g,g.players[g.turn].id);
  g.activePlayerIdx = 0;
  g.players.forEach((p,i) => {
    const racers = [ids[i]].flat();
    p.roster = racers;
    MA.act(g,p.id,{type:'selectRacers',racers});
  });
  return g;
}
function roll(g,d) {
  assert.equal(g.prompt.kind,'mainAction');
  g.sw.fixed[g.prompt.pid] = d;
  MA.act(g,g.prompt.pid,{type:'roll'});
}
function choose(g,value) {
  MA.act(g,g.prompt.pid,{type:'wind',turn:g.turnNo,value});
}
assert.equal(MA.SW.racers.length,36);
assert.equal(new Set([...MA.RACERS,...MA.SW.racers].map(x => x.id)).size,72);
for (const {id} of MA.SW.racers) assert.ok(fs.statSync(path.join(__dirname,'assets/magical',id+'.jpg')).size > 1000);
assert.equal(Object.keys(MA.SW.twists).length,13);
for (const id of Object.keys(MA.SW.twists)) assert.ok(fs.statSync(path.join(__dirname,'assets/magical/twists',id+'.png')).size > 1000);
assert.deepEqual(MA.SCHEDULES.wind,['twisty','whirly','twisty','whirly']);
assert.deepEqual(MA.SCHEDULES.mixed,['mild','wild','twisty','whirly']);
assert.equal(MA.create(players(4),{schedule:'mixed'}).deck.length,72);
const standard = ['rerunner','hotel','mole'];
{
  const g = race([['rerunner','mole'],['hotel','gloth']]);
  roll(g,2);
  assert.equal(g.prompt.racerId,'p0:mole','雙人首回合依序跑完兩位選手');
  roll(g,1);
  assert.equal(g.prompt.pid,'p1');
}
for (const pair of MA.SW.whirls) {
  for (const pos of pair) {
    const g = race(standard,'whirly');
    g.racers[0].pos = pos-1;
    roll(g,1);
    assert.equal(g.racers[0].pos,pair.find(n => n !== pos),'雙向傳送且不連續彈回');
    assert.equal(g.evFeed.filter(e => e.kind === 'warp').length,1);
  }
}
{
  const g = race(['cheatah','mole','hotel']);
  choose(g,5);
  assert.equal(g.prompt.pid,'p2');
  assert.equal(MA.view(g,'p2').turnCtx,undefined);
  assert.equal(MA.view(g,'p1').prompt.options,undefined);
  assert.throws(() => MA.act(g,'p2',{type:'wind',turn:g.turnNo-1,value:5}),/更新/);
  assert.throws(() => choose(g,7),/無效/);
  choose(g,5);
  assert.equal(g.racers[0].pos,0);
}
{
  const g = race(standard);
  g.racers[0].pos = 12;
  g.twists = ['chaos','belt','pinata','bugs'];
  roll(g,1);
  assert.deepEqual(g.sw.cards,[]);
  assert.equal(g.twistAnimMs,0);
  roll(g,2);
  roll(g,3);
  roll(g,1);
  assert.deepEqual(g.sw.cards,['chaos','belt','pinata']);
  const feed = MA.view(g,'p2').evFeed;
  const drawn = feed.filter(ev => ev.kind === 'twist');
  assert.deepEqual(drawn.map(ev => [ev.card,ev.number,ev.racer]),[
    ['chaos',1,'rerunner'],['belt',2,'rerunner'],['pinata',3,'rerunner'],
  ]);
  assert.ok(drawn[1].no < feed.find(ev => ev.kind === 'warp').no,'先翻牌再播放傳送');
  assert.equal(g.twistAnimMs,drawn.reduce((sum,ev) => sum+ev.duration,0));
  assert.ok(g.racers.every(r => r.pos === 1 && !r.tripped));
  assert.equal(g.sw.tokens.length,17);
  g.racers[1].pos = 10;
  roll(g,1);
  assert.equal(g.twistAnimMs,0,'後續回合不再等待抽牌動畫');
  assert.equal(g.racers[1].pos,14);
  assert.equal(g.players[1].bronze,1);
  assert.deepEqual(g.twists,['bugs']);
}
{
  const g = race(standard);
  g.racers[0].pos = 13;
  g.twists = ['swap'];
  g.deck = ['penguin','nepo','diva'];
  roll(g,1);
  assert.equal(g.prompt.op,'swap');
  assert.equal(MA.view(g,'p2').prompt.title,undefined);
  choose(g,g.racers[0].id);
  assert.equal(g.racers[0].base,'rerunner','所有人決定前保密');
  choose(g,'skip');
  choose(g,'skip');
  assert.equal(g.racers[0].base,'penguin');
  assert.equal(g.racers[0].pos,14);
}
{
  const g = race(['bite_mark','null_void','hotel']);
  g.racers[1].pos = 1;
  roll(g,2);
  assert.equal(g.racers[0].beast,true);
  assert.equal(g.racers[1].active,true,'超越虛無時立刻失去能力');
  assert.equal(MA.view(g,'p0').racers[0].effPower,null);
}
{
  const g = race(['mole','hotel','penguin']);
  g.racers[1].pos = 3;
  roll(g,3);
  assert.equal(g.racers[0].tripped,true,'付不出住宿費會絆倒');
  g.racers[2].tripped = true;
  roll(g,1);
  roll(g,3);
  assert.equal(g.racers[2].pos,6);
  assert.equal(g.racers[2].tripped,false);
}
{
  const g = race(['rerunner','hotel','icarus']);
  g.twists = ['finale'];
  g.racers[0].pos = 12;
  roll(g,2);
  roll(g,1);
  roll(g,6);
  g.racers[0].pos = 29;
  roll(g,2);
  assert.equal(g.sw.final,true);
  assert.equal(g.prompt.pid,'p0','只剩一人獲亞軍後仍能啟動加賽');
  assert.deepEqual(g.racers.map(x => x.pos),[15,15]);
  g.racers[0].pos = 29;
  roll(g,1);
  assert.equal(g.status,'raceEnd');
  assert.equal(g.summary.rows[0].total,4);
  for (const p of g.players) MA.act(g,p.id,{type:'next'});
  g.players[0].roster.push('gloth');
  assert.deepEqual(MA.view(g,'p0').sw.extras,['rerunner']);
  assert.throws(() => MA.act(g,'p0',{type:'selectRacers',racers:['gloth'],order:['gloth','gloth']}),/順序/);
  MA.act(g,'p0',{type:'selectRacers',racers:['gloth'],order:['rerunner','gloth']});
  assert.equal(MA.view(g,'p1').myOrder,null);
  for (const p of g.players.slice(1)) {
    p.roster.push(p.id === 'p1' ? 'mole' : 'hotel');
    MA.act(g,p.id,{type:'selectRacers',racers:p.roster.slice(-1)});
  }
  assert.deepEqual(g.racers.slice(0,2).map(x => x.base),['rerunner','gloth']);
}
for (const schedule of ['wind','twisty','whirly','mixed']) {
  for (const count of [2,3,4,5,6]) {
    const g = MA.create(players(count),{schedule,double3p:count===3});
    for (let i=0;i<2500 && g.status!=='over';i++) {
      const p = g.status === 'raceEnd' ? g.players.find(x => !g.nextReady.includes(x.id)) : g.players[g.turn];
      MA.botPlay(g,p.id);
    }
    assert.equal(g.status,'over',schedule+' '+count);
    assert.equal(g.race,4);
    assert.ok(g.winners.length);
  }
}
