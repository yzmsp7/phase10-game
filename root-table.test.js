'use strict';
const assert=require('node:assert/strict');
const R=require('./root-game');
const D=require('./root-data');
const {catalog,botPlay}=require('./root-table');
const choices=require('./assets/woodland/choices');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'root-save-'));
process.env.ROOT_SAVE_DIR=dir;
const saves=require('./root-saves');
const players=catalog.factions.map(({key},i)=>({id:'s'+i,name:key,faction:key,bot:i>=2,token:'seat-token-'+i}));
// Render the same client code as the browser with a fixed, public deck.
const vm=require('node:vm');
const client=vm.createContext({
  RootCatalog:catalog,RootChoices:choices,RootSound:{play(){}},btoa,esc:String,
  document:{addEventListener(){},querySelector(){return null},body:{classList:{contains:()=>false}}},
  requestAnimationFrame(){},render(){}
});
for(const file of ['layout','art','table']){
  vm.runInContext(fs.readFileSync(path.join(__dirname,'assets/woodland',file+'.js'),'utf8'),client);
}
{
  assert.deepEqual(catalog.cards,D.buildDeck({dominance:true}));
  const art=vm.runInContext('RootArt.art',client);
  const variants=new Map();
  for(const card of catalog.cards){
    const svg=Buffer.from(art(card).match(/base64,([^"]+)/)[1],'base64').toString();
    assert.match(svg,/^<svg /);
    assert.doesNotMatch(svg,/undefined|NaN|\[object Object\]/);
    variants.set(card.name+'/'+card.suit,svg);
  }
  assert.equal(new Set(variants.values()).size,variants.size);
  const token=vm.runInContext('RootArt.item',client);
  const tokens=new Set();
  for(const kind of Object.keys(D.ITEM_TOTAL)){
    const image=token(kind);
    assert.ok(image.includes('data-item="'+kind+'"'));
    const svg=Buffer.from(image.match(/base64,([^"]+)/)[1],'base64').toString();
    assert.match(svg,/^<svg .*<\/svg>$/s);
    assert.doesNotMatch(svg,/undefined|NaN|\[object Object\]/);
    tokens.add(svg);
  }
  assert.equal(tokens.size,8);
}
function day(){
  const g=R.create(players);
  while(g.phase==='setup') R.autoPlay(g,g.players[g.turn].id);
  return g;
}
{
  const g=day(),pid=players[0].id;
  g.board[11].buildings=['sawmill','sawmill'].map(type=>({pid,type}));
  g.board[11].tokens=[{pid,type:'wood'}];
  g.board[11].warriors={[pid]:12,[players[1].id]:3,[players[2].id]:1};
  g.board[12].buildings=[];g.board[12].warriors={};
  const table=vm.runInContext('RootTable',client);
  const state={game:R.view(g,pid),me:pid,factions:catalog.factions,settings:{}};
  const cell=(html,c)=>html.split(`data-cell="${c}"`)[1].split('</button>')[0];
  const html=table.html(state);
  const mixed=cell(html,11);
  assert.match(mixed,/建築 3 格，已蓋 2 格，廢墟 1 格，空位 0 格/);
  assert.equal(mixed.match(/鋸木廠 ×1/g).length,2);
  assert.match(mixed,/木材 ×1/);
  assert.match(mixed,/共 16 名士兵，貓咪貴族 12 名，飛鷹王朝 3 名，森林聯盟 1 名/);
  assert.match(mixed,/貓<b>12<\/b>/);
  assert.match(cell(html,12),/0 兵/);
  assert.match(cell(html,12),/class="wt-open"/);
  assert.match(cell(html,12),/class="wt-ruin"/);
  assert.match(cell(html,1),/建築 1 格，已蓋 1 格/); // The keep is a token.
  state.game.ruins=state.game.ruins.filter(id=>id!==11);
  const explored=cell(table.html(state),11);
  assert.match(explored,/建築 3 格，已蓋 2 格，空位 1 格/);
  assert.doesNotMatch(explored,/class="wt-ruin"/);
  table.click('findsawmill');
  assert.match(table.html(state),/data-cell="11"[^>]*wt-found/);
  table.click('findsawmill');
  assert.doesNotMatch(table.html(state),/wt-found/);
}
{
  const g=day(),pid=players[0].id;
  for(const cell of Object.values(g.board)){cell.warriors={};cell.buildings=[];}
  g.board[1].warriors[pid]=23;
  for(const c of [2,2,4])g.board[c].buildings.push({type:'recruiter',pid});
  const v=R.view(g,pid), i=choices.draft(v,catalog,[]).options.findIndex(o=>o.value==='recruit');
  assert.ok(i>=0);
  const before=structuredClone(g);
  assert.throws(()=>R.act(g,pid,{type:'recruit',clearings:[4,4]}),/招募所/);
  assert.deepEqual(before,g);
  assert.deepEqual(choices.draft(v,catalog,[i]).options.map(o=>o.value),[2,4]);
  const {action}=choices.draft(v,catalog,[i,1,0]);
  assert.deepEqual(action,{type:'recruit',clearings:[4,2]});
  R.act(g,pid,action);
  assert.equal(g.board[4].warriors[pid],1);assert.equal(g.board[2].warriors[pid],1);
}
{
  const g=day(),pid=players[0].id;
  const c=2;
  g.board[c]={buildings:[],tokens:[],warriors:{}};
  for(let i=0;i<2;i++) R.place(g,pid,c,'workshop');
  const cards=D.buildDeck().filter(x=>x.kind==='item'&&x.cost.length===1&&x.cost[0]===D.MAP[c].suit);
  const hand=g.players[0].hand=[cards[0],cards[1],cards.find(c=>c.item!==cards[0].item)];
  R.craft(g,pid,hand[0].id,[c]);
  R.craft(g,pid,hand[0].id,[c]);
  R.strike(g,c,pid,1,['workshop'],players[1].id);
  assert.deepEqual(g.crafted,[{pid,clearing:c,index:0}]);
  R.place(g,pid,c,'workshop');
  R.craft(g,pid,hand[0].id,[c]);
  assert.equal(g.crafted.length,2);
}
{
  // Connection previews are relative to the destination, not to the keep.
  const g=day(), [cat,bird]=g.players, pid=cat.id;
  for(const c of [8,9,12]) g.board[c].warriors={};
  for(const c of [3,4,5,10])g.board[c].tokens=[{pid,type:'wood'}];
  const snapshot=()=>structuredClone(R.view(g,pid));
  const routes=choices.woodRoutes(snapshot(),catalog,10,pid);
  assert.deepEqual(routes.get(10),[10]);
  assert.deepEqual(routes.get(5),[5,1,10]);
  assert.ok(!routes.has(4)&&!routes.has(3));
  assert.equal(choices.woodRoutes(snapshot(),catalog,3,pid).size,0);
  const table=vm.runInContext('RootTable',client);
  const screen=()=>table.html({code:'delivery',game:snapshot(),me:pid,factions:catalog.factions,settings:{}});
  screen();
  table.click('findwood');
  assert.match(screen(),/不連通/);
  table.click('inspect10');
  const html=screen();
  assert.match(html,/空地 10 可用 3 木/);
  assert.match(html,/就地使用/);
  assert.match(html,/領地中斷/);
  assert.match(html,/未統治/);
  assert.match(html,/data-route="5-1"/);
  assert.match(html,/data-route="1-10"/);
  table.click('findwood');
  assert.doesNotMatch(screen(),/data-route=/);

  // A second legal route remains after losing the first. The river alone
  // cannot connect clearings 5 and 10 once both road approaches are gone.
  g.board[1].warriors={[bird.id]:4};
  assert.deepEqual(choices.woodRoutes(snapshot(),catalog,10,pid).get(5),[5,2,10]);
  g.board[2].warriors={};
  const cut=snapshot();
  assert.equal(choices.woodRoutes(cut,catalog,10,pid).has(5),false);
  const path=[];
  for(const value of ['build','sawmill',10]){
    const i=choices.draft(cut,catalog,path).options.findIndex(o=>o.value===value);
    assert.ok(i>=0);
    path.push(i);
  }
  assert.deepEqual(choices.draft(cut,catalog,path).allocation.sources,[{c:10,limit:1}]);
  assert.throws(()=>R.act(g,pid,{type:'build',building:'sawmill',clearing:10,wood:{5:1}}),/連成一片/);
}
{
  // A stack is a single source. The opponent-controlled corner is not connected.
  const g=day(),[cat,bird]=g.players, pid=cat.id;
  const token={type:'wood',pid};
  g.board[9].buildings.push({pid,type:'sawmill'});
  g.board[9].tokens.push(token,token,token);
  g.board[3].tokens.push(token);
  const v=R.view(g,pid),d=path=>choices.draft(v,catalog,path);
  const path=[];
  for(const value of ['build','sawmill',10]){
    const i=d(path).options.findIndex(o=>o.value===value);
    assert.ok(i>=0);
    path.push(i);
  }
  assert.deepEqual(d(path).allocation.sources,[{c:1,limit:1},{c:9,limit:3}]);
  const change=(p,n)=>choices.adjust(v,catalog,p,d(p).allocation,n);
  const auto=change(path,'fill');
  assert.deepEqual(d(auto).action.wood,{1:1,9:1});
  assert.deepEqual(change(auto,'clear'),path);
  const fewer=change(auto,-1);
  assert.equal(d(fewer).action,undefined);
  assert.deepEqual(change(fewer,3),fewer);
  const action=d(change(fewer,9)).action;
  assert.deepEqual(action.wood,{9:2});
  assert.equal(g.board[9].tokens.length,3);
  const table=vm.runInContext('RootTable',client);
  const observe=()=>table.html({code:'observer',game:structuredClone(R.view(g,bird.id)),me:bird.id,factions:catalog.factions,settings:{}});
  observe();
  R.act(g,pid,action);
  assert.equal(g.board[9].tokens.length,1);
  assert.equal(g.board[3].tokens.length,1);
  const screen=observe();
  assert.match(screen,/wt-feed[^]*在空地 10 建造鋸木廠，使用木材 空地 9 ×2[^]*<\/section>/);
  assert.match(screen,/wt-changed/);
  assert.ok(screen.includes('class="wt-notices"')&&screen.includes('建造鋸木廠<em>+2 分'));
  assert.ok(screen.includes('木材來自空地 9 ×2'));
  assert.ok(screen.includes('木材 −2')&&screen.includes('+鋸木廠'));
  assert.match(screen,/class="wt-card-body"/);
  assert.doesNotMatch(screen,/wt-zoom/);
  assert.match(screen,/卡牌圖鑑/);
  R.win(g,pid,'測試勝利');
  const final=observe();
  assert.match(final,/貓咪貴族獲勝！/);
  assert.ok(!final.includes('wt-notices'));
  cat.dominance={suit:'bird'};
  g.players[3].coalition=pid;
  g.winners.push(g.players[3].id);
  const win=observe();
  assert.match(win,/結盟雙方獲勝/);
  assert.match(win,/支配勝利/);
  assert.match(win,/神秘遊俠與盟友共享勝利/);
}
{
  const g=day(),[cat,bird]=g.players;
  const table=vm.runInContext('RootTable',client);
  const observe=(id=bird.id)=>table.html({code:'actions',me:id,game:structuredClone(R.view(g,id)),factions:catalog.factions,settings:{}});
  assert.ok(!observe().includes('wt-notices'));
  R.act(g,cat.id,{type:'recruit'});
  const recruit=observe();
  assert.ok(recruit.includes('招募 1 名戰士')&&recruit.includes('空地 5 +1 兵'));
  R.act(g,cat.id,{type:'march',from:5,to:1,n:2});
  const move=observe();
  assert.ok(move.includes('空地 5 → 空地 1')&&move.includes('wt-notice prior'));
  assert.ok(move.includes('wt-impact')&&move.includes('出發')&&move.includes('+2 兵'));
  assert.equal((observe().match(/class="wt-notice /g)||[]).length,2);
  table.click('recent');
  assert.ok(observe().includes('data-v="replay1"'));
  table.click('replay1');
  const replay=observe();
  assert.ok(replay.includes('重看 · 貓咪貴族')&&replay.includes('招募 1 名戰士'));
  assert.equal(g.board[5].warriors[cat.id]||0,0);
  assert.ok(!observe(cat.id).includes('wt-notices'));
  R.act(g,cat.id,{type:'march',from:1,to:5,n:1});
  assert.ok(!observe(cat.id).includes('wt-impact'));
}
{
  const g=day(),[cat,eagle,ally,rogue]=g.players;
  const table=vm.runInContext('RootTable',client);
  const snap=()=>structuredClone(R.view(g,cat.id));
  const screen=()=>table.html({code:'boards',game:snap(),me:cat.id,factions:catalog.factions,settings:{}});
  assert.ok(screen().includes('wt-stack-deck'));
  for(const [i,p] of g.players.entries()){
    table.click('board'+i);
    const mat=screen().split('class="wt-mat"')[1].split('</article>')[0];
    assert.ok(mat.includes('data-faction="'+p.faction+'"'));
    assert.doesNotMatch(mat,/NaN|undefined/);
    if(p===cat)assert.equal((mat.match(/class="wt-spaces"/g)||[]).length,3);
    if(p===eagle)assert.match(mat,/命令表/);
    if(p===ally)assert.ok(mat.includes('支持者 3')&&!mat.includes('wt-pile-supporters'));
    if(p===rogue)assert.match(mat,/道具軌道[\s\S]*損壞區[\s\S]*任務/);
  }
  table.click('tabhand');screen();
  const before=snap();
  const drawn=R.draw(g,cat.id,2);
  R.draw(g,eagle.id,1);g.turnNo++;
  assert.equal(snap().hand.length,before.hand.length+2);
  const mine=snap();
  for(const c of drawn)assert.ok(mine.hand.some(x=>x.id===c.id));
  assert.equal(mine.deck,before.deck-3);
  assert.equal((screen().match(/wt-draw/g)||[]).length,2);
  assert.ok(!screen().includes('wt-draw')); // No replay when reopening a tab.
}
{
  const g=R.create([players[3],players[0],players[1],players[2]]);
  while(g.phase==='setup')R.autoPlay(g,g.players[g.turn].id);
  const [v]=g.players;
  v.loc={clearing:5};
  v.inv=['boot','tea','sword','sword','hammer','torch'].map((kind,id)=>({
    kind,id,up:id!==2,zone:id===1?'track':id===3?'damaged':'satchel'
  }));
  R.act(g,v.id,{type:'end-phase'});
  const table=vm.runInContext('RootTable',client);
  const screen=()=>table.html({code:'gear',game:R.view(g,v.id),me:v.id,factions:catalog.factions,settings:{}});
  screen();table.click('tabplayers');
  const mat=screen().split('class="wt-mat"')[1].split('</article>')[0];
  assert.ok(mat.includes('wt-tool spent')&&mat.includes('wt-tool broken'));
  assert.equal((mat.match(/class="wt-item-art"/g)||[]).length,v.inv.length+2*v.questsUp.length);
  table.click('tabsupply');
  const gallery=screen().split('class="wt-gallery"')[1].split('<p>牌堆')[0];
  assert.equal((gallery.match(/class="wt-item-art"/g)||[]).length,8);
  const view=R.view(g,v.id);
  const repair=choices.draft(view,catalog,[]).options.findIndex(o=>o.value==='repair');
  assert.ok(repair>=0);
  const pick=choices.draft(view,catalog,[repair]);
  assert.deepEqual(pick.options.map(o=>[o.value,o.icons]),[[3,['sword']]]);
  R.act(g,v.id,choices.draft(view,catalog,[repair,0]).action);
  assert.equal(v.inv[3].zone,'satchel');
  assert.equal(v.inv[2].up,false);
}
{
  // Identical card names can occur in both collections. Only the card's
  // actual location determines which action can use it.
  const g=R.create([players[2],players[0],players[1],players[3]]);
  while(g.phase==='setup')R.autoPlay(g,g.players[g.turn].id);
  const [a,cat]=g.players;
  const card=suit=>catalog.cards.find(x=>x.suit===suit);
  a.hand=[card('fox')];
  a.supporters=[card('bunny'),card('bird')];
  assert.equal(a.hand[0].name,a.supporters[0].name);
  const table=vm.runInContext('RootTable',client);
  const screen=(id=a.id)=>table.html({code:'piles',me:id,game:structuredClone(R.view(g,id)),settings:{},factions:catalog.factions});
  const panel=()=>screen().split('class="wt-panel">')[1];
  const choose=values=>{
    const view=R.view(g,a.id),path=[];
    for(const value of values){
      const i=choices.draft(view,catalog,path).options.findIndex(o=>o.value===value);
      assert.ok(i>=0);
      table.click('pick'+i);path.push(i);screen();
    }
    return choices.draft(view,catalog,path);
  };
  assert.ok(panel().includes('data-pile="supporters"'));
  assert.ok(!panel().includes('製作'));
  table.click('tabhand');
  assert.ok(panel().includes('data-pile="hand"')&&!panel().includes('data-pile="supporters"'));
  const pay=choose(['spread',5]);
  assert.deepEqual(pay.options.map(o=>o.cardId),a.supporters.map(c=>c.id));
  assert.ok(panel().includes('data-pile="supporters"'));
  table.click('tabhand');
  assert.ok(panel().includes('disabled')&&panel().includes('這一步請選支持者'));
  table.click('reset');screen();
  R.act(g,a.id,{type:'end-phase'});
  screen();table.click('tabsupporters');screen();
  const move=choose(['mobilize']);
  assert.ok(panel().includes('data-pile="hand"'));
  assert.deepEqual(move.options.map(o=>o.cardId),a.hand.map(c=>c.id));
  assert.ok(screen().includes('wt-transfer'));
  a.supporters.push(...catalog.cards.slice(-3));
  assert.ok(screen().includes('棄牌堆 · 支持者已滿'));
  assert.ok(!screen(cat.id).includes('data-v="tabsupporters"'));
}
{
  const g=day(),[cat,,alliance]=g.players;
  g.manualDice=true;
  g.board[5].warriors={[cat.id]:3,[alliance.id]:3};
  g.forceDice=[3,1];
  R.act(g,cat.id,{type:'battle',clearing:5,target:alliance.id});
  assert.equal(g.pending[0].kind,'ambush');
  assert.throws(()=>R.act(g,cat.id,{type:'battle-roll'}));
  R.act(g,alliance.id,{type:'ambush',card:null});
  R.settle(g);
  assert.equal(g.battle.roll,null);
  assert.deepEqual(g.forceDice,[3,1]);
  const table=vm.runInContext('RootTable',client);
  const screen=id=>table.html({code:'dice',me:id,game:structuredClone(R.view(g,id)),settings:{},factions:catalog.factions});
  const watcher=screen(alliance.id);
  assert.ok(watcher.includes('等待 marquise 擲骰')&&!watcher.includes('<dialog class="wt-dice'));
  const prompt=screen(cat.id);
  assert.ok(prompt.includes('輪到你擲骰')&&prompt.includes('游擊戰'));
  const {action}=choices.draft(R.view(g,cat.id),catalog,[]);
  assert.deepEqual(action,{type:'battle-roll'});
  const bot=structuredClone(g);
  botPlay(bot,cat.id,'normal');
  assert.deepEqual(bot.lastRoll.dice,[3,1]);
  R.act(g,cat.id,{...action,dice:[0,0]});
  assert.deepEqual(g.lastRoll.dice,[3,1]);
  assert.equal(g.lastRoll.hits[cat.id],3);
  assert.equal(g.lastRoll.hits[alliance.id],1);
  assert.ok(screen(cat.id).includes('攻方 1 點　·　守方 3 點'));
  table.click('diceClose');
  assert.ok(!screen(cat.id).includes('wt-dice landed'));
  assert.throws(()=>R.act(g,cat.id,action));
}
{
  // An ambush that eliminates the attackers must not prompt for a throw.
  const g=day(),[cat,eagle]=g.players;
  g.manualDice=true;
  g.board[5].buildings=[];
  g.board[5].warriors={[cat.id]:1,[eagle.id]:2};
  const ambush=catalog.cards.find(x=>x.kind==='ambush'&&x.suit==='bird');
  eagle.hand=[ambush];
  R.act(g,cat.id,{type:'battle',clearing:5,target:eagle.id});
  R.act(g,eagle.id,{type:'ambush',card:ambush.id});
  R.act(g,cat.id,{type:'foil',card:null});
  if(g.pending[0]?.kind==='field-hospital')R.autoPlay(g,cat.id);
  assert.equal(g.battle,null);
  assert.equal(g.lastRoll,undefined);
}
{
  const room={kind:'root',players,game:day(),host:players[0].id,settings:{turn:60,difficulty:'hard'}};
  const rooms=new Map();
  function make(kind,turn,settings) {
    const r={code:'A'+rooms.size,kind,settings};rooms.set(r.code,r);return r;
  }
  assert.throws(()=>saves.save(room,players[1]),/房主/);
  saves.save(room,players[0]);
  const a=saves.seat(room,'s0').checkpoint,b=saves.seat(room,'s1').checkpoint;
  const raw=fs.readFileSync(path.join(dir,a.id+'.json'),'utf8');
  assert.ok(!raw.includes('seat-token'));
  assert.notEqual(a.key,b.key);
  assert.throws(()=>saves.resume({...a,key:'bad'},rooms,make),/座位/);
  assert.throws(()=>saves.resume({...a,id:'../root.js'},rooms,make),/無效/);
  const first=saves.resume(a,rooms,make),second=saves.resume(b,rooms,make);
  assert.equal(first.code,second.code);assert.notEqual(first.token,second.token);
  const restored=rooms.get(first.code);
  assert.equal(restored.game.manualDice,true);
  for(const p of players){
    const v=R.view(restored.game,p.id);
    assert.deepEqual(v,JSON.parse(JSON.stringify(R.view(room.game,p.id))));
    if(p.faction!=='alliance')assert.equal(v.supporters,undefined);
    assert.ok(v.players.every(q=>!q.hand));
  }
  for(let i=0;i<50;i++)botPlay(restored.game,restored.game.players[restored.game.turn].id,'hard');
  assert.ok(restored.game.turnNo>room.game.turnNo);
  fs.unlinkSync(path.join(dir,a.id+'.json'));fs.rmdirSync(dir);
}
console.log('root-table.test.js: cards, faction boards, Alliance piles, map, recruit, craft, wood routes, activity, results, manual dice, multiplayer restore and privacy passed');
