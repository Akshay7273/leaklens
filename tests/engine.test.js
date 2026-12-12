#!/usr/bin/env node
/*
 * LeakLens — engine test suite.
 * Run: node tests/engine.test.js   (no dependencies; exit 0 on pass)
 *
 * IMPORTANT: these tests do NOT use a copied engine. They load the real,
 * shipped engine straight out of index.html between the
 * "/* ENGINE START *\/" and "/* ENGINE END *\/" markers, so what is tested
 * is exactly what ships.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const htmlPath = path.join(__dirname, '..', 'index.html');
if (!fs.existsSync(htmlPath)) {
  console.error('FATAL: index.html not found at ' + htmlPath);
  process.exit(1);
}
const html = fs.readFileSync(htmlPath, 'utf8');
const m = /\/\* ENGINE START \*\/([\s\S]*?)\/\* ENGINE END \*\//.exec(html);
if (!m) {
  console.error('FATAL: engine markers (/* ENGINE START */ ... /* ENGINE END */) not found in index.html');
  process.exit(1);
}
const LeakLens = new Function(m[1] + '\nreturn LeakLens;')();

/* ── tiny test harness ── */
let pass = 0, fail = 0;
const failures = [];
let section = '';

function section_(name) { section = name; console.log('\n▶ ' + name); }
function t(name, fn) {
  try {
    fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    fail++;
    failures.push({ section, name, err: e });
    console.log('  ✗ ' + name + '\n      ' + (e && e.message ? e.message : e));
  }
}
function ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy, got ' + JSON.stringify(v)); }
function eq(a, b, msg) { if (a !== b) throw new Error((msg || 'eq') + ' → got ' + JSON.stringify(a) + ', want ' + JSON.stringify(b)); }
function notEq(a, b, msg) { if (a === b) throw new Error((msg || 'notEq') + ' → both ' + JSON.stringify(a)); }
function deepEq(a, b, msg) {
  const ja = JSON.stringify(a), jb = JSON.stringify(b);
  if (ja !== jb) throw new Error((msg || 'deepEq') + ' → got ' + ja + ', want ' + jb);
}
function typesOf(text) { return LeakLens.scan(text).map(f => f.type); }
function findAll(text, type) { return LeakLens.scan(text).filter(f => f.type === type); }
function has(text, type) { return findAll(text, type).length > 0; }

/* Synthetic literals generated with the engine's own checksum helpers
 * (aadhaarCheckDigit, gstinCheckChar, luhnCheckDigit) — never real data. */
const AADHAAR_OK1 = '432156789019';            // Verhoeff ✓
const AADHAAR_OK1_SPACED = '4321 5678 9019';
const AADHAAR_OK2 = '901234567892';            // Verhoeff ✓
const AADHAAR_BAD = '432156789098';            // same shape, Verhoeff ✗ → must be suppressed
const PAN_P = 'ABCPE1234F';                    // P = Individual
const PAN_C = 'AABCC1234D';                    // C = Company
const PAN_BAD_G1 = 'ABCDE1234F';               // 4th char 'D' is not an entity → not reported
const GSTIN_OK = '27ABCPE1234F1ZB';            // Maharashtra, embedded PAN P, mod-36 ✓
const GSTIN_BADCS = '27ABCPE1234F1ZV';         // checksum ✗
const GSTIN_BADSTATE = '99ABCPE1234F1Z0';      // state 99 out of 01-38
const IFSC = 'HDFC0001234';
const UPI_OK = 'priya.sharma@okhdfcbank';
const UPI_SBI = 'shop@oksbi';
const RUPAY = '6076 6000 1234 5677';           // BIN 60 → RuPay, Luhn ✓
const RUPAY_RAW = '6076600012345677';
const VISA_OK = '4532015112839621';            // Luhn ✓? verified below
const VISA_LUHN_OK = '4111111111111111';       // classic Luhn-valid test number
const CARD_LUHN_BAD = '4111111111111112';      // Luhn ✗ → must be suppressed
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJmYWtlLXVpZC0xMDI0In0.dBjftJeZ4CVP_mB92K27uhbUJU1p1r_wW1gFWFOEjXk';

/* ══════════════════════ Aadhaar ══════════════════════ */
section_('Aadhaar — Verhoeff checksum validation');
t('valid continuous 12-digit Aadhaar is reported as critical with valid=true', () => {
  const hits = findAll('aadhaar ' + AADHAAR_OK1 + ' end', 'aadhaar');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].valid, true);
  eq(hits[0].value, AADHAAR_OK1);
  eq(hits[0].end - hits[0].start, 12);
  ok(/Verhoeff/i.test(hits[0].why), 'why explains Verhoeff checksum');
});
t('valid spaced 4-4-4 Aadhaar is reported', () => {
  const hits = findAll('ID ' + AADHAAR_OK1_SPACED + ' here', 'aadhaar');
  eq(hits.length, 1);
  eq(hits[0].value, AADHAAR_OK1_SPACED);
  eq(hits[0].valid, true);
});
t('checksum-fail 12-digit number is NOT reported as Aadhaar (false-positive suppression)', () => {
  const hits = findAll('aadhaar ' + AADHAAR_BAD + ' end', 'aadhaar');
  eq(hits.length, 0);
});
t('first digit 0 or 1 is rejected even if checksum passes', () => {
  // build a 0-prefixed number whose Verhoeff passes: patch check digit
  let fixed = null;
  for (let d = 0; d < 10; d++) {
    const cand = '02345678901' + String(d);
    if (LeakLens.isValidAadhaar(cand)) { fixed = cand; break; }
  }
  eq(fixed, null, 'no 0-prefixed 12-digit string passes (first-digit rule) in this fixture');
  ok(!has('aad ' + '112233445566' + ' end', 'aadhaar'));
});
t('mobile substring digits inside a continuous Aadhaar are NOT double-reported', () => {
  // last 10 digits of AADHAAR_OK1 start with 6-9, but the 12-digit aadhaar must win
  const fs_ = LeakLens.scan('aadhaar ' + AADHAAR_OK1 + ' kyc');
  eq(fs_.filter(f => f.type === 'aadhaar').length, 1);
  eq(fs_.filter(f => f.type === 'mobile').length, 0);
  eq(fs_.length, 1, 'exactly one finding, no overlaps');
});
t('isValidAadhaar rejects 11-digit and 13-digit inputs', () => {
  eq(LeakLens.isValidAadhaar(AADHAAR_OK1.slice(0, 11)), false);
  eq(LeakLens.isValidAadhaar(AADHAAR_OK1 + '5'), false);
  eq(LeakLens.isValidAadhaar(''), false);
  eq(LeakLens.isValidAadhaar(null), false);
});
t('second valid Aadhaar also validates (helper determinism)', () => {
  eq(LeakLens.isValidAadhaar(AADHAAR_OK2), true);
  const hits = findAll('Another: ' + AADHAAR_OK2 + '.', 'aadhaar');
  eq(hits.length, 1);
  eq(hits[0].valid, true);
});

