#!/usr/bin/env node
// Retakes the user guide's screenshots against a running Perfana stack.
//
//   PERFANA_WEB=http://localhost:4000 PERFANA_USER=... PERFANA_PASSWORD=... \
//   PERFANA_RUN=<test run id> PERFANA_SYSTEM=<system uuid> \
//   node docs-user/scripts/screenshots.mjs [name ...]
//
// Run from the repository root, against the perfana-demo stack (seeded with
// `npm run seed`), so the pictures show realistic data and no customer's.
// With names (e.g. `teams settings`) it retakes only those. Each shot is
// independent: one that fails is reported and the rest still run. Review every
// changed image before committing it: the script proves a page rendered, not
// that the picture shows what the caption says.
//
// Uses @playwright/test from the root package.json.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WEB = (process.env.PERFANA_WEB || 'http://localhost:4000').replace(/\/$/, '');
const USER = process.env.PERFANA_USER;
const PASSWORD = process.env.PERFANA_PASSWORD;
const RUN = process.env.PERFANA_RUN;        // a completed run with SLOs and ADAPT results
const SYSTEM = process.env.PERFANA_SYSTEM;  // the system that run belongs to (uuid)
const ASSETS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'assets');

if (!USER || !PASSWORD) {
  console.error('Set PERFANA_USER and PERFANA_PASSWORD (and PERFANA_RUN, PERFANA_SYSTEM for the run and system shots).');
  process.exit(2);
}

const button = (name) => async (page) => page.getByRole('button', { name }).first().click();
const tab = (name) => async (page) => page.getByRole('tab', { name }).first().click();

// One entry per image in docs/assets. `path` is opened, `wait` is text that
// proves the page rendered, `act` runs before the picture is taken, and
// `dialog: true` photographs the open dialog instead of the whole page.
const SHOTS = [
  { name: 'home', path: '/', wait: 'Test Runs' },
  { name: 'test-runs-list', path: '/test-runs', wait: 'Workload' },
  { name: 'upload-jtl-dialog', path: '/test-runs', wait: 'Workload', act: button(/upload jtl/i), dialog: true },
  { name: 'run-detail-top', path: `/test-runs/${RUN}`, wait: 'Root Cause Analysis', needs: RUN, clip: 'header' },
  { name: 'run-performance', path: `/test-runs/${RUN}`, wait: 'Performance Analysis', needs: RUN },
  { name: 'run-slo', path: `/test-runs/${RUN}`, wait: 'Service Level Objectives', needs: RUN, scrollTo: 'Service Level Objectives' },
  { name: 'run-actions-menu', path: `/test-runs/${RUN}`, wait: 'Root Cause Analysis', needs: RUN, act: button(/^actions$/i), menu: true },
  { name: 'run-adapt', path: `/test-runs/${RUN}`, wait: 'Anomaly Detection', needs: RUN, scrollTo: 'Anomaly Detection' },
  { name: 'run-rca', path: `/test-runs/${RUN}`, wait: 'Root Cause Analysis', needs: RUN, act: tab(/root cause analysis/i) },
  { name: 'run-reporting', path: `/test-runs/${RUN}`, wait: 'Reporting', needs: RUN, act: tab(/^reporting$/i), settle: 'Reports' },
  { name: 'systems', path: '/systems', wait: 'Edit Config' },
  { name: 'sut-config', path: `/systems/${SYSTEM}/config`, wait: 'Configuration Scope', needs: SYSTEM },
  { name: 'sut-adapt-settings', path: `/systems/${SYSTEM}/config`, wait: 'Configuration Scope', needs: SYSTEM, act: tab(/adapt settings/i), settle: 'ADAPT Mode' },
  { name: 'sut-slo-config', path: `/systems/${SYSTEM}/config`, wait: 'Service Level Objectives', needs: SYSTEM, act: tab(/service level objectives/i) },
  { name: 'sut-reporting-templates', path: `/systems/${SYSTEM}/config`, wait: 'Reporting Templates', needs: SYSTEM, act: tab(/reporting templates/i) },
  { name: 'integrations', path: '/integrations', wait: 'Add Integration' },
  { name: 'integration-picker', path: '/integrations', wait: 'Add Integration', act: button(/add integration/i), dialog: true },
  { name: 'settings', path: '/settings', wait: 'API Keys' },
  { name: 'alert-filters', path: '/settings/alert-filters', wait: 'Alert Filters' },
  { name: 'alert-filter-dialog', path: '/settings/alert-filters', wait: 'Alert Filters', act: button(/add filter/i), dialog: true },
  { name: 'profiles', path: '/settings/profiles', wait: 'Profiles' },
  { name: 'organizations', path: '/settings/organizations', wait: 'Organizations' },
  { name: 'teams', path: '/settings/teams', wait: 'Teams' },
  { name: 'audit-logs', path: '/audit-logs', wait: 'Audit' },
  // Open the first row of a list for the detail pages.
  { name: 'profile-detail', path: '/settings/profiles', wait: 'Profiles', act: async (p) => p.locator('table tbody tr').first().click(), settle: 'Dashboards' },
  { name: 'org-detail', path: '/settings/organizations', wait: 'Organizations', act: async (p) => p.locator('table tbody tr').first().click(), settle: 'Members' },
];

