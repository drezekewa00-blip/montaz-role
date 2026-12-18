import { MUSIC_STYLES, STYLES } from './styles'
import {
  segDuration,
  segmentStarts,
  uid,
  type Caption,
  type Edit,
  type Lang,
  type Segment,
  type Settings,
  type Sfx,
  type Source,
  type Word,
} from './types'

/* ---------- pomocnicze ---------- */

function rng(seed: number) {
  let a = seed * 2654435761
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

function meanRange(arr: Float32Array, step: number, start: number, end: number) {
  const a = Math.max(0, Math.floor(start / step))
  const b = Math.min(arr.length, Math.max(a + 1, Math.ceil(end / step)))
  let s = 0
  for (let i = a; i < b; i++) s += arr[i]
  return b > a ? s / (b - a) : 0
}

function maxRange(arr: Float32Array, step: number, start: number, end: number) {
  const a = Math.max(0, Math.floor(start / step))
  const b = Math.min(arr.length, Math.ceil(end / step))
  let m = -Infinity
  for (let i = a; i < b; i++) m = Math.max(m, arr[i])
  return m === -Infinity ? 0 : m
}

function percentile(values: number[], p: number) {
  if (!values.length) return 0
  const s = [...values].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor(p * s.length))]
}

/** Słowa i zwroty, które często zatrzymują widza (prosty, darmowy wskaźnik „viralowości”). */
const HOOK_WORDS: Record<Lang, string[]> = {
  pl: [
    'nie uwierzysz', 'sekret', 'nikt', 'nigdy', 'zawsze', 'najlepsz', 'najgorsz', 'szok', 'wow', 'serio', 'uwaga',
    'błąd', 'trik', 'sposób', 'dlaczego', 'jak ', 'musisz', 'warto', 'nie rób', 'zobacz', 'patrz', 'kocham',
    'nienawidzę', 'pierwszy raz', 'ostatni', 'prawda', 'okazało się', 'w końcu', 'darmow', 'pieniądz', 'zł',
  ],
  de: [
    'unglaublich', 'geheimnis', 'niemand', 'nie ', 'immer', 'beste', 'schlimmste', 'krass', 'wow', 'echt',
    'achtung', 'fehler', 'trick', 'warum', 'wie ', 'musst', 'lohnt', 'schau', 'liebe', 'hasse', 'zum ersten mal',
    'wahrheit', 'endlich', 'kostenlos', 'geld', 'euro',
  ],
  en: [
    "you won't believe", 'secret', 'nobody', 'never', 'always', 'best', 'worst', 'crazy', 'wow', 'seriously',
    'warning', 'mistake', 'trick', 'hack', 'why', 'how ', 'must', 'worth', 'look', 'love', 'hate', 'first time',
    'truth', 'finally', 'free', 'money', 'dollar',
  ],
}

function hookScore(text: string, lang: Lang) {
  const t = ` ${text.toLowerCase()} `
  let s = 0
  for (const w of HOOK_WORDS[lang]) if (t.includes(w)) s += 1
  s += (text.match(/[!?]/g)?.length ?? 0) * 0.7
  s += (text.match(/\d/g) ? 0.5 : 0)
  return Math.min(1, s / 2.5)
}

const normText = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim()

function mustInclude(text: string, phrases?: string[]) {
  if (!phrases?.length) return false
  const t = normText(text)
  if (t.length < 4) return false
  return phrases.some((p) => {
    const n = normText(p)
    return n.length > 3 && (t.includes(n) || n.includes(t))
  })
}

/* ---------- jednostki montażowe ---------- */

interface Unit {
  sourceId: string
  start: number
  end: number
  speech: boolean
  text: string
  score: number
}

function sentences(words: Word[]): { start: number; end: number; text: string; words: Word[] }[] {
  const out: { start: number; end: number; text: string; words: Word[] }[] = []
  let cur: Word[] = []
  const flush = () => {
    if (!cur.length) return
    out.push({
      start: cur[0].start,
      end: cur[cur.length - 1].end,
      text: cur.map((w) => w.text).join(' '),
      words: cur,
    })
    cur = []
  }
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (cur.length && w.start - cur[cur.length - 1].end > 0.8) flush()
    cur.push(w)
    const len = w.end - cur[0].start
    if (/[.!?…]$/.test(w.text) || len > 11) flush()
  }
  flush()
  return out
}