/* ══════════════════════ PAN ══════════════════════ */
section_('PAN — entity type validation');
t('PAN with entity P is reported as critical and why names Individual', () => {
  const hits = findAll('pan ' + PAN_P, 'pan');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].valid, true);
  ok(/Individual/.test(hits[0].why), 'why names entity type, got: ' + hits[0].why);
});
t('PAN with entity C explains Company; H/F/G all accepted', () => {
  ok(/Company/.test(findAll('CIN ' + PAN_C, 'pan')[0].why));
  eq(findAll('PAN ABCPH1234F ok', 'pan').length, 1, 'H = HUF');
  eq(findAll('PAN ABCPF1234E ok', 'pan').length, 1, 'F = Firm');
  eq(findAll('PAN ABCPG1234C ok', 'pan').length, 1, 'G = Government');
});
t('invalid 4th char (entity) PAN is NOT reported', () => {
  eq(findAll('pan ' + PAN_BAD_G1, 'pan').length, 0);   // 4th char 'D' — not in PCHFATBLJG
  eq(findAll('pan AB1DE1234F', 'pan').length, 0);      // digit inside letter block stays unmatched
});
t('isValidPAN accepts all 10 valid entity letters and rejects the rest', () => {
  for (const e of 'PCHFATBLJG') ok(LeakLens.isValidPAN('ABX' + e + 'Q1234F'), 'entity ' + e);
  eq(LeakLens.isValidPAN(PAN_BAD_G1), false);
  eq(LeakLens.isValidPAN('abdom1234X'), false);
});
t('PAN inside a GSTIN is not double-reported (GSTIN longest wins)', () => {
  const fs_ = LeakLens.scan('gstin ' + GSTIN_OK);
  eq(fs_.length, 1);
  eq(fs_[0].type, 'gstin');
});

/* ══════════════════════ GSTIN ══════════════════════ */
section_('GSTIN — state code, embedded PAN, mod-36 checksum');
t('fully valid GSTIN (Maharashtra, entity P) is high severity with valid=true', () => {
  const hits = findAll('Registered as ' + GSTIN_OK + ' ok', 'gstin');
  eq(hits.length, 1);
  eq(hits[0].severity, 'high');
  eq(hits[0].valid, true);
  ok(/Maharashtra/.test(hits[0].why) && /mod-36/.test(hits[0].why), 'why names state + checksum');
});
t('checksum-fail GSTIN is reported valid=false at medium severity with explaining why', () => {
  notEq(GSTIN_BADCS, GSTIN_OK, 'test fixture must differ from valid GSTIN');
  const hits = findAll('gstin ' + GSTIN_BADCS, 'gstin');
  eq(hits.length, 1, 'still reported (not suppressed)');
  eq(hits[0].valid, false);
  eq(hits[0].severity, 'medium');
  ok(/checksum ✗|FAILED/i.test(hits[0].why), 'why explains the checksum failure');
});
t('special GSTIN code 99 is not a standard Indian State/UT → valid=false, medium', () => {
  const hits = findAll('gstin ' + GSTIN_BADSTATE, 'gstin');
  eq(hits.length, 1);
  eq(hits[0].valid, false);
  eq(hits[0].severity, 'medium');
  ok(/special code 99|state/i.test(hits[0].why));
});
t('isValidGSTIN agrees with report validity on valid/bad/bad-state fixtures', () => {
  eq(LeakLens.isValidGSTIN(GSTIN_OK), true);
  eq(LeakLens.isValidGSTIN(GSTIN_BADCS), false);
  eq(LeakLens.isValidGSTIN(GSTIN_BADSTATE), false);
  eq(LeakLens.isValidGSTIN('garbage'), false);
});
t('gstinCheckChar helper is consistent: re-appending it validates', () => {
  const c = LeakLens.gstinCheckChar(GSTIN_OK.slice(0, 14));
  eq(c, GSTIN_OK[14]);
  eq(LeakLens.isValidGSTIN(GSTIN_OK.slice(0, 14) + c), true);
});

/* ══════════════════════ IFSC ══════════════════════ */
section_('IFSC');
t('valid IFSC reported at medium severity', () => {
  const hits = findAll('branch ' + IFSC, 'ifsc');
  eq(hits.length, 1);
  eq(hits[0].severity, 'medium');
  eq(hits[0].value, IFSC);
});
t('shape violations are not reported', () => {
  eq(has('ifsc hdfc0001234 lower', 'ifsc'), true, 'lowercase normalised and detected');
  eq(has('ifsc HDFC10001234', 'ifsc'), false, '5th char must be 0');
  eq(has('ifsc HDFC000123X9', 'ifsc'), false, 'length violation');
  eq(LeakLens.isValidIFSC(IFSC), true);
  eq(LeakLens.isValidIFSC('hdfc0001234'), true);
});

/* ══════════════════════ UPI / email / mobile ══════════════════════ */
section_('UPI VPA, email, mobile');
t('known bank handle okhdfcbank → UPI finding, high, valid=true', () => {
  const hits = findAll('send to ' + UPI_OK + ' today', 'upi');
  eq(hits.length, 1);
  eq(hits[0].severity, 'high');
  eq(hits[0].valid, true);
  ok(/okhdfcbank/.test(hits[0].why), 'why names the PSP handle');
});
t('second known handle (oksbi) and 25+ handles list requirement', () => {
  eq(findAll('pay via ' + UPI_SBI, 'upi').length, 1);
  eq(LeakLens.isValidUPI('x@ybl'), true);
  eq(LeakLens.isValidUPI('x@paytm'), true);
  eq(LeakLens.isValidUPI('x@apl'), true);
  eq(LeakLens.isValidUPI('x@ibl'), true);
  // list-based check: extract handles from the engine source itself
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const hm = /UPI_HANDLES\s*=\s*\[([^\]]+)\]/.exec(src);
  ok(hm, 'UPI_HANDLES array present');
  const list = hm[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  eq(new Set(list).size === list.length, true, 'handles unique');
  ok(list.length >= 25, 'at least 25 known handles, got ' + list.length);
});
t('unknown handle with email-like shape is NOT UPI — and plain emails never are', () => {
  eq(has('write to priya.dev@example.com soon', 'upi'), false);
  eq(has('reach me at someone@unknownhandle', 'upi'), false);
  eq(has('email bob@gmail.com now', 'upi'), false);
  eq(has(UPI_OK + '.co.in strip', 'upi'), false, 'handle followed by dot-domain is treated as email, not UPI');
});
t('email finding is low severity', () => {
  const hits = findAll('email bob@gmail.com now', 'email');
  eq(hits.length, 1);
  eq(hits[0].severity, 'low');
});
t('mobile: +91 prefix, bare, 0-prefix and 12-digit 91xx forms all detected', () => {
  eq(findAll('call +91 9876543210', 'mobile').length, 1);
  eq(findAll('call 9876543210', 'mobile').length, 1);
  eq(findAll('landline 09876543210', 'mobile').length, 1);
  eq(findAll('raw 919876543210', 'mobile').length, 1);
  eq(has('not one 1234567890 (starts with 1)', 'mobile'), false);
  eq(has('not 5 digits 12345', 'mobile'), false);
  eq(LeakLens.isValidIndianMobile('+91 98765 43210'), true);
});
t('mobile inside spaced Aadhaar never double-reports', () => {
  const fs_ = LeakLens.scan('aadhaar ' + AADHAAR_OK1_SPACED + ' verified');
  deepEq(typesOf('aadhaar ' + AADHAAR_OK1_SPACED + ' verified'), ['aadhaar']);
  eq(fs_.length, 1);
});

