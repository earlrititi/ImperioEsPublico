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
  const zoomBar = root.querySelector('.ical-zoom');
  const zoomIn = document.getElementById('ical-zoom-in');
  const zoomOut = document.getElementById('ical-zoom-out');
  const zoomReset = document.getElementById('ical-zoom-reset');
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
  const maxZoom=2;
  let zoom=1,panX=0,panY=0;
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
    zoomBar.hidden=i===max;
    staticPage(i);
  }
  function updateView() {
    // Limit panning to the printed sheet, excluding the blank canvas margins.
    const w=book.clientWidth,h=book.clientHeight;
    if(!w||!h)return;
    const half=progress===0?Math.max(1.344,1.50*h/w):Math.max(2.24,1.53*h/w);
    const paperWidth=ready?h*(.297/.210)/half:fallback.offsetWidth;
    const paperHeight=ready?h*(progress===0?1:2)/half:fallback.offsetHeight;
    const dx=(zoom-1)*paperWidth/2,dy=(zoom-1)*paperHeight/2;
    panX=clamp(panX,-dx,dx);
    panY=clamp(panY,-dy,dy);
    fallback.style.transform=zoom===1?'':`translate(-50%,-50%) translate(${panX}px,${panY}px) scale(${zoom})`;
    frame();
    dirty=true;
  }
  function setZoom(value,x=0,y=0){
    if(target===max||tween||progress!==target)return;
    const scale=clamp(value,1,maxZoom);
    // Keep the point between the fingers fixed when the scale changes.
    panX=x+(panX-x)*scale/zoom;
    panY=y+(panY-y)*scale/zoom;
    zoom=scale;
    book.classList.toggle('is-zoomed',zoom>1);
    zoomReset.textContent=Math.round(zoom*100)+' %';
    zoomOut.disabled=zoom===1;
    zoomIn.disabled=zoom===maxZoom;
    updateView();
  }
  function changeZoom(delta){
    const r=stage.getBoundingClientRect();
    const visibleY=(Math.max(0,r.top)+Math.min(innerHeight,r.bottom))/2;
    setZoom(delta?Math.round(zoom*4+delta)/4:1,0,visibleY-(r.top+r.bottom)/2);
    live.textContent=zoomReset.textContent+(zoom>1?', arrastra para mover la página.':'');
  }
  zoomIn.addEventListener('click',()=>changeZoom(1));
  zoomOut.addEventListener('click',()=>changeZoom(-1));
  zoomReset.addEventListener('click',()=>changeZoom(0));
  zoomOut.disabled=true;

  function frame() {
    if(!renderer||contextLost||!world)return;
    const w=book.clientWidth,h=book.clientHeight;if(!w||!h)return;
    // Reframe gradually during the cover turn, identically in either direction.
    // An off-axis view keeps the camera facing the hinge even with the cover closed.
    const aspect=w/h, open=THREE.MathUtils.smoothstep(progress,0,.8);
    const closedHalf=Math.max(1.344,1.50/aspect);
    const trim=(1-open)*Math.max(0,h-h/closedHalf-152);
    stage.style.setProperty('--cover-trim',Math.round(trim)+'px');
    const openHalf=Math.max(2.24,1.53/aspect);
    const half=THREE.MathUtils.lerp(closedHalf,openHalf,open);
    // Leave room for the free edge as it swings towards the camera on narrow screens.
    const distance=Math.max(12,2/(1-1.46/(openHalf*aspect)));
    camera.position.z=distance;
    camera.near=distance-3;camera.far=distance+3;
    camera.fov=THREE.MathUtils.radToDeg(2*Math.atan(half/distance));
    // Crop through the camera so the renderer samples the original textures.
    const vw=w/zoom,vh=h/zoom;
    camera.setViewOffset(w,h,(w-vw)/2-panX/zoom,
      (1-open)*h/(2*half)+(h-vh)/2-panY/zoom,vw,vh);
  }
  function resize(){
    if(renderer&&!contextLost)renderer.setSize(book.clientWidth,book.clientHeight,false);
    updateView();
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
  function goTo(i,instant=false){
    i=clamp(Math.round(i),0,max);
    if(zoom!==1)setZoom(1);
    if(mode!=='entered')markEntered();
    if(drag){drag=null;book.classList.remove('is-dragging');}
    target=i; tween=null;
    if(i>0)hint.classList.add('is-dismissed');
    if(instant||motion.matches||!ready||Math.abs(i-progress)<.0001){apply(i);sync(i,true);return;}
    tween={from:progress,to:i,start:performance.now(),duration:Math.max(160,Math.abs(i-progress)*800)};
    sync(Math.round(progress));reserve.hidden=true;
  }
  function step(delta){goTo(target+delta);}
  enter.addEventListener('click',()=>goTo(1));
  prev.addEventListener('click',()=>step(-1)); next.addEventListener('click',()=>step(1));
  root.addEventListener('keydown',e=>{
    if(e.ctrlKey||e.metaKey||e.altKey||!e.target.closest('#ical-book,.ical-zoom'))return;
    if(['+','=','-','0','Escape'].includes(e.key)){
      e.preventDefault();
      changeZoom(e.key==='-'?-1:['0','Escape'].includes(e.key)?0:1);
    }else if(zoom>1&&e.key.startsWith('Arrow')){
      e.preventDefault();
      panX+=e.key==='ArrowRight'?-60:e.key==='ArrowLeft'?60:0;
      panY+=e.key==='ArrowDown'?-60:e.key==='ArrowUp'?60:0;
      updateView();
    }
  },true);
  book.addEventListener('keydown',e=>{
    if(e.defaultPrevented)return;
    if(e.target.closest('[data-ical-open-modal]'))return;
    let i;
    if(['ArrowRight','ArrowDown','PageDown'].includes(e.key))i=target+1;
    else if(['ArrowLeft','ArrowUp','PageUp'].includes(e.key))i=target-1;
    else if(e.key==='Home')i=0;else if(e.key==='End')i=max;
    else if(e.key==='Enter'||e.key===' ')i=target<max?target+1:target-1;
    else return;
    e.preventDefault();goTo(i,true);
  });
  book.addEventListener('pointerdown',e=>{
    if(e.button!==0||e.target.closest('[data-ical-open-modal]'))return;
    if(drag&&drag.touch&&e.pointerType==='touch'&&!drag.pinch&&drag.page!==max){
      if(progress!==drag.page)apply(drag.page);
      const r=book.getBoundingClientRect();
      const p1={x:drag.lastX,y:drag.lastY},p2={x:e.clientX,y:e.clientY};
      drag.pinch={id:e.pointerId,p1,p2,scale:zoom,distance:Math.max(1,Math.hypot(p1.x-p2.x,p1.y-p2.y)),
        cx:r.left+r.width/2,cy:r.top+r.height/2};
      book.setPointerCapture(e.pointerId);
      return;
    }
    if(drag||!e.isPrimary)return;
    tween=null;target=Math.round(progress);
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,start:progress,page:target,height:Math.max(100,Math.min(innerHeight,stage.clientHeight)*.65),moved:false,lastY:e.clientY,lastT:performance.now(),v:0};
    drag.touch=e.pointerType==='touch';
    drag.lastX=e.clientX;
    drag.pan=zoom>1;
    try{book.setPointerCapture(e.pointerId);}catch{}
    book.classList.add('is-dragging');e.preventDefault();
  });
  book.addEventListener('pointermove',e=>{
    if(!drag)return;
    const pinch=drag.pinch;
    if(pinch&&(e.pointerId===drag.id||e.pointerId===pinch.id)){
      const {p1,p2,cx,cy}=pinch;
      const point=e.pointerId===drag.id?p1:p2;
      const x=(p1.x+p2.x)/2-cx,y=(p1.y+p2.y)/2-cy;
      const dx=(e.clientX-point.x)/2,dy=(e.clientY-point.y)/2;
      point.x=e.clientX;point.y=e.clientY;
      panX+=dx;panY+=dy;
      setZoom(pinch.scale*Math.hypot(p1.x-p2.x,p1.y-p2.y)/pinch.distance,x+dx,y+dy);
      return;
    }
    if(drag.id!==e.pointerId)return;
    if(drag.pan){
      panX+=e.clientX-drag.lastX;panY+=e.clientY-drag.lastY;
      drag.lastX=e.clientX;drag.lastY=e.clientY;
      updateView();
      return;
    }
    drag.lastX=e.clientX;
    const dy=drag.y-e.clientY;
    if(Math.abs(dy)>7||Math.abs(drag.x-e.clientX)>7)drag.moved=true;
    if(!drag.moved)return;
    if(mode==='landing')markEntered();
    const now=performance.now(),dt=now-drag.lastT;
    if(dt>0){drag.v=(drag.lastY-e.clientY)/dt/drag.height*1000;drag.lastY=e.clientY;drag.lastT=now;}
    drag.position=clamp(drag.start+dy/drag.height,drag.page-1,drag.page+1);
    if(!motion.matches&&ready)apply(drag.position);
  });
  function release(e,cancel=false){
    if(!drag||(drag.id!==e.pointerId&&drag.pinch?.id!==e.pointerId))return;
    const d=drag;drag=null;book.classList.remove('is-dragging');
    if(d.pan||d.pinch)return;
    if(cancel){goTo(Math.round(progress));return;}
    if(!d.moved){goTo(target<max?target+1:target);return;}
    const v=performance.now()-d.lastT<100?d.v:0;
    const destination=Math.round(d.position+clamp(v*.18,-.55,.55));
    goTo(clamp(destination,d.page-1,d.page+1));
  }
  book.addEventListener('pointerup',e=>release(e));
  book.addEventListener('pointercancel',e=>release(e,true));
  book.addEventListener('lostpointercapture',e=>release(e,true));
  book.addEventListener('wheel',e=>{
    // A large spread may extend below the fold. Leave the wheel to page scrolling.
    if(zoom>1||document.documentElement.scrollHeight>innerHeight+1||Math.abs(e.deltaY)<18||e.ctrlKey)return;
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
    const tx=motion.matches||drag||tween||zoom>1?0:mouseY*.035;
    const ty=motion.matches||drag||tween||zoom>1?0:mouseX*.045;
    const nx=tiltX+(tx-tiltX)*a,ny=tiltY+(ty-tiltY)*a;
    if(Math.abs(nx-tiltX)+Math.abs(ny-tiltY)>.00001){tiltX=nx;tiltY=ny;world.rotation.set(tiltX,tiltY,0);dirty=true;}
    if(dirty){renderer.render(scene,camera);dirty=false;}
  }
  const ro=new ResizeObserver(resize);ro.observe(book);
  function dispose(){cancelAnimationFrame(raf);ro.disconnect();renderer?.dispose();}
  window.addEventListener('pagehide',()=>{ if(!root.isConnected)dispose(); },{once:true});
  staticPage(0);sync(0);enter.classList.add('is-visible');
  window.__icalendario={getProgress:()=>progress,getMode:()=>mode,getScale:()=>book.clientHeight/Math.max(1,innerHeight-parseFloat(getComputedStyle(root).getPropertyValue('--ical-chrome'))),goTo,enter:()=>goTo(1),pages,inspect(){
    if(!world)return {ready:false,progress};
    world.updateMatrixWorld(true);
    const ray=new THREE.Raycaster(),hit=y=>{ray.set(new THREE.Vector3(0,y,8),new THREE.Vector3(0,0,-1));return ray.intersectObject(world,true)[0]?.object.name??null;};
    return {ready,progress,target,zoom,panX,panY,clips:clips.map(c=>({name:c.name,duration:c.duration})),lower:hit(-1),upper:hit(1),hinges:hinges.map(o=>({name:o.name,angle:o.quaternion.x,origin:o.localToWorld(new THREE.Vector3()).toArray()}))};
  }};
  raf=requestAnimationFrame(render);
  try{
    scene=new THREE.Scene();camera=new THREE.PerspectiveCamera();
    renderer=new THREE.WebGLRenderer({antialias:true,alpha:true,powerPreference:'low-power'});
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.75));renderer.outputColorSpace=THREE.SRGBColorSpace;
    renderer.domElement.setAttribute('aria-hidden','true');mount.append(renderer.domElement);
    renderer.domElement.addEventListener('webglcontextlost',e=>{e.preventDefault();contextLost=true;ready=false;root.dataset.model='fallback';fallback.hidden=false;mount.hidden=true;updateView();});
    scene.add(new THREE.AmbientLight(0xffffff,1.4));const light=new THREE.DirectionalLight(0xffffff,1.6);light.position.set(-2,3,6);scene.add(light);
    // Embedded GLB images are blob URLs. The site's CSP permits those as images,
    // but not as fetch requests made by Three's default ImageBitmapLoader.
    const loader=new GLTFLoader();
    loader.register(parser=>{
      parser.textureLoader=new THREE.TextureLoader(parser.options.manager);
      return {name:'CalendarImages'};
    });
    const gltf=await loader.loadAsync(asset('calendario-2027-web-v04.glb?v=20261216'));
    if(contextLost||!root.isConnected)throw Error('Visor no disponible');
    world=gltf.scene;world.scale.setScalar(2/.210);scene.add(world);
    hinges=nodes.map(n=>world.getObjectByName(n));clips=names.map(n=>THREE.AnimationClip.findByName(gltf.animations,n));
    if(hinges.some(n=>!n)||clips.some(c=>!c))throw Error('Modelo del calendario incompleto');
    for(const sheet of hinges){
      for(const face of [sheet,sheet.children[0]]){
        if(face?.name!=='Reserva_Reverso'&&!face?.material.map?.image)throw Error('Falta una textura del calendario');
        // The GLB separates stacked faces in Z. Taper that offset to zero at
        // the bound edge so neither side opens a gap as the page turns.
        const vertices=face.geometry.attributes.position;
        for(let i=0;i<vertices.count;i++){
          if(vertices.getY(i)===0)vertices.setZ(i,0);
        }
        vertices.needsUpdate=true;
        face.geometry.computeVertexNormals();
      }
    }
    mixer=new THREE.AnimationMixer(world);actions=clips.map(c=>{const a=mixer.clipAction(c);a.setLoop(THREE.LoopOnce,1);a.clampWhenFinished=true;a.play();a.paused=true;return a;});
    ready=true;root.dataset.model='ready';fallback.hidden=true;mount.hidden=false;
    resize();apply(progress);
  }catch(e){console.warn('Calendario 3D: se muestra la versión estática.',e);ready=false;contextLost=true;root.dataset.model='fallback';fallback.hidden=false;mount.hidden=true;}
}

