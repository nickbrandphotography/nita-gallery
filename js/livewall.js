/* "Live on your wall": the phone's camera fills the screen and the work appears on the wall in front of the visitor,
   at true size, in the oak shadow frame (7 mm oak + 3 mm gap, no mat), never cropped or stretched. It hangs level on
   an upright wall near eye level and stays there as the phone turns (motion sensors), swipes to the next work in the
   same collection, and the shutter saves a photo with the work in it. Runs in any phone browser, no app.
   A "Live on your wall" button is added beside every "See it on your wall" link in an artwork pop-up, on phones and
   tablets only. Works come from catalog.json. The camera picture never leaves the phone.
   Same behaviour as the Fifty Pages of Shades site (components/LiveWall.tsx there); written without newer syntax
   (no ?. or ??) because this site's scripts reach browsers unconverted, including older iPhones. */
(function () {
'use strict';

var FOV_LONG = 65 * Math.PI / 180;  // across the long side of a phone's main camera; the distance setting corrects the rest
var FRAME_CM = 1.0;                 // oak shadow frame: 7 mm oak + 3 mm gap
var SLICE = 56;                     // px of oak and gap around the edge of img/brand/frame-oak.png
var D_MIN = 0.6, D_MAX = 8;         // metres
var POS_Y = 0.3;                    // a camera picture shown whole sits this far down the spare space
var FACING = 35 * Math.PI / 180;    // the phone faces a wall when it points within 35 degrees of level

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }
function nums(s) { return (String(s || '').match(/\d+(\.\d+)?/g) || []).map(Number); }
function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function sizeText(s) { return String(s).replace(/\s*[x×]\s*/i, ' × '); }
function abs(p) { return /^(https?:)?\//.test(p) ? p : '/' + p; }
var devTest = function () { return /^(localhost|127\.0\.0\.1)$/.test(location.hostname) && location.search.indexOf('livetest') >= 0; };

/* ---- 3x3 matrices, 3-vectors, quaternions ---- */
function mul3(a, b) { var o = []; for (var r = 0; r < 3; r++) for (var c = 0; c < 3; c++) o.push(a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]); return o; }
function tr3(m) { return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]; }
function inv3(m) {
  var a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  var A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, det = a * A + b * B + c * C;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map(function (v) { return v / det; });
}
function applyH(m, x, y) { var w = m[6] * x + m[7] * y + m[8]; return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w, w: w }; }
function cssMatrix(m) { return 'matrix3d(' + [m[0], m[3], 0, m[6], m[1], m[4], 0, m[7], 0, 0, 1, 0, m[2], m[5], 0, m[8]].join(',') + ')'; }
var I3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
function mulv(m, v) { return [m[0] * v[0] + m[1] * v[1] + m[2] * v[2], m[3] * v[0] + m[4] * v[1] + m[5] * v[2], m[6] * v[0] + m[7] * v[1] + m[8] * v[2]]; }
function unit(v) { var l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; }
function qmul(a, b) {
  return [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
    a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]];
}
function qaxis(ax, rad) { var q = [Math.cos(rad / 2), 0, 0, 0]; q[ax + 1] = Math.sin(rad / 2); return q; }
function qnlerp(a, b, t) {
  var dot = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = dot < 0 ? -1 : 1;
  var o = a.map(function (v, i) { return v + (s * b[i] - v) * t; }), n = Math.sqrt(o[0] * o[0] + o[1] * o[1] + o[2] * o[2] + o[3] * o[3]);
  return o.map(function (v) { return v / n; });
}
function qmat(q) {
  var w = q[0], x = q[1], y = q[2], z = q[3];
  return [1 - 2 * (y * y + z * z), 2 * (x * y - w * z), 2 * (x * z + w * y),
    2 * (x * y + w * z), 1 - 2 * (x * x + z * z), 2 * (y * z - w * x),
    2 * (x * z - w * y), 2 * (y * z + w * x), 1 - 2 * (x * x + y * y)];
}
var D_FLIP = [1, 0, 0, 0, -1, 0, 0, 0, -1]; // device axes (y up, z towards the viewer) to camera axes (y down, z ahead)

/* ---- camera and motion; both must be asked for inside the tap itself ---- */
function fakeCamera() {
  return new Promise(function (res, rej) {
    var img = new Image();
    img.onload = function () {
      var land = location.search.indexOf('livetest=landscape') >= 0;
      var c = document.createElement('canvas'); c.width = land ? 1920 : 1080; c.height = land ? 1080 : 1920;
      c.style.cssText = 'position:fixed;left:-9999px;top:0;width:10px;height:10px'; document.body.appendChild(c);
      var x = c.getContext('2d');
      var draw = function () { var s = Math.max(c.width / img.width, c.height / img.height); x.drawImage(img, (c.width - img.width * s) / 2, (c.height - img.height * s) / 2, img.width * s, img.height * s); };
      draw(); var stream = c.captureStream(15);
      var tick = function () { draw(); if (stream.active) requestAnimationFrame(tick); else c.remove(); };
      requestAnimationFrame(tick); res(stream);
    };
    img.onerror = rej; img.src = '/img/rooms/coastal-living-room.jpg';
  });
}
/* the camera's own 4:3 picture (what its camera app shows), not a 16:9 crop */
function cameraStream(width, height) {
  if (devTest()) return fakeCamera();
  var md = navigator.mediaDevices;
  var ask = function (v) { return md.getUserMedia({ audio: false, video: v }); };
  // if the phone turns the first request down for any reason but a "no", ask again more simply
  var again = function (next) { return function (e) { if (e && e.name === 'NotAllowedError') throw e; return next(); }; };
  return ask({ facingMode: { ideal: 'environment' }, width: { ideal: width || 1920 }, height: { ideal: height || 1440 } })
    .catch(again(function () { return ask({ facingMode: 'environment' }); }))
    .catch(again(function () { return ask(true); }));
}
function startLive() {
  if (devTest()) return { stream: fakeCamera(), motion: Promise.resolve(false) };
  var DOE = typeof DeviceOrientationEvent !== 'undefined' ? DeviceOrientationEvent : null;
  var motion = !DOE ? Promise.resolve(false)
    : typeof DOE.requestPermission === 'function' ? DOE.requestPermission().then(function (r) { return r === 'granted'; }).catch(function () { return false; })
    : Promise.resolve(true);
  return { stream: cameraStream(), motion: motion };
}
function supported() {
  if (devTest()) return true;
  return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && window.matchMedia && matchMedia('(pointer: coarse)').matches;
}

