---
name: checklist
description: Build and deploy a lightweight, interactive mini project-management web checklist (owners/PIC, phases, Kanban board, Excel-like editable Table/Grid with per-column filter/sort/aggregates, multi-link document tracker, tag filters, Gantt timeline, bilingual EN/ID UI, chat-ready summaries, and optional private OTP/TOTP login) as a standalone offline HTML file, a collaborative Cloudflare Pages + D1 app, or a self-hosted Node.js + Docker app. Use when the user invokes /checklist or asks to turn a project plan, proposal, STATUS.md, or Markdown task list into a trackable web checklist or publish a shared team board.
---

# Checklist (`/checklist`)

Turn any project brief, proposal, task list, `STATUS.md`, or meeting notes into a clean, interactive mini project-management web app. Every build includes:

- **Five workspace views** with live counters: **By Owner / PIC**, **By Phase / Category**, **Kanban**, **Table / Grid**, and **Timeline & Gantt**
- **Excel-like editable Table / Grid view:** Every cell is inline-editable with spreadsheet keyboard navigation (`Enter`, `Shift+Enter`, `Tab`, `Esc`), clicking any item code (e.g. `R1`) opens a full editable row detail modal (with custom fields and document links), hovering truncated cells displays the full cell text, per-column sort and filter popovers (multi-select, text contains, empty/filled, numeric min/max), sticky aggregate footer per column (`Sum`, `Average`, `Median`, `Min`, `Max`, `Range`, `Mode`, `Unique`, `Overdue`, `Checked`, `% Checked`, `Filled`, `Empty`), typed custom columns (`project.tableColumns` plus **Add Column**), **Add Row**, delete for rows and columns added in the browser (row detail modal and column picker, with confirmation), icon toolbar buttons explained on hover, bulk edit for selected rows, show/hide columns, compact density toggle, full-screen table mode (`Esc` to exit), and direct `.xlsx` Excel export (with live Excel aggregate formulas) plus TSV clipboard copy. Edits to title, code, phase, priority, deadline, and tags apply to the whole deliverable and show up in every view
- **Interactive Kanban board** with four default columns (`To Do`, `In Progress`, `Blocked`, `Done`, or custom `project.kanbanColumns`), `drag-and-drop` plus one-click column selectors, Deliverable vs. Action Item grouping, and two-way sync with task checkboxes, Table cells, and backend storage
- **Optional private access with OTP login and session cookies (`--private` / `--auth otp|email-otp|totp`):** Keeps project data off the static HTML file (`functions/api/_config.js` on Cloudflare or `config/project-config.json` on Node) and unlocks the board only after Email OTP (Resend or custom webhook) or RFC 6238 Authenticator TOTP sets an `HttpOnly` session cookie
- **Sticky scroll-spy outline**, quick jump pills, and **Back to top** navigation
- **Filter chips** (All, Pending, Completed, Urgent, plus any custom `tags` on items) and live search across all views including Kanban
- **Actionable subtasks** with one-click bulk toggle per deliverable, inline PIC and blocker/status notes, and updater + timestamp audit trails
- **Multi-slot document link manager** with final/signed artifact badges and revert-to-default template link support
- **Gantt timeline tab** and multi-deadline countdown badges
- **Bilingual UI** (`lang: "en"` or `lang: "id"`, plus optional `project.uiLabels` overrides)
- **Chat-ready reporting** (full summary or per-owner brief copied to clipboard), print/PDF layout, and JSON state export/import

## Modes

1. **Local Mode (`--mode local`, default):** Generates a single self-contained `.html` file with zero external dependencies. State persists in browser `localStorage` with JSON export/import backup. Best for fast personal tracking or offline confidential work.
2. **Cloudflare Collaborative Mode (`--mode cloudflare`):** Generates a complete **Cloudflare Pages + Functions + D1** project (`public/index.html`, `functions/api/[[path]].js`, `functions/api/_config.js`, `schema.sql`, `wrangler.toml`, `deploy.sh`, `package.json`, `README-DEPLOY.md`) with 20-second auto-sync, offline cache fallback, and optional `--private` OTP/TOTP protection.
3. **Self-Hosted Node.js + Docker Mode (`--mode node`):** Generates a zero-dependency Node.js 18+ server (`server.mjs`, `public/index.html`, `config/project-config.json`, `Dockerfile`, `.env.example`, `package.json`, `README-DEPLOY.md`) with atomic file persistence (`DATA_DIR/state.json`), `/healthz`, and the exact same 20-second sync and `--private` OTP/TOTP login. Ready for any VPS (Coolify, Dokploy, Docker Compose), Railway, Fly.io, or Render.

## Workflow

1. **Choose the input path and hosting target:**
   - **Structured build (best for rich boards with Kanban + Gantt + multiple owners + document links):** Extract owners, phases, deliverables, initial `status` (`todo`, `in_progress`, `blocked`, `done`), deadlines, links, tags, and Gantt rows from the user's source material into `project-config.json` following [references/config-schema.md](references/config-schema.md).
   - **Quick import from Markdown or `STATUS.md`:** Use `--from-markdown <file.md>` (parses `- [ ]` / `- [x]` checkboxes with optional `@Owner`, `[due: ...]`, `#tag`, and URLs, as well as YAML frontmatter `tasks:` lists, and maps initial statuses to Kanban columns). Pass `--dump-config` to save the generated JSON so the user can enrich it later.
   - Match `project.lang` (`"en"` or `"id"`) to the user's working language.
   - Default to `--mode local` unless the user asks for multi-person collaboration or hosting upload (`--mode cloudflare` or `--mode node`). Add `--private` (or `--auth email-otp` / `--auth totp`) whenever the board contains internal or client-sensitive tasks.

