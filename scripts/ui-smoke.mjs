// UI smoke test: three real users in three browser contexts against the live site.
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminSetUserPasswordCommand, AdminAddUserToGroupCommand } from '@aws-sdk/client-cognito-identity-provider';

const URL = process.argv[2] ?? 'https://main.d2k8kvy17sk40m.amplifyapp.com';
const OUT = process.env.SHOTS_DIR ?? '/tmp/';
const outputs = JSON.parse(readFileSync(new globalThis.URL('../amplify_outputs.json', import.meta.url), 'utf8'));
const cognito = new CognitoIdentityProviderClient({ region: outputs.auth.aws_region });
const PASSWORD = 'UiTest!2026aa';

async function user(email, group, name) {
  try {
    await cognito.send(new AdminCreateUserCommand({ UserPoolId: outputs.auth.user_pool_id, Username: email, MessageAction: 'SUPPRESS', UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }, { Name: 'given_name', Value: name }] }));
  } catch (e) { if (e.name !== 'UsernameExistsException') throw e; }
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: outputs.auth.user_pool_id, Username: email, Password: PASSWORD, Permanent: true }));
  await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: outputs.auth.user_pool_id, Username: email, GroupName: group }));
}

const errors = [];
async function login(browser, email, label) {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const page = await ctx.newPage();
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${label}] ${m.type()} ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => errors.push(`[${label}] PAGEERROR ${e.message}`));
  await page.goto(URL);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForSelector('.topbar', { timeout: 20000 });
  return page;
}
const shot = (page, name) => page.screenshot({ path: `${OUT}${name}.png`, fullPage: true });

await user('ui-coordinator@example.com', 'COORDINATOR', 'Asha');
await user('ui-volunteer@example.com', 'VOLUNTEER', 'Riya');
await user('ui-shelter@example.com', 'SHELTER_STAFF', 'Meena');

const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const login0 = await browser.newPage();
  await login0.goto(URL);
  await login0.waitForTimeout(1500);
  await shot(login0, '00-signin');
  await login0.getByRole('tab', { name: 'Create Account' }).click().catch(() => {});
  await login0.waitForTimeout(500);
  await shot(login0, '00-signup');

  const coord = await login(browser, 'ui-coordinator@example.com', 'coord');
  await coord.getByRole('tab', { name: 'Coordinator' }).click();
  coord.once('dialog', (d) => d.accept());
  await coord.getByRole('button', { name: 'Load demo data' }).click();
  await coord.waitForSelector('.stock tbody tr', { timeout: 20000 });
  await coord.waitForTimeout(1500);
  await shot(coord, '01-coordinator');

  const vol = await login(browser, 'ui-volunteer@example.com', 'vol');
  await vol.waitForSelector('.bundle', { timeout: 20000 });
  await shot(vol, '02-volunteer-bundles');
  const firstBundle = vol.locator('.bundle').first();
  const shelterName = (await firstBundle.locator('.route-stop').nth(1).locator('b').textContent()).trim();
  const itemText = (await firstBundle.locator('.lines li span').first().textContent()).trim();
  console.log('volunteer claims bundle to', shelterName, 'first item', itemText);
  await firstBundle.getByRole('button', { name: /Claim/ }).click();
  await vol.waitForSelector('.claim', { timeout: 15000 });
  await vol.getByRole('button', { name: /picked up/ }).click();
  await vol.waitForSelector('.claim .pill:has-text("picked up")', { timeout: 15000 });
  await shot(vol, '03-volunteer-pickedup');

  // Coordinator should see the active pickup live (no reload).
  const tc = Date.now();
  try {
    await coord.waitForSelector('.claim', { timeout: 40000 });
    console.log(`coordinator saw pickup after ${Date.now() - tc} ms (live status: ${await coord.locator('.live').textContent()})`);
  } catch {
    console.log('coordinator NEVER saw pickup; live status:', await coord.locator('.live').textContent());
    await shot(coord, 'xx-coord-missed');
  }

  const shel = await login(browser, 'ui-shelter@example.com', 'shelter');
  await shel.getByRole('tab', { name: 'Shelter' }).click();
  await shel.locator('select[aria-label="Shelter"]').selectOption({ label: shelterName });
  await shel.waitForTimeout(800);
  const [itemType] = itemText.split(' (');
  const card = shel.locator('.need', { hasText: itemType }).first();
  await shot(shel, '04-shelter-before');
  await card.locator('input[type=number]').fill('1');
  await card.getByRole('button', { name: 'Update' }).click();
  await shel.waitForTimeout(1500);
  await shot(shel, '05-shelter-after');

  const t0 = Date.now();
  await vol.waitForSelector('.reroute', { timeout: 30000 });
  console.log(`volunteer got live reroute banner in ${Date.now() - t0} ms ✓`);
  await shot(vol, '06-volunteer-reroute');
  await vol.locator('.reroute button').first().click();
  await vol.waitForTimeout(2500);
  await shot(vol, '07-volunteer-after-accept');

  await coord.getByRole('tab', { name: 'Coordinator' }).click();
  await coord.getByRole('button', { name: /Race test/ }).click();
  await coord.waitForSelector('.race:has-text("succeeded")', { timeout: 30000 });
  console.log('race:', await coord.locator('.race').textContent());
  await shot(coord, '08-coordinator-race');

  await coord.getByRole('tab', { name: 'Activity' }).click();
  await coord.waitForTimeout(1000);
  await shot(coord, '09-activity');

  // Mobile viewport check for volunteers on the move.
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const m = await mctx.newPage();
  await m.goto(URL);
  await m.getByLabel('Email').fill('ui-volunteer@example.com');
  await m.getByLabel('Password', { exact: true }).fill(PASSWORD);
  await m.getByRole('button', { name: 'Sign in' }).click();
  await m.waitForSelector('.topbar');
  await m.waitForTimeout(2000);
  await shot(m, '10-mobile-volunteer');
} finally {
  await browser.close();
  console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'no console errors');
}
