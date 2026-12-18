import Anthropic from '@anthropic-ai/sdk'
import { STYLES, switchStyle } from './styles'
import type { Edit, Settings, Source } from './types'

/* Opcjonalny asystent AI (Claude). Klucz API trzymamy wyłącznie w localStorage tej przeglądarki. */

const KEY_STORAGE = 'montaz.anthropicKey'
const MODEL = 'claude-opus-5-5'

export function getApiKey(): string {
  try {
    return localStorage.getItem(KEY_STORAGE) ?? ''
  } catch {
    return ''
  }
}

export function setApiKey(key: string) {
  try {
    if (key) localStorage.setItem(KEY_STORAGE, key.trim())
    else localStorage.removeItem(KEY_STORAGE)
  } catch {
    /* tryb prywatny itp. */
  }
}

const nullable = (schema: object) => ({ anyOf: [schema, { type: 'null' }] })

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary', 'style', 'targetDuration', 'captionsOn', 'captionLook', 'captionColor', 'captionScale', 'uppercase',
    'musicOn', 'musicVolume', 'newMusic', 'sourceVolume', 'effects', 'filter', 'titleText', 'newFragments',
    'hookFirst', 'mustInclude',
  ],
  properties: {
    summary: { type: 'string', description: 'Jedno-dwa krótkie zdania po polsku: co zmieniasz i dlaczego.' },
    style: nullable({ type: 'string', enum: Object.keys(STYLES) }),
    targetDuration: nullable({ type: 'number', description: 'Długość głównej rolki w sekundach, 6–90.' }),
    captionsOn: nullable({ type: 'boolean' }),
    captionLook: nullable({ type: 'string', enum: ['karaoke', 'klasyczne', 'duze'] }),
    captionColor: nullable({ type: 'string', description: 'Kolor napisów jako #rrggbb.' }),
    captionScale: nullable({ type: 'number', description: 'Wielkość napisów, 0.6–1.6 (1 = domyślna).' }),
    uppercase: nullable({ type: 'boolean' }),
    musicOn: nullable({ type: 'boolean' }),
    musicVolume: nullable({ type: 'number', description: '0.15–1.5 (0.8 = domyślna).' }),
    newMusic: nullable({ type: 'boolean', description: 'true = wygeneruj inny utwór.' }),
    sourceVolume: nullable({ type: 'number', description: 'Głośność dźwięku z nagrań, 0–1.5.' }),
    effects: nullable({ type: 'integer', description: '0 = bez efektów, 1 = normalnie, 2 = dużo.' }),
    filter: nullable({ type: 'string', enum: ['brak', 'zywe', 'cieple', 'kinowe', 'czb', 'grafit', 'noc'] }),
    titleText: nullable({ type: 'string', description: 'Tytuł na początku rolki; pusty tekst usuwa tytuł.' }),
    newFragments: nullable({ type: 'boolean', description: 'true = wybierz inne fragmenty nagrań.' }),
    hookFirst: nullable({ type: 'boolean', description: 'true = najmocniejszy moment na sam początek.' }),
    mustInclude: nullable({
      type: 'array',
      items: { type: 'string' },
      description: 'Dosłowne fragmenty zdań z transkrypcji, które muszą trafić do rolki.',
    }),
  },
} as const

const SYSTEM = `Jesteś asystentem w aplikacji, która automatycznie montuje pionowe rolki 9:16 na Instagram i TikTok.
Użytkowniczka opisuje słowami, jaki efekt chce uzyskać. Twoim zadaniem jest przełożyć to na ustawienia montażu.
Zmieniaj tylko to, czego dotyczy prośba albo co wyraźnie pomoże osiągnąć opisany efekt; resztę zostaw jako null.
Dostępne style: ${Object.values(STYLES)
  .map((s) => `${s.id} (${s.description})`)
  .join('; ')}.
Filtry: brak (naturalny), zywe, cieple, kinowe, czb (czarno-biały), grafit (chłodny, odbarwiony, mocny kontrast), noc (głęboka czerń, niebieski odcień, do nagrań nocnych).
Napisy: karaoke (podświetlane słowo), klasyczne (na ciemnym tle), duze (1–2 słowa naraz).
Jeśli prośba dotyczy treści (np. „zacznij od momentu, gdy mówię o kawie”), wypełnij mustInclude dosłownymi fragmentami z transkrypcji.
Jeśli czegoś nie da się zrobić tymi ustawieniami, napisz to krótko w summary.`

export interface AiResult {
  settings: Settings
  rebuild: boolean
  summary: string
}

