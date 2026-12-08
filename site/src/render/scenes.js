// The made-up sample scenes: a house massing for the bloom demo, a lounge
// chair for the speckle demo, and a facade corner with a parapet for the
// z-fighting demo. Everything is built from boxes, spheres and tubes.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { repairNormals, zeroNormals } from "../lib/normals.js";

function box(w, h, d, material, x, y, z, segments = [1, 1, 1]) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d, ...segments), material);
  mesh.position.set(x, y, z);
  return mesh;
}

/** A copy of `geometry` with every normal set to zero. */
export function withZeroNormals(geometry) {
  const copy = geometry.clone();
  copy.attributes.normal.array.fill(0);
  copy.attributes.normal.needsUpdate = true;
  return copy;
}

/** A copy of `geometry` with only its broken normals rebuilt. */
export function withRepairedNormals(geometry) {
  const copy = geometry.clone();
  const index = copy.index ? copy.index.array : null;
  const result = repairNormals(copy.attributes.position.array, copy.attributes.normal.array, index);
  copy.setAttribute("normal", new THREE.BufferAttribute(result.normals, 3));
  copy.userData.repair = {
    broken: result.broken,
    repaired: result.repaired,
    unused: result.unused,
    fallback: result.fallback,
  };
  return copy;
}

// ---------------------------------------------------------------------------
// 1. House massing at dusk, windows lit, a porch lamp by the door.

export function buildHouse() {
  const group = new THREE.Group();
  const stucco = new THREE.MeshStandardMaterial({ color: 0xd9d2c5, roughness: 0.9 });
  const trim = new THREE.MeshStandardMaterial({ color: 0xcfc8ba, roughness: 0.9 });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x5a4b45, roughness: 0.8 });
  const doorMat = new THREE.MeshStandardMaterial({ color: 0x6b4a33, roughness: 0.7 });
  const glass = new THREE.MeshStandardMaterial({
    color: 0x222222,
    emissive: 0xffc98a,
    emissiveIntensity: 3,
    roughness: 0.3,
  });

  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(80, 80),
    new THREE.MeshStandardMaterial({ color: 0x6f8f5a, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  group.add(ground);

  const house = new THREE.Group();
  house.add(box(10, 5.7, 8, stucco, 0, 2.85, 0));
  house.add(box(5, 3.2, 6, trim, 7.5, 1.6, 1));
  house.add(box(4.2, 2.6, 0.06, doorMat, 7.5, 1.3, 4.03));
  house.add(box(0.8, 2.2, 0.8, trim, -3, 7.2, -1));
  house.add(box(1.1, 2.2, 0.08, doorMat, -1.5, 1.1, 4.04));

  // Gable roof: a triangle extruded along z.
  const shape = new THREE.Shape();
  shape.moveTo(-5.4, 0);
  shape.lineTo(5.4, 0);
  shape.lineTo(0, 2.6);
  shape.lineTo(-5.4, 0);
  const roofGeo = new THREE.ExtrudeGeometry(shape, { depth: 8.6, bevelEnabled: false });
  const roof = new THREE.Mesh(roofGeo, roofMat);
  roof.position.set(0, 5.7, -4.3);
  house.add(roof);

  for (const [x, y] of [
    [-3.5, 1.7],
    [1.5, 1.7],
    [-3.5, 4.3],
    [0, 4.3],
    [3.5, 4.3],
  ]) {
    house.add(box(1.4, 1.3, 0.06, glass, x, y, 4.03));
  }
  group.add(house);

  // The porch lamp. `lamp.geometry` is swapped between good, zero-normal and
  // repaired versions by the demo.
  const lampGood = new THREE.SphereGeometry(0.14, 24, 16);
  const lamp = new THREE.Mesh(
    lampGood,
    new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0c0, emissiveIntensity: 2 }),
  );
  lamp.position.set(-0.6, 2.45, 4.2);
  lamp.name = "porch-lamp";
  house.add(lamp);

  return {
    group,
    house,
    lamp,
    lampGeometries: {
      good: lampGood,
      broken: withZeroNormals(lampGood),
      repaired: withRepairedNormals(withZeroNormals(lampGood)),
    },
  };
}

// ---------------------------------------------------------------------------
// 2. Lounge chair. The upholstery is one merged mesh: cushions and arms with
// good normals, piping and tufting buttons that came out of an exporter with
// zero normals.

