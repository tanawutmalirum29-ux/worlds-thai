/**
 * Home must fit the usable viewport without hiding or scrolling its controls.
 * Uses the real local game reducer; AWS transport and the keyboard height are
 * simulated. This is not a physical iOS/Android keyboard certification.
 */
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';
import { GameFixture, createBrowserHarness, waitUntil } from './browser-game-fixture.mjs';
import { GAME_MODES, GAME_MODE_CONTENT } from '../src/game-content.ts';

const harness = await createBrowserHarness('home');
const reports = [];
const viewports = [
  { width: 320, height: 568 }, { width: 360, height: 640 },
  { width: 390, height: 844 }, { width: 820, height: 1180 },
  { width: 1440, height: 900 }, { width: 568, height: 320 },
  { width: 844, height: 390 },
].filter(size => !process.env.KHAMWAI_HOME_SIZES || process.env.KHAMWAI_HOME_SIZES.split(',').includes(`${size.width}x${size.height}`));
assert.ok(viewports.length, 'Optional KHAMWAI_HOME_SIZES must match a supported viewport');

const createButton = page => page.getByRole('button', { name: /^สร้างห้อง แล้วชวนเพื่อน/ });
const tab = (page, mode) => page.locator('.room-mode-switch').getByRole('button', {
  name: mode === 'create' ? 'สร้างห้อง' : 'เข้าร่วมห้อง', exact: true,
});
async function nextPaint(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

/** Full containment and hit tests catch overflow:hidden disguising a broken UI. */
async function assertFits(page, label, { dialog = false, keyboard = false } = {}) {
  await nextPaint(page);
  const geometry = await page.evaluate(({ dialog, keyboard }) => {
    const visual = window.visualViewport;
    const view = {
      left: visual?.offsetLeft || 0, top: visual?.offsetTop || 0,
      width: visual?.width || innerWidth, height: visual?.height || innerHeight,
    };
    const right = view.left + view.width, bottom = view.top + view.height;
    const root = dialog ? document.querySelector('[role="dialog"]') : document.querySelector('.home-shell');
    if (!root) return { issues: ['Expected home or dialog surface is missing'], view };
    const issues = [];
    const visible = element => {
      const style = getComputedStyle(element), rect = element.getBoundingClientRect();
      return element.getClientRects().length && style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
    };
    const controls = [...root.querySelectorAll('button,input,select,textarea,a[href],[role="button"]')].filter(visible);
    const nameOf = element => element.getAttribute('aria-label') || element.id || element.textContent.trim().replace(/\s+/g, ' ').slice(0, 90);
    const messages = [...root.querySelectorAll('[role="alert"],[role="status"],[aria-live]')].filter(element => visible(element) && element.textContent.trim());
    for (const element of new Set([...controls, ...messages])) {
      const name = nameOf(element), rect = element.getBoundingClientRect();
      if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName) && (rect.width < 43 || rect.height < 43)) issues.push(`${name}: touch target is smaller than 44px`);
      if (rect.left < view.left - 1 || rect.top < view.top - 1 || rect.right > right + 1 || rect.bottom > bottom + 1) {
        issues.push(`${name}: outside usable viewport ${JSON.stringify({ x: rect.x, y: rect.y, width: rect.width, height: rect.height })}`);
      }
      let ancestor = element.parentElement;
      while (ancestor && ancestor !== document.documentElement) {
        const style = getComputedStyle(ancestor), box = ancestor.getBoundingClientRect();
        if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowX) && (rect.left < box.left - 1 || rect.right > box.right + 1)) {
          issues.push(`${name}: horizontally clipped by ${ancestor.className}`);
        }
        if (['hidden', 'clip', 'auto', 'scroll'].includes(style.overflowY) && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)) {
          issues.push(`${name}: vertically clipped by ${ancestor.className}`);
        }
        ancestor = ancestor.parentElement;
      }
      if (controls.includes(element) && rect.left >= view.left && rect.top >= view.top && rect.right <= right && rect.bottom <= bottom && getComputedStyle(element).pointerEvents !== 'none') {
        const points = [[rect.x + rect.width / 2, rect.y + rect.height / 2]];
        if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(element.tagName)) points.push(
          [rect.left + 5, rect.top + 5], [rect.right - 5, rect.top + 5],
          [rect.left + 5, rect.bottom - 5], [rect.right - 5, rect.bottom - 5]);
        for (const [x, y] of points) {
          const hit = document.elementFromPoint(x, y);
          if (hit !== element && !element.contains(hit)) issues.push(`${name}: covered at (${Math.round(x)},${Math.round(y)}) by ${hit?.tagName}.${hit?.className}`);
        }
      }
      if (element.tagName === 'INPUT' && parseFloat(getComputedStyle(element).fontSize) < 16) issues.push(`${name}: input font risks mobile focus zoom`);
    }
    if (!dialog) {
      if (document.documentElement.scrollWidth > innerWidth + 1) issues.push(`Page can scroll horizontally by ${document.documentElement.scrollWidth - innerWidth}px`);
      if (document.documentElement.scrollHeight > innerHeight + 1) issues.push(`Page can scroll vertically by ${document.documentElement.scrollHeight - innerHeight}px`);
      for (const element of [root, ...root.querySelectorAll('*')].filter(visible)) {
        const style = getComputedStyle(element);
        if (['auto', 'scroll'].includes(style.overflowY) && element.scrollHeight > element.clientHeight + 1) issues.push(`Nested vertical scrolling in ${element.className}`);
        if (['auto', 'scroll'].includes(style.overflowX) && element.scrollWidth > element.clientWidth + 1) issues.push(`Nested horizontal scrolling in ${element.className}`);
      }
      const nickname = document.querySelector('#nickname');
      if (!nickname || !visible(nickname)) issues.push('Nickname is missing or hidden');
      if (!keyboard) {
        const tabs = [...document.querySelectorAll('.room-mode-switch button')];
        if (tabs.length !== 2 || tabs.some(element => !visible(element))) issues.push('Create/join tabs must both remain visible');
        const create = tabs.find(element => element.textContent.trim() === 'สร้างห้อง')?.getAttribute('aria-pressed') === 'true';
        if (create) {
          const trigger = document.querySelector('.home-mode-trigger');
          if (!trigger || !visible(trigger)) issues.push('Create mode selector is missing or hidden');
          const primary = controls.find(element => element.textContent.includes('สร้างห้อง แล้วชวนเพื่อน'));
          if (!primary) issues.push('Create primary action is missing or hidden');
        }
      }
    }
    return { view, controls: controls.map(nameOf), issues };
  }, { dialog, keyboard });
  assert.deepEqual(geometry.issues, [], `${label}: ${JSON.stringify(geometry, null, 2)}`);
  if (!dialog) {
    await page.evaluate(() => window.scrollTo(9999, 9999));
    await nextPaint(page);
    assert.deepEqual(await page.evaluate(() => ({ x: scrollX, y: scrollY })), { x: 0, y: 0 }, `${label}: home must have no actual page scroll range`);
  }
  return geometry;
}