interface Norm {
  lo: number
  hi: number
}

function loudnessNorm(sources: Source[]): Norm {
  const all: number[] = []
  for (const s of sources) {
    const r = s.analysis?.rms
    if (!r) continue
    for (let i = 0; i < r.length; i += 5) all.push(r[i])
  }
  const lo = percentile(all, 0.1)
  const hi = Math.max(lo + 6, percentile(all, 0.97))
  return { lo, hi }
}

function buildUnits(src: Source, settings: Settings, norm: Norm, range?: { start: number; end: number }): Unit[] {
  const an = src.analysis
  const style = STYLES[settings.style]
  const r = rng(settings.seed * 7919 + src.id.length)
  const lo = range?.start ?? 0
  const hi = range?.end ?? src.duration
  const units: Unit[] = []
  const loud = (a: number, b: number) =>
    an ? clamp((meanRange(an.rms, 0.1, a, b) - norm.lo) / (norm.hi - norm.lo), 0, 1) : 0.5
  const peak = (a: number, b: number) =>
    an ? clamp((maxRange(an.rms, 0.1, a, b) - norm.lo) / (norm.hi - norm.lo), 0, 1) : 0.5
  const motion = (a: number, b: number) => (an ? meanRange(an.motion, 0.5, a, b) : 0.5)

  // 1) zdania (mowa)
  const words = (an?.words ?? []).filter((w) => w.start >= lo && w.end <= hi)
  const speechRanges: [number, number][] = []
  for (const s of sentences(words)) {
    const start = Math.max(lo, s.start - 0.08)
    const end = Math.min(hi, s.end + 0.18)
    if (end - start < 0.6) continue
    const dur = end - start
    const wps = clamp(s.words.length / dur / 3.5, 0, 1)
    const score =
      0.3 * loud(start, end) +
      0.1 * motion(start, end) +
      0.35 * hookScore(s.text, settings.language) +
      0.15 * wps +
      0.1 * peak(start, end) +
      0.12 * r() +
      (mustInclude(s.text, settings.mustInclude) ? 2 : 0)
    units.push({ sourceId: src.id, start, end, speech: true, text: s.text, score })
    speechRanges.push([start, end])
  }

  // 2) ujęcia bez mowy: okna o długości zgodnej z rytmem muzyki
  const beat = 60 / style.bpm
  const gaps: [number, number][] = []
  let cursor = lo
  for (const [a, b] of speechRanges) {
    if (a - cursor > 1.2) gaps.push([cursor, a])
    cursor = Math.max(cursor, b)
  }
  if (hi - cursor > 1.2) gaps.push([cursor, hi])
  for (const [ga, gb] of gaps) {
    const cands: Unit[] = []
    for (let t = ga + 0.2; t < gb; t += 0.5) {
      const beats = style.cutBeats[0] + Math.round(r() * (style.cutBeats[1] - style.cutBeats[0]))
      const len = beats * beat * style.brollSpeed
      if (t + len > gb - 0.1) break
      const score = 0.45 * motion(t, t + len) + 0.3 * loud(t, t + len) + 0.15 * peak(t, t + len) + 0.12 * r()
      cands.push({ sourceId: src.id, start: t, end: t + len, speech: false, text: '', score })
    }
    // wybierz najlepsze, nienachodzące na siebie okna
    cands.sort((a, b) => b.score - a.score)
    const taken: Unit[] = []
    for (const c of cands) {
      if (taken.some((u) => c.start < u.end + 0.4 && c.end > u.start - 0.4)) continue
      taken.push(c)
    }
    units.push(...taken)
  }
  return units
}

/* ---------- budowa montażu ---------- */

export interface BuildOptions {
  range?: { sourceId: string; start: number; end: number }
  name?: string
  /** uderzenia muzyki (s od początku rolki); bez nich siatka z tempa stylu */
  beats?: number[]
}

