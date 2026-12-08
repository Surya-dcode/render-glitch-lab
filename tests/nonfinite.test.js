import { test } from "node:test";
import assert from "node:assert/strict";
import {
  HALF_FLOAT_MAX,
  countNonFinite,
  downsample,
  firstNonFinite,
  mipmapBlurModel,
  nonFinitePixels,
  scrubNonFinite,
} from "../site/src/lib/nonfinite.js";

test("countNonFinite and firstNonFinite", () => {
  const a = new Float32Array([1, NaN, 3, Infinity, -Infinity, 0]);
  assert.equal(countNonFinite(a), 3);
  assert.equal(firstNonFinite(a), 1);
  assert.equal(firstNonFinite(new Float32Array([1, 2])), -1);
});

test("nonFinitePixels reports pixel indexes", () => {
  const rgba = new Float32Array([0, 0, 0, 1, 0, NaN, 0, 1, 1, 1, 1, 1, Infinity, 0, 0, 1]);
  assert.deepEqual(nonFinitePixels(rgba, 4), [1, 3]);
});

test("scrubNonFinite replaces NaN and clamps Infinity", () => {
  const { values, scrubbed } = scrubNonFinite(new Float32Array([NaN, Infinity, -Infinity, 2, 1e6]));
  assert.deepEqual(Array.from(values), [0, HALF_FLOAT_MAX, -HALF_FLOAT_MAX, 2, HALF_FLOAT_MAX]);
  // 1e6 is finite, so it is clamped but not counted as scrubbed.
  assert.equal(scrubbed, 3);
  assert.equal(countNonFinite(values), 0);
});

test("downsample keeps NaN even from a zero-weight tap", () => {
  // The NaN sits in the corner. The output texel next to it reads it through
  // an edge tap whose weight is zero; 0 * NaN is still NaN.
  const img = new Float64Array(16).fill(1);
  img[0] = NaN;
  const { img: half } = downsample(img, 4, 4);
  assert.ok(Number.isNaN(half[0]));
});

test("one NaN pixel contaminates the whole mipmap blur", () => {
  const w = 160;
  const h = 90;
  const img = new Float64Array(w * h).fill(0.2);
  const clean = mipmapBlurModel(img, w, h, 6);
  assert.equal(countNonFinite(clean.img), 0);

  img[45 * w + 120] = NaN; // one pixel, off centre
  const blurred = mipmapBlurModel(img, w, h, 6);
  assert.equal(countNonFinite(blurred.img), blurred.img.length);
});

test("with fewer levels the NaN stays local", () => {
  const w = 160;
  const h = 90;
  const img = new Float64Array(w * h).fill(0.2);
  img[45 * w + 120] = NaN;
  const blurred = mipmapBlurModel(img, w, h, 2);
  const bad = countNonFinite(blurred.img);
  assert.ok(bad > 0 && bad < blurred.img.length / 10, `bad = ${bad}`);
});

test("scrubbing before the blur keeps the result finite", () => {
  const w = 64;
  const h = 64;
  const img = new Float64Array(w * h).fill(0.5);
  img[10] = NaN;
  img[20] = Infinity;
  const { values } = scrubNonFinite(img);
  assert.equal(countNonFinite(mipmapBlurModel(values, w, h, 6).img), 0);
});
