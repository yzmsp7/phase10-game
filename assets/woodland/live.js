import {dice} from './dice.js';
import * as T from './three.js';
import {actor,box,cone,stick,group,bake} from './models.js';
import {board,castle} from './forest.js';

const order=['marquise','eyrie','alliance','vagabond'];
const colors=[0xe66220,0x3577ba,0x489639,0x8e51bf];
// The roof colours mirror the map signs, visible even from overhead.
function catBuilding(p,kind) {
  const beam=0x723b27, linen=0xffefca;
  if(kind==='recruiter'){
    // Red-and-cream canvas pavilion and raised standard.
    cone(p,linen,0,.47,0,.79,.94,.87,8);
    cone(p,0xd83634,0,1.26,0,.99,.82,0,8);
    for(let i=0;i<4;i++){
      const stripe=group(p);
      stripe.rotation.y=i*Math.PI/2;
      box(stripe,linen,0,1.26,.48,.21,1.23,.05).rotation.x=-.88;
      box(stripe,0xab2f2b,0,.45,.7,.25,.88,.09);
    }
    box(p,0x402634,0,.39,.736,.44,.78,.12);
    stick(p,beam,[0,1.46,0],[0,2.63,0],.065);
    box(p,0xff473b,.49,2.28,0,.93,.59,.13);
    box(p,linen,.47,2.29,.08,.28,.28,.08,.76);
    return;
  }
  const mill=kind==='sawmill';
  box(p,mill?0xb86b35:0x995040,0,.52,0,1.42,1.04,1.19);
  for(const side of [-1,1]){
    box(p,beam,.65*side,.54,.615,.13,1.08,.1);
    box(p,mill?0xffb329:0x238e94,.43*side,1.28,0,1.08,.16,1.58,-side*.52);
    box(p,mill?0xffdf78:0x82e7d3,.43*side,1.29,.79,1.12,.2,.07,-side*.52);
  }
  if(mill){
    // Circular blade and log pile.
    const saw=group(p,0,.89,.79);
    saw.rotation.x=-.38;
    for(let i=0;i<5;i++)box(saw,0xcad8d6,0,0,0,.24,1.28,.11,i*Math.PI/5);
    stick(saw,0xf4f6ec,[0,0,0],[0,0,.13],.51,.51,12);
    stick(saw,beam,[0,0,.13],[0,0,.2],.15);
    for(const [x,y] of [[.56,.18],[.92,.18],[.74,.49]]){
      stick(p,beam,[x,y,-.39],[x,y,.92],.185);
      stick(p,0xffda8a,[x,y,.92],[x,y,.97],.15);
    }
  }else{
    // Stepped brick chimney, lit furnace and hanging hammer.
    box(p,0x763e2f,.42,1.64,-.22,.46,1.16,.51);
    box(p,0xe29c6d,.42,2.21,-.22,.59,.23,.62);
    box(p,0x3d2929,.42,2.33,-.22,.33,.05,.33);
    box(p,0x45242a,0,.42,.646,.89,.84,.13);
    box(p,0xff692c,0,.33,.722,.66,.57,.07);
    cone(p,0xffea73,0,.29,.8,.27,.5);
    box(p,beam,-.28,1.35,.91,.14,1.22,.14,-.62);
    box(p,0xdcebea,.04,1.78,.91,.86,.37,.32,-.62);
  }
}

