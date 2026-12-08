import { test } from "node:test";
import assert from "node:assert/strict";
import {
  blackFraction,
  changedFraction,
  closerToFraction,
  compositeOver,
  erodeMask,
  formatPercent,
  luma,
  maskCount,
  maskFromRed,
  meanColour,
} from "../site/src/lib/pixels.js";

const px = (...rgb) => rgb.flatMap((c) => [...c, 255]);

test("luma", () => {
  assert.equal(luma(0, 0, 0), 0);
  assert.ok(Math.abs(luma(255, 255, 255) - 255) < 1e-9);
});

test("blackFraction counts pixels at or under the threshold", () => {
  const rgba = new Uint8Array(px([0, 0, 0], [8, 8, 8], [9, 0, 0], [200, 200, 200]));
  assert.deepEqual(blackFraction(rgba), { black: 2, total: 4, fraction: 0.5 });
  assert.equal(blackFraction(rgba, { threshold: 0 }).black, 1);
});

test("blackFraction respects a mask", () => {
  const rgba = new Uint8Array(px([0, 0, 0], [0, 0, 0], [255, 255, 255]));
  const r = blackFraction(rgba, { mask: new Uint8Array([0, 1, 1]) });
  assert.deepEqual(r, { black: 1, total: 2, fraction: 0.5 });
  assert.throws(() => blackFraction(rgba, { mask: new Uint8Array(2) }));
});

test("blackFraction of an empty mask is 0, not NaN", () => {
  const rgba = new Uint8Array(px([0, 0, 0]));
  assert.equal(blackFraction(rgba, { mask: new Uint8Array([0]) }).fraction, 0);
});

test("maskFromRed and maskCount", () => {
  const m = maskFromRed(new Uint8Array(px([255, 0, 0], [0, 0, 0], [128, 0, 0])));
  assert.deepEqual(Array.from(m), [1, 0, 1]);
  assert.equal(maskCount(m), 2);
});

test("erodeMask removes the border of a region", () => {
  // 5x5 with a 3x3 block in the middle.
  const mask = new Uint8Array(25);
  for (let y = 1; y <= 3; y++) for (let x = 1; x <= 3; x++) mask[y * 5 + x] = 1;
  const e = erodeMask(mask, 5, 5, 1);
  assert.equal(maskCount(e), 1);
  assert.equal(e[12], 1);
  assert.equal(maskCount(erodeMask(mask, 5, 5, 0)), 9);
  assert.throws(() => erodeMask(mask, 4, 5, 1));
});

test("changedFraction compares two frames", () => {
  const a = new Uint8Array(px([10, 10, 10], [100, 100, 100], [50, 50, 50]));
  const b = new Uint8Array(px([10, 10, 10], [100, 180, 100], [60, 50, 50]));
  assert.deepEqual(changedFraction(a, b), { changed: 1, total: 3, fraction: 1 / 3 });
  assert.equal(changedFraction(a, b, { threshold: 5 }).changed, 2);
  assert.throws(() => changedFraction(a, new Uint8Array(4)));
});

test("closerToFraction tells which flat colour won", () => {
  const right = [200, 180, 140];
  const wrong = [70, 70, 75];
  const rgba = new Uint8Array(px([198, 181, 139], [72, 69, 74], [75, 75, 75], [190, 170, 150]));
  assert.equal(closerToFraction(rgba, right, wrong).fraction, 0.5);
});

test("meanColour", () => {
  const rgba = new Uint8Array(px([0, 0, 0], [100, 50, 20]));
  assert.deepEqual(meanColour(rgba), [50, 25, 10]);
  assert.deepEqual(meanColour(rgba, { mask: new Uint8Array([0, 0]) }), [0, 0, 0]);
});

test("formatPercent", () => {
  assert.equal(formatPercent(0), "0%");
  assert.equal(formatPercent(0.00001), "<0.01%");
  assert.equal(formatPercent(0.0042), "0.42%");
  assert.equal(formatPercent(0.987), "98.7%");
  assert.equal(formatPercent(NaN), "n/a");
});

test("compositeOver treats the canvas as premultiplied", () => {
  const sky = [157, 183, 207];
  // Opaque black, fully transparent black, half-transparent grey.
  const rgba = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0, 50, 50, 50, 128]);
  const out = compositeOver(rgba, sky);
  assert.deepEqual(Array.from(out.slice(0, 4)), [0, 0, 0, 255]);
  assert.deepEqual(Array.from(out.slice(4, 8)), [157, 183, 207, 255]);
  assert.deepEqual(Array.from(out.slice(8, 12)), [128, 141, 153, 255]);
});
