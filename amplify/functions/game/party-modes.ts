import { WORD_BANK, EXCLUDED_LETTERS } from './dictionary.ts';
import {
  canonicalAnswer, normalizeAnswer, wordInitialForCategory, validCategoryWord,
  type Match, type RoundEntry
} from './logic.ts';
import { isInappropriateLanguage, isBlockedStandaloneAnswer } from './moderation.ts';
import {
  isPartyMode, type PartyMode, type PartySlot, type PartyState, type PartySnapshot,
  type PartyAnswerFeedback, type PartyResult, type ChallengeTarget, type DetectiveStage
} from './party-types.ts';
export * from './party-types.ts';

export const BINGO_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8],
  [0, 3, 6], [1, 4, 7], [2, 5, 8],
  [0, 4, 8], [2, 4, 6]
] as const;
export const CHALLENGE_BONUSES: Readonly<Record<ChallengeTarget, number>> = { 3: 2, 5: 4, 7: 6 };
const DETECTIVE_CATEGORIES = ['animal', 'fruit', 'food', 'vegetable', 'object', 'job', 'sport', 'vehicle', 'flower', 'bird', 'fish', 'dessert', 'music'];

// Build lazily: logic.ts imports this module, and owns the canonical dictionary.
let pools: Record<string, string[]> | undefined;
const pairCache = new Map<number, PartySlot[]>();
let forbiddenCache: { category: string; letter: string }[] | undefined;
export function partyWordPool(category: string): string[] {
  if (!pools) {
    pools = {};
    for (const [id, words] of Object.entries(WORD_BANK)) {
      const unique = new Map<string, string>();
      for (const word of words) {
        if (!validCategoryWord(word, id)) continue;
        const canonical = canonicalAnswer(word, id);
        if (!unique.has(canonical)) unique.set(canonical, word);
      }
      pools[id] = [...unique.values()];
    }
  }
  return [...(pools[category] || [])];
}
function pick<T>(values: readonly T[], random: () => number): T {
  if (!values.length) throw new Error('ยังไม่มีโจทย์ที่มีคำตอบเพียงพอสำหรับโหมดนี้');
  return values[Math.min(values.length - 1, Math.max(0, Math.floor(random() * values.length)))];
}
function candidates(match: Match, minimum: number): string[] {
  const all = Object.keys(WORD_BANK).filter(id => partyWordPool(id).length >= minimum);
  const fresh = all.filter(id => !match.previousCategories.slice(-2).includes(id));
  return fresh.length ? fresh : all;
}
function pairs(minimum = 2): PartySlot[] {
  const cached=pairCache.get(minimum);
  if(cached)return cached.map(slot=>({...slot}));
  const result=Object.keys(WORD_BANK).flatMap(category => {
    const counts = new Map<string, number>();
    for (const word of partyWordPool(category)) {
      const letter = wordInitialForCategory(word, category);
      if (!/^[ก-ฮ]$/u.test(letter) || EXCLUDED_LETTERS.has(letter)) continue;
      counts.set(letter, (counts.get(letter) || 0) + 1);
    }
    return [...counts].filter(([, count]) => count >= minimum)
      .map(([letter]) => ({ id: '', category, letter }));
  });
  pairCache.set(minimum,result);
  return result.map(slot=>({...slot}));
}
function containsForbidden(value: string, category: string, letter: string): boolean {
  return normalizeAnswer(value).includes(letter) || canonicalAnswer(value, category).includes(letter);
}
function forbiddenPrompts(): { category: string; letter: string }[] {
  if(!forbiddenCache){
    forbiddenCache=Object.keys(WORD_BANK).flatMap(category=>{
      const words=partyWordPool(category);
      if(words.length<4)return [];
      const letters=[...new Set(words.join('').match(/[ก-ฮ]/gu)||[])];
      return letters.filter(letter=>!EXCLUDED_LETTERS.has(letter)&&
        words.some(word=>containsForbidden(word,category,letter))&&
        words.filter(word=>!containsForbidden(word,category,letter)).length>=3)
        .map(letter=>({category,letter}));
    });
  }
  return forbiddenCache;
}

