// Demo 2: black speckles from zero normals, worse when zoomed out.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { EffectComposer, EffectPass, RenderPass, ToneMappingEffect, ToneMappingMode } from "postprocessing";
import { blackFraction, maskCount } from "../lib/pixels.js";
import { HEIGHT, WIDTH, addToMask, createRenderer, readCanvas, renderMask } from "./common.js";
import { buildChair } from "./scenes.js";

export const DISTANCES = [1.5, 3, 6, 12, 24];
const TARGET = new THREE.Vector3(0, 0.55, 0);
const DIRECTION = new THREE.Vector3(0.55, 0.42, 1).normalize();

const DEFAULT_STATE = {
  cause: "normals", // "none" | "normals"
  fix: "none", // "none" | "repair"
  // "float": HalfFloat render target with 4x MSAA and a tone mapping pass,
  // the usual post-processing setup. "canvas": straight to the 8-bit canvas
  // with the browser's MSAA.
  path: "float",
  distance: 3,
};

export function createSpeckleDemo(stage) {
  const state = { ...DEFAULT_STATE };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xe9e6e0);
  const camera = new THREE.PerspectiveCamera(35, WIDTH / HEIGHT, 0.05, 200);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b6660, 1.6));
  const key = new THREE.DirectionalLight(0xffffff, 1.8);
  key.position.set(2, 4, 3);
  scene.add(key);

  const chair = buildChair();
  scene.add(chair.group);
  addToMask(chair.group);

  const canvas = document.createElement("canvas");
  stage.replaceChildren(canvas);
  const renderer = createRenderer(canvas, { antialias: true });
  const composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new EffectPass(camera, new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })));

  const controls = new OrbitControls(camera, canvas);
  controls.target.copy(TARGET);
  controls.addEventListener("change", () => render());

  function placeCamera(distance) {
    camera.position.copy(TARGET).addScaledVector(DIRECTION, distance);
    controls.target.copy(TARGET);
    controls.update();
  }

  function applyScene() {
    const g = chair.geometries;
    chair.upholstery.geometry = state.cause === "none" ? g.good : state.fix === "repair" ? g.repaired : g.broken;
  }

  function render() {
    applyScene();
    if (state.path === "float") {
      renderer.toneMapping = THREE.NoToneMapping;
      composer.render();
    } else {
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    }
  }

  /** Black pixels as a fraction of the chair's pixels, at the current view. */
  function measure() {
    render();
    const rgba = readCanvas(renderer);
    const mask = renderMask(renderer, scene, camera);
    render(); // leave the visible frame on the canvas
    const r = blackFraction(rgba, { mask });
    return { chairPixels: maskCount(mask), black: r.black, fraction: r.fraction };
  }

  /** The same measurement at each distance in DISTANCES. */
  function sweep(distances = DISTANCES) {
    const saved = { position: camera.position.clone(), target: controls.target.clone() };
    const rows = distances.map((distance) => {
      placeCamera(distance);
      return { distance, ...measure() };
    });
    camera.position.copy(saved.position);
    controls.target.copy(saved.target);
    controls.update();
    render();
    return rows;
  }

  /** Bounding box of the chair on the canvas, top-left origin, in pixels. */
  function chairBox() {
    const mask = renderMask(renderer, scene, camera);
    render();
    let x0 = WIDTH;
    let y0 = HEIGHT;
    let x1 = -1;
    let y1 = -1;
    for (let p = 0; p < mask.length; p++) {
      if (!mask[p]) continue;
      const x = p % WIDTH;
      const y = HEIGHT - 1 - Math.floor(p / WIDTH);
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
    return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
  }

  function setState(patch) {
    Object.assign(state, patch);
    if ("distance" in patch) placeCamera(state.distance);
    return measure();
  }

  placeCamera(state.distance);

  return {
    state,
    stats: chair.stats,
    repair: chair.geometries.repaired.userData.repair,
    setState,
    measure,
    sweep,
    chairBox,
    render,
    renderer,
    canvas,
  };
}
