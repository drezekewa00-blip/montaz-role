import { decodeRange } from './media'
import { STYLES } from './styles'
import { segmentStarts, segDuration, editDuration, type Edit, type SfxKind, type Source } from './types'

export const RATE = 48000

/* ---------- muzyka generowana (bez licencji, za darmo) ---------- */

const SCALES: Record<string, number[][]> = {
  // akordy jako półtony względem toniki
  energia: [[0, 3, 7], [8, 12, 15], [3, 7, 10], [10, 14, 17]],
  spokoj: [[0, 4, 7, 11], [9, 12, 16, 19], [5, 9, 12, 16], [7, 11, 14, 17]],
  pop: [[0, 4, 7], [7, 11, 14], [9, 12, 16], [5, 9, 12]],
  film: [[0, 3, 7], [5, 8, 12], [8, 12, 15], [7, 11, 14]],
}

function noiseBuffer(ctx: BaseAudioContext, seconds: number) {
  const b = ctx.createBuffer(1, Math.ceil(seconds * ctx.sampleRate), ctx.sampleRate)
  const d = b.getChannelData(0)
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  return b
}

export async function generateMusic(edit: Edit, duration: number): Promise<AudioBuffer> {
  const style = STYLES[edit.settings.style]
  const mood = style.musicMood
  const ctx = new OfflineAudioContext(2, Math.ceil((duration + 1) * RATE), RATE)
  const master = ctx.createGain()
  master.gain.value = 0.5
  const comp = ctx.createDynamicsCompressor()
  master.connect(comp).connect(ctx.destination)
  const beat = 60 / style.bpm
  const seed = edit.settings.musicSeed
  const root = 45 + ((seed * 5) % 12) // A2 + przesunięcie
  const prog = SCALES[mood]
  const rot = seed % prog.length
  const noise = noiseBuffer(ctx, 1)
  const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12)

  const kick = (t: number, v = 1) => {
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.setValueAtTime(150, t)
    o.frequency.exponentialRampToValueAtTime(40, t + 0.12)
    g.gain.setValueAtTime(v, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35)
    o.connect(g).connect(master)
    o.start(t)
    o.stop(t + 0.4)
  }
  const snare = (t: number, v = 0.5) => {
    const s = ctx.createBufferSource()
    s.buffer = noise
    const f = ctx.createBiquadFilter()
    f.type = 'highpass'
    f.frequency.value = 1500
    const g = ctx.createGain()
    g.gain.setValueAtTime(v, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.18)
    s.connect(f).connect(g).connect(master)
    s.start(t, Math.random() * 0.5, 0.2)
  }
  const hat = (t: number, v = 0.12) => {
    const s = ctx.createBufferSource()
    s.buffer = noise
    const f = ctx.createBiquadFilter()
    f.type = 'highpass'
    f.frequency.value = 7000
    const g = ctx.createGain()
    g.gain.setValueAtTime(v, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.05)
    s.connect(f).connect(g).connect(master)
    s.start(t, Math.random() * 0.5, 0.06)
  }
  const tone = (t: number, d: number, midi: number, type: OscillatorType, v: number, attack = 0.01, cutoff = 2500) => {
    const o = ctx.createOscillator()
    o.type = type
    o.frequency.value = hz(midi)
    const f = ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = cutoff
    const g = ctx.createGain()
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(v, t + attack)
    g.gain.setValueAtTime(v, t + Math.max(attack, d - 0.1))
    g.gain.linearRampToValueAtTime(0, t + d)
    o.connect(f).connect(g).connect(master)
    o.start(t)
    o.stop(t + d + 0.05)
  }

  const bars = Math.ceil(duration / (beat * 4)) + 1
  for (let bar = 0; bar < bars; bar++) {
    const t0 = bar * beat * 4
    const chord = prog[(bar + rot) % prog.length]
    const intro = bar === 0
    for (let b = 0; b < 4; b++) {
      const t = t0 + b * beat
      if (mood === 'energia') {
        kick(t)
        if (b % 2 === 1) snare(t, 0.45)
        hat(t + beat / 2, 0.14)
        if (!intro) {
          tone(t + beat / 2, beat * 0.45, root - 12 + chord[0], 'sawtooth', 0.14, 0.005, 600)
          tone(t, beat * 0.3, root + 12 + chord[(b + bar) % chord.length], 'square', 0.035, 0.005, 3000)
        }
      } else if (mood === 'pop') {
        if (b === 0 || b === 2) kick(t, 0.8)
        if (b === 1 || b === 3) snare(t, 0.3)
        hat(t, 0.06)
        hat(t + beat / 2, 0.08)
        tone(t, beat * 0.9, root - 12 + chord[0], 'triangle', 0.18, 0.01, 900)
        tone(t + beat / 2, beat * 0.25, root + 12 + chord[(b * 2 + bar) % chord.length], 'triangle', 0.06)
      } else if (mood === 'film') {
        if (b === 0) kick(t, 0.6)
        if (b === 2 && !intro) snare(t, 0.2)
      }
    }
    // podkład akordowy
    const padV = mood === 'spokoj' ? 0.07 : mood === 'film' ? 0.06 : 0.03
    for (const n of chord) tone(t0, beat * 4, root + n, mood === 'film' ? 'sawtooth' : 'sine', padV, beat, mood === 'film' ? 1200 : 2000)
    if (mood === 'spokoj') {
      for (let b = 0; b < 8; b++) {
        const n = chord[(b * 3 + bar) % chord.length]
        tone(t0 + (b * beat) / 2, beat * 0.9, root + 12 + n, 'sine', 0.05, 0.02)
      }
      tone(t0, beat * 4, root - 12 + chord[0], 'sine', 0.12, 0.2, 400)
    }
    if (mood === 'film') tone(t0, beat * 4, root - 24 + chord[0], 'sine', 0.2, 0.5, 300)
  }
  return ctx.startRendering()
}

