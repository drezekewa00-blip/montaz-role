import type { Lang, Word } from './types'

export type WhisperModel = 'Xenova/whisper-base' | 'Xenova/whisper-small'

let worker: Worker | null = null
let reqId = 0

export interface TranscribeProgress {
  phase: 'download' | 'recognize'
  loaded?: number
  total?: number
  text?: string
}

export function transcribe(
  audio16k: Float32Array,
  language: Lang,
  model: WhisperModel,
  onProgress: (p: TranscribeProgress) => void,
): Promise<Word[]> {
  if (!worker) worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' })
  const id = ++reqId
  const w = worker
  return new Promise((resolve, reject) => {
    const handler = (ev: MessageEvent) => {
      const d = ev.data
      if (d.id !== id) return
      if (d.type === 'download') onProgress({ phase: 'download', loaded: d.loaded, total: d.total })
      else if (d.type === 'status') onProgress({ phase: 'recognize', text: d.text })
      else if (d.type === 'error') {
        w.removeEventListener('message', handler)
        reject(new Error(d.message))
      } else if (d.type === 'done') {
        w.removeEventListener('message', handler)
        resolve(toWords(d.chunks, d.words))
      }
    }
    w.addEventListener('message', handler)
    // kopia, bo bufor jest przekazywany do wątku
    const copy = audio16k.slice()
    w.postMessage({ id, audio: copy, language, model }, [copy.buffer])
  })
}

interface Chunk {
  text: string
  timestamp: [number, number | null]
}

/** Zamienia wynik Whispera na listę słów; dla fragmentów zdań rozkłada czas proporcjonalnie do długości słów. */
function toWords(chunks: Chunk[], wordLevel: boolean): Word[] {
  const out: Word[] = []
  for (const c of chunks) {
    const start = c.timestamp[0] ?? 0
    const end = c.timestamp[1] ?? start + 1
    const text = c.text.trim()
    if (!text) continue
    if (wordLevel) {
      out.push({ text, start, end: Math.max(end, start + 0.05) })
      continue
    }
    const parts = text.split(/\s+/)
    const totalLen = parts.reduce((a, p) => a + p.length + 1, 0)
    let t = start
    for (const p of parts) {
      const d = ((end - start) * (p.length + 1)) / totalLen
      out.push({ text: p, start: t, end: t + d })
      t += d
    }
  }
  // usuń opisy dźwięków w nawiasach, np. [muzyka]
  return out.filter((w) => !/^[[(].*[\])]$/.test(w.text))
}
