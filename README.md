# Montaż rolek 9:16

Aplikacja w przeglądarce, która sama montuje rolki na Instagram i TikTok (1080×1920, 9:16) z nagrań z kamery i telefonu.
Wszystko dzieje się na Twoim komputerze: filmy nigdzie nie są wysyłane.

## Jak to działa

1. Wrzucasz nagrania (MP4, MOV).
2. Wybierasz język napisów: polski, niemiecki albo angielski.
3. Wybierasz styl (dynamiczna, spokojna, opowieść/vlog, kinowa), długość i dopisujesz życzenia, np. `żółte napisy, tytuł "Mój weekend"`.
4. Aplikacja sama:
   - rozpoznaje mowę (Whisper, lokalnie w przeglądarce) i robi napisy,
   - wybiera najlepsze fragmenty (głośność, ruch w obrazie, mocne zdania), usuwa ciszę,
   - kadruje poziome nagrania do pionu tam, gdzie dzieje się akcja,
   - dodaje zbliżenia, błyski, filtr kolorów, muzykę (generowaną, bez praw autorskich, albo Twoją) i efekty dźwiękowe,
   - przycisza muzykę pod mową,
   - proponuje dodatkowe krótkie rolki z momentów viralowych.
5. Oglądasz podgląd ze strefami bezpiecznymi Instagrama i TikToka, klikasz **Akceptuję** albo wpisujesz poprawkę (np. „krótsza”, „większe napisy”, „inna muzyka”).
6. Pobierasz MP4 1080×1920, 30 kl./s.

## Styl „Pod beat (edit)”

Edycja w stylu rolek samochodowych i produktowych:

- jedno ujęcie na każde uderzenie muzyki; z własną muzyką aplikacja sama wykrywa tempo i uderzenia,
- otwarcie z poświatą świateł i błyskiem, potem szybkie ujęcia detali z lekkim najazdem kamery,
- chłodny, grafitowy kolor, błyski co kilka cięć,
- finał: obiekt (auto, produkt, osoba) wycięty z tła modelem AI [BiRefNet lite](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX) (licencja MIT),
  wjeżdża z rozmyciem ruchu i podskakuje w rytm muzyki. Model działa w przeglądarce (najszybciej z kartą graficzną przez WebGPU)
  i pobiera się tylko za pierwszym razem. Bez internetu albo gdy model nie znajdzie obiektu, finał jest pulsującym zbliżeniem.

Najlepiej wrzucić kilka krótkich ujęć z różnych stron, a jako pierwsze nagranie ujęcie ogólne: z niego powstają otwarcie i finał.
Poprawki słowami: „bez wycięcia”, „wytnij z tła”, „pod beat”, „grafitowy”.

## Styl „Nocny klimat”

Nocne rolki z detalami auta (lub innego obiektu) oświetlonymi tylko jego światłami i latarką z telefonu:

- spokojne cięcia co 2–3 uderzenia muzyki, w połowie jedna krótka wstawka-zbliżenie jako akcent,
- powolny dryf kamery (najazd i odjazd na zmianę), poświata świateł, głęboka czerń z niebieskim odcieniem (filtr „Nocny”),
- tylko muzyka, która narasta przez pierwsze sekundy,
- koniec to to samo ujęcie co początek, więc rolka zapętla się płynnie (dłuższy czas oglądania).

Jako pierwsze nagranie daj ujęcie, od którego ma się zaczynać i kończyć rolka, np. podejście do auta w ciemności.

## Wymagania

- Windows z aktualnym **Chrome** albo **Edge**.
- Filmy HEVC/H.265 z iPhone'a: zainstaluj „Rozszerzenia wideo HEVC” ze Sklepu Microsoft albo nagrywaj w trybie „Najbardziej zgodne”.
- Przy pierwszych napisach aplikacja pobiera model rozpoznawania mowy (ok. 250 MB, potem jest w pamięci przeglądarki).

## Dla programisty

```bash
npm install
npm run dev     # http://localhost:5173
npm run build   # gotowa strona w dist/
```

Technologia: React + TypeScript + Vite, [Mediabunny](https://mediabunny.dev) (odczyt i zapis MP4 przez WebCodecs),
[Transformers.js](https://huggingface.co/docs/transformers.js) (Whisper), Web Audio API (miks, muzyka, efekty).

| Plik | Co robi |
| --- | --- |
| `src/lib/media.ts` | wczytywanie nagrań, analiza dźwięku i ruchu |
| `src/lib/beats.ts` | wykrywanie tempa i uderzeń w muzyce |
| `src/lib/cutout.ts`, `src/lib/segment.worker.ts` | wycinanie obiektu z tła (BiRefNet lite w przeglądarce) |
| `src/lib/transcribe*.ts` | napisy (Whisper w osobnym wątku) |
| `src/lib/autoedit.ts` | automatyczny montaż i momenty viralowe |
| `src/lib/commands.ts` | rozumienie poprawek wpisanych słowami |
| `src/lib/audio.ts` | muzyka, efekty dźwiękowe, miks z wyciszaniem pod mową |
| `src/lib/render.ts` | rysowanie klatki: kadr, efekty, napisy, strefy bezpieczne |
| `src/lib/export.ts` | eksport MP4 1080×1920 |
