import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {encodeGamePayload} from '../src/rooms.ts';

test('AWSJSON variables use JSON serialization',()=>{
  const payload=encodeGamePayload({animal:'เสือ'},{rounds:3,categories:5,seconds:40});
  assert.deepEqual(JSON.parse(payload.answers!),{animal:'เสือ'});
  assert.deepEqual(JSON.parse(payload.settings!),{rounds:3,categories:5,seconds:40});
  assert.deepEqual(encodeGamePayload(),{});
});
test('join flow displays public room list and does not require links or codes',()=>{
  const ui=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
  const home=readFileSync(new URL('../src/home-screen.tsx',import.meta.url),'utf8');
  assert.match(ui,/api\.queries\.listRooms\(/);
  assert.match(ui,/setInterval\(\(\)=>void refreshRooms\(\),3000\)/);
  assert.match(home,/onClick=\{\(\) => onJoin\(room\.roomId\)\}/);
  assert.match(home,/className="public-room-heading"/);
  assert.match(home,/rooms\.slice\(visiblePage \* pageSize/);
  assert.match(home,/aria-label="ห้องก่อนหน้า"/);
  assert.match(home,/aria-label="ห้องถัดไป"/);
  assert.doesNotMatch(ui,/parseInviteUrl|ลิงก์เชิญ|invitation-link|\?match=|onClick=\{share\}/);
});

test('statistics query resolves explicitly and by request',async()=>{
  const {resolveOperation}=await import('../amplify/functions/game/request.ts');
  assert.equal(resolveOperation({fieldName:'getWordStats',arguments:{request:'stats'}}),'getWordStats');
  assert.equal(resolveOperation({arguments:{request:'stats'}}),'getWordStats');
});

test('game UI autosaves drafts and has no submit control',()=>{
  const source=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
  assert.match(source,/call\(state\.party\?'party-draft':'draft',roomId/);
  assert.match(source,/__round:String\(round\)/);
  assert.match(source,/onChange=\{e=>updateWord\(id,e\.target\.value\)\}/);
  assert.match(source,/onBlur=\{\(\)=>void flushDraft\(\)\}/);
  assert.match(source,/draftInFlightRef\.current/);
  assert.match(source,/autosave-\$\{draftStatus\}/);
  assert.doesNotMatch(source,/onClick=\{send\}|call\('submit'/);
  assert.doesNotMatch(source,/ส่งคำตอบแล้ว ✓|ต้องส่งก่อนหมดเวลา/);
});

test('prefix guidance stays with its answer category and does not expose invented answers',()=>{
  const source=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
  const header=source.slice(source.indexOf('className="answer-head"'),source.indexOf('className="answer-list"'));
  const answerRows=source.slice(source.indexOf('className="answer-list"'),source.indexOf('className="masked-answer-panel"'));
  assert.doesNotMatch(header,/answer-category-hint/);
  assert.match(answerRows,/className="answer-category"/);
  assert.match(answerRows,/className="answer-text"/);
  assert.match(answerRows,/className="answer-category-hint"/);
  assert.match(answerRows,/CATEGORY_PREFIX_HINTS\[category\]/);
  assert.match(answerRows,/!game\.topicCategory\|\|index===0/);
  assert.match(answerRows,/ไม่นับ/);
  assert.match(answerRows,/เฉพาะเจาะจง/);
  assert.match(answerRows,/className="answer-input-wrap"/);
  assert.doesNotMatch(answerRows,/ตัวอย่างสมมติ|ขนมจรวดสายรุ้ง|ต้นประกายเมฆ/);
});

test('optional prefix guidance covers all seven special categories',async()=>{
  const {CATEGORY_PREFIX_HINTS}=await import('../src/category-hints.ts');
  for(const [category,prefix] of [
    ['dessert','ขนม'],['tree','ต้น'],['flower','ดอก'],['bird','นก'],
    ['insect','แมลง'],['fish','ปลา'],['vegetable','ผัก']
  ]){
    assert.equal(CATEGORY_PREFIX_HINTS[category]?.prefix,prefix,category+' prefix guidance');
    assert.ok(CATEGORY_PREFIX_HINTS[category]?.generic,category+' generic-name reminder');
  }
});

test('live answer feedback distinguishes banned labels from unknown words',()=>{
  const ui=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
  const styles=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');
  assert.match(ui,/checkAnswerFeedback\(typed,requestedLetter,category\)/);
  assert.match(ui,/feedback.message/);
  assert.match(ui,/feedback.status/);
  assert.doesNotMatch(ui,/state==='wrong-letter'\?'ตัวอักษรต้นไม่ตรง'/);
  assert.match(styles,/\.feedback-forbidden/);
  assert.match(styles,/\.feedback-prefix-not-counted/);
});
