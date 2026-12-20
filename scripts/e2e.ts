/**
 * End-to-end checks against a deployed backend (sandbox or prod):
 *   1. RACE:        N volunteers claim the same bundle at the same instant -> exactly one wins, no oversell
 *   2. IDEMPOTENCY: one volunteer replays the same request 5x concurrently -> exactly one claim
 *   3. REROUTE:     shelter lowers a need while items are on the road -> reroute suggestion appears
 *   4. INVARIANTS:  counters still add up everywhere
 *   5. AI INTAKE:   free text becomes structured requests
 *
 * Usage: AWS_PROFILE=blanket npx tsx scripts/e2e.ts
 * Creates throwaway Cognito users (e2e-*@example.com) via the admin API.
 */
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import { Amplify } from 'aws-amplify';
import { signIn, signOut } from 'aws-amplify/auth';
import { generateClient } from 'aws-amplify/data';
import type { Schema } from '../amplify/data/resource';
import type { Claim, InventoryItem, ShelterNeed } from '../amplify/shared/domain';
import { suggestBundles } from '../amplify/shared/planning';

// AMPLIFY_OUTPUTS=path lets the same checks run against the production branch backend.
const outputs = JSON.parse(readFileSync(process.env.AMPLIFY_OUTPUTS ?? new URL('../amplify_outputs.json', import.meta.url), 'utf8'));
Amplify.configure(outputs);
const client = generateClient<Schema>({ authMode: 'userPool' });
const cognito = new CognitoIdentityProviderClient({ region: outputs.auth.aws_region });
const POOL = outputs.auth.user_pool_id as string;
const PASSWORD = `E2e!${randomUUID().slice(0, 8)}Aa1`;

const parse = (v: unknown): any => {
  let c = v;
  for (let i = 0; i < 3 && typeof c === 'string'; i++) c = JSON.parse(c);
  return c;
};
let failures = 0;
const check = (cond: boolean, msg: string) => {
  console.log(`${cond ? '  ✅' : '  ❌'} ${msg}`);
  if (!cond) failures++;
};

async function ensureUser(email: string, group: string) {
  try {
    await cognito.send(new AdminCreateUserCommand({ UserPoolId: POOL, Username: email, MessageAction: 'SUPPRESS', UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'given_name', Value: email.split('@')[0] }] }));
  } catch (e) {
    if ((e as Error).name !== 'UsernameExistsException') throw e;
  }
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: POOL, Username: email, Password: PASSWORD, Permanent: true }));
  await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: POOL, Username: email, GroupName: group }));
}

async function as(email: string) {
  await signOut().catch(() => {});
  const r = await signIn({ username: email, password: PASSWORD });
  if (!r.isSignedIn) throw new Error(`sign-in failed for ${email}: ${r.nextStep.signInStep}`);
}

/** Grab an ID token per user so we can fire truly concurrent requests as different people. */
async function tokenFor(email: string) {
  await as(email);
  const { fetchAuthSession } = await import('aws-amplify/auth');
  return (await fetchAuthSession()).tokens!.idToken!.toString();
}

const CLAIM = /* GraphQL */ `mutation C($pointId: ID!, $lines: AWSJSON!, $idempotencyKey: String!) { claimItems(pointId: $pointId, lines: $lines, idempotencyKey: $idempotencyKey) { ok code message data } }`;
async function rawClaim(token: string, vars: Record<string, unknown>) {
  const res = await fetch(outputs.data.url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: token }, body: JSON.stringify({ query: CLAIM, variables: vars }) });
  const j = (await res.json()) as any;
  if (j.errors) return { ok: false, code: 'GQL', message: JSON.stringify(j.errors) };
  return j.data.claimItems as { ok: boolean; code: string; message: string; data: string };
}

async function snapshot() {
  const all = async (m: any) => {
    const out: any[] = [];
    let nextToken: string | null | undefined;
    do {
      const r = await m.list({ limit: 1000, nextToken });
      out.push(...r.data);
      nextToken = r.nextToken;
    } while (nextToken);
    return out;
  };
  const [points, shelters, inventory, needs, claims] = await Promise.all([
    all(client.models.CollectionPoint), all(client.models.Shelter), all(client.models.InventoryItem), all(client.models.ShelterNeed), all(client.models.Claim),
  ]);
  return { points, shelters, inventory: inventory as InventoryItem[], needs: needs as ShelterNeed[], claims: claims as Claim[] };
}

