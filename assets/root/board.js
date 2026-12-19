// Local selections are previews. Only rtSubmit sends a move to the engine.
const rtFree = (g,c) => RT_RAW[c-1][2] - Number(RT_RUIN.includes(c)) - g.board[c].buildings.length;
const rtWood = (g,c) => g.board[c].tokens.filter(t=>t.type==='wood' && t.pid===snap.me).length;
const rtBuildCost = g => RT_BCOST[6-g.supply[snap.me][rt.bt]];
const rtPaid = () => Object.values(rt.wood).reduce((a,b)=>a+b,0);
const rtSetupType = p => rt.placing || p.types.find(t=>!rt.pl[t]);
const rtCanPlace = (g,c,t) => rtFree(g,c)>Object.entries(rt.pl).filter(([k,x])=>k!==t && x===c).length;

function rtTargets(g,mode=rt.mode,picks=rt.cl) {
  const me=snap.me, p=g.pending, first=picks[0], result=new Set();
  if(g.status!=='play')return result;
  if(p) {
    if(p.who!==me)return result;
    switch(p.kind) {
      case 'setup-keep': return new Set(p.corners);
      case 'setup-buildings': {
        const type=rtSetupType(p);
        return new Set(type?p.clearings.filter(c=>rtCanPlace(g,c,type)):[]);
      }
      case 'command-warren': case 'place-wood': return new Set(p.clearings);
      case 'new-roost': return new Set(p.options);
      case 'cobbler': return new Set(p.moves.filter(m=>!first||first===m.from).map(m=>first?m.to:m.from));
      default: return result;
    }
  }
  if(g.active!==me||!mode)return result;
  const mine=g.players.find(p=>p.id===me),enemy=g.players.find(p=>p.id!==me);
  const owns=c=>rtRuler(g,c)===me;
  const routes=c=>RT_RAW[c-1][3].filter(to=>owns(c)||owns(to));
  const connected=c=>{
    const seen=new Set([c]);
    for(const a of seen)for(const b of RT_RAW[a-1][3])if(owns(b))seen.add(b);
    return [...seen].filter(x=>rtWood(g,x));
  };
  const decree=mode==='decree', action=decree?rtDecCol(g):mode;
  const card=decree?mine.decree[action]?.find(d=>d.id===rt.dc):g.hand.find(d=>d.id===rt.card);
  const moving=action==='march'||action==='move';
  if(first&&moving)return new Set(routes(first));
  if(first&&action==='build'&&!decree)return new Set(connected(first).filter(c=>rt.wood[c]||rtPaid()<rtBuildCost(g)));
  const cost=card?.cost?.slice()||[];
  if(action==='craft')for(const c of rt.cl){
    const i=cost.indexOf(RT_RAW[c-1][1]);
    cost.splice(i<0?cost.indexOf('wild'):i,1);
  }
  for(const [c,suit] of RT_RAW) {
    const {warriors,buildings,tokens}=g.board[c], w=warriors[me]||0;
    const count=type=>buildings.filter(b=>b.pid===me&&b.type===type).length;
    const keep=tokens.some(t=>t.type==='keep'&&t.pid!==me);
    if((decree||action==='overwork')&&card?.suit!=='bird'&&card?.suit!==suit)continue;
    let ok=false;
    switch(action) {
      case 'march':case 'move':ok=w&&routes(c).length;break;
      case 'battle':ok=w&&(warriors[enemy.id]||[...buildings,...tokens].some(t=>t.pid===enemy.id));break;
      case 'tax-collector':ok=w;break;
      case 'recruit':ok=!keep&&count('roost')&&g.supply[me].warrior;break;
      case 'build':
        ok=owns(c)&&!keep&&rtFree(g,c)>0&&(decree?!count('roost')&&g.supply[me].roost:
          connected(c).reduce((sum,x)=>sum+rtWood(g,x),0)>=rtBuildCost(g));
        break;
      case 'overwork':ok=count('sawmill')&&g.supply[me].wood;break;
      case 'craft': {
        const used=[...(g.spentCraft||[]),...rt.cl].filter(x=>x===c).length;
        ok=(cost.includes(suit)||cost.includes('wild'))&&count(mine.faction==='eyrie'?'roost':'workshop')>used;
        break;
      }
    }
    if(ok)result.add(c);
  }
  return result;
}

