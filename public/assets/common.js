/* Camera Framework 互动知识库 · 公共脚本：风格切换 / 存储 / Toast */
(function () {
  'use strict';

  const STYLE_KEY = 'cfw_style';
  const PROGRESS_KEY = 'cfw_progress_v1';
  const STYLE_META = {
    a: { name: '风格 A · 纸感文档', color: '#f6f2ea' },
    b: { name: '风格 B · 卡片工作台', color: '#f0f4fb' },
    c: { name: '风格 C · 夜读双栏', color: '#0a0f16' }
  };
  let memoryStore = {};
  let currentStyle = 'a';

  function readStore(key, fallback) {
    try {
      const raw = window.localStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch (err) {
      return Object.prototype.hasOwnProperty.call(memoryStore, key) ? memoryStore[key] : fallback;
    }
  }
  function writeStore(key, value) {
    memoryStore[key] = value;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* 隐私模式或存储不可用时忽略，保留内存态 */
    }
  }
  function validStyle(style) {
    return Object.prototype.hasOwnProperty.call(STYLE_META, style);
  }
  function getStyle() {
    return currentStyle;
  }
  function updateStyleButtons(style) {
    document.querySelectorAll('.style-btn').forEach((btn) => {
      const on = btn.dataset.styleBtn === style;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }
  function setUrlStyle(style) {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('style', style);
      window.history.replaceState(window.history.state, '', url.toString());
    } catch (err) {
      /* ignore */
    }
  }
  function applyStyle(style, options) {
    const opts = options || {};
    if (!validStyle(style)) return;
    currentStyle = style;
    document.documentElement.dataset.style = style;
    updateStyleButtons(style);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', STYLE_META[style].color);
    if (opts.persist !== false) writeStore(STYLE_KEY, style);
    if (opts.updateUrl) setUrlStyle(style);
    if (opts.toast) showToast('已切换：' + STYLE_META[style].name);
  }
  function showToast(message) {
    const stack = document.getElementById('toastStack');
    if (!stack) return;
    const toast = document.createElement('div');
    toast.className = 'toast';
    toast.textContent = message;
    stack.appendChild(toast);
    window.setTimeout(() => {
      toast.classList.add('is-leaving');
      window.setTimeout(() => toast.remove(), 220);
    }, 2600);
    while (stack.children.length > 3) stack.firstElementChild.remove();
  }
  function escapeHtml(text) {
    return String(text == null ? '' : text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ---------- 学习进度（localStorage） ---------- */
  function normalizeProgress(value) {
    const p = value && typeof value === 'object' ? value : {};
    const lessons = p.lessons && typeof p.lessons === 'object' ? p.lessons : {};
    return {
      lessons: lessons,
      lastLesson: typeof p.lastLesson === 'string' ? p.lastLesson : ''
    };
  }
  function getProgress() {
    return normalizeProgress(readStore(PROGRESS_KEY, { lessons: {}, lastLesson: '' }));
  }
  function updateLessonProgress(lessonId, patch) {
    const p = getProgress();
    p.lessons[lessonId] = Object.assign({}, p.lessons[lessonId] || {}, patch || {}, { updatedAt: Date.now() });
    writeStore(PROGRESS_KEY, p);
    return p;
  }
  function setLastLesson(lessonId) {
    const p = getProgress();
    if (p.lastLesson === lessonId) return p;
    p.lastLesson = lessonId;
    writeStore(PROGRESS_KEY, p);
    return p;
  }

  function initStyle() {
    let initial = 'a';
    try {
      const params = new URLSearchParams(window.location.search);
      const q = params.get('style');
      if (validStyle(q)) {
        initial = q;
        writeStore(STYLE_KEY, q);
      } else {
        const stored = readStore(STYLE_KEY, 'a');
        if (validStyle(stored)) initial = stored;
      }
    } catch (err) {
      /* ignore */
    }
    applyStyle(initial, { persist: false });
    document.querySelectorAll('.style-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.styleBtn;
        if (!validStyle(style)) return;
        const changed = style !== currentStyle;
        applyStyle(style, { persist: true, updateUrl: true, toast: changed });
      });
    });
  }

  window.CFW_UI = {
    styleMeta: STYLE_META,
    getStyle: getStyle,
    applyStyle: applyStyle,
    showToast: showToast,
    escapeHtml: escapeHtml,
    readStore: readStore,
    writeStore: writeStore,
    getProgress: getProgress,
    updateLessonProgress: updateLessonProgress,
    setLastLesson: setLastLesson
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initStyle);
  } else {
    initStyle();
  }
})();
