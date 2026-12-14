import * as THREE from 'three';

const canvas = document.querySelector('#flowerCanvas');
const breezeButton = document.querySelector('#breezeButton');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.16;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, window.innerWidth / window.innerHeight, 0.1, 80);
camera.position.set(0, 0.05, 13.6);
camera.lookAt(0, 0, 0);

scene.add(new THREE.HemisphereLight(0xe9e6c8, 0x1a2512, 2.0));
const keyLight = new THREE.DirectionalLight(0xffe1a1, 3.2);
keyLight.position.set(-4.5, 7, 8);
scene.add(keyLight);
const rimLight = new THREE.PointLight(0xe7a934, 48, 18, 2);
rimLight.position.set(4, 2.8, 3.5);
scene.add(rimLight);
const fillLight = new THREE.PointLight(0x91a95b, 24, 16, 2);
fillLight.position.set(-4, -2.5, 2);
scene.add(fillLight);

const windMaterials = [];
const animatedObjects = [];
const flowerRigs = [];
let clock = new THREE.Clock();
let elapsed = 0;
let breezeKick = 0;
let pointerX = 0;
let pointerY = 0;
let pointerTargetX = 0;
let pointerTargetY = 0;

const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };

function makeWindMaterial(material, kind, phase = 0) {
  const mat = material.clone();
  const uniforms = {
    uTime: { value: 0 },
    uWind: { value: 0.6 },
    uPhase: { value: phase }
  };
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = uniforms.uTime;
    shader.uniforms.uWind = uniforms.uWind;
    shader.uniforms.uPhase = uniforms.uPhase;
    shader.vertexShader = shader.vertexShader.replace(
      '#include <common>',
      '#include <common>\nuniform float uTime;\nuniform float uWind;\nuniform float uPhase;\nvarying vec2 vPlantUv;'
    );
    shader.vertexShader = shader.vertexShader.replace(
      '#include <uv_vertex>',
      '#include <uv_vertex>\nvPlantUv = uv;'
    );

    let deformation = '';
    if (kind === 'leaf') {
      deformation = `
        float along = uv.x;
        float across = uv.y - 0.5;
        float breeze = sin(uTime * 1.12 + uPhase + along * 3.4) + 0.32 * sin(uTime * 1.83 + uPhase * 1.7 + along * 6.2);
        transformed.z += breeze * uWind * 0.24 * along * along;
        transformed.y += sin(uTime * 1.45 + uPhase + along * 3.0) * uWind * 0.075 * along * along * sign(across);
        transformed.x += 0.035 * sin(uTime * 1.1 + uPhase + along * 2.2) * uWind * along * along;
      `;
    } else if (kind === 'petal') {
      deformation = `
        float along = uv.x;
        float across = uv.y - 0.5;
        float flutter = sin(uTime * 2.15 + uPhase + along * 5.5) + 0.24 * sin(uTime * 3.1 + uPhase * 1.4 + across * 8.0);
        transformed.z += flutter * uWind * 0.075 * along * along;
        transformed.y += sin(uTime * 1.7 + uPhase + along * 4.0) * uWind * 0.025 * along * along * sign(across);
      `;
    } else if (kind === 'stem') {
      deformation = `
        float heightFactor = clamp(position.y / 5.8, 0.0, 1.0);
        float sway = sin(uTime * 0.82 + uPhase + position.y * 0.58) + 0.28 * sin(uTime * 1.27 + uPhase * 1.3 + position.y * 1.1);
        transformed.x += sway * uWind * 0.15 * heightFactor;
        transformed.z += cos(uTime * 0.91 + uPhase + position.y * 0.72) * uWind * 0.085 * heightFactor;
      `;
    }
    shader.vertexShader = shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${deformation}`);

    if (kind === 'leaf') {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        '#include <common>\nvarying vec2 vPlantUv;'
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
          float midrib = exp(-abs(vPlantUv.y - 0.5) * 135.0);
          float veinWave = sin(vPlantUv.x * 46.0 + abs(vPlantUv.y - 0.5) * 31.0);
          float sideVeins = smoothstep(0.90, 0.99, veinWave) * smoothstep(0.06, 0.2, vPlantUv.x) * (1.0 - smoothstep(0.78, 0.98, vPlantUv.x));
          diffuseColor.rgb *= 0.91 + midrib * 0.17 + sideVeins * 0.065;
        `
      );
    }
  };
  mat.customProgramCacheKey = () => `living-plant-${kind}-v3`;
  mat.userData.windUniforms = uniforms;
  windMaterials.push(uniforms);
  return mat;
}