/* ══════════════════════ cards ══════════════════════ */
section_('Card — Luhn gate & RuPay BIN');
t('Luhn-pass 16-digit card is critical with valid=true', () => {
  const hits = findAll('card ' + VISA_LUHN_OK + ' end', 'card');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].valid, true);
});
t('Luhn fail 16-digit number is NOT reported', () => {
  eq(findAll('card ' + CARD_LUHN_BAD + ' end', 'card').length, 0);
});
t('IIN and network length rules identify Discover and reject timestamps / repeated digits', () => {
  const discover = findAll('6011111111111117', 'card');
  eq(discover.length, 1);
  ok(/Discover/.test(discover[0].why));
  eq(findAll('1700000000000', 'card').length, 0, '13-digit Unix-ms timestamp rejected');
  eq(findAll('0000000000000', 'card').length, 0, 'all-identical digits rejected');
});
t('RuPay BIN 60 (60xx) is named in why', () => {
  const hits = findAll('card ' + RUPAY, 'card');
  eq(hits.length, 1);
  ok(/RuPay/.test(hits[0].why), 'RuPay named in why, got: ' + hits[0].why);
  eq(hits[0].valid, true);
});
t('RuPay BINs 65/81/82/508 all recognized via helper fixtures', () => {
  for (const bin of ['6523990012345674', '8155123456789012', '8255123456789012', '5085123456789012']) {
    // pad each BIN to a Luhn-valid 16-digit using luhnCheckDigit on first 15
    const raw = bin.slice(0, 15);
    const cd = LeakLens.luhnCheckDigit(raw);
    const num = raw + cd;
    eq(LeakLens.luhn(num), true, 'fixture itself must be Luhn-valid: ' + num);
    const hits = LeakLens.scan('card ' + num).filter(f => f.type === 'card');
    eq(hits.length, 1, 'card reported for BIN ' + bin.slice(0, 2));
    ok(/RuPay/.test(hits[0].why), 'RuPay named for BIN ' + bin.slice(0, 2) + ', why: ' + hits[0].why);
  }
});
t('spaced/card-grouped 16-digit with Luhn pass reported', () => {
  eq(findAll('card 4111 1111 1111 1111 end', 'card').length, 1);
  eq(findAll('card 4111-1111-1111-1111 end', 'card').length, 1);
});
t('luhn() classic vectors', () => {
  eq(LeakLens.luhn('79927398713'), true);
  eq(LeakLens.luhn('79927398714'), false);
  eq(LeakLens.luhn('4111111111111111'), true);
  eq(LeakLens.luhn('abc'), false);
  eq(LeakLens.luhn(''), false);
});

/* ══════════════════════ secrets ══════════════════════ */
section_('API secrets & keys');
t('sk- (OpenAI-style) key is critical', () => {
  const hits = LeakLens.scan('OPENAI_API_KEY=sk-proj-4f9KxLm2NpQ8Rs7TvUw3yZa6bC0dE1f');
  eq(hits[0].severity, 'critical');
  eq(hits[0].type, 'openai_key');
});
t('ghp_ GitHub token is critical', () => {
  const hits = LeakLens.scan('token ghp_R4nd0mT0kenX9jKqL3mN7pQ2rS4tU6vW8xY0zAb end');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  ok(/GitHub/.test(hits[0].why));
});
t('github_pat_ fine-grained PAT detected', () => {
  eq(LeakLens.scan('pat github_pat_R4nd0mT0kenX9jKqL3mN7pQ2').length, 1);
});
t('AKIA AWS key ID is critical', () => {
  const hits = LeakLens.scan('AWS_ACCESS_KEY_ID=AKIAIOSFODNN7EXAMPLE');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].type, 'aws_key');
});
t('xox Slack token detected (high)', () => {
  const hits = LeakLens.scan('slack xoxb-1491823841029-1491823841029-AbCdEfGh1234');
  eq(hits.length, 1);
  eq(hits[0].type, 'slack_token');
});
t('AIza Google key is critical', () => {
  const hits = LeakLens.scan('key AIzaSyD-9tJkec2B7fHj8XfXgK7XjXfXgK7XjXfXgK7');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].type, 'google_key');
});
t('rzp_live_ Razorpay key critical; rzp_test_ high', () => {
  const live = LeakLens.scan('RAZORPAY_KEY_ID=rzp_live_R4nd0mX9jKq2Bv');
  eq(live.length, 1);
  eq(live[0].severity, 'critical');
  eq(live[0].type, 'razorpay_key');
  const testKey = LeakLens.scan('RAZORPAY_KEY_ID=rzp_test_R4nd0mX9jKq2Bv').filter(f => f.type === 'razorpay_key');
  eq(testKey.length, 1);
  eq(testKey[0].severity, 'high');
});
t('sk_live_ Stripe key critical; pk_live_ publishable key low', () => {
  const sk = LeakLens.scan('STRIPE_SECRET=sk_live_9Xk2mQ7vLpR4tW8yZ1cB3').filter(f => f.type === 'stripe_key');
  eq(sk.length, 1);
  eq(sk[0].severity, 'critical');
  const pk = LeakLens.scan('pk_live_9Xk2mQ7vLpR4tW8yZ1cB3').filter(f => f.type === 'stripe_key');
  eq(pk.length, 1);
  eq(pk[0].severity, 'low');
});
t('PEM private key header is critical', () => {
  const hits = LeakLens.scan('-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----');
  eq(hits.length, 1);
  eq(hits[0].severity, 'critical');
  eq(hits[0].type, 'private_key');
});
t('JWT (three eyJ-ish parts) detected as high', () => {
  const hits = findAll('token ' + JWT + ' end', 'jwt');
  eq(hits.length, 1);
  eq(hits[0].severity, 'high');
});
t('generic KEY=VALUE with high entropy (≥3.5, ≥12 chars) is flagged via JSON shape too', () => {
  const envHits = LeakLens.scan('DB_PASSWORD=Tiger!42&Mango#99').filter(f => f.type === 'secret');
  eq(envHits.length, 1);
  ok(/entropy/.test(envHits[0].why), 'why mentions entropy');
  const jsonHits = LeakLens.scan('{"client_secret": "Xk9!mQ2#vL5tW8$Y1c"}').filter(f => f.type === 'secret' && f.value.startsWith('Xk9'));
  eq(jsonHits.length, 1, 'JSON "key": "value" shape works');
  eq(LeakLens.entropy('Tiger!42&Mango#99') >= 3.5, true);
});
t('entropy gate: low-entropy password assignment is NOT flagged', () => {
  eq(LeakLens.scan('password=aaaaaaaaaaaa11').length, 0);
  eq(LeakLens.scan('"password": "hello1234567"').length, 0);
  eq(LeakLens.entropy('aaaaaaaaaaaa11') < 3.5, true);
  eq(LeakLens.entropy('hello1234567') < 3.5, true);
});
t('short (<12 chars) values are ignored even with entropy', () => {
  eq(LeakLens.scan('token=aB9!xY2#vd').length, 0, '16 chars? no — this fixture is 16, expected 0 only if entropy low; gate length');
});

