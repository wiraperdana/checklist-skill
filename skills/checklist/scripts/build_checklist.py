#!/usr/bin/env python3
"""Build a standalone HTML or Cloudflare Pages + D1 collaborative checklist app."""

from __future__ import annotations

import argparse
import html
import json
import re
import shutil
import sys
from pathlib import Path

SKILL_ROOT = Path(__file__).resolve().parent.parent
TEMPLATES_DIR = SKILL_ROOT / "templates"
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")
KANBAN_COL_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,31}$")
DEFAULT_KANBAN_IDS = ("todo", "in_progress", "blocked", "done")
VALID_KANBAN_TONES = {"", "slate", "navy", "teal", "amber", "rose", "green"}
VALID_TABLE_COL_TYPES = {"text", "number", "currency", "percent", "date", "select"}


# Fixed on purpose: Cloudflare and local workerd reject dates newer than their own release.
COMPAT_DATE = "2026-12-01"


def map_status_to_kanban(raw_status: str) -> str:
    s = str(raw_status or "").strip().lower().replace("-", "_").replace(" ", "_")
    if s in ("done", "complete", "completed", "closed"):
        return "done"
    if s in ("blocked", "waiting", "on_hold", "blocker"):
        return "blocked"
    if s in ("in_progress", "doing", "active", "wip", "review"):
        return "in_progress"
    return "todo"


def slugify(text: str, fallback: str = "project-checklist") -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    cleaned = cleaned[:62].strip("-")
    return cleaned if len(cleaned) >= 2 else fallback


def validate_url(url: str, label: str) -> None:
    if url and not (url.startswith("https://") or url.startswith("http://")):
        raise ValueError(f"{label} must start with https:// or http:// (got: {url!r})")


