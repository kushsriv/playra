/* PLAYRA stage: the 3D parts. Every picture is a real photograph with a distance
   map, so the camera can lean and travel inside it. One renderer draws all the
   views and copies each into its own 2D canvas, which keeps them in step with
   scrolling. Without WebGL or a graphics card, or with reduced motion, the plain photos stay. */
import * as T from './vendor/three.module.min.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const smooth = (a, b, v) => { const x = clamp((v - a) / (b - a)); return x * x * (3 - 2 * x); };
const byId = id => document.getElementById(id);

let gl = null;
if (!calm) {
  try { gl = new T.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' }); }
  catch (e) { gl = null; }
  // no working graphics card: the 3D would crawl, so keep the photos (?3d forces it, for tests)
  const c = gl?.getContext(), info = c?.getExtension('WEBGL_debug_renderer_info');
  if (c && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(c.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : c.RENDERER)) && !new URLSearchParams(location.search).has('3d')) { gl.dispose(); gl.forceContextLoss(); gl = null; }
}

const loader = new T.TextureLoader();
const textures = new Map();
function tex(url, srgb) {
  const key = url + (srgb ? '#' : '');
  if (!textures.has(key)) {
    // decode and upload in quiet moments, not in the frame that first needs the picture
    const t = loader.load(url, t => t.image.decode().catch(() => {}).then(() => (window.requestIdleCallback || setTimeout)(() => gl.initTexture(t))));
    if (srgb) t.colorSpace = T.SRGBColorSpace;
    t.generateMipmaps = !!srgb; t.minFilter = srgb ? T.LinearMipmapLinearFilter : T.LinearFilter;
    textures.set(key, t);
  }
  return textures.get(key);
}
const tintOf = art => GAMES.find(g => g.art === art).tint;
const url = n => `assets/photos/${n}.webp`;

/* ---------- a photograph you can move through ---------- */
const NOISE = `
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vnoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vnoise(p);p=p*2.03+17.;a*=.5;}return s;}`;

// Walks from the nearest layer to the farthest until it meets the picture, so
// near things cover far things the way they would for a real camera.
const MARCH = `
vec2 layer(vec2 uv,float d){return focus+(uv-focus)*(1.-dolly*(d*(1.-base)+base))+off*(d-.4);}
vec3 march(vec2 uv,float j){
  float st=1./float(STEPS),d=1.+st*j,hit=0.;
  for(int i=0;i<=STEPS;i++){d-=st;if(texture2D(dep,layer(uv,d)).r>=d){hit=1.;break;}}
  if(hit<.5)d=0.;
  float lo=d,hi=min(1.,d+st);
  for(int i=0;i<5;i++){float m=.5*(lo+hi);if(texture2D(dep,layer(uv,m)).r>=m)lo=m;else hi=m;}
  return vec3(layer(uv,lo),lo);
}`;

function photoMaterial(name, brand) {
  return new T.ShaderMaterial({
    transparent: true, depthTest: false, defines: brand ? { STEPS: 30, BRAND: 1 } : { STEPS: 30 },
    uniforms: {
      brand: { value: brand }, sign: { value: [0, 0, 1, 1] },
      map: { value: tex(url(name)) }, dep: { value: tex(url(name + '-depth')) },
      res: { value: new T.Vector2(1, 1) }, pos: { value: new T.Vector2(.5, .5) }, focus: { value: new T.Vector2(.5, .5) },
      off: { value: new T.Vector2() }, ptr: { value: new T.Vector2(.7, .5) },
      dolly: { value: 0 }, base: { value: 0 }, time: { value: 0 }, haze: { value: .3 }, lamp: { value: 0 }, sat: { value: 1.12 }, gain: { value: 1 }, bloom: { value: .55 }, tint: { value: new T.Color(0xffffff) }, reveal: { value: 1 }
    },
    vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader: `precision highp float;varying vec2 vUv;
      uniform sampler2D map,dep;uniform vec2 res,pos,focus,off,ptr;uniform float dolly,base,time,haze,lamp,sat,gain,bloom,reveal;uniform vec3 tint;uniform sampler2D brand;uniform vec4 sign;
      ${NOISE}${MARCH}
      void main(){
        vec2 img=vec2(textureSize(map,0));
        vec2 r=res/img;r/=max(r.x,r.y);r*=.93;
        vec2 uv=(vUv-.5)*r+.5+(pos-.5)*(1.-r);
        vec3 h=march(uv,hash(gl_FragCoord.xy));
        vec3 c=texture2D(map,h.xy).rgb;
        float l=dot(c,vec3(.3,.59,.11));
        c=mix(vec3(l),c,sat);
        // screens and lamps in the photo breathe a little, each at its own pace
        float hot=smoothstep(.45,.95,l);
        c*=1.+hot*.16*(vnoise(vec2(time*3.1,h.x*9.))-.5);
        // the pointer carries a lamp that lights the shapes it passes
        vec2 e=vec2(2.5)/vec2(textureSize(dep,0));
        float dx=texture2D(dep,h.xy+vec2(e.x,0)).r-texture2D(dep,h.xy-vec2(e.x,0)).r;
        float dy=texture2D(dep,h.xy+vec2(0,e.y)).r-texture2D(dep,h.xy-vec2(0,e.y)).r;
        vec3 n=normalize(vec3(-dx*7.,-dy*7.,1.));
        vec3 L=vec3((ptr-vUv)*vec2(res.x/res.y,1.),.32-h.z*.22);
        float a=dot(L,L);
        c+=(c*1.5+vec3(.02))*mix(vec3(1.),tint*1.5,.65)*lamp*(1.-.75*smoothstep(.3,.9,l))*max(dot(n,normalize(L)),0.)*exp(-a*5.);
        // haze hangs between the near and far parts of the room
        float f=fbm(h.xy*vec2(5.,3.)+vec2(time*.05,time*.018)+h.z*2.);
        c+=haze*smoothstep(.75,0.,h.z)*f*f*(vec3(.10,.115,.14)+c*.5);
        // bright lights spill into the air around them, in their own colour
        vec3 b=texture2D(map,h.xy,5.).rgb;c+=b*b*bloom*max(0.,1.-l*1.3);
        #ifdef BRAND
        // the name stands in the hall: the crowd is in front of it and the stage lights fall on it
        vec2 s=(vUv-sign.xy)/sign.zw-off*.6;
        float name=texture2D(brand,s).a*step(0.,s.x)*step(s.x,1.)*step(0.,s.y)*step(s.y,1.)*(1.-smoothstep(.34,.42,h.z));
        #endif
        c*=gain;
        // roll highlights off like film, so screens and lamps keep their detail and hue
        float pk=max(c.r,max(c.g,c.b));if(pk>.62)c*=(.62+.38*(1.-exp((.62-pk)/.55)))/pk;
        #ifdef BRAND
        c=mix(c,vec3(.93,.93,.95)+b*.12,name);
        #endif
        c+=(hash(gl_FragCoord.xy+fract(time)*61.)-.5)*.028;
        float al=reveal>=1.?1.:smoothstep(1.-reveal*1.25-.12,1.-reveal*1.25+.12,h.z);
        gl_FragColor=vec4(c,1.)*al;
      }`,
    premultipliedAlpha: true
  });
}
const flatCam = new T.Camera();
const quad = new T.Mesh(new T.PlaneGeometry(2, 2)); quad.frustumCulled = false;
const flatScene = new T.Scene(); flatScene.add(quad);
function drawPhoto(mat) { quad.material = mat; gl.render(flatScene, flatCam); }

