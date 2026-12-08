// The two shaders this lab adds: a scrub effect that removes NaN and Inf
// before bloom, and a material that writes NaN on purpose.
import * as THREE from "three";
import { BlendFunction, Effect } from "postprocessing";

const scrubFragment = /* glsl */ `
  // Largest finite half float. Anything above it would become Inf in a
  // HalfFloat render target anyway.
  #define SCRUB_MAX 65504.0

  float scrubChannel(const in float v) {
    // isnan and isinf can be compiled away under fast math, so also check
    // with a comparison that is false for NaN.
    bool bad = isnan(v) || isinf(v) || !(abs(v) < SCRUB_MAX * 2.0);
    return bad ? 0.0 : clamp(v, -SCRUB_MAX, SCRUB_MAX);
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    outputColor = vec4(
      scrubChannel(inputColor.r),
      scrubChannel(inputColor.g),
      scrubChannel(inputColor.b),
      scrubChannel(inputColor.a)
    );
  }
`;

/**
 * Replaces non-finite colour values with 0, in its own EffectPass before the
 * bloom pass.
 *
 * The blend function matters. postprocessing's default for an effect is
 * NORMAL, which is mix(input, output, opacity). With opacity 1 that is
 * input * 0.0 + output, and NaN * 0.0 is NaN, so the scrub would hand the NaN
 * straight through. SRC returns the effect's output and never reads the input.
 */
export class NonFiniteScrubEffect extends Effect {
  constructor({ blendFunction = BlendFunction.SRC } = {}) {
    super("NonFiniteScrubEffect", scrubFragment, { blendFunction });
  }
}

/**
 * A one-pixel point that writes NaN. uintBitsToFloat(0x7fc00000u) is the
 * IEEE quiet NaN bit pattern. The GLSL ES spec leaves the value of a NaN bit
 * pattern unspecified, but it read back as NaN on every GPU tried here.
 * 0.0 / 0.0 is less reliable: a compiler with fast math may turn it into
 * something else. docs/RESULTS.md lists what each GPU returned.
 */
export function createNanPoint(position) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(position, 3));
  const material = new THREE.ShaderMaterial({
    vertexShader: /* glsl */ `
      void main() {
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = 1.0;
      }
    `,
    fragmentShader: /* glsl */ `
      void main() {
        float n = uintBitsToFloat(0x7fc00000u);
        gl_FragColor = vec4(n, n, n, 1.0);
      }
    `,
  });
  const points = new THREE.Points(geometry, material);
  points.name = "nan-point";
  points.frustumCulled = false;
  return points;
}
