export function generateInternalEan13(): string {
  // Prefijo 200 (uso interno en tienda) + 9 dígitos aleatorios + dígito verificador EAN-13
  const randomDigits = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10)).join('');
  const base12 = `200${randomDigits}`;
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const digit = Number(base12[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const checkDigit = (10 - (sum % 10)) % 10;
  return `${base12}${checkDigit}`;
}

let sharedAudioCtx: AudioContext | null = null;

export function unlockAudioContext(): AudioContext | null {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new AudioCtx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

export function playScannerBeep(): void {
  try {
    const ctx = unlockAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    // Beep nítido y claro característico de escáner comercial Zebra / Honeywell
    osc.frequency.setValueAtTime(1950, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1750, ctx.currentTime + 0.1);
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.12);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(ctx.currentTime);
    osc.stop(ctx.currentTime + 0.12);
  } catch {
    // Audio no disponible en este entorno
  }
}

export function playCameraShutterSound(): void {
  try {
    const ctx = unlockAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }

    const triggerClick = (startOffset: number, dur: number, centerFreq: number, peakGain: number) => {
      const start = ctx.currentTime + startOffset;
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * dur));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i++) {
        data[i] = (Math.random() * 2 - 1) * Math.exp((-i / sampleCount) * 6);
      }

      const noise = ctx.createBufferSource();
      noise.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(centerFreq, start);
      filter.Q.setValueAtTime(1.4, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(peakGain, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + dur);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(ctx.destination);
      noise.start(start);
      noise.stop(start + dur);
    };

    // Doble clic mecánico de obturador ("clic-clac")
    triggerClick(0, 0.032, 2400, 0.55);
    triggerClick(0.06, 0.038, 1650, 0.45);
  } catch {
    // Audio no disponible en este entorno
  }
}
