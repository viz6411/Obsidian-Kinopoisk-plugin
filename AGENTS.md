<!-- agent-standards:managed -->
# Repository Agent Guidelines: Task-Driven Lean Engineering

> **LOCAL RULES**: Before starting any work in this repository, read [`AGENTS.local.md`](./AGENTS.local.md) (if it exists) for repo-specific rules, architecture, commands, hosts, and business invariants.
> Do **not** put local rules in this file — `AGENTS.md` is overwritten from `https://github.com/viz6411/agent-standards` (`rules/templates/AGENTS.repo.template.md`).
> Canonical operating standard & workflow: `https://github.com/viz6411/agent-standards` (`rules/AGENTS.md`, `rules/WORKFLOW_AND_PROJECTS.md`).

## 1. Core Operating Principles
- **CodeGraph First**: If `.codegraph/` exists in the repo root, ALWAYS call `codegraph_explore` before `grep`, `find`, or reading files.
- **Hybrid Memory First (Mnemosyne + LLM-Wiki, skill `memory-wiki`)**: On any ambiguity, architecture question, or past decision, query `mnemosyne_recall` first (Small-to-Big: stop if the snippet suffices; otherwise follow `source_doc` or `~/projects/memory/_index.md` per `~/projects/memory/SCHEMA.md`). Save durable findings/workarounds to `mnemosyne_remember` (`scope="global"`, `importance >= 0.7`, `tags: ["unconsolidated", "<domain>"]`); never store secrets in `~/projects/memory`.
- **Task-Driven Flow**: Work strictly through Vikunja (`https://tasks.viz`) tasks using the **`vikunja-projects`** skill (GitHub Issues only as release mirror or legacy fallback when explicitly requested; `docs/PLAN.md` offline).
  - Columns: `Backlog` $\to$ `Design` $\to$ `Ready` $\to$ `Development` $\to$ `Test` $\to$ `Review` $\to$ `Done`.
  - Always read the task, all comments, and attached mockups/specs before starting.
  - Leave structured comments on status transitions (what is done, diff, verify command).
- **Atomic Tasks Only**: 1 Slice = 1–3 files touched = max ~50 lines of diff = 1 commit.
- **Ponytail Senior Dev Ladder**:
  1. *YAGNI*: Does this need to be built at all?
  2. *Reuse*: Helper/component already in codebase? Use it.
  3. *Stdlib / Platform*: Does the language/framework solve it natively? Use it.
  4. *Minimal Code*: Boring over clever, fewest files possible, fix root cause.
- **Anti-Guessing**: Strict ban on "отсебятина" (no unrequested quick chips, duplicate buttons, speculative options).
- **Autonomous Error Fixing**: Human deals only with business logic. Agents resolve syntax, test failures, and build issues themselves.

## 2. Fast Verification (5–10% of Time Max)
- **Verification = Running the Code**: Hands and eyes on the live system (CLI, API call, Playwright or direct smoke execution).
- **Tests from Business Logic**: Verify domain requirements and state invariants, not internal code structure.
- **The 30-Second Chain**:
  1. Syntax / Lint / Types (1–3s)
  2. Targeted slice test (2–5s)
  3. Fast smoke run of the live code path (5–15s)
- **Diff-Triggered Only**: Verify ONLY what the diff touched. No blanket checklists or unrelated chaos tests.
- **Project Commands**: See `AGENTS.local.md` for this repository's lint, test, and smoke commands.

## 3. Release Protocol
- Milestone closed $\to$ Reviewer full-release audit $\to$ Semver tag (`vX.Y.Z`) $\to$ Push to remote with tags.
- **CI Gate**: before declaring the release ready to the user, verify CI status (`gh run list`). Do NOT declare ready while CI is `in_progress` or `failure`. Wait for green, or report the failure (post-release triage). If CI is not configured in the repo, state this explicitly in the report.
