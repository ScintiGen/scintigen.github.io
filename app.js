// ScintiGen UI: builds a structured report prompt and calls /api/generate.

// Prompt templates mirror the training report format. Findings are generic
// illustrative examples written for this page, not patient reports.
const EXAMS = {
  bone: {
    scan: "whole-body bone scan",
    views: ["anterior", "posterior"],
    procedure: "IV injection of 20 mCi Tc-99m MDP, routine whole-body scanning",
    presets: {
      "Normal": ["Physiologic uptake throughout skeleton, symmetric distribution",
        "No abnormal osseous uptake; normal bone scan results."],
      "Multiple metastases": ["Multiple foci of increased uptake in spine, ribs and pelvis",
        "Findings consistent with widespread osseous metastases."],
      "Degenerative": ["Mild increased uptake in both knees and lower lumbar spine",
        "Degenerative joint changes; no evidence of metastatic disease."],
    },
  },
  i131: {
    scan: "I-131 whole-body scan",
    views: ["anterior", "posterior"],
    procedure: "Oral 150 mCi I-131; post-therapy whole-body scan.",
    presets: {
      "Thyroid bed remnant": ["Iodine uptake in thyroid bed.",
        "Postsurgical thyroid remnant identified."],
      "No remnant": ["Physiologic activity only; no uptake in thyroid bed.",
        "No evidence of residual thyroid tissue or functioning metastases."],
      "Lung metastases": ["Iodine uptake in thyroid bed and diffuse uptake in both lungs.",
        "Thyroid remnant with iodine-avid pulmonary metastases."],
    },
  },
  parathyroid: {
    scan: "Parathyroid scan",
    views: ["early anterior", "late anterior"],
    procedure: "IV 20 mCi Tc-99m sestamibi; anterior; early and delayed.",
    presets: {
      "Normal": ["Symmetric thyroid uptake with normal washout on delayed images.",
        "No scintigraphic evidence of parathyroid adenoma."],
      "Adenoma, left inferior": ["Persistent focal uptake inferior to left thyroid lobe on delayed images.",
        "Suggests parathyroid adenoma (left inferior)."],
    },
  },
  thyroid: {
    scan: "Thyroid scan",
    views: ["anterior"],
    procedure: "IV 5 mCi Tc-99m pertechnetate; anterior planar; 20 min",
    presets: {
      "Normal": ["Normal size thyroid with homogeneous activity.",
        "Normal thyroid scan."],
      "Multinodular goiter": ["Enlarged thyroid with inhomogeneous activity; hypofunctioning nodule in right lower lobe.",
        "Multinodular goiter with cold nodule in right lower lobe."],
      "Graves disease": ["Diffusely enlarged thyroid with homogeneously increased uptake.",
        "Findings consistent with Graves disease."],
    },
  },
  lung: {
    scan: "Lung perfusion scan",
    views: ["anterior", "posterior", "right anterior oblique", "left posterior oblique",
      "right lateral", "left lateral", "right posterior oblique", "left anterior oblique"],
    procedure: "IV 4 mCi Tc-99m MAA; planar perfusion 8 views",
    presets: {
      "Normal": ["Homogeneous perfusion in both lungs.",
        "Normal lung perfusion; pulmonary embolism unlikely."],
      "Segmental defects": ["Multiple segmental perfusion defects in both lower lobes.",
        "High probability for pulmonary embolism."],
      "Non-segmental": ["Non-segmental decreased uptake in left lower lobe.",
        "Not in favor of pulmonary embolism."],
    },
  },
  dmsa: {
    scan: "Tc99m-DMSA Renal Scintigraphy",
    views: ["anterior", "posterior", "right anterior oblique", "left posterior oblique",
      "right lateral", "left lateral", "right posterior oblique", "left anterior oblique"],
    procedure: "IV 4 mCi Tc-99m DMSA",
    presets: {
      "Normal": ["Both kidneys normal in size and position with homogeneous cortical uptake.",
        "Normal DMSA scan; DRF: R 50%, L 50%."],
      "Left cortical scars": ["L kidney small with cortical defects at upper and lower poles.",
        "Reduced function in L kidney with cortical scarring; DRF: R 65%, L 35%."],
    },
  },
};
const EXAM_LABEL = { bone: "Bone (WBBS)", i131: "I-131 WBS", parathyroid: "Parathyroid",
  thyroid: "Thyroid", lung: "Lung perfusion", dmsa: "Renal DMSA" };

