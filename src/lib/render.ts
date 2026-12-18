import { combinedSafeZone, FILTERS, SAFE_ZONES } from './styles'
import { getCutout, type Cutout } from './cutout'
import { OUT_H, OUT_W, segDuration, type Edit } from './types'

export type SafeZoneView = 'off' | 'instagram' | 'tiktok' | 'both'

export interface FrameSource {
  image: CanvasImageSource
  width: number
  height: number
}

/** Znajduje ujęcie dla czasu t w gotowej rolce. */
export function locate(edit: Edit, t: number) {
  let acc = 0
  for (let i = 0; i < edit.segments.length; i++) {
    const seg = edit.segments[i]
    const d = segDuration(seg)
    if (t < acc + d || i === edit.segments.length - 1) {
      const local = Math.min(Math.max(0, t - acc), d)
      return { index: i, seg, local, segStart: acc, srcTime: seg.srcStart + local * seg.speed, progress: d ? local / d : 0 }
    }
    acc += d
  }
  return null
}

const ease = (x: number) => x * x * (3 - 2 * x)

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
type Geo = { dx: number; dy: number; dw: number; dh: number }

/** Siła „uderzenia” 1 → 0 w ciągu ok. 0,15 s po każdym beacie. */
export function beatPulse(edit: Edit, t: number) {
  const b = edit.beats
  if (!b?.length) return 0
  let lo = 0
  let hi = b.length - 1
  if (t < b[0]) return 0
  while (lo < hi) {
    const m = (lo + hi + 1) >> 1
    if (b[m] <= t) lo = m
    else hi = m - 1
  }
  return Math.exp(-(t - b[lo]) / 0.09)
}

let glowCanvas: OffscreenCanvas | null = null

/** Poświata: jasne miejsca (reflektory, odblaski) rozmyte i dodane na wierzch, liczone w 1/4 rozdzielczości. */
function drawGlow(ctx: Ctx, frame: FrameSource, g: Geo, strength: number) {
  const W = OUT_W / 4
  const H = OUT_H / 4
  glowCanvas ??= new OffscreenCanvas(W, H)
  const gc = glowCanvas.getContext('2d')!
  gc.globalCompositeOperation = 'copy'
  gc.filter = 'brightness(0.7) contrast(4) saturate(0.5) blur(8px)'
  gc.drawImage(frame.image, g.dx / 4, g.dy / 4, g.dw / 4, g.dh / 4)
  gc.filter = 'none'
  ctx.save()
  ctx.globalCompositeOperation = 'screen'
  ctx.globalAlpha = Math.min(0.85, strength)
  ctx.drawImage(glowCanvas, 0, 0, OUT_W, OUT_H)
  ctx.restore()
}

/**
 * Finał: rozmyte, przyciemnione tło, a na nim obiekt wycięty z tła, który wjeżdża z rozmyciem ruchu
 * i podskakuje na każdym uderzeniu muzyki, z białą poświatą wokół krawędzi.
 */
function drawCutoutScene(ctx: Ctx, frame: FrameSource, cut: Cutout, bg: Geo, fg: Geo, css: string, local: number, hit: number) {
  ctx.filter = `${css === 'none' ? '' : css} blur(14px) brightness(0.55)`
  ctx.drawImage(frame.image, bg.dx, bg.dy, bg.dw, bg.dh)
  ctx.filter = 'none'
  // środek obiektu: wokół niego skalujemy przy podskoku
  const cx = fg.dx + (cut.box.x + cut.box.w / 2) * fg.dw
  const cy = fg.dy + (cut.box.y + cut.box.h / 2) * fg.dh
  const enter = Math.min(1, local / 0.22)
  const slide = (1 - ease(enter)) * -OUT_W * 0.9
  const s = 1.06 + 0.07 * hit
  const lift = -36 * hit
  const draw = (offset: number, alpha: number, glow: boolean) => {
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.translate(cx + slide + offset, cy + lift)
    ctx.scale(s, s)
    ctx.translate(-cx, -cy)
    ctx.filter = glow
      ? `${css === 'none' ? '' : css} drop-shadow(0 0 10px rgba(255,255,255,0.9)) drop-shadow(0 0 34px rgba(190,220,255,0.55))`
      : css
    ctx.drawImage(cut.canvas, fg.dx, fg.dy, fg.dw, fg.dh)
    ctx.restore()
  }
  // smuga ruchu przy wjeździe
  if (enter < 1) for (let k = 4; k >= 1; k--) draw(-k * 70 * (1 - enter), 0.18, false)
  draw(0, 1, true)
}