export function buildEdit(sources: Source[], settings: Settings, opts: BuildOptions = {}): Edit {
  if (settings.style === 'beat' || settings.style === 'nocna') return buildBeatEdit(sources, settings, opts)
  const style = STYLES[settings.style]
  const norm = loudnessNorm(sources)
  const order = new Map(sources.map((s, i) => [s.id, i]))
  const pool = opts.range ? sources.filter((s) => s.id === opts.range!.sourceId) : sources
  const units = pool.flatMap((s) => buildUnits(s, settings, norm, opts.range))

  const T = settings.targetDuration
  const speechUnits = units.filter((u) => u.speech)
  const brollUnits = units.filter((u) => !u.speech)
  const speechTotal = speechUnits.reduce((a, u) => a + (u.end - u.start), 0)
  const speechMode = speechTotal >= Math.min(8, T * 0.3)

  const chosen: Unit[] = []
  let total = 0
  const take = (list: Unit[], limit: number, speed: (u: Unit) => number) => {
    for (const u of [...list].sort((a, b) => b.score - a.score)) {
      const d = (u.end - u.start) / speed(u)
      if (total + d > limit * 1.08 && total > limit * 0.6) continue
      chosen.push(u)
      total += d
      if (total >= limit) break
    }
  }
  if (speechMode) {
    take(speechUnits, T, () => 1)
    // trochę przebitek, jeśli zostało miejsca, a styl to nie „opowieść”
    if (total < T * 0.85 && settings.style !== 'opowiesc') take(brollUnits, T, () => style.brollSpeed)
  } else {
    take(brollUnits, T, () => style.brollSpeed)
  }

  chosen.sort((a, b) => (order.get(a.sourceId)! - order.get(b.sourceId)!) || a.start - b.start)
  if (settings.hookFirst && chosen.length > 2) {
    let best = 0
    for (let i = 1; i < chosen.length; i++) if (chosen[i].score > chosen[best].score) best = i
    const [h] = chosen.splice(best, 1)
    chosen.unshift(h)
  }

  const segments: Segment[] = chosen.map((u) => {
    const src = sources.find((s) => s.id === u.sourceId)!
    return {
      id: uid('seg'),
      sourceId: u.sourceId,
      srcStart: u.start,
      srcEnd: u.end,
      speed: u.speech ? 1 : style.brollSpeed,
      focusX: focusFor(src, u.start, u.end),
      zoomFrom: 1,
      zoomTo: 1,
      flash: false,
    }
  })

  const edit: Edit = {
    id: uid('edit'),
    name: opts.name ?? 'Główna rolka',
    segments,
    captions: [],
    sfx: [],
    settings,
    range: opts.range,
  }
  applyEffects(edit)
  return decorate(edit, sources)
}

/* ---------- styl „Pod beat”: cięcie na każde uderzenie ---------- */

interface Shot {
  sourceId: string
  start: number
  score: number
}

/**
 * Montaż jak w edycjach samochodowych / produktowych:
 * otwarcie (ok. 1,4 s, poświata i błysk) → jedno ujęcie na każdy beat → finał na 4 beaty z wyciętym obiektem.
 */
