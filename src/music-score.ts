/** Original cyclic soundtrack for Khamwai. 32 bars, 4/4, approximately 107 BPM. */
export const MUSIC_SAMPLE_RATE = 16000;
export const MUSIC_BEAT = 0.56;
export const MUSIC_BARS = 32;
export const MUSIC_DURATION = MUSIC_BARS * 4 * MUSIC_BEAT;

// Bass followed by four close-voiced upper notes. Four eight-bar sections.
const HARMONY = [[48,60,64,67,74],[47,59,62,67,69],[45,57,60,64,67],[40,55,59,64,67],[41,57,60,64,69],[40,55,60,64,67],[50,57,60,65,69],[43,55,60,62,69],[48,60,64,67,71],[47,59,62,67,74],[45,57,60,64,69],[40,55,59,64,67],[41,57,60,64,69],[40,55,60,64,74],[50,57,60,65,69],[43,55,59,62,65],[45,57,60,64,67],[41,57,60,64,69],[48,60,64,67,74],[43,55,59,64,69],[40,55,59,64,67],[45,57,60,64,69],[50,57,60,65,69],[43,55,60,62,69],[41,57,60,64,69],[40,55,60,64,67],[50,57,60,65,69],[43,55,59,62,69],[45,57,60,64,67],[41,57,60,64,69],[50,57,60,65,69],[43,55,59,62,65]];
// Eighth-note grid; zero is a rest or a longer preceding note.
const MELODY = [[76,0,79,81,79,0,76,0],[74,0,79,0,81,79,0,74],[72,0,76,79,81,0,79,0],[76,0,74,0,71,0,74,76],[77,0,81,0,79,76,0,72],[76,0,79,0,74,0,72,0],[74,0,77,81,79,0,77,0],[74,0,72,0,71,0,74,0],[76,79,0,84,83,0,79,76],[74,0,79,81,83,0,81,79],[76,0,81,84,81,0,79,0],[76,0,79,0,71,74,76,0],[81,0,79,77,76,0,72,0],[74,76,0,79,76,0,74,0],[77,0,81,0,84,81,0,77],[79,0,77,0,74,0,71,0],[81,0,84,0,83,81,0,76],[77,0,81,84,81,0,79,0],[76,0,79,0,84,0,83,79],[81,0,79,0,76,0,74,0],[71,0,76,79,83,0,79,0],[81,0,79,76,72,0,76,0],[74,77,0,81,79,0,77,74],[72,0,74,0,79,0,76,0],[77,0,76,0,81,79,0,77],[76,0,79,84,79,0,76,0],[74,0,77,0,81,0,79,77],[74,0,79,0,81,0,79,0],[76,0,72,76,81,0,79,76],[77,0,81,0,79,76,0,72],[74,0,77,81,77,0,74,0],[71,0,74,0,79,0,74,71]];

