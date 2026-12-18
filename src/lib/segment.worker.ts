/// <reference lib="webworker" />
import { env, pipeline, RawImage } from '@huggingface/transformers'

env.allowLocalModels = false

/**
 * Wycinanie obiektu z tła (samochód, produkt, osoba) modelem BiRefNet lite (licencja MIT).
 * Działa w przeglądarce: WebGPU, jeśli jest dostępne, w przeciwnym razie WebAssembly (wolniej).
 */
export const SEGMENT_MODEL = 'onnx-community/BiRefNet_lite-ONNX'

type Req = { id: number; data: Uint8ClampedArray; width: number; height: number }

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let pipe: Promise<any> | null = null

async function hasWebGpu() {
  try {
    const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu
    return !!gpu && !!(await gpu.requestAdapter())
  } catch {
    return false
  }
}

async function load(id: number) {
  const files = new Map<string, { loaded: number; total: number }>()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const progress_callback = (e: any) => {
    if (e.status === 'progress' && e.file) {
      files.set(e.file, { loaded: e.loaded ?? 0, total: e.total ?? 0 })
      let l = 0
      let t = 0
      for (const f of files.values()) {
        l += f.loaded
        t += f.total
      }
      postMessage({ id, type: 'download', loaded: l, total: t })
    }
  }
  const gpu = await hasWebGpu()
  const tries: { device: 'webgpu' | 'wasm'; dtype: 'fp16' | 'fp32' }[] = gpu
    ? [
        { device: 'webgpu', dtype: 'fp16' },
        { device: 'webgpu', dtype: 'fp32' },
        { device: 'wasm', dtype: 'fp32' },
      ]
    : [
        { device: 'wasm', dtype: 'fp16' },
        { device: 'wasm', dtype: 'fp32' },
      ]
  let last: unknown
  for (const t of tries) {
    try {
      files.clear()
      const p = await pipeline('background-removal', SEGMENT_MODEL, { ...t, progress_callback })
      postMessage({ id, type: 'status', text: t.device === 'webgpu' ? 'karta graficzna' : 'procesor' })
      return p
    } catch (e) {
      console.warn('Nie udało się wczytać modelu wycinania', t, e)
      last = e
    }
  }
  throw last ?? new Error('Nie udało się wczytać modelu wycinania')
}

self.onmessage = async (ev: MessageEvent<Req>) => {
  const { id, data, width, height } = ev.data
  try {
    if (!pipe) {
      pipe = load(id)
      pipe.catch(() => (pipe = null))
    }
    const seg = await pipe
    const img = new RawImage(data, width, height, 4)
    const out = (await seg(img)) as RawImage
    // wynik: obraz RGBA z kanałem alfa = maska; odsyłamy samą maskę w rozmiarze wejścia
    const resized = out.width === width && out.height === height ? out : await out.resize(width, height)
    const mask = new Uint8ClampedArray(width * height)
    const ch = resized.channels
    for (let i = 0; i < mask.length; i++) mask[i] = ch === 4 ? resized.data[i * 4 + 3] : 255
    postMessage({ id, type: 'done', mask }, { transfer: [mask.buffer] })
  } catch (err) {
    postMessage({ id, type: 'error', message: String((err as Error)?.message ?? err) })
  }
}
