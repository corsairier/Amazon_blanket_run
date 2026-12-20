# Regenerate docs/architecture.svg:  python3 scripts/architecture.py
# Generates docs/architecture.svg: layered, hand-placed reference-architecture diagram.
W, H = 1960, 1010
out = []
def esc(s): return s.replace('&', '&amp;').replace('<', '&lt;')
COL = {'user': '#1F3A5F', 'edge': '#B26A00', 'api': '#C2185B', 'lambda': '#D9502E', 'data': '#2E7D4F', 'event': '#5B2EA6', 'ext': '#0B6E99', 'ops': '#4A5B73'}

def group(x, y, w, h, title, color, dashed=False):
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="14" fill="{color}0D" stroke="{color}" stroke-width="1.5" {"stroke-dasharray=\"6 5\"" if dashed else ""}/>')
    tw = 9 * len(title) + 24
    out.append(f'<rect x="{x+14}" y="{y-13}" width="{tw}" height="26" rx="13" fill="{color}"/>')
    out.append(f'<text x="{x+14+tw/2}" y="{y+5}" text-anchor="middle" class="gt">{esc(title)}</text>')

def box(x, y, w, h, title, sub='', color='#1F3A5F', tag=''):
    out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="#fff" stroke="#D5DCE6" stroke-width="1.2" filter="url(#sh)"/>')
    out.append(f'<rect x="{x}" y="{y}" width="6" height="{h}" rx="3" fill="{color}"/>')
    ty = y + (h/2 - (9 if sub else -5))
    out.append(f'<text x="{x+18}" y="{ty}" class="bt">{esc(title)}</text>')
    for i, line in enumerate(sub.split('\n') if sub else []):
        out.append(f'<text x="{x+18}" y="{ty+20+i*17}" class="bs">{esc(line)}</text>')
    if tag:
        tw = 7.2 * len(tag) + 14
        out.append(f'<rect x="{x+w-tw-8}" y="{y+8}" width="{tw}" height="18" rx="9" fill="{color}1F"/>')
        out.append(f'<text x="{x+w-tw/2-8}" y="{y+21}" text-anchor="middle" class="tag" fill="{color}">{esc(tag)}</text>')

def arrow(pts, label='', lx=None, ly=None, dashed=False, color='#4A5B73', anchor='middle'):
    d = 'M' + ' L'.join(f'{x},{y}' for x, y in pts)
    out.append(f'<path d="{d}" fill="none" stroke="{color}" stroke-width="1.8" {"stroke-dasharray=\"6 5\"" if dashed else ""} marker-end="url(#ah)"/>')
    if label:
        if lx is None:
            (x1, y1), (x2, y2) = pts[0], pts[1]
            lx, ly = (x1 + x2) / 2, (y1 + y2) / 2 - 8
        for i, line in enumerate(label.split('\n')):
            out.append(f'<text x="{lx}" y="{ly+i*15}" text-anchor="{anchor}" class="al">{esc(line)}</text>')

def step(x, y, n):
    out.append(f'<circle cx="{x}" cy="{y}" r="12" fill="#16263D"/><text x="{x}" y="{y+4.5}" text-anchor="middle" class="sn">{n}</text>')

# ---------- groups ----------
group(30, 140, 210, 380, 'Users', COL['user'])
group(280, 140, 240, 380, 'Edge & identity', COL['edge'])
group(560, 140, 230, 380, 'API', COL['api'])
group(830, 140, 250, 520, 'Compute · AWS Lambda', COL['lambda'])
group(1120, 140, 270, 520, 'Data · Amazon DynamoDB', COL['data'])
group(1430, 340, 500, 470, 'Event-driven · Amazon EventBridge', COL['event'])
group(30, 570, 210, 120, 'Delivery', COL['ops'])
group(560, 700, 520, 110, 'Scheduled jobs', COL['ops'])

