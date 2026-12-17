#!/usr/bin/env node
/**
 * Camera Framework 互动知识库 · 静态站点构建
 * 1) 调用 Python 脚本渲染 13 课 Markdown（含术语自动链接）
 * 2) 生成首页、课程页、46 个术语页、术语/课程数据
 * 3) 输出到 public/，AI 语境输出到 data/ai-context.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = __dirname;
const CONTENT = path.join(ROOT, 'content');
const ASSETS = path.join(ROOT, 'assets');
const PUBLIC = path.join(ROOT, 'public');
const DATA = path.join(ROOT, 'data');
// AI 助教默认启用；需要临时隐藏入口时用 CFW_AI_ENABLED=0 重新构建
const AI_ENABLED = process.env.CFW_AI_ENABLED !== '0';

function readJson(rel) {
  return JSON.parse(fs.readFileSync(path.join(CONTENT, rel), 'utf8'));
}
function esc(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
function safeJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}
function plain(html) {
  return String(html == null ? '' : html)
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
function normalizeText(s) {
  return String(s || '').toLowerCase().replace(/[`*_\s:：,.，。()（）\-—–/、]/g, '');
}
function numTag(id) {
  return String(id).toUpperCase();
}
function writeFile(rel, content) {
  const file = path.join(PUBLIC, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

/* ---------- 1. 渲染 Markdown ---------- */
const py = spawnSync('python3', [path.join(ROOT, 'scripts', 'render_lessons.py')], {
  cwd: ROOT,
  encoding: 'utf8'
});
if (py.status !== 0) {
  console.error(py.stdout || '');
  console.error(py.stderr || '');
  process.exit(1);
}
if (py.stdout) process.stdout.write(py.stdout);

const meta = readJson('meta.json');
const glossary = readJson('glossary.json');
const quizzes = readJson('quizzes.json');
const rendered = readJson('rendered-lessons.json');
const terms = glossary.terms;
const order = glossary.order;
const lessonById = Object.fromEntries(meta.map((l) => [l.id, l]));
const orderIndex = Object.fromEntries(meta.map((l, i) => [l.id, i]));

const QUIZ_TAGS = {
  core: { label: '本章核心', className: 'tag-core' },
  prior: { label: '你之前的提问', className: 'tag-prior' },
  trap: { label: '易错点', className: 'tag-trap' }
};

const termOrder = [...order].sort((a, b) => {
  const la = orderIndex[terms[a].lessonId] ?? 99;
  const lb = orderIndex[terms[b].lessonId] ?? 99;
  if (la !== lb) return la - lb;
  return order.indexOf(a) - order.indexOf(b);
});

function countPrior(questions) {
  return questions.filter((q) => q.tag === 'prior').length;
}

/* ---------- 2. 解析术语→课程小节 ---------- */
function resolveSection(term) {
  const lessonId = term.lessonId;
  const data = rendered[lessonId];
  if (!data || !data.sections || !data.sections.length) {
    return { lessonId: lessonId || '08', section: null };
  }
  const target = normalizeText(term.section || '');
  let best = null;
  let bestScore = 0;
  for (const sec of data.sections) {
    const h = normalizeText(sec.titlePlain);
    let score = 0;
    if (target && h === target) score = 1000;
    else if (target && (h.includes(target) || target.includes(h))) score = 500 + Math.min(h.length, target.length);
    if (score > bestScore) {
      best = { sec, score };
      bestScore = score;
    }
  }
  if (!best && target) {
    for (const sec of data.sections) {
      const text = normalizeText(plain(sec.html || ''));
      if (text.includes(target)) {
        best = { sec, score: 100 };
        break;
      }
    }
  }
  if (!best) {
    // 一些条款在段内，没匹配到就回退到包含关键词最多的节
    const keys = target.match(/[\u4e00-\u9fff]{2,}/g) || [];
    for (const sec of data.sections) {
      const text = normalizeText(plain(sec.html || '') + sec.titlePlain);
      const hits = keys.filter((k) => text.includes(k)).length;
      if (hits > bestScore) {
        best = { sec, score: hits };
        bestScore = hits;
      }
    }
  }
  return { lessonId, section: best ? best.sec : data.sections[0] };
}

const termResolved = {};
for (const tid of order) {
  termResolved[tid] = resolveSection(terms[tid]);
}

function lessonTermIds(lessonId) {
  const seen = new Set();
  const out = [];
  for (const sec of rendered[lessonId].sections) {
    for (const m of sec.html.matchAll(/data-term="([^"]+)"/g)) {
      if (!seen.has(m[1]) && terms[m[1]]) {
        seen.add(m[1]);
        out.push(m[1]);
      }
    }
  }
  for (const tid of termOrder) {
    if (!seen.has(tid) && terms[tid].lessonId === lessonId) {
      seen.add(tid);
      out.push(tid);
    }
  }
  return out;
}

/* ---------- 3. 组件片段 ---------- */
const SVG_SPRITE = `
  <svg class="svg-sprite" width="0" height="0" aria-hidden="true" focusable="false">
    <symbol id="i-aperture" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8.6" fill="none" stroke="currentColor" stroke-width="1.8"/>
      <path d="M12 3.4 8.2 10h7.6L12 3.4Zm8.6 5.3-6.6.2 3.8 6.3 2.8-6.5ZM20 15.4l-5.7-3.5-2 7 7.7-3.5Zm-9.7 5-2.2-6.5-5.7 3.6 7.9 2.9Zm-8-5.2 6.3-2.2-3.8-6.2-2.5 8.4Zm2.6-9.2 5.5 3.4 2.2-6.6-7.7 3.2Z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>
    </symbol>
    <symbol id="i-spark" viewBox="0 0 24 24">
      <path d="M12 2.8c.6 4.6 3 7 7.6 7.6-4.6.6-7 3-7.6 7.6-.6-4.6-3-7-7.6-7.6 4.6-.6 7-3 7.6-7.6Z" fill="currentColor"/>
      <path d="M19 15.2c.3 2.1 1.3 3.1 3.4 3.4-2.1.3-3.1 1.3-3.4 3.4-.3-2.1-1.3-3.1-3.4-3.4 2.1-.3 3.1-1.3 3.4-3.4Z" fill="currentColor" opacity=".7"/>
    </symbol>
    <symbol id="i-clock" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.8"/>
      <path d="M12 7.5V12l3.2 2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
    </symbol>
    <symbol id="i-check" viewBox="0 0 24 24">
      <path d="m5 12.5 4.3 4.3L19 7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
    </symbol>
    <symbol id="i-arrow" viewBox="0 0 24 24">
      <path d="M4 12h15m-5.5-5.5L19 12l-5.5 5.5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
    </symbol>
    <symbol id="i-close" viewBox="0 0 24 24">
      <path d="M6 6l12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </symbol>
  </svg>`;

