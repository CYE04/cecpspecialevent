/**
 * christmas-engine.js v2.1
 * CECP 圣诞福音布道会渲染引擎（高定杂志排版 · 细腻动效交互 · 全端三端视觉对齐）
 *
 * 使用方式：
 *   <div id="xm-root"></div>
 *   <script src="https://cye04.github.io/cecpspecialevent/christmas-engine.js"></script>
 *   <script>ChristmasEngine.render('PDChristmas2026', document.getElementById('xm-root'));</script>
 *
 * 数据文件：christmas/<id>.json（引擎与数据分离，往后每年圣诞特会只需新增一个 JSON）。
 */

var XM_BASE = (function () {
  try {
    var cur = document.currentScript && document.currentScript.src
      ? new URL(document.currentScript.src, location.href)
      : null;
    if (cur) return cur.href.replace(/\/[^\/]*$/, '');
  } catch (_) {}
  return 'https://cye04.github.io/cecpspecialevent';
})();

var XM_YE_SRC = 'https://cye04.github.io/Cecp/youth-engine.js';

window.ChristmasEngine = {};

(function () {
  'use strict';

  var C = null;
  var ROOT = null;
  var _toastTimer = null;
  var _progressBound = false;
  var _resizeHandlers = [];
  var _resizeBound = false;
  var _yePromise = null;
  var _songSetCache = {};

  function ensureYouthEngine() {
    if (window.YouthEngine && typeof window.YouthEngine.buildSongSet === 'function') {
      return Promise.resolve();
    }
    if (_yePromise) return _yePromise;
    _yePromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = XM_YE_SRC;
      s.onload = function () {
        if (window.YouthEngine && typeof window.YouthEngine.buildSongSet === 'function') resolve();
        else reject(new Error('youth-engine.js 已加载，但未找到 buildSongSet API'));
      };
      s.onerror = function () { reject(new Error('无法加载诗歌渲染引擎')); };
      document.head.appendChild(s);
    });
    return _yePromise;
  }

  /* ══════════════ DOM & URL Helpers ══════════════ */
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (k) {
        if (k === 'class') e.className = attrs[k];
        else if (k === 'html') e.innerHTML = attrs[k];
        else if (k === 'text') e.textContent = attrs[k];
        else e.setAttribute(k, attrs[k]);
      });
    }
    if (children) {
      children.forEach(function (c) {
        if (c) e.appendChild(c);
      });
    }
    return e;
  }

  function div(cls, children) {
    return el('div', { class: cls }, children);
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function mapUrl(addr) {
    return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr);
  }

  function resolveAsset(url) {
    var raw = String(url || '').trim();
    if (!raw) return '';
    if (/^https?:\/\//i.test(raw) || /^data:/i.test(raw)) return raw;
    return XM_BASE.replace(/\/$/, '') + '/' + raw.replace(/^\.\//, '').replace(/^\//, '');
  }

  function pad2(val) {
    var n = parseInt(val, 10);
    if (isNaN(n)) return String(val || '');
    return n < 10 ? '0' + n : String(n);
  }

  function isFinePointer() {
    try {
      var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      var fine = window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
      return !reduced && fine;
    } catch (_) {
      return false;
    }
  }

  function registerResize(fn) {
    _resizeHandlers.push(fn);
    if (_resizeBound) return;
    _resizeBound = true;
    var raf = 0;
    window.addEventListener('resize', function () {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(function () {
        raf = 0;
        _resizeHandlers.forEach(function (cb) {
          try { cb(); } catch (_) {}
        });
      });
    });
  }

  /* ══════════════ Pointer Spotlight & Micro-Tilt ══════════════ */
  function bindCardSpotlight(card) {
    if (!card || !isFinePointer()) return;
    card.classList.add('has-spot');
    var raf = 0;
    var lastE = null;
    card.addEventListener('mousemove', function (e) {
      lastE = e;
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        if (!lastE) return;
        var r = card.getBoundingClientRect();
        card.style.setProperty('--mx', (lastE.clientX - r.left).toFixed(1) + 'px');
        card.style.setProperty('--my', (lastE.clientY - r.top).toFixed(1) + 'px');
      });
    });
  }

  function bindCardTilt(card) {
    if (!card || !isFinePointer()) return;
    card.classList.add('has-tilt');
    var raf = 0;
    var lastE = null;
    card.addEventListener('mousemove', function (e) {
      lastE = e;
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        if (!lastE) return;
        var r = card.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var x = lastE.clientX - r.left;
        var y = lastE.clientY - r.top;
        var px = x / r.width - 0.5;
        var py = y / r.height - 0.5;
        var rx = Math.max(-2.4, Math.min(2.4, -py * 4.8)).toFixed(2);
        var ry = Math.max(-2.4, Math.min(2.4, px * 4.8)).toFixed(2);
        card.style.setProperty('--mx', x.toFixed(1) + 'px');
        card.style.setProperty('--my', y.toFixed(1) + 'px');
        card.style.transform = 'perspective(900px) rotateX(' + rx + 'deg) rotateY(' + ry + 'deg)';
      });
    });
    card.addEventListener('mouseleave', function () {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      lastE = null;
      card.style.transform = '';
    });
  }

  /* ══════════════ Inline Monochrome SVG Icons ══════════════ */
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var ICON_PATHS = {
    list: [
      ['line', { x1: '8', y1: '6', x2: '21', y2: '6' }],
      ['line', { x1: '8', y1: '12', x2: '21', y2: '12' }],
      ['line', { x1: '8', y1: '18', x2: '21', y2: '18' }],
      ['circle', { cx: '4', cy: '6', r: '1' }],
      ['circle', { cx: '4', cy: '12', r: '1' }],
      ['circle', { cx: '4', cy: '18', r: '1' }]
    ],
    pin: [
      ['path', { d: 'M12 21s-6-5.35-6-10a6 6 0 1 1 12 0c0 4.65-6 10-6 10z' }],
      ['circle', { cx: '12', cy: '11', r: '2.2' }]
    ],
    calendar: [
      ['rect', { x: '3', y: '5', width: '18', height: '16', rx: '2' }],
      ['line', { x1: '16', y1: '3', x2: '16', y2: '7' }],
      ['line', { x1: '8', y1: '3', x2: '8', y2: '7' }],
      ['line', { x1: '3', y1: '10', x2: '21', y2: '10' }]
    ],
    clock: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['polyline', { points: '12 7 12 12 15.5 14' }]
    ],
    mic: [
      ['rect', { x: '9', y: '3', width: '6', height: '11', rx: '3' }],
      ['path', { d: 'M5 11a7 7 0 0 0 14 0' }],
      ['line', { x1: '12', y1: '18', x2: '12', y2: '21' }],
      ['line', { x1: '8', y1: '21', x2: '16', y2: '21' }]
    ],
    parking: [
      ['rect', { x: '3', y: '3', width: '18', height: '18', rx: '3' }],
      ['path', { d: 'M9 17V7h4.2a3.3 3.3 0 0 1 0 6.6H9' }]
    ],
    phone: [
      ['path', { d: 'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z' }]
    ],
    car: [
      ['path', { d: 'M5 17h14v-5l-2.2-5.2A2 2 0 0 0 14.96 5.5H9.04a2 2 0 0 0-1.84 1.3L5 12v5z' }],
      ['line', { x1: '3', y1: '17', x2: '21', y2: '17' }],
      ['circle', { cx: '7.5', cy: '14.5', r: '1' }],
      ['circle', { cx: '16.5', cy: '14.5', r: '1' }]
    ],
    arrow: [
      ['line', { x1: '5', y1: '12', x2: '19', y2: '12' }],
      ['polyline', { points: '13 6 19 12 13 18' }]
    ],
    expand: [
      ['polyline', { points: '15 3 21 3 21 9' }],
      ['polyline', { points: '9 21 3 21 3 15' }],
      ['line', { x1: '21', y1: '3', x2: '14', y2: '10' }],
      ['line', { x1: '3', y1: '21', x2: '10', y2: '14' }]
    ],
    cross: [
      ['line', { x1: '12', y1: '3', x2: '12', y2: '21' }],
      ['line', { x1: '6', y1: '9', x2: '18', y2: '9' }]
    ],
    chevL: [['polyline', { points: '15 18 9 12 15 6' }]],
    chevR: [['polyline', { points: '9 18 15 12 9 6' }]],
    close: [
      ['line', { x1: '18', y1: '6', x2: '6', y2: '18' }],
      ['line', { x1: '6', y1: '6', x2: '18', y2: '18' }]
    ],
    music: [
      ['path', { d: 'M9 18V5l12-2v13' }],
      ['circle', { cx: '6', cy: '18', r: '3' }],
      ['circle', { cx: '18', cy: '16', r: '3' }]
    ],
    book: [
      ['path', { d: 'M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z' }],
      ['path', { d: 'M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z' }]
    ],
    play: [
      ['circle', { cx: '12', cy: '12', r: '9' }],
      ['polygon', { points: '10 8.5 16 12 10 15.5 10 8.5' }]
    ],
    external: [
      ['path', { d: 'M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6' }],
      ['polyline', { points: '15 3 21 3 21 9' }],
      ['line', { x1: '10', y1: '14', x2: '21', y2: '3' }]
    ],
    slWorship: [
      ['line', { class: 'xm-eq-b1', x1: '5.5', y1: '18.5', x2: '5.5', y2: '11.5', 'stroke-width': '2' }],
      ['line', { class: 'xm-eq-b2', x1: '9.8', y1: '18.5', x2: '9.8', y2: '5.5', 'stroke-width': '2' }],
      ['line', { class: 'xm-eq-b3', x1: '14.2', y1: '18.5', x2: '14.2', y2: '9.5', 'stroke-width': '2' }],
      ['line', { class: 'xm-eq-b4', x1: '18.5', y1: '18.5', x2: '18.5', y2: '7.5', 'stroke-width': '2' }]
    ],
    slSermon: [
      ['rect', { x: '9', y: '3', width: '6', height: '10', rx: '3' }],
      ['line', { x1: '9.5', y1: '6.5', x2: '14.5', y2: '6.5' }],
      ['line', { x1: '9.5', y1: '9.5', x2: '14.5', y2: '9.5' }],
      ['path', { d: 'M6 10.5a6 6 0 0 0 12 0' }],
      ['line', { x1: '12', y1: '16.5', x2: '12', y2: '20.5' }],
      ['line', { x1: '8.5', y1: '20.5', x2: '15.5', y2: '20.5' }]
    ],
    slLive: [
      ['circle', { cx: '12', cy: '11', r: '1.6', fill: 'currentColor' }],
      ['path', { d: 'M8.5 14.5a5 5 0 0 1 0-7' }],
      ['path', { d: 'M15.5 7.5a5 5 0 0 1 0 7' }],
      ['path', { d: 'M5.7 17.3a9 9 0 0 1 0-12.6' }],
      ['path', { d: 'M18.3 4.7a9 9 0 0 1 0 12.6' }],
      ['line', { x1: '12', y1: '12.8', x2: '12', y2: '20' }],
      ['line', { x1: '9', y1: '20', x2: '15', y2: '20' }]
    ]
  };

  function svgIcon(name, size) {
    var sz = size || 16;
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'xm-ico');
    svg.setAttribute('width', String(sz));
    svg.setAttribute('height', String(sz));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.6');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    var shapes = ICON_PATHS[name] || [];
    shapes.forEach(function (pair) {
      var node = document.createElementNS(SVG_NS, pair[0]);
      var attrs = pair[1];
      Object.keys(attrs).forEach(function (k) {
        node.setAttribute(k, attrs[k]);
      });
      svg.appendChild(node);
    });
    return svg;
  }

  /* ══════════════ CSS（只注入一次）══════════════ */
  var _cssInjected = false;
  function injectCSS() {
    if (_cssInjected) return;
    _cssInjected = true;

    var fontLink = document.createElement('link');
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;600;700;800;900&display=swap';
    document.head.appendChild(fontLink);

    var style = document.createElement('style');
    style.textContent = `
:root{
  --xm-bg:#f7f4ef;--xm-card:#ffffff;--xm-subtle:#f3eee7;
  --xm-ink:#1c1716;--xm-ink2:#5c5250;--xm-ink3:#8f8582;
  --xm-red:#8b1a22;--xm-red-soft:rgba(139,26,34,.07);--xm-red-ln:rgba(139,26,34,.22);
  --xm-gold:#9e7332;--xm-gold-soft:rgba(158,115,50,.11);--xm-gold-ln:rgba(158,115,50,.32);
  --xm-hairline:rgba(28,23,22,.09);--xm-border-md:rgba(28,23,22,.17);
  --xm-sh:0 2px 12px rgba(28,23,22,.05),0 1px 2px rgba(28,23,22,.04);
  --xm-sh-lg:0 24px 64px rgba(48,16,18,.15),0 4px 12px rgba(48,16,18,.06);
  --xm-glass:rgba(255,255,255,.90);--xm-bk:rgba(20,12,13,.76);
  --xm-serif:"Noto Serif SC","Songti SC","STSong",serif;
}
@media(prefers-color-scheme:dark){
  :root{
    --xm-bg:#110d0e;--xm-card:#1a1416;--xm-subtle:#221b1d;
    --xm-ink:#f7f1ec;--xm-ink2:rgba(247,241,236,.68);--xm-ink3:rgba(247,241,236,.42);
    --xm-red:#d96868;--xm-red-soft:rgba(217,104,104,.13);--xm-red-ln:rgba(217,104,104,.28);
    --xm-gold:#e6c37c;--xm-gold-soft:rgba(230,195,124,.13);--xm-gold-ln:rgba(230,195,124,.32);
    --xm-hairline:rgba(247,241,236,.10);--xm-border-md:rgba(247,241,236,.18);
    --xm-sh:0 4px 16px rgba(0,0,0,.42),0 1px 3px rgba(0,0,0,.28);
    --xm-sh-lg:0 24px 64px rgba(0,0,0,.62),0 4px 12px rgba(0,0,0,.38);
    --xm-glass:rgba(26,20,22,.90);--xm-bk:rgba(0,0,0,.84);
  }
}

.xm-page,.xm-page *,#xm-modal,#xm-modal *,#xm-detail-modal,#xm-detail-modal *{box-sizing:border-box}
.xm-page{
  font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
  color:var(--xm-ink);line-height:1.75;width:100%;max-width:100%;margin:0;padding:0 0 36px;
  font-size:clamp(14.5px,.22vw + 13.8px,16px);
  -webkit-font-smoothing:antialiased;
}
.xm-page img{margin:0!important;padding:0!important;border:0!important}
.xm-ico{display:inline-block;flex-shrink:0;vertical-align:middle}

/* ── 顶部流金阅读进度线 ── */
#xm-progress{
  position:fixed;top:0;left:0;right:0;height:2px;z-index:998000;pointer-events:none;
  background:linear-gradient(90deg,#9e7332,#e6c37c 55%,#f6e0a8);
  transform-origin:left center;transform:scaleX(0);will-change:transform;
}

/* ── 动效 Keyframes ── */
.xm-reveal{opacity:0}
.xm-reveal.in{animation:xm-rise .52s cubic-bezier(.22,1,.36,1) both}
.xm-revealed{opacity:1}
@keyframes xm-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes xm-candle{from{transform:translate3d(0,0,0) scale(1)}to{transform:translate3d(18px,14px,0) scale(1.08)}}
@keyframes xm-snowfall{
  0%{transform:translate3d(0,-16px,0);opacity:0}
  10%{opacity:var(--f-op,.65)}
  25%{transform:translate3d(var(--f-dx,14px),130px,0);opacity:var(--f-op,.65)}
  50%{transform:translate3d(calc(var(--f-dx,14px) * -0.4),275px,0);opacity:var(--f-op,.6)}
  75%{transform:translate3d(var(--f-dx,14px),420px,0);opacity:var(--f-op,.55)}
  92%{opacity:calc(var(--f-op,.6) * 0.6)}
  100%{transform:translate3d(0,560px,0);opacity:0}
}
@keyframes xm-sheen{
  0%,100%{background-position:100% 50%}
  50%{background-position:0% 50%}
}
@keyframes xm-ribbon{
  0%,100%{transform:translateX(-120%) skewX(-18deg);opacity:0}
  20%{opacity:1}
  50%{transform:translateX(220%) skewX(-18deg);opacity:0}
}
@keyframes xm-row-fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes xm-pulse-ring{
  0%{transform:scale(1);opacity:.65}
  70%,100%{transform:scale(2.5);opacity:0}
}
@keyframes xm-img-swap{from{opacity:.18;transform:scale(.982)}to{opacity:1;transform:scale(1)}}

@media(prefers-reduced-motion:reduce){
  .xm-reveal{opacity:1!important;transform:none!important}
  .xm-snow,.xm-hero-glow,#xm-progress{display:none!important}
  .xm-hl{background-size:100% 100%!important}
  .xm-invite-rule{transform:scaleX(1)!important}
  .xm-page *,#xm-modal *{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}
}

/* ── 1. Hero 圣诞主视觉 ── */
.xm-hero{
  position:relative;overflow:hidden;border-radius:16px;
  border:1px solid rgba(230,195,124,.34);
  box-shadow:var(--xm-sh-lg);text-align:center;isolation:isolate;
  background:linear-gradient(155deg,#5d0f17 0%,#7f1720 48%,#3c090f 100%);
  color:#fbf4ea;
}
.xm-hero::before{
  content:'';position:absolute;width:520px;height:520px;left:-160px;top:-260px;border-radius:50%;
  background:radial-gradient(circle,rgba(246,216,148,.24),transparent 66%);
  animation:xm-candle 16s ease-in-out infinite alternate;
  pointer-events:none;z-index:0;
}
.xm-hero::after{
  content:'';position:absolute;width:520px;height:520px;right:-180px;bottom:-140px;border-radius:50%;
  background:radial-gradient(circle,rgba(230,195,124,.20),transparent 68%);
  animation:xm-candle 20s ease-in-out infinite alternate-reverse;
  pointer-events:none;z-index:0;
}
.xm-hero-glow{
  position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;
  background:radial-gradient(520px circle at var(--hx,50%) var(--hy,40%),rgba(249,224,158,.18),transparent 65%);
  transition:opacity .35s ease;
}
.xm-hero.has-ptr:hover .xm-hero-glow{opacity:1}

.xm-snow{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2}
.xm-flake{
  position:absolute;top:-16px;border-radius:50%;
  background:radial-gradient(circle,rgba(255,253,246,.95) 0%,rgba(255,244,220,.75) 60%,transparent 100%);
  box-shadow:0 0 8px rgba(255,250,242,.55);
  animation:xm-snowfall linear infinite;will-change:transform,opacity;
}

.xm-hero-frame{
  position:absolute;inset:12px;border:1px solid rgba(230,195,124,.26);border-radius:10px;
  pointer-events:none;z-index:2;
}
.xm-hero-in{position:relative;z-index:3;padding:34px 28px 26px}
.xm-hero-in>*{animation:xm-rise .6s cubic-bezier(.22,1,.36,1) both}
.xm-hero-in>*:nth-child(1){animation-delay:0ms}
.xm-hero-in>*:nth-child(2){animation-delay:55ms}
.xm-hero-in>*:nth-child(3){animation-delay:110ms}
.xm-hero-in>*:nth-child(4){animation-delay:165ms}
.xm-hero-in>*:nth-child(5){animation-delay:220ms}

.xm-hero-eyebrow{
  display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;
  margin:0 0 14px;font-size:.78em;font-weight:700;letter-spacing:.2em;
  color:rgba(249,232,190,.88);text-transform:uppercase;
}
.xm-hero-eyebrow-sep{opacity:.45}

.xm-title{
  font-family:var(--xm-serif);font-size:clamp(1.75em,4.5vw,2.65em);font-weight:900;
  letter-spacing:.05em;line-height:1.25;margin:0 0 10px;color:#fffcf6;
  text-shadow:0 2px 14px rgba(24,4,6,.36);
}
.xm-theme-wrap{
  display:flex;align-items:center;justify-content:center;gap:16px;margin:0 auto 22px;max-width:460px;
}
.xm-theme-line{flex:1;height:1px;background:linear-gradient(90deg,transparent,rgba(230,195,124,.65),transparent)}
.xm-theme{
  font-family:var(--xm-serif);font-size:clamp(1.9em,5vw,2.7em);font-weight:900;
  letter-spacing:.14em;line-height:1.25;margin:0;color:#f4d791;
  background:linear-gradient(100deg,#ebd08c 0%,#fff4d4 35%,#ffffff 50%,#f1d389 65%,#ddb45d 100%);
  background-size:220% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;
  animation:xm-sheen 6.5s ease-in-out infinite;
}

/* 3列建筑感元数据条 */
.xm-hero-meta{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));
  max-width:820px;margin:0 auto 22px;
  background:rgba(26,4,7,.36);
  border:1px solid rgba(230,195,124,.26);border-radius:10px;overflow:hidden;
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
}
.xm-hero-cell{
  padding:13px 14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;
  border-right:1px solid rgba(230,195,124,.18);min-width:0;
  animation:xm-rise .52s cubic-bezier(.22,1,.36,1) both;
}
.xm-hero-cell:nth-child(1){animation-delay:140ms}
.xm-hero-cell:nth-child(2){animation-delay:195ms}
.xm-hero-cell:nth-child(3){animation-delay:250ms}
.xm-hero-cell:last-child{border-right:none}
.xm-hero-k{
  display:inline-flex;align-items:center;gap:5px;
  font-size:.74em;font-weight:700;letter-spacing:.12em;color:rgba(230,195,124,.84);
}
.xm-hero-v{
  font-family:var(--xm-serif);font-size:.98em;font-weight:800;color:#fffbf4;
  line-height:1.35;font-variant-numeric:tabular-nums;word-break:break-word;
}

.xm-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;align-items:center}
.xm-btn-hero{
  display:inline-flex;align-items:center;justify-content:center;gap:7px;
  height:40px;padding:0 18px;border-radius:8px;font:inherit;font-size:.86em;font-weight:700;
  cursor:pointer;white-space:nowrap;border:1px solid rgba(247,241,236,.28);
  background:rgba(255,255,255,.08);color:#fffaf2;
  transition:transform .16s cubic-bezier(.22,1,.36,1),background .16s ease,border-color .16s ease;
}
.xm-btn-hero:hover{transform:translateY(-2px);background:rgba(255,255,255,.16);border-color:rgba(230,195,124,.64)}
.xm-btn-hero:active{transform:scale(.97)}
.xm-btn-hero.is-gold{
  background:#e6c37c;color:#2c1806;border-color:#f2d89f;
  box-shadow:0 4px 14px rgba(20,4,6,.26);
}
.xm-btn-hero.is-gold:hover{background:#efd08e}

/* Hero 底部低调丝绒香槟地址栏 */
.xm-hero-foot{
  position:relative;z-index:3;
  background:rgba(22,4,7,.50);border-top:1px solid rgba(230,195,124,.22);
  padding:14px 28px;display:flex;flex-wrap:wrap;gap:8px 24px;
  align-items:center;justify-content:center;font-size:.84em;color:rgba(251,244,234,.86);
}
.xm-hero-foot-item{display:inline-flex;align-items:center;gap:6px;min-width:0}
.xm-hero-foot-item .xm-ico{color:#e6c37c}
.xm-hero-foot a{
  color:#fff8ec;text-decoration:none;border-bottom:1px solid rgba(230,195,124,.45);padding-bottom:1px;
  transition:color .15s,border-color .15s;
}
.xm-hero-foot a:hover{color:#f5da98;border-color:#f5da98}
.xm-hero-foot-it{font-family:var(--xm-serif);color:rgba(230,195,124,.88);font-weight:700;letter-spacing:.03em}

@media(max-width:639px){
  .xm-hero-frame{inset:8px}
  .xm-hero-in{padding:32px 18px 24px}
  .xm-hero-meta{grid-template-columns:repeat(2,minmax(0,1fr))}
  .xm-hero-cell:nth-child(2){border-right:none}
  .xm-hero-cell.is-span{grid-column:1 / -1;border-right:none;border-top:1px solid rgba(230,195,124,.18)}
  .xm-actions{gap:8px}
  .xm-btn-hero{height:38px;padding:0 13px;font-size:.82em}
  .xm-hero-foot{padding:13px 16px;gap:6px 16px;font-size:.8em}
}

/* ── Section 间隔与标题 ── */
.xm-sec{margin-top:36px}
.xm-sec-head{
  display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 20px;
  margin:0 0 18px;
}
.xm-sec-title{
  font-family:var(--xm-serif);font-size:1.38em;font-weight:900;margin:0;
  color:var(--xm-red);letter-spacing:.03em;line-height:1.3;
}
.xm-sec-sub{font-size:.86em;color:var(--xm-ink2);margin:4px 0 0}

/* ── 2. 圣诞邀请函（双线烫金礼卡 + 微倾动效）── */
.xm-invite{
  position:relative;overflow:hidden;background:var(--xm-card);
  border:1px solid var(--xm-gold-ln);border-radius:16px;box-shadow:var(--xm-sh);
  padding:34px 28px;text-align:center;
  transform-style:preserve-3d;
  transition:transform .35s cubic-bezier(.22,1,.36,1),box-shadow .35s ease,border-color .25s ease;
}
.xm-invite:hover{box-shadow:var(--xm-sh-lg);border-color:var(--xm-gold)}
.xm-invite::before{
  content:'';position:absolute;inset:8px;border:1px solid var(--xm-hairline);
  border-radius:10px;pointer-events:none;z-index:0;
}
.xm-invite.has-tilt::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;
  background:radial-gradient(420px circle at var(--mx,50%) var(--my,50%),rgba(230,195,124,.16),transparent 65%);
  transition:opacity .28s ease;
}
.xm-invite.has-tilt:hover::after{opacity:1}
.xm-invite>*{position:relative;z-index:2}

.xm-invite-tag{
  display:inline-block;padding:4px 16px;border-radius:8px;
  border:1px solid var(--xm-gold-ln);background:var(--xm-gold-soft);
  color:var(--xm-gold);font-family:var(--xm-serif);font-weight:800;
  font-size:.82em;letter-spacing:.22em;margin:0 0 18px;
}
.xm-invite-verse{
  font-family:var(--xm-serif);font-size:clamp(1.06em,1.8vw,1.24em);font-weight:700;
  line-height:1.95;color:var(--xm-ink);max-width:650px;margin:0 auto 10px;
}
.xm-invite-ref{
  font-family:var(--xm-serif);font-size:.88em;font-weight:800;color:var(--xm-gold);
  margin:0 0 18px;letter-spacing:.08em;
}
.xm-invite-rule{
  width:48px;height:1.5px;margin:0 auto 16px;background:var(--xm-gold-ln);
  transform:scaleX(0);transform-origin:center;
  transition:transform .72s cubic-bezier(.22,1,.36,1) .18s;
}
.xm-sec.in .xm-invite-rule,.xm-sec.xm-revealed .xm-invite-rule{transform:scaleX(1)}
.xm-invite-note{margin:0 auto;max-width:620px;color:var(--xm-ink2);font-size:.93em;line-height:1.88}
@media(max-width:639px){
  .xm-invite{padding:26px 20px}
}

/* ── 3. 福音短文（桌面双栏杂志排版 + 金句渐变滑过）── */
.xm-article{
  background:var(--xm-card);border:1px solid var(--xm-hairline);
  border-radius:16px;box-shadow:var(--xm-sh);padding:34px 32px;
}
.xm-article-grid{
  display:grid;grid-template-columns:230px minmax(0,1fr);gap:40px;align-items:start;
}
.xm-article-aside{position:sticky;top:24px}
.xm-article-kicker{
  display:block;font-size:.76em;font-weight:800;letter-spacing:.2em;color:var(--xm-gold);
  margin:0 0 10px;text-transform:uppercase;
}
.xm-article-title{
  font-family:var(--xm-serif);font-size:1.62em;font-weight:900;color:var(--xm-red);
  margin:0 0 10px;line-height:1.3;letter-spacing:.04em;
}
.xm-article-title-line{display:block}
.xm-article-sub{margin:0 0 16px;font-size:.9em;color:var(--xm-ink2);font-weight:600}
.xm-article-rule{width:36px;height:1.5px;background:var(--xm-gold-ln);margin:0 0 12px}
.xm-article-note{margin:0;font-family:var(--xm-serif);font-size:.82em;color:var(--xm-ink3);letter-spacing:.06em}

.xm-article-body{max-width:none}
.xm-article-p{margin:0 0 16px;line-height:1.98;color:var(--xm-ink);text-align:justify}
.xm-article-p:last-child{margin-bottom:0}
.xm-article-p.is-first::first-letter{
  float:left;font-family:var(--xm-serif);font-size:2.7em;font-weight:900;line-height:1;
  color:var(--xm-red);padding:3px 10px 0 0;margin-top:2px;
}
.xm-hl{
  font-family:var(--xm-serif);font-weight:800;color:var(--xm-red);
  border-bottom:1.5px solid var(--xm-gold-ln);
  background-color:transparent;
  background-image:linear-gradient(90deg,var(--xm-gold-soft),var(--xm-gold-soft));
  background-repeat:no-repeat;background-size:0% 100%;background-position:0 0;
  padding:0 3px;border-radius:2px;
  transition:background-size .78s cubic-bezier(.22,1,.36,1) .14s;
}
.xm-article-p.in .xm-hl,.xm-article-p.xm-revealed .xm-hl{background-size:100% 100%}
@media(max-width:959px){
  .xm-article{padding:28px 24px}
  .xm-article-grid{grid-template-columns:1fr;gap:22px}
  .xm-article-aside{position:static;text-align:center;padding-bottom:18px;border-bottom:1px solid var(--xm-hairline)}
  .xm-article-title-line{display:inline}
  .xm-article-title-line+.xm-article-title-line{margin-left:.35em}
  .xm-article-rule{margin:0 auto 10px}
  .xm-article-body{max-width:none}
}
@media(max-width:639px){
  .xm-article{padding:22px 18px}
  .xm-article-p{text-align:left;line-height:1.92}
}

/* ── 3.5 聚会时间表（桌面四列横轴 / iPad与手机竖向时间线）── */
.xm-sch-note{
  margin:0 0 22px;padding:14px 18px;
  background:var(--xm-card);
  border:1px solid var(--xm-hairline);border-left:2.5px solid var(--xm-gold);
  border-radius:0 12px 12px 0;box-shadow:var(--xm-sh);
  color:var(--xm-ink2);font-size:.93em;line-height:1.8;
}
.xm-tl-list{
  display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;
  align-items:stretch;
}
.xm-tl-step{display:flex;flex-direction:column;min-width:0}
.xm-tl-rail{
  position:relative;height:22px;display:flex;align-items:center;justify-content:center;
  margin-bottom:12px;
}
.xm-tl-rail::before,.xm-tl-rail::after{
  content:'';position:absolute;top:50%;height:1.5px;transform:translateY(-50%);
  background:var(--xm-gold-ln);z-index:0;
}
.xm-tl-rail::before{left:-7px;right:50%}
.xm-tl-rail::after{left:50%;right:-7px}
.xm-tl-step:first-child .xm-tl-rail::before,
.xm-tl-step:last-child .xm-tl-rail::after{display:none}
.xm-tl-dot{
  position:relative;z-index:1;width:11px;height:11px;border-radius:50%;
  background:var(--xm-card);border:2px solid var(--xm-gold);
  box-shadow:0 0 0 4px var(--xm-bg);transition:transform .2s ease,border-color .2s ease;
}
.xm-tl-step.is-program .xm-tl-dot,.xm-tl-step.is-now .xm-tl-dot{
  background:var(--xm-red);border-color:var(--xm-red);
}
.xm-tl-step:hover .xm-tl-dot{transform:scale(1.18)}

.xm-tl-card{
  position:relative;overflow:hidden;flex:1;display:flex;flex-direction:column;
  background:var(--xm-card);border:1px solid var(--xm-hairline);
  border-radius:16px;box-shadow:var(--xm-sh);padding:18px;
  text-align:left;font:inherit;color:inherit;width:100%;
  transition:transform .24s cubic-bezier(.22,1,.36,1),box-shadow .24s ease,border-color .24s ease;
}
.xm-tl-card:hover{transform:translateY(-3px);box-shadow:var(--xm-sh-lg);border-color:var(--xm-gold-ln)}
.xm-tl-card.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(280px circle at var(--mx,50%) var(--my,50%),var(--xm-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.xm-tl-card.has-spot:hover::after{opacity:1}
.xm-tl-card>*{position:relative;z-index:1}

.xm-tl-card.is-program{
  cursor:pointer;border-color:var(--xm-gold-ln);
  background:linear-gradient(145deg,var(--xm-red-soft),var(--xm-gold-soft) 72%),var(--xm-card);
}
.xm-tl-card.is-program:hover{border-color:var(--xm-red)}
.xm-tl-card.is-now{border-color:var(--xm-red)}

.xm-tl-top{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.xm-tl-time{
  display:inline-flex;align-items:center;justify-content:center;
  padding:4px 10px;border-radius:6px;
  background:var(--xm-subtle);border:1px solid var(--xm-hairline);
  color:var(--xm-gold);font-size:.82em;font-weight:800;
  font-variant-numeric:tabular-nums;white-space:nowrap;
}
.xm-tl-card.is-program .xm-tl-time{
  background:var(--xm-card);border-color:var(--xm-gold-ln);color:var(--xm-red);
}
.xm-tl-now{
  display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:6px;
  background:var(--xm-red);color:#fff9f2;font-size:.72em;font-weight:800;letter-spacing:.04em;
}
.xm-tl-event{
  font-family:var(--xm-serif);font-size:1.08em;font-weight:800;color:var(--xm-ink);
  line-height:1.4;margin:12px 0 0;min-width:0;word-break:break-word;
}
.xm-tl-cue{
  margin-top:auto;padding-top:12px;display:inline-flex;align-items:center;gap:5px;
  font-size:.8em;font-weight:750;color:var(--xm-red);white-space:nowrap;
}
.xm-tl-cue.is-muted{color:var(--xm-gold)}
.xm-tl-cue .xm-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.xm-tl-card.is-clickable{cursor:pointer}
.xm-tl-card.is-clickable:hover .xm-tl-cue .xm-ico{transform:translateX(3px)}

@media(max-width:959px){
  .xm-tl-list{display:flex;flex-direction:column;gap:10px}
  .xm-tl-step{display:grid;grid-template-columns:24px minmax(0,1fr);gap:12px;align-items:stretch}
  .xm-tl-rail{width:24px;height:auto;margin-bottom:0}
  .xm-tl-rail::before{top:-6px;bottom:50%;left:50%;right:auto;width:1.5px;height:auto;transform:translateX(-50%)}
  .xm-tl-rail::after{top:50%;bottom:-6px;left:50%;right:auto;width:1.5px;height:auto;transform:translateX(-50%)}
  .xm-tl-card{flex-direction:row;align-items:center;gap:14px;padding:14px 16px}
  .xm-tl-top{flex-shrink:0}
  .xm-tl-time{min-width:104px}
  .xm-tl-event{margin:0;flex:1}
  .xm-tl-cue{margin-top:0;padding-top:0;margin-left:auto}
}
@media(max-width:639px){
  .xm-sch-note{padding:12px 14px;font-size:.9em}
  .xm-tl-card{padding:13px 14px;gap:11px}
  .xm-tl-time{min-width:96px;font-size:.78em;padding:4px 8px}
  .xm-tl-event{font-size:1em}
  .xm-tl-cue{font-size:.76em}
}

/* ── 4. 圣诞聚会节目单（滑动胶囊 + 交错入场 + 行悬停指示线）── */
.xm-tabs{
  position:relative;display:flex;align-items:center;gap:6px;flex-wrap:wrap;max-width:100%;min-width:0;
  background:var(--xm-subtle);border:1px solid var(--xm-hairline);
  border-radius:8px;padding:4px;
}
.xm-tab-pill{
  position:absolute;top:4px;left:0;height:32px;border-radius:6px;
  background:var(--xm-card);box-shadow:0 1px 4px rgba(28,23,22,.10);
  pointer-events:none;z-index:0;opacity:0;
  transition:transform .28s cubic-bezier(.22,1,.36,1),width .28s cubic-bezier(.22,1,.36,1),opacity .18s ease;
}
.xm-tab-pill.is-ready{opacity:1}
@media(prefers-color-scheme:dark){
  .xm-tab-pill{box-shadow:0 2px 8px rgba(0,0,0,.38);border:1px solid var(--xm-hairline)}
}
.xm-tab{
  position:relative;z-index:1;height:32px;padding:0 12px;border-radius:6px;border:none;background:transparent;
  color:var(--xm-ink2);font:inherit;font-size:.82em;font-weight:700;cursor:pointer;
  white-space:nowrap;flex-shrink:0;transition:color .18s ease;
}
.xm-tab:hover{color:var(--xm-red)}
.xm-tab[aria-pressed="true"]{color:var(--xm-red)}
@media(max-width:959px){
  .xm-prog-top{flex-direction:column;align-items:flex-start}
  .xm-tabs{max-width:100%;min-width:0}
}
@media(max-width:639px){
  .xm-prog-top{align-items:stretch}
  .xm-tabs{width:100%;max-width:100%;min-width:0;flex-wrap:nowrap;overflow-x:auto;-webkit-overflow-scrolling:touch;scrollbar-width:none}
  .xm-tabs::-webkit-scrollbar{display:none}
}

.xm-prog-stack{display:flex;flex-direction:column;gap:16px}
.xm-prog-panel{
  background:var(--xm-card);border:1px solid var(--xm-hairline);
  border-radius:16px;box-shadow:var(--xm-sh);overflow:hidden;
}
.xm-prog-phead{
  display:flex;align-items:center;justify-content:space-between;gap:12px;
  padding:13px 18px;background:var(--xm-subtle);border-bottom:1px solid var(--xm-hairline);
}
.xm-prog-ptitle{font-family:var(--xm-serif);font-size:1.02em;font-weight:900;color:var(--xm-red);margin:0}
.xm-prog-psub{font-size:.8em;font-weight:700;color:var(--xm-gold);font-variant-numeric:tabular-nums}

.xm-prog-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr))}
.xm-prog-row{
  position:relative;display:grid;grid-template-columns:38px minmax(0,1fr) auto;align-items:center;gap:12px;
  min-height:52px;padding:12px 18px;width:100%;border:none;background:transparent;font:inherit;color:inherit;text-align:left;
  transition:background-color .18s ease;
}
.xm-prog-row.is-link{cursor:pointer}
.xm-prog-row.is-link .xm-prog-tag{color:var(--xm-gold);border-color:var(--xm-gold-ln)}
.xm-prog-row.xm-row-in{animation:xm-row-fade .36s cubic-bezier(.22,1,.36,1) both}
.xm-prog-row::before{
  content:'';position:absolute;left:0;top:8px;bottom:8px;width:2.5px;border-radius:0 2px 2px 0;
  background:linear-gradient(180deg,var(--xm-red),var(--xm-gold));
  transform:scaleY(0);transform-origin:center;
  transition:transform .22s cubic-bezier(.22,1,.36,1);
}
.xm-prog-row:hover{background-color:var(--xm-subtle)}
.xm-prog-row:hover::before{transform:scaleY(1)}
.xm-prog-num{
  font-family:var(--xm-serif);font-size:.92em;font-weight:800;color:var(--xm-gold);
  font-variant-numeric:tabular-nums;text-align:left;
}
.xm-prog-name{
  font-weight:650;color:var(--xm-ink);line-height:1.4;min-width:0;word-break:break-word;
  transition:transform .2s cubic-bezier(.22,1,.36,1);
}
.xm-prog-row:hover .xm-prog-name{transform:translateX(3px)}
.xm-prog-tag{
  display:inline-flex;align-items:center;justify-content:center;
  height:25px;padding:0 10px;border-radius:6px;
  font-size:.75em;font-weight:650;color:var(--xm-ink2);
  background:var(--xm-subtle);border:1px solid var(--xm-hairline);white-space:nowrap;
  transition:border-color .18s ease,color .18s ease;
}
.xm-prog-row:hover .xm-prog-tag{border-color:var(--xm-gold-ln);color:var(--xm-ink)}

/* 精准网格分隔线：桌面 & iPad（>=640px）与序幕（>=360px） */
@media(min-width:640px){
  .xm-prog-grid.is-colflow{grid-auto-flow:column}
  .xm-prog-grid.is-2col .xm-prog-row.has-r{border-right:1px solid var(--xm-hairline)}
  .xm-prog-grid.is-2col .xm-prog-row.has-b{border-bottom:1px solid var(--xm-hairline)}
}
@media(max-width:639px){
  .xm-prog-grid.is-2col:not(.is-prelude){grid-template-columns:1fr;grid-template-rows:none!important;grid-auto-flow:row}
  .xm-prog-grid.is-2col:not(.is-prelude) .xm-prog-row{border-right:none;border-bottom:1px solid var(--xm-hairline)}
  .xm-prog-grid.is-2col:not(.is-prelude) .xm-prog-row:last-child{border-bottom:none}
  .xm-prog-row{padding:11px 15px;gap:10px}
}
@media(min-width:360px){
  .xm-prog-grid.is-prelude .xm-prog-row.has-r{border-right:1px solid var(--xm-hairline)}
  .xm-prog-grid.is-prelude .xm-prog-row.has-b{border-bottom:1px solid var(--xm-hairline)}
}
@media(max-width:359px){
  .xm-prog-grid.is-prelude{grid-template-columns:1fr}
  .xm-prog-grid.is-prelude .xm-prog-row{border-right:none;border-bottom:1px solid var(--xm-hairline)}
  .xm-prog-grid.is-prelude .xm-prog-row:last-child{border-bottom:none}
}

/* 证道核心焦距带（扫光 + 微抬 + 聚光）*/
.xm-sermon-band{
  position:relative;overflow:hidden;border-radius:16px;padding:22px 24px;width:100%;font:inherit;text-align:left;
  background:linear-gradient(135deg,#681018 0%,#8b1a22 54%,#4f0c12 100%);
  border:1px solid rgba(230,195,124,.38);box-shadow:var(--xm-sh-lg);color:#fbf4ea;
  display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:20px;
  transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease;
}
.xm-sermon-band.is-clickable{cursor:pointer}
.xm-sermon-band.xm-row-in{animation:xm-row-fade .38s cubic-bezier(.22,1,.36,1) both}
.xm-sermon-band:hover{transform:translateY(-2px);border-color:rgba(242,216,159,.62)}
.xm-sermon-band.is-clickable:active{transform:scale(.995)}
.xm-sermon-band::before{
  content:'';position:absolute;top:0;bottom:0;left:0;width:44%;pointer-events:none;z-index:0;
  background:linear-gradient(110deg,transparent 20%,rgba(249,224,158,.16) 50%,transparent 80%);
  animation:xm-ribbon 7.5s ease-in-out infinite;
}
.xm-sermon-band::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(380px circle at var(--mx,80%) var(--my,20%),rgba(246,216,148,.18),transparent 65%);
  transition:opacity .28s ease;
}
.xm-sermon-band.has-spot:hover::after{opacity:1}
.xm-sermon-band>*{position:relative;z-index:1}

.xm-sermon-left{
  display:flex;align-items:center;gap:18px;padding-right:18px;
  border-right:1px solid rgba(230,195,124,.28);
}
.xm-sermon-num{
  font-family:var(--xm-serif);font-size:1.7em;font-weight:900;color:#e6c37c;
  font-variant-numeric:tabular-nums;line-height:1;
}
.xm-sermon-body{min-width:0}
.xm-sermon-kicker{
  font-size:.74em;font-weight:800;letter-spacing:.16em;color:#e6c37c;margin:0 0 3px;
}
.xm-sermon-title{
  font-family:var(--xm-serif);font-size:1.28em;font-weight:900;color:#fffcf6;margin:0 0 2px;
}
.xm-sermon-sub{font-size:.88em;color:rgba(251,244,234,.84);margin:0}
.xm-sermon-badge{
  display:inline-flex;align-items:center;gap:6px;
  padding:6px 13px;border-radius:8px;border:1px solid rgba(230,195,124,.45);
  background:rgba(255,255,255,.08);color:#f3d896;font-size:.78em;font-weight:750;white-space:nowrap;
}
.xm-sermon-badge .xm-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.xm-sermon-band.is-clickable:hover .xm-sermon-badge .xm-ico{transform:translateX(3px)}
@media(max-width:639px){
  .xm-sermon-band{grid-template-columns:1fr;gap:12px;padding:18px}
  .xm-sermon-left{border-right:none;padding-right:0;padding-bottom:10px;border-bottom:1px solid rgba(230,195,124,.22);justify-content:space-between}
  .xm-sermon-badge{justify-self:start}
}

/* ── 4.5 敬拜 · 讲道 · 直播回放（三栏预留中心）── */
.xm-res-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(min-width:640px) and (max-width:959px){.xm-res-grid{gap:12px}}
@media(max-width:639px){.xm-res-grid{grid-template-columns:1fr;gap:12px}}

.xm-rcard{
  position:relative;overflow:hidden;display:flex;flex-direction:column;
  background:var(--xm-card);border:1px solid var(--xm-hairline);
  border-radius:16px;box-shadow:var(--xm-sh);padding:20px;min-width:0;
  transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease;
}
.xm-rcard:hover{transform:translateY(-3px);box-shadow:var(--xm-sh-lg);border-color:var(--xm-gold-ln)}
.xm-rcard.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(280px circle at var(--mx,50%) var(--my,50%),var(--xm-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.xm-rcard.has-spot:hover::after{opacity:1}
.xm-rcard>*{position:relative;z-index:1}

.xm-rcard-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:14px;flex-wrap:wrap}
.xm-rcard-k{
  display:inline-flex;align-items:center;gap:10px;
  font-size:.84em;font-weight:800;letter-spacing:.06em;color:var(--xm-ink);
}

/* StudioLive 硬件通道按键垫片 */
.xm-sl-pad{
  --sl-led:var(--xm-gold);
  position:relative;display:inline-flex;align-items:center;justify-content:center;
  width:34px;height:34px;border-radius:9px;flex-shrink:0;overflow:hidden;
  color:var(--sl-led);
  background:linear-gradient(180deg,#fbf7f1 0%,#ede4d8 100%);
  border:1px solid var(--xm-gold-ln);
  box-shadow:inset 0 1px 0 rgba(255,255,255,.95),0 2px 6px rgba(28,23,22,.08);
  transition:border-color .22s ease,box-shadow .22s ease,transform .22s ease;
}
.xm-sl-pad.is-lg{width:44px;height:44px;border-radius:11px}
.xm-sl-pad.is-worship{--sl-led:var(--xm-gold)}
.xm-sl-pad.is-sermon{--sl-led:#a5632a}
.xm-sl-pad.is-live{--sl-led:var(--xm-red)}
@media(prefers-color-scheme:dark){
  .xm-sl-pad{
    background:linear-gradient(180deg,#30272a 0%,#1d1719 54%,#151012 100%);
    border-color:rgba(230,195,124,.28);
    box-shadow:inset 0 1px 0 rgba(255,255,255,.15),inset 0 -1px 0 rgba(0,0,0,.6),0 3px 10px rgba(0,0,0,.42);
  }
  .xm-sl-pad.is-sermon{--sl-led:#d49556}
}
.xm-sl-pad::before{
  content:'';position:absolute;inset:0;pointer-events:none;
  background:radial-gradient(circle at 50% 85%,var(--sl-led),transparent 70%);
  opacity:.16;transition:opacity .24s ease;
}
.xm-sl-pad::after{
  content:'';position:absolute;left:6px;right:6px;bottom:0;height:2px;border-radius:2px 2px 0 0;
  background:var(--sl-led);opacity:.92;pointer-events:none;
}
.xm-sl-pad svg{position:relative;z-index:1;transition:transform .22s cubic-bezier(.22,1,.36,1)}
.xm-rcard:hover .xm-sl-pad{border-color:var(--xm-gold)}
.xm-rcard:hover .xm-sl-pad.is-live{border-color:var(--xm-red)}
.xm-rcard:hover .xm-sl-pad::before{opacity:.34}
.xm-rcard:hover .xm-sl-pad svg{transform:scale(1.06)}
.xm-sl-pad .xm-eq-b1,.xm-sl-pad .xm-eq-b2,.xm-sl-pad .xm-eq-b3,.xm-sl-pad .xm-eq-b4{
  transform-box:fill-box;transform-origin:center bottom;
  transition:transform .26s cubic-bezier(.22,1,.36,1);
}
.xm-rcard:hover .xm-sl-pad.is-worship .xm-eq-b1{transform:scaleY(1.22)}
.xm-rcard:hover .xm-sl-pad.is-worship .xm-eq-b2{transform:scaleY(.88)}
.xm-rcard:hover .xm-sl-pad.is-worship .xm-eq-b3{transform:scaleY(1.18)}
.xm-rcard:hover .xm-sl-pad.is-worship .xm-eq-b4{transform:scaleY(1.08)}
@media(min-width:640px) and (max-width:959px){
  .xm-sl-pad:not(.is-lg){width:32px;height:32px;border-radius:8px}
}
.xm-rcard-badge{
  display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:6px;
  font-size:.72em;font-weight:750;background:var(--xm-subtle);border:1px solid var(--xm-hairline);
  color:var(--xm-ink2);white-space:nowrap;
}
.xm-rcard-badge.is-ready{background:var(--xm-gold-soft);border-color:var(--xm-gold-ln);color:var(--xm-gold)}
.xm-rcard-badge.is-live{background:var(--xm-red-soft);border-color:var(--xm-red-ln);color:var(--xm-red)}
.xm-rcard-title{
  font-family:var(--xm-serif);font-size:1.08em;font-weight:800;color:var(--xm-ink);
  line-height:1.45;margin:0 0 8px;
}
.xm-rcard-desc{font-size:.86em;color:var(--xm-ink2);line-height:1.7;margin:0}
.xm-rcard-foot{margin-top:auto;padding-top:16px}
.xm-rbtn{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;
  font:inherit;font-size:.84em;font-weight:750;cursor:pointer;white-space:nowrap;
  color:var(--xm-red);background:var(--xm-red-soft);border:1px solid var(--xm-red-ln);
  transition:transform .14s ease,background .15s ease,border-color .15s ease;
}
.xm-rbtn:hover{transform:translateY(-1px);border-color:var(--xm-red)}
.xm-rbtn .xm-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.xm-rbtn:hover .xm-ico{transform:translateX(3px)}

/* ── 5. 聚会资讯与爱心接送（聚光浮卡 + 脉冲呼吸点）── */
.xm-venue-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.xm-vcard{
  position:relative;overflow:hidden;display:flex;flex-direction:column;
  background:var(--xm-card);border:1px solid var(--xm-hairline);
  border-radius:16px;box-shadow:var(--xm-sh);padding:20px;min-width:0;
  transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease;
}
.xm-vcard:hover{transform:translateY(-3px);box-shadow:var(--xm-sh-lg);border-color:var(--xm-gold-ln)}
.xm-vcard.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(300px circle at var(--mx,50%) var(--my,50%),var(--xm-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.xm-vcard.has-spot:hover::after{opacity:1}
.xm-vcard>*{position:relative;z-index:1}

.xm-vcard.is-shuttle{
  grid-column:1 / -1;flex-direction:row;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;
  background:linear-gradient(135deg,var(--xm-red-soft),var(--xm-gold-soft) 72%),var(--xm-card);
  border:1px solid var(--xm-red-ln);
}
.xm-vcard.is-shuttle:hover{border-color:var(--xm-red)}
.xm-vcard-k{
  display:inline-flex;align-items:center;gap:6px;
  font-size:.78em;font-weight:800;letter-spacing:.08em;color:var(--xm-gold);margin:0 0 10px;
}
.xm-pulse{
  position:relative;display:inline-block;width:6px;height:6px;border-radius:50%;
  background:var(--xm-red);margin-left:2px;flex-shrink:0;
}
.xm-pulse::after{
  content:'';position:absolute;inset:0;border-radius:50%;background:var(--xm-red);
  animation:xm-pulse-ring 2.2s cubic-bezier(.22,1,.36,1) infinite;
}
.xm-vcard-v{font-family:var(--xm-serif);font-size:1.05em;font-weight:800;line-height:1.5;margin:0;color:var(--xm-ink)}
.xm-vcard-sub{font-size:.86em;color:var(--xm-ink2);margin:6px 0 0;line-height:1.55}
.xm-vcard-foot{margin-top:auto;padding-top:16px}

.xm-vbtn{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;
  font-size:.84em;font-weight:750;text-decoration:none;white-space:nowrap;
  color:var(--xm-red);background:var(--xm-red-soft);border:1px solid var(--xm-red-ln);
  transition:transform .14s ease,background .15s ease;
}
.xm-vbtn .xm-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.xm-vbtn:hover{transform:translateY(-1px)}
.xm-vbtn:hover .xm-ico{transform:translateX(3px)}

.xm-shuttle-btn{
  display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 18px;border-radius:8px;
  background:var(--xm-red);color:#fff9f2;font-weight:750;font-size:.9em;text-decoration:none;
  white-space:nowrap;box-shadow:0 4px 12px rgba(139,26,34,.22);
  transition:transform .16s cubic-bezier(.22,1,.36,1),opacity .15s;
}
.xm-shuttle-btn:hover{transform:translateY(-1px);opacity:.94}
.xm-shuttle-btn:active{transform:scale(.97)}

.xm-tels{display:flex;flex-direction:column;gap:8px}
.xm-tels a{
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  padding:7px 12px;border-radius:8px;font-size:.86em;font-weight:700;text-decoration:none;
  color:var(--xm-ink);background:var(--xm-subtle);border:1px solid var(--xm-hairline);
  font-variant-numeric:tabular-nums;transition:border-color .16s,color .16s,transform .16s;
}
.xm-tels a:hover{border-color:var(--xm-red-ln);color:var(--xm-red);transform:translateX(2px)}

@media(min-width:640px) and (max-width:959px){
  .xm-venue-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .xm-vcard.is-shuttle{grid-column:auto;flex-direction:column;align-items:stretch;justify-content:flex-start}
}
@media(max-width:639px){
  .xm-venue-grid{grid-template-columns:1fr;gap:12px}
  .xm-vcard.is-shuttle{flex-direction:column;align-items:flex-start}
}

/* ── 6. 海报原图画廊（桌面4列 / iPad与手机2x2 + 悬浮推镜）── */
.xm-posters{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
@media(max-width:959px){.xm-posters{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}}
@media(max-width:359px){.xm-posters{grid-template-columns:1fr}}

.xm-poster{
  display:flex;flex-direction:column;width:100%;padding:0;text-align:left;font:inherit;color:inherit;
  background:var(--xm-card);border:1px solid var(--xm-hairline);border-radius:16px;
  overflow:hidden;box-shadow:var(--xm-sh);cursor:pointer;user-select:none;
  transition:transform .26s cubic-bezier(.22,1,.36,1),box-shadow .26s ease,border-color .24s ease;
}
.xm-poster:hover{transform:translateY(-4px);box-shadow:var(--xm-sh-lg);border-color:var(--xm-gold-ln)}
.xm-poster:focus-visible{outline:2px solid var(--xm-gold);outline-offset:2px}
.xm-poster:active{transform:translateY(-1px) scale(.99)}
.xm-poster-frame{
  aspect-ratio:1414 / 2000;width:100%;padding:0;background:var(--xm-subtle);
  display:flex;align-items:center;justify-content:center;overflow:hidden;
}
.xm-poster-frame img{
  display:block;width:100%!important;height:100%!important;object-fit:contain!important;
  border-radius:0!important;box-shadow:none!important;
  transition:transform .36s cubic-bezier(.22,1,.36,1);
}
.xm-poster:hover .xm-poster-frame img{transform:scale(1.035)}
.xm-poster-cap{
  display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding:11px 13px;border-top:1px solid var(--xm-hairline);
  font-size:.82em;font-weight:700;color:var(--xm-ink2);
}
.xm-poster-cap-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xm-poster-cap-ico{color:var(--xm-red);display:inline-flex;flex-shrink:0;transition:transform .22s ease}
.xm-poster:hover .xm-poster-cap-ico{transform:scale(1.16)}

/* ── 7. 建筑感极简页脚（隔离宿主 footer 样式）── */
.xm-footer{
  margin-top:36px;padding:26px 16px 6px;border:0;border-top:1px solid var(--xm-hairline);
  background:transparent!important;text-align:center;color:var(--xm-ink2);
}
.xm-footer-mark{display:inline-flex;color:var(--xm-gold);margin-bottom:10px}
.xm-footer-cn{font-family:var(--xm-serif);font-size:1.08em;font-weight:900;color:var(--xm-red);margin:0 0 3px;letter-spacing:.06em}
.xm-footer-it{font-size:.82em;color:var(--xm-ink2);margin:0 0 6px}
.xm-footer-meta{font-size:.78em;color:var(--xm-ink3);letter-spacing:.12em;margin:0}

/* ── Toast（仅日历下载提示）── */
#xm-toast{
  position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(16px);
  z-index:999200;padding:10px 18px;border-radius:8px;
  background:rgba(28,20,18,.94);color:#fff8ee;font-size:.86em;font-weight:700;
  box-shadow:0 12px 30px rgba(0,0,0,.32);opacity:0;pointer-events:none;
  transition:opacity .2s ease,transform .2s ease;max-width:calc(100vw - 28px);text-align:center;
}
#xm-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}

/* ── Lightbox Modal ── */
html.xm-lock,html.xm-lock body{overflow:hidden!important}
#xm-overlay{
  position:fixed;inset:0;background:var(--xm-bk);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  z-index:999000;display:none;
}
#xm-overlay.open{display:block;animation:xm-fade .2s ease}
@keyframes xm-fade{from{opacity:0}to{opacity:1}}
#xm-modal{
  position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);
  width:min(900px,calc(100vw - 20px));height:min(90vh,860px);
  background:var(--xm-bg);color:var(--xm-ink);border:1px solid var(--xm-border-md);
  border-radius:16px;box-shadow:0 48px 140px rgba(0,0,0,.5);overflow:hidden;
  z-index:999001;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
#xm-modal.open{display:flex;flex-direction:column;animation:xm-pop .24s cubic-bezier(.2,.8,.2,1)}
@keyframes xm-pop{from{opacity:0;transform:translate(-50%,-48%) scale(.96)}to{opacity:1;transform:translate(-50%,-50%) scale(1)}}
.xm-m-head{
  display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--xm-hairline);
  background:var(--xm-glass);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
}
.xm-m-title{
  flex:1;min-width:0;font-family:var(--xm-serif);font-weight:800;font-size:1em;
  color:var(--xm-red);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.xm-m-idx{font-size:.82em;font-weight:750;color:var(--xm-ink2);flex-shrink:0;font-variant-numeric:tabular-nums}
.xm-m-close{
  flex-shrink:0;width:34px;height:34px;border-radius:8px;border:1px solid var(--xm-border-md);
  background:var(--xm-subtle);color:var(--xm-ink2);cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;
  transition:color .15s,border-color .15s,transform .12s;
}
.xm-m-close:hover{color:var(--xm-ink);border-color:var(--xm-red-ln)}
.xm-m-close:active{transform:scale(.94)}
.xm-m-stage{
  position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;
  padding:16px 56px;background:var(--xm-subtle);
}
.xm-m-stage img{
  max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;
  border-radius:10px;box-shadow:0 10px 32px rgba(0,0,0,.25);
}
.xm-m-stage img.is-swapping{animation:xm-img-swap .26s cubic-bezier(.22,1,.36,1) both}
.xm-m-nav{
  position:absolute;top:50%;transform:translateY(-50%);width:38px;height:38px;border-radius:8px;
  border:1px solid var(--xm-border-md);background:var(--xm-glass);color:var(--xm-ink);
  cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  box-shadow:var(--xm-sh);transition:border-color .15s,color .15s,transform .15s;
}
.xm-m-nav:hover{border-color:var(--xm-red-ln);color:var(--xm-red)}
.xm-m-prev{left:10px}
.xm-m-next{right:10px}
.xm-m-foot{
  display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;
  padding:12px 18px;border-top:1px solid var(--xm-hairline);background:var(--xm-card);
}
.xm-m-link{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 16px;border-radius:8px;
  background:var(--xm-red);color:#fff9f2;font-size:.86em;font-weight:750;text-decoration:none;
}
.xm-m-link .xm-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.xm-m-link:hover .xm-ico{transform:translateX(3px)}
@media(max-width:639px){
  #xm-modal{left:0;top:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:none}
  #xm-modal.open{animation:xm-sheet .24s cubic-bezier(.2,.8,.2,1)}
  @keyframes xm-sheet{from{opacity:0;transform:translateY(4%)}to{opacity:1;transform:none}}
  .xm-m-stage{padding:12px 10px}
  .xm-m-nav{width:34px;height:34px;opacity:.92}
  .xm-m-prev{left:8px}
  .xm-m-next{right:8px}
}

/* ── Content Detail Modal (诗歌 / 讲道 / 直播回放) ── */
#xm-detail-overlay{
  position:fixed;inset:0;background:var(--xm-bk);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  z-index:999010;display:none;
}
#xm-detail-overlay.open{display:block;animation:xm-fade .2s ease}
#xm-detail-modal{
  position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);
  width:min(820px,calc(100vw - 20px));max-height:min(90vh,860px);
  background:var(--xm-bg);color:var(--xm-ink);border:1px solid var(--xm-border-md);
  border-radius:16px;box-shadow:0 48px 140px rgba(0,0,0,.5);overflow:hidden;
  z-index:999011;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
#xm-detail-modal.open{display:flex;flex-direction:column;animation:xm-pop .24s cubic-bezier(.2,.8,.2,1)}
.xm-d-body{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:22px}
@media(max-width:639px){
  #xm-detail-modal{left:0;top:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:none}
  #xm-detail-modal.open{animation:xm-sheet .24s cubic-bezier(.2,.8,.2,1)}
  .xm-d-body{padding:16px 14px 32px}
}
.xm-d-meta{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.xm-d-chip{
  display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:6px;
  background:var(--xm-subtle);border:1px solid var(--xm-hairline);color:var(--xm-ink2);
  font-size:.8em;font-weight:700;
}
.xm-d-title{font-family:var(--xm-serif);font-size:1.38em;font-weight:900;color:var(--xm-red);margin:0 0 4px;line-height:1.4}
.xm-d-sub{font-family:var(--xm-serif);color:var(--xm-gold);font-weight:750;margin:0 0 18px;font-size:.94em}
.xm-d-block{
  background:var(--xm-card);border:1px solid var(--xm-hairline);border-radius:16px;
  padding:16px 18px;margin-bottom:13px;box-shadow:var(--xm-sh);
}
.xm-d-block:last-child{margin-bottom:0}
.xm-d-bt{font-size:.78em;font-weight:800;letter-spacing:.08em;color:var(--xm-gold);margin:0 0 10px}
.xm-d-scripture{font-family:var(--xm-serif);font-weight:750;margin:0;color:var(--xm-ink)}
.xm-d-keyverse{
  margin:0;padding:13px 16px;border-left:2.5px solid var(--xm-gold);
  background:var(--xm-gold-soft);border-radius:0 10px 10px 0;
  font-family:var(--xm-serif);font-weight:700;line-height:1.9;color:var(--xm-ink);
}
.xm-d-outline{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.xm-d-outline li{position:relative;padding-left:1.1em;line-height:1.78}
.xm-d-outline li::before{content:'';position:absolute;left:0;top:.72em;width:5px;height:5px;border-radius:50%;background:var(--xm-gold)}
.xm-d-questions{margin:0;padding-left:1.35em;display:flex;flex-direction:column;gap:10px}
.xm-d-questions li{line-height:1.78}
.xm-d-questions li::marker{color:var(--xm-red);font-weight:800}
.xm-d-audio{width:100%;margin-top:4px}
.xm-d-link{
  display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 16px;border-radius:8px;
  background:var(--xm-red);color:#fff9f2;font-size:.86em;font-weight:750;text-decoration:none;
}
.xm-d-link:hover{opacity:.92}
.xm-d-empty{
  padding:28px 20px;border-radius:16px;text-align:center;
  background:var(--xm-card);border:1px solid var(--xm-gold-ln);color:var(--xm-ink2);
}
.xm-d-empty-ico{display:inline-flex;color:var(--xm-gold);margin-bottom:10px}
.xm-d-empty-t{font-family:var(--xm-serif);font-size:1.06em;font-weight:800;color:var(--xm-ink);margin:0 0 6px}
.xm-d-empty-p{margin:0 auto;max-width:480px;font-size:.9em;line-height:1.8}
.xm-video-wrap{
  position:relative;width:100%;aspect-ratio:16 / 9;border-radius:10px;overflow:hidden;
  background:#000;border:1px solid var(--xm-hairline);margin-bottom:14px;
}
.xm-video-wrap iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.xm-song-list{display:flex;flex-direction:column;gap:12px}
.xm-song-item{background:var(--xm-card);border:1px solid var(--xm-hairline);border-radius:14px;padding:15px 17px}
.xm-song-item h4{font-family:var(--xm-serif);font-size:1.04em;font-weight:800;color:var(--xm-red);margin:0 0 4px}
.xm-song-item p{margin:0;color:var(--xm-ink2);font-size:.9em;white-space:pre-line;line-height:1.8}

/* ── Loading / error ── */
.xm-loading,.xm-error{text-align:center;padding:60px 20px;color:var(--xm-ink2)}
.xm-error{color:var(--xm-red)}
`;
    document.head.appendChild(style);
  }

  /* ══════════════ 阅读进度条 ══════════════ */
  function ensureProgressBar() {
    var bar = document.getElementById('xm-progress');
    if (!bar) {
      bar = el('div', { id: 'xm-progress', 'aria-hidden': 'true' });
      document.body.appendChild(bar);
    }
    if (_progressBound) return;
    _progressBound = true;

    var raf = 0;
    function update() {
      raf = 0;
      var doc = document.documentElement;
      var max = Math.max(1, doc.scrollHeight - window.innerHeight);
      var ratio = Math.max(0, Math.min(1, (window.scrollY || doc.scrollTop || 0) / max));
      bar.style.transform = 'scaleX(' + ratio.toFixed(4) + ')';
    }
    function scheduleUpdate() {
      if (!raf) raf = requestAnimationFrame(update);
    }
    window.addEventListener('scroll', scheduleUpdate, { passive: true });
    registerResize(scheduleUpdate);
    scheduleUpdate();
  }

  /* ══════════════ 滚动渐显（结束后释放 transform 以保证悬浮动效）══════════════ */
  var _obs = null;
  function reveal(node, idx, stepMs) {
    var step = typeof stepMs === 'number' ? stepMs : 55;
    node.classList.add('xm-reveal');
    if (typeof idx === 'number') node.style.animationDelay = Math.min(idx * step, 240) + 'ms';

    node.addEventListener('animationend', function onEnd(e) {
      if (e.target !== node) return;
      node.classList.remove('xm-reveal', 'in');
      node.classList.add('xm-revealed');
      node.style.animationDelay = '';
      node.removeEventListener('animationend', onEnd);
    });

    if (!_obs && 'IntersectionObserver' in window) {
      _obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          e.target.classList.add('in');
          _obs.unobserve(e.target);
        });
      }, { threshold: 0.01, rootMargin: '120px 0px 120px 0px' });
    }
    if (_obs) _obs.observe(node);
    else node.classList.add('xm-revealed');
    return node;
  }

  /* ══════════════ Toast ══════════════ */
  function showToast(msg) {
    var toast = document.getElementById('xm-toast');
    if (!toast) {
      toast = el('div', { id: 'xm-toast', role: 'status', 'aria-live': 'polite' });
      document.body.appendChild(toast);
    }
    toast.textContent = msg;
    toast.classList.add('show');
    if (_toastTimer) clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () {
      toast.classList.remove('show');
    }, 2600);
  }

  /* ══════════════ Lightbox Modal ══════════════ */
  var _overlay = null, _modal = null, _mTitle = null, _mIdx = null, _mImg = null, _mLink = null;
  var _posters = [], _activePosterIdx = 0, _lastTrigger = null;

  function ensureModal() {
    if (_modal) return;
    _overlay = el('div', { id: 'xm-overlay' });
    _modal = el('div', { id: 'xm-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '海报预览' });
    _mTitle = div('xm-m-title');
    _mIdx = div('xm-m-idx');
    var closeBtn = el('button', { class: 'xm-m-close', type: 'button', 'aria-label': '关闭预览' }, [svgIcon('close', 17)]);

    var prevBtn = el('button', { class: 'xm-m-nav xm-m-prev', type: 'button', 'aria-label': '上一张' }, [svgIcon('chevL', 18)]);
    var nextBtn = el('button', { class: 'xm-m-nav xm-m-next', type: 'button', 'aria-label': '下一张' }, [svgIcon('chevR', 18)]);
    _mImg = el('img', { alt: '活动海报' });
    var stage = div('xm-m-stage', [prevBtn, _mImg, nextBtn]);

    _mLink = el('a', { class: 'xm-m-link', target: '_blank', rel: 'noopener noreferrer' }, [
      el('span', { text: '打开原图' }),
      svgIcon('arrow', 15)
    ]);
    var hint = el('span', { style: 'font-size:.82em;color:var(--xm-ink2)', text: '左右方向键切换 · ESC 关闭' });
    var foot = div('xm-m-foot', [hint, _mLink]);

    _modal.appendChild(div('xm-m-head', [_mTitle, _mIdx, closeBtn]));
    _modal.appendChild(stage);
    _modal.appendChild(foot);
    document.body.appendChild(_overlay);
    document.body.appendChild(_modal);

    closeBtn.addEventListener('click', function () { closeModal(false); });
    _overlay.addEventListener('click', function () { closeModal(false); });
    prevBtn.addEventListener('click', function () { stepModal(-1); });
    nextBtn.addEventListener('click', function () { stepModal(1); });
    document.addEventListener('keydown', function (e) {
      if (!_modal.classList.contains('open')) return;
      if (e.key === 'Escape') closeModal(false);
      else if (e.key === 'ArrowLeft') stepModal(-1);
      else if (e.key === 'ArrowRight') stepModal(1);
    });
  }

  function renderModalPoster() {
    if (!_posters.length) return;
    var p = _posters[_activePosterIdx];
    var url = resolveAsset(p.url);
    _mTitle.textContent = p.label || '海报原图';
    _mIdx.textContent = (_activePosterIdx + 1) + ' / ' + _posters.length;
    _mImg.classList.remove('is-swapping');
    void _mImg.offsetWidth;
    _mImg.src = url;
    _mImg.alt = p.label || '海报原图';
    _mImg.classList.add('is-swapping');
    _mLink.href = url;
  }

  function stepModal(delta) {
    if (!_posters.length) return;
    _activePosterIdx = (_activePosterIdx + delta + _posters.length) % _posters.length;
    renderModalPoster();
  }

  function openPosterModal(idx, trigger) {
    closeDetailModal(true);
    ensureModal();
    _activePosterIdx = idx || 0;
    _lastTrigger = trigger || null;
    renderModalPoster();
    _overlay.classList.add('open');
    _modal.classList.add('open');
    document.documentElement.classList.add('xm-lock');
    var closeBtn = _modal.querySelector('.xm-m-close');
    if (closeBtn) requestAnimationFrame(function () { closeBtn.focus(); });
  }

  function closeModal(silent) {
    if (!_modal) return;
    _overlay.classList.remove('open');
    _modal.classList.remove('open');
    if (silent !== true) {
      document.documentElement.classList.remove('xm-lock');
      if (_lastTrigger && typeof _lastTrigger.focus === 'function') {
        _lastTrigger.focus();
      }
      _lastTrigger = null;
    }
  }

  /* ══════════════ Content Detail Modal (诗歌 / 讲道 / 直播回放) ══════════════ */
  var _dOverlay = null, _dModal = null, _dTitle = null, _dBody = null, _dTrigger = null;

  function ensureDetailModal() {
    if (_dModal) return;
    _dOverlay = el('div', { id: 'xm-detail-overlay' });
    _dModal = el('div', { id: 'xm-detail-modal', role: 'dialog', 'aria-modal': 'true' });
    _dTitle = div('xm-m-title');
    var closeBtn = el('button', { class: 'xm-m-close', type: 'button', 'aria-label': '关闭详情' }, [svgIcon('close', 17)]);
    _dBody = div('xm-d-body');

    _dModal.appendChild(div('xm-m-head', [_dTitle, closeBtn]));
    _dModal.appendChild(_dBody);
    document.body.appendChild(_dOverlay);
    document.body.appendChild(_dModal);

    closeBtn.addEventListener('click', function () { closeDetailModal(); });
    _dOverlay.addEventListener('click', function () { closeDetailModal(); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && _dModal && _dModal.classList.contains('open')) closeDetailModal();
    });
  }

  function openDetailModal(title, contentEl, trigger) {
    closeModal(true);
    ensureDetailModal();
    _dTrigger = trigger || null;
    _dTitle.textContent = title || '';
    _dBody.innerHTML = '';
    _dBody.appendChild(contentEl);
    _dBody.scrollTop = 0;
    _dOverlay.classList.add('open');
    _dModal.classList.add('open');
    document.documentElement.classList.add('xm-lock');
    requestAnimationFrame(function () {
      _dBody.scrollTop = 0;
      var closeBtn = _dModal.querySelector('.xm-m-close');
      if (closeBtn) closeBtn.focus();
    });
  }

  function closeDetailModal(silent) {
    if (!_dModal) return;
    _dOverlay.classList.remove('open');
    _dModal.classList.remove('open');
    if (silent !== true) {
      document.documentElement.classList.remove('xm-lock');
      if (_dTrigger && typeof _dTrigger.focus === 'function') {
        _dTrigger.focus();
      }
      _dTrigger = null;
    }
  }

  function safeExternalUrl(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return resolveAsset(s);
  }

  function extractYouTubeEmbed(url) {
    var s = String(url || '').trim();
    if (!s) return '';
    var m = s.match(/(?:youtube\.com\/(?:watch\?.*?v=|live\/|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
    if (m && m[1]) return 'https://www.youtube.com/embed/' + m[1] + '?rel=0';
    return '';
  }

  function buildWorshipDetail() {
    var w = C.worship || {};
    var wrap = div('');

    var meta = div('xm-d-meta');
    if (w.time) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('clock', 13), el('span', { text: w.time })]));
    if (w.title) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('music', 13), el('span', { text: w.title })]));
    if (meta.childNodes.length) wrap.appendChild(meta);

    var ids = w.songs || [];
    var custom = w.customSongs || [];

    if (ids.length) {
      var area = div('');
      wrap.appendChild(area);
      var key = ids.join(',');
      if (_songSetCache[key]) {
        area.appendChild(_songSetCache[key]);
      } else {
        area.appendChild(div('xm-d-empty', [
          el('span', { class: 'xm-d-empty-ico' }, [svgIcon('music', 24)]),
          el('p', { class: 'xm-d-empty-t', text: '正在加载诗歌与和弦谱...' })
        ]));
        ensureYouthEngine()
          .then(function () { return window.YouthEngine.buildSongSet(ids); })
          .then(function (songSetEl) {
            _songSetCache[key] = songSetEl;
            area.innerHTML = '';
            area.appendChild(songSetEl);
          })
          .catch(function (err) {
            area.innerHTML = '';
            area.appendChild(div('xm-d-empty', [
              el('p', { class: 'xm-d-empty-t', text: '诗歌加载失败' }),
              el('p', { class: 'xm-d-empty-p', text: err.message })
            ]));
          });
      }
      return wrap;
    }

    if (custom.length) {
      var list = div('xm-song-list');
      custom.forEach(function (song, idx) {
        var item = div('xm-song-item');
        item.appendChild(el('h4', { text: pad2(idx + 1) + ' · ' + (song.title || '诗歌') }));
        if (song.subtitle) item.appendChild(el('p', { style: 'color:var(--xm-gold);font-weight:700;margin-bottom:6px', text: song.subtitle }));
        if (song.lyrics) item.appendChild(el('p', { text: song.lyrics }));
        if (song.url) {
          var linkUrl = safeExternalUrl(song.url);
          if (linkUrl) {
            item.appendChild(el('p', { style: 'margin-top:10px' }, [
              el('a', { class: 'xm-d-link', href: linkUrl, target: '_blank', rel: 'noopener noreferrer' }, [
                el('span', { text: '查看歌谱 / 音频' }),
                svgIcon('external', 14)
              ])
            ]));
          }
        }
        list.appendChild(item);
      });
      wrap.appendChild(list);
      return wrap;
    }

    wrap.appendChild(div('xm-d-empty', [
      el('span', { class: 'xm-d-empty-ico' }, [buildStudioPad('slWorship', 'is-worship', true)]),
      el('p', { class: 'xm-d-empty-t', text: '敬拜诗歌歌单预留位置' }),
      el('p', { class: 'xm-d-empty-p', text: w.note || '敬拜诗歌歌单待公布，更新后可在此查看歌词与和弦谱。' })
    ]));
    return wrap;
  }

  function buildSermonDetail() {
    var s = C.sermon || {};
    var d = C.date || {};
    var sp = C.speaker || {};
    var wrap = div('');

    var meta = div('xm-d-meta');
    if (d.date || d.week) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('calendar', 13), el('span', { text: [d.date, d.week].filter(Boolean).join(' · ') })]));
    if (s.speaker || sp.name) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('mic', 13), el('span', { text: s.speaker || sp.name })]));
    if (meta.childNodes.length) wrap.appendChild(meta);

    wrap.appendChild(el('h3', { class: 'xm-d-title', text: s.title || (C.theme || '圣诞证道') }));
    if (s.subtitle) wrap.appendChild(el('p', { class: 'xm-d-sub', text: s.subtitle }));

    var hasContent = Boolean(
      s.scripture || s.keyVerse || (s.outline && s.outline.length) ||
      (s.questions && s.questions.length) || s.pptUrl || s.audioUrl
    );

    if (!hasContent) {
      wrap.appendChild(div('xm-d-empty', [
        el('span', { class: 'xm-d-empty-ico' }, [buildStudioPad('slSermon', 'is-sermon', true)]),
        el('p', { class: 'xm-d-empty-t', text: '讲道内容预留位置' }),
        el('p', { class: 'xm-d-empty-p', text: s.note || '讲道经文、信息大纲、思考问题与讲员 PPT 将于聚会前后陆续补充。' })
      ]));
      return wrap;
    }

    if (s.scripture) {
      wrap.appendChild(div('xm-d-block', [
        el('p', { class: 'xm-d-bt', text: '经文' }),
        el('p', { class: 'xm-d-scripture', text: s.scripture })
      ]));
    }
    if (s.keyVerse) {
      wrap.appendChild(div('xm-d-block', [
        el('p', { class: 'xm-d-bt', text: '主题金句' }),
        el('blockquote', { class: 'xm-d-keyverse', text: s.keyVerse })
      ]));
    }
    if (s.outline && s.outline.length) {
      var ul = el('ul', { class: 'xm-d-outline' });
      s.outline.forEach(function (pt) { ul.appendChild(el('li', { text: pt })); });
      wrap.appendChild(div('xm-d-block', [
        el('p', { class: 'xm-d-bt', text: '信息大纲' }),
        ul
      ]));
    }
    if (s.questions && s.questions.length) {
      var ol = el('ol', { class: 'xm-d-questions' });
      s.questions.forEach(function (q) { ol.appendChild(el('li', { text: q })); });
      wrap.appendChild(div('xm-d-block', [
        el('p', { class: 'xm-d-bt', text: '思考与小组分享' }),
        ol
      ]));
    }
    if (s.pptUrl) {
      var pptHref = safeExternalUrl(s.pptUrl);
      if (pptHref) {
        wrap.appendChild(div('xm-d-block', [
          el('p', { class: 'xm-d-bt', text: '讲员 PPT' }),
          el('a', { class: 'xm-d-link', href: pptHref, target: '_blank', rel: 'noopener noreferrer' }, [
            el('span', { text: '查看 / 下载讲义' }),
            svgIcon('external', 14)
          ])
        ]));
      }
    }
    if (s.audioUrl) {
      var audioHref = safeExternalUrl(s.audioUrl);
      if (audioHref) {
        var aud = el('audio', { class: 'xm-d-audio', controls: '', preload: 'none', src: audioHref });
        wrap.appendChild(div('xm-d-block', [
          el('p', { class: 'xm-d-bt', text: '讲道录音' }),
          aud
        ]));
      }
    }
    return wrap;
  }

  function buildBroadcastDetail() {
    var b = C.broadcast || {};
    var d = C.date || {};
    var wrap = div('');

    var meta = div('xm-d-meta');
    if (b.platform) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('play', 13), el('span', { text: b.platform })]));
    if (d.date || d.week) meta.appendChild(el('span', { class: 'xm-d-chip' }, [svgIcon('calendar', 13), el('span', { text: [d.date, d.week].filter(Boolean).join(' · ') })]));
    if (meta.childNodes.length) wrap.appendChild(meta);

    var targetUrl = b.status === 'live'
      ? (b.liveUrl || b.replayUrl || '')
      : (b.replayUrl || b.liveUrl || '');
    var embed = (b.embedUrl && /^https?:\/\//i.test(b.embedUrl)) ? b.embedUrl : extractYouTubeEmbed(targetUrl);
    var externalHref = safeExternalUrl(targetUrl);

    if (embed) {
      var frame = el('iframe', {
        src: embed,
        title: (C.title || '聚会') + ' 直播与回放',
        allow: 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture',
        allowfullscreen: '',
        loading: 'lazy'
      });
      wrap.appendChild(div('xm-video-wrap', [frame]));
      if (externalHref) {
        wrap.appendChild(el('a', { class: 'xm-d-link', href: externalHref, target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '在新窗口打开观看' }),
          svgIcon('external', 14)
        ]));
      }
      return wrap;
    }

    if (externalHref) {
      wrap.appendChild(div('xm-d-block', [
        el('p', { class: 'xm-d-bt', text: b.status === 'live' ? '线上直播入口' : '聚会录像回放' }),
        el('p', { style: 'margin:0 0 14px;color:var(--xm-ink2)', text: b.note || '点击下方按钮即可打开视频直播或聚会录像回放。' }),
        el('a', { class: 'xm-d-link', href: externalHref, target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: b.status === 'live' ? '进入直播间' : '打开录像回放' }),
          svgIcon('external', 14)
        ])
      ]));
      return wrap;
    }

    wrap.appendChild(div('xm-d-empty', [
      el('span', { class: 'xm-d-empty-ico' }, [buildStudioPad('slLive', 'is-live', true)]),
      el('p', { class: 'xm-d-empty-t', text: '直播与回放预留位置' }),
      el('p', { class: 'xm-d-empty-p', text: b.note || '直播入口与聚会完整录像回放将于当日及会后在此更新。' }),
      el('p', { class: 'xm-d-empty-p', style: 'margin-top:10px;color:var(--xm-gold);font-weight:700', text: '12月25日 礼拜五 · 13:30 敬拜开始 · 14:00 聚会开始' })
    ]));
    return wrap;
  }

  function openWorshipModal(trigger) {
    var w = C.worship || {};
    openDetailModal(w.title || '圣诞敬拜诗歌', buildWorshipDetail(), trigger);
  }

  function openSermonModal(trigger) {
    var s = C.sermon || {};
    openDetailModal('证道内容 · 《' + (s.title || C.theme || '无比的爱') + '》', buildSermonDetail(), trigger);
  }

  function openBroadcastModal(trigger) {
    var b = C.broadcast || {};
    openDetailModal(b.platform || '线上直播 · 聚会回放', buildBroadcastDetail(), trigger);
  }

  /* ══════════════ ICS 日历生成 ══════════════ */
  function icsEscape(str) {
    return String(str || '')
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r?\n/g, '\\n');
  }

  function downloadICS() {
    var d = C.date || {};
    var iso = String(d.iso || '2026-12-25').replace(/-/g, '');
    var start = String(d.start || '14:00').replace(/:/g, '') + '00';
    var end = String(d.end || '17:00').replace(/:/g, '') + '00';
    var v = C.venue || {};
    var sp = C.speaker || {};

    var descParts = [];
    if (C.theme) descParts.push('主题：' + C.theme);
    if (sp.name) descParts.push('讲员：' + sp.name);
    if (C.schedule && (C.schedule.items || []).length) {
      descParts.push('时间表：' + C.schedule.items.map(function (it) {
        return (it.time ? it.time + ' ' : '') + (it.event || '');
      }).join('；'));
    }
    if (v.parking) descParts.push('停车场：' + v.parking);
    if (v.shuttle && v.shuttle.display) descParts.push(v.shuttle.label + '：' + v.shuttle.display);

    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//CECP Padova//Christmas Event//ZH',
      'CALSCALE:GREGORIAN',
      'BEGIN:VTIMEZONE',
      'TZID:Europe/Rome',
      'BEGIN:STANDARD',
      'DTSTART:19701025T030000',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'TZNAME:CET',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:' + iso + '-christmas@cecp.it',
      'DTSTAMP:20261201T000000Z',
      'DTSTART;TZID=Europe/Rome:' + iso + 'T' + start,
      'DTEND;TZID=Europe/Rome:' + iso + 'T' + end,
      'SUMMARY:' + icsEscape((C.title || '圣诞福音布道会') + (C.theme ? ' · ' + C.theme : '')),
      'LOCATION:' + icsEscape(v.address || ''),
      'DESCRIPTION:' + icsEscape(descParts.join('\n')),
      'END:VEVENT',
      'END:VCALENDAR'
    ];

    var blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'cecp-christmas-' + (d.iso || '2026-12-25') + '.ics';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    showToast('已生成日程文件 (.ics)');
  }

  /* ══════════════ 1. Hero ══════════════ */
  function scrollToSection(id) {
    var target = document.getElementById(id);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function buildSnowLayer() {
    var layer = div('xm-snow');
    layer.setAttribute('aria-hidden', 'true');
    var specs = [
      /* 远景微雪 */
      { left: '4%', size: 2.5, dur: 13.5, delay: -3.2, op: 0.42, dx: 10 },
      { left: '15%', size: 3.0, dur: 14.8, delay: -8.5, op: 0.38, dx: -11 },
      { left: '27%', size: 2.5, dur: 12.6, delay: -1.8, op: 0.46, dx: 12 },
      { left: '39%', size: 3.5, dur: 14.2, delay: -10.4, op: 0.40, dx: -9 },
      { left: '53%', size: 3.0, dur: 13.0, delay: -5.6, op: 0.44, dx: 11 },
      { left: '65%', size: 2.5, dur: 15.0, delay: -11.2, op: 0.39, dx: -12 },
      { left: '78%', size: 3.5, dur: 12.8, delay: -4.1, op: 0.45, dx: 10 },
      { left: '91%', size: 3.0, dur: 14.0, delay: -7.7, op: 0.42, dx: -10 },
      /* 中景柔雪 */
      { left: '9%', size: 4.5, dur: 10.6, delay: -6.2, op: 0.62, dx: -16 },
      { left: '21%', size: 4.0, dur: 11.4, delay: -2.4, op: 0.58, dx: 17 },
      { left: '34%', size: 5.0, dur: 9.8, delay: -7.9, op: 0.66, dx: -15 },
      { left: '46%', size: 4.2, dur: 11.8, delay: -3.5, op: 0.56, dx: 18 },
      { left: '59%', size: 4.8, dur: 10.2, delay: -8.8, op: 0.64, dx: -16 },
      { left: '72%', size: 4.0, dur: 11.2, delay: -1.2, op: 0.60, dx: 15 },
      { left: '84%', size: 5.0, dur: 9.6, delay: -5.4, op: 0.68, dx: -18 },
      { left: '95%', size: 4.4, dur: 10.9, delay: -9.1, op: 0.58, dx: 14 },
      /* 近景亮雪 */
      { left: '12%', size: 6.0, dur: 8.4, delay: -1.9, op: 0.78, dx: 20 },
      { left: '30%', size: 6.5, dur: 9.1, delay: -5.7, op: 0.74, dx: -21 },
      { left: '49%', size: 5.8, dur: 7.9, delay: -3.0, op: 0.82, dx: 19 },
      { left: '68%', size: 6.8, dur: 8.8, delay: -6.8, op: 0.76, dx: -22 },
      { left: '81%', size: 5.6, dur: 7.6, delay: -0.9, op: 0.84, dx: 18 },
      { left: '93%', size: 6.2, dur: 9.3, delay: -4.6, op: 0.75, dx: -19 }
    ];
    specs.forEach(function (s) {
      var f = el('span', { class: 'xm-flake' });
      f.style.left = s.left;
      f.style.width = s.size + 'px';
      f.style.height = s.size + 'px';
      f.style.animationDuration = s.dur + 's';
      f.style.animationDelay = s.delay + 's';
      f.style.setProperty('--f-op', String(s.op));
      f.style.setProperty('--f-dx', s.dx + 'px');
      layer.appendChild(f);
    });
    return layer;
  }

  function bindHeroGlow(hero) {
    if (!hero || !isFinePointer()) return;
    hero.classList.add('has-ptr');
    var raf = 0;
    var lastE = null;
    hero.addEventListener('mousemove', function (e) {
      lastE = e;
      if (raf) return;
      raf = requestAnimationFrame(function () {
        raf = 0;
        if (!lastE) return;
        var r = hero.getBoundingClientRect();
        hero.style.setProperty('--hx', (lastE.clientX - r.left).toFixed(1) + 'px');
        hero.style.setProperty('--hy', (lastE.clientY - r.top).toFixed(1) + 'px');
      });
    });
  }

  function buildMetaCell(iconName, label, value, spanOnPhone) {
    var cell = div('xm-hero-cell' + (spanOnPhone ? ' is-span' : ''));
    cell.appendChild(el('span', { class: 'xm-hero-k' }, [
      svgIcon(iconName, 13),
      el('span', { text: label })
    ]));
    cell.appendChild(el('span', { class: 'xm-hero-v', text: value }));
    return cell;
  }

  function buildHero() {
    var hero = div('xm-hero');
    hero.appendChild(div('xm-hero-glow'));
    hero.appendChild(buildSnowLayer());
    hero.appendChild(div('xm-hero-frame'));
    bindHeroGlow(hero);

    var inner = div('xm-hero-in');
    var eyebrowParts = [];
    if (C.badge) eyebrowParts.push(el('span', { text: C.badge }));
    if (C.badge && C.church) eyebrowParts.push(el('span', { class: 'xm-hero-eyebrow-sep', text: '·' }));
    if (C.church) eyebrowParts.push(el('span', { text: C.church }));
    if (eyebrowParts.length) inner.appendChild(el('p', { class: 'xm-hero-eyebrow' }, eyebrowParts));

    inner.appendChild(el('h1', { class: 'xm-title', text: C.title || '' }));

    if (C.theme) {
      inner.appendChild(div('xm-theme-wrap', [
        div('xm-theme-line'),
        el('p', { class: 'xm-theme', text: C.theme }),
        div('xm-theme-line')
      ]));
    }

    var d = C.date || {};
    var sp = C.speaker || {};
    var metaGrid = div('xm-hero-meta');
    if (d.date || d.week) {
      metaGrid.appendChild(buildMetaCell('calendar', '日期', [d.date, d.week].filter(Boolean).join(' '), false));
    }
    if (d.time) {
      metaGrid.appendChild(buildMetaCell('clock', '时间', d.time, false));
    }
    if (sp.name) {
      metaGrid.appendChild(buildMetaCell('mic', sp.title || '讲员', sp.name, true));
    }
    if (metaGrid.childNodes.length) inner.appendChild(metaGrid);

    var actions = div('xm-actions');
    var progBtn = el('button', { class: 'xm-btn-hero is-gold', type: 'button' }, [
      svgIcon('list', 15),
      el('span', { text: '查看节目单' })
    ]);
    progBtn.addEventListener('click', function () { scrollToSection('xm-program'); });
    actions.appendChild(progBtn);

    var venueBtn = el('button', { class: 'xm-btn-hero', type: 'button' }, [
      svgIcon('pin', 15),
      el('span', { text: '交通与接送' })
    ]);
    venueBtn.addEventListener('click', function () { scrollToSection('xm-venue'); });
    actions.appendChild(venueBtn);

    var icsBtn = el('button', { class: 'xm-btn-hero', type: 'button' }, [
      svgIcon('calendar', 15),
      el('span', { text: '加入日历' })
    ]);
    icsBtn.addEventListener('click', downloadICS);
    actions.appendChild(icsBtn);

    inner.appendChild(actions);
    hero.appendChild(inner);

    var v = C.venue || {};
    var foot = div('xm-hero-foot');
    if (v.address) {
      foot.appendChild(el('span', { class: 'xm-hero-foot-item' }, [
        svgIcon('pin', 14),
        el('span', { text: '聚会地址：' }),
        el('a', { href: mapUrl(v.address), target: '_blank', rel: 'noopener noreferrer', text: v.address })
      ]));
    }
    if (v.parking) {
      foot.appendChild(el('span', { class: 'xm-hero-foot-item' }, [
        svgIcon('parking', 14),
        el('span', { text: '停车场：' }),
        el('a', { href: mapUrl(v.parking), target: '_blank', rel: 'noopener noreferrer', text: v.parking })
      ]));
    }
    if (C.churchIt) {
      foot.appendChild(el('span', { class: 'xm-hero-foot-it', text: C.churchIt }));
    }
    if (foot.childNodes.length) hero.appendChild(foot);

    return hero;
  }

  /* ══════════════ 2. 圣诞邀请函 ══════════════ */
  function buildInvitation() {
    var inv = C.invitation;
    if (!inv) return null;
    var sec = reveal(el('section', { class: 'xm-sec' }), 0);
    var box = div('xm-invite');
    if (inv.label) box.appendChild(el('span', { class: 'xm-invite-tag', text: inv.label }));
    if (inv.verse) box.appendChild(el('p', { class: 'xm-invite-verse', text: inv.verse }));
    if (inv.ref) box.appendChild(el('p', { class: 'xm-invite-ref', text: inv.ref }));
    box.appendChild(div('xm-invite-rule'));
    if (inv.note) box.appendChild(el('p', { class: 'xm-invite-note', text: inv.note }));
    bindCardTilt(box);
    sec.appendChild(box);
    return sec;
  }

  /* ══════════════ 3. 福音短文（安全 DOM 文本高亮）══════════════ */
  function renderHighlightedText(parent, text, highlights) {
    var segments = [String(text || '')];
    (highlights || []).forEach(function (phrase) {
      if (!phrase) return;
      var next = [];
      segments.forEach(function (seg) {
        if (typeof seg !== 'string') {
          next.push(seg);
          return;
        }
        var parts = seg.split(phrase);
        for (var i = 0; i < parts.length; i++) {
          if (parts[i]) next.push(parts[i]);
          if (i < parts.length - 1) next.push({ hl: phrase });
        }
      });
      segments = next;
    });

    segments.forEach(function (seg) {
      if (typeof seg === 'string') {
        parent.appendChild(document.createTextNode(seg));
      } else {
        parent.appendChild(el('span', { class: 'xm-hl', text: seg.hl }));
      }
    });
  }

  function buildArticle() {
    var art = C.article;
    if (!art || !(art.paragraphs || []).length) return null;

    var sec = el('section', { class: 'xm-sec' });
    var card = el('article', { class: 'xm-article' });

    var titleParts = String(art.title || '').trim().split(/\s+/);
    var titleEl = el('h2', { class: 'xm-article-title' });
    titleParts.forEach(function (part) {
      titleEl.appendChild(el('span', { class: 'xm-article-title-line', text: part }));
    });

    var aside = reveal(el('aside', { class: 'xm-article-aside' }, [
      el('span', { class: 'xm-article-kicker', text: '圣诞短文' }),
      titleEl,
      art.subtitle ? el('p', { class: 'xm-article-sub', text: art.subtitle }) : null,
      div('xm-article-rule'),
      el('p', { class: 'xm-article-note', text: '约 1:12 · 以马内利' })
    ]), 0);

    var body = div('xm-article-body');
    art.paragraphs.forEach(function (p, idx) {
      var text = typeof p === 'string' ? p : (p.text || '');
      var highlights = typeof p === 'string' ? [] : (p.highlights || []);
      var pEl = reveal(el('p', { class: 'xm-article-p' + (idx === 0 ? ' is-first' : '') }), idx, 45);
      renderHighlightedText(pEl, text, highlights);
      body.appendChild(pEl);
    });

    card.appendChild(div('xm-article-grid', [aside, body]));
    sec.appendChild(card);
    return sec;
  }

  /* ══════════════ 3.5 聚会时间表 ══════════════ */
  function parseSpan(t) {
    var m = String(t || '').match(/(\d{1,2}):(\d{2})(?:\s*[–\-~—]\s*(\d{1,2}):(\d{2}))?/);
    if (!m) return null;
    var s = (+m[1]) * 60 + (+m[2]);
    var e = m[3] ? (+m[3]) * 60 + (+m[4]) : s + 15;
    return [s, e];
  }

  function nowInfo() {
    var d = new Date();
    var iso = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    return { iso: iso, min: d.getHours() * 60 + d.getMinutes() };
  }

  function buildSchedule() {
    var sch = C.schedule;
    if (!sch || !(sch.items || []).length) return null;

    var d = C.date || {};
    var now = nowInfo();
    var isEventDay = Boolean(d.iso && d.iso === now.iso);

    var sec = el('section', { class: 'xm-sec', id: 'xm-schedule' });
    sec.appendChild(div('xm-sec-head', [
      div('', [
        el('h2', { class: 'xm-sec-title', text: '聚会时间表' }),
        el('p', { class: 'xm-sec-sub', text: sch.title || [d.date, d.week].filter(Boolean).join(' ') })
      ])
    ]));

    if (sch.note) {
      sec.appendChild(reveal(el('p', { class: 'xm-sch-note', text: sch.note }), 0));
    }

    var list = div('xm-tl-list');
    sch.items.forEach(function (item, idx) {
      var isProg = item.kind === 'program';
      var isWorship = Boolean(item.kind === 'worship' && C.worship);
      var isClickable = isProg || isWorship;
      var span = parseSpan(item.time);
      var isNow = Boolean(isEventDay && span && now.min >= span[0] && now.min < span[1]);

      var step = reveal(div('xm-tl-step' + (isProg ? ' is-program' : '') + (isNow ? ' is-now' : '')), idx, 65);
      step.appendChild(div('xm-tl-rail', [div('xm-tl-dot')]));

      var cardTag = isClickable ? 'button' : 'div';
      var cardAttrs = {
        class: 'xm-tl-card' + (isProg ? ' is-program' : '') + (isClickable ? ' is-clickable' : '') + (isNow ? ' is-now' : '')
      };
      if (isClickable) cardAttrs.type = 'button';
      var card = el(cardTag, cardAttrs);
      bindCardSpotlight(card);

      var top = div('xm-tl-top', [
        el('span', { class: 'xm-tl-time', text: item.time || '' })
      ]);
      if (isNow) {
        top.appendChild(el('span', { class: 'xm-tl-now', text: '进行中' }));
      }
      card.appendChild(top);
      card.appendChild(el('p', { class: 'xm-tl-event', text: item.event || '' }));

      if (isProg) {
        card.appendChild(el('span', { class: 'xm-tl-cue' }, [
          el('span', { text: '查看详细节目' }),
          svgIcon('arrow', 13)
        ]));
        card.addEventListener('click', function () {
          scrollToSection(item.target || 'xm-program');
        });
      } else if (isWorship) {
        card.appendChild(el('span', { class: 'xm-tl-cue is-muted' }, [
          el('span', { text: '查看敬拜诗歌' }),
          svgIcon('arrow', 13)
        ]));
        card.addEventListener('click', function () {
          openWorshipModal(card);
        });
      }

      step.appendChild(card);
      list.appendChild(step);
    });

    sec.appendChild(list);
    return sec;
  }

  /* ══════════════ 4. 圣诞聚会节目单（滑动胶囊 + 交错动画）══════════════ */
  var FILTERS = [
    { id: 'all', label: '全部' },
    { id: 'worship', label: '敬拜与证道' },
    { id: 'music', label: '歌唱与器乐' },
    { id: 'dance', label: '舞蹈与歌舞' },
    { id: 'drama', label: '相声与圣剧' }
  ];

  function matchesFilter(item, filterId) {
    if (filterId === 'all') return true;
    if (filterId === 'worship') return item.group === 'worship' || item.group === 'host';
    return item.group === filterId;
  }

  function buildProgramRow(item, isPrelude, animIdx) {
    var isWorshipPrelude = Boolean(isPrelude && item.group === 'worship' && C.worship);
    var row = el(isWorshipPrelude ? 'button' : 'div', isWorshipPrelude
      ? { class: 'xm-prog-row xm-row-in is-link', type: 'button' }
      : { class: 'xm-prog-row xm-row-in' });
    row.style.animationDelay = Math.min((animIdx || 0) * 24, 240) + 'ms';
    row.appendChild(el('span', { class: 'xm-prog-num', text: isPrelude ? String(item.num || '序') : pad2(item.num) }));
    row.appendChild(el('span', { class: 'xm-prog-name', text: item.title || '' }));
    if (isWorshipPrelude) {
      row.appendChild(el('span', { class: 'xm-prog-tag', text: '查看诗歌 ›' }));
      row.addEventListener('click', function () {
        openWorshipModal(row);
      });
    } else if (item.category) {
      row.appendChild(el('span', { class: 'xm-prog-tag', text: item.category }));
    }
    return row;
  }

  function buildGridPanel(title, sub, entries, options) {
    var opts = options || {};
    var offset = opts.animOffset || 0;
    var panel = div('xm-prog-panel');
    panel.appendChild(div('xm-prog-phead', [
      el('h3', { class: 'xm-prog-ptitle', text: title }),
      sub ? el('span', { class: 'xm-prog-psub', text: sub }) : null
    ]));

    var grid = div('xm-prog-grid is-2col' + (opts.isPrelude ? ' is-prelude' : '') + (opts.colFlow ? ' is-colflow' : ''));
    var count = entries.length;
    var rows = Math.ceil(count / 2);
    if (opts.colFlow && count > 1) {
      grid.style.gridTemplateRows = 'repeat(' + rows + ', auto)';
    }

    entries.forEach(function (entry, idx) {
      var row = buildProgramRow(entry.item, entry.prelude, offset + idx);
      if (opts.colFlow) {
        var col = Math.floor(idx / rows);
        var rowIdx = idx % rows;
        if (col === 0) row.classList.add('has-r');
        if (rowIdx < rows - 1 && idx + 1 < count) row.classList.add('has-b');
      } else {
        if (idx % 2 === 0 && idx + 1 < count) row.classList.add('has-r');
        var totalRows = Math.ceil(count / 2);
        var curRow = Math.floor(idx / 2);
        if (curRow < totalRows - 1) row.classList.add('has-b');
      }
      grid.appendChild(row);
    });

    panel.appendChild(grid);
    return panel;
  }

  function buildSermonBand(item, animIdx) {
    var sp = C.speaker || {};
    var hasSermon = Boolean(C.sermon);
    var titleText = (item.title || '证道') + (C.theme ? ' · 《' + C.theme + '》' : '');
    var subText = sp.name ? '讲员：' + sp.name : (item.subtitle || '');

    var band = el(hasSermon ? 'button' : 'div', hasSermon
      ? { class: 'xm-sermon-band xm-row-in is-clickable', type: 'button' }
      : { class: 'xm-sermon-band xm-row-in' });
    band.style.animationDelay = Math.min((animIdx || 0) * 24, 240) + 'ms';
    bindCardSpotlight(band);

    var left = div('xm-sermon-left', [
      el('span', { class: 'xm-sermon-num', text: pad2(item.num) })
    ]);
    var body = div('xm-sermon-body', [
      el('p', { class: 'xm-sermon-kicker', text: 'GOSPEL MESSAGE · 核心福音信息' }),
      el('h3', { class: 'xm-sermon-title', text: titleText }),
      subText ? el('p', { class: 'xm-sermon-sub', text: subText }) : null
    ]);
    band.appendChild(left);
    band.appendChild(body);
    if (hasSermon) {
      band.appendChild(el('span', { class: 'xm-sermon-badge' }, [
        el('span', { text: '查看讲道内容' }),
        svgIcon('arrow', 13)
      ]));
      band.addEventListener('click', function () {
        openSermonModal(band);
      });
    } else if (item.category) {
      band.appendChild(el('span', { class: 'xm-sermon-badge', text: item.category }));
    }
    return band;
  }

  function buildProgram() {
    var prog = C.program;
    if (!prog) return null;

    var prelude = prog.prelude || [];
    var items = prog.items || [];

    var sec = el('section', { class: 'xm-sec', id: 'xm-program' });
    var head = div('xm-sec-head xm-prog-top');
    head.appendChild(div('', [
      el('h2', { class: 'xm-sec-title', text: '圣诞聚会节目单' }),
      el('p', { class: 'xm-sec-sub', text: '序幕 ' + prelude.length + ' 项 · 节目 ' + items.length + ' 项（含福音证道）' })
    ]));

    var activeFilter = 'all';
    var tabs = div('xm-tabs');
    var pill = el('span', { class: 'xm-tab-pill', 'aria-hidden': 'true' });
    tabs.appendChild(pill);

    var stack = div('xm-prog-stack');
    var tabButtons = [];
    var activeBtnRef = null;

    function moveTabPill(targetBtn, immediate) {
      if (!targetBtn || !pill) return;
      var w = targetBtn.offsetWidth;
      var x = targetBtn.offsetLeft;
      if (!w) return;
      if (immediate) {
        pill.style.transition = 'none';
      }
      pill.style.width = w + 'px';
      pill.style.transform = 'translateX(' + x + 'px)';
      pill.classList.add('is-ready');
      if (immediate) {
        void pill.offsetWidth;
        pill.style.transition = '';
      }
    }

    function renderProgramList() {
      stack.innerHTML = '';

      if (activeFilter === 'all') {
        var cursor = 0;
        if (prelude.length) {
          stack.appendChild(buildGridPanel(
            '序幕 · 敬拜与主持',
            '开场预备',
            prelude.map(function (it) { return { item: it, prelude: true }; }),
            { isPrelude: true, colFlow: false, animOffset: cursor }
          ));
          cursor += prelude.length;
        }

        var part1 = [];
        var sermon = null;
        var part2 = [];
        items.forEach(function (it) {
          if (it.kind === 'sermon') sermon = it;
          else if (!sermon) part1.push(it);
          else part2.push(it);
        });

        if (part1.length) {
          stack.appendChild(buildGridPanel(
            '上半场',
            pad2(part1[0].num) + ' – ' + pad2(part1[part1.length - 1].num),
            part1.map(function (it) { return { item: it, prelude: false }; }),
            { colFlow: true, animOffset: cursor }
          ));
          cursor += part1.length;
        }
        if (sermon) {
          stack.appendChild(buildSermonBand(sermon, cursor));
          cursor += 1;
        }
        if (part2.length) {
          stack.appendChild(buildGridPanel(
            '下半场',
            pad2(part2[0].num) + ' – ' + pad2(part2[part2.length - 1].num),
            part2.map(function (it) { return { item: it, prelude: false }; }),
            { colFlow: true, animOffset: cursor }
          ));
        }
      } else {
        var regular = [];
        var sermonMatched = null;
        prelude.forEach(function (it) {
          if (matchesFilter(it, activeFilter)) regular.push({ item: it, prelude: true });
        });
        items.forEach(function (it) {
          if (!matchesFilter(it, activeFilter)) return;
          if (it.kind === 'sermon') sermonMatched = it;
          else regular.push({ item: it, prelude: false });
        });

        var currentTab = FILTERS.filter(function (f) { return f.id === activeFilter; })[0];
        var totalCount = regular.length + (sermonMatched ? 1 : 0);
        if (regular.length) {
          stack.appendChild(buildGridPanel(
            currentTab ? currentTab.label : '筛选结果',
            '共 ' + totalCount + ' 项',
            regular,
            { isPrelude: activeFilter === 'worship' && regular.length <= 2, colFlow: false, animOffset: 0 }
          ));
        }
        if (sermonMatched) {
          stack.appendChild(buildSermonBand(sermonMatched, regular.length));
        }
      }
    }

    FILTERS.forEach(function (f) {
      var btn = el('button', {
        class: 'xm-tab',
        type: 'button',
        'aria-pressed': f.id === activeFilter ? 'true' : 'false',
        text: f.label
      });
      if (f.id === activeFilter) activeBtnRef = btn;
      btn.addEventListener('click', function () {
        activeFilter = f.id;
        activeBtnRef = btn;
        tabButtons.forEach(function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        moveTabPill(btn, false);
        if (tabs.scrollWidth > tabs.clientWidth + 2 && typeof btn.scrollIntoView === 'function') {
          btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        }
        renderProgramList();
      });
      tabButtons.push(btn);
      tabs.appendChild(btn);
    });

    head.appendChild(tabs);
    sec.appendChild(head);
    renderProgramList();
    sec.appendChild(reveal(stack, 0));

    requestAnimationFrame(function () {
      moveTabPill(activeBtnRef, true);
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        moveTabPill(activeBtnRef, true);
      });
    }
    registerResize(function () {
      moveTabPill(activeBtnRef, true);
    });

    return sec;
  }

  /* ══════════════ 4.5 敬拜 · 讲道 · 直播回放 ══════════════ */
  function buildStudioPad(iconName, variant, large) {
    return el('span', {
      class: 'xm-sl-pad ' + variant + (large ? ' is-lg' : ''),
      'aria-hidden': 'true'
    }, [svgIcon(iconName, large ? 22 : 17)]);
  }

  function buildResources() {
    if (!C.worship && !C.sermon && !C.broadcast) return null;

    var sec = el('section', { class: 'xm-sec', id: 'xm-resources' });
    sec.appendChild(div('xm-sec-head', [
      div('', [
        el('h2', { class: 'xm-sec-title', text: '敬拜 · 讲道 · 直播回放' }),
        el('p', { class: 'xm-sec-sub', text: '已预留敬拜诗歌本、证道大纲笔记与线上直播回放入口，相关信息将同步更新' })
      ])
    ]));

    var grid = div('xm-res-grid');
    var idx = 0;

    if (C.worship) {
      var w = C.worship;
      var wCount = (w.songs || []).length || (w.customSongs || []).length;
      var wCard = reveal(div('xm-rcard'), idx++, 65);
      bindCardSpotlight(wCard);
      wCard.appendChild(div('xm-rcard-top', [
        el('span', { class: 'xm-rcard-k' }, [buildStudioPad('slWorship', 'is-worship'), el('span', { text: '敬拜诗歌' })]),
        el('span', { class: 'xm-rcard-badge' + (wCount ? ' is-ready' : ''), text: wCount ? '共 ' + wCount + ' 首' : '待公布' })
      ]));
      wCard.appendChild(el('h3', { class: 'xm-rcard-title', text: w.title || '圣诞敬拜诗歌' }));
      wCard.appendChild(el('p', { class: 'xm-rcard-desc', text: wCount ? '已收录本场敬拜歌单，点击可查看歌词与和弦谱。' : (w.note || '') }));
      var wBtn = el('button', { class: 'xm-rbtn', type: 'button' }, [
        el('span', { text: '查看诗歌本' }),
        svgIcon('arrow', 14)
      ]);
      wBtn.addEventListener('click', function () { openWorshipModal(wBtn); });
      wCard.appendChild(div('xm-rcard-foot', [wBtn]));
      grid.appendChild(wCard);
    }

    if (C.sermon) {
      var s = C.sermon;
      var sp = C.speaker || {};
      var sReady = Boolean(s.scripture || s.keyVerse || (s.outline && s.outline.length) || s.pptUrl || s.audioUrl);
      var sCard = reveal(div('xm-rcard'), idx++, 65);
      bindCardSpotlight(sCard);
      sCard.appendChild(div('xm-rcard-top', [
        el('span', { class: 'xm-rcard-k' }, [buildStudioPad('slSermon', 'is-sermon'), el('span', { text: '讲道内容' })]),
        el('span', { class: 'xm-rcard-badge' + (sReady ? ' is-ready' : ''), text: sReady ? '经文与大纲' : '待更新' })
      ]));
      sCard.appendChild(el('h3', { class: 'xm-rcard-title', text: '《' + (s.title || C.theme || '无比的爱') + '》 · ' + (s.speaker || sp.name || '') }));
      sCard.appendChild(el('p', { class: 'xm-rcard-desc', text: sReady ? (s.scripture ? '经文：' + s.scripture : '点击查看证道经文、信息大纲、思考问题与讲义。') : (s.note || '') }));
      var sBtn = el('button', { class: 'xm-rbtn', type: 'button' }, [
        el('span', { text: '查看讲道详情' }),
        svgIcon('arrow', 14)
      ]);
      sBtn.addEventListener('click', function () { openSermonModal(sBtn); });
      sCard.appendChild(div('xm-rcard-foot', [sBtn]));
      grid.appendChild(sCard);
    }

    if (C.broadcast) {
      var b = C.broadcast;
      var isLive = Boolean(b.status === 'live' && b.liveUrl);
      var hasReplay = Boolean(b.replayUrl || b.embedUrl);
      var bBadgeText = isLive ? '正在直播' : (hasReplay ? '回放已上线' : '即将开放');
      var bBadgeCls = 'xm-rcard-badge' + (isLive ? ' is-live' : (hasReplay ? ' is-ready' : ''));
      var bCard = reveal(div('xm-rcard'), idx++, 65);
      bindCardSpotlight(bCard);

      var bBadgeKids = isLive
        ? [el('span', { class: 'xm-pulse', 'aria-hidden': 'true' }), el('span', { text: bBadgeText })]
        : [el('span', { text: bBadgeText })];

      bCard.appendChild(div('xm-rcard-top', [
        el('span', { class: 'xm-rcard-k' }, [buildStudioPad('slLive', 'is-live'), el('span', { text: '直播与回放' })]),
        el('span', { class: bBadgeCls }, bBadgeKids)
      ]));
      bCard.appendChild(el('h3', { class: 'xm-rcard-title', text: b.platform || '线上直播 · 聚会回放' }));
      bCard.appendChild(el('p', { class: 'xm-rcard-desc', text: (isLive || hasReplay) ? '点击即可打开线上视频直播或观看聚会完整录像回放。' : (b.note || '') }));
      var bBtn = el('button', { class: 'xm-rbtn', type: 'button' }, [
        el('span', { text: (isLive || hasReplay) ? '进入直播 / 观看回放' : '查看直播说明' }),
        svgIcon('arrow', 14)
      ]);
      bBtn.addEventListener('click', function () { openBroadcastModal(bBtn); });
      bCard.appendChild(div('xm-rcard-foot', [bBtn]));
      grid.appendChild(bCard);
    }

    sec.appendChild(grid);
    return sec;
  }

  /* ══════════════ 5. 聚会资讯与爱心接送 ══════════════ */
  function buildVenue() {
    var v = C.venue || {};
    if (!v.address && !v.parking && !(v.contacts || []).length && !v.shuttle) return null;

    var sec = el('section', { class: 'xm-sec', id: 'xm-venue' });
    sec.appendChild(div('xm-sec-head', [
      div('', [
        el('h2', { class: 'xm-sec-title', text: '聚会资讯与爱心接送' }),
        el('p', { class: 'xm-sec-sub', text: '点击地址可打开地图导航，如需乘车欢迎致电爱心接送热线' })
      ])
    ]));

    var grid = div('xm-venue-grid');

    if (v.shuttle && v.shuttle.phone) {
      var shuttleCard = reveal(div('xm-vcard is-shuttle'), 0, 65);
      bindCardSpotlight(shuttleCard);
      var sBody = div('', [
        el('p', { class: 'xm-vcard-k' }, [
          svgIcon('car', 14),
          el('span', { text: v.shuttle.label || '爱心接送热线' }),
          el('span', { class: 'xm-pulse', 'aria-hidden': 'true' })
        ]),
        el('p', { class: 'xm-vcard-v', text: '需要乘车接送的亲友，欢迎提前致电董弟兄安排' })
      ]);
      var sFoot = div('xm-vcard-foot', [
        el('a', { class: 'xm-shuttle-btn', href: 'tel:+39' + v.shuttle.phone }, [
          svgIcon('phone', 15),
          el('span', { text: '拨打 ' + (v.shuttle.display || v.shuttle.phone) })
        ])
      ]);
      shuttleCard.appendChild(sBody);
      shuttleCard.appendChild(sFoot);
      grid.appendChild(shuttleCard);
    }

    if (v.address) {
      var cAddr = reveal(div('xm-vcard'), 1, 65);
      bindCardSpotlight(cAddr);
      cAddr.appendChild(el('p', { class: 'xm-vcard-k' }, [svgIcon('pin', 14), el('span', { text: '聚会地址' })]));
      cAddr.appendChild(el('p', { class: 'xm-vcard-v', text: v.address }));
      cAddr.appendChild(el('p', { class: 'xm-vcard-sub', text: C.church || '' }));
      cAddr.appendChild(div('xm-vcard-foot', [
        el('a', { class: 'xm-vbtn', href: mapUrl(v.address), target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '在地图打开' }),
          svgIcon('arrow', 14)
        ])
      ]));
      grid.appendChild(cAddr);
    }

    if (v.parking) {
      var cPark = reveal(div('xm-vcard'), 2, 65);
      bindCardSpotlight(cPark);
      cPark.appendChild(el('p', { class: 'xm-vcard-k' }, [svgIcon('parking', 14), el('span', { text: '停车场' })]));
      cPark.appendChild(el('p', { class: 'xm-vcard-v', text: v.parking }));
      cPark.appendChild(el('p', { class: 'xm-vcard-sub', text: '靠近聚会地点，步行可达' }));
      cPark.appendChild(div('xm-vcard-foot', [
        el('a', { class: 'xm-vbtn', href: mapUrl(v.parking), target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '导航前往停车' }),
          svgIcon('arrow', 14)
        ])
      ]));
      grid.appendChild(cPark);
    }

    if ((v.contacts || []).length) {
      var cTel = reveal(div('xm-vcard'), 3, 65);
      bindCardSpotlight(cTel);
      cTel.appendChild(el('p', { class: 'xm-vcard-k' }, [svgIcon('phone', 14), el('span', { text: '咨询与联系' })]));
      var tels = div('xm-tels');
      v.contacts.forEach(function (p) {
        tels.appendChild(el('a', { href: 'tel:+39' + p.phone }, [
          el('span', { text: p.label }),
          el('span', { text: p.display || p.phone })
        ]));
      });
      cTel.appendChild(tels);
      grid.appendChild(cTel);
    }

    sec.appendChild(grid);
    return sec;
  }

  /* ══════════════ 6. 邀请函与宣传海报原图 ══════════════ */
  function buildPosters() {
    var ps = C.posters || [];
    if (!ps.length) return null;
    _posters = ps;

    var sec = el('section', { class: 'xm-sec', id: 'xm-posters' });
    sec.appendChild(div('xm-sec-head', [
      div('', [
        el('h2', { class: 'xm-sec-title', text: '邀请函与宣传海报' }),
        el('p', { class: 'xm-sec-sub', text: '点击任意海报可全屏放大预览或保存原图' })
      ])
    ]));

    var grid = div('xm-posters');
    ps.forEach(function (p, i) {
      var btn = reveal(el('div', { class: 'xm-poster', role: 'button', tabindex: '0', title: p.label || '圣诞海报' }), i, 65);
      var frame = div('xm-poster-frame', [
        el('img', { src: resolveAsset(p.url), alt: p.label || '圣诞海报', loading: 'lazy' })
      ]);
      if (p.bg) frame.style.background = p.bg;
      var cap = div('xm-poster-cap', [
        el('span', { class: 'xm-poster-cap-t', text: p.label || '宣传海报' }),
        el('span', { class: 'xm-poster-cap-ico' }, [svgIcon('expand', 14)])
      ]);
      btn.appendChild(frame);
      btn.appendChild(cap);
      btn.addEventListener('click', function () {
        openPosterModal(i, btn);
      });
      btn.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') {
          e.preventDefault();
          openPosterModal(i, btn);
        }
      });
      grid.appendChild(btn);
    });

    sec.appendChild(grid);
    return sec;
  }

  /* ══════════════ 7. 建筑感极简页脚 ══════════════ */
  function buildFooter() {
    var d = C.date || {};
    var dateLine = [d.iso ? d.iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : d.date, 'Padova']
      .filter(Boolean)
      .join(' · ');

    var foot = reveal(el('div', { class: 'xm-footer', role: 'contentinfo' }), 0);
    foot.appendChild(el('span', { class: 'xm-footer-mark' }, [svgIcon('cross', 18)]));
    if (C.church) foot.appendChild(el('p', { class: 'xm-footer-cn', text: C.church }));
    if (C.churchIt) foot.appendChild(el('p', { class: 'xm-footer-it', text: C.churchIt }));
    if (dateLine) foot.appendChild(el('p', { class: 'xm-footer-meta', text: dateLine }));
    return foot;
  }

  /* ══════════════ Assemble ══════════════ */
  function appendIf(parent, node) {
    if (node) parent.appendChild(node);
  }

  function buildPage() {
    ensureProgressBar();
    var page = div('xm-page');
    page.appendChild(buildHero());
    appendIf(page, buildInvitation());
    appendIf(page, buildArticle());
    appendIf(page, buildSchedule());
    appendIf(page, buildProgram());
    appendIf(page, buildResources());
    appendIf(page, buildVenue());
    appendIf(page, buildPosters());
    page.appendChild(buildFooter());
    ROOT.appendChild(page);
  }

  /* ══════════════ 对外 API ══════════════ */
  window.ChristmasEngine.render = function (eventId, root) {
    if (!root) root = document.getElementById('xm-root');
    if (!root) {
      console.error('[ChristmasEngine] root element not found');
      return;
    }
    ROOT = root;

    injectCSS();
    root.innerHTML = '<div class="xm-loading">正在加载圣诞聚会页面...</div>';

    fetch(XM_BASE + '/christmas/' + eventId + '.json')
      .then(function (r) {
        if (!r.ok) throw new Error('圣诞特会数据不存在: ' + eventId);
        return r.json();
      })
      .then(function (data) {
        C = data;
        root.innerHTML = '';
        buildPage();
      })
      .catch(function (err) {
        root.innerHTML = '<div class="xm-error">' + esc(err.message) + '</div>';
        console.error('[ChristmasEngine]', err);
      });
  };
})();
