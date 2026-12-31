# Changelog

## 0.10.0 — 2026-12-31

### Fixed
- Property autocomplete in mapping settings: selecting a suggestion with Enter/Tab now reliably persists the mapping to settings (previously the input visually showed the suggestion, but the setting kept the typed prefix — enrichment wrote data into the wrong property)

### Added
- Note templates: separate film/serial template fields with type-ahead over vault markdown files. When a template is set, enrichment builds the note frontmatter from the template as a base, then applies mapped Kinopoisk fields (merge strategy A: template ← existing note values ← API data; missing properties follow the `missingProperty` setting)

### Technical
- Added `.github/workflows/release.yml` per the official Obsidian guide (build on tag, release assets: main.js + manifest.json)
- README updated
