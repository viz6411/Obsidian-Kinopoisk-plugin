import {
  AbstractInputSuggest,
  App,
  Modal,
  Notice,
  Plugin,
  PluginSettingTab,
  Setting,
  SettingDefinitionItem,
  TFile,
  parseYaml,
  requestUrl,
} from "obsidian";

// --- API types ---

interface FilmInfo {
  filmId: string;
  nameRu: string;
  nameEn: string;
  year: number;
  type: string;
  description: string;
  shortDescription: string;
  slogan: string;
  filmLength: string;
  posterUrl: string;
  webUrl: string;
  ratingKinopoisk: string;
  ratingVoteCount: string;
  ratingImdb: string;
  ratingFilmCritics: string;
  ratingMpaa: string;
  countries: string[];
  genres: string[];
}

// The full film-detail payload (a superset of the search result). The extra
// index signature lets us read it by a configurable field id without an `any`.
interface FilmDetail extends FilmInfo {
  [key: string]: unknown;
}

// One cast/crew entry from /api/v1/staff?filmId= — the documented per-film
// endpoint (the film payload itself has no director/cast fields, and there is
// no /films/{id}/persons route). `professionKey` discriminates the role
// (ACTOR, DIRECTOR, WRITER, ...); names may be null, so both are read.
interface StaffEntry {
  nameRu: string | null;
  nameEn: string | null;
  professionKey: string;
}

interface SearchResult {
  pagesCount: number;
  searchFilmsCountResult: number;
  films: FilmInfo[];
}

interface QuotaInfo {
  limit: number;
  quota: number;
  requestCount: number;
  resetDateTime: string;
}

// --- Seasons (TV series) types ---
// A single episode. Only `releaseDate` matters: a season counts as "released"
// when at least one of its episodes has a non-empty release date.
interface EpisodeInfo {
  releaseDate: string;
}

interface SeasonInfo {
  number: number;
  episodes: EpisodeInfo[];
}

interface SeasonsResponse {
  total: number;
  items: SeasonInfo[];
}

// A season counts as "released" (already aired) when at least one of its
// episodes has a release date on or before the given day. Upcoming/scheduled
// seasons only carry future (or empty) dates, so they are excluded — e.g. a
// next season announced with a premiere date but not yet broadcast. API dates
// are "YYYY-MM-DD"; comparing calendar days keeps this timezone-safe.
function isReleasedDate(dateStr: string, todayKey: number): boolean {
  const s = (dateStr || "").trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return false;
  const key = (+m[1]) * 10000 + (+m[2]) * 100 + (+m[3]);
  return key <= todayKey;
}

interface GitHubReleaseInfo {
  tag_name: string;
  id: number;
}

// --- Note types ---

type NoteType = "film" | "serial";

// --- Field mapping ---

interface ApiFieldDef {
  id: string;
  label: string;
}

const API_FIELDS: ApiFieldDef[] = [
  { id: "webUrl", label: "Kinopoisk URL" },
  { id: "nameRu", label: "Name (RU)" },
  { id: "nameEn", label: "Name (EN)" },
  { id: "year", label: "Year" },
  { id: "type", label: "Type" },
  { id: "filmLength", label: "Duration" },
  { id: "ratingKinopoisk", label: "Rating (Kinopoisk)" },
  { id: "ratingVoteCount", label: "Votes count" },
  { id: "ratingImdb", label: "Rating (IMDb)" },
  { id: "ratingFilmCritics", label: "Rating (Film critics)" },
  { id: "ratingMpaa", label: "Age rating (MPAA)" },
  { id: "description", label: "Description" },
  { id: "shortDescription", label: "Short description" },
  { id: "slogan", label: "Slogan" },
  // Computed from /api/v1/staff (lazy, cached under `staff-<id>`).
  { id: "director", label: "Director" },
  { id: "actors", label: "Actors (top 5)" },
  { id: "countries", label: "Countries" },
  { id: "genres", label: "Genres" },
  { id: "posterUrl", label: "Poster" },
  // TV-series only (computed from the /seasons endpoint).
  { id: "seasons", label: "Seasons (total, no pilot)" },
  { id: "releasedSeasons", label: "Released seasons" },
];

interface KinopoiskPluginSettings {
  apiKeys: string[];
  posterDir: string;
  serialPosterDir: string;
  cacheDir: string;
  autoCache: boolean;
  // Legacy shared mapping (pre-0.7). Migrated into filmMapping/serialMapping
  // on load; kept here only so old data.json files still parse.
  mapping: Record<string, string>;
  filmMapping: Record<string, string>;
  serialMapping: Record<string, string>;
  // T13 field picker: enabled field ids per type (values from API_FIELDS).
  // Gates enrichment writes; unchecking keeps the mapping value. Defaults to
  // the mapping keys on load (migration), so an upgrade changes nothing.
  filmFields: string[];
  serialFields: string[];
  overwriteExisting: boolean;
  missingProperty: "add" | "ignore";
  checkUpdatesOnStartup: boolean;
  filmNoteProperty: string;
  filmNoteValue: string;
  serialNoteProperty: string;
  serialNoteValue: string;
  // Vault path (with .md) of the markdown template applied when enriching;
  // empty string = no template (current behavior).
  filmTemplate: string;
  serialTemplate: string;
  // One-time flag: the 0.8.0 seasons-field migration has already run for this
  // install, so a seasons field the user later disabled is not revived on load.
  seasonsFieldsMigrated: boolean;
  // T18 age selector for the rating refresh: combined into one window at
  // invocation (days + months * 30 + years * 365); at least one must be > 0.
  ratingRefreshDays: number;
  ratingRefreshMonths: number;
  ratingRefreshYears: number;
}

const DEFAULT_SETTINGS: KinopoiskPluginSettings = {
  apiKeys: [],
  posterDir: "Films_posters",
  serialPosterDir: "TV_series_posters",
  cacheDir: ".kinopoisk-cache",
  autoCache: true,
  mapping: {},
  filmMapping: {
    webUrl: "kinopoisk",
    ratingKinopoisk: "kp_rating",
    description: "description",
    posterUrl: "poster",
  },
  serialMapping: {
    webUrl: "kinopoisk",
    ratingKinopoisk: "kp_rating",
    description: "description",
    posterUrl: "poster",
    seasons: "seasons",
    releasedSeasons: "released_seasons",
  },
  filmFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl"],
  serialFields: [
    "webUrl",
    "ratingKinopoisk",
    "description",
    "posterUrl",
    "seasons",
    "releasedSeasons",
  ],
  overwriteExisting: true,
  missingProperty: "add",
  checkUpdatesOnStartup: true,
  filmNoteProperty: "type",
  filmNoteValue: "film",
  serialNoteProperty: "type",
  serialNoteValue: "serial",
  filmTemplate: "",
  serialTemplate: "",
  seasonsFieldsMigrated: false,
  ratingRefreshDays: 0,
  ratingRefreshMonths: 0,
  ratingRefreshYears: 0,
};

// --- Update check ---

const PLUGIN_REPO = "viz6411/Obsidian-Kinopoisk-plugin";

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

// --- Cache helpers ---

// Raw cache record: the { ts, data } wrapper when present, the bare payload
// for legacy files, null on miss/parse error. Callers that must inspect the
// record age (T16 ts) rather than just the cached data use this directly.
async function readCacheRecord(
  settings: KinopoiskPluginSettings,
  app: App,
  key: string
): Promise<unknown> {
  try {
    const cachePath = `${settings.cacheDir}/${key}.json`;
    if (await app.vault.adapter.exists(cachePath)) {
      const content = await app.vault.adapter.read(cachePath);
      return JSON.parse(content);
    }
  } catch {
    // cache miss is ok
  }
  return null;
}

// Cache records are stored wrapped as { ts: creation time (epoch ms), data }
// so every record carries its creation time. Older cache files hold the bare
// payload (no `ts`): they stay readable, their age is simply unknown.
async function getCache(
  settings: KinopoiskPluginSettings,
  app: App,
  key: string
): Promise<unknown> {
  const parsed = await readCacheRecord(settings, app, key);
  if (
    parsed !== null &&
    typeof parsed === "object" &&
    !Array.isArray(parsed) &&
    typeof (parsed as { ts?: unknown }).ts === "number" &&
    "data" in (parsed as object)
  ) {
    return (parsed as { data: unknown }).data;
  }
  return parsed; // legacy record: bare payload, age unknown
}

async function setCache(
  settings: KinopoiskPluginSettings,
  app: App,
  key: string,
  data: unknown
): Promise<void> {
  try {
    const cachePath = `${settings.cacheDir}/${key}.json`;
    const dir = settings.cacheDir;
    if (!(await app.vault.adapter.exists(dir + "/"))) {
      try {
        await app.vault.adapter.mkdir(dir);
      } catch {
        // dir may already exist
      }
    }
    await app.vault.adapter.write(
      cachePath,
      JSON.stringify({ ts: Date.now(), data }, null, 2)
    );
  } catch (e) {
    console.error("Cache write error:", e);
  }
}

// --- API helper with graceful error handling ---

// Returns `unknown` so the API body is never treated as `any`; each caller
// narrows it to the concrete shape it expects.
async function kinopoiskRequest(
  settings: KinopoiskPluginSettings,
  endpoint: string
): Promise<unknown> {
  const keys = settings.apiKeys.map((k) => k.trim()).filter((k) => k !== "");

  if (keys.length === 0) {
    throw new Error(
      "No Kinopoisk API key configured. Please add one in plugin settings (Settings → Kinopoisk Plugin → API Keys)."
    );
  }

  let lastError: Error | null = null;

  for (const key of keys) {
    try {
      const response = await requestUrl({
        url: `https://kinopoiskapiunofficial.tech${endpoint}`,
        method: "GET",
        headers: { "X-API-KEY": key },
        throw: false,
      });

      if (response.status === 402 || response.status === 403) {
        console.warn(
          `Kinopoisk quota exhausted for key ${key.slice(0, 4)}...`
        );
        continue;
      }

      if (response.status >= 400) {
        throw new Error(`API error: ${response.status} ${endpoint}`);
      }

      // `response.json` is `any` per the Obsidian API; downcast to `unknown`.
      return response.json as unknown;
    } catch (e) {
      lastError = e instanceof Error ? e : new Error(String(e));
      console.warn(
        `Kinopoisk request failed with key ${key.slice(0, 4)}...`,
        lastError.message
      );
    }
  }

  const errorMessage = lastError ? lastError.message : "Unknown error";
  const instructions =
    "Please check:\n" +
    "1. Your internet connection\n" +
    "2. That the Kinopoisk API is available (kinopoiskapiunofficial.tech)\n" +
    "3. That your API key is valid and has remaining quota\n" +
    "4. Try again in a few minutes";

  console.error("Kinopoisk API request failed:", errorMessage);
  throw new Error(
    `Failed to connect to Kinopoisk API: ${errorMessage}\n\n${instructions}`
  );
}

