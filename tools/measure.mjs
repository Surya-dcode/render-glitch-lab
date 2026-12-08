// Drive the lab page in headless Chrome, record every measurement, save
// screenshots, and write docs/RESULTS.md.
//
//   npm install --no-save playwright-core
//   node tools/measure.mjs                      # Chrome, default GPU
//   node tools/measure.mjs --angle=swiftshader  # software rendering
//   node tools/measure.mjs --no-screenshots --out=-
//
// Uses the installed Google Chrome (channel "chrome"). Pass --chromium to
// use Playwright's own Chromium instead (needs `npx playwright install`).
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { extname, join, normalize, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "site");
const docs = join(root, "docs");

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? true];
  }),
);

let chromium;
try {
  ({ chromium } = await import("playwright-core"));
} catch {
  console.error("playwright-core is not installed. Run: npm install --no-save playwright-core");
  process.exit(2);
}

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png" };
const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  const file = join(site, path.endsWith("/") ? `${path}index.html` : path);
  if (!file.startsWith(site)) {
    res.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = `http://127.0.0.1:${server.address().port}/`;

const launchArgs = [];
if (args.angle) launchArgs.push(`--use-angle=${args.angle}`, "--enable-unsafe-swiftshader");
const browser = await chromium.launch({
  channel: args.chromium ? undefined : "chrome",
  headless: true,
  args: launchArgs,
});
const page = await browser.newPage({ viewport: { width: 1100, height: 900 } });
const problems = [];
page.on("console", (m) => {
  if (m.type() === "error") problems.push(`console error: ${m.text()}`);
});
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));

await page.goto(url, { timeout: 120000 });
await page.waitForFunction(() => document.documentElement.dataset.ready === "true", null, { timeout: 60000 });

const results = await page.evaluate(async () => {
  const { nanBloom, speckle, zfight, gpu } = window.lab;
  const out = { gpu, nanProbe: window.lab.probeNan(), nanBloom: {}, speckle: {}, zfight: {} };

  for (const cause of ["none", "normals", "forced"]) {
    for (const fix of ["none", "noBloom", "scrub", "repair"]) {
      out.nanBloom[`${cause}/${fix}`] = nanBloom.setState({ cause, fix, behind: "black", scrubBlend: "src" });
    }
  }
  out.nanBloom["normals/scrub (NORMAL blend)"] = nanBloom.setState({
    cause: "normals",
    fix: "scrub",
    scrubBlend: "normal",
  });
  out.nanBloom["forced/scrub (NORMAL blend)"] = nanBloom.setState({
    cause: "forced",
    fix: "scrub",
    scrubBlend: "normal",
  });
  nanBloom.setState({ scrubBlend: "src" });
  out.nanBloom["none/none, light page behind"] = nanBloom.setState({ cause: "none", fix: "none", behind: "page" });
  out.nanBloom["normals/none, light page behind"] = nanBloom.setState({
    cause: "normals",
    fix: "none",
    behind: "page",
  });
  nanBloom.setState({ behind: "black", fix: "none", cause: "normals" });
  out.bisectNormals = await nanBloom.bisect();
  nanBloom.setState({ cause: "forced" });
  out.bisectForced = await nanBloom.bisect();

  out.speckle.stats = { ...speckle.stats, repair: speckle.repair };
  for (const path of ["float", "canvas"]) {
    for (const [cause, fix] of [
      ["none", "none"],
      ["normals", "none"],
      ["normals", "repair"],
    ]) {
      speckle.setState({ path, cause, fix });
      out.speckle[`${path}/${cause}/${fix}`] = speckle.sweep();
    }
  }

  for (const fix of ["none", "polygonOffset", "polygonOffsetShared", "nudge", "logDepth", "tightNear"]) {
    out.zfight[fix] = zfight.setState({ fix, moving: false });
  }
  return out;
});

// ---------------------------------------------------------------------------
// Screenshots

// Screenshots are taken of the page, so they show what a viewer sees: the
// canvas as the browser composites it. Reading the WebGL canvas back with
// drawImage would not, because NaN can turn into alpha 0, which an opaque
// canvas displays as black but a PNG stores as transparent.
await page.addStyleTag({
  content: "header, main, footer { max-width: none; } .stage { width: 960px; height: 540px; aspect-ratio: auto; }",
});

