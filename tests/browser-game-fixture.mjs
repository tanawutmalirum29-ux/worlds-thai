/**
 * Browser transport for exercising the real game reducer without AWS resources.
 * Private match state remains in this Node process. Each browser gets only the
 * real viewer-specific snapshot; there is no client-side back door to secrets.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import {
  newMatch, applyAction, advance, snapshot, publicRoom, timedTransitionDue,
} from '../amplify/functions/game/logic.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
const parseJSON = value => typeof value === 'string' ? JSON.parse(value) : value;

export class GameFixture {
  rooms = new Map();
  calls = [];
  responses = [];
  clockOffset = 0;
  delays = {};
  failures = {};
  configurationFailure = false;
  nextRoom = 0;
  now() { return Date.now() + this.clockOffset; }
  latest() { return [...this.rooms.values()].at(-1); }
  project(match, viewer) {
    return { ...structuredClone(snapshot(match, viewer)), you: viewer, serverNow: this.now() };
  }
  commit(match) {
    const previous = this.rooms.get(match.id);
    match.version = (previous?.version ?? 0) + 1;
    this.rooms.set(match.id, match);
  }
  action(viewer, request) {
    const roomId = request.action === 'create'
      ? 'room-' + (++this.nextRoom).toString(16).padStart(20, '0') : request.roomId;
    const before = this.rooms.get(roomId);
    if (!before && request.action !== 'create') throw new Error('ไม่พบห้องนี้');
    // Match production's copy-before-action transaction: rejected actions cannot
    // leave a partly mutated in-memory room behind.
    const match = before ? structuredClone(before) : newMatch(roomId, this.now());
    applyAction(match, request.action, viewer, this.now(), request.name || '',
      parseJSON(request.answers), parseJSON(request.settings));
    this.commit(match);
    return { roomId, snapshot: this.project(match, viewer) };
  }
  query(viewer, operation, args) {
    if (operation === 'listRooms') {
      return [...this.rooms.values()].map(match => publicRoom(match, this.now())).filter(Boolean);
    }
    const before = this.rooms.get(args.roomId);
    if (!before) return null;
    if (timedTransitionDue(before, this.now())) {
      const match = structuredClone(before);
      advance(match, this.now());
      this.commit(match);
    }
    return this.project(this.rooms.get(args.roomId), viewer);
  }
  request(viewer, operation, args = {}) {
    this.calls.push({ viewer, operation, args: structuredClone(args) });
    let result;
    try {
      const failureKey = operation === 'gameAction' ? args.action : operation;
      if (this.failures[failureKey] > 0) {
        this.failures[failureKey]--;
        throw new Error('การเชื่อมต่อทดสอบขัดข้อง');
      }
      const data = operation === 'gameAction'
        ? this.action(viewer, args) : this.query(viewer, operation, args);
      result = { data };
    } catch (error) {
      result = { errors: [{ message: error.message }] };
    }
    this.responses.push({ viewer, operation, result: structuredClone(result) });
    return result;
  }
  perform(viewer, action, answers, settings, name = '') {
    const result = this.request(viewer, 'gameAction', {
      action, roomId: this.latest()?.id, name,
      ...(answers === undefined ? {} : { answers: JSON.stringify(answers) }),
      ...(settings === undefined ? {} : { settings: JSON.stringify(settings) }),
    });
    assert.ok(!result.errors, result.errors?.map(error => error.message).join('; '));
    return result.data.snapshot;
  }
  readyPeer(viewer) {
    const view = this.project(this.latest(), viewer);
    return this.perform(viewer, 'ready', { __tutorial: view.tutorialKey }, view.settings);
  }
  /** Virtual time only; connected test players are kept alive across the jump. */
  expireCurrentPhase() {
    const room = this.latest();
    assert.ok(room?.deadline > 0, 'A timed phase must be active');
    this.clockOffset = room.deadline + 1 - Date.now();
    for (const current of this.rooms.values()) {
      const match = structuredClone(current);
      for (const player of match.players) player.lastSeen = this.now();
      advance(match, this.now());
      this.commit(match);
    }
  }
  /** Layout-only fixture for ranking and long labels, never used for scoring. */
  replaceForLayout(mutator) {
    const match = structuredClone(this.latest());
    mutator(match);
    this.commit(match);
  }
}

