# For You Jasmine 🌻 — Living 3D Sunflowers

A cinematic, real-time 3D sunflower bouquet for GitHub Pages: three procedural sunflowers that bloom on arrival, sway in a physically driven breeze, and glow in low golden-hour light.

## What's in the scene

**Flowers**
- **Petals (ray florets):** 55 per head (34 + 21, two whorls, as in real sunflowers). Every petal is shaped on the GPU from its own parameters: outline, asymmetry, cupped edges, longitudinal grooves, tip curl, twist, flutter and bloom angle. Normals are rebuilt each frame, so lighting stays correct while petals move.
- **Seed disc:** up to 2,100 instanced florets in Fibonacci phyllotaxis. Green buds sit in the centre, dark seeds through the middle, and a ring of pollen-tipped disc florets leans outward at the rim. Seeds vary in size, height, rotation and colour, and vertex colours darken the crevices between them.
- **Back of the head:** a green receptacle and three overlapping whorls of pointed bracts, visible between petals and on the side-facing heads.
- **Leaves:** large ovate blades with serrated, ruffled margins, a folded midrib, a quilted surface between the side veins, painted venation and a paler underside. Each leaf hangs from a petiole.
- **Stems:** tapered, slightly irregular tubes that thicken into the neck, with fine striations and a soft "hairy" sheen.

**Light and materials**
- A low golden sun with soft shadows, so petals shade each other and stems shade leaves.
- A generated sky environment (pre-filtered once with PMREM) provides warm bounce and sky fill.
- Thin-surface translucency makes backlit petals and leaves glow as sunlight passes through them.
- Velvet-like sheen on petals, matte leaves, and slightly glossy seeds. Khronos *Neutral* tone mapping keeps the yellows true instead of drifting orange.
- A painterly out-of-focus background (foliage masses, sun haze, soft bokeh discs) and a light vignette and grain over the canvas.

**Motion**
- **Opening sequence:** the heads start as nodding buds capped with bracts, then lift and unfold one after another while the camera slowly dollies in. It takes about 5 seconds.
- **Wind field:** continuous ambient turbulence plus occasional gusts. Each gust front travels across the bouquet from left to right, so the flowers react in turn.
- **Damped springs:**
  - Stems bend like loaded cantilevers.
  - Heads lag behind the stem and whip slightly.
  - Leaves flap and twist at their own frequencies.
  - Petals and leaf surfaces flutter on the GPU.
  - The head and leaves follow the stem exactly as it bends.
- **Pollen:** motes drift with the air. Their size and softness follow a depth-of-field model, so motes near the flowers stay crisp and the rest soften into bokeh. Now and then one catches the sunlight.
- **SEND A BREEZE:** sends a strong gust through the bouquet. Stems bend and recover, heads turn, leaves and petals respond, pollen speeds up, and everything settles back into the ambient wind.
- **Pointer parallax:** a small camera shift on mouse movement (not on touch screens).

## Technology

- **HTML5 / CSS3:** page structure, typography, overlays and fallback.
- **JavaScript ES modules:** scene, wind simulation and animation loop (`script.js`).
- **Three.js r170 / WebGL2:** rendering, instancing and shadows.
- **GLSL:** petal shaping and bloom, leaf and petal flutter, stem bending, translucency, background and pollen shaders. These are injected into Three's physical materials, so shadows and image-based lighting still apply.

Three.js is bundled into `sunflower.bundle.js` together with the scene code, so the page loads nothing from a CDN.

## Files

- `index.html`: page structure.
- `styles.css`: styling and overlays.
- `sunflower.bundle.js`: the script the page loads (scene code plus Three.js r170, minified).
- `script.js`: the readable source for the bundle. The page doesn't load this file directly.
- `README.md`: this file.

## Run it

- **Locally:** double-click `index.html`. Any local server works too.
- **GitHub Pages:**
  1. Upload all five files to the repository root.
  2. Open **Settings → Pages**, choose **Deploy from a branch**, then select `main` and `/ (root)`.
  3. After an update, press Ctrl+Shift+R once to bypass the cache.

## Editing

To change the scene, edit `script.js`, then rebuild the bundle (requires Node.js):

```bash
npm install three@0.170.0 esbuild
npx esbuild script.js --bundle --minify --format=iife --target=es2020 --outfile=sunflower.bundle.js
```

Then bump the `?v=` number on the bundle and stylesheet links in `index.html`, so browsers fetch the new files.

## Performance and accessibility

- Petals, seeds, florets and bracts use instancing, so each frame takes about 50 draw calls in total.
- Geometry and materials are shared where possible, and the animation loop makes no per-frame allocations.
- The springs use fixed sub-steps, so motion stays stable at any frame rate.
- **Quality tiers:** phones, small screens and low-core devices get fewer seeds, lighter meshes, a 1024 px shadow map and a lower pixel-ratio cap. If frame times stay high after the intro, the pixel ratio drops automatically.
- Rendering pauses when the tab is hidden and resumes cleanly. WebGL context loss is handled.
- On resize, the camera reframes the bouquet. Portrait screens get a taller arrangement, and the old geometry is disposed of before the new one is built.
- `prefers-reduced-motion` skips the opening sequence and camera move. It also slows the wind to gentle, low-amplitude motion and stops automatic gusts.
- Without WebGL2, a short message appears and the dedication still shows.

### Testing hook

Add `?capture` to the URL to stop the real-time loop and expose `window.__sunflower.step(seconds)`, which advances the simulation deterministically and renders one frame. Add `&q=low` to force the mobile quality tier, or `&reduced` to simulate reduced motion.