2. **Run a natural-prose pass before building (`humanizer` step):**
   - Review every drafted prose field in `project-config.json` (`project.subtitle`, `owners[].summary`, `categories[].desc`, `items[].notes`, and any summarized task descriptions) so the board reads like a human teammate wrote it.
   - **For English boards (`lang: "en"`):** Invoke the `/humanizer` skill if installed in the host environment; otherwise apply the same editing pass directly (remove stock AI buzzwords, "not X, but Y" framing, staged openers, filler triads, and excess em dashes).
   - **For Indonesian boards (`lang: "id"`):** Apply the equivalent direct-writing pass in Indonesian (replace inflated buzzwords, remove "bukan sekadar X, melainkan Y" framing, cut wordy openers, and avoid em dashes; use plain subject-verb sentences).
   - **Protect operational data verbatim:** Never alter item codes (`id`, `code`), dates or ISO deadlines, owner/PIC names, tags, direct source quotes, or URLs during the prose pass.

3. **Validate and build using `scripts/build_checklist.py`:**
   ```bash
   # Dry-run schema check
   python3 scripts/build_checklist.py --config project-config.json --check

   # Standalone offline HTML
   python3 scripts/build_checklist.py \
     --config project-config.json \
     --mode local \
     --out ./project-checklist.html

   # Collaborative Cloudflare Pages + D1 project (add --private for OTP/TOTP login)
   python3 scripts/build_checklist.py \
     --config project-config.json \
     --mode cloudflare \
     --private \
     --out ./cloudflare-checklist/

   # Collaborative Node.js + Docker project for VPS / Railway / Fly.io / Render
   python3 scripts/build_checklist.py \
     --config project-config.json \
     --mode node \
     --private \
     --out ./node-checklist/

   # Quick import from STATUS.md or Markdown checklist
   python3 scripts/build_checklist.py \
     --from-markdown STATUS.md \
     --lang en \
     --dump-config ./project-config.json \
     --mode local \
     --out ./status-checklist.html
   ```

4. **Verify the output:**
   - Confirm exit code `0` and verify no unreplaced template placeholders (`__PROJECT_CONFIG_JSON__`, `__USE_CLOUD_API__`, `__AUTH_MODE__`) remain.
   - In Cloudflare mode, confirm `public/index.html`, `functions/api/[[path]].js`, `functions/api/_config.js`, `schema.sql`, `wrangler.toml`, `deploy.sh`, `package.json`, and `README-DEPLOY.md` are present.
   - In Node mode, confirm `public/index.html`, `config/project-config.json`, `server.mjs`, `Dockerfile`, `.env.example`, `package.json`, and `README-DEPLOY.md` are present.
   - When `--private` / `--auth` is enabled, verify that deliverable titles and notes do not appear in `public/index.html`.

5. **Upload and deploy (only after explicit user approval):**
   - Ask the user for explicit approval before creating cloud databases, uploading to Cloudflare Pages, or deploying containers to live hosting.
   - **Cloudflare Pages + D1:** Preview with `./deploy.sh --dry-run`, then run `./deploy.sh` inside the generated folder (creates D1 if needed, populates `wrangler.toml`, applies `schema.sql`, creates the Pages project, and uploads `public/`).
   - **Node.js / Docker hosting:** Follow the generated `README-DEPLOY.md` to build the Docker image or run `node server.mjs` with a persistent `/app/data` volume.
   - **Secrets hygiene:** Store `SESSION_SECRET`, `ALLOWED_EMAILS`, `RESEND_API_KEY` (or `OTP_WEBHOOK_URL`), `TOTP_SECRET`, and `RESET_KEY` strictly via `wrangler pages secret put` (Cloudflare) or host environment secrets / `.env` (Node). Never commit secrets into `project-config.json`, `wrangler.toml`, or git.

## Security and hygiene rules

- Private boards (`--private` / `--auth otp|email-otp|totp`) fail closed (`401`) on `/api/state`, `/api/task`, `/api/meta`, and `/api/link` until an `HttpOnly` session cookie is issued via verified 6-digit Email OTP (10-minute TTL, 45-second cooldown, 5-attempt cap, allowlist-checked) or RFC 6238 Authenticator TOTP.
- Every private board needs `SESSION_SECRET` and `ALLOWED_EMAILS`. TOTP login also requires an email from `ALLOWED_EMAILS`, and every 5th wrong code locks TOTP login for the whole board (15 minutes, doubling up to 24 hours). The generated `README-DEPLOY.md` explains how to unlock it.
- `DELETE /api/reset` remains disabled (`403`) until the operator sets `RESET_KEY` as a secret.
- Only `http://` and `https://` URLs are accepted; all dynamic strings are HTML-escaped and embedded JSON escapes `</` sequences.
- Keep `project-config.json` alongside the output so future updates only require editing JSON and re-running `build_checklist.py`.