/* ---- the works, from catalog.json: the collection the chosen work belongs to ---- */
var catP = null;
function catalog() { return catP || (catP = fetch('/catalog.json').then(function (r) { return r.json(); })); }
function collection(items, id) {
  var it = items.filter(function (i) { return i.id === id; })[0];
  if (!it) return null;
  var art = function (i) { return { key: i.id, title: i.name, img: abs(i.img), thumb: abs(i.thumb || i.img), size: i.size, kind: 'canvas', brand: i.brand }; };
  if (it.brand === 'ritushka' && it.type === 'Prints') {
    // one entry per print, each at the size chosen in the pop-up (or its nearest variant name)
    var byPrint = {}, order = [];
    items.forEach(function (i) {
      if (i.type !== 'Prints' || i.brand !== 'ritushka' || i.sold || !nums(i.dims).length) return;
      if (!byPrint[i.print]) { byPrint[i.print] = []; order.push(i.print); }
      byPrint[i.print].push(i);
    });
    var list = order.map(function (p) {
      var vs = byPrint[p], v = vs.filter(function (x) { return x.variant === it.variant; })[0] || vs[0];
      if (p === it.print) v = it;
      return { key: v.id, title: v.title || v.name, img: abs(v.img), thumb: abs(v.thumb || v.img), size: v.dims, kind: 'paper', brand: 'ritushka', note: v.variant + ' print' };
    });
    return { list: list, index: Math.max(0, order.indexOf(it.print)) };
  }
  var same = items.filter(function (i) { return i.brand === it.brand && i.type === it.type && nums(i.size).length >= 2 && (!i.sold || i.id === id); });
  if (!same.length) return null;
  return { list: same.map(art), index: Math.max(0, same.map(function (i) { return i.id; }).indexOf(id)) };
}

/* ---- the framed work as one picture ---- */
var imgCache = {};
function loadImg(src) {
  if (!imgCache[src]) imgCache[src] = new Promise(function (res, rej) { var i = new Image(); i.onload = function () { res(i); }; i.onerror = rej; i.src = src; });
  return imgCache[src];
}
/* the photograph at its own proportions, never cropped or stretched: a painting or canvas keeps its listed area,
   a print (made from the photograph) its listed long edge; inside the 10 mm oak shadow frame */
function compose(work) {
  return Promise.all([loadImg(work.img), loadImg('/img/brand/frame-oak.png')]).then(function (r) {
    var img = r[0], fr = r[1], d = nums(work.size), a = d[0] || 100, b = d[1] || 100;
    var iw = img.naturalWidth, ih = img.naturalHeight, artW, artH;
    if (work.kind === 'paper') { var long = Math.max(a, b); if (iw >= ih) { artW = long; artH = long * ih / iw; } else { artH = long; artW = long * iw / ih; } }
    else { var s = Math.sqrt((a * b) / (iw * ih)); artW = iw * s; artH = ih * s; }
    var wCm = artW + 2 * FRAME_CM, hCm = artH + 2 * FRAME_CM, k = 1500 / Math.max(wCm, hCm);
    var c = document.createElement('canvas'); c.width = Math.round(wCm * k); c.height = Math.round(hCm * k);
    var x = c.getContext('2d'), W = c.width, H = c.height, t = FRAME_CM * k, S = fr.naturalWidth, n = SLICE;
    x.imageSmoothingQuality = 'high';
    x.drawImage(img, t, t, W - 2 * t, H - 2 * t);
    x.drawImage(fr, 0, 0, n, n, 0, 0, t, t); x.drawImage(fr, S - n, 0, n, n, W - t, 0, t, t);
    x.drawImage(fr, 0, S - n, n, n, 0, H - t, t, t); x.drawImage(fr, S - n, S - n, n, n, W - t, H - t, t, t);
    x.drawImage(fr, n, 0, S - 2 * n, n, t, 0, W - 2 * t, t); x.drawImage(fr, n, S - n, S - 2 * n, n, t, H - t, W - 2 * t, t);
    x.drawImage(fr, 0, n, n, S - 2 * n, 0, t, t, H - 2 * t); x.drawImage(fr, S - n, n, n, S - 2 * n, W - t, t, t, H - 2 * t);
    return { canvas: c, wCm: wCm, hCm: hCm, listed: sizeText(work.size) };
  });
}
/* draws a picture through a perspective transform in small triangles (canvas has no 3D); screen p -> photo (p - o) * r */
function warp(ctx, img, T, cssW, cssH, r, ox, oy) {
  var N = 14, iw = img.width, ih = img.height;
  var P = function (i, j) { var p = applyH(T, (i / N) * cssW, (j / N) * cssH); return { x: (p.x - ox) * r, y: (p.y - oy) * r, u: (i / N) * iw, v: (j / N) * ih }; };
  var tri = function (a, b, c) {
    var cx = (a.x + b.x + c.x) / 3, cy = (a.y + b.y + c.y) / 3;
    var g = function (p) { var dx = p.x - cx, dy = p.y - cy, l = Math.sqrt(dx * dx + dy * dy) || 1; return [p.x + dx / l * 0.7, p.y + dy / l * 0.7]; };
    var d = a.u * (b.v - c.v) + b.u * (c.v - a.v) + c.u * (a.v - b.v); if (!d) return;
    var m11 = (a.x * (b.v - c.v) + b.x * (c.v - a.v) + c.x * (a.v - b.v)) / d, m12 = (a.y * (b.v - c.v) + b.y * (c.v - a.v) + c.y * (a.v - b.v)) / d;
    var m21 = (a.x * (c.u - b.u) + b.x * (a.u - c.u) + c.x * (b.u - a.u)) / d, m22 = (a.y * (c.u - b.u) + b.y * (a.u - c.u) + c.y * (b.u - a.u)) / d;
    var tx = (a.x * (b.u * c.v - c.u * b.v) + b.x * (c.u * a.v - a.u * c.v) + c.x * (a.u * b.v - b.u * a.v)) / d;
    var ty = (a.y * (b.u * c.v - c.u * b.v) + b.y * (c.u * a.v - a.u * c.v) + c.y * (a.u * b.v - b.u * a.v)) / d;
    var p0 = g(a), p1 = g(b), p2 = g(c);
    ctx.save(); ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.lineTo(p2[0], p2[1]); ctx.closePath(); ctx.clip();
    ctx.setTransform(m11, m12, m21, m22, tx, ty); ctx.drawImage(img, 0, 0); ctx.restore();
  };
  for (var i = 0; i < N; i++) for (var j = 0; j < N; j++) { var a = P(i, j), b = P(i + 1, j), c = P(i, j + 1), d = P(i + 1, j + 1); tri(a, b, c); tri(b, d, c); }
}
function dimmed(src, f) {
  if (f >= 0.995) return src;
  var c = document.createElement('canvas'); c.width = src.width; c.height = src.height;
  var x = c.getContext('2d'); x.drawImage(src, 0, 0);
  var d = x.getImageData(0, 0, c.width, c.height), p = d.data;
  for (var i = 0; i < p.length; i += 4) { p[i] *= f; p[i + 1] *= f; p[i + 2] *= f; }
  x.putImageData(d, 0, 0); return c;
}