/** Creates only prompts with a verified, distinct and moderated answer pool. */
export function startPartyRound(match: Match, now: number, random = Math.random): void {
  const mode = match.settings.mode;
  if (!isPartyMode(mode)) throw new Error('ไม่ใช่โหมดปาร์ตี้');
  let party: PartyState;
  if (mode === 'bingo') {
    const available = pairs();
    const slots: PartySlot[] = [];
    for (let index = 0; index < 9; index++) {
      const diverse = available.filter(slot => !slots.some(previous => previous.category === slot.category));
      const chosen = pick(diverse.length ? diverse : available, random);
      slots.push({ ...chosen, id: `b${index}` });
      available.splice(available.indexOf(chosen), 1);
    }
    party = { mode, slots, maxAnswers: 5, targets: {} };
  } else if (mode === 'matching') {
    const chosen = pick(pairs(3), random);
    party = { mode, slots: [{ ...chosen, id: 'word' }], maxAnswers: 1, targets: {} };
  } else if (mode === 'forbidden') {
    const eligible=forbiddenPrompts();
    const fresh=eligible.filter(prompt=>!match.previousCategories.slice(-2).includes(prompt.category));
    const chosen = pick(fresh.length?fresh:eligible, random);
    party = { mode, slots: Array.from({ length: 3 }, (_, index) => ({ id: `w${index}`, category: chosen.category })),
      forbiddenLetter: chosen.letter, maxAnswers: 3, targets: {} };
  } else if (mode === 'challenge') {
    const category = pick(candidates(match, 7), random);
    party = { mode, slots: Array.from({ length: 7 }, (_, index) => ({ id: `w${index}`, category })), maxAnswers: 7, targets: {} };
  } else {
    const categories = DETECTIVE_CATEGORIES.filter(category => partyWordPool(category)
      .filter(word => word.length >= 2 && word.length <= 18).length >= 10);
    const fresh = categories.filter(id => !match.previousCategories.slice(-2).includes(id));
    const category = pick(fresh.length ? fresh : categories, random);
    const secret = pick(partyWordPool(category).filter(word => word.length >= 2 && word.length <= 18), random);
    const clueGiverId = match.players[(match.round - 1) % match.players.length]?.id;
    if (!clueGiverId) throw new Error('ต้องมีผู้เล่นอย่างน้อย 2 คน');
    party = { mode, slots: [{ id: 'guess', category }], maxAnswers: 1, targets: {},
      detective: { clueGiverId, stage: 1, clues: [], secret, guesses: {}, solved: {} } };
  }
  match.party = party;
  match.tail = undefined;
  match.letter = mode === 'matching' ? party.slots[0].letter || '' : '';
  match.categories = party.slots.map(slot => slot.id);
  match.topicCategory = undefined;
  match.previousCategories.push(...new Set(party.slots.map(slot => slot.category)));
  match.previousLetters.push(...party.slots.flatMap(slot => slot.letter ? [slot.letter] : []));
  match.deadline = now + match.settings.seconds * 1000;
}

type CheckableParty = Pick<PartySnapshot, 'mode' | 'slots' | 'forbiddenLetter'>;
/** Validate one slot independently, before considering another slot's answer. */
function basePartyAnswer(party: CheckableParty, slotId: string, value: unknown): PartyAnswerFeedback {
  const word = normalizeAnswer(value);
  if (!word) return { status: 'empty', message: 'พิมพ์คำตอบของคุณ' };
  const slot = party.slots.find(item => item.id === slotId);
  if (!slot || party.mode === 'detective') return { status: 'invalid', message: 'ช่องคำตอบไม่ถูกต้อง' };
  if (isInappropriateLanguage(word) || isBlockedStandaloneAnswer(word))
    return { status: 'invalid', message: 'กรุณาใช้คำที่เหมาะสม' };
  if (party.forbiddenLetter && containsForbidden(word, slot.category, party.forbiddenLetter))
    return { status: 'invalid', message: `คำนี้มีตัวอักษรต้องห้าม “${party.forbiddenLetter}”` };
  if (slot.letter && wordInitialForCategory(word, slot.category) !== slot.letter)
    return { status: 'invalid', message: `คำต้องขึ้นต้นด้วย “${slot.letter}”` };
  if (!validCategoryWord(word, slot.category))
    return { status: 'invalid', message: 'ยังไม่พบคำนี้ในหมวดที่กำหนด' };
  return { status: 'accepted', message: 'คำถูกต้อง · บันทึกให้อัตโนมัติ' };
}

