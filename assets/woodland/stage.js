import * as T from './three.js';
import {actor} from './models.js';
import {camp, board, positions, terrace} from './forest.js';

const $ = id=>document.getElementById(id);
const names=['要塞守衛','王朝槍衛','林間弓手','提燈旅人'];
const colors=['#ff9b5a','#84c7ff','#a0df83','#dab2ff'];
const talents=['揮劍','突刺','拉弓','揮杖'];
const suit={fox:['狐','#f67f39'],bunny:['兔','#ffd35c'],mouse:['鼠','#d0d5ea']};
const pausedIcon='<svg viewBox="0 0 24 24"><path d="M7 4 20 12 7 20Z" fill="currentColor"/></svg>';
const playingIcon=$('pause').innerHTML;
const {sin,cos,PI}=Math;
const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
const smooth=n=>n*n*(3-2*n);
const plane=(x,y,z)=>new T.Vector3(x,y,z);
const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
const meta=await fetch('/assets/woodland/world.json').then(r=>r.json()).catch(()=>null);
try {
  if(!meta)throw new Error('無法讀取派系與地圖');
  init(meta);
} catch(e) {
  console.error(e);
  $('load').textContent='無法啟動 3D 場景。請確認瀏覽器支援 WebGL，並重新整理頁面。';
}

