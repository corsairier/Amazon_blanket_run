# Blanket Run: demo video script (max 3:00, target 2:50)

The organisers asked the video to cover four things, so the video has four parts:

| Part | Covers | Time | Length |
|---|---|---|---|
| **A** | About the project: the problem and the live product | 0:00–1:35 | 95 s |
| **B** | Tech stack and architecture | 1:35–2:05 | 30 s |
| **C** | How we used AWS, shown in the AWS console | 2:05–2:40 | 35 s |
| **D** | Learning and growth | 2:40–2:50 | 10 s |

**About 400 words of narration in total.** At a normal pace that is about 2:50. Read the voice-over lines as
written; they are already cut to fit. The whole narration is also at the end, for rehearsing.

Format rules: upload to **YouTube**, public or unlisted, and check that the link opens in a signed-out (incognito)
browser before submitting. AWS must be **visible on screen**; saying it is not enough.

---

## 0. Preparation (do this 15 minutes before recording)

### 0.1 Accounts and windows
1. Open the live app in **3 separate Chrome windows**, using separate Chrome profiles or incognito windows, so each
   window has its own login: https://main.d2k8kvy17sk40m.amplifyapp.com
2. In each window, go to **Create Account** and pick the role in *"I am joining as"*. Use readable names, because they
   show in the top-right corner:

   | Window | Position | Name | Role |
   |---|---|---|---|
   | 1 | Left | **Asha** | Coordinator |
   | 2 | Middle | **Riya** | Volunteer |
   | 3 | Right | **Meena** | Shelter staff |

   Confirm each email with the code you receive. For the coordinator you can instead use the existing test login
   `ui-coordinator@example.com` / `UiTest!2026aa`.
3. **Asha** → **Coordinator** tab → scroll to **Demo controls** → **Load demo data** → confirm.
4. **Riya**: if *My pickups* shows anything, click **Cancel** on it, so you start clean.
5. Arrange the windows side by side (each about 640 px wide) and set the browser zoom to **80%** (Ctrl −).
6. **Riya**: press F12 → **Network** tab → close DevTools again. Chrome remembers the tab for scene A6.

### 0.2 AWS console tabs (region **Asia Pacific (Mumbai) ap-south-1**)
Open these in **one extra browser window**, one tab each, already on the right page:

| Tab | Service | Exact place |
|---|---|---|
| **C1** | AWS Amplify | All apps → `blanket-run-demo` → branch **main** → deployments list (builds triggered by GitHub commits) |
| **C2** | AWS Lambda | Functions → type `d2k8kvy17sk40m` in the search box. Shows dispatch (claim engine), rerouteadvisor, notifier, leasesweeper, domainevents (outbox relay), needintake and postconfirmation |
| **C3** | Amazon DynamoDB | **Explore items** → table `Claim-scg5gaxwnnhcrkxvz2vxq7qv7e-NONE` → **Run**. Shows claims with `status`, `version`, `leaseExpiresAt` |
| **C4** | Amazon EventBridge | **Rules** → in *Event bus*, choose the one starting `amplifyd2k8kvy17sk40mmainbranch…BlanketRunBus` → click the rule containing **NeedReducedRule** → **Event pattern** tab (shows `"delta": [{"numeric": ["<", 0]}]`) |
| **C5** | Amazon CloudWatch | **Metrics → All metrics** → *Custom namespaces* **BlanketRun** → `service` → tick **ClaimsCreated**, **ClaimConflicts**, **ReroutesSuggested**, **ClaimsDelivered** → *Graphed metrics* tab: statistic **Sum**, period **5 minutes** → time range **3h** |

> **Rehearse part A once before you record.** That fills CloudWatch with data, so the C5 graph isn't empty. Then
> click **Load demo data** again to reset.

### 0.3 Other files
- **Architecture image:** `docs/architecture.png` from the repo, open full screen in an image viewer. You'll zoom
  into it in part B.
- **Title card:** **Blanket Run**, subtitle *Donated warmth, delivered where it's needed tonight*, small text
  *Winter Hacks 2026 · team name*.
- **End card:** the live URL, the GitHub repo URL and the team names.