/** Public validation uses the same reviewed dictionary, never the detective secret. */
export function checkPartyAnswer(party: CheckableParty, slotId: string, value: unknown,
  answers: Record<string, string> = {}): PartyAnswerFeedback {
  const feedback=basePartyAnswer(party,slotId,value);
  if(feedback.status!=='accepted')return feedback;
  const word=normalizeAnswer(value);
  const slot=party.slots.find(item=>item.id===slotId)!;
  const canonical = canonicalAnswer(word, slot.category);
  const previous = party.slots.slice(0, party.slots.findIndex(item => item.id === slotId));
  if (previous.some(other => normalizeAnswer(answers[other.id]) &&
    basePartyAnswer(party,other.id,answers[other.id]).status==='accepted' &&
    canonicalAnswer(answers[other.id], other.category) === canonical))
    return { status: 'invalid', message: 'ใช้คำนี้ในช่องก่อนหน้าแล้ว' };
  return feedback;
}

function requireRound(match: Match, data: Record<string, unknown>): PartyState {
  if (!match.party || match.phase !== 'playing') throw new Error('โหมดนี้ไม่ได้อยู่ระหว่างเล่น');
  if (String(data.__round ?? '') !== String(match.round)) throw new Error('รอบนี้เปลี่ยนไปแล้ว กรุณารอข้อมูลล่าสุด');
  return match.party;
}
function inputRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
function safeInput(value: unknown): string {
  const word = normalizeAnswer(value);
  return isInappropriateLanguage(word) || isBlockedStandaloneAnswer(word) ? '' : word;
}
function normalizedClue(value: unknown): string {
  return typeof value === 'string' ? value.normalize('NFC').replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ').trim().slice(0, 160) : '';
}
function compact(value: string): string {
  return value.toLocaleLowerCase('th').replace(/[^\p{L}\p{M}\p{N}]/gu, '');
}
/** All player/stage/round checks occur on the server before changing private state. */
export function applyPartyAction(match: Match, action: string, userId: string, now: number, raw: unknown): void {
  const data = inputRecord(raw);
  const party = requireRound(match, data);
  if (now >= match.deadline) throw new Error('หมดเวลาของช่วงนี้แล้ว');
  if (action === 'challenge-target') {
    if (party.mode !== 'challenge') throw new Error('เลือกเป้าหมายได้เฉพาะโหมดท้าคำ');
    if (party.targets[userId]) throw new Error('ยืนยันเป้าหมายแล้ว เปลี่ยนระหว่างรอบไม่ได้');
    const target = Number(data.target);
    if (target !== 3 && target !== 5 && target !== 7) throw new Error('เลือกเป้าหมาย 3, 5 หรือ 7 คำ');
    if (Object.values(match.submissions[userId] || {}).some(Boolean)) throw new Error('ต้องเลือกเป้าหมายก่อนพิมพ์คำ');
    party.targets[userId] = target;
    return;
  }
  if (action === 'party-draft') {
    if (party.mode === 'detective') throw new Error('โหมดนักสืบใช้ปุ่มส่งคำใบ้หรือส่งคำทาย');
    const target = party.targets[userId];
    if (party.mode === 'challenge' && !target) throw new Error('เลือกเป้าหมายก่อนเริ่มตอบคำ');
    const allowed = party.slots.slice(0, party.mode === 'challenge' ? target : party.slots.length);
    const allowedIds = new Set(allowed.map(slot => slot.id));
    const nonempty = Object.entries(data).filter(([key, value]) => !key.startsWith('__') && normalizeAnswer(value));
    if (nonempty.some(([key]) => !allowedIds.has(key))) throw new Error('ช่องคำตอบอยู่นอกโจทย์ของรอบนี้');
    if (nonempty.length > (target || party.maxAnswers)) throw new Error(`ตอบได้ไม่เกิน ${target || party.maxAnswers} คำ`);
    match.submissions[userId] = Object.fromEntries(allowed.map(slot => [slot.id, safeInput(data[slot.id])]));
    return;
  }
  const detective = party.detective;
  if (party.mode !== 'detective' || !detective) throw new Error('ใช้คำสั่งนี้ได้เฉพาะโหมดนักสืบ');
  if (String(data.__stage ?? '') !== String(detective.stage)) throw new Error('ช่วงคำใบ้เปลี่ยนไปแล้ว กรุณารอข้อมูลล่าสุด');
  if (action === 'detective-clue') {
    if (detective.clueGiverId !== userId) throw new Error('เฉพาะผู้ใบ้คำรอบนี้เท่านั้นที่ส่งคำใบ้ได้');
    if (detective.clues.some(clue => clue.stage === detective.stage)) throw new Error('ช่วงนี้ส่งคำใบ้ไปแล้ว');
    const text = normalizedClue(data.text);
    if (text.length < 2) throw new Error('กรุณาเขียนคำใบ้อย่างน้อย 2 ตัวอักษร');
    if (isInappropriateLanguage(text)||isBlockedStandaloneAnswer(text)) throw new Error('กรุณาใช้คำใบ้ที่เหมาะสม');
    const category = party.slots[0].category;
    const canonical=canonicalAnswer(detective.secret,category);
    const aliases=(WORD_BANK[category]||[]).filter(word=>canonicalAnswer(word,category)===canonical);
    const answerForms = [detective.secret,canonical,...aliases].map(compact).filter(Boolean);
    if (answerForms.some(answer => compact(text).includes(answer))) throw new Error('คำใบ้ต้องไม่มีคำเฉลยอยู่ในข้อความ');
    detective.clues.push({ stage: detective.stage, text });
    return;
  }
  if (action !== 'detective-guess') throw new Error('UNKNOWN_ACTION');
  if (detective.clueGiverId === userId) throw new Error('ผู้ใบ้คำไม่สามารถทายคำของตนเองได้');
  if (detective.solved[userId]) throw new Error('คุณทายถูกแล้ว รอเฉลยพร้อมเพื่อนได้เลย');
  if (!detective.clues.some(clue => clue.stage === detective.stage)) throw new Error('รอผู้ใบ้ส่งคำใบ้ของช่วงนี้ก่อน');
  const guesses = detective.guesses[userId] || [];
  if (guesses.some(guess => guess.stage === detective.stage)) throw new Error('ทายได้หนึ่งครั้งต่อช่วงคำใบ้');
  const word = normalizeAnswer(data.word);
  if (!word || isInappropriateLanguage(word) || isBlockedStandaloneAnswer(word)) throw new Error('กรุณาพิมพ์คำทายที่เหมาะสม');
  const category = party.slots[0].category;
  const correct = canonicalAnswer(word, category) === canonicalAnswer(detective.secret, category);
  const points = correct ? 4 - detective.stage : 0;
  detective.guesses[userId] = [...guesses, { stage: detective.stage, word, correct, points }];
  if (correct) detective.solved[userId] = points;
}

