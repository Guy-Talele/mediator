// Médiator : transposition sans changer le tempo.
// Deux lectures décalées dans une ligne à retard, fondues l’une dans l’autre (fenêtre de 70 ms).
class PitchShifter extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: 'ratio', defaultValue: 1, minValue: 0.25, maxValue: 4, automationRate: 'k-rate' }];
  }

  constructor() {
    super();
    this.win = Math.round(sampleRate * 0.07);
    let len = 1;
    while (len < this.win * 2 + 16) len <<= 1;
    this.len = len;
    this.mask = len - 1;
    this.buf = [new Float32Array(len), new Float32Array(len)];
    this.w = 0;
    this.ph = 0;
  }

  process(inputs, outputs, params) {
    const inp = inputs[0], out = outputs[0];
    const n = out[0].length, nch = out.length, mask = this.mask;
    const ratio = params.ratio[0];
    for (let c = 0; c < nch; c++) if (!this.buf[c]) this.buf[c] = new Float32Array(this.len);
    const src = c => (inp && inp.length ? (inp[c] || inp[0]) : null);

    if (Math.abs(ratio - 1) < 1e-4) {            // hauteur d’origine : passage direct
      let w = this.w;
      for (let c = 0; c < nch; c++) {
        const s = src(c), b = this.buf[c], o = out[c];
        w = this.w;
        for (let i = 0; i < n; i++) { const v = s ? s[i] : 0; b[w] = v; o[i] = v; w = (w + 1) & mask; }
      }
      this.w = w;
      return true;
    }

    const win = this.win, step = (1 - ratio) / win;
    let ph = this.ph, w = this.w;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < nch; c++) { const s = src(c); this.buf[c][w] = s ? s[i] : 0; }
      const p1 = ph, p2 = ph >= 0.5 ? ph - 0.5 : ph + 0.5;
      const d1 = 4 + p1 * win, d2 = 4 + p2 * win;
      const s1 = Math.sin(Math.PI * p1), s2 = Math.sin(Math.PI * p2);
      const g1 = s1 * s1, g2 = s2 * s2;
      for (let c = 0; c < nch; c++) {
        const b = this.buf[c];
        const r1 = w - d1, f1 = Math.floor(r1), x1 = r1 - f1;
        const a1 = b[f1 & mask], b1 = b[(f1 + 1) & mask];
        const r2 = w - d2, f2 = Math.floor(r2), x2 = r2 - f2;
        const a2 = b[f2 & mask], b2 = b[(f2 + 1) & mask];
        out[c][i] = (a1 + (b1 - a1) * x1) * g1 + (a2 + (b2 - a2) * x2) * g2;
      }
      w = (w + 1) & mask;
      ph += step;
      if (ph >= 1) ph -= 1; else if (ph < 0) ph += 1;
    }
    this.w = w;
    this.ph = ph;
    return true;
  }
}

registerProcessor('pitch-shifter', PitchShifter);