/* ---------- view manager ---------- */
const views = [];
let quality = Math.min(devicePixelRatio || 1, 1.5), busy = 0, skip = false;
const MAX_PIXELS = 1.8e6;    // a large monitor gets a slightly softer picture instead of a slower one
const stir = (ms = 1500) => { busy = Math.max(busy, performance.now() + ms); };
['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchmove'].forEach(n => addEventListener(n, () => stir(), { passive: true }));
addEventListener('scroll', () => stir(), { passive: true, capture: true });
const pointer = { x: innerWidth * .7, y: innerHeight * .4, sx: innerWidth * .7, sy: innerHeight * .4 };
addEventListener('pointermove', e => { pointer.x = e.clientX; pointer.y = e.clientY; }, { passive: true });

function addView(host, make) {
  if (!gl || !host) return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'stage-canvas'; canvas.setAttribute('aria-hidden', 'true');
  host.prepend(canvas);
  const v = { host, canvas, ctx: canvas.getContext('2d'), on: false, w: 1, h: 1, painted: false };
  Object.assign(v, make(v));
  new IntersectionObserver(([e]) => { v.on = e.isIntersecting; }, { rootMargin: '80px' }).observe(host);
  views.push(v);
  return v;
}
const ready = m => m.uniforms.map.value.image && m.uniforms.dep.value.image;

let last = 0, slow = 0, began = 0;
function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) { last = now; return; }
  // nobody is touching anything: half the frames are enough for drifting haze
  const idle = now > busy;
  if (idle && (skip = !skip)) return;
  began ||= now;
  const raw = now - last, dt = Math.min(raw / 1000, .05), t = now / 1000; last = now;
  // machines that cannot keep up get a softer picture before they get a slow one
  if (!idle && now - began > 3000) slow = lerp(slow, raw, .05);
  if (slow > 26 && quality > .6) { quality *= .8; slow = 16; }
  pointer.sx = lerp(pointer.sx, pointer.x, 1 - Math.exp(-dt * 5)); pointer.sy = lerp(pointer.sy, pointer.y, 1 - Math.exp(-dt * 5));
  for (const v of views) {
    if (!v.on || !v.host.offsetParent && getComputedStyle(v.host).position !== 'fixed') continue;
    const box = v.canvas.getBoundingClientRect();
    if (box.width < 2 || box.height < 2 || box.bottom < -80 || box.top > innerHeight + 80) continue;
    const k = Math.min(quality, Math.sqrt(MAX_PIXELS / (box.width * box.height))), w = Math.round(box.width * k), h = Math.round(box.height * k);
    if (v.canvas.width !== w || v.canvas.height !== h) { v.canvas.width = w; v.canvas.height = h; }
    const size = gl.getSize(new T.Vector2());
    if (size.x < w || size.y < h) gl.setSize(Math.max(size.x, w), Math.max(size.y, h), false);
    gl.setViewport(0, 0, w, h); gl.setScissor(0, 0, w, h); gl.setScissorTest(true);
    gl.setClearColor(0, 0); gl.clear();
    v.box = box; v.w = w; v.h = h;
    if (v.draw(dt, t) === false) continue;
    v.ctx.clearRect(0, 0, w, h);
    v.ctx.drawImage(gl.domElement, 0, gl.domElement.height - h, w, h, 0, 0, w, h);
    if (!v.painted) { v.painted = true; v.host.classList.add('live'); }
  }
}

const local = v => [clamp((pointer.sx - v.box.left) / v.box.width, -.3, 1.3), clamp(1 - (pointer.sy - v.box.top) / v.box.height, -.3, 1.3)];
function lean(v, m, t, ax = .03, ay = .02) {
  const [x, y] = local(v), u = m.uniforms;
  u.res.value.set(v.w, v.h); u.time.value = t; u.ptr.value.set(x, y);
  u.off.value.set((.5 - x) * ax + Math.sin(t * .23) * .004, (.5 - y) * ay + Math.cos(t * .19) * .003);
}

