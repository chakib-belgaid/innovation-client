export function tone(
  bus: AudioNode,
  pitch: number,
  time: number,
  level: number,
  attack: number,
  tail: number,
  partial = 1,
) {
  const ctx = bus.context;
  const voice = ctx.createOscillator(),
    gain = ctx.createGain();
  voice.frequency.value = 440 * 2 ** ((pitch - 69) / 12) * partial;
  voice.connect(gain).connect(bus);
  gain.gain.setValueAtTime(0, time);
  gain.gain.linearRampToValueAtTime(level, time + attack);
  gain.gain.exponentialRampToValueAtTime(0.00005, time + attack + tail);
  voice.start(time);
  voice.stop(time + attack + tail + 0.02);
}

export function pluck(bus: AudioNode, pitch: number, t: number, gain: number) {
  tone(bus, pitch, t, gain, 0.014, 2.7);
  tone(bus, pitch, t, gain * 0.34, 0.006, 1.3, 2.003);
  tone(bus, pitch, t, gain * 0.13, 0.004, 0.8, 3.012);
}
