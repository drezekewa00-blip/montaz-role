import { useRef, useState } from 'react'
import { fmt, Preview } from './components/Preview'
import { ManualTools } from './components/ManualTools'
import { getApiKey, interpretWithAi, setApiKey } from './lib/ai'
import { decodeMusicFile } from './lib/audio'
import { applyEffects, buildEdit, buildViralClips, decorate } from './lib/autoedit'
import { detectBeats, grid, loopBeats, toMono, type BeatInfo } from './lib/beats'
import { prepareCutouts } from './lib/cutout'
import { applyCommand } from './lib/commands'
import { exportEdit } from './lib/export'
import { computeMotion, computeRms, decodeMono16k, loadSource } from './lib/media'
import type { SafeZoneView } from './lib/render'
import { defaultSettings, STYLES } from './lib/styles'
import { transcribe, type WhisperModel } from './lib/transcribe'
import { editDuration, type Edit, type Lang, type Settings, type Source, type StyleId } from './lib/types'

type Phase = 'setup' | 'working' | 'review'

const LANGS: { id: Lang; label: string }[] = [
  { id: 'pl', label: 'Polski' },
  { id: 'de', label: 'Niemiecki' },
  { id: 'en', label: 'Angielski' },
]

const QUICK_FIXES = [
  'krótsza',
  'dłuższa',
  'inne fragmenty',
  'większe napisy',
  'żółte napisy',
  'inna muzyka',
  'ciszej muzyka',
  'więcej efektów',
  'mniej efektów',
  'bez muzyki',
]

interface Step {
  label: string
  progress: number
  done: boolean
}

