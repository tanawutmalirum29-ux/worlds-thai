import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source=readFileSync(new URL('../src/main.tsx',import.meta.url),'utf8');
const home=readFileSync(new URL('../src/home-screen.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../src/style.css',import.meta.url),'utf8');

test('waiting room teaches everyone the rules and restricts settings and start to the owner',()=>{
  assert.match(source,/<GameTutorial mode=\{tutorialMode\}/);
  assert.match(source,/isOwner\?<details className="lobby-room-settings"/);
  assert.match(source,/<p className="lobby-host-caption">เจ้าของห้อง:/);
  assert.match(source,/isOwner\?<button[^>]+disabled=\{working\|\|!everyoneReady\}/);
  assert.match(source,/พร้อมแล้ว รอเจ้าของห้อง/);
});

test('exit only leaves the game after custom confirmation',()=>{
  assert.match(source,/className="exit-btn" onClick=\{e=>\{openerRef.current=e.currentTarget;setExitConfirm\(true\);\}\}/);
  assert.match(source,/role="alertdialog" aria-modal="true"/);
  assert.match(source,/className="popup-cancel" data-initial-focus onClick=\{closeCustomDialog\}/);
  assert.match(source,/className="popup-danger" onClick=\{confirmExit\}/);
  assert.match(source,/function confirmExit\(\)\{\s*setExitConfirm\(false\);\s*void leave\(\);/);
});

test('both room screens use the same CSS selection popup, not OS select',()=>{
  assert.match(source,/settingFields=\{settingFields\}/);
  assert.match(home,/<div className="settings-grid home-settings">\{settingFields\}/);
  assert.match(source,/<div className="settings-grid">\{settingFields\}/);
  assert.doesNotMatch(source,/<select\b/);
  assert.doesNotMatch(home,/<select\b/);
  assert.match(source,/SETTINGS_CHOICES\.filter/);
  assert.match(source,/if\(draftSettings\.mode==='tail'\)return choice\.field==='seconds'/);
  assert.match(source,/if\(choice\.field==='categories'\)return !draftSettings\.mode\|\|draftSettings\.mode==='letter'\|\|draftSettings\.mode==='category'/);
  assert.match(source,/activeChoice\.options\.map/);
  assert.match(source,/aria-pressed=\{value===draftSettings\[activeChoice.field\]\}/);
  assert.match(source,/updateRoomSetting\(activeChoice.field,value\)/);
  assert.match(css,/\.custom-popup-backdrop[^{}]*\{[^}]*position:\s*fixed/);
  assert.match(css,/\.custom-popup-options\s*\{[^}]*display:\s*grid/);
});

test('dialog supports keyboard Escape and traps Tab focus',()=>{
  assert.match(source,/event.key==='Escape'/);
  assert.match(source,/event.key==='Tab'/);
  assert.match(source,/openerRef\.current\?\.focus\(\)/);
});