def validate_config(cfg: dict) -> None:
    if not isinstance(cfg, dict):
        raise ValueError("Config root must be a JSON object.")

    project = cfg.get("project")
    if not isinstance(project, dict):
        raise ValueError("Missing 'project' object.")

    slug = str(project.get("slug", "")).strip()
    if not SLUG_RE.match(slug):
        raise ValueError(
            "project.slug must be lowercase kebab-case (2-63 chars, a-z, 0-9, '-')."
        )
    if not str(project.get("title", "")).strip():
        raise ValueError("project.title is required.")

    for idx, ref in enumerate(project.get("referenceLinks", [])):
        validate_url(str(ref.get("url", "")), f"project.referenceLinks[{idx}].url")

    for idx, dl in enumerate(project.get("deadlines", [])):
        if not isinstance(dl, dict) or not str(dl.get("iso", "")).strip():
            raise ValueError(f"project.deadlines[{idx}].iso is required.")

    kanban_columns = project.get("kanbanColumns")
    valid_kanban_ids = set(DEFAULT_KANBAN_IDS)
    if kanban_columns is not None:
        if not isinstance(kanban_columns, list) or not kanban_columns:
            raise ValueError("project.kanbanColumns must be a non-empty list when provided.")
        valid_kanban_ids = set()
        for idx, col in enumerate(kanban_columns):
            if not isinstance(col, dict):
                raise ValueError(f"project.kanbanColumns[{idx}] must be an object.")
            col_id = str(col.get("id", "")).strip()
            if not KANBAN_COL_RE.match(col_id) or col_id in valid_kanban_ids:
                raise ValueError(
                    f"project.kanbanColumns[{idx}].id must be a unique slug (a-z, 0-9, '-', '_')."
                )
            if not str(col.get("label", "")).strip():
                raise ValueError(f"project.kanbanColumns[{idx}].label is required.")
            tone = str(col.get("tone", "")).strip()
            if tone not in VALID_KANBAN_TONES:
                raise ValueError(
                    f"project.kanbanColumns[{idx}].tone {tone!r} is not supported."
                )
            valid_kanban_ids.add(col_id)

    table_columns = project.get("tableColumns")
    if table_columns is not None:
        if not isinstance(table_columns, list):
            raise ValueError("project.tableColumns must be a list when provided.")
        seen_tcols = set()
        for idx, col in enumerate(table_columns):
            if not isinstance(col, dict):
                raise ValueError(f"project.tableColumns[{idx}] must be an object.")
            col_id = str(col.get("id", "")).strip()
            if not KANBAN_COL_RE.match(col_id) or col_id in seen_tcols:
                raise ValueError(
                    f"project.tableColumns[{idx}].id must be a unique slug (a-z, 0-9, '-', '_')."
                )
            if not str(col.get("label", "")).strip():
                raise ValueError(f"project.tableColumns[{idx}].label is required.")
            col_type = str(col.get("type", "text")).strip().lower()
            if col_type not in VALID_TABLE_COL_TYPES:
                raise ValueError(
                    f"project.tableColumns[{idx}].type {col_type!r} is not supported."
                )
            if col_type == "select" and col.get("options") is not None:
                if not isinstance(col.get("options"), list):
                    raise ValueError(f"project.tableColumns[{idx}].options must be a list.")
            seen_tcols.add(col_id)

    owners = cfg.get("owners")
    if not isinstance(owners, list) or not owners:
        raise ValueError("'owners' must be a non-empty list.")
    owner_ids = set()
    for idx, owner in enumerate(owners):
        oid = str(owner.get("id", "")).strip()
        if not oid or oid in owner_ids:
            raise ValueError(f"owners[{idx}].id must be non-empty and unique.")
        if not str(owner.get("name", "")).strip():
            raise ValueError(f"owners[{idx}].name is required.")
        owner_ids.add(oid)

    categories = cfg.get("categories")
    if not isinstance(categories, list) or not categories:
        raise ValueError("'categories' must be a non-empty list.")
    cat_ids = set()
    for idx, cat in enumerate(categories):
        cid = str(cat.get("id", "")).strip()
        if not cid or cid in cat_ids:
            raise ValueError(f"categories[{idx}].id must be non-empty and unique.")
        if not str(cat.get("title", "")).strip():
            raise ValueError(f"categories[{idx}].title is required.")
        cat_ids.add(cid)

    items = cfg.get("items")
    if not isinstance(items, list) or not items:
        raise ValueError("'items' must be a non-empty list.")
    item_ids = set()
    for idx, item in enumerate(items):
        iid = str(item.get("id", "")).strip()
        if not iid or iid in item_ids:
            raise ValueError(f"items[{idx}].id must be non-empty and unique.")
        if not str(item.get("title", "")).strip():
            raise ValueError(f"items[{idx}].title is required.")
        if item.get("category") not in cat_ids:
            raise ValueError(
                f"items[{idx}].category {item.get('category')!r} not found in categories."
            )
        validate_url(str(item.get("defaultLink", "")), f"items[{idx}].defaultLink")
        links = item.get("links", [])
        if links:
            if not isinstance(links, list):
                raise ValueError(f"items[{idx}].links must be a list.")
            link_ids = set()
            for j, lk in enumerate(links):
                if not isinstance(lk, dict):
                    raise ValueError(f"items[{idx}].links[{j}] must be an object.")
                lid = str(lk.get("id", f"link{j}")).strip()
                if not lid or lid in link_ids:
                    raise ValueError(f"items[{idx}].links[{j}].id must be unique.")
                link_ids.add(lid)
                validate_url(str(lk.get("url", "")), f"items[{idx}].links[{j}].url")

        item_status = str(item.get("status", "")).strip()
        if item_status and item_status not in valid_kanban_ids:
            raise ValueError(
                f"items[{idx}].status {item_status!r} is not a valid Kanban column id."
            )
        if item.get("fields") is not None and not isinstance(item.get("fields"), dict):
            raise ValueError(f"items[{idx}].fields must be an object when provided.")

        assignments = item.get("assignments")
        if not isinstance(assignments, list) or not assignments:
            raise ValueError(f"items[{idx}].assignments must be a non-empty list.")
        for j, step in enumerate(assignments):
            if step.get("ownerId") not in owner_ids:
                raise ValueError(
                    f"items[{idx}].assignments[{j}].ownerId {step.get('ownerId')!r} not found in owners."
                )
            if not str(step.get("action", "")).strip():
                raise ValueError(f"items[{idx}].assignments[{j}].action is required.")
            step_status = str(step.get("status", "")).strip()
            if step_status and step_status not in valid_kanban_ids:
                raise ValueError(
                    f"items[{idx}].assignments[{j}].status {step_status!r} is not a valid Kanban column id."
                )
            if step.get("fields") is not None and not isinstance(step.get("fields"), dict):
                raise ValueError(f"items[{idx}].assignments[{j}].fields must be an object when provided.")
        item_ids.add(iid)


