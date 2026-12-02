/**
 * Lightweight procedural soundtrack for คำไว.
 * All notes are generated with Web Audio after the first user gesture; no remote
 * tracks, audio downloads, or background autoplay permissions are required.
 */
import { synthesizeMusicWav, synthesizeTestWav, synthesizeClickWav } from './audio-media.ts';
import { getMusicPcm, MUSIC_SAMPLE_RATE } from './music-score.ts';

export type AudioScene = 'home' | 'lobby' | 'playing' | 'review' | 'final';
export type AudioCue = 'tap' | 'select' | 'focus' | 'join' | 'start' | 'answer' | 'review' | 'finish' | 'timeout' | 'exit';

export const AUDIO_MUTED_KEY = 'khamwai-audio-muted-v1';

export function readAudioMuted(): boolean {
  try { return typeof localStorage !== 'undefined' && localStorage.getItem(AUDIO_MUTED_KEY) === 'true'; }
  catch { return false; }
}

export function writeAudioMuted(muted: boolean): void {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(AUDIO_MUTED_KEY, String(muted)); }
  catch { /* Private browsing may disable storage; audio still works for this visit. */ }
}

export function musicStepSeconds(scene: AudioScene, lastFiveSeconds: boolean): number {
  if (lastFiveSeconds && scene === 'playing') return 0.14;
  return scene === 'playing' ? 0.3 : 0.4;
}

function hz(midi: number): number { return 440 * Math.pow(2, (midi - 69) / 12); }

const CHORDS = [
  [60, 64, 67, 71], // Cmaj7
  [57, 60, 64, 67], // Am7
  [53, 57, 60, 64], // Fmaj7
  [55, 60, 62, 67], // Gsus(add9)
] as const;
const ARPEGGIO = [0, 2, 1, 3, 2, 1, 0, 2] as const;

function createBrowserAudioContext(): AudioContext {
  const vendor = window as Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };
  const Constructor = vendor.AudioContext || vendor.webkitAudioContext;
  if (!Constructor) throw new Error('Web Audio is unavailable');
  return new Constructor();
}

/** One engine for one browser tab; dispose it on React unmount. */
export class GameAudio {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private media: HTMLAudioElement | null = null;
  private musicSource: AudioBufferSourceNode | null = null;
  private musicGain: GainNode | null = null;
  private mediaPending = false;
  private mediaPreferred = false;
  private musicOffset = 0;
  private phaseAt = 0;
  private phaseRate = 1;
  private activated = false;
  private resumeRequestedAt = 0;
  private mediaRequestedAt = 0;
  private musicUrl: string | null = null;
  private testUrl: string | null = null;
  private clickUrl: string | null = null;
  private mediaAttempt = 0;
  private scene: AudioScene = 'home';
  private remaining = 0;
  private urgent = false;
  private hidden = false;
  private nextNoteAt = 0;
  private step = 0;
  private disposed = false;
  private muted: boolean;
  private readonly makeContext: () => AudioContext;

  constructor(muted = false, makeContext: () => AudioContext = createBrowserAudioContext) {
    this.muted = muted;
    this.makeContext = makeContext;
  }

  /** Must be called in a real touchstart/click/keydown gesture on iOS. */
  unlock(): void {
    if (this.disposed || this.muted || this.hidden) return;
    this.activated = true;
    try {
      if (this.context?.state === 'closed') {
        this.stopBufferMusic();
        this.context.removeEventListener?.('statechange', this.onContextState);
        this.context = null;
        this.master = null;
      }
      if (!this.context) {
        const context = this.makeContext();
        const master = context.createGain();
        master.gain.value = 0.85;
        master.connect(context.destination);
        this.context = context;
        this.master = master;
        context.addEventListener?.('statechange', this.onContextState);
      }
      const context = this.context;
      if (context.state === 'running') {
        this.resumeRequestedAt = 0;
        if (this.mediaPreferred) {
          this.startMediaMusic();
          return;
        }
        this.cancelPendingMedia();
        if (this.startBufferMusic()) return;
      } else {
        // A normal app pause keeps the native source and its exact playhead.
        // An OS interruption can leave resume() pending indefinitely. Try a
        // single media fallback in the gesture if the context is interrupted,
        // or a previous resume has been stalled for more than 350 ms.
        const now = Date.now();
        const stalled = this.resumeRequestedAt > 0 && now - this.resumeRequestedAt > 350;
        if (!this.resumeRequestedAt) this.resumeRequestedAt = now;
        const interrupted = String(context.state) === 'interrupted';
        void context.resume().then(() => {
          if (this.context !== context || this.disposed || this.muted || this.hidden) return;
          if (context.state === 'running') this.onContextState();
        }).catch(() => {
          if (this.context !== context || this.disposed || this.muted || this.hidden) return;
          this.startMediaMusic();
        });
        if (this.musicSource && !interrupted && !stalled && !this.mediaPending) return;
      }
    } catch { /* HTML media remains available if Web Audio cannot start. */ }
    this.startMediaMusic();
  }

