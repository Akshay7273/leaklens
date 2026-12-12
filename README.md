# LeakLens — India's PII & secret firewall, in your browser

![theme](https://img.shields.io/badge/theme-Developer_Tools_%26_Infra-0f1621) *(no actual badge is loaded — everything in this repo is offline)*

LeakLens is a **single-file, 100%-local leak scanner** for Indian personal data and API secrets. Paste a `.env`, JSON, logs, code, or a chat export — and instantly see every Aadhaar, PAN, GSTIN, IFSC, UPI VPA, mobile number, card number and API secret in the text, **validated with real checksums** (not just regex), explained in plain English, and redacted in one click.

> 🔒 **100% local — nothing leaves your browser.** No CDN, no fonts, no analytics, no network calls of any kind. DPDP Act 2023 "data minimisation" is one keystroke away.

---

## What it does

| Capability | Detail |
|---|---|
| **Aadhaar** | 12 digits (continuous or `4-4-4` spaced), first digit 2–9, **Verhoeff checksum must pass** — checksum-fail numbers are suppressed as false positives. Severity: critical |
| **PAN** | `[A-Z]{5}[0-9]{4}[A-Z]` with the **4th-char entity type validated & named** (`P` Individual, `C` Company, `H` HUF, `F` Firm, `G` Govt…). Invalid entity → not reported. Critical |
| **GSTIN** | State code 01–38, embedded PAN validated (entity named), **mod-36 checksum verified**. Checksum fail → still reported, `valid=false`, medium severity |
| **IFSC** | `AAAA0XXXXXX` shape. Medium |
| **UPI VPA** | Only **known PSP/bank handles** (okhdfcbank, okicici, oksbi, okaxis, paytm, ybl, apl, ibl, upi, …30 handles). Plain emails are never mis-flagged. High |
| **Indian mobile** | `+91`/`91`/`0` prefixes, 10 digits starting 6–9, never double-reported inside an Aadhaar. Medium |
| **Email** | Standard detection, low severity |
| **Cards** | 13–19 digits, **Luhn must pass**; **RuPay BINs (60, 65, 81, 82, 508) named in the explanation**. Critical |
| **Secrets** | `sk-…` (OpenAI), `ghp_`/`github_pat_`, `AKIA…` (AWS), `xox…-` (Slack), `AIza…` (Google), `rzp_live_`/`rzp_test_` (Razorpay), `sk_live_`/`pk_live_` (Stripe), `-----BEGIN … PRIVATE KEY-----`, JWTs, and generic `KEY=VALUE` / `"password": "…"` assignments gated by **Shannon entropy ≥ 3.5 and length ≥ 12** |

Plus:
- **Overlap resolution** — longest / most-specific finding wins (a PAN inside a GSTIN, or mobile digits inside an Aadhaar, are reported once), output sorted by start.
- **Context boost** — keywords like `aadhaar`, `password`, `api_key` within ±40 chars raise confidence and are cited in the `why`.
- **Safety score** — 0–100 with grades A–F and severity counts.
- **Redaction studio** — Mask (keeps last 4 chars), Token (`[AADHAAR_1]`, same value → same token), Remove — with copy & download safe-file (`.env.example`-style).

## Who it's for

- **Devs shipping to production** — catch leaked keys before they reach GitHub.
- **Support / ops teams** — sharing screenshots or logs without doxxing customers.
- **Compliance folks** — a DPDP-2023-aware "minimise before you share" workflow that runs offline, suitable for air-gapped environments.

## Tech

- **Vanilla JS + CSS in one `index.html`** — no build step, no dependencies, no external requests (works from `file://` and GitHub Pages).
- Engine = pure functions between `/* ENGINE START */` / `/* ENGINE END */` markers, exposing a global `LeakLens` object: `scan`, `redact`, `score`, plus `isValidAadhaar`, `isValidGSTIN`, `isValidPAN`, `isValidIFSC`, `isValidUPI`, `isValidIndianMobile`, `luhn`, `entropy` and checksum helpers (`aadhaarCheckDigit`, `gstinCheckChar`, `luhnCheckDigit`).
- Checksums implemented from first principles: **Verhoeff** (dihedral group D5 table), **Luhn**, **GSTIN mod-36**, plus a Shannon-entropy gate for heuristic secret detection.

## Run

```bash
# just open it
open index.html          # macOS
xdg-open index.html      # Linux
# or visit the GitHub Pages URL — works identically
```

Or serve it (not required):

```bash
python3 -m http.server 8000   # → http://localhost:8000
```

Then hit **⚡ Load sample leak** for a realistic fake `.env` + chat export. All sample data is **synthetic** and checksum-valid by construction (generated at runtime with the engine's own validators).

## Test

```bash
node tests/engine.test.js
```

- No dependencies. Exit code 0 on pass. Prints `PASS / FAIL / TOTAL`.
- **The tests load the real shipped engine out of `index.html`** (regex-extract between the engine markers and `new Function` it) — they test the code that ships, not a copy.
- 64 cases covering: valid/invalid Aadhaar checksums, PAN entity types, GSTIN checksum-fail & bad state codes, IFSC shapes, UPI known/unknown handles, emails-vs-UPI, mobile prefixes, Luhn pass/fail, all RuPay BINs, every secret prefix family, the entropy gate, overlap resolution, all three redaction modes, score/grade boundaries, empty and 100 KB inputs (perf sanity: < 1 s).

## Privacy note

LeakLens performs **zero network I/O** — you can verify with your OS network monitor or by loading the page from `file://` with Wi-Fi off. Text you scan never leaves the tab: no storage, no telemetry, no error reporting. File drops are read with `FileReader`, in memory. The sample file contains only synthetic check-digit-valid data — never use real personal data in demos or tests.
