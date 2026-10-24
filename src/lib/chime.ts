"use client";

let ctx: AudioContext | null = null;

/** Must be called from a user gesture once, so browsers allow audio afterwards. */
export function unlockAudio() {
  if (!ctx) ctx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
  if (ctx.state === "suspended") ctx.resume();
}

/** A loud alert generated in the browser (no audio files): a bright two-note pattern, repeated, through a limiter at full volume. */
export function chime(notes: number[] = [880, 1318.5], repeats = 3) {
  if (!ctx || ctx.state !== "running") return;
  const c = ctx;
  const t0 = c.currentTime;
  // Compressor keeps the stacked square waves loud without clipping into crackle.
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -12;
  comp.ratio.value = 12;
  comp.connect(c.destination);
  const master = c.createGain();
  master.gain.value = 1;
  master.connect(comp);
  for (let r = 0; r < repeats; r++) {
    notes.forEach((freq, i) => {
      const start = t0 + r * (notes.length * 0.2 + 0.25) + i * 0.2;
      for (const type of ["square", "sawtooth"] as OscillatorType[]) {
        const osc = c.createOscillator();
        const gain = c.createGain();
        osc.type = type;
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.9, start + 0.01);
        gain.gain.setValueAtTime(0.9, start + 0.16);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.2);
        osc.connect(gain).connect(master);
        osc.start(start);
        osc.stop(start + 0.22);
      }
    });
  }
}