  /** Focus/visibility events may recover already-authorized audio, but cannot
   * replace the initial real gesture required by mobile autoplay policies. */
  recover(): void {
    if (this.activated) this.unlock();
  }

  private cancelPendingMedia(): void {
    if (!this.mediaPending) return;
    this.mediaAttempt++;
    this.mediaPending = false;
    this.mediaRequestedAt = 0;
    this.media?.pause();
    if (this.musicGain) this.musicGain.gain.value = 1;
  }

  private readonly onContextState = (): void => {
    if (this.disposed || this.muted || this.hidden || !this.context) return;
    if (this.context.state === 'running') {
      this.resumeRequestedAt = 0;
      // A confirmed media fallback remains the owner of the music session.
      // An unresolved play() must not keep a recovered native source muted.
      if (!this.mediaPreferred) {
        this.cancelPendingMedia();
        if (!this.startBufferMusic()) this.startMediaMusic();
      }
    } else if (this.activated) {
      this.recover();
    }
  };

  private musicRate(): number {
    return this.urgent ? 1.10 : this.scene === 'playing' ? 1.04 : 1;
  }

  private nativePosition(): number {
    const duration = this.musicSource?.buffer?.duration;
    if (!duration || !this.context) return this.musicOffset;
    return (this.musicOffset + Math.max(0, this.context.currentTime - this.phaseAt) * this.phaseRate) % duration;
  }

  private stopBufferMusic(): void {
    if (!this.musicSource) return;
    this.musicOffset = this.nativePosition();
    const source = this.musicSource;
    this.musicSource = null;
    source.onended = null;
    try { source.stop(); } catch { /* Already stopped. */ }
    source.disconnect();
    this.musicGain?.disconnect();
    this.musicGain = null;
  }

  private startBufferMusic(): boolean {
    if (this.disposed || this.muted || this.hidden || this.mediaPending || this.mediaPreferred) return false;
    const context = this.context, master = this.master;
    if (!context || !master || context.state !== 'running' ||
        typeof context.createBuffer !== 'function' || typeof context.createBufferSource !== 'function') return false;
    if (this.musicSource) return true;
    let source: AudioBufferSourceNode | null = null, gain: GainNode | null = null;
    try {
      const pcm = getMusicPcm();
      const buffer = context.createBuffer(1, pcm.length, MUSIC_SAMPLE_RATE);
      buffer.getChannelData(0).set(pcm);
      source = context.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.loopStart = 0;
      source.loopEnd = buffer.duration;
      source.playbackRate.value = this.musicRate();
      gain = context.createGain();
      gain.gain.value = 1;
      source.connect(gain);
      gain.connect(master);
      const offset = Number.isFinite(this.musicOffset) ? Math.max(0, this.musicOffset) % buffer.duration : 0;
      source.start(0, offset);
      this.musicSource = source;
      this.musicGain = gain;
      this.musicOffset = offset;
      this.phaseAt = context.currentTime;
      this.phaseRate = this.musicRate();
      source.onended = () => {
        if (this.musicSource !== source || this.disposed) return;
        this.stopBufferMusic();
        if (!this.hidden && !this.muted) this.unlock();
      };
      this.mediaAttempt++;
      this.mediaPending = false;
      this.media?.pause();
      this.stopMusic();
      return true;
    } catch {
      source?.disconnect();
      gain?.disconnect();
      return false;
    }
  }