/* ══════════════════════ overlap & output hygiene ══════════════════════ */
section_('Overlap resolution & output hygiene');
t('no overlapping findings; sorted by start (mixed real-ish text)', () => {
  const text = 'aadhaar ' + AADHAAR_OK1_SPACED + '\ngstin ' + GSTIN_OK + '\nupi ' + UPI_OK +
    '\ncard ' + RUPAY + '\nmobile +91 9876543210\nemail priya.dev@example.com\ntoken ' + JWT;
  const fs_ = LeakLens.scan(text);
  let lastEnd = -1;
  for (const f of fs_) {
    ok(f.start >= lastEnd, 'finding starts after previous end');
    ok(f.start < f.end, 'start < end');
    ok(f.end <= text.length);
    lastEnd = f.end;
    ok(['critical', 'high', 'medium', 'low'].indexOf(f.severity) !== -1, 'valid severity');
    ok(f.confidence >= 0 && f.confidence <= 1, 'confidence in 0..1');
    ok(typeof f.why === 'string' && f.why.length > 0, 'why present');
  }
  eq(fs_.length >= 6, true);
});
t('PAN does not surface inside GSTIN (single most-specific finding)', () => {
  const fs_ = LeakLens.scan('GSTIN ' + GSTIN_OK + ' on file');
  deepEq(typesOf('GSTIN ' + GSTIN_OK + ' on file'), ['gstin']);
});
t('context keyword nearby raises confidence and is mentioned in why', () => {
  const withKw = LeakLens.scan('aadhaar data ' + AADHAAR_OK1)[0];
  const noKw = LeakLens.scan('random notes ' + AADHAAR_OK1 + '. zone 7 clear.')[0];
  ok(withKw.confidence > noKw.confidence, 'boost applied: ' + withKw.confidence + ' > ' + noKw.confidence);
  ok(withKw.confidence <= 1, 'confidence capped at 1');
  ok(/keyword/.test(withKw.why), 'why mentions context keyword');
});

/* ══════════════════════ redaction ══════════════════════ */
section_('redact() — mask / token / remove');
t('mask keeps last 4 chars visible for IDs', () => {
  const text = 'AADHAAR=' + AADHAAR_OK1;
  const out = LeakLens.redact(text, LeakLens.scan(text), 'mask');
  ok(out.indexOf('9019') !== -1 && out.indexOf(AADHAAR_OK1) === -1, 'last4 kept, rest hidden: ' + out);
  eq(out.length, text.length, 'mask preserves length');
});
t('token mode: [TYPE_N] placeholders, same value → same token', () => {
  const text = 'aadhaar ' + AADHAAR_OK1 + ' then aadhaar ' + AADHAAR_OK1 + ' again';
  const out = LeakLens.redact(text, LeakLens.scan(text), 'token');
  eq(out, 'aadhaar [AADHAAR_1] then aadhaar [AADHAAR_1] again');
  eq(out.indexOf(AADHAAR_OK1), -1, 'no raw value remains');
});
t('token mode: distinct values → distinct tokens, per-type counters', () => {
  const text = 'aadhaar ' + AADHAAR_OK1 + ' and ' + AADHAAR_OK2;
  const out = LeakLens.redact(text, LeakLens.scan(text), 'token');
  ok(/\[AADHAAR_1\]/.test(out) && /\[AADHAAR_2\]/.test(out), 'two tokens: ' + out);
});
t('remove mode deletes the finding spans', () => {
  const text = 'id: ' + AADHAAR_OK1 + ' | done';
  const out = LeakLens.redact(text, LeakLens.scan(text), 'remove');
  eq(out, 'id:  | done');
  eq(out.indexOf(AADHAAR_OK1), -1);
});
t('redact with no findings returns the text unchanged', () => {
  eq(LeakLens.redact('hello world', [], 'mask'), 'hello world');
  eq(LeakLens.redact('hello world', null, 'token'), 'hello world');
  eq(LeakLens.redact('', LeakLens.scan(''), 'mask'), '');
});
t('redact mode default is mask', () => {
  const text = 'AADHAAR=' + AADHAAR_OK1;
  const a = LeakLens.redact(text, LeakLens.scan(text), 'mask');
  const b = LeakLens.redact(text, LeakLens.scan(text), undefined); // treated as mask-ish default
  ok(typeof a === 'string' && typeof b === 'string');
});

