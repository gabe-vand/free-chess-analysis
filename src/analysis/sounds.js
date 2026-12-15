// Move sounds, synthesized with Web Audio (no sample files): a short, dry, punchy hit made of a
// hard click and a fast-dropping thump through heavy saturation, gated so nothing rings.
// Captures are a harder hit; castling is two; checks, promotions and mates add a chime.

const VOLUME = 0.26;

let ctx = null;
let master = null;
let noise = null;
let saturate = null;

/** Creates the audio graph on first use (browsers only allow audio after a user gesture). */
function audio() {
  if (ctx) return ctx;
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = VOLUME;
  master.connect(ctx.destination);
  noise = ctx.createBuffer(1, ctx.sampleRate * 0.25, ctx.sampleRate);
  const d = noise.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  saturate = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) saturate[i] = Math.tanh((i / 512 - 1) * 4) / Math.tanh(4);
  return ctx;
}

/** A burst of noise through a filter, decaying from peak to silence over len seconds. */
function burst(t, dest, type, freq, q, peak, len) {
  const n = ctx.createBufferSource();
  n.buffer = noise;
  n.playbackRate.value = 0.9 + Math.random() * 0.2; // a different grain every hit
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(peak, t + 0.0008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(f).connect(g).connect(dest);
  n.start(t, Math.random() * 0.1);
  n.stop(t + len + 0.02);
}

/**
 * One piece landing, as punchy as possible: a hard click and a fast-dropping thump through heavy
 * saturation, gated so nothing rings. Low-Q filters only (narrow ones ring). About 30 ms.
 */
function hit(t, { pitch = 1, bright = 1, gain = 1 } = {}) {
  const v = pitch * (0.985 + Math.random() * 0.03);
  const drive = ctx.createGain();
  drive.gain.value = 3.2 * gain;
  const shape = ctx.createWaveShaper();
  shape.curve = saturate;
  shape.oversample = "4x";
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 6500 * bright;
  lp.Q.value = 0.5;
  const hp = ctx.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 90;
  hp.Q.value = 0.5;
  const gate = ctx.createGain(); // hard cut: no tail, no ring
  gate.gain.setValueAtTime(0.55, t);
  gate.gain.setValueAtTime(0.55, t + 0.018);
  gate.gain.linearRampToValueAtTime(0, t + 0.032);
  drive.connect(shape).connect(lp).connect(hp).connect(gate).connect(master);

  burst(t, drive, "highpass", 1800, 0.5, 0.9 * bright, 0.003); // the click
  burst(t, drive, "bandpass", 900 * v, 0.6, 1.6, 0.016); // a short, broad slap of wood
  const o = ctx.createOscillator(); // the punch: a thump that drops fast
  o.frequency.setValueAtTime(520 * v, t);
  o.frequency.exponentialRampToValueAtTime(110 * v, t + 0.018);
  const og = ctx.createGain();
  og.gain.setValueAtTime(0.0001, t);
  og.gain.linearRampToValueAtTime(1.1, t + 0.0007);
  og.gain.exponentialRampToValueAtTime(0.0001, t + 0.03);
  o.connect(og).connect(drive);
  o.start(t);
  o.stop(t + 0.04);
}

/** Soft sine chime: one or more notes (Hz), staggered. */
function chime(t, notes, { len = 0.5, gain = 0.22, gap = 0.09 } = {}) {
  notes.forEach((f, i) => {
    const s = t + i * gap;
    for (const [mult, g] of [[1, 1], [2.01, 0.25], [3.02, 0.08]]) {
      const o = ctx.createOscillator();
      o.frequency.value = f * mult;
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, s);
      og.gain.exponentialRampToValueAtTime(gain * g, s + 0.008);
      og.gain.exponentialRampToValueAtTime(0.0001, s + len);
      o.connect(og).connect(master);
      o.start(s);
      o.stop(s + len + 0.05);
    }
  });
}

const KINDS = {
  move: (t) => hit(t),
  capture: (t) => {
    hit(t, { pitch: 1.12, bright: 1.45, gain: 1.3 });
    hit(t + 0.009, { pitch: 0.8, gain: 0.6 }); // the taken piece knocked aside
  },
  castle: (t) => {
    hit(t, { pitch: 1.05 });
    hit(t + 0.085, { pitch: 0.95, gain: 0.95 });
  },
  check: (t) => {
    hit(t, { bright: 1.2 });
    chime(t + 0.015, [880], { len: 0.35, gain: 0.12 });
  },
  promote: (t) => {
    hit(t);
    chime(t + 0.04, [659.3, 987.8], { len: 0.4, gain: 0.15 });
  },
  end: (t) => {
    hit(t, { gain: 1.1, pitch: 0.95 });
    chime(t + 0.05, [523.3, 659.3, 784], { len: 0.8, gap: 0.12, gain: 0.16 });
  },
};

/** Plays one kind of move sound: move, capture, castle, check, promote or end. */
export function playSound(kind) {
  if (!audio() || !KINDS[kind]) return;
  if (ctx.state === "suspended") ctx.resume().catch(() => {});
  KINDS[kind](ctx.currentTime + 0.005);
}
