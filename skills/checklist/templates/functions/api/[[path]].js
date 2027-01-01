import { PROJECT_CONFIG, AUTH_MODE } from "./_config.js";

const JSON_HEADERS = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store, no-cache, must-revalidate"
};

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const DEFAULT_SESSION_HOURS = 168; // 7 days

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...JSON_HEADERS, ...extraHeaders }
  });
}

function isValidHttpUrl(str) {
  try {
    const parsed = new URL(str);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch (e) {
    return false;
  }
}

function normalizeEmail(raw) {
  const email = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (!email || email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "";
  }
  return email;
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

function sanitizeFieldsMap(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (count >= 40) break;
    const key = String(k || "").trim().slice(0, 48);
    if (!/^[a-zA-Z0-9_-]{1,48}$/.test(key)) continue;
    if (v === null || v === undefined) continue;
    if (typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
      count++;
    } else if (typeof v === "boolean") {
      out[key] = v;
      count++;
    } else if (Array.isArray(v)) {
      out[key] = v.slice(0, 20).map(x => String(x || "").trim().slice(0, 60)).filter(Boolean);
      count++;
    } else if (typeof v === "string") {
      out[key] = v.slice(0, 400);
      count++;
    }
  }
  return out;
}

function parseJsonSafe(raw, fallback) {
  try {
    return raw ? JSON.parse(raw) : fallback;
  } catch (e) {
    return fallback;
  }
}

function getCookieName() {
  const slug = String(PROJECT_CONFIG?.project?.slug || "checklist")
    .replace(/[^a-z0-9_-]/gi, "_");
  return `chk_session_${slug}`;
}

function parseCookies(cookieHeader) {
  const out = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function buildSessionCookie(token, maxAgeSeconds, isSecure) {
  const parts = [
    `${getCookieName()}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isSecure) parts.push("Secure");
  return parts.join("; ");
}

function timingSafeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(input) {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map(b => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateRandomHex(byteLen = 32) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return Array.from(arr).map(b => b.toString(16).padStart(2, "0")).join("");
}

function generateSixDigitOtp() {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 1000000).padStart(6, "0");
}

function base32ToBytes(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = String(secret || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}

async function computeTotpAt(secret, counter) {
  const keyBytes = base32ToBytes(secret);
  if (!keyBytes.length) return "";
  const msg = new ArrayBuffer(8);
  const view = new DataView(msg);
  view.setUint32(0, Math.floor(counter / 0x100000000), false);
  view.setUint32(4, counter >>> 0, false);

  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binCode % 1000000).padStart(6, "0");
}

async function verifyTotpCode(secret, code) {
  const cleaned = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;
  const nowStep = Math.floor(Date.now() / 1000 / 30);
  for (const delta of [-1, 0, 1]) {
    const expected = await computeTotpAt(secret, nowStep + delta);
    if (expected && timingSafeEqualHex(expected, cleaned)) return true;
  }
  return false;
}

function getAuthMethods(env) {
  const mode = AUTH_MODE || "none";
  if (mode === "none") return { emailOtp: false, totp: false };
  const hasEmailDelivery = Boolean(
    (typeof env.RESEND_API_KEY === "string" && env.RESEND_API_KEY.trim()) ||
    (typeof env.OTP_WEBHOOK_URL === "string" && env.OTP_WEBHOOK_URL.trim())
  );
  const hasAllowlist = Boolean(
    typeof env.ALLOWED_EMAILS === "string" && env.ALLOWED_EMAILS.trim()
  );
  const hasTotp = Boolean(
    typeof env.TOTP_SECRET === "string" && env.TOTP_SECRET.trim()
  );
  return {
    emailOtp: (mode === "email-otp" || mode === "otp") && hasEmailDelivery && hasAllowlist,
    totp: (mode === "totp" || mode === "otp") && hasTotp && hasAllowlist
  };
}

function isEmailAllowed(email, env) {
  const raw = typeof env.ALLOWED_EMAILS === "string" ? env.ALLOWED_EMAILS : "";
  const entries = raw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!entries.length) return false;
  for (const entry of entries) {
    if (entry === "*") return true;
    if (entry.startsWith("@") && email.endsWith(entry)) return true;
    if (entry === email) return true;
  }
  return false;
}

function getSessionSecret(env) {
  return (
    (typeof env.SESSION_SECRET === "string" && env.SESSION_SECRET.trim()) ||
    (typeof env.RESET_KEY === "string" && env.RESET_KEY.trim()) ||
    (typeof env.TOTP_SECRET === "string" && env.TOTP_SECRET.trim()) ||
    ""
  );
}

function getSessionTtlMs(env) {
  const hours = Number(env.SESSION_TTL_HOURS || DEFAULT_SESSION_HOURS);
  const safeHours = Number.isFinite(hours) && hours >= 1 && hours <= 720 ? hours : DEFAULT_SESSION_HOURS;
  return Math.floor(safeHours * 3600 * 1000);
}

// All members share one Authenticator secret, so wrong codes are counted for the whole board.
// Every 5th wrong code locks TOTP login: 15 minutes, then doubling up to 24 hours. A valid login resets it.
// The UPDATE claims an attempt before the code is checked, so parallel guesses cannot slip past the limit.
async function claimTotpAttempt(db) {
  const now = Date.now();
  await db.prepare(
    "INSERT OR IGNORE INTO checklist_otp_codes (email, code_hash, attempts, expires_at, created_at) VALUES ('totp-lock', '', 0, 0, ?1)"
  ).bind(now).run();
  const slot = await db.prepare(
    `UPDATE checklist_otp_codes SET attempts = attempts + 1,
       expires_at = CASE WHEN (attempts + 1) % 5 = 0
         THEN ?1 + MIN(86400000, 900000 * (1 << MIN(7, (attempts + 1) / 5 - 1))) ELSE expires_at END
     WHERE email = 'totp-lock' AND expires_at <= ?1 RETURNING attempts`
  ).bind(now).first();
  return Boolean(slot);
}

async function deliverOtpEmail(email, code, env) {
  const projectTitle = PROJECT_CONFIG?.project?.title || "Project Checklist";
  const webhookUrl = typeof env.OTP_WEBHOOK_URL === "string" ? env.OTP_WEBHOOK_URL.trim() : "";
  if (webhookUrl && isValidHttpUrl(webhookUrl)) {
    const headers = { "Content-Type": "application/json" };
    if (typeof env.OTP_WEBHOOK_SECRET === "string" && env.OTP_WEBHOOK_SECRET.trim()) {
      headers["X-Webhook-Secret"] = env.OTP_WEBHOOK_SECRET.trim();
    }
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, code, projectTitle, expiresMinutes: 10 })
    });
    if (!res.ok) throw new Error("OTP webhook delivery failed.");
    return;
  }

  const resendKey = typeof env.RESEND_API_KEY === "string" ? env.RESEND_API_KEY.trim() : "";
  if (resendKey) {
    const fromEmail =
      (typeof env.OTP_FROM_EMAIL === "string" && env.OTP_FROM_EMAIL.trim()) ||
      "Checklist Login <onboarding@resend.dev>";
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${resendKey}`
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [email],
        subject: `Login code for ${projectTitle}: ${code}`,
        text: `Your one-time login code for ${projectTitle} is: ${code}\n\nThis code expires in 10 minutes.`
      })
    });
    if (!res.ok) throw new Error("Email OTP delivery failed via Resend.");
    return;
  }

  throw new Error("No OTP delivery provider configured (set RESEND_API_KEY or OTP_WEBHOOK_URL).");
}

