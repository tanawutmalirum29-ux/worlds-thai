import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, applyAction, advance, snapshot, tutorialKey, type GameMode } from '../amplify/functions/game/logic.ts';
import { PARTY_MODES } from '../amplify/functions/game/party-types.ts';
import { readyAll } from './helpers/game-ready.ts';
const NOW = 1_800_000_000_000;
function room(mode: GameMode = 'letter') {
  const match = newMatch('room-11223344556677889900', NOW);
  applyAction(match, 'create', 'host', NOW, 'ผู้เล่นหนึ่ง', undefined, { mode, seconds: 20 });
  applyAction(match, 'join', 'guest', NOW, 'ผู้เล่นสอง');
  return match;
}
function ready(match: ReturnType<typeof room>, who: string) {
  applyAction(match, 'ready', who, NOW + 1, '', { __tutorial: tutorialKey(match) }, match.settings);
}

test('every mode requires every active player to acknowledge its current tutorial before start', () => {
  for (const mode of ['letter', 'category', 'tail', ...PARTY_MODES] as GameMode[]) {
    const match = room(mode);
    assert.deepEqual(snapshot(match).readyPlayerIds, []);
    assert.throws(() => applyAction(match, 'start', 'host', NOW + 10), /อ่านวิธีเล่น/);
    ready(match, 'host');
    assert.deepEqual(snapshot(match).readyPlayerIds, ['host']);
    assert.throws(() => applyAction(match, 'start', 'host', NOW + 10), /อ่านวิธีเล่น/);
    ready(match, 'guest');
    applyAction(match, 'start', 'host', NOW + 10);
    assert.equal(match.phase, 'playing', mode);
    assert.deepEqual(snapshot(match).readyPlayerIds, []);
  }
});

test('readiness cannot be forged for another member or stale/missing settings and tutorial key', () => {
  const match = room();
  const key = tutorialKey(match);
  assert.throws(() => applyAction(match, 'ready', 'stranger', NOW + 1, '', { __tutorial: key }, match.settings), /NOT_JOINED/);
  assert.throws(() => applyAction(match, 'ready', 'host', NOW + 1, '', { __tutorial: key }), /การตั้งค่าห้องเปลี่ยน/);
  assert.throws(() => applyAction(match, 'ready', 'host', NOW + 1, '', {}, match.settings), /การตั้งค่าห้องเปลี่ยน/);
  assert.throws(() => applyAction(match, 'ready', 'host', NOW + 1, '', { __tutorial: key }, { ...match.settings, seconds: 30 }), /การตั้งค่าห้องเปลี่ยน/);
  applyAction(match, 'ready', 'host', NOW + 1, '', { __tutorial: key, playerId: 'guest' }, match.settings);
  assert.deepEqual(snapshot(match).readyPlayerIds, ['host']);
});

test('effective settings changes clear readiness, including change-back protection for late acknowledgements', () => {
  const match = room();
  readyAll(match, NOW + 1);
  const settings = { ...match.settings };
  const oldKey = tutorialKey(match);
  applyAction(match, 'settings', 'host', NOW + 2, '', undefined, { ...settings, seconds: 30 });
  assert.deepEqual(snapshot(match).readyPlayerIds, []);
  assert.notEqual(tutorialKey(match), oldKey);
  applyAction(match, 'settings', 'host', NOW + 3, '', undefined, settings);
  assert.notEqual(tutorialKey(match), oldKey);
  assert.throws(() => applyAction(match, 'ready', 'guest', NOW + 4, '', { __tutorial: oldKey }, settings), /การตั้งค่าห้องเปลี่ยน/);
  readyAll(match, NOW + 5);
  const currentKey = tutorialKey(match);
  applyAction(match, 'settings', 'host', NOW + 6, '', undefined, { rounds: 3, categories: 5, seconds: 20 });
  assert.equal(tutorialKey(match), currentKey, 'omitted mode and explicit letter are equivalent');
  assert.deepEqual(snapshot(match).readyPlayerIds, ['host', 'guest']);
});

test('start cannot atomically bypass the rules everyone acknowledged', () => {
  const match = room('bingo');
  readyAll(match, NOW + 1);
  const original = structuredClone(match.settings);
  assert.throws(() => applyAction(match, 'start', 'host', NOW + 2, '', undefined, { ...match.settings, mode: 'detective' }), /ตั้งค่าเปลี่ยน/);
  assert.equal(match.phase, 'lobby');
  assert.deepEqual(match.settings, original);
});

test('new joiners are unready, leaving members are pruned and withdrawing readiness blocks start', () => {
  const match = room();
  readyAll(match, NOW + 1);
  applyAction(match, 'join', 'third', NOW + 2, 'ผู้เล่นสาม');
  assert.deepEqual(snapshot(match).readyPlayerIds, ['host', 'guest']);
  assert.throws(() => applyAction(match, 'start', 'host', NOW + 3), /อ่านวิธีเล่น/);
  ready(match, 'third');
  applyAction(match, 'leave', 'third', NOW + 4);
  assert.equal(match.tutorialReady!.third, undefined);
  applyAction(match, 'unready', 'guest', NOW + 5, '', { __tutorial: tutorialKey(match) });
  assert.deepEqual(snapshot(match).readyPlayerIds, ['host']);
  assert.throws(() => applyAction(match, 'start', 'host', NOW + 6), /อ่านวิธีเล่น/);
  ready(match, 'guest');
  applyAction(match, 'start', 'host', NOW + 7);
  assert.equal(match.phase, 'playing');
  assert.throws(() => ready(match, 'guest'), /ก่อนเริ่มเกม/);
  assert.throws(() => applyAction(match, 'unready', 'guest', NOW + 8), /ก่อนเริ่มเกม/);
});

test('rematch clears readiness, party state and prior tutorial keys while preserving room settings', () => {
  const match = room('challenge');
  readyAll(match, NOW + 1);
  const oldKey = tutorialKey(match);
  applyAction(match, 'start', 'host', NOW + 2);
  match.phase = 'final'; match.deadline = 0;
  applyAction(match, 'rematch', 'host', NOW + 3);
  applyAction(match, 'rematch', 'guest', NOW + 4);
  assert.equal(match.phase, 'lobby');
  assert.equal(match.settings.mode, 'challenge');
  assert.equal(match.party, undefined);
  assert.notEqual(tutorialKey(match), oldKey);
  assert.deepEqual(snapshot(match).readyPlayerIds, []);
  assert.throws(() => applyAction(match, 'start', 'host', NOW + 5), /อ่านวิธีเล่น/);
});

test('timed-out lobby members lose their acknowledgement and owner transfer preserves remaining readiness', () => {
  const match = room();
  readyAll(match, NOW + 1);
  match.players[1].lastSeen = NOW + 149_000;
  advance(match, NOW + 151_000);
  assert.equal(match.ownerId, 'guest');
  assert.deepEqual(snapshot(match).readyPlayerIds, ['guest']);
  assert.equal(match.tutorialReady!.host, undefined);
});
