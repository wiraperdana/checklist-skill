const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate"
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function isValidHttpUrl(str) {
  try {
    const parsed = new URL(str);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch (e) {
    return false;
  }
}

function normalizeTaskStatus(rawStatus, done) {
  const cleaned = typeof rawStatus === "string"
    ? rawStatus.trim().toLowerCase().slice(0, 32)
    : "";
  const validStatus = /^[a-z0-9][a-z0-9_-]{0,31}$/.test(cleaned) ? cleaned : "";
  if (done || validStatus === "done") {
    return { done: 1, status: validStatus || "done" };
  }
  return { done: 0, status: validStatus };
}

async function ensureTables(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_tasks (
      task_key TEXT PRIMARY KEY,
      done INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT '',
      pic TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )`
  ).run();

  try {
    await db.prepare(
      "ALTER TABLE checklist_tasks ADD COLUMN status TEXT NOT NULL DEFAULT ''"
    ).run();
  } catch (e) {
    // Column already exists on migrated databases.
  }

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_doc_links (
      link_key TEXT PRIMARY KEY,
      url TEXT NOT NULL DEFAULT '',
      label TEXT NOT NULL DEFAULT '',
      is_final INTEGER NOT NULL DEFAULT 0,
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )`
  ).run();
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (!env.DB) {
    return jsonResponse({ ok: false, error: "D1 database binding 'DB' is not configured." }, 500);
  }

  if (url.pathname === "/api/state" && request.method === "GET") {
    try {
      await ensureTables(env.DB);

      const { results: taskRows } = await env.DB.prepare(
        "SELECT task_key, done, status, pic, note, updated_by, updated_at FROM checklist_tasks"
      ).all();

      const { results: linkRows } = await env.DB.prepare(
        "SELECT link_key, url, label, is_final, updated_by, updated_at FROM checklist_doc_links"
      ).all();

      const records = {};
      for (const row of taskRows || []) {
        const isDone = Boolean(row.done);
        const status = row.status || (isDone ? "done" : "");
        records[row.task_key] = {
          done: isDone,
          status,
          pic: row.pic || "",
          note: row.note || "",
          by: row.updated_by || "",
          at: row.updated_at || ""
        };
      }

      const links = {};
      for (const row of linkRows || []) {
        if (row.url) {
          links[row.link_key] = {
            url: row.url,
            label: row.label || "",
            isFinal: Boolean(row.is_final),
            by: row.updated_by || "",
            at: row.updated_at || ""
          };
        }
      }

      return jsonResponse({ ok: true, records, links, serverTime: new Date().toISOString() });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to read checklist state." }, 500);
    }
  }

  if (url.pathname === "/api/task" && request.method === "PUT") {
    try {
      await ensureTables(env.DB);
      const body = await request.json();
      const taskKey = typeof body.taskKey === "string" ? body.taskKey.trim() : "";
      if (!taskKey || taskKey.length > 120) {
        return jsonResponse({ ok: false, error: "Invalid task key." }, 400);
      }

      const normalized = normalizeTaskStatus(body.status, Boolean(body.done));
      const done = normalized.done;
      const status = normalized.status;
      const pic = typeof body.pic === "string" ? body.pic.trim().slice(0, 80) : "";
      const note = typeof body.note === "string" ? body.note.slice(0, 300) : "";
      const updatedBy = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : "Team";
      const updatedAt = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO checklist_tasks (task_key, done, status, pic, note, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(task_key) DO UPDATE SET
           done = excluded.done,
           status = excluded.status,
           pic = excluded.pic,
           note = excluded.note,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(taskKey, done, status, pic, note, updatedBy, updatedAt)
        .run();

      return jsonResponse({
        ok: true,
        taskKey,
        record: { done: Boolean(done), status, pic, note, by: updatedBy, at: updatedAt }
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to save task update." }, 500);
    }
  }

  if (url.pathname === "/api/link" && request.method === "PUT") {
    try {
      await ensureTables(env.DB);
      const body = await request.json();
      const linkKey = typeof body.linkKey === "string" ? body.linkKey.trim() : "";
      if (!linkKey || linkKey.length > 120) {
        return jsonResponse({ ok: false, error: "Invalid link key." }, 400);
      }

      const nextUrl = typeof body.url === "string" ? body.url.trim().slice(0, 1000) : "";
      if (!nextUrl) {
        await env.DB.prepare("DELETE FROM checklist_doc_links WHERE link_key = ?1")
          .bind(linkKey)
          .run();
        return jsonResponse({ ok: true, linkKey, link: null });
      }

      if (!isValidHttpUrl(nextUrl)) {
        return jsonResponse({ ok: false, error: "URL must start with https:// or http://." }, 400);
      }

      const label = typeof body.label === "string" ? body.label.trim().slice(0, 120) : "";
      const isFinal = body.isFinal ? 1 : 0;
      const updatedBy = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : "Team";
      const updatedAt = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO checklist_doc_links (link_key, url, label, is_final, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT(link_key) DO UPDATE SET
           url = excluded.url,
           label = excluded.label,
           is_final = excluded.is_final,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(linkKey, nextUrl, label, isFinal, updatedBy, updatedAt)
        .run();

      return jsonResponse({
        ok: true,
        linkKey,
        link: {
          url: nextUrl,
          label,
          isFinal: Boolean(isFinal),
          by: updatedBy,
          at: updatedAt
        }
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to save document link." }, 500);
    }
  }

  if (url.pathname === "/api/reset" && request.method === "DELETE") {
    const expectedKey = typeof env.RESET_KEY === "string" ? env.RESET_KEY.trim() : "";
    if (!expectedKey) {
      return jsonResponse({ ok: false, error: "Reset is disabled until RESET_KEY secret is configured." }, 403);
    }
    const token = url.searchParams.get("confirm") || request.headers.get("X-Reset-Key") || "";
    if (token !== expectedKey) {
      return jsonResponse({ ok: false, error: "Invalid reset confirmation key." }, 403);
    }
    try {
      await ensureTables(env.DB);
      await env.DB.prepare("DELETE FROM checklist_tasks").run();
      await env.DB.prepare("DELETE FROM checklist_doc_links").run();
      return jsonResponse({ ok: true, message: "Checklist state reset." });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to reset checklist state." }, 500);
    }
  }

  return jsonResponse({ ok: false, error: "Endpoint not found." }, 404);
}
