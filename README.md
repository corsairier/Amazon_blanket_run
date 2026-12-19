# Blanket Run 🧣

> Help a volunteer group turn a pile of donated blankets and jackets into useful deliveries.

Built for **WeMakeDevs × AWS Builder Center — Winter Hacks 2026**.

Blanket Run shows, in real time:
- what stock each **collection point** has,
- what nearby **shelters** have asked for,
- which **pickups** volunteers have claimed, and where they are headed.

It is built like a production dispatch system: race-safe claims, idempotent APIs,
leases on abandoned claims, live rerouting when a shelter's needs change mid-route,
and a full audit trail.

_Full write-up, architecture and setup instructions coming as the build progresses._

## Stack
AWS Amplify Gen 2 · Amazon Cognito · AWS AppSync · Amazon DynamoDB · AWS Lambda ·
Amazon EventBridge · AWS Lambda Powertools (TypeScript) · React + Vite + TypeScript
