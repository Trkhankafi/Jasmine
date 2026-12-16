/* ==========================================================================
   Sunflower Bloom — background music
   --------------------------------------------------------------------------
   A small generative score made live with the Web Audio API (no audio files):
   warm pads and bass on a slow Dmaj7 – Bm7 – Gmaj7 – Asus progression, an
   unhurried kalimba-like melody that never repeats exactly, occasional
   birdsong, and a wind bed that swells with the breeze in the scene.
   ========================================================================== */

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

const CHORDS = [
  { bass: 38, pad: [57, 62, 66, 73], tones: [62, 66, 69, 73, 74, 78] },  // Dmaj7
  { bass: 35, pad: [54, 59, 62, 69], tones: [59, 62, 66, 69, 71, 74] },  // Bm7
  { bass: 43, pad: [55, 59, 62, 66], tones: [62, 66, 67, 71, 74, 79] },  // Gmaj7
  { bass: 45, pad: [57, 62, 64, 69], tones: [64, 69, 71, 73, 76, 81] }   // Asus2/A
];
const SCALE = [62, 64, 66, 69, 71, 74, 76, 78, 81, 83];                    // D major pentatonic

export function createMusic() {
  const BPM = 72;
  const beat = 60 / BPM;
  const barDur = beat * 4;
  let ctx = null;
  let master; let bus; let reverbIn; let delayIn; let windGain; let windFilter; let comp;
  let timer = 0; let nextTime = 0; let bar = 0; let nextBird = 0; let melodyIndex = 4;
  let on = false; let lastWind = -1; let lastWindTime = 0;

  function impulse(seconds, decay) {
    const rate = ctx.sampleRate; const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return buf;
  }

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 3; comp.attack.value = 0.02; comp.release.value = 0.4;
    master = ctx.createGain(); master.gain.value = 0;
    master.connect(comp).connect(ctx.destination);

    bus = ctx.createGain(); bus.gain.value = 1;
    const warmth = ctx.createBiquadFilter(); warmth.type = 'highshelf'; warmth.frequency.value = 5200; warmth.gain.value = -2;
    bus.connect(warmth).connect(master);

    const reverb = ctx.createConvolver(); reverb.buffer = impulse(3.4, 2.6);
    reverbIn = ctx.createGain(); reverbIn.gain.value = 1;
    const reverbOut = ctx.createGain(); reverbOut.gain.value = 0.42;
    reverbIn.connect(reverb).connect(reverbOut).connect(master);

    // Dotted-eighth echo for the melody, darkened on every repeat.
    const delay = ctx.createDelay(2); delay.delayTime.value = beat * 0.75;
    const fb = ctx.createGain(); fb.gain.value = 0.3;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 2200;
    delayIn = ctx.createGain(); delayIn.gain.value = 0.35;
    delayIn.connect(delay); delay.connect(dlp).connect(fb).connect(delay);
    dlp.connect(bus); dlp.connect(reverbIn);

    // Wind bed: looping filtered noise whose level follows the scene's wind.
    const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = noise.getChannelData(0);
    let b = 0;
    for (let i = 0; i < nd.length; i++) { b = 0.985 * b + 0.015 * (Math.random() * 2 - 1); nd[i] = b * 6; }
    const src = ctx.createBufferSource(); src.buffer = noise; src.loop = true;
    windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 420; windFilter.Q.value = 0.7;
    windGain = ctx.createGain(); windGain.gain.value = 0.02;
    src.connect(windFilter).connect(windGain).connect(master);
    src.start();
  }

  function voice(type, freq, detune, t, attack, hold, release, level, dest, filterFreq, pan = 0) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(level, t + attack);
    g.gain.setValueAtTime(level, t + attack + hold);
    g.gain.linearRampToValueAtTime(0, t + attack + hold + release);
    let node = o;
    if (filterFreq) {
      const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0.5;
      f.frequency.setValueAtTime(filterFreq * 0.55, t);
      f.frequency.linearRampToValueAtTime(filterFreq, t + (attack + hold) * 0.5);
      f.frequency.linearRampToValueAtTime(filterFreq * 0.6, t + attack + hold + release);
      node = o.connect(f);
    }
    node.connect(g);
    let out = g;
    if (pan) { const p = ctx.createStereoPanner(); p.pan.value = pan; g.connect(p); out = p; }
    for (const d of dest) out.connect(d);
    o.start(t); o.stop(t + attack + hold + release + 0.05);
  }

  function pad(chord, t, dur) {
    for (const n of chord.pad) {
      for (const [det, pan] of [[-7, -0.4], [6, 0.4]]) voice('sawtooth', mtof(n), det + (Math.random() - 0.5) * 4, t, 2.4, dur - 2.4, 3.2, 0.017, [bus, reverbIn], 1500, pan);
    }
    // Airy shimmer an octave above the top of the chord.
    voice('sine', mtof(chord.pad[3] + 12), 0, t + 0.6, 2.8, dur - 2.6, 3.0, 0.012, [bus, reverbIn], 0, 0.3);
    voice('sine', mtof(chord.pad[2] + 12), 4, t + 1.2, 2.8, dur - 3.0, 3.0, 0.009, [bus, reverbIn], 0, -0.3);
    voice('sine', mtof(chord.bass), 0, t, 0.25, dur - 0.6, 1.6, 0.04, [bus]);
    voice('triangle', mtof(chord.bass + 12), 0, t, 0.4, dur - 0.8, 1.4, 0.016, [bus, reverbIn]);
  }

  function pluck(n, t, vel) {
    const f = mtof(n);
    const pan = ctx.createStereoPanner(); pan.pan.value = (Math.random() - 0.5) * 0.9;
    pan.connect(bus); pan.connect(delayIn); pan.connect(reverbIn);
    for (const [type, mult, lv] of [['sine', 1, 1], ['triangle', 2, 0.3], ['sine', 3.01, 0.09], ['sine', 4.02, 0.035]]) {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f * mult;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(vel * lv, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + (mult === 1 ? 1.9 : 0.6));
      o.connect(g); g.connect(pan);
      o.start(t); o.stop(t + 2);
    }
  }

  function bird(t) {
    const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
    const out = ctx.createGain(); out.gain.value = 0.6;
    pan.connect(out); out.connect(master); out.connect(reverbIn);
    const chirps = 2 + Math.floor(Math.random() * 4);
    const base = 2700 + Math.random() * 1500;
    let tt = t;
    for (let k = 0; k < chirps; k++) {
      const o = ctx.createOscillator(); o.type = 'sine';
      const top = base * (1.25 + Math.random() * 0.35);
      o.frequency.setValueAtTime(base, tt);
      o.frequency.exponentialRampToValueAtTime(top, tt + 0.05);
      o.frequency.exponentialRampToValueAtTime(base * 0.92, tt + 0.09);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0, tt);
      g.gain.linearRampToValueAtTime(0.02, tt + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.1);
      o.connect(g).connect(pan);
      o.start(tt); o.stop(tt + 0.12);
      tt += 0.1 + Math.random() * 0.08;
    }
  }

  function scheduleBar(b, t) {
    const chord = CHORDS[Math.floor(b / 2) % CHORDS.length];
    if (b % 2 === 0) pad(chord, t, barDur * 2);
    if (b < 2) return;                               // let the pads breathe first
    const phrasePos = b % 4;
    const density = phrasePos === 3 ? 0.35 : 1;      // every fourth bar thins out
    for (let i = 0; i < 8; i++) {
      const strong = i % 2 === 0;
      if (Math.random() > (strong ? 0.5 : 0.2) * density) continue;
      let note;
      if (strong && Math.random() < 0.65) {
        const target = SCALE[melodyIndex];
        note = chord.tones.reduce((best, n) => (Math.abs(n - target) < Math.abs(best - target) ? n : best), chord.tones[0]);
        melodyIndex = SCALE.indexOf(note) >= 0 ? SCALE.indexOf(note) : melodyIndex;
      } else {
        melodyIndex = Math.max(0, Math.min(SCALE.length - 1, melodyIndex + Math.round((Math.random() - 0.5) * 4)));
        note = SCALE[melodyIndex];
      }
      const when = t + i * (beat / 2) + (Math.random() - 0.5) * 0.02 + (strong ? 0 : beat * 0.04);
      const vel = (strong ? 0.2 : 0.14) * (0.8 + Math.random() * 0.4);
      pluck(note, when, vel);
      if (Math.random() < 0.12) pluck(note - (Math.random() < 0.5 ? 3 : 5), when + 0.01, vel * 0.6);
    }
  }

  function tick() {
    if (!ctx || ctx.state !== 'running') return;
    const now = ctx.currentTime;
    while (nextTime < now + 0.6) { scheduleBar(bar, nextTime); nextTime += barDur; bar++; }
    if (now > nextBird) { bird(now + 0.05); nextBird = now + 6 + Math.random() * 11; }
  }

  function start() {
    try {
      if (!ctx) {
        build();
        nextTime = ctx.currentTime + 0.15;
        nextBird = ctx.currentTime + 5;
      }
      const p = ctx.resume();
      if (p && p.catch) p.catch(() => {});
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
      master.gain.linearRampToValueAtTime(1.25, ctx.currentTime + 3.5);
      if (!timer) timer = window.setInterval(tick, 100);
      tick();
      on = true;
      return true;
    } catch (e) {
      console.warn('Sunflower Bloom: audio unavailable —', e);
      return false;
    }
  }

  function stop() {
    if (!ctx) { on = false; return; }
    on = false;
    const t = ctx.currentTime;
    master.gain.cancelScheduledValues(t);
    master.gain.setValueAtTime(master.gain.value, t);
    master.gain.linearRampToValueAtTime(0, t + 0.8);
    window.setTimeout(() => { if (!on && ctx) ctx.suspend().catch(() => {}); }, 900);
  }

  return {
    start,
    stop,
    get on() { return on; },
    // Background tab: pause the audio clock; resume only if the music is on.
    setHidden(hidden) {
      if (!ctx) return;
      if (hidden) ctx.suspend().catch(() => {});
      else if (on) ctx.resume().catch(() => {});
    },
    // Called every frame with the scene's wind speed; throttled internally.
    setWind(level) {
      if (!ctx || !on) return;
      const now = ctx.currentTime;
      if (Math.abs(level - lastWind) < 0.02 || now - lastWindTime < 0.1) return;
      lastWind = level; lastWindTime = now;
      const l = Math.max(0, level);
      windGain.gain.setTargetAtTime(0.012 + Math.min(l, 2) * 0.045, now, 0.25);
      windFilter.frequency.setTargetAtTime(320 + Math.min(l, 2) * 520, now, 0.3);
    },
    // A rising arpeggio, like wind chimes catching the breeze.
    chime() {
      if (!ctx || !on) return;
      const chord = CHORDS[Math.floor(Math.max(bar - 1, 0) / 2) % CHORDS.length];
      const t = ctx.currentTime + 0.05;
      chord.tones.slice(1, 6).forEach((n, i) => pluck(n + 12, t + i * 0.11 + Math.random() * 0.03, 0.1));
    }
  };
}
