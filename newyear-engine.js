/**
 * newyear-engine.js v1.0
 * CECP 新年培灵会渲染引擎（新岁晨光 · 登山宝训杂志排版 · 亮暗双模 · 全端三端视觉对齐）
 *
 * 使用方式：
 *   <div id="ny-root"></div>
 *   <script src="https://cye04.github.io/cecpspecialevent/newyear-engine.js"></script>
 *   <script>NewYearEngine.render('PDNewYear2027', document.getElementById('ny-root'));</script>
 *
 * 数据文件：newyear/<id>.json（引擎与数据分离，后续更新诗歌、分堂、讲义或直播链接无需改动引擎）。
 */

var NY_BASE = (function () {
  try {
    var cur = document.currentScript && document.currentScript.src
      ? new URL(document.currentScript.src, location.href)
      : null;
    if (cur) return cur.href.replace(/\/[^\/]*$/, '');
  } catch (_) {}
  return 'https://cye04.github.io/cecpspecialevent';
})();

var NY_YE_SRC = 'https://cye04.github.io/Cecp/youth-engine.js?v=20261220-choral-parity';
var NY_CECP_ORIGIN = 'https://cecp.it';

window.NewYearEngine = {};

(function () {
  'use strict';

  var C = null;
  var ROOT = null;
  var _toastTimer = null;
  var _progressBound = false;
  var _resizeHandlers = [];
  var _resizeBound = false;
  var _yePromise = null;
  var _songPanelCache = {};
  var _darkScoreMode = (function () {
    try { return localStorage.getItem('ny-dark-score') === '1'; } catch (_) {}
    return false;
  })();
  var _showNotesMode = (function () {
    try { return localStorage.getItem('ny-show-notes') !== '0'; } catch (_) {}
    return true;
  })();

  /* ── 调性与和弦移调（与 worship-engine / youth-engine 一致）── */
  var FLAT_KEYS = { F: 1, Bb: 1, Eb: 1, Ab: 1, Db: 1, Gb: 1, Cb: 1 };
  var SHARP_TARGET_KEYS = { G: 1, D: 1, A: 1, E: 1, B: 1, 'F#': 1, 'C#': 1 };
  var KEY_SET_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  var KEY_SET_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var KEY_TO_SEMI = {
    C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
    F: 5, 'E#': 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9,
    'A#': 10, Bb: 10, B: 11, Cb: 11
  };

  function normKeyName(k) {
    return String(k || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  }

  function transposeRootNote(rootStr, st, preferFlat, preserveOrig) {
    var m = String(rootStr || '').match(/^([A-G])([#b♯♭]?)(.*)$/);
    if (!m) return rootStr;
    var rawRoot = m[1] + (m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2]);
    var suffix = m[3] || '';
    if (preserveOrig) return rawRoot + suffix;
    var base = KEY_TO_SEMI[rawRoot];
    if (base === undefined) return rootStr;
    var idx = ((base + st) % 12 + 12) % 12;
    var outRoot = preferFlat ? KEY_SET_FLAT[idx] : KEY_SET_SHARP[idx];
    return outRoot + suffix;
  }

  function transposeChordToken(sym, st, preferFlat, preserveOrig) {
    var s = String(sym || '').trim();
    if (!s) return '';
    if (s.indexOf('/') >= 0) {
      return s.split('/').map(function (part) {
        return transposeRootNote(part.trim(), st, preferFlat, preserveOrig);
      }).join('/');
    }
    return transposeRootNote(s, st, preferFlat, preserveOrig);
  }

  function transposeChordExpr(expr, st, preferFlat, preserveOrig) {
    var s = String(expr || '').trim();
    if (!s) return '';
    var hasParen = s.charAt(0) === '(' && s.charAt(s.length - 1) === ')';
    var inner = hasParen ? s.slice(1, -1).trim() : s;
    var out = transposeChordToken(inner, st, preferFlat, preserveOrig);
    return hasParen ? ('(' + out + ')') : out;
  }

  function resolveKeyPreferFlat(keyName, fallbackFlat) {
    var norm = normKeyName(keyName);
    if (FLAT_KEYS[norm]) return true;
    if (SHARP_TARGET_KEYS[norm]) return false;
    return !!fallbackFlat;
  }

  function renderTransposedNoteText(tpl, st, preferFlat, preserveOrig) {
    return String(tpl || '').replace(/\{\{([^}]+)\}\}/g, function (_, tok) {
      return transposeChordToken(tok, st, preferFlat, preserveOrig);
    });
  }

  function normalizeWorshipSong(entry) {
    if (typeof entry === 'string') {
      return { id: entry, title: entry, artist: '', key: '', targetKey: '', keyDisplay: '', bpm: 0, note: '', notes: [] };
    }
    var obj = entry && typeof entry === 'object' ? entry : {};
    return {
      id: String(obj.id || '').trim(),
      title: obj.title || obj.id || '诗歌',
      artist: obj.artist || '',
      key: obj.key || '',
      targetKey: obj.targetKey || '',
      keyDisplay: obj.keyDisplay || '',
      bpm: Number(obj.bpm) || 0,
      note: obj.note || '',
      notes: Array.isArray(obj.notes) ? obj.notes : []
    };
  }

  function resolveAudioUrl(rawSrc) {
    if (!rawSrc) return '';
    if (/^https?:\/\//i.test(rawSrc)) return rawSrc;
    if (rawSrc.indexOf('/upload/') === 0 && location.hostname !== 'cecp.it') {
      return NY_CECP_ORIGIN + rawSrc;
    }
    return rawSrc;
  }

  function pauseWorshipAudio(container) {
    if (!container) return;
    Array.prototype.forEach.call(container.querySelectorAll('audio'), function (a) {
      try { if (!a.paused) a.pause(); } catch (_) {}
    });
  }

  function ensureYouthEngine() {
    if (window.YouthEngine && typeof window.YouthEngine.buildSongSet === 'function') {
      return Promise.resolve();
    }
    if (_yePromise) return _yePromise;
    _yePromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = NY_YE_SRC;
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
    return NY_BASE.replace(/\/$/, '') + '/' + raw.replace(/^\.\//, '').replace(/^\//, '');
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
        var rx = Math.max(-2.0, Math.min(2.0, -py * 4.0)).toFixed(2);
        var ry = Math.max(-2.0, Math.min(2.0, px * 4.0)).toFixed(2);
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
    chevD: [['polyline', { points: '6 9 12 15 18 9' }]],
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
    sparkle: [
      ['path', { d: 'M12 3l1.9 5.3L19 10.2l-5.1 1.9L12 17.5l-1.9-5.4L5 10.2l5.1-1.9L12 3z' }]
    ]
  };

  function svgIcon(name, size) {
    var sz = size || 16;
    var svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'ny-ico');
    svg.setAttribute('width', String(sz));
    svg.setAttribute('height', String(sz));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.65');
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
  --ny-bg:#f6f4ef;--ny-card:#ffffff;--ny-subtle:#eff2f0;
  --ny-ink:#172124;--ny-ink2:#4e5e63;--ny-ink3:#839296;
  --ny-teal:#0f5c6e;--ny-teal-soft:rgba(15,92,110,.08);--ny-teal-ln:rgba(15,92,110,.24);
  --ny-vermilion:#b83a28;--ny-vermilion-soft:rgba(184,58,40,.08);--ny-vermilion-ln:rgba(184,58,40,.24);
  --ny-gold:#a67c37;--ny-gold-soft:rgba(166,124,55,.11);--ny-gold-ln:rgba(166,124,55,.32);
  --ny-sage:#4a7c66;--ny-sage-soft:rgba(74,124,102,.10);--ny-sage-ln:rgba(74,124,102,.26);
  --ny-hairline:rgba(23,33,36,.09);--ny-border-md:rgba(23,33,36,.17);
  --ny-sh:0 2px 12px rgba(15,48,56,.06),0 1px 2px rgba(15,48,56,.04);
  --ny-sh-lg:0 24px 64px rgba(11,50,60,.16),0 4px 12px rgba(11,50,60,.06);
  --ny-glass:rgba(255,255,255,.90);--ny-bk:rgba(10,20,24,.76);
  --ny-serif:"Noto Serif SC","Songti SC","STSong",serif;
}
@media(prefers-color-scheme:dark){
  :root{
    --ny-bg:#0e1416;--ny-card:#151e22;--ny-subtle:#1b262b;
    --ny-ink:#eef3f2;--ny-ink2:rgba(238,243,242,.70);--ny-ink3:rgba(238,243,242,.44);
    --ny-teal:#58b8c9;--ny-teal-soft:rgba(88,184,201,.14);--ny-teal-ln:rgba(88,184,201,.30);
    --ny-vermilion:#e67c6a;--ny-vermilion-soft:rgba(230,124,106,.14);--ny-vermilion-ln:rgba(230,124,106,.30);
    --ny-gold:#e4c178;--ny-gold-soft:rgba(228,193,120,.14);--ny-gold-ln:rgba(228,193,120,.32);
    --ny-sage:#7ec2a3;--ny-sage-soft:rgba(126,194,163,.13);--ny-sage-ln:rgba(126,194,163,.28);
    --ny-hairline:rgba(238,243,242,.10);--ny-border-md:rgba(238,243,242,.18);
    --ny-sh:0 4px 16px rgba(0,0,0,.42),0 1px 3px rgba(0,0,0,.28);
    --ny-sh-lg:0 24px 64px rgba(0,0,0,.62),0 4px 12px rgba(0,0,0,.38);
    --ny-glass:rgba(21,30,34,.90);--ny-bk:rgba(0,0,0,.84);
  }
}

.ny-page,.ny-page *,#ny-modal,#ny-modal *,#ny-detail-modal,#ny-detail-modal *{box-sizing:border-box}
.ny-page{
  font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
  color:var(--ny-ink);line-height:1.75;width:100%;max-width:100%;margin:0;padding:0 0 36px;
  font-size:clamp(14.5px,.22vw + 13.8px,16px);
  -webkit-font-smoothing:antialiased;
}
.ny-page img{margin:0!important;padding:0!important;border:0!important}
.ny-ico{display:inline-block;flex-shrink:0;vertical-align:middle}

/* ── 顶部流金阅读进度线 ── */
#ny-progress{
  position:fixed;top:0;left:0;right:0;height:2px;z-index:998000;pointer-events:none;
  background:linear-gradient(90deg,#a67c37,#58b8c9 50%,#e4c178);
  transform-origin:left center;transform:scaleX(0);will-change:transform;
}

/* ── 动效 Keyframes ── */
.ny-reveal{opacity:0}
.ny-reveal.in{animation:ny-rise .52s cubic-bezier(.22,1,.36,1) both}
.ny-revealed{opacity:1}
@keyframes ny-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
@keyframes ny-dawn{from{transform:translate3d(0,0,0) scale(1)}to{transform:translate3d(18px,14px,0) scale(1.08)}}
@keyframes ny-mote-rise{
  0%{transform:translate3d(0,22px,0);opacity:0}
  15%{opacity:var(--m-op,.55)}
  50%{transform:translate3d(var(--m-dx,12px),-190px,0);opacity:var(--m-op,.5)}
  85%{opacity:calc(var(--m-op,.5) * .6)}
  100%{transform:translate3d(0,-420px,0);opacity:0}
}
@keyframes ny-sheen{
  0%,100%{background-position:100% 50%}
  50%{background-position:0% 50%}
}
@keyframes ny-row-fade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@keyframes ny-pulse-ring{
  0%{transform:scale(1);opacity:.65}
  70%,100%{transform:scale(2.5);opacity:0}
}
@keyframes ny-img-swap{from{opacity:.18;transform:scale(.982)}to{opacity:1;transform:scale(1)}}

@media(prefers-reduced-motion:reduce){
  .ny-reveal{opacity:1!important;transform:none!important}
  .ny-motes,.ny-hero-glow,#ny-progress{display:none!important}
  .ny-invite-rule{transform:scaleX(1)!important}
  .ny-page *,#ny-modal *,#ny-detail-modal *{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important}
}

/* ── 1. Hero 新岁晨光主视觉 ── */
.ny-hero{
  position:relative;overflow:hidden;border-radius:16px;
  border:1px solid rgba(228,193,120,.34);
  box-shadow:var(--ny-sh-lg);text-align:center;isolation:isolate;
  background:linear-gradient(155deg,#0b3c49 0%,#145463 48%,#0a2933 100%);
  color:#f5f4ef;
}
.ny-hero::before{
  content:'';position:absolute;width:540px;height:540px;left:-170px;top:-250px;border-radius:50%;
  background:radial-gradient(circle,rgba(244,218,158,.24),transparent 66%);
  animation:ny-dawn 16s ease-in-out infinite alternate;
  pointer-events:none;z-index:0;
}
.ny-hero::after{
  content:'';position:absolute;width:520px;height:520px;right:-160px;bottom:-150px;border-radius:50%;
  background:radial-gradient(circle,rgba(126,194,163,.20),transparent 68%);
  animation:ny-dawn 20s ease-in-out infinite alternate-reverse;
  pointer-events:none;z-index:0;
}
.ny-hero-glow{
  position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;
  background:radial-gradient(520px circle at var(--hx,50%) var(--hy,40%),rgba(246,222,164,.16),transparent 65%);
  transition:opacity .35s ease;
}
.ny-hero.has-ptr:hover .ny-hero-glow{opacity:1}

.ny-motes{position:absolute;inset:0;overflow:hidden;pointer-events:none;z-index:2}
.ny-mote{
  position:absolute;bottom:-16px;border-radius:50%;
  background:radial-gradient(circle,rgba(255,244,210,.95) 0%,rgba(228,193,120,.7) 60%,transparent 100%);
  box-shadow:0 0 8px rgba(245,220,162,.5);
  animation:ny-mote-rise linear infinite;will-change:transform,opacity;
}

.ny-hero-frame{
  position:absolute;inset:12px;border:1px solid rgba(228,193,120,.26);border-radius:10px;
  pointer-events:none;z-index:2;
}
.ny-hero-in{position:relative;z-index:3;padding:34px 28px 26px}
.ny-hero-in>*{animation:ny-rise .6s cubic-bezier(.22,1,.36,1) both}
.ny-hero-in>*:nth-child(1){animation-delay:0ms}
.ny-hero-in>*:nth-child(2){animation-delay:55ms}
.ny-hero-in>*:nth-child(3){animation-delay:110ms}
.ny-hero-in>*:nth-child(4){animation-delay:165ms}
.ny-hero-in>*:nth-child(5){animation-delay:220ms}
.ny-hero-in>*:nth-child(6){animation-delay:260ms}

.ny-hero-eyebrow{
  display:inline-flex;align-items:center;justify-content:center;flex-wrap:wrap;gap:10px;
  margin:0 0 12px;font-size:.78em;font-weight:700;letter-spacing:.2em;
  color:rgba(244,230,196,.90);text-transform:uppercase;
}
.ny-hero-eyebrow-sep{opacity:.45}

.ny-title{
  font-family:var(--ny-serif);font-size:clamp(1.75em,4.5vw,2.6em);font-weight:900;
  letter-spacing:.06em;line-height:1.25;margin:0 0 10px;color:#fffdf8;
  text-shadow:0 2px 14px rgba(5,20,24,.36);
}
.ny-theme-wrap{
  display:flex;align-items:center;justify-content:center;gap:16px;margin:0 auto 14px;max-width:520px;
}
.ny-theme-line{flex:1;height:1px;background:linear-gradient(90deg,transparent,rgba(228,193,120,.65),transparent)}
.ny-theme{
  font-family:var(--ny-serif);font-size:clamp(1.75em,4.8vw,2.55em);font-weight:900;
  letter-spacing:.1em;line-height:1.25;margin:0;color:#f3d896;
  background:linear-gradient(100deg,#ebd08c 0%,#fff6db 35%,#ffffff 50%,#f1d389 65%,#ddb45d 100%);
  background-size:220% 100%;
  -webkit-background-clip:text;background-clip:text;color:transparent;
  animation:ny-sheen 6.5s ease-in-out infinite;
}
.ny-series-pill{
  display:inline-flex;align-items:center;gap:7px;padding:4px 14px;border-radius:999px;
  background:rgba(255,255,255,.10);border:1px solid rgba(228,193,120,.36);
  color:#f5e4bc;font-size:.82em;font-weight:700;letter-spacing:.06em;margin:0 0 20px;
}

.ny-hero-meta{
  display:grid;grid-template-columns:repeat(3,minmax(0,1fr));
  max-width:840px;margin:0 auto 22px;
  background:rgba(6,24,30,.40);
  border:1px solid rgba(228,193,120,.26);border-radius:10px;overflow:hidden;
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
}
.ny-hero-cell{
  padding:13px 14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;
  border-right:1px solid rgba(228,193,120,.18);min-width:0;
}
.ny-hero-cell:last-child{border-right:none}
.ny-hero-k{
  display:inline-flex;align-items:center;gap:5px;
  font-size:.74em;font-weight:700;letter-spacing:.12em;color:rgba(228,193,120,.88);
}
.ny-hero-v{
  font-family:var(--ny-serif);font-size:.98em;font-weight:800;color:#fffdf8;
  line-height:1.35;font-variant-numeric:tabular-nums;word-break:break-word;
}
.ny-hero-subv{
  font-size:.74em;color:rgba(238,243,242,.74);line-height:1.3;margin-top:1px;
}

.ny-actions{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;align-items:center}
.ny-btn-hero{
  display:inline-flex;align-items:center;justify-content:center;gap:7px;
  height:40px;padding:0 17px;border-radius:8px;font:inherit;font-size:.86em;font-weight:700;
  cursor:pointer;white-space:nowrap;border:1px solid rgba(245,244,239,.28);
  background:rgba(255,255,255,.09);color:#fffcf6;
  transition:transform .16s cubic-bezier(.22,1,.36,1),background .16s ease,border-color .16s ease;
}
.ny-btn-hero:hover{transform:translateY(-2px);background:rgba(255,255,255,.17);border-color:rgba(228,193,120,.68)}
.ny-btn-hero:active{transform:scale(.97)}
.ny-btn-hero.is-gold{
  background:#e4c178;color:#172124;border-color:#f2d89f;
  box-shadow:0 4px 14px rgba(5,20,24,.28);
}
.ny-btn-hero.is-gold:hover{background:#efd08e}

.ny-hero-foot{
  position:relative;z-index:3;
  background:rgba(6,22,28,.54);border-top:1px solid rgba(228,193,120,.22);
  padding:14px 28px;display:flex;flex-wrap:wrap;gap:8px 24px;
  align-items:center;justify-content:center;font-size:.84em;color:rgba(245,244,239,.88);
}
.ny-hero-foot-item{display:inline-flex;align-items:center;gap:6px;min-width:0}
.ny-hero-foot-item .ny-ico{color:#e4c178}
.ny-hero-foot a{
  color:#fffaf0;text-decoration:none;border-bottom:1px solid rgba(228,193,120,.48);padding-bottom:1px;
  transition:color .15s,border-color .15s;
}
.ny-hero-foot a:hover{color:#f5da98;border-color:#f5da98}
.ny-hero-foot-it{font-family:var(--ny-serif);color:rgba(228,193,120,.90);font-weight:700;letter-spacing:.03em}

@media(max-width:639px){
  .ny-hero-frame{inset:8px}
  .ny-hero-in{padding:30px 18px 22px}
  .ny-hero-meta{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ny-hero-cell{padding:11px 8px}
  .ny-hero-v{font-size:.87em}
  .ny-hero-subv{font-size:.69em}
  .ny-hero-cell:nth-child(2){border-right:none}
  .ny-hero-cell.is-span{grid-column:1 / -1;border-right:none;border-top:1px solid rgba(228,193,120,.18)}
  .ny-actions{gap:8px}
  .ny-btn-hero{height:38px;padding:0 13px;font-size:.82em}
  .ny-hero-foot{padding:13px 16px;gap:6px 16px;font-size:.8em}
}

/* ── Section 间隔与标题 ── */
.ny-sec{margin-top:36px}
.ny-sec-head{
  display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:12px 20px;
  margin:0 0 18px;
}
.ny-sec-title{
  font-family:var(--ny-serif);font-size:1.38em;font-weight:900;margin:0;
  color:var(--ny-teal);letter-spacing:.03em;line-height:1.3;
}
.ny-sec-sub{font-size:.86em;color:var(--ny-ink2);margin:4px 0 0}

/* ── 2. 新年邀请函与主题经文卡 ── */
.ny-invite{
  position:relative;overflow:hidden;background:var(--ny-card);
  border:1px solid var(--ny-gold-ln);border-radius:16px;box-shadow:var(--ny-sh);
  padding:32px 28px;text-align:center;
  transform-style:preserve-3d;
  transition:transform .35s cubic-bezier(.22,1,.36,1),box-shadow .35s ease,border-color .25s ease;
}
.ny-invite:hover{box-shadow:var(--ny-sh-lg);border-color:var(--ny-gold)}
.ny-invite::before{
  content:'';position:absolute;inset:8px;border:1px solid var(--ny-hairline);
  border-radius:10px;pointer-events:none;z-index:0;
}
.ny-invite.has-tilt::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:1;opacity:0;
  background:radial-gradient(420px circle at var(--mx,50%) var(--my,50%),rgba(228,193,120,.16),transparent 65%);
  transition:opacity .28s ease;
}
.ny-invite.has-tilt:hover::after{opacity:1}
.ny-invite>*{position:relative;z-index:2}

.ny-invite-tag{
  display:inline-block;padding:4px 16px;border-radius:8px;
  border:1px solid var(--ny-gold-ln);background:var(--ny-gold-soft);
  color:var(--ny-gold);font-family:var(--ny-serif);font-weight:800;
  font-size:.8em;letter-spacing:.18em;margin:0 0 16px;
}
.ny-invite-note{
  font-family:var(--ny-serif);font-size:clamp(1.04em,1.6vw,1.18em);font-weight:700;
  line-height:1.92;color:var(--ny-ink);max-width:650px;margin:0 auto 14px;
}
.ny-invite-blessing{
  font-family:var(--ny-serif);font-size:1.22em;font-weight:900;
  color:var(--ny-vermilion);letter-spacing:.08em;margin:0 0 18px;
}
.ny-invite-rule{
  width:52px;height:1.5px;margin:0 auto 18px;background:var(--ny-gold-ln);
  transform:scaleX(0);transform-origin:center;
  transition:transform .72s cubic-bezier(.22,1,.36,1) .18s;
}
.ny-sec.in .ny-invite-rule,.ny-sec.ny-revealed .ny-invite-rule{transform:scaleX(1)}

.ny-sc-toggle{
  display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 16px;border-radius:8px;
  border:1px solid var(--ny-teal-ln);background:var(--ny-teal-soft);color:var(--ny-teal);
  font:inherit;font-size:.85em;font-weight:750;cursor:pointer;
  transition:transform .15s ease,border-color .15s ease,background-color .15s ease;
}
.ny-sc-toggle:hover{transform:translateY(-1px);border-color:var(--ny-teal)}
.ny-sc-toggle .ny-ico-chev{transition:transform .22s ease}
.ny-sc-toggle[aria-expanded="true"] .ny-ico-chev{transform:rotate(180deg)}

.ny-sc-drawer{
  margin-top:18px;text-align:left;background:var(--ny-subtle);
  border:1px solid var(--ny-hairline);border-radius:12px;padding:18px 20px;
}
.ny-sc-drawer[hidden]{display:none}
.ny-sc-dtitle{
  font-family:var(--ny-serif);font-size:.94em;font-weight:800;color:var(--ny-teal);
  margin:0 0 12px;text-align:center;letter-spacing:.04em;
}
.ny-verse-list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.ny-verse-li{display:flex;align-items:baseline;gap:10px;line-height:1.82;font-size:.94em;color:var(--ny-ink)}
.ny-verse-li.is-beatitude{font-family:var(--ny-serif);font-weight:600}
.ny-verse-n{
  flex-shrink:0;min-width:22px;font-family:var(--ny-serif);font-size:.84em;font-weight:800;
  color:var(--ny-gold);font-variant-numeric:tabular-nums;text-align:right;
}
@media(max-width:639px){
  .ny-invite{padding:24px 18px}
  .ny-sc-drawer{padding:14px 14px}
}

/* ── 3. 聚会时间表（精致竖向轴线卡片布局）── */
.ny-sch-note{
  margin:0 0 20px;padding:14px 18px;
  background:var(--ny-card);
  border:1px solid var(--ny-hairline);border-left:2.5px solid var(--ny-gold);
  border-radius:0 12px 12px 0;box-shadow:var(--ny-sh);
  color:var(--ny-ink2);font-size:.93em;line-height:1.8;
}
.ny-tl-list{display:flex;flex-direction:column;gap:10px}
.ny-tl-step{display:grid;grid-template-columns:24px minmax(0,1fr);gap:14px;align-items:stretch}
.ny-tl-rail{
  position:relative;width:24px;display:flex;align-items:center;justify-content:center;
}
.ny-tl-rail::before,.ny-tl-rail::after{
  content:'';position:absolute;left:50%;width:1.5px;transform:translateX(-50%);
  background:var(--ny-gold-ln);z-index:0;
}
.ny-tl-rail::before{top:-6px;bottom:50%}
.ny-tl-rail::after{top:50%;bottom:-6px}
.ny-tl-step:first-child .ny-tl-rail::before,
.ny-tl-step:last-child .ny-tl-rail::after{display:none}
.ny-tl-dot{
  position:relative;z-index:1;width:12px;height:12px;border-radius:50%;
  background:var(--ny-card);border:2.5px solid var(--ny-gold);
  box-shadow:0 0 0 4px var(--ny-bg);transition:transform .2s ease,border-color .2s ease,background-color .2s ease;
}
.ny-tl-step.kind-meal .ny-tl-dot{border-color:var(--ny-sage)}
.ny-tl-step.kind-prayer .ny-tl-dot{border-color:var(--ny-gold)}
.ny-tl-step.kind-worship .ny-tl-dot{border-color:var(--ny-gold);background:var(--ny-gold-soft)}
.ny-tl-step.kind-sermon .ny-tl-dot{border-color:var(--ny-teal);background:var(--ny-teal)}
.ny-tl-step.kind-response .ny-tl-dot{border-color:var(--ny-vermilion);background:var(--ny-vermilion-soft)}
.ny-tl-step.kind-consecration .ny-tl-dot{border-color:var(--ny-sage);background:var(--ny-sage)}
.ny-tl-step.is-now .ny-tl-dot{background:var(--ny-vermilion);border-color:var(--ny-vermilion)}
.ny-tl-step:hover .ny-tl-dot{transform:scale(1.18)}

.ny-tl-card{
  position:relative;overflow:hidden;display:flex;flex-direction:row;align-items:center;gap:16px;
  background:var(--ny-card);border:1px solid var(--ny-hairline);border-left:3px solid var(--ny-gold-ln);
  border-radius:14px;box-shadow:var(--ny-sh);padding:15px 18px;
  text-align:left;font:inherit;color:inherit;width:100%;
  transition:transform .22s cubic-bezier(.22,1,.36,1),box-shadow .22s ease,border-color .22s ease;
}
.ny-tl-card:hover{transform:translateY(-2px);box-shadow:var(--ny-sh-lg);border-color:var(--ny-gold-ln)}
.ny-tl-card.kind-meal{border-left-color:var(--ny-sage-ln)}
.ny-tl-card.kind-prayer{border-left-color:var(--ny-gold-ln)}
.ny-tl-card.kind-worship{border-left-color:var(--ny-gold)}
.ny-tl-card.kind-sermon{
  border-left-color:var(--ny-teal);
  background:linear-gradient(135deg,var(--ny-teal-soft),transparent 65%),var(--ny-card);
}
.ny-tl-card.kind-response{
  border-left-color:var(--ny-vermilion);
  background:linear-gradient(135deg,var(--ny-vermilion-soft),transparent 65%),var(--ny-card);
}
.ny-tl-card.kind-consecration{border-left-color:var(--ny-sage)}
.ny-tl-card.is-now{border-color:var(--ny-vermilion)}

.ny-tl-card.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(300px circle at var(--mx,50%) var(--my,50%),var(--ny-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.ny-tl-card.has-spot:hover::after{opacity:1}
.ny-tl-card>*{position:relative;z-index:1}

.ny-tl-time{
  flex-shrink:0;min-width:112px;text-align:center;
  display:inline-flex;align-items:center;justify-content:center;padding:5px 11px;border-radius:7px;
  background:var(--ny-subtle);border:1px solid var(--ny-hairline);
  color:var(--ny-ink2);font-size:.82em;font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap;
}
.ny-tl-card.kind-sermon .ny-tl-time{background:var(--ny-teal-soft);border-color:var(--ny-teal-ln);color:var(--ny-teal)}
.ny-tl-card.kind-worship .ny-tl-time{background:var(--ny-gold-soft);border-color:var(--ny-gold-ln);color:var(--ny-gold)}
.ny-tl-card.kind-response .ny-tl-time{background:var(--ny-vermilion-soft);border-color:var(--ny-vermilion-ln);color:var(--ny-vermilion)}

.ny-tl-body{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ny-tl-event-row{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.ny-tl-event{
  font-family:var(--ny-serif);font-size:1.06em;font-weight:800;color:var(--ny-ink);
  line-height:1.4;margin:0;word-break:break-word;
}
.ny-tl-sub{font-size:.84em;color:var(--ny-ink2);line-height:1.45;margin:0}
.ny-tl-now{
  display:inline-flex;align-items:center;gap:5px;padding:2px 8px;border-radius:6px;
  background:var(--ny-vermilion);color:#fff9f2;font-size:.72em;font-weight:800;letter-spacing:.04em;
}
.ny-tl-tag{
  display:inline-flex;align-items:center;padding:3px 10px;border-radius:6px;
  background:var(--ny-subtle);border:1px solid var(--ny-hairline);color:var(--ny-ink2);
  font-size:.75em;font-weight:700;white-space:nowrap;flex-shrink:0;
}
.ny-tl-card.kind-response .ny-tl-tag{background:var(--ny-vermilion-soft);border-color:var(--ny-vermilion-ln);color:var(--ny-vermilion)}
.ny-tl-cue{
  flex-shrink:0;margin-left:auto;display:inline-flex;align-items:center;gap:5px;
  font-size:.8em;font-weight:750;color:var(--ny-teal);white-space:nowrap;
}
.ny-tl-card.kind-worship .ny-tl-cue{color:var(--ny-gold)}
.ny-tl-card.kind-response .ny-tl-cue{color:var(--ny-vermilion)}
.ny-tl-cue .ny-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.ny-tl-card.is-clickable{cursor:pointer}
.ny-tl-card.is-clickable:hover .ny-tl-cue .ny-ico{transform:translateX(3px)}

@media(max-width:639px){
  .ny-tl-step{grid-template-columns:18px minmax(0,1fr);gap:10px}
  .ny-tl-rail{width:18px}
  .ny-tl-card{flex-direction:column;align-items:flex-start;gap:8px;padding:13px 14px}
  .ny-tl-time{min-width:0;font-size:.78em;padding:4px 9px}
  .ny-tl-cue{margin-left:0;padding-top:2px}
}

/* ── 4. 八福系列 · 证道信息（2×2 卡片网格）── */
.ny-sermon-note{
  margin:0 0 18px;padding:13px 18px;border-radius:12px;
  background:var(--ny-teal-soft);border:1px solid var(--ny-teal-ln);
  color:var(--ny-ink2);font-size:.89em;line-height:1.78;
}
.ny-sermons-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
@media(max-width:639px){.ny-sermons-grid{grid-template-columns:1fr;gap:12px}}

.ny-scard{
  position:relative;overflow:hidden;display:flex;flex-direction:column;
  background:var(--ny-card);border:1px solid var(--ny-hairline);
  border-radius:16px;box-shadow:var(--ny-sh);padding:20px;
  font:inherit;color:inherit;text-align:left;width:100%;cursor:pointer;
  transition:transform .24s cubic-bezier(.22,1,.36,1),box-shadow .24s ease,border-color .24s ease;
}
.ny-scard.is-scheduled{border-color:var(--ny-teal-ln)}
.ny-scard::before{
  content:'';position:absolute;left:0;top:0;bottom:0;width:3.5px;
  background:linear-gradient(180deg,var(--ny-gold),transparent);
}
.ny-scard.is-scheduled::before{
  background:linear-gradient(180deg,var(--ny-teal),var(--ny-sage));
}
.ny-scard:hover{transform:translateY(-3px);box-shadow:var(--ny-sh-lg);border-color:var(--ny-teal)}
.ny-scard:not(.is-scheduled):hover{border-color:var(--ny-gold)}
.ny-scard.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(300px circle at var(--mx,50%) var(--my,50%),var(--ny-teal-soft),transparent 65%);
  transition:opacity .28s ease;
}
.ny-scard.has-spot:hover::after{opacity:1}
.ny-scard>*{position:relative;z-index:1}

.ny-scard-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap}
.ny-scard-num{
  font-family:var(--ny-serif);font-size:.86em;font-weight:900;color:var(--ny-gold);letter-spacing:.06em;
}
.ny-scard.is-scheduled .ny-scard-num{color:var(--ny-teal)}
.ny-scard-badge{
  display:inline-flex;align-items:center;gap:5px;padding:3px 10px;border-radius:6px;
  font-size:.73em;font-weight:750;white-space:nowrap;
  background:var(--ny-gold-soft);border:1px solid var(--ny-gold-ln);color:var(--ny-gold);
}
.ny-scard.is-scheduled .ny-scard-badge{
  background:var(--ny-teal-soft);border-color:var(--ny-teal-ln);color:var(--ny-teal);
}
.ny-scard-title{
  font-family:var(--ny-serif);font-size:1.18em;font-weight:900;color:var(--ny-ink);
  line-height:1.42;margin:0 0 6px;
}
.ny-scard-ref{
  display:inline-flex;align-items:center;gap:6px;font-size:.83em;font-weight:750;
  color:var(--ny-teal);margin:0 0 10px;
}
.ny-scard:not(.is-scheduled) .ny-scard-ref{color:var(--ny-gold)}
.ny-scard-excerpt{
  font-family:var(--ny-serif);font-size:.88em;color:var(--ny-ink2);line-height:1.72;margin:0;
}
.ny-scard-foot{
  margin-top:auto;padding-top:14px;display:flex;align-items:center;justify-content:space-between;gap:10px;
  font-size:.81em;font-weight:750;color:var(--ny-ink3);
}
.ny-scard-go{display:inline-flex;align-items:center;gap:4px;color:var(--ny-teal)}
.ny-scard:not(.is-scheduled) .ny-scard-go{color:var(--ny-gold)}
.ny-scard-go .ny-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.ny-scard:hover .ny-scard-go .ny-ico{transform:translateX(3px)}

/* ── 5. 敬拜 · 献诗 · 直播回放（三栏资源卡）── */
.ny-res-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
@media(min-width:640px) and (max-width:959px){.ny-res-grid{gap:12px}}
@media(max-width:639px){.ny-res-grid{grid-template-columns:1fr;gap:12px}}

.ny-rcard{
  position:relative;overflow:hidden;display:flex;flex-direction:column;
  background:var(--ny-card);border:1px solid var(--ny-hairline);
  border-radius:16px;box-shadow:var(--ny-sh);padding:20px;min-width:0;
  transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease;
}
.ny-rcard:hover{transform:translateY(-3px);box-shadow:var(--ny-sh-lg);border-color:var(--ny-gold-ln)}
.ny-rcard.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(280px circle at var(--mx,50%) var(--my,50%),var(--ny-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.ny-rcard.has-spot:hover::after{opacity:1}
.ny-rcard>*{position:relative;z-index:1}

.ny-rcard-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px;flex-wrap:wrap}
.ny-rcard-k{
  display:inline-flex;align-items:center;gap:8px;
  font-size:.82em;font-weight:800;letter-spacing:.08em;color:var(--ny-ink);
}
.ny-rcard-dot{width:6px;height:6px;border-radius:50%;flex-shrink:0;background:var(--ny-gold)}
.ny-rcard-dot.is-resp{background:var(--ny-vermilion)}
.ny-rcard-dot.is-live{background:var(--ny-teal)}
.ny-rcard-badge{
  display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:6px;
  font-size:.72em;font-weight:750;background:var(--ny-subtle);border:1px solid var(--ny-hairline);
  color:var(--ny-ink2);white-space:nowrap;
}
.ny-rcard-badge.is-ready{background:var(--ny-teal-soft);border-color:var(--ny-teal-ln);color:var(--ny-teal)}
.ny-rcard-badge.is-resp{background:var(--ny-vermilion-soft);border-color:var(--ny-vermilion-ln);color:var(--ny-vermilion)}
.ny-rcard-badge.is-live{background:var(--ny-vermilion-soft);border-color:var(--ny-vermilion-ln);color:var(--ny-vermilion)}
.ny-rcard-title{
  font-family:var(--ny-serif);font-size:1.08em;font-weight:800;color:var(--ny-ink);
  line-height:1.45;margin:0 0 8px;
}
.ny-rcard-desc{font-size:.86em;color:var(--ny-ink2);line-height:1.7;margin:0}
.ny-rcard-foot{margin-top:auto;padding-top:16px}
.ny-rbtn{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;
  font:inherit;font-size:.84em;font-weight:750;cursor:pointer;white-space:nowrap;
  color:var(--ny-teal);background:var(--ny-teal-soft);border:1px solid var(--ny-teal-ln);
  transition:transform .14s ease,background .15s ease,border-color .15s ease;
}
.ny-rbtn:hover{transform:translateY(-1px);border-color:var(--ny-teal)}
.ny-rbtn.is-resp{color:var(--ny-vermilion);background:var(--ny-vermilion-soft);border-color:var(--ny-vermilion-ln)}
.ny-rbtn.is-resp:hover{border-color:var(--ny-vermilion)}
.ny-rbtn .ny-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.ny-rbtn:hover .ny-ico{transform:translateX(3px)}

.ny-rcard-songs{display:flex;flex-direction:column;gap:6px;margin:2px 0 0}
.ny-rcard-song{
  display:grid;grid-template-columns:22px minmax(0,1fr) auto;align-items:center;gap:8px;
  width:100%;padding:6px 10px;border-radius:8px;
  background:var(--ny-subtle);border:1px solid var(--ny-hairline);
  font:inherit;font-size:.83em;color:var(--ny-ink);text-align:left;cursor:pointer;
  transition:border-color .16s ease,background-color .16s ease,transform .16s ease;
}
.ny-rcard-song:hover{border-color:var(--ny-gold-ln);background:var(--ny-gold-soft);transform:translateX(2px)}
.ny-rcard-song-num{
  font-family:var(--ny-serif);font-size:.88em;font-weight:800;color:var(--ny-gold);font-variant-numeric:tabular-nums;
}
.ny-rcard-song-title{font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ny-rcard-song-key{
  font-size:.82em;font-weight:800;padding:1px 7px;border-radius:5px;
  background:var(--ny-card);border:1px solid var(--ny-gold-ln);color:var(--ny-teal);
  white-space:nowrap;font-variant-numeric:tabular-nums;
}

/* ── 6. 聚会资讯与爱心接送 ── */
.ny-venue-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px}
.ny-vcard{
  position:relative;overflow:hidden;display:flex;flex-direction:column;
  background:var(--ny-card);border:1px solid var(--ny-hairline);
  border-radius:16px;box-shadow:var(--ny-sh);padding:20px;min-width:0;
  transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease,border-color .25s ease;
}
.ny-vcard:hover{transform:translateY(-3px);box-shadow:var(--ny-sh-lg);border-color:var(--ny-gold-ln)}
.ny-vcard.has-spot::after{
  content:'';position:absolute;inset:0;pointer-events:none;z-index:0;opacity:0;
  background:radial-gradient(300px circle at var(--mx,50%) var(--my,50%),var(--ny-gold-soft),transparent 65%);
  transition:opacity .28s ease;
}
.ny-vcard.has-spot:hover::after{opacity:1}
.ny-vcard>*{position:relative;z-index:1}

.ny-vcard.is-shuttle{
  grid-column:1 / -1;flex-direction:row;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;
  background:linear-gradient(135deg,var(--ny-vermilion-soft),var(--ny-gold-soft) 72%),var(--ny-card);
  border:1px solid var(--ny-vermilion-ln);
}
.ny-vcard.is-shuttle:hover{border-color:var(--ny-vermilion)}
.ny-vcard-k{
  display:inline-flex;align-items:center;gap:6px;
  font-size:.78em;font-weight:800;letter-spacing:.08em;color:var(--ny-gold);margin:0 0 10px;
}
.ny-vcard.is-shuttle .ny-vcard-k{color:var(--ny-vermilion)}
.ny-pulse{
  position:relative;display:inline-block;width:6px;height:6px;border-radius:50%;
  background:var(--ny-vermilion);margin-left:2px;flex-shrink:0;
}
.ny-pulse::after{
  content:'';position:absolute;inset:0;border-radius:50%;background:var(--ny-vermilion);
  animation:ny-pulse-ring 2.2s cubic-bezier(.22,1,.36,1) infinite;
}
.ny-vcard-v{font-family:var(--ny-serif);font-size:1.05em;font-weight:800;line-height:1.5;margin:0;color:var(--ny-ink)}
.ny-vcard-sub{font-size:.86em;color:var(--ny-ink2);margin:6px 0 0;line-height:1.55}
.ny-vcard-foot{margin-top:auto;padding-top:16px}

.ny-vbtn{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 14px;border-radius:8px;
  font-size:.84em;font-weight:750;text-decoration:none;white-space:nowrap;
  color:var(--ny-teal);background:var(--ny-teal-soft);border:1px solid var(--ny-teal-ln);
  transition:transform .14s ease,border-color .15s ease;
}
.ny-vbtn .ny-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.ny-vbtn:hover{transform:translateY(-1px);border-color:var(--ny-teal)}
.ny-vbtn:hover .ny-ico{transform:translateX(3px)}

.ny-shuttle-btn{
  display:inline-flex;align-items:center;gap:8px;height:40px;padding:0 18px;border-radius:8px;
  background:var(--ny-vermilion);color:#fff9f2;font-weight:750;font-size:.9em;text-decoration:none;
  white-space:nowrap;box-shadow:0 4px 12px rgba(184,58,40,.22);
  transition:transform .16s cubic-bezier(.22,1,.36,1),opacity .15s;
}
.ny-shuttle-btn:hover{transform:translateY(-1px);opacity:.94}
.ny-shuttle-btn:active{transform:scale(.97)}

.ny-tels{display:flex;flex-direction:column;gap:8px}
.ny-tels a{
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  padding:7px 12px;border-radius:8px;font-size:.86em;font-weight:700;text-decoration:none;
  color:var(--ny-ink);background:var(--ny-subtle);border:1px solid var(--ny-hairline);
  font-variant-numeric:tabular-nums;transition:border-color .16s,color .16s,transform .16s;
}
.ny-tels a:hover{border-color:var(--ny-teal-ln);color:var(--ny-teal);transform:translateX(2px)}

@media(min-width:640px) and (max-width:959px){
  .ny-venue-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ny-vcard.is-shuttle{grid-column:auto;flex-direction:column;align-items:stretch;justify-content:flex-start}
}
@media(max-width:639px){
  .ny-venue-grid{grid-template-columns:1fr;gap:12px}
  .ny-vcard.is-shuttle{flex-direction:column;align-items:flex-start}
}

/* ── 7. 海报展示（单张居中陈列卡 / 多张画廊网格）── */
.ny-poster-feature{
  display:grid;grid-template-columns:minmax(220px,310px) minmax(0,1fr);gap:28px;align-items:center;
  background:var(--ny-card);border:1px solid var(--ny-hairline);border-radius:16px;
  box-shadow:var(--ny-sh);padding:24px;
}
.ny-poster-feature-thumb{
  width:100%;border-radius:12px;overflow:hidden;border:1px solid var(--ny-gold-ln);
  background:var(--ny-subtle);cursor:pointer;padding:0;display:block;
  box-shadow:var(--ny-sh);transition:transform .25s cubic-bezier(.22,1,.36,1),box-shadow .25s ease;
}
.ny-poster-feature-thumb:hover{transform:translateY(-3px);box-shadow:var(--ny-sh-lg)}
.ny-poster-feature-thumb img{display:block;width:100%!important;height:auto!important;object-fit:contain!important}
.ny-poster-feature-info{display:flex;flex-direction:column;gap:12px;min-width:0}
.ny-poster-feature-k{font-size:.76em;font-weight:800;letter-spacing:.16em;color:var(--ny-gold);margin:0}
.ny-poster-feature-t{font-family:var(--ny-serif);font-size:1.35em;font-weight:900;color:var(--ny-teal);margin:0;line-height:1.4}
.ny-poster-feature-desc{font-size:.92em;color:var(--ny-ink2);line-height:1.8;margin:0}
.ny-poster-feature-acts{display:flex;flex-wrap:wrap;gap:10px;margin-top:4px}
.ny-pbtn{
  display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 16px;border-radius:8px;
  font:inherit;font-size:.85em;font-weight:750;cursor:pointer;text-decoration:none;white-space:nowrap;
  background:var(--ny-teal);color:#fffdf8;border:1px solid transparent;
  transition:transform .15s ease,opacity .15s ease;
}
.ny-pbtn:hover{transform:translateY(-1px);opacity:.92}
.ny-pbtn.is-ghost{
  background:var(--ny-subtle);color:var(--ny-ink);border-color:var(--ny-border-md);
}
.ny-pbtn.is-ghost:hover{border-color:var(--ny-teal-ln);color:var(--ny-teal)}

@media(max-width:720px){
  .ny-poster-feature{grid-template-columns:1fr;gap:18px;padding:18px}
  .ny-poster-feature-thumb{max-width:300px;margin:0 auto}
}

.ny-posters{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.ny-poster{
  display:flex;flex-direction:column;width:100%;padding:0;text-align:left;font:inherit;color:inherit;
  background:var(--ny-card);border:1px solid var(--ny-hairline);border-radius:16px;
  overflow:hidden;box-shadow:var(--ny-sh);cursor:pointer;user-select:none;
  transition:transform .26s cubic-bezier(.22,1,.36,1),box-shadow .26s ease,border-color .24s ease;
}
.ny-poster:hover{transform:translateY(-4px);box-shadow:var(--ny-sh-lg);border-color:var(--ny-gold-ln)}
.ny-poster:focus-visible{outline:2px solid var(--ny-gold);outline-offset:2px}
.ny-poster-frame{
  aspect-ratio:1062 / 2000;width:100%;padding:0;background:var(--ny-subtle);
  display:flex;align-items:center;justify-content:center;overflow:hidden;
}
.ny-poster-frame img{
  display:block;width:100%!important;height:100%!important;object-fit:contain!important;
  transition:transform .36s cubic-bezier(.22,1,.36,1);
}
.ny-poster:hover .ny-poster-frame img{transform:scale(1.03)}
.ny-poster-cap{
  display:flex;align-items:center;justify-content:space-between;gap:8px;
  padding:11px 13px;border-top:1px solid var(--ny-hairline);
  font-size:.82em;font-weight:700;color:var(--ny-ink2);
}
.ny-poster-cap-t{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ny-poster-cap-ico{color:var(--ny-teal);display:inline-flex;flex-shrink:0}

/* ── 8. 建筑感极简页脚（隔离宿主 footer 样式）── */
.ny-footer{
  margin-top:36px;padding:26px 16px 6px;border:0;border-top:1px solid var(--ny-hairline);
  background:transparent!important;text-align:center;color:var(--ny-ink2);
}
.ny-footer-mark{display:inline-flex;color:var(--ny-gold);margin-bottom:10px}
.ny-footer-cn{font-family:var(--ny-serif);font-size:1.08em;font-weight:900;color:var(--ny-teal);margin:0 0 3px;letter-spacing:.06em}
.ny-footer-it{font-size:.82em;color:var(--ny-ink2);margin:0 0 6px}
.ny-footer-meta{font-size:.78em;color:var(--ny-ink3);letter-spacing:.12em;margin:0}

/* ── Toast ── */
#ny-toast{
  position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(16px);
  z-index:999200;padding:10px 18px;border-radius:8px;
  background:rgba(14,28,32,.94);color:#fff8ee;font-size:.86em;font-weight:700;
  box-shadow:0 12px 30px rgba(0,0,0,.32);opacity:0;pointer-events:none;
  transition:opacity .2s ease,transform .2s ease;max-width:calc(100vw - 28px);text-align:center;
}
#ny-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}

/* ── Lightbox Modal ── */
html.ny-lock,html.ny-lock body{overflow:hidden!important}
#ny-overlay{
  position:fixed;inset:0;background:var(--ny-bk);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  z-index:999000;display:none;
}
#ny-overlay.open{display:block;animation:ny-fade .2s ease}
@keyframes ny-fade{from{opacity:0}to{opacity:1}}
#ny-modal{
  position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);
  width:min(900px,calc(100vw - 20px));height:min(90vh,860px);
  background:var(--ny-bg);color:var(--ny-ink);border:1px solid var(--ny-border-md);
  border-radius:16px;box-shadow:0 48px 140px rgba(0,0,0,.5);overflow:hidden;
  z-index:999001;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
#ny-modal.open{display:flex;flex-direction:column;animation:ny-pop .24s cubic-bezier(.2,.8,.2,1)}
@keyframes ny-pop{from{opacity:0;transform:translate(-50%,-48%) scale(.96)}to{opacity:1;transform:translate(-50%,-50%) scale(1)}}
.ny-m-head{
  display:flex;align-items:center;gap:10px;padding:13px 18px;border-bottom:1px solid var(--ny-hairline);
  background:var(--ny-glass);backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px);
}
.ny-m-title{
  flex:1;min-width:0;font-family:var(--ny-serif);font-weight:800;font-size:1em;
  color:var(--ny-teal);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
}
.ny-m-idx{font-size:.82em;font-weight:750;color:var(--ny-ink2);flex-shrink:0;font-variant-numeric:tabular-nums}
.ny-m-close{
  flex-shrink:0;width:34px;height:34px;border-radius:8px;border:1px solid var(--ny-border-md);
  background:var(--ny-subtle);color:var(--ny-ink2);cursor:pointer;
  display:inline-flex;align-items:center;justify-content:center;
  transition:color .15s,border-color .15s,transform .12s;
}
.ny-m-close:hover{color:var(--ny-ink);border-color:var(--ny-teal-ln)}
.ny-m-close:active{transform:scale(.94)}
.ny-m-stage{
  position:relative;flex:1;min-height:0;display:flex;align-items:center;justify-content:center;
  padding:16px 56px;background:var(--ny-subtle);
}
.ny-m-stage img{
  max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;
  border-radius:10px;box-shadow:0 10px 32px rgba(0,0,0,.25);
}
.ny-m-stage img.is-swapping{animation:ny-img-swap .26s cubic-bezier(.22,1,.36,1) both}
.ny-m-nav{
  position:absolute;top:50%;transform:translateY(-50%);width:38px;height:38px;border-radius:8px;
  border:1px solid var(--ny-border-md);background:var(--ny-glass);color:var(--ny-ink);
  cursor:pointer;display:inline-flex;align-items:center;justify-content:center;
  box-shadow:var(--ny-sh);transition:border-color .15s,color .15s;
}
.ny-m-nav:hover{border-color:var(--ny-teal-ln);color:var(--ny-teal)}
.ny-m-nav.is-hidden{display:none}
.ny-m-prev{left:10px}
.ny-m-next{right:10px}
.ny-m-foot{
  display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;
  padding:12px 18px;border-top:1px solid var(--ny-hairline);background:var(--ny-card);
}
.ny-m-link{
  display:inline-flex;align-items:center;gap:6px;height:36px;padding:0 16px;border-radius:8px;
  background:var(--ny-teal);color:#fffdf8;font-size:.86em;font-weight:750;text-decoration:none;
}
.ny-m-link .ny-ico{transition:transform .2s cubic-bezier(.22,1,.36,1)}
.ny-m-link:hover .ny-ico{transform:translateX(3px)}
@media(max-width:639px){
  #ny-modal{left:0;top:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:none}
  #ny-modal.open{animation:ny-sheet .24s cubic-bezier(.2,.8,.2,1)}
  @keyframes ny-sheet{from{opacity:0;transform:translateY(4%)}to{opacity:1;transform:none}}
  .ny-m-stage{padding:12px 10px}
  .ny-m-nav{width:34px;height:34px;opacity:.92}
  .ny-m-prev{left:8px}
  .ny-m-next{right:8px}
}

/* ── Content Detail Modal (讲道 / 敬拜诗歌 / 献诗 / 直播回放) ── */
#ny-detail-overlay{
  position:fixed;inset:0;background:var(--ny-bk);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  z-index:999010;display:none;
}
#ny-detail-overlay.open{display:block;animation:ny-fade .2s ease}
#ny-detail-modal{
  position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);
  width:min(820px,calc(100vw - 20px));max-height:min(90vh,860px);
  background:var(--ny-bg);color:var(--ny-ink);border:1px solid var(--ny-border-md);
  border-radius:16px;box-shadow:0 48px 140px rgba(0,0,0,.5);overflow:hidden;
  z-index:999011;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;
}
#ny-detail-modal.open{display:flex;flex-direction:column;animation:ny-pop .24s cubic-bezier(.2,.8,.2,1)}
.ny-d-body{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:22px}
@media(max-width:639px){
  #ny-detail-modal{left:0;top:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:none}
  #ny-detail-modal.open{animation:ny-sheet .24s cubic-bezier(.2,.8,.2,1)}
  .ny-d-body{padding:16px 14px 32px}
}
.ny-d-meta{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 14px}
.ny-d-chip{
  display:inline-flex;align-items:center;gap:6px;padding:4px 11px;border-radius:6px;
  background:var(--ny-subtle);border:1px solid var(--ny-hairline);color:var(--ny-ink2);
  font-size:.8em;font-weight:700;
}
.ny-d-chip.is-teal{background:var(--ny-teal-soft);border-color:var(--ny-teal-ln);color:var(--ny-teal)}
.ny-d-title{font-family:var(--ny-serif);font-size:1.38em;font-weight:900;color:var(--ny-teal);margin:0 0 4px;line-height:1.4}
.ny-d-sub{font-family:var(--ny-serif);color:var(--ny-gold);font-weight:750;margin:0 0 18px;font-size:.94em}
.ny-d-block{
  background:var(--ny-card);border:1px solid var(--ny-hairline);border-radius:16px;
  padding:16px 18px;margin-bottom:13px;box-shadow:var(--ny-sh);
}
.ny-d-block:last-child{margin-bottom:0}
.ny-d-bt{font-size:.78em;font-weight:800;letter-spacing:.08em;color:var(--ny-gold);margin:0 0 10px}
.ny-d-scripture{font-family:var(--ny-serif);font-weight:750;margin:0;color:var(--ny-ink)}
.ny-d-keyverse{
  margin:0;padding:13px 16px;border-left:2.5px solid var(--ny-gold);
  background:var(--ny-gold-soft);border-radius:0 10px 10px 0;
  font-family:var(--ny-serif);font-weight:700;line-height:1.9;color:var(--ny-ink);
}
.ny-d-outline{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:8px}
.ny-d-outline li{position:relative;padding-left:1.1em;line-height:1.78}
.ny-d-outline li::before{content:'';position:absolute;left:0;top:.72em;width:5px;height:5px;border-radius:50%;background:var(--ny-gold)}
.ny-d-questions{margin:0;padding-left:1.35em;display:flex;flex-direction:column;gap:10px}
.ny-d-questions li{line-height:1.78}
.ny-d-questions li::marker{color:var(--ny-teal);font-weight:800}
.ny-d-audio{width:100%;margin-top:4px}
.ny-d-link{
  display:inline-flex;align-items:center;gap:7px;height:38px;padding:0 16px;border-radius:8px;
  background:var(--ny-teal);color:#fffdf8;font-size:.86em;font-weight:750;text-decoration:none;
}
.ny-d-link:hover{opacity:.92}
.ny-d-empty{
  padding:26px 20px;border-radius:16px;text-align:center;
  background:var(--ny-card);border:1px solid var(--ny-gold-ln);color:var(--ny-ink2);
}
.ny-d-empty-rule{width:32px;height:1.5px;margin:0 auto 12px;background:var(--ny-gold-ln)}
.ny-d-empty-t{font-family:var(--ny-serif);font-size:1.05em;font-weight:800;color:var(--ny-ink);margin:0 0 6px}
.ny-d-empty-p{margin:0 auto;max-width:480px;font-size:.9em;line-height:1.8}
.ny-video-wrap{
  position:relative;width:100%;aspect-ratio:16 / 9;border-radius:10px;overflow:hidden;
  background:#000;border:1px solid var(--ny-hairline);margin-bottom:14px;
}
.ny-video-wrap iframe{position:absolute;inset:0;width:100%;height:100%;border:0}
.ny-song-list{display:flex;flex-direction:column;gap:12px}
.ny-song-item{background:var(--ny-card);border:1px solid var(--ny-hairline);border-radius:14px;padding:15px 17px}
.ny-song-item h4{font-family:var(--ny-serif);font-size:1.04em;font-weight:800;color:var(--ny-teal);margin:0 0 4px}
.ny-song-item p{margin:0;color:var(--ny-ink2);font-size:.9em;white-space:pre-line;line-height:1.8}

/* ── 敬拜诗歌本弹窗（集成 YouthEngine）── */
#ny-detail-modal.is-worship{width:min(960px,calc(100vw - 20px));max-height:min(92vh,900px)}
@media(max-width:639px){
  #ny-detail-modal.is-worship{width:100vw;height:100dvh;max-height:100dvh}
}
#cecp-scorezoom{background:var(--ny-bg)!important;color:var(--ny-ink)}

.ny-w-setlist{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px}
.ny-w-pill{
  display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:6px 12px;border-radius:10px;
  border:1px solid var(--ny-hairline);background:var(--ny-card);color:var(--ny-ink2);
  font:inherit;font-size:.88em;font-weight:650;cursor:pointer;max-width:100%;
  transition:border-color .16s ease,background-color .16s ease,color .16s ease,box-shadow .16s ease;
}
.ny-w-pill:hover{color:var(--ny-ink);border-color:var(--ny-gold-ln)}
.ny-w-pill.active{
  background:var(--ny-gold-soft);color:var(--ny-ink);border-color:var(--ny-gold);
  box-shadow:0 0 0 1px var(--ny-gold-ln);font-weight:750;
}
.ny-w-num{font-family:var(--ny-serif);font-size:.86em;font-weight:800;opacity:.7;font-variant-numeric:tabular-nums}
.ny-w-pill.active .ny-w-num{color:var(--ny-teal);opacity:1}
.ny-w-key{
  font-size:.78em;font-weight:800;padding:1px 7px;border-radius:5px;
  background:var(--ny-subtle);border:1px solid var(--ny-hairline);color:var(--ny-ink2);white-space:nowrap;
}
.ny-w-pill.active .ny-w-key{background:var(--ny-teal);border-color:transparent;color:#fffdf8}

.ny-w-notebar{
  display:flex;align-items:center;flex-wrap:wrap;gap:8px 10px;
  padding:10px 14px;margin:0 0 14px;border-radius:12px;
  background:var(--ny-card);border:1px solid var(--ny-hairline);box-shadow:var(--ny-sh);
}
.ny-w-notebar-meta{font-size:.82em;font-weight:700;color:var(--ny-ink2);font-variant-numeric:tabular-nums}
.ny-w-note-pill{
  display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:7px;
  background:var(--ny-vermilion-soft);border:1px solid var(--ny-vermilion-ln);color:var(--ny-vermilion);
  font-size:.82em;font-weight:750;line-height:1.45;
}
.ny-w-note-dot{width:6px;height:6px;border-radius:50%;background:var(--ny-vermilion);flex:0 0 auto}
.ny-w-notebar-acts{margin-left:auto;display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}

.ny-w-panels{width:100%;max-width:100%;min-width:0}
.ny-w-panel{display:none;width:100%;max-width:100%;min-width:0;overflow-x:clip}
.ny-w-panel.is-active{display:block;animation:ny-row-fade .2s cubic-bezier(.22,1,.36,1) both}

.ny-w-host{
  width:100%;max-width:100%;min-width:0;overflow-x:clip;
  --ym-accent:var(--ny-gold);--ym-accent-hover:var(--ny-teal);--ym-accent-subtle:var(--ny-gold-soft);
  --ym-on-accent:#fffdf8;--ym-brand:var(--ny-teal);--ym-accent2:var(--ny-gold);--ym-on-brand:#fffdf8;
  --ym-glow:var(--ny-gold-soft);
  --ym-bg-base:var(--ny-bg);--ym-bg:var(--ny-bg);--ym-bg-elevated:var(--ny-card);
  --ym-bg-elevated-2:var(--ny-subtle);--ym-bg-sunken:var(--ny-subtle);
  --ym-card:var(--ny-card);--ym-panel:var(--ny-card);--ym-panel-2:var(--ny-subtle);--ym-soft:var(--ny-subtle);
  --ym-ink:var(--ny-ink);--ym-ink2:var(--ny-ink2);--ym-ink3:var(--ny-ink3);
  --ym-text-primary:var(--ny-ink);--ym-text-secondary:var(--ny-ink2);--ym-text-tertiary:var(--ny-ink3);
  --ym-line:var(--ny-hairline);--ym-border:var(--ny-hairline);--ym-border-md:var(--ny-border-md);
  --ym-separator:var(--ny-hairline);--ym-separator-strong:var(--ny-border-md);
}
@media(prefers-color-scheme:dark){
  .ny-w-host{--ym-on-accent:#0e1416;--ym-on-brand:#0e1416}
}
.ny-w-host .ym-song-tabs,.ny-w-host .lyric-hl-ctrl{display:none!important}
.ny-w-host .ym-songs-wrap{margin-top:0;width:100%;max-width:100%}
.ny-w-host .sw-wrap{margin-bottom:8px;max-width:100%;min-width:0}
.ny-w-host .sw-panel{
  display:none!important;max-height:none!important;overflow-x:clip!important;overflow-y:visible!important;transition:none!important;
}
.ny-w-host .sw-panel.open{display:block!important;animation:ny-row-fade .18s cubic-bezier(.22,1,.36,1) both}
.ny-w-host .sw-panel.open.ny-fitting .sw-page,
.ny-w-host .sw-panel.open.ny-fitting .ml-staff-panel{opacity:0}
.ny-w-host .sw-panel.open .sw-page,
.ny-w-host .sw-panel.open .ml-staff-panel{transition:opacity .16s ease-out}
.ny-w-host .sw-score img{display:block;max-width:100%;height:auto}

.ny-target-key-banner{
  display:inline-flex;align-items:center;gap:6px;margin:0 0 10px;padding:5px 11px;
  border-radius:8px;background:var(--ny-gold-soft);border:1px solid var(--ny-gold-ln);
  color:var(--ny-gold);font-size:.82em;font-weight:750;
}
.ny-score-top-acts{display:inline-flex;align-items:center;gap:6px;margin-left:auto;margin-right:8px}
.ny-score-dark-btn{
  border:1px solid var(--ny-border-md);background:var(--ny-card);color:var(--ny-ink2);
  font:inherit;font-size:.76em;font-weight:700;padding:3px 9px;border-radius:6px;cursor:pointer;
  transition:border-color .15s ease,background-color .15s ease,color .15s ease;
}
.ny-score-dark-btn:hover{border-color:var(--ny-gold-ln);color:var(--ny-ink)}
.ny-score-dark-btn.on{background:var(--ny-teal);color:#fffdf8;border-color:transparent}

.ny-score-stage{position:relative;display:block;width:100%;user-select:none}
.ny-score-stage img{
  background:transparent!important;background-color:transparent!important;
  margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;
}
.ny-score-stage.is-dark-score img{filter:invert(.92) hue-rotate(180deg) contrast(1.06)}

.ny-trans-note-row{
  display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;
  margin:0 0 3px;line-height:1.18;width:100%;box-sizing:border-box;
}
.ny-trans-note-row.has-sec-label{margin-bottom:18px}
.ny-trans-note-row.align-mid{justify-content:center}
.ny-trans-note-row.align-end{justify-content:flex-end}
.ny-trans-note-row.align-between{justify-content:space-between}
.ny-trans-note-chip{
  display:inline-flex;align-items:center;padding:1.5px 7px;border-radius:4px;
  font-family:"PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif;
  font-size:11px;font-weight:700;letter-spacing:0;
  color:#B41C32;background:rgba(180,28,50,.09);border:1px solid rgba(180,28,50,.28);
  white-space:nowrap;max-width:100%;
}
.ny-trans-note-chip.tone-cobalt{color:#1D5FD6;background:rgba(29,95,214,.08);border-color:rgba(29,95,214,.26)}
.ny-trans-note-chip.tone-emerald{color:#157A4B;background:rgba(21,122,75,.09);border-color:rgba(21,122,75,.26)}
.ny-mod-row{
  position:relative;width:100%;height:22px;margin:0 0 2px;box-sizing:border-box;pointer-events:none;
}
.ny-mod-tag{
  position:absolute;left:0;top:50%;transform:translateY(-50%);
  display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;
  font-family:"PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif;
  font-size:11.5px;font-weight:700;line-height:1.25;letter-spacing:0;
  color:#B41C32;background:rgba(180,28,50,.09);border:1px solid rgba(180,28,50,.28);
  white-space:nowrap;
}
.ny-mod-chord{
  position:absolute;top:50%;transform:translate(-50%,-50%);
  display:inline-flex;align-items:center;padding:1px 5px;border-radius:4px;
  font-family:'Space Mono',ui-monospace,monospace;font-size:14px;font-weight:700;line-height:1.1;
  color:#B41C32;background:rgba(180,28,50,.08);border:1px solid rgba(180,28,50,.24);
  white-space:nowrap;
}
.sw-lb.is-notes-hidden .ny-trans-note-row,.sw-lb.is-notes-hidden .ny-mod-row{display:none!important}

.ny-w-pager{
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  margin-top:16px;padding-top:14px;border-top:1px solid var(--ny-hairline);
}
.ny-w-pbtn{
  display:inline-flex;align-items:center;gap:5px;height:36px;padding:0 13px;border-radius:8px;
  border:1px solid var(--ny-border-md);background:var(--ny-card);color:var(--ny-ink);
  font:inherit;font-size:.84em;font-weight:700;cursor:pointer;white-space:nowrap;
  transition:border-color .15s ease,color .15s ease,opacity .15s ease;
}
.ny-w-pbtn:hover:not(:disabled){border-color:var(--ny-teal);color:var(--ny-teal)}
.ny-w-pbtn:disabled{opacity:.35;cursor:default}
.ny-w-pinfo{
  font-family:var(--ny-serif);font-size:.86em;font-weight:700;color:var(--ny-ink2);
  text-align:center;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
}

@media(max-width:639px){
  .ny-w-setlist{gap:6px}
  .ny-w-pill{min-height:34px;padding:5px 10px;font-size:.83em;gap:5px}
  .ny-w-notebar{padding:9px 11px;gap:6px 8px}
  .ny-w-notebar-acts{margin-left:0}
  .ny-w-pbtn{height:34px;padding:0 10px;font-size:.8em}
}

/* ── Loading / error ── */
.ny-loading,.ny-error{text-align:center;padding:60px 20px;color:var(--ny-ink2)}
.ny-error{color:var(--ny-vermilion)}
`;
    document.head.appendChild(style);
  }

  /* ══════════════ 阅读进度条 ══════════════ */
  function ensureProgressBar() {
    var bar = document.getElementById('ny-progress');
    if (!bar) {
      bar = el('div', { id: 'ny-progress', 'aria-hidden': 'true' });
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

  /* ══════════════ 滚动渐显 ══════════════ */
  var _obs = null;
  function reveal(node, idx, stepMs) {
    var step = typeof stepMs === 'number' ? stepMs : 55;
    node.classList.add('ny-reveal');
    if (typeof idx === 'number') node.style.animationDelay = Math.min(idx * step, 240) + 'ms';

    node.addEventListener('animationend', function onEnd(e) {
      if (e.target !== node) return;
      node.classList.remove('ny-reveal', 'in');
      node.classList.add('ny-revealed');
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
    else node.classList.add('ny-revealed');
    return node;
  }

  /* ══════════════ Toast ══════════════ */
  function showToast(msg) {
    var toast = document.getElementById('ny-toast');
    if (!toast) {
      toast = el('div', { id: 'ny-toast', role: 'status', 'aria-live': 'polite' });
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
  var _mPrevBtn = null, _mNextBtn = null;
  var _posters = [], _activePosterIdx = 0, _lastTrigger = null;

  function ensureModal() {
    if (_modal) return;
    _overlay = el('div', { id: 'ny-overlay' });
    _modal = el('div', { id: 'ny-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': '海报预览' });
    _mTitle = div('ny-m-title');
    _mIdx = div('ny-m-idx');
    var closeBtn = el('button', { class: 'ny-m-close', type: 'button', 'aria-label': '关闭预览' }, [svgIcon('close', 17)]);

    _mPrevBtn = el('button', { class: 'ny-m-nav ny-m-prev', type: 'button', 'aria-label': '上一张' }, [svgIcon('chevL', 18)]);
    _mNextBtn = el('button', { class: 'ny-m-nav ny-m-next', type: 'button', 'aria-label': '下一张' }, [svgIcon('chevR', 18)]);
    _mImg = el('img', { alt: '活动海报' });
    var stage = div('ny-m-stage', [_mPrevBtn, _mImg, _mNextBtn]);

    _mLink = el('a', { class: 'ny-m-link', target: '_blank', rel: 'noopener noreferrer' }, [
      el('span', { text: '打开原图' }),
      svgIcon('arrow', 15)
    ]);
    var hint = el('span', { style: 'font-size:.82em;color:var(--ny-ink2)', text: 'ESC 关闭预览' });
    var foot = div('ny-m-foot', [hint, _mLink]);

    _modal.appendChild(div('ny-m-head', [_mTitle, _mIdx, closeBtn]));
    _modal.appendChild(stage);
    _modal.appendChild(foot);
    document.body.appendChild(_overlay);
    document.body.appendChild(_modal);

    closeBtn.addEventListener('click', function () { closeModal(false); });
    _overlay.addEventListener('click', function () { closeModal(false); });
    _mPrevBtn.addEventListener('click', function () { stepModal(-1); });
    _mNextBtn.addEventListener('click', function () { stepModal(1); });
    document.addEventListener('keydown', function (e) {
      if (!_modal.classList.contains('open')) return;
      if (e.key === 'Escape') closeModal(false);
      else if (e.key === 'ArrowLeft' && _posters.length > 1) stepModal(-1);
      else if (e.key === 'ArrowRight' && _posters.length > 1) stepModal(1);
    });
  }

  function renderModalPoster() {
    if (!_posters.length) return;
    var p = _posters[_activePosterIdx];
    var url = resolveAsset(p.url);
    var multi = _posters.length > 1;
    _mTitle.textContent = p.label || '海报原图';
    _mIdx.textContent = multi ? ((_activePosterIdx + 1) + ' / ' + _posters.length) : '';
    _mPrevBtn.classList.toggle('is-hidden', !multi);
    _mNextBtn.classList.toggle('is-hidden', !multi);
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
    document.documentElement.classList.add('ny-lock');
    var closeBtn = _modal.querySelector('.ny-m-close');
    if (closeBtn) requestAnimationFrame(function () { closeBtn.focus(); });
  }

  function closeModal(silent) {
    if (!_modal) return;
    _overlay.classList.remove('open');
    _modal.classList.remove('open');
    if (silent !== true) {
      document.documentElement.classList.remove('ny-lock');
      if (_lastTrigger && typeof _lastTrigger.focus === 'function') {
        _lastTrigger.focus();
      }
      _lastTrigger = null;
    }
  }

  /* ══════════════ Content Detail Modal ══════════════ */
  var _dOverlay = null, _dModal = null, _dTitle = null, _dBody = null, _dTrigger = null;

  function ensureDetailModal() {
    if (_dModal) return;
    _dOverlay = el('div', { id: 'ny-detail-overlay' });
    _dModal = el('div', { id: 'ny-detail-modal', role: 'dialog', 'aria-modal': 'true' });
    _dTitle = div('ny-m-title');
    var closeBtn = el('button', { class: 'ny-m-close', type: 'button', 'aria-label': '关闭详情' }, [svgIcon('close', 17)]);
    _dBody = div('ny-d-body');

    _dModal.appendChild(div('ny-m-head', [_dTitle, closeBtn]));
    _dModal.appendChild(_dBody);
    document.body.appendChild(_dOverlay);
    document.body.appendChild(_dModal);

    closeBtn.addEventListener('click', function () { closeDetailModal(false); });
    _dOverlay.addEventListener('click', function () { closeDetailModal(false); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && _dModal && _dModal.classList.contains('open')) {
        var cz = document.getElementById('cecp-scorezoom');
        if (cz && cz.classList.contains('open')) return;
        closeDetailModal(false);
      }
    });
  }

  function openDetailModal(title, contentEl, trigger, opts) {
    closeModal(true);
    ensureDetailModal();
    _dTrigger = trigger || null;
    _dTitle.textContent = title || '';
    _dModal.classList.toggle('is-worship', Boolean(opts && opts.wide));
    _dBody.innerHTML = '';
    _dBody.appendChild(contentEl);
    _dBody.scrollTop = 0;
    _dOverlay.classList.add('open');
    _dModal.classList.add('open');
    document.documentElement.classList.add('ny-lock');
    requestAnimationFrame(function () {
      _dBody.scrollTop = 0;
      var closeBtn = _dModal.querySelector('.ny-m-close');
      if (closeBtn) closeBtn.focus();
    });
  }

  function closeDetailModal(silent) {
    if (!_dModal) return;
    pauseWorshipAudio(_dModal);
    _dOverlay.classList.remove('open');
    _dModal.classList.remove('open');
    if (silent !== true) {
      document.documentElement.classList.remove('ny-lock');
      if (_dTrigger && typeof _dTrigger.focus === 'function') {
        _dTrigger.focus();
      }
      _dTrigger = null;
    }
  }

  /* ══════════════ YouthEngine 诗歌移调、编曲笔记与暗色谱面 ══════════════ */
  function adjustPageHeightForNotes(lbDiv) {
    if (!lbDiv) return;
    var pageEl = lbDiv.closest('.sw-page');
    if (!pageEl) return;

    if (!pageEl.dataset.nyNotesExpanded || pageEl.style.height !== (pageEl.dataset.nyExpandedH || '')) {
      pageEl.dataset.nyBaseH = pageEl.style.height || '';
      delete pageEl.dataset.nyNotesExpanded;
      delete pageEl.dataset.nyExpandedH;
      Array.prototype.forEach.call(lbDiv.querySelectorAll('.sw-lline'), function (ln) {
        ln.dataset.nyBasePb = ln.style.paddingBottom || '';
      });
    } else {
      pageEl.style.height = pageEl.dataset.nyBaseH || '';
      delete pageEl.dataset.nyNotesExpanded;
      delete pageEl.dataset.nyExpandedH;
      Array.prototype.forEach.call(lbDiv.querySelectorAll('.sw-lline'), function (ln) {
        if ('nyBasePb' in ln.dataset) ln.style.paddingBottom = ln.dataset.nyBasePb;
      });
    }

    if (!_showNotesMode || !lbDiv.querySelector('.ny-trans-note-row, .ny-mod-row')) return;

    var tf = lbDiv.style.transform || '';
    var mTrans = /translate\([^,]+,\s*([0-9.-]+)px\)/.exec(tf);
    var mScale = /scale\(([0-9.-]+)\)/.exec(tf);
    var offY = mTrans ? parseFloat(mTrans[1]) : 0;
    var s = (mScale && parseFloat(mScale[1]) > 0) ? parseFloat(mScale[1]) : 1;
    var pageH = parseFloat(pageEl.style.height) || pageEl.clientHeight || 0;
    if (!pageH) return;

    var foot = pageEl.querySelector('.sw-page-foot');
    var footH = foot ? foot.getBoundingClientRect().height : 0;
    var overflow = (offY + lbDiv.scrollHeight * s + footH + 6) - pageH;

    if (overflow > 1) {
      var lines = Array.prototype.slice.call(lbDiv.querySelectorAll('.sw-lline'));
      var totalPb = 0;
      lines.forEach(function (ln) { totalPb += parseFloat(ln.style.paddingBottom) || 0; });
      if (totalPb > 1) {
        var neededUnscaled = overflow / s;
        var ratio = Math.max(0, 1 - Math.min(1, neededUnscaled / totalPb));
        lines.forEach(function (ln) {
          var pb = parseFloat(ln.style.paddingBottom) || 0;
          if (pb > 0) ln.style.paddingBottom = (pb * ratio).toFixed(2) + 'px';
        });
        overflow = (offY + lbDiv.scrollHeight * s + footH + 6) - pageH;
      }
      if (overflow > 1) {
        var expandedH = Math.ceil(pageH + overflow + 4) + 'px';
        pageEl.style.height = expandedH;
        pageEl.dataset.nyNotesExpanded = '1';
        pageEl.dataset.nyExpandedH = expandedH;
      }
    }
  }

  function buildAboveChordsRow(lineEl, item, curSemi, st, preferFlat, origKey, lbScale) {
    var shift = Number(item.shift) || 0;
    var modKeySemi = curSemi !== undefined ? (((curSemi + shift) % 12 + 12) % 12) : undefined;
    var modKeyName = modKeySemi !== undefined
      ? (preferFlat ? KEY_SET_FLAT[modKeySemi] : KEY_SET_SHARP[modKeySemi])
      : '';
    var modPreferFlat = resolveKeyPreferFlat(modKeyName, preferFlat);
    var totalSt = (((st + shift) % 12 + 12) % 12);
    var preserveModOrig = (totalSt === 0 && modPreferFlat === !!FLAT_KEYS[origKey]);

    var chords = Array.prototype.slice.call(lineEl.querySelectorAll('.p-chord:not(.empty)'));
    var lnRect = lineEl.getBoundingClientRect();
    var rScale = (lineEl.offsetWidth && lnRect.width) ? (lnRect.width / lineEl.offsetWidth) : lbScale;
    if (!(rScale > 0)) rScale = 1;
    var lineW = lineEl.offsetWidth || (lnRect.width / rScale) || 1;

    var anchors = [];
    chords.forEach(function (ch) {
      var src = (ch.dataset && ch.dataset.sourceChord) ? ch.dataset.sourceChord : (ch.textContent || '');
      src = String(src || '').split(',')[0].trim();
      if (!src) return;
      var rg = document.createRange();
      rg.selectNodeContents(ch);
      var cr = rg.getBoundingClientRect();
      if (!(cr.width > 0) && !(cr.height > 0)) cr = ch.getBoundingClientRect();
      var cx = ((cr.left + cr.right) / 2 - lnRect.left) / rScale;
      var text = transposeChordExpr(src, totalSt, modPreferFlat, preserveModOrig);
      if (text) anchors.push({ cx: cx, text: text });
    });

    var modRow = div('ny-mod-row');
    var tagEl = null;
    if (item.label) {
      var labelTxt = String(item.label).replace(/\{\{KEY\}\}/g, modKeyName);
      tagEl = el('span', { class: 'ny-mod-tag', text: labelTxt });
      modRow.appendChild(tagEl);
    }

    var badgeItems = anchors.map(function (a) {
      var span = el('span', { class: 'ny-mod-chord', text: a.text });
      span.style.left = Math.max(8, Math.min(lineW - 8, a.cx)).toFixed(1) + 'px';
      modRow.appendChild(span);
      return { cx: a.cx, el: span };
    });

    return { row: modRow, tagEl: tagEl, badges: badgeItems, lnRect: lnRect, rScale: rScale, lineW: lineW };
  }

  function resolveModRowCollisions(built) {
    if (!built || !built.badges.length) return;
    var lnRect = built.row.getBoundingClientRect();
    var sc = built.rScale || 1;
    var minLeft = 0;
    if (built.tagEl) {
      var tr = built.tagEl.getBoundingClientRect();
      minLeft = ((tr.right - lnRect.left) / sc) + 6;
    }
    var prevRight = minLeft;
    built.badges.forEach(function (b) {
      var br = b.el.getBoundingClientRect();
      var halfW = (br.width / sc) / 2;
      var center = b.cx;
      if (center - halfW < prevRight) center = prevRight + halfW;
      if (center + halfW > built.lineW) center = Math.max(prevRight + halfW, built.lineW - halfW);
      b.el.style.left = center.toFixed(1) + 'px';
      prevRight = center + halfW + 4;
    });
  }

  function applyTransposeAnnotations(lbDiv, songEntry, hostEl) {
    if (!lbDiv) return;
    Array.prototype.forEach.call(lbDiv.querySelectorAll('.ny-trans-note-row, .ny-mod-row'), function (n) {
      if (n.parentNode) n.parentNode.removeChild(n);
    });
    lbDiv.classList.toggle('is-notes-hidden', !_showNotesMode);

    var notes = songEntry && Array.isArray(songEntry.notes) ? songEntry.notes : [];
    var lines = Array.prototype.slice.call(lbDiv.querySelectorAll('.sw-lline'));
    if (!notes.length || !lines.length) {
      adjustPageHeightForNotes(lbDiv);
      return;
    }

    var host = lbDiv.closest('.sw-wrap, .ny-w-host') || ((hostEl && hostEl.isConnected) ? hostEl : null);
    var origKey = normKeyName(songEntry.key || 'C') || 'C';
    var kPillEl = host ? host.querySelector('.sw-kpill') : null;
    var kMatch = kPillEl ? (kPillEl.textContent || '').match(/1\s*=\s*([A-G][#b♯♭]?)/) : null;
    var curKey = kMatch ? normKeyName(kMatch[1]) : origKey;
    var enhBtn = host ? host.querySelectorAll('.sw-key-actions .sw-kb')[3] : null;
    var enhTxt = enhBtn ? enhBtn.textContent.trim() : '';
    var preferFlat = enhTxt === '♭' ? true : (enhTxt === '#' || enhTxt === '♯' ? false : !!FLAT_KEYS[curKey]);
    var origSemi = KEY_TO_SEMI[origKey];
    var curSemi = KEY_TO_SEMI[curKey];
    var st = (origSemi !== undefined && curSemi !== undefined) ? (((curSemi - origSemi) % 12 + 12) % 12) : 0;
    var preserveOrig = (st === 0 && preferFlat === !!FLAT_KEYS[origKey]);

    var byLine = {};
    notes.forEach(function (n) {
      var lnNum = Number(n.line);
      if (!(lnNum > 0) || lnNum > lines.length) return;
      if (!byLine[lnNum]) byLine[lnNum] = [];
      byLine[lnNum].push(n);
    });

    var tfScaleMatch = /scale\(([0-9.-]+)\)/.exec(lbDiv.style.transform || '');
    var lbScale = (tfScaleMatch && parseFloat(tfScaleMatch[1]) > 0) ? parseFloat(tfScaleMatch[1]) : 1;

    Object.keys(byLine).forEach(function (k) {
      var lineEl = lines[Number(k) - 1];
      var items = byLine[k];
      if (!lineEl || !items.length) return;

      var modItems = items.filter(function (it) { return it.type === 'above-chords'; });
      var textItems = items.filter(function (it) { return it.type !== 'above-chords'; });
      var labelRow = lineEl.querySelector('.strict-label-row');
      var secLabel = labelRow ? labelRow.querySelector('.sec-label') : null;
      var lastInserted = null;

      modItems.forEach(function (it) {
        var built = buildAboveChordsRow(lineEl, it, curSemi, st, preferFlat, origKey, lbScale);
        if (lastInserted && lastInserted.nextSibling) {
          lineEl.insertBefore(built.row, lastInserted.nextSibling);
        } else {
          lineEl.insertBefore(built.row, lineEl.firstChild);
        }
        resolveModRowCollisions(built);
        lastInserted = built.row;
      });

      if (textItems.length) {
        var poses = textItems.map(function (it) { return it.pos || 'start'; });
        var allEnd = poses.every(function (p) { return p === 'end'; });
        var allMid = poses.every(function (p) { return p === 'mid'; });
        var allStart = poses.every(function (p) { return p === 'start'; });
        var alignCls = allEnd ? ' align-end' : (allMid ? ' align-mid' : (!allStart ? ' align-between' : ''));
        var noteRow = div('ny-trans-note-row' + alignCls + (secLabel ? ' has-sec-label' : ''));
        textItems.forEach(function (it) {
          var toneCls = it.tone === 'cobalt' ? ' tone-cobalt' : (it.tone === 'emerald' ? ' tone-emerald' : '');
          noteRow.appendChild(el('span', {
            class: 'ny-trans-note-chip' + toneCls,
            text: renderTransposedNoteText(it.text, st, preferFlat, preserveOrig)
          }));
        });
        if (lastInserted && lastInserted.nextSibling) {
          lineEl.insertBefore(noteRow, lastInserted.nextSibling);
        } else {
          lineEl.insertBefore(noteRow, lineEl.firstChild);
        }
        lastInserted = noteRow;
      }

      if (lastInserted && secLabel && secLabel.getAttribute('data-sl-pos') !== 'below') {
        var slRect = secLabel.getBoundingClientRect();
        var lrRect = labelRow.getBoundingClientRect();
        if (slRect.height > 0 && slRect.top < lrRect.top) {
          var rise = (lrRect.top - slRect.top) / lbScale;
          var baseGap = lastInserted.classList.contains('ny-mod-row') ? 2 : 18;
          lastInserted.style.marginBottom = Math.max(baseGap, Math.ceil(rise + 5)) + 'px';
        }
      }
    });

    Array.prototype.forEach.call(lines, function (ln) {
      var freeTags = ln.querySelectorAll('.sec-free-host .sec-label-free');
      if (!freeTags.length) return;
      var rowEl = ln.querySelector('.sw-lrow');
      if (!rowEl) return;
      var lnRect = ln.getBoundingClientRect();
      var rowRect = rowEl.getBoundingClientRect();
      var rScale = (rowEl.offsetWidth && rowRect.width) ? (rowRect.width / rowEl.offsetWidth) : lbScale;
      if (!(rScale > 0) || !(rowRect.height > 0)) return;
      var rowOffT = (rowRect.top - lnRect.top) / rScale;
      Array.prototype.forEach.call(freeTags, function (ft) {
        var dy = Number(ft.getAttribute('data-fl-dy')) || 0;
        ft.style.top = (rowOffT + dy).toFixed(1) + 'px';
      });
    });

    adjustPageHeightForNotes(lbDiv);
  }

  function syncNotesModeUI() {
    var scope = _dModal || document;
    Array.prototype.forEach.call(scope.querySelectorAll('.sw-lb'), function (lb) {
      lb.classList.toggle('is-notes-hidden', !_showNotesMode);
      if (lb.__nySyncNotes) lb.__nySyncNotes();
    });
    Array.prototype.forEach.call(scope.querySelectorAll('.ny-notes-btn'), function (b) {
      b.classList.toggle('on', _showNotesMode);
      b.textContent = _showNotesMode ? '编曲笔记 开' : '编曲笔记 关';
      b.setAttribute('aria-pressed', String(_showNotesMode));
    });
  }

  function toggleShowNotes() {
    _showNotesMode = !_showNotesMode;
    try { localStorage.setItem('ny-show-notes', _showNotesMode ? '1' : '0'); } catch (_) {}
    syncNotesModeUI();
  }

  function toggleDarkScore() {
    _darkScoreMode = !_darkScoreMode;
    try { localStorage.setItem('ny-dark-score', _darkScoreMode ? '1' : '0'); } catch (_) {}
    var scope = _dModal || document;
    Array.prototype.forEach.call(scope.querySelectorAll('.ny-score-stage'), function (st) {
      st.classList.toggle('is-dark-score', _darkScoreMode);
    });
    Array.prototype.forEach.call(scope.querySelectorAll('.ny-score-dark-btn:not(.ny-notes-btn)'), function (b) {
      b.classList.toggle('on', _darkScoreMode);
      b.textContent = _darkScoreMode ? '亮色谱面' : '暗色谱面';
      b.setAttribute('aria-pressed', String(_darkScoreMode));
    });
  }

  function observeTransposeLines(hostEl, songEntry) {
    var lbDiv = hostEl.querySelector('.sw-lb');
    if (!lbDiv) return;
    if (lbDiv.__nyObserved) {
      if (lbDiv.__nySyncNotes) lbDiv.__nySyncNotes();
      return;
    }
    lbDiv.__nyObserved = true;

    var wrapRoot = lbDiv.closest('.sw-wrap') || hostEl;
    var swPanel = wrapRoot.querySelector('.sw-panel');
    var swTog = wrapRoot.querySelector('.sw-tog');
    var applying = false;
    var rafId = 0;
    var revealRaf1 = 0;
    var revealRaf2 = 0;
    var revealTimer = 0;

    function hasNotes() {
      return !!(songEntry && Array.isArray(songEntry.notes) && songEntry.notes.length);
    }
    function sync() {
      if (applying) return;
      applying = true;
      try { applyTransposeAnnotations(lbDiv, songEntry, wrapRoot); } finally { applying = false; }
    }
    function scheduleSync() {
      if (!hasNotes()) return;
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(function () {
        rafId = requestAnimationFrame(sync);
      });
    }
    function clearPendingReveal() {
      cancelAnimationFrame(revealRaf1);
      cancelAnimationFrame(revealRaf2);
      clearTimeout(revealTimer);
      revealRaf1 = 0;
      revealRaf2 = 0;
      revealTimer = 0;
    }
    function revealFittedScore() {
      clearPendingReveal();
      if (swPanel) swPanel.classList.remove('ny-fitting');
      if (hasNotes()) sync();
    }

    var ksBox = wrapRoot.querySelector('.sw-ks');
    if (ksBox && !ksBox.__nyNotesBound) {
      ksBox.__nyNotesBound = true;
      ksBox.addEventListener('click', function () {
        if (hasNotes()) scheduleSync();
      });
    }

    var staffBar = wrapRoot.querySelector('.ml-staff-bar');
    if (staffBar && hasNotes() && !staffBar.querySelector('.ny-notes-btn')) {
      var staffNotesBtn = el('button', {
        class: 'ml-staff-button ny-notes-btn' + (_showNotesMode ? ' on' : ''),
        type: 'button',
        'aria-pressed': String(_showNotesMode),
        text: _showNotesMode ? '编曲笔记 开' : '编曲笔记 关'
      });
      staffNotesBtn.addEventListener('click', toggleShowNotes);
      staffBar.appendChild(staffNotesBtn);
    }

    if (swTog && swPanel) {
      swTog.addEventListener('click', function () {
        clearPendingReveal();
        var willOpen = !swPanel.classList.contains('open');
        if (willOpen) {
          swPanel.classList.add('ny-fitting');
          revealRaf1 = requestAnimationFrame(function () {
            revealRaf1 = 0;
            revealRaf2 = requestAnimationFrame(function () {
              revealRaf2 = 0;
              revealFittedScore();
            });
          });
          revealTimer = setTimeout(revealFittedScore, 260);
        } else {
          swPanel.classList.remove('ny-fitting');
        }
      }, true);
    }

    lbDiv.addEventListener('cecp-score-fitted', revealFittedScore);
    lbDiv.addEventListener('cecp-score-chords-updated', function () {
      if (hasNotes()) sync();
    });

    var obs = new MutationObserver(function (muts) {
      if (applying || !hasNotes()) return;
      if (swPanel && !swPanel.classList.contains('open')) return;
      var changed = muts.some(function (m) {
        if (m.type === 'attributes') return true;
        return Array.prototype.some.call(m.addedNodes, function (n) {
          return n.nodeType === 1
            && !n.classList.contains('ny-trans-note-row')
            && !n.classList.contains('ny-mod-row');
        });
      });
      if (changed) scheduleSync();
    });
    obs.observe(lbDiv, { childList: true, attributes: true, attributeFilter: ['style'] });
    lbDiv.__nySyncNotes = scheduleSync;
  }

  function applyDefaultTargetKey(wrapRoot, songEntry) {
    if (!wrapRoot || !songEntry || !songEntry.targetKey || normKeyName(songEntry.targetKey) === normKeyName(songEntry.key || '')) return;
    if (wrapRoot.__nyTargetKeyApplied) return;
    if (!wrapRoot.isConnected || wrapRoot.offsetWidth <= 0) return;
    wrapRoot.__nyTargetKeyApplied = true;

    if (!wrapRoot.querySelector('.ny-target-key-banner')) {
      var banner = el('div', {
        class: 'ny-target-key-banner',
        text: '已自动移调至 1 = ' + songEntry.targetKey + '（曲库原调 ' + (songEntry.key || '') + '）'
      });
      var swPanelEl = wrapRoot.querySelector('.sw-panel');
      if (swPanelEl && swPanelEl.parentNode === wrapRoot) {
        wrapRoot.insertBefore(banner, swPanelEl);
      } else {
        wrapRoot.appendChild(banner);
      }
    }

    var targetKey = normKeyName(songEntry.targetKey);
    var enhBtn = wrapRoot.querySelectorAll('.sw-key-actions .sw-kb')[3];
    if (enhBtn) {
      var enhTxt = enhBtn.textContent.trim();
      if (SHARP_TARGET_KEYS[targetKey] && enhTxt === '♭') enhBtn.click();
      else if (FLAT_KEYS[targetKey] && (enhTxt === '#' || enhTxt === '♯')) enhBtn.click();
    }

    var btns = wrapRoot.querySelectorAll('.sw-kg:not(.sw-key-actions) .sw-kb');
    var matchBtn = null;
    for (var i = 0; i < btns.length; i++) {
      if (normKeyName(btns[i].textContent) === targetKey) { matchBtn = btns[i]; break; }
    }
    if (!matchBtn && enhBtn) {
      enhBtn.click();
      btns = wrapRoot.querySelectorAll('.sw-kg:not(.sw-key-actions) .sw-kb');
      for (var j = 0; j < btns.length; j++) {
        if (normKeyName(btns[j].textContent) === targetKey) { matchBtn = btns[j]; break; }
      }
    }
    if (matchBtn) matchBtn.click();

    var tog = wrapRoot.querySelector('.sw-tog');
    var panel = wrapRoot.querySelector('.sw-panel');
    if (tog && panel && !panel.classList.contains('open')) tog.click();

    if (panel && panel.classList.contains('open')) {
      requestAnimationFrame(function () {
        if (!wrapRoot.isConnected) return;
        panel.classList.remove('ny-fitting');
        var pg = panel.querySelector('.sw-page');
        var lb = panel.querySelector('.sw-lb');
        if ((pg && pg.classList.contains('is-fitting')) || panel.offsetHeight < 40) {
          if (pg) pg.classList.remove('is-fitting');
          try { window.dispatchEvent(new Event('resize')); } catch (_) {}
        }
        if (lb && lb.__nySyncNotes) lb.__nySyncNotes();
      });
    }
  }

  function enhanceWorshipSongHost(hostEl, songEntry) {
    if (!hostEl) return;

    Array.prototype.forEach.call(hostEl.querySelectorAll('audio'), function (audio) {
      var rawSrc = audio.getAttribute('src') || '';
      var resolved = resolveAudioUrl(rawSrc);
      if (resolved && resolved !== rawSrc) {
        audio.src = resolved;
      }
    });

    var scoreBox = hostEl.querySelector('.sw-score');
    var wrapRoot = hostEl.querySelector('.sw-wrap') || hostEl;
    if (scoreBox) {
      var scoreTop = scoreBox.querySelector('.sw-score-top');
      if (scoreTop) {
        var topActs = scoreTop.querySelector('.ny-score-top-acts');
        if (!topActs) {
          topActs = div('ny-score-top-acts');
          scoreTop.insertBefore(topActs, scoreTop.lastElementChild);
        }
        if (songEntry.notes && songEntry.notes.length && !topActs.querySelector('.ny-notes-btn')) {
          var notesBtn = el('button', {
            class: 'ny-score-dark-btn ny-notes-btn' + (_showNotesMode ? ' on' : ''),
            type: 'button',
            'aria-pressed': String(_showNotesMode),
            text: _showNotesMode ? '编曲笔记 开' : '编曲笔记 关'
          });
          notesBtn.addEventListener('click', toggleShowNotes);
          topActs.appendChild(notesBtn);
        }
        if (!topActs.querySelector('.ny-score-dark-btn:not(.ny-notes-btn)')) {
          var darkBtn = el('button', {
            class: 'ny-score-dark-btn' + (_darkScoreMode ? ' on' : ''),
            type: 'button',
            'aria-pressed': String(_darkScoreMode),
            text: _darkScoreMode ? '亮色谱面' : '暗色谱面'
          });
          darkBtn.addEventListener('click', toggleDarkScore);
          topActs.appendChild(darkBtn);
        }
      }

      var img = scoreBox.querySelector('img');
      if (img) {
        var stage = img.closest('.ny-score-stage');
        if (!stage) {
          stage = div('ny-score-stage');
          img.parentNode.insertBefore(stage, img);
          stage.appendChild(img);
        }
        stage.classList.toggle('is-dark-score', _darkScoreMode);
      }
    }

    observeTransposeLines(hostEl, songEntry);
    applyDefaultTargetKey(wrapRoot, songEntry);
  }

  /* ══════════════ 弹窗内容构建：敬拜诗歌 / 献诗 / 讲道 / 直播回放 ══════════════ */
  function buildSongSetlistBody(opts) {
    var source = opts.source || {};
    var emptyTitle = opts.emptyTitle || '诗歌歌单预留位置';
    var emptySub = opts.emptySub || '敬拜诗歌歌单待公布，更新后可在此查看歌词与和弦谱。';
    var cachePrefix = opts.cachePrefix || 'w';
    var initialSongIdx = opts.initialSongIdx || 0;
    var wrap = div('');

    var rawSongs = source.songs || [];
    var songs = rawSongs.map(normalizeWorshipSong).filter(function (s) { return Boolean(s.id); });
    var custom = source.customSongs || [];

    var meta = div('ny-d-meta');
    if (source.time) meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('clock', 13), el('span', { text: source.time })]));
    if (source.performer) meta.appendChild(el('span', { class: 'ny-d-chip is-teal' }, [svgIcon('sparkle', 13), el('span', { text: source.performer })]));
    if (songs.length) {
      meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('music', 13), el('span', { text: '共 ' + songs.length + ' 首 · 教会诗歌库' })]));
    } else if (source.title) {
      meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('music', 13), el('span', { text: source.title })]));
    }
    if (meta.childNodes.length) wrap.appendChild(meta);

    if (songs.length) {
      var activeIdx = typeof initialSongIdx === 'number'
        ? Math.max(0, Math.min(songs.length - 1, initialSongIdx))
        : 0;

      var setlist = div('ny-w-setlist');
      var pills = [];
      var noteBar = div('ny-w-notebar');
      var panelsWrap = div('ny-w-panels');
      var panels = [];

      var prevBtn = el('button', { class: 'ny-w-pbtn', type: 'button' }, [svgIcon('chevL', 14), el('span', { text: '上一首' })]);
      var pagerInfo = el('span', { class: 'ny-w-pinfo' });
      var nextBtn = el('button', { class: 'ny-w-pbtn', type: 'button' }, [el('span', { text: '下一首' }), svgIcon('chevR', 14)]);
      var pager = div('ny-w-pager', [prevBtn, pagerInfo, nextBtn]);

      function renderNoteBar(song) {
        noteBar.innerHTML = '';
        var metaParts = [];
        if (song.artist) metaParts.push(song.artist);
        if (song.bpm) metaParts.push('♩ = ' + song.bpm);
        var activeKey = song.targetKey || song.key;
        if (activeKey) {
          if (song.targetKey && song.key && normKeyName(song.targetKey) !== normKeyName(song.key)) {
            metaParts.push('定调 1 = ' + song.targetKey + '（原调 ' + song.key + '）');
          } else {
            metaParts.push('原调 1 = ' + activeKey);
          }
        }
        if (metaParts.length) {
          noteBar.appendChild(el('span', { class: 'ny-w-notebar-meta', text: metaParts.join(' · ') }));
        }
        if (song.note) {
          noteBar.appendChild(el('span', { class: 'ny-w-note-pill' }, [
            el('span', { class: 'ny-w-note-dot', 'aria-hidden': 'true' }),
            el('span', { text: '编曲笔记 · ' + song.note })
          ]));
        }
        if (song.notes && song.notes.length) {
          var acts = div('ny-w-notebar-acts');
          var toggleBtn = el('button', {
            class: 'ny-score-dark-btn ny-notes-btn' + (_showNotesMode ? ' on' : ''),
            type: 'button',
            'aria-pressed': String(_showNotesMode),
            text: _showNotesMode ? '编曲笔记 开' : '编曲笔记 关'
          });
          toggleBtn.addEventListener('click', toggleShowNotes);
          acts.appendChild(toggleBtn);
          noteBar.appendChild(acts);
        }
        noteBar.style.display = noteBar.childNodes.length ? 'flex' : 'none';
      }

      function loadSongPanel(idx) {
        var entry = panels[idx];
        if (!entry) return Promise.resolve();
        var song = entry.song;
        var panel = entry.panel;
        var host = entry.host;
        var cacheKey = cachePrefix + ':' + idx + ':' + song.id;

        if (panel.dataset.state === 'ready') {
          if (idx === activeIdx) enhanceWorshipSongHost(host, song);
          return Promise.resolve();
        }
        if (panel.dataset.state === 'loading') return Promise.resolve();

        if (_songPanelCache[cacheKey]) {
          panel.dataset.state = 'ready';
          host.innerHTML = '';
          host.appendChild(_songPanelCache[cacheKey]);
          if (idx === activeIdx) enhanceWorshipSongHost(host, song);
          return Promise.resolve();
        }

        panel.dataset.state = 'loading';
        host.innerHTML = '';
        host.appendChild(div('ny-d-empty', [
          div('ny-d-empty-rule'),
          el('p', { class: 'ny-d-empty-t', text: '正在加载《' + song.title + '》...' }),
          el('p', { class: 'ny-d-empty-p', text: '正从教会诗歌库获取歌词、简谱与和弦谱' })
        ]));

        return ensureYouthEngine()
          .then(function () { return window.YouthEngine.buildSongSet([song.id]); })
          .then(function (songSetEl) {
            _songPanelCache[cacheKey] = songSetEl;
            panel.dataset.state = 'ready';
            host.innerHTML = '';
            host.appendChild(songSetEl);
            if (panel.isConnected && idx === activeIdx) {
              enhanceWorshipSongHost(host, song);
            }
          })
          .catch(function (err) {
            panel.dataset.state = 'error';
            host.innerHTML = '';
            host.appendChild(div('ny-d-empty', [
              el('p', { class: 'ny-d-empty-t', text: '诗歌加载失败' }),
              el('p', { class: 'ny-d-empty-p', text: err.message })
            ]));
          });
      }

      function preloadSiblings(firstIdx) {
        var queue = [];
        for (var i = 0; i < songs.length; i++) {
          if (i !== firstIdx) queue.push(i);
        }
        function next(pos) {
          if (pos >= queue.length || !wrap.isConnected) return;
          setTimeout(function () {
            if (!wrap.isConnected) return;
            loadSongPanel(queue[pos]).then(function () { next(pos + 1); });
          }, 500);
        }
        setTimeout(function () { next(0); }, 700);
      }

      function switchSong(nextIdx, scrollTop) {
        var bounded = Math.max(0, Math.min(songs.length - 1, nextIdx));
        if (bounded !== activeIdx) pauseWorshipAudio(panelsWrap);
        activeIdx = bounded;

        pills.forEach(function (p, i) {
          var isOn = i === bounded;
          p.classList.toggle('active', isOn);
          p.setAttribute('aria-pressed', String(isOn));
        });
        panels.forEach(function (entry, i) {
          entry.panel.classList.toggle('is-active', i === bounded);
        });

        var curSong = songs[bounded];
        renderNoteBar(curSong);
        prevBtn.disabled = bounded === 0;
        nextBtn.disabled = bounded === songs.length - 1;
        pagerInfo.textContent = pad2(bounded + 1) + ' / ' + pad2(songs.length) + ' · ' + curSong.title;

        loadSongPanel(bounded).then(function () {
          var activeEntry = panels[bounded];
          if (!activeEntry || !activeEntry.host || !activeEntry.panel.isConnected) return;
          var openPanel = activeEntry.host.querySelector('.sw-panel.open');
          if (openPanel) {
            requestAnimationFrame(function () {
              if (!openPanel.isConnected) return;
              openPanel.classList.remove('ny-fitting');
              var pg = openPanel.querySelector('.sw-page');
              if (pg) pg.classList.remove('is-fitting');
              try { window.dispatchEvent(new Event('resize')); } catch (_) {}
              var lb = openPanel.querySelector('.sw-lb');
              if (lb && lb.__nySyncNotes) lb.__nySyncNotes();
            });
          }
        });

        if (scrollTop && _dBody) _dBody.scrollTop = 0;
      }

      songs.forEach(function (song, idx) {
        var pill = el('button', {
          class: 'ny-w-pill' + (idx === activeIdx ? ' active' : ''),
          type: 'button',
          'aria-pressed': String(idx === activeIdx)
        });
        pill.appendChild(el('span', { class: 'ny-w-num', text: pad2(idx + 1) }));
        pill.appendChild(el('span', { text: song.title }));
        var pillKey = song.keyDisplay || song.targetKey || song.key;
        if (pillKey) pill.appendChild(el('span', { class: 'ny-w-key', text: pillKey }));
        if (song.targetKey && song.key && normKeyName(song.targetKey) !== normKeyName(song.key)) {
          pill.title = '曲库原调 ' + song.key + ' → 定调 ' + song.targetKey + (song.note ? ' · ' + song.note : '');
        }
        pill.addEventListener('click', function () {
          if (activeIdx === idx) return;
          switchSong(idx, false);
        });
        pills.push(pill);
        setlist.appendChild(pill);

        var panel = div('ny-w-panel' + (idx === activeIdx ? ' is-active' : ''));
        var host = div('ny-w-host');
        panel.appendChild(host);
        panelsWrap.appendChild(panel);
        panels.push({ song: song, panel: panel, host: host });
      });

      prevBtn.addEventListener('click', function () {
        if (activeIdx > 0) switchSong(activeIdx - 1, true);
      });
      nextBtn.addEventListener('click', function () {
        if (activeIdx < songs.length - 1) switchSong(activeIdx + 1, true);
      });

      wrap.appendChild(setlist);
      wrap.appendChild(noteBar);
      wrap.appendChild(panelsWrap);
      if (songs.length > 1) wrap.appendChild(pager);

      requestAnimationFrame(function () {
        switchSong(activeIdx, false);
        preloadSiblings(activeIdx);
      });
      return wrap;
    }

    if (custom.length) {
      var list = div('ny-song-list');
      custom.forEach(function (song, idx) {
        var item = div('ny-song-item');
        item.appendChild(el('h4', { text: pad2(idx + 1) + ' · ' + (song.title || '诗歌') }));
        if (song.subtitle) item.appendChild(el('p', { style: 'color:var(--ny-gold);font-weight:700;margin-bottom:6px', text: song.subtitle }));
        if (song.lyrics) item.appendChild(el('p', { text: song.lyrics }));
        if (song.url) {
          var linkUrl = safeExternalUrl(song.url);
          if (linkUrl) {
            item.appendChild(el('p', { style: 'margin-top:10px' }, [
              el('a', { class: 'ny-d-link', href: linkUrl, target: '_blank', rel: 'noopener noreferrer' }, [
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

    if (source.piece || source.lyrics) {
      var itemCard = div('ny-d-block');
      if (source.piece) {
        itemCard.appendChild(el('p', { class: 'ny-d-bt', text: '献诗曲目' }));
        itemCard.appendChild(el('p', { class: 'ny-d-title', style: 'font-size:1.15em;margin-bottom:10px', text: source.piece }));
      }
      if (source.lyrics) {
        itemCard.appendChild(el('p', { class: 'ny-d-bt', text: '歌词' }));
        itemCard.appendChild(el('p', { style: 'margin:0;white-space:pre-line;line-height:1.85;color:var(--ny-ink2)', text: source.lyrics }));
      }
      wrap.appendChild(itemCard);
      return wrap;
    }

    wrap.appendChild(div('ny-d-empty', [
      div('ny-d-empty-rule'),
      el('p', { class: 'ny-d-empty-t', text: emptyTitle }),
      el('p', { class: 'ny-d-empty-p', text: source.note || emptySub })
    ]));
    return wrap;
  }

  function buildWorshipDetail(initialSongIdx) {
    return buildSongSetlistBody({
      source: C.worship || {},
      emptyTitle: '敬拜诗歌歌单预留位置',
      emptySub: '敬拜诗歌歌单待公布，更新后可在此查看歌词与和弦谱。',
      cachePrefix: 'ny-w',
      initialSongIdx: initialSongIdx
    });
  }

  function buildResponseSongDetail() {
    return buildSongSetlistBody({
      source: C.responseSong || {},
      emptyTitle: '中小班献诗曲目预留位置',
      emptySub: '证道一结束后由中小班献诗回应，曲目与歌词确认后将在此更新。',
      cachePrefix: 'ny-r',
      initialSongIdx: 0
    });
  }

  function buildSermonDetail(initialIdx) {
    var list = C.sermons || [];
    var sp = C.speaker || {};
    var wrap = div('');
    if (!list.length) return wrap;

    var curIdx = Math.max(0, Math.min(list.length - 1, initialIdx || 0));
    var bodyHost = div('');
    var prevBtn = el('button', { class: 'ny-w-pbtn', type: 'button' }, [svgIcon('chevL', 14), el('span', { text: '上一讲' })]);
    var pagerInfo = el('span', { class: 'ny-w-pinfo' });
    var nextBtn = el('button', { class: 'ny-w-pbtn', type: 'button' }, [el('span', { text: '下一讲' }), svgIcon('chevR', 14)]);
    var pager = div('ny-w-pager', [prevBtn, pagerInfo, nextBtn]);

    function renderLecture(idx) {
      curIdx = Math.max(0, Math.min(list.length - 1, idx));
      var s = list[curIdx];
      bodyHost.innerHTML = '';

      if (_dTitle) _dTitle.textContent = (s.num || '证道') + ' · ' + (s.title || '');

      var meta = div('ny-d-meta');
      if (s.session) {
        meta.appendChild(el('span', { class: 'ny-d-chip' + (s.scheduled ? ' is-teal' : '') }, [
          svgIcon('calendar', 13),
          el('span', { text: s.session + (s.time ? ' · ' + s.time : '') })
        ]));
      }
      if (sp.name) {
        meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('mic', 13), el('span', { text: sp.name })]));
      }
      if (s.scripture) {
        meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('book', 13), el('span', { text: s.scripture })]));
      }
      bodyHost.appendChild(meta);

      bodyHost.appendChild(el('h3', { class: 'ny-d-title', text: (s.num ? s.num + '：' : '') + (s.title || '') }));
      if (C.series || C.theme) {
        bodyHost.appendChild(el('p', { class: 'ny-d-sub', text: [C.series, C.theme].filter(Boolean).join(' · ') }));
      }

      if (Array.isArray(s.verses) && s.verses.length) {
        var vList = el('ul', { class: 'ny-verse-list' });
        s.verses.forEach(function (v) {
          vList.appendChild(el('li', { class: 'ny-verse-li is-beatitude' }, [
            el('span', { class: 'ny-verse-n', text: String(v.num || '') }),
            el('span', { text: v.text || '' })
          ]));
        });
        bodyHost.appendChild(div('ny-d-block', [
          el('p', { class: 'ny-d-bt', text: '本讲经文 · ' + (s.scripture || '') + '（和合本）' }),
          vList
        ]));
      } else if (s.scripture) {
        bodyHost.appendChild(div('ny-d-block', [
          el('p', { class: 'ny-d-bt', text: '经文' }),
          el('p', { class: 'ny-d-scripture', text: s.scripture })
        ]));
      }

      if (s.keyVerse) {
        bodyHost.appendChild(div('ny-d-block', [
          el('p', { class: 'ny-d-bt', text: '主题金句' }),
          el('blockquote', { class: 'ny-d-keyverse', text: s.keyVerse })
        ]));
      }

      var hasExtra = Boolean(
        (s.outline && s.outline.length) || (s.questions && s.questions.length) || s.pptUrl || s.audioUrl
      );
      if (!hasExtra) {
        bodyHost.appendChild(div('ny-d-empty', [
          div('ny-d-empty-rule'),
          el('p', { class: 'ny-d-empty-t', text: '信息大纲与讲义预留位置' }),
          el('p', { class: 'ny-d-empty-p', text: s.note || '信息大纲、思考问题、讲员 PPT 与讲道录音将于聚会前后陆续补充。' })
        ]));
      } else {
        if (s.outline && s.outline.length) {
          var ul = el('ul', { class: 'ny-d-outline' });
          s.outline.forEach(function (pt) { ul.appendChild(el('li', { text: pt })); });
          bodyHost.appendChild(div('ny-d-block', [
            el('p', { class: 'ny-d-bt', text: '信息大纲' }),
            ul
          ]));
        }
        if (s.questions && s.questions.length) {
          var ol = el('ol', { class: 'ny-d-questions' });
          s.questions.forEach(function (q) { ol.appendChild(el('li', { text: q })); });
          bodyHost.appendChild(div('ny-d-block', [
            el('p', { class: 'ny-d-bt', text: '思考与小组分享' }),
            ol
          ]));
        }
        if (s.pptUrl) {
          var pptHref = safeExternalUrl(s.pptUrl);
          if (pptHref) {
            bodyHost.appendChild(div('ny-d-block', [
              el('p', { class: 'ny-d-bt', text: '讲员 PPT' }),
              el('a', { class: 'ny-d-link', href: pptHref, target: '_blank', rel: 'noopener noreferrer' }, [
                el('span', { text: '查看 / 下载讲义' }),
                svgIcon('external', 14)
              ])
            ]));
          }
        }
        if (s.audioUrl) {
          var audioHref = safeExternalUrl(s.audioUrl);
          if (audioHref) {
            bodyHost.appendChild(div('ny-d-block', [
              el('p', { class: 'ny-d-bt', text: '讲道录音' }),
              el('audio', { class: 'ny-d-audio', controls: '', preload: 'none', src: audioHref })
            ]));
          }
        }
      }

      prevBtn.disabled = curIdx === 0;
      nextBtn.disabled = curIdx === list.length - 1;
      pagerInfo.textContent = pad2(curIdx + 1) + ' / ' + pad2(list.length) + ' · ' + (s.title || '');
      if (_dBody) _dBody.scrollTop = 0;
    }

    prevBtn.addEventListener('click', function () {
      if (curIdx > 0) renderLecture(curIdx - 1);
    });
    nextBtn.addEventListener('click', function () {
      if (curIdx < list.length - 1) renderLecture(curIdx + 1);
    });

    wrap.appendChild(bodyHost);
    if (list.length > 1) wrap.appendChild(pager);
    renderLecture(curIdx);
    return wrap;
  }

  function buildBroadcastDetail() {
    var b = C.broadcast || {};
    var d = C.date || {};
    var wrap = div('');

    var meta = div('ny-d-meta');
    if (b.platform) meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('play', 13), el('span', { text: b.platform })]));
    if (d.date || d.week) meta.appendChild(el('span', { class: 'ny-d-chip' }, [svgIcon('calendar', 13), el('span', { text: [d.date, d.week].filter(Boolean).join(' · ') })]));
    if (meta.childNodes.length) wrap.appendChild(meta);

    var isLive = Boolean(b.status === 'live' && b.liveUrl && !isEventEnded());
    var targetUrl = isLive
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
      wrap.appendChild(div('ny-video-wrap', [frame]));
      if (externalHref) {
        wrap.appendChild(el('a', { class: 'ny-d-link', href: externalHref, target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '在新窗口打开观看' }),
          svgIcon('external', 14)
        ]));
      }
      return wrap;
    }

    if (externalHref) {
      wrap.appendChild(div('ny-d-block', [
        el('p', { class: 'ny-d-bt', text: isLive ? '线上直播入口' : '聚会录像回放' }),
        el('p', { style: 'margin:0 0 14px;color:var(--ny-ink2)', text: b.note || '点击下方按钮即可打开视频直播或聚会录像回放。' }),
        el('a', { class: 'ny-d-link', href: externalHref, target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: isLive ? '进入直播间' : '打开录像回放' }),
          svgIcon('external', 14)
        ])
      ]));
      return wrap;
    }

    wrap.appendChild(div('ny-d-empty', [
      div('ny-d-empty-rule'),
      el('p', { class: 'ny-d-empty-t', text: '直播与回放预留位置' }),
      el('p', { class: 'ny-d-empty-p', text: b.note || '直播入口与聚会完整录像回放将于当日及会后在此更新。' }),
      el('p', { class: 'ny-d-empty-p', style: 'margin-top:10px;color:var(--ny-teal);font-weight:700', text: '2027年1月1日 星期五 · 13:00 祷告会 · 13:40 敬拜开始' })
    ]));
    return wrap;
  }

  function openWorshipModal(trigger, initialSongIdx) {
    var w = C.worship || {};
    openDetailModal(w.title || '新年敬拜诗歌', buildWorshipDetail(initialSongIdx), trigger, { wide: true });
  }

  function openResponseSongModal(trigger) {
    var r = C.responseSong || {};
    var hasLibSongs = Boolean(r.songs && r.songs.length);
    openDetailModal(r.title || '回应诗歌 · 中小班献诗', buildResponseSongDetail(), trigger, { wide: hasLibSongs });
  }

  function openSermonModal(idx, trigger) {
    var list = C.sermons || [];
    var s = list[idx] || {};
    openDetailModal((s.num || '证道') + ' · ' + (s.title || ''), buildSermonDetail(idx), trigger);
  }

  function openBroadcastModal(trigger) {
    var b = C.broadcast || {};
    openDetailModal(b.platform || '线上直播 · 聚会回放', buildBroadcastDetail(), trigger);
  }

  function findSermonIndex(id) {
    var list = C.sermons || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return i;
    }
    return -1;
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
    var iso = String(d.iso || '2027-01-01').replace(/-/g, '');
    var start = String(d.start || '12:00').replace(/:/g, '') + '00';
    var end = String(d.end || '17:30').replace(/:/g, '') + '00';
    var v = C.venue || {};
    var sp = C.speaker || {};

    var descParts = [];
    if (C.theme) descParts.push('主题：' + C.theme + (C.series ? '（' + C.series + '）' : ''));
    if (C.scriptureRef) descParts.push('主题经文：' + C.scriptureRef);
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
      'PRODID:-//CECP Padova//New Year Event//ZH',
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
      'UID:' + iso + '-newyear@cecp.it',
      'DTSTAMP:20261229T000000Z',
      'DTSTART;TZID=Europe/Rome:' + iso + 'T' + start,
      'DTEND;TZID=Europe/Rome:' + iso + 'T' + end,
      'SUMMARY:' + icsEscape((C.title || '2027 新年培灵会') + (C.theme ? ' · ' + C.theme : '')),
      'LOCATION:' + icsEscape(v.address || ''),
      'DESCRIPTION:' + icsEscape(descParts.join('\n')),
      'END:VEVENT',
      'END:VCALENDAR'
    ];

    var blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'cecp-newyear-' + (d.iso || '2027-01-01') + '.ics';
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

  function buildMotesLayer() {
    var layer = div('ny-motes');
    layer.setAttribute('aria-hidden', 'true');
    var specs = [
      { left: '6%', size: 3.0, dur: 11.5, delay: -2.0, op: 0.45, dx: 12 },
      { left: '16%', size: 4.5, dur: 9.8, delay: -5.4, op: 0.58, dx: -14 },
      { left: '28%', size: 3.2, dur: 12.2, delay: -8.1, op: 0.42, dx: 10 },
      { left: '41%', size: 5.0, dur: 9.2, delay: -3.2, op: 0.62, dx: -12 },
      { left: '54%', size: 3.5, dur: 10.6, delay: -6.7, op: 0.50, dx: 15 },
      { left: '66%', size: 4.8, dur: 9.5, delay: -1.4, op: 0.60, dx: -15 },
      { left: '79%', size: 3.0, dur: 11.8, delay: -7.5, op: 0.44, dx: 11 },
      { left: '90%', size: 4.2, dur: 10.1, delay: -4.2, op: 0.54, dx: -10 }
    ];
    specs.forEach(function (s) {
      var m = el('span', { class: 'ny-mote' });
      m.style.left = s.left;
      m.style.width = s.size + 'px';
      m.style.height = s.size + 'px';
      m.style.animationDuration = s.dur + 's';
      m.style.animationDelay = s.delay + 's';
      m.style.setProperty('--m-op', String(s.op));
      m.style.setProperty('--m-dx', s.dx + 'px');
      layer.appendChild(m);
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

  function buildMetaCell(iconName, label, value, subValue, spanOnPhone) {
    var cell = div('ny-hero-cell' + (spanOnPhone ? ' is-span' : ''));
    cell.appendChild(el('span', { class: 'ny-hero-k' }, [
      svgIcon(iconName, 13),
      el('span', { text: label })
    ]));
    cell.appendChild(el('span', { class: 'ny-hero-v', text: value }));
    if (subValue) {
      cell.appendChild(el('span', { class: 'ny-hero-subv', text: subValue }));
    }
    return cell;
  }

  function buildHero() {
    var hero = div('ny-hero');
    hero.appendChild(div('ny-hero-glow'));
    hero.appendChild(buildMotesLayer());
    hero.appendChild(div('ny-hero-frame'));
    bindHeroGlow(hero);

    var inner = div('ny-hero-in');
    var eyebrowParts = [];
    if (C.badge) eyebrowParts.push(el('span', { text: C.badge }));
    if (C.badge && C.church) eyebrowParts.push(el('span', { class: 'ny-hero-eyebrow-sep', text: '·' }));
    if (C.church) eyebrowParts.push(el('span', { text: C.church }));
    if (eyebrowParts.length) inner.appendChild(el('p', { class: 'ny-hero-eyebrow' }, eyebrowParts));

    inner.appendChild(el('h1', { class: 'ny-title', text: C.title || '' }));

    if (C.theme) {
      inner.appendChild(div('ny-theme-wrap', [
        div('ny-theme-line'),
        el('p', { class: 'ny-theme', text: C.theme }),
        div('ny-theme-line')
      ]));
    }

    if (C.series || C.scriptureRef) {
      inner.appendChild(el('p', { class: 'ny-series-pill' }, [
        svgIcon('book', 13),
        el('span', { text: [C.series, C.scriptureRef].filter(Boolean).join(' · ') })
      ]));
    }

    var d = C.date || {};
    var sp = C.speaker || {};
    var metaGrid = div('ny-hero-meta');
    if (d.date || d.week) {
      metaGrid.appendChild(buildMetaCell('calendar', '日期', [d.date, d.week].filter(Boolean).join(' '), '', false));
    }
    if (d.time) {
      metaGrid.appendChild(buildMetaCell('clock', '聚会时间', d.time, d.mealNote || '', false));
    }
    if (sp.name) {
      metaGrid.appendChild(buildMetaCell('mic', sp.title || '讲员', sp.name, '', true));
    }
    if (metaGrid.childNodes.length) inner.appendChild(metaGrid);

    var actions = div('ny-actions');
    var schBtn = el('button', { class: 'ny-btn-hero is-gold', type: 'button' }, [
      svgIcon('list', 15),
      el('span', { text: '查看时间表' })
    ]);
    schBtn.addEventListener('click', function () { scrollToSection('ny-schedule'); });
    actions.appendChild(schBtn);

    var serBtn = el('button', { class: 'ny-btn-hero', type: 'button' }, [
      svgIcon('book', 15),
      el('span', { text: '八福系列信息' })
    ]);
    serBtn.addEventListener('click', function () { scrollToSection('ny-sermons'); });
    actions.appendChild(serBtn);

    var venueBtn = el('button', { class: 'ny-btn-hero', type: 'button' }, [
      svgIcon('pin', 15),
      el('span', { text: '交通与接送' })
    ]);
    venueBtn.addEventListener('click', function () { scrollToSection('ny-venue'); });
    actions.appendChild(venueBtn);

    var icsBtn = el('button', { class: 'ny-btn-hero', type: 'button' }, [
      svgIcon('calendar', 15),
      el('span', { text: '加入日历' })
    ]);
    icsBtn.addEventListener('click', downloadICS);
    actions.appendChild(icsBtn);

    inner.appendChild(actions);
    hero.appendChild(inner);

    var v = C.venue || {};
    var foot = div('ny-hero-foot');
    if (v.address) {
      foot.appendChild(el('span', { class: 'ny-hero-foot-item' }, [
        svgIcon('pin', 14),
        el('span', { text: '聚会地址：' }),
        el('a', { href: mapUrl(v.address), target: '_blank', rel: 'noopener noreferrer', text: v.address })
      ]));
    }
    if (v.parking) {
      foot.appendChild(el('span', { class: 'ny-hero-foot-item' }, [
        svgIcon('parking', 14),
        el('span', { text: '停车场：' }),
        el('a', { href: mapUrl(v.parking), target: '_blank', rel: 'noopener noreferrer', text: v.parking })
      ]));
    }
    if (C.churchIt) {
      foot.appendChild(el('span', { class: 'ny-hero-foot-it', text: C.churchIt }));
    }
    if (foot.childNodes.length) hero.appendChild(foot);

    return hero;
  }

  /* ══════════════ 2. 新年邀请函与主题经文抽屉 ══════════════ */
  function buildInvitation() {
    var inv = C.invitation;
    if (!inv) return null;

    var sec = reveal(el('section', { class: 'ny-sec' }), 0);
    var box = div('ny-invite');
    if (inv.label) box.appendChild(el('span', { class: 'ny-invite-tag', text: inv.label }));
    if (inv.note) box.appendChild(el('p', { class: 'ny-invite-note', text: inv.note }));
    if (inv.blessing) box.appendChild(el('p', { class: 'ny-invite-blessing', text: inv.blessing }));
    box.appendChild(div('ny-invite-rule'));

    var verses = inv.verses || [];
    if (verses.length) {
      var drawerId = 'ny-theme-scripture';
      var toggle = el('button', {
        class: 'ny-sc-toggle',
        type: 'button',
        'aria-expanded': 'false',
        'aria-controls': drawerId
      }, [
        svgIcon('book', 15),
        el('span', { text: '阅读完整主题经文 · ' + (C.scriptureRef || '马太福音 5:1–12') }),
        el('span', { class: 'ny-ico-chev' }, [svgIcon('chevD', 15)])
      ]);

      var drawer = el('div', { class: 'ny-sc-drawer', id: drawerId, hidden: '' });
      drawer.appendChild(el('p', { class: 'ny-sc-dtitle', text: inv.scriptureTitle || '主题经文 · 马太福音 5:1–12' }));
      var ul = el('ul', { class: 'ny-verse-list' });
      verses.forEach(function (v) {
        var isBeatitude = Number(v.num) >= 3;
        ul.appendChild(el('li', { class: 'ny-verse-li' + (isBeatitude ? ' is-beatitude' : '') }, [
          el('span', { class: 'ny-verse-n', text: String(v.num || '') }),
          el('span', { text: v.text || '' })
        ]));
      });
      drawer.appendChild(ul);

      toggle.addEventListener('click', function () {
        var expanded = toggle.getAttribute('aria-expanded') === 'true';
        toggle.setAttribute('aria-expanded', String(!expanded));
        if (expanded) {
          drawer.setAttribute('hidden', '');
        } else {
          drawer.removeAttribute('hidden');
        }
      });

      box.appendChild(toggle);
      box.appendChild(drawer);
    }

    bindCardTilt(box);
    sec.appendChild(box);
    return sec;
  }

  /* ══════════════ 3. 聚会时间表 ══════════════ */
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

  function isEventEnded() {
    var d = C && C.date ? C.date : {};
    if (!d.iso) return false;
    var now = nowInfo();
    if (now.iso > d.iso) return true;
    if (now.iso < d.iso) return false;
    var endSpan = d.end ? parseSpan(d.end) : null;
    if (endSpan) return now.min >= endSpan[0];
    var timeSpan = d.time ? parseSpan(d.time) : null;
    return Boolean(timeSpan && now.min >= timeSpan[1]);
  }

  function buildSchedule() {
    var sch = C.schedule;
    if (!sch || !(sch.items || []).length) return null;

    var d = C.date || {};
    var now = nowInfo();
    var isEventDay = Boolean(d.iso && d.iso === now.iso);

    var sec = el('section', { class: 'ny-sec', id: 'ny-schedule' });
    sec.appendChild(div('ny-sec-head', [
      div('', [
        el('h2', { class: 'ny-sec-title', text: '聚会时间表' }),
        el('p', { class: 'ny-sec-sub', text: sch.title || [d.date, d.week].filter(Boolean).join(' ') })
      ])
    ]));

    if (sch.note) {
      sec.appendChild(reveal(el('p', { class: 'ny-sch-note', text: sch.note }), 0));
    }

    var list = div('ny-tl-list');
    sch.items.forEach(function (item, idx) {
      var kind = item.kind || 'default';
      var isWorship = Boolean(kind === 'worship' && C.worship);
      var isResponse = Boolean(kind === 'response' && C.responseSong);

      var sermonIdx = -1;
      if (kind === 'sermon') {
        var targetId = item.sermonId || (Array.isArray(item.sermonIds) ? item.sermonIds[0] : '');
        if (targetId) sermonIdx = findSermonIndex(targetId);
      }
      var isSermon = sermonIdx >= 0;
      var isClickable = isWorship || isResponse || isSermon;

      var span = parseSpan(item.time);
      var isNow = Boolean(isEventDay && span && now.min >= span[0] && now.min < span[1]);

      var step = reveal(div('ny-tl-step kind-' + kind + (isNow ? ' is-now' : '')), idx, 55);
      step.appendChild(div('ny-tl-rail', [div('ny-tl-dot')]));

      var cardTag = isClickable ? 'button' : 'div';
      var cardAttrs = {
        class: 'ny-tl-card kind-' + kind + (isClickable ? ' is-clickable' : '') + (isNow ? ' is-now' : '')
      };
      if (isClickable) cardAttrs.type = 'button';
      var card = el(cardTag, cardAttrs);
      bindCardSpotlight(card);

      card.appendChild(el('span', { class: 'ny-tl-time', text: item.time || '' }));

      var body = div('ny-tl-body');
      var evRow = div('ny-tl-event-row', [
        el('p', { class: 'ny-tl-event', text: item.event || '' })
      ]);
      if (isNow) evRow.appendChild(el('span', { class: 'ny-tl-now', text: '进行中' }));
      body.appendChild(evRow);
      if (item.sub) body.appendChild(el('p', { class: 'ny-tl-sub', text: item.sub }));
      card.appendChild(body);

      if (item.tag && !isSermon) {
        card.appendChild(el('span', { class: 'ny-tl-tag', text: item.tag }));
      }

      if (isSermon) {
        card.appendChild(el('span', { class: 'ny-tl-cue' }, [
          el('span', { text: '查看讲道' }),
          svgIcon('arrow', 13)
        ]));
        card.addEventListener('click', function () {
          openSermonModal(sermonIdx, card);
        });
      } else if (isWorship) {
        card.appendChild(el('span', { class: 'ny-tl-cue' }, [
          el('span', { text: '敬拜歌单' }),
          svgIcon('arrow', 13)
        ]));
        card.addEventListener('click', function () {
          openWorshipModal(card, 0);
        });
      } else if (isResponse) {
        card.appendChild(el('span', { class: 'ny-tl-cue' }, [
          el('span', { text: '献诗详情' }),
          svgIcon('arrow', 13)
        ]));
        card.addEventListener('click', function () {
          openResponseSongModal(card);
        });
      }

      step.appendChild(card);
      list.appendChild(step);
    });

    sec.appendChild(list);
    return sec;
  }

  /* ══════════════ 4. 八福系列 · 证道信息 ══════════════ */
  function buildSermons() {
    var list = C.sermons || [];
    if (!list.length) return null;

    var meta = C.sermonsMeta || {};
    var sec = el('section', { class: 'ny-sec', id: 'ny-sermons' });
    sec.appendChild(div('ny-sec-head', [
      div('', [
        el('h2', { class: 'ny-sec-title', text: meta.title || '八福系列 · 证道信息' }),
        el('p', { class: 'ny-sec-sub', text: '主题经文：' + (meta.scripture || C.scriptureRef || '马太福音 5:1–12') + ' · 点击任意讲次查看完整经文与信息预留' })
      ])
    ]));

    if (meta.note) {
      sec.appendChild(reveal(el('p', { class: 'ny-sermon-note', text: meta.note }), 0));
    }

    var grid = div('ny-sermons-grid');
    list.forEach(function (s, idx) {
      var scheduled = Boolean(s.scheduled);
      var card = reveal(el('button', {
        class: 'ny-scard' + (scheduled ? ' is-scheduled' : ''),
        type: 'button'
      }), idx, 60);
      bindCardSpotlight(card);

      var badgeText = scheduled
        ? (s.session || '元旦证道') + (s.time ? ' · ' + s.time : '')
        : (s.session || '系列篇目 · 场次待定');

      card.appendChild(div('ny-scard-top', [
        el('span', { class: 'ny-scard-num', text: s.num || ('第' + (idx + 1) + '讲') }),
        el('span', { class: 'ny-scard-badge', text: badgeText })
      ]));
      card.appendChild(el('h3', { class: 'ny-scard-title', text: s.title || '' }));
      if (s.scripture) {
        card.appendChild(el('p', { class: 'ny-scard-ref' }, [
          svgIcon('book', 13),
          el('span', { text: s.scripture })
        ]));
      }
      if (s.excerpt) {
        card.appendChild(el('p', { class: 'ny-scard-excerpt', text: s.excerpt }));
      }
      card.appendChild(div('ny-scard-foot', [
        el('span', { text: (s.outline && s.outline.length) ? '已附信息大纲' : '经文已备 · 大纲待补' }),
        el('span', { class: 'ny-scard-go' }, [
          el('span', { text: '查看详情' }),
          svgIcon('arrow', 13)
        ])
      ]));
      card.addEventListener('click', function () {
        openSermonModal(idx, card);
      });
      grid.appendChild(card);
    });

    sec.appendChild(grid);
    return sec;
  }

  /* ══════════════ 5. 敬拜 · 献诗 · 直播回放 ══════════════ */
  function buildSongPreviewList(songs, onOpen) {
    var list = div('ny-rcard-songs');
    songs.forEach(function (song, sIdx) {
      var rowBtn = el('button', { class: 'ny-rcard-song', type: 'button' }, [
        el('span', { class: 'ny-rcard-song-num', text: pad2(sIdx + 1) }),
        el('span', { class: 'ny-rcard-song-title', text: song.title }),
        el('span', { class: 'ny-rcard-song-key', text: song.keyDisplay || song.targetKey || song.key || '' })
      ]);
      rowBtn.addEventListener('click', function () { onOpen(rowBtn, sIdx); });
      list.appendChild(rowBtn);
    });
    return list;
  }

  function buildResources() {
    if (!C.worship && !C.responseSong && !C.broadcast) return null;

    var sec = el('section', { class: 'ny-sec', id: 'ny-resources' });
    sec.appendChild(div('ny-sec-head', [
      div('', [
        el('h2', { class: 'ny-sec-title', text: '敬拜 · 献诗 · 直播回放' }),
        el('p', { class: 'ny-sec-sub', text: '收录新年敬拜诗歌本、中小班回应献诗歌谱，并预留线上直播与回放入口' })
      ])
    ]));

    var grid = div('ny-res-grid');
    var idx = 0;

    if (C.worship) {
      var w = C.worship;
      var wSongs = (w.songs || []).map(normalizeWorshipSong).filter(function (s) { return Boolean(s.id); });
      var wCount = wSongs.length || (w.customSongs || []).length;
      var wCard = reveal(div('ny-rcard'), idx++, 65);
      bindCardSpotlight(wCard);

      wCard.appendChild(div('ny-rcard-top', [
        el('span', { class: 'ny-rcard-k' }, [el('span', { class: 'ny-rcard-dot', 'aria-hidden': 'true' }), el('span', { text: '敬拜诗歌' })]),
        el('span', { class: 'ny-rcard-badge' + (wCount ? ' is-ready' : ''), text: wCount ? '共 ' + wCount + ' 首' : '预留位置' })
      ]));
      wCard.appendChild(el('h3', { class: 'ny-rcard-title', text: (w.title || '新年敬拜诗歌') + (w.time ? ' · ' + w.time : '') }));
      if (wSongs.length) {
        wCard.appendChild(buildSongPreviewList(wSongs, function (rowBtn, sIdx) {
          openWorshipModal(rowBtn, sIdx);
        }));
      } else {
        wCard.appendChild(el('p', { class: 'ny-rcard-desc', text: wCount ? '已收录本场敬拜歌单，点击可查看歌词与和弦谱。' : (w.note || '') }));
      }
      var wBtn = el('button', { class: 'ny-rbtn', type: 'button' }, [
        el('span', { text: wCount ? '查看诗歌本' : '查看歌单说明' }),
        svgIcon('arrow', 14)
      ]);
      wBtn.addEventListener('click', function () { openWorshipModal(wBtn, 0); });
      wCard.appendChild(div('ny-rcard-foot', [wBtn]));
      grid.appendChild(wCard);
    }

    if (C.responseSong) {
      var r = C.responseSong;
      var rSongs = (r.songs || []).map(normalizeWorshipSong).filter(function (s) { return Boolean(s.id); });
      var rReady = Boolean(r.piece || r.lyrics || rSongs.length || (r.customSongs && r.customSongs.length));
      var rCard = reveal(div('ny-rcard'), idx++, 65);
      bindCardSpotlight(rCard);

      rCard.appendChild(div('ny-rcard-top', [
        el('span', { class: 'ny-rcard-k' }, [el('span', { class: 'ny-rcard-dot is-resp', 'aria-hidden': 'true' }), el('span', { text: '回应献诗' })]),
        el('span', { class: 'ny-rcard-badge is-resp', text: r.performer || '中小班' })
      ]));
      rCard.appendChild(el('h3', { class: 'ny-rcard-title', text: (r.title || '回应诗歌 · 中小班献诗') + (r.time ? ' · ' + r.time : '') }));
      if (rSongs.length) {
        rCard.appendChild(buildSongPreviewList(rSongs, function (rowBtn) {
          openResponseSongModal(rowBtn);
        }));
      } else {
        rCard.appendChild(el('p', {
          class: 'ny-rcard-desc',
          text: rReady ? (r.piece ? '献诗曲目：' + r.piece : '点击查看中小班献诗曲目与歌词。') : (r.note || '')
        }));
      }
      var rBtn = el('button', { class: 'ny-rbtn is-resp', type: 'button' }, [
        el('span', { text: rReady ? (rSongs.length ? '查看献诗歌谱' : '查看献诗曲目') : '查看献诗预留' }),
        svgIcon('arrow', 14)
      ]);
      rBtn.addEventListener('click', function () { openResponseSongModal(rBtn); });
      rCard.appendChild(div('ny-rcard-foot', [rBtn]));
      grid.appendChild(rCard);
    }

    if (C.broadcast) {
      var b = C.broadcast;
      var isLive = Boolean(b.status === 'live' && b.liveUrl && !isEventEnded());
      var hasReplay = Boolean(b.replayUrl || b.embedUrl);
      var bBadgeText = isLive ? '正在直播' : (hasReplay ? '回放已上线' : '即将开放');
      var bBadgeCls = 'ny-rcard-badge' + (isLive ? ' is-live' : (hasReplay ? ' is-ready' : ''));
      var bCard = reveal(div('ny-rcard'), idx++, 65);
      bindCardSpotlight(bCard);

      var bBadgeKids = isLive
        ? [el('span', { class: 'ny-pulse', 'aria-hidden': 'true' }), el('span', { text: bBadgeText })]
        : [el('span', { text: bBadgeText })];

      bCard.appendChild(div('ny-rcard-top', [
        el('span', { class: 'ny-rcard-k' }, [el('span', { class: 'ny-rcard-dot is-live', 'aria-hidden': 'true' }), el('span', { text: '直播与回放' })]),
        el('span', { class: bBadgeCls }, bBadgeKids)
      ]));
      bCard.appendChild(el('h3', { class: 'ny-rcard-title', text: b.platform || '线上直播 · 聚会回放' }));
      bCard.appendChild(el('p', { class: 'ny-rcard-desc', text: (isLive || hasReplay) ? '点击即可打开线上视频直播或观看聚会完整录像回放。' : (b.note || '') }));
      var bBtn = el('button', { class: 'ny-rbtn', type: 'button' }, [
        el('span', { text: (isLive || hasReplay) ? '进入直播 / 观看回放' : '查看直播说明' }),
        svgIcon('arrow', 14)
      ]);
      bBtn.addEventListener('click', function () { openBroadcastModal(bBtn); });
      bCard.appendChild(div('ny-rcard-foot', [bBtn]));
      grid.appendChild(bCard);
    }

    sec.appendChild(grid);
    return sec;
  }

  /* ══════════════ 6. 聚会资讯与爱心接送 ══════════════ */
  function buildVenue() {
    var v = C.venue || {};
    if (!v.address && !v.parking && !(v.contacts || []).length && !v.shuttle) return null;

    var sec = el('section', { class: 'ny-sec', id: 'ny-venue' });
    sec.appendChild(div('ny-sec-head', [
      div('', [
        el('h2', { class: 'ny-sec-title', text: '聚会资讯与爱心接送' }),
        el('p', { class: 'ny-sec-sub', text: '点击地址可打开地图导航，如需乘车欢迎致电爱心接送热线' })
      ])
    ]));

    var grid = div('ny-venue-grid');

    if (v.shuttle && v.shuttle.phone) {
      var shuttleCard = reveal(div('ny-vcard is-shuttle'), 0, 65);
      bindCardSpotlight(shuttleCard);
      var sBody = div('', [
        el('p', { class: 'ny-vcard-k' }, [
          svgIcon('car', 14),
          el('span', { text: v.shuttle.label || '爱心接送热线' }),
          el('span', { class: 'ny-pulse', 'aria-hidden': 'true' })
        ]),
        el('p', { class: 'ny-vcard-v', text: '需要乘车接送的亲友，欢迎提前致电董弟兄安排' })
      ]);
      var sFoot = div('ny-vcard-foot', [
        el('a', { class: 'ny-shuttle-btn', href: 'tel:+39' + v.shuttle.phone }, [
          svgIcon('phone', 15),
          el('span', { text: '拨打 ' + (v.shuttle.display || v.shuttle.phone) })
        ])
      ]);
      shuttleCard.appendChild(sBody);
      shuttleCard.appendChild(sFoot);
      grid.appendChild(shuttleCard);
    }

    if (v.address) {
      var cAddr = reveal(div('ny-vcard'), 1, 65);
      bindCardSpotlight(cAddr);
      cAddr.appendChild(el('p', { class: 'ny-vcard-k' }, [svgIcon('pin', 14), el('span', { text: '聚会地址' })]));
      cAddr.appendChild(el('p', { class: 'ny-vcard-v', text: v.address }));
      cAddr.appendChild(el('p', { class: 'ny-vcard-sub', text: C.church || '' }));
      cAddr.appendChild(div('ny-vcard-foot', [
        el('a', { class: 'ny-vbtn', href: mapUrl(v.address), target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '在地图打开' }),
          svgIcon('arrow', 14)
        ])
      ]));
      grid.appendChild(cAddr);
    }

    if (v.parking) {
      var cPark = reveal(div('ny-vcard'), 2, 65);
      bindCardSpotlight(cPark);
      cPark.appendChild(el('p', { class: 'ny-vcard-k' }, [svgIcon('parking', 14), el('span', { text: '停车场' })]));
      cPark.appendChild(el('p', { class: 'ny-vcard-v', text: v.parking }));
      cPark.appendChild(el('p', { class: 'ny-vcard-sub', text: '靠近聚会地点，步行可达' }));
      cPark.appendChild(div('ny-vcard-foot', [
        el('a', { class: 'ny-vbtn', href: mapUrl(v.parking), target: '_blank', rel: 'noopener noreferrer' }, [
          el('span', { text: '导航前往停车' }),
          svgIcon('arrow', 14)
        ])
      ]));
      grid.appendChild(cPark);
    }

    if ((v.contacts || []).length) {
      var cTel = reveal(div('ny-vcard'), 3, 65);
      bindCardSpotlight(cTel);
      cTel.appendChild(el('p', { class: 'ny-vcard-k' }, [svgIcon('phone', 14), el('span', { text: '咨询与联系' })]));
      var tels = div('ny-tels');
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

  /* ══════════════ 7. 聚会海报原图 ══════════════ */
  function buildPosters() {
    var ps = C.posters || [];
    if (!ps.length) return null;
    _posters = ps;

    var sec = el('section', { class: 'ny-sec', id: 'ny-posters' });
    sec.appendChild(div('ny-sec-head', [
      div('', [
        el('h2', { class: 'ny-sec-title', text: '聚会宣传海报' }),
        el('p', { class: 'ny-sec-sub', text: '点击海报可全屏放大预览或打开原图保存转发' })
      ])
    ]));

    if (ps.length === 1) {
      var p0 = ps[0];
      var assetUrl = resolveAsset(p0.url);
      var feat = reveal(div('ny-poster-feature'), 0, 65);
      var thumbBtn = el('button', {
        class: 'ny-poster-feature-thumb',
        type: 'button',
        title: p0.label || '2027 新年培灵会海报'
      }, [
        el('img', { src: assetUrl, alt: p0.label || '2027 新年培灵会海报', loading: 'lazy' })
      ]);
      thumbBtn.addEventListener('click', function () {
        openPosterModal(0, thumbBtn);
      });

      var zoomBtn = el('button', { class: 'ny-pbtn', type: 'button' }, [
        svgIcon('expand', 15),
        el('span', { text: '全屏查看海报' })
      ]);
      zoomBtn.addEventListener('click', function () {
        openPosterModal(0, zoomBtn);
      });
      var rawLink = el('a', {
        class: 'ny-pbtn is-ghost',
        href: assetUrl,
        target: '_blank',
        rel: 'noopener noreferrer'
      }, [
        el('span', { text: '打开原图保存' }),
        svgIcon('external', 14)
      ]);

      var info = div('ny-poster-feature-info', [
        el('p', { class: 'ny-poster-feature-k', text: 'POSTER · 聚会邀请海报' }),
        el('h3', { class: 'ny-poster-feature-t', text: p0.label || '主海报 · 2027新年培灵会' }),
        el('p', {
          class: 'ny-poster-feature-desc',
          text: p0.caption || '欢迎弟兄姐妹将本海报转发给家人、亲友与慕道朋友，邀请大家在新年的第一日一同来到神的殿中领受祝福。'
        }),
        div('ny-poster-feature-acts', [zoomBtn, rawLink])
      ]);

      feat.appendChild(thumbBtn);
      feat.appendChild(info);
      sec.appendChild(feat);
      return sec;
    }

    var grid = div('ny-posters');
    ps.forEach(function (p, i) {
      var btn = reveal(el('div', { class: 'ny-poster', role: 'button', tabindex: '0', title: p.label || '新年海报' }), i, 65);
      var frame = div('ny-poster-frame', [
        el('img', { src: resolveAsset(p.url), alt: p.label || '新年海报', loading: 'lazy' })
      ]);
      if (p.aspect) frame.style.aspectRatio = p.aspect;
      if (p.bg) frame.style.background = p.bg;
      var cap = div('ny-poster-cap', [
        el('span', { class: 'ny-poster-cap-t', text: p.label || '宣传海报' }),
        el('span', { class: 'ny-poster-cap-ico' }, [svgIcon('expand', 14)])
      ]);
      btn.appendChild(frame);
      btn.appendChild(cap);
      btn.addEventListener('click', function () { openPosterModal(i, btn); });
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

  /* ══════════════ 8. 建筑感极简页脚 ══════════════ */
  function buildFooter() {
    var d = C.date || {};
    var dateLine = [d.iso ? d.iso.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$1年$2月$3日') : d.date, 'Padova']
      .filter(Boolean)
      .join(' · ');

    var foot = reveal(div('ny-footer'), 0);
    foot.setAttribute('role', 'contentinfo');
    foot.appendChild(el('span', { class: 'ny-footer-mark' }, [svgIcon('cross', 18)]));
    if (C.church) foot.appendChild(el('p', { class: 'ny-footer-cn', text: C.church }));
    if (C.churchIt) foot.appendChild(el('p', { class: 'ny-footer-it', text: C.churchIt }));
    if (dateLine) foot.appendChild(el('p', { class: 'ny-footer-meta', text: dateLine }));
    return foot;
  }

  /* ══════════════ Assemble ══════════════ */
  function appendIf(parent, node) {
    if (node) parent.appendChild(node);
  }

  function buildPage() {
    ensureProgressBar();
    var page = div('ny-page');
    page.appendChild(buildHero());
    appendIf(page, buildInvitation());
    appendIf(page, buildSchedule());
    appendIf(page, buildSermons());
    appendIf(page, buildResources());
    appendIf(page, buildVenue());
    appendIf(page, buildPosters());
    page.appendChild(buildFooter());
    ROOT.appendChild(page);
  }

  /* ══════════════ 对外 API ══════════════ */
  window.NewYearEngine.render = function (eventId, root) {
    if (!root) root = document.getElementById('ny-root');
    if (!root) {
      console.error('[NewYearEngine] root element not found');
      return;
    }
    ROOT = root;

    injectCSS();
    root.innerHTML = '<div class="ny-loading">正在加载新年培灵会页面...</div>';

    fetch(NY_BASE + '/newyear/' + eventId + '.json')
      .then(function (r) {
        if (!r.ok) throw new Error('新年特会数据不存在: ' + eventId);
        return r.json();
      })
      .then(function (data) {
        C = data;
        root.innerHTML = '';
        buildPage();
      })
      .catch(function (err) {
        root.innerHTML = '<div class="ny-error">' + esc(err.message) + '</div>';
        console.error('[NewYearEngine]', err);
      });
  };
})();
