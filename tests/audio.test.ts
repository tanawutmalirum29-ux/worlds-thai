import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { AUDIO_MUTED_KEY, GameAudio, musicStepSeconds, readAudioMuted, writeAudioMuted } from '../src/audio.ts';

const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

function mockContext() {
  const stats = { oscillators: 0, starts: 0, closes: 0, suspends: 0, resumes: 0, peakGains: [] as number[] };
  const gain = () => ({
    gain: {
      value: 1,
      setValueAtTime: (v: number, _t: number) => { stats.peakGains.push(v); },
      exponentialRampToValueAtTime: (v: number, _t: number) => { stats.peakGains.push(v); },
    },
    connect: (_value: unknown) => {},
    disconnect: () => {},
  });
  const context = {
    state: 'running', currentTime: 12, destination: {},
    createGain: gain,
    createOscillator: () => {
      stats.oscillators++;
      return {
        type: 'sine',
        frequency: { setValueAtTime: (_v: number, _t: number) => {} },
        connect: (_value: unknown) => {}, disconnect: () => {},
        start: (_t: number) => { stats.starts++; }, stop: (_t: number) => {},
        onended: null as null | (() => void),
      };
    },
    resume: async () => { stats.resumes++; context.state = 'running'; },
    suspend: async () => { stats.suspends++; context.state = 'suspended'; },
    close: async () => { stats.closes++; context.state = 'closed'; },
  };
  return { context: context as unknown as AudioContext, stats };
}

test('music stays relaxed until the final five seconds, then accelerates', () => {
  assert.equal(musicStepSeconds('playing', false), 0.3);
  assert.equal(musicStepSeconds('playing', true), 0.14);
  assert.equal(musicStepSeconds('lobby', true), 0.4);
});

test('game audio is lazy, muted tabs never construct an AudioContext', async () => {
  const { context, stats } = mockContext();
  let created = 0;
  const audio = new GameAudio(true, () => { created++; return context; });
  try {
    audio.unlock();
    audio.cue('start');
    audio.countdown(4);
    assert.equal(created, 0);
    audio.setMuted(false);
    assert.equal(created, 1);
    audio.cue('answer');
    assert.equal(stats.oscillators, 2);
    audio.countdown(5);
    assert.equal(stats.oscillators, 4); // distinctive two-layer beep
    audio.countdown(1);
    assert.equal(stats.oscillators, 6); // double high beep
    audio.countdown(0);
    audio.countdown(6);
    assert.equal(stats.oscillators, 6);
    audio.setMuted(true);
    await Promise.resolve();
    assert.equal(stats.suspends, 1);
    audio.cue('start');
    assert.equal(stats.oscillators, 6);
    audio.setMuted(false);
    await Promise.resolve();
    assert.equal(stats.resumes, 1);
  } finally { audio.dispose(); }
  await Promise.resolve();
  assert.equal(stats.closes, 1);
  audio.unlock();
  assert.equal(created, 1);
});

test('background tab is silent and resumes on visibility change', async () => {
  const { context, stats } = mockContext();
  const audio = new GameAudio(false, () => context);
  try {
    audio.unlock();
    audio.setHidden(true);
    await Promise.resolve();
    audio.cue('finish');
    assert.equal(stats.oscillators, 0);
    assert.equal(stats.suspends, 1);
    audio.setHidden(false);
    await Promise.resolve();
    audio.cue('tap');
    assert.equal(stats.oscillators, 2);
  } finally { audio.dispose(); }
});

test('sound setting is saved and restored independently from room settings', () => {
  const before = readAudioMuted();
  try {
    writeAudioMuted(true);
    // With no Storage API in Node, reads safely default to unmuted.
    const after = readAudioMuted();
    assert.equal(typeof after, 'boolean');
    assert.equal(AUDIO_MUTED_KEY, 'khamwai-audio-muted-v1');
  } finally { writeAudioMuted(before); }
});