async function ensureTables(db) {
  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_tasks (
      task_key TEXT PRIMARY KEY,
      done INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT '',
      pic TEXT NOT NULL DEFAULT '',
      note TEXT NOT NULL DEFAULT '',
      fields_json TEXT NOT NULL DEFAULT '{}',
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

  try {
    await db.prepare(
      "ALTER TABLE checklist_tasks ADD COLUMN fields_json TEXT NOT NULL DEFAULT '{}'"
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

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_meta (
      meta_key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL DEFAULT '{}',
      updated_by TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT ''
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_otp_codes (
      email TEXT PRIMARY KEY,
      code_hash TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`
  ).run();

  await db.prepare(
    `CREATE TABLE IF NOT EXISTS checklist_sessions (
      token_hash TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      created_at INTEGER NOT NULL
    )`
  ).run();
}

async function readSession(request, env) {
  if (AUTH_MODE === "none") return { authenticated: true, email: "" };
  const cookies = parseCookies(request.headers.get("Cookie") || "");
  const token = cookies[getCookieName()] || "";
  if (!token) return { authenticated: false, email: "" };
  const tokenHash = await sha256Hex(`${getSessionSecret(env)}:session:${token}`);
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT email, expires_at FROM checklist_sessions WHERE token_hash = ?1"
  ).bind(tokenHash).first();
  if (!row || Number(row.expires_at) <= now) {
    if (row) {
      await env.DB.prepare("DELETE FROM checklist_sessions WHERE token_hash = ?1")
        .bind(tokenHash).run();
    }
    return { authenticated: false, email: "" };
  }
  return { authenticated: true, email: row.email || "", tokenHash };
}

async function createSessionCookieHeader(email, request, env) {
  const token = generateRandomHex(32);
  const tokenHash = await sha256Hex(`${getSessionSecret(env)}:session:${token}`);
  const now = Date.now();
  const ttlMs = getSessionTtlMs(env);
  const expiresAt = now + ttlMs;
  await env.DB.prepare(
    "DELETE FROM checklist_sessions WHERE expires_at <= ?1"
  ).bind(now).run();
  await env.DB.prepare(
    `INSERT INTO checklist_sessions (token_hash, email, expires_at, created_at)
     VALUES (?1, ?2, ?3, ?4)`
  ).bind(tokenHash, email, expiresAt, now).run();
  const isSecure = new URL(request.url).protocol === "https:";
  return buildSessionCookie(token, Math.floor(ttlMs / 1000), isSecure);
}

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);

  if (AUTH_MODE !== "none" && !getSessionSecret(env)) {
    return jsonResponse({ ok: false, error: "SESSION_SECRET is not configured." }, 503);
  }

  if (!env.DB) {
    return jsonResponse({ ok: false, error: "D1 database binding 'DB' is not configured." }, 500);
  }

  try {
    await ensureTables(env.DB);
  } catch (err) {
    return jsonResponse({ ok: false, error: "Failed to initialize database schema." }, 500);
  }

  if (url.pathname === "/api/auth/me" && request.method === "GET") {
    const session = await readSession(request, env);
    return jsonResponse({
      ok: true,
      authMode: AUTH_MODE,
      authenticated: session.authenticated,
      email: session.email || "",
      methods: getAuthMethods(env)
    });
  }

  if (url.pathname === "/api/auth/request-otp" && request.method === "POST") {
    if (AUTH_MODE !== "email-otp" && AUTH_MODE !== "otp") {
      return jsonResponse({ ok: false, error: "Email OTP is disabled on this board." }, 400);
    }
    const methods = getAuthMethods(env);
    if (!methods.emailOtp) {
      return jsonResponse(
        { ok: false, error: "Email OTP is not configured (set ALLOWED_EMAILS and RESEND_API_KEY or OTP_WEBHOOK_URL)." },
        503
      );
    }
    try {
      const body = await request.json();
      const email = normalizeEmail(body.email);
      if (!email) {
        return jsonResponse({ ok: false, error: "Enter a valid email address." }, 400);
      }
      if (!isEmailAllowed(email, env)) {
        return jsonResponse({ ok: false, error: "This email is not authorized for this board." }, 403);
      }

      const now = Date.now();
      const existing = await env.DB.prepare(
        "SELECT created_at FROM checklist_otp_codes WHERE email = ?1"
      ).bind(email).first();
      if (existing && now - Number(existing.created_at) < OTP_COOLDOWN_MS) {
        return jsonResponse({ ok: false, error: "Please wait 45 seconds before requesting another code." }, 429);
      }

      const code = generateSixDigitOtp();
      const codeHash = await sha256Hex(`${getSessionSecret(env)}:otp:${email}:${code}`);
      await env.DB.prepare(
        `INSERT INTO checklist_otp_codes (email, code_hash, attempts, expires_at, created_at)
         VALUES (?1, ?2, 0, ?3, ?4)
         ON CONFLICT(email) DO UPDATE SET
           code_hash = excluded.code_hash,
           attempts = 0,
           expires_at = excluded.expires_at,
           created_at = excluded.created_at`
      ).bind(email, codeHash, now + OTP_TTL_MS, now).run();

      await deliverOtpEmail(email, code, env);
      return jsonResponse({ ok: true, message: "OTP code sent.", expiresMinutes: 10 });
    } catch (err) {
      return jsonResponse({ ok: false, error: err.message || "Failed to send OTP code." }, 500);
    }
  }

  if (url.pathname === "/api/auth/verify-otp" && request.method === "POST") {
    if (AUTH_MODE !== "email-otp" && AUTH_MODE !== "otp") {
      return jsonResponse({ ok: false, error: "Email OTP is disabled on this board." }, 400);
    }
    try {
      const body = await request.json();
      const email = normalizeEmail(body.email);
      const code = String(body.code || "").replace(/\s+/g, "");
      if (!email || !/^\d{6}$/.test(code)) {
        return jsonResponse({ ok: false, error: "Enter a valid email and 6-digit code." }, 400);
      }
      if (!isEmailAllowed(email, env)) {
        return jsonResponse({ ok: false, error: "This email is not authorized for this board." }, 403);
      }

      const row = await env.DB.prepare(
        "SELECT code_hash, attempts, expires_at FROM checklist_otp_codes WHERE email = ?1"
      ).bind(email).first();
      const now = Date.now();
      if (!row || Number(row.expires_at) <= now) {
        return jsonResponse({ ok: false, error: "Code expired or not found. Request a new code." }, 401);
      }

      const candidateHash = await sha256Hex(`${getSessionSecret(env)}:otp:${email}:${code}`);
      if (!timingSafeEqualHex(row.code_hash, candidateHash)) {
        const nextAttempts = Number(row.attempts || 0) + 1;
        if (nextAttempts >= OTP_MAX_ATTEMPTS) {
          await env.DB.prepare("DELETE FROM checklist_otp_codes WHERE email = ?1").bind(email).run();
          return jsonResponse({ ok: false, error: "Too many wrong attempts. Request a new code." }, 401);
        }
        await env.DB.prepare(
          "UPDATE checklist_otp_codes SET attempts = ?1 WHERE email = ?2"
        ).bind(nextAttempts, email).run();
        return jsonResponse({ ok: false, error: "Invalid OTP code." }, 401);
      }

      await env.DB.prepare("DELETE FROM checklist_otp_codes WHERE email = ?1").bind(email).run();
      const setCookie = await createSessionCookieHeader(email, request, env);
      return jsonResponse({ ok: true, email }, 200, { "Set-Cookie": setCookie });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to verify OTP code." }, 500);
    }
  }

  if (url.pathname === "/api/auth/verify-totp" && request.method === "POST") {
    if (AUTH_MODE !== "totp" && AUTH_MODE !== "otp") {
      return jsonResponse({ ok: false, error: "Authenticator TOTP is disabled on this board." }, 400);
    }
    const secret = typeof env.TOTP_SECRET === "string" ? env.TOTP_SECRET.trim() : "";
    if (!secret) {
      return jsonResponse({ ok: false, error: "TOTP_SECRET is not configured." }, 503);
    }
    if (!(typeof env.ALLOWED_EMAILS === "string" && env.ALLOWED_EMAILS.trim())) {
      return jsonResponse({ ok: false, error: "ALLOWED_EMAILS is not configured." }, 503);
    }
    try {
      const body = await request.json();
      const code = String(body.code || "").replace(/\s+/g, "");
      const email = normalizeEmail(body.email);
      if (!email || !isEmailAllowed(email, env)) {
        return jsonResponse({ ok: false, error: "This email is not authorized for this board." }, 403);
      }
      if (!(await claimTotpAttempt(env.DB))) {
        return jsonResponse({ ok: false, error: "Too many wrong attempts. Try again later." }, 429);
      }
      const valid = await verifyTotpCode(secret, code);
      if (!valid) {
        return jsonResponse({ ok: false, error: "Invalid 6-digit Authenticator code." }, 401);
      }
      await env.DB.prepare("DELETE FROM checklist_otp_codes WHERE email = 'totp-lock'").run();
      const setCookie = await createSessionCookieHeader(email, request, env);
      return jsonResponse({ ok: true, email }, 200, { "Set-Cookie": setCookie });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to verify Authenticator code." }, 500);
    }
  }

  if (url.pathname === "/api/auth/logout" && request.method === "POST") {
    const session = await readSession(request, env);
    if (session.tokenHash) {
      await env.DB.prepare("DELETE FROM checklist_sessions WHERE token_hash = ?1")
        .bind(session.tokenHash).run();
    }
    const isSecure = new URL(request.url).protocol === "https:";
    return jsonResponse({ ok: true }, 200, {
      "Set-Cookie": buildSessionCookie("", 0, isSecure)
    });
  }

  if (url.pathname === "/api/reset" && request.method === "DELETE") {
    const expectedKey = typeof env.RESET_KEY === "string" ? env.RESET_KEY.trim() : "";
    if (!expectedKey) {
      return jsonResponse({ ok: false, error: "Reset is disabled until RESET_KEY secret is configured." }, 403);
    }
    const token = url.searchParams.get("confirm") || request.headers.get("X-Reset-Key") || "";
    if (!timingSafeEqualHex(token, expectedKey)) {
      return jsonResponse({ ok: false, error: "Invalid reset confirmation key." }, 403);
    }
    try {
      await env.DB.prepare("DELETE FROM checklist_tasks").run();
      await env.DB.prepare("DELETE FROM checklist_doc_links").run();
      await env.DB.prepare("DELETE FROM checklist_meta").run();
      return jsonResponse({ ok: true, message: "Checklist state reset." });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to reset checklist state." }, 500);
    }
  }

  const session = await readSession(request, env);
  if (!session.authenticated) {
    return jsonResponse({ ok: false, error: "Authentication required.", authRequired: true }, 401);
  }

  if (url.pathname === "/api/state" && request.method === "GET") {
    try {
      const { results: taskRows } = await env.DB.prepare(
        "SELECT task_key, done, status, pic, note, fields_json, updated_by, updated_at FROM checklist_tasks"
      ).all();

      const { results: linkRows } = await env.DB.prepare(
        "SELECT link_key, url, label, is_final, updated_by, updated_at FROM checklist_doc_links"
      ).all();

      const { results: metaRows } = await env.DB.prepare(
        "SELECT meta_key, value_json FROM checklist_meta"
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
          fields: sanitizeFieldsMap(parseJsonSafe(row.fields_json, {})),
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

      const meta = {};
      for (const row of metaRows || []) {
        meta[row.meta_key] = parseJsonSafe(row.value_json, []);
      }

      return jsonResponse({
        ok: true,
        config: AUTH_MODE !== "none" ? PROJECT_CONFIG : undefined,
        userEmail: session.email || "",
        records,
        links,
        meta,
        serverTime: new Date().toISOString()
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to read checklist state." }, 500);
    }
  }

  // Cleans up after a deleted custom row. Rows from project-config.json cannot be removed here.
  if (url.pathname === "/api/task" && request.method === "DELETE") {
    try {
      const body = await request.json();
      const taskKey = typeof body.taskKey === "string" ? body.taskKey.trim() : "";
      if (!taskKey.startsWith("custom_") || taskKey.length > 120) {
        return jsonResponse({ ok: false, error: "Only custom rows can be deleted." }, 400);
      }
      await env.DB.prepare("DELETE FROM checklist_tasks WHERE task_key = ?1").bind(taskKey).run();
      return jsonResponse({ ok: true, taskKey });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to delete task." }, 500);
    }
  }

  if (url.pathname === "/api/task" && request.method === "PUT") {
    try {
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
      const fields = sanitizeFieldsMap(body.fields);
      const fieldsJson = JSON.stringify(fields);
      const fallbackBy = session.email || "Team";
      const updatedBy = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : fallbackBy.slice(0, 60);
      const updatedAt = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO checklist_tasks (task_key, done, status, pic, note, fields_json, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
         ON CONFLICT(task_key) DO UPDATE SET
           done = excluded.done,
           status = excluded.status,
           pic = excluded.pic,
           note = excluded.note,
           fields_json = excluded.fields_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(taskKey, done, status, pic, note, fieldsJson, updatedBy, updatedAt)
        .run();

      return jsonResponse({
        ok: true,
        taskKey,
        record: { done: Boolean(done), status, pic, note, fields, by: updatedBy, at: updatedAt }
      });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to save task update." }, 500);
    }
  }

  if (url.pathname === "/api/meta" && request.method === "PUT") {
    try {
      const body = await request.json();
      const metaKey = typeof body.metaKey === "string" ? body.metaKey.trim() : "";
      if (metaKey !== "custom_columns" && metaKey !== "custom_items") {
        return jsonResponse({ ok: false, error: "Unsupported meta key." }, 400);
      }
      if (!Array.isArray(body.value)) {
        return jsonResponse({ ok: false, error: "Meta value must be an array." }, 400);
      }
      const valueJson = JSON.stringify(body.value);
      if (valueJson.length > 100000) {
        return jsonResponse({ ok: false, error: "Meta payload too large." }, 400);
      }
      const fallbackBy = session.email || "Team";
      const updatedBy = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : fallbackBy.slice(0, 60);
      const updatedAt = new Date().toISOString();

      await env.DB.prepare(
        `INSERT INTO checklist_meta (meta_key, value_json, updated_by, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(meta_key) DO UPDATE SET
           value_json = excluded.value_json,
           updated_by = excluded.updated_by,
           updated_at = excluded.updated_at`
      )
        .bind(metaKey, valueJson, updatedBy, updatedAt)
        .run();

      return jsonResponse({ ok: true, metaKey, value: body.value });
    } catch (err) {
      return jsonResponse({ ok: false, error: "Failed to save metadata." }, 500);
    }
  }

  if (url.pathname === "/api/link" && request.method === "PUT") {
    try {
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
      const fallbackBy = session.email || "Team";
      const updatedBy = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : fallbackBy.slice(0, 60);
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

  return jsonResponse({ ok: false, error: "Endpoint not found." }, 404);
}