  private startMediaMusic(): void {
    if (this.disposed || this.muted || this.hidden) return;
    if (this.musicSource && this.context?.state === 'running') return;
    if (this.mediaPending) {
      if (Date.now() - this.mediaRequestedAt < 1500) return;
      // A stalled media play promise must not permanently block later gestures.
      this.cancelPendingMedia();
    }
    if (typeof Audio === 'undefined' || typeof URL === 'undefined' ||
        typeof URL.createObjectURL !== 'function') {
      if (!this.musicSource) this.startSynthMusic();
      return;
    }
    const failed = (attempt: number) => {
      if (attempt !== this.mediaAttempt || this.disposed || this.muted || this.hidden) return;
      this.mediaPending = false;
      this.mediaRequestedAt = 0;
      if (this.media && !this.media.paused) {
        this.mediaPreferred = true;
        this.stopBufferMusic();
        this.stopMusic();
        return;
      }
      this.mediaPreferred = false;
      if (this.musicGain) this.musicGain.gain.value = 1;
      if (this.context?.state === 'running' && this.startBufferMusic()) return;
      if (!this.musicSource) this.startSynthMusic();
    };
    try {
      if (!this.media) {
        this.musicUrl = URL.createObjectURL(synthesizeMusicWav());
        const media = new Audio(this.musicUrl);
        media.loop = true;
        media.preload = 'auto';
        media.volume = 0.88;
        media.addEventListener('pause', () => {
          if (this.media !== media || this.disposed || this.muted || this.hidden ||
              this.musicSource || this.mediaPending || !this.mediaPreferred) return;
          // A phone may unexpectedly pause its media session. Retry on the
          // event and again on the next real gesture if autoplay rejects it.
          this.startMediaMusic();
        });
        this.media = media;
      }
      this.media.playbackRate = this.musicRate();
      if (this.musicSource) {
        const offset = this.nativePosition();
        try { this.media.currentTime = offset; } catch { /* Metadata may not be loaded yet. */ }
        // Never let two music backends play audibly at the same time.
        if (this.musicGain) this.musicGain.gain.value = 0;
      }
      if (!this.media.paused) {
        this.mediaPreferred = true;
        this.stopBufferMusic();
        this.stopMusic();
        return;
      }
      const attempt = ++this.mediaAttempt;
      this.mediaPending = true;
      this.mediaRequestedAt = Date.now();
      const started = this.media.play(); // synchronous invocation inside real gesture
      const success = () => {
        if (this.disposed || this.muted || this.hidden) {
          this.media?.pause();
          return;
        }
        if (attempt !== this.mediaAttempt) return;
        this.mediaPending = false;
        this.mediaRequestedAt = 0;
        this.mediaPreferred = true;
        this.stopBufferMusic();
        this.stopMusic();
      };
      if (started && typeof started.then === 'function') {
        void started.then(success).catch(() => failed(attempt));
      } else {
        success();
      }
    } catch {
      failed(this.mediaAttempt);
    }
  }

  private startSynthMusic(): void {
    if (this.interval || this.disposed || this.muted || this.hidden) return;
    this.nextNoteAt = 0;
    this.interval = setInterval(() => this.schedule(), 70);
  }