/* ---- styles, added once ---- */
var CSS = '.lw{position:fixed;top:0;right:0;bottom:0;left:0;z-index:9999;overflow:hidden;background:#000;color:#fff;-webkit-user-select:none;user-select:none;touch-action:none;font-family:var(--body,system-ui,sans-serif)}' +
  '.lw video{position:absolute;top:0;left:0;width:100%;height:100%;object-fit:contain}' +
  '.lw .lw-clip,.lw .lw-fill{position:absolute;top:0;right:0;bottom:0;left:0;pointer-events:none}' +
  '.lw .lw-hold{position:absolute;left:0;top:0;transform-origin:0 0;will-change:transform}' +
  '.lw .lw-hold canvas{position:absolute;top:0;left:0;width:100%;height:100%}' +
  '.lw .lw-top{position:absolute;left:0;right:0;top:0;display:flex;align-items:flex-start;justify-content:space-between;padding:1rem;padding-top:max(1rem,env(safe-area-inset-top))}' +
  '.lw button{font:inherit;color:inherit;background:none;border:0;cursor:pointer}' +
  '.lw .lw-b{display:flex;align-items:center;justify-content:center;min-width:44px;height:44px;border-radius:22px;background:rgba(0,0,0,.45);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}' +
  '.lw .lw-x{font-size:1.6rem;line-height:1}.lw .lw-sm{padding:0 .9rem;font:400 .68rem/1 var(--display,sans-serif);letter-spacing:.18em;text-transform:uppercase}' +
  '.lw .lw-dist{display:flex;align-items:center;border-radius:22px;background:rgba(0,0,0,.45);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);font-size:.85rem;padding:2px}' +
  '.lw .lw-dist button{width:38px;height:38px;font-size:1.2rem}.lw .lw-dist span{min-width:7.2rem;text-align:center;margin:0 .2rem}' +
  '.lw .lw-tip{position:absolute;left:1.5rem;right:1.5rem;top:6rem;margin:0 auto;max-width:22rem;border-radius:12px;background:rgba(0,0,0,.55);padding:.75rem 1rem;text-align:center;font-size:.85rem;line-height:1.4;pointer-events:none}' +
  '.lw .lw-bot{position:absolute;left:0;right:0;bottom:0;padding-top:2.5rem;padding-bottom:max(1rem,env(safe-area-inset-bottom));background:linear-gradient(to top,rgba(0,0,0,.72),rgba(0,0,0,.3) 60%,rgba(0,0,0,0))}' +
  '.lw .lw-t{text-align:center;padding:0 1.25rem;font-family:var(--serif,Georgia,serif);font-size:1.5rem;line-height:1.15;text-shadow:0 1px 3px rgba(0,0,0,.5)}' +
  '.lw .lw-s{text-align:center;margin-top:.2rem;font:400 .66rem/1.4 var(--display,sans-serif);letter-spacing:.18em;text-transform:uppercase;opacity:.78}' +
  '.lw .lw-strip{display:flex;overflow-x:auto;padding:.75rem 1.25rem .25rem;scrollbar-width:none;touch-action:pan-x}.lw .lw-strip::-webkit-scrollbar{display:none}' +
  '.lw .lw-strip button{flex:none;width:48px;height:48px;margin-right:8px;border-radius:6px;overflow:hidden;border:2px solid transparent;opacity:.7;padding:0}' +
  '.lw .lw-strip button.on{border-color:#fff;opacity:1}.lw .lw-strip img{width:100%;height:100%;object-fit:cover;display:block}' +
  '.lw .lw-row{display:flex;align-items:center;justify-content:space-between;padding:.75rem 2rem 0}' +
  '.lw .lw-shut{width:72px;height:72px;border-radius:50%;border:4px solid #fff;background:rgba(255,255,255,.25);margin-left:1.4rem}' +
  '.lw .lw-flash{position:absolute;top:0;right:0;bottom:0;left:0;background:rgba(255,255,255,.8);pointer-events:none}' +
  '.lw .lw-cover{position:absolute;top:0;right:0;bottom:0;left:0;display:flex;align-items:center;justify-content:center;padding:2rem;text-align:center}' +
  '.lw .lw-wide{display:block;width:100%;margin-top:.8rem;padding:1rem 1.4rem;border:1px solid #fff;font:400 .7rem/1 var(--display,sans-serif);letter-spacing:.2em;text-transform:uppercase;color:#fff;text-decoration:none}' +
  '.lw .lw-wide.solid{background:#fff;color:#000}' +
  '.lw .lw-shot{position:absolute;top:0;right:0;bottom:0;left:0;display:flex;flex-direction:column;background:#000}' +
  '.lw .lw-shot img{flex:1;min-height:0;width:100%;object-fit:contain}.lw .lw-shot .lw-row2{display:flex;padding:1rem;padding-bottom:max(1rem,env(safe-area-inset-bottom))}' +
  '.lw .lw-shot .lw-row2 .lw-wide{margin:0}.lw .lw-shot .lw-row2 .lw-wide+.lw-wide{margin-left:.75rem}' +
  '.lw [hidden]{display:none!important}' +
  '.modal .live-link{display:inline-block;margin-top:1rem;margin-right:1.4rem}';