/* ---------- landing: the arena, then how it works ---------- */
const scroller = byId('landing');
let diving = 0, dive = 0;
const heroView = addView(document.querySelector('.hero-photo'), v => {
  const el = byId('heroBrand'), pic = document.createElement('canvas'), name = new T.CanvasTexture(pic);
  const print = () => { const r = el.getBoundingClientRect(), k = 2048 / r.width, g = pic.getContext('2d'), css = getComputedStyle(el);
    pic.width = 2048; pic.height = Math.round(r.height * k);
    g.font = `${css.fontWeight} ${parseFloat(css.fontSize) * k}px Archivo`; if ('fontStretch' in g) g.fontStretch = 'expanded';
    g.letterSpacing = parseFloat(css.letterSpacing) * k + 'px';
    const box = g.measureText('PLAYRA'), w = box.actualBoundingBoxLeft + box.actualBoundingBoxRight;
    // fill the plate exactly, whatever the browser made of the font width
    g.setTransform(pic.width / w, 0, 0, pic.height / box.actualBoundingBoxAscent, 0, 0);
    g.fillStyle = '#fff'; g.fillText('PLAYRA', box.actualBoundingBoxLeft, box.actualBoundingBoxAscent);
    name.dispose(); name.needsUpdate = true; };
  document.fonts.load('800 100px Archivo').then(() => { print(); new ResizeObserver(print).observe(el); });
  const m = photoMaterial('arena', name), u = m.uniforms;
  u.focus.value.set(.62, .55); u.haze.value = .6; u.lamp.value = 1.4; u.tint.value.set(0xff4655);
  return { draw(dt, t) {
    if (!ready(m)) return false;
    dive = diving ? Math.min(1, dive + dt / .85) : 0;
    const s = clamp(scroller.scrollTop / innerHeight);
    lean(v, m, t, .05, .03);
    u.pos.value.set(v.w > v.h ? .5 : .4, .5);
    const r = el.getBoundingClientRect();
    u.sign.value = [(r.left - v.box.left) / v.box.width, 1 - (r.bottom - v.box.top) / v.box.height, r.width / v.box.width, r.height / v.box.height];
    u.dolly.value = lerp(u.dolly.value, .05 + s * .42, 1 - Math.exp(-dt * 8)) ;
    if (dive) u.dolly.value = .05 + .93 * dive * dive;
    drawPhoto(m);
  } };
});

const how = document.querySelector('.how');
const steps = how ? [...how.querySelectorAll('.how-step')] : [];
let howAt = 0, howStep = -1;
function howProgress() {
  const r = how.getBoundingClientRect();
  return clamp(-r.top / Math.max(1, r.height - innerHeight));
}
function showStep() {
  const i = Math.min(steps.length - 1, Math.floor(howProgress() * steps.length * .999));
  if (i === howStep) return;
  if (howStep >= 0) window.Sfx?.step?.(i);
  howStep = i;
  steps.forEach((s, k) => { s.classList.toggle('on', k === i); s.classList.toggle('past', k < i); });
}
if (how && gl) {
  how.classList.add('pinned');
  scroller.addEventListener('scroll', showStep, { passive: true }); showStep();
}
const FOCUS = { valorant: [.5, .5], rocket: [.6, .55], lol: [.42, .5], cs2: [.47, .5] };
addView(document.querySelector('.how-photo'), v => {
  const shots = steps.map(s => { const a = s.dataset.art, m = photoMaterial(a), u = m.uniforms;
    u.focus.value.set(...FOCUS[a]); u.pos.value.set(...FOCUS[a]); u.base.value = .5; u.haze.value = .35; u.lamp.value = .7; u.tint.value.set(tintOf(a)); return m; });
  let cur = 0, prev = 0, cut = 1;
  const put = (i, t, reveal) => { const m = shots[i], u = m.uniforms;
    lean(v, m, t, .035, .02);
    u.dolly.value = .2 * clamp(howAt * shots.length - i); u.reveal.value = reveal; drawPhoto(m); };
  return { draw(dt, t) {
    if (!ready(shots[Math.max(0, howStep)])) return false;
    howAt = lerp(howAt, howProgress(), 1 - Math.exp(-dt * 6));
    if (howStep !== cur && howStep >= 0) { prev = cur; cur = howStep; cut = 0; stir(1200); }
    cut = Math.min(1, cut + dt / .9);
    // the next picture arrives nearest things first, over the last one
    if (cut < 1) { put(prev, t, 1); gl.autoClear = false; }
    put(cur, t, cut); gl.autoClear = true;
  } };
});

