/**
 * Actual browser interactions against the real local game reducer.
 * Run: node --experimental-strip-types tests/ui-browser-smoke.mjs
 * Requires Playwright + Chromium. Optional KHAMWAI_CHROMIUM and KHAMWAI_QA_OUTPUT.
 * AWS transport is mocked; AWS infrastructure, IAM and real devices are not tested.
 */
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { GameFixture, createBrowserHarness, assertNoOverflow, waitUntil } from './browser-game-fixture.mjs';
import { validRoundAnswer, tailWordStatus } from '../amplify/functions/game/logic.ts';
import { WORD_BANK } from '../amplify/functions/game/dictionary.ts';
import { TAIL_EXTRA_WORDS } from '../amplify/functions/game/tail-extra-words.ts';
import { partyWordPool, checkPartyAnswer } from '../amplify/functions/game/party-modes.ts';
import { GAME_MODE_CONTENT, GAME_MODES } from '../src/game-content.ts';

const viewports = [{ width: 320, height: 740 }, { width: 390, height: 844 }, { width: 1440, height: 1000 }]
  .filter(viewport => !process.env.KHAMWAI_QA_WIDTHS || process.env.KHAMWAI_QA_WIDTHS.split(',').includes(String(viewport.width)));
const modeOrder = ['letter', 'category', 'bingo', 'forbidden', 'detective', 'matching', 'challenge', 'tail']
  .filter(mode => !process.env.KHAMWAI_QA_MODES || process.env.KHAMWAI_QA_MODES.split(',').includes(mode));
assert.ok(viewports.length && modeOrder.length, 'Optional QA filters must match a supported viewport and mode');
const reports = [];
const harness = await createBrowserHarness();

