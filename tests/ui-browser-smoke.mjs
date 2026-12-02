/**
 * Real-browser UX regression checks with an isolated multiplayer API fixture.
 * This verifies the React UI, not AWS connectivity or server authorization.
 * Run: node tests/ui-browser-smoke.mjs
 * Requires project dependencies, Playwright and its Chromium browser.
 * Optional: KHAMWAI_CHROMIUM=/path/to/chrome, KHAMWAI_QA_OUTPUT=/path/to/output.
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const require = createRequire(import.meta.url);
let chromium;
try { ({ chromium } = require('playwright')); }
catch {
  if (!process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES) {
    throw new Error('Install Playwright and Chromium before running this optional browser suite.');
  }
  ({ chromium } = require(path.join(process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES, 'playwright')));
}
const output = path.resolve(process.env.KHAMWAI_QA_OUTPUT || path.join(tmpdir(), 'khamwai-ui-qa'));
await mkdir(output, { recursive: true });
const server = await createServer({ root, server: { host: '127.0.0.1', port: 0 } });
await server.listen();
const origin = server.resolvedUrls.local[0];
const reports = [];
let browser;

// This function is serialized into each isolated browser context by Playwright.
function installFixture() {
  localStorage.clear();
  localStorage.setItem('khamwai-audio-muted-v1', 'true');
  const player = { id: 'you', name: 'วุฒิ', score: 0 };
  const peer = { id: 'friend', name: 'เพื่อนร่วมเกม', score: 0 };
  const settings = { mode: 'letter', rounds: 3, categories: 5, seconds: 40 };
  const roomId = 'room-01234567890123456789';
  const room = { roomId, hostName: peer.name, playerCount: 2, createdAt: Date.now(), settings };
  let state = null;
  const calls = [];
  const snapshot = () => ({ ...structuredClone(state), serverNow: Date.now() });
  const base = (ownerId, nickname, nextSettings) => ({
    roomId, phase: 'lobby', round: 0, letter: '', categories: [], deadline: 0,
    countdown: 0, players: [{ ...player, name: nickname }, peer], submitted: [], history: [],
    revision: 1, ownerId, settings: nextSettings, you: player.id, skipVotes: [], rematchVotes: []
  });
  const start = () => {
    state.phase = 'playing'; state.round = 1; state.letter = 'ก';
    state.deadline = Date.now() + 120000;
    state.settings.seconds = 120;
    if (state.settings.mode === 'tail') {
      state.categories = [];
      state.tail = { order: state.players, currentId: player.id, usedWords: [], eliminated: {}, moves: [], lastWord: '' };
    } else if (state.settings.mode === 'category') {
      state.topicCategory = 'animal'; state.categories = ['ก', 'ช', 'ม', 'ส', 'ห', 'ค', 'น', 'ป'].slice(0, state.settings.categories);
    } else {
      state.topicCategory = undefined;
      state.categories = ['animal', 'food', 'fruit', 'job', 'tree'];
    }
  };
  globalThis.__uiFixture = {
    calls,
    state: () => snapshot(),
    changeSettings(next) {
      state.settings = { ...state.settings, ...next }; state.revision += 1;
      window.dispatchEvent(new Event('online'));
    },
    transferOwnership(id) {
      state.ownerId = id; state.revision += 1;
      window.dispatchEvent(new Event('online'));
    },
    fillRoom() {
      state.players = [state.players[0], peer, ...Array.from({ length: 6 }, (_, index) => ({
        id: 'peer-'+index, name: 'นักคิดคำศัพท์คนที่'+(index+3), score: 0
      }))];
      state.revision += 1;
      window.dispatchEvent(new Event('online'));
    },
    stressTail() {
      state.tail.lastWord = 'การพัฒนาระบบคอมพิวเตอร์';
      state.revision += 1;
      window.dispatchEvent(new Event('online'));
    },
    tieFinal() {
      state.phase = 'final';
      state.players = [{ ...state.players[0], score: 4 }, { ...state.players[1], score: 4 },
        { id: 'third', name: 'เพื่อนคนที่สาม', score: 2 }];
      state.revision += 1;
      window.dispatchEvent(new Event('online'));
    },
    setPhase(phase) {
      state.phase = phase;
      state.revision += 1;
      state.deadline = Date.now() + 60000;
      if (phase === 'review' || phase === 'final') {
        const round = {
          round: 1, letter: 'ก', categories: ['animal', 'food'],
          entries: [
            { id: 'you', name: 'วุฒิ', answers: { animal: 'กบ', food: 'ก๋วยเตี๋ยว' }, points: 4, perCategory: { animal: 2, food: 2 } },
            { id: 'friend', name: peer.name, answers: { animal: 'กระต่าย', food: '' }, points: 2, perCategory: { animal: 2, food: 0 } }
          ]
        };
        state.history = [round]; state.players[0].score = 4; state.players[1].score = 2;
      }
      window.dispatchEvent(new Event('online'));
    }
  };
  globalThis.__uiApi = {
    queries: {
      listRooms: async () => ({ data: [room] }),
      getGame: async () => ({ data: snapshot() })
    },
    mutations: {
      gameAction: async (request) => {
        calls.push(structuredClone(request));
        if (request.action === 'create' || request.action === 'join') {
          state = base(request.action === 'create' ? player.id : peer.id, request.name || player.name,
            request.settings ? JSON.parse(request.settings) : settings);
        } else if (request.action === 'settings') {
          state.settings = JSON.parse(request.settings);
        } else if (request.action === 'start') {
          if (request.settings) state.settings = JSON.parse(request.settings);
          start();
        } else if (request.action === 'skip') {
          state.skipVotes = [player.id];
        } else if (request.action === 'rematch') {
          state.rematchVotes = [player.id];
        } else if (request.action === 'tail-submit') {
          const { word } = JSON.parse(request.answers);
          state.tail.usedWords.push(word); state.tail.lastWord = word;
          state.tail.moves.push({ playerId: player.id, name: player.name, turn: 1, letter: 'ก', word, nextLetter: 'ก' });
          state.tail.currentId = peer.id; state.letter = 'ก'; state.round += 1;
        }
        if (state) state.revision += 1;
        return { data: { roomId, snapshot: snapshot() } };
      }
    }
  };
}

async function preparePage(viewport) {
  const context = await browser.newContext({ viewport, reducedMotion: 'reduce' });
  await context.addInitScript(installFixture);
  await context.route('**/amplify_outputs.json', route => route.fulfill({ json: {} }));
  await context.route('**/version.json*', route => route.fulfill({ status: 404, body: '' }));
  await context.route(url => /\/node_modules\/\.vite\/deps\/aws-amplify\.js$/.test(url.pathname),
    route => route.fulfill({ contentType: 'application/javascript', body: 'export const Amplify={configure(){}};' }));
  await context.route(url => /\/node_modules\/\.vite\/deps\/aws-amplify_data\.js$/.test(url.pathname),
    route => route.fulfill({ contentType: 'application/javascript', body: 'export const generateClient=()=>globalThis.__uiApi;' }));
  // Keep the suite independent of external font/metadata services.
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
  await context.route('https://fonts.gstatic.com/**', route => route.abort());
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin, { waitUntil: 'networkidle' });
  await page.locator('#nickname').waitFor();
  return { context, page, errors };
}
async function noOverflow(page, label) {
  const width = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
  assert.ok(width.content <= width.viewport + 1, `${label}: page overflows ${width.content - width.viewport}px`);
}
async function screenshot(page, name) {
  await noOverflow(page, name);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
}
async function waitAssert(page, callback, message) {
  await page.waitForFunction(callback, undefined, { timeout: 10000 });
  assert.ok(await page.evaluate(callback), message);
}
async function openHelp(page) {
  await page.getByRole('button', { name: /วิธีเล่น/ }).first().click();
  const dialog = page.locator('.help-modal[role="dialog"]');
  await dialog.waitFor();
  await waitAssert(page, () => Boolean(document.querySelector('[role="dialog"]')?.contains(document.activeElement)), 'Help receives focus');
  const buttons = dialog.locator('button:visible');
  const last = buttons.last();
  await last.focus();
  await page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate(el => el.contains(document.activeElement)), true, 'Help retains Tab focus');
  await page.keyboard.press('Escape');
  assert.equal(await dialog.count(), 0, 'Escape closes help');
  assert.match(await page.locator(':focus').innerText(), /วิธีเล่น/, 'Focus returns to help opener');
}
async function leaveRoom(page) {
  await page.locator('.exit-btn').click();
  const dialog = page.getByRole('alertdialog');
  await dialog.waitFor();
  await dialog.locator('.popup-cancel').click();
  assert.equal(await page.locator('.game-main').count(), 1, 'Cancel preserves room');
  await page.locator('.exit-btn').click();
  await page.getByRole('alertdialog').locator('.popup-danger').click();
  await page.locator('#nickname').waitFor();
}
async function selectMode(page, mode) {
  const names = { letter: 'พยัญชนะ', category: 'หมวดใหญ่', tail: 'คำท้าย' };
  const group = page.getByRole('group', { name: 'เลือกโหมดเกม' });
  await group.getByRole('button', { name: new RegExp(names[mode]) }).click();
  assert.equal(await group.locator('[aria-pressed="true"]').count(), 1, `${mode}: exactly one mode selected`);
  assert.match(await group.locator('[aria-pressed="true"]').innerText(), new RegExp(names[mode]));
}

