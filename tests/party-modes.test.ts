import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  newMatch, applyAction, advance, snapshot, validateSettings, canonicalAnswer,
  validCategoryWord, wordInitialForCategory, timedTransitionDue, publicRoom,
  type Match, type GameMode
} from '../amplify/functions/game/logic.ts';
import {
  PARTY_MODES, BINGO_LINES, checkPartyAnswer, partyWordPool, startPartyRound,
  type PartyMode, type PartyState, type PartySlot
} from '../amplify/functions/game/party-modes.ts';
import { roundWordDeltas } from '../amplify/functions/game/stats.ts';
import { roundRarityObservations } from '../amplify/functions/game/rarity.ts';
import { roundDessertSuggestions } from '../amplify/functions/game/suggestions.ts';
import { readyAll } from './helpers/game-ready.ts';

const NOW = 1_800_000_000_000;
function room(mode: GameMode, players = 2, rounds = 2): Match {
  const match = newMatch('room-11223344556677889900', NOW);
  applyAction(match, 'create', 'host', NOW, 'เจ้าของ', undefined, { mode, seconds: 20, rounds });
  for (let index = 1; index < players; index++) applyAction(match, 'join', `p${index}`, NOW, `เพื่อน${index}`);
  readyAll(match, NOW + 1);
  applyAction(match, 'start', 'host', NOW + 2);
  return match;
}
function payload(match: Match, values: Record<string, unknown> = {}) {
  return { __round: String(match.round), ...values };
}
function draft(match: Match, who: string, values: Record<string, string>, now = NOW + 100) {
  applyAction(match, 'party-draft', who, now, '', payload(match, values));
}
function aliveAdvance(match: Match, now: number) {
  for (const player of match.players) player.lastSeen = now;
  advance(match, now, () => .5);
}
function settle(match: Match) {
  for (let index = 0; index < 4 && match.phase === 'playing'; index++) aliveAdvance(match, match.deadline);
  assert.equal(match.phase, 'review');
  return match.history.at(-1)!;
}
function setParty(match: Match, mode: PartyMode, slots: PartySlot[], extra: Partial<PartyState> = {}) {
  match.party = { mode, slots, maxAnswers: mode === 'bingo' ? 5 : mode === 'matching' ? 1 : mode === 'challenge' ? 7 : 3, targets: {}, ...extra };
  match.categories = slots.map(slot => slot.id);
  match.letter = '';
}
function animalSlots(count: number): PartySlot[] {
  return Array.from({ length: count }, (_, index) => ({ id: `w${index}`, category: 'animal' }));
}
function detective(players = 2) {
  const match = room('detective', players);
  match.party!.slots = [{ id: 'guess', category: 'animal' }];
  match.party!.detective!.secret = 'กบ';
  return match;
}
function clue(match: Match, text = 'เป็นสัตว์ที่อยู่ใกล้น้ำ') {
  applyAction(match, 'detective-clue', match.party!.detective!.clueGiverId, match.deadline - 1000, '',
    payload(match, { __stage: String(match.party!.detective!.stage), text }));
}
function guess(match: Match, who: string, word: string, now = match.deadline - 500) {
  applyAction(match, 'detective-guess', who, now, '', payload(match, { __stage: String(match.party!.detective!.stage), word }));
}

test('all five party modes validate and are separate from legacy modes', () => {
  for (const mode of PARTY_MODES) assert.equal(validateSettings({ mode }).mode, mode);
  assert.throws(() => validateSettings({ mode: 'made-up' }), /ตั้งค่า/);
  assert.equal(BINGO_LINES.length, 8);
});

test('generated party prompts always contain enough distinct moderated answers', () => {
  for (const mode of PARTY_MODES) {
    const match = room(mode);
    for (const seed of [0, .2, .47, .77, .999999]) {
      startPartyRound(match, NOW, () => seed);
      const party = match.party!;
      assert.equal(party.mode, mode);
      for (const slot of party.slots) {
        const words = partyWordPool(slot.category);
        assert.ok(words.every(word => validCategoryWord(word, slot.category)));
        const playable = words.filter(word => !slot.letter || wordInitialForCategory(word, slot.category) === slot.letter)
          .filter(word => !party.forbiddenLetter || (!word.includes(party.forbiddenLetter) && !canonicalAnswer(word, slot.category).includes(party.forbiddenLetter)));
        const minimum = mode === 'challenge' ? 7 : mode === 'forbidden' || mode === 'matching' ? 3 : 2;
        assert.ok(new Set(playable.map(word => canonicalAnswer(word, slot.category))).size >= minimum, mode + ' ' + slot.category);
      }
      if (mode === 'bingo') {
        assert.equal(party.slots.length, 9);
        assert.equal(new Set(party.slots.map(slot => slot.id)).size, 9);
        assert.equal(new Set(party.slots.map(slot => slot.category)).size, 9);
      }
      if (mode === 'detective') assert.equal(validCategoryWord(party.detective!.secret, party.slots[0].category), true);
    }
  }
});

