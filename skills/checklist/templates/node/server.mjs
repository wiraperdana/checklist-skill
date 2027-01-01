import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_INDEX = path.join(__dirname, "public", "index.html");
const CONFIG_PATH = path.join(__dirname, "config", "project-config.json");

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, "data"));
const STATE_FILE = path.join(DATA_DIR, "state.json");
const AUTH_MODE = (process.env.AUTH_MODE || "__AUTH_MODE__").trim().toLowerCase() || "none";

const PROJECT_CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf-8"));
const INDEX_HTML = fs.readFileSync(PUBLIC_INDEX, "utf-8");

const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 45 * 1000;
const OTP_MAX_ATTEMPTS = 5;
const DEFAULT_SESSION_HOURS = 168;
const MAX_BODY_BYTES = 256 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

function loadStore() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, "utf-8"));
      return {
        records: parsed.records || {},
        links: parsed.links || {},
        meta: parsed.meta || {},
        otpCodes: parsed.otpCodes || {},
        totpLock: parsed.totpLock || { attempts: 0, lockedUntil: 0 },
        sessions: parsed.sessions || {}
      };
    }
  } catch (err) {
    console.error("Failed to read state file, starting fresh:", err.message);
  }
  return { records: {}, links: {}, meta: {}, otpCodes: {}, totpLock: { attempts: 0, lockedUntil: 0 }, sessions: {} };
}

const store = loadStore();