function building(kind) {
  const p=new T.Group();
  if(kind==='keep') castle(p,0,0,colors[0]);
  else if(kind==='ruin') {
    for(let i=0;i<3;i++) box(p,0x8c8276,i*.42-.42,.4,0,.37,1.6-i*.41,.55,.15);
  } else if(kind==='wood') {
    for(let i=0;i<3;i++) {
      const y=i===2?.54:.21, z=i===2?0:i*.46-.23;
      stick(p,0x82422a,[-.61,y,z],[.61,y,z],.24);
      stick(p,0xffce80,[.61,y,z],[.65,y,z],.19);
    }
  } else if(kind==='sympathy') {
    stick(p,0x5d3824,[0,0,0],[0,1.85,0],.08);
    box(p,colors[2],.5,1.35,0,1.14,.84,.1);
    box(p,0xfff0bf,.5,1.35,.07,.38,.38,.05,.74);
  } else if(['sawmill','workshop','recruiter'].includes(kind)){
    catBuilding(p,kind);
  } else {
    const roof=kind==='roost'?colors[1]:colors[2];
    box(p,0xf7ddaa,0,.51,0,1.31,1.02,1.21);
    box(p,0x603727,0,.38,.62,.41,.73,.11);
    cone(p,roof,0,1.28,0,1.18,.84,0,4).rotation.y=Math.PI/4;
    for(const side of [-1,1]){
      box(p,0x724227,side*.59,.53,.62,.104,1,.09);
      box(p,0xffc156,side*.39,.61,.628,.16,.21,.06);
    }
    if(kind==='roost'){
      for(let i=0;i<7;i++)box(p,0x875732,0,.83,0,1.75,.19,.28).rotation.y=i*.47;
      for(const side of [-1,1])box(p,0xd5ecff,side*.35,1.59,.28,.22,.8,.11,-side*.85);
    }
    if(kind==='base') for(const side of [-1,1]) {
      stick(p,0x7f4628,[side*.91,0,.61],[side*.91,1.66,.61],.082);
      box(p,0x83be60,side*.91,1.33,.61,.42,.59,.12);
    }
  }
  bake(p,true);
  return p;
}