/** Returns true exactly when the whole party round must settle. */
export function partyRoundDue(match: Match, now: number): boolean {
  const party = match.party;
  if (!party || match.phase !== 'playing') return false;
  const detective = party.detective;
  if (!detective) return now >= match.deadline;
  if (!match.players.some(player => player.id === detective.clueGiverId) || match.players.length < 2) return true;
  const guessers=match.players.filter(player=>player.id!==detective.clueGiverId);
  if(guessers.length>0 && guessers.every(player=>detective.solved[player.id]))return true;
  while (now >= match.deadline && detective.stage < 3) {
    detective.stage = (detective.stage + 1) as DetectiveStage;
    match.deadline += match.settings.seconds * 1000;
  }
  return now >= match.deadline;
}

export function scorePartyRound(match: Match): { entries: RoundEntry[]; result: PartyResult } {
  const party = match.party!;
  const result: PartyResult = { mode: party.mode, slots: party.slots.map(slot => ({ ...slot })),
    maxAnswers: party.maxAnswers, forbiddenLetter: party.forbiddenLetter, bonusPoints: {} };
  if (party.detective) {
    const detective = party.detective;
    result.secret = detective.secret;
    result.clueGiverId = detective.clueGiverId;
    result.clues = detective.clues.map(clue => ({ ...clue }));
    result.guesses = Object.fromEntries(match.players.map(player => [player.id,
      (detective.guesses[player.id] || []).map(guess => ({ ...guess }))]));
    const entries = match.players.map(player => {
      const points = detective.solved[player.id] || 0;
      const bonus = player.id === detective.clueGiverId
        ? Math.min(3, match.players.filter(person => detective.solved[person.id]).length) : 0;
      result.bonusPoints[player.id] = bonus;
      const guesses = detective.guesses[player.id] || [];
      const word = guesses.find(guess => guess.correct)?.word || guesses.at(-1)?.word || '';
      return { id: player.id, name: player.name, answers: { guess: word }, perCategory: { guess: points }, points: points + bonus };
    });
    return { entries, result };
  }
  const prepared = match.players.map(player => {
    const allowed = party.slots.slice(0, party.mode === 'challenge' ? party.targets[player.id] || 0 : party.slots.length);
    const answers = Object.fromEntries(allowed.map(slot => [slot.id, safeInput(match.submissions[player.id]?.[slot.id])]));
    const accepted: Record<string, string> = {};
    for (const slot of allowed) {
      if (checkPartyAnswer(party, slot.id, answers[slot.id], answers).status === 'accepted')
        accepted[slot.id] = canonicalAnswer(answers[slot.id], slot.category);
    }
    return { player, answers, accepted };
  });
  if (party.mode === 'bingo') result.lineCompletions = {};
  if (party.mode === 'challenge') result.targets = { ...party.targets };
  const entries = prepared.map(({ player, answers, accepted }) => {
    const perCategory: Record<string, number> = {};
    for (const slot of party.slots) {
      const word = accepted[slot.id];
      if (!word) { perCategory[slot.id] = 0; continue; }
      if (party.mode === 'matching') {
        perCategory[slot.id] = prepared.filter(other => other.player.id !== player.id && other.accepted[slot.id] === word).length;
      } else if (party.mode === 'challenge') {
        perCategory[slot.id] = 1;
      } else {
        const duplicate = prepared.some(other => other.player.id !== player.id &&
          (party.mode === 'bingo' ? other.accepted[slot.id] === word : Object.values(other.accepted).includes(word)));
        perCategory[slot.id] = duplicate ? 1 : 2;
      }
    }
    let bonus = 0;
    if (party.mode === 'bingo') {
      const lines = BINGO_LINES.filter(line => line.every(index => accepted[party.slots[index].id]));
      result.lineCompletions![player.id] = lines.map(line => [...line]);
      bonus = lines.length * 3;
    } else if (party.mode === 'challenge') {
      const target = party.targets[player.id];
      if (target && Object.keys(accepted).length >= target) bonus = CHALLENGE_BONUSES[target];
    }
    result.bonusPoints[player.id] = bonus;
    return { id: player.id, name: player.name, answers, perCategory,
      points: Object.values(perCategory).reduce((sum, value) => sum + value, 0) + bonus };
  });
  return { entries, result };
}

