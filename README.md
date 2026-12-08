# render-glitch-lab

One NaN pixel can turn a whole three.js frame black once bloom spreads it, zero normals can make a model more speckled the further you zoom out, and coplanar faces flicker as the camera moves. This static web page reproduces those three real-time rendering glitches. Each one has a switch that causes it, a switch that applies a fix, and a live count of the bad pixels, read back from the GPU with `readPixels`.

The page is plain HTML, CSS and ES modules with no build step. three.js 0.160.0 and postprocessing 6.35.3 (peer range `three >= 0.152 < 0.164`) load from jsDelivr through an import map. The parts that do not need WebGL (normal repair, NaN helpers, pixel statistics and the effect bisect loop) are separate modules with `node --test` tests.

Every number in this README comes from `tools/measure.mjs`, run in headless Chrome on an Apple M4 (ANGLE on Metal) at 960 x 540 with pixel ratio 1. The full output is in [docs/RESULTS.md](docs/RESULTS.md). The same script run on SwiftShader, Chrome's software renderer, is in [docs/RESULTS-swiftshader.md](docs/RESULTS-swiftshader.md). "Black" means all three channels at or below 8 out of 255.

## The problem

### 1. One NaN pixel blacks out the whole frame through bloom

A house at dusk renders fine. Swap the porch lamp for a copy whose vertex normals are all zero, as some exporters write them, and the whole frame goes black. The lamp is a sphere 28 cm across, but the measured share of black pixels is 100% of the frame. A single NaN pixel does the same: the "forced" cause draws one 1-pixel point whose shader writes NaN, and again 100% of the frame is black.

| | Clean | Lamp with zero normals |
|---|---|---|
| | ![Clean frame](docs/nan-bloom-clean.png) | ![Black frame](docs/nan-bloom-zero-normals.png) |

First, the lamp's pixels become NaN. The lighting code normalizes the interpolated normal, and `normalize(vec3(0.0))` divides zero by zero. Read back from a float render target, that division gave NaN on both GPUs tested. The composer's buffers are HalfFloat, which can store NaN, so the value survives into post-processing. With bloom off, the damage stays where it started: 0.06% of the house's pixels.

Second, bloom spreads the NaN. postprocessing's bloom with `mipmapBlur` downsamples the frame 8 times, to a few pixels across, then upsamples back up, adding each level on the way. Each downsampled texel is a weighted sum of a block of texels from the level above. Any sum that includes a NaN is NaN, and so is `0 * NaN`, so even a tap that falls off the edge of the image with weight 0 still carries the NaN. By the smallest level every texel is NaN, and the upsampling hands that to every pixel of the bloom texture. The final pass adds bloom to the image, and `x + NaN` is NaN everywhere.

`mipmapBlurModel` in `site/src/lib/nonfinite.js` is a small CPU version of this. With one NaN in a 160 x 90 image and 6 levels, every output texel is NaN. With 2 levels the NaN stays local. Tests cover both cases.

The frame is black because a NaN written to the 8-bit canvas reads back as 0. postprocessing's luminance pass stores the luminance in the alpha channel, so alpha becomes NaN too, and every pixel of the canvas reads back as exactly (0, 0, 0, 0). three.js r160 always creates its WebGL context with `alpha: true`; the renderer's `alpha` option only changes the clear alpha. As a result, the viewer sees whatever is behind the canvas. On this page the stage behind it is black. Switch "Light page behind the canvas" on and the same frame shows 0% black pixels: the house disappears and 100% of its pixels show the page colour instead.

I expected to also reproduce a variant where a transparent canvas lets the sky hide the problem and only the house turns black. With this version of postprocessing it did not happen, because the NaN reaches the alpha channel everywhere, house included.

To find this kind of bug, remove one post-processing effect at a time, re-render the same bad frame, and see which removal brings the image back. The page has a "Bisect effects" button that does this with `bisectEffects` from `site/src/lib/bisect.js`. It renders with every effect, with none, and with each one removed. If no single removal helps, it tries each effect on its own, which catches two effects that each break the frame by themselves. For the zero-normal lamp:

| Render | Black pixels |
|---|---:|
| every effect (bloom, SMAA, vignette, tone mapping) | 100% |
| no effects | 0.02% |
| without bloom | 0.02% |
| without SMAA | 100% |
| without vignette | 100% |
| without tone mapping | 100% |

Only removing bloom brings the image back. The 0.02% that remains is the lamp itself, which points at the second question: what in the scene produces NaN. Scanning the normal attributes with `findBrokenNormals` answers that.

These are the black pixel shares with each fix, for the zero-normal lamp and the forced NaN pixel:

| Fix | Zero-normal lamp | Forced NaN pixel |
|---|---:|---:|
| none | 100% | 100% |
| remove bloom | 0.02% | <0.01% |
| scrub NaN and Inf before bloom | 0% | 0% |
| repair the lamp's normals | 0% | 100% |