const $ = (id) => document.getElementById(id);
const state = { model: "full", mode: "noise" };

// API location: same origin when served by server.py; on GitHub Pages it is
// read from config.json, which the start script updates with the tunnel URL.
let API = "";
const CODE_KEY = "scintigen-access-code";
const getCode = () => localStorage.getItem(CODE_KEY) || "";

async function loadConfig() {
  try {
    const res = await fetch(`config.json?t=${Date.now()}`, { cache: "no-store" });
    if (res.ok) API = ((await res.json()).api || "").replace(/\/$/, "");
  } catch { /* served locally without config.json */ }
}

function showGate(message) {
  $("gateError").hidden = !message;
  $("gateError").textContent = message || "";
  $("codeInput").value = "";
  if (!$("gate").open) $("gate").showModal();
  $("codeInput").focus();
}

async function checkCode(code) {
  const res = await fetch(`${API}/api/verify`, { method: "POST", headers: { "X-Access-Code": code } });
  if (res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return data.detail || "That code is not valid.";
}

function fillSelect(sel, items) {
  sel.innerHTML = "";
  for (const [value, label] of items) sel.add(new Option(label, value));
}

function onExam() {
  const e = EXAMS[$("exam").value];
  fillSelect($("view"), e.views.map((v) => [v, v]));
  fillSelect($("preset"), Object.keys(e.presets).map((k) => [k, k]));
  $("procedure").value = e.procedure;
  onPreset();
}

function onPreset() {
  const [finding, interp] = EXAMS[$("exam").value].presets[$("preset").value];
  $("finding").value = finding;
  $("interpretation").value = interp;
  buildPrompt();
}

function buildPrompt() {
  // Same line layout as the training reports (two-space line endings).
  const e = EXAMS[$("exam").value];
  $("prompt").value =
    `Scan: ${e.scan}  \nView: ${$("view").value}\nProcedure: ${$("procedure").value.trim()}  \n` +
    `Finding: ${$("finding").value.trim()}  \nInterpretation: ${$("interpretation").value.trim()}`;
}

function segmented(id, key, after) {
  $(id).addEventListener("click", (ev) => {
    const b = ev.target.closest("button");
    if (!b) return;
    for (const x of $(id).children) x.classList.toggle("on", x === b);
    state[key] = b.dataset.v;
    after?.();
  });
}

async function refreshStatus() {
  try {
    const s = await (await fetch(`${API}/api/status`, { cache: "no-store" })).json();
    $("offline").hidden = true;
    const loaded = s.loaded ? s.models[s.loaded].label : "no model loaded";
    $("status").textContent = `${s.device} · ${s.busy ? "generating" : loaded}`;
    $("status").className = "status " + (s.busy ? "busy" : "ok");
    for (const b of $("model").children) {
      const m = s.models[b.dataset.v];
      b.disabled = !m.available;
      b.title = `${m.label}, ${m.resolution}×${m.resolution}` + (m.available ? "" : " (weights missing)");
    }
  } catch {
    $("status").textContent = "generator offline";
    $("status").className = "status";
    $("offline").hidden = false;
  }
}

function addRun(meta) {
  $("empty").hidden = true;
  const run = document.createElement("div");
  run.className = "run";
  run.innerHTML = `<div class="run-head"><span class="title"></span><span class="time"></span></div>
    <pre class="run-prompt"></pre><div class="grid"></div>`;
  run.querySelector(".run-prompt").textContent = meta.prompt;
  run.querySelector(".title").innerHTML =
    `<span class="spinner"></span>Generating ${meta.count} image${meta.count > 1 ? "s" : ""}…`;
  $("gallery").prepend(run);
  return run;
}

async function generate(ev) {
  ev.preventDefault();
  const prompt = $("prompt").value.trim();
  const fd = new FormData();
  fd.append("prompt", prompt);
  fd.append("model", state.model);
  fd.append("mode", state.mode);
  fd.append("exam", $("exam").value);
  for (const k of ["steps", "guidance", "seed", "count", "strength"]) fd.append(k, $(k).value);
  if (state.mode === "img2img") {
    const file = $("image").files[0];
    if (!file) { alert("Choose a source scan for image → image."); return; }
    fd.append("image", file);
  }
  const count = Math.min(4, Math.max(1, +$("count").value || 1));
  const run = addRun({ prompt, count });
  $("go").disabled = true;
  const t = setInterval(refreshStatus, 2000);
  try {
    const res = await fetch(`${API}/api/generate`, {
      method: "POST", body: fd, headers: { "X-Access-Code": getCode() },
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      localStorage.removeItem(CODE_KEY);
      showGate("Your access code is no longer valid.");
    }
    if (!res.ok) throw new Error(data.detail || res.statusText);
    const exam = $("exam").value, view = $("view").value.replaceAll(" ", "_");
    run.querySelector(".title").textContent =
      `${EXAM_LABEL[exam]} · ${view.replaceAll("_", " ")} · ${state.model} · ${data.mode}`;
    run.querySelector(".time").textContent = `${data.seconds}s`;
    const grid = run.querySelector(".grid");
    for (const img of data.images) {
      const src = `data:image/png;base64,${img.png}`;
      const name = `scintigen_${exam}_${view}_${state.model}_seed${img.seed}.png`;
      const fig = document.createElement("figure");
      fig.innerHTML = `<img alt="Synthetic ${exam} ${view} scan, seed ${img.seed}">
        <figcaption><span>seed ${img.seed}${img.blank ? ' <span class="warn">· blank output, try another seed</span>' : ""}</span>
        <a>Download full image</a></figcaption>`;
      const img_el = fig.querySelector("img");
      img_el.src = `data:image/png;base64,${img.preview}`;
      img_el.title = "Zoomed to content; click to toggle the full frame";
      img_el.style.cursor = "zoom-out";
      img_el.addEventListener("click", () => {
        const full = img_el.src === src;
        img_el.src = full ? `data:image/png;base64,${img.preview}` : src;
        img_el.style.cursor = full ? "zoom-out" : "zoom-in";
      });
      Object.assign(fig.querySelector("a"), { href: src, download: name });
      grid.append(fig);
    }
  } catch (err) {
    run.classList.add("error");
    const msg = err instanceof TypeError ? "the generator is offline" : err.message;
    run.querySelector(".title").textContent = `Failed: ${msg}`;
  } finally {
    clearInterval(t);
    $("go").disabled = false;
    refreshStatus();
  }
}

fillSelect($("exam"), Object.keys(EXAMS).map((k) => [k, EXAM_LABEL[k]]));
$("exam").addEventListener("change", onExam);
$("preset").addEventListener("change", onPreset);
for (const id of ["view", "procedure", "finding", "interpretation"])
  $(id).addEventListener("input", buildPrompt);
segmented("model", "model");
const DEFAULT_STRENGTH = { noise: 1.0, img2img: 0.5 };
segmented("mode", "mode", () => {
  $("i2i").hidden = state.mode !== "img2img";
  if (state.mode in DEFAULT_STRENGTH) {
    $("strength").value = DEFAULT_STRENGTH[state.mode];
    $("strengthOut").textContent = DEFAULT_STRENGTH[state.mode].toFixed(2);
  }
  $("strengthBox").hidden = state.mode === "text2img";
});
$("strength").addEventListener("input", () => { $("strengthOut").textContent = (+$("strength").value).toFixed(2); });
$("dice").addEventListener("click", () => { $("seed").value = Math.floor(Math.random() * 2 ** 31); });
$("form").addEventListener("submit", generate);
$("gateForm").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const code = $("codeInput").value.trim();
  try {
    const error = await checkCode(code);
    if (error) return showGate(error);
  } catch {
    return showGate("The generator is offline; try again later.");
  }
  localStorage.setItem(CODE_KEY, code);
  $("gate").close();
  $("logout").hidden = false;
});
$("gate").addEventListener("cancel", (ev) => ev.preventDefault());
$("logout").addEventListener("click", () => { localStorage.removeItem(CODE_KEY); showGate(); });

onExam();
(async () => {
  await loadConfig();
  await refreshStatus();
  setInterval(refreshStatus, 15000);
  if (getCode()) $("logout").hidden = false;
  else showGate();
})();
