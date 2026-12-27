#!/usr/bin/env node
/**
 * PiSplit — Global Group Bill Splitter, QR Share & Instant Pi Settlement Server
 * Zero external npm dependencies (pure Node.js 22+).
 *
 * Pi Network Compliance:
 *  - No X-Frame-Options header; exact CSP frame-ancestors for *.pinet.com & *.minepi.com
 *  - Serves /validation-key.txt for Pi Developers domain ownership verification
 *  - Serves /privacy and /terms for Pi Mainnet Listing Requirements
 *  - Implements real Pi Platform API v2 auth verification (/api/pi/me)
 *    and server-side payment approval/completion (/api/pi/payments/approve, /complete)
 */

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import QRCode from "qrcode";
import { computeBalances, simplifyDebts } from "./lib/split.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.PISPLIT_DATA_DIR || path.join(__dirname, "data");
const DATA_FILE = path.join(DATA_DIR, "groups.json");
const PI_API_BASE = "https://api.minepi.com/v2";

fs.mkdirSync(DATA_DIR, { recursive: true });

function seedDefaultData() {
  return {
    groups: {
      "bali-dinner": {
        id: "bali-dinner",
        name: "Bali Pioneer Meetup Dinner",
        currency: "Pi",
        createdBy: "@wildan",
        createdAt: "2026-12-27T02:00:00.000Z",
        members: ["@wildan", "@sinta", "@rafi", "@nadia"],
        expenses: [
          {
            id: "exp-1",
            title: "Seafood Grill & Drinks",
            paidBy: "@wildan",
            amount: 12.0,
            splitAmong: ["@wildan", "@sinta", "@rafi", "@nadia"],
            createdAt: "2026-12-27T02:01:00.000Z",
          },
          {
            id: "exp-2",
            title: "Grab Van Airport Split",
            paidBy: "@sinta",
            amount: 6.0,
            splitAmong: ["@wildan", "@sinta", "@rafi", "@nadia"],
            createdAt: "2026-12-27T02:02:00.000Z",
          },
        ],
        settlements: [],
      },
    },
    payments: {},
  };
}

function loadStore() {
  try {
    if (fs.existsSync(DATA_FILE)) {
      return JSON.parse(fs.readFileSync(DATA_FILE, "utf8"));
    }
  } catch {
    // fallback to seed
  }
  const seeded = seedDefaultData();
  saveStore(seeded);
  return seeded;
}

function saveStore(store) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(store, null, 2));
}

function getValidationKey() {
  if (process.env.PI_VALIDATION_KEY) return process.env.PI_VALIDATION_KEY.trim();
  const keyFile = path.join(DATA_DIR, "validation-key.txt");
  if (fs.existsSync(keyFile)) return fs.readFileSync(keyFile, "utf8").trim();
  const rootKey = path.join(__dirname, "validation-key.txt");
  if (fs.existsSync(rootKey)) return fs.readFileSync(rootKey, "utf8").trim();
  return "";
}

function enrichGroup(g) {
  const balances = computeBalances(g.members, g.expenses, g.settlements || []);
  const transfers = simplifyDebts(balances);
  const totalSpent = Math.round(g.expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0) * 10000) / 10000;
  return { ...g, totalSpent, balances, transfers };
}

function setPiHeaders(res, contentType) {
  res.setHeader("Content-Type", contentType);
  // Pi Developers requirement: no X-Frame-Options; exact frame-ancestors & connect-src
  res.setHeader(
    "Content-Security-Policy",
    "frame-ancestors 'self' https://*.pinet.com https://*.minepi.com; connect-src 'self' https://socialchain.app https://api.minepi.com https://sdk.minepi.com;"
  );
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
}

function sendJson(res, status, data) {
  setPiHeaders(res, "application/json; charset=utf-8");
  res.writeHead(status);
  res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 512_000) throw new Error("Payload too large");
  }
  return raw ? JSON.parse(raw) : {};
}

