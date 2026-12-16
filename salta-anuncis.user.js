// ==UserScript==
// @name         Salta anuncis (YouTube)
// @namespace    https://github.com/dudutorne/salta-anuncis
// @version      3.1.0
// @description  Salta els anuncis de YouTube i les promocions dins dels vídeos (SponsorBlock i capítols).
// @match        *://*.youtube.com/*
// @run-at       document-idle
// @noframes
// @grant        none
// @updateURL    https://raw.githubusercontent.com/dudutorne/salta-anuncis/main/salta-anuncis.user.js
// @downloadURL  https://raw.githubusercontent.com/dudutorne/salta-anuncis/main/salta-anuncis.user.js
// ==/UserScript==

// Per publicar canvis: edita aquest fitxer a GitHub i PUJA el número de @version (p. ex. 3.0.1).
// Tampermonkey ho detecta i s'actualitza sol a Chrome i a Edge.

(function () {
'use strict';

const INTERVAL_MS = 200;

// ---------- configuració ----------
const cfg = {
  "velocitat": 16,
  "saltaAlFinalAnunci": true,
  "classesAnunciPlayer": [
    "ad-showing",
    "ad-interrupting"
  ],
  "indicadorsAnunci": [
    ".ytp-ad-player-overlay",
    ".ytp-ad-player-overlay-layout",
    ".ytp-ad-preview-container",
    ".ytp-ad-duration-remaining",
    ".ytp-ad-simple-ad-badge",
    ".ytp-ad-badge"
  ],
  "botonsOmetre": [
    ".ytp-skip-ad-button",
    ".ytp-ad-skip-button",
    ".ytp-ad-skip-button-modern",
    ".ytp-ad-skip-button-container button",
    "button[id^='skip-button']",
    "button[class*='skip-ad']",
    "button[class*='ad-skip']",
    ".ytp-skip-ad button",
    "[class*='skip-ad'] button",
    ".html5-video-player button[aria-label*='Skip ad' i]",
    ".html5-video-player button[aria-label*='Omet' i]",
    ".html5-video-player button[aria-label*='Omitir' i]",
    ".html5-video-player button[aria-label*='Saltar' i]"
  ],
  "botonsTancarBanner": [
    ".ytp-ad-overlay-close-button"
  ],
  "saltaPromocions": true,
  "sponsorBlock": true,
  "categoriesSponsorBlock": [
    "sponsor",
    "selfpromo"
  ],
  "paraulesCapitolPromocio": [
    "sponsor",
    "patrocin",
    "publicitat",
    "publicidad",
    "publi ",
    "anunci",
    "promocio",
    "promocion",
    "promo",
    "advert",
    "ad read"
  ],
  "selectorItemsCapitols": "ytd-macro-markers-list-item-renderer",
  "selectorTitolItemCapitol": "h4",
  "selectorTempsItemCapitol": "#time",
  "selectorBarraCapitols": ".ytp-chapters-container .ytp-chapter-hover-container",
  "selectorTitolCapitolActual": ".ytp-chapter-title-content"
};

// ---------- utilitats ----------
function visible(el) {
  if (!el || !el.isConnected) return false;
  if (typeof el.checkVisibility === 'function') {
    return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
  }
  const st = getComputedStyle(el);
  return el.getClientRects().length > 0 && st.visibility !== 'hidden' && st.display !== 'none' && st.opacity !== '0';
}
function primer(selectors, arrel = document) {
  for (const s of selectors || []) {
    try { const el = arrel.querySelector(s); if (visible(el)) return el; } catch (_) {}
  }
  return null;
}
// Clica de diverses maneres. Cada intent va per separat: si un falla, els altres continuen.
function clicaFort(el) {
  try { el.click(); } catch (_) {}
  let r = null;
  try { r = el.getBoundingClientRect(); } catch (_) {}
  const opts = { bubbles: true, cancelable: true, composed: true, button: 0,
                 clientX: r ? r.x + r.width / 2 : 0, clientY: r ? r.y + r.height / 2 : 0 };
  for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
    try {
      const Ev = t.startsWith('pointer') && typeof PointerEvent === 'function' ? PointerEvent : MouseEvent;
      el.dispatchEvent(new Ev(t, opts));
    } catch (_) {}
  }
  // si el botó té un element de dins (el text), també hi cliquem
  try { const fill = el.querySelector('span, div'); if (fill) fill.click(); } catch (_) {}
}
function segons(txt) {
  const p = (txt || '').trim().split(':').map(Number);
  if (!p.length || p.some(isNaN)) return null;
  return p.reduce((acc, n) => acc * 60 + n, 0);
}
function idVideo() {
  const u = new URL(location.href);
  if (u.pathname === '/watch') return u.searchParams.get('v');
  const m = u.pathname.match(/^\/(shorts|live)\/([\w-]{11})/);
  return m ? m[2] : null;
}

// ---------- avís petit sobre el vídeo ----------
function avis(player, text, desfes) {
  let el = player.querySelector('.salta-anuncis-avis');
  if (!el) {
    el = document.createElement('div');
    el.className = 'salta-anuncis-avis';
    el.style.cssText = 'position:absolute;left:12px;bottom:64px;z-index:9999;background:rgba(0,0,0,.8);color:#fff;' +
      'font:500 14px/1.3 Roboto,Arial,sans-serif;padding:8px 12px;border-radius:8px;display:flex;gap:12px;align-items:center;';
    player.appendChild(el);
  }
  el.replaceChildren();
  const span = document.createElement('span');
  span.textContent = text;
  el.appendChild(span);
  if (desfes) {
    const b = document.createElement('button');
    b.textContent = 'Desfés';
    b.style.cssText = 'background:#fff;color:#000;border:0;border-radius:4px;padding:3px 8px;cursor:pointer;font:inherit;';
    b.onclick = e => { e.stopPropagation(); desfes(); el.remove(); };
    el.appendChild(b);
  }
  clearTimeout(el._t);
  el._t = setTimeout(() => el.remove(), 5000);
}

// ---------- 1) anuncis ----------
// YouTube no fa cas dels clics fets per un script al botó «Omet». En canvi, el reproductor té una funció
// interna (onAdUxClicked) que fa el mateix que el clic, però cal saber l'identificador de l'anunci (layoutId).
// Els recollim de les dades que YouTube es baixa i, quan surt «Omet», els provem tots: només reacciona el bo.
const idsAnunci = new Set();
function recullIds(text) {
  if (!text || text.indexOf('layoutId') < 0) return;
  const re = /"layoutId"\s*:\s*"([^"]{4,200})"/g; let m;
  while ((m = re.exec(text))) { idsAnunci.delete(m[1]); idsAnunci.add(m[1]); }
  while (idsAnunci.size > 150) idsAnunci.delete(idsAnunci.values().next().value);
}
const esDadesYT = u => /\/youtubei\/v1\/|get_midroll|\/api\/stats\/ads/.test(String(u || ''));
try {
  const fetchOrig = window.fetch;
  window.fetch = function (rec) {
    const p = fetchOrig.apply(this, arguments);
    try {
      const url = typeof rec === 'string' ? rec : rec && rec.url;
      if (esDadesYT(url)) p.then(r => r.clone().text().then(recullIds)).catch(() => {});
    } catch (_) {}
    return p;
  };
} catch (_) {}
try {
  const openOrig = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) {
    try { if (esDadesYT(url)) this.addEventListener('load', () => { try { if (this.responseType === '' || this.responseType === 'text') recullIds(this.responseText); } catch (_) {} }); } catch (_) {}
    return openOrig.apply(this, arguments);
  };
} catch (_) {}
let darrerRepas = 0;
function repassaDadesPlayer(player) {
  if (Date.now() - darrerRepas < 1000) return;
  darrerRepas = Date.now();
  try { recullIds(JSON.stringify(player.getPlayerResponse && player.getPlayerResponse())); } catch (_) {}
  try { if (window.ytInitialPlayerResponse) recullIds(JSON.stringify(window.ytInitialPlayerResponse)); } catch (_) {}
}
function ometInternament(player) {
  if (typeof player.onAdUxClicked !== 'function') return;
  repassaDadesPlayer(player);
  for (const id of [...idsAnunci].reverse()) { try { player.onAdUxClicked('skip-button', id); } catch (_) {} }
}
const estatAnunci = new WeakMap(); // video -> { rate, muted, src, salt, play, clic }