function persistStore() {
  const now = Date.now();
  for (const [k, s] of Object.entries(store.sessions)) {
    if (!s || Number(s.expiresAt) <= now) delete store.sessions[k];
  }
  for (const [k, o] of Object.entries(store.otpCodes)) {
    if (!o || Number(o.expiresAt) <= now) delete store.otpCodes[k];
  }
  const tmpFile = `${STATE_FILE}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), { mode: 0o600 });
  fs.renameSync(tmpFile, STATE_FILE);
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
    return { done: true, status: validStatus || "done" };
  }
  return { done: false, status: validStatus };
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

function isSecureRequest(req) {
  const forwarded = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  return Boolean(req.socket.encrypted || forwarded === "https" || process.env.COOKIE_SECURE === "1");
}

function buildSessionCookie(token, maxAgeSeconds, secure) {
  const parts = [
    `${getCookieName()}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

function timingSafeEqualStr(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf-8");
  const bufB = Buffer.from(String(b || ""), "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sha256Hex(input) {
  return crypto.createHash("sha256").update(input, "utf-8").digest("hex");
}

function base32ToBuffer(secret) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const cleaned = String(secret || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function computeTotpAt(secret, counter) {
  const key = base32ToBuffer(secret);
  if (!key.length) return "";
  const msg = Buffer.alloc(8);
  msg.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  msg.writeUInt32BE(counter >>> 0, 4);
  const sig = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = sig[sig.length - 1] & 0x0f;
  const binCode =
    ((sig[offset] & 0x7f) << 24) |
    ((sig[offset + 1] & 0xff) << 16) |
    ((sig[offset + 2] & 0xff) << 8) |
    (sig[offset + 3] & 0xff);
  return String(binCode % 1000000).padStart(6, "0");
}

function verifyTotpCode(secret, code) {
  const cleaned = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(cleaned)) return false;
  const nowStep = Math.floor(Date.now() / 1000 / 30);
  for (const delta of [-1, 0, 1]) {
    const expected = computeTotpAt(secret, nowStep + delta);
    if (expected && timingSafeEqualStr(expected, cleaned)) return true;
  }
  return false;
}

function getSessionSecret() {
  return (
    (process.env.SESSION_SECRET || "").trim() ||
    (process.env.RESET_KEY || "").trim() ||
    (process.env.TOTP_SECRET || "").trim() ||
    ""
  );
}

function getSessionTtlMs() {
  const hours = Number(process.env.SESSION_TTL_HOURS || DEFAULT_SESSION_HOURS);
  const safeHours = Number.isFinite(hours) && hours >= 1 && hours <= 720 ? hours : DEFAULT_SESSION_HOURS;
  return Math.floor(safeHours * 3600 * 1000);
}

function isEmailAllowed(email) {
  const raw = process.env.ALLOWED_EMAILS || "";
  const entries = raw.split(",").map(s => s.trim().toLowerCase()).filter(Boolean);
  if (!entries.length) return false;
  for (const entry of entries) {
    if (entry === "*") return true;
    if (entry.startsWith("@") && email.endsWith(entry)) return true;
    if (entry === email) return true;
  }
  return false;
}

function getAuthMethods() {
  if (AUTH_MODE === "none") return { emailOtp: false, totp: false };
  const hasEmailDelivery = Boolean(
    (process.env.RESEND_API_KEY || "").trim() ||
    (process.env.OTP_WEBHOOK_URL || "").trim() ||
    process.env.OTP_DEV_LOG === "1"
  );
  const hasAllowlist = Boolean((process.env.ALLOWED_EMAILS || "").trim());
  const hasTotp = Boolean((process.env.TOTP_SECRET || "").trim());
  return {
    emailOtp: (AUTH_MODE === "email-otp" || AUTH_MODE === "otp") && hasEmailDelivery && hasAllowlist,
    totp: (AUTH_MODE === "totp" || AUTH_MODE === "otp") && hasTotp && hasAllowlist
  };
}

// All members share one Authenticator secret, so wrong codes are counted for the whole board.
// Every 5th wrong code locks TOTP login: 15 minutes, then doubling up to 24 hours. A valid login resets it.
function claimTotpAttempt() {
  const lock = store.totpLock;
  if (lock.lockedUntil > Date.now()) return false;
  lock.attempts += 1;
  if (lock.attempts % 5 === 0) {
    lock.lockedUntil = Date.now() + Math.min(86400000, 900000 * 2 ** Math.min(7, lock.attempts / 5 - 1));
  }
  persistStore();
  return true;
}

async function deliverOtpEmail(email, code) {
  const projectTitle = PROJECT_CONFIG?.project?.title || "Project Checklist";
  const webhookUrl = (process.env.OTP_WEBHOOK_URL || "").trim();
  if (webhookUrl && isValidHttpUrl(webhookUrl)) {
    const headers = { "Content-Type": "application/json" };
    if ((process.env.OTP_WEBHOOK_SECRET || "").trim()) {
      headers["X-Webhook-Secret"] = process.env.OTP_WEBHOOK_SECRET.trim();
    }
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, code, projectTitle, expiresMinutes: 10 })
    });
    if (!res.ok) throw new Error("OTP webhook delivery failed.");
    return;
  }

  const resendKey = (process.env.RESEND_API_KEY || "").trim();
  if (resendKey) {
    const fromEmail =
      (process.env.OTP_FROM_EMAIL || "").trim() ||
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

  if (process.env.OTP_DEV_LOG === "1") {
    console.error(`[OTP_DEV_LOG] email=${email} code=${code}`);
    return;
  }

  throw new Error("No OTP delivery provider configured (set RESEND_API_KEY or OTP_WEBHOOK_URL).");
}

function readSession(req) {
  if (AUTH_MODE === "none") return { authenticated: true, email: "" };
  const cookies = parseCookies(req.headers.cookie || "");
  const token = cookies[getCookieName()] || "";
  if (!token) return { authenticated: false, email: "" };
  const tokenHash = sha256Hex(`${getSessionSecret()}:session:${token}`);
  const rec = store.sessions[tokenHash];
  if (!rec || Number(rec.expiresAt) <= Date.now()) {
    if (rec) {
      delete store.sessions[tokenHash];
      persistStore();
    }
    return { authenticated: false, email: "" };
  }
  return { authenticated: true, email: rec.email || "", tokenHash };
}