export async function createBrowserHarness(suite = 'modes') {
  let chromium;
  try { ({ chromium } = require('playwright')); }
  catch {
    if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) {
      throw new Error('Install Playwright and Chromium before running this optional browser suite.');
    }
    ({ chromium } = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright')));
  }
  const output = path.resolve(process.env.KHAMWAI_QA_OUTPUT || path.join(tmpdir(), 'khamwai-ui-qa'), suite);
  await mkdir(output, { recursive: true });
  const server = await createServer({ root, server: { host: '127.0.0.1', port: 0 } });
  await server.listen();
  const origin = server.resolvedUrls.local[0];
  let browser;
  try {
    browser = await chromium.launch({ headless: true,
      ...(process.env.KHAMWAI_CHROMIUM ? { executablePath: process.env.KHAMWAI_CHROMIUM } : {}),
      args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  } catch (error) {
    await server.close();
    throw error;
  }
  const contexts = [];
  const pages = [];
  const errors = [];
  return {
    output, errors,
    async page(fixture, viewer, viewport) {
      const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
      contexts.push(context);
      await context.addInitScript(() => {
        localStorage.setItem('khamwai-audio-muted-v1', 'true');
      });
      await context.exposeBinding('__gameTransport', async (_source, operation, args) => {
        const delay = fixture.delays[args?.action || operation] || 0;
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
        return fixture.request(viewer, operation, args);
      });
      await context.route('**/amplify_outputs.json', route => fixture.configurationFailure
        ? route.fulfill({ status: 503, body: 'Configuration temporarily unavailable' })
        : route.fulfill({ json: {} }));
      await context.route('**/version.json*', route => route.fulfill({ status: 404, body: '' }));
      await context.route(url => /\/node_modules\/\.vite\/deps\/aws-amplify\.js$/.test(url.pathname),
        route => route.fulfill({ contentType: 'application/javascript', body: 'export const Amplify={configure(){}};' }));
      await context.route(url => /\/node_modules\/\.vite\/deps\/aws-amplify_data\.js$/.test(url.pathname), route => route.fulfill({
        contentType: 'application/javascript',
        body: `const call=(name,args)=>globalThis.__gameTransport(name,args);
          export const generateClient=()=>({queries:{
            listRooms:args=>call('listRooms',args), getGame:args=>call('getGame',args)
          },mutations:{gameAction:args=>call('gameAction',args)}});`,
      }));
      await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
      await context.route('https://fonts.gstatic.com/**', route => route.abort());
      const page = await context.newPage();
      page.on('pageerror', error => errors.push({ viewer, message: error.message }));
      pages.push(page);
      await page.goto(origin, { waitUntil: 'networkidle' });
      await page.locator('#nickname').waitFor();
      return page;
    },
    async refresh(...targets) {
      await Promise.all((targets.length ? targets : pages).map(page => page.evaluate(() => window.dispatchEvent(new Event('online')))));
    },
    async capture(page, label, viewportOnly = false) {
      await assertNoOverflow(page, label);
      if (!viewportOnly) await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(output, `${label}.png`), fullPage: !viewportOnly });
    },
    async report(value) {
      await writeFile(path.join(output, 'report.json'), JSON.stringify({
        backend: 'real local game reducer and viewer-specific snapshots; mocked AWS transport; live AWS not tested',
        ...value,
      }, null, 2));
    },
    async closePages() {
      await Promise.all(contexts.splice(0).map(context => context.close()));
      pages.length = 0;
    },
    async close() {
      await Promise.all(contexts.splice(0).map(context => context.close()));
      await browser.close();
      await server.close();
    },
  };
}

export async function assertNoOverflow(page, label) {
  const dimensions = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
  assert.ok(dimensions.content <= dimensions.viewport + 1, `${label}: horizontal page overflow ${dimensions.content-dimensions.viewport}px`);
  const clippedControls = await page.locator('.party-play button, .party-play input, .party-play textarea').evaluateAll(elements =>
    elements.filter(element => element.getClientRects().length).flatMap(element => {
      const rect = element.getBoundingClientRect();
      return rect.left < -1 || rect.right > innerWidth + 1 ? [element.getAttribute('aria-label') || element.id || element.textContent.trim()] : [];
    }));
  assert.deepEqual(clippedControls, [], `${label}: interactive game controls must stay within the viewport even when a parent clips overflow`);
}

export async function waitUntil(condition, message, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (!await condition()) {
    if (Date.now() > deadline) assert.fail(message);
    await new Promise(resolve => setTimeout(resolve, 40));
  }
}
