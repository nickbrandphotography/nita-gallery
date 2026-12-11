// Market QR page (/live): saves the visitor's email and sends them the 10% code.
// - Google Sheet (tools/market-signup-sheet.gs) keeps the list. SHEET_WEBHOOK_URL in Vercel overrides the address below.
// - Resend, when RESEND_API_KEY is set in Vercel, sends the code from studio@nitagallery.com.au and adds the
//   person to the "NITA Gallery" segment of the Resend contacts (RESEND_SEGMENT_ID overrides).
//   Without it, the Sheet's script emails the code.
const SHEET = process.env.SHEET_WEBHOOK_URL || 'PASTE_APPS_SCRIPT_URL_HERE';
const FROM = process.env.MARKET_FROM || process.env.CONTACT_FROM || 'NITA Gallery <studio@nitagallery.com.au>';
const REPLY_TO = 'studio@nitagallery.com.au';   // also BCC'd on every code email, so the inbox keeps a copy of each signup
const SEGMENT = process.env.RESEND_SEGMENT_ID || '5d12ad4b-1a95-477c-ae00-74743f4d13e8';   // Resend > Audience > Segments > NITA Gallery
const CODE = 'MARKET10', VALID_UNTIL = '31 January 2027';

const TEXT = 'Thanks for stopping by to watch Ritushka paint.\n\n' +
  `Your code: ${CODE}\n10% off anything at NITA Gallery: paintings, prints, photographs, scarves and jewellery. ` +
  `Show this email at the gallery desk. Valid until ${VALID_UNTIL}.\n\n` +
  'NITA Gallery, 68 Campbell Street, Surry Hills\nOpen Tuesday to Saturday (until 8pm on Thursdays), and by appointment any day.\n' +
  'https://www.nitagallery.com.au\n\n' +
  "You're getting this because you asked for the code. We'll write now and then about new work and exhibitions; " +
  'reply "unsubscribe" any time and we will take you off the list.';
const HTML = '<div style="font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#222;max-width:520px">' +
  '<p>Thanks for stopping by to watch Ritushka paint.</p>' +
  '<p style="margin:24px 0 6px;color:#777;font-size:13px;letter-spacing:.12em;text-transform:uppercase">Your code</p>' +
  `<p style="font-size:30px;font-weight:bold;letter-spacing:.14em;border:2px dashed #222;border-radius:10px;padding:14px;text-align:center;margin:0 0 12px">${CODE}</p>` +
  `<p>10% off anything at NITA Gallery: paintings, prints, photographs, scarves and jewellery. Show this email at the gallery desk. Valid until ${VALID_UNTIL}.</p>` +
  '<p><b>NITA Gallery</b>, 68 Campbell Street, Surry Hills<br>Open Tuesday to Saturday (until 8pm on Thursdays), and by appointment any day.<br>' +
  '<a href="https://www.nitagallery.com.au/ritushka">See Ritushka\'s paintings</a> · <a href="https://www.google.com/maps/dir/?api=1&destination=NITA+Gallery+68+Campbell+Street+Surry+Hills+NSW+2010">Directions</a></p>' +
  '<p style="color:#888;font-size:12px;margin-top:28px">You\'re getting this because you asked for the code. We\'ll write now and then about new work and exhibitions; reply "unsubscribe" any time and we\'ll take you off the list.</p></div>';

async function resend(path, payload, key) {
  const r = await fetch('https://api.resend.com' + path, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
  });
  if (!r.ok) { const d = await r.json().catch(() => ({})); throw new Error((d && (d.message || d.name)) || String(r.status)); }
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); return res.status(405).json({ error: 'method' }); }
  const key = process.env.RESEND_API_KEY;
  const sheetOn = /^https:\/\/script\.google\.com\//.test(SHEET);
  if (!sheetOn && !key) return res.status(503).json({ error: 'not_configured' });

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (!body || typeof body !== 'object') return res.status(400).json({ error: 'bad_request' });
  if (body.website) return res.status(200).json({ ok: true });            // hidden field: bots fill it, people don't

  const email = String(body.email || '').trim().toLowerCase().slice(0, 200);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'invalid' });
  const source = String(body.source || 'live').replace(/[^\w-]/g, '').slice(0, 40);

  let mailed = false, saved = false;
  if (key) {
    try {
      await resend('/emails', { from: FROM, to: [email], bcc: [REPLY_TO], reply_to: REPLY_TO, subject: 'Your 10% off code for NITA Gallery', text: TEXT, html: HTML }, key);
      mailed = true;
    } catch (e) { console.error('Resend send failed:', e.message); }
    try { await resend('/contacts', { email, unsubscribed: false, segments: [{ id: SEGMENT }] }, key); saved = true; }
    catch (e) { console.error('Resend contact failed:', e.message); }       // fails harmlessly if they're already a contact
  }
  if (sheetOn) {
    try {
      const r = await fetch(SHEET, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ email, source, skipEmail: mailed }), redirect: 'follow' });
      const d = await r.json().catch(() => null);
      if (r.ok && d && d.ok) { saved = true; mailed = mailed || !d.repeat; }
      else console.error('Sheet error:', r.status, d && d.error);
    } catch (e) { console.error('Sheet failed:', e && e.message); }
  }
  if (!saved && !mailed) return res.status(502).json({ error: 'save_failed' });
  return res.status(200).json({ ok: true, mailed });
};
