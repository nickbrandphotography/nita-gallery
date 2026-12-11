// Google Apps Script for the "NITA market signups" Google Sheet.
// Setup: in the Sheet, Extensions > Apps Script, paste this whole file, Save, then
// Deploy > New deployment > Web app: Execute as "Me", Who has access "Anyone".
// Copy the web app URL into api/market-signup.js (or SHEET_WEBHOOK_URL in Vercel).
// Paper sign-up sheets: type those people straight into the Sheet (put "paper" in the Where column).
// Once Resend is switched on, the site sends the code itself and tells this script to skip its email.
// After editing this script, use Deploy > Manage deployments > Edit > New version (same URL).

const CODE = 'MARKET10';
const VALID_UNTIL = '31 January 2027';
const REPLY_TO = 'studio@nitagallery.com.au';

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const email = String(d.email || '').trim().toLowerCase().slice(0, 200);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return out({ ok: false, error: 'invalid' });

    const sh = SpreadsheetApp.getActiveSpreadsheet().getSheets()[0];
    if (sh.getLastRow() === 0) sh.appendRow(['Signed up', 'Email', 'Where', 'Code', 'Code emailed']);
    const n = sh.getLastRow() - 1;
    const known = n > 0 ? sh.getRange(2, 2, n, 1).getValues().map(r => String(r[0]).toLowerCase()) : [];
    if (known.indexOf(email) > -1) return out({ ok: true, repeat: true });

    let sent = 'yes';
    if (d.skipEmail) sent = 'yes (Resend)';
    else { try { sendCode(email); } catch (err) { sent = 'failed: ' + err.message; } }
    sh.appendRow([new Date(), email, String(d.source || '').slice(0, 40), CODE, sent]);
    return out({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function sendCode(email) {
  const text =
    'Thanks for stopping by to watch Ritushka paint.\n\n' +
    'Your code: ' + CODE + '\n' +
    '10% off anything at NITA Gallery: paintings, prints, photographs, scarves and jewellery. ' +
    'Show this email at the gallery desk. Valid until ' + VALID_UNTIL + '.\n\n' +
    'NITA Gallery, 68 Campbell Street, Surry Hills\n' +
    'Open Tuesday to Saturday (until 8pm on Thursdays), and by appointment any day.\n' +
    'https://www.nitagallery.com.au\n\n' +
    "You're getting this because you asked for the code. We'll write now and then about new work and exhibitions; " +
    'reply "unsubscribe" any time and we will take you off the list.';
  const html =
    '<div style="font-family:Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;color:#222;max-width:520px">' +
    '<p>Thanks for stopping by to watch Ritushka paint.</p>' +
    '<p style="margin:24px 0 6px;color:#777;font-size:13px;letter-spacing:.12em;text-transform:uppercase">Your code</p>' +
    '<p style="font-size:30px;font-weight:bold;letter-spacing:.14em;border:2px dashed #222;border-radius:10px;padding:14px;text-align:center;margin:0 0 12px">' + CODE + '</p>' +
    '<p>10% off anything at NITA Gallery: paintings, prints, photographs, scarves and jewellery. Show this email at the gallery desk. Valid until ' + VALID_UNTIL + '.</p>' +
    '<p><b>NITA Gallery</b>, 68 Campbell Street, Surry Hills<br>Open Tuesday to Saturday (until 8pm on Thursdays), and by appointment any day.<br>' +
    '<a href="https://www.nitagallery.com.au/ritushka">See Ritushka\'s paintings</a> · <a href="https://www.google.com/maps/dir/?api=1&destination=NITA+Gallery+68+Campbell+Street+Surry+Hills+NSW+2010">Directions</a></p>' +
    '<p style="color:#888;font-size:12px;margin-top:28px">You\'re getting this because you asked for the code. We\'ll write now and then about new work and exhibitions; reply "unsubscribe" any time and we\'ll take you off the list.</p></div>';
  MailApp.sendEmail({ to: email, name: 'NITA Gallery', replyTo: REPLY_TO, subject: 'Your 10% off code for NITA Gallery', body: text, htmlBody: html });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

// Run this once from the editor (select it, click Run) to grant permissions and send yourself a test email.
function testSend() {
  sendCode(Session.getActiveUser().getEmail());
}