/* ---------- the wall of games ---------- */
const GAMES_3D = GAMES.map(g => ({ name: g.n, art: g.art, kind: g.kind }));
function makeWall(host, onPick) {
  if (!gl || !host) return null;
  const n = GAMES_3D.length, step = Math.PI * 2 / n, R = 4.6, H = 2.5;
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(50, 1, .1, 60), ring = new T.Group();
  scene.add(ring);
  const panels = GAMES_3D.map((g, i) => {
    const geo = new T.PlaneGeometry(1, 1, 32, 1), p = geo.attributes.position, arc = step * .9;
    for (let k = 0; k < p.count; k++) { const a = p.getX(k) * arc; p.setXYZ(k, Math.sin(a) * R, p.getY(k) * H, -Math.cos(a) * R); }
    const make = flip => new T.ShaderMaterial({
      transparent: true, side: T.DoubleSide, defines: { STEPS: 18 },
      uniforms: { map: { value: tex(url(g.art)) }, dep: { value: tex(url(g.art + '-depth')) }, on: { value: 0 }, time: { value: 0 }, flip: { value: flip },
        aspect: { value: R * arc / H }, dolly: { value: 0 }, base: { value: 0 }, focus: { value: new T.Vector2(.5, .5) } },
      vertexShader: `varying vec2 vUv;varying vec3 vV;uniform float flip;
        void main(){vUv=uv;vec3 q=position;if(flip>.5)q.y=-${(H + .08).toFixed(2)}-q.y;
          vec3 N=normalize(vec3(-position.x,0.,-position.z)),B=vec3(0,1,0),Tn=cross(B,N);
          vec3 e=(inverse(modelMatrix)*vec4(cameraPosition,1.)).xyz-position;
          vV=vec3(dot(e,Tn),dot(e,B),dot(e,N));gl_Position=projectionMatrix*modelViewMatrix*vec4(q,1.);}`,
      fragmentShader: `precision highp float;varying vec2 vUv;varying vec3 vV;
        uniform sampler2D map,dep;uniform float on,time,flip,aspect,dolly,base;uniform vec2 focus;vec2 off;
        ${NOISE}${MARCH}
        void main(){
          vec2 q=abs(vUv-.5)*vec2(aspect,1.)-vec2(aspect,1.)*.5+.045;
          float edge=length(max(q,0.))-.045,fw=max(fwidth(edge),1e-4),a=1.-smoothstep(-fw,fw,edge);
          vec2 img=vec2(textureSize(map,0));float ia=img.x/img.y;
          vec2 r=aspect>ia?vec2(1.,ia/aspect):vec2(aspect/ia,1.);
          off=-vV.xy/max(vV.z,.3)*.11;
          vec3 h=march((vUv-.5)*r*.84+.5,.5);
          vec3 c=texture2D(map,clamp(h.xy,0.,1.)).rgb;float l=dot(c,vec3(.3,.59,.11));
          c=mix(vec3(l)*.5,c*1.15,.6+.4*on);c=mix(c*.62,c,.35+.65*on);vec3 g=texture2D(map,h.xy,5.).rgb;c+=g*g*.45*on;
          float rim=smoothstep(-.007,-.002,edge);c+=rim*(.1+.16*on);
          if(flip>.5){a*=smoothstep(.62,0.,vUv.y)*.32;c=mix(c,texture2D(map,h.xy,4.).rgb,.6);}
          gl_FragColor=vec4(c,a);
        }`
    });
    const a = new T.Mesh(geo, make(0)), b = new T.Mesh(geo, make(1));
    a.userData.i = i; a.rotation.y = b.rotation.y = -i * step; ring.add(b, a);
    return { a, b };
  });

  const w = { rot: 0, vel: 0, target: 0, drag: null, index: 0, hover: -1 };
  const wrap = i => ((i % n) + n) % n;
  const label = () => { const g = GAMES_3D[w.index]; host.dispatchEvent(new CustomEvent('front', { detail: g })); };
  w.to = (i, quiet) => {
    // take the short way round
    const d = ((i - wrap(Math.round(w.target / step)) + n * 1.5) % n) - n / 2;
    w.target = (Math.round(w.target / step) + d) * step;
    if (!quiet) window.Sfx?.whoosh?.(.5);
  };
  w.toName = (name, quiet) => { const i = GAMES_3D.findIndex(g => g.name === name); if (i >= 0) w.to(i, quiet); };
  w.by = d => { w.target = (Math.round(w.target / step) + d) * step; window.Sfx?.whoosh?.(.4); };

  const ray = new T.Raycaster();
  const at = e => { const b = v.canvas.getBoundingClientRect();
    ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam);
    return ray.intersectObjects(panels.map(p => p.a))[0]?.object.userData.i ?? -1; };
  const v = addView(host, view => ({ draw(dt, t) {
    if (!w.drag) {
      w.target += w.vel * dt; w.vel *= Math.exp(-dt * 3);
      if (Math.abs(w.vel) < .25) { w.vel = 0; w.target = lerp(w.target, Math.round(w.target / step) * step, 1 - Math.exp(-dt * 7)); }
    }
    w.rot = lerp(w.rot, w.target, 1 - Math.exp(-dt * (w.drag ? 22 : 9)));
    ring.rotation.y = w.rot;
    const i = wrap(Math.round(w.rot / step));
    if (i !== w.index) { w.index = i; window.Sfx?.detent?.(i); label(); }
    const portrait = view.w / view.h, [px, py] = local(view);
    cam.aspect = portrait; cam.fov = portrait > 2.2 ? 37 : portrait > 1.4 ? 46 : portrait > .9 ? 60 : 74;
    const speed = clamp(Math.abs(w.target - w.rot) * 2);
    cam.position.set((px - .5) * .7, .12 + (py - .5) * .3, .9 + speed * .9);
    cam.lookAt((px - .5) * .25, -.18, -R); cam.updateProjectionMatrix();
    panels.forEach((p, k) => { const on = k === w.index ? 1 : k === w.hover ? .6 : 0;
      [p.a, p.b].forEach(m => { const u = m.material.uniforms; u.on.value = lerp(u.on.value, on, 1 - Math.exp(-dt * 6));
        u.dolly.value = lerp(u.dolly.value, on * .16, 1 - Math.exp(-dt * 2.5)); u.time.value = t; }); });
    gl.render(scene, cam);
  } }));

  const c = v.canvas; c.style.cursor = 'grab';
  c.addEventListener('pointerdown', e => { w.drag = { x: e.clientX, y0: w.target, moved: 0, t: performance.now() }; w.vel = 0; c.setPointerCapture(e.pointerId); c.style.cursor = 'grabbing'; });
  c.addEventListener('pointermove', e => {
    if (!w.drag) { w.hover = at(e); return; }
    const dx = e.clientX - w.drag.x, now = performance.now(), k = 1.5 / c.clientWidth;
    w.target -= dx * k; w.vel = lerp(w.vel, -dx * k / Math.max(.008, (now - w.drag.t) / 1000), .35);
    w.drag.x = e.clientX; w.drag.t = now; w.drag.moved += Math.abs(dx);
  });
  const up = e => {
    if (!w.drag) return; const d = w.drag; w.drag = null; c.style.cursor = 'grab';
    if (performance.now() - d.t > 80) w.vel = 0;
    if (d.moved < 6 && e.type === 'pointerup') { const i = at(e); if (i === w.index) onPick(GAMES_3D[i]); else if (i >= 0) w.to(i); }
  };
  c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('pointerleave', () => { w.hover = -1; });
  host.tabIndex = 0;
  host.addEventListener('keydown', e => {
    if (e.key === 'ArrowLeft') { w.by(-1); e.preventDefault(); e.stopPropagation(); }
    if (e.key === 'ArrowRight') { w.by(1); e.preventDefault(); e.stopPropagation(); }
    if (e.key === 'Enter' && e.target === host) onPick(GAMES_3D[w.index]);
  });
  host.classList.add('live'); label(); gl.compileAsync(scene, cam);
  return w;
}

