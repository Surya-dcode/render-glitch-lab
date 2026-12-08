# Measured results

Written by `node tools/measure.mjs --angle=swiftshader --no-screenshots --out=docs/RESULTS-swiftshader.md` on 2026-12-08.

GPU: ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)

Canvas: 960 x 540, pixel ratio 1. "Black" means all three channels at or below 8 out of 255.

## Ways to make NaN in a shader

Each expression written to a 1x1 float render target and read back.

| Expression | Value |
|---|---|
| `uintBitsToFloat(0x7fc00000u)` | NaN |
| `0.0 / 0.0 (uniform zero)` | NaN |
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
| normals | noBloom | 0.02% | 0.08% | 0% | 0% | 0% |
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
| half-float, 4x MSAA | zero on trim | 7.68% | 8.32% | 9.72% | 7.06% | 0% |
| half-float, 4x MSAA | repaired | 0% | 0% | 0% | 0% | 0% |
| 8-bit canvas, MSAA | good | 0% | 0% | 0% | 0% | 0% |
| 8-bit canvas, MSAA | zero on trim | 5.80% | 4.64% | 2.74% | 0.41% | 0% |
| 8-bit canvas, MSAA | repaired | 0% | 0% | 0% | 0% | 0% |

Chair size on screen: 1.5 m 270941 px, 3 m 75097 px, 6 m 18717 px, 12 m 4662 px, 24 m 1174 px.

## 3. Z-fighting

Near view about 22 m from the facade, far view about 55 m. "Wrong": pixels that differ from a render with the losing surface removed. "Flicker": pixels that change between two frames with the camera moved 2 cm. Masks are eroded by 2 px.

| Fix | View | Corner wrong | Corner flicker | Parapet wrong | Parapet flicker | Plain wall flicker | Plaque hidden |
|---|---|---:|---:|---:|---:|---:|---:|
| none | near | 72.49% | 61.51% | 19.62% | 79.50% | 0% | 0% |
| none | far | 5.32% | 61.82% | 72.93% | 36.62% | 0% | 0% |
| polygonOffset | near | 0% | 0% | 0% | 0% | 0% | 0% |
| polygonOffset | far | 0% | 0% | 0% | 0% | 0% | 0% |
| polygonOffsetShared | near | 0% | 0% | 0% | 0% | 0% | 100.00% |
| polygonOffsetShared | far | 0% | 0% | 0% | 0% | 0% | 100.00% |
| nudge | near | 0% | 0% | 0% | 0% | 0% | 0% |
| nudge | far | 1.30% | 27.27% | 95.86% | 9.24% | 0% | 0% |
| logDepth | near | 100.00% | 99.96% | 0% | 0% | 0% | 0% |
| logDepth | far | 34.81% | 52.47% | 0% | 0% | 0% | 0% |
| tightNear | near | 95.06% | 77.14% | 0% | 0% | 0% | 0% |
| tightNear | far | 57.66% | 60.78% | 0% | 13.38% | 0% | 0% |