### 0.4 Recorder
- **Video:** 1080p, full screen, with mouse highlighting on if your recorder has it.
- **Audio:** mic at arm's length, no background music under the voice.
- **Distractions:** notifications off (Do Not Disturb), other tabs closed.
- **Editing:** it's easiest to **record each scene separately** and join them in an editor. Add each scene's
  caption as simple lower-third text.

---

## A. About the project (0:00–1:35)

### A1 · The problem (0:00–0:15)
- **Screen:** title card for about 4 s, then cut to the three app windows side by side.
- **Do:** nothing.
- **Say:**
  > "Every winter, donation drives in Delhi collect thousands of blankets for people in night shelters. Collecting
  > is easy. Getting the right items to the right shelter **tonight**, without two volunteers chasing the same
  > bundle, is the hard part. This is **Blanket Run**."
- **Caption:** *Problem statement: Blanket Run*

### A2 · Who it's for (0:15–0:28)
- **Screen:** all three windows.
- **Do:** hover over each window as you name it:
  - Asha's: the Coordinator tab with the stock tables.
  - Riya's: the map and the bundles.
  - Meena's: the Shelter tab.
- **Say:**
  > "It's for volunteer groups, with three roles. **Coordinators** manage donated stock. **Volunteers** pick up and
  > deliver. **Shelter staff** say what they need. Everyone sees the same live picture."
- **Caption:** *Coordinator · Volunteer · Shelter staff*

### A3 · Claim, pick up and the live map (0:28–0:50)
- **Screen:** Riya's window large (zoom in while editing), with Asha's still visible.
- **Do:**
  1. In Riya's **Ready-to-claim bundles**, point at the first card: collection point → shelter · distance, plus the
     item list.
  2. Click **Claim N items**. A green toast appears, and the card moves to **My pickups** with a
     *pick up within 29:59* timer.
  3. **Write down the shelter name on that card**; you need it in A5.
  4. Click **I've picked up N items**. The status becomes *picked up*, the map draws the **road route**, and under
     the map: *"🚗 Current route: X km, about Y min by road"*.
  5. Point at Asha's window. **Active pickups (1)** appeared by itself, and the stock numbers changed.
- **Say:**
  > "Volunteers get ready-made bundles, matched from live stock and live shelter needs, nearest and most urgent
  > first. One tap claims it, and it's held for thirty minutes. After pickup, the map shows the real road route and
  > ETA. And notice the coordinator's screen updated on its own."
- **Caption:** *Live updates · Amazon Location Service road routing*

### A4 · Hard part 1: two volunteers, one bundle (0:50–1:10)
- **Screen:** Asha's window, scrolled to **Demo controls** at the bottom of the Coordinator tab.
- **Do:** click **Race test: 5 volunteers, 1 bundle** and wait about 1 s. The result reads
  *"1 claim succeeded, 4 were rejected in … ms: 'Someone got there first…' Stock never went negative."* Zoom in on it
  while editing.
- **Say:**
  > "The brief's hard part: two volunteers claim the same bundle. Here, **five** claim it at the same instant.
  > Exactly **one** wins; the others are told why, and stock never goes negative. That's one DynamoDB transaction
  > with conditions: all or nothing."
- **Caption:** *5 concurrent claims → 1 winner · DynamoDB transactions*

### A5 · Hard part 2: needs change mid-route (1:10–1:30)
- **Screen:** Meena's and Riya's windows side by side.
- **Do:**
  1. In Meena's **Shelter** tab, pick **the shelter you wrote down in A3** from the drop-down at the top right.
  2. Find the item Riya is carrying, e.g. *Blanket (Single)*; it shows *"N on the way"*.
  3. Set **Need** to a number **below what's on the way** (e.g. 25 → 5) and click **Update**. A note appears:
     *"… more than you need are on the way, so volunteers are being rerouted."*
  4. Within about a second, Riya's card turns orange: **"⚠ Shelter needs changed mid-route. Take X to <other
     shelter> instead."** The map shows the new route as a **dashed** line, and a toast pops up.
  5. Click **Accept new route** (or **OK, return them** if no other shelter needs those items). The card now lists
     the new shelter.
- **Say:**
  > "The second hard part: a shelter's needs change while the volunteer is on the road. The shelter lowers its
  > request, and within a second the volunteer is told where to take the extra items instead, with the new route.
  > One tap to accept."
- **Caption:** *Event-driven reroute · EventBridge → Lambda → live update*