try {
  browser = await chromium.launch({ headless: true,
    ...(process.env.KHAMWAI_CHROMIUM ? { executablePath: process.env.KHAMWAI_CHROMIUM } : {}),
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  for (const viewport of [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 820, height: 1180 }, { width: 1180, height: 820 }, { width: 1440, height: 1000 }]) {
    const { context, page, errors } = await preparePage(viewport);
    const prefix = `${viewport.width}x${viewport.height}`;
    try {
      await screenshot(page, `${prefix}-home`);
      await openHelp(page);
      await page.locator('#nickname').fill('วุฒิ');
      assert.ok(await page.locator('#nickname').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), 'Nickname input avoids mobile focus zoom');
      await page.locator('.room-mode-switch').getByRole('button', { name: 'สร้างห้อง', exact: true }).click();
      await selectMode(page, 'tail');
      assert.equal(await page.locator('.settings-choice-trigger').count(), 1, 'Tail exposes only per-turn time');
      await selectMode(page, 'category');
      assert.equal(await page.locator('.settings-choice-trigger').count(), 3);
      await selectMode(page, 'letter');
      await page.locator('.settings-choice-trigger').last().click();
      const settingsDialog = page.getByRole('dialog');
      await settingsDialog.waitFor();
      await settingsDialog.getByRole('button', { name: /60/ }).click();
      assert.match(await page.locator('.settings-choice-trigger').last().innerText(), /60/);
      await screenshot(page, `${prefix}-create`);
      await page.locator('.join-card > .primary-btn, .room-mode-content > .primary-btn').click();
      await page.locator('.lobby-view').waitFor();
      await screenshot(page, `${prefix}-lobby`);
      await page.locator('.lobby-start-btn').click();
      await page.locator('.answer-item').first().waitFor();
      const input = page.locator('.answer-item input').first();
      assert.ok(await input.evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), 'Answer input avoids mobile focus zoom');
      await input.fill('กบ');
      await page.locator('.answer-accepted').first().waitFor();
      await waitAssert(page, () => globalThis.__uiFixture.calls.some(call => call.action === 'draft' && JSON.parse(call.answers).animal === 'กบ'), 'Typed answer autosaves');
      await page.evaluate(() => window.scrollTo(0, 400));
      const sticky = await page.locator('.challenge-banner').first().evaluate(el => ({
        position: getComputedStyle(el).position, top: el.getBoundingClientRect().top,
        expected: parseFloat(getComputedStyle(el).top) || 0
      }));
      assert.equal(sticky.position, 'sticky', 'Round timer stays sticky');
      assert.ok(Math.abs(sticky.top-sticky.expected) <= 1, `${prefix}: sticky banner top ${sticky.top} matches safe area ${sticky.expected}`);
      await page.screenshot({ path: path.join(output, `${prefix}-playing-scrolled.png`) });
      await screenshot(page, `${prefix}-playing`);
      await openHelp(page);
      await page.evaluate(() => globalThis.__uiFixture.setPhase('review'));
      await page.locator('.results-view').waitFor();
      await screenshot(page, `${prefix}-review`);
      await page.evaluate(() => globalThis.__uiFixture.tieFinal());
      await page.locator('.final-view').waitFor();
      assert.equal(await page.locator('.final-player.is-winner').count(), 2, 'Tied leaders both receive winner styling');
      assert.equal(await page.locator('.final-player > [aria-label="อันดับ 1"]').count(), 2, 'Tied leaders share rank one');
      assert.equal(await page.locator('.final-player > [aria-label="อันดับ 3"]').count(), 1, 'Next player ranks third');
      assert.match(await page.locator('.final-view h2').innerText(), /ชนะร่วมกัน/);
      await screenshot(page, `${prefix}-final`);
      await page.locator('.rematch-floating').click();
      assert.equal(await page.locator('.rematch-floating').isDisabled(), true, 'Rematch vote cannot be repeated');
      await leaveRoom(page);
      await page.locator('.public-room-join').first().click();
      await page.locator('.lobby-view').waitFor();
      assert.equal(await page.locator('.lobby-start-btn').count(), 0, 'Guest cannot start room');
      await screenshot(page, `${prefix}-guest-lobby`);
      await page.evaluate(() => globalThis.__uiFixture.changeSettings({ mode: 'category', rounds: 7, categories: 6, seconds: 75 }));
      await page.waitForFunction(() => document.querySelector('.waiting-settings')?.textContent.includes('7 รอบ'));
      await page.evaluate(() => globalThis.__uiFixture.transferOwnership('you'));
      await page.locator('.lobby-start-btn').waitFor();
      assert.match(await page.locator('.game-mode-picker [aria-pressed="true"]').innerText(), /หมวดใหญ่/);
      const transferValues = await page.locator('.settings-choice-trigger').allTextContents();
      assert.match(transferValues[0], /7 รอบ/); assert.match(transferValues[1], /6 คำ/); assert.match(transferValues[2], /75 วินาที/);
      await page.locator('.lobby-start-btn').click();
      await page.locator('.answer-item').first().waitFor();
      const transferStart = await page.evaluate(() => JSON.parse(globalThis.__uiFixture.calls.filter(call => call.action === 'start').at(-1).settings));
      assert.deepEqual(transferStart, { mode: 'category', rounds: 7, categories: 6, seconds: 75 }, 'New owner starts with the latest server settings');
      assert.equal(await page.locator('.answer-item').count(), 6);
      await screenshot(page, `${prefix}-category`);
      await leaveRoom(page);
      await page.locator('.room-mode-switch').getByRole('button', { name: 'สร้างห้อง', exact: true }).click();
      await selectMode(page, 'tail');
      await page.locator('.join-card > .primary-btn, .room-mode-content > .primary-btn').click();
      await page.locator('.lobby-start-btn').waitFor();
      await page.evaluate(() => globalThis.__uiFixture.fillRoom());
      await page.waitForFunction(() => document.querySelector('.lobby-start-btn')?.textContent.includes('8 คน'));
      await page.locator('.lobby-start-btn').click();
      await page.locator('#tail-word').waitFor();
      await page.locator('#tail-word').fill('กบ');
      await page.locator('.tail-answer-form button[type="submit"]').click();
      await waitAssert(page, () => globalThis.__uiFixture.calls.some(call => call.action === 'tail-submit'), 'Tail uses explicit submission');
      assert.equal(await page.locator('#tail-word').isDisabled(), true, 'Next player turn disables current answer field');
      await page.evaluate(() => globalThis.__uiFixture.stressTail());
      await page.waitForFunction(() => document.querySelector('.tail-challenge')?.textContent.includes('การพัฒนาระบบคอมพิวเตอร์'));
      assert.equal(await page.locator('.tail-seat').count(), 8, 'Eight-player circle is rendered');
      const overlaps = await page.locator('.tail-seat').evaluateAll(seats => {
        const bounds = seats.map(seat => seat.getBoundingClientRect());
        return bounds.flatMap((a, index) => bounds.slice(index + 1).flatMap((b, other) =>
          Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1
            ? [`${index}/${index+other+1}`] : []));
      });
      assert.deepEqual(overlaps, [], 'Eight-player seat labels must not overlap');
      await screenshot(page, `${prefix}-tail`);
      assert.deepEqual(errors, [], 'No uncaught browser errors');
      reports.push({ viewport, result: 'passed', checks: ['home', 'help-focus-escape', 'exclusive-modes', 'settings', 'owner-lobby', 'autosave', 'sticky-round', 'review', 'final-vote', 'guest-join', 'tail-submit', 'host-transfer-settings', 'shared-winner-ranks', 'eight-player-tail', 'no-overflow'] });
    } catch (error) {
      await page.screenshot({ path: path.join(output, `${prefix}-failure.png`), fullPage: true });
      await writeFile(path.join(output, `${prefix}-failure.html`), await page.content());
      reports.push({ viewport, result: 'failed', error: error.message, browserErrors: errors });
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await writeFile(path.join(output, 'report.json'), JSON.stringify({ backend: 'isolated browser fixture; live AWS not tested', reports }, null, 2));
  await browser?.close();
  await server.close();
}
console.log(JSON.stringify({ result: 'passed', output, reports }, null, 2));