function init({factions,map,river}) {
  const canvas=$('scene');
  const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'high-performance'});
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera(34,1,.2,145);
  const overhead=new T.OrthographicCamera(-12,12,10,-10,.1,100);
  const hemi=new T.HemisphereLight(0xfff2e8,0xffcdb4,1.82);
  const sun=new T.DirectionalLight(0xffedd2,2.31);
  sun.position.set(-5.2,10,5.31);
  sun.castShadow=true;
  sun.shadow.mapSize.set(1536,1536);
  Object.assign(sun.shadow.camera,{left:-11,right:11,top:10,bottom:-10,near:.1,far:36});
  sun.shadow.normalBias=.019;sun.shadow.bias=-.0003;sun.shadow.camera.updateProjectionMatrix();
  const rim=new T.DirectionalLight(0xffce87,1.43);
  rim.position.set(3,4,-5);
  scene.add(sun,hemi,rim);
  scene.background=new T.Color(0xffdaa1);
  const haze=new T.Fog(0xffcd99,15,42);
  const glade=camp(scene), shelf=terrace(glade);
  let land;
  const roster=factions.map((f,i)=>({...f,...actor(scene,i)}));
  const marker=(radius,width,color)=>{
    const ring=new T.Mesh(new T.RingGeometry(radius-width,radius,70), new T.MeshBasicMaterial({color,side:T.DoubleSide}));
    ring.rotation.x=-PI/2;
    scene.add(ring);
    return ring;
  };
  const ring=marker(1.113,.045,0xffe575);
  const inner=marker(1.021,.016,0xffefab);
  const halos=map.map(()=>marker(1.391,.108,0x79ff9b));
  // Soft contact below each actor, even where the sun is obscured by the canopy.
  const shadowCanvas=document.createElement('canvas');
  shadowCanvas.width=shadowCanvas.height=64;
  const ctx=shadowCanvas.getContext('2d'),grad=ctx.createRadialGradient(32,32,2,32,32,32);
  grad.addColorStop(0,'#271009bb');grad.addColorStop(1,'#27100900');
  ctx.fillStyle=grad;ctx.fillRect(0,0,64,64);
  const shadowMat=new T.MeshBasicMaterial({map:new T.CanvasTexture(shadowCanvas),transparent:true,depthWrite:false});
  const shadows=roster.map(()=>{
    const obj=new T.Mesh(new T.PlaneGeometry(2.219,1.44),shadowMat);
    scene.add(obj);obj.rotation.x=-PI/2;return obj;
  });
  const leafGeo=new T.OctahedronGeometry(1);
  function particles(n,colors){
    const obj=new T.InstancedMesh(leafGeo,new T.MeshBasicMaterial(),n);
    for(let k=0;k<n;k++)obj.setColorAt(k,new T.Color(colors[k%colors.length]));
    obj.frustumCulled=false;scene.add(obj);return obj;
  }
  const leaves=particles(51,[0xf1bc36,0xf77a26,0xffcf5a,0xc9551a]);
  const sparks=particles(23,[0xffe257,0xfff2c0,0xff8a2d]);
  const dummy=new T.Object3D();
  const arrow=new T.Mesh(new T.ConeGeometry(.075,.696,6),new T.MeshBasicMaterial({color:0xffe88d}));
  scene.add(arrow);
  const trail=new T.Mesh(new T.RingGeometry(.879,1.021,44,1,.22,2.81),
    new T.MeshBasicMaterial({color:0xfff0a0,side:T.DoubleSide,transparent:true}));
  scene.add(trail);
  let active=0,other=1,view='camp',clock=0,last=0,stopped=false,actionTime=-99;
  let angle=0,drag=null,travel=null,zoom=1,selectedCell=null,cameraActive=camera;
  let portrait=false,width=0,height=0,dirty=true;
  const labels=[],loc=[1,3,12,6],ground=[.014,.204];
  const pos=c=>plane(positions[c][0],ground[1],positions[c][1]);
  function hint(text){$('hint').textContent=text;}
  function button(text,k,kind,color,onClick){
    const el=document.createElement('button');
    el.textContent=text;el.className=kind;
    el.style.setProperty('--color',color);
    el.onclick=onClick;
    $('labels').append(el);
    labels.push({el,k,kind});
    return el;
  }
  function controls(){
    dirty=true;
    $('app').dataset.view=view;
    $('app').style.setProperty('--tone',colors[active]);
    for(const el of document.querySelectorAll('nav button'))el.setAttribute('aria-pressed',String(el.dataset.view===view));
    $('hero').textContent=roster[active].name;
    $('role').textContent=names[active];
    $('prev').disabled=$('next').disabled=!!travel;
    const camping=view==='camp',mapping=view==='map';
    $('desc').textContent=camping?'點角色切換派系，左右拖曳旋轉模型。':mapping?'沿道路自由試走，不扣行動。':'對手 · '+roster[other].name+'　／　動作試演';
    $('primary').textContent=camping?'前往地圖　→':mapping?'交戰試演　→':'再戰一次';
    $('secondary').textContent=camping?'試演'+talents[active]:mapping?(zoom===1?'放大地圖':'返回全圖'):'切換對手';
    $('labels').replaceChildren();labels.length=0;
    if(camping) {
      hint('');
      roster.forEach((f,i)=>{
        const el=button(f.name,i,'name',colors[i],()=>choose(i));
        el.setAttribute('aria-pressed',String(i===active));
      });
    } else if(mapping) {
      const here=loc[active], adj=map[here-1].adj;
      hint(travel?'行進中…':selectedCell?'已抵達 '+here+' 號空地　·　可繼續試走':'點綠圈空地，試走一段路線');
      map.forEach(({id,suit:s})=>{
        const ok=adj.includes(id);
        const el=button(id+' '+suit[s][0],id,'spot',suit[s][1],()=>move(id));
        el.classList.toggle('reachable',ok);
        el.setAttribute('aria-pressed',String(id===here));
        el.setAttribute('aria-label','空地 '+id+' '+suit[s][0]+(ok?'，相鄰':''));
        halos[id-1].visible=ok;
        halos[id-1].position.copy(pos(id));halos[id-1].position.y+=.028;
      });
    }else hint(roster[active].name+'　對決　'+roster[other].name);
  }
  function lineup(i) {
    if(view==='map') {
      const team=loc.map((c,j)=>c===loc[i]?j:-1).filter(j=>j!==-1);
      const v=pos(loc[i]),offset=team.indexOf(i)-(team.length-1)/2;
      if(portrait)v.z-=offset*.65;else v.x+=offset*.65;
      return v;
    }
    if(view==='fight')return plane(i===active?-2.64:2.64,.014,0);
    if(portrait)return plane(i%2?1.59:-1.59,i<2?2.14:.014,i<2?-3.88:3.32);
    return plane((i-1.5)*3.113,.014,i===1||i===2?-.411:.125);
  }
  function resize() {
    dirty=true;
    width=canvas.clientWidth;height=canvas.clientHeight;
    portrait=width/height<.91;
    shelf.visible=portrait&&view==='camp';
    renderer.setPixelRatio(Math.min(1.8,devicePixelRatio,1700/width));
    renderer.setSize(width,height,false);
    camera.aspect=width/height;
    camera.updateProjectionMatrix();
    frameMap();
  }
  function frameMap(){
    const aspect=width/height;
    const head=document.querySelector('nav').getBoundingClientRect().bottom+($('hint').textContent?52:23);
    const foot=document.querySelector('footer').getBoundingClientRect().top;
    const fraction=Math.max(.46,(foot-head)/height);
    const w=Math.max(portrait?15.5:20.8,(portrait?17.59:14.02)*aspect/fraction)/zoom;
    const h=w/aspect;
    Object.assign(overhead,{left:-w/2,right:w/2,top:h/2,bottom:-h/2});
    overhead.updateProjectionMatrix();
    const target=zoom===1?plane(0,0,0):pos(loc[active]);
    const dz=(.5-(head+foot)*.5/height)*h/.848;
    if(portrait)target.x+=dz;else target.z+=dz;
    overhead.position.copy(target).add(plane(portrait?18:0,29,portrait?0:18));
    overhead.lookAt(target);
  }
  function pause(value) {
    stopped=value;dirty=true;
    $('pause').innerHTML=value?pausedIcon:playingIcon;
    $('pause').title=value?'繼續動畫':'暫停動畫';
    $('pause').setAttribute('aria-label',$('pause').title);
  }
  function act() { pause(false);actionTime=clock;angle=0; }
  function choose(i) {
    if(travel)return;
    if(i===active&&view==='camp')return act();
    active=i;angle=0;actionTime=-99;selectedCell=null;
    if(other===active)other=(active+1)%4;
    if(view==='fight')act();
    controls();frameMap();
  }
  function switchTo(mode) {
    if(mode==='map'&&!land)land=board(scene,map,river);
    travel=null;view=mode;angle=0;zoom=1;selectedCell=null;actionTime=-99;
    if(land)land.visible=mode==='map';
    glade.visible=mode!=='map';
    scene.fog=glade.visible?haze:null;
    cameraActive=glade.visible?camera:overhead;
    for(const halo of halos)halo.visible=false;
    if(mode==='fight')act();
    controls();resize();
  }
  function move(id) {
    if(travel)return;
    const from=loc[active];
    if(!map[from-1].adj.includes(id)){
      hint(id===from?'目前在 '+from+' 號空地':'沒有直接道路，請點綠圈空地');
      return;
    }
    pause(false);travel={to:id,from:lineup(active),at:clock};
    controls();
  }
  for(const el of document.querySelectorAll('nav button'))el.onclick=()=>switchTo(el.dataset.view);
  $('prev').onclick=()=>choose((active+3)%4);
  $('next').onclick=()=>choose((active+1)%4);
  $('primary').onclick=()=>view==='fight'?act():switchTo(view==='camp'?'map':'fight');
  $('secondary').onclick=()=>{
    if(view==='camp')return act();
    if(view==='map'){zoom=zoom===1?1.48:1;controls();frameMap();return;}
    do other=(other+1)%4;while(other===active);
    act();controls();
  };
  $('pause').onclick=()=>pause(!stopped);
  $('reset').onclick=()=>{loc.splice(0,4,1,3,12,6);active=0;other=1;pause(false);switchTo(view);};
  const ray=new T.Raycaster(),floor=new T.Plane(plane(0,1,0),-.2);
  function pick(e) {
    ray.setFromCamera(new T.Vector2(2*e.clientX/width-1,1-2*e.clientY/height),cameraActive);
    const hit=ray.intersectObjects(roster.filter(f=>f.root.visible).map(f=>f.root),true)[0];
    if(hit){
      let obj=hit.object;
      while(obj.parent!==scene)obj=obj.parent;
      return {actor:roster.findIndex(f=>f.root===obj)};
    }
    if(view==='map'){
      const p=ray.ray.intersectPlane(floor,plane(0,0,0));
      return {cell:map.find(c=>pos(c.id).distanceTo(p)<1.55)?.id};
    }
    return {};
  }
  canvas.onpointerdown=e=>{
    if(!e.isPrimary||e.button!==0)return;
    const hit=pick(e);
    if(view==='map'&&hit.actor!=null)choose(hit.actor);
    drag={x:e.clientX,y:e.clientY,angle,hit,id:e.pointerId};
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!drag||e.pointerId!==drag.id)return;
    if(view==='camp') {
      if(drag.hit.actor!=null&&drag.hit.actor!==active)choose(drag.hit.actor);
      dirty=true;angle=drag.angle+(e.clientX-drag.x)*.016;
    }
  };
  canvas.onpointerup=e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const {hit,x,y}=drag;drag=null;
    if(view==='map') {
      const target=pick(e);
      if(target.cell)move(target.cell);
      else if(hit.actor!=null&&target.actor!=null&&hit.actor!==target.actor)move(loc[target.actor]);
    } else if(Math.hypot(e.clientX-x,e.clientY-y)<7) {
      if(view==='camp'&&hit.actor!=null)choose(hit.actor);
      if(view==='fight')act();
    }
  };
  canvas.onpointercancel=()=>{drag=null;};
  window.addEventListener('keydown',e=>{
    if(e.key==='ArrowLeft')$('prev').click();
    if(e.key==='ArrowRight')$('next').click();
    if(e.key==='Escape')switchTo('camp');
  });
  function projectLabels(){
    for(const {k,el,kind} of labels){
      const v=kind==='name'?roster[k].root.position.clone():pos(k);
      if(kind==='spot') {
        if(portrait)v.x+=.793;else v.z+=.793;
      }
      v.project(cameraActive);
      el.style.left=(v.x+1)*width*.5+'px';
      el.style.top=(1-v.y)*height*.5+(kind==='name'?(portrait?4:12):0)+'px';
    }
  }
  function animate(t){
    const fighting=view==='fight',mapping=view==='map',dt=clock-actionTime;
    const run=reduce?0:1;
    const hit=clamp((dt-.724)/.494,0,1), recoil=sin(hit*PI);
    const dash=smooth(clamp((dt-.21)*2.04,0,1))-smooth(clamp((dt-1.2)*1.86,0,1));
    const swing=sin(PI*clamp((dt-.359)*1.37,0,1));
    const ranged=active===2||active===3;
    const focus=fighting?dash*run:0;
    const bob=.067*sin(t*.67)*run;
    if(!mapping){
      const distance=portrait?(fighting?Math.max(12.08,15.84/camera.aspect):Math.max(23.93,11.56/camera.aspect)):
        fighting?Math.max(12.48,16.23/camera.aspect):Math.max(height<550?12.09:11.31,23.43/camera.aspect);
      const center=portrait&&!fighting?2.283:(fighting?1.934:1.612);
      const pitch=portrait&&!fighting?.499:.142;
      const offset=fighting?1.06+focus*.566:.24*sin(t*.308)*run;
      const dist=distance*(1-.068*focus);
      const aim=focus*(ranged?.31:1.411);
      camera.position.set(offset+aim,center+dist*sin(pitch)+bob,dist*cos(pitch));
      camera.lookAt(aim+.06*recoil*run,center+.08*focus,0);
      haze.near=dist+(portrait&&!fighting?3.7:1.52);
      haze.far=haze.near+22;
      camera.updateMatrixWorld();
    }else overhead.updateMatrixWorld();
    const walk=travel?clamp((clock-travel.at)/(reduce?.16:1.16),0,1):0;
    for(let i=0;i<4;i++){
      const f=roster[i],r=f.root,chosen=i===active;
      shadows[i].visible=r.visible=!fighting||chosen||i===other;
      if(!r.visible)continue;
      const v=lineup(i),size=mapping?.554:portrait&&view==='camp'?.87:1;
      let spin=(portrait?(i%2?-.27:.27):(1.5-i)*.179)+(chosen?angle:0);
      if(mapping)spin=(portrait?PI/2:0)+.303;
      let step=0;
      if(travel&&chosen) {
        const end=pos(travel.to);
        v.lerpVectors(travel.from,end,smooth(walk));
        spin=Math.atan2(end.x-travel.from.x,end.z-travel.from.z);
        step=1;v.y+=.102*sin(walk*PI);
      }
      if(fighting){
        spin=chosen?1.14:-1.17;
        if(chosen){
          v.x+=(ranged?.64:(active===1?2.48:2.82))*dash;
          step=Number(dt>.23&&dt<.62||dt>1.22&&dt<1.67);
          v.y+=.28*sin(PI*clamp((dt-.32)*2.314,0,1));
        } else {v.x+=recoil*.426;v.y+=.384*recoil;}
      }else if(chosen&&!mapping){v.y+=.235*swing;spin+=swing*.47;}
      r.position.copy(v);r.rotation.y=spin;r.scale.setScalar(size);
      shadows[i].position.set(v.x,(shelf.visible&&i<2?2.14:ground[Number(mapping)])+.014,v.z);
      shadows[i].scale.setScalar(size);
      f.pose(t,step,chosen?swing:0,fighting&&!chosen?recoil:0);
    }
    if(travel&&walk===1) {
      selectedCell=loc[active]=travel.to;travel=null;controls();frameMap();
    }
    for(const circle of [inner,ring]) {
      circle.visible=!fighting;
      circle.position.copy(roster[active].root.position);
      circle.position.y=(shelf.visible&&active<2?2.14:ground[Number(mapping)])+.034;
      circle.scale.setScalar((mapping?.85:1)+.023*sin(t*3)*run);
    }
    const launch=clamp((dt-.441)/.318,0,1);
    arrow.visible=fighting&&ranged&&launch>0&&launch<1;
    arrow.position.set(-1.32+3.59*launch,1.63+.399*sin(launch*PI),0);
    arrow.rotation.z=-PI/2;
    trail.visible=!mapping&&!ranged&&swing>.44;
    trail.position.copy(roster[active].root.position);
    trail.position.x+=fighting?1.59:0;trail.position.y+=1.6;trail.position.z+=.68;
    trail.rotation.z=-dt*5;trail.material.opacity=swing;
    sparks.visible=fighting&&hit>0&&hit<1;
    if(sparks.visible){
      for(let j=0;j<23;j++){
        const a=j*2.399,r=hit*(2+j%4*.24),s=(1-hit)*.174;
        dummy.position.set(1.935+r*cos(a),1.664+r*sin(a)-hit*hit, (j%5)*.13);
        dummy.scale.set(s*1.94,s*.37,s*.59);
        dummy.rotation.set(0,0,a);dummy.updateMatrix();sparks.setMatrixAt(j,dummy.matrix);
      }
      sparks.instanceMatrix.needsUpdate=true;
    }
    leaves.visible=!mapping;
    if(!mapping) {
      for(let j=0;j<51;j++){
        const a=j*123.3+t;
        dummy.position.set(sin(j*75.18)*9+sin(a*.69),7.52-(j*14.7+t*(.47+j%4*.11))%7.5,cos(j*3.91)*5.74-2.34);
        dummy.scale.set(.101,.044,.021);
        dummy.rotation.set(a*.81,a*.4,a*.87);dummy.updateMatrix();leaves.setMatrixAt(j,dummy.matrix);
      }
      leaves.instanceMatrix.needsUpdate=true;
    }
    renderer.render(scene,cameraActive);projectLabels();
  }
  // Stop continuous rendering when paused. Keep input and resize responsive.
  function frame(ms) {
    if(!stopped)clock+=Math.min(.092,(ms-last)*.001);
    last=ms;
    if(!stopped||dirty){ animate(clock);dirty=false; }
    requestAnimationFrame(frame);
  }
  window.addEventListener('resize',resize);
  switchTo('camp');if(reduce)pause(true);animate(0);$('load').hidden=true;
  requestAnimationFrame(frame);
}