export function createTable(D,onLost) {
  const layout=RootLayout, {width:w,height:h,pitch}=layout;
  const renderer=new T.WebGLRenderer({antialias:true,alpha:false,powerPreference:'low-power'});
  const canvas=renderer.domElement;
  canvas.setAttribute('aria-hidden','true');
  canvas.addEventListener('webglcontextlost',onLost);
  const world=new T.Scene(), camera=new T.OrthographicCamera(-w/2,w/2,h/2,-h/2,.1,90);
  camera.position.set(0,32*pitch,32*Math.sqrt(1-pitch*pitch)); camera.lookAt(0,0,0);
  world.background=new T.Color(0x938744);
  const sun=new T.DirectionalLight(0xffedd2,2.2);
  sun.position.set(-5,10,5); sun.castShadow=true;
  Object.assign(sun.shadow.camera,{left:-14,right:14,top:12,bottom:-12,near:.1,far:36});
  sun.shadow.camera.updateProjectionMatrix(); sun.shadow.normalBias=.025;
  sun.shadow.mapSize.set(1024,1024);
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.autoUpdate=false;
  renderer.shadowMap.needsUpdate=true;
  const rim=new T.DirectionalLight(0xffd39b,1.3); rim.position.set(3,4,-5);
  world.add(sun,rim,new T.HemisphereLight(0xfff2e8,0xffcdb4,1.83));
  board(world,D.map.slice(1),D.river,true);
  const layer=group(world), templates=new T.Group(), props=new Map();
  const figures=order.map((_,i)=>actor(templates,i));
  figures.forEach(f=>f.pose(0));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let prev=[],lastBattle=null,frame=0,signature='',width=0,previousProps=new Map();
  let lastRoll, rolling=null, tasks=[],start=0,idle=[],yaw=0;
  const roller=dice();
  const river=new T.CatmullRomCurve3([[.43,-14],...D.river.map(c=>layout.cells[c]),[-3,3.87],[-14,7.06]].map(([x,z])=>new T.Vector3(x,.047,z)));
  const ripples=Array.from({length:22},()=>box(world,0xaceede,0,0,0,.21,.012,.042));
  const leaves=Array.from({length:26},(_,i)=>box(world,[0xffb526,0xe46f2a,0xf6cc4c][i%3],0,0,0,.17,.029,.092));
  for(const mesh of [...leaves,...ripples]) mesh.visible=!reduced.matches;
  const draw=()=>{
    renderer.render(world,camera);
    if(rolling){
      const t=Math.max(0,(performance.now()-rolling.at)/1850);
      if(t<1)roller.draw(renderer,t,rolling.values);else rolling=null;
    }
  };
  let viewKey='';
  function view({angle,zoom,x,y}){
    const key=[angle,zoom,x,y].join('/');
    if(viewKey===key)return;
    viewKey=key;
    yaw=angle;
    const ca=Math.cos(angle),sa=Math.sin(angle);
    const X=-x*w/(100*zoom), Z=-y*h/(100*zoom*pitch);
    const target=new T.Vector3(X*ca+Z*sa,0,Z*ca-X*sa);
    const r=32*Math.sqrt(1-pitch*pitch);
    camera.position.copy(target).add(new T.Vector3(sa*r,32*pitch,ca*r));
    camera.lookAt(target);camera.zoom=zoom;camera.updateProjectionMatrix();
    for(const entry of idle)entry.root.rotation.y=angle+.27;
    draw();
  }
  let lastFrame=0,idleInterval=100,prevTick=0;
  function tick(time){
    frame=0;
    const t=Math.min(1,Math.max(0,(time-start)/830)), seconds=time/1000;
    if(!reduced.matches&&!document.hidden) frame=requestAnimationFrame(tick);
    // Reduce idle work when the GPU is already falling behind.
    if(prevTick&&time-prevTick>95)idleInterval=550;
    prevTick=time;
    if(document.hidden||time-lastFrame<(tasks.length||rolling?30:idleInterval))return;
    lastFrame=time;
    if(!reduced.matches){
      for(const {pose,win} of idle) pose(seconds,0,0,0,win);
      leaves.forEach((leaf,i)=>{
        const k=(i*.618+seconds*.132)%1;
        leaf.position.set(23*Math.sin(i*17)*.48+1.2*k+Math.sin(i+seconds*1.9)*.48,5.2-5.3*k,8*Math.cos(i*11)+Math.cos(seconds*1.36+i)*.7);
        leaf.rotation.set(i+seconds*1.8,seconds*1.3,i+seconds*2.3);
      });
      ripples.forEach((o,i)=>river.getPoint((i/22+seconds*.026)%1,o.position));
    }
    tasks.forEach(fn=>fn(t));
    if(t===1&&tasks.length){tasks=[];renderer.shadowMap.needsUpdate=true;}
    draw();
  }
  function restart(){
    if(!frame && !document.hidden && !reduced.matches)frame=requestAnimationFrame(tick);
    if(reduced.matches){cancelAnimationFrame(frame);frame=0;tasks.forEach(fn=>fn(1));tasks=[];rolling=null;draw();}
  }
  document.addEventListener('visibilitychange',restart);
  reduced.addEventListener('change',restart);
  const resize=new ResizeObserver(()=>{
    const size=Math.max(480,Math.min(1550,Math.ceil(canvas.clientWidth*devicePixelRatio)));
    if(width===size||!canvas.isConnected) return;
    width=size; renderer.setSize(width,Math.round(width*h/w),false); draw();
  });
  resize.observe(canvas);
  function update(g) {
    const sig=JSON.stringify([g.board,g.ruins,g.players.map(q=>q.loc),g.battle,g.lastRoll,g.status]);
    if(sig===signature) return;
    const freshRoll=signature && g.lastRoll && lastRoll!==g.lastRoll.id;
    if(freshRoll&&!reduced.matches)rolling={values:g.lastRoll.dice,at:performance.now()};
    lastRoll=g.lastRoll?.id;
    const initialized=!!signature;
    signature=sig; idle=[];
    layer.clear();
    figures.forEach(f=>{templates.add(f.root);f.pose(0);});
    const now=[], animated=[], nextProps=new Map();
    function addAt(point,units) {
      units.forEach(({id,index,n},i)=>{
        const x=point[0]+(i-(units.length-1)/2)*(units.length>2?.63:1.02);
        now.push({point,id,index,n,x,z:point[1]+.47,scale:units.length>2?.42:.55});
      });
    }
    for(const {id:c} of D.map.slice(1)) {
      const cell=g.board[c], pt=layout.cells[c];
      // The label counts every log. One stack per clearing keeps the road clear.
      const kinds=[...cell.buildings.map(b=>b.type),...new Set(cell.tokens.map(b=>b.type))];
      if(g.ruins.includes(c)) kinds.push('ruin');
      kinds.forEach((kind,i,list)=>{
        if(!props.has(kind)) props.set(kind,building(kind));
        const model=props.get(kind).clone();
        const size=Math.min(.58,1.58/list.length);
        const x=list.length===1?.84:(i-(list.length-1)/2)*Math.min(1.71,2.31/(list.length-1));
        model.scale.setScalar(size*(kind==='wood'?.78:1));
        model.position.set(pt[0]+x,.19,pt[1]-.97+.49*Math.abs(x));
        model.rotation.y=-.32*x;
        const propKey=c+'-'+kind+'-'+kinds.slice(0,i).filter(x=>x===kind).length;
        nextProps.set(propKey,model);layer.add(model);
        if(initialized && !previousProps.has(propKey)){
          const scale=model.scale.x;
          animated.push(t=>{model.scale.setScalar(scale*(1-(1-t)**3+.15*Math.sin(Math.PI*t)));});
        }
      });
      addAt(pt,g.players.map(q=>({id:q.id,index:order.indexOf(q.faction),n:cell.warriors[q.id]||Number(q.loc?.clearing===c)})).filter(u=>u.n));
    }
    for(const q of g.players) if(q.loc?.forest) addAt(layout.forests[q.loc.forest],[{id:q.id,index:3,n:1}]);
    const count=(list,u)=>list.find(a=>a.point===u.point && a.id===u.id)?.n||0;
    for(const [k,model] of previousProps)if(!nextProps.has(k)){
      const scale=model.scale.x;layer.add(model);
      animated.push(t=>{model.rotation.z=1.33*t;model.scale.setScalar(scale*(1-t*t));if(t===1)model.removeFromParent();});
    }
    previousProps=nextProps;
    const combat=g.battle||(freshRoll?g.lastRoll:lastBattle);
    const fresh=g.battle && (!lastBattle||lastBattle.roll!==g.battle.roll);
    const moving=new Set(), departures=new Set();
    const orderNow=now.slice().sort((a,b)=>Number(b.point===layout.cells[combat?.clearing]||b.n>count(prev,b))-Number(a.point===layout.cells[combat?.clearing]||a.n>count(prev,a)));
    for(const u of orderNow) {
      const plus=u.n-count(prev,u);
      const from=plus>0 && prev.find(a=>a.id===u.id&&a.n-count(now,a)===plus);
      if(from)departures.add(from);
      const fight=combat && (fresh||freshRoll||!g.battle) && layout.cells[combat.clearing]===u.point &&
        (u.id===combat.attacker||u.id===combat.defender);
      const model=figures[u.index];
      const play=!reduced.matches && (from||fight) && !moving.has(u.id);
      const live=!moving.has(u.id);
      const root=live?model.root:model.root.clone();
      if(live){moving.add(u.id);idle.push({...model,win:g.winners?.includes(u.id)});}

      layer.add(root);
      root.scale.setScalar(u.scale);
      root.position.set(u.x,.2,u.z); root.rotation.y=yaw+.27;
      if(play) {
        const strike=combat?.attacker===u.id;
        animated.push(t=>{
          const arc=Math.sin(Math.PI*t), k=t*t*(3-2*t);
          if(from) {
            root.position.set(from.x+(u.x-from.x)*k,.2+arc*.29,from.z+(u.z-from.z)*k);
            root.rotation.y=Math.atan2(u.x-from.x,u.z-from.z);
          } else {
            root.rotation.y=yaw+(strike?1:-1)*1.07;
            root.position.x=u.x+(strike?.32:.18)*arc;
          }
          model.pose(t*1.28,from?1:0,fight&&strike?arc:0,fight&&!strike?arc:0);
          if(t===1){root.rotation.y=yaw+.27;model.pose(0);}
        });
      }
    }
    for(const old of prev) {
      const lost=old.n-count(now,old);
      if(lost<=0 || departures.has(old))continue;
      const hit=figures[old.index].root.clone();
      hit.position.set(old.x,.2,old.z);hit.scale.setScalar(old.scale);layer.add(hit);
      animated.push(t=>{
        const k=Math.max(0,t*2-1);
        hit.position.y=.2+Math.sin(k*Math.PI)*.38;
        hit.rotation.z=k*1.65;hit.scale.setScalar(old.scale*(1-k));
        if(t===1)hit.removeFromParent();
      });
    }
    lastBattle=g.battle;prev=now;
    renderer.shadowMap.needsUpdate=true;
    tasks=animated;start=performance.now();restart();
    if(width>0){tasks.forEach(fn=>fn(0));draw();}
  }
  function dispose() {
    document.removeEventListener('visibilitychange',restart);
    reduced.removeEventListener('change',restart);
    cancelAnimationFrame(frame); resize.disconnect();roller.dispose();
    canvas.removeEventListener('webglcontextlost',onLost);
    const resources=new Set();
    for(const node of [world,templates,...props.values()]) node.traverse(o=>{
      if(o.isMesh) {resources.add(o.geometry);resources.add(o.material);}
    });
    resources.forEach(x=>x.dispose());
    sun.shadow.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }
  return {canvas,update,view,dispose};
}
