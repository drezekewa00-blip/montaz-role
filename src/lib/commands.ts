import { STYLES, switchStyle } from './styles'
import type { Settings, StyleId } from './types'

export interface CommandResult {
  settings: Settings
  /** czy trzeba od nowa wybrać fragmenty (a nie tylko przerysować) */
  rebuild: boolean
  understood: string[]
}

const has = (t: string, ...re: RegExp[]) => re.some((r) => r.test(t))

/**
 * Rozumie proste polecenia po polsku (oraz trochę po niemiecku i angielsku),
 * np. „krótsza, większe żółte napisy, bez muzyki, tytuł "Mój dzień"”.
 */
export function applyCommand(text: string, current: Settings): CommandResult {
  const s: Settings = { ...current }
  const t = ` ${text.toLowerCase()} `
  const ok: string[] = []
  let rebuild = false

  const title = text.match(/(?:tytuł|tytul|titel|title|napis na górze)[:\s]*["„“”']([^"„“”']+)["„“”']/i)
  if (title) {
    s.titleText = title[1].trim()
    ok.push(`tytuł „${s.titleText}”`)
  } else if (has(t, /bez tytu/, /usuń tytu/, /no title/, /ohne titel/)) {
    s.titleText = ''
    ok.push('bez tytułu')
  }

  const secs = t.match(/(\d{1,3})\s*(s\b|sek|sec|sekund)/)
  if (secs) {
    s.targetDuration = Math.min(90, Math.max(6, +secs[1]))
    rebuild = true
    ok.push(`długość ${s.targetDuration} s`)
  } else if (has(t, /krótsz|krótk|skróć|kurz|short/)) {
    s.targetDuration = Math.max(8, Math.round(s.targetDuration * 0.7))
    rebuild = true
    ok.push(`krócej (${s.targetDuration} s)`)
  } else if (has(t, /dłuższ|dłuż|wydłuż|länger|longer/)) {
    s.targetDuration = Math.min(90, Math.round(s.targetDuration * 1.35))
    rebuild = true
    ok.push(`dłużej (${s.targetDuration} s)`)
  }

  const styles: [RegExp, StyleId][] = [
    [/(^|\s)noc|ciemn|night/, 'nocna'],
    [/pod beat|w rytm|na beat|edit\b|beat/, 'beat'],
    [/dynami|szybk|energ|schnell|fast/, 'dynamiczna'],
    [/spokoj|wolniej|łagodn|ruhig|calm/, 'spokojna'],
    [/vlog|opowie|gadan|mówion|story/, 'opowiesc'],
    [/kino|filmow|cinema|kinemat/, 'kinowa'],
  ]
  for (const [re, id] of styles) {
    if (re.test(t) && !/napis/.test(t.slice(t.search(re) - 12, t.search(re)))) {
      if (s.style !== id) {
        switchStyle(s, id)
        rebuild = true
      }
      ok.push(`styl ${STYLES[id].label.toLowerCase()}`)
      break
    }
  }

  if (has(t, /bez wyci/, /bez wycinan/, /no cutout/)) {
    s.cutoutFinale = false
    rebuild = true
    ok.push('finał bez wycięcia')
  } else if (has(t, /wytnij|wycięci|wycinan|z tła|cutout/)) {
    s.cutoutFinale = true
    rebuild = true
    ok.push('finał z obiektem wyciętym z tła')
  }

  if (has(t, /bez napis/, /usuń napis/, /ohne untertitel/, /no captions|no subtitles/)) {
    s.captionsOn = false
    ok.push('bez napisów')
  } else if (has(t, /napis/, /untertitel/, /caption|subtitle/)) s.captionsOn = true
  if (has(t, /większ\S* napis/, /napis\S* większ/, /größer/, /bigger/)) {
    s.captionScale = Math.min(1.6, +(s.captionScale + 0.15).toFixed(2))
    ok.push('większe napisy')
  }
  if (has(t, /mniejsz\S* napis/, /napis\S* mniejsz/, /kleiner/, /smaller/)) {
    s.captionScale = Math.max(0.6, +(s.captionScale - 0.15).toFixed(2))
    ok.push('mniejsze napisy')
  }
  const colors: [RegExp, string, string][] = [
    [/żółt|gelb|yellow/, '#ffe14d', 'żółte napisy'],
    [/biał|weiß|white/, '#ffffff', 'białe napisy'],
    [/zielon|grün|green/, '#7dff6b', 'zielone napisy'],
    [/różow|pink/, '#ff6bd5', 'różowe napisy'],
  ]
  for (const [re, c, label] of colors)
    if (re.test(t)) {
      s.captionColor = c
      ok.push(label)
      break
    }
  if (has(t, /po jednym słow/, /duże napis/, /ogromn/)) {
    s.captionLook = 'duze'
    ok.push('duże napisy po 1–2 słowa')
  } else if (has(t, /karaoke/, /podświetl/)) {
    s.captionLook = 'karaoke'
    ok.push('napisy karaoke')
  } else if (has(t, /klasyczn/, /na tle/, /ramk/)) {
    s.captionLook = 'klasyczne'
    ok.push('klasyczne napisy na tle')
  }
  if (has(t, /wielki\S* liter/, /caps/)) {
    s.uppercase = true
    ok.push('wielkie litery')
  }
  if (has(t, /mał\S* liter/)) {
    s.uppercase = false
    ok.push('małe litery')
  }

  if (has(t, /bez muzyk/, /ohne musik/, /no music/)) {
    s.musicOn = false
    ok.push('bez muzyki')
  } else if (has(t, /inn\S* muzyk/, /zmień muzyk/, /andere musik/, /other music|different music/)) {
    s.musicOn = true
    s.musicSeed += 1
    ok.push('inna muzyka')
  } else if (has(t, /cisz\S* muzyk/, /muzyk\S* cisz/, /muzyk\S* (za )?głośn/, /leiser/, /quieter/)) {
    s.musicOn = true
    s.musicVolume = Math.max(0.15, +(s.musicVolume - 0.25).toFixed(2))
    ok.push('ciszej muzyka')
  } else if (has(t, /głośn\S* muzyk/, /muzyk\S* głośn/, /lauter/, /louder/)) {
    s.musicOn = true
    s.musicVolume = Math.min(1.5, +(s.musicVolume + 0.25).toFixed(2))
    ok.push('głośniej muzyka')
  } else if (has(t, /z muzyk/, /dodaj muzyk/)) {
    s.musicOn = true
    ok.push('z muzyką')
  }

  if (has(t, /bez dźwięk\S* z nagra/, /wycisz nagran/, /bez głosu/, /ohne ton/)) {
    s.sourceVolume = 0
    ok.push('bez dźwięku z nagrania')
  } else if (has(t, /z dźwiękiem z nagra/, /przywróć głos/)) {
    s.sourceVolume = 1
    ok.push('z dźwiękiem z nagrania')
  }

  if (has(t, /bez efekt/, /ohne effekt/, /no effects/)) {
    s.effects = 0
    ok.push('bez efektów')
  } else if (has(t, /więcej efekt/, /mehr effekt/, /more effects/)) {
    s.effects = 2
    ok.push('więcej efektów')
  } else if (has(t, /mniej efekt/, /weniger effekt/, /fewer effects|less effects/)) {
    s.effects = Math.max(0, s.effects - 1)
    ok.push('mniej efektów')
  }

  const filters: [RegExp, Settings['filter']][] = [
    [/czarno|czb|schwarz|black and white/, 'czb'],
    [/ciepł|warm/, 'cieple'],
    [/grafit|chłodn|zimn|cool/, 'grafit'],
    [/żyw\S* kolor|nasycon|vivid/, 'zywe'],
    [/naturaln|bez filtr/, 'brak'],
  ]
  for (const [re, f] of filters)
    if (re.test(t)) {
      s.filter = f
      ok.push(`filtr ${f === 'czb' ? 'czarno-biały' : f}`)
      break
    }

  if (has(t, /inn\S* fragment/, /inn\S* ujęci/, /inn\S* moment/, /andere szenen/, /other clips/, /jeszcze raz/, /od nowa/)) {
    s.seed += 1
    rebuild = true
    ok.push('inne fragmenty')
  }
  if (has(t, /od początku po kolei/, /chronologi/, /bez haczyk/)) {
    s.hookFirst = false
    rebuild = true
    ok.push('po kolei, bez haczyka na start')
  } else if (has(t, /haczyk/, /najlepsz\S* na początek/, /zacznij od najlepsz/, /hook/)) {
    s.hookFirst = true
    rebuild = true
    ok.push('najlepszy moment na początek')
  }

  for (const [code, re] of [
    ['pl', /po polsku|polski/],
    ['de', /po niemiecku|niemiecki|deutsch/],
    ['en', /po angielsku|angielski|english/],
  ] as const)
    if (re.test(t)) {
      if (s.language !== code) rebuild = true
      s.language = code
      ok.push(`napisy: ${code.toUpperCase()}`)
      break
    }

  return { settings: s, rebuild, understood: ok }
}