// --- Frontmatter helpers ---

interface ParsedNote {
  frontmatter: Record<string, unknown>;
  body: string;
}

function parseNote(content: string): ParsedNote {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (match) {
    let frontmatter: Record<string, unknown> = {};
    try {
      frontmatter = (parseYaml(match[1]) as Record<string, unknown>) || {};
    } catch (e) {
      console.warn("Failed to parse frontmatter YAML:", e);
    }
    return { frontmatter, body: match[2] };
  }
  return { frontmatter: {}, body: content };
}

// Scalar YAML formatting: quote values that would otherwise be ambiguous
// (empty, containing ":"/"#"/flow braces, leading space, or already quoted).
function formatScalar(str: string): string {
  if (
    str === "" ||
    str.includes(":") ||
    str.includes("#") ||
    str.includes("{") ||
    str.includes("}") ||
    str.startsWith(" ") ||
    str.startsWith('"')
  ) {
    const escaped = str.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return str;
}

// Stringify a mapped API value for a scalar frontmatter property. List items
// may be objects (genres/countries arrive as [{genre}/{country}]); flatten
// them to their string part and join. Plain values keep String() behavior.
function stringifyValue(val: unknown): string {
  if (Array.isArray(val)) {
    return val
      .map((v) =>
        v !== null && typeof v === "object"
          ? Object.values(v).find((x) => typeof x === "string") ?? ""
          : String(v)
      )
      .join(",");
  }
  return String(val);
}

// Resolve one API field id to its value from the available sources: seasons
// counts (null when the payload is unavailable), director/actors (from the
// staff payload), everything else from the film detail. Computed fields
// without data return null so callers skip them uniformly.
function resolveFieldValue(
  fieldId: string,
  detail: FilmDetail,
  seasonCounts: { seasons: number; releasedSeasons: number } | null,
  staff: StaffEntry[] | null
): unknown {
  if (fieldId === "seasons" || fieldId === "releasedSeasons") {
    if (!seasonCounts) return null;
    return fieldId === "seasons"
      ? seasonCounts.seasons
      : seasonCounts.releasedSeasons;
  }
  if (fieldId === "director" || fieldId === "actors") {
    const names = (staff || [])
      .filter(
        (s) =>
          s.professionKey === (fieldId === "director" ? "DIRECTOR" : "ACTOR")
      )
      .map((s) => s.nameRu || s.nameEn || "")
      .filter((n) => n !== "");
    return fieldId === "director" ? names.join(", ") : names.slice(0, 5);
  }
  return detail[fieldId];
}

// Epic-wording aliases for template placeholders: {{title}} -> nameRu,
// {{rating}} -> ratingKinopoisk. Every other placeholder name is an
// API_FIELDS id; unknown names expand to an empty string.
const PLACEHOLDER_ALIASES: Record<string, string> = {
  title: "nameRu",
  rating: "ratingKinopoisk",
};

// Collect {{placeholder}} names occurring in template VALUES (strings nested
// in arrays/objects included). Frontmatter keys are never touched.
function collectTemplatePlaceholders(fm: Record<string, unknown>): Set<string> {
  const names = new Set<string>();
  const walk = (v: unknown): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g))
        names.add(m[1].trim());
    } else if (Array.isArray(v)) {
      v.forEach(walk);
    } else if (v !== null && typeof v === "object") {
      Object.values(v).forEach(walk);
    }
  };
  Object.values(fm).forEach(walk);
  return names;
}

// Expand {{...}} tokens in template frontmatter values. Only template data is
// rewritten — note and API values are merged afterwards untouched.
function expandPlaceholders(
  value: unknown,
  resolve: (name: string) => string
): unknown {
  if (typeof value === "string") {
    return value.replace(
      /\{\{\s*([^{}]+?)\s*\}\}/g,
      (_m, name: string) => resolve(name)
    );
  }
  if (Array.isArray(value)) return value.map((v) => expandPlaceholders(v, resolve));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value))
      out[k] = expandPlaceholders(v, resolve);
    return out;
  }
  return value;
}