def parse_markdown_to_config(md_path: Path, lang: str = "en", slug_override: str = "") -> dict:
    """Convert a Markdown checklist or YAML-frontmatter STATUS.md into project-config.json."""
    text = md_path.read_text(encoding="utf-8")
    lines = text.splitlines()

    title = md_path.stem.replace("-", " ").replace("_", " ").title()
    slug = slug_override or slugify(md_path.stem)
    default_owner_name = "Project Team"
    frontmatter_tasks: list[dict] = []

    body_start = 0
    if lines and lines[0].strip() == "---":
        fm_end = -1
        for i in range(1, len(lines)):
            if lines[i].strip() == "---":
                fm_end = i
                break
        if fm_end > 0:
            fm_lines = lines[1:fm_end]
            body_start = fm_end + 1
            in_tasks = False
            current_task: dict | None = None
            for fl in fm_lines:
                m_kv = re.match(r"^([a-zA-Z0-9_]+):\s*(.*)$", fl)
                if m_kv and not fl.startswith(" "):
                    key, val = m_kv.group(1), m_kv.group(2).strip().strip('"').strip("'")
                    in_tasks = key == "tasks"
                    if key == "title" and val:
                        title = val
                    elif key == "project" and val and not slug_override:
                        slug = slugify(val)
                    elif key == "owner" and val:
                        default_owner_name = val
                    continue
                if in_tasks:
                    m_id = re.match(r"^\s*-\s+id:\s*(.+)$", fl)
                    if m_id:
                        if current_task:
                            frontmatter_tasks.append(current_task)
                        current_task = {"id": m_id.group(1).strip().strip('"').strip("'"), "title": "", "status": "open"}
                        continue
                    if current_task is not None:
                        m_sub = re.match(r"^\s+([a-zA-Z0-9_]+):\s*(.+)$", fl)
                        if m_sub:
                            current_task[m_sub.group(1)] = m_sub.group(2).strip().strip('"').strip("'")
            if current_task:
                frontmatter_tasks.append(current_task)

    owners_map: dict[str, dict] = {}
    categories: list[dict] = []
    cat_ids: set[str] = set()
    items: list[dict] = []

    def ensure_owner(name: str) -> str:
        oid = slugify(name, "team")
        if oid not in owners_map:
            owners_map[oid] = {
                "id": oid,
                "name": name,
                "shortName": name,
                "priority": "P1" if not owners_map else "P2",
            }
        return oid

    def ensure_category(cat_title: str) -> str:
        cid = slugify(cat_title, "general")
        if cid not in cat_ids:
            cat_ids.add(cid)
            categories.append({"id": cid, "title": cat_title, "desc": ""})
        return cid

    if frontmatter_tasks:
        cat_id = ensure_category("Tasks")
        owner_id = ensure_owner(default_owner_name)
        for idx, task in enumerate(frontmatter_tasks, start=1):
            tid = task.get("id") or f"T{idx}"
            ttitle = task.get("title") or tid
            status = task.get("status", "open").lower()
            kanban_status = map_status_to_kanban(status)
            urgency = "urgent" if status in ("blocked", "in_progress") else ""
            item = {
                "id": tid,
                "code": tid,
                "category": cat_id,
                "title": ttitle,
                "status": kanban_status,
                "assignments": [{"ownerId": owner_id, "action": ttitle, "status": kanban_status}],
            }
            if urgency:
                item["urgency"] = urgency
            if status and status != "open":
                item["tags"] = [status]
            items.append(item)

    current_cat = "general"
    task_counter = len(items)
    for line in lines[body_start:]:
        h1 = re.match(r"^#\s+(.+)$", line.strip())
        if h1 and not frontmatter_tasks and title == md_path.stem.replace("-", " ").replace("_", " ").title():
            title = h1.group(1).strip()
            continue
        h2 = re.match(r"^#{2,3}\s+(.+)$", line.strip())
        if h2:
            current_cat = ensure_category(h2.group(1).strip())
            continue
        m_chk = re.match(r"^\s*[-*]\s+\[([ xX])\]\s+(.+)$", line)
        if m_chk:
            if current_cat not in cat_ids:
                current_cat = ensure_category("Checklist")
            raw_text = m_chk.group(2).strip()
            owner_match = re.search(r"@([A-Za-z0-9_.-]+)", raw_text)
            owner_name = owner_match.group(1) if owner_match else default_owner_name
            owner_id = ensure_owner(owner_name)

            due_match = re.search(r"\[due:\s*([^\]]+)\]", raw_text, re.I)
            deadline = due_match.group(1).strip() if due_match else ""

            url_match = re.search(r"(https?://[^\s)]+)", raw_text)
            link_url = url_match.group(1) if url_match else ""

            tags = re.findall(r"#([A-Za-z0-9_-]+)", raw_text)
            lower_tags = {t.lower() for t in tags}
            urgency = "urgent" if any(t in ("urgent", "p1", "blocker") for t in lower_tags) else ""
            is_checked = m_chk.group(1).lower() == "x"
            if is_checked:
                kanban_status = "done"
            elif any(t in ("blocked", "blocker", "waiting") for t in lower_tags):
                kanban_status = "blocked"
            elif any(t in ("in-progress", "in_progress", "doing", "wip") for t in lower_tags):
                kanban_status = "in_progress"
            else:
                kanban_status = "todo"

            clean_title = re.sub(r"@([A-Za-z0-9_.-]+)", "", raw_text)
            clean_title = re.sub(r"\[due:\s*[^\]]+\]", "", clean_title, flags=re.I)
            clean_title = re.sub(r"#([A-Za-z0-9_-]+)", "", clean_title)
            clean_title = re.sub(r"https?://[^\s)]+", "", clean_title)
            clean_title = re.sub(r"\s+", " ", clean_title).strip(" -()")
            if not clean_title:
                clean_title = raw_text

            task_counter += 1
            tid = f"T{task_counter}"
            item = {
                "id": tid,
                "code": tid,
                "category": current_cat,
                "title": clean_title,
                "status": kanban_status,
                "assignments": [{"ownerId": owner_id, "action": clean_title, "status": kanban_status}],
            }
            if deadline:
                item["deadline"] = deadline
            if urgency:
                item["urgency"] = urgency
            if tags:
                item["tags"] = tags
            if link_url:
                item["defaultLink"] = link_url
                item["defaultLinkLabel"] = "Reference"
            items.append(item)

    if not items:
        raise ValueError(f"No Markdown checkboxes (- [ ]) or YAML tasks found in {md_path}")

    return {
        "project": {
            "slug": slug,
            "kicker": "Project Checklist",
            "title": title,
            "subtitle": f"Generated from {md_path.name}",
            "lang": lang,
        },
        "owners": list(owners_map.values()),
        "categories": categories,
        "items": items,
        "timelines": [],
    }