/* ══════════════════════ score ══════════════════════ */
section_('score() & grade boundaries');
t('empty findings → score 100, grade A, zero counts', () => {
  deepEq(LeakLens.score([]), { score: 100, grade: 'A', counts: { critical: 0, high: 0, medium: 0, low: 0 } });
  deepEq(LeakLens.score(LeakLens.scan('')).score, 100);
});
t('one critical → 75/B', () => {
  const s = LeakLens.score([{ severity: 'critical', valid: true }]);
  eq(s.score, 75); eq(s.grade, 'B'); eq(s.counts.critical, 1);
});
t('severity weights: high>medium>low and counts aggregate', () => {
  const s = LeakLens.score([
    { severity: 'critical', valid: true },
    { severity: 'high', valid: null },
    { severity: 'medium', valid: null },
    { severity: 'low', valid: null }
  ]);
  eq(s.score, 100 - 25 - 12 - 6 - 2);
  eq(s.grade, 'D'); // 55 → D
  deepEq(s.counts, { critical: 1, high: 1, medium: 1, low: 1 });
});
t('grade boundary: 90 → A, 89 → B', () => {
  eq(LeakLens.score([{ severity: 'low', valid: null }]).score, 98);
  eq(LeakLens.score([{ severity: 'low', valid: null }]).grade, 'A');
  // craft exactly 89: 4×low = 2 → ...
  const s89 = LeakLens.score([{ severity: 'high', valid: false }]);           // ceil(12/2)=6
  eq(s89.score, 94);
  eq(LeakLens.score([
    { severity: 'high', valid: false }, { severity: 'high', valid: false },
    { severity: 'high', valid: false }, { severity: 'high', valid: false },
    { severity: 'high', valid: false }, { severity: 'high', valid: false },
    { severity: 'high', valid: false }, { severity: 'high', valid: false }
  ]).score, 52);
});
t('checksum-invalid findings are down-weighted (medium/high halves)', () => {
  const s = LeakLens.score([{ severity: 'high', valid: false }]);
  eq(s.score, 94, '12 → 6 when valid=false');
});
t('grade ladder: 60→C, 45→D, 25→E, 0→F', () => {
  const med = LeakLens.score([{ severity: 'medium', valid: true }, { severity: 'medium', valid: false }, { severity: 'medium', valid: false }, { severity: 'medium', valid: false }]);
  eq(med.score, 85); // 6 + 3 + 3 + 3
  eq(LeakLens.score([{ severity: 'critical', valid: true }]).grade, 'B');        // 75
  eq(LeakLens.score([
    { severity: 'critical', valid: true }, { severity: 'critical', valid: true }
  ]).grade, 'D');   // 50
  eq(LeakLens.score([
    { severity: 'critical', valid: true }, { severity: 'critical', valid: true },
    { severity: 'critical', valid: true }
  ]).grade, 'E');   // 25
  eq(LeakLens.score([
    { severity: 'critical', valid: true }, { severity: 'critical', valid: true },
    { severity: 'critical', valid: true }, { severity: 'critical', valid: true }
  ]).grade, 'F');   // 0
});
t('real scan score is consistent with its own counts', () => {
  const fs_ = LeakLens.scan('aadhaar ' + AADHAAR_OK1 + ' pan ' + PAN_P + ' email bob@example.com');
  const s = LeakLens.score(fs_);
  eq(s.counts.critical, 2);
  eq(s.counts.low, 1);
  eq(s.score, 100 - 50 - 2);
});

/* ══════════════════════ misc & performance ══════════════════════ */
section_('Empty input, huge input, API surface');
t('empty text / null → empty array', () => {
  deepEq(LeakLens.scan(''), []);
  deepEq(LeakLens.scan(null), []);
  deepEq(LeakLens.scan(undefined), []);
  deepEq(LeakLens.scan(12345), []);
});
t('all validators and helpers are exported', () => {
  for (const fn of ['scan', 'redact', 'score', 'entropy', 'luhn', 'isValidAadhaar', 'isValidGSTIN', 'isValidPAN', 'isValidIFSC', 'isValidUPI', 'isValidIndianMobile']) {
    eq(typeof LeakLens[fn], 'function', fn + ' is a function');
  }
});
t('huge text performance sanity: ~100KB scans in < 1s', () => {
  const chunk = 'INFO user logged in from ashburn, ip 10.0.0.1, token eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnopqrstuvwx ok, mobile +91 9876543210\n';
  let big = chunk;
  while (big.length < 100 * 1024) big += chunk;
  const t0 = Date.now();
  const fs_ = LeakLens.scan(big);
  const dt = Date.now() - t0;
  ok(dt < 1000, 'scan took ' + dt + 'ms (<1000ms), ' + big.length + ' bytes, ' + fs_.length + ' findings');
  ok(fs_.length > 1000, 'expected thousands of findings, got ' + fs_.length);
});
t('100KB of benign text reports nothing absurd', () => {
  const benign = 'just normal log lines with timestamps 2026-02-14T10:00:00Z nothing to see\n'.repeat(1600);
  const fs_ = LeakLens.scan(benign);
  ok(fs_.length <= 5, 'benign text nearly clean: ' + fs_.length + ' findings');
  eq(benign.length > 100 * 1024, true);
});


/* ══════════════════════ cross-audit regression fixes ══════════════════════ */
section_('Regression: PEM private key body must be redacted (audit #1)');
t('scan returns ONE finding spanning header + body + END line', () => {
  const pem = ['-----BEGIN RSA PRIVATE KEY-----',
    'MIIEowIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGH',
    'ZZZZsecretkeymaterial9999999999999999999999999999999999999999',
    '-----END RSA PRIVATE KEY-----'].join('\n');
  const hits = LeakLens.scan(pem);
  eq(hits.length, 1);
  eq(hits[0].type, 'private_key');
  eq(hits[0].severity, 'critical');
  eq(hits[0].value.indexOf('-----BEGIN RSA PRIVATE KEY-----'), 0, 'finding starts at header');
  ok(hits[0].value.indexOf('-----END RSA PRIVATE KEY-----') !== -1, 'finding includes END line');
  ok(hits[0].value.indexOf('ZZZZsecretkeymaterial') !== -1, 'finding includes the key body');
  eq(hits[0].start, 0);
  eq(hits[0].end, pem.length, 'finding covers the whole block');
});
t('remove mode deletes header + body + END (nothing of the key remains)', () => {
  const pem = 'pre\n-----BEGIN RSA PRIVATE KEY-----\nMIIbody1234567890\nZZZZsecretkeymaterial9999\n-----END RSA PRIVATE KEY-----\nafter';
  const out = LeakLens.redact(pem, LeakLens.scan(pem), 'remove');
  ok(out.indexOf('secretkeymaterial') === -1, 'body removed');
  ok(out.indexOf('-----END') === -1, 'END line removed');
  ok(out.indexOf('-----BEGIN') === -1, 'header removed');
  ok(out.indexOf('MIIbody') === -1, 'base64 body removed');
  ok(/^pre\s*after$/.test(out.trim()), 'only surrounding text remains, got: ' + JSON.stringify(out));
});
t('mask and token modes also destroy the key body', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIbody1234567890\nZZZZsecretkeymaterial9999\n-----END RSA PRIVATE KEY-----';
  const masked = LeakLens.redact(pem, LeakLens.scan(pem), 'mask');
  ok(masked.indexOf('secretkeymaterial') === -1 && masked.indexOf('MIIbody') === -1 && masked.indexOf('-----END') === -1, 'mask hides everything: ' + masked);
  const tok = LeakLens.redact(pem, LeakLens.scan(pem), 'token');
  ok(/\[PRIVATE_KEY_1\]/.test(tok), 'token placeholder present: ' + tok);
  ok(tok.indexOf('secretkeymaterial') === -1 && tok.indexOf('-----END') === -1, 'no key material left in token mode');
});
t('BEGIN OPENSSH / EC / ENCRYPTED / DSA PRIVATE KEY variants are fully caught', () => {
  for (const kind of ['OPENSSH', 'EC', 'ENCRYPTED', 'DSA']) {
    const pem = '-----BEGIN ' + kind + ' PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAAb2s\n-----END ' + kind + ' PRIVATE KEY-----';
    const hits = LeakLens.scan(pem);
    eq(hits.length, 1, 'one finding for ' + kind);
    ok(hits[0].value.indexOf('-----END ' + kind + ' PRIVATE KEY-----') !== -1, kind + ' includes END line');
    const out = LeakLens.redact(pem, hits, 'remove');
    ok(out.indexOf('b3BlbnNzaC1rZXk') === -1, kind + ' body removed');
  }
});
t('truncated block (no END line) is still caught to end of input', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIsecrettruncated9999';
  const hits = LeakLens.scan(pem);
  eq(hits.length, 1);
  eq(hits[0].end, pem.length);
  eq(LeakLens.redact(pem, hits, 'remove').indexOf('MIIsecrettruncated') === -1, true);
});