### A6 · Offline delivery and plain-text requests (1:30–1:35, fast cuts)
- **Do (offline, about 3 s):**
  1. In Riya's window, press F12 → **Network** tab → the throttling drop-down (*No throttling*) → **Offline**.
  2. Click **Mark delivered**. A blue note appears, *"⏳ Delivery saved offline…"*, and a dark banner at the top:
     *"1 action waiting to sync."*
  3. Set the drop-down back to **No throttling**. A green toast appears, *"Synced: Delivered … Thank you!"*. Close
     DevTools.
- **Do (requests, about 2 s; a quick cut is fine):** in Meena's window, type *Cold wave tonight! 30 blankets, 10
  jackets for kids and 20 pairs of socks* into **Tell us what you need**, then click **Read my message**. Three
  editable rows appear.
- **Say:**
  > "No signal at the shelter? The delivery is saved on the phone and syncs exactly once later. And staff can just
  > type what they need."
- **Caption:** *Offline-first PWA · plain-text requests*

> If you're running long, cut the plain-text request shot. Keep the offline one: it's a real-world problem being
> solved.

---

## B. Tech stack and architecture (1:35–2:05)

- **Screen:** `docs/architecture.png` full screen. Pan or zoom left to right as you speak.
- **Highlight, in this order:**
  1. **Users** on the left, then the orange **Edge & identity** group: Amplify Hosting, Cognito, Location.
  2. **AppSync** (pink) → **Claim engine λ** → **DynamoDB** (green). Point at marker **①**.
  3. **Event log → Outbox relay → EventBridge bus** (purple). Point at marker **②**, then **Reroute advisor** and
     **Notifier → SES / SNS**.
  4. **Scheduler → Lease sweeper** at the bottom, then the **CloudWatch** bar.
- **Say:**
  > "The stack: **React and TypeScript**, an installable PWA, on a fully **serverless AWS** backend defined as code
  > with **Amplify Gen 2**.
  > Every change goes through one **claim engine** on **Lambda**, behind **AppSync GraphQL**. It writes stock, the
  > shelter's need and an **event** in **one DynamoDB transaction**. That's marker one.
  > That event streams into **EventBridge**, marker two, which drives the reroute advisor, notifications and live
  > screens. New features just subscribe; the core never changes. A scheduled sweeper releases abandoned claims."
- **Caption:** *React + TypeScript · Amplify Gen 2 · serverless · event-driven*

---

## C. How we used AWS, shown live (2:05–2:40)

Cut between the five console tabs from 0.2, about **7 seconds each**. Hover the mouse over the thing being named,
and put the service name in the corner of each cut as a caption.

| Time | Tab | What to show | Say |
|---|---|---|---|
| 2:05 | **C1 Amplify** | The `main` deployments list: commit messages, each *Deployed* | "**Amplify** builds and deploys backend and frontend on every push to GitHub, and hosts the app." |
| 2:12 | **C2 Lambda** | The function list | "Each feature is its own **Lambda** function: the claim engine, reroute advisor, notifier, lease sweeper, outbox relay and intake." |
| 2:19 | **C3 DynamoDB** | Claim items; hover over `status`, `version`, `leaseExpiresAt` | "**DynamoDB** holds stock, needs and claims: transactions for correctness, streams for events. **Cognito** handles the three roles." |
| 2:26 | **C4 EventBridge** | NeedReducedRule → Event pattern with `delta < 0` | "**EventBridge** routes 'a shelter needs less' straight to the reroute advisor." |
| 2:33 | **C5 CloudWatch** | BlanketRun graph: ClaimsCreated, ClaimConflicts, ReroutesSuggested | "And **CloudWatch** tracks real business metrics: claims, conflicts blocked, reroutes. Plus **Location Service** for maps, and **SES and SNS** for alerts." |

---

## D. Learning and growth (2:40–2:50)

- **Screen:** the end card, or the GitHub repo page scrolled to *What we solved*.
- **Say:**
  > "Our biggest lesson: the hard part of a live app isn't the screens. It's **correctness under concurrency**:
  > transactions, idempotency and event-driven design. It was our first time with Amplify Gen 2 and EventBridge,
  > and debugging real CloudFormation deploys taught us a lot. **Blanket Run**: donated warmth, delivered tonight."