export default function App() {
  const [phase, setPhase] = useState<Phase>('setup')
  const [sources, setSources] = useState<Source[]>([])
  const [language, setLanguage] = useState<Lang | null>(null)
  const [style, setStyle] = useState<StyleId>('dynamiczna')
  const [duration, setDuration] = useState(STYLES.dynamiczna.defaultDuration)
  const [idea, setIdea] = useState('')
  const [model, setModel] = useState<WhisperModel>('Xenova/whisper-small')
  const [ownMusic, setOwnMusic] = useState<AudioBuffer | null>(null)
  const [musicName, setMusicName] = useState('')
  const [viralCount, setViralCount] = useState(4)
  const [steps, setSteps] = useState<Step[]>([])
  const [error, setError] = useState('')
  const [edits, setEdits] = useState<Edit[]>([])
  const [active, setActive] = useState(0)
  const [safeZone, setSafeZone] = useState<SafeZoneView>('both')
  const [fix, setFix] = useState('')
  const [fixNote, setFixNote] = useState('')
  const [busy, setBusy] = useState('')
  const [exporting, setExporting] = useState<{ p: number; text: string } | null>(null)
  const [downloads, setDownloads] = useState<{ name: string; url: string }[]>([])
  const [showManual, setShowManual] = useState(false)
  const [apiKey, setKeyState] = useState(getApiKey)
  const [keyInput, setKeyInput] = useState('')
  const [cutoutFinale, setCutoutFinale] = useState(true)
  const [cutoutNote, setCutoutNote] = useState('')
  const transcribedLang = useRef(new Map<string, Lang>())
  const musicBeats = useRef<BeatInfo | null>(null)
  const [musicBpm, setMusicBpm] = useState(0)
  const abortRef = useRef<AbortController | null>(null)

  async function addFiles(files: FileList | File[]) {
    setError('')
    for (const f of Array.from(files)) {
      if (!f.type.startsWith('video/') && !/\.(mp4|mov|m4v|webm|mkv)$/i.test(f.name)) continue
      try {
        const src = await loadSource(f)
        setSources((s) => [...s, src])
      } catch (e) {
        setError((e as Error).message)
      }
    }
  }

  async function pickMusic(f: File | undefined) {
    if (!f) return
    try {
      const buf = await decodeMusicFile(f)
      musicBeats.current = detectBeats(toMono(buf), buf.sampleRate)
      setMusicBpm(Math.round(musicBeats.current.bpm))
      setOwnMusic(buf)
      setMusicName(f.name)
    } catch {
      setError(`Nie udało się odczytać muzyki z „${f.name}”. Spróbuj pliku MP3 albo WAV.`)
    }
  }

  const setStep = (i: number, patch: Partial<Step>) =>
    setSteps((s) => s.map((x, k) => (k === i ? { ...x, ...patch } : x)))

  /** Uderzenia muzyki w czasie rolki: wykryte w Twojej muzyce albo siatka muzyki wbudowanej. */
  function beatsFor(settings: Settings) {
    const len = Math.max(settings.targetDuration, 30) + 10
    if (ownMusic && musicBeats.current && settings.musicOn) return loopBeats(musicBeats.current, ownMusic.duration, len)
    return grid(STYLES[settings.style].bpm, len)
  }

  /** Wycina obiekt z tła dla finałów w stylu „Pod beat” (model AI w przeglądarce). */
  async function runCutouts(list: Edit[], onStep?: (label: string, p: number) => void) {
    if (!list.some((e) => e.segments.some((s) => s.cutout))) return
    try {
      const r = await prepareCutouts(list, sources, (p) => {
        if (p.phase === 'download' && p.total)
          onStep?.(
            `Pobieram model wycinania obiektów (tylko za pierwszym razem): ${Math.round(p.loaded! / 1e6)} z ${Math.round(p.total / 1e6)} MB`,
            (p.loaded! / p.total) * 0.7,
          )
        else if (p.phase === 'cut')
          onStep?.(`Wycinam obiekt z tła${p.device ? ` (${p.device})` : ''}…`, p.count ? 0.7 + (0.3 * (p.done ?? 0)) / p.count : 0.75)
      })
      setCutoutNote(
        r.count && r.found < r.count
          ? 'W części finałów model nie znalazł wyraźnego obiektu, więc zamiast wycięcia jest pulsujące zbliżenie.'
          : '',
      )
    } catch (e) {
      console.error(e)
      setCutoutNote(
        `Nie udało się wyciąć obiektu z tła (${(e as Error).message}). Finał będzie pulsującym zbliżeniem. ` +
          'Przy pierwszym użyciu potrzebny jest internet (pobieranie modelu).',
      )
    }
  }

  /** Analiza nagrań: dźwięk, ruch i napisy (tylko to, czego jeszcze nie ma). */
  async function analyze(list: Source[], lang: Lang): Promise<Source[]> {
    const out: Source[] = []
    const plan: Step[] = []
    for (const src of list) {
      plan.push({ label: `„${src.name}”: dźwięk i ruch`, progress: 0, done: !!src.analysis })
      plan.push({
        label: `„${src.name}”: napisy (${lang.toUpperCase()})`,
        progress: 0,
        done: !src.hasAudio || transcribedLang.current.get(src.id) === lang,
      })
    }
    plan.push({ label: 'Montaż, muzyka i momenty viralowe', progress: 0, done: false })
    if (style === 'beat' && cutoutFinale) plan.push({ label: 'Finał: wycinanie obiektu z tła (model AI)', progress: 0, done: false })
    setSteps(plan)
    for (let i = 0; i < list.length; i++) {
      let src = list[i]
      const a = i * 2
      let audio: Float32Array | null = null
      if (!src.analysis) {
        audio = await decodeMono16k(src, (p) => setStep(a, { progress: p * 0.5 }))
        const rms = computeRms(audio)
        const { motion, centroidX } = await computeMotion(src, (p) => setStep(a, { progress: 0.5 + p * 0.5 }))
        src = { ...src, analysis: { rms, motion, centroidX, words: [], speechRatio: 0 } }
        setStep(a, { done: true, progress: 1 })
      }
      if (src.hasAudio && transcribedLang.current.get(src.id) !== lang) {
        audio ??= await decodeMono16k(src)
        let words: Awaited<ReturnType<typeof transcribe>> = []
        try {
          words = await transcribe(audio, lang, model, (p) => {
          if (p.phase === 'download' && p.total)
            setStep(a + 1, {
              label: `Pobieram model rozpoznawania mowy (tylko za pierwszym razem): ${Math.round(p.loaded! / 1e6)} z ${Math.round(p.total / 1e6)} MB`,
              progress: (p.loaded! / p.total) * 0.3,
            })
          if (p.phase === 'recognize')
            setStep(a + 1, { label: `„${src.name}”: rozpoznaję mowę (${lang.toUpperCase()})…`, progress: 0.4 })
          })
        } catch (e) {
          console.error(e)
          setError(
            `Nie udało się zrobić napisów dla „${src.name}” (${(e as Error).message}). ` +
              'Montaż powstanie bez napisów. Sprawdź połączenie z internetem przy pierwszym użyciu (pobieranie modelu).',
          )
          out.push(src)
          setStep(a + 1, { done: true, progress: 1, label: `„${src.name}”: bez napisów` })
          continue
        }
        const speech = words.reduce((x, w) => x + (w.end - w.start), 0)
        src = { ...src, analysis: { ...src.analysis!, words, speechRatio: Math.min(1, speech / src.duration) } }
        transcribedLang.current.set(src.id, lang)
        setStep(a + 1, { done: true, progress: 1, label: `„${src.name}”: napisy (${lang.toUpperCase()}), ${words.length} słów` })
      }
      out.push(src)
    }
    setSources(out)
    return out
  }

  /** Zamienia opis słowami na ustawienia: przez asystenta AI (z kluczem) albo prostym trybem darmowym. */
  async function interpret(text: string, edit: Edit | null, settings: Settings, list: Source[]) {
    if (apiKey) {
      try {
        const r = await interpretWithAi(apiKey, text, edit, settings, list)
        return { settings: r.settings, rebuild: r.rebuild, ok: true, note: r.summary || 'Gotowe.' }
      } catch (e) {
        console.error(e)
        const r = applyCommand(text, settings)
        return {
          settings: r.settings,
          rebuild: r.rebuild,
          ok: r.understood.length > 0,
          note: `Asystent AI nie odpowiedział (${(e as Error).message}). Użyłem prostego trybu: ${r.understood.join(', ') || 'nic nie zrozumiałem'}.`,
        }
      }
    }
    const r = applyCommand(text, settings)
    return {
      settings: r.settings,
      rebuild: r.rebuild,
      ok: r.understood.length > 0,
      note: r.understood.length
        ? `Zmieniam: ${r.understood.join(', ')}.`
        : 'Nie zrozumiałem tej poprawki. Spróbuj np. „krótsza”, „większe napisy”, „inna muzyka”, „tytuł "Mój dzień"”, albo dodaj klucz asystenta AI.',
    }
  }

  async function interpretSimple(text: string, settings: Settings) {
    const r = applyCommand(text, settings)
    return { settings: r.settings, rebuild: r.rebuild, ok: r.understood.length > 0, note: `Zmieniam: ${r.understood.join(', ')}.` }
  }

  async function startAuto() {
    if (!language || !sources.length) return
    setError('')
    setPhase('working')
    try {
      let settings: Settings = { ...defaultSettings(style, language), targetDuration: duration }
      if (style === 'beat') settings.cutoutFinale = cutoutFinale
      // proste słowa kluczowe od razu (mogą zmienić język), asystent AI po transkrypcji
      if (idea.trim() && !apiKey) settings = applyCommand(idea, settings).settings
      const analyzed = await analyze(sources, settings.language)
      if (idea.trim() && apiKey) {
        const r = await interpret(idea, null, settings, analyzed)
        settings = { ...r.settings, language: settings.language }
        setFixNote(r.note)
      }
      const beats = beatsFor(settings)
      const main = buildEdit(analyzed, settings, { beats })
      const clips = viralCount > 0 ? buildViralClips(analyzed, { ...settings, hookFirst: false }, viralCount, beats) : []
      setSteps((s) => s.map((x, i) => (i === s.length - 1 && x.label.startsWith('Finał') ? x : { ...x, done: true, progress: 1 })))
      await runCutouts([main, ...clips], (label, progress) =>
        setSteps((s) => s.map((x, i) => (i === s.length - 1 ? { ...x, label, progress } : x))),
      )
      setEdits([main, ...clips])
      setActive(0)
      setPhase('review')
    } catch (e) {
      console.error(e)
      setError(`Coś poszło nie tak: ${(e as Error).message}`)
      setPhase('setup')
    }
  }

  async function applyFix(text: string, simple = false) {
    const edit = edits[active]
    if (!edit || !text.trim()) return
    setBusy(apiKey ? 'Asystent myśli…' : 'Poprawiam montaż…')
    try {
      const res = simple
        ? await interpretSimple(text, edit.settings)
        : await interpret(text, edit, edit.settings, sources)
      setFixNote(res.note)
      if (!res.ok) return
      let list = sources
      if (res.settings.language !== edit.settings.language) {
        setPhase('working')
        list = await analyze(sources, res.settings.language)
        setPhase('review')
      }
      let next: Edit
      if (res.rebuild) {
        next = buildEdit(list, res.settings, { range: edit.range, name: edit.name, beats: beatsFor(res.settings) })
        if (edit.range) next.settings = { ...next.settings, targetDuration: res.settings.targetDuration }
      } else {
        next = { ...edit, settings: res.settings, segments: edit.segments.map((s) => ({ ...s })) }
        applyEffects(next)
        decorate(next, list)
      }
      setEdits((all) => all.map((e, i) => (i === active ? next : e)))
      setFix('')
      if (res.rebuild) void runCutouts([next], (label) => setBusy(label)).finally(() => setBusy(''))
    } finally {
      setBusy('')
    }
  }

  function updateActive(next: Edit) {
    setEdits((all) => all.map((e, i) => (i === active ? decorate({ ...next }, sources) : e)))
  }

  async function accept(which: number[]) {
    const ctrl = new AbortController()
    abortRef.current = ctrl
    try {
      setExporting({ p: 0, text: 'Przygotowuję…' })
      await runCutouts(which.map((i) => edits[i]), (label, p) => setExporting({ p, text: label }))
      for (const i of which) {
        const e = edits[i]
        setExporting({ p: 0, text: `Eksportuję „${e.name}”…` })
        const blob = await exportEdit(
          e,
          sources,
          { ownMusic },
          (p, text) => setExporting({ p, text: `„${e.name}”: ${text}` }),
          ctrl.signal,
        )
        const url = URL.createObjectURL(blob)
        const name = `${e.name.replace(/\s+/g, '-').toLowerCase()}-1080x1920.mp4`
        const a = document.createElement('a')
        a.href = url
        a.download = name
        a.click()
        setDownloads((d) => [...d, { name, url }])
      }
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError(`Eksport się nie udał: ${(e as Error).message}`)
    } finally {
      setExporting(null)
      abortRef.current = null
    }
  }

  const edit = edits[active]

  return (
    <div className="app">
      <header>
        <h1>Montaż rolek 9:16</h1>
        <p>Wrzuć nagrania, powiedz jaki masz pomysł, a aplikacja zmontuje rolkę za Ciebie.</p>
      </header>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}

      {phase === 'setup' && (
        <main className="setup">
          <section>
            <h2>1. Nagrania z kamery i telefonu</h2>
            <label
              className="drop"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                void addFiles(e.dataTransfer.files)
              }}
            >
              <input type="file" accept="video/*,.mov,.mp4,.m4v,.mkv" multiple onChange={(e) => e.target.files && addFiles(e.target.files)} />
              <strong>Przeciągnij tu filmy</strong> albo kliknij, żeby wybrać (MP4, MOV)
            </label>
            {sources.length > 0 && (
              <ul className="files">
                {sources.map((s) => (
                  <li key={s.id}>
                    <span>{s.name}</span>
                    <span className="muted">
                      {fmt(s.duration)} · {s.width}×{s.height} {s.width > s.height ? '(poziomy, przytnę do pionu)' : ''}
                      {!s.hasAudio && ' · bez dźwięku'}
                    </span>
                    <button className="link" onClick={() => setSources((l) => l.filter((x) => x.id !== s.id))}>
                      Usuń
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section>
            <h2>2. Język napisów</h2>
            <div className="choices">
              {LANGS.map((l) => (
                <button key={l.id} className={language === l.id ? 'chip on' : 'chip'} onClick={() => setLanguage(l.id)}>
                  {l.label}
                </button>
              ))}
            </div>
          </section>

          <section>
            <h2>3. Twój pomysł</h2>
            <div className="styles">
              {Object.values(STYLES).map((s) => (
                <button
                  key={s.id}
                  className={style === s.id ? 'style on' : 'style'}
                  onClick={() => {
                    setStyle(s.id)
                    setDuration(s.defaultDuration)
                  }}
                >
                  <strong>{s.label}</strong>
                  <span>{s.description}</span>
                </button>
              ))}
            </div>
            <label className="field">
              Długość głównej rolki: <strong>{duration} s</strong>
              <input type="range" min={8} max={90} value={duration} onChange={(e) => setDuration(+e.target.value)} />
            </label>
            <label className="field">
              Dodatkowe życzenia (opcjonalnie)
              <textarea
                value={idea}
                onChange={(e) => setIdea(e.target.value)}
                placeholder={'np. żółte napisy, więcej efektów, tytuł "Mój weekend w górach"'}
                rows={2}
              />
            </label>
            <div className="row">
              <label className="field">
                Dodatkowe rolki z momentów viralowych
                <select value={viralCount} onChange={(e) => setViralCount(+e.target.value)}>
                  {[0, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n === 0 ? 'bez dodatkowych' : n}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Dokładność napisów
                <select value={model} onChange={(e) => setModel(e.target.value as WhisperModel)}>
                  <option value="Xenova/whisper-small">Dokładne (wolniej, ok. 250 MB za 1. razem)</option>
                  <option value="Xenova/whisper-base">Szybkie (mniej dokładne, ok. 80 MB)</option>
                </select>
              </label>
              <label className="field">
                Własna muzyka (opcjonalnie)
                <input type="file" accept="audio/*" onChange={(e) => pickMusic(e.target.files?.[0])} />
                {musicName && (
                  <span className="muted">
                    {musicName}
                    {musicBpm > 0 && ` · ${musicBpm} BPM`}{' '}
                    <button className="link" onClick={() => (setOwnMusic(null), setMusicName(''))}>
                      użyj wbudowanej
                    </button>
                  </span>
                )}
              </label>
            </div>
            {style === 'beat' && (
              <label className="check">
                <input type="checkbox" checked={cutoutFinale} onChange={(e) => setCutoutFinale(e.target.checked)} />
                <span>
                  Finał z obiektem wyciętym z tła (np. auto, produkt), który skacze w rytm muzyki. Robi to model AI w przeglądarce, za
                  pierwszym razem pobiera ok. 100–200 MB. Najlepiej działa z kartą graficzną (Chrome, Edge).
                </span>
              </label>
            )}
            {style === 'nocna' && (
              <p className="muted">
                Nagrywaj po zmroku: same światła auta i latarka w telefonie, powoli przesuwana po detalach (logo, reflektory, klamki,
                wnętrze). Jako pierwsze nagranie daj ujęcie, od którego ma się zaczynać i kończyć rolka (np. podejście do auta w
                ciemności). Najlepiej pasuje spokojna, nostalgiczna muzyka.
              </p>
            )}
            {style === 'beat' && (
              <p className="muted">
                Cięcia trafiają w uderzenia muzyki. Z własną muzyką aplikacja sama wykrywa tempo; najlepiej wrzuć kilka krótkich ujęć
                z różnych stron, a jako pierwsze nagranie ujęcie ogólne (z niego powstaje otwarcie i finał).
              </p>
            )}
          </section>

          <section>
            <h2>4. Asystent AI (opcjonalnie)</h2>
            {apiKey ? (
              <p>
                Asystent jest <strong>włączony</strong>: możesz opisywać swoimi słowami, jaki efekt chcesz uzyskać.{' '}
                <button className="link" onClick={() => (setApiKey(''), setKeyState(''))}>
                  Usuń klucz
                </button>
              </p>
            ) : (
              <>
                <p className="muted">
                  Bez klucza aplikacja rozumie proste polecenia (np. „krótsza”, „żółte napisy”). Z kluczem API Anthropic rozumie dowolne
                  opisy, np. „zrób z tego zabawny filmik z mocnym początkiem o kawie”. Każde polecenie kosztuje kilka groszy z Twojego konta
                  Anthropic.
                </p>
                <form
                  className="keyrow"
                  onSubmit={(e) => {
                    e.preventDefault()
                    if (!keyInput.trim()) return
                    setApiKey(keyInput)
                    setKeyState(keyInput.trim())
                    setKeyInput('')
                  }}
                >
                  <input
                    type="password"
                    id="anthropic-key"
                    autoComplete="off"
                    placeholder="sk-ant-…"
                    value={keyInput}
                    onChange={(e) => setKeyInput(e.target.value)}
                    aria-label="Klucz API Anthropic"
                  />
                  <button type="submit">Zapisz klucz</button>
                </form>
                <p className="muted">Klucz zapisuje się tylko w tej przeglądarce na tym komputerze. Nie trafia do kodu ani na GitHub.</p>
              </>
            )}
          </section>

          <button className="primary" disabled={!language || !sources.length} onClick={startAuto}>
            Zmontuj za mnie
          </button>
          {!language && sources.length > 0 && <p className="hint">Wybierz język napisów.</p>}
        </main>
      )}

      {phase === 'working' && (
        <main className="working">
          <h2>Montuję…</h2>
          <p className="muted">Wszystko dzieje się na Twoim komputerze. Nie zamykaj tej karty.</p>
          <ul className="steps">
            {steps.map((s, i) => (
              <li key={i} className={s.done ? 'done' : ''}>
                <span>{s.done ? '✓' : '•'} {s.label}</span>
                {!s.done && <progress value={s.progress} max={1} />}
              </li>
            ))}
          </ul>
        </main>
      )}

      {phase === 'review' && edit && (
        <main className="review">
          <div className="tabs" role="tablist">
            {edits.map((e, i) => (
              <button key={e.id} role="tab" aria-selected={i === active} className={i === active ? 'tab on' : 'tab'} onClick={() => setActive(i)}>
                {e.name} <span className="muted">{fmt(editDuration(e))}</span>
              </button>
            ))}
          </div>
          <div className="review-grid">
            <Preview key={edit.id} edit={edit} sources={sources} ownMusic={ownMusic} safeZone={safeZone} />
            <aside>
              <div className="card">
                <h3>Podoba się?</h3>
                <button className="primary" disabled={!!exporting} onClick={() => accept([active])}>
                  Akceptuję, pobierz MP4
                </button>
                {edits.length > 1 && (
                  <button disabled={!!exporting} onClick={() => accept(edits.map((_, i) => i))}>
                    Pobierz wszystkie rolki ({edits.length})
                  </button>
                )}
                {exporting && (
                  <div className="export">
                    <p>{exporting.text}</p>
                    <progress value={exporting.p} max={1} />
                    <button className="link" onClick={() => abortRef.current?.abort()}>
                      Przerwij
                    </button>
                  </div>
                )}
                {downloads.length > 0 && (
                  <ul className="downloads">
                    {downloads.map((d) => (
                      <li key={d.url}>
                        <a href={d.url} download={d.name}>
                          {d.name}
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="card">
                <h3>Co poprawić?</h3>
                <p className="muted">{apiKey ? 'Opisz swoimi słowami, jaki efekt chcesz uzyskać.' : 'Krótkie polecenia albo przyciski poniżej.'}</p>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void applyFix(fix)
                  }}
                >
                  <textarea
                    value={fix}
                    onChange={(e) => setFix(e.target.value)}
                    rows={2}
                    placeholder={'np. krótsza, żółte napisy, tytuł "Najlepszy dzień"'}
                  />
                  <button type="submit" disabled={!!busy}>
                    {busy || 'Popraw'}
                  </button>
                </form>
                <div className="choices small">
                  {QUICK_FIXES.map((q) => (
                    <button key={q} className="chip" disabled={!!busy} onClick={() => applyFix(q, true)}>
                      {q}
                    </button>
                  ))}
                </div>
                {fixNote && <p className="hint">{fixNote}</p>}
                {cutoutNote && edit.segments.some((x) => x.cutout) && <p className="hint">{cutoutNote}</p>}
              </div>

              <div className="card">
                <h3>Strefy bezpieczne</h3>
                <div className="choices small">
                  {(
                    [
                      ['both', 'Obie'],
                      ['instagram', 'Instagram'],
                      ['tiktok', 'TikTok'],
                      ['off', 'Ukryj'],
                    ] as [SafeZoneView, string][]
                  ).map(([v, l]) => (
                    <button key={v} className={safeZone === v ? 'chip on' : 'chip'} onClick={() => setSafeZone(v)}>
                      {l}
                    </button>
                  ))}
                </div>
                <p className="muted">Napisy i tytuł są zawsze umieszczane wewnątrz obu stref. Ramki nie trafiają do pliku MP4.</p>
              </div>

              <button className="link" onClick={() => setShowManual((v) => !v)}>
                {showManual ? 'Ukryj ręczne poprawki' : 'Ręczne poprawki (ujęcia i tekst napisów)'}
              </button>
              <button className="link" onClick={() => setPhase('setup')}>
                Wróć i zmień nagrania lub pomysł
              </button>
            </aside>
          </div>
          {showManual && <ManualTools edit={edit} sources={sources} onChange={updateActive} />}
        </main>
      )}
    </div>
  )
}