async function fillNickname(page, value) {
  await page.locator('#nickname').fill(value);
  await nextPaint(page);
  const done = page.getByRole('button', { name: 'เรียบร้อย', exact: true });
  if (await done.isVisible()) await done.click();
  else await page.locator('#nickname').blur();
  await nextPaint(page);
}
async function chooseMode(page, mode, label) {
  const trigger = page.locator('.home-mode-trigger');
  await trigger.click();
  const dialog = page.locator('.home-mode-dialog');
  await dialog.waitFor();
  const picker = dialog.getByRole('group', { name: 'เลือกโหมดเกม', exact: true });
  assert.equal(await picker.getByRole('button').count(), 8);
  assert.equal(await picker.locator('[aria-pressed="true"]').count(), 1);
  await assertFits(page, `${label}-mode-dialog`, { dialog: true });
  await picker.getByRole('button', { name: new RegExp(GAME_MODE_CONTENT[mode].label) }).click();
  await dialog.waitFor({ state: 'detached' });
  assert.match(await trigger.getAttribute('aria-label'), new RegExp(GAME_MODE_CONTENT[mode].label));
  assert.equal(await trigger.evaluate(element => element === document.activeElement), true, 'Choosing a mode returns keyboard focus to its trigger');
}
async function setChoice(page, field, number, label) {
  const trigger = page.getByRole('button', { name: new RegExp(`^เลือก${field} `) });
  let focusTarget = trigger;
  if (!await trigger.isVisible()) {
    focusTarget = page.locator('.home-settings-shortcut');
    await focusTarget.click();
    await page.locator('.home-rules-dialog').waitFor();
    await assertFits(page, `${label}-rules-dialog`, { dialog: true });
  }
  await trigger.click();
  await assertFits(page, `${label}-${field}-dialog`, { dialog: true });
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${number} `) }).click();
  assert.equal(await focusTarget.evaluate(element => element === document.activeElement), true);
}
async function leaveToHome(page, label) {
  await page.locator('.exit-btn').click();
  await page.locator('.popup-danger').click();
  await page.locator('.home-shell').waitFor();
  await page.locator('#nickname').waitFor();
  await assertFits(page, `${label}-returned-home`);
}
async function verifyGameScroll(page, fixture, label) {
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains('home-active')), false, 'Entering lobby releases the home document lock');
  const lobbyScrollable = await page.evaluate(() => document.documentElement.scrollHeight > innerHeight);
  if (lobbyScrollable) {
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.mouse.move(150, 250);
    await page.mouse.wheel(0, 400);
    await waitUntil(() => page.evaluate(() => scrollY > 0), 'Lobby tutorial remains reachable through normal scrolling');
  }
  fixture.perform('peer', 'join', undefined, undefined, 'เพื่อน');
  fixture.readyPeer('peer');
  await harness.refresh(page);
  await page.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  const start = page.getByRole('button', { name: 'เริ่มเกม 2 คน', exact: true });
  await waitUntil(() => start.isEnabled(), 'Start follows normal ready quorum');
  await start.click();
  await page.locator('.answer-list').waitFor();
  assert.equal(await page.locator('.home-shell').count(), 0, 'Home sizing does not leak into gameplay');
  assert.equal(await page.locator('.answer-item').count(), 8);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.mouse.move(150, 250);
  await page.mouse.wheel(0, 450);
  await waitUntil(() => page.evaluate(() => scrollY > 0), 'Gameplay accepts genuine scroll input');
  assert.ok(await page.evaluate(() => scrollY > 0 && document.documentElement.scrollHeight > innerHeight), `${label}: long gameplay remains scrollable`);
  await harness.capture(page, `${label}-game-scroll`, true);
}
function seedRooms(fixture) {
  const ids = [];
  for (let index = 0; index < 30; index++) {
    const room = fixture.perform(`owner-${index}`, 'create', undefined,
      { mode: GAME_MODES[index % GAME_MODES.length], rounds: 3, categories: 6, seconds: 45 }, `เพื่อนร่วมวง${String(index + 1).padStart(2, '0')}`);
    ids.push(room.roomId);
  }
  return ids;
}
async function refreshRooms(page) {
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
}
async function walkRooms(page, label) {
  const next = page.getByRole('button', { name: 'ห้องถัดไป', exact: true });
  const previous = page.getByRole('button', { name: 'ห้องก่อนหน้า', exact: true });
  await next.waitFor();
  const seen = new Set();
  let pages = 0;
  const names = () => page.locator('.public-room-join').evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label')));
  while (true) {
    const current = await names();
    assert.ok(current.length > 0 && current.length < 30, 'The room list must paginate');
    current.forEach(name => seen.add(name));
    await assertFits(page, `${label}-room-page-${++pages}`);
    if (await next.isDisabled()) break;
    assert.ok(pages < 31, 'Pagination must reach its end');
    await next.click();
    await waitUntil(async () => JSON.stringify(await names()) !== JSON.stringify(current), 'Next page changes the displayed rooms');
  }
  assert.equal(seen.size, 30, 'All thirty rooms are reachable without scrolling');
  assert.equal(await previous.isDisabled(), false);
  const last = await names();
  await previous.click();
  await waitUntil(async () => JSON.stringify(await names()) !== JSON.stringify(last), 'Previous page returns to earlier rooms');
  await assertFits(page, `${label}-previous-room-page`);
  return { rooms: seen.size, pages };
}
async function keyboardProxy(page, viewport, label) {
  if (![320, 390, 568].includes(viewport.width)) return undefined;
  const nickname = await page.locator('#nickname').inputValue();
  const mode = await page.locator('.home-mode-trigger').count() ? await page.locator('.home-mode-trigger').getAttribute('aria-label') : null;
  const pagination = await page.locator('.home-room-pagination > span').count() ? await page.locator('.home-room-pagination > span').innerText() : null;
  const probes = viewport.width === 568
    ? [{ type: 'visual-only', height: 160, offsetTop: 0 }]
    : [{ type: 'layout-resize', height: viewport.width === 320 ? 360 : 400, offsetTop: 0 },
      { type: 'visual-only', height: viewport.width === 320 ? 300 : 500, offsetTop: 24 }];
  for (const probe of probes) {
    await page.locator('#nickname').focus();
    if (probe.type === 'layout-resize') await page.setViewportSize({ width: viewport.width, height: probe.height });
    else {
      await page.evaluate(({ height, offsetTop }) => {
        Object.defineProperty(window.visualViewport, 'height', { configurable: true, value: height });
        Object.defineProperty(window.visualViewport, 'offsetTop', { configurable: true, value: offsetTop });
        window.visualViewport.dispatchEvent(new Event('resize'));
        window.visualViewport.dispatchEvent(new Event('scroll'));
      }, probe);
      assert.equal(await page.evaluate(() => innerHeight), viewport.height, 'Visual-only keyboard probe keeps the layout viewport unchanged');
    }
    await page.locator('.home-keyboard-open').waitFor();
    const done = page.getByRole('button', { name: 'เรียบร้อย', exact: true });
    await done.waitFor();
    await assertFits(page, `${label}-keyboard-${probe.type}`, { keyboard: true });
    await harness.capture(page, `${label}-keyboard-${probe.type}`, true);
    await done.click();
    if (probe.type === 'layout-resize') await page.setViewportSize(viewport);
    else await page.evaluate(() => {
      delete window.visualViewport.height;
      delete window.visualViewport.offsetTop;
      window.visualViewport.dispatchEvent(new Event('resize'));
      window.visualViewport.dispatchEvent(new Event('scroll'));
    });
    await page.locator('.home-keyboard-open').waitFor({ state: 'detached' });
    await assertFits(page, `${label}-keyboard-${probe.type}-dismissed`);
    assert.equal(await page.locator('#nickname').evaluate(element => element === document.activeElement), false);
    assert.equal(await page.locator('#nickname').inputValue(), nickname, 'Keyboard dismissal preserves the typed nickname');
    if (mode) assert.equal(await page.locator('.home-mode-trigger').getAttribute('aria-label'), mode, 'Keyboard dismissal preserves the mode');
    if (pagination) {
      const restoredPage = await page.locator('.home-room-pagination > span').innerText();
      await waitUntil(() => page.locator('.home-room-pagination > span').innerText().then(value => value === pagination), `Keyboard dismissal restores the same directory page: before=${pagination}; after=${restoredPage}`);
    }
  }
  return probes.map(probe => ({ ...probe, simulated: true }));
}

async function savedRoomRecovery(page, fixture, label) {
  const room = fixture.perform('returning-host', 'create', undefined, { mode: 'bingo', rounds: 3, categories: 6, seconds: 45 }, 'เพื่อนที่รอ');
  const joined = fixture.request('player', 'gameAction', { action: 'join', roomId: room.roomId, name: 'วุฒิ' });
  assert.ok(!joined.errors);
  await page.evaluate(({ roomId }) => {
    localStorage.setItem('khamwai-active-room', roomId);
    localStorage.setItem('khamwai-name', 'วุฒิ');
  }, room);
  fixture.delays.join = 2000;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#nickname').waitFor();
  await tab(page, 'create').click();
  await page.locator('.home-mode-trigger').click();
  await page.locator('.home-mode-dialog').waitFor();
  await page.locator('.lobby-view').waitFor();
  fixture.delays.join = 0;
  assert.equal(await page.getByRole('dialog').count(), 0, 'Delayed saved-room restoration closes obsolete home dialogs');
  await leaveToHome(page, `${label}-saved-room`);
}

async function initialConnectionError(viewport, label) {
  if (![320, 568].includes(viewport.width)) return;
  const offline = new GameFixture();
  offline.configurationFailure = true;
  const page = await harness.page(offline, 'offline', viewport);
  await page.getByRole('button', { name: 'ลองเชื่อมต่อใหม่', exact: true }).waitFor();
  await assertFits(page, `${label}-initial-connection-error-join`);
  await tab(page, 'create').click();
  await assertFits(page, `${label}-initial-connection-error-create`);
  assert.equal(await createButton(page).isDisabled(), true, 'Disconnected create action stays disabled and visible');
  await harness.capture(page, `${label}-initial-connection-error-create`, true);
}

try {
  for (const viewport of viewports) {
    const label = `${viewport.width}x${viewport.height}`;
    const fixture = new GameFixture();
    const page = await harness.page(fixture, 'player', viewport);
    const created = [];
    try {
      await page.locator('.empty-rooms').waitFor();
      await assertFits(page, `${label}-empty-join`);
      await harness.capture(page, `${label}-empty-join`, true);
      await tab(page, 'create').click();
      await createButton(page).click();
      await page.getByRole('alert').filter({ hasText: /ชื่อเล่น/ }).waitFor();
      await nextPaint(page);
      if (await page.locator('.home-keyboard-open').count()) {
        await assertFits(page, `${label}-blank-name-keyboard`, { keyboard: true });
        await page.getByRole('button', { name: 'เรียบร้อย', exact: true }).click();
      }
      await assertFits(page, `${label}-empty-name-error`);
      await fillNickname(page, 'วี');
      assert.equal(await page.locator('#nickname').getAttribute('aria-invalid'), 'true');
      assert.equal(await createButton(page).isDisabled(), true);
      await assertFits(page, `${label}-invalid-name-error`);
      await fillNickname(page, 'วุฒิ');

      for (const mode of GAME_MODES) {
        await tab(page, 'create').click();
        await chooseMode(page, mode, `${label}-${mode}`);
        if (mode === 'letter') {
          await setChoice(page, 'จำนวนรอบ', 1, label);
          await setChoice(page, 'หมวดต่อรอบ', 8, label);
          await setChoice(page, 'เวลาตอบ', 120, label);
          fixture.failures.create = 1;
          await createButton(page).click();
          await page.getByRole('alert').filter({ hasText: 'การเชื่อมต่อทดสอบขัดข้อง' }).waitFor();
          await assertFits(page, `${label}-create-error`);
        }
        await assertFits(page, `${label}-create-${mode}`);
        await harness.capture(page, `${label}-create-${mode}`, true);
        await createButton(page).click();
        await page.locator('.lobby-view').waitFor();
        assert.equal(fixture.latest().settings.mode, mode, 'Creation uses the selected game mode');
        created.push(mode);
        if (mode === 'letter' && [320, 1440].includes(viewport.width)) await verifyGameScroll(page, fixture, label);
        await leaveToHome(page, label);
      }

      await tab(page, 'create').click();
      const createKeyboard = await keyboardProxy(page, viewport, `${label}-create`);
      await tab(page, 'join').click();
      const seededRooms = seedRooms(fixture);
      await refreshRooms(page);
      await page.locator('.public-room-join').first().waitFor();
      const pagination = await walkRooms(page, label);
      await harness.capture(page, `${label}-thirty-rooms`, true);
      fixture.failures.listRooms = 1;
      await refreshRooms(page);
      await waitUntil(() => page.locator('.home-room-pagination').innerText().then(text => text.includes('กำลังเชื่อมต่อใหม่')), 'Room listing reports a failed read');
      await assertFits(page, `${label}-room-list-error`);
      await refreshRooms(page);
      await waitUntil(() => page.locator('.home-room-pagination').innerText().then(text => !text.includes('กำลังเชื่อมต่อใหม่')), 'Room listing recovers after a successful read');
      const keyboard = await keyboardProxy(page, viewport, `${label}-join`);
      const targetName = await page.locator('.public-room-join').first().getAttribute('aria-label');
      const expectedRoom = [...fixture.rooms.values()].find(room => targetName === `เข้าร่วมห้องของ ${room.players.find(player => player.id === room.ownerId)?.name}`);
      assert.ok(expectedRoom, 'Visible room resolves to a stable server room ID');
      fixture.failures.join = 1;
      await page.locator('.public-room-join').first().click();
      await page.getByRole('alert').filter({ hasText: 'การเชื่อมต่อทดสอบขัดข้อง' }).waitFor();
      await assertFits(page, `${label}-join-error`);
      await page.locator('.public-room-join').first().click();
      await page.locator('.lobby-view').waitFor();
      assert.ok(fixture.rooms.get(expectedRoom.id).players.some(player => player.id === 'player'), 'Join enters the exact room selected from the paginated list');
      assert.equal(await page.locator('.home-shell').count(), 0, 'Joining an existing room leaves the compact home layout');
      await leaveToHome(page, label);
      await walkRooms(page, `${label}-before-directory-shrink`);
      for (const roomId of seededRooms.slice(1)) {
        const room = fixture.rooms.get(roomId);
        const result = fixture.request(room.ownerId, 'gameAction', { action: 'leave', roomId });
        assert.ok(!result.errors);
      }
      await refreshRooms(page);
      await waitUntil(() => page.locator('.public-room-join').count().then(count => count === 1), 'Directory clamps a late page when rooms disappear');
      await assertFits(page, `${label}-directory-shrunk`);
      assert.equal(await page.getByRole('button', { name: 'ห้องก่อนหน้า', exact: true }).isDisabled(), true);
      assert.equal(await page.getByRole('button', { name: 'ห้องถัดไป', exact: true }).isDisabled(), true);
      const lastRoom = fixture.rooms.get(seededRooms[0]);
      assert.ok(!fixture.request(lastRoom.ownerId, 'gameAction', { action: 'leave', roomId: lastRoom.id }).errors);
      await refreshRooms(page);
      await page.locator('.empty-rooms').waitFor();
      await assertFits(page, `${label}-directory-became-empty`);
      if (viewport.width === 390) await savedRoomRecovery(page, fixture, label);
      await initialConnectionError(viewport, label);
      assert.deepEqual(harness.errors, []);
      reports.push({ viewport, result: 'passed', modesCreated: created, pagination, keyboard, createKeyboard,
        checks: ['actual-page-scroll-range-zero', 'critical-control-bounds', 'no-clipped-or-covered-controls', 'all-eight-mode-choices', 'settings-dialogs', 'nickname-and-api-errors', 'create-and-join-to-lobby', 'thirty-room-pagination'] });
      console.log(`${label}: home viewport passed`);
    } catch (error) {
      await page.screenshot({ path: path.join(harness.output, `${label}-failure.png`), fullPage: true });
      await writeFile(path.join(harness.output, `${label}-failure.html`), await page.content());
      reports.push({ viewport, result: 'failed', modesCreated: created, error: error.message });
      throw error;
    } finally { await harness.closePages(); }
  }
} finally {
  await harness.report({ reports, browserErrors: harness.errors });
  await harness.close();
}
console.log('Home viewport browser checks passed');
