import * as THREE from './vendor/three.module.js';
import { GLTFLoader } from './vendor/loaders/GLTFLoader.js';

const root = document.getElementById('ical');
if (root && !root.dataset.viewerMounted) {
  root.dataset.viewerMounted = 'true';
  const stage = document.getElementById('ical-stage');
  const book = document.getElementById('ical-book');
  const mount = document.getElementById('ical-canvas');
  const fallback = document.getElementById('ical-fallback');
  const reserve = document.getElementById('ical-final-reserve');
  const enter = document.getElementById('ical-enter');
  const prev = document.getElementById('ical-prev');
  const next = document.getElementById('ical-next');
  const thumbs = document.getElementById('ical-thumbs');
  const caption = document.getElementById('ical-caption');
  const month = document.getElementById('ical-month-label');
  const count = document.getElementById('ical-count');
  const live = document.getElementById('ical-live');
  const hint = document.getElementById('ical-hint');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const asset = name => new URL('./' + name, import.meta.url).href;
  const pages = [
    { label:'Portada', front:'portada-2027' },
    { label:'Enero', upper:'enero-lamina', front:'enero-calendario' },
    { label:'Febrero', upper:'febrero-lamina', front:'febrero-calendario' },
    { label:'Marzo', upper:'marzo-lamina', front:'marzo-calendario' },
    { label:'Contraportada' }
  ];
  const names = ['Cover_Open','January_Open','February_Open','March_Open'];
  const nodes = ['Cover_Sup','Enero_Calendario','Febrero_Calendario','Marzo_Calendario'];
  const max = pages.length - 1;
  const clamp = (x,a,b) => Math.min(b,Math.max(a,x));
  const pad = n => String(n).padStart(2,'0');
  let renderer, camera, scene, mixer, actions=[], clips=[], hinges=[], world;
  let progress=0,target=0,displayed=-1,mode='landing',ready=false,drag=null;
  let tween=null,last=0,mouseX=0,mouseY=0,tiltX=0,tiltY=0;
  let wheelAt=0,raf=0,dirty=true,contextLost=false;
  const buttons = pages.map((p,i)=>{
    const b=document.createElement('button');
    b.type='button'; b.className='ical-thumb'; b.style.setProperty('--i',i);
    b.setAttribute('aria-label','Ir a '+p.label);
    if(p.front){ const img=document.createElement('img');img.src=asset('preview/'+(p.upper||p.front)+'-thumb.webp');img.alt='';img.draggable=false;b.append(img); }
    else { const mark=document.createElement('span');mark.className='ical-thumb-reserve';mark.textContent='IE';b.append(mark); }
    const label=document.createElement('span');label.className='ical-thumb-label';label.textContent=p.label;b.append(label);
    b.addEventListener('click',()=>goTo(i));thumbs.append(b);return b;
  });
  function staticPage(i) {
    if(fallback.dataset.page===String(i))return;
    fallback.dataset.page=i; fallback.replaceChildren();
    const p=pages[i];
    for(const file of [p.upper,p.front].filter(Boolean)){
      const img=document.createElement('img');img.src=asset('preview/'+file+'.jpg');img.alt=p.label;img.draggable=false;fallback.append(img);
    }
    fallback.classList.toggle('is-open',i>0);
    fallback.classList.toggle('is-final',i===max);
  }
  function sync(i,announce=false) {
    i=clamp(i,0,max);
    if(displayed!==i){
      if(displayed>=0){caption.classList.remove('is-swapping');void caption.offsetWidth;caption.classList.add('is-swapping');}
      displayed=i;month.textContent=pages[i].label;count.textContent=pad(i+1)+' / '+pad(pages.length);
      buttons.forEach((b,j)=>{b.classList.toggle('is-active',j===i);if(j===i)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
    }
    prev.disabled=target<=0; next.disabled=target>=max;
    prev.classList.toggle('is-disabled',prev.disabled);next.classList.toggle('is-disabled',next.disabled);
    reserve.hidden=!(progress>=max-.0001 && !tween);
    if(announce)live.textContent=pages[i].label+', página '+(i+1)+' de '+pages.length;
    staticPage(i);
  }
  function frame() {
    if(!renderer||contextLost||!world)return;
    const w=stage.clientWidth,h=stage.clientHeight;if(!w||!h)return;
    // Keep the entire A4 (or two A4s) in frame; the pivot stays fixed in model coordinates.
    const upper=Math.max(0,...hinges.map(o=>-2*(1-2*o.quaternion.x**2)));
    const cy=(upper-2)/2, aspect=w/h;
    const landingScale=mode==='landing'?1.12:1;
    const half=Math.max(1.20,1.58/aspect,(2+upper)*.56)*landingScale;
    camera.left=-half*aspect;camera.right=half*aspect;camera.top=half;camera.bottom=-half;
    camera.position.set(0,cy+.18,8);camera.lookAt(0,cy,0);camera.updateProjectionMatrix();
  }
  function resize(){
    if(renderer&&!contextLost){const w=stage.clientWidth,h=stage.clientHeight;if(w&&h){renderer.setSize(w,h,false);frame();dirty=true;}}
  }
  function apply(p){
    progress=clamp(p,0,max);
    if(mixer){actions.forEach((a,i)=>{a.paused=true;a.time=clamp(progress-i,0,1)*clips[i].duration;});mixer.update(0);frame();}
    sync(Math.round(progress));dirty=true;
  }
  function markEntered(){
    if(mode==='entered')return;
    mode='entered';root.dataset.state='entered';enter.classList.remove('is-visible');enter.hidden=true;
    thumbs.classList.add('is-shown');setTimeout(()=>thumbs.classList.add('is-settled'),600);
    dirty=true;frame();
  }
  function goTo(i){
    i=clamp(Math.round(i),0,max);
    if(mode!=='entered')markEntered();
    target=i; tween=null;
    if(motion.matches||!ready||Math.abs(i-progress)<.0001){apply(i);sync(i,true);return;}
    tween={from:progress,to:i,start:performance.now(),duration:Math.max(160,Math.abs(i-progress)*800)};
    if(i>0)hint.classList.add('is-dismissed');
    sync(Math.round(progress));reserve.hidden=true;
  }
  function step(delta){goTo(target+delta);}
  enter.addEventListener('click',()=>goTo(1));
  prev.addEventListener('click',()=>step(-1)); next.addEventListener('click',()=>step(1));
  book.addEventListener('keydown',e=>{
    if(e.target.closest('[data-ical-open-modal]'))return;
    let i;
    if(['ArrowRight','ArrowDown','PageDown'].includes(e.key))i=target+1;
    else if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key))i=target-1;
    else if(e.key==='Home')i=0;else if(e.key==='End')i=max;
    else if(e.key==='Enter'||e.key===' ')i=target<max?target+1:target-1;
    else return;
    e.preventDefault();goTo(i);
  });
  book.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('[data-ical-open-modal]'))return;
    tween=null;target=Math.round(progress);drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:progress,height:Math.max(100,stage.clientHeight*.65),moved:false,lastY:e.clientY,lastT:performance.now(),v:0};
    try{book.setPointerCapture(e.pointerId);}catch{}
    book.classList.add('is-dragging');e.preventDefault();
  });
  book.addEventListener('pointermove',e=>{
    if(!drag||drag.id!==e.pointerId)return;
    const dy=drag.y-e.clientY;
    if(Math.abs(dy)>7||Math.abs(drag.x-e.clientX)>7)drag.moved=true;
    if(!drag.moved)return;
    if(mode==='landing')markEntered();
    const now=performance.now(),dt=now-drag.lastT;
    if(dt>0){drag.v=(drag.lastY-e.clientY)/dt/drag.height*1000;drag.lastY=e.clientY;drag.lastT=now;}
    apply(drag.start+dy/drag.height);
  });
  function release(e,cancel=false){
    if(!drag||drag.id!==e.pointerId)return;
    const d=drag;drag=null;book.classList.remove('is-dragging');
    if(cancel){goTo(Math.round(progress));return;}
    if(!d.moved){goTo(target<max?target+1:target);return;}
    const v=performance.now()-d.lastT<100?d.v:0;
    goTo(Math.round(progress+clamp(v*.18,-.55,.55)));
  }
  book.addEventListener('pointerup',e=>release(e));
  book.addEventListener('pointercancel',e=>release(e,true));
  book.addEventListener('wheel',e=>{
    if(Math.abs(e.deltaY)<18||e.ctrlKey)return;
    e.preventDefault();const now=performance.now();if(now-wheelAt<650)return;
    wheelAt=now;step(Math.sign(e.deltaY));
  },{passive:false});
  stage.addEventListener('pointermove',e=>{
    if(!fine.matches||motion.matches||drag)return;
    const r=stage.getBoundingClientRect();mouseX=clamp((e.clientX-r.left)/r.width*2-1,-1,1);mouseY=clamp((e.clientY-r.top)/r.height*2-1,-1,1);
  });
  stage.addEventListener('pointerleave',()=>{mouseX=mouseY=0;});
  function render(now){
    if(!root.isConnected){dispose();return;}
    raf=requestAnimationFrame(render);
    const dt=Math.min(64,now-last||16);last=now;
    if(tween){
      const f=clamp((now-tween.start)/tween.duration,0,1);
      const next=tween.from+(tween.to-tween.from)*f;
      if(f>=1){const end=tween.to;tween=null;apply(end);sync(end,true);}else apply(next);
    }
    if(!renderer||contextLost||!world)return;
    // Restrained whole-calendar parallax; do not modify any hinge animation.
    const a=1-Math.exp(-dt/180);
    const tx=motion.matches||drag||tween?0:mouseY*.035;
    const ty=motion.matches||drag||tween?0:mouseX*.045;
    const nx=tiltX+(tx-tiltX)*a,ny=tiltY+(ty-tiltY)*a;
    if(Math.abs(nx-tiltX)+Math.abs(ny-tiltY)>.00001){tiltX=nx;tiltY=ny;world.rotation.set(tiltX,tiltY,0);dirty=true;}
    if(dirty){renderer.render(scene,camera);dirty=false;}
  }
  const ro=new ResizeObserver(resize);ro.observe(stage);
  function dispose(){cancelAnimationFrame(raf);ro.disconnect();renderer?.dispose();}
  window.addEventListener('pagehide',()=>{ if(!root.isConnected)dispose(); },{once:true});
  staticPage(0);sync(0);enter.classList.add('is-visible');
  window.__icalendario={getProgress:()=>progress,getMode:()=>mode,getScale:()=>1,goTo,enter:()=>goTo(1),pages,inspect(){
    if(!world)return {ready:false,progress};
    world.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(),hit=y=>{ray.set(new THREE.Vector3(0,y,8),new THREE.Vector3(0,0,-1));return ray.intersectObject(world,true)[0]?.object.name??null;};
    return {ready,progress,target,clips:clips.map(c=>({name:c.name,duration:c.duration})),lower:hit(-1),upper:hit(1),hinges:hinges.map(o=>({name:o.name,angle:o.quaternion.x,origin:o.localToWorld(new THREE.Vector3()).toArray()}))};
  }};
  raf=requestAnimationFrame(render);
  try{
    scene=new THREE.Scene();camera=new THREE.OrthographicCamera(-1,1,1,-1,.1,100);
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-hidden','true');mount.append(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;ready=false;root.dataset.model='fallback';fallback.hidden=false;mount.hidden=true;});
    scene.add(new THREE.AmbientLight(0xffffff,1.4));const light=new THREE.DirectionalLight(0xffffff,1.6);light.position.set(-2,3,6);scene.add(light);
    const gltf=await new GLTFLoader().loadAsync(asset('calendario-2027-web-v04.glb?v=20261216'));
    if(contextLost||!root.isConnected)throw Error('Visor no disponible');
    world=gltf.scene;world.scale.setScalar(2/.210);scene.add(world);
    hinges=nodes.map(n=>world.getObjectByName(n));clips=names.map(n=>THREE.AnimationClip.findByName(gltf.animations,n));
    if(hinges.some(n=>!n)||clips.some(c=>!c))throw Error('Modelo del calendario incompleto');
    mixer=new THREE.AnimationMixer(world);actions=clips.map(c=>{const a=mixer.clipAction(c);a.setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();a.paused=true;return a;});
    ready=true;root.dataset.model='ready';fallback.hidden=true;mount.hidden=false;
    resize();apply(progress);
  }catch(e){console.warn('Calendario 3D: se muestra la versión estática.',e);ready=false;contextLost=true;root.dataset.model='fallback';fallback.hidden=false;mount.hidden=true;}
}
