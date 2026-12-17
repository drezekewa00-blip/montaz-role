import {
  AudioBufferSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  QUALITY_HIGH,
} from 'mediabunny'
import { renderMix, type MixOptions } from './audio'
import { getInput } from './media'
import { drawFrame } from './render'
import { editDuration, FPS, OUT_H, OUT_W, segmentStarts, segDuration, type Edit, type Source } from './types'

export async function exportEdit(
  edit: Edit,
  sources: Source[],
  mix: MixOptions,
  onProgress: (p: number, text: string) => void,
  signal?: AbortSignal,
): Promise<Blob> {
  await document.fonts.load('900 80px Montserrat').catch(() => {})
  const total = editDuration(edit)
  const videoCodec = await getFirstEncodableVideoCodec(['avc', 'hevc', 'vp9', 'av1'], { width: OUT_W, height: OUT_H })
  if (!videoCodec) throw new Error('Ta przeglądarka nie umie zakodować wideo. Użyj aktualnego Chrome albo Edge.')
  const audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'])
  if (audioCodec !== 'aac') console.warn('Brak kodera AAC w tej przeglądarce, dźwięk będzie w Opus.')

  onProgress(0, 'Miksuję dźwięk…')
  const audio = await renderMix(edit, sources, mix)

  const canvas = new OffscreenCanvas(OUT_W, OUT_H)
  const ctx = canvas.getContext('2d')!
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() })
  const videoSource = new CanvasSource(canvas, { codec: videoCodec, bitrate: 10_000_000, keyFrameInterval: 2 })
  output.addVideoTrack(videoSource, { frameRate: FPS })
  let audioSource: AudioBufferSource | null = null
  if (audioCodec) {
    audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: QUALITY_HIGH })
    output.addAudioTrack(audioSource)
  }
  await output.start()

  const starts = segmentStarts(edit)
  const totalFrames = Math.ceil(total * FPS)
  const sinks = new Map<string, CanvasSink>()
  let frameNo = 0
  for (let i = 0; i < edit.segments.length; i++) {
    const seg = edit.segments[i]
    const src = sources.find((s) => s.id === seg.sourceId)!
    let sink = sinks.get(src.id)
    if (!sink) {
      const track = await getInput(src).getPrimaryVideoTrack()
      // rozdzielczość wystarczająca do wypełnienia 1080x1920 z zapasem na zoom
      const scale = Math.min(1, (Math.max(OUT_W / src.width, OUT_H / src.height) * 1.25))
      sink = new CanvasSink(track!, {
        width: Math.round(src.width * scale),
        height: Math.round(src.height * scale),
        fit: 'fill',
        poolSize: 3,
      })
      sinks.set(src.id, sink)
    }
    const segEndFrame = Math.round((starts[i] + segDuration(seg)) * FPS)
    const times: number[] = []
    const outTimes: number[] = []
    for (; frameNo < segEndFrame && frameNo < totalFrames; frameNo++) {
      const t = frameNo / FPS
      outTimes.push(t)
      times.push(seg.srcStart + (t - starts[i]) * seg.speed)
    }
    let k = 0
    let last: CanvasImageSource | null = null
    for await (const wc of sink.canvasesAtTimestamps(times)) {
      if (signal?.aborted) {
        await output.cancel()
        throw new DOMException('Przerwano', 'AbortError')
      }
      if (wc) last = wc.canvas as CanvasImageSource
      const t = outTimes[k++]
      drawFrame(
        ctx,
        edit,
        t + 1e-4,
        last ? { image: last, width: (last as OffscreenCanvas).width, height: (last as OffscreenCanvas).height } : null,
        total,
      )
      await videoSource.add(t, 1 / FPS)
      if (k % 10 === 0) onProgress(t / total, `Renderuję obraz… ${Math.round((t / total) * 100)}%`)
    }
  }
  if (audioSource) await audioSource.add(audio)
  onProgress(1, 'Zapisuję plik MP4…')
  await output.finalize()
  const buf = (output.target as BufferTarget).buffer!
  return new Blob([buf], { type: 'video/mp4' })
}