# ---------- users ----------
box(48, 170, 175, 92, 'Volunteer', 'Installable PWA\nworks offline', COL['user'])
box(48, 285, 175, 70, 'Shelter staff', 'posts needs', COL['user'])
box(48, 378, 175, 70, 'Coordinator', 'stock & oversight', COL['user'])
out.append(f'<text x="135" y="490" text-anchor="middle" class="bs">service worker + offline outbox</text>')
# ---------- edge ----------
box(298, 170, 205, 70, 'Amazon Cognito', 'sign-in · 3 role groups', COL['edge'])
box(298, 270, 205, 70, 'Amazon Location', 'map tiles · road routes', COL['edge'])
box(298, 420, 205, 70, 'AWS Amplify Hosting', 'global CDN', COL['edge'])
# ---------- api ----------
box(578, 270, 195, 130, 'AWS AppSync', 'GraphQL API\nreal-time subscriptions\nrole-based auth', COL['api'])
# ---------- compute ----------
box(848, 200, 215, 110, 'Claim engine', 'claim · pickup · deliver\ncancel · reroute · edit\nPowertools idempotency', COL['lambda'], 'λ')
box(848, 420, 215, 70, 'Need intake', 'text → structured needs', COL['lambda'], 'λ')
box(848, 560, 215, 75, 'Amazon Bedrock', 'Nova · Converse API\n(+ rules fallback)', COL['ext'])
# ---------- data ----------
box(1140, 180, 230, 80, 'Stock · Needs · Claims', 'points · shelters\nconditional transactions', COL['data'])
box(1140, 290, 230, 62, 'Idempotency keys', 'TTL 24 h', COL['data'])
box(1140, 390, 230, 80, 'Event log', 'transactional outbox\nDynamoDB Stream', COL['data'])
out.append(f'<text x="1255" y="520" text-anchor="middle" class="bs">counters guarded by</text>')
out.append(f'<text x="1255" y="537" text-anchor="middle" class="bs">condition expressions:</text>')
out.append(f'<text x="1255" y="560" text-anchor="middle" class="bt" style="font-size:14px">no oversell, ever</text>')
# ---------- events ----------
box(1450, 390, 215, 80, 'Outbox relay', 'stream → bus + live UI\npartial batch retries', COL['lambda'], 'λ')
box(1450, 545, 215, 80, 'EventBridge bus', 'domain events', COL['event'])
box(1450, 700, 215, 70, 'Amazon SQS', 'dead-letter queue', COL['event'])
box(1700, 390, 210, 80, 'Reroute advisor', 'needs changed mid-route\n→ nearest shelter', COL['lambda'], 'λ')
box(1700, 545, 210, 70, 'Notifier', 'idempotent per event', COL['lambda'], 'λ')
box(1700, 650, 98, 60, 'SES', 'email', COL['ext'])
box(1812, 650, 98, 60, 'SNS', 'alerts', COL['ext'])
# ---------- scheduled ----------
box(578, 725, 195, 70, 'EventBridge Scheduler', 'every 2 minutes', COL['event'])
box(848, 725, 215, 70, 'Lease sweeper', 'releases abandoned claims', COL['lambda'], 'λ')
# ---------- delivery ----------
box(48, 600, 175, 72, 'GitHub', 'Actions CI on every push', COL['ops'])
# ---------- observability bar ----------
out.append(f'<rect x="30" y="850" width="1900" height="56" rx="12" fill="#16263D"/>')
out.append(f'<text x="980" y="884" text-anchor="middle" class="obs">Amazon CloudWatch · Powertools for AWS Lambda — structured logs, business metrics (claims, conflicts, reroutes, expiries), tracing ids</text>')
out.append(f'<text x="980" y="950" text-anchor="middle" class="bs">Everything is defined as code with AWS Amplify Gen 2 (CDK) and deployed from GitHub on every push to main.</text>')

