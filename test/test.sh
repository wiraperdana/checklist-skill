#!/usr/bin/env bash
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
builder="$repo_dir/skills/checklist/scripts/build_checklist.py"
tmp_dir="$(mktemp -d)"
trap 'rm -rf "$tmp_dir"' EXIT

pass=0
assert_ok() {
  pass=$((pass + 1))
  printf 'PASS [%d]: %s\n' "$pass" "$1"
}

cat > "$tmp_dir/valid.json" <<'JSON'
{
  "project": {
    "slug": "alpha-launch",
    "kicker": "Mini PM Board",
    "title": "Alpha Launch Checklist </script><script>alert(1)</script>",
    "subtitle": "Coordinate launch deliverables across teams.",
    "lang": "en",
    "deadlineIso": "2027-01-15T12:00:00Z",
    "referenceLinks": [
      { "label": "Spec", "url": "https://example.com/spec" }
    ]
  },
  "owners": [
    { "id": "eng", "name": "Engineering", "shortName": "Eng", "priority": "P1", "priorityLabel": "Critical" },
    { "id": "ops", "name": "Operations", "shortName": "Ops", "priority": "P2" }
  ],
  "categories": [
    { "id": "prep", "title": "Phase 1: Preparation", "desc": "Pre-flight tasks." }
  ],
  "items": [
    {
      "id": "T1",
      "code": "T1",
      "category": "prep",
      "title": "Verify staging build",
      "urgency": "urgent",
      "deadline": "Jan 10, 2027",
      "defaultLink": "https://example.com/runbook",
      "defaultLinkLabel": "Runbook",
      "assignments": [
        { "ownerId": "eng", "action": "Run smoke tests" },
        { "ownerId": "ops", "action": "Confirm monitoring alerts" }
      ]
    }
  ],
  "timelines": [
    {
      "title": "Launch Sprint",
      "rows": [
        { "label": "Staging QA", "owner": "Eng", "window": "Week 1", "startPct": 0, "widthPct": 50, "tag": "W1", "tone": "navy" }
      ]
    }
  ]
}
JSON

# 1. Local mode build
python3 "$builder" --config "$tmp_dir/valid.json" --mode local --out "$tmp_dir/local.html" >/dev/null
test -f "$tmp_dir/local.html"
assert_ok "Local mode generates single HTML file"

# 2. No unreplaced template placeholders
if grep -qE '__PROJECT_CONFIG_JSON__|__USE_CLOUD_API__|__TITLE__|__LANG__' "$tmp_dir/local.html"; then
  echo "FAIL: unreplaced template placeholders found" >&2
  exit 1
fi
assert_ok "No unreplaced placeholders in local HTML"

# 3. Embedded JSON escapes </script> cleanly and USE_CLOUD_API is false
grep -q 'const USE_CLOUD_API = false;' "$tmp_dir/local.html"
if grep -q '</script><script>alert(1)' "$tmp_dir/local.html"; then
  echo "FAIL: unescaped </script> inside HTML" >&2
  exit 1
fi
assert_ok "Local HTML escapes </script> and sets USE_CLOUD_API=false"

# 4. Embedded JS parses cleanly with node --check
python3 - "$tmp_dir/local.html" "$tmp_dir/extracted.js" <<'PY'
import re, sys
html_text = open(sys.argv[1], encoding="utf-8").read()
m = re.search(r"<script>\n(.*?)\n  </script>", html_text, re.S)
assert m, "No inline script found"
open(sys.argv[2], "w", encoding="utf-8").write(m.group(1))
PY
node --check "$tmp_dir/extracted.js"
assert_ok "Generated inline JavaScript passes node --check"

# 5. Cloudflare mode build
python3 "$builder" --config "$tmp_dir/valid.json" --mode cloudflare --out "$tmp_dir/cf" --d1-name alpha-db --d1-id test-id-123 >/dev/null
for f in public/index.html functions/api/[[path]].js schema.sql wrangler.toml package.json README-DEPLOY.md; do
  test -f "$tmp_dir/cf/$f"
done
grep -q 'const USE_CLOUD_API = true;' "$tmp_dir/cf/public/index.html"
grep -q 'database_name = "alpha-db"' "$tmp_dir/cf/wrangler.toml"
grep -q 'database_id = "test-id-123"' "$tmp_dir/cf/wrangler.toml"
assert_ok "Cloudflare mode generates complete Pages + D1 scaffold"

# 6. Cloudflare Pages Function JS parses cleanly (ESM syntax check)
node --input-type=module --check < "$tmp_dir/cf/functions/api/[[path]].js"
assert_ok "Cloudflare Pages Function passes ESM syntax check"

# 7. Reject broken owner reference
sed 's/"ownerId": "ops"/"ownerId": "missing_owner"/' "$tmp_dir/valid.json" > "$tmp_dir/bad_owner.json"
if python3 "$builder" --config "$tmp_dir/bad_owner.json" --mode local --out "$tmp_dir/fail1.html" 2>/dev/null; then
  echo "FAIL: expected validation failure for missing ownerId" >&2
  exit 1
fi
assert_ok "Validator rejects unknown ownerId"

# 8. Reject javascript: URL
sed 's|https://example.com/runbook|javascript:alert(1)|' "$tmp_dir/valid.json" > "$tmp_dir/bad_url.json"
if python3 "$builder" --config "$tmp_dir/bad_url.json" --mode local --out "$tmp_dir/fail2.html" 2>/dev/null; then
  echo "FAIL: expected validation failure for javascript: URL" >&2
  exit 1
fi
assert_ok "Validator rejects non-http(s) URL"

# 9. Reject invalid slug
sed 's/"alpha-launch"/"Invalid Slug!"/' "$tmp_dir/valid.json" > "$tmp_dir/bad_slug.json"
if python3 "$builder" --config "$tmp_dir/bad_slug.json" --mode local --out "$tmp_dir/fail3.html" 2>/dev/null; then
  echo "FAIL: expected validation failure for invalid slug" >&2
  exit 1
fi
assert_ok "Validator rejects non-kebab-case slug"

# 10. Public hygiene check (no hardcoded personal workspace paths or private project strings)
if grep -rnE 'WiraOS|/Users/|IURC|Kemdiktisaintek' "$repo_dir/skills" "$repo_dir/README.md" "$repo_dir/install.sh"; then
  echo "FAIL: private workspace strings leaked into public skill files" >&2
  exit 1
fi
assert_ok "Public files contain zero private workspace strings"

printf '\nAll %d tests passed.\n' "$pass"
