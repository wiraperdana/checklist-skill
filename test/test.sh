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
if grep -qE '__PROJECT_CONFIG_JSON__|__USE_CLOUD_API__|__AUTH_MODE__|__TITLE__|__LANG__' "$tmp_dir/id.html"; then
  echo "FAIL: unreplaced template placeholders found" >&2
  exit 1
fi
if grep -q '</script><script>alert(1)' "$tmp_dir/id.html"; then
  echo "FAIL: unescaped </script> inside HTML" >&2
  exit 1
fi
grep -q '<html lang="id">' "$tmp_dir/id.html"
grep -q 'Salin untuk WA' "$tmp_dir/id.html"
grep -q 'tabKanban: "Kanban"' "$tmp_dir/id.html"
grep -q 'Tabel / Grid' "$tmp_dir/id.html"
grep -q 'Layar Penuh' "$tmp_dir/id.html"
grep -q 'Ekspor XLSX' "$tmp_dir/id.html"
grep -q 'id="rowDetailModal"' "$tmp_dir/id.html"
grep -q 'id="cellTooltip"' "$tmp_dir/id.html"
grep -q 'toggle-fullscreen' "$tmp_dir/id.html"
assert_ok "Indonesian config builds safely with i18n, Kanban, Table/Grid detail modal, hover tooltip, XLSX export, and </script> escaping"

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
for f in public/index.html functions/api/[[path]].js functions/api/_config.js schema.sql wrangler.toml deploy.sh package.json README-DEPLOY.md; do
  test -f "$tmp_dir/cf/$f"
done
test -x "$tmp_dir/cf/deploy.sh"
bash -n "$tmp_dir/cf/deploy.sh"
(cd "$tmp_dir/cf" && ./deploy.sh --dry-run | grep -q 'wrangler pages deploy public')
grep -q 'const USE_CLOUD_API = true;' "$tmp_dir/cf/public/index.html"
grep -q 'const AUTH_MODE = "none";' "$tmp_dir/cf/public/index.html"
grep -q 'id="tabKanban"' "$tmp_dir/cf/public/index.html"
grep -q 'id="tabTable"' "$tmp_dir/cf/public/index.html"
grep -q 'status TEXT NOT NULL DEFAULT' "$tmp_dir/cf/schema.sql"
grep -q 'fields_json TEXT NOT NULL DEFAULT' "$tmp_dir/cf/schema.sql"
grep -q 'checklist_meta' "$tmp_dir/cf/schema.sql"
grep -q 'checklist_sessions' "$tmp_dir/cf/schema.sql"
grep -q 'ALTER TABLE checklist_tasks ADD COLUMN status' "$tmp_dir/cf/functions/api/[[path]].js"
grep -q 'ALTER TABLE checklist_tasks ADD COLUMN fields_json' "$tmp_dir/cf/functions/api/[[path]].js"
grep -q '"/api/meta"' "$tmp_dir/cf/functions/api/[[path]].js"
grep -q 'database_name = "launch-db"' "$tmp_dir/cf/wrangler.toml"
grep -q 'database_id = "test-id-123"' "$tmp_dir/cf/wrangler.toml"
assert_ok "Cloudflare mode generates complete Pages + D1 scaffold with Kanban status, OTP tables, and deploy.sh"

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

# 14. Reject --private / --auth with --mode local
if python3 "$builder" --config "$sample" --mode local --private --out "$tmp_dir/bad-local.html" 2>/dev/null; then
  echo "FAIL: expected error when combining --mode local with --private" >&2
  exit 1
fi
assert_ok "Builder rejects --private on --mode local"

# 15. Private Cloudflare mode hides project items from public/index.html
python3 "$builder" --config "$sample" --mode cloudflare --private --out "$tmp_dir/cf-priv" >/dev/null
grep -q 'const AUTH_MODE = "otp";' "$tmp_dir/cf-priv/public/index.html"
if grep -q 'Production readiness & rollback drill' "$tmp_dir/cf-priv/public/index.html"; then
  echo "FAIL: sensitive item leaked into static public/index.html in private mode" >&2
  exit 1