def render_html(cfg: dict, use_cloud_api: bool, auth_mode: str = "none") -> str:
    template = (TEMPLATES_DIR / "app.html").read_text(encoding="utf-8")
    lang = str(cfg["project"].get("lang", "en")).strip() or "en"
    title = html.escape(str(cfg["project"]["title"]).strip())

    if auth_mode != "none":
        embedded_cfg = {
            "project": {
                "slug": cfg["project"]["slug"],
                "title": cfg["project"]["title"],
                "kicker": cfg["project"].get("kicker", ""),
                "lang": lang,
                "uiLabels": cfg["project"].get("uiLabels", {}),
            },
            "owners": [],
            "categories": [],
            "items": [],
            "timelines": [],
        }
    else:
        embedded_cfg = cfg

    safe_json = json.dumps(embedded_cfg, ensure_ascii=False, indent=2).replace("</", "<\\/")

    return (
        template.replace("__LANG__", html.escape(lang))
        .replace("__TITLE__", title)
        .replace("__PROJECT_CONFIG_JSON__", safe_json)
        .replace("__USE_CLOUD_API__", "true" if use_cloud_api else "false")
        .replace("__AUTH_MODE__", html.escape(auth_mode))
    )


def build_local(cfg: dict, out_path: Path) -> Path:
    if out_path.is_dir() or out_path.suffix.lower() != ".html":
        out_path.mkdir(parents=True, exist_ok=True)
        target = out_path / f"{cfg['project']['slug']}.html"
    else:
        out_path.parent.mkdir(parents=True, exist_ok=True)
        target = out_path
    target.write_text(render_html(cfg, use_cloud_api=False, auth_mode="none"), encoding="utf-8")
    return target