function invariants(s: Awaited<ReturnType<typeof snapshot>>) {
  const badInv = s.inventory.filter((i) => i.qtyAvailable !== i.qtyOnHand - i.qtyReserved || i.qtyAvailable < 0 || i.qtyReserved < 0);
  const badNeed = s.needs.filter((n) => n.qtyOpen !== n.qtyRequested - n.qtyPledged - n.qtyFulfilled || n.qtyPledged < 0);
  check(badInv.length === 0, `inventory counters consistent (${s.inventory.length} lines)`);
  check(badNeed.length === 0, `need counters consistent (${s.needs.length} needs)`);
  // Reserved stock must equal what active CLAIMED claims hold.
  const reservedByClaims = new Map<string, number>();
  for (const c of s.claims.filter((c) => c.status === 'CLAIMED')) for (const l of c.lines) reservedByClaims.set(l.inventoryItemId, (reservedByClaims.get(l.inventoryItemId) ?? 0) + l.qty);
  const mismatch = s.inventory.filter((i) => (reservedByClaims.get(i.id) ?? 0) !== i.qtyReserved);
  check(mismatch.length === 0, 'reserved stock == sum of open claims');
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const coord = 'e2e-coordinator@example.com';
  const shelterStaff = 'e2e-shelter@example.com';
  const vols = Array.from({ length: 5 }, (_, i) => `e2e-volunteer${i + 1}@example.com`);
  console.log('Setting up test users…');
  await ensureUser(coord, 'COORDINATOR');
  await ensureUser(shelterStaff, 'SHELTER_STAFF');
  for (const v of vols) await ensureUser(v, 'VOLUNTEER');

  console.log('\n[setup] resetting demo data as coordinator');
  await as(coord);
  const reset = await client.mutations.resetDemo();
  check(!!reset.data?.ok, `resetDemo: ${reset.data?.message ?? JSON.stringify(reset.errors)}`);

  // ---------- 1. race ----------
  console.log('\n[1] RACE: 5 volunteers claim the same bundle simultaneously');
  let s = await snapshot();
  const [bundle] = suggestBundles(s.points, s.inventory, s.shelters, s.needs, { limit: 1 });
  const lines = bundle.lines.map((l) => ({ inventoryItemId: l.inventoryItemId, needId: l.needId, qty: l.qty }));
  const tokens: string[] = [];
  for (const v of vols) tokens.push(await tokenFor(v));
  const results = await Promise.all(tokens.map((t) => rawClaim(t, { pointId: bundle.point.id, lines: JSON.stringify(lines), idempotencyKey: randomUUID() })));
  const wins = results.filter((r) => r.ok);
  results.forEach((r, i) => console.log(`     volunteer${i + 1}: ${r.ok ? 'WON' : r.code} ${r.ok ? '' : `– ${r.message}`}`));
  check(wins.length === 1, `exactly one winner (got ${wins.length})`);
  check(results.filter((r) => r.code === 'CONFLICT').length === 4, 'the other four got a friendly CONFLICT');

  // ---------- 2. idempotency ----------
  console.log('\n[2] IDEMPOTENCY: one volunteer retries the same request 5x at once');
  s = await snapshot();
  const [b2] = suggestBundles(s.points, s.inventory, s.shelters, s.needs, { limit: 1 });
  const l2 = [{ inventoryItemId: b2.lines[0].inventoryItemId, needId: b2.lines[0].needId, qty: 1 }];
  const key = randomUUID();
  const first = await rawClaim(tokens[1], { pointId: b2.point.id, lines: JSON.stringify(l2), idempotencyKey: key });
  const replays = await Promise.all(Array.from({ length: 5 }, () => rawClaim(tokens[1], { pointId: b2.point.id, lines: JSON.stringify(l2), idempotencyKey: key })));
  const ids = new Set([first, ...replays].filter((r) => r.ok).map((r) => parse(r.data).id));
  check(first.ok, `first request ok: ${first.message}`);
  check(ids.size === 1, `all replays return the same claim (${ids.size} distinct ids)`);
  s = await snapshot();
  const mine = s.claims.filter((c) => c.lines.some((l) => l.needId === l2[0].needId && l.qty === 1));
  check(mine.length === 1, `only one claim stored for that key (found ${mine.length})`);

  // ---------- 3. reroute ----------
  console.log('\n[3] REROUTE: shelter lowers a need while the winner is on the road');
  const winnerIdx = results.findIndex((r) => r.ok);
  const winnerClaim = parse(results[winnerIdx].data) as Claim;
  await as(vols[winnerIdx]);
  const pick = await client.mutations.pickupClaim({ claimId: winnerClaim.id, idempotencyKey: randomUUID() });
  check(!!pick.data?.ok, `winner picked up: ${pick.data?.message}`);
  const line = winnerClaim.lines[0];
  await as(shelterStaff);
  const need = (await snapshot()).needs.find((n) => n.id === line.needId)!;
  // Leave room for only part of what is already on the way -> need becomes over-pledged.
  const lowered = Math.max(0, need.qtyFulfilled + need.qtyPledged - Math.ceil(line.qty / 2));
  const upd = await client.mutations.upsertNeed({ needId: need.id, shelterId: need.shelterId, itemType: need.itemType, size: need.size, qtyRequested: lowered, expectedEditVersion: need.editVersion });
  check(!!upd.data?.ok, `shelter lowered request ${need.qtyRequested} -> ${lowered}: ${upd.data?.message}`);
  let suggestion: Claim['rerouteSuggestion'] = null;
  await as(coord);
  for (let i = 0; i < 20 && !suggestion; i++) {
    await sleep(1000);
    const c = await client.models.Claim.get({ id: winnerClaim.id });
    suggestion = (c.data?.rerouteSuggestion as Claim['rerouteSuggestion']) ?? null;
  }
  check(!!suggestion, `reroute suggestion arrived${suggestion ? `: ${suggestion.kind} ${suggestion.qty} – ${suggestion.reason}` : ''}`);
  if (suggestion) {
    await as(vols[winnerIdx]);
    const acc = await client.mutations.respondReroute({ claimId: winnerClaim.id, suggestionId: suggestion.id, accept: true, idempotencyKey: randomUUID() });
    check(!!acc.data?.ok, `volunteer accepted: ${acc.data?.message}`);
    const del = await client.mutations.deliverClaim({ claimId: winnerClaim.id, idempotencyKey: randomUUID() });
    check(!!del.data?.ok, `delivered: ${del.data?.message}`);
  }

  // ---------- 4. version conflict ----------
  console.log('\n[4] OPTIMISTIC CONCURRENCY: two edits from the same stale version');
  await as(coord);
  s = await snapshot();
  const inv = s.inventory[0];
  const e1 = await client.mutations.adjustStock({ pointId: inv.pointId, inventoryItemId: inv.id, qtyOnHand: inv.qtyOnHand + 5, expectedEditVersion: inv.editVersion });
  const e2 = await client.mutations.adjustStock({ pointId: inv.pointId, inventoryItemId: inv.id, qtyOnHand: inv.qtyOnHand + 9, expectedEditVersion: inv.editVersion });
  check(!!e1.data?.ok && e2.data?.code === 'VERSION_CONFLICT', `first edit wins, second gets VERSION_CONFLICT (${e2.data?.code})`);

  console.log('\n[5] INVARIANTS');
  invariants(await snapshot());

  console.log('\n[6] AI INTAKE: free text -> structured requests (Bedrock, rules fallback)');
  await as(shelterStaff);
  const intake = await client.queries.parseNeedRequest({ text: 'Cold wave tonight! We need 30 blankets, 10 jackets for kids and 20 pairs of socks' });
  const parsed = parse(intake.data?.data) as { needs: { itemType: string; size: string; qty: number; urgent: boolean }[]; source: string } | null;
  console.log(`     source=${parsed?.source}: ${parsed?.needs.map((n) => `${n.qty}×${n.itemType}(${n.size})${n.urgent ? '!' : ''}`).join(', ')}`);
  check(!!intake.data?.ok && parsed?.needs.length === 3, 'three items extracted');
  check(!!parsed?.needs.find((n) => n.itemType === 'Jacket' && n.size === 'Kids' && n.qty === 10), 'kids jackets read correctly');

  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed ✨');
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