function styleSwitch() {
  return `
        <div class="style-switch" role="group" aria-label="切换界面风格">
          <button type="button" class="style-btn" data-style-btn="a" title="风格 A · 纸感文档" aria-pressed="false"><span class="sw-letter">A</span><span class="sw-name">纸感</span></button>
          <button type="button" class="style-btn" data-style-btn="b" title="风格 B · 卡片工作台" aria-pressed="false"><span class="sw-letter">B</span><span class="sw-name">卡片</span></button>
          <button type="button" class="style-btn" data-style-btn="c" title="风格 C · 夜读双栏" aria-pressed="false"><span class="sw-letter">C</span><span class="sw-name">夜读</span></button>
        </div>`;
}

function circuitLink(depth) {
  const href = depth === 2 ? '../circuit/index.html' : 'circuit/index.html';
  return `<a class="top-circuit-link" href="${href}" title="打开电路实验板"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg><span>电路<span class="hide-mobile">实验板</span></span></a>`;
}

function brand(homeHref) {
  return `
        <a class="brand" href="${homeHref}" aria-label="Camera Framework 互动知识库首页">
          <span class="brand-mark"><svg class="icon" aria-hidden="true"><use href="#i-aperture"></use></svg></span>
          <span class="brand-text">
            <span class="brand-name">CFW 知识库</span>
            <span class="brand-sub">Camera Framework</span>
          </span>
        </a>`;
}

function topbarHome() {
  return `
  <header class="topbar">
    <div class="topbar-inner">
      ${brand('index.html')}
      <div class="topbar-lesson">
        <span class="lesson-pill">主线课程</span>
        <span class="lesson-crumb">0～10 课 · 一条 request 的生命周期</span>
      </div>
      <div class="topbar-actions">
        ${circuitLink(1)}
        ${styleSwitch()}
      </div>
    </div>
  </header>`;
}

function overlays() {
  const selectionAiBtn = AI_ENABLED ? `
  <button type="button" class="selection-ai-btn" id="selectionAiBtn" aria-label="问 AI 助教">
    <svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>
    <span>问 AI 助教</span>
  </button>` : '';
  const aiLauncherBtn = AI_ENABLED ? `
  <button type="button" class="ai-launcher" id="aiLauncherBtn" aria-label="打开 AI 助教">
    <svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>
    <span>AI 助教</span>
  </button>` : '';
  const termAskBtn = AI_ENABLED
    ? `<button type="button" class="btn btn-soft btn-sm" id="termPopoverAsk">问 AI 助教</button>`
    : '';
  const aiDrawerHtml = AI_ENABLED ? `
  <div class="ai-backdrop" id="aiBackdrop"></div>
  <aside class="ai-drawer" id="aiDrawer" role="dialog" aria-modal="true" aria-labelledby="aiDrawerTitle" aria-hidden="true">
    <header class="ai-head">
      <div class="ai-title">
        <span class="ai-logo"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg></span>
        <div class="ai-title-text">
          <strong id="aiDrawerTitle">AI 助教</strong>
          <span class="ai-mode-badge">真实模型 · 结合当前课与检索片段</span>
        </div>
      </div>
      <div class="ai-head-actions">
        <button type="button" class="ai-logout-btn" id="aiLogoutBtn" hidden title="退出 AI 登录">退出 AI</button>
        <button type="button" class="icon-btn" id="aiClose" aria-label="关闭 AI 助教">
          <svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg>
        </button>
      </div>
    </header>
    <div class="ai-context" id="aiContext"><span class="ctx-dot"></span><span id="aiContextText">AI 助教</span></div>
    <div class="ai-quote" id="aiQuote" hidden>
      <div class="ai-quote-label">引用选中内容</div>
      <p class="ai-quote-text" id="aiQuoteText"></p>
    </div>
    <div class="ai-messages" id="aiMessages" aria-live="polite"></div>
    <div class="ai-suggestions" id="aiSuggestions" aria-label="快捷追问"></div>
    <form class="ai-form" id="aiForm" autocomplete="off">
      <input type="text" class="ai-input" id="aiInput" placeholder="继续追问…" aria-label="向 AI 助教提问" maxlength="300">
      <button type="submit" class="ai-send" id="aiSend" aria-label="发送" disabled>
        <svg class="icon" aria-hidden="true"><use href="#i-arrow"></use></svg>
      </button>
    </form>
    <div class="ai-auth-gate" id="aiAuthGate" hidden>
      <div class="ai-auth-card">
        <span class="ai-auth-icon" aria-hidden="true"><svg class="icon"><use href="#i-spark"></use></svg></span>
        <strong>使用 AI 助教需要访问口令</strong>
        <p>课程阅读与章节测试可直接使用；AI 问答需要先输入访问口令，登录状态会保存在当前浏览器。</p>
        <form class="ai-auth-form" id="aiAuthForm" autocomplete="off">
          <input type="password" class="ai-auth-input" id="aiAuthInput" name="passcode" placeholder="请输入访问口令" aria-label="访问口令" autocomplete="current-password" maxlength="256" required>
          <div class="ai-auth-error" id="aiAuthError" role="alert" hidden></div>
          <button type="submit" class="btn btn-primary ai-auth-submit" id="aiAuthSubmit">解锁 AI 助教</button>
          <button type="button" class="btn btn-ghost btn-sm ai-auth-cancel" id="aiAuthCancel">暂不使用</button>
        </form>
      </div>
    </div>
    <p class="ai-footnote">回答由后端调用 OpenCode Go 模型并结合检索到的课程片段生成；请以课程正文与源码为准。</p>
  </aside>` : '';
  return `
  ${selectionAiBtn}
  ${aiLauncherBtn}

  <div class="popover-backdrop" id="termBackdrop"></div>
  <div class="term-popover" id="termPopover" role="dialog" aria-modal="false" aria-labelledby="termPopoverTitle">
    <div class="popover-grab" aria-hidden="true"></div>
    <button type="button" class="icon-btn popover-close" id="termPopoverClose" aria-label="关闭术语解释">
      <svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg>
    </button>
    <div class="term-pop-cat" id="termPopoverCat"></div>
    <h3 class="term-pop-title" id="termPopoverTitle"></h3>
    <p class="term-pop-short" id="termPopoverShort"></p>
    <ul class="term-pop-points" id="termPopoverPoints"></ul>
    <div class="term-pop-related-wrap">
      <span class="term-pop-related-label">相关术语</span>
      <div class="term-pop-related" id="termPopoverRelated"></div>
    </div>
    <div class="term-pop-actions">
      <a class="btn btn-primary btn-sm" id="termPopoverDetail" href="#">查看完整词条</a>
      ${termAskBtn}
    </div>
  </div>
  ${aiDrawerHtml}

  <div class="modal-backdrop" id="quizBackdrop"></div>
  <section class="quiz-modal" id="quizModal" role="dialog" aria-modal="true" aria-labelledby="quizTitle" aria-hidden="true">
    <header class="quiz-head">
      <div class="quiz-head-main">
        <div class="quiz-head-title" id="quizTitle">章节测试</div>
        <div class="quiz-head-sub" id="quizHeadSub">单选 + 判断 · 提交后立即看解析</div>
      </div>
      <div class="quiz-head-right">
        <span class="quiz-progress-label" id="quizProgressLabel">1 / 4</span>
        <button type="button" class="icon-btn" id="quizClose" aria-label="关闭章节测试">
          <svg class="icon" aria-hidden="true"><use href="#i-close"></use></svg>
        </button>
      </div>
      <div class="quiz-progress-track" id="quizProgressTrack"><div class="quiz-progress-fill" id="quizProgressFill"></div></div>
    </header>
    <div class="quiz-body" id="quizBody"></div>
  </section>

  <div class="toast-stack" id="toastStack" aria-live="polite"></div>`;
}