export async function interpretWithAi(
  apiKey: string,
  request: string,
  edit: Edit | null,
  settings: Settings,
  sources: Source[],
): Promise<AiResult> {
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true })
  const transcript = sources
    .map((s) => {
      const words = s.analysis?.words ?? []
      if (!words.length) return `Nagranie „${s.name}” (${Math.round(s.duration)} s): bez mowy.`
      return `Nagranie „${s.name}” (${Math.round(s.duration)} s), transkrypcja: ${words.map((w) => w.text).join(' ')}`
    })
    .join('\n')
    .slice(0, 12000)
  const current = {
    style: settings.style,
    targetDuration: settings.targetDuration,
    captionsOn: settings.captionsOn,
    captionLook: settings.captionLook,
    captionColor: settings.captionColor,
    captionScale: settings.captionScale,
    uppercase: settings.uppercase,
    musicOn: settings.musicOn,
    musicVolume: settings.musicVolume,
    sourceVolume: settings.sourceVolume,
    effects: settings.effects,
    filter: settings.filter,
    titleText: settings.titleText,
    hookFirst: settings.hookFirst,
    rolka: edit ? edit.name : 'jeszcze nie zmontowana',
  }

  let response
  try {
    response = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 4000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low', format: { type: 'json_schema', schema: SCHEMA as unknown as Record<string, unknown> } },
    system: SYSTEM,
    messages: [
      {
        role: 'user',
        content: `Obecne ustawienia: ${JSON.stringify(current)}\n\n${transcript}\n\nProśba użytkowniczki: ${request}`,
      },
    ],
    })
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) throw new Error('nieprawidłowy klucz API')
    if (e instanceof Anthropic.PermissionDeniedError) throw new Error('klucz nie ma dostępu do tego modelu')
    if (e instanceof Anthropic.RateLimitError) throw new Error('za dużo zapytań, spróbuj za chwilę')
    if (e instanceof Anthropic.APIError && e.status === 402) throw new Error('brak środków na koncie Anthropic')
    if (e instanceof Anthropic.APIConnectionError) throw new Error('brak połączenia z internetem')
    throw e
  }
  if (response.stop_reason === 'refusal') throw new Error('Asystent odmówił wykonania tej prośby.')
  const text = response.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('')
  const out = JSON.parse(text) as Record<string, unknown>

  const s: Settings = { ...settings }
  let rebuild = false
  const num = (v: unknown, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number(v)))
  if (typeof out.style === 'string' && out.style in STYLES && out.style !== s.style) {
    switchStyle(s, out.style as Settings['style'])
    rebuild = true
  }
  if (typeof out.targetDuration === 'number') {
    s.targetDuration = Math.round(num(out.targetDuration, 6, 90))
    rebuild = true
  }
  if (typeof out.captionsOn === 'boolean') s.captionsOn = out.captionsOn
  if (typeof out.captionLook === 'string') s.captionLook = out.captionLook as Settings['captionLook']
  if (typeof out.captionColor === 'string' && /^#[0-9a-f]{6}$/i.test(out.captionColor)) s.captionColor = out.captionColor
  if (typeof out.captionScale === 'number') s.captionScale = num(out.captionScale, 0.6, 1.6)
  if (typeof out.uppercase === 'boolean') s.uppercase = out.uppercase
  if (typeof out.musicOn === 'boolean') s.musicOn = out.musicOn
  if (typeof out.musicVolume === 'number') s.musicVolume = num(out.musicVolume, 0.15, 1.5)
  if (out.newMusic === true) s.musicSeed += 1
  if (typeof out.sourceVolume === 'number') s.sourceVolume = num(out.sourceVolume, 0, 1.5)
  if (typeof out.effects === 'number') s.effects = Math.round(num(out.effects, 0, 2))
  if (typeof out.filter === 'string') s.filter = out.filter as Settings['filter']
  if (typeof out.titleText === 'string') s.titleText = out.titleText
  if (out.newFragments === true) {
    s.seed += 1
    rebuild = true
  }
  if (typeof out.hookFirst === 'boolean' && out.hookFirst !== s.hookFirst) {
    s.hookFirst = out.hookFirst
    rebuild = true
  }
  if (Array.isArray(out.mustInclude) && out.mustInclude.length) {
    s.mustInclude = out.mustInclude.filter((x): x is string => typeof x === 'string').slice(0, 10)
    rebuild = true
  }
  return { settings: s, rebuild, summary: typeof out.summary === 'string' ? out.summary : '' }
}
