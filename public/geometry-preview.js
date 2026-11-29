/* Local GLB preview. The primary renderer is the open-source model-viewer bundle.
 * No CDN requests. The fallback supports ordinary uncompressed triangle GLB files. */
(() => {
  const identity = () => [1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
  const mul = (a,b) => Array.from({length:16},(_,i)=>{const r=i%4,c=i>>2;return [0,1,2,3].reduce((v,k)=>v+a[r+4*k]*b[k+4*c],0)});
  function matrix(n) {
    if(n.matrix) return n.matrix;
    const [x,y,z,w]=n.rotation||[0,0,0,1], [a,b,c]=n.scale||[1,1,1], [u,v,t]=n.translation||[0,0,0];
    return [(1-2*y*y-2*z*z)*a,(2*x*y+2*z*w)*a,(2*x*z-2*y*w)*a,0,(2*x*y-2*z*w)*b,(1-2*x*x-2*z*z)*b,(2*y*z+2*x*w)*b,0,(2*x*z+2*y*w)*c,(2*y*z-2*x*w)*c,(1-2*x*x-2*y*y)*c,0,u,v,t,1];
  }
  function parse(buffer) {
    const d=new DataView(buffer); if(d.byteLength<20||d.getUint32(0,true)!==0x46546c67||d.getUint32(4,true)!==2) throw Error('不是 GLB 2.0 文件');
    let j, bin; for(let p=12;p+8<=d.byteLength;) {const len=d.getUint32(p,true),type=d.getUint32(p+4,true);p+=8;if(p+len>d.byteLength)throw Error('GLB 数据不完整'); if(type===0x4e4f534a)j=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,p,len)));if(type===0x004e4942)bin=new DataView(buffer,p,len);p+=len;}
    if(!j||!bin)throw Error('缺少网格数据');
    function read(id, components) {const a=j.accessors[id],v=j.bufferViews?.[a.bufferView];if(!v||v.buffer!==0||a.sparse||v.extensions)throw Error('该压缩或稀疏模型需要完整 model-viewer 渲染器');const sizes={5121:1,5123:2,5125:4,5126:4}, size=sizes[a.componentType];if(!size||a.count>2000000)throw Error('不支持的访问器或模型过大');const method={5121:'getUint8',5123:'getUint16',5125:'getUint32',5126:'getFloat32'}[a.componentType],off=(v.byteOffset||0)+(a.byteOffset||0),stride=v.byteStride||components*size;return Array.from({length:a.count*components},(_,i)=>bin[method](off+Math.floor(i/components)*stride+(i%components)*size,true));}
    const tris=[];let min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];
    function visit(id,parent,depth=0) {if(depth>64)throw Error('场景层级过深');const n=j.nodes[id],m=mul(parent,matrix(n));if(n.mesh!==undefined)for(const p of j.meshes[n.mesh].primitives){if((p.mode??4)!==4||p.attributes.POSITION===undefined)continue;const raw=read(p.attributes.POSITION,3),verts=[];for(let i=0;i<raw.length;i+=3){let x=raw[i],y=raw[i+1],z=raw[i+2],q=[m[0]*x+m[4]*y+m[8]*z+m[12],m[1]*x+m[5]*y+m[9]*z+m[13],m[2]*x+m[6]*y+m[10]*z+m[14]];if(!q.every(Number.isFinite))throw Error('非法顶点');q.forEach((v,k)=>{min[k]=Math.min(min[k],v);max[k]=Math.max(max[k],v)});verts.push(q)}const idx=p.indices===undefined?verts.map((_,i)=>i):read(p.indices,1), step=Math.max(1,Math.ceil(idx.length/3/18000));for(let i=0;i+2<idx.length&&tris.length<30000;i+=step*3){const t=[verts[idx[i]],verts[idx[i+1]],verts[idx[i+2]]];if(t.every(Boolean))tris.push(t)}}for(const child of n.children||[])visit(child,m,depth+1);}
    const roots=j.scenes?.[j.scene||0]?.nodes||[]; roots.forEach(n=>visit(n,identity()));if(!tris.length)throw Error('未找到可预览的三角网格');return {tris,min,max};
  }
  async function fallback(host,url) {
    const status=document.createElement('p');status.className='geometry-status';status.textContent='正在读取网格…';host.append(status);
    try {const r=await fetch(url);if(!r.ok)throw Error(`HTTP ${r.status}`);const len=Number(r.headers.get('content-length'));if(len>50*1024*1024)throw Error('基础预览限制 50 MB');const {tris,min,max}=parse(await r.arrayBuffer());if(!host.isConnected)return;
      const c=document.createElement('canvas');c.className='geometry-canvas';c.width=900;c.height=540;c.setAttribute('aria-label','交互式三维网格预览');host.prepend(c);const ctx=c.getContext('2d');let yaw=.8,pitch=.35,zoom=1;const center=min.map((v,i)=>(v+max[i])/2),size=Math.max(...max.map((v,i)=>v-min[i]))||1;
      function draw(){ctx.fillStyle='#111c2c';ctx.fillRect(0,0,c.width,c.height);const scale=330/size*zoom,cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);const project=p=>{const x=p[0]-center[0],y=p[1]-center[1],z=p[2]-center[2],a=x*cy-z*sy,b=x*sy+z*cy;return [c.width/2+a*scale,c.height/2-(y*cp-b*sp)*scale,y*sp+b*cp]};const projected=tris.map(t=>t.map(project)).sort((a,b)=>a.reduce((s,p)=>s+p[2],0)-b.reduce((s,p)=>s+p[2],0));for(const t of projected){ctx.beginPath();ctx.moveTo(t[0][0],t[0][1]);ctx.lineTo(t[1][0],t[1][1]);ctx.lineTo(t[2][0],t[2][1]);ctx.closePath();const area=(t[1][0]-t[0][0])*(t[2][1]-t[0][1])-(t[1][1]-t[0][1])*(t[2][0]-t[0][0]);ctx.fillStyle=area>0?'#456c91':'#315575';ctx.fill();ctx.strokeStyle='#82a6c34d';ctx.lineWidth=.55;ctx.stroke()}}
      c.onpointerdown=e=>{c.setPointerCapture(e.pointerId)};c.onpointermove=e=>{if(c.hasPointerCapture(e.pointerId)){yaw+=e.movementX*.012;pitch=Math.max(-1.5,Math.min(1.5,pitch+e.movementY*.012));draw()}};c.addEventListener('wheel',e=>{e.preventDefault();zoom=Math.max(.2,Math.min(8,zoom*Math.exp(-e.deltaY*.001)));draw()},{passive:false});c.ondblclick=()=>{yaw=.8;pitch=.35;zoom=1;draw()};draw();status.textContent='基础网格预览 · 拖动旋转 / 滚轮缩放 / 双击复位 · 包围盒 '+max.map((v,i)=>(v-min[i]).toPrecision(4)).join(' × ')+'（源坐标单位）';
    }catch(e){status.textContent='无法预览：'+e.message+'。仍可下载原始文件。';}
  }
  if (typeof module !== 'undefined' && module.exports) { module.exports = { parse }; return; }
  window.openGeometryPreview=(host,url,name)=>{
    if(customElements.get('model-viewer')){const v=document.createElement('model-viewer');v.className='geometry-model';v.src=url;v.alt=name;v.setAttribute('camera-controls','');v.setAttribute('touch-action','pan-y');v.setAttribute('shadow-intensity','0.8');v.setAttribute('environment-image','neutral');v.addEventListener('error',()=>{if(v.isConnected){v.remove();fallback(host,url)}},{once:true});host.append(v);}
    else fallback(host,url);
  };
})();
