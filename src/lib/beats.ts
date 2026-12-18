/**
 * Wykrywanie uderzeń (beatów) w muzyce, w całości w przeglądarce.
 * Krzywa „nowych dźwięków” (onset) z energii w pasmach → tempo z autokorelacji → siatka beatów
 * dopasowana do lokalnych szczytów (muzyka grana na żywo lekko „pływa”).
 */

export interface BeatInfo {
  bpm: number
  /** czasy uderzeń w sekundach od początku utworu */
  beats: number[]
  /** pewność wykrycia 0..1 (niska = utwór bez wyraźnego rytmu) */
  confidence: number
}

const HOP = 512

/** Krzywa onsetów: dodatnie przyrosty log-energii w trzech pasmach (bas, środek, góra). */
export function onsetEnvelope(samples: Float32Array, rate: number): { env: Float32Array; fps: number } {
  const n = Math.floor(samples.length / HOP)
  const env = new Float32Array(n)
  // proste filtry jednobiegunowe: bas < ~150 Hz, góra > ~2 kHz
  const aLow = Math.exp((-2 * Math.PI * 150) / rate)
  const aHigh = Math.exp((-2 * Math.PI * 2000) / rate)
  let low = 0
  let lp2k = 0
  let prev = [0, 0, 0]
  for (let i = 0; i < n; i++) {
    let eL = 0
    let eM = 0
    let eH = 0
    for (let k = i * HOP; k < (i + 1) * HOP; k++) {
      const x = samples[k]
      low = (1 - aLow) * x + aLow * low
      lp2k = (1 - aHigh) * x + aHigh * lp2k
      const high = x - lp2k
      const mid = lp2k - low
      eL += low * low
      eM += mid * mid
      eH += high * high
    }
    const cur = [Math.log1p(eL * 1000), Math.log1p(eM * 1000), Math.log1p(eH * 1000)]
    // bas liczy się podwójnie: stopa perkusji najlepiej wyznacza puls
    env[i] = 2 * Math.max(0, cur[0] - prev[0]) + Math.max(0, cur[1] - prev[1]) + Math.max(0, cur[2] - prev[2])
    prev = cur
  }
  // odjęcie lokalnej średniej (ok. 0,5 s), żeby głośne fragmenty nie dominowały
  const fps = rate / HOP
  const w = Math.max(1, Math.round(fps * 0.25))
  const out = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n + w; i++) {
    if (i < n) sum += env[i]
    if (i - 2 * w - 1 >= 0) sum -= env[i - 2 * w - 1]
    const c = i - w
    if (c >= 0 && c < n) {
      const cnt = Math.min(n, c + w + 1) - Math.max(0, c - w)
      out[c] = Math.max(0, env[c] - sum / cnt)
    }
  }
  return { env: out, fps }
}

/** Tempo (BPM) z autokorelacji krzywej onsetów, z preferencją okolic 120 BPM. */
export function estimateTempo(env: Float32Array, fps: number, minBpm = 70, maxBpm = 180) {
  const minLag = Math.floor((60 * fps) / maxBpm)
  const maxLag = Math.ceil((60 * fps) / minBpm)
  const n = env.length
  let mean = 0
  for (let i = 0; i < n; i++) mean += env[i]
  mean /= n || 1
  let zero = 0
  for (let i = 0; i < n; i++) zero += (env[i] - mean) ** 2
  const ac = (lag: number) => {
    let s = 0
    for (let i = 0; i + lag < n; i++) s += (env[i] - mean) * (env[i + lag] - mean)
    return s / (n - lag)
  }
  let best = minLag
  let bestScore = -Infinity
  const scores: number[] = []
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag
    // wzmocnienie: ten sam puls co 2 i 4 uderzenia (takty)
    const raw = ac(lag) + 0.5 * ac(lag * 2) + 0.25 * ac(lag * 4)
    const prior = Math.exp(-0.5 * (Math.log2(bpm / 120) / 0.9) ** 2)
    const score = raw * prior
    scores.push(score)
    if (score > bestScore) {
      bestScore = score
      best = lag
    }
  }
  // dokładniejszy okres: parabola wokół najlepszego opóźnienia
  const i = best - minLag
  let period = best
  if (i > 0 && i < scores.length - 1) {
    const a = scores[i - 1]
    const b = scores[i]
    const c = scores[i + 1]
    const d = a - 2 * b + c
    if (d < 0) period = best + (0.5 * (a - c)) / d
  }
  const variance = zero / (n || 1)
  const confidence = variance > 0 ? Math.max(0, Math.min(1, bestScore / variance)) : 0
  return { bpm: (60 * fps) / period, period, confidence }
}

/** Pełne wykrycie beatów z próbek mono. */
export function detectBeats(samples: Float32Array, rate: number): BeatInfo {
  const { env, fps } = onsetEnvelope(samples, rate)
  if (env.length < fps * 2) return { bpm: 120, beats: grid(120, samples.length / rate), confidence: 0 }
  const { bpm, period, confidence } = estimateTempo(env, fps)

  // faza: przesunięcie siatki, które trafia w najwięcej onsetów
  const P = period
  let bestOff = 0
  let bestSum = -1
  const steps = Math.max(1, Math.round(P))
  for (let o = 0; o < steps; o++) {
    let s = 0
    for (let t = o; t < env.length; t += P) s += env[Math.round(t)] ?? 0
    if (s > bestSum) {
      bestSum = s
      bestOff = o
    }
  }

  // śledzenie: każdy kolejny beat szukany w oknie ±15% okresu wokół przewidywanego miejsca
  const beats: number[] = []
  let t = bestOff
  const win = Math.max(1, Math.round(P * 0.15))
  while (t < env.length) {
    const c = Math.round(t)
    let bi = c
    let bv = -1
    for (let k = c - win; k <= c + win; k++) {
      if (k < 0 || k >= env.length) continue
      // lekka kara za odejście od siatki
      const v = env[k] * (1 - (0.5 * Math.abs(k - t)) / (win + 1))
      if (v > bv) {
        bv = v
        bi = k
      }
    }
    // przy ciszy zostań na siatce
    const pos = bv > 0 ? 0.7 * bi + 0.3 * t : t
    beats.push(pos / fps)
    t = pos + P
  }
  return { bpm, beats, confidence }
}

/** Równa siatka beatów (np. dla muzyki generowanej przez aplikację). */
export function grid(bpm: number, duration: number, offset = 0): number[] {
  const b = 60 / bpm
  const out: number[] = []
  for (let t = offset; t < duration + 1e-6; t += b) out.push(+t.toFixed(4))
  return out
}

/** Beaty dla rolki o długości `duration`: utwór zapętlony jak w miksie. */
export function loopBeats(info: BeatInfo, musicDuration: number, duration: number): number[] {
  const out: number[] = []
  if (!info.beats.length || musicDuration <= 0) return grid(info.bpm, duration)
  for (let base = 0; base < duration; base += musicDuration) {
    for (const b of info.beats) {
      const t = base + b
      if (t > duration) break
      if (!out.length || t - out[out.length - 1] > 0.15) out.push(t)
    }
  }
  return out
}

/** Miksuje AudioBuffer do mono (bez zmiany częstotliwości). */
export function toMono(buf: AudioBuffer): Float32Array {
  const out = new Float32Array(buf.length)
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c)
    for (let i = 0; i < d.length; i++) out[i] += d[i] / buf.numberOfChannels
  }
  return out
}