test('bingo scores five cells, shared words and both completed lines exactly once', () => {
  const match = room('bingo');
  const slots = [
    ['animal', 'ก'], ['fruit', 'ก'], ['food', 'ก'],
    ['animal', 'ช'], ['fruit', 'ม'], ['object', 'ก'],
    ['animal', 'ส'], ['sport', 'ฟ'], ['food', 'ส']
  ].map(([category, letter], index) => ({ id: `b${index}`, category, letter }));
  setParty(match, 'bingo', slots);
  draft(match, 'host', { b0: 'กบ', b1: 'กล้วย', b2: 'ก๋วยเตี๋ยว', b3: 'ช้าง', b6: 'เสือ' });
  draft(match, 'p1', { b0: 'กบ' });
  const round = settle(match);
  assert.equal(round.entries[0].perCategory.b0, 1);
  assert.equal(round.entries[0].points, 15);
  assert.equal(round.entries[1].points, 1);
  assert.deepEqual(round.party!.lineCompletions!.host, [[0, 1, 2], [0, 3, 6]]);
  assert.equal(round.party!.bonusPoints.host, 6);
  const score = match.players[0].score;
  advance(match, match.deadline - 1);
  assert.equal(match.players[0].score, score);
});

test('bingo rejects a sixth answer and ignores attempts to write unknown slots', () => {
  const match = room('bingo');
  const six = Object.fromEntries(match.party!.slots.slice(0, 6).map(slot => [slot.id, 'ทดสอบ']));
  assert.throws(() => draft(match, 'host', six), /ไม่เกิน 5/);
  assert.throws(() => draft(match, 'host', { fake: 'กบ' }), /นอกโจทย์/);
  assert.deepEqual(match.submissions, {});
});

test('invalid earlier slots cannot suppress a later valid word; own repeated valid words score once', () => {
  const party: PartyState = { mode: 'bingo', slots: [
    { id: 'b0', category: 'animal', letter: 'ช' }, { id: 'b1', category: 'animal', letter: 'ก' }, { id: 'b2', category: 'animal', letter: 'ก' }
  ], maxAnswers: 5, targets: {} };
  const answers = { b0: 'กบ', b1: 'กบ', b2: 'กบ' };
  assert.equal(checkPartyAnswer(party, 'b0', answers.b0, answers).status, 'invalid');
  assert.equal(checkPartyAnswer(party, 'b1', answers.b1, answers).status, 'accepted');
  assert.equal(checkPartyAnswer(party, 'b2', answers.b2, answers).status, 'invalid');
});

test('forbidden consonant is checked anywhere and cannot be hidden by a category prefix', () => {
  const match = room('forbidden');
  setParty(match, 'forbidden', animalSlots(3), { forbiddenLetter: 'ร' });
  assert.equal(checkPartyAnswer(match.party!, 'w0', 'ยีราฟ').status, 'invalid');
  assert.equal(checkPartyAnswer(match.party!, 'w0', 'แมว').status, 'accepted');
  const fish: PartyState = { mode: 'forbidden', slots: [{ id: 'w0', category: 'fish' }], maxAnswers: 3, targets: {}, forbiddenLetter: 'ป' };
  assert.equal(checkPartyAnswer(fish, 'w0', 'ปลาดุก').status, 'invalid');
  assert.equal(checkPartyAnswer(fish, 'w0', 'ดุก').status, 'accepted');
  draft(match, 'host', { w0: 'กบ', w1: 'ช้าง', w2: 'แมว' });
  draft(match, 'p1', { w0: 'แมว', w1: 'กบ', w2: 'ช้าง' });
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [3, 3]);
});