async function chooseMode(page, mode) {
  const homeTrigger = page.locator('.home-mode-trigger');
  if (await homeTrigger.isVisible()) await homeTrigger.click();
  const picker = page.getByRole('group', { name: 'เลือกโหมดเกม', exact: true });
  await picker.getByRole('button', { name: new RegExp(GAME_MODE_CONTENT[mode].label) }).click();
  if (await homeTrigger.isVisible()) {
    await page.locator('.home-mode-dialog').waitFor({ state: 'detached' });
    assert.match(await homeTrigger.getAttribute('aria-label'), new RegExp(GAME_MODE_CONTENT[mode].label));
  } else {
    assert.equal(await picker.locator('[aria-pressed="true"]').count(), 1, 'Only one selected game mode');
  }
}
async function setting(page, label, number) {
  await page.getByRole('button', { name: new RegExp(`^เลือก${label} `) }).click();
  await page.getByRole('dialog').getByRole('button', { name: new RegExp(`^${number} `) }).click();
}
async function settingsOpen(page, open = true) {
  const details = page.locator('.lobby-room-settings');
  const isOpen = await details.evaluate(element => element.open);
  if (isOpen !== open) await details.locator('summary').click();
}
async function helpAllModes(page, prefix) {
  await page.getByRole('button', { name: 'วิธีเล่น', exact: false }).first().click();
  const dialog = page.locator('.help-modal');
  await dialog.waitFor();
  assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true);
  const picker = dialog.getByRole('group', { name: 'ดูวิธีเล่นแต่ละโหมด', exact: true });
  assert.equal(await picker.getByRole('button').count(), 8);
  for (const mode of GAME_MODES) {
    await picker.getByRole('button', { name: new RegExp(GAME_MODE_CONTENT[mode].label) }).click();
    const guide = dialog.locator(`.game-tutorial[data-mode="${mode}"]`);
    await guide.waitFor();
    assert.equal(await guide.locator('.tutorial-steps > li').count(), 3, `${mode} has three clear tutorial steps`);
    assert.equal(await guide.locator('.mode-illustration[role="img"]').count(), 1);
    const geometry = await dialog.evaluate(element => ({ content: element.scrollWidth, viewport: element.clientWidth }));
    assert.ok(geometry.content <= geometry.viewport + 1, `${mode}: help does not overflow horizontally`);
  }
  await harness.capture(page, `${prefix}-help-all-modes`, true);
  await dialog.locator('button:visible').last().focus();
  await page.keyboard.press('Tab');
  assert.equal(await dialog.evaluate(element => element.contains(document.activeElement)), true, 'Help traps keyboard focus');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'detached' });
  assert.match(await page.locator(':focus').innerText(), /วิธีเล่น/);
}
async function readinessReset(fixture, host, guest) {
  await host.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await guest.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await waitUntil(() => fixture.project(fixture.latest(), 'host').readyPlayerIds.length === 2, 'Both players ready');
  const original = fixture.project(fixture.latest(), 'host');
  await settingsOpen(host);
  fixture.delays.settings = 350;
  await setting(host, 'เวลาตอบ', 90);
  assert.equal(await host.locator('.lobby-start-btn').isDisabled(), true, 'Pending setting save blocks readiness and start');
  await waitUntil(() => fixture.latest().settings.seconds === 90, 'Changed time saved');
  fixture.delays.settings = 0;
  assert.deepEqual(fixture.project(fixture.latest(), 'host').readyPlayerIds, [], 'Rule changes reset every acknowledgement');
  await harness.refresh(host, guest);
  await setting(host, 'เวลาตอบ', 120);
  await waitUntil(() => fixture.latest().settings.seconds === 120, 'Original time restored');
  const stale = fixture.request('guest', 'gameAction', { action: 'ready', roomId: fixture.latest().id,
    answers: JSON.stringify({ __tutorial: original.tutorialKey }), settings: JSON.stringify(original.settings) });
  assert.ok(stale.errors, 'Old acknowledgement is rejected after settings A→B→A');
  assert.deepEqual(fixture.project(fixture.latest(), 'guest').readyPlayerIds, []);
  await harness.refresh(host, guest);
  await settingsOpen(host, false);
}
async function begin(fixture, host, guest, mode, prefix) {
  if (mode === 'tail') {
    for (let index = 2; index < 8; index++) {
      fixture.perform(`peer-${index}`, 'join', undefined, undefined, `นักคิดคำศัพท์คนที่${index+1}`);
      fixture.readyPeer(`peer-${index}`);
    }
    await harness.refresh(host, guest);
  }
  await host.locator(`.lobby-view .game-tutorial[data-mode="${mode}"]`).waitFor();
  await guest.locator(`.lobby-view .game-tutorial[data-mode="${mode}"]`).waitFor();
  await harness.capture(host, `${prefix}-${mode}-tutorial`);
  await assertNoOverflow(guest, `${prefix}-${mode}-guest-tutorial`);
  const snapshot = fixture.project(fixture.latest(), 'host');
  const denied = fixture.request('host', 'gameAction', { action: 'start', roomId: fixture.latest().id,
    settings: JSON.stringify(snapshot.settings) });
  assert.ok(denied.errors, 'Server rejects start before everyone acknowledges the rules');
  assert.equal(fixture.latest().phase, 'lobby');
  await host.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  const start = host.getByRole('button', { name: /^เริ่มเกม \d+ คน$/ });
  await start.waitFor();
  assert.equal(await start.isDisabled(), true, 'Owner waits for the other player');
  await guest.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await harness.refresh(host, guest);
  await waitUntil(() => start.isEnabled(), 'Start enables after the real ready quorum');
  await start.click();
  await waitUntil(() => fixture.latest().phase === 'playing', `${mode} starts`);
  await harness.refresh(host, guest);
  await host.locator(mode === 'tail' ? '.tail-mode' : mode === 'letter' || mode === 'category' ? '.answer-list' : `section.party-play.party-${mode}`).waitFor();
  if (mode === 'challenge') {
    await harness.capture(host, `${prefix}-challenge-targets`);
    assert.equal(await host.locator('.party-play').evaluate(element => getComputedStyle(element).position), 'static', 'The game surface must not inherit its sticky banner styles');
  }
}
function solve(party, selectedSlots = party.slots) {
  const answers = {};
  for (const slot of selectedSlots) {
    const word = partyWordPool(slot.category).find(value => checkPartyAnswer(party, slot.id, value, answers).status === 'accepted');
    assert.ok(word, `Generated ${party.mode}/${slot.category}/${slot.letter || '*'} has an answer`);
    answers[slot.id] = word;
  }
  return answers;
}
async function typeParty(page, fixture, viewer, answers) {
  for (const [slot, word] of Object.entries(answers)) {
    if (fixture.latest().party.mode === 'bingo') await page.locator(`[data-bingo-slot="${slot}"]`).click();
    const input = page.locator(`input[data-party-slot="${slot}"]`);
    await input.fill(word);
    assert.equal(await input.getAttribute('aria-invalid'), 'false');
    assert.ok(await input.evaluate(element => parseFloat(getComputedStyle(element).fontSize) >= 16), 'Party inputs avoid mobile focus zoom');
  }
  await waitUntil(() => Object.entries(answers).every(([slot, value]) => fixture.latest().submissions[viewer]?.[slot] === value), 'Latest party answers reach reducer');
}
async function classic(fixture, host, prefix) {
  const match = fixture.latest();
  const slot = match.categories[0];
  const category = match.topicCategory || slot;
  const word = partyWordPool(category).find(candidate => validRoundAnswer(candidate, match.letter, slot, match.topicCategory));
  assert.ok(word);
  await host.locator('.answer-item input').first().fill(word);
  await host.locator('.answer-accepted').first().waitFor();
  await waitUntil(() => fixture.latest().submissions.host?.[slot] === word, 'Classic autosave reaches real reducer');
  await host.evaluate(() => window.scrollTo(0, 400));
  const geometry = await host.locator('.challenge-banner').evaluate(element => ({ top: element.getBoundingClientRect().top, expected: parseFloat(getComputedStyle(element).top) || 0 }));
  assert.ok(Math.abs(geometry.top-geometry.expected) <= 1, 'Classic banner sticks to actual safe-area top');
  await harness.capture(host, `${prefix}-classic-scrolled`, true);
  return { host: 2, guest: 0 };
}
async function bingo(fixture, host, guest) {
  const party = fixture.latest().party;
  const answers = solve(party, [0, 1, 2, 4, 8].map(index => party.slots[index]));
  await typeParty(host, fixture, 'host', answers);
  await host.locator('[data-bingo-slot="b3"]').click();
  assert.equal(await host.locator('#bingo-answer').isDisabled(), true, 'A sixth bingo cell cannot be filled');
  const excess = { ...answers, b3: solve(party, [party.slots[3]]).b3, __round: String(fixture.latest().round) };
  const denied = fixture.request('host', 'gameAction', { action: 'party-draft', roomId: fixture.latest().id, answers: JSON.stringify(excess) });
  assert.ok(denied.errors, 'Reducer independently enforces the five-answer limit');
  assert.equal(Object.values(fixture.latest().submissions.host).filter(Boolean).length, 5);
  assert.deepEqual(fixture.project(fixture.latest(), 'guest').party.myAnswers, {}, 'Opponent cannot read the filled bingo words');
  await host.reload({ waitUntil: 'networkidle' });
  await host.locator('.bingo-board').waitFor();
  assert.equal(await host.locator('.bingo-cell.is-correct').count(), 5, 'Rejoining restores only the authenticated player drafts');
  await harness.refresh(guest);
  return { host: 16, guest: 0 };
}
async function forbidden(fixture, host) {
  const party = fixture.latest().party;
  const invalid = partyWordPool(party.slots[0].category).find(word => word.includes(party.forbiddenLetter));
  assert.ok(invalid, 'Generated forbidden round has a visible counterexample');
  const first = host.locator('input[data-party-slot="w0"]');
  await first.fill(invalid);
  assert.equal(await first.getAttribute('aria-invalid'), 'true', 'Forbidden character is immediately explained');
  const answers = solve(party);
  await typeParty(host, fixture, 'host', answers);
  return { host: 6, guest: 0 };
}
async function matching(fixture, host, guest) {
  const answers = solve(fixture.latest().party);
  await typeParty(host, fixture, 'host', answers);
  assert.deepEqual(fixture.project(fixture.latest(), 'guest').party.myAnswers, {}, 'Matching does not reveal the peer answer before choosing');
  await typeParty(guest, fixture, 'guest', answers);
  return { host: 1, guest: 1 };
}
async function challenge(fixture, host) {
  assert.equal(await host.locator('input[data-party-slot]').count(), 0, 'Word entry waits for a target');
  await host.getByRole('button', { name: 'เลือกเป้าหมาย 3 คำ', exact: true }).click();
  await waitUntil(() => fixture.latest().party.targets.host === 3, 'Target selected on server');
  await waitUntil(() => host.locator('input[data-party-slot]').count().then(count => count === 3), 'Target selection shows exactly three answer inputs');
  assert.equal(await host.getByRole('button', { name: 'เลือกเป้าหมาย 5 คำ', exact: true }).count(), 0, 'Chosen target is no longer editable');
  const denied = fixture.request('host', 'gameAction', { action: 'challenge-target', roomId: fixture.latest().id,
    answers: JSON.stringify({ __round: String(fixture.latest().round), target: '7' }) });
  assert.ok(denied.errors, 'Reducer locks the target even before any words are entered');
  await typeParty(host, fixture, 'host', solve(fixture.latest().party, fixture.latest().party.slots.slice(0, 3)));
  return { host: 5, guest: 0 };
}
async function detective(fixture, host, guest, prefix) {
  const room = fixture.latest();
  const secret = room.party.detective.secret;
  assert.equal(room.party.detective.clueGiverId, 'host');
  await host.locator('.detective-secret').waitFor();
  assert.equal(await guest.locator('.detective-secret').count(), 0);
  assert.equal(fixture.project(room, 'guest').party.detective.secret, undefined);
  assert.equal(fixture.project(room, 'outsider').party.detective.secret, undefined);
  const received = fixture.responses.filter(response => response.viewer === 'guest')
    .map(response => response.result.data?.snapshot ?? response.result.data)
    .filter(data => data?.phase === 'playing' && data?.party?.mode === 'detective');
  assert.ok(received.length > 0);
  assert.ok(received.every(data => !Object.hasOwn(data.party.detective, 'secret')), 'Actual guest transport responses never include secret property while playing');
  assert.ok(received.every(data => !JSON.stringify(data).includes(secret)), 'The unrevealed answer cannot leak under a different transport field');
  assert.equal(await guest.locator('#detective-input').isDisabled(), true, 'Guesser waits for a published clue');
  const clue = ['ลองนึกถึงสิ่งที่คุณคุ้นเคย', 'เป็นเรื่องที่พบได้ในชีวิตประจำวัน', 'ใช้ความคิดแล้วลองทายกันดู'].find(text => !text.includes(secret));
  await host.getByRole('textbox', { name: 'คำใบ้ให้เพื่อน' }).fill(clue);
  await host.getByRole('button', { name: 'ส่งคำใบ้', exact: true }).click();
  await waitUntil(() => fixture.latest().party.detective.clues.length === 1, 'Clue saved');
  await harness.refresh(guest);
  await waitUntil(() => guest.locator('#detective-input').isEnabled(), 'Guesser receives clue');
  await guest.getByRole('textbox', { name: 'คำทายของคุณ' }).fill('คำทดสอบที่ไม่ใช่เฉลย');
  await guest.getByRole('button', { name: 'ส่งคำทาย', exact: true }).click();
  await waitUntil(() => fixture.latest().party.detective.guesses.guest?.length === 1, 'First guess saved');
  assert.equal(await guest.locator('#detective-input').isDisabled(), true, 'One guess per clue stage');
  fixture.expireCurrentPhase();
  assert.equal(fixture.latest().party.detective.stage, 2);
  await harness.refresh(host, guest);
  await waitUntil(() => host.locator('#detective-input').isEnabled(), 'Next-stage clue input enables');
  const stale = fixture.request('host', 'gameAction', { action: 'detective-clue', roomId: room.id,
    answers: JSON.stringify({ __round: String(room.round), __stage: '1', text: clue }) });
  assert.ok(stale.errors, 'Delayed clue for the previous stage is rejected');
  await host.getByRole('textbox', { name: 'คำใบ้ให้เพื่อน' }).fill(clue);
  await host.getByRole('button', { name: 'ส่งคำใบ้', exact: true }).click();
  await waitUntil(() => fixture.latest().party.detective.clues.length === 2, 'Second-stage clue saved');
  await harness.refresh(guest);
  await waitUntil(() => guest.locator('#detective-input').isEnabled(), 'Second-stage guess enables');
  await harness.capture(guest, `${prefix}-detective-private-guest`);
  await harness.capture(host, `${prefix}-detective-playing`);
  await guest.getByRole('textbox', { name: 'คำทายของคุณ' }).fill(secret);
  await guest.getByRole('button', { name: 'ส่งคำทาย', exact: true }).click();
  await waitUntil(() => fixture.latest().party.detective.solved.guest === 2, 'Second-stage answer earns two points');
  assert.equal(fixture.latest().phase, 'review', 'All remaining guessers solving ends the round promptly');
  assert.equal(fixture.project(fixture.latest(), 'guest').party.detective.secret, secret, 'Review reveals the answer to everyone');
  await harness.refresh(host, guest);
  return { host: 1, guest: 2 };
}
async function tail(fixture, host, prefix) {
  const state = fixture.latest();
  const candidates = [...new Set([...Object.values(WORD_BANK).flat(), ...TAIL_EXTRA_WORDS])];
  const word = candidates.filter(word => word.length <= 48 && tailWordStatus(word, state.letter, []) === 'ok').sort((a, b) => b.length-a.length)[0];
  assert.ok(word, 'Tail start has a playable word');
  await host.locator('#tail-word').fill(word);
  await host.getByRole('button', { name: 'ส่งคำ', exact: true }).click();
  await waitUntil(() => fixture.latest().tail.currentId !== 'host', 'Tail submission advances to another player');
  assert.equal(await host.locator('#tail-word').isDisabled(), true);
  assert.equal(await host.locator('.tail-seat').count(), 8);
  const overlaps = await host.locator('.tail-seat').evaluateAll(seats => {
    const bounds = seats.map(seat => seat.getBoundingClientRect());
    return bounds.flatMap((a, index) => bounds.slice(index+1).flatMap((b, other) =>
      Math.min(a.right,b.right)-Math.max(a.left,b.left)>1 && Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)>1 ? [`${index}/${index+other+1}`] : []));
  });
  assert.deepEqual(overlaps, [], 'Eight seats with long names do not overlap');
  await harness.capture(host, `${prefix}-tail-playing`);
  for (let index = 0; index < 7; index++) fixture.expireCurrentPhase();
  assert.equal(fixture.latest().phase, 'final');
  assert.equal(Object.keys(fixture.latest().tail.eliminated).length, 7);
}
async function settle(fixture, host, guest, mode, expected, prefix) {
  if (mode !== 'tail') {
    if (fixture.latest().phase === 'playing') fixture.expireCurrentPhase();
    assert.equal(fixture.latest().phase, 'review');
    const entries = fixture.latest().history.at(-1).entries;
    for (const [id, points] of Object.entries(expected)) assert.equal(entries.find(entry => entry.id === id)?.points, points, `${mode}/${id} scored correctly`);
    await harness.refresh(host, guest);
    await host.locator(mode === 'letter' || mode === 'category' ? '.results-view' : '.party-review').first().waitFor();
    await harness.capture(host, `${prefix}-${mode}-review`);
    const scores = fixture.latest().players.map(player => player.score);
    fixture.query('host', 'getGame', { roomId: fixture.latest().id });
    fixture.query('guest', 'getGame', { roomId: fixture.latest().id });
    assert.deepEqual(fixture.latest().players.map(player => player.score), scores, 'Repeated reads cannot award a round twice');
    fixture.expireCurrentPhase();
    assert.equal(fixture.latest().phase, 'final');
  }
  await harness.refresh(host, guest);
  await host.locator('.final-view').waitFor();
  await harness.capture(host, `${prefix}-${mode}-final`);
  if (mode === 'matching') {
    assert.equal(await host.locator('.final-player.is-winner').count(), 2, 'Equal matching scores produce shared winners');
  }
  await host.locator('.rematch-floating').click();
  assert.equal(await host.locator('.rematch-floating').isDisabled(), true, 'Vote is not duplicated');
  for (const player of fixture.latest().players.filter(player => !['host', 'guest'].includes(player.id))) fixture.perform(player.id, 'rematch');
  await guest.locator('.rematch-floating').click();
  await waitUntil(() => fixture.latest().phase === 'lobby', 'Everyone votes to return to lobby');
  await harness.refresh(host, guest);
  await host.locator('.lobby-view').waitFor();
  assert.deepEqual(fixture.project(fixture.latest(), 'host').readyPlayerIds, [], 'Rematch requires fresh tutorial acknowledgement');
}

