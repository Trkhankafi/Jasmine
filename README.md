# For You Jasmine 🌻 — Living 3D Sunflowers

A continuously animated, real-time 3D sunflower bouquet made for GitHub Pages. This is a full rebuild of the earlier mostly-static SVG version.

## What moves continuously

- Individual petals flex and flutter using custom GLSL vertex-shader deformation.
- Each leaf bends, twists and ripples independently; procedural shader details draw its midrib and side veins.
- Stems sway with a wind field that increases toward the flower heads.
- Flower heads gently tilt and breathe at different phases, rather than moving as one rigid object.
- Sunflower seed heads use 1,250 instanced seed florets each, distributed with Fibonacci phyllotaxis.
- Pollen particles drift through the scene and ambient light subtly changes over time.
- Pointer movement adds a small parallax response; **SEND A BREEZE** triggers a stronger gust.

## Technology

- **HTML5** — page structure
- **CSS3** — responsive layout, typography and atmosphere
- **JavaScript ES modules** — scene setup and real-time animation loop
- **Three.js / WebGL** — 3D geometry, materials, lighting and instancing
- **GLSL** — custom vertex and fragment shader code for continuous plant motion and leaf-vein detail

TypeScript is intentionally not used in this no-build version: browsers do not execute TypeScript directly, and adding a compiler would create an unnecessary build step for a simple GitHub Pages deployment. JavaScript drives the scene while GLSL runs the high-frequency deformation on the GPU.

## Run locally

Because the page uses ES modules and WebGL, serve the folder through a local web server rather than opening the HTML file directly. For example, in VS Code use the **Live Server** extension, or run:

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.

## Publish on GitHub Pages

1. Create a repository, e.g. `for-you-jasmine`.
2. Upload `index.html`, `styles.css`, `script.js`, and `README.md` to the repository root.
3. Open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select branch `main` and folder `/ (root)`, then save.
6. Wait for the Pages URL to appear.

The project loads Three.js from jsDelivr CDN, so the visitor needs an internet connection. No npm install, bundler, or build command is required.

## Performance notes

- Device pixel ratio is capped at 2.
- Seed centres use instanced rendering to keep draw calls low.
- Reduced-motion preferences slow the movement while keeping the scene alive.
- WebGL support is required.