test('forbidden rejects own repeats and scores unshared valid answers at two points', () => {
  const match = room('forbidden');
  setParty(match, 'forbidden', animalSlots(3), { forbiddenLetter: 'ร' });
  draft(match, 'host', { w0: 'กบ', w1: 'กบ', w2: 'ช้าง' });
  draft(match, 'p1', { w0: 'ยีราฟ', w1: 'กล้วย', w2: '' });
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [4, 0]);
});

test('a forbidden prefixed fish name does not invalidate the later allowed canonical answer',()=>{
  const match=room('forbidden');
  setParty(match,'forbidden',Array.from({length:3},(_,index)=>({id:`w${index}`,category:'fish'})),{forbiddenLetter:'ป'});
  const answers={w0:'ปลาดุก',w1:'ดุก',w2:'ดุก'};
  assert.equal(checkPartyAnswer(match.party!,'w0',answers.w0,answers).status,'invalid');
  assert.equal(checkPartyAnswer(match.party!,'w1',answers.w1,answers).status,'accepted');
  assert.equal(checkPartyAnswer(match.party!,'w2',answers.w2,answers).status,'invalid');
  draft(match,'host',answers);
  const round=settle(match);
  assert.deepEqual(round.entries[0].perCategory,{w0:0,w1:2,w2:0});
  assert.equal(round.entries[0].points,2);
});

test('matching awards one point for every other matching valid player, no speed points', () => {
  const match = room('matching', 4);
  setParty(match, 'matching', [{ id: 'word', category: 'animal', letter: 'ก' }]);
  draft(match, 'host', { word: 'กบ' }, NOW + 100);
  draft(match, 'p1', { word: 'กบ' }, NOW + 5000);
  draft(match, 'p2', { word: 'กบ' }, match.deadline - 1);
  draft(match, 'p3', { word: 'กล้วย' }, match.deadline - 1);
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [2, 2, 2, 0]);
});

test('matching singleton earns zero; canonical spellings share the same identity', () => {
  const match = room('matching', 3);
  setParty(match, 'matching', [{ id: 'word', category: 'drink', letter: 'ส' }]);
  draft(match, 'host', { word: 'สไปร์' });
  draft(match, 'p1', { word: 'สไปรท์' });
  draft(match, 'p2', { word: 'สมูทตี้' });
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [1, 1, 0]);
});

test('challenge locks an explicit goal before drafts and enforces the selected answer count', () => {
  const match = room('challenge');
  setParty(match, 'challenge', animalSlots(7));
  assert.throws(() => draft(match, 'host', { w0: 'กบ' }), /เลือกเป้าหมาย/);
  assert.throws(() => applyAction(match, 'challenge-target', 'host', NOW + 10, '', payload(match, { target: '4' })), /3, 5 หรือ 7/);
  applyAction(match, 'challenge-target', 'host', NOW + 10, '', payload(match, { target: '3' }));
  assert.throws(() => applyAction(match, 'challenge-target', 'host', NOW + 11, '', payload(match, { target: '7' })), /เปลี่ยนระหว่างรอบไม่ได้/);
  assert.throws(() => draft(match, 'host', { w3: 'กบ' }), /นอกโจทย์/);
  draft(match, 'host', { w0: 'กบ', w1: 'ช้าง', w2: 'แมว' });
  assert.equal(snapshot(match, 'host').party!.maxAnswers, 3);
  assert.equal(snapshot(match, 'host').party!.myTarget, 3);
  assert.equal(snapshot(match, 'p1').party!.myTarget, undefined);
  const result = settle(match);
  assert.equal(result.entries[0].points, 5);
  assert.equal(result.party!.bonusPoints.host, 2);
});

test('challenge duplicate or invalid words cannot meet the goal; shared opponent words still count', () => {
  const match = room('challenge');
  setParty(match, 'challenge', animalSlots(7));
  for (const who of ['host', 'p1']) applyAction(match, 'challenge-target', who, NOW + 10, '', payload(match, { target: 3 }));
  draft(match, 'host', { w0: 'กบ', w1: 'กบ', w2: 'กล้วย' });
  draft(match, 'p1', { w0: 'กบ', w1: 'แมว', w2: 'ช้าง' });
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [1, 5]);
});

test('maximum challenge has seven feasible words and the six-point target bonus', () => {
  const match = room('challenge');
  const party = match.party!;
  const words = partyWordPool(party.slots[0].category).slice(0, 7);
  applyAction(match, 'challenge-target', 'host', NOW + 10, '', payload(match, { target: 7 }));
  draft(match, 'host', Object.fromEntries(words.map((word, index) => [`w${index}`, word])));
  assert.equal(settle(match).entries[0].points, 13);
});

