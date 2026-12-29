import { invoke } from "@tauri-apps/api/core";

/**
 * Normalises a raw IPC payload into bytes.
 *
 * Commands that return file contents hand back a raw payload, which the
 * webview surfaces as an `ArrayBuffer` or a view over one. Everything
 * downstream wants a `Uint8Array`, and copying a large PDF needlessly is
 * exactly the cost this was changed to avoid, so a view is passed through
 * untouched.
 */
export function toBytes(raw: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  // `ArrayBufferView` is generic over a possibly-shared buffer, but an IPC
  // payload never comes from a SharedArrayBuffer, so this stays a zero-copy
  // view of the received buffer. The cast only settles that for the type
  // checker; the runtime shape is already correct.
  return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength) as Uint8Array<ArrayBuffer>;
}

/** Mirrors `models.rs::Pattern`. */
export interface Pattern {
  id: string;
  title: string;
  designer: string;
  filePath: string;
  fileName: string;
  format: "pdf" | "epub";
  status: string;
  difficulty: string;
  needleSize: string;
  /**
   * Yarn weight as the pattern states it, e.g. "DK" or "100 m/100g". Free
   * text; the family below is derived from it on write.
   */
  yarnWeight: string;
  /** Standard weight family key, e.g. "dk". Empty when unrecognised. */
  yarnWeightFamily: string;
  tags: string[];
  notes: string;
  addedAt: number;
  lastOpenedAt: number | null;
  lastPage: number;
  lastScroll: number;
  /** File name of the cover inside the library's covers folder, or "". */
  coverPath: string;
  /** When it was removed to the Bin; null while it is in the library. */
  removedAt?: number | null;
  /** How far it was zoomed when last read, as a multiple of fit-width; 1 is fit-width. */
  zoom?: number;
  /** Its file is not in the library any more: moved or deleted outside the app. */
  fileMissing?: boolean;
  /** What it cost, in the settings' currency; null when not said. */
  price?: number | null;
  /** The size knitted from it, as its place among its sizes (0 the first); null for none. */
  sizeIndex?: number | null;
  /** The yarn it calls for and how much each size takes, as the model read it; empty when not read. */
  yarnNeeds?: YarnNeeds;
}

/** What a pattern says of its yarn. Mirrors `models.rs::YarnNeeds`. */
export interface YarnNeeds {
  /** As written, in order; empty for one size. */
  sizes: string[];
  /** The main yarn first. */
  yarns: PatternYarn[];
}

/** One yarn a pattern calls for. Mirrors `models.rs::PatternYarn`. */
export interface PatternYarn {
  name: string;
  weight: string;
  weightFamily: string;
  /** A ball's metres and grams; 0 when not said. */
  metresPerBall: number;
  gramsPerBall: number;
  /** Fluffy, with a halo: kid mohair and the like. */
  halo: boolean;
  /** How much each size takes, in the order of `sizes` (one for one size); 0 where not known, empty when none is. */
  metres: number[];
  grams: number[];
}

/** Mirrors `models.rs::Section`. */
/**
 * A named place in a pattern that is counted separately from the project as a
 * whole: a front, a sleeve worked in turn, a collar, or a lace repeat.
 */
export interface Counter {
  id: string;
  patternId: string;
  /** The project it counts for; "" for the pattern's own counter. */
  projectId: string;
  name: string;
  /** Row count to aim for. 0 means no target, so it can count freely. */
  target: number;
  current: number;
  /**
   * Whether this counter advances when rows are counted. Several can be on at
   * once, which is what makes working two sleeves alternately work.
   */
  enabled: boolean;
  /**
   * Leaves the project total alone when this counter is moved on its own, for
   * a count that is not one of the project's rows.
   */
  excludedFromTotal: boolean;
  position: number;
  /** The key that counts this counter alone (a physical key code), or "". */
  hotkey: string;
  /** The rows it decreases on; `every` 0 when it has none. */
  decreases: Decreases;
  /** Put away under the others; it counts as it did. */
  hidden: boolean;
}

/** A decrease every `every` rows from the row after `after`, `times` times (0: to the counter's last row). */
export interface Decreases {
  every: number;
  after: number;
  times: number;
}

/** The keys that count a row up and back down. Physical key codes. */
export interface CountKeys {
  up: string;
  down: string;
}

export interface CounterInput {
  name: string;
  target: number;
  enabled: boolean;
  excludedFromTotal: boolean;
  decreases: Decreases;
}

/**
 * What one counting action did. The whole state comes back so the panel
 * repaints from a single round trip rather than working out for itself what
 * the clamping rules did.
 */
export interface CountOutcome {
  patternId: string;
  /** The project counted for; "" for the pattern's own counter. */
  projectId: string;
  totalRows: number;
  counters: Counter[];
}

/**
 * A key the picture-in-picture counter takes while it listens: one chosen
 * under the counter's ⚙. `counter` is the counter it counts on its own ("" for
 * the total); `shift` is Shift with that counter's key, counting it down.
 */
export interface PipKey {
  id: number;
  code: string;
  shift: boolean;
  counter: string;
  step: number;
}

/** Where the picture-in-picture counter was, in logical pixels. */
export interface PipBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Its keys, whether it is open and listening, the ids of the keys another
 * program holds, and the codes of keys that can't be taken from other programs.
 */
export interface PipStatus {
  keys: PipKey[];
  open: boolean;
  listening: boolean;
  taken: number[];
  unknown: string[];
  /** The pattern and project ("" for none) it counts; both "" when closed. */
  patternId: string;
  projectId: string;
}

export interface Progress {
  patternId: string;
  totalRows: number;
  updatedAt: number;
}

export interface HighlightSettings {
  patternId: string;
  enabled: boolean;
  offsetY: number;
  thickness: number;
  width: number;
  insetX: number;
  color: string;
  opacity: number;
  animate: boolean;
  animationMs: number;
  /** Rows go up the page, as a chart is read: counting a row steps the line up. */
  readsUp?: boolean;
  /**
   * Where the line is on the pattern: its page (from 1; 0 until first
   * placed), and its box there as shares of the page's width and height.
   */
  page: number;
  boxX: number;
  boxY: number;
  boxW: number;
  boxH: number;
}

/** One row of the yarn weight filter, from the standard weight table. */
export interface YarnWeightFacet {
  key: string;
  label: string;
  count: number;
}

/** How the library's needle size filter spells each size. */
export type NeedleSizeFormat = "metric" | "us" | "both";

/**
 * One row of the needle size filter: the canonical mm key it filters on, the
 * metric label ("4 mm"), the US needle number ("" when there is none), and
 * how many patterns use it.
 */
export interface NeedleSizeFacet {
  key: string;
  mm: string;
  us: string;
  count: number;
}

/** A designer or tag, and how many patterns it is on. */
export interface FacetCount {
  value: string;
  count: number;
}

export interface FacetValues {
  designers: string[];
  /** The same designers, most used first, with their counts. */
  designerCounts: FacetCount[];
  /** The canonical needle sizes in use, smallest first, with their labels and counts. */
  needleSizes: NeedleSizeFacet[];
  /** Every family in the table, in order, whether or not it is used. */
  yarnWeights: YarnWeightFacet[];
  tags: string[];
  /** The tags, most used first, with their counts. */
  tagCounts: FacetCount[];
}

export interface Filter {
  search?: string;
  status?: string;
  designer?: string;
  difficulty?: string;
  /** Canonical needle size mm keys. Several means "any of these". */
  needleSizes?: string[];
  /** Yarn weight families. Several means "any of these". */
  yarnWeight?: string[];
  tags?: string[];
  sort?: string;
  /** Books only (true), single patterns only (false), by the tag `book`; left out, both. */
  book?: boolean;
}

/** Mirrors `models.rs::Annotation`. */
export interface Annotation {
  id: string;
  patternId: string;
  kind: string;
  /** 1-based page for a PDF, chapter index for an EPUB. */
  page: number;
  /**
   * Rectangles for a highlight, or strokes for a drawing, as a JSON string.
   * Meaning depends on `kind`; see `src/annotations.ts`.
   */
  geometry: string;
  /**
   * The text this was made from. On an EPUB this is what re-finds the passage
   * after the text reflows, so it is stored even for a PDF, where it also
   * serves as a readable label.
   */
  quote: string;
  /** Which occurrence of `quote`, for when the same words appear more than once. */
  occurrence: number;
  color: string;
  /** Note body. Empty for the other kinds. */
  text: string;
  createdAt: number;
}

export interface AnnotationInput {
  kind: string;
  page: number;
  geometry: string;
  quote: string;
  occurrence: number;
  color: string;
  text: string;
}

export interface SectionState {
  current: number;
  totalRows: number;
}

/** Mirrors `models.rs::Pin`. */
export interface Pin {
  id: string;
  patternId: string;
  /** 1-based page the crop was taken from. */
  page: number;
  /** The cropped region, as a JSON string of one normalised page rectangle. */
  geometry: string;
  /** The text under the crop, when there was any. A label, nothing more. */
  quote: string;
  title: string;
  /** Card position and size, as a fraction of the reading pane. */
  offsetX: number;
  offsetY: number;
  width: number;
  hidden: boolean;
  z: number;
  /** File name of the crop inside `library/pins`. */
  imageFile: string;
  createdAt: number;
}

/** Mirrors `models.rs::Bookmark`. */
/** A page shown turned, clockwise in degrees. Upright pages have none. */
export interface PageRotation {
  /** 1-based page. */
  page: number;
  rotation: number;
}

export interface Bookmark {
  id: string;
  patternId: string;
  /** 1-based page. */
  page: number;
  title: string;
  sortOrder: number;
  createdAt: number;
}

export interface PinInput {
  page: number;
  geometry: string;
  quote: string;
  title: string;
  /** The cropped area as JPEG bytes. */
  imageBytes: number[];
  imageMime: string;
}

export interface PinPlacement {
  offsetX: number;
  offsetY: number;
  width: number;
  hidden: boolean;
}

/**
 * How many pins a pattern may hold.
 *
 * Mirrors `models.rs::MAX_PINS`. The backend enforces it too — this copy is
 * only so the toolbar can grey the button out before the user is told off, and
 * it is not the thing that stops them at six.
 */