/* ---------- the player pass: a real object on a real strap ---------- */
let studio = null;
function studioLight() {
  if (studio) return studio;
  const s = new T.Scene(), box = (w, h, x, y, z, k, col = 0xffffff) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(col).multiplyScalar(k), side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  s.background = new T.Color(.022, .024, .03);
  box(5, 2, 0, 5, 2, 9); box(1.2, 7, -5, 1, 2, 7, 0xdfe8ff); box(.7, 7, 5, 0, 2.5, 10); box(6, .5, 0, -4, 3, 1.6, 0xff6a5e); box(2, 5, 4, 1, -4, 3);
  const g = new T.PMREMGenerator(gl); studio = g.fromScene(s, .025).texture; g.dispose();
  return studio;
}
const CW = 2.0, CH = 3.1, CD = .055;
function roundRect(w, h, r) {
  const s = new T.Shape(), x = -w / 2, y = -h / 2;
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.quadraticCurveTo(x + w, y, x + w, y + r); s.lineTo(x + w, y + h - r); s.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h); s.quadraticCurveTo(x, y + h, x, y + h - r); s.lineTo(x, y + r); s.quadraticCurveTo(x, y, x + r, y);
  const hole = new T.Path(); hole.absellipse(0, h / 2 - .17, .2, .045, 0, Math.PI * 2, true); s.holes.push(hole);
  return s;
}
function seatPath(x, px, py, w, h) { const r = w * .36; x.beginPath(); x.moveTo(px, py + h); x.lineTo(px, py + r); x.quadraticCurveTo(px, py, px + r, py); x.lineTo(px + w - r, py); x.quadraticCurveTo(px + w, py, px + w, py + r); x.lineTo(px + w, py + h); x.closePath(); }
const img = src => new Promise(ok => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; });
function cover(x, i, px, py, w, h) { if (!i) return; const k = Math.max(w / i.width, h / i.height), sw = w / k, sh = h / k; x.drawImage(i, (i.width - sw) / 2, (i.height - sh) / 2, sw, sh, px, py, w, h); }