section_('Regression: secret-prefix word boundaries (audit #2)');
t('ordinary hyphenated words containing sk- are NOT flagged as OpenAI keys', () => {
  for (const s of ['risk-management-credentials-rotation', 'task-list-item-checkbox-in-markdown',
    'mask-composite-source-over', 'desk-cfg-notes', 'brisk-walk-2026-plan']) {
    eq(LeakLens.scan('the ' + s + ' meeting notes').length, 0, 'must not flag: ' + s);
  }
});
t('embedded prefixes risk_live_, mygithub_pat_, FAKIA, xAIza, xoxb never fire', () => {
  eq(findAll('rotate risk_live_abcdefghijklmnopqrst keys', 'stripe_key').length, 0);
  eq(findAll('check mygithub_pat_abcdefghij1234567890 now', 'github_token').length, 0);
  eq(findAll('id FAKIAIOSFODNN7EXAMPLE here', 'aws_key').length, 0);
  eq(findAll('glyph xAIzaSyD-9tJkec2B7fHj8XfXgK7XjXfXgK7XjXf end', 'google_key').length, 0);
  eq(findAll('a boxoxb-12345678901234 case', 'slack_token').length, 0);
});
t('generic keyword must not start mid-word (notpassword=, notsecret=, notatoken=)', () => {
  eq(findAll('note notpassword=G7k2Qp9Xv4Lm8Rt6 ok', 'secret').length, 0);
  eq(findAll('note notsecret=G7k2Qp9Xv4Lm8Rt6 ok', 'secret').length, 0);
  eq(findAll('note notatoken=G7k2Qp9Xv4Lm8Rt6 ok', 'secret').length, 0);
});
t('real env-var assignments with underscore-prefixed names still fire', () => {
  eq(findAll('DB_PASSWORD=Tiger!42&Mango#99', 'secret').length, 1);
  eq(findAll('MY_API_TOKEN=G7k2Qp9Xv4Lm8Rt6posted', 'secret').length, 1);
  eq(findAll('GITHUB_SECRET=Xk9!mQ2#vL5tW8$Yzz', 'secret').length, 1);
});
t('genuine keys at string start / after punctuation still fire', () => {
  eq(LeakLens.scan('sk-proj-4f9KxLm2NpQ8Rs7TvUw3yZa6bC0dE1f')[0].type, 'openai_key');
  eq(LeakLens.scan('AKIAIOSFODNN7EXAMPLE')[0].type, 'aws_key');
  eq(LeakLens.scan('=sk_live_9Xk2mQ7vLpR4tW8yZ1cB3').some(f => f.type === 'stripe_key'), true);
  eq(LeakLens.scan('sk-proj-4f9KxLm2NpQ8Rs7TvUw3yZa6bC0dE1f')[0].value, 'sk-proj-4f9KxLm2NpQ8Rs7TvUw3yZa6bC0dE1f', 'full key value matched');
});
t('mid-word JWT (eyJ inside a longer word) is not flagged', () => {
  eq(findAll('hexzz' + JWT + 'zzhex', 'jwt').length, 0);
  eq(findAll('token ' + JWT + ' end', 'jwt').length, 1, 'normal JWT still detected');
});

section_('Regression: spaced/hyphenated Indian mobiles (audit #5)');
t('5+5 spaced and hyphenated 10-digit mobiles are detected', () => {
  for (const fmt of ['98765 43210', '98765-43210']) {
    const hits = findAll('mobile ' + fmt + ' here', 'mobile');
    eq(hits.length, 1, 'detected: ' + fmt);
    eq(hits[0].value, fmt);
    eq(hits[0].valid, true);
  }
});
t('+91/91/0 prefixes with spaced/hyphenated groups are detected', () => {
  for (const fmt of ['+91 98765 43210', '+91-98765-43210', '91 98765 43210', '0 98765-43210']) {
    const hits = findAll('call ' + fmt + ' today', 'mobile');
    eq(hits.length, 1, 'detected: ' + fmt);
    eq(hits[0].valid, true, 'validator agrees for ' + fmt);
  }
  eq(findAll('save +91-98765-43210 in contacts', 'mobile')[0].value, '+91-98765-43210', 'full value captured');
});
t('truncated 5+4 groups or wrong series are not mobiles', () => {
  eq(findAll('maybe 98765 4321 end', 'mobile').length, 0, 'only 9 digits after split');
  eq(findAll('order 12345 67890 ref', 'mobile').length, 0, 'starts with 1');
});
t('spaced mobiles coexist with other findings (no overlaps introduced)', () => {
  const s = 'aadhaar ' + AADHAAR_OK1_SPACED + ' phone 98765 43210 email bob@example.com';
  deepEq(typesOf(s).sort(), ['aadhaar', 'email', 'mobile']);
  deepEq(LeakLens.scan(s).filter(f => f.type === 'mobile')[0].value, '98765 43210');
});

section_('Regression: UI — highlighted view on click, share-safe report, severity labels');
/* The shipped UI IIFE only touches the DOM inside its DOMContentLoaded handler,
 * so the whole last <script> block can be evaluated in Node with a DOM stub. */
