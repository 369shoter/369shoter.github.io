/* 369_shoter - logika strony. Teksty i dane zmieniasz w js/config.js, nie tutaj.
   Dane z TikToka (liczby, lista filmow) odswieza automatycznie scripts/update_tiktok.py
   i trafiaja do data/tiktok.js. */
(async () => {
  "use strict";

  const STATIC_DATA = window.TIKTOK_DATA || {}; // dane z ostatniej publikacji; swiezsze (na zywo) dokladamy nizej jako D
  const $ = (sel, root = document) => root.querySelector(sel);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const isExternal = (url) => /^https?:\/\//i.test(url);

  /* ---------- Ustawienia z panelu admina (data/admin.js) ----------
     Panel zapisuje tylko wybrane pola. Kazde jest tu sprawdzane: tylko znane klucze, ograniczona dlugosc,
     adresy wylacznie https. Cokolwiek innego jest ignorowane, wiec zly wpis nie popsuje strony. */
  const check = {
    str: (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : undefined),
    url: (v) => {
      if (typeof v !== "string") return undefined;
      if (!v.trim()) return "";
      try { const u = new URL(v.trim()); return u.protocol === "https:" ? u.href : undefined; } catch (_) { return undefined; }
    },
    int: (v, min, max) => (Number.isInteger(v) && v >= min && v <= max ? v : undefined),
    id: (v) => (typeof v === "string" && /^\d{15,25}$/.test(v) ? v : undefined),
  };

  function withOverrides(base, o) {
    if (!o || typeof o !== "object") return base;
    const out = { ...base };
    const gc = o.analytics && check.str(o.analytics.goatcounter, 40);
    if (typeof gc === "string") out.analytics = { ...(base.analytics || {}), goatcounter: gc };
    if (o.discord && typeof o.discord === "object") {
      const d = { ...(base.discord || {}) };
      const name = check.str(o.discord.username, 40);
      if (name !== undefined) d.username = name;
      const invite = check.url(o.discord.invite);
      if (invite !== undefined) d.invite = invite;
      out.discord = d;
    }
    const email = check.str(o.email, 120);
    if (email !== undefined && (email === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) out.email = email;
    if (o.partner && typeof o.partner === "object") {
      const p = { ...(base.partner || {}) };
      for (const k of ["label", "name", "note"]) {
        const s = check.str(o.partner[k], 200);
        if (s !== undefined) p[k] = s;
      }
      const url = check.url(o.partner.url);
      if (url !== undefined) p.url = url;
      if (o.partner.enabled === false) p.url = "";
      out.partner = p;
    }
    if (o.videoMode === "player" || o.videoMode === "tiktok") out.videoMode = o.videoMode;
    const top = check.int(o.topCount, 1, 12);
    if (top !== undefined) out.topCount = top;
    const latest = check.int(o.latestCount, 1, 12);
    if (latest !== undefined) out.latestCount = latest;
    if (Array.isArray(o.videos)) {
      const extra = [];
      for (const v of o.videos.slice(0, 60)) {
        const id = v && check.id(v.id);
        if (!id) continue;
        const item = { id };
        const title = check.str(v.title, 120);
        if (title) item.title = title;
        if (Number.isInteger(v.views) && v.views > 0 && v.views < 1e10) item.views = v.views;
        extra.push(item);
      }
      out.videos = [...(base.videos || []), ...extra];
    }
    if (Array.isArray(o.hidden)) out.hidden = o.hidden.slice(0, 200).map(check.id).filter(Boolean);
    return out;
  }

  const C = withOverrides(window.SITE_CONFIG || {}, window.SITE_OVERRIDES);

  /* ---------- Dane z TikToka na zywo ----------
     Strona pyta Workera (C.liveApi, patrz worker/) o swieze liczby, opisy i liste filmow, dzieki czemu nowy klip widac od razu,
     a nie dopiero po kolejnej publikacji. Pytanie startuje od razu, a czekamy na nie dopiero tuz przed budowaniem list
     (max LIVE_WAIT_MS, w tym czasie i tak trwa ekran wczytywania). Cokolwiek pojdzie nie tak (Worker pada, TikTok blokuje, brak
     internetu, dziwna odpowiedz), strona po prostu zostaje przy danych z ostatniej publikacji. liveApi: "" wylacza cala funkcje. */
  const LIVE_WAIT_MS = 1600;

  function cleanLive(j) {
    if (!j || j.ok !== true) return null;
    const out = { stats: null, videos: [], previews: j.previews === true };
    const s = j.stats;
    if (s && Number.isInteger(s.followers) && s.followers > 0 && s.followers < 1e9) {
      out.stats = { followers: s.followers, likes: Number.isInteger(s.likes) && s.likes >= 0 && s.likes < 1e12 ? s.likes : 0 };
    }
    for (const v of (Array.isArray(j.videos) ? j.videos : []).slice(0, 40)) {
      const id = v && check.id(v.id);
      if (!id) continue;
      const item = { id };
      const title = check.str(v.title, 120);
      if (title) item.title = title;
      if (Number.isInteger(v.views) && v.views >= 0 && v.views < 1e10) item.views = v.views;
      const cover = check.url(v.cover);
      if (cover && /(^|\.)tiktokcdn(-[a-z]+)?\.com$/.test(new URL(cover).hostname)) item.cover = cover;
      out.videos.push(item);
    }
    return out.stats || out.videos.length ? out : null;
  }

  async function loadLive(url) {
    if (typeof url !== "string" || !url) return null;
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), LIVE_WAIT_MS);
    try {
      const r = await fetch(url, { cache: "no-store", credentials: "omit", signal: ctl.signal });
      return r.ok ? cleanLive(await r.json()) : null;
    } catch (_) {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /* Laczy dane z ostatniej publikacji ze swiezymi: liczby i tytuly/wyswietlenia znanych filmow sie aktualizuja,
     nowe filmy dochodza (z okladka prosto z TikToka, bo lokalnej jeszcze nie ma). */
  function mergeLive(base, fresh) {
    if (!fresh) return base;
    const out = { ...base };
    if (fresh.stats) out.stats = { ...(base.stats || {}), ...fresh.stats };
    const byId = new Map((base.videos || []).map((v) => [v.id, v]));
    for (const f of fresh.videos) {
      const known = byId.get(f.id);
      if (!known) { byId.set(f.id, f); continue; }
      // liveCover: okladka z TikToka, zapas na wypadek braku pliku z okladka na stronie (patrz setCover)
      byId.set(f.id, { ...known, ...(f.title ? { title: f.title } : {}), ...(f.views ? { views: f.views } : {}), ...(f.cover ? { liveCover: f.cover } : {}) });
    }
    out.videos = [...byId.values()];
    const now = new Date();
    out.updated = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");
    return out;
  }

  const freshPromise = loadLive(C.liveApi);

  /* Skrocone liczby: 3749 -> "3,7K", 237800 -> "237K". Zawsze w dol, zeby liczba pozostawala prawdziwa. */
  function short(n) {
    if (n >= 1e6) return (Math.floor(n / 1e5) / 10).toString().replace(".", ",") + "M";
    if (n >= 1e5) return Math.floor(n / 1e3) + "K";
    if (n >= 1e3) return (Math.floor(n / 100) / 10).toString().replace(".", ",") + "K";
    return String(n);
  }

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "class") node.className = v;
      else if (k === "text") node.textContent = v;
      else if (v !== undefined && v !== null) node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c) node.append(c);
    return node;
  }

  function svgUse(name, cls) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("class", cls);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
    use.setAttribute("href", "#i-" + name);
    svg.append(use);
    return svg;
  }
  const icon = (name) => svgUse(name, "icon");

  /* Kopiowanie do schowka: nowe API, a w starszych przegladarkach (np. w aplikacjach) zapasowy sposob.
     Zwraca true, gdy sie udalo. */
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* probujemy zapasowo */ }
    const ta = el("textarea", { readonly: "", style: "position:fixed;top:0;left:0;opacity:0" });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    ta.setSelectionRange(0, text.length); // iOS
    let done = false;
    try { done = document.execCommand("copy"); } catch (_) { /* brak zgody */ }
    ta.remove();
    return done;
  }

  /* ---------- Linki (TikTok, Instagram, Discord) ---------- */
  const discord = C.discord || {};
  const linkTargets = {
    tiktok: C.tiktok && C.tiktok.url,
    instagram: C.instagram && C.instagram.url,
    youtube: C.youtube && C.youtube.url,
    discord: discord.invite || "#discord",
  };
  document.querySelectorAll("[data-link]").forEach((a) => {
    const url = linkTargets[a.dataset.link];
    if (!url) return;
    a.setAttribute("href", url);
    if (isExternal(url)) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener"); }
    else { a.removeAttribute("target"); a.removeAttribute("rel"); }
  });
  document.querySelectorAll("[data-handle]").forEach((n) => {
    const cfg = C[n.dataset.handle];
    if (cfg && cfg.handle) n.textContent = "@" + cfg.handle;
  });

  /* ---------- Discord: zaproszenie albo nick do skopiowania ---------- */
  (function setupDiscord() {
    const handle = $("#discord-handle");
    const copyBtn = $("#discord-copy");
    const hit = $("#discord-hit");
    const arrow = $("#discord-arrow");
    const label = $("#discord-copy-label");
    const online = $("#discord-online");
    if (!handle) return;

    if (discord.invite) {
      handle.textContent = "Dołącz do serwera";
      copyBtn.hidden = true;
      hit.hidden = false;
      arrow.hidden = false;
      hit.setAttribute("href", discord.invite);
    } else {
      handle.textContent = discord.username || "";
      hit.hidden = true;
      copyBtn.hidden = !discord.username;
    }

    if (discord.serverId) {
      fetch("https://discord.com/api/guilds/" + encodeURIComponent(discord.serverId) + "/widget.json")
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d && typeof d.presence_count === "number") {
            online.textContent = d.presence_count + " online";
            online.hidden = false;
          }
        })
        .catch(() => {});
    }

    // Tryb kopiowania nicku (bez zaproszenia na serwer): klikniecie GDZIEKOLWIEK w kafelek kopiuje nick, nie tylko w przycisk.
    // Jeden nasluchiwacz na kafelku (klikniecie w przycisk tez do niego dochodzi), wiec nick nie kopiuje sie dwa razy.
    if (discord.invite || !discord.username) return;
    const tile = $("#discord");
    tile.classList.add("is-copy");
    let timer;
    tile.addEventListener("click", async (e) => {
      if (e.target.closest("a")) return;                                   // np. ewentualny link w srodku
      if (String(window.getSelection && window.getSelection()).trim()) return; // ktos zaznacza tekst, nie chce kopiowac
      const done = await copyText(discord.username);
      label.textContent = done ? "Skopiowano" : "Nie udało się";
      copyBtn.classList.toggle("is-done", done);
      clearTimeout(timer);
      timer = setTimeout(() => {
        label.textContent = "Skopiuj nick";
        copyBtn.classList.remove("is-done");
      }, 2000);
    });
  })();

  /* ---------- Kontakt: nick na Discordzie z przyciskiem "Skopiuj nick" ----------
     Nick ten sam co w kafelku Discord (config.js -> discord.username albo panel admina). Bez nicku chowamy sekcje i link w menu. */
  (function contact() {
    const section = $("#kontakt");
    if (!section) return;
    if (!discord.username) {
      section.hidden = true;
      const navLink = $("#nav-contact");
      if (navLink) navLink.hidden = true;
      return;
    }
    $("#contact-handle").textContent = discord.username;
    const btn = $("#contact-copy");
    const label = $("#contact-copy-label");
    let timer;
    btn.addEventListener("click", async () => {
      const done = await copyText(discord.username);
      label.textContent = done ? "Skopiowano" : "Nie udało się";
      btn.classList.toggle("is-done", done);
      clearTimeout(timer);
      timer = setTimeout(() => { label.textContent = "Skopiuj nick"; btn.classList.remove("is-done"); }, 2000);
    });
  })();

  /* ---------- Filmy: laczymy liste z config.js z danymi z TikToka ---------- */
  const freshData = await freshPromise;
  const D = mergeLive(STATIC_DATA, freshData);
  // Starszy Worker (odpowiada na /live, ale bez znacznika previews) nie ma jeszcze adresu /k/NUMER: wtedy kopiujemy zwykly link do strony.
  // Gdy Worker nie odpowiedzial w porzadku (freshData puste), zakladamy, ze podglad dziala.
  const workerHasPreviews = !freshData || freshData.previews;
  const idDesc = (a, b) => (b.id.length - a.id.length) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
  const publishedIds = new Set((STATIC_DATA.videos || []).map((v) => v.id)); // filmy z ostatniej publikacji strony
  /* Kiedy film wyszedl na TikToku (sekundy, Unix). Numer filmu mowi tylko, kiedy go wgrano, a zaplanowany post wychodzi pozniej
     (nawet o dni), wiec liczy sie prawdziwa godzina publikacji "t", ktora scripts/update_tiktok.py czyta ze strony filmu.
     Film, ktorego nie bylo na liscie przy ostatnim odswiezeniu danych (STATIC_DATA.at), a przyszedl z danymi na zywo,
     wyszedl po tym odswiezeniu, wiec liczymy co najmniej od tej chwili. */
  const listAt = Number(STATIC_DATA.at) || 0;
  const publishedAt = (v) => {
    if (Number.isFinite(v.t) && v.t > 0) return v.t;
    const uploaded = Math.floor(Number(v.id) / 4294967296); // pierwsze 32 bity numeru: chwila wgrania
    return listAt && !publishedIds.has(v.id) ? Math.max(uploaded, listAt) : uploaded;
  };
  const newestFirst = (a, b) => (publishedAt(b) - publishedAt(a)) || idDesc(a, b);
  const pool = new Map();
  (D.videos || []).forEach((v) => pool.set(v.id, { id: v.id, title: v.title, views: v.views, lqip: v.lqip, cover: v.cover, liveCover: v.liveCover, t: v.t }));
  (C.videos || []).forEach((v) => {
    const known = pool.get(v.id) || {};
    // tytul z config.js ma pierwszenstwo, liczba wyswietlen: wieksza z dwoch (rosna tylko w gore)
    pool.set(v.id, { ...known, ...v, views: Math.max(known.views || 0, v.views || 0) || undefined });
  });
  (C.hidden || []).forEach((id) => pool.delete(id)); // filmy ukryte w panelu admina
  const allVideos = [...pool.values()];
  const topVideos = allVideos
    .slice()
    .sort((a, b) => (b.views || 0) - (a.views || 0))
    .slice(0, C.topCount || 6);
  const latestVideos = allVideos.slice().sort(newestFirst).slice(0, C.latestCount || 4);

  const tiktokBase = (C.tiktok && C.tiktok.url) || "https://www.tiktok.com/";
  const videoUrl = (id) => tiktokBase.replace(/\/$/, "") + "/video/" + id;

  /* Filmy opublikowane w ostatnich newBadgeHours godzinach (liczone od publikacji, patrz publishedAt) dostaja znaczek "Nowe"
     (0 = wylaczone). */
  const NEW_HOURS = Number.isFinite(C.newBadgeHours) ? C.newBadgeHours : 24;
  const isNew = (v) => {
    if (NEW_HOURS <= 0) return false;
    const hours = (Date.now() / 1000 - publishedAt(v)) / 3600;
    return hours >= -1 && hours <= NEW_HOURS;
  };

  /* Okladka filmu: plik ze strony (assets/covers/NUMER.webp, a dla klipu znanego tylko z danych na zywo adres z TikToka).
     Gdy sie nie wczyta (np. pliku jeszcze nie ma na stronie), probujemy okladki z TikToka z danych na zywo (liveCover),
     a gdy i tej nie ma, wywolujemy onFail. */
  function setCover(img, v, onFail) {
    const sources = [v.cover || "assets/covers/" + v.id + ".webp", v.liveCover].filter((u, i, a) => u && a.indexOf(u) === i);
    let i = 0;
    const load = () => {
      img.referrerPolicy = /^https:/.test(sources[i]) ? "no-referrer" : ""; // TikTok nie musi wiedziec, z jakiej strony przyszlo
      img.src = sources[i];
    };
    img.addEventListener("error", () => {
      if (++i < sources.length) load();
      else if (i === sources.length && onFail) onFail(); // tylko raz: gdyby onFail podmienil obrazek na niedzialajacy, nie krecimy sie w kolko
    });
    load();
  }

  // rozmyty podglad (mikro-miniatura): tylko poprawny obraz webp w data: URI, ktory sami wygenerowalismy
  const lqipOk = (v) => typeof v.lqip === "string" && v.lqip.length < 2500 && /^data:image\/webp;base64,[A-Za-z0-9+\/=]+$/.test(v.lqip);

  function videoCard(v, list) {
    const fresh = isNew(v);
    const title = v.title || "Film";
    const img = el("img", { alt: "", width: "360", height: "640", loading: "lazy" });
    const done = () => img.classList.add("is-loaded");
    img.addEventListener("load", done);
    // brak jakiejkolwiek okladki (np. klip z ograniczeniami na TikToku, ktorego okladki nie da sie pobrac bez logowania):
    // zamiast pustej karty tlo w kolorach strony z tytulem klipu
    setCover(img, v, () => {
      const box = img.parentElement;
      img.remove();
      if (box) { box.classList.add("no-cover"); box.prepend(el("span", { class: "vcard-fallback", "aria-hidden": "true", text: v.title || "Klip" })); }
    });
    if (img.complete && img.naturalWidth) done();
    const media = el("button", { class: "vcard-media", type: "button", "aria-label": "Odtwórz film: " + title + (fresh ? " (nowy)" : ""), "data-id": v.id, "data-title": title }, [
      img,
      fresh ? el("span", { class: "vbadge", text: "Nowe" }) : null,
      el("span", { class: "play" }, [icon("play")]),
    ]);
    if (lqipOk(v)) media.style.setProperty("--lqip", 'url("' + v.lqip + '")');
    media.addEventListener("click", () => openPlayer(v, list));
    return el("article", { class: "vcard" }, [
      media,
      el("h3", { class: "vcard-title", text: title }),
      v.views ? el("p", { class: "vcard-views", text: short(v.views) + " wyświetleń" }) : null,
    ]);
  }

  /* ---------- Statystyki ---------- */
  const live = {
    followers: D.stats && D.stats.followers,
    likes: D.stats && D.stats.likes,
    bestVideo: allVideos.reduce((m, v) => Math.max(m, v.views || 0), 0),
    // wyswietlenia klipow opublikowanych w ostatnich 7 dniach: wszystkie padly w tym tygodniu, wiec to prawdziwe minimum
    weekViews: allVideos.reduce((sum, v) => (Date.now() / 1000 - publishedAt(v) <= 7 * 86400 ? sum + (v.views || 0) : sum), 0),
  };
  /* Przyrost obserwujacych: STATIC_DATA.fh to historia [czas, obserwujacy], ktora scripts/update_tiktok.py dopisuje przy kazdym
     odswiezeniu danych (co kilka godzin). Aktualna liczbe porownujemy z najstarszym punktem z ostatnich 7 dni, wiec przyrost
     dotyczy najwyzej tygodnia. Gdy historia jest krotsza niz 6 dni, dopisek mowi, od kiedy liczy ("od 29.09"). */
  function followersGrowth() {
    const now = Date.now() / 1000;
    const points = (Array.isArray(STATIC_DATA.fh) ? STATIC_DATA.fh : [])
      .filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] >= now - 7 * 86400 && p[0] <= now);
    if (!points.length || !Number.isInteger(live.followers)) return null;
    const [t, f] = points.reduce((a, b) => (b[0] < a[0] ? b : a));
    const delta = live.followers - f;
    if (delta <= 0 || now - t < 20 * 3600) return null;
    const d = new Date(t * 1000);
    const since = now - t >= 6 * 86400 ? "w tym tygodniu" : "od " + String(d.getDate()).padStart(2, "0") + "." + String(d.getMonth() + 1).padStart(2, "0");
    return { delta, since };
  }

  const statsEl = $("#stats");
  if (statsEl && Array.isArray(C.stats)) {
    C.stats.forEach((s) => {
      const value = (s.source && live[s.source]) || s.value || 0;
      if (Number.isFinite(s.hideBelow) && value < s.hideBelow) return;
      const num = el("span", { class: "num", text: short(value) });
      num.dataset.target = value;
      const dd = el("dd", {}, [num, el("span", { class: "suffix", text: "+" })]);
      const growth = s.source === "followers" && C.followersGrowth !== false ? followersGrowth() : null;
      const delta = growth && el("dd", { class: "stat-delta" }, [el("b", { text: "+" + growth.delta.toLocaleString("pl-PL") }), document.createTextNode(" " + growth.since)]);
      statsEl.append(el("div", { class: "stat" }, [el("dt", { text: s.label }), dd, delta]));
    });
    statsEl.dataset.n = statsEl.children.length; // 4 liczby: na telefonie uklad 2x2 (css)
  }

  /* ---------- Pasek do kolejnego progu obserwujacych ----------
     "Do 5K obserwujacych brakuje 1,1K" plus pasek postepu i link do TikToka. Prog to najblizsza okragla wartosc powyzej
     aktualnej liczby (lista nizej). Liczba jest ta sama co w statystykach, wiec na zywo z Workera albo z ostatniej publikacji.
     Przez dobe po przekroczeniu progu pasek swietuje: "Jest 7,5K obserwujacych! Dzieki", pelny pasek i konfetti (raz na wizyte).
     config.js -> milestone: false wylacza. */
  let milestoneReveal = null; // ustawia milestone(): animacja uruchamiana, gdy pasek wjezdza na ekran

  /* Kiedy liczba obserwujacych pierwszy raz przekroczyla prog: historia STATIC_DATA.fh (patrz followersGrowth) siega 9 dni wstecz,
     wiec starsze przekroczenia nie maja tu punktu ponizej progu i wychodzi null. Gdy historia jeszcze nie ma punktu powyzej
     progu, a liczba na zywo juz tak, prog padl po ostatnim zapisie, czyli przed chwila (o ile historia jest swieza). */
  function crossedAt(level) {
    const now = Date.now() / 1000;
    const pts = (Array.isArray(STATIC_DATA.fh) ? STATIC_DATA.fh : [])
      .filter((p) => Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]) && p[0] <= now)
      .sort((a, b) => a[0] - b[0]);
    for (let i = 1; i < pts.length; i++) if (pts[i - 1][1] < level && pts[i][1] >= level) return pts[i][0];
    const last = pts[pts.length - 1];
    return last && last[1] < level && now - last[0] <= 86400 ? now : null;
  }

  /* Konfetti: kilkadziesiat kolorowych paskow wylatuje z punktu (x, y) w gore i opada, kolyszac sie (Web Animations, bez bibliotek).
     Warstwa jest przyklejona do okna, nie lapie klikniec i znika po animacji. */
  function confetti(x, y) {
    if (!Element.prototype.animate) return;
    const layer = el("div", { class: "confetti", "aria-hidden": "true" });
    const colors = ["var(--accent)", "#b9f5a0", "#ffffff", "#2f9e12", "#e4ff7a"];
    const rnd = (a, b) => a + Math.random() * (b - a);
    const anims = [];
    for (let i = 0; i < 46; i++) {
      const w = rnd(6, 9), h = Math.random() < 0.3 ? w : rnd(10, 15);
      const p = el("i");
      p.style.cssText = `left:${x - w / 2}px;top:${y - h / 2}px;width:${w}px;height:${h}px;background:${colors[i % colors.length]}`;
      layer.append(p);
      // lot z oporem powietrza: szybki wyrzut w gore (bardziej w lewo, nad pasek), potem powolne opadanie
      const ang = rnd(-168, -38) * Math.PI / 180, speed = rnd(520, 1050), tau = 0.32, g = 800;
      const vx = Math.cos(ang) * speed, vy = Math.sin(ang) * speed;
      const dur = rnd(1.9, 2.6), spin = rnd(-900, 900), sway = rnd(2, 4);
      const frames = [];
      for (let k = 0; k <= 12; k++) {
        const t = (dur * k) / 12, e = 1 - Math.exp(-t / tau);
        // os y w dol: predkosc dazy do g * tau (powolne opadanie), poczatkowy wyrzut w gore wygasa
        const dx = vx * tau * e + Math.sin(t * sway * 2) * 14, dy = g * tau * t + (vy - g * tau) * tau * e;
        frames.push({
          transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) rotate(${(spin * t / dur).toFixed(0)}deg) scaleY(${Math.cos(t * sway * 3).toFixed(2)})`,
          opacity: k < 9 ? 1 : (12 - k) / 4,
        });
      }
      anims.push(p.animate(frames, { duration: dur * 1000, easing: "linear", fill: "forwards" }));
    }
    document.body.append(layer);
    Promise.all(anims.map((a) => a.finished)).catch(() => {}).then(() => layer.remove());
  }

  (function milestone() {
    const box = $("#milestone");
    const followers = live.followers;
    if (!box || C.milestone === false || !Number.isInteger(followers) || followers <= 0) return;
    const steps = [1e3, 2500, 5e3, 7500, 1e4, 15e3, 25e3, 5e4, 75e3, 1e5, 15e4, 25e4, 5e5, 75e4, 1e6];
    const goal = steps.find((g) => g > followers);
    const passed = steps.filter((g) => g <= followers).pop();
    const when = passed ? crossedAt(passed) : null;
    const party = when !== null && Date.now() / 1000 - when <= 86400;
    if (!goal && !party) return;
    const fmt = (n) => n.toLocaleString("pl-PL", { useGrouping: "always" });
    const bar = $("#milestone-bar");

    if (party) {
      $("#milestone-text").append("Jest ", el("b", { class: "hl", text: short(passed) }), " obserwujących! Dzięki 💚");
      box.classList.add("is-party");
      bar.setAttribute("aria-valuemax", String(passed));
      bar.setAttribute("aria-valuenow", String(passed));
      bar.setAttribute("aria-label", "Cel " + short(passed) + " obserwujących osiągnięty");
      box.style.setProperty("--p", "1");
      // konfetti strzela z konca paska, gdy dojedzie do niego wypelnienie; raz na wizyte i nigdy przy ograniczonym ruchu
      milestoneReveal = () => {
        if (reduceMotion) return;
        try {
          const key = "369-konfetti-" + passed;
          if (sessionStorage.getItem(key)) return;
          sessionStorage.setItem(key, "1");
        } catch (_) { /* bez sessionStorage konfetti po prostu poleci przy kazdym wejsciu */ }
        setTimeout(() => {
          const r = bar.getBoundingClientRect();
          if (r.bottom > 0 && r.top < innerHeight) confetti(r.right - 4, r.top + r.height / 2);
        }, 2050);
      };
    } else {
      const missingEl = el("b", { text: fmt(goal - followers) });
      $("#milestone-text").append("Do ", el("b", { class: "hl", text: short(goal) }), " obserwujących brakuje ", missingEl);
      bar.setAttribute("aria-valuemax", String(goal));
      bar.setAttribute("aria-valuenow", String(followers));
      bar.setAttribute("aria-label", short(followers) + " z " + short(goal) + " obserwujących");
      box.style.setProperty("--p", Math.min(1, followers / goal).toFixed(4)); // dziedziczy pasek i kropka na jego koncu

      // Gdy pasek wjezdza na ekran, liczba "brakuje" odlicza od progu w dol do prawdziwej wartosci (razem z wypelnieniem paska).
      milestoneReveal = () => {
        const start = performance.now() + 350, dur = 1900;
        missingEl.textContent = fmt(goal);
        (function tick(now) {
          const t = Math.max(0, Math.min(1, (now - start) / dur));
          missingEl.textContent = fmt(t < 1 ? Math.round(goal - followers * (1 - Math.pow(1 - t, 3))) : goal - followers);
          if (t < 1) requestAnimationFrame(tick);
        })(performance.now());
      };
    }
    box.hidden = false;
    // polysk i pulsowanie kropki dzialaja tylko, gdy pasek jest widoczny (oszczedza baterie)
    if ("IntersectionObserver" in window) {
      new IntersectionObserver(([e]) => box.classList.toggle("is-visible", e.isIntersecting), { threshold: 0.2 }).observe(box);
    } else {
      box.classList.add("is-visible");
    }
  })();

  function countUp(node) {
    const target = Number(node.dataset.target);
    const start = performance.now();
    const dur = 1300;
    (function tick(now) {
      const t = Math.max(0, Math.min(1, (now - start) / dur)); // klatka animacji bywa starsza niz start: bez ujemnych liczb
      const eased = 1 - Math.pow(1 - t, 4);
      node.textContent = short(Math.floor(target * eased));
      if (t < 1) requestAnimationFrame(tick);
      else node.textContent = short(target);
    })(start);
  }

  /* ---------- Karuzela "Najczesciej ogladane" ---------- */
  const track = $("#track");
  if (track) {
    topVideos.forEach((v, i) => {
      const card = videoCard(v, topVideos);
      card.setAttribute("data-reveal", "x");
      card.style.setProperty("--d", Math.min(i, 5) * 0.08 + "s");
      track.append(card);
    });
    const more = el("a", { class: "vcard-more", href: tiktokBase, target: "_blank", rel: "noopener" }, [
      svgUse("tiktok", "tile-mark"),
      el("span", { class: "tile-arrow" }, [icon("arrow-up-right")]),
      el("span", { class: "vcard-more-title", text: "Wszystkie filmy" }),
    ]);
    track.append(el("div", { class: "vcard" }, [more]));
  }

  /* Strzalki karuzeli: wylaczane na krancach (IntersectionObserver zamiast nasluchu scrolla) */
  const prev = $("#prev");
  const next = $("#next");
  if (track && prev && next) {
    const step = () => {
      const card = track.querySelector(".vcard");
      return card ? card.getBoundingClientRect().width + 16 : 280;
    };
    const go = (dir) => track.scrollBy({ left: dir * step() * 2, behavior: "smooth" });
    prev.addEventListener("click", () => go(-1));
    next.addEventListener("click", () => go(1));

    if ("IntersectionObserver" in window && track.children.length) {
      const edgeObserver = new IntersectionObserver((entries) => {
        entries.forEach((e) => {
          const btn = e.target === track.firstElementChild ? prev : next;
          btn.disabled = e.isIntersecting;
        });
      }, { root: track, threshold: 0.98 });
      edgeObserver.observe(track.firstElementChild);
      edgeObserver.observe(track.lastElementChild);
    }
  }

  /* ---------- Siatka "Najnowsze filmy" ---------- */
  const latestSection = $("#najnowsze");
  const latestGrid = $("#latest-grid");
  if (latestGrid) {
    if (!latestVideos.length) {
      latestSection.hidden = true;
      document.querySelectorAll('a[href="#najnowsze"]').forEach((a) => (a.hidden = true));
    }
    latestVideos.forEach((v, i) => {
      const card = videoCard(v, latestVideos);
      card.setAttribute("data-reveal", "");
      card.style.setProperty("--d", i * 0.07 + "s");
      latestGrid.append(card);
    });
  }

  /* ---------- Klip tygodnia ----------
     Najczesciej ogladany klip opublikowany w ostatnich 7 dniach (liczone od publikacji, patrz publishedAt), duzy pod
     statystykami: okladka (jak w kartach filmow), tytul, "310K wyswietlen w 3 dni" i przyciski. Gdy w tym tygodniu nie bylo
     klipow, sekcja zostaje ukryta. config.js -> weeklyClip: false wylacza. */
  (function weeklyClip() {
    const section = $("#klip-tygodnia");
    if (!section || C.weeklyClip === false) return;
    const now = Date.now() / 1000;
    const week = allVideos.filter((v) => (v.views || 0) > 0 && now - publishedAt(v) <= 7 * 86400);
    if (!week.length) return;
    const v = week.reduce((best, x) => (x.views > best.views ? x : best));
    const list = allVideos.slice().sort(newestFirst);
    $("#weekly-media").append(videoCard(v, list).querySelector(".vcard-media"));
    $("#weekly-title").textContent = v.title || "Film";
    // wiek klipu zaokraglony w gore: "w 3 dni" dla klipu sprzed 2,5 dnia (wyswietlenia padly w tym czasie)
    const hours = Math.max(1, Math.ceil((now - publishedAt(v)) / 3600));
    const days = Math.ceil(hours / 24);
    const few = (n) => n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14);
    const age = hours < 24
      ? hours + " " + (hours === 1 ? "godzinę" : few(hours) ? "godziny" : "godzin")
      : days + " " + (days === 1 ? "dzień" : "dni");
    $("#weekly-meta").append(el("b", { text: short(v.views) }), document.createTextNode(" wyświetleń w " + age));
    $("#weekly-play").addEventListener("click", () => openPlayer(v, list));
    $("#weekly-tiktok").href = videoUrl(v.id);
    section.hidden = false;
    weeklyArchive(v, list);
  })();

  /* Archiwum pod Klipem tygodnia: zwyciezcy poprzednich tygodni (poniedzialek-niedziela czasu polskiego), czyli najczesciej
     ogladany klip opublikowany w danym tygodniu. Liczone z tych samych danych co reszta (publikacja + wyswietlenia), wiec
     nic osobno nie trzeba zapisywac. Pomija tygodnie bez klipow i tydzien, ktorego zwyciezca jest juz wyzej jako Klip tygodnia.
     config.js -> weeklyArchive: ile tygodni pokazac (0 wylacza). */
  function weeklyArchive(current, list) {
    const box = $("#weekly-past"), ol = $("#weekly-past-list");
    const max = Number.isInteger(C.weeklyArchive) ? Math.min(C.weeklyArchive, 8) : 4;
    if (!box || !ol || max <= 0) return;
    // przesuniecie czasu polskiego wzgledem UTC w danej chwili (lato/zima); bez Intl: strefa przegladarki
    let fmt = null;
    try {
      fmt = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" });
    } catch (_) { /* zostaje strefa przegladarki */ }
    const offset = (t) => {
      if (!fmt) return -new Date(t * 1000).getTimezoneOffset() * 60;
      const p = {};
      fmt.formatToParts(new Date(t * 1000)).forEach((x) => { p[x.type] = Number(x.value); });
      return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - Math.floor(t);
    };
    // "czas na zegarku" w Polsce zapisany jak UTC: dzien 0 (1.01.1970) to czwartek, wiec poniedzialek ma (dzien + 3) % 7 == 0
    const mondayWall = (t) => {
      const day = Math.floor((t + offset(t)) / 86400);
      return (day - ((day + 3) % 7)) * 86400;
    };
    const thisWeek = mondayWall(Date.now() / 1000);
    const best = new Map(); // poniedzialek -> najczesciej ogladany klip z tego tygodnia
    allVideos.forEach((v) => {
      if (!(v.views > 0)) return;
      const wk = mondayWall(publishedAt(v));
      if (wk >= thisWeek) return; // biezacy tydzien to Klip tygodnia wyzej
      const b = best.get(wk);
      if (!b || v.views > b.views) best.set(wk, v);
    });
    const weeks = [...best.entries()].sort((a, b) => b[0] - a[0]).filter(([, v]) => v.id !== current.id).slice(0, max);
    if (!weeks.length) return;

    const dm = (d) => d.getUTCDate() + "." + String(d.getUTCMonth() + 1).padStart(2, "0");
    weeks.forEach(([wk, v]) => {
      const mon = new Date(wk * 1000), sun = new Date((wk + 6 * 86400) * 1000);
      const range = (mon.getUTCMonth() === sun.getUTCMonth() ? mon.getUTCDate() : dm(mon)) + "–" + dm(sun); // 19–25.10, 28.09–4.10
      const img = el("img", { alt: "", width: "120", height: "214", loading: "lazy" });
      img.addEventListener("load", () => img.classList.add("is-loaded"));
      setCover(img, v, () => img.remove()); // bez okladki zostaje rozmyty podglad albo tlo
      if (img.complete && img.naturalWidth) img.classList.add("is-loaded");
      const cover = el("span", { class: "wpast-cover" }, [img, el("span", { class: "wpast-play" }, [icon("play")])]);
      if (lqipOk(v)) cover.style.setProperty("--lqip", 'url("' + v.lqip + '")');
      const btn = el("button", { class: "wpast", type: "button", "data-id": v.id }, [
        cover,
        // spacje miedzy czesciami: czytnik ekranu czyta "19–25.10 Tytul 235K wyswietlen", a nie wszystko sklejone (w siatce ich nie widac)
        el("span", { class: "wpast-body" }, [
          el("span", { class: "sr-only", text: "Odtwórz klip tygodnia " }),
          el("span", { class: "wpast-week", text: range }), " ",
          el("span", { class: "wpast-title", text: v.title || "Film" }), " ",
          el("span", { class: "wpast-views" }, [el("b", { text: short(v.views) }), document.createTextNode(" wyświetleń")]),
        ]),
      ]);
      btn.addEventListener("click", () => openPlayer(v, list));
      ol.append(el("li", {}, [btn]));
    });
    box.hidden = false;
  }

  /* ---------- Hero: okladki losowane sposrod 6 najlepszych filmow ----------
     Przy kazdym wejsciu (i odswiezeniu) losujemy 3 z 6 najczesciej ogladanych. Potem sie nie zmieniaja.
     Klikniecie w okladke otwiera ten film w odtwarzaczu (albo na TikToku, zaleznie od videoMode); lista do przewijania
     zaczyna sie od tej szostki. Jesli filmow jest mniej niz 3, zostaja okladki wpisane na stale w index.html. */
  (function heroCovers() {
    const visual = $(".hero-visual");
    const shots = document.querySelectorAll(".hero-visual .shot");
    if (!visual || shots.length !== 3) return;
    const best = allVideos.slice().sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 6);
    if (best.length < 3) return;
    const pick = best.slice().sort(() => Math.random() - 0.5).slice(0, 3);
    shots.forEach((shot, i) => {
      const v = pick[i];
      const img = shot.querySelector("img");
      if (img) {
        const original = img.getAttribute("src"); // okladka wpisana w index.html: zostaje, gdyby zadna inna sie nie wczytala
        setCover(img, v, () => { img.referrerPolicy = ""; img.src = original; });
      }
      shot.setAttribute("role", "button");
      shot.setAttribute("tabindex", "0");
      shot.setAttribute("aria-label", "Odtwórz film: " + (v.title || "Film"));
      shot.addEventListener("click", () => openPlayer(v, best));
      shot.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openPlayer(v, best); }
      });
    });
    visual.classList.add("is-live");
    visual.removeAttribute("aria-hidden"); // teraz to przyciski, nie sama dekoracja
  })();

  /* ---------- Odtwarzacz filmu ----------
     Okno z filmem z TikToka. Filmy z sekcji, z ktorej je otwarto (i reszta), tworza liste do przewijania:
     na telefonie palcem w gore/dol jak na TikToku, na tablecie i komputerze strzalkami obok filmu albo klawiszami.
     Stuniecie filmu na telefonie to pauza/play (warstwa gestow przykrywa odtwarzacz, z wyjatkiem jego dolnego paska). */
  const dlg = $("#player");
  const stage = $("#player-stage");
  const frame = $("#player-frame");
  const dlgLink = $("#player-link");
  const shareBtn = $("#player-share");
  const shareLabel = $("#player-share-label");
  const fallback = $("#player-fallback");
  const fallbackLink = $("#player-fallback-link");
  const swipe = $("#player-swipe");
  const countEl = $("#player-count");
  const hintEl = $("#player-hint");
  const flashEl = $("#player-flash");
  const flashIcon = $("#player-flash-icon");
  const navEl = $("#player-nav");
  const prevBtn = $("#player-prev");
  const nextBtn = $("#player-next");
  const PLAYER_ORIGIN = "https://www.tiktok.com";

  /* Czysty odtwarzacz TikToka (sam film i proste sterowanie, bez opisu, muzyki i polecanych filmow) */
  const playerUrl = (id) =>
    PLAYER_ORIGIN + "/player/v1/" + encodeURIComponent(id) +
    "?autoplay=1&loop=1&rel=0&description=0&music_info=0&controls=1&progress_bar=1&play_button=1" +
    "&volume_control=1&fullscreen_button=1&timestamp=0&native_context_menu=0&closed_caption=0";
  const coverOf = (v) => v.cover || "assets/covers/" + v.id + ".webp";

  let playlist = [];
  let index = 0;
  let busy = false;      // trwa animacja przejscia
  let playing = false;   // ostatni znany stan odtwarzacza (z jego komunikatow)

  // Lista do przewijania: najpierw filmy z sekcji, z ktorej otwarto film, potem pozostale (bez powtorzen)
  const queueFor = (list) => {
    const seen = new Set();
    return [...list, ...topVideos, ...latestVideos].filter((v) => (seen.has(v.id) ? false : (seen.add(v.id), true)));
  };

  // Polecenia dla odtwarzacza TikToka (play, pause, mute, unMute)
  const command = (type) => {
    if (frame.contentWindow) frame.contentWindow.postMessage({ type, "x-tiktok-player": true }, PLAYER_ORIGIN);
  };

  function setFallback(show) {
    fallback.hidden = !show;
    stage.classList.toggle("is-fallback", show);
  }

  function updateNav() {
    const n = playlist.length;
    countEl.hidden = n < 2;
    countEl.textContent = (index + 1) + " / " + n;
    navEl.hidden = n < 2;
    prevBtn.disabled = index <= 0;
    nextBtn.disabled = index >= n - 1;
  }

  function showClip(i) {
    const v = playlist[i];
    index = i;
    playing = false;
    stage.style.backgroundImage = [coverOf(v), v.liveCover].filter(Boolean).map((u) => 'url("' + u + '")').join(", ");
    stage.classList.remove("is-ready");
    setFallback(false);
    dlgLink.href = fallbackLink.href = videoUrl(v.id);
    resetShare();
    frame.src = playerUrl(v.id);
    updateNav();
    // okladki sasiednich filmow: przejscie bez pustego tla
    [playlist[i + 1], playlist[i - 1]].forEach((n) => { if (n) new Image().src = coverOf(n); });
  }

  function openPlayer(v, list) {
    // videoMode: "tiktok" w config.js otwiera film od razu na TikToku, bez okna na stronie
    if (C.videoMode === "tiktok" || !dlg || typeof dlg.showModal !== "function") {
      window.open(videoUrl(v.id), "_blank", "noopener");
      return;
    }
    playlist = queueFor(list || [v]);
    showClip(Math.max(0, playlist.findIndex((x) => x.id === v.id)));
    dlg.showModal();
    document.documentElement.classList.add("modal-open");
    showHintOnce();
  }

  /* Kopiowanie linku do filmu. Wklejony na Discordzie itp. pokazuje okladke i tytul tego filmu, a klikniety przenosi na strone z otwartym
     filmem. Dla filmow z opublikowanej listy to adres na tej samej domenie (strona/k/NUMER/), dla swiezo dodanych adres Workera
     (/k/NUMER, gdy Worker to umie), a bez Workera zwykly adres strony z ?film=NUMER (bez osobnego podgladu). */
  const shareBase = typeof C.liveApi === "string" && workerHasPreviews ? C.liveApi.replace(/\/live\/?$/, "") : "";
  const shareUrl = (id) => {
    // film z opublikowanej listy ma swoja strone z podgladem na tej samej domenie (strona/k/NUMER/, robi ja scripts/make_share_pages.py)
    if (publishedIds.has(id)) return new URL("k/" + id + "/", location.href).href;
    // swiezo dodany film: jeszcze nie ma takiej strony, wiec adres Workera, ktory robi podglad na zywo (albo zwykly link ze ?film=)
    return shareBase ? shareBase + "/k/" + id : location.origin + location.pathname + "?film=" + id;
  };
  let shareTimer = 0;
  const toastEl = $("#player-toast");
  function resetShare() {
    clearTimeout(shareTimer);
    if (!shareBtn) return;
    shareLabel.textContent = "Kopiuj link";
    shareBtn.classList.remove("is-done");
    toastEl.classList.remove("is-on");
  }
  if (shareBtn) {
    shareBtn.addEventListener("click", async () => {
      const v = playlist[index];
      if (!v) return;
      const done = await copyText(shareUrl(v.id));
      shareLabel.textContent = done ? "Skopiowano" : "Nie udało się";
      shareBtn.classList.toggle("is-done", done);
      toastEl.textContent = done ? "Link skopiowany" : "Nie udało się skopiować";
      toastEl.classList.add("is-on");
      clearTimeout(shareTimer);
      shareTimer = setTimeout(resetShare, 2200);
    });
  }

  /* Wskazowka "Przesun w gore": raz na przegladarke, tylko na dotyku, tylko gdy jest co przewijac */
  let hintSeen = false;
  const hideHint = () => hintEl.classList.remove("is-on");
  function showHintOnce() {
    if (hintSeen || playlist.length < 2 || !window.matchMedia("(hover: none) and (pointer: coarse)").matches) return;
    hintSeen = true;
    try { if (localStorage.getItem("swipe-hint")) return; localStorage.setItem("swipe-hint", "1"); } catch (_) { return; }
    hintEl.classList.add("is-on");
    setTimeout(hideHint, 3400);
  }

  // Film ogladany po przewinieciu tez trafia do statystyk (pierwszy liczy sie z klikniecia w karte)
  function countView(v) {
    const gc = window.goatcounter;
    if (gc && typeof gc.count === "function") gc.count({ path: "film/" + v.id, title: "Film: " + (v.title || v.id), event: true });
  }

  /* Przejscie do kolejnego/poprzedniego filmu: obecny odjezdza, nowy wjezdza z przeciwnej strony.
     dir: +1 nastepny, -1 poprzedni. fromY: gdzie palec zostawil scene (przy przeciaganiu). */
  function go(dir, fromY = 0) {
    const to = index + dir;
    if (busy || to < 0 || to >= playlist.length) return false;
    busy = true;
    hideHint();
    const swap = () => { stage.style.transform = ""; showClip(to); countView(playlist[to]); };
    if (typeof stage.animate !== "function") { swap(); busy = false; return true; }
    stage.animate(
      [{ transform: "translateY(" + fromY + "px)", opacity: 1 }, { transform: "translateY(" + (-dir * 90) + "px)", opacity: 0 }],
      { duration: 170, easing: "ease-in", fill: "forwards" }
    ).finished
      .then(() => {
        swap();
        stage.getAnimations().forEach((a) => a.cancel());
        return stage.animate(
          [{ transform: "translateY(" + (dir * 90) + "px)", opacity: 0 }, { transform: "none", opacity: 1 }],
          { duration: 300, easing: "cubic-bezier(.16, 1, .3, 1)" }
        ).finished;
      })
      .catch(() => { /* animacje anulowane, np. przy zamknieciu okna */ })
      .finally(() => { stage.getAnimations().forEach((a) => a.cancel()); stage.style.transform = ""; busy = false; });
    return true;
  }

  // Wrocenie sceny na miejsce, gdy gest byl za krotki albo nie ma dokad przewijac
  function snapBack(fromY) {
    if (typeof stage.animate === "function" && fromY) {
      stage.style.transform = "";
      stage.animate([{ transform: "translateY(" + fromY + "px)" }, { transform: "none" }], { duration: 240, easing: "cubic-bezier(.16, 1, .3, 1)" });
    } else {
      stage.style.transform = "";
    }
  }

  // Blysk ikony pauzy/play po stuknieciu
  function flash(name) {
    flashIcon.setAttribute("href", "#i-" + name);
    flashEl.classList.remove("is-on");
    void flashEl.offsetWidth; // ponowne uruchomienie animacji
    flashEl.classList.add("is-on");
  }

  if (dlg) {
    $("#player-close").addEventListener("click", () => dlg.close());
    dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); });
    dlg.addEventListener("close", () => {
      document.documentElement.classList.remove("modal-open");
      frame.removeAttribute("src"); // zatrzymuje odtwarzanie
      stage.classList.remove("is-ready");
      stage.getAnimations && stage.getAnimations().forEach((a) => a.cancel());
      stage.style.transform = "";
      busy = false;
      hideHint();
    });
    frame.addEventListener("load", () => stage.classList.add("is-ready"));

    prevBtn.addEventListener("click", () => go(-1));
    nextBtn.addEventListener("click", () => go(1));
    dlg.addEventListener("keydown", (e) => {
      const next = e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "j";
      const prev = e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "k";
      if (!next && !prev) return;
      e.preventDefault();
      go(next ? 1 : -1);
    });

    /* Gesty palcem: przeciaganie sceny, po puszczeniu przejscie do innego filmu albo powrot.
       Krotkie stuniecie (bez ruchu) to pauza/play. Na krancach listy scena "gumowo" wraca. */
    let startY = 0, startT = 0, dy = 0, dragging = false, moved = false, swallowClickUntil = 0;
    const atEnd = (d) => (d < 0 && index >= playlist.length - 1) || (d > 0 && index <= 0);
    const shown = () => (atEnd(dy) ? dy * 0.25 : dy);

    swipe.addEventListener("pointerdown", (e) => {
      if (busy || !e.isPrimary) return;
      dragging = true; moved = false; dy = 0;
      startY = e.clientY; startT = e.timeStamp;
      try { swipe.setPointerCapture(e.pointerId); } catch (_) { /* brak przechwytywania: gest dziala i tak */ }
    });
    swipe.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      dy = e.clientY - startY;
      if (!moved && Math.abs(dy) > 8) { moved = true; hideHint(); }
      if (moved) stage.style.transform = "translateY(" + shown() + "px)";
    });
    const finish = (e) => {
      if (!dragging) return;
      dragging = false;
      const dt = Math.max(e.timeStamp - startT, 1); // czas zdarzen, nie obslugi: odporne na chwilowe zacinanie strony
      const speed = dy / dt; // px/ms, ujemna = w gore
      const from = shown();
      if (!moved && e.type === "pointerup" && dt < 600) {
        playing = !playing; // od razu, prawdziwy stan poprawi komunikat odtwarzacza
        command(playing ? "play" : "pause");
        flash(playing ? "play" : "pause");
        return;
      }
      swallowClickUntil = performance.now() + 350;
      // dluzsze przeciagniecie albo krotkie, ale szybkie machniecie (ok. 0,3 px/ms i wiecej)
      const forward = dy < -60 || (dy < -24 && speed < -0.3);
      const back = dy > 60 || (dy > 24 && speed > 0.3);
      if (e.type === "pointerup" && (forward || back) && go(forward ? 1 : -1, from)) return;
      snapBack(from);
    };
    swipe.addEventListener("pointerup", finish);
    swipe.addEventListener("pointercancel", finish);
    // po przesunieciu przegladarka moze wygenerowac "click": nie ma on zamknac okna
    swipe.addEventListener("click", (e) => { if (performance.now() < swallowClickUntil) { e.stopPropagation(); e.preventDefault(); } }, true);

    // Odtwarzacz TikToka wysyla komunikaty do strony (start, stan, blad).
    // Autoodtwarzanie zawsze startuje z wyciszeniem, wiec zaraz po starcie wlaczamy dzwiek: przegladarka
    // pozwala na to, bo uzytkownik przed chwila kliknal w karte filmu albo przesunal palcem. Gdyby jednak
    // zablokowala dzwiek (film sie zatrzymuje, zanim ruszy), wyciszamy i wznawiamy, zeby film i tak sie odtwarzal.
    let started = false;
    window.addEventListener("message", (e) => {
      if (e.origin !== PLAYER_ORIGIN || !dlg.open) return;
      let d = e.data;
      if (typeof d === "string") { try { d = JSON.parse(d); } catch (_) { return; } }
      if (!d || !d["x-tiktok-player"]) return;
      if (d.type === "onPlayerError") setFallback(true);
      if (d.type === "onPlayerReady") { started = false; command("unMute"); }
      if (d.type === "onStateChange") {
        if (d.value === 1) { started = true; playing = true; }
        else if (d.value === 2) {
          playing = false;
          if (!started) { command("mute"); command("play"); started = true; }
        }
      }
    });
  }

  /* ---------- Blok na dole: strona streamera (z config.js, bez adresu = ukryty) ---------- */
  (function setupPartner() {
    const section = $("#tsxnine");
    if (!section) return;
    const p = C.partner || {};
    if (!p.url) { section.hidden = true; return; }
    $("#partner-link").setAttribute("href", p.url);
    if (p.label) $("#partner-label").textContent = p.label;
    if (p.name) $("#partner-name").textContent = p.name;
    const note = $("#partner-note");
    if (typeof p.note === "string") { note.textContent = p.note; note.hidden = !p.note; }
  })();

  /* ---------- Blok tsxnine.pl: swiatlo na ramce ze stala predkoscia ----------
     Dwa zielone swiatla (po przeciwnych stronach) jada po ramce ze stala predkoscia i stala dlugoscia, takze po
     zaokraglonych rogach. To przerywana linia SVG wzdluz krawedzi bloku: kazde swiatlo to kilka nalozonych odcinkow
     roznej dlugosci, wiec jest najjasniejsze w srodku i gasnie ku koncom. Widac z niej tylko 2 px (maska .partner-ring
     w CSS), a poswiate robi filtr na .partner-fx. Przeliczane przy zmianie rozmiaru bloku.
     Bez JS zostaje obracajacy sie pasek z CSS (.partner-beam). */
  (function partnerTrail() {
    const link = $("#partner-link");
    const ring = $(".partner-ring");
    if (!link || !ring || typeof Element.prototype.animate !== "function") return;
    const LAP_MS = 4000;   // jedno okrazenie kazdego swiatla
    const LIGHT = 0.15;    // dlugosc swiatla jako czesc obwodu (dalej ograniczona do 150-380 px)
    const LAYERS = 12;     // ile nalozonych odcinkow tworzy jedno swiatlo (wiecej = gladsze przejscie)
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("class", "partner-trail");
    const g = document.createElementNS(NS, "g");
    const rects = [];
    for (let i = 0; i < LAYERS; i++) {
      const r = document.createElementNS(NS, "rect"); // odcinki od najdluzszego do najkrotszego, kazdy lekko przezroczysty
      r.setAttribute("stroke-opacity", ".2");
      rects.push(r); g.append(r);
    }
    svg.append(g);
    let anim = null, w = 0, h = 0;

    function update() {
      const nw = link.clientWidth, nh = link.clientHeight;
      if (!nw || !nh || (Math.abs(nw - w) < 1 && Math.abs(nh - h) < 1)) return;
      w = nw; h = nh;
      const rad = Math.min(parseFloat(getComputedStyle(link).borderTopLeftRadius) || 0, w / 2, h / 2);
      const per = 2 * (w - 2 * rad) + 2 * (h - 2 * rad) + 2 * Math.PI * rad;
      const half = per / 2; // dwa swiatla na obwodzie, co pol okrazenia
      const len = Math.max(150, Math.min(380, per * LIGHT));
      rects.forEach((r, i) => {
        const l = len * (1 - i / LAYERS);
        const gap = (len - l) / 2; // odcinki wysrodkowane wzgledem siebie
        r.setAttribute("width", w); r.setAttribute("height", h); r.setAttribute("rx", rad);
        r.setAttribute("stroke-dasharray", "0 " + gap.toFixed(2) + " " + l.toFixed(2) + " " + (half - gap - l).toFixed(2));
      });
      const kf = [{ strokeDashoffset: "0px" }, { strokeDashoffset: -half.toFixed(2) + "px" }];
      if (anim) { anim.effect.setKeyframes(kf); return; }
      anim = g.animate(kf, { duration: LAP_MS / 2, iterations: Infinity });
      const beam = $(".partner-beam");
      if (beam) beam.remove();
      ring.append(svg);
    }
    update();
    if ("ResizeObserver" in window) new ResizeObserver(update).observe(link);
    else window.addEventListener("resize", update);
  })();

  /* ---------- Stopka ---------- */
  (function buildFooter() {
    const list = $("#footer-links");
    const year = $("#year");
    if (year) year.textContent = new Date().getFullYear();

    const updated = $("#updated");
    if (updated && D.updated) {
      const [y, m, d] = D.updated.split("-");
      updated.textContent = "Statystyki z dnia " + d + "." + m + "." + y + ".";
    }
    if (!list) return;

    const add = (href, label, iconName) => {
      const a = el("a", { href }, [iconName ? icon(iconName) : null, document.createTextNode(label)]);
      if (isExternal(href)) { a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener"); }
      list.append(el("li", {}, [a]));
    };
    if (C.tiktok && C.tiktok.url) add(C.tiktok.url, "TikTok", "tiktok");
    if (C.instagram && C.instagram.url) add(C.instagram.url, "Instagram", "instagram");
    if (C.youtube && C.youtube.url) add(C.youtube.url, "YouTube", "youtube");
    if (discord.invite) add(discord.invite, "Discord", "discord");
    if (C.email) add("mailto:" + C.email, C.email, "envelope-simple");
    (C.extraLinks || []).forEach((l) => add(l.url, l.label, null));
  })();

  /* ---------- Plynne przewijanie: menu, przyciski ze strzalka i logo (na gore) ----------
     Wlasna animacja (rAF), wiec dziala takze przy wlaczonym w systemie "ogranicz ruch", gdy natywne przewijanie
     bywa wylaczone i strona tylko "przeskakuje". Konczy sie, gdy uzytkownik sam zacznie przewijac (kolko, dotyk,
     klawisze). Laduje pod naglowkiem sekcji, a "#top" (logo) oznacza sam poczatek strony. */
  (function smoothAnchors() {
    const root = document.documentElement;
    let raf = 0;
    const stop = () => { if (raf) { cancelAnimationFrame(raf); raf = 0; root.style.scrollBehavior = ""; } };
    ["wheel", "touchstart", "mousedown", "keydown"].forEach((t) => window.addEventListener(t, stop, { passive: true }));
    const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2); // start i hamowanie

    function scrollToY(y) {
      stop();
      const from = window.scrollY;
      const to = Math.max(0, Math.min(y, root.scrollHeight - window.innerHeight));
      const dist = to - from;
      if (Math.abs(dist) < 2) return;
      const dur = Math.min(1100, Math.max(450, 380 + Math.abs(dist) * 0.22)); // dalej = dluzej, ale bez przesady
      const t0 = performance.now();
      root.style.scrollBehavior = "auto"; // wylacza CSS-owe wygladzanie, zeby nie nakladalo sie na klatki animacji
      const step = (now) => {
        const t = Math.max(0, Math.min(1, (now - t0) / dur));
        window.scrollTo(0, from + dist * ease(t));
        if (t < 1) raf = requestAnimationFrame(step);
        else { raf = 0; root.style.scrollBehavior = ""; }
      };
      raf = requestAnimationFrame(step);
    }

    document.addEventListener("click", (e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || a.classList.contains("skip") || a.target === "_blank") return;
      const id = decodeURIComponent(a.getAttribute("href").slice(1));
      if (!id) return;
      let y = 0;
      if (id !== "top") {
        const el = document.getElementById(id);
        if (!el) return;
        const headerH = parseFloat(getComputedStyle(root).getPropertyValue("--header-h")) || 64;
        // Sekcje maja duzy odstep u gory: ladujemy na ich tresci, nie na pustym miejscu. Mniejsze elementy (np. kafelek Discorda) maja wlasny,
        // wewnetrzny odstep, wiec tam ladujemy na samej gorze elementu. Elementy wjezdzajace przy przewijaniu sa jeszcze przesuniete w dol
        // (translate), wiec odejmujemy to przesuniecie: liczymy miejsce, w ktorym element bedzie po skonczeniu wjazdu.
        const cs = getComputedStyle(el);
        const slide = cs.translate && cs.translate !== "none" ? parseFloat(cs.translate.split(" ")[1]) || 0 : 0;
        const pad = el.tagName === "SECTION" ? parseFloat(cs.paddingTop) || 0 : 0;
        y = el.getBoundingClientRect().top - slide + window.scrollY + pad - headerH - 20;
      }
      e.preventDefault();
      scrollToY(y);
      try { history.replaceState(null, "", id === "top" ? location.pathname + location.search : "#" + id); } catch (_) { /* np. strona otwarta z pliku */ }
    });
  })();

  /* ---------- Karuzela filmow na telefonie w stylu "coverflow" ----------
     Dla kazdej karty liczymy odleglosc od srodka karuzeli (p: 0 = w srodku, +-1 = jedna karta obok) i zapisujemy
     zmienne CSS (--p, --s, --o). Reszte (skala, przygaszenie, przesuniecie okladki) robi CSS. Tylko wasne ekrany. */
  (function coverflow() {
    const strip = $("#track");
    if (!strip) return;
    const mq = window.matchMedia("(max-width: 819px)");
    const cards = () => [...strip.querySelectorAll(".vcard")];
    let queued = false;
    function update() {
      queued = false;
      if (!mq.matches) return;
      const tr = strip.getBoundingClientRect();
      const mid = tr.left + tr.width / 2;
      cards().forEach((c) => {
        const r = c.getBoundingClientRect();
        const p = Math.max(-1.6, Math.min(1.6, (r.left + r.width / 2 - mid) / r.width));
        const d = Math.min(1, Math.abs(p));
        c.style.setProperty("--p", p.toFixed(3));
        c.style.setProperty("--s", (1 - 0.13 * d).toFixed(3));
        c.style.setProperty("--o", (1 - 0.45 * d).toFixed(3));
      });
    }
    const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
    function apply() {
      if (mq.matches) { strip.setAttribute("data-flow", ""); queue(); return; }
      strip.removeAttribute("data-flow");
      cards().forEach((c) => ["--p", "--s", "--o"].forEach((k) => c.style.removeProperty(k)));
    }
    strip.addEventListener("scroll", queue, { passive: true });
    window.addEventListener("resize", queue);
    if (mq.addEventListener) mq.addEventListener("change", apply); else if (mq.addListener) mq.addListener(apply);
    apply();
  })();

  /* ---------- Ruch: naglowek, wjazd sekcji, licznik ---------- */
  const header = $(".site-header");
  const sentinel = $("#sentinel");
  if ("IntersectionObserver" in window && header && sentinel) {
    new IntersectionObserver(([e]) => header.classList.toggle("is-stuck", !e.isIntersecting)).observe(sentinel);
  }

  /* Tylko mysz: glebia w hero i podswietlenie kafelkow pod kursorem.
     Zapisujemy tylko zmienne CSS, a ruch robi CSS (transform), wiec nie ma przeliczania ukladu.
     Glebia (paralaksa) jest pomijana u osob z "ogranicz ruch" w systemie, reszta dziala u wszystkich. */
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    const hero = $(".hero");
    const visual = $(".hero-visual");
    if (!reduceMotion && hero && visual) {
      let px = 0, py = 0, frame = 0;
      const apply = () => {
        frame = 0;
        visual.style.setProperty("--px", px.toFixed(3));
        visual.style.setProperty("--py", py.toFixed(3));
      };
      const queue = () => { if (!frame) frame = requestAnimationFrame(apply); };
      hero.addEventListener("pointermove", (e) => {
        const r = hero.getBoundingClientRect();
        px = (e.clientX - r.left) / r.width - 0.5;
        py = (e.clientY - r.top) / r.height - 0.5;
        queue();
      });
      hero.addEventListener("pointerleave", () => { px = 0; py = 0; queue(); });
    }

    const bento = $(".bento");
    if (bento) {
      bento.addEventListener("pointermove", (e) => {
        const tile = e.target.closest(".tile");
        if (!tile) return;
        const r = tile.getBoundingClientRect();
        tile.style.setProperty("--mx", e.clientX - r.left + "px");
        tile.style.setProperty("--my", e.clientY - r.top + "px");
      });
    }
  }

  const revealables = document.querySelectorAll("[data-reveal]");
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver((entries, obs) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return;
        e.target.classList.add("in");
        obs.unobserve(e.target);
        if (e.target.id === "milestone" && milestoneReveal) milestoneReveal();
        if (e.target === statsEl) {
          // liczby wskakuja jedna po drugiej: najpierw zero, potem odliczanie z opoznieniem
          e.target.querySelectorAll(".num").forEach((n, i) => {
            n.textContent = "0";
            setTimeout(() => countUp(n), 250 + i * 160);
          });
        }
      });
    }, { threshold: 0.15, rootMargin: "0px 0px -6% 0px" });
    revealables.forEach((n) => io.observe(n));
  } else {
    revealables.forEach((n) => n.classList.add("in"));
  }

  /* ---------- Statystyki odwiedzin: GoatCounter (anonimowe, bez ciasteczek) ----------
     Wlaczane kodem z config.js albo z panelu admina. Skrypt liczy wejscia, a kliknieciami sterujemy
     atrybutami data-goatcounter-click, ktore tu dopisujemy (nazwy widac potem w panelu GoatCounter). */
  (function analytics() {
    const code = C.analytics && C.analytics.goatcounter;
    if (typeof code !== "string" || !/^[a-z0-9-]{2,40}$/.test(code)) return;

    const mark = (sel, name, title) => document.querySelectorAll(sel).forEach((n) => {
      n.setAttribute("data-goatcounter-click", "klik/" + name);
      n.setAttribute("data-goatcounter-title", title);
    });
    mark(".header-socials [data-link=tiktok]", "tiktok-naglowek", "TikTok (nagłówek)");
    mark(".header-socials [data-link=instagram]", "instagram-naglowek", "Instagram (nagłówek)");
    mark(".header-socials [data-link=youtube]", "youtube-naglowek", "YouTube (nagłówek)");
    mark(".header-socials [data-link=discord]", "discord-naglowek", "Discord (nagłówek)");
    mark(".hero-cta [data-link=tiktok]", "tiktok-hero", "TikTok (przycisk na górze)");
    mark("#milestone-cta", "tiktok-pasek-progu", "TikTok (pasek do progu)");
    mark(".tile-tiktok", "tiktok-kafelek", "TikTok (kafelek)");
    mark(".tile-ig", "instagram-kafelek", "Instagram (kafelek)");
    mark(".tile-yt", "youtube-kafelek", "YouTube (kafelek)");
    mark("#discord-copy, #discord.is-copy", "discord-kopiuj-nick", "Discord (skopiowanie nicku)");
    mark("#discord-hit", "discord-zaproszenie", "Discord (zaproszenie na serwer)");
    mark("#partner-link", "partner", "Strona streamera (blok na dole)");
    mark("#contact-copy", "kontakt-kopiuj-nick", "Kontakt: skopiowanie nicku Discord");
    mark("#nav-contact", "menu-kontakt", "Menu: Kontakt");
    mark("#weekly-play, #weekly-media .vcard-media", "klip-tygodnia-odtworz", "Klip tygodnia: odtworzenie");
    mark("#weekly-tiktok", "klip-tygodnia-tiktok", "Klip tygodnia: TikTok");
    mark(".wpast", "klip-tygodnia-archiwum", "Klip tygodnia: poprzednie tygodnie");
    mark(".vcard-more", "tiktok-wszystkie-filmy", "TikTok (Wszystkie filmy)");
    mark("#player-link, #player-fallback-link", "film-otworz-tiktok", "Film otwarty na TikToku");
    mark("#player-share", "film-kopiuj-link", "Film: skopiowanie linku");
    mark("#player-follow", "tiktok-odtwarzacz", "TikTok (Obserwuj w odtwarzaczu)");
    document.querySelectorAll("#footer-links a").forEach((a) => {
      const slug = a.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "link";
      a.setAttribute("data-goatcounter-click", "klik/stopka-" + slug);
      a.setAttribute("data-goatcounter-title", "Stopka: " + a.textContent.trim());
    });
    document.querySelectorAll(".vcard-media").forEach((b) => {
      b.setAttribute("data-goatcounter-click", "film/" + b.dataset.id);
      b.setAttribute("data-goatcounter-title", "Film: " + (b.dataset.title || b.dataset.id));
    });

    // Konkretna wersja skryptu z suma kontrolna (SRI, wartosc z https://www.goatcounter.com/help/countjs-versions): gdyby ktos podmienil
    // plik na serwerze GoatCountera, przegladarka go nie uruchomi (przestana liczyc sie tylko statystyki, strona dziala dalej).
    const s = document.createElement("script");
    s.async = true;
    s.crossOrigin = "anonymous";
    s.integrity = "sha384-atnOLvQb9t+jTSipvd75X2yginT4PjVbqDdlJAmxMm+wYElFmeR6EmLP5bYeoRVQ";
    s.src = "https://gc.zgo.at/count.v5.js";
    s.dataset.goatcounter = "https://" + code + ".goatcounter.com/count";
    document.head.append(s);

  })();

  // Skrypt doszedl do konca: mozna zostawic ukrywanie sekcji przed animacja wjazdu (patrz index.html)
  /* Link do filmu: adres strony z ?film=NUMER (tak przenosi podglad z Workera) od razu otwiera ten film w odtwarzaczu.
     Czeka na koniec ekranu wczytywania, zeby okno nie pojawilo sie nad nim. Filmy ukryte w panelu admina sie nie otwieraja.
     W trybie videoMode "tiktok" przenosi od razu na TikToka. */
  (function openFromLink() {
    let id = "";
    try { id = new URLSearchParams(location.search).get("film") || ""; } catch (_) { return; }
    if (!/^\d{15,25}$/.test(id) || (C.hidden || []).includes(id)) return;
    if (C.videoMode === "tiktok") { location.replace(videoUrl(id)); return; }
    const known = pool.get(id);
    const v = known || { id, title: "Film" };
    const list = allVideos.slice().sort(newestFirst);
    if (!known) list.unshift(v);
    const open = () => {
      openPlayer(v, list);
      // po zamknieciu odtwarzacza adres wraca do zwyklego (bez ?film=), zeby odswiezenie nie otwieralo filmu ponownie
      dlg.addEventListener("close", () => { try { history.replaceState(null, "", location.pathname + location.hash); } catch (_) { /* nic */ } }, { once: true });
    };
    const root = document.documentElement;
    if (!root.classList.contains("intro-on")) { open(); return; }
    const mo = new MutationObserver(() => {
      if (root.classList.contains("intro-on")) return;
      mo.disconnect();
      open();
    });
    mo.observe(root, { attributes: true, attributeFilter: ["class"] });
  })();

  window.__app = true;
})();
