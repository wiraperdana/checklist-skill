---
name: checklist
description: Build a lightweight, interactive mini project-management web checklist (owners/PIC, phases, document link tracker, Gantt timeline, and chat-ready summaries) as either a standalone offline HTML file or a collaborative Cloudflare Pages + D1 app. Use when the user invokes /checklist or asks to turn a project plan, proposal, STATUS.md, or task list into a trackable web checklist.
---

# Checklist (`/checklist`)

Turn any project brief, proposal, task list, `STATUS.md`, or meeting notes into a clean, interactive mini project-management web app. Every build supports two views (By Owner/PIC and By Phase/Category), a Gantt timeline tab, live search and status filtering, per-task PIC and blocker notes, document link tracking with final-artifact badges, printable layout, and one-click progress summaries ready to paste into chat or email.

## Modes

Choose the output mode that fits the user's coordination needs:

1. **Local Mode (`--mode local`, default):** Generates a single self-contained `.html` file with zero external dependencies. State persists in browser `localStorage` and can be shared via built-in **Export JSON** and **Import JSON** buttons. Best for fast personal tracking or confidential projects.
2. **Collaborative Cloud Mode (`--mode cloudflare`):** Generates a complete **Cloudflare Pages + Functions + D1** project (`public/index.html`, `functions/api/[[path]].js`, `schema.sql`, `wrangler.toml`, `package.json`, `README-DEPLOY.md`). Multiple team members can check off tasks, assign PICs, write notes, and update document links in real time with automatic 20-second polling and offline cache fallback.

## Workflow

1. **Gather project structure from the user's source material:**
   - Extract or confirm: project title, kebab-case `slug`, deadline (optional ISO timestamp), key **owners/PIC groups**, **phases/categories**, **deliverable items with actionable owner assignments**, initial document URLs (if any), and **timeline/Gantt rows**.
   - Match the interface language (`project.lang` and labels) to the user's working language.
   - If the user did not specify local vs. Cloudflare mode, default to `--mode local` unless they mention team collaboration, live sharing, or Cloudflare deployment.

2. **Write `project-config.json`:**
   - Follow [references/config-schema.md](references/config-schema.md).
   - Keep `task` action strings concrete and verb-led so every checkbox maps to an unambiguous handoff.
   - Avoid putting secrets, passwords, or private tokens inside `project-config.json`.

3. **Run the builder script:**
   - From this skill's directory (or using its absolute path), run:
     ```bash
     # Standalone offline HTML
     python3 scripts/build_checklist.py \
       --config /path/to/project-config.json \
       --mode local \
       --out /path/to/project-checklist.html

     # Collaborative Cloudflare Pages + D1 project
     python3 scripts/build_checklist.py \
       --config /path/to/project-config.json \
       --mode cloudflare \
       --out /path/to/cloudflare-checklist/
     ```
   - The script validates the entire JSON schema before writing files and exits non-zero on missing IDs, broken owner/category references, or invalid URLs.

4. **Verify the output:**
   - Confirm the script exited `0` and check that the generated HTML opens cleanly without missing placeholders (`__PROJECT_CONFIG_JSON__`, `__USE_CLOUD_API__`).
   - In Cloudflare mode, verify `functions/api/[[path]].js`, `schema.sql`, `wrangler.toml`, and `public/index.html` exist.

5. **Deploy (Cloudflare mode, only with explicit user approval):**
   - Never deploy to Cloudflare or create cloud resources without asking the user first.
   - Follow the generated `README-DEPLOY.md` steps: create the D1 database, apply `schema.sql`, bind `DB`, deploy via `wrangler pages deploy`, and optionally set `RESET_KEY` as a Pages secret (never hardcode reset keys in source files).

## Security and hygiene rules

- `DELETE /api/reset` stays disabled by default (`403`) until the operator sets a `RESET_KEY` secret in Cloudflare Pages.
- Validate all document URLs as `http://` or `https://` only and escape all dynamic text in HTML rendering to prevent XSS.
- Keep `project-config.json` alongside the generated artifact so future updates only require editing JSON and re-running `build_checklist.py`.