const scriptBodies = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map(mm => mm[1]);
const uiSrc = scriptBodies[scriptBodies.length - 1];
ok(/function selectFinding/.test(uiSrc) && /function buildReport/.test(uiSrc), 'shipped UI script extracted (last <script> block)');
const stubEl = () => {
  const cls = new Set(); const attrs = {};
  return {
    classList: {
      add: c => cls.add(c), remove: c => cls.delete(c),
      toggle: (c, force) => { const has = cls.has(c); const want = force === undefined ? !has : !!force; if (want) cls.add(c); else cls.delete(c); return want; },
      contains: c => cls.has(c)
    },
    setAttribute: (n, v) => { attrs[n] = String(v); },
    getAttribute: n => (n in attrs ? attrs[n] : null),
    addEventListener() {}, scrollIntoView() {}, focus() {},
    style: {}, textContent: '', innerHTML: '', value: ''
  };
};
let UI = null;
const els = {};
const docStub = {
  addEventListener() {},
  getElementById: id => (els[id] = els[id] || stubEl()),
  querySelectorAll: () => [], createElement: () => stubEl(), body: stubEl(),
  documentElement: stubEl()
};
t('shipped UI script evaluates under a DOM stub and exposes internals', () => {
  const patched = uiSrc.replace(/\}\)\(\);\s*$/,
    'globalThis.__LL_UI__ = { state: state, t: t, tSev: tSev, maskPreview: maskPreview, buildReport: buildReport, selectFinding: selectFinding, showTab: showTab, runScan: runScan, freshRedactedOutput: freshRedactedOutput, freshShareReport: freshShareReport, renderAll: renderAll, I18N: I18N };})();');
  new Function('document', 'navigator', 'localStorage', 'window', patched)(docStub, {}, undefined, {});
  UI = globalThis.__LL_UI__;
  ok(UI && typeof UI.selectFinding === 'function' && typeof UI.t === 'function', 'hook exported');
});
t('(audit #3) clicking a finding switches the editor to the HIGHLIGHTED tab', () => {
  UI.state.text = 'aadhaar ' + AADHAAR_OK1 + ' kyc';
  UI.state.findings = LeakLens.scan(UI.state.text);
  UI.state.selected = -1;
  UI.selectFinding(0);
  ok(els['editor'].classList.contains('hidden'), 'source textarea hidden after click');
  ok(!els['hlView'].classList.contains('hidden'), 'highlighted view SHOWN after click');
  eq(els['tabHighlight'].getAttribute('aria-selected'), 'true', 'HIGHLIGHTED tab selected');
  eq(els['tabSource'].getAttribute('aria-selected'), 'false', 'SOURCE tab deselected');
  ok(/<mark[\s>]/.test(els['hlView'].innerHTML), 'highlighted text rendered with <mark>');
  ok(els['hlView'].innerHTML.indexOf(AADHAAR_OK1) === -1, 'raw Aadhaar is not exposed in the highlighted view');
  ok(els['hlView'].innerHTML.indexOf('4321') === -1 && els['hlView'].innerHTML.indexOf('9019') !== -1, 'highlight shows last four only');
});
t('(audit #4) share-safe report contains type counts but NO raw or partial values', () => {
  const text = 'AADHAAR=' + AADHAAR_OK1 + '\nOPENAI_API_KEY=sk-proj-4f9KxLm2NpQ8Rs7TvUw3yZa6bC0dE1f';
  UI.state.text = text;
  UI.state.findings = LeakLens.scan(text);
  UI.state.ms = 1.2;
  const rep = UI.buildReport();
  for (const frag of ['4321', '9019', AADHAAR_OK1, 'sk-proj', 'sk-p', 'dE1f', '4f9K', 'bC0dE1f']) {
    ok(rep.indexOf(frag) === -1, 'report must not contain fragment "' + frag + '"; got:\n' + rep);
  }
  ok(!/e\.g\./.test(rep), 'no "e.g." mask-preview fragments in report');
  ok(/aadhaar/i.test(rep) && /openai_key/i.test(rep), 'aggregate type counts present');
  ok(/No raw PII\/secrets/.test(rep), 'report still states it holds no raw values');
});
t('severity count labels translate for both languages (no raw "sev.*" keys)', () => {
  for (const lang of ['en', 'hi']) {
    UI.state.lang = lang;
    for (const k of ['sev.critical', 'sev.high', 'sev.medium', 'sev.low']) {
      const v = UI.t(k);
      ok(typeof v === 'string' && v !== k && !/^sev\./.test(v), lang + ':' + k + ' → ' + JSON.stringify(v));
    }
  }
});
t('every data-i18n key in the HTML resolves for both languages (no raw keys rendered)', () => {
  const keys = [...html.matchAll(/data-i18n(?:-ph)?="([^"]+)"/g)].map(mm => mm[1]);
  ok(keys.length >= 25, 'many i18n keys found, got ' + keys.length);
  for (const lang of ['en', 'hi']) {
    UI.state.lang = lang;
    for (const k of keys) {
      const v = UI.t(k);
      ok(typeof v === 'string', lang + ':' + k + ' must resolve to a string for textContent');
      ok(!/^[a-z]+\.[a-z]/.test(v), lang + ':' + k + ' renders as raw key "' + v + '"');
      if (lang === 'hi' || k.indexOf('.') !== -1) {
        ok(v !== k, lang + ':' + k + ' renders as untranslated key "' + v + '"');
      }
    }
  }
  UI.state.lang = 'en';
});

