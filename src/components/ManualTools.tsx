import { fmt } from './Preview'
import { segDuration, segmentStarts, type Caption, type Edit, type Segment, type Source } from '../lib/types'

interface Props {
  edit: Edit
  sources: Source[]
  onChange: (e: Edit) => void
}

export function ManualTools({ edit, sources, onChange }: Props) {
  const starts = segmentStarts(edit)

  const setSeg = (i: number, patch: Partial<Segment>) => {
    const segs = edit.segments.map((s, k) => (k === i ? { ...s, ...patch } : s))
    onChange({ ...edit, segments: segs })
  }
  const nudge = (i: number, field: 'srcStart' | 'srcEnd', d: number) => {
    const s = edit.segments[i]
    const src = sources.find((x) => x.id === s.sourceId)!
    let v = s[field] + d
    if (field === 'srcStart') v = Math.max(0, Math.min(v, s.srcEnd - 0.4))
    else v = Math.min(src.duration, Math.max(v, s.srcStart + 0.4))
    setSeg(i, { [field]: v })
  }
  const move = (i: number, d: number) => {
    const j = i + d
    if (j < 0 || j >= edit.segments.length) return
    const segs = [...edit.segments]
    ;[segs[i], segs[j]] = [segs[j], segs[i]]
    onChange({ ...edit, segments: segs })
  }
  const remove = (i: number) => {
    if (edit.segments.length <= 1) return
    onChange({ ...edit, segments: edit.segments.filter((_, k) => k !== i) })
  }

  const editCaption = (c: Caption, text: string) => {
    const parts = text.trim().split(/\s+/).filter(Boolean)
    const refs = c.words.map((w) => w.ref).filter((r) => !!r)
    if (!refs.length) return
    if (parts.length === refs.length) refs.forEach((r, i) => (r.text = parts[i]))
    else {
      refs[0].text = parts.join(' ')
      refs.slice(1).forEach((r) => (r.text = ''))
    }
    onChange({ ...edit })
  }

  return (
    <section className="manual">
      <div>
        <h3>Ujęcia</h3>
        <ol className="segs">
          {edit.segments.map((s, i) => {
            const src = sources.find((x) => x.id === s.sourceId)
            return (
              <li key={s.id}>
                <div>
                  <strong>
                    {fmt(starts[i])} · {segDuration(s).toFixed(1)} s
                  </strong>{' '}
                  <span className="muted">
                    {src?.name} {s.srcStart.toFixed(1)}–{s.srcEnd.toFixed(1)} s{s.speed !== 1 ? ` · ${s.speed}×` : ''}
                  </span>
                </div>
                <div className="segbtns">
                  <span>Początek</span>
                  <button onClick={() => nudge(i, 'srcStart', -0.5)} aria-label="Początek wcześniej">−½ s</button>
                  <button onClick={() => nudge(i, 'srcStart', 0.5)} aria-label="Początek później">+½ s</button>
                  <span>Koniec</span>
                  <button onClick={() => nudge(i, 'srcEnd', -0.5)} aria-label="Koniec wcześniej">−½ s</button>
                  <button onClick={() => nudge(i, 'srcEnd', 0.5)} aria-label="Koniec później">+½ s</button>
                  <span>Kadr</span>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={s.focusX}
                    onChange={(e) => setSeg(i, { focusX: +e.target.value })}
                    aria-label="Położenie kadru w poziomie"
                  />
                  <button onClick={() => move(i, -1)} aria-label="Przesuń wyżej">↑</button>
                  <button onClick={() => move(i, 1)} aria-label="Przesuń niżej">↓</button>
                  <button onClick={() => remove(i)} className="danger">Usuń</button>
                </div>
              </li>
            )
          })}
        </ol>
      </div>
      <div>
        <h3>Tekst napisów</h3>
        {edit.captions.length === 0 && <p className="muted">Brak napisów w tej rolce.</p>}
        <ul className="caps">
          {edit.captions.map((c, i) => (
            <li key={`${i}-${c.start.toFixed(2)}`}>
              <span className="muted">{fmt(c.start)}</span>
              <input
                defaultValue={c.words.map((w) => w.text).join(' ')}
                onBlur={(e) => {
                  if (e.target.value !== c.words.map((w) => w.text).join(' ')) editCaption(c, e.target.value)
                }}
                aria-label={`Napis od ${fmt(c.start)}`}
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
