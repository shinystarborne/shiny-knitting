import { WEIGHTS, familyOf } from "../src/views/yarn-weight";
import { sizesOf, mmLabel, usLabel } from "../src/views/needle-size";
import { trimTrailingSlashes } from "../src/text-scan";

/**
 * Test harness. Loads the real app code in a browser with a fake Tauri IPC
 * layer backed by an in-memory store, so the whole UI can be exercised
 * without a Tauri window.
 *
 * Not part of the app build; used only by tools/harness.
 */

const store = {
  chartPictures: [],
  crochet: [],
  patterns: [],
  sections: [],
  progress: new Map(),
  highlights: new Map(),
  covers: new Map(),
  pins: [],
  pinImages: new Map(),
  bookmarks: [],
  rotations: [],
  aiHistory: new Map(),
  aiSettings: null,
  updateSettings: null,
  apiKey: null,
  // Yarn stash. Photos share the `covers` blob store — yarn and pattern ids
  // never collide (`y…` vs `p…`).
  yarns: [],
  // Needles and hooks. `patternTitle` is not stored; it is joined in on read,
  // as the backend's LEFT JOIN does.
  tools: [],
  // Sets of needles and hooks, as tool_sets: a tool's setId says its set.
  toolSets: [],
  // Projects and what is on them, as the backend's three tables.
  projects: [],
  projectTools: [],
  projectYarns: [],
  // Boards' items, keyed by board: a project's id or an inspiration board's.
  // Pictures and covers share the `covers` blob store, under "board:<id>" and
  // "project:<id>".
  boardItems: [],
  inspirationBoards: [],
  // Shops and the wishlist. A wish's shop and project names are joined in on
  // read, as the backend's LEFT JOINs do.
  shops: [],
  wishes: [],
  // Projects' logs. Photos share the `covers` blob store, under "log:<id>".
  projectLog: [],
  // Gauge swatches. Photos share the `covers` blob store, under "swatch:<id>".
  swatches: [],
  // Colourwork charts, their data stored whole as the backend's one table.
  charts: [],
  // Videos kept to learn from: as the backend's masterclasses.
  masterclasses: [],
  abbreviations: [],
  goals: [],
  // Yarn used, when: as the backend's yarn_usage.
  yarnUsage: [],
  // What a yarn's ball band says, by brand and name: as the backend's yarn_details.
  yarnDetails: [],
  // People and their measurement sets, as the backend's two tables.
  people: [],
  measurementSets: [],
  // Pseudo content hashes of added patterns, for the duplicate rule in
  // add_pattern (see below).
  contentHashes: new Map(),
  // Starts well past the seeded ids (p1…, y1…, l1…, pr1…), so an id made
  // here can never be one the seed already used.
  nextId: 1000,
};

const clone = (v) => JSON.parse(JSON.stringify(v));

/**
 * The picture-in-picture counter as the backend reports it: the counter's own
 * keys (count up, count down, each counter's key and Shift with it), each
 * once, as pip.rs plan_keys numbers them. `window.__pipTaken` (codes) plays
 * another program holding a key; `window.__pipUnknown` (codes) a key Windows
 * can't be asked for.
 */
function pipStatus() {
  const keys = [];
  const unknown = [];
  const odd = window.__pipUnknown ?? [];
  const add = (code, shift, counter, step) => {
    if (!code || keys.some((k) => k.code === code && k.shift === shift)) return;
    if (odd.includes(code)) {
      if (!unknown.includes(code)) unknown.push(code);
      return;
    }
    keys.push({ id: keys.length + 1, code, shift, counter, step });
  };
  const pip = store.pip;
  if (pip?.open) {
    const count = store.countKeys ?? { up: "KeyJ", down: "KeyK" };
    add(count.up, false, "", 1);
    add(count.down, false, "", -1);
    for (const c of scopedCounters(pip.patternId, pip.projectId).filter((x) => x.hotkey)) {
      add(c.hotkey, false, c.id, 1);
      add(c.hotkey, true, c.id, -1);
    }
  }
  const listening = !!pip?.open && !pip.paused;
  const taken = listening ? keys.filter((k) => (window.__pipTaken ?? []).includes(k.code)).map((k) => k.id) : [];
  return { keys, open: !!pip?.open, listening, taken, unknown, patternId: pip?.open ? pip.patternId : "", projectId: pip?.open ? (pip.projectId ?? "") : "" };
}

/** update_project's changes, which syncLinks can refuse part way; see update_project. */
function changeProject(pr, id, input) {
  pr.name = projectName(input);
  if (pr.status === "active" && (input.patternId || null) !== pr.patternId) inProgress(input.patternId);
  if ((input.patternId || null) !== pr.patternId) {
    // As db::update_project: a count without a pattern goes on with the one put on, and back.
    const [from, to] = [pr.patternId || "", input.patternId || ""];
    if (!from || !to) carryCounts(id, from, to);
    const title = store.patterns.find((p) => p.id === input.patternId)?.title;
    logMilestone(id, title ? `Pattern: ${title}` : "No pattern now");
  }
  pr.patternId = input.patternId || null;
  pr.startedAt = input.startedAt ?? pr.startedAt;
  pr.notes = input.notes || "";
  // A finished project's end can be corrected; an active one has none.
  if (!isLive(pr.status) && pr.status !== "planned" && input.finishedAt != null) pr.finishedAt = input.finishedAt;
  if (isLive(pr.status)) syncLinks(id, input);
  if (pr.status === "planned") {
    pr.planWhen = planWhen(input.planWhen);
    pr.planDate = input.planDate ?? null;
    syncLinks(id, { ...input, toolIds: [] });
  }
  return projectOut(pr);
}

/** Strings in the backend's order: Rust compares them byte by byte, not by locale. */
const byCode = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Where download_update "puts" the installer. Nothing is written: it is only
 * the path handed to install_update. As update.rs, it is in the user's own
 * temp folder, not a shared one.
 */
export const FAKE_INSTALLER = "C:\\Users\\knitter\\AppData\\Local\\Temp\\ShinyKnitting-update-setup.exe";

/** As cheatsheets.rs's tidy_region: cut to the page; a sliver or all of it is none. */
function tidyRegion(r) {
  if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) return null;
  const c = (v) => Math.max(0, Math.min(1, v));
  const round = (v) => Math.round(v * 10000) / 10000;
  const x0 = c(r.x), y0 = c(r.y), w = c(r.x + r.w) - x0, h = c(r.y + r.h) - y0;
  if (w < 0.01 || h < 0.01 || (w > 0.999 && h > 0.999)) return null;
  return { x: round(x0), y: round(y0), w: round(w), h: round(h) };
}

/** annotations.rs::clean_title. */
const bookmarkTitle = (raw) => (String(raw ?? "").trim() || "Untitled").slice(0, 120);

// ---------- bulk add fixtures ----------
//
// A test seeds a fake folder tree with window.__seedFolder(path, entries),
// where entries are relative file names using "/" for nesting, and sets
// window.__nextDialogPick to the path the dialog should "return". The
// scan_pattern_folder handler below then mirrors the backend: .pdf/.epub only
// (case-insensitive), recursive, sorted by path. An unseeded path scans as
// empty.
const seededFolders = new Map();
window.__seedFolder = (path, entries) => {
  seededFolders.set(trimTrailingSlashes(String(path)), entries.slice());
};
window.__nextDialogPick = null;

/**
 * A small deterministic string hash, used as a stand-in for the backend's
 * content hash. Note what it hashes: the source PATH, not the file's
 * contents, so the duplicate the stub can detect is same-path-twice. Real
 * content duplicates with different paths are the backend's job and are not
 * reproducible here.
 */
/** The same djb2 over the bytes themselves, for a file added without a path. */
function bytesHash(bytes) {
  let h = 5381;
  for (const b of bytes) h = ((h << 5) + h + b) >>> 0;
  return `${bytes.length}:${h.toString(16)}`;
}

function pseudoHash(text) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) {
    h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
  }
  return h.toString(16);
}

function seed() {
  const now = Date.now();
  const pdfId = "p1";
  const epubId = "p2";
  store.patterns = [
    {
      id: pdfId,
      title: "Featherweight Lace Sock",
      designer: "Jess Leslie",
      filePath: "library/originals/p1.pdf",
      fileName: "sample-pattern.pdf",
      format: "pdf",
      status: "in-progress",
      difficulty: "intermediate",
      needleSize: "4mm",
      yarnWeight: "fingering",
      yarnWeightFamily: "fingering",
      tags: ["lace", "socks"],
      notes: "Note: decrease 2 sts before the heel turn.",
      addedAt: now - 5000,
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    },
    {
      id: epubId,
      title: "Featherweight Lace Sock (EPUB)",
      designer: "Jess Leslie",
      filePath: "library/originals/p2.epub",
      fileName: "sample-pattern.epub",
      format: "epub",
      status: "want-to-knit",
      difficulty: "intermediate",
      needleSize: "4mm",
      yarnWeight: "fingering",
      yarnWeightFamily: "fingering",
      tags: ["lace"],
      notes: "",
      addedAt: now - 1000,
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    },
    {
      id: "p3",
      title: "Long Sock (40 pages)",
      designer: "Long Format",
      filePath: "library/originals/p3.pdf",
      fileName: "long-pattern.pdf",
      format: "pdf",
      status: "in-progress",
      difficulty: "intermediate",
      needleSize: "3mm",
      yarnWeight: "DK",
      yarnWeightFamily: "dk",
      tags: ["socks", "long"],
      notes: "",
      addedAt: now - 2000,
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    },
    {
      // A scan: pages of pure image with no text layer at all. This is the
      // case the AI's image fallback exists for, so it has to be a real
      // text-less PDF rather than a pattern with the text stripped in the stub.
      id: "p4",
      title: "Scanned Shawl (no text layer)",
      designer: "",
      filePath: "library/originals/p4.pdf",
      fileName: "scanned-pattern.pdf",
      format: "pdf",
      status: "want-to-knit",
      difficulty: "",
      needleSize: "",
      yarnWeight: "aran",
      yarnWeightFamily: "aran",
      tags: [],
      notes: "",
      addedAt: now - 3000,
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    },
  ];
  // Enough patterns that the library grid overflows, so the layout checks
  // exercise a pane that genuinely has to scroll.
  //
  // The yarn weights are deliberately varied: named families, a metre figure
  // with no name, an unusual name, and one pattern with none at all, so the
  // filter has something to separate and the "unrecognised" path is exercised.
  const filler = [
    ["Honeycomb Cardigan", "Elizabeth Zimmermann", "4.5mm", "beginner", ["colourwork", "socks"], "aran"],
    ["Cabled Pullover", "Jess Leslie", "5mm", "intermediate", ["cables", "sweater"], "DK"],
    ["Lace Camisole", "Larva", "3mm", "advanced", ["lace", "top"], "lace weight"],
    ["Ribbed Beanie", "Any", "4mm", "easy", ["ribbing", "hat"], "100 m/100g"],
    ["Mossy Socks", "Yarn Sub", "3.5mm", "intermediate", ["colourwork", "socks"], "4-ply worsted"],
    ["Felted Bowl", "Kneed", "6mm", "easy", ["felt", "home"], "super bulky"],
    ["Stebner Vest", "Stebner", "4.5mm", "intermediate", ["vest", "lace"], "75 m/100g"],
    ["Corrugated Purse", "Kneed", "5mm", "advanced", ["knit", "bag"], "hand-dyed local spin"],
    ["Waffle Blanket", "Sample Author", "6mm", "intermediate", ["blanket", "texture"], "chunky"],
    ["Lace Mittens", "Larva", "2.75mm", "advanced", ["lace", "mittens"], "fingering"],
    ["Watch Cap", "Any", "4mm", "easy", ["hat", "ribbing"], ""],
  ];
  for (const [title, designer, needle, difficulty, tags, yarnWeight] of filler) {
    const id = `f${store.patterns.length + 1}`;
    store.patterns.push({
      id,
      title,
      designer,
      filePath: `library/originals/${id}.pdf`,
      fileName: "sample-pattern.pdf",
      format: "pdf",
      status: title === "Waffle Blanket" ? "in-progress" : "want-to-knit",
      difficulty,
      needleSize: needle,
      yarnWeight,
      yarnWeightFamily: yarnFamily(yarnWeight),
      tags,
      notes: "",
      addedAt: now - store.patterns.length * 1000,
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    });
  }

  for (const p of store.patterns) {
    store.progress.set(p.id, {
      patternId: p.id,
      totalRows: 0,
      updatedAt: now,
    });
    store.highlights.set(p.id, {
      patternId: p.id,
      enabled: true,
      offsetY: 0.35,
      thickness: 3,
      width: 0,
      insetX: 24,
      color: "#e5484d",
      opacity: 0.3,
      animate: true,
      animationMs: 260,
    });
  }
  // Counters, seeded to cover the cases worth seeing side by side: one on, one
  // switched off, one on its target, and one that keeps its own total.
  store.annotations = [];
  store.counters = [
    {
      id: "c1",
      patternId: pdfId,
      name: "Lace repeat",
      target: 8,
      current: 0,
      enabled: true,
      excludedFromTotal: false,
      position: 0,
      hotkey: "",
    },
    {
      id: "c2",
      patternId: pdfId,
      name: "Front",
      target: 340,
      current: 0,
      enabled: true,
      excludedFromTotal: false,
      position: 1,
      hotkey: "",
    },
    {
      id: "c3",
      patternId: pdfId,
      name: "Sleeve",
      target: 180,
      current: 0,
      // Off, so the sidebar shows both states at once.
      enabled: false,
      excludedFromTotal: false,
      position: 2,
      hotkey: "",
    },
    {
      id: "c4",
      patternId: pdfId,
      name: "Cast on",
      target: 0,
      current: 0,
      enabled: true,
      excludedFromTotal: true,
      position: 3,
      hotkey: "",
    },
  ];

  // The stash, seeded to cover the cases worth seeing side by side: a yarn
  // bought twice (two dye lots), a partial lot where the weighed grams are
  // less than balls × grams-per-ball, and one with no per-ball figures at
  // all, so the metres line has nothing to derive from. The derived totals
  // are computed on read (see withYarnTotals), as the backend does.
  store.yarns = [
    {
      id: "y1",
      name: "Shetland Sock",
      brand: "Jamieson's",
      colourway: "Peat",
      yarnWeight: "fingering",
      metresPerBall: 400,
      gramsPerBall: 100,
      photoPath: "",
      notes: "For colourwork yokes.",
      addedAt: now - 4000,
      lots: [
        { id: "l1", yarnId: "y1", dyeLot: "L42", balls: 3, gramsLeft: 300, location: "Cedar chest", boughtAt: now - 90 * 86400000 },
        { id: "l2", yarnId: "y1", dyeLot: "L57", balls: 2, gramsLeft: 200, location: "Cedar chest", boughtAt: now - 30 * 86400000 },
      ],
    },
    {
      id: "y2",
      name: "Merino DK",
      brand: "Cascade",
      colourway: "Heather",
      yarnWeight: "DK",
      metresPerBall: 220,
      gramsPerBall: 100,
      photoPath: "",
      notes: "",
      addedAt: now - 3000,
      lots: [
        // A partial lot: four balls bought, 240 g weighed left.
        { id: "l3", yarnId: "y2", dyeLot: "8042", balls: 4, gramsLeft: 240, location: "Under-bed box", boughtAt: null },
      ],
    },
    {
      id: "y3",
      name: "Handspun",
      brand: "",
      colourway: "Natural grey",
      yarnWeight: "handspun",
      metresPerBall: 0,
      gramsPerBall: 0,
      photoPath: "",
      notes: "Gift from Mo; no ball band.",
      addedAt: now - 2000,
      lots: [
        { id: "l4", yarnId: "y3", dyeLot: "", balls: 1, gramsLeft: 87, location: "Basket by the sofa", boughtAt: null },
      ],
    },
  ];

  // Needles and hooks, seeded with one of each state worth seeing: on a
  // project from a pattern, on one without, and free, across kinds that each
  // keep different measurements.
  const tool = (id, fields) => ({
    id,
    kind: "circular",
    sizeMm: 0,
    lengthCm: 0,
    cableCm: 0,
    cableSize: "",
    brand: "",
    material: "",
    notes: "",
    addedAt: now,
    ...fields,
    // As the migration fills it in: the system an interchangeable one's brand says.
    connector: ["tips", "cable"].includes(fields.kind) ? connectorOfBrand(fields.brand) : "",
    adapterTo: "",
  });
  store.tools = [
    tool("t1", { kind: "dpn", sizeMm: 2.5, lengthCm: 20, brand: "HiyaHiya", material: "metal" }),
    tool("t2", { kind: "circular", sizeMm: 4, cableCm: 80, brand: "ChiaoGoo", material: "metal" }),
    tool("t3", { kind: "circular", sizeMm: 4, cableCm: 40, brand: "Addi", material: "bamboo" }),
    tool("t4", { kind: "hook", sizeMm: 5, lengthCm: 15, brand: "Clover", material: "aluminium" }),
    tool("t5", { kind: "tips", sizeMm: 3.5, lengthCm: 13, cableSize: "small", brand: "chiaogoo", material: "metal" }),
    tool("t6", { kind: "cable", cableCm: 60, cableSize: "small", brand: "ChiaoGoo" }),
  ];
  // Two active projects, as the backend's migration would make from needles
  // put on a pattern (t1) and on a project named in words (t2).
  store.projects = [
    { id: "pr1", name: "Featherweight Lace Sock", patternId: pdfId, status: "active", startedAt: now - 86400000 * 3, finishedAt: null, notes: "", createdAt: now - 86400000 * 3 },
    { id: "pr2", name: "Gift hat", patternId: null, status: "active", startedAt: now - 86400000, finishedAt: null, notes: "", createdAt: now - 86400000 },
  ];
  store.projectTools = [
    { projectId: "pr1", toolId: "t1", addedAt: now, releasedAt: null },
    { projectId: "pr2", toolId: "t2", addedAt: now, releasedAt: null },
  ];
  store.projectYarns = [];

  // The seeded projects' logs begin where they did, as the backend's backfill makes them.
  store.projectLog = store.projects.map((pr, i) => ({ id: `lg${i + 1}`, projectId: pr.id, at: pr.startedAt, text: "Started", milestone: true, photoPath: "", seq: i }));

  // Swatches: two in a stash yarn, on a needle from the box and on a size
  // only, one blocked; and one in a yarn not in the stash.
  const swatch = (id, fields) => ({
    id, yarnId: null, yarnText: "", toolId: null, needleMm: 0, stitch: "", sts: 0, rows: 0, stsBlocked: 0, rowsBlocked: 0,
    projectId: null, photoPath: "", notes: "", madeAt: now, addedAt: now, ...fields,
  });
  store.swatches = [
    swatch("sw1", { yarnId: "y1", toolId: "t1", needleMm: 2.5, stitch: "Stockinette", sts: 32, rows: 44, stsBlocked: 30, rowsBlocked: 42, madeAt: now - 86400000 * 20 }),
    swatch("sw2", { yarnId: "y1", needleMm: 3, stitch: "Garter", sts: 28, rows: 52, madeAt: now - 86400000 * 10 }),
    swatch("sw3", { yarnText: "Friend's merino", needleMm: 4, stitch: "Stockinette", sts: 22, rows: 30, madeAt: now - 86400000 * 400 }),
  ];

  // People: a child measured twice, a year apart, with one measurement of
  // her own, and the gift hat knitted for her; and someone not measured yet.
  const year = 365 * 86400000;
  store.people = [
    { id: "pe1", name: "Mo", notes: "Loves green. No mohair: it itches.", extra: ["Thumb length"], addedAt: now - 2 * year },
    { id: "pe2", name: "Anna", notes: "", extra: [], addedAt: now - 1000 },
  ];
  store.measurementSets = [
    { id: "ms1", personId: "pe1", measuredAt: now - year, values: { height: 110, chest: 58, head: 50, foot_length: 17 }, shoeSize: "EU 28" },
    { id: "ms2", personId: "pe1", measuredAt: now - 86400000, values: { height: 116, chest: 60, head: 51, foot_length: 18.5, "x:Thumb length": 4 }, shoeSize: "EU 30" },
    { id: "ms3", personId: "pe2", measuredAt: now - 1000, values: {}, shoeSize: "" },
  ];
  store.projects.find((p) => p.id === "pr2").personId = "pe1";

  // Shops: one with a comment worth searching, one on a subdomain-free site,
  // and one with no web address. The wishlist has one of each kind, one from
  // each state worth seeing: from a shop and for a project, from no shop,
  // and already got.
  store.shops = [
    { id: "s1", name: "Wolle Rödel", url: "https://www.wolle-roedel.com", comment: "Drops is the cheapest here.", tags: ["yarn", "Sale"], addedAt: now - 3000 },
    { id: "s2", name: "Deadstock Yarns", url: "https://deadstock.example.com", tags: ["yarn", "deadstock"], comment: "Great prices on deadstock.\nSlow to ship.", addedAt: now - 2000 },
    { id: "s3", name: "The yarn shop in town", url: "", comment: "Saturday mornings only.", tags: ["needles"], addedAt: now - 1000 },
  ];
  const wish = (id, fields) => ({
    id, kind: "yarn", name: "", brand: "", yarnWeight: "", amount: "", price: "", url: "", shopId: null, projectId: null, notes: "", photoPath: "", gotAt: null, stashedAt: null, addedAt: now, ...fields,
  });
  store.wishes = [
    wish("w1", { name: "Drops Alpaca, light grey mix", amount: "6 balls", price: "€3.95 a ball", url: "https://www.wolle-roedel.com/drops-alpaca", shopId: "s1", projectId: "pr2", addedAt: now - 4000 }),
    wish("w2", { kind: "tool", name: "4 mm circular, 60 cm", notes: "For sleeves", addedAt: now - 3000 }),
    wish("w3", { kind: "pattern", name: "Ankers Summer Shirt", url: "https://example.com/ankers", addedAt: now - 2000 }),
    wish("w4", { name: "Merino leftovers", shopId: "s2", gotAt: now - 86400000 * 5, addedAt: now - 86400000 * 9 }),
  ];
}