function makePass(host, read) {
  if (!gl || !host) return null;
  const W = 1024, Hh = Math.round(W * CH / CW), mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = Hh; return c; };
  const face = mk(), rough = mk(), back = mk();
  const ft = new T.CanvasTexture(face), rt = new T.CanvasTexture(rough), bt = new T.CanvasTexture(back);
  ft.colorSpace = bt.colorSpace = T.SRGBColorSpace; [ft, rt, bt].forEach(x => { x.anisotropy = 8; });
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, .1, 60);
  scene.environment = studioLight(); scene.environmentIntensity = 1.5;
  const card = new T.Group(); scene.add(card);

  const shape = roundRect(CW, CH, .13);
  const body = new T.Mesh(new T.ExtrudeGeometry(shape, { depth: CD, bevelEnabled: true, bevelThickness: .012, bevelSize: .012, bevelSegments: 4, curveSegments: 24 }),
    new T.MeshPhysicalMaterial({ color: 0x1a1b1f, metalness: .9, roughness: .32 }));
  body.position.z = -CD / 2; card.add(body);
  const faceGeo = new T.ShapeGeometry(shape, 24), p = faceGeo.attributes.position, uv = faceGeo.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / CW + .5, p.getY(i) / CH + .5);
  const front = new T.Mesh(faceGeo, new T.MeshPhysicalMaterial({ map: ft, roughnessMap: rt, metalnessMap: rt, metalness: 1, roughness: 1, clearcoat: .6, clearcoatRoughness: .12, emissive: 0xffffff, emissiveMap: ft, emissiveIntensity: .22 }));
  front.position.z = CD / 2 + .0135; card.add(front);
  const rear = new T.Mesh(faceGeo, new T.MeshPhysicalMaterial({ map: bt, metalness: .75, roughness: .36, clearcoat: .5, clearcoatRoughness: .15 }));
  rear.rotation.y = Math.PI; rear.position.z = -CD / 2 - .0135; card.add(rear);

  const steel = new T.MeshPhysicalMaterial({ color: 0xd5d8de, metalness: 1, roughness: .2 });
  const clip = new T.Group(); scene.add(clip);
  const ringM = new T.Mesh(new T.TorusGeometry(.13, .024, 16, 40), steel); ringM.scale.y = 1.35; ringM.position.y = -.05; ringM.rotation.y = Math.PI / 2.6; clip.add(ringM);
  const cap = new T.Mesh(new T.CapsuleGeometry(.055, .16, 8, 20), steel); cap.position.y = .2; clip.add(cap);
  const clamp1 = new T.Mesh(new T.BoxGeometry(.36, .12, .07), steel); clamp1.position.y = .36; clip.add(clamp1);

  // woven strap
  const sc = document.createElement('canvas'); sc.width = 128; sc.height = 1024; const sx = sc.getContext('2d');
  sx.fillStyle = '#e03a35'; sx.fillRect(0, 0, 128, 1024);
  for (let y = 0; y < 1024; y += 4) { sx.fillStyle = y % 8 ? 'rgba(0,0,0,.16)' : 'rgba(255,255,255,.07)'; sx.fillRect(0, y, 128, 2); }
  sx.fillStyle = 'rgba(0,0,0,.3)'; sx.fillRect(0, 0, 8, 1024); sx.fillRect(120, 0, 8, 1024);
  sx.save(); sx.translate(64, 512); sx.rotate(-Math.PI / 2); sx.fillStyle = '#fff'; sx.font = '700 58px Archivo,sans-serif'; sx.textAlign = 'center'; sx.textBaseline = 'middle'; sx.fillText('PLAYRA', -256, 4); sx.fillText('PLAYRA', 256, 4); sx.restore();
  const st = new T.CanvasTexture(sc); st.colorSpace = T.SRGBColorSpace; st.wrapT = T.RepeatWrapping; st.anisotropy = 8;
  const SEG = 40, strapGeo = new T.BufferGeometry(), sp = new Float32Array((SEG + 1) * 6), su = new Float32Array((SEG + 1) * 4), si = [];
  for (let i = 0; i <= SEG; i++) { su.set([0, i / SEG * 1.6, 1, i / SEG * 1.6], i * 4); if (i < SEG) { const a = i * 2; si.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); } }
  strapGeo.setAttribute('position', new T.BufferAttribute(sp, 3)); strapGeo.setAttribute('uv', new T.BufferAttribute(su, 2)); strapGeo.setIndex(si);
  const strap = new T.Mesh(strapGeo, new T.MeshPhysicalMaterial({ map: st, side: T.DoubleSide, roughness: .78, metalness: 0, sheen: .5, sheenRoughness: .5 })); strap.frustumCulled = false; scene.add(strap);

  // verlet rope: anchor above the frame, the last two points are the card's top and foot
  const N = 9, link = .42, anchor = new T.Vector3(0, 4.98, 0), pts = [], old = [];
  for (let i = 0; i < N; i++) { pts.push(new T.Vector3(i * .07, anchor.y - i * .1, i * .03)); old.push(pts[i].clone()); }
  pts.push(new T.Vector3(1.5, 1.9, .3)); old.push(pts[N].clone());
  let spin = -2.6, spinV = 0, side = 0, grab = null, woke = false; const goal = new T.Vector3();
  const acc = new T.Vector3(), tmp = new T.Vector3();
  function solve(dt, t) {
    const g = -15 * dt * dt;
    for (let i = 1; i <= N; i++) {
      tmp.copy(pts[i]).sub(old[i]).multiplyScalar(i >= N - 1 ? .984 : .97); old[i].copy(pts[i]); pts[i].add(tmp); pts[i].y += g;
      if (i === N) { pts[i].x += Math.sin(t * .7) * .00035; pts[i].z -= pts[i].z * .004; }
    }
    if (grab) { acc.copy(pts[N - 1]).lerp(pts[N], .5); tmp.copy(goal).sub(acc).multiplyScalar(.28); pts[N - 1].add(tmp); pts[N].add(tmp); }
    for (let k = 0; k < 14; k++) {
      pts[0].copy(anchor);
      for (let i = 0; i < N; i++) {
        const len = i === N - 1 ? CH : link, d = tmp.copy(pts[i + 1]).sub(pts[i]), l = d.length() || 1e-4;
        if (i < N - 1 && l < len) continue;       // cloth goes slack, it does not push
        const heavy = i === N - 2 ? .12 : i === N - 1 ? .5 : .5, diff = (l - len) / l;
        if (i === 0) pts[1].addScaledVector(d, -diff);
        else { pts[i].addScaledVector(d, diff * (1 - heavy)); pts[i + 1].addScaledVector(d, -diff * heavy); }
      }
    }
  }
  const curve = new T.CatmullRomCurve3([], false, 'centripetal'), X = new T.Vector3(), Y = new T.Vector3(), Z = new T.Vector3(), mtx = new T.Matrix4();
  let left = 0;
  const v = addView(host, view => ({ draw(dt, t) {
    if (!woke) { woke = true; window.Sfx?.whoosh?.(.5); }
    const [px] = local(view), rest = side * Math.PI + (grab ? 0 : (px - .5) * .5);
    for (left += dt; left > 0; left -= 1 / 120) { solve(1 / 120, t); spinV += ((rest - spin) * 26 - spinV * 3.6) / 120; spin += spinV / 120; }
    // frame: down the card is Y, spin turns it round that axis
    Y.copy(pts[N - 1]).sub(pts[N]).normalize(); X.set(Math.cos(spin), 0, -Math.sin(spin)); Z.crossVectors(X, Y).normalize(); X.crossVectors(Y, Z);
    mtx.makeBasis(X, Y, Z); card.quaternion.setFromRotationMatrix(mtx);
    card.position.copy(pts[N - 1]).addScaledVector(Y, -CH / 2 + .02);
    clip.quaternion.copy(card.quaternion); clip.position.copy(pts[N - 1]);
    curve.points = pts.slice(0, N - 1).map(q => q.clone()); curve.points[N - 2].copy(pts[N - 1]).addScaledVector(Y, .4);
    const arr = strapGeo.attributes.position.array;
    for (let i = 0; i <= SEG; i++) {
      const k = i / SEG, q = curve.getPoint(k), a = lerp(0, spin, smooth(.35, 1, k)), w = .15;
      arr.set([q.x - Math.cos(a) * w, q.y, q.z + Math.sin(a) * w, q.x + Math.cos(a) * w, q.y, q.z - Math.sin(a) * w], i * 6);
    }
    strapGeo.attributes.position.needsUpdate = true; strapGeo.computeVertexNormals();
    cam.aspect = view.w / view.h; cam.position.set(0, .05, Math.max(9.2, 11.5 / cam.aspect)); cam.lookAt(0, .05, 0); cam.updateProjectionMatrix();
    gl.toneMapping = T.ACESFilmicToneMapping; gl.toneMappingExposure = 1.15;
    gl.render(scene, cam); gl.toneMapping = T.NoToneMapping;
  } }));

  const ray = new T.Raycaster(), plane = new T.Plane(new T.Vector3(0, 0, 1), 0), c = v.canvas;
  const aim = e => { const b = c.getBoundingClientRect(); ray.setFromCamera(new T.Vector2((e.clientX - b.left) / b.width * 2 - 1, 1 - (e.clientY - b.top) / b.height * 2), cam); };
  c.addEventListener('pointerdown', e => {
    aim(e); if (!ray.intersectObject(card, true).length) return;
    ray.ray.intersectPlane(plane, goal); acc.copy(pts[N - 1]).lerp(pts[N], .5);
    grab = { dx: acc.x - goal.x, dy: acc.y - goal.y, x: e.clientX, moved: 0 }; goal.copy(acc);
    c.setPointerCapture(e.pointerId); c.style.cursor = 'grabbing'; window.Sfx?.tap?.();
  });
  c.addEventListener('pointermove', e => {
    aim(e);
    if (!grab) { c.style.cursor = ray.intersectObject(card, true).length ? 'grab' : ''; return; }
    ray.ray.intersectPlane(plane, goal); goal.x += grab.dx; goal.y += grab.dy; goal.z = .4;
    const dx = e.clientX - grab.x; grab.x = e.clientX; grab.moved += Math.abs(dx) + Math.abs(e.movementY || 0); spinV += dx * .1;
  });
  const drop = () => { if (!grab) return; if (grab.moved < 6) { side ^= 1; spinV += 5; window.Sfx?.whoosh?.(.6); } else window.Sfx?.whoosh?.(.4); grab = null; c.style.cursor = ''; };
  c.addEventListener('pointerup', drop); c.addEventListener('pointercancel', drop);

  let run = 0;
  const pass = { flip() { side ^= 1; spinV += 5; }, nudge() { spinV += 7; pts[N].x += .12; }, async print() {
    const me = ++run, d = read(), [pic] = await Promise.all([img(d.avatar || url(d.art)), document.fonts?.load('700 100px Archivo')]);
    if (me !== run) return;
    const x = face.getContext('2d'), r = rough.getContext('2d'), b = back.getContext('2d'), pad = 72;
    const wide = q => { if ('fontStretch' in q) q.fontStretch = 'expanded'; };
    x.fillStyle = '#101114'; x.fillRect(0, 0, W, Hh); cover(x, pic, 0, 0, W, Hh * .62);   // the player's own picture, like any ID card
    let g = x.createLinearGradient(0, Hh * .3, 0, Hh * .62); g.addColorStop(0, 'rgba(16,17,20,0)'); g.addColorStop(1, '#101114'); x.fillStyle = g; x.fillRect(0, 0, W, Hh * .63);
    g = x.createLinearGradient(0, 0, 0, 300); g.addColorStop(0, 'rgba(16,17,20,.75)'); g.addColorStop(1, 'rgba(16,17,20,0)'); x.fillStyle = g; x.fillRect(0, 0, W, 300);
    // roughness lives in green, metalness in blue
    r.fillStyle = 'rgb(0,96,40)'; r.fillRect(0, 0, W, Hh);
    const both = f => { f(x); f(r); };
    both(q => { wide(q); q.textBaseline = 'alphabetic'; q.fillStyle = q === r ? 'rgb(0,60,220)' : '#f2f2f4'; q.font = '700 46px Archivo,sans-serif'; q.fillText('PLAYRA', pad, 210); });
    x.textAlign = 'right'; x.font = '500 38px Archivo,sans-serif'; x.fillStyle = '#d6d7dc'; x.fillText('Player pass', W - pad, 210); x.textAlign = 'left';
    let size = 170; x.font = `700 ${size}px Archivo,sans-serif`;
    while (x.measureText(d.name).width > W - pad * 2 && size > 40) { size -= 6; x.font = `700 ${size}px Archivo,sans-serif`; }
    both(q => { q.font = x.font; q.fillStyle = q === r ? 'rgb(0,110,30)' : '#fff'; q.fillText(d.name, pad, Hh * .665); });
    x.fillStyle = '#b9bac2'; x.font = '500 44px Archivo,sans-serif'; d.lines.forEach((l, i) => x.fillText(l, pad, Hh * .72 + i * 60, W - pad * 2));
    const sw = 132, sh = 156, gap = (W - pad * 2 - sw * 5) / 4, sy = Hh - pad - sh;
    for (let i = 0; i < 5; i++) {
      const px = pad + i * (sw + gap), full = i < d.filled;
      both(q => { seatPath(q, px, sy, sw, sh); if (full) { q.fillStyle = q === r ? 'rgb(0,46,255)' : '#dcdee4'; q.fill(); }
        else { q.lineWidth = 10; q.strokeStyle = q === r ? 'rgb(0,60,120)' : '#ff4a45'; q.stroke(); } });
    }
    b.fillStyle = '#17181c'; b.fillRect(0, 0, W, Hh); wide(b);
    for (let row = 0; row < 11; row++) for (let i = 0; i < 6; i++) { seatPath(b, 74 + i * 150, 300 + row * 112, 84, 84); if (row === 6 && i === 3) { b.lineWidth = 7; b.strokeStyle = '#ff4a45'; b.stroke(); } else { b.fillStyle = '#24262b'; b.fill(); } }
    b.fillStyle = '#ededf0'; b.font = '700 46px Archivo,sans-serif'; b.fillText('PLAYRA', pad, 210);
    ft.needsUpdate = rt.needsUpdate = bt.needsUpdate = true;
  } };
  pass.print(); gl.compileAsync(scene, cam);
  return pass;
}