function createSessionCookie(email, req) {
  const token = crypto.randomBytes(32).toString("hex");
  const tokenHash = sha256Hex(`${getSessionSecret()}:session:${token}`);
  const now = Date.now();
  const ttlMs = getSessionTtlMs();
  store.sessions[tokenHash] = { email, expiresAt: now + ttlMs, createdAt: now };
  persistStore();
  return buildSessionCookie(token, Math.floor(ttlMs / 1000), isSecureRequest(req));
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store, no-cache, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("Request body too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf-8");
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(new Error("Invalid JSON body."));
      }
    });
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (url.pathname === "/healthz" && req.method === "GET") {
    return sendJson(res, 200, { ok: true, slug: PROJECT_CONFIG.project.slug, authMode: AUTH_MODE });
  }

  if ((url.pathname === "/" || url.pathname === "/index.html") && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      ...(AUTH_MODE === "none"
        ? { "X-Frame-Options": "SAMEORIGIN" }
        : { "X-Frame-Options": "DENY", "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer" })
    });
    return res.end(INDEX_HTML);
  }

  if (AUTH_MODE !== "none" && !getSessionSecret()) {
    return sendJson(res, 503, { ok: false, error: "SESSION_SECRET is not configured." });
  }

  if (url.pathname === "/api/auth/me" && req.method === "GET") {
    const session = readSession(req);
    return sendJson(res, 200, {
      ok: true,
      authMode: AUTH_MODE,
      authenticated: session.authenticated,
      email: session.email || "",
      methods: getAuthMethods()
    });
  }

  if (url.pathname === "/api/auth/request-otp" && req.method === "POST") {
    if (AUTH_MODE !== "email-otp" && AUTH_MODE !== "otp") {
      return sendJson(res, 400, { ok: false, error: "Email OTP is disabled on this board." });
    }
    const methods = getAuthMethods();
    if (!methods.emailOtp) {
      return sendJson(res, 503, {
        ok: false,
        error: "Email OTP is not configured (set ALLOWED_EMAILS and RESEND_API_KEY or OTP_WEBHOOK_URL)."
      });
    }
    try {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      if (!email) return sendJson(res, 400, { ok: false, error: "Enter a valid email address." });
      if (!isEmailAllowed(email)) {
        return sendJson(res, 403, { ok: false, error: "This email is not authorized for this board." });
      }
      const now = Date.now();
      const existing = store.otpCodes[email];
      if (existing && now - Number(existing.createdAt) < OTP_COOLDOWN_MS) {
        return sendJson(res, 429, { ok: false, error: "Please wait 45 seconds before requesting another code." });
      }
      const code = String(crypto.randomInt(0, 1000000)).padStart(6, "0");
      const codeHash = sha256Hex(`${getSessionSecret()}:otp:${email}:${code}`);
      store.otpCodes[email] = { codeHash, attempts: 0, expiresAt: now + OTP_TTL_MS, createdAt: now };
      persistStore();
      await deliverOtpEmail(email, code);
      return sendJson(res, 200, { ok: true, message: "OTP code sent.", expiresMinutes: 10 });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: err.message || "Failed to send OTP code." });
    }
  }

  if (url.pathname === "/api/auth/verify-otp" && req.method === "POST") {
    if (AUTH_MODE !== "email-otp" && AUTH_MODE !== "otp") {
      return sendJson(res, 400, { ok: false, error: "Email OTP is disabled on this board." });
    }
    try {
      const body = await readJsonBody(req);
      const email = normalizeEmail(body.email);
      const code = String(body.code || "").replace(/\s+/g, "");
      if (!email || !/^\d{6}$/.test(code)) {
        return sendJson(res, 400, { ok: false, error: "Enter a valid email and 6-digit code." });
      }
      if (!isEmailAllowed(email)) {
        return sendJson(res, 403, { ok: false, error: "This email is not authorized for this board." });
      }
      const rec = store.otpCodes[email];
      if (!rec || Number(rec.expiresAt) <= Date.now()) {
        return sendJson(res, 401, { ok: false, error: "Code expired or not found. Request a new code." });
      }
      const candidateHash = sha256Hex(`${getSessionSecret()}:otp:${email}:${code}`);
      if (!timingSafeEqualStr(rec.codeHash, candidateHash)) {
        rec.attempts = Number(rec.attempts || 0) + 1;
        if (rec.attempts >= OTP_MAX_ATTEMPTS) {
          delete store.otpCodes[email];
          persistStore();
          return sendJson(res, 401, { ok: false, error: "Too many wrong attempts. Request a new code." });
        }
        persistStore();
        return sendJson(res, 401, { ok: false, error: "Invalid OTP code." });
      }
      delete store.otpCodes[email];
      const setCookie = createSessionCookie(email, req);
      return sendJson(res, 200, { ok: true, email }, { "Set-Cookie": setCookie });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to verify OTP code." });
    }
  }

  if (url.pathname === "/api/auth/verify-totp" && req.method === "POST") {
    if (AUTH_MODE !== "totp" && AUTH_MODE !== "otp") {
      return sendJson(res, 400, { ok: false, error: "Authenticator TOTP is disabled on this board." });
    }
    const secret = (process.env.TOTP_SECRET || "").trim();
    if (!secret) {
      return sendJson(res, 503, { ok: false, error: "TOTP_SECRET is not configured." });
    }
    if (!(process.env.ALLOWED_EMAILS || "").trim()) {
      return sendJson(res, 503, { ok: false, error: "ALLOWED_EMAILS is not configured." });
    }
    try {
      const body = await readJsonBody(req);
      const code = String(body.code || "").replace(/\s+/g, "");
      const email = normalizeEmail(body.email);
      if (!email || !isEmailAllowed(email)) {
        return sendJson(res, 403, { ok: false, error: "This email is not authorized for this board." });
      }
      if (!claimTotpAttempt()) {
        return sendJson(res, 429, { ok: false, error: "Too many wrong attempts. Try again later." });
      }
      if (!verifyTotpCode(secret, code)) {
        return sendJson(res, 401, { ok: false, error: "Invalid 6-digit Authenticator code." });
      }
      store.totpLock = { attempts: 0, lockedUntil: 0 };
      const setCookie = createSessionCookie(email, req);
      return sendJson(res, 200, { ok: true, email }, { "Set-Cookie": setCookie });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to verify Authenticator code." });
    }
  }

  if (url.pathname === "/api/auth/logout" && req.method === "POST") {
    const session = readSession(req);
    if (session.tokenHash && store.sessions[session.tokenHash]) {
      delete store.sessions[session.tokenHash];
      persistStore();
    }
    return sendJson(res, 200, { ok: true }, {
      "Set-Cookie": buildSessionCookie("", 0, isSecureRequest(req))
    });
  }

  if (url.pathname === "/api/reset" && req.method === "DELETE") {
    const expectedKey = (process.env.RESET_KEY || "").trim();
    if (!expectedKey) {
      return sendJson(res, 403, { ok: false, error: "Reset is disabled until RESET_KEY is configured." });
    }
    const token = url.searchParams.get("confirm") || String(req.headers["x-reset-key"] || "");
    if (!timingSafeEqualStr(token, expectedKey)) {
      return sendJson(res, 403, { ok: false, error: "Invalid reset confirmation key." });
    }
    store.records = {};
    store.links = {};
    store.meta = {};
    persistStore();
    return sendJson(res, 200, { ok: true, message: "Checklist state reset." });
  }

  const session = readSession(req);
  if (!session.authenticated) {
    return sendJson(res, 401, { ok: false, error: "Authentication required.", authRequired: true });
  }

  if (url.pathname === "/api/state" && req.method === "GET") {
    return sendJson(res, 200, {
      ok: true,
      config: AUTH_MODE !== "none" ? PROJECT_CONFIG : undefined,
      userEmail: session.email || "",
      records: store.records,
      links: store.links,
      meta: store.meta || {},
      serverTime: new Date().toISOString()
    });
  }

  // Cleans up after a deleted custom row. Rows from project-config.json cannot be removed here.
  if (url.pathname === "/api/task" && req.method === "DELETE") {
    try {
      const body = await readJsonBody(req);
      const taskKey = typeof body.taskKey === "string" ? body.taskKey.trim() : "";
      if (!taskKey.startsWith("custom_") || taskKey.length > 120) {
        return sendJson(res, 400, { ok: false, error: "Only custom rows can be deleted." });
      }
      delete store.records[taskKey];
      persistStore();
      return sendJson(res, 200, { ok: true, taskKey });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to delete task." });
    }
  }

  if (url.pathname === "/api/task" && req.method === "PUT") {
    try {
      const body = await readJsonBody(req);
      const taskKey = typeof body.taskKey === "string" ? body.taskKey.trim() : "";
      if (!taskKey || taskKey.length > 120) {
        return sendJson(res, 400, { ok: false, error: "Invalid task key." });
      }
      const normalized = normalizeTaskStatus(body.status, Boolean(body.done));
      const pic = typeof body.pic === "string" ? body.pic.trim().slice(0, 80) : "";
      const note = typeof body.note === "string" ? body.note.slice(0, 300) : "";
      const fields = sanitizeFieldsMap(body.fields);
      const fallbackBy = session.email || "Team";
      const by = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : fallbackBy.slice(0, 60);
      const at = new Date().toISOString();
      const record = { done: normalized.done, status: normalized.status, pic, note, fields, by, at };
      store.records[taskKey] = record;
      persistStore();
      return sendJson(res, 200, { ok: true, taskKey, record });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to save task update." });
    }
  }

  if (url.pathname === "/api/meta" && req.method === "PUT") {
    try {
      const body = await readJsonBody(req);
      const metaKey = typeof body.metaKey === "string" ? body.metaKey.trim() : "";
      if (metaKey !== "custom_columns" && metaKey !== "custom_items") {
        return sendJson(res, 400, { ok: false, error: "Unsupported meta key." });
      }
      if (!Array.isArray(body.value)) {
        return sendJson(res, 400, { ok: false, error: "Meta value must be an array." });
      }
      const serialized = JSON.stringify(body.value);
      if (serialized.length > 100000) {
        return sendJson(res, 400, { ok: false, error: "Meta payload too large." });
      }
      store.meta = store.meta || {};
      store.meta[metaKey] = body.value;
      persistStore();
      return sendJson(res, 200, { ok: true, metaKey, value: body.value });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to save metadata." });
    }
  }

  if (url.pathname === "/api/link" && req.method === "PUT") {
    try {
      const body = await readJsonBody(req);
      const linkKey = typeof body.linkKey === "string" ? body.linkKey.trim() : "";
      if (!linkKey || linkKey.length > 120) {
        return sendJson(res, 400, { ok: false, error: "Invalid link key." });
      }
      const nextUrl = typeof body.url === "string" ? body.url.trim().slice(0, 1000) : "";
      if (!nextUrl) {
        delete store.links[linkKey];
        persistStore();
        return sendJson(res, 200, { ok: true, linkKey, link: null });
      }
      if (!isValidHttpUrl(nextUrl)) {
        return sendJson(res, 400, { ok: false, error: "URL must start with https:// or http://." });
      }
      const label = typeof body.label === "string" ? body.label.trim().slice(0, 120) : "";
      const isFinal = Boolean(body.isFinal);
      const fallbackBy = session.email || "Team";
      const by = typeof body.by === "string" && body.by.trim()
        ? body.by.trim().slice(0, 60)
        : fallbackBy.slice(0, 60);
      const at = new Date().toISOString();
      const link = { url: nextUrl, label, isFinal, by, at };
      store.links[linkKey] = link;
      persistStore();
      return sendJson(res, 200, { ok: true, linkKey, link });
    } catch (err) {
      return sendJson(res, 500, { ok: false, error: "Failed to save document link." });
    }
  }

  return sendJson(res, 404, { ok: false, error: "Endpoint not found." });
});

server.listen(PORT, HOST, () => {
  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : PORT;
  console.log(`Checklist server (${PROJECT_CONFIG.project.slug}) listening on http://${HOST}:${actualPort} (auth=${AUTH_MODE})`);
});
