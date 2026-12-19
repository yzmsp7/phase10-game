import * as T from './three.js';
import {group,box,rock,cone,stick,bake} from './models.js';

let seed=77;
const rnd=()=> (seed=seed*16807%2147483647)/2147483647;
const pick=a=>a[Math.floor(rnd()*a.length)];
const canopy=[0xb64922,0xe88c28,0xdf5523,0xdfa12e,0x9c381e];
const pine=[0x245044,0x41613e,0x2d6050,0x164335];
function tree(parent,x,z,s,evergreen) {
  const p=group(parent,x,0,z);
  p.scale.setScalar(s);
  cone(p,0x63392a,0,1.62,0,.32,3.35,.51,7);
  for(let j=0;j<4;j++) {
    const a=j*1.57;
    stick(p,0x58362c,[0,.63,0],[Math.cos(a)*.78,.023,Math.sin(a)*.78],.165,.02,5);
  }
  if(evergreen) {
    const c=pick(pine);
    for(let i=0;i<4;i++) {
      cone(p,c,0,2.17+i*.906,0,1.635-.242*i,2.52,0,9,0).rotation.y=i*.433;
    }
  } else {
    const c=pick(canopy);
    for(let j=0;j<5;j++) {
      const a=j*2.45,r=1.28-j*.186,dx=Math.cos(a)*r,dz=Math.sin(a)*r;
      const y=2.77+j*.525;
      stick(p,0x56352c,[0,1.45,0],[dx,y,dz],.148,.05,6);
      rock(p,j===4?0xffbb36:c,dx,y,dz,1.47,1.47,1.37,a);
    }
  }
}
function tuft(p,x,y,z,s){
  const color=pick([0x849236,0xd6ab38,0xbd8534,0x6c812d,0x768144]);
  for(let i=-1;i<=1;i++)cone(p,color,x+.081*s*i,y+.148*s,z,.059*s,(.294+rnd()*.142)*s,0,4,-i*.58);
}
function mushrooms(p,x,z,s){
  for(let j=0;j<3;j++){
    const t=s*(1-j*.21),a=x+.263*j,b=z+j*.154;
    cone(p,0xf0d59f,a,.19*t,b,.08*t,.38*t,.68,7);
    rock(p,0xc64125,a,.408*t,b,.29*t,.186*t,.29*t);
    for(let k=-1;k<2;k++)rock(p,0xffdf9f,a+k*.119*t,(.555-.06*Math.abs(k))*t,b+.111*t,.042*t,.031*t,.046*t);
  }
}
export function camp(world) {
  const deck=group(world), woods=group(deck), ground=group(deck);
  box(ground,0xbc853f,0,-.164,0,150,.302,150);
  for(let i=0;i<32;i++){
    const x=rnd()*90-45;
    cone(ground,0x684b41,x,4,-34-rnd()*17,6+rnd()*5,8+rnd()*21,0,6);
  }
  for(let i=0;i<6;i++) for(let j=-9;j<=9;j++) {
    const x=j*3.73+rnd()*2-1,z=-6-i*4.3+rnd()*1.69;
    if(Math.abs(x)<2.82&&i<2)continue;
    tree(woods,x,z,.715+rnd()*1.13,i>2||rnd()<.57);
  }
  for(let s of [-1,1]) {
    for(let i=0;i<12;i++)tree(woods,s*(7.78+rnd()*4.5),rnd()*12-5,1.02+rnd(),rnd()<.37);
    for(let i=0;i<10;i++) {
      const x=s*(3.55+rnd()*4.55),z=rnd()*2.65-4.92;
      const k=.187+rnd()*.923;
      rock(woods,pick([0x94785c,0x8b7254,0x937d68]),x,.18,z,k,k*.86,k,i);
    }
    mushrooms(woods,s*5.15,1.37,.97);
    mushrooms(woods,s*2.769,-2.331,.876);
    mushrooms(woods,s*6.45,-.91,1.24);
  }
  for(let i=0;i<700;i++){
    const x=(rnd()-.5)*22,z=(rnd()-.5)*19;
    if(x*x*.277+z*z<10||Math.abs(x)<1.35)continue;
    const s=.486+rnd()*1.527;
    rock(ground,pick([0x59682b,0x74752c,0x93a140,0x838031]),x,-.256,z,s,.301+rnd()*.182,s*.864);
    if(i%2===0)tuft(woods,x,.116,z,.63+rnd());
  }
  for(let i=0;i<1170;i++){
    const x=rnd()*19-9.5,z=rnd()*12-7;
    const s=.031+rnd()*.126;
    if(i%7===0&&Math.abs(z)>1.4)rock(woods,0x988368,x,.03,z,s*1.48,s*.63,s);
    else rock(woods,pick([0xefb43e,0x985a32,0xe7881a,0xb7431c,0xd3912e]),x,.014,z,s,.016,s*.464).rotation.y=i;
  }
  // Timber waypost and trail marks.
  const post=group(woods,-1.79,0,-4.679);
  post.rotation.z=-.09;
  cone(post,0x603826,0,1.12,0,.119,2.45,1,7);
  for(let j=0;j<2;j++) {
    box(post,0x805136,.07,1.86-.46*j,.14,1.413,.362,.132,.076-j*.143);
    const dir=j?1:-1;
    for(let s of [-1,1])box(post,0xf5cb7f,dir*.33,1.86-.46*j+s*.059,.225,.186,.049,.033,-dir*s*.68);
    box(post,0xf5cb7f,dir*.199,1.86-.46*j,.226,.38,.046,.029);
  }
  bake(ground,false,false);bake(woods);
  return deck;
}
// A second, elevated row keeps ears and name plates apart on portrait displays.
export function terrace(world) {
  const platform=group(world,0,0,-3.88);
  for(let k=-3;k<=3;k++){
    rock(platform,k%2?0x867057:0x967e61,k*1.45,.67,0,1.36,1.51,1.89,.17*k);
    rock(platform,0x7b8c36,k*1.44,1.73,0,1.14,.398,1.85,.01);
    tuft(platform,k*1.49,1.56,1.49,1.48);
  }
  box(platform,0x93933b,0,1.90,0,9.4,.416,2.95);
  box(platform,0xc18c44,0,2.11,0,6.7,.021,2.411);
  bake(platform);
  return platform;
}
export function castle(p,x,z,c) {
  for(let i=-1;i<=1;i++){
    const tx=x+i*.509,h=i===0?1.43:1.06;
    cone(p,0xffe5a8,tx,h*.5,z,.408,h,1,8);
    cone(p,c,tx,h+.18,z,.521,.639,0,8);
    box(p,0x453132,tx,h*.42,z+.384,.205,.453,.039);
  }
  stick(p,0x693522,[x,1.5,z],[x,2.57,z],.036);
  box(p,c,x+.223,2.428,z,.492,.251,.059);
}
export const positions=RootLayout.cells;
export function board(world,map,river,live=false) {
  seed=77;
  const deck=group(world),soil=group(deck),props=group(deck);
  box(soil,0x948e40,0,-.228,0,90,.35,80);
  const path = (a,b,r,c,y)=> {
    const [x,z]=a,[X,Z]=b;
    const obj=box(soil,c,(x+X)/2,y,(z+Z)/2,r,.039,Math.hypot(x-X,z-Z)+.05);
    obj.rotation.y=Math.atan2(X-x,Z-z);
  };
  const stream=[[.43,-14],...river.map(c=>positions[c]),[-3,3.87],[-14,7.06]];
  const water=new T.CatmullRomCurve3(stream.map(([x,z])=>new T.Vector3(x,0,z))).getPoints(145);
  for(let i=1;i<water.length;i++){
    const a=water[i-1],b=water[i];
    for(const [r,c,y] of [[.593,0x38797e,-.073],[.431,0x53c7c0,-.043]])cone(soil,c,b.x,y,b.z,r,.121,1,9);
    if(i%3===0)box(soil,0x98ece0,a.x,.021,a.z,.256,.01,.036);
  }
  for(let i=0;i<1180;i++){
    const x=rnd()*24-12,z=rnd()*18-9;
    if(water.some(v=>Math.hypot(v.x-x,v.z-z)<.647))continue;
    const s=.045+rnd()*.149;
    rock(soil,pick([0x51602a,0xea9a2d,0xcfbc4a,0xb47524]),x,-.048,z,s,.038,s*.53).rotation.y=i;
    if(i%12===0)tuft(soil,x,-.078,z,.738);
  }
  const roads=[];
  for(const {id,adj} of map)for(const b of adj)if(b>id){
    const a=positions[id],v=positions[b];
    roads.push([a,v]);
    path(a,v,.496,0x845632,.023);
    path(a,v,.343,0xeac078,.036);
    const steps=Math.ceil(Math.hypot(v[0]-a[0],v[1]-a[1])/.423);
    for(let i=1;i<steps;i++){
      const k=i/steps;
      cone(soil,0xffe0a2,(1-k)*a[0]+k*v[0],.061,(1-k)*a[1]+k*v[1],.061,.013,1,6);
    }
  }
  for(const {id,ruin} of map){
    const [x,z]=positions[id];
    cone(soil,0x734f2e,x,.051,z,1.473,.182,1,32);
    cone(soil,0xffd68b,x,.147,z,1.41,.07,1,32);
    for(let k=0;k<28;k++){
      const a=rnd()*Math.PI*2,r=Math.sqrt(rnd())*1.29;
      rock(soil,pick([0xeab262,0xe7cf95,0xba843b]),x+Math.cos(a)*r,.184,z+Math.sin(a)*r,.065,.008,.033);
    }
    if(!live && ruin)for(let j=0;j<2;j++)box(props,0x978673,x+.57+j*.263,.397,z-.761,.216,.769-j*.296,.297,.076);
    if(!live && (id===1||id===3))castle(props,x-.806,z-.803,id===1?0xc9451e:0x2863bb);
  }
  const gap=([x,z],[X,Z],a,b)=>{
    const f=Math.max(0,Math.min(1,((a-x)*(X-x)+(b-z)*(Z-z))/((X-x)**2+(Z-z)**2)));
    return Math.hypot(x+f*(X-x)-a,z+f*(Z-z)-b);
  };
  const trees=[];
  for(let i=0;i<1230;i++) {
    const x=rnd()*29-14.5,z=rnd()*23-11.5;
    if(live && RootLayout.forests.some(p=>p&&Math.hypot(x-p[0],z-p[1]-.36)<1.15)) continue;
    if(positions.some(p=>p&&Math.hypot(x-p[0],z-p[1]-.36)<2.04) ||
       water.some(v=>Math.hypot(v.x-x,v.z-z)<.91) ||
       roads.some(([a,b])=>gap(a,b,x,z-.29)<.83) ||
       trees.some(([a,b])=>Math.hypot(x-a,z-b)<.83)) continue;
    trees.push([x,z]);
    tree(props,x,z,.19+rnd()*.211,rnd()<.57);
  }
  bake(soil,false,false);bake(props);
  return deck;
}
