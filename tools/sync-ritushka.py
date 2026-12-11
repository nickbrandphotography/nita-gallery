"""Bring NITA Gallery's Ritushka works in line with ritushka.com.

ritushka.com is the source of truth (Ritushka keeps it current from her /admin register).
This reads every artwork and print page there (their schema.org data) and updates:
  data.js        the Ritushka page's artworks (title, size, price, sold, framed; new works added)
  catalog.json   the shop price list (paintings and limited edition prints)
  shop.html      the Ritushka painting and print cards, filter counts and schema.org list
  ritushka.html  the schema.org list of available paintings and the no-JavaScript list
  img/rit/       photos of new works (900 px, and 1800 px in img/rit/hi/)
Prices quoted in index.html and llms.txt ("from A$x to A$y") are updated too.

Run from the site folder:   python tools/sync-ritushka.py          (writes the changes)
                            python tools/sync-ritushka.py --dry    (only reports them)
Then run node tools/bump-asset-versions.mjs, check the pages, commit and push.
Works that exist on NITA but not on ritushka.com are reported, never deleted.
"""
import html, io, json, re, sys, urllib.request
from pathlib import Path

SITE = Path(__file__).resolve().parent.parent
RIT = 'https://www.ritushka.com'
NITA = 'https://www.nitagallery.com.au'
DRY = '--dry' in sys.argv
COLS = {'Abstract Landscapes': 'landscape', 'Abstract Seascapes': 'seascape', 'Coastal Abstract Art': 'seascape',
        'Ocean Inspired Paintings': 'seascape', 'Statement Artworks': 'statement', 'Other Works': 'other',
        'Large Scale Paintings': 'large'}
TIERS = {'s': ('Small', 50), 'm': ('Medium', 30), 'l': ('Large', 15)}
PRINT_DESC = ('Limited edition print, {dims}, unframed. Archival pigment giclée on 308gsm Hahnemühle cotton rag paper, '
              'hand-signed and numbered by the artist, with a certificate of authenticity. Edition of {ed}.')

def get(url, binary=False):
    req = urllib.request.Request(url, headers={'User-Agent': 'nita-gallery-sync'})
    with urllib.request.urlopen(req, timeout=60) as r:
        b = r.read()
    return b if binary else b.decode('utf-8')

def ld(page):
    for m in re.findall(r'<script type="application/ld\+json"[^>]*>(.*?)</script>', page, re.S):
        try:
            j = json.loads(m)
        except ValueError:
            continue
        yield from j.get('@graph', [j])

money = lambda n: f'{n:,}'

def story_of(name, desc):
    # the opening line of the work's story; works with no story yet start straight in on "X is an original painting"
    before = desc.split(f' {name} is an original')[0].strip()
    if before and not desc.startswith(f'{name} is an original'):
        return before
    return re.split(r'(?<=[.!?])\s', desc, maxsplit=1)[0].strip()
log = []
def note(msg):
    log.append(msg); print(msg)

# ---------------------------------------------------------------- read ritushka.com
sitemap = get(RIT + '/sitemap.xml')
art_urls = re.findall(r'<loc>([^<]*/artwork/[^<]+)</loc>', sitemap)
print_urls = re.findall(r'<loc>([^<]*/limited-edition-prints/[^<]+)</loc>', sitemap)
live = {}
for u in art_urls:
    graph = list(ld(get(u)))
    a = next((g for g in graph if g.get('@type') == 'VisualArtwork'), None)
    if not a or not a.get('identifier'):
        continue
    crumbs = next((g['itemListElement'] for g in graph if g.get('@type') == 'BreadcrumbList'), [])
    o = a.get('offers') or {}
    desc = a.get('description', '')
    fm = re.search(r'A\$[\d,]+ (unframed|framed)', desc)
    live[a['identifier']] = dict(
        id=a['identifier'], title=a['name'], slug=u.rstrip('/').rsplit('/', 1)[1],
        w=a['width']['value'], h=a['height']['value'], price=o.get('price'),
        sold='InStock' not in (o.get('availability') or ''), framed=(fm.group(1) == 'framed') if fm else None,
        story=story_of(a['name'], desc), image=a.get('image'),
        col=crumbs[2]['name'] if len(crumbs) > 3 else '')
