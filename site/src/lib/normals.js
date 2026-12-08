// Finding and repairing broken vertex normals.
//
// A normal is broken when it is not finite or its length is (close to) zero.
// In a fragment shader, normalize(vec3(0.0)) divides by zero, and on most
// GPUs the result is NaN. That NaN flows into every lighting term and the
// pixel comes out NaN.
//
// repairNormals() rebuilds only the broken normals from the faces that use
// the vertex and leaves every other normal bit for bit as it was. Recomputing
// all normals would also overwrite authored ones: hard edges in a welded
// mesh, custom smoothing, weighted normals from the modelling tool.

const DEFAULT_MIN_LENGTH = 1e-6;

/** Length of the 3-vector stored at `i * 3` in a flat array. */
function lengthAt(a, i) {
  const x = a[i * 3];
  const y = a[i * 3 + 1];
  const z = a[i * 3 + 2];
  return Math.sqrt(x * x + y * y + z * z);
}

/**
 * True when a normal cannot be normalized safely.
 * @param {number} x
 * @param {number} y
 * @param {number} z
 * @param {number} [minLength]
 */
export function isBrokenNormal(x, y, z, minLength = DEFAULT_MIN_LENGTH) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return true;
  return Math.sqrt(x * x + y * y + z * z) < minLength;
}

/**
 * Indexes of the vertices whose normal is broken.
 * @param {ArrayLike<number>} normals flat xyz array
 * @param {{minLength?: number}} [options]
 * @returns {number[]}
 */
export function findBrokenNormals(normals, { minLength = DEFAULT_MIN_LENGTH } = {}) {
  if (normals.length % 3 !== 0) throw new Error("normals length must be a multiple of 3");
  const broken = [];
  const count = normals.length / 3;
  for (let i = 0; i < count; i++) {
    if (isBrokenNormal(normals[i * 3], normals[i * 3 + 1], normals[i * 3 + 2], minLength)) {
      broken.push(i);
    }
  }
  return broken;
}

/**
 * Calls fn(a, b, c) for every triangle, by vertex index.
 * @param {number} vertexCount
 * @param {ArrayLike<number> | null} index
 * @param {(a: number, b: number, c: number) => void} fn
 */
export function forEachTriangle(vertexCount, index, fn) {
  if (index) {
    if (index.length % 3 !== 0) throw new Error("index length must be a multiple of 3");
    for (let t = 0; t < index.length; t += 3) fn(index[t], index[t + 1], index[t + 2]);
  } else {
    if (vertexCount % 3 !== 0) throw new Error("non-indexed vertex count must be a multiple of 3");
    for (let t = 0; t < vertexCount; t += 3) fn(t, t + 1, t + 2);
  }
}

/**
 * Rebuild the broken normals of a mesh and keep the rest.
 *
 * Each broken vertex gets the area-weighted sum of the face normals of the
 * triangles that use it, normalized. A vertex whose triangles are all
 * degenerate (zero area) borrows the average normal of the other vertices of
 * those triangles. If that is also zero it gets `fallback`.
 *
 * @param {ArrayLike<number>} positions flat xyz array
 * @param {ArrayLike<number>} normals flat xyz array, same vertex count
 * @param {ArrayLike<number> | null} [index] triangle list, or null for non-indexed
 * @param {{minLength?: number, fallback?: [number, number, number]}} [options]
 * @returns {{normals: Float32Array, broken: number, repaired: number, unused: number, fallback: number}}
 *   `unused` counts broken vertices that no triangle references (they get
 *   `fallback` too, but are never drawn).
 */
