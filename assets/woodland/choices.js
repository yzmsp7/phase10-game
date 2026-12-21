// Each yield describes one decision. Replay a path of button indices against the
// player's view to undo a choice, or to restore a draft after an online update.
const RootChoices = (() => {
  const suit = {fox:'狐', bunny:'兔', mouse:'鼠', bird:'鳥', wild:'任意'};
  const piece = {warrior:'戰士', sawmill:'鋸木廠', workshop:'工坊', recruiter:'招募所', wood:'木材', keep:'要塞', roost:'棲木', sympathy:'同情', base:'基地'};
  const col = {recruit:'招募', move:'移動', battle:'戰鬥', build:'建造'};
  const item = {boot:'靴子', bag:'背包', tea:'茶', coins:'錢袋', sword:'劍', crossbow:'十字弓', hammer:'錘子', torch:'火把'};
  const leader = {builder:'建築師 · 招募與移動，製作照常得分', charismatic:'魅力領袖 · 招募與戰鬥，每次招募兩人',
    commander:'指揮官 · 移動與戰鬥，進攻多一擊', despot:'專制君主 · 移動與建造，拆除額外得分'};
  const hero = {thief:'盜賊 · 偷取手牌', tinker:'工匠 · 回收棄牌', ranger:'巡林客 · 躲藏修理'};
  // Keep the identifiers used by the rules and translate only at display time.
  const labels = {
    'Root Tea':'林地紅茶','Travel Gear':'旅行裝備','A Visit to Friends':'拜訪友人','Woodland Runners':'林地跑鞋',
    'Gently Used Knapsack':'二手背包',"Smuggler's Trail":'走私小徑','Mouse-in-a-Sack':'袋中鼠','Birdy Bindle':'鳥兒包袱',
    Anvil:'鐵砧','Foxfolk Steel':'狐族精鋼',Sword:'寶劍','Arms Trader':'軍火商',Crossbow:'十字弓',
    'Protection Racket':'收保護費','Bake Sale':'糕點義賣',Investments:'投資','Brutal Tactics':'殘酷戰術',
    'Tax Collector':'收稅官',Cobbler:'鞋匠','Command Warren':'指揮中心','Better Burrow Bank':'地洞銀行',
    'Stand and Deliver!':'攔路搶劫',Codebreakers:'情報員','Scouting Party':'偵察隊',Armorers:'護甲匠',Sappers:'工兵',
    'Royal Claim':'皇家宣言','Favor of the Foxes':'狐族援助','Favor of the Rabbits':'兔族援助','Favor of the Mice':'鼠族援助',
    Ambush:'伏擊',Dominance:'支配卡','Loyal Vizier':'忠誠顧問',
    Errand:'跑腿',Escort:'護送','Expel Bandits':'驅逐盜匪','Fend off a Bear':'擊退野熊',Fundraising:'募款',
    'Give a Speech':'演說','Guard Duty':'站崗','Logistics Help':'支援運輸','Repair a Shed':'修補工棚',
    Builder:'建築師',Charismatic:'魅力領袖',Commander:'指揮官',Despot:'專制君主',Thief:'盜賊',Tinker:'工匠',Ranger:'巡林客'
  };
  const label = name=>labels[name]||name;
  const effect = {
    'Brutal Tactics':'進攻時可多造成 1 次命中，防守方獲得 1 分。','Tax Collector':'白天可移除己方 1 名戰士，抽 1 張牌。每回合限一次。',
    Cobbler:'傍晚開始時可免費移動一次。','Command Warren':'白天開始時可免費戰鬥一次。',
    'Better Burrow Bank':'鳥鳴開始時可與一名敵人各抽 1 張牌。','Stand and Deliver!':'鳥鳴時可隨機拿取一名敵人的 1 張手牌，對方獲得 1 分。每回合限一次。',
    Codebreakers:'白天可查看一名其他玩家的手牌。每回合限一次。','Scouting Party':'你進攻時不受伏擊影響。',
    Armorers:'戰鬥時可棄掉此牌，抵銷所有來自擲骰的命中。',Sappers:'防守時可棄掉此牌，多造成 1 次命中。',
    'Royal Claim':'鳥鳴時可棄掉此牌，每統治一處空地得 1 分。',Ambush:'戰鬥開始時可打出，防守方立即造成 2 次命中。攻擊方可用相符的伏擊牌反制。'
  };
  function description(c) {
    if(c.kind==='dominance') return '鳥鳴開始時，若統治'+(c.suit==='bird'?'兩處相對的角落':'三處'+suit[c.suit]+'空地')+'便獲勝。';
    if(c.kind==='oneshot') return '移除所有'+suit[c.suit]+'空地的敵方棋子，然後棄掉此牌。';
    return effect[c.name]||c.text||'';
  }
  const opt = (value,label,loc) => ({value,label,loc});
  const numbers = (n,start=1) => Array.from({length:n-start+1},(_,i)=>opt(i+start,String(i+start)));
  const unique = xs => [...new Set(xs)];
  const cards = list => list.map(c=>({...opt(c.id,suit[c.suit]+' · '+label(c.name)),cardId:c.id,card:c}));
  const gear = i => item[i.kind]+' #'+i.id+(i.zone==='damaged'?' 損壞':i.zone==='track'?' 軌道':' 背包內')+(i.up?'':' 耗盡');
  const fits = (card,s) => card.suit==='bird' || card.suit===s;
  const choose = function*(title,options) { return yield {title,options}; };
  function* many(title,options,count,optional=false) {
    const pool=options.slice(), out=[];
    while(out.length<count) {
      const next=yield* choose(title+' '+(out.length+1)+' / '+count,optional?[...pool,opt(null,'完成選擇')]:pool);
      if(next===null) break;
      out.push(next);
      pool.splice(pool.findIndex(o=>o.value===next),1);
    }
    return out;
  }

  // Keep one option per clearing even when several tokens can come from it.
  // In a build these are in breadth-first order from the site, nearest first.
  function* allocate(kind,places,count,site) {
    const sources=unique(places).map(c=>({c,limit:places.filter(x=>x===c).length}));
    const picked=[];
    while(picked.length<count){
      const options=sources.filter(({c,limit})=>picked.filter(x=>x===c).length<limit)
        .map(({c})=>opt(c,'空地 '+c,'c'+c));
      const c=yield {title:kind,options,allocation:{kind,sources,count,site,picked:picked.slice()}};
      picked.push(c);
    }
    return picked;
  }

  // One shortest road route per source, in the same nearest-first order
  // used by automatic payment. The destination must also be ruled.
  function woodRoutes(g,D,site,owner){
    const routes=new Map();
    if(!owner||g.rulers[site]!==owner)return routes;
    routes.set(site,[site]);
    for(const [c,route] of routes){
      for(const next of D.map[c].adj){
        if(g.rulers[next]===owner&&!routes.has(next))routes.set(next,[next,...route]);
      }
    }
    return routes;
  }

  function* decide(g,D) {
    const {me,hand,players,board,ts,pending:p}=g, mine=players.find(q=>q.id===me);
    const by=id=>players.find(q=>q.id===id), others=players.filter(q=>q.in && q.id!==me);
    const all=D.map.slice(1).map(x=>x.id), at=c=>D.map[c].suit;
    const free=c=>D.map[c].slots-board[c].buildings.length-Number(g.ruins.includes(c));
    const places=cs=>cs.map(c=>opt(c,c+' · '+suit[at(c)],'c'+c));
    const woods=fs=>fs.map(f=>opt(f,'森林 '+f+'（'+D.forests[f].join('、')+'）','f'+f));
    const where=(title,cs)=>choose(title,places(cs));
    const target=(ids,title='選擇對象',pass=false)=>choose(title,[...(pass?[opt(null,'不帶盟友')]:[]),...ids.map(id=>opt(id,by(id).name))]);
    const gearOption=(i,suffix='')=>({...opt(i.id,gear(i)+suffix),icons:[i.kind]});
    const inventory=ids=>ids.map(id=>gearOption(mine.inv.find(i=>i.id===id)));
    function* move(moves) {
      const from=yield* where('從哪裡出發？',unique(moves.map(m=>m.from)));
      const to=yield* where('移到哪裡？',moves.filter(m=>m.from===from).map(m=>m.to));
      const n=yield* choose('移動幾名戰士？',numbers(moves.find(m=>m.from===from && m.to===to).max));
      return {from,to,n};
    }
    function* battle(cs) {
      const clearing=yield* where('選擇戰場',cs);
      return {clearing,target:yield* target(g.foes[clearing],'攻擊哪一方？')};
    }
    const yesNo=title=>choose(title,[opt(true,'使用'),opt(false,'略過')]);
    if(p) {
      const type=p.kind, a={type};
      switch(type) {
        case 'setup-keep': case 'setup-corner':
          a.clearing=yield* where(type==='setup-keep'?'在角落建立要塞':'選擇起始棲木',p.corners); break;
        case 'setup-buildings':
          a.placements=[];
          for(const t of p.types) {
            const cs=p.clearings.filter(c=>free(c)>a.placements.filter(x=>x.clearing===c).length);
            a.placements.push({type:t,clearing:yield* where('放置'+piece[t],cs)});
          }
          break;
        case 'setup-leader': case 'new-leader':
          a.leader=yield* choose('選擇領袖',(p.leaders||p.options).map(l=>opt(l,leader[l]))); break;
        case 'new-roost': a.clearing=yield* where('重建棲木',p.options); break;
        case 'ambush': case 'foil': case 'field-hospital': case 'outrage': {
          const names={ambush:'發動伏擊',foil:'反制伏擊','field-hospital':'野戰醫院救回 '+p.n+' 名戰士',outrage:'眾怒 · 交給森林聯盟一張牌'};
          const opts=cards(hand.filter(c=>p.cards.includes(c.id)));
          if(type!=='outrage'||!opts.length) opts.push(opt(null,type==='outrage'?'沒有符合的牌，展示手牌':'略過'));
          a.card=yield* choose(names[type],opts); break;
        }
        case 'battle-roll': break;
        case 'battle-effects': a.use=yield* many('使用戰鬥效果',p.options.map(x=>opt(x,label(x))),p.options.length,true); break;
        case 'hits': a.pieces=yield* many('移除棋子',p.options.map(t=>opt(t,piece[t])),p.n); break;
        case 'place-wood': a.clearings=yield* allocate('生產木材',p.clearings,p.n); break;
        case 'discard': a.cards=yield* many('捨棄手牌',cards(hand),p.n); break;
        case 'supporters-trim': a.cards=yield* many('捨棄支持者',cards(g.supporters.filter(c=>p.cards.includes(c.id))),p.n); break;
        case 'burrow-bank':
          a.use=yield* yesNo('與對手各抽一張牌？');
          if(a.use && p.targets) a.target=yield* target(p.targets); break;
        case 'command-warren':
          if(yield* yesNo('發動免費戰鬥？')) Object.assign(a,yield* battle(p.clearings)); else a.clearing=null; break;
        case 'cobbler':
          if(yield* yesNo('免費移動一次？')) Object.assign(a,yield* move(p.moves)); else a.from=null; break;
        case 'ops': {
          const ops=[['recruit','招募',p.recruit],['organize','組織同情',p.organize],['move','移動',p.moves],['battle','戰鬥',p.battles]];
          a.op=yield* choose('軍事行動 · 剩 '+p.left+' 次',[...ops.filter(x=>x[2].length).map(([k,t])=>opt(k,t)),opt('end','結束軍事行動')]);
          if(a.op==='move') Object.assign(a,yield* move(p.moves));
          else if(a.op==='battle') Object.assign(a,yield* battle(unique(p.battles.map(x=>x.clearing))));
          else if(a.op!=='end') a.clearing=yield* where('選擇空地',p[a.op]);
          break;
        }
        case 'vb-character': a.character=yield* choose('選擇身分',p.characters.map(k=>opt(k,hero[k]))); break;
        case 'vb-forest': a.forest=yield* choose('選擇起始森林',woods(p.forests)); break;
        case 'vb-refresh': case 'vb-trim': case 'vb-sweep': case 'vb-damage': {
          const titles={'vb-refresh':'整備道具','vb-trim':'丟棄道具','vb-damage':'損壞道具','vb-sweep':'損壞道具'};
          if(p.ally) a.ally=yield* choose('由盟友承受幾次命中？',numbers(Math.min(p.n,p.ally),0));
          a.items=yield* many(titles[type],inventory(p.items),Math.min(p.items.length,p.n-(a.ally||0))); break;
        }
        default: throw Error('未知決定 '+type);
      }
      return a;
    }

    const supply=g.supply[me], step=ts.step, day=g.phase==='daylight', dawn=g.phase==='birdsong';
    const own=c=>g.rulers[c]===me, parts=c=>[...board[c].buildings,...board[c].tokens];
    const count=(c,t)=>parts(c).filter(x=>x.pid===me && x.type===t).length;
    const keep=c=>parts(c).some(x=>x.type==='keep'), match=c=>hand.filter(x=>fits(x,at(c)));
    const warriors=(c,id=me)=>board[c].warriors[id]||0;
    const held=name=>mine.persistent.some(x=>x.name===name), ids=xs=>xs.map(q=>q.id);
    const modes=[], act=(key,label,fn)=>modes.push({key,label,fn});
    const simple=(key,label)=>act(key,label,function*(){return {};});
    const pay=(key,label,list)=>act(key,label,function*(){return {card:yield* choose('選擇手牌',cards(list))};});
    const fields=all.filter(c=>g.foes[c].length);
    const vb=mine.faction==='vagabond', here=mine.loc?.clearing;
    const ready=(mine.inv||[]).filter(i=>i.up && i.zone!=='damaged');
    const have=k=>ready.filter(i=>i.kind===k).length;
    if(day && ['craft','decree-craft','play'].includes(step)) {
      const tool={marquise:'workshop',eyrie:'roost',alliance:'sympathy'}[mine.faction];
      const points=vb?(here?Array(have('hammer')).fill(here):[]):all.flatMap(c=>
        Array(Math.max(0,count(c,tool)-g.spentCraft.filter(x=>x===c).length)).fill(c));
      const costs=x=>x.cost.slice().sort((a,b)=>Number(a==='wild')-Number(b==='wild'));
      const ok=(s,c)=>s==='wild'||s===at(c);
      const possible=hand.filter(x=>{
        if(!['item','persistent','oneshot'].includes(x.kind)||held(x.name)||x.item&&!g.itemSupply[x.item]) return false;
        const pool=points.slice();
        return costs(x).every(s=>{const i=pool.findIndex(c=>ok(s,c)); if(i<0)return false; pool.splice(i,1);return true;});
      });
      if(possible.length) act('craft','製作',function*(){
        const card=yield* choose('製作哪張牌？',cards(possible));
        if(vb) return {card};
        const pool=points.slice(), clearings=[];
        for(const s of costs(hand.find(x=>x.id===card))) {
          const c=yield* where('啟用製作點 · '+suit[s],unique(pool.filter(c=>ok(s,c))));
          clearings.push(c); pool.splice(pool.indexOf(c),1);
        }
        return {card,clearings};
      });
    }
    if(mine.faction==='marquise' && day) {
      const available=ts.actionsLeft>0;
      if((available||ts.marchLeft)&&g.moves.length) act('march',ts.marchLeft?'行軍 · 免費第二步':'行軍',()=>move(g.moves));
      if(available && fields.length) act('battle','戰鬥',()=>battle(fields));
      const posts=all.flatMap(c=>Array(count(c,'recruiter')).fill(c));
      if(available && !ts.recruited && supply.warrior && posts.length) act('recruit','招募',function*(){
        if(posts.length<=supply.warrior) return {};
        return {clearings:yield* allocate('分配新兵',posts,supply.warrior)};
      });
      const wood=c=>[...woodRoutes(g,D,c,me).keys()].flatMap(x=>Array(count(x,'wood')).fill(x));
      const cost=t=>D.cat.costs[6-supply[t]], sites=t=>all.filter(c=>own(c)&&free(c)>0&&wood(c).length>=cost(t));
      const types=['sawmill','workshop','recruiter'].filter(t=>supply[t]&&sites(t).length);
      if(available && types.length) act('build','建造',function*(){
        const building=yield* choose('建造什麼？',types.map(t=>opt(t,piece[t]+' · '+cost(t)+' 木 · +'+D.cat.points[t][6-supply[t]]+' 分')));
        const clearing=yield* choose('選擇工地',places(sites(building)).map(o=>({
          ...o,label:`空地 ${o.label} · 空 ${free(o.value)} 格 · 可用 ${wood(o.value).length} 木`
        }))), payment={};
        const picked=yield* allocate('支付木材',wood(clearing),cost(building),{building,clearing});
        for(const c of picked) payment[c]=(payment[c]||0)+1;
        return {building,clearing,wood:payment};
      });
      const mills=all.filter(c=>count(c,'sawmill')&&match(c).length);
      if(available && supply.wood && mills.length) act('overwork','加班',function*(){
        const clearing=yield* where('選擇鋸木廠',mills);
        return {clearing,card:yield* choose('支付手牌',cards(match(clearing)))};
      });
      const bird=hand.filter(x=>x.suit==='bird');
      if(bird.length) pay('spend-bird','花鳥牌增加行動',bird);
    }

    if(step==='decree-add') act('decree-add','加入命令表',function*(){
      const added=[];
      let pool=hand;
      while(pool.length && added.length<2) {
        const opts=cards(pool);
        if(added.length) opts.unshift(opt(null,'只加入一張'));
        const card=yield* choose(added.length?'再加入一張？':'選擇命令牌',opts);
        if(card===null) break;
        const bird=pool.find(c=>c.id===card).suit==='bird';
        added.push({card,col:yield* choose('放入哪一欄？',Object.keys(col).map(k=>opt(k,col[k])))});
        pool=pool.filter(c=>c.id!==card && (!bird||c.suit!=='bird'));
      }
      return {cards:added};
    });
    if(step==='decree-craft' || step==='decree') {
      const left=k=>mine.decree[k].filter(x=>!ts.done.includes(x.id));
      const k=Object.keys(col).find(k=>left(k).length);
      const legal=c=>({
        recruit:count(c,'roost') && supply.warrior && !keep(c),
        build:own(c) && supply.roost && !keep(c) && !count(c,'roost') && free(c)>0,
        battle:fields.includes(c),move:g.moves.some(m=>m.from===c)
      })[k];
      const spots=x=>all.filter(c=>fits(x,at(c)) && legal(c));
      const list=k?left(k).filter(x=>spots(x).length):[];
      if(list.length) act('decree','執行命令 · '+col[k],function*(){
        const card=yield* choose('執行哪張命令？',cards(list));
        const cs=spots(list.find(x=>x.id===card));
        if(k==='move') return {card,...yield* move(g.moves.filter(m=>cs.includes(m.from)))};
        if(k==='battle') return {card,...yield* battle(cs)};
        return {card,clearing:yield* where(col[k]+'地點',cs)};
      });
      else if(step==='decree-craft') simple('decree-go','結束製作 · '+(k?'將發生動亂':'結束命令'));
    }
    if(mine.faction==='alliance') {
      const bases=all.filter(c=>count(c,'base')).map(at), sym=all.filter(c=>count(c,'sympathy'));
      const supporters=c=>g.supporters.filter(x=>fits(x,at(c)));
      const cost=c=>D.alliance.costs[sym.length]+Number(players.some(q=>q.id!==me&&warriors(c,q.id)>=D.alliance.martialLaw));
      function organize(type,label,cs,price) {
        const allowed=cs.filter(c=>supporters(c).length>=price(c));
        if(allowed.length) act(type,label,function*(){
          const clearing=yield* choose(label+'的空地',places(allowed).map(o=>({...o,label:o.label+' · '+price(o.value)+' 張支持者'})));
          return {clearing,cards:yield* many('支付支持者',cards(supporters(clearing)),price(clearing))};
        });
      }
      if(step==='revolt') organize('revolt','起義',sym.filter(c=>!bases.includes(at(c))),()=>D.alliance.revoltCost);
      if(['revolt','spread'].includes(step)&&supply.sympathy) organize('spread','散播同情',all.filter(c=>!keep(c)&&!sym.includes(c)&&
        (!sym.length||sym.some(x=>D.map[x].adj.includes(c)))),cost);
      if(day && hand.length) {
        const eligible=hand.filter(x=>bases.some(s=>fits(x,s)));
        if(supply.warrior && eligible.length) pay('train','訓練軍官',eligible);
        pay('mobilize',!bases.length&&g.supporters.length>=D.alliance.stackCap?'動員 · 支持者已滿，將棄牌':'動員手牌為支持者',hand);
      }
    }
    if(vb) {
      const near=here?D.map[here].adj:D.forests[mine.loc.forest], fs=here?D.near[here]:D.links[mine.loc.forest];
      const allies=here?ids(others.filter(q=>mine.rel[q.id]===3&&warriors(here,q.id))):[];
      const present=here?g.foes[here]:[], torch=have('torch'), damaged=ids(mine.inv.filter(i=>i.zone==='damaged'));
      const boots=c=>players.some(q=>mine.rel[q.id]===-1&&warriors(c,q.id))?2:1;
      function* escort(a) {
        if(allies.length) {
          const pid=yield* target(allies,'帶上盟友？',true);
          if(pid!=null) a.ally={pid,n:yield* choose('同行人數',numbers(warriors(here,pid)))};
        }
        return a;
      }
      if(step==='slip') act('slip','潛行 · 免費',function*(){
        const dest=yield* choose('潛行到哪裡？',[...places(near),...woods(fs)].map(o=>({...o,value:o.loc})));
        const n=Number(dest.slice(1));
        return dest[0]==='f'?{forest:n}:yield* escort({clearing:n});
      });
      const walk=near.filter(c=>have('boot')>=boots(c));
      if(day && walk.length) act('move','移動',function*(){
        const to=yield* choose('移動目的地',places(walk).map(o=>({...o,label:o.label+' · '+boots(o.value)+' 靴'})));
        return yield* escort({to});
      });
      if(day && here) {
        if(have('sword')&&present.length) act('battle','戰鬥 · 劍',function*(){
          const id=yield* target(present,'攻擊哪一方？'), help=allies.filter(x=>x!==id);
          return {target:id,ally:help.length?yield* target(help,'邀請盟友參戰？',true):null};
        });
        if(torch&&g.ruins.includes(here)) simple('explore','探索廢墟 · 火把');
        if(ready.length&&present.length&&match(here).length) act('aid','協助',function*(){
          const id=yield* target(present,'協助哪一方？'), take=unique(by(id).items);
          const card=yield* choose('贈送手牌',cards(match(here)));
          const use=yield* choose('耗盡一件道具',inventory(ids(ready)));
          return {target:id,card,item:use,take:take.length?yield* choose('拿取道具',[opt(null,'不拿取'),...take.map(k=>({...opt(k,item[k]),icons:[k]}))]):null};
        });
        const quests=mine.questsUp.filter(q=>q.suit===at(here)&&q.items.every(k=>have(k)>=q.items.filter(t=>t===k).length));
        if(quests.length) act('quest','完成任務',function*(){
          const quest=yield* choose('選擇任務',quests.map(q=>({...opt(q.id,label(q.name)+' · '+q.items.map(k=>item[k]).join('、')),icons:q.items})));
          return {quest,reward:yield* choose('任務獎勵',[opt('cards','抽兩張牌'),opt('vp','獲得 '+(1+mine.questsDone.filter(q=>q.suit===at(here)).length)+' 分')])};
        });
        if(have('crossbow')&&present.length) act('strike','射擊 · 十字弓',function*(){
          const id=yield* target(present,'射擊哪一方？');
          if(warriors(here,id)) return {target:id};
          const types=unique(parts(here).filter(x=>x.pid===id).map(x=>x.type));
          return {target:id,piece:yield* choose('移除棋子',types.map(k=>opt(k,piece[k])))};
        });
        const victims=present.filter(id=>by(id).handCount);
        if(torch&&mine.character==='thief'&&victims.length) act('special','偷取 · 火把',function*(){return {target:yield* target(victims)};});
        const recycle=g.discard.filter(x=>fits(x,at(here)));
        if(torch&&mine.character==='tinker'&&recycle.length) act('special','回收 · 火把',function*(){return {card:yield* choose('回收棄牌',cards(recycle))};});
      }
      if(day&&have('hammer')&&damaged.length) act('repair','修理 · 錘子',function*(){return {item:yield* choose('修理道具',inventory(damaged))};});
      if(day&&torch&&mine.character==='ranger') act('special','躲藏修理並結束白天',function*(){
        return {items:yield* many('修理道具',inventory(damaged),Math.min(3,damaged.length))};
      });
      const movable=ready.filter(i=>D.track[i.kind]&&(i.zone==='track'||ready.filter(x=>x.kind===i.kind&&x.zone==='track').length<D.track[i.kind]));
      if(movable.length) act('arrange','整理背包',function*(){
        const id=yield* choose('搬移道具',movable.map(i=>gearOption(i,i.zone==='track'?' → 背包':' → 軌道')));
        return {item:id,to:movable.find(i=>i.id===id).zone==='track'?'satchel':'track'};
      });
    }
    const steal=others.filter(q=>q.handCount&&q.coalition!==me&&mine.coalition!==q.id);
    if(dawn&&held('Stand and Deliver!')&&!ts.once.standAndDeliver&&steal.length)
      act('stand-and-deliver','攔路搶劫',function*(){return {target:yield* target(ids(steal))};});
    if(dawn&&held('Royal Claim')&&all.some(own)) simple('royal-claim','皇家宣言 · +'+all.filter(own).length+' 分');
    if(day) {
      if(held('Tax Collector')&&!ts.once.taxCollector&&all.some(c=>warriors(c)))
        act('tax-collector','收稅',function*(){return {clearing:yield* where('移除一名戰士',all.filter(c=>warriors(c)))};});
      if(held('Codebreakers')&&!ts.once.codebreakers&&others.length)
        act('codebreakers','查看手牌',function*(){return {target:yield* target(ids(others))};});
      const available=g.availableDominance.filter(x=>hand.some(c=>fits(c,x.suit)));
      if(available.length) act('take-dominance','拿取支配卡',function*(){
        const card=yield* choose('選擇支配卡',cards(available)), s=available.find(c=>c.id===card).suit;
        return {card,pay:yield* choose('支付手牌',cards(hand.filter(c=>fits(c,s))))};
      });
      const dom=hand.filter(x=>x.kind==='dominance'), coalition=vb&&players.length>=4;
      const low=Math.min(...others.map(q=>q.vp)), partners=others.filter(q=>q.vp===low&&!q.dominance);
      if(mine.vp>=10&&!mine.dominance&&dom.length&&(!coalition||partners.length))
        act('activate-dominance',coalition?'結盟並停止計分':vb?'啟動支配卡 · 無法統治或得分':'啟動支配卡 · 停止計分',function*(){
          const card=yield* choose('改變勝利條件',cards(dom));
          return coalition?{card,target:yield* target(ids(partners),'與誰結盟？')}:{card};
        });
    }
    if(g.canEnd) simple('end-phase',dawn?'進入白天':'結束白天');
    const tools=vb?{move:'boot',battle:'sword',explore:'torch',special:'torch',strike:'crossbow',repair:'hammer',craft:'hammer'}:{};
    const key=yield* choose(dawn?'鳥鳴行動':'白天行動',modes.map(m=>({
      ...opt(m.key,m.label),...(tools[m.key]?{icons:[tools[m.key]]}:{})
    })));
    return {type:key,...yield* modes.find(m=>m.key===key).fn()};
  }
  function draft(g,D,path) {
    const gen=decide(g,D), trail=[];
    let step=gen.next(),allocation;
    for(const i of path) {
      const option=step.value.options[i];
      allocation=step.value.allocation;
      trail.push({...option,title:step.value.title});
      step=gen.next(option.value);
    }
    if(!step.done)return {trail,...step.value};
    const result={trail,action:step.value,options:[]};
    if(allocation)result.allocation={...allocation,picked:[...allocation.picked,trail.at(-1).value]};
    return result;
  }

  // Rebuild indices from clearing ids because full sources disappear from the options.
  function adjust(g,D,path,allocation,change) {
    const {picked,count,sources}=allocation;
    const next=path.slice(0,path.length-picked.length);
    const ids=picked.slice();
    if(change==='fill'){
      for(const {c,limit} of sources){
        const left=limit-ids.filter(x=>x===c).length;
        ids.push(...Array(Math.min(count-ids.length,left)).fill(c));
      }
    }else if(change==='clear') ids.length=0;
    else if(change>0 && ids.length<count) ids.push(change);
    else if(change<0 && ids.includes(-change))ids.splice(ids.lastIndexOf(-change),1);
    for(const c of ids){
      const i=draft(g,D,next).options.findIndex(o=>o.value===c);
      if(i<0)return path;
      next.push(i);
    }
    return next;
  }
  return {draft,adjust,woodRoutes,suit,item,col,piece,leader,hero,gear,label,labels,description};
})();
if(typeof module!=='undefined') module.exports=RootChoices;