prints = {}
for u in print_urls:
    slug = u.rstrip('/').rsplit('/', 1)[1]
    for g in ld(get(u)):
        if g.get('@type') == 'Product':
            for o in g['offers'].get('offers', []):
                t = o['sku'].rsplit('-', 1)[1][0].lower()
                dims = re.search(r'([\d.]+ × [\d.]+ cm)', o['name']).group(1)
                prints.setdefault(slug, {})[t] = dict(price=o['price'], dims=dims)
print(f'ritushka.com: {len(live)} artworks, {len(prints)} print pages')

# ---------------------------------------------------------------- data.js
djs = (SITE / 'data.js').read_text(encoding='utf-8')
head, data = djs[:djs.index('{')], json.loads(djs[djs.index('{'):djs.rindex('}') + 1])
tail = djs[djs.rindex('}') + 1:]
works = {w['id']: w for w in data['rit']}
for w in data['rit']:
    if w['id'] not in live:
        note(f"! {w['id']} {w['title']} is on NITA but not on ritushka.com (left as is)")

def swapped(a, b):
    nums = lambda x: re.findall(r'[\d.]+', x)
    return a != b and nums(a) == nums(b)[::-1]

def img_paths(slug):
    return f'img/rit/{slug}.jpg', f'img/rit/hi/{slug}.jpg'

def fetch_image(r):
    from PIL import Image
    small, hi = img_paths(r['slug'])
    im = Image.open(io.BytesIO(get(r['image'], binary=True))).convert('RGB')
    out = {}
    for path, edge in ((small, 900), (hi, 1800)):
        c = im.copy(); c.thumbnail((edge, edge), Image.LANCZOS)
        if not DRY:
            c.save(SITE / path, quality=86, optimize=True, progressive=True)
        out[edge] = c.size
    return out[900]

for k in sorted(live):
    r = live[k]
    size = f"{r['h']} × {r['w']} cm"
    price = f"A${money(r['price'])}" if r['price'] else None
    if k in works:
        w = works[k]
        if swapped(w['size'], size):
            note(f"! {k} {r['title']}: ritushka.com gives {size}, NITA has {w['size']} (same numbers swapped); kept NITA's, check the register")
            size = w['size']
        story = r['story'].rstrip('.')
        if w.get('text', '').startswith(f"{w['title']} is an original") and not story.startswith(f"{r['title']} is an original"):
            note(f"  {k} {r['title']}: story added from ritushka.com")
            w['text'] = story          # placeholder replaced; stories written for NITA are never overwritten
        for field, new in (('title', r['title']), ('size', size), ('price', price), ('sold', r['sold'])) + \
                ((('framed', r['framed']),) if r['framed'] is not None else ()):
            if w.get(field) != new:
                note(f"  {k} {r['title']}: {field} {w.get(field)} -> {new}")
                w[field] = new
    else:
        wd, ht = fetch_image(r)
        small, hi = img_paths(r['slug'])
        w = dict(id=k, title=r['title'], size=size, price=price, sold=r['sold'], framed=bool(r['framed']),
                 text=r['story'].rstrip('.'), img=f'{small}?v=2', cols=[COLS[r['col']]] if r['col'] in COLS else [],
                 w=wd, h=ht, hi=f'{hi}?v=2')
        data['rit'].append(w); works[k] = w
        note(f"+ {k} {r['title']}, {size}, {price}{' (sold)' if r['sold'] else ''}: new on NITA")
data['rit'].sort(key=lambda w: w['id'])

# ---------------------------------------------------------------- catalog.json
cat_path = SITE / 'catalog.json'
cat = json.loads(cat_path.read_text(encoding='utf-8'))
items = cat['items']
by_id = {i['id']: i for i in items}
slug_of = {k: r['slug'] for k, r in live.items()}

def painting_desc(w):
    frame = 'with a floating oak frame' if w['framed'] else 'unframed'
    return f"Original acrylic on canvas, {w['size']}, {frame}. Signed, with a certificate of authenticity."

