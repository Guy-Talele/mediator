// Médiator : moteur audio.
// Deux platines (enchaînements et fondus), une radio, matrice des canaux, transposition,
// égaliseur 10 bandes, compresseur doux, limiteur et volume général.

export const EQ_FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const dbToGain = d => Math.pow(10, d / 20);

// Gains de la matrice : G→G, G→D, D→G, D→D, basses conservées
const MODES = {
  stereo: [1, 0, 0, 1, 0],
  mono: [0.5, 0.5, 0.5, 0.5, 0],
  left: [1, 1, 0, 0, 0],
  right: [0, 0, 1, 1, 0],
  karaoke: [0.5, 0.5, -0.5, -0.5, 1]
};

function makeEl() {
  const el = new Audio();
  el.preload = 'auto';
  el.preservesPitch = true;
  return el;
}

export class Engine {
  constructor() {
    this.ctx = null;
    this.ready = null;
    this.decks = [0, 1].map(i => ({ i, el: makeEl(), src: null, gain: null, meter: null, url: null, trackId: null, token: 0 }));
    this.cur = 0;
    this.radioEl = new Audio();
    this.radioEl.crossOrigin = 'anonymous';
    this.radioEl.preload = 'none';
    this.radioPlain = new Audio();
    this.radioPlain.preload = 'none';
    this.tempo = 1;
    this.semis = 0;
    this.cents = 0;
    this.channelMode = 'stereo';
    this.eq = { on: false, gains: new Array(10).fill(0), pre: 0 };
    this.comp = false;
    this.volume = 1;
    this.hasWorklet = false;
    this.meterBuf = new Float32Array(2048);
  }

  get active() { return this.decks[this.cur]; }
  get other() { return this.decks[1 - this.cur]; }