function buildBeatEdit(sources: Source[], settings: Settings, opts: BuildOptions): Edit {
  const style = STYLES[settings.style]
  // „Nocny klimat”: ujęcia co 2–3 beaty, jedna krótka wstawka, koniec = początek (pętla)
  const night = settings.style === 'nocna'
  const r = rng(settings.seed * 7919 + 17)
  const pool = opts.range ? sources.filter((s) => s.id === opts.range!.sourceId) : sources
  const T = settings.targetDuration
  const fallback = 60 / style.bpm
  let beats = (opts.beats?.length ? opts.beats : []).filter((b) => b >= 0)
  if (beats.length < 4) {
    beats = []
    for (let t = 0; t < T + 4; t += fallback) beats.push(t)
  }
  if (beats[0] > 0.05) beats = [0, ...beats]
  else beats[0] = 0
  const period = median(beats.slice(1).map((b, i) => b - beats[i])) || fallback

  // granice ujęć: otwarcie do pierwszego beatu po ~1,3 s, potem co beat, finał 4 beaty, koniec na beacie
  let introEnd = beats.findIndex((b) => b >= Math.max(1.1, period * 2.6))
  if (introEnd < 1) introEnd = Math.min(3, beats.length - 1)
  const endIdx = Math.max(introEnd + 6, beats.findIndex((b) => b >= T - 0.05))
  const lastIdx = endIdx > 0 && endIdx < beats.length ? endIdx : beats.length - 1
  const finaleBeats = night
    ? Math.max(2, Math.round(1.6 / period))
    : settings.cutoutFinale === false
      ? 0
      : Math.min(4, Math.max(2, Math.round(1.8 / period)))
  const bounds = [0, beats[introEnd]]
  const inserts = new Set<number>()
  if (night) {
    // długości ujęć w beatach z zakresu stylu; w połowie jedna 1-beatowa wstawka-zbliżenie
    const [a, b] = style.cutBeats
    const mid = (introEnd + lastIdx - finaleBeats) / 2
    let i = introEnd
    let insertDone = false
    while (true) {
      let step = a + Math.round(r() * (b - a))
      if (!insertDone && i >= mid) {
        step = 1
        insertDone = true
        inserts.add(bounds.length - 1)
      }
      if (i + step > lastIdx - finaleBeats) break
      i += step
      bounds.push(beats[i])
    }
    if (i < lastIdx - finaleBeats) bounds[bounds.length - 1] = beats[lastIdx - finaleBeats]
  } else {
    for (let i = introEnd + 1; i <= lastIdx - finaleBeats; i++) {
      // przy bardzo szybkim tempie ujęcia co 2 beaty (min. ok. 0,3 s)
      if (period < 0.3 && (i - introEnd) % 2 === 1) continue
      bounds.push(beats[i])
    }
  }
  if (finaleBeats) bounds.push(beats[lastIdx])

  const lo = (s: Source) => (opts.range?.sourceId === s.id ? opts.range.start : 0)
  const hi = (s: Source) => (opts.range?.sourceId === s.id ? opts.range.end : s.duration)
  const motion = (s: Source, a: number, b: number) => (s.analysis ? meanRange(s.analysis.motion, 0.5, a, b) : 0.5)

  // otwarcie i finał: najdłuższe, spokojne ujęcie ogólne (najlepiej z pierwszego nagrania)
  const introLen = bounds[1]
  const longest = [...pool].sort((a, b) => hi(b) - lo(b) - (hi(a) - lo(a)))[0]
  const heroSrc = hi(pool[0]) - lo(pool[0]) >= introLen + 0.5 ? pool[0] : longest
  const heroStart = clamp(lo(heroSrc) + 0.2, lo(heroSrc), Math.max(lo(heroSrc), hi(heroSrc) - introLen))

  // kandydaci na krótkie ujęcia: okna długości beatu w każdym nagraniu
  const shotLen = period * (night ? style.cutBeats[1] : 1) * 1.05
  const needed = bounds.length - 2 - (finaleBeats ? 1 : 0)
  // odstęp między ujęciami z jednego nagrania: duży, a gdy materiału mało, mniejszy (bez powtórek)
  const pick = (gap: number) => {
    const per = new Map<string, Shot[]>()
    for (const s of pool) {
      const list: Shot[] = []
      for (let t = lo(s) + 0.1; t + shotLen <= hi(s) - 0.05; t += 0.25) {
        // pomiń fragment użyty w otwarciu
        if (s === heroSrc && t < heroStart + introLen + 0.2 && t + shotLen > heroStart) continue
        list.push({ sourceId: s.id, start: t, score: 0.6 * motion(s, t, t + shotLen) + 0.4 * r() })
      }
      list.sort((a, b) => b.score - a.score)
      const taken: Shot[] = []
      for (const c of list) {
        if (taken.some((u) => Math.abs(u.start - c.start) < shotLen + gap)) continue
        taken.push(c)
      }
      per.set(s.id, taken)
    }
    return per
  }
  let perSource = pick(0.6)
  const count = (m: Map<string, Shot[]>) => [...m.values()].reduce((a, l) => a + l.length, 0)
  if (count(perSource) < needed) perSource = pick(0.05)
  // kolejność: na zmianę z różnych nagrań, żeby każde ujęcie było inne
  const shots: Shot[] = []
  const order = pool.map((s) => s.id)
  for (let round = 0; shots.length < needed && round < 500; round++) {
    let added = false
    for (const id of order) {
      const list = perSource.get(id)!
      if (round < list.length) {
        shots.push(list[round])
        added = true
        if (shots.length >= needed) break
      }
    }
    if (!added) break
  }
  // za mało materiału: powtórz ujęcia z innym fragmentem
  const have = shots.length
  for (let k = 0; shots.length < needed && have > 0; k++) shots.push({ ...shots[k % have] })
  shots.sort((a, b) => order.indexOf(a.sourceId) - order.indexOf(b.sourceId) || a.start - b.start)
  // przeplatanie: ujęcia z jednego nagrania nie stoją obok siebie, jeśli można
  const mixed: Shot[] = []
  const queues = order.map((id) => shots.filter((x) => x.sourceId === id))
  while (mixed.length < shots.length) {
    queues.sort((a, b) => b.length - a.length)
    const q = queues.find((x) => x.length && x[0].sourceId !== (mixed[mixed.length - 1]?.sourceId ?? heroSrc.id)) ?? queues.find((x) => x.length)
    if (!q) break
    mixed.push(q.shift()!)
  }

  const segments: Segment[] = []
  const mk = (src: Source, start: number, len: number): Segment => {
    const end = Math.min(hi(src), start + len)
    return {
      id: uid('seg'),
      sourceId: src.id,
      srcStart: Math.max(lo(src), end - len),
      srcEnd: end,
      speed: 1,
      focusX: focusFor(src, start, end),
      zoomFrom: 1,
      zoomTo: 1,
      flash: false,
    }
  }
  segments.push(mk(heroSrc, heroStart, introLen))
  for (let i = 0; i < mixed.length; i++) {
    const src = pool.find((s) => s.id === mixed[i].sourceId)!
    segments.push(mk(src, mixed[i].start, bounds[i + 2] - bounds[i + 1]))
  }
  if (finaleBeats) {
    const len = bounds[bounds.length - 1] - bounds[bounds.length - 2]
    if (night) {
      // pętla: koniec to to samo miejsce co początek, więc rolka płynnie zaczyna się od nowa
      segments.push(mk(heroSrc, heroStart, len))
    } else {
      // finał: ujęcie ogólne obiektu (tło się porusza, obiekt jest stopklatką wyciętą przez model)
      const seg = mk(heroSrc, heroStart + introLen * 0.4, len)
      seg.cutout = true
      segments.push(seg)
    }
  }
  inserts.forEach((k) => {
    if (segments[k]) segments[k].insert = true
  })

  const edit: Edit = {
    id: uid('edit'),
    name: opts.name ?? 'Główna rolka',
    segments: segments.filter((s) => s.srcEnd - s.srcStart > 0.05),
    captions: [],
    sfx: [],
    settings,
    range: opts.range,
    beats: beats.filter((b) => b <= bounds[bounds.length - 1] + 0.01),
  }
  applyEffects(edit)
  return decorate(edit, sources)
}