// The rules of `tools::clean`, so the harness refuses what the app would.
const TOOL_KINDS = ["straight", "circular", "dpn", "tips", "cable", "hook", "adapter"];
const TOOL_MATERIALS = ["metal", "aluminium", "steel", "copper", "bamboo", "wood", "carbon", "plastic", "other"];
// A known material by its key, whatever its case; anything else as typed.
const toolMaterial = (v) => {
  const typed = String(v || "").split(/\s+/).filter(Boolean).join(" ");
  const aliases = { aluminum: "aluminium", "stainless steel": "steel", "carbon fibre": "carbon", "carbon fiber": "carbon" };
  const lower = aliases[typed.toLowerCase()] ?? typed.toLowerCase();
  return TOOL_MATERIALS.includes(lower) ? lower : typed.slice(0, 40);
};
const CABLE_SIZES = ["mini", "small", "standard", "large"];
function cleanTool(input) {
  const kind = String(input.kind || "").trim().toLowerCase();
  if (!TOOL_KINDS.includes(kind)) throw new Error("Choose what kind of needle or hook this is.");
  const round = (n, places) => Math.round(n * 10 ** places) / 10 ** places;
  const measure = (v, places, max, what, unit) => {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) throw new Error(`The ${what} has to be a number of ${unit}.`);
    if (n > max) throw new Error(`${n} ${unit} is more than any ${what} — is it in the right unit?`);
    return round(n, places);
  };
  const oneOf = (v, allowed, what) => {
    const w = String(v || "").trim().toLowerCase();
    if (w && !allowed.includes(w)) throw new Error(`“${String(v).trim()}” is not a ${what} this knows.`);
    return w;
  };
  let sizeMm = 0;
  if (kind !== "cable" && kind !== "adapter") {
    sizeMm = measure(input.sizeMm, 2, 50, "size", "mm");
    if (sizeMm <= 0) throw new Error("Give the size in millimetres, e.g. 4 or 3.75.");
  }
  const projectId = input.projectId && String(input.projectId).trim() ? String(input.projectId).trim() : null;
  return {
    kind,
    sizeMm,
    lengthCm: ["straight", "dpn", "tips", "hook"].includes(kind) ? measure(input.lengthCm, 1, 200, "length", "cm") : 0,
    cableCm: ["circular", "cable"].includes(kind) ? measure(input.cableCm, 1, 500, "cable length", "cm") : 0,
    cableSize: ["tips", "cable", "adapter"].includes(kind) ? oneOf(input.cableSize, CABLE_SIZES, "cable size") : "",
    // As said, or as the brand says when not.
    connector: ["tips", "cable", "adapter"].includes(kind) ? oneOf(input.connector, CONNECTORS, "connector system") || connectorOfBrand(input.brand) : "",
    adapterTo: kind === "adapter" ? adapterEnd(input) : "",
    brand: String(input.brand || "").trim().slice(0, 80),
    material: toolMaterial(input.material),
    price: cents(input.price),
    projectId,
    notes: String(input.notes || ""),
  };
}
/** As `tools::clean`: an adapter's cable end, another size than its tip end. */
function adapterEnd(input) {
  const to = String(input.adapterTo || "").trim().toLowerCase();
  if (to && !CABLE_SIZES.includes(to)) throw new Error(`“${input.adapterTo}” is not a cable size this knows.`);
  if (to && to === String(input.cableSize || "").trim().toLowerCase()) throw new Error("An adapter joins two sizes: the tip end and cable end must differ.");
  return to;
}
// `models::CONNECTORS`, and `tools::connector_of_brand`.
const CONNECTORS = ["chiaogoo", "knitpro", "addi", "hiyahiya", "lykke"];
function connectorOfBrand(brand) {
  const b = String(brand || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (b.includes("chiaogoo") || b.includes("lotus")) return "chiaogoo";
  if (b.includes("knitpro") || b.includes("knitterspride")) return "knitpro";
  if (b.includes("addi")) return "addi";
  if (b.includes("hiyahiya")) return "hiyahiya";
  if (b.includes("lykke")) return "lykke";
  return "";
}
// The rules of `shopping::clean_shop` and `clean_wish`.
const WISH_KINDS = ["yarn", "tool", "pattern", "other"];
/** `shopping::web_address`: https:// added when missing, anything but http(s) refused. */
function webAddress(value) {
  const typed = String(value || "").trim();
  if (!typed) return "";
  const refuse = () => new Error(`“${typed.slice(0, 60)}” is not a web address. Give one like https://www.drops.com, or drops.com.`);
  if (/[\s\x00-\x1f]/.test(typed) || typed.length > 2000) throw refuse();
  let url;
  if (/^https?:\/\//i.test(typed)) url = typed.replace(/^[a-z]+/i, (m) => m.toLowerCase());
  else if (typed.includes("://") || /^[a-z][a-z0-9+-]*:/i.test(typed)) throw refuse();
  else url = `https://${typed.replace(/^\/+/, "")}`;
  const host = url.split("://")[1].split(/[/?#]/)[0].split("@").pop().split(":")[0];
  if (!host.includes(".")) throw refuse();
  return url;
}
const oneLine = (v, max) => String(v || "").split(/\s+/).filter(Boolean).join(" ").slice(0, max);
function cleanShop(input) {
  const url = webAddress(input.url);
  let name = oneLine(input.name, 120);
  if (!name && url) name = url.split("://")[1].split(/[/?#:]/)[0].toLowerCase().replace(/^www\./, "");
  if (!name) throw new Error("Shop name or web address needed.");
  const tags = [];
  for (const raw of input.tags || []) {
    const tag = oneLine(String(raw).trim().replace(/^#+/, ""), 40);
    if (tag && !tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  return { name, url, comment: String(input.comment || "").trim().slice(0, 4000), tags: tags.slice(0, 30) };
}
function cleanWish(input) {
  const kind = String(input.kind || "").trim().toLowerCase();
  if (!WISH_KINDS.includes(kind)) throw new Error("Choose a type.");
  const name = oneLine(input.name, 200);
  if (!name) throw new Error("Item name needed.");
  const link = (v) => (v && String(v).trim() ? String(v).trim() : null);
  const out = {
    kind,
    name,
    brand: oneLine(input.brand, 80),
    yarnWeight: kind === "yarn" && YARN_FAMILIES.some(([key]) => key === input.yarnWeight) ? input.yarnWeight : "",
    amount: oneLine(input.amount, 80),
    price: oneLine(input.price, 80),
    url: webAddress(input.url),
    shopId: link(input.shopId),
    projectId: link(input.projectId),
    notes: String(input.notes || "").trim().slice(0, 4000),
  };
  if (out.shopId && !store.shops.some((x) => x.id === out.shopId)) throw new Error("This shop no longer exists.");
  if (out.projectId && !store.projects.some((x) => x.id === out.projectId)) throw new Error("This project no longer exists.");
  return out;
}
/** A shop as the backend returns it, with how many wanted things are to be got there. */
function shopOut(sh) {
  return clone({ ...sh, wanted: store.wishes.filter((w) => w.shopId === sh.id && w.gotAt === null).length });
}
/** A wish as the backend returns it, its shop's and project's names joined in. */
function wishOut(w) {
  const sh = store.shops.find((x) => x.id === w.shopId);
  const pr = store.projects.find((x) => x.id === w.projectId);
  return clone({ ...w, shopName: sh?.name ?? "", shopUrl: sh?.url ?? "", projectName: pr?.name ?? "" });
}

/** `db::log_milestone`: something the project did, written into its log. */
function logMilestone(projectId, text, at) {
  store.projectLog.push({ id: `lg${store.nextId++}`, projectId, at: at ?? Date.now(), text, milestone: true, photoPath: "", seq: store.nextId });
}
const logOut = (e) => {
  const { seq: _seq, ...rest } = e;
  return clone(rest);
};

// The rules of `swatches::clean`.
function cleanSwatch(input) {
  const link = (v) => (v && String(v).trim() ? String(v).trim() : null);
  const count = (v, what) => {
    const n = Number(v || 0);
    if (!Number.isFinite(n) || n < 0) throw new Error(`The ${what} have to be a number.`);
    if (n > 150) throw new Error(`${n} ${what} in 10 cm is more than any swatch has — count over 10 cm only.`);
    return Math.round(n * 10) / 10;
  };
  const yarnId = link(input.yarnId);
  const toolId = link(input.toolId);
  const toolSize = toolId ? store.tools.find((t) => t.id === toolId)?.sizeMm : 0;
  const needle = toolSize > 0 ? toolSize : Number(input.needleMm || 0);
  if (!Number.isFinite(needle) || needle < 0 || needle > 50) throw new Error("Needle size in millimetres needed, e.g. 4 or 3.75.");
  if (yarnId && !store.yarns.some((y) => y.id === yarnId)) throw new Error("That yarn is no longer in the stash.");
  if (toolId && !store.tools.some((t) => t.id === toolId)) throw new Error("That needle is no longer in Needles & hooks.");
  const projectId = link(input.projectId);
  if (projectId && !store.projects.some((p) => p.id === projectId)) throw new Error("This project no longer exists.");
  return {
    yarnId,
    yarnText: yarnId ? "" : oneLine(input.yarnText, 120),
    toolId,
    needleMm: Math.round(needle * 100) / 100,
    stitch: oneLine(input.stitch, 60),
    sts: count(input.sts, "stitches"),
    rows: count(input.rows, "rows"),
    stsBlocked: count(input.stsBlocked, "stitches"),
    rowsBlocked: count(input.rowsBlocked, "rows"),
    projectId,
    notes: String(input.notes || "").trim().slice(0, 4000),
    madeAt: input.madeAt > 0 ? input.madeAt : null,
  };
}
/** A swatch as the backend returns it: its yarn's and project's names joined in. */
function swatchOut(s) {
  const yarn = store.yarns.find((y) => y.id === s.yarnId);
  return clone({
    ...s,
    yarnName: yarn ? [yarn.brand, yarn.name].filter(Boolean).join(" ") : s.yarnText,
    yarnColourway: yarn?.colourway ?? "",
    projectName: store.projects.find((p) => p.id === s.projectId)?.name ?? "",
  });
}

// The rules of `people::clean_person` and `clean_set`.
const MEASUREMENT_KEYS = ["height", "chest", "waist", "hips", "neck", "shoulders", "upper_arm", "wrist", "arm_length", "armhole_depth", "back_length", "head", "hand", "foot_length", "foot_around"];
function cleanPerson(input) {
  const name = oneLine(input.name, 120);
  if (!name) throw new Error("Name needed.");
  const extra = [];
  for (const raw of input.extra || []) {
    const e = oneLine(raw, 40);
    if (e && !extra.some((x) => x.toLowerCase() === e.toLowerCase())) extra.push(e);
  }
  return { name, notes: String(input.notes || "").trim().slice(0, 4000), extra: extra.slice(0, 30) };
}
function cleanSet(input, extra) {
  const values = {};
  for (const [key, value] of Object.entries(input.values || {})) {
    const known = MEASUREMENT_KEYS.includes(key) || (key.startsWith("x:") && extra.includes(key.slice(2)));
    if (!known) throw new Error(`“${key}” is not one of their measurements.`);
    if (!Number.isFinite(value) || value < 0) throw new Error("A measurement must be a number of centimetres.");
    if (value > 300) throw new Error(`${value} cm is more than anyone measures — is it in the right unit?`);
    if (value > 0) values[key] = Math.round(value * 100) / 100;
  }
  if (!(input.measuredAt > 0)) throw new Error("Measurement date needed.");
  return { measuredAt: input.measuredAt, values, shoeSize: oneLine(input.shoeSize, 20) };
}
/** A person as the backend returns them: every set, newest first, and their project count. */
function personOut(p) {
  const sets = store.measurementSets
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.personId === p.id)
    .sort((a, b) => b.s.measuredAt - a.s.measuredAt || b.i - a.i)
    .map(({ s }) => s);
  return clone({ ...p, sets, projectCount: store.projects.filter((pr) => pr.personId === p.id).length });
}
function findPerson(id) {
  const p = store.people.find((x) => x.id === id);
  if (!p) throw new Error("This person no longer exists.");
  return p;
}
function setOwner(id) {
  const s = store.measurementSets.find((x) => x.id === id);
  if (!s) throw new Error("Those measurements are no longer there.");
  return s;
}

/** A stored tool as the backend returns it: the active projects it is on joined in, and which tip. */
/** A set with its pieces, smallest first, as db::list_tool_sets gives it. */
function toolSetOut(set) {
  const pieces = store.tools
    .filter((t) => t.setId === set.id)
    .sort((a, b) => a.sizeMm - b.sizeMm || a.kind.localeCompare(b.kind) || a.addedAt - b.addedAt);
  return clone({ ...set, toolIds: pieces.map((t) => t.id) });
}

function toolOut(t) {
  const links = store.projectTools.filter((l) => l.toolId === t.id && ["active", "paused"].includes(store.projects.find((pr) => pr.id === l.projectId)?.status));
  const uses = links.map((l) => ({ projectId: l.projectId, projectName: store.projects.find((x) => x.id === l.projectId)?.name ?? "", tip: l.tip ?? "" }));
  const { projectId: _ignored, ...rest } = t;
  const set = t.setId ? store.toolSets.find((x) => x.id === t.setId) : null;
  return clone({ ...rest, price: t.price ?? null, setId: set ? set.id : null, setName: set ? set.name : "", projectId: uses[0]?.projectId ?? null, projectName: uses[0]?.projectName ?? "", uses });
}

/** As db::place_tip: the whole takes it from every other active project; a tip shares it with one other tip. */
function placeTip(toolId, projectId, tip) {
  if (!tip) {
    placeTool(toolId, projectId);
    for (const l of store.projectTools) if (l.toolId === toolId && l.projectId === projectId) l.tip = "";
    return;
  }
  if (tip !== "one") throw new Error("Interchangeable tips are used either both or one at a time.");
  if (store.tools.find((t) => t.id === toolId)?.kind !== "tips") throw new Error("Only interchangeable tips can be used one at a time.");
  const pr = store.projects.find((x) => x.id === projectId);
  if (!pr) throw new Error("This project no longer exists.");
  if (!isLive(pr.status)) throw new Error("This project is finished or frogged; nothing more can be added.");
  const live = (l) => isLive(store.projects.find((x) => x.id === l.projectId)?.status);
  store.projectTools = store.projectTools.filter((l) => !(l.toolId === toolId && l.projectId !== projectId && !l.tip && live(l)));
  const others = store.projectTools.filter((l) => l.toolId === toolId && l.projectId !== projectId && live(l));
  if (others.length >= 2) throw new Error(`Both its tips are in use already: on ${others.map((l) => store.projects.find((x) => x.id === l.projectId)?.name).join(" and ")}.`);
  const mine = store.projectTools.find((l) => l.toolId === toolId && l.projectId === projectId);
  if (mine) mine.tip = tip;
  else store.projectTools.push({ projectId, toolId, addedAt: Date.now(), releasedAt: null, tip });
}

/** `place_tool`: on an active project (off any other), or free with null. */
/** An inspiration board as the backend sends it: with its card's pictures and colours. */
function inspirationOut(b) {
  const items = store.boardItems.filter((i) => i.boardId === b.id).sort((x, y) => y.createdAt - x.createdAt);
  const pictures = items
    .map((i) =>
      i.kind === "image" && i.hasImage ? { kind: "image", id: i.id }
      : i.kind === "pattern" && store.patterns.find((p) => p.id === i.data.patternId)?.coverPath ? { kind: "pattern", id: i.data.patternId }
      : i.kind === "yarn" && store.yarns.find((y) => y.id === i.data.yarnId)?.photoPath ? { kind: "yarn", id: i.data.yarnId }
      : null,
    )
    .filter(Boolean)
    .slice(0, 4);
  const colours = items.filter((i) => i.kind === "swatch" && i.data.colour).map((i) => i.data.colour).slice(0, 6);
  return clone({ ...b, itemCount: items.length, pictures, colours });
}

function boardName(name) {
  const n = String(name ?? "").trim();
  return n ? n.slice(0, 120) : "Untitled board";
}

/** Something on an inspiration board changed, so it sorts first. */
function touchBoard(id) {
  const b = store.inspirationBoards.find((x) => x.id === id);
  if (b) b.updatedAt = Math.max(Date.now(), b.updatedAt + 1);
}

/** As db::title_key. */
function titleKey(title) {
  let t = title.toLowerCase().replace(/\.(pdf|epub)$/, "");
  const words = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  while (words.length > 1 && (["copy", "kopie", "kopia"].includes(words.at(-1)) || /^\d{1,2}$/.test(words.at(-1)))) words.pop();
  return words.join(" ");
}

/** As db::by_use: each value counted once per pattern, most used first. */
function countedByUse(lists) {
  const counts = new Map();
  for (const list of lists) for (const v of new Set(list)) counts.set(v, (counts.get(v) ?? 0) + 1);
  return [...counts]
    .map(([value, count]) => ({ value, count }))
    .sort((a, b) => b.count - a.count || a.value.toLowerCase().localeCompare(b.value.toLowerCase()));
}

/** As db::tidy_plans: a pattern still there, by its title, or a title typed; no blanks, no repeats. */
function tidyPlans(plans) {
  const out = [];
  for (const plan of plans || []) {
    const pattern = plan.patternId && store.patterns.find((p) => p.id === plan.patternId);
    const typed = String(plan.title || "").split(/\s+/).filter(Boolean).join(" ").slice(0, 200);
    const next = pattern ? { patternId: pattern.id, title: pattern.title } : typed ? { patternId: null, title: typed } : null;
    if (!next) continue;
    const same = (p) => (p.patternId || next.patternId ? p.patternId === next.patternId : p.title.toLowerCase() === next.title.toLowerCase());
    if (!out.some(same) && out.length < 20) out.push(next);
  }
  return out;
}

/** As db::tidy_fibres. */
function tidyFibres(fibres) {
  const out = [];
  for (const f of fibres || []) {
    const name = String(f.name || "").trim().replace(/\s+/g, " ");
    if (!name) continue;
    const percent = Number.isFinite(f.percent) ? Math.round(Math.min(100, Math.max(0, f.percent)) * 10) / 10 : 0;
    const same = out.find((o) => o.name.toLowerCase() === name.toLowerCase());
    if (same) same.percent = Math.min(100, same.percent + percent);
    else out.push({ name, percent });
  }
  return out;
}

/** Active or paused: its needles and yarn are in use. */
function isLive(status) {
  return status === "active" || status === "paused";
}

function inProgress(patternId) {
  const p = patternId && store.patterns.find((x) => x.id === patternId);
  if (p) p.status = "in-progress";
}

function placeTool(toolId, projectId) {
  if (projectId) {
    const pr = store.projects.find((x) => x.id === projectId);
    if (!pr) throw new Error("This project no longer exists.");
    if (!isLive(pr.status)) throw new Error("This project is finished or frogged; nothing more can be added.");
  }
  store.projectTools = store.projectTools.filter(
    (l) => !(l.toolId === toolId && l.projectId !== projectId && ["active", "paused"].includes(store.projects.find((pr) => pr.id === l.projectId)?.status)),
  );
  if (projectId && !store.projectTools.some((l) => l.toolId === toolId && l.projectId === projectId)) {
    store.projectTools.push({ projectId, toolId, addedAt: Date.now(), releasedAt: null });
  }
}

/** A project as the backend returns it: pattern title, tools and yarns joined in. */
/** As db::plan_when: one line, cut short. */
function planWhen(text) {
  return String(text ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 80);
}

/** As masterclasses.rs: a link made whole, a YouTube one known by its video. */
function stubVideo(typedUrl, typedTitle) {
  const typed = String(typedUrl ?? "").trim();
  if (!typed) throw new Error("Video link needed (a YouTube address).");
  let url;
  try {
    url = new URL(typed.includes("://") ? typed : `https://${typed}`);
  } catch {
    throw new Error("That is not a web address.");
  }
  if (!/^https?:$/.test(url.protocol)) throw new Error("A masterclass needs an address starting with http:// or https://.");
  const host = url.host.replace(/^(www|m|music)\./, "");
  const seg = url.pathname.split("/").filter(Boolean);
  let video = host === "youtu.be" ? seg[0] : host === "youtube.com" ? (seg[0] === "watch" ? url.searchParams.get("v") : ["shorts", "live", "embed"].includes(seg[0]) ? seg[1] : null) : null;
  if (video && !/^[\w-]{6,20}$/.test(video)) video = null;
  const id = `mv${store.nextId++}`;
  if (video) {
    const c = document.createElement("canvas");
    c.width = 48;
    c.height = 27;
    const x = c.getContext("2d");
    x.fillStyle = "#c33";
    x.fillRect(0, 0, 48, 27);
    const b64 = c.toDataURL("image/png").split(",")[1];
    store.covers.set(`masterclass:${id}`, Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
  }
  return {
    id,
    masterclassId: "",
    position: 0,
    title: String(typedTitle ?? "").trim() || (video ? `A video, ${video}` : host),
    url: video ? `https://www.youtube.com/watch?v=${video}` : url.toString(),
    videoId: video ?? "",
    channel: video ? "A channel" : "",
    hasThumb: !!video,
    watched: false,
    addedAt: Date.now(),
  };
}
/** Ravelry's patterns, as the stub has them: thirty, three of them named. */
function ravelryPatterns() {
  const named = [
    { id: 1, name: "Riddari", designer: "Védís Jónsdóttir", free: false },
    { id: 2, name: "Afmæli - Anniversary", designer: "Védís Jónsdóttir", free: true },
    { id: 3, name: "Hitchhiker", designer: "Martina Behm", free: false },
  ];
  const more = Array.from({ length: 27 }, (_, i) => ({ id: 100 + i, name: `Lopapeysa no. ${i + 1}`, designer: "A designer", free: i % 3 === 0 }));
  return [...named, ...more].map((p) => ({ ...p, url: `https://www.ravelry.com/patterns/library/${p.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`, photo: "" }));
}
function findMasterclass(id) {
  const m = store.masterclasses.find((x) => x.id === id);
  if (!m) throw new Error("This masterclass no longer exists.");
  return m;
}
/** As masterclasses.rs: a pattern in the library, or none. */
function stubPatternOf(id) {
  const want = String(id ?? "").trim();
  if (want && !store.patterns.some((p) => p.id === want)) throw new Error("That pattern is no longer in the library.");
  return want;
}
function masterclassOut(m) {
  const pattern = store.patterns.find((p) => p.id === m.patternId && !p.removedAt);
  return clone({
    patternId: "",
    ...m,
    patternTitle: pattern ? pattern.title : "",
    parts: m.parts.map((p, i) => ({ ...p, position: i })),
    channel: m.parts.map((p) => p.channel).find(Boolean) ?? "",
    projectCount: store.projects.filter((pr) => pr.masterclassId === m.id).length,
  });
}
function projectOut(pr) {
  const pattern = pr.patternId ? store.patterns.find((x) => x.id === pr.patternId) : null;
  return clone({
    planWhen: "",
    planDate: null,
    planOrder: 0,
    chartId: "",
    chartStart: 1,
    size: "",
    galleryHidden: false,
    gallerySkip: [],
    ...pr,
    patternId: pattern ? pr.patternId : null,
    patternTitle: pattern ? pattern.title : "",
    masterclassId: store.masterclasses.some((m) => m.id === pr.masterclassId) ? pr.masterclassId : "",
    masterclassTitle: store.masterclasses.find((m) => m.id === pr.masterclassId)?.title ?? "",
    coverPath: pr.coverPath || "",
    personId: store.people.some((p) => p.id === pr.personId) ? pr.personId : null,
    personName: store.people.find((p) => p.id === pr.personId)?.name ?? "",
    toolIds: store.projectTools.filter((l) => l.projectId === pr.id).map((l) => l.toolId),
    toolTips: Object.fromEntries(store.projectTools.filter((l) => l.projectId === pr.id && l.tip).map((l) => [l.toolId, l.tip])),
    yarns: store.projectYarns
      .filter((e) => e.projectId === pr.id)
      .map((e) => {
        const yarn = store.yarns.find((y) => y.id === e.yarnId);
        const lot = yarn?.lots.find((l) => l.id === e.lotId);
        return { id: e.id, yarnId: e.yarnId, yarnName: yarn ? yarn.name : "", lotId: e.lotId, dyeLot: lot ? lot.dyeLot : "", leftoverGrams: e.leftoverGrams, plannedGrams: e.plannedGrams ?? null };
      }),
  });
}

/** As db::planned_grams: grams, or null when not said; nothing a project could not take. */
function plannedGrams(g) {
  // NaN and Infinity cross to Rust as JSON null, so they are "not said"; a
  // fraction is no i64, and the app refuses it.
  if (g == null || g === 0 || !Number.isFinite(g)) return null;
  if (!Number.isInteger(g)) throw new Error("The amount for a project must be a number of grams.");
  if (g < 0) throw new Error("The amount for a project must be a number of grams.");
  if (g > 100000) throw new Error(`${g} g is more than a project takes: is it in grams?`);
  return g;
}

/** `sync_links`: an active project's tools and yarns brought to what was sent. */
function syncLinks(id, input) {
  const want = [...new Set((input.toolIds || []).filter(Boolean))];
  store.projectTools = store.projectTools.filter((l) => l.projectId !== id || want.includes(l.toolId));
  for (const toolId of want) {
    const tip = (input.toolTips || {})[toolId] || "";
    const had = store.projectTools.find((l) => l.projectId === id && l.toolId === toolId);
    if (had && (had.tip ?? "") === tip) continue;
    if (!store.tools.some((t) => t.id === toolId)) throw new Error("One of those needles or hooks is no longer there.");
    placeTip(toolId, id, tip);
  }
  const keep = (input.yarns || []).map((y) => y.id).filter(Boolean);
  store.projectYarns = store.projectYarns.filter((e) => e.projectId !== id || keep.includes(e.id));
  for (const y of input.yarns || []) {
    const yarn = store.yarns.find((x) => x.id === y.yarnId);
    if (!yarn) throw new Error("One of those yarns is no longer in the stash.");
    if (y.lotId && !yarn.lots.some((l) => l.id === y.lotId)) throw new Error("This lot belongs to a different yarn.");
    const existing = y.id && store.projectYarns.find((e) => e.id === y.id);
    if (existing) {
      existing.yarnId = y.yarnId;
      existing.lotId = y.lotId ?? null;
      existing.plannedGrams = plannedGrams(y.plannedGrams);
    } else {
      store.projectYarns.push({ id: `py${store.nextId++}`, projectId: id, yarnId: y.yarnId, lotId: y.lotId ?? null, addedAt: Date.now(), releasedAt: null, leftoverGrams: null, plannedGrams: plannedGrams(y.plannedGrams) });
    }
  }
}

function projectName(input) {
  const typed = String(input.name || "").split(/\s+/).filter(Boolean).join(" ");
  if (typed) return typed.slice(0, 120);
  const title = input.patternId ? store.patterns.find((p) => p.id === input.patternId)?.title : "";
  return title && title.trim() ? title : "Untitled project";
}

/**
 * The standard yarn weight table and the reading of a weight, from the same
 * module the yarn form uses, which mirrors `src-tauri/src/yarn.rs`. A copy
 * kept here had drifted from the backend -- other metre bands, 4 ply as
 * worsted -- so there is one now.
 */
const YARN_FAMILIES = WEIGHTS.map((w) => [w.key, w.label, w.min, w.max]);

function yarnFamily(text) {
  return familyOf(String(text || ""));
}

/**
 * The canonical mm sizes of a pattern's free-text needle size, from the same
 * module the sidebar's labels come from, which mirrors
 * `src-tauri/src/needle_size.rs`. The backend stores them in a derived column
 * on write; the stub derives them on read instead, the same place it derives
 * the yarn family, so a corrected size filters under the new key at once.
 */
function needleSizesOf(pattern) {
  return sizesOf(String(pattern.needleSize || ""));
}

/**
 * The image format a byte sequence actually is, by magic number, mirroring
 * `covers.rs::sniff`: [extension, mime], or null for anything that is not a
 * recognised image.
 */
/** As chart_pictures.rs::clean: a known craft, a name of one line. */
function chartPictureInput(input) {
  if (!["knitting", "crochet"].includes(input.craft)) throw new Error("Choose knitting or crochet for the chart.");
  const name = String(input.name ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 120);
  return { name: name || "A chart", craft: input.craft, notes: String(input.notes ?? "").trim().slice(0, 4000) };
}

function sniffImage(bytes) {
  const starts = (sig) => sig.every((v, i) => bytes[i] === v);
  if (starts([0xff, 0xd8, 0xff])) return ["jpg", "image/jpeg"];
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return ["png", "image/png"];
  // "GIF87a" / "GIF89a"
  if (starts([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || starts([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])) {
    return ["gif", "image/gif"];
  }
  // "RIFF"...."WEBP"
  if (bytes.length > 12 && starts([0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
    return ["webp", "image/webp"];
  }
  // "BM"
  if (bytes.length > 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) return ["bmp", "image/bmp"];
  return null;
}

/**
 * Returns fixture bytes as an ArrayBuffer, matching what the real commands
 * send back. They are raw payloads, not JSON arrays of numbers, and the
 * harness has to exercise the same shape or it hides the cost the raw form
 * was introduced to avoid.
 */
async function fetchFixture(name) {
  const res = await fetch(`/fixtures/${name}`);
  if (!res.ok) throw new Error(`fixture ${name} not found (${res.status})`);
  return res.arrayBuffer();
}

/** One counter's new count, held inside its own limits, as the backend does. */
function clampCount(current, delta, target) {
  return target > 0
    ? Math.min(Math.max(current + delta, 0), target)
    : Math.max(current + delta, 0);
}

function newProgress(patternId) {
  return { patternId, totalRows: 0, updatedAt: Date.now() };
}

/**
 * A stored yarn with the derived figures the backend computes on every read:
 * the family, the totals over the lots, and the metres left, which is weighed
 * grams scaled by the ball band — 0 when the per-ball figures are unknown.
 */
/** As YarnLot::is_weighed: said, or else weighed when it gives grams or no balls. */
function isWeighed(lot) {
  return lot.weighed ?? ((lot.gramsLeft || 0) > 0 || !lot.balls);
}

/** As db::bought_grams: as given; else, a lot by weight, the grams it holds as it is written down. */
function boughtGramsOf(lot) {
  if (lot.boughtGrams > 0) return Math.round(lot.boughtGrams);
  return !lot.balls && isWeighed(lot) && lot.gramsLeft > 0 ? lot.gramsLeft : null;
}

/** As YarnLot::grams: weighed, or its balls by the ball band. */
function lotGrams(lot, yarn) {
  return isWeighed(lot) ? lot.gramsLeft || 0 : Math.round((lot.balls || 0) * (yarn.gramsPerBall || 0));
}

/** As db::details_key: one line, trimmed; compared without case. */
function detailsKey(brand, name) {
  const line = (v) => String(v ?? "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
  return `${line(brand)}\u0000${line(name)}`;
}

const NO_DETAILS = { gaugeSts: 0, gaugeRows: 0, needleFrom: 0, needleTo: 0, care: [] };

// As models::CARE_SYMBOLS: the order a label is read.
const CARE_SYMBOLS = [
  "wash-30", "wash-30-gentle", "wash-30-wool", "wash-40", "wash-40-gentle", "wash-60", "hand-wash", "no-wash",
  "no-bleach", "tumble-low", "no-tumble", "dry-flat", "iron-low", "iron-medium", "no-iron", "dry-clean", "no-dry-clean",
];

function yarnDetailsOf(brand, name) {
  const row = store.yarnDetails.find((d) => d.key === detailsKey(brand, name));
  return row ? { gaugeSts: row.gaugeSts, gaugeRows: row.gaugeRows, needleFrom: row.needleFrom, needleTo: row.needleTo, care: [...row.care], price: row.price ?? null, deadstock: !!row.deadstock, perCone: !!row.perCone } : { ...NO_DETAILS, care: [], price: null, deadstock: false, perCone: false };
}

/** As db::set_yarn_details: checked, a range turned the right way, all 0 gone. */
function setYarnDetails(brand, name, d) {
  const ok = (v, max) => Number.isFinite(v) && v >= 0 && v <= max;
  if (!ok(d.gaugeSts || 0, 100) || !ok(d.gaugeRows || 0, 150)) throw new Error("Gauge is stitches and rows per 10 cm: up to 100 stitches and 150 rows.");
  if (!ok(d.needleFrom || 0, 50) || !ok(d.needleTo || 0, 50)) throw new Error("Needle size must be in mm, up to 50.");
  const tenth = (v) => Math.round((v || 0) * 10) / 10;
  const hundredth = (v) => Math.round((v || 0) * 100) / 100;
  let [from, to] = [hundredth(d.needleFrom), hundredth(d.needleTo)];
  if (!from || (to && to < from)) [from, to] = [to, from];
  if (to === from) to = 0;
  const odd = (d.care || []).find((c) => !CARE_SYMBOLS.includes(c));
  if (odd) throw new Error(`“${odd}” is not a care symbol the app knows.`);
  const care = CARE_SYMBOLS.filter((c) => (d.care || []).includes(c));
  const key = detailsKey(brand, name);
  store.yarnDetails = store.yarnDetails.filter((x) => x.key !== key);
  const row = { key, gaugeSts: tenth(d.gaugeSts), gaugeRows: tenth(d.gaugeRows), needleFrom: from, needleTo: to, care, price: cents(d.price), deadstock: !!d.deadstock, perCone: !!d.deadstock && !!d.perCone };
  if (row.gaugeSts || row.gaugeRows || row.needleFrom || row.needleTo || care.length || row.price != null || row.deadstock) store.yarnDetails.push(row);
}

function withYarnTotals(yarn) {
  const out = clone(yarn);
  out.yarnWeightFamily = yarnFamily(yarn.yarnWeight);
  out.lots = out.lots.map((l) => ({ ...l, weighed: isWeighed(l) }));
  out.gramsLeft = out.lots.reduce((n, l) => n + lotGrams(l, out), 0);
  out.ballsTotal = out.lots.reduce((n, l) => n + (l.balls || 0), 0);
  out.metresLeft =
    out.gramsPerBall > 0 && out.metresPerBall > 0
      ? Math.round((out.gramsLeft / out.gramsPerBall) * out.metresPerBall)
      : 0;
  out.lots = out.lots.map((l) => ({ leftover: false, ...l }));
  out.fibres = tidyFibres(out.fibres);
  out.superwash = !!out.superwash;
  out.details = yarnDetailsOf(out.brand, out.name);
  // A linked pattern's title as it is now; a removed one keeps the title it had.
  out.plans = (out.plans || []).map((plan) => {
    const pattern = plan.patternId && store.patterns.find((p) => p.id === plan.patternId);
    return pattern ? { patternId: pattern.id, title: pattern.title } : { patternId: null, title: plan.title };
  });
  const on = store.projectYarns.flatMap((e) => {
    const pr = e.yarnId === yarn.id && store.projects.find((x) => x.id === e.projectId);
    return pr ? [pr] : [];
  });
  out.projects = [...new Set(on.filter((pr) => isLive(pr.status)).map((pr) => pr.name))].sort(byCode);
  out.usedUpAt = out.usedUpAt ?? null;
  out.usedIn = [...new Set(on.filter((pr) => pr.status !== "planned").map((pr) => pr.name))];
  out.plannedIn = [...new Set(on.filter((pr) => pr.status === "planned").sort((a, b) => a.planOrder - b.planOrder).map((pr) => pr.name))];
  return out;
}

function requireCounter(id) {
  const c = store.counters.find((x) => x.id === id);
  if (!c) throw new Error(`no counter with id ${id}`);
  return c;
}

/** Where a row total is kept: the pattern's own, or a project's for that pattern. */
function progressKey(patternId, projectId) {
  return projectId ? `${projectId}|${patternId}` : patternId;
}

/** A counter of this pattern, for this project ("" or null: the pattern's own). */
function inScope(c, patternId, projectId) {
  return c.patternId === patternId && (c.projectId || "") === (projectId || "");
}

function scopedCounters(patternId, projectId) {
  return store.counters.filter((c) => inScope(c, patternId, projectId)).sort((a, b) => a.position - b.position);
}

/** As db::ensure_project_counter: a project's counter, started from the pattern's the first time. */
function ensureProjectCounter(patternId, projectId) {
  if (!projectId || store.progress.has(progressKey(patternId, projectId))) return;
  const project = store.projects.find((p) => p.id === projectId);
  if (!project) throw new Error("This project no longer exists.");
  // Only one on the needles takes the pattern's counts.
  // A project without a pattern starts from nothing.
  const first = !!patternId && isLive(project.status) && ![...store.progress.entries()].some(([k, v]) => k.endsWith(`|${patternId}`) && v.tookCounts);
  for (const c of scopedCounters(patternId, "")) store.counters.push({ ...clone(c), id: `c${store.nextId++}`, projectId, current: first ? c.current : 0 });
  const own = store.progress.get(patternId);
  store.progress.set(progressKey(patternId, projectId), { patternId, totalRows: first && own ? own.totalRows : 0, updatedAt: Date.now(), tookCounts: first });
}

/** As db::carry_counts: a project's count moves from one pattern ("" for none) to another, unless it counts there already. */
function carryCounts(projectId, from, to) {
  const fromKey = progressKey(from, projectId);
  const toKey = progressKey(to, projectId);
  // Counted there: a total or counters; one only looked at has neither, and is replaced.
  const counted = (store.progress.get(toKey)?.totalRows ?? 0) > 0 || store.counters.some((c) => c.patternId === to && c.projectId === projectId);
  if (!projectId || from === to || !store.progress.has(fromKey) || counted) return;
  for (const c of store.counters) if (c.patternId === from && c.projectId === projectId) c.patternId = to;
  store.progress.set(toKey, { ...store.progress.get(fromKey), patternId: to, tookCounts: false });
  store.progress.delete(fromKey);
  if (!to) return;
  const have = scopedCounters(to, projectId).map((c) => c.name);
  let next = scopedCounters(to, projectId).reduce((m, c) => Math.max(m, c.position + 1), 0);
  for (const c of scopedCounters(to, "").filter((c) => !have.includes(c.name))) {
    store.counters.push({ ...clone(c), id: `c${store.nextId++}`, projectId, current: 0, hotkey: "", position: next++ });
  }
}

/** As db::delete_pattern: its projects keep their counts, as projects without a pattern; its own go. */
function dropPatternCounts(id) {
  for (const key of [...store.progress.keys()]) if (key.endsWith(`|${id}`)) carryCounts(key.split("|")[0], id, "");
  store.counters = store.counters.filter((c) => c.patternId !== id);
  for (const key of [...store.progress.keys()]) if (key === id || key.endsWith(`|${id}`)) store.progress.delete(key);
}

function progressOf(patternId, projectId) {
  ensureProjectCounter(patternId, projectId);
  const key = progressKey(patternId, projectId);
  const pr = store.progress.get(key) || newProgress(patternId);
  store.progress.set(key, pr);
  return pr;
}

/** `Decreases::clean`: whole numbers, none of them below 0, and nothing at all without `every`. */
function cleanDecreases(d) {
  const n = (v, max) => Math.min(max, Math.max(0, Math.trunc(Number(v) || 0)));
  const every = n(d?.every, 10000);
  return every ? { every, after: n(d.after, 1000000), times: n(d.times, 10000) } : { every: 0, after: 0, times: 0 };
}

/** The whole counting state, as `count_rows` returns it. */
function outcome(patternId, projectId) {
  const pr = progressOf(patternId, projectId);
  return {
    patternId,
    projectId: projectId || "",
    totalRows: pr.totalRows,
    counters: clone(scopedCounters(patternId, projectId).map((c) => ({ projectId: "", decreases: cleanDecreases(), hidden: false, ...c }))),
  };
}
/** As db::record_use: grams of a yarn used, with the metres they come to by its ball band. */
function recordUse(yarn, project, at, grams, source) {
  // Grams are an i64 in the app: NaN never gets that far.
  if (!Number.isFinite(grams)) throw new Error("Grams used must be a number.");
  const metres = yarn.metresPerBall > 0 && yarn.gramsPerBall > 0 ? Math.round((grams / yarn.gramsPerBall) * yarn.metresPerBall) : 0;
  const name = [yarn.brand, yarn.name].filter(Boolean).join(" ") + (yarn.colourway ? ` (${yarn.colourway})` : "");
  store.yarnUsage.push({ id: `u${store.nextId++}`, yarnId: yarn.id, yarnName: name, projectId: project?.id ?? null, projectName: project?.name ?? "", at, grams, metres, source });
}

// The rules of `charts::clean`: what a chart must be to be stored.
function cleanChart({ name, data }) {
  const d = clone(data);
  const fail = (why) => {
    throw new Error(why);
  };
  if (!["standard", "yoke", "lace"].includes(d.kind)) fail("A chart is a standard one, a round yoke, or lace.");
  if (![d.width, d.height].every((v) => Number.isInteger(v) && v >= 1 && v <= 400)) fail("A chart is 1 to 400 squares each way.");
  if (!d.colours.length || d.colours.length > 36) fail("A chart has 1 to 36 colours.");
  d.colours.forEach((c, i) => {
    if (!/^#[0-9a-f]{6}$/i.test(c.hex.trim())) fail(`“${c.hex}” is not a colour.`);
    c.hex = c.hex.trim().toLowerCase();
    c.name = c.name.split(/\s+/).filter(Boolean).join(" ").slice(0, 40) || `Colour ${i + 1}`;
    // A yarn chosen, as charts.rs keeps it: both its id and its name, or neither.
    c.yarn = String(c.yarn ?? "").trim().slice(0, 120);
    c.yarnId = String(c.yarnId ?? "").trim();
    if (!c.yarn || !c.yarnId) {
      delete c.yarn;
      delete c.yarnId;
    }
    // As charts.rs: a lace chart's colours (or a lace yoke's) are its stitches, each once; another chart's have none.
    if (d.kind === "lace" || (d.kind === "yoke" && d.lace)) {
      c.stitch = String(c.stitch ?? "").trim();
      if (!c.stitch) fail("Each of a lace chart's squares is a stitch.");
    } else if (c.stitch !== "none") delete c.stitch;
  });
  d.lace = d.kind === "yoke" && !!d.lace;
  if ((d.kind === "lace" || d.lace) && new Set(d.colours.map((c) => c.stitch)).size !== d.colours.length) fail("A stitch is in a lace chart's list once.");
  if (d.cells.length !== d.width * d.height) fail("The chart's squares do not match its size.");
  if (![...d.cells].every((ch) => /^[0-9a-z]$/.test(ch) && Number.parseInt(ch, 36) < d.colours.length)) fail("A square is in a colour the chart does not have.");
  if (d.kind !== "yoke") {
    d.sections = [];
    d.repeats = 1;
    d.topDown = false;
  } else {
    d.flat = false;
    if (!d.sections.length) d.sections = [{ row: 0, sts: d.width, cols: [] }];
    // The order and widths of the shaping, as check_shaping refuses them.
    const order = d.topDown ? [...d.sections].reverse() : d.sections;
    if (d.sections[0].row !== 0 || order[0].sts !== d.width) fail("A yoke's shaping starts at its first round, the repeat whole at its widest.");
    for (let i = 1; i < order.length; i++) {
      if (order[i].sts >= order[i - 1].sts || order[i].cols.length !== order[i - 1].sts - order[i].sts) fail("A shaping round's columns do not match its stitches.");
    }
  }
  // As charts.rs: a number of stitches, at most 99; absent is 0 (never).
  d.floatLimit = Math.round(Number(d.floatLimit ?? 0));
  if (!(d.floatLimit >= 0)) fail("The float warning is a number of stitches.");
  d.floatLimit = Math.min(99, d.floatLimit);
  d.notes = d.notes.trim().slice(0, 4000);
  return { name: String(name ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 120) || "Untitled chart", data: d };
}

function findChart(id) {
  const c = store.charts.find((x) => x.id === id);
  if (!c) throw new Error("This chart no longer exists.");
  return c;
}

/** A sitting's end, as db::sitting checks it: a minute to a day long, not in the future. */
function knitSitting(startedAt, seconds) {
  if (!(seconds >= 60 && seconds <= 86400)) throw new Error("A session must be between 1 minute and 24 hours.");
  // A start is an i64 in the app: NaN never gets that far.
  if (!Number.isFinite(startedAt)) throw new Error("A session needs the time it started.");
  const endedAt = startedAt + seconds * 1000;
  if (endedAt > Date.now() + 60000) throw new Error("That time is in the future.");
  return endedAt;
}

/** A price as db::price keeps it: to the cent, null when not said; a wrong one is refused. */
function cents(price) {
  if (price == null) return null;
  if (!Number.isFinite(price) || price < 0 || price > 1000000) throw new Error("A price is a number from 0 up.");
  return Math.round(price * 100) / 100;
}

const handlers = {
  list_patterns: ({ filter }) => {
    // fileMissing as commands::with_file_checked says it; a test sets store's pattern.fileGone.
    let out = store.patterns.map((p) => ({ ...p, fileMissing: !!p.fileGone }));
    if (filter?.search) {
      const t = filter.search.toLowerCase();
      out = out.filter(
        (p) =>
          p.title.toLowerCase().includes(t) ||
          p.designer.toLowerCase().includes(t) ||
          p.notes.toLowerCase().includes(t) ||
          JSON.stringify(p.tags).toLowerCase().includes(t),
      );
    }
    if (filter?.status) out = out.filter((p) => p.status === filter.status);
    if (filter?.difficulty) out = out.filter((p) => p.difficulty === filter.difficulty);
    // Several canonical sizes mean "any of these", matching the EXISTS the
    // real backend builds over the derived sizes.
    if (filter?.needleSizes?.length) {
      out = out.filter((p) => needleSizesOf(p).some((s) => filter.needleSizes.includes(s)));
    }
    if (filter?.designer) out = out.filter((p) => p.designer === filter.designer);
    // Several weights mean "any of these", matching the SQL IN (...) the real
    // backend builds.
    if (filter?.yarnWeight?.length) {
      out = out.filter((p) => filter.yarnWeight.includes(yarnFamily(p.yarnWeight)));
    }
    if (filter?.tags?.length) {
      out = out.filter((p) => filter.tags.every((t) => p.tags.includes(t)));
    }
    // Books by the tag `book`, in any case, as db::list_patterns matches it.
    const isBook = (p) => p.tags.some((t) => t.toLowerCase() === "book");
    if (filter?.book === true) out = out.filter(isBook);
    if (filter?.book === false) out = out.filter((p) => !isBook(p));
    // The sort keys the library view offers, mirroring the ORDER BY the
    // backend builds (db/mod.rs); anything unrecognised is newest first.
    switch (filter?.sort) {
      case "title":
        out.sort((a, b) => a.title.toLowerCase().localeCompare(b.title.toLowerCase()));
        break;
      case "oldest":
        out.sort((a, b) => a.addedAt - b.addedAt);
        break;
      case "lastOpened":
        // DESC NULLS LAST: never-opened patterns sort after opened ones.
        out.sort((a, b) => {
          if (a.lastOpenedAt == null && b.lastOpenedAt == null) return 0;
          if (a.lastOpenedAt == null) return 1;
          if (b.lastOpenedAt == null) return -1;
          return b.lastOpenedAt - a.lastOpenedAt;
        });
        break;
      default:
        out.sort((a, b) => b.addedAt - a.addedAt);
    }
    return clone(out);
  },
  get_pattern: ({ id }) => {
    const p = store.patterns.find((x) => x.id === id) ?? (store.bin ?? []).find((x) => x.id === id);
    // The backend's NotFound serialises as this string; a missing row is an
    // error there, not a null.
    if (!p) throw new Error(`pattern not found: ${id}`);
    return clone({ ...p, fileMissing: !!p.fileGone });
  },
  update_pattern: ({ pattern }) => {
    const i = store.patterns.findIndex((p) => p.id === pattern.id);
    if (i < 0) throw new Error(`pattern not found: ${pattern.id}`);
    // The family is derived on write by the real backend, not sent by the
    // client, so it is re-derived here. Otherwise a corrected weight would
    // keep filtering under the old family.
    const next = clone(pattern);
    next.yarnWeightFamily = yarnFamily(next.yarnWeight);
    store.patterns[i] = next;
    return clone(store.patterns[i]);
  },
  set_pattern_status: ({ id, status }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error(`pattern not found: ${id}`);
    p.status = ["want-to-knit", "in-progress", "finished", "abandoned"].includes(status) ? status : "";
    return clone(p);
  },
  // As db::duplicate_groups: the same file (a seeded `fileHash`), or the same
  // title once a download's "(1)" and punctuation are left out, by the same
  // designer or with one unnamed.
  find_duplicate_patterns: () => {
    const list = [...store.patterns].sort((a, b) => a.addedAt - b.addedAt);
    const parent = list.map((_, i) => i);
    const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    const join = (a, b) => {
      const [ra, rb] = [root(a), root(b)];
      if (ra !== rb) parent[rb] = ra;
    };
    list.forEach((a, i) =>
      list.forEach((b, j) => {
        if (j <= i) return;
        if (a.fileHash && a.fileHash === b.fileHash) join(i, j);
        const [da, db] = [a.designer.trim().toLowerCase(), b.designer.trim().toLowerCase()];
        if (titleKey(a.title) && titleKey(a.title) === titleKey(b.title) && (!da || !db || da === db)) join(i, j);
      }),
    );
    const groups = new Map();
    list.forEach((p, i) => groups.set(root(i), [...(groups.get(root(i)) ?? []), p]));
    return [...groups.values()]
      .filter((g) => g.length > 1)
      .map((g) => {
        const entries = g.map((p) => ({
          pattern: clone(p),
          projects: store.projects.filter((pr) => pr.patternId === p.id).length,
          marks: store.pins.filter((x) => x.patternId === p.id).length + store.bookmarks.filter((x) => x.patternId === p.id).length,
          rows: 0,
          fileSize: 1000 + p.title.length,
        }));
        const best = [...entries].sort((a, b) => b.projects - a.projects || b.marks - a.marks)[0];
        return { exact: !!g[0].fileHash && g.every((p) => p.fileHash === g[0].fileHash), keep: best.pattern.id, patterns: entries };
      });
  },
  merge_duplicate_patterns: ({ keep, remove }) => {
    const kept = store.patterns.find((p) => p.id === keep);
    if (!kept) throw new Error(`pattern not found: ${keep}`);
    for (const id of remove.filter((r) => r !== keep)) {
      const copy = store.patterns.find((p) => p.id === id);
      if (!copy) throw new Error(`pattern not found: ${id}`);
      for (const pr of store.projects) if (pr.patternId === id) pr.patternId = keep;
      for (const item of store.boardItems) if (item.kind === "pattern" && item.data.patternId === id) item.data.patternId = keep;
      for (const t of copy.tags) if (!kept.tags.some((k) => k.toLowerCase() === t.toLowerCase())) kept.tags.push(t);
      if (!kept.status) kept.status = copy.status;
      if (copy.notes.trim() && !kept.notes.includes(copy.notes.trim())) kept.notes = kept.notes.trim() ? `${kept.notes.trimEnd()}\n\n${copy.notes.trim()}` : copy.notes.trim();
      for (const f of ["designer", "difficulty", "needleSize", "yarnWeight"]) if (!kept[f].trim()) kept[f] = copy[f];
      kept.price ??= copy.price ?? null;
      kept.sizeIndex ??= copy.sizeIndex ?? null;
      store.patterns = store.patterns.filter((p) => p.id !== id);
      store.covers.delete(id);
    }
    return clone(kept);
  },
  // The Bin, kept apart from store.patterns so every listing leaves it out,
  // as the backend's removed_at IS NULL does.
  // As commands::replace_pattern_file: a file of the pattern's own kind, copied in.
  replace_pattern_file: ({ id, sourcePath }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error("That pattern is no longer in the library.");
    const ext = String(sourcePath).split(".").pop().toLowerCase();
    if (ext !== p.format) throw new Error(`That is not a ${p.format.toUpperCase()}: this pattern is one.`);
    p.fileGone = false;
    return clone({ ...p, fileMissing: false });
  },
  remove_pattern: ({ id }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error(`pattern not found: ${id}`);
    store.patterns = store.patterns.filter((x) => x.id !== id);
    p.removedAt = Date.now();
    (store.bin ??= []).push(p);
    return clone(p);
  },
  restore_pattern: ({ id }) => {
    const p = (store.bin ?? []).find((x) => x.id === id);
    if (!p) throw new Error("That pattern is no longer in the Bin.");
    store.bin = store.bin.filter((x) => x.id !== id);
    p.removedAt = null;
    store.patterns.push(p);
    return clone(p);
  },
  list_removed_patterns: () => clone([...(store.bin ?? [])].sort((a, b) => b.removedAt - a.removedAt)),
  empty_bin: () => {
    for (const p of store.bin ?? []) {
      dropPatternCounts(p.id);
      for (const pr of store.projects) if (pr.patternId === p.id) pr.patternId = null;
    }
    store.bin = [];
  },
  delete_pattern: ({ id }) => {
    store.bin = (store.bin ?? []).filter((p) => p.id !== id);
    store.patterns = store.patterns.filter((p) => p.id !== id);
    dropPatternCounts(id);
    // ON DELETE SET NULL: its projects stay, without a pattern.
    for (const pr of store.projects) if (pr.patternId === id) pr.patternId = null;
  },
  get_facets: () => ({
    designers: [...new Set(store.patterns.map((p) => p.designer).filter(Boolean))].sort(byCode),
    needleSizes: (() => {
      // Each derived size counted once per pattern that uses it (sizesOf
      // already dedupes within a pattern), smallest first, with the labels
      // travelling with the facet as the backend's NeedleSizeFacet does.
      const counts = new Map();
      for (const p of store.patterns) {
        for (const key of needleSizesOf(p)) counts.set(key, (counts.get(key) ?? 0) + 1);
      }
      return [...counts]
        .map(([key, count]) => ({ key, mm: mmLabel(key), us: usLabel(key), count }))
        .sort((a, b) => Number.parseFloat(a.key) - Number.parseFloat(b.key));
    })(),
    // Every family is listed whether or not it is used, in table order, so the
    // sidebar reads the same way it does in the real app.
    yarnWeights: YARN_FAMILIES.map(([key, label]) => ({
      key,
      label,
      count: store.patterns.filter((p) => yarnFamily(p.yarnWeight) === key).length,
    })),
    tags: [...new Set(store.patterns.flatMap((p) => p.tags))].sort(byCode),
    designerCounts: countedByUse(store.patterns.map((p) => p.designer).filter(Boolean).map((d) => [d])),
    tagCounts: countedByUse(store.patterns.map((p) => p.tags)),
  }),
  save_zoom: ({ id, zoom }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (p) p.zoom = Math.min(4, Math.max(0.4, Number.isFinite(zoom) ? zoom : 1));
  },
  save_position: ({ id, page, scroll }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (p) {
      // touch_pattern records the open as well as the position, which is what
      // the "recently read" sort reads.
      p.lastOpenedAt = Date.now();
      p.lastPage = page;
      p.lastScroll = scroll;
    }
  },
  read_file: async ({ id }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error("not found");
    if (p.fileName === "long-pattern.pdf") return fetchFixture("long-pattern.pdf");
    if (p.fileName === "scanned-pattern.pdf") return fetchFixture("scanned-pattern.pdf");
    if (p.fileName === "sized-pattern.pdf") return fetchFixture("sized-pattern.pdf");
    if (p.fileName === "wide-sizes.pdf") return fetchFixture("wide-sizes.pdf");
    if (p.fileName === "book-length.pdf") return fetchFixture("book-length.pdf");
    if (p.fileName === "links-pattern.pdf") return fetchFixture("links-pattern.pdf");
    return fetchFixture(p.format === "epub" ? "sample-pattern.epub" : "sample-pattern.pdf");
  },
  // ---------- counters ----------
  //
  // The clamping and the "total always counts" rule live in the Rust data
  // layer, so the stub reimplements them rather than faking the result. A stub
  // that returned the wrong numbers would let the counting rules drift
  // untested on the frontend side.
  // The real `list_counters` returns a plain array; only the counting commands
  // return the whole outcome.
  list_counters: ({ patternId, projectId }) => {
    ensureProjectCounter(patternId, projectId);
    return clone(scopedCounters(patternId, projectId).map((c) => ({ projectId: "", decreases: cleanDecreases(), hidden: false, ...c })));
  },
  add_counter: ({ patternId, projectId, input }) => {
    ensureProjectCounter(patternId, projectId);
    const c = {
      id: `c${store.nextId++}`,
      patternId,
      projectId: projectId || "",
      name: input.name,
      target: input.target,
      current: 0,
      enabled: input.enabled,
      excludedFromTotal: input.excludedFromTotal,
      position: scopedCounters(patternId, projectId).length,
      hotkey: "",
      decreases: cleanDecreases(input.decreases),
    };
    store.counters.push(c);
    return clone(c);
  },
  set_counter_key: ({ id, hotkey }) => {
    requireCounter(id).hotkey = String(hotkey ?? "").trim();
  },
  // Mirrors commands.rs: J and K by default, and two different keys required.
  get_count_keys: () => clone(store.countKeys ?? { up: "KeyJ", down: "KeyK" }),
  save_count_keys: ({ keys }) => {
    if (!keys.up?.trim() || !keys.down?.trim() || keys.up === keys.down) {
      throw new Error("Count up and count down need two different keys.");
    }
    store.countKeys = { up: keys.up, down: keys.down };
    return clone(store.countKeys);
  },
  // The picture-in-picture counter: no window here, only what was asked for.
  // `relistens` counts the times its keys were taken anew.
  open_counter_pip: ({ patternId, projectId, bounds }) => {
    // A project without a pattern counts with an empty pattern.
    if (patternId ? !store.patterns.some((p) => p.id === patternId) : !projectId) throw new Error("That counter no longer exists.");
    store.pip = { open: true, paused: false, patternId, projectId: projectId ?? null, bounds: bounds ?? null, relistens: 0 };
    return pipStatus();
  },
  close_counter_pip: () => {
    store.pip = { ...(store.pip ?? {}), open: false };
  },
  pip_status: () => pipStatus(),
  set_pip_listening: ({ on }) => {
    if (store.pip) store.pip.paused = !on;
    return pipStatus();
  },
  pip_keys_changed: () => {
    if (store.pip?.open && !store.pip.paused) store.pip.relistens = (store.pip.relistens ?? 0) + 1;
    return pipStatus();
  },
  // How the sidebar spells the needle sizes: an app_settings-backed pair, as
  // get_count_keys/save_count_keys above, defaulting to both systems.
  get_needle_size_display: () => store.needleSizeDisplay ?? "both",
  save_needle_size_display: ({ display }) => {
    store.needleSizeDisplay = display;
  },
  get_hidden_tabs: () => [...(store.hiddenTabs ?? [])],
  save_hidden_tabs: ({ tabs }) => {
    const order = ["patterns", "projects", "people", "calculators", "charts", "cheatsheets", "masterclasses", "ravelry", "inspiration", "stash", "tools", "wishlist", "shops"];
    const kept = order.filter((t) => tabs.includes(t));
    if (kept.length === order.length) throw new Error("At least one tab must stay visible.");
    store.hiddenTabs = kept;
    return [...kept];
  },
  update_counter: ({ id, name, target, excludedFromTotal, decreases }) => {
    const c = requireCounter(id);
    Object.assign(c, { name, target, excludedFromTotal, decreases: cleanDecreases(decreases) });
  },
  // As db::duplicate_counter: after the one it is a copy of, from 0, off, without its key.
  duplicate_counter: ({ id }) => {
    const c = requireCounter(id);
    const same = scopedCounters(c.patternId, c.projectId);
    const [, base, n] = /^(.*?)(?: (\d+))?$/.exec(c.name);
    let next = n && base ? Number(n) + 1 : 2;
    const stem = n && base ? base : c.name;
    while (same.some((x) => x.name === `${stem} ${next}`)) next++;
    for (const x of same) if (x.position > c.position) x.position++;
    const copy = { ...clone(c), id: `c${store.nextId++}`, name: `${stem} ${next}`, current: 0, enabled: false, hotkey: "", hidden: false, position: c.position + 1 };
    store.counters.push(copy);
    return clone(copy);
  },
  // As db::move_counter: before another of the same ones, or last.
  move_counter: ({ id, before }) => {
    const c = requireCounter(id);
    const order = scopedCounters(c.patternId, c.projectId).filter((x) => x !== c);
    const at = before == null ? order.length : order.findIndex((x) => x.id === before);
    if (at < 0) throw new Error(`No counter with id ${before}.`);
    order.splice(at, 0, c);
    order.forEach((x, i) => (x.position = i));
  },
  set_counter_hidden: ({ id, hidden }) => {
    requireCounter(id).hidden = hidden;
  },
  set_counter_enabled: ({ patternId, projectId, id, enabled }) => {
    const c = requireCounter(id);
    if (!inScope(c, patternId, projectId)) throw new Error(`No counter with id ${id}.`);
    c.enabled = enabled;
    return outcome(patternId, projectId);
  },
  count_rows: ({ patternId, projectId, delta }) => {
    const pr = progressOf(patternId, projectId);
    // The total always moves, whatever any counter does.
    pr.totalRows = Math.max(0, pr.totalRows + delta);
    for (const c of scopedCounters(patternId, projectId)) {
      if (!c.enabled) continue;
      c.current = clampCount(c.current, delta, c.target);
    }
    return outcome(patternId, projectId);
  },
  count_counter: ({ id, delta }) => {
    const c = requireCounter(id);
    const pr = progressOf(c.patternId, c.projectId);
    const next = clampCount(c.current, delta, c.target);
    const applied = next - c.current;
    c.current = next;
    if (!c.excludedFromTotal) pr.totalRows = Math.max(0, pr.totalRows + applied);
    return outcome(c.patternId, c.projectId);
  },
  reset_counter: ({ id }) => {
    requireCounter(id).current = 0;
  },
  delete_counter: ({ id }) => {
    store.counters = store.counters.filter((c) => c.id !== id);
  },
  get_progress: ({ patternId, projectId }) => clone(progressOf(patternId, projectId)),
  set_total_rows: ({ patternId, projectId, total }) => {
    // The app takes an i64: anything else (NaN, a fraction) never reaches it.
    if (!Number.isInteger(total)) throw new Error("The row total must be a whole number.");
    const pr = progressOf(patternId, projectId);
    pr.totalRows = Math.max(0, total);
    return clone(pr);
  },
  // ---------- opening outside the app ----------
  //
  // Recorded rather than opened, so a test can see what would have been.
  // ---------- Ravelry ----------
  //
  // As ravelry.rs, with a Ravelry of its own: signing in is allowed
  // unless window.__ravelryRefuse is set (as if the knitter said no in the
  // browser); a search finds by name or designer among a few patterns,
  // twenty-four to a page, the free ones alone when asked.
  ravelry_account: () => ({ available: true, connected: !!store.ravelryKey, username: store.ravelryKey?.username ?? "" }),
  sign_in_ravelry: async () => {
    await new Promise((r) => setTimeout(r, 150));
    if (window.__ravelryRefuse) throw new Error("Ravelry wasn't allowed: nothing was signed in.");
    store.ravelryKey = { username: "shinyknits" };
    return { available: true, connected: true, username: "shinyknits" };
  },
  disconnect_ravelry: () => {
    store.ravelryKey = null;
  },
  search_ravelry: ({ query }) => {
    if (!store.ravelryKey) throw new Error("Sign in with Ravelry first, in the Ravelry tab.");
    const all = ravelryPatterns();
    const words = String(query.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const found = all.filter((p) => words.every((w) => `${p.name} ${p.designer}`.toLowerCase().includes(w)) && (!query.free || p.free));
    const page = Math.max(1, query.page ?? 1);
    const pages = Math.max(1, Math.ceil(found.length / 24));
    return clone({ patterns: found.slice((page - 1) * 24, page * 24), page, pages, results: found.length });
  },
  ravelry_pattern: ({ id }) => {
    const p = ravelryPatterns().find((x) => x.id === id);
    if (!p) throw new Error("Ravelry has no such pattern.");
    return clone({ ...p, photos: p.photo ? [p.photo] : [], price: p.free ? "" : "6.00 EUR", craft: "Knitting", yarnWeight: "Aran", yardage: "1200–1500 yards", needles: "US 6 - 4.0 mm, US 8 - 5.0 mm", gauge: "18 sts and 24 rows = 10 cm", categories: ["Pullover"], notes: "Knitted bottom up, the yoke in the round." });
  },

  // ---------- masterclasses ----------
  //
  // As masterclasses.rs, without asking YouTube: a YouTube link is named
  // "A video, <id>" and channel "A channel" unless a name is given, and
  // gets a picture drawn here. A masterclass is its videos, in order.
  // ---------- crochet diagrams ----------
  //
  // As crochet.rs: a known shape and terms; the one changed last first.
  list_crochet_diagrams: () => clone([...store.crochet].sort((a, b) => b.updatedAt - a.updatedAt || b.seq - a.seq)),
  save_crochet_diagram: ({ input }) => {
    if (!["rounds", "rows", "spiral", "oval"].includes(input.data?.shape)) throw new Error("A diagram is in rounds, in rows, along a spiral, or around a chain.");
    if (!["us", "uk"].includes(input.data?.terms)) throw new Error("A diagram is written in US or UK terms.");
    if (input.data.rows.length > 200) throw new Error("A diagram has at most 200 rounds or rows.");
    let d = input.id && store.crochet.find((x) => x.id === input.id);
    if (!d) store.crochet.push((d = { id: input.id || `crochet-${store.nextId++}`, addedAt: Date.now() }));
    const name = String(input.name ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 120);
    Object.assign(d, { seq: store.nextId++, name: name || "Untitled diagram", notes: String(input.notes ?? "").trim(), data: { shape: input.data.shape, terms: input.data.terms, rows: input.data.rows.map((r) => String(r).split(/\s+/).filter(Boolean).join(" ")), ways: (input.data.ways ?? []).slice(0, input.data.rows.length).map((w) => (["", "turn", "on", "around"].includes(w) ? w : "")) }, updatedAt: Date.now() });
    return clone(d);
  },
  delete_crochet_diagram: ({ id }) => {
    store.crochet = store.crochet.filter((x) => x.id !== id);
  },

  // ---------- chart pictures ----------
  //
  // As chart_pictures.rs: the newest first; a craft has to be said; the
  // picture raw as the body, the rest in headers.
  list_chart_pictures: () => clone([...store.chartPictures].sort((a, b) => b.addedAt - a.addedAt || b.seq - a.seq)),
  add_chart_picture: (bytes, options) => {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!data.length || !sniffImage(data)) throw new Error("This file is not an image.");
    const input = chartPictureInput(JSON.parse(decodeURIComponent(options?.headers?.["x-input"] ?? "")));
    const [width, height] = (options?.headers?.["x-size"] ?? "0x0").split("x").map((n) => Number(n) || 0);
    const c = { id: `chartpic-${store.nextId++}`, seq: store.nextId, ...input, width, height, addedAt: Date.now() };
    store.chartPictures.push(c);
    store.covers.set(`chartpic:${c.id}`, Array.from(data));
    return clone(c);
  },
  update_chart_picture: ({ id, input }) => {
    const c = store.chartPictures.find((x) => x.id === id);
    if (!c) throw new Error("This chart no longer exists.");
    Object.assign(c, chartPictureInput(input));
    return clone(c);
  },
  replace_chart_picture: (bytes, options) => {
    const c = store.chartPictures.find((x) => x.id === decodeURIComponent(options?.headers?.["x-id"] ?? ""));
    if (!c) throw new Error("This chart no longer exists.");
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!data.length || !sniffImage(data)) throw new Error("This file is not an image.");
    [c.width, c.height] = (options?.headers?.["x-size"] ?? "0x0").split("x").map((n) => Number(n) || 0);
    store.covers.set(`chartpic:${c.id}`, Array.from(data));
    return clone(c);
  },
  get_chart_picture: ({ id }) => {
    const bytes = store.covers.get(`chartpic:${id}`);
    if (!bytes) throw new Error("This chart's picture no longer exists.");
    return Uint8Array.from(bytes).buffer;
  },
  delete_chart_picture: ({ id }) => {
    store.chartPictures = store.chartPictures.filter((x) => x.id !== id);
    store.covers.delete(`chartpic:${id}`);
  },

  // As goals.rs: the latest year first; your own counted by hand.
  list_goals: () => clone([...store.goals].sort((a, b) => b.year - a.year || a.addedAt - b.addedAt)),
  save_goal: ({ input }) => {
    if (!["projects", "grams", "metres", "own"].includes(input.kind)) throw new Error(`“${input.kind}” is not a goal the app knows.`);
    if (!(input.target > 0)) throw new Error("A goal must be a number above 0.");
    const label = input.kind === "own" ? String(input.label ?? "").split(/\s+/).filter(Boolean).join(" ") : "";
    if (input.kind === "own" && !label) throw new Error("A custom goal needs a description.");
    let g = input.id && store.goals.find((x) => x.id === input.id);
    if (!g) store.goals.push((g = { id: `goal-${store.nextId++}`, done: 0, addedAt: Date.now() }));
    Object.assign(g, { year: input.year, kind: input.kind, label, target: Math.round(input.target * 100) / 100 });
    return clone(g);
  },
  set_goal_done: ({ id, done }) => {
    const g = store.goals.find((x) => x.id === id);
    if (!g) throw new Error("This goal no longer exists.");
    if (g.kind === "own") g.done = Math.max(0, done);
    return clone(g);
  },
  remove_goal: ({ id }) => {
    store.goals = store.goals.filter((g) => g.id !== id);
  },
  // As abbreviations.rs: yours, by term; the same term again is that one changed.
  list_abbreviations: () => clone([...store.abbreviations].sort((a, b) => a.term.localeCompare(b.term, undefined, { sensitivity: "base" }))),
  save_abbreviation: ({ input }) => {
    const term = input.term.split(/\s+/).filter(Boolean).join(" ");
    const meaning = input.meaning.trim();
    if (!term || !meaning) throw new Error("An abbreviation needs both the abbreviation and its meaning.");
    const same = store.abbreviations.find((a) => a.term.toLowerCase() === term.toLowerCase());
    if (input.id && same && same.id !== input.id) throw new Error(`“${term}” is one of yours already.`);
    const id = input.id || same?.id || `abbr-${store.nextId++}`;
    let a = store.abbreviations.find((x) => x.id === id);
    if (!a) store.abbreviations.push((a = { id, term, meaning, addedAt: Date.now() }));
    Object.assign(a, { term, meaning });
    return clone(a);
  },
  remove_abbreviation: ({ id }) => {
    store.abbreviations = store.abbreviations.filter((a) => a.id !== id);
  },
  list_masterclasses: () => [...store.masterclasses].sort((a, b) => b.addedAt - a.addedAt).map(masterclassOut),
  add_masterclass: ({ input }) => {
    const first = stubVideo(input.url, input.title);
    const patternId = stubPatternOf(input.patternId);
    const m = { id: `mc${store.nextId++}`, title: String(input.title ?? "").trim() || first.title, notes: String(input.notes ?? "").trim(), parts: [first], patternId, addedAt: Date.now() + store.nextId };
    first.masterclassId = m.id;
    store.masterclasses.push(m);
    return masterclassOut(m);
  },
  add_masterclass_part: ({ masterclassId, input }) => {
    const m = findMasterclass(masterclassId);
    const part = stubVideo(input.url, input.title);
    part.masterclassId = m.id;
    m.parts.push(part);
    return masterclassOut(m);
  },
  update_masterclass: ({ masterclass }) => {
    const kept = findMasterclass(masterclass.id);
    if (masterclass.title.trim()) kept.title = masterclass.title.trim().slice(0, 200);
    kept.notes = masterclass.notes.trim().slice(0, 4000);
    kept.patternId = stubPatternOf(masterclass.patternId);
    return masterclassOut(kept);
  },
  update_masterclass_part: ({ part }) => {
    const m = store.masterclasses.find((x) => x.parts.some((p) => p.id === part.id));
    if (!m) throw new Error("This video no longer exists.");
    const kept = m.parts.find((p) => p.id === part.id);
    if (part.title.trim()) kept.title = part.title.trim().slice(0, 200);
    kept.watched = !!part.watched;
    return masterclassOut(m);
  },
  move_masterclass_part: ({ id, position }) => {
    const m = store.masterclasses.find((x) => x.parts.some((p) => p.id === id));
    if (!m) throw new Error("This video no longer exists.");
    const [part] = m.parts.splice(m.parts.findIndex((p) => p.id === id), 1);
    m.parts.splice(Math.max(0, Math.min(position, m.parts.length)), 0, part);
    return masterclassOut(m);
  },
  remove_masterclass_part: ({ id }) => {
    const m = store.masterclasses.find((x) => x.parts.some((p) => p.id === id));
    if (!m) throw new Error("This video no longer exists.");
    if (m.parts.length < 2) throw new Error("It is the masterclass's only video: remove the masterclass instead.");
    m.parts = m.parts.filter((p) => p.id !== id);
    store.covers.delete(`masterclass:${id}`);
    return masterclassOut(m);
  },
  split_masterclass_part: ({ id }) => {
    const m = store.masterclasses.find((x) => x.parts.some((p) => p.id === id));
    if (!m) throw new Error("This video no longer exists.");
    if (m.parts.length < 2) throw new Error("It is already the masterclass's only video.");
    const part = m.parts.find((p) => p.id === id);
    m.parts = m.parts.filter((p) => p.id !== id);
    const own = { id: `mc${store.nextId++}`, title: part.title, notes: "", parts: [part], addedAt: Date.now() + store.nextId };
    part.masterclassId = own.id;
    store.masterclasses.push(own);
    return masterclassOut(own);
  },
  bundle_masterclasses: ({ ids, title }) => {
    const unique = [...new Set(ids)];
    if (unique.length < 2) throw new Error("Choose at least one other masterclass to bundle it with.");
    const [first, ...others] = unique.map(findMasterclass);
    const notes = [first.notes];
    for (const m of others) {
      // Its pattern, when the first has none.
      if (!first.patternId) first.patternId = m.patternId ?? "";
      for (const p of m.parts) {
        p.masterclassId = first.id;
        first.parts.push(p);
      }
      notes.push(m.notes);
      for (const pr of store.projects) if (pr.masterclassId === m.id) pr.masterclassId = first.id;
      store.masterclasses = store.masterclasses.filter((x) => x.id !== m.id);
    }
    if (String(title ?? "").trim()) first.title = String(title).trim().slice(0, 200);
    first.notes = notes.filter((n) => n.trim()).join("\n\n");
    return masterclassOut(first);
  },
  delete_masterclass: ({ id }) => {
    const m = findMasterclass(id);
    for (const pr of store.projects) if (pr.masterclassId === id) pr.masterclassId = "";
    for (const p of m.parts) store.covers.delete(`masterclass:${p.id}`);
    store.masterclasses = store.masterclasses.filter((x) => x.id !== id);
  },
  get_masterclass_thumb: ({ id }) => {
    const bytes = store.covers.get(`masterclass:${id}`);
    if (!bytes) throw new Error("That video has no picture.");
    return Uint8Array.from(bytes).buffer;
  },
  set_project_masterclass: ({ id, masterclassId }) => {
    const pr = store.projects.find((x) => x.id === id);
    if (!pr) throw new Error("This project no longer exists.");
    if (masterclassId && !store.masterclasses.some((m) => m.id === masterclassId)) throw new Error("This masterclass no longer exists.");
    pr.masterclassId = masterclassId || "";
    return projectOut(pr);
  },

  // ---------- cheatsheets ----------
  //
  // As cheatsheets.rs: an address tidied (an embed code unwrapped, YouTube as
  // its embed page), and a site's headers deciding whether it is framed; here
  // an address with "refuses" in it stands for one that says no. A box kept of
  // a page is cut to the page, and is of one page.
  list_cheatsheets: () => clone(store.cheatsheets ?? []),
  add_cheatsheet: ({ input }) => {
    store.cheatsheets ??= [];
    const id = `cs${store.nextId++}`;
    const sheet = { id, title: (input.title ?? "").trim(), kind: input.kind, url: "", framable: true, patternId: "", pageFrom: 0, pageTo: 0, notes: (input.notes ?? "").trim(), position: 0, addedAt: Date.now(), region: null };
    if (input.kind === "web") {
      let raw = String(input.url ?? "").trim();
      if (/^<iframe/i.test(raw)) raw = (/src=["']?([^"'\s>]+)/i.exec(raw) ?? [])[1] ?? "";
      if (!raw) throw new Error("Page address needed.");
      if (raw.startsWith("//")) raw = `https:${raw}`;
      else if (!raw.includes("://")) raw = `https://${raw}`;
      let url;
      try {
        url = new URL(raw.replace(/&amp;/g, "&"));
      } catch {
        throw new Error("That is not a web address.");
      }
      if (!/^https?:$/.test(url.protocol)) throw new Error("A web page cheatsheet needs an address starting with http:// or https://.");
      const host = url.host.replace(/^(www|m)\./, "");
      const yt = host === "youtu.be" ? url.pathname.slice(1) : host === "youtube.com" && url.pathname === "/watch" ? url.searchParams.get("v") : null;
      sheet.url = yt ? `https://www.youtube.com/embed/${yt}` : url.toString();
      sheet.framable = !sheet.url.includes("refuses");
      if (!sheet.title) sheet.title = host;
    } else {
      const p = store.patterns.find((x) => x.id === input.patternId);
      if (!p) throw new Error("That pattern is no longer in the library.");
      sheet.patternId = p.id;
      sheet.pageFrom = Math.max(1, input.pageFrom ?? 1);
      sheet.pageTo = Math.max(sheet.pageFrom, input.pageTo ?? 1);
      if (input.kind === "pages") sheet.region = tidyRegion(input.region);
      if (sheet.region) sheet.pageTo = sheet.pageFrom;
      if (!sheet.title) sheet.title = `${p.title}, ${input.kind === "chapter" ? "chapter" : sheet.region ? "part of p." : "p."} ${sheet.pageFrom}${sheet.pageTo > sheet.pageFrom ? `–${sheet.pageTo}` : ""}`;
      if (input.kind === "chapter") {
        if (!input.html) throw new Error("The chapter could not be read.");
        (store.cheatsheetCopies ??= new Map()).set(id, input.html);
      }
    }
    const top = Math.min(0, ...store.cheatsheets.map((x) => x.position));
    sheet.position = top - 1;
    store.cheatsheets.push(sheet);
    store.cheatsheets.sort((a, b) => a.position - b.position || b.addedAt - a.addedAt);
    return clone(sheet);
  },
  update_cheatsheet: ({ sheet }) => {
    const kept = (store.cheatsheets ?? []).find((x) => x.id === sheet.id);
    if (!kept) throw new Error("This cheatsheet no longer exists.");
    if (sheet.title.trim()) kept.title = sheet.title.trim();
    kept.notes = sheet.notes.trim();
    kept.framable = sheet.framable;
    if (kept.kind === "pages" && sheet.pageFrom >= 1) {
      kept.pageFrom = sheet.pageFrom;
      kept.pageTo = Math.max(sheet.pageFrom, sheet.pageTo);
      kept.region = kept.pageTo === kept.pageFrom ? tidyRegion(sheet.region) : null;
    }
    return clone(kept);
  },
  delete_cheatsheet: ({ id }) => {
    store.cheatsheets = (store.cheatsheets ?? []).filter((x) => x.id !== id);
    store.cheatsheetCopies?.delete(id);
  },
  move_cheatsheet: ({ id, position }) => {
    const list = store.cheatsheets ?? [];
    const at = list.findIndex((x) => x.id === id);
    if (at < 0) throw new Error("This cheatsheet no longer exists.");
    const [moved] = list.splice(at, 1);
    list.splice(Math.max(0, Math.min(position, list.length)), 0, moved);
    list.forEach((x, i) => (x.position = i));
    return clone(list);
  },
  read_cheatsheet_copy: ({ id }) => {
    const html = store.cheatsheetCopies?.get(id);
    if (html === undefined) throw new Error("The saved copy of this chapter no longer exists.");
    return html;
  },
  open_cheatsheet_window: ({ id, url, title }) => {
    (window.__sheetWindows ??= []).push({ id, url, title });
  },
  open_link: ({ url }) => {
    const lower = String(url).trim().toLowerCase();
    if (!/^(https?:\/\/|mailto:)/.test(lower)) throw new Error("Only web and email links can be opened.");
    (window.__opened ??= []).push(url);
  },
  open_pattern_file: ({ id }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error("no pattern with that id");
    (window.__opened ??= []).push(p.filePath);
  },
  // ---------- bookmarks ----------
  //
  // Mirrors annotations.rs: a blank title becomes "Untitled", titles are cut
  // at 120 characters, and a page below 1 is raised to 1.
  list_bookmarks: ({ patternId }) =>
    clone(store.bookmarks.filter((b) => b.patternId === patternId).sort((a, b) => a.sortOrder - b.sortOrder)),
  add_bookmark: ({ patternId, page, title }) => {
    const mine = store.bookmarks.filter((b) => b.patternId === patternId);
    const b = {
      id: `bm${store.nextId++}`,
      patternId,
      page: Math.max(1, page),
      title: bookmarkTitle(title),
      sortOrder: mine.length,
      createdAt: Date.now(),
    };
    store.bookmarks.push(b);
    return clone(b);
  },
  rename_bookmark: ({ id, title }) => {
    const b = store.bookmarks.find((x) => x.id === id);
    if (!b) throw new Error("no bookmark with that id");
    b.title = bookmarkTitle(title);
    return clone(b);
  },
  delete_bookmark: ({ id }) => {
    const before = store.bookmarks.length;
    store.bookmarks = store.bookmarks.filter((b) => b.id !== id);
    if (store.bookmarks.length === before) throw new Error("no bookmark with that id");
  },
  list_page_rotations: ({ patternId }) =>
    clone(store.rotations.filter((r) => r.patternId === patternId).sort((a, b) => a.page - b.page))
      .map(({ page, rotation }) => ({ page, rotation })),
  set_page_rotation: ({ patternId, page, rotation }) => {
    if (page < 1) throw new Error(`There is no page ${page}.`);
    if (rotation % 90 !== 0) throw new Error(`A page turns in quarter turns, not ${rotation}°.`);
    const normal = ((rotation % 360) + 360) % 360;
    store.rotations = store.rotations.filter((r) => !(r.patternId === patternId && r.page === page));
    if (normal) store.rotations.push({ patternId, page, rotation: normal });
    return normal;
  },
  // ---------- annotations ----------
  //
  // An unknown kind is stored as a highlight and a missing id is an error,
  // matching the backend. A stub that accepted anything would let the frontend
  // save a mark the real app then refuses to draw.
  list_annotations: ({ patternId }) =>
    clone(
      store.annotations
        .filter((a) => a.patternId === patternId)
        .sort((a, b) => a.page - b.page || a.createdAt - b.createdAt),
    ),
  add_annotation: ({ patternId, input }) => {
    const a = {
      id: `a${store.nextId++}`,
      patternId,
      kind: ["highlight", "note", "draw", "text"].includes(input.kind) ? input.kind : "highlight",
      page: Math.max(1, input.page || 1),
      geometry: input.geometry || "[]",
      quote: input.quote || "",
      occurrence: input.occurrence || 0,
      color: input.color || "#e5484d",
      text: input.text || "",
      createdAt: Date.now(),
    };
    store.annotations.push(a);
    return clone(a);
  },
  // As db::set_annotation_geometry: a list of points or rectangles, somewhere.
  move_annotation: ({ id, geometry }) => {
    const a = store.annotations.find((x) => x.id === id);
    if (!a) throw new Error(`No annotation with id ${id}.`);
    let parsed;
    try {
      parsed = JSON.parse(geometry);
    } catch {
      throw new Error("Invalid mark shape.");
    }
    if (!Array.isArray(parsed) || !parsed.length || !parsed.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) throw new Error("Invalid mark shape.");
    a.geometry = geometry;
    return clone(a);
  },
  edit_annotation: ({ id, text, color }) => {
    const a = store.annotations.find((x) => x.id === id);
    if (!a) throw new Error("no annotation with that id");
    a.text = text;
    a.color = color;
  },
  delete_annotation: ({ id }) => {
    const before = store.annotations.length;
    store.annotations = store.annotations.filter((a) => a.id !== id);
    if (store.annotations.length === before) throw new Error("no annotation with that id");
  },

  // ---------- pins ----------
  //
  // The five-pin limit, the empty-crop refusal and the placement clamping all
  // live in the backend. A stub that skipped them would let the frontend look
  // right here and then fail against the real thing, which is the whole reason
  // this stub mirrors the rules rather than just the shapes.
  list_pins: ({ patternId }) =>
    // Highest z first, so the pin just made is the one on top.
    clone(store.pins.filter((p) => p.patternId === patternId).sort((a, b) => b.z - a.z)),
  pin_count: ({ patternId }) => store.pins.filter((p) => p.patternId === patternId).length,
  add_pin: ({ patternId, input }) => {
    if (store.pins.filter((p) => p.patternId === patternId).length >= 5) {
      throw new Error("This pattern already has 5 pins. Remove one before adding another.");
    }
    if (!input.imageBytes || input.imageBytes.length === 0) {
      throw new Error("There was nothing to pin.");
    }
    const id = `pin${store.nextId++}`;
    const pin = {
      id,
      patternId,
      page: Math.max(1, input.page || 1),
      geometry: input.geometry || "[]",
      quote: input.quote || "",
      title: input.title || "",
      offsetX: 0.72,
      offsetY: 0.18,
      width: 0.24,
      hidden: false,
      // Above this pattern's existing pins; other patterns' z values are
      // irrelevant, as in the backend's MAX(z) ... WHERE pattern_id.
      z: store.pins
        .filter((p) => p.patternId === patternId)
        .reduce((top, p) => Math.max(top, p.z), -1) + 1,
      imageFile: `${id}.jpg`,
      createdAt: Date.now(),
    };
    store.pins.push(pin);
    store.pinImages.set(id, input.imageBytes);
    return clone(pin);
  },
  // As db::raise_pin: above every other pin of its pattern.
  raise_pin: ({ id }) => {
    const pin = store.pins.find((p) => p.id === id);
    if (!pin) throw new Error(`No pin with id ${id}.`);
    const top = Math.max(...store.pins.filter((p) => p.patternId === pin.patternId).map((p) => p.z));
    if (pin.z < top) pin.z = top + 1;
    return clone(pin);
  },
  update_pin: ({ id, placement }) => {
    const pin = store.pins.find((p) => p.id === id);
    if (!pin) throw new Error("no pin with that id");
    // Clamped exactly as the command does, so a card dragged off the pane
    // comes back to the same place here as it does in the app.
    pin.offsetX = Math.min(0.98, Math.max(0, placement.offsetX));
    pin.offsetY = Math.min(0.98, Math.max(0, placement.offsetY));
    pin.width = Math.min(0.9, Math.max(0.1, placement.width));
    pin.hidden = !!placement.hidden;
    return clone(pin);
  },
  rename_pin: ({ id, title }) => {
    const pin = store.pins.find((p) => p.id === id);
    if (!pin) throw new Error("no pin with that id");
    pin.title = (title || "").trim();
  },
  delete_pin: ({ id }) => {
    const before = store.pins.length;
    store.pins = store.pins.filter((p) => p.id !== id);
    if (store.pins.length === before) throw new Error("no pin with that id");
    store.pinImages.delete(id);
  },
  get_pin_image: ({ id }) => {
    const bytes = store.pinImages.get(id);
    if (!bytes) throw new Error("This pin has no image.");
    return Uint8Array.from(bytes).buffer;
  },

  get_highlight: ({ patternId }) => {
    const h = store.highlights.get(patternId);
    if (!h) throw new Error(`pattern not found: ${patternId}`);
    return clone(h);
  },
  save_highlight: ({ settings }) => {
    store.highlights.set(settings.patternId, clone(settings));
    return clone(settings);
  },

  // ---------- covers ----------
  //
  // Content is checked rather than trusted, as covers.rs does: a renamed
  // script must be refused, and the reported mime comes from the magic bytes.
  set_cover: ({ patternId, bytes }) => {
    if (!bytes || bytes.length === 0) throw new Error("That file is empty.");
    if (bytes.length > 20 * 1024 * 1024) {
      throw new Error("That image is too large to be a cover (limit 20 MB).");
    }
    const found = sniffImage(bytes);
    if (!found) throw new Error("This file is not an image.");
    const [ext, mime] = found;
    const fileName = `${patternId}.${ext}`;
    const p = store.patterns.find((x) => x.id === patternId);
    if (p) p.coverPath = fileName;
    store.covers.set(patternId, bytes);
    return { patternId, fileName, bytes, mime };
  },
  get_cover: ({ patternId }) => {
    const bytes = store.covers.get(patternId);
    if (!bytes) throw new Error("This pattern has no cover.");
    // Raw bytes, as the real command returns them.
    return Uint8Array.from(bytes).buffer;
  },
  remove_cover: ({ patternId }) => {
    store.covers.delete(patternId);
    const p = store.patterns.find((x) => x.id === patternId);
    if (p) p.coverPath = "";
  },
  patterns_missing_covers: () =>
    store.patterns.filter((p) => !p.coverPath).map((p) => p.id),

  // ---------- needles and hooks ----------
  list_tools: () =>
    store.tools
      .slice()
      .sort((a, b) => a.sizeMm - b.sizeMm || a.kind.localeCompare(b.kind) || a.addedAt - b.addedAt)
      .map(toolOut),
  add_tool: ({ input }) => {
    // Not `t${n}`: that would collide with the seeded t1..t6.
    const { projectId, ...fields } = cleanTool(input);
    const t = { id: `tool-${store.nextId++}`, ...fields, addedAt: Date.now() };
    placeTool(t.id, projectId);
    store.tools.push(t);
    return toolOut(t);
  },
  update_tool: ({ id, input }) => {
    const i = store.tools.findIndex((t) => t.id === id);
    if (i < 0) throw new Error(`No needle or hook with id ${id}.`);
    const { projectId, ...fields } = cleanTool(input);
    placeTool(id, projectId);
    store.tools[i] = { ...store.tools[i], ...fields };
    return toolOut(store.tools[i]);
  },
  set_tool_project: ({ id, projectId }) => {
    const t = store.tools.find((x) => x.id === id);
    if (!t) throw new Error(`No needle or hook with id ${id}.`);
    placeTool(id, projectId && String(projectId).trim() ? String(projectId).trim() : null);
    return toolOut(t);
  },
  delete_tool: ({ id }) => {
    for (const s of store.swatches) if (s.toolId === id) s.toolId = null;
    const before = store.tools.length;
    store.tools = store.tools.filter((t) => t.id !== id);
    if (store.tools.length === before) throw new Error(`No needle or hook with id ${id}.`);
    store.projectTools = store.projectTools.filter((l) => l.toolId !== id);
  },
  // As db::list_tool_sets: the newest first, their pieces smallest first.
  list_tool_sets: () => store.toolSets.slice().reverse().map(toolSetOut),
  // As db::save_tool_set: its pieces exactly those given.
  save_tool_set: ({ input }) => {
    const name = String(input.name || "").trim().slice(0, 120);
    if (!name) throw new Error("Set name needed, e.g. ChiaoGoo Twist Lace.");
    const price = cents(input.price);
    let set = input.id ? store.toolSets.find((x) => x.id === input.id) : null;
    if (input.id && !set) throw new Error(`No set with id ${input.id}.`);
    if ((input.toolIds || []).some((id) => !store.tools.some((t) => t.id === id))) throw new Error("A piece of the set is no longer in Needles & hooks.");
    if (!set) {
      set = { id: `set-${store.nextId++}`, name, price, addedAt: Date.now() };
      store.toolSets.push(set);
    }
    Object.assign(set, { name, price });
    for (const t of store.tools) if (t.setId === set.id) t.setId = null;
    for (const id of input.toolIds || []) store.tools.find((t) => t.id === id).setId = set.id;
    return toolSetOut(set);
  },
  delete_tool_set: ({ id }) => {
    if (!store.toolSets.some((x) => x.id === id)) throw new Error(`No set with id ${id}.`);
    store.toolSets = store.toolSets.filter((x) => x.id !== id);
    for (const t of store.tools) if (t.setId === id) t.setId = null;
  },

  // ---------- projects ----------
  list_projects: () =>
    store.projects
      .slice()
      .sort((a, b) => ["active", "paused"].indexOf(b.status) - ["active", "paused"].indexOf(a.status) || b.startedAt - a.startedAt)
      .map(projectOut),
  add_project: ({ input }) => {
    if (input.patternId && !store.patterns.some((p) => p.id === input.patternId)) throw new Error("That pattern is no longer in the library.");
    const now = Date.now();
    // As db::insert_plan: not started, no needles, last in the plans' order.
    if (input.planned) {
      const last = Math.max(0, ...store.projects.filter((x) => x.status === "planned").map((x) => x.planOrder || 0));
      const plan = { id: `pr${store.nextId++}`, name: projectName(input), patternId: input.patternId || null, status: "planned", startedAt: now, finishedAt: null, notes: input.notes || "", createdAt: now,
        planWhen: planWhen(input.planWhen), planDate: input.planDate ?? null, planOrder: last + 1 };
      store.projects.push(plan);
      try {
        syncLinks(plan.id, { ...input, toolIds: [] });
      } catch (e) {
        store.projects = store.projects.filter((x) => x.id !== plan.id);
        store.projectYarns = store.projectYarns.filter((x) => x.projectId !== plan.id);
        throw e;
      }
      const pattern = store.patterns.find((x) => x.id === plan.patternId);
      if (pattern && !pattern.status) pattern.status = "want-to-knit";
      logMilestone(plan.id, "Planned", now);
      return projectOut(plan);
    }
    const pr = { id: `pr${store.nextId++}`, name: projectName(input), patternId: input.patternId || null, status: "active", startedAt: input.startedAt ?? now, finishedAt: null, notes: input.notes || "", createdAt: now };
    store.projects.push(pr);
    try {
      syncLinks(pr.id, input);
    } catch (e) {
      store.projects = store.projects.filter((x) => x.id !== pr.id);
      store.projectTools = store.projectTools.filter((l) => l.projectId !== pr.id);
      store.projectYarns = store.projectYarns.filter((x) => x.projectId !== pr.id);
      throw e;
    }
    // A pattern being knitted is in progress.
    inProgress(pr.patternId);
    logMilestone(pr.id, "Started", pr.startedAt);
    return projectOut(pr);
  },
  update_project: ({ id, input }) => {
    const pr = store.projects.find((x) => x.id === id);
    if (!pr) throw new Error("This project no longer exists.");
    if (input.patternId && !store.patterns.some((p) => p.id === input.patternId)) throw new Error("That pattern is no longer in the library.");
    // All or nothing, as the backend's transaction is: everything changeProject
    // can touch (the project, its links, its log, a pattern's status) kept to
    // put back if the links fail.
    const was = clone(pr);
    const kept = clone({ tools: store.projectTools, yarns: store.projectYarns, log: store.projectLog, statuses: store.patterns.map((p) => [p.id, p.status]) });
    try {
      return changeProject(pr, id, input);
    } catch (err) {
      Object.assign(pr, was);
      store.projectTools = kept.tools;
      store.projectYarns = kept.yarns;
      store.projectLog = kept.log;
      const statuses = new Map(kept.statuses);
      for (const p of store.patterns) if (statuses.has(p.id)) p.status = statuses.get(p.id);
      throw err;
    }
  },
  // As db::list_gallery_photos: a finished project's log photos, oldest first.
  list_gallery_photos: () =>
    store.projectLog
      .filter((e) => e.photoPath && store.projects.find((p) => p.id === e.projectId)?.status === "finished")
      .sort((a, b) => a.at - b.at || a.seq - b.seq)
      .map((e) => ({ projectId: e.projectId, id: e.id, at: e.at, text: e.text })),
  // As db::set_project_gallery: its own photos, each once.
  // As db::set_project_chart: a chart that is there, or none; from row 1 on.
  set_project_chart: ({ id, chartId, start }) => {
    const p = store.projects.find((x) => x.id === id);
    if (!p) throw new Error("This project no longer exists.");
    if (chartId && !store.charts.some((c) => c.id === chartId)) throw new Error("This chart no longer exists.");
    p.chartId = chartId;
    p.chartStart = Math.max(1, Math.round(start) || 1);
    return projectOut(p);
  },
  // As db::set_project_hour_rate: its own, to the cent, or null for the standard.
  set_project_hour_rate: ({ id, rate }) => {
    const p = store.projects.find((x) => x.id === id);
    if (!p) throw new Error("This project no longer exists.");
    p.hourRate = cents(rate);
    return projectOut(p);
  },
  // As db::set_project_size: one line, trimmed.
  set_project_size: ({ id, size }) => {
    const p = store.projects.find((x) => x.id === id);
    if (!p) throw new Error("This project no longer exists.");
    p.size = String(size ?? "").split(/\s+/).filter(Boolean).join(" ").slice(0, 100);
    return projectOut(p);
  },
  set_project_gallery: ({ id, hidden, skip }) => {
    const pr = store.projects.find((x) => x.id === id);
    if (!pr) throw new Error("This project no longer exists.");
    const own = new Set(["cover", ...store.projectLog.filter((e) => e.projectId === id).map((e) => e.id)]);
    pr.galleryHidden = !!hidden;
    pr.gallerySkip = [...new Set(skip || [])].filter((k) => own.has(k));
    return projectOut(pr);
  },
  set_plan_order: ({ ids }) => {
    ids.forEach((id, i) => {
      const pr = store.projects.find((x) => x.id === id && x.status === "planned");
      if (pr) pr.planOrder = i + 1;
    });
  },
  // As db::set_project_status.
  set_project_status: ({ id, status }) => {
    if (!["planned", "active", "paused", "finished", "frogged"].includes(status)) throw new Error(`A project cannot be “${status}”.`);
    const pr = store.projects.find((x) => x.id === id);
    if (!pr) throw new Error("This project no longer exists.");
    if (pr.status === status) return projectOut(pr);
    const now = Date.now();
    if (pr.status === "planned") {
      if (status !== "active") throw new Error("A plan can only be started or removed.");
      pr.status = "active";
      pr.startedAt = now;
      logMilestone(id, "Started", now);
      inProgress(pr.patternId);
      return projectOut(pr);
    }
    if (status === "planned") throw new Error("A started project can't go back to being a plan.");
    if (pr.status === "finished") throw new Error("A finished project can't change status.");
    if (status === "finished") throw new Error("Use Finish to finish a project (it asks about leftovers).");
    if (isLive(pr.status) && isLive(status)) {
      pr.status = status;
      logMilestone(id, status === "paused" ? "Paused" : "Back on the needles", now);
    } else if (isLive(pr.status) && status === "frogged") {
      // Frogged, its timer stops.
      for (const k of store.knitSessions ?? []) if (k.projectId === id && k.endedAt === null) k.endedAt = now;
      logMilestone(id, "Frogged", now);
      pr.status = "frogged";
      pr.finishedAt = now;
      for (const l of store.projectTools) if (l.projectId === id && !l.releasedAt) l.releasedAt = now;
      for (const e of store.projectYarns) if (e.projectId === id && !e.releasedAt) e.releasedAt = now;
    } else if (pr.status === "frogged") {
      const busy = (toolId) => store.projectTools.some((l) => l.toolId === toolId && l.projectId !== id && isLive(store.projects.find((x) => x.id === l.projectId)?.status));
      store.projectTools = store.projectTools.filter((l) => l.projectId !== id || !busy(l.toolId));
      for (const l of store.projectTools) if (l.projectId === id) l.releasedAt = null;
      for (const e of store.projectYarns) if (e.projectId === id) e.releasedAt = null;
      pr.status = status;
      pr.finishedAt = null;
      logMilestone(id, "Started again", now);
      if (status === "active") inProgress(pr.patternId);
    }
    return projectOut(pr);
  },
  finish_project: ({ id, input }) => {
    const pr = store.projects.find((x) => x.id === id);
    if (!pr) throw new Error("This project no longer exists.");
    if (!isLive(pr.status)) throw new Error("That project is already finished or frogged.");
    const now = Date.now();
    // As db::finish_project: what is left, or grams or balls used -- one of them.
    const said = (left) => [left.grams, left.usedGrams, left.usedBalls].filter((v) => v != null).length;
    for (const left of input.leftovers || []) {
      if (!said(left)) continue;
      if (said(left) > 1) throw new Error("Enter either the amount left or the amount used, not both.");
      if ([left.grams, left.usedGrams, left.usedBalls].some((v) => v != null && !(v >= 0))) throw new Error("Yarn is a number of grams or balls, 0 or more.");
      const e = store.projectYarns.find((x) => x.id === left.entryId && x.projectId === id);
      if (!e) throw new Error("That yarn is not on this project.");
      const yarn = store.yarns.find((y) => y.id === e.yarnId);
      if (left.usedBalls != null && !(yarn?.gramsPerBall > 0)) throw new Error(`${yarn?.name ?? "That yarn"} has no grams per ball: say what it used in grams.`);
      // As db::finish_project: no more left than the lot held, when that is known.
      const lot = yarn && (yarn.lots.find((l) => l.id === e.lotId) ?? yarn.lots[0]);
      const before = lot ? lotGrams(lot, yarn) : 0;
      if (left.grams != null && before > 0 && left.grams > before) throw new Error(`${yarn?.name ?? "That yarn"}: ${left.grams} g left is more than its lot held (${before} g).`);
    }
    // As db::finish_project: each yarn once.
    const entries = (input.leftovers || []).filter(said).map((l) => l.entryId);
    if (new Set(entries).size !== entries.length) throw new Error("A yarn is listed twice.");
    for (const k of store.knitSessions ?? []) if (k.projectId === id && k.endedAt === null) k.endedAt = now;
    pr.status = "finished";
    pr.finishedAt = input.finishedAt ?? now;
    logMilestone(id, "Finished", pr.finishedAt);
    for (const l of store.projectTools) if (l.projectId === id && !l.releasedAt) l.releasedAt = now;
    for (const e of store.projectYarns) if (e.projectId === id && !e.releasedAt) e.releasedAt = now;
    for (const left of input.leftovers || []) {
      if (!said(left)) continue;
      const e = store.projectYarns.find((x) => x.id === left.entryId);
      if (!e) continue;
      const yarn = store.yarns.find((y) => y.id === e.yarnId);
      if (!yarn) continue;
      let lot = yarn.lots.find((l) => l.id === e.lotId) ?? yarn.lots[0];
      // A lot never weighed is its balls by the ball band.
      const before = lot ? lotGrams(lot, yarn) : 0;
      const used = left.grams != null ? Math.max(0, before - left.grams) : left.usedGrams ?? Math.round(left.usedBalls * yarn.gramsPerBall);
      const grams = left.grams ?? Math.max(0, before - used);
      if (used > 0) recordUse(yarn, pr, pr.finishedAt, used, "finished");
      e.leftoverGrams = grams;
      if (!lot) {
        lot = { id: `l${store.nextId++}`, yarnId: yarn.id, dyeLot: "", balls: 0, gramsLeft: 0, weighed: true, location: "", boughtAt: null, leftover: false, boughtGrams: null };
        yarn.lots.push(lot);
      }
      lot.gramsLeft = grams;
      lot.weighed = true;
      lot.leftover = grams > 0;
      // Nothing left of it anywhere: into the stash's history.
      if (grams === 0 && yarn.lots.every((l) => !lotGrams(l, yarn)) && !yarn.usedUpAt) yarn.usedUpAt = pr.finishedAt;
    }
    return projectOut(pr);
  },
  // As db::change_leftover: what is left said again; the difference into the lot and off what it used.
  change_leftover: ({ projectId, entryId, grams }) => {
    const pr = store.projects.find((x) => x.id === projectId);
    if (!pr) throw new Error("This project no longer exists.");
    if (pr.status !== "finished") throw new Error("Only a finished project's leftovers can be changed.");
    if (!Number.isInteger(grams) || grams < 0) throw new Error("What is left is a number of grams, 0 or more.");
    const e = store.projectYarns.find((x) => x.id === entryId && x.projectId === projectId);
    if (!e) throw new Error("That yarn is not on this project.");
    const yarn = store.yarns.find((y) => y.id === e.yarnId);
    if (!yarn) throw new Error("That yarn is not on this project.");
    const at = pr.finishedAt ?? Date.now();
    let lot = (e.lotId ? yarn.lots.find((l) => l.id === e.lotId) : yarn.lots[0]) ?? null;
    const holds = lot ? lotGrams(lot, yarn) : 0;
    const mine = (u) => u.projectId === projectId && u.yarnId === yarn.id && u.source === "finished";
    const used = store.yarnUsage.filter(mine).reduce((n, u) => n + u.grams, 0);
    const [wasLeft, had] = e.leftoverGrams != null ? [e.leftoverGrams, e.leftoverGrams + used] : [holds, holds];
    if (had > 0 && grams > had) throw new Error(`${yarn.name}: ${grams} g left is more than the project had (${had} g).`);
    const back = grams - wasLeft;
    const nowUsed = Math.max(0, used - back);
    store.yarnUsage = store.yarnUsage.filter((u) => !mine(u));
    if (nowUsed > 0) recordUse(yarn, pr, at, nowUsed, "finished");
    e.leftoverGrams = grams;
    if (lot) {
      const after = Math.max(0, holds + back);
      Object.assign(lot, { gramsLeft: after, leftover: after > 0, weighed: true });
    } else if (grams > 0) {
      lot = { id: `l${store.nextId++}`, yarnId: yarn.id, dyeLot: "", balls: 0, gramsLeft: grams, weighed: true, location: "", boughtAt: null, leftover: true, boughtGrams: null };
      yarn.lots.push(lot);
    }
    if (yarn.lots.some((l) => lotGrams(l, yarn) > 0)) yarn.usedUpAt = null;
    else if (!yarn.usedUpAt) yarn.usedUpAt = at;
    return projectOut(pr);
  },
  delete_project: ({ id }) => {
    if (!store.projects.some((x) => x.id === id)) throw new Error("This project no longer exists.");
    store.knitSessions = (store.knitSessions ?? []).filter((k) => k.projectId !== id);
    for (const item of store.boardItems.filter((i) => i.boardId === id)) store.covers.delete(`board:${item.id}`);
    store.boardItems = store.boardItems.filter((i) => i.boardId !== id);
    store.covers.delete(`project:${id}`);
    store.projects = store.projects.filter((x) => x.id !== id);
    store.projectTools = store.projectTools.filter((l) => l.projectId !== id);
    store.projectYarns = store.projectYarns.filter((e) => e.projectId !== id);
    for (const w of store.wishes) if (w.projectId === id) w.projectId = null;
    for (const s of store.swatches) if (s.projectId === id) s.projectId = null;
    for (const e of store.projectLog) if (e.projectId === id) store.covers.delete(`log:${e.id}`);
    store.projectLog = store.projectLog.filter((e) => e.projectId !== id);
    // Its own counters and row totals go with it.
    store.counters = store.counters.filter((c) => c.projectId !== id);
    for (const key of [...store.progress.keys()]) if (key.startsWith(`${id}|`)) store.progress.delete(key);
  },

  set_project_cover: ({ projectId, bytes }) => {
    const pr = store.projects.find((x) => x.id === projectId);
    if (!pr) throw new Error("This project no longer exists.");
    if (!bytes || !bytes.length || !sniffImage(bytes)) throw new Error("This file is not an image.");
    pr.coverPath = `${projectId}.${sniffImage(bytes)[0]}`;
    store.covers.set(`project:${projectId}`, bytes);
  },
  get_project_cover: ({ projectId }) => {
    const bytes = store.covers.get(`project:${projectId}`);
    if (!bytes) throw new Error("This project has no cover.");
    return Uint8Array.from(bytes).buffer;
  },
  remove_project_cover: ({ projectId }) => {
    const pr = store.projects.find((x) => x.id === projectId);
    if (pr) pr.coverPath = "";
    store.covers.delete(`project:${projectId}`);
  },

  // ---------- boards ----------
  list_board_items: ({ boardId }) =>
    clone(store.boardItems.filter((i) => i.boardId === boardId).sort((a, b) => a.z - b.z || a.createdAt - b.createdAt)),
  add_board_item: ({ boardId, input }) => {
    if (!store.projects.some((x) => x.id === boardId) && !store.inspirationBoards.some((b) => b.id === boardId)) {
      throw new Error("This board no longer exists.");
    }
    const kinds = ["note", "text", "link", "image", "pattern", "yarn", "tool", "swatch", "log", "pin", "video", "steps", "chart", "sheet", "timer", "counter", "calc", "chartpic", "crochet"];
    if (input.kind === "log" && !store.projects.some((x) => x.id === boardId)) throw new Error("Only a project's board can show its log.");
    if (!kinds.includes(input.kind)) throw new Error(`A board cannot hold a “${input.kind}”.`);
    const data = input.data ?? {};
    if (typeof data !== "object" || Array.isArray(data)) throw new Error("A board item holds an object.");
    const top = Math.max(0, ...store.boardItems.filter((i) => i.boardId === boardId).map((i) => i.z));
    const size = (v, f) => (Number.isFinite(v) && v > 0 ? Math.min(4000, Math.max(40, v)) : f);
    const item = {
      id: `b${store.nextId++}`, boardId, kind: input.kind,
      x: input.x || 0, y: input.y || 0, w: size(input.w, 220), h: size(input.h, 160),
      z: top + 1, data: clone(data), hasImage: false, createdAt: Date.now(),
    };
    store.boardItems.push(item);
    touchBoard(boardId);
    return clone(item);
  },
  update_board_item: ({ id, patch }) => {
    const item = store.boardItems.find((i) => i.id === id);
    if (!item) throw new Error("This item is no longer on the board.");
    const size = (v, f) => (Number.isFinite(v) && v > 0 ? Math.min(4000, Math.max(40, v)) : f);
    if (patch.x != null) item.x = patch.x;
    if (patch.y != null) item.y = patch.y;
    if (patch.w != null) item.w = size(patch.w, item.w);
    if (patch.h != null) item.h = size(patch.h, item.h);
    if (patch.data) item.data = clone(patch.data);
    if (patch.toFront) {
      const top = Math.max(0, ...store.boardItems.filter((i) => i.boardId === item.boardId).map((i) => i.z));
      if (top !== item.z) item.z = top + 1;
    }
    touchBoard(item.boardId);
    return clone(item);
  },
  delete_board_item: ({ id }) => {
    const gone = store.boardItems.find((i) => i.id === id);
    if (!gone) throw new Error("This item is no longer on the board.");
    touchBoard(gone.boardId);
    store.boardItems = store.boardItems.filter((i) => i.id !== id);
    store.covers.delete(`board:${id}`);
  },
  set_board_image: ({ id, bytes }) => {
    const item = store.boardItems.find((i) => i.id === id);
    if (!item) throw new Error("This item is no longer on the board.");
    if (!bytes || !bytes.length || !sniffImage(bytes)) throw new Error("This file is not an image.");
    store.covers.set(`board:${id}`, bytes);
    item.hasImage = true;
    return clone(item);
  },
  get_board_image: ({ id }) => {
    const bytes = store.covers.get(`board:${id}`);
    if (!bytes) throw new Error("This picture no longer exists.");
    return Uint8Array.from(bytes).buffer;
  },

  // ---------- a project's log ----------
  list_project_log: ({ projectId }) =>
    store.projectLog
      .filter((e) => e.projectId === projectId)
      .sort((a, b) => b.at - a.at || b.seq - a.seq)
      .map(logOut),
  add_log_entry: ({ projectId, text }) => {
    if (!store.projects.some((p) => p.id === projectId)) throw new Error("This project no longer exists.");
    const e = { id: `lg${store.nextId++}`, projectId, at: Date.now(), text: String(text || "").trim().slice(0, 10000), milestone: false, photoPath: "", seq: store.nextId };
    store.projectLog.push(e);
    return logOut(e);
  },
  update_log_entry: ({ id, text, at }) => {
    const e = store.projectLog.find((x) => x.id === id);
    if (!e) throw new Error("This log entry no longer exists.");
    if (!(at > 0)) throw new Error("Date needed.");
    e.text = String(text || "").trim().slice(0, 10000);
    e.at = at;
    return logOut(e);
  },
  delete_log_entry: ({ id }) => {
    if (!store.projectLog.some((x) => x.id === id)) throw new Error("This log entry no longer exists.");
    store.covers.delete(`log:${id}`);
    store.projectLog = store.projectLog.filter((x) => x.id !== id);
  },
  set_log_photo: ({ id, bytes }) => {
    const e = store.projectLog.find((x) => x.id === id);
    if (!e) throw new Error("This log entry no longer exists.");
    if (!bytes || !bytes.length || !sniffImage(bytes)) throw new Error("This file is not an image.");
    store.covers.set(`log:${id}`, Uint8Array.from(bytes));
    e.photoPath = `${id}.jpg`;
  },
  get_log_photo: ({ id }) => {
    const bytes = store.covers.get(`log:${id}`);
    if (!bytes) throw new Error("This entry has no photo.");
    return Uint8Array.from(bytes).buffer;
  },
  remove_log_photo: ({ id }) => {
    const e = store.projectLog.find((x) => x.id === id);
    if (!e) throw new Error("This log entry no longer exists.");
    store.covers.delete(`log:${id}`);
    e.photoPath = "";
  },

  // ---------- gauge swatches ----------
  list_swatches: () => [...store.swatches].sort((a, b) => b.madeAt - a.madeAt || b.addedAt - a.addedAt).map(swatchOut),
  add_swatch: ({ input }) => {
    const now = Date.now();
    const clean = cleanSwatch(input);
    const s = { id: `sw${store.nextId++}`, ...clean, madeAt: clean.madeAt ?? now, photoPath: "", addedAt: now };
    store.swatches.push(s);
    return swatchOut(s);
  },
  update_swatch: ({ id, input }) => {
    const s = store.swatches.find((x) => x.id === id);
    if (!s) throw new Error("This swatch no longer exists.");
    const clean = cleanSwatch(input);
    Object.assign(s, clean, { madeAt: clean.madeAt ?? s.madeAt });
    return swatchOut(s);
  },
  delete_swatch: ({ id }) => {
    if (!store.swatches.some((x) => x.id === id)) throw new Error("This swatch no longer exists.");
    store.covers.delete(`swatch:${id}`);
    store.swatches = store.swatches.filter((x) => x.id !== id);
  },
  set_swatch_photo: ({ id, bytes }) => {
    const s = store.swatches.find((x) => x.id === id);
    if (!s) throw new Error("This swatch no longer exists.");
    if (!bytes || !bytes.length || !sniffImage(bytes)) throw new Error("This file is not an image.");
    store.covers.set(`swatch:${id}`, Uint8Array.from(bytes));
    s.photoPath = `${id}.jpg`;
  },
  get_swatch_photo: ({ id }) => {
    const bytes = store.covers.get(`swatch:${id}`);
    if (!bytes) throw new Error("This swatch has no photo.");
    return Uint8Array.from(bytes).buffer;
  },
  remove_swatch_photo: ({ id }) => {
    const s = store.swatches.find((x) => x.id === id);
    if (!s) throw new Error("This swatch no longer exists.");
    store.covers.delete(`swatch:${id}`);
    s.photoPath = "";
  },

  // ---------- used up ----------
  set_yarn_used_up: ({ id, used }) => {
    const y = store.yarns.find((x) => x.id === id);
    if (!y) throw new Error("This yarn no longer exists.");
    const left = y.lots.reduce((n, l) => n + lotGrams(l, y), 0);
    if (used && !y.usedUpAt && left > 0) recordUse(y, null, Date.now(), left, "used-up");
    if (!used) {
      const last = store.yarnUsage.filter((u) => u.yarnId === id && u.source === "used-up").sort((a, b) => b.at - a.at)[0];
      store.yarnUsage = store.yarnUsage.filter((u) => u !== last);
    }
    y.usedUpAt = used ? (y.usedUpAt ?? Date.now()) : null;
    return withYarnTotals(y);
  },
  list_yarn_usage: () => [...store.yarnUsage].sort((a, b) => b.at - a.at).map(clone),
  // ---------- colourwork charts ----------
  list_charts: () => [...store.charts].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt).map(clone),
  get_chart: ({ id }) => clone(findChart(id)),
  add_chart: ({ input }) => {
    const now = Date.now();
    const c = { id: `ch${store.nextId++}`, ...cleanChart(input), createdAt: now, updatedAt: now };
    store.charts.push(c);
    return clone(c);
  },
  update_chart: ({ id, input }) => {
    const c = findChart(id);
    // Strictly later, so "the most recently changed first" holds even within a millisecond.
    Object.assign(c, cleanChart(input), { updatedAt: Math.max(Date.now(), c.updatedAt + 1) });
    return clone(c);
  },
  delete_chart: ({ id }) => {
    findChart(id);
    store.charts = store.charts.filter((x) => x.id !== id);
    // The projects knitted from it are knitted from none now (db::delete_chart).
    for (const p of store.projects) if (p.chartId === id) p.chartId = "";
  },
  // The save dialog: the bytes come raw, the kind and name in headers. A test
  // sets window.__nextSavePath (null cancels); the last export is kept.
  save_file: (bytes, options) => {
    const headers = options?.headers ?? {};
    const kind = headers["x-kind"];
    const magic = kind === "pdf" ? [0x25, 0x50, 0x44, 0x46, 0x2d] : kind === "png" ? [0x89, 0x50, 0x4e, 0x47] : null;
    if (!magic) throw new Error("Only a PDF or a PNG picture is saved this way.");
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    if (!magic.every((b, i) => data[i] === b)) throw new Error(`That is not a ${kind === "pdf" ? "PDF" : "PNG picture"}.`);
    window.__lastExport = { kind, name: decodeURIComponent(headers["x-name"] ?? ""), bytes: data };
    return window.__nextSavePath === undefined ? `C:/Charts/${decodeURIComponent(headers["x-name"] ?? "Chart")}.${kind}` : window.__nextSavePath;
  },

  // ---------- people and their measurements ----------
  list_people: () =>
    store.people
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.addedAt - b.addedAt)
      .map(personOut),
  get_person: ({ id }) => personOut(findPerson(id)),
  add_person: ({ input }) => {
    const now = Date.now();
    const p = { id: `pe${store.nextId++}`, ...cleanPerson(input), addedAt: now };
    store.people.push(p);
    store.measurementSets.push({ id: `ms${store.nextId++}`, personId: p.id, measuredAt: now, values: {}, shoeSize: "" });
    return personOut(p);
  },
  update_person: ({ id, input }) => {
    const p = findPerson(id);
    const clean = cleanPerson(input);
    const gone = p.extra.filter((e) => !clean.extra.includes(e)).map((e) => `x:${e}`);
    for (const s of store.measurementSets) if (s.personId === id) for (const k of gone) delete s.values[k];
    Object.assign(p, clean);
    return personOut(p);
  },
  delete_person: ({ id }) => {
    findPerson(id);
    for (const pr of store.projects) if (pr.personId === id) pr.personId = null;
    store.measurementSets = store.measurementSets.filter((s) => s.personId !== id);
    store.people = store.people.filter((p) => p.id !== id);
  },
  add_measurement_set: ({ personId, input }) => {
    const p = findPerson(personId);
    store.measurementSets.push({ id: `ms${store.nextId++}`, personId, ...cleanSet(input, p.extra) });
    return personOut(p);
  },
  update_measurement_set: ({ id, input }) => {
    const s = setOwner(id);
    const p = findPerson(s.personId);
    Object.assign(s, cleanSet(input, p.extra));
    return personOut(p);
  },
  delete_measurement_set: ({ id }) => {
    const s = setOwner(id);
    store.measurementSets = store.measurementSets.filter((x) => x.id !== id);
    return personOut(findPerson(s.personId));
  },
  set_project_person: ({ projectId, personId }) => {
    const pr = store.projects.find((x) => x.id === projectId);
    if (personId) findPerson(personId);
    if (!pr) throw new Error("This project no longer exists.");
    pr.personId = personId || null;
    return projectOut(pr);
  },
  // As backup.rs: the save dialog answered by store.backupTo (null: cancelled),
  // progress polled while it runs, and the last one remembered.
  make_backup: async ({ name }) => {
    store.backupName = name;
    const to = store.backupTo === undefined ? `D:/Backups/${name}` : store.backupTo;
    if (!to) return null;
    const total = store.patterns.length + 1;
    for (let done = 0; done <= total; done++) {
      store.backupProgress = { running: true, done, total };
      await new Promise((r) => setTimeout(r, 120));
    }
    store.backupProgress = { running: false, done: 0, total: 0 };
    store.lastBackup = { path: to, at: Date.now(), files: total, bytes: 6100000000 };
    return clone(store.lastBackup);
  },
  backup_progress: () => clone(store.backupProgress ?? { running: false, done: 0, total: 0 }),
  // As backup.rs: the open dialog answered by store.restoreFrom (null:
  // cancelled), what is here saved first, then read back; store.restoreError
  // fails it. Nothing is replaced here: the app would start again.
  restore_backup: async ({ beforeName }) => {
    store.restoreBeforeName = beforeName;
    const from = store.restoreFrom === undefined ? "D:/Backups/Shiny Knitting backup 2026-10-01.zip" : store.restoreFrom;
    if (!from) return null;
    if (store.restoreError) throw new Error(store.restoreError);
    for (const restoring of [false, true]) {
      for (let done = 0; done <= 3; done++) {
        store.backupProgress = { running: true, done, total: 3, restoring };
        await new Promise((r) => setTimeout(r, 150));
      }
    }
    store.backupProgress = { running: false, done: 0, total: 0 };
    // Beside the backup: its folder, the name of what was saved first.
    return { from, savedTo: from.slice(0, from.lastIndexOf("/") + 1) + beforeName, files: 42 };
  },
  restart_app: () => {
    store.restarted = (store.restarted ?? 0) + 1;
  },
  last_backup: () => clone(store.lastBackup ?? null),
  get_currency: () => store.currency ?? "EUR",
  get_hour_rate: () => store.hourRate ?? null,
  save_hour_rate: ({ rate }) => {
    store.hourRate = cents(rate);
    return store.hourRate;
  },
  save_currency: ({ code }) => {
    const c = String(code).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(c)) throw new Error("Currency must be a three-letter code: EUR, USD, GBP…");
    store.currency = c;
    return c;
  },
  // As db::set_pattern_price: to the cent, or not said.
  set_pattern_price: ({ id, price }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error(`pattern not found: ${id}`);
    p.price = cents(price);
    return clone(p);
  },
  // ---------- knitting time, as db's knit_sessions ----------
  list_knit_sessions: ({ projectId }) =>
    clone((store.knitSessions ?? []).filter((s) => !projectId || s.projectId === projectId).sort((a, b) => b.startedAt - a.startedAt)),
  running_knit_session: () => clone((store.knitSessions ?? []).find((s) => s.endedAt === null) ?? null),
  start_knitting: ({ projectId }) => {
    const p = store.projects.find((x) => x.id === projectId);
    if (!p) throw new Error("This project no longer exists.");
    if (!isLive(p.status)) throw new Error("Finished or frogged projects can't be timed; time can be added by hand.");
    const now = Date.now();
    store.knitSessions = store.knitSessions ?? [];
    for (const s of store.knitSessions) if (s.endedAt === null) Object.assign(s, { endedAt: Math.max(s.startedAt, s.pausedAt ?? now), pausedAt: null });
    const s = { id: `ks${store.nextId++}`, projectId, startedAt: now, endedAt: null, pausedMs: 0, pausedAt: null };
    store.knitSessions.push(s);
    return clone(s);
  },
  stop_knitting: () => {
    const s = (store.knitSessions ?? []).find((x) => x.endedAt === null);
    if (!s) return null;
    s.endedAt = Math.max(s.startedAt, s.pausedAt ?? Date.now());
    s.pausedAt = null;
    return clone(s);
  },
  pause_knitting: () => {
    const s = (store.knitSessions ?? []).find((x) => x.endedAt === null);
    if (!s) return null;
    if (s.pausedAt == null) s.pausedAt = Math.max(s.startedAt, Date.now());
    return clone(s);
  },
  resume_knitting: () => {
    const s = (store.knitSessions ?? []).find((x) => x.endedAt === null);
    if (!s) return null;
    if (s.pausedAt != null) {
      s.pausedMs = (s.pausedMs ?? 0) + Math.max(0, Date.now() - s.pausedAt);
      s.pausedAt = null;
    }
    return clone(s);
  },
  stop_knitting_at: ({ at }) => {
    const s = (store.knitSessions ?? []).find((x) => x.endedAt === null);
    if (!s) return null;
    const ended = Math.min(Math.max(at, s.startedAt), Math.max(s.pausedAt ?? Date.now(), s.startedAt));
    s.pausedAt = null;
    if (ended - s.startedAt - (s.pausedMs ?? 0) < 60000) {
      store.knitSessions = store.knitSessions.filter((x) => x.id !== s.id);
      return null;
    }
    s.endedAt = ended;
    return clone(s);
  },
  add_knit_time: ({ projectId, startedAt, seconds }) => {
    if (!store.projects.some((x) => x.id === projectId)) throw new Error("This project no longer exists.");
    const endedAt = knitSitting(startedAt, seconds);
    const s = { id: `ks${store.nextId++}`, projectId, startedAt, endedAt };
    (store.knitSessions = store.knitSessions ?? []).push(s);
    return clone(s);
  },
  change_knit_session: ({ id, startedAt, seconds }) => {
    const s = (store.knitSessions ?? []).find((x) => x.id === id);
    if (!s) throw new Error("This session no longer exists.");
    Object.assign(s, { startedAt, endedAt: knitSitting(startedAt, seconds), pausedMs: 0, pausedAt: null });
    return clone(s);
  },
  delete_knit_session: ({ id }) => {
    const before = (store.knitSessions ?? []).length;
    store.knitSessions = (store.knitSessions ?? []).filter((x) => x.id !== id);
    if (store.knitSessions.length === before) throw new Error("This session no longer exists.");
  },
  // As db::set_pattern_size: a place among the sizes, 0 to 30, or none.
  set_pattern_size: ({ id, index }) => {
    const p = store.patterns.find((x) => x.id === id);
    if (!p) throw new Error(`pattern not found: ${id}`);
    if (index != null && !(Number.isInteger(index) && index >= 0 && index <= 30)) throw new Error("The size must be one of the pattern's sizes.");
    p.sizeIndex = index ?? null;
    return clone(p);
  },
  get_measure_unit: () => store.measureUnit ?? "cm",
  save_measure_unit: ({ unit }) => {
    store.measureUnit = unit;
    return unit;
  },

  // ---------- shops and the wishlist ----------
  list_shops: () =>
    store.shops
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.addedAt - b.addedAt)
      .map(shopOut),
  add_shop: ({ input }) => {
    const sh = { id: `shop-${store.nextId++}`, ...cleanShop(input), addedAt: Date.now() };
    store.shops.push(sh);
    return shopOut(sh);
  },
  update_shop: ({ id, input }) => {
    const sh = store.shops.find((x) => x.id === id);
    if (!sh) throw new Error("This shop no longer exists.");
    Object.assign(sh, cleanShop(input));
    return shopOut(sh);
  },
  delete_shop: ({ id }) => {
    if (!store.shops.some((x) => x.id === id)) throw new Error("This shop no longer exists.");
    for (const w of store.wishes) if (w.shopId === id) w.shopId = null;
    store.shops = store.shops.filter((x) => x.id !== id);
  },
  list_wishes: () =>
    store.wishes
      .slice()
      .sort((a, b) => Number(a.gotAt !== null) - Number(b.gotAt !== null) || (b.gotAt ?? 0) - (a.gotAt ?? 0) || b.addedAt - a.addedAt)
      .map(wishOut),
  add_wish: ({ input }) => {
    const w = { id: `wish-${store.nextId++}`, ...cleanWish(input), gotAt: null, addedAt: Date.now() };
    store.wishes.push(w);
    return wishOut(w);
  },
  update_wish: ({ id, input }) => {
    const w = store.wishes.find((x) => x.id === id);
    if (!w) throw new Error("This item is no longer on the wishlist.");
    Object.assign(w, cleanWish(input));
    return wishOut(w);
  },
  set_wish_got: ({ id, got }) => {
    const w = store.wishes.find((x) => x.id === id);
    if (!w) throw new Error("This item is no longer on the wishlist.");
    w.gotAt = got ? Date.now() : null;
    if (!got) w.stashedAt = null;
    return wishOut(w);
  },
  set_wish_stashed: ({ id }) => {
    const w = store.wishes.find((x) => x.id === id);
    if (!w) throw new Error("This item is no longer on the wishlist.");
    const now = Date.now();
    w.gotAt = w.gotAt ?? now;
    w.stashedAt = now;
    return wishOut(w);
  },
  delete_wish: ({ id }) => {
    if (!store.wishes.some((x) => x.id === id)) throw new Error("This item is no longer on the wishlist.");
    store.covers.delete(`wish:${id}`);
    store.wishes = store.wishes.filter((x) => x.id !== id);
  },
  set_wish_photo: ({ id, bytes }) => {
    const w = store.wishes.find((x) => x.id === id);
    if (!w) throw new Error("This item is no longer on the wishlist.");
    if (!bytes || !bytes.length || !sniffImage(bytes)) throw new Error("This file is not an image.");
    store.covers.set(`wish:${id}`, Uint8Array.from(bytes));
    w.photoPath = `${id}.jpg`;
  },
  get_wish_photo: ({ id }) => {
    const bytes = store.covers.get(`wish:${id}`);
    if (!bytes) throw new Error("This has no picture.");
    return Uint8Array.from(bytes).buffer;
  },
  remove_wish_photo: ({ id }) => {
    const w = store.wishes.find((x) => x.id === id);
    if (!w) throw new Error("This item is no longer on the wishlist.");
    store.covers.delete(`wish:${id}`);
    w.photoPath = "";
  },
  // Pages are not fetched: a test seeds what a page says in
  // window.__linkPages, by address, as a preview or as the error to give.
  // Each read is recorded in window.__linkReads.
  fetch_link_preview: ({ url }) => {
    const clean = webAddress(url);
    if (!clean) throw new Error("Paste a link first.");
    (window.__linkReads ??= []).push(clean);
    const page = (window.__linkPages ?? {})[clean];
    if (page === undefined) throw new Error("The page could not be reached. Check the link and the internet connection.");
    if (typeof page === "string") throw new Error(page);
    return clone({ url: clean, title: "", brand: "", price: "", imageUrl: "", siteName: "", ...page });
  },
  // A shop's name, seeded by site in window.__shopNames: a name, or false for
  // a shop that refuses to be read. A site not seeded does not say its name.
  fetch_shop_name: ({ url }) => {
    const clean = webAddress(url);
    if (!clean) throw new Error("Shop web address needed first.");
    const site = clean.split("://")[1].split(/[/?#:]/)[0].toLowerCase().replace(/^www[.]/, "");
    (window.__shopLookups ??= []).push(site);
    const named = (window.__shopNames ?? {})[site];
    if (named === false) throw new Error("The page answered 403.");
    return named ?? "";
  },
  // Any picture address answers with a small drawn picture.
  fetch_link_image: async ({ url }) => {
    if (!webAddress(url)) throw new Error("There is no picture to fetch.");
    const canvas = document.createElement("canvas");
    canvas.width = 48;
    canvas.height = 48;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#c98bd0";
    ctx.fillRect(0, 0, 48, 48);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return await blob.arrayBuffer();
  },

  // ---------- inspiration boards ----------
  list_inspiration_boards: () =>
    [...store.inspirationBoards].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt).map(inspirationOut),
  get_inspiration_board: ({ id }) => {
    const b = store.inspirationBoards.find((x) => x.id === id);
    if (!b) throw new Error("This board no longer exists.");
    return inspirationOut(b);
  },
  add_inspiration_board: ({ name }) => {
    const now = Date.now();
    const b = { id: `ib${store.nextId++}`, name: boardName(name), createdAt: now, updatedAt: now };
    store.inspirationBoards.push(b);
    return inspirationOut(b);
  },
  rename_inspiration_board: ({ id, name }) => {
    const b = store.inspirationBoards.find((x) => x.id === id);
    if (!b) throw new Error("This board no longer exists.");
    b.name = boardName(name);
    b.updatedAt = Date.now();
    return inspirationOut(b);
  },
  delete_inspiration_board: ({ id }) => {
    if (!store.inspirationBoards.some((x) => x.id === id)) throw new Error("This board no longer exists.");
    for (const item of store.boardItems.filter((i) => i.boardId === id)) store.covers.delete(`board:${item.id}`);
    store.boardItems = store.boardItems.filter((i) => i.boardId !== id);
    store.inspirationBoards = store.inspirationBoards.filter((x) => x.id !== id);
  },

  // ---------- yarn stash ----------
  //
  // The lot reconcile, the family derivation and the cascade delete live in
  // the backend, so the stub reimplements them rather than trusting what it
  // is sent. A stored lot keeps only what the backend owns; derived figures
  // and ids are recomputed here.
  list_yarns: ({ filter }) => {
    // The stash by default; the used up (its history) when asked; or both.
    let out = store.yarns.filter((y) => (filter?.used === "all" ? true : filter?.used === "history" ? !!y.usedUpAt : !y.usedUpAt));
    if (filter?.search) {
      const t = filter.search.toLowerCase();
      out = out.filter(
        (y) =>
          y.name.toLowerCase().includes(t) ||
          y.brand.toLowerCase().includes(t) ||
          y.colourway.toLowerCase().includes(t) ||
          y.notes.toLowerCase().includes(t) ||
          (y.plans || []).some((p) => p.title.toLowerCase().includes(t)),
      );
    }
    // Several families mean "any of these", as in list_patterns.
    if (filter?.yarnWeight?.length) {
      out = out.filter((y) => filter.yarnWeight.includes(yarnFamily(y.yarnWeight)));
    }
    out.sort((a, b) => b.addedAt - a.addedAt);
    return out.map(withYarnTotals);
  },
  get_yarn: ({ id }) => {
    const y = store.yarns.find((x) => x.id === id);
    // As with patterns: a missing row is an error, not a null.
    if (!y) throw new Error(`yarn not found: ${id}`);
    return withYarnTotals(y);
  },
  add_yarn: ({ input }) => {
    const id = `y${store.nextId++}`;
    const y = {
      id,
      name: input.name,
      brand: input.brand || "",
      colourway: input.colourway || "",
      yarnWeight: input.yarnWeight || "",
      metresPerBall: input.metresPerBall || 0,
      gramsPerBall: input.gramsPerBall || 0,
      photoPath: "",
      notes: input.notes || "",
      fibres: tidyFibres(input.fibres),
      superwash: !!input.superwash,
      plans: tidyPlans(input.plans),
      addedAt: Date.now(),
      lots: (input.lots || []).map((lot) => ({
        id: `l${store.nextId++}`,
        yarnId: id,
        dyeLot: lot.dyeLot || "",
        balls: lot.balls || 0,
        gramsLeft: isWeighed(lot) ? lot.gramsLeft || 0 : 0,
        weighed: isWeighed(lot),
        location: lot.location || "",
        boughtAt: lot.boughtAt ?? null,
        leftover: !!lot.leftover,
        boughtGrams: boughtGramsOf(lot),
      })),
    };
    if (input.details) setYarnDetails(y.brand, y.name, input.details);
    store.yarns.push(y);
    return withYarnTotals(y);
  },
  update_yarn: ({ yarn }) => {
    const i = store.yarns.findIndex((x) => x.id === yarn.id);
    if (i < 0) throw new Error(`yarn not found: ${yarn.id}`);
    const existing = store.yarns[i];
    // The lot reconcile: an id that comes back is kept, a stored lot missing
    // from the list is gone, and a lot without an id is new.
    const lots = (yarn.lots || []).map((lot) => ({
      id: lot.id || `l${store.nextId++}`,
      yarnId: yarn.id,
      dyeLot: lot.dyeLot || "",
      balls: lot.balls || 0,
      gramsLeft: isWeighed(lot) ? lot.gramsLeft || 0 : 0,
      weighed: isWeighed(lot),
      location: lot.location || "",
      boughtAt: lot.boughtAt ?? null,
      leftover: !!lot.leftover,
      boughtGrams: boughtGramsOf(lot),
    }));
    const next = {
      ...clone(yarn),
      plans: tidyPlans(yarn.plans),
      lots,
      // addedAt, photoPath and usedUpAt are the backend's, not the client's
      // to rewrite (db::update_yarn writes none of them). The lots are the
      // whole list, as there: one left out is removed.
      addedAt: existing.addedAt,
      photoPath: existing.photoPath,
      usedUpAt: existing.usedUpAt ?? null,
    };
    // The store holds no derived fields; they are computed on read.
    delete next.yarnWeightFamily;
    delete next.gramsLeft;
    delete next.ballsTotal;
    delete next.metresLeft;
    delete next.projects;
    delete next.details;
    if (yarn.details) setYarnDetails(next.brand, next.name, yarn.details);
    store.yarns[i] = next;
    return withYarnTotals(next);
  },
  delete_yarn: ({ id }) => {
    // Its swatches stay, and still say what they were knitted in.
    const gone = store.yarns.find((y) => y.id === id);
    // As db::delete_yarn: a yarn that is not there is an error.
    if (!gone) throw new Error(`yarn not found: ${id}`);
    for (const s of store.swatches) {
      if (s.yarnId !== id) continue;
      s.yarnText = `${[gone.brand, gone.name].filter(Boolean).join(" ")}${gone.colourway ? `, ${gone.colourway}` : ""}`;
      s.yarnId = null;
    }
    store.yarns = store.yarns.filter((y) => y.id !== id);
    store.projectYarns = store.projectYarns.filter((e) => e.yarnId !== id);
    // The photo goes too, as deleting a pattern takes its cover.
    store.covers.delete(id);
  },
  yarn_facets: () =>
    // Every family in the table, whether or not it is used, in table order.
    YARN_FAMILIES.map(([key, label]) => ({
      key,
      label,
      count: store.yarns.filter((y) => !y.usedUpAt && yarnFamily(y.yarnWeight) === key).length,
    })),
  set_yarn_photo: ({ yarnId, bytes }) => {
    // Same rules as set_cover: content is checked, not trusted.
    if (!bytes || bytes.length === 0) throw new Error("That file is empty.");
    if (bytes.length > 20 * 1024 * 1024) {
      throw new Error("That image is too large to be a photo (limit 20 MB).");
    }
    const found = sniffImage(bytes);
    if (!found) throw new Error("This file is not an image.");
    const y = store.yarns.find((x) => x.id === yarnId);
    if (!y) throw new Error(`yarn not found: ${yarnId}`);
    const [ext, mime] = found;
    const fileName = `${yarnId}.${ext}`;
    y.photoPath = fileName;
    store.covers.set(yarnId, bytes);
    return { yarnId, fileName, bytes, mime };
  },
  get_yarn_photo: ({ yarnId }) => {
    const bytes = store.covers.get(yarnId);
    if (!bytes) throw new Error("This yarn has no photo.");
    // Raw bytes, as the real command returns them.
    return Uint8Array.from(bytes).buffer;
  },
  remove_yarn_photo: ({ yarnId }) => {
    store.covers.delete(yarnId);
    const y = store.yarns.find((x) => x.id === yarnId);
    if (y) y.photoPath = "";
  },

  // ---------- AI metadata ----------
  get_ai_settings: () => {
    if (!store.aiSettings) {
      store.aiSettings = {
        enabled: false,
        baseUrl: "",
        model: "",
        fallbackModel: "",
        hasApiKey: false,
        isLocal: false,
        applyAutomatically: true,
        skipExisting: true,
        maxCharacters: 4000,
        reasoningEffort: "low",
        rescanExisting: false,
        revision: "r0",
      };
    }
    return clone(store.aiSettings);
  },
  // Every save is a new revision, as commands.rs::ai_settings_revision.
  save_ai_settings: ({ settings, apiKey }) => {
    store.aiRevision = (store.aiRevision ?? 0) + 1;
    // As commands.rs: only whether there is a key goes back, never a key sent in the settings.
    const { apiKey: _ignored, ...view } = settings;
    store.aiSettings = { ...view, hasApiKey: !!(apiKey || settings.hasApiKey), revision: `r${store.aiRevision}` };
    if (apiKey) store.apiKey = apiKey;
    return clone(store.aiSettings);
  },
  // As commands.rs: the draft is tested and never saved. What was tested is
  // kept in store.lastAiTest; an address with "fail" in it fails.
  test_ai_connection: ({ settings, apiKey } = {}) => {
    const tested = settings ?? store.aiSettings;
    store.lastAiTest = { baseUrl: tested?.baseUrl ?? "", model: tested?.model ?? "", apiKey: apiKey ?? null };
    if (/fail/.test(tested?.baseUrl ?? "")) throw new Error("Could not reach the server.");
    return {
      ok: true,
      modelCount: 2,
      models: [
        { id: "Qwen3.6-27B", label: "Qwen3.6-27B" },
        { id: "Qwen3.8-27B", label: "Qwen3.8-27B" },
      ],
    };
  },
  // As ball_band.rs: what store.ballBand says (store.ballBandError fails
  // it), with the picture it was sent kept to look at.
  read_ball_band: async ({ image }) => {
    if (!store.aiSettings?.enabled) throw new Error("Reading with a model is switched off in Settings.");
    store.ballBandImage = image;
    await new Promise((r) => setTimeout(r, 200));
    if (store.ballBandError) throw new Error(store.ballBandError);
    return clone(store.ballBand);
  },
  suggest_metadata: async ({ patternId, excerpt, images, pages, revision }) => {
    if (!store.aiSettings?.enabled) throw new Error("Describing with a model is switched off in Settings.");
    const p = store.patterns.find((x) => x.id === patternId);
    if (!p) throw new Error("not found");
    // As the backend's columns, never missing: no notes is "", no tags [].
    p.notes = String(p.notes ?? "");
    p.tags = Array.isArray(p.tags) ? p.tags : [];
    // Confirmed against other settings: nothing sent, as commands.rs.
    if (revision != null && revision !== (store.aiSettings.revision ?? "r0")) {
      return { patternId, patternTitle: p.title, failed: true, error: "The model settings were changed after this was confirmed.", suggestion: {}, before: clone(p), after: clone(p), changedFields: [], applied: false, settingsChanged: true };
    }
    (store.aiSent ??= []).push({ patternId, baseUrl: store.aiSettings.baseUrl });
    // A model's time, when a check needs a run to be caught in the middle.
    if (store.aiDelay) await new Promise((r) => setTimeout(r, store.aiDelay));
    // Record what the frontend actually sent, so the image fallback can be
    // checked without a model server: a scan should arrive as pictures, and a
    // readable pattern should arrive as text and nothing else.
    store.lastAiRequest = {
      patternId,
      excerptLength: (excerpt || "").trim().length,
      images: (images || []).length,
      imageBytes: (images || []).reduce((n, i) => n + i.length, 0),
      pages: pages ?? null,
    };
    const before = clone(p);
    const skip = store.aiSettings?.skipExisting !== false;
    const suggestion = {
      designer: "Jess Leslie",
      difficulty: "intermediate",
      needleSize: "2.25mm",
      yarnWeight: "fingering",
      yarn: "Shetland wool",
      tags: ["lace", "socks", "chart"],
      summary: "A fine gauge lace sock worked from a chart.",
      // The stub's model takes a long file for a book, unless told to say no
      // (store.aiSaysBook); as the backend, 50 pages or more is one anyway.
      book: (store.aiSaysBook ?? (pages ?? 0) > 30) || (pages ?? 0) >= 50,
      // The yarns and amounts per size, when a suite sets store.aiYarnNeeds
      // (already tidied, as ai::yarn_needs::parse leaves them).
      yarnNeeds: store.aiYarnNeeds ? clone(store.aiYarnNeeds) : { sizes: [], yarns: [] },
    };
    // The merge below mirrors ai::metadata::apply_to exactly: with skipExisting
    // on, a field the user already filled in is left alone; the yarn line and
    // the tags are merged regardless, because they lose nothing.
    const keepExisting = (current) => skip && String(current || "").trim() !== "";
    const after = clone(p);
    if (!keepExisting(p.designer) && suggestion.designer) after.designer = suggestion.designer;
    if (!keepExisting(p.difficulty) && suggestion.difficulty) after.difficulty = suggestion.difficulty;
    if (!keepExisting(p.needleSize) && suggestion.needleSize) after.needleSize = suggestion.needleSize;
    if (!keepExisting(p.yarnWeight) && suggestion.yarnWeight) {
      after.yarnWeight = suggestion.yarnWeight;
      // The family is derived, so it follows the weight rather than being
      // asked of the model.
      after.yarnWeightFamily = yarnFamily(suggestion.yarnWeight);
    }
    // The yarns go as a whole, kept when already read (unless overwriting).
    if (suggestion.yarnNeeds.yarns.length && !(skip && p.yarnNeeds?.yarns?.length)) after.yarnNeeds = clone(suggestion.yarnNeeds);
    // The summary becomes the notes only when there is nothing there yet;
    // first, so empty notes take the yarn line below it.
    if (suggestion.summary && after.notes.trim() === "") after.notes = suggestion.summary;
    // Yarn is folded into the notes, below anything already there.
    if (suggestion.yarn && !p.notes.includes(suggestion.yarn)) {
      after.notes = after.notes.trim() === ""
        ? `Yarn: ${suggestion.yarn}`
        : `${after.notes.trimEnd()}\nYarn: ${suggestion.yarn}`;
    }
    // Tags are a set, not a value: merge rather than replace, so a tag the
    // user added is never lost.
    if (suggestion.tags.length) {
      const merged = [...after.tags];
      for (const tag of suggestion.tags) {
        if (!merged.some((t) => t.toLowerCase() === tag.toLowerCase())) merged.push(tag);
      }
      merged.sort(byCode);
      after.tags = [...new Set(merged)];
    }
    // A book, or any EPUB, is tagged so (ai::metadata::apply_to).
    if ((suggestion.book || p.format === "epub") && !after.tags.some((t) => t.toLowerCase() === "book")) {
      after.tags = [...after.tags, "book"].sort(byCode);
    }

    // Mirrors ai::metadata::changed_fields, including naming a notes change by
    // what caused it.
    const changed = [];
    if (before.designer !== after.designer) changed.push("Designer");
    if (before.difficulty !== after.difficulty) changed.push("Difficulty");
    if (before.needleSize !== after.needleSize) changed.push("Needle size");
    if (before.yarnWeight !== after.yarnWeight) changed.push("Yarn weight");
    if (JSON.stringify(before.yarnNeeds ?? null) !== JSON.stringify(after.yarnNeeds ?? null)) changed.push("Yarn amounts");
    if (JSON.stringify(before.tags) !== JSON.stringify(after.tags)) changed.push("Tags");
    if (before.notes !== after.notes) {
      changed.push(
        after.notes.includes("Yarn:") && !before.notes.includes("Yarn:") ? "Yarn" : "Summary",
      );
    }

    let applied = false;
    if (store.aiSettings?.applyAutomatically !== false && changed.length) {
      const i = store.patterns.findIndex((x) => x.id === patternId);
      store.patterns[i] = clone(after);
      store.aiHistory.set(patternId, { before, after: clone(after) });
      applied = true;
    }
    return {
      patternId,
      patternTitle: p.title,
      failed: false,
      error: "",
      suggestion,
      before,
      after,
      changedFields: changed,
      applied,
    };
  },
  apply_suggestion: ({ patternId, after }) => {
    const i = store.patterns.findIndex((x) => x.id === patternId);
    if (i < 0) throw new Error(`pattern not found: ${patternId}`);
    const before = clone(store.patterns[i]);
    const merged = clone(store.patterns[i]);
    // As commands::apply_suggestion_to: only the fields the model may change,
    // the yarn weight among them, its family re-derived; nothing changed is
    // no undo point.
    for (const f of ["designer", "difficulty", "needleSize", "yarnWeight", "notes"]) merged[f] = after[f];
    merged.tags = after.tags;
    if (after.yarnNeeds) merged.yarnNeeds = clone(after.yarnNeeds);
    merged.yarnWeightFamily = yarnFamily(merged.yarnWeight);
    if (JSON.stringify(merged) === JSON.stringify(before)) return before;
    store.patterns[i] = merged;
    store.aiHistory.set(patternId, { before, after: clone(merged) });
    return clone(merged);
  },
  undo_last_ai_change: ({ patternId }) => {
    const entry = store.aiHistory.get(patternId);
    if (!entry) return null;
    const i = store.patterns.findIndex((x) => x.id === patternId);
    const current = clone(store.patterns[i]);
    const restored = clone(entry.before);
    // The restore is written through the same path as any update, so the
    // family is re-derived as the backend's update_pattern does.
    restored.yarnWeightFamily = yarnFamily(restored.yarnWeight);
    store.patterns[i] = restored;
    // Restoring is itself a change and gets its own undo point (commands.rs),
    // so a second undo re-applies the AI change rather than doing nothing.
    store.aiHistory.set(patternId, { before: current, after: clone(restored) });
    return clone(restored);
  },
  has_ai_history: ({ patternId }) => store.aiHistory.has(patternId),
  clear_ai_history: ({ patternId }) => {
    store.aiHistory.delete(patternId);
  },

  // ---------- updates ----------
  //
  // Test fixtures, all on window: __nextUpdate drives check_for_update (null =
  // up to date, an object = the update payload, { error } = reject with that
  // message), and __startupUpdate drives startup_update_check the same way,
  // except unset means the check was skipped. __lastUpdateCheckBeta records
  // the includeBeta a check was run with, and __installedUpdate the installer
  // path install_update was handed.
  get_update_settings: () => {
    if (!store.updateSettings) {
      store.updateSettings = { includeBeta: false, checkOnStartup: true };
    }
    return { ...clone(store.updateSettings), currentVersion: "0.2.1" };
  },
  save_update_settings: (args) => {
    const s = args.settings ?? args;
    store.updateSettings = { includeBeta: !!s.includeBeta, checkOnStartup: !!s.checkOnStartup };
  },
  check_for_update: ({ includeBeta }) => {
    window.__lastUpdateCheckBeta = !!includeBeta;
    const next = window.__nextUpdate ?? null;
    if (next && next.error) throw new Error(next.error);
    return { currentVersion: "0.2.1", checkedAt: Math.floor(Date.now() / 1000), update: next ? clone(next) : null };
  },
  startup_update_check: () => {
    const next = window.__startupUpdate ?? null;
    if (!next) return { skipped: true, currentVersion: null, checkedAt: null, update: null };
    if (next.error) throw new Error(next.error);
    return { skipped: false, currentVersion: "0.2.1", checkedAt: Math.floor(Date.now() / 1000), update: clone(next) };
  },
  download_update: () => FAKE_INSTALLER,
  install_update: ({ path }) => {
    window.__installedUpdate = path;
  },
  // As update.rs: the version before this one (store.previousVersion; none by default).
  previous_version: () => clone(store.previousVersion ?? null),
  // As guard.rs: the window says it opened.
  app_started: () => {
    store.appStarted = (store.appStarted ?? 0) + 1;
  },

  // ---------- bulk add ----------
  //
  // The dialog plugin's open command. Returns whatever the test set on
  // window.__nextDialogPick (a string path, an array, or null for cancel);
  // the default is a cancelled dialog.
  "plugin:dialog|open": () => window.__nextDialogPick ?? null,
  scan_pattern_folder: ({ path }) => {
    const base = trimTrailingSlashes(String(path || ""));
    const entries = seededFolders.get(base) || [];
    return entries
      .filter((rel) => /\.(pdf|epub)$/i.test(rel))
      .map((rel) => ({ path: `${base}/${rel}`, fileName: rel.split("/").pop() }))
      .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  },

  // As commands::upload_pattern: the file raw, as the body; the rest as JSON in a header.
  upload_pattern: (bytes, options) => {
    if (!(bytes instanceof Uint8Array) && !(bytes instanceof ArrayBuffer)) throw new Error("The file arrived in the wrong form.");
    const input = JSON.parse(decodeURIComponent(options?.headers?.["x-input"] ?? ""));
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    window.__lastUpload = { input, bytes: data };
    return handlers.add_pattern({ input: { ...input, sourcePath: undefined, bytes: data } });
  },
  add_pattern: async ({ input }) => {
    // A real macrotask pause per add, so a bulk run yields between items and a
    // click on the panel's Stop button is processed mid-run rather than after
    // the last file — without this, a fast stub makes Stop untestable.
    await new Promise((r) => setTimeout(r, 20));
    // A source path is authoritative about the file's name, as the backend is.
    let fileName = input.fileName ?? "";
    const tags = Array.isArray(input.tags) ? input.tags : [];
    if (input.sourcePath && input.sourcePath.trim()) {
      fileName = input.sourcePath.split(/[\\/]/).pop() || fileName;
    }
    const dot = fileName.lastIndexOf(".");
    const ext = dot >= 0 ? fileName.slice(dot + 1).toLowerCase() : "";
    if (ext !== "pdf" && ext !== "epub") {
      throw new Error(
        `could not determine the file type for .${ext} (only pdf and epub are supported)`,
      );
    }
    // The duplicate rule, mirroring the backend's content-duplicate rejection.
    // The hash is of the source path (see pseudoHash), so the duplicate case
    // reproducible here is adding the same path twice.
    const basis = input.sourcePath && input.sourcePath.trim()
      ? `path:${input.sourcePath}`
      : `bytes:${bytesHash(input.bytes || [])}`;
    const contentHash = pseudoHash(basis);
    // Kept by id: one in the Bin comes back from it, as in commands::add_pattern_to.
    const duplicate = store.contentHashes.get(contentHash);
    if (duplicate && (store.bin ?? []).some((x) => x.id === duplicate)) return handlers.restore_pattern({ id: duplicate });
    const had = store.patterns.find((x) => x.id === duplicate);
    if (had) throw new Error(`already in the library as "${had.title}"`);
    const id = `p${store.nextId++}`;
    const p = {
      id,
      title: input.title,
      designer: input.designer,
      filePath: `library/originals/${id}.${ext}`,
      fileName,
      format: ext,
      status: input.status,
      difficulty: input.difficulty,
      needleSize: input.needleSize,
      yarnWeight: input.yarnWeight || "",
      yarnWeightFamily: yarnFamily(input.yarnWeight),
      // An EPUB is a book from the start, as db::insert_pattern tags it.
      tags: ext === "epub" && !tags.some((t) => t.toLowerCase() === "book") ? [...tags, "book"] : tags,
      notes: input.notes ?? "",
      addedAt: Date.now(),
      lastOpenedAt: null,
      lastPage: 0,
      lastScroll: 0,
      coverPath: "",
    };
    store.patterns.push(p);
    store.contentHashes.set(contentHash, p.id);
    store.progress.set(id, { patternId: id, totalRows: 0, updatedAt: Date.now() });
    store.highlights.set(id, {
      patternId: id, enabled: true, offsetY: 0.35, thickness: 3, width: 0,
      insetX: 24, color: "#e5484d", opacity: 0.3, animate: true, animationMs: 260,
    });
    return clone(p);
  },
};

seed();

// Update fixtures, unset by default: no newer release, no startup update.
window.__nextUpdate = null;
window.__startupUpdate = null;
window.__installedUpdate = null;
window.__lastUpdateCheckBeta = null;

// Expose the store for assertions from the test driver.
window.__store = store;
window.__errors = [];

window.addEventListener("error", (e) => window.__errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) =>
  window.__errors.push(String(e.reason?.message || e.reason)),
);

// Stand in for @tauri-apps/api/core's invoke.
window.__TAURI_INTERNALS__ = {
  invoke(cmd, args, options) {
    const handler = handlers[cmd];
    if (!handler) return Promise.reject(new Error(`no stub for command ${cmd}`));
    // A raw payload (a Uint8Array) comes with its headers in the options.
    try {
      return Promise.resolve(handler(args || {}, options));
    } catch (err) {
      return Promise.reject(err);
    }
  },
  transformCallback(cb) {
    return cb;
  },
};

