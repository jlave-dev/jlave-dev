import * as T from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
const canvas=document.querySelector('canvas');
const renderer=new T.WebGLRenderer({canvas,antialias:true,powerPreference:'low-power'});
renderer.setClearColor(0x04102c);renderer.setPixelRatio(Math.min(devicePixelRatio,1.6));
const scene=new T.Scene(),camera=new T.OrthographicCamera();
camera.position.set(7,8.5,10);camera.lookAt(0,0,0);camera.near=.1;camera.far=90;
scene.add(new T.HemisphereLight(0xf9f4ff,0x162954,1.7));
for(const [pos,color,intensity] of [[[-4,9,2],0xfff2fa,3.0],[[6,3,-4],0xa9bfff,1.4]]){const l=new T.DirectionalLight(color,intensity);l.position.set(...pos);scene.add(l)}
const material=new T.MeshPhysicalMaterial({roughness:.27,clearcoat:.8,clearcoatRoughness:.21});
const count=25,tiles=new T.InstancedMesh(new RoundedBoxGeometry(.984,2,.984,3,.095),material,count*count);
tiles.frustumCulled=false;scene.add(tiles);
const dummy=new T.Object3D(),color=new T.Color(),pointer=new T.Vector2(),ray=new T.Raycaster(),plane=new T.Plane(new T.Vector3(0,1,0),0),hit=new T.Vector3(),heights=new Float32Array(count*count);
const speed=new Float32Array(heights.length),rest=new Float32Array(heights.length);
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
let frame=0,lastFrame=0,remainder=0,contact=null,held=false,prevTouch=null;
for(let i=0;i<rest.length;i++){
 const x=i%count-12,z=Math.floor(i/count)-12,w=Math.sin(x*.53+z*.37)+.7*Math.cos(x*.36-z*.48);
 rest[i]=w*.21;
 const tone=T.MathUtils.clamp(.48+.19*w+.11*Math.sin(x*.81-z*.65),0,1);
 color.setHSL(.917+.045*tone,.92,.23+.22*tone,T.SRGBColorSpace);tiles.setColorAt(i,color);
}
const recordTile=12*count+11, playTile=12*count+12;
const quantTile=recordTile-1,exponents=[2,3,4];
let gridIndex=0,bpm=90;
const samples=new Map(),voices=new Set(),events=[],pulses=new Float64Array(count*count);
let audio,master,mode='idle',origin=0,nextStep=0,timer=0,beatAt=-1,beatNumber=0;
let pending=[],ready=null,generation=0,keyboardTile=recordTile;
const hot=new T.Color('#ff972b'),green=new T.Color('#61ee9a');
function regionCoordinates(id){
 const x=id%count-12,z=Math.floor(id/count)-12;
 const u=x*.819-z*.573,v=x*.573+z*.819;
 return {u,v};
}
const registerBounds={bass:[-7,1.1],lead:[1.1,7],pad:[-7,7],drum:[-7,7]};
const drumRegister=[0,4,3,7,1,5,6,2]; // Kicks, wood tones, snares, hats.
function soundFor(id){
 const {u,v}=regionCoordinates(id);
 const family=u < -1.2 ? 'drum' : u > 1.4 ? 'pad' : v > 1.1 ? 'lead' : 'bass';
 // Use the face center at rest so a ripple can never retune a playing tile.
 const depth=v-rest[id]*Math.hypot(camera.position.x,camera.position.z)/camera.position.y;
 const [top,bottom]=registerBounds[family];
 const rank=Math.max(0,Math.min(7,Math.floor(8*(bottom-depth)/(bottom-top))));
 return [family,family==='drum'?drumRegister[rank]:rank];
}
function sample(family,key){
 const name=family+key;if(samples.has(name))return samples.get(name);
 const sr=24000,tau=2*Math.PI,freq=[146.83,164.81,185,220,246.94,293.66,329.63,369.99][key];
 const length=family==='pad'?1.8:family==='drum'?0.43:0.72;
 const buf=audio.createBuffer(1,Math.ceil(sr*length),sr),a=buf.getChannelData(0);
 let seed=2345+key,prior=0;
 for(let i=0;i<a.length;i++){
  const t=i/sr,phase=tau*freq*t;
  seed=(Math.imul(seed,1664525)+1013904223)>>>0;const noise=seed/2147483648-1,high=(noise-prior)*.5;prior=noise;
  let y;
  if(family==='drum'){
   if(key%4===0)y=Math.sin(tau*((47+key)*t+2.5*(1-Math.exp(-36*t))))*Math.exp(-12*t);
   else if(key%4===1)y=(.65*high+.35*Math.sin(tau*184*t))*Math.exp(-19*t);
   else if(key%4===2)y=high*Math.exp(-(key===2?64:25)*t)*.8;
   else y=(Math.sin(tau*(360+key*26)*t)+.32*Math.sin(tau*728*t))*Math.exp(-42*t)*.6;
  }else if(family==='pad'){
   y=(Math.sin(phase)+.55*Math.sin(phase*1.502)+.32*Math.sin(phase*2.004))/1.87*(1-Math.exp(-8*t))*Math.exp(-1.8*t)*.48;
  }else if(family==='bass'){
   y=(Math.sin(phase*.5)+.23*Math.sin(phase))*Math.exp(-6*t)*.8;
  }else{
   y=(Math.sin(phase)+.32*Math.sin(2*phase)*Math.exp(-7*t)+.12*Math.sin(3*phase))*Math.exp(-5*t)*.65;
  }
  a[i]=y*Math.min(1,i/48,(a.length-i)/256);
 }
 samples.set(name,buf);return buf
}
const velocity=new Uint8Array(count*count).fill(96);
const clicks=new Set();
const tileLevels=new Map();
function hitTile(id,at){
 let level=tileLevels.get(id);
 if(!level){
  level=audio.createGain();level.gain.value=velocity[id]/127;
  level.connect(master);tileLevels.set(id,level)
 }
 const [family,key]=soundFor(id),src=audio.createBufferSource();
 src.buffer=sample(family,key);src.connect(level);voices.add(src);
 src.onended=()=>{voices.delete(src);src.disconnect()};src.start(at);
 pending.push({id,at})
}
function clickBeat(at,accent){
 const tone=audio.createOscillator(),env=audio.createGain();
 tone.frequency.value=accent?1260:900;env.gain.setValueAtTime(.0001,at);
 env.gain.exponentialRampToValueAtTime(accent?.071:.046,at+.002);
 env.gain.exponentialRampToValueAtTime(.0001,at+.033);
 tone.connect(env);env.connect(master);clicks.add(tone);
 tone.onended=()=>{clicks.delete(tone);tone.disconnect();env.disconnect()};
 tone.start(at);tone.stop(at+.035)
}
function quietClicks(){for(const tone of clicks)tone.stop();clicks.clear()}
function stop(){
 mode='idle';clearInterval(timer);timer=0;beatAt=-1;pending=[];quietClicks();
 for(const src of voices){try{src.stop()}catch{}}voices.clear();wake()
}
const stepDuration=()=>15/bpm;
function setTempo(value){
 if(value===bpm)return;
 // Anchor at the first unscheduled sixteenth; audio already queued keeps its timing.
 const anchor=origin+nextStep*stepDuration();bpm=value;origin=anchor-nextStep*stepDuration();wake()
}
function schedule(){
 if(mode==='idle')return;
 const now=audio.currentTime,dt=stepDuration();
 nextStep=Math.max(nextStep,Math.ceil((now-.035-origin)/dt));
 while(origin+nextStep*dt<=now+.075){
  const at=Math.max(now,origin+nextStep*dt);
  if(nextStep%4===0){
   pending.push({n:nextStep/4,at});
   if(mode==='record')clickBeat(at,nextStep%16===0)
  }
  nextStep++
 }
 for(const e of events){
  const missed=(now-.035-origin)/dt-e.next;
  if(missed>0)e.next+=16*Math.ceil(missed/16);
  const at=origin+e.next*dt;
  if(at<=now+.075){hitTile(e.id,Math.max(now,at));e.next+=16}
 }
}
function start(newMode){
 origin=audio.currentTime;nextStep=0;mode=newMode;
 for(const e of events)e.next=e.step;
 schedule();timer=setInterval(schedule,20);wake()
}
function activate(id,stamp){
 const now=audio.currentTime;
 if(id===recordTile){
  if(mode==='record')stop();else if(mode==='play'){mode='record';
   for(const e of pending)if(e.n!==undefined&&e.at>now)clickBeat(e.at,e.n%4===0)
  }else start('record');
 }else if(id===playTile){
  if(mode==='play')stop();else if(mode==='record'){mode='play';quietClicks()}else start('play');
 }else{
  hitTile(id,now);
  if(mode==='record'){
   const pressedAt=now-Math.max(0,performance.now()-stamp)/1000;
   const position=Math.max(0,(pressedAt-origin)/stepDuration());
   const spacing=16/(2**exponents[gridIndex]);
   const tick=Math.round(position/spacing)*spacing;
   const event={id,step:tick%16,next:(Math.floor(position/16)+1)*16+tick%16};
   events.push(event)
  }
 }
 wake()
}
async function tap(id,stamp=performance.now()){
 if(id===quantTile){
  gridIndex=(gridIndex+1)%exponents.length;
  canvas.setAttribute('aria-description','Quantization: '+(2**exponents[gridIndex])+' divisions per bar.');
  wake();return
 }
 const ticket=generation;
 try{
  if(!audio){audio=new AudioContext({latencyHint:"interactive"});master=audio.createDynamicsCompressor();master.threshold.value=-14;master.ratio.value=6;const gain=audio.createGain();gain.gain.value=.56;master.connect(gain);gain.connect(audio.destination)}
  if(audio.state!=='running'){ready??=audio.resume().finally(()=>ready=null);await ready}
  if(ticket===generation&&!document.hidden)activate(id,stamp)
 }catch(err){console.error('Unable to start block audio',err)}
}
function updateLights(){
 if(!audio)return;
 const now=audio.currentTime;
 pending=pending.filter(e=>{
  if(e.at>now)return true;
  if(e.n!==undefined){beatNumber=e.n;beatAt=e.at}else{pulses[e.id]=e.at+1;speed[e.id]=Math.max(-6,speed[e.id]-2.5)}
  return false;
 })
}
function light(id){
 if(!audio)return;
 const now=audio.currentTime;
 const flash=Math.max(0,1-(now-(pulses[id]-1))/.30);
 if(flash)color.lerp(highlightColors[id],flash);
 if(mode==='record'&&id===recordTile){const a=Math.max(0,1-(now-beatAt)/.26);if(a>0)color.lerp(beatNumber%4===0?hot:green,Math.sqrt(a))}
 if(mode==='play'&&id===playTile){const a=Math.max(0,1-(now-beatAt)/.23);color.lerp(highlightColors[id],.15+.55*a)}
}
document.addEventListener('visibilitychange',()=>{if(document.hidden){generation++;stop()}});