/* ---------- app: the lobby you are looking at, full width ---------- */
function makeLobby(host) {
  let cur = null, next = null, k = 1;
  const pool = {};
  const get = n => pool[n] ||= Object.assign(photoMaterial(n), { name: n });
  const v = addView(host, view => ({ draw(dt, t) {
    if (!cur || !ready(cur)) return false;
    lean(view, cur, t, .07, .045); cur.uniforms.reveal.value = 1; cur.uniforms.dolly.value = .05 + .03 * Math.sin(t * .17) + (next ? k * .12 : 0); drawPhoto(cur);
    if (next && ready(next)) {
      k = Math.min(1, k + dt / .9); lean(view, next, t, .07, .045);
      next.uniforms.reveal.value = smooth(0, 1, k) * .999; next.uniforms.dolly.value = .05 + .12 * (1 - k);
      gl.autoClear = false; drawPhoto(next); gl.autoClear = true;
      if (k >= 1) { cur = next; next = null; }
    }
  } }));
  return v && { show(art) { const m = get(art); m.uniforms.lamp.value = .7; m.uniforms.haze.value = .4; m.uniforms.tint.value.set(tintOf(art));
    if (!cur) cur = m; else if ((next || cur) !== m) { if (next) cur = next; next = cur === m ? null : m; k = 0; } } };
}