function createGridGeometry(length, width, rows = 26, columns = 12, type = 'leaf', variation = 0) {
  const positions = [];
  const uvs = [];
  const colors = [];
  const indices = [];
  const base = new THREE.Color();
  const middle = new THREE.Color();
  const tip = new THREE.Color();
  if (type === 'leaf') {
    base.set('#183b20'); middle.set('#477b32'); tip.set('#91a94b');
  } else {
    base.set('#b75b16'); middle.set('#efa928'); tip.set('#ffe18a');
  }

  for (let i = 0; i <= rows; i++) {
    const u = i / rows;
    const sine = Math.pow(Math.sin(Math.PI * u), type === 'leaf' ? 0.78 : 0.72);
    for (let j = 0; j <= columns; j++) {
      const v = j / columns;
      const across = (v - 0.5) * 2;
      const w = width * sine * (1 + 0.055 * Math.sin(u * 18 + variation));
      const x = u * length;
      let y = across * w;
      let z;
      if (type === 'leaf') {
        z = 0.10 * Math.sin(Math.PI * u) * (1 - across * across) - 0.035 * across * across + 0.025 * Math.sin(u * 8 + variation) * u;
      } else {
        z = 0.11 * Math.sin(Math.PI * u) + 0.065 * across * across * Math.sin(Math.PI * u) + 0.035 * u * u;
        y += 0.018 * Math.sin(u * Math.PI * 2 + variation) * across;
      }
      positions.push(x, y, z);
      uvs.push(u, v);
      const color = new THREE.Color();
      if (type === 'leaf') {
        color.copy(base).lerp(middle, smooth(0.02, 0.52, u)).lerp(tip, smooth(0.55, 1.0, u) * 0.48);
        color.multiplyScalar(0.94 + 0.08 * Math.sin(u * 10 + variation));
      } else {
        color.copy(base).lerp(middle, smooth(0.02, 0.48, u)).lerp(tip, smooth(0.58, 1.0, u) * 0.82);
        color.multiplyScalar(0.96 + 0.055 * Math.sin(u * 17 + variation));
      }
      colors.push(color.r, color.g, color.b);
    }
  }
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < columns; j++) {
      const a = i * (columns + 1) + j;
      const b = a + columns + 1;
      indices.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

const leafGeometryCache = new Map();
const petalGeometryCache = new Map();
function leafGeometry(length, width) {
  const key = `${length.toFixed(2)}-${width.toFixed(2)}`;
  if (!leafGeometryCache.has(key)) leafGeometryCache.set(key, createGridGeometry(length, width, 30, 14, 'leaf'));
  return leafGeometryCache.get(key);
}
function petalGeometry(length, width, variation) {
  const key = `${length.toFixed(2)}-${width.toFixed(2)}-${variation.toFixed(2)}`;
  if (!petalGeometryCache.has(key)) petalGeometryCache.set(key, createGridGeometry(length, width, 24, 10, 'petal', variation));
  return petalGeometryCache.get(key);
}

const leafBaseMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, roughness: 0.58,
  metalness: 0.0, clearcoat: 0.14, clearcoatRoughness: 0.72
});
const petalBaseMaterial = new THREE.MeshPhysicalMaterial({
  color: 0xffffff, vertexColors: true, side: THREE.DoubleSide, roughness: 0.39,
  metalness: 0.0, clearcoat: 0.32, clearcoatRoughness: 0.34
});
const stemBaseMaterial = new THREE.MeshStandardMaterial({ color: '#52783a', roughness: 0.72 });
const sepalMaterial = new THREE.MeshStandardMaterial({ color: '#355d2d', roughness: 0.68, side: THREE.DoubleSide });

