// The same orthographic transform drives the 3D camera, SVG and keyboard buttons.
const RootControls=(()=>{
  const L=RootLayout, clamp=(n,l,h)=>Math.max(l,Math.min(h,n));
  let map, camera, state, timer;
  const neutral=()=>({zoom:1,angle:0,x:0,y:0});
  state=neutral();
  const coords=key=>key[0]==='c'?L.cells[+key.slice(1)]:L.forests[+key.slice(1)];
  function paint(){
    if(!map) return;
    const {angle,zoom,x,y}=state, cos=Math.cos(angle),sin=Math.sin(angle);
    for(const el of map.querySelectorAll('[data-spot]')){
      const [a,b]=coords(el.dataset.spot);
      const left=50+x+100*zoom*(a*cos-b*sin)/L.width;
      const top=50+y+100*zoom*(a*sin+b*cos)*L.pitch/L.height;
      el.style.left=left+'%';el.style.top=top+'%';
      el.style.visibility=left<-3||left>103||top<-4||top>104?'hidden':'';
    }
    map.style.setProperty('--zoom',Math.min(zoom,1.35));
    const W=map.clientWidth,H=map.clientHeight;
    if(W&&H) map.style.setProperty('--projection',`translate(${x}%,${y}%) matrix(${zoom*cos},${zoom*sin*L.pitch},${-zoom*sin/L.pitch},${zoom*cos},0,0)`);
    camera?.view(state);
  }
  function zoomAt(scale,dx=0,dy=0){
    const z=clamp(state.zoom*scale,.72,2.65);
    state.x=dx+(state.x-dx)*z/state.zoom;
    state.y=dy+(state.y-dy)*z/state.zoom;
    state.zoom=z;
  }
  function constrain(){
    const limit=50*state.zoom-10;
    state.x=clamp(state.x,-limit,limit);state.y=clamp(state.y,-limit,limit);paint();
  }
  function command(k){
    clearTimeout(timer);
    if(k==='reset')state=neutral();
    if(k==='out'||k==='in')zoomAt(k==='in'?1.22:1/1.22);
    if(k==='left'||k==='right')state.angle+=(k==='left'?-1:1)*Math.PI/12;
    constrain();
  }
  function spotlight(c){
    if(!map||matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    clearTimeout(timer);
    const [a,b]=L.cells[c], old={...state}, target={zoom:1.65,angle:0,x:-165*a/L.width,y:-165*b*L.pitch/L.height};
    let start=performance.now();
    function tick(){
      const t=(performance.now()-start)/1650;
      if(t>=1){state=old;paint();return;}
      const k=.5-.5*Math.cos(Math.PI*Math.min(1,t*4,(1-t)*4));
      for(const key of Object.keys(old)) state[key]=old[key]+(target[key]-old[key])*k;
      paint();timer=setTimeout(tick,32);
    }
    tick();
  }
  function attach(el,scene,routes,choose){
    map=el;camera=scene;paint();
    if(map.dataset.bound) return;
    map.dataset.bound='true';
    const pointers=new Map();
    let drag, pinch, moved=false;
    const pair=()=>{
      const [a,b]=[...pointers.values()];
      return {len:Math.max(1,Math.hypot(b.x-a.x,b.y-a.y)),angle:Math.atan2(b.y-a.y,b.x-a.x),x:(a.x+b.x)/2,y:(a.y+b.y)/2};
    };
    const stop=()=>{
      el.querySelectorAll('.wt-drop,.wt-grab').forEach(n=>n.classList.remove('wt-drop','wt-grab'));
      el.querySelector('.wt-drag')?.remove();
      drag=null;
    };
    const point=e=>({x:e.clientX,y:e.clientY});
    const spot=e=>document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-spot]')?.dataset.spot;
    el.onpointerdown=e=>{
      if(e.button!==0)return;
      clearTimeout(timer);
      pointers.set(e.pointerId,point(e));
      const button=e.target.closest('[data-spot]');
      (button||el).setPointerCapture(e.pointerId);
      if(pointers.size===1){
        moved=false;
        drag={...point(e),button,paths:routes(button?.dataset.spot)};
      } else {stop();moved=true;pinch=pair();}
    };
    el.onpointermove=e=>{
      if(!pointers.has(e.pointerId))return;
      pointers.set(e.pointerId,point(e));
      const rect=el.getBoundingClientRect();
      if(pointers.size===2){
        const p=pair();
        zoomAt(p.len/pinch.len,100*(p.x-rect.left)/rect.width-50,100*(p.y-rect.top)/rect.height-50);
        state.angle+=pinch.angle-p.angle;
        state.x+=100*(p.x-pinch.x)/rect.width;state.y+=100*(p.y-pinch.y)/rect.height;
        pinch=p;constrain();return;
      }
      if(!drag) return;
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
      if(!moved&&Math.hypot(dx,dy)<7)return;
      moved=true;
      if(drag.paths.size){
        if(!drag.ghost){
          drag.ghost=document.createElement('div');drag.ghost.className='wt-drag';
          drag.ghost.innerHTML=RootArt.face(snap.game.players.find(p=>p.id===snap.me).faction);
          el.append(drag.ghost); drag.button.classList.add('wt-grab');
          for(const n of el.querySelectorAll('[data-spot]')) if(drag.paths.has(n.dataset.spot))n.classList.add('wt-drop');
        }
        Object.assign(drag.ghost.style,{left:e.clientX-rect.left+'px',top:e.clientY-rect.top+'px'});
      } else {
        state.x+=100*dx/rect.width;state.y+=100*dy/rect.height;
        Object.assign(drag,point(e));constrain();
      }
    };
    el.onpointerup=el.onpointercancel=e=>{
      pointers.delete(e.pointerId);
      const path=moved&&e.type==='pointerup'&&drag?.paths.get(spot(e));
      stop();
      if(path)choose(path);
    };
    el.addEventListener('click',e=>{if(moved&&e.detail){e.preventDefault();e.stopPropagation();moved=false;}},true);
    el.addEventListener('wheel',e=>{
      if(!e.ctrlKey && !e.shiftKey && state.zoom===1) return;
      e.preventDefault();clearTimeout(timer);
      const rect=el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY*.002),100*(e.clientX-rect.left)/rect.width-50,100*(e.clientY-rect.top)/rect.height-50);
      constrain();
    },{passive:false});
  }
  function clear(){clearTimeout(timer);state=neutral();map=camera=null;}
  return {command,attach,clear,spotlight};
})();