function gestionaAnunci(player, video) {
  const perClasse = (cfg.classesAnunciPlayer || []).some(c => player.classList.contains(c));
  const hiHaAnunci = perClasse || !!primer(cfg.indicadorsAnunci, player);

  if (hiHaAnunci) {
    const vel = Number(cfg.velocitat) || 16;
    let e = estatAnunci.get(video);
    if (!e) {
      e = { rate: video.playbackRate === vel ? 1 : video.playbackRate, muted: video.muted };
      estatAnunci.set(video, e);
    }
    // cada anunci nou (també quan n'hi ha dos seguits) es tracta una sola vegada
    if (e.src !== video.currentSrc) { e.src = video.currentSrc; e.salt = 0; e.play = false; e.clic = 0; }
    if (!video.muted) video.muted = true;
    if (video.playbackRate !== vel) { try { video.playbackRate = vel; } catch (_) { video.playbackRate = 16; } }
    // saltar al final de l'anunci: com a molt un cop per segon (no cada 0,2 s, que fa encallar el vídeo
    // quan comença) i només mentre és el mateix anunci i n'estem segurs
    if (cfg.saltaAlFinalAnunci && perClasse && video.readyState >= 1 && Date.now() - (e.salt || 0) > 1000 &&
        isFinite(video.duration) && video.duration > 0 && video.duration <= 180 && video.currentTime < video.duration - 0.5) {
      e.salt = Date.now();
      try { video.currentTime = video.duration - 0.1; } catch (_) {}
    }
    if (video.paused && !e.play) { e.play = true; video.play().catch(() => {}); }
    const boto = primer(cfg.botonsOmetre, player) || primer(cfg.botonsOmetre, document);
    if (boto && Date.now() - (e.clic || 0) > 500) { e.clic = Date.now(); ometInternament(player); clicaFort(boto); }
    else if (e.clic === 0) repassaDadesPlayer(player);
    return true;
  }
  const guardat = estatAnunci.get(video);
  if (guardat) {
    video.playbackRate = guardat.rate;
    video.muted = guardat.muted;
    estatAnunci.delete(video);
  }
  const banner = primer(cfg.botonsTancarBanner, player);
  if (banner) clicaFort(banner);
  return false;
}