function serializeFrontmatter(data: Record<string, unknown>): string {
  const lines: string[] = [];
  for (const [key, value] of Object.entries(data)) {
    // Preserve empty properties (e.g. "rating:") instead of dropping them.
    if (value === null || value === undefined) {
      lines.push(`${key}:`);
      continue;
    }
    // Arrays are written as YAML block lists — Obsidian's list-property
    // format (e.g. the top-5 actors field). Item scalars reuse formatScalar.
    if (Array.isArray(value)) {
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${formatScalar(item === null || item === undefined ? "" : String(item))}`);
      }
      continue;
    }
    const str = String(value);
    // Multi-line values (e.g. a description with paragraphs) are written as a
    // YAML literal block scalar — the exact format Obsidian writes when you
    // press Shift+Enter in the properties panel:
    //   description: |-
    //     line one
    //
    //     line two
    // Obsidian's frontmatter parser renders a multi-line double-quoted value
    // as red/broken, so real newlines must never live inside a quoted scalar.
    if (str.includes("\n")) {
      const trimmed = str.replace(/\n+$/, "");
      lines.push(`${key}: |-`);
      for (const line of trimmed.split("\n")) {
        lines.push(line === "" ? "" : `  ${line}`);
      }
      continue;
    }
    lines.push(`${key}: ${formatScalar(str)}`);
  }
  return lines.join("\n");
}

function rebuildNote(
  original: string,
  updates: Record<string, unknown>,
  base: Record<string, unknown> = {}
): string {
  const { frontmatter, body } = parseNote(original);
  // Merge order (strategy A): template base ← existing note values ← updates.
  const merged: Record<string, unknown> = { ...base, ...frontmatter, ...updates };
  const fmStr = serializeFrontmatter(merged);
  return `---\n${fmStr}\n---\n${body}`;
}

// --- Film Selection Modal ---

class FilmSelectionModal extends Modal {
  films: FilmInfo[];
  onSelect: (film: FilmInfo) => void;
  title: string;

  constructor(
    app: App,
    films: FilmInfo[],
    onSelect: (film: FilmInfo) => void,
    title: string
  ) {
    super(app);
    this.films = films;
    this.onSelect = onSelect;
    this.title = title;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.title });

    this.films.forEach((film) => {
      // Layout is driven by CSS classes (added below in <style>); only the
      // per-item box model is set here, via the sanctioned setCssStyles.
      const item = contentEl.createDiv({
        cls: "kinopoisk-film-selection-item",
      });
      item.setCssStyles({
        margin: "10px 0",
        padding: "10px",
        border: "1px solid var(--background-modifier-border)",
        borderRadius: "6px",
        cursor: "pointer",
      });

      const title = item.createDiv({
        cls: "kinopoisk-film-selection-title",
        text: `${film.nameRu || film.nameEn || "Без названия"} (${film.year})`,
      });
      title.setCssStyles({ fontWeight: "600", marginBottom: "5px" });

      if (film.description) {
        const desc = item.createDiv({
          cls: "kinopoisk-film-selection-desc",
          text: film.description,
        });
        desc.setCssStyles({
          fontSize: "14px",
          color: "var(--text-muted)",
          maxHeight: "60px",
          overflow: "hidden",
        });
      }

      item.onclick = () => {
        this.onSelect(film);
        this.close();
      };
    });
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

// --- Property name suggest (type-ahead + free text) ---

class PropertySuggest extends AbstractInputSuggest<string> {
  private props: string[];
  private inputEl: HTMLInputElement;

  constructor(app: App, inputEl: HTMLInputElement, props: string[]) {
    super(app, inputEl);
    this.props = props;
    this.inputEl = inputEl;
    // The base suggest manager handles Enter but not Tab (it registers
    // arrows, Home/End and Enter only), so Tab would just move focus away.
    // Make Tab select the highlighted suggestion, same as Enter. The scope
    // is active only while the suggestion list is open, so native Tab
    // behavior is preserved when the list is closed.
    this.scope.register([], "Tab", (evt: KeyboardEvent) => {
      const item = document.querySelector<HTMLElement>(
        ".suggestion-container .suggestion-item.is-selected"
      );
      const value = item?.textContent ?? "";
      if (!item || value === "") return;
      this.selectSuggestion(value, evt);
      return false;
    });
  }

  setProps(props: string[]): void {
    this.props = props;
  }

  getSuggestions(query: string): string[] {
    if (!query || query.trim() === "") return this.props;
    const q = query.trim().toLowerCase();
    return this.props.filter((p) => p.toLowerCase().includes(q));
  }

  renderSuggestion(value: string, el: HTMLElement): void {
    el.setText(value);
  }

  selectSuggestion(value: string, evt: MouseEvent | KeyboardEvent): void {
    this.setValue(value);
    // The base setValue() assigns the value without dispatching `input`,
    // so TextComponent.onChange (the mapping save path) never runs and the
    // mapping keeps the typed prefix. Re-dispatch `input` so the selection
    // goes through the exact same onChange -> saveData path as typing.
    this.inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    // Close after the dispatch: the re-dispatched event synchronously
    // re-opens the suggestion list for the new value.
    this.close();
  }
}

// --- Plugin ---

export default class KinopoiskPlugin extends Plugin {
  settings: KinopoiskPluginSettings;

  async onload(): Promise<void> {
    const rawData: Record<string, unknown> =
      ((await this.loadData()) as Record<string, unknown>) || {};

    // Migrate old settings format (apiKey/apiKey2/apiKey3) to new (apiKeys[])
    const oldKeys: string[] = [rawData.apiKey, rawData.apiKey2, rawData.apiKey3]
      .map((k) => (typeof k === "string" ? k.trim() : ""))
      .filter((k) => k !== "");
    delete rawData.apiKey;
    delete rawData.apiKey2;
    delete rawData.apiKey3;

    // Migrate settings that only knew films: serial detection gets its own
    // pair of fields, defaulting to type/serial when absent.
    if (typeof rawData.serialNoteProperty !== "string") {
      rawData.serialNoteProperty = "type";
    }
    if (typeof rawData.serialNoteValue !== "string") {
      rawData.serialNoteValue = "serial";
    }

    // Migrate the legacy shared mapping into per-type mappings (0.7.0).
    // Films keep the old mapping; serials start from the same defaults so an
    // upgrade does not silently change serial enrichment behavior.
    if (typeof rawData.filmMapping !== "object" || rawData.filmMapping === null) {
      const legacy =
        rawData.mapping && typeof rawData.mapping === "object"
          ? (rawData.mapping as Record<string, string>)
          : {};
      rawData.filmMapping = legacy;
    }
    if (
      typeof rawData.serialMapping !== "object" ||
      rawData.serialMapping === null
    ) {
      const legacy =
        rawData.mapping && typeof rawData.mapping === "object"
          ? (rawData.mapping as Record<string, string>)
          : {};
      rawData.serialMapping = { ...DEFAULT_SETTINGS.filmMapping, ...legacy };
    }
    delete rawData.mapping;

    if (typeof rawData.serialPosterDir !== "string") {
      rawData.serialPosterDir = "TV_series_posters";
    }

    // 0.8.0 migration: make the two TV-series-only seasons fields available in
    // the serial mapping. Add them only when the user has never configured
    // them (no key present) so a user who intentionally disabled a field is
    // not reverted on next load. Idempotent once the flag is set.
    if (!rawData.seasonsFieldsMigrated) {
      const sm = rawData.serialMapping as Record<string, string> | null | undefined;
      if (sm && !("seasons" in sm) && !("releasedSeasons" in sm)) {
        sm.seasons = "seasons";
        sm.releasedSeasons = "released_seasons";
      }
      rawData.seasonsFieldsMigrated = true;
    }

    // 0.12.0 (T13): the field picker defaults to the keys of the existing
    // per-type mappings, so an upgrade keeps enriching the same fields without
    // any user action. Only when the picker keys are absent; idempotent.
    const pickerSources: [string, string][] = [
      ["filmFields", "filmMapping"],
      ["serialFields", "serialMapping"],
    ];
    for (const [fieldsKey, mappingKey] of pickerSources) {
      if (Array.isArray(rawData[fieldsKey])) continue;
      const m = rawData[mappingKey] as Record<string, string> | null | undefined;
      rawData[fieldsKey] = m
        ? Object.keys(m).filter((id) => API_FIELDS.some((f) => f.id === id))
        : [];
    }

    this.settings = Object.assign({}, DEFAULT_SETTINGS, rawData);

    // Object.assign shares the DEFAULT_SETTINGS array reference when the key
    // is absent, and the settings tab mutates apiKeys in place (push/splice) —
    // that would pollute the defaults for later loads. Hand out a copy.
    if (!Array.isArray(rawData.apiKeys)) {
      this.settings.apiKeys = [...DEFAULT_SETTINGS.apiKeys];
    }

    if (this.settings.apiKeys.length === 0 && oldKeys.length > 0) {
      this.settings.apiKeys = oldKeys;
    }
    await this.saveData(this.settings);

    this.addSettingTab(new KinopoiskSettingsTab(this.app, this));

    // Command: check for updates
    this.addCommand({
      id: "kinopoisk-check-updates",
      name: "Check for plugin updates",
      callback: async () => {
        await this.checkForUpdates(true);
      },
    });

    if (this.settings.checkUpdatesOnStartup) {
      this.app.workspace.onLayoutReady(() => {
        // Fire-and-forget background check; swallow rejections.
        this.checkForUpdates(false).catch((e) => {
          console.warn("Startup update check failed:", e);
        });
      });
    }

    // Command: enrich current file (auto-detects film vs serial)
    this.addCommand({
      id: "kinopoisk-enrich-current",
      name: "Enrich current note (film/serial) from Kinopoisk",
      callback: async () => {
        await this.enrichCurrentFile();
      },
    });

    // Commands: enrich all film notes / serial notes / both
    this.addCommand({
      id: "kinopoisk-enrich-all-films",
      name: "Enrich all film notes from Kinopoisk",
      callback: async () => {
        await this.enrichAllNotes("film");
      },
    });
    this.addCommand({
      id: "kinopoisk-enrich-all-serials",
      name: "Enrich all serial notes from Kinopoisk",
      callback: async () => {
        await this.enrichAllNotes("serial");
      },
    });
    this.addCommand({
      id: "kinopoisk-enrich-all",
      name: "Enrich all film and serial notes from Kinopoisk",
      callback: async () => {
        await this.enrichAllNotes("all");
      },
    });

    // Command: check quota
    this.addCommand({
      id: "kinopoisk-check-quota",
      name: "Check Kinopoisk API quota",
      callback: async () => {
        await this.checkQuota();
      },
    });
  }

  onunload(): void {
    // Cleanup
  }

  // --- Update check ---

  async checkForUpdates(showResult: boolean): Promise<void> {
    const current = this.manifest.version;
    try {
      const response = await requestUrl({
        url: `https://api.github.com/repos/${PLUGIN_REPO}/releases/latest`,
        method: "GET",
        headers: { Accept: "application/vnd.github+json" },
        throw: false,
      });
      if (response.status < 200 || response.status >= 300) {
        throw new Error(`GitHub API HTTP ${response.status}`);
      }
      const release = response.json as GitHubReleaseInfo;
      const latest = String(release.tag_name || "").replace(/^v/, "");
      if (!latest) {
        throw new Error("No release tag found");
      }
      if (compareVersions(latest, current) > 0) {
        new Notice(
          ` Update available: v${latest} (you have v${current}). Get it from ${PLUGIN_REPO}/releases.`,
          15000
        );
      } else if (showResult) {
        new Notice(`✅ You are on the latest version (v${current}).`);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (showResult) {
        new Notice(`⚠️ Could not check for updates: ${message}`, 8000);
      } else {
        console.warn("Update check failed:", message);
      }
    }
  }

  // --- Note type detection (configurable per type) ---

  private matchesNote(
    frontmatter: Record<string, unknown>,
    prop: string,
    value: string
  ): boolean {
    const p = (prop || "").trim();
    if (p === "") return false;
    if (!(p in frontmatter)) return false;
    const actual = frontmatter[p];
    return String(actual).toLowerCase() === (value || "").trim().toLowerCase();
  }

  isFilmNote(frontmatter: Record<string, unknown>): boolean {
    return this.matchesNote(
      frontmatter,
      this.settings.filmNoteProperty,
      this.settings.filmNoteValue
    );
  }

  isSerialNote(frontmatter: Record<string, unknown>): boolean {
    return this.matchesNote(
      frontmatter,
      this.settings.serialNoteProperty,
      this.settings.serialNoteValue
    );
  }

  detectNoteType(frontmatter: Record<string, unknown>): NoteType | null {
    if (this.isFilmNote(frontmatter)) return "film";
    if (this.isSerialNote(frontmatter)) return "serial";
    return null;
  }

  private preferApiType(t: NoteType): string {
    return t === "serial" ? "TV_SERIES" : "FILM";
  }

  /**
   * Infer the note type of an untyped note from its Kinopoisk search results
   * (task #82): all FILM -> "film", all TV_SERIES -> "serial". Mixed
   * FILM+TV_SERIES results open a FilmSelectionModal — the picked film also
   * decides the type. Empty results fall back to the "no entries" notice.
   * The resolved type is reported via `onType`; `picked` is set only when the
   * type came from a modal pick (the caller then processes that film
   * directly), otherwise the usual best-film selection applies.
   * Headless callers (task #88) pass `headless = true`: the modal is never
   * opened and ambiguous results default to FILM (owner's CLI convention).
   */
  inferNoteType(
    films: FilmInfo[],
    filmName: string,
    onType: (noteType: NoteType, picked?: FilmInfo) => void,
    headless = false
  ): void {
    if (films.length === 0) {
      new Notice(`No entries found for "${filmName}".`);
      return;
    }

    const types = new Set(films.map((f) => f.type));
    if (types.size === 1) {
      onType(films[0].type === "TV_SERIES" ? "serial" : "film");
      return;
    }

    // Headless: no modal — ambiguous results default to FILM; the caller
    // picks the first suitable result via its usual best-film selection.
    if (headless) {
      onType("film");
      return;
    }

    // Mixed (or unknown) types: the user picks the title; its Kinopoisk type
    // decides film vs serial.
    const modal = new FilmSelectionModal(
      this.app,
      films,
      (film) => {
        onType(film.type === "TV_SERIES" ? "serial" : "film", film);
      },
      `Select a film or serial for "${filmName}"`
    );
    modal.open();
  }

  // --- Per-type settings accessors (films vs serials) ---

  /** Field→property mapping that applies to a note of the given type. */
  private mappingForType(t: NoteType): Record<string, string> {
    return t === "serial"
      ? this.settings.serialMapping
      : this.settings.filmMapping;
  }

  /** Poster directory that applies to a note of the given type. */
  private posterDirForType(t: NoteType): string {
    return t === "serial"
      ? this.settings.serialPosterDir
      : this.settings.posterDir;
  }

  // --- Enrich current file (auto-detects film vs serial) ---

  async enrichCurrentFile(): Promise<void> {
    const file = this.app.workspace.getActiveFile();
    if (!file) {
      new Notice("No active file. Open a film or serial note first.");
      return;
    }

    const content = await this.app.vault.read(file);
    const { frontmatter } = parseNote(content);
    const explicitType = this.detectNoteType(frontmatter);

    const filmName = file.basename;
    new Notice(
      explicitType !== null
        ? `Detected ${explicitType} note. Searching Kinopoisk for "${filmName}"...`
        : `Searching Kinopoisk for "${filmName}"...`
    );

    try {
      const searchResult = (await this.searchFilms(filmName)) as SearchResult;
      const films = searchResult.films || [];

      // Continuation once the note type is known: `picked` is set when the
      // type came from a FilmSelectionModal pick (mixed search results), in
      // which case that film is processed directly; otherwise the usual
      // best-film selection runs.
      const continueWithType = (noteType: NoteType, picked?: FilmInfo) => {
        if (picked) {
          this.processFilmSelection(picked, file, filmName, noteType).catch(
            (e) => {
              console.error("Kinopoisk enrichment error:", e);
            }
          );
          return;
        }
        this.selectBestFilm(films, file, filmName, noteType);
      };

      if (explicitType !== null) {
        // Explicit type in the frontmatter is a manual override (safety net
        // against Kinopoisk bugs and type-bound templates): never re-inferred.
        if (films.length === 0) {
          new Notice(`No entries found for "${filmName}".`);
          return;
        }
        continueWithType(explicitType);
        return;
      }

      // Untyped note: infer the type from the search results (empty results
      // fall back to the "no entries" notice inside inferNoteType).
      this.inferNoteType(films, filmName, continueWithType);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      new Notice(`❌ ${message}`, 10000);
      console.error("Kinopoisk enrichment error:", e);
    }
  }

  /**
   * Continue enrichment once the note type is known: pick the best film from
   * the search results (exact name match, preferring the API type that fits
   * the note type). Ambiguous results open a selection modal.
   */
  private selectBestFilm(
    films: FilmInfo[],
    file: TFile,
    filmName: string,
    noteType: NoteType
  ): void {
    const prefer = this.preferApiType(noteType);
    const lower = filmName.toLowerCase();
    // Exact name match, preferring the expected API type (TV_SERIES / FILM).
    // (nameRu can be undefined for some API results — guard against it.)
    let bestFilm = films.find(
      (f) => (f.nameRu || "").toLowerCase() === lower && f.type === prefer
    );
    if (!bestFilm) {
      bestFilm = films.find((f) => (f.nameRu || "").toLowerCase() === lower);
    }

    if (!bestFilm && films.length > 1) {
      const label = noteType === "serial" ? "serial" : "film";
      const modal = new FilmSelectionModal(
        this.app,
        films,
        (film) => {
          // Handle rejections so the promise is not left floating.
          this.processFilmSelection(film, file, filmName, noteType).catch(
            (e) => {
              console.error("Kinopoisk enrichment error:", e);
            }
          );
        },
        `Select a ${label}`
      );
      modal.open();
      return;
    }

    if (!bestFilm) bestFilm = films[0];
    this.processFilmSelection(bestFilm, file, filmName, noteType).catch(
      (e) => {
        console.error("Kinopoisk enrichment error:", e);
      }
    );
  }

  // --- Enrich an arbitrary file by vault path (external/headless callers) ---

  async enrichFileByPath(path: string): Promise<void> {
    const abstract = this.app.vault.getAbstractFileByPath(path);
    if (!(abstract instanceof TFile)) {
      new Notice(`File not found: ${path}`);
      console.warn("enrichFileByPath: file not found:", path);
      return;
    }

    try {
      const content = await this.app.vault.read(abstract);
      const { frontmatter } = parseNote(content);
      const explicitType = this.detectNoteType(frontmatter);

      const filmName = abstract.basename;
      const searchResult = (await this.searchFilms(filmName)) as SearchResult;
      const films = searchResult.films || [];

      if (films.length === 0) {
        new Notice(`No entries found for "${filmName}".`);
        return;
      }

      // Untyped note (headless, task #88): infer the type from the search
      // results — never open a modal; ambiguous results default to FILM.
      let noteType = explicitType;
      if (noteType === null) {
        this.inferNoteType(films, filmName, (t) => {
          noteType = t;
        }, true);
        if (noteType === null) return; // defensive: headless always resolves
      }

      const prefer = this.preferApiType(noteType);
      const lower = filmName.toLowerCase();
      const bestFilm =
        films.find(
          (f) => (f.nameRu || "").toLowerCase() === lower && f.type === prefer
        ) ||
        films.find((f) => (f.nameRu || "").toLowerCase() === lower) ||
        films[0];

      await this.processFilmSelection(bestFilm, abstract, filmName, noteType);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      new Notice(`❌ ${message}`, 10000);
      console.error("Kinopoisk enrichment error:", e);
    }
  }

  // --- Seasons (TV series) ---

  // Fetch the seasons payload for a TV series (cached). Returns null when the
  // series has no seasons data (e.g. a plain film) so callers can skip.
  async fetchSeasons(filmId: string): Promise<SeasonsResponse | null> {
    const cached = (await getCache(this.settings, this.app, `seasons-${filmId}`)) as
      | SeasonsResponse
      | null;
    if (cached) return cached;
    let data: SeasonsResponse;
    try {
      data = (await kinopoiskRequest(
        this.settings,
        `/api/v2.2/films/${filmId}/seasons`
      )) as SeasonsResponse;
    } catch (e) {
      console.warn(`Seasons endpoint unavailable for ${filmId}:`, e);
      return null;
    }
    if (!data || !Array.isArray(data.items)) return null;
    await setCache(this.settings, this.app, `seasons-${filmId}`, data);
    return data;
  }

  // Fetch the cast/crew payload for a film (cached under its own key so the
  // film-<id> cache format stays untouched). Returns null when the endpoint is
  // unavailable so the director/actors fields are simply skipped.
  async fetchStaff(filmId: string): Promise<StaffEntry[] | null> {
    const cached = (await getCache(this.settings, this.app, `staff-${filmId}`)) as
      | StaffEntry[]
      | null;
    if (cached) return cached;
    let data: unknown;
    try {
      data = await kinopoiskRequest(
        this.settings,
        `/api/v1/staff?filmId=${filmId}`
      );
    } catch (e) {
      console.warn(`Staff endpoint unavailable for ${filmId}:`, e);
      return null;
    }
    if (!Array.isArray(data)) return null;
    await setCache(this.settings, this.app, `staff-${filmId}`, data);
    return data as StaffEntry[];
  }

  // Compute the two season counts per the user's definitions:
  //   seasons            = all seasons except the pilot (number 0)
  //   releasedSeasons    = seasons (except the pilot) that have already aired,
  //                        i.e. at least one episode with a release date on or
  //                        before today. Upcoming/scheduled seasons carry only
  //                        future (or empty) dates and are therefore excluded.
  static computeSeasonCounts(resp: SeasonsResponse): {
    seasons: number;
    releasedSeasons: number;
  } {
    const now = new Date();
    const todayKey = now.getFullYear() * 10000 + (now.getMonth() + 1) * 100 + now.getDate();
    let seasons = 0;
    let releasedSeasons = 0;
    for (const s of resp.items) {
      if (s.number === 0) continue; // skip the pilot
      seasons++;
      const released = (s.episodes || []).some((e) =>
        isReleasedDate(e.releaseDate, todayKey)
      );
      if (released) releasedSeasons++;
    }
    return { seasons, releasedSeasons };
  }

  // --- Search films/series ---

  async searchFilms(keyword: string): Promise<unknown> {
    const cacheKey = `search-${encodeURIComponent(keyword)}`;
    const cached = (await getCache(this.settings, this.app, cacheKey)) as
      | SearchResult
      | null;
    if (cached) return cached;
    const endpoint = `/api/v2.1/films/search-by-keyword?keyword=${encodeURIComponent(
      keyword
    )}&page=1`;
    const data = (await kinopoiskRequest(
      this.settings,
      endpoint
    )) as SearchResult;
    await setCache(this.settings, this.app, cacheKey, data);
    return data;
  }

  // --- Process film/series selection ---

  async processFilmSelection(
    film: FilmInfo,
    file: TFile,
    filmName: string,
    noteType: NoteType
  ): Promise<boolean> {
    try {
      new Notice(
        `Processing: "${film.nameRu || film.nameEn || "Без названия"}" (${film.year}). Getting details...`
      );

      let detail: FilmDetail = (await getCache(
        this.settings,
        this.app,
        `film-${film.filmId}`
      )) as FilmDetail;

      if (!detail) {
        detail = (await kinopoiskRequest(
          this.settings,
          `/api/v2.2/films/${film.filmId}`
        )) as FilmDetail;
        await setCache(this.settings, this.app, `film-${film.filmId}`, detail);
      }

      const original = await this.app.vault.read(file);
      const { frontmatter } = parseNote(original);

      // Merge strategy A: when a template is configured for this note type,
      // its frontmatter is the base; existing note values take priority over
      // it; mapped API values are layered on top below (respecting
      // overwriteExisting / missingProperty). No template (or unreadable) =
      // current behavior unchanged. {{...}} placeholders in template values
      // are expanded from film data before the merge (task #91).
      const templatePath = (
        noteType === "serial"
          ? this.settings.serialTemplate
          : this.settings.filmTemplate
      ).trim();
      let templateFm: Record<string, unknown> | null = null;
      if (templatePath !== "") {
        const templateFile = this.app.vault.getAbstractFileByPath(templatePath);
        if (templateFile instanceof TFile) {
          try {
            templateFm = parseNote(
              await this.app.vault.read(templateFile)
            ).frontmatter;
          } catch (e) {
            console.warn(`Failed to read note template "${templatePath}":`, e);
          }
        } else {
          console.warn(
            `Note template "${templatePath}" not found; enriching without it.`
          );
        }
      }
      // Basis for the overwrite/missing checks below: template values with
      // existing note values on top (note wins).
      const mergedExisting: Record<string, unknown> = templateFm
        ? { ...templateFm, ...frontmatter }
        : frontmatter;

      const updates: Record<string, unknown> = {};
      const mapping = this.mappingForType(noteType);
      // T13: the field picker gates which mapped fields enrichment writes.
      const enabledFields =
        noteType === "serial"
          ? this.settings.serialFields
          : this.settings.filmFields;

      // Placeholder names used in the template (task #91). Expanding them may
      // need the seasons/staff payloads, so the lazy-fetch conditions below
      // consult this set too.
      const templatePlaceholders =
        templateFm !== null ? collectTemplatePlaceholders(templateFm) : new Set<string>();

      // TV-series only: fetch season data once and expose it as two computed
      // fields (seasons / releasedSeasons) to the mapping loop below.
      let seasonCounts: { seasons: number; releasedSeasons: number } | null =
        null;
      if (
        (noteType === "serial" &&
          (enabledFields.includes("seasons") ||
            enabledFields.includes("releasedSeasons")) &&
          (mapping["seasons"] || mapping["releasedSeasons"])) ||
        templatePlaceholders.has("seasons") ||
        templatePlaceholders.has("releasedSeasons")
      ) {
        const resp = await this.fetchSeasons(film.filmId);
        if (resp) seasonCounts = KinopoiskPlugin.computeSeasonCounts(resp);
      }

      // director / actors: computed from the staff endpoint, fetched once and
      // only when at least one of the two fields is mapped or used as a
      // template placeholder.
      let staff: StaffEntry[] | null = null;
      if (
        mapping["director"] ||
        mapping["actors"] ||
        templatePlaceholders.has("director") ||
        templatePlaceholders.has("actors")
      ) {
        staff = await this.fetchStaff(film.filmId);
      }

      // Expand {{...}} in template values only — never in note or API data.
      // Unknown placeholder names and missing data expand to an empty string.
      if (templateFm !== null && templatePlaceholders.size > 0) {
        const resolvePlaceholder = (name: string): string => {
          const fieldId = PLACEHOLDER_ALIASES[name] ?? name;
          if (!API_FIELDS.some((f) => f.id === fieldId)) return "";
          const val = resolveFieldValue(fieldId, detail, seasonCounts, staff);
          if (val === null || val === undefined || val === "") return "";
          return stringifyValue(val);
        };
        templateFm = expandPlaceholders(
          templateFm,
          resolvePlaceholder
        ) as Record<string, unknown>;
      }

      for (const [fieldId, propName] of Object.entries(mapping)) {
        if (!propName || propName.trim() === "") continue;
        if (!enabledFields.includes(fieldId)) continue; // picker: field off

        // Resolve the value from the shared sources (detail / season counts /
        // staff); null/empty results are skipped below.
        const val = resolveFieldValue(fieldId, detail, seasonCounts, staff);
        if (
          val === null ||
          val === undefined ||
          val === "" ||
          (Array.isArray(val) && val.length === 0)
        )
          continue;

        // Check existing property (note values, with the template base merged in)
        if (propName in mergedExisting) {
          if (!this.settings.overwriteExisting) continue; // keep existing
        } else {
          // Property missing in note
          if (this.settings.missingProperty === "ignore") continue;
        }

        if (fieldId === "posterUrl" && typeof val === "string") {
          const posterDir = this.posterDirForType(noteType);
          const posterPath = `${posterDir}/${film.filmId}.jpg`;
          const ok = await this.downloadPoster(val, posterPath);
          if (ok) {
            updates[propName] = `[[${posterPath}]]`;
          } else {
            console.warn(`Poster download failed for film ${film.filmId}`);
          }
        } else if (fieldId === "actors") {
          // Kept as a real array — serializeFrontmatter writes a YAML list.
          updates[propName] = val;
        } else {
          updates[propName] = stringifyValue(val);
        }
      }

      // Write when there are API updates, or when a template was loaded (its
      // frontmatter base must be applied even if nothing new was mapped).
      if (Object.keys(updates).length > 0 || templateFm !== null) {
        const newContent = rebuildNote(original, updates, templateFm ?? {});
        await this.app.vault.process(file, () => newContent);
      }

      new Notice(`✅ Updated "${filmName}" with Kinopoisk data.`);
      return true;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      new Notice(`❌ ${message}`, 10000);
      console.error("Film selection processing error:", e);
      // T22: report the internal failure to the caller (batch summary
      // counts it as an error, not as enriched); the per-note ❌ Notice
      // above stays unchanged.
      return false;
    }
  }

  // --- Enrich all notes of a given type (or both) ---

  /** Property used to mark a note as already enriched (mapped webUrl, fallback "kinopoisk"). */
  private enrichedMarkerProperty(t: NoteType): string {
    const mapped = (this.mappingForType(t)["webUrl"] || "").trim();
    return mapped !== "" ? mapped : "kinopoisk";
  }

  async enrichAllNotes(kind: "film" | "serial" | "all"): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();

    if (files.length === 0) {
      new Notice("No markdown files found.");
      return;
    }

    // Untyped notes are targets for kind "all" too (task #88): their type is
    // inferred headlessly from the search results in the processing loop.
    const targets: { file: TFile; type: NoteType | null }[] = [];
    for (const file of files) {
      try {
        const content = await this.app.vault.read(file);
        const { frontmatter } = parseNote(content);
        if (kind === "all") {
          targets.push({ file, type: this.detectNoteType(frontmatter) });
        } else if (kind === "film") {
          if (this.isFilmNote(frontmatter)) targets.push({ file, type: "film" });
        } else {
          if (this.isSerialNote(frontmatter)) targets.push({ file, type: "serial" });
        }
      } catch {
        // skip unreadable files
      }
    }

    if (targets.length === 0) {
      new Notice(
        `No notes found matching ${kind === "all" ? "film or serial" : kind} detection.`
      );
      return;
    }

    // T11 pre-pass: estimate the API calls the batch will make — one search
    // request per target whose `search-<name>` record is absent (cache miss,
    // task #83 keys). Details are estimated via the search cache; no
    // separate detail probe, no inference/cache logic duplicated (T7-T10).
    let searchMisses = 0;
    for (const target of targets) {
      const cacheKey = `search-${encodeURIComponent(target.file.basename)}`;
      if ((await getCache(this.settings, this.app, cacheKey)) == null) {
        searchMisses++;
      }
    }

    new Notice(
      `Found ${targets.length} ${kind === "all" ? "film/serial" : kind} note(s); ~${searchMisses} API request(s) needed (search cache miss). Starting enrichment...`
    );

    let success = 0;
    let skipped = 0;
    let failed = 0;

    for (const target of targets) {
      const { file } = target;
      try {
        // Batch processes EVERY matching note (task #89): an existing
        // Kinopoisk link no longer skips enrichment.
        let type = target.type;
        const filmName = file.basename;
        const searchResult = (await this.searchFilms(filmName)) as SearchResult;

        if (!searchResult.films || searchResult.films.length === 0) {
          failed++;
          continue;
        }

        if (type === null) {
          // Untyped note (kind "all", task #88): infer the type from the
          // search results headlessly — never open a modal; ambiguous
          // results default to FILM.
          let inferred: NoteType | null = null;
          this.inferNoteType(searchResult.films, filmName, (t) => {
            inferred = t;
          }, true);
          if (inferred === null) {
            failed++;
            continue;
          }
          type = inferred;
        }

        const prefer = this.preferApiType(type);
        const lower = filmName.toLowerCase();
        const bestFilm =
          searchResult.films.find(
            (f) => (f.nameRu || "").toLowerCase() === lower && f.type === prefer
          ) ||
          searchResult.films.find(
            (f) => (f.nameRu || "").toLowerCase() === lower
          ) ||
          searchResult.films[0];

        // T22: processFilmSelection reports internal errors as `false`
        // (its per-note ❌ Notice stays); only an explicit failure counts
        // against the note, anything else as enriched.
        const enriched = await this.processFilmSelection(
          bestFilm,
          file,
          filmName,
          type
        );
        if (enriched === false) failed++;
        else success++;

        // Popout-window-safe timer.
        await new Promise((resolve) => window.setTimeout(resolve, 500));
      } catch (e) {
        failed++;
        const message = e instanceof Error ? e.message : String(e);
        console.error(`Failed to enrich "${file.path}":`, message);
      }
    }

    new Notice(
      `✅ Done: ${success} enriched, ${skipped} skipped, ${failed} failed.`
    );
  }

  // --- Refresh ratings (cache-aware, rating property only) ---

  /**
   * Refresh ONLY the Kinopoisk rating property for every film/serial note.
   *
   * Cache-aware (T16): a `film-<id>` record whose ts is inside the freshness
   * window is considered up to date — the note is skipped with zero API calls.
   * Stale/missing records fall through to the details endpoint and refresh the
   * cache record (new ts). Only the rating property is rewritten (respecting
   * overwriteExisting / missingProperty); all other frontmatter fields and the
   * body are kept untouched.
   *
   * @param ageDays freshness window in days (the T18 settings combine the
   *   days/months/years selector into it: days + months * 30 + years * 365).
   */
  async refreshRatings(ageDays: number): Promise<void> {
    const files = this.app.vault.getMarkdownFiles();
    const targets: { file: TFile; type: NoteType }[] = [];
    for (const file of files) {
      try {
        const { frontmatter } = parseNote(await this.app.vault.read(file));
        const t = this.detectNoteType(frontmatter);
        if (t) targets.push({ file, type: t });
      } catch {
        // skip unreadable files
      }
    }

    if (targets.length === 0) {
      new Notice("No film or serial notes found.");
      return;
    }

    const ageMs = ageDays * 24 * 60 * 60 * 1000;
    let refreshed = 0;
    let skipped = 0;
    let failed = 0;

    for (const { file, type } of targets) {
      try {
        const content = await this.app.vault.read(file);
        const { frontmatter } = parseNote(content);

        // The rating property comes from the note type's mapping; default
        // kp_rating. Checks run before any API call: when the write would not
        // happen anyway, there is no reason to spend quota on it.
        const ratingProp =
          (this.mappingForType(type)["ratingKinopoisk"] || "").trim() ||
          "kp_rating";
        if (ratingProp in frontmatter) {
          if (!this.settings.overwriteExisting) {
            skipped++;
            continue;
          }
        } else if (this.settings.missingProperty === "ignore") {
          skipped++;
          continue;
        }

        // filmId: the mapped Kinopoisk URL property (webUrl mapping), else
        // search by basename.
        const linkProp = this.enrichedMarkerProperty(type);
        const linkValue = frontmatter[linkProp];
        let filmId: string | null = null;
        if (linkValue !== null && linkValue !== undefined) {
          const m = String(linkValue).match(/(\d+)/);
          if (m) filmId = m[1];
        }
        if (!filmId) {
          const films =
            ((await this.searchFilms(file.basename)) as SearchResult).films ||
            [];
          const prefer = this.preferApiType(type);
          const lower = file.basename.toLowerCase();
          const bestFilm =
            films.find(
              (f) =>
                (f.nameRu || "").toLowerCase() === lower && f.type === prefer
            ) ||
            films.find((f) => (f.nameRu || "").toLowerCase() === lower) ||
            films[0];
          if (!bestFilm) {
            failed++;
            continue;
          }
          filmId = bestFilm.filmId;
        }

        // Cache-aware gate (T16 ts): a record whose ts is inside the window
        // is fresh — skip the note with zero API calls. Legacy records carry
        // no ts, so their age is unknown and they count as stale.
        const cacheKey = `film-${filmId}`;
        const record = await readCacheRecord(this.settings, this.app, cacheKey);
        let ts: number | null = null;
        if (
          record !== null &&
          typeof record === "object" &&
          !Array.isArray(record)
        ) {
          const cand = (record as { ts?: unknown }).ts;
          if (typeof cand === "number") ts = cand;
        }
        if (ts !== null && Date.now() - ts < ageMs) {
          skipped++;
          continue;
        }

        // Stale/missing: fetch details and refresh the cache record (new ts).
        const detail = (await kinopoiskRequest(
          this.settings,
          `/api/v2.2/films/${filmId}`
        )) as FilmDetail;
        await setCache(this.settings, this.app, cacheKey, detail);

        const rating = detail.ratingKinopoisk;
        if (rating === null || rating === undefined || rating === "") {
          // Never wipe an existing rating with an empty value.
          skipped++;
          continue;
        }

        // Write the rating property only — rebuildNote keeps every other
        // frontmatter value and the body as-is.
        const newContent = rebuildNote(content, {
          [ratingProp]: String(rating),
        });
        await this.app.vault.process(file, () => newContent);
        refreshed++;
      } catch (e) {
        failed++;
        const message = e instanceof Error ? e.message : String(e);
        console.error(`Failed to refresh rating for "${file.path}":`, message);
      }
    }

    new Notice(
      `Rating refresh done: ${refreshed} updated, ${skipped} skipped, ${failed} failed.`
    );
  }

  // --- Check quota ---

  async checkQuota(): Promise<void> {
    if (this.settings.apiKeys.length === 0) {
      new Notice("No API key configured.");
      return;
    }

    try {
      const quota = (await kinopoiskRequest(
        this.settings,
        `/api/v1/api_keys/${this.settings.apiKeys[0]}`
      )) as QuotaInfo;

      const remaining = quota.limit - quota.requestCount;
      new Notice(
        `Kinopoisk quota: ${quota.requestCount}/${quota.limit} used, ${remaining} remaining. Resets: ${quota.resetDateTime}`
      );
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      new Notice(`❌ ${message}`, 10000);
      console.error("Quota check error:", e);
    }
  }

  // --- Download poster (returns true on success) ---

  async downloadPoster(url: string, destPath: string): Promise<boolean> {
    try {
      // Check if file already exists (idempotency)
      if (await this.app.vault.adapter.exists(destPath)) {
        return true;
      }

      // Ensure directory exists
      const dir = destPath.split("/").slice(0, -1).join("/");
      if (dir && !(await this.app.vault.adapter.exists(dir + "/"))) {
        try {
          await this.app.vault.adapter.mkdir(dir);
        } catch {
          // dir may already exist
        }
      }

      // Download the poster bytes with retries: transient failures (network
      // error/timeout, 5xx) are retried up to 3 attempts with a 1s/2s backoff;
      // permanent failures (4xx, empty body) fail immediately.
      const maxAttempts = 3;
      let lastError = new Error("Failed to download poster");
      let permanent = false;

      for (let attempt = 1; attempt <= maxAttempts && !permanent; attempt++) {
        try {
          // NOTE: Obsidian's requestUrl response has no `ok` property — check `status`.
          const response = await requestUrl({
            url: url,
            method: "GET",
            throw: false,
          });

          if (response.status >= 500) {
            // Transient server error -> retry with backoff.
            lastError = new Error(`Failed to download poster: HTTP ${response.status}`);
          } else if (response.status < 200 || response.status >= 300) {
            // 4xx (and other non-2xx) -> permanent, no retry.
            lastError = new Error(`Failed to download poster: HTTP ${response.status}`);
            permanent = true;
          } else {
            // `arrayBuffer` on RequestUrlResponsePromise is a synchronous ArrayBuffer
            // (not a Promise), so it must not be awaited.
            const buffer: ArrayBuffer = response.arrayBuffer;
            if (!buffer || buffer.byteLength === 0) {
              lastError = new Error("Failed to download poster: empty response body");
              permanent = true;
            } else {
              await this.app.vault.adapter.writeBinary(destPath, buffer);
              return true;
            }
          }
        } catch (e) {
          // Network/timeout errors thrown by requestUrl -> transient, retry.
          lastError = e instanceof Error ? e : new Error(String(e));
        }

        if (!permanent && attempt < maxAttempts) {
          await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
        }
      }
      throw lastError;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      console.warn("Poster download failed:", message);
      new Notice(`⚠️ Poster download failed: ${message}`, 8000);
      return false;
    }
  }

  // --- Collect existing property names from film and serial notes ---

  async collectPropertyNames(): Promise<string[]> {
    const props = new Set<string>();
    const files = this.app.vault.getMarkdownFiles();

    for (const file of files) {
      try {
        const content = await this.app.vault.read(file);
        const { frontmatter } = parseNote(content);
        if (this.isFilmNote(frontmatter) || this.isSerialNote(frontmatter)) {
          for (const key of Object.keys(frontmatter)) {
            props.add(key);
          }
        }
      } catch {
        // skip unreadable files
      }
    }

    return Array.from(props).sort();
  }
}

