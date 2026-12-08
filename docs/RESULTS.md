# Measured results

Written by `node tools/measure.mjs` on 2026-12-08.

GPU: ANGLE (Apple, ANGLE Metal Renderer: Apple M4, Unspecified Version)

Canvas: 960 x 540, pixel ratio 1. "Black" means all three channels at or below 8 out of 255.

## Ways to make NaN in a shader

Each expression written to a 1x1 float render target and read back.

| Expression | Value |
|---|---|
| `uintBitsToFloat(0x7fc00000u)` | NaN |
| `0.0 / 0.0 (uniform zero)` | 1 |
| `normalize(vec3(0.0)).x` | NaN |
| `1.0 / 0.0 (uniform zero)` | Infinity |

## 1. NaN through bloom

Composer: HalfFloat buffers, bloom with mipmap blur, vignette, ACES tone mapping, SMAA.

"Black" is measured on what the viewer sees: the canvas composited over what is behind it (black by default). "(0,0,0,0)" is the share of pixels that read back as exactly that.

| Cause | Fix | Black, frame | Black, house | Black, sky and ground | (0,0,0,0), frame | House fully transparent |
|---|---|---:|---:|---:|---:|---:|
| none | none | 0% | 0% | 0% | 0% | 0% |
| none | noBloom | 0% | 0% | 0% | 0% | 0% |
| none | scrub | 0% | 0% | 0% | 0% | 0% |
| none | repair | 0% | 0% | 0% | 0% | 0% |
| normals | none | 100.00% | 100.00% | 100.00% | 100.00% | 100.00% |
| normals | noBloom | 0.02% | 0.06% | 0% | 0% | 0% |
| normals | scrub | 0% | 0% | 0% | 0% | 0% |
| normals | repair | 0% | 0% | 0% | 0% | 0% |
| forced | none | 100.00% | 100.00% | 100.00% | 100.00% | 100.00% |
| forced | noBloom | <0.01% | <0.01% | 0% | 0% | 0% |
| forced | scrub | 0% | 0% | 0% | 0% | 0% |
| forced | repair | 100.00% | 100.00% | 100.00% | 100.00% | 100.00% |
| normals | scrub (NORMAL blend) | 100.00% | 100.00% | 100.00% | 100.00% | 100.00% |
| forced | scrub (NORMAL blend) | 100.00% | 100.00% | 100.00% | 100.00% | 100.00% |
| none | none, light page behind | 0% | 0% | 0% | 0% | 0% |
| normals | none, light page behind | 0% | 0% | 0% | 100.00% | 100.00% |

Bisect, zero normals: every effect 100.00%, no effects 0.02%, without bloom 0.02%, without smaa 100.00%, without vignette 100.00%, without toneMapping 100.00%. Removing bloom brings the image back.

Bisect, forced NaN pixel: every effect 100.00%, no effects <0.01%, without bloom <0.01%, without smaa 100.00%, without vignette 100.00%, without toneMapping 100.00%. Removing bloom brings the image back.

## 2. Zero-normal speckles by distance

Upholstery mesh: 11096 vertices, 10440 with zero normals (piping and buttons). Repair rebuilt 10410 of 10440; 30 are referenced by no triangle (the seam vertex at each sphere pole) and 0 needed the fallback normal.

Black pixels as a share of the chair's pixels.

| Render path | Normals | 1.5 m | 3 m | 6 m | 12 m | 24 m |
|---|---|---:|---:|---:|---:|---:|
| half-float, 4x MSAA | good | 0% | 0% | 0% | 0% | 0% |
| half-float, 4x MSAA | zero on trim | 7.01% | 8.07% | 9.31% | 12.72% | 16.87% |
| half-float, 4x MSAA | repaired | 0% | 0% | 0% | 0% | 0% |
| 8-bit canvas, MSAA | good | 0% | 0% | 0% | 0% | 0% |
| 8-bit canvas, MSAA | zero on trim | 5.45% | 4.71% | 2.83% | 0.34% | 0% |
| 8-bit canvas, MSAA | repaired | 0% | 0% | 0% | 0% | 0% |

Chair size on screen: 1.5 m 270944 px, 3 m 75096 px, 6 m 18713 px, 12 m 4662 px, 24 m 1174 px.

## 3. Z-fighting

Near view about 22 m from the facade, far view about 55 m. "Wrong": pixels that differ from a render with the losing surface removed. "Flicker": pixels that change between two frames with the camera moved 2 cm. Masks are eroded by 2 px.

| Fix | View | Corner wrong | Corner flicker | Parapet wrong | Parapet flicker | Plain wall flicker | Plaque hidden |
|---|---|---:|---:|---:|---:|---:|---:|
| none | near | 94.31% | 52.74% | 43.91% | 56.33% | 0% | 0% |
| none | far | 0.26% | 84.14% | 55.35% | 45.60% | 0% | 0% |
| polygonOffset | near | 0% | 0% | 0% | 0% | 0% | 0% |
| polygonOffset | far | 0% | 0% | 0% | 0% | 0% | 0% |
| polygonOffsetShared | near | 0% | 0% | 0% | 0% | 0% | 100.00% |
| polygonOffsetShared | far | 0% | 0% | 0% | 0% | 0% | 100.00% |
| nudge | near | 0% | 0% | 0% | 0% | 0% | 0% |
| nudge | far | 0% | 20.84% | 35.53% | 29.87% | 0% | 0% |
| logDepth | near | 93.60% | 6.77% | 0% | 0% | 0% | 0% |
| logDepth | far | 16.37% | 47.44% | 0% | 0% | 0% | 0% |
| tightNear | near | 65.63% | 35.27% | 0% | 0% | 0% | 0% |
| tightNear | far | 29.92% | 72.25% | 22.33% | 22.33% | 0% | 0% |

Screenshots: `docs/nan-bloom-clean.png`, `docs/nan-bloom-zero-normals.png`, `docs/nan-bloom-scrubbed.png`, `docs/nan-bloom-no-bloom.png`, `docs/nan-bloom-page-behind.png`, `docs/speckle-1.5m-broken.png`, `docs/speckle-1.5m-repaired.png`, `docs/speckle-6m-broken.png`, `docs/speckle-6m-repaired.png`, `docs/speckle-24m-broken.png`, `docs/speckle-24m-repaired.png`, `docs/zfight-none.png`, `docs/zfight-polygon-offset-copy.png`, `docs/zfight-polygon-offset-shared.png`, `docs/zfight-log-depth.png`, `docs/zfight-full.png`.
