/** Layout-only browser coverage at the two sides of the desktop/sidebar breakpoint. */
import assert from 'node:assert/strict';
import { GameFixture, createBrowserHarness, waitUntil } from './browser-game-fixture.mjs';
import { checkPartyAnswer, partyWordPool } from '../amplify/functions/game/party-modes.ts';

const harness = await createBrowserHarness('tablets');
const reports = [];
const modes = ['bingo', 'forbidden', 'detective', 'matching', 'challenge'];
try {
  for (const viewport of [{ width: 820, height: 1180 }, { width: 1180, height: 820 }]) {
    for (const mode of modes) {
      const fixture = new GameFixture();
      fixture.perform('host', 'create', undefined, { mode, rounds: 1, categories: 6, seconds: 120 }, 'เจ้าของห้องคำศัพท์');
      fixture.perform('guest', 'join', undefined, undefined, 'เพื่อนร่วมคิดคำ');
      const page = await harness.page(fixture, 'host', viewport);
      const label = `${viewport.width}x${viewport.height}-${mode}`;
      try {
        await page.locator('#nickname').fill('เจ้าของห้องคำศัพท์');
        await page.locator('.public-room-join').first().click();
        await page.locator(`.game-tutorial[data-mode="${mode}"]`).waitFor();
        assert.equal(await page.locator('.tutorial-steps > li').count(), 3);
        await harness.capture(page, `${label}-tutorial`);
        fixture.readyPeer('guest');
        await page.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
        await harness.refresh(page);
        const start = page.getByRole('button', { name: 'เริ่มเกม 2 คน', exact: true });
        await waitUntil(() => start.isEnabled(), 'Tablet start enables after both players are ready');
        await start.click();
        await page.locator(`section.party-play.party-${mode}`).waitFor();
        if (mode === 'challenge') {
          await harness.capture(page, `${label}-targets`);
          await page.getByRole('button', { name: 'เลือกเป้าหมาย 7 คำ', exact: true }).click();
          await waitUntil(() => page.locator('input[data-party-slot]').count().then(count => count === 7), 'Seven-word target fields render');
        }
        if (mode !== 'detective') {
          const party = fixture.latest().party;
          const slots = mode === 'bingo' ? party.slots.filter((_, index) => [0, 4, 8].includes(index)) : party.slots;
          const answers = {};
          for (const slot of slots) {
            const word = partyWordPool(slot.category).filter(value => checkPartyAnswer(party, slot.id, value, answers).status === 'accepted')
              .sort((a, b) => b.length - a.length)[0];
            assert.ok(word, 'Generated tablet round has a valid answer');
            answers[slot.id] = word;
            if (mode === 'bingo') await page.locator(`[data-bingo-slot="${slot.id}"]`).click();
            await page.locator(`input[data-party-slot="${slot.id}"]`).fill(word);
          }
          await waitUntil(() => Object.entries(answers).every(([slot, word]) => fixture.latest().submissions.host?.[slot] === word), 'Tablet inputs autosave');
        } else {
          await page.getByRole('textbox', { name: 'คำใบ้ให้เพื่อน' }).fill('ลองอ่านคำใบ้แล้วคิดถึงสิ่งที่อยู่ในหมวดนี้');
        }
        const overlaps = await page.locator('.bingo-cell, .target-options button').evaluateAll(elements => {
          const bounds = elements.map(element => element.getBoundingClientRect());
          return bounds.flatMap((a, index) => bounds.slice(index + 1).flatMap(b =>
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1 ? ['overlap'] : []));
        });
        assert.deepEqual(overlaps, [], 'Tablet board cells and target choices do not overlap');
        await harness.capture(page, `${label}-playing`);
        const panel = await page.locator('.party-play').boundingBox();
        const scoreboard = await page.locator('.sidebar').boundingBox();
        assert.ok(panel && scoreboard);
        const horizontal = Math.min(panel.x + panel.width, scoreboard.x + scoreboard.width) - Math.max(panel.x, scoreboard.x);
        const vertical = Math.min(panel.y + panel.height, scoreboard.y + scoreboard.height) - Math.max(panel.y, scoreboard.y);
        assert.ok(horizontal <= 1 || vertical <= 1, 'Game and score sidebar do not overlap across the tablet breakpoint');
        reports.push({ viewport, mode, result: 'passed', checks: ['tutorial-layout', 'active-controls-visible', 'long-valid-answers', 'no-horizontal-overflow', 'board-and-sidebar-no-overlap'] });
        console.log(`${label}: layout passed`);
      } catch (error) {
        await page.screenshot({ path: `${harness.output}/${label}-failure.png`, fullPage: true });
        reports.push({ viewport, mode, result: 'failed', error: error.message });
        throw error;
      } finally { await harness.closePages(); }
    }
  }
  assert.deepEqual(harness.errors, []);
} finally {
  await harness.report({ reports, browserErrors: harness.errors });
  await harness.close();
}
console.log('Tablet layout browser checks passed');