function makeLeaf(parent, x, y, z, angle, length, width, phase) {
  const group = new THREE.Group();
  group.position.set(x, y, z);
  group.rotation.z = angle;
  group.rotation.y = (phase % 1 - 0.5) * 0.7;
  group.rotation.x = 0.12 + Math.sin(phase * 8) * 0.08;
  const mesh = new THREE.Mesh(
    leafGeometry(length, width),
    makeWindMaterial(leafBaseMaterial, 'leaf', phase * 6.28)
  );
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  group.add(mesh);
  parent.add(group);
  animatedObjects.push({ object: group, type: 'leafGroup', phase, baseZ: angle });
  return group;
}

function makeStem(parent, height, headOffsetX, phase) {
  const points = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(headOffsetX * 0.12, height * 0.27, 0.015),
    new THREE.Vector3(headOffsetX * 0.48, height * 0.61, -0.025),
    new THREE.Vector3(headOffsetX, height, 0)
  ];
  const curve = new THREE.CatmullRomCurve3(points);
  const geometry = new THREE.TubeGeometry(curve, 44, 0.055, 10, false);
  const stem = new THREE.Mesh(geometry, makeWindMaterial(stemBaseMaterial, 'stem', phase));
  parent.add(stem);
  return stem;
}

function makeFlowerHead(phase, scale = 1) {
  const head = new THREE.Group();
  head.scale.setScalar(scale);

  // Green bracts and sepals sit behind the golden ray florets.
  const sepalGeo = petalGeometry(0.68, 0.105, phase + 0.2);
  for (let i = 0; i < 15; i++) {
    const sepal = new THREE.Mesh(sepalGeo, sepalMaterial);
    sepal.position.set(0.02, 0, -0.12);
    sepal.rotation.z = (i / 15) * Math.PI * 2;
    sepal.rotation.x = 0.16;
    sepal.scale.set(1, 0.88, 0.8);
    head.add(sepal);
  }

  // Two offset rings of petals. Each petal has its own shader phase.
  const petalLayers = [
    { count: 27, length: 1.42, width: 0.205, radius: 0.29, z: -0.015, offset: 0 },
    { count: 23, length: 1.19, width: 0.19, radius: 0.30, z: 0.045, offset: Math.PI / 23 }
  ];
  let petalIndex = 0;
  for (const layer of petalLayers) {
    for (let i = 0; i < layer.count; i++) {
      const angle = (i / layer.count) * Math.PI * 2 + layer.offset + phase * 0.14;
      const petal = new THREE.Mesh(
        petalGeometry(layer.length * (0.94 + 0.09 * Math.sin(i * 4.3 + phase)), layer.width * (0.92 + 0.12 * Math.cos(i * 2.1)), i * 0.17 + phase),
        makeWindMaterial(petalBaseMaterial, 'petal', phase + petalIndex * 0.37)
      );
      petal.position.set(Math.cos(angle) * layer.radius, Math.sin(angle) * layer.radius, layer.z);
      petal.rotation.z = angle;
      petal.rotation.y = 0.09 + 0.06 * Math.sin(i * 2.2 + phase);
      petal.rotation.x = 0.06 * Math.cos(i * 3.1 + phase);
      head.add(petal);
      petalIndex++;
    }
  }

  // Receptacle and a dark, subtly raised seed bed.
  const receptacle = new THREE.Mesh(
    new THREE.CircleGeometry(0.53, 80),
    new THREE.MeshStandardMaterial({ color: '#55351b', roughness: 0.96 })
  );
  receptacle.position.z = 0.115;
  head.add(receptacle);
  const centreRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.49, 0.035, 8, 90),
    new THREE.MeshStandardMaterial({ color: '#9b6428', roughness: 0.76 })
  );
  centreRing.position.z = 0.14;
  head.add(centreRing);

  // Fibonacci phyllotaxis gives the seed disc a natural sunflower spiral.
  const seedCount = 1250;
  const seedGeo = new THREE.SphereGeometry(0.014, 6, 5);
  const seedMat = new THREE.MeshStandardMaterial({ color: '#b18442', roughness: 0.86, vertexColors: true });
  const seeds = new THREE.InstancedMesh(seedGeo, seedMat, seedCount);
  const dummy = new THREE.Object3D();
  const seedColor = new THREE.Color();
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < seedCount; i++) {
    const radius = Math.sqrt((i + 0.5) / seedCount) * 0.455;
    const angle = i * goldenAngle;
    const jitter = 0.007 * Math.sin(i * 17.17 + phase);
    dummy.position.set(Math.cos(angle) * (radius + jitter), Math.sin(angle) * (radius + jitter), 0.175 + 0.012 * Math.sin(i * 0.37));
    const size = 0.72 + 0.52 * (0.5 + 0.5 * Math.sin(i * 12.989 + phase));
    dummy.scale.set(size * 0.82, size * 0.82, size * 1.35);
    dummy.rotation.set(0.12 * Math.sin(i), 0.12 * Math.cos(i * 0.7), angle);
    dummy.updateMatrix();
    seeds.setMatrixAt(i, dummy.matrix);
    const shade = 0.5 + 0.5 * Math.sin(i * 0.73 + phase);
    seedColor.setHSL(0.085 + shade * 0.025, 0.42 + shade * 0.18, 0.22 + shade * 0.17);
    seeds.setColorAt(i, seedColor);
  }
  seeds.instanceMatrix.needsUpdate = true;
  if (seeds.instanceColor) seeds.instanceColor.needsUpdate = true;
  head.add(seeds);

  // Fine radial flecks catch the warm key light around the seed bed.
  const fleckGeo = new THREE.BufferGeometry();
  const fleckPositions = [];
  for (let i = 0; i < 220; i++) {
    const radius = 0.16 + Math.random() * 0.32;
    const angle = Math.random() * Math.PI * 2;
    fleckPositions.push(Math.cos(angle) * radius, Math.sin(angle) * radius, 0.205 + Math.random() * 0.012);
  }
  fleckGeo.setAttribute('position', new THREE.Float32BufferAttribute(fleckPositions, 3));
  const flecks = new THREE.Points(fleckGeo, new THREE.PointsMaterial({ color: '#e5b65c', size: 0.018, transparent: true, opacity: 0.45, depthWrite: false }));
  head.add(flecks);

  return head;
}

