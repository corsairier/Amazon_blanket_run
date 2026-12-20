# Blanket Run 🧣

> Help a volunteer group turn a pile of donated blankets and jackets into useful deliveries.

Built for **WeMakeDevs × AWS Builder Center: Winter Hacks 2026** (problem statement: *Blanket Run*).

**Live demo:** https://main.d2k8kvy17sk40m.amplifyapp.com (sign up with any email and pick a role; coordinators can click *Load demo data*)

| Volunteer gets a live reroute | Coordinator dashboard | Race test: 5 volunteers, 1 bundle |
|---|---|---|
| ![reroute](docs/screenshots/volunteer-reroute.png) | ![coordinator](docs/screenshots/coordinator.png) | ![race](docs/screenshots/race-test.png) |

| Road route + suggested reroute (Amazon Location) | Delivered with no signal, syncs later | AI intake (Amazon Bedrock) |
|---|---|---|
| ![map](docs/screenshots/volunteer-map-reroute.png) | ![offline](docs/screenshots/offline-delivery.png) | ![ai](docs/screenshots/ai-intake.png) |

Every winter, community drives in Indian cities collect thousands of blankets and jackets. The hard part comes after
that: getting the right items to the right night shelter (rain basera) **tonight**, without two volunteers driving
across the city for the same bundle, and without a van arriving with 20 blankets for a shelter that now needs only 5.

Blanket Run gives a volunteer group one live picture of all of this:

| Role | What they see and do |
|---|---|
| **Volunteer** | Ready-to-claim bundles (matched from live stock × shelter needs, nearest and most urgent first), one-tap claim, pickup → deliver, live reroute alerts |
| **Shelter staff** | Post and update what they need; see how much is delivered, how much is on the way, and how much is still missing |
| **Coordinator** | Stock at every collection point, log donations, every active pickup, demo controls |
| **Everyone** | A complete, append-only activity and audit trail |

---

## Hard parts we solved (production-grade, not just the one in the brief)

The brief names one hard part: *"keeping stock accurate when two volunteers claim the same bundle or a shelter's
needs change mid-route."* We treated Blanket Run like a real dispatch system (think quick-commerce / food delivery)
and solved the problems those systems hit in production:

