import * as T from './three.js';

// Each face of the dodecahedron has three triangles. Choose a matching face
// and align its outward normal to the camera, using only the server result.
export function dice(){
  const stage=new T.Scene(),cam=new T.OrthographicCamera(-6,6,4,-4,.1,30);
  cam.position.z=10;
  const light=new T.DirectionalLight(0xfff4dd,2.45);light.position.set(-4,6,5);
  stage.add(light,new T.HemisphereLight(0xfff6d2,0xffcb92,1.8));
  const geo=new T.DodecahedronGeometry(.56);
  const normals=[];
  for(let face=0;face<12;face++){
    geo.addGroup(face*9,9,face%4);
    normals.push(new T.Vector3().fromBufferAttribute(geo.attributes.normal,face*9));
  }
  const edges=new T.EdgesGeometry(geo);
  const border=new T.LineBasicMaterial({color:0x382737});
  const materials=[0xffc459,0xffefc9].map(color=>[0,1,2,3].map(()=>new T.MeshLambertMaterial({color})));
  const rolls=materials.map((m,i)=>{
    const body=new T.Mesh(geo,m);
    body.add(new T.LineSegments(edges,border));
    body.position.set(i?.61:-.61,2.94,0);stage.add(body);
    // Raised dark pips on all twelve faces.
    const pip=new T.IcosahedronGeometry(.048,1),ink=new T.MeshBasicMaterial({color:0x302839});
    normals.forEach((n,f)=>{
      const q=new T.Quaternion().setFromUnitVectors(new T.Vector3(0,0,1),n);
      for(let p=0;p<f%4;p++){
        const mark=new T.Mesh(pip,ink);
        const a=p*Math.PI*2/(f%4),r=f%4===1?0:.128;
        mark.position.set(Math.cos(a)*r,Math.sin(a)*r,n.dot(new T.Vector3().fromBufferAttribute(geo.attributes.position,f*9))+.003).applyQuaternion(q);
        body.add(mark);
      }
    });
    return body;
  });
  function draw(renderer,t,values){
    rolls.forEach((body,i)=>{
      const k=Math.min(1,t*1.75),s=(1-k)**2;
      body.quaternion.setFromUnitVectors(normals[values[i]+i*4],new T.Vector3(0,0,1));
      body.rotateX(s*13);body.rotateY(s*(i?10:-10));
      body.position.y=2.94-Math.abs(Math.sin(k*Math.PI*3))*s*1.75;
      body.scale.setScalar(Math.min(1,8*(1-t)));
    });
    renderer.autoClear=false;renderer.clearDepth();renderer.render(stage,cam);renderer.autoClear=true;
  }
  function dispose(){
    stage.traverse(o=>{o.geometry?.dispose();if(o.material)for(const m of [].concat(o.material))m.dispose();});
  }
  return {draw,dispose};
}
