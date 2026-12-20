# Blanket Run: donated warmth, delivered where it's needed tonight

**Problem statement:** Blanket Run · **Event:** WeMakeDevs × AWS Builder Center, Winter Hacks 2026
**Live app:** https://main.d2k8kvy17sk40m.amplifyapp.com · **Repo:** https://github.com/corsairier/Amazon_blanket_run
**Demo video:** *(YouTube link)* · **Team:** *(names)*

---

## The problem

Every winter, community drives in Indian cities collect thousands of blankets and jackets for people sleeping in
night shelters (rain baseras). Collecting is the easy part. The last mile is where it breaks: volunteers don't know
which collection point has what, or which shelter still needs it. Two people drive across the city for the same
bundle. A shelter's need is met by someone else while a volunteer is already on the road with 20 more blankets.
Claimed pickups are never collected, so stock sits locked. Today all of this runs on phone calls and WhatsApp groups.

**Who it's for:** small volunteer groups and NGOs running winter drives. It has three roles:

- **Volunteers** pick up and deliver.
- **Shelter staff** say what they need.
- **Coordinators** manage donated stock.

**Why this season:** it's built for the next cold wave, when tonight's deliveries matter most.

## What we built

Blanket Run gives everyone one live picture:

- **Volunteers** see ready-to-claim bundles: *pick up 25 blankets at Lajpat Nagar for Sarai Kale Khan shelter,
  2.6 km*. Bundles are matched from live stock and live shelter requests, nearest and most urgent first. One tap
  claims a bundle and holds it for 30 minutes. A map shows the road route and ETA. They mark *picked up* and
  *delivered*, even with no signal.
- **Shelter staff** post requests in a form, or simply type *"Cold wave tonight! 30 blankets, 10 jackets for kids"*
  and get a ready-made form to check and post. They see what is delivered, what is on the way and what is still
  missing.
- **Coordinators** see stock at every collection point, log donations, watch every active pickup on a live map, and
  get alerts for urgent requests and abandoned pickups.

## The hard parts, and how we solved them

**1. Two volunteers claim the same bundle.** Every claim runs as one DynamoDB transaction that reserves the stock and
pledges the shelter's need together, guarded by condition expressions. It is all or nothing. In our test, five
volunteers claim the same bundle at the same instant: exactly one wins, and the other four are told *"Someone got
there first: only 5 left"*. Stock can never go negative.

**2. A shelter's needs change mid-route.** When a shelter lowers a request below what's already on the way, an event
fires. A reroute advisor finds the volunteers heading there, picks the nearest shelter that still needs the same item,
and pushes a live suggestion to the volunteer, usually within a second: *"Take 13 to AIIMS Subway Rain Basera
instead"*, with the new route drawn on the map. Accepting moves the pledge atomically and re-checks the new shelter,
so it can't be over-filled either.

We hit six more problems in practice and solved those too:

- **Unreliable networks:** every action is idempotent, so a retry or double tap never creates two claims.
- **No signal at the shelter:** the app is an installable PWA, and offline actions queue on the phone and sync
  exactly once.
- **No-shows:** claims are leases; a scheduled sweeper releases abandoned ones.
- **Two people editing the same request:** optimistic versioning tells the second editor that someone else changed it.
- **Stale screens:** live updates reach every open screen.
- **Accountability:** a full audit trail records who did what.

## Where AWS fits

AWS runs the whole product: serverless, event-driven and defined as code with **AWS Amplify Gen 2**.

| AWS service | Role |
|---|---|
| **AWS Amplify** (Gen 2 + Hosting) | Backend as TypeScript; every push to `main` deploys backend and app |
| **Amazon Cognito** | Sign-in and the three role groups |
| **AWS AppSync** | GraphQL API and real-time subscriptions for live screens |
| **AWS Lambda** | Claim engine, reroute advisor, notifier, lease sweeper, outbox relay, need intake |
| **Amazon DynamoDB** | Stock, needs and claims; **transactions** stop double claims; **Streams** feed the events |
| **Amazon EventBridge** (bus + Scheduler) | Decouples features: reroutes, alerts, lease expiry |
| **Amazon Location Service** | Map tiles, and road routes with distance and ETA |
| **Amazon Bedrock** (Amazon Nova, Converse API) | Turns a shelter's plain-language message into structured requests |
| **Amazon SES / SNS / SQS** | Volunteer email, coordinator alerts, and a dead-letter queue so no event is lost |
| **Amazon CloudWatch** + **Powertools for AWS Lambda** (open source) | Logs, business metrics, idempotency |

**The key design choice is a transactional outbox.** Every change writes an event-log row in the same DynamoDB
transaction, and its stream drives everything else: live screens, reroutes and notifications. New features are
added as new listeners on EventBridge, without touching the core claim logic.

The architecture diagram is in the README and at `docs/architecture.png`.

## Does it work?

Yes. It's deployed and tested end to end against AWS:

- An automated suite runs the 5-way race, duplicate requests, the mid-route reroute, conflicting edits, counter
  consistency and need intake.
- A headless-browser test drives three real users in three browsers. It checks that the coordinator sees a pickup
  live in about 10 ms, the reroute alert arrives in about 1 s, the map shows a road route with ETA, an offline
  delivery syncs on reconnect, and the race test gives *"1 succeeded, 4 rejected"*.
- GitHub Actions runs type checks, unit tests and the build on every push.

**Honest limitations:**

- **Bedrock:** our AWS account was still being verified during the event, and AWS blocked Bedrock model calls. The
  need-intake feature is built on Bedrock and falls back to a built-in rules parser, which is what the demo shows. It
  switches to Bedrock automatically once access is enabled.
- **Email:** volunteer emails need a verified SES sender, so they are off in the public demo. Coordinator alerts
  publish to an SNS topic.

## What's next

- An AI allocation planner for a whole evening of pickups.
- Partial deliveries and QR-labelled bundles.
- SMS alerts (after DLT registration).
- Multi-NGO support.
- A nightly reconciliation job that rebuilds every counter from the event log.

## AI tools used

**Claude Code** (Anthropic), for scaffolding, code generation, tests and review. Product decisions, testing and the
demo are ours.
