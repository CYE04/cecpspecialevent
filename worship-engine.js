/**
 * worship-engine.js v2.0
 * CECP 营会 / 特会敬拜诗歌本渲染引擎（Youth 杂志风 + 音频移调变速 + 荧光笔起唱标注）
 *
 * 使用方式：
 *   <div id="we-root"></div>
 *   <script src="https://cye04.github.io/cecpspecialevent/worship-engine.js"></script>
 *   <script>WorshipEngine.render('PDJanCamp2027', document.getElementById('we-root'));</script>
 *
 * 数据文件：worship/<id>.json（与本文件同仓库；引擎与数据分离）。
 * 诗歌渲染：按需加载 Cecp 仓库 youth-engine.js 的 YouthEngine.buildSongSet([songId])，
 *           叠加 Youth 编辑排版、SoundTouch 音频升降调与变速、暗色谱面、A/B/C 三式切换、
 *           荧光笔起唱歌词标注（evidenziatore）与 ?mark=1 交互标注工具。
 */

var WE_BASE = (function () {
  try {
    var cur = document.currentScript && document.currentScript.src
      ? new URL(document.currentScript.src, location.href)
      : null;
    if (cur) return cur.href.replace(/\/[^\/]*$/, '');
  } catch (_) {}
  return 'https://cye04.github.io/cecpspecialevent';
})();

var WE_YE_SRC = (function () {
  try {
    if (window.WE_YE_SRC) return String(window.WE_YE_SRC);
    var m = /[?&]ye=([^&]+)/.exec(location.search);
    if (m && m[1]) {
      var u = new URL(decodeURIComponent(m[1]), location.href);
      if (u.protocol === 'http:' || u.protocol === 'https:') return u.href;
    }
  } catch (_) {}
  return 'https://cye04.github.io/Cecp/youth-engine.js?v=20261212-pwa-perf';
})();
var WE_SONGS_BASE = 'https://cye04.github.io/songs';
var WE_CECP_ORIGIN = 'https://cecp.it';

window.WorshipEngine = {};

