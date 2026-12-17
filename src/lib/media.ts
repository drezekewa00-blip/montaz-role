import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from 'mediabunny'
import { uid, type Source } from './types'

const inputs = new Map<string, Input>()

export function getInput(src: Source) {
  let inp = inputs.get(src.id)
  if (!inp) {
    inp = new Input({ formats: ALL_FORMATS, source: new BlobSource(src.file) })
    inputs.set(src.id, inp)
  }
  return inp
}

export async function loadSource(file: File): Promise<Source> {
  const id = uid('src')
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) })
  inputs.set(id, input)
  const video = await input.getPrimaryVideoTrack()
  if (!video) throw new Error(`Plik „${file.name}” nie zawiera obrazu wideo.`)
  if (!(await video.canDecode())) {
    throw new Error(
      `Przeglądarka nie umie odczytać obrazu z „${file.name}” (kodek ${video.codec ?? 'nieznany'}). ` +
        'Jeśli to film HEVC/H.265 z telefonu, zainstaluj w Windows „Rozszerzenia wideo HEVC” ze Sklepu Microsoft albo nagrywaj w trybie „Najbardziej zgodne”.',
    )
  }
  const audio = await input.getPrimaryAudioTrack()
  const duration = await input.computeDuration()
  return {
    id,
    file,
    name: file.name,
    url: URL.createObjectURL(file),
    duration,
    width: await video.getDisplayWidth(),
    height: await video.getDisplayHeight(),
    hasAudio: !!audio && (await audio.canDecode()),
  }
}

/** Dekoduje dźwięk źródła do mono 16 kHz (dla Whispera i analizy). */
export async function decodeMono16k(src: Source, onProgress?: (p: number) => void): Promise<Float32Array> {
  const target = 16000
  const out = new Float32Array(Math.ceil(src.duration * target) + target)
  if (!src.hasAudio) return out
  const track = await getInput(src).getPrimaryAudioTrack()
  if (!track) return out
  const sink = new AudioBufferSink(track)
  let lastReport = 0
  for await (const { buffer, timestamp } of sink.buffers()) {
    const ch = buffer.numberOfChannels
    const data: Float32Array[] = []
    for (let c = 0; c < ch; c++) data.push(buffer.getChannelData(c))
    const ratio = buffer.sampleRate / target
    const startIdx = Math.round(timestamp * target)
    const n = Math.floor(buffer.length / ratio)
    for (let i = 0; i < n; i++) {
      // uśrednianie okna (prosty filtr antyaliasingowy)
      const a = Math.floor(i * ratio)
      const b = Math.min(buffer.length, Math.floor((i + 1) * ratio))
      let sum = 0
      for (let c = 0; c < ch; c++) {
        const d = data[c]
        for (let k = a; k < b; k++) sum += d[k]
      }
      const idx = startIdx + i
      if (idx >= 0 && idx < out.length) out[idx] = sum / ((b - a) * ch || 1)
    }
    if (onProgress && timestamp - lastReport > 2) {
      lastReport = timestamp
      onProgress(Math.min(1, timestamp / src.duration))
    }
  }
  onProgress?.(1)
  return out
}

/** Głośność w dB w oknach 0.1 s. */
export function computeRms(samples: Float32Array, rate = 16000, win = 0.1): Float32Array {
  const step = Math.round(rate * win)
  const n = Math.floor(samples.length / step)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = i * step; k < (i + 1) * step; k++) s += samples[k] * samples[k]
    out[i] = 10 * Math.log10(s / step + 1e-10)
  }
  return out
}

/** Ruch w obrazie co 0.5 s: różnica między kolejnymi miniaturkami i środek ruchu w poziomie. */
export async function computeMotion(src: Source, onProgress?: (p: number) => void) {
  const step = 0.5
  const n = Math.max(1, Math.floor(src.duration / step))
  const motion = new Float32Array(n)
  const centroidX = new Float32Array(n).fill(0.5)
  const track = await getInput(src).getPrimaryVideoTrack()
  if (!track) return { motion, centroidX }
  const W = 48
  const H = Math.max(8, Math.round((W * src.height) / src.width))
  const sink = new CanvasSink(track, { width: W, height: H, fit: 'fill', poolSize: 2 })
  const tmp = new OffscreenCanvas(W, H)
  const tctx = tmp.getContext('2d', { willReadFrequently: true })!
  let prev: Uint8ClampedArray | null = null
  const times = Array.from({ length: n }, (_, i) => i * step + 0.01)
  let i = 0
  for await (const wc of sink.canvasesAtTimestamps(times)) {
    if (wc) {
      tctx.drawImage(wc.canvas as CanvasImageSource, 0, 0)
      const px = tctx.getImageData(0, 0, W, H).data
      if (prev) {
        let total = 0
        let wx = 0
        for (let y = 0; y < H; y++)
          for (let x = 0; x < W; x++) {
            const o = (y * W + x) * 4
            const d =
              Math.abs(px[o] - prev[o]) + Math.abs(px[o + 1] - prev[o + 1]) + Math.abs(px[o + 2] - prev[o + 2])
            total += d
            wx += d * x
          }
        motion[i] = Math.min(1, total / (W * H * 3 * 255) / 0.15)
        centroidX[i] = total > 0 ? wx / total / (W - 1) : 0.5
      }
      prev = new Uint8ClampedArray(px)
    }
    i++
    if (onProgress && i % 10 === 0) onProgress(i / n)
  }
  onProgress?.(1)
  return { motion, centroidX }
}

/** Dekoduje fragment dźwięku źródła (do miksu). */
export async function decodeRange(src: Source, start: number, end: number, ctx: BaseAudioContext) {
  const track = await getInput(src).getPrimaryAudioTrack()
  if (!track || !src.hasAudio) return null
  const sink = new AudioBufferSink(track)
  const rate = ctx.sampleRate
  const len = Math.max(1, Math.ceil((end - start) * rate))
  const out = ctx.createBuffer(2, len, rate)
  const L = out.getChannelData(0)
  const R = out.getChannelData(1)
  for await (const { buffer, timestamp } of sink.buffers(Math.max(0, start - 0.1), end)) {
    const ratio = buffer.sampleRate / rate
    const l = buffer.getChannelData(0)
    const r = buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : l
    const offset = (timestamp - start) * rate
    const n = Math.floor(buffer.length / ratio)
    for (let i = 0; i < n; i++) {
      const idx = Math.round(offset + i)
      if (idx < 0 || idx >= len) continue
      const k = Math.floor(i * ratio)
      L[idx] = l[k]
      R[idx] = r[k]
    }
  }
  return out
}
