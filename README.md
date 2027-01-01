# checklist-skill

An agent skill (`/checklist`) that turns any project plan, proposal, `STATUS.md`, or Markdown task list into a lightweight, interactive **mini project-management web app**. It generates either a single offline HTML file or a full collaborative **Cloudflare Pages + D1** web application with zero frontend framework dependencies.

## Features

- **Four workspace views with live counters:** Switch between **By Owner / PIC**, **By Phase / Category**, **Kanban Board**, and **Timeline & Gantt**, with quick jump pills, a sticky scroll-spy outline, and a back-to-top button.
- **Interactive Kanban board:** Track work across four default columns (`To Do`, `In Progress`, `Blocked`, `Done`) or custom `project.kanbanColumns`. Move cards with drag-and-drop or column dropdowns, switch between Deliverable and Action Item cards, and stay synced with checkboxes and D1.
- **Filter chips and instant search:** Filter by All, Pending, Completed, Urgent, or custom item `tags`, plus live keyword search across codes, tasks, PIC names, and notes.
- **Actionable task controls:** Per-task checkboxes, one-click bulk toggle per deliverable, inline PIC and blocker/status notes, and updater/timestamp audit trails.
- **Multi-link document tracker:** Attach multiple template or deliverable URLs per card, mark final/signed artifacts, and revert overrides back to default template links.
- **Gantt timelines and countdowns:** Render one or more milestone Gantt tables alongside live countdown badges.
- **Bilingual UI (`en` and `id`) and natural-prose pass:** Switch interface language via `project.lang` (with optional `project.uiLabels` overrides), and run an automatic natural-prose review (`/humanizer` when installed for English, equivalent direct-writing pass for Indonesian) on drafted copy while keeping codes, dates, PIC names, and URLs intact.
- **One-click reporting & portability:** Copy full or per-owner progress summaries for chat/WhatsApp, print cleanly to PDF, or export/import JSON snapshots.
- **Markdown & `STATUS.md` importer:** Convert existing Markdown checklists (`- [ ]` / `- [x] ... @Owner [due: ...] #tag`) or YAML-frontmatter `STATUS.md` files straight into a web board with initial Kanban statuses.
- **Two deployment modes:**
  - **Local Mode (`--mode local`):** Single self-contained `.html` file backed by `localStorage` + JSON export/import.
  - **Collaborative Mode (`--mode cloudflare`):** Full Cloudflare Pages + Functions + D1 SQLite project (`checklist_tasks` with Kanban `status` migration and `checklist_doc_links`) with 20-second auto-sync, offline cache fallback, and secret-protected reset (`env.RESET_KEY`).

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

# Build a collaborative Cloudflare Pages + D1 project
python3 skills/checklist/scripts/build_checklist.py \
  --config examples/sample-launch.json \
  --mode cloudflare \
  --out ./cloudflare-checklist/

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
    ├── schema.sql
    ├── wrangler.toml.tmpl
    └── functions/api/[[path]].js
test/
└── test.sh
install.sh
LICENSE
README.md
```

## License

MIT. See [LICENSE](LICENSE).