/* ---------- efekty dźwiękowe ---------- */

function scheduleSfx(ctx: BaseAudioContext, dest: AudioNode, kind: SfxKind, t: number) {
  const g = ctx.createGain()
  g.connect(dest)
  if (kind === 'whoosh' || kind === 'hit') {
    const s = ctx.createBufferSource()
    s.buffer = noiseBuffer(ctx, 0.8)
    const f = ctx.createBiquadFilter()
    f.type = 'bandpass'
    f.Q.value = 1.2
    if (kind === 'whoosh') {
      f.frequency.setValueAtTime(400, t)
      f.frequency.exponentialRampToValueAtTime(4000, t + 0.25)
      f.frequency.exponentialRampToValueAtTime(800, t + 0.5)
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(0.35, t + 0.22)
      g.gain.linearRampToValueAtTime(0, t + 0.5)
    } else {
      f.frequency.value = 900
      g.gain.setValueAtTime(0.5, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.6)
      const o = ctx.createOscillator()
      const og = ctx.createGain()
      o.frequency.setValueAtTime(90, t)
      o.frequency.exponentialRampToValueAtTime(35, t + 0.5)
      og.gain.setValueAtTime(0.9, t)
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.6)
      o.connect(og).connect(dest)
      o.start(t)
      o.stop(t + 0.65)
    }
    s.connect(f).connect(g)
    s.start(t)
  } else {
    const o = ctx.createOscillator()
    o.type = 'sine'
    if (kind === 'pop') {
      o.frequency.setValueAtTime(500, t)
      o.frequency.exponentialRampToValueAtTime(1100, t + 0.06)
      g.gain.setValueAtTime(0.35, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.15)
    } else {
      o.frequency.value = 1568
      g.gain.setValueAtTime(0.25, t)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.8)
    }
    o.connect(g)
    o.start(t)
    o.stop(t + 0.9)
  }
}

/* ---------- pełny miks rolki ---------- */

export interface MixOptions {
  ownMusic?: AudioBuffer | null
  onProgress?: (p: number) => void
}

const rangeCache = new Map<string, AudioBuffer | null>()

