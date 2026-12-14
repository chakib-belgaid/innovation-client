import { carol } from "./carol";
import { pluck, tone } from "./instruments";
import type { Theme } from "./theme";

/** A 32-bar score for plucked strings, sustained fifths and a high bell. */
const beat = 60 / 70;
const bar = 4 * beat;
const chords = [
  [50, 57, 62, 66, 69],
  [47, 54, 59, 62, 66],
  [43, 50, 59, 62, 69],
  [45, 52, 57, 64, 69],
  [42, 49, 57, 62, 66],
  [40, 47, 55, 59, 64],
  [43, 50, 55, 62, 66],
  [45, 52, 59, 62, 64],
];
const progression = [
  0, 1, 2, 3, 4, 5, 6, 3, 1, 2, 0, 7, 5, 2, 3, 0, 2, 4, 5, 1, 6, 0, 5, 7, 1, 2, 0, 3, 6, 5, 7, 0,
];
// Pairs of half-beat offsets and MIDI pitches. Leave space between phrases.
const melody = [
  [0, 74, 3, 76, 4, 78, 7, 81],
  [0, 78, 4, 74],
  [2, 71, 4, 69, 6, 74],
  [0, 76],
  [1, 69, 3, 74, 5, 78],
  [0, 76, 3, 71, 6, 69],
  [0, 71, 4, 74],
  [],
  [0, 78, 3, 81, 4, 83],
  [0, 81, 4, 78, 6, 76],
  [0, 74, 3, 69, 5, 66],
  [0, 64, 5, 69],
  [2, 71, 4, 76, 6, 78],
  [0, 74, 4, 71],
  [0, 69, 2, 71, 4, 76],
  [0, 74],
  [2, 83, 4, 81, 7, 78],
  [0, 81, 4, 74],
  [1, 76, 5, 71, 7, 69],
  [0, 66],
  [0, 67, 2, 69, 4, 71, 6, 74],
  [0, 78, 4, 76, 6, 74],
  [0, 71, 3, 69, 5, 64],
  [],
  [0, 66, 3, 69, 4, 71, 6, 74],
  [0, 78, 4, 76],
  [0, 74, 3, 69, 6, 66],
  [0, 64, 4, 69],
  [0, 71, 3, 74, 5, 78],
  [0, 76, 4, 71],
  [0, 69, 2, 71, 4, 76, 7, 74],
  [0, 74],
];
function classicBar(harp: AudioNode, lead: AudioNode, index: number, t: number) {
  const chord = chords[progression[index]];
  for (const [i, n] of chord.slice(0, 3).entries()) {
    tone(harp, n, t, 0.095 / (i + 1), 0.85, bar * 2);
    tone(lead, n, t, 0.075 / (i + 1), 1.1, bar * 1.9, 1.003);
  }
  const pattern = index % 2 === 0 ? [0, 2, 1, 3, 4] : [0, 1, 3, 2];
  for (const [i, v] of pattern.entries()) {
    pluck(harp, chord[v], t + ([0, 1, 2, 4, 6][i] * beat) / 2, 0.095 - i * 0.012);
  }
  const phrase = melody[index];
  for (let i = 0; i < phrase.length; i += 2) {
    const onset = t + (phrase[i] * beat) / 2 + 0.035;
    pluck(lead, phrase[i + 1], onset, 0.125);
    if (i === 0 && index % 4 === 0) tone(lead, phrase[i + 1] + 12, onset, 0.03, 0.05, 4);
  }
}

const scores = {
  classic: { length: progression.length, duration: bar, delay: beat * 0.75, play: classicBar },
  christmas: carol,
};