- **Caption:** the live URL and the repo URL.

---

## Narration only (for the speaker to rehearse)

> Every winter, donation drives in Delhi collect thousands of blankets for people in night shelters. Collecting is
> easy. Getting the right items to the right shelter tonight, without two volunteers chasing the same bundle, is
> the hard part. This is Blanket Run.
>
> It's for volunteer groups, with three roles. Coordinators manage donated stock. Volunteers pick up and deliver.
> Shelter staff say what they need. Everyone sees the same live picture.
>
> Volunteers get ready-made bundles, matched from live stock and live shelter needs, nearest and most urgent first.
> One tap claims it, and it's held for thirty minutes. After pickup, the map shows the real road route and ETA. And
> notice the coordinator's screen updated on its own.
>
> The brief's hard part: two volunteers claim the same bundle. Here, five claim it at the same instant. Exactly one
> wins; the others are told why, and stock never goes negative. That's one DynamoDB transaction with conditions:
> all or nothing.
>
> The second hard part: a shelter's needs change while the volunteer is on the road. The shelter lowers its
> request, and within a second the volunteer is told where to take the extra items instead, with the new route. One
> tap to accept.
>
> No signal at the shelter? The delivery is saved on the phone and syncs exactly once later. And staff can just type
> what they need.
>
> The stack: React and TypeScript, an installable PWA, on a fully serverless AWS backend defined as code with
> Amplify Gen 2. Every change goes through one claim engine on Lambda, behind AppSync GraphQL. It writes stock, the
> shelter's need and an event in one DynamoDB transaction. That's marker one. That event streams into EventBridge,
> marker two, which drives the reroute advisor, notifications and live screens. New features just subscribe; the
> core never changes. A scheduled sweeper releases abandoned claims.
>
> Amplify builds and deploys backend and frontend on every push to GitHub, and hosts the app. Each feature is its
> own Lambda function: the claim engine, reroute advisor, notifier, lease sweeper, outbox relay and intake. DynamoDB
> holds stock, needs and claims: transactions for correctness, streams for events. Cognito handles the three roles.
> EventBridge routes 'a shelter needs less' straight to the reroute advisor. And CloudWatch tracks real business
> metrics: claims, conflicts blocked, reroutes. Plus Location Service for maps, and SES and SNS for alerts.
>
> Our biggest lesson: the hard part of a live app isn't the screens. It's correctness under concurrency:
> transactions, idempotency and event-driven design. It was our first time with Amplify Gen 2 and EventBridge, and
> debugging real CloudFormation deploys taught us a lot. Blanket Run: donated warmth, delivered tonight.

---

## Presenting tips

- **Show, then name.** Let the live moment land (the race result, the orange banner), *then* name the AWS service.
- **Zoom in while editing** on small text: the race result, the reroute banner, the offline note, the ETA line.
- **Keep the mouse still** except when pointing, and move it slowly.
- **Record the narration separately**, with one narrator, over the finished screen recording. It's the easiest way
  to hit the timing.
- **Be honest about the AI part.** The plain-text requests currently go through our built-in parser, because Bedrock
  access is still pending on our new AWS account. The script says "staff can just type what they need", which is
  true. Don't say Bedrock answered.

## If something goes wrong during recording

| Problem | Fix |
|---|---|
| No bundles to claim | Asha → Coordinator → **Load demo data** |
| *"You already have 3 active pickups"* | Cancel old pickups in Riya's window, or load demo data again |
| No orange reroute banner | The shelter in Meena's drop-down must be the **same** one as on Riya's card, and the new **Need** must be **below** "N on the way" |
| No road route or ETA under the map | Wait 2 s or refresh; it appears once the pickup is active |
| Live dot shows *offline* | Refresh the page; data reloads automatically |
| CloudWatch graph is empty | Time range **3h**, statistic **Sum**, and do a rehearsal run first |

## Final checklist before submitting
- [ ] Video is **3:00 or shorter** (aim for 2:50)
- [ ] All four parts are covered: **about · tech stack & architecture · AWS usage · learning**
- [ ] The AWS console is **visible** (part C), and service names appear as captions
- [ ] Uploaded to YouTube as **public or unlisted**, and the link works in an incognito window
- [ ] Video link and team names added to `docs/WRITEUP.md` and the submission form
