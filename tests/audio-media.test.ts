import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { synthesizeMusicWav, synthesizeTestWav, synthesizeClickWav } from '../src/audio-media.ts';

import { getMusicPcm, MUSIC_DURATION, MUSIC_SAMPLE_RATE } from '../src/music-score.ts';

const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
const audio = readFileSync(new URL('../src/audio.ts', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');

async function inspectWav(blob: Blob, expectedSeconds: number) {
  const raw = await blob.arrayBuffer();
  const data = new DataView(raw);
  const tag = (at: number) => String.fromCharCode(...new Uint8Array(raw, at, 4));
  assert.equal(blob.type, 'audio/wav');
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(tag(12), 'fmt ');
  assert.equal(tag(36), 'data');
  assert.equal(data.getUint16(20, true), 1);
  assert.equal(data.getUint16(22, true), 1);
  assert.equal(data.getUint32(24, true), 16000);
  assert.equal(data.getUint16(34, true), 16);
  assert.equal(data.getUint32(40, true), Math.round(16000 * expectedSeconds) * 2);
  const samples = new Int16Array(raw, 44);
  assert.ok(samples.some(v => Math.abs(v) > 5000), 'WAV should have audible nonzero PCM samples');
}

test('background soundtrack is a real, audible 32-bar WAV', async () => {
  await inspectWav(synthesizeMusicWav(), MUSIC_DURATION);
  assert.equal(MUSIC_DURATION, 71.68);
});

test('cyclic soundtrack has continuous, audible head and tail and no clipping', async () => {
  const pcm = getMusicPcm();
  const samples = new Int16Array(await synthesizeMusicWav().arrayBuffer(), 44);
  assert.equal(samples.length, pcm.length);
  assert.equal(pcm.length, Math.round(MUSIC_DURATION * MUSIC_SAMPLE_RATE));
  const edge = Math.round(MUSIC_SAMPLE_RATE * .10);
  function rms(start: number, end: number): number {
    let sum = 0;
    for (let i = start; i < end; i++) sum += pcm[i] * pcm[i];
    return Math.sqrt(sum / (end - start));
  }
  assert.ok(rms(0, edge) > .025, 'head does not fade to silence');
  assert.ok(rms(pcm.length-edge, pcm.length) > .025, 'tail does not fade to silence');
  assert.ok(Math.abs(pcm[0] - pcm[pcm.length-1]) < .05, 'seam has no large sample jump');
  assert.ok(Math.abs(samples[0]-samples[samples.length-1]) < 1639, 'PCM media seam matches');
  assert.ok(pcm.every(v => Number.isFinite(v) && Math.abs(v) < .95));
  const section = pcm.length/4;
  assert.ok(pcm.subarray(0, section).some((v,i) => Math.abs(v-pcm[i+section]) > .02), 'sections are not exact repeats');
  assert.equal(getMusicPcm(), pcm, 'score is generated only once');
});

test('direct sound test synthesizes three bright PCM beeps', async () => {
  await inspectWav(synthesizeTestWav(), 0.85);
});

test('click fallback produces an audible 120ms WAV', async () => {
  await inspectWav(synthesizeClickWav(), 0.12);
});

test('music loops a native buffer, retains gesture-bound media and oscillator fallbacks', () => {
  assert.match(audio, /source\.loop = true/);
  assert.match(audio, /source\.loopEnd = buffer\.duration/);
  assert.match(audio, /new Audio\(this\.musicUrl\)/);
  assert.match(audio, /this\.media\.play\(\)/);
  assert.match(audio, /this\.startSynthMusic\(\)/);
  assert.match(audio, /synthesizeMusicWav\(\)/);
  assert.match(audio, /synthesizeClickWav\(\)/);
  assert.match(audio, /this\.playMediaClick\(\)/);
  assert.match(audio, /void started\.then\(/);
  assert.match(audio, /this\.media\?\.pause\(\)/);
  assert.match(audio, /URL\.revokeObjectURL\(this\.musicUrl\)/);
});

test('header has only mute toggle, not a test sound button', () => {
  assert.match(main, /document\.addEventListener\('touchstart',unlock/);
  assert.match(main, /document\.addEventListener\('click',unlock\)/);
  assert.match(main, /className="sound-toggle"/);
  assert.match(main, /onClick=\{toggleAudio\}/);
  assert.match(main, /className="audio-toast-region" aria-live="polite"/);
  assert.doesNotMatch(main, /className="sound-test"|function testSound\(/);
  assert.doesNotMatch(main, /ลองเสียง|แตะปุ่มทดสอบเสียง/);
  assert.doesNotMatch(css, /\.sound-test[\s\.{:-]/);
});
