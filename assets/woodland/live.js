import * as T from './three.js';
import {actor,box,cone,stick,group,bake} from './models.js';
import {board,castle} from './forest.js';

const order=['marquise','eyrie','alliance','vagabond'];
const colors=[0xe66220,0x3577ba,0x489639,0x8e51bf];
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
  } else {
    const roof=kind==='roost'?colors[1]:kind==='base'?colors[2]:colors[0];
    box(p,0xf7ddaa,0,.51,0,1.31,1.02,1.21);
    box(p,0x603727,0,.38,.62,.41,.73,.11);
    cone(p,roof,0,1.28,0,1.18,.84,0,4).rotation.y=Math.PI/4;
    if(kind==='workshop') box(p,0x763e2f,.45,1.43,0,.32,1,.37);
    if(kind==='sawmill') for(const r of [.79,-.79]) box(p,0x89482e,0,1.03,.84,.18,1.88,.16,r);
    if(kind==='recruiter') box(p,0xe85624,0,1.98,0,.12,1.1,.1);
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
  const rim=new T.DirectionalLight(0xffd39b,1.3); rim.position.set(3,4,-5);
  world.add(sun,rim,new T.HemisphereLight(0xfff2e8,0xffcdb4,1.83));
  board(world,D.map.slice(1),D.river,true);
  const layer=group(world), templates=new T.Group(), props=new Map();
  const figures=order.map((_,i)=>actor(templates,i));
  figures.forEach(f=>f.pose(0));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let prev=[],lastBattle=null,frame=0,signature='',width=0;
  const draw=()=>renderer.render(world,camera);
  const resize=new ResizeObserver(()=>{
    const size=Math.max(480,Math.min(1550,Math.ceil(canvas.clientWidth*devicePixelRatio)));
    if(width===size) return;
    width=size; renderer.setSize(width,Math.round(width*h/w),false); draw();
  });
  resize.observe(canvas);
  function update(g) {
    const sig=JSON.stringify([g.board,g.ruins,g.players.map(q=>q.loc),g.battle]);
    if(sig===signature) return;
    signature=sig;
    cancelAnimationFrame(frame);
    layer.clear();
    figures.forEach(f=>{templates.add(f.root);f.pose(0);});
    const now=[], animated=[];
    function addAt(point,units) {
      units.forEach(({id,index,n},i)=>{
        const x=point[0]+(i-(units.length-1)/2)*(units.length>2?.63:1.02);
        now.push({point,id,index,n,x,z:point[1]+.47,scale:units.length>2?.42:.55});
      });
    }
    for(const {id:c} of D.map.slice(1)) {
      const cell=g.board[c], pt=layout.cells[c];
      const kinds=[...cell.buildings,...cell.tokens].map(b=>b.type);
      if(g.ruins.includes(c)) kinds.push('ruin');
      uniqueProps(kinds).forEach((kind,i,list)=>{
        if(!props.has(kind)) props.set(kind,building(kind));
        const model=props.get(kind).clone();
        model.scale.setScalar(kind==='keep'?.57:.47);
        model.position.set(pt[0]+(list.length===1?.78:.36)+(i-(list.length-1)/2)*.75,.19,pt[1]-.49);
        model.rotation.y=-.42;
        layer.add(model);
      });
      addAt(pt,g.players.map(q=>({id:q.id,index:order.indexOf(q.faction),n:cell.warriors[q.id]||Number(q.loc?.clearing===c)})).filter(u=>u.n));
    }
    for(const q of g.players) if(q.loc?.forest) addAt(layout.forests[q.loc.forest],[{id:q.id,index:3,n:1}]);
    const count=(list,u)=>list.find(a=>a.point===u.point && a.id===u.id)?.n||0;
    const combat=g.battle||lastBattle;
    const fresh=g.battle && (!lastBattle||lastBattle.roll!==g.battle.roll);
    const moving=new Set();
    for(const u of now) {
      const plus=u.n-count(prev,u);
      const from=plus>0 && prev.find(a=>a.id===u.id&&a.n-count(now,a)===plus);
      const fight=combat && (fresh||!g.battle) && layout.cells[combat.clearing]===u.point &&
        (u.id===combat.attacker||u.id===combat.defender);
      const model=figures[u.index];
      const play=!reduced.matches && (from||fight) && !moving.has(u.id);
      const root=play?model.root:model.root.clone();
      layer.add(root);
      root.scale.setScalar(u.scale);
      root.position.set(u.x,.2,u.z); root.rotation.y=.27;
      if(play) {
        moving.add(u.id);
        const strike=combat?.attacker===u.id;
        animated.push(t=>{
          const arc=Math.sin(Math.PI*t), k=t*t*(3-2*t);
          if(from) {
            root.position.set(from.x+(u.x-from.x)*k,.2+arc*.29,from.z+(u.z-from.z)*k);
            root.rotation.y=Math.atan2(u.x-from.x,u.z-from.z);
          } else root.rotation.y=(strike?1:-1)*1.07;
          model.pose(t*1.28,from?1:0,fight&&strike?arc:0,fight&&!strike?arc:0);
          if(t===1){root.rotation.y=.27;model.pose(0);}
        });
      }
    }
    lastBattle=g.battle; prev=now;
    const start=performance.now();
    function tick(time) {
      const t=Math.min(1,(time-start)/740);
      animated.forEach(fn=>fn(t)); draw();
      if(t<1&&animated.length) frame=requestAnimationFrame(tick);
    }
    tick(start);
  }
  function dispose() {
    cancelAnimationFrame(frame); resize.disconnect();
    canvas.removeEventListener('webglcontextlost',onLost);
    const resources=new Set();
    for(const node of [world,templates,...props.values()]) node.traverse(o=>{
      if(o.isMesh) {resources.add(o.geometry);resources.add(o.material);}
    });
    resources.forEach(x=>x.dispose());
    sun.shadow.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }
  return {canvas,update,dispose};
}
function uniqueProps(kinds) { return [...new Set(kinds)]; }