function head(title, depth) {
  const prefix = depth === 2 ? '../' : '';
  return `<!DOCTYPE html>
<html lang="zh-CN" data-style="a">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
  <meta name="theme-color" content="#f6f2ea">
  <title>${esc(title)}</title>
  <link rel="icon" type="image/svg+xml" href="${prefix}assets/favicon.svg">
  <link rel="stylesheet" href="${prefix}assets/styles.css">
</head>`;
}

/* ---------- 4. 课程页 ---------- */
function tocLinks(lesson, ctaLabel) {
  const links = rendered[lesson.id].sections.map((sec) => {
    const text = sec.titlePlain;
    return `<a class="toc-link" href="#${sec.id}">${esc(text)}</a>`;
  });
  links.push(`<a class="toc-link" href="#s-quiz">${esc(ctaLabel || '本章测试')}</a>`);
  return links.join('\n');
}

function sidebar(lesson, quiz) {
  const items = meta.map((l) => {
    const active = l.id === lesson.id;
    return `<a class="course-item${active ? ' is-active' : ''}" href="../lessons/${l.id}.html" data-side-lesson="${l.id}"${active ? ' aria-current="page"' : ''}>
      <span class="course-num">${esc(numTag(l.id))}</span>
      <span class="course-name">${esc(l.nav)}</span>
      <span class="course-mark">${active ? '当前' : ''}</span>
    </a>`;
  }).join('\n');
  const sections = rendered[lesson.id].sections.filter((s) => !s.isNoncore).slice(0, 4);
  const quick = sections.map((s) => `<a href="#${s.id}"><span class="quick-dot"></span>${esc(s.titlePlain.length > 22 ? s.titlePlain.slice(0, 22) + '…' : s.titlePlain)}</a>`).join('\n');
  return `
    <aside class="sidebar" aria-label="主线课程导航">
      <div class="side-head">
        <a class="course-cover" href="../index.html" aria-label="课程首页"><svg class="icon" aria-hidden="true"><use href="#i-aperture"></use></svg></a>
        <a class="side-head-link" href="../index.html">
          <strong>Camera Framework</strong>
          <span>请求链路 · 互动知识库</span>
        </a>
      </div>
      <div class="side-section">
        <p class="side-label">主线课程 · ${meta.length} 节</p>
        <nav class="course-nav" aria-label="主线课程列表">
          ${items}
        </nav>
      </div>
      <div class="side-section">
        <p class="side-label">本课快捷入口</p>
        <div class="side-quick-links">
          ${quick}
          <a href="#s-quiz"><span class="quick-dot"></span>章节测试</a>
        </div>
      </div>
      ${AI_ENABLED ? `<div class="side-tip">
        <span class="side-tip-icon">✦</span>
        <div>
          <strong>试试划词问 AI</strong>
          <p>选中正文任意一段文字，点浮出的「问 AI 助教」，真实模型结合本课回答。</p>
        </div>
      </div>` : ''}
      <button type="button" class="btn btn-primary side-quiz-btn js-open-quiz">
        <span>开始本章测试</span>
        <svg class="icon" aria-hidden="true"><use href="#i-arrow"></use></svg>
      </button>
      <p class="side-foot">${esc(lesson.label)} · ${quiz.questions.length} 道题 · 约 ${quiz.questions.length <= 4 ? 2 : 3} 分钟</p>
    </aside>`;
}

function railA(lesson) {
  return `
        <aside class="rail rail-a" aria-label="本页目录">
          <div class="rail-sticky">
            <p class="rail-kicker">本页目录</p>
            <nav class="toc" aria-label="章节导航">
              ${tocLinks(lesson)}
            </nav>
            <div class="toc-progress">
              <div class="toc-progress-row">
                <span>阅读进度</span>
                <span class="js-progress-text">0%</span>
              </div>
              <div class="mini-progress"><div class="js-progress-bar"></div></div>
            </div>
            ${AI_ENABLED ? `<div class="rail-tip">
              <strong>划词问 AI</strong>
              <p>选中正文任意一段文字，点击浮出的「问 AI 助教」，让真实模型结合当前课解释。</p>
            </div>` : ''}
          </div>
        </aside>`;
}