function median(v: number[]) {
  if (!v.length) return 0
  const s = [...v].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

/** Środek kadru: tam, gdzie w ujęciu dzieje się najwięcej (dla nagrań poziomych). */
function focusFor(src: Source, start: number, end: number) {
  const an = src.analysis
  if (!an || src.width <= src.height * 0.6) return 0.5
  const a = Math.floor(start / 0.5)
  const b = Math.min(an.centroidX.length, Math.ceil(end / 0.5))
  let sw = 0
  let sx = 0
  for (let i = a; i < b; i++) {
    const w = an.motion[i]
    sw += w
    sx += w * an.centroidX[i]
  }
  if (sw < 0.05 * (b - a)) return 0.5
  // łagodnie w stronę środka, żeby kadr nie skakał
  return clamp(0.5 + (sx / sw - 0.5) * 0.7, 0.15, 0.85)
}

/** Zoomy i błyski zgodne ze stylem i poziomem efektów. */
export function applyEffects(edit: Edit) {
  const s = edit.settings
  const style = STYLES[s.style]
  const k = s.effects
  const last = edit.segments.length - 1
  edit.segments.forEach((seg, i) => {
    seg.zoomFrom = 1
    seg.zoomTo = 1
    seg.flash = false
    seg.glow = false
    seg.shake = false
    if (k === 0) return
    const amount = k === 2 ? 1.6 : 1
    if (style.zoom === 'drift') {
      // spokojny dryf kamery na zmianę w przód i w tył; wstawka to mocne zbliżenie
      const z = 1 + 0.06 * amount
      seg.zoomFrom = seg.insert ? 1.3 : i % 2 === 0 ? 1 : z
      seg.zoomTo = seg.insert ? 1.38 : i % 2 === 0 ? z : 1
      seg.glow = true
      return
    }
    if (style.zoom === 'push') {
      // każde ujęcie powoli „najeżdża”, otwarcie z poświatą i błyskiem, mocniejsze akcenty co 4 ujęcia
      seg.zoomFrom = i === 0 ? 1.0 : 1.02
      seg.zoomTo = i === 0 ? 1 + 0.1 * amount : 1.02 + 0.06 * amount
      seg.glow = i === 0 || (k === 2 && i % 4 === 0)
      seg.flash = i === 1 || seg.cutout === true || (i > 0 && i % 4 === 1) || (k === 2 && i % 2 === 1)
      seg.shake = seg.cutout === true || (k === 2 && i % 4 === 0 && i > 0) || (i === last && k === 2)
      return
    }
    if (style.zoom === 'punch') {
      const z = i % 2 === 1 ? 1 + 0.12 * amount : 1
      seg.zoomFrom = z
      seg.zoomTo = z + (k === 2 ? 0.03 : 0)
    } else if (style.zoom === 'slow') {
      const z = 1 + 0.07 * amount
      if (i % 2 === 0) {
        seg.zoomFrom = 1
        seg.zoomTo = z
      } else {
        seg.zoomFrom = z
        seg.zoomTo = 1
      }
    }
    seg.flash = i > 0 && (style.flashes || k === 2) && (k === 2 || i % 2 === 0)
  })
}

/** Liczy napisy, efekty dźwiękowe i tytuł dla aktualnych ujęć (także po ręcznych zmianach). */
export function decorate(edit: Edit, sources: Source[]): Edit {
  const s = edit.settings
  const style = STYLES[s.style]
  const starts = segmentStarts(edit)
  const words: { text: string; start: number; end: number; ref: Word }[] = []
  edit.segments.forEach((seg, i) => {
    const src = sources.find((x) => x.id === seg.sourceId)
    for (const w of src?.analysis?.words ?? []) {
      if (!w.text.trim()) continue
      const mid = (w.start + w.end) / 2
      if (mid < seg.srcStart || mid > seg.srcEnd) continue
      const a = starts[i] + (Math.max(w.start, seg.srcStart) - seg.srcStart) / seg.speed
      const b = starts[i] + (Math.min(w.end, seg.srcEnd) - seg.srcStart) / seg.speed
      words.push({ text: w.text, start: a, end: Math.max(b, a + 0.08), ref: w })
    }
  })

  const maxWords = s.captionLook === 'duze' ? 2 : s.captionLook === 'karaoke' ? 3 : 6
  const captions: Caption[] = []
  let cur: Caption | null = null
  for (const w of words) {
    const breakHere =
      !cur ||
      cur.words.length >= maxWords ||
      w.start - cur.end > 0.6 ||
      /[.!?,;:…]$/.test(cur.words[cur.words.length - 1].text)
    if (breakHere) {
      cur = { start: w.start, end: w.end, words: [] }
      captions.push(cur)
    }
    cur!.words.push(w)
    cur!.end = w.end
  }
  // napisy nie gasną między słowami ani przed następnym napisem
  for (let i = 0; i < captions.length; i++) {
    const next = captions[i + 1]
    captions[i].end = next ? Math.min(next.start, captions[i].end + 0.5) : captions[i].end + 0.4
  }
  edit.captions = captions

  const sfx: Sfx[] = []
  if (style.sfx && s.effects > 0) {
    let last = -10
    const minGap = s.effects === 2 ? 1.2 : 2.5
    starts.forEach((t, i) => {
      if (i === 0) {
        if (s.style === 'dynamiczna' || s.style === 'kinowa') sfx.push({ time: 0, kind: 'hit' })
        return
      }
      if (t - last < minGap) return
      sfx.push({ time: Math.max(0, t - 0.15), kind: edit.segments[i].flash ? 'hit' : 'whoosh' })
      last = t
    })
  }
  if (s.titleText.trim()) {
    edit.title = { text: s.titleText.trim(), start: 0, end: Math.min(3.5, starts[1] ?? 3.5) + 0.5 }
    if (style.sfx && s.effects > 0) sfx.push({ time: 0.05, kind: 'pop' })
  } else edit.title = undefined
  edit.sfx = sfx.sort((a, b) => a.time - b.time)
  return edit
}

/* ---------- momenty viralowe ---------- */

export function findViralMoments(sources: Source[], settings: Settings, count = 4) {
  const norm = loudnessNorm(sources)
  const cands: { sourceId: string; start: number; end: number; score: number; text: string }[] = []
  for (const src of sources) {
    const units = buildUnits(src, { ...settings, seed: 1 }, norm).sort((a, b) => a.start - b.start)
    const speech = units.filter((u) => u.speech)
    if (speech.length >= 3) {
      for (let i = 0; i < speech.length; i++) {
        let j = i
        while (j + 1 < speech.length && speech[j + 1].end - speech[i].start <= 32) {
          j++
          if (speech[j].end - speech[i].start >= 15) break
        }
        const len = speech[j].end - speech[i].start
        if (len < 10) continue
        const part = speech.slice(i, j + 1)
        const score = Math.max(...part.map((u) => u.score)) * 0.6 + (part.reduce((a, u) => a + u.score, 0) / part.length) * 0.4
        cands.push({ sourceId: src.id, start: speech[i].start, end: speech[j].end, score, text: part[0].text })
      }
    } else if (src.analysis) {
      const len = Math.min(20, src.duration)
      for (let t = 0; t + len <= src.duration; t += 2) {
        const m = meanRange(src.analysis.motion, 0.5, t, t + len)
        const l = clamp((meanRange(src.analysis.rms, 0.1, t, t + len) - norm.lo) / (norm.hi - norm.lo), 0, 1)
        cands.push({ sourceId: src.id, start: t, end: t + len, score: 0.6 * m + 0.4 * l, text: '' })
      }
    }
  }
  cands.sort((a, b) => b.score - a.score)
  const picked: typeof cands = []
  for (const c of cands) {
    if (picked.some((p) => p.sourceId === c.sourceId && c.start < p.end && c.end > p.start)) continue
    picked.push(c)
    if (picked.length >= count) break
  }
  return picked
}

export function buildViralClips(sources: Source[], settings: Settings, count = 4, beats?: number[]): Edit[] {
  return findViralMoments(sources, settings, count).map((m, i) => {
    const len = m.end - m.start
    const e = buildEdit(
      sources,
      { ...settings, targetDuration: MUSIC_STYLES.includes(settings.style) ? Math.min(settings.targetDuration, len) : Math.min(30, len), hookFirst: false },
      { range: { sourceId: m.sourceId, start: m.start, end: m.end }, name: `Moment viralowy ${i + 1}`, beats },
    )
    return e
  })
}

export function totalDuration(e: Edit) {
  return e.segments.reduce((a, s) => a + segDuration(s), 0)
}
