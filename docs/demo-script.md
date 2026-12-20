# Demo video script: target 2:45 (hard limit 3:00)

**The rules the video must meet:** it shows *what it does*, *who it's for*, and *where AWS fits*. AWS must be
**visible on screen**; naming it is not enough. Upload to YouTube (public or unlisted), then check the link opens in a
signed-out browser.

**The story in one line:** *"Donated blankets are easy to collect and hard to deliver well. Watch two volunteers
fight over one bundle, a shelter change its mind mid-route, and a delivery with no signal, all handled live on AWS."*

---

## Before you record (10 minutes)

| ✔ | Setup |
|---|---|
| ☐ | **3 browser windows side by side**, each a separate Chrome profile or incognito window: **Coordinator** (left), **Volunteer** (middle), **Shelter staff** (right). Zoom to 80% so all three fit. |
| ☐ | Sign up one account per role on the live app (https://main.d2k8kvy17sk40m.amplifyapp.com). **Coordinator → Load demo data.** |
| ☐ | Volunteer window: open Chrome DevTools → **Network** tab, ready to switch to **Offline** (for scene 6). |
| ☐ | AWS console tabs, logged in, region **Mumbai (ap-south-1)**: ① **Amplify** app → *main* branch deployments, ② **DynamoDB** → Claim table → *Explore items*, ③ **EventBridge** → Rules, ④ **CloudWatch** → Metrics → *BlanketRun* namespace. |
| ☐ | `docs/architecture.png` open full screen in an image viewer. |
| ☐ | Recorder at 1080p; mic checked; notifications off. Rehearse once with a timer. |

> Tip: record scene by scene and cut them together. If a take runs long, trim the narration, not the live moments.

---

## Shot list

| # | Time | On screen | Say (keep it short) |
|---|---|---|---|
| 1 | **0:00–0:15** | Title card: **Blanket Run**, subtitle *"Winter relief dispatch · Delhi"* | "Every winter, drives collect thousands of blankets. The hard part is getting the right ones to the right night shelter **tonight**. That's Blanket Run." |
| 2 | **0:15–0:35** | Pan across the 3 windows | "Three people use it. **Volunteers** pick up and deliver. **Shelter staff** say what they need. **Coordinators** manage donated stock. Everyone sees one live picture." |
| 3 | **0:35–0:55** | **Volunteer**: bundle list → **Claim** → card with 30-min timer → **I've picked up**. Map shows the road route + ETA. **Coordinator** window updates by itself. | "The volunteer gets ready-made bundles, nearest and most urgent first. One tap claims it; it's held for 30 minutes. The map shows the road route and ETA from **Amazon Location**. Notice the coordinator's screen updated on its own." |
| 4 | **0:55–1:20** | **Coordinator → Race test: 5 volunteers, 1 bundle** → result *"1 succeeded, 4 rejected… Stock never went negative."* | "Hard part one: two volunteers grab the same bundle. Here, five do it at the same instant. Exactly **one** wins, the rest are told why, and stock never goes negative. That's a single **DynamoDB transaction** with conditions." |
| 5 | **1:20–1:50** | **Shelter staff**: pick the volunteer's shelter, lower the request (e.g. 25 → 5), **Update**. Volunteer window: orange banner **"Shelter needs changed mid-route"** + dashed new route on map → **Accept new route**. | "Hard part two: the shelter's needs change while the volunteer is on the road. The shelter lowers its request… and within a second the volunteer is told where to take the extra items instead, with the new route. One tap to accept." |
| 6 | **1:50–2:05** | Volunteer DevTools → **Offline** → **Mark delivered** → blue *"Delivery saved offline"* note → back **Online** → toast *"Synced"*. | "Shelters often have no signal. The delivery is saved on the phone and syncs exactly once when the signal returns." |
| 7 | **2:05–2:15** | **Shelter staff**: type *"Cold wave tonight! 30 blankets, 10 jackets for kids"* → **Read my message** → rows appear → **Post**. | "Shelter staff can just type what they need, and it becomes a form they check and post." |
| 8 | **2:15–2:35** | `docs/architecture.png` full screen; point at ① and ② | "Under the hood it's serverless on AWS. **AppSync** and **Lambda** in front, **DynamoDB** transactions so nothing is double-claimed. Every change is also an event: **DynamoDB Streams** into **EventBridge** drive reroutes, alerts from **SNS** and **SES**, and live screens. **Cognito** for roles, **Amplify** builds and hosts it all." |
| 9 | **2:35–2:45** | Quick 2-second cuts: **Amplify** deployments list (*"deployed from GitHub"*) → **DynamoDB** Claim items → **EventBridge** rules → **CloudWatch** *ClaimConflicts* metric | "Every push to GitHub deploys through Amplify. Here are the claims in DynamoDB, the event rules, and our live business metrics in CloudWatch." |
| 10 | **2:45–2:50** | End card: live URL + repo URL | "Blanket Run. Donated warmth, delivered where it's needed tonight." |

---

## Presenting it well

- **Lead with people, not tech.** The first 15 seconds decide attention: a real problem, a real place.
- **Show, then name.** Let the live moment happen (the race result, the reroute banner), *then* say which AWS service
  made it possible.
- **Put service names on screen.** Add small captions such as *"Amazon DynamoDB transaction"*, *"Amazon EventBridge"*
  and *"Amazon Location Service"* when each comes up. Judges skim, and captions prove AWS is used.
- **Keep the cursor calm** and zoom in (Ctrl +) on the moment that matters: the banner, the race result.
- **Speak in outcomes:** "exactly one wins", "within a second", "syncs exactly once".
- **Be honest on AI:** the intake runs on our fallback parser while Bedrock access is pending on our new account. If
  you show it, say *"AI intake, with a built-in fallback"*; don't claim Bedrock answered.
- **One person narrates**; the others drive the windows. Re-record any scene that runs over its time.

## If something goes wrong while recording

| Problem | Fix |
|---|---|
| No bundles to claim | Coordinator → **Load demo data** |
| Reroute banner doesn't appear | Lower the request on the **same shelter** the volunteer is delivering to, to *below* what's on the way |
| "You already have 3 active pickups" | Deliver or cancel old pickups, or load demo data again |
| Map shows no road ETA | Refresh once; the route is fetched when the pickup becomes active |
