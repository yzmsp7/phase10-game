// The board is an orthographic diorama. Terrain is painted once per layout.
const Woodland = (() => {
  const wide = {w:960,h:664,xy:[null,[116,115],[842,114],[853,549],[109,547],[433,89],[803,310],[530,578],[316,565],[143,326],[411,239],[661,446],[366,408]]};
  const tall = {w:660,h:800,xy:[null,[95,108],[565,108],[574,617],[86,619],[328,86],[573,300],[423,720],[237,720],[96,354],[323,263],[519,507],[274,488]]};
  const portrait = matchMedia('(max-width: 650px)');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const layout = () => portrait.matches ? tall : wide;
  const sides = [0,1,2,3,4,5,6,7];
  let terrain, previous, frame, transition, zoom=false, still=false;
  function ellipse(ctx,x,y,w,h,color,a=0) {
    ctx.beginPath();ctx.ellipse(x,y,w,h,a,0,2*Math.PI);ctx.fillStyle=color;ctx.fill();
  }
  function polygon(ctx,points,color) {
    ctx.beginPath();
    for(const p of points) ctx.lineTo(...p);
    ctx.closePath();ctx.fillStyle=color;ctx.fill();
  }
  function line(ctx,points,width,color,dash=[]) {
    ctx.beginPath();
    for(const p of points) ctx.lineTo(...p);
    ctx.strokeStyle=color;ctx.lineWidth=width;ctx.setLineDash(dash);ctx.stroke();ctx.setLineDash([]);
  }
  // World Y is elevation. The ground plane projects to the same aspect as the clearing rims.
  const project=(x,y,z)=>[x, .7*z-Math.sqrt(.51)*y];
  function relief(ctx,w,h) {
    // Triangulated rolling hills. Shade the faces by their slope toward the sun.
    let row;
    function face(a,b,c){
      const ux=b[0]-a[0],uy=b[1]-a[1],uz=b[2]-a[2];
      const vx=c[0]-a[0],vy=c[1]-a[1],vz=c[2]-a[2];
      const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz,nz=ux*vy-uy*vx;
      const light=(-nx+.4*nz)*Math.sign(ny)/Math.hypot(nx,ny,nz);
      ctx.globalAlpha=Math.abs(light)*.34;
      polygon(ctx,[a,b,c].map(p=>project(...p)),light>0?'#ffdb71':'#0e452e');
    }
    for(let j=-2;j<h/28+3;j++){
      const next=[];
      for(let i=-2;i<w/38+3;i++){
        const x=i*38+12*Math.sin(i*23+j*24),z=j*40+12*Math.cos(i*47+j*31);
        next.push([x,20*Math.cos(x/76)*Math.sin(z/48)+5*Math.sin(x+z),z]);
        const k=next.length-1;
        if(row&&k){face(row[k-1],row[k],next[k]);face(row[k-1],next[k],next[k-1]);}
      }
      row=next;
    }
    ctx.globalAlpha=1;
  }
  function landscape(L) {
    const {w,h,xy}=L, base=document.createElement('canvas');
    base.width=w*2;base.height=h*2;
    const ctx=base.getContext('2d');
    ctx.scale(2,2);
    let seed=174;
    const rand=()=> (seed=seed*16807%2147483647)/2147483647;
    const pick=a=>a[Math.floor(rand()*a.length)];
    const road=RT_RAW.flatMap(([c,,,adj])=>adj.filter(b=>b>c).map(b=>[xy[c],xy[b]]));
    const water=[[xy[5][0]-45,-25],...RT_RIVER.map(c=>xy[c]),[-42,h+15]];
    // Bend the river north of clearing 8 so it cannot be mistaken for a river clearing.
    water.splice(5,0,[xy[8][0]+10,xy[8][1]-(L===tall?104:87)]);
    const river=[];
    for(let i=1;i<water.length;i++){
      const [x,y]=water[i-1], [X,Y]=water[i], d=Math.hypot(X-x,Y-y);
      for(let j=0;j<50;j++){
        const t=j/50, k=16*Math.sin(t*2*Math.PI)/d;
        river.push([x+(X-x)*t+(Y-y)*k,y+(Y-y)*t-(X-x)*k]);
      }
    }
    const shade=ctx.createLinearGradient(0,0,w,h);
    shade.addColorStop(0,'#96ac58');shade.addColorStop(.58,'#789440');shade.addColorStop(1,'#b7a74a');
    ctx.fillStyle=shade;ctx.fillRect(0,0,w,h);
    relief(ctx,w,h);
    for(let i=0;i<1800;i++) ellipse(ctx,rand()*w,rand()*h,rand()*34+2,rand()*14+2,pick(['#ffdd6826','#2754301c','#ffea9820','#234a3720']),-.33);
    ctx.lineJoin=ctx.lineCap='round';
    for(const [size,color] of [[51,'#546531'],[45,'#e2c786'],[38,'#2b6970'],[31,'#42a6a0'],[21,'#6bcebd']]) line(ctx,river,size,color);
    river.forEach(([x,y],i)=>{
      if(i%3===0) ellipse(ctx,x+rand()*19-10,y+rand()*18-9,rand()*7+2,.95,'#dafff594');
    });
    for(const pair of road) {
      line(ctx,pair,19,'#78582e');line(ctx,pair,14,'#deb56a');line(ctx,pair,3,'#fff2bb',[5,9]);
    }
    // Scatter firs, autumn hardwoods and stones away from paths and pieces.
    const palettes=[
      ['#763523','#b84722','#e45e24','#ff9137','#ffc652'],
      ['#7a4725','#c06a1d','#ec9623','#ffbc34','#ffe071'],
      ['#652d2d','#962d28','#c34026','#e75827','#ff8944'],
      ['#2e4530','#54702d','#7b9129','#aab638','#dada4b'],
      ['#193f35','#205441','#33744d','#559048','#8ab557']
    ];
    function tree(x,y,s,pine,p) {
      ellipse(ctx,x+6*s,y+3*s,17*s,8*s,'#2a311e47');
      polygon(ctx,[[x-3*s,y],[x,y-s*29],[x+4*s,y]],'#673d27');
      for(let j=0;j<(pine?3:1);j++) {
        const r=(pine?18-j*3:19)*s, top=y-(pine?41+j*12:53)*s;
        const ring=(a,b)=>sides.map(i=>project(x+Math.cos(i*Math.PI/4)*a*r,(y-top-b*s)/Math.sqrt(.51),y/.7+Math.sin(i*Math.PI/4)*a*r*.82));
        const mid=ring(1,pine?24:23),base=ring(.66,pine?27:35),cap=ring(pine?.05:.65,pine?0:7);
        for(const i of [3,2,1,0]) {
          const k=i+1;
          polygon(ctx,[mid[i],mid[k],base[k],base[i]],p[i>1?1:0]);
          polygon(ctx,[mid[i],mid[k],cap[k],cap[i]],p[i+1]);
        }
        if(!pine) polygon(ctx,cap,p[4]);
      }
    }
    const gap=([a,b],[c,d],x,y)=>{
      const t=Math.max(0,Math.min(1,((x-a)*(c-a)+(y-b)*(d-b))/((c-a)**2+(d-b)**2)));
      return Math.hypot(x-a-t*(c-a),y-b-t*(d-b));
    };
    const forest=[];
    for(let i=0;i<5300;i++) {
      const x=rand()*(w+32)-16,y=rand()*(h+56),s=.45+rand()*.75;
      if(xy.some(pos=>pos&&Math.hypot((x-pos[0])/99,(y-s*20-pos[1])/84)<1))continue;
      if(road.some(([a,b])=>gap(a,b,x,y-17*s)<14+16*s)||river.some(([a,b])=>Math.hypot(a-x,b-y+15*s)<24+s*14)) continue;
      if(forest.some(([a,b])=>Math.hypot(a-x,b-y)<22*s))continue;
      forest.push([x,y,s]);
    }
    for(let i=0;i<1600;i++){
      const x=rand()*w,y=rand()*h;
      if(road.some(([a,b])=>gap(a,b,x,y)<12)||river.some(([a,b])=>Math.hypot(a-x,b-y)<21))continue;
      if(i%9===0){
        ellipse(ctx,x+2,y+2,7,4,'#3441257a');ellipse(ctx,x,y,6,4,'#847969');ellipse(ctx,x-1,y-2,5,3,'#c8bda1');
      }else ellipse(ctx,x,y,rand()*3+.7,1.3,pick(['#fcdf62','#a95123','#f89429','#365025']),rand()*3);
    }
    for(const [x,y,s] of forest.sort((a,b)=>a[1]-b[1])){
      const pine=rand()<.37;
      tree(x,y,s,pine,pine?palettes[4]:palettes[Math.floor(rand()*4)]);
    }
    for(const [x,y] of xy.slice(1)) {
      for(const [dy,rx,ry,col] of [[12,84,57,'#41341f6b'],[7,79,55,'#734525'],[4,79,55,'#bf7837'],[0,79,55,'#fff0af'],[0,75,51,'#c39352'],[0,73,49,'#f2d18b']]) ellipse(ctx,x,y+dy,rx,ry,col);
      for(let i=0;i<85;i++){
        const a=rand()*6.28,d=Math.sqrt(rand());
        ellipse(ctx,x+69*d*Math.cos(a),y+46*d*Math.sin(a),1+rand()*3,1,pick(['#ffefb080','#b1753436']));
      }
    }
    const edge=ctx.createRadialGradient(w*.5,h*.49,h*.38,w*.5,h*.5,Math.hypot(w,h)*.51);
    edge.addColorStop(0,'#14261800');edge.addColorStop(1,'#1826117a');
    ctx.fillStyle=edge;ctx.fillRect(0,0,w,h);
    return {base,L};
  }
  function changes(g,old) {
    const events=[];
    for(const p of g.players) {
      const diff=RT_RAW.map(([c])=>({c,n:(g.board[c].warriors[p.id]||0)-(old.board[c].warriors[p.id]||0)})).filter(d=>d.n);
      const loss=diff.find(d=>d.n<0),gain=diff.find(d=>d.n>0);
      if(diff.length===2 && loss && gain && gain.n===-loss.n && RT_RAW[loss.c-1][3].includes(gain.c)) {
        events.push({from:loss.c,c:gain.c,p,n:gain.n});
      } else for(const d of diff)events.push({...d,p});
    }
    for(const [c] of RT_RAW) {
      const delta=g.board[c].buildings.length-old.board[c].buildings.length;
      if(delta)events.push({c,build:delta});
    }
    if(g.battle && !old.battle)events.push({c:g.battle.clearing,fight:true});
    if(old.battle&&!g.battle)events.push({c:old.battle.clearing,impact:true});
    return events;
  }
  function draw(ctx,L,g,targets,events,t) {
    const {xy,w,h}=L;
    if(terrain?.L!==L)terrain=landscape(L);
    ctx.drawImage(terrain.base,0,0,w,h);
    const from=rt.cl[0], moving=rtNeed(g,g.pending?.kind==='cobbler'?'cobbler':rt.mode).n;
    if(moving && from) for(const c of rt.cl[1]?[rt.cl[1]]:targets) {
      const [ax,ay]=xy[from], [bx,by]=xy[c], d=Math.hypot(bx-ax,by-ay);
      const t=Math.min(.42,54/d);
      const pair=[[ax+(bx-ax)*t,ay+(by-ay)*t],[bx-(bx-ax)*t,by-(by-ay)*t]];
      line(ctx,pair,14,'#114445');line(ctx,pair,7,rt.cl[1]?'#ffd04a':'#8dffed',[8,9]);
    }
    function piece(type,x,y,size,angle=0,stride=0) {
      ellipse(ctx,x+2,y,size*.34,size*.115,'#57250c52');
      ctx.drawImage(WoodlandModels.get(type,angle,stride),x-size*.5,y-size*.91,size,size);
    }
    function badge(x,y,label,color,fg='#fff') {
      ctx.font='bold 20px system-ui';ctx.textBaseline='middle';ctx.textAlign='center';
      const half=Math.max(13,ctx.measureText(label).width*.5+6);
      ctx.beginPath();ctx.roundRect(x-half,y-13,2*half,26,13);
      ctx.fillStyle=color;ctx.fill();ctx.lineWidth=2;ctx.strokeStyle='#fff7d5';ctx.stroke();
      ctx.fillStyle=fg;ctx.fillText(label,x,y);
    }
    for(const [c,,slots] of RT_RAW) {
      const [x,y]=xy[c],cell=g.board[c],sel=rt.cl.includes(c)||rt.wood[c]||rt.focus===c||Object.values(rt.pl).includes(c);
      const fight=g.battle?.clearing===c;
      if(sel||targets.has(c)||fight){
        ctx.beginPath();ctx.ellipse(x,y,79,55,0,0,Math.PI*2);
        ctx.strokeStyle='#16342e';ctx.lineWidth=12;ctx.stroke();
        ctx.strokeStyle=fight?'#ff503c':sel?'#ffcb37':'#67ffdb';ctx.lineWidth=7;ctx.stroke();
      }
      const keep=cell.tokens.some(o=>o.type==='keep'),wood=cell.tokens.filter(o=>o.type==='wood').length;
      const pieces=cell.buildings.map(b=>b.type);
      const preview=Object.keys(rt.pl).filter(k=>rt.pl[k]===c);
      const total=slots-Number(RT_RUIN.includes(c));
      const built=events.find(e=>e.c===c&&e.build>0);
      for(let i=0;i<total;i++) {
        const bx=x+30+(i-(total-1)*.5)*35,by=y-4;
        const type=pieces[i]||preview[i-pieces.length];
        if(type) {
          ctx.globalAlpha=pieces[i]?1:.6;
          const lift=built&&i>=pieces.length-built.build?30*(1-t)**2:0;
          piece(type,bx,by-lift,total>1?45:54,-.34);
          ctx.globalAlpha=1;
        } else {
          ctx.setLineDash([4,3]);ctx.strokeStyle='#996630';ctx.lineWidth=2;ctx.strokeRect(bx-12,by-19,24,19);ctx.setLineDash([]);
        }
      }
      if(RT_RUIN.includes(c))piece('ruin',wood?x-50:x+46,y+22,34,.31);
      if(keep)piece('keep',x-37,y-12,54,.26);
      const units=g.players.filter(p=>cell.warriors[p.id]);
      for(const p of units) {
        const cat=p.faction==='marquise',both=units.length>1;
        const px=x+(both?(cat?-39:10):-16),py=y+(both?21:16);
        const change=events.find(e=>e.c===c&&e.p===p);
        const count=cell.warriors[p.id]-(change?.from&&t<1?change.n:0);
        if(count) {
          const jump=change?.n>0&&!change.from?Math.abs(Math.sin(t*Math.PI*2))*13*(1-t):0;
          const lunge=events.some(e=>e.c===c&&e.fight)?Math.sin(t*Math.PI*3)*8:0;
          piece(p.faction,px+(cat?1:-1)*lunge,py-jump,both?60:keep?61:77,cat?.32:-.32);
          badge(px+17,py-5,String(count),cat?'#ab3911':'#154594');
        }
      }
      if(wood)badge(x+46,y+(units.length>1?-19:10),'木'+wood,'#673c23');
      if(rt.wood[c])badge(x,y-56,'−'+rt.wood[c],'#115454');
    }
    for(const e of events) {
      const [x,y]=xy[e.c];
      if(e.impact) {
        for(let i=0;i<12;i++) {
          const a=i*Math.PI/6, r=16+65*t;
          ellipse(ctx,x+r*Math.cos(a),y-15+r*Math.sin(a),12*(1-t),4*(1-t),i%2?'#ffce4d':'#fff6d3',a);
        }
      } else if(e.from) {
        const [a,b]=xy[e.from],v=t*t*(3-2*t);
        const px=a+(x-a)*v,py=b+(y-b)*v-24*Math.sin(t*Math.PI)-9*Math.abs(Math.sin(4*t*Math.PI));
        piece(e.p.faction,px,py,90,x>a?.95:-.95,Math.round(Math.sin(t*8*Math.PI)));
        badge(px+30,py-32,String(e.n),'#303b36');
      } else {
        const lost=e.n<0||e.build<0;
        ctx.globalAlpha=Math.min(1,(1-t)*4);
        badge(x+(e.p?.faction==='eyrie'?18:-18),y-47-32*t,e.fight?'交戰':e.build?(lost?'拆除':'落成'):(lost?'':'+')+e.n,lost||e.fight?'#ab341f':'#246049');
        ctx.globalAlpha=1;
      }
    }
  }
  function mount(g,targets) {
    cancelAnimationFrame(frame);
    const canvas=document.querySelector('#rtForest');
    if(!canvas){previous=terrain=transition=null;zoom=false;return;}
    const L=layout(),ctx=canvas.getContext('2d');
    canvas.width=L.w*2;canvas.height=L.h*2;ctx.scale(2,2);
    const now=performance.now();
    if(previous?.game!==g) {
      const events=previous?.code===snap.code?changes(g,previous.game):[];
      if(events.length)transition={events,start:now};
      previous={game:g,code:snap.code};
    }
    function paint(time) {
      const t=transition&&!motion.matches&&!still?Math.min(1,Math.max(0,time-transition.start)/720):1;
      if(t>=1)transition=null;
      draw(ctx,L,g,targets,transition?.events||[],t);
      if(transition)frame=requestAnimationFrame(paint);
    }
    paint(now);
  }
  return {layout,mount,portrait,get zoom(){return zoom;},toggleZoom(){zoom=!zoom;},
    get still(){return still||motion.matches;},toggleMotion(){still=!still;}};
})();