function createFlower(config, index) {
  const rig = new THREE.Group();
  rig.position.set(config.baseX, -4.55, config.z);
  scene.add(rig);

  makeStem(rig, config.height, config.headX, config.phase);

  // Alternating leaves are attached at different stem heights and have independent wind phases.
  makeLeaf(rig, config.headX * 0.12, 1.15, 0.04, config.leftAngle, 1.42 * config.scale, 0.34 * config.scale, config.phase + 0.2);
  makeLeaf(rig, config.headX * 0.31, 2.35, 0.02, config.rightAngle, 1.24 * config.scale, 0.31 * config.scale, config.phase + 1.1);
  makeLeaf(rig, config.headX * 0.62, 3.55, -0.02, config.leftAngle + 0.18, 0.98 * config.scale, 0.27 * config.scale, config.phase + 2.1);
  if (index !== 1) {
    makeLeaf(rig, config.headX * 0.42, 1.82, -0.08, config.leftAngle - 0.18, 0.82 * config.scale, 0.23 * config.scale, config.phase + 3.4);
  }

  const headPivot = new THREE.Group();
  headPivot.position.set(config.headX, config.height, 0);
  rig.add(headPivot);
  const head = makeFlowerHead(config.phase, config.scale);
  head.position.z = 0.08;
  headPivot.add(head);
  headPivot.rotation.z = config.tilt;
  flowerRigs.push({ rig, headPivot, head, phase: config.phase, tilt: config.tilt, bloomDelay: index * 0.22, scale: config.scale });
}

