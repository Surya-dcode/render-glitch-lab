// Demo 1: one NaN pixel blacks out the frame through bloom.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {
  BlendFunction,
  BloomEffect,
  EffectComposer,
  EffectPass,
  RenderPass,
  SMAAEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import { bisectEffects } from "../lib/bisect.js";
import { blackFraction, compositeOver } from "../lib/pixels.js";
import { HEIGHT, WIDTH, addToMask, createRenderer, readCanvas, renderMask } from "./common.js";
import { NonFiniteScrubEffect, createNanPoint } from "./effects.js";
import { buildHouse } from "./scenes.js";

export const EFFECTS = ["bloom", "smaa", "vignette", "toneMapping"];
export const SKY = [0x9d, 0xb7, 0xcf];
// What sits behind the canvas (see .stage in style.css). three.js r160 always
// creates its WebGL context with an alpha channel, even with `alpha: false`
// (that option only sets the clear alpha), so wherever a pixel's alpha ends
// up 0 the viewer sees this colour instead of the canvas.
export const BEHIND = { black: [0, 0, 0], page: [0xf6, 0xf5, 0xf2] };

const DEFAULT_STATE = {
  cause: "none", // "none" | "normals" | "forced"
  fix: "none", // "none" | "noBloom" | "scrub" | "repair"
  behind: "black", // "black" | "page"
  // Lab option: the blend function of the scrub effect. "src" is the fix;
  // "normal" is the postprocessing default and lets NaN through.
  scrubBlend: "src",
};

export function createNanBloomDemo(stage) {
  const state = { ...DEFAULT_STATE };
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45, WIDTH / HEIGHT, 0.1, 500);
  camera.position.set(9, 4.5, 17);

  scene.add(new THREE.HemisphereLight(0xcfe3ff, 0x8a9a7a, 1.2));
  scene.add(new THREE.AmbientLight(0xffffff, 0.5));
  const sun = new THREE.DirectionalLight(0xfff1dd, 2.0);
  sun.position.set(10, 15, 12);
  scene.add(sun);

  const house = buildHouse();
  scene.add(house.group);
  addToMask(house.house);
  const nanPoint = createNanPoint([3.2, 6.0, 4.6]);
  scene.add(nanPoint);

  scene.background = new THREE.Color(`rgb(${SKY.join(",")})`);

  const canvas = document.createElement("canvas");
  stage.replaceChildren(canvas);
  // An opaque renderer, as most apps create it.
  const renderer = createRenderer(canvas, { alpha: false });
  const controls = new OrbitControls(camera, canvas);
  controls.target.set(0.5, 3, 0);
  controls.update();
  controls.addEventListener("change", () => {
    houseMask = null;
    render();
  });

  let composer = null;
  let composerKey = "";
  let houseMask = null;

  function applyScene() {
    stage.classList.toggle("page-behind", state.behind === "page");
    const broken = state.cause === "normals";
    house.lamp.geometry = broken
      ? state.fix === "repair"
        ? house.lampGeometries.repaired
        : house.lampGeometries.broken
      : house.lampGeometries.good;
    nanPoint.visible = state.cause === "forced";
  }

  function effectsFor(enabled) {
    return {
      bloom: enabled.includes("bloom")
        ? new BloomEffect({
            mipmapBlur: true,
            luminanceThreshold: 1.0,
            luminanceSmoothing: 0.2,
            intensity: 1.4,
            radius: 0.75,
          })
        : null,
      smaa: enabled.includes("smaa") ? new SMAAEffect() : null,
      vignette: enabled.includes("vignette") ? new VignetteEffect({ offset: 0.3, darkness: 0.45 }) : null,
      toneMapping: enabled.includes("toneMapping")
        ? new ToneMappingEffect({ mode: ToneMappingMode.ACES_FILMIC })
        : null,
    };
  }

  function buildComposer(enabled, scrub) {
    composer?.dispose();
    composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    composer.addPass(new RenderPass(scene, camera));
    if (scrub) {
      const blendFunction = state.scrubBlend === "normal" ? BlendFunction.NORMAL : BlendFunction.SRC;
      composer.addPass(new EffectPass(camera, new NonFiniteScrubEffect({ blendFunction })));
    }
    const fx = effectsFor(enabled);
    const main = [fx.bloom, fx.vignette, fx.toneMapping].filter(Boolean);
    if (main.length) composer.addPass(new EffectPass(camera, ...main));
    if (fx.smaa) composer.addPass(new EffectPass(camera, fx.smaa));
  }

  function enabledEffects() {
    return state.fix === "noBloom" ? EFFECTS.filter((e) => e !== "bloom") : [...EFFECTS];
  }

  /** Render with an explicit effect list (used by bisect) or the current state. */
  function render(enabled = enabledEffects()) {
    applyScene();
    const scrub = state.fix === "scrub";
    const key = `${enabled.join(",")}|${scrub}|${state.scrubBlend}`;
    if (key !== composerKey) {
      buildComposer(enabled, scrub);
      composerKey = key;
    }
    composer.render();
  }

  /** What the viewer sees: the canvas composited over what is behind it. */
  function readDisplayed(raw = readCanvas(renderer)) {
    return compositeOver(raw, BEHIND[state.behind]);
  }

  function getHouseMask() {
    if (!houseMask) houseMask = renderMask(renderer, scene, camera);
    return houseMask;
  }

  function measure() {
    render();
    const raw = readCanvas(renderer);
    const rgba = readDisplayed(raw);
    const frame = blackFraction(rgba);
    const onHouse = blackFraction(rgba, { mask: getHouseMask() });
    return {
      frame: frame.fraction,
      house: onHouse.fraction,
      sky: skyBlack(rgba),
      // Pixels that read back as exactly (0, 0, 0, 0).
      zeroed: zeroFraction(raw),
      houseSeeThrough: seeThrough(raw),
    };
  }

  function zeroFraction(raw) {
    let n = 0;
    for (let i = 0; i < raw.length; i += 4) if ((raw[i] | raw[i + 1] | raw[i + 2] | raw[i + 3]) === 0) n++;
    return n / (raw.length / 4);
  }

  /** Share of house pixels the canvas leaves fully transparent. */
  function seeThrough(raw) {
    const mask = getHouseMask();
    let n = 0;
    let clear = 0;
    for (let p = 0; p < mask.length; p++) {
      if (!mask[p]) continue;
      n++;
      if (raw[p * 4 + 3] === 0) clear++;
    }
    return n ? clear / n : 0;
  }

  function skyBlack(rgba) {
    const mask = getHouseMask();
    const inverse = new Uint8Array(mask.length);
    for (let i = 0; i < mask.length; i++) inverse[i] = mask[i] ? 0 : 1;
    return blackFraction(rgba, { mask: inverse }).fraction;
  }

  async function bisect() {
    const result = await bisectEffects(EFFECTS, (enabled) => {
      render(enabled);
      return blackFraction(readDisplayed()).fraction;
    });
    render();
    return result;
  }

  function setState(patch) {
    Object.assign(state, patch);
    houseMask = null;
    return measure();
  }

  function resetView() {
    camera.position.set(9, 4.5, 17);
    controls.target.set(0.5, 3, 0);
    controls.update();
  }

  return {
    state,
    setState,
    measure,
    bisect,
    render: () => render(),
    resetView,
    renderer,
    canvas,
  };
}