/** Explicit projection; secrets and other players' drafts cannot enter by object spread. */
export function partySnapshot(match: Match, viewerId?: string): PartySnapshot | undefined {
  const party = match.party;
  if (!party) return undefined;
  const member = !!viewerId && match.players.some(player => player.id === viewerId);
  const revealed = match.phase === 'review' || match.phase === 'final';
  const view: PartySnapshot = { mode: party.mode, slots: party.slots.map(slot => ({ ...slot })),
    maxAnswers: party.mode === 'challenge' && member ? party.targets[viewerId!] || 7 : party.maxAnswers,
    forbiddenLetter: party.forbiddenLetter,
    myAnswers: member ? { ...(match.submissions[viewerId!] || {}) } : {} };
  if (member && party.targets[viewerId!]) view.myTarget = party.targets[viewerId!];
  if (party.detective) {
    const detective = party.detective;
    view.detective = { clueGiverId: detective.clueGiverId, stage: detective.stage,
      clues: detective.clues.map(clue => ({ ...clue })), solvedIds: Object.keys(detective.solved),
      myGuesses: member ? (detective.guesses[viewerId!] || []).map(guess => ({ ...guess })) : [] };
    if (revealed || (member && detective.clueGiverId === viewerId)) view.detective.secret = detective.secret;
  }
  if (revealed && party.result) view.result = structuredClone(party.result);
  return view;
}
