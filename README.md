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
| `src/lib/transcribe*.ts` | napisy (Whisper w osobnym wątku) |
| `src/lib/autoedit.ts` | automatyczny montaż i momenty viralowe |
| `src/lib/commands.ts` | rozumienie poprawek wpisanych słowami |
| `src/lib/audio.ts` | muzyka, efekty dźwiękowe, miks z wyciszaniem pod mową |
| `src/lib/render.ts` | rysowanie klatki: kadr, efekty, napisy, strefy bezpieczne |
| `src/lib/export.ts` | eksport MP4 1080×1920 |