// The stems converge into a hand-gathered bouquet while the heads fan outward.
createFlower({ baseX: -0.24, headX: -1.85, height: 5.05, z: -0.62, scale: 0.86, tilt: -0.18, phase: 0.8, leftAngle: 2.65, rightAngle: 0.48 }, 0);
createFlower({ baseX: 0.02, headX: 0.03, height: 5.85, z: 0.32, scale: 1.02, tilt: 0.035, phase: 2.2, leftAngle: 2.78, rightAngle: 0.34 }, 1);
createFlower({ baseX: 0.27, headX: 1.82, height: 5.12, z: -0.42, scale: 0.88, tilt: 0.2, phase: 4.4, leftAngle: 2.58, rightAngle: 0.5 }, 2);

// A soft, moving halo behind the bouquet.
const halo = new THREE.Mesh(
  new THREE.CircleGeometry(3.7, 96),
  new THREE.MeshBasicMaterial({ color: '#b18b36', transparent: true, opacity: 0.055, depthWrite: false })
);
halo.position.set(0, 0.1, -2.8);
scene.add(halo);

// Floating pollen motes drift continuously through the scene.
const pollenCount = 180;
const pollenPositions = new Float32Array(pollenCount * 3);
const pollenSeeds = [];
for (let i = 0; i < pollenCount; i++) {
  const x = (Math.random() - 0.5) * 10;
  const y = (Math.random() - 0.5) * 9;
  const z = (Math.random() - 0.5) * 4 - 0.2;
  pollenPositions[i * 3] = x;
  pollenPositions[i * 3 + 1] = y;
  pollenPositions[i * 3 + 2] = z;
  pollenSeeds.push({ x, y, z, phase: Math.random() * Math.PI * 2, speed: 0.18 + Math.random() * 0.42, drift: 0.12 + Math.random() * 0.28 });
}
const pollenGeometry = new THREE.BufferGeometry();
pollenGeometry.setAttribute('position', new THREE.BufferAttribute(pollenPositions, 3));
const pollen = new THREE.Points(pollenGeometry, new THREE.PointsMaterial({
  color: '#f7d77e', size: 0.035, sizeAttenuation: true, transparent: true, opacity: 0.64,
  blending: THREE.AdditiveBlending, depthWrite: false
}));
scene.add(pollen);

// Small, distant bokeh points add depth without distracting from the flowers.
const bokehPositions = new Float32Array(72 * 3);
for (let i = 0; i < 72; i++) {
  bokehPositions[i * 3] = (Math.random() - 0.5) * 13;
  bokehPositions[i * 3 + 1] = (Math.random() - 0.5) * 10;
  bokehPositions[i * 3 + 2] = -3.5 - Math.random() * 2;
}
const bokehGeometry = new THREE.BufferGeometry();
bokehGeometry.setAttribute('position', new THREE.BufferAttribute(bokehPositions, 3));
const bokeh = new THREE.Points(bokehGeometry, new THREE.PointsMaterial({ color: '#e9c77b', size: 0.055, transparent: true, opacity: 0.2, depthWrite: false }));
scene.add(bokeh);

function resize() {
  const width = window.innerWidth;
  const height = window.innerHeight;
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  camera.aspect = width / height;
  camera.fov = width < 700 ? 39 : 34;
  camera.position.z = width < 700 ? 15.8 : (width < 1000 ? 14.5 : 13.6);
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize, { passive: true });
resize();

window.addEventListener('pointermove', (event) => {
  pointerTargetX = (event.clientX / window.innerWidth - 0.5) * 2;
  pointerTargetY = (event.clientY / window.innerHeight - 0.5) * 2;
}, { passive: true });