test('private party drafts are viewer-specific and never included in public rooms', () => {
  const match = room('matching');
  setParty(match, 'matching', [{ id: 'word', category: 'animal', letter: 'ก' }]);
  draft(match, 'host', { word: 'กบ' });
  draft(match, 'p1', { word: 'กวาง' });
  assert.deepEqual(snapshot(match, 'host').party!.myAnswers, { word: 'กบ' });
  assert.deepEqual(snapshot(match, 'p1').party!.myAnswers, { word: 'กวาง' });
  assert.deepEqual(snapshot(match, 'outsider').party!.myAnswers, {});
  assert.deepEqual(snapshot(match).party!.myAnswers, {});
  assert.equal(publicRoom(match, NOW + 1000), null);
  assert.doesNotMatch(JSON.stringify(snapshot(match, 'host')), /กวาง/);
  assert.doesNotMatch(JSON.stringify(snapshot(match, 'p1')), /กบ/);
  settle(match);
  assert.match(JSON.stringify(snapshot(match, 'p1').history), /กบ/);
});

test('party actions require membership, current round, mode and server deadline', () => {
  for (const mode of PARTY_MODES) {
    const match = room(mode);
    assert.throws(() => applyAction(match, 'party-draft', 'outsider', NOW + 100, '', payload(match)), /NOT_JOINED/);
    assert.throws(() => applyAction(match, 'party-draft', 'host', NOW + 100, '', { __round: '0' }), /รอบนี้เปลี่ยน/);
    assert.throws(() => applyAction(match, 'party-draft', 'host', NOW + 100, '', {}), /รอบนี้เปลี่ยน/);
    assert.throws(() => applyAction(match, 'draft', 'host', NOW + 100, '', {}), /ปาร์ตี้/);
    assert.throws(() => applyAction(match, 'skip', 'host', NOW + 100), /ไม่มีระบบข้ามเวลา/);
  }
  const match = room('matching');
  const oldRound = match.round;
  settle(match);
  aliveAdvance(match, match.deadline);
  assert.equal(match.round, oldRound + 1);
  assert.throws(() => applyAction(match, 'party-draft', 'host', match.deadline - 100, '', { __round: String(oldRound), word: 'กบ' }), /รอบนี้เปลี่ยน/);
});

test('detective word, guesses and result remain private until the reveal', () => {
  const match = detective();
  const host = snapshot(match, 'host').party!;
  const guest = snapshot(match, 'p1').party!;
  assert.equal(host.detective!.secret, 'กบ');
  assert.equal(guest.detective!.secret, undefined);
  assert.equal(snapshot(match, 'outsider').party!.detective!.secret, undefined);
  assert.equal(snapshot(match).party!.detective!.secret, undefined);
  assert.equal(guest.result, undefined);
  clue(match);
  guess(match, 'p1', 'แมว');
  assert.doesNotMatch(JSON.stringify(snapshot(match, 'host')), /แมว/);
  assert.equal(snapshot(match, 'p1').party!.detective!.myGuesses[0].word, 'แมว');
  assert.deepEqual(snapshot(match, 'outsider').party!.detective!.myGuesses, []);
  settle(match);
  assert.equal(snapshot(match, 'p1').party!.detective!.secret, 'กบ');
  assert.equal(snapshot(match, 'p1').party!.result!.secret, 'กบ');
  assert.equal(snapshot(match, 'p1').history[0].party!.secret, 'กบ');
});

