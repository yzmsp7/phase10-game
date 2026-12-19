'use strict';
// node root-ui.test.js — exercise browser selections against actual engine snapshots, without a DOM.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const R = require('./root-game');
const D = require('./root-data');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const html = read('index.html');
const ui = vm.createContext({
  matchMedia: () => ({addEventListener(){}}),
  render(){}, toast(){}, snap:null, rt:null,
});
const run = source => vm.runInContext(source,ui);
run(read('assets/root/forest.js'));
run(read('assets/root/board.js'));
run(html.slice(html.indexOf('const RT_FN ='),html.indexOf('function rtSelUI')));
const clone = source => structuredClone(run(source));
const targets = () => clone('[...rtTargets(snap.game)]');
const select = (...cells) => cells.forEach(c=>run('rtChoose('+c+')'));
const action = () => clone('rtAction(snap.game)');
const g=R.create([{id:'m',name:'Cat',faction:'marquise'},{id:'e',name:'Jay',faction:'eyrie'}]);
function show(me,choices={}) {
  ui.snap={game:R.view(g,me),me};
  ui.rt={...run('rtFresh()'),...choices};
}
assert.deepEqual(clone('RT_RAW'),D.MAP.slice(1).map(m=>[m.id,m.suit,m.slots,m.adj]));
assert.deepEqual(clone('RT_RIVER'),D.RIVER);
assert.equal(clone('Woodland.layout().xy.length'),13);
show('e');
assert.deepEqual(targets(),[]);
show('m');
assert.deepEqual(targets(),[1,2,3,4]);
select(1);
R.act(g,'m',action());
show('m',{pl:{sawmill:1}});
assert.deepEqual(targets(),[5,9,10]);
Object.assign(ui.rt.pl,{workshop:5,recruiter:9});
R.act(g,'m',action());
R.act(g,'e',{type:'setup-leader',leader:'builder'});
show('m');
select(7);
assert(!targets().includes(11),'the river is not a road');
assert.deepEqual(targets(),D.MAP[7].adj);
assert.equal(action(),null);
select(11);
assert.equal(action(),null);
select(3);
assert.deepEqual(action(),{type:'march',from:7,to:3,n:1});
for(const m of D.MAP.slice(1)) {
  show('m',{mode:'march'});
  const destinations=D.MAP.slice(1).filter(d=>R.canMove(g,'m',m.id,d.id)).map(d=>d.id);
  assert.equal(targets().includes(m.id),!!destinations.length);
  if(destinations.length) {
    select(m.id);
    assert.deepEqual(targets(),destinations);
  }
}
show('m',{mode:'build',bt:'workshop'});
assert(!targets().includes(1));
select(5);
assert.deepEqual(targets(),[1]);
select(1);
assert.deepEqual(action(),{type:'build',building:'workshop',clearing:5,wood:{1:1}});
R.act(g,'m',action());
assert.equal(g.board[5].buildings.length,2);
g.crafted=[{pid:'m',clearing:5,index:0}];
show('m',{mode:'craft',card:101});
ui.snap.game.hand.push({id:101,cost:['bunny','bunny'],kind:'persistent'});
assert.deepEqual(targets(),[5]);
select(5);
assert.deepEqual(targets(),[]);
assert.deepEqual(R.view(g,'e').spentCraft,[]);
show('e',{mode:'decree',dc:51});
const view=ui.snap.game;
view.active='e';
assert.deepEqual(targets(),[3]);
select(3,7);
assert.deepEqual(action(),{type:'decree',card:51,from:3,to:7,n:1});
view.pending={who:'e',kind:'cobbler',moves:[{from:3,to:6,max:3}]};
ui.rt=run('rtFresh()');
assert.deepEqual(targets(),[3]);
select(3);
assert.deepEqual(targets(),[6]);
select(6);
assert.deepEqual(action(),{type:'cobbler',from:3,to:6,n:1});
console.log('Root UI selections passed');
