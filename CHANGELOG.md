# Changelog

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