async function canvasPng(selector, crop = null, scale = 1) {
  const full = await page.locator(`${selector} .stage`).screenshot();
  if (!crop && scale === 1) return full;
  const dataUrl = await page.evaluate(
    async ({ b64, crop, scale }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = crop ?? { x: 0, y: 0, w: img.width, h: img.height };
      const out = document.createElement("canvas");
      out.width = c.w * scale;
      out.height = c.h * scale;
      const ctx = out.getContext("2d");
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(img, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height);
      return out.toDataURL("image/png");
    },
    { b64: full.toString("base64"), crop, scale },
  );
  return Buffer.from(dataUrl.split(",")[1], "base64");
}

const shots = [];
async function shot(name, selector, setup, arg = null, crop = null, scale = 1) {
  const box = await page.evaluate(setup, arg);
  const png = await canvasPng(selector, typeof crop === "function" ? crop(box) : crop, scale);
  if (!args["no-screenshots"]) {
    await writeFile(join(docs, name), png);
    shots.push(name);
  }
}

await mkdir(docs, { recursive: true });

const nb = (state) => void window.lab.nanBloom.setState(state);
await shot("nan-bloom-clean.png", "#nan-bloom", nb, { cause: "none", fix: "none", behind: "black" });
await shot("nan-bloom-zero-normals.png", "#nan-bloom", nb, { cause: "normals", fix: "none" });
await shot("nan-bloom-scrubbed.png", "#nan-bloom", nb, { cause: "normals", fix: "scrub" });
await shot("nan-bloom-no-bloom.png", "#nan-bloom", nb, { cause: "normals", fix: "noBloom" });
await shot("nan-bloom-page-behind.png", "#nan-bloom", nb, { cause: "normals", fix: "none", behind: "page" });
await page.evaluate(nb, { cause: "none", fix: "none", behind: "black" });

const around = (pad) => (b) => {
  const x = Math.max(0, b.x - pad);
  const y = Math.max(0, b.y - pad);
  return { x, y, w: Math.min(960 - x, b.w + 2 * pad), h: Math.min(540 - y, b.h + 2 * pad) };
};
const chairAt = (state) => {
  window.lab.speckle.setState(state);
  return window.lab.speckle.chairBox();
};
for (const [distance, scale] of [
  [1.5, 1],
  [6, 2],
  [24, 8],
]) {
  for (const fix of ["none", "repair"]) {
    const name = `speckle-${distance}m-${fix === "none" ? "broken" : "repaired"}.png`;
    const state = { path: "float", cause: "normals", fix, distance };
    await shot(name, "#speckle", chairAt, state, distance === 1.5 ? null : around(4), scale);
  }
}
await page.evaluate(chairAt, { path: "float", cause: "normals", fix: "none", distance: 3 });

const zf = (fix) => void window.lab.zfight.setState({ fix, moving: false });
// The part of the facade with the corner, the parapet and the plaque.
const facadeCrop = { x: 500, y: 60, w: 400, h: 400 };
await shot("zfight-none.png", "#zfight", zf, "none", facadeCrop, 2);
await shot("zfight-polygon-offset-copy.png", "#zfight", zf, "polygonOffset", facadeCrop, 2);
await shot("zfight-polygon-offset-shared.png", "#zfight", zf, "polygonOffsetShared", facadeCrop, 2);
await shot("zfight-log-depth.png", "#zfight", zf, "logDepth", facadeCrop, 2);
await shot("zfight-full.png", "#zfight", zf, "none");
await page.evaluate(() => window.lab.zfight.setState({ fix: "none", moving: true }));

await browser.close();
server.close();

// ---------------------------------------------------------------------------
// Report

const pct = (f) =>
  f === null || f === undefined ? "n/a" : f === 0 ? "0%" : f < 0.0001 ? "<0.01%" : `${(f * 100).toFixed(2)}%`;
const lines = [];
const date = new Date().toISOString().slice(0, 10);
lines.push("# Measured results", "");
lines.push(
  `Written by \`node tools/measure.mjs${process.argv
    .slice(2)
    .map((a) => ` ${a}`)
    .join("")}\` on ${date}.`,
  "",
);
lines.push(`GPU: ${results.gpu}`, "");
lines.push('Canvas: 960 x 540, pixel ratio 1. "Black" means all three channels at or below 8 out of 255.', "");

lines.push("## Ways to make NaN in a shader", "");
lines.push("Each expression written to a 1x1 float render target and read back.", "");
lines.push("| Expression | Value |", "|---|---|");
for (const [expr, value] of Object.entries(results.nanProbe)) lines.push(`| \`${expr}\` | ${value} |`);
lines.push("");