def build_cloudflare(cfg: dict, out_dir: Path, d1_name: str, d1_id: str, auth_mode: str = "none") -> Path:
    slug = cfg["project"]["slug"]
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "public").mkdir(parents=True, exist_ok=True)
    (out_dir / "functions" / "api").mkdir(parents=True, exist_ok=True)

    (out_dir / "public" / "index.html").write_text(
        render_html(cfg, use_cloud_api=True, auth_mode=auth_mode), encoding="utf-8"
    )
    server_cfg_js = (
        f"export const AUTH_MODE = {json.dumps(auth_mode)};\n"
        f"export const PROJECT_CONFIG = {json.dumps(cfg, ensure_ascii=False, indent=2)};\n"
    )
    (out_dir / "functions" / "api" / "_config.js").write_text(server_cfg_js, encoding="utf-8")
    headers_path = out_dir / "public" / "_headers"
    if auth_mode != "none":
        headers_path.write_text(
            "/*\n  X-Robots-Tag: noindex, nofollow\n  X-Frame-Options: DENY\n"
            "  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n",
            encoding="utf-8",
        )
    elif headers_path.exists():
        headers_path.unlink()

    shutil.copy2(TEMPLATES_DIR / "schema.sql", out_dir / "schema.sql")
    shutil.copy2(
        TEMPLATES_DIR / "functions" / "api" / "[[path]].js",
        out_dir / "functions" / "api" / "[[path]].js",
    )

    compat_date = COMPAT_DATE
    resolved_d1_name = d1_name or f"{slug}-db"
    resolved_d1_id = d1_id or "REPLACE_WITH_D1_DATABASE_ID"
    wrangler_tmpl = (TEMPLATES_DIR / "wrangler.toml.tmpl").read_text(encoding="utf-8")
    wrangler_toml = (
        wrangler_tmpl.replace("__PROJECT_SLUG__", slug)
        .replace("__COMPAT_DATE__", compat_date)
        .replace("__D1_NAME__", resolved_d1_name)
        .replace("__D1_ID__", resolved_d1_id)
    )
    (out_dir / "wrangler.toml").write_text(wrangler_toml, encoding="utf-8")

    deploy_tmpl = (TEMPLATES_DIR / "deploy-cloudflare.sh.tmpl").read_text(encoding="utf-8")
    deploy_sh = (
        deploy_tmpl.replace("__PROJECT_SLUG__", slug)
        .replace("__D1_NAME__", resolved_d1_name)
        .replace("__AUTH_MODE__", auth_mode)
    )
    deploy_path = out_dir / "deploy.sh"
    deploy_path.write_text(deploy_sh, encoding="utf-8")
    deploy_path.chmod(0o755)

    pkg = {
        "name": slug,
        "version": "1.0.0",
        "private": True,
        "scripts": {
            "dev": "wrangler pages dev public",
            "deploy": "./deploy.sh",
            "deploy:dry-run": "./deploy.sh --dry-run",
        },
    }
    (out_dir / "package.json").write_text(
        json.dumps(pkg, indent=2) + "\n", encoding="utf-8"
    )

    auth_notes = ""
    if auth_mode != "none":
        auth_notes = f"""
## Private access setup (auth mode: `{auth_mode}`)

Project data stays on the server side (`functions/api/_config.js`) and is only returned after OTP login creates an `HttpOnly` session cookie. Set these Cloudflare Pages secrets before sharing the URL:

```bash
# Required signing secret (generate with: openssl rand -hex 32)
npx wrangler pages secret put SESSION_SECRET --project-name {slug}

# Required for every private mode: comma-separated emails or @domain.com wildcards
npx wrangler pages secret put ALLOWED_EMAILS --project-name {slug}

# Email OTP delivery
npx wrangler pages secret put RESEND_API_KEY --project-name {slug}
# Optional sender address (default: Checklist Login <onboarding@resend.dev>)
npx wrangler pages secret put OTP_FROM_EMAIL --project-name {slug}

# Optional custom webhook instead of Resend (POST JSON {{email, code, projectTitle, expiresMinutes}})
npx wrangler pages secret put OTP_WEBHOOK_URL --project-name {slug}

# Optional RFC 6238 Authenticator TOTP fallback (Base32 secret)
npx wrangler pages secret put TOTP_SECRET --project-name {slug}
```

TOTP login accepts only emails listed in `ALLOWED_EMAILS`. Every 5th wrong code locks TOTP login for the whole board (15 minutes, doubling up to 24 hours), and a valid login resets the counter. To unlock earlier:

```bash
npx wrangler d1 execute {resolved_d1_name} --remote --command "DELETE FROM checklist_otp_codes WHERE email = 'totp-lock'"
```
"""

    deploy_notes = f"""# Deploy {cfg['project']['title']} to Cloudflare Pages + D1

## Quick deploy script

Preview commands first:
```bash
./deploy.sh --dry-run
```

Run full setup and upload (creates D1 if needed, applies `schema.sql`, creates the Pages project, and uploads `public/`):
```bash
./deploy.sh
```

## Manual steps

1. Create the D1 database and copy its `database_id` into `wrangler.toml`:
   ```bash
   npx wrangler d1 create {resolved_d1_name}
   ```
2. Apply the SQLite schema remotely:
   ```bash
   npx wrangler d1 execute {resolved_d1_name} --remote --file=schema.sql
   ```
3. Create the Pages project and deploy:
   ```bash
   npx wrangler pages project create {slug} --production-branch main
   npx wrangler pages deploy public --project-name {slug} --branch main
   ```
4. Bind D1 database `{resolved_d1_name}` to binding name `DB` in Cloudflare Dashboard (Pages > Settings > Functions > D1 database bindings), or keep `wrangler.toml` bound.
5. Optional: set a `RESET_KEY` secret to enable authenticated `DELETE /api/reset` calls:
   ```bash
   npx wrangler pages secret put RESET_KEY --project-name {slug}
   ```
{auth_notes}"""
    (out_dir / "README-DEPLOY.md").write_text(deploy_notes, encoding="utf-8")
    return out_dir