function railC(lesson, quiz) {
  const keywords = lessonTermIds(lesson.id).slice(0, 8);
  const chips = keywords.length
    ? `<div class="panel-block">
        <h3>关键词 <span>点击查看</span></h3>
        <div class="term-chip-list">
          ${keywords.map((id) => `<button type="button" class="term-chip" data-open-term="${esc(id)}">${esc(terms[id].name)}</button>`).join('\n          ')}
        </div>
      </div>`
    : '';
  return `
        <aside class="rail rail-c" aria-label="研读面板">
          <div class="rail-sticky">
            <div class="study-panel">
              <div class="panel-head">
                <span class="panel-title">研读面板</span>
                <span class="panel-lesson">${esc(numTag(lesson.id))}</span>
              </div>
              <div class="study-progress">
                <div class="progress-ring js-progress-ring" style="--p:0">
                  <span class="js-progress-text">0%</span>
                </div>
                <div class="study-progress-copy">
                  <strong>本课阅读进度</strong>
                  <p>读完再做测试，效果更好</p>
                </div>
              </div>
              <div class="panel-block">
                <h3>本页目录</h3>
                <nav class="toc" aria-label="章节导航">
                  ${tocLinks(lesson)}
                </nav>
              </div>
              ${chips}
              ${AI_ENABLED ? `<div class="side-tip panel-tip">
                <span class="side-tip-icon">✦</span>
                <div>
                  <strong>划词问 AI</strong>
                  <p>选中正文任意文字，点浮出的「问 AI 助教」，真实模型会结合选中内容回答。</p>
                </div>
              </div>` : ''}
              <button type="button" class="btn btn-primary side-quiz-btn js-open-quiz">
                <span>开始本章测试</span>
                <svg class="icon" aria-hidden="true"><use href="#i-arrow"></use></svg>
              </button>
              <p class="panel-foot js-last-score">还没有测试记录</p>
            </div>
          </div>
        </aside>`;
}

function quizCta(lesson, quiz) {
  const prior = countPrior(quiz.questions);
  const core = quiz.questions.filter((q) => q.tag === 'core').length;
  const trap = quiz.questions.filter((q) => q.tag === 'trap').length;
  const tags = [
    core ? `<span class="cta-tag">本章核心 × ${core}</span>` : '',
    prior ? `<span class="cta-tag cta-tag-prior">你之前的提问 × ${prior}</span>` : '',
    trap ? `<span class="cta-tag cta-tag-trap">易错点 × ${trap}</span>` : ''
  ].filter(Boolean).join('\n                ');
  return `
            <section class="lesson-section keyword-section" id="s-terms">
              <div class="keyword-head">
                <h2>本课关键词</h2>
                <span>点击任意术语，先看定义或进入完整词条</span>
              </div>
              <div class="term-chip-list keyword-list">
                ${lessonTermIds(lesson.id).map((id) => `<button type="button" class="term-chip" data-open-term="${esc(id)}">${esc(terms[id].name)}</button>`).join('\n                ')}
              </div>
            </section>

            <section class="lesson-section quiz-cta" id="s-quiz" data-toc>
              <div class="quiz-cta-main">
                <div class="quiz-cta-kicker">CHAPTER CHECK · ${esc(lesson.label)}</div>
                <h2>学完了？用 ${quiz.questions.length} 道题检验一下</h2>
                <p>覆盖本章核心、易错边界${prior ? '，以及你之前问过的相关知识点' : ''}；提交后立即看解析${AI_ENABLED ? '，也可以让真实 AI 助教逐题复盘' : ''}。</p>
                <div class="quiz-cta-tags">
                  ${tags}
                </div>
                <div class="quiz-cta-meta">
                  <span class="js-last-score">还没有测试记录</span>
                  <span class="meta-dot">·</span>
                  <span>约 ${quiz.questions.length <= 4 ? 2 : 3} 分钟</span>
                  <span class="meta-dot">·</span>
                  <span>选项顺序每次打乱</span>
                </div>
              </div>
              <div class="quiz-cta-side">
                <div class="quiz-cta-ring" aria-hidden="true"><span>${quiz.questions.length}</span><small>题</small></div>
                <button type="button" class="btn btn-primary btn-lg js-open-quiz">
                  <span>开始本章测试</span>
                  <svg class="icon" aria-hidden="true"><use href="#i-arrow"></use></svg>
                </button>
              </div>
            </section>`;
}

function lessonPager(lesson) {
  const idx = meta.findIndex((l) => l.id === lesson.id);
  const prev = idx > 0 ? meta[idx - 1] : null;
  const next = idx < meta.length - 1 ? meta[idx + 1] : null;
  const prevCard = prev
    ? `<a class="pager-link prev" href="../lessons/${prev.id}.html"><span class="pager-kicker">← 上一课 · ${esc(prev.label)}</span><span class="pager-title">${esc(prev.nav)}</span></a>`
    : `<a class="pager-link prev" href="../index.html"><span class="pager-kicker">← 返回</span><span class="pager-title">全部课程目录</span></a>`;
  const nextCard = next
    ? `<a class="pager-link next" href="../lessons/${next.id}.html"><span class="pager-kicker">下一课 · ${esc(next.label)} →</span><span class="pager-title">${esc(next.nav)}</span></a>`
    : `<a class="pager-link next" href="../index.html"><span class="pager-kicker">全部学完 →</span><span class="pager-title">回到课程目录</span></a>`;
  return `
          <nav class="lesson-pager" aria-label="课程导航">
            ${prevCard}
            ${nextCard}
          </nav>`;
}

