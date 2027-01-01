#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
builder="$repo_dir/skills/checklist/scripts/build_checklist.py"
sample="$repo_dir/examples/sample-launch.json"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

pass=0
assert_ok() {
  pass=$((pass + 1))
  printf 'PASS [%d]: %s\n' "$pass" "$1"
}

# 1. Sample config passes --check
python3 "$builder" --config "$sample" --check | grep -q '^OK: q3-product-launch'
assert_ok "Sample launch config passes --check"

# 2. Sample config builds local HTML cleanly
python3 "$builder" --config "$sample" --mode local --out "$tmp_dir/sample.html" >/dev/null
test -f "$tmp_dir/sample.html"
grep -q 'const USE_CLOUD_API = false;' "$tmp_dir/sample.html"
assert_ok "Sample launch builds local HTML"

# 3. Indonesian language + XSS escape + multi-link test
cat > "$tmp_dir/id-project.json" <<'JSON'
{
  "project": {
    "slug": "rilis-proyek",
    "kicker": "Papan Mini PM",
    "title": "Checklist Rilis </script><script>alert(1)</script>",
    "subtitle": "Koordinasi tugas lintas tim.",
    "lang": "id",
    "deadlines": [
      { "label": "Batas Akhir", "iso": "2027-02-01T17:00:00Z" }
    ]
  },
  "owners": [
    { "id": "tim-a", "name": "Tim Produk", "shortName": "Produk", "priority": "P1" },
    { "id": "tim-b", "name": "Tim Operasional", "shortName": "Ops", "priority": "P2" }
  ],
  "categories": [
    { "id": "persiapan", "title": "Fase 1: Persiapan", "desc": "Verifikasi awal." }
  ],
  "items": [
    {
      "id": "D1",
      "code": "D1",
      "category": "persiapan",
      "title": "Verifikasi dokumen final",
      "urgency": "urgent",
      "tags": ["Persetujuan", "QA"],
      "links": [
        { "id": "tmpl", "label": "Template", "url": "https://example.com/template" },
        { "id": "guide", "label": "Panduan", "url": "https://example.com/guide" }
      ],
      "assignments": [
        { "ownerId": "tim-a", "action": "Finalisasi draf" },
        { "ownerId": "tim-b", "action": "Tinjau kepatuhan" }
      ]
    }
  ]
}
JSON

python3 "$builder" --config "$tmp_dir/id-project.json" --mode local --out "$tmp_dir/id.html" >/dev/null
if grep -qE '__PROJECT_CONFIG_JSON__|__USE_CLOUD_API__|__TITLE__|__LANG__' "$tmp_dir/id.html"; then
  echo "FAIL: unreplaced template placeholders found" >&2
  exit 1
fi
if grep -q '</script><script>alert(1)' "$tmp_dir/id.html"; then
  echo "FAIL: unescaped </script> inside HTML" >&2
  exit 1
fi
grep -q '<html lang="id">' "$tmp_dir/id.html"
grep -q 'Salin untuk WA' "$tmp_dir/id.html"
grep -q 'Papan Kanban' "$tmp_dir/id.html"
assert_ok "Indonesian config builds safely with i18n, Kanban labels, and </script> escaping"

# 4. Generated inline JS passes node --check
python3 - "$tmp_dir/id.html" "$tmp_dir/extracted.js" <<'PY'
import re, sys
html_text = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r"<script>\n(.*?)\n  </script>", html_text, re.S)
assert m, "No inline script found"
open(sys.argv[2], "w", encoding="utf-8").write(m.group(1))
PY
node --check "$tmp_dir/extracted.js"
assert_ok "Generated inline JavaScript passes node --check"

# 5. Cloudflare mode build
python3 "$builder" --config "$sample" --mode cloudflare --out "$tmp_dir/cf" --d1-name launch-db --d1-id test-id-123 >/dev/null
for f in public/index.html functions/api/[[path]].js schema.sql wrangler.toml package.json README-DEPLOY.md; do
  test -f "$tmp_dir/cf/$f"
done
grep -q 'const USE_CLOUD_API = true;' "$tmp_dir/cf/public/index.html"
grep -q 'id="tabKanban"' "$tmp_dir/cf/public/index.html"
grep -q 'status TEXT NOT NULL DEFAULT' "$tmp_dir/cf/schema.sql"
grep -q 'ALTER TABLE checklist_tasks ADD COLUMN status' "$tmp_dir/cf/functions/api/[[path]].js"
grep -q 'database_name = "launch-db"' "$tmp_dir/cf/wrangler.toml"
grep -q 'database_id = "test-id-123"' "$tmp_dir/cf/wrangler.toml"
assert_ok "Cloudflare mode generates complete Pages + D1 scaffold with Kanban status column"

# 6. Cloudflare Pages Function passes ESM syntax check
node --input-type=module --check < "$tmp_dir/cf/functions/api/[[path]].js"
assert_ok "Cloudflare Pages Function passes ESM syntax check"

# 7. --from-markdown imports Markdown checklist checkboxes with @Owner, [due:], #tag, URL, and Kanban statuses
cat > "$tmp_dir/tasks.md" <<'MD'
# Sprint Board

## Phase A: Build
- [ ] Ship API endpoint @Backend [due: Jan 20] #urgent #in-progress https://example.com/api
- [x] Write rollout guide @Docs [due: Jan 21] #release
MD