# ---------- arrows ----------
arrow([(240, 205), (298, 205)])
arrow([(240, 305), (298, 305)])
arrow([(240, 455), (298, 455)])
arrow([(240, 375), (578, 375)], 'queries · commands', 410, 367)
out.append(f'<text x="420" y="390" text-anchor="middle" class="al"> </text>')
arrow([(135, 600), (135, 560), (400, 560), (400, 490)], 'push → deploy backend + app', 268, 552)
arrow([(773, 320), (810, 320), (810, 255), (848, 255)], 'commands', 812, 192, anchor='start')
arrow([(773, 380), (810, 380), (810, 455), (848, 455)])
arrow([(720, 270), (720, 172), (1100, 172), (1100, 205), (1140, 205)], 'reads', 712, 225, anchor='end')
arrow([(1063, 245), (1140, 245)])
for i, t in enumerate(['① ONE DynamoDB transaction', 'stock + need + claim', '+ event-log row', '+ idempotency key']):
    out.append(f'<text x="955" y="{345+i*17}" text-anchor="middle" class="{"bt" if i == 0 else "bs"}" style="font-size:{13 if i == 0 else 12.5}px">{t}</text>')
arrow([(955, 490), (955, 560)])
arrow([(1370, 430), (1450, 430)], 'stream', 1410, 422)
arrow([(1557, 390), (1557, 110), (660, 110), (660, 270)], 'live updates to every open screen (≈ 1 s)', 1100, 102)
arrow([(1557, 470), (1557, 545)])
arrow([(1665, 570), (1700, 570)], '')
arrow([(1665, 560), (1682, 560), (1682, 430), (1700, 430)], 'need reduced', 1676, 505, anchor='end')
arrow([(1557, 625), (1557, 700)], 'failed deliveries', 1568, 668, dashed=True, anchor='start')
arrow([(1805, 615), (1805, 630), (1749, 630), (1749, 650)])
arrow([(1805, 615), (1805, 630), (1861, 630), (1861, 650)])
arrow([(1805, 390), (1805, 220), (1370, 220)], 'reroute suggestion', 1590, 212)
arrow([(773, 760), (848, 760)])
arrow([(1063, 760), (1255, 760), (1255, 660)], 'release expired claims', 1265, 720, anchor='start')

# step markers for the two hard parts
step(1101, 228, 1)
step(1557, 525, 2)

svg = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {H}" width="{W}" height="{H}" font-family="Inter, 'Segoe UI', Roboto, Arial, sans-serif">
<defs>
  <marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#4A5B73"/></marker>
  <filter id="sh" x="-5%" y="-5%" width="110%" height="120%"><feDropShadow dx="0" dy="1.5" stdDeviation="1.5" flood-color="#16263D" flood-opacity="0.10"/></filter>
  <style>
    .gt {{ font-size: 13px; font-weight: 700; fill: #fff; letter-spacing: .2px }}
    .bt {{ font-size: 15px; font-weight: 700; fill: #16263D }}
    .bs {{ font-size: 12.5px; fill: #4A5B73 }}
    .al {{ font-size: 12px; fill: #4A5B73; font-style: italic; paint-order: stroke; stroke: #fff; stroke-width: 4px }}
    .tag {{ font-size: 11px; font-weight: 700 }}
    .sn {{ font-size: 13px; font-weight: 700; fill: #fff }}
    .obs {{ font-size: 15px; fill: #fff; font-weight: 600 }}
    .title {{ font-size: 24px; font-weight: 800; fill: #16263D }}
    .subtitle {{ font-size: 14px; fill: #4A5B73 }}
  </style>
</defs>
<rect width="100%" height="100%" fill="#FBFCFE"/>
<text x="30" y="48" class="title">Blanket Run · AWS architecture</text>
<text x="30" y="74" class="subtitle">Serverless, event-driven, offline-first.  ① one transaction makes double claims impossible   ② every change is an event that drives reroutes, alerts and live screens</text>
{chr(10).join(out)}
</svg>'''
open(__import__('pathlib').Path(__file__).resolve().parent.parent / 'docs' / 'architecture.svg', 'w').write(svg)
