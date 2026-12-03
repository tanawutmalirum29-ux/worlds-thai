import test from 'node:test';
import assert from 'node:assert/strict';
import { WORD_BANK } from '../amplify/functions/game/dictionary.ts';
import { DECEMBER_VOCABULARY_20261203 } from '../amplify/functions/game/december-vocabulary-20261203.ts';
import { canonicalAnswer, eligibleCategories, normalizeAnswer, validAnswer, validCategoryWord, wordInitialForCategory } from '../amplify/functions/game/logic.ts';
import { isInappropriateLanguage, isBlockedStandaloneAnswer } from '../amplify/functions/game/moderation.ts';

test('December vocabulary registers 3157 distinct Thai answers across 20 existing categories', () => {
  const batch = Object.entries(DECEMBER_VOCABULARY_20261203);
  assert.equal(batch.length, 20);
  assert.equal(batch.flatMap(([, words]) => words).length, 3157);
  const allWords = new Map<string, number>();
  for (const words of Object.values(WORD_BANK)) {
    for (const word of words) {
      const key = normalizeAnswer(word).toLocaleLowerCase('th');
      allWords.set(key, (allWords.get(key) ?? 0) + 1);
    }
  }
  const batchWords = new Set<string>();
  let playable = 0;
  for (const [category, words] of batch) {
    assert.ok(Object.hasOwn(WORD_BANK, category), category);
    const canonicalCounts = new Map<string, number>();
    for (const word of WORD_BANK[category]) {
      const key = canonicalAnswer(word, category);
      canonicalCounts.set(key, (canonicalCounts.get(key) ?? 0) + 1);
    }
    for (const word of words) {
      const label = category + '/' + word;
      assert.equal(normalizeAnswer(word), word, 'normalization: ' + label);
      assert.match(word, /^[ก-๙]+$/u, 'Thai spelling characters: ' + label);
      assert.ok(word.length >= 2 && word.length <= 48, 'length: ' + label);
      assert.ok(!batchWords.has(word), 'batch duplicate: ' + label);
      batchWords.add(word);
      assert.equal(allWords.get(word), 1, 'literal collision: ' + label);
      assert.equal(canonicalCounts.get(canonicalAnswer(word, category)), 1, 'canonical collision: ' + label);
      assert.equal(isInappropriateLanguage(word), false, 'moderation: ' + label);
      assert.equal(isBlockedStandaloneAnswer(word), false, 'blocked: ' + label);
      assert.ok(WORD_BANK[category].includes(word), 'missing: ' + label);
      assert.equal(validCategoryWord(word, category), true, 'category validation: ' + label);
      const initial = wordInitialForCategory(word, category);
      assert.match(initial, /^[ก-ฮ]$/u, 'initial: ' + label);
      const eligible = eligibleCategories(initial).includes(category);
      assert.equal(validAnswer(word, initial, category), eligible, 'letter validation: ' + label);
      if (eligible) playable++;
    }
  }
  assert.ok(playable >= Math.floor(3157 * 0.9), 'most new answers must be playable in letter-based modes');
});

test('December expansion preserves category-specific prefix rules', () => {
  assert.equal(wordInitialForCategory('ปลากระทิงลาย', 'fish'), 'ก');
  assert.equal(canonicalAnswer('ปลากระทิงลาย', 'fish'), 'กระทิงลาย');
  assert.equal(wordInitialForCategory('นกกะเต็นน้อยธรรมดา', 'bird'), 'ก');
  assert.equal(wordInitialForCategory('ดอกจำปูน', 'flower'), 'จ');
  assert.equal(wordInitialForCategory('ผักกาดหอมคอส', 'vegetable'), 'ก');
});