function buildLessonPage(lesson) {
  const id = lesson.id;
  const quiz = quizzes[id];
  const data = rendered[id];
  const prior = countPrior(quiz.questions);
  const pageData = {
    page: 'lesson',
    lessonId: id,
    lessonLabel: lesson.label,
    lessonTitle: lesson.title,
    duration: lesson.duration,
    quiz: { questions: quiz.questions },
    tags: QUIZ_TAGS
  };
  const sectionsHtml = data.sections.map((sec) => {
    if (sec.isNoncore) {
      return `
            <section class="lesson-section noncore-section" id="${sec.id}" data-toc>
              <div class="noncore-head">
                <h2>${sec.titleHtml}</h2>
                <span class="noncore-badge">选读 · 不要求记住</span>
              </div>
              ${sec.html}
            </section>`;
    }
    return `
            <section class="lesson-section" id="${sec.id}" data-toc>
              <h2>${sec.titleHtml}</h2>
              ${sec.html}
            </section>`;
  }).join('\n');

  const tocLabel = (() => {
    return `学完了？用 ${quiz.questions.length} 道题检验一下`;
  })();

  return `${head(`${lesson.label} · ${lesson.title} — Camera Framework 互动知识库`, 2)}
<body data-page="lesson" data-lesson-id="${esc(id)}">
  ${SVG_SPRITE}

  <div class="reading-progress" aria-hidden="true"><div id="readingProgressBar"></div></div>

  <header class="topbar">
    <div class="topbar-inner">
      ${brand('../index.html')}
      <div class="topbar-lesson">
        <span class="lesson-pill">${esc(lesson.label)}</span>
        <span class="lesson-crumb">${esc(lesson.title)}</span>
      </div>
      <div class="topbar-actions">
        ${circuitLink(2)}
        ${styleSwitch()}
        <button type="button" class="top-quiz-btn js-open-quiz" id="topQuizBtn" aria-label="打开本章测试">
          <svg class="icon" aria-hidden="true"><use href="#i-check"></use></svg>
          <span><span class="hide-mobile">本章</span>测试</span>
        </button>
      </div>
    </div>
  </header>

  <div class="shell">
    ${sidebar(lesson, quiz)}

    <div class="main-col">
      <div class="content-grid">
        <main class="page">
          <nav class="page-breadcrumb" aria-label="面包屑">
            <a href="../index.html">← 全部课程</a>
            <span class="crumb-sep">/</span>
            <span>${esc(lesson.label)}</span>
            <span class="crumb-sep">/</span>
            <span>${esc(lesson.topic)}</span>
          </nav>

          <article class="article prose" id="article" aria-label="${esc(lesson.label)}正文">
            <header class="article-header" id="article-top">
              <div class="eyebrow">
                <span class="eyebrow-pill">${esc(lesson.label)}</span>
                <span class="eyebrow-dot"></span>
                <span>主线课程 · ${esc(lesson.topic)}</span>
              </div>
              <h1>${esc(lesson.title)}</h1>
              <p class="article-sub">${esc(lesson.deck)}</p>
              <div class="article-stats">
                <span class="stat-chip"><svg class="icon" aria-hidden="true"><use href="#i-clock"></use></svg>约 ${lesson.duration} 分钟</span>
                <span class="stat-chip">${quiz.questions.length} 道章节测试</span>
                ${prior
                  ? `<span class="stat-chip stat-chip-accent"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>${prior} 道来自你之前的提问</span>`
                  : `<span class="stat-chip stat-chip-accent"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>覆盖本章核心与易错点</span>`}
              </div>
            </header>

            <blockquote class="scope-note">
              <p><strong>本课范围</strong>　${esc(lesson.scope)}</p>
            </blockquote>
            ${sectionsHtml}
            ${quizCta(lesson, quiz)}
          </article>
          ${lessonPager(lesson)}

          <footer class="site-footer">
            <p>Camera Framework 互动知识库 · ${esc(lesson.label)}《${esc(lesson.title)}》</p>
            <p>技术基线：AIDL · metadata FMQ · HAL-managed buffer（<code>bufferId</code>）· 分支 <code>android-17.0.0_r2</code></p>
          </footer>
        </main>

        ${railA(lesson)}
        ${railC(lesson, quiz)}
      </div>
    </div>
  </div>
  ${overlays()}

  <script src="../assets/glossary.js"></script>
  <script src="../assets/course.js"></script>
  <script>window.CFW_PAGE = ${safeJson(pageData)};</script>
  <script src="../assets/common.js"></script>
  <script src="../assets/lesson.js"></script>
</body>
</html>
`;
}

/* ---------- 5. 首页 ---------- */
const STAGE_ORDER = [];
for (const l of meta) {
  if (!STAGE_ORDER.includes(l.stage)) STAGE_ORDER.push(l.stage);
}

