# checklist-skill

An agent skill (`/checklist`) that turns any project plan, proposal, `STATUS.md`, or task list into a lightweight, interactive **mini project-management web app**. It generates either a single offline HTML file or a full collaborative **Cloudflare Pages + D1** web application with zero frontend framework bloat.

## Features

- **Dual workspace views:** Switch between **By Owner / PIC** and **By Phase / Category** with live search, status filters, and a sticky progress outline.
- **Actionable task tracking:** Checkboxes, inline PIC input, blocker/status notes, and per-task updater/timestamp audit trails.
- **Document & artifact link manager:** Attach or update document URLs per deliverable and flag final/signed artifacts.
- **Gantt timeline tab:** Render one or more visual milestone schedules with urgency tones.
- **Chat-ready reporting:** Copy full progress or per-owner briefs in one click, print cleanly, or export/import JSON state snapshots.
- **Two deployment modes:**
  - **Local Mode (`--mode local`):** Single self-contained `.html` file backed by `localStorage` + JSON export/import.
  - **Collaborative Mode (`--mode cloudflare`):** Full Cloudflare Pages + Functions + D1 SQLite project (`checklist_tasks` and `checklist_doc_links` tables) with 20-second auto-sync and offline cache fallback.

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

For harnesses without native skills discovery, tell the agent: *"Read `skills/checklist/SKILL.md` and build a web checklist from this brief."*

## Quick CLI usage

```bash
# Build a standalone offline HTML checklist
python3 skills/checklist/scripts/build_checklist.py \
  --config project-config.json \
  --mode local \
  --out ./project-checklist.html

# Build a collaborative Cloudflare Pages + D1 project
python3 skills/checklist/scripts/build_checklist.py \
  --config project-config.json \
  --mode cloudflare \
  --out ./cloudflare-checklist/
```

See [skills/checklist/references/config-schema.md](skills/checklist/references/config-schema.md) for the full `project-config.json` schema and example.

## Test

```bash
bash test/test.sh
```

## Structure

```text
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
