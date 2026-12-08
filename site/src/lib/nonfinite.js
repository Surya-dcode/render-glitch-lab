// Helpers for NaN and Infinity in float buffers, plus a small CPU model of a
// mipmap blur that shows why one NaN texel ends up everywhere.

/**
 * Number of entries that are NaN, +Infinity or -Infinity.
 * @param {ArrayLike<number>} values
 */
export function countNonFinite(values) {
  let n = 0;
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) n++;
  return n;
}

/**
 * Index of the first non-finite entry, or -1.
 * @param {ArrayLike<number>} values
 */
export function firstNonFinite(values) {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return i;
  return -1;
}

/**
 * Pixel indexes (not array indexes) where any channel is non-finite.
 * @param {ArrayLike<number>} values interleaved pixels
 * @param {number} channels values per pixel
 * @returns {number[]}
 */
export function nonFinitePixels(values, channels = 4) {
  const out = [];
  for (let p = 0; p * channels < values.length; p++) {
    for (let c = 0; c < channels; c++) {
      if (!Number.isFinite(values[p * channels + c])) {
        out.push(p);
        break;
      }
    }
  }
  return out;
}

/** Largest finite value a half float (the usual HDR render target) can hold. */
export const HALF_FLOAT_MAX = 65504;

/**
 * The CPU version of the scrub pass in render/scrub-effect.js: NaN becomes
 * `replace`, and anything else is clamped to [-max, max], which also turns
 * Infinity into a finite value.
 * @param {ArrayLike<number>} values
 * @param {{replace?: number, max?: number}} [options]
 * @returns {{values: Float32Array, scrubbed: number}}
 */
export function scrubNonFinite(values, { replace = 0, max = HALF_FLOAT_MAX } = {}) {
  const out = new Float32Array(values.length);
  let scrubbed = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (Number.isNaN(v)) {
      out[i] = replace;
      scrubbed++;
    } else if (v > max || v < -max) {
      out[i] = v > 0 ? max : -max;
      if (!Number.isFinite(v)) scrubbed++;
    } else {
      out[i] = v;
    }
  }
  return { values: out, scrubbed };
}

function at(img, w, h, x, y) {
  // Clamp to edge, like a texture with ClampToEdgeWrapping.
  const cx = Math.min(w - 1, Math.max(0, x));
  const cy = Math.min(h - 1, Math.max(0, y));
  return img[cy * w + cx];
}

/**
 * Halve a single-channel image. Each output texel is a weighted sum over a
 * 4x4 block of the input, like the 13-tap filter bloom libraries use. Taps
 * that fall outside the image get weight 0 but are still read, and
 * 0 * NaN is NaN, which is exactly what the GPU does too.
 * @returns {{img: Float64Array, w: number, h: number}}
 */
export function downsample(img, w, h) {
  const ow = Math.max(1, Math.round(w / 2));
  const oh = Math.max(1, Math.round(h / 2));
  const out = new Float64Array(ow * oh);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let sum = 0;
      let weight = 0;
      for (let dy = -1; dy <= 2; dy++) {
        for (let dx = -1; dx <= 2; dx++) {
          const sx = 2 * x + dx;
          const sy = 2 * y + dy;
          const inside = sx >= 0 && sx < w && sy >= 0 && sy < h ? 1 : 0;
          const wgt = (dx === 0 || dx === 1) && (dy === 0 || dy === 1) ? 2 : 1;
          sum += wgt * inside * at(img, w, h, sx, sy);
          weight += wgt * inside;
        }
      }
      out[y * ow + x] = sum / weight;
    }
  }
  return { img: out, w: ow, h: oh };
}

/**
 * Double a coarse image to (w, h) with a 3x3 tent filter and add `support`
 * (the downsampled level of the same size), like a mipmap blur's upsampling
 * step.
 */
export function upsampleAdd(coarse, cw, ch, support, w, h, radius = 0.85) {
  const out = new Float64Array(w * h);
  const tent = [
    [1, 2, 1],
    [2, 4, 2],
    [1, 2, 1],
  ];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = Math.floor((x * cw) / w);
      const cy = Math.floor((y * ch) / h);
      let sum = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          sum += tent[dy + 1][dx + 1] * at(coarse, cw, ch, cx + dx, cy + dy);
        }
      }
      out[y * w + x] = support[y * w + x] * (1 - radius) + (sum / 16) * radius;
    }
  }
  return out;
}

/**
 * Model of a mipmap blur on one channel: downsample `levels` times, then
 * upsample back, adding each level on the way. Returns the blurred image at
 * the size of the first mip (half the input), like the bloom texture.
 * @param {ArrayLike<number>} img
 * @param {number} w
 * @param {number} h
 * @param {number} [levels]
 */
export function mipmapBlurModel(img, w, h, levels = 8) {
  const mips = [];
  let cur = { img: Float64Array.from(img), w, h };
  for (let i = 0; i < levels; i++) {
    cur = downsample(cur.img, cur.w, cur.h);
    mips.push(cur);
  }
  let up = mips[mips.length - 1];
  for (let i = mips.length - 2; i >= 0; i--) {
    const target = mips[i];
    up = { img: upsampleAdd(up.img, up.w, up.h, target.img, target.w, target.h), w: target.w, h: target.h };
  }
  return up;
}