python3 "$builder" --from-markdown "$tmp_dir/tasks.md" --lang en --dump-config "$tmp_dir/from-md.json" --mode local --out "$tmp_dir/from-md.html" >/dev/null
test -f "$tmp_dir/from-md.json"
test -f "$tmp_dir/from-md.html"
grep -q '"slug": "tasks"' "$tmp_dir/from-md.json"
grep -q '"Backend"' "$tmp_dir/from-md.json"
grep -q '"urgency": "urgent"' "$tmp_dir/from-md.json"
grep -q '"status": "in_progress"' "$tmp_dir/from-md.json"
grep -q '"status": "done"' "$tmp_dir/from-md.json"
assert_ok "--from-markdown imports checkboxes with owners, due dates, tags, links, and Kanban statuses"

# 8. --from-markdown imports YAML frontmatter STATUS.md tasks with Kanban status mapping
cat > "$tmp_dir/STATUS.md" <<'MD'
---
project: demo-tracker
title: "Demo Tracker Project"
owner: lead
tasks:
  - id: T1
    title: "Draft architecture spec"
    status: done
  - id: T2
    title: "Resolve staging blocker"
    status: blocked
---
# Notes
MD

python3 "$builder" --from-markdown "$tmp_dir/STATUS.md" --lang id --dump-config "$tmp_dir/from-status.json" --check >/dev/null
grep -q '"slug": "demo-tracker"' "$tmp_dir/from-status.json"
grep -q '"Draft architecture spec"' "$tmp_dir/from-status.json"
grep -q '"urgency": "urgent"' "$tmp_dir/from-status.json"
grep -q '"status": "done"' "$tmp_dir/from-status.json"
grep -q '"status": "blocked"' "$tmp_dir/from-status.json"
assert_ok "--from-markdown imports YAML-frontmatter STATUS.md tasks with Kanban status mapping"

# 9. Reject broken owner reference
sed 's/"ownerId": "tim-b"/"ownerId": "missing_owner"/' "$tmp_dir/id-project.json" > "$tmp_dir/bad_owner.json"
if python3 "$builder" --config "$tmp_dir/bad_owner.json" --check 2>/dev/null; then
  echo "FAIL: expected validation failure for missing ownerId" >&2
  exit 1
fi
assert_ok "Validator rejects unknown ownerId"

# 10. Reject javascript: URL in links[]
sed 's|https://example.com/template|javascript:alert(1)|' "$tmp_dir/id-project.json" > "$tmp_dir/bad_url.json"
if python3 "$builder" --config "$tmp_dir/bad_url.json" --check 2>/dev/null; then
  echo "FAIL: expected validation failure for javascript: URL" >&2
  exit 1
fi
assert_ok "Validator rejects non-http(s) URL inside item.links[]"

# 11. Reject invalid slug
sed 's/"rilis-proyek"/"Invalid Slug!"/' "$tmp_dir/id-project.json" > "$tmp_dir/bad_slug.json"
if python3 "$builder" --config "$tmp_dir/bad_slug.json" --check 2>/dev/null; then
  echo "FAIL: expected validation failure for invalid slug" >&2
  exit 1
fi
assert_ok "Validator rejects non-kebab-case slug"

# 12. Custom Kanban columns validation (accept valid, reject unknown item status)
cat > "$tmp_dir/custom-kanban.json" <<'JSON'
{
  "project": {
    "slug": "custom-board",
    "title": "Custom Kanban Board",
    "lang": "en",
    "kanbanColumns": [
      { "id": "backlog", "label": "Backlog", "tone": "slate" },
      { "id": "review", "label": "In Review", "tone": "amber" },
      { "id": "shipped", "label": "Shipped", "tone": "green", "isDone": true }
    ]
  },
  "owners": [{ "id": "eng", "name": "Engineering" }],
  "categories": [{ "id": "core", "title": "Core" }],
  "items": [
    {
      "id": "K1",
      "category": "core",
      "title": "Review release checklist",
      "status": "review",
      "assignments": [{ "ownerId": "eng", "action": "Complete review", "status": "review" }]
    }
  ]
}
JSON

python3 "$builder" --config "$tmp_dir/custom-kanban.json" --mode local --out "$tmp_dir/custom-kanban.html" >/dev/null
grep -q '"In Review"' "$tmp_dir/custom-kanban.html"
assert_ok "Custom project.kanbanColumns builds cleanly"

sed 's/"status": "review"/"status": "nonexistent_col"/g' "$tmp_dir/custom-kanban.json" > "$tmp_dir/bad-status.json"
if python3 "$builder" --config "$tmp_dir/bad-status.json" --check 2>/dev/null; then
  echo "FAIL: expected validation failure for invalid Kanban status" >&2
  exit 1
fi
assert_ok "Validator rejects unknown Kanban column status"

# 14. SKILL.md documents Kanban board and adaptive humanizer pass
grep -q 'Kanban Board' "$repo_dir/skills/checklist/SKILL.md"
grep -q '/humanizer' "$repo_dir/skills/checklist/SKILL.md"
assert_ok "SKILL.md documents Kanban board and /humanizer natural-prose pass"

# 15. Public hygiene check (no hardcoded personal workspace paths or private project strings)
if grep -rnE 'WiraOS|/Users/|IURC|Kemdiktisaintek' "$repo_dir/skills" "$repo_dir/examples" "$repo_dir/README.md" "$repo_dir/install.sh"; then
  echo "FAIL: private workspace strings leaked into public skill files" >&2
  exit 1
fi
assert_ok "Public files contain zero private workspace strings"

printf '\nAll %d tests passed.\n' "$pass"
