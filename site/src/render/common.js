// Renderer setup and pixel readback shared by the three demos.
import * as THREE from "three";

// Every demo renders at a fixed size with pixel ratio 1, so the pixel counts
// mean the same thing on every screen. CSS scales the canvas for display.
export const WIDTH = 960;
export const HEIGHT = 540;

/** Layer used for mask renders. Objects on it only are invisible normally. */
export const MASK_LAYER = 1;

/**
 * @param {HTMLCanvasElement} canvas
 * @param {{alpha?: boolean, antialias?: boolean, logarithmicDepthBuffer?: boolean}} [options]
 */
export function createRenderer(canvas, options = {}) {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    alpha: options.alpha ?? false,
    antialias: options.antialias ?? false,
    logarithmicDepthBuffer: options.logarithmicDepthBuffer ?? false,
    // Keeps the last frame readable (and visible in screenshots) after the
    // browser composites it.
    preserveDrawingBuffer: true,
    powerPreference: "high-performance",
  });
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT, false);
  return renderer;
}

/** The GPU string the browser exposes, or the generic one if it hides it. */
export function gpuName(renderer) {
  const gl = renderer.getContext();
  const ext = gl.getExtension("WEBGL_debug_renderer_info");
  return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
}

/** RGBA8 pixels of the canvas (drawing buffer), bottom row first. */
export function readCanvas(renderer) {
  const gl = renderer.getContext();
  const w = gl.drawingBufferWidth;
  const h = gl.drawingBufferHeight;
  const out = new Uint8Array(w * h * 4);
  renderer.setRenderTarget(null);
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
  return out;
}

let maskTarget = null;
const maskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide });

/**
 * Render a mask: 1 where any object on MASK_LAYER covers the pixel, else 0.
 * The caller puts the objects it wants on MASK_LAYER first.
 * @returns {Uint8Array} one entry per pixel, bottom row first
 */
export function renderMask(renderer, scene, camera) {
  if (!maskTarget) maskTarget = new THREE.WebGLRenderTarget(WIDTH, HEIGHT);
  const background = scene.background;
  const override = scene.overrideMaterial;
  const fog = scene.fog;
  const cameraMask = camera.layers.mask;
  const clearColor = renderer.getClearColor(new THREE.Color());
  const clearAlpha = renderer.getClearAlpha();

  scene.background = null;
  scene.overrideMaterial = maskMaterial;
  scene.fog = null;
  camera.layers.set(MASK_LAYER);
  renderer.setClearColor(0x000000, 1);
  renderer.setRenderTarget(maskTarget);
  renderer.clear();
  renderer.render(scene, camera);
  const rgba = new Uint8Array(WIDTH * HEIGHT * 4);
  renderer.readRenderTargetPixels(maskTarget, 0, 0, WIDTH, HEIGHT, rgba);
  renderer.setRenderTarget(null);

  scene.background = background;
  scene.overrideMaterial = override;
  scene.fog = fog;
  camera.layers.mask = cameraMask;
  renderer.setClearColor(clearColor, clearAlpha);

  const mask = new Uint8Array(WIDTH * HEIGHT);
  for (let p = 0; p < mask.length; p++) mask[p] = rgba[p * 4] > 127 ? 1 : 0;
  return mask;
}

/** Put an object and its children on the mask layer as well as layer 0. */
export function addToMask(object) {
  object.traverse((o) => o.layers.enable(MASK_LAYER));
}

/** Remove an object and its children from the mask layer. */
export function removeFromMask(object) {
  object.traverse((o) => o.layers.disable(MASK_LAYER));
}

/** An object that only ever draws into masks. */
export function maskOnly(object) {
  object.traverse((o) => o.layers.set(MASK_LAYER));
  return object;
}

/** Wait for the next animation frame. */
export function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