breezeButton.addEventListener('click', () => {
  breezeKick = Math.min(1.9, breezeKick + 1.35);
  breezeButton.classList.remove('gusting');
  void breezeButton.offsetWidth;
  breezeButton.classList.add('gusting');
  window.setTimeout(() => breezeButton.classList.remove('gusting'), 950);
});

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.04);
  elapsed += dt;

  const slowTime = reducedMotion ? elapsed * 0.22 : elapsed;
  breezeKick *= Math.exp(-dt * 0.9);
  pointerX += (pointerTargetX - pointerX) * (1 - Math.exp(-dt * 2.2));
  pointerY += (pointerTargetY - pointerY) * (1 - Math.exp(-dt * 2.2));

  const naturalWind = 0.56 + 0.13 * Math.sin(slowTime * 0.47) + 0.10 * Math.sin(slowTime * 0.91 + 1.7) + 0.055 * Math.sin(slowTime * 1.73 + 0.4);
  const gustWave = Math.exp(-Math.pow(((slowTime * 0.23) % 1) - 0.48, 2) / 0.018) * 0.23;
  const wind = Math.max(0.18, naturalWind + gustWave + breezeKick);

  for (const uniforms of windMaterials) {
    uniforms.uTime.value = slowTime;
    uniforms.uWind.value = wind;
  }

  for (const flower of flowerRigs) {
    const bloom = smooth(flower.bloomDelay, flower.bloomDelay + 1.7, elapsed);
    const breathe = 1 + 0.012 * Math.sin(slowTime * 0.8 + flower.phase);
    flower.head.scale.setScalar(flower.scale * Math.max(0.001, bloom) * breathe);
    flower.headPivot.rotation.z = flower.tilt + Math.sin(slowTime * 0.76 + flower.phase) * 0.045 * wind + pointerX * 0.018;
    flower.headPivot.rotation.x = Math.sin(slowTime * 1.07 + flower.phase * 1.4) * 0.035 * wind + pointerY * 0.012;
    flower.headPivot.rotation.y = Math.cos(slowTime * 0.84 + flower.phase) * 0.04 * wind;
    flower.rig.rotation.z = Math.sin(slowTime * 0.65 + flower.phase) * 0.012 * wind;
  }

  // Leaves have their own subtle pivot motion in addition to vertex-level bending.
  for (const item of animatedObjects) {
    if (item.type === 'leafGroup') {
      item.object.rotation.z = item.baseZ + Math.sin(slowTime * 1.1 + item.phase * 3.0) * 0.045 * wind;
      item.object.rotation.x = 0.12 + Math.cos(slowTime * 1.35 + item.phase) * 0.035 * wind;
    }
  }

  const positions = pollenGeometry.attributes.position.array;
  for (let i = 0; i < pollenCount; i++) {
    const p = pollenSeeds[i];
    const t = slowTime * p.speed + p.phase;
    positions[i * 3] = p.x + Math.sin(t * 0.7) * p.drift + pointerX * 0.08;
    positions[i * 3 + 1] = ((p.y + slowTime * p.speed * 0.22 + 4.5) % 9) - 4.5 + Math.sin(t) * 0.08;
    positions[i * 3 + 2] = p.z + Math.cos(t * 0.6) * 0.12;
  }
  pollenGeometry.attributes.position.needsUpdate = true;
  pollen.material.opacity = 0.48 + 0.16 * (0.5 + 0.5 * Math.sin(slowTime * 1.4));

  halo.material.opacity = 0.045 + 0.018 * (0.5 + 0.5 * Math.sin(slowTime * 0.7));
  halo.scale.setScalar(1 + 0.018 * Math.sin(slowTime * 0.55));
  scene.rotation.y = pointerX * 0.018;
  scene.rotation.x = -pointerY * 0.012;
  renderer.render(scene, camera);
}

animate();