(function () {
  'use strict';

  var W = null;
  var ROOT = null;
  var currentWorshipId = '';
  var activeSessionId = null;
  var activeSongIdx = 0;

  var markMode = /[?&]mark=1(?:&|$)/.test(location.search);
  var markTool = 'marker';      // 'marker' | 'hl'
  var selectedMarkTag = '主歌';
  var customMarkTags = [];
  var focusMode = false;

  var darkScoreMode = (function () {
    try { return localStorage.getItem('we-dark-score') === '1'; } catch (_) {}
    return false;
  })();
  var showNotesMode = (function () {
    try { return localStorage.getItem('we-show-notes') !== '0'; } catch (_) {}
    return true;
  })();

  var _yePromise = null;
  var _sharedAudioCtx = null;
  var _stModulePromises = new WeakMap();
  var _stBlobUrlPromise = null;
  var _undoStacks = new WeakMap(); // songEntry -> [{ type: 'marker'|'hl', ... }]

  function pushUndo(songEntry, entry) {
    if (!songEntry) return;
    var stack = _undoStacks.get(songEntry);
    if (!stack) { stack = []; _undoStacks.set(songEntry, stack); }
    stack.push(entry);
  }
  var _songHostCache = {};   // sessionId + ':' + idx + ':' + songId -> HTMLElement
  var _songScoreImgCache = {}; // songId -> scoreImg URL
  var _toastTimer = null;
  var _justDragged = false;

  /* ══════════════ 段落配色规范（DOM / 荧光笔 / Canvas 共用，克制莫兰迪编辑风）══════════════ */
  var PART_THEMES = {
    intro: {
      bg: '#475569', fg: '#ffffff', soft: 'rgba(100,116,139,.11)',
      text: '#475569', textDark: '#cbd5e1', bd: 'rgba(100,116,139,.28)',
      hl: 'rgba(148,163,184,.32)', hlDark: 'rgba(148,163,184,.26)'
    },
    a: {
      bg: '#3B5A7A', fg: '#ffffff', soft: 'rgba(59,90,122,.11)',
      text: '#2E4964', textDark: '#93B5DC', bd: 'rgba(59,90,122,.28)',
      hl: 'rgba(110,162,216,.34)', hlDark: 'rgba(110,162,216,.28)'
    },
    pre: {
      bg: '#2D6A68', fg: '#ffffff', soft: 'rgba(45,106,104,.11)',
      text: '#235351', textDark: '#6EC8C3', bd: 'rgba(45,106,104,.28)',
      hl: 'rgba(84,184,174,.34)', hlDark: 'rgba(84,184,174,.28)'
    },
    b: {
      bg: '#B8863B', fg: '#ffffff', soft: 'rgba(184,134,59,.12)',
      text: '#8F6425', textDark: '#E5BE74', bd: 'rgba(184,134,59,.32)',
      hl: 'rgba(224,181,92,.40)', hlDark: 'rgba(224,181,92,.30)'
    },
    c: {
      bg: '#6A5885', fg: '#ffffff', soft: 'rgba(106,88,133,.11)',
      text: '#54456C', textDark: '#C1B3DB', bd: 'rgba(106,88,133,.30)',
      hl: 'rgba(167,139,218,.34)', hlDark: 'rgba(167,139,218,.28)'
    },
    tag: {
      bg: '#9A5D62', fg: '#ffffff', soft: 'rgba(154,93,98,.11)',
      text: '#7B464B', textDark: '#E5A3A9', bd: 'rgba(154,93,98,.30)',
      hl: 'rgba(224,128,136,.32)', hlDark: 'rgba(224,128,136,.28)'
    }
  };

  var DEFAULT_TAGS = ['前奏', '主歌', '导歌', '副歌', '桥段', '间奏', '尾奏'];
  var DYN_CLASSES = [
    { re: /^(轻柔|柔和|弱|极弱)/, cls: 'dyn-soft' },
    { re: /^(中等|中)/, cls: 'dyn-mid' },
    { re: /^(稍强|渐强)/, cls: 'dyn-med' },
    { re: /^(强烈|极强|爆发)/, cls: 'dyn-peak' },
    { re: /^(强)/, cls: 'dyn-strong' }
  ];

  /* ══════════════ 调性与半音计算（与 youth-engine 一致）══════════════ */
  var FLAT_KEYS = { F: 1, Bb: 1, Eb: 1, Ab: 1, Db: 1, Gb: 1, Cb: 1 };
  var KEY_SET_FLAT = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
  var KEY_SET_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  var KEY_TO_SEMI = {
    C: 0, 'B#': 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, Fb: 4,
    F: 5, 'E#': 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9,
    'A#': 10, Bb: 10, B: 11, Cb: 11
  };

  function calcTargetKey(origKey, semi) {
    var k = String(origKey || 'C').trim();
    if (!semi) return k;
    var base = KEY_TO_SEMI[k];
    if (base === undefined) return k;
    var idx = ((base + semi) % 12 + 12) % 12;
    return FLAT_KEYS[k] ? KEY_SET_FLAT[idx] : KEY_SET_SHARP[idx];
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

  function renderTransposedNoteText(tpl, st, preferFlat, preserveOrig) {
    return String(tpl || '').replace(/\{\{([^}]+)\}\}/g, function (_, tok) {
      return transposeChordToken(tok, st, preferFlat, preserveOrig);
    });
  }

  /* ══════════════ 段落标签解析与三式切换 ══════════════ */
  function parseOrderToken(raw) {
    var txt = String(raw || '').trim();
    if (!txt) return { raw: '', tag: '', base: '', repeat: '', dyn: '' };
    var parts = txt.split(/\s+/);
    var head = parts[0] || '';
    var dyn = parts.slice(1).join(' ').trim();
    var m = head.match(/^(.*?)(\s*[×xX*]\s*\d+|\s*[（(]\s*\d+\s*[)）])\s*$/);
    var base = m ? m[1].trim() : head;
    var repeat = m ? m[2].replace(/\s+/g, '').replace(/^[xX*]/, '×') : '';
    return { raw: txt, tag: head, base: base, repeat: repeat, dyn: dyn };
  }

  function normalizeBaseTag(raw) {
    return parseOrderToken(raw).base;
  }

  function classifyTag(raw) {
    var s = normalizeBaseTag(raw);
    var low = s.toLowerCase();
    var numMatch = s.match(/(\d+|'+)$/);
    var suffix = numMatch ? numMatch[1] : '';
    if (!low) return { kind: 'a', suffix: '' };
    if (/^(intro|前奏|序)/.test(low)) return { kind: 'intro', suffix: suffix };
    if (/^(inter|间奏)/.test(low)) return { kind: 'inter', suffix: suffix };
    if (/^(outro|fine|尾奏|结尾)/.test(low)) return { kind: 'outro', suffix: suffix };
    if (/^(pre|导歌|副歌前)/.test(low)) return { kind: 'pre', suffix: suffix };
    if (/^(c\b|c\d|bridge|桥段|过门)/.test(low)) return { kind: 'c', suffix: suffix };
    if (/^(b\b|b\d|chorus|副歌)/.test(low)) return { kind: 'b', suffix: suffix };
    if (/^(tag|ending|尾声)/.test(low)) return { kind: 'tag', suffix: suffix };
    if (/^(祷告|祈祷)/.test(low)) return { kind: 'custom', tone: 'tag', suffix: '', raw: s };
    if (/^(a\b|a\d|v\b|v\d|verse|主歌)/.test(low)) return { kind: 'a', suffix: suffix };
    return { kind: 'custom', suffix: '', raw: s };
  }

  function partTone(raw) {
    var info = classifyTag(raw);
    if (info.tone) return info.tone;
    var k = info.kind;
    if (k === 'intro' || k === 'inter' || k === 'outro') return 'intro';
    if (k === 'custom') return 'a';
    return k;
  }

  var ZH_TAG_MAP = {
    intro: '前奏', inter: '间奏', outro: '尾奏',
    a: '主歌', pre: '导歌', b: '副歌', c: '桥段', tag: '尾声'
  };

  function formatSectionTag(raw) {
    var parsed = parseOrderToken(raw);
    var info = classifyTag(parsed.base);
    var label = info.kind === 'custom' ? info.raw : ((ZH_TAG_MAP[info.kind] || parsed.base) + (info.suffix || ''));
    return label + (parsed.repeat || '');
  }

  function dynClass(dyn) {
    for (var i = 0; i < DYN_CLASSES.length; i++) {
      if (DYN_CLASSES[i].re.test(dyn || '')) return DYN_CLASSES[i].cls;
    }
    return 'dyn-mid';
  }

  /* ══════════════ DOM & 基础工具 ══════════════ */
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
    if (children) children.forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }

  function div(cls, children) { return el('div', { class: cls }, children); }
  function clamp(v, min, max) { return Math.max(min, Math.min(max, v)); }
  function round3(v) { return Math.round(v * 1000) / 1000; }

  function findSession(id) {
    var list = (W && W.sessions) || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return list[0] || null;
  }

  function songCacheKey(sessionId, idx, songId) {
    return (sessionId || '') + ':' + idx + ':' + (songId || '');
  }

  function pauseAllAudio() {
    if (!ROOT) return;
    Array.prototype.forEach.call(ROOT.querySelectorAll('audio'), function (a) {
      try { if (!a.paused) a.pause(); } catch (_) {}
    });
  }

  function showToast(msg) {
    var t = document.getElementById('we-toast');
    if (!t) {
      t = el('div', { id: 'we-toast', class: 'we-toast' });
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(_toastTimer);
    _toastTimer = setTimeout(function () { t.classList.remove('show'); }, 2400);
  }

  function copyText(text, okMsg) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        showToast(okMsg || '已复制到剪贴板');
      }).catch(function () { fallbackCopy(text, okMsg); });
    } else {
      fallbackCopy(text, okMsg);
    }
  }

  function fallbackCopy(text, okMsg) {
    var ta = el('textarea', { style: 'position:fixed;left:-9999px;top:0' });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast(okMsg || '已复制到剪贴板');
    } catch (_) {
      showToast('复制失败，请手动复制');
    }
    document.body.removeChild(ta);
  }

  function downloadJsonFile(filename, dataObj) {
    try {
      var json = JSON.stringify(dataObj, null, 2) + '\n';
      var blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = el('a', { href: url, download: filename, style: 'display:none' });
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
      showToast('已下载 ' + filename + '（上传覆盖仓库 worship/' + filename + ' 即可全员同步）');
    } catch (_) {
      copyText(JSON.stringify(dataObj, null, 2), '已复制 JSON（粘贴到仓库 worship/' + filename + ' 即可全员同步）');
    }
  }

  function parseOrderInput(raw) {
    return String(raw || '')
      .split(/[,\uFF0C\u2192\u2794>|/]+|\s+->\s+/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function normalizeLegendList(legend) {
    if (!legend) return [];
    if (Array.isArray(legend)) return legend.filter(function (x) { return x && (x.tag || x.text); });
    if (typeof legend === 'object') {
      return Object.keys(legend).map(function (k) { return { tag: k, text: legend[k] }; });
    }
    return [];
  }

  function parseMinutes(str) {
    var m = String(str || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
  }

  function pickInitialSessionId() {
    var sessions = (W && W.sessions) || [];
    if (!sessions.length) return null;
    var q = location.search.match(/[?&]session=([^&]+)/);
    if (q) {
      var fromParam = decodeURIComponent(q[1]);
      for (var i = 0; i < sessions.length; i++) {
        if (sessions[i].id === fromParam) return fromParam;
      }
    }
    if (W && W.dateIso) {
      var now = new Date();
      var todayIso = now.getFullYear() + '-' +
        String(now.getMonth() + 1).padStart(2, '0') + '-' +
        String(now.getDate()).padStart(2, '0');
      if (todayIso === W.dateIso) {
        var nowMin = now.getHours() * 60 + now.getMinutes();
        var picked = sessions[0].id;
        for (var j = 0; j < sessions.length; j++) {
          var parts = String(sessions[j].time || '').split(/[-–—]/);
          var startMin = parseMinutes((parts[0] || '').trim());
          var endMin = parseMinutes((parts[1] || '').trim());
          if (startMin !== null && nowMin >= startMin - 30) picked = sessions[j].id;
          if (startMin !== null && endMin !== null && nowMin >= startMin - 30 && nowMin <= endMin + 15) {
            return sessions[j].id;
          }
        }
        return picked;
      }
    }
    return sessions[0].id;
  }

  /* ══════════════ youth-engine 按需加载 ══════════════ */
  function ensureYouthEngine() {
    if (window.YouthEngine && typeof window.YouthEngine.buildSongSet === 'function') {
      return Promise.resolve();
    }
    if (_yePromise) return _yePromise;
    _yePromise = new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = WE_YE_SRC;
      s.onload = function () {
        if (window.YouthEngine && typeof window.YouthEngine.buildSongSet === 'function') resolve();
        else reject(new Error('youth-engine.js 已加载，但未找到 buildSongSet API'));
      };
      s.onerror = function () { reject(new Error('无法加载 youth-engine.js（诗歌渲染依赖）')); };
      document.head.appendChild(s);
    });
    return _yePromise;
  }

  /* ══════════════ SoundTouch AudioWorklet（musiclib 同款）══════════════ */
  function loadSoundTouchModule(ctx) {
    if (_stModulePromises.has(ctx)) return _stModulePromises.get(ctx);
    var p = (function () {
      if (!_stBlobUrlPromise) {
        _stBlobUrlPromise = fetch(WE_BASE + '/soundtouch-processor.js', { cache: 'default' })
          .then(function (r) {
            if (!r.ok) throw new Error('soundtouch-processor.js 加载失败 (' + r.status + ')');
            return r.text();
          })
          .then(function (code) {
            return URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
          });
      }
      return _stBlobUrlPromise.then(function (blobUrl) {
        return ctx.audioWorklet.addModule(blobUrl);
      });
    })().catch(function (err) {
      _stModulePromises.delete(ctx);
      throw err;
    });
    _stModulePromises.set(ctx, p);
    return p;
  }

  function resolveAudioUrl(rawSrc) {
    if (!rawSrc) return '';
    if (/^https?:\/\//i.test(rawSrc)) return rawSrc;
    if (rawSrc.indexOf('/upload/') === 0 && location.hostname !== 'cecp.it') {
      return WE_CECP_ORIGIN + rawSrc;
    }
    return rawSrc;
  }

  function probeAudioCors(url) {
    try {
      var u = new URL(url, location.href);
      if (u.origin === location.origin) return Promise.resolve({ readable: true, needsCrossOrigin: false });
      return fetch(u.href, { method: 'HEAD', mode: 'cors', cache: 'no-store', credentials: 'omit' })
        .then(function (r) { return { readable: !!r.ok, needsCrossOrigin: true }; })
        .catch(function () { return { readable: false, needsCrossOrigin: true }; });
    } catch (_) {
      return Promise.resolve({ readable: false, needsCrossOrigin: false });
    }
  }

  function attachAudioTransposeBar(hostEl, songEntry) {
    var plWrap = hostEl.querySelector('.ym-pl');
    if (!plWrap || plWrap.nextElementSibling && plWrap.nextElementSibling.classList.contains('we-ap-wrap')) return;
    var audio = plWrap.querySelector('audio');
    if (!audio) return;

    var hostPanel = hostEl.closest('.we-song-panel');
    var isActivePanel = !hostPanel || hostPanel.classList.contains('is-active');
    // 修正相对路径 /upload/*.mp3 -> https://cecp.it/upload/*.mp3（避免非 cecp.it 宿主 404），仅当前激活歌曲预载元数据
    audio.preload = isActivePanel ? 'metadata' : 'none';
    var rawSrc = audio.getAttribute('src') || '';
    var resolvedSrc = resolveAudioUrl(rawSrc);
    if (resolvedSrc && resolvedSrc !== rawSrc) {
      audio.src = resolvedSrc;
      if (isActivePanel) {
        try { audio.load(); } catch (_) {}
      }
    }

    var origKey = songEntry.key || 'C';
    var baseBpm = Number(songEntry.bpm) || 0;
    if (!baseBpm) {
      var pillEls = hostEl.querySelectorAll('.sw-pill');
      for (var pi = 0; pi < pillEls.length; pi++) {
        var bm = (pillEls[pi].textContent || '').match(/♩\s*=\s*(\d+)/);
        if (bm) { baseBpm = parseInt(bm[1], 10); break; }
      }
      var kPillEl = hostEl.querySelector('.sw-kpill');
      if (kPillEl) {
        var km = (kPillEl.textContent || '').match(/1\s*=\s*([A-G][#b]?)/);
        if (km) origKey = km[1];
      }
    }

    var oSemi = KEY_TO_SEMI[origKey];
    var tSemi = songEntry.targetKey ? KEY_TO_SEMI[songEntry.targetKey] : undefined;
    var initSemi = (oSemi !== undefined && tSemi !== undefined && songEntry.targetKey !== origKey)
      ? (((tSemi - oSemi + 18) % 12) - 6)
      : 0;
    var state = { semi: initSemi, speed: 1, open: false, corsChecked: false, corsOk: null, ctx: null, graph: null, graphPromise: null, warmed: false };
    var SPEED_CYCLE = [1, 0.9, 0.85, 0.75, 1.1];

    function fmtTime(sec) {
      if (!isFinite(sec) || sec < 0) return '0:00';
      var m = Math.floor(sec / 60);
      var s = Math.floor(sec % 60);
      return m + ':' + (s < 10 ? '0' : '') + s;
    }

    var wrap = div('we-ap-wrap');
    var topBar = div('we-ap-main');

    // 左栏：极简播放器（播放/暂停 · -15/+15 · 进度条 · 时间）
    var leftCol = div('we-pl-left');
    var btnPlay = el('button', { class: 'we-pl-pp', type: 'button', 'aria-label': '播放' });
    var btnBack15 = el('button', { class: 'we-pl-skip', type: 'button', text: '-15', title: '后退 15 秒' });
    var progWrap = div('we-pl-prog-wrap');
    var progTrack = div('we-pl-track');
    var progFill = div('we-pl-fill');
    progTrack.appendChild(progFill);
    progWrap.appendChild(progTrack);
    var btnFwd15 = el('button', { class: 'we-pl-skip', type: 'button', text: '+15', title: '前进 15 秒' });
    var timeEl = el('span', { class: 'we-pl-time', text: '0:00 / 0:00' });

    leftCol.appendChild(btnPlay);
    leftCol.appendChild(btnBack15);
    leftCol.appendChild(progWrap);
    leftCol.appendChild(btnFwd15);
    leftCol.appendChild(timeEl);

    // 右栏：音频移调与变速控制（调性 · -1/+1 · 倍速 · 展开）
    var rightCol = div('we-pl-right');
    var statusSpan = el('span', { class: 'we-ap-status' });
    var qMinus = el('button', { class: 'we-ap-qbtn', type: 'button', text: '-1', title: '降半音' });
    var qPlus = el('button', { class: 'we-ap-qbtn', type: 'button', text: '+1', title: '升半音' });
    var spdBtn = el('button', { class: 'we-ap-spd-pill', type: 'button', text: '1.0×', title: '点击切换倍速' });
    var toggleBtn = el('button', { class: 'we-ap-toggle', type: 'button', text: '▾', 'aria-label': '展开详细变调与变速' });
    rightCol.appendChild(statusSpan);
    rightCol.appendChild(qMinus);
    rightCol.appendChild(qPlus);
    rightCol.appendChild(spdBtn);
    rightCol.appendChild(toggleBtn);

    topBar.appendChild(leftCol);
    topBar.appendChild(div('we-ap-sep'));
    topBar.appendChild(rightCol);
    wrap.appendChild(topBar);

    var drawer = div('we-ap-drawer');

    // 行 1：升降调
    var rPitch = div('we-ap-row');
    var pHead = div('we-ap-rhead');
    var pVal = el('strong', { text: '原调 ' + origKey });
    var syncScoreBtn = el('button', { class: 'we-ap-mini-btn', type: 'button', text: '同步移调谱' });
    var resetPitchBtn = el('button', { class: 'we-ap-mini-btn', type: 'button', text: '重置' });
    pHead.appendChild(el('span', { text: '音频升降调' }));
    pHead.appendChild(pVal);
    pHead.appendChild(syncScoreBtn);
    pHead.appendChild(resetPitchBtn);

    var pCtrl = div('we-ap-ctrl');
    var pDown = el('button', { class: 'we-ap-step', type: 'button', text: '−' });
    var pRange = el('input', { class: 'we-ap-range', type: 'range', min: '-12', max: '12', step: '1', value: '0' });
    var pUp = el('button', { class: 'we-ap-step', type: 'button', text: '+' });
    pCtrl.appendChild(pDown);
    pCtrl.appendChild(pRange);
    pCtrl.appendChild(pUp);
    rPitch.appendChild(pHead);
    rPitch.appendChild(pCtrl);

    // 行 2：速度控制
    var rSpeed = div('we-ap-row');
    var sHead = div('we-ap-rhead');
    var sVal = el('strong', { text: '100%' });
    var bpmVal = el('span', { class: 'we-ap-bpm' });
    var resetSpeedBtn = el('button', { class: 'we-ap-mini-btn', type: 'button', text: '原速' });
    sHead.appendChild(el('span', { text: '播放速度' }));
    sHead.appendChild(sVal);
    sHead.appendChild(bpmVal);
    sHead.appendChild(resetSpeedBtn);

    var sCtrl = div('we-ap-presets');
    var sDown = el('button', { class: 'we-ap-preset', type: 'button', text: '−5%' });
    sCtrl.appendChild(sDown);
    var presetBtns = [0.75, 0.85, 0.9, 1, 1.1].map(function (spd) {
      var b = el('button', { class: 'we-ap-preset' + (spd === 1 ? ' active' : ''), type: 'button', text: Math.round(spd * 100) + '%' });
      b.dataset.speed = String(spd);
      b.addEventListener('click', function () { setSpeed(spd); });
      sCtrl.appendChild(b);
      return b;
    });
    var sUp = el('button', { class: 'we-ap-preset', type: 'button', text: '+5%' });
    sCtrl.appendChild(sUp);
    rSpeed.appendChild(sHead);
    rSpeed.appendChild(sCtrl);

    var noticeEl = el('p', { class: 'we-ap-notice' });
    noticeEl.style.display = 'none';

    drawer.appendChild(rPitch);
    drawer.appendChild(rSpeed);
    drawer.appendChild(noticeEl);
    wrap.appendChild(drawer);

    function setParam(param, val) {
      if (!param || !state.ctx) return;
      try {
        var now = state.ctx.currentTime;
        param.cancelScheduledValues(now);
        param.setTargetAtTime(val, now, 0.012);
      } catch (_) {
        try { param.value = val; } catch (__) {}
      }
    }

    function applyAudioGraphState() {
      var shifted = state.semi !== 0 && state.graph && state.warmed;
      try { audio.playbackRate = state.speed; } catch (_) {}
      try { audio.preservesPitch = !shifted; } catch (_) {}
      try { audio.mozPreservesPitch = !shifted; } catch (_) {}
      try { audio.webkitPreservesPitch = !shifted; } catch (_) {}

      if (!state.graph || !state.ctx) return;
      setParam(state.graph.node.parameters.get('pitch'), 1);
      setParam(state.graph.node.parameters.get('pitchSemitones'), state.semi);
      setParam(state.graph.node.parameters.get('playbackRate'), state.speed);

      var now = state.ctx.currentTime;
      try {
        state.graph.dry.gain.cancelScheduledValues(now);
        state.graph.wet.gain.cancelScheduledValues(now);
        state.graph.dry.gain.setTargetAtTime(shifted ? 0 : 1, now, 0.055);
        state.graph.wet.gain.setTargetAtTime(shifted ? 1 : 0, now, 0.055);
      } catch (_) {
        state.graph.dry.gain.value = shifted ? 0 : 1;
        state.graph.wet.gain.value = shifted ? 1 : 0;
      }
    }

    function ensurePitchGraph() {
      if (state.graph) return Promise.resolve(true);
      if (state.graphPromise) return state.graphPromise;
      if (state.corsChecked && !state.corsOk) return Promise.resolve(false);
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !window.AudioWorkletNode) return Promise.resolve(false);

      var checkPromise = state.corsChecked
        ? Promise.resolve({ readable: state.corsOk, needsCrossOrigin: false })
        : probeAudioCors(audio.currentSrc || audio.src).then(function (res) {
          state.corsChecked = true;
          state.corsOk = res.readable;
          if (res.readable && res.needsCrossOrigin && audio.crossOrigin !== 'anonymous') {
            var pos = Number(audio.currentTime) || 0;
            var wasPlaying = !audio.paused;
            audio.crossOrigin = 'anonymous';
            audio.setAttribute('crossorigin', 'anonymous');
            try { audio.load(); } catch (_) {}
            if (pos > 0) {
              audio.addEventListener('loadedmetadata', function onMeta() {
                audio.removeEventListener('loadedmetadata', onMeta);
                try { audio.currentTime = pos; } catch (_) {}
              });
            }
            if (wasPlaying) audio.play().catch(function () {});
          }
          return res;
        });

      state.graphPromise = checkPromise.then(function (res) {
        if (!res.readable) return false;
        if (!_sharedAudioCtx) _sharedAudioCtx = new AC({ latencyHint: 'playback' });
        state.ctx = _sharedAudioCtx;
        return loadSoundTouchModule(state.ctx).then(function () {
          if (state.graph) return true;
          var source = state.ctx.createMediaElementSource(audio);
          var dry = state.ctx.createGain();
          var wet = state.ctx.createGain();
          var limiter = state.ctx.createDynamicsCompressor();
          var node = new AudioWorkletNode(state.ctx, 'soundtouch-processor', {
            numberOfInputs: 1,
            numberOfOutputs: 1,
            outputChannelCount: [2],
            processorOptions: { sampleBufferType: 'circular', interpolationStrategy: 'lanczos' }
          });

          dry.gain.value = 1;
          wet.gain.value = 0;
          limiter.threshold.value = -3;
          limiter.knee.value = 6;
          limiter.ratio.value = 12;
          limiter.attack.value = 0.004;
          limiter.release.value = 0.12;

          source.connect(dry);
          dry.connect(state.ctx.destination);
          source.connect(node);
          node.connect(wet);
          wet.connect(limiter);
          limiter.connect(state.ctx.destination);

          state.graph = { source: source, dry: dry, wet: wet, node: node, limiter: limiter };
          node.port.onmessage = function (ev) {
            var d = ev && ev.data;
            if (!d || d.type !== 'metrics') return;
            var hasAudio = Number(d.outputPeak) > 0.00005 || Number(d.outputRms) > 0.00002;
            if (!state.warmed && hasAudio && Number(d.blockCount) >= 80) {
              state.warmed = true;
              applyAudioGraphState();
            }
          };
          setTimeout(function () {
            if (!state.warmed && state.graph && !audio.paused) {
              state.warmed = true;
              applyAudioGraphState();
            }
          }, 900);

          if (state.ctx.state === 'suspended') state.ctx.resume().catch(function () {});
          return true;
        });
      }).catch(function () {
        return false;
      }).then(function (ok) {
        state.graphPromise = null;
        return ok;
      });
      return state.graphPromise;
    }

    function syncPlayUi() {
      btnPlay.innerHTML = audio.paused
        ? '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.14v14l11-7-11-7z"/></svg>'
        : '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h3v14H6V5zm9 0h3v14h-3V5z"/></svg>';
      btnPlay.setAttribute('aria-label', audio.paused ? '播放' : '暂停');
    }

    function syncProgressUi() {
      var dur = Number(audio.duration) || 0;
      var cur = Number(audio.currentTime) || 0;
      timeEl.textContent = fmtTime(cur) + ' / ' + fmtTime(dur);
      progFill.style.width = (dur > 0 ? clamp(cur / dur, 0, 1) * 100 : 0).toFixed(2) + '%';
    }

    function refreshUi() {
      var targetKey = calcTargetKey(origKey, state.semi);
      var sign = state.semi > 0 ? '+' : '';
      var keyShort = state.semi === 0 ? ('原调 ' + origKey) : (sign + state.semi + ' → ' + targetKey);
      var keyText = state.semi === 0 ? ('原调 ' + origKey) : (sign + state.semi + ' 半音 → ' + targetKey);
      var spdPct = Math.round(state.speed * 100) + '%';

      statusSpan.textContent = keyShort;
      spdBtn.textContent = state.speed.toFixed(state.speed * 100 % 10 === 0 ? 1 : 2) + '×';
      spdBtn.classList.toggle('active', state.speed !== 1);
      pVal.textContent = keyText;
      pRange.value = String(state.semi);
      sVal.textContent = spdPct;
      bpmVal.textContent = baseBpm ? ('♩ = ' + Math.round(baseBpm * state.speed) + ' bpm') : '';
      presetBtns.forEach(function (b) {
        b.classList.toggle('active', Math.round(parseFloat(b.dataset.speed) * 100) === Math.round(state.speed * 100));
      });
      topBar.classList.toggle('has-shift', state.semi !== 0 || state.speed !== 1);
    }

    function setSemi(val) {
      state.semi = Math.max(-12, Math.min(12, Math.round(val)));
      refreshUi();
      if (state.semi === 0) {
        noticeEl.style.display = 'none';
        applyAudioGraphState();
        return;
      }
      ensurePitchGraph().then(function (ok) {
        if (!ok && state.semi !== 0) {
          noticeEl.textContent = '在 cecp.it 站点内打开时自动启用音频升降调；当前预览支持原声播放、变速，以及点击「同步移调谱」看新调和弦。';
          noticeEl.style.display = 'block';
          if (!state.open) {
            state.open = true;
            drawer.classList.add('open');
            toggleBtn.textContent = '▴';
          }
        } else {
          noticeEl.style.display = 'none';
        }
        applyAudioGraphState();
      });
    }

    function setSpeed(val) {
      state.speed = Math.max(0.5, Math.min(1.5, Math.round(val * 20) / 20));
      refreshUi();
      applyAudioGraphState();
    }

    function selectScoreKeyBtn(rootEl, targetKey) {
      if (!rootEl || !targetKey) return null;
      function findExactOrAlt() {
        var btns = rootEl.querySelectorAll('.sw-kg:not(.sw-key-actions) .sw-kb');
        for (var i = 0; i < btns.length; i++) {
          if (btns[i].textContent.trim() === targetKey) return btns[i];
        }
        var baseIdx = KEY_TO_SEMI[targetKey];
        if (baseIdx === undefined) return null;
        var cands = [KEY_SET_SHARP[baseIdx], KEY_SET_FLAT[baseIdx]];
        for (var j = 0; j < btns.length; j++) {
          if (cands.indexOf(btns[j].textContent.trim()) >= 0) return btns[j];
        }
        return null;
      }
      var btn = findExactOrAlt();
      if (!btn || btn.textContent.trim() !== targetKey) {
        var enhBtn = rootEl.querySelectorAll('.sw-key-actions .sw-kb')[3];
        if (enhBtn) {
          enhBtn.click();
          btn = findExactOrAlt() || btn;
        }
      }
      if (btn) btn.click();
      return btn;
    }

    function syncToScoreTranspose() {
      var targetKey = calcTargetKey(origKey, state.semi);
      var tog = hostEl.querySelector('.sw-tog');
      var panel = hostEl.querySelector('.sw-panel');
      if (tog && panel && !panel.classList.contains('open')) tog.click();

      if (selectScoreKeyBtn(hostEl, targetKey)) {
        showToast('移调谱已同步到 ' + targetKey + ' 调');
      }
    }

    audio.addEventListener('play', function () {
      syncPlayUi();
      var actx = state.ctx || _sharedAudioCtx;
      if (actx && actx.state === 'suspended') actx.resume().catch(function () {});
      if (state.semi !== 0) {
        ensurePitchGraph().then(function () { applyAudioGraphState(); });
      } else {
        applyAudioGraphState();
      }
    });
    audio.addEventListener('pause', syncPlayUi);
    audio.addEventListener('ended', syncPlayUi);
    audio.addEventListener('timeupdate', syncProgressUi);
    audio.addEventListener('loadedmetadata', syncProgressUi);
    audio.addEventListener('durationchange', syncProgressUi);

    btnPlay.addEventListener('click', function () {
      audio.paused ? audio.play().catch(function () {}) : audio.pause();
    });
    btnBack15.addEventListener('click', function () {
      audio.currentTime = Math.max(0, (Number(audio.currentTime) || 0) - 15);
    });
    btnFwd15.addEventListener('click', function () {
      var dur = Number(audio.duration) || 0;
      audio.currentTime = dur > 0 ? Math.min(dur, (Number(audio.currentTime) || 0) + 15) : (Number(audio.currentTime) || 0) + 15;
    });

    function seekFromEvent(e) {
      var dur = Number(audio.duration) || 0;
      if (!dur) return;
      var rect = progTrack.getBoundingClientRect();
      if (!rect.width) return;
      var ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
      audio.currentTime = ratio * dur;
      syncProgressUi();
    }
    var scrubbing = false;
    progWrap.addEventListener('pointerdown', function (e) {
      scrubbing = true;
      if (progWrap.setPointerCapture) try { progWrap.setPointerCapture(e.pointerId); } catch (_) {}
      seekFromEvent(e);
    });
    progWrap.addEventListener('pointermove', function (e) { if (scrubbing) seekFromEvent(e); });
    progWrap.addEventListener('pointerup', function () { scrubbing = false; });
    progWrap.addEventListener('pointercancel', function () { scrubbing = false; });

    qMinus.addEventListener('click', function () { setSemi(state.semi - 1); });
    qPlus.addEventListener('click', function () { setSemi(state.semi + 1); });
    spdBtn.addEventListener('click', function () {
      var curIdx = SPEED_CYCLE.indexOf(state.speed);
      var next = SPEED_CYCLE[(curIdx + 1) % SPEED_CYCLE.length];
      setSpeed(next);
    });
    pDown.addEventListener('click', function () { setSemi(state.semi - 1); });
    pUp.addEventListener('click', function () { setSemi(state.semi + 1); });
    pRange.addEventListener('input', function () { setSemi(parseInt(pRange.value, 10) || 0); });
    resetPitchBtn.addEventListener('click', function () { setSemi(0); });
    syncScoreBtn.addEventListener('click', syncToScoreTranspose);

    sDown.addEventListener('click', function () { setSpeed(state.speed - 0.05); });
    sUp.addEventListener('click', function () { setSpeed(state.speed + 0.05); });
    resetSpeedBtn.addEventListener('click', function () { setSpeed(1); });

    toggleBtn.addEventListener('click', function () {
      state.open = !state.open;
      drawer.classList.toggle('open', state.open);
      toggleBtn.textContent = state.open ? '▴' : '▾';
    });

    syncPlayUi();
    syncProgressUi();
    refreshUi();
    plWrap.parentNode.insertBefore(wrap, plWrap.nextSibling);
  }

  /* ══════════════ CSS（Youth 编辑杂志风 + 荧光笔 + 舞台专注）══════════════ */
  var _cssInjected = false;
  function injectCSS() {
    if (_cssInjected) return;
    _cssInjected = true;

    var fontLink = document.createElement('link');
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@400;700&family=DM+Mono:wght@400;500&display=swap';
    document.head.appendChild(fontLink);

    var toneCss = Object.keys(PART_THEMES).map(function (tone) {
      var t = PART_THEMES[tone];
      return [
        '.we-tone-' + tone + '{--t-bg:' + t.bg + ';--t-fg:' + t.fg + ';--t-soft:' + t.soft + ';--t-text:' + t.text + ';--t-text-dark:' + t.textDark + ';--t-bd:' + t.bd + ';--t-hl:' + t.hl + ';--t-hl-dark:' + t.hlDark + '}',
        '@media(prefers-color-scheme:dark){:root:not(.light) .we-tone-' + tone + '{--t-text:' + t.textDark + '}}',
        'html.dark .we-tone-' + tone + '{--t-text:' + t.textDark + '}'
      ].join('');
    }).join('\n');

    var style = document.createElement('style');
    style.textContent = `
:root,html.light{
  color-scheme:light;
  --we-bg:#FBFBFD;--we-elev:#FFFFFF;--we-elev2:#F5F5F7;--we-sunken:#ECECF0;
  --we-ink:#1D1D1F;--we-ink2:#6E6E73;--we-ink3:#636368;
  --we-line:rgba(0,0,0,.08);--we-line-soft:rgba(0,0,0,.05);--we-line-strong:rgba(0,0,0,.14);
  --we-ctrl-bg:#1D1D1F;--we-ctrl-fg:#FFFFFF;
  --we-accent:#B8863B;--we-accent-hover:#9C6F2E;--we-accent-text:#8F6425;--we-accent-soft:rgba(184,134,59,.10);--we-on-accent:#FFFFFF;
  --we-gold:var(--we-accent-text);--we-gold-soft:var(--we-accent-soft);--we-mint:#6E6E73;--we-mint-soft:rgba(0,0,0,.05);
  --t-pd:#B8863B;--t-pd-soft:rgba(184,134,59,.12);--t-pd-ink:#8F6425;
  --t-rn:#2563EB;--t-rn-soft:rgba(37,99,235,.10);--t-rn-ink:#1D4ED8;
  --t-bo:#059669;--t-bo-soft:rgba(5,150,105,.10);--t-bo-ink:#047857;
  --t-mi:#7C3AED;--t-mi-soft:rgba(124,58,237,.10);--t-mi-ink:#6D28D9;
  --t-fe:#E11D48;--t-fe-soft:rgba(225,29,72,.10);--t-fe-ink:#BE123C;
  --t-other:#0891B2;--t-other-soft:rgba(8,145,178,.10);--t-other-ink:#0E7490;
  --ws-key-fg:#FFFFFF;
  --we-serif:Georgia,"Songti SC","Noto Serif SC","Source Han Serif SC","STSong",serif;
  --we-mono:'DM Mono','SF Mono',ui-monospace,monospace;
}
@media(prefers-color-scheme:dark){
  :root:not(.light){
    color-scheme:dark;
    --we-bg:#111113;--we-elev:#1D1D1F;--we-elev2:#242426;--we-sunken:#161617;
    --we-ink:#F5F5F7;--we-ink2:#A1A1A6;--we-ink3:#8E8E93;
    --we-line:rgba(255,255,255,.10);--we-line-soft:rgba(255,255,255,.06);--we-line-strong:rgba(255,255,255,.18);
    --we-ctrl-bg:#F5F5F7;--we-ctrl-fg:#111113;
    --we-accent:#D4A85C;--we-accent-hover:#E2BC76;--we-accent-text:#D4A85C;--we-accent-soft:rgba(212,168,92,.14);--we-on-accent:#1A140A;
    --we-gold:var(--we-accent-text);--we-gold-soft:var(--we-accent-soft);--we-mint:#A1A1A6;--we-mint-soft:rgba(255,255,255,.06);
    --t-pd:#D4A85C;--t-pd-soft:rgba(212,168,92,.16);--t-pd-ink:#E5BF78;
    --t-rn:#60A5FA;--t-rn-soft:rgba(96,165,250,.15);--t-rn-ink:#93C5FD;
    --t-bo:#34D399;--t-bo-soft:rgba(52,211,153,.15);--t-bo-ink:#6EE7B7;
    --t-mi:#A78BFA;--t-mi-soft:rgba(167,139,250,.16);--t-mi-ink:#C4B5FD;
    --t-fe:#FB7185;--t-fe-soft:rgba(251,113,133,.15);--t-fe-ink:#FDA4AF;
    --t-other:#22D3EE;--t-other-soft:rgba(34,211,238,.14);--t-other-ink:#67E8F9;
    --ws-key-fg:#111113;
  }
}
html.dark{
  color-scheme:dark;
  --we-bg:#111113;--we-elev:#1D1D1F;--we-elev2:#242426;--we-sunken:#161617;
  --we-ink:#F5F5F7;--we-ink2:#A1A1A6;--we-ink3:#8E8E93;
  --we-line:rgba(255,255,255,.10);--we-line-soft:rgba(255,255,255,.06);--we-line-strong:rgba(255,255,255,.18);
  --we-ctrl-bg:#F5F5F7;--we-ctrl-fg:#111113;
  --we-accent:#D4A85C;--we-accent-hover:#E2BC76;--we-accent-text:#D4A85C;--we-accent-soft:rgba(212,168,92,.14);--we-on-accent:#1A140A;
  --we-gold:var(--we-accent-text);--we-gold-soft:var(--we-accent-soft);--we-mint:#A1A1A6;--we-mint-soft:rgba(255,255,255,.06);
  --t-pd:#D4A85C;--t-pd-soft:rgba(212,168,92,.16);--t-pd-ink:#E5BF78;
  --t-rn:#60A5FA;--t-rn-soft:rgba(96,165,250,.15);--t-rn-ink:#93C5FD;
  --t-bo:#34D399;--t-bo-soft:rgba(52,211,153,.15);--t-bo-ink:#6EE7B7;
  --t-mi:#A78BFA;--t-mi-soft:rgba(167,139,250,.16);--t-mi-ink:#C4B5FD;
  --t-fe:#FB7185;--t-fe-soft:rgba(251,113,133,.15);--t-fe-ink:#FDA4AF;
  --t-other:#22D3EE;--t-other-soft:rgba(34,211,238,.14);--t-other-ink:#67E8F9;
  --ws-key-fg:#111113;
}
${toneCss}

.we-page,.we-page *{box-sizing:border-box}
.we-page{
  font-family:-apple-system,system-ui,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif;
  color:var(--we-ink);line-height:1.65;width:100%;max-width:100%;margin:0;padding:0 0 96px;font-size:15px;
  overflow-x:clip;
  --ym-accent:var(--we-accent);--ym-accent-hover:var(--we-accent-hover);--ym-accent-subtle:var(--we-accent-soft);--ym-on-accent:var(--we-on-accent);
  --ym-brand:var(--we-accent);--ym-accent2:var(--we-accent-hover);--ym-on-brand:var(--we-on-accent);--ym-glow:var(--we-accent-soft);
  --ym-bg-base:var(--we-bg);--ym-bg:var(--we-bg);--ym-bg-elevated:var(--we-elev);--ym-bg-elevated-2:var(--we-elev2);--ym-bg-sunken:var(--we-sunken);
  --ym-bg:var(--we-bg);--ym-card:var(--we-elev);--ym-panel:var(--we-elev);--ym-panel-2:var(--we-elev2);--ym-soft:var(--we-mint-soft);
  --ym-ink:var(--we-ink);--ym-ink2:var(--we-ink2);--ym-ink3:var(--we-ink3);
  --ym-text-primary:var(--we-ink);--ym-text-secondary:var(--we-ink2);--ym-text-tertiary:var(--we-ink3);
  --ym-line:var(--we-line);--ym-border:var(--we-line);--ym-border-md:var(--we-line-strong);
  --ym-separator:var(--we-line);--ym-separator-strong:var(--we-line-strong);
}
#cecp-scorezoom{background:var(--we-bg)!important}
.we-song-host .ym-song-tabs{display:none!important}
.we-song-host .lyric-hl-ctrl{display:none!important}
.we-song-host .ym-songs-wrap{margin-top:0}
/* 覆盖 youth-engine 的 max-height:0->9999px .5s 动画（避免开合时主线程逐帧重排全谱 + 收起空转 400ms 卡顿）*/
.we-song-host .sw-panel{
  display:none!important;max-height:none!important;overflow-x:clip!important;overflow-y:visible!important;transition:none!important;
}
.we-song-host .sw-panel.open{
  display:block!important;animation:we-panel-open .18s cubic-bezier(.22,1,.36,1) both;
}
.we-song-host .sw-panel.open.we-fitting .sw-page,
.we-song-host .sw-panel.open.we-fitting .ml-staff-panel{opacity:0}
.we-song-host .sw-panel.open .sw-page,
.we-song-host .sw-panel.open .ml-staff-panel{transition:opacity .16s ease-out}
.we-page .we-song-host .sw-page{font-size:16px;line-height:1.4}
.we-song-host .sw-page img,.we-song-host .sw-page-wm{
  background:transparent!important;background-color:transparent!important;
  border-radius:0!important;box-shadow:none!important;margin:0!important;padding:0!important;border:0!important;
}
.we-song-host .ml-staff-bar{display:flex;gap:8px;justify-content:center;align-items:center;flex-wrap:wrap;margin:12px 0 8px}
.we-song-host .ml-staff-button{
  font-family:'DM Mono','SF Mono',ui-monospace,monospace;font-size:12px;font-weight:500;
  padding:0 13px;min-height:34px;border-radius:8px;border:1px solid var(--we-line);
  background:var(--we-surface);color:var(--we-ink2);cursor:pointer;
  transition:border-color .15s,background .15s,color .15s;
}
.we-song-host .ml-staff-button:hover{border-color:var(--we-line-strong);color:var(--we-ink);background:var(--we-elev2)}
.we-song-host .ml-staff-button[aria-pressed="true"]{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent;font-weight:600}
.we-song-host .ml-staff-button.ml-staff-warn-toggle,
.we-song-host .ml-staff-button.ml-staff-layout-toggle{font-size:11px;min-height:28px;padding:0 10px;opacity:.85}
.we-song-host .ml-staff-button.ml-staff-warn-toggle[aria-pressed="true"],
.we-song-host .ml-staff-button.ml-staff-layout-toggle[aria-pressed="true"]{
  opacity:1;background:transparent;color:var(--we-ink);border-color:var(--we-ink);
}
@keyframes we-panel-open{from{opacity:0;transform:translateY(-4px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){
  .we-song-host .sw-panel.open{animation:none}
  .we-song-host .sw-panel.open .sw-page,
  .we-song-host .sw-panel.open .ml-staff-panel{transition:none}
}
@media(display-mode:standalone),(hover:none) and (pointer:coarse){
  .we-order-sticky,.we-dock,.we-gal-arrow,
  #header-menu .nt-header-glass,.nt-scroll-to-top,.nt-action-bar{
    backdrop-filter:none!important;-webkit-backdrop-filter:none!important;
  }
  .we-order-sticky{background:var(--cecp-surface,var(--we-bg))!important}
  .we-dock{background:var(--we-elev)!important}
}
.we-page.we-focus-mode .we-mast,
.we-page.we-focus-mode .we-sch,
.we-page.we-focus-mode .we-sess-tabs,
.we-page.we-focus-mode .we-sess-note,
.we-page.we-focus-mode .we-setlist{display:none!important}

/* ── 极简编辑型页头卡片 Masthead（与日程/分组/场次对齐 + 多色团队顶条）── */
.we-mast{
  position:relative;overflow:hidden;border-radius:14px;border:1px solid var(--we-line);
  padding:20px 20px 18px;margin:4px 0 12px;
  background:radial-gradient(620px 200px at 100% 0%,rgba(212,168,92,.11),transparent 65%),
             radial-gradient(480px 180px at 0% 100%,rgba(96,165,250,.08),transparent 60%),var(--we-elev);
}
.we-mast::before{
  content:'';position:absolute;left:0;right:0;top:0;height:3px;
  background:linear-gradient(90deg,var(--t-pd) 0%,var(--t-rn) 35%,var(--t-bo) 70%,var(--t-mi) 100%);
}
.we-mast-top{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:8px}
.we-page .we-eyebrow{display:flex;align-items:center;gap:8px;font-size:12px;font-weight:600;letter-spacing:.16em;color:var(--we-ink2);margin:0}
.we-eyebrow-dot{width:5px;height:5px;border-radius:50%;background:var(--we-accent);flex:0 0 auto}
.we-mast-badge{
  font-size:11.5px;font-weight:500;padding:2px 9px;border-radius:999px;
  border:1px solid var(--we-line);background:var(--we-elev2);color:var(--we-ink2);white-space:nowrap;
}
.we-page h1.we-mast-title{font-family:var(--we-serif);font-weight:600;font-size:clamp(26px,4.8vw,36px);line-height:1.18;letter-spacing:.02em;color:var(--we-ink);margin:0 0 6px}
.we-page p.we-mast-sub{font-family:var(--we-serif);font-size:clamp(16px,3.2vw,20px);color:var(--we-accent-text);margin:0 0 14px;line-height:1.45;font-weight:500}
.we-page p.we-mast-it{font-size:12.5px;color:var(--we-ink3);margin:-8px 0 12px;line-height:1.45}
.we-mast-meta{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-family:var(--we-mono);font-size:12px;color:var(--we-ink2);letter-spacing:.01em}
.we-mast-pill{
  display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:999px;
  border:1px solid var(--we-line);background:var(--we-elev2);line-height:1.35;color:var(--we-ink2);
}
.we-mast-teams{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
.we-team-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:12px}
.we-team-chip{
  font-size:12px;font-weight:600;padding:2px 9px;border-radius:999px;
  background:var(--we-sunken);border:1px solid var(--we-line);color:var(--we-ink2);
}

/* ── 轻量收起式当日流程条 ── */
.we-sch{
  --sch-sermon-bg:rgba(59,91,219,.07);--sch-sermon-bd:rgba(59,91,219,.22);--sch-sermon-bar:#3B5BDB;--sch-sermon-ink:#2B45B5;--sch-sermon-pill:rgba(59,91,219,.10);
  --sch-hl-bg:rgba(31,122,82,.07);--sch-hl-bd:rgba(31,122,82,.22);--sch-hl-bar:#1F7A52;--sch-hl-ink:#1B6B47;
  background:var(--we-elev2);border:1px solid var(--we-line);border-radius:14px;
  margin:12px 0 0;padding:0 18px;
}
@media(prefers-color-scheme:dark){
  :root:not(.light) .we-sch{
    --sch-sermon-bg:rgba(99,132,255,.11);--sch-sermon-bd:rgba(124,154,255,.28);--sch-sermon-bar:#6C8EFF;--sch-sermon-ink:#9BB5FF;--sch-sermon-pill:rgba(108,142,255,.16);
    --sch-hl-bg:rgba(56,178,123,.10);--sch-hl-bd:rgba(56,178,123,.26);--sch-hl-bar:#38B27B;--sch-hl-ink:#6CD4A3;
  }
}
html.dark .we-sch{
  --sch-sermon-bg:rgba(99,132,255,.11);--sch-sermon-bd:rgba(124,154,255,.28);--sch-sermon-bar:#6C8EFF;--sch-sermon-ink:#9BB5FF;--sch-sermon-pill:rgba(108,142,255,.16);
  --sch-hl-bg:rgba(56,178,123,.10);--sch-hl-bd:rgba(56,178,123,.26);--sch-hl-bar:#38B27B;--sch-hl-ink:#6CD4A3;
}
.we-sch-head{
  width:100%;display:flex;align-items:center;gap:10px;padding:13px 0;border:none;background:none;
  color:var(--we-ink);font:inherit;text-align:left;cursor:pointer;outline:none;
}
.we-sch-head:focus{outline:none}
.we-sch-head:focus-visible{outline:2px solid var(--we-accent);outline-offset:-2px;border-radius:10px}
.we-sch-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:var(--we-accent)}
.we-groups .we-sch-dot{background:var(--t-bo)}
.we-sch-title-wrap{display:flex;flex-direction:column;gap:1px;flex:1;min-width:0}
.we-sch-title{font-family:var(--we-serif);font-size:17px;color:var(--we-ink);line-height:1.3}
.we-sch-sub-it{font-size:11px;color:var(--we-ink3);line-height:1.25;font-weight:400}
.we-sch-times{font-family:var(--we-mono);font-size:12px;color:var(--we-ink2);white-space:nowrap}
.we-sch-arrow{
  width:24px;height:24px;border-radius:999px;display:inline-grid;place-items:center;
  background:var(--we-sunken);color:var(--we-ink2);font-size:14px;line-height:1;flex:0 0 auto;
  transition:transform .2s ease,background .15s;
}
.we-sch.open .we-sch-arrow{transform:rotate(90deg)}
.we-sch-body{display:none;border-top:1px solid var(--we-line);padding:4px 0 12px}
.we-sch.open .we-sch-body{display:block}
.we-sch-days{
  display:flex;align-items:center;gap:6px;flex-wrap:wrap;
  padding:8px 0 6px;margin-bottom:2px;border-bottom:1px solid var(--we-line-soft);
}
.we-sch-day-tab{
  display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;
  border:1px solid var(--we-line);background:transparent;color:var(--we-ink2);
  font:inherit;font-size:13px;font-weight:600;cursor:pointer;transition:background .15s,color .15s,border-color .15s;
}
.we-sch-day-tab:hover{border-color:var(--we-line-strong);color:var(--we-ink)}
.we-sch-day-tab.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-sch-day-sub{font-family:var(--we-mono);font-size:11px;opacity:.72;font-weight:500}
.we-sch-legend{
  display:flex;align-items:center;gap:14px;flex-wrap:wrap;
  padding:6px 2px 8px;font-size:11.5px;color:var(--we-ink3);
}
.we-sch-leg-item{display:inline-flex;align-items:center;gap:5px}
.we-sch-leg-dot{width:7px;height:7px;border-radius:50%;flex:0 0 auto}
.we-sch-leg-dot.is-worship{background:var(--we-accent)}
.we-sch-leg-dot.is-sermon{background:var(--sch-sermon-bar)}
.we-sch-leg-dot.is-highlight{background:var(--sch-hl-bar)}
.we-sch-day-pane{display:none}
.we-sch-day-pane.active{display:flex;flex-direction:column;gap:4px;padding:2px 0 4px}
.we-ord-row{
  display:grid;grid-template-columns:120px minmax(0,1fr) auto;gap:12px;align-items:center;
  width:100%;padding:10px 14px;border:1px solid transparent;border-left:3px solid transparent;border-radius:10px;
  background:none;text-align:left;font:inherit;color:var(--we-ink);
}
.we-ord-time{font-family:var(--we-mono);font-size:12.5px;font-weight:500;color:var(--we-ink2);font-variant-numeric:tabular-nums;white-space:nowrap}
.we-ord-main{min-width:0;display:flex;flex-direction:column;gap:1px}
.we-ord-name{font-family:var(--we-serif);font-size:15.5px;line-height:1.4;color:var(--we-ink)}
.we-ord-it{font-size:11.5px;color:var(--we-ink3);line-height:1.35;font-weight:400}
.we-ord-tag{font-family:var(--we-mono);font-size:11.5px;color:var(--we-ink3);white-space:nowrap}
.we-ord-tag:empty{display:none}
button.we-ord-row.is-worship{
  cursor:pointer;outline:none;
  background:color-mix(in srgb,var(--we-accent-soft) 55%,var(--we-elev));
  border-color:color-mix(in srgb,var(--we-accent) 26%,var(--we-line));
  border-left:3px solid var(--we-accent);
  transition:background .15s,border-color .15s;
}
button.we-ord-row.is-worship:hover{
  background:color-mix(in srgb,var(--we-accent-soft) 88%,var(--we-elev));
  border-color:color-mix(in srgb,var(--we-accent) 44%,var(--we-line));
}
button.we-ord-row.is-worship:focus-visible{outline:2px solid var(--we-accent);outline-offset:1px}
button.we-ord-row.is-worship .we-ord-time{color:var(--we-accent-text);font-weight:600}
button.we-ord-row.is-worship .we-ord-name{color:var(--we-accent-text);font-weight:700}
button.we-ord-row.is-worship .we-ord-tag{
  display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;
  background:var(--we-accent-soft);border:1px solid color-mix(in srgb,var(--we-accent) 32%,transparent);
  color:var(--we-accent-text);font-weight:600;font-size:11.5px;
}
.we-ord-team{
  padding:1px 6px;border-radius:5px;font-weight:700;font-size:10.5px;line-height:1.35;letter-spacing:.03em;
}
.we-ord-row.is-sermon{
  background:var(--sch-sermon-bg);border-color:var(--sch-sermon-bd);border-left:3px solid var(--sch-sermon-bar);
}
.we-ord-row.is-sermon .we-ord-time{color:var(--sch-sermon-ink);font-weight:600}
.we-ord-row.is-sermon .we-ord-name{color:var(--we-ink);font-weight:700}
.we-ord-row.is-sermon .we-ord-it{color:var(--we-ink2)}
.we-ord-row.is-sermon .we-ord-tag{
  display:inline-flex;align-items:center;padding:3px 9px;border-radius:999px;
  background:var(--sch-sermon-pill);border:1px solid var(--sch-sermon-bd);
  color:var(--sch-sermon-ink);font-weight:600;font-size:11.5px;
}
button.we-ord-row.is-sermon.is-clickable,
button.we-ord-row.is-group-guide.is-clickable{
  cursor:pointer;outline:none;transition:background .15s,border-color .15s;
}
button.we-ord-row.is-sermon.is-clickable:hover{
  background:color-mix(in srgb,var(--t-rn-soft) 92%,var(--we-elev));
  border-color:color-mix(in srgb,var(--t-rn) 44%,var(--we-line));
}
button.we-ord-row.is-group-guide.is-clickable{
  background:color-mix(in srgb,var(--t-other-soft) 72%,var(--we-elev));
  border-color:color-mix(in srgb,var(--t-other) 28%,var(--we-line));
  border-left:3px solid var(--t-other);
}
button.we-ord-row.is-group-guide.is-clickable:hover{
  background:color-mix(in srgb,var(--t-other-soft) 95%,var(--we-elev));
  border-color:color-mix(in srgb,var(--t-other) 45%,var(--we-line));
}
button.we-ord-row.is-sermon.is-clickable:focus-visible{outline:2px solid var(--t-rn);outline-offset:1px}
button.we-ord-row.is-group-guide.is-clickable:focus-visible{outline:2px solid var(--t-other);outline-offset:1px}
button.we-ord-row.is-group-guide.is-clickable .we-ord-time{color:var(--t-other-ink);font-weight:600}
button.we-ord-row.is-group-guide.is-clickable .we-ord-name{color:var(--we-ink);font-weight:700}
button.we-ord-row.is-group-guide.is-clickable .we-ord-it{color:var(--we-ink2)}
button.we-ord-row.is-sermon.is-clickable .we-ord-tag,
button.we-ord-row.is-group-guide.is-clickable .we-ord-tag{
  display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end;
  padding:0;background:transparent;border:0;
}
.we-ord-subpill{
  display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:600;
}
.is-sermon .we-ord-subpill{background:var(--sch-sermon-pill);border:1px solid var(--sch-sermon-bd);color:var(--sch-sermon-ink)}
.is-group-guide .we-ord-subpill{background:var(--t-other-soft);border:1px solid color-mix(in srgb,var(--t-other) 30%,transparent);color:var(--t-other-ink)}
.we-ord-go{
  display:inline-flex;align-items:center;padding:3px 10px;border-radius:999px;font-size:11.5px;font-weight:600;
}
.is-sermon .we-ord-go{background:var(--t-rn-soft);border:1px solid color-mix(in srgb,var(--t-rn) 34%,transparent);color:var(--t-rn-ink)}
.is-group-guide .we-ord-go{background:var(--t-other-soft);border:1px solid color-mix(in srgb,var(--t-other) 34%,transparent);color:var(--t-other-ink)}
div.we-ord-row.is-other{
  background:color-mix(in srgb,var(--we-elev) 65%,transparent);border-color:var(--we-line);
}
div.we-ord-row.is-other .we-ord-name{color:var(--we-ink);font-weight:500}
div.we-ord-row.is-other .we-ord-tag{
  display:inline-flex;align-items:center;padding:2px 8px;border-radius:999px;
  border:1px solid var(--we-line);color:var(--we-ink2);font-size:11px;
}
.we-ord-row.is-highlight{
  background:var(--sch-hl-bg);border-color:var(--sch-hl-bd);border-left:3px solid var(--sch-hl-bar);
}
.we-ord-row.is-highlight .we-ord-time{color:var(--sch-hl-ink);font-weight:600}
.we-ord-row.is-highlight .we-ord-name{color:var(--sch-hl-ink);font-weight:600}
.we-ord-row.is-highlight .we-ord-tag{color:var(--sch-hl-ink)}
.we-ord-row.is-quiet{padding:6px 14px;border-radius:8px;opacity:.76}
.we-ord-row.is-quiet .we-ord-name{font-size:14.5px;color:var(--we-ink2)}
@media(max-width:560px){
  .we-mast{padding:16px 14px 14px}
  .we-sch{padding:0 12px}
  .we-sch-head{gap:8px;padding:12px 0}
  .we-sch-title{font-size:15.5px}
  .we-sch-times{font-size:11px}
  .we-sch-legend{gap:10px;font-size:11px}
  .we-ord-row{
    grid-template-columns:1fr auto;
    grid-template-areas:"time tag" "main main";
    gap:4px 8px;padding:9px 10px;align-items:center;
  }
  .we-ord-row.is-quiet{padding:6px 10px}
  .we-ord-time{grid-area:time;font-size:12px}
  .we-ord-tag{grid-area:tag;justify-self:end;font-size:11px}
  .we-ord-main{grid-area:main}
  .we-ord-name{font-size:15px;line-height:1.38}
  .we-ord-row.is-quiet .we-ord-name{font-size:14px}
  .we-ord-it{font-size:11px}
}

/* ── 营会分组名单（默认折叠 · 搜索 + 筛选 + 组长高亮）── */
.we-groups{margin-top:12px}
.we-grp-toolbar{
  display:flex;align-items:center;flex-wrap:wrap;gap:8px;
  padding:10px 0 8px;border-bottom:1px solid var(--we-line-soft);
}
.we-grp-search{
  flex:1;min-width:190px;padding:6px 10px;border-radius:8px;
  border:1px solid var(--we-line);background:var(--we-elev);color:var(--we-ink);
  font:inherit;font-size:13px;outline:none;transition:border-color .15s,box-shadow .15s;
}
.we-grp-search:focus{border-color:var(--we-accent);box-shadow:0 0 0 2px var(--we-accent-soft)}
.we-grp-tabs{display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap}
.we-grp-tab{
  padding:4px 10px;border-radius:999px;border:1px solid var(--we-line);
  background:transparent;color:var(--we-ink2);font:inherit;font-size:12.5px;font-weight:600;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;
}
.we-grp-tab:hover{border-color:var(--we-line-strong);color:var(--we-ink)}
.we-grp-tab.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-grp-stat{font-family:var(--we-mono);font-size:11.5px;color:var(--we-ink3);margin-left:auto;white-space:nowrap}
.we-grp-grid{
  display:grid;grid-template-columns:repeat(auto-fill,minmax(256px,1fr));gap:10px;padding:10px 0 6px;
}
.we-grp-card{
  background:var(--we-elev);border:1px solid var(--we-line);border-radius:10px;
  padding:10px 12px;display:flex;flex-direction:column;gap:8px;
}
.we-grp-card.is-staff{
  background:color-mix(in srgb,var(--we-accent-soft) 42%,var(--we-elev));
  border-color:color-mix(in srgb,var(--we-accent) 26%,var(--we-line));
}
.we-grp-card-head{display:flex;align-items:center;gap:6px}
.we-grp-name{font-family:var(--we-serif);font-size:15px;font-weight:700;color:var(--we-ink)}
.we-grp-role{
  font-family:var(--we-mono);font-size:10px;font-weight:700;padding:1px 6px;border-radius:5px;
  background:var(--we-accent-soft);color:var(--we-accent-text);
}
.we-grp-cnt{font-family:var(--we-mono);font-size:11px;color:var(--we-ink3);margin-left:auto}
.we-grp-members{display:flex;flex-wrap:wrap;gap:5px 6px}
.we-mem{
  display:inline-flex;align-items:baseline;gap:4px;padding:3px 7px;border-radius:7px;
  border:1px solid var(--we-line);background:var(--we-elev2);
  font-size:12.5px;line-height:1.35;color:var(--we-ink);
}
.we-mem.is-leader{
  border-color:rgba(196,30,58,.32);background:rgba(196,30,58,.08);
  font-weight:600;color:#B91C1C;
}
.we-mem-lead-tag{
  font-size:10px;font-weight:700;padding:0 4px;border-radius:4px;
  background:rgba(196,30,58,.14);color:#B91C1C;line-height:1.4;
}
@media(prefers-color-scheme:dark){
  :root:not(.light) .we-mem.is-leader{border-color:rgba(244,63,94,.42);background:rgba(244,63,94,.16);color:#FDA4AF}
  :root:not(.light) .we-mem-lead-tag{background:rgba(244,63,94,.24);color:#FECDD3}
}
html.dark .we-mem.is-leader{border-color:rgba(244,63,94,.42);background:rgba(244,63,94,.16);color:#FDA4AF}
html.dark .we-mem-lead-tag{background:rgba(244,63,94,.24);color:#FECDD3}
.we-mem-ch{font-family:var(--we-mono);font-size:10.5px;color:var(--we-ink3);font-weight:500}
.we-mem:not(.is-leader) .we-mem-ch[data-ch]{padding:0 4px;border-radius:4px;font-weight:600}
.we-mem:not(.is-leader) .we-mem-ch[data-ch="pd"]{background:var(--t-pd-soft);color:var(--t-pd-ink)}
.we-mem:not(.is-leader) .we-mem-ch[data-ch="rn"]{background:var(--t-rn-soft);color:var(--t-rn-ink)}
.we-mem:not(.is-leader) .we-mem-ch[data-ch="bo"]{background:var(--t-bo-soft);color:var(--t-bo-ink)}
.we-mem:not(.is-leader) .we-mem-ch[data-ch="mi"]{background:var(--t-mi-soft);color:var(--t-mi-ink)}
.we-mem:not(.is-leader) .we-mem-ch[data-ch="fe"]{background:var(--t-fe-soft);color:var(--t-fe-ink)}
.we-mem.is-leader .we-mem-ch{color:inherit;opacity:.82}
.we-mem.is-hit{
  border-color:var(--we-accent);background:var(--we-accent-soft);
  box-shadow:0 0 0 1px color-mix(in srgb,var(--we-accent) 45%,transparent);
}
.we-grp-empty{padding:22px 12px;text-align:center;font-size:13px;color:var(--we-ink3);margin:0}
@media(max-width:560px){
  .we-grp-grid{grid-template-columns:1fr}
  .we-grp-stat{width:100%;margin-left:0}
}

/* ── 信息证道与小组分享按需折叠区 + 阅读弹层 ── */
.we-study{margin-top:12px}
.we-study .we-sch-dot{background:var(--t-rn)}
.we-study-tabs{
  display:flex;align-items:center;gap:6px;flex-wrap:wrap;
  padding:10px 0 8px;border-bottom:1px solid var(--we-line-soft);
}
.we-study-tab{
  padding:4px 11px;border-radius:999px;border:1px solid var(--we-line);
  background:transparent;color:var(--we-ink2);font:inherit;font-size:12.5px;font-weight:600;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;
}
.we-study-tab:hover{border-color:var(--we-line-strong);color:var(--we-ink)}
.we-study-tab.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-study-grid{
  display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:10px 0 4px;
}
.we-study-card{
  display:flex;flex-direction:column;align-items:flex-start;gap:6px;width:100%;
  padding:12px 14px;border-radius:11px;border:1px solid var(--we-line);border-left:3px solid var(--t-rn);
  background:var(--we-elev);color:var(--we-ink);font:inherit;text-align:left;cursor:pointer;
  transition:background .15s,border-color .15s,transform .12s;
}
.we-study-card.is-group-guide{border-left-color:var(--t-other)}
.we-study-card:hover{border-color:color-mix(in srgb,var(--t-rn) 40%,var(--we-line));background:color-mix(in srgb,var(--t-rn-soft) 36%,var(--we-elev))}
.we-study-card.is-group-guide:hover{border-color:color-mix(in srgb,var(--t-other) 40%,var(--we-line));background:color-mix(in srgb,var(--t-other-soft) 36%,var(--we-elev))}
.we-study-card:active{transform:scale(.99)}
.we-study-card-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap;width:100%}
.we-study-kind{font-family:var(--we-mono);font-size:10.5px;font-weight:700;padding:1px 7px;border-radius:999px}
.we-study-card.is-sermon .we-study-kind{background:var(--t-rn-soft);color:var(--t-rn-ink)}
.we-study-card.is-group-guide .we-study-kind{background:var(--t-other-soft);color:var(--t-other-ink)}
.we-study-meta{font-family:var(--we-mono);font-size:11px;color:var(--we-ink3)}
.we-study-card-title{font-family:var(--we-serif);font-size:15.5px;font-weight:700;line-height:1.38;color:var(--we-ink)}
.we-study-card-it{font-size:11.5px;color:var(--we-ink3);line-height:1.35;margin-top:-2px}
.we-study-excerpt{
  font-size:12.5px;color:var(--we-ink2);line-height:1.5;
  display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;
}
.we-study-card-foot{
  display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;margin-top:auto;padding-top:4px;
  font-family:var(--we-mono);font-size:11.5px;color:var(--we-ink3);
}
.we-study-card.is-sermon .we-study-card-go{color:var(--t-rn-ink);font-weight:600}
.we-study-card.is-group-guide .we-study-card-go{color:var(--t-other-ink);font-weight:600}

.we-modal-bg{
  position:fixed;inset:0;z-index:2147483640;display:flex;align-items:center;justify-content:center;padding:20px;
  background:rgba(12,12,15,.62);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);
  animation:we-gal-in .16s ease;
}
.we-modal{
  width:100%;max-width:660px;max-height:84vh;display:flex;flex-direction:column;
  background:var(--we-elev);color:var(--we-ink);border:1px solid var(--we-line-strong);
  border-radius:16px;box-shadow:0 20px 56px rgba(0,0,0,.36);overflow:hidden;
}
.we-modal-head{
  padding:16px 18px 14px;border-bottom:1px solid var(--we-line);background:var(--we-elev2);
  display:flex;flex-direction:column;gap:8px;flex-shrink:0;
}
.we-modal-head-row{display:flex;align-items:center;gap:8px}
.we-modal-kind{font-family:var(--we-mono);font-size:11px;font-weight:700;padding:2px 9px;border-radius:999px}
.we-modal.is-sermon .we-modal-kind{background:var(--t-rn-soft);color:var(--t-rn-ink)}
.we-modal.is-group-guide .we-modal-kind{background:var(--t-other-soft);color:var(--t-other-ink)}
.we-modal-acts{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
.we-modal-copy{
  border:1px solid var(--we-line-strong);background:var(--we-elev);color:var(--we-ink2);
  border-radius:999px;padding:4px 11px;font:inherit;font-size:12px;font-weight:600;cursor:pointer;
}
.we-modal-copy:hover{color:var(--we-ink);border-color:var(--we-accent)}
.we-modal-close{
  border:1px solid var(--we-line-strong);background:var(--we-sunken);color:var(--we-ink);
  border-radius:999px;width:30px;height:30px;cursor:pointer;font-size:14px;display:grid;place-items:center;
}
.we-modal-title{font-family:var(--we-serif);font-size:21px;font-weight:700;line-height:1.3;margin:0;color:var(--we-ink)}
.we-modal-title-it{font-size:13px;color:var(--we-ink2);line-height:1.4;margin:-2px 0 0}
.we-modal-meta{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.we-modal-pill{
  font-family:var(--we-mono);font-size:11.5px;padding:2px 9px;border-radius:999px;
  border:1px solid var(--we-line);background:var(--we-elev);color:var(--we-ink2);
}
.we-modal-body{
  padding:16px 18px 20px;overflow-y:auto;display:flex;flex-direction:column;gap:14px;
  font-size:14.5px;line-height:1.68;color:var(--we-ink);
}
.we-study-sec{display:flex;flex-direction:column;gap:6px}
.we-study-lbl{font-family:var(--we-mono);font-size:11.5px;font-weight:700;letter-spacing:.06em;color:var(--we-ink3)}
.we-study-box{
  padding:11px 13px;border-radius:10px;background:var(--we-elev2);border:1px solid var(--we-line);
  white-space:pre-line;
}
.we-study-list,.we-study-qs{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px}
.we-study-list li strong{display:block;color:var(--we-ink);margin-bottom:2px}
.we-study-prayer{
  padding:11px 13px;border-radius:10px;border-left:3px solid var(--we-accent);
  background:color-mix(in srgb,var(--we-accent-soft) 55%,var(--we-elev2));
  border-top:1px solid var(--we-line);border-right:1px solid var(--we-line);border-bottom:1px solid var(--we-line);
  white-space:pre-line;
}
.we-study-audio{width:100%;height:40px;border-radius:10px}
.we-study-links{display:flex;flex-wrap:wrap;gap:8px}
.we-study-link{
  display:inline-flex;align-items:center;gap:5px;padding:6px 13px;border-radius:999px;
  border:1px solid var(--we-line-strong);background:var(--we-elev2);color:var(--we-ink);
  text-decoration:none;font-size:13px;font-weight:600;
}
.we-study-link:hover{border-color:var(--we-accent);color:var(--we-accent-text)}
.we-bible-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.we-bible-ctrls{display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap}
.we-bible-lang-grp{
  display:inline-flex;align-items:center;padding:2px;border-radius:999px;
  border:1px solid var(--we-line-strong);background:var(--we-elev);
}
.we-bible-lang-btn{
  padding:2px 8px;border-radius:999px;border:0;background:transparent;color:var(--we-ink2);
  font-family:var(--we-mono);font-size:11px;font-weight:600;cursor:pointer;
  transition:background .15s,color .15s;
}
.we-bible-lang-btn.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg)}
.we-bible-size-btn{
  padding:2px 9px;border-radius:999px;border:1px solid var(--we-line-strong);
  background:var(--we-elev2);color:var(--we-ink2);font:inherit;font-size:11.5px;font-weight:600;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;
}
.we-bible-size-btn:hover{border-color:var(--we-accent);color:var(--we-ink)}
.we-bible-size-btn[aria-pressed="true"]{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-bible-chs{display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin:2px 0 4px}
.we-bible-ch-btn{
  padding:3px 10px;border-radius:999px;border:1px solid var(--we-line);
  background:var(--we-elev2);color:var(--we-ink2);font-family:var(--we-mono);font-size:11.5px;font-weight:600;
  cursor:pointer;transition:background .15s,color .15s,border-color .15s;
}
.we-bible-ch-btn:hover{border-color:var(--t-rn);color:var(--we-ink)}
.we-bible-ch-btn.active{
  background:var(--t-rn-soft);color:var(--t-rn-ink);
  border-color:color-mix(in srgb,var(--t-rn) 45%,transparent);
}
.we-bible-reader{
  background:var(--we-elev2);border:1px solid var(--we-line);border-radius:12px;
  padding:12px 14px;font-family:var(--we-serif);font-size:15px;line-height:1.85;
}
.we-bible-reader.is-large{font-size:18px;line-height:1.92}
.we-bible-ch-head{
  font-family:var(--we-mono);font-size:12px;font-weight:700;color:var(--t-rn-ink);
  margin:14px 0 8px;padding-bottom:4px;border-bottom:1px solid var(--we-line-soft);
  scroll-margin-top:8px;
}
.we-bible-ch-head:first-child{margin-top:0}
.we-bible-reader[data-lang="zh"] .we-ch-it,
.we-bible-reader[data-lang="it"] .we-ch-zh{display:none}
.we-bible-reader[data-lang="bi"] .we-ch-it::before{content:' · ';opacity:.6}
.we-bible-verse{display:flex;align-items:baseline;gap:8px;margin:0 0 9px;color:var(--we-ink)}
.we-bible-verse:last-child{margin-bottom:0}
.we-vnum{
  flex:0 0 auto;min-width:18px;text-align:right;font-family:var(--we-mono);font-size:11.5px;font-weight:700;
  color:var(--we-ink3);user-select:none;
}
.we-vbody{flex:1;min-width:0;display:flex;flex-direction:column;gap:3px}
.we-vit{
  font-family:-apple-system,system-ui,"SF Pro Text",sans-serif;font-size:.9em;line-height:1.62;color:var(--we-ink2);
}
.we-bible-reader[data-lang="zh"] .we-vit{display:none}
.we-bible-reader[data-lang="it"] .we-vtxt{display:none}
.we-bible-reader[data-lang="it"] .we-vit{color:var(--we-ink);font-size:.98em;line-height:1.75}
.we-study-hint{font-size:12px;color:var(--we-ink3);text-align:center;padding:4px 0 0;margin:0}
@media(max-width:640px){
  .we-study-grid{grid-template-columns:1fr}
}
@media(max-width:560px){
  .we-modal-bg{padding:0;align-items:flex-end}
  .we-modal{
    max-width:none;max-height:88dvh;border-radius:16px 16px 0 0;border-bottom:0;
  }
  .we-modal-head{padding:14px 14px 12px}
  .we-modal-title{font-size:18.5px}
  .we-modal-body{padding:14px 14px max(18px,env(safe-area-inset-bottom))}
}

/* ── 场次切换卡片栏（对称网格 · 团队配色 · 两行紧凑排版）── */
.we-sess-tabs{
  display:grid;grid-template-columns:repeat(var(--sess-cols,4),minmax(0,1fr));gap:9px;
  margin-top:12px;padding-bottom:14px;border-bottom:1px solid var(--we-line);
}
.we-sess-tab{
  --tab-accent:var(--we-accent);--tab-soft:var(--we-accent-soft);--tab-ink:var(--we-accent-text);
  position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:4px;
  min-width:0;padding:10px 13px 11px;border-radius:12px;
  border:1px solid var(--we-line);background:var(--we-elev2);
  color:var(--we-ink2);font:inherit;text-align:left;cursor:pointer;
  transition:background .16s ease,border-color .16s ease,color .16s ease,transform .12s ease;
}
.we-sess-tab[data-team="pd"]{--tab-accent:var(--t-pd);--tab-soft:var(--t-pd-soft);--tab-ink:var(--t-pd-ink)}
.we-sess-tab[data-team="rn"]{--tab-accent:var(--t-rn);--tab-soft:var(--t-rn-soft);--tab-ink:var(--t-rn-ink)}
.we-sess-tab[data-team="bo"]{--tab-accent:var(--t-bo);--tab-soft:var(--t-bo-soft);--tab-ink:var(--t-bo-ink)}
.we-sess-tab[data-team="mi"]{--tab-accent:var(--t-mi);--tab-soft:var(--t-mi-soft);--tab-ink:var(--t-mi-ink)}
.we-sess-tab[data-team="fe"]{--tab-accent:var(--t-fe);--tab-soft:var(--t-fe-soft);--tab-ink:var(--t-fe-ink)}
.we-sess-tab:hover{
  background:var(--we-elev);color:var(--we-ink);
  border-color:color-mix(in srgb,var(--tab-accent) 42%,var(--we-line));
}
.we-sess-tab:active{transform:scale(.98)}
.we-sess-tab .t-top{display:flex;align-items:center;gap:6px;width:100%}
.we-sess-tab .t-name{
  font-family:-apple-system,system-ui,"SF Pro Text","PingFang SC","Microsoft YaHei",sans-serif;
  font-size:15px;font-weight:600;line-height:1.25;letter-spacing:.01em;
  font-variant-numeric:lining-nums tabular-nums;color:var(--we-ink);opacity:.84;
}
.we-sess-tab .t-team{
  font-family:var(--we-mono);font-size:10.5px;font-weight:700;letter-spacing:.04em;
  padding:1px 6px;border-radius:5px;line-height:1.4;
  background:rgba(128,128,128,.14);color:var(--we-ink2);margin-left:auto;
}
.team-pd{background:var(--t-pd-soft);color:var(--t-pd-ink)}
.team-rn{background:var(--t-rn-soft);color:var(--t-rn-ink)}
.team-bo{background:var(--t-bo-soft);color:var(--t-bo-ink)}
.team-mi{background:var(--t-mi-soft);color:var(--t-mi-ink)}
.team-fe{background:var(--t-fe-soft);color:var(--t-fe-ink)}
.we-mast-teams .t-team{
  font-family:var(--we-mono);font-size:11px;font-weight:700;letter-spacing:.04em;
  padding:3px 8px;border-radius:999px;line-height:1.35;
}
.we-sess-tab .t-team.team-pd,.we-ord-team.team-pd,.we-mast-teams .t-team.team-pd{background:var(--t-pd-soft);color:var(--t-pd-ink)}
.we-sess-tab .t-team.team-rn,.we-ord-team.team-rn,.we-mast-teams .t-team.team-rn{background:var(--t-rn-soft);color:var(--t-rn-ink)}
.we-sess-tab .t-team.team-bo,.we-ord-team.team-bo,.we-mast-teams .t-team.team-bo{background:var(--t-bo-soft);color:var(--t-bo-ink)}
.we-sess-tab .t-team.team-mi,.we-ord-team.team-mi,.we-mast-teams .t-team.team-mi{background:var(--t-mi-soft);color:var(--t-mi-ink)}
.we-sess-tab .t-team.team-fe,.we-ord-team.team-fe,.we-mast-teams .t-team.team-fe{background:var(--t-fe-soft);color:var(--t-fe-ink)}
.we-sess-tab .t-meta{
  font-family:var(--we-mono);font-size:11.5px;line-height:1.25;color:var(--we-ink3);
  font-variant-numeric:tabular-nums;white-space:nowrap;
}
.we-sess-tab.active{
  background:color-mix(in srgb,var(--tab-soft) 55%,var(--we-elev));
  border-color:var(--tab-accent);
  box-shadow:0 0 0 1px color-mix(in srgb,var(--tab-accent) 36%,transparent);
}
.we-sess-tab.active .t-name{opacity:1;color:var(--we-ink)}
.we-sess-tab.active .t-meta{color:var(--we-ink2)}
.we-sess-tab.active::after{
  content:'';position:absolute;left:12px;right:12px;bottom:-1px;height:2px;
  border-radius:2px;background:var(--tab-accent);
}
@media(max-width:820px){
  .we-sess-tabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}
}
@media(max-width:560px){
  .we-sess-tab{padding:8px 10px 9px}
  .we-sess-tab .t-name{font-size:14px}
  .we-sess-tab .t-meta{font-size:11px}
}

/* ── 无边框工作区与团队配色歌单胶囊 ── */
.we-workspace{
  --ws-accent:var(--we-accent);--ws-soft:var(--we-accent-soft);--ws-ink:var(--we-accent-text);
  padding-top:14px;width:100%;max-width:100%;
}
.we-workspace[data-team="pd"]{--ws-accent:var(--t-pd);--ws-soft:var(--t-pd-soft);--ws-ink:var(--t-pd-ink)}
.we-workspace[data-team="rn"]{--ws-accent:var(--t-rn);--ws-soft:var(--t-rn-soft);--ws-ink:var(--t-rn-ink)}
.we-workspace[data-team="bo"]{--ws-accent:var(--t-bo);--ws-soft:var(--t-bo-soft);--ws-ink:var(--t-bo-ink)}
.we-workspace[data-team="mi"]{--ws-accent:var(--t-mi);--ws-soft:var(--t-mi-soft);--ws-ink:var(--t-mi-ink)}
.we-workspace[data-team="fe"]{--ws-accent:var(--t-fe);--ws-soft:var(--t-fe-soft);--ws-ink:var(--t-fe-ink)}
.we-page p.we-sess-note{
  display:flex;align-items:center;gap:8px;margin:0 0 12px;font-size:13.5px;color:var(--we-ink2);
}
.we-page p.we-sess-note::before{
  content:'';width:8px;height:8px;border-radius:50%;flex:0 0 auto;background:var(--ws-accent);
}
.we-setlist{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:14px}
.we-song-pill{
  display:inline-flex;align-items:center;gap:7px;min-height:38px;padding:7px 14px;border-radius:10px;
  border:1px solid var(--we-line);background:var(--we-elev2);color:var(--we-ink2);
  font:inherit;font-size:14px;font-weight:500;cursor:pointer;transition:all .16s ease;
}
.we-song-pill:hover{color:var(--we-ink);border-color:var(--we-line-strong);background:var(--we-elev)}
.we-song-pill.active{
  background:color-mix(in srgb,var(--ws-soft) 90%,var(--we-elev));
  color:var(--we-ink);border-color:var(--ws-accent);
  box-shadow:0 0 0 1px color-mix(in srgb,var(--ws-accent) 32%,transparent);
  font-weight:600;
}
.we-song-num{font-family:var(--we-mono);font-size:12px;opacity:.7}
.we-song-pill.active .we-song-num{color:var(--ws-ink);opacity:1}
.we-song-key{font-family:var(--we-mono);font-size:11px;padding:1px 6px;border-radius:5px;background:rgba(128,128,128,.16)}
.we-song-pill.active .we-song-key{background:var(--ws-ink);color:var(--ws-key-fg);font-weight:700}
.we-song-copy{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;border-radius:5px;opacity:.6}
.we-song-copy:hover{opacity:1;background:rgba(128,128,128,.22)}

/* ── 歌曲切页容器与轻量方向动画（保持 DOM 常驻、无闪白重构）── */
.we-song-panel{display:none;contain:layout style;width:100%;max-width:100%;overflow-x:clip}
.we-song-panel.is-active{display:block}
.we-song-panel.enter-next{animation:we-slide-next .22s cubic-bezier(.22,1,.36,1) both}
.we-song-panel.enter-prev{animation:we-slide-prev .22s cubic-bezier(.22,1,.36,1) both}
@keyframes we-slide-next{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:none}}
@keyframes we-slide-prev{from{opacity:0;transform:translateX(-16px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.we-song-panel.enter-next,.we-song-panel.enter-prev{animation:none}}

/* ── 吸顶无碰撞编曲顺序条（Apple 磨砂 + Youth 线条风）── */
.we-order-sticky{
  position:sticky;top:0;z-index:40;padding:10px 2px 11px;margin-bottom:14px;
  border-top:1px solid var(--we-line);border-bottom:1px solid var(--we-line);
  background:color-mix(in srgb,var(--cecp-surface,var(--we-bg)) 88%,transparent);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
}
.we-order-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.we-order-head:last-child{margin-bottom:0}
.we-order-title{font-family:var(--we-mono);font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:var(--we-ink3)}
.we-order-empty{font-size:12.5px;color:var(--we-ink3)}
.we-note-pill{
  display:inline-flex;align-items:center;gap:6px;padding:2px 10px;border-radius:999px;
  background:var(--we-accent-soft);color:var(--we-ink);font-size:12px;font-weight:500;
}
.we-note-dot{width:6px;height:6px;border-radius:50%;background:var(--we-accent);flex:0 0 auto}
.we-mark-toggle{
  margin-left:auto;border:1px solid var(--we-line);background:transparent;color:var(--we-ink2);
  font:inherit;font-size:12px;font-weight:600;padding:3px 10px;border-radius:8px;cursor:pointer;transition:all .15s;
}
.we-mark-toggle:hover{color:var(--we-ink);border-color:var(--we-line-strong)}
.we-mark-toggle.on{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}

.we-order-chain{display:flex;align-items:center;flex-wrap:wrap;gap:5px}
.we-ord-pill{
  display:inline-flex;align-items:center;gap:4px;border:1px solid var(--t-bd);background:var(--t-soft);color:var(--t-text);
  font:inherit;font-size:12.5px;font-weight:700;padding:3px 9px;border-radius:7px;cursor:pointer;transition:transform .12s;
}
.we-ord-pill:hover{transform:translateY(-1px)}
.we-ord-arrow{color:var(--we-ink3);font-size:11px;user-select:none}
.we-dyn{font-size:10.5px;font-weight:600;padding:0 5px;border-radius:4px;line-height:1.4}
.we-dyn.dyn-soft{background:rgba(100,116,139,.16);color:#64748b}
.we-dyn.dyn-mid{background:rgba(184,134,59,.16);color:#8f6425}
.we-dyn.dyn-med{background:rgba(217,119,6,.16);color:#b45309}
.we-dyn.dyn-strong{background:rgba(190,18,60,.15);color:#be123c}
.we-dyn.dyn-peak{background:rgba(109,40,217,.15);color:#6d28d9}
@media(prefers-color-scheme:dark){
  :root:not(.light) .we-dyn.dyn-soft{color:#cbd5e1}
  :root:not(.light) .we-dyn.dyn-mid{color:#e5be74}
  :root:not(.light) .we-dyn.dyn-med{color:#fdba74}
  :root:not(.light) .we-dyn.dyn-strong{color:#fda4af}
  :root:not(.light) .we-dyn.dyn-peak{color:#ddd6fe}
}
html.dark .we-dyn.dyn-soft{color:#cbd5e1}
html.dark .we-dyn.dyn-mid{color:#e5be74}
html.dark .we-dyn.dyn-med{color:#fdba74}
html.dark .we-dyn.dyn-strong{color:#fda4af}
html.dark .we-dyn.dyn-peak{color:#ddd6fe}

.we-legend{display:flex;flex-wrap:wrap;gap:6px 14px;margin-top:8px;padding-top:7px;border-top:1px dashed var(--we-line)}
.we-legend-item{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--we-ink2)}
.we-legend-dot{
  display:inline-flex;align-items:center;justify-content:center;padding:1px 7px;border-radius:5px;
  background:var(--t-bg);color:var(--t-fg);font-size:11.5px;font-weight:700;
}
.we-page p.we-order-note{display:flex;align-items:center;gap:6px;margin:6px 0 0;font-size:13px;color:var(--we-ink2)}

/* ── 标段落 + 荧光笔工具条 ── */
.we-mark-bar{
  background:var(--we-elev2);border:1px dashed var(--we-line-strong);border-radius:12px;
  padding:11px 12px;margin-bottom:14px;display:flex;flex-direction:column;gap:8px;
}
.we-mark-row{display:flex;align-items:center;flex-wrap:wrap;gap:6px}
.we-mark-lbl{font-size:12px;font-weight:700;color:var(--we-ink2)}
.we-tool-btn{
  border:1px solid var(--we-line);background:var(--we-elev);color:var(--we-ink2);
  font:inherit;font-size:12px;font-weight:700;padding:4px 10px;border-radius:8px;cursor:pointer;
}
.we-tool-btn.on{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-tag-btn{
  border:1px solid var(--t-bd);background:var(--t-soft);color:var(--t-text);
  font:inherit;font-size:12px;font-weight:700;padding:3px 10px;border-radius:7px;cursor:pointer;
}
.we-tag-btn.on{background:var(--t-bg);color:var(--t-fg);border-color:transparent}
.we-mark-input{
  padding:5px 9px;border-radius:8px;border:1px solid var(--we-line);
  background:var(--we-elev);color:var(--we-ink);font:inherit;font-size:12.5px;
}
.we-mark-input.is-active{border-color:var(--we-accent);box-shadow:0 0 0 2px var(--we-accent-soft)}
.we-mark-input.short{width:112px}
.we-mark-input.order-in{flex:1;min-width:180px}
.we-mark-act{
  border:1px solid var(--we-line);background:var(--we-elev);color:var(--we-ink);
  font:inherit;font-size:12px;font-weight:600;padding:5px 10px;border-radius:8px;cursor:pointer;
}
.we-mark-act.primary{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-page p.we-mark-tip{font-size:12.5px;color:var(--we-ink2);margin:0}

/* ── 极简左右合并播放器 + 音频移调 / 变速练习条 ── */
.we-song-host .ym-pl{display:none!important}

.we-ap-wrap{
  margin:2px 0 12px;border:1px solid var(--we-line);border-radius:12px;
  background:var(--we-elev2);overflow:hidden;
}
.we-ap-main{display:flex;align-items:center;gap:10px;padding:8px 13px;flex-wrap:nowrap}
.we-ap-main.has-shift{background:var(--we-accent-soft)}
.we-pl-left{flex:1;min-width:0;display:flex;align-items:center;gap:7px}
.we-pl-pp{
  flex-shrink:0;width:30px;height:30px;border-radius:999px;border:0;
  background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);
  display:grid;place-items:center;cursor:pointer;transition:transform .12s,opacity .15s;
}
.we-pl-pp:hover{opacity:.88}
.we-pl-pp:active{transform:scale(.92)}
.we-pl-skip{
  flex-shrink:0;border:0;background:transparent;color:var(--we-ink3);
  font-family:var(--we-mono);font-size:11px;font-weight:500;padding:3px 4px;border-radius:5px;cursor:pointer;
}
.we-pl-skip:hover{color:var(--we-ink);background:var(--we-sunken)}
.we-pl-prog-wrap{flex:1;min-width:64px;padding:8px 0;cursor:pointer;touch-action:none}
.we-pl-track{height:4px;border-radius:99px;background:var(--we-line);overflow:hidden}
.we-pl-fill{height:100%;width:0%;background:var(--we-ctrl-bg);border-radius:99px}
.we-ap-main.has-shift .we-pl-fill{background:var(--we-accent)}
.we-pl-time{
  flex-shrink:0;font-family:var(--we-mono);font-size:11px;color:var(--we-ink3);
  font-variant-numeric:tabular-nums;white-space:nowrap;
}
.we-ap-sep{width:1px;height:20px;background:var(--we-line);flex-shrink:0}
.we-pl-right{flex:0 0 auto;display:flex;align-items:center;gap:5px}
.we-ap-status{font-family:var(--we-mono);font-size:11.5px;color:var(--we-ink2);font-weight:500;white-space:nowrap}
.we-ap-main.has-shift .we-ap-status{color:var(--we-accent-text);font-weight:600}
.we-ap-qbtn,.we-ap-spd-pill,.we-ap-toggle,.we-ap-mini-btn,.we-ap-step,.we-ap-preset{
  border:1px solid var(--we-line);background:var(--we-elev);color:var(--we-ink);
  font:inherit;font-size:11.5px;font-weight:600;padding:3px 7px;border-radius:6px;cursor:pointer;
}
.we-ap-spd-pill{font-family:var(--we-mono)}
.we-ap-spd-pill.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-ap-qbtn:hover,.we-ap-spd-pill:hover,.we-ap-toggle:hover,.we-ap-preset:hover{border-color:var(--we-line-strong)}
@media(max-width:620px){
  .we-ap-main{flex-wrap:wrap;gap:6px;padding:7px 10px}
  .we-pl-left{flex:1 1 100%}
  .we-ap-sep{display:none}
  .we-pl-right{flex:1 1 100%;justify-content:flex-end;padding-top:4px;border-top:1px dashed var(--we-line-soft)}
  .we-pl-right .we-ap-status{margin-right:auto}
}
.we-ap-drawer{display:none;padding:8px 11px;border-top:1px solid var(--we-line);flex-direction:column;gap:7px}
.we-ap-drawer.open{display:flex}
.we-ap-row{display:flex;flex-direction:column;gap:6px}
.we-ap-rhead{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--we-ink2)}
.we-ap-rhead strong{color:var(--we-ink);font-family:var(--we-mono)}
.we-ap-mini-btn:first-of-type{margin-left:auto}
.we-ap-bpm{font-family:var(--we-mono);font-size:11.5px;color:var(--we-ink3)}
.we-ap-ctrl{display:flex;align-items:center;gap:8px}
.we-ap-step{width:30px;height:28px;padding:0;display:grid;place-items:center}
.we-ap-range{flex:1;accent-color:var(--we-accent)}
.we-ap-presets{display:flex;flex-wrap:wrap;gap:5px}
.we-ap-preset.active{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-ap-notice{margin:0;font-size:11.5px;color:var(--we-gold);line-height:1.5}

/* ── 简谱暗色开关 + 手写笔记叠加 + 荧光笔 + 标牌 + 扩展歌词卡片 ── */
.we-target-key-banner{
  display:inline-flex;align-items:center;gap:6px;margin:0 0 10px;padding:4px 10px;
  border-radius:8px;background:var(--we-accent-soft);color:var(--we-accent-text);
  font-size:12.5px;font-weight:600;
}
.we-extra-card{
  margin:0 0 14px;padding:12px 14px;border-radius:11px;
  border:1px solid var(--we-line);background:var(--we-elev2);
}
.we-extra-title{
  font-size:12.5px;font-weight:700;letter-spacing:.04em;color:var(--we-accent-text);
  margin:0 0 8px;display:flex;align-items:center;gap:6px;
}
.we-extra-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px 18px}
.we-extra-sec-lbl{
  font-family:var(--we-mono);font-size:11px;font-weight:600;color:var(--we-ink3);
  margin:0 0 4px;
}
.we-extra-lines{margin:0;font-size:13.5px;line-height:1.65;color:var(--we-ink);white-space:pre-line}
.we-score-top-acts{display:inline-flex;align-items:center;gap:6px;margin-left:auto;margin-right:8px}
.we-score-dark-btn{
  border:1px solid var(--we-line);background:transparent;color:var(--we-ink2);
  font:inherit;font-size:11.5px;font-weight:600;padding:2px 8px;border-radius:6px;cursor:pointer;
}
.we-score-dark-btn.on{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);border-color:transparent}
.we-score-stage{position:relative;display:block;width:100%;user-select:none}
.we-score-stage img{
  background:transparent!important;background-color:transparent!important;
  margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;
}
.we-score-stage.is-dark-score img{filter:invert(.92) hue-rotate(180deg) contrast(1.06)}
.we-score-stage .we-notes-overlay{
  position:absolute!important;inset:0!important;width:100%!important;height:100%!important;
  max-width:none!important;max-height:none!important;object-fit:fill;
  background:transparent!important;background-color:transparent!important;
  border-radius:0!important;margin:0!important;padding:0!important;border:0!important;
  pointer-events:none!important;z-index:4;box-shadow:none!important;
  transition:opacity .15s ease;
}
.we-score-stage.is-notes-hidden .we-notes-overlay{opacity:0;visibility:hidden}
.we-img-note-layer{position:absolute;inset:0;pointer-events:none;z-index:4;transition:opacity .15s ease}
.we-score-stage.is-notes-hidden .we-img-note-layer{opacity:0;visibility:hidden}
.we-img-note-row{
  position:absolute;left:3%;right:3%;transform:translateY(-50%);
  display:flex;align-items:center;flex-wrap:nowrap;gap:4px;pointer-events:none;
}
.we-img-note-row.align-mid{justify-content:center}
.we-img-note-row.align-end{justify-content:flex-end}
.we-img-note-row.align-between{justify-content:space-between}
.we-img-note-chip{
  display:inline-flex;align-items:center;max-width:94%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  padding:1px 6px;border-radius:4px;
  font-family:"PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif;
  font-size:10.5px;font-weight:700;line-height:1.25;letter-spacing:0;
  color:#C41E3A;background:rgba(255,255,255,.92);border:1px solid rgba(196,30,58,.32);
  box-shadow:0 1px 3px rgba(0,0,0,.08);
}
.we-img-note-chip.tone-cobalt{color:#1D5FD6;background:rgba(244,248,255,.94);border-color:rgba(29,95,214,.32)}
.we-img-note-chip.tone-emerald{color:#157A4B;background:rgba(242,252,247,.94);border-color:rgba(21,122,75,.34)}
.we-score-stage.is-dark-score .we-img-note-chip{
  color:#ff7b8e;background:rgba(28,28,32,.90);border-color:rgba(255,123,142,.40);
}
.we-score-stage.is-dark-score .we-img-note-chip.tone-cobalt{
  color:#7cb3ff;background:rgba(22,30,44,.92);border-color:rgba(124,179,255,.40);
}
.we-score-stage.is-dark-score .we-img-note-chip.tone-emerald{
  color:#5de2a5;background:rgba(18,34,27,.92);border-color:rgba(93,226,165,.40);
}
.we-score-stage.is-marking{outline:1.5px dashed var(--we-line-strong);outline-offset:2px}
.we-score-stage.is-marking.tool-marker img{cursor:crosshair!important}
.we-score-stage.is-marking.tool-hl img{cursor:text!important}

.we-hl-layer{position:absolute;inset:0;pointer-events:none;z-index:3}
.we-hl-band{
  position:absolute;
  background:linear-gradient(102deg,transparent 0%,var(--t-hl) 2%,var(--t-hl) 97%,transparent 100%);
  mix-blend-mode:multiply;border-radius:6px 3px 5px 3px;
  box-shadow:inset 0 -2px 0 color-mix(in srgb,var(--t-bg) 22%,transparent);
  pointer-events:none;transition:transform .16s ease;
}
.we-score-stage.is-dark-score .we-hl-band{
  background:linear-gradient(102deg,transparent 0%,var(--t-hl-dark) 2%,var(--t-hl-dark) 97%,transparent 100%);
  mix-blend-mode:screen;
}
.we-score-stage.is-marking .we-hl-band{pointer-events:auto;cursor:pointer}
.we-hl-band.pulse{animation:we-hl-pulse .75s ease}
@keyframes we-hl-pulse{0%,100%{transform:scale(1)}40%{transform:scale(1.06)}}
.we-hl-draft{
  position:absolute;background:var(--t-hl);border:1.5px dashed var(--t-bg);
  border-radius:4px;pointer-events:none;z-index:4;
}

.we-marker-layer{position:absolute;inset:0;pointer-events:none;z-index:5}
.we-marker{
  --we-mk-tx:-15%;
  position:absolute;transform:translate(var(--we-mk-tx),-50%);pointer-events:auto;
  display:inline-flex;align-items:center;gap:4px;padding:1.5px 6px;border-radius:5px;
  background:var(--t-bg);color:var(--t-fg);font-size:10.5px;font-weight:800;line-height:1.2;white-space:nowrap;
  box-shadow:0 2px 8px rgba(0,0,0,.24),0 0 0 1.5px rgba(255,255,255,.9);
  border:none;cursor:pointer;user-select:none;transition:transform .15s ease;
}
.we-marker.is-right,.we-marker.is-left,.we-marker.is-above{--we-mk-tx:0%}
.we-marker:hover{transform:translate(var(--we-mk-tx),-50%) scale(1.08)}
.we-score-stage.is-marking .we-marker::after{content:' ×';font-size:.9em;opacity:.85}
.we-marker.pulse{animation:we-pulse .75s ease}
@keyframes we-pulse{
  0%,100%{transform:translate(var(--we-mk-tx, -15%),-50%) scale(1)}
  40%{transform:translate(var(--we-mk-tx, -15%),-50%) scale(1.3);box-shadow:0 0 0 5px var(--t-soft),0 0 0 2px #fff}
}
@media(max-width:640px){
  .we-marker{
    font-size:7px;padding:1px 3px;border-radius:3px;line-height:1.15;
    box-shadow:0 1px 4px rgba(0,0,0,.22),0 0 0 1px rgba(255,255,255,.88);
  }
  .we-img-note-chip{
    font-size:7.5px;padding:0.5px 3.5px;border-radius:3px;line-height:1.18;
  }
}
@supports(font-size:1cqw){
  .sw-score .we-score-stage{container-type:inline-size}
  .sw-score .we-score-stage .we-marker{
    font-size:clamp(6px,1.32cqw,10.5px);
    padding:clamp(1px,.18cqw,2px) clamp(2.5px,.52cqw,6px);
    border-radius:clamp(2.5px,.42cqw,5px);
    line-height:1.15;
    box-shadow:0 1px 4px rgba(0,0,0,.22),0 0 0 1px rgba(255,255,255,.88);
  }
  .sw-score .we-score-stage .we-img-note-chip{
    font-size:clamp(5.5px,1.18cqw,10.5px);
    padding:clamp(.5px,.15cqw,2px) clamp(2.5px,.5cqw,6px);
    border-radius:clamp(2.5px,.35cqw,4px);
    line-height:1.2;
  }
}

/* ── 移调谱行首标牌 + 起唱歌词荧光笔 ── */
.we-line-badge-row{display:flex;align-items:center;gap:4px;margin:2px 0 3px}
.we-line-badge-row.has-sec-label,.we-trans-note-row.has-sec-label{margin-bottom:18px}
.we-line-badge{
  display:inline-flex;align-items:center;padding:1px 6px;border-radius:5px;
  background:var(--t-bg);color:var(--t-fg);font-size:10px;font-weight:800;line-height:1.4;
}
.we-trans-hl{
  position:absolute;pointer-events:none;z-index:1;
  background:linear-gradient(102deg,transparent 0%,var(--t-hl) 2%,var(--t-hl) 97%,transparent 100%);
  mix-blend-mode:multiply;border-radius:6px 3px 5px 3px;
  box-shadow:inset 0 -2px 0 color-mix(in srgb,var(--t-bg) 22%,transparent);
}
.we-trans-note-row{
  display:flex;align-items:center;flex-wrap:wrap;gap:4px 8px;
  margin:0 0 3px;line-height:1.15;width:100%;box-sizing:border-box;
}
.we-trans-note-row.align-mid{justify-content:center}
.we-trans-note-row.align-end{justify-content:flex-end}
.we-trans-note-row.align-between{justify-content:space-between}
.we-trans-note-chip{
  display:inline-flex;align-items:center;padding:1px 6px;border-radius:4px;
  font-family:"PingFang SC","Noto Sans SC","Helvetica Neue",sans-serif;
  font-size:11px;font-weight:700;letter-spacing:0;
  color:#C41E3A;background:rgba(196,30,58,.08);border:1px solid rgba(196,30,58,.24);
  white-space:nowrap;
}
.we-trans-note-chip.tone-cobalt{color:#1D5FD6;background:rgba(29,95,214,.08);border-color:rgba(29,95,214,.25)}
.we-trans-note-chip.tone-emerald{color:#157A4B;background:rgba(21,122,75,.09);border-color:rgba(21,122,75,.25)}
.sw-lb.is-notes-hidden .we-trans-note-row{display:none!important}

/* ── 暂缺歌曲提示 ── */
.we-pending-card{
  border-top:1px solid var(--we-line);border-bottom:1px solid var(--we-line);
  padding:24px 12px;text-align:center;
}
.we-page h3.we-pending-title{font-family:var(--we-serif);font-size:21px;font-weight:400;margin:0 0 6px}
.we-page p.we-pending-meta{font-family:var(--we-mono);font-size:12.5px;color:var(--we-ink2);margin:0 0 12px}
.we-pending-note{
  display:inline-block;padding:6px 12px;border-radius:8px;background:var(--we-gold-soft);
  color:var(--we-gold);font-size:13px;font-weight:600;
}

/* ── 底部轻量切歌 / 专注浮条 ── */
.we-dock{
  position:fixed;left:50%;bottom:max(14px,env(safe-area-inset-bottom));transform:translateX(-50%);
  z-index:50;display:inline-flex;align-items:center;gap:6px;padding:5px 8px;border-radius:999px;
  background:color-mix(in srgb,var(--we-elev) 86%,transparent);
  border:1px solid var(--we-line-strong);box-shadow:0 8px 28px rgba(0,0,0,.18);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  max-width:calc(100vw - 24px);
}
.we-dock-btn{
  border:0;background:transparent;color:var(--we-ink);font:inherit;font-size:13px;font-weight:600;
  padding:5px 10px;border-radius:999px;cursor:pointer;white-space:nowrap;transition:background .15s;
}
.we-dock-btn:hover:not(:disabled){background:var(--we-mint-soft)}
.we-dock-btn:disabled{opacity:.35;cursor:default}
.we-dock-btn.focus-on{background:var(--we-ctrl-bg);color:var(--we-ctrl-fg)}
.we-dock-cur{
  font-size:12.5px;color:var(--we-ink2);max-width:150px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;
  padding:0 4px;
}
.we-dock-sep{width:1px;height:14px;background:var(--we-line)}

/* ── 相册式全屏滑动看谱画廊（支持手指/鼠标左右顺滑切歌 + 缩放）── */
.we-gal{
  position:fixed;inset:0;z-index:2147483645;background:var(--we-bg);color:var(--we-ink);
  display:flex;flex-direction:column;touch-action:none;user-select:none;
  animation:we-gal-in .2s ease;
}
@keyframes we-gal-in{from{opacity:0}to{opacity:1}}
.we-gal-top{
  display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:10px 14px;
  border-bottom:1px solid var(--we-line);background:var(--we-elev);flex-shrink:0;
}
.we-gal-count{font-family:var(--we-mono);font-size:12px;color:var(--we-ink3)}
.we-gal-title{font-family:var(--we-serif);font-size:16px;color:var(--we-ink);margin-right:4px}
.we-gal-order{display:flex;align-items:center;flex-wrap:wrap;gap:4px;flex:1;min-width:0}
.we-gal-order .we-ord-pill{font-size:11.5px;padding:2px 7px;cursor:default}
.we-gal-acts{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
.we-gal-close{
  border:1px solid var(--we-line);background:var(--we-sunken);color:var(--we-ink);
  border-radius:999px;width:30px;height:30px;cursor:pointer;font-size:14px;display:grid;place-items:center;
}
.we-gal-viewport{position:relative;flex:1;min-height:0;overflow:hidden;touch-action:none}
.we-gal-track{display:flex;width:100%;height:100%;will-change:transform}
.we-gal-slide{
  flex:0 0 100%;width:100%;height:100%;display:flex;align-items:center;justify-content:center;
  overflow:hidden;padding:10px 12px;
}
.we-gal-zoom{
  position:relative;display:inline-flex;align-items:center;justify-content:center;
  max-width:100%;max-height:100%;transform-origin:center center;will-change:transform;
}
.we-gal-zoom .we-score-stage{width:auto;max-width:100%;display:inline-block}
.we-gal-zoom .we-score-stage img{
  display:block;width:auto;height:auto;max-width:100%;max-height:calc(100dvh - 148px);
  background:transparent!important;background-color:transparent!important;margin:0!important;padding:0!important;border:0!important;
  border-radius:6px;box-shadow:0 10px 36px rgba(0,0,0,.18);pointer-events:none;
}
.we-gal-zoom .we-score-stage .we-notes-overlay{
  border-radius:0!important;box-shadow:none!important;
}
.we-gal-arrow{
  position:absolute;top:50%;transform:translateY(-50%);z-index:8;
  width:38px;height:52px;border-radius:12px;border:1px solid var(--we-line);
  background:color-mix(in srgb,var(--we-elev) 82%,transparent);color:var(--we-ink);
  font-size:24px;cursor:pointer;display:grid;place-items:center;
  backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);transition:opacity .15s;
}
.we-gal-arrow.prev{left:10px}.we-gal-arrow.next{right:10px}
.we-gal-arrow.hidden{opacity:0;pointer-events:none}
@media(max-width:640px){.we-gal-arrow{width:30px;height:44px;font-size:20px}}
.we-gal-foot{
  display:flex;align-items:center;justify-content:center;gap:12px;padding:8px 14px;
  border-top:1px solid var(--we-line);background:var(--we-elev);flex-shrink:0;
}
.we-gal-dots{display:inline-flex;align-items:center;gap:6px}
.we-gal-dot{
  width:7px;height:7px;border-radius:999px;border:0;padding:0;
  background:var(--we-ink3);opacity:.35;cursor:pointer;transition:all .2s ease;
}
.we-gal-dot.active{width:20px;background:var(--we-accent);opacity:1}
.we-gal-hint{font-size:11.5px;color:var(--we-ink3)}

/* ── 加载 / 提示 / Toast ── */
.we-loading,.we-error{text-align:center;padding:48px 16px;color:var(--we-ink2)}
.we-error{color:#ef4444}
.we-loading .big,.we-error .big{font-size:22px;margin-bottom:8px;letter-spacing:.12em}
.we-toast{
  position:fixed;left:50%;bottom:66px;transform:translateX(-50%) translateY(14px);
  background:var(--we-ctrl-bg);color:var(--we-ctrl-fg);padding:8px 15px;border-radius:999px;
  font-size:12.5px;font-weight:600;opacity:0;pointer-events:none;z-index:2147483647;
  transition:opacity .2s ease,transform .2s ease;box-shadow:0 8px 24px rgba(0,0,0,.22);
}
.we-toast.show{opacity:1;transform:translateX(-50%) translateY(0)}
`;
    document.head.appendChild(style);
  }

  function extractSessionTeam(sess) {
    if (!sess) return '';
    if (sess.team) return String(sess.team).trim().toUpperCase();
    var rawLabel = String(sess.label || sess.id || '').trim();
    var mTeam = rawLabel.match(/^(.*?)\s+([A-Z]{2,4})$/);
    return mTeam ? mTeam[2] : '';
  }

  function teamColorClass(code) {
    var tLow = String(code || '').trim().toLowerCase();
    return (tLow === 'pd' || tLow === 'rn' || tLow === 'bo' || tLow === 'mi' || tLow === 'fe') ? (' team-' + tLow) : '';
  }

  /* ══════════════ 页头 Masthead（框架感编辑风）══════════════ */
  function buildMasthead() {
    var mast = el('header', { class: 'we-mast' });
    if (W.church || W.statusBadge) {
      var top = div('we-mast-top');
      if (W.church) {
        top.appendChild(el('p', { class: 'we-eyebrow' }, [
          el('span', { class: 'we-eyebrow-dot' }),
          document.createTextNode(W.church)
        ]));
      }
      if (W.statusBadge) {
        top.appendChild(el('span', { class: 'we-mast-badge', text: W.statusBadge }));
      }
      mast.appendChild(top);
    }
    mast.appendChild(el('h1', { class: 'we-mast-title', text: W.title || '营会敬拜' }));
    if (W.subtitle) mast.appendChild(el('p', { class: 'we-mast-sub', text: W.subtitle }));

    var mastIt = [W.titleIt, W.subtitleIt].filter(hasNonEmptyStr).join(' · ');
    if (mastIt) mast.appendChild(el('p', { class: 'we-mast-it', text: mastIt }));

    var sessions = W.sessions || [];
    var totalSongs = sessions.reduce(function (sum, s) { return sum + ((s.songs || []).length); }, 0);
    var metaWrap = div('we-mast-meta');
    var dateTxt = [W.date, W.dateIt].filter(hasNonEmptyStr).join(' · ');
    if (dateTxt) metaWrap.appendChild(el('span', { class: 'we-mast-pill', text: dateTxt }));
    if (sessions.length) metaWrap.appendChild(el('span', { class: 'we-mast-pill', text: sessions.length + ' 场敬拜 · ' + totalSongs + ' 首诗歌' }));

    var teamsSeen = {};
    var uniqueTeams = [];
    sessions.forEach(function (s) {
      var code = extractSessionTeam(s);
      if (code && !teamsSeen[code]) {
        teamsSeen[code] = true;
        uniqueTeams.push(code);
      }
    });
    if (uniqueTeams.length) {
      var teamsBox = div('we-mast-teams');
      uniqueTeams.forEach(function (code) {
        teamsBox.appendChild(el('span', { class: 't-team' + teamColorClass(code), text: code }));
      });
      metaWrap.appendChild(teamsBox);
    }
    if (metaWrap.childNodes.length) mast.appendChild(metaWrap);

    if (Array.isArray(W.team) && W.team.length) {
      var teamRow = div('we-team-row');
      W.team.forEach(function (member) {
        var txt = typeof member === 'string' ? member : ([member.role, member.name].filter(Boolean).join(' · '));
        if (txt) teamRow.appendChild(el('span', { class: 'we-team-chip', text: txt }));
      });
      if (teamRow.childNodes.length) mast.appendChild(teamRow);
    }

    return mast;
  }

  function hasNonEmptyStr(v) {
    return typeof v === 'string' && v.trim().length > 0;
  }

  function hasNonEmptyList(arr) {
    if (!Array.isArray(arr)) return false;
    return arr.some(function (x) {
      if (typeof x === 'string') return x.trim().length > 0;
      if (x && typeof x === 'object') {
        return hasNonEmptyStr(x.title) || hasNonEmptyStr(x.heading) || hasNonEmptyStr(x.text) || hasNonEmptyStr(x.label) || hasNonEmptyStr(x.url);
      }
      return false;
    });
  }

  function hasPassages(item) {
    if (!item || !Array.isArray(item.passages)) return false;
    return item.passages.some(function (p) {
      return p && Array.isArray(p.verses) && p.verses.length > 0;
    });
  }

  function hasItalianVerses(item) {
    if (!item || !Array.isArray(item.passages)) return false;
    return item.passages.some(function (p) {
      return p && Array.isArray(p.verses) && p.verses.some(function (vs) {
        return vs && hasNonEmptyStr(vs.it);
      });
    });
  }

  function countPassagesVerses(item) {
    if (!item || !Array.isArray(item.passages)) return 0;
    return item.passages.reduce(function (sum, p) {
      return sum + (p && Array.isArray(p.verses) ? p.verses.length : 0);
    }, 0);
  }

  function hasSermonNotes(s) {
    if (!s || typeof s !== 'object') return false;
    return hasNonEmptyStr(s.speaker) ||
      hasNonEmptyStr(s.summary) ||
      hasNonEmptyStr(s.audioUrl) ||
      hasNonEmptyStr(s.slidesUrl) ||
      hasNonEmptyList(s.outline) ||
      hasNonEmptyList(s.questions) ||
      hasNonEmptyList(s.links);
  }

  function hasSermonContent(s) {
    return hasSermonNotes(s) || hasPassages(s);
  }

  function hasGroupGuideContent(g) {
    if (!g || typeof g !== 'object') return false;
    return hasNonEmptyStr(g.scripture) ||
      hasNonEmptyStr(g.intro) ||
      hasNonEmptyStr(g.prayer) ||
      hasNonEmptyList(g.questions) ||
      hasNonEmptyList(g.links) ||
      hasPassages(g);
  }

  function findStudyItem(list, id) {
    if (!Array.isArray(list) || !id) return null;
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) return list[i];
    }
    return null;
  }

  function isSafeStudyUrl(u) {
    return typeof u === 'string' && /^(https?:\/\/|\/|\.\/)/i.test(u.trim());
  }

  function formatStudyCopyText(kind, item, lang) {
    var mode = lang || (hasItalianVerses(item) ? 'bi' : 'zh');
    var lines = [];
    var titleLine = [item.title, item.titleIt].filter(hasNonEmptyStr).join(' / ');
    var header = '[' + (kind === 'sermon' ? '信息证道' : '小组分享') + '] ' + titleLine;
    lines.push(header.trim());
    var meta = [
      [item.day, item.time].filter(hasNonEmptyStr).join(' '),
      hasNonEmptyStr(item.scripture) ? ('经文：' + [item.scripture, item.scriptureIt].filter(hasNonEmptyStr).join(' · ')) : '',
      hasNonEmptyStr(item.speaker) ? ('讲员：' + item.speaker.trim()) : ''
    ].filter(Boolean);
    if (meta.length) lines.push(meta.join(' · '));
    var bodyNote = kind === 'sermon' ? item.summary : item.intro;
    if (hasNonEmptyStr(bodyNote)) {
      lines.push('');
      lines.push((kind === 'sermon' ? '【信息概要】' : '【分享引言】') + '\n' + bodyNote.trim());
    }
    if (hasNonEmptyList(item.outline)) {
      lines.push('');
      lines.push('【信息大纲】');
      item.outline.forEach(function (pt, idx) {
        if (typeof pt === 'string' && pt.trim()) lines.push((idx + 1) + '. ' + pt.trim());
        else if (pt && typeof pt === 'object') {
          var t = (pt.title || pt.heading || '').trim();
          var d = (pt.text || '').trim();
          if (t || d) lines.push((idx + 1) + '. ' + [t, d].filter(Boolean).join(' — '));
        }
      });
    }
    if (hasNonEmptyList(item.questions)) {
      lines.push('');
      lines.push('【思考与讨论】');
      item.questions.forEach(function (q, idx) {
        if (typeof q === 'string' && q.trim()) lines.push((idx + 1) + '. ' + q.trim());
        else if (q && typeof q === 'object' && hasNonEmptyStr(q.text)) lines.push((idx + 1) + '. ' + q.text.trim());
      });
    }
    if (hasNonEmptyStr(item.prayer)) {
      lines.push('');
      lines.push('【回应祷告】\n' + item.prayer.trim());
    }
    if (hasPassages(item)) {
      lines.push('');
      lines.push(mode === 'it' ? '【Bibbia · Nuova Riveduta 2006】' : (mode === 'bi' ? '【和合本 / NR06 经文】' : '【和合本经文】'));
      item.passages.forEach(function (p) {
        if (!p || !Array.isArray(p.verses) || !p.verses.length) return;
        var pHead = mode === 'it' ? (p.refIt || p.ref) : (mode === 'bi' ? [p.ref, p.refIt].filter(hasNonEmptyStr).join(' · ') : p.ref);
        if (pHead) lines.push(pHead);
        p.verses.forEach(function (vs) {
          if (!vs) return;
          if (mode === 'it') {
            if (hasNonEmptyStr(vs.it)) lines.push(vs.v + ' ' + vs.it.trim());
            else if (hasNonEmptyStr(vs.t)) lines.push(vs.v + ' ' + vs.t.trim());
          } else if (mode === 'zh') {
            if (hasNonEmptyStr(vs.t)) lines.push(vs.v + ' ' + vs.t.trim());
          } else {
            if (hasNonEmptyStr(vs.t)) lines.push(vs.v + ' ' + vs.t.trim());
            if (hasNonEmptyStr(vs.it)) lines.push(vs.it.trim());
          }
        });
        lines.push('');
      });
    }
    return lines.join('\n').trim();
  }

  function openStudyModal(kind, item) {
    if (!item) return;
    var existing = document.body.querySelector('.we-modal-bg');
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);

    var canBi = hasItalianVerses(item);
    var curLang = 'zh';
    if (canBi) {
      curLang = 'bi';
      try {
        var savedLang = localStorage.getItem('we-bible-lang');
        if (savedLang === 'zh' || savedLang === 'bi' || savedLang === 'it') curLang = savedLang;
      } catch (_) {}
    }

    var bg = el('div', { class: 'we-modal-bg', role: 'dialog', 'aria-modal': 'true' });
    var card = el('div', { class: 'we-modal ' + (kind === 'sermon' ? 'is-sermon' : 'is-group-guide') });

    var head = div('we-modal-head');
    var headRow = div('we-modal-head-row');
    headRow.appendChild(el('span', { class: 'we-modal-kind', text: kind === 'sermon' ? '信息证道 · Messaggio' : '小组分享 · Gruppo' }));
    var acts = div('we-modal-acts');
    var copyBtn = el('button', { class: 'we-modal-copy', type: 'button', text: '复制 · Copia' });
    var closeBtn = el('button', { class: 'we-modal-close', type: 'button', 'aria-label': '关闭', text: '✕' });
    acts.appendChild(copyBtn);
    acts.appendChild(closeBtn);
    headRow.appendChild(acts);
    head.appendChild(headRow);
    head.appendChild(el('h2', { class: 'we-modal-title', text: item.title || '' }));
    if (hasNonEmptyStr(item.titleIt)) {
      head.appendChild(el('p', { class: 'we-modal-title-it', text: item.titleIt.trim() }));
    }

    var metaWrap = div('we-modal-meta');
    var whenTxt = [item.day, item.time].filter(hasNonEmptyStr).join(' · ');
    if (whenTxt) metaWrap.appendChild(el('span', { class: 'we-modal-pill', text: whenTxt }));
    var scPill = [item.scripture, item.scriptureIt].filter(hasNonEmptyStr).join(' · ');
    if (scPill) metaWrap.appendChild(el('span', { class: 'we-modal-pill', text: scPill }));
    if (hasNonEmptyStr(item.speaker)) metaWrap.appendChild(el('span', { class: 'we-modal-pill', text: '讲员：' + item.speaker.trim() }));
    if (metaWrap.childNodes.length) head.appendChild(metaWrap);

    var body = div('we-modal-body');
    var bodyNote = kind === 'sermon' ? item.summary : item.intro;
    if (hasNonEmptyStr(bodyNote)) {
      var sSec = div('we-study-sec');
      sSec.appendChild(el('div', { class: 'we-study-lbl', text: kind === 'sermon' ? '信息概要' : '分享引言' }));
      sSec.appendChild(el('div', { class: 'we-study-box', text: bodyNote.trim() }));
      body.appendChild(sSec);
    }

    if (hasNonEmptyList(item.outline)) {
      var oSec = div('we-study-sec');
      oSec.appendChild(el('div', { class: 'we-study-lbl', text: '信息大纲' }));
      var ol = el('ol', { class: 'we-study-list' });
      item.outline.forEach(function (pt) {
        if (typeof pt === 'string' && pt.trim()) {
          ol.appendChild(el('li', { text: pt.trim() }));
        } else if (pt && typeof pt === 'object') {
          var t = (pt.title || pt.heading || '').trim();
          var d = (pt.text || '').trim();
          if (t || d) {
            var li = el('li');
            if (t) li.appendChild(el('strong', { text: t }));
            if (d) li.appendChild(document.createTextNode(d));
            ol.appendChild(li);
          }
        }
      });
      if (ol.childNodes.length) {
        oSec.appendChild(ol);
        body.appendChild(oSec);
      }
    }

    if (hasNonEmptyList(item.questions)) {
      var qSec = div('we-study-sec');
      qSec.appendChild(el('div', { class: 'we-study-lbl', text: kind === 'sermon' ? '思考与回应问题' : '小组讨论题' }));
      var qOl = el('ol', { class: 'we-study-qs' });
      item.questions.forEach(function (q) {
        var qTxt = typeof q === 'string' ? q.trim() : (q && typeof q === 'object' && hasNonEmptyStr(q.text) ? q.text.trim() : '');
        if (qTxt) qOl.appendChild(el('li', { text: qTxt }));
      });
      if (qOl.childNodes.length) {
        qSec.appendChild(qOl);
        body.appendChild(qSec);
      }
    }

    if (hasNonEmptyStr(item.prayer)) {
      var pSec = div('we-study-sec');
      pSec.appendChild(el('div', { class: 'we-study-lbl', text: '回应祷告' }));
      pSec.appendChild(el('div', { class: 'we-study-prayer', text: item.prayer.trim() }));
      body.appendChild(pSec);
    }

    if (isSafeStudyUrl(item.audioUrl)) {
      var aSec = div('we-study-sec');
      aSec.appendChild(el('div', { class: 'we-study-lbl', text: '信息录音' }));
      aSec.appendChild(el('audio', { class: 'we-study-audio', controls: '', preload: 'none', src: item.audioUrl.trim() }));
      body.appendChild(aSec);
    }

    var linkItems = [];
    if (isSafeStudyUrl(item.slidesUrl)) {
      linkItems.push({ label: '查看讲义 / PPT ↗', url: item.slidesUrl.trim() });
    }
    if (Array.isArray(item.links)) {
      item.links.forEach(function (lk) {
        if (lk && isSafeStudyUrl(lk.url)) {
          linkItems.push({ label: (lk.label || lk.title || '相关资料').trim() + ' ↗', url: lk.url.trim() });
        }
      });
    }
    if (linkItems.length) {
      var lSec = div('we-study-sec');
      lSec.appendChild(el('div', { class: 'we-study-lbl', text: '附加资料' }));
      var lBox = div('we-study-links');
      linkItems.forEach(function (lk) {
        lBox.appendChild(el('a', {
          class: 'we-study-link',
          href: lk.url,
          target: '_blank',
          rel: 'noopener noreferrer',
          text: lk.label
        }));
      });
      lSec.appendChild(lBox);
      body.appendChild(lSec);
    }

    if (hasPassages(item)) {
      var totalV = countPassagesVerses(item);
      var bSec = div('we-study-sec');
      var bHead = div('we-bible-head');
      var bLblText = canBi
        ? ('经文全文 · Bibbia（' + totalV + ' 节）')
        : ('经文全文（和合本 · 共 ' + totalV + ' 节）');
      bHead.appendChild(el('div', { class: 'we-study-lbl', text: bLblText }));

      var ctrls = div('we-bible-ctrls');
      var langBtns = [];
      var chBtnRefs = [];
      var reader = div('we-bible-reader');
      reader.setAttribute('data-lang', curLang);

      function applyLangUI() {
        reader.setAttribute('data-lang', curLang);
        langBtns.forEach(function (entry) {
          entry.btn.classList.toggle('active', entry.id === curLang);
        });
        chBtnRefs.forEach(function (refObj) {
          refObj.btn.textContent = curLang === 'it' ? refObj.it : refObj.zh;
        });
      }

      if (canBi) {
        var langGrp = div('we-bible-lang-grp');
        [
          { id: 'zh', label: '中' },
          { id: 'bi', label: '双语' },
          { id: 'it', label: 'IT' }
        ].forEach(function (opt) {
          var lb = el('button', {
            class: 'we-bible-lang-btn' + (opt.id === curLang ? ' active' : ''),
            type: 'button',
            text: opt.label
          });
          lb.addEventListener('click', function () {
            curLang = opt.id;
            try { localStorage.setItem('we-bible-lang', curLang); } catch (_) {}
            applyLangUI();
          });
          langBtns.push({ id: opt.id, btn: lb });
          langGrp.appendChild(lb);
        });
        ctrls.appendChild(langGrp);
      }

      var sizeBtn = el('button', { class: 'we-bible-size-btn', type: 'button', 'aria-pressed': 'false', text: '大字' });
      ctrls.appendChild(sizeBtn);
      bHead.appendChild(ctrls);
      bSec.appendChild(bHead);

      var chBar = item.passages.length > 1 ? div('we-bible-chs') : null;

      sizeBtn.addEventListener('click', function () {
        var on = reader.classList.toggle('is-large');
        sizeBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      });

      item.passages.forEach(function (p, pi) {
        if (!p || !Array.isArray(p.verses) || !p.verses.length) return;
        var hEl = div('we-bible-ch-head');
        hEl.appendChild(el('span', { class: 'we-ch-zh', text: p.ref || p.short || ('段落 ' + (pi + 1)) }));
        if (hasNonEmptyStr(p.refIt) || hasNonEmptyStr(p.shortIt)) {
          hEl.appendChild(el('span', { class: 'we-ch-it', text: (p.refIt || p.shortIt).trim() }));
        }
        reader.appendChild(hEl);

        if (chBar) {
          var zhCh = p.short || p.ref || ('第' + (pi + 1) + '段');
          var itCh = p.shortIt || p.refIt || zhCh;
          var cBtn = el('button', {
            class: 'we-bible-ch-btn' + (pi === 0 ? ' active' : ''),
            type: 'button',
            text: curLang === 'it' ? itCh : zhCh
          });
          cBtn.addEventListener('click', function () {
            chBtnRefs.forEach(function (r, bi) { r.btn.classList.toggle('active', bi === pi); });
            hEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          chBtnRefs.push({ btn: cBtn, zh: zhCh, it: itCh });
          chBar.appendChild(cBtn);
        }

        p.verses.forEach(function (vs) {
          if (!vs || !hasNonEmptyStr(vs.t)) return;
          var vRow = el('p', { class: 'we-bible-verse' });
          vRow.appendChild(el('span', { class: 'we-vnum', text: String(vs.v) }));
          var vBody = el('span', { class: 'we-vbody' });
          vBody.appendChild(el('span', { class: 'we-vtxt', text: vs.t.trim() }));
          if (hasNonEmptyStr(vs.it)) {
            vBody.appendChild(el('span', { class: 'we-vit', text: vs.it.trim() }));
          }
          vRow.appendChild(vBody);
          reader.appendChild(vRow);
        });
      });

      if (chBar) bSec.appendChild(chBar);
      bSec.appendChild(reader);
      body.appendChild(bSec);
    }

    if (kind === 'sermon' && !hasSermonNotes(item)) {
      body.appendChild(el('p', { class: 'we-study-hint', text: '讲员大纲与思考题将在后续补充 · Note e domande in arrivo' }));
    }

    card.appendChild(head);
    card.appendChild(body);
    bg.appendChild(card);

    function closeModal() {
      document.removeEventListener('keydown', onKey);
      if (bg.parentNode) bg.parentNode.removeChild(bg);
    }
    function onKey(e) {
      if (e.key === 'Escape') closeModal();
    }

    copyBtn.addEventListener('click', function () {
      copyText(formatStudyCopyText(kind, item, curLang), '已复制「' + (item.title || '') + '」内容');
    });
    closeBtn.addEventListener('click', closeModal);
    bg.addEventListener('click', function (e) { if (e.target === bg) closeModal(); });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(bg);
  }

  function appendSchHeading(head, zhText, itText) {
    var wrap = div('we-sch-title-wrap');
    wrap.appendChild(el('span', { class: 'we-sch-title', text: zhText || '' }));
    if (hasNonEmptyStr(itText)) {
      wrap.appendChild(el('span', { class: 'we-sch-sub-it', text: itText.trim() }));
    }
    head.appendChild(wrap);
  }

  /* ══════════════ 营会流程顺序（默认折叠 · 支持单日或多日分栏切换）══════════════ */
  function buildSchedule(onSelectSession, onOpenStudy) {
    var days = [];
    if (Array.isArray(W.scheduleDays) && W.scheduleDays.length) {
      days = W.scheduleDays.filter(function (d) { return d && Array.isArray(d.items) && d.items.length; });
    } else if (Array.isArray(W.schedule) && W.schedule.length) {
      days = [{ id: 'd1', label: W.scheduleDayLabel || '当日流程', items: W.schedule }];
    }
    if (!days.length) return null;

    var sec = el('section', { class: 'we-sch' });
    var head = el('button', { class: 'we-sch-head', type: 'button', 'aria-expanded': 'false' });
    head.appendChild(el('span', { class: 'we-sch-dot' }));
    appendSchHeading(head, W.scheduleDayLabel || '当日流程顺序', W.scheduleDayLabelIt || '');

    if (days.length > 1) {
      var daySummary = days.map(function (d) { return d.label || d.id; }).filter(Boolean).join(' · ');
      if (daySummary) head.appendChild(el('span', { class: 'we-sch-times', text: daySummary }));
    } else {
      var items0 = days[0].items || [];
      var pdTimes = items0
        .filter(function (x) { return x.ref && x.ref.type === 'worship'; })
        .map(function (x) { return (x.time || '').split(/[-–—]/)[0].trim(); })
        .filter(Boolean);
      var hasOtherWorship = items0.some(function (x) {
        return x.ref && x.ref.type === 'worship' && (x.kind === 'other-worship' || x.badge);
      });
      if (pdTimes.length) head.appendChild(el('span', { class: 'we-sch-times', text: (hasOtherWorship ? '敬拜 · ' : 'PD · ') + pdTimes.join(' / ') }));
    }
    head.appendChild(el('span', { class: 'we-sch-arrow', text: '›' }));

    function buildScheduleLegend() {
      var leg = div('we-sch-legend');
      [
        { cls: 'is-worship', label: '敬拜 · Adorazione' },
        { cls: 'is-sermon', label: '信息证道 · Messaggi' },
        { cls: 'is-highlight', label: '特别环节 · Speciale' }
      ].forEach(function (it) {
        var item = el('span', { class: 'we-sch-leg-item' });
        item.appendChild(el('span', { class: 'we-sch-leg-dot ' + it.cls }));
        item.appendChild(document.createTextNode(it.label));
        leg.appendChild(item);
      });
      return leg;
    }

    function renderScheduleRow(item) {
      var refType = (item.ref && item.ref.type) || '';
      var refId = (item.ref && item.ref.id) || '';
      var isWorship = refType === 'worship';
      var sermonObj = refType === 'sermon' ? findStudyItem(W.sermons, refId) : null;
      var guideObj = refType === 'group-guide' ? findStudyItem(W.groupGuides, refId) : null;
      var studyKind = '';
      var studyItem = null;
      if (sermonObj && hasSermonContent(sermonObj)) {
        studyKind = 'sermon';
        studyItem = sermonObj;
      } else if (guideObj && hasGroupGuideContent(guideObj)) {
        studyKind = 'group-guide';
        studyItem = guideObj;
      }
      var isClickable = isWorship || !!studyItem;

      var ev = item.event || '';
      var isSermon = item.kind === 'sermon' || refType === 'sermon' || /信息|证道/.test(ev);
      var isGroupGuide = studyKind === 'group-guide';
      var isQuiet = !isWorship && !isSermon && !isGroupGuide && !item.highlight && (item.kind === 'quiet' || /^(?:早餐|午餐|晚餐|休息|晚安)/.test(ev));
      var cls = 'we-ord-row' +
        (isWorship ? ' is-worship' : '') +
        (isSermon ? ' is-sermon' : '') +
        (isGroupGuide ? ' is-group-guide' : '') +
        (isClickable ? ' is-clickable' : '') +
        (item.kind === 'other-worship' && !isWorship ? ' is-other' : '') +
        (item.highlight ? ' is-highlight' : '') +
        (isQuiet ? ' is-quiet' : '');
      var row = el(isClickable ? 'button' : 'div', isClickable ? { class: cls, type: 'button' } : { class: cls });
      row.appendChild(el('span', { class: 'we-ord-time', text: item.time || '' }));
      var mainCol = div('we-ord-main');
      mainCol.appendChild(el('span', { class: 'we-ord-name', text: ev }));
      if (item.it) mainCol.appendChild(el('span', { class: 'we-ord-it', text: item.it }));
      row.appendChild(mainCol);
      var tagEl = el('span', { class: 'we-ord-tag' });
      if (isWorship) {
        if (item.badge) {
          tagEl.appendChild(el('span', { class: 'we-ord-team' + teamColorClass(item.badge), text: item.badge }));
        }
        tagEl.appendChild(document.createTextNode('查看歌单 →'));
      } else if (studyKind === 'sermon') {
        if (item.badge) tagEl.appendChild(el('span', { class: 'we-ord-subpill', text: item.badge }));
        tagEl.appendChild(el('span', { class: 'we-ord-go', text: hasSermonNotes(sermonObj) ? '查看大纲 →' : '查看经文 →' }));
      } else if (studyKind === 'group-guide') {
        var gBadge = item.badge || (studyItem && hasNonEmptyStr(studyItem.scripture) ? studyItem.scripture.trim() : '');
        if (gBadge) tagEl.appendChild(el('span', { class: 'we-ord-subpill', text: gBadge }));
        tagEl.appendChild(el('span', { class: 'we-ord-go', text: '讨论题 →' }));
      } else if (item.badge) {
        tagEl.textContent = item.badge;
      }
      row.appendChild(tagEl);
      if (isWorship) {
        row.addEventListener('click', function () {
          onSelectSession(refId);
          var ws = ROOT.querySelector('#we-workspace');
          if (ws) ws.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      } else if (studyItem && typeof onOpenStudy === 'function') {
        row.addEventListener('click', function () {
          onOpenStudy(studyKind, studyItem);
        });
      }
      return row;
    }

    var body = div('we-sch-body');
    if (days.length > 1) {
      var tabBar = div('we-sch-days');
      var tabBtns = [];
      var panes = [];
      days.forEach(function (day, di) {
        var tab = el('button', {
          class: 'we-sch-day-tab' + (di === 0 ? ' active' : ''),
          type: 'button'
        }, [document.createTextNode(day.label || ('Day ' + (di + 1)))]);
        if (day.sub) tab.appendChild(el('span', { class: 'we-sch-day-sub', text: day.sub }));
        tab.addEventListener('click', function () {
          tabBtns.forEach(function (b, bi) { b.classList.toggle('active', bi === di); });
          panes.forEach(function (p, pi) { p.classList.toggle('active', pi === di); });
        });
        tabBtns.push(tab);
        tabBar.appendChild(tab);

        var pane = div('we-sch-day-pane' + (di === 0 ? ' active' : ''));
        (day.items || []).forEach(function (item) {
          pane.appendChild(renderScheduleRow(item));
        });
        panes.push(pane);
      });
      body.appendChild(tabBar);
      body.appendChild(buildScheduleLegend());
      panes.forEach(function (p) { body.appendChild(p); });
    } else {
      body.appendChild(buildScheduleLegend());
      (days[0].items || []).forEach(function (item) {
        body.appendChild(renderScheduleRow(item));
      });
    }

    head.addEventListener('click', function () {
      var open = sec.classList.toggle('open');
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    sec.appendChild(head);
    sec.appendChild(body);
    return sec;
  }

  /* ══════════════ 营会分组名单（默认折叠 · 支持搜索姓名 / 教会 / 组别与筛选）══════════════ */
  function buildGroups() {
    var groups = Array.isArray(W.groups) ? W.groups.filter(function (g) { return g && Array.isArray(g.members); }) : [];
    if (!groups.length) return null;

    var smallCount = 0;
    var staffCount = 0;
    var totalPeople = 0;
    groups.forEach(function (g) {
      if (g.kind === 'staff') staffCount++;
      else smallCount++;
      totalPeople += g.members.length;
    });

    var sec = el('section', { class: 'we-sch we-groups' });
    var head = el('button', { class: 'we-sch-head', type: 'button', 'aria-expanded': 'false' });
    head.appendChild(el('span', { class: 'we-sch-dot' }));
    appendSchHeading(head, W.groupsTitle || '营会分组名单', W.groupsTitleIt || '');
    var sumParts = [];
    if (smallCount) sumParts.push(smallCount + ' 组');
    if (staffCount) sumParts.push('同工/音控');
    sumParts.push('共 ' + totalPeople + ' 人');
    head.appendChild(el('span', { class: 'we-sch-times', text: sumParts.join(' · ') }));
    head.appendChild(el('span', { class: 'we-sch-arrow', text: '›' }));

    var body = div('we-sch-body');
    var toolbar = div('we-grp-toolbar');
    var searchIn = el('input', {
      class: 'we-grp-search',
      type: 'search',
      placeholder: '搜姓名 / 教会(PD, MI) / 组别 · Cerca nome o chiesa…',
      'aria-label': '搜索营会分组成员'
    });
    var tabsBox = div('we-grp-tabs');
    var statEl = el('span', { class: 'we-grp-stat' });
    toolbar.appendChild(searchIn);
    toolbar.appendChild(tabsBox);
    toolbar.appendChild(statEl);

    var grid = div('we-grp-grid');
    var emptyEl = el('p', { class: 'we-grp-empty', text: '没有找到匹配的姓名或教会 · Nessun risultato' });
    emptyEl.style.display = 'none';

    body.appendChild(toolbar);
    body.appendChild(grid);
    body.appendChild(emptyEl);

    var curFilter = 'all';
    var filterDefs = [{ id: 'all', label: '全部 (' + groups.length + ')' }];
    if (smallCount) filterDefs.push({ id: 'small', label: '小组 (' + smallCount + ')' });
    if (staffCount) filterDefs.push({ id: 'staff', label: '同工 / 音控 (' + staffCount + ')' });

    var filterBtns = [];
    filterDefs.forEach(function (fd) {
      var btn = el('button', {
        class: 'we-grp-tab' + (fd.id === curFilter ? ' active' : ''),
        type: 'button',
        text: fd.label
      });
      btn.addEventListener('click', function () {
        curFilter = fd.id;
        filterBtns.forEach(function (b, idx) { b.classList.toggle('active', filterDefs[idx].id === curFilter); });
        renderGrid();
      });
      filterBtns.push(btn);
      tabsBox.appendChild(btn);
    });

    function renderGrid() {
      var q = String(searchIn.value || '').trim().toLowerCase();
      grid.innerHTML = '';
      var shownGroups = 0;
      var shownPeople = 0;
      var hitPeople = 0;

      groups.forEach(function (g) {
        var isStaff = g.kind === 'staff';
        if (curFilter === 'small' && isStaff) return;
        if (curFilter === 'staff' && !isStaff) return;

        var gNameLower = String(g.name || '').toLowerCase();
        var groupNameHit = !!(q && gNameLower.indexOf(q) >= 0);
        var matchedMembers = [];

        g.members.forEach(function (m) {
          if (!m || !m.name) return;
          var mName = String(m.name || '').toLowerCase();
          var mChurch = String(m.church || '').toLowerCase();
          var isHit = !!(q && (mName.indexOf(q) >= 0 || mChurch.indexOf(q) >= 0));
          if (!q || groupNameHit || isHit) {
            matchedMembers.push({ member: m, isHit: isHit });
          }
        });

        if (!matchedMembers.length) return;
        shownGroups++;
        shownPeople += matchedMembers.length;
        matchedMembers.forEach(function (x) { if (x.isHit) hitPeople++; });

        var card = div('we-grp-card' + (isStaff ? ' is-staff' : ''));
        var cHead = div('we-grp-card-head');
        cHead.appendChild(el('span', { class: 'we-grp-name', text: g.name || '' }));
        if (isStaff) cHead.appendChild(el('span', { class: 'we-grp-role', text: g.name === '音控组' ? '音控' : '同工' }));
        cHead.appendChild(el('span', {
          class: 'we-grp-cnt',
          text: (q && matchedMembers.length !== g.members.length)
            ? (matchedMembers.length + '/' + g.members.length + '人')
            : (g.members.length + '人')
        }));
        card.appendChild(cHead);

        var mWrap = div('we-grp-members');
        matchedMembers.forEach(function (entry) {
          var m = entry.member;
          var chip = el('span', {
            class: 'we-mem' + (m.leader ? ' is-leader' : '') + (entry.isHit ? ' is-hit' : '')
          });
          if (m.leader) chip.appendChild(el('span', { class: 'we-mem-lead-tag', text: '组长' }));
          chip.appendChild(el('span', { text: m.name }));
          if (m.church) {
            chip.appendChild(el('span', {
              class: 'we-mem-ch',
              'data-ch': String(m.church).trim().toLowerCase(),
              text: m.church
            }));
          }
          mWrap.appendChild(chip);
        });
        card.appendChild(mWrap);
        grid.appendChild(card);
      });

      emptyEl.style.display = shownGroups ? 'none' : 'block';
      statEl.textContent = q
        ? ('匹配 ' + hitPeople + ' 人 · ' + shownGroups + ' 组')
        : (shownGroups + ' 组 · ' + shownPeople + ' 人');
    }

    searchIn.addEventListener('input', renderGrid);
    head.addEventListener('click', function () {
      var open = sec.classList.toggle('open');
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    renderGrid();
    sec.appendChild(head);
    sec.appendChild(body);
    return sec;
  }

  /* ══════════════ 信息大纲与小组分享按需折叠区（全部为空时自动隐藏）══════════════ */
  function buildStudySection(onOpenStudy) {
    var sermonEntries = (Array.isArray(W.sermons) ? W.sermons : []).filter(hasSermonContent);
    var guideEntries = (Array.isArray(W.groupGuides) ? W.groupGuides : []).filter(hasGroupGuideContent);
    if (!sermonEntries.length && !guideEntries.length) return null;

    var sec = el('section', { class: 'we-sch we-study' });
    var head = el('button', { class: 'we-sch-head', type: 'button', 'aria-expanded': 'false' });
    head.appendChild(el('span', { class: 'we-sch-dot' }));

    var titleTxt = (sermonEntries.length && guideEntries.length)
      ? '信息经文与小组分享'
      : (sermonEntries.length ? (W.sermonsTitle || '信息证道与经文') : (W.groupGuidesTitle || '小组灵修与分享指引'));
    var titleItTxt = (sermonEntries.length && guideEntries.length)
      ? [W.sermonsTitleIt, W.groupGuidesTitleIt].filter(hasNonEmptyStr).join(' · ')
      : (sermonEntries.length ? (W.sermonsTitleIt || '') : (W.groupGuidesTitleIt || ''));
    appendSchHeading(head, titleTxt, titleItTxt);

    var hasAnyPassages = sermonEntries.some(hasPassages);
    var hasAnyItPassages = sermonEntries.some(hasItalianVerses);
    var sumParts = [];
    if (sermonEntries.length) {
      sumParts.push(sermonEntries.length + ' 堂信息' + (hasAnyPassages && !guideEntries.length ? (hasAnyItPassages ? ' · 中/IT 双语经文' : ' · 和合本经文') : ''));
    }
    if (guideEntries.length) sumParts.push(guideEntries.length + ' 份小组指引');
    head.appendChild(el('span', { class: 'we-sch-times', text: sumParts.join(' · ') }));
    head.appendChild(el('span', { class: 'we-sch-arrow', text: '›' }));

    var body = div('we-sch-body');
    var allEntries = [];
    sermonEntries.forEach(function (s) { allEntries.push({ kind: 'sermon', item: s }); });
    guideEntries.forEach(function (g) { allEntries.push({ kind: 'group-guide', item: g }); });

    var dayOrder = [];
    var dayCounts = {};
    allEntries.forEach(function (entry) {
      var dl = (entry.item && entry.item.day ? String(entry.item.day).trim() : '');
      if (!dl) return;
      if (!dayCounts[dl]) {
        dayCounts[dl] = 0;
        dayOrder.push(dl);
      }
      dayCounts[dl]++;
    });

    var filterDefs = [{ id: 'all', label: '全部 (' + allEntries.length + ')' }];
    dayOrder.forEach(function (dl) {
      filterDefs.push({ id: 'day:' + dl, label: dl + ' (' + dayCounts[dl] + ')' });
    });
    if (guideEntries.length) {
      filterDefs.push({ id: 'group-guide', label: '小组分享 (' + guideEntries.length + ')' });
    }

    var curTab = 'all';
    if (filterDefs.length > 2) {
      var tabBar = div('we-study-tabs');
      var tabBtns = [];
      filterDefs.forEach(function (td, idx) {
        var tb = el('button', { class: 'we-study-tab' + (idx === 0 ? ' active' : ''), type: 'button', text: td.label });
        tb.addEventListener('click', function () {
          curTab = td.id;
          tabBtns.forEach(function (b, bi) { b.classList.toggle('active', bi === idx); });
          renderStudyCards();
        });
        tabBtns.push(tb);
        tabBar.appendChild(tb);
      });
      body.appendChild(tabBar);
    }

    var grid = div('we-study-grid');
    body.appendChild(grid);

    function renderStudyCards() {
      grid.innerHTML = '';
      var items = allEntries.filter(function (entry) {
        if (curTab === 'all') return true;
        if (curTab === 'group-guide') return entry.kind === 'group-guide';
        if (curTab.indexOf('day:') === 0) {
          var targetDay = curTab.slice(4);
          return entry.item && String(entry.item.day || '').trim() === targetDay;
        }
        return true;
      });
      items.forEach(function (entry) {
        var k = entry.kind;
        var it = entry.item;
        var card = el('button', { class: 'we-study-card ' + (k === 'sermon' ? 'is-sermon' : 'is-group-guide'), type: 'button' });
        var topRow = div('we-study-card-top');
        topRow.appendChild(el('span', { class: 'we-study-kind', text: k === 'sermon' ? '信息' : '小组' }));
        var metaStr = [it.day, it.time, [it.scripture, it.scriptureIt].filter(hasNonEmptyStr).join(' · ')].filter(hasNonEmptyStr).join(' · ');
        if (metaStr) topRow.appendChild(el('span', { class: 'we-study-meta', text: metaStr }));
        card.appendChild(topRow);
        card.appendChild(el('div', { class: 'we-study-card-title', text: it.title || '' }));
        if (hasNonEmptyStr(it.titleIt)) card.appendChild(el('div', { class: 'we-study-card-it', text: it.titleIt.trim() }));

        var excerpt = (k === 'sermon' ? it.summary : it.intro) || '';
        if (!hasNonEmptyStr(excerpt) && hasNonEmptyList(it.outline)) {
          var firstO = it.outline[0];
          excerpt = typeof firstO === 'string' ? firstO : ((firstO && (firstO.title || firstO.heading || firstO.text)) || '');
        }
        if (!hasNonEmptyStr(excerpt) && hasNonEmptyList(it.questions)) {
          var firstQ = it.questions[0];
          excerpt = typeof firstQ === 'string' ? firstQ : ((firstQ && firstQ.text) || '');
        }
        if (!hasNonEmptyStr(excerpt) && hasPassages(it)) {
          var p0 = it.passages[0];
          if (p0 && Array.isArray(p0.verses) && p0.verses[0] && hasNonEmptyStr(p0.verses[0].t)) {
            excerpt = p0.verses[0].t.trim();
          }
        }
        if (hasNonEmptyStr(excerpt)) card.appendChild(el('div', { class: 'we-study-excerpt', text: excerpt.trim() }));

        var foot = div('we-study-card-foot');
        var vCnt = countPassagesVerses(it);
        var footLeft = hasNonEmptyStr(it.speaker)
          ? ('讲员：' + it.speaker.trim())
          : (vCnt ? (hasItalianVerses(it) ? ('共 ' + vCnt + ' 节 · 和合本 / NR06') : ('共 ' + vCnt + ' 节经文 · 和合本')) : (k === 'sermon' ? '点击查看信息大纲' : '点击查看分享题目'));
        foot.appendChild(el('span', { text: footLeft }));
        var footGo = k === 'sermon' ? (hasSermonNotes(it) ? '查看大纲 →' : '查看经文 →') : '讨论题 →';
        foot.appendChild(el('span', { class: 'we-study-card-go', text: footGo }));
        card.appendChild(foot);
        card.addEventListener('click', function () {
          if (typeof onOpenStudy === 'function') onOpenStudy(k, it);
        });
        grid.appendChild(card);
      });
    }

    head.addEventListener('click', function () {
      var open = sec.classList.toggle('open');
      head.setAttribute('aria-expanded', open ? 'true' : 'false');
    });

    renderStudyCards();
    sec.appendChild(head);
    sec.appendChild(body);
    return sec;
  }

  /* ══════════════ 荧光笔 + 标牌叠加层（支持点击 & 拖拽划线）══════════════ */
  function getMarkerHls(m) {
    var list = [];
    if (m && Array.isArray(m.hls)) {
      m.hls.forEach(function (h) {
        if (h && Number(h.w) > 0 && Number(h.h) > 0) list.push(h);
      });
    }
    if (m && m.hl && Number(m.hl.w) > 0 && Number(m.hl.h) > 0) {
      list.push(m.hl);
    }
    return list;
  }

  function createHlBandEl(h, tone) {
    var band = div('we-hl-band we-tone-' + tone);
    band.style.left = (clamp(Number(h.x), 0, 0.98) * 100).toFixed(2) + '%';
    band.style.top = (clamp(Number(h.y), 0, 0.98) * 100).toFixed(2) + '%';
    band.style.width = (clamp(Number(h.w), 0.02, 0.98) * 100).toFixed(2) + '%';
    band.style.height = (clamp(Number(h.h), 0.015, 0.20) * 100).toFixed(2) + '%';
    return band;
  }

  function renderScoreOverlays(stage, songEntry, onChanged) {
    var hlLayer = stage.querySelector('.we-hl-layer');
    if (!hlLayer) {
      hlLayer = div('we-hl-layer');
      stage.appendChild(hlLayer);
    }
    var mLayer = stage.querySelector('.we-marker-layer');
    if (!mLayer) {
      mLayer = div('we-marker-layer');
      stage.appendChild(mLayer);
    }
    hlLayer.innerHTML = '';
    mLayer.innerHTML = '';

    var markers = songEntry.markers || [];
    markers.forEach(function (m, idx) {
      var tone = partTone(m.tag);
      var base = normalizeBaseTag(m.tag);

      function addBand(h, onRemove) {
        var band = createHlBandEl(h, tone);
        band.dataset.tag = base;
        band.title = markMode ? '点击删除该处荧光笔' : '';
        band.addEventListener('click', function (e) {
          if (!markMode) return;
          e.preventDefault();
          e.stopPropagation();
          onRemove();
          renderScoreOverlays(stage, songEntry, onChanged);
          if (onChanged) onChanged();
          showToast('已清除一处「' + formatSectionTag(m.tag) + '」荧光笔');
        });
        hlLayer.appendChild(band);
      }

      if (Array.isArray(m.hls)) {
        m.hls.forEach(function (h, hIdx) {
          if (!h || !(Number(h.w) > 0) || !(Number(h.h) > 0)) return;
          addBand(h, function () {
            m.hls.splice(hIdx, 1);
            if (!m.hls.length) delete m.hls;
          });
        });
      }
      if (m.hl && Number(m.hl.w) > 0 && Number(m.hl.h) > 0) {
        addBand(m.hl, function () {
          delete m.hl;
        });
      }

      var disp = formatSectionTag(m.tag);
      var nx = clamp(Number(m.x) || 0.012, 0.008, 0.94);
      var anchorCls = nx >= 0.85 ? ' is-right' : (m.anchor === 'above' ? ' is-above' : (nx <= 0.08 ? ' is-left' : ''));
      var badge = el('button', {
        class: 'we-marker we-tone-' + tone + anchorCls,
        type: 'button',
        'data-tag': base,
        title: markMode ? '点击删除该标注' : (disp + ' 段')
      }, [document.createTextNode(disp)]);
      badge.style.left = (nx * 100).toFixed(2) + '%';
      badge.style.top = (clamp(Number(m.y) || 0.2, 0.02, 0.98) * 100).toFixed(2) + '%';

      badge.addEventListener('click', function (e) {
        if (!markMode) return;
        e.preventDefault();
        e.stopPropagation();
        songEntry.markers.splice(idx, 1);
        renderScoreOverlays(stage, songEntry, onChanged);
        if (onChanged) onChanged();
        showToast('已删除「' + disp + '」标记');
      });
      mLayer.appendChild(badge);
    });
  }

  function cleanLyricText(s) {
    return String(s || '').replace(/[\u00a0\s，。、；：！？「」『』（）(),.!?;:…"“”'’~～—\-]/g, '');
  }

  function findMatchingLineForMarker(lines, legendMap, tag) {
    var base = normalizeBaseTag(tag).toLowerCase();
    var target = legendMap[base];
    if (!target) return null;
    var probe = target.slice(0, Math.min(4, target.length));
    if (probe.length < 2) return null;
    for (var i = 0; i < lines.length; i++) {
      var lineTxt = cleanLyricText(lines[i].textContent);
      if (lineTxt.indexOf(probe) >= 0) return lines[i];
    }
    return null;
  }

  function offsetRectIn(child, ancestor) {
    var left = 0, top = 0, cur = child;
    while (cur && cur !== ancestor && ancestor.contains(cur)) {
      left += cur.offsetLeft || 0;
      top += cur.offsetTop || 0;
      cur = cur.offsetParent;
    }
    return {
      left: left,
      top: top,
      width: child.offsetWidth || 0,
      height: child.offsetHeight || 0
    };
  }

  function highlightLinePhrase(lineEl, legendText, tone) {
    var laneSelectors = [
      '.prev-seg:not(.p-barslot) .p-lyric:not(.p-lyric2):not(.p-lyric3):not(.p-lyric4):not(.p-lyric-extra), .sw-seg .sw-lyric',
      '.prev-seg:not(.p-barslot) .p-lyric2',
      '.prev-seg:not(.p-barslot) .p-lyric3',
      '.prev-seg:not(.p-barslot) .p-lyric4'
    ];
    function analyzeSlots(list) {
      var nonEmpty = [];
      var lineStr = '';
      var charToIdx = [];
      list.forEach(function (slot, idx) {
        var c = cleanLyricText(slot.textContent);
        if (!c) return;
        nonEmpty.push({ idx: idx, clean: c });
        for (var k = 0; k < c.length; k++) {
          lineStr += c[k];
          charToIdx.push(idx);
        }
      });
      var pos = -1;
      if (legendText && lineStr) {
        var maxLen = Math.min(6, legendText.length);
        for (var len = maxLen; len >= 3; len--) {
          pos = lineStr.indexOf(legendText.slice(0, len));
          if (pos >= 0) break;
        }
        if (pos < 0 && legendText.length >= 4) {
          for (var off = 1; off <= Math.min(6, legendText.length - 3); off++) {
            pos = lineStr.indexOf(legendText.slice(off, off + 3));
            if (pos >= 0) break;
          }
        }
      }
      return { slots: list, nonEmpty: nonEmpty, charToIdx: charToIdx, pos: pos };
    }

    var picked = null;
    for (var li = 0; li < laneSelectors.length; li++) {
      var list = Array.prototype.slice.call(lineEl.querySelectorAll(laneSelectors[li]));
      if (!list.length) continue;
      var info = analyzeSlots(list);
      if (!picked && info.nonEmpty.length) picked = info;
      if (legendText && info.pos >= 0 && info.nonEmpty.length) {
        picked = info;
        break;
      }
    }
    if (!picked || !picked.nonEmpty.length) return;

    var slots = picked.slots;
    var startIdx = picked.nonEmpty[0].idx;
    if (picked.pos >= 0 && picked.charToIdx[picked.pos] !== undefined) {
      startIdx = picked.charToIdx[picked.pos];
    }

    var count = 0;
    var endIdx = startIdx;
    for (var i = startIdx; i < slots.length; i++) {
      var rawTxt = slots[i].textContent || '';
      if (cleanLyricText(rawTxt)) {
        count++;
        endIdx = i;
        if (count >= 9) break;
        if (count >= 5 && /[。；！？.;!?]/.test(rawTxt)) break;
        if (count >= 7 && /[，,]/.test(rawTxt)) break;
      }
    }

    var startSlot = slots[startIdx];
    var endSlot = slots[endIdx];
    var startSeg = startSlot.closest('.prev-seg, .sw-seg') || startSlot;
    var endSeg = endSlot.closest('.prev-seg, .sw-seg') || endSlot;
    var lineRect = lineEl.getBoundingClientRect();
    var sRect = startSlot.getBoundingClientRect();
    var eRect = endSlot.getBoundingClientRect();
    var startSegRect = startSeg.getBoundingClientRect();
    var endSegRect = endSeg.getBoundingClientRect();
    if (!sRect.height || !lineRect.width) return;
    var scale = (lineEl.offsetWidth > 0) ? (lineRect.width / lineEl.offsetWidth) : 1;
    if (!(scale > 0)) scale = 1;
    var leftEdge = Math.min(sRect.left, startSegRect.left);
    var rightEdge = Math.max(eRect.right, endSegRect.right);

    var band = div('we-trans-hl we-tone-' + tone);
    band.style.left = Math.max(0, (leftEdge - lineRect.left) / scale - 3).toFixed(1) + 'px';
    band.style.width = Math.max(22, (rightEdge - leftEdge) / scale + 6).toFixed(1) + 'px';
    band.style.top = ((sRect.top - lineRect.top) / scale + 1).toFixed(1) + 'px';
    band.style.height = Math.max(16, sRect.height / scale - 2).toFixed(1) + 'px';
    lineEl.appendChild(band);
  }

  function adjustPageHeightForNotes(lbDiv) {
    if (!lbDiv) return;
    var pageEl = lbDiv.closest('.sw-page');
    if (!pageEl) return;

    if (!pageEl.dataset.weNotesExpanded || pageEl.style.height !== (pageEl.dataset.weExpandedH || '')) {
      pageEl.dataset.weBaseH = pageEl.style.height || '';
      delete pageEl.dataset.weNotesExpanded;
      delete pageEl.dataset.weExpandedH;
      Array.prototype.forEach.call(lbDiv.querySelectorAll('.sw-lline'), function (ln) {
        ln.dataset.weBasePb = ln.style.paddingBottom || '';
      });
    } else {
      pageEl.style.height = pageEl.dataset.weBaseH || '';
      delete pageEl.dataset.weNotesExpanded;
      delete pageEl.dataset.weExpandedH;
      Array.prototype.forEach.call(lbDiv.querySelectorAll('.sw-lline'), function (ln) {
        if ('weBasePb' in ln.dataset) ln.style.paddingBottom = ln.dataset.weBasePb;
      });
    }

    if (!showNotesMode || !lbDiv.querySelector('.we-trans-note-row')) return;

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
        pageEl.dataset.weNotesExpanded = '1';
        pageEl.dataset.weExpandedH = expandedH;
      }
    }
  }

  function applyTransposeAnnotations(lbDiv, songEntry, hostEl) {
    if (!lbDiv) return;
    Array.prototype.forEach.call(lbDiv.querySelectorAll('.we-line-badge-row, .we-trans-hl, .we-trans-note-row'), function (n) {
      n.parentNode.removeChild(n);
    });

    lbDiv.classList.toggle('is-notes-hidden', !showNotesMode);

    var markers = songEntry.markers || [];
    var notes = songEntry.notes || [];
    if (!markers.length && !notes.length) {
      adjustPageHeightForNotes(lbDiv);
      return;
    }

    var legendMap = {};
    normalizeLegendList(songEntry.legend).forEach(function (item) {
      var k = normalizeBaseTag(item.tag).toLowerCase();
      if (k && item.text) legendMap[k] = cleanLyricText(item.text);
    });

    var lines = Array.prototype.slice.call(lbDiv.querySelectorAll('.sw-lline'));
    var pendingHighlights = [];
    markers.forEach(function (m) {
      var lineEl = Number(m.line) > 0 ? lines[Number(m.line) - 1] : findMatchingLineForMarker(lines, legendMap, m.tag);
      if (!lineEl) return;
      var tone = partTone(m.tag);
      var base = normalizeBaseTag(m.tag).toLowerCase();

      var row = lineEl.querySelector(':scope > .we-line-badge-row');
      if (!row) {
        row = div('we-line-badge-row' + (lineEl.querySelector('.strict-label-row .sec-label') ? ' has-sec-label' : ''));
        lineEl.insertBefore(row, lineEl.firstChild);
      }
      row.appendChild(el('span', {
        class: 'we-line-badge we-tone-' + tone,
        text: formatSectionTag(m.tag)
      }));

      pendingHighlights.push({ lineEl: lineEl, legend: legendMap[base] || '', tone: tone });
    });

    if (notes.length && lines.length) {
      var host = lbDiv.closest('.sw-wrap, .we-song-host') || ((hostEl && hostEl.isConnected) ? hostEl : null);
      var origKey = String(songEntry.key || 'C').trim();
      var kPillEl = host ? host.querySelector('.sw-kpill') : null;
      var kMatch = kPillEl ? (kPillEl.textContent || '').match(/1\s*=\s*([A-G][#b♯♭]?)/) : null;
      var curKey = kMatch ? kMatch[1].replace(/♯/g, '#').replace(/♭/g, 'b') : origKey;
      var enhBtn = host ? host.querySelectorAll('.sw-key-actions .sw-kb')[3] : null;
      var preferFlat = enhBtn ? (enhBtn.textContent.trim() === '♭') : !!FLAT_KEYS[origKey];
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

      Object.keys(byLine).forEach(function (k) {
        var lineIdx = Number(k) - 1;
        var lineEl = lines[lineIdx];
        var items = byLine[k];
        if (!lineEl || !items.length) return;

        var poses = items.map(function (it) { return it.pos || 'start'; });
        var allEnd = poses.every(function (p) { return p === 'end'; });
        var allMid = poses.every(function (p) { return p === 'mid'; });
        var allStart = poses.every(function (p) { return p === 'start'; });
        var alignCls = allEnd ? ' align-end' : (allMid ? ' align-mid' : (!allStart ? ' align-between' : ''));
        var hasSecLabel = !!lineEl.querySelector('.strict-label-row .sec-label');

        var noteRow = div('we-trans-note-row' + alignCls + (hasSecLabel ? ' has-sec-label' : ''));
        items.forEach(function (it) {
          var toneCls = it.tone === 'cobalt' ? ' tone-cobalt' : (it.tone === 'emerald' ? ' tone-emerald' : '');
          noteRow.appendChild(el('span', {
            class: 'we-trans-note-chip' + toneCls,
            text: renderTransposedNoteText(it.text, st, preferFlat, preserveOrig)
          }));
        });

        var badgeRow = lineEl.querySelector(':scope > .we-line-badge-row');
        if (badgeRow && showNotesMode && hasSecLabel) {
          badgeRow.classList.remove('has-sec-label');
        }
        if (badgeRow && badgeRow.nextSibling) {
          lineEl.insertBefore(noteRow, badgeRow.nextSibling);
        } else if (badgeRow) {
          lineEl.appendChild(noteRow);
        } else {
          lineEl.insertBefore(noteRow, lineEl.firstChild);
        }
      });
    }

    adjustPageHeightForNotes(lbDiv);
    pendingHighlights.forEach(function (h) {
      highlightLinePhrase(h.lineEl, h.legend, h.tone);
    });
  }

  function observeTransposeLines(hostEl, songEntry) {
    var lbDiv = hostEl.querySelector('.sw-lb');
    if (!lbDiv) return;
    if (lbDiv.__weObserved) {
      if (lbDiv.__weSyncBadges) lbDiv.__weSyncBadges();
      return;
    }
    lbDiv.__weObserved = true;

    var wrapRoot = lbDiv.closest('.sw-wrap') || hostEl;
    var swPanel = wrapRoot.querySelector('.sw-panel');
    var swTog = wrapRoot.querySelector('.sw-tog');
    var applying = false;
    var rafId = 0;
    var revealRaf1 = 0;
    var revealRaf2 = 0;
    var revealTimer = 0;

    function hasMarkers() {
      return !!((songEntry.markers && songEntry.markers.length) || (songEntry.notes && songEntry.notes.length));
    }
    function sync() {
      if (applying) return;
      applying = true;
      try { applyTransposeAnnotations(lbDiv, songEntry, wrapRoot); } finally { applying = false; }
    }
    function scheduleSync() {
      if (!hasMarkers()) return;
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
      if (swPanel) swPanel.classList.remove('we-fitting');
      if (hasMarkers()) sync();
    }

    var ksBox = wrapRoot.querySelector('.sw-ks');
    if (ksBox && !ksBox.__weNotesBound) {
      ksBox.__weNotesBound = true;
      ksBox.addEventListener('click', function () {
        if (hasMarkers()) scheduleSync();
      });
    }

    var staffBar = wrapRoot.querySelector('.ml-staff-bar');
    if (staffBar && songEntry.notes && songEntry.notes.length && !staffBar.querySelector('.we-notes-btn')) {
      var staffNotesBtn = el('button', {
        class: 'ml-staff-button we-notes-btn' + (showNotesMode ? ' on' : ''),
        type: 'button',
        text: showNotesMode ? '编曲笔记 开' : '编曲笔记 关'
      });
      staffNotesBtn.setAttribute('aria-pressed', String(showNotesMode));
      staffNotesBtn.addEventListener('click', toggleShowNotes);
      staffBar.appendChild(staffNotesBtn);
    }

    if (swTog && swPanel) {
      swTog.addEventListener('click', function () {
        clearPendingReveal();
        var willOpen = !swPanel.classList.contains('open');
        if (willOpen) {
          // 展开首帧先隐藏 .sw-page，等 YouthEngine 的 fitRows() 完成一次缩放后再淡入，避免未排版谱面闪跳
          swPanel.classList.add('we-fitting');
          revealRaf1 = requestAnimationFrame(function () {
            revealRaf1 = 0;
            revealRaf2 = requestAnimationFrame(function () {
              revealRaf2 = 0;
              revealFittedScore();
            });
          });
          revealTimer = setTimeout(revealFittedScore, 260);
        } else {
          swPanel.classList.remove('we-fitting');
        }
      }, true);
    }

    lbDiv.addEventListener('cecp-score-fitted', revealFittedScore);
    lbDiv.addEventListener('cecp-score-chords-updated', function () {
      if (hasMarkers()) sync();
    });

    var obs = new MutationObserver(function (muts) {
      if (applying || !hasMarkers()) return;
      if (swPanel && !swPanel.classList.contains('open')) return;
      var changed = muts.some(function (m) {
        if (m.type === 'attributes') return true;
        return Array.prototype.some.call(m.addedNodes, function (n) {
          return n.nodeType === 1
            && !n.classList.contains('we-line-badge-row')
            && !n.classList.contains('we-trans-hl')
            && !n.classList.contains('we-trans-note-row');
        });
      });
      if (changed) scheduleSync();
    });
    obs.observe(lbDiv, { childList: true, attributes: true, attributeFilter: ['style'] });
    lbDiv.__weSyncBadges = scheduleSync;
  }

  var _onGallerySyncSong = null;

  function resolveNotesImgUrl(songEntry) {
    if (!songEntry || !songEntry.notesImg) return null;
    var raw = String(songEntry.notesImg).trim();
    if (!raw) return null;
    var base = /^https?:\/\//i.test(raw) ? raw : (WE_BASE + '/' + raw.replace(/^\.?\//, ''));
    return base.indexOf('?') >= 0 ? base : (base + '?v=20261212-pretty');
  }

  function ensureNotesOverlay(stage, songEntry) {
    if (!stage) return;
    Array.prototype.forEach.call(stage.querySelectorAll('.we-notes-overlay, .we-img-note-layer'), function (n) {
      n.parentNode.removeChild(n);
    });
    stage.classList.toggle('is-notes-hidden', !showNotesMode);
    var url = resolveNotesImgUrl(songEntry);
    var mLayer = stage.querySelector('.we-marker-layer');
    var hlLayer = stage.querySelector('.we-hl-layer');
    if (url) {
      var ov = el('img', {
        class: 'we-notes-overlay',
        src: url,
        alt: '',
        'aria-hidden': 'true'
      });
      if (mLayer) stage.insertBefore(ov, mLayer);
      else if (hlLayer && hlLayer.nextSibling) stage.insertBefore(ov, hlLayer.nextSibling);
      else stage.appendChild(ov);
      return;
    }

    var notes = songEntry && Array.isArray(songEntry.notes) ? songEntry.notes : [];
    if (!notes.length) return;

    var origKey = String(songEntry.key || 'C').trim();
    var preferFlat = !!FLAT_KEYS[origKey];
    var layer = div('we-img-note-layer');

    var groups = [];
    var byKey = {};
    notes.forEach(function (it, idx) {
      if (!it || !it.text) return;
      var hasIy = it.iy !== undefined && it.iy !== null && Number.isFinite(Number(it.iy));
      var gKey = hasIy
        ? ('iy:' + Number(it.iy).toFixed(4))
        : (Number(it.line) > 0 ? ('ln:' + Number(it.line)) : ('idx:' + idx));
      if (!byKey[gKey]) {
        byKey[gKey] = {
          iy: hasIy ? Number(it.iy) : null,
          line: Number(it.line) || 0,
          items: []
        };
        groups.push(byKey[gKey]);
      }
      byKey[gKey].items.push(it);
    });

    groups.forEach(function (g, gIdx) {
      var topVal = (g.iy !== null)
        ? clamp(g.iy, 0.04, 0.96)
        : (g.line > 0 ? clamp(0.14 + (g.line - 1) * 0.115, 0.08, 0.94) : clamp(0.18 + gIdx * 0.12, 0.08, 0.94));
      var items = g.items;
      var hasExplicitIx = items.some(function (it) { return it.ix !== undefined && it.ix !== null && Number.isFinite(Number(it.ix)); });

      if (hasExplicitIx) {
        items.forEach(function (it) {
          var row = div('we-img-note-row' + (it.pos === 'end' ? ' align-end' : (it.pos === 'mid' ? ' align-mid' : '')));
          row.style.top = (topVal * 100).toFixed(2) + '%';
          if (it.ix !== undefined && it.ix !== null && Number.isFinite(Number(it.ix))) {
            var leftPct = (clamp(Number(it.ix), 0.01, 0.92) * 100).toFixed(2) + '%';
            if (it.pos === 'end') {
              row.style.left = '2%';
              row.style.right = (clamp(1 - Number(it.ix), 0.02, 0.6) * 100).toFixed(2) + '%';
            } else {
              row.style.left = leftPct;
              row.style.right = '2%';
            }
          }
          var toneCls = it.tone === 'cobalt' ? ' tone-cobalt' : (it.tone === 'emerald' ? ' tone-emerald' : '');
          row.appendChild(el('span', {
            class: 'we-img-note-chip' + toneCls,
            text: renderTransposedNoteText(it.text, 0, preferFlat, true)
          }));
          layer.appendChild(row);
        });
        return;
      }

      var poses = items.map(function (it) { return it.pos || 'start'; });
      var allEnd = poses.every(function (p) { return p === 'end'; });
      var allMid = poses.every(function (p) { return p === 'mid'; });
      var allStart = poses.every(function (p) { return p === 'start'; });
      var alignCls = allEnd ? ' align-end' : (allMid ? ' align-mid' : (!allStart ? ' align-between' : ''));
      var row = div('we-img-note-row' + alignCls);
      row.style.top = (topVal * 100).toFixed(2) + '%';
      items.forEach(function (it) {
        var toneCls = it.tone === 'cobalt' ? ' tone-cobalt' : (it.tone === 'emerald' ? ' tone-emerald' : '');
        row.appendChild(el('span', {
          class: 'we-img-note-chip' + toneCls,
          text: renderTransposedNoteText(it.text, 0, preferFlat, true)
        }));
      });
      layer.appendChild(row);
    });

    if (mLayer) stage.insertBefore(layer, mLayer);
    else if (hlLayer && hlLayer.nextSibling) stage.insertBefore(layer, hlLayer.nextSibling);
    else stage.appendChild(layer);
  }

  function syncNotesButtons() {
    Array.prototype.forEach.call(document.querySelectorAll('.we-score-stage'), function (st) {
      st.classList.toggle('is-notes-hidden', !showNotesMode);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.sw-lb'), function (lb) {
      lb.classList.toggle('is-notes-hidden', !showNotesMode);
      if (lb.__weSyncBadges) lb.__weSyncBadges();
    });
    Array.prototype.forEach.call(document.querySelectorAll('.we-notes-btn'), function (b) {
      b.classList.toggle('on', showNotesMode);
      b.setAttribute('aria-pressed', String(showNotesMode));
      b.textContent = b.dataset.shortLabel ? (showNotesMode ? '笔记开' : '笔记关') : (showNotesMode ? '编曲笔记 开' : '编曲笔记 关');
    });
  }

  function toggleShowNotes() {
    showNotesMode = !showNotesMode;
    try { localStorage.setItem('we-show-notes', showNotesMode ? '1' : '0'); } catch (_) {}
    syncNotesButtons();
  }

  function resolveSongScoreImg(songEntry) {
    if (!songEntry) return Promise.resolve(null);
    if (songEntry.scoreImg) return Promise.resolve(songEntry.scoreImg);
    if (_songScoreImgCache[songEntry.id]) return Promise.resolve(_songScoreImgCache[songEntry.id]);

    var keys = Object.keys(_songHostCache);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].slice(-songEntry.id.length - 1) === ':' + songEntry.id) {
        var cachedImg = _songHostCache[keys[i]].querySelector('.sw-score img:not(.we-notes-overlay)');
        if (cachedImg && (cachedImg.currentSrc || cachedImg.src)) {
          _songScoreImgCache[songEntry.id] = cachedImg.currentSrc || cachedImg.src;
          return Promise.resolve(_songScoreImgCache[songEntry.id]);
        }
      }
    }

    if (songEntry.pending) return Promise.resolve(null);
    return fetch(WE_SONGS_BASE + '/' + songEntry.id + '.json')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        var url = (data && data.scoreImg) || null;
        if (url) _songScoreImgCache[songEntry.id] = url;
        return url;
      })
      .catch(function () { return null; });
  }

  function openScoreGallery(startSongEntry) {
    var old = document.getElementById('we-gallery');
    if (old) old.parentNode.removeChild(old);

    var sess = findSession(activeSessionId);
    var songs = (sess && sess.songs) || [startSongEntry];
    var curIdx = Math.max(0, songs.indexOf(startSongEntry));
    if (curIdx < 0) curIdx = 0;

    var prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';

    var gal = el('div', { id: 'we-gallery', class: 'we-gal' });
    var topBar = div('we-gal-top');
    var countEl = el('span', { class: 'we-gal-count' });
    var titleEl = el('span', { class: 'we-gal-title' });
    var orderEl = div('we-gal-order');
    var actsEl = div('we-gal-acts');

    var hasAnyNotes = songs.some(function (x) {
      return !!resolveNotesImgUrl(x) || (Array.isArray(x.notes) && x.notes.length > 0);
    });
    if (hasAnyNotes) {
      var galNotesBtn = el('button', {
        class: 'we-score-dark-btn we-notes-btn' + (showNotesMode ? ' on' : ''),
        type: 'button',
        text: showNotesMode ? '笔记开' : '笔记关'
      });
      galNotesBtn.dataset.shortLabel = '1';
      galNotesBtn.addEventListener('click', toggleShowNotes);
      actsEl.appendChild(galNotesBtn);
    }
    var darkBtn = el('button', {
      class: 'we-score-dark-btn' + (darkScoreMode ? ' on' : ''),
      type: 'button',
      text: darkScoreMode ? '亮色' : '暗色'
    });
    var closeBtn = el('button', { class: 'we-gal-close', type: 'button', text: '✕', 'aria-label': '关闭' });
    actsEl.appendChild(darkBtn);
    actsEl.appendChild(closeBtn);

    topBar.appendChild(countEl);
    topBar.appendChild(titleEl);
    topBar.appendChild(orderEl);
    topBar.appendChild(actsEl);

    var viewport = div('we-gal-viewport');
    var track = div('we-gal-track');
    var prevArrow = el('button', { class: 'we-gal-arrow prev', type: 'button', text: '‹', 'aria-label': '上一首' });
    var nextArrow = el('button', { class: 'we-gal-arrow next', type: 'button', text: '›', 'aria-label': '下一首' });
    viewport.appendChild(track);
    viewport.appendChild(prevArrow);
    viewport.appendChild(nextArrow);

    var foot = div('we-gal-foot');
    var dotsEl = div('we-gal-dots');
    foot.appendChild(dotsEl);
    foot.appendChild(el('span', { class: 'we-gal-hint', text: '左右滑动切歌 · 双击缩放' }));

    gal.appendChild(topBar);
    gal.appendChild(viewport);
    gal.appendChild(foot);
    document.body.appendChild(gal);

    var zoomBoxes = [];
    var dots = [];
    var slideState = { scale: 1, tx: 0, ty: 0 };

    function applyZoomTransform(animate) {
      var zb = zoomBoxes[curIdx];
      if (!zb) return;
      zb.style.transition = animate ? 'transform .22s cubic-bezier(.22,1,.36,1)' : 'none';
      zb.style.transform = 'translate3d(' + slideState.tx.toFixed(1) + 'px,' + slideState.ty.toFixed(1) + 'px,0) scale(' + slideState.scale.toFixed(3) + ')';
    }

    function resetZoom(animate) {
      slideState.scale = 1;
      slideState.tx = 0;
      slideState.ty = 0;
      applyZoomTransform(animate);
    }

    function clampPan() {
      var zb = zoomBoxes[curIdx];
      if (!zb || slideState.scale <= 1.02) { slideState.tx = 0; slideState.ty = 0; return; }
      var maxX = Math.max(0, (zb.offsetWidth * (slideState.scale - 1)) / 2 + 24);
      var maxY = Math.max(0, (zb.offsetHeight * (slideState.scale - 1)) / 2 + 24);
      slideState.tx = clamp(slideState.tx, -maxX, maxX);
      slideState.ty = clamp(slideState.ty, -maxY, maxY);
    }

    function syncChrome() {
      var s = songs[curIdx];
      countEl.textContent = (curIdx + 1 < 10 ? '0' : '') + (curIdx + 1) + ' / ' + (songs.length < 10 ? '0' : '') + songs.length;
      titleEl.textContent = (s.title || s.id) + (s.key ? ' · 1=' + s.key : '');
      orderEl.innerHTML = '';
      (s.order || []).forEach(function (step, i) {
        if (i > 0) orderEl.appendChild(el('span', { class: 'we-ord-arrow', text: '→' }));
        var p = parseOrderToken(step);
        var pill = el('span', { class: 'we-ord-pill we-tone-' + partTone(p.base), text: formatSectionTag(p.tag) });
        if (p.dyn) pill.appendChild(el('span', { class: 'we-dyn ' + dynClass(p.dyn), text: p.dyn }));
        orderEl.appendChild(pill);
      });
      prevArrow.classList.toggle('hidden', curIdx <= 0);
      nextArrow.classList.toggle('hidden', curIdx >= songs.length - 1);
      dots.forEach(function (d, i) { d.classList.toggle('active', i === curIdx); });
    }

    function goTo(nextIdx, animate) {
      var bounded = clamp(nextIdx, 0, songs.length - 1);
      if (bounded !== curIdx) resetZoom(false);
      curIdx = bounded;
      track.style.transition = animate === false ? 'none' : 'transform .34s cubic-bezier(.22,1,.36,1)';
      track.style.transform = 'translate3d(' + (-curIdx * 100) + '%,0,0)';
      syncChrome();
    }

    // 为当前场次所有歌曲创建滑页，并并行解析歌谱 URL
    songs.forEach(function (s, idx) {
      var slide = div('we-gal-slide');
      var zb = div('we-gal-zoom');
      zoomBoxes.push(zb);

      if (s.pending && !s.scoreImg) {
        var ph = div('we-pending-card');
        ph.style.maxWidth = '520px';
        ph.appendChild(el('h3', { class: 'we-pending-title', text: s.title || s.id }));
        ph.appendChild(el('span', { class: 'we-pending-note', text: s.pendingNote || '暂缺歌谱文件' }));
        zb.appendChild(ph);
      } else {
        var stage = div('we-score-stage' + (darkScoreMode ? ' is-dark-score' : '') + (showNotesMode ? '' : ' is-notes-hidden'));
        var img = el('img', { alt: s.title || '简谱' });
        var hlLayer = div('we-hl-layer');
        var mLayer = div('we-marker-layer');
        (s.markers || []).forEach(function (m) {
          var tone = partTone(m.tag);
          getMarkerHls(m).forEach(function (h) {
            hlLayer.appendChild(createHlBandEl(h, tone));
          });
          var gnx = clamp(Number(m.x) || 0.012, 0.008, 0.94);
          var gAnchorCls = gnx >= 0.85 ? ' is-right' : (m.anchor === 'above' ? ' is-above' : (gnx <= 0.08 ? ' is-left' : ''));
          var badge = el('span', { class: 'we-marker we-tone-' + tone + gAnchorCls, text: formatSectionTag(m.tag) });
          badge.style.left = (gnx * 100).toFixed(2) + '%';
          badge.style.top = (clamp(Number(m.y) || 0.2, 0.02, 0.98) * 100).toFixed(2) + '%';
          mLayer.appendChild(badge);
        });
        stage.appendChild(img);
        stage.appendChild(hlLayer);
        stage.appendChild(mLayer);
        ensureNotesOverlay(stage, s);
        zb.appendChild(stage);

        resolveSongScoreImg(s).then(function (url) {
          if (url && img.isConnected) img.src = url;
        });
      }

      slide.appendChild(zb);
      track.appendChild(slide);

      var dot = el('button', { class: 'we-gal-dot', type: 'button', 'aria-label': s.title || ('第 ' + (idx + 1) + ' 首') });
      dot.addEventListener('click', function () { goTo(idx, true); });
      dots.push(dot);
      dotsEl.appendChild(dot);
    });

    darkBtn.addEventListener('click', function () {
      darkScoreMode = !darkScoreMode;
      try { localStorage.setItem('we-dark-score', darkScoreMode ? '1' : '0'); } catch (_) {}
      darkBtn.classList.toggle('on', darkScoreMode);
      darkBtn.textContent = darkScoreMode ? '亮色' : '暗色';
      Array.prototype.forEach.call(document.querySelectorAll('.we-score-stage'), function (st) {
        st.classList.toggle('is-dark-score', darkScoreMode);
      });
      Array.prototype.forEach.call(ROOT.querySelectorAll('.we-score-dark-btn:not(.we-notes-btn)'), function (b) {
        b.classList.toggle('on', darkScoreMode);
        b.textContent = darkScoreMode ? '亮色谱面' : '暗色谱面';
      });
    });

    [prevArrow, nextArrow].forEach(function (btn, idx) {
      btn.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        goTo(curIdx + (idx === 0 ? -1 : 1), true);
      });
    });

    // 相册级手指/鼠标拖拽切歌 + 双指缩放 + 放大后平移
    var pts = {};
    var swipeStart = null;
    var panStart = null;
    var pinchStart = null;
    var swipeDx = 0;

    viewport.addEventListener('pointerdown', function (e) {
      if (e.target.closest('.we-gal-arrow')) return;
      if (viewport.setPointerCapture) try { viewport.setPointerCapture(e.pointerId); } catch (_) {}
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length === 1) {
        if (slideState.scale > 1.02) {
          panStart = { x: e.clientX, y: e.clientY, tx: slideState.tx, ty: slideState.ty };
          swipeStart = null;
        } else {
          swipeStart = { x: e.clientX, y: e.clientY, t: Date.now() };
          swipeDx = 0;
          panStart = null;
          track.style.transition = 'none';
        }
      } else if (ids.length === 2) {
        swipeStart = null;
        panStart = null;
        var a = pts[ids[0]], b = pts[ids[1]];
        pinchStart = { d: Math.hypot(a.x - b.x, a.y - b.y), s: slideState.scale };
      }
    });

    viewport.addEventListener('pointermove', function (e) {
      if (!pts[e.pointerId]) return;
      pts[e.pointerId] = { x: e.clientX, y: e.clientY };
      var ids = Object.keys(pts);
      if (ids.length >= 2 && pinchStart) {
        var a = pts[ids[0]], b = pts[ids[1]];
        var dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (pinchStart.d > 0) {
          slideState.scale = clamp(pinchStart.s * (dist / pinchStart.d), 1, 3.5);
          clampPan();
          applyZoomTransform(false);
        }
      } else if (ids.length === 1 && panStart) {
        slideState.tx = panStart.tx + (e.clientX - panStart.x);
        slideState.ty = panStart.ty + (e.clientY - panStart.y);
        clampPan();
        applyZoomTransform(false);
      } else if (ids.length === 1 && swipeStart) {
        var dx = e.clientX - swipeStart.x;
        if ((curIdx === 0 && dx > 0) || (curIdx === songs.length - 1 && dx < 0)) dx *= 0.28;
        swipeDx = dx;
        track.style.transform = 'translate3d(calc(' + (-curIdx * 100) + '% + ' + dx.toFixed(1) + 'px),0,0)';
      }
    });

    function onPointerEnd(e) {
      delete pts[e.pointerId];
      if (Object.keys(pts).length < 2) pinchStart = null;
      if (Object.keys(pts).length === 0) {
        if (swipeStart) {
          var vw = viewport.clientWidth || window.innerWidth || 390;
          var dt = Math.max(1, Date.now() - swipeStart.t);
          var vx = swipeDx / dt;
          var next = curIdx;
          if ((swipeDx < -vw * 0.16 || (swipeDx < -24 && vx < -0.32)) && curIdx < songs.length - 1) next = curIdx + 1;
          else if ((swipeDx > vw * 0.16 || (swipeDx > 24 && vx > 0.32)) && curIdx > 0) next = curIdx - 1;
          swipeStart = null;
          swipeDx = 0;
          goTo(next, true);
        }
        panStart = null;
      }
    }

    viewport.addEventListener('pointerup', onPointerEnd);
    viewport.addEventListener('pointercancel', onPointerEnd);
    viewport.addEventListener('dblclick', function (e) {
      if (e.target.closest('.we-gal-arrow')) return;
      if (slideState.scale > 1.05) {
        resetZoom(true);
      } else {
        slideState.scale = 2.1;
        slideState.tx = 0;
        slideState.ty = 0;
        applyZoomTransform(true);
      }
    });

    function close() {
      document.removeEventListener('keydown', onKey);
      document.documentElement.style.overflow = prevOverflow;
      if (gal.parentNode) gal.parentNode.removeChild(gal);
      if (typeof _onGallerySyncSong === 'function') _onGallerySyncSong(curIdx);
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowLeft' && curIdx > 0) goTo(curIdx - 1, true);
      else if (e.key === 'ArrowRight' && curIdx < songs.length - 1) goTo(curIdx + 1, true);
    }

    closeBtn.addEventListener('click', close);
    document.addEventListener('keydown', onKey);

    goTo(curIdx, false);
  }

  function bindStagePointerDrag(stage, img, songEntry, onChanged) {
    var dragging = false;
    var startClient = null;
    var startRel = null;
    var draftEl = null;

    stage.addEventListener('pointerdown', function (e) {
      if (!markMode || markTool !== 'hl') return;
      if (e.button !== 0 || e.target.closest('.we-marker') || e.target.closest('.we-hl-band')) return;
      var rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height) return;

      e.preventDefault();
      if (stage.setPointerCapture) try { stage.setPointerCapture(e.pointerId); } catch (_) {}
      dragging = true;
      startClient = { x: e.clientX, y: e.clientY };
      startRel = {
        x: clamp((e.clientX - rect.left) / rect.width, 0.01, 0.98),
        y: clamp((e.clientY - rect.top) / rect.height, 0.01, 0.98)
      };

      var hlLayer = stage.querySelector('.we-hl-layer');
      if (hlLayer) {
        draftEl = div('we-hl-draft we-tone-' + partTone(selectedMarkTag));
        draftEl.style.left = (startRel.x * 100).toFixed(2) + '%';
        draftEl.style.top = (clamp(startRel.y - 0.015, 0, 0.96) * 100).toFixed(2) + '%';
        draftEl.style.width = '1%';
        draftEl.style.height = '3%';
        hlLayer.appendChild(draftEl);
      }
    });

    stage.addEventListener('pointermove', function (e) {
      if (!dragging || !draftEl) return;
      var rect = img.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      var curX = clamp((e.clientX - rect.left) / rect.width, 0.01, 0.99);
      var curY = clamp((e.clientY - rect.top) / rect.height, 0.01, 0.99);
      var dyPx = Math.abs(e.clientY - startClient.y);

      var x = Math.min(startRel.x, curX);
      var w = Math.max(0.02, Math.abs(curX - startRel.x));
      var y, h;
      if (dyPx < 12) {
        h = 0.030;
        y = clamp(startRel.y - h / 2, 0.01, 0.96);
      } else {
        y = Math.min(startRel.y, curY);
        h = clamp(Math.abs(curY - startRel.y), 0.022, 0.10);
      }
      draftEl.style.left = (x * 100).toFixed(2) + '%';
      draftEl.style.top = (y * 100).toFixed(2) + '%';
      draftEl.style.width = (w * 100).toFixed(2) + '%';
      draftEl.style.height = (h * 100).toFixed(2) + '%';
    });

    function finishDrag(e) {
      if (!dragging) return;
      dragging = false;
      if (draftEl && draftEl.parentNode) draftEl.parentNode.removeChild(draftEl);
      draftEl = null;

      var rect = img.getBoundingClientRect();
      var distPx = startClient ? Math.hypot(e.clientX - startClient.x, e.clientY - startClient.y) : 0;
      if (!rect.width || !rect.height || distPx < 10) return;

      _justDragged = true;
      setTimeout(function () { _justDragged = false; }, 120);

      var curX = clamp((e.clientX - rect.left) / rect.width, 0.01, 0.99);
      var curY = clamp((e.clientY - rect.top) / rect.height, 0.01, 0.99);
      var dyPx = Math.abs(e.clientY - startClient.y);

      var x = round3(Math.min(startRel.x, curX));
      var w = round3(Math.max(0.03, Math.abs(curX - startRel.x)));
      var y, h;
      if (dyPx < 12) {
        h = 0.030;
        y = round3(clamp(startRel.y - h / 2, 0.01, 0.96));
      } else {
        y = round3(Math.min(startRel.y, curY));
        h = round3(clamp(Math.abs(curY - startRel.y), 0.022, 0.10));
      }

      if (!Array.isArray(songEntry.markers)) songEntry.markers = [];
      var tag = String(selectedMarkTag || '').trim() || '主歌';
      var newHl = { x: x, y: y, w: w, h: h };
      var found = null;
      var bestDy = Infinity;
      for (var i = 0; i < songEntry.markers.length; i++) {
        var curM = songEntry.markers[i];
        if ((curM.tag || '').toLowerCase() === tag.toLowerCase()) {
          var dy = Math.abs((Number(curM.y) || 0) - (y + h / 2));
          if (dy < bestDy) { bestDy = dy; found = curM; }
        }
      }
      var createdMarker = false;
      if (!found) {
        found = { tag: tag, x: 0.012, y: round3(clamp(y + h / 2, 0.03, 0.97)), hls: [] };
        songEntry.markers.push(found);
        createdMarker = true;
      }
      if (!Array.isArray(found.hls)) found.hls = [];
      if (found.hl && Number(found.hl.w) > 0 && Number(found.hl.h) > 0) {
        found.hls.push(found.hl);
      }
      delete found.hl;
      found.hls.push(newHl);
      pushUndo(songEntry, { type: 'hl', marker: found, hl: newHl, createdMarker: createdMarker });

      renderScoreOverlays(stage, songEntry, onChanged);
      if (onChanged) onChanged();
      showToast('已用荧光笔划出「' + formatSectionTag(tag) + '」（可继续划多行）');
    }

    stage.addEventListener('pointerup', finishDrag);
    stage.addEventListener('pointercancel', function () {
      dragging = false;
      if (draftEl && draftEl.parentNode) draftEl.parentNode.removeChild(draftEl);
      draftEl = null;
    });
  }

  function applyDefaultTargetKey(wrapRoot, songEntry) {
    if (!wrapRoot || !songEntry || !songEntry.targetKey || songEntry.targetKey === (songEntry.key || '')) return;
    if (wrapRoot.__weTargetKeyApplied) return;
    if (!wrapRoot.isConnected || wrapRoot.offsetWidth <= 0) return;
    wrapRoot.__weTargetKeyApplied = true;

    if (!wrapRoot.querySelector('.we-target-key-banner')) {
      var banner = el('div', {
        class: 'we-target-key-banner',
        text: '已自动移调至 1 = ' + songEntry.targetKey + '（曲库原调 ' + (songEntry.key || '') + '）'
      });
      var swPanelEl = wrapRoot.querySelector('.sw-panel');
      if (swPanelEl && swPanelEl.parentNode === wrapRoot) {
        wrapRoot.insertBefore(banner, swPanelEl);
      } else {
        wrapRoot.appendChild(banner);
      }
    }

    var normKey = function (k) {
      return String(k || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
    };
    var targetKey = normKey(songEntry.targetKey);
    var btns = wrapRoot.querySelectorAll('.sw-kg:not(.sw-key-actions) .sw-kb');
    var matchBtn = null;
    for (var i = 0; i < btns.length; i++) {
      if (normKey(btns[i].textContent) === targetKey) { matchBtn = btns[i]; break; }
    }
    if (!matchBtn) {
      var enhBtn = wrapRoot.querySelectorAll('.sw-key-actions .sw-kb')[3];
      if (enhBtn) enhBtn.click();
      btns = wrapRoot.querySelectorAll('.sw-kg:not(.sw-key-actions) .sw-kb');
      for (var j = 0; j < btns.length; j++) {
        if (normKey(btns[j].textContent) === targetKey) { matchBtn = btns[j]; break; }
      }
    }
    if (matchBtn) matchBtn.click();

    var tog = wrapRoot.querySelector('.sw-tog');
    var panel = wrapRoot.querySelector('.sw-panel');
    if (tog && panel && !panel.classList.contains('open')) tog.click();

    if (panel && panel.classList.contains('open')) {
      requestAnimationFrame(function () {
        if (!wrapRoot.isConnected) return;
        panel.classList.remove('we-fitting');
        var pg = panel.querySelector('.sw-page');
        var lb = panel.querySelector('.sw-lb');
        if ((pg && pg.classList.contains('is-fitting')) || panel.offsetHeight < 40) {
          if (pg) pg.classList.remove('is-fitting');
          try { window.dispatchEvent(new Event('resize')); } catch (_) {}
        }
        if (lb && lb.__weSyncBadges) lb.__weSyncBadges();
      });
    }
  }

  function renderNotesCard(wrapRoot, scoreBox, songEntry) {
    if (!wrapRoot || !songEntry || !songEntry.notesCard || wrapRoot.querySelector('.we-extra-card')) return;
    var nc = songEntry.notesCard;
    var card = div('we-extra-card');
    if (nc.title) card.appendChild(el('p', { class: 'we-extra-title', text: nc.title }));
    var grid = div('we-extra-grid');
    (nc.sections || []).forEach(function (sec) {
      if (!sec) return;
      var col = div('we-extra-sec');
      if (sec.label) col.appendChild(el('p', { class: 'we-extra-sec-lbl', text: sec.label }));
      var linesText = Array.isArray(sec.lines) ? sec.lines.join('\n') : String(sec.lines || '');
      if (linesText) col.appendChild(el('p', { class: 'we-extra-lines', text: linesText }));
      grid.appendChild(col);
    });
    card.appendChild(grid);
    if (scoreBox && scoreBox.parentNode === wrapRoot) {
      wrapRoot.insertBefore(card, scoreBox);
    } else {
      wrapRoot.appendChild(card);
    }
  }

  function attachScoreAnnotations(hostEl, songEntry, onChanged) {
    var scoreBox = hostEl.querySelector('.sw-score');
    var wrapRoot = hostEl.querySelector('.sw-wrap') || hostEl;
    renderNotesCard(wrapRoot, scoreBox, songEntry);
    if (scoreBox) {
      // 在简谱标题栏注入「手写笔记」与「暗色谱面」开关
      var scoreTop = scoreBox.querySelector('.sw-score-top');
      if (scoreTop) {
        var topActs = scoreTop.querySelector('.we-score-top-acts');
        if (!topActs) {
          topActs = div('we-score-top-acts');
          scoreTop.insertBefore(topActs, scoreTop.lastElementChild);
        }
        if ((resolveNotesImgUrl(songEntry) || (songEntry.notes && songEntry.notes.length)) && !topActs.querySelector('.we-notes-btn')) {
          var notesBtn = el('button', {
            class: 'we-score-dark-btn we-notes-btn' + (showNotesMode ? ' on' : ''),
            type: 'button',
            text: showNotesMode ? '编曲笔记 开' : '编曲笔记 关'
          });
          notesBtn.addEventListener('click', toggleShowNotes);
          topActs.appendChild(notesBtn);
        }
        if (!topActs.querySelector('.we-score-dark-btn:not(.we-notes-btn)')) {
          var darkBtn = el('button', {
            class: 'we-score-dark-btn' + (darkScoreMode ? ' on' : ''),
            type: 'button',
            text: darkScoreMode ? '亮色谱面' : '暗色谱面'
          });
          darkBtn.addEventListener('click', function () {
            darkScoreMode = !darkScoreMode;
            try { localStorage.setItem('we-dark-score', darkScoreMode ? '1' : '0'); } catch (_) {}
            Array.prototype.forEach.call(ROOT.querySelectorAll('.we-score-stage'), function (st) {
              st.classList.toggle('is-dark-score', darkScoreMode);
            });
            Array.prototype.forEach.call(ROOT.querySelectorAll('.we-score-dark-btn:not(.we-notes-btn)'), function (b) {
              b.classList.toggle('on', darkScoreMode);
              b.textContent = darkScoreMode ? '亮色谱面' : '暗色谱面';
            });
          });
          topActs.appendChild(darkBtn);
        }
      }

      var img = scoreBox.querySelector('img:not(.we-notes-overlay)');
      if (img) {
        img.decoding = 'async';
        var stage = img.closest('.we-score-stage');
        if (!stage) {
          stage = div('we-score-stage');
          img.parentNode.insertBefore(stage, img);
          stage.appendChild(img);
          bindStagePointerDrag(stage, img, songEntry, onChanged);

          stage.addEventListener('click', function (e) {
            if (_justDragged) { e.preventDefault(); e.stopPropagation(); return; }

            if (markMode) {
              if (e.target.closest('.we-marker') || e.target.closest('.we-hl-band')) return;
              e.preventDefault();
              e.stopPropagation();
              if (markTool !== 'marker') return;

              var rect = img.getBoundingClientRect();
              if (!rect.width || !rect.height) return;
              var x = round3(clamp((e.clientX - rect.left) / rect.width, 0.01, 0.96));
              var y = round3(clamp((e.clientY - rect.top) / rect.height, 0.02, 0.98));
              if (!Array.isArray(songEntry.markers)) songEntry.markers = [];

              var tag = String(selectedMarkTag || '').trim() || '主歌';
              var newMarker = { tag: tag, x: x, y: y };
              songEntry.markers.push(newMarker);
              pushUndo(songEntry, { type: 'marker', marker: newMarker });

              renderScoreOverlays(stage, songEntry, onChanged);
              if (onChanged) onChanged();
              showToast('已放置「' + formatSectionTag(tag) + '」标牌');
              return;
            }

            e.preventDefault();
            e.stopPropagation();
            if (img.currentSrc || img.src) _songScoreImgCache[songEntry.id] = img.currentSrc || img.src;
            openScoreGallery(songEntry);
          }, true);
        }

        stage.classList.toggle('is-marking', markMode);
        stage.classList.toggle('tool-marker', markMode && markTool === 'marker');
        stage.classList.toggle('tool-hl', markMode && markTool === 'hl');
        stage.classList.toggle('is-dark-score', darkScoreMode);
        renderScoreOverlays(stage, songEntry, onChanged);
        ensureNotesOverlay(stage, songEntry);
      }
    }

    observeTransposeLines(hostEl, songEntry);
    applyDefaultTargetKey(wrapRoot, songEntry);
  }

  /* ══════════════ 吸顶编曲顺序条（原地更新 DOM，保持 sticky 稳固）══════════════ */
  function fillOrderSticky(sticky, songEntry, onToggleMarkMode) {
    sticky.innerHTML = '';
    var order = songEntry.order || [];
    var legend = normalizeLegendList(songEntry.legend);
    var markers = songEntry.markers || [];
    var hasAnyMark = !!(order.length || legend.length || markers.length || markMode);

    var head = div('we-order-head');
    head.appendChild(el('span', { class: 'we-order-title', text: '演唱顺序' }));

    if (!hasAnyMark) {
      if (songEntry.note) {
        head.appendChild(el('span', { class: 'we-note-pill' }, [
          el('span', { class: 'we-note-dot' }),
          document.createTextNode(songEntry.note)
        ]));
      } else {
        head.appendChild(el('span', { class: 'we-order-empty', text: '演唱顺序待定' }));
      }
    }

    var markBtn = el('button', {
      class: 'we-mark-toggle' + (markMode ? ' on' : ''),
      type: 'button',
      text: markMode ? '完成标注' : '标段落 / 荧光笔'
    });
    markBtn.addEventListener('click', onToggleMarkMode);
    head.appendChild(markBtn);
    sticky.appendChild(head);

    if (order.length) {
      var chain = div('we-order-chain');
      order.forEach(function (step, idx) {
        if (idx > 0) chain.appendChild(el('span', { class: 'we-ord-arrow', text: '→' }));
        var p = parseOrderToken(step);
        var pill = el('button', {
          class: 'we-ord-pill we-tone-' + partTone(p.base),
          type: 'button',
          title: '定位到 ' + formatSectionTag(p.base) + ' 段与起唱歌词'
        });
        pill.appendChild(document.createTextNode(formatSectionTag(p.tag)));
        if (p.dyn) {
          pill.appendChild(el('span', { class: 'we-dyn ' + dynClass(p.dyn), text: p.dyn }));
        }
        pill.addEventListener('click', function () {
          var host = ROOT.querySelector('.we-song-panel.is-active .we-song-host');
          if (!host) return;
          var targetKey = p.base.toLowerCase();
          var targetZh = formatSectionTag(p.base).toLowerCase();
          var matchTag = function (tagStr) {
            var t = String(tagStr || '').trim();
            if (!t) return false;
            return t.toLowerCase() === targetKey || formatSectionTag(t).toLowerCase() === targetZh;
          };
          var matchedBadges = [];
          var badges = host.querySelectorAll('.we-marker');
          for (var i = 0; i < badges.length; i++) {
            if (matchTag(badges[i].getAttribute('data-tag'))) matchedBadges.push(badges[i]);
          }
          var matchedBands = [];
          var bands = host.querySelectorAll('.we-hl-band');
          for (var j = 0; j < bands.length; j++) {
            if (matchTag(bands[j].dataset.tag)) matchedBands.push(bands[j]);
          }
          var targets = matchedBands.concat(matchedBadges);
          if (targets.length) {
            (matchedBands[0] || matchedBadges[0]).scrollIntoView({ behavior: 'smooth', block: 'center' });
            targets.forEach(function (elm) {
              elm.classList.remove('pulse');
              void elm.offsetWidth;
              elm.classList.add('pulse');
            });
          } else {
            showToast('这首暂未在谱图上标出「' + formatSectionTag(p.base) + '」位置');
          }
        });
        chain.appendChild(pill);
      });
      sticky.appendChild(chain);
    }

    if (legend.length) {
      var legEl = div('we-legend');
      legend.forEach(function (item) {
        var row = div('we-legend-item');
        row.appendChild(el('span', {
          class: 'we-legend-dot we-tone-' + partTone(item.tag),
          text: formatSectionTag(item.tag)
        }));
        row.appendChild(el('span', { text: item.text || '' }));
        legEl.appendChild(row);
      });
      sticky.appendChild(legEl);
    }

    if (hasAnyMark && songEntry.note) {
      sticky.appendChild(el('p', { class: 'we-order-note' }, [
        el('span', { class: 'we-note-dot' }),
        document.createTextNode(songEntry.note)
      ]));
    }
  }

  function buildMarkToolbar(songEntry, onRefreshOrderUI, onToggleMarkMode, onSyncHost) {
    var bar = div('we-mark-bar');

    var r1 = div('we-mark-row');
    r1.appendChild(el('span', { class: 'we-mark-lbl', text: '演唱顺序:' }));
    var orderInput = el('input', {
      class: 'we-mark-input order-in',
      type: 'text',
      value: (songEntry.order || []).join(' → '),
      placeholder: '例如: 前奏 轻柔 → 主歌 中等 → 副歌×2 强 → 桥段 强烈'
    });
    function applyOrder() {
      songEntry.order = parseOrderInput(orderInput.value);
      orderInput.value = songEntry.order.join(' → ');
      onRefreshOrderUI();
      showToast('已更新演唱顺序');
    }
    orderInput.addEventListener('change', applyOrder);
    var applyBtn = el('button', { class: 'we-mark-act', type: 'button', text: '应用' });
    applyBtn.addEventListener('click', applyOrder);
    r1.appendChild(orderInput);
    r1.appendChild(applyBtn);
    bar.appendChild(r1);

    var tipEl = el('p', { class: 'we-mark-tip' });
    function updateTip() {
      if (songEntry.pending) {
        tipEl.textContent = '本首暂缺歌谱文件，可先编辑上方顺序并复制 JSON。';
      } else if (markTool === 'hl') {
        tipEl.textContent = '按住并横向拖动鼠标/手指，用荧光笔划出「' + formatSectionTag(selectedMarkTag) + '」歌词（可连续划多行）；点击已有荧光笔可清除。';
      } else {
        tipEl.textContent = '点击下方简谱放置「' + formatSectionTag(selectedMarkTag) + '」标牌（可同一段落放多处）；点击已有标牌可删除。';
      }
    }

    if (!songEntry.pending) {
      var r2 = div('we-mark-row');
      r2.appendChild(el('span', { class: 'we-mark-lbl', text: '工具:' }));
      var btnMarkerTool = el('button', {
        class: 'we-tool-btn' + (markTool === 'marker' ? ' on' : ''),
        type: 'button',
        text: '放标牌'
      });
      var btnHlTool = el('button', {
        class: 'we-tool-btn' + (markTool === 'hl' ? ' on' : ''),
        type: 'button',
        text: '荧光笔划歌词'
      });
      btnMarkerTool.addEventListener('click', function () {
        markTool = 'marker';
        btnMarkerTool.classList.add('on');
        btnHlTool.classList.remove('on');
        updateTip();
        onSyncHost();
      });
      btnHlTool.addEventListener('click', function () {
        markTool = 'hl';
        btnHlTool.classList.add('on');
        btnMarkerTool.classList.remove('on');
        updateTip();
        onSyncHost();
      });
      r2.appendChild(btnMarkerTool);
      r2.appendChild(btnHlTool);

      r2.appendChild(el('span', { class: 'we-mark-lbl', text: '段落:' }));
      var tagListWrap = div('we-mark-row');
      tagListWrap.style.display = 'inline-flex';
      var tagButtons = [];
      var tagButtonKeys = Object.create(null);
      var customInput = el('input', {
        class: 'we-mark-input short',
        type: 'text',
        placeholder: '自定义如 主歌2'
      });
      var addCustomBtn = el('button', { class: 'we-mark-act', type: 'button', text: '+ 添加' });

      function syncTagActiveUi(fromCustomInput) {
        var curLow = String(selectedMarkTag || '').trim().toLowerCase();
        tagButtons.forEach(function (b) {
          b.classList.toggle('on', !fromCustomInput && (b.dataset.tagVal || '').toLowerCase() === curLow);
        });
        customInput.classList.toggle('is-active', !!fromCustomInput);
      }

      function appendTagButton(tagVal) {
        var clean = String(tagVal || '').trim();
        if (!clean) return null;
        var low = clean.toLowerCase();
        if (tagButtonKeys[low]) return tagButtonKeys[low];

        var btn = el('button', {
          class: 'we-tag-btn we-tone-' + partTone(clean),
          type: 'button',
          text: formatSectionTag(clean)
        });
        btn.dataset.tagVal = clean;
        btn.addEventListener('click', function () {
          selectedMarkTag = clean;
          syncTagActiveUi(false);
          updateTip();
        });
        tagButtonKeys[low] = btn;
        tagButtons.push(btn);
        tagListWrap.appendChild(btn);
        return btn;
      }

      DEFAULT_TAGS.forEach(appendTagButton);
      customMarkTags.forEach(appendTagButton);
      (songEntry.markers || []).forEach(function (m) {
        if (m && m.tag) appendTagButton(String(m.tag).trim());
      });
      (songEntry.order || []).forEach(function (step) {
        var base = normalizeBaseTag(step);
        if (base) appendTagButton(base);
      });
      if (selectedMarkTag) appendTagButton(selectedMarkTag);
      r2.appendChild(tagListWrap);

      function applyCustomTyping() {
        var raw = String(customInput.value || '').trim();
        if (!raw) {
          customInput.classList.remove('is-active');
          return;
        }
        selectedMarkTag = raw;
        syncTagActiveUi(true);
        updateTip();
      }

      function commitCustomTag() {
        var raw = String(customInput.value || '').trim();
        if (!raw) {
          customInput.focus();
          showToast('请先输入段落名称，如 主歌2 或 祷告');
          return;
        }
        var exists = customMarkTags.some(function (t) { return t.toLowerCase() === raw.toLowerCase(); });
        if (!exists) customMarkTags.push(raw);
        appendTagButton(raw);
        selectedMarkTag = raw;
        customInput.value = '';
        syncTagActiveUi(false);
        updateTip();
        showToast('已选用自定义段落「' + formatSectionTag(raw) + '」');
      }

      customInput.addEventListener('input', applyCustomTyping);
      customInput.addEventListener('focus', applyCustomTyping);
      customInput.addEventListener('click', applyCustomTyping);
      customInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitCustomTag();
        }
      });
      addCustomBtn.addEventListener('click', commitCustomTag);

      r2.appendChild(customInput);
      r2.appendChild(addCustomBtn);
      bar.appendChild(r2);
      syncTagActiveUi(false);
    }

    var r3 = div('we-mark-row');
    if (!songEntry.pending) {
      var undoBtn = el('button', { class: 'we-mark-act', type: 'button', text: '撤销' });
      undoBtn.addEventListener('click', function () {
        var stack = _undoStacks.get(songEntry);
        while (stack && stack.length) {
          var op = stack.pop();
          if (op.type === 'hl' && op.marker && Array.isArray(op.marker.hls)) {
            var hi = op.marker.hls.indexOf(op.hl);
            if (hi >= 0) {
              op.marker.hls.splice(hi, 1);
              if (!op.marker.hls.length) delete op.marker.hls;
              if (op.createdMarker && !op.marker.hls && !op.marker.hl && Array.isArray(songEntry.markers)) {
                var mi = songEntry.markers.indexOf(op.marker);
                if (mi >= 0) songEntry.markers.splice(mi, 1);
              }
              onSyncHost();
              showToast('已撤销一处「' + formatSectionTag(op.marker.tag) + '」荧光笔');
              return;
            }
          } else if (op.type === 'marker' && Array.isArray(songEntry.markers)) {
            var idx = songEntry.markers.indexOf(op.marker);
            if (idx >= 0) {
              songEntry.markers.splice(idx, 1);
              onSyncHost();
              showToast('已撤销「' + formatSectionTag(op.marker.tag) + '」标牌');
              return;
            }
          }
        }
        if (songEntry.markers && songEntry.markers.length) {
          var removed = songEntry.markers.pop();
          onSyncHost();
          showToast('已撤销「' + formatSectionTag(removed.tag) + '」');
        }
      });
      var clearBtn = el('button', { class: 'we-mark-act', type: 'button', text: '清空标注' });
      clearBtn.addEventListener('click', function () {
        songEntry.markers = [];
        _undoStacks.delete(songEntry);
        onSyncHost();
        showToast('已清空本首图上标注');
      });
      r3.appendChild(undoBtn);
      r3.appendChild(clearBtn);
    }

    var dlAllBtn = el('button', { class: 'we-mark-act primary', type: 'button', text: '下载整份 JSON' });
    dlAllBtn.addEventListener('click', function () {
      var fname = (currentWorshipId || (W && W.id) || 'worship') + '.json';
      downloadJsonFile(fname, W);
    });
    var copySongBtn = el('button', { class: 'we-mark-act', type: 'button', text: '复制本首 JSON' });
    copySongBtn.addEventListener('click', function () {
      copyText(JSON.stringify(songEntry, null, 2), '已复制本首 JSON（粘贴到仓库后所有人同步可见）');
    });
    var copyAllBtn = el('button', { class: 'we-mark-act', type: 'button', text: '复制整份营会 JSON' });
    copyAllBtn.addEventListener('click', function () {
      copyText(JSON.stringify(W, null, 2), '已复制整份营会 JSON（粘贴到仓库后所有人同步可见）');
    });
    var exitBtn = el('button', { class: 'we-mark-act', type: 'button', text: '退出标注' });
    exitBtn.addEventListener('click', onToggleMarkMode);

    r3.appendChild(dlAllBtn);
    r3.appendChild(copyAllBtn);
    r3.appendChild(copySongBtn);
    r3.appendChild(exitBtn);
    bar.appendChild(r3);

    updateTip();
    bar.appendChild(tipEl);
    return bar;
  }

  /* ══════════════ 暂缺歌曲占位卡 ══════════════ */
  function buildPendingSongCard(songEntry) {
    var box = div('we-pending-card');
    box.appendChild(el('h3', { class: 'we-pending-title', text: songEntry.title || songEntry.id || '待定诗歌' }));
    var meta = [
      songEntry.artist,
      songEntry.key ? ('1 = ' + songEntry.key) : '',
      songEntry.bpm ? ('♩ = ' + songEntry.bpm) : ''
    ].filter(Boolean).join(' · ');
    if (meta) box.appendChild(el('p', { class: 'we-pending-meta', text: meta }));
    box.appendChild(el('span', {
      class: 'we-pending-note',
      text: songEntry.pendingNote || '尚未录入诗歌库（CYE04/songs）；确认采用后补录音频与移调谱即可完整显示'
    }));

    if (songEntry.scoreImg) {
      var scoreBox = div('sw-score');
      scoreBox.style.marginTop = '16px';
      var stage = div('we-score-stage' + (darkScoreMode ? ' is-dark-score' : '') + (showNotesMode ? '' : ' is-notes-hidden'));
      stage.appendChild(el('img', { src: songEntry.scoreImg, alt: songEntry.title || '简谱' }));
      ensureNotesOverlay(stage, songEntry);
      scoreBox.appendChild(stage);
      box.appendChild(scoreBox);
    }
    return box;
  }

  /* ══════════════ 主页面构建 ══════════════ */
  function buildPage() {
    var page = div('we-page');
    var sessionsWrap = div('we-sess-tabs');
    var workspace = el('section', { id: 'we-workspace', class: 'we-workspace' });
    var schEl = null;

    var dock = div('we-dock');
    var prevBtn = el('button', { class: 'we-dock-btn', type: 'button', text: '‹ 上一首' });
    var curLbl = el('span', { class: 'we-dock-cur' });
    var nextBtn = el('button', { class: 'we-dock-btn', type: 'button', text: '下一首 ›' });
    var focusBtn = el('button', { class: 'we-dock-btn', type: 'button', text: '专注' });
    dock.appendChild(prevBtn);
    dock.appendChild(curLbl);
    dock.appendChild(nextBtn);
    dock.appendChild(div('we-dock-sep'));
    dock.appendChild(focusBtn);

    function selectSession(sessionId) {
      var sess = findSession(sessionId);
      if (!sess) return;
      pauseAllAudio();
      activeSessionId = sess.id;
      activeSongIdx = 0;
      renderNavAndTabs();
      mountSession();
    }

    function buildSessionDayMap() {
      var map = {};
      var days = Array.isArray(W.scheduleDays) ? W.scheduleDays : [];
      days.forEach(function (d) {
        if (!d || !Array.isArray(d.items)) return;
        var fullLabel = d.label || '';
        var shortLabel = fullLabel.replace(/^\d+月(\d+)号?$/, '$1日');
        d.items.forEach(function (it) {
          if (it && it.ref && it.ref.type === 'worship' && it.ref.id) {
            map[it.ref.id] = { full: fullLabel, short: shortLabel };
          }
        });
      });
      return map;
    }

    function renderNavAndTabs() {
      sessionsWrap.innerHTML = '';
      var dayMap = buildSessionDayMap();
      var sessList = W.sessions || [];
      sessionsWrap.style.setProperty('--sess-cols', String((sessList.length === 10 || sessList.length === 5) ? 5 : Math.min(4, Math.max(1, sessList.length))));
      sessList.forEach(function (sess) {
        var songs = sess.songs || [];
        var isAct = sess.id === activeSessionId;
        var rawLabel = String(sess.label || sess.id || '').trim();
        var mTeam = rawLabel.match(/^(.*?)\s+([A-Z]{2,4})$/);
        var baseName = (mTeam ? mTeam[1] : rawLabel).replace(/([\u4e00-\u9fff])(\d+)/g, '$1 $2');
        var teamCode = extractSessionTeam(sess);
        var tLow = teamCode ? teamCode.toLowerCase() : '';
        var startTime = String(sess.time || '').split(/[-–—]/)[0].trim();
        var dayInfo = dayMap[sess.id] || null;
        var dayShort = dayInfo ? dayInfo.short : '';

        var tab = el('button', {
          class: 'we-sess-tab' + (isAct ? ' active' : ''),
          type: 'button'
        });
        if (tLow) tab.setAttribute('data-team', tLow);
        var topRow = div('t-top');
        topRow.appendChild(el('span', { class: 't-name', text: baseName }));
        if (teamCode) {
          topRow.appendChild(el('span', { class: 't-team' + teamColorClass(teamCode), text: teamCode }));
        }
        tab.appendChild(topRow);
        tab.appendChild(el('span', {
          class: 't-meta',
          text: [dayShort ? (dayShort + (startTime ? ' ' + startTime : '')) : startTime, songs.length + '首'].filter(Boolean).join(' · ')
        }));
        tab.addEventListener('click', function () { selectSession(sess.id); });
        sessionsWrap.appendChild(tab);
      });
    }

    function updateDock() {
      var sess = findSession(activeSessionId);
      var songs = (sess && sess.songs) || [];
      var cur = songs[activeSongIdx];
      prevBtn.disabled = activeSongIdx <= 0;
      nextBtn.disabled = !songs.length || activeSongIdx >= songs.length - 1;
      curLbl.textContent = cur
        ? ((activeSongIdx + 1 < 10 ? '0' : '') + (activeSongIdx + 1) + ' ' + (cur.title || cur.id))
        : '';
      focusBtn.classList.toggle('focus-on', focusMode);
      focusBtn.textContent = focusMode ? '退出专注' : '专注';
    }

    var sessionView = null;

    prevBtn.addEventListener('click', function () {
      if (activeSongIdx > 0) switchSong(activeSongIdx - 1, { animate: true, scroll: true });
    });
    nextBtn.addEventListener('click', function () {
      var sess = findSession(activeSessionId);
      var songs = (sess && sess.songs) || [];
      if (activeSongIdx < songs.length - 1) switchSong(activeSongIdx + 1, { animate: true, scroll: true });
    });
    focusBtn.addEventListener('click', function () {
      focusMode = !focusMode;
      page.classList.toggle('we-focus-mode', focusMode);
      updateDock();
    });

    function loadSongPanel(sess, idx) {
      if (!sessionView || sessionView.sess !== sess) return Promise.resolve();
      var entry = sessionView.panels[idx];
      if (!entry) return Promise.resolve();
      var panel = entry.panel;
      var songHost = entry.host;
      var song = entry.song;

      if (panel.dataset.state === 'ready' || panel.dataset.state === 'loading') {
        if (panel.dataset.state === 'ready') {
          attachScoreAnnotations(songHost, song, function () {
            var lb = songHost.querySelector('.sw-lb');
            if (lb && lb.__weSyncBadges) lb.__weSyncBadges();
          });
        }
        return Promise.resolve();
      }

      function syncPanelAnnotations() {
        attachAudioTransposeBar(songHost, song);
        attachScoreAnnotations(songHost, song, function () {
          var lb = songHost.querySelector('.sw-lb');
          if (lb && lb.__weSyncBadges) lb.__weSyncBadges();
        });
      }

      if (song.pending) {
        panel.dataset.state = 'ready';
        songHost.innerHTML = '';
        songHost.appendChild(buildPendingSongCard(song));
        syncPanelAnnotations();
        return Promise.resolve();
      }

      var cKey = songCacheKey(sess.id, idx, song.id);
      if (_songHostCache[cKey]) {
        panel.dataset.state = 'ready';
        songHost.innerHTML = '';
        songHost.appendChild(_songHostCache[cKey]);
        syncPanelAnnotations();
        return Promise.resolve();
      }

      panel.dataset.state = 'loading';
      songHost.innerHTML = '<div class="we-loading"><div class="big">🎵</div><div>正在加载《' +
        (song.title || song.id) + '》…</div></div>';

      return ensureYouthEngine()
        .then(function () { return window.YouthEngine.buildSongSet([song.id]); })
        .then(function (songSetEl) {
          _songHostCache[cKey] = songSetEl;
          if (!panel.isConnected || findSession(activeSessionId) !== sess) return;
          panel.dataset.state = 'ready';
          songHost.innerHTML = '';
          songHost.appendChild(songSetEl);
          syncPanelAnnotations();
        })
        .catch(function (err) {
          panel.dataset.state = 'error';
          songHost.innerHTML = '<div class="we-error"><div class="big">!</div><div>诗歌加载失败：' +
            err.message + '</div></div>';
          console.error('[WorshipEngine]', err);
        });
    }

    function schedulePreloadSiblings(sess, firstIdx) {
      var songs = sess.songs || [];
      var idxList = [];
      songs.forEach(function (_, idx) {
        if (idx !== firstIdx) idxList.push(idx);
      });
      if (!idxList.length) return;
      function enqueueNext(pos) {
        if (pos >= idxList.length || findSession(activeSessionId) !== sess) return;
        var run = function () {
          if (findSession(activeSessionId) !== sess) return;
          loadSongPanel(sess, idxList[pos]);
          setTimeout(function () { enqueueNext(pos + 1); }, 600);
        };
        if (typeof window.requestIdleCallback === 'function') {
          window.requestIdleCallback(run, { timeout: 1500 });
        } else {
          setTimeout(run, 600);
        }
      }
      setTimeout(function () { enqueueNext(0); }, 900);
    }

    function syncOrderAndMarkUI() {
      if (!sessionView) return;
      var curEntry = sessionView.panels[activeSongIdx];
      if (!curEntry) return;
      var curSong = curEntry.song;
      var curHost = curEntry.host;

      function syncActiveHost() {
        if (curEntry.panel.dataset.state !== 'ready') return;
        attachAudioTransposeBar(curHost, curSong);
        attachScoreAnnotations(curHost, curSong, function () {
          var lb = curHost.querySelector('.sw-lb');
          if (lb && lb.__weSyncBadges) lb.__weSyncBadges();
        });
      }

      fillOrderSticky(
        sessionView.stickyOrderEl,
        curSong,
        function () {
          markMode = !markMode;
          syncOrderAndMarkUI();
          syncActiveHost();
        }
      );

      sessionView.markBarSlot.innerHTML = '';
      if (markMode) {
        sessionView.markBarSlot.appendChild(buildMarkToolbar(
          curSong,
          syncOrderAndMarkUI,
          function () {
            markMode = !markMode;
            syncOrderAndMarkUI();
            syncActiveHost();
          },
          syncActiveHost
        ));
      }
    }

    function switchSong(nextIdx, opts) {
      opts = opts || {};
      if (!sessionView) return;
      var panels = sessionView.panels;
      if (!panels.length) return;
      var bounded = clamp(nextIdx, 0, panels.length - 1);
      var prevIdx = activeSongIdx;
      var dir = bounded > prevIdx ? 'next' : 'prev';

      if (bounded !== prevIdx) pauseAllAudio();
      activeSongIdx = bounded;

      sessionView.pills.forEach(function (pill, idx) {
        pill.classList.toggle('active', idx === bounded);
      });

      panels.forEach(function (entry, idx) {
        var p = entry.panel;
        p.classList.remove('enter-next', 'enter-prev');
        if (idx === bounded) {
          p.classList.add('is-active');
          if (opts.animate !== false && bounded !== prevIdx) {
            void p.offsetWidth;
            p.classList.add(dir === 'next' ? 'enter-next' : 'enter-prev');
          }
        } else {
          p.classList.remove('is-active');
        }
      });

      syncOrderAndMarkUI();
      updateDock();
      loadSongPanel(sessionView.sess, bounded);
      var activePanelEntry = panels[bounded];
      if (activePanelEntry && activePanelEntry.host) {
        Array.prototype.forEach.call(activePanelEntry.host.querySelectorAll('audio'), function (a) {
          if (a.preload === 'none') a.preload = 'metadata';
        });
        var openSwPanel = activePanelEntry.host.querySelector('.sw-panel.open');
        if (openSwPanel) {
          requestAnimationFrame(function () {
            if (!openSwPanel.isConnected) return;
            openSwPanel.classList.remove('we-fitting');
            var pg = openSwPanel.querySelector('.sw-page');
            if (pg) pg.classList.remove('is-fitting');
            try { window.dispatchEvent(new Event('resize')); } catch (_) {}
            var lb = openSwPanel.querySelector('.sw-lb');
            if (lb && lb.__weSyncBadges) lb.__weSyncBadges();
          });
        }
      }

      if (opts.scroll) {
        var wsRect = workspace.getBoundingClientRect();
        if (wsRect.top < -12) {
          window.scrollTo({ top: Math.max(0, wsRect.top + window.scrollY - 6), behavior: 'smooth' });
        }
      }
    }

    function mountSession() {
      workspace.innerHTML = '';
      sessionView = null;

      var sess = findSession(activeSessionId);
      if (!sess) {
        workspace.removeAttribute('data-team');
        workspace.appendChild(el('p', { class: 'we-loading', text: '暂无敬拜场次' }));
        updateDock();
        return;
      }

      var sessTeamLow = extractSessionTeam(sess).toLowerCase();
      if (sessTeamLow) workspace.setAttribute('data-team', sessTeamLow);
      else workspace.removeAttribute('data-team');

      var dayMap = buildSessionDayMap();
      var dayInfo = dayMap[sess.id];
      var sessBanner = [dayInfo ? dayInfo.full : '', sess.time, sess.note].filter(Boolean).join(' · ');
      if (sessBanner) workspace.appendChild(el('p', { class: 'we-sess-note', text: sessBanner }));

      var songs = sess.songs || [];
      if (!songs.length) {
        workspace.appendChild(el('p', { class: 'we-loading', text: '本场诗歌待定 🙏' }));
        updateDock();
        return;
      }
      if (activeSongIdx >= songs.length) activeSongIdx = 0;

      var setlist = div('we-setlist');
      var pills = [];
      songs.forEach(function (song, idx) {
        var pill = el('button', {
          class: 'we-song-pill' + (idx === activeSongIdx ? ' active' : ''),
          type: 'button'
        });
        pill.appendChild(el('span', { class: 'we-song-num', text: (idx + 1 < 10 ? '0' : '') + (idx + 1) }));
        pill.appendChild(el('span', { text: song.title || song.id }));
        var pillKey = song.targetKey || song.key;
        if (pillKey) pill.appendChild(el('span', { class: 'we-song-key', text: pillKey }));
        if (song.targetKey && song.targetKey !== song.key) {
          pill.title = '曲库原调 ' + song.key + ' → 移调 ' + song.targetKey;
        }

        var copySpan = el('span', {
          class: 'we-song-copy',
          title: '复制歌名',
          html: '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>'
        });
        copySpan.addEventListener('click', function (e) {
          e.stopPropagation();
          copyText(song.title || song.id, '已复制歌名「' + (song.title || song.id) + '」');
        });
        pill.appendChild(copySpan);

        pill.addEventListener('click', function () {
          if (activeSongIdx === idx) return;
          switchSong(idx, { animate: true, scroll: false });
        });
        pills.push(pill);
        setlist.appendChild(pill);
      });
      workspace.appendChild(setlist);

      var stickyOrderEl = div('we-order-sticky');
      var markBarSlot = div('');
      var panelsWrap = div('we-panels-wrap');
      var panels = songs.map(function (song) {
        var panel = div('we-song-panel');
        var host = div('we-song-host');
        panel.appendChild(host);
        panelsWrap.appendChild(panel);
        return { song: song, panel: panel, host: host };
      });

      workspace.appendChild(stickyOrderEl);
      workspace.appendChild(markBarSlot);
      workspace.appendChild(panelsWrap);

      sessionView = {
        sess: sess,
        pills: pills,
        stickyOrderEl: stickyOrderEl,
        markBarSlot: markBarSlot,
        panels: panels
      };

      var initialIdx = activeSongIdx;
      switchSong(initialIdx, { animate: false, scroll: false });
      loadSongPanel(sess, initialIdx).then(function () {
        if (findSession(activeSessionId) === sess) schedulePreloadSiblings(sess, initialIdx);
      });
    }

    var mast = buildMasthead();
    page.appendChild(mast);

    schEl = buildSchedule(selectSession, openStudyModal);
    if (schEl) page.appendChild(schEl);
    var grpEl = buildGroups();
    if (grpEl) page.appendChild(grpEl);
    var studyEl = buildStudySection(openStudyModal);
    if (studyEl) page.appendChild(studyEl);
    page.appendChild(sessionsWrap);
    page.appendChild(workspace);
    page.appendChild(dock);

    _onGallerySyncSong = function (nextIdx) {
      if (nextIdx !== activeSongIdx) switchSong(nextIdx, { animate: true, scroll: false });
    };

    ROOT.appendChild(page);
    activeSessionId = pickInitialSessionId();
    renderNavAndTabs();
    mountSession();
  }

  /* ══════════════ 对外 API ══════════════ */
  window.WorshipEngine.render = function (worshipId, root) {
    if (!root) root = document.getElementById('we-root');
    if (!root) { console.error('[WorshipEngine] root element not found'); return; }
    ROOT = root;
    currentWorshipId = worshipId;
    _songHostCache = {};
    _songScoreImgCache = {};

    injectCSS();
    root.innerHTML = '<div class="we-loading"><div class="big">···</div><div>正在加载敬拜诗歌本…</div></div>';

    fetch(WE_BASE + '/worship/' + worshipId + '.json', { cache: 'no-cache' })
      .then(function (r) {
        if (!r.ok) throw new Error('敬拜数据不存在: ' + worshipId);
        return r.json();
      })
      .then(function (data) {
        W = data;
        root.innerHTML = '';
        buildPage();
      })
      .catch(function (err) {
        root.innerHTML = '<div class="we-error"><div class="big">!</div><div>' + err.message + '</div></div>';
        console.error('[WorshipEngine]', err);
      });
  };

})();
