// DOM wiring for the three demos. Rendering lives in render/, the pure logic
// in lib/. `window.lab` exposes the demos to tools/measure.mjs.
import { formatPercent } from "./lib/pixels.js";
import { gpuName } from "./render/common.js";
import { createNanBloomDemo } from "./render/nan-bloom.js";
import { probeNanExpressions } from "./render/nan-probe.js";
import { DISTANCES, createSpeckleDemo } from "./render/speckle.js";
import { createZFightDemo } from "./render/zfight.js";

const $ = (root, sel) => root.querySelector(sel);

function radios(section, name, onChange) {
  for (const input of section.querySelectorAll(`input[name="${name}"]`)) {
    input.addEventListener("change", () => input.checked && onChange(input.value));
  }
}

function checkbox(section, name, onChange) {
  const input = $(section, `input[name="${name}"]`);
  input.addEventListener("change", () => onChange(input.checked));
}

function pct(fraction, badAbove = 0.01) {
  const cls = fraction > badAbove ? "bad" : "good";
  return `<strong class="${cls}">${formatPercent(fraction)}</strong>`;
}

function cell(fraction, badAbove = 0.01) {
  const cls = fraction > badAbove ? "bad" : "good";
  return `<td class="${cls}">${formatPercent(fraction)}</td>`;
}

function setupNanBloom() {
  const section = document.getElementById("nan-bloom");
  const demo = createNanBloomDemo($(section, "[data-stage]"));
  const readout = $(section, "[data-readout]");
  const bisectBox = $(section, "[data-bisect]");

  const show = (m) => {
    readout.innerHTML =
      `Black pixels: ${pct(m.frame)} of the frame, ${pct(m.house)} of the house, ` +
      `${pct(m.sky)} of the sky and ground.` +
      ` ${pct(m.zeroed)} of pixels read back as (0, 0, 0, 0); ` +
      `${pct(m.houseSeeThrough)} of the house is fully transparent.`;
  };
  const update = (patch) => {
    bisectBox.hidden = true;
    show(demo.setState(patch));
  };

  radios(section, "nb-cause", (cause) => update({ cause }));
  radios(section, "nb-fix", (fix) => update({ fix }));
  radios(section, "nb-behind", (behind) => update({ behind }));
  $(section, '[data-action="bisect"]').addEventListener("click", async (event) => {
    event.target.disabled = true;
    const r = await demo.bisect();
    event.target.disabled = false;
    const rows = r.removals
      .map((x) => `<tr><td>without ${x.removed}</td>${cell(x.value)}<td>${x.fixes ? "image back" : ""}</td></tr>`)
      .join("");
    const alone = r.alone
      .map((x) => `<tr><td>${x.only} only</td>${cell(x.value)}<td>${x.breaks ? "breaks it" : ""}</td></tr>`)
      .join("");
    bisectBox.innerHTML =
      `<table><tr><th>Render</th><th>Black</th><th></th></tr>` +
      `<tr><td>every effect</td>${cell(r.all)}<td></td></tr>` +
      `<tr><td>no effects</td>${cell(r.none)}<td></td></tr>${rows}${alone}</table>` +
      `<p>${r.verdict}</p>`;
    bisectBox.hidden = false;
    show(demo.measure());
  });

  show(demo.setState({}));
  return demo;
}

function setupSpeckle() {
  const section = document.getElementById("speckle");
  const demo = createSpeckleDemo($(section, "[data-stage]"));
  const readout = $(section, "[data-readout]");
  const sweepBox = $(section, "[data-sweep]");
  const select = $(section, 'select[name="sp-distance"]');
  for (const d of DISTANCES) {
    const option = new Option(`${d} m`, String(d), d === demo.state.distance, d === demo.state.distance);
    select.add(option);
  }

  const show = (m) => {
    readout.innerHTML =
      `Black pixels: ${pct(m.fraction, 0.001)} of the chair (${m.black} of ${m.chairPixels}). ` +
      `${demo.stats.brokenVertices} of ${demo.stats.vertices} vertices have zero normals.`;
  };
  const update = (patch) => show(demo.setState(patch));

  radios(section, "sp-cause", (cause) => update({ cause }));
  radios(section, "sp-fix", (fix) => update({ fix }));
  radios(section, "sp-path", (path) => update({ path }));
  select.addEventListener("change", () => update({ distance: Number(select.value) }));
  $(section, '[data-action="sweep"]').addEventListener("click", () => {
    const rows = demo
      .sweep()
      .map(
        (r) =>
          `<tr><td>${r.distance} m</td><td>${r.chairPixels}</td><td>${r.black}</td>${cell(r.fraction, 0.001)}</tr>`,
      )
      .join("");
    sweepBox.innerHTML = `<table><tr><th>Distance</th><th>Chair pixels</th><th>Black</th><th>Black share</th></tr>${rows}</table>`;
    sweepBox.hidden = false;
  });

  show(demo.setState({}));
  return demo;
}

function setupZFight() {
  const section = document.getElementById("zfight");
  const demo = createZFightDemo($(section, "[data-stage]"));
  const readout = $(section, "[data-readout]");

  const show = (m) => {
    const rows = Object.entries(m)
      .map(
        ([view, r]) =>
          `<tr><td>${view}</td>${cell(r.corner.wrong)}${cell(r.corner.flicker)}` +
          `${cell(r.parapet.wrong)}${cell(r.parapet.flicker)}${cell(r.control.flicker)}` +
          `${r.plaque.visible === null ? "<td>n/a</td>" : cell(1 - r.plaque.visible)}</tr>`,
      )
      .join("");
    readout.innerHTML =
      `<table><tr><th>View</th><th>Corner wrong</th><th>Corner flicker</th>` +
      `<th>Parapet wrong</th><th>Parapet flicker</th><th>Plain wall flicker</th><th>Plaque hidden</th></tr>${rows}</table>`;
  };
  const update = (patch) => show(demo.setState(patch));

  radios(section, "zf-fix", (fix) => update({ fix }));
  checkbox(section, "zf-moving", (moving) => update({ moving }));

  show(demo.setState({}));
  return demo;
}

function main() {
  const probe = document.createElement("canvas").getContext("webgl2");
  if (!probe) {
    const error = document.getElementById("error");
    error.textContent = "This page needs WebGL 2.";
    error.hidden = false;
    return;
  }
  const lab = {};
  lab.nanBloom = setupNanBloom();
  lab.speckle = setupSpeckle();
  lab.zfight = setupZFight();
  lab.gpu = gpuName(lab.nanBloom.renderer);
  lab.probeNan = () => {
    const result = probeNanExpressions(lab.nanBloom.renderer);
    lab.nanBloom.render();
    return result;
  };
  document.getElementById("gpu").textContent = lab.gpu;
  window.lab = lab;
  document.documentElement.dataset.ready = "true";
}

main();