function addCSS() { if (document.getElementById('lwCss')) return; var s = document.createElement('style'); s.id = 'lwCss'; s.textContent = CSS; document.head.appendChild(s); }

var BRAND = { ritushka: 'Ritushka', 'nick-brand': 'Nick Brand · Fifty Pages of Shades' };

/* ---- the live view ---- */
function open(start, works, index, onClose) {
  addCSS();
  var root = document.createElement('div');
  root.className = 'lw'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Live on your wall');
  root.innerHTML =
    '<video playsinline muted autoplay></video>' +
    '<div class="lw-clip"><div class="lw-hold"><div class="lw-fill" data-fade></div></div></div>' +
    '<div class="lw-top" data-top><button class="lw-b lw-x" data-ui data-close aria-label="Close">×</button>' +
    '<button class="lw-b lw-sm" data-ui data-wide aria-label="Fill the screen">Fill</button>' +
    '<div class="lw-dist" data-ui><button data-near aria-label="Closer">−</button><span data-dist></span><button data-far aria-label="Further">+</button></div></div>' +
    '<div class="lw-tip" data-tip>Stand back and point your phone straight at the wall. Set how far away you are for true size.<br>Swipe for the next work. Drag it to move it. Twist two fingers to square it to the wall.</div>' +
    '<div class="lw-tip" data-raise hidden>Hold your phone up, facing the wall.</div>' +
    '<div class="lw-tip" data-slow hidden style="top:33%;background:none">Starting the camera…<br>If your browser asks, tap <b>Allow</b>.</div>' +
    '<div class="lw-bot" data-bot><div class="lw-t" data-title></div><div class="lw-s" data-size></div>' +
    '<div class="lw-strip" data-ui data-strip></div>' +
    '<div class="lw-row"><button class="lw-b" data-ui data-prev aria-label="Previous work" style="font-size:1.3rem">‹</button>' +
    '<div style="display:flex;align-items:center"><button class="lw-b lw-sm" data-ui data-hang>Hang here</button><button class="lw-shut" data-ui data-shoot aria-label="Take photo"></button></div>' +
    '<button class="lw-b" data-ui data-next aria-label="Next work" style="font-size:1.3rem">›</button></div></div>' +
    '<div class="lw-flash" data-flash hidden></div>' +
    '<div class="lw-cover" data-ui data-tap hidden style="background:rgba(0,0,0,.6)"><button class="lw-wide solid" data-tapbtn style="width:auto">Tap to start the camera</button></div>' +
    '<div class="lw-cover" data-ui data-err hidden style="background:rgba(0,0,0,.92)"><div style="max-width:22rem"><p style="font-family:var(--serif,Georgia,serif);font-size:1.6rem">Live view isn’t available</p>' +
    '<p data-errmsg style="margin-top:.8rem;font-size:.85rem;opacity:.75"></p><a class="lw-wide" data-photo href="#">Use a photo of your wall instead</a>' +
    '<button class="lw-wide" data-retry>Try again</button><button class="lw-wide" data-close style="border:0;opacity:.7">Close</button></div></div>' +
    '<div class="lw-shot" data-ui data-shot hidden><img data-shotimg alt=""><p data-hold hidden style="text-align:center;font-size:.75rem;opacity:.6;margin:0">Or press and hold the photo to save it.</p>' +
    '<div class="lw-row2"><button class="lw-wide" data-back style="flex:1">Back</button><button class="lw-wide solid" data-save style="flex:1">Save or share</button></div></div>';
  var Q = function (sel) { return root.querySelector('[' + sel + ']'); };
  var video = root.querySelector('video'), clip = root.querySelector('.lw-clip'), hold = root.querySelector('.lw-hold'), fill = Q('data-fade');
  var art = document.createElement('canvas'), shadow = document.createElement('div');
  shadow.style.cssText = 'position:absolute;top:0;left:0;right:0;bottom:0';
  fill.appendChild(shadow); fill.appendChild(art); fill.style.transition = 'opacity 160ms ease'; fill.style.opacity = '0';
  document.body.appendChild(root);
  var prevOverflow = document.documentElement.style.overflow;
  document.documentElement.style.overflow = 'hidden';

  var idx = index, dist = 3, ready = false, cam = 'asking', wide = true, fit = 'contain', swapTried = false, dead = false, stream = null, shot = null;
  var s = {
    piece: null, q: null, qs: null, ax: innerWidth / 2, ay: innerHeight / 2, anchored: false, T: I3, w: 0, h: 0, k: 0, bright: 1,
    visible: true, mode: 'follow', upSince: 0, offSince: 0, raise: false, lastT: 0, yaw: 0, d: null, P: null, u: [1, 0, 0],
  };
  var show = function (sel, on) { var el = Q(sel); if (on) el.removeAttribute('hidden'); else el.setAttribute('hidden', ''); };

  /* camera */
  var setCam = function (c) {
    cam = c;
    show('data-slow', c === 'slow' && !Q('data-err').offsetParent);
    show('data-tap', c === 'tap');
  };
  var play = function () { var p = video.play(); if (p && p.then) p.then(function () { setCam('on'); }, function () { setCam('tap'); }); };
  var fail = function (e) {
    Q('data-errmsg').textContent = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      ? 'Camera access is turned off for this site. Allow the camera for this site in your browser settings, then try again.'
      : e && e.name === 'NotReadableError' ? 'Another app or browser tab is using the camera. Close it, then try again.'
      : 'We couldn’t start your camera on this device.';
    Q('data-errmsg').textContent += ' (' + ((e && (e.name || e.message)) || 'unknown') + ')';
    show('data-err', true); show('data-slow', false);
  };
  var attach = function (p) {
    setCam('asking');
    var slow = setTimeout(function () { if (cam === 'asking') setCam('slow'); }, 2000);
    p.then(function (st) {
      clearTimeout(slow);
      if (dead) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      stream = st;
      video.muted = true; video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
      video.srcObject = st; play();
      setTimeout(function () { if (!dead && (video.paused || video.readyState < 2)) setCam('tap'); }, 2500);
    }, function (e) { clearTimeout(slow); fail(e); });
  };
  attach(start.stream);

  /* motion sensor */
  var onOri = function (e) {
    if (e.alpha == null || e.beta == null || e.gamma == null) return;
    var r = Math.PI / 180, a = screen.orientation ? screen.orientation.angle : (window.orientation || 0);
    s.q = qmul(qmul(qmul(qaxis(2, e.alpha * r), qaxis(0, e.beta * r)), qaxis(1, e.gamma * r)), qaxis(2, a * r));
  };
  addEventListener('deviceorientation', onOri);

  /* how the camera picture sits on the screen, and the lens's focal length in screen px */
  var layout = function () {
    var vw = video.videoWidth || 1080, vh = video.videoHeight || 1920, W = innerWidth, H = innerHeight;
    var scale = fit === 'cover' ? Math.max(W / vw, H / vh) : Math.min(W / vw, H / vh);
    var dw = vw * scale, dh = vh * scale, ox = (W - dw) / 2, oy = (H - dh) * (fit === 'cover' ? 0.5 : POS_Y);
    var matches = (vw >= vh) === (W >= H), half = Math.tan(FOV_LONG / 2) * (matches ? 1 : 0.75);
    return { scale: scale, dw: dw, dh: dh, ox: ox, oy: oy, f: (Math.max(vw, vh) / 2) / half * scale };
  };
  var homeAt = function () { if (fit === 'cover') return innerHeight / 2 - innerHeight * 0.06; var L = layout(); return L.oy + L.dh / 2; };
  var begin = function () { s.ax = innerWidth / 2; s.ay = homeAt(); s.d = null; s.anchored = true; s.mode = 'follow'; s.upSince = 0; s.offSince = 0; };
  var anchor = function () { s.ax = innerWidth / 2; s.ay = homeAt(); s.d = null; s.anchored = true; s.mode = 'hung'; s.offSince = 0; };
  /* a camera picture whose shape doesn't match the screen (Firefox on Android): ask the other way round once, then show it whole */
  var checkShape = function () {
    if (!video.videoWidth) return;
    var matches = (video.videoWidth >= video.videoHeight) === (innerWidth >= innerHeight);
    if (!matches && !swapTried) { swapTried = true; attach(cameraStream(video.videoHeight, video.videoWidth)); return; }
    fit = matches && !wide ? 'cover' : 'contain';
    video.style.objectFit = fit; video.style.objectPosition = fit === 'cover' ? '50% 50%' : '50% ' + (POS_Y * 100) + '%';
    var L = layout();
    var ins = fit === 'contain' ? 'inset(' + Math.max(0, L.oy) + 'px ' + Math.max(0, innerWidth - L.ox - L.dw) + 'px ' + Math.max(0, innerHeight - L.oy - L.dh) + 'px ' + Math.max(0, L.ox) + 'px)' : 'none';
    clip.style.clipPath = ins; clip.style.webkitClipPath = ins;
  };
  video.addEventListener('loadedmetadata', function () { checkShape(); ready = true; setTimeout(begin, 60); });
  video.addEventListener('resize', checkShape);
  video.addEventListener('playing', function () { setCam('on'); ready = true; });

  /* animation */
  var G = { pts: {}, n: 0, x: 0, y: 0, t: 0, onArt: false, ax: 0, ay: 0, pinch: 0, pinchDist: 3, Ti: I3, P: null, u: [1, 0, 0], k: 1, d: null, ang: 0, yaw: 0 };
  var raf = 0, topEl = Q('data-top'), botEl = Q('data-bot');
  var loop = function () {
    raf = requestAnimationFrame(loop);
    var p = s.piece; if (!p || !s.anchored) return;
    var now = performance.now(), dt = Math.min(500, now - (s.lastT || now)); s.lastT = now;
    if (s.q) {
      if (!s.qs) s.qs = s.q;
      else {
        // hand tremor (under a degree) is smoothed hard, real movement is followed quickly
        var dot = Math.abs(s.qs[0] * s.q[0] + s.qs[1] * s.q[1] + s.qs[2] * s.q[2] + s.qs[3] * s.q[3]);
        var ang = 2 * Math.acos(Math.min(1, dot)) * 180 / Math.PI;
        var tau = ang < 0.6 ? 220 : ang > 4 ? 35 : 220 - ((ang - 0.6) / 3.4) * 185;
        s.qs = qnlerp(s.qs, s.q, 1 - Math.exp(-dt / tau));
      }
    }
    var L = layout(), f = L.f, cx = innerWidth / 2, cy = innerHeight / 2, raise = false;
    var k = f / (dist * 100), w = p.wCm * k, h = p.hCm * k, homeY = homeAt();
    var T = [1, 0, s.ax - w / 2, 0, 1, s.ay - h / 2, 0, 0, 1];
    s.P = null;
    if (s.qs) {
      var R = qmat(s.qs), RD = mul3(R, D_FLIP), C = tr3(RD);
      var elev = Math.asin(clamp(-R[8], -1, 1));
      var aim = function (maxDeg) {
        var r = unit(mulv(RD, [0, (homeY - cy) / f, 1])), hz = Math.sqrt(r[0] * r[0] + r[1] * r[1]) || 1;
        var e = clamp(Math.asin(clamp(r[2], -1, 1)), -maxDeg * Math.PI / 180, maxDeg * Math.PI / 180);
        return [r[0] / hz * Math.cos(e), r[1] / hz * Math.cos(e), Math.sin(e)];
      };
      if (s.mode === 'follow') {
        s.d = aim(6); // near eye level, so a work hung while seated is still in view after standing
        if (Math.abs(elev) < FACING) { s.upSince = s.upSince || now; if (now - s.upSince > 300) { s.mode = 'hung'; s.offSince = 0; } }
        else { s.upSince = 0; raise = true; }
      }
      if (!s.d) s.d = aim(35); // "Hang here": where the phone points
      var d = s.d, hl = Math.sqrt(d[0] * d[0] + d[1] * d[1]);
      if (hl > 0.45) {
        // an upright wall at the set distance, turned by the two-finger twist; edges level and plumb
        var D = dist * 100 / hl, P = [d[0] * D, d[1] * D, d[2] * D];
        var cyw = Math.cos(s.yaw), syw = Math.sin(s.yaw), nx = d[0] / hl, ny = d[1] / hl;
        var n = [nx * cyw - ny * syw, nx * syw + ny * cyw, 0], u = [n[1], -n[0], 0];
        var KC = mul3([f, 0, cx, 0, f, cy, 0, 0, 1], C), Ku = mulv(KC, u), Kv = mulv(KC, [0, 0, 1]), KP = mulv(KC, P);
        var ha = (w / 2) / k, hb = (h / 2) / k;
        T = [Ku[0] / k, -Kv[0] / k, KP[0] - ha * Ku[0] + hb * Kv[0], Ku[1] / k, -Kv[1] / k, KP[1] - ha * Ku[1] + hb * Kv[1], Ku[2] / k, -Kv[2] / k, KP[2] - ha * Ku[2] + hb * Kv[2]];
        s.P = P; s.u = u;
      } else T = [1, 0, cx - w / 2, 0, 1, homeY - h / 2, 0, 0, 1];
    }
    var corners = [[0, 0], [w, 0], [0, h], [w, h]].map(function (c) { return applyH(T, c[0], c[1]); });
    var vis = corners.every(function (c) { return c.w > 0.05; });
    if (s.mode === 'hung' && s.qs) {
      // mostly out of sight for a moment (stood up, turned round): bring it back in front of the phone
      var top = Math.max(topEl.getBoundingClientRect().bottom, L.oy), bottom = Math.min(botEl.getBoundingClientRect().top + 40, L.oy + L.dh), seen = 0;
      if (vis) {
        var xs = corners.map(function (c) { return c.x; }), ys = corners.map(function (c) { return c.y; });
        var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs), y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
        seen = Math.max(0, Math.min(x1, innerWidth) - Math.max(x0, 0)) * Math.max(0, Math.min(y1, bottom) - Math.max(y0, top)) / Math.max(1, (x1 - x0) * (y1 - y0));
      }
      if (seen < 0.6 && !G.n) { s.offSince = s.offSince || now; if (now - s.offSince > 700) { s.mode = 'follow'; s.upSince = 0; s.offSince = 0; } }
      else s.offSince = 0;
    }
    if (raise !== s.raise) { s.raise = raise; show('data-raise', raise && ready && cam === 'on'); if (raise) show('data-tip', false); }
    s.T = T; s.w = w; s.h = h; s.k = k; s.visible = vis;
    hold.style.width = w + 'px'; hold.style.height = h + 'px'; hold.style.transform = cssMatrix(T); hold.style.visibility = vis ? 'visible' : 'hidden';
    shadow.style.boxShadow = (0.6 * k) + 'px ' + (1.8 * k) + 'px ' + (3.5 * k) + 'px rgba(0,0,0,0.38), 0 ' + (0.3 * k) + 'px ' + (0.8 * k) + 'px rgba(0,0,0,0.25)';
    art.style.filter = 'brightness(' + s.bright.toFixed(3) + ')';
    fill.style.opacity = ready && !fading ? '1' : '0';
  };
  raf = requestAnimationFrame(loop);

  /* the work's brightness follows the room the camera sees */
  var lc = document.createElement('canvas'); lc.width = lc.height = 24;
  var lx = lc.getContext('2d');
  var lightT = setInterval(function () {
    if (video.readyState < 2) return;
    try {
      lx.drawImage(video, 0, 0, 24, 24);
      var px = lx.getImageData(0, 0, 24, 24).data, Lm = 0;
      for (var i = 0; i < px.length; i += 4) Lm += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
      Lm /= (px.length / 4) * 255;
      s.bright += (clamp(0.72 + 0.45 * Lm, 0.78, 1.02) - s.bright) * 0.5;
    } catch (e) { /* not ready */ }
  }, 700);

  /* the current work */
  var fading = false, strip = Q('data-strip');
  strip.innerHTML = works.map(function (w, i) { return '<button data-i="' + i + '" aria-label="' + esc(w.title) + '"><img src="' + esc(w.thumb) + '" alt="" draggable="false"></button>'; }).join('');
  var setWork = function (i) {
    idx = (i + works.length) % works.length;
    var w = works[idx], myIdx = idx;
    Q('data-title').textContent = w.title;
    Q('data-size').textContent = sizeText(w.size) + (w.note ? ' · ' + w.note : '') + ' · Oak shadow frame';
    Array.prototype.forEach.call(strip.children, function (b, j) { b.className = j === idx ? 'on' : ''; });
    var on = strip.children[idx]; if (on && on.scrollIntoView) try { on.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (e) { /* old Safari */ }
    fading = true;
    compose(w).then(function (p) {
      if (myIdx !== idx || dead) return;
      art.width = p.canvas.width; art.height = p.canvas.height; art.getContext('2d').drawImage(p.canvas, 0, 0);
      s.piece = p; requestAnimationFrame(function () { fading = false; });
    });
    [works[(idx + 1) % works.length], works[(idx - 1 + works.length) % works.length]].forEach(function (x) { loadImg(x.img).catch(function () {}); });
  };
  var go = function (step) { setWork(idx + step); show('data-tip', false); };
  setWork(idx);
  var showDist = function () { Q('data-dist').textContent = dist.toFixed(1) + ' m from wall'; };
  showDist();
  var tipT = setTimeout(function () { show('data-tip', false); }, 6000);

  /* gestures: swipe for the next work, drag it along the wall, pinch for distance, twist to square it up */
  var isUI = function (t) { return !!(t && t.closest && t.closest('[data-ui]')); };
  var ptsArr = function () { return Object.keys(G.pts).map(function (k2) { return G.pts[k2]; }); };
  var onPic = function (Ti, x, y) { return applyH(Ti, x, y); };
  var down = function (e) {
    if (isUI(e.target)) return;
    G.pts[e.pointerId] = { x: e.clientX, y: e.clientY }; G.n = ptsArr().length;
    try { if (e.target.setPointerCapture && window.PointerEvent) e.target.setPointerCapture(e.pointerId); } catch (er) { /* touch fallback */ }
    if (G.n === 1) {
      var Ti = inv3(s.T), p = onPic(Ti, e.clientX, e.clientY);
      G.onArt = p.w > 0 && p.x >= 0 && p.x <= s.w && p.y >= 0 && p.y <= s.h;
      G.x = e.clientX; G.y = e.clientY; G.t = performance.now(); G.ax = s.ax; G.ay = s.ay;
      G.Ti = Ti; G.P = s.P; G.u = s.u; G.k = s.k; G.d = s.d;
      if (G.onArt && s.mode === 'follow') { s.mode = 'hung'; s.offSince = 0; }
    } else if (G.n === 2) {
      var ab = ptsArr(), a = ab[0], b = ab[1];
      G.pinch = Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y)); G.pinchDist = dist;
      G.ang = Math.atan2(b.y - a.y, b.x - a.x); G.yaw = s.yaw;
      s.ax = G.ax; s.ay = G.ay; if (G.d) s.d = G.d;
    }
  };
  var move = function (e) {
    if (!G.pts[e.pointerId]) return;
    G.pts[e.pointerId] = { x: e.clientX, y: e.clientY };
    if (G.n === 2) {
      var ab = ptsArr(), a = ab[0], b = ab[1], dd = Math.sqrt((a.x - b.x) * (a.x - b.x) + (a.y - b.y) * (a.y - b.y));
      if (G.pinch > 0) { dist = clamp(G.pinchDist * (G.pinch / dd), D_MIN, D_MAX); showDist(); }
      var turn = Math.atan2(b.y - a.y, b.x - a.x) - G.ang;
      if (turn > Math.PI) turn -= 2 * Math.PI; if (turn < -Math.PI) turn += 2 * Math.PI;
      s.yaw = clamp(G.yaw + turn, -1.05, 1.05);
      return;
    }
    if (G.onArt) {
      var p0 = onPic(G.Ti, G.x, G.y), p1 = onPic(G.Ti, e.clientX, e.clientY), dx = p1.x - p0.x, dy = p1.y - p0.y;
      if (G.P) { var cm = 1 / G.k; s.d = unit([G.P[0] + dx * cm * G.u[0], G.P[1] + dx * cm * G.u[1], G.P[2] - dy * cm]); }
      else { s.ax = G.ax + dx; s.ay = G.ay + dy; }
    }
  };
  var up = function (e) {
    if (!G.pts[e.pointerId]) return;
    var n = G.n; delete G.pts[e.pointerId]; G.n = ptsArr().length;
    if (n !== 1) { G.onArt = false; G.pinch = 0; return; }
    var dx = e.clientX - G.x, dy = e.clientY - G.y, dt = performance.now() - G.t;
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4 && (dt < 350 || !G.onArt)) {
      if (G.onArt) { s.ax = G.ax; s.ay = G.ay; if (G.d) s.d = G.d; } // a swipe, not a move
      go(dx < 0 ? 1 : -1);
    }
  };
  if (window.PointerEvent) {
    root.addEventListener('pointerdown', down); root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up); root.addEventListener('pointercancel', up);
  } else {
    // older iPhones (before iOS 13) have touch events only
    var each = function (fn) { return function (e) { if (isUI(e.target)) return; e.preventDefault(); for (var i = 0; i < e.changedTouches.length; i++) { var t = e.changedTouches[i]; fn({ pointerId: t.identifier, clientX: t.clientX, clientY: t.clientY, target: e.target }); } }; };
    root.addEventListener('touchstart', each(down), { passive: false }); root.addEventListener('touchmove', each(move), { passive: false });
    root.addEventListener('touchend', each(up), { passive: false }); root.addEventListener('touchcancel', each(up), { passive: false });
  }

  /* the photo: the camera picture as the screen shows it, with the work drawn in */
  var capture = function () {
    if (!s.piece || video.readyState < 2) return;
    show('data-flash', true); setTimeout(function () { show('data-flash', false); }, 180);
    var L = layout(), W = innerWidth, H = innerHeight, r = 1 / L.scale;
    var X0 = Math.max(L.ox, 0), Y0 = Math.max(L.oy, 0), X1 = Math.min(L.ox + L.dw, W), Y1 = Math.min(L.oy + L.dh, H);
    var out = document.createElement('canvas'); out.width = Math.round((X1 - X0) * r); out.height = Math.round((Y1 - Y0) * r);
    var x = out.getContext('2d');
    x.drawImage(video, (X0 - L.ox) * r, (Y0 - L.oy) * r, (X1 - X0) * r, (Y1 - Y0) * r, 0, 0, out.width, out.height);
    if (s.visible) {
      var q = [[0, 0], [s.w, 0], [s.w, s.h], [0, s.h]].map(function (c) { return applyH(s.T, c[0], c[1]); });
      var sh = function (ox, oy, blur, alpha) {
        x.save(); x.shadowColor = 'rgba(0,0,0,' + alpha + ')'; x.shadowBlur = blur * s.k * r; x.shadowOffsetX = ox * s.k * r; x.shadowOffsetY = oy * s.k * r;
        x.fillStyle = '#000'; x.beginPath(); q.forEach(function (p, i) { var px = (p.x - X0) * r, py = (p.y - Y0) * r; if (i) x.lineTo(px, py); else x.moveTo(px, py); });
        x.closePath(); x.fill(); x.restore();
      };
      sh(0.6, 1.8, 3.5, 0.38); sh(0, 0.3, 0.8, 0.25);
      warp(x, dimmed(s.piece.canvas, s.bright), s.T, s.w, s.h, r, X0, Y0);
    }
    var w = works[idx], fs = Math.round(out.width * 0.032), pad = Math.round(fs * 0.9);
    var grad = x.createLinearGradient(0, out.height - fs * 4.2, 0, out.height);
    grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,0.55)');
    x.fillStyle = grad; x.fillRect(0, out.height - fs * 4.2, out.width, fs * 4.2);
    x.fillStyle = '#fff'; x.font = fs + 'px "Cormorant Garamond", Georgia, serif';
    x.fillText(w.title + ', ' + sizeText(w.size), pad, out.height - pad - fs * 1.15);
    x.font = Math.round(fs * 0.62) + 'px system-ui, sans-serif'; x.globalAlpha = 0.85;
    x.fillText((BRAND[w.brand] ? BRAND[w.brand] + ' · ' : '') + 'NITA Gallery · nitagallery.com.au', pad, out.height - pad); x.globalAlpha = 1;
    out.toBlob(function (blob) {
      if (!blob) return;
      var name = w.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') + '-on-my-wall.jpg', file;
      try { file = new File([blob], name, { type: 'image/jpeg' }); } catch (e) { file = blob; file.name = name; }
      var share = false; try { share = !!(navigator.canShare && navigator.canShare({ files: [file] })); } catch (e) { share = false; }
      shot = { url: URL.createObjectURL(blob), file: file, name: name, share: share };
      Q('data-shotimg').src = shot.url; show('data-hold', !share); show('data-shot', true);
    }, 'image/jpeg', 0.92);
  };
  var save = function () {
    if (!shot) return;
    if (shot.share) { navigator.share({ files: [shot.file], title: works[idx].title }).catch(function () {}); return; }
    var a = document.createElement('a'); a.href = shot.url; a.download = shot.name; document.body.appendChild(a); a.click(); a.remove();
  };
  var closeShot = function () { if (shot) URL.revokeObjectURL(shot.url); shot = null; show('data-shot', false); };

  /* buttons */
  var close = function () {
    if (dead) return; dead = true;
    cancelAnimationFrame(raf); clearInterval(lightT); clearTimeout(tipT);
    removeEventListener('deviceorientation', onOri); removeEventListener('keydown', key); removeEventListener('orientationchange', turned);
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    closeShot(); root.remove(); document.documentElement.style.overflow = prevOverflow;
    if (onClose) onClose();
  };
  var key = function (e) { if (e.key === 'Escape') close(); };
  var turned = function () { setTimeout(function () { checkShape(); begin(); }, 300); };
  addEventListener('keydown', key); addEventListener('orientationchange', turned);
  root.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : e.target.parentNode;
    var has = function (a) { return t.closest('[' + a + ']'); };
    if (has('data-close')) close();
    else if (has('data-near')) { dist = clamp(+(dist - 0.25).toFixed(2), D_MIN, D_MAX); showDist(); }
    else if (has('data-far')) { dist = clamp(+(dist + 0.25).toFixed(2), D_MIN, D_MAX); showDist(); }
    else if (has('data-prev')) go(-1);
    else if (has('data-next')) go(1);
    else if (has('data-hang')) anchor();
    else if (has('data-shoot')) capture();
    else if (has('data-tapbtn')) play();
    else if (has('data-save')) save();
    else if (has('data-back')) closeShot();
    else if (has('data-retry')) { show('data-err', false); attach(cameraStream()); }
    else if (has('data-photo')) { e.preventDefault(); location.href = '/view-on-your-wall?item=' + encodeURIComponent(works[idx].key); }
    else if (has('data-wide')) {
      wide = !wide; var b = Q('data-wide'); b.textContent = wide ? 'Fill' : 'Wide';
      b.setAttribute('aria-label', wide ? 'Fill the screen' : 'Show the whole camera view');
      checkShape(); setTimeout(function () { s.mode = 'follow'; s.upSince = 0; }, 50);
    } else if (has('data-i')) { go(+has('data-i').getAttribute('data-i') - idx); }
  });
}