// ---------- 2) promocions dins del vídeo ----------
let videoActual = null;
let segmentsSB = [];          // de SponsorBlock: [{start, end, font}]
let segmentsCapitols = [];    // dels capítols
let jaSaltats = new Set();    // perquè si tires enrere no et torni a saltar
let darrerEscaneigCapitols = 0;

async function carregaSponsorBlock(id) {
  segmentsSB = [];
  if (!cfg.sponsorBlock) return;
  try {
    // Per privacitat només s'envia el començament del hash del vídeo, no l'identificador
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id));
    const hex = [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
    const cats = encodeURIComponent(JSON.stringify(cfg.categoriesSponsorBlock || ['sponsor']));
    const url = `https://sponsor.ajay.app/api/skipSegments/${hex.slice(0, 4)}?categories=${cats}`;
    const ctl = new AbortController();
    const temps = setTimeout(() => ctl.abort(), 8000);
    let dades = [];
    try { const r = await fetch(url, { signal: ctl.signal, credentials: 'omit' }); if (r.ok) dades = await r.json(); } catch (_) {}
    clearTimeout(temps);
    const meu = (dades || []).find(v => v.videoID === id);
    if (id !== videoActual || !meu) return;
    segmentsSB = meu.segments
      .filter(s => !s.actionType || s.actionType === 'skip')
      .map(s => ({ start: s.segment[0], end: s.segment[1], font: 'SponsorBlock' }));
  } catch (_) {}
}

function esPromo(titol) {
  const net = x => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const t = ' ' + net(titol) + ' ';
  return (cfg.paraulesCapitolPromocio || []).some(p => t.includes(net(p)));
}