- Removing bloom works, but it loses the glow on the windows.
- The scrub pass (`NonFiniteScrubEffect` in `site/src/render/effects.js`) runs in its own `EffectPass` before the bloom pass and replaces NaN and Inf with 0. Its blend function matters. An effect's default blend in postprocessing is `NORMAL`, which is `mix(input, output, opacity)`. With opacity 1 that is `input * 0.0 + output`, and `NaN * 0.0` is NaN, so the scrub passes the NaN straight through: with the default blend the frame was still 100% black. `BlendFunction.SRC` returns the effect's output without reading the input:

  ```js
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new EffectPass(camera, new NonFiniteScrubEffect({ blendFunction: BlendFunction.SRC })));
  composer.addPass(new EffectPass(camera, bloom, vignette, toneMapping));
  ```

  The shader also checks `!(abs(v) < max)` next to `isnan` and `isinf`, because a compiler with fast math may assume NaN never happens and drop the `isnan` call. The scrub removed the NaN on both GPUs here.
- Repairing the normals fixes the lamp but does nothing for NaN from any other source. Keep the scrub pass as a safety net and still repair the data.

To make NaN on purpose, the forced cause writes `uintBitsToFloat(0x7fc00000u)`, the IEEE quiet NaN bit pattern. The obvious `0.0 / 0.0` is less reliable. Each expression below was written to a 1 x 1 float target and read back:

| Expression | Apple M4 (Metal) | SwiftShader |
|---|---|---|
| `uintBitsToFloat(0x7fc00000u)` | NaN | NaN |
| `uZero / uZero`, with a uniform holding 0 | 1 | NaN |
| `normalize(vec3(uZero)).x` | NaN | NaN |
| `1.0 / uZero` | Infinity | Infinity |

### 2. Black speckles from zero normals that get worse when zoomed out

The second scene is a lounge chair whose piping and tufting buttons have zero normals, rendered without bloom. Up close the piping shows as black lines and the buttons as black dots. Zoomed out, the chair looks more and more speckled. The table gives black pixels as a share of the chair's pixels, rendered through a HalfFloat render target with 4x MSAA and a tone mapping pass (a common post-processing setup):

| Camera distance | 1.5 m | 3 m | 6 m | 12 m | 24 m |
|---|---:|---:|---:|---:|---:|
| chair size on screen | 270,944 px | 75,096 px | 18,713 px | 4,662 px | 1,174 px |
| zero normals on the trim | 7.01% | 8.07% | 9.31% | 12.72% | 16.87% |
| broken normals repaired | 0% | 0% | 0% | 0% | 0% |

| | 6 m, 2x | 24 m, 8x |
|---|---|---|
| broken | ![6 m broken](docs/speckle-6m-broken.png) | ![24 m broken](docs/speckle-24m-broken.png) |
| repaired | ![6 m repaired](docs/speckle-6m-repaired.png) | ![24 m repaired](docs/speckle-24m-repaired.png) |

Each fragment of the trim is NaN, as in glitch 1. The zoom dependence comes from the MSAA resolve. A pixel is the average of its 4 samples, and if one of them is NaN the average is NaN, so a pixel touched by the trim at any sample goes black. Up close the piping is several pixels wide and the black share follows its area. Zoomed out, the 5 mm piping and 12 mm buttons are thinner than a pixel, but each still blackens every pixel it touches, while the chair's area shrinks with the square of the distance.

The effect depends on the render path and on the GPU:

| Path | 1.5 m | 3 m | 6 m | 12 m | 24 m |
|---|---:|---:|---:|---:|---:|
| HalfFloat target, 4x MSAA, Apple M4 | 7.01% | 8.07% | 9.31% | 12.72% | 16.87% |
| 8-bit canvas, browser MSAA, Apple M4 | 5.45% | 4.71% | 2.83% | 0.34% | 0% |
| HalfFloat target, 4x MSAA, SwiftShader | 7.68% | 8.32% | 9.72% | 7.06% | 0% |

On the 8-bit canvas the NaN sample is stored as 0 before the resolve, and averaging it with good samples gives a darker pixel. Fewer pixels reach full black as the chair shrinks, so the black share falls. On SwiftShader the float path grows up to 6 m and then drops to 0% at 24 m, so its resolve does not carry NaN the way the Apple GPU's does. The growth with distance therefore depends on the GPU and the render path, while all three paths show black trim up close.

The sweep over distances gives the cause away, because the black share goes up as the chair gets smaller on screen. The "Measure every distance" button runs the sweep. `findBrokenNormals` then lists the broken vertices: 10,440 of the upholstery mesh's 11,096.

