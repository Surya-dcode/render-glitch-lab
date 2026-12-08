// Find which post-processing effect turns a bad frame black.
//
// The method: render the same frame with every effect, then with all of them
// removed, then with one effect removed at a time. An effect whose removal
// brings the image back to the "nothing enabled" result is a culprit. If no
// single removal helps, try each effect on its own, which finds the case
// where two effects each break the frame by themselves.
//
// `measure(enabled)` renders with exactly the listed effects and returns a
// badness number, for example the fraction of black pixels. It can be async.

/**
 * @param {string[]} effects names, in pipeline order
 * @param {(enabled: string[]) => number | Promise<number>} measure
 * @param {{tolerance?: number}} [options] how far above the "none" result
 *   still counts as fixed, in the same unit as `measure`
 */
export async function bisectEffects(effects, measure, { tolerance = 0.01 } = {}) {
  if (!Array.isArray(effects) || effects.length === 0) throw new Error("effects must be a non-empty array");
  if (new Set(effects).size !== effects.length) throw new Error("effect names must be unique");

  const all = await measure([...effects]);
  const none = await measure([]);
  const isFixed = (value) => value <= none + tolerance;

  const removals = [];
  for (const name of effects) {
    const enabled = effects.filter((e) => e !== name);
    const value = await measure(enabled);
    removals.push({ removed: name, enabled, value, fixes: isFixed(value) });
  }
  const broken = !isFixed(all);
  let culprits = broken ? removals.filter((r) => r.fixes).map((r) => r.removed) : [];

  const alone = [];
  if (broken && culprits.length === 0) {
    for (const name of effects) {
      const value = await measure([name]);
      alone.push({ only: name, value, breaks: !isFixed(value) });
    }
    culprits = alone.filter((a) => a.breaks).map((a) => a.only);
  }

  return {
    all,
    none,
    tolerance,
    // False when the frame is already fine with every effect on.
    broken,
    removals,
    alone,
    culprits,
    verdict: verdict(all, isFixed, alone, culprits),
  };
}

function verdict(all, isFixed, alone, culprits) {
  if (isFixed(all)) return "The frame is fine with every effect on.";
  if (culprits.length === 0) return "No effect, removed or alone, explains the bad frame.";
  if (alone.length === 0) {
    const names = culprits.join(", ");
    return culprits.length === 1
      ? `Removing ${names} brings the image back.`
      : `Removing any one of ${names} brings the image back.`;
  }
  return `No single removal helps; each of ${culprits.join(", ")} breaks the frame on its own.`;
}