function rtDescribe(g,c) {
  const cell=g.board[c], owner=g.players.find(p=>p.id===rtRuler(g,c));
  const parts=g.players.filter(p=>cell.warriors[p.id]).map(p=>(p.faction==='marquise'?'貓':'鳥')+' × '+cell.warriors[p.id]);
  for(const b of cell.buildings)parts.push(RT_PIECE[b.type]);
  if(cell.tokens.some(t=>t.type==='keep'))parts.push('要塞');
  const wood=cell.tokens.filter(t=>t.type==='wood').length;
  if(wood)parts.push('木頭 × '+wood);
  if(RT_RUIN.includes(c))parts.push('廢墟');
  return [owner?RT_FN[owner.faction]+'統治':'無人統治',...parts,'空位 '+rtFree(g,c)].join(' · ');
}

function rtMap(g,targets) {
  const L=Woodland.layout();
  const movable=rtDragStarts(g,targets);
  const buttons=RT_RAW.map(([c,suit])=>{
    const [x,y]=L.xy[c],owner=g.players.find(p=>p.id===rtRuler(g,c));
    const label='空地 '+c+' · '+RT_SUIT[suit][0]+' · '+rtDescribe(g,c);
    return `<button class="rt-node ${movable.has(c)?'rt-movable':''} ${targets.has(c)?'available':''}" data-a="rtC" data-v="${c}" title="${label}" aria-label="${label}${targets.has(c)?'，可選':''}" style="left:${x/L.w*100}%;top:${y/L.h*100}%;width:${150/L.w*100}%;height:${130/L.h*100}%">
      <span style="--owner:${RT_FC[owner?.faction]||'#afa083'}"><strong>${c}</strong>${rtChips([suit])}${owner?'<i>♛</i>':''}</span></button>`;
  }).join('');
  const c=rt.focus||rt.cl.at(-1);
  return `<section class="rt-stage">
    <div class="rt-scroll"><div class="rt-board ${Woodland.zoom?'zoom':''}" style="aspect-ratio:${L.w}/${L.h}">
      <canvas id="rtForest" aria-hidden="true"></canvas>${buttons}
    </div></div>
    <div class="rt-caption"><div aria-live="polite">${c?`<b>${c} 號空地</b>　${rtDescribe(g,c)}<br>道路通往 ${RT_RAW[c-1][3].join('、')}${RT_RIVER.includes(c)?'　·　河岸':''}`:
      `<b>秋日森林</b>　${movable.size?'點選或拖曳戰士移動':targets.size?'點選綠框空地':'點空地查看駐軍與建築'}<br>虛線是道路，河流不能通行`}</div>
      <button class="ghost" data-a="rtZoom">${Woodland.zoom?'全圖':'放大'}</button>
      <button class="ghost" data-a="rtMotion" aria-pressed="${!Woodland.still}" ${matchMedia('(prefers-reduced-motion: reduce)').matches?'disabled':''}>動畫${Woodland.still?'關':'開'}</button>
    </div></section>`;
}

