import { pluck, tone } from "./instruments";

// "Lanterns in the Square" — D major, 6/8, 68 dotted quarters per minute.
const eighth = 60 / 68 / 3;
// Bass, then three notes of the broken chord under the bells.
const harmony = {
  D: [50, 57, 62, 66],
  D_Fs: [42, 57, 62, 66],
  G: [43, 55, 59, 62],
  A: [45, 57, 61, 64],
  A7: [45, 55, 61, 64],
  Bm: [47, 54, 59, 62],
  Em: [40, 55, 59, 64],
  Fsm: [42, 54, 57, 61],
};

// Each row is one bar. A zero lets the previous chime ring.
const bars: [keyof typeof harmony, ...number[]][] = [
  ["D", 74, 0, 69, 78, 0, 76],
  ["G", 74, 0, 71, 67],
  ["D_Fs", 69, 0, 74, 78, 76, 74],
  ["A", 76, 0, 0, 73],
  ["Bm", 74, 0, 69, 78, 0, 76],
  ["G", 79, 0, 78, 74, 0, 71],
  ["Em", 67, 69, 71, 76],
  ["A7", 73, 0, 0, 0, 69, 73],

  ["D", 74, 0, 69, 78, 0, 76],
  ["G", 74, 0, 71, 67],
  ["D_Fs", 69, 0, 74, 78, 76, 74],
  ["A", 81, 0, 0, 76],
  ["Bm", 78, 0, 76, 74, 0, 69],
  ["G", 71, 0, 74, 79],
  ["A7", 76, 0, 74, 73, 0, 69],
  ["D", 74],

  ["G", 71, 0, 74, 79, 0, 78],
  ["D_Fs", 78, 0, 0, 74, 0, 69],
  ["Em", 71, 0, 74, 76, 0, 79],
  ["A", 81, 0, 0, 0, 79, 78],
  ["Fsm", 76, 0, 73, 69, 0, 73],
  ["Bm", 74, 0, 78, 71],
  ["Em", 67, 0, 71, 76, 74, 71],
  ["A7", 69, 0, 0, 73],

  ["D", 74, 0, 69, 78, 0, 76],
  ["G", 74, 0, 71, 67],
  ["D_Fs", 69, 0, 74, 78, 76, 74],
  ["A", 81, 0, 0, 76],
  ["Bm", 78, 0, 81, 74],
  ["G", 79, 0, 78, 74, 0, 71],
  ["A7", 69, 0, 76, 73, 0, 69],
  ["D", 74],
];

function chime(bus: AudioNode, pitch: number, time: number, level: number) {
  // The bright, slightly inharmonic strike decays before the body of the bell.
  tone(bus, pitch, time, level, 0.009, 3.2);
  tone(bus, pitch, time, level * 0.35, 0.005, 1.6, 2.01);
  tone(bus, pitch, time, level * 0.17, 0.003, 0.72, 4.12);
  tone(bus, pitch, time, level * 0.085, 0.003, 0.35, 5.43);
}

function play(harp: AudioNode, bells: AudioNode, index: number, t: number) {
  const [chord, ...phrase] = bars[index];
  const [bass, low, middle, high] = harmony[chord];
  tone(harp, bass, t, 0.105, 0.12, 3.5);
  tone(bells, middle, t, 0.048, 0.32, 3.2, 1.002);
  pluck(harp, low, t, 0.074);
  pluck(harp, middle, t + eighth, 0.062);
  pluck(harp, high, t + 2 * eighth, 0.055);
  pluck(harp, low, t + 3 * eighth, 0.066);
  if (index % 8 !== 7) pluck(harp, index % 2 ? high : middle, t + 4 * eighth, 0.049);

  for (const [step, pitch] of phrase.entries()) {
    if (!pitch) continue;
    const onset = t + step * eighth + 0.012;
    chime(bells, pitch, onset, step % 3 === 0 ? 0.119 : 0.088);
    if (step === 0 && index % 4 === 0) chime(harp, pitch + 12, onset, 0.026);
  }
}

export const carol = { length: bars.length, duration: 6 * eighth, delay: 2 * eighth, play };
