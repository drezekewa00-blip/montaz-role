import { CanvasSink } from 'mediabunny'
import { getInput } from './media'
import type { Edit, Segment, Source } from './types'

/** Wycięty obiekt: stopklatka z przezroczystym tłem + ramka obiektu (0..1 względem kadru). */
export interface Cutout {
  canvas: OffscreenCanvas
  width: number
  height: number
  box: { x: number; y: number; w: number; h: number }
}

const cache = new Map<string, Cutout | null>()
const MAX_SIDE = 1024

export const cutoutKey = (seg: Pick<Segment, 'sourceId' | 'srcStart'>) => `${seg.sourceId}@${seg.srcStart.toFixed(2)}`

/** undefined = jeszcze nie liczony, null = nie znaleziono obiektu / błąd */
export function getCutout(seg: Segment): Cutout | null | undefined {
  return cache.get(cutoutKey(seg))
}

export function setCutoutForTests(key: string, c: Cutout | null) {
  cache.set(key, c)
}

let worker: Worker | null = null
let reqId = 0

export interface CutoutProgress {
  phase: 'download' | 'cut'
  loaded?: number
  total?: number
  device?: string
  done?: number
  count?: number
}

function runModel(data: Uint8ClampedArray, width: number, height: number, onProgress: (p: CutoutProgress) => void) {
  if (!worker) worker = new Worker(new URL('./segment.worker.ts', import.meta.url), { type: 'module' })
  const id = ++reqId
  const w = worker
  return new Promise<Uint8ClampedArray>((resolve, reject) => {
    const handler = (ev: MessageEvent) => {
      const d = ev.data
      if (d.id !== id) return
      if (d.type === 'download') onProgress({ phase: 'download', loaded: d.loaded, total: d.total })
      else if (d.type === 'status') onProgress({ phase: 'cut', device: d.text })
      else if (d.type === 'error') {
        w.removeEventListener('message', handler)
        reject(new Error(d.message))
      } else if (d.type === 'done') {
        w.removeEventListener('message', handler)
        resolve(d.mask)
      }
    }
    w.addEventListener('message', handler)
    w.postMessage({ id, data, width, height }, [data.buffer])
  })
}

/** Składa stopklatkę i maskę w obraz z przezroczystym tłem; null, gdy obiekt jest za mały lub go brak. */
export function composeCutout(rgba: Uint8ClampedArray, mask: Uint8ClampedArray, width: number, height: number): Cutout | null {
  const px = new Uint8ClampedArray(rgba)
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1
  let area = 0
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x
      const a = mask[i]
      px[i * 4 + 3] = a
      if (a > 128) {
        area++
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  // obiekt musi zajmować sensowną część kadru (1–92%), inaczej efekt wyglądałby źle
  const ratio = area / (width * height)
  if (maxX < 0 || ratio < 0.01 || ratio > 0.92) return null
  const canvas = new OffscreenCanvas(width, height)
  canvas.getContext('2d')!.putImageData(new ImageData(px, width, height), 0, 0)
  return {
    canvas,
    width,
    height,
    box: { x: minX / width, y: minY / height, w: (maxX - minX + 1) / width, h: (maxY - minY + 1) / height },
  }
}

/** Liczy wycięcia dla wszystkich ujęć z efektem finału, których jeszcze nie ma w pamięci. */
export async function prepareCutouts(edits: Edit[], sources: Source[], onProgress: (p: CutoutProgress) => void) {
  const todo = new Map<string, Segment>()
  for (const e of edits) for (const s of e.segments) if (s.cutout && !cache.has(cutoutKey(s))) todo.set(cutoutKey(s), s)
  let done = 0
  let failed = 0
  let lastError = ''
  for (const [key, seg] of todo) {
    const src = sources.find((x) => x.id === seg.sourceId)
    if (!src) continue
    const track = await getInput(src).getPrimaryVideoTrack()
    if (!track) continue
    const scale = Math.min(1, MAX_SIDE / Math.max(src.width, src.height))
    const width = Math.max(2, Math.round(src.width * scale))
    const height = Math.max(2, Math.round(src.height * scale))
    const sink = new CanvasSink(track, { width, height, fit: 'fill', poolSize: 1 })
    const wc = await sink.getCanvas(seg.srcStart + 0.01)
    if (!wc) continue
    const tmp = new OffscreenCanvas(width, height)
    const tctx = tmp.getContext('2d', { willReadFrequently: true })!
    tctx.drawImage(wc.canvas as CanvasImageSource, 0, 0, width, height)
    const rgba = tctx.getImageData(0, 0, width, height).data
    try {
      const mask = await runModel(new Uint8ClampedArray(rgba), width, height, onProgress)
      cache.set(key, composeCutout(rgba, mask, width, height))
    } catch (e) {
      // błąd sieci albo modelu: nie zapisujemy, żeby można było spróbować ponownie
      console.error(e)
      failed++
      lastError = (e as Error).message
    }
    done++
    onProgress({ phase: 'cut', done, count: todo.size })
  }
  if (failed && failed === todo.size) throw new Error(lastError || 'model wycinania nie zadziałał')
  return { count: todo.size, found: [...todo.keys()].filter((k) => cache.get(k)).length }
}