  // La chaîne Web Audio est créée au premier appui sur Lecture (exigence des navigateurs)
  ensure() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) throw new Error('Web Audio indisponible');
      const ctx = this.ctx = new AC({ latencyHint: 'playback' });
      const mix = this.mix = ctx.createGain();
      mix.channelCount = 2; mix.channelCountMode = 'explicit'; mix.channelInterpretation = 'speakers';
      for (const d of this.decks) {
        d.src = ctx.createMediaElementSource(d.el);
        d.gain = ctx.createGain();
        d.meter = ctx.createAnalyser();
        d.meter.fftSize = 2048;
        d.src.connect(d.gain);
        d.src.connect(d.meter);
        d.gain.connect(mix);
      }
      this.radioSrc = ctx.createMediaElementSource(this.radioEl);
      this.radioGain = ctx.createGain();
      this.radioSrc.connect(this.radioGain);
      this.radioGain.connect(mix);

      // Matrice des canaux (stéréo, mono, gauche, droite, voix atténuée)
      const split = ctx.createChannelSplitter(2), merge = ctx.createChannelMerger(2);
      mix.connect(split);
      this.mtx = {};
      for (const k of ['LL', 'LR', 'RL', 'RR']) this.mtx[k] = ctx.createGain();
      split.connect(this.mtx.LL, 0); split.connect(this.mtx.LR, 0);
      split.connect(this.mtx.RL, 1); split.connect(this.mtx.RR, 1);
      this.mtx.LL.connect(merge, 0, 0); this.mtx.RL.connect(merge, 0, 0);
      this.mtx.LR.connect(merge, 0, 1); this.mtx.RR.connect(merge, 0, 1);
      const bL = ctx.createGain(), bR = ctx.createGain();
      bL.gain.value = 0.5; bR.gain.value = 0.5;
      split.connect(bL, 0); split.connect(bR, 1);
      const bSum = ctx.createGain();
      bSum.channelCount = 1; bSum.channelCountMode = 'explicit';
      bL.connect(bSum); bR.connect(bSum);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = 160;
      bSum.connect(lp);
      this.bassOut = ctx.createGain();
      this.bassOut.gain.value = 0;
      lp.connect(this.bassOut);
      const post = ctx.createGain();
      merge.connect(post);
      this.bassOut.connect(post);

      // Transposition
      let tail = post;
      try {
        await ctx.audioWorklet.addModule(new URL('./pitch-worklet.js', import.meta.url));
        this.pitch = new AudioWorkletNode(ctx, 'pitch-shifter', {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
          channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers'
        });
        tail.connect(this.pitch);
        tail = this.pitch;
        this.hasWorklet = true;
      } catch (e) {
        this.hasWorklet = false;
      }

      // Égaliseur
      this.pre = ctx.createGain();
      tail.connect(this.pre);
      tail = this.pre;
      this.bands = EQ_FREQS.map((f, i) => {
        const b = ctx.createBiquadFilter();
        b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
        b.frequency.value = f;
        b.Q.value = 1.1;
        tail.connect(b);
        tail = b;
        return b;
      });

      // Compresseur doux (neutre quand il est coupé), puis limiteur contre la saturation
      this.compNode = ctx.createDynamicsCompressor();
      tail.connect(this.compNode);
      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -1;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.002;
      this.limiter.release.value = 0.12;
      this.compNode.connect(this.limiter);
      this.master = ctx.createGain();
      this.limiter.connect(this.master);
      this.master.connect(ctx.destination);
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.master.connect(this.analyser);

      this.setChannelMode(this.channelMode);
      this.setPitch(this.semis, this.cents);
      this.setEq(this.eq);
      this.setCompressor(this.comp);
      this.setVolume(this.volume);
      for (const d of this.decks) d.gain.gain.value = d.pendingGain != null ? d.pendingGain : 1;
    })();
    return this.ready;
  }

  async resume() {
    try { await this.ensure(); } catch (e) { return; }
    if (this.ctx.state !== 'running') { try { await this.ctx.resume(); } catch (e) { /* sans effet */ } }
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  load(i, url) {
    const d = this.decks[i];
    d.el.defaultPlaybackRate = this.tempo;
    d.el.playbackRate = this.tempo;
    d.el.preservesPitch = true;
    d.el.src = url;
    d.el.load();
  }

  unload(i) {
    const d = this.decks[i];
    d.el.pause();
    d.el.removeAttribute('src');
    d.el.load();
    if (d.url) { URL.revokeObjectURL(d.url); d.url = null; }
    d.trackId = null;
  }

  // Gain d’une platine (volume homogène et fondus)
  setDeckGain(i, value, sec = 0.02) {
    const d = this.decks[i];
    if (!this.ctx) { d.pendingGain = value; return; }
    const g = d.gain.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(value, t + Math.max(0.005, sec));
  }

  // Fondu enchaîné à puissance constante
  crossfade(from, to, toValue, sec) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, n = 64;
    const gf = this.decks[from].gain.gain, gt = this.decks[to].gain.gain;
    const start = gf.value;
    const down = new Float32Array(n), up = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const x = k / (n - 1);
      down[k] = start * Math.cos(x * Math.PI / 2);
      up[k] = toValue * Math.sin(x * Math.PI / 2);
    }
    gf.cancelScheduledValues(t); gt.cancelScheduledValues(t);
    gf.setValueCurveAtTime(down, t, sec);
    gt.setValueCurveAtTime(up, t, sec);
  }

  setTempo(r) {
    this.tempo = r;
    for (const d of this.decks) {
      d.el.defaultPlaybackRate = r;
      d.el.playbackRate = r;
      d.el.preservesPitch = true;
    }
  }

  setPitch(semis, cents) {
    this.semis = semis;
    this.cents = cents;
    if (this.pitch) this.pitch.parameters.get('ratio').setValueAtTime(Math.pow(2, (semis + cents / 100) / 12), this.now);
  }

  setChannelMode(mode) {
    this.channelMode = MODES[mode] ? mode : 'stereo';
    if (!this.mtx) return;
    const [ll, lr, rl, rr, bass] = MODES[this.channelMode];
    const t = this.now;
    this.mtx.LL.gain.setTargetAtTime(ll, t, 0.02);
    this.mtx.LR.gain.setTargetAtTime(lr, t, 0.02);
    this.mtx.RL.gain.setTargetAtTime(rl, t, 0.02);
    this.mtx.RR.gain.setTargetAtTime(rr, t, 0.02);
    this.bassOut.gain.setTargetAtTime(bass, t, 0.02);
  }

  setEq(eq) {
    this.eq = { on: !!eq.on, gains: eq.gains.slice(), pre: eq.pre || 0 };
    if (!this.bands) return;
    const t = this.now;
    this.bands.forEach((b, i) => b.gain.setTargetAtTime(this.eq.on ? this.eq.gains[i] || 0 : 0, t, 0.03));
    this.pre.gain.setTargetAtTime(this.eq.on ? dbToGain(this.eq.pre) : 1, t, 0.03);
  }

  setCompressor(on) {
    this.comp = !!on;
    const c = this.compNode;
    if (!c) return;
    if (on) { c.threshold.value = -24; c.knee.value = 12; c.ratio.value = 3; c.attack.value = 0.01; c.release.value = 0.25; }
    else { c.threshold.value = 0; c.knee.value = 0; c.ratio.value = 1; }
  }

  setVolume(v) {
    this.volume = v;
    this.radioPlain.volume = v;
    if (this.master) this.master.gain.setTargetAtTime(v, this.now, 0.02);
  }

  // Fondu du volume général (minuteur de veille)
  fadeMaster(to, sec) {
    if (this.master) {
      const g = this.master.gain, t = this.now;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.linearRampToValueAtTime(to, t + Math.max(0.05, sec));
    }
    const el = this.radioPlain, from = el.volume, start = performance.now();
    clearInterval(this.fadeTimer);
    this.fadeTimer = setInterval(() => {
      const x = Math.min(1, (performance.now() - start) / (sec * 1000));
      el.volume = Math.max(0, Math.min(1, from + (to - from) * x));
      if (x >= 1) clearInterval(this.fadeTimer);
    }, 100);
  }

  // Niveau moyen (carré) du signal d’une platine, avant gain
  meterLevel(i) {
    const d = this.decks[i];
    if (!d.meter) return 0;
    d.meter.getFloatTimeDomainData(this.meterBuf);
    let s = 0;
    for (let k = 0; k < this.meterBuf.length; k++) s += this.meterBuf[k] * this.meterBuf[k];
    return s / this.meterBuf.length;
  }
}

// Courbe de réponse de l’égaliseur, calculée sans toucher à la lecture
let respCtx = null, respBands = null;
export function eqResponse(gains, pre, freqs) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!OAC) return null;
  if (!respCtx) {
    respCtx = new OAC(1, 128, 48000);
    respBands = EQ_FREQS.map((f, i) => {
      const b = respCtx.createBiquadFilter();
      b.type = i === 0 ? 'lowshelf' : i === EQ_FREQS.length - 1 ? 'highshelf' : 'peaking';
      b.frequency.value = f;
      b.Q.value = 1.1;
      return b;
    });
  }
  const total = new Float32Array(freqs.length).fill(pre || 0);
  const mag = new Float32Array(freqs.length), phase = new Float32Array(freqs.length);
  respBands.forEach((b, i) => {
    b.gain.value = gains[i] || 0;
    b.getFrequencyResponse(freqs, mag, phase);
    for (let k = 0; k < freqs.length; k++) total[k] += 20 * Math.log10(Math.max(1e-6, mag[k]));
  });
  return total;
}