| # | Problem | How Blanket Run solves it | Where |
|---|---|---|---|
| 1 | **Double claim / overselling**: two volunteers tap "claim" on the same bundle at the same instant | Reservation pattern in a single DynamoDB `TransactWriteItems`: reserve stock **and** pledge the shelter need, both guarded by condition expressions. All or nothing; the loser gets *"Someone got there first: only 3 left"*. Because DynamoDB conditions can't do arithmetic, we keep denormalised `qtyAvailable` / `qtyOpen` counters and move them atomically. | `amplify/functions/dispatch/ops/claims.ts`, `amplify/shared/claim-tx.ts` |
| 2 | **Needs change mid-route** | The shelter lowers a request → the need goes *over-pledged* (`qtyOpen < 0`) → event → **reroute advisor** finds the in-flight claims, picks the nearest shelter that still needs the same item (pluggable matcher), and pushes a live suggestion to the volunteer: *"Take 15 to Sarai Kale Khan (1.8 km) instead"*. Accepting moves the pledge atomically and re-checks the new shelter's need, so it can't over-fill either. | `amplify/functions/reroute-advisor`, `ops/reroute.ts` |
| 3 | **Retries and double taps on flaky mobile networks** | Every volunteer action carries a client-minted idempotency key, reused across retries. The server uses **AWS Lambda Powertools Idempotency**, so a replayed request returns the first result instead of creating a second claim. | `dispatch/handler.ts`, `src/lib/commands.ts` |
| 4 | **Abandoned claims hoard stock** | Claims are **leases** (30 min to pick up). A scheduled sweeper (every 2 min) queries a `(status, leaseExpiresAt)` GSI and releases expired reservations transactionally. We don't rely on DynamoDB TTL, which can lag by up to 48 h. | `amplify/functions/lease-sweeper` |
| 5 | **Lost updates between humans** | Optimistic concurrency with a separate `editVersion` that only human edits bump. Volunteer claims never cause false conflicts for a coordinator, but two coordinators editing the same row do, and the second one sees *"changed by someone else → load latest"*. | `ops/admin.ts`, `ShelterPage.tsx` |
| 6 | **Dual-write inconsistency** (state changed but event lost, or the other way round) | **Transactional outbox**: the `EventLog` row is written in the *same* transaction as the state change. Its DynamoDB Stream is the single source for EventBridge and live UI fan-out. | `amplify/shared/events.ts`, `functions/domain-events` |
| 7 | **Stale dashboards** | Every committed event is pushed to all open dashboards via an AppSync subscription (server-side filtered), with debounced refetch plus reconnect catch-up. | `src/lib/store.tsx` |
| 8 | **Write contention** | Transactions retry with jittered backoff **only** on `TransactionConflict` (contention), never on business-rule failures. | `amplify/shared/ddb.ts` |
| 9 | **Hoarding** | At most 3 active pickups per volunteer. | `ops/claims.ts` |
| 10 | **Poison events / partial failures** | The stream consumer uses partial batch responses, bisect-on-error and bounded retries, so one bad record can't block the shard. | `amplify/backend.ts` |
| 11 | **Who can do what** | Cognito groups (Volunteer / Shelter staff / Coordinator) enforced in the GraphQL schema **and** re-checked in the Lambda (for example, only the owner or a coordinator can deliver a claim). All writes go through the claim engine; models are read-only to clients. | `amplify/data/resource.ts` |
| 12 | **Observability** | Powertools structured logs and CloudWatch business metrics: `ClaimConflicts`, `ReroutesSuggested`, `ClaimsExpired`, `TransactionRetries`, … | `amplify/shared/ddb.ts` |
| 13 | **No signal in a shelter basement** | Offline-first PWA: the app shell is cached by a service worker and the last good data is kept on the phone. *Picked up / Delivered / Cancel / reroute answers* made offline go into an **outbox** and replay in order when the network returns, **with the idempotency key minted at the original tap**, so a replay can never apply twice (hard part #3 makes this safe). Claiming new stock stays online-only, because it needs live inventory. | `src/lib/outbox.ts`, `public/sw.js` |
| 14 | **Duplicate or lost notifications** | The notifier is an EventBridge consumer that is idempotent per outbox `eventId` (at-least-once delivery never sends a second email). Permanent failures (unverified recipient) are counted, not retried; transient ones retry and then land in an **SQS dead-letter queue** shared by every bus consumer. | `functions/notifier`, `amplify/backend.ts` |
| 15 | **Free-text requests from busy shelter staff** | **Amazon Bedrock** (Converse API with a *forced tool call* and a JSON schema) turns *"cold wave tonight, 30 razai and 10 kids jackets"* into structured requests. Output is validated and snapped to our vocabulary, a human reviews it before posting, and it goes through the normal `upsertNeed` invariants. If Bedrock is unavailable, a deterministic parser takes over, so the feature degrades instead of failing. | `functions/need-intake`, `amplify/shared/intake.ts` |
| 16 | **"How far is it really?"** | **Amazon Location Service** map with live stock / need pins; active pickups are drawn along real roads with distance and ETA (Routes API), and a pending reroute is drawn dashed so the volunteer can see the new plan before accepting. The browser API key is restricted to our domains and to map tiles + routing only. | `src/components/LiveMap.tsx`, `amplify/backend.ts` |
| 17 | **Shipping safely** | GitHub Actions runs typecheck, unit tests and the build on every push / PR; Amplify Hosting deploys backend **and** frontend from `main` on every push (`amplify.yml`, `ampx pipeline-deploy`). | `.github/workflows/ci.yml`, `amplify.yml` |

---

## Architecture

```
React + Vite (Amplify Hosting)
  │  Cognito user pool (3 role groups)
  ▼
AWS AppSync GraphQL ──── model reads ───────────────► DynamoDB tables
  │                                                    CollectionPoint · Shelter · InventoryItem
  │  claimItems / pickup / deliver / cancel /          ShelterNeed · Claim · EventLog
  │  respondReroute / upsertNeed / adjustStock               ▲
  ▼                                                          │ TransactWriteItems
dispatch Lambda (claim engine) ──────────────────────────────┘ (+ outbox row in the same tx)
  │ Powertools Idempotency (DynamoDB)
  │
EventLog DynamoDB Stream ──► domain-events Lambda (outbox relay)
                               ├─► AppSync publishLiveEvent ──► onLiveEvent subscription ──► every open dashboard
                               └─► EventBridge bus "blanket-run"
                                      ├─ NeedUpdated(delta<0) ──► reroute-advisor Lambda ──► suggestion on Claim (+ event)
                                      ├─ RerouteSuggested / ClaimExpired / urgent NeedCreated
                                      │     ──► notifier Lambda ──► SES email (volunteer) + SNS topic (coordinators)
                                      └─ failed deliveries ──► SQS dead-letter queue
EventBridge Scheduler (every 2 min) ──► lease-sweeper Lambda ──► expire claims, release stock
parseNeedRequest (AppSync) ──► need-intake Lambda ──► Amazon Bedrock (Converse, forced tool call) | rules fallback
Browser ──► Amazon Location Service (map tiles + Routes, referer-restricted API key)
Browser ──► service worker (app shell) + local outbox (offline actions, replayed with the same idempotency keys)
GitHub push ──► GitHub Actions (typecheck, tests, build) + Amplify Hosting CI/CD (backend + frontend)
```

**Extensibility principle:** every state change emits a domain event. New features subscribe to the bus as new
consumers, and the claim engine never changes. Matching is a strategy interface (`RerouteMatcher`), and distance is a
`DistanceProvider`. That's how the roadmap items below plug in.

### AWS services and open source used
AWS Amplify Gen 2 (backend-as-code, hosting) · Amazon Cognito · AWS AppSync (GraphQL + real-time subscriptions) ·
Amazon DynamoDB (transactions, streams, GSIs) · AWS Lambda · Amazon EventBridge (bus + Scheduler) ·
Amazon Bedrock (Amazon Nova via the Converse API) · Amazon Location Service (Maps + Routes) · Amazon SES ·
Amazon SNS · Amazon SQS · Amazon CloudWatch · **AWS Lambda Powertools for TypeScript** (open source: Idempotency,
Logger, Metrics) · AWS CDK · MapLibre GL JS · GitHub Actions.

---

## Run it yourself

Prerequisites: Node 22, an AWS account, and AWS CLI ≥ 2.32.

```bash
npm install
aws login --profile blanket              # or any profile with admin access
npx ampx sandbox --profile blanket        # deploys a personal cloud backend, writes amplify_outputs.json
npm run dev                               # http://localhost:5173
```

1. Sign up as a **Coordinator** (the role picker is on the sign-up form; it's open in demo mode) and click **Load demo data**. This loads 4 Delhi collection points, 5 rain baseras and realistic stock and needs.
2. In another browser profile, sign up as a **Volunteer** and claim a bundle.
3. In a third, sign up as **Shelter staff**, pick the same shelter, and lower the request. The volunteer gets a reroute alert live.

### Tests
```bash
npm test                                         # unit tests (planner, matcher, transaction helpers)
AWS_PROFILE=blanket npx tsx scripts/e2e.ts       # end-to-end against the deployed backend:
                                                 #   5-way race, idempotent replays, mid-route reroute,
                                                 #   version conflicts, counter invariants, AI intake
node scripts/ui-smoke.mjs <site-url>             # headless Chrome: 3 real users in 3 browsers, checks
                                                 #   live updates, reroute banner, map + road route,
                                                 #   offline delivery + sync, AI intake, race test
# Point either script at another backend (e.g. the production branch) with AMPLIFY_OUTPUTS=path/to/amplify_outputs.json
```

### Notifications setup (optional)
Coordinator alerts go to the SNS topic in `amplify_outputs.json` → `custom.alertsTopicArn`; subscribe an email or
phone to it. Volunteer emails need a verified SES sender: set `SES_FROM_EMAIL` in
`amplify/functions/notifier/resource.ts` (while SES is in sandbox mode, recipients must be verified too).

### Deployment
Every push to `main` runs CI (GitHub Actions) and deploys the full stack through Amplify Hosting.
```

---

## Roadmap

Done since the first version: notifications, maps and road routing, offline-first PWA, AI intake, CI/CD.

- **AI matching**: a Bedrock-backed `RerouteMatcher` / allocation planner, behind the same strategy interface.
- **Routing-aware reroutes**: a Routes-API `DistanceProvider` on the server (the map already uses road routes).
- **Reconciliation job**: rebuild counters from the EventLog nightly and flag drift.
- **Partial deliveries**, QR-labelled bundles, multi-NGO tenancy, role approval workflow, WAF rate limiting,
  SMS (needs DLT registration in India).

---

## AI tools used
Built with help from **Claude Code** (Anthropic) for scaffolding, code generation and review, as allowed by the
hackathon rules. Architecture decisions, testing and the demo are ours.

## Licence
MIT