async function signIn(page) {
  await page.goto(`${WEB}/signin`);
  await page.getByText('Sign In with Keycloak').click();
  await page.locator('#username').waitFor({ timeout: 20000 });
  await page.fill('#username', USER);
  await page.fill('#password', PASSWORD);
  await page.click('input[name="login"]');
  await page.waitForURL((url) => url.href.startsWith(WEB), { timeout: 30000 });
  await page.getByText('Test Runs').first().waitFor({ timeout: 30000 });
}

async function take(page, shot) {
  // The auth redirect can interrupt goto on a page that does load; trust the wait instead.
  await page.goto(`${WEB}${shot.path}`).catch(() => {});
  await page.getByText(shot.wait).first().waitFor({ timeout: 30000 });
  if (shot.act) await shot.act(page);
  if (shot.settle) await page.getByText(shot.settle).first().waitFor({ timeout: 20000 });
  if (shot.scrollTo) await page.getByText(shot.scrollTo).first().scrollIntoViewIfNeeded();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800); // let charts and transitions finish
  const file = path.join(ASSETS, `${shot.name}.png`);
  if (shot.dialog) return page.getByRole('dialog').first().screenshot({ path: file });
  if (shot.menu) return page.getByRole('menu').first().screenshot({ path: file });
  if (shot.clip) return page.locator(shot.clip).first().screenshot({ path: file });
  return page.screenshot({ path: file });
}

const only = new Set(process.argv.slice(2));
const unknown = [...only].filter((n) => !SHOTS.some((s) => s.name === n));
if (unknown.length) {
  console.error(`Unknown screenshot(s): ${unknown.join(', ')}`);
  process.exit(2);
}

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const page = await context.newPage();
let failed = 0;
try {
  try {
    await signIn(page);
  } catch (err) {
    console.error(`Could not sign in at ${WEB}: ${err && err.message ? err.message.split('\n')[0] : err}`);
    process.exitCode = 2;
    throw err;
  }
  for (const shot of SHOTS) {
    if (only.size && !only.has(shot.name)) continue;
    if ('needs' in shot && !shot.needs) {
      console.log(`skip  ${shot.name} (set PERFANA_RUN / PERFANA_SYSTEM)`);
      continue;
    }
    try {
      await take(page, shot);
      console.log(`ok    ${shot.name}`);
    } catch (err) {
      failed++;
      console.log(`FAIL  ${shot.name}: ${err && err.message ? err.message.split('\n')[0] : err}`);
    }
    await page.keyboard.press('Escape').catch(() => {});
  }
} catch {
  // Sign-in failed; already reported.
} finally {
  await browser.close();
}
process.exit(process.exitCode || (failed ? 1 : 0));