function rectLoop(x0, x1, y, z0, z1) {
  const path = new THREE.CurvePath();
  const pts = [
    new THREE.Vector3(x0, y, z0),
    new THREE.Vector3(x1, y, z0),
    new THREE.Vector3(x1, y, z1),
    new THREE.Vector3(x0, y, z1),
    new THREE.Vector3(x0, y, z0),
  ];
  for (let i = 0; i < 4; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
  return path;
}

function verticalLoop(x0, x1, y0, y1, z) {
  const path = new THREE.CurvePath();
  const pts = [
    new THREE.Vector3(x0, y0, z),
    new THREE.Vector3(x1, y0, z),
    new THREE.Vector3(x1, y1, z),
    new THREE.Vector3(x0, y1, z),
    new THREE.Vector3(x0, y0, z),
  ];
  for (let i = 0; i < 4; i++) path.add(new THREE.LineCurve3(pts[i], pts[i + 1]));
  return path;
}

export function buildChair() {
  const group = new THREE.Group();
  const good = [];
  const trimParts = [];

  const seat = new THREE.BoxGeometry(0.76, 0.14, 0.7, 8, 2, 8).translate(0, 0.42, 0.02);
  const back = new THREE.BoxGeometry(0.76, 0.62, 0.14, 8, 6, 2).translate(0, 0.8, -0.3);
  const armL = new THREE.BoxGeometry(0.1, 0.26, 0.74, 1, 2, 6).translate(-0.43, 0.48, 0.02);
  const armR = armL.clone().translate(0.86, 0, 0);
  good.push(seat, back, armL, armR);

  // Piping around the top edges of the seat and the front of the back.
  const pipeRadius = 0.005;
  trimParts.push(new THREE.TubeGeometry(rectLoop(-0.38, 0.38, 0.49, -0.33, 0.37), 240, pipeRadius, 8, false));
  trimParts.push(new THREE.TubeGeometry(rectLoop(-0.38, 0.38, 0.35, -0.33, 0.37), 240, pipeRadius, 8, false));
  trimParts.push(new THREE.TubeGeometry(verticalLoop(-0.38, 0.38, 0.49, 1.11, -0.23), 240, pipeRadius, 8, false));
  for (const x of [-0.43, 0.43]) {
    trimParts.push(new THREE.TubeGeometry(rectLoop(x - 0.05, x + 0.05, 0.61, -0.35, 0.39), 120, pipeRadius, 8, false));
  }
  // Tufting buttons on the back and the seat.
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      trimParts.push(new THREE.SphereGeometry(0.012, 12, 8).translate(-0.24 + i * 0.24, 0.62 + j * 0.18, -0.225));
    }
  }
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 2; j++) {
      trimParts.push(new THREE.SphereGeometry(0.012, 12, 8).translate(-0.24 + i * 0.24, 0.493, -0.1 + j * 0.24));
    }
  }

  // mergeGeometries needs the same attributes everywhere: position, normal, uv.
  const goodVertexCount = good.reduce((n, g) => n + g.attributes.position.count, 0);
  const merged = mergeGeometries([...good, ...trimParts], false);
  const trimVertexCount = merged.attributes.position.count - goodVertexCount;

  const broken = merged.clone();
  const brokenVertices = [];
  for (let v = goodVertexCount; v < merged.attributes.position.count; v++) brokenVertices.push(v);
  zeroNormals(broken.attributes.normal.array, brokenVertices);
  const repaired = withRepairedNormals(broken);

  const fabric = new THREE.MeshStandardMaterial({ color: 0x4f8a8b, roughness: 0.85 });
  const upholstery = new THREE.Mesh(broken, fabric);
  upholstery.name = "upholstery";
  group.add(upholstery);

  const wood = new THREE.MeshStandardMaterial({ color: 0x8a5a36, roughness: 0.6 });
  for (const x of [-0.42, 0.42]) {
    for (const z of [-0.3, 0.34]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.016, 0.36, 12), wood);
      leg.position.set(x, 0.18, z);
      group.add(leg);
    }
  }

  return {
    group,
    upholstery,
    geometries: { good: merged, broken, repaired },
    stats: {
      vertices: merged.attributes.position.count,
      brokenVertices: brokenVertices.length,
      trimVertices: trimVertexCount,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. A facade corner. The main wall is clad on its outer face. A side wall
// returns at the corner and its end face sits exactly in the plane of the
// cladding. A parapet sits on the roof slab with its face half a millimetre
// in front of the slab edge.

export const FACADE = {
  colours: {
    cladding: 0xb88a5a,
    stucco: 0x5d6168,
    coping: 0xe8e4da,
    slab: 0x2f3136,
    plain: 0xd9d2c5,
    plaque: 0x2b4a6f,
  },
  parapetGap: 0.0005,
  nudge: 0.01,
};

export function buildFacade() {
  const group = new THREE.Group();
  const c = FACADE.colours;
  const materials = {
    // One cladding material, shared by every clad face in the model, as it
    // would be after loading a file.
    cladding: new THREE.MeshLambertMaterial({ color: c.cladding }),
    stucco: new THREE.MeshLambertMaterial({ color: c.stucco }),
    coping: new THREE.MeshLambertMaterial({ color: c.coping }),
    slab: new THREE.MeshLambertMaterial({ color: c.slab }),
    plain: new THREE.MeshLambertMaterial({ color: c.plain }),
    plaque: new THREE.MeshLambertMaterial({ color: c.plaque }),
  };

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshLambertMaterial({ color: 0x7c9468 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.01;
  group.add(ground);

  // Main wall, x 0..10.6, z -0.3..0. BoxGeometry groups: +x, -x, +y, -y, +z, -z.
  const mainWall = new THREE.Mesh(new THREE.BoxGeometry(10.6, 5.7, 0.3), [
    materials.plain,
    materials.plain,
    materials.plain,
    materials.plain,
    materials.cladding, // outer face, +z
    materials.plain,
  ]);
  mainWall.position.set(5.3, 2.85, -0.15);
  mainWall.name = "main-wall";
  group.add(mainWall);

  // A second clad wall on the far side, sharing the same cladding material.
  const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, 5.7, 8), [
    materials.plain,
    materials.cladding, // outer face, -x
    materials.plain,
    materials.plain,
    materials.plain,
    materials.plain,
  ]);
  leftWall.position.set(0.15, 2.85, -4.3);
  group.add(leftWall);

  // Side wall returning at the corner: x 10..10.6, z -8..0. Its end face
  // (+z) lies in the plane z = 0, on top of the cladding at x 10..10.6. Its
  // outer face (+x) is clad with the same shared material.
  const sideWall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 5.7, 8), [
    materials.cladding, // outer face, +x
    materials.stucco,
    materials.stucco,
    materials.stucco,
    materials.stucco, // end face, +z, in the plane of the main wall's cladding
    materials.stucco,
  ]);
  sideWall.position.set(10.3, 2.85, -4);
  sideWall.name = "side-wall";
  group.add(sideWall);

  // A house-number plaque, 6 mm proud of the side wall's cladding. It should
  // always win against the cladding behind it.
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.4, 0.7), materials.plaque);
  plaque.position.set(10.6 + 0.003, 2.6, -2.5);
  plaque.name = "plaque";
  group.add(plaque);

  // Flat roof slab, y 5.7..6.0, front edge at z = 0.
  const slab = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.3, 8.3), materials.slab);
  slab.position.set(5.3, 5.85, -4.15);
  slab.name = "roof-slab";
  group.add(slab);

  // Parapet, y 5.7..6.8, front face a hair in front of the slab edge.
  const parapetDepth = 0.2;
  const parapet = new THREE.Mesh(new THREE.BoxGeometry(10.6, 1.1, parapetDepth), materials.coping);
  parapet.position.set(5.3, 6.25, FACADE.parapetGap - parapetDepth / 2);
  parapet.name = "parapet";
  group.add(parapet);

  // Regions to measure. These only draw into masks.
  const regions = {
    corner: planeRegion(10.0, 10.6, 0.0, 5.7, 0.0),
    parapet: planeRegion(0.0, 10.6, 5.7, 6.0, FACADE.parapetGap),
    control: planeRegion(2.0, 8.0, 1.0, 4.5, 0.0),
  };

  regions.plaque = planeRegion(-0.35, 0.35, 2.4, 2.8, 0.0);
  regions.plaque.rotation.y = Math.PI / 2;
  regions.plaque.position.set(10.6 + 0.006, 2.6, -2.5);

  return { group, materials, mainWall, leftWall, sideWall, slab, parapet, plaque, regions };
}

function planeRegion(x0, x1, y0, y1, z) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0));
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, z);
  return mesh;
}