// --- Settings Tab ---

class KinopoiskSettingsTab extends PluginSettingTab {
  plugin: KinopoiskPlugin;
  private mappingContainer: HTMLElement | null = null;
  private mappingContentEl: HTMLElement | null = null;
  private activeMappingType: NoteType = "film";
  private actionContainer: HTMLElement | null = null;
  private mappedProps: string[] = [];
  // T32 Fields multiselect state: panel open/close + element refs so toggling
  // updates the panel in place (no full re-render) and the open state survives
  // content re-renders triggered by checkbox toggles.
  private fieldsPanelOpen = false;
  private fieldsWrapEl: HTMLElement | null = null;
  private fieldsBtnEl: HTMLButtonElement | null = null;
  private fieldsPanelEl: HTMLElement | null = null;
  private fieldsDocCloseHandler: ((e: MouseEvent) => void) | null = null;

  constructor(app: App, plugin: KinopoiskPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  // A section heading rendered as a proper Setting heading (the sanctioned
  // pattern), followed by a muted description line.
  private sectionHeading(
    containerEl: HTMLElement,
    title: string,
    description: string
  ): void {
    new Setting(containerEl).setName(title).setHeading();
    const desc = containerEl.createEl("p", {
      cls: "setting-item-description",
      text: description,
    });
    desc.setCssStyles({ marginTop: "-4px" });
  }

  // Declarative settings API (Obsidian 1.13.0+). Flat settings are `control`
  // definitions (rendered natively and indexed for settings search); the
  // complex sections (bulk actions, dynamic API-key list, per-type data
  // mapping) are imperative `render`/`action`/`list` definitions that reuse
  // the existing render methods below.
  getSettingDefinitions(): SettingDefinitionItem[] {
    const s = this.plugin.settings;
    return [
      // --- Updates ---
      {
        type: "group",
        heading: "Updates",
        items: [
          {
            name: "Check for updates",
            desc: "Query GitHub for the latest release of this plugin.",
            action: () => {
              void this.plugin.checkForUpdates(true);
            },
          },
          {
            name: "Check for updates on startup",
            desc: "Automatically check GitHub for a newer release when the plugin loads.",
            control: { key: "checkUpdatesOnStartup", type: "toggle", defaultValue: true },
          },
        ],
      },
      // --- Note templates (T2: fields + persistence only; merge logic is T3) ---
      {
        type: "group",
        heading: "Note templates",
        desc: "Markdown file used as the note template when enriching. Leave empty to keep current behavior.",
        items: [
          {
            name: "Film template",
            desc: "Template note for film notes (markdown file in your vault).",
            control: {
              key: "filmTemplate",
              type: "file",
              placeholder: "None",
              filter: (file) => file.extension === "md",
            },
          },
          {
            name: "Serial template",
            desc: "Template note for serial notes (markdown file in your vault).",
            control: {
              key: "serialTemplate",
              type: "file",
              placeholder: "None",
              filter: (file) => file.extension === "md",
            },
          },
        ],
      },
      // --- Kinopoisk API Keys (dynamic list) ---
      {
        type: "list",
        heading: "Kinopoisk API Keys",
        items: s.apiKeys.map((key, index) => ({
          name: `Key ${index + 1}`,
          desc: key ? `${key.slice(0, 8)}...${key.slice(-4)}` : "Enter API key",
          render: (setting) => {
            setting
              .addText((text) => {
                text
                  .setPlaceholder(`api-key-${index + 1}`)
                  .setValue(key)
                  .onChange(async (value) => {
                    this.plugin.settings.apiKeys[index] = value;
                    await this.plugin.saveData(this.plugin.settings);
                    const descEl = text.inputEl.closest(".setting-item")?.querySelector(
                      ".setting-item-description"
                    );
                    if (descEl) {
                      descEl.textContent = value
                        ? `${value.slice(0, 8)}...${value.slice(-4)}`
                        : "Enter API key";
                    }
                  });
              })
              .addExtraButton((btn) => {
                btn
                  .setTooltip("Remove key")
                  .setIcon("trash")
                  .onClick(async () => {
                    this.plugin.settings.apiKeys.splice(index, 1);
                    await this.plugin.saveData(this.plugin.settings);
                    this.update();
                  });
              });
          },
        })),
        addItem: {
          name: "Add key",
          action: () => {
            this.plugin.settings.apiKeys.push("");
            void this.plugin.saveData(this.plugin.settings);
            this.update();
          },
        },
      },
      // --- Note detection (T30: one shared auto-type hint, owner feedback #282;
      // Film/Serial fields unchanged, see docs/design/T30-autotype-hint.md) ---
      {
        type: "group",
        heading: "Note detection",
        desc: "Notes that don't match the property and value below get their type detected automatically from the Kinopoisk search result — a value you set here always takes precedence.",
        items: [
          { name: "Film note" },
          {
            name: "Property name",
            desc: "Frontmatter property used to detect film notes (e.g. type).",
            control: { key: "filmNoteProperty", type: "text", placeholder: "type", defaultValue: "type" },
          },
          {
            name: "Expected value",
            desc: "Value the property must equal for the note to count as a film (e.g. film).",
            control: { key: "filmNoteValue", type: "text", placeholder: "film", defaultValue: "film" },
          },
          { name: "Serial note" },
          {
            name: "Property name",
            desc: "Frontmatter property used to detect serial notes (e.g. type).",
            control: { key: "serialNoteProperty", type: "text", placeholder: "type", defaultValue: "type" },
          },
          {
            name: "Expected value",
            desc: "Value the property must equal for the note to count as a serial (e.g. serial).",
            control: { key: "serialNoteValue", type: "text", placeholder: "serial", defaultValue: "serial" },
          },
        ],
      },
      // --- Data Mapping (per-type tabs: films / serials) ---
      {
        name: "Data Mapping",
        desc: "Choose which API fields to copy into your notes, separately for films and serials.",
        render: (setting) => {
          this.mappingContainer = setting.settingEl;
          this.renderMappingTabs();
        },
      },
      // --- Rating refresh (T18: age selector -> refreshRatings from T17;
      // T32 addendum, owner review of mockup v2: visible «Update ratings»
      // button in the row, secondary style as in the prototype) ---
      {
        type: "group",
        heading: "Rating refresh",
        desc: "Bulk-refresh the rating property of every film and serial note. The age selector defines the freshness window: days + months * 30 + years * 365; at least one value must be greater than 0.",
        items: [
          {
            name: "Age (days)",
            desc: "Day component of the freshness window (0 to skip this component).",
            control: { key: "ratingRefreshDays", type: "number", min: 0, step: 1, defaultValue: 0 },
          },
          {
            name: "Age (months)",
            desc: "Month component of the freshness window (0 to skip this component); 1 month counts as 30 days.",
            control: { key: "ratingRefreshMonths", type: "number", min: 0, step: 1, defaultValue: 0 },
          },
          {
            name: "Age (years)",
            desc: "Year component of the freshness window (0 to skip this component); 1 year counts as 365 days.",
            control: { key: "ratingRefreshYears", type: "number", min: 0, step: 1, defaultValue: 0 },
          },
          {
            name: "Refresh ratings",
            desc: "Refresh the rating property of all film and serial notes whose cached record is older than the age above (or missing).",
            render: (setting) => {
              const btn = setting.controlEl.createEl("button", {
                cls: "kinopoisk-update-ratings",
                text: "Update ratings",
              });
              btn.setAttr("type", "button");
              // Secondary button style (prototype .ctl-btn via theme tokens).
              btn.setCssStyles({
                background: "var(--interactive-normal)",
                color: "var(--text-normal)",
                border: "1px solid var(--background-modifier-border)",
                borderRadius: "6px",
                padding: "5px 14px",
                cursor: "pointer",
                fontSize: "13px",
                whiteSpace: "nowrap",
              });
              btn.onclick = () => {
                const days = this.plugin.settings.ratingRefreshDays;
                const months = this.plugin.settings.ratingRefreshMonths;
                const years = this.plugin.settings.ratingRefreshYears;
                if (days <= 0 && months <= 0 && years <= 0) {
                  new Notice(
                    "Set at least one of days, months, or years to a value greater than 0.",
                    8000
                  );
                  return;
                }
                void this.plugin.refreshRatings(days + months * 30 + years * 365);
              };
            },
          },
        ],
      },
      // --- Bulk actions (imperative: visibility depends on detection settings) ---
      {
        name: "Bulk actions",
        desc: "Bulk actions for your film and serial notes.",
        render: (setting) => {
          this.actionContainer = setting.settingEl;
          this.renderActions();
        },
      },
      // --- Behavior ---
      {
        type: "group",
        heading: "Behavior",
        items: [
          {
            name: "Overwrite existing properties",
            desc: "If a property is already filled in the note, overwrite it with API data.",
            control: { key: "overwriteExisting", type: "toggle", defaultValue: true },
          },
          {
            name: "Missing property behavior",
            desc: "If a property does not exist in the note frontmatter: add it and fill, or do nothing.",
            control: {
              key: "missingProperty",
              type: "dropdown",
              options: { add: "Add and fill", ignore: "Do nothing" },
              defaultValue: "add",
            },
          },
          {
            name: "Poster directory (films)",
            desc: "Directory for downloaded film posters (relative to vault root).",
            control: { key: "posterDir", type: "text", placeholder: "Films_posters", defaultValue: "Films_posters" },
          },
          {
            name: "Poster directory (serials)",
            desc: "Directory for downloaded serial/TV-series posters (relative to vault root).",
            control: { key: "serialPosterDir", type: "text", placeholder: "TV_series_posters", defaultValue: "TV_series_posters" },
          },
          {
            name: "Cache directory",
            desc: "Directory for API cache (relative to vault root).",
            control: { key: "cacheDir", type: "text", placeholder: ".kinopoisk-cache", defaultValue: ".kinopoisk-cache" },
          },
        ],
      },
    ];
  }

  // Read a control value from the plugin settings (the conventional storage).
  getControlValue(key: string): unknown {
    return (this.plugin.settings as unknown as Record<string, unknown>)[key];
  }

  // Write a control value to the plugin settings and persist.
  setControlValue(key: string, value: unknown): void {
    (this.plugin.settings as unknown as Record<string, unknown>)[key] = value;
    // The note-detection fields drive the bulk-actions visibility.
    if (
      key === "filmNoteProperty" ||
      key === "filmNoteValue" ||
      key === "serialNoteProperty" ||
      key === "serialNoteValue"
    ) {
      this.renderActions();
    }
    void this.plugin.saveData(this.plugin.settings);
  }

  // --- Render actions (bulk buttons, visibility depends on detection settings) ---

  private renderActions(): void {
    if (!this.actionContainer) return;
    const container = this.actionContainer;
    container.empty();

    const filmProp = (this.plugin.settings.filmNoteProperty || "").trim();
    const serialProp = (this.plugin.settings.serialNoteProperty || "").trim();
    const filmOk = filmProp !== "";
    const serialOk = serialProp !== "";

    if (!filmOk && !serialOk) {
      container.createDiv({
        cls: "text-muted",
        text: 'Actions are disabled until note detection is configured (property names must not be empty).',
      });
      return;
    }

    const buttons: { label: string; kind: "film" | "serial" | "all"; desc: string }[] = [];
    if (filmOk) {
      buttons.push({
        label: "Enrich all film notes",
        kind: "film",
        desc: `Search Kinopoisk and enrich every note where "${filmProp}" == "${this.plugin.settings.filmNoteValue}" (skips notes that are not films).`,
      });
    }
    if (serialOk) {
      buttons.push({
        label: "Enrich all serial notes",
        kind: "serial",
        desc: `Search Kinopoisk and enrich every note where "${serialProp}" == "${this.plugin.settings.serialNoteValue}" (skips notes that are not serials).`,
      });
    }
    buttons.push({
      label: "Enrich all film and serial notes",
      kind: "all",
      desc: "Enrich every detected film and serial note in one pass (skips notes that are neither film nor serial).",
    });

    for (const b of buttons) {
      // Readable block layout (T31): one card per action — label + CTA on the
      // header row, full-width description below. The previous nested Setting
      // rows squeezed the long copy into a narrow column.
      const card = container.createDiv({ cls: "kinopoisk-bulk-action" });
      card.setCssStyles({
        margin: "10px 0",
        padding: "10px 12px",
        border: "1px solid var(--background-modifier-border)",
        borderRadius: "6px",
      });

      const head = card.createDiv({ cls: "kinopoisk-bulk-action-head" });
      head.setCssStyles({
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
      });

      const label = head.createDiv({
        cls: "kinopoisk-bulk-action-label",
        text: b.label,
      });
      label.setCssStyles({ fontWeight: "600" });

      const btn = head.createEl("button", { cls: "mod-cta", text: "Enrich all" });
      btn.setAttr("type", "button");
      btn.setCssStyles({
        background: "var(--interactive-accent)",
        color: "var(--text-on-accent)",
        border: "none",
        borderRadius: "6px",
        padding: "6px 14px",
        cursor: "pointer",
        fontWeight: "600",
        whiteSpace: "nowrap",
      });
      btn.onclick = async () => {
        btn.disabled = true;
        btn.setText("Enriching…");
        try {
          await this.plugin.enrichAllNotes(b.kind);
        } finally {
          btn.setText("Enrich all");
          btn.disabled = false;
        }
      };

      const desc = card.createDiv({
        cls: "kinopoisk-bulk-action-desc",
        text: b.desc,
      });
      desc.setCssStyles({
        marginTop: "6px",
        fontSize: "13px",
        color: "var(--text-muted)",
        lineHeight: "1.5",
      });
    }
  }

  // --- Render data mapping (per-type tabs: films / serials) ---

  // Field→property mapping for the currently active tab.
  private mappingForActiveType(): Record<string, string> {
    return this.activeMappingType === "serial"
      ? this.plugin.settings.serialMapping
      : this.plugin.settings.filmMapping;
  }

  private renderMappingTabs(): void {
    if (!this.mappingContainer) return;
    const container = this.mappingContainer;
    container.empty();
    // Fresh content: the multiselect panel starts closed and its outside-click
    // listener must not leak across tab switches.
    this.detachFieldsPanelClose();
    this.fieldsPanelOpen = false;
    this.fieldsWrapEl = null;
    this.fieldsBtnEl = null;
    this.fieldsPanelEl = null;

    // Films/Serials segment control: two buttons sharing one bordered
    // container (horizontal, like a segmented control — not two detached
    // stacked buttons). Buttons (not radios) keep the task85 harness DOM
    // contract: the first row holds `button` elements labelled Films/Serials.
    const tabRow = container.createDiv({ cls: "kinopoisk-mapping-tabs" });
    tabRow.setCssStyles({
      display: "inline-flex",
      border: "1px solid var(--background-modifier-border)",
      borderRadius: "8px",
      overflow: "hidden",
      margin: "8px 0 6px",
    });
    const types: NoteType[] = ["film", "serial"];
    for (const t of types) {
      const label = t === "film" ? "Films" : "Serials";
      const btn = tabRow.createEl("button", { text: label });
      const active = t === this.activeMappingType;
      btn.setAttr("aria-pressed", active ? "true" : "false");
      btn.setCssStyles({
        padding: "5px 18px",
        border: "none",
        background: active
          ? "var(--interactive-accent)"
          : "var(--background-secondary)",
        color: active
          ? "var(--text-on-accent)"
          : "var(--text-normal)",
        cursor: "pointer",
        fontSize: "13px",
        fontWeight: active ? "600" : "500",
        lineHeight: "1.4",
      });
      btn.onclick = () => {
        this.activeMappingType = t;
        this.renderMappingTabs();
      };
    }

    // Content area below the tabs.
    this.mappingContentEl = container.createDiv({});
    this.mappingContentEl.createDiv({
      text: "Loading properties...",
      cls: "text-muted",
    });

    this.plugin
      .collectPropertyNames()
      .then((props) => {
        this.mappedProps = props;
        this.renderMappingContent();
      })
      .catch((e) => {
        if (!this.mappingContentEl) return;
        this.mappingContentEl.empty();
        const message = e instanceof Error ? e.message : String(e);
        this.mappingContentEl.createDiv({
          text: `Failed to load property list: ${message}`,
        });
        const retry = this.mappingContentEl.createEl("button", { text: "Retry" });
        retry.setCssStyles({ marginTop: "6px", cursor: "pointer" });
        retry.onclick = () => this.renderMappingTabs();
      });
  }

  // Uppercase muted group heading (picker sections, mapping sections).
  private createGroupHeading(parent: HTMLElement, title: string): void {
    const heading = parent.createDiv({ text: title });
    heading.setCssStyles({
      fontSize: "12px",
      textTransform: "uppercase",
      letterSpacing: "0.5px",
      color: "var(--text-muted)",
      margin: "14px 0 4px 8px",
    });
  }

  // T32 Fields multiselect: open/close the dropdown panel in place. The
  // outside-click listener is attached only while the panel is open; the
  // Esc/blur close paths return focus to the trigger button (spec §7).
  private setFieldsPanelOpen(open: boolean): void {
    this.fieldsPanelOpen = open;
    const btn = this.fieldsBtnEl;
    const panel = this.fieldsPanelEl;
    if (!btn || !panel) return;
    panel.setCssStyles({ display: open ? "block" : "none" });
    btn.setAttr("aria-expanded", open ? "true" : "false");
    if (open) this.attachFieldsPanelClose();
    else this.detachFieldsPanelClose();
  }

  private attachFieldsPanelClose(): void {
    if (this.fieldsDocCloseHandler) return;
    const handler = (e: MouseEvent): void => {
      const wrap = this.fieldsWrapEl;
      // Settings may have been re-rendered/hidden meanwhile: drop the listener
      // instead of acting on detached nodes.
      if (!wrap || !wrap.isConnected) {
        this.detachFieldsPanelClose();
        return;
      }
      if (e.target instanceof Node && wrap.contains(e.target)) return;
      this.setFieldsPanelOpen(false);
      this.fieldsBtnEl?.focus();
    };
    this.fieldsDocCloseHandler = handler;
    document.addEventListener("click", handler, true);
  }

  private detachFieldsPanelClose(): void {
    if (this.fieldsDocCloseHandler) {
      document.removeEventListener("click", this.fieldsDocCloseHandler, true);
      this.fieldsDocCloseHandler = null;
    }
  }

  private renderMappingContent(): void {
    if (!this.mappingContentEl) return;
    const content = this.mappingContentEl;
    content.empty();

    const mapping = this.mappingForActiveType();
    const fields =
      this.activeMappingType === "serial"
        ? this.plugin.settings.serialFields
        : this.plugin.settings.filmFields;

    // Field groups (T13 spec §4). Ids not yet in API_FIELDS (T12 additions)
    // are skipped until they land.
    const groups: { title: string; ids: string[] }[] = [
      {
        title: "Core",
        ids: [
          "webUrl",
          "nameRu",
          "nameEn",
          "year",
          "type",
          "filmLength",
        ],
      },
      {
        title: "Ratings",
        ids: [
          "ratingKinopoisk",
          "ratingVoteCount",
          "ratingImdb",
          "ratingFilmCritics",
          "ratingMpaa",
        ],
      },
      {
        title: "Text",
        ids: ["description", "shortDescription", "slogan", "director"],
      },
      { title: "Lists", ids: ["countries", "genres", "actors"] },
      { title: "Media", ids: ["posterUrl"] },
    ];
    // TV-series only fields: shown on the Serials tab only (a film note has no
    // seasons), so they never appear under the Films tab.
    if (this.activeMappingType === "serial") {
      groups.push({
        title: "Seasons (serials)",
        ids: ["seasons", "releasedSeasons"],
      });
    }

    // Summary: {k} of {m} fields mapped (m = selected, k = mapped among them).
    const mappedCount = fields.filter(
      (id) => (mapping[id] || "").trim() !== ""
    ).length;
    const summary = content.createDiv({
      cls: "text-muted",
      text: `${mappedCount} of ${fields.length} fields mapped. Leave a field empty to skip it.`,
    });
    summary.setCssStyles({ marginBottom: "8px" });

    // --- Fields multiselect (T32): one trigger button with a counter + a
    // dropdown panel of all fields grouped by category. Toggling a checkbox
    // adds/removes the id and re-renders (panel stays open); the mapping
    // value of an unselected field is kept (T13 invariant). ---
    this.createGroupHeading(content, "Fields");
    const wrap = content.createDiv({ cls: "kinopoisk-fields-ms" });
    this.fieldsWrapEl = wrap;
    wrap.setCssStyles({ position: "relative", margin: "6px 8px 2px" });
    const totalAvailable = groups
      .flatMap((g) => g.ids)
      .filter((id) => API_FIELDS.some((f) => f.id === id)).length;
    const btn = wrap.createEl("button", { cls: "kinopoisk-fields-ms-btn" });
    this.fieldsBtnEl = btn;
    btn.setAttr("type", "button");
    const panelId = "kinopoisk-fields-ms-panel";
    btn.setAttr("aria-expanded", this.fieldsPanelOpen ? "true" : "false");
    btn.setAttr("aria-controls", panelId);
    btn.setCssStyles({
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "space-between",
      gap: "10px",
      minWidth: "220px",
      background: "var(--input-background)",
      border: "1px solid var(--background-modifier-border)",
      borderRadius: "8px",
      color: "var(--text-normal)",
      fontSize: "13px",
      padding: "6px 12px",
      cursor: "pointer",
    });
    btn.createEl("span", {
      text:
        fields.length === 0
          ? "No fields selected"
          : `${fields.length} of ${totalAvailable} selected`,
    });
    const chev = btn.createEl("span", { text: "▾" });
    chev.setCssStyles({ color: "var(--text-muted)", fontSize: "10px" });

    const panel = wrap.createDiv({ cls: "kinopoisk-fields-ms-panel" });
    this.fieldsPanelEl = panel;
    panel.setAttr("id", panelId);
    panel.setCssStyles({
      display: this.fieldsPanelOpen ? "block" : "none",
      position: "absolute",
      zIndex: "30",
      top: "calc(100% + 4px)",
      left: "0",
      right: "0",
      background: "var(--background-secondary)",
      border: "1px solid var(--background-modifier-border)",
      borderRadius: "8px",
      boxShadow: "0 10px 28px rgba(0,0,0,.4)",
      maxHeight: "260px",
      overflowY: "auto",
      padding: "6px 0",
    });
    for (const group of groups) {
      const ids = group.ids.filter((id) => API_FIELDS.some((f) => f.id === id));
      if (ids.length === 0) continue;
      const cat = panel.createDiv({ text: group.title });
      cat.setCssStyles({
        padding: "8px 12px 3px",
        fontSize: "11px",
        textTransform: "uppercase",
        letterSpacing: "0.5px",
        color: "var(--text-muted)",
      });
      for (const id of ids) {
        const field = API_FIELDS.find((f) => f.id === id)!;
        const row = panel.createEl("label");
        row.setCssStyles({
          display: "flex",
          gap: "8px",
          alignItems: "center",
          padding: "4px 12px",
          fontSize: "13px",
          cursor: "pointer",
        });
        const cb = row.createEl("input", { attr: { type: "checkbox" } });
        cb.checked = fields.includes(id);
        cb.setAttr("aria-label", field.label);
        row.createEl("span", { text: field.label });
        cb.addEventListener("change", async () => {
          const idx = fields.indexOf(id);
          if (cb.checked && idx === -1) fields.push(id);
          if (!cb.checked && idx !== -1) fields.splice(idx, 1);
          await this.plugin.saveData(this.plugin.settings);
          // Re-render the mapping content only; fieldsPanelOpen keeps the
          // panel open across the re-render.
          this.renderMappingContent();
        });
      }
    }
    btn.onclick = () => this.setFieldsPanelOpen(!this.fieldsPanelOpen);
    panel.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      this.setFieldsPanelOpen(false);
      btn.focus();
    });