function escanejaCapitols(video) {
  const dur = video.duration;
  if (!isFinite(dur) || dur <= 0) return;
  let capitols = [];
  // a) llista de capítols de la descripció
  try {
    const items = document.querySelectorAll(cfg.selectorItemsCapitols);
    items.forEach(it => {
      const titol = it.querySelector(cfg.selectorTitolItemCapitol)?.textContent?.trim();
      const t = segons(it.querySelector(cfg.selectorTempsItemCapitol)?.textContent);
      if (titol && t !== null) capitols.push({ titol, t });
    });
  } catch (_) {}
  // eliminar duplicats (YouTube a vegades té la llista dues vegades) i ordenar
  const vist = new Set();
  capitols = capitols.filter(c => { const k = c.t + '|' + c.titol; if (vist.has(k)) return false; vist.add(k); return true; })
                     .sort((a, b) => a.t - b.t);
  if (capitols.length) {
    segmentsCapitols = capitols
      .map((c, i) => ({ start: c.t, end: i + 1 < capitols.length ? capitols[i + 1].t : dur, titol: c.titol }))
      .filter(c => esPromo(c.titol) && c.end > c.start)
      .map(c => ({ start: c.start, end: c.end, font: 'capítol «' + c.titol + '»' }));
  }
}

// b) pla B: el títol del capítol actual al reproductor + la barra de capítols
function segmentCapitolActual(player, video) {
  const titol = primer([cfg.selectorTitolCapitolActual], player)?.textContent;
  if (!titol || !esPromo(titol)) return null;
  const barres = [...player.querySelectorAll(cfg.selectorBarraCapitols)];
  const amplades = barres.map(b => b.getBoundingClientRect().width);
  const total = amplades.reduce((a, b) => a + b, 0);
  if (!total) return null;
  let acc = 0;
  for (const w of amplades) {
    const ini = acc / total * video.duration;
    acc += w;
    const fi = acc / total * video.duration;
    if (video.currentTime >= ini - 0.5 && video.currentTime < fi) {
      return { start: ini, end: fi, font: 'capítol «' + titol.trim() + '»' };
    }
  }
  return null;
}

function gestionaPromocions(player, video) {
  if (!cfg.saltaPromocions) return;
  const id = idVideo();
  if (!id) return;
  if (id !== videoActual) {
    videoActual = id;
    segmentsSB = []; segmentsCapitols = []; jaSaltats = new Set(); darrerEscaneigCapitols = 0;
    carregaSponsorBlock(id);
  }
  if (Date.now() - darrerEscaneigCapitols > 3000) {
    darrerEscaneigCapitols = Date.now();
    escanejaCapitols(video);
  }
  const t = video.currentTime;
  let segs = [...segmentsSB, ...segmentsCapitols];
  const actual = segmentCapitolActual(player, video);
  if (actual) segs.push(actual);

  for (const s of segs) {
    const clau = Math.round(s.start) + '-' + Math.round(s.end);
    if (jaSaltats.has(clau)) continue;
    if (t >= s.start && t < s.end - 0.5) {
      jaSaltats.add(clau);
      const tornaA = t;
      video.currentTime = Math.min(s.end, video.duration - 0.1);
      avis(player, 'Promoció saltada (' + s.font + ')', () => { video.currentTime = tornaA; });
      break;
    }
  }
}

// ---------- bucle principal ----------
function comprova() {
  document.querySelectorAll('.html5-video-player').forEach(player => {
    const video = player.querySelector('video');
    if (!video) return;
    const anunci = gestionaAnunci(player, video);
    if (!anunci && player.id === 'movie_player') gestionaPromocions(player, video);
  });
}

setInterval(comprova, INTERVAL_MS);

// reacció immediata quan comença o s'acaba un anunci (sense esperar el següent cop de rellotge)
const observats = new WeakSet();
setInterval(() => {
  document.querySelectorAll('.html5-video-player').forEach(player => {
    if (observats.has(player)) return;
    observats.add(player);
    new MutationObserver(comprova).observe(player, { attributes: true, attributeFilter: ['class'] });
  });
}, 1000);

})();
