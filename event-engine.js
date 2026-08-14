/**
 * event-engine.js v1.0
 * CECP 培灵会 / 特会渲染引擎（与 camp-engine.js 相互独立，互不影响）
 *
 * 使用方式（和读经营一样，只是换引擎和数据）：
 *   <div id="pe-root"></div>
 *   <script src="https://cye04.github.io/cecpspecialevent/event-engine.js"></script>
 *   <script>EventEngine.render('PDPeiLingHui2026', document.getElementById('pe-root'));</script>
 *
 * 数据文件：event/<id>.json（引擎与数据分离，下一次特会只需新增一个 JSON）。
 * 配色取自 2026 培灵会海报：深蓝标题 + 金色主题句 + 霞光渐层 + 底部黄条。
 * 本引擎不依赖 youth-engine / 和弦谱，页面里没有诗歌点击与背经文抽选。
 */

var PE_BASE = (function () {
  try {
    var cur = document.currentScript && document.currentScript.src ? new URL(document.currentScript.src, location.href) : null;
    if (cur) return cur.href.replace(/\/[^\/]*$/, '');
  } catch (_) {}
  return 'https://cye04.github.io/cecpspecialevent';
})();

window.EventEngine = {};

(function () {
  'use strict';

  var C = null, ROOT = null;

  /* ══════════════ DOM helpers ══════════════ */
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'class') e.className = attrs[k];
      else if (k === 'html') e.innerHTML = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    });
    if (children) children.forEach(function (c) { if (c) e.appendChild(c); });
    return e;
  }
  function div(cls, children) { return el('div', { class: cls }, children); }
  function findById(list, id) {
    list = list || [];
    for (var i = 0; i < list.length; i++) if (list[i] && list[i].id === id) return list[i];
    return null;
  }

  /* ══════════════ CSS（只注入一次）══════════════ */
  var _cssInjected = false;
  function injectCSS() {
    if (_cssInjected) return;
    _cssInjected = true;

    var fontLink = document.createElement('link');
    fontLink.rel = 'stylesheet';
    fontLink.href = 'https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@600;800;900&display=swap';
    document.head.appendChild(fontLink);

    var style = document.createElement('style');
    style.textContent = `
:root{
  --pe-ink:#241f1a;--pe-ink2:#7a6a58;--pe-ink3:#b3a18c;
  --pe-card:#fffdf9;--pe-bg:#fbf4ea;
  --pe-border:rgba(120,80,30,.14);--pe-border-md:rgba(120,80,30,.26);--pe-soft:rgba(180,130,50,.07);
  --pe-blue:#1b47a8;--pe-blue-soft:rgba(27,71,168,.08);--pe-blue-ln:rgba(27,71,168,.24);
  --pe-gold:#a9700e;--pe-gold-soft:rgba(230,180,80,.20);--pe-gold-ln:rgba(196,140,40,.38);
  --pe-red:#bd3a2c;--pe-red-soft:rgba(189,58,44,.09);
  --pe-band:linear-gradient(180deg,#f8de84,#f3d066);--pe-band-ink:#4a3208;
  --pe-sh:0 2px 10px rgba(120,80,30,.09),0 1px 2px rgba(120,80,30,.05);
  --pe-sh-lg:0 18px 56px rgba(120,80,30,.18),0 3px 10px rgba(120,80,30,.08);
  --pe-glass:rgba(255,252,245,.84);--pe-bk:rgba(40,26,10,.55);
  --pe-serif:"Noto Serif SC","Songti SC",serif;
}
@media(prefers-color-scheme:dark){
  :root{
    --pe-ink:rgba(255,255,255,.90);--pe-ink2:rgba(255,255,255,.54);--pe-ink3:rgba(255,255,255,.30);
    --pe-card:#221d2e;--pe-bg:#171422;
    --pe-border:rgba(255,255,255,.10);--pe-border-md:rgba(255,255,255,.20);--pe-soft:rgba(255,255,255,.06);
    --pe-blue:#9db6ff;--pe-blue-soft:rgba(157,182,255,.14);--pe-blue-ln:rgba(157,182,255,.32);
    --pe-gold:#f0c069;--pe-gold-soft:rgba(240,192,105,.14);--pe-gold-ln:rgba(240,192,105,.34);
    --pe-red:#f08a72;--pe-red-soft:rgba(240,138,114,.13);
    --pe-band:linear-gradient(180deg,rgba(240,192,105,.22),rgba(240,192,105,.12));--pe-band-ink:rgba(255,255,255,.88);
    --pe-sh:0 2px 10px rgba(0,0,0,.40),0 1px 3px rgba(0,0,0,.30);
    --pe-sh-lg:0 20px 60px rgba(0,0,0,.55),0 3px 10px rgba(0,0,0,.35);
    --pe-glass:rgba(28,24,38,.84);--pe-bk:rgba(0,0,0,.76);
  }
}
.pe-page,.pe-page *{box-sizing:border-box}
.pe-page{font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--pe-ink);line-height:1.7;max-width:1020px;margin:0 auto;padding:8px 4px 56px;font-size:clamp(14px,.3vw + 13px,16px)}

/* ── 动效 ── */
.pe-reveal{opacity:0}
.pe-reveal.in{animation:pe-rise .6s cubic-bezier(.2,.7,.2,1) both}
@keyframes pe-rise{from{opacity:0;transform:translateY(20px)}to{opacity:1;transform:none}}
@keyframes pe-drift{from{transform:translate(0,0) scale(1)}to{transform:translate(28px,20px) scale(1.12)}}
@media(prefers-reduced-motion:reduce){
  .pe-reveal{opacity:1!important;transform:none!important}
  .pe-page *,#pe-modal *{animation-duration:.01ms!important;animation-iteration-count:1!important}
}

/* ── Hero（海报感：霞光渐层 + 深蓝标题 + 金色主题句 + 底部黄条）── */
.pe-hero{position:relative;overflow:hidden;border:1px solid var(--pe-border);border-radius:26px;box-shadow:var(--pe-sh-lg);text-align:center;isolation:isolate;
  background:linear-gradient(168deg,#e9dcf4 0%,#f8e4e1 32%,#fdefd7 64%,#fffaf1 100%)}
@media(prefers-color-scheme:dark){.pe-hero{background:linear-gradient(168deg,#2b2342 0%,#33253a 42%,#2c2231 72%,#221d2e 100%)}}
.pe-hero-in{position:relative;padding:40px 24px 30px}
.pe-hero::before{content:'';position:absolute;width:420px;height:420px;left:-150px;top:-230px;border-radius:50%;background:radial-gradient(circle,rgba(255,255,255,.75),transparent 66%);filter:blur(6px);z-index:0;animation:pe-drift 17s ease-in-out infinite alternate}
.pe-hero::after{content:'';position:absolute;width:460px;height:460px;right:-170px;top:-120px;border-radius:50%;background:radial-gradient(circle,rgba(255,236,190,.6),transparent 66%);filter:blur(6px);z-index:0;animation:pe-drift 21s ease-in-out infinite alternate-reverse}
@media(prefers-color-scheme:dark){
  .pe-hero::before{background:radial-gradient(circle,rgba(157,182,255,.18),transparent 66%)}
  .pe-hero::after{background:radial-gradient(circle,rgba(240,192,105,.16),transparent 66%)}
}
.pe-hero-in>*{position:relative;z-index:1;animation:pe-rise .7s cubic-bezier(.2,.8,.2,1) both}
.pe-hero-in>*:nth-child(2){animation-delay:.07s}
.pe-hero-in>*:nth-child(3){animation-delay:.14s}
.pe-hero-in>*:nth-child(4){animation-delay:.21s}
.pe-hero-in>*:nth-child(5){animation-delay:.28s}
.pe-hero-in>*:nth-child(6){animation-delay:.35s}
.pe-eyebrow{display:inline-flex;align-items:center;gap:10px;font-size:.76em;font-weight:800;letter-spacing:.3em;color:var(--pe-blue);opacity:.8;margin:0 0 14px}
.pe-eyebrow::before,.pe-eyebrow::after{content:'';width:30px;height:1px;background:var(--pe-gold-ln)}
.pe-title{font-family:var(--pe-serif);font-size:clamp(2em,6.2vw,3.05em);font-weight:900;letter-spacing:.05em;line-height:1.22;margin:0 0 14px;color:var(--pe-blue);text-shadow:0 1px 0 rgba(255,255,255,.55)}
@media(prefers-color-scheme:dark){.pe-title{text-shadow:none}}
.pe-sub{font-family:var(--pe-serif);font-size:clamp(1.3em,4.6vw,2em);font-weight:900;letter-spacing:.06em;line-height:1.45;margin:0 0 16px;
  background:linear-gradient(96deg,#a56a0d,#e5ac36 42%,#a56a0d);-webkit-background-clip:text;background-clip:text;color:transparent}
@media(prefers-color-scheme:dark){.pe-sub{background:linear-gradient(96deg,#dfae56,#ffe4ab 42%,#dfae56);-webkit-background-clip:text;background-clip:text;color:transparent}}
.pe-rule{width:70px;height:2px;margin:0 auto 18px;background:linear-gradient(90deg,transparent,var(--pe-gold),transparent)}
.pe-intro{color:var(--pe-ink2);max-width:640px;margin:0 auto 20px;line-height:1.95}
.pe-dates{display:flex;flex-wrap:wrap;gap:10px;justify-content:center;margin-bottom:16px}
.pe-date{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:10px 18px;border-radius:16px;background:var(--pe-glass);border:1px solid var(--pe-border-md);box-shadow:var(--pe-sh);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);text-align:left}
.pe-date b{font-family:var(--pe-serif);font-size:1.12em;font-weight:900;color:var(--pe-blue);letter-spacing:.02em}
.pe-date span{font-size:.86em;color:var(--pe-ink2);font-variant-numeric:tabular-nums}
.pe-date-week{color:var(--pe-gold)!important;font-weight:700}
.pe-speaker-chip{display:inline-flex;align-items:center;gap:8px;font-size:.92em;font-weight:750;color:var(--pe-ink);background:var(--pe-glass);border:1px solid var(--pe-gold-ln);border-radius:999px;padding:8px 18px;box-shadow:var(--pe-sh)}
/* 底部黄条：照海报的黄色页脚 */
.pe-band{position:relative;z-index:1;background:var(--pe-band);color:var(--pe-band-ink);padding:16px 22px;display:flex;flex-wrap:wrap;gap:6px 26px;align-items:center;justify-content:center;font-size:.9em;font-weight:650}
.pe-band a{color:inherit;text-decoration:none;border-bottom:1px solid currentColor;padding-bottom:1px}
.pe-band-church{font-family:var(--pe-serif);font-weight:900;letter-spacing:.06em}

/* ── 欢迎语 ── */
.pe-welcome{margin:0;padding:18px 22px;border-left:3px solid var(--pe-red);background:var(--pe-red-soft);border-radius:0 16px 16px 0;font-family:var(--pe-serif);font-weight:650;line-height:1.95;color:var(--pe-ink)}

/* ── Section ── */
.pe-hr{border:none;border-top:1px solid var(--pe-border);margin:36px 0}
.pe-sec-title{font-family:var(--pe-serif);font-size:1.35em;font-weight:900;margin:0 0 6px;color:var(--pe-blue);display:flex;align-items:center;gap:9px}
.pe-sec-cap{font-size:.86em;color:var(--pe-ink2);margin:0 0 18px}

/* ── 程序表 ── */
.pe-days{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px}
.pe-day{background:var(--pe-card);border:1px solid var(--pe-border);border-radius:20px;box-shadow:var(--pe-sh);padding:14px 14px 12px;display:flex;flex-direction:column;gap:6px}
.pe-day-head{display:flex;align-items:baseline;gap:9px;padding:4px 6px 11px;border-bottom:2px solid var(--pe-gold-ln);margin-bottom:5px}
.pe-day-date{font-family:var(--pe-serif);font-size:1.3em;font-weight:900;color:var(--pe-blue)}
.pe-day-week{font-weight:750;color:var(--pe-gold);font-size:.92em}
.pe-day-span{margin-left:auto;font-size:.8em;color:var(--pe-ink3);font-variant-numeric:tabular-nums}
.pe-row{display:flex;align-items:center;gap:10px;width:100%;padding:9px 11px;border:1px solid var(--pe-border);border-radius:13px;background:var(--pe-soft);font:inherit;color:var(--pe-ink);text-align:left}
.pe-row-t{flex-shrink:0;width:104px;font-size:.8em;font-weight:750;color:var(--pe-ink2);font-variant-numeric:tabular-nums;letter-spacing:.01em}
.pe-row-e{flex-shrink:0;width:22px;text-align:center}
.pe-row-m{flex:1;min-width:0}
.pe-row-ev{font-weight:700;line-height:1.4}
.pe-row-sub{display:block;font-size:.82em;color:var(--pe-ink2);line-height:1.45;margin-top:1px}
.pe-row-go{flex-shrink:0;color:var(--pe-ink3);font-size:1.1em}
.pe-row.is-worship{background:var(--pe-gold-soft);border-color:var(--pe-gold-ln)}
.pe-row.is-worship .pe-row-ev{color:var(--pe-gold)}
button.pe-row{cursor:pointer;background:var(--pe-blue-soft);border-color:var(--pe-blue-ln);transition:transform .14s cubic-bezier(.2,.8,.2,1),box-shadow .16s ease}
button.pe-row .pe-row-ev{color:var(--pe-blue)}
button.pe-row:hover{transform:translateY(-1px);box-shadow:var(--pe-sh)}
button.pe-row:active{transform:scale(.995)}
.pe-row.is-now{box-shadow:0 0 0 2px var(--pe-gold-ln),var(--pe-sh)}
.pe-now-tag{display:inline-flex;align-items:center;gap:5px;margin-left:7px;font-size:.7em;font-weight:800;color:#4a3208;background:linear-gradient(135deg,#f8de84,#eabf4d);border-radius:999px;padding:1px 9px;vertical-align:middle}
.pe-legend{display:flex;flex-wrap:wrap;gap:14px;margin-top:12px;font-size:.82em;color:var(--pe-ink2)}
.pe-legend span{display:inline-flex;align-items:center;gap:6px}
.pe-legend i{width:11px;height:11px;border-radius:4px;display:inline-block}
.pe-legend .lg-s i{background:var(--pe-blue-soft);border:1px solid var(--pe-blue-ln)}
.pe-legend .lg-w i{background:var(--pe-gold-soft);border:1px solid var(--pe-gold-ln)}
.pe-legend .lg-p i{background:var(--pe-soft);border:1px solid var(--pe-border)}

/* ── 证道卡片 ── */
.pe-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(255px,1fr));gap:13px}
.pe-card{position:relative;overflow:hidden;background:var(--pe-card);border:1px solid var(--pe-border);border-radius:18px;box-shadow:var(--pe-sh);padding:16px 18px;font:inherit;color:var(--pe-ink);text-align:left;cursor:pointer;transition:transform .16s ease,box-shadow .16s ease,border-color .16s ease}
.pe-card::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:linear-gradient(180deg,var(--pe-gold),transparent)}
.pe-card:hover{transform:translateY(-3px);box-shadow:var(--pe-sh-lg);border-color:var(--pe-border-md)}
.pe-card-tag{display:inline-flex;align-items:center;gap:6px;font-size:.78em;font-weight:800;color:var(--pe-blue);background:var(--pe-blue-soft);border:1px solid var(--pe-blue-ln);border-radius:999px;padding:2px 11px;margin-bottom:9px}
.pe-card-title{font-family:var(--pe-serif);font-weight:800;line-height:1.5;margin:0 0 5px;font-size:1.04em}
.pe-card-sub{font-size:.84em;color:var(--pe-ink2);margin:0;line-height:1.6}
.pe-card-meta{font-size:.79em;color:var(--pe-ink3);margin-top:10px;font-variant-numeric:tabular-nums}
@media(max-width:600px){
  .pe-grid{grid-template-columns:1fr 1fr;gap:9px}
  .pe-card{padding:12px;border-radius:14px}
  .pe-card-tag{font-size:.7em;padding:2px 9px;margin-bottom:7px}
  .pe-card-title{font-size:.92em}
  .pe-card-sub{font-size:.75em;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
  .pe-card-meta{font-size:.71em;margin-top:8px}
}

/* ── 讲员 ── */
.pe-speaker{display:flex;flex-wrap:wrap;gap:18px;background:var(--pe-card);border:1px solid var(--pe-border);border-radius:20px;box-shadow:var(--pe-sh);padding:20px 22px}
.pe-speaker-main{flex:1;min-width:260px}
.pe-speaker-name{font-family:var(--pe-serif);font-size:1.3em;font-weight:900;margin:0 0 3px;color:var(--pe-blue)}
.pe-speaker-role{margin:0 0 12px;font-weight:700;color:var(--pe-gold)}
.pe-speaker-bio{margin:0;color:var(--pe-ink2);line-height:1.95}
.pe-ms{list-style:none;margin:14px 0 0;padding:0;display:flex;flex-direction:column;gap:8px;min-width:260px;flex:1}
.pe-ms li{position:relative;padding-left:1.15em;font-size:.9em;color:var(--pe-ink2)}
.pe-ms li::before{content:'';position:absolute;left:0;top:.66em;width:6px;height:6px;border-radius:50%;background:var(--pe-gold)}

/* ── 聚会资讯 ── */
.pe-info{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:13px}
.pe-info-card{background:var(--pe-card);border:1px solid var(--pe-border);border-radius:18px;box-shadow:var(--pe-sh);padding:16px 18px}
.pe-info-t{font-size:.8em;font-weight:800;letter-spacing:.08em;color:var(--pe-ink2);margin:0 0 8px}
.pe-info-v{margin:0;font-family:var(--pe-serif);font-weight:800;font-size:1.02em;line-height:1.6}
.pe-info-v a{color:var(--pe-blue);text-decoration:none}
.pe-map{display:inline-flex;align-items:center;gap:6px;margin-top:10px;font-size:.85em;font-weight:750;color:var(--pe-blue);background:var(--pe-blue-soft);border:1px solid var(--pe-blue-ln);border-radius:999px;padding:6px 14px;text-decoration:none}
.pe-tel{display:flex;flex-wrap:wrap;gap:8px;margin:0}
.pe-tel a{display:inline-flex;align-items:center;gap:6px;font-size:.9em;font-weight:750;color:var(--pe-ink);background:var(--pe-soft);border:1px solid var(--pe-border-md);border-radius:999px;padding:6px 14px;text-decoration:none;transition:border-color .15s,transform .12s}
.pe-tel a:hover{border-color:var(--pe-ink3);transform:translateY(-1px)}
.pe-shuttle{background:linear-gradient(135deg,var(--pe-red-soft),transparent 70%),var(--pe-card);border-color:var(--pe-red)}
.pe-shuttle .pe-info-v a{color:var(--pe-red)}

/* ── 海报 ── */
.pe-posters{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.pe-poster{display:block;border:1px solid var(--pe-border);border-radius:18px;overflow:hidden;box-shadow:var(--pe-sh);background:var(--pe-card);text-decoration:none;color:inherit;transition:transform .16s ease,box-shadow .16s ease}
.pe-poster:hover{transform:translateY(-3px);box-shadow:var(--pe-sh-lg)}
.pe-poster img{display:block;width:100%;height:auto}
.pe-poster span{display:block;padding:10px 14px;font-size:.86em;font-weight:750;color:var(--pe-ink2)}

/* ── Modal ── */
html.pe-lock,html.pe-lock body{overflow:hidden!important}
#pe-overlay{position:fixed;inset:0;background:var(--pe-bk);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);z-index:999000;display:none}
#pe-overlay.open{display:block;animation:pe-fade .22s ease}
@keyframes pe-fade{from{opacity:0}to{opacity:1}}
#pe-modal{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);width:min(880px,calc(100vw - 20px));max-height:min(92vh,980px);background:var(--pe-bg);color:var(--pe-ink);border:1px solid var(--pe-border-md);border-radius:24px;box-shadow:0 48px 140px rgba(0,0,0,.4);overflow:hidden;z-index:999001;display:none;font-family:system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}
#pe-modal.open{display:flex;flex-direction:column;animation:pe-pop .3s cubic-bezier(.2,.8,.2,1)}
@keyframes pe-pop{from{opacity:0;transform:translate(-50%,-47.5%) scale(.965)}to{opacity:1;transform:translate(-50%,-50%) scale(1)}}
.pe-m-head{display:flex;align-items:center;gap:10px;padding:15px 20px;border-bottom:1px solid var(--pe-border);background:var(--pe-glass);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
.pe-m-title{flex:1;font-family:var(--pe-serif);font-weight:800;font-size:1.08em;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--pe-blue)}
.pe-m-close{flex-shrink:0;width:36px;height:36px;border-radius:50%;border:1px solid var(--pe-border-md);background:var(--pe-soft);color:var(--pe-ink2);font-size:15px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;transition:color .15s,border-color .15s,transform .12s}
.pe-m-close:hover{color:var(--pe-ink);border-color:var(--pe-ink3)}
.pe-m-close:active{transform:scale(.92)}
.pe-m-body{flex:1;min-height:0;overflow:auto;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;padding:20px}
@media(max-width:640px){
  #pe-modal{left:0;top:0;transform:none;width:100vw;height:100dvh;max-height:100dvh;border-radius:0;border:none}
  #pe-modal.open{animation:pe-sheet .3s cubic-bezier(.2,.8,.2,1)}
  @keyframes pe-sheet{from{opacity:0;transform:translateY(4%)}to{opacity:1;transform:none}}
  .pe-m-body{padding:16px 12px 32px}
}

/* ── 证道详情 ── */
.pe-d-meta{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px}
.pe-chip{display:inline-flex;align-items:center;gap:6px;font-size:.82em;font-weight:650;color:var(--pe-ink2);background:var(--pe-soft);border:1px solid var(--pe-border);border-radius:999px;padding:3px 12px}
.pe-d-title{font-family:var(--pe-serif);font-size:1.42em;font-weight:900;line-height:1.45;margin:0 0 6px}
.pe-d-sub{color:var(--pe-gold);font-weight:750;margin:0 0 18px;font-family:var(--pe-serif)}
.pe-block{background:var(--pe-card);border:1px solid var(--pe-border);border-radius:18px;padding:16px 18px;margin-bottom:13px;box-shadow:var(--pe-sh)}
.pe-block-t{font-size:.82em;font-weight:800;color:var(--pe-ink2);margin:0 0 10px;letter-spacing:.08em}
.pe-scripture{font-weight:700;margin:0;font-family:var(--pe-serif)}
.pe-keyverse{margin:0;padding:14px 18px;border-left:3px solid var(--pe-gold);background:var(--pe-gold-soft);border-radius:0 14px 14px 0;font-weight:650;line-height:1.9;font-family:var(--pe-serif)}
.pe-outline{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:9px}
.pe-outline li{position:relative;padding-left:1.15em;line-height:1.8}
.pe-outline li::before{content:'';position:absolute;left:0;top:.72em;width:6px;height:6px;border-radius:2px;background:var(--pe-gold);opacity:.9}
.pe-questions{margin:0;padding-left:1.4em;display:flex;flex-direction:column;gap:11px}
.pe-questions li{line-height:1.8}
.pe-questions li::marker{color:var(--pe-blue);font-weight:800}
.pe-ppt{display:inline-flex;align-items:center;gap:6px;font-weight:750;color:var(--pe-blue);text-decoration:none;border:1px solid var(--pe-blue-ln);background:var(--pe-blue-soft);border-radius:999px;padding:9px 20px}
.pe-ppt-empty{margin:0;color:var(--pe-ink2)}

/* ── Loading / error ── */
.pe-loading,.pe-error{text-align:center;padding:60px 20px;color:var(--pe-ink2)}
.pe-error{color:#ef4444}
.pe-loading .big,.pe-error .big{font-size:32px;margin-bottom:12px}
`;
    document.head.appendChild(style);
  }

  /* ══════════════ 滚动渐显 ══════════════ */
  var _obs = null;
  function reveal(node, idx) {
    node.classList.add('pe-reveal');
    if (typeof idx === 'number') node.style.animationDelay = Math.min(idx * 60, 300) + 'ms';
    if (!_obs && 'IntersectionObserver' in window) {
      _obs = new IntersectionObserver(function (entries) {
        entries.forEach(function (e) {
          if (!e.isIntersecting) return;
          e.target.classList.add('in');
          _obs.unobserve(e.target);
        });
      }, { threshold: 0.1, rootMargin: '0px 0px -5% 0px' });
    }
    if (_obs) _obs.observe(node); else node.classList.add('in');
    return node;
  }

  /* ══════════════ Modal ══════════════ */
  var _overlay = null, _modal = null, _mTitle = null, _mBody = null;
  function ensureModal() {
    if (_modal) return;
    _overlay = el('div', { id: 'pe-overlay' });
    _modal = el('div', { id: 'pe-modal', role: 'dialog', 'aria-modal': 'true' });
    _mTitle = div('pe-m-title');
    var close = el('button', { class: 'pe-m-close', 'aria-label': '关闭', text: '✕' });
    _mBody = div('pe-m-body');
    _modal.appendChild(div('pe-m-head', [_mTitle, close]));
    _modal.appendChild(_mBody);
    document.body.appendChild(_overlay);
    document.body.appendChild(_modal);
    close.addEventListener('click', closeModal);
    _overlay.addEventListener('click', closeModal);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && _modal.classList.contains('open')) closeModal();
    });
  }
  function openModal(title, contentEl) {
    ensureModal();
    _mTitle.textContent = title || '';
    _mBody.innerHTML = '';
    _mBody.appendChild(contentEl);
    _mBody.scrollTop = 0;
    _overlay.classList.add('open');
    _modal.classList.add('open');
    document.documentElement.classList.add('pe-lock');
    /* 弹窗显示后再归零：隐藏状态下设 scrollTop 不生效 */
    requestAnimationFrame(function () { _mBody.scrollTop = 0; });
  }
  function closeModal() {
    if (!_modal) return;
    _overlay.classList.remove('open');
    _modal.classList.remove('open');
    document.documentElement.classList.remove('pe-lock');
  }

  /* ══════════════ Hero ══════════════ */
  function buildHero() {
    var hero = div('pe-hero');
    var inner = div('pe-hero-in');

    if (C.church) inner.appendChild(el('p', { class: 'pe-eyebrow', text: C.church }));
    inner.appendChild(el('h1', { class: 'pe-title', text: C.title || '' }));
    if (C.subtitle) inner.appendChild(el('p', { class: 'pe-sub', text: C.subtitle }));
    inner.appendChild(div('pe-rule'));
    if (C.intro) inner.appendChild(el('p', { class: 'pe-intro', text: C.intro }));

    var dates = div('pe-dates');
    (C.dates || []).forEach(function (d) {
      var box = div('pe-date');
      box.appendChild(el('b', { text: d.date || '' }));
      box.appendChild(el('span', { class: 'pe-date-week', text: d.week || '' }));
      if (d.time) box.appendChild(el('span', { text: d.time }));
      dates.appendChild(box);
    });
    inner.appendChild(dates);

    var sp = C.speaker || {};
    if (sp.name) {
      inner.appendChild(el('p', { class: 'pe-speaker-chip', text: '🎤 讲员 · ' + sp.name }));
    }
    hero.appendChild(inner);

    /* 底部黄条：地址 / 停车 / 教会名（照海报） */
    var v = C.venue || {};
    var band = div('pe-band');
    if (v.address) band.appendChild(el('span', {
      html: '📍 聚会地址：<a href="' + mapUrl(v.address) + '" target="_blank" rel="noopener noreferrer">' + esc(v.address) + '</a>'
    }));
    if (v.parking) band.appendChild(el('span', {
      html: '🅿️ 停车场：<a href="' + mapUrl(v.parking) + '" target="_blank" rel="noopener noreferrer">' + esc(v.parking) + '</a>'
    }));
    if (C.churchIt) band.appendChild(el('span', { class: 'pe-band-church', text: C.churchIt }));
    if (band.childNodes.length) hero.appendChild(band);

    return hero;
  }

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function mapUrl(addr) { return 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr); }

  /* ══════════════ 欢迎语 ══════════════ */
  function buildWelcome() {
    if (!C.welcome) return null;
    return reveal(el('blockquote', { class: 'pe-welcome', text: C.welcome }), 0);
  }

  /* ══════════════ 程序表 ══════════════ */
  /* "10:20 – 11:00" → [620, 660]（分钟）；只有开始时间就返回 [start, start+10] */
  function parseSpan(t) {
    var m = String(t || '').match(/(\d{1,2}):(\d{2})(?:\s*[–\-~]\s*(\d{1,2}):(\d{2}))?/);
    if (!m) return null;
    var s = (+m[1]) * 60 + (+m[2]);
    var e = m[3] ? (+m[3]) * 60 + (+m[4]) : s + 10;
    return [s, e];
  }
  function nowInfo() {
    var d = new Date();
    var iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return { iso: iso, min: d.getHours() * 60 + d.getMinutes() };
  }

  function buildScheduleRow(item, dayIso, now) {
    var s = item.sermon ? findById(C.sermons, item.sermon) : null;

    var main = div('pe-row-m');
    var ev = el('span', { class: 'pe-row-ev', text: item.event || '' });
    main.appendChild(ev);
    if (s) main.appendChild(el('span', { class: 'pe-row-sub', text: s.title || '' }));

    var kids = [
      el('span', { class: 'pe-row-t', text: item.time || '' }),
      el('span', { class: 'pe-row-e', text: item.emoji || '' }),
      main
    ];

    var cls = 'pe-row' + (item.kind === 'worship' ? ' is-worship' : '');
    var node;
    if (s) {
      kids.push(el('span', { class: 'pe-row-go', text: '›' }));
      node = el('button', { class: cls, type: 'button' }, kids);
      node.addEventListener('click', function () { openSermon(s); });
    } else {
      node = div(cls, kids);
    }

    /* 聚会当天：标出正在进行的一项 */
    var span = parseSpan(item.time);
    if (dayIso && now && dayIso === now.iso && span && now.min >= span[0] && now.min < span[1]) {
      node.classList.add('is-now');
      ev.appendChild(el('span', { class: 'pe-now-tag', text: '进行中' }));
    }
    return node;
  }

  function buildProgram() {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('h2', { class: 'pe-sec-title', text: '⏱ 聚会程序表' }));
    frag.appendChild(el('p', { class: 'pe-sec-cap', text: '蓝色的证道条目可点击，查看经文、信息大纲与反思问题' }));

    var now = nowInfo();
    var wrap = div('pe-days');
    (C.days || []).forEach(function (day, i) {
      var col = reveal(div('pe-day'), i);
      var head = div('pe-day-head', [
        el('span', { class: 'pe-day-date', text: day.date || '' }),
        el('span', { class: 'pe-day-week', text: day.week || '' })
      ]);
      var list = day.schedule || [];
      var first = parseSpan(list[0] && list[0].time);
      var last = parseSpan(list[list.length - 1] && list[list.length - 1].time);
      if (first && last) head.appendChild(el('span', { class: 'pe-day-span', text: fmt(first[0]) + ' – ' + fmt(last[0]) }));
      col.appendChild(head);
      (day.schedule || []).forEach(function (item) { col.appendChild(buildScheduleRow(item, day.iso, now)); });
      wrap.appendChild(col);
    });
    frag.appendChild(wrap);

    var legend = div('pe-legend');
    legend.innerHTML =
      '<span class="lg-s"><i></i>证道（可点开详情）</span>' +
      '<span class="lg-w"><i></i>诗歌敬拜 / 献诗</span>' +
      '<span class="lg-p"><i></i>祷告会 / 用餐 / 散会</span>';
    frag.appendChild(legend);
    return frag;
  }
  function fmt(min) { return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0'); }

  /* ══════════════ 证道详情 ══════════════ */
  function buildSermonDetail(s) {
    var wrap = div('');

    var meta = div('pe-d-meta');
    meta.appendChild(el('span', { class: 'pe-chip', text: '📖 ' + (s.label || '') }));
    if (s.day || s.time) meta.appendChild(el('span', { class: 'pe-chip', text: '🗓 ' + [s.day, s.time].filter(Boolean).join(' · ') }));
    var speaker = s.speaker || (C.speaker && C.speaker.name) || '';
    if (speaker) meta.appendChild(el('span', { class: 'pe-chip', text: '🎤 ' + speaker }));
    wrap.appendChild(meta);

    wrap.appendChild(el('h3', { class: 'pe-d-title', text: s.title || '' }));
    if (s.subtitle) wrap.appendChild(el('p', { class: 'pe-d-sub', text: s.subtitle }));

    if (s.scripture) {
      wrap.appendChild(div('pe-block', [
        el('p', { class: 'pe-block-t', text: '📜 经文' }),
        el('p', { class: 'pe-scripture', text: s.scripture })
      ]));
    }
    if (s.keyVerse) {
      wrap.appendChild(div('pe-block', [
        el('p', { class: 'pe-block-t', text: '✨ 精句' }),
        el('blockquote', { class: 'pe-keyverse', text: s.keyVerse })
      ]));
    }
    if (s.outline && s.outline.length) {
      var ul = el('ul', { class: 'pe-outline' });
      s.outline.forEach(function (p) { ul.appendChild(el('li', { text: p })); });
      wrap.appendChild(div('pe-block', [
        el('p', { class: 'pe-block-t', text: '🧭 信息大纲' }),
        ul
      ]));
    }
    if (s.questions && s.questions.length) {
      var ol = el('ol', { class: 'pe-questions' });
      s.questions.forEach(function (q) { ol.appendChild(el('li', { text: q })); });
      wrap.appendChild(div('pe-block', [
        el('p', { class: 'pe-block-t', text: '💬 反思 / 小组讨论' }),
        ol
      ]));
    }
    wrap.appendChild(div('pe-block', [
      el('p', { class: 'pe-block-t', text: '📑 讲员 PPT' }),
      s.pptUrl
        ? el('a', { class: 'pe-ppt', href: s.pptUrl, target: '_blank', rel: 'noopener noreferrer', text: (s.label || '本讲') + ' PPT > 📥 查看 / 下载' })
        : el('p', { class: 'pe-ppt-empty', text: '本讲暂未提供讲员 PPT 🙏' })
    ]));
    return wrap;
  }
  function openSermon(s) {
    openModal((s.label || '证道') + ' · ' + (s.title || ''), buildSermonDetail(s));
  }

  /* ══════════════ 证道一览 ══════════════ */
  function buildSermons() {
    var frag = document.createDocumentFragment();
    frag.appendChild(el('h2', { class: 'pe-sec-title', text: '📖 六堂信息一览' }));
    frag.appendChild(el('p', { class: 'pe-sec-cap', text: '点击卡片查看主题、经文、信息大纲与反思问题' }));
    var grid = div('pe-grid');
    (C.sermons || []).forEach(function (s, i) {
      var card = reveal(el('button', { class: 'pe-card', type: 'button' }), i % 4);
      card.appendChild(el('span', { class: 'pe-card-tag', text: s.label || '' }));
      card.appendChild(el('p', { class: 'pe-card-title', text: s.title || '' }));
      if (s.subtitle) card.appendChild(el('p', { class: 'pe-card-sub', text: s.subtitle }));
      card.appendChild(el('p', { class: 'pe-card-meta', text: [s.day, s.time].filter(Boolean).join(' · ') || '时间待定' }));
      card.addEventListener('click', function () { openSermon(s); });
      grid.appendChild(card);
    });
    frag.appendChild(grid);
    return frag;
  }

  /* ══════════════ 讲员 ══════════════ */
  function buildSpeaker() {
    var sp = C.speaker || {};
    if (!sp.name) return null;
    var frag = document.createDocumentFragment();
    frag.appendChild(el('h2', { class: 'pe-sec-title', text: '🎤 讲员简介' }));

    var box = reveal(div('pe-speaker'), 0);
    var main = div('pe-speaker-main');
    main.appendChild(el('p', { class: 'pe-speaker-name', text: sp.name }));
    if (sp.role) main.appendChild(el('p', { class: 'pe-speaker-role', text: sp.role }));
    if (sp.bio) main.appendChild(el('p', { class: 'pe-speaker-bio', text: sp.bio }));
    box.appendChild(main);

    if (sp.milestones && sp.milestones.length) {
      var ul = el('ul', { class: 'pe-ms' });
      sp.milestones.forEach(function (m) { ul.appendChild(el('li', { text: m })); });
      box.appendChild(ul);
    }
    frag.appendChild(box);
    return frag;
  }

  /* ══════════════ 聚会资讯 ══════════════ */
  function buildVenue() {
    var v = C.venue || {};
    if (!v.address && !v.parking && !(v.contacts || []).length) return null;

    var frag = document.createDocumentFragment();
    frag.appendChild(el('h2', { class: 'pe-sec-title', text: '📍 聚会资讯' }));
    var grid = div('pe-info');

    if (v.address) {
      var c1 = reveal(div('pe-info-card'), 0);
      c1.appendChild(el('p', { class: 'pe-info-t', text: '🏠 聚会地址' }));
      c1.appendChild(el('p', { class: 'pe-info-v', text: v.address }));
      c1.appendChild(el('a', { class: 'pe-map', href: mapUrl(v.address), target: '_blank', rel: 'noopener noreferrer', text: '在地图打开 ›' }));
      grid.appendChild(c1);
    }
    if (v.parking) {
      var c2 = reveal(div('pe-info-card'), 1);
      c2.appendChild(el('p', { class: 'pe-info-t', text: '🅿️ 停车场' }));
      c2.appendChild(el('p', { class: 'pe-info-v', text: v.parking }));
      c2.appendChild(el('a', { class: 'pe-map', href: mapUrl(v.parking), target: '_blank', rel: 'noopener noreferrer', text: '在地图打开 ›' }));
      grid.appendChild(c2);
    }
    if ((v.contacts || []).length) {
      var c3 = reveal(div('pe-info-card'), 2);
      c3.appendChild(el('p', { class: 'pe-info-t', text: '📞 联系' }));
      var tel = div('pe-tel');
      v.contacts.forEach(function (p) {
        tel.appendChild(el('a', { href: 'tel:+39' + p.phone, text: p.label + ' ' + (p.display || p.phone) }));
      });
      c3.appendChild(tel);
      grid.appendChild(c3);
    }
    if (v.shuttle && v.shuttle.phone) {
      var c4 = reveal(div('pe-info-card pe-shuttle'), 3);
      c4.appendChild(el('p', { class: 'pe-info-t', text: '🚗 ' + (v.shuttle.label || '爱心接送') }));
      c4.appendChild(el('p', { class: 'pe-info-v' }, [
        el('a', { href: 'tel:+39' + v.shuttle.phone, text: (v.shuttle.display || v.shuttle.phone) + ' ›' })
      ]));
      grid.appendChild(c4);
    }
    frag.appendChild(grid);
    return frag;
  }

  /* ══════════════ 海报 ══════════════ */
  function buildPosters() {
    var ps = C.posters || [];
    if (!ps.length) return null;
    var frag = document.createDocumentFragment();
    frag.appendChild(el('h2', { class: 'pe-sec-title', text: '🖼️ 海报与程序表原图' }));
    frag.appendChild(el('p', { class: 'pe-sec-cap', text: '点击可查看 / 保存大图，方便转发邀请' }));
    var grid = div('pe-posters');
    ps.forEach(function (p, i) {
      var a = reveal(el('a', { class: 'pe-poster', href: p.url, target: '_blank', rel: 'noopener noreferrer' }), i);
      a.appendChild(el('img', { src: p.url, alt: p.label || '海报', loading: 'lazy' }));
      a.appendChild(el('span', { text: (p.label || '海报') + ' · 点击看大图 ›' }));
      grid.appendChild(a);
    });
    frag.appendChild(grid);
    return frag;
  }

  /* ══════════════ Assemble ══════════════ */
  function hr() { return el('hr', { class: 'pe-hr' }); }
  function push(page, node) { if (node) { page.appendChild(hr()); page.appendChild(node); } }

  function buildPage() {
    var page = div('pe-page');
    page.appendChild(buildHero());
    var w = buildWelcome();
    if (w) { page.appendChild(hr()); page.appendChild(w); }
    page.appendChild(hr());
    page.appendChild(buildProgram());
    if ((C.sermons || []).length) { page.appendChild(hr()); page.appendChild(buildSermons()); }
    push(page, buildSpeaker());
    push(page, buildVenue());
    push(page, buildPosters());
    ROOT.appendChild(page);
  }

  /* ══════════════ 对外 API ══════════════ */
  window.EventEngine.render = function (eventId, root) {
    if (!root) root = document.getElementById('pe-root');
    if (!root) { console.error('[EventEngine] root element not found'); return; }
    ROOT = root;

    injectCSS();
    root.innerHTML = '<div class="pe-loading"><div class="big">⏳</div><div>正在加载聚会页面...</div></div>';

    fetch(PE_BASE + '/event/' + eventId + '.json')
      .then(function (r) {
        if (!r.ok) throw new Error('聚会数据不存在: ' + eventId);
        return r.json();
      })
      .then(function (data) {
        C = data;
        root.innerHTML = '';
        buildPage();
      })
      .catch(function (err) {
        root.innerHTML = '<div class="pe-error"><div class="big">❌</div><div>' + err.message + '</div></div>';
        console.error('[EventEngine]', err);
      });
  };
})();