/* ---- the button in the artwork pop-ups ---- */
function launch(id) {
  var start = startLive(); // inside the tap
  catalog().then(function (cat) {
    var c = collection(cat.items || [], id);
    if (!c) { if (start.stream && start.stream.then) start.stream.then(function (st) { st.getTracks().forEach(function (t) { t.stop(); }); }, function () {}); return; }
    open(start, c.list, c.index);
  });
}
/* the size chosen in a print's pop-up decides which variant is shown */
function idFor(link) {
  var m = /[?&]item=([^&]+)/.exec(link.getAttribute('href') || ''), id = m ? decodeURIComponent(m[1]) : '';
  var box = link.closest('[data-item]'), sel = box && box.querySelector('select');
  if (sel && sel.value) id = sel.value;
  return id;
}
function addButtons(scope) {
  if (!supported()) return;
  Array.prototype.forEach.call((scope || document).querySelectorAll('a.wall-link:not(.live-link)'), function (a) {
    var prev = a.previousElementSibling;
    if (prev && prev.classList.contains('live-link')) return;
    addCSS();
    var b = document.createElement('a');
    b.className = 'wall-link live-link'; b.href = '#'; b.textContent = 'Live on your wall';
    b.setAttribute('role', 'button');
    a.parentNode.insertBefore(b, a);
  });
}
document.addEventListener('click', function (e) {
  var b = e.target.closest && e.target.closest('.live-link');
  if (!b) return;
  e.preventDefault();
  var link = b.nextElementSibling;
  if (link) launch(idFor(link));
});
if (supported()) {
  var mo = new MutationObserver(function () { addButtons(document.getElementById('mInfo') || document); });
  var watch = function () { var m = document.getElementById('mInfo'); if (m) mo.observe(m, { childList: true, subtree: true }); addButtons(m || document); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', watch); else watch();
  catalog(); // fetch the list now, so the live view opens straight away
}
window.LIVEWALL = { supported: supported, launch: launch };
})();