function rtChoose(c) {
  const g=snap.game, me=snap.me, p=g.pending?.who===me?g.pending:null;
  const targets=rtTargets(g);
  rt.focus=c;
  if(p?.kind==='setup-buildings'&&targets.has(c))return A.rtPl(rtSetupType(p)+':'+c);
  if(['setup-keep','command-warren','new-roost'].includes(p?.kind)&&targets.has(c)) {
    rt.cl=[c];return render();
  }
  if(p?.kind==='place-wood'&&targets.has(c)) {
    const i=p.clearings.findIndex((x,i)=>x===c&&!rt.pk.includes(i));
    return A.rtPk(String(i<0||rt.pk.length===p.n?p.clearings.indexOf(c):i));
  }
  const m=p?.kind==='cobbler'?'cobbler':rt.mode;
  if(!m || (p && m!=='cobbler')) {
    const mine=g.players.find(x=>x.id===me);
    if(!g.pending&&mine.faction==='marquise'&&g.phase==='daylight'&&(g.ts.actionsLeft||g.ts.marchLeft)&&rtTargets(g,'march').has(c)) {
      rt.mode='march';rt.cl=[c];rt.n=1;
    }
    return render();
  }
  const need=rtNeed(g,m);
  if(!targets.has(c)) {
    if(need.n&&rt.cl[0]===c) {rt.cl=[];rt.n=1;rt.focus=null;}
    else if(need.card&&rt.card==null) toast('先選一張手牌');
    else if(need.cl)toast('請選綠框空地，或清除選擇後重選');
    return render();
  }
  if(m==='build'&&rt.cl.length) {
    const n=rt.wood[c]||0;
    rt.wood[c]=n===rtWood(g,c)||rtPaid()===rtBuildCost(g)?0:n+1;
  } else if(need.n&&rt.cl.length)rt.cl=[rt.cl[0],c];
  else if(need.cl===1)rt.cl=[c];
  else rt.cl.push(c);
  rt.n=Math.min(rt.n,rtMaxN(g));
  render();
}

function rtShowMap() {
  const board=document.querySelector('.rt-scroll');
  if(board?.getBoundingClientRect().top<0)board.scrollIntoView({block:'start'});
}

// Keep the current magnified area stable while a multi-step choice rerenders.
function rtMount(old) {
  const stage=$('.rt-scroll');
  Woodland.mount(stage?snap.game:null,stage?rtTargets(snap.game):null);
  if(!stage){document.querySelector('.rt-viewer')?.close();return;}
  rtBindDrag(stage,snap.game);
  if (matchMedia('(max-width:950px)').matches && rtAction(snap.game) && rt.cl.length && !Woodland.zoom) {
    const confirm=document.querySelector('[data-a=rtGo]');
    if(confirm)confirm.scrollIntoView({block:'nearest'});
  }
  if(Woodland.zoom) {
    const L=Woodland.layout(),c=rt.focus||rt.cl[0];
    if(old?.zoom){stage.scrollLeft=old.left;stage.scrollTop=old.top;}
    else if(c){
      stage.scrollLeft=stage.scrollWidth*L.xy[c][0]/L.w-stage.clientWidth/2;
      stage.scrollTop=stage.scrollHeight*L.xy[c][1]/L.h-stage.clientHeight/2;
    }
  }
}
Woodland.portrait.addEventListener('change',()=>{if(document.querySelector('#rtForest'))render();});

// The drag only fills the movement form. No drop can spend an action.
function rtDragStarts(g,targets) {
  if(Woodland.zoom || rt.cl.length || g.status!=='play')return new Set();
  if(g.pending)return g.pending.kind==='cobbler'?targets:new Set();
  if(rt.mode)return rtNeed(g,rt.mode).n?targets:new Set();
  if(g.phase==='daylight' && g.players.some(p=>p.id===snap.me&&p.faction==='marquise') && (g.ts.actionsLeft || g.ts.marchLeft))return rtTargets(g,'march');
  return new Set();
}
function rtBindDrag(stage,g) {
  stage.addEventListener('pointerdown',e=>{
    const start=e.target.closest('.rt-movable');
    if(!start||e.button||!e.isPrimary)return;
    const from=+start.dataset.v, rect=start.getBoundingClientRect();
    const mine=g.players.find(p=>p.id===snap.me);
    let ghost,valid;
    start.setPointerCapture(e.pointerId);
    start.onpointermove=ev=>{
      if(ev.pointerId!==e.pointerId)return;
      if(!ghost) {
        if(Math.hypot(ev.clientX-e.clientX,ev.clientY-e.clientY)<8)return;
        valid=rtTargets(g,rt.mode||'march',[from]);
        ghost=document.createElement('img');
        ghost.src='/assets/root/'+mine.faction+'.png';
        ghost.className='rt-ghost';
        ghost.alt='';
        stage.append(ghost);
        for(const el of stage.querySelectorAll('.rt-node'))el.classList.toggle('rt-drop',valid.has(+el.dataset.v));
      }
      ghost.style.left=ev.clientX+'px';ghost.style.top=ev.clientY+'px';
    };
    start.onlostpointercapture=ev=>{
      start.onpointermove=start.onlostpointercapture=null;
      if(!ghost)return;
      ghost.remove();
      for(const el of stage.querySelectorAll('.rt-drop'))el.classList.remove('rt-drop');
    };
    start.onpointerup=ev=>{
      if(!ghost||ev.pointerId!==e.pointerId)return;
      noClick=true;
      const hit=document.elementFromPoint(ev.clientX,ev.clientY)?.closest('.rt-node');
      const to=Number(hit?.dataset.v);
      if(!valid.has(to)) {
        if(Math.hypot(ev.clientX-rect.left-rect.width/2,ev.clientY-rect.top-rect.height/2)>rect.width/2) toast('請拖到綠框內的相鄰空地');
        return;
      }
      if(!g.pending&&!rt.mode)rt.mode='march';
      rt.cl=[from,to];rt.focus=to;
      rt.n=Math.min(rt.n,rtMaxN(g));
      render();
    };
  });
}