export function repairNormals(positions, normals, index = null, options = {}) {
  const { minLength = DEFAULT_MIN_LENGTH, fallback = [0, 1, 0] } = options;
  if (positions.length !== normals.length) {
    throw new Error("positions and normals must have the same length");
  }
  const out = Float32Array.from(normals);
  const brokenList = findBrokenNormals(normals, { minLength });
  if (brokenList.length === 0) return { normals: out, broken: 0, repaired: 0, unused: 0, fallback: 0 };

  const vertexCount = positions.length / 3;
  const isBroken = new Uint8Array(vertexCount);
  for (const i of brokenList) isBroken[i] = 1;
  const sum = new Float64Array(brokenList.length * 3);
  const slot = new Int32Array(vertexCount).fill(-1);
  brokenList.forEach((v, k) => {
    slot[v] = k;
  });

  const referenced = new Uint8Array(vertexCount);
  forEachTriangle(vertexCount, index, (a, b, c) => {
    referenced[a] = 1;
    referenced[b] = 1;
    referenced[c] = 1;
    if (!isBroken[a] && !isBroken[b] && !isBroken[c]) return;
    const ax = positions[a * 3];
    const ay = positions[a * 3 + 1];
    const az = positions[a * 3 + 2];
    const e1x = positions[b * 3] - ax;
    const e1y = positions[b * 3 + 1] - ay;
    const e1z = positions[b * 3 + 2] - az;
    const e2x = positions[c * 3] - ax;
    const e2y = positions[c * 3 + 1] - ay;
    const e2z = positions[c * 3 + 2] - az;
    // Cross product: its length is twice the triangle area, so summing
    // unnormalized face normals weights each face by its area.
    const nx = e1y * e2z - e1z * e2y;
    const ny = e1z * e2x - e1x * e2z;
    const nz = e1x * e2y - e1y * e2x;
    for (const v of [a, b, c]) {
      const k = slot[v];
      if (k < 0) continue;
      sum[k * 3] += nx;
      sum[k * 3 + 1] += ny;
      sum[k * 3 + 2] += nz;
    }
  });

  // First pass: vertices with at least one non-degenerate face.
  const unresolved = new Uint8Array(vertexCount);
  let unresolvedCount = 0;
  brokenList.forEach((v, k) => {
    const x = sum[k * 3];
    const y = sum[k * 3 + 1];
    const z = sum[k * 3 + 2];
    const len = Math.sqrt(x * x + y * y + z * z);
    if (len > 0 && Number.isFinite(len)) {
      out[v * 3] = x / len;
      out[v * 3 + 1] = y / len;
      out[v * 3 + 2] = z / len;
    } else {
      unresolved[v] = 1;
      unresolvedCount++;
    }
  });

  // Second pass: borrow from the other corners of the vertex's triangles.
  let usedFallback = 0;
  let unused = 0;
  if (unresolvedCount > 0) {
    const borrow = new Float64Array(vertexCount * 3);
    forEachTriangle(vertexCount, index, (a, b, c) => {
      for (const v of [a, b, c]) {
        if (!unresolved[v]) continue;
        for (const o of [a, b, c]) {
          if (o === v || unresolved[o]) continue;
          borrow[v * 3] += out[o * 3];
          borrow[v * 3 + 1] += out[o * 3 + 1];
          borrow[v * 3 + 2] += out[o * 3 + 2];
        }
      }
    });
    for (let v = 0; v < vertexCount; v++) {
      if (!unresolved[v]) continue;
      let x = borrow[v * 3];
      let y = borrow[v * 3 + 1];
      let z = borrow[v * 3 + 2];
      const len = Math.sqrt(x * x + y * y + z * z);
      if (len > 0 && Number.isFinite(len)) {
        x /= len;
        y /= len;
        z /= len;
      } else {
        [x, y, z] = fallback;
        if (referenced[v]) usedFallback++;
        else unused++;
      }
      out[v * 3] = x;
      out[v * 3 + 1] = y;
      out[v * 3 + 2] = z;
    }
  }

  return {
    normals: out,
    broken: brokenList.length,
    repaired: brokenList.length - usedFallback - unused,
    unused,
    fallback: usedFallback,
  };
}

/**
 * Zero the normals of the given vertices, in place. Used to build the broken
 * sample meshes, the way some exporters write them.
 * @param {Float32Array} normals
 * @param {Iterable<number>} vertices
 */
export function zeroNormals(normals, vertices) {
  for (const v of vertices) {
    normals[v * 3] = 0;
    normals[v * 3 + 1] = 0;
    normals[v * 3 + 2] = 0;
  }
  return normals;
}

/**
 * Largest change in angle (radians) between two normal arrays, over the
 * vertices where `before` was valid. Lets a test prove that a repair kept the
 * good normals.
 * @param {ArrayLike<number>} before
 * @param {ArrayLike<number>} after
 */
export function maxAngleChange(before, after, { minLength = DEFAULT_MIN_LENGTH } = {}) {
  let worst = 0;
  const count = before.length / 3;
  for (let i = 0; i < count; i++) {
    const bl = lengthAt(before, i);
    if (!(bl >= minLength) || !Number.isFinite(bl)) continue;
    const al = lengthAt(after, i);
    const dot =
      (before[i * 3] * after[i * 3] + before[i * 3 + 1] * after[i * 3 + 1] + before[i * 3 + 2] * after[i * 3 + 2]) /
      (bl * al);
    const angle = Math.acos(Math.min(1, Math.max(-1, dot)));
    if (angle > worst) worst = angle;
  }
  return worst;
}
