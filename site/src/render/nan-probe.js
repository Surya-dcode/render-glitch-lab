// Ask the GPU what a few ways of "making NaN" actually produce. Each shader
// writes one value into a 1x1 float render target, which is read back on the
// CPU. The uniform keeps the compiler from seeing the zero at compile time.
import * as THREE from "three";

export const NAN_EXPRESSIONS = {
  "uintBitsToFloat(0x7fc00000u)": "uintBitsToFloat(0x7fc00000u)",
  "0.0 / 0.0 (uniform zero)": "uZero / uZero",
  "normalize(vec3(0.0)).x": "normalize(vec3(uZero)).x",
  "1.0 / 0.0 (uniform zero)": "1.0 / uZero",
};

/**
 * @param {THREE.WebGLRenderer} renderer
 * @returns {Record<string, string>} expression -> value as text ("NaN", "1", ...)
 */
export function probeNanExpressions(renderer) {
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.FloatType });
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const out = {};
  const pixel = new Float32Array(4);
  for (const [label, expr] of Object.entries(NAN_EXPRESSIONS)) {
    const material = new THREE.ShaderMaterial({
      uniforms: { uZero: { value: 0 } },
      vertexShader: "void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: `uniform float uZero; void main() { float v = ${expr}; gl_FragColor = vec4(v, 0.0, 0.0, 1.0); }`,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, 1, 1, pixel);
    renderer.setRenderTarget(null);
    out[label] = String(pixel[0]);
    material.dispose();
  }
  target.dispose();
  return out;
}