// The viewer uses the same meshes as the board, with independent camera yaw.
function rtInspect(type) {
  const dialog=document.createElement('dialog');
  dialog.className='rt-viewer';
  const name=RT_FN[type]||RT_PIECE[type]||'廢墟';
  dialog.innerHTML=`<form method="dialog"><b>${name}</b><button class="ghost">關閉</button></form>
    <canvas width="320" height="320" aria-label="${name} 3D 模型"></canvas>
    <label>旋轉模型 <input type="range" min="-180" max="180" value="${type==='marquise'?18:-18}"></label>`;
  document.body.append(dialog);
  const slider=dialog.querySelector('input'),ctx=dialog.querySelector('canvas').getContext('2d');
  let frame;
  const redraw=()=>{
    ctx.clearRect(0,0,320,320);
    ctx.drawImage(WoodlandModels.get(type,slider.value*Math.PI/180,0,320),0,0);
  };
  slider.oninput=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(redraw);};
  dialog.onclose=()=>{cancelAnimationFrame(frame);dialog.remove();};
  dialog.showModal();redraw();
}

const RT_TEXT = {
  'Brutal Tactics':'攻擊時可多造成 1 命中，防守方得 1 分。',
  'Tax Collector':'白天一次，移除自己的 1 名戰士，抽 1 張牌。',
  Cobbler:'傍晚開始時可免費移動一次。',
  'Command Warren':'白天開始時可免費發動一場戰鬥。',
  'Better Burrow Bank':'鳥鳴開始時可讓雙方各抽 1 張。',
  'Stand and Deliver!':'鳥鳴時可隨機拿對方 1 張牌，對方得 1 分。',
  Codebreakers:'白天一次，查看對手手牌。',
  'Scouting Party':'攻擊時不受伏擊影響。',
  Armorers:'戰鬥時可棄此牌，抵銷所有受到的擲骰命中。',
  Sappers:'防守時可棄此牌，多造成 1 命中。',
  'Royal Claim':'鳥鳴時可棄此牌，每統治一處空地得 1 分。',
  Ambush:'防守時造成 2 命中，攻方可用相符的伏擊牌反制。'
};
function rtCardDescription(c){
  const me=snap.game.players.find(p=>p.id===snap.me);
  const item=c.kind==='item',vp=me.faction==='eyrie'&&me.leader!=='builder'?1:c.vp;
  const effect=item?'製作'+RT_ITEM[c.item]+' · 得 '+vp+' 分':c.kind==='oneshot'?'移除所有'+RT_SUIT[c.suit][0]+'空地上的敵方棋子。':RT_TEXT[c.name]||c.text;
  return `<b>${esc(c.name)}</b> ${rtChips([c.suit])}<br><small>${RT_KIND[c.kind]}${c.cost.length?'　費用 '+rtChips(c.cost):''}</small><br><small>${esc(effect)}</small>`;
}