test('detective enforces human roles, one clue and one guess per timed stage', () => {
  const match = detective(3);
  assert.throws(() => guess(match, 'p1', 'กบ', NOW + 100), /รอผู้ใบ้/);
  assert.throws(() => applyAction(match, 'detective-clue', 'p1', NOW + 100, '', payload(match, { __stage: '1', text: 'ทดสอบ' })), /เฉพาะผู้ใบ้/);
  assert.throws(() => applyAction(match, 'detective-clue', 'host', NOW + 100, '', payload(match, { __stage: '1', text: 'คำตอบคือ ก บ' })), /ไม่มีคำเฉลย/);
  clue(match);
  assert.throws(() => clue(match), /ส่งคำใบ้ไปแล้ว/);
  assert.throws(() => guess(match, 'host', 'กบ'), /ผู้ใบ้คำไม่สามารถ/);
  guess(match, 'p1', 'แมว');
  assert.throws(() => guess(match, 'p1', 'กบ'), /หนึ่งครั้งต่อช่วง/);
  const firstDeadline = match.deadline;
  assert.equal(timedTransitionDue(match, firstDeadline), true);
  aliveAdvance(match, firstDeadline);
  assert.equal(match.party!.detective!.stage, 2);
  assert.equal(match.deadline, firstDeadline + 20_000);
  assert.throws(() => applyAction(match, 'detective-guess', 'p1', firstDeadline + 100, '', payload(match, { __stage: '1', word: 'กบ' })), /ช่วงคำใบ้เปลี่ยน/);
  assert.throws(() => guess(match, 'p1', 'กบ'), /รอผู้ใบ้/);
  clue(match, 'อยู่ได้ทั้งบนบกและในน้ำ');
  guess(match, 'p1', 'กบ');
  assert.throws(() => guess(match, 'p1', 'กบ'), /ทายถูกแล้ว/);
  assert.equal(match.players[1].score, 0, 'points settle once, after the whole round');
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [1, 2, 0]);
});

test('detective ends immediately once every remaining guesser solves, preserving stage scores',()=>{
  const match=detective();
  const originalDeadline=match.deadline;
  clue(match);
  guess(match,'p1','กบ',originalDeadline-500);
  assert.equal(match.phase,'review');
  assert.deepEqual(match.players.map(player=>player.score),[1,3]);
  assert.equal(match.history.length,1);
  assert.equal(match.history[0].party!.secret,'กบ');
  assert.equal(match.deadline,originalDeadline-500+10000);
  advance(match,match.deadline-1);
  assert.deepEqual(match.players.map(player=>player.score),[1,3]);
});

test('detective same-stage guesses receive equal points and clue giver bonus caps at three', () => {
  const match = detective(6);
  clue(match);
  for (let index = 1; index <= 5; index++) guess(match, `p${index}`, 'กบ', match.deadline - 700 + index * 100);
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [3, 3, 3, 3, 3, 3]);
});

test('detective stages use fixed server cutoffs, late polling does not extend guessing time', () => {
  const match = detective();
  const firstDeadline = match.deadline;
  aliveAdvance(match, firstDeadline + 20_001);
  assert.equal(match.party!.detective!.stage, 3);
  assert.equal(match.deadline, firstDeadline + 40_000);
  clue(match);
  guess(match, 'p1', 'กบ');
  assert.deepEqual(settle(match).entries.map(entry => entry.points), [1, 1]);
});

test('detective rotates clue giver next round, clears old secret and handles clue-giver exit', () => {
  const match = detective(3);
  clue(match);
  guess(match, 'p1', 'กบ');
  applyAction(match, 'leave', 'host', match.deadline - 100);
  assert.equal(match.phase, 'review');
  assert.equal(match.history.length, 1);
  assert.equal(match.players.find(player => player.id === 'p1')!.score, 3);
  aliveAdvance(match, match.deadline);
  assert.equal(match.phase, 'playing');
  assert.equal(match.party!.detective!.clueGiverId, 'p2');
  assert.equal(snapshot(match, 'p1').party!.detective!.secret, undefined);
  assert.equal(snapshot(match, 'p1').party!.result, undefined);
  assert.deepEqual(match.party!.detective!.clues, []);
});

test('party scoring cannot pollute classic usage, rarity or dessert suggestions', () => {
  for (const mode of PARTY_MODES) {
    const match = room(mode);
    const before = structuredClone(match);
    settle(match);
    assert.deepEqual(roundWordDeltas(before, match), []);
    assert.deepEqual(roundRarityObservations(before, match, NOW), []);
    assert.deepEqual(roundDessertSuggestions(before, match), []);
  }
});

test('backend reads and every mutation use authenticated viewer-specific projections', () => {
  const source = readFileSync(new URL('../amplify/functions/game/handler.ts', import.meta.url), 'utf8');
  assert.match(source, /const viewerId=userFromEvent\(event\)/);
  assert.match(source, /snapshotOrNull\(await readAndAdvanceGame\(roomId\),viewerId\)/);
  assert.equal((source.match(/snapshot\(state,userId\)/g) || []).length, 2);
  assert.match(source, /snapshot\(value,viewerId\)/);
  assert.doesNotMatch(source, /snapshot\(state\)/);
});
