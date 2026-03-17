// server.js — TheDotSpot License Server
// Deploy to Railway: railway.app

require('dotenv').config();
const express = require('express');
const crypto = require('crypto');
const app = express();

app.use(express.json({ verify: (req, _, buf) => { req.rawBody = buf; } }));
app.use(require('cors')({ origin: '*' }));

const licenses = new Map();

// Test key for development
licenses.set('TDS-TEST-1234-5678', {
  email: 'test@thedotspot.app',
  plan: 'pro', status: 'active',
  scansUsed: 0, scansLimit: Infinity,
  createdAt: new Date().toISOString()
});

// ── YOUR LEMONSQUEEZY VARIANT IDs ────────────────────────────────────────────
const VARIANTS = {
  '894951':  { plan: 'free',      scansLimit: 50 },
  '894953':  { plan: 'pro',       scansLimit: 1000 },
  '1412680': { plan: 'power',     scansLimit: 5000 },
  '1412685': { plan: 'unlimited', scansLimit: 20000 },
};

// ── VERIFY LICENSE ───────────────────────────────────────────────────────────
app.get('/verify/:key', (req, res) => {
  const key = req.params.key?.toUpperCase().trim();
  const lic = licenses.get(key);
  if (!lic) return res.status(404).json({ valid: false, reason: 'Key not found. Get one at thedotspot.app' });
  if (lic.status !== 'active') return res.status(403).json({ valid: false, reason: `License ${lic.status}` });
  const remaining = lic.scansLimit === Infinity ? 'unlimited' : Math.max(0, lic.scansLimit - lic.scansUsed);
  if (remaining === 0) return res.status(402).json({ valid: false, reason: 'Scan limit reached. Upgrade at thedotspot.app' });
  res.json({ valid: true, plan: lic.plan, email: lic.email, scansUsed: lic.scansUsed, scansLimit: lic.scansLimit === Infinity ? 'unlimited' : lic.scansLimit, remaining });
});

// ── TRACK SCAN ───────────────────────────────────────────────────────────────
app.post('/scan/:key', (req, res) => {
  const key = req.params.key?.toUpperCase().trim();
  const lic = licenses.get(key);
  if (!lic || lic.status !== 'active') return res.status(403).json({ ok: false });
  if (lic.scansLimit !== Infinity && lic.scansUsed >= lic.scansLimit) return res.status(402).json({ ok: false });
  lic.scansUsed += 1;
  res.json({ ok: true, scansUsed: lic.scansUsed });
});

// ── LEMONSQUEEZY WEBHOOK ─────────────────────────────────────────────────────
app.post('/webhook/lemonsqueezy', (req, res) => {
  const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET;
  if (secret) {
    const hmac = crypto.createHmac('sha256', secret);
    hmac.update(req.rawBody);
    if (req.headers['x-signature'] !== hmac.digest('hex')) {
      return res.status(401).json({ error: 'Bad signature' });
    }
  }

  const { meta, data } = req.body;
  const event = meta?.event_name;
  const attrs = data?.attributes || {};
  const email = attrs.user_email || attrs.customer_email || '';
  const variantId = String(attrs.variant_id || attrs.first_order_item?.variant_id);
  const plan = VARIANTS[variantId] || { plan: 'free', scansLimit: 50 };

  console.log(`[${event}] ${email} → ${plan.plan} (variant ${variantId})`);

  if (event === 'order_created' || event === 'subscription_created') {
    const key = genKey();
    licenses.set(key, { email, plan: plan.plan, status: 'active', scansUsed: 0, scansLimit: plan.scansLimit, createdAt: new Date().toISOString(), lsId: data?.id });
    console.log(`[Key Created] ${key}`);
    // TODO: Email key to customer — see README

  } else if (event === 'subscription_cancelled' || event === 'subscription_expired') {
    for (const [k, l] of licenses) { if (l.lsId === data?.id) { l.status = 'cancelled'; break; } }

  } else if (event === 'subscription_updated') {
    for (const [k, l] of licenses) {
      if (l.lsId === data?.id) {
        const np = VARIANTS[variantId];
        if (np) { l.plan = np.plan; l.scansLimit = np.scansLimit; }
        break;
      }
    }
  }

  res.json({ received: true });
});

// ── ADMIN ────────────────────────────────────────────────────────────────────
app.get('/admin/licenses', (req, res) => {
  if (req.headers['x-admin-key'] !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  res.json(Array.from(licenses.entries()).map(([key, val]) => ({ key, ...val })));
});

app.get('/health', (_, res) => res.json({ ok: true, product: 'TheDotSpot', licenses: licenses.size }));

function genKey() {
  const c = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const s = (n) => Array.from({length:n}, () => c[Math.floor(Math.random()*c.length)]).join('');
  return `TDS-${s(4)}-${s(4)}-${s(4)}`;
}

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🟢🔴 TheDotSpot license server on port ${PORT}`);
  console.log(`   Free=894951 | Pro=894953 | Team=894955`);
  console.log(`   Webhook: POST /webhook/lemonsqueezy`);
  console.log(`   Verify:  GET  /verify/:key`);
});
