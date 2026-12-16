import * as THREE from 'three';

/* ==========================================================================
   Sunflower Bloom — a living, cinematic sunflower bouquet
   --------------------------------------------------------------------------
   Architecture (single module, no build step):
     1. Utilities, quality tier and renderer setup (with WebGL fallback)
     2. Golden-hour lighting + generated image-based environment
     3. Shader patches: petal shaping/bloom, leaf flutter, stem bending,
        thin-surface translucency
     4. Procedural geometry: petals, seed discs, florets, bracts, leaves, stems
     5. Wind field (ambient turbulence + travelling gusts) driving
        damped springs for stems, heads and leaves
     6. Background, pollen with depth-of-field bokeh, cinematic camera
     7. Animation loop, interaction, resize, visibility and capture hooks
   ========================================================================== */

const canvas = document.querySelector('#flowerCanvas');
const breezeButton = document.querySelector('#breezeButton');
const params = new URLSearchParams(window.location.search);
const CAPTURE = params.has('capture');               // deterministic frame stepping for testing
const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

/* -------------------------------------------------------------------------- */
/* 1. Utilities                                                               */
/* -------------------------------------------------------------------------- */

const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const clamp01 = (v) => clamp(v, 0, 1);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hash1 = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
function noise1(x) {
  const i = Math.floor(x); const f = x - i; const u = f * f * (3 - 2 * f);
  return lerp(hash1(i), hash1(i + 1), u) * 2 - 1;
}
const fbm1 = (x) => noise1(x) * 0.6 + noise1(x * 2.13 + 17.3) * 0.28 + noise1(x * 4.37 + 41.1) * 0.12;

function detectQuality() {
  const forced = params.get('q');
  const coarse = window.matchMedia('(pointer: coarse)').matches;
  const small = Math.min(window.innerWidth, window.innerHeight) < 620;
  const fewCores = (navigator.hardwareConcurrency || 8) <= 4;
  const low = forced ? forced === 'low' : (coarse || small || fewCores);
  return low
    ? { tier: 'low', maxPixelRatio: 1.5, shadowSize: 1024, seeds: 1250, pollen: 140, petalSegments: [14, 6], leafSegments: [30, 16] }
    : { tier: 'high', maxPixelRatio: 2, shadowSize: 2048, seeds: 2100, pollen: 260, petalSegments: [18, 8], leafSegments: [44, 22] };
}

function showFallback(error, message) {
  document.body.classList.remove('is-loading');
  document.body.classList.add('no-webgl');
  if (error) console.error('Sunflower Bloom:', error);
  if (message) {
    const text = document.getElementById('fallbackText');
    const detail = document.getElementById('fallbackDetail');
    if (text) text.textContent = message;
    if (detail && error) detail.textContent = String(error && error.message ? error.message : error);
  }
}

