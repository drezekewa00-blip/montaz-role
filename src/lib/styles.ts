import type { CaptionLook, FilterId, Settings, StyleId } from './types'

export interface StylePreset {
  id: StyleId
  label: string
  description: string
  /** długości ujęć bez mowy, w uderzeniach muzyki */
  cutBeats: [number, number]
  bpm: number
  defaultDuration: number
  filter: FilterId
  captionLook: CaptionLook
  /** prędkość ujęć bez mowy */
  brollSpeed: number
  zoom: 'punch' | 'slow' | 'push' | 'drift' | 'none'
  flashes: boolean
  sfx: boolean
  musicMood: 'energia' | 'spokoj' | 'pop' | 'film'
}

export const STYLES: Record<StyleId, StylePreset> = {
  dynamiczna: {
    id: 'dynamiczna',
    label: 'Dynamiczna',
    description: 'Szybkie cięcia do rytmu, zbliżenia, błyski i energiczna muzyka.',
    cutBeats: [4, 8],
    bpm: 124,
    defaultDuration: 25,
    filter: 'zywe',
    captionLook: 'karaoke',
    brollSpeed: 1,
    zoom: 'punch',
    flashes: true,
    sfx: true,
    musicMood: 'energia',
  },
  spokojna: {
    id: 'spokojna',
    label: 'Spokojna',
    description: 'Dłuższe ujęcia, łagodne najazdy kamery, ciepłe kolory, delikatna muzyka.',
    cutBeats: [8, 12],
    bpm: 82,
    defaultDuration: 35,
    filter: 'cieple',
    captionLook: 'klasyczne',
    brollSpeed: 1,
    zoom: 'slow',
    flashes: false,
    sfx: false,
    musicMood: 'spokoj',
  },
  opowiesc: {
    id: 'opowiesc',
    label: 'Opowieść / vlog',
    description: 'Mówisz do kamery: najlepsze zdania, bez ciszy i przejęzyczeń, wyraźne napisy.',
    cutBeats: [4, 8],
    bpm: 100,
    defaultDuration: 45,
    filter: 'brak',
    captionLook: 'karaoke',
    brollSpeed: 1,
    zoom: 'punch',
    flashes: false,
    sfx: true,
    musicMood: 'pop',
  },
  kinowa: {
    id: 'kinowa',
    label: 'Kinowa',
    description: 'Filmowe kolory, zwolnione ujęcia, klimatyczna muzyka.',
    cutBeats: [6, 10],
    bpm: 90,
    defaultDuration: 30,
    filter: 'kinowe',
    captionLook: 'klasyczne',
    brollSpeed: 0.8,
    zoom: 'slow',
    flashes: false,
    sfx: true,
    musicMood: 'film',
  },
  beat: {
    id: 'beat',
    label: 'Pod beat (edit)',
    description: 'Cięcie na każde uderzenie muzyki, najazdy, błyski, poświata i finał z obiektem wyciętym z tła. Tylko muzyka.',
    cutBeats: [1, 1],
    bpm: 128,
    defaultDuration: 12,
    filter: 'grafit',
    captionLook: 'duze',
    brollSpeed: 1,
    zoom: 'push',
    flashes: true,
    sfx: false,
    musicMood: 'energia',
  },
  nocna: {
    id: 'nocna',
    label: 'Nocny klimat',
    description:
      'Nocne ujęcia detali (światła, logo, wnętrze), spokojne cięcia co 2–3 uderzenia, głęboka czerń, chłodny kolor, narastająca muzyka i zapętlony koniec. Tylko muzyka.',
    cutBeats: [2, 3],
    bpm: 90,
    defaultDuration: 18,
    filter: 'noc',
    captionLook: 'klasyczne',
    brollSpeed: 1,
    zoom: 'drift',
    flashes: false,
    sfx: false,
    musicMood: 'spokoj',
  },
}

/** Style, w których słychać tylko muzykę i cięcia idą za jej rytmem. */
export const MUSIC_STYLES: StyleId[] = ['beat', 'nocna']

export const FILTERS: Record<FilterId, { label: string; css: string; tint?: string }> = {
  brak: { label: 'Naturalny', css: 'none' },
  zywe: { label: 'Żywe kolory', css: 'saturate(1.3) contrast(1.08)' },
  cieple: { label: 'Ciepły', css: 'sepia(0.18) saturate(1.1) brightness(1.03)' },
  kinowe: { label: 'Kinowy', css: 'contrast(1.18) saturate(0.82) sepia(0.12) brightness(0.97)' },
  czb: { label: 'Czarno-biały', css: 'grayscale(1) contrast(1.15)' },
  grafit: {
    label: 'Grafitowy (chłodny)',
    css: 'saturate(0.7) contrast(1.22) brightness(0.95)',
    tint: 'rgba(60,95,140,0.10)',
  },
  noc: {
    label: 'Nocny (głęboka czerń)',
    css: 'brightness(0.95) contrast(1.25) saturate(0.85)',
    tint: 'rgba(40,70,170,0.28)',
  },
}

export const CAPTION_COLORS = [
  { label: 'Biały', value: '#ffffff' },
  { label: 'Żółty', value: '#ffe14d' },
  { label: 'Zielony', value: '#7dff6b' },
  { label: 'Różowy', value: '#ff6bd5' },
]

export function defaultSettings(style: StyleId, language: Settings['language']): Settings {
  const p = STYLES[style]
  return {
    style,
    language,
    targetDuration: p.defaultDuration,
    captionsOn: !MUSIC_STYLES.includes(style),
    captionLook: p.captionLook,
    captionColor: '#ffffff',
    captionScale: 1,
    uppercase: p.captionLook === 'karaoke',
    musicOn: true,
    musicVolume: 0.8,
    musicSeed: 1,
    sourceVolume: MUSIC_STYLES.includes(style) ? 0 : 1,
    effects: 1,
    filter: p.filter,
    titleText: '',
    seed: 1,
    hookFirst: style !== 'spokojna',
    cutoutFinale: style === 'beat',
  }
}

/** Strefy bezpieczne w pikselach 1080x1920 (szacunki: Instagram Reels i TikTok) */
export const SAFE_ZONES = {
  instagram: { top: 210, bottom: 310, left: 40, right: 84 },
  tiktok: { top: 108, bottom: 320, left: 60, right: 120 },
}

export function combinedSafeZone() {
  const a = SAFE_ZONES.instagram
  const b = SAFE_ZONES.tiktok
  return {
    top: Math.max(a.top, b.top),
    bottom: Math.max(a.bottom, b.bottom),
    left: Math.max(a.left, b.left),
    right: Math.max(a.right, b.right),
  }
}

/** Zmiana stylu w gotowych ustawieniach (polecenia, asystent AI). */
export function switchStyle(s: Settings, id: StyleId) {
  const was = s.style
  s.style = id
  s.filter = STYLES[id].filter
  if (MUSIC_STYLES.includes(id)) {
    s.sourceVolume = 0
    s.captionsOn = false
    s.cutoutFinale = id === 'beat'
  } else if (MUSIC_STYLES.includes(was)) {
    s.sourceVolume = 1
    s.captionsOn = true
  }
}
