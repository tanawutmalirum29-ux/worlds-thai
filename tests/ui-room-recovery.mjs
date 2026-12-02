/** Targeted real-reducer browser checks for failed saves and owner transfer. */
import assert from 'node:assert/strict';
import { GameFixture, createBrowserHarness, waitUntil } from './browser-game-fixture.mjs';

const harness = await createBrowserHarness('recovery');
const fixture = new GameFixture();
const host = await harness.page(fixture, 'host', { width: 320, height: 740 });
const guest = await harness.page(fixture, 'guest', { width: 390, height: 844 });
try {
  await host.locator('#nickname').fill('เจ้าของคนแรก');
  await host.locator('.room-mode-switch').getByRole('button', { name: 'สร้างห้อง', exact: true }).click();
  await host.getByRole('button', { name: /^สร้างห้อง แล้วชวนเพื่อน/ }).click();
  await host.locator('.lobby-view').waitFor();
  await guest.locator('#nickname').fill('เจ้าของคนถัดไป');
  await guest.locator('.public-room-join').first().click();
  await guest.locator('.lobby-view').waitFor();
  assert.equal(await guest.locator('.lobby-room-settings').count(), 0, 'Guests cannot change the rules');
  await harness.refresh(host);

  const originalMode = fixture.latest().settings.mode;
  await host.locator('.lobby-room-settings > summary').click();
  fixture.failures.settings = 1;
  await host.getByRole('group', { name: 'เลือกโหมดเกม', exact: true }).getByRole('button', { name: /ท้าจำนวนคำ/ }).click();
  const retry = host.getByRole('button', { name: 'ลองบันทึกอีกครั้ง', exact: true });
  await retry.waitFor();
  assert.equal(fixture.latest().settings.mode, originalMode, 'Failed write cannot change authoritative rules');
  assert.equal(await host.locator('.lobby-start-btn').isDisabled(), true, 'Failed save prevents readiness and start');
  await host.locator('.lobby-room-settings > summary').click();
  await harness.capture(host, '320x740-settings-retry');
  await retry.click();
  await waitUntil(() => fixture.latest().settings.mode === 'challenge', 'Retry saves the intended mode');
  await harness.refresh(host, guest);
  await guest.locator('.game-tutorial[data-mode="challenge"]').waitFor();
  await waitUntil(() => host.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).isEnabled(), 'Ready recovers after save');
  await host.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await guest.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await harness.refresh(host);
  const start = host.getByRole('button', { name: 'เริ่มเกม 2 คน', exact: true });
  await waitUntil(() => start.isEnabled(), 'Both acknowledgements enable start');
  await guest.getByRole('button', { name: 'ยังไม่พร้อม', exact: true }).click();
  await harness.refresh(host);
  await waitUntil(() => start.isDisabled(), 'Withdrawing readiness disables start again');

  await host.locator('.exit-btn').click();
  await host.getByRole('alertdialog').waitFor();
  assert.equal(fixture.latest().players.length, 2, 'Opening exit confirmation does not leave');
  await host.keyboard.press('Escape');
  assert.equal(await host.locator('.exit-btn').evaluate(element => element === document.activeElement), true, 'Escape restores exit focus');
  await host.locator('.exit-btn').click();
  await host.locator('.popup-cancel').click();
  assert.equal(fixture.latest().players.length, 2, 'Cancel preserves the room');

  await host.locator('.lobby-room-settings > summary').click();
  await host.getByRole('button', { name: /^เลือกเวลาตอบ / }).click();
  await host.getByRole('dialog').getByRole('button', { name: /^60 / }).click();
  await waitUntil(() => fixture.latest().settings.seconds === 60, 'Owner rules saved before transfer');
  await harness.refresh(guest);
  await waitUntil(() => guest.locator('.lobby-learning-heading').innerText().then(text => text.includes('60')), 'Guest sees changed timing');
  await host.locator('.exit-btn').click();
  await host.locator('.popup-danger').click();
  await host.locator('#nickname').waitFor();
  await waitUntil(() => fixture.latest().ownerId === 'guest', 'Ownership transfers after confirmed exit');
  await harness.refresh(guest);
  await guest.locator('.lobby-room-settings > summary').click();
  assert.match(await guest.getByRole('button', { name: /^เลือกเวลาตอบ / }).innerText(), /60/, 'New owner retains the latest timing in editable settings');
  assert.equal(await guest.getByRole('group', { name: 'เลือกโหมดเกม', exact: true }).getByRole('button', { name: /ท้าจำนวนคำ/ }).getAttribute('aria-pressed'), 'true');
  await guest.locator('.lobby-room-settings > summary').click();
  await harness.capture(guest, '390x844-owner-transfer');

  await host.locator('.room-mode-switch').getByRole('button', { name: 'เข้าร่วมห้อง', exact: true }).click();
  await host.locator('.public-room-join').first().click();
  await host.locator('.lobby-view').waitFor();
  await harness.refresh(guest);
  await guest.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await host.getByRole('button', { name: 'เข้าใจแล้ว พร้อมเล่น', exact: true }).click();
  await harness.refresh(guest);
  await guest.getByRole('button', { name: 'เริ่มเกม 2 คน', exact: true }).click();
  await guest.locator('section.party-play.party-challenge').waitFor();
  assert.equal(fixture.latest().settings.mode, 'challenge', 'New owner start preserves transferred mode');
  assert.equal(fixture.latest().settings.seconds, 60, 'New owner start preserves transferred timing');
  assert.deepEqual(harness.errors, []);
  await harness.report({ result: 'passed', checks: ['settings-failure-blocks-start', 'visible-retry-recovers', 'unready-revokes-start', 'exit-confirmation-and-focus', 'owner-transfer-preserves-rules'] });
  console.log('Room recovery browser checks passed');
} catch (error) {
  await harness.capture(host, 'room-recovery-host-failure');
  await harness.capture(guest, 'room-recovery-guest-failure');
  await harness.report({ result: 'failed', error: error.message });
  throw error;
} finally { await harness.close(); }
