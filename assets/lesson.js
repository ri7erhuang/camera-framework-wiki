/* Camera Framework 互动知识库 · 课程页交互
 * 阅读进度 / 术语弹窗 / 划词问真实 AI（SSE 流式）/ 章节测试 / 进度记录
 */
(function () {
  'use strict';

  const PAGE = window.CFW_PAGE;
  const GLOSSARY = window.CFW_GLOSSARY;
  const COURSE = window.CFW_COURSE;
  const UI = window.CFW_UI;
  const AI_ENABLED = !!(COURSE && COURSE.aiEnabled);
  if (!PAGE || !GLOSSARY || !UI) return;

  const LESSON_ID = PAGE.lessonId;
  const LESSON_LABEL = PAGE.lessonLabel || '';
  const LESSON_TITLE = PAGE.lessonTitle || '';
  const QUIZ_TAGS = PAGE.tags || {
    core: { label: '本章核心', className: 'tag-core' },
    prior: { label: '你之前的提问', className: 'tag-prior' },
    trap: { label: '易错点', className: 'tag-trap' }
  };

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const article = $('#article');
  const escapeHtml = UI.escapeHtml;

  function isMobile() {
    return window.matchMedia('(max-width: 720px)').matches;
  }
  function getTopbarHeight() {
    const raw = getComputedStyle(document.documentElement).getPropertyValue('--topbar-h');
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? n : 64;
  }

  /* ==========================================================================
     阅读进度 / 目录高亮 / 进度记录
     ========================================================================== */
  let tocSections = [];
  let readMarked = false;

  function markRead() {
    if (readMarked) return;
    const progress = UI.getProgress();
    const cur = progress.lessons[LESSON_ID] || {};
    if (cur.read) {
      readMarked = true;
      return;
    }
    readMarked = true;
    UI.updateLessonProgress(LESSON_ID, { read: true });
    updateCourseMarks();
  }

  function updateCourseMarks() {
    const progress = UI.getProgress();
    $$('[data-side-lesson]').forEach((item) => {
      const id = item.dataset.sideLesson;
      const mark = item.querySelector('.course-mark');
      const active = id === LESSON_ID;
      if (active) {
        item.classList.add('is-active');
        item.classList.remove('is-done');
        if (mark) mark.textContent = '当前';
        return;
      }
      const p = progress.lessons && progress.lessons[id];
      const done = !!(p && (p.read || p.quiz));
      item.classList.toggle('is-done', done);
      if (mark) mark.textContent = done ? '✓' : '';
    });
  }

  function updateLastScoreUI() {
    const progress = UI.getProgress();
    const p = progress.lessons && progress.lessons[LESSON_ID];
    const text = p && p.quiz && typeof p.score === 'number' && typeof p.total === 'number'
      ? `上次成绩 ${p.score} / ${p.total}`
      : '还没有测试记录';
    $$('.js-last-score').forEach((el) => { el.textContent = text; });
  }

  function updateReadingProgress() {
    if (!article) return;
    const scrollTop = window.pageYOffset || document.documentElement.scrollTop || document.body.scrollTop || 0;
    const viewport = window.innerHeight || document.documentElement.clientHeight;
    const rect = article.getBoundingClientRect();
    const articleTop = rect.top + scrollTop;
    const start = articleTop - Math.min(140, viewport * 0.18);
    const end = articleTop + article.offsetHeight - viewport + Math.min(180, viewport * 0.3);
    let pct;
    if (end <= start) pct = 100;
    else pct = Math.round(Math.max(0, Math.min(1, (scrollTop - start) / (end - start))) * 100);

    const bar = $('#readingProgressBar');
    if (bar) bar.style.width = pct + '%';
    $$('.js-progress-text').forEach((el) => { el.textContent = pct + '%'; });
    $$('.js-progress-bar').forEach((el) => { el.style.width = pct + '%'; });
    $$('.js-progress-ring').forEach((el) => { el.style.setProperty('--p', String(pct)); });
    if (pct >= 88) markRead();
  }

  function updateActiveToc() {
    if (!tocSections.length) return;
    const threshold = getTopbarHeight() + 140;
    const atBottom = window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 24;
    let activeId = tocSections[0].id;
    if (atBottom) {
      activeId = tocSections[tocSections.length - 1].id;
    } else {
      for (let i = 0; i < tocSections.length; i++) {
        const sec = tocSections[i];
        if (sec.getBoundingClientRect().top <= threshold) activeId = sec.id;
        else break;
      }
    }
    $$('.toc-link').forEach((link) => {
      const on = link.getAttribute('href') === '#' + activeId;
      link.classList.toggle('is-active', on);
      if (on) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  }

  /* ==========================================================================
     代码复制
     ========================================================================== */
  function fallbackCopy(text) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (err) { /* ignore */ }
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    ta.remove();
    return ok;
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(() => true, () => fallbackCopy(text));
    }
    return Promise.resolve(fallbackCopy(text));
  }
  function bindCodeCopy() {
    $$('.code-copy').forEach((btn) => {
      btn.addEventListener('click', () => {
        const block = btn.closest('.code-block');
        const code = block ? block.querySelector('pre code') : null;
        if (!code) return;
        copyText(code.innerText).then((ok) => {
          if (!ok) {
            UI.showToast('复制失败，请长按选中代码手动复制');
            return;
          }
          if (!btn.dataset.label) btn.dataset.label = btn.textContent;
          btn.textContent = '已复制';
          btn.classList.add('is-copied');
          window.setTimeout(() => {
            btn.textContent = btn.dataset.label || '复制';
            btn.classList.remove('is-copied');
          }, 1500);
        });
      });
    });
  }

  /* ==========================================================================
     术语弹窗
     ========================================================================== */
  const termPopover = $('#termPopover');
  const termBackdrop = $('#termBackdrop');
  const termState = { open: false, termId: null, anchor: null };

  function fillTermPopover(termId) {
    const t = GLOSSARY.terms[termId];
    if (!t) return false;
    $('#termPopoverCat').textContent = t.category || '术语';
    const title = $('#termPopoverTitle');
    title.textContent = t.name;
    title.classList.toggle('is-mono', !!t.mono);
    $('#termPopoverShort').innerHTML = t.short || '';
    $('#termPopoverPoints').innerHTML = (t.points || []).slice(0, 4).map((p) => `<li>${p}</li>`).join('');
    $('#termPopoverRelated').innerHTML = (t.related || [])
      .filter((id) => GLOSSARY.terms[id])
      .map((id) => `<button type="button" class="term-chip" data-related-term="${escapeHtml(id)}">${escapeHtml(GLOSSARY.terms[id].name)}</button>`)
      .join('');
    $('#termPopoverDetail').href = '../terms/' + encodeURIComponent(termId) + '.html';
    const askBtn = $('#termPopoverAsk');
    if (askBtn) askBtn.dataset.term = termId;
    return true;
  }
  function positionTermPopover(anchor) {
    if (isMobile() || !anchor) {
      if (isMobile()) {
        termPopover.style.left = '';
        termPopover.style.top = '';
      }
      return;
    }
    if (!anchor.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    const pw = termPopover.offsetWidth || 388;
    const ph = termPopover.offsetHeight || 320;
    const gap = 10;
    const margin = 12;
    let left = rect.left + rect.width / 2 - pw / 2;
    left = Math.max(margin, Math.min(window.innerWidth - pw - margin, left));
    let top = rect.bottom + gap;
    if (top + ph > window.innerHeight - margin) {
      const above = rect.top - ph - gap;
      top = above >= margin ? above : Math.max(margin, window.innerHeight - ph - margin);
    }
    termPopover.style.left = Math.round(left) + 'px';
    termPopover.style.top = Math.round(top) + 'px';
  }
  function openTermPopover(termId, anchor) {
    if (!fillTermPopover(termId)) return;
    termState.open = true;
    termState.termId = termId;
    termState.anchor = anchor || termState.anchor;
    termPopover.classList.add('is-open');
    termBackdrop.classList.add('is-open');
    hideSelectionButton();
    const useAnchor = termState.anchor;
    window.requestAnimationFrame(() => {
      if (!termState.open) return;
      positionTermPopover(useAnchor);
    });
  }
  function closeTermPopover() {
    if (!termState.open && !termPopover.classList.contains('is-open')) return;
    termState.open = false;
    termState.termId = null;
    termState.anchor = null;
    termPopover.classList.remove('is-open');
    termBackdrop.classList.remove('is-open');
  }
  function bindTermPopover() {
    if (!termPopover) return;
    document.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;
      const link = target.closest('a.term');
      if (link && link.dataset.term) {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button === 1) return;
        e.preventDefault();
        openTermPopover(link.dataset.term, link);
        return;
      }
      const chip = target.closest('[data-open-term]');
      if (chip) {
        e.preventDefault();
        openTermPopover(chip.dataset.openTerm, chip);
      }
    });
    termBackdrop.addEventListener('click', closeTermPopover);
    $('#termPopoverClose').addEventListener('click', closeTermPopover);
    termPopover.addEventListener('click', (e) => {
      const target = e.target;
      if (!target || !target.closest) return;
      const rel = target.closest('[data-related-term]');
      if (rel) {
        e.preventDefault();
        openTermPopover(rel.dataset.relatedTerm, null);
        return;
      }
      if (target.closest('#termPopoverAsk')) {
        const id = termState.termId;
        if (!id || !GLOSSARY.terms[id]) return;
        closeTermPopover();
        openAI({ mode: 'term', topicId: id });
      }
    });
  }

  /* ==========================================================================
     划词问 AI（真实后端流式）
     ========================================================================== */
  const selectionBtn = $('#selectionAiBtn');
  let pendingSelection = '';
  let selectionBtnActive = false;
  let selectionHideTimer = null;
  let selectionChangeTimer = null;

  function hideSelectionButton() {
    window.clearTimeout(selectionHideTimer);
    if (selectionBtn) selectionBtn.classList.remove('is-visible');
  }
  function scheduleHideSelectionButton() {
    window.clearTimeout(selectionHideTimer);
    if (selectionBtnActive) return;
    selectionHideTimer = window.setTimeout(() => {
      if (!selectionBtnActive && selectionBtn) selectionBtn.classList.remove('is-visible');
    }, 240);
  }
  function selectionTouchesBlockedElement(range) {
    const nodes = [range.startContainer, range.endContainer];
    for (const node of nodes) {
      const el = node && (node.nodeType === 1 ? node : node.parentElement);
      if (el && el.closest('button, .code-bar, input, textarea, .no-select-ai')) return true;
    }
    return false;
  }
  function handleSelectionChange() {
    if (!selectionBtn) return;
    if (aiState.open) { hideSelectionButton(); return; }
    const sel = window.getSelection ? window.getSelection() : null;
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      scheduleHideSelectionButton();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!article || !article.contains(range.commonAncestorContainer) || selectionTouchesBlockedElement(range)) {
      scheduleHideSelectionButton();
      return;
    }
    const raw = sel.toString().replace(/\s+/g, ' ').trim();
    if (raw.length < 2) {
      scheduleHideSelectionButton();
      return;
    }
    pendingSelection = raw.length > 1600 ? raw.slice(0, 1600) + '…' : raw;
    window.clearTimeout(selectionHideTimer);
    selectionBtn.classList.add('is-visible');
    if (isMobile()) {
      selectionBtn.style.left = '';
      selectionBtn.style.top = '';
      return;
    }
    const rects = range.getClientRects();
    const rect = rects && rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    if (!rect || (!rect.width && !rect.height)) return;
    const btnW = selectionBtn.offsetWidth || 106;
    const btnH = selectionBtn.offsetHeight || 34;
    let left = rect.right - btnW / 2;
    left = Math.max(12, Math.min(window.innerWidth - btnW - 12, left));
    let top = rect.bottom + 10;
    if (top + btnH > window.innerHeight - 12) top = Math.max(12, rect.top - btnH - 10);
    selectionBtn.style.left = Math.round(left) + 'px';
    selectionBtn.style.top = Math.round(top) + 'px';
  }
  function bindSelectionAi() {
    if (!selectionBtn) return;
    document.addEventListener('selectionchange', () => {
      window.clearTimeout(selectionChangeTimer);
      selectionChangeTimer = window.setTimeout(handleSelectionChange, 70);
    });
    document.addEventListener('mouseup', () => {
      window.setTimeout(handleSelectionChange, 10);
    });
    document.addEventListener('touchend', () => {
      if (aiState.open) return;
      window.setTimeout(handleSelectionChange, 180);
    }, { passive: true });
    let lastSelectionActivation = 0;
    function activateSelectionAi() {
      if (aiState.open) return;
      const now = Date.now();
      if (now - lastSelectionActivation < 350) return;
      lastSelectionActivation = now;
      const text = pendingSelection;
      selectionBtnActive = false;
      hideSelectionButton();
      const sel = window.getSelection ? window.getSelection() : null;
      if (sel && sel.removeAllRanges) {
        try { sel.removeAllRanges(); } catch (err) { /* ignore */ }
      }
      if (!text) return;
      openAI({ mode: 'selection', selectionText: text });
    }
    selectionBtn.addEventListener('pointerdown', (e) => {
      if (typeof e.button === 'number' && e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      selectionBtnActive = true;
      window.clearTimeout(selectionHideTimer);
      activateSelectionAi();
    });
    window.addEventListener('pointerup', () => {
      if (!selectionBtnActive) return;
      window.setTimeout(() => {
        if (selectionBtnActive) {
          selectionBtnActive = false;
          selectionBtn.classList.remove('is-visible');
        }
      }, 380);
    }, { passive: true });
    selectionBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      activateSelectionAi();
    });
  }

  /* ---------- AI 抽屉 / 真实请求 ---------- */
  const aiDrawer = $('#aiDrawer');
  const aiBackdrop = $('#aiBackdrop');
  const aiMessages = $('#aiMessages');
  const aiQuote = $('#aiQuote');
  const aiQuoteText = $('#aiQuoteText');
  const aiContextText = $('#aiContextText');
  const aiSuggestions = $('#aiSuggestions');
  const aiInput = $('#aiInput');
  const aiSend = $('#aiSend');
  const aiForm = $('#aiForm');
  const aiAuthGate = $('#aiAuthGate');
  const aiAuthForm = $('#aiAuthForm');
  const aiAuthInput = $('#aiAuthInput');
  const aiAuthError = $('#aiAuthError');
  const aiAuthSubmit = $('#aiAuthSubmit');
  const aiAuthCancel = $('#aiAuthCancel');
  const aiLogoutBtn = $('#aiLogoutBtn');
  const aiLauncherBtn = $('#aiLauncherBtn');

  const AI_SUGGESTIONS = {
    selection: ['举个例子说明', '它在整条链路里的位置？', '有什么易错点？'],
    term: ['举个例子说明', '它在整条链路里的位置？', '有什么易错点？'],
    quizReview: ['总结本章 3 个关键点', '最易错的是哪一题？', '再测一次前怎么复习？']
  };

  const aiState = {
    open: false,
    mode: null,
    selection: '',
    topicId: null,
    reviewData: null,
    messages: [],
    busy: false,
    abortController: null,
    suggestions: [],
    sessionId: '',
    activeTyping: null
  };

  let aiAuthenticated = false;
  let aiAuthBusy = false;

  function updateAiAuthUi() {
    if (aiLogoutBtn) aiLogoutBtn.hidden = !aiAuthenticated;
  }
  function setAiAuthError(message) {
    if (!aiAuthError) return;
    if (!message) {
      aiAuthError.hidden = true;
      aiAuthError.textContent = '';
      return;
    }
    aiAuthError.textContent = message;
    aiAuthError.hidden = false;
  }
  function showAiAuthGate() {
    if (!aiAuthGate) return;
    aiAuthGate.hidden = false;
    setAiAuthError('');
    if (aiAuthInput) {
      aiAuthInput.disabled = false;
      aiAuthInput.value = '';
      window.setTimeout(() => { try { aiAuthInput.focus(); } catch (err) { /* ignore */ } }, 70);
    }
    if (aiAuthSubmit) {
      aiAuthSubmit.disabled = false;
      aiAuthSubmit.textContent = '解锁 AI 助教';
    }
    aiAuthBusy = false;
  }
  function hideAiAuthGate() {
    if (aiAuthGate) aiAuthGate.hidden = true;
    setAiAuthError('');
  }
  function refreshAiSession() {
    fetch('/api/auth/session', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data) return;
        aiAuthenticated = !!data.authenticated;
        updateAiAuthUi();
      })
      .catch(() => {});
  }
  async function submitAiAuth() {
    if (aiAuthBusy || !aiAuthInput) return;
    const passcode = aiAuthInput.value;
    if (!passcode) {
      setAiAuthError('请输入访问口令。');
      return;
    }
    aiAuthBusy = true;
    setAiAuthError('');
    aiAuthInput.disabled = true;
    if (aiAuthSubmit) {
      aiAuthSubmit.disabled = true;
      aiAuthSubmit.textContent = '验证中…';
    }
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode })
      });
      let data = null;
      try { data = await res.json(); } catch (err) { /* ignore */ }
      if (!res.ok) throw new Error((data && data.error) || '口令验证失败，请重试。');
      aiAuthenticated = true;
      updateAiAuthUi();
      hideAiAuthGate();
      aiAuthInput.value = '';
      if (aiState.open) requestAi();
    } catch (err) {
      setAiAuthError(err && err.message ? err.message : '暂时无法验证口令，请稍后再试。');
    } finally {
      aiAuthBusy = false;
      if (aiAuthInput) aiAuthInput.disabled = false;
      if (aiAuthSubmit) {
        aiAuthSubmit.disabled = false;
        aiAuthSubmit.textContent = '解锁 AI 助教';
      }
      if (aiAuthGate && !aiAuthGate.hidden && aiAuthInput) {
        try { aiAuthInput.focus(); } catch (err) { /* ignore */ }
      }
    }
  }

  function renderAiSuggestions() {
    if (!aiSuggestions) return;
    aiSuggestions.innerHTML = aiState.suggestions
      .map((text) => `<button type="button" class="ai-suggestion" data-suggestion="${escapeHtml(text)}">${escapeHtml(text)}</button>`)
      .join('');
  }
  function updateAiSendState() {
    if (!aiInput || !aiSend) return;
    aiSend.disabled = aiState.busy || !aiInput.value.trim();
    $$('.ai-suggestion', aiSuggestions).forEach((btn) => { btn.disabled = aiState.busy; });
  }
  function setAiBusy(busy) {
    aiState.busy = !!busy;
    updateAiSendState();
  }
  function appendAiMessage(role, content, isTyping) {
    const wrap = document.createElement('div');
    wrap.className = 'ai-msg ai-msg-' + role;
    if (role === 'assistant') {
      wrap.innerHTML = '<div class="ai-avatar" aria-hidden="true"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg></div><div class="ai-answer"><div class="ai-bubble"></div><div class="ai-sources" hidden></div></div>';
    } else {
      wrap.innerHTML = '<div class="ai-bubble"></div>';
    }
    const bubble = wrap.querySelector('.ai-bubble');
    if (isTyping) {
      bubble.innerHTML = '<span class="typing-dots" role="status" aria-label="AI 正在思考"><i></i><i></i><i></i></span>';
    } else if (role === 'user') {
      bubble.textContent = content;
    } else {
      bubble.innerHTML = content;
    }
    aiMessages.appendChild(wrap);
    aiMessages.scrollTop = aiMessages.scrollHeight;
    return wrap;
  }
  function renderAiSources(msgEl, sources) {
    if (!msgEl) return;
    const box = msgEl.querySelector('.ai-sources');
    if (!box) return;
    const list = Array.isArray(sources) ? sources.filter(Boolean).slice(0, 4) : [];
    if (!list.length) {
      box.hidden = true;
      return;
    }
    const items = list.map((s) => {
      let href = '#';
      let label = '';
      if (s.type === 'term' && s.termId) {
        href = '../terms/' + encodeURIComponent(s.termId) + '.html';
        label = '术语 · ' + (s.termName || s.termId);
      } else if (s.lessonId) {
        href = '../lessons/' + encodeURIComponent(s.lessonId) + '.html'
          + (s.sectionId ? '#' + encodeURIComponent(s.sectionId) : '');
        label = (s.lessonLabel || ('第 ' + s.lessonId + ' 课'))
          + (s.sectionTitle ? ' · ' + s.sectionTitle : '');
      }
      if (!label) return '';
      return `<a class="ai-source" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`;
    }).filter(Boolean);
    if (!items.length) {
      box.hidden = true;
      return;
    }
    box.innerHTML = '<span class="ai-sources-label">参考来源</span>' + items.join('');
    box.hidden = false;
  }
  function scrollAiToBottom() {
    aiMessages.scrollTop = aiMessages.scrollHeight;
  }
  function isNearBottom() {
    return aiMessages.scrollHeight - aiMessages.scrollTop - aiMessages.clientHeight < 90;
  }
  function appendAiError(message) {
    const wrap = document.createElement('div');
    wrap.className = 'ai-msg ai-msg-assistant ai-msg-error';
    wrap.innerHTML = '<div class="ai-avatar" aria-hidden="true"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg></div>' +
      '<div class="ai-bubble"><p class="ai-error-text"></p><button type="button" class="ai-retry-btn">重试</button></div>';
    wrap.querySelector('.ai-error-text').textContent = message || 'AI 助教暂时不可用，请稍后再试。';
    aiMessages.appendChild(wrap);
    aiMessages.scrollTop = aiMessages.scrollHeight;
    return wrap;
  }

  /* 安全地把 AI 的 Markdown 风格文本转成 HTML */
  function inlineAi(text) {
    let s = escapeHtml(text);
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    return s;
  }
  function renderAiMarkdown(raw) {
    const src = String(raw || '').replace(/\r\n?/g, '\n').trim();
    if (!src) return '';
    const codeBlocks = [];
    const tokenized = src.replace(/```[^\n]*\n?([\s\S]*?)```/g, (m, code) => {
      codeBlocks.push(code.replace(/\n+$/, ''));
      return `\n\n\u0000CB${codeBlocks.length - 1}\u0000\n\n`;
    });
    let html = '';
    for (const block of tokenized.split(/\n\s*\n/)) {
      const trimmed = block.trim();
      if (!trimmed) continue;
      const cb = /^\u0000CB(\d+)\u0000$/.exec(trimmed);
      if (cb) {
        html += `<pre class="ai-code"><code>${escapeHtml(codeBlocks[Number(cb[1])] || '')}</code></pre>`;
        continue;
      }
      let lines = trimmed.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length) continue;
      if (lines.every((l) => /^[-*•]\s+/.test(l))) {
        html += '<ul>' + lines.map((l) => `<li>${inlineAi(l.replace(/^[-*•]\s+/, ''))}</li>`).join('') + '</ul>';
        continue;
      }
      if (lines.every((l) => /^\d+[.、)]\s+/.test(l))) {
        html += '<ol>' + lines.map((l) => `<li>${inlineAi(l.replace(/^\d+[.、)]\s+/, ''))}</li>`).join('') + '</ol>';
        continue;
      }
      if (lines.every((l) => l.startsWith('>'))) {
        html += '<blockquote>' + lines.map((l) => inlineAi(l.replace(/^>\s?/, ''))).join('<br>') + '</blockquote>';
        continue;
      }
      if (/^#{1,6}\s+/.test(lines[0])) {
        html += `<p class="ai-heading"><strong>${inlineAi(lines[0].replace(/^#{1,6}\s+/, ''))}</strong></p>`;
        continue;
      }
      html += '<p>' + lines.map((l) => inlineAi(l.replace(/^#{1,6}\s+/, ''))).join('<br>') + '</p>';
    }
    return html || '<p></p>';
  }

  function buildQuizReviewPayload() {
    if (!aiState.reviewData) return undefined;
    const rd = aiState.reviewData;
    return {
      score: rd.score,
      total: rd.total,
      wrong: (rd.wrongItems || []).slice(0, 8).map((item) => ({
        prompt: item.prompt,
        userText: item.userText,
        correctText: item.correctText,
        explanation: item.explanation
      }))
    };
  }
  function buildAiRequestPayload() {
    const picked = [];
    let total = 0;
    const maxTotal = 17500;
    const maxItem = 3800;
    for (let i = aiState.messages.length - 1; i >= 0 && picked.length < 16; i--) {
      const msg = aiState.messages[i];
      if (!msg || typeof msg.content !== 'string') continue;
      let content = msg.content.trim();
      if (!content) continue;
      if (content.length > maxItem) content = content.slice(0, maxItem - 1) + '…';
      if (total + content.length > maxTotal) break;
      picked.unshift({ role: msg.role, content });
      total += content.length;
    }
    while (picked.length && picked[0].role !== 'user') picked.shift();
    const payload = {
      lessonId: LESSON_ID,
      mode: aiState.mode,
      messages: picked,
      aiSessionId: aiState.sessionId
    };
    if (aiState.selection) payload.selection = aiState.selection;
    if (aiState.topicId) payload.termId = aiState.topicId;
    if (aiState.mode === 'quizReview') {
      const review = buildQuizReviewPayload();
      if (review) payload.quizReview = review;
    }
    return payload;
  }

  function smartScrollAfterAnswer(msgEl) {
    const box = aiMessages;
    const boxRect = box.getBoundingClientRect();
    const msgRect = msgEl.getBoundingClientRect();
    const msgTop = msgRect.top - boxRect.top + box.scrollTop;
    if (msgRect.height > box.clientHeight - 24) {
      box.scrollTo({ top: Math.max(0, msgTop - 6), behavior: 'smooth' });
    } else {
      box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' });
    }
  }

  async function requestAi() {
    if (!aiState.open || aiState.busy) return;
    setAiBusy(true);
    const typingEl = appendAiMessage('assistant', '', true);
    aiState.activeTyping = typingEl;
    const controller = new AbortController();
    aiState.abortController = controller;
    let full = '';
    let pendingSources = [];
    let finished = false;
    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildAiRequestPayload()),
        signal: controller.signal
      });
      if (res.status === 401) {
        const authErr = new Error('需要访问口令');
        authErr.authRequired = true;
        throw authErr;
      }
      if (!res.ok) {
        let msg = `AI 助教暂时不可用（${res.status}）`;
        try {
          const data = await res.json();
          if (data && data.error) msg = data.error;
        } catch (err) { /* ignore */ }
        throw new Error(msg);
      }
      if (!res.body) throw new Error('浏览器不支持流式响应');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let done = false;
      while (!done) {
        const { value, done: streamDone } = await reader.read();
        if (streamDone) break;
        buffer += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line || !line.startsWith('data:')) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr) continue;
          let evt;
          try { evt = JSON.parse(dataStr); } catch (err) { continue; }
          if (evt.type === 'delta' && typeof evt.text === 'string') {
            if (!full) {
              const bubble = typingEl.querySelector('.ai-bubble');
              if (bubble) {
                bubble.innerHTML = '';
                bubble.classList.add('is-streaming');
              }
            }
            const stick = isNearBottom() || full.length < 80;
            full += evt.text;
            const bubble = typingEl.querySelector('.ai-bubble');
            if (bubble) bubble.textContent = full;
            if (stick) scrollAiToBottom();
          } else if (evt.type === 'sources') {
            pendingSources = Array.isArray(evt.sources) ? evt.sources : [];
            renderAiSources(typingEl, evt.sources);
          } else if (evt.type === 'done') {
            done = true;
          } else if (evt.type === 'error') {
            throw new Error(evt.message || '回答中断了，请重试。');
          }
        }
      }
      if (controller.signal.aborted || aiState.abortController !== controller) return;
      if (!typingEl.isConnected) return;
      if (!full.trim()) throw new Error('模型没有返回内容，请重试。');
      const bubble = typingEl.querySelector('.ai-bubble');
      if (bubble) {
        bubble.classList.remove('is-streaming');
        bubble.innerHTML = renderAiMarkdown(full);
      }
      aiState.messages.push({ role: 'assistant', content: full, sources: pendingSources });
      if (aiState.activeTyping === typingEl) aiState.activeTyping = null;
      finished = true;
      setAiBusy(false);
      aiState.abortController = null;
      smartScrollAfterAnswer(typingEl);
    } catch (err) {
      if (controller.signal.aborted || aiState.abortController !== controller) return;
      if (!typingEl.isConnected) return;
      if (typingEl) typingEl.remove();
      if (aiState.activeTyping === typingEl) aiState.activeTyping = null;
      aiState.abortController = null;
      setAiBusy(false);
      if (err && err.authRequired) {
        aiAuthenticated = false;
        updateAiAuthUi();
        showAiAuthGate();
        return;
      }
      if (full.trim()) {
        // 已经收到部分内容但中途出错：把已收到的部分保留下来
        const partial = appendAiMessage('assistant', renderAiMarkdown(full));
        partial.classList.add('ai-msg-partial');
      }
      appendAiError(err && err.message ? err.message : 'AI 助教暂时不可用，请稍后再试。');
      void finished;
    }
  }

  function submitAiQuestion(text) {
    const q = String(text || '').trim();
    if (!q || aiState.busy || !aiState.open) return;
    appendAiMessage('user', q);
    aiState.messages.push({ role: 'user', content: q });
    if (aiInput) aiInput.value = '';
    updateAiSendState();
    requestAi();
  }

  function openAI(options) {
    if (!AI_ENABLED || !aiDrawer) return;
    const opts = options || {};
    const idle = !!opts.idle;
    const mode = opts.mode || 'selection';
    if (quizState.open) closeQuiz({ keepScrollLock: true });
    if (termState.open) closeTermPopover();
    hideSelectionButton();

    const hasThread = aiState.messages.length > 0 && aiMessages.children.length > 0;

    // 点击常驻「AI 助教」且已有对话：只重新打开抽屉，原对话与上下文全部保留
    if (idle && hasThread) {
      aiState.open = true;
      aiDrawer.classList.add('is-open');
      aiBackdrop.classList.add('is-open');
      aiDrawer.setAttribute('aria-hidden', 'false');
      document.body.classList.add('no-scroll');
      hideAiAuthGate();
      updateAiSendState();
      aiMessages.scrollTop = aiMessages.scrollHeight;
      window.setTimeout(() => {
        if (!aiState.open || isMobile() || !aiInput) return;
        if (aiAuthGate && !aiAuthGate.hidden) return;
        try { aiInput.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      }, 260);
      return;
    }

    if (aiState.abortController) {
      try { aiState.abortController.abort(); } catch (err) { /* ignore */ }
    }
    if (aiState.activeTyping && aiState.activeTyping.isConnected) {
      aiState.activeTyping.remove();
    }
    aiState.activeTyping = null;
    aiState.abortController = null;
    aiState.busy = false;
    aiState.open = true;
    aiState.mode = mode;
    aiState.selection = opts.selectionText || '';
    aiState.topicId = opts.topicId || null;
    aiState.reviewData = opts.reviewData || null;

    if (!hasThread) {
      aiState.messages = [];
      aiState.sessionId = (window.crypto && typeof window.crypto.randomUUID === 'function')
        ? window.crypto.randomUUID()
        : 'cfw-' + Date.now() + '-' + Math.random().toString(36).slice(2);
      aiMessages.innerHTML = '';
    }
    if (aiInput) aiInput.value = '';

    let initialQuestion = '';
    if (idle) {
      aiState.mode = 'selection';
      aiState.selection = '';
      aiQuote.hidden = true;
      aiQuoteText.textContent = '';
      aiContextText.textContent = `${LESSON_LABEL} · 向 AI 助教提问`;
      aiInput.placeholder = '就本课内容提问…';
      aiState.suggestions = ['这课主线怎么理解？', '最容易混淆的点？', '举个例子说明'];
    } else if (mode === 'selection' && aiState.selection) {
      aiQuote.hidden = false;
      aiQuoteText.textContent = aiState.selection;
      aiContextText.textContent = `${LESSON_LABEL} · 已选中 ${Math.min(aiState.selection.length, 1600)} 字`;
      aiInput.placeholder = '就这段内容继续追问…';
      aiState.suggestions = AI_SUGGESTIONS.selection.slice();
      initialQuestion = '请解释我选中的这段内容。';
    } else if (mode === 'term' && GLOSSARY.terms[aiState.topicId]) {
      const t = GLOSSARY.terms[aiState.topicId];
      aiQuote.hidden = false;
      aiQuoteText.textContent = `术语：${t.name} · ${t.category || ''}`;
      aiContextText.textContent = `${LESSON_LABEL} · 术语问答`;
      aiInput.placeholder = `继续追问 ${t.name}…`;
      aiState.suggestions = AI_SUGGESTIONS.term.slice();
      initialQuestion = `请解释「${t.name}」在《${LESSON_TITLE}》里的作用。`;
    } else if (mode === 'quizReview' && aiState.reviewData) {
      aiQuote.hidden = true;
      aiQuoteText.textContent = '';
      aiContextText.textContent = `${LESSON_LABEL} · 测试复盘`;
      aiInput.placeholder = '问 AI 助教关于这次测试…';
      aiState.suggestions = AI_SUGGESTIONS.quizReview.slice();
      const wrongCount = (aiState.reviewData.wrongItems || []).length;
      initialQuestion = wrongCount ? '帮我讲解这次测试的错题。' : '我全答对了，帮我总结本课的重点。';
    } else {
      // 兜底
      aiState.mode = 'selection';
      aiQuote.hidden = true;
      aiContextText.textContent = LESSON_LABEL;
      aiInput.placeholder = '继续追问…';
      aiState.suggestions = AI_SUGGESTIONS.selection.slice();
      initialQuestion = '请帮我梳理一下这一课的重点。';
    }

    renderAiSuggestions();
    updateAiSendState();
    aiDrawer.classList.add('is-open');
    aiBackdrop.classList.add('is-open');
    aiDrawer.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');

    if (idle) {
      appendAiMessage('assistant', '我是 AI 助教，可以就本课内容直接提问，或点下方快捷问题。');
    } else {
      appendAiMessage('user', initialQuestion);
      aiState.messages.push({ role: 'user', content: initialQuestion });
      requestAi();
    }
    window.setTimeout(() => {
      if (!aiState.open || isMobile() || !aiInput) return;
      if (aiAuthGate && !aiAuthGate.hidden) return;
      try { aiInput.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }, 280);
  }

  function closeAI() {
    if (!aiState.open && !aiDrawer.classList.contains('is-open')) return;
    aiState.open = false;
    hideAiAuthGate();
    aiDrawer.classList.remove('is-open');
    aiBackdrop.classList.remove('is-open');
    aiDrawer.setAttribute('aria-hidden', 'true');
    document.body.classList.remove('no-scroll');
    // 不中止请求、不清空消息：再次打开时保留上次对话（流式回复可继续完成）
  }

  function bindAI() {
    if (!AI_ENABLED || !aiDrawer) return;
    // 点击阴影可收起抽屉；对话会保留，再次打开可继续
    aiBackdrop.addEventListener('click', closeAI);
    if (aiLauncherBtn) {
      aiLauncherBtn.addEventListener('click', () => openAI({ idle: true }));
    }
    $('#aiClose').addEventListener('click', closeAI);
    aiForm.addEventListener('submit', (e) => {
      e.preventDefault();
      submitAiQuestion(aiInput.value);
    });
    aiInput.addEventListener('input', updateAiSendState);
    aiSuggestions.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-suggestion]');
      if (!btn || btn.disabled) return;
      submitAiQuestion(btn.dataset.suggestion);
    });
    aiMessages.addEventListener('click', (e) => {
      const retry = e.target.closest('.ai-retry-btn');
      if (!retry || aiState.busy) return;
      const errBubble = retry.closest('.ai-msg');
      if (errBubble) errBubble.remove();
      requestAi();
    });
    if (aiAuthForm) {
      aiAuthForm.addEventListener('submit', (e) => {
        e.preventDefault();
        submitAiAuth();
      });
    }
    if (aiAuthCancel) {
      aiAuthCancel.addEventListener('click', () => {
        hideAiAuthGate();
        closeAI();
      });
    }
    if (aiLogoutBtn) {
      aiLogoutBtn.addEventListener('click', async () => {
        if (aiLogoutBtn.disabled) return;
        aiLogoutBtn.disabled = true;
        try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (err) { /* ignore */ }
        aiLogoutBtn.disabled = false;
        aiAuthenticated = false;
        updateAiAuthUi();
        if (UI && typeof UI.showToast === 'function') UI.showToast('已退出 AI 登录');
      });
    }
    refreshAiSession();
  }

  /* ==========================================================================
     章节测试
     ========================================================================== */
  const quizModal = $('#quizModal');
  const quizBackdrop = $('#quizBackdrop');
  const quizBody = $('#quizBody');
  const quizProgressLabel = $('#quizProgressLabel');
  const quizProgressFill = $('#quizProgressFill');
  const quizHeadSub = $('#quizHeadSub');

  const QUIZ_TITLE = $('#quizTitle');
  let quizState = {
    open: false,
    index: 0,
    items: [],
    answers: [],
    selected: null,
    submitted: false,
    score: 0
  };

  function shuffle(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }
  function optionDisplayText(item, idx) {
    const prefix = item.type === 'judge' ? '' : `${String.fromCharCode(65 + idx)}. `;
    return prefix + item.displayOptions[idx];
  }
  function startQuizSession() {
    const questions = (PAGE.quiz.questions || []).map((q, qi) => {
      const options = Array.isArray(q.options) ? q.options : [];
      const order = q.type === 'single' ? shuffle(options.map((_, i) => i)) : options.map((_, i) => i);
      return {
        id: q.id || `q${qi + 1}`,
        type: q.type === 'judge' ? 'judge' : 'single',
        tag: q.tag || 'core',
        priorQuote: q.priorQuote || null,
        prompt: q.prompt,
        explanation: q.explanation,
        order: order,
        displayOptions: order.map((i) => options[i]),
        correctDisplay: order.indexOf(q.answer)
      };
    });
    quizState = {
      open: quizState.open,
      index: 0,
      items: questions,
      answers: [],
      selected: null,
      submitted: false,
      score: 0
    };
    quizProgressLabel.hidden = false;
    quizProgressLabel.textContent = `1 / ${questions.length}`;
    quizProgressFill.style.width = `${(1 / Math.max(1, questions.length)) * 100}%`;
    quizHeadSub.textContent = '单选 + 判断 · 提交后立即看解析';
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const total = quizState.items.length;
    const index = quizState.index;
    const item = quizState.items[index];
    quizState.selected = null;
    quizState.submitted = false;
    quizProgressLabel.hidden = false;
    quizProgressLabel.textContent = `${index + 1} / ${total}`;
    quizProgressFill.style.width = `${((index + 1) / total) * 100}%`;
    quizHeadSub.textContent = item.type === 'judge' ? '判断题 · 提交后立即看解析' : '单选题 · 提交后立即看解析';

    const tag = QUIZ_TAGS[item.tag] || { label: item.tag, className: '' };
    const isJudge = item.type === 'judge';
    const optionsHtml = item.displayOptions.map((opt, idx) => {
      const marker = isJudge ? (opt === '对' ? '✓' : '✗') : String.fromCharCode(65 + idx);
      return `
        <button type="button" class="q-option" data-option-index="${idx}" role="radio" aria-checked="false">
          <span class="q-option-marker" aria-hidden="true">${marker}</span>
          <span class="q-option-text">${opt}</span>
          <span class="q-option-flag" aria-hidden="true"></span>
        </button>`;
    }).join('');

    quizBody.innerHTML = `
      <div class="quiz-question">
        <div class="quiz-meta-row">
          <span class="q-tag ${tag.className}">${escapeHtml(tag.label)}</span>
          <span class="q-type">${isJudge ? '判断题' : '单选题'}</span>
          ${item.priorQuote ? `<div class="prior-quote"><span class="prior-icon" aria-hidden="true">↺</span><span>${item.priorQuote}</span></div>` : ''}
        </div>
        <h2 class="q-prompt" id="quizQuestionPrompt">${item.prompt}</h2>
        <div class="q-options" role="radiogroup" aria-labelledby="quizQuestionPrompt">
          ${optionsHtml}
        </div>
        <div class="q-feedback" id="quizFeedback" hidden></div>
        <div class="q-actions">
          <span class="q-hint" id="quizHint">${isJudge ? '选择「对」或「错」后提交' : '选择一个答案后提交'}</span>
          <button type="button" class="btn btn-primary" id="quizSubmitBtn" disabled>提交答案</button>
        </div>
      </div>`;
    quizBody.scrollTop = 0;
  }

  function selectQuizOption(optIndex) {
    if (!quizState.open || quizState.submitted) return;
    quizState.selected = optIndex;
    $$('.q-option', quizBody).forEach((btn) => {
      const on = Number(btn.dataset.optionIndex) === optIndex;
      btn.classList.toggle('is-selected', on);
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    const submit = $('#quizSubmitBtn');
    if (submit) submit.disabled = false;
    const hint = $('#quizHint');
    if (hint) hint.textContent = '已选择，可以提交了';
  }

  function submitQuizAnswer() {
    if (!quizState.open || quizState.submitted || quizState.selected == null) return;
    const item = quizState.items[quizState.index];
    const selected = quizState.selected;
    const isCorrect = selected === item.correctDisplay;
    quizState.submitted = true;
    quizState.answers.push({ item: item, selected: selected, isCorrect: isCorrect });

    $$('.q-option', quizBody).forEach((btn) => {
      const idx = Number(btn.dataset.optionIndex);
      btn.classList.add('is-locked');
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('tabindex', '-1');
      const flag = btn.querySelector('.q-option-flag');
      if (idx === item.correctDisplay) {
        btn.classList.add('is-correct');
        if (flag) flag.textContent = '正确答案';
      } else if (idx === selected) {
        btn.classList.add('is-wrong');
        if (flag) flag.textContent = '你的选择';
      } else {
        btn.classList.add('is-muted');
      }
    });

    const feedback = $('#quizFeedback');
    if (feedback) {
      feedback.hidden = false;
      feedback.className = 'q-feedback ' + (isCorrect ? 'is-correct' : 'is-wrong');
      const correctLabel = item.type === 'judge'
        ? `「${optionDisplayText(item, item.correctDisplay)}」`
        : String.fromCharCode(65 + item.correctDisplay);
      feedback.innerHTML = `
        <div class="q-feedback-head">
          <span aria-hidden="true">${isCorrect ? '✓' : '✕'}</span>
          <span>${isCorrect ? '回答正确' : '答错了 · 正确答案：' + correctLabel}</span>
        </div>
        <div class="q-feedback-body">
          ${isCorrect ? '' : `<p class="q-feedback-correct"><strong>正确选项：</strong>${optionDisplayText(item, item.correctDisplay)}</p>`}
          <p>${item.explanation}</p>
        </div>`;
    }
    const hint = $('#quizHint');
    if (hint) hint.textContent = isCorrect ? '已答对，继续下一题' : '看清解析，记住这个区别';
    const last = quizState.index >= quizState.items.length - 1;
    const submit = $('#quizSubmitBtn');
    if (submit) {
      submit.textContent = last ? '查看成绩' : '下一题 →';
      submit.disabled = false;
    }
    window.setTimeout(() => {
      quizBody.scrollTo({ top: quizBody.scrollHeight, behavior: 'smooth' });
    }, 60);
  }

  function handleQuizSubmitOrNext() {
    if (!quizState.open) return;
    if (!quizState.submitted) {
      submitQuizAnswer();
      return;
    }
    if (quizState.index >= quizState.items.length - 1) renderQuizResult();
    else {
      quizState.index += 1;
      renderQuizQuestion();
    }
  }

  function buildReviewData() {
    const total = quizState.items.length;
    const score = quizState.score;
    const wrongItems = quizState.answers
      .filter((a) => !a.isCorrect)
      .map((a) => ({
        prompt: a.item.prompt,
        userText: optionDisplayText(a.item, a.selected),
        correctText: optionDisplayText(a.item, a.item.correctDisplay),
        explanation: a.item.explanation
      }));
    return { score: score, total: total, wrongItems: wrongItems, allCorrect: wrongItems.length === 0 };
  }

  function renderQuizResult() {
    const total = quizState.items.length;
    const score = quizState.answers.filter((a) => a.isCorrect).length;
    const wrongAnswers = quizState.answers.filter((a) => !a.isCorrect);
    quizState.score = score;

    readMarked = true;
    UI.updateLessonProgress(LESSON_ID, {
      read: true,
      quiz: true,
      score: score,
      total: total,
      ts: Date.now()
    });
    updateCourseMarks();
    updateLastScoreUI();

    quizProgressLabel.hidden = false;
    quizProgressLabel.textContent = '已完成';
    quizProgressFill.style.width = '100%';
    quizHeadSub.textContent = AI_ENABLED
      ? '选项顺序每次打乱 · 可重测或让 AI 助教复盘'
      : '选项顺序每次打乱 · 可重测';

    const tagStats = {};
    Object.keys(QUIZ_TAGS).forEach((key) => { tagStats[key] = { total: 0, correct: 0 }; });
    quizState.answers.forEach((a) => {
      const key = a.item.tag;
      if (!tagStats[key]) tagStats[key] = { total: 0, correct: 0 };
      tagStats[key].total += 1;
      if (a.isCorrect) tagStats[key].correct += 1;
    });
    const breakdown = Object.keys(tagStats)
      .filter((key) => tagStats[key].total > 0)
      .map((key) => {
        const meta = QUIZ_TAGS[key] || { label: key };
        const stat = tagStats[key];
        const pct = Math.round((stat.correct / stat.total) * 100);
        return `
          <div class="result-stat">
            <div class="result-stat-top"><span>${escapeHtml(meta.label)}</span><strong>${stat.correct} / ${stat.total}</strong></div>
            <div class="result-stat-bar"><i style="width:${pct}%"></i></div>
          </div>`;
      }).join('');

    let title;
    let subtitle;
    if (score === total) {
      title = '全对，本章掌握得很扎实';
      subtitle = '核心知识和易错点都答对了。可以再测一次检验稳定性，或者点开术语继续深挖。';
    } else if (score >= total - 1) {
      title = '很接近满分了';
      subtitle = '大部分知识点已经串起来，看看下面的错题解析，把最后一两个细节补齐。';
    } else if (score >= Math.ceil(total / 2)) {
      title = '主线基本掌握，再巩固一下';
      subtitle = '建议先看错题解析，再回到对应小节对照正文，最后再测一次。';
    } else {
      title = '建议回看一遍本课';
      subtitle = AI_ENABLED
        ? '不用急，先抓住本课的主线，再回来重测；也可以让 AI 助教帮你梳理。'
        : '不用急，先抓住本课的主线，再回来重测。';
    }

    let reviewHtml;
    if (wrongAnswers.length) {
      reviewHtml = `
        <div class="result-review">
          <p class="result-review-title">错题回顾（${wrongAnswers.length} 题）</p>
          ${wrongAnswers.map((a) => {
            const meta = QUIZ_TAGS[a.item.tag] || { label: a.item.tag, className: '' };
            return `
              <div class="review-item">
                <div class="review-item-head"><span class="q-tag ${meta.className}">${escapeHtml(meta.label)}</span></div>
                <p class="review-item-q">${a.item.prompt}</p>
                <div class="review-answer-row">
                  <span class="ans-user">你的选择：${optionDisplayText(a.item, a.selected)}</span>
                  <span class="ans-correct">正确答案：${optionDisplayText(a.item, a.item.correctDisplay)}</span>
                </div>
                <p class="review-expl">${a.item.explanation}</p>
              </div>`;
          }).join('')}
        </div>`;
    } else {
      reviewHtml = `
        <div class="result-allgood">
          <span aria-hidden="true">✓</span>
          <div><strong>全部答对。</strong> 可以继续下一课；如果遇到不确定的知识点，点开本课术语${AI_ENABLED ? '或问 AI 助教' : ''}。</div>
        </div>`;
    }

    const aiBtnLabel = wrongAnswers.length ? '让 AI 助教讲解错题' : '让 AI 总结本课重点';
    const aiResultBtn = AI_ENABLED
      ? `<button type="button" class="btn btn-soft" id="quizAiBtn">${aiBtnLabel}</button>`
      : '';
    quizBody.innerHTML = `
      <div class="quiz-result">
        <div class="result-hero">
          <div class="score-ring" style="--score:${Math.round((score / total) * 100)}" aria-label="得分 ${score} / ${total}">
            <div class="score-ring-inner"><strong>${score}</strong><span>/ ${total}</span></div>
          </div>
          <div class="result-copy">
            <span class="result-eyebrow">测试完成</span>
            <h2>${title}</h2>
            <p>${subtitle}</p>
          </div>
        </div>
        <div class="result-breakdown">${breakdown}</div>
        ${reviewHtml}
        <div class="result-actions">
          <button type="button" class="btn btn-primary" id="quizRetryBtn">再测一次</button>
          ${aiResultBtn}
          <button type="button" class="btn btn-ghost" id="quizCloseResultBtn">返回章节</button>
        </div>
      </div>`;
    quizBody.scrollTop = 0;
  }

  function openQuiz() {
    if (quizState.open) return;
    if (aiState.open) closeAI();
    if (termState.open) closeTermPopover();
    hideSelectionButton();
    quizState.open = true;
    if (QUIZ_TITLE) QUIZ_TITLE.textContent = `${LESSON_LABEL} · 章节测试`;
    quizModal.classList.add('is-open');
    quizBackdrop.classList.add('is-open');
    quizModal.setAttribute('aria-hidden', 'false');
    document.body.classList.add('no-scroll');
    startQuizSession();
  }
  function closeQuiz(options) {
    const opts = options || {};
    if (!quizState.open && !quizModal.classList.contains('is-open')) return;
    quizState.open = false;
    quizModal.classList.remove('is-open');
    quizBackdrop.classList.remove('is-open');
    quizModal.setAttribute('aria-hidden', 'true');
    if (!opts.keepScrollLock) document.body.classList.remove('no-scroll');
  }
  function bindQuiz() {
    $$('.js-open-quiz').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openQuiz();
      });
    });
    if (!quizModal) return;
    quizBackdrop.addEventListener('click', () => closeQuiz());
    $('#quizClose').addEventListener('click', () => closeQuiz());
    quizBody.addEventListener('click', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const option = t.closest('.q-option');
      if (option) {
        selectQuizOption(Number(option.dataset.optionIndex));
        return;
      }
      if (t.closest('#quizSubmitBtn')) {
        handleQuizSubmitOrNext();
        return;
      }
      if (t.closest('#quizRetryBtn')) {
        startQuizSession();
        return;
      }
      if (t.closest('#quizAiBtn')) {
        const reviewData = buildReviewData();
        closeQuiz({ keepScrollLock: true });
        openAI({ mode: 'quizReview', reviewData: reviewData });
        return;
      }
      if (t.closest('#quizCloseResultBtn')) {
        closeQuiz();
      }
    });
  }

  /* ==========================================================================
     全局事件与初始化
     ========================================================================== */
  function onWindowScroll() {
    if (termState.open) closeTermPopover();
    if (selectionBtn && selectionBtn.classList.contains('is-visible')) {
      selectionBtn.classList.remove('is-visible');
    }
    updateReadingProgress();
    updateActiveToc();
  }

  function openAiFromQuery() {
    if (!AI_ENABLED) return;
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('ai') !== 'term') return;
      const termId = params.get('termId');
      if (!termId || !GLOSSARY.terms[termId]) return;
      params.delete('ai');
      params.delete('termId');
      const url = new URL(window.location.href);
      url.search = params.toString();
      window.history.replaceState(window.history.state, '', url.toString());
      window.setTimeout(() => openAI({ mode: 'term', topicId: termId }), 160);
    } catch (err) {
      /* ignore */
    }
  }

  function init() {
    tocSections = article ? $$('[data-toc]', article) : [];
    UI.setLastLesson(LESSON_ID);
    updateCourseMarks();
    updateLastScoreUI();
    bindCodeCopy();
    bindTermPopover();
    bindSelectionAi();
    bindAI();
    bindQuiz();

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      if (quizState.open) closeQuiz();
      else if (termState.open) closeTermPopover();
      else if (aiState.open) closeAI();
    });
    window.addEventListener('scroll', onWindowScroll, { passive: true });
    window.addEventListener('resize', () => {
      if (termState.open) closeTermPopover();
      hideSelectionButton();
      updateReadingProgress();
      updateActiveToc();
    });
    $$('.toc-link, .side-quick-links a').forEach((link) => {
      link.addEventListener('click', () => {
        if (termState.open) closeTermPopover();
        hideSelectionButton();
      });
    });

    updateReadingProgress();
    updateActiveToc();

    // 若当前还没有读完但页面本来就滚到了底部（比如刷新）
    if (window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 24) markRead();
    openAiFromQuery();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
