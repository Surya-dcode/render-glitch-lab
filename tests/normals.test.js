import { test } from "node:test";
import assert from "node:assert/strict";
import {
  findBrokenNormals,
  isBrokenNormal,
  maxAngleChange,
  repairNormals,
  zeroNormals,
} from "../site/src/lib/normals.js";

// A unit quad in the z = 0 plane, two triangles, indexed, facing +z.
const quadPositions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
const quadIndex = new Uint16Array([0, 1, 2, 0, 2, 3]);
const up = () => new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);

test("isBrokenNormal flags zero, tiny, NaN and Infinity", () => {
  assert.equal(isBrokenNormal(0, 0, 0), true);
  assert.equal(isBrokenNormal(1e-9, 0, 0), true);
  assert.equal(isBrokenNormal(NaN, 0, 1), true);
  assert.equal(isBrokenNormal(0, Infinity, 0), true);
  assert.equal(isBrokenNormal(0, 0, 1), false);
  // An unnormalized but usable normal is fine: the shader normalizes it.
  assert.equal(isBrokenNormal(0, 0, 0.01), false);
});

test("findBrokenNormals lists vertex indexes", () => {
  const n = up();
  zeroNormals(n, [1, 3]);
  n[2] = NaN;
  assert.deepEqual(findBrokenNormals(n), [0, 1, 3]);
  assert.throws(() => findBrokenNormals(new Float32Array(4)));
});

test("repairNormals rebuilds a zero normal from its faces", () => {
  const n = zeroNormals(up(), [2]);
  const r = repairNormals(quadPositions, n, quadIndex);
  assert.equal(r.broken, 1);
  assert.equal(r.repaired, 1);
  assert.deepEqual(Array.from(r.normals.slice(6, 9)), [0, 0, 1]);
  // Input untouched.
  assert.deepEqual(Array.from(n.slice(6, 9)), [0, 0, 0]);
});

test("repairNormals keeps every good normal bit for bit", () => {
  // Deliberately "wrong" authored normals on the good vertices: tilted.
  const n = new Float32Array([0.3, 0, 0.95, -0.3, 0, 0.95, 0, 0, 0, 0, 0.3, 0.95]);
  const r = repairNormals(quadPositions, n, quadIndex);
  for (const v of [0, 1, 3]) {
    assert.deepEqual(Array.from(r.normals.slice(v * 3, v * 3 + 3)), Array.from(n.slice(v * 3, v * 3 + 3)));
  }
  assert.equal(maxAngleChange(n, r.normals), 0);
});

test("repairNormals weights faces by area at a shared vertex", () => {
  // Vertex 0 is shared by a big triangle facing +z and a small one facing +x.
  const positions = new Float32Array([
    0,
    0,
    0,
    4,
    0,
    0,
    0,
    4,
    0, // big, in z = 0, area 8
    0,
    1,
    0,
    0,
    0,
    1, // small, in x = 0, with vertex 0: area 0.5
  ]);
  const index = new Uint16Array([0, 1, 2, 0, 3, 4]);
  const normals = new Float32Array(15);
  const r = repairNormals(positions, normals, index);
  const [x, y, z] = r.normals.slice(0, 3);
  assert.ok(z > 0.99 && x > 0 && Math.abs(y) < 1e-6, `got ${x}, ${y}, ${z}`);
  assert.ok(Math.abs(Math.hypot(x, y, z) - 1) < 1e-6);
});

test("repairNormals handles non-indexed geometry", () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const r = repairNormals(positions, new Float32Array(9), null);
  assert.equal(r.repaired, 3);
  assert.deepEqual(Array.from(r.normals), [0, 0, 1, 0, 0, 1, 0, 0, 1]);
});

test("repairNormals uses the fallback when every face is degenerate", () => {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 2, 0, 0]); // collinear
  const r = repairNormals(positions, new Float32Array(9), null, { fallback: [0, 0, 1] });
  assert.equal(r.fallback, 3);
  assert.equal(r.repaired, 0);
  assert.equal(findBrokenNormals(r.normals).length, 0);
});

test("repairNormals with nothing broken returns an equal copy", () => {
  const n = up();
  const r = repairNormals(quadPositions, n, quadIndex);
  assert.equal(r.broken, 0);
  assert.equal(r.unused, 0);
  assert.notEqual(r.normals, n);
  assert.deepEqual(r.normals, n);
});

test("a vertex with only degenerate faces borrows from its neighbours", () => {
  // Vertex 3 only appears in a zero-area triangle with vertices 0 and 1,
  // which are part of a proper triangle facing +z.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0, 0]);
  const index = new Uint16Array([0, 1, 2, 0, 3, 1]);
  const normals = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0]);
  const r = repairNormals(positions, normals, index);
  assert.equal(r.repaired, 1);
  assert.equal(r.fallback, 0);
  assert.deepEqual(Array.from(r.normals.slice(9, 12)), [0, 0, 1]);
});

test("unreferenced vertices are counted as unused, not as fallbacks", () => {
  // Vertex 4 is in no triangle, like the seam vertex at a sphere's pole.
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 5, 5, 5]);
  const r = repairNormals(positions, new Float32Array(15), quadIndex);
  assert.equal(r.broken, 5);
  assert.equal(r.repaired, 4);
  assert.equal(r.unused, 1);
  assert.equal(r.fallback, 0);
  assert.equal(findBrokenNormals(r.normals).length, 0);
});

test("repairNormals rejects mismatched arrays", () => {
  assert.throws(() => repairNormals(quadPositions, new Float32Array(3), quadIndex));
});