export async function renderMix(edit: Edit, sources: Source[], opts: MixOptions = {}): Promise<AudioBuffer> {
  const dur = Math.max(0.5, editDuration(edit))
  const ctx = new OfflineAudioContext(2, Math.ceil(dur * RATE), RATE)
  const s = edit.settings
  const starts = segmentStarts(edit)

  // 1) dźwięk z nagrań
  const voice = ctx.createGain()
  voice.gain.value = s.sourceVolume
  voice.connect(ctx.destination)
  for (let i = 0; i < edit.segments.length; i++) {
    const seg = edit.segments[i]
    const src = sources.find((x) => x.id === seg.sourceId)
    if (!src || s.sourceVolume <= 0) continue
    const key = `${src.id}:${seg.srcStart.toFixed(3)}:${seg.srcEnd.toFixed(3)}`
    let buf = rangeCache.get(key)
    if (buf === undefined) {
      buf = await decodeRange(src, seg.srcStart, seg.srcEnd, ctx)
      rangeCache.set(key, buf)
    }
    opts.onProgress?.((i + 1) / (edit.segments.length + 2))
    if (!buf) continue
    const node = ctx.createBufferSource()
    node.buffer = buf
    node.playbackRate.value = seg.speed
    const g = ctx.createGain()
    const t = starts[i]
    const d = segDuration(seg)
    // krótkie wyciszenia na cięciach, bez trzasków
    g.gain.setValueAtTime(0, t)
    g.gain.linearRampToValueAtTime(1, t + 0.02)
    g.gain.setValueAtTime(1, Math.max(t + 0.02, t + d - 0.03))
    g.gain.linearRampToValueAtTime(0, t + d)
    node.connect(g).connect(voice)
    node.start(t)
    node.stop(t + d)
  }

  // 2) muzyka z wyciszaniem pod mową
  if (s.musicOn && s.musicVolume > 0) {
    const music = opts.ownMusic ?? (await generateMusic(edit, dur))
    const node = ctx.createBufferSource()
    node.buffer = music
    node.loop = !!opts.ownMusic
    const duck = ctx.createGain()
    const base = 0.55 * s.musicVolume
    const low = 0.16 * s.musicVolume
    duck.gain.setValueAtTime(0, 0)
    // „Nocny klimat”: muzyka narasta przez pierwsze sekundy
    if (s.style === 'nocna') {
      duck.gain.linearRampToValueAtTime(base * 0.35, 0.3)
      duck.gain.linearRampToValueAtTime(base, Math.min(4, dur * 0.3))
    } else duck.gain.linearRampToValueAtTime(base, 0.4)
    const speech = s.sourceVolume > 0 ? edit.captions : []
    let lastEnd = s.style === 'nocna' ? Math.min(4, dur * 0.3) : 0.4
    for (const c of speech) {
      if (c.start - lastEnd > 0.6) {
        duck.gain.setValueAtTime(base, Math.max(lastEnd + 0.3, 0.4))
      }
      duck.gain.linearRampToValueAtTime(low, Math.max(0.41, c.start - 0.05))
      duck.gain.setValueAtTime(low, c.end)
      lastEnd = c.end
    }
    if (speech.length) duck.gain.linearRampToValueAtTime(base, Math.min(dur, lastEnd + 0.4))
    duck.gain.setValueAtTime(base, Math.max(0.5, lastEnd + 0.45, dur - 1.2))
    duck.gain.linearRampToValueAtTime(0, dur)
    node.connect(duck).connect(ctx.destination)
    node.start(0)
  }

  // 3) efekty dźwiękowe
  const fx = ctx.createGain()
  fx.gain.value = 0.7
  fx.connect(ctx.destination)
  for (const e of edit.sfx) scheduleSfx(ctx, fx, e.kind, e.time)

  const out = await ctx.startRendering()
  opts.onProgress?.(1)
  return out
}

export async function decodeMusicFile(file: File): Promise<AudioBuffer> {
  const ctx = new OfflineAudioContext(2, RATE, RATE)
  return ctx.decodeAudioData(await file.arrayBuffer())
}
