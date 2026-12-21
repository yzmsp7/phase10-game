import * as T from './three.js';

// Y is up. Local +Z faces the camera. Each moving joint has its own mesh.
const boxGeo = new T.BoxGeometry(), ballGeo = new T.SphereGeometry(1, 18, 12);
const rockGeo = new T.DodecahedronGeometry(1);
const solids = new Map(), colors = new Map();
const paint = new T.MeshLambertMaterial({vertexColors:true, flatShading:true});
const outline = new T.MeshBasicMaterial({color:0x322331, side:T.BackSide});
outline.onBeforeCompile = shader => {
  shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normal * .014;');
};
export function group(parent,x=0,y=0,z=0) {
  const obj = new T.Group();
  obj.position.set(x,y,z); parent.add(obj);
  return obj;
}
function part(p, geo, c, x,y,z, w,h,d,roll=0) {
  if (!colors.has(c)) colors.set(c, new T.MeshBasicMaterial({color:c}));
  const obj = new T.Mesh(geo, colors.get(c));
  obj.position.set(x,y,z);
  obj.scale.set(w,h,d);
  obj.rotation.z=roll;
  p.add(obj);
  return obj;
}
export const orb = (p,c,...args)=>part(p,ballGeo,c,...args);
export const rock = (p,c,...args)=>part(p,rockGeo,c,...args);
export const box = (p,c,...args)=>part(p,boxGeo,c,...args);
export function cone(p,c,x,y,z,r,h,ratio=0,sides=10,roll=0) {
  const key=ratio+'/'+sides;
  if (!solids.has(key)) solids.set(key,new T.CylinderGeometry(ratio,1,1,sides));
  return part(p,solids.get(key),c,x,y,z,r,h,r,roll);
}
export function stick(p,c,a,b,r,r2=r,sides=9) {
  const v = new T.Vector3(...a), u=new T.Vector3(...b);
  const mid=v.clone().lerp(u,.5);
  const obj=cone(p,c,...mid.toArray(),r,v.distanceTo(u),r2/r,sides);
  obj.quaternion.setFromUnitVectors(new T.Vector3(0,1,0),u.sub(v).normalize());
  return obj;
}
// Batch all rigid parts in the joint's own coordinate space so trees and clothes
// don't cost a draw call for every leaf, stripe or rivet.
export function bake(p,edge=false,cast=true) {
  p.updateWorldMatrix(true,true);
  const relative=new T.Matrix4().copy(p.matrixWorld).invert();
  const positions=[],normals=[],rgb=[],index=[];
  const v=new T.Vector3(), transform=new T.Matrix4(),normal=new T.Matrix3();
  p.traverse(obj=>{
    if (!obj.isMesh) return;
    const geo=obj.geometry, pos=geo.attributes.position, n=geo.attributes.normal;
    const color=obj.material.color, base=positions.length/3;
    transform.multiplyMatrices(relative,obj.matrixWorld);
    normal.getNormalMatrix(transform);
    for(let i=0;i<pos.count;i++) {
      v.fromBufferAttribute(pos,i).applyMatrix4(transform);
      positions.push(v.x,v.y,v.z);
      v.fromBufferAttribute(n,i).applyNormalMatrix(normal);
      normals.push(v.x,v.y,v.z);
      rgb.push(color.r,color.g,color.b);
    }
    if (geo.index) for(const i of geo.index.array) index.push(base+i);
    else for(let i=0;i<pos.count;i++) index.push(base+i);
  });
  p.clear();
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));
  geometry.setAttribute('color',new T.Float32BufferAttribute(rgb,3));
  geometry.setIndex(index);
  const mesh=new T.Mesh(geometry,paint);
  mesh.castShadow=cast;mesh.receiveShadow=true;
  p.add(mesh);
  if(edge)p.add(new T.Mesh(geometry,outline));
  return mesh;
}
const milk=0xffebc7, dark=0x291f2a, gold=0xffb737, leather=0x653731, red=0xc52e2d;
const coats=[0x155a64,0x264598,0x327156,0x644290];
const fur=[0xf68933,0x477fce,0xe5b584,0x938f99];
const scarf=[0xc33126,0xe4a532,0x9dce43,0xb04870];
function face(head,i) {
  const cat=i===0,bird=i===1,bunny=i===2,mask=i===3;
  const c=fur[i];
  if(bunny) orb(head,0x31734a,0,.04,-.31,1.04,.954,.936);
  if(bunny)for(const s of [-1,1])orb(head,0x347f49,s*.79,.008,-.084,.245,.716,.521,s*.11);
  orb(head,c,0,0,0,.94,.83,.82);
  if(bird) {
    for(let k=-1;k<=1;k++){
      orb(head,k===0?0x60b8ef:0x214885,k*.24,.69,-.19,.17,.58-.12*Math.abs(k),.21,-.31*k-.14).rotation.x=-.53;
    }
    cone(head,gold,0,.62,0,.651,.105,1,20);
    orb(head,gold,0,.61,.61,.14,.16,.06);
    orb(head,0x138caa,0,.61,.673,.079,.1,.027);
  }
  for(const s of [-1,1]){
    if(cat) {
      cone(head,c,.61*s,.64,-.025,.414,.97,.06,6,-s*.32).scale.z=.27;
      cone(head,0xe05a47,.63*s,.755,.13,.247,.5,.025,5,-s*.32).scale.z=.095;
      orb(head,0xaa3f25,s*.232,.557,.55,.067,.199,.055,-s*.26);
      for(let k=0;k<2;k++)orb(head,0xb64123,s*.765,-.12-k*.14,.432,.145,.048,.064,s*.28);
    }
    if(bunny) {
      orb(head,c,s*.405,.981,-.18,.234,.77,.209,-s*.205);
      orb(head,0xd9776e,s*.413,1.055,-.007,.12,.535,.073,-s*.205);
    }
    if(mask) {
      orb(head,dark,s*.671,.579,0,.347,.394,.215,-s*.4);
      orb(head,0xc58882,s*.689,.599,.17,.194,.242,.07,-s*.4);
      orb(head,milk,s*.417,.22,.6,.435,.165,.136,-s*.25);
      orb(head,0x373449,s*.404,-.02,.665,.475,.263,.152,-s*.19);
      orb(head,milk,s*.577,-.32,.514,.296,.151,.121,-s*.28);
    }
    if(bird) {
      orb(head,milk,s*.338,-.147,.561,.466,.413,.272,s*.28);
      for(let k=0;k<2;k++)orb(head,0x215797,s*.796,-.08-k*.21,.18,.287,.119,.257,s*.31);
    }
    if(!bird)orb(head,milk,s*.158,-.294,.712,.289,.235,.149);
    const z=bird?.826:mask?.809:.76;
    orb(head,dark,s*.371,.032,z,.112,.164,.063);
    orb(head,0xfff9dc,s*.371-.023,.094,z+.056,.036,.042,.019);
    if(!bunny)orb(head,bird?0x22365e:dark,s*.392,.245,z-.044,.193,.044,.041,s*(bird?.32:cat?.19:.075));
    if(bunny)orb(head,0xcf7361,s*.538,-.151,.655,.14,.068,.055);
  }
  if(cat)orb(head,0xae4126,0,.579,.59,.075,.216,.061);
  if(bird){
    orb(head,0xb7521f,0,-.248,.863,.19,.106,.194);
    orb(head,0xffb11b,0,-.14,.877,.254,.139,.287);
  }else{
    orb(head,bunny?0xb3555c:dark,0,-.17,.872,mask?.161:.109,.079,.074);
    stick(head,dark,[0,-.21,.868],[0,-.302,.868],.015);
    for(const s of [-1,1])stick(head,dark,[0,-.30,.864],[s*.09,-.339,.858],.014);
    if(bunny)box(head,milk,0,-.426,.855,.146,.156,.05);
  }
  if(mask) {
    // Plum ranger cap, tilted brim and feather.
    const hat=group(head,-.12,.59,-.073);
    hat.rotation.z=.144;
    cone(hat,0x513579,0,.089,0,.851,.17,.9,14);
    orb(hat,0x75549c,0,.188,0,.646,.354,.652);
    orb(hat,gold,-.32,.246,.571,.104,.104,.061);
    orb(hat,0xec8045,-.554,.489,.435,.102,.429,.063,.697);
  }
}
function gear(held,i) {
  if(i===0) {
    held.rotation.z=.789;
    stick(held,leather,[0,-.29,0],[0,.447,0],.069);
    box(held,gold,0,.33,0,.569,.099,.149);
    orb(held,gold,0,-.303,0,.113,.113,.103);
    cone(held,0xb2dcdf,0,.899,0,.199,1.05,.8,4).scale.z=.083;
    cone(held,0xe7ffff,0,1.546,0,.16,.246,0,4).scale.z=.066;
    orb(held,red,0,.33,.079,.087,.087,.047);
  }else if(i===1) {
    held.rotation.z=.655;
    stick(held,leather,[0,-.937,0],[0,1.655,0],.048);
    for(const y of [-.923,.47,1.594])cone(held,gold,0,y,0,.083,.14,1);
    cone(held,0xb8edff,0,1.93,0,.173,.54,0,5);
    for(let k=0;k<2;k++)orb(held,red,-.228,1.418-k*.092,0,.26,.068,.046,.24+k*.35);
  }else if(i===2) {
    const points=[[-.04,-.88,0],[-.266,-.63,0],[-.367,-.259,0],[-.367,.244,0],[-.249,.683,0],[-.04,.941,0]];
    for(let j=1;j<points.length;j++)stick(held,j===3?gold:0x935535,points[j-1],points[j],.052);
    stick(held,milk,points[0],points.at(-1),.014);
    held.rotation.z=.535;
  }
  if(i===3){
    held.rotation.z=.439;
    stick(held,0x804326,[0,-.951,0],[0,1.406,0],.064);
    stick(held,0x804326,[0,1.406,0],[-.434,1.251,0],.064);
    stick(held,leather,[-.41,1.293,0],[-.41,1.041,0],.022);
    cone(held,0xffcb41,-.41,.84,0,.177,.381,1.08,6);
    cone(held,leather,-.41,1.086,0,.248,.153,.406,6);
    cone(held,leather,-.41,.618,0,.193,.075,1,6);
    for(const s of [-1,1])stick(held,gold,[-.41+.166*s,.644,0],[-.41+.166*s,1.021,0],.023);
  }
}
function quiver(arm){
    for(let k=0;k<3;k++) {
      const x=-.21-k*.112;
      stick(arm,leather,[0,-.272,-.674],[x,1.355-k*.097,-.674],.029);
      orb(arm,0xffda77,x,1.347-k*.097,-.674,.081,.187,.043,.283);
    }
}
export function actor(parent,i) {
  const root=group(parent), hips=group(root,0,.69,0), torso=group(hips);
  const coat=coats[i], legs=[], arms=[];
  cone(torso,coat,0,.31,0,.602,.88,.647,14);
  cone(torso,gold,0,-.112,0,.607,.074,.991,14);
  cone(torso,leather,0,.197,0,.576,.153,.926,16);
  box(torso,gold,0,.198,.565,.215,.132,.053);
  stick(torso,leather,[-.369,.752,.211],[.312,.14,.453],.075);
  orb(torso,scarf[i],0,.816,0,.68,.229,.658);
  orb(torso,gold,.326,.714,.535,.117,.127,.091);
  if(i===3){
    box(torso,leather,0,.54,-.49,1.04,.987,.676);
    stick(torso,0xad7652,[-.65,.94,-.68],[.65,.94,-.68],.193);
  }
  if(i===2)quiver(torso);
  if(i===2)orb(torso,milk,0,.112,-.532,.29,.28,.25);
  if(i===1)for(let s of [-1,1])orb(torso,0x203d79,s*.436,.258,-.39,.349,.674,.16,s*.35);
  bake(torso,true);
  const head=group(hips,0,1.574,0);
  face(head,i);bake(head,true);
  const tail=group(hips,0,.061,-.451);
  if(i===0||i===3) {
    for(let j=0;j<7;j++) {
      const r=i===3?.252:.13;
      orb(tail,i===3?(j%2?fur[i]:dark):(j>4?milk:fur[i]),.172*j,.031*j*j,-.099*j,r,r+.064,r,-.69);
    }
    bake(tail,true);
  }
  for(const s of [-1,1]) {
    const arm=group(hips,s*.582,.672,.003);
    const leg=group(hips,s*.267,-.024,0);
    arms.push(arm);legs.push(leg);
    orb(arm,coat,0,-.214,0,.206,.359,.226);
    orb(arm,i<2?gold:scarf[i],0,-.039,0,.245,.168,.267);
    orb(arm,leather,0,-.489,.112,.173,.191,.185);

    if(s>0&&i===0){
      stick(arm,0x844937,[0,-.471,.206],[0,-.471,.377],.389,.42,8);
      stick(arm,gold,[0,-.471,.363],[0,-.471,.406],.368,.36,8);
      stick(arm,0x167079,[0,-.471,.397],[0,-.471,.427],.289,.289,8);
      orb(arm,gold,0,-.471,.431,.132,.132,.081);
    }
    orb(leg,0x373141,0,-.251,0,.182,.292,.183);
    orb(leg,leather,0,-.484,.079,.225,.177,.319);
    cone(leg,0x955939,0,-.36,0,.206,.104,1);
    bake(arm,true);bake(leg,true);
  }
  // Rotate the weapon from the wrist rather than swinging the whole shaft
  // through the torso. A bow stays upright during the draw.
  const hand=group(arms[0],i===2?.24:-.04,-.492,.261);
  const tool=group(hand);
  gear(tool,i);
  const tilt=tool.rotation.z;
  bake(tool,true);
  function pose(t,walk=0,swing=0,hurt=0,win=false) {
    const phase=t*11, step=Math.sin(phase)*walk;
    hips.position.y=.69+.023*Math.sin(t*2.63+i)+.093*walk*Math.abs(Math.sin(phase));
    if(win)hips.position.y+=.36*Math.abs(Math.sin(t*3.5));
    hips.rotation.z=-hurt*.24;
    hips.rotation.y=swing*.322;
    hand.rotation.x=swing*(i===2?1.03:i===3?1.63:2.51);
    tool.rotation.z=tilt*(1-swing);
    head.rotation.y=.084*Math.sin(t*1.421+i)-swing*.204;
    head.rotation.x=.043*Math.sin(t*2+i)-hurt*.22;
    tail.rotation.y=.229*Math.sin(t*2.5);
    for(let j=0;j<2;j++) {
      const s=j===0?-1:1;
      legs[j].rotation.x=step*s*.743;
      arms[j].rotation.x=-.068-step*s*.439+(j?(i===2?-swing*.92:0):-swing*1.056);
      arms[j].rotation.z=s*(.254+.067*Math.cos(t*2.63+i)+hurt*.74+(win?1.97:0))+(j?0:swing*.19);
    }
  }
  return {root,pose};
}
