/**
 * Browser media fallback for mobile browsers that keep AudioContext suspended.
 * Both files are composed as PCM locally; they make no network requests.
 */
import { getMusicPcm, MUSIC_DURATION, MUSIC_SAMPLE_RATE } from './music-score.ts';

const SAMPLE_RATE = 16000;
const TAU = Math.PI * 2;

function makeWav(seconds: number, sample: (time: number) => number, sampleRate = SAMPLE_RATE): Blob {
  const samples = Math.round(sampleRate * seconds);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);
  function textAt(offset: number, text: string) {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  }
  textAt(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  textAt(8, 'WAVE');
  textAt(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono: equally audible on either mobile speaker
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  textAt(36, 'data');
  view.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) {
    const value = Math.max(-0.96, Math.min(0.96, sample(i / sampleRate)));
    view.setInt16(44 + i * 2, Math.round(value * 32767), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/** PCM media fallback uses the same continuous, wrap-rendered score as Web Audio. */
export function synthesizeMusicWav(): Blob {
  const pcm = getMusicPcm();
  return makeWav(MUSIC_DURATION, t => pcm[Math.round(t * MUSIC_SAMPLE_RATE)], MUSIC_SAMPLE_RATE);
}

/** Clear descending-three-pulse test sound, not a nearly inaudible single sine. */
export function synthesizeTestWav(): Blob {
  return makeWav(0.85, t => {
    const pulse = Math.floor(t / 0.25);
    if (pulse > 2) return 0;
    const local = t - pulse * 0.25;
    const amp = Math.min(1, local / 0.012) * Math.max(0, 1 - local / 0.20);
    const frequency = [988, 784, 659][pulse];
    return 0.69 * amp * (0.76 * Math.sin(TAU * frequency * t) +
      0.24 * Math.sin(TAU * 2 * frequency * t));
  });
}


/** Crisp short click for phones where Web Audio effects cannot start. */
export function synthesizeClickWav(): Blob {
  return makeWav(0.12, t => {
    const attack = Math.min(1, t / 0.006);
    const fade = Math.exp(-t * 27);
    return 0.72 * attack * fade *
      (0.72 * Math.sin(TAU * 940 * t) + 0.28 * Math.sin(TAU * 1410 * t));
  });
}