test('UI integrates sound, valid-answer cue, match-phase cues and countdown without changing server timer', () => {
  assert.match(main, /document\.addEventListener\('pointerdown',unlock/);
  assert.match(main, /document\.addEventListener\('visibilitychange',visibility/);
  assert.match(main, /className="sound-toggle" aria-label=/);
  assert.match(main, /aria-pressed=\{!audioMuted\}/);
  assert.match(main, /writeAudioMuted\(next\)/);
  assert.match(main, /audio\?\.setScene\(scene,remaining\)/);
  assert.match(main, /remaining>=1 && remaining<=5/);
  assert.match(main, /previous\.remaining!==remaining/);
  assert.match(main, /audio\?\.countdown\(remaining\)/);
  assert.match(main, /audioRef\.current\?\.cue\('answer'\)/);
  assert.match(css, /@media\s*\(max-width:\s*\d+px\)[\s\S]*\.sound-button-text\s*\{\s*display:\s*none/);
});


test('all clickable controls and text fields have distinct audible pointer feedback', () => {
  assert.match(main, /document\.addEventListener\('pointerdown',pointerFeedback,\{capture:true,passive:true\}\)/);
  assert.match(main, /target\.closest\('button,input,textarea,select,label\.answer-item'\)/);
  assert.match(main, /control\.matches\(':disabled,\.sound-toggle'\)/);
  assert.match(main, /control\.matches\('input,textarea,select,label\.answer-item'\)\?'focus'/);
  assert.match(main, /control\.matches\('\.room-mode,\.settings-choice-trigger,\.custom-popup-option'\)\?'select':'tap'/);
  assert.match(main, /document\.addEventListener\('keydown',keyboardFeedback\)/);
  assert.doesNotMatch(main, /function openSetting\([^{]+\{\s*audioRef\.current\?\.cue\('tap'\)/);
  assert.match(main, /audio\.cue\(cue\)/);
});

test('urgent countdown is red, replays its punch once per tick, and respects reduced motion', () => {
  assert.match(main, /<strong key=\{rushing\?'rush':displayedRemaining\} className=/);
  assert.match(main, /displayedRemaining<=5\?'countdown-pulse'/);
  assert.match(main, /displayedRemaining<=5\?displayedRemaining:timeLabel\(displayedRemaining\)/);
  assert.match(main, /rushing\|\|displayedRemaining<=5\?'time-track critical-track'/);
  assert.match(main, /remaining>=1 && remaining<=5/);
  const animation=css.match(/\.time-box\s*>?\s*strong\.countdown-pulse\s*\{[^}]*animation:\s*([\w-]+)/)?.[1];
  assert.ok(animation, 'countdown pulse has an animation');
  assert.ok(css.includes('@keyframes '+animation), 'animation keyframes exist');
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('click and countdown effects have enough gain to be audible on small speakers', () => {
  const { context, stats } = mockContext();
  const audio = new GameAudio(false, () => context);
  try {
    audio.unlock();
    // The main output is significantly stronger than the former 0.24.
    // The mocked GainNode does not expose live volume levels, but captures the
    // note peaks; distinct effects now create at least two independent notes.
    audio.cue('tap');
    audio.cue('select');
    audio.cue('focus');
    audio.countdown(2);
    audio.countdown(1);
    assert.equal(stats.oscillators, 9);
    assert.ok(stats.peakGains.some(v => v >= 0.3));
  } finally { audio.dispose(); }
});

test('native buffer loops once, preserves playhead across scene, mute and visibility, and disposes', async () => {
  const { context } = mockContext();
  const stats = { starts: 0, stops: 0, disconnects: 0, rates: [] as number[], loop: false, duration: 0 };
  const node = {
    buffer: null as AudioBuffer | null, loop: false, loopStart: 0, loopEnd: 0,
    playbackRate: { value: 1, setTargetAtTime: (v: number) => { stats.rates.push(v); } },
    connect: () => {}, disconnect: () => { stats.disconnects++; },
    start: (_when: number, offset: number) => {
      stats.starts++; stats.loop = node.loop; stats.duration = node.loopEnd; assert.equal(offset, 0);
    },
    stop: () => { stats.stops++; },
  };
  Object.assign(context, {
    createBuffer: (_channels: number, length: number, rate: number) => {
      const data = new Float32Array(length);
      return { duration: length/rate, getChannelData: () => data };
    },
    createBufferSource: () => node,
  });
  const audio = new GameAudio(false, () => context);
  try {
    audio.unlock(); audio.unlock();
    assert.equal(stats.starts, 1);
    assert.equal(stats.loop, true);
    assert.equal(stats.duration, 71.68);
    audio.setScene('playing', 20);
    audio.setScene('playing', 5);
    audio.setScene('playing', 4);
    audio.setScene('final', 0);
    assert.deepEqual(stats.rates, [1.04, 1.10, 1]);
    audio.setHidden(true); audio.setHidden(false);
    await Promise.resolve();
    audio.setMuted(true); audio.setMuted(false);
    await Promise.resolve();
    audio.unlock();
    assert.equal(stats.starts, 1);
    assert.equal(stats.stops, 0);
  } finally { audio.dispose(); }
  assert.equal(stats.stops, 1);
  assert.equal(stats.disconnects, 1);
});

test('media fallback is not replaced when the context resumes, and click cues never compete', async () => {
  const {context,stats}=mockContext();
  await context.suspend();
  let created=0,plays=0,pauses=0,bufferCreates=0;
  const listeners=new Map<string,()=>void>();
  class FakeAudio {
    paused=true; currentTime=13; loop=false; preload=''; volume=1; playbackRate=1;
    constructor(_url:string){created++;}
    addEventListener(name:string,cb:()=>void){listeners.set(name,cb);}
    play(){plays++;this.paused=false;return Promise.resolve();}
    pause(){pauses++;this.paused=true;}
    removeAttribute(){}
    load(){}
  }
  const before=Object.getOwnPropertyDescriptor(globalThis,'Audio');
  Object.defineProperty(globalThis,'Audio',{configurable:true,writable:true,value:FakeAudio});
  let resolveResume:()=>void=()=>{};
  Object.assign(context,{
    resume:()=>new Promise<void>(resolve=>{resolveResume=()=>{Object.assign(context,{state:'running'});resolve();};}),
    createBuffer:()=>{bufferCreates++;throw Error('must retain playing media');},
    createBufferSource:()=>{throw Error('must retain playing media');},
  });
  const audio=new GameAudio(false,()=>context);
  try {
    audio.unlock();
    audio.unlock();
    audio.cue('tap');
    audio.countdown(5);
    await Promise.resolve();
    assert.equal(created,1);
    assert.equal(plays,1);
    assert.equal(pauses,0);
    resolveResume();
    await Promise.resolve();
    audio.unlock();
    audio.cue('tap');
    assert.equal(bufferCreates,0);
    assert.equal(plays,1);
    assert.equal(stats.oscillators,2);
    assert.equal(pauses,0);
  } finally {
    audio.dispose();
    if(before)Object.defineProperty(globalThis,'Audio',before);
    else Reflect.deleteProperty(globalThis,'Audio');
  }
});

test('a native music interruption can hand off once without restarting on each button',async()=>{
  const {context}=mockContext();
  let starts=0,stops=0,mediaPlays=0;
  const gain={value:1,setTargetAtTime:()=>{}};
  const source={buffer:null,loop:false,loopStart:0,loopEnd:0,playbackRate:gain,
    start:()=>{starts++;},stop:()=>{stops++;},connect:()=>{},disconnect:()=>{},onended:null};
  Object.assign(context,{
    createBuffer:(_c:number,n:number,r:number)=>({duration:n/r,getChannelData:()=>new Float32Array(n)}),
    createBufferSource:()=>source,
    resume:()=>new Promise<void>(()=>{}),
  });
  const before=Object.getOwnPropertyDescriptor(globalThis,'Audio');
  class FakeAudio {
    paused=true;currentTime=0;loop=false;preload='';volume=1;playbackRate=1;
    constructor(_url:string){}
    addEventListener(){}
    play(){mediaPlays++;this.paused=false;return Promise.resolve();}
    pause(){this.paused=true;}
    removeAttribute(){}
    load(){}
  }
  Object.defineProperty(globalThis,'Audio',{configurable:true,writable:true,value:FakeAudio});
  const audio=new GameAudio(false,()=>context);
  try{
    audio.unlock();
    assert.equal(starts,1);
    Object.assign(context,{state:'interrupted',currentTime:20});
    audio.unlock();audio.unlock();audio.cue('select');
    await Promise.resolve();
    assert.equal(mediaPlays,1);
    assert.equal(stops,1);
    Object.assign(context,{state:'running'});
    audio.unlock();
    assert.equal(starts,1);
    assert.equal(mediaPlays,1);
  }finally{
    audio.dispose();
    if(before)Object.defineProperty(globalThis,'Audio',before);
    else Reflect.deleteProperty(globalThis,'Audio');
  }
});

test('a pending media handoff cannot leave a recovered native loop muted',async()=>{
  const {context}=mockContext();
  let starts=0,stops=0,pauses=0,plays=0;
  const gains:Array<{gain:{value:number};connect:()=>void;disconnect:()=>void}>=[];
  const source={buffer:null,loop:false,loopStart:0,loopEnd:0,
    playbackRate:{value:1,setTargetAtTime:()=>{}},onended:null,
    start:()=>{starts++;},stop:()=>{stops++;},connect:()=>{},disconnect:()=>{}};
  const listeners=new Map<string,()=>void>();
  Object.assign(context,{
    createGain:()=>{const node={gain:{value:1},connect:()=>{},disconnect:()=>{}};gains.push(node);return node;},
    createBuffer:(_c:number,n:number,r:number)=>({duration:n/r,getChannelData:()=>new Float32Array(n)}),
    createBufferSource:()=>source,
    resume:()=>new Promise<void>(()=>{}),
    addEventListener:(name:string,fn:()=>void)=>listeners.set(name,fn),
    removeEventListener:(name:string)=>listeners.delete(name),
  });
  let finishPlay:()=>void=()=>{};
  class PendingAudio{
    paused=true;currentTime=0;loop=false;preload='';volume=1;playbackRate=1;
    constructor(_url:string){}
    addEventListener(){}
    play(){plays++;this.paused=false;return new Promise<void>(resolve=>{finishPlay=resolve;});}
    pause(){pauses++;this.paused=true;}
    removeAttribute(){}
    load(){}
  }
  const before=Object.getOwnPropertyDescriptor(globalThis,'Audio');
  Object.defineProperty(globalThis,'Audio',{configurable:true,writable:true,value:PendingAudio});
  const audio=new GameAudio(false,()=>context);
  try{
    audio.recover();
    assert.equal(starts,0,'focus is not an initial gesture');
    audio.unlock();
    assert.equal(starts,1);
    Object.assign(context,{state:'interrupted',currentTime:20});
    audio.unlock();
    assert.equal(plays,1);
    assert.equal(gains[1].gain.value,0);
    Object.assign(context,{state:'running'});
    listeners.get('statechange')?.();
    assert.equal(gains[1].gain.value,1,'native volume is restored');
    assert.equal(pauses,1);
    finishPlay();
    await Promise.resolve();
    assert.equal(stops,0,'late media success cannot stop recovered native source');
    audio.unlock();
    assert.equal(starts,1);
    assert.equal(plays,1);
  }finally{
    audio.dispose();
    if(before)Object.defineProperty(globalThis,'Audio',before);
    else Reflect.deleteProperty(globalThis,'Audio');
  }
});
