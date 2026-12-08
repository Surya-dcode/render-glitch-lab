// Statistics over RGBA8 pixel buffers, as returned by gl.readPixels.
// A mask is a Uint8Array with one entry per pixel: nonzero means "count it".

/** Rec. 709 luma of 8-bit values, 0 to 255. */
export function luma(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function checkSize(rgba, mask) {
  if (rgba.length % 4 !== 0) throw new Error("rgba length must be a multiple of 4");
  if (mask && mask.length !== rgba.length / 4) throw new Error("mask must have one entry per pixel");
}

/**
 * Fraction of pixels whose brightest channel is at or below `threshold`.
 * @param {Uint8Array | Uint8ClampedArray} rgba
 * @param {{mask?: Uint8Array | null, threshold?: number}} [options]
 * @returns {{black: number, total: number, fraction: number}}
 */
export function blackFraction(rgba, { mask = null, threshold = 8 } = {}) {
  checkSize(rgba, mask);
  let black = 0;
  let total = 0;
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    if (mask && !mask[p]) continue;
    total++;
    if (rgba[i] <= threshold && rgba[i + 1] <= threshold && rgba[i + 2] <= threshold) black++;
  }
  return { black, total, fraction: total ? black / total : 0 };
}

/**
 * Mask of the pixels whose red channel is above `threshold`. Used with a
 * mask render: the object drawn white on black.
 */
export function maskFromRed(rgba, threshold = 127) {
  const mask = new Uint8Array(rgba.length / 4);
  for (let p = 0; p < mask.length; p++) mask[p] = rgba[p * 4] > threshold ? 1 : 0;
  return mask;
}

/** Number of nonzero entries in a mask. */
export function maskCount(mask) {
  let n = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) n++;
  return n;
}

/**
 * Shrink a mask by `radius` pixels (square structuring element). Pixels on
 * the boundary of a region shift when the camera moves even without any
 * glitch, so flicker is measured on the eroded interior.
 */
export function erodeMask(mask, width, height, radius = 1) {
  if (mask.length !== width * height) throw new Error("mask size does not match width * height");
  if (radius <= 0) return Uint8Array.from(mask);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue;
      let keep = 1;
      for (let dy = -radius; dy <= radius && keep; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= height) {
          keep = 0;
          break;
        }
        for (let dx = -radius; dx <= radius; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= width || !mask[yy * width + xx]) {
            keep = 0;
            break;
          }
        }
      }
      out[y * width + x] = keep;
    }
  }
  return out;
}

/**
 * Fraction of pixels that differ between two frames by more than
 * `threshold` in any channel.
 * @returns {{changed: number, total: number, fraction: number}}
 */
export function changedFraction(a, b, { mask = null, threshold = 24 } = {}) {
  if (a.length !== b.length) throw new Error("frames must be the same size");
  checkSize(a, mask);
  let changed = 0;
  let total = 0;
  for (let p = 0, i = 0; i < a.length; p++, i += 4) {
    if (mask && !mask[p]) continue;
    total++;
    if (
      Math.abs(a[i] - b[i]) > threshold ||
      Math.abs(a[i + 1] - b[i + 1]) > threshold ||
      Math.abs(a[i + 2] - b[i + 2]) > threshold
    ) {
      changed++;
    }
  }
  return { changed, total, fraction: total ? changed / total : 0 };
}

/**
 * Fraction of masked pixels that are closer to `wrong` than to `right`
 * (squared RGB distance). With two flat colours this tells which surface won
 * the depth test at each pixel.
 */
export function closerToFraction(rgba, right, wrong, { mask = null } = {}) {
  checkSize(rgba, mask);
  let hits = 0;
  let total = 0;
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    if (mask && !mask[p]) continue;
    total++;
    const dr = (rgba[i] - right[0]) ** 2 + (rgba[i + 1] - right[1]) ** 2 + (rgba[i + 2] - right[2]) ** 2;
    const dw = (rgba[i] - wrong[0]) ** 2 + (rgba[i + 1] - wrong[1]) ** 2 + (rgba[i + 2] - wrong[2]) ** 2;
    if (dw < dr) hits++;
  }
  return { hits, total, fraction: total ? hits / total : 0 };
}

/** Mean RGB of the masked pixels. */
export function meanColour(rgba, { mask = null } = {}) {
  checkSize(rgba, mask);
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let p = 0, i = 0; i < rgba.length; p++, i += 4) {
    if (mask && !mask[p]) continue;
    r += rgba[i];
    g += rgba[i + 1];
    b += rgba[i + 2];
    n++;
  }
  return n ? [r / n, g / n, b / n] : [0, 0, 0];
}

/**
 * What the page shows for a canvas with alpha over a solid page colour.
 * WebGL canvases are premultiplied by default, so the browser computes
 * rgb + (1 - alpha) * background, clamped.
 * @param {Uint8Array} rgba canvas pixels
 * @param {[number, number, number]} background 0 to 255
 * @returns {Uint8Array} opaque RGBA8
 */
export function compositeOver(rgba, background) {
  checkSize(rgba, null);
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    const k = 1 - rgba[i + 3] / 255;
    out[i] = Math.min(255, Math.round(rgba[i] + k * background[0]));
    out[i + 1] = Math.min(255, Math.round(rgba[i + 1] + k * background[1]));
    out[i + 2] = Math.min(255, Math.round(rgba[i + 2] + k * background[2]));
    out[i + 3] = 255;
  }
  return out;
}

/** "12.3%" style formatting with enough digits for small fractions. */
export function formatPercent(fraction) {
  if (!Number.isFinite(fraction)) return "n/a";
  const pct = fraction * 100;
  if (pct === 0) return "0%";
  if (pct < 0.01) return "<0.01%";
  if (pct < 1) return `${pct.toFixed(2)}%`;
  return `${pct.toFixed(1)}%`;
}
