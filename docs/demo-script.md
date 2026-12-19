# Demo video script (under 3 minutes)

**Setup before recording:** three browser windows side by side (use separate Chrome profiles or incognito):
**Coordinator** (left), **Volunteer** (middle), **Shelter staff** (right). Click *Load demo data* first.

| Time | Screen | What to say |
|---|---|---|
| 0:00–0:20 | Title / coordinator dashboard | "Every winter, Delhi's donation drives collect thousands of blankets. Getting them to the right night shelter tonight, without duplicate trips or wasted loads, is a coordination problem. Blanket Run solves it." |
| 0:20–0:55 | All three roles | Volunteer: ready-to-claim bundles, nearest and most urgent first. Claim one → lease timer. Shelter: progress bar shows delivered / on the way / still needed. Coordinator: stock per point updates **live**. |
| 0:55–1:25 | Coordinator → **Race test** | "Hard part #1: five volunteers tap claim on the same bundle in the same instant." Click it → *1 succeeded, 4 rejected: only 0 left*. "One DynamoDB transaction reserves stock and pledges the shelter's need together, guarded by conditions. It can never oversell." |
| 1:25–2:05 | Volunteer picks up → Shelter lowers the need | "Hard part #2: the shelter's needs change mid-route." Shelter changes 25 → 10. Within about a second, the volunteer card shows **"Take 15 to Sarai Kale Khan, 1.8 km"**. Accept → the route updates on all screens. |
| 2:05–2:35 | Architecture slide (README diagram) | "Under the hood: transactional outbox → DynamoDB Streams → EventBridge → reroute advisor; AppSync subscriptions for live dashboards; Powertools idempotency for flaky networks; leases with a scheduled sweeper so abandoned claims release stock; optimistic concurrency for human edits." |
| 2:35–2:55 | Activity tab + roadmap | "Everything is audited. Because every change is an event, notifications, maps, offline mode and a Bedrock matcher plug in as new consumers." |

Keep the AWS console open in a tab (DynamoDB items, CloudWatch metric `ClaimConflicts`) for a 2-second cutaway.
