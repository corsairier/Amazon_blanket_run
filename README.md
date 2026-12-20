# Blanket Run 🧣

**Turn a pile of donated blankets into deliveries to the shelters that need them tonight.**

[![CI](https://github.com/corsairier/Amazon_blanket_run/actions/workflows/ci.yml/badge.svg)](https://github.com/corsairier/Amazon_blanket_run/actions/workflows/ci.yml)
&nbsp;**Live app:** https://main.d2k8kvy17sk40m.amplifyapp.com &nbsp;·&nbsp; **Built for** WeMakeDevs × AWS Builder Center *Winter Hacks 2026* (problem statement: *Blanket Run*)

**Docs:** [Hackathon writeup](docs/WRITEUP.md) · [Engineering deep dive](docs/ENGINEERING.md) · [Demo video script](docs/demo-script.md)

> Sign up with any email and pick a role. Coordinators can click **Load demo data** to get a realistic Delhi
> scenario: 4 collection points, 5 night shelters and live stock.

![Volunteer view: live map, road route and a mid-route reroute](docs/screenshots/volunteer-map-reroute.png)

---

## The problem

Every winter, community drives in Indian cities collect thousands of blankets and jackets. Collecting them is the
easy part. The hard part is the last mile, **tonight**:

- Volunteers don't know **which collection point has what**, or **which shelter still needs it**.
- Two volunteers drive across the city for **the same bundle**, and one arrives to an empty shelf.
- A shelter gets 20 blankets from someone else, but a volunteer is **already on the road** with 20 more.
- Volunteers claim a pickup and never show up, so the **stock sits locked**.
- Shelter staff are busy; they send a WhatsApp message, not a spreadsheet.
- Shelters and basements often have **no mobile signal**.

Today this runs on phone calls and group chats. Things get lost, doubled up or delivered to the wrong place.

## What Blanket Run does

One live picture for everyone involved, with three simple views.

| 🙋 Volunteer | 🏠 Shelter staff | 📋 Coordinator |
|---|---|---|
| Sees **ready-to-claim bundles**: what to pick up where, and which shelter it's for, nearest and most urgent first | Posts what the shelter needs, or just **types it in plain words** and gets a ready-made form | Sees **stock at every collection point** and logs new donations |
| **One tap to claim**: the items are held for them for 30 minutes | Sees how much is **delivered**, **on the way**, and **still missing** | Sees **every active pickup** on a live map |
| Follows the **road route with ETA** on a map | Can lower or close a request at any time; volunteers on the road are **redirected automatically** | Gets **alerts** for urgent requests and abandoned pickups |
| Marks *picked up* and *delivered*, **even with no signal** | | Has a full **activity log** of who did what |

| Live map, road route and reroute | Delivered with no signal, syncs later | Shelter types what it needs |
|---|---|---|
| ![map](docs/screenshots/volunteer-map-reroute.png) | ![offline](docs/screenshots/offline-delivery.png) | ![ai](docs/screenshots/ai-intake.png) |

| Coordinator dashboard | 5 volunteers, 1 bundle: exactly one wins | Shelter progress |
|---|---|---|
| ![coordinator](docs/screenshots/coordinator.png) | ![race](docs/screenshots/race-test.png) | ![shelter](docs/screenshots/shelter.png) |

---

## What we solved

The brief names one hard part. Running this for real surfaced eight. Each one is solved, and each one was tested
against the deployed app.

| | Real-world problem | What happens in Blanket Run |
|---|---|---|
| 1 | **Two volunteers claim the same bundle** at the same moment | Exactly one gets it. The others instantly see *"Someone got there first: only 3 left"*. Stock can never go negative. *(Tested: 5 volunteers, same bundle, same instant → 1 wins, 4 are told why.)* |
| 2 | **A shelter's needs change while a volunteer is on the road** | The volunteer gets a live alert within about a second: *"Take 13 to AIIMS Subway Rain Basera instead"*, with the new route drawn on the map. One tap to accept. |
| 3 | **Flaky mobile data and double taps** | Every action is safe to repeat. Retrying a claim never creates two claims. |
| 4 | **No signal at the shelter** | The app opens offline. *Picked up* and *Delivered* are saved on the phone and sync automatically, exactly once, when the signal returns. |
| 5 | **Volunteers who claim and never show up** | Claims are held for 30 minutes. After that the items go back on the shelf automatically, and coordinators are alerted. |
| 6 | **Two people editing the same request** | Nobody silently overwrites anyone. The second person sees *"Someone else changed this to 12 a moment ago"* and can load the latest. |
| 7 | **Busy shelter staff** | They type *"Cold wave tonight! 30 blankets, 10 jackets for kids"* and get a ready-made form to check and post. |
| 8 | **Everyone looking at a different version of the truth** | Every screen updates live. A full audit trail records who claimed, picked up, delivered or changed what. |

How each of these works, plus the nine engineering problems behind them, is in
**[docs/ENGINEERING.md](docs/ENGINEERING.md)**.

---

## Architecture

![Blanket Run AWS architecture](docs/architecture.svg)

<sub>High-resolution PNG for slides: [docs/architecture.png](docs/architecture.png)</sub>

**How it fits together**

1. **Every change goes through one door.** The *claim engine* (a Lambda behind AppSync) makes every change to stock,
   needs and claims inside a single DynamoDB transaction, guarded by conditions. That is why two volunteers can never
   get the same blanket.
2. **Every change is also an event.** The same transaction writes an *event log* row (a transactional outbox). Its
   stream feeds the *outbox relay*, which pushes live updates to every open screen and publishes to EventBridge.
3. **New features listen for events and never touch the core.** The reroute advisor, the notifier and any future
   analytics or AI matcher are just new listeners on the bus. Failures retry, then park in a dead-letter queue.
4. **Time-based rules run on a schedule.** A sweeper on EventBridge Scheduler releases claims nobody picked up.
5. **Offline is first-class.** A service worker caches the app. Actions taken offline queue on the phone and replay
   with their original idempotency keys, so they can't apply twice.

**A shelter changes its needs mid-route:**

```mermaid
sequenceDiagram
  autonumber
  participant Sh as Shelter staff
  participant App as AppSync + claim engine
  participant DB as DynamoDB
  participant Bus as EventBridge
  participant Adv as Reroute advisor
  participant Vol as Volunteer on the road
  Sh->>App: Lower request 30 → 12
  App->>DB: Update need + write event (one transaction)
  DB-->>Bus: NeedUpdated (−18), via stream + outbox relay
  Bus->>Adv: Need is now over-pledged
  Adv->>DB: Find claims heading there, pick nearest shelter still in need
  Adv->>DB: Attach suggestion + RerouteSuggested event
  DB-->>Vol: Live alert in about 1 s: "Take 13 to AIIMS Subway instead"
  Vol->>App: Accept
  App->>DB: Move the pledge atomically, re-check the new shelter's need
```

### Where AWS fits

| AWS service | What it does for the user |
|---|---|
| **AWS Amplify** (Gen 2, Hosting) | Whole backend defined in TypeScript; every push to `main` deploys the backend and the app |
| **Amazon Cognito** | Sign-up and sign-in; volunteer / shelter staff / coordinator roles |
| **AWS AppSync** | One GraphQL API, plus real-time subscriptions that keep every screen live |
| **AWS Lambda** | Claim engine, reroute advisor, notifier, lease sweeper, outbox relay, need intake |
| **Amazon DynamoDB** | Stock, needs and claims; transactions stop double claims; streams feed the event pipeline |
| **Amazon EventBridge** + **Scheduler** | Event bus that decouples features; a 2-minute schedule releases abandoned claims |
| **Amazon Location Service** | Map tiles, and road routes with distance and ETA for each pickup |
| **Amazon Bedrock** | Turns a shelter's plain-language message into structured requests (with a built-in parser as a fallback) |
| **Amazon SES** / **Amazon SNS** | Email to the affected volunteer; alerts to coordinators |
| **Amazon SQS** | Dead-letter queue, so no event is silently lost |
| **Amazon CloudWatch** + **Powertools for AWS Lambda** (open source) | Structured logs, business metrics (claims, conflicts, reroutes) and idempotency |

---

## Try it

**Online:** open the [live app](https://main.d2k8kvy17sk40m.amplifyapp.com) in three browser windows, one per role:

1. **Coordinator:** sign up, choose *Coordinator*, click **Load demo data**.
2. **Volunteer:** sign up, claim a bundle, then tap *I've picked up*.
3. **Shelter staff:** pick the same shelter and lower its request. Watch the volunteer's screen.

**Run it yourself** (Node 22 and an AWS account):

```bash
npm install
npx ampx sandbox          # deploys your own copy of the backend and writes amplify_outputs.json
npm run dev               # http://localhost:5173
```

**Tests:** `npm test` (unit), `npx tsx scripts/e2e.ts` (end-to-end against AWS: race, retries, reroute, conflicts,
invariants, need intake), `node scripts/ui-smoke.mjs` (three real users in headless Chrome, including offline sync).
See [docs/ENGINEERING.md](docs/ENGINEERING.md).

## What's next

- **Smarter matching:** an AI allocation planner that plans a whole evening of pickups, not one bundle at a time.
- **Partial deliveries** and **QR-labelled bundles** for faster handover at shelters.
- **SMS alerts** (after Indian DLT registration), multi-NGO support, and a role-approval workflow.
- A **nightly reconciliation** job that rebuilds every counter from the event log and flags drift.

## Built with AI tools

We used **Claude Code** (Anthropic) for scaffolding, code generation, test writing and review, as the hackathon rules
allow. The product decisions, testing and demo are ours.

## Licence

MIT. See [LICENSE](LICENSE).
