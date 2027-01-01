# checklist-skill

An agent skill (`/checklist`) that turns any project plan, proposal, `STATUS.md`, or Markdown task list into a lightweight, interactive **mini project-management web app**. It generates a single offline HTML file, a collaborative **Cloudflare Pages + D1** app, or a self-hosted **Node.js + Docker** app with zero frontend framework dependencies and optional private OTP/TOTP login.

## Features

- **Five workspace views with live counters:** Switch between **By Owner / PIC**, **By Phase / Category**, **Kanban**, **Table / Grid**, and **Timeline & Gantt**, with quick jump pills, a sticky scroll-spy outline, and a back-to-top button.
- **Excel-like editable Table / Grid:** Edit every cell inline with keyboard navigation (`Enter`, `Shift+Enter`, `Tab`, `Esc`), click any item code (`R1`, `T1`) to open a full editable row detail modal, hover truncated cells to preview full content, sort and filter every column header, compute live aggregates in a sticky footer (`Sum`, `Average`, `Median`, `Min`, `Max`, `Range`, `Mode`, `Unique`, `Overdue`, `Checked`, `% Checked`, `Filled`, `Empty`), add (and delete) custom typed columns or new task rows from the UI, bulk edit selected rows, hide/show columns, expand to full-screen table mode, and export directly to `.xlsx` (with live Excel aggregate formulas) or copy TSV. Toolbar actions are icon buttons that explain themselves on hover, and edits made in the Table show up in every other view.
- **Interactive Kanban board:** Track work across four default columns (`To Do`, `In Progress`, `Blocked`, `Done`) or custom `project.kanbanColumns`. Move cards with drag-and-drop or column dropdowns, switch between Deliverable and Action Item cards, and stay synced with checkboxes, Table edits, and backend storage.
- **Private OTP login & `HttpOnly` sessions (`--private`):** Protect team boards with 6-digit Email OTP (Resend or custom webhook with allowlist, 10-minute TTL, cooldown, and attempt cap) plus optional RFC 6238 Authenticator TOTP fallback. Both methods accept only emails in `ALLOWED_EMAILS`, and every 5th wrong TOTP code locks TOTP login for 15 minutes, doubling up to 24 hours. In private mode, project data stays on the server side until a valid session cookie is issued.
- **Filter chips and instant search:** Filter by All, Pending, Completed, Urgent, or custom item `tags`, plus live keyword search across codes, tasks, PIC names, and notes.
- **Actionable task controls:** Per-task checkboxes, one-click bulk toggle per deliverable, inline PIC and blocker/status notes, and updater/timestamp audit trails.
- **Multi-link document tracker:** Attach multiple template or deliverable URLs per card, mark final/signed artifacts, and revert overrides back to default template links.
- **Gantt timelines and countdowns:** Render one or more milestone Gantt tables alongside live countdown badges.
- **Bilingual UI (`en` and `id`) and natural-prose pass:** Switch interface language via `project.lang` (with optional `project.uiLabels` overrides), and run an automatic natural-prose review (`/humanizer` when installed for English, equivalent direct-writing pass for Indonesian) on drafted copy while keeping codes, dates, PIC names, and URLs intact.
- **One-click reporting & portability:** Copy full or per-owner progress summaries for chat/WhatsApp, print cleanly to PDF, or export/import JSON snapshots (imports are also saved to the server on shared boards).
- **Markdown & `STATUS.md` importer:** Convert existing Markdown checklists (`- [ ]` / `- [x] ... @Owner [due: ...] #tag`) or YAML-frontmatter `STATUS.md` files straight into a web board with initial Kanban statuses.
- **Three deployment modes:**
  - **Local Mode (`--mode local`):** Single self-contained `.html` file backed by `localStorage` + JSON export/import.
  - **Cloudflare Mode (`--mode cloudflare`):** Full Cloudflare Pages + Functions + D1 SQLite project (`deploy.sh` with `--dry-run`, `checklist_tasks`, `checklist_doc_links`, `checklist_otp_codes`, `checklist_sessions`), 20-second auto-sync, and secret-protected reset (`env.RESET_KEY`).
  - **Node.js + Docker Mode (`--mode node`):** Zero-dependency Node.js 18+ server (`server.mjs`, `Dockerfile`, `.env.example`) with atomic file storage and `/healthz`, ready for VPS (Coolify, Dokploy, Docker Compose), Railway, Fly.io, or Render.

## Install

Clone the repository and run the installer:

```bash
git clone https://github.com/wiraperdana/checklist-skill.git
cd checklist-skill
chmod +x install.sh
./install.sh
```

`install.sh` symlinks `skills/checklist` into:

- `~/.claude/skills/checklist` (Claude Code)
- `~/.agents/skills/checklist` (Codex and universal Agent Skills hosts)
- `~/.gemini/antigravity-cli/skills/checklist` (Antigravity CLI, when `~/.gemini/antigravity-cli` exists)

If you manage skills with [Skillshare](https://github.com/runkids/skillshare), link `skills/checklist` into your Skillshare global source directory and run `skillshare sync -g`.

## Quick CLI usage

```bash
# Validate the included sample config
python3 skills/checklist/scripts/build_checklist.py \
  --config examples/sample-launch.json \
  --check

# Build a standalone offline HTML checklist
python3 skills/checklist/scripts/build_checklist.py \
  --config examples/sample-launch.json \
  --mode local \
  --out ./launch-checklist.html

# Build a collaborative Cloudflare Pages + D1 project (add --private for OTP/TOTP login)
python3 skills/checklist/scripts/build_checklist.py \
  --config examples/sample-launch.json \
  --mode cloudflare \
  --private \
  --out ./cloudflare-checklist/

# Build a self-hosted Node.js + Docker project (VPS, Coolify, Railway, Fly.io, Render)
python3 skills/checklist/scripts/build_checklist.py \
  --config examples/sample-launch.json \
  --mode node \
  --private \
  --out ./node-checklist/

# Import directly from a Markdown checklist or STATUS.md
python3 skills/checklist/scripts/build_checklist.py \
  --from-markdown STATUS.md \
  --lang en \
  --dump-config ./project-config.json \
  --mode local \
  --out ./status-checklist.html
```

See [skills/checklist/references/config-schema.md](skills/checklist/references/config-schema.md) for full schema details.

## Test

```bash
bash test/test.sh
```

## Structure

```text
examples/
└── sample-launch.json
skills/checklist/
├── SKILL.md
├── references/
│   └── config-schema.md
├── scripts/
│   └── build_checklist.py
└── templates/
    ├── app.html
    ├── deploy-cloudflare.sh.tmpl
    ├── schema.sql
    ├── wrangler.toml.tmpl
    ├── functions/api/[[path]].js
    └── node/
        ├── Dockerfile
        ├── env.example
        └── server.mjs
test/
└── test.sh
install.sh
LICENSE
README.md
```

## License

MIT. See [LICENSE](LICENSE).
