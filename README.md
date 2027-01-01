# Kinopoisk Film Enricher

Enrich your **film and TV series notes** with data from Kinopoisk — descriptions, ratings, posters, links and more — directly inside Obsidian, using the free [Kinopoisk Unofficial API](https://kinopoiskapiunofficial.tech).

## Features

- **Search by title** — looks up the note's title (or all notes at once) on Kinopoisk
- **Film and serial support** — auto-detects whether a note is a film or a serial and prefers the matching Kinopoisk entry type (`FILM` vs `TV_SERIES`)
- **Smart match** — exact title match wins (with the expected type first); if several candidates remain, a picker lists name, year and short description so you choose the right entry
- **Per-type data mapping** — films and serials have **separate** field→property mappings, so each type can write to different properties
- **Note templates** — optionally build a note's frontmatter from a template note while keeping the values already in the note
- **Configurable note detection** — you decide which property + value marks a note as a film or a serial (default: `type: film` / `type: serial`)
- **Bulk enrichment** — enrich every film note, every serial note, or both at once; already-enriched notes are skipped
- **Local posters** — the poster is downloaded into your vault (`Films_posters/<id>.jpg` for films, `TV_series_posters/<id>.jpg` for serials; directories are configurable)
- **Seasons for TV series** — `seasons` (all seasons except the pilot) and `released_seasons` (only aired seasons) computed from the Kinopoisk seasons endpoint
- **API key rotation** — add multiple keys; they are tried in order and rotated automatically on quota exhaustion (402/403)
- **Local API cache** — responses are cached as JSON in the vault, so re-enriching does not burn quota
- **Quota check** — one command shows used/remaining requests and reset time
- **Update checks** — optional check for newer plugin versions on GitHub releases
- **Graceful errors** — actionable notices (missing key, exhausted quota, API down) instead of stack traces
- **Headless/CLI enrichment** — any note can be enriched by path without opening it, via the official Obsidian CLI (see [Automation](#automation-and-cli))

## Requirements

- **Obsidian 1.13.0 or newer** (desktop)
- **Kinopoisk Unofficial API key** — free, get it at [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech). The free tier allows **500 requests/day**; the plugin caches responses locally and rotates between multiple keys when a quota is hit (402/403). You can add as many keys as you like in the settings.

## Installation

Install from the official Obsidian community store:

1. Open **Settings → Community plugins**
2. Click **Browse** and search for **Kinopoisk Film Enricher**
3. Click **Install**, then **Enable**

## Quick start

1. **Add an API key** — Settings → Kinopoisk Film Enricher → **Kinopoisk API Keys** → **+ Add key** (get a free key at [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech))
2. **Configure note detection** — pick the property and value that mark a note as a film (default `type` / `film`) and as a serial (default `type` / `serial`); matching is case-insensitive
3. **Set up data mapping** — in the **Films** and **Serials** tabs, type the target property for each API field (leave a field empty to disable it). By default the plugin writes:
   - `kinopoisk` — link to the Kinopoisk page
   - `kp_rating` — Kinopoisk rating
   - `description` — description (multi-line YAML block scalar)
   - `poster` — local embed of the downloaded poster
   - `year` — release year
   - serials only: `seasons` and `released_seasons`
4. **(Optional) Pick note templates** — choose a markdown template note for films and one for serials; enrichment then builds frontmatter from the template
5. **Enrich** — run **Enrich current note (film/serial) from Kinopoisk** from the command palette, or use the bulk buttons in the settings

A minimal film note looks like this:

```yaml
---
type: film
status: false
rating:
---
```

## Commands

- **Enrich current note (film/serial) from Kinopoisk** — enrich the active note (auto-detects film vs serial)
- **Enrich all film notes from Kinopoisk** — batch-enrich every film note (skips notes that already have the mapped Kinopoisk URL property)
- **Enrich all serial notes from Kinopoisk** — batch-enrich every serial note
- **Enrich all film and serial notes from Kinopoisk** — one pass over both types
- **Check Kinopoisk API quota** — show used/remaining requests
- **Check for plugin updates** — query GitHub releases and notify if a newer version exists

## Note template merge

When a template is selected for a note's type, enrichment builds the note's frontmatter from the template, then fills in the mapped Kinopoisk data. Merge order:

1. **Template** — its frontmatter is the base
2. **Existing note values** — take priority over the template (your `status`, `rating`, `type`, etc. are never lost)
3. **API data** — applied on top, respecting **Overwrite existing properties** and **Missing property behavior**

If a mapped property is absent from the template, **Missing property behavior** decides what happens (`Add and fill` or `Do nothing`). Placeholders like `{{title}}` / `{{date}}` are not expanded — the template's frontmatter is used as is. With no template selected, nothing changes.

## Automation and CLI

The plugin exposes a public method `enrichFileByPath(path)` on the plugin instance, so any note can be enriched by its vault path **without opening it** — useful for scripts and headless automation via the official Obsidian CLI:

```bash
obsidian eval code="app.plugins.plugins['kinopoisk-enricher'].enrichFileByPath('Notes/Фильм.md')"
```

The method resolves the note by path, auto-detects film vs serial, searches Kinopoisk by the note's title and applies the same matching and mapping logic as the regular commands. If the file is missing, the note is not a film/serial note, or nothing is found, a notice is shown and nothing is written.

## Error handling and limitations

You get an actionable notice, not a stack trace:

- **No key configured** → points to Settings → Kinopoisk Film Enricher → API Keys
- **All keys exhausted (402/403)** → rotation continues automatically; the final message explains the quota situation
- **Network/API failure** → checklist: connection, API availability, key validity, retry

Limitations:

- The data comes from an **unofficial** Kinopoisk API — availability and coverage are not guaranteed
- The free tier is rate-limited (500 requests/day); the local cache and key rotation reduce the impact, but heavy bulk enrichment of large vaults may still hit the limit
- Only notes whose frontmatter matches the configured detection property/value are recognized as films/serials

## Links

- Repository: [github.com/viz6411/Obsidian-Kinopoisk-plugin](https://github.com/viz6411/Obsidian-Kinopoisk-plugin)
- API: [kinopoiskapiunofficial.tech](https://kinopoiskapiunofficial.tech)

## License

MIT