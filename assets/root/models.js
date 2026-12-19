// Orthographic miniatures. Local units, Y up, +Z facing the viewer.
// Cache the small number of poses instead of keeping a GPU context per game.
const WoodlandModels = (() => {
  const {sin, cos, PI} = Math;
  const cache = new Map();
  function render(kind, yaw, stride, size) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    const ctx = canvas.getContext('2d'), image = ctx.createImageData(size, size);
    const depth = new Float32Array(size * size).fill(-Infinity);
    const unit = size / 100, tilt = .27;
    // Barycentric depth and light interpolation, with a warm key and sky fill.
    function triangle(a,b,c,color) {
      const dx = b[0]-a[0], dy = b[1]-a[1], ex = c[0]-a[0], ey = c[1]-a[1];
      const det = dx*ey-dy*ex;
      if (Math.abs(det)<.0001) return;
      const x0 = Math.max(0,Math.ceil(Math.min(a[0],b[0],c[0]))), x1 = Math.min(size-1,Math.max(a[0],b[0],c[0]));
      const y0 = Math.max(0,Math.ceil(Math.min(a[1],b[1],c[1]))), y1 = Math.min(size-1,Math.max(a[1],b[1],c[1]));
      for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) {
        const u = ((x-a[0])*ey-(y-a[1])*ex)/det, v = ((y-a[1])*dx-(x-a[0])*dy)/det, w = 1-u-v;
        if(Math.min(u,v,w)<-1e-6) continue;
        const i = y*size+x, z = a[2]*w+b[2]*u+c[2]*v;
        if(z<=depth[i]) continue;
        depth[i]=z;
        const k = a[3]*w+b[3]*u+c[3]*v, px=image.data;
        px[i*4]=(color>>16)*k+6;
        px[i*4+1]=(color>>8&255)*k+3;
        px[i*4+2]=(color&255)*k+12*(1.35-k);
        px[i*4+3]=255;
      }
    }
    // A lathed mesh defined by rings [height, radius, slope of the normal].
    function mesh(color,x,y,z,rx,ry,rz,rings,n=16,roll=0,offset=0) {
      const cr=cos(roll), sr=sin(roll), cy=cos(yaw), sy=sin(yaw);
      let last;
      for(const [h,r,slope] of rings) {
        const row=[];
        for(let i=0;i<=n;i++) {
          const t=i*2*PI/n+offset, X=cos(t)*rx*r, Y=h*ry, Z=z+sin(t)*rz*r;
          const xx=x+X*cr-Y*sr, yy=y+X*sr+Y*cr, zz=Z*cy-xx*sy;
          const nx=cos(t)/rx, ny=slope/ry, nz=sin(t)/rz, lx=nx*cr-ny*sr;
          const light=(-.54*(lx*cy+nz*sy)+.74*(nx*sr+ny*cr)+.4*(nz*cy-lx*sy))/Math.hypot(nx,ny,nz);
          row.push([(50+xx*cy+Z*sy)*unit,(91-yy*cos(tilt)+zz*sin(tilt))*unit,yy*sin(tilt)+zz*cos(tilt),.74+.37*light+.11*Math.max(0,light)**8]);
          if(last && i) {
            triangle(last[i-1],last[i],row[i],color);
            triangle(last[i-1],row[i],row[i-1],color);
          }
        }
        last=row;
      }
    }
    const ballRings=Array.from({length:13},(_,i)=>{const a=(i-6)*PI/12;return [sin(a),cos(a),Math.tan(a)];});
    const oval=(color,x,y,z,w,h,d,a=0)=>mesh(color,x,y,z,w,h,d,ballRings,20,a);
    function pot(color,x,y,z,r,h,top,n=12,a=0) {
      const k=(1-top)/2;
      mesh(color,x,y,z,r,h/2,r,[[-1,0,-100],[-1,1,k],[1,top,k],[1,top,100],[1,0,100]],n,a,n===4?PI/4:0);
    }
    const ink=0x211d2e, ivory=0xffefcb, gold=0xffbd35, bark=0x88442b, blue=0x3569de;
    if(kind==='marquise'||kind==='eyrie') {
      const cat=kind==='marquise', fur=cat?0xff872b:blue, dark=cat?0xbc401e:0x203577, coat=cat?0x206361:0x293777;
      if(cat) {
        oval(fur,-22,23,-9,6,17,6,.56);
        oval(ivory,-30,35,-9,6,7,6,.56);
      } else for(let i=-1;i<=1;i++) oval(blue,i*9,17,-19,7,18,5,-i*.5);
      for(const s of [-1,1]) {
        oval(ink,s*10,10,s*stride*9,6,9,6);
        oval(cat?0x553239:gold,s*10,5,5+s*stride*9,8,5,10);
      }
      pot(coat,0,25,0,21,23,.58);
      pot(gold,0,15,0,21,3,.96);
      oval(0xc33530,0,37,0,21,7,19);
      oval(gold,0,32,18,5,5,3);
      for(const s of [-1,1]) {
        oval(dark,s*18,26,-s*stride*8,7,12,9,s*.4);
        oval(fur,s*21,23,6-s*stride*8,6,8,8,s*.4);
      }
      // Brass-tipped standard and pennant.
      pot(bark,31,32,9,2,62,1);
      pot(gold,31,67,9,6,15,0,5);
      pot(gold,31,60,9,4,4,1);
      oval(cat?0xd73326:0x57caff,38,54,9,9,5,2,-.3);
      oval(ivory,29,24,9,6,6,6);
      const head=59+Math.abs(stride)*2;
      if(cat) for(const s of [-1,1]) {
        pot(fur,s*18,head+15,0,14,28,.09,6,-s*.31);
        pot(0xe55943,s*19,head+16,6,8,18,.1,5,-s*.31);
      }
      else for(let i=-1;i<=1;i++) oval(i?dark:0x4b9df9,i*9,head+19,-6,6,15,5,-i*.53-.25);
      oval(fur,0,head,0,28,23,23);
      for(const s of [-1,1]) {
        oval(ivory,s*(cat?7:10),head-8,17,cat?11:14,cat?9:14,7);
        oval(ink,s*11,head+1,21,3.4,5.6,2.7);
        oval(0xffffff,s*11-1,head+3,23,1.35,1.7,1);
        if(cat) {
          for(let i=0;i<2;i++) oval(dark,s*22,head-3-i*5,13,5,1.7,2,s*.3);
          oval(dark,s*8,head+15,15,2.6,6,2,-s*.32);
        } else oval(dark,s*12,head+8,20,10,3,3,s*.32);
      }
      if(cat) {
        oval(dark,0,head+14,17,2.6,7,2);
        oval(0x48222b,0,head-5,25,4,2.9,3);
      } else {
        oval(0xbc5213,0,head-8,24,6,4,7);
        oval(gold,0,head-4,25,8,5,10);
      }
    } else if(kind==='roost') {
      for(const s of [-1,1]) pot(bark,s*15,22,0,6,44,1);
      pot(0x29386c,0,42,0,19,32,1);
      pot(gold,0,42,18,9,14,1);
      pot(ink,0,42,22,6,12,1);
      for(let i=0;i<3;i++) pot(i===2?0x68bbfa:blue,0,61+i*9,0,36-i*8,19,0,8);
      pot(gold,0,88,0,5,12,0);
    } else if(kind==='ruin') {
      for(const s of [-1,1]) {
        pot(0x817d82,s*14,6,0,18,12,1,4);
        pot(0xaaa39a,s*14,20+s*5,0,11,35+s*10,.83,7,s*.14);
      }
      pot(0xc2bdab,12,51,0,16,12,1,4,-.12);
      oval(0x6c8a37,11,57,1,12,4,10);
    } else {
      const castle=kind==='keep', mill=kind==='sawmill', army=kind==='recruiter';
      pot(0x96462b,0,7,0,36,12,1,4);
      pot(castle?0xb77852:ivory,0,29,0,33,40,1,4);
      pot(bark,0,20,24,11,29,1,4);
      for(const s of [-1,1]) {
        pot(bark,s*19,30,24,4,40,1,4);
        if(castle) {
          pot(0xd6a888,s*24,32,8,14,64,1,8);
          pot(0xbc3921,s*24,73,8,19,29,0,8);
        }
      }
      pot(army?0x296661:0xed5027,0,59,0,46,30,0,4);
      if(mill) {
        for(const s of [-1,1]) oval(ivory,0,44,34,4,32,3,s*.78);
        oval(gold,0,44,38,6,6,4);
      } else if(army||castle) {
        pot(bark,0,75,0,2,33,1);
        oval(0xff7623,13,85,0,15,7,2,-.2);
      } else pot(0x69454a,15,65,0,8,34,1,4);
    }
    ctx.putImageData(image,0,0);
    return canvas;
  }
  function get(kind,angle=0,step=0,size=160) {
    const key=[kind,angle,step,size].join('/');
    if(!cache.has(key)) {
      if(cache.size>=64) cache.delete(cache.keys().next().value);
      cache.set(key,render(kind,angle,step,size));
    }
    return cache.get(key);
  }
  return {get};
})();
