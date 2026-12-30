---
name: checklist
description: Build a lightweight, interactive mini project-management web checklist (owners/PIC, phases, multi-link document tracker, tag filters, Gantt timeline, bilingual EN/ID UI, and chat-ready summaries) as either a standalone offline HTML file or a collaborative Cloudflare Pages + D1 app. Use when the user invokes /checklist or asks to turn a project plan, proposal, STATUS.md, or Markdown task list into a trackable web checklist.
---

# Checklist (`/checklist`)

Turn any project brief, proposal, task list, `STATUS.md`, or meeting notes into a clean, interactive mini project-management web app. Every build includes:

- **Dual workspace views** with live progress pills: **By Owner / PIC** and **By Phase / Category**
- **Sticky scroll-spy outline**, quick jump pills, and **Back to top** navigation
- **Filter chips** (All, Pending, Completed, Urgent, plus any custom `tags` on items) and live search
- **Actionable subtasks** with one-click bulk toggle per deliverable, inline PIC and blocker/status notes, and updater + timestamp audit trails
- **Multi-slot document link manager** with final/signed artifact badges and revert-to-default template link support
- **Gantt timeline tab** and multi-deadline countdown badges
- **Bilingual UI** (`lang: "en"` or `lang: "id"`, plus optional `project.uiLabels` overrides)
- **Chat-ready reporting** (full summary or per-owner brief copied to clipboard), print/PDF layout, and JSON state export/import

## Modes

1. **Local Mode (`--mode local`, default):** Generates a single self-contained `.html` file with zero external dependencies. State persists in browser `localStorage` with JSON export/import backup. Best for fast personal tracking or confidential work.
2. **Collaborative Cloud Mode (`--mode cloudflare`):** Generates a complete **Cloudflare Pages + Functions + D1** project (`public/index.html`, `functions/api/[[path]].js`, `schema.sql`, `wrangler.toml`, `package.json`, `README-DEPLOY.md`) with 20-second auto-sync and offline cache fallback.

## Workflow

1. **Choose the input path:**
   - **Structured build (best for rich boards with Gantt + multiple owners + document links):** Extract owners, phases, deliverables, deadlines, links, tags, and Gantt rows from the user's source material into `project-config.json` following [references/config-schema.md](references/config-schema.md).
   - **Quick import from Markdown or `STATUS.md`:** Use `--from-markdown <file.md>` (parses `- [ ]` checkboxes with optional `@Owner`, `[due: ...]`, `#tag`, and URLs, as well as YAML frontmatter `tasks:` lists). Pass `--dump-config` to save the generated JSON so the user can enrich it later.
   - Match `project.lang` (`"en"` or `"id"`) to the user's working language. Default to `--mode local` unless the user asks for live team collaboration or Cloudflare deployment.

2. **Validate and build using `scripts/build_checklist.py`:**
   ```bash
   # Dry-run schema check
   python3 scripts/build_checklist.py --config project-config.json --check

   # Standalone offline HTML
   python3 scripts/build_checklist.py \
     --config project-config.json \
     --mode local \
     --out ./project-checklist.html

   # Collaborative Cloudflare Pages + D1 project
   python3 scripts/build_checklist.py \
     --config project-config.json \
     --mode cloudflare \
     --out ./cloudflare-checklist/

   # Quick import from STATUS.md or Markdown checklist
   python3 scripts/build_checklist.py \
     --from-markdown STATUS.md \
     --lang en \
     --dump-config ./project-config.json \
     --mode local \
     --out ./status-checklist.html
   ```

3. **Verify the output:**
   - Confirm exit code `0` and verify no unreplaced template placeholders (`__PROJECT_CONFIG_JSON__`, `__USE_CLOUD_API__`) remain.
   - In Cloudflare mode, confirm `public/index.html`, `functions/api/[[path]].js`, `schema.sql`, `wrangler.toml`, `package.json`, and `README-DEPLOY.md` are present.

4. **Deploy (Cloudflare mode, only after explicit user approval):**
   - Ask the user before creating Cloudflare D1 databases or deploying live Pages projects.
   - Follow the generated `README-DEPLOY.md` steps and store any `RESET_KEY` strictly via `wrangler pages secret put RESET_KEY`.

## Security and hygiene rules

- `DELETE /api/reset` remains disabled (`403`) until the operator sets `RESET_KEY` as a Pages secret.
- Only `http://` and `https://` URLs are accepted; all dynamic strings are HTML-escaped and embedded JSON escapes `</` sequences.
- Keep `project-config.json` alongside the output so future updates only require editing JSON and re-running `build_checklist.py`.
