import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import postcss from 'postcss';

const source = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
const components = readFileSync(new URL('../src/game-ui.tsx', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const css = postcss.parse(styles);
function rulesFor(selector, globalOnly = false) {
  const matches = [];
  css.walkRules(rule => {
    if (rule.selectors.includes(selector) && (!globalOnly || rule.parent.type === 'root')) matches.push(rule);
  });
  return matches;
}
function declaration(selector, property, globalOnly = true) {
  let value;
  for (const rule of rulesFor(selector, globalOnly)) {
    rule.walkDecls(property, item => { value = item.value; });
  }
  return value;
}


test('homepage keeps room controls and removes redundant feature pills', () => {
  assert.match(source, /className="room-mode-switch"/);
  assert.match(source, /สร้างห้อง<\/button>/);
  assert.match(source, /เข้าร่วมห้อง<\/button>/);
  assert.doesNotMatch(source, /className="feature-chips"/);
  assert.doesNotMatch(source, /className="divider-word"|className="join-benefits"/);
  assert.doesNotMatch(source, /เล่นง่าย ๆ|เพื่อนเห็นห้องและกดเข้าร่วม/);
  assert.doesNotMatch(styles, /\.join-benefits|\.divider-word/);
});

test('round letter and live countdown stay pinned on every screen', () => {
  assert.match(source, /game-layout-playing/);
  assert.match(source, /topbar-playing/);
  assert.match(source, /className="challenge-banner" ref=\{challengeBannerRef\}/);
  assert.match(source, /className="time-box"/);
  assert.equal(declaration('.game-layout-playing .challenge-banner', 'position'), 'sticky');
  assert.match(declaration('.game-layout-playing .challenge-banner', 'top'), /safe-area-inset-top/);
  assert.equal(declaration('.app-shell', 'overflow'), 'clip');
  assert.ok(!['auto', 'scroll', 'hidden'].includes(declaration('.game-main', 'overflow')));
});

test('homepage illustration is in document flow without an obsolete decorative gap', () => {
  assert.match(components, /className="word-playground"/);
  assert.match(components, /className="home-steps"/);
  assert.doesNotMatch(components, /floating-letters/);
  assert.doesNotMatch(styles, /\.floating-letters/);
  assert.notEqual(declaration('.word-playground', 'position'), 'absolute');
});

test('room setup grows with its content and keeps accessible setting triggers', () => {
  assert.match(source, /className="room-intro"/);
  assert.match(source, /className="room-mode-content"/);
  for (const selector of ['.room-mode-content', '.room-intro']) {
    for (const rule of rulesFor(selector)) {
      rule.walkDecls('height', item => assert.doesNotMatch(item.value, /^\d+px$/, selector+' must not clip translated or enlarged text'));
    }
  }
  assert.ok(parseFloat(declaration('.settings-choice-trigger', 'min-height')) >= 44);
  assert.equal(declaration('html', 'scrollbar-gutter'), 'stable');
});

test('audio messages float outside main and are dismissed without layout shift', () => {
  assert.match(source, /className="audio-toast-region" aria-live="polite"/);
  assert.match(source, /window\.setTimeout\(\(\)=>setAudioNotice\(/);
  assert.match(source, /3200\)/);
  assert.equal(declaration('.audio-toast-region', 'position'), 'fixed');
  assert.equal(declaration('.audio-toast-region', 'pointer-events'), 'none');
  assert.doesNotMatch(source, /<main className="container">\s*\{audioNotice/);
});

test('idle home does not update the entire React page every 250ms', () => {
  assert.doesNotMatch(source, /setInterval\(\(\)=>setNow\(Date\.now\(\)\),250\)/);
  assert.match(source, /if\(game\?\.phase!=='playing' && game\?\.phase!=='review'\)return/);
  assert.match(source, /game\.phase==='playing'&&game\.timeRush\?250:1000/);
});

test('network polling skips redundant data and does not overlap requests', () => {
  assert.match(source, /next\.revision<=current\.current\.revision/);
  assert.match(source, /sameRoomListings\(previous,value as PublicRoom\[\]\)/);
  assert.match(source, /if\(!client \|\| game \|\| mode!=='join'\)return/);
  assert.match(source, /if\(stopped \|\| refreshing \|\| document\.hidden \|\| !navigator\.onLine \|\|/);
  assert.match(source, /const answerStates=useMemo\(/);
});

test('create and join tabs remain fully tappable on small screens', () => {
  assert.match(source, /onClick=\{\(\)=>\{setMode\('create'\);setError\(''\);\}\}/);
  assert.match(source, /onClick=\{\(\)=>\{setMode\('join'\);setError\(''\);\}\}/);
  assert.ok(parseFloat(declaration('.room-mode', 'min-height')) >= 44);
  assert.equal(declaration('.room-mode', 'touch-action'), 'manipulation');
  assert.equal(declaration('.room-mode-switch', 'isolation'), 'isolate');
});

test('name field flags invalid nicknames immediately and blocks room actions',()=>{
  assert.match(source,/nicknameValidationMessage\(name\.trim\(\)\.slice\(0,18\)\)/);
  assert.match(source,/aria-invalid=\{Boolean\(invalidNicknameMessage\)\}/);
  assert.match(source,/id="nickname-validation"/);
  assert.match(source,/className="nickname-validation-slot"/);
  assert.match(source,/disabled=\{working\|\|status!=='ready'\|\|Boolean\(invalidNicknameMessage\)\}/);
  assert.ok(parseFloat(declaration('.nickname-validation-slot', 'min-height')) >= 18);
});


test('final rematch vote floats at exactly the skip-time location and keeps live vote count',()=>{
  assert.match(source,/game\.phase==='final'\?<button type="button" className="skip-time-floating rematch-floating"/);
  assert.match(source,/onClick=\{\(\)=>void vote\('rematch'\)\}/);
  assert.match(source,/<strong>\{rematchCount\}\/\{game\.players\.length\}<\/strong>/);
  assert.match(source,/disabled=\{hasRematched\|\|working\}/);
  assert.doesNotMatch(source,/className="primary-btn rematch-vote"/);
  assert.equal(declaration('.skip-time-floating', 'position'), 'fixed');
  assert.match(declaration('.skip-time-floating', 'right'), /safe-area-inset-right/);
  assert.match(declaration('.skip-time-floating', 'bottom'), /safe-area-inset-bottom/);
  assert.ok(Number(declaration('.modal-backdrop', 'z-index')) > Number(declaration('.skip-time-floating', 'z-index')));
  assert.ok(Number(declaration('.custom-popup-backdrop', 'z-index')) > Number(declaration('.skip-time-floating', 'z-index')));
});

test('every new round scrolls the first answer into view below the mobile sticky banner',()=>{
  assert.match(source,/const firstAnswerRef = useRef<HTMLElement\|null>\(null\)/);
  assert.match(source,/const lastScrolledRoundRef = useRef\(''\)/);
  assert.match(source,/const key=game\.roomId\+':'\+game\.round/);
  assert.match(source,/ref=\{index===0\?element=>\{firstAnswerRef\.current=element;\}:undefined\}/);
  assert.match(source,/firstInputRef=\{firstAnswerRef\}/);
  assert.match(source,/target\.scrollIntoView\(\{/);
  assert.match(source,/block:'start',inline:'nearest'/);
  assert.match(source,/window\.requestAnimationFrame\(\(\)=>\{/);
  assert.match(source,/window\.cancelAnimationFrame\(frame\)/);
  assert.match(source,/if\(game\?\.phase!=='playing'\)\{\s*lastScrolledRoundRef\.current=''/);
  assert.doesNotMatch(source,/firstAnswerRef\.current\?\.focus\(/);
  assert.match(declaration('.game-layout-playing .answer-item:first-child', 'scroll-margin-top'), /safe-area-inset-top/);
});

test('phone and tablet inputs avoid Safari focus zoom',()=>{
  for (const selector of ['.join-card input', '.answer-input-wrap input']) {
    const sizes = rulesFor(selector).flatMap(rule => rule.nodes.filter(node => node.prop === 'font-size').map(node => node.value));
    assert.ok(sizes.length, selector+' must declare readable input text');
    for (const size of sizes) assert.ok(parseFloat(size) >= 16, selector+' must remain at least 16px');
  }
});

test('new-round auto scroll measures the actual sticky banner height on every viewport',()=>{
  assert.match(source,/const challengeBannerRef = useRef<HTMLDivElement\|null>\(null\)/);
  assert.match(source,/const banner=challengeBannerRef\.current/);
  assert.match(source,/window\.getComputedStyle\(banner\)\.top/);
  assert.match(source,/banner\.getBoundingClientRect\(\)\.height\+stickyTop\+12/);
  assert.match(source,/const marginTop=Math\.ceil\(/);
  assert.match(source,/target\.style\.scrollMarginTop=marginTop\+'px'/);
  assert.match(source,/lastScrolledRoundRef\.current=key/);
  assert.match(source,/target\.scrollIntoView\(\{/);
  assert.doesNotMatch(source,/firstAnswerRef\.current\?\.focus\(/);
});


test('room owner setting choices autosave immediately, without a separate save button',()=>{
  assert.match(source,/function updateRoomSetting\(field:SettingKey,value:GameSettings\[SettingKey\]\)/);
  assert.match(source,/<GameModePicker[^>]*onChange=\{value=>updateRoomSetting\('mode',value\)\}/);
  assert.match(components,/aria-pressed=\{mode === value\}/);
  assert.doesNotMatch(components,/mode !== 'category'/);
  assert.match(source,/onClick=\{\(\)=>\{updateRoomSetting\(activeChoice.field,value\);closeCustomDialog\(\);\}\}/);
  assert.match(source,/const saver=createRoomSettingsSaver<GameSettings>\(/);
  assert.match(source,/const result=await call\('settings',roomId,undefined,undefined,value\)/);
  assert.match(source,/await roomSettingsSaverRef.current.saver.waitForIdle\(\)/);
  assert.match(source,/const next=await call\(action,game.roomId,undefined,undefined,draftSettingsRef.current\)/);
  assert.doesNotMatch(source,/ownerAction\('settings'\)/);
  assert.doesNotMatch(source,/>บันทึกการตั้งค่า<\/button>/);
  assert.match(source,/settings-auto-save-\$\{roomSettingsStatus\}[^\n]+role="status" aria-live="polite"/);
  assert.match(source,/เปลี่ยนกติกาแล้ว ทุกคนต้องกดพร้อมใหม่/);
  assert.ok(parseFloat(declaration('.settings-auto-save', 'min-height')) >= 24);
});

test('new round preserves current viewport before React replaces the review and then animates smoothly',()=>{
  const acceptStart=source.indexOf('const accept=useCallback(');
  const setGame=source.indexOf('current.current=next;setGame(next)',acceptStart);
  const reserve=source.indexOf("document.body.style.minHeight=Math.ceil(",acceptStart);
  assert.ok(acceptStart>=0&&reserve>acceptStart&&reserve<setGame,
    'reserve old document height before committing the next round');
  assert.match(source,/document\.documentElement\.style\.overflowAnchor='none'/);
  assert.match(source,/useLayoutEffect\(\(\)=>\{/);
  assert.match(source,/const startY=window\.scrollY/);
  assert.match(source,/const destination=Math\.max\(0,Math\.min\(maximum,/);
  assert.match(source,/const pageBottom=document\.querySelector\('\.app-shell'\)/);
  assert.match(source,/const eased=1-Math\.pow\(1-t,3\)/);
  assert.match(source,/window\.scrollTo\(0,startY\+distance\*eased\)/);
  assert.match(source,/window\.requestAnimationFrame\(step\)/);
  assert.doesNotMatch(source,/window\.scrollTo\(\{top:0/);
});

test('auto-scroll yields to user interaction and respects reduced motion',()=>{
  assert.match(source,/window\.addEventListener\('touchstart',userInterrupt/);
  assert.match(source,/window\.addEventListener\('wheel',userInterrupt/);
  assert.match(source,/window\.addEventListener\('pointerdown',userInterrupt/);
  assert.match(source,/window\.removeEventListener\('wheel',userInterrupt\)/);
  assert.match(source,/roundScrollAnimationRef\.current\?\.cancel\(\)/);
  assert.match(source,/prefers-reduced-motion: reduce/);
  assert.match(source,/target\.scrollIntoView\(\{behavior:'auto',block:'start',inline:'nearest'\}\)/);
  assert.match(source,/document\.body\.style\.minHeight=priorMinHeight/);
});

test('weak clients fetch authoritative round on timer expiration and recover from stalled reads',()=>{
  assert.match(source,/const lastDeadlineProbeRef=useRef\(''\)/);
  assert.match(source,/refreshGameRef\.current\(\)/);
  assert.match(source,/lastDeadlineProbeRef\.current=key/);
  assert.match(source,/pendingNetworkRequests>=2/);
  assert.match(source,/Promise\.race\(\[request,timeoutResult\]\)/);
  assert.match(source,/12000\)/);
  assert.match(source,/window\.addEventListener\('online',onResume\)/);
  assert.match(source,/heartbeatPending/);
  assert.match(source,/กำลังซิงค์รอบถัดไป/);
  assert.match(source,/เครือข่ายช้า · กำลังตามรอบ/);
  assert.doesNotMatch(source,/setInterval\(refresh,2000\)/);
});
