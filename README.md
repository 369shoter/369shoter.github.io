<div align="center">

<a href="https://369shoter.github.io/"><img src="assets/og.jpg" alt="369_shoter: klipy z CS2" width="100%"></a>

<br>

### Najlepsze klipy z CS2 i wszystkie linki w jednym miejscu

[![Strona](https://img.shields.io/badge/369shoter.github.io-57e02c?style=for-the-badge&logo=googlechrome&logoColor=07110a)](https://369shoter.github.io/)
[![TikTok](https://img.shields.io/badge/TikTok-111?style=for-the-badge&logo=tiktok&logoColor=white)](https://www.tiktok.com/@369_shoter)
[![Instagram](https://img.shields.io/badge/Instagram-111?style=for-the-badge&logo=instagram&logoColor=white)](https://www.instagram.com/369_shoter/)
[![YouTube](https://img.shields.io/badge/YouTube-111?style=for-the-badge&logo=youtube&logoColor=white)](https://www.youtube.com/@369_shoter)

[![Publikacja strony](https://github.com/369shoter/369shoter.github.io/actions/workflows/pages.yml/badge.svg)](https://github.com/369shoter/369shoter.github.io/actions/workflows/pages.yml)

</div>

<br>

## ✨ Na stronie

| Sekcja | Co tam jest |
| --- | --- |
| 🎬 **Filmy** | najczęściej oglądane i najnowsze klipy z odtwarzaczem jak na TikToku |
| 🏆 **Klip tygodnia** | najlepszy klip z ostatnich 7 dni i zwycięzcy poprzednich tygodni |
| 📈 **Statystyki** | obserwujący, polubienia, wyświetlenia i pasek do kolejnego progu |
| 🔗 **Linki** | TikTok, Instagram, YouTube i Discord |
| 💬 **Kontakt** | nick na Discordzie do skopiowania jednym kliknięciem |

## ⚙️ Jak to działa

Dane z TikToka odświeżają się same: na żywo przez Workera w Cloudflare i przy każdej publikacji przez GitHub Actions.
Nowy klip pojawia się na stronie w kilkanaście minut, bez ręcznej roboty. Hosting na GitHub Pages, zwykły HTML, CSS i JavaScript, za darmo.

## 🛠️ Zmiany

- **Ustawienia:** prawie wszystko jest w [`js/config.js`](js/config.js)
- **Ręczna publikacja:** Actions → Publikacja strony → Run workflow

<details>
<summary><b>📁 Struktura</b></summary>

<br>

```
index.html, css/, js/    strona
js/config.js             ustawienia
data/                    dane z TikToka (generowane)
worker/                  Worker w Cloudflare
scripts/                 skrypty uruchamiane przy publikacji
```

</details>

## 📚 Więcej

[Szczegóły](docs/szczegoly.md) · [Worker](worker/README.md)

<br>

<sub>Czcionki: Big Shoulders Display i Geist (SIL OFL). Ikony: Simple Icons (CC0), Phosphor Icons (MIT).</sub>