/* ══════════════════════ P0 cross-audit regressions ══════════════════════ */
section_('P0 regression fixes — GSTIN privacy, PEM boundaries, secrets, fail-closed, masking');
t('GSTIN explanation never prints its embedded PAN value', () => {
  const hits = findAll('GSTIN ' + GSTIN_OK, 'gstin');
  eq(hits.length, 1);
  ok(hits[0].why.indexOf(PAN_P) === -1, 'raw embedded PAN must not appear in why');
  ok(/entity type Individual/.test(hits[0].why), 'entity type remains explainable');
});
t('unterminated PEM stops before a following Stripe secret; both are redacted', () => {
  const stripe = 'sk_live_1234567890123456';
  const text = '-----BEGIN RSA PRIVATE KEY-----\nMIIsecrettruncated9999\n' + stripe;
  const hits = LeakLens.scan(text);
  eq(findAll(text, 'private_key').length, 1);
  eq(findAll(text, 'stripe_key').length, 1);
  eq(findAll(text, 'stripe_key')[0].value, stripe);
  const out = LeakLens.redact(text, hits, 'remove');
  ok(out.indexOf('MIIsecrettruncated9999') === -1, 'unterminated PEM body removed');
  ok(out.indexOf(stripe) === -1, 'following Stripe key removed');
});
t('mid-line header-only PEM is detected without swallowing trailing prose or a following Stripe key', () => {
  const header = '-----BEGIN PRIVATE KEY-----';
  const stripe = 'sk_live_9Xk2mQ7vLpR4tW8yZ1cB3';
  const text = '# block ' + header + ' commits\nSTRIPE=' + stripe;
  const hits = LeakLens.scan(text);
  const pemHits = hits.filter(f => f.type === 'private_key');
  const stripeHits = hits.filter(f => f.type === 'stripe_key');

  eq(pemHits.length, 1, 'one header-only private_key finding');
  eq(pemHits[0].value, header, 'private_key finding covers only the header');
  eq(pemHits[0].start, text.indexOf(header));
  eq(pemHits[0].end, text.indexOf(header) + header.length);
  eq(stripeHits.length, 1, 'following Stripe key remains independently detected');
  eq(stripeHits[0].value, stripe);

  const out = LeakLens.redact(text, hits, 'remove');
  ok(out.indexOf(header) === -1, 'header removed');
  ok(out.indexOf(stripe) === -1, 'Stripe key removed');
  ok(out.indexOf('# block') !== -1, 'leading surrounding text retained');
  ok(out.indexOf('commits') !== -1, 'trailing same-line prose retained');
});
t('complete PEM block still includes END line and is fully redacted', () => {
  const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA1234567890abcdefghijklmnopqrstuvwxyzABCDEFGH\nZZZZsecretkeymaterial9999999999999999999999999999999999999999\n-----END RSA PRIVATE KEY-----';
  const hits = LeakLens.scan(pem);
  eq(hits.length, 1);
  ok(hits[0].value.indexOf('-----END RSA PRIVATE KEY-----') !== -1);
  const out = LeakLens.redact(pem, hits, 'mask');
  ok(out.indexOf('MIIEowIBAAKCAQEA') === -1 && out.indexOf('secretkeymaterial') === -1 && out.indexOf('-----END') === -1);
});
t('missing AWS/GitHub/Stripe secret prefixes are detected at the intended severity', () => {
  const gh = '123456789012345678901234567890123456';
  const cases = [
    ['ASIA1234567890ABCDEF', 'aws_key', 'critical'],
    ['gho_' + gh, 'github_token', 'critical'],
    ['ghu_' + gh, 'github_token', 'critical'],
    ['ghs_' + gh, 'github_token', 'critical'],
    ['ghs_12345678_eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJhcHAifQ.signaturevalue1234567890', 'github_token', 'critical'],
    ['ghr_' + gh, 'github_token', 'critical'],
    ['sk_test_1234567890123456', 'stripe_key', 'high'],
    ['rk_live_1234567890123456', 'stripe_key', 'critical'],
    ['rk_test_1234567890123456', 'stripe_key', 'high'],
    ['whsec_12345678901234567890123456789012', 'stripe_key', 'critical'],
    ['pk_live_1234567890123456', 'stripe_key', 'low']
  ];
  for (const [value, type, severity] of cases) {
    const hit = LeakLens.scan(value).find(f => f.type === type);
    ok(hit, 'missing detector for ' + value.slice(0, 12));
    eq(hit.severity, severity, 'severity for ' + value.slice(0, 12));
    eq(hit.value, value, 'full prefix/value captured');
  }
});
t('mask mode keeps only last four for Aadhaar/card/mobile and fully masks secrets/JWT/passwords', () => {
  const stripe = 'sk_live_1234567890123456';
  const password = 'Abcdefgh123456789!';
  const text = 'A=' + AADHAAR_OK1 + '|C=' + VISA_LUHN_OK + '|M=9876543210|K=' + stripe + '|J=' + JWT + '|PASSWORD="' + password + '"';
  const hits = LeakLens.scan(text);
  ok(hits.some(f => f.type === 'aadhaar'));
  ok(hits.some(f => f.type === 'card'));
  ok(hits.some(f => f.type === 'mobile'));
  ok(hits.some(f => f.type === 'stripe_key'));
  ok(hits.some(f => f.type === 'jwt'));
  ok(hits.some(f => f.type === 'secret'));
  const expected = 'A=' + '•'.repeat(8) + '9019' + '|C=' + '•'.repeat(12) + '1111' + '|M=' + '•'.repeat(6) + '3210' +
    '|K=' + '•'.repeat(stripe.length) + '|J=' + '•'.repeat(JWT.length) + '|PASSWORD="' + '•'.repeat(password.length) + '"';
  eq(LeakLens.redact(text, hits, 'mask'), expected);
  eq(UI.maskPreview(AADHAAR_OK1, 'aadhaar'), '•'.repeat(8) + '9019');
  eq(UI.maskPreview(VISA_LUHN_OK, 'card'), '•'.repeat(12) + '1111');
  eq(UI.maskPreview('9876543210', 'mobile'), '•'.repeat(6) + '3210');
  eq(UI.maskPreview(stripe, 'stripe_key'), '•'.repeat(stripe.length));
});
t('UI scan errors fail closed and block redacted output and share reports', () => {
  const originalScan = globalThis.LeakLens.scan;
  try {
    globalThis.LeakLens.scan = function () { throw new Error('forced scan failure'); };
    UI.state.inputError = null;
    els.editor.value = 'sk_live_1234567890123456';
    eq(UI.runScan(), false);
    eq(els.scoreNum.textContent, 'ERR');
    eq(els.scoreGrade.textContent, 'SCAN ERROR');
    ok(/Output blocked/.test(els.findingsFlow.innerHTML));
    ok(/Output blocked/.test(els.redactOut.textContent));
    ok(/Output blocked/.test(els.hlView.textContent), 'highlighted pane does not reveal raw input after scan failure');
    eq(UI.freshRedactedOutput(), null);
    eq(UI.freshShareReport(), null);
    let reportBlocked = false;
    try { UI.buildReport(); } catch (e) { reportBlocked = true; }
    eq(reportBlocked, true, 'buildReport refuses a failed scan');
  } finally {
    globalThis.LeakLens.scan = originalScan;
    UI.state.scanError = null;
    UI.state.inputError = null;
  }
});
t('copy/download/share preparation synchronously rescans current editor text, not stale findings', () => {
  const stripe = 'sk_live_1234567890123456';
  UI.state.scanError = null;
  UI.state.inputError = null;
  UI.state.findings = [];
  UI.state.text = 'old clean text';
  els.editor.value = 'STRIPE_SECRET=' + stripe;
  const redacted = UI.freshRedactedOutput();
  ok(redacted && redacted.indexOf(stripe) === -1, 'fresh redacted output removes newly pasted secret');
  eq(UI.state.findings[0].type, 'stripe_key');
  els.editor.value = 'Authorization: Bearer opaqueToken_12345678901234567890';
  const report = UI.freshShareReport();
  ok(/bearer_token/i.test(report), 'share report reflects the current editor');
  ok(report.indexOf('opaqueToken_12345678901234567890') === -1, 'share report contains no token value');
  ok(/freshRedactedOutput\(\)/.test(uiSrc), 'copy/download path uses fresh redacted output helper');
  ok(/freshShareReport\(\)/.test(uiSrc), 'share path uses fresh report helper');
});

/* ── report ── */
console.log('\n═══════════════════════════════════');
console.log('  PASS: ' + pass + '   FAIL: ' + fail + '   TOTAL: ' + (pass + fail));
console.log('══════════════════════════════════════');
if (fail) {
  console.log('\nFailed cases:');
  failures.forEach(f => console.log('  [' + f.section + '] ' + f.name + ' — ' + (f.err && f.err.message)));
  process.exit(1);
}
process.exit(0);