    // --- Mapping rows: only the selected fields ---
    this.createGroupHeading(content, "Mapping");
    if (fields.length === 0) {
      content.createDiv({
        cls: "text-muted",
        text: "No fields selected. Tick fields above to map them.",
      });
    } else {
      // Duplicate-property owners among selected fields (spec state 3):
      // warning under both inputs, saving stays allowed.
      const ownersByProp: Record<string, string[]> = {};
      for (const id of fields) {
        const prop = (mapping[id] || "").trim();
        if (prop) {
          if (!ownersByProp[prop]) ownersByProp[prop] = [];
          ownersByProp[prop].push(id);
        }
      }

      for (const group of groups) {
        for (const id of group.ids) {
          if (!fields.includes(id)) continue;
          const field = API_FIELDS.find((f) => f.id === id);
          if (!field) continue;
          const current = mapping[id] || "";
          const inputBox: { el: HTMLInputElement | null } = { el: null };
          // Wrapper so the duplicate warning sits below the whole row.
          const rowWrap = content.createDiv();
          new Setting(rowWrap)
            .setName(field.label)
            .addText((text) => {
              text
                .setPlaceholder("off")
                .setValue(current)
                .onChange(async (value) => {
                  const v = value.trim();
                  if (v === "") {
                    delete mapping[id];
                  } else {
                    mapping[id] = v;
                  }
                  await this.plugin.saveData(this.plugin.settings);
                });
              new PropertySuggest(this.app, text.inputEl, this.mappedProps);
              inputBox.el = text.inputEl;
            });
          const prop = current.trim();
          const owners = prop ? ownersByProp[prop] : undefined;
          if (owners && owners.length > 1) {
            const otherId = owners.find((oid) => oid !== id) ?? id;
            const otherLabel =
              API_FIELDS.find((f) => f.id === otherId)?.label ?? otherId;
            const warnId = `kinopoisk-dup-prop-${this.activeMappingType}-${id}`;
            const warn = rowWrap.createDiv({
              text: `⚠ Property "${prop}" is already used by "${otherLabel}".`,
            });
            warn.id = warnId;
            warn.setCssStyles({
              color: "var(--text-muted)",
              fontSize: "12px",
              margin: "2px 0 4px",
            });
            inputBox.el?.setAttribute("aria-describedby", warnId);
          }
        }
      }
    }

    // Reset-to-defaults button for the active type (fields AND mapping).
    new Setting(content)
      .setName("Reset to defaults")
      .setDesc("Restore the default fields and mapping for this note type.")
      .addButton((btn) => {
        btn
          .setButtonText("Reset")
          .setCta()
          .onClick(async () => {
            const current = this.mappingForActiveType();
            const currentFields =
              this.activeMappingType === "serial"
                ? this.plugin.settings.serialFields
                : this.plugin.settings.filmFields;
            const defaultsSource =
              this.activeMappingType === "serial"
                ? DEFAULT_SETTINGS.serialMapping
                : DEFAULT_SETTINGS.filmMapping;
            const defaultsFields =
              this.activeMappingType === "serial"
                ? DEFAULT_SETTINGS.serialFields
                : DEFAULT_SETTINGS.filmFields;
            for (const k of Object.keys(current)) delete current[k];
            Object.assign(current, { ...defaultsSource });
            currentFields.length = 0;
            currentFields.push(...defaultsFields);
            await this.plugin.saveData(this.plugin.settings);
            this.renderMappingContent();
          });
      });
  }
}