function buildHomePage() {
  const totalQuestions = Object.values(quizzes).reduce((s, q) => s + q.questions.length, 0);
  const totalDuration = meta.reduce((s, l) => s + l.duration, 0);
  const totalTerms = order.length;
  const lessonCards = meta.map((l) => {
    const q = quizzes[l.id];
    return `
            <a class="lesson-card" href="lessons/${l.id}.html" data-lesson-card="${esc(l.id)}">
              <div class="lesson-card-top">
                <span class="lesson-card-num">${esc(numTag(l.id))}</span>
                <span class="lesson-card-label">${esc(l.label)} · ${esc(l.stage)}</span>
                <span class="lesson-card-status">开始</span>
              </div>
              <h3>${esc(l.title)}</h3>
              <p>${esc(l.deck)}</p>
              <div class="lesson-card-foot">
                <span>约 ${l.duration} 分钟</span>
                <span>${q.questions.length} 道测试</span>
                <span class="lesson-card-arrow" aria-hidden="true">→</span>
              </div>
            </a>`;
  }).join('\n');

  const stagesHtml = STAGE_ORDER.map((stage, i) => {
    const items = meta.filter((l) => l.stage === stage);
    return `
        <div class="stage-block">
          <div class="stage-head">
            <span class="stage-no">阶段 ${i + 1}</span>
            <h3>${esc(stage)}</h3>
          </div>
          <div class="lesson-grid">
            ${items.map((l) => {
              const q = quizzes[l.id];
              return `
            <a class="lesson-card" href="lessons/${l.id}.html" data-lesson-card="${esc(l.id)}">
              <div class="lesson-card-top">
                <span class="lesson-card-num">${esc(numTag(l.id))}</span>
                <span class="lesson-card-label">${esc(l.label)}</span>
                <span class="lesson-card-status">开始</span>
              </div>
              <h3>${esc(l.title)}</h3>
              <p>${esc(l.deck)}</p>
              <div class="lesson-card-foot">
                <span>约 ${l.duration} 分钟</span>
                <span>${q.questions.length} 道测试</span>
                <span class="lesson-card-arrow" aria-hidden="true">→</span>
              </div>
            </a>`;
            }).join('\n')}
          </div>
        </div>`;
  }).join('\n');

  return `${head('Camera Framework 互动知识库 · 从一次 request 出发', 1)}
<body data-page="home">
  ${SVG_SPRITE}

  ${topbarHome()}

  <main class="home-shell">
    <section class="home-hero">
      <div class="home-hero-copy">
        <div class="eyebrow">
          <span class="eyebrow-pill">Camera Framework 互动知识库</span>
          <span class="eyebrow-dot"></span>
          <span>一条 request 的生命周期</span>
        </div>
        <h1>从一次 request 出发，<br>读懂 Camera Framework</h1>
        <p class="home-deck">0～10 课，把 App 的请求如何变成 streamId、metadata 和 buffer，如何被调度给 HAL，又如何回到 App，串成一条能讲清楚的主线。</p>
        <div class="home-cta-row">
          <a class="btn btn-primary btn-lg" id="homeStartBtn" href="lessons/00.html"><span>从第 0 课开始</span><span aria-hidden="true">→</span></a>
          <a class="btn btn-ghost btn-lg" href="#course-path">查看课程目录</a>
        </div>
        <div class="home-stats">
          <span class="stat-chip">${meta.length} 节课</span>
          <span class="stat-chip">约 ${totalDuration} 分钟</span>
          <span class="stat-chip">${totalTerms} 个术语</span>
          <span class="stat-chip">${totalQuestions} 道章节测试</span>
          ${AI_ENABLED ? '<span class="stat-chip stat-chip-accent"><svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>真实 AI 助教 · 划词即问</span>' : ''}
        </div>
        <div class="home-progress-card">
          <div class="home-progress-top">
            <span>学习进度</span>
            <strong id="homeProgressLabel">0 / ${meta.length}</strong>
          </div>
          <div class="mini-progress"><div id="homeProgressBar" style="width:0%"></div></div>
          <p class="home-progress-hint" id="homeProgressHint">还没有学习记录，从第 0 课出发正好。</p>
        </div>
      </div>

      <aside class="home-side" aria-label="课程主线速览">
        <div class="home-flow-card">
          <p class="rail-kicker">一条 request 的主线</p>
          <div class="home-flow-list">
            <div class="home-flow-item"><span class="home-flow-num">01</span><div><strong>App 提交请求</strong><small>Surface + settings 交给 CameraDeviceClient</small></div></div>
            <div class="home-flow-item"><span class="home-flow-num">02</span><div><strong>翻译成流与 metadata</strong><small>streamId / surfaceId、requestId、OUTPUT_STREAMS</small></div></div>
            <div class="home-flow-item"><span class="home-flow-num">03</span><div><strong>入队并调度</strong><small>CaptureRequest → RequestThread → frameNumber</small></div></div>
            <div class="home-flow-item"><span class="home-flow-num">04</span><div><strong>HAL 处理</strong><small>请求只给空位；需要时 requestStreamBuffers 要 buffer</small></div></div>
            <div class="home-flow-item"><span class="home-flow-num">05</span><div><strong>按 frameNumber 对账</strong><small>metadata、buffer、shutter 齐了再回 App</small></div></div>
            <div class="home-flow-item"><span class="home-flow-num">06</span><div><strong>结果与 buffer 分流</strong><small>metadata 走结果队列，buffer 用 bufferId 回 Surface</small></div></div>
          </div>
          <p class="home-flow-note">主线基线：AIDL · metadata FMQ · HAL-managed buffer（bufferId）</p>
        </div>
      </aside>
    </section>

    <section class="home-section home-lab-section" id="circuit-lab">
      <div class="home-lab-card">
        <div class="home-lab-copy">
          <p class="home-kicker">INTERACTIVE LAB · 电路实验板</p>
          <h2>把一条 request 放上电路板，单步跑一遍</h2>
          <p class="home-lab-deck">配合课程使用的交互模拟器：控制请求类型、返回顺序、FMQ 回退与故障注入，沿着 metadata、buffer、callback 三条流看每一步的载荷、编号对账与最终放行。</p>
          <div class="home-lab-tags">
            <span>单步 / 播放 / 回退重放</span>
            <span>三色数据流</span>
            <span>乱序返回 · 故障注入</span>
            <span>FMQ 回退 · disconnect 收尾</span>
          </div>
          <div class="home-lab-actions">
            <a class="btn btn-primary btn-lg" href="circuit/index.html">打开电路实验板 <span aria-hidden="true">→</span></a>
            <span class="home-lab-note">与本站共用 纸感 / 卡片 / 夜读 三套风格</span>
          </div>
        </div>
        <div class="home-lab-visual" aria-hidden="true">
          <div class="lab-board">
            <div class="lab-lanes">
              <span class="lab-lane lab-lane-meta"><i></i><b>metadata</b><small>FMQ / binder 内联</small></span>
              <span class="lab-lane lab-lane-buffer"><i></i><b>buffer</b><small>bufferId → handle</small></span>
              <span class="lab-lane lab-lane-callback"><i></i><b>callback</b><small>shutter / result</small></span>
            </div>
            <div class="lab-steps">
              <span><b>01</b>App 提交</span>
              <span><b>02</b>Client 翻译</span>
              <span><b>03</b>RequestThread 调度</span>
              <span><b>04</b>HAL 处理 &amp; 归还</span>
              <span><b>05</b>账本对账放行</span>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section class="home-section" id="course-path">
      <div class="home-section-head">
        <div>
          <p class="home-kicker">COURSE PATH</p>
          <h2>按一条 request 的生命周期学</h2>
        </div>
        <p class="home-section-sub">${meta.length} 节课分成 ${STAGE_ORDER.length} 个阶段。每节课都有术语弹窗、章节测试${AI_ENABLED ? '、划词问真实 AI' : ''}与错题复盘。</p>
      </div>
      ${stagesHtml}
    </section>

    <section class="home-section">
      <div class="home-section-head">
        <div>
          <p class="home-kicker">BASELINE &amp; HOW-TO</p>
          <h2>这套课按什么基线讲、怎么用</h2>
        </div>
      </div>
      <div class="home-info-grid">
        <article class="info-card">
          <span class="info-card-kicker">技术基线</span>
          <h3>三条约定</h3>
          <ul>
            <li>HAL 接口：<strong>AIDL</strong>（<code>ICameraDeviceSession</code> / <code>ICameraDeviceCallback</code>）。</li>
            <li>Metadata：请求和结果都走 <strong>FMQ</strong>，写不下才回退 binder 内联。</li>
            <li>Buffer：<strong>HAL-managed</strong>，HAL 用 <code>requestStreamBuffers</code> 主动要，结果用 <code>bufferId</code> 归还。</li>
          </ul>
        </article>
        <article class="info-card">
          <span class="info-card-kicker">学习方式</span>
          <h3>${AI_ENABLED ? '三种互动' : '两种互动'}</h3>
          <ul>
            <li><strong>点术语</strong>：正文里的特殊用词能弹出快捷卡片，也能进入独立词条页。</li>
            ${AI_ENABLED ? '<li><strong>划词问 AI</strong>：选中任意一段文字，浮出「问 AI 助教」，真实模型结合当前课回答，可继续追问。</li>' : ''}
            <li><strong>章节测试</strong>：每课 4～6 题，含之前提问过的易错点；选项打乱、即时解析${AI_ENABLED ? '，错题可交给 AI 复盘' : ''}。</li>
          </ul>
        </article>
        <article class="info-card">
          <span class="info-card-kicker">本机进度</span>
          <h3>不需要登录</h3>
          <p>阅读进度、测试成绩与风格偏好保存在当前浏览器；下次打开自动接着来。</p>
          <p class="info-card-note" id="homeProgressText">还没有学习记录。</p>
        </article>
      </div>
    </section>
  </main>

  <footer class="site-footer home-footer">
    <p>Camera Framework 互动知识库 · 本地版</p>
    <p>课程内容来源：<code>request-flow-kb.md</code> / 第 0～10 课课程卡片 · 代码基线 <code>android-17.0.0_r2</code></p>
  </footer>

  <div class="toast-stack" id="toastStack" aria-live="polite"></div>

  <script src="assets/course.js"></script>
  <script src="assets/common.js"></script>
  <script src="assets/home.js"></script>
</body>
</html>
`;
}