  /** Plays an independent triple-beep media test, also cueing Web Audio. */
  test(): Promise<boolean> {
    if (this.muted || this.disposed || this.hidden) return Promise.resolve(false);
    this.unlock();
    this.cue('select');
    if (typeof Audio !== 'undefined' && typeof URL !== 'undefined' &&
        typeof URL.createObjectURL === 'function') {
      try {
        if (!this.testUrl) this.testUrl = URL.createObjectURL(synthesizeTestWav());
        const ping = new Audio(this.testUrl);
        ping.volume = 1;
        return Promise.resolve(ping.play()).then(() => true, () => this.context?.state === 'running');
      } catch { /* Web Audio still offers a test cue. */ }
    }
    return Promise.resolve(this.context?.state === 'running');
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted || this.disposed) return;
    this.muted = muted;
    if (muted) {
      this.mediaAttempt++;
      this.mediaPending = false;
      this.mediaRequestedAt = 0;
      this.resumeRequestedAt = 0;
      if (this.musicGain) this.musicGain.gain.value = 1;
      this.media?.pause();
      this.stopMusic();
      if (this.context) void this.context.suspend().catch(() => {});
    } else {
      this.unlock();
    }
  }

  setHidden(hidden: boolean): void {
    if (this.hidden === hidden || this.disposed) return;
    this.hidden = hidden;
    if (hidden) {
      this.mediaAttempt++;
      this.mediaPending = false;
      this.mediaRequestedAt = 0;
      this.resumeRequestedAt = 0;
      if (this.musicGain) this.musicGain.gain.value = 1;
      this.media?.pause();
      this.stopMusic();
      if (this.context) void this.context.suspend().catch(() => {});
    } else {
      this.recover();
    }
  }

  setScene(scene: AudioScene, remaining: number): void {
    const urgent = scene === 'playing' && remaining > 0 && remaining <= 5;
    const previousRate = this.musicRate();
    this.scene = scene;
    this.remaining = remaining;
    this.urgent = urgent;
    const rate = this.musicRate();
    // Phase transitions adjust tempo without resetting the score/playhead.
    if (rate !== previousRate) {
      if (this.media) this.media.playbackRate = rate;
      if (this.musicSource && this.context) {
        this.musicOffset = this.nativePosition();
        this.phaseAt = this.context.currentTime;
        this.phaseRate = rate;
        this.musicSource.playbackRate.setTargetAtTime(rate, this.context.currentTime, 0.18);
      }
    }
  }

  /** Short feedback, using HTML media when Web Audio cannot resume. */
  cue(name: AudioCue): void {
    if (this.context?.state !== 'running') {
      this.playMediaClick();
      return;
    }
    const at = this.readyTime();
    if (at === null) return;
    switch (name) {
      case 'tap':
        this.note(81, at, 0.10, 0.22, 'triangle');
        this.note(69, at, 0.075, 0.10, 'sine');
        break;
      case 'select':
        this.note(79, at, 0.10, 0.19, 'triangle');
        this.note(84, at + 0.075, 0.16, 0.20, 'sine');
        break;
      case 'focus':
        this.note(72, at, 0.14, 0.16, 'triangle');
        break;
      case 'join':
        this.note(67, at, 0.17, 0.18);
        this.note(72, at + 0.10, 0.23, 0.19);
        break;
      case 'start':
        this.note(72, at, 0.16, 0.17);
        this.note(76, at + 0.12, 0.17, 0.18);
        this.note(79, at + 0.24, 0.33, 0.19);
        break;
      case 'answer':
        this.note(79, at, 0.13, 0.13);
        this.note(84, at + 0.07, 0.18, 0.14);
        break;
      case 'review':
        this.note(79, at, 0.17, 0.17);
        this.note(76, at + 0.14, 0.18, 0.16);
        this.note(72, at + 0.28, 0.39, 0.16);
        break;
      case 'finish':
        [72, 76, 79, 84].forEach((pitch, i) => this.note(pitch, at + i * 0.14, 0.39, 0.18));
        break;
      case 'timeout':
        this.note(79, at, 0.22, 0.28, 'square');
        this.note(67, at + 0.18, 0.36, 0.28, 'triangle');
        this.note(60, at + 0.34, 0.47, 0.23, 'sine');
        break;
      case 'exit':
        this.note(67, at, 0.13, 0.13);
        this.note(60, at + 0.12, 0.17, 0.13);
        break;
    }
  }

  countdown(second: number): void {
    if (second < 1 || second > 5) return;
    if (this.context?.state !== 'running') {
      this.playMediaClick();
      return;
    }
    const at = this.readyTime();
    if (at === null) return;
    // One distinct metronome-like "beep" on 5,4,3,2; a doubled high beep on 1.
    // Do not use arpeggio-like rising notes here: they sound like music, not a timer.
    if (second === 1) {
      this.note(88, at, 0.19, 0.31, 'triangle');
      this.note(88, at + 0.17, 0.24, 0.31, 'triangle');
    } else {
      this.note(83, at, 0.19, 0.30, 'triangle');
      this.note(71, at, 0.12, 0.12, 'sine');
    }
  }

  private playMediaClick(): void {
    if (this.disposed || this.muted || this.hidden || typeof Audio === 'undefined' ||
        typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return;
    // A second HTMLAudioElement can steal the music session on mobile.
    // When the shared Web Audio context is not running, prioritize keeping
    // the soundtrack alive over a click cue; Web Audio cues resume with it.
    if (this.musicSource || this.media || this.mediaPending || this.interval) return;
    try {
      if (!this.clickUrl) this.clickUrl = URL.createObjectURL(synthesizeClickWav());
      const click = new Audio(this.clickUrl);
      click.volume = 0.87;
      const p = click.play();
      if (p && typeof p.catch === 'function') void p.catch(() => {});
    } catch { /* Audio must never prevent normal gameplay. */ }
  }

  private readyTime(): number | null {
    const context = this.context;
    // Audio may still be resuming on the first mobile pointerdown. Web Audio
    // accepts scheduled notes while suspended and plays them as soon as it resumes.
    return this.disposed || this.muted || this.hidden || !context || context.state === 'closed'
      ? null : context.currentTime + 0.025;
  }

  private note(
    pitch: number, at: number, duration: number, volume: number,
    wave: OscillatorType = 'sine',
  ): void {
    const context = this.context, master = this.master;
    if (!context || !master || this.disposed || this.muted || this.hidden) return;
    const start = Math.max(at, context.currentTime + 0.005);
    const end = start + Math.max(0.04, duration);
    const osc = context.createOscillator();
    const envelope = context.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(hz(pitch), start);
    envelope.gain.setValueAtTime(0.0001, start);
    envelope.gain.exponentialRampToValueAtTime(Math.max(0.001, volume), start + 0.016);
    envelope.gain.exponentialRampToValueAtTime(0.0001, end);
    osc.connect(envelope);
    envelope.connect(master);
    osc.onended = () => { osc.disconnect(); envelope.disconnect(); };
    osc.start(start);
    osc.stop(end + 0.02);
  }

  private schedule(): void {
    const context = this.context;
    if (!context || this.muted || this.hidden || context.state !== 'running') return;
    if (this.nextNoteAt < context.currentTime || this.nextNoteAt > context.currentTime + 1) {
      this.nextNoteAt = context.currentTime + 0.025;
    }
    const stepSeconds = musicStepSeconds(this.scene, this.urgent);
    // Schedule a short window, so changes in countdown/scene are audible quickly.
    let scheduled = 0;
    while (this.nextNoteAt < context.currentTime + 0.17 && scheduled++ < 3) {
      this.musicStep(this.nextNoteAt, this.step++, stepSeconds);
      this.nextNoteAt += stepSeconds;
    }
  }

  private musicStep(at: number, step: number, length: number): void {
    const chord = CHORDS[Math.floor(step / 8) % CHORDS.length];
    const index = step % 8;
    const quiet = this.scene === 'home' || this.scene === 'lobby' || this.scene === 'final';
    // Keep music lively but leave space for the final five loud timer beeps.
    const velocity = this.urgent ? 0.50 : quiet ? 0.84 : 1;
    if (index === 0) {
      // Soft, airy harmony with a warm low note.
      this.note(chord[0] - 12, at, length * 6.8, 0.098 * velocity, 'sine');
      [0, 1, 2].forEach(i => this.note(chord[i], at, length * 7.5, 0.060 * velocity, 'sine'));
    } else if (index === 4) {
      this.note(chord[0] - 12, at, length * 3.2, 0.068 * velocity, 'sine');
    }
    // Gently rotating, plucked melody (one note at a time).
    if (index !== 6 || this.urgent) {
      const octave = this.urgent ? 12 : 0;
      this.note(chord[ARPEGGIO[index]] + octave, at, length * 1.28, 0.165 * velocity, 'triangle');
    }
    // For the last five seconds, synthesize a light double-time pulse.
    if (this.urgent && step % 2 === 0) {
      this.note(48, at, 0.07, 0.064, 'sine');
    }
  }

  private stopMusic(): void {
    if (this.interval) clearInterval(this.interval);
    this.interval = null;
    this.nextNoteAt = 0;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mediaAttempt++;
    this.mediaPending = false;
    this.stopBufferMusic();
    this.media?.pause();
    this.media?.removeAttribute('src');
    this.media?.load();
    this.media = null;
    if (this.musicUrl) URL.revokeObjectURL(this.musicUrl);
    if (this.testUrl) URL.revokeObjectURL(this.testUrl);
    if (this.clickUrl) URL.revokeObjectURL(this.clickUrl);
    this.musicUrl = null;
    this.testUrl = null;
    this.clickUrl = null;
    this.stopMusic();
    const context = this.context;
    this.context = null;
    this.master = null;
    if (context) {
      context.removeEventListener?.('statechange', this.onContextState);
      void context.close().catch(() => {});
    }
  }
}