try {
  for (const viewport of viewports) {
    const prefix = `${viewport.width}x${viewport.height}`;
    const fixture = new GameFixture();
    const host = await harness.page(fixture, 'host', viewport);
    const guest = await harness.page(fixture, 'guest', viewport);
    const completed = [];
    try {
      await harness.capture(host, `${prefix}-home`);
      await helpAllModes(host, prefix);
      await host.locator('#nickname').fill('วุฒิ');
      await host.locator('.room-mode-switch').getByRole('button', { name: 'สร้างห้อง', exact: true }).click();
      await chooseMode(host, 'letter');
      await setting(host, 'จำนวนรอบ', 1);
      await setting(host, 'เวลาตอบ', 120);
      await host.getByRole('button', { name: /^สร้างห้อง แล้วชวนเพื่อน/ }).click();
      await host.locator('.lobby-view').waitFor();
      await guest.locator('#nickname').fill('เพื่อนร่วมเกม');
      await guest.locator('.public-room-join').first().click();
      await guest.locator('.lobby-view').waitFor();
      await harness.refresh(host, guest);
      await readinessReset(fixture, host, guest);
      for (const mode of modeOrder) {
        if (mode !== 'letter') {
          await settingsOpen(host);
          await chooseMode(host, mode);
          await waitUntil(() => fixture.latest().settings.mode === mode, `${mode} settings save`);
          await settingsOpen(host, false);
          await harness.refresh(host, guest);
        }
        await begin(fixture, host, guest, mode, prefix);
        let expected;
        if (mode === 'letter' || mode === 'category') expected = await classic(fixture, host, `${prefix}-${mode}`);
        else if (mode === 'bingo') expected = await bingo(fixture, host, guest);
        else if (mode === 'forbidden') expected = await forbidden(fixture, host);
        else if (mode === 'matching') expected = await matching(fixture, host, guest);
        else if (mode === 'challenge') expected = await challenge(fixture, host);
        else if (mode === 'detective') expected = await detective(fixture, host, guest, prefix);
        else await tail(fixture, host, prefix);
        if (mode !== 'tail' && mode !== 'detective') await harness.capture(host, `${prefix}-${mode}-playing`);
        if (fixture.latest().party && mode !== 'detective') {
          const denied = fixture.request('host', 'gameAction', { action: 'party-draft', roomId: fixture.latest().id,
            answers: JSON.stringify({ __round: '0' }) });
          assert.ok(denied.errors, 'Stale-round party draft is rejected');
        }
        await settle(fixture, host, guest, mode, expected, prefix);
        completed.push(mode);
        console.log(`${prefix}: ${mode} passed`);
      }
      assert.deepEqual(harness.errors, [], 'No uncaught browser errors');
      reports.push({ viewport, result: 'passed', modes: completed,
        checks: ['real-reducer-scoring', 'ready-quorum', 'settings-ABA-acknowledgement', 'rematch-readiness-reset', 'help-focus', 'eight-mode-tutorials', 'no-horizontal-overflow',
          ...(completed.some(mode => ['bingo', 'forbidden', 'matching', 'challenge'].includes(mode)) ? ['mobile-input-size', 'stale-round-actions'] : []),
          ...(completed.includes('bingo') ? ['bingo-five-limit', 'draft-rejoin'] : []),
          ...(completed.includes('detective') ? ['detective-private-projection', 'detective-stage-limit'] : []),
          ...(completed.includes('challenge') ? ['locked-challenge-target', 'target-controls-visible'] : []),
          ...(completed.includes('matching') ? ['shared-winners'] : []),
          ...(completed.includes('tail') ? ['eight-player-tail'] : [])] });
    } catch (error) {
      await host.screenshot({ path: path.join(harness.output, `${prefix}-failure.png`), fullPage: true });
      await writeFile(path.join(harness.output, `${prefix}-failure.html`), await host.content());
      reports.push({ viewport, result: 'failed', completedModes: completed, error: error.message });
      throw error;
    } finally { await harness.closePages(); }
  }
} finally {
  await harness.report({ reports, browserErrors: harness.errors });
  await harness.close();
}
console.log(JSON.stringify({ result: 'passed', output: harness.output, reports }, null, 2));
