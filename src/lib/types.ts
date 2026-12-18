export const OUT_W = 1080
export const OUT_H = 1920
export const FPS = 30

export type Lang = 'pl' | 'de' | 'en'

export interface Word {
  text: string
  start: number // czas w nagraniu źródłowym (s)
  end: number
}

export interface SourceAnalysis {
  /** głośność w dB co 0.1 s */
  rms: Float32Array
  /** ruch w obrazie (0..1) co 0.5 s */
  motion: Float32Array
  /** środek ruchu w poziomie (0..1) co 0.5 s */
  centroidX: Float32Array
  words: Word[]
  /** udział mowy w nagraniu (0..1) */
  speechRatio: number
}

export interface Source {
  id: string
  file: File
  name: string
  url: string
  duration: number
  width: number
  height: number
  hasAudio: boolean
  analysis?: SourceAnalysis
}

export interface Segment {
  id: string
  sourceId: string
  srcStart: number
  srcEnd: number
  speed: number
  /** 0..1, środek kadru w poziomie */
  focusX: number
  zoomFrom: number
  zoomTo: number
  /** biały błysk na początku ujęcia */
  flash: boolean
  /** poświata na jasnych miejscach (np. reflektory) */
  glow?: boolean
  /** drgania kadru na uderzeniach muzyki */
  shake?: boolean
  /** finał: obiekt wycięty z tła (model AI) skacze w rytm muzyki */
  cutout?: boolean
  /** krótka wstawka-zbliżenie (akcent) */
  insert?: boolean
}

export interface CaptionWord {
  text: string
  start: number // czas w gotowej rolce
  end: number
  /** słowo w transkrypcji źródła (do ręcznych poprawek) */
  ref?: Word
}

export interface Caption {
  start: number
  end: number
  words: CaptionWord[]
}

export type SfxKind = 'whoosh' | 'pop' | 'hit' | 'ding'

export interface Sfx {
  time: number
  kind: SfxKind
}

export type StyleId = 'dynamiczna' | 'spokojna' | 'opowiesc' | 'kinowa' | 'beat' | 'nocna'
export type CaptionLook = 'karaoke' | 'klasyczne' | 'duze'
export type FilterId = 'brak' | 'zywe' | 'cieple' | 'kinowe' | 'czb' | 'grafit' | 'noc'

export interface Settings {
  style: StyleId
  language: Lang
  targetDuration: number
  captionsOn: boolean
  captionLook: CaptionLook
  captionColor: string
  captionScale: number
  uppercase: boolean
  musicOn: boolean
  musicVolume: number
  musicSeed: number
  sourceVolume: number
  /** 0 = bez efektów, 1 = normalnie, 2 = dużo */
  effects: number
  filter: FilterId
  titleText: string
  seed: number
  hookFirst: boolean
  /** fragmenty zdań, które muszą trafić do rolki (z asystenta AI) */
  mustInclude?: string[]
  /** finał z obiektem wyciętym z tła (styl „Pod beat”) */
  cutoutFinale?: boolean
}

export interface Edit {
  id: string
  name: string
  segments: Segment[]
  captions: Caption[]
  sfx: Sfx[]
  title?: { text: string; start: number; end: number }
  settings: Settings
  /** zakres źródła dla rolek z momentów viralowych */
  range?: { sourceId: string; start: number; end: number }
  /** uderzenia muzyki w czasie gotowej rolki (s) */
  beats?: number[]
}

export const segDuration = (s: Segment) => (s.srcEnd - s.srcStart) / s.speed

export function editDuration(e: Edit) {
  return e.segments.reduce((a, s) => a + segDuration(s), 0)
}

export function segmentStarts(e: Edit) {
  const starts: number[] = []
  let t = 0
  for (const s of e.segments) {
    starts.push(t)
    t += segDuration(s)
  }
  return starts
}

let idc = 0
export const uid = (p = 'id') => `${p}${Date.now().toString(36)}${(idc++).toString(36)}`
