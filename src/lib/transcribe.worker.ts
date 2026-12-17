/// <reference lib="webworker" />
import { env, pipeline } from '@huggingface/transformers'

env.allowLocalModels = false

type Req = { id: number; audio: Float32Array; language: string; model: string }

const LANG: Record<string, string> = { pl: 'polish', de: 'german', en: 'english' }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const cache = new Map<string, Promise<any>>()

function getPipe(model: string, id: number) {
  let p = cache.get(model)
  if (!p) {
    const files = new Map<string, { loaded: number; total: number }>()
    p = pipeline('automatic-speech-recognition', model, {
      device: 'wasm',
      dtype: 'q8',
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      progress_callback: (e: any) => {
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
      },
    })
    cache.set(model, p)
    p.catch(() => cache.delete(model))
  }
  return p
}

self.onmessage = async (ev: MessageEvent<Req>) => {
  const { id, audio, language, model } = ev.data
  try {
    const pipe = await getPipe(model, id)
    postMessage({ id, type: 'status', text: 'Rozpoznaję mowę…' })
    const base = {
      language: LANG[language] ?? language,
      task: 'transcribe',
      chunk_length_s: 30,
      stride_length_s: 5,
    }
    let out
    let words = true
    try {
      out = await pipe(audio, { ...base, return_timestamps: 'word' })
    } catch (err) {
      console.warn('Brak znaczników słów, używam fragmentów zdań', err)
      words = false
      out = await pipe(audio, { ...base, return_timestamps: true })
    }
    postMessage({ id, type: 'done', chunks: out.chunks ?? [], words })
  } catch (err) {
    postMessage({ id, type: 'error', message: String((err as Error)?.message ?? err) })
  }
}