/* ---------- 6. 术语页 ---------- */
function buildTermPage(tid) {
  const t = terms[tid];
  const res = termResolved[tid];
  const lesson = lessonById[res.lessonId] || meta[0];
  const sec = res.section;
  const anchor = sec ? sec.id : '';
  const lessonHref = `../lessons/${lesson.id}.html${anchor ? '#' + anchor : ''}`;
  const lessonHrefTop = `../lessons/${lesson.id}.html`;
  const sectionLabel = sec ? sec.titlePlain : '本课';
  const aiHref = `../lessons/${lesson.id}.html?ai=term&termId=${encodeURIComponent(tid)}`;
  const related = (t.related || []).filter((id) => terms[id]).map((id) => {
    const r = terms[id];
    return `<a class="related-card" href="../terms/${id}.html">
              <strong class="${r.mono ? 'is-mono' : ''}">${esc(r.name)}</strong>
              <span>${esc(plain(r.short))}</span>
            </a>`;
  }).join('\n');
  const index = termOrder.map((id, i) => {
    const x = terms[id];
    return `<a class="term-index-item${x.mono ? ' is-mono' : ''}${id === tid ? ' is-active' : ''}" href="../terms/${id}.html" title="${esc(x.name)}"${id === tid ? ' aria-current="page"' : ''}>
        <span class="idx-num">${String(i + 1).padStart(2, '0')}</span>
        <span class="idx-name">${esc(x.name)}</span>
      </a>`;
  }).join('\n');

  const title = `${t.name} · 术语详解 — Camera Framework 互动知识库`;
  return `${head(title, 2)}
<body data-page="term" data-term-id="${esc(tid)}">
  ${SVG_SPRITE}

  <header class="topbar">
    <div class="topbar-inner">
      ${brand('../index.html')}
      <div class="topbar-lesson">
        <span class="lesson-pill">术语详解</span>
        <span class="lesson-crumb">${esc(t.name)}</span>
      </div>
      <div class="topbar-actions">
        ${circuitLink(2)}
        ${styleSwitch()}
        <a class="term-back-btn" id="topbarBackLink" href="${lessonHrefTop}">
          <span aria-hidden="true">←</span><span class="hide-mobile">返回</span><span>${esc(lesson.label)}</span>
        </a>
      </div>
    </div>
  </header>

  <main class="term-shell">
    <div class="term-main">
      <nav class="term-breadcrumb" aria-label="面包屑">
        <a href="../index.html">全部课程</a>
        <span class="crumb-sep">/</span>
        <a href="${lessonHrefTop}">${esc(lesson.label)}</a>
        <span class="crumb-sep">/</span>
        <span>术语详解</span>
        <span class="crumb-sep">/</span>
        <span>${esc(t.name)}</span>
      </nav>

      <article class="term-article prose" id="termArticle" aria-label="术语详解正文">
        <header class="term-hero">
          <div class="eyebrow">
            <span class="eyebrow-pill">术语详解</span>
            <span class="eyebrow-dot"></span>
            <span>${esc(t.category)}</span>
          </div>
          <h1 class="term-title${t.mono ? ' is-mono' : ''}" id="termTitle">${esc(t.name)}</h1>
          <p class="term-lead" id="termLead">${t.short}</p>
          <div class="term-hero-meta">
            <div class="term-lesson-chip">
              <span>出现在：</span>
              <a id="termLessonAnchor" href="${lessonHref}">${esc(lesson.label)} · ${esc(sectionLabel)}</a>
            </div>
            ${AI_ENABLED ? `<a class="btn btn-soft btn-sm term-ai-link" href="${aiHref}">
              <svg class="icon" aria-hidden="true"><use href="#i-spark"></use></svg>
              <span>让 AI 助教讲这个术语</span>
            </a>` : ''}
          </div>
        </header>

        <section class="term-block">
          <h2>怎么理解</h2>
          <div class="term-body" id="termBody">
            ${t.body.map((p) => `<p>${p}</p>`).join('\n            ')}
          </div>
          <div class="key-note term-analogy" id="termAnalogy">
            <div class="key-note-head">
              <span class="key-note-dot" aria-hidden="true"></span>
              <strong>打个比方</strong>
            </div>
            <p>${t.analogy}</p>
          </div>
          <div class="term-pitfall" id="termPitfall"><strong>易错点：</strong>${t.pitfall}</div>
        </section>

        <section class="term-block">
          <h2>关键要点</h2>
          <ul class="term-points" id="termPoints">
            ${t.points.map((p) => `<li>${p}</li>`).join('\n            ')}
          </ul>
        </section>

        <section class="term-block">
          <h2>在课程里</h2>
          <p class="term-lesson-text" id="termLessonText">${t.lesson}</p>
          <div class="term-back-card">
            <a class="btn btn-primary" id="termLessonLink" href="${lessonHref}">回到 ${esc(lesson.label)} 对应段落 <span aria-hidden="true">→</span></a>
            <a class="btn btn-ghost" id="termBackLink" href="${lessonHrefTop}">返回 ${esc(lesson.label)} 正文</a>
            <a class="btn btn-ghost" href="../index.html">全部课程</a>
          </div>
        </section>

        <section class="term-block">
          <h2>源码与知识库锚点</h2>
          <ul class="anchor-list" id="termAnchors">
            ${t.anchors.map((a) => `<li>${esc(a)}</li>`).join('\n            ')}
          </ul>
          <p class="anchor-note">锚点写成 <code>文件 · 符号</code> 的形式，换 AOSP 版本后以符号为准。</p>
        </section>

        <section class="term-block">
          <h2>相关术语</h2>
          <div class="related-grid" id="termRelated">
            ${related}
          </div>
        </section>
      </article>

      <footer class="site-footer">
        <p>Camera Framework 互动知识库 · 术语详解</p>
        <p>内容来源：<code>request-flow-kb.md</code> · 第 0～10 课课程卡片</p>
      </footer>
    </div>

    <aside class="term-side" aria-label="术语索引">
      <div class="term-side-card">
        <p class="term-side-title">术语索引 · 全部词条</p>
        <div class="term-index" id="termIndex">
          ${index}
        </div>
      </div>
    </aside>
  </main>

  <div class="toast-stack" id="toastStack" aria-live="polite"></div>

  <script src="../assets/common.js"></script>
</body>
</html>
`;
}