function instrument(ctx: AudioContext, output: AudioNode, pan: number, delay: number) {
  const stereo = ctx.createStereoPanner();
  stereo.pan.value = pan;
  stereo.connect(output);
  const echo = ctx.createDelay(),
    returnGain = ctx.createGain();
  echo.delayTime.value = delay;
  returnGain.gain.value = 0.18;
  stereo.connect(echo).connect(returnGain).connect(echo);
  returnGain.connect(output);
  return { input: stereo, echo };
}
function score(ctx: AudioContext, output: GainNode, theme: Theme) {
  const song = scores[theme];
  const track = ctx.createGain();
  track.connect(output);
  const harp = instrument(ctx, track, -0.32, song.delay),
    lead = instrument(ctx, track, 0.25, song.delay);
  let index = 0,
    next = 0,
    timer: number | undefined;
  function schedule() {
    if (ctx.state !== "running" || next > ctx.currentTime + 0.5) return;
    const t = Math.max(next, ctx.currentTime + 0.04);
    song.play(harp.input, lead.input, index, t);
    next = t + song.duration;
    index = (index + 1) % song.length;
  }
  function play(enabled: boolean) {
    if (enabled && timer === undefined) {
      schedule();
      timer = window.setInterval(schedule, 180);
    } else if (!enabled && timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  }
  function retire() {
    play(false);
    // A whole bar may already be queued. Fade those notes and break both echo loops.
    track.gain.setTargetAtTime(0, ctx.currentTime, 0.025);
    window.setTimeout(() => {
      track.disconnect();
      harp.echo.disconnect();
      lead.echo.disconnect();
    }, 200);
  }
  return { theme, play, retire };
}

export type Channel = "music" | "effects";
function stored(channel: Channel, fallback: number) {
  const item = localStorage.getItem(`innovation.${channel}`);
  const n = Number(item);
  return item !== null && Number.isFinite(n) && n >= 0 && n <= 100 ? n : fallback;
}
const volumes = {
  music: stored("music", localStorage.sounds === "off" ? 0 : 28),
  effects: stored("effects", localStorage.sounds === "on" ? 45 : localStorage.sounds === "off" ? 0 : 32),
};
export function volume(channel: Channel) {
  return volumes[channel];
}

function mixer() {
  const ctx = new AudioContext();
  const music = ctx.createGain(),
    effects = ctx.createGain();
  music.gain.value = 0;
  effects.gain.value = 0;
  music.connect(ctx.destination);
  effects.connect(ctx.destination);
  let current = score(ctx, music, musicTheme);
  function update() {
    if (current.theme !== musicTheme) {
      current.retire();
      current = score(ctx, music, musicTheme);
    }
    const paused = document.hidden || (!volume("music") && !volume("effects"));
    music.gain.setTargetAtTime(volume("music") / 100, ctx.currentTime, 0.045);
    effects.gain.setTargetAtTime(volume("effects") / 100, ctx.currentTime, 0.012);
    current.play(!paused && !!volume("music"));
    if (paused) {
      void ctx.suspend();
      return;
    }
    if (ctx.state !== "running") void ctx.resume().catch(() => {});
  }
  document.addEventListener("visibilitychange", update);
  return { ctx, update, effects };
}
let engine: ReturnType<typeof mixer> | undefined;
let musicTheme: Theme = "classic";

export function setMusicTheme(theme: Theme) {
  musicTheme = theme;
  engine?.update();
}

// Call from an actual user gesture. Never start sound on page load or a bot timer.
export function unlockSound() {
  if (!window.AudioContext || document.hidden) return;
  if (volume("music") || volume("effects")) engine ??= mixer();
  engine?.update();
}
export function setVolume(channel: Channel, value: number) {
  volumes[channel] = value;
  localStorage.setItem(`innovation.${channel}`, String(value));
  unlockSound();
}
export function cue(
  kind: "draw" | "meld" | "dogma" | "claim" | "turn" | "win" | "loss" | "tie" | "tap",
) {
  if (!engine || document.hidden || !volume("effects")) return;
  const { effects, ctx } = engine;
  const t = ctx.currentTime;
  if (kind === "draw" || kind === "meld") {
    // A short brushed-paper sound with a soft landing.
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.16), ctx.sampleRate);
    const pcm = buffer.getChannelData(0);
    for (let i = 0; i < pcm.length; i++)
      pcm[i] = (Math.random() * 2 - 1) * Math.sin((Math.PI * i) / pcm.length) * 0.13;
    const noise = ctx.createBufferSource(),
      filter = ctx.createBiquadFilter();
    noise.buffer = buffer;
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(kind === "draw" ? 800 : 2600, t);
    filter.frequency.exponentialRampToValueAtTime(kind === "draw" ? 3300 : 500, t + 0.15);
    noise.connect(filter).connect(effects);
    noise.start();
    if (kind === "meld") tone(effects, 45, t + 0.16, 0.17, 0.004, 0.28);
    return;
  }
  const keys = {
    tap: [81],
    turn: [74, 81],
    dogma: [69, 76, 78],
    claim: [74, 78, 81, 86],
    win: [62, 69, 74, 78, 81, 86],
    loss: [69, 65, 62, 57],
    tie: [62, 69, 67, 69],
  };
  const step = kind === "loss" ? 0.145 : kind === "tie" ? 0.115 : 0.075;
  const gain = kind === "tap" ? 0.036 : kind === "loss" ? 0.11 : 0.13;
  const tail = kind === "tap" ? 0.16 : kind === "loss" ? 1.85 : 1.55;
  for (const [i, pitch] of keys[kind].entries()) {
    tone(effects, pitch, t + i * step, gain, 0.012, tail);
  }
}
