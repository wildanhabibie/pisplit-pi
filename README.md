# PiSplit — Global Group Bill Splitter, QR Share & Instant Pi Settlement

Built for the **Pi Next Hackathon (2026–2027)** to bring everyday peer-to-peer group expense splitting and instant Pi settlement to Pi Network's 60M+ Pioneers.

- **Live App (HTTPS / PiNet Ready):** https://pisplit-calzx.sprites.app
- **Privacy Policy:** https://pisplit-calzx.sprites.app/privacy
- **Terms of Service:** https://pisplit-calzx.sprites.app/terms
- **1024×1024 App Icon:** [`public/logo.png`](public/logo.png)
- **Demo Video (1m 48s):** [`demo/pisplit-demo.mp4`](demo/pisplit-demo.mp4)

## Why PiSplit?

Group dinners, shared trips, roommates, and local Pioneer meetups all face the same awkward problem: tracking who paid what and settling up across different banks or currencies. **PiSplit** turns any group bill into a 1-tap Pi settlement flow:

1. **Sign in with Pi (`Pi.authenticate`)** — Passwordless login with your Pi username inside Pi Browser, plus seamless PiNet preview for friends on any standard mobile browser.
2. **Minimal-Transfer Settlement Engine** — Greedy min-cash-flow algorithm (`lib/split.mjs`) reduces tangled group IOUs to the fewest possible Pi transfers.
3. **1-Tap Pi Payments (`Pi.createPayment`)** — Full server-side approval (`/api/pi/payments/approve`) and completion (`/api/pi/payments/complete`) against `https://api.minepi.com/v2` automatically records the `txid` and updates group balances.
4. **Instant Scannable QR Codes (`/api/qr.svg`)** — Generate real ISO/IEC 18004 QR codes for any group invite link or individual settlement request right at the table.
5. **Pi Browser & PiNet Compliant** — No `X-Frame-Options`, exact `frame-ancestors 'self' https://*.pinet.com https://*.minepi.com`, `/validation-key.txt` domain ownership endpoint, and persistent storage.

## Preview

![PiSplit Live UI with Scannable QR Modal](assets/preview-qr.png)

## Quick Start & Tests

```bash
npm install
npm test     # Runs unit tests (min-cash-flow) + live HTTP/CSP/QR/Pi-payment integration tests
npm start    # Starts server on http://0.0.0.0:8080
```