export const MAX_PINS = 5;


/** Mirrors `commands.rs::AiSettingsView`. */
export interface AiSettingsView {
  /** Describing patterns with a model is switched on. Off unless chosen. */
  enabled: boolean;
  baseUrl: string;
  model: string;
  fallbackModel: string;
  hasApiKey: boolean;
  /** True when the model server looks like this machine or a private network. */
  isLocal: boolean;
  applyAutomatically: boolean;
  skipExisting: boolean;
  maxCharacters: number;
  reasoningEffort: string;
  rescanExisting: boolean;
  /**
   * A fingerprint of the settings as stored. A Describe request carries the
   * one it was confirmed with, and is refused if they have changed since.
   */
  revision: string;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface AiConnectionTest {
  ok: boolean;
  modelCount: number;
  models: ModelInfo[];
}

/** Mirrors `models.rs::Suggestion`. */
export interface Suggestion {
  designer: string;
  difficulty: string;
  needleSize: string;
  yarn: string;
  tags: string[];
  summary: string;
  yarnNeeds?: YarnNeeds;
}

/** Mirrors `models.rs::SuggestionResult`. */
export interface SuggestionResult {
  patternId: string;
  patternTitle: string;
  failed: boolean;
  error: string;
  suggestion: Suggestion;
  before: Pattern;
  after: Pattern;
  changedFields: string[];
  applied: boolean;
  /** Nothing was sent: the settings changed after the request was confirmed. */
  settingsChanged?: boolean;
}

// ---------- updates ----------

/** Mirrors `commands.rs::UpdateSettingsView`. */
export interface UpdateSettings {
  includeBeta: boolean;
  checkOnStartup: boolean;
  /** The running app's version, reported back so the dialog can show it. */
  currentVersion: string;
}

/** One release that is newer than the running app. */
export interface UpdateInfo {
  tag: string;
  name: string;
  publishedAt: string;
  prerelease: boolean;
  assetName: string;
  /** The API URL the installer is downloaded from; browsers cannot fetch it. */
  assetApiUrl: string;
  sizeBytes: number;
  /** The release's page, for "What's new"; empty if there is none. */
  pageUrl: string;
  /** The version it installs: "0.3.112". */
  version?: string;
}

/** What a manual "Check for updates" found. */
export interface UpdateOutcome {
  currentVersion: string;
  /** Unix seconds. */
  checkedAt: number;
  update: UpdateInfo | null;
}

/**
 * What the quiet startup check found. `skipped` means the check was switched
 * off (or already ran today), and the frontend should show nothing at all.
 */
export interface StartupUpdateOutcome {
  skipped: boolean;
  currentVersion: string | null;
  checkedAt: number | null;
  update: UpdateInfo | null;
}

export interface CoverImage {
  patternId: string;
  fileName: string;
  bytes: number[];
  mime: string;
}

/** Mirrors `models.rs::YarnLot`. */
/**
 * One purchase of a yarn. The same yarn bought twice lives here twice, because
 * dye lots differ between purchases and mixing them shows in the knitting.
 */
export interface YarnLot {
  id: string;
  yarnId: string;
  dyeLot: string;
  balls: number;
  /** Grams left, weighed once balls are started; a partial ball is how much of it remains. */
  gramsLeft: number;
  /** Whether gramsLeft was weighed. Not weighed, the lot is its balls by the ball band. */
  weighed: boolean;
  /** Where it is kept, e.g. "under-bed box". */
  location: string;
  boughtAt: number | null;
  /** What a finished project left over; shown as a Leftover tag. */
  leftover: boolean;
  /** Grams bought, for a lot bought by weight (no balls); for Statistics, not the stock. */
  boughtGrams: number | null;
}

/** Mirrors `models.rs::Yarn`. */
/** One fibre in a yarn and its share: 75 for "75% wool"; 0 when not known. */
export interface Fibre {
  name: string;
  percent: number;
}

/**
 * What a yarn is planned for: a pattern from the library, or a title typed
 * for one not got yet. Mirrors `models.rs::YarnPlan`; a linked pattern's
 * title comes back as it is now.
 */
export interface YarnPlan {
  patternId: string | null;
  title: string;
}

export interface Yarn {
  id: string;
  name: string;
  brand: string;
  colourway: string;
  /**
   * Yarn weight as stated, e.g. "DK" or "100 m/100g". Free text; the family
   * below is derived from it on write, exactly as for a pattern.
   */
  yarnWeight: string;
  /** Standard weight family key, e.g. "dk". Empty when unrecognised. */
  yarnWeightFamily: string;
  /** Per-ball figures off the ball band; 0 when unknown. */
  metresPerBall: number;
  gramsPerBall: number;
  /** File name of the photo inside the library's covers folder, or "". */
  photoPath: string;
  notes: string;
  /** What it is made of, as the ball band gives it. */
  fibres: Fibre[];
  /** Treated so it can go in the washing machine. */
  superwash: boolean;
  /** What it is planned for. */
  plans: YarnPlan[];
  /** When it was used up, into the stash's history; null while in the stash. */
  usedUpAt: number | null;
  /** Every project it was on, finished ones too: what it went into. */
  usedIn: string[];
  /** The plans (projects not started) it is meant for, by name. */
  plannedIn: string[];
  addedAt: number;
  lots: YarnLot[];
  // The last three are derived by the backend from the lots; they are sent
  // on every read so a card never adds them up for itself.
  /** Total grams left across every lot. */
  gramsLeft: number;
  /** Total balls across every lot. */
  ballsTotal: number;
  /** gramsLeft ÷ gramsPerBall × metresPerBall; 0 when the per-ball figures are unknown. */
  metresLeft: number;
  /** The active projects using it, by name; empty when it is free. */
  projects: string[];
  /**
   * What its ball band says of knitting it, shared by every colour of the
   * yarn. Always sent by the backend; left out of an update, it stays as it is.
   */
  details?: YarnDetails;
}

/** What a yarn's ball band says of knitting it, by brand and yarn name. 0 is not said. Mirrors `models.rs::YarnDetails`. */
export interface YarnDetails {
  /** The gauge to expect, per 10 cm. */
  gaugeSts: number;
  gaugeRows: number;
  /** The needles to use, in mm: one size, or a range. */
  needleFrom: number;
  needleTo: number;
  /** Its care symbols' ids (see views/care.ts), in the order a label is read. */
  care: string[];
  /** What a ball costs, in the settings' currency: every colour and lot of the yarn the same. Null when not said. */
  price?: number | null;
  /** Deadstock or cone yarn, sold by weight: its price is for 100 g, not a ball. */
  deadstock?: boolean;
  /** Deadstock whose price is a cone's, as bought: by the cone's weight (grams per ball), so much per 100 g. */
  perCone?: boolean;
}

export interface YarnLotInput {
  /** Present means "keep this lot"; absent means it is new. */
  id?: string | null;
  dyeLot: string;
  balls: number;
  gramsLeft: number;
  /** Left out, it is weighed when it gives grams or no balls. */
  weighed?: boolean;
  location: string;
  boughtAt: number | null;
  leftover: boolean;
  /** Left out, a lot by weight is taken as bought at the grams it is given. */
  boughtGrams?: number | null;
}

/** What the yarn form sends; ids and derived figures are the backend's. */
export interface YarnInput {
  name: string;
  brand: string;
  colourway: string;
  /** Yarn weight as stated; the family is derived from it on write. */
  yarnWeight: string;
  metresPerBall: number;
  gramsPerBall: number;
  notes: string;
  fibres?: Fibre[];
  superwash?: boolean;
  plans: YarnPlan[];
  lots: YarnLotInput[];
  details?: YarnDetails;
}

/**
 * Yarn used, when: what a finished project took (weighed before and after),
 * or what was left of a yarn marked used up. Mirrors `models.rs::YarnUse`.
 */
export interface YarnUse {
  id: string;
  yarnId: string | null;
  yarnName: string;
  projectId: string | null;
  projectName: string;
  at: number;
  grams: number;
  /** By the yarn's ball band then; 0 when it had no metres per ball. */
  metres: number;
  source: "finished" | "used-up";
}

export interface YarnFilter {
  search?: string;
  /** "history" for the used up, "all" for everything; the stash by default. */
  used?: "history" | "all";
  /** Yarn weight families. Several means "any of these". */
  yarnWeight?: string[];
}

/** Same shape as `CoverImage`, keyed to a yarn. */
export interface YarnPhoto {
  yarnId: string;
  fileName: string;
  bytes: number[];
  mime: string;
}

/** One pattern file found by `scan_pattern_folder`. */
export interface ScannedFile {
  /** Full path on disk; handed back to `add_pattern` as the source. */
  path: string;
  fileName: string;
}

/**
 * Whether an `add_pattern` failure is the duplicate case.
 *
 * The backend rejects a content-duplicate with a message that starts
 * `already in the library as "`, naming the pattern it matches. That is a
 * skip, not a failure — anything else means the file genuinely could not be
 * added. The message can arrive as a bare string or wrapped in an Error,
 * depending on where the rejection surfaced.
 */
export function isAlreadyHave(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return message.startsWith('already in the library as "');
}

/** A pattern's status; it can also have none (""), which is how one starts. */
export const STATUSES = [
  { value: "want-to-knit", label: "Want to knit" },
  { value: "in-progress", label: "In progress" },
  { value: "finished", label: "Finished" },
  { value: "abandoned", label: "Abandoned" },
];

export const DIFFICULTIES = [
  { value: "beginner", label: "Beginner" },
  { value: "easy", label: "Easy" },
  { value: "intermediate", label: "Intermediate" },
  { value: "advanced", label: "Advanced" },
];

// ---------- needles and hooks ----------

/** What a tool is. The same list, in the same spelling, as the backend's. */
export const TOOL_KINDS = [
  { key: "straight", label: "Straight needles" },
  { key: "circular", label: "Circular needle" },
  { key: "dpn", label: "Double-pointed needles" },
  { key: "tips", label: "Interchangeable tips" },
  { key: "cable", label: "Interchangeable cable" },
  { key: "hook", label: "Crochet hook" },
  { key: "adapter", label: "Adapter" },
] as const;

export type ToolKind = (typeof TOOL_KINDS)[number]["key"];

/**
 * The materials known by name, suggested in the form and stored by key. Any
 * other material can be typed and is stored as typed. "other" predates that
 * and is no longer suggested, but still reads back.
 */
export const TOOL_MATERIALS = [
  { key: "metal", label: "Metal" },
  { key: "aluminium", label: "Aluminium" },
  { key: "steel", label: "Steel" },
  { key: "copper", label: "Copper" },
  { key: "bamboo", label: "Bamboo" },
  { key: "wood", label: "Wood" },
  { key: "carbon", label: "Carbon" },
  { key: "plastic", label: "Plastic" },
  { key: "other", label: "Other" },
] as const;

/** An interchangeable tip's or cable's connector size, smallest first. */
export const CABLE_SIZES = [
  { key: "mini", label: "Mini" },
  { key: "small", label: "Small" },
  { key: "standard", label: "Standard" },
  { key: "large", label: "Large" },
] as const;

/**
 * The interchangeable systems: whose tips and cables fit each other. The
 * keys are `models.rs::CONNECTORS`.
 */
export const CONNECTORS = [
  { key: "chiaogoo", label: "ChiaoGoo / Lotus Yarns" },
  { key: "knitpro", label: "KnitPro / Knitter's Pride" },
  { key: "addi", label: "addi click" },
  { key: "hiyahiya", label: "HiyaHiya" },
  { key: "lykke", label: "Lykke" },
] as const;

/** A needle, a set of needles, a cable, or a hook. */
export interface Tool {
  id: string;
  kind: ToolKind;
  /** Millimetres; 0 for a cable. */
  sizeMm: number;
  /** Needle, tip or hook length in cm; 0 when not recorded or not applicable. */
  lengthCm: number;
  /** Circular needle (tip to tip) or cable length in cm. */
  cableCm: number;
  /** Connector size of tips or a cable, or "". */
  cableSize: string;
  /** The system tips or a cable belong to (a CONNECTORS key), or "" when not known. */
  connector: string;
  /** An adapter's cable end, a cable size (its tip end is `cableSize`); "" for anything else. */
  adapterTo: string;
  brand: string;
  material: string;
  /** The active project it is on; null when it is free. */
  projectId: string | null;
  /** That project's name, or "". */
  projectName: string;
  notes: string;
  addedAt: number;
  /** Every active project it is on, and which tip: interchangeable tips can be on two, one tip each. */
  uses: ToolUse[];
  /** What it cost alone, in the settings' currency; null when not said. A set's piece has the set's price instead. */
  price?: number | null;
  /** The set it came in, and that set's name; null and empty when none. */
  setId?: string | null;
  setName?: string;
}

/** Needles and hooks bought together for one price. Mirrors `models.rs::ToolSet`. */
export interface ToolSet {
  id: string;
  name: string;
  price: number | null;
  addedAt: number;
  /** Its pieces, smallest first. */
  toolIds: string[];
}

/** A set as its form sends it: no id is a new one. */
export interface ToolSetInput {
  id?: string | null;
  name: string;
  price: number | null;
  toolIds: string[];
}

/**
 * A spell of knitting on a project; `endedAt` null while its timer runs.
 * Paused, `pausedAt` says since when; `pausedMs` is the time paused before,
 * left out of its length. Mirrors `models.rs::KnitSession`.
 */
export interface KnitSession {
  id: string;
  projectId: string;
  startedAt: number;
  endedAt: number | null;
  pausedMs?: number;
  pausedAt?: number | null;
}

/** A tool on an active project: the pair ("" tip), or one tip of it ("one"). Mirrors `models.rs::ToolUse`. */
export interface ToolUse {
  projectId: string;
  projectName: string;
  tip: "" | "one";
}

export type ToolInput = Omit<Tool, "id" | "projectName" | "addedAt" | "uses" | "setId" | "setName">;

// ---------- projects ----------

/** One yarn on a project. Mirrors `models.rs::ProjectYarn`. */
export interface ProjectYarn {
  id: string;
  yarnId: string;
  yarnName: string;
  /** The lot it is from, when the yarn has more than one. */
  lotId: string | null;
  dyeLot: string;
  /** Grams left when the project finished; null while active or not recorded. */
  leftoverGrams: number | null;
  /** Grams the project is expected to take; null when not said. */
  plannedGrams: number | null;
}

/** Where a project is. Mirrors `models.rs::PROJECT_STATUSES`. */
export type ProjectStatus = "planned" | "active" | "paused" | "finished" | "frogged";

export const PROJECT_STATUSES: { value: ProjectStatus; label: string }[] = [
  { value: "planned", label: "Planned" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "finished", label: "Finished" },
  { value: "frogged", label: "Frogged" },
];

/** Active or paused: its needles and yarn are in use. */
export function isLive(status: string): boolean {
  return status === "active" || status === "paused";
}

/** Finished or frogged: a record of what it used, nothing in use any more. */
export function isRecord(status: string): boolean {
  return status === "finished" || status === "frogged";
}

export function projectStatusLabel(status: string): string {
  return PROJECT_STATUSES.find((s) => s.value === status)?.label ?? status;
}

/** A piece of knitting, and what it is made with. Mirrors `models.rs::Project`. */
export interface Project {
  id: string;
  name: string;
  patternId: string | null;
  patternTitle: string;
  status: ProjectStatus;
  startedAt: number;
  finishedAt: number | null;
  notes: string;
  createdAt: number;
  /** The cover's file name, or "" when it has none. */
  coverPath: string;
  /** Who it is for; set with `setProjectPerson`, not with the details. */
  personId: string | null;
  personName: string;
  /** While active, the tools in use on it; once finished, those it used. */
  toolIds: string[];
  /** The interchangeable tips it has one of, by the tool's id. */
  toolTips: Record<string, "one">;
  yarns: ProjectYarn[];
  /** A plan's time as said ("autumn"); empty when none. */
  planWhen: string;
  /** A plan's exact date, when there is one. */
  planDate: number | null;
  /** Where a plan is in the plans' order. */
  planOrder: number;
  /** A finished project is in the gallery by itself, unless hidden from it. */
  galleryHidden: boolean;
  /** The photos the gallery leaves out: "cover", or a log entry's id. */
  gallerySkip: string[];
  /** The colourwork chart knitted from on its page ("" for none), and the project's row its first row is knitted on. */
  chartId?: string;
  chartStart?: number;
  /** The size knitted, as said: "M", "2nd size". */
  size: string;
  /** What an hour of knitting it is worth, its own; null (or absent) follows the standard in Settings. */
  hourRate?: number | null;
  /** The masterclass it is knitted along with ("" for none), and its title. */
  masterclassId: string;
  masterclassTitle: string;
}

/** Whether Ravelry can be searched, and as whom. Mirrors `ravelry.rs::RavelryAccount`. */
export interface RavelryAccount {
  /** Whether this copy of the app can sign in with Ravelry at all. */
  available: boolean;
  connected: boolean;
  username: string;
}

/** A Ravelry search: words, craft ("knitting", "crochet" or "" for any), free only, order ("", "popular", "date"), page. */
export interface RavelryQuery {
  query: string;
  craft?: string;
  free?: boolean;
  sort?: string;
  page?: number;
}

/** A pattern as Ravelry's search lists it. Mirrors `ravelry.rs::RavelryPattern`. */
export interface RavelryPattern {
  id: number;
  name: string;
  designer: string;
  url: string;
  photo: string;
  free: boolean;
}

export interface RavelrySearch {
  patterns: RavelryPattern[];
  page: number;
  pages: number;
  results: number;
}

/** One pattern on Ravelry, as much as is said of it. Mirrors `ravelry.rs::RavelryPatternDetail`. */
export interface RavelryPatternDetail extends Omit<RavelryPattern, "photo"> {
  photos: string[];
  price: string;
  craft: string;
  yarnWeight: string;
  yardage: string;
  needles: string;
  gauge: string;
  categories: string[];
  notes: string;
}

/** Something kept to learn from, as its videos in order. Mirrors `models.rs::Masterclass`. */
export interface Masterclass {
  id: string;
  title: string;
  notes: string;
  /** The first video's channel. */
  channel: string;
  /** Its videos, in order; never none. */
  parts: MasterclassPart[];
  /** The pattern in the library it goes with ("" for none), and its title ("" when it is gone). */
  patternId: string;
  patternTitle: string;
  projectCount: number;
  addedAt: number;
}

/** What a ball band says, as the model read it from a photo. Mirrors `ball_band.rs::BallBand`; empty and 0 are not said. */
export interface BallBand {
  brand: string;
  name: string;
  colourway: string;
  dyeLot: string;
  weight: string;
  metresPerBall: number;
  gramsPerBall: number;
  fibres: Fibre[];
  superwash: boolean;
  /** Per 10 cm. */
  gaugeSts: number;
  gaugeRows: number;
  needleFrom: number;
  needleTo: number;
  care: string[];
}

/** A chart kept as a picture, in the Charts tab. Mirrors `chart_pictures.rs::ChartPicture`. */
export interface ChartPicture {
  id: string;
  name: string;
  craft: "knitting" | "crochet";
  notes: string;
  /** The picture's size in pixels. */
  width: number;
  height: number;
  addedAt: number;
}

export interface ChartPictureInput {
  name: string;
  craft: ChartPicture["craft"];
  notes: string;
}

/** A crochet diagram, as written. Mirrors `crochet.rs::CrochetDiagram`; drawn by views/crochet.ts. */
export interface CrochetDiagram {
  id: string;
  name: string;
  notes: string;
  data: { shape: "rounds" | "rows" | "spiral" | "oval"; terms: "us" | "uk"; rows: string[]; ways?: ("" | "turn" | "on" | "around")[] };
  addedAt: number;
  updatedAt: number;
}

/** A goal for a year, in Statistics. Mirrors `goals.rs::Goal`. */
export interface Goal {
  id: string;
  year: number;
  kind: "projects" | "grams" | "metres" | "own";
  /** Your own goal's words; "" for the others. */
  label: string;
  target: number;
  /** Your own goal's count; the others are worked out (views/goals.ts). */
  done: number;
  addedAt: number;
}

/** An abbreviation of your own, for the glossary. Mirrors `abbreviations.rs::Abbreviation`. */
export interface Abbreviation {
  id: string;
  term: string;
  meaning: string;
  addedAt: number;
}

/** One video of a masterclass. Mirrors `models.rs::MasterclassPart`. */
export interface MasterclassPart {
  id: string;
  masterclassId: string;
  position: number;
  title: string;
  /** A YouTube video's as youtube.com/watch?v=; anything else as typed. */
  url: string;
  /** The YouTube video, for showing it embedded; "" for another site. */
  videoId: string;
  channel: string;
  hasThumb: boolean;
  watched: boolean;
  addedAt: number;
}

export interface ProjectYarnInput {
  /** Present keeps an existing entry. */
  id?: string | null;
  yarnId: string;
  lotId: string | null;
  /** Grams it is expected to take; null (or 0) for not said. */
  plannedGrams?: number | null;
}

/** What the project dialog sends: the whole set of tools and yarns wanted. */
export interface ProjectInput {
  name: string;
  patternId: string | null;
  notes: string;
  startedAt: number | null;
  /** The interchangeable tips it takes one of, by the tool's id; the rest are the whole thing. */
  toolTips?: Record<string, "one">;
  /** Kept only once finished; an active project has no end yet. */
  finishedAt?: number | null;
  toolIds: string[];
  yarns: ProjectYarnInput[];
  /** Made as a plan: not started; its yarn only meant for it. */
  planned?: boolean;
  planWhen?: string;
  planDate?: number | null;
}

/** What can go on a board, a project's or an inspiration board. */
/** "pin" is a picture of a pattern's pin, with `{ patternId, page, title }`. */
/** "video" is a masterclass's video playing, with `{ masterclassId, partId, videoId, title, url }`; "steps" a calculator's steps as a checklist (views/steps.ts); "chart" one of the charts, `{ chartId }`, drawn as it is now; "sheet" one of the Cheatsheets, `{ sheetId }`, shown as it is kept; "timer" the project's knitting timer, `{ auto }`: kept by the row counter unless false (auto-timer.ts); "counter" the project's row counter, its only place on the page, put there if wanted; "calc" a plain calculator, `{ tape }` its last sums (views/sums.ts). */
export type BoardKind = "note" | "text" | "link" | "image" | "pattern" | "yarn" | "tool" | "swatch" | "log" | "pin" | "video" | "steps" | "chart" | "sheet" | "timer" | "counter" | "calc" | "chartpic" | "crochet";

/** One thing on a board. Mirrors `models.rs::BoardItem`. */
export interface BoardItem {
  id: string;
  /** The board it is on: a project's id, or an inspiration board's. */
  boardId: string;
  kind: BoardKind;
  /** Board units: pixels at 100%. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Stacking: higher is on top. */
  z: number;
  /** Its content, by kind: text, url and title, patternId, colour... */
  data: Record<string, unknown>;
  hasImage: boolean;
  createdAt: number;
}

export interface BoardItemPatch {
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  toFront?: boolean;
  data?: Record<string, unknown>;
}

/** A board of its own, for ideas. Mirrors `models.rs::InspirationBoard`. */
export interface InspirationBoard {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  itemCount: number;
  /** A few of its pictures, for the card: its own, a pattern's cover, a yarn's photo. */
  pictures: { kind: "image" | "pattern" | "yarn"; id: string }[];
  colours: string[];
}

// ---------- shops and the wishlist ----------

/** A shop you buy from. Mirrors `models.rs::Shop`. */
export interface Shop {
  id: string;
  name: string;
  /** Always http or https; "" for a shop with no web address. */
  url: string;
  /** Your own words about it. */
  comment: string;
  /** Your own labels: yarn, deadstock, sale. */
  tags: string[];
  /** How many things still wanted are to be got here. */
  wanted: number;
  addedAt: number;
}

export type ShopInput = Pick<Shop, "name" | "url" | "comment" | "tags">;

/** What a wishlist item is. The same keys as `models.rs::WISH_KINDS`. */
export const WISH_KINDS = [
  { key: "yarn", label: "Yarn" },
  { key: "tool", label: "Needles & hooks" },
  { key: "pattern", label: "Pattern" },
  { key: "other", label: "Other" },
] as const;

export type WishKind = (typeof WISH_KINDS)[number]["key"];

/** Something you want to get. Mirrors `models.rs::Wish`. */
export interface Wish {
  id: string;
  kind: WishKind;
  name: string;
  brand: string;
  /** A yarn's weight, by its key ("dk"); "" when not known, and for anything else. */
  yarnWeight: string;
  /** As typed: "5 balls", "500 g". */
  amount: string;
  /** As typed, with its currency. */
  price: string;
  /** A link to it, or "". */
  url: string;
  shopId: string | null;
  shopName: string;
  shopUrl: string;
  projectId: string | null;
  projectName: string;
  notes: string;
  /** Its picture's file name, or "". */
  photoPath: string;
  /** When it was ticked as got; null while still wanted. */
  gotAt: number | null;
  /** When it was added to the stash or Needles & hooks from the wishlist. */
  stashedAt: number | null;
  addedAt: number;
}

export type WishInput = Pick<Wish, "kind" | "name" | "brand" | "yarnWeight" | "amount" | "price" | "url" | "shopId" | "projectId" | "notes">;

/** What a shop's page says about the thing on it; "" for what it does not say. */
export interface LinkPreview {
  /** Where the page ended up, after redirects. */
  url: string;
  title: string;
  brand: string;
  /** With its currency: "€4.95", or "Free". */
  price: string;
  imageUrl: string;
  siteName: string;
  /** What the shop calls itself, or "" when the page does not say. */
  shopName: string;
}

// ---------- a project's log ----------

/** One entry in a project's log. Mirrors `models.rs::LogEntry`. */
/** A photo in a finished project's log, for the gallery. Mirrors `models.rs::GalleryPhoto`. */
export interface GalleryPhoto {
  projectId: string;
  /** The log entry's id; its picture is that entry's photo. */
  id: string;
  at: number;
  text: string;
}

export interface LogEntry {
  id: string;
  projectId: string;
  /** When it happened. */
  at: number;
  text: string;
  /** Written by the app: started, paused, finished… */
  milestone: boolean;
  photoPath: string;
}

// ---------- gauge swatches ----------

/** A gauge swatch. Mirrors `models.rs::Swatch`. Counts are per 10 cm, 0 when not counted. */
export interface Swatch {
  id: string;
  /** The stash yarn it was knitted in; null for yarn not in the stash. */
  yarnId: string | null;
  /** The yarn as typed, for one not in the stash (or a removed one's name). */
  yarnText: string;
  /** What to call the yarn: the stash yarn's brand and name, or the text. */
  yarnName: string;
  yarnColourway: string;
  /** The needle from Needles & hooks; null for a size only. */
  toolId: string | null;
  needleMm: number;
  stitch: string;
  sts: number;
  rows: number;
  stsBlocked: number;
  rowsBlocked: number;
  projectId: string | null;
  projectName: string;
  photoPath: string;
  notes: string;
  madeAt: number;
  addedAt: number;
}

export type SwatchInput = Pick<
  Swatch,
  "yarnId" | "yarnText" | "toolId" | "needleMm" | "stitch" | "sts" | "rows" | "stsBlocked" | "rowsBlocked" | "projectId" | "notes"
> & { madeAt: number | null };

// ---------- charts: colourwork and lace ----------

/** One colour of a chart. Mirrors `models.rs::ChartColour`. */
export interface ChartColour {
  name: string;
  /** "#rrggbb". */
  hex: string;
  /** The stash yarn knitted in this colour, and what it was called when chosen: the legend names it. */
  yarnId?: string;
  yarn?: string;
  /** On a lace chart, the stitch this is (views/stitches.ts): its squares are that stitch. */
  stitch?: string;
}

/**
 * A round yoke's stretch of rounds with the same stitches in each repeat.
 * Mirrors `models.rs::ChartSection`: from `row` (0 is the first round
 * knitted) to the next section, `sts` stitches each repeat; `cols` are the
 * columns its wider neighbour has and it does not.
 */
export interface ChartSection {
  row: number;
  sts: number;
  cols: number[];
}

/**
 * What a chart is. Mirrors `models.rs::ChartData`. Rows are in the order
 * they are knitted, row 0 first (drawn at the bottom); columns left to right
 * as drawn, so stitch 1 is the last column.
 */
export interface ChartData {
  /** A lace chart's squares are stitches (its colours each a stitch), drawn in their symbols. */
  kind: "standard" | "yoke" | "lace";
  width: number;
  height: number;
  /** One character per square, row by row from row 0: a colour's index in hex. */
  cells: string;
  colours: ChartColour[];
  /** A standard chart worked flat, in right- and wrong-side rows; else in the round. */
  flat: boolean;
  /** A yoke's repeats around. */
  repeats: number;
  /** A yoke knitted from the neck down; else from the hem up. */
  topDown: boolean;
  /** A yoke's shaping, the first at row 0; none for a standard chart. */
  sections: ChartSection[];
  /** Stitches and rows per 10 cm; 0 when not given. */
  gauge: { sts: number; rows: number };
  /** Symbols on the squares as well as colours. */
  symbols: boolean;
  /** A round yoke in lace: its squares are stitches (its colours each a stitch), as a lace chart's. */
  lace?: boolean;
  /** Floats longer than this many stitches are pointed out; 0 for never. */
  floatLimit: number;
  notes: string;
}

/** Mirrors `models.rs::Chart`. */
/** Mirrors `models.rs::Cheatsheet`. */
export interface Cheatsheet {
  id: string;
  title: string;
  /** A page online, pages of a PDF, or an EPUB's chapter kept as a copy. */
  kind: "web" | "pages" | "chapter";
  url: string;
  /** Whether the site lets itself be shown in a frame; one that does not opens in a window of its own. */
  framable: boolean;
  patternId: string;
  /** The first and last page (a chapter: its number), from 1. */
  pageFrom: number;
  pageTo: number;
  notes: string;
  position: number;
  addedAt: number;
  /** Pages of a PDF: the part of the one page kept, upright; null for all of it. */
  region: SheetRegion | null;
}

/** A box on a page, in fractions of the page from its top left. */
export interface SheetRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CheatsheetInput {
  kind: "web" | "pages" | "chapter";
  title?: string;
  url?: string;
  patternId?: string;
  pageFrom?: number;
  pageTo?: number;
  notes?: string;
  /** An EPUB chapter's markup, self-contained: the copy kept. */
  html?: string;
  /** Part of the page (pages of a PDF, one page). */
  region?: SheetRegion | null;
}

export interface Chart {
  id: string;
  name: string;
  data: ChartData;
  createdAt: number;
  updatedAt: number;
}

// ---------- people and their measurements ----------

/**
 * The measurements every person has a row for, in order, with how to take
 * each. The keys are `models.rs::MEASUREMENTS`. All are lengths, stored in
 * centimetres.
 */
export const MEASUREMENTS = [
  { key: "height", label: "Height", hint: "Standing straight, without shoes." },
  { key: "chest", label: "Chest / bust", hint: "Around the fullest part of the chest, under the arms." },
  { key: "waist", label: "Waist", hint: "Around the narrowest part." },
  { key: "hips", label: "Hips", hint: "Around the fullest part." },
  { key: "neck", label: "Neck", hint: "Around the base of the neck." },
  { key: "shoulders", label: "Shoulder width", hint: "Across the back, from one shoulder point to the other." },
  { key: "upper_arm", label: "Upper arm", hint: "Around the fullest part." },
  { key: "wrist", label: "Wrist", hint: "Around the wrist bone." },
  { key: "arm_length", label: "Arm length", hint: "From the underarm to the wrist, with the arm straight." },
  { key: "armhole_depth", label: "Armhole depth", hint: "From the top of the shoulder straight down to the underarm." },
  { key: "back_length", label: "Back length", hint: "From the bone at the nape of the neck down to the waist." },
  { key: "head", label: "Head", hint: "Around the forehead, just above the ears." },
  { key: "hand", label: "Hand", hint: "Around the knuckles, without the thumb." },
  { key: "foot_length", label: "Foot length", hint: "From the back of the heel to the tip of the longest toe, standing." },
  { key: "foot_around", label: "Around the foot", hint: "A tape round the widest part of the foot, just behind the toes, standing." },
] as const;

export type MeasurementKey = (typeof MEASUREMENTS)[number]["key"];

/** How lengths are shown and typed; always stored in centimetres. */
export type MeasureUnit = "cm" | "in";

/** A backup made: where, when, how many files and how many bytes. Mirrors `backup.rs::BackupDone`. */
export interface BackupDone {
  path: string;
  at: number;
  files: number;
  bytes: number;
}

export interface BackupProgress {
  running: boolean;
  done: number;
  total: number;
  /** A backup being read back in, not made. */
  restoring?: boolean;
}

/** A backup read back in, and where what was there before was saved. Mirrors `backup.rs::RestoreDone`. */
export interface RestoreDone {
  from: string;
  savedTo: string;
  files: number;
}

/** One time someone was measured. Mirrors `models.rs::MeasurementSet`. */
export interface MeasurementSet {
  id: string;
  personId: string;
  measuredAt: number;
  /** Centimetres, by a MEASUREMENTS key or `x:` and one of the person's own. */
  values: Record<string, number>;
  /** As bought: "EU 39". */
  shoeSize: string;
}

export type MeasurementSetInput = Omit<MeasurementSet, "id" | "personId">;

/** Someone knitted for. Mirrors `models.rs::Person`. */
export interface Person {
  id: string;
  name: string;
  notes: string;
  /** Their own measurements' names, beyond the standard ones. */
  extra: string[];
  /** Newest first. */
  sets: MeasurementSet[];
  projectCount: number;
  addedAt: number;
}

export type PersonInput = Pick<Person, "name" | "notes" | "extra">;

/** Patterns that look like copies of each other. Mirrors `models.rs::DuplicateGroup`. */
export interface DuplicateGroup {
  /** The files are identical; otherwise only the names match. */
  exact: boolean;
  /** The one suggested to keep. */
  keep: string;
  patterns: {
    pattern: Pattern;
    projects: number;
    marks: number;
    rows: number;
    fileSize: number;
  }[];
}

/** How much of one of a project's yarns is left; 0 is used up, null unknown. */
/** One of a project's yarns when finishing it: what is left, or what it used. */
export interface YarnLeftover {
  entryId: string;
  /** Grams left; 0 for used up. */
  grams: number | null;
  /** Grams it used. */
  usedGrams?: number;
  /** Balls it used, each the ball band's weight. */
  usedBalls?: number;
}

/**
 * Suggestions for the yarn weight field.
 *
 * The standard names a knitter would reach for. Offered as a datalist rather
 * than a fixed dropdown, because a pattern may state its weight as a metre
 * figure instead and that has to stay typeable; the backend works out which
 * family any of them belongs to.
 */
export const YARN_WEIGHT_OPTIONS = [

  "Lace",
  "Fingering",
  "Sport",
  "DK",
  "Worsted",
  "Aran",
  "Bulky",
  "Chunky",
  "Super chunky",
  "Jumbo",
];

// A typed pass-through to the Rust commands, so the rest of the app never
// writes command names as raw strings.
export const api = {
  addPattern: (input: {
    title: string;
    designer: string;
    fileName: string;
    /** Yarn weight as stated; the family is derived from it on write. */
    yarnWeight?: string;
    /** Preferred: the backend copies from this path and no bytes are sent. */
    sourcePath?: string;
    /** Fallback for drag and drop, where only the contents are available. */
    bytes?: number[];
    status: string;
    difficulty: string;
    needleSize: string;
    tags: string[];
    notes: string;
  }) => invoke<Pattern>("add_pattern", { input }),
  /**
   * A pattern from a file dropped or picked in the app, which has its contents
   * and no path: the file goes raw, as the request's body, and the rest as JSON
   * in a header — never as a JSON array of numbers, three characters a byte.
   */
  uploadPattern: (
    input: { title: string; designer: string; fileName: string; yarnWeight?: string; status: string; difficulty: string; needleSize: string; tags: string[]; notes: string },
    bytes: Uint8Array,
  ) => invoke<Pattern>("upload_pattern", bytes, { headers: { "x-input": encodeURIComponent(JSON.stringify(input)) } }),

  listPatterns: (filter: Filter = {}) => invoke<Pattern[]>("list_patterns", { filter }),
  /**
   * Recursively walks a folder for PDFs and EPUBs, sorted by path. Paths only,
   * never contents: each one goes back to `addPattern` as a `sourcePath`, so no
   * bytes cross the boundary until the backend copies the file itself.
   */
  scanPatternFolder: (path: string) => invoke<ScannedFile[]>("scan_pattern_folder", { path }),
  getPattern: (id: string) => invoke<Pattern>("get_pattern", { id }),
  updatePattern: (pattern: Pattern) => invoke<Pattern>("update_pattern", { pattern }),
  /** Only the status; "" is none. */
  setPatternStatus: (id: string, status: string) => invoke<Pattern>("set_pattern_status", { id, status }),
  findDuplicatePatterns: () => invoke<DuplicateGroup[]>("find_duplicate_patterns"),
  /** Keeps one, folds the others into it, and removes them. */
  mergeDuplicatePatterns: (keep: string, remove: string[]) => invoke<Pattern>("merge_duplicate_patterns", { keep, remove }),
  /** Deletes for good, file and all; removing is removePattern, to the Bin. */
  deletePattern: (id: string) => invoke<void>("delete_pattern", { id }),
  /** A pattern whose file went missing, given it again from where it is now: copied into the library. */
  replacePatternFile: (id: string, sourcePath: string) => invoke<Pattern>("replace_pattern_file", { id, sourcePath }),
  /** Out of the library into the Bin, everything of it kept. */
  removePattern: (id: string) => invoke<Pattern>("remove_pattern", { id }),
  restorePattern: (id: string) => invoke<Pattern>("restore_pattern", { id }),
  /** The Bin, the latest removed first. */
  listRemovedPatterns: () => invoke<Pattern[]>("list_removed_patterns"),
  emptyBin: () => invoke<void>("empty_bin"),
  getFacets: () => invoke<FacetValues>("get_facets"),
  /** How far a pattern is zoomed, put back the next time it is opened. */
  saveZoom: (id: string, zoom: number) => invoke<void>("save_zoom", { id, zoom }),
  savePosition: (id: string, page: number, scroll: number) =>
    invoke<void>("save_position", { id, page, scroll }),
  /**
   * Reads a pattern file. The command returns a raw binary payload, so this
   * resolves to bytes rather than a JSON array of numbers — the array form was
   * the single biggest cost in opening a large PDF.
   */
  readFile: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("read_file", { id }),

  // Counters. `countRows` is the one counting action: it moves the project
  // total and every enabled counter together, which is why it is a single
  // command rather than the frontend adding up the pieces.
  // A project counts its own rows: `projectId` names it, and null is the
  // pattern's own counter, read without a project. A project's counter is
  // started from the pattern's the first time it is asked for.
  listCounters: (patternId: string, projectId: string | null = null) => invoke<Counter[]>("list_counters", { patternId, projectId }),
  addCounter: (patternId: string, projectId: string | null, input: CounterInput) =>
    invoke<Counter>("add_counter", { patternId, projectId, input }),
  updateCounter: (id: string, name: string, target: number, excludedFromTotal: boolean, decreases: Decreases) =>
    invoke<void>("update_counter", { id, name, target, excludedFromTotal, decreases }),
  /** The same counter again, after it: its rows and decreases, counting from 0, switched off. */
  duplicateCounter: (id: string) => invoke<Counter>("duplicate_counter", { id }),
  /** Puts a counter before another one, or last with null. */
  moveCounter: (id: string, before: string | null) => invoke<void>("move_counter", { id, before }),
  setCounterHidden: (id: string, hidden: boolean) => invoke<void>("set_counter_hidden", { id, hidden }),
  setCounterEnabled: (patternId: string, projectId: string | null, id: string, enabled: boolean) =>
    invoke<CountOutcome>("set_counter_enabled", { patternId, projectId, id, enabled }),
  countRows: (patternId: string, projectId: string | null, delta: number) =>
    invoke<CountOutcome>("count_rows", { patternId, projectId, delta }),
  countCounter: (id: string, delta: number) => invoke<CountOutcome>("count_counter", { id, delta }),
  resetCounter: (id: string) => invoke<void>("reset_counter", { id }),
  deleteCounter: (id: string) => invoke<void>("delete_counter", { id }),
  setCounterKey: (id: string, hotkey: string) => invoke<void>("set_counter_key", { id, hotkey }),
  getCountKeys: () => invoke<CountKeys>("get_count_keys"),
  saveCountKeys: (keys: CountKeys) => invoke<CountKeys>("save_count_keys", { keys }),
  // The row counter in picture in picture, and the counter's keys it takes while it listens.
  openCounterPip: (patternId: string, projectId: string | null, bounds: PipBounds | null) =>
    invoke<PipStatus>("open_counter_pip", { patternId, projectId, bounds }),
  closeCounterPip: () => invoke<void>("close_counter_pip"),
  pipStatus: () => invoke<PipStatus>("pip_status"),
  setPipListening: (on: boolean) => invoke<PipStatus>("set_pip_listening", { on }),
  pipKeysChanged: () => invoke<PipStatus>("pip_keys_changed"),

  // How the library's needle size filter spells each size.
  getNeedleSizeDisplay: () => invoke<NeedleSizeFormat>("get_needle_size_display"),
  saveNeedleSizeDisplay: (display: NeedleSizeFormat) =>
    invoke<void>("save_needle_size_display", { display }),

  // The tabs hidden from the tab bar in Settings.
  getHiddenTabs: () => invoke<string[]>("get_hidden_tabs"),
  saveHiddenTabs: (tabs: string[]) => invoke<string[]>("save_hidden_tabs", { tabs }),

  getProgress: (patternId: string, projectId: string | null = null) => invoke<Progress>("get_progress", { patternId, projectId }),
  setTotalRows: (patternId: string, projectId: string | null, total: number) =>
    invoke<Progress>("set_total_rows", { patternId, projectId, total }),

  // Annotations: highlights, notes and drawings.
  listAnnotations: (patternId: string) => invoke<Annotation[]>("list_annotations", { patternId }),
  addAnnotation: (patternId: string, input: AnnotationInput) =>
    invoke<Annotation>("add_annotation", { patternId, input }),
  editAnnotation: (id: string, text: string, color: string) =>
    invoke<void>("edit_annotation", { id, text, color }),
  deleteAnnotation: (id: string) => invoke<void>("delete_annotation", { id }),

  // Opening outside the app.
  /** An http, https or mailto link, in the default browser or mail app. */
  openLink: (url: string) => invoke<void>("open_link", { url }),
  /** A pattern's own file, in the program Windows uses for it. */
  openPatternFile: (id: string) => invoke<void>("open_pattern_file", { id }),

  // Bookmarks: named pages to jump back to.
  listBookmarks: (patternId: string) => invoke<Bookmark[]>("list_bookmarks", { patternId }),
  addBookmark: (patternId: string, page: number, title: string) =>
    invoke<Bookmark>("add_bookmark", { patternId, page, title, position: null }),
  renameBookmark: (id: string, title: string) => invoke<Bookmark>("rename_bookmark", { id, title }),
  deleteBookmark: (id: string) => invoke<void>("delete_bookmark", { id }),

  // Turned pages, for charts printed sideways.
  listPageRotations: (patternId: string) => invoke<PageRotation[]>("list_page_rotations", { patternId }),
  /** Returns the rotation the page now has, brought round to 0, 90, 180 or 270. */
  setPageRotation: (patternId: string, page: number, rotation: number) =>
    invoke<number>("set_page_rotation", { patternId, page, rotation }),

  // Pins: a cropped image of part of a page, kept beside the pattern.
  listPins: (patternId: string) => invoke<Pin[]>("list_pins", { patternId }),
  /** Counted separately so the toolbar can grey out before the user tries. */
  pinCount: (patternId: string) => invoke<number>("pin_count", { patternId }),
  addPin: (patternId: string, input: PinInput) => invoke<Pin>("add_pin", { patternId, input }),
  updatePin: (id: string, placement: PinPlacement) => invoke<Pin>("update_pin", { id, placement }),
  /** A mark moved or resized: its new shape, stored upright. */
  moveAnnotation: (id: string, geometry: string) => invoke<Annotation>("move_annotation", { id, geometry }),
  /** To the front of the pattern's pins. */
  raisePin: (id: string) => invoke<Pin>("raise_pin", { id }),
  renamePin: (id: string, title: string) => invoke<void>("rename_pin", { id, title }),
  deletePin: (id: string) => invoke<void>("delete_pin", { id }),
  /** Raw binary; the caller makes a blob URL and lets the browser decode it. */
  getPinImage: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_pin_image", { id }),

  getHighlight: (patternId: string) => invoke<HighlightSettings>("get_highlight", { patternId }),  saveHighlight: (settings: HighlightSettings) =>
    invoke<HighlightSettings>("save_highlight", { settings }),

  // Covers.
  setCover: (patternId: string, bytes: number[]) =>
    invoke<CoverImage>("set_cover", { patternId, bytes }),
  /** Raw binary; the caller works out whether it is JPEG or PNG. */
  getCover: (patternId: string) => invoke<ArrayBuffer | ArrayBufferView>("get_cover", { patternId }),
  removeCover: (patternId: string) => invoke<void>("remove_cover", { patternId }),
  patternsMissingCovers: () => invoke<string[]>("patterns_missing_covers"),

  // The yarn stash. Lots go in whole on every write: an id the backend knows
  // is kept, one it does not is new, and a stored lot missing from the list is
  // gone. The derived totals come back on the returned yarn.
  // Needles and hooks. Listed whole and filtered here: even a large
  // collection is a few hundred rows.
  listTools: () => invoke<Tool[]>("list_tools"),
  addTool: (input: ToolInput) => invoke<Tool>("add_tool", { input }),
  updateTool: (id: string, input: ToolInput) => invoke<Tool>("update_tool", { id, input }),
  /** Puts a tool on an active project, moving it off any other; null frees it. */
  setToolProject: (id: string, projectId: string | null) =>
    invoke<Tool>("set_tool_project", { id, projectId }),
  deleteTool: (id: string) => invoke<void>("delete_tool", { id }),
  /** The sets needles and hooks came in, the newest first. */
  listToolSets: () => invoke<ToolSet[]>("list_tool_sets"),
  /** Adds or changes a set: its pieces are exactly those given. */
  saveToolSet: (input: ToolSetInput) => invoke<ToolSet>("save_tool_set", { input }),
  /** Removes a set; its pieces stay, in no set. */
  deleteToolSet: (id: string) => invoke<void>("delete_tool_set", { id }),

  // Projects: what puts needles and yarn in use.
  /** The plans in the order given, as dragged. */
  setPlanOrder: (ids: string[]) => invoke<void>("set_plan_order", { ids }),
  listProjects: () => invoke<Project[]>("list_projects"),
  addProject: (input: ProjectInput) => invoke<Project>("add_project", { input }),
  updateProject: (id: string, input: ProjectInput) => invoke<Project>("update_project", { id, input }),
  /** Releases its tools and records each yarn's leftover in the stash. */
  finishProject: (id: string, leftovers: YarnLeftover[], finishedAt: number | null = null) =>
    invoke<Project>("finish_project", { id, input: { finishedAt, leftovers } }),
  /** What is left of a finished project's yarn, said again: the difference goes back into the stash or comes out of it. */
  changeLeftover: (projectId: string, entryId: string, grams: number) => invoke<Project>("change_leftover", { projectId, entryId, grams }),
  deleteProject: (id: string) => invoke<void>("delete_project", { id }),
  /** Active, paused or frogged; finishing goes through finishProject. */
  setProjectStatus: (id: string, status: ProjectStatus) => invoke<Project>("set_project_status", { id, status }),
  setProjectCover: (projectId: string, bytes: number[]) => invoke<void>("set_project_cover", { projectId, bytes }),
  /** Raw binary, as `getCover` returns it. */
  getProjectCover: (projectId: string) => invoke<ArrayBuffer | ArrayBufferView>("get_project_cover", { projectId }),
  removeProjectCover: (projectId: string) => invoke<void>("remove_project_cover", { projectId }),

  // Boards: a project's, by its id, or an inspiration board.
  listBoardItems: (boardId: string) => invoke<BoardItem[]>("list_board_items", { boardId }),
  addBoardItem: (boardId: string, input: { kind: BoardKind; x: number; y: number; w: number; h: number; data?: Record<string, unknown> }) =>
    invoke<BoardItem>("add_board_item", { boardId, input }),
  updateBoardItem: (id: string, patch: BoardItemPatch) => invoke<BoardItem>("update_board_item", { id, patch }),
  deleteBoardItem: (id: string) => invoke<void>("delete_board_item", { id }),
  setBoardImage: (id: string, bytes: number[]) => invoke<BoardItem>("set_board_image", { id, bytes }),
  getBoardImage: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_board_image", { id }),
  listInspirationBoards: () => invoke<InspirationBoard[]>("list_inspiration_boards"),
  getInspirationBoard: (id: string) => invoke<InspirationBoard>("get_inspiration_board", { id }),
  addInspirationBoard: (name: string) => invoke<InspirationBoard>("add_inspiration_board", { name }),
  renameInspirationBoard: (id: string, name: string) => invoke<InspirationBoard>("rename_inspiration_board", { id, name }),
  deleteInspirationBoard: (id: string) => invoke<void>("delete_inspiration_board", { id }),

  // A project's log: newest first, milestones written by the backend itself.
  listProjectLog: (projectId: string) => invoke<LogEntry[]>("list_project_log", { projectId }),
  /** Every photo in a finished project's log, oldest first. */
  listGalleryPhotos: () => invoke<GalleryPhoto[]>("list_gallery_photos"),
  /** A finished project hidden from the gallery or shown, and the photos it leaves out. */
  setProjectGallery: (id: string, hidden: boolean, skip: string[]) => invoke<Project>("set_project_gallery", { id, hidden, skip }),
  setProjectSize: (id: string, size: string) => invoke<Project>("set_project_size", { id, size }),
  /** What an hour of knitting a project is worth, its own; null follows the standard in Settings. */
  setProjectHourRate: (id: string, rate: number | null) => invoke<Project>("set_project_hour_rate", { id, rate }),
  /** What a pattern cost, in the settings' currency; null for not said. */
  setPatternPrice: (id: string, price: number | null) => invoke<Pattern>("set_pattern_price", { id, price }),
  /** What an hour of your knitting is worth, in the settings' currency; null when not said. */
  getHourRate: () => invoke<number | null>("get_hour_rate"),
  saveHourRate: (rate: number | null) => invoke<number | null>("save_hour_rate", { rate }),
  /** Knitting time: one project's spells, or all of them, the latest first. */
  listKnitSessions: (projectId: string | null = null) => invoke<KnitSession[]>("list_knit_sessions", { projectId }),
  /** The timer running now, if one is. */
  runningKnitSession: () => invoke<KnitSession | null>("running_knit_session"),
  /** Starts timing a project's knitting; any other timer stops. */
  startKnitting: (projectId: string) => invoke<KnitSession>("start_knitting", { projectId }),
  stopKnitting: () => invoke<KnitSession | null>("stop_knitting"),
  /** Stops the timer as at a moment gone by (the last row counted); a spell under a minute goes. */
  stopKnittingAt: (at: number) => invoke<KnitSession | null>("stop_knitting_at", { at }),
  /** Pauses the timer: a break, the same sitting after it. */
  pauseKnitting: () => invoke<KnitSession | null>("pause_knitting"),
  /** Goes on with the sitting paused, the break left out. */
  resumeKnitting: () => invoke<KnitSession | null>("resume_knitting"),
  /** Knitting time typed in: when it started, and how many seconds. */
  addKnitTime: (projectId: string, startedAt: number, seconds: number) => invoke<KnitSession>("add_knit_time", { projectId, startedAt, seconds }),
  /** A spell put right; one still timed is stopped so. */
  changeKnitSession: (id: string, startedAt: number, seconds: number) => invoke<KnitSession>("change_knit_session", { id, startedAt, seconds }),
  deleteKnitSession: (id: string) => invoke<void>("delete_knit_session", { id }),
  /** The size knitted from a pattern, as its place among its sizes; null for none. */
  setPatternSize: (id: string, index: number | null) => invoke<Pattern>("set_pattern_size", { id, index }),
  /** The currency prices are in, as an ISO code: EUR unless chosen. */
  getCurrency: () => invoke<string>("get_currency"),
  saveCurrency: (code: string) => invoke<string>("save_currency", { code }),
  setProjectMasterclass: (id: string, masterclassId: string) => invoke<Project>("set_project_masterclass", { id, masterclassId }),
  listMasterclasses: () => invoke<Masterclass[]>("list_masterclasses"),
  /** Charts kept as pictures, the newest first. */
  listChartPictures: () => invoke<ChartPicture[]>("list_chart_pictures"),
  /** A new chart: its picture raw, as the body; the rest in headers, as a pattern's upload. */
  addChartPicture: (input: ChartPictureInput, bytes: Uint8Array, size: { width: number; height: number }) =>
    invoke<ChartPicture>("add_chart_picture", bytes, { headers: { "x-input": encodeURIComponent(JSON.stringify(input)), "x-size": `${size.width}x${size.height}` } }),
  updateChartPicture: (id: string, input: ChartPictureInput) => invoke<ChartPicture>("update_chart_picture", { id, input }),
  /** A chart's picture changed: cropped. */
  replaceChartPicture: (id: string, bytes: Uint8Array, size: { width: number; height: number }) =>
    invoke<ChartPicture>("replace_chart_picture", bytes, { headers: { "x-id": encodeURIComponent(id), "x-size": `${size.width}x${size.height}` } }),
  getChartPicture: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_chart_picture", { id }),
  deleteChartPicture: (id: string) => invoke<void>("delete_chart_picture", { id }),
  /** Crochet diagrams, the one changed last first. */
  listCrochetDiagrams: () => invoke<CrochetDiagram[]>("list_crochet_diagrams"),
  /** A new diagram (no id), or the one with that id changed. */
  saveCrochetDiagram: (input: { id: string | null; name: string; notes: string; data: CrochetDiagram["data"] }) => invoke<CrochetDiagram>("save_crochet_diagram", { input }),
  deleteCrochetDiagram: (id: string) => invoke<void>("delete_crochet_diagram", { id }),
  /** Goals for a year, every year's. */
  listGoals: () => invoke<Goal[]>("list_goals"),
  saveGoal: (input: { id: string | null; year: number; kind: Goal["kind"]; label: string; target: number }) => invoke<Goal>("save_goal", { input }),
  /** Your own goal's count. */
  setGoalDone: (id: string, done: number) => invoke<Goal>("set_goal_done", { id, done }),
  removeGoal: (id: string) => invoke<void>("remove_goal", { id }),
  /** Your own abbreviations, for the glossary. */
  listAbbreviations: () => invoke<Abbreviation[]>("list_abbreviations"),
  /** Adds one of yours, or changes the one with that id (or that term). */
  saveAbbreviation: (input: { id: string | null; term: string; meaning: string }) => invoke<Abbreviation>("save_abbreviation", { input }),
  removeAbbreviation: (id: string) => invoke<void>("remove_abbreviation", { id }),
  /** Whether Ravelry's API can be used, and as whom. */
  ravelryAccount: () => invoke<RavelryAccount>("ravelry_account"),
  /** Signs in with Ravelry, in the browser; resolves once Ravelry has answered, or says why not. */
  signInRavelry: () => invoke<RavelryAccount>("sign_in_ravelry"),
  disconnectRavelry: () => invoke<void>("disconnect_ravelry"),
  searchRavelry: (query: RavelryQuery) => invoke<RavelrySearch>("search_ravelry", { query }),
  ravelryPattern: (id: number) => invoke<RavelryPatternDetail>("ravelry_pattern", { id }),
  /** A YouTube link asks YouTube for its title, channel and picture; any other is kept as it is. */
  addMasterclass: (input: { url: string; title?: string; notes?: string; patternId?: string }) => invoke<Masterclass>("add_masterclass", { input }),
  updateMasterclass: (masterclass: Masterclass) => invoke<Masterclass>("update_masterclass", { masterclass }),
  /** Another video for a masterclass, after its others. */
  addMasterclassPart: (masterclassId: string, input: { url: string; title?: string }) => invoke<Masterclass>("add_masterclass_part", { masterclassId, input }),
  /** A video's name, and whether it is watched. */
  updateMasterclassPart: (part: MasterclassPart) => invoke<Masterclass>("update_masterclass_part", { part }),
  moveMasterclassPart: (id: string, position: number) => invoke<Masterclass>("move_masterclass_part", { id, position }),
  removeMasterclassPart: (id: string) => invoke<Masterclass>("remove_masterclass_part", { id }),
  /** A video taken out to be a masterclass of its own; resolves that one. */
  splitMasterclassPart: (id: string) => invoke<Masterclass>("split_masterclass_part", { id }),
  /** Masterclasses made one, in the order given: the first takes the others. */
  bundleMasterclasses: (ids: string[], title: string) => invoke<Masterclass>("bundle_masterclasses", { ids, title }),
  deleteMasterclass: (id: string) => invoke<void>("delete_masterclass", { id }),
  /** By the video's id. */
  getMasterclassThumb: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_masterclass_thumb", { id }),
  /** The chart a project is knitted from ("" for none), and the project's row its first row is knitted on. */
  setProjectChart: (id: string, chartId: string, start: number) => invoke<Project>("set_project_chart", { id, chartId, start }),
  /** Dated now. */
  addLogEntry: (projectId: string, text: string) => invoke<LogEntry>("add_log_entry", { projectId, text }),
  updateLogEntry: (id: string, text: string, at: number) => invoke<LogEntry>("update_log_entry", { id, text, at }),
  deleteLogEntry: (id: string) => invoke<void>("delete_log_entry", { id }),
  setLogPhoto: (id: string, bytes: number[]) => invoke<void>("set_log_photo", { id, bytes }),
  /** Raw binary, as `getCover` returns it. */
  getLogPhoto: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_log_photo", { id }),
  removeLogPhoto: (id: string) => invoke<void>("remove_log_photo", { id }),

  // Gauge swatches. Listed whole: even a cork board's worth is a few hundred.
  listSwatches: () => invoke<Swatch[]>("list_swatches"),
  addSwatch: (input: SwatchInput) => invoke<Swatch>("add_swatch", { input }),
  updateSwatch: (id: string, input: SwatchInput) => invoke<Swatch>("update_swatch", { id, input }),
  deleteSwatch: (id: string) => invoke<void>("delete_swatch", { id }),
  setSwatchPhoto: (id: string, bytes: number[]) => invoke<void>("set_swatch_photo", { id, bytes }),
  /** Raw binary, as `getCover` returns it. */
  getSwatchPhoto: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_swatch_photo", { id }),
  removeSwatchPhoto: (id: string) => invoke<void>("remove_swatch_photo", { id }),

  // Charts, colourwork and lace. Listed whole, squares and all: the list draws them.
  listCheatsheets: () => invoke<Cheatsheet[]>("list_cheatsheets"),
  addCheatsheet: (input: CheatsheetInput) => invoke<Cheatsheet>("add_cheatsheet", { input }),
  updateCheatsheet: (sheet: Cheatsheet) => invoke<Cheatsheet>("update_cheatsheet", { sheet }),
  deleteCheatsheet: (id: string) => invoke<void>("delete_cheatsheet", { id }),
  /** Moves one to a place in the list, from 0; the list as it is then. */
  moveCheatsheet: (id: string, position: number) => invoke<Cheatsheet[]>("move_cheatsheet", { id, position }),
  readCheatsheetCopy: (id: string) => invoke<string>("read_cheatsheet_copy", { id }),
  /** A page that will not be framed, in a window of its own. */
  openCheatsheetWindow: (id: string, url: string, title: string) => invoke<void>("open_cheatsheet_window", { id, url, title }),
  listCharts: () => invoke<Chart[]>("list_charts"),
  getChart: (id: string) => invoke<Chart>("get_chart", { id }),
  addChart: (name: string, data: ChartData) => invoke<Chart>("add_chart", { input: { name, data } }),
  updateChart: (id: string, name: string, data: ChartData) => invoke<Chart>("update_chart", { id, input: { name, data } }),
  deleteChart: (id: string) => invoke<void>("delete_chart", { id }),
  /**
   * Asks where to save an exported file (a chart, a pattern's pages) and writes
   * it: the path, or null if the dialog was cancelled. The bytes go raw, the
   * name and kind in headers.
   */
  saveFile: (kind: "pdf" | "png", name: string, bytes: Uint8Array) =>
    invoke<string | null>("save_file", bytes, { headers: { "x-kind": kind, "x-name": encodeURIComponent(name) } }),

  // People and their measurements. Each change returns the whole person, so
  // the page shows what was stored.
  listPeople: () => invoke<Person[]>("list_people"),
  getPerson: (id: string) => invoke<Person>("get_person", { id }),
  /** Comes with a first, empty set of measurements dated now. */
  addPerson: (input: PersonInput) => invoke<Person>("add_person", { input }),
  /** A measurement of their own left out of `extra` takes its values with it. */
  updatePerson: (id: string, input: PersonInput) => invoke<Person>("update_person", { id, input }),
  deletePerson: (id: string) => invoke<void>("delete_person", { id }),
  addMeasurementSet: (personId: string, input: MeasurementSetInput) => invoke<Person>("add_measurement_set", { personId, input }),
  updateMeasurementSet: (id: string, input: MeasurementSetInput) => invoke<Person>("update_measurement_set", { id, input }),
  deleteMeasurementSet: (id: string) => invoke<Person>("delete_measurement_set", { id }),
  /** Who a project is for, or no one with null. */
  setProjectPerson: (projectId: string, personId: string | null) => invoke<Project>("set_project_person", { projectId, personId }),
  getMeasureUnit: () => invoke<MeasureUnit>("get_measure_unit"),
  /** Asks where to save, then the whole library to one zip there; null when cancelled. */
  makeBackup: (name: string) => invoke<BackupDone | null>("make_backup", { name }),
  /** How far the backup being made has got. */
  backupProgress: () => invoke<BackupProgress>("backup_progress"),
  lastBackup: () => invoke<BackupDone | null>("last_backup"),
  /**
   * Asks for a backup and puts it in place of the library, after saving what
   * is here now beside it as `beforeName`; null when cancelled.
   */
  restoreBackup: (beforeName: string) => invoke<RestoreDone | null>("restore_backup", { beforeName }),
  /** Starts the app again, as after a restore. */
  restartApp: () => invoke<void>("restart_app"),
  saveMeasureUnit: (unit: MeasureUnit) => invoke<MeasureUnit>("save_measure_unit", { unit }),

  // Shops, and the wishlist. Web addresses are tidied by the backend, so use
  // the one that comes back.
  listShops: () => invoke<Shop[]>("list_shops"),
  addShop: (input: ShopInput) => invoke<Shop>("add_shop", { input }),
  updateShop: (id: string, input: ShopInput) => invoke<Shop>("update_shop", { id, input }),
  /** What was to be got there stays on the wishlist, with no shop. */
  deleteShop: (id: string) => invoke<void>("delete_shop", { id }),
  listWishes: () => invoke<Wish[]>("list_wishes"),
  addWish: (input: WishInput) => invoke<Wish>("add_wish", { input }),
  updateWish: (id: string, input: WishInput) => invoke<Wish>("update_wish", { id, input }),
  /** Ticks it as got, today, or puts it back as still wanted. */
  setWishGot: (id: string, got: boolean) => invoke<Wish>("set_wish_got", { id, got }),
  /** It went into the stash or Needles & hooks: that makes it got, too. */
  setWishStashed: (id: string) => invoke<Wish>("set_wish_stashed", { id }),
  deleteWish: (id: string) => invoke<void>("delete_wish", { id }),
  setWishPhoto: (id: string, bytes: number[]) => invoke<void>("set_wish_photo", { id, bytes }),
  /** Raw binary, as `getCover` returns it. */
  getWishPhoto: (id: string) => invoke<ArrayBuffer | ArrayBufferView>("get_wish_photo", { id }),
  removeWishPhoto: (id: string) => invoke<void>("remove_wish_photo", { id }),
  /** Reads a shop's page for the name, brand, price and picture of what is on it. */
  fetchLinkPreview: (url: string) => invoke<LinkPreview>("fetch_link_preview", { url }),
  /** What a shop calls itself, read from its home page; "" when it does not say. */
  fetchShopName: (url: string) => invoke<string>("fetch_shop_name", { url }),
  /** A picture from the web, raw, for the form to downscale before storing. */
  fetchLinkImage: (url: string) => invoke<ArrayBuffer | ArrayBufferView>("fetch_link_image", { url }),

  listYarns: (filter: YarnFilter = {}) => invoke<Yarn[]>("list_yarns", { filter }),
  getYarn: (id: string) => invoke<Yarn>("get_yarn", { id }),
  addYarn: (input: YarnInput) => invoke<Yarn>("add_yarn", { input }),
  updateYarn: (yarn: Yarn) => invoke<Yarn>("update_yarn", { yarn }),
  deleteYarn: (id: string) => invoke<void>("delete_yarn", { id }),
  /** Every family in the weight table, in order, with a count of yarns in it. */
  yarnFacets: () => invoke<YarnWeightFacet[]>("yarn_facets"),

  // Yarn photos. Stored in the same covers folder as pattern covers.
  setYarnPhoto: (yarnId: string, bytes: number[]) =>
    invoke<YarnPhoto>("set_yarn_photo", { yarnId, bytes }),
  /** Raw binary, as `getCover` returns it. */
  getYarnPhoto: (yarnId: string) =>
    invoke<ArrayBuffer | ArrayBufferView>("get_yarn_photo", { yarnId }),
  removeYarnPhoto: (yarnId: string) => invoke<void>("remove_yarn_photo", { yarnId }),
  /** Used up, into the stash's history; or, with false, back in the stash. */
  setYarnUsedUp: (id: string, used: boolean) => invoke<Yarn>("set_yarn_used_up", { id, used }),
  /** Every use of yarn recorded, the newest first. */
  listYarnUsage: () => invoke<YarnUse[]>("list_yarn_usage"),


  // AI metadata.
  getAiSettings: () => invoke<AiSettingsView>("get_ai_settings"),
  /** A ball band read from a photo (a data: URL) by the model set in Settings. */
  readBallBand: (image: string) => invoke<BallBand>("read_ball_band", { image }),
  saveAiSettings: (settings: AiSettingsView, apiKey?: string) =>
    invoke<AiSettingsView>("save_ai_settings", { settings, apiKey }),
  /**
   * Tests the settings given (the form as it stands; nothing is saved), or the
   * saved ones when none are. An empty key uses the saved key.
   */
  testAiConnection: (settings?: AiSettingsView, apiKey?: string) =>
    invoke<AiConnectionTest>("test_ai_connection", { settings, apiKey }),
  /**
   * Asks the model to describe a pattern.
   *
   * `images` carries rendered page pictures for a file with no text layer,
   * which is the only way to read a scan. Omit it when there is text: sending
   * both wastes the payload and some servers reject a mixed request.
   */
  suggestMetadata: (
    patternId: string,
    excerpt: string,
    images: string[] = [],
    pages: number | null = null,
    /** The settings' revision when this was confirmed; see `AiSettingsView.revision`. */
    revision: string | null = null,
  ) => invoke<SuggestionResult>("suggest_metadata", { patternId, excerpt, images, pages, revision }),
  applySuggestion: (patternId: string, after: Pattern) =>
    invoke<Pattern>("apply_suggestion", { patternId, after }),
  undoLastAiChange: (patternId: string) => invoke<Pattern | null>("undo_last_ai_change", {
    patternId,
  }),
  hasAiHistory: (patternId: string) => invoke<boolean>("has_ai_history", { patternId }),
  clearAiHistory: (patternId: string) => invoke<void>("clear_ai_history", { patternId }),

  // Updates. `startupUpdateCheck` is the quiet daily check; it answers
  // `skipped` when there is nothing to say, and its errors are ignored rather
  // than shown — a failed convenience check must never interrupt startup.
  getUpdateSettings: () => invoke<UpdateSettings>("get_update_settings"),
  saveUpdateSettings: (settings: { includeBeta: boolean; checkOnStartup: boolean }) =>
    invoke<void>("save_update_settings", {
      includeBeta: settings.includeBeta,
      checkOnStartup: settings.checkOnStartup,
    }),
  checkForUpdate: (args: { includeBeta: boolean }) =>
    invoke<UpdateOutcome>("check_for_update", args),
  startupUpdateCheck: () => invoke<StartupUpdateOutcome>("startup_update_check"),
  /** Resolves to the downloaded installer's path. */
  downloadUpdate: (args: { assetApiUrl: string; fileName: string }) =>
    invoke<string>("download_update", args),
  /** Runs the installer; the app exits, so this normally never resolves. */
  installUpdate: (args: { path: string }) => invoke<void>("install_update", args),
  /** The version before this one, to go back to; null when there is none. */
  previousVersion: () => invoke<UpdateInfo | null>("previous_version"),
  /** The window has opened: the crash guard's note is taken away (guard.rs). */
  appStarted: () => invoke<void>("app_started"),
};