def build_node(cfg: dict, out_dir: Path, auth_mode: str = "none") -> Path:
    slug = cfg["project"]["slug"]
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "public").mkdir(parents=True, exist_ok=True)
    (out_dir / "config").mkdir(parents=True, exist_ok=True)
    (out_dir / "data").mkdir(parents=True, exist_ok=True)

    (out_dir / "public" / "index.html").write_text(
        render_html(cfg, use_cloud_api=True, auth_mode=auth_mode), encoding="utf-8"
    )
    (out_dir / "config" / "project-config.json").write_text(
        json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    server_src = (TEMPLATES_DIR / "node" / "server.mjs").read_text(encoding="utf-8")
    (out_dir / "server.mjs").write_text(
        server_src.replace("__AUTH_MODE__", auth_mode), encoding="utf-8"
    )
    shutil.copy2(TEMPLATES_DIR / "node" / "Dockerfile", out_dir / "Dockerfile")

    env_src = (TEMPLATES_DIR / "node" / "env.example").read_text(encoding="utf-8")
    (out_dir / ".env.example").write_text(
        env_src.replace("__AUTH_MODE__", auth_mode), encoding="utf-8"
    )

    pkg = {
        "name": slug,
        "version": "1.0.0",
        "private": True,
        "type": "module",
        "engines": {"node": ">=18.0.0"},
        "scripts": {
            "start": "node server.mjs",
        },
    }
    (out_dir / "package.json").write_text(
        json.dumps(pkg, indent=2) + "\n", encoding="utf-8"
    )

    deploy_notes = f"""# Deploy {cfg['project']['title']} on Node.js / Docker Hosting

This bundle has zero npm runtime dependencies (Node.js 18+ built-ins only) and persists state atomically to `DATA_DIR/state.json`. It deploys directly to any VPS (Coolify, Dokploy, Docker Compose), Railway, Fly.io, or Render.

## Run locally

```bash
cp .env.example .env
# Edit .env (when private: SESSION_SECRET, ALLOWED_EMAILS, and RESEND_API_KEY/OTP_WEBHOOK_URL or TOTP_SECRET)
node --env-file=.env server.mjs
```

## Run with Docker

```bash
docker build -t {slug} .
docker run -d \\
  --name {slug} \\
  -p 8080:8080 \\
  -v {slug}-data:/app/data \\
  --env-file .env \\
  {slug}
```

## Hosting notes

- **Mount a persistent volume** at `/app/data` (or set `DATA_DIR`) so task updates, Kanban statuses, document links, and active OTP sessions survive container restarts.
- **Health check endpoint:** `GET /healthz` returns HTTP `200`.
- **Private mode (`AUTH_MODE={auth_mode}`):** `config/project-config.json` stays outside `public/` and is only served after a valid OTP or TOTP login sets an `HttpOnly` session cookie. Both login methods accept only emails listed in `ALLOWED_EMAILS`. Every 5th wrong TOTP code locks TOTP login (15 minutes, doubling up to 24 hours). To unlock earlier, stop the server, remove `totpLock` from `DATA_DIR/state.json`, and start it again.
- **HTTPS behind a reverse proxy:** Ensure your proxy sets `X-Forwarded-Proto: https` (or set `COOKIE_SECURE=1`) so session cookies carry the `Secure` attribute.
"""
    (out_dir / "README-DEPLOY.md").write_text(deploy_notes, encoding="utf-8")
    return out_dir


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Build a mini-PM web checklist app from project-config.json or Markdown/STATUS.md."
    )
    src = parser.add_mutually_exclusive_group(required=True)
    src.add_argument("--config", help="Path to project-config.json")
    src.add_argument(
        "--from-markdown",
        help="Import tasks from a Markdown checklist (- [ ]) or YAML-frontmatter STATUS.md",
    )
    parser.add_argument("--lang", default="en", help="Language for --from-markdown (en or id).")
    parser.add_argument("--slug", default="", help="Optional kebab-case slug override for --from-markdown.")
    parser.add_argument("--dump-config", default="", help="Optional path to save normalized project-config.json.")
    parser.add_argument("--check", action="store_true", help="Validate config only without writing build files.")
    parser.add_argument(
        "--mode",
        choices=["local", "cloudflare", "node"],
        default="local",
        help="Output mode: single offline HTML ('local'), Cloudflare Pages + D1 ('cloudflare'), or self-hosted Node.js + Docker ('node').",
    )
    parser.add_argument(
        "--auth",
        choices=["none", "otp", "email-otp", "totp"],
        default="none",
        help="Private access mode for cloudflare/node builds: 'none' (public), 'otp' (Email OTP + optional TOTP fallback), 'email-otp', or 'totp'.",
    )
    parser.add_argument(
        "--private",
        action="store_true",
        help="Shortcut for --auth otp (hides project data behind OTP login + HttpOnly session cookie).",
    )
    parser.add_argument(
        "--out",
        default="",
        help="Output HTML file path (local mode) or project directory (cloudflare/node mode).",
    )
    parser.add_argument("--d1-name", default="", help="Optional Cloudflare D1 database name.")
    parser.add_argument("--d1-id", default="", help="Optional Cloudflare D1 database ID.")
    args = parser.parse_args(argv)

    auth_mode = "otp" if args.private and args.auth == "none" else args.auth
    if args.mode == "local" and auth_mode != "none":
        print(
            "ERROR: --private / --auth requires a server-backed mode (--mode cloudflare or --mode node).",
            file=sys.stderr,
        )
        return 1

    try:
        if args.config:
            cfg_path = Path(args.config)
            if not cfg_path.is_file():
                raise FileNotFoundError(f"config file not found: {cfg_path}")
            cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        else:
            md_path = Path(args.from_markdown)
            if not md_path.is_file():
                raise FileNotFoundError(f"markdown file not found: {md_path}")
            cfg = parse_markdown_to_config(md_path, lang=args.lang, slug_override=args.slug)
        validate_config(cfg)
    except Exception as exc:
        print(f"ERROR: invalid config: {exc}", file=sys.stderr)
        return 1

    if args.dump_config:
        dump_path = Path(args.dump_config)
        dump_path.parent.mkdir(parents=True, exist_ok=True)
        dump_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"Wrote config JSON: {dump_path}")

    if args.check:
        print(
            f"OK: {cfg['project']['slug']} "
            f"({len(cfg['owners'])} owners, {len(cfg['categories'])} categories, {len(cfg['items'])} items)"
        )
        return 0

    if not args.out:
        print("ERROR: --out is required unless --check is set.", file=sys.stderr)
        return 1

    out_path = Path(args.out)
    if args.mode == "local":
        result = build_local(cfg, out_path)
        print(f"Built local checklist HTML: {result}")
    elif args.mode == "cloudflare":
        result = build_cloudflare(cfg, out_path, args.d1_name, args.d1_id, auth_mode=auth_mode)
        print(f"Built Cloudflare Pages + D1 project (auth={auth_mode}): {result}")
    else:
        result = build_node(cfg, out_path, auth_mode=auth_mode)
        print(f"Built Node.js + Docker collaborative project (auth={auth_mode}): {result}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