fi
grep -q 'Production readiness & rollback drill' "$tmp_dir/cf-priv/functions/api/_config.js"
assert_ok "Private Cloudflare build keeps project items off static HTML and inside server _config.js"

# 16. Private Node.js + Docker mode build and syntax checks
python3 "$builder" --config "$sample" --mode node --private --out "$tmp_dir/node-priv" >/dev/null
for f in public/index.html config/project-config.json server.mjs Dockerfile .env.example package.json README-DEPLOY.md; do
  test -f "$tmp_dir/node-priv/$f"
done
node --check "$tmp_dir/node-priv/server.mjs"
if grep -q 'Production readiness & rollback drill' "$tmp_dir/node-priv/public/index.html"; then
  echo "FAIL: sensitive item leaked into static public/index.html in Node private mode" >&2
  exit 1
fi
assert_ok "Private Node.js + Docker build generates valid server bundle without leaking items into HTML"

# 17. Live Node.js private server integration test (401 gate, Email OTP, TOTP, Kanban save, Logout)
node - "$tmp_dir/node-priv" <<'NODE'
const { spawn } = require("node:child_process");
const crypto = require("node:crypto");
const path = require("node:path");

function base32ToBuffer(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0, value = 0;
  const bytes = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function makeTotp(secret) {
  const key = base32ToBuffer(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const sig = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode = ((sig[offset] & 0x7f) << 24) | ((sig[offset + 1] & 0xff) << 16) | ((sig[offset + 2] & 0xff) << 8) | (sig[offset + 3] & 0xff);
  return String(binCode % 1000000).padStart(6, "0");
}

(async () => {
  const dir = process.argv[2];
  const totpSecret = "JBSWY3DPEHPK3PXP";
  const child = spawn(process.execPath, [path.join(dir, "server.mjs")], {
    cwd: dir,
    env: {
      ...process.env,
      HOST: "127.0.0.1",
      PORT: "0",
      DATA_DIR: path.join(dir, "data"),
      SESSION_SECRET: "unit-test-secret",
      ALLOWED_EMAILS: "alice@example.com, @trusted.org",
      TOTP_SECRET: totpSecret,
      OTP_DEV_LOG: "1"
    }
  });

  let stderrBuf = "";
  let baseUrl = "";
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server startup timed out")), 5000);
    child.stdout.on("data", chunk => {
      const text = chunk.toString();
      const m = text.match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        baseUrl = `http://127.0.0.1:${m[1]}`;
        resolve();
      }
    });
    child.stderr.on("data", chunk => { stderrBuf += chunk.toString(); });
    child.on("exit", code => reject(new Error(`Server exited early (${code}): ${stderrBuf}`)));
  });

  try {
    await ready;

    // Health check
    const health = await fetch(`${baseUrl}/healthz`);
    if (health.status !== 200) throw new Error("Expected 200 from /healthz");

    // Unauthenticated /api/state must fail closed (401)
    const unauth = await fetch(`${baseUrl}/api/state`);
    if (unauth.status !== 401) throw new Error(`Expected 401 unauth state, got ${unauth.status}`);

    // Unauthorized email must be rejected (403)
    const badEmail = await fetch(`${baseUrl}/api/auth/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "intruder@evil.com" })
    });
    if (badEmail.status !== 403) throw new Error(`Expected 403 for unauthorized email, got ${badEmail.status}`);

    // Authorized email receives OTP via dev log
    const reqOtp = await fetch(`${baseUrl}/api/auth/request-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com" })
    });
    if (reqOtp.status !== 200) throw new Error(`Expected 200 for request-otp, got ${reqOtp.status}`);

    const otpMatch = stderrBuf.match(/\[OTP_DEV_LOG\] email=alice@example\.com code=(\d{6})/);
    if (!otpMatch) throw new Error("Did not capture dev OTP code from stderr");
    const otpCode = otpMatch[1];

    // Wrong OTP must fail (401)
    const wrongCode = otpCode === "000000" ? "111111" : "000000";
    const badVerify = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", code: wrongCode })
    });
    if (badVerify.status !== 401) throw new Error(`Expected 401 for wrong OTP, got ${badVerify.status}`);

    // Correct OTP sets HttpOnly session cookie
    const okVerify = await fetch(`${baseUrl}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "alice@example.com", code: otpCode })
    });
    if (okVerify.status !== 200) throw new Error(`Expected 200 for valid OTP, got ${okVerify.status}`);
    const setCookie = okVerify.headers.get("set-cookie") || "";
    if (!setCookie.includes("HttpOnly") || !setCookie.includes("chk_session_")) {
      throw new Error(`Expected HttpOnly session cookie, got: ${setCookie}`);
    }
    const cookiePair = setCookie.split(";")[0];

    // Authenticated /api/state returns full config and records
    const authedState = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookiePair } });
    if (authedState.status !== 200) throw new Error(`Expected 200 authed state, got ${authedState.status}`);
    const stateJson = await authedState.json();
    if (!stateJson.config || !Array.isArray(stateJson.config.items) || stateJson.config.items.length < 1) {
      throw new Error("Expected server-side config.items after auth");
    }
    if (stateJson.userEmail !== "alice@example.com") {
      throw new Error(`Unexpected userEmail: ${stateJson.userEmail}`);
    }

    // Update task status (Kanban) + custom numeric fields and verify persistence
    const putTask = await fetch(`${baseUrl}/api/task`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({
        taskKey: "R2__ops__0",
        status: "in_progress",
        done: false,
        note: "Reviewing clause 4",
        fields: { est_hours: 12, budget_usd: 3000 }
      })
    });
    if (putTask.status !== 200) throw new Error(`Expected 200 on PUT /api/task, got ${putTask.status}`);

    // Save custom column + custom row via /api/meta
    const putColMeta = await fetch(`${baseUrl}/api/meta`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({
        metaKey: "custom_columns",
        value: [{ id: "risk_score", label: "Risk Score", type: "number" }]
      })
    });
    if (putColMeta.status !== 200) throw new Error(`Expected 200 on PUT /api/meta, got ${putColMeta.status}`);

    const afterPut = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookiePair } })).json();
    if (afterPut.records["R2__ops__0"]?.status !== "in_progress") {
      throw new Error("Kanban status update did not persist");
    }
    if (afterPut.records["R2__ops__0"]?.fields?.budget_usd !== 3000) {
      throw new Error("Custom numeric field update did not persist");
    }
    if (!Array.isArray(afterPut.meta?.custom_columns) || afterPut.meta.custom_columns[0]?.id !== "risk_score") {
      throw new Error("Custom column meta did not persist");
    }

    // Only custom rows can be deleted
    const del = (taskKey) => fetch(`${baseUrl}/api/task`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({ taskKey })
    });
    if ((await del("R2__ops__0")).status !== 400) throw new Error("Config rows must not be deletable");
    await fetch(`${baseUrl}/api/task`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", Cookie: cookiePair },
      body: JSON.stringify({ taskKey: "custom_x1__ops__0", note: "temporary" })
    });
    if ((await del("custom_x1__ops__0")).status !== 200) throw new Error("Custom row delete failed");
    const afterDel = await (await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookiePair } })).json();
    if (afterDel.records["custom_x1__ops__0"] || !afterDel.records["R2__ops__0"]) throw new Error("Wrong record deleted");

    // Logout revokes session cookie
    const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, { method: "POST", headers: { Cookie: cookiePair } });
    if (logoutRes.status !== 200) throw new Error("Expected 200 on logout");
    const afterLogout = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: cookiePair } });
    if (afterLogout.status !== 401) throw new Error(`Expected 401 after logout, got ${afterLogout.status}`);

    // Fallback Authenticator TOTP login works
    const totpRes = await fetch(`${baseUrl}/api/auth/verify-totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "bob@trusted.org", code: makeTotp(totpSecret) })
    });
    if (totpRes.status !== 200) throw new Error(`Expected 200 for valid TOTP, got ${totpRes.status}`);
    const totpCookie = (totpRes.headers.get("set-cookie") || "").split(";")[0];
    const totpState = await fetch(`${baseUrl}/api/state`, { headers: { Cookie: totpCookie } });
    if (totpState.status !== 200) throw new Error("Expected 200 from /api/state using TOTP session");

    // TOTP needs an allowlisted email, and every 5th wrong code locks it, even for parallel guesses
    const tryTotp = (body) => fetch(`${baseUrl}/api/auth/verify-totp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    }).then(r => r.status);
    if (await tryTotp({ code: makeTotp(totpSecret) }) !== 403) throw new Error("TOTP without email must be rejected");
    if (await tryTotp({ email: "intruder@evil.com", code: makeTotp(totpSecret) }) !== 403) throw new Error("TOTP with unknown email must be rejected");
    const wrongTotp = String((Number(makeTotp(totpSecret)) + 7) % 1000000).padStart(6, "0");
    const guesses = await Promise.all(Array.from({ length: 12 }, () => tryTotp({ email: "bob@trusted.org", code: wrongTotp })));
    if (guesses.filter(x => x === 401).length !== 5 || guesses.filter(x => x === 429).length !== 7) {
      throw new Error(`Expected 5 checked and 7 locked TOTP guesses, got ${guesses}`);
    }
    if (await tryTotp({ email: "bob@trusted.org", code: makeTotp(totpSecret) }) !== 429) throw new Error("TOTP must stay locked");
  } finally {
    child.kill("SIGTERM");
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
NODE
assert_ok "Live Node.js private server passes end-to-end OTP, TOTP, HttpOnly session, Kanban persistence, and logout checks"

# 18. Reject invalid tableColumns type in config validator
cat > "$tmp_dir/bad-tcol.json" <<'JSON'
{
  "project": {
    "slug": "bad-tcol",
    "title": "Bad Table Col",
    "tableColumns": [{ "id": "cost", "label": "Cost", "type": "invalid_type" }]
  },
  "owners": [{ "id": "a", "name": "A" }],
  "categories": [{ "id": "c", "title": "C" }],
  "items": [{ "id": "I1", "category": "c", "title": "Task", "assignments": [{ "ownerId": "a", "action": "Do" }] }]
}
JSON
if python3 "$builder" --config "$tmp_dir/bad-tcol.json" --check 2>/dev/null; then
  echo "FAIL: expected validation failure for invalid tableColumns type" >&2
  exit 1
fi
assert_ok "Validator rejects unsupported project.tableColumns type"

# 19. Unit check on Table/Grid computeAggregate math (sum, avg, median, min, max, range, mode, pct_checked, overdue)
node - "$tmp_dir/sample.html" <<'NODE'
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(process.argv[2], "utf-8");
const m = html.match(/function formatNumericValue[\s\S]*?function isColumnFilterActive/);
if (!m) throw new Error("Could not extract aggregate functions from generated HTML");
const snippet = m[0].replace(/function isColumnFilterActive$/, "");

const sandbox = {
  T: { complete: "Complete", filterOpen: "Pending" },
  getCellValue: (row, col) => row[col.id],
  formatCellDisplay: (v) => String(v || "")
};
vm.runInNewContext(
  `${snippet}\nthis.computeAggregate = computeAggregate;`,
  sandbox
);
const agg = sandbox.computeAggregate;

const numCol = { id: "hours", type: "number" };
const rows = [
  { hours: 2, done: true, status: "Done", due: "2020-01-01", rec: { done: true } },
  { hours: 10, done: false, status: "Blocked", due: "2020-01-02", rec: { done: false } },
  { hours: 4, done: false, status: "Blocked", due: "2029-12-31", rec: { done: false } },
  { hours: 100, done: true, status: "Done", due: "", rec: { done: true } }
];
if (agg(rows, numCol, "sum") !== "116") throw new Error("Bad sum: " + agg(rows, numCol, "sum"));
if (agg(rows, numCol, "avg") !== "29") throw new Error("Bad avg: " + agg(rows, numCol, "avg"));
if (agg(rows, numCol, "median") !== "7") throw new Error("Bad even median: " + agg(rows, numCol, "median"));
if (agg(rows.slice(0, 3), numCol, "median") !== "4") throw new Error("Bad odd median");
if (agg(rows, numCol, "min") !== "2") throw new Error("Bad min");
if (agg(rows, numCol, "max") !== "100") throw new Error("Bad max");
if (agg(rows, numCol, "range") !== "98") throw new Error("Bad range");

const boolCol = { id: "done", type: "boolean" };
if (agg(rows, boolCol, "pct_checked") !== "50%") throw new Error("Bad pct_checked");

const selCol = { id: "status", type: "select" };
if (agg(rows, selCol, "unique") !== "2") throw new Error("Bad unique");
if (!agg(rows, selCol, "mode").includes("(2)")) throw new Error("Bad mode: " + agg(rows, selCol, "mode"));

const dateCol = { id: "due", type: "date" };
if (agg(rows, dateCol, "overdue") !== "1") throw new Error("Bad overdue: " + agg(rows, dateCol, "overdue"));
if (agg(rows, dateCol, "earliest") !== "2020-01-01") throw new Error("Bad earliest");
if (agg(rows, dateCol, "latest") !== "2029-12-31") throw new Error("Bad latest");
NODE
assert_ok "Table/Grid computeAggregate passes unit tests for sum, avg, median, min, max, range, mode, pct_checked, and overdue"

# 20. Pure-JS XLSX generator produces valid ZIP + OOXML workbook with live formulas
node - "$tmp_dir/sample.html" "$tmp_dir/out.xlsx" <<'NODE'
const fs = require("node:fs");
const vm = require("node:vm");
const html = fs.readFileSync(process.argv[2], "utf-8");
const m = html.match(/function formatNumericValue[\s\S]*?function exportTableXlsx/);
if (!m) throw new Error("Could not extract XLSX builder from generated HTML");
const snippet = m[0].replace(/function exportTableXlsx$/, "");

const sandbox = {
  CONFIG: { project: { title: "Launch Table" } },
  state: { tableAggs: { hours: "sum", cost: "median" } },
  T: { complete: "Complete", filterOpen: "Pending" },
  TextEncoder,
  Uint8Array,
  DataView,
  getCellValue: (row, col) => row[col.id],
  formatCellDisplay: (v) => String(v || "")
};
vm.runInNewContext(
  `${snippet}\nthis.buildTableXlsxBytes = buildTableXlsxBytes;`,
  sandbox
);

const cols = [
  { id: "code", label: "Code", type: "text" },
  { id: "title", label: "Deliverable", type: "text" },
  { id: "hours", label: "Hours", type: "number" },
  { id: "cost", label: "Cost", type: "currency", currency: "USD" }
];
const rows = [
  { code: "R1", title: "Migration & Rollback <Drill>", hours: 8, cost: 1200, rec: { done: true } },
  { code: "R2", title: "Privacy Sign-off", hours: 5, cost: 2500, rec: { done: false } },
  { code: "M1", title: "Customer Email", hours: 4, cost: 800, rec: { done: false } }
];
const bytes = sandbox.buildTableXlsxBytes(rows, cols);
fs.writeFileSync(process.argv[3], Buffer.from(bytes));
NODE

python3 - "$tmp_dir/out.xlsx" <<'PY'
import sys, zipfile
import xml.etree.ElementTree as ET

with zipfile.ZipFile(sys.argv[1], "r") as zf:
    bad = zf.testzip()
    assert bad is None, f"Corrupted ZIP entry: {bad}"
    names = set(zf.namelist())
    for req in [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/styles.xml",
        "xl/worksheets/sheet1.xml",
    ]:
        assert req in names, f"Missing {req}"
        ET.fromstring(zf.read(req))
    sheet = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
    assert "Migration &amp; Rollback &lt;Drill&gt;" in sheet, "XML escaping failed"
    assert "<f>SUM(C2:C4)</f><v>17</v>" in sheet, "Expected SUM formula in XLSX"
    assert "<f>MEDIAN(D2:D4)</f><v>1200</v>" in sheet, "Expected MEDIAN formula in XLSX"
PY
assert_ok "Pure-JS XLSX export builds valid OOXML ZIP with XML escaping and live SUM/MEDIAN formulas"

# 21. Table edits reach every tab, keys stay stable, and only custom rows or columns can be deleted
node - "$tmp_dir/id.html" <<'NODE'
const fs = require("node:fs");
const vm = require("node:vm");
const js = fs.readFileSync(process.argv[2], "utf-8").match(/<script>\n([\s\S]*?)\n  <\/script>/)[1].replace(/\n    init\(\);\s*$/, "\n");
const el = () => new Proxy(function () {}, {
  get: (t, k) => k === "classList" ? { add() {}, remove() {}, toggle() {} } : k === "isConnected" ? false : k in t ? t[k] : (k === "value" ? "" : el()),
  set: (t, k, v) => { t[k] = v; return true; },
  apply: () => el()
});
const nodes = {};
const ctx = vm.createContext({
  console, setTimeout, clearTimeout, setInterval() {}, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  document: { getElementById: id => (nodes[id] ||= el()), querySelector: () => null, querySelectorAll: () => [], activeElement: null }
});
vm.runInContext(js + `
  render = () => {}; renderFilterChips = () => {};
  globalThis.run = async (assert) => {
    const k0 = makeTaskKey("D1", "tim-a", 0), k1 = makeTaskKey("D1", "tim-b", 1);
    commitGridCell(k0, "title", "Judul baru");
    commitGridCell(k0, "ownerId", "tim-b");
    commitGridCell(k0, "title", "   ");
    const item = getEffectiveItems()[0];
    assert(item.title === "Judul baru", "title edit reaches the item");
    assert(state.records[k1].fields.title === "Judul baru", "title edit reaches sibling tasks");
    assert(item.assignments[0].ownerId === "tim-b", "owner edit reaches the item");
    assert(getAllTasks().map(t => t.key).join() === [k0, k1].join(), "task keys survive reassignment");
    assert(CONFIG.items[0].title === "Verifikasi dokumen final", "config stays untouched");

    state.meta = {
      custom_columns: [{ id: "c_cost", label: "Cost", type: "number" }],
      custom_items: [{ id: "custom_a", code: "D3", category: "persiapan", title: "Extra", assignments: [{ ownerId: "tim-a", action: "Extra" }] }]
    };
    assert(nextRowCode() !== "D3", "new code skips codes in use");
    await saveTask("custom_a__tim-a__0", { fields: { c_cost: 5 } });
    const answer = async (job, ok) => { const p = job(); askConfirm.cancel ? (ok ? document.getElementById("btnConfirmOk").onclick() : askConfirm.cancel()) : 0; return p; };
    assert(await answer(() => deleteCustomRow("D1"), true) === false && getEffectiveItems().length === 2, "config rows cannot be deleted");
    assert(await answer(() => deleteCustomColumn("c_cost"), false) === false && state.meta.custom_columns.length === 1, "cancel keeps the column");
    assert(await answer(() => deleteCustomColumn("c_cost"), true) === true, "column deleted");
    assert(state.meta.custom_columns.length === 0 && state.records["custom_a__tim-a__0"].fields.c_cost === undefined, "column values deleted");
    assert(await answer(() => deleteCustomRow("custom_a"), true) === true, "row deleted");
    assert(getEffectiveItems().length === 1 && !state.records["custom_a__tim-a__0"], "row record deleted");

    await importState({ records: { [k0]: { done: true } }, links: { D1__tmpl: { url: "javascript:alert(1)" }, D1__guide: { url: "https://example.com/x" } } });
    assert(!state.links.D1__tmpl && state.links.D1__guide, "import drops unsafe links");
  };
`, ctx);
ctx.run((ok, name) => { if (!ok) throw new Error("FAIL: " + name); }).catch(err => { console.error(err); process.exit(1); });
NODE
assert_ok "Table edits apply to every view, keys stay stable, custom rows and columns can be deleted, and imports drop unsafe links"

# 22. Private Cloudflare builds ship privacy headers, a pinned compatibility date, and a production deploy
grep -q 'X-Robots-Tag: noindex' "$tmp_dir/cf-priv/public/_headers"
test ! -f "$tmp_dir/cf/public/_headers"
grep -q 'compatibility_date = "2026-12-01"' "$tmp_dir/cf-priv/wrangler.toml"
grep -q -- '--branch main --commit-dirty=true' "$tmp_dir/cf-priv/deploy.sh"
grep -q "email = 'totp-lock'" "$tmp_dir/cf-priv/functions/api/[[path]].js"
if grep -q 'rawIdentity' "$tmp_dir/cf-priv/functions/api/[[path]].js" "$tmp_dir/node-priv/server.mjs"; then
  echo "FAIL: TOTP login must use an allowlisted email as identity" >&2
  exit 1
fi
assert_ok "Private builds ship privacy headers, TOTP lockout, and a production deploy command"

# 23. Both languages define the same labels
node - "$tmp_dir/id.html" <<'NODE'
const js = require("node:fs").readFileSync(process.argv[2], "utf-8");
const map = new Function(js.match(/const I18N_MAP = \{[\s\S]*?\n    \};/)[0] + "return I18N_MAP;")();
const only = (a, b) => Object.keys(a).filter(k => !(k in b) && k !== "serverErrors");
const diff = [...only(map.en, map.id), ...only(map.id, map.en)];
if (diff.length) throw new Error("Labels missing in one language: " + diff);
const used = new Set([...js.matchAll(/\bT\.([a-zA-Z]+)/g)].map(m => m[1]));
const missing = [...used].filter(k => !(k in map.en) && k !== "serverErrors");
if (missing.length) throw new Error("Labels used but not defined: " + missing);
NODE
assert_ok "English and Indonesian labels match"

# 24. SKILL.md documents Table/Grid, Kanban, private OTP/TOTP, Node hosting, and adaptive humanizer pass
grep -q 'Kanban' "$repo_dir/skills/checklist/SKILL.md"
grep -q 'Table / Grid' "$repo_dir/skills/checklist/SKILL.md"
grep -q '.xlsx' "$repo_dir/skills/checklist/SKILL.md"
grep -q '/humanizer' "$repo_dir/skills/checklist/SKILL.md"
grep -q -- '--private' "$repo_dir/skills/checklist/SKILL.md"
grep -q -- '--mode node' "$repo_dir/skills/checklist/SKILL.md"
assert_ok "SKILL.md documents Table/Grid XLSX export, Kanban, private OTP/TOTP, Node hosting, and /humanizer pass"

# 25. Public hygiene check (no hardcoded personal workspace paths or private project strings)
if grep -rnE 'WiraOS|/Users/|IURC|Kemdiktisaintek' "$repo_dir/skills" "$repo_dir/examples" "$repo_dir/README.md" "$repo_dir/install.sh"; then
  echo "FAIL: private workspace strings leaked into public skill files" >&2
  exit 1
fi
assert_ok "Public files contain zero private workspace strings"

printf '\nAll %d tests passed.\n' "$pass"
