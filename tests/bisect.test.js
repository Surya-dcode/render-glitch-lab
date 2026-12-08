import { test } from "node:test";
import assert from "node:assert/strict";
import { bisectEffects } from "../site/src/lib/bisect.js";

const EFFECTS = ["bloom", "smaa", "vignette", "toneMapping"];

// A fake pipeline: `bad` lists effects that each black out the frame when
// enabled (like bloom spreading NaN). The scene itself has a 0.2% speck.
function fakeRenderer(bad, { speck = 0.002 } = {}) {
  const calls = [];
  const measure = async (enabled) => {
    calls.push([...enabled]);
    return enabled.some((e) => bad.includes(e)) ? 0.97 : speck;
  };
  return { measure, calls };
}

test("finds the one effect whose removal brings the image back", async () => {
  const { measure, calls } = fakeRenderer(["bloom"]);
  const r = await bisectEffects(EFFECTS, measure);
  assert.equal(r.broken, true);
  assert.deepEqual(r.culprits, ["bloom"]);
  assert.equal(r.verdict, "Removing bloom brings the image back.");
  assert.equal(r.none, 0.002);
  // all, none, then one removal per effect. No "alone" pass needed.
  assert.equal(calls.length, 2 + EFFECTS.length);
  assert.deepEqual(r.alone, []);
  assert.deepEqual(
    r.removals.map((x) => x.fixes),
    [true, false, false, false],
  );
});

test("two effects that each break the frame are found by the alone pass", async () => {
  const { measure } = fakeRenderer(["bloom", "smaa"]);
  const r = await bisectEffects(EFFECTS, measure);
  assert.equal(
    r.removals.some((x) => x.fixes),
    false,
  );
  assert.deepEqual(r.culprits, ["bloom", "smaa"]);
  assert.match(r.verdict, /No single removal helps; each of bloom, smaa/);
});

test("a frame that is fine with everything on reports nothing", async () => {
  const { measure } = fakeRenderer([]);
  const r = await bisectEffects(EFFECTS, measure);
  assert.equal(r.broken, false);
  assert.deepEqual(r.culprits, []);
  assert.equal(r.verdict, "The frame is fine with every effect on.");
});

test("tolerance decides what counts as fixed", async () => {
  // Removing bloom helps a lot but leaves 3% black.
  const measure = (enabled) => (enabled.includes("bloom") ? 0.9 : enabled.length ? 0.03 : 0.0);
  const strict = await bisectEffects(EFFECTS, measure, { tolerance: 0.01 });
  assert.deepEqual(strict.removals.find((x) => x.removed === "bloom").fixes, false);
  const loose = await bisectEffects(EFFECTS, measure, { tolerance: 0.05 });
  assert.deepEqual(loose.culprits, ["bloom"]);
});

test("works with a synchronous measure and rejects bad input", async () => {
  const r = await bisectEffects(["a", "b"], (enabled) => (enabled.includes("b") ? 1 : 0));
  assert.deepEqual(r.culprits, ["b"]);
  await assert.rejects(() => bisectEffects([], () => 0));
  await assert.rejects(() => bisectEffects(["a", "a"], () => 0));
});
