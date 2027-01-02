# Changelog

## 0.13.0 — 2027-01-02

### Changed
- Settings redesign per approved mockups: new block order (Updates → Note templates → Kinopoisk API keys → Note detection → Data Mapping → Rating refresh → Bulk actions → Behavior)
- Bulk actions block: readable layout — full-width descriptions + equal-weight buttons (Enrich films / Enrich serials / Enrich both)
- Field picker: single multi-select control; selected fields shown as mapping rows below the control
- Note detection: one shared hint about automatic type detection (a manually set value always takes precedence)

### Added
- Visible "Update ratings" button in the Refresh ratings block

## 0.12.1 — 2027-01-02

### Fixed
- Bulk actions copy now matches actual batch behavior (all film/serial notes processed; previously promised skip of already-enriched notes)
- Batch summary counts internal enrichment errors separately (enriched / skipped / failed); per-note error notices unchanged

### Removed
- Dead code: renderApiKeys/apiKeysContainer, unused releaseYear picker id

### Added
- Restored test harnesses: #83 search cache, #85 settings picker, #88 headless auto-select, #90 batch preview/summary (3 counters), #92 cache-aware rating refresh

## 0.12.0 — 2027-01-02

### Added
- Auto-detect note type: when `type:` is absent, infer film/serial from Kinopoisk search results (UI: selection modal on mixed results; headless/CLI: FILM by default)
- Template placeholders (`{{title}}`, `{{year}}`, `{{rating}}`, ...) expanded before merge; merge strategy unchanged (template ← note values ← API)
- Cache-first batch enrichment: search results are cached; all film/serial notes processed (no skip by existing link); pre-run preview + post-run summary (processed/skipped/errors)
- Extended fields: genres, countries, director, top-5 cast (YAML list), release date/year — configurable mapping
- Settings redesign: per-type field picker + mapping only for selected fields
- Rating refresh: button + age selector (days/months/years, min one), cache-aware (fresh cache → no API calls), updates rating only
- Headless polish: auto-select on ambiguous search (no modal in headless); poster download retry (3 attempts, 1s/2s backoff)
- Cache entries now carry a timestamp (legacy-compatible)

### Changed
- Batch enrichment processes notes that already have a Kinopoisk link (previously skipped)
- data.json migration for new settings (idempotent, backward-compatible)

### Removed
- Build artifacts (main.js/main.js.map) untracked from git — release workflow builds them from src

## 0.11.1 — 2027-01-01

### Changed
- README: English example path in the Automation & CLI section (`Notes/Film.md`)

## 0.11.0 — 2027-01-01

### Added
- `enrichFileByPath(path)` — headless enrichment of any note by vault path without opening it (Obsidian CLI / `eval` integration for agents)

### Changed
- README rewritten for the official Obsidian community store: store installation, API key requirements (free tier, 500 requests/day, key rotation), quick start, Automation & CLI section

## 0.10.0 — 2026-12-31

### Fixed
- Property autocomplete in mapping settings: selecting a suggestion with Enter/Tab now reliably persists the mapping to settings (previously the input visually showed the suggestion, but the setting kept the typed prefix — enrichment wrote data into the wrong property)

### Added
- Note templates: separate film/serial template fields with type-ahead over vault markdown files. When a template is set, enrichment builds the note frontmatter from the template as a base, then applies mapped Kinopoisk fields (merge strategy A: template ← existing note values ← API data; missing properties follow the `missingProperty` setting)

### Technical
- Added `.github/workflows/release.yml` per the official Obsidian guide (build on tag, release assets: main.js + manifest.json)
- README updated