function renderMusicPcm() {
  const sr = MUSIC_SAMPLE_RATE, beat = MUSIC_BEAT, length = Math.round(MUSIC_DURATION * sr);
  const mix = new Float32Array(length);
  const tau = Math.PI * 2;
  const smooth = (x: number) => { const y = Math.max(0, Math.min(1, x)); return y*y*(3-2*y); };
  // Every voice starts and ends at zero; its release is written modulo the
  // entire score, so notes and echo from bar 32 already exist beneath bar 1.
  function note(start: number, beats: number, midi: number, gain: number, voice: 'pad' | 'bass' | 'keys' | 'lead') {
    const duration = beats * beat;
    const attack = voice === 'pad' ? .18 : voice === 'bass' ? .016 : .009;
    const release = voice === 'pad' ? .48 : voice === 'bass' ? .12 : .23;
    const count = Math.ceil((duration + release) * sr);
    const offset = Math.round(start * beat * sr);
    const hz = 440 * 2 ** ((midi - 69) / 12);
    const w = tau * hz / sr;
    for (let i = 0; i < count; i++) {
      const t = i / sr, p = i * w;
      const env = smooth(t / attack) * smooth((duration + release - t) / release);
      let tone = 0;
      if (voice === 'pad') {
        tone = (.78 * Math.sin(p) + .14 * Math.sin(p*2) + .08 * Math.sin(p*.997)) * (.87+.13*Math.cos(tau*.35*t));
      } else if (voice === 'bass') {
        tone = (.8*Math.sin(p)+.2*Math.sin(p*2)) * (.72+.28*Math.exp(-t*4));
      } else if (voice === 'keys') {
        tone = (.76*Math.sin(p)+.18*Math.sin(p*2)*Math.exp(-t*5)+.06*Math.sin(p*3)*Math.exp(-t*9)) * Math.exp(-t*2.1);
      } else {
        tone = (.72*Math.sin(p)+.20*Math.sin(p*2)*Math.exp(-t*6)+.08*Math.sin(p*3)*Math.exp(-t*11)) * Math.exp(-t*2.6);
      }
      mix[(offset+i)%length] += gain * env * tone;
    }
  }
  function drum(start: number, gain: number, kick: boolean) {
    const offset = Math.round(start * beat * sr);
    const seconds = kick ? .17 : .075;
    let seed = (offset+731) >>> 0, last = 0;
    for (let i=0;i<Math.ceil(seconds*sr);i++) {
      const t=i/sr;
      let wave: number;
      if(kick) wave=Math.sin(tau*(48*t+26*(1-Math.exp(-25*t))/25));
      else {
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        const white=seed/2147483648-1;
        wave=(white-last)*.5; last=white;
      }
      const env=smooth(t/.006)*Math.exp(-t*(kick?23:53))*smooth((seconds-t)/.018);
      mix[(offset+i)%length]+=wave*gain*env;
    }
  }
  for(let bar=0;bar<MUSIC_BARS;bar++){
    const chord=HARMONY[bar], start=bar*4;
    const section=Math.floor(bar/8);
    // Smooth legato voicings, sparse electric piano and rounded syncopated bass.
    for(let n=1;n<chord.length;n++) note(start,3.87,chord[n], n===4?.029:.039,'pad');
    note(start,1.28,chord[0],.115,'bass');
    note(start+1.5,.38,chord[0]+12,.052,'bass');
    note(start+2,1.04,chord[0],.093,'bass');
    note(start+3.5,.32,HARMONY[(bar+1)%MUSIC_BARS][0],.046,'bass');
    const rhythm=section===2?[.5,1.5,2.5,3.5]:[.5,2.5,3];
    rhythm.forEach((when,i)=>{
      const p=chord[1+(i+bar)%4];
      note(start+when,.4,p,.052,'keys');
      if(i===0) note(start+when,.56,chord[3],.027,'keys');
    });
    MELODY[bar].forEach((pitch,i)=>{
      if(!pitch) return;
      const at=start+i*.5;
      const held=(i===7||MELODY[bar][i+1]!==0)?.42:.78;
      const gain=(i===0?.118:.092)*(section===2?.91:1);
      note(at,held,pitch,gain,'lead');
      note(at+.75,held,pitch,gain*.21,'lead');
      note(at+1.5,held,pitch,gain*.075,'lead');
    });
    drum(start,.071,true); drum(start+2,.055,true);
    [0.5,1.5,2.5,3.5].forEach((when,i)=>drum(start+when,i%2?.027:.019,false));
  }
  // One global, time-invariant mix gain. Never fade to silence at the seam.
  let peak=0;
  for(let i=0;i<length;i++){ const x=mix[i]; mix[i]=x/(1+.55*Math.abs(x)); peak=Math.max(peak,Math.abs(mix[i])); }
  const scale=Math.min(1.65,.64/Math.max(peak,.001));
  for(let i=0;i<length;i++) mix[i]*=scale;
  return mix;
}

let cached: Float32Array | undefined;
/** Both playback backends use this exact same deterministic PCM arrangement. */
export function getMusicPcm(): Float32Array {
  return cached ??= renderMusicPcm();
}