export function drawFrame(
  ctx: Ctx,
  edit: Edit,
  t: number,
  frame: FrameSource | null,
  total: number,
) {
  const s = edit.settings
  ctx.save()
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, OUT_W, OUT_H)
  const loc = locate(edit, t)
  if (loc && frame && frame.width > 0) {
    const { seg, progress } = loc
    const filter = FILTERS[s.filter]
    const zoom = seg.zoomFrom + (seg.zoomTo - seg.zoomFrom) * ease(progress)
    // wypełnij 9:16 (przytnij bok), środek kadru wg focusX
    const fit = (z: number) => {
      const scale = Math.max(OUT_W / frame.width, OUT_H / frame.height) * z
      const dw = frame.width * scale
      const dh = frame.height * scale
      return { dw, dh, dx: Math.min(0, Math.max(OUT_W - dw, OUT_W / 2 - seg.focusX * dw)), dy: (OUT_H - dh) / 2 }
    }
    const hit = beatPulse(edit, t)
    ctx.save()
    if (seg.shake && hit > 0.02) {
      // drgania na uderzeniu, z lekkim powiększeniem, żeby nie było widać krawędzi
      const a = 22 * hit
      ctx.translate(OUT_W / 2 + Math.sin(t * 91) * a, OUT_H / 2 + Math.cos(t * 77) * a)
      ctx.rotate(Math.sin(t * 53) * 0.012 * hit)
      ctx.scale(1 + 0.05 * hit, 1 + 0.05 * hit)
      ctx.translate(-OUT_W / 2, -OUT_H / 2)
    }
    const cut = seg.cutout ? getCutout(seg) : undefined
    if (seg.cutout && cut) {
      drawCutoutScene(ctx, frame, cut, fit(zoom * 1.08), fit(zoom), filter.css, loc.local, hit)
    } else {
      const g = fit(seg.cutout ? zoom * (1 + 0.06 * hit) : zoom)
      ctx.filter = filter.css
      ctx.drawImage(frame.image, g.dx, g.dy, g.dw, g.dh)
      ctx.filter = 'none'
      if (seg.glow) drawGlow(ctx, frame, g, s.style === 'nocna' ? 0.55 : Math.max(0.25, 1 - progress * 0.8))
    }
    ctx.restore()
    if (filter.tint) {
      ctx.globalCompositeOperation = 'soft-light'
      ctx.fillStyle = filter.tint
      ctx.fillRect(0, 0, OUT_W, OUT_H)
      ctx.globalCompositeOperation = 'source-over'
    }
    // błysk na cięciu (w finale także na każdym uderzeniu)
    const flashLen = 0.18
    let fa = seg.flash && loc.local < flashLen ? 0.75 * (1 - loc.local / flashLen) : 0
    if (seg.cutout && loc.local > 0.2) fa = Math.max(fa, 0.45 * hit * hit)
    if (fa > 0) {
      ctx.fillStyle = `rgba(255,255,255,${fa})`
      ctx.fillRect(0, 0, OUT_W, OUT_H)
    }
  }
  // wejście i wyjście z czerni w spokojnych stylach
  if (s.style === 'spokojna' || s.style === 'kinowa') {
    const fade = Math.max(0, 1 - t / 0.6, 1 - (total - t) / 0.8)
    if (fade > 0) {
      ctx.fillStyle = `rgba(0,0,0,${Math.min(1, fade)})`
      ctx.fillRect(0, 0, OUT_W, OUT_H)
    }
  }
  if (edit.title && t >= edit.title.start && t < edit.title.end) drawTitle(ctx, edit, t)
  if (s.captionsOn) drawCaptions(ctx, edit, t)
  ctx.restore()
}

const FONT = '"Montserrat", "Segoe UI", Arial, sans-serif'

function wrap(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, words: string[], maxW: number) {
  const lines: number[][] = [[]]
  let w = 0
  const space = ctx.measureText(' ').width
  words.forEach((word, i) => {
    const ww = ctx.measureText(word).width
    if (lines[lines.length - 1].length && w + space + ww > maxW) {
      lines.push([])
      w = 0
    }
    lines[lines.length - 1].push(i)
    w += (w ? space : 0) + ww
  })
  return lines
}

