# 369_shoter

Strona z linkami i najlepszymi klipami z CS2 kanału [369_shoter](https://www.tiktok.com/@369_shoter).

**[369shoter.github.io](https://369shoter.github.io/)**

## Co jest na stronie

- linki do TikToka, Instagrama, YouTube i Discorda
- statystyki konta i pasek do kolejnego progu obserwujących
- Klip tygodnia i zwycięzcy poprzednich tygodni
- najczęściej oglądane i najnowsze filmy z odtwarzaczem
- kontakt przez Discorda

## Jak to działa

- Dane z TikToka odświeżają się same: na żywo przez Workera w Cloudflare i przy każdej publikacji przez GitHub Actions.
- Po wrzuceniu nowego klipu strona publikuje się sama w kilkanaście minut.
- Hosting na GitHub Pages, zwykły HTML, CSS i JavaScript, bez kosztów.

## Zmiany

- **Panel admina:** [369shoter.github.io/admin](https://369shoter.github.io/admin/) (hasło + kod 2FA).
- **Ręcznie:** prawie wszystko jest w [`js/config.js`](js/config.js).
- **Ręczna publikacja:** Actions → Publikacja strony → Run workflow.

## Struktura

```
index.html, css/, js/    strona
js/config.js             ustawienia
data/                    dane z TikToka i z panelu (generowane)
admin/                   panel admina
worker/                  Worker w Cloudflare
scripts/                 skrypty uruchamiane przy publikacji
```

## Więcej

- [Szczegóły](docs/szczegoly.md): odświeżanie danych, Google, panel admina, efekty i jak je wyłączyć
- [Worker](worker/README.md): instalacja i konfiguracja

Czcionki: Big Shoulders Display i Geist (SIL OFL). Ikony: Simple Icons (CC0), Phosphor Icons (MIT).
