import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeBalances, simplifyDebts } from "../lib/split.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "pisplit-test-"));
process.env.PISPLIT_DATA_DIR = tmpDir;
process.env.PI_VALIDATION_KEY = "test-pi-validation-key-123";

const { createServer } = await import("../server.mjs");

test("debt simplification minimizes transfers accurately", () => {
  const members = ["@a", "@b", "@c", "@d"];
  const expenses = [
    { paidBy: "@a", amount: 12, splitAmong: members }, // a:+9, b:-3, c:-3, d:-3
    { paidBy: "@b", amount: 4, splitAmong: members },  // a:+8, b:0,  c:-4, d:-4
  ];
  const bal = computeBalances(members, expenses, []);
  assert.deepEqual(bal, { "@a": 8, "@b": 0, "@c": -4, "@d": -4 });
  const transfers = simplifyDebts(bal);
  assert.equal(transfers.length, 2);
  assert.equal(transfers.reduce((s, t) => s + t.amount, 0), 8);
});

test("HTTP server serves Pi CSP headers, /validation-key.txt, /privacy, /api/qr.svg, and group/payment flows", async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // 1. Index + Pi CSP check (no X-Frame-Options)
    const home = await fetch(`${base}/`);
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("x-frame-options"), null);
    assert.match(home.headers.get("content-security-policy") || "", /frame-ancestors 'self' https:\/\/\*\.pinet\.com https:\/\/\*\.minepi\.com/);

    // 2. Domain validation key
    const vk = await fetch(`${base}/validation-key.txt`);
    assert.equal(vk.status, 200);
    assert.equal(await vk.text(), "test-pi-validation-key-123");

    // 3. Privacy Policy
    const priv = await fetch(`${base}/privacy`);
    assert.equal(priv.status, 200);
    assert.match(await priv.text(), /PiSplit Privacy Policy/);

    // 4. Scannable QR SVG
    const qr = await fetch(`${base}/api/qr.svg?text=${encodeURIComponent("https://pisplit.pinet.com/?group=bali-dinner")}`);
    assert.equal(qr.status, 200);
    assert.match(qr.headers.get("content-type") || "", /image\/svg\+xml/);
    assert.match(await qr.text(), /<svg/);

    // 5. Create group, add expense, approve & complete payment
    const gRes = await fetch(`${base}/api/groups`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "Jakarta Coffee", members: ["@wildan", "@budi"] }),
    });
    assert.equal(gRes.status, 201);
    const { group } = await gRes.json();

    const eRes = await fetch(`${base}/api/groups/${group.id}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: "Latte", paidBy: "@wildan", amount: 2.5, splitAmong: ["@wildan", "@budi"] }),
    });
    assert.equal(eRes.status, 201);
    const afterExp = (await eRes.json()).group;
    assert.equal(afterExp.transfers.length, 1);
    assert.equal(afterExp.transfers[0].amount, 1.25);

    const appRes = await fetch(`${base}/api/pi/payments/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId: "pay-test-1", groupId: group.id, from: "@budi", to: "@wildan", amount: 1.25 }),
    });
    assert.equal(appRes.status, 200);

    const compRes = await fetch(`${base}/api/pi/payments/complete`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paymentId: "pay-test-1", txid: "tx-abc-123", groupId: group.id, from: "@budi", to: "@wildan", amount: 1.25 }),
    });
    assert.equal(compRes.status, 200);
    const compData = await compRes.json();
    assert.equal(compData.group.transfers.length, 0);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