lines.push("## 1. NaN through bloom", "");
lines.push("Composer: HalfFloat buffers, bloom with mipmap blur, vignette, ACES tone mapping, SMAA.", "");
lines.push(
  '"Black" is measured on what the viewer sees: the canvas composited over what is behind it (black by default). ' +
    '"(0,0,0,0)" is the share of pixels that read back as exactly that.',
  "",
);
lines.push(
  "| Cause | Fix | Black, frame | Black, house | Black, sky and ground | (0,0,0,0), frame | House fully transparent |",
);
lines.push("|---|---|---:|---:|---:|---:|---:|");
for (const [key, m] of Object.entries(results.nanBloom)) {
  const [cause, fix] = key.split("/");
  lines.push(
    `| ${cause} | ${fix} | ${pct(m.frame)} | ${pct(m.house)} | ${pct(m.sky)} | ${pct(m.zeroed)} | ${pct(m.houseSeeThrough)} |`,
  );
}
lines.push("");
for (const [label, b] of [
  ["zero normals", results.bisectNormals],
  ["forced NaN pixel", results.bisectForced],
]) {
  lines.push(
    `Bisect, ${label}: every effect ${pct(b.all)}, no effects ${pct(b.none)}, ` +
      b.removals.map((r) => `without ${r.removed} ${pct(r.value)}`).join(", ") +
      `. ${b.verdict}`,
    "",
  );
}

lines.push("## 2. Zero-normal speckles by distance", "");
const st = results.speckle.stats;
lines.push(
  `Upholstery mesh: ${st.vertices} vertices, ${st.brokenVertices} with zero normals (piping and buttons). ` +
    `Repair rebuilt ${st.repair.repaired} of ${st.repair.broken}; ${st.repair.unused} are referenced by no triangle ` +
    `(the seam vertex at each sphere pole) and ${st.repair.fallback} needed the fallback normal.`,
  "",
);
lines.push("Black pixels as a share of the chair's pixels.", "");
const distances = results.speckle["float/none/none"].map((r) => r.distance);
lines.push(`| Render path | Normals | ${distances.map((d) => `${d} m`).join(" | ")} |`);
lines.push(`|---|---|${distances.map(() => "---:").join("|")}|`);
for (const [key, rows] of Object.entries(results.speckle)) {
  if (key === "stats") continue;
  const [path, cause, fix] = key.split("/");
  const normals = cause === "none" ? "good" : fix === "repair" ? "repaired" : "zero on trim";
  lines.push(
    `| ${path === "float" ? "half-float, 4x MSAA" : "8-bit canvas, MSAA"} | ${normals} | ${rows.map((r) => pct(r.fraction)).join(" | ")} |`,
  );
}
lines.push("");
lines.push(
  `Chair size on screen: ${results.speckle["float/none/none"].map((r) => `${r.distance} m ${r.chairPixels} px`).join(", ")}.`,
  "",
);

lines.push("## 3. Z-fighting", "");
lines.push(
  'Near view about 22 m from the facade, far view about 55 m. "Wrong": pixels that differ from a render with the losing surface removed. ' +
    '"Flicker": pixels that change between two frames with the camera moved 2 cm. Masks are eroded by 2 px.',
  "",
);
lines.push(
  "| Fix | View | Corner wrong | Corner flicker | Parapet wrong | Parapet flicker | Plain wall flicker | Plaque hidden |",
);
lines.push("|---|---|---:|---:|---:|---:|---:|---:|");
for (const [fix, views] of Object.entries(results.zfight)) {
  for (const [view, r] of Object.entries(views)) {
    const hidden = r.plaque.visible === null ? "n/a" : pct(1 - r.plaque.visible);
    lines.push(
      `| ${fix} | ${view} | ${pct(r.corner.wrong)} | ${pct(r.corner.flicker)} | ${pct(r.parapet.wrong)} | ${pct(r.parapet.flicker)} | ${pct(r.control.flicker)} | ${hidden} |`,
    );
  }
}
lines.push("");
if (shots.length) lines.push(`Screenshots: ${shots.map((s) => `\`docs/${s}\``).join(", ")}.`, "");
if (problems.length) lines.push("## Problems", "", ...problems.map((p) => `- ${p}`), "");

const report = lines.join("\n");
if (args.out === "-") console.log(report);
else await writeFile(args.out ? String(args.out) : join(docs, "RESULTS.md"), report);
console.log(`GPU: ${results.gpu}`);
console.log(problems.length ? `${problems.length} problem(s):\n${problems.join("\n")}` : "No console errors.");
if (args.json) await writeFile(String(args.json), JSON.stringify(results, null, 2));
process.exitCode = problems.length ? 1 : 0;