The fix is to rebuild only the broken normals. `repairNormals` in `site/src/lib/normals.js` gives each broken vertex the area-weighted sum of the face normals of the triangles that use it. A vertex whose triangles all have zero area borrows from the other corners of those triangles. Every good normal is left bit for bit as it was, which a test checks. Recomputing all normals with `computeVertexNormals` would fix the NaN too, but it would overwrite normals the artist set on purpose: hard edges in a welded mesh, custom smoothing, weighted normals. On the chair, 10,410 normals were rebuilt. The other 30 belong to vertices that no triangle uses (`SphereGeometry` leaves one seam vertex at each pole unused), so they are never drawn. After the repair, the chair showed 0% black at every distance on both GPUs.

### 3. Z-fighting where coplanar faces meet

The third scene is a facade with three overlaps that happen in real models:

- The corner. The main wall is clad on its outer face. A 0.6 m side wall returns at the corner, and its end face lies exactly in the plane of the cladding, over a 0.6 x 5.7 m strip.
- The parapet. Its outer face sits 0.5 mm in front of the edge of the roof slab it stands on.
- The plaque. A house number plaque sits 6 mm proud of the side wall's cladding.

The camera uses near 0.01 and far 5000, a range wide enough for a site and its surroundings. As the camera moves, the overlaps flicker between the two surfaces in stripes and patches.

![Z-fighting at the corner and the parapet](docs/zfight-none.png)

Each region gets a mask, rendered from a quad that only draws into masks and then shrunk by 2 pixels so edge pixels do not count. "Wrong" is the share of the region that differs from a render with the losing surface removed. "Flicker" is the share that changes between two frames with the camera moved 2 cm. A plain stretch of wall is measured the same way as a control, and it showed 0% flicker in every run. The near view is about 22 m from the facade, the far view about 55 m.

Two faces in the same plane get the same depth up to rounding, so which one wins changes from pixel to pixel and from frame to frame. The parapet's 0.5 mm gap is real but smaller than the depth buffer can resolve there. With a standard perspective projection, the smallest depth step at distance z is about z² / (near x 2^24) for a 24-bit buffer: 2.9 mm at 22 m and 18 mm at 55 m with near 0.01.

Results with each fix on the Apple M4:

| Fix | View | Corner wrong | Corner flicker | Parapet wrong | Parapet flicker | Plaque hidden |
|---|---|---:|---:|---:|---:|---:|
| none | near | 94.31% | 52.74% | 43.91% | 56.33% | 0% |
| none | far | 0.26% | 84.14% | 55.35% | 45.60% | 0% |
| polygonOffset, copied material | near | 0% | 0% | 0% | 0% | 0% |
| polygonOffset, copied material | far | 0% | 0% | 0% | 0% | 0% |
| polygonOffset, shared material | near | 0% | 0% | 0% | 0% | 100% |
| polygonOffset, shared material | far | 0% | 0% | 0% | 0% | 100% |
| nudge 1 cm | near | 0% | 0% | 0% | 0% | 0% |
| nudge 1 cm | far | 0% | 20.84% | 35.53% | 29.87% | 0% |
| logarithmicDepthBuffer | near | 93.60% | 6.77% | 0% | 0% | 0% |
| logarithmicDepthBuffer | far | 16.37% | 47.44% | 0% | 0% | 0% |
| near 0.5, far 300 | near | 65.63% | 35.27% | 0% | 0% | 0% |
| near 0.5, far 300 | far | 29.92% | 72.25% | 22.33% | 22.33% | 0% |

The far "none" row shows why both numbers are needed: at that pose the cladding happened to win almost everywhere (0.26% wrong), and 84% of the strip changed when the camera moved 2 cm.

- Setting `polygonOffset = true`, `polygonOffsetFactor = -1` and `polygonOffsetUnits = -4` on a copy of the material, used only on the face that should win, pulls that face's depth toward the camera by a few depth steps plus a slope term. It fixed both overlaps at both distances. Copy the material first. In a loaded model one material is usually shared by every face of that finish: here the same cladding material covers the main wall and the side wall. Setting the offset on the shared material also pulled the side wall's cladding forward, over the plaque that sits 6 mm in front of it, and 100% of the plaque disappeared. With a clone assigned only to the main wall's clad face, the plaque stayed fully visible. The offset is only a few depth steps, so it decides between surfaces that are already that close, and someone has to choose the winner of each pair.

  ```js
  const claddingFront = sharedCladding.clone();
  claddingFront.polygonOffset = true;
  claddingFront.polygonOffsetFactor = -1;
  claddingFront.polygonOffsetUnits = -4;
  mainWall.material[4] = claddingFront; // the +z face group only
  ```