new_paintings, new_prints = [], []
for w in data['rit']:
    if w['id'] not in live:
        continue
    cid = 'rit-' + w['id'][4:]
    small, hi = w['img'], w['hi']
    want = dict(name=w['title'], price=live[w['id']]['price'], sold=w['sold'], size=w['size'], desc=painting_desc(w))
    if cid in by_id:
        it = by_id[cid]
        for f, v in want.items():
            if it.get(f) != v:
                if f != 'desc':
                    note(f"  shop {cid} {w['title']}: {f} {it.get(f)} -> {v}")
                it[f] = v
    else:
        it = dict(id=cid, brand='ritushka', type='Paintings', name=w['title'], price=want['price'], sold=w['sold'],
                  ship='art', size=w['size'], img=hi, thumb=small, alt=f"{w['title']}, acrylic on canvas by Ritushka",
                  desc=want['desc'], max=1)
        new_paintings.append(it); by_id[cid] = it
    slug = slug_of[w['id']]
    offered = prints.get(slug, {})
    for t, (label, ed) in TIERS.items():
        pid = f'pr-{slug}-{t}'
        if t not in offered:
            if pid in by_id:
                note(f"- shop {pid}: {label} print of {w['title']} is not offered on ritushka.com, removed")
                items.remove(by_id.pop(pid))
            continue
        p = offered[t]
        dims = by_id[pid]['dims'] if pid in by_id and swapped(by_id[pid]['dims'], p['dims']) else p['dims']
        want = dict(price=p['price'], dims=dims, desc=PRINT_DESC.format(dims=dims, ed=ed))
        if pid in by_id:
            it = by_id[pid]
            for f, v in want.items():
                if it.get(f) != v:
                    if f != 'desc':
                        note(f"  shop {pid}: {f} {it.get(f)} -> {v}")
                    it[f] = v
            it['name'] = f"{w['title']} ({label} print)"; it['title'] = w['title']
        else:
            it = dict(id=pid, brand='ritushka', type='Prints', name=f"{w['title']} ({label} print)", title=w['title'],
                      variant=label, dims=p['dims'], edition=ed, of=cid, print=slug, price=p['price'], sold=False,
                      img=hi, thumb=small, alt=f"{w['title']}, limited edition print of the painting by Ritushka",
                      desc=want['desc'], max=3)
            new_prints.append(it); by_id[pid] = it
            note(f"+ shop {pid}: {label} print of {w['title']}, A${p['price']}")

def insert_after_last(pred, new):
    if not new:
        return
    last = max(i for i, x in enumerate(items) if pred(x))
    items[last + 1:last + 1] = new
insert_after_last(lambda x: x['brand'] == 'ritushka' and x['type'] == 'Paintings', new_paintings)
insert_after_last(lambda x: x['brand'] == 'ritushka' and x['type'] == 'Prints', new_prints)
# keep prints grouped per artwork in painting order (rit-0001 first), Small/Medium/Large
pr_idx = [i for i, x in enumerate(items) if x['brand'] == 'ritushka' and x['type'] == 'Prints']
pr_sorted = sorted((items[i] for i in pr_idx), key=lambda x: (x['of'], 'sml'.index(x['id'][-1])))
for i, x in zip(pr_idx, pr_sorted):
    items[i] = x

# ---------------------------------------------------------------- shop.html
esc = lambda s: html.escape(str(s), quote=True)
def painting_card(it):
    slug = slug_of['RIT-' + it['id'][4:]]
    return (f'<li class="s-card priced art" data-item="{it["id"]}" data-slug="paintings" data-brand="ritushka">'
            f'<button class="s-img" type="button" data-open aria-label="View {esc(it["name"])}"><img src="{it["thumb"]}" alt="{esc(it["alt"])}" loading="lazy"></button>'
            f'<div class="s-info"><small>Ritushka · Paintings</small><h3>{esc(it["name"])}</h3>'
            f'<a class="more" href="{RIT}/artwork/{slug}">More on {esc(it["name"])}</a><p class="pr">AUD ${money(it["price"])}</p>'
            f'<button class="add" type="button" data-add="{it["id"]}">Add to cart</button>'
            f'<a class="ask" data-mail="gallery" data-subject="Enquiry — Ritushka {esc(it["name"])}" href="#">Ask about this piece</a></div></li>')