function build404() {
  const headHtml = head('页面不存在 — Camera Framework 互动知识库', 1).replace('<head>', '<head>\n  <base href="/">');
  return `${headHtml}
<body data-page="404">
  ${SVG_SPRITE}
  ${topbarHome()}
  <main class="notfound-shell">
    <p class="home-kicker">404</p>
    <h1>这页还没讲到</h1>
    <p>链接可能已经调整，或者是一个还没上线的页面。</p>
    <div class="home-cta-row">
      <a class="btn btn-primary" href="index.html">回到课程首页</a>
      <a class="btn btn-ghost" href="lessons/00.html">从第 0 课开始</a>
    </div>
  </main>
  <div class="toast-stack" id="toastStack" aria-live="polite"></div>
  <script src="assets/common.js"></script>
</body>
</html>
`;
}

/* ---------- 7. 写文件 ---------- */
function main() {
  fs.rmSync(PUBLIC, { recursive: true, force: true });
  fs.mkdirSync(path.join(PUBLIC, 'assets'), { recursive: true });
  fs.mkdirSync(path.join(PUBLIC, 'lessons'), { recursive: true });
  fs.mkdirSync(path.join(PUBLIC, 'terms'), { recursive: true });
  fs.mkdirSync(DATA, { recursive: true });

  const circuitSource = path.join(ROOT, 'circuit', 'index.html');
  if (!fs.existsSync(circuitSource)) throw new Error('缺少电路实验板源文件：' + circuitSource);
  fs.mkdirSync(path.join(PUBLIC, 'circuit'), { recursive: true });
  fs.copyFileSync(circuitSource, path.join(PUBLIC, 'circuit', 'index.html'));

  for (const l of meta) {
    writeFile(`lessons/${l.id}.html`, buildLessonPage(l));
  }
  writeFile('index.html', buildHomePage());
  writeFile('404.html', build404());
  for (const tid of order) {
    writeFile(`terms/${tid}.html`, buildTermPage(tid));
  }

  // 复制源资源
  for (const name of ['styles.css', 'common.js', 'lesson.js', 'home.js', 'favicon.svg']) {
    const src = path.join(ASSETS, name);
    if (!fs.existsSync(src)) throw new Error('缺少资源文件：' + src);
    fs.copyFileSync(src, path.join(PUBLIC, 'assets', name));
  }

  // glossary.js
  const compactGlossary = {};
  for (const tid of order) {
    const t = terms[tid];
    compactGlossary[tid] = {
      id: tid,
      name: t.name,
      mono: !!t.mono,
      category: t.category,
      short: t.short,
      points: t.points,
      related: (t.related || []).filter((id) => terms[id]),
      lessonId: t.lessonId
    };
  }
  writeFile('assets/glossary.js', `/* generated by build.mjs */\nwindow.CFW_GLOSSARY = ${safeJson({ order, terms: compactGlossary })};\n`);

  // course.js
  const course = {
    lessons: meta.map((l, i) => ({
      id: l.id,
      order: i,
      label: l.label,
      nav: l.nav,
      title: l.title,
      stage: l.stage,
      duration: l.duration,
      quizCount: quizzes[l.id].questions.length
    })),
    stages: STAGE_ORDER,
    totalQuestions: Object.values(quizzes).reduce((s, q) => s + q.questions.length, 0),
    totalDuration: meta.reduce((s, l) => s + l.duration, 0),
    termCount: order.length,
    aiEnabled: AI_ENABLED
  };
  writeFile('assets/course.js', `/* generated by build.mjs */\nwindow.CFW_COURSE = ${safeJson(course)};\n`);

  // AI 语境
  const aiLessons = {};
  for (const l of meta) {
    aiLessons[l.id] = {
      label: l.label,
      title: l.title,
      text: [l.deck, rendered[l.id].aiText].filter(Boolean).join('\n\n')
    };
  }
  const aiTerms = {};
  for (const tid of order) {
    const t = terms[tid];
    aiTerms[tid] = {
      name: t.name,
      mono: !!t.mono,
      category: t.category,
      short: t.short,
      points: t.points,
      body: t.body,
      analogy: t.analogy,
      pitfall: t.pitfall,
      lessonId: t.lessonId,
      section: t.section
    };
  }
  fs.writeFileSync(
    path.join(DATA, 'ai-context.json'),
    JSON.stringify({ lessons: aiLessons, terms: aiTerms }, null, 2),
    'utf8'
  );

  // 轻量检索索引：按小节切 13 课 + 46 个术语，供后端按关键词/BM25 检索
  function plainForRetrieval(html) {
    return plain(String(html || '').replace(/<div class="code-bar">[\s\S]*?<\/div>/g, ''));
  }
  const retrievalChunks = [];
  for (const l of meta) {
    retrievalChunks.push({
      id: `lesson:${l.id}:overview`,
      type: 'lesson',
      lessonId: l.id,
      lessonLabel: l.label,
      lessonTitle: l.title,
      sectionId: '',
      sectionTitle: '课程概览',
      title: `${l.label}《${l.title}》· 课程概览`,
      text: [l.deck, l.scope].filter(Boolean).join(' ')
    });
    for (const sec of rendered[l.id].sections) {
      const text = plainForRetrieval(sec.html);
      if (!text) continue;
      retrievalChunks.push({
        id: `lesson:${l.id}:${sec.id}`,
        type: 'lesson',
        lessonId: l.id,
        lessonLabel: l.label,
        lessonTitle: l.title,
        sectionId: sec.id,
        sectionTitle: sec.titlePlain,
        title: `${l.label}《${l.title}》· ${sec.titlePlain}`,
        text: text.length > 2600 ? text.slice(0, 2600) : text
      });
    }
  }
  for (const tid of order) {
    const t = terms[tid];
    const termText = [
      t.name,
      t.category,
      t.short,
      ...(t.points || []),
      ...(t.body || []),
      t.pitfall
    ].filter(Boolean).map(plainForRetrieval).join(' ');
    retrievalChunks.push({
      id: `term:${tid}`,
      type: 'term',
      termId: tid,
      termName: t.name,
      lessonId: t.lessonId || '',
      title: `术语 · ${t.name}`,
      text: termText
    });
  }
  fs.writeFileSync(
    path.join(DATA, 'retrieval-index.json'),
    JSON.stringify({ version: 1, chunks: retrievalChunks }, null, 2),
    'utf8'
  );

  console.log(`\nbuilt ${meta.length} lessons, ${order.length} terms, ${Object.values(quizzes).reduce((s, q) => s + q.questions.length, 0)} quiz questions, ${retrievalChunks.length} retrieval chunks, circuit page -> ${PUBLIC}`);
}

main();