function step(dt){
 let moving=false;
 for(let i=0;i<heights.length;i++){
  const x=i%count,z=Math.floor(i/count),h=heights[i];
  const adjacent=(x?heights[i-1]:h)+(x<count-1?heights[i+1]:h)+(z?heights[i-count]:h)+(z<count-1?heights[i+count]:h)-4*h;
  const d2=contact?(x-12-contact.x)**2+(z-12-contact.z)**2:Infinity;
  const pressure=d2<4?Math.exp(-1.5*d2)*(held?38:12):0;
  const a=88*adjacent-23*h-4.4*speed[i]-pressure;

  speed[i]+=a*dt;
  if(Math.abs(speed[i])>.001||Math.abs(a)>.015)moving=true;
 }
 for(let i=0;i<heights.length;i++)heights[i]+=speed[i]*dt;
 return moving;
}
const regionInk={
 drum:new T.Color('#0869ff'),lead:new T.Color('#9022ff'),
 bass:new T.Color('#fa146d'),pad:new T.Color('#00c9a2')
};
const restingColors=Array.from(rest,(height,id)=>{
 const {u,v}=regionCoordinates(id);
 const blend=(coordinate,boundary)=>T.MathUtils.smoothstep(coordinate,boundary-1.15,boundary+1.15);
 const middle=regionInk.bass.clone().lerp(regionInk.lead,blend(v,1.1));
 const base=regionInk.drum.clone().lerp(middle,blend(u,-1.2)).lerp(regionInk.pad,blend(u,1.4));
 // A tile keeps its finish across reloads, lighting changes and playback.
 const seed=Math.imul(id+1,0x9e3779b1)>>>0;
 const hash=Math.imul(seed^(seed>>>16),0x85ebca6b)>>>0;
 const hue=((hash&255)/255-.5)*.016;
 const light=(((hash>>>8)&255)/255-.5)*.04;
 const hsl=base.getHSL({},T.SRGBColorSpace);
 return base.setHSL(hsl.h+hue,hsl.s,hsl.l+light,T.SRGBColorSpace).multiplyScalar(.88+.72*height);
});
const highlightColors=restingColors.map(base=>{
 const {h,s,l}=base.getHSL({},T.SRGBColorSpace);
 return new T.Color().setHSL(h,s,l+(1-l)*.48,T.SRGBColorSpace);
});
// Matching radial rings keep every bevel vertex paired as the silhouette changes.
function symbolGeometry(kind){
 const positions=[],indices=[],segments=96;
 const rings=[[.017,-.005],[.022,.016],[.022,.043],[.018,.056],[.010,.065],[0,.068]];
 for(const [lip,height] of rings){
  for(let i=0;i<segments;i++){
   const angle=i*2*Math.PI/segments,x=Math.cos(angle),z=Math.sin(angle);
   let radius=.132;
   if(kind==='stop')radius=.12/Math.max(Math.abs(x),Math.abs(z));
   if(kind==='play')radius=1/Math.max(-x/.103,(x+1.83*Math.abs(z))/.153);
   positions.push(x*(radius+lip),height,z*(radius+lip));
  }
 }
 const center=positions.length/3;
 positions.push(0,.068,0);
 for(let i=0;i<segments;i++){
  const next=(i+1)%segments;
  for(let ring=0;ring<rings.length-1;ring++){
   const a=ring*segments+i,b=ring*segments+next;
   indices.push(a,a+segments,b,b,a+segments,b+segments);
  }
  const top=(rings.length-1)*segments;
  indices.push(top+i,center,top+next);
 }
 const geometry=new T.BufferGeometry();
 geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
 geometry.setIndex(indices);geometry.computeVertexNormals();
 return geometry;
}
const pip=new T.SphereGeometry(1,20,12);
// Tint only the bevel facing away from the camera, following the tile's own hue.
function shadeRearEdge(geometry){
 const normal=geometry.getAttribute('normal');
 const tints=new Float32Array(normal.count*3);
 const rear=new T.Vector2(-camera.position.x,-camera.position.z).normalize();
 for(let i=0;i<normal.count;i++){
  const facing=normal.getX(i)*rear.x+normal.getZ(i)*rear.y;
  const shade=1-.48*T.MathUtils.smoothstep(facing,0,.85);
  tints.fill(shade,i*3,i*3+3);
 }
 geometry.setAttribute('color',new T.BufferAttribute(tints,3));
 return geometry;
}
const stopGeometry=shadeRearEdge(symbolGeometry('stop'));
shadeRearEdge(pip);
function control(tile){
 const root=new T.Group();
 const finish=material.clone();
 finish.vertexColors=true;
 scene.add(root);
 return {tile,root,finish};
}
const gridControl=control(quantTile),recordControl=control(recordTile),playControl=control(playTile);
const controls=new Map([gridControl,recordControl,playControl].map(c=>[c.tile,c]));
function addSymbol(control,kind){
 const geometry=shadeRearEdge(symbolGeometry(kind));
 for(const attribute of ['position','normal','color']){
  geometry.morphAttributes[attribute]=[stopGeometry.getAttribute(attribute)];
 }
 const mesh=new T.Mesh(geometry,control.finish);
 mesh.position.y=1;mesh.scale.set(1.1,1.24,1.1);
 control.root.add(mesh);
 return mesh;
}
const recordSymbol=addSymbol(recordControl,'record'),playSymbol=addSymbol(playControl,'play');
const dots=[];
for(let row=0;row<4;row++)for(let col=0;col<4;col++){
 const dot=new T.Mesh(pip,gridControl.finish);
 gridControl.root.add(dot);
 dots.push(dot);
}
const grids=exponents.map(exponent=>dots.filter((dot,i)=>{
 const col=i%4,row=Math.floor(i/4);
 return (exponent>=3||col===1||col===2)&&(exponent===4||row===1||row===2);
}));
const progress={record:0,play:0,columns:0,rows:0};
function animateControls(dt){
 let animating=false;
 function advance(key,enabled){
  const target=Number(enabled),value=progress[key],step=reduced.matches?1:dt/.18;
  progress[key]=value+T.MathUtils.clamp(target-value,-step,step);
  if(progress[key]!==target)animating=true;
  return T.MathUtils.smoothstep(progress[key],0,1);
 }
 recordSymbol.morphTargetInfluences[0]=advance('record',mode==='record');
 playSymbol.morphTargetInfluences[0]=advance('play',mode==='play');
 const columns=advance('columns',gridIndex>=1),rows=advance('rows',gridIndex===2);
 dots.forEach((dot,i)=>{
  const x=i%4-1.5,z=Math.floor(i/4)-1.5;
  const outerX=Math.abs(x)>1,outerZ=Math.abs(z)>1;
  const size=.057*Math.min(outerX?columns:1,outerZ?rows:1);
  dot.visible=size>.0001;
  dot.scale.set(size,size*.91,size);
  dot.position.set((outerX?Math.sign(x)*(.5+columns):x)*.15,.995,(outerZ?Math.sign(z)*(.5+rows):z)*.15);
 });
 return animating;
}
const litDot=gridControl.finish.clone();
litDot.emissive.copy(green);
function updateGridLights(){
 const selected=grids[gridIndex];
 let active=-1;
 if(mode==='record'){
  const duration=stepDuration()*16/selected.length;
  const position=Math.max(0,(audio.currentTime-origin)/duration);
  active=Math.floor(position)%selected.length;
  const elapsed=(position%1)*duration;
  const intensity=1-T.MathUtils.smoothstep(elapsed,0,Math.min(.23,duration));
  litDot.color.copy(gridControl.finish.color).lerp(green,intensity);
  litDot.emissiveIntensity=intensity*.8;
 }
 dots.forEach(dot=>dot.material=dot===selected[active]?litDot:gridControl.finish);
}
function draw(now){
 const animating=animateControls(Math.max(0,(now-lastFrame)/1000));
 frame=0;updateLights();remainder+=Math.min(.05,(now-lastFrame)/1000);lastFrame=now;
 let moving=true;
 while(remainder>=1/120){moving=step(1/120);remainder-=1/120}
 for(let i=0;i<heights.length;i++){
  const x=i%count,z=Math.floor(i/count),h=heights[i];
  const dx=(heights[x<count-1?i+1:i]-heights[x?i-1:i])*.5;
  const dz=(heights[z<count-1?i+count:i]-heights[z?i-count:i])*.5;
  dummy.rotation.set(reduced.matches?0:-Math.atan(dz)*.6,0,reduced.matches?0:Math.atan(dx)*.6);
  let settingHeight=0;
  if(i===playTile)settingHeight=(bpm-90)*.018;
  else if(i!==recordTile&&i!==quantTile){
   const delta=velocity[i]-96;
   settingHeight=delta*(delta<0?.36/95:.54/31);
  }
  dummy.position.set(x-12+Math.sin(dummy.rotation.z),-1+rest[i]+settingHeight+(reduced.matches?0:h),z-12-Math.sin(dummy.rotation.x));
  const radius2=contact?(x-12-contact.x)**2+(z-12-contact.z)**2:Infinity;
  const focus=(held?1:.82)*Math.exp(-1.05*radius2);
  const response=Math.min(1,Math.max(focus,reduced.matches?0:Math.abs(h)*1.5));
  color.copy(restingColors[i]);
  color.lerp(highlightColors[i],T.MathUtils.smoothstep(response,.025,.96));
  light(i);tiles.setColorAt(i,color);
  dummy.updateMatrix();tiles.setMatrixAt(i,dummy.matrix);
  const control=controls.get(i);
  if(control){
   control.root.position.copy(dummy.position);control.root.quaternion.copy(dummy.quaternion);
   control.finish.color.copy(color).lerp(highlightColors[i],.22);
  }
 }
 updateGridLights();
 tiles.instanceColor.needsUpdate=true;tiles.instanceMatrix.needsUpdate=true;renderer.render(scene,camera);
 if(animating||moving||mode!=='idle'||pending.length|| (audio&&pulses.some(v=>v>audio.currentTime+.7)))frame=requestAnimationFrame(draw)
}
function wake(){if(!frame){lastFrame=performance.now()-9;frame=requestAnimationFrame(draw)}}
function resize(){
 const w=innerWidth,h=innerHeight;
 renderer.setSize(w,h,false);
 const half=Math.min(5.7,8*h/w),halfWidth=half*w/h;
 const center=new T.Vector3();
 if(w<=600||(h<=600&&matchMedia('(pointer: coarse)').matches)){
  // Frame the midpoint of the outer control faces in camera space.
  center.set(-1,(rest[quantTile]+rest[playTile])/2,0);
  camera.worldToLocal(center);
 }
 camera.left=center.x-halfWidth;camera.right=center.x+halfWidth;
 camera.top=center.y+half;camera.bottom=center.y-half;
 camera.updateProjectionMatrix();camera.updateMatrixWorld();wake()
}
function follow(e){
 if(e.isPrimary===false)return;
 pointer.set(e.clientX/innerWidth*2-1,1-e.clientY/innerHeight*2);ray.setFromCamera(pointer,camera);ray.ray.intersectPlane(plane,hit);
 const p={x:hit.x,z:hit.z,time:e.timeStamp};
 if(prevTouch){
  const dx=p.x-prevTouch.x,dz=p.z-prevTouch.z,len=dx*dx+dz*dz;
  const rate=Math.sqrt(len)/Math.max(.008,(p.time-prevTouch.time)/1000);
  const impulse=Math.min(3,Math.sqrt(len))*(held?1:.42)*Math.min(9,rate*.45);
  if(len>0&&len<100)for(let i=0;i<speed.length;i++){
   const x=i%count-12-prevTouch.x,z=Math.floor(i/count)-12-prevTouch.z,u=T.MathUtils.clamp((x*dx+z*dz)/len,0,1);
   const dist=(x-u*dx)**2+(z-u*dz)**2;
   if(dist<2)speed[i]=Math.max(-14,speed[i]-impulse*Math.exp(-2.5*dist));
  }
 }
 prevTouch=contact=p;wake()
}
function release(){held=false;prevTouch=contact=null;wake()}
const gestures=new Map();
const pickProxy=new T.Mesh(tiles.geometry,material),intersections=[];
function pickTile(e){
 pointer.set(2*e.clientX/innerWidth-1,1-2*e.clientY/innerHeight);ray.setFromCamera(pointer,camera);
 if(!ray.ray.intersectPlane(plane,hit))return;
 const cx=Math.round(hit.x)+12,cz=Math.round(hit.z)+12;
 let best=Infinity,result;
 for(let z=Math.max(0,cz-2);z<=Math.min(count-1,cz+2);z++)for(let x=Math.max(0,cx-2);x<=Math.min(count-1,cx+2);x++){
  const id=z*count+x;tiles.getMatrixAt(id,pickProxy.matrixWorld);intersections.length=0;pickProxy.raycast(ray,intersections);
  for(const h of intersections)if(h.distance<best){result=id;best=h.distance}
 }
 return result
}
canvas.onpointerdown=e=>{
 const id=pickTile(e);if(id===undefined)return;
 const g={id,y:e.clientY,initial:id===playTile?bpm:velocity[id],drag:false,waiting:e.pointerType!=='mouse'&&audio?.state!=='running',stamp:e.timeStamp};
 gestures.set(e.pointerId,g);canvas.setPointerCapture(e.pointerId);
 if(e.isPrimary){held=true;prevTouch=null;follow(e)}
 if(id!==playTile&&!g.waiting)tap(id,g.stamp)
};
canvas.onpointermove=e=>{
 follow(e);const g=gestures.get(e.pointerId);if(!g||g.id===recordTile||g.id===quantTile)return;
 const dy=g.y-e.clientY;
 if(!g.drag&&Math.abs(dy)<6)return;g.drag=true;
 const tempo=g.id===playTile;
 const value=T.MathUtils.clamp(Math.round(g.initial+dy*(tempo?50:126)/Math.min(220,innerHeight*.45)),tempo?70:1,tempo?120:127);
 if(tempo)setTempo(value);else{
  velocity[g.id]=value;wake();
  tileLevels.get(g.id)?.gain.setTargetAtTime(value/127,audio.currentTime,.008)
 }
};
function finishGesture(e,cancel){
 const g=gestures.get(e.pointerId);if(!g)return;gestures.delete(e.pointerId);
 if(!cancel&&((g.id===playTile&&!g.drag)||(g.id!==playTile&&g.waiting)))tap(g.id,g.stamp);
 if(e.isPrimary)release()
}
canvas.onpointerup=e=>finishGesture(e,false);
canvas.onpointercancel=canvas.onlostpointercapture=e=>finishGesture(e,true);
canvas.onkeydown=e=>{
 const offsets={ArrowLeft:-1,ArrowRight:1,ArrowUp:-count,ArrowDown:count};
 if(e.key in offsets){e.preventDefault();keyboardTile=Math.max(0,Math.min(count*count-1,keyboardTile+offsets[e.key]));contact={x:keyboardTile%count-12,z:Math.floor(keyboardTile/count)-12};wake()}
 else if((e.key==='Enter'||e.key===' ')&&!e.repeat){e.preventDefault();tap(keyboardTile)}
};
canvas.onpointerleave=()=>{if(!held)release()};
window.onblur=release;window.onresize=resize;resize();