- Nudging the geometry (the side wall's end back 1 cm, the parapet forward 1 cm) fixed the near view. At 55 m the depth step is larger than 1 cm, and the parapet was 35.5% wrong again. A nudge has to be larger than the depth step at the farthest distance anyone will look from, and a larger nudge shows up as a gap or a step up close.
- `logarithmicDepthBuffer` fixed the parapet at both distances, because it keeps the relative depth precision about the same at every distance. It did not fix the corner, where the faces are exactly coplanar and no amount of precision separates them. It has to be set when the renderer is created, and it makes every material write `gl_FragDepth`, which turns off early depth testing on most GPUs.
- A tighter near/far ratio (0.5 and 300) fixed the parapet in the near view, still left 22% of it wrong in the far view, and did not fix the corner. It costs nothing at run time, but the camera then clips anything closer than 0.5 m, which matters for walk-through views.

SwiftShader gave the same result for each fix, with one difference: the tighter near/far left the far parapet 0% wrong but still 13% flickering. The unfixed percentages differ between the two GPUs, as expected for a pattern that depends on rounding.

## Quick start

```sh
python3 -m http.server 8000 --directory site
```

Open <http://localhost:8000>. The page needs WebGL 2 and float render targets (`EXT_color_buffer_float`), and an internet connection for jsDelivr. Drag to orbit and scroll to zoom. In each section, pick a cause and a fix; the readout under the canvas updates after every change.

## Measuring

`tools/measure.mjs` serves `site/`, opens it in headless Chrome, sets every combination of cause and fix, runs the bisect and the distance sweep, takes the screenshots in `docs/`, and writes `docs/RESULTS.md`. It fails if the page logs a console error.

```sh
npm install --no-save playwright-core
node tools/measure.mjs                                   # installed Google Chrome, default GPU
node tools/measure.mjs --angle=swiftshader --no-screenshots --out=docs/RESULTS-swiftshader.md
node tools/measure.mjs --chromium                        # Playwright's Chromium instead
```

Headless Chrome on macOS used the real GPU here; the GPU string is printed at the top of each results file. The page also exposes the same functions as `window.lab`, so you can call them from the console.

## Running the tests

```sh
node --test tests/
```

The tests need Node 20 or later and no packages. They cover:

- `normals.test.js`: finding zero, tiny, NaN and Inf normals; repairing them from area-weighted faces, for indexed and non-indexed meshes; good normals left bit for bit; degenerate faces; unused vertices.
- `nonfinite.test.js`: counting and scrubbing NaN and Inf; the CPU mipmap blur model, where one NaN pixel reaches every output texel with 6 levels, stays local with 2, and disappears after a scrub.
- `pixels.test.js`: black share, masks, erosion, frame differences, compositing a premultiplied canvas over a page colour.
- `bisect.test.js`: the bisect loop against a fake renderer, with one culprit, two culprits, nothing broken, and the tolerance.

CI runs them on Node 20 and 22 and syntax-checks every module in `site/src` and `tools`. `.github/workflows/pages.yml` publishes `site/` to GitHub Pages on every push to main.

## Project layout

```
site/
  index.html, style.css
  src/main.js              DOM wiring, window.lab
  src/lib/                 no WebGL; tested with node --test
    normals.js             findBrokenNormals, repairNormals
    nonfinite.js           NaN/Inf helpers, CPU mipmap blur model
    pixels.js              black share, masks, frame differences
    bisect.js              bisectEffects
  src/render/
    common.js              renderer, readPixels, mask renders
    scenes.js              house, chair and facade, built from boxes, spheres and tubes
    effects.js             NonFiniteScrubEffect, the one-pixel NaN point
    nan-probe.js           what each "make NaN" expression returns
    nan-bloom.js           glitch 1
    speckle.js             glitch 2
    zfight.js              glitch 3
tests/                     node --test
tools/measure.mjs          headless measurement, screenshots, docs/RESULTS.md
docs/                      results and screenshots
```

## Limits

- The numbers come from one Apple M4 and from SwiftShader. Other GPUs and drivers will give different percentages, and glitch 2's growth with distance did not appear on SwiftShader.
- Everything was measured in headless Chrome. I did not test Firefox or Safari.
- The canvas is fixed at 960 x 540 with pixel ratio 1 so counts compare across screens. On a high-DPI screen the page is scaled by CSS.
- "Black" is a threshold of 8 out of 255. Legitimately dark pixels would count too; the scenes are lit so that none are that dark (0% black in every clean render).
- The z-fighting "wrong" share compares against a render with the losing object removed, so it assumes the whole object is the loser in that region.
- `mipmapBlurModel` uses simpler kernels than postprocessing's shaders. It shows how NaN spreads, not the exact bloom image.
- The case where a transparent canvas hides the NaN in the sky and only the house turns black did not reproduce with postprocessing 6.35.3, as described above.

## License

MIT. See [LICENSE](LICENSE).
