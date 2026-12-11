// Market QR page (/live): saves the visitor's email to the gallery's Google Sheet and asks it to
// email them the 10% code. The Sheet's Apps Script is in tools/market-signup-sheet.gs.
// SHEET_WEBHOOK_URL in Vercel overrides the address below.
const SHEET = process.env.SHEET_WEBHOOK_URL || 'PASTE_APPS_SCRIPT_URL_HERE';

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method' }); }
  if (!/^https:\/\/script\.google\.com\//.test(SHEET)) return res.status(503).json({ error: 'not_configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'bad_request' });
  if (body.website) return res.status(200).json({ ok: true });            // hidden field: bots fill it, people don't

  const email = String(body.email || '').trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'invalid' });
  const source = String(body.source || 'live').replace(/[^\w-]/g, '').slice(0, 40);

  try {
    const r = await fetch(SHEET, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ email, source }), redirect: 'follow' });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d || !d.ok) { console.error('Sheet error:', r.status, d && d.error); return res.status(502).json({ error: 'save_failed' }); }
    return res.status(200).json({ ok: true });
  } catch (e) {
    console.error('Sheet failed:', e && e.message);
    return res.status(502).json({ error: 'network' });
  }
};
