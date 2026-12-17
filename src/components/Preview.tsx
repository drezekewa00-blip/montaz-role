import { useEffect, useRef, useState } from 'react'
import { renderMix } from '../lib/audio'
import { drawFrame, drawSafeZones, locate, type SafeZoneView } from '../lib/render'
import { editDuration, OUT_H, OUT_W, type Edit, type Source } from '../lib/types'

interface Props {
  edit: Edit
  sources: Source[]
  ownMusic: AudioBuffer | null
  safeZone: SafeZoneView
}

const SCALE = 0.5

export function Preview({ edit, sources, ownMusic, safeZone }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const holderRef = useRef<HTMLDivElement>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [mixReady, setMixReady] = useState(false)
  const state = useRef({
    t: 0,
    playing: false,
    startedAt: 0,
    perfStart: 0,
    node: null as AudioBufferSourceNode | null,
    mix: null as AudioBuffer | null,
    actx: null as AudioContext | null,
    pool: new Map<string, HTMLVideoElement[]>(),
    edit,
    safeZone,
  })
  const total = editDuration(edit)
  state.current.edit = edit
  state.current.safeZone = safeZone

  // elementy wideo dla każdego źródła (po dwa, żeby kolejne ujęcie było gotowe wcześniej)
  useEffect(() => {
    const st = state.current
    for (const src of sources) {
      if (st.pool.has(src.id)) continue
      const els = [0, 1].map(() => {
        const v = document.createElement('video')
        v.src = src.url
        v.muted = true
        v.playsInline = true
        v.preload = 'auto'
        holderRef.current?.appendChild(v)
        return v
      })
      st.pool.set(src.id, els)
    }
  }, [sources])

  // miks dźwięku dla podglądu
  useEffect(() => {
    let cancelled = false
    setMixReady(false)
    const timer = setTimeout(async () => {
      try {
        const mix = await renderMix(edit, sources, { ownMusic })
        if (cancelled) return
        state.current.mix = mix
        setMixReady(true)
        if (state.current.playing) restartAudio()
      } catch (e) {
        console.error(e)
      }
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [edit, sources, ownMusic])

  function now() {
    const st = state.current
    if (!st.playing) return st.t
    if (st.node && st.actx) return st.actx.currentTime - st.startedAt
    return (performance.now() - st.perfStart) / 1000
  }

  function stopAudio() {
    const st = state.current
    try {
      st.node?.stop()
    } catch {
      /* już zatrzymane */
    }
    st.node = null
  }

  function restartAudio() {
    const st = state.current
    stopAudio()
    st.perfStart = performance.now() - st.t * 1000
    if (!st.mix) return
    if (!st.actx) st.actx = new AudioContext()
    void st.actx.resume()
    const node = st.actx.createBufferSource()
    node.buffer = st.mix
    node.connect(st.actx.destination)
    node.start(0, Math.min(st.t, st.mix.duration))
    st.startedAt = st.actx.currentTime - st.t
    st.node = node
  }

  function play() {
    const st = state.current
    if (st.t >= editDuration(st.edit) - 0.05) st.t = 0
    st.playing = true
    setPlaying(true)
    restartAudio()
  }

  function pause() {
    const st = state.current
    st.t = now()
    st.playing = false
    setPlaying(false)
    stopAudio()
    for (const els of st.pool.values()) els.forEach((v) => v.pause())
  }

  function seek(t: number) {
    const st = state.current
    st.t = t
    setTime(t)
    if (st.playing) restartAudio()
  }

  // pętla rysowania
  useEffect(() => {
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    let raf = 0
    let lastUi = 0
    const loop = () => {
      raf = requestAnimationFrame(loop)
      const st = state.current
      const e = st.edit
      const dur = editDuration(e)
      let t = now()
      if (st.playing && t >= dur) {
        st.t = dur
        st.playing = false
        setPlaying(false)
        stopAudio()
        t = dur
      }
      if (st.playing) st.t = t
      const loc = locate(e, Math.min(t, dur - 0.001))
      let frame = null
      const active = new Set<HTMLVideoElement>()
      if (loc) {
        const els = st.pool.get(loc.seg.sourceId)
        const v = els?.[loc.index % 2]
        if (v) {
          active.add(v)
          v.playbackRate = loc.seg.speed
          if (st.playing) {
            if (Math.abs(v.currentTime - loc.srcTime) > 0.3) v.currentTime = loc.srcTime
            if (v.paused) void v.play().catch(() => {})
          } else {
            if (!v.paused) v.pause()
            if (Math.abs(v.currentTime - loc.srcTime) > 0.04 && !v.seeking) v.currentTime = loc.srcTime
          }
          if (v.readyState >= 2) frame = { image: v, width: v.videoWidth, height: v.videoHeight }
        }
        // przygotuj następne ujęcie
        const next = e.segments[loc.index + 1]
        if (next) {
          const nv = st.pool.get(next.sourceId)?.[(loc.index + 1) % 2]
          if (nv && nv !== v) {
            active.add(nv)
            if (!nv.paused) nv.pause()
            if (Math.abs(nv.currentTime - next.srcStart) > 0.05 && !nv.seeking) nv.currentTime = next.srcStart
          }
        }
      }
      for (const els of st.pool.values()) for (const v of els) if (!active.has(v) && !v.paused) v.pause()
      ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0)
      drawFrame(ctx, e, t, frame, dur)
      drawSafeZones(ctx, st.safeZone)
      const n = performance.now()
      if (n - lastUi > 100) {
        lastUi = n
        setTime(t)
      }
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(
    () => () => {
      stopAudio()
      state.current.actx?.close()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  return (
    <div className="preview">
      <div className="phone">
        <canvas ref={canvasRef} width={OUT_W * SCALE} height={OUT_H * SCALE} onClick={() => (playing ? pause() : play())} />
        {!playing && (
          <button className="bigplay" onClick={play} aria-label="Odtwórz">
            ▶
          </button>
        )}
      </div>
      <div className="transport">
        <button onClick={() => (playing ? pause() : play())}>{playing ? 'Pauza' : 'Odtwórz'}</button>
        <input
          type="range"
          min={0}
          max={total}
          step={0.01}
          value={Math.min(time, total)}
          onChange={(e) => seek(+e.target.value)}
          aria-label="Pozycja"
        />
        <span className="time">
          {fmt(time)} / {fmt(total)}
        </span>
      </div>
      {!mixReady && <p className="hint">Przygotowuję dźwięk do podglądu…</p>}
      <div ref={holderRef} className="hidden-videos" aria-hidden />
    </div>
  )
}

export const fmt = (t: number) => {
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  return `${m}:${s.toString().padStart(2, '0')}`
}