function webglAvailable() {
  try {
    const test = document.createElement('canvas');
    return !!(window.WebGL2RenderingContext && test.getContext('webgl2'));
  } catch (e) {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Main                                                                       */
/* -------------------------------------------------------------------------- */

function main() {
  if (!webglAvailable()) { showFallback('WebGL2 not supported'); return; }

  document.body.classList.add('is-loading');
  const Q = detectQuality();
  let reducedMotion = motionQuery.matches || params.has('reduced');

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: CAPTURE
  });
  let pixelRatioCap = Math.min(window.devicePixelRatio || 1, Q.maxPixelRatio);
  renderer.setPixelRatio(pixelRatioCap);
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 120);

  /* ------------------------------------------------------------------------ */
  /* 2. Lighting — a low golden sun behind and to the right, sky + bounce IBL  */
  /* ------------------------------------------------------------------------ */

  const SUN_DIR = new THREE.Vector3(6.2, 3.4, 2.4).normalize();
  const sun = new THREE.DirectionalLight(new THREE.Color('#ffc78c'), 5.2);
  sun.position.copy(SUN_DIR).multiplyScalar(16);
  sun.target.position.set(0, -0.6, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(Q.shadowSize, Q.shadowSize);
  Object.assign(sun.shadow.camera, { left: -7.5, right: 7.5, top: 7.5, bottom: -7.5, near: 4, far: 32 });
  sun.shadow.camera.updateProjectionMatrix();
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);

  const hemi = new THREE.HemisphereLight(new THREE.Color('#ffe0b0'), new THREE.Color('#2b2a12'), 0.28);
  scene.add(hemi);

  // A tiny procedural sky: warm horizon, sun hot-spot, and a soft golden bounce
  // from the sunlit field in front of the flowers. Prefiltered once with PMREM.
  {
    const envScene = new THREE.Scene();
    const envMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: { uSun: { value: SUN_DIR } },
      vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: `
        varying vec3 vDir; uniform vec3 uSun;
        void main(){
          vec3 d = normalize(vDir);
          vec3 sky = mix(vec3(1.05,0.66,0.32), vec3(0.42,0.46,0.52), smoothstep(0.02, 0.85, d.y));
          vec3 ground = vec3(0.09,0.10,0.04);
          vec3 col = mix(ground, sky, smoothstep(-0.22, 0.06, d.y));
          col += vec3(0.62,0.44,0.20) * pow(max(dot(d, normalize(vec3(-0.35,0.1,1.0))),0.0), 2.0) * 0.85;
          float s = max(dot(d, uSun), 0.0);
          col += vec3(1.0,0.72,0.42) * (pow(s, 900.0) * 60.0 + pow(s, 10.0) * 1.4);
          gl_FragColor = vec4(col, 1.0);
        }`
    });
    envScene.add(new THREE.Mesh(new THREE.SphereGeometry(10, 48, 24), envMat));
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(envScene, 0.02).texture;
    scene.environmentIntensity = 0.4;
    pmrem.dispose();
    envMat.dispose();
  }

  /* ------------------------------------------------------------------------ */
  /* 3. Shader patching helpers                                               */
  /* ------------------------------------------------------------------------ */

  const shared = { uTime: { value: 0 } };

  // Thin-surface translucency: sunlight arriving on the far side of a petal or
  // leaf glows through it, strongest when looking towards the sun. Uses the
  // shadowed sun contribution left in `directLight` after three's light loop.
  const TRANSLUCENCY = `
    #include <lights_fragment_end>
    #if NUM_DIR_LIGHTS > 0
    {
      vec3 Lt = directLight.direction;
      float thin = saturate(dot(-normal, Lt));
      float towardSun = pow(saturate(dot(-geometryViewDir, Lt)), 3.0);
      reflectedLight.directDiffuse += diffuseColor.rgb * uTransTint * directLight.color
        * (0.24 * thin + 1.4 * towardSun * (0.2 + thin)) * uTranslucency;
    }
    #endif`;

  function patch(material, o) {
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, o.uniforms || {});
      let vs = shader.vertexShader;
      let fs = shader.fragmentShader;
      if (o.vertexPars) vs = vs.replace('#include <common>', `#include <common>\n${o.vertexPars}`);
      if (o.beginNormal) vs = vs.replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>\n${o.beginNormal}`);
      if (o.beginVertex) vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${o.beginVertex}`);
      if (o.fragmentPars || o.translucent) {
        fs = fs.replace('#include <common>', `#include <common>\n${o.fragmentPars || ''}\n${o.translucent ? 'uniform float uTranslucency; uniform vec3 uTransTint;' : ''}`);
      }
      if (o.colorFragment) fs = fs.replace('#include <color_fragment>', `#include <color_fragment>\n${o.colorFragment}`);
      if (o.roughnessFragment) fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${o.roughnessFragment}`);
      if (o.translucent) fs = fs.replace('#include <lights_fragment_end>', TRANSLUCENCY);
      shader.vertexShader = vs;
      shader.fragmentShader = fs;
    };
    material.customProgramCacheKey = () => o.key;
    return material;
  }

  function depthMaterial(o) {
    const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
    return patch(m, { uniforms: o.uniforms, vertexPars: o.vertexPars, beginVertex: o.depthVertex, key: `${o.key}-depth` });
  }

  const GLSL_HASH = `
    float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
    float vnoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); vec2 u = f*f*(3.0-2.0*f);
      return mix(mix(hash12(i), hash12(i+vec2(1,0)), u.x), mix(hash12(i+vec2(0,1)), hash12(i+vec2(1,1)), u.x), u.y); }`;

  /* ---------------------------- Petals ------------------------------------ */
  // Every petal is the same flat grid (position.xy = uv). Its outline, cupping,
  // grooves, curl, twist, asymmetry, flutter and bloom opening are all evaluated
  // on the GPU from per-instance attributes, and normals are rebuilt by finite
  // differences, so lighting stays correct while the petal moves.
  const PETAL_VERTEX_PARS = `
    uniform float uTime; uniform float uFlutter; uniform float uBloomTime;
    attribute vec4 aShape;   // length, width, asymmetry, curl
    attribute vec4 aMotion;  // phase, twist, cup, bloom delay (s)
    attribute vec2 aPose;    // open angle, closed angle
    varying vec2 vPetalUv; varying float vPetalSeed;

    float petalBloom(){
      float x = clamp((uBloomTime - aMotion.w) / 2.7, 0.0, 1.0);
      return 1.0 - pow(1.0 - x, 3.0) + 0.06 * sin(x * 3.14159) * x;
    }

    vec3 petalShape(vec2 st, float bloom){
      float u = st.x;
      float a = (st.y - 0.5) * 2.0;
      float grow = mix(0.6, 1.0, smoothstep(0.0, 0.75, bloom));
      float L = aShape.x * grow;
      float W = aShape.y * mix(0.7, 1.0, bloom);
      float prof = 0.12 + 0.88 * pow(max(sin(3.14159 * pow(max(u, 0.0), 0.68)), 0.0), 0.62);
      float w = 0.5 * W * prof;
      vec3 p;
      p.x = u * L;
      p.y = a * w + aShape.z * W * sin(3.14159 * u) * u;
      p.z = aMotion.z * a * a * w * 1.7                         // edges cup forward
          + 0.010 * W * cos(a * 8.2) * sin(3.14159 * u)          // longitudinal grooves
          + aShape.w * L * u * u                                  // tip curl
          + 0.04 * L * sin(u * 5.0 + aMotion.x) * u;             // gentle wave
      float tw = aMotion.y * u;
      float c = cos(tw); float s = sin(tw);
      p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c);
      float ph = aMotion.x;
      float fl = sin(uTime * 2.3 + ph + u * 3.5) + 0.55 * sin(uTime * 3.7 + ph * 1.9 + a * 2.0) + 0.3 * sin(uTime * 6.3 + ph * 0.7 + u * 7.0);
      p.z += fl * uFlutter * 0.05 * L * u * u;
      p.y += sin(uTime * 1.9 + ph * 2.7) * uFlutter * 0.018 * L * u * u;
      p.z += (1.0 - bloom) * 0.95 * L * u * u;                    // closed buds curl inward
      float ang = mix(aPose.y, aPose.x, bloom);
      float ca = cos(ang); float sa = sin(ang);
      p.xz = vec2(p.x * ca - p.z * sa, p.x * sa + p.z * ca);
      return p;
    }`;

  function petalMaterial(uniforms) {
    const opts = {
      key: 'petal-v5',
      uniforms,
      vertexPars: PETAL_VERTEX_PARS,
      beginNormal: `
        float bloomK = petalBloom();
        vec3 pp0 = petalShape(position.xy, bloomK);
        vec3 ppu = petalShape(position.xy + vec2(0.012, 0.0), bloomK);
        vec3 ppv = petalShape(position.xy + vec2(0.0, 0.025), bloomK);
        objectNormal = normalize(cross(ppu - pp0, ppv - pp0));
        vPetalUv = position.xy; vPetalSeed = aMotion.x;`,
      beginVertex: 'transformed = pp0;',
      depthVertex: 'transformed = petalShape(position.xy, petalBloom());',
      fragmentPars: `${GLSL_HASH}
        uniform vec3 uPetalBase; uniform vec3 uPetalMid; uniform vec3 uPetalTip;
        varying vec2 vPetalUv; varying float vPetalSeed;`,
      colorFragment: `
        float pu = vPetalUv.x; float pa = (vPetalUv.y - 0.5) * 2.0;
        vec3 pc = mix(uPetalBase, uPetalMid, smoothstep(0.0, 0.45, pu));
        pc = mix(pc, uPetalTip, smoothstep(0.5, 1.0, pu) * 0.65);
        float vein = pow(0.5 + 0.5 * cos(pa * 31.0 + sin(pu * 5.0 + vPetalSeed) * 0.7), 4.0);
        pc *= 1.0 - 0.09 * vein * smoothstep(0.04, 0.3, pu);
        pc *= 0.93 + 0.12 * vnoise(vec2(pu * 9.0, pa * 3.0) + vPetalSeed * 3.1);
        pc *= mix(0.42, 1.0, smoothstep(0.0, 0.2, pu));
        float aged = smoothstep(0.82, 1.0, pu) * step(0.8, fract(vPetalSeed * 7.13));
        pc = mix(pc, pc * vec3(0.78, 0.55, 0.32), aged * 0.55);
        if (!gl_FrontFacing) pc *= vec3(0.98, 0.93, 0.78);
        diffuseColor.rgb *= pc;`,
      roughnessFragment: 'roughnessFactor = clamp(roughnessFactor + 0.12 * (vnoise(vPetalUv * vec2(14.0, 5.0)) - 0.5), 0.0, 1.0);',
      translucent: true
    };
    const m = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, roughness: 0.52, metalness: 0, side: THREE.DoubleSide,
      sheen: 0.55, sheenRoughness: 0.5, sheenColor: new THREE.Color('#ffd27a'), envMapIntensity: 0.85
    });
    patch(m, opts);
    return { material: m, depth: depthMaterial(opts) };
  }

  /* ----------------------------- Leaves ----------------------------------- */
  function leafMaterial(uniforms) {
    const opts = {
      key: 'leaf-v5',
      uniforms,
      vertexPars: 'uniform float uTime; uniform float uFlutter; uniform float uPhase; uniform float uLen; varying vec2 vLeafUv;',
      beginVertex: `
        float lu = uv.x; float la = uv.y * 2.0 - 1.0;
        float lw = sin(uTime * 2.4 + uPhase + lu * 4.0) * 0.6 + sin(uTime * 4.1 + uPhase * 1.7 + la * 3.0) * 0.4;
        transformed.y += lw * uFlutter * 0.055 * lu * lu * uLen;
        transformed.y += la * sin(uTime * 1.6 + uPhase) * uFlutter * 0.03 * lu * uLen;
        vLeafUv = uv;`,
      depthVertex: `
        float lu = uv.x; float la = uv.y * 2.0 - 1.0;
        float lw = sin(uTime * 2.4 + uPhase + lu * 4.0) * 0.6 + sin(uTime * 4.1 + uPhase * 1.7 + la * 3.0) * 0.4;
        transformed.y += lw * uFlutter * 0.055 * lu * lu * uLen;
        transformed.y += la * sin(uTime * 1.6 + uPhase) * uFlutter * 0.03 * lu * uLen;`,
      fragmentPars: `${GLSL_HASH} varying vec2 vLeafUv;`,
      colorFragment: `
        float lu = vLeafUv.x; float la = vLeafUv.y * 2.0 - 1.0; float aa = abs(la);
        float mid = exp(-aa * 16.0) * (1.0 - smoothstep(0.8, 1.0, lu));
        float sec = smoothstep(0.36, 0.5, abs(fract(lu * 6.5 - aa * 1.35 + 0.1) - 0.5))
                  * smoothstep(0.04, 0.12, lu) * (1.0 - smoothstep(0.55, 0.92, aa)) * (1.0 - smoothstep(0.85, 1.0, lu));
        float net = smoothstep(0.38, 0.5, abs(fract(vnoise(vLeafUv * vec2(40.0, 26.0)) * 3.0) - 0.5));
        vec3 lc = diffuseColor.rgb;
        lc *= 0.94 + 0.12 * vnoise(vLeafUv * vec2(18.0, 9.0));
        lc *= 1.0 - 0.05 * net;
        float veins = mid * 0.55 + sec * 0.32;
        if (gl_FrontFacing) {
          lc = mix(lc, lc * vec3(1.35, 1.32, 0.95), veins);
        } else {
          lc *= vec3(1.28, 1.32, 1.05);
          lc = mix(lc, lc * vec3(1.35, 1.35, 1.1), veins * 1.2);
        }
        diffuseColor.rgb = lc;`,
      roughnessFragment: 'roughnessFactor = gl_FrontFacing ? roughnessFactor : min(1.0, roughnessFactor + 0.15);',
      translucent: true
    };
    const m = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.6, metalness: 0, side: THREE.DoubleSide,
      sheen: 0.35, sheenRoughness: 0.75, sheenColor: new THREE.Color('#b8cf86'), envMapIntensity: 0.75
    });
    patch(m, opts);
    return { material: m, depth: depthMaterial(opts) };
  }

  /* ------------------------------ Stems ----------------------------------- */
  // Stems bend as a loaded cantilever: offset(s) = bend * s²(3 − s)/2, where
  // s is the normalised height. The same profile is evaluated on the CPU to
  // carry the head and leaves along, so nothing detaches while bending.
  function stemMaterial(uniforms) {
    const opts = {
      key: 'stem-v5',
      uniforms,
      vertexPars: 'uniform vec3 uBend; uniform float uStemH; varying vec2 vStemUv;',
      beginVertex: `
        float sH = clamp(position.y / uStemH, 0.0, 1.0);
        float prof = sH * sH * (3.0 - sH) * 0.5;
        transformed += vec3(uBend.x, -uBend.y, uBend.z) * prof;
        vStemUv = uv;`,
      depthVertex: `
        float sH = clamp(position.y / uStemH, 0.0, 1.0);
        float prof = sH * sH * (3.0 - sH) * 0.5;
        transformed += vec3(uBend.x, -uBend.y, uBend.z) * prof;`,
      fragmentPars: `${GLSL_HASH} varying vec2 vStemUv;`,
      colorFragment: `
        float stri = 0.5 + 0.5 * sin(vStemUv.y * 6.2831 * 9.0 + vnoise(vStemUv * vec2(30.0, 4.0)) * 2.0);
        diffuseColor.rgb *= 0.9 + 0.1 * stri;
        diffuseColor.rgb *= 0.92 + 0.14 * vnoise(vStemUv * vec2(90.0, 12.0));`,
      translucent: false
    };
    const m = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, vertexColors: true, roughness: 0.62, metalness: 0,
      sheen: 0.25, sheenRoughness: 0.7, sheenColor: new THREE.Color('#9fb070'), envMapIntensity: 0.6
    });
    patch(m, opts);
    return { material: m, depth: depthMaterial(opts) };
  }

  /* ------------------------------------------------------------------------ */
  /* 4. Procedural geometry                                                   */
  /* ------------------------------------------------------------------------ */

  const tmpColor = new THREE.Color();

  function gridIndices(rows, cols) {
    const idx = [];
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * (cols + 1) + j;
        const b = a + cols + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    return idx;
  }

  // Flat petal grid; the shape lives in the vertex shader.
  function petalGridGeometry() {
    const [rows, cols] = Q.petalSegments;
    const pos = []; const nrm = [];
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) { pos.push(i / rows, j / cols, 0); nrm.push(0, 0, 1); }
    }
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setIndex(gridIndices(rows, cols));
    return g;
  }

  /**
   * Generic blade (leaf / bract). Lies along +x, width along z, face normal +y.
   */
  function bladeGeometry(o) {
    const rnd = mulberry32(o.seed);
    const rows = o.rows; const cols = o.cols;
    const pos = []; const uv = []; const col = [];
    const ruffle = rnd() * TAU;
    const teeth = o.teeth ? o.teeth + Math.floor(rnd() * 5) : 0;
    const cBase = new THREE.Color(o.colors[0]); const cMid = new THREE.Color(o.colors[1]);
    const cTip = new THREE.Color(o.colors[2]); const cEdge = new THREE.Color(o.colors[3]);
    for (let i = 0; i <= rows; i++) {
      const u = i / rows;
      let prof = Math.pow(Math.max(Math.sin(Math.PI * Math.pow(u, o.widest)), 0), o.fullness);
      if (teeth) {
        const saw = 1 - ((u * teeth) % 1);
        prof *= 1 - o.toothDepth * saw * smoothstep(0.04, 0.18, u) * (1 - smoothstep(0.86, 1, u));
      }
      const hw = 0.5 * o.W * prof;
      for (let j = 0; j <= cols; j++) {
        const a = (j / cols) * 2 - 1;
        const x = u * o.L;
        const z = a * hw + o.asym * o.W * Math.sin(Math.PI * u);
        const y = o.fold * Math.abs(a) * hw
          + o.arch * o.L * Math.sin(Math.PI * u)
          - o.droop * o.L * Math.pow(u, 2.3)
          + o.ruffle * o.L * Math.sin(u * 19 + ruffle + a * 1.4) * a * a * smoothstep(0.1, 0.5, u)
          + (o.quilt || 0) * o.L * (Math.sin(Math.PI * (((u * 6.5 - Math.abs(a) * 1.35 + 0.1) % 1 + 1) % 1)) * (1 - a * a) * smoothstep(0.05, 0.2, u) * (1 - smoothstep(0.85, 1, u))
            - 1.6 * Math.exp(-Math.abs(a) * 9) * smoothstep(0.02, 0.15, u) * (1 - u));
        pos.push(x, y, z);
        uv.push(u, (a + 1) / 2);
        tmpColor.copy(cBase).lerp(cMid, smoothstep(0, 0.5, u)).lerp(cTip, smoothstep(0.55, 1, u) * 0.6);
        tmpColor.lerp(cEdge, smoothstep(0.75, 1, Math.abs(a)) * 0.35);
        const mott = 0.9 + 0.2 * (0.5 + 0.5 * Math.sin(u * 23 + a * 7 + o.seed) * Math.sin(u * 9 - a * 5 + o.seed * 0.3));
        tmpColor.multiplyScalar(mott * (0.72 + 0.28 * smoothstep(0, 0.18, u)));
        col.push(tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }
    const idx = [];
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * (cols + 1) + j; const b = a + cols + 1;
        idx.push(a, a + 1, b, b, a + 1, b + 1);   // face normal +y
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  // Seed cell: a low hexagonal dome; vertex colours darken the crevices.
  const seedGeometry = (() => {
    const pts = [[0, -0.1], [1, -0.1], [1, 0.42], [0.93, 0.72], [0.72, 0.92], [0.4, 1.02], [0, 1.06]]
      .map(([x, y]) => new THREE.Vector2(x, y));
    const g = new THREE.LatheGeometry(pts, 6);
    g.rotateX(Math.PI / 2);
    const p = g.attributes.position; const col = [];
    for (let i = 0; i < p.count; i++) {
      const k = 0.18 + 0.82 * smoothstep(-0.1, 1.0, p.getZ(i));
      col.push(k, k, k);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  })();

  // Disc floret: a short tube whose tip is dusted with pollen-gold.
  const floretGeometry = (() => {
    const g = new THREE.CylinderGeometry(0.62, 0.45, 1, 6, 4);
    g.translate(0, 0.5, 0);
    g.rotateX(Math.PI / 2);
    const p = g.attributes.position; const col = [];
    const body = new THREE.Color('#2a170a'); const mid = new THREE.Color('#6b3c10'); const tip = new THREE.Color('#e3a628');
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i);
      tmpColor.copy(body).lerp(mid, smoothstep(0.25, 0.7, z)).lerp(tip, smoothstep(0.72, 1.0, z));
      tmpColor.multiplyScalar(0.35 + 0.65 * smoothstep(0, 0.6, z));
      col.push(tmpColor.r, tmpColor.g, tmpColor.b);
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    return g;
  })();

  const seedMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, metalness: 0, envMapIntensity: 0.9 });
  const floretMaterial = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0, envMapIntensity: 0.8 });
  const discBaseMaterial = new THREE.MeshStandardMaterial({ color: new THREE.Color('#1c1008'), roughness: 0.95 });
  const greenBackMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#3a5a22'), roughness: 0.66, sheen: 0.6, sheenRoughness: 0.6, sheenColor: new THREE.Color('#b9c98a')
  });
  const bractMaterial = new THREE.MeshPhysicalMaterial({
    vertexColors: true, roughness: 0.62, side: THREE.DoubleSide, sheen: 0.5, sheenRoughness: 0.6, sheenColor: new THREE.Color('#b9c98a')
  });

  // Slightly domed seed bed with a shallow dip in the very centre.
  const discSurface = (rn) => 0.055 * (1 - rn * rn) - 0.018 * Math.exp(-rn * rn * 22);

  const Z_AXIS = new THREE.Vector3(0, 0, 1);
  const dummy = new THREE.Object3D();
  const tmpV = new THREE.Vector3();
  const tmpV2 = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpQ2 = new THREE.Quaternion();

  function buildSeedDisc(head, R, seed) {
    const rnd = mulberry32(seed);
    const N = Q.seeds;
    const GA = Math.PI * (3 - Math.sqrt(5));
    const cell = (R / Math.sqrt(N)) * 0.98;
    const seedList = []; const floretList = [];
    for (let i = 0; i < N; i++) {
      const rn = Math.sqrt((i + 0.5) / N);
      (rn < 0.7 ? seedList : floretList).push({ i, rn });
    }

    const seeds = new THREE.InstancedMesh(seedGeometry, seedMaterial, seedList.length);
    const florets = new THREE.InstancedMesh(floretGeometry, floretMaterial, floretList.length);
    const cCentreA = new THREE.Color('#6f6e26'); const cCentreB = new THREE.Color('#4d3e18');
    const cBrown = new THREE.Color('#4a2c13'); const cDark = new THREE.Color('#26160a');
    const cPurple = new THREE.Color('#3a1c16'); const cPale = new THREE.Color('#6b4a24');

    const place = (rn, angle, lean) => {
      const r = rn * R;
      const z = discSurface(rn);
      const slope = (discSurface(Math.min(rn + 0.01, 1)) - discSurface(Math.max(rn - 0.01, 0))) / (0.02 * R);
      const radial = tmpV2.set(Math.cos(angle), Math.sin(angle), 0);
      const normal = tmpV.set(-radial.x * slope, -radial.y * slope, 1).normalize();
      normal.addScaledVector(radial, Math.tan(lean)).normalize();
      dummy.position.set(radial.x * r, radial.y * r, z);
      tmpQ.setFromUnitVectors(Z_AXIS, normal);
      tmpQ2.setFromAxisAngle(Z_AXIS, rnd() * TAU);
      dummy.quaternion.copy(tmpQ).multiply(tmpQ2);
    };

    seedList.forEach(({ i, rn }, k) => {
      const angle = i * GA + (rnd() - 0.5) * 0.02;
      place(rn, angle, 0);
      const size = cell * (0.9 + 0.22 * rn + (rnd() - 0.5) * 0.12);
      const h = rn < 0.3 ? lerp(0.55, 0.9, rn / 0.3) : 1.05 + 0.35 * smoothstep(0.3, 0.68, rn);
      dummy.scale.set(size, size * (0.92 + rnd() * 0.16), size * h * (0.85 + rnd() * 0.3));
      dummy.updateMatrix();
      seeds.setMatrixAt(k, dummy.matrix);
      if (rn < 0.18) tmpColor.copy(cCentreA).lerp(cCentreB, rn / 0.18);
      else if (rn < 0.36) tmpColor.copy(cCentreB).lerp(cBrown, smoothstep(0.18, 0.36, rn));
      else tmpColor.copy(cBrown).lerp(cDark, smoothstep(0.36, 0.62, rn));
      if (rn > 0.32 && rnd() < 0.3) tmpColor.lerp(cPurple, 0.6);
      if (rn > 0.3 && rnd() < 0.04) tmpColor.lerp(cPale, 0.7);
      tmpColor.multiplyScalar(0.7 + rnd() * 0.6);
      seeds.setColorAt(k, tmpColor);
    });

    floretList.forEach(({ i, rn }, k) => {
      const angle = i * GA + (rnd() - 0.5) * 0.03;
      const band = smoothstep(0.7, 1.0, rn);
      place(rn, angle, 0.15 + 0.75 * band + (rnd() - 0.5) * 0.15);
      const size = cell * (1.12 + rnd() * 0.22);
      const h = cell * (2.0 + 2.4 * band) * (0.8 + rnd() * 0.4);
      dummy.scale.set(size, size, h);
      dummy.updateMatrix();
      florets.setMatrixAt(k, dummy.matrix);
      const k2 = (0.75 + rnd() * 0.5) * (1.1 - 0.3 * band);
      tmpColor.setRGB(k2, k2 * (0.94 + rnd() * 0.08), k2 * (0.9 - 0.2 * band));
      florets.setColorAt(k, tmpColor);
    });
    seeds.instanceMatrix.needsUpdate = true; seeds.instanceColor.needsUpdate = true;
    florets.instanceMatrix.needsUpdate = true; florets.instanceColor.needsUpdate = true;
    seeds.receiveShadow = true; florets.receiveShadow = true;
    seeds.computeBoundingSphere(); florets.computeBoundingSphere();
    head.add(seeds, florets);

    // Dark bed under the seeds so no gaps read through.
    const bed = new THREE.CircleGeometry(R * 1.02, 72);
    const bp = bed.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const rn = Math.hypot(bp.getX(i), bp.getY(i)) / R;
      bp.setZ(i, discSurface(Math.min(rn, 1)) - 0.006);
    }
    bed.computeVertexNormals();
    const bedMesh = new THREE.Mesh(bed, discBaseMaterial);
    bedMesh.receiveShadow = true; bedMesh.castShadow = true;
    head.add(bedMesh);
  }

  function buildHead(cfg) {
    const head = new THREE.Group();
    const rnd = mulberry32(cfg.seed * 977);
    const R = 0.62;

    // Green receptacle behind the head.
    const back = new THREE.SphereGeometry(R * 1.04, 40, 12, 0, TAU, Math.PI / 2, Math.PI / 2);
    back.rotateX(Math.PI / 2);
    back.scale(1, 1, 0.42);
    const backMesh = new THREE.Mesh(back, greenBackMaterial);
    backMesh.position.z = -0.03;
    backMesh.castShadow = true; backMesh.receiveShadow = true;
    head.add(backMesh);

    // Phyllaries (bracts): three overlapping whorls of pointed green scales.
    const bractGeo = bladeGeometry({
      L: 0.44, W: 0.17, rows: 8, cols: 4, widest: 0.5, fullness: 0.8, teeth: 0, toothDepth: 0,
      fold: 0.12, arch: 0.02, droop: -0.22, ruffle: 0.01, asym: 0.04, seed: cfg.seed + 5,
      colors: ['#253f17', '#3e6025', '#5d6c2c', '#6f7a3a']
    });
    const bractCount = 42;
    const bracts = new THREE.InstancedMesh(bractGeo, bractMaterial, bractCount);
    for (let i = 0; i < bractCount; i++) {
      const ring = i % 3;
      const theta = (i / bractCount) * TAU + ring * 0.21 + (rnd() - 0.5) * 0.08;
      const rr = R * (0.98 - ring * 0.14);
      dummy.position.set(Math.cos(theta) * rr, Math.sin(theta) * rr, -0.04 - ring * 0.07);
      dummy.rotation.set(-Math.PI / 2 + (rnd() - 0.5) * 0.3, 0.35 + ring * 0.28 + rnd() * 0.15, theta, 'ZYX');
      const s = 0.85 + rnd() * 0.35 - ring * 0.08;
      dummy.scale.set(s, s, s);
      dummy.updateMatrix();
      bracts.setMatrixAt(i, dummy.matrix);
    }
    bracts.castShadow = true; bracts.receiveShadow = true;
    bracts.computeBoundingSphere();
    head.add(bracts);

    // Ray florets (petals): 34 + 21, two whorls, all shaped on the GPU.
    const uniforms = {
      uTime: shared.uTime,
      uFlutter: { value: 0.3 },
      uBloomTime: { value: reducedMotion ? 100 : -10 },
      uPetalBase: { value: new THREE.Color('#c2700e') },
      uPetalMid: { value: new THREE.Color('#f4b51a') },
      uPetalTip: { value: new THREE.Color('#ffd23e') },
      uTranslucency: { value: 1.0 },
      uTransTint: { value: new THREE.Vector3(1.1, 0.86, 0.42) }
    };
    const { material, depth } = petalMaterial(uniforms);
    const rings = [
      { count: 34, radius: R * 0.97, z: -0.035, L: 0.98, W: 0.31, open: [0.02, 0.2], closed: 1.3, curl: [-0.2, -0.04], delay: [0.0, 0.35], offset: 0 },
      { count: 21, radius: R * 0.92, z: 0.0, L: 0.9, W: 0.3, open: [0.14, 0.36], closed: 1.48, curl: [-0.14, 0.02], delay: [0.3, 0.75], offset: Math.PI / 21 }
    ];
    for (const ring of rings) {
      const geo = petalGridGeometry();
      const shape = new Float32Array(ring.count * 4);
      const motion = new Float32Array(ring.count * 4);
      const pose = new Float32Array(ring.count * 2);
      const mesh = new THREE.InstancedMesh(geo, material, ring.count);
      for (let i = 0; i < ring.count; i++) {
        const theta = (i / ring.count) * TAU + ring.offset + (rnd() - 0.5) * 0.07;
        dummy.position.set(Math.cos(theta) * ring.radius, Math.sin(theta) * ring.radius, ring.z + (rnd() - 0.5) * 0.02);
        dummy.rotation.set((rnd() - 0.5) * 0.3, 0, theta, 'ZYX');
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        mesh.setMatrixAt(i, dummy.matrix);
        const short = rnd() < 0.06 ? 0.78 : 1;
        shape.set([ring.L * (0.88 + rnd() * 0.2) * short, ring.W * (0.84 + rnd() * 0.3), (rnd() - 0.5) * 0.32, lerp(ring.curl[0], ring.curl[1], rnd())], i * 4);
        motion.set([rnd() * TAU, (rnd() - 0.5) * 0.6, 0.06 + rnd() * 0.3, lerp(ring.delay[0], ring.delay[1], rnd())], i * 4);
        pose.set([lerp(ring.open[0], ring.open[1], rnd()), ring.closed + (rnd() - 0.5) * 0.15], i * 2);
        tmpColor.setRGB(1, 0.94 + rnd() * 0.1, 0.84 + rnd() * 0.22);
        mesh.setColorAt(i, tmpColor);
      }
      geo.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 4));
      geo.setAttribute('aMotion', new THREE.InstancedBufferAttribute(motion, 4));
      geo.setAttribute('aPose', new THREE.InstancedBufferAttribute(pose, 2));
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.needsUpdate = true;
      mesh.customDepthMaterial = depth;
      mesh.castShadow = true; mesh.receiveShadow = true;
      mesh.frustumCulled = false;          // the shader moves vertices well beyond the grid's bounds
      head.add(mesh);
    }

    buildSeedDisc(head, R, cfg.seed);
    return { head, uniforms, petalMaterial: material, petalDepth: depth };
  }

  function stemGeometry(curve, seed) {
    const seg = 72; const rad = 12;
    const frames = curve.computeFrenetFrames(seg, false);
    const pos = []; const nrm = []; const uv = []; const col = [];
    const cBase = new THREE.Color('#4b4a24'); const cMid = new THREE.Color('#3f6a28'); const cTop = new THREE.Color('#5b7f31');
    const P = new THREE.Vector3(); const n = new THREE.Vector3();
    for (let i = 0; i <= seg; i++) {
      const t = i / seg;
      curve.getPointAt(t, P);
      const r = lerp(0.085, 0.05, Math.pow(t, 0.7)) * (1 + 0.035 * Math.sin(t * 37 + seed)) + 0.035 * smoothstep(0.88, 1, t);
      tmpColor.copy(cBase).lerp(cMid, smoothstep(0, 0.3, t)).lerp(cTop, smoothstep(0.6, 1, t));
      for (let j = 0; j <= rad; j++) {
        const ang = (j / rad) * TAU;
        n.copy(frames.normals[i]).multiplyScalar(Math.cos(ang)).addScaledVector(frames.binormals[i], Math.sin(ang));
        pos.push(P.x + n.x * r, P.y + n.y * r, P.z + n.z * r);
        nrm.push(n.x, n.y, n.z);
        uv.push(t, j / rad);
        col.push(tmpColor.r, tmpColor.g, tmpColor.b);
      }
    }
    const idx = [];
    for (let i = 0; i < seg; i++) {
      for (let j = 0; j < rad; j++) {
        const a = i * (rad + 1) + j; const b = a + rad + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    return g;
  }

  const petioleMaterial = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color('#46702b'), roughness: 0.6, sheen: 0.6, sheenColor: new THREE.Color('#c9d79a')
  });

  /* ------------------------------------------------------------------------ */
  /* Layouts                                                                  */
  /* ------------------------------------------------------------------------ */

  const LAYOUTS = {
    wide: [
      { head: [-2.05, 0.42, -0.5], base: [-0.2, -0.1], scale: 0.9, yaw: -0.4, pitch: 0.06, roll: -0.12, seed: 11, order: 1, leafSide: -1 },
      { head: [0.08, 1.24, 0.32], base: [0.02, 0.12], scale: 1.0, yaw: 0.05, pitch: 0.14, roll: 0.04, seed: 23, order: 0, leafSide: 1 },
      { head: [2.05, 0.6, -0.42], base: [0.22, -0.05], scale: 0.93, yaw: 0.42, pitch: 0.05, roll: 0.12, seed: 37, order: 2, leafSide: 1 }
    ],
    tall: [
      { head: [-1.18, 0.75, -0.5], base: [-0.15, -0.1], scale: 0.86, yaw: -0.34, pitch: 0.06, roll: -0.1, seed: 11, order: 1, leafSide: -1 },
      { head: [0.14, 2.75, 0.3], base: [0.02, 0.12], scale: 0.96, yaw: 0.05, pitch: 0.14, roll: 0.04, seed: 23, order: 0, leafSide: 1 },
      { head: [1.22, -0.95, -0.36], base: [0.16, -0.05], scale: 0.88, yaw: 0.38, pitch: 0.04, roll: 0.1, seed: 37, order: 2, leafSide: 1 }
    ]
  };
  const HEAD_RADIUS = 1.58;

  /* ------------------------------------------------------------------------ */
  /* Bouquet construction                                                     */
  /* ------------------------------------------------------------------------ */

  const bouquet = new THREE.Group();
  scene.add(bouquet);
  let flowers = [];
  let layoutKey = '';
  let baseY = -4.6;

  function disposeBouquet() {
    bouquet.traverse((obj) => {
      if (obj.isMesh) {
        if (obj.geometry !== seedGeometry && obj.geometry !== floretGeometry) obj.geometry.dispose();
        if (obj.customDepthMaterial) obj.customDepthMaterial.dispose();
      }
    });
    for (const f of flowers) {
      f.headParts.petalMaterial.dispose();
      f.stemMat.material.dispose();
      for (const leaf of f.leaves) leaf.mat.material.dispose();
    }
    bouquet.clear();
    flowers = [];
  }

  function spring(value = 0) { return { x: value, v: 0 }; }

  function buildBouquet(key, yBase) {
    disposeBouquet();
    layoutKey = key;
    baseY = yBase;
    const layout = LAYOUTS[key];
    layout.forEach((cfg, index) => {
      const rnd = mulberry32(cfg.seed * 31 + 7);
      const rig = new THREE.Group();
      rig.position.set(cfg.base[0], baseY, cfg.base[1]);
      bouquet.add(rig);

      const tip = new THREE.Vector3(cfg.head[0] - cfg.base[0], cfg.head[1] - baseY, cfg.head[2] - cfg.base[1]);
      const H = tip.y;
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(tip.x * 0.08, H * 0.3, tip.z * 0.25),
        new THREE.Vector3(tip.x * 0.5 + (rnd() - 0.5) * 0.1, H * 0.68, tip.z * 0.7 - 0.05),
        new THREE.Vector3(tip.x * 0.94, H * 0.95, tip.z * 0.95),
        tip.clone()
      ], false, 'centripetal');

      const stemUniforms = { uBend: { value: new THREE.Vector3() }, uStemH: { value: H } };
      const stemMat = stemMaterial(stemUniforms);
      const stem = new THREE.Mesh(stemGeometry(curve, cfg.seed), stemMat.material);
      stem.customDepthMaterial = stemMat.depth;
      stem.castShadow = true; stem.receiveShadow = true;
      rig.add(stem);

      // Leaves: alternate along the stem, larger and lower first.
      const leaves = [];
      const nodes = [0.14, 0.27, 0.41, 0.56, 0.7];
      const leafCount = index === 1 ? 5 : 4;
      for (let i = 0; i < leafCount; i++) {
        const t = nodes[i] + (rnd() - 0.5) * 0.04;
        const anchor = curve.getPointAt(t);
        const side = (i % 2 === 0 ? 1 : -1) * cfg.leafSide;
        const azimuth = (side > 0 ? 0 : Math.PI) + (side > 0 ? -1 : 1) * (0.25 + rnd() * 0.75) * (i % 3 === 1 ? -1 : 1);
        const size = lerp(1.6, 1.0, i / (leafCount - 1)) * (0.9 + rnd() * 0.2) * cfg.scale;
        const L = size; const W = size * 0.84;
        const pivot = new THREE.Group();
        pivot.position.copy(anchor);
        pivot.rotation.order = 'YZX';
        const elevation = 0.42 + rnd() * 0.35;
        const roll = (rnd() - 0.5) * 0.5;
        pivot.rotation.set(roll, azimuth, elevation);
        rig.add(pivot);

        const petLen = L * 0.28;
        const petCurve = new THREE.QuadraticBezierCurve3(
          new THREE.Vector3(0, 0, 0), new THREE.Vector3(petLen * 0.5, petLen * 0.18, 0), new THREE.Vector3(petLen, petLen * 0.05, 0));
        const petiole = new THREE.Mesh(new THREE.TubeGeometry(petCurve, 8, 0.024, 6, false), petioleMaterial);
        petiole.castShadow = true;
        pivot.add(petiole);

        const leafUniforms = {
          uTime: shared.uTime, uFlutter: { value: 0.3 }, uPhase: { value: rnd() * TAU }, uLen: { value: L },
          uTranslucency: { value: 1.0 }, uTransTint: { value: new THREE.Vector3(0.95, 1.1, 0.45) }
        };
        const mat = leafMaterial(leafUniforms);
        const blade = new THREE.Mesh(bladeGeometry({
          L, W, rows: Q.leafSegments[0], cols: Q.leafSegments[1], widest: 0.5, fullness: 0.7,
          teeth: 15, toothDepth: 0.06, quilt: 0.012, fold: 0.38, arch: 0.1, droop: 0.32 + rnd() * 0.18, ruffle: 0.022, asym: (rnd() - 0.5) * 0.1,
          seed: cfg.seed * 13 + i, colors: ['#24461a', '#376727', '#4e7a2d', '#6c8a36']
        }), mat.material);
        blade.customDepthMaterial = mat.depth;
        blade.position.set(petLen * 0.96, petLen * 0.05, 0);
        blade.rotation.z = -0.25 - rnd() * 0.2;
        blade.castShadow = true; blade.receiveShadow = true;
        pivot.add(blade);

        leaves.push({
          pivot, mat, uniforms: leafUniforms, t, s: anchor.y / H, anchor: anchor.clone(),
          base: new THREE.Euler(roll, azimuth, elevation, 'YZX'),
          flap: spring(), twist: spring(),
          omega: TAU * (1.7 + rnd() * 0.8), zeta: 0.11 + rnd() * 0.05, seed: rnd() * 100,
          azimuth
        });
      }

      const headParts = buildHead(cfg);
      const headGroup = new THREE.Group();
      headGroup.add(headParts.head);
      headParts.head.position.z = 0.16;
      headParts.head.scale.setScalar(cfg.scale);
      rig.add(headGroup);

      const restTangent = curve.getTangentAt(1).normalize();
      const restQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(cfg.pitch, cfg.yaw, cfg.roll, 'YXZ'));

      flowers.push({
        cfg, rig, stem, stemMat, stemUniforms, curve, H, tip, restTangent, restQuat,
        headGroup, headParts, leaves,
        bendX: spring(), bendZ: spring(),
        pitch: spring(), yaw: spring(), roll: spring(),
        omega: TAU * (0.52 + rnd() * 0.2), zeta: 0.17 + rnd() * 0.06,
        headOmega: TAU * (1.05 + rnd() * 0.3), seed: rnd() * 100,
        bloomStart: 0.55 + cfg.order * 0.6,
        stiffness: 0.16 * cfg.scale * (H / 5.6),
        worldX: cfg.head[0]
      });
    });
  }

  /* ------------------------------------------------------------------------ */
  /* 5. Wind                                                                  */
  /* ------------------------------------------------------------------------ */

  const wind = {
    gusts: [],
    nextGust: 7,
    drift: new THREE.Vector3(),
    gustLevel: 0,
    dir: new THREE.Vector3(1, 0, 0),
    envelope(tau, g) {
      if (tau < 0) return 0;
      if (tau < g.attack) return smoothstep(0, g.attack, tau);
      return Math.exp(-(tau - g.attack) / g.decay);
    },
    ambient(t) {
      return 0.3 + 0.13 * fbm1(t * 0.085) + 0.07 * fbm1(t * 0.29 + 11);
    },
    // Wind speed at horizontal position x: ambient flow advected across the
    // bouquet plus any gust fronts travelling from left to right.
    sample(x, t) {
      let s = this.ambient(t - (x + 6) / 2.5);
      for (const g of this.gusts) s += g.amp * this.envelope(t - g.t0 - (x - g.x0) / g.speed, g);
      return s;
    },
    gust(t, amp, user = false) {
      this.gusts.push({ t0: t, amp, x0: -7.5, speed: user ? 4.2 : 3.2, attack: user ? 0.45 : 0.8, decay: user ? 1.7 : 2.2 });
    },
    update(t, dt, motionScale) {
      const a = 0.14 * fbm1(t * 0.05 + 3);
      this.dir.set(Math.cos(a), 0, Math.sin(a) * 0.6).normalize();
      if (!reducedMotion && t > this.nextGust) {
        this.gust(t, 0.22 + Math.random() * 0.3);
        this.nextGust = t + 7 + Math.random() * 9;
      }
      this.gusts = this.gusts.filter((g) => t - g.t0 < 16);
      const here = this.sample(0, t);
      let g = 0;
      for (const gg of this.gusts) g += gg.amp * this.envelope(t - gg.t0 - (0 - gg.x0) / gg.speed, gg);
      this.gustLevel = g;
      // Pollen is carried by the flow: integrate the air displacement.
      this.drift.x += (0.1 + here * 0.85) * this.dir.x * dt * motionScale;
      this.drift.z += here * this.dir.z * 0.6 * dt * motionScale;
      this.drift.y += (0.035 + g * 0.12) * dt * motionScale;
    }
  };

  /* ------------------------------------------------------------------------ */
  /* 6. Background, pollen, camera                                            */
  /* ------------------------------------------------------------------------ */

  const backgroundUniforms = {
    uTime: shared.uTime, uRes: { value: new THREE.Vector2(1, 1) }, uSun: { value: new THREE.Vector2(0.86, 0.86) },
    uParallax: { value: new THREE.Vector2() }, uGust: { value: 0 }
  };
  const background = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: backgroundUniforms,
      depthTest: false, depthWrite: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 1.0, 1.0); }',
      fragmentShader: `
        ${GLSL_HASH}
        uniform float uTime; uniform vec2 uRes; uniform vec2 uSun; uniform vec2 uParallax; uniform float uGust;
        varying vec2 vUv;
        float fbm(vec2 p){ float f = 0.0; float a = 0.5; for (int i = 0; i < 5; i++){ f += a * vnoise(p); p = p * 2.03 + 3.7; a *= 0.5; } return f; }
        void main(){
          float asp = uRes.x / uRes.y;
          vec2 uv = vUv;
          vec2 p = (uv - 0.5) * vec2(asp, 1.0) + uParallax * 0.03;
          vec2 sunUv = uSun + uParallax * 0.012;
          float sunD = length((uv - sunUv) * vec2(asp, 1.0));
          vec3 deep = vec3(0.006, 0.008, 0.003);
          vec3 olive = vec3(0.026, 0.032, 0.011);
          vec3 col = mix(deep, olive, smoothstep(-0.7, 0.45, p.y + 0.25 * p.x));
          float n = fbm(p * 1.5 + vec2(uTime * 0.006, 0.0));
          float n2 = fbm(p * 2.8 - vec2(0.0, uTime * 0.004) + 7.0);
          col *= mix(1.0, 0.42, smoothstep(0.42, 0.72, n));
          float glow = exp(-sunD * 2.9);
          col += vec3(0.36, 0.2, 0.055) * glow * (0.5 + 0.5 * smoothstep(0.3, 0.75, n2)) * (1.0 - 0.45 * smoothstep(0.45, 0.75, n));
          col += vec3(1.0, 0.7, 0.38) * exp(-sunD * 6.5) * 0.32;
          // Haze band where light scatters behind the foliage.
          col += vec3(0.06, 0.04, 0.014) * smoothstep(0.9, 0.0, abs(uv.y - 0.62 - 0.2 * (uv.x - 0.5))) * glow * 0.8;
          // Out-of-focus sunlight through leaves: soft discs with faint rims.
          for (int i = 0; i < 22; i++){
            float fi = float(i);
            vec2 c = vec2(hash12(vec2(fi, 1.7)), hash12(vec2(fi, 3.1)));
            c = mix(c, sunUv + (c - 0.5) * vec2(0.9, 0.7), 0.5);
            c += vec2(sin(uTime * 0.03 + fi), cos(uTime * 0.025 + fi * 1.3)) * 0.012;
            c += uParallax * 0.012 * (0.5 + hash12(vec2(fi, 9.0)));
            float r = mix(0.018, 0.062, hash12(vec2(fi, 5.3)));
            float d = length((uv - c) * vec2(asp, 1.0));
            float disc = smoothstep(r, r * 0.84, d);
            float rim = smoothstep(r * 0.72, r * 0.96, d) * disc;
            float bright = (0.35 + 0.65 * hash12(vec2(fi, 7.7))) * exp(-length((c - sunUv) * vec2(asp, 1.0)) * 1.7);
            col += vec3(1.0, 0.72, 0.36) * (disc * 0.045 + rim * 0.03) * bright * (1.0 + uGust * 0.15);
          }
          col += (hash12(uv * uRes + fract(uTime)) - 0.5) * 0.004;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    })
  );
  background.frustumCulled = false;
  background.renderOrder = -10;
  scene.add(background);

  // Pollen & airborne motes. Each particle's on-screen size follows a
  // circle-of-confusion model around the focal plane, so near and far motes
  // soften into faint bokeh while those near the flowers stay crisp.
  const pollenUniforms = {
    uTime: shared.uTime, uDrift: { value: new THREE.Vector3() }, uCenter: { value: new THREE.Vector3(0, 0.6, 0.6) },
    uBox: { value: new THREE.Vector3(6, 4.6, 3.2) }, uFocus: { value: 13 }, uPixelScale: { value: 1000 },
    uSun: { value: new THREE.Vector3() }, uGust: { value: 0 }, uOpacity: { value: 0 }
  };
  const pollen = (() => {
    const count = Q.pollen;
    const rnd = mulberry32(99);
    const pos = new Float32Array(count * 3); const seedAttr = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      pos.set([(rnd() - 0.5) * 12, (rnd() - 0.5) * 9.2 + 0.6, (rnd() - 0.5) * 6.4 + 0.6], i * 3);
      seedAttr.set([rnd(), 0.3 + rnd() * 0.7, 0.6 + rnd() * 0.9, rnd()], i * 4);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seedAttr, 4));
    const m = new THREE.ShaderMaterial({
      uniforms: pollenUniforms, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: `
        uniform float uTime; uniform vec3 uDrift; uniform vec3 uCenter; uniform vec3 uBox;
        uniform float uFocus; uniform float uPixelScale; uniform vec3 uSun; uniform float uGust;
        attribute vec4 aSeed;
        varying float vAlpha; varying float vGlint; varying float vSoft;
        void main(){
          float t = uTime * (0.25 + aSeed.y * 0.35) + aSeed.x * 6.2831;
          float turb = 1.0 + uGust * 1.6;
          vec3 p = position;
          p += vec3(sin(t * 0.7) * 0.28, sin(t * 0.53 + 1.3) * 0.2, cos(t * 0.61) * 0.22) * turb;
          p += uDrift * (0.55 + 0.9 * aSeed.y);
          vec3 rel = mod(p - uCenter + uBox, 2.0 * uBox) - uBox;
          vec3 edge = 1.0 - smoothstep(0.75, 1.0, abs(rel) / uBox);
          p = rel + uCenter;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float depth = max(-mv.z, 0.5);
          float sharp = 0.011 * aSeed.z;
          float radius = sharp + abs(depth - uFocus) * 0.03;
          gl_PointSize = clamp(2.0 * radius * uPixelScale / depth, 1.5, 96.0);
          vSoft = clamp((radius - sharp) / radius, 0.0, 1.0);
          vAlpha = clamp((sharp * sharp) / (radius * radius), 0.03, 1.0) * edge.x * edge.y * edge.z;
          vec3 viewDir = normalize(-mv.xyz);
          float sunward = pow(max(dot(-viewDir, uSun), 0.0), 2.0);
          vGlint = pow(0.5 + 0.5 * sin(uTime * (0.8 + aSeed.w * 1.4) + aSeed.x * 40.0), 28.0) * (0.4 + sunward);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform float uOpacity;
        varying float vAlpha; varying float vGlint; varying float vSoft;
        void main(){
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float edge = mix(0.55, 0.9, vSoft);
          float disc = 1.0 - smoothstep(edge, 1.0, d);
          float rim = smoothstep(0.65, 0.92, d) * disc * vSoft;
          float a = (disc * (0.8 + 0.4 * rim)) * vAlpha * uOpacity * (1.0 + vGlint * 2.5);
          vec3 col = mix(vec3(1.0, 0.82, 0.48), vec3(1.0, 0.92, 0.7), vGlint);
          gl_FragColor = vec4(col * a, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`
    });
    const pts = new THREE.Points(g, m);
    pts.frustumCulled = false;
    pts.renderOrder = 5;
    return pts;
  })();
  scene.add(pollen);

  /* ---------------------------- Camera framing ---------------------------- */
  const cameraRest = new THREE.Vector3();
  const lookRest = new THREE.Vector3();
  let frameBottom = -4.2;

  function computeFraming(key) {
    const layout = LAYOUTS[key];
    const aspect = window.innerWidth / window.innerHeight;
    const fov = aspect < 0.8 ? 34 : 30;
    camera.fov = fov;
    const tanH = Math.tan(THREE.MathUtils.degToRad(fov / 2));
    let xmin = Infinity; let xmax = -Infinity; let ytop = -Infinity; let ylow = Infinity;
    for (const c of layout) {
      const r = HEAD_RADIUS * c.scale;
      xmin = Math.min(xmin, c.head[0] - r); xmax = Math.max(xmax, c.head[0] + r);
      ytop = Math.max(ytop, c.head[1] + r); ylow = Math.min(ylow, c.head[1] - r);
    }
    const margin = aspect < 0.8 ? 0.25 : 0.45;
    const top = ytop + margin + (aspect < 0.8 ? 0.6 : 0.5);   // room for the top line
    const bottom = aspect < 0.8 ? ylow - 3.4 : -4.1;           // stems + dedication beneath the heads
    const halfH = (top - bottom) / 2;
    const halfW = Math.max(Math.abs(xmin), Math.abs(xmax)) + margin;
    const dist = Math.max(halfH / tanH, halfW / (tanH * aspect));
    const visibleHalfH = dist * tanH;
    const centerY = top - visibleHalfH;
    frameBottom = centerY - visibleHalfH;
    cameraRest.set(0, centerY + 0.15, dist);
    lookRest.set(0, centerY, 0);
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
  }

  function layoutFor() {
    const aspect = window.innerWidth / window.innerHeight;
    return aspect < 0.8 ? 'tall' : 'wide';
  }

  function ensureLayout(force = false) {
    const key = layoutFor();
    computeFraming(key);
    const wantBase = Math.min(-4.6, Math.floor((frameBottom - 0.8) * 2) / 2);
    if (force || key !== layoutKey || Math.abs(wantBase - baseY) > 0.25) buildBouquet(key, wantBase);
  }

  /* ------------------------------------------------------------------------ */
  /* 7. Simulation & render loop                                              */
  /* ------------------------------------------------------------------------ */

  let simTime = 0;       // wind / organic time (slowed under reduced motion)
  let introTime = 0;     // real seconds since start, drives the opening sequence
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const bendOffset = new THREE.Vector3();
  const tipNow = new THREE.Vector3();
  const tangentNow = new THREE.Vector3();
  const headQuat = new THREE.Quaternion();
  const springEuler = new THREE.Euler();
  const camPos = new THREE.Vector3();
  const camLook = new THREE.Vector3();
  const sunView = new THREE.Vector3();

  function stepSpring(s, target, omega, zeta, dt) {
    const a = omega * omega * (target - s.x) - 2 * zeta * omega * s.v;
    s.v += a * dt;
    s.x += s.v * dt;
  }

  function simulate(dt) {
    const motionScale = reducedMotion ? 0.35 : 1;
    introTime += dt;
    simTime += dt * (reducedMotion ? 0.55 : 1);
    shared.uTime.value = simTime;
    wind.update(simTime, dt, motionScale);

    // Fixed sub-steps keep the springs stable at any frame rate.
    const steps = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / steps;

    for (const f of flowers) {
      const w = wind.sample(f.worldX, simTime) * motionScale;
      const force = w * Math.abs(w);
      const turbA = fbm1(simTime * 0.62 + f.seed) * (0.25 + w) * 0.1;
      const turbB = fbm1(simTime * 0.55 + f.seed + 9) * (0.25 + w) * 0.08;
      const tx = f.stiffness * force * wind.dir.x + turbA;
      const tz = f.stiffness * force * wind.dir.z * 0.8 + turbB;
      const yawT = 0.075 * force * wind.dir.x + fbm1(simTime * 0.9 + f.seed + 3) * 0.035 * (0.4 + w);
      const pitchT = -0.045 * force + fbm1(simTime * 0.8 + f.seed + 5) * 0.03 * (0.4 + w);
      for (let i = 0; i < steps; i++) {
        stepSpring(f.bendX, tx, f.omega, f.zeta, h);
        stepSpring(f.bendZ, tz, f.omega * 0.93, f.zeta, h);
        // Heads lag the stem: the stem's sideways velocity whips them round.
        stepSpring(f.yaw, yawT - f.bendX.v * 0.035, f.headOmega, 0.24, h);
        stepSpring(f.pitch, pitchT + f.bendZ.v * 0.05, f.headOmega * 1.1, 0.2, h);
        stepSpring(f.roll, -f.bendX.v * 0.05, f.headOmega * 0.9, 0.22, h);
      }

      const bx = f.bendX.x; const bz = f.bendZ.x;
      const drop = 0.5 * (bx * bx + bz * bz) / f.H;
      f.stemUniforms.uBend.value.set(bx, drop, bz);

      // Head follows the bent stem tip and tangent, plus its own spring motion.
      tipNow.copy(f.tip).add(bendOffset.set(bx, -drop, bz));
      tangentNow.copy(f.restTangent).multiplyScalar(f.H * 1.05).add(bendOffset.set(1.5 * bx, 0, 1.5 * bz)).normalize();
      tmpQ.setFromUnitVectors(f.restTangent, tangentNow);

      const local = introTime - f.bloomStart;
      const lift = reducedMotion ? 1 : easeInOutCubic(smoothstep(-0.6, 2.8, local));
      springEuler.set(f.pitch.x + (1 - lift) * 1.2, f.yaw.x, f.roll.x, 'YXZ');
      tmpQ2.setFromEuler(springEuler);
      headQuat.copy(tmpQ).multiply(f.restQuat).multiply(tmpQ2);
      f.headGroup.position.copy(tipNow);
      f.headGroup.quaternion.copy(headQuat);
      f.headParts.head.scale.setScalar(f.cfg.scale * (reducedMotion ? 1 : lerp(0.8, 1, lift)));

      f.headParts.uniforms.uBloomTime.value = reducedMotion ? 100 : local;
      f.headParts.uniforms.uFlutter.value = 0.16 + w * 0.75;

      for (const leaf of f.leaves) {
        const s = clamp01(leaf.s);
        const prof = s * s * (3 - s) * 0.5;
        const slope = (6 * s - 3 * s * s) * 0.5 / f.H;
        leaf.pivot.position.set(leaf.anchor.x + bx * prof, leaf.anchor.y - drop * prof, leaf.anchor.z + bz * prof);
        const lw = wind.sample(f.worldX * 0.6, simTime - 0.15) * motionScale;
        const lf = lw * Math.abs(lw);
        const facing = Math.cos(leaf.azimuth);
        const flapT = -0.2 * lf * (0.4 + 0.6 * Math.abs(facing)) + fbm1(simTime * 1.3 + leaf.seed) * 0.05 * (0.3 + lw);
        const twistT = 0.22 * lf * facing + fbm1(simTime * 1.1 + leaf.seed + 4) * 0.06 * (0.3 + lw);
        for (let i = 0; i < steps; i++) {
          stepSpring(leaf.flap, flapT - f.bendX.v * 0.02, leaf.omega, leaf.zeta, h);
          stepSpring(leaf.twist, twistT, leaf.omega * 1.2, leaf.zeta, h);
        }
        leaf.pivot.rotation.set(
          leaf.base.x + leaf.twist.x + bz * slope,
          leaf.base.y,
          leaf.base.z + leaf.flap.x - bx * slope
        );
        leaf.uniforms.uFlutter.value = 0.12 + lw * 0.8;
      }
    }

    // Air, pollen and background.
    pollenUniforms.uDrift.value.copy(wind.drift);
    pollenUniforms.uGust.value = Math.min(wind.gustLevel, 1.6);
    pollenUniforms.uOpacity.value = reducedMotion ? 0.8 : smoothstep(0.4, 2.5, introTime);
    backgroundUniforms.uGust.value = wind.gustLevel;

    // Camera: slow dolly-in on load, then a barely perceptible drift and parallax.
    const k = 1 - Math.exp(-dt * 2.4);
    pointer.x += (pointer.tx - pointer.x) * k;
    pointer.y += (pointer.ty - pointer.y) * k;
    const intro = reducedMotion ? 1 : easeInOutCubic(clamp01(introTime / 6.2));
    const driftX = Math.sin(simTime * 0.11) * 0.22 * motionScale;
    const driftY = Math.sin(simTime * 0.083 + 1.2) * 0.1 * motionScale;
    camPos.set(
      cameraRest.x + lerp(0.9, 0, intro) + driftX + pointer.x * 0.38 * motionScale,
      cameraRest.y + lerp(-1.6, 0, intro) + driftY - pointer.y * 0.22 * motionScale,
      cameraRest.z * lerp(0.78, 1, intro)
    );
    camLook.set(lookRest.x + pointer.x * 0.08, lookRest.y + lerp(-0.6, 0, intro), lookRest.z);
    camera.position.copy(camPos);
    camera.lookAt(camLook);
    camera.updateMatrixWorld();
    pollenUniforms.uFocus.value = camera.position.distanceTo(tmpV.set(0, 0.8, 0));
    backgroundUniforms.uParallax.value.set(pointer.x + driftX, -pointer.y + driftY);
    sunView.copy(SUN_DIR).transformDirection(camera.matrixWorldInverse);
    pollenUniforms.uSun.value.copy(sunView);
  }

  function updateSizes() {
    const w = window.innerWidth; const h = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, pixelRatioCap));
    renderer.setSize(w, h, false);
    ensureLayout();
    const buf = renderer.getDrawingBufferSize(tmpV2);
    backgroundUniforms.uRes.value.set(buf.x, buf.y);
    pollenUniforms.uPixelScale.value = buf.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  }

  ensureLayout(true);
  updateSizes();

  /* --------------------------- Adaptive quality --------------------------- */
  const perf = { frames: 0, time: 0, checks: 0 };
  function adaptQuality(dt) {
    if (CAPTURE || perf.checks >= 2 || introTime < 1.5) return;
    perf.frames++; perf.time += dt;
    if (perf.frames < 90) return;
    const avg = perf.time / perf.frames;
    perf.frames = 0; perf.time = 0; perf.checks++;
    if (avg > 1 / 42 && pixelRatioCap > 1) {
      pixelRatioCap = Math.max(1, pixelRatioCap - 0.5);
      updateSizes();
    }
  }

  /* --------------------------------- Loop --------------------------------- */
  const clock = new THREE.Clock();
  let firstFrame = true;

  function renderFrame() {
    renderer.render(scene, camera);
    if (firstFrame) { firstFrame = false; document.body.classList.remove('is-loading', 'no-webgl', 'boot-failed'); document.body.classList.add('is-ready'); }
  }

  function frame() {
    try {
      const dt = Math.min(clock.getDelta(), 1 / 20);
      simulate(dt);
      renderFrame();
      adaptQuality(dt);
    } catch (error) {
      stop();
      showFallback(error, 'Something went wrong while drawing the bouquet.');
    }
  }

  function start() { clock.getDelta(); renderer.setAnimationLoop(frame); }
  function stop() { renderer.setAnimationLoop(null); }

  /* ------------------------------ Interaction ----------------------------- */
  let gustCooldown = 0;
  function sendBreeze() {
    const now = performance.now();
    const amp = now - gustCooldown < 1200 ? 0.4 : 0.85;   // repeated taps add a smaller follow-up gust
    gustCooldown = now;
    wind.gust(simTime, reducedMotion ? 0.6 : amp, true);
    breezeButton.classList.remove('gusting');
    void breezeButton.offsetWidth;
    breezeButton.classList.add('gusting');
  }
  breezeButton.addEventListener('click', sendBreeze);
  breezeButton.addEventListener('animationend', () => breezeButton.classList.remove('gusting'));

  const finePointer = window.matchMedia('(pointer: fine)').matches;
  if (finePointer) {
    window.addEventListener('pointermove', (e) => {
      pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
      pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    }, { passive: true });
    document.documentElement.addEventListener('pointerleave', () => { pointer.tx = 0; pointer.ty = 0; });
  }

  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; updateSizes(); if (CAPTURE) renderFrame(); });
  }, { passive: true });

  motionQuery.addEventListener('change', (e) => { reducedMotion = e.matches; });

  document.addEventListener('visibilitychange', () => {
    if (CAPTURE) return;
    if (document.hidden) stop(); else start();
  });

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); stop(); }, false);
  canvas.addEventListener('webglcontextrestored', () => { if (!CAPTURE) start(); }, false);

  if (CAPTURE) {
    // Testing hook: advance the simulation deterministically and render one frame.
    window.__sunflower = {
      step(t) {
        const dt = 1 / 60;
        while (introTime + dt <= t + 1e-6) simulate(dt);
        renderFrame();
        return introTime;
      },
      breeze: sendBreeze,
      info: () => ({ geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, programs: renderer.info.programs.length, layout: layoutKey })
    };
  } else {
    start();
  }
}

try {
  main();
} catch (error) {
  showFallback(error, 'Something went wrong while setting up the bouquet.');
}
