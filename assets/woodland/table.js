// The room owns the snapshot and transport. This module owns only the local draft and camera.
const RootTable = (() => {
  const D=RootCatalog, L=RootLayout, C=RootChoices;
  const phase={setup:'開局部署',birdsong:'鳥鳴',daylight:'白天',evening:'傍晚'};
  const colors={marquise:'#ff9b54',eyrie:'#87caff',alliance:'#a9df75',vagabond:'#deb2ff'};
  const short={marquise:'貓',eyrie:'鷹',alliance:'盟',vagabond:'俠'};
  // Building silhouettes are also the key to the compact map at phone sizes.
  const marks={
    sawmill:['#ffcd70','M12 1L15 5 20 4 19 9 23 12 19 15 20 20 15 19 12 23 9 19 4 20 5 15 1 12 5 9 4 4 9 5ZM12 8a4 4 0 1 0 .01 0'],
    recruiter:['#ff9076','M3 2H6V23H3ZM7 3Q10 1 15 3T22 3V15Q19 17 15 15T7 15Z'],
    workshop:['#90e1e2','M2 7L8 1 19 12 13 18ZM7 11L11 15 4 23 0 19ZM16 16L21 11 24 14 19 19Z'],
    roost:['#95caff','M1 4L10 8 12 12 14 8 23 4 21 10 17 12 20 13 14 17 12 22 10 17 4 13 7 12 3 10Z'],
    base:['#b3e484','M1 21L10 5 8 2 10 1 12 3 14 1 16 2 14 5 23 21H16L12 13 8 21Z'],
    keep:['#ffb375','M2 3H6V7H10V3H14V7H18V3H22V11H20V22H15V17A3 3 0 0 0 9 17V22H4V11H2Z'],
    wood:['#f4dcab','M1 13L13 3 19 4 23 10 12 21 14 16 10 10 6 9ZM6 11a5 5 0 1 0 .01 0M6 14a2 2 0 1 0 .01 0'],
    sympathy:['#84d69d','M12 22Q-3 11 2 5Q6 0 12 7Q18 0 22 5Q27 11 12 22Z']
  };
  const facilities=['wood','sawmill','recruiter','workshop','roost','base','keep'];
  let find='';
  function badge(type,n) {
    const [color,d]=marks[type];
    return `<span class="wt-mark wt-${type} ${type===find?'matched':''}" style="--tint:${color}" title="${C.piece[type]} ×${n}">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" fill="currentColor" d="${d}"/></svg><span>${C.piece[type]}</span>${n>1||type==='wood'?'×'+n:''}</span>`;
  }
  function inventory(list){
    const total={};
    for(const {type} of list) total[type]=(total[type]||0)+1;
    return total;
  }
  const badges=list=>Object.entries(inventory(list)).map(([k,n])=>badge(k,n)).join('');
  // Before picking a destination, show which piles can be pooled. Once a
  // clearing is selected, show the routes to it, including local supplies.
  function woodView(g){
    const cat=g.players.find(p=>p.faction==='marquise');
    if(!cat)return null;
    const piles=D.map.slice(1).map(({id})=>({c:id,n:g.board[id].tokens.filter(t=>t.type==='wood'&&t.pid===cat.id).length})).filter(x=>x.n);
    if(!piles.length)return null;
    const a=draft?.allocation;
    const building=draft?.trail[0]?.value==='build';
    const inspect=focus>0&&!path.length&&!g.pending&&(find==='wood'||(!find&&cat.id===g.me));
    const site=a?.site?.clearing??(building?draft.action?.clearing:null)??(inspect?focus:null);
    const visible=!!site||building||find==='wood';
    const routes=site?C.woodRoutes(g,D,site,cat.id):null;
    const edges=new Map(),groups=[],covered=new Set(),blocked=[];
    let available=0;
    for(const {c,n} of piles){
      if(g.rulers[c]!==cat.id||site&&!routes.has(c)){
        const why=g.rulers[c]!==cat.id?'未統治':site&&!routes.size?'目的地未統治':'領地中斷';
        blocked.push({c,n,why});
      }else if(site){
        available+=n;
        const route=routes.get(c);
        for(let i=1;i<route.length;i++){
          const from=route[i-1],to=route[i];
          if(!edges.has(from))edges.set(from,{from,to});
          if(a?.picked.includes(c))edges.get(from).used=true;
        }
      }else if(!covered.has(c)){
        const region=C.woodRoutes(g,D,c,cat.id);
        const group=piles.filter(p=>region.has(p.c));
        groups.push(group);
        for(const id of region.keys()){
          covered.add(id);
          if(visible)for(const to of D.map[id].adj){
            if(id<to&&region.has(to))edges.set(id+'-'+to,{from:id,to});
          }
        }
      }
    }
    return {site,visible,routes,edges,blocked,groups,available,piles};
  }
  const routeText=route=>route.length===1?'就地使用':route.join(' → ');
  function woodSummary(net){
    const {groups,blocked,site,available,routes,visible,piles}=net;
    const locations=group=>group.map(p=>p.c+' ×'+p.n).join('、');
    const stop=blocked.map(({c,n,why})=>`<span class="wt-cut">× 空地 ${c} 木材 ×${n} · ${why}</span>`).join('');
    if(site){
      const here=routes.size?`空地 ${site} 可用 ${available} 木`:`空地 ${site} 未由貓咪貴族統治，無法運入`;
      const linked=piles.filter(p=>routes.has(p.c)).map(p=>`<span>✓ 空地 ${p.c} ×${p.n}${p.c===site?'（就地使用）':''}</span>`).join('');
      const legend=net.edges.size?'<small>綠線可運送'+([...net.edges.values()].some(edge=>edge.used)?'，金線已選取':'')+'</small>':'';
      return `<div class="wt-links" role="status"><b>${here}</b>${linked}${stop}${legend}</div>`;
    }
    const groupsText=groups.map(group=>`<span class="wt-wood-group">空地 ${locations(group)}${group.length>1?' · 互通':''}</span>`).join('<span class="wt-cut">不連通</span>');
    return `<div class="wt-links"><b>${visible?'木材運送':'木材'}</b>${groupsText}${stop}
      <small>${visible?'綠線表示可運木的道路，點空地查可用量':'點木材看連線'}</small></div>`;
  }
  function woodOverlay(net){
    if(!net?.visible||!net.edges.size)return '';
    // The same projection as the board, with the ends trimmed to the rims.
    const w=L.width*10,h=L.height*10;
    const lines=[...net.edges.values()].map(({from,to,used})=>{
      const [x,z]=L.cells[from],[u,v]=L.cells[to],dx=(u-x)*10,dy=(v-z)*10*L.pitch;
      const length=Math.hypot(dx,dy),angle=Math.atan2(dy,dx)*180/Math.PI;
      const rim=Math.min(length*.32,12*Math.hypot(dx,dy)/Math.hypot(dx,dy/L.pitch));
      const segment=`M${rim} 0 H${length-rim}`;
      return `<g data-route="${from}-${to}" class="${used?'taken':''}" transform="translate(${w/2+x*10} ${h/2+z*10*L.pitch}) rotate(${angle})">
        <path class="rail" d="${segment}"/><path d="${segment}"/>
        ${net.site?`<path class="arrow" transform="translate(${length/2} 0)" d="M-2.3 -2.2 1 0 -2.3 2.2"/>`:''}</g>`;
    }).join('');
    return `<svg class="wt-haul ${net.site?'directed':''}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true">${lines}</svg>`;
  }
  function buildingKey(g) {
    const cells=D.map.slice(1).map(({id})=>({id,counts:inventory(parts(g,id))}));
    const keys=facilities.map(k=>{
      const n=cells.reduce((sum,c)=>sum+(c.counts[k]||0),0);
      return n?`<button data-a="rtUI" data-v="find${k}" aria-pressed="${find===k}">${badge(k,n)}</button>`:'';
    }).join('');
    if(!keys)return '';
    const hits=cells.filter(c=>c.counts[find]).map(c=>c.id+(c.counts[find]>1?' ×'+c.counts[find]:''));
    return `<div class="wt-key" aria-label="點選木材或建築以標示位置">${keys}
      <small>${hits.length&&find!=='wood'?C.piece[find]+'在空地 '+hits.join('、')+'　·　再點取消':find==='wood'?'再點木材取消標示':'點圖示找位置'}</small></div>`;
  }
  const btn=(v,label,cls='')=>`<button class="${cls}" data-a="rtUI" data-v="${v}">${label}</button>`;
  const project=([x,z])=>[50+x*100/L.width,50+z*L.pitch*100/L.height];
  const position=pt=>{const [x,y]=project(pt);return `left:${x}%;top:${y}%`;};
  const cardName=c=>C.suit[c.suit]+' · '+esc(C.label(c.name));
  const dictionary={...C.labels,...C.item,...C.suit,...C.piece};
  const wordPattern=new RegExp('\\b(?:'+Object.keys(dictionary).sort((a,b)=>b.length-a.length).join('|')+')(?![a-zA-Z])','g');
  const message=t=>esc(t.replace(wordPattern,w=>current.game.players.some(p=>p.name.includes(w))?w:dictionary[w]));
  let pinned=null,cardActions=[];
  // Only the Alliance seat receives these two private collections.
  const piles={
    hand:{name:'手牌',icon:'M6 4H3v17h13v-3H6z M9 1h12v15H9z'},
    supporters:{name:'支持者',icon:'M2 21l4-5C1 6 14 6 22 2c0 12-4 19-13 16l-5 5z M7 16l3-1 7-8z'}
  };
  function cardPile(g,id){
    if(!g.supporters||id==null)return '';
    return g.supporters.some(c=>c.id===id)?'supporters':g.hand.some(c=>c.id===id)?'hand':'';
  }
  function pileLabel(k){
    if(!k)return '';
    return `<span class="wt-origin wt-origin-${k}"><svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${piles[k].icon}"/></svg>${piles[k].name}</span>`;
  }
  function supporterLimit(g){
    return Object.values(g.board).some(cell=>cell.buildings.some(b=>b.pid===g.me&&b.type==='base'))?Infinity:D.alliance.stackCap;
  }
  function pileOverview(g){
    const limit=supporterLimit(g);
    return `<div class="wt-piles">${Object.keys(piles).map(k=>{
      const total=g[k].length+(k==='supporters'&&Number.isFinite(limit)?' / '+limit:'');
      const suits=inventory(g[k].map(c=>({type:c.suit})));
      const summary=['fox','bunny','mouse','bird'].filter(t=>suits[t]).map(t=>C.suit[t]+suits[t]).join(' ');
      return btn('pile'+k,`${pileLabel(k)}<strong>${total}</strong><small>${summary||'目前沒有牌'}</small>`,'wt-pile-'+k);
    }).join('')}</div>`;
  }
  const backDesign=`<svg viewBox="0 0 70 100" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
    <path d="M6 17Q16 17 16 6H54Q54 17 64 17V83Q54 83 54 94H16Q16 83 6 83Z"/>
    <path d="M35 13 59 50 35 87 11 50Z M35 27V73 M18 50H52" opacity=".65"/>
    <path fill="currentColor" stroke="none" d="M35 27 24 44 30 43 20 55 27 54 17 65 32 63 32 71H38V63L53 65 43 54 50 55 40 43 46 44Z"/>
    <path d="m35 7 2 4-2 4-2-4zm0 78 2 4-2 4-2-4z"/></svg>`;
  function stack(k,n,top){
    const face=top?RootArt.art(top)+`<b>${C.suit[top.suit]}</b>`:backDesign;
    return `<span aria-hidden="true" class="wt-stack wt-stack-${k} ${n?'':'empty'}">${Array.from({length:Math.min(n,5)},(_,i)=>
      `<i style="--layer:${i}">${i?'':face}</i>`).reverse().join('')}</span>`;
  }
  function cardRail(g){
    const slot=(k,label,n,target,top)=>`<button data-a="rtUI" data-v="${target}" data-stack="${k}">
      ${stack(k,n,top)}<span>${label}<strong>${n}</strong></span></button>`;
    return `<div class="wt-rail" aria-label="牌堆">
      ${slot('deck','抽牌堆',g.deck,'supplyTop')}
      ${slot('discard','棄牌堆',g.discard.length,'discardTop',g.discard.at(-1))}
      ${slot('hand','手牌',g.hand.length,'pilehand')}
      ${g.supporters?slot('supporters','支持者',g.supporters.length,'pilesupporters'):''}</div>`;
  }

  // A transfer between players or a mobilization doesn't draw from the deck.
  // Use only visible count changes for other seats, even during a reshuffle.
  function drawsBetween(prev,g){
    if(!prev||prev.status!=='play'||g.status!=='play')return [];
    // If the deck is exhausted the discard may refill it during this draw.
    if(prev.deck===g.deck){
      const reclaimed=prev.phase==='daylight'&&g.active===prev.active&&prev.players.find(p=>p.id===prev.active)?.character==='tinker';
      if(!prev.discard.length||g.discard.length||reclaimed)return [];
    }
    const draws=[];
    for(const p of g.players){
      const before=prev.players.find(x=>x.id===p.id);
      if(!before)continue;
      for(const [pile,count] of [['hand','handCount'],['supporters','supporterCount']]){
        const n=p[count]-before[count];
        if(!(n>0))continue;
        const faces=p.id===g.me?g[pile].filter(x=>!prev[pile].some(c=>c.id===x.id)).slice(-n):[];
        draws.push({id:p.id,pile,n,faces});
      }
    }
    return draws;
  }
  let pendingDeals=[],openingRoom=null;
  function dealOnStart(code){openingRoom=code;}
  function animateDeals(){
    const deals=pendingDeals;
    pendingDeals=[];
    if(!deals.length||document.hidden||!Element.prototype.animate||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const centre=selector=>{
      const r=document.querySelector(selector)?.getBoundingClientRect();
      if(r&&r.top>=0&&r.bottom<=innerHeight)return [r.left+r.width/2,r.top+r.height/2];
    };
    const source=centre('.wt-stack-deck')||[28,innerHeight*.67];
    const width=Math.min(104,innerWidth*.22),height=width*1.4;
    let delay=0;
    for(const {id,pile,n,faces} of deals){
      const mine=id===current.me,seat=current.game.players.findIndex(p=>p.id===id);
      const target=(mine&&centre('.wt-stack-'+pile))||centre('[data-v="board'+seat+'"]')||[innerWidth*.75,mine?innerHeight-30:36];
      const shown=Math.min(n,5),step=Math.min(width*.93,(innerWidth-width-24)/shown);
      for(let i=0;i<shown;i++){
        const card=faces[i],flip=card?180:0;
        const flying=document.createElement('div');
        flying.className='wt-flying';
        flying.setAttribute('aria-hidden','true');
        flying.style.width=width+'px';flying.style.height=height+'px';
        flying.innerHTML=`<div>${backDesign}</div>${card?`<div>${RootArt.art(card)}<b>${cardName(card)}</b></div>`:''}`;
        document.body.append(flying);
        const at=([x,y],scale,angle,turn)=>`translate(${x-width/2}px,${y-height/2}px) perspective(580px) rotate(${angle}deg) rotateY(${turn}deg) scale(${scale})`;
        const shift=i-(shown-1)/2,mid=[innerWidth/2+shift*step,innerHeight*.45+Math.abs(shift)*7];
        // Animating opacity here would flatten the two faces into one layer.
        const anim=flying.animate([
          {transform:at(source,0,-12,0)},
          {transform:at(source,.55,-8,0),offset:.09},
          {transform:at(mid,1,shift*7,flip),offset:.4},
          {transform:at(mid,1,shift*7,flip),offset:.72},
          {transform:at(target,0,4,flip)}
        ],{duration:mine?1470:950,delay:delay+i*94,easing:'ease-in-out',fill:'both'});
        anim.onfinish=()=>flying.remove();
      }
      const notice=document.createElement('div');
      notice.className='wt-deal-note';notice.setAttribute('role','status');
      notice.textContent=(mine?'你':faction(player(id)))+'抽了 '+n+' 張牌，放入'+piles[pile].name;
      document.body.append(notice);
      notice.animate([{opacity:0},{opacity:1,offset:.14},{opacity:1,offset:.82},{opacity:0}],
        {duration:(mine?1470:950)+94*(shown-1),delay,fill:'both'}).onfinish=()=>notice.remove();
      delay+=(mine?1470:950)+94*(shown-1);
    }
  }
  function pileGuide(g,k){
    const limit=supporterLimit(g);
    const hint=k==='hand'?'可用於製作、訓練軍官，或動員成為支持者。':
      '起義和散播同情只看花色，鳥牌通用。'+(Number.isFinite(limit)?'沒有基地時上限 '+limit+' 張。':'已有基地，張數不限。');
    return `<div class="wt-pile-guide">${pileLabel(k)}<b>${g[k].length} 張</b><span>${hint}</span></div>`;
  }
  function neededPile(g,d){
    if(!g.supporters||!d)return '';
    const mode=g.pending?.kind||d.trail[0]?.value;
    if(['revolt','spread','supporters-trim'].includes(mode))return 'supporters';
    return cardPile(g,d.options.find(o=>o.card)?.cardId??d.trail.find(o=>o.card)?.cardId);
  }
  const categories={item:'物品',persistent:'持續效果',oneshot:'立即效果',ambush:'戰鬥',dominance:'勝利條件',vizier:'命令'};
  function card(c,large=false) {
    const title=esc(C.label(c.name)), suit=C.suit[c.suit];
    const origin=large?'':cardPile(current.game,c.id);
    const support=origin==='supporters';
    const effect=support?'':C.description(c);
    const cost=c.cost?.length?'製作 '+c.cost.map(k=>`<i class="${k}">${C.suit[k]}</i>`).join(''):'免製作';
    const meta=support?`<b>${c.suit==='bird'?'鳥牌 · 任意花色':'可支付'+suit+'空地'}</b>`:
      `<span>${cost}</span><b>${c.item?itemName(c.item)+' +'+c.vp+' 分':categories[c.kind]}</b>`;
    const content=`${RootArt.art(c)}${pileLabel(origin)}
      <span class="wt-title"><i>${suit}</i><b>${title}</b></span>
      <span class="wt-meta">${meta}</span>
      ${effect?`<small>${esc(effect)}</small>`:''}`;
    if(large)return `<article class="${c.suit}">${content}</article>`;
    const i=draft?.options.findIndex(o=>o.cardId===c.id)??-1;
    const previous=draft?.trail.findIndex(o=>o.cardId===c.id)??-1;
    const firstChoice=draft?.options.find(o=>o.cardId!=null);
    const selecting=!!firstChoice;
    const targetPile=origin&&selecting?cardPile(current.game,firstChoice.cardId):'';
    const unavailable=targetPile&&origin!==targetPile?'這一步請選'+piles[targetPile].name:'此步驟無法選用';
    const active=previous>=0||pinned===c.id;
    const action=previous>=0?'undoCard'+previous:i>=0?'pick'+i:'pin'+c.id;
    const hint=previous>=0?'已選取 · 點擊取消':i>=0?'選用這張牌':selecting?unavailable:active?'已選取 · 點擊收起':'';
    return `<article${origin?' data-pile="'+origin+'"':''} class="${c.suit} ${newCards.includes(c.id)?'wt-draw':''} ${active?'picked':i>=0?'pickable':''}">
      <button class="wt-card-body" data-a="rtUI" data-v="${action}" aria-pressed="${active}" ${busy||selecting&&previous<0&&i<0?'disabled':''}>
        ${content}${hint?`<span class="wt-pick-hint">${hint}</span>`:''}</button></article>`;
  }
  // Replay only public choices available to this seat. A shortcut stays a
  // draft, even if the selected card completes the entire action.
  function cardMenu(g) {
    cardActions=[];
    const c=[...g.hand,...(g.supporters||[]),...g.discard].find(x=>x.id===pinned);
    if(!c)return '';
    function collect(prefix,label){
      const d=C.draft(g,D,prefix);
      d.options.forEach((o,i)=>{
        if(o.cardId===c.id)cardActions.push({label,path:[...prefix,i]});
      });
      return d;
    }
    if(draft&&!path.length&&!g.pending){
      draft.options.forEach((mode,i)=>{
        const d=collect([i],mode.label);
        if(['overwork','aid','spread','revolt','take-dominance'].includes(mode.value)){
          d.options.forEach((o,j)=>collect([i,j],mode.label+' · '+o.label));
        }
      });
    }
    const hint=!draft?'等輪到你時再選用。':path.length||g.pending?'請先完成或取消目前的行動。':'目前沒有可直接使用這張牌的行動。';
    return `<div class="wt-card-menu">${pileLabel(cardPile(g,c.id))}<b>${cardName(c)}</b>${cardActions.length?cardActions.map((o,i)=>btn('useCard'+i,esc(o.label),'primary')).join(''):`<small>${hint}</small>`}${btn('unpin','收起','subtle')}</div>`;
  }
  const hand=list=>`<div class="wt-cards">${list.map(c=>card(c)).join('')||'目前沒有牌'}</div>`;

  // The public catalogue never inspects a player's hand or enables game actions.
  function album(id) {
    const cards=D.cards;
    if(!cards?.length)return;
    let at=Math.max(0,cards.findIndex(c=>c.id===id));
    const viewer=document.createElement('dialog');
    viewer.className='wt wt-album';
    viewer.setAttribute('aria-label','卡牌圖鑑');
    viewer.innerHTML=`<nav><button value="all">總覽</button><button value="-1">上一張</button><b aria-live="polite"></b><button value="1">下一張</button><button value="close">關閉</button></nav>
      <div class="wt-cards"></div><div class="wt-strip">${cards.map((c,i)=>`<button class="${c.suit}" data-index="${i}">${RootArt.art(c)}${cardName(c)}</button>`).join('')}</div>`;
    const strip=viewer.querySelector('.wt-strip');
    function show(index,overview=false){
      viewer.classList.toggle('overview',overview);
      viewer.querySelector('[value=all]').textContent=overview?'單張':'總覽';
      at=(index+cards.length)%cards.length;
      viewer.querySelector('nav b').textContent=overview?`共 ${cards.length} 張`:`${at+1} / ${cards.length}`;
      viewer.querySelector('.wt-cards').innerHTML=card(cards[at],true);
      strip.querySelector('[aria-current]')?.removeAttribute('aria-current');
      const chosen=strip.children[at];
      chosen.setAttribute('aria-current','true');
      viewer.scrollTop=0;
      if(!overview)strip.scrollLeft=chosen.offsetLeft-(strip.clientWidth-chosen.clientWidth)/2;
    }
    viewer.onclick=e=>{
      const b=e.target.closest('button');
      if(!b)return;
      if(b.value==='close')viewer.close();
      else if(b.value==='all')show(at,!viewer.classList.contains('overview'));
      else show(b.dataset.index==null?at+Number(b.value):Number(b.dataset.index));
    };
    viewer.onkeydown=e=>{
      if(['ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault();show(at+(e.key==='ArrowRight'?1:-1));
      }
    };
    viewer.onclose=()=>viewer.remove();
    document.body.append(viewer);
    viewer.showModal();show(at,id==null);
  }
  const chip=(q,t)=>`<span class="wt-chip" style="--fc:${colors[q.faction]}">${t}</span>`;
  const itemHelp={
    boot:'移動時消耗，進入敵對戰士所在的空地要多一雙。',
    sword:'用於戰鬥。未損壞的劍決定擲骰命中上限。',
    crossbow:'射擊同一空地的敵方棋子。',
    hammer:'用來製作卡牌或修理一件道具。',
    torch:'探索廢墟或發動角色的特殊行動。',
    tea:'鳥鳴時，每杯正面朝上的茶可多整備兩件道具。',
    coins:'放在軌道上，傍晚多抽一張牌。',
    bag:'放在軌道上，背包容量增加兩格。'
  };
  const itemName=k=>`<span class="wt-item-name">${RootArt.item(k)}${C.item[k]}</span>`;
  const optionLabel=o=>(o.icons||[]).map(RootArt.item).join('')+esc(o.label);
  function kit(list){
    return `<div class="wt-kit">${list.map(i=>{
      const broken=i.zone==='damaged',state=broken?(i.up?'損壞':'損壞、耗盡'):i.up?'可用':'已耗盡';
      return `<div class="wt-tool ${broken?'broken':i.up?'ready':'spent'}" title="${C.gear(i)} · ${itemHelp[i.kind]}">
        ${RootArt.item(i.kind)}<b>${C.item[i.kind]} #${i.id}</b><small>${state}</small></div>`;
    }).join('')||'<small>空</small>'}</div>`;
  }
  function itemGallery(supply){
    return `<h3>道具圖鑑 · 神秘遊俠</h3><div class="wt-gallery">${Object.keys(itemHelp).map(k=>
      `<div>${RootArt.item(k)}<b>${C.item[k]}</b><em>${supply[k]==null?'起始道具':'供應區 ×'+supply[k]}</em><small>${itemHelp[k]}</small></div>`
    ).join('')}</div>`;
  }
  let key='',path=[],draft=null,focus=null,busy=false,tab='hand',flat=false,failed=false;
  let scene=null,loading=false,current=null;
  const me=()=>current.game.players.find(p=>p.id===current.me);
  const faction=p=>current.factions.find(f=>f.key===p.faction).name;
  const player=id=>current.game.players.find(p=>p.id===id);
  const name=id=>esc(player(id)?.name||'—');
  const parts=(g,c)=>[...g.board[c].buildings,...g.board[c].tokens];
  const levels={easy:'輕鬆',normal:'標準',hard:'進階'};
  let level='normal',guide=false,quick=[],newCards=[],roundFlash='',lastRollId=0;
  function saves(){
    try{return JSON.parse(localStorage.getItem('woodland.saves')||'[]');}catch{return [];}
  }
  function remember(s){
    const slot=s.checkpoint;
    const old=saves();
    if(old.some(x=>x.id===slot.id&&x.at===slot.at&&x.key===slot.key))return;
    const mine=s.game.players.find(p=>p.id===s.me);
    const info={...slot,mode:s.settings.practice?'練習':'連線',faction:mine.faction};
    try{
      localStorage.setItem('woodland.saves',JSON.stringify([info,...old.filter(x=>x.id!==slot.id)]));
      toast('已儲存對局，可從此瀏覽器的大廳繼續');
    }catch{toast('瀏覽器無法保存讀檔憑證');}
  }
  function saved(){
    const list=saves();
    if(!list.length)return '';
    return `<details class="wt-resume" open><summary>繼續對局 · ${list.length}</summary>${list.map(s=>
      `<button data-a="rtLoad" data-v="${esc(s.id)}">讀檔 · ${esc(s.mode)} · ${esc(D.factions.find(f=>f.key===s.faction)?.name)} · ${new Date(s.at).toLocaleString('zh-TW')}</button>`).join('')}</details>`;
  }
  const tip={
    marquise:['經營領地','先放要塞，再安排鋸木廠、工坊與招募所。','用工坊製作，再以木材建造得分。每次行軍可分兩步移動。','木材只能沿你統治的空地運送。留兵把鋸木廠和前線連起來。'],
    eyrie:['維持命令','選領袖，確認起始兩張顧問的位置。','先加入一至兩張命令，接著依序招募、移動、戰鬥、建造。','無法執行時會發生動亂。先確認出發地花色，再加入移動命令。'],
    alliance:['散播同情','選少有敵軍的空地，支付同花色支持者來散播同情。','在同情空地花兩張支持者起義。建立基地後就能訓練軍官。','白天動員手牌，傍晚每位軍官可提供一次軍事行動。'],
    vagabond:['探索林地','選身分和森林，接著免費潛行到有灰色 × 標記的空地。','火把可探索，靴子可移動。完成任務可選得分或抽牌。','在森林過夜可修理道具。留意背包容量和敵對角色的位置。']
  };
  function lesson(g,p){
    const [title,...steps]=tip[p.faction];
    const index=g.phase==='setup'||g.phase==='birdsong'?0:g.phase==='evening'?2:1;
    const mode=g.pending?.kind || draft?.trail[0]?.value || g.ts?.step;
    const tips={
      'setup-keep':'從四個亮框選一處角落，飛鷹王朝會從對角展開。',
      'setup-buildings':'要塞與相鄰空地都能放建築。先放鋸木廠，再放工坊與招募所。',
      'setup-leader':'建築師能讓你先招募再移動，適合第一局。',
      'vb-character':'工匠起始就有錘子。想要帶劍可選盜賊或巡林客。',
      'vb-forest':'括號內是這片森林連通的空地。灰色 × 代表有廢墟可探索。',
      'decree-add':'選一張牌再選欄位。鳥牌能對應所有花色，每回合最多加一張鳥牌。',
      'decree-craft':'先製作再執行命令。一旦執行第一張命令，就不能再製作。',
      decree:'從最左邊尚未完成的欄位執行。移動檢查出發地的花色。',
      march:'先選出發地，再選相鄰空地與人數。第二步可以改從別處出發。',
      build:'選工地後，可點亮框取木材，或按自動配足。來源須沿你統治的空地連通。',
      recruit:'每間招募所放一名戰士。兵力不足時可決定優先補給哪裡。',
      overwork:'在有鋸木廠的空地花一張相符的牌，額外生產一個木材。',
      revolt:'花兩張花色相符的支持者可在同情空地起義。也能先散播同情。',
      spread:'選相鄰空地，再支付支持者。任一對手有三名以上戰士時多付一張。',
      ops:'選招募、移動、戰鬥或組織。組織會將一名戰士換成同情標記。',
      slip:'潛行不耗靴子，能進相鄰空地或森林。',
      quest:'任務會耗盡兩件道具。缺手牌時可以選擇抽兩張。',
      'field-hospital':'花相符手牌將剛損失的戰士送回要塞。',
      ambush:'可在擲骰前造成兩次命中，攻擊方有機會反制。',
      outrage:'交出一張相符的牌。沒有相符的牌就向森林聯盟展示手牌。',
      craft:'每個製作點一回合只能用一次。先比較卡牌費用與得分。',
      actions:'點己方戰士會列出可執行的行動。結束白天會放棄剩餘行動。'
    };
    const hint=!draft?'等候時可以查看派系、手牌與戰報。':draft.action?'先核對選擇，確認送出後便會結算。':
      (tips[mode]||steps[index]);
    return `<section class="wt-lesson"><div>${RootArt.face(p.faction)}<b>${faction(p)} · ${title}</b></div>
      <p>${hint}</p><details><summary>派系訣竅</summary><ol>${steps.map((t,i)=>`<li class="${i===index?'here':''}">${t}</li>`).join('')}</ol></details>
      <small>點亮框選地點。拖曳己方角色可指定目的地，送出前都能重選。雙指可縮放、旋轉地圖。</small>
      ${btn('guide','收起教學','subtle')}</section>`;
  }
  // A shortcut is a prefix in the same decision tree as the side panel.
  // Never guess a card, quantity or an ally, and never submit from a gesture.
  function quickAt(loc){
    if(!loc||!draft||busy||path.length)return [];
    const g=current.game,p=me(), list=[];
    draft.options.forEach((opt,i)=>{
      if(!['march','battle','recruit','organize','move','slip','spread','revolt','overwork','tax-collector','explore','aid','strike','special','quest'].includes(opt.value))return;
      const next=C.draft(g,D,[i]),pos=next.options.findIndex(o=>o.loc===loc);
      if(p.loc){
        const src=p.loc.clearing?'c'+p.loc.clearing:'f'+p.loc.forest;
        if(src===loc)list.push({label:opt.label,icons:opt.icons,path:[i]});
      }else if(pos>=0)list.push({label:opt.label,icons:opt.icons,path:[i,pos]});
    });
    return list;
  }
  function routes(loc){
    const dest=new Map();
    if(!loc||!draft||busy)return dest;
    const g=current.game,p=me();
    const nextOptions=prefix=>{
      const d=C.draft(g,D,prefix);
      d.options.forEach((o,i)=>{if(o.loc)dest.set(o.loc,[...prefix,i]);});
    };
    if(!path.length){
      for(const o of quickAt(loc))if(['march','move','slip'].includes(draft.options[o.path[0]].value))nextOptions(o.path);
    }else{
      const mode=draft.trail[0].value;
      if(!['march','move','slip','decree','cobbler'].includes(mode))return dest;
      if(p.loc){
        if((p.loc.clearing?'c'+p.loc.clearing:'f'+p.loc.forest)===loc)nextOptions(path);
      }else if(draft.trail.at(-1).loc===loc)nextOptions(path);
      else {
        const idx=draft.options.findIndex(o=>o.loc===loc);
        if(idx>=0)nextOptions([...path,idx]);
      }
    }
    return dest;
  }
  function choosePath(next){
    path=next;
    const loc=C.draft(current.game,D,next).trail.at(-1)?.loc;
    if(loc)focus=(loc[0]==='f'?-1:1)*Number(loc.slice(1));
    RootSound.play('step');render();
  }
  function tools(){
    return `<div class="wt-tools" aria-label="地圖視角">${[['left','↶','向左旋轉'],['out','−','縮小'],['reset','全圖','回到全圖'],['in','＋','放大'],['right','↷','向右旋轉']].map(([k,t,l])=>
      `<button data-a="rtUI" data-v="cam${k}" title="${l}" aria-label="${l}">${t}</button>`).join('')}</div>`;
  }
  // Use only the public log. Its serial survives the rolling thirty-line
  // window, including consecutive actions that produce identical messages.
  let recent=[],expanded=false,changed=[],review=false,announced=false;
  // Keep alerts separate from the draft and turn timer. Repainting the table
  // must not replay an action, reset its lifetime or interrupt a selection.
  const noticeLife=4800;
  let notices=[],noticeTimer=null;
  const spot=loc=>loc?.clearing?'c'+loc.clearing:loc?.forest?'f'+loc.forest:null;
  const spotName=k=>(k[0]==='c'?'空地 ':'森林 ')+k.slice(1);
  function speaker(g,line){
    // A player name can contain spaces, including another player's name.
    return g.players.filter(p=>line.startsWith(p.name+' ')).sort((a,b)=>b.name.length-a.name.length)[0];
  }
  const actionNames=[
    [/發動戰鬥/,'發動戰鬥'],[/反制了伏擊/,'反制伏擊'],[/伏擊/,'伏擊'],[/射擊/,'射擊'],
    [/翻回/,'整備道具'],[/起義/,'起義'],[/組織/,'組織同情'],[/放下同情/,'散播同情'],
    [/加到命令表/,'新增命令'],[/陷入動亂/,'動亂'],[/領袖/,'選擇領袖'],[/製作了/,'製作'],
    [/增加 .*次行動/,'增加行動'],[/動員/,'動員支持者'],[/訓練/,'訓練軍官'],[/憤怒/,'眾怒'],
    [/完成任務/,'完成任務'],[/探索/,'探索廢墟'],[/修好/,'修理道具'],[/協助/,'協助'],
    [/偷了/,'偷取手牌'],[/支配卡/,'支配卡'],[/回到要塞/,'野戰醫院'],[/棄了/,'棄牌'],
    [/^使用 /,'使用卡牌'],[/抽 .*張/,'抽牌'],[/加班/,'加班'],[/生產木材/,'生產木材'],
    [/建造/,'建造'],[/招募/,'招募'],[/裝備|道具/,'道具變動'],[/^[+-]\d+ 分/,'分數變動']
  ];
  function opponentNotice(prev,g,lines){
    if(!prev||prev.status!=='play'||g.status!=='play')return null;
    const roll=g.lastRoll?.id!==prev.lastRoll?.id?g.lastRoll:null;
    const battle=g.battle||prev.battle;
    const entries=lines.map(line=>{
      const p=speaker(g,line);
      return {p,body:p?line.slice(p.name.length+1):line};
    });
    // Points, casualties and automatic production can share an update with
    // the action. Prefer the action over its consequences.
    const main=entries.find(e=>e.p&&!/^(?:[+-]\d+ 分|失去 |生產木材|的.*基地被移除)/.test(e.body))||entries[0];
    const actor=roll?.attacker||main?.p?.id||prev.turn;
    const p=player(actor),old=prev.players.find(x=>x.id===actor);
    if(!p||!old||actor===g.me)return null;
    const body=main?.body||'';
    const marks=[],route=[];
    let title='',detail=body;
    const diff=changed.map(c=>{
      const delta=(g.board[c].warriors[actor]||0)-(prev.board[c].warriors[actor]||0);
      const before=inventory(parts(prev,c).filter(x=>x.pid===actor));
      const after=inventory(parts(g,c).filter(x=>x.pid===actor));
      const added=Object.keys(after).filter(k=>after[k]>(before[k]||0));
      return {c,delta,added,before,after};
    });
    const from=diff.find(d=>d.delta<0),to=diff.find(d=>d.delta>0);
    const march=(a,b,n)=>{
      route.push(a,b);
      title=n?'移動 '+n+' 名戰士':body.includes('溜進')?'潛行':'移動';
      detail=spotName(a)+' → '+spotName(b);
      marks.push([a,'出發'],[b,n?'+'+n+' 兵':'抵達']);
    };
    if(roll){
      title='戰鬥擲骰　'+roll.dice.join('、');
      detail='空地 '+roll.clearing+' · '+(roll.hits?'攻方承受 '+roll.hits[actor]+' 擊，守方承受 '+roll.hits[roll.defender]+' 擊':'等待戰鬥效果');
      marks.push(['c'+roll.clearing,'交戰']);
    }else if(spot(old.loc)&&spot(p.loc)&&spot(old.loc)!==spot(p.loc)){
      march(spot(old.loc),spot(p.loc));
    }else if(from&&to&&from.delta===-to.delta&&body.includes('移到')){
      march('c'+from.c,'c'+to.c,to.delta);
    }else if(/招募/.test(body)&&to){
      const gains=diff.filter(d=>d.delta>0);
      title='招募 '+gains.reduce((n,d)=>n+d.delta,0)+' 名戰士';
      detail=gains.map(({c,delta})=>'空地 '+c+' +'+delta+' 兵').join('、');
      for(const {c,delta} of gains)marks.push(['c'+c,'+'+delta+' 兵']);
    }else if(prev.phase==='setup'&&body){
      title='開局部署';
      for(const {c,added} of diff)if(added.length)marks.push(['c'+c,added.map(k=>C.piece[k]).join('、')]);
    }else if(body){
      title=actionNames.find(([re])=>re.test(body))?.[1]||'行動';
      for(const {c,added,before,after} of diff){
        const labels=added.map(k=>k==='wood'?'木材 +'+(after[k]-(before[k]||0)):'+'+C.piece[k]);
        if(labels.length)marks.push(['c'+c,labels.join(' ')]);
        if(before.wood>(after.wood||0))marks.push(['c'+c,'木材 −'+(before.wood-(after.wood||0))]);
      }
      if(title==='建造'){
        const built=diff.flatMap(d=>d.added).find(k=>['sawmill','recruiter','workshop','roost'].includes(k));
        if(built){
          title+=C.piece[built];
          const site=diff.find(d=>d.added.includes(built)).c;
          const paid=diff.filter(d=>d.before.wood>(d.after.wood||0))
            .map(d=>'空地 '+d.c+' ×'+(d.before.wood-(d.after.wood||0)));
          detail='空地 '+site+(paid.length?' · 木材來自'+paid.join('、'):'');
        }
      }
      if(battle&&/戰鬥|伏擊/.test(title))marks.push(['c'+battle.clearing,title]);
      if(!marks.length&&/射擊|探索廢墟|協助|偷取手牌|完成任務/.test(title)&&spot(p.loc))marks.push([spot(p.loc),title]);
      if(title==='新增命令')detail=entries.filter(e=>e.p===p&&e.body.includes('加到命令表')).map(e=>e.body).join('、');
    }else if(p.inv){
      const moved=p.inv.find(i=>old.inv.some(j=>j.id===i.id&&j.zone!==i.zone));
      if(moved){title='整理道具';detail=C.gear(moved);}
    }
    if(!title)return null;
    // Timber can be paid at the building site. Keep both labels readable.
    const grouped=new Map();
    for(const [key,label] of marks){
      if(!grouped.has(key))grouped.set(key,[]);
      grouped.get(key).push(label);
    }
    return {actor,title,detail,marks:[...grouped],route,points:p.vp-old.vp};
  }
  function showNotice(note){
    const now=Date.now();
    notices=[{...note,at:now},...notices.filter(n=>n.at+noticeLife>now)].slice(0,2);
  }
  function noticeHTML(){
    notices=notices.filter(n=>n.at+noticeLife>Date.now());
    if(!notices.length)return '';
    const cards=notices.map(({actor,title,detail,points,at,replay},i)=>{
      const p=player(actor);
      const score=points?`<em>${points>0?'+':''}${points} 分</em>`:'';
      return `<div class="wt-notice ${i?'prior':''}" style="--fc:${colors[p.faction]};--age:${at-Date.now()}ms">
        ${RootArt.face(p.faction)}<div><small>${replay?'重看 · ':i?'上一步 · ':''}${faction(p)}${p.name===faction(p)?'':' · '+name(actor)}</small>
        <strong>${esc(title)}${score}</strong><span>${message(detail)}</span></div>
        ${i?'':'<button data-a="rtUI" data-v="dismissNotice" aria-label="收起行動提示">×</button>'}</div>`;
    });
    return `<div class="wt-notices" role="status" aria-live="polite">${cards.join('')}</div>`;
  }
  function noticeMap(){
    const n=notices[0];
    if(!n?.marks.length)return '';
    const pt=k=>k[0]==='c'?L.cells[+k.slice(1)]:L.forests[+k.slice(1)];
    let arrow='';
    if(n.route.length){
      const [[a,b],[x,y]]=n.route.map(pt);
      const w=L.width*10,h=L.height*10,dx=(x-a)*10,dy=(y-b)*10*L.pitch;
      const length=Math.hypot(dx,dy),angle=Math.atan2(dy,dx)*180/Math.PI;
      arrow=`<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
        <g transform="translate(${w/2+a*10} ${h/2+b*10*L.pitch}) rotate(${angle})">
          <path d="M${length*.16} 0H${length*.79}m-5-4 5 4-5 4" stroke="#302415" stroke-width="5"/>
          <path d="M${length*.16} 0H${length*.79}m-5-4 5 4-5 4" stroke="var(--fc)" stroke-width="2.8"/></g></svg>`;
    }
    return `<div class="wt-impact" style="--fc:${colors[player(n.actor).faction]};--age:${n.at-Date.now()}ms" aria-hidden="true">${arrow}
      ${n.marks.map(([k,labels])=>`<div data-spot="${k}" style="${position(pt(k))}"><b>${labels.map(esc).join('<br>')}</b></div>`).join('')}</div>`;
  }
  function dismissNotices(){
    clearTimeout(noticeTimer);
    notices=[];
    document.querySelector('.wt-notices')?.remove();
    document.querySelector('.wt-impact')?.remove();
  }
  function timeNotices(){
    clearTimeout(noticeTimer);
    if(!notices.length)return;
    noticeTimer=setTimeout(()=>{
      if(notices.length===1)return dismissNotices();
      notices.pop();document.querySelector('.wt-notice.prior')?.remove();
      timeNotices();
    },Math.max(0,notices.at(-1).at+noticeLife-Date.now()));
  }
  function record(previous,g){
    if(!previous||previous.status==='over'){
      notices=[];boardSeat=null;recent=[];expanded=false;review=false;tab='hand';find='';
    }
    const log=g.log;
    let n=0;
    if(previous&&previous.status!=='over'){
      if(g.logNo!=null&&previous.logNo!=null)n=Math.max(0,g.logNo-previous.logNo);
      else{
        // A game open on a server predating the public log counter.
        let overlap=Math.min(previous.log.length,log.length);
        while(overlap&&!previous.log.slice(-overlap).every((t,i)=>t===log[i]))overlap--;
        n=log.length-overlap;
      }
      changed=D.map.slice(1).filter(({id})=>JSON.stringify(previous.board[id])!==JSON.stringify(g.board[id])||
        previous.ruins.includes(id)!==g.ruins.includes(id)||
        g.players.some((p,i)=>(p.loc?.clearing===id)!==(previous.players[i]?.loc?.clearing===id))).map(c=>c.id);
    }
    const lines=n?log.slice(-n):[];
    // Automatic birdsong production has no action log. Show the change from
    // the public board, without adding a new line to the setup transcript.
    if(previous&&changed.length&&!lines.some(t=>t.includes('生產'))){
      const count=(state,c)=>state.board[c].tokens.filter(t=>t.type==='wood').length;
      const added=changed.map(c=>[c,count(g,c)-count(previous,c)]).filter(([,n])=>n>0);
      const cat=g.players.find(p=>p.faction==='marquise');
      if(cat&&added.length)lines.push(cat.name+' 生產木材，'+added.map(([c,n])=>'空地 '+c+' ×'+n).join('、'));
    }
    if(g.status==='over')notices=[];
    const note=opponentNotice(previous,g,lines);
    if(note){
      showNotice(note);
      if(!lines.length)lines.push(player(note.actor).name+' '+note.title+' · '+note.detail);
    }
    if(!lines.length&&!recent.length&&log.length)lines.push(log.at(-1));
    if(!lines.length)return;
    recent.unshift({lines,actor:note?.actor||speaker(g,lines[0])?.id,note});
    recent.length=Math.min(recent.length,8);
    announced=!!previous;
  }
  function activity(g){
    const last=recent[0];
    if(!last||g.status==='over')return '';
    const who=player(last.actor);
    const blocks=expanded?recent:[last];
    return `<section class="wt-activity ${expanded?'open':''} ${announced?'fresh':''}" style="--accent:${colors[who?.faction]||'#ffcf70'}">
      <div class="wt-feed" role="status" aria-live="polite">${blocks.map(({lines,actor,note},i)=>{
        const p=player(actor);
        return `<div class="wt-event">${p?RootArt.face(p.faction):'<b>✦</b>'}
          <div><b style="color:${colors[p?.faction]||'#ffcf70'}">${p?faction(p):'戰況'}${p?.id===g.me?' · 你':''}</b>
          <span>${lines.map(message).join('　·　')}</span></div>${expanded&&note?btn('replay'+i,'重看'):''}</div>`;
      }).join('')}</div>${btn('recent',expanded?'收起':'近期行動')}</section>`;
  }
  function result(s,g,dice){
    const ids=g.winners||[],won=ids.includes(g.me),leader=player(ids[0]);
    const winners=ids.map(player).filter(Boolean);
    const others=g.players.filter(p=>!ids.includes(p.id)).sort((a,b)=>b.vp-a.vp);
    const reason=leader?.dominance?'支配勝利 · '+(leader.dominance.suit==='bird'?'統治兩處相對的角落':'統治三處'+C.suit[leader.dominance.suit]+'空地'):
      leader?`積分勝利 · ${leader.vp} 分`:'對局已結束';
    const row=p=>`<div style="--fc:${colors[p.faction]}" class="wt-rank ${ids.includes(p.id)?'winner':''}">${RootArt.face(p.faction)}
      <div><b>${faction(p)}${p.id===g.me?' · 你':''}</b><small>${name(p.id)}</small></div>
      <strong>${p.coalition?'結盟':p.dominance?C.suit[p.dominance.suit]+'支配':p.vp+' 分'}</strong></div>`;
    return `<main class="wt">${dice}<section class="wt-won" aria-label="戰局結算">
      <div class="wt-crown" aria-hidden="true"><svg viewBox="0 0 90 50"><path fill="#ffd176" d="M12 47 4 9 27 25 45 1 63 25 86 9 78 47Z"/><path fill="#875431" d="M44 16 52 27 44 38 36 27ZM15 41H75V44H15Z"/></svg></div>
      <b>戰局結算</b><h1>${won?(ids.length>1?'你與盟友共同獲勝！':'你獲勝了！'):ids.length>1?'結盟雙方獲勝':leader?faction(leader)+'獲勝！':'對局結束'}</h1>
      <p>${reason}${ids.length>1?'，神秘遊俠與盟友共享勝利':''}</p>
      <div class="wt-podium">${winners.map(p=>`<div style="--fc:${colors[p.faction]}">${RootArt.face(p.faction)}<b>${faction(p)}</b><span>${name(p.id)}</span></div>`).join('')}</div>
      <div class="wt-standings">${[...winners,...others].map(row).join('')}</div>
      <div class="wt-options">${s.host===s.me?`<button data-a="back" class="primary">${s.settings.practice?'再來一局':'回到房間再來一局'}</button>`:'<small>等待房主開新局</small>'}
      ${btn('review','回顧地圖與戰報')}<button data-a="leave" class="subtle">離開</button></div>
    </section></main>`;
  }
  function events(previous,g){
    newCards=[];roundFlash='';
    if(!previous||previous.status==='over'&&g.status==='play'){
      if((openingRoom===current.code||previous?.status==='over')&&g.hand.length){
        pendingDeals=[{id:g.me,pile:'hand',n:g.hand.length,faces:g.hand}];
        RootSound.play('deal');
      }
      openingRoom=null;
      lastRollId=g.lastRoll?.id||0;return;
    }
    pendingDeals=drawsBetween(previous,g);
    newCards=Object.keys(piles).flatMap(k=>(g[k]||[]).filter(x=>!previous[k]?.some(c=>c.id===x.id)).map(x=>x.id));
    if(previous.status!=='over' && g.status==='over'){RootSound.play('win');roundFlash='對局結束';}
    else if(g.lastRoll&&g.lastRoll.id!==lastRollId){
      lastRollId=g.lastRoll.id;RootSound.play('battle');
      const {clearing,dice}=g.lastRoll;
      roundFlash='空地 '+clearing+'　擲骰 '+dice.join('、');
      requestAnimationFrame(()=>RootControls.spotlight(clearing));
    }else if(previous.phase!==g.phase||previous.active!==g.active){
      roundFlash=(g.turn===g.me?'輪到你':'')+'　'+phase[g.phase];RootSound.play('turn');
    }else if(newCards.length||pendingDeals.length)RootSound.play('deal');
    else if(g.log.at(-1)?.includes('建造'))RootSound.play('build');
  }

  // Read the live ruins list: exploration releases the slot. Tokens never use one.
  function clearing(g,c) {
    const {buildings,tokens,warriors}=g.board[c], slots=D.map[c].slots;
    const ruin=g.ruins.includes(c), free=slots-buildings.length-Number(ruin);
    const troops=g.players.filter(p=>warriors[p.id]>0).map(p=>({p,n:warriors[p.id]}));
    const total=troops.reduce((sum,t)=>sum+t.n,0);
    const pawn=g.players.some(p=>p.loc?.clearing===c);
    const capacity=`建築 ${slots} 格，已蓋 ${buildings.length} 格${ruin?'，廢墟 1 格':''}，空位 ${free} 格`;
    const force=[`共 ${total} 名士兵`,...troops.map(({p,n})=>faction(p)+' '+n+' 名')];
    if(pawn)force.push('神秘遊俠');
    return {slots,buildings,tokens,ruin,free,troops,pawn,capacity,force};
  }
  function slotRow(info) {
    const filled=info.buildings.map(b=>badge(b.type,1)).join('');
    const ruin=info.ruin?'<span class="wt-ruin" title="廢墟占用一格">×<span>廢墟</span></span>':'';
    const open='<span class="wt-open" title="空建築格">+</span>'.repeat(info.free);
    return `<span class="wt-sites" title="${info.capacity}"><b>${info.slots}格</b>${filled}${ruin}${open}</span>`;
  }
  function army(info) {
    const troops=info.troops.map(({p,n})=>
      `<span class="wt-unit" style="--fc:${colors[p.faction]}">${short[p.faction]}<b>${n}</b><span>兵</span></span>`
    ).join('');
    const pawn=info.pawn?`<span class="wt-pawn" style="--fc:${colors.vagabond}">俠</span>`:'';
    return `<span class="wt-army" title="${info.force.join('，')}">${troops||'<span class="wt-zero">0 兵</span>'}${pawn}</span>`;
  }
  function allocationPanel(a,net) {
    const {kind,count,sources,picked,site}=a, left=count-picked.length;
    const unit=kind==='分配新兵'?'兵':'木';
    const title=site?`空地 ${site.clearing} · 建造${C.piece[site.building]}`:kind;
    const rows=sources.map(({c,limit})=>{
      const n=picked.filter(x=>x===c).length;
      const step=(delta,disabled)=>`<button data-a="rtUI" data-v="qty${delta*c}" aria-label="空地 ${c} ${delta>0?'增加':'減少'} 1 ${unit}" ${disabled?'disabled':''}>${delta>0?'＋':'−'}</button>`;
      const route=site?net.routes.get(c):null;
      const via=route?`<small class="wt-via">✓ ${routeText(route)}</small>`:'';
      return `<div class="wt-source ${n?'used':''}"><span>空地 ${c} · ${C.suit[D.map[c].suit]}<small>${site?'存有 '+limit+' 木':(unit==='兵'?'招募所':'鋸木廠')+' ×'+limit}</small>${via}</span>
        ${step(-1,!n)}<b>${n}</b>${step(1,!left||n===limit)}</div>`;
    }).join('');
    const payment=site?`支付木材`:kind;
    const confirm=site?`支付 ${count} 木，確認建造`:'確認'+kind;
    return `<section class="wt-allocation"><h2>${title}</h2>
      <div class="wt-meter"><b>${payment}　${picked.length} / ${count}</b><span>${left?'還差 '+left+' '+unit:'已配足'}</span></div>
      <progress value="${picked.length}" max="${count}"></progress>
      <small>${site?'只有經己方領地連通的木材可用。':'每棟建築可分配一次。'}點地圖亮框或用 ＋／− 調整。</small>
      ${rows}
      ${site&&net.blocked.length?`<div class="wt-cut">未連通 · ${net.blocked.map(p=>'空地 '+p.c+' ×'+p.n+'（'+p.why+'）').join('、')}</div>`:''}
      <div class="wt-options">${left?btn('qtyfill','自動配足','primary'):btn('send',confirm,'primary')}
      ${picked.length?btn('qtyclear','清空'):''}</div>
      <div class="wt-options">${site?btn('resite','換工地','subtle'):''}${path.length?btn('reset','重選','subtle'):''}</div></section>`;
  }
  function mapReadout(g){
    const a=draft?.allocation;
    if(a){
      const {kind,count,picked,site}=a;
      const sources=a.sources.filter(({c})=>picked.includes(c)).map(({c})=>'空地 '+c+' ×'+picked.filter(x=>x===c).length);
      const shortcut=picked.length<count?btn('mapFill','自動配足','primary'):btn('mapSend',site?'確認建造':'確認送出','primary');
      return `<div class="wt-readout wt-payline"><b>${site?'工地 '+site.clearing+' · ':''}${kind} ${picked.length} / ${count}</b>
        <span>${sources.join('、')||'點亮框分配'}</span>${busy?'':shortcut}</div>`;
    }
    if(!(focus>0))return `<div class="wt-readout"><span class="wt-open">+</span>空建築格
      <span class="wt-ruin">×</span>廢墟占格　派系旁的數字是士兵數</div>`;
    const {capacity,troops,pawn,force}=clearing(g,focus);
    const breakdown=troops.map(({p,n})=>short[p.faction]+' '+n);
    if(pawn)breakdown.push('遊俠');
    return `<div class="wt-readout" aria-live="polite"><b>空地 ${focus}</b><span>${capacity}</span><span>${[force[0],...breakdown].join(' · ')}</span></div>`;
  }
  function detail(g,c) {
    const cell=g.board[c], map=D.map[c], {capacity}=clearing(g,c);
    const units=g.players.map(p=>{
      const w=cell.warriors[p.id], pawn=p.loc?.clearing===c;
      const pieces=badges(parts(g,c).filter(x=>x.pid===p.id));
      return w||pawn||pieces?`<div class="wt-owner">${chip(p,esc(p.name)+(w?' · '+w+' 戰士':pawn?' · 遊俠':''))}${pieces}</div>`:'';
    }).join('');
    return `<div class="wt-info"><b>空地 ${c} · ${C.suit[map.suit]}</b>　${g.rulers[c]?name(g.rulers[c])+' 統治':'無人統治'}
      <div>${units||'沒有棋子'}</div>${capacity} · 相鄰 ${map.adj.join('、')}</div>`;
  }
  function mapHTML(g,net) {
    const alloc=draft?.allocation;
    const locs=draft?.options.map(o=>o.loc)||[], chosen=draft?.trail.map(o=>o.loc)||[];
    const roads=D.map.slice(1).flatMap(c=>c.adj.filter(j=>j>c.id).map(j=>{
      const [x,y]=project(L.cells[c.id]),[a,b]=project(L.cells[j]);
      return `<line x1="${x}" y1="${y}" x2="${a}" y2="${b}"/>`;
    })).join('');
    const cells=D.map.slice(1).map(({id:c,suit})=>{
      const loc='c'+c, idx=locs.indexOf(loc), rl=player(g.rulers[c]);
      const info=clearing(g,c), pieces=parts(g,c), hit=pieces.some(x=>x.type===find);
      const used=alloc?.picked.filter(x=>x===c).length||0;
      const source=alloc?.sources.some(x=>x.c===c);
      const timber=info.tokens.filter(t=>t.type==='wood').length;
      const disconnected=net?.visible&&net.blocked.some(p=>p.c===c);
      const dest=net?.site===c,route=timber&&net?.routes?.get(c);
      const marker=dest?(alloc?.site?'工地':'目的地'):'';
      const status=disconnected?'未連通':used?'已選 '+used:route?c===net.site?'就地使用':'已連通':'';
      const compact=timber&&(route||disconnected)?`<span class="wt-stock">${disconnected?'未通 木':used?'已選 '+used+'/':dest?'本地木':'✓ 木'}${timber}</span>`:'';
      const control=source?(idx>=0?'qty'+c:used?'qty-'+c:'inspect'+c):idx<0?'inspect'+c:'pick'+idx;
      const label=[`空地 ${c} ${C.suit[suit]}`,info.capacity,...info.force];
      for(const [type,n] of Object.entries(inventory(pieces)))label.push(C.piece[type]+' ×'+n);
      if(source)label.push('已選 '+used+(idx>=0?'，點選增加':used?'，點選減少':''));
      if(route)label.push('木材已連通，'+routeText(route));
      if(disconnected)label.push('木材未連通');
      return `<button data-a="rtUI" data-v="${control}" style="${position(L.cells[c])};--ruler:${colors[rl?.faction]||'#674c31'}"
        aria-label="${esc(label.join('，'))}"
        data-cell="${c}" data-spot="c${c}" class="wt-cell ${route?'wt-linked':''} ${changed.includes(c)?'wt-changed':''} ${used?'wt-used':''} ${disconnected?'wt-blocked':''} ${hit?'wt-found':''} ${idx>=0?'valid':''} ${chosen.includes(loc)||focus===c?'chosen':''} ${g.battle?.clearing===c?'combat':''}">
        <strong class="${suit}">${c} ${C.suit[suit]}</strong>
        <span class="wt-tokens">${badges(info.tokens)}</span>
        ${army(info)}${slotRow(info)}${compact}
        ${marker||status?`<span class="wt-alloc-tag">${[marker,status].filter(Boolean).join(' · ')}</span>`:''}</button>`;
    }).join('');
    const woods=L.forests.slice(1).map((pt,i)=>{
      const f=i+1, idx=locs.indexOf('f'+f), pawn=g.players.some(p=>p.loc?.forest===f);
      if(idx<0&&!pawn) return '';
      return `<button data-spot="f${f}" class="wt-forest ${idx>=0?'valid':''}" style="${position(pt)}" data-a="rtUI" data-v="${idx>=0?'pick'+idx:'forest'+f}">${pawn?'俠 · ':''}林${f}</button>`;
    }).join('');
    const river=D.river.map(c=>project(L.cells[c]).join(',')).join(' ');
    return `<div class="wt-map ${find?'wt-search':''}"><svg class="wt-roads" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
      <polyline points="${river}" stroke="#59b5c5" stroke-width="2.5" fill="none"/><g stroke="#e4c68e" stroke-width="1">${roads}</g></svg>
      <div class="wt-canvas"></div>${woodOverlay(net)}${cells}${woods}${noticeMap()}
      ${roundFlash?`<div class="wt-flash">${esc(roundFlash)}</div>`:''}</div>`;
  }
  // The attacker's throw is a server decision. Keep the reveal local so
  // reading the result or returning to the map cannot advance play again.
  let diceHidden=false,reveal=null;
  function dieFaces(value){
    // Two pentagonal caps, each surrounded by a ring of five faces.
    return Array.from({length:12},(_,i)=>{
      const ring=i%6;
      const rotation=(i>=6?'rotateX(180deg) ':'')+(ring?'rotateZ('+72*ring+'deg) rotateX(-63.435deg) ':'');
      return `<i style="transform:${rotation}translateZ(var(--depth)) ${ring?'rotateZ(180deg)':''}">${value==null&&!i?'?':((value??0)+i)%4}</i>`;
    }).join('');
  }
  function battleDice(g){
    const rolling=draft?.action?.type==='battle-roll';
    if(!reveal&&(!rolling||diceHidden))return '';
    const b=reveal?g.lastRoll:g.battle;
    const inverse=player(b.defender).faction==='alliance';
    // Align the left die with the attacker and the right with the defender.
    const dice=reveal?[...b.dice].sort((a,b)=>inverse?a-b:b-a):null;
    const side=(id,attack)=>{
      const p=player(id),high=attack!==inverse;
      const n=dice?.[attack?0:1];
      const hits=dice&&b.hits?.[attack?b.defender:b.attacker];
      return `<div style="--fc:${colors[p.faction]}">${RootArt.face(p.faction)}
        <b>${attack?'攻':'守'} · ${faction(p)}</b>
        <span>${high?'高點':'低點'}${dice?' '+n:''}${hits!=null?'　造成 '+hits+' 命中':''}</span></div>`;
    };
    const mode=dice?'landed':busy?'tossing':'ready';
    return `<dialog class="wt-dice ${mode}" aria-labelledby="wt-throw-title" style="--elapsed:${reveal?Math.min(0,reveal.at-Date.now()):0}ms">
      <div class="wt-battle-place">空地 ${b.clearing}　·　${C.suit[D.map[b.clearing].suit]} <b class="cd"></b></div>
      <h2 id="wt-throw-title">${dice?'擲骰結果':busy?'擲骰中…':'輪到你擲骰'}</h2>
      <div class="wt-versus">${side(b.attacker,true)}<em>⚔</em>${side(b.defender,false)}</div>
      <button class="wt-throw" aria-label="擲出兩顆戰鬥骰" ${busy||dice?'disabled':'data-a="rtUI" data-v="send"'}>
        <span aria-hidden="true">${dieFaces(dice?.[0])}</span><span aria-hidden="true">${dieFaces(dice?.[1])}</span>
      </button>
      <div class="wt-dice-note" role="status">${dice?('攻方 '+dice[0]+' 點　·　守方 '+dice[1]+' 點'+(b.hits?'':'　·　等待戰鬥效果')):inverse?'森林聯盟防守，游擊戰讓守方取高點':'兩顆十二面骰，每顆有 0 至 3 點'}</div>
      ${dice?btn('diceClose','繼續','primary'):busy?'<button disabled>等待點數…</button>':btn('send','擲骰','primary')+btn('diceClose','先看地圖','subtle')}
      ${!dice&&!busy?'<small>點擊骰子，或按住往上甩</small>':''}
    </dialog>`;
  }
  function mountDice(){
    const dialog=document.querySelector('.wt-dice');
    if(!dialog||dialog.open)return;
    dialog.oncancel=e=>{e.preventDefault();click('diceClose');};
    dialog.showModal();
    if(!dialog.classList.contains('ready'))return;
    const pad=dialog.querySelector('.wt-throw');
    let start;
    pad.onpointerdown=e=>{
      if(!e.isPrimary||e.button)return;
      start=e.clientY;
      pad.setPointerCapture(e.pointerId);
    };
    pad.onpointermove=e=>{
      if(start==null||!pad.hasPointerCapture(e.pointerId))return;
      pad.style.setProperty('--lift',Math.max(-38,Math.min(12,e.clientY-start))+'px');
    };
    pad.onpointerup=pad.onpointercancel=e=>{
      if(start==null||!e.isPrimary)return;
      const dy=start-e.clientY;
      start=null;
      pad.style.removeProperty('--lift');
      if(e.type==='pointerup'&&dy>22)click('send');
    };
  }
  function tray(s,g,net) {
    const active=player(g.active), mine=me(), t=g.ts, battle=g.battle;
    const headline=`<div class="wt-kicker">${phase[g.phase]} · ${name(g.phase==='setup'?g.turn:g.active)} <b class="cd"></b></div>`;
    if(g.status==='over') return `<div class="wt-review">✦　戰局結算　✦<h2>${g.winners?.includes(g.me)?'你獲勝了！':'對局結束'}</h2>勝方 · ${(g.winners||[]).map(name).join('、')}
      ${g.players.slice().sort((a,b)=>b.vp-a.vp).map(p=>`<div>${RootArt.face(p.faction)} ${name(p.id)}　${p.dominance?'支配':p.vp+' 分'}</div>`).join('')}</div>
      <div class="wt-options">${btn('review','返回結算','primary')}</div>`;
    if(s.waitingForSeats)return headline+`<h2>等待其他玩家讀檔</h2><p>回合計時已暫停。請其他玩家從自己的大廳開啟同一份存檔。</p>
      <p>尚未回來 · ${s.players.filter(p=>!p.online).map(p=>name(p.id)).join('、')}</p>
      ${s.host===s.me?btn('continue','先恢復計時','primary'):''}`;
    if(g.pending?.kind==='battle-roll')return headline+
      `<div class="wt-alert">空地 ${battle.clearing} · ${name(battle.attacker)} 攻擊 ${name(battle.defender)}</div>`+
      (draft?(busy?'<h2>擲骰中…</h2>':btn('diceOpen','開啟戰鬥骰','primary')):`<h2>等待 ${name(battle.attacker)} 擲骰</h2>`);
    let text=headline;
    if(guide)text+=lesson(g,mine);
    quick=focus?quickAt((focus>0?'c':'f')+Math.abs(focus)):[];
    if(quick.length)text+=`<div class="wt-quick"><b>${focus>0?'空地':'森林'} ${Math.abs(focus)}</b><div class="wt-options">${quick.map((o,i)=>btn('quick'+i,optionLabel(o),'primary')).join('')}</div></div>`;
    if(battle) text+=`<div class="wt-alert">空地 ${battle.clearing} · ${name(battle.attacker)} 攻擊 ${name(battle.defender)} ${battle.roll?' · 🎲 '+battle.roll.join(' / '):''}</div>`;
    if(active.faction==='marquise'&&g.phase==='daylight') text+=`<small>行動剩 ${t.actionsLeft} 次${t.marchLeft?' · 可免費再移動一次':''}</small>`;
    if(!draft) text+=`<h2>等待 ${name(g.turn)} ${g.pending?'回應':'行動'}</h2>`;
    else if(busy) text+='<h2>已送出，等待結算…</h2>';
    else if(draft.allocation)text+=allocationPanel(draft.allocation,net);
    else {
      const {trail,options,action,title}=draft;
      const locs=options.some(x=>x.loc);
      text+=`<h2>${action?'確認行動':esc(title)}</h2>`;
      if(trail.length) text+=`<div class="wt-trail">${trail.map(o=>`<span>${pileLabel(cardPile(g,o.cardId))}${o.loc||g.pending&&trail.length===1?esc(o.title)+' · ':''}${optionLabel(o)}</span>`).join(' → ')}</div>`;
      if(trail[0]?.value==='mobilize'){
        const full=g.supporters.length>=supporterLimit(g);
        text+=`<div class="wt-transfer">${pileLabel('hand')} → ${full?'棄牌堆 · 支持者已滿':pileLabel('supporters')}</div>`;
      }
      if(locs) text+='<small>點地圖上的亮框，或選擇下方地點。</small>';
      const cards=options.filter(o=>o.card);
      if(cards.length)text+=`<div class="wt-picks">${hand(cards.map(o=>o.card))}</div>`;
      text+='<div class="wt-options">'+options.map((o,i)=>o.card?'':btn('pick'+i,optionLabel(o),o.value==='end-phase'?'end':'')).join('')+'</div>';
      if(!options.length&&!action) text+='<p>沒有符合條件的選項，請回上一步。</p>';
      text+='<div class="wt-options">'+(trail.length?btn('back','上一步','subtle'):'')+(trail.length>1?btn('reset','重選','subtle'):'')+
        (action?btn('send','確認送出','primary'):'')+'</div>';
    }
    if(focus>0&&!draft?.allocation) text+=detail(g,focus);
    if(focus<0) text+=`<div class="wt-info">森林 ${-focus} · 可通往空地 ${D.forests[-focus].join('、')}</div>`;
    if(mine?.faction==='marquise' && g.phase!=='setup'){
      const stock=g.supply[g.me];
      text+=`<div class="wt-info">待命戰士 ${stock.warrior} · 場上木材 ${D.cat.supply.wood-stock.wood}
        <div class="wt-track">${Object.keys(D.cat.points).map(k=>`<div>${badge(k,1)}<br>${stock[k]?D.cat.costs[6-stock[k]]+' 木 / +'+D.cat.points[k][6-stock[k]]+' 分':'已蓋滿'}</div>`).join('')}</div></div>`;
    }
    if(mine?.decree && g.phase!=='setup'){
      const n=7-g.supply[g.me].roost;
      text+=`<div class="wt-info">棲木 ${n} 座 · 傍晚預計 +${mine.noScore?0:D.roostPoints[n-1]||0} 分</div>`;
    }
    if(g.supporters) text+=`<div class="wt-info">軍官 ${mine.officers} 位 · 點選牌堆查看${pileOverview(g)}</div>`;
    if(mine?.decree) text+=decree(g,mine);
    if(mine?.inv?.length) text+=`<div class="wt-info">${C.hero[mine.character]}${kit(mine.inv)}</div>`;
    if(g.lastRoll&&!battle) {
      const b=g.lastRoll;
      text+=`<div class="wt-info">上次交戰 · 空地 ${b.clearing}　骰點 ${b.dice.join('、')}${b.hits?`<br>${name(b.attacker)} 承受 ${b.hits[b.attacker]} 擊 · ${name(b.defender)} 承受 ${b.hits[b.defender]} 擊`:''}</div>`;
    }
    return text;
  }
  function decree(g,p) {
    return `<div class="wt-info">${C.leader[p.leader]||'選擇領袖中'}${Object.entries(C.col).map(([k,n])=>
      `<div><b>${n}</b>　${p.decree[k].map(c=>g.active===p.id&&g.ts?.done?.includes(c.id)?'<s>'+cardName(c)+'</s>':cardName(c)).join('、')||'—'}</div>`).join('')}</div>`;
  }
  let boardSeat=null;
  const pieceIcon=k=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="${marks[k][1]}"/></svg>`;
  function progressTrack(k,count,points,costs,draw=[]){
    const n=points.length,unit=k==='sympathy'?'牌':'木';
    const cells=points.map((vp,i)=>`<div class="${i<count?'placed':i===count?'next':''}">
      <small>${i<count?'✓':i===count?'下一格':i+1}</small>
      ${pieceIcon(k)}
      <b>+${vp} 分</b>${costs?`<span>${costs[i]} ${unit}</span>`:''}
      ${draw.includes(i)?'<em>抽 +1</em>':''}</div>`).join('');
    return `<section class="wt-row"><h4>${badge(k,1)} <b>${count} / ${n}</b></h4><div class="wt-spaces" style="--space-count:${n}">${cells}</div></section>`;
  }
  function playerBoard(g){
    const p=player(boardSeat)||me(),id=p.id,stock=g.supply[id],own=id===g.me;
    const locations=k=>D.map.slice(1).filter(c=>parts(g,c.id).some(x=>x.pid===id&&x.type===k));
    const bonus=(n,spaces)=>1+spaces.filter(i=>i<n).length;
    let draw=1,detail='',note='';
    const stats=[];
    if(stock.warrior!=null)stats.push('待命戰士 '+stock.warrior);
    if(p.faction==='marquise'){
      const cat=D.cat,on=k=>cat.supply[k]-stock[k];
      draw=bonus(on('recruiter'),cat.drawSpaces);
      const keep=locations('keep')[0];
      stats.push(keep?'要塞在空地 '+keep.id:'場上無要塞','木材 '+on('wood')+' / '+cat.supply.wood);
      if(g.active===id&&g.phase==='daylight')stats.push('剩餘行動 '+g.ts.actionsLeft);
      note='下方顯示建造費用與得分。蓋出第 3、5 間招募所各多抽一張。';
      detail=Object.entries(cat.points).map(([k,points])=>progressTrack(k,on(k),points,cat.costs,k==='recruiter'?cat.drawSpaces:[])).join('');
    }else if(p.faction==='eyrie'){
      const roosts=D.roostPoints.length-stock.roost,extra=[2,5];
      draw=bonus(roosts,extra);
      stats.push('傍晚 +'+(p.noScore?0:D.roostPoints[roosts-1]||0)+' 分');
      note=C.leader[p.leader]||'尚未選擇領袖';
      const columns=Object.entries(C.col).map(([k,label])=>{
        const cards=p.decree[k],done=c=>g.active===id&&g.ts?.done?.includes(c.id);
        return `<div><b>${label}　${cards.filter(done).length} / ${cards.length}</b>${cards.map(c=>`<span class="${done(c)?'done':''}">${done(c)?'✓ ':''}${cardName(c)}</span>`).join('')||'<small>尚無命令</small>'}</div>`;
      });
      detail=progressTrack('roost',roosts,D.roostPoints,null,extra)+
        `<h4>命令表 · 已執行 / 總數</h4><div class="wt-columns">${columns.join('')}</div>
        <p>已退位領袖　${p.deposed.map(k=>C.leader[k].split(' · ')[0]).join('、')||'無'}</p>`;
    }else if(p.faction==='alliance'){
      const bases=locations('base'),a=D.alliance;
      draw+=bases.length;
      stats.push('軍官 '+p.officers+' 位','支持者 '+p.supporterCount+(bases.length?'':' / '+a.stackCap)+' 張');
      note='散播同情依格位支付支持者。目標空地有任一對手駐軍達 '+a.martialLaw+' 名時，另付 1 張。';
      detail=progressTrack('sympathy',a.supply.sympathy-stock.sympathy,a.points,a.costs)+
        `<h4>基地 · 每座多抽一張</h4><div class="wt-columns bases">${a.baseSuits.map(suit=>{
          const c=bases.find(c=>c.suit===suit);
          return `<div class="${c?'built':''}">${pieceIcon('base')}<b>${C.suit[suit]}基地</b><span>${c?'空地 '+c.id:'未建立'}</span></div>`;
        }).join('')}</div>`+(own?pileOverview(g):'');
    }else if(p.faction==='vagabond'){
      const track=k=>p.inv.filter(i=>i.kind===k&&i.zone==='track'&&i.up).length;
      draw+=track('coins');
      const capacity=6+2*track('bag');
      stats.push('背包 '+p.inv.filter(i=>i.zone!=='track').length+' / '+capacity,'鳥鳴整備 '+(3+2*p.inv.filter(i=>i.kind==='tea'&&i.up).length)+' 件');
      note=(C.hero[p.character]||'身分未定')+' · '+(p.loc?.clearing?'空地 '+p.loc.clearing:p.loc?.forest?'森林 '+p.loc.forest:'尚未出發');
      const gear=['track','satchel','damaged'].map((zone,index)=>{
        const list=p.inv.filter(i=>i.zone===zone);
        return `<div><b>${['道具軌道','背包','損壞區'][index]} · ${list.length}</b>${kit(list)}</div>`;
      });
      detail=`<div class="wt-columns gear">${gear.join('')}</div>
        <h4>關係</h4><div class="wt-bits">${Object.entries(p.rel).map(([other,r])=>`<span>${name(other)} · ${r<0?'敵對':['冷漠','友善 1','友善 2','盟友'][r]}</span>`).join('')}</div>
        <h4>任務 · 完成 ${p.questsDone.length} 張 · 牌堆剩 ${p.questDeckCount} 張</h4>
        <div class="wt-quest-list">${quests(p)||'尚無任務'}</div>
        ${p.questsDone.length?`<p>已完成　${p.questsDone.map(cardName).join('、')}</p>`:''}`;
    }
    const items=p.items.map(itemName).join(' ');
    const status=p.coalition?'與 '+name(p.coalition)+' 結盟':p.dominance?'支配 · '+C.suit[p.dominance.suit]:p.vp+' 分';
    const tabs=g.players.map((q,i)=>`<button data-a="rtUI" data-v="board${i}" aria-pressed="${q.id===id}" style="--fc:${colors[q.faction]}">${RootArt.face(q.faction)}${faction(q)}</button>`);
    return `<div class="wt-board-tabs">${tabs.join('')}</div>
      <article class="wt-mat" data-faction="${p.faction}" style="--fc:${colors[p.faction]}">
      <div class="wt-mat-head">${RootArt.face(p.faction)}<div><h3>${faction(p)}</h3>${name(id)}${own?' · 你':''}${p.in?'':' · 已離開'}</div><strong>${status}</strong></div>
      <div class="wt-bits">${[...stats,'手牌 '+p.handCount+' 張','傍晚抽 '+draw+' 張'].map(t=>`<span>${t}</span>`).join('')}</div>
      <p>${note}</p>${detail}
      <footer>${p.inv?'':'已製作道具　'+(items||'無')+'<br>'}持續效果　${p.persistent.map(cardName).join('、')||'無'}</footer>
      </article>${btn('returnMap','回到地圖','subtle')}`;
  }
  function panels(g) {
    const privateTabs=g.supporters?{hand:pileLabel('hand')+' '+g.hand.length,supporters:pileLabel('supporters')+' '+g.supporters.length}:{hand:'手牌 '+g.hand.length};
    const tabs={...privateTabs,players:'派系遊戲盤',supply:'供應區',log:'戰報',rules:'玩法'};
    let content='';
    if(tab==='hand') {
      content=(g.supporters?pileGuide(g,'hand'):'')+hand(g.hand);
      for(const show of [...(g.shown||[]),...(g.peek?[g.peek]:[])]) content+='<p>'+name(show.of)+' 展示的手牌 · '+(show.cards.map(cardName).join('、')||'空')+'</p>';
      if(me()?.questsUp?.length) content+='<h3>任務</h3>'+quests(me());
    }
    if(tab==='supporters'&&g.supporters)content=pileGuide(g,tab)+hand(g.supporters);
    if(tab==='players')content=playerBoard(g);
    if(tab==='supply') content=`${itemGallery(g.itemSupply)}<p>牌堆 ${g.deck} 張　可拿取的支配卡 · ${g.availableDominance.map(cardName).join('、')||'無'}</p>
      <h3 class="wt-discards">棄牌堆 · ${g.discard.length}</h3>${hand(g.discard.slice().reverse())}`;
    if(tab==='log') content=g.log.slice().reverse().map(t=>'<div>'+message(t)+'</div>').join('');
    if(tab==='rules') content=rootRules();
    return `<nav class="wt-deck-nav ${g.supporters?'wt-alliance-tabs':''}">${Object.entries(tabs).map(([k,t])=>btn('tab'+k,t,tab===k?'active':'')).join('')}${D.cards?btn('album','卡牌圖鑑'):''}</nav><div class="wt-panel">${cardMenu(g)}${content}</div>`;
  }
  const quests=p=>p.questsUp.map(q=>`<div class="wt-quest"><b>${C.suit[q.suit]} · ${esc(C.label(q.name))}</b>${q.items.map(itemName).join('')}</div>`).join('');
  function html(s) {
    if(!current)requestAnimationFrame(()=>{if(current)window.scrollTo(0,0);});
    const previous=current?.code===s.code&&current?.me===s.me?current?.game:null; current=s;
    newCards=[];roundFlash='';changed=[];announced=false;
    const g=s.game, next=[s.code,g.me,g.turnNo,g.status,g.players.map(p=>p.in)].join('/');
    const oldPile=neededPile(previous||g,draft);
    const changedTurn=key!==next;
    if(changedTurn) {
      diceHidden=false;
      if(previous?.pending?.kind==='battle-roll'&&previous.turn===g.me&&g.lastRoll?.attacker===g.me&&g.lastRoll.id!==previous.lastRoll?.id)
        reveal={id:g.lastRoll.id,at:Date.now()};
      else if(!previous||g.pending?.kind==='battle-roll'||reveal?.id!==g.lastRoll?.id) reveal=null;
      record(previous,g);events(previous,g);
      if(g.status==='over'||previous?.status==='over'){
        requestAnimationFrame(()=>{document.querySelector('.wt-album')?.close();window.scrollTo(0,0);});
      }
      pinned=null; key=next; busy=false; path=[]; focus=null;
    }
    if(find&&!D.map.slice(1).some(c=>parts(g,c.id).some(x=>x.type===find)))find='';
    draft=!s.waitingForSeats&&g.status==='play'&&g.turn===s.me?C.draft(g,D,path):null;
    const needed=neededPile(g,draft);
    if(needed&&(changedTurn||needed!==oldPile))tab=needed;
    else if(g.supporters&&draft&&!g.pending&&(!previous||previous.active!==g.active||previous.phase!==g.phase)){
      if(g.phase==='birdsong')tab='supporters';
      if(g.phase==='daylight')tab='hand';
    }
    const dice=battleDice(g);
    if(g.status==='over'&&!review)return result(s,g,dice);
    const net=woodView(g);
    const score=g.players.map((p,i)=>`<button data-a="rtUI" data-v="board${i}" title="查看${faction(p)}遊戲盤" class="${p.id===g.turn&&g.status==='play'?'turn':''}" style="--fc:${colors[p.faction]}">
      ${RootArt.face(p.faction)}<span><b>${faction(p)} ›</b><small>${name(p.id)}${p.in?(p.id===s.me?' · 你':''):' · 已離開'}</small><i style="width:${Math.min(100,100*p.vp/30)}%"></i></span><strong>${p.noScore?'支配':p.vp}</strong></button>`).join('');
    return `<main class="wt">${dice}<header><b>ROOT <span>${s.settings.practice?'單人練習':'房號 '+esc(s.code)}</span></b>
      ${s.host===s.me&&g.status==='play'?btn('save','存檔'):''}
      ${btn('guide',guide?'收起':'教學')}${btn('sound',RootSound.enabled?'靜音':'音效')}
      ${btn('full',document.fullscreenElement||document.body.classList.contains('wt-full')?'退出全螢幕':'全螢幕')}
      ${failed?'<small>平面地圖</small>':btn('flat',flat?'切換 3D':'平面地圖')}<button data-a="leave">離開</button></header>
      <div class="wt-score">${score}</div>
      ${g.status==='over'?btn('review','返回結算','primary'):activity(g)}
      ${noticeHTML()}<div class="wt-desk"><section>${mapHTML(g,net)}${mapReadout(g)}${net?woodSummary(net):''}${buildingKey(g)}
      <div class="wt-caption"><span>點空地看兵力與格位，拖曳角色移動</span>${tools()}</div>${cardRail(g)}</section>
      <aside aria-live="polite">${tray(s,g,net)}<div class="wt-last">${g.log.slice(-2).reverse().map(t=>'<div>'+message(t)+'</div>').join('')}</div></aside></div>
      ${panels(g)}</main>`;
  }
  function click(v) {
    if(!current) return;
    if(v==='diceClose'||v==='diceOpen'){
      reveal=null;diceHidden=v==='diceClose';render();return;
    }
    if(v==='returnMap'){document.querySelector('.wt-score').scrollIntoView({block:'start'});return;}
    if(v==='mapSend')v='send';
    if(v==='mapFill')v='qtyfill';
    if(v==='review'){
      review=!review;tab=review?'log':'hand';
      render();window.scrollTo(0,0);return;
    }
    if(v==='dismissNotice'){dismissNotices();return;}
    if(v.startsWith('replay')){
      const note=recent[Number(v.slice(6))]?.note;
      if(!note)return;
      expanded=false;notices=[];showNotice({...note,replay:true});render();
      document.querySelector('.wt-desk')?.scrollIntoView({block:'start'});return;
    }
    if(notices.length&&/^(pick|send|quick|useCard|qty|inspect|forest)/.test(v))dismissNotices();
    if(v==='recent'){expanded=!expanded;render();return;}
    if(v==='album')return album(pinned??undefined);
    if(v.startsWith('cam'))return RootControls.command(v.slice(3));
    if(v==='continue')return call('rootContinue');
    if(v==='save')return call('rootSave');
    const pinClick=v.startsWith('pin');
    if(!pinClick&&v!=='album')pinned=null;
    if(pinClick){
      const id=Number(v.slice(3));
      pinned=pinned===id?null:id;
    }
    else if(v==='unpin')pinned=null;
    else if(v.startsWith('find')){
      if(v==='findwood'&&!path.length)focus=null;
      find=find===v.slice(4)?'':v.slice(4);
    }
    else if(v==='sound')RootSound.toggle();
    else if(v==='full'){
      if(document.fullscreenElement)document.exitFullscreen();
      else if(!document.documentElement.requestFullscreen||document.body.classList.contains('wt-full'))document.body.classList.toggle('wt-full');
      else document.documentElement.requestFullscreen().catch(()=>{document.body.classList.add('wt-full');render();});
    }
    else if(v==='guide')guide=!guide;
    else if(v.startsWith('quick'))return choosePath(quick[Number(v.slice(5))].path);
    else if(v==='flat') flat=!flat;
    else if(v.startsWith('tab')){tab=v.slice(3);if(tab==='players')boardSeat=current.me;}
    else if(v.startsWith('pile'))tab=v.slice(4);
    else if(v==='supplyTop'||v==='discardTop')tab='supply';
    else if(v.startsWith('board')){
      boardSeat=current.game.players[Number(v.slice(5))]?.id;
      tab='players';
    }
    else if(v.startsWith('inspect')) focus=Number(v.slice(7));
    else if(v.startsWith('forest')) focus=-Number(v.slice(6));
    else if(!draft||busy) return;
    else if(v.startsWith('useCard')){
      const selected=cardActions[Number(v.slice(7))];
      if(!selected)return;
      path=selected.path;
      const loc=C.draft(current.game,D,path).trail.find(o=>o.loc)?.loc;
      if(loc)focus=Number(loc.slice(1));
    }
    else if(v.startsWith('undoCard'))path=path.slice(0,Number(v.slice(8)));
    else if(v.startsWith('qty')&&draft.allocation){
      const value=v.slice(3);
      path=C.adjust(current.game,D,path,draft.allocation,Number(value)||value);
    }
    else if(v==='resite'&&draft.allocation?.site){
      path=path.slice(0,path.length-draft.allocation.picked.length-1);
      focus=null;
    }
    else if(v==='back') path.pop();
    else if(v==='reset') {path=[];focus=null;}
    else if(v.startsWith('pick')) {
      const i=Number(v.slice(4)), loc=draft.options[i]?.loc;
      if(!draft.options[i]) return;
      if(loc) focus=loc[0]==='c'?Number(loc.slice(1)):-Number(loc.slice(1));
      path.push(i);
      const a=C.draft(current.game,D,path).allocation;
      if(a?.site&&!a.picked.length&&(a.sources.length===1||a.sources.reduce((n,s)=>n+s.limit,0)===a.count)){
        path=C.adjust(current.game,D,path,a,'fill');
      }
    } else if(v==='send'&&draft.action) {
      busy=true;
      const source=draft.trail.find(o=>o.cardId!=null);
      if(source&&!matchMedia('(prefers-reduced-motion: reduce)').matches){
        const token=document.createElement('div');
        token.className='wt-played';token.textContent=source.label;
        document.body.append(token);setTimeout(()=>token.remove(),850);
      }
      const submitted=key;
      call('act',{action:draft.action,version:current.game.turnNo}).then(r=>{
        if(!r&&key===submitted) {busy=false;render();}
      });
    }
    if(v!=='sound')RootSound.play(v==='send'&&draft?.action?.type==='battle-roll'?'dice':'tap');
    const cardPicked=v.startsWith('pick') && draft?.options[Number(v.slice(4))]?.cardId!=null;
    render();
    if(v.startsWith('pile')||v==='supplyTop'||v.startsWith('board')||v==='tabplayers')document.querySelector('.wt-deck-nav')?.scrollIntoView({block:'start'});
    if(v==='discardTop')document.querySelector('.wt-discards')?.scrollIntoView({block:'start'});
    if(pinned!=null)document.querySelector('.wt-card-menu')?.scrollIntoView({block:'nearest'});
    if(cardPicked||v.startsWith('useCard')||v.startsWith('undoCard')){
      const panel=document.querySelector('.wt aside');
      if(panel){
        panel.scrollTop=0;
        const target=matchMedia('(max-width:850px) and (orientation:portrait)').matches?panel:document.querySelector('.wt-desk');
        target.scrollIntoView({block:'start'});
      }
    }
  }
  function fallback() {
    failed=true;
    if(current) render();
  }
  function mount() {
    mountDice();
    timeNotices();
    animateDeals();
    const holder=document.querySelector('.wt-canvas');
    if(!holder||!current){
      scene?.dispose();scene=null;RootControls.clear();return;
    }
    RootControls.attach(holder.parentElement,flat||failed?null:scene,routes,choosePath);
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
    if(!current)return;
    dismissNotices();pendingDeals=[];boardSeat=null;
    document.querySelectorAll('.wt-flying,.wt-deal-note').forEach(el=>el.remove());
    reveal=null;diceHidden=false;guide=false;recent=[];review=false;expanded=false;RootSound.stop();RootControls.clear();
    document.body.classList.remove('wt-full');
    scene?.dispose();scene=null;current=null;key='';find='';tab='hand';path=[];draft=null;
  }
  document.addEventListener('fullscreenchange',()=>{if(current)render();});
  return {html,click,album,mount,unmount,dealOnStart,levels,saved,saves,remember,get level(){return level;},set level(l){level=l;}};
})();