/* ---------- cards: the one you point at opens up into depth ---------- */
function makePeek() {
  const pool = {}; let m = null;
  const v = addView(document.createElement('div'), view => ({ draw(dt, t) {
    if (!m || !ready(m)) return false;
    lean(view, m, t, .1, .07); m.uniforms.dolly.value = lerp(m.uniforms.dolly.value, .14, 1 - Math.exp(-dt * 3)); drawPhoto(m);
  } }));
  if (!v) return null;
  v.canvas.classList.add('peek');
  const show = card => {
    const pic = card?.querySelector('.thumb,.tour-bg,.m-pic img,.swipe-pic'), art = pic?.src.match(/photos\/(\w+)\.webp/)?.[1];
    if (!art || pic.parentElement === v.host && v.on) return;
    v.host.classList.remove('live'); v.host = pic.parentElement; v.painted = false; v.on = true; pic.after(v.canvas);
    m = pool[art] ||= photoMaterial(art); m.uniforms.dolly.value = 0; m.uniforms.lamp.value = .8; m.uniforms.tint.value.set(tintOf(art));
  };
  document.addEventListener('pointerover', e => { if (e.pointerType !== 'touch') show(e.target.closest?.('.cards .row,.tour,.mission-card,.swipe-card:not([aria-hidden])')); });
  return show;
}

/* ---------- squad locked: a run at the stage ---------- */
function makeRush(host) {
  let at = 1; const m = gl && photoMaterial('lol'), u = m?.uniforms;
  const v = addView(host, view => ({ draw(dt, t) {
    if (!ready(m)) return false;
    at = Math.min(1, at + dt / 2.6); lean(view, m, t, .03, .02);
    u.dolly.value = .35 * (1 - Math.pow(1 - at, 3)); drawPhoto(m);
  } }));
  if (u) { u.focus.value.set(.42, .5); u.base.value = .5; u.haze.value = .5; }
  return v && { go() { at = 0; stir(3000); } };
}

/* ---------- hook it up to the page ---------- */
const Stage = window.Stage = {
  on: !!gl,
  dive() { if (heroView && scroller.scrollTop < innerHeight * .8) { diving = 1; return 720; } return 0; },
  surface() { diving = 0; }
};
if (gl) {
  document.documentElement.classList.add('has-stage');
  gl.autoClear = true;
  gl.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); document.documentElement.classList.remove('has-stage'); how?.classList.remove('pinned'); views.forEach(v => { v.on = false; v.host.classList.remove('live'); }); views.length = 0; });
  Stage.wall = makeWall(byId('ldWall'), g => window.pickLandingGame(g.name));
  Stage.hubs = makeWall(byId('hubWall'), g => window.pickHub(g.name));
  Stage.landingPass = makePass(byId('ldPass'), () => window.passData('landing'));
  Stage.pass = makePass(byId('gcPass'), () => window.passData('card'));
  Stage.lobby = makeLobby(byId('lobbyPhoto'));
  Stage.rush = makeRush(byId('rushPhoto'));
  Stage.peek = makePeek();
  requestAnimationFrame(frame);
}
dispatchEvent(new Event('stage'));
