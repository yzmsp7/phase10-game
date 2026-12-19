// The room owns the snapshot and transport. This module owns only the local draft and camera.
const RootTable = (() => {
  const D=RootCatalog, L=RootLayout, C=RootChoices;
  const phase={setup:'開局部署',birdsong:'鳥鳴',daylight:'白天',evening:'傍晚'};
  const colors={marquise:'#ff9b54',eyrie:'#87caff',alliance:'#a9df75',vagabond:'#deb2ff'};
  const short={marquise:'貓',eyrie:'鷹',alliance:'盟',vagabond:'俠'};
  const icon={sawmill:'鋸',workshop:'工',recruiter:'招',roost:'棲',sympathy:'心',base:'基',wood:'木',keep:'堡'};
  const btn=(v,label,cls='')=>`<button class="${cls}" data-a="rtUI" data-v="${v}">${label}</button>`;
  const project=([x,z])=>[50+x*100/L.width,50+z*L.pitch*100/L.height];
  const position=pt=>{const [x,y]=project(pt);return `left:${x}%;top:${y}%`;};
  const cardName=c=>C.suit[c.suit]+' · '+esc(C.label(c.name));
  const dictionary={...C.labels,...C.item,...C.suit,...C.piece};
  const wordPattern=new RegExp('\\b(?:'+Object.keys(dictionary).sort((a,b)=>b.length-a.length).join('|')+')(?![a-zA-Z])','g');
  const message=t=>esc(t.replace(wordPattern,w=>current.game.players.some(p=>p.name.includes(w))?w:dictionary[w]));
  const selectCard=c=>{
    const i=draft?.options.findIndex(o=>o.cardId===c.id);
    return !busy && i>=0?btn('pick'+i,'選用這張牌','primary'):'';
  };
  const hand=list=>`<div class="wt-cards">${list.map(c=>`<article class="${c.suit}"><b>${cardName(c)}</b>
    <small>${c.cost?.length?'製作 '+c.cost.map(s=>C.suit[s]).join('、'):'免製作'}${c.item?' · '+C.item[c.item]+' +'+c.vp+' 分':''}</small>
    ${c.text?`<small>${esc(C.description(c))}</small>`:''}${selectCard(c)}</article>`).join('')||'目前沒有牌'}</div>`;
  const chip=(q,t)=>`<span class="wt-chip" style="--fc:${colors[q.faction]}">${t}</span>`;
  const counts=(obj,names)=>Object.entries(obj).map(([k,n])=>`${names[k]||k} ×${n}`).join('　');
  let key='',path=[],draft=null,focus=null,busy=false,tab='hand',flat=false,failed=false;
  let scene=null,loading=false,current=null;
  const me=()=>current.game.players.find(p=>p.id===current.me);
  const faction=p=>current.factions.find(f=>f.key===p.faction).name;
  const player=id=>current.game.players.find(p=>p.id===id);
  const name=id=>esc(player(id)?.name||'—');
  const parts=(g,c)=>[...g.board[c].buildings,...g.board[c].tokens];
  function detail(g,c) {
    const cell=g.board[c], map=D.map[c], ruin=g.ruins.includes(c);
    const units=g.players.map(p=>{
      const w=cell.warriors[p.id], text=[w?w+' 戰士':'',p.loc?.clearing===c?'遊俠':'',
        ...parts(g,c).filter(x=>x.pid===p.id).map(x=>C.piece[x.type])].filter(Boolean);
      return text.length?chip(p,esc(p.name)+' · '+text.join('、')):'';
    }).join('');
    return `<div class="wt-info"><b>空地 ${c} · ${C.suit[map.suit]}</b>　${g.rulers[c]?name(g.rulers[c])+' 統治':'無人統治'}
      <div>${units||'沒有棋子'}</div>剩餘格位 ${map.slots-cell.buildings.length-Number(ruin)}${ruin?' · 有廢墟':''} · 相鄰 ${map.adj.join('、')}</div>`;
  }
  function mapHTML(g) {
    const locs=draft?.options.map(o=>o.loc)||[], chosen=draft?.trail.map(o=>o.loc)||[];
    const roads=D.map.slice(1).flatMap(c=>c.adj.filter(j=>j>c.id).map(j=>{
      const [x,y]=project(L.cells[c.id]),[a,b]=project(L.cells[j]);
      return `<line x1="${x}" y1="${y}" x2="${a}" y2="${b}"/>`;
    })).join('');
    const cells=D.map.slice(1).map(({id:c,suit})=>{
      const loc='c'+c, idx=locs.indexOf(loc), rl=player(g.rulers[c]);
      const symbols=g.players.map(p=>{
        const w=g.board[c].warriors[p.id], pawn=p.loc?.clearing===c;
        const list=parts(g,c).filter(x=>x.pid===p.id).map(x=>icon[x.type]);
        const types=[...new Set(list)].map(t=>t+(list.filter(x=>x===t).length>1?list.filter(x=>x===t).length:'')).join('');
        return w||pawn||types?chip(p,short[p.faction]+(w||'')+types):'';
      }).join('');
      return `<button data-a="rtUI" data-v="${idx<0?'inspect'+c:'pick'+idx}" style="${position(L.cells[c])};--ruler:${colors[rl?.faction]||'#674c31'}"
        data-cell="${c}" class="wt-cell ${idx>=0?'valid':''} ${chosen.includes(loc)||focus===c?'chosen':''} ${g.battle?.clearing===c?'combat':''}">
        <strong class="${suit}">${c} ${C.suit[suit]}${g.ruins.includes(c)?' ◇':''}</strong><span>${symbols}</span></button>`;
    }).join('');
    const woods=L.forests.slice(1).map((pt,i)=>{
      const f=i+1, idx=locs.indexOf('f'+f), pawn=g.players.some(p=>p.loc?.forest===f);
      if(idx<0&&!pawn) return '';
      return `<button class="wt-forest ${idx>=0?'valid':''}" style="${position(pt)}" data-a="rtUI" data-v="${idx>=0?'pick'+idx:'forest'+f}">${pawn?'俠 · ':''}林${f}</button>`;
    }).join('');
    const river=D.river.map(c=>project(L.cells[c]).join(',')).join(' ');
    return `<div class="wt-map"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${river}" stroke="#59b5c5" stroke-width="2.5" fill="none"/><g stroke="#e4c68e" stroke-width="1">${roads}</g></svg>
      <div class="wt-canvas"></div>${cells}${woods}</div>`;
  }
  function tray(s,g) {
    const active=player(g.active), mine=me(), t=g.ts, battle=g.battle;
    const headline=`<div class="wt-kicker">${phase[g.phase]} · ${name(g.phase==='setup'?g.turn:g.active)} <b class="cd"></b></div>`;
    if(g.status==='over') return `<h2>${g.winners?.includes(g.me)?'你獲勝了！':'對局結束'}</h2>勝方 · ${(g.winners||[]).map(name).join('、')}
      <div class="wt-options">${s.host===s.me?'<button data-a="back" class="primary">再來一局</button>':'等待房主開新局'}</div>`;
    let text=headline;
    if(battle) text+=`<div class="wt-alert">空地 ${battle.clearing} · ${name(battle.attacker)} 攻擊 ${name(battle.defender)} ${battle.roll?' · 🎲 '+battle.roll.join(' / '):''}</div>`;
    if(active.faction==='marquise'&&g.phase==='daylight') text+=`<small>行動剩 ${t.actionsLeft} 次${t.marchLeft?' · 可免費再移動一次':''}</small>`;
    if(!draft) text+=`<h2>等待 ${name(g.turn)} ${g.pending?'回應':'行動'}</h2>`;
    else if(busy) text+='<h2>已送出，等待結算…</h2>';
    else {
      const {trail,options,action,title}=draft;
      const locs=options.some(x=>x.loc);
      text+=`<h2>${action?'確認行動':esc(title)}</h2>`;
      if(trail.length) text+=`<div class="wt-trail">${trail.map(o=>`<span>${o.loc||g.pending&&trail.length===1?esc(o.title)+' · ':''}${esc(o.label)}</span>`).join(' → ')}</div>`;
      if(locs) text+='<small>點地圖上的亮框，或選擇下方地點。</small>';
      text+='<div class="wt-options">'+options.map((o,i)=>btn('pick'+i,esc(o.label),o.value==='end-phase'?'end':'')).join('')+'</div>';
      if(!options.length&&!action) text+='<p>沒有符合條件的選項，請回上一步。</p>';
      text+='<div class="wt-options">'+(trail.length?btn('back','上一步','subtle'):'')+(trail.length>1?btn('reset','重選','subtle'):'')+
        (action?btn('send','確認送出','primary'):'')+'</div>';
    }
    if(focus>0) text+=detail(g,focus);
    if(focus<0) text+=`<div class="wt-info">森林 ${-focus} · 可通往空地 ${D.forests[-focus].join('、')}</div>`;
    if(mine?.faction==='alliance') text+=`<div class="wt-info">支持者 ${g.supporters.length} 張 · 軍官 ${mine.officers} 位<br>${g.supporters.map(cardName).join('、')}</div>`;
    if(mine?.decree) text+=decree(g,mine);
    if(mine?.inv?.length) text+=`<div class="wt-info">${C.hero[mine.character]}<br>${mine.inv.map(C.gear).join('、')}</div>`;
    return text;
  }
  function decree(g,p) {
    return `<div class="wt-info">${C.leader[p.leader]||'選擇領袖中'}${Object.entries(C.col).map(([k,n])=>
      `<div><b>${n}</b>　${p.decree[k].map(c=>g.active===p.id&&g.ts?.done?.includes(c.id)?'<s>'+cardName(c)+'</s>':cardName(c)).join('、')||'—'}</div>`).join('')}</div>`;
  }
  function panels(g) {
    const tabs={hand:'手牌 '+g.hand.length,players:'派系',supply:'供應區',log:'戰報',rules:'玩法'};
    let content='';
    if(tab==='hand') {
      content=hand(g.hand);
      if(g.supporters) content+='<h3>我的支持者</h3>'+hand(g.supporters);
      for(const show of [...(g.shown||[]),...(g.peek?[g.peek]:[])]) content+='<p>'+name(show.of)+' 展示的手牌 · '+(show.cards.map(cardName).join('、')||'空')+'</p>';
      if(me()?.questsUp?.length) content+='<h3>任務</h3>'+quests(me());
    }
    if(tab==='players') content=`<div class="wt-players">${g.players.map(p=>`<div><b style="color:${colors[p.faction]}">${faction(p)} · ${name(p.id)}</b>
      <div>手牌 ${p.handCount} 張　${p.dominance?'支配 · '+C.suit[p.dominance.suit]:p.vp+' 分'}${p.coalition?' · 與 '+name(p.coalition)+' 結盟':''}</div>
      <div>${counts(g.supply[p.id],C.piece)}</div>
      ${p.decree?decree(g,p):''}
      ${p.officers!=null?'軍官 '+p.officers+' 位 · 支持者 '+p.supporterCount+' 張':''}
      ${p.character?`<div>${C.hero[p.character]}<br>${p.inv.map(C.gear).join('、')}<br>${quests(p)}
        <div>${Object.entries(p.rel).map(([id,r])=>name(id)+' · '+(r===-1?'敵對':r===3?'友好':r+' 階')).join('、')}</div></div>`:''}
      <div>${p.items.map(k=>C.item[k]).join('、')}</div>
      <div>${p.persistent.map(cardName).join('、')}</div></div>`).join('')}</div>`;
    if(tab==='supply') content=`<p>${counts(g.itemSupply,C.item)}</p>牌堆 ${g.deck} 張　可拿取的支配卡 · ${g.availableDominance.map(cardName).join('、')||'無'}
      <h3>棄牌堆 · ${g.discard.length}</h3>${hand(g.discard.slice().reverse())}`;
    if(tab==='log') content=g.log.slice().reverse().map(t=>'<div>'+message(t)+'</div>').join('');
    if(tab==='rules') content=rootRules();
    return `<nav>${Object.entries(tabs).map(([k,t])=>btn('tab'+k,t,tab===k?'active':'')).join('')}</nav><div class="wt-panel">${content}</div>`;
  }
  const quests=p=>p.questsUp.map(q=>esc(C.label(q.name))+' · '+C.suit[q.suit]+' · '+q.items.map(k=>C.item[k]).join('、')).join('<br>');
  function html(s) {
    if(!current) window.scrollTo(0,0);
    current=s;
    const g=s.game, next=[s.code,g.me,g.turnNo,g.status,g.players.map(p=>p.in)].join('/');
    if(key!==next) {
      key=next; busy=false; path=[]; focus=null;
    }
    draft=g.status==='play'&&g.turn===s.me?C.draft(g,D,path):null;
    const score=g.players.map(p=>`<div class="${p.id===g.turn&&g.status==='play'?'turn':''}" style="--fc:${colors[p.faction]}">
      <span><b>${faction(p)}</b><small>${name(p.id)}${p.in?(p.id===s.me?' · 你':''):' · 已離開'}</small></span><strong>${p.noScore?'支配':p.vp}</strong></div>`).join('');
    return `<main class="wt"><header><b>ROOT <span>${s.settings.practice?'單人練習':'房號 '+esc(s.code)}</span></b>
      ${failed?'<small>平面地圖</small>':btn('flat',flat?'切換 3D':'平面地圖')}<button data-a="leave">離開</button></header>
      <div class="wt-score">${score}</div>
      <div class="wt-desk"><section>${mapHTML(g)}
      <div class="wt-caption">◇ 廢墟　·　亮框可選　·　點空地查看兵力和建築</div></section>
      <aside aria-live="polite">${tray(s,g)}<div class="wt-last">${g.log.slice(-2).reverse().map(t=>'<div>'+message(t)+'</div>').join('')}</div></aside></div>
      ${panels(g)}</main>`;
  }
  function click(v) {
    if(!current) return;
    if(v==='flat') flat=!flat;
    else if(v.startsWith('tab')) tab=v.slice(3);
    else if(v.startsWith('inspect')) focus=Number(v.slice(7));
    else if(v.startsWith('forest')) focus=-Number(v.slice(6));
    else if(!draft||busy) return;
    else if(v==='back') path.pop();
    else if(v==='reset') {path=[];focus=null;}
    else if(v.startsWith('pick')) {
      const i=Number(v.slice(4)), loc=draft.options[i]?.loc;
      if(!draft.options[i]) return;
      if(loc) focus=loc[0]==='c'?Number(loc.slice(1)):-Number(loc.slice(1));
      path.push(i);
    } else if(v==='send'&&draft.action) {
      busy=true;
      const submitted=key;
      call('act',{action:draft.action,version:current.game.turnNo}).then(r=>{
        if(!r&&key===submitted) {busy=false;render();}
      });
    }
    const cardPicked=v.startsWith('pick') && draft?.options[Number(v.slice(4))]?.cardId!=null;
    render();
    if(cardPicked) document.querySelector('.wt aside')?.scrollIntoView({block:'nearest'});
  }
  function fallback() {
    failed=true;
    if(current) render();
  }
  function mount() {
    const holder=document.querySelector('.wt-canvas');
    if(!holder || !current) return;
    if(flat||failed) {scene?.dispose();scene=null;return;}
    if(scene) {
      holder.appendChild(scene.canvas);
      scene.update(current.game);
    } else if(!loading) {
      loading=true;
      import('./live.js').then(mod=>{
        if(current&&!flat) {scene=mod.createTable(D,fallback);mount();}
      }).catch(err=>{console.warn('3D 地圖無法載入',err);fallback();}).finally(()=>{loading=false;});
    }
  }
  function unmount() {
    scene?.dispose();scene=null;current=null;key='';tab='hand';path=[];draft=null;
  }
  return {html,click,mount,unmount};
})();