def print_card(group):
    f = group[0]; t = esc(f['title'])
    opts = ''.join(f'<option value="{p["id"]}" data-price="AUD ${money(p["price"])}" data-ed="Edition of {p["edition"]}">'
                   f'{p["variant"]} · {p["dims"]} · AUD ${money(p["price"])}</option>' for p in group)
    return (f'<li class="s-card priced art print" data-item="{f["id"]}" data-slug="prints" data-brand="ritushka" data-print="{f["print"]}">'
            f'<button class="s-img" type="button" data-open aria-label="View {t} print"><img src="{f["thumb"]}" alt="{esc(f["alt"])}" loading="lazy"></button>'
            f'<div class="s-info"><small>Ritushka · Limited edition print</small><h3>{t}</h3>'
            f'<a class="more" href="{RIT}/limited-edition-prints/{f["print"]}">More on {t}</a>'
            f'<select class="sizes" aria-label="Size for {t}">{opts}</select><p class="pr">AUD ${money(f["price"])}</p>'
            f'<p class="ed">Edition of {f["edition"]}, signed and numbered</p>'
            f'<button class="add" type="button" data-add="{f["id"]}">Add to cart</button></div></li>')

paintings = [x for x in items if x['brand'] == 'ritushka' and x['type'] == 'Paintings' and not x['sold'] and x.get('price')]
groups = {}
for x in items:
    if x['brand'] == 'ritushka' and x['type'] == 'Prints':
        groups.setdefault(x['print'], []).append(x)

shop = (SITE / 'shop.html').read_text(encoding='utf-8')
CARD = r'<li class="s-card[^"]*" data-item="{}[^"]*"[^>]*>.*?</div></li>'
def replace_run(page, prefix, new_html):
    ms = list(re.finditer(CARD.format(re.escape(prefix)), page, re.S))
    a, b = ms[0].start(), ms[-1].end()
    assert all(m.start() == (ms[i - 1].end() if i else a) for i, m in enumerate(ms)), f'{prefix} cards are not one run'
    return page[:a] + new_html + page[b:]
shop = replace_run(shop, 'rit-', ''.join(painting_card(p) for p in paintings))
shop = replace_run(shop, 'pr-', ''.join(print_card(g) for g in groups.values()))
counts = {'paintings': len(paintings), 'prints': len(groups)}
for f, n in counts.items():
    shop = re.sub(rf'(data-f="{f}">[^<]*<i>)\d+(</i>)', rf'\g<1>{n}\2', shop)
total = len(re.findall(r'<li class="s-card', shop))
shop = re.sub(r'(data-f="all">All <i>)\d+(</i>)', rf'\g<1>{total}\2', shop)

def offer(price):
    return {"@type": "Offer", "price": str(price), "priceCurrency": "AUD", "url": f"{NITA}/shop",
            "availability": "https://schema.org/InStock", "itemCondition": "https://schema.org/NewCondition",
            "seller": {"@id": f"{NITA}/#gallery"}}
def product(it, category, same):
    return {"@type": "Product", "name": it['name'], "image": f"{NITA}/{it['img']}", "description": it['desc'],
            "brand": {"@type": "Brand", "name": "Ritushka"}, "category": category, "offers": offer(it['price']), "sameAs": same}

lds = list(re.finditer(r'(<script type="application/ld\+json">)(.*?)(</script>)', shop, re.S))
m = next(x for x in lds if '"ItemList"' in x.group(2))
j = json.loads(m.group(2))
els = [e['item'] for e in j['itemListElement']]
is_rit = lambda e, cat: isinstance(e.get('brand'), dict) and e['brand'].get('name') == 'Ritushka' and e.get('category') == cat
def swap(els, cat, new):
    idx = [i for i, e in enumerate(els) if is_rit(e, cat)]
    return els[:idx[0]] + new + els[idx[-1] + 1:]