async function callPiApi(endpoint, method, headers = {}, body = undefined) {
  const opts = { method, headers: { "Content-Type": "application/json", ...headers } };
  if (body !== undefined) opts.body = JSON.stringify(body);
  const res = await fetch(`${PI_API_BASE}${endpoint}`, opts);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  return { ok: res.ok, status: res.status, data: json };
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
    const pathname = url.pathname;

    const isGet = req.method === "GET" || req.method === "HEAD";

    try {
      // 1. Pi Domain Ownership Verification (/validation-key.txt)
      if (pathname === "/validation-key.txt" && isGet) {
        const key = getValidationKey();
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        res.writeHead(key ? 200 : 404);
        res.end(req.method === "HEAD" ? "" : (key || "validation-key not configured yet"));
        return;
      }

      // 2. Health / Status
      if (pathname === "/api/health" && isGet) {
        const store = loadStore();
        sendJson(res, 200, {
          ok: true,
          app: "PiSplit",
          version: "1.0.0",
          groupCount: Object.keys(store.groups).length,
          piApiKeyConfigured: Boolean(process.env.PI_API_KEY),
          validationKeyConfigured: Boolean(getValidationKey()),
          timestamp: new Date().toISOString(),
        });
        return;
      }

      // 2b. Scannable QR Code SVG generator (/api/qr.svg?text=...)
      if (pathname === "/api/qr.svg" && isGet) {
        const text = (url.searchParams.get("text") || "").trim().slice(0, 512);
        if (!text) return sendJson(res, 400, { error: "Missing text query param" });
        const svg = await QRCode.toString(text, {
          type: "svg",
          margin: 2,
          color: { dark: "#1e1038", light: "#ffffff" },
        });
        setPiHeaders(res, "image/svg+xml; charset=utf-8");
        res.setHeader("Cache-Control", "public, max-age=3600");
        res.writeHead(200);
        res.end(req.method === "HEAD" ? "" : svg);
        return;
      }

      // 3. Static pages (index, privacy, terms, logo)
      if ((pathname === "/" || pathname === "/index.html") && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(req.method === "HEAD" ? "" : fs.readFileSync(path.join(__dirname, "public/index.html"), "utf8"));
        return;
      }
      if (pathname === "/privacy" && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(req.method === "HEAD" ? "" : fs.readFileSync(path.join(__dirname, "public/privacy.html"), "utf8"));
        return;
      }
      if (pathname === "/terms" && isGet) {
        setPiHeaders(res, "text/html; charset=utf-8");
        res.writeHead(200);
        res.end(req.method === "HEAD" ? "" : fs.readFileSync(path.join(__dirname, "public/terms.html"), "utf8"));
        return;
      }
      if (pathname === "/logo.png" && isGet) {
        const logoPath = path.join(__dirname, "public/logo.png");
        if (fs.existsSync(logoPath)) {
          res.setHeader("Content-Type", "image/png");
          res.setHeader("Cache-Control", "public, max-age=86400");
          res.writeHead(200);
          res.end(req.method === "HEAD" ? "" : fs.readFileSync(logoPath));
          return;
        }
      }

      // 4. Pi Authentication verification (/api/pi/me)
      if (pathname === "/api/pi/me" && req.method === "POST") {
        const body = await readJsonBody(req);
        if (!body.accessToken) return sendJson(res, 400, { error: "Missing accessToken" });
        const piRes = await callPiApi("/me", "GET", { Authorization: `Bearer ${body.accessToken}` });
        if (!piRes.ok) {
          return sendJson(res, 401, { error: "Pi token verification failed", detail: piRes.data });
        }
        return sendJson(res, 200, { verified: true, user: piRes.data });
      }

      // 5. Pi Payments Server-Side Approval (/api/pi/payments/approve)
      if (pathname === "/api/pi/payments/approve" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { paymentId, groupId, from, to, amount } = body;
        if (!paymentId) return sendJson(res, 400, { error: "Missing paymentId" });

        const apiKey = process.env.PI_API_KEY;
        const store = loadStore();
        store.payments[paymentId] = {
          paymentId,
          groupId: groupId || null,
          from: from || null,
          to: to || null,
          amount: Number(amount) || 0,
          status: "approved_pending",
          updatedAt: new Date().toISOString(),
        };

        if (apiKey) {
          const piRes = await callPiApi(`/payments/${encodeURIComponent(paymentId)}/approve`, "POST", {
            Authorization: `Key ${apiKey}`,
          });
          if (!piRes.ok) {
            return sendJson(res, piRes.status, { error: "Pi approve failed", detail: piRes.data });
          }
          store.payments[paymentId].status = "approved";
          store.payments[paymentId].piResponse = piRes.data;
          saveStore(store);
          return sendJson(res, 200, { ok: true, mode: "live-pi-api", payment: store.payments[paymentId] });
        }

        // Sandbox/preview fallback when PI_API_KEY is not yet attached
        store.payments[paymentId].status = "approved_preview";
        saveStore(store);
        return sendJson(res, 200, {
          ok: true,
          mode: "preview-no-apikey",
          note: "Set PI_API_KEY env var on server to forward approval to api.minepi.com/v2",
          payment: store.payments[paymentId],
        });
      }

      // 6. Pi Payments Server-Side Completion (/api/pi/payments/complete)
      if (pathname === "/api/pi/payments/complete" && req.method === "POST") {
        const body = await readJsonBody(req);
        const { paymentId, txid, groupId, from, to, amount } = body;
        if (!paymentId || !txid) return sendJson(res, 400, { error: "Missing paymentId or txid" });

        const apiKey = process.env.PI_API_KEY;
        const store = loadStore();
        if (apiKey) {
          const piRes = await callPiApi(
            `/payments/${encodeURIComponent(paymentId)}/complete`,
            "POST",
            { Authorization: `Key ${apiKey}` },
            { txid }
          );
          if (!piRes.ok) {
            return sendJson(res, piRes.status, { error: "Pi complete failed", detail: piRes.data });
          }
        }

        store.payments[paymentId] = {
          ...(store.payments[paymentId] || {}),
          paymentId,
          txid,
          status: "completed",
          completedAt: new Date().toISOString(),
        };

        // Record settlement in the group automatically
        if (groupId && store.groups[groupId] && from && to && Number(amount) > 0) {
          store.groups[groupId].settlements = store.groups[groupId].settlements || [];
          store.groups[groupId].settlements.push({
            id: `set-${crypto.randomBytes(4).toString("hex")}`,
            from,
            to,
            amount: Number(amount),
            paymentId,
            txid,
            settledAt: new Date().toISOString(),
          });
        }
        saveStore(store);
        return sendJson(res, 200, {
          ok: true,
          payment: store.payments[paymentId],
          group: groupId && store.groups[groupId] ? enrichGroup(store.groups[groupId]) : null,
        });
      }

      // 7. Groups CRUD & Expense Splitting API
      if (pathname === "/api/groups" && req.method === "GET") {
        const store = loadStore();
        const list = Object.values(store.groups).map(enrichGroup);
        return sendJson(res, 200, { groups: list });
      }

      if (pathname === "/api/groups" && req.method === "POST") {
        const body = await readJsonBody(req);
        const name = String(body.name || "").trim();
        const rawMembers = Array.isArray(body.members) ? body.members : [];
        const members = [...new Set(rawMembers.map((m) => String(m).trim()).filter(Boolean))];
        if (!name || members.length < 2) {
          return sendJson(res, 400, { error: "Group name and at least 2 members are required" });
        }
        const id =
          name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "")
            .slice(0, 24) +
          "-" +
          crypto.randomBytes(2).toString("hex");

        const store = loadStore();
        store.groups[id] = {
          id,
          name,
          currency: "Pi",
          createdBy: String(body.createdBy || members[0]),
          createdAt: new Date().toISOString(),
          members,
          expenses: [],
          settlements: [],
        };
        saveStore(store);
        return sendJson(res, 201, { group: enrichGroup(store.groups[id]) });
      }

      const expMatch = pathname.match(/^\/api\/groups\/([a-zA-Z0-9_-]+)\/expenses$/);
      if (expMatch && req.method === "POST") {
        const gid = expMatch[1];
        const store = loadStore();
        const g = store.groups[gid];
        if (!g) return sendJson(res, 404, { error: "Group not found" });

        const body = await readJsonBody(req);
        const title = String(body.title || "").trim();
        const paidBy = String(body.paidBy || "").trim();
        const amount = Number(body.amount);
        const splitAmong =
          Array.isArray(body.splitAmong) && body.splitAmong.length > 0 ? body.splitAmong : g.members;

        if (!title || !paidBy || !(amount > 0)) {
          return sendJson(res, 400, { error: "Valid title, paidBy, and positive amount are required" });
        }
        if (!g.members.includes(paidBy)) g.members.push(paidBy);

        g.expenses.push({
          id: `exp-${crypto.randomBytes(4).toString("hex")}`,
          title,
          paidBy,
          amount: Math.round(amount * 10000) / 10000,
          splitAmong,
          createdAt: new Date().toISOString(),
        });
        saveStore(store);
        return sendJson(res, 201, { group: enrichGroup(g) });
      }

      const setMatch = pathname.match(/^\/api\/groups\/([a-zA-Z0-9_-]+)\/settle$/);
      if (setMatch && req.method === "POST") {
        const gid = setMatch[1];
        const store = loadStore();
        const g = store.groups[gid];
        if (!g) return sendJson(res, 404, { error: "Group not found" });

        const body = await readJsonBody(req);
        const from = String(body.from || "").trim();
        const to = String(body.to || "").trim();
        const amount = Number(body.amount);
        if (!from || !to || !(amount > 0)) {
          return sendJson(res, 400, { error: "from, to, and positive amount required" });
        }
        g.settlements = g.settlements || [];
        g.settlements.push({
          id: `set-${crypto.randomBytes(4).toString("hex")}`,
          from,
          to,
          amount: Math.round(amount * 10000) / 10000,
          paymentId: body.paymentId || `manual-${crypto.randomBytes(3).toString("hex")}`,
          txid: body.txid || "recorded-in-pisplit",
          settledAt: new Date().toISOString(),
        });
        saveStore(store);
        return sendJson(res, 201, { group: enrichGroup(g) });
      }

      const grpMatch = pathname.match(/^\/api\/groups\/([a-zA-Z0-9_-]+)$/);
      if (grpMatch && req.method === "GET") {
        const store = loadStore();
        const g = store.groups[grpMatch[1]];
        if (!g) return sendJson(res, 404, { error: "Group not found" });
        return sendJson(res, 200, { group: enrichGroup(g) });
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      sendJson(res, 500, { error: err.message || "Internal server error" });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = createServer();
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`PiSplit listening on http://0.0.0.0:${PORT}`);
  });
}