function drawCaptions(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, edit: Edit, t: number) {
  const s = edit.settings
  const cap = edit.captions.find((c) => t >= c.start && t < c.end)
  if (!cap) return
  const zone = combinedSafeZone()
  const maxW = OUT_W - zone.left - zone.right - 40
  const base = s.captionLook === 'duze' ? 118 : s.captionLook === 'karaoke' ? 84 : 60
  const size = Math.round(base * s.captionScale)
  ctx.font = `${s.captionLook === 'klasyczne' ? 700 : 900} ${size}px ${FONT}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  const texts = cap.words.map((w) => (s.uppercase ? w.text.toUpperCase() : w.text))
  const lines = wrap(ctx, texts, maxW)
  const lh = size * 1.18
  // środek napisów: ok. 64% wysokości, zawsze nad dolną strefą
  const blockH = lines.length * lh
  const centerY = Math.min(OUT_H * 0.64, OUT_H - zone.bottom - 40 - blockH / 2)
  const centerX = zone.left + (OUT_W - zone.left - zone.right) / 2
  const space = ctx.measureText(' ').width
  const pop = s.captionLook !== 'klasyczne' ? Math.min(1, (t - cap.start) / 0.12) : 1
  lines.forEach((line, li) => {
    const widths = line.map((i) => ctx.measureText(texts[i]).width)
    const lw = widths.reduce((a, b) => a + b, 0) + space * (line.length - 1)
    let x = centerX - lw / 2
    const y = centerY - blockH / 2 + lh * (li + 0.5)
    if (s.captionLook === 'klasyczne') {
      ctx.fillStyle = 'rgba(0,0,0,0.55)'
      const pad = size * 0.3
      roundRect(ctx, x - pad, y - lh / 2, lw + pad * 2, lh, size * 0.25)
    }
    line.forEach((i, k) => {
      const w = cap.words[i]
      const active = t >= w.start && t < w.end + 0.05
      ctx.save()
      const cx = x + widths[k] / 2
      const sc = (s.captionLook === 'karaoke' && active ? 1.1 : 1) * (0.85 + 0.15 * pop)
      ctx.translate(cx, y)
      ctx.scale(sc, sc)
      ctx.lineJoin = 'round'
      if (s.captionLook !== 'klasyczne') {
        ctx.lineWidth = size * 0.16
        ctx.strokeStyle = '#000'
        ctx.strokeText(texts[i], -widths[k] / 2, 0)
      }
      let color = s.captionColor
      if (s.captionLook === 'karaoke') color = active ? s.captionColor === '#ffffff' ? '#ffe14d' : '#ffffff' : s.captionColor
      ctx.fillStyle = color
      ctx.fillText(texts[i], -widths[k] / 2, 0)
      ctx.restore()
      x += widths[k] + space
    })
  })
}

function drawTitle(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, edit: Edit, t: number) {
  const title = edit.title!
  const zone = combinedSafeZone()
  const size = 76
  ctx.font = `900 ${size}px ${FONT}`
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  const words = title.text.split(/\s+/)
  const maxW = OUT_W - zone.left - zone.right - 120
  const lines = wrap(ctx, words, maxW)
  const lh = size * 1.2
  const appear = Math.min(1, (t - title.start) / 0.25)
  const vanish = Math.min(1, (title.end - t) / 0.25)
  const a = Math.min(appear, vanish)
  const cx = zone.left + (OUT_W - zone.left - zone.right) / 2
  const top = zone.top + 140
  ctx.globalAlpha = a
  lines.forEach((line, li) => {
    const text = line.map((i) => words[i]).join(' ')
    const w = ctx.measureText(text).width
    const y = top + li * (lh + 12) + (1 - appear) * 30
    ctx.fillStyle = '#ffffff'
    roundRect(ctx, cx - w / 2 - 28, y - lh / 2, w + 56, lh, 18)
    ctx.fillStyle = '#111'
    ctx.fillText(text, cx, y + 2)
  })
  ctx.globalAlpha = 1
}

function roundRect(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath()
  ctx.roundRect(x, y, w, h, r)
  ctx.fill()
}

export function drawSafeZones(ctx: CanvasRenderingContext2D, view: SafeZoneView) {
  if (view === 'off') return
  const zones =
    view === 'both'
      ? [
          { z: SAFE_ZONES.instagram, c: 'rgba(225,48,108,0.9)', label: 'Instagram' },
          { z: SAFE_ZONES.tiktok, c: 'rgba(37,244,238,0.9)', label: 'TikTok' },
        ]
      : [
          view === 'instagram'
            ? { z: SAFE_ZONES.instagram, c: 'rgba(225,48,108,0.9)', label: 'Instagram' }
            : { z: SAFE_ZONES.tiktok, c: 'rgba(37,244,238,0.9)', label: 'TikTok' },
        ]
  ctx.save()
  // przyciemnienie obszarów niebezpiecznych dla wspólnej strefy
  const u = view === 'both' ? combinedSafeZone() : zones[0].z
  ctx.fillStyle = 'rgba(0,0,0,0.35)'
  ctx.fillRect(0, 0, OUT_W, u.top)
  ctx.fillRect(0, OUT_H - u.bottom, OUT_W, u.bottom)
  ctx.fillRect(0, u.top, u.left, OUT_H - u.top - u.bottom)
  ctx.fillRect(OUT_W - u.right, u.top, u.right, OUT_H - u.top - u.bottom)
  ctx.lineWidth = 4
  ctx.setLineDash([18, 12])
  ctx.font = '600 30px "Segoe UI", Arial, sans-serif'
  zones.forEach(({ z, c, label }, i) => {
    ctx.strokeStyle = c
    ctx.strokeRect(z.left, z.top, OUT_W - z.left - z.right, OUT_H - z.top - z.bottom)
    ctx.fillStyle = c
    ctx.fillText(label, z.left + 14, z.top + 38 + i * 40)
  })
  ctx.restore()
}
