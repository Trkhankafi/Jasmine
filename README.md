# For You Jasmine 🌻 — A Living Sunflower Field

A cinematic, real-time 3D sunflower field at golden hour. Three detailed sunflowers in front open as the page loads, hundreds more stretch away to hazy hills, and butterflies drift between the flowers and land on them to bask.

## What's in the scene

**The field**
- **Three hero sunflowers** in the foreground:
  - 55 GPU-shaped petals per head and a disc of up to 2,100 seeds in a Fibonacci spiral.
  - Bracts on the back of each head, and leaves with serrated, ribbed surfaces.
  - Stems that taper and thicken into the neck.
  - Soft shadows and translucency, so backlit petals and leaves glow.
- **About 530 field sunflowers** (about 290 on phones). Each is drawn from shared geometry and animated entirely on the GPU, in a single draw call per part. They use the same wind model as the hero flowers, so a gust visibly ripples across the whole field.
- **Golden-hour sky:** a low sun, long thin clouds lit gold, faint rays, and a hazy line of distant hills. The horizon haze matches the scene's fog exactly, so the field fades seamlessly into the distance.

**Life and motion**
- **Opening:** the whole field starts with heads bowed. They lift in a wave from front to back while the three hero flowers unfold and the camera slowly moves in.
- **Butterflies** in eight kinds:
  - **blue morpho**: iridescent blue that shifts as it turns, with a dark border and white and amber spots;
  - **crimson** with cream patches and gold-ringed eyespots;
  - **velvet black** with scarlet patches;
  - **starry night**: blue-black with white speckles;
  - the earlier four: orange, white, sulphur yellow and small blue.

  They flutter on wandering paths and land on the hero flowers, at most two per flower. There they bask with their wings open, then fly off. Their wings cast shadows and glow when backlit.
- **Wind:** a constant gentle flow with occasional gusts. Damped springs move the hero stems, heads and leaves.
- **SEND A BREEZE:** sends a gust across the field from left to right. Flowers bend in turn, pollen speeds up, and any butterflies resting on the flowers take off.
- **Pollen:** motes drift on the breeze, with depth-of-field bokeh.
- **Pointer parallax:** a small camera shift on mouse movement.

**Music**
- A warm generative score built live with the Web Audio API (`music.js`), with no audio files:
  - soft pads and bass on a slow Dmaj7 – Bm7 – Gmaj7 – Asus progression;
  - an unhurried kalimba-like melody that never repeats exactly;
  - occasional birdsong;
  - a wind layer that swells with the breeze in the scene.
- **SEND A BREEZE** adds a wind-chime flourish.
- Browsers only allow sound after a gesture, so the music starts on the visitor's first tap, click or key press.
- The **Music** button turns it off or on. The choice is remembered, and the audio pauses while the tab is hidden.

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
- `script.js`: the readable source for the scene.
- `music.js`: the readable source for the music.

The page loads neither of these directly; both are built into `sunflower.bundle.js`.
- `README.md`: this file.

## Run it

- **Locally:** double-click `index.html`. Any local server works too.
- **GitHub Pages:**
  1. Upload all six files to the repository root.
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

- Petals, seeds, florets, bracts, butterflies and the whole field use instancing, so each frame takes about 55 draw calls in total.
- Geometry and materials are shared where possible, and the animation loop makes no per-frame allocations.
- The springs use fixed sub-steps, so motion stays stable at any frame rate.
- **Quality tiers:** phones, small screens and low-core devices get a sparser field, fewer butterflies and seeds, lighter meshes, a 1024 px shadow map and a lower pixel-ratio cap. If frame times stay high after the intro, the pixel ratio drops automatically.
- Rendering pauses when the tab is hidden and resumes cleanly. WebGL context loss is handled.
- On resize, the camera reframes the bouquet. Portrait screens get a taller arrangement, and the old geometry is disposed of before the new one is built.
- `prefers-reduced-motion` skips the opening sequence and camera move. It also slows the wind to gentle, low-amplitude motion, stops automatic gusts, and keeps the butterflies resting on the flowers.
- Without WebGL2, a short message appears and the dedication still shows.

### Testing hook

Add `?capture` to the URL to stop the real-time loop and expose `window.__sunflower.step(seconds)`, which advances the simulation deterministically and renders one frame. Add `&q=low` to force the mobile quality tier, or `&reduced` to simulate reduced motion.
