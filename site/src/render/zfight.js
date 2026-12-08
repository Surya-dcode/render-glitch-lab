// Demo 3: z-fighting where coplanar faces meet.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { changedFraction, erodeMask } from "../lib/pixels.js";
import { HEIGHT, WIDTH, createRenderer, maskOnly, readCanvas, renderMask } from "./common.js";
import { FACADE, buildFacade } from "./scenes.js";

const TARGET = new THREE.Vector3(6, 3.5, 0);
const VIEW = new THREE.Vector3(10, 0.5, 20); // offset from TARGET, about 22 m away
export const VIEWS = { near: 1, far: 2.5 };
// The small camera move between the two frames compared for flicker.
const SHIFT = new THREE.Vector3(0.02, 0.01, 0);
const ERODE = 2;
const POLYGON_OFFSET = { factor: -1, units: -4 };

export const FIXES = ["none", "polygonOffset", "polygonOffsetShared", "nudge", "logDepth", "tightNear"];

const DEFAULT_STATE = {
  fix: "none",
  moving: true,
};

export function createZFightDemo(stage) {
  const state = { ...DEFAULT_STATE };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa9c1d6);
  const camera = new THREE.PerspectiveCamera(28, WIDTH / HEIGHT, 0.01, 5000);

  scene.add(new THREE.AmbientLight(0xffffff, 1.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(6, 10, 8);
  scene.add(sun);

  const facade = buildFacade();
  scene.add(facade.group);
  for (const region of Object.values(facade.regions)) scene.add(maskOnly(region));

  const m = facade.materials;
  // The fix the demo recommends: a copy of the shared material, used only on
  // the faces that should win.
  const claddingFront = m.cladding.clone();
  claddingFront.polygonOffset = true;
  claddingFront.polygonOffsetFactor = POLYGON_OFFSET.factor;
  claddingFront.polygonOffsetUnits = POLYGON_OFFSET.units;
  const copingFront = m.coping.clone();
  copingFront.polygonOffset = true;
  copingFront.polygonOffsetFactor = POLYGON_OFFSET.factor;
  copingFront.polygonOffsetUnits = POLYGON_OFFSET.units;

  const base = {
    sideWallZ: facade.sideWall.position.z,
    parapetZ: facade.parapet.position.z,
  };

  let renderer = null;
  let canvas = null;
  let controls = null;
  let logDepth = false;
  let frameRequest = 0;
  let t0 = performance.now();
  const sway = { angle: 0 };

  function makeRenderer() {
    if (renderer) {
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    }
    logDepth = state.fix === "logDepth";
    canvas = document.createElement("canvas");
    stage.replaceChildren(canvas);
    // No MSAA, so each pixel shows one surface and the counts are exact.
    renderer = createRenderer(canvas, { logarithmicDepthBuffer: logDepth });
    controls = new OrbitControls(camera, canvas);
    controls.target.copy(TARGET);
    controls.update();
    controls.addEventListener("change", () => {
      if (!state.moving) render();
    });
  }

  function applyFix() {
    const fix = state.fix;
    // Main wall: groups are +x, -x, +y, -y, +z, -z. Index 4 is the clad face.
    facade.mainWall.material[4] = fix === "polygonOffset" ? claddingFront : m.cladding;
    facade.parapet.material = fix === "polygonOffset" ? copingFront : m.coping;

    // The tempting shortcut: switch polygon offset on for the shared
    // materials. Every face that uses them moves forward, including the side
    // wall's cladding behind the plaque.
    const shared = fix === "polygonOffsetShared";
    for (const mat of [m.cladding, m.coping]) {
      mat.polygonOffset = shared;
      mat.polygonOffsetFactor = shared ? POLYGON_OFFSET.factor : 0;
      mat.polygonOffsetUnits = shared ? POLYGON_OFFSET.units : 0;
    }

    // Nudge: move the losing end face back and the parapet forward.
    const nudge = fix === "nudge" ? FACADE.nudge : 0;
    facade.sideWall.position.z = base.sideWallZ - nudge;
    facade.parapet.position.z = base.parapetZ + nudge;

    if (fix === "tightNear") {
      camera.near = 0.5;
      camera.far = 300;
    } else {
      camera.near = 0.01;
      camera.far = 5000;
    }
    camera.updateProjectionMatrix();
  }

  function render() {
    renderer.render(scene, camera);
  }

  function placeCamera(scale, shift = null) {
    camera.position.copy(TARGET).addScaledVector(VIEW, scale);
    if (shift) camera.position.add(shift);
    camera.lookAt(TARGET);
    controls.target.copy(TARGET);
  }

  function regionMask(name) {
    for (const [key, region] of Object.entries(facade.regions)) region.visible = key === name;
    const mask = renderMask(renderer, scene, camera);
    for (const region of Object.values(facade.regions)) region.visible = true;
    return erodeMask(mask, WIDTH, HEIGHT, ERODE);
  }

  function frameWithout(objects) {
    for (const o of objects) o.visible = false;
    render();
    const rgba = readCanvas(renderer);
    for (const o of objects) o.visible = true;
    return rgba;
  }

  /**
   * For each view distance and region: the fraction of pixels showing the
   * wrong surface, and the fraction that change between two frames with the
   * camera moved by 2 cm.
   */
  function measure() {
    const wasMoving = state.moving;
    stopLoop();
    const saved = { position: camera.position.clone(), target: controls.target.clone() };
    const out = {};
    for (const [view, scale] of Object.entries(VIEWS)) {
      placeCamera(scale);
      const masks = {
        corner: regionMask("corner"),
        parapet: regionMask("parapet"),
        control: regionMask("control"),
        plaque: regionMask("plaque"),
      };
      const frameA = frameWithout([]);
      const noSideWall = frameWithout([facade.sideWall]);
      const noSlab = frameWithout([facade.slab]);
      const noPlaque = frameWithout([facade.plaque]);
      placeCamera(scale, SHIFT);
      const frameB = frameWithout([]);

      out[view] = {
        corner: {
          wrong: changedFraction(frameA, noSideWall, { mask: masks.corner }).fraction,
          flicker: changedFraction(frameA, frameB, { mask: masks.corner }).fraction,
        },
        parapet: {
          wrong: changedFraction(frameA, noSlab, { mask: masks.parapet }).fraction,
          flicker: changedFraction(frameA, frameB, { mask: masks.parapet }).fraction,
        },
        control: {
          flicker: changedFraction(frameA, frameB, { mask: masks.control }).fraction,
        },
        plaque: {
          // Pixels that look different with the plaque removed are pixels
          // where the plaque is visible.
          ...plaqueStats(changedFraction(frameA, noPlaque, { mask: masks.plaque })),
        },
      };
    }
    camera.position.copy(saved.position);
    controls.target.copy(saved.target);
    camera.lookAt(saved.target);
    controls.update();
    render();
    if (wasMoving) startLoop();
    return out;
  }

  function plaqueStats(r) {
    // Far away the plaque is only a few pixels wide and the eroded mask is
    // empty, so there is nothing to measure.
    return { pixels: r.total, visible: r.total ? r.fraction : null };
  }

  function tick(now) {
    // Sway the camera a little so the fighting faces visibly flicker.
    sway.angle = Math.sin((now - t0) / 2500) * 0.05;
    const offset = VIEW.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), sway.angle);
    camera.position.copy(controls.target).add(offset);
    camera.lookAt(controls.target);
    render();
    frameRequest = requestAnimationFrame(tick);
  }

  function startLoop() {
    if (!frameRequest) {
      t0 = performance.now();
      frameRequest = requestAnimationFrame(tick);
    }
  }

  function stopLoop() {
    cancelAnimationFrame(frameRequest);
    frameRequest = 0;
  }

  function setState(patch) {
    Object.assign(state, patch);
    if (!renderer || (state.fix === "logDepth") !== logDepth) makeRenderer();
    applyFix();
    if (!state.moving) {
      stopLoop();
      placeCamera(1);
      controls.update();
      render();
    }
    const result = measure();
    if (state.moving) startLoop();
    return result;
  }

  makeRenderer();
  applyFix();
  placeCamera(1);
  controls.update();

  return {
    state,
    setState,
    measure,
    render,
    startLoop,
    stopLoop,
    get renderer() {
      return renderer;
    },
    get canvas() {
      return canvas;
    },
  };
}