els = swap(els, 'Paintings', [product(p, 'Paintings', f"{RIT}/artwork/{slug_of['RIT-' + p['id'][4:]]}") for p in paintings])
els = swap(els, 'Prints', [product(p, 'Prints', f"{RIT}/limited-edition-prints/{p['print']}") for g in groups.values() for p in g])
j['itemListElement'] = [{"@type": "ListItem", "position": i + 1, "item": e} for i, e in enumerate(els)]
shop = shop[:m.start(2)] + json.dumps(j, ensure_ascii=False, separators=(',', ':')) + shop[m.end(2):]

# ---------------------------------------------------------------- ritushka.html
rp = (SITE / 'ritushka.html').read_text(encoding='utf-8')
lds = list(re.finditer(r'(<script type="application/ld\+json">)(.*?)(</script>)', rp, re.S))
m = next(x for x in lds if '"ItemList"' in x.group(2))
j = json.loads(m.group(2))
avail = [w for w in data['rit'] if not w['sold'] and w['price']]
j['itemListElement'] = [{"@type": "ListItem", "position": i + 1, "item": {
    "@type": "VisualArtwork", "name": w['title'], "creator": {"@type": "Person", "name": "Ritushka"},
    "artMedium": "Acrylic on canvas", "image": f"{NITA}/{w['img']}", "description": w['text'],
    "offers": {"@type": "Offer", "price": w['price'].replace('A$', '').replace(',', ''), "priceCurrency": "AUD",
               "availability": "https://schema.org/InStock", "seller": {"@id": f"{NITA}/#gallery"}}}}
    for i, w in enumerate(avail)]
rp = rp[:m.start(2)] + json.dumps(j, ensure_ascii=False, separators=(',', ':')) + rp[m.end(2):]
def ns_item(w):
    state = 'Sold' if w['sold'] else f"{w['price']} {'framed' if w['framed'] else 'unframed'}"
    return f"<li><b>{esc(w['title'])}</b>, {w['size']}, acrylic on canvas. {state}. {esc(w['text'])}</li>"
a = rp.index('<h2>Original paintings by Ritushka</h2><ul>') + len('<h2>Original paintings by Ritushka</h2><ul>')
b = rp.index('</ul></section></noscript>', a)
rp = rp[:a] + ''.join(ns_item(w) for w in data['rit']) + rp[b:]

# ---------------------------------------------------------------- quoted price range
prices = [live[w['id']]['price'] for w in avail if w['id'] in live]
lo, hi_ = f'A${money(min(prices))}', f'A${money(max(prices))}'
range_files = {}
for name in ('index.html', 'llms.txt', 'ritushka.html'):
    text = rp if name == 'ritushka.html' else (SITE / name).read_text(encoding='utf-8')
    new = re.sub(r'(original paintings[^.]{0,60}?from )A\$[\d,]+ to A\$[\d,]+', rf'\g<1>{lo} to {hi_}', text)
    new = re.sub(r'(original paintings \(available works\): )A\$[\d,]+ to A\$[\d,]+', rf'\g<1>{lo} to {hi_}', new)
    new = re.sub(r'(paintings by Ritushka, from )A\$[\d,]+', rf'\g<1>{lo}', new)
    range_files[name] = new
rp = range_files.pop('ritushka.html')

# ---------------------------------------------------------------- write
print(f'\nNITA after sync: {len(data["rit"])} Ritushka works ({len(avail)} available), shop: {counts["paintings"]} paintings, '
      f'{counts["prints"]} print cards, price range {lo} to {hi_}')
if DRY:
    print('(dry run: nothing written)'); sys.exit()
(SITE / 'data.js').write_text(head + json.dumps(data, ensure_ascii=False, indent=1) + tail, encoding='utf-8')
cat_path.write_text(json.dumps(cat, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
(SITE / 'shop.html').write_text(shop, encoding='utf-8')
(SITE / 'ritushka.html').write_text(rp, encoding='utf-8')
for name, text in range_files.items():
    (SITE / name).write_text(text, encoding='utf-8')
print('Written. Now run: node tools/bump-asset-versions.mjs')
