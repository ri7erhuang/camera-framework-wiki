/* Camera Framework 互动知识库 · 首页进度与继续学习 */
(function () {
  'use strict';

  function initHome() {
    const course = window.CFW_COURSE;
    const ui = window.CFW_UI;
    if (!course || !ui) return;
    const lessons = course.lessons || [];
    const lessonsById = Object.fromEntries(lessons.map((l) => [l.id, l]));
    const progress = ui.getProgress();

    function stateOf(lessonId) {
      const p = progress.lessons && progress.lessons[lessonId];
      const hasQuiz = p && p.quiz && typeof p.score === 'number' && typeof p.total === 'number';
      return {
        raw: p || null,
        read: !!(p && p.read),
        hasQuiz: !!hasQuiz,
        quiz: hasQuiz ? { score: p.score, total: p.total } : null
      };
    }

    let done = 0;
    let readCount = 0;
    let quizCount = 0;
    document.querySelectorAll('[data-lesson-card]').forEach((card) => {
      const id = card.dataset.lessonCard;
      const st = stateOf(id);
      const status = card.querySelector('.lesson-card-status');
      card.classList.remove('is-done', 'is-quizzed');
      if (st.hasQuiz) {
        done += 1;
        quizCount += 1;
        if (status) status.textContent = `已测 ${st.quiz.score}/${st.quiz.total}`;
        card.classList.add('is-done', 'is-quizzed');
      } else if (st.read) {
        done += 1;
        readCount += 1;
        if (status) status.textContent = '已读';
        card.classList.add('is-done');
      } else if (status) {
        status.textContent = '开始';
      }
      if (st.hasQuiz && st.read) readCount += 1;
    });

    const total = Math.max(1, lessons.length);
    const label = document.getElementById('homeProgressLabel');
    const bar = document.getElementById('homeProgressBar');
    const hint = document.getElementById('homeProgressHint');
    const cardNote = document.getElementById('homeProgressText');
    const startBtn = document.getElementById('homeStartBtn');

    if (label) label.textContent = `${done} / ${lessons.length}`;
    if (bar) bar.style.width = Math.min(100, Math.round((done / total) * 100)) + '%';

    const completedAll = done >= lessons.length;
    const hasAny = done > 0 || readCount > 0 || quizCount > 0;
    const nextOpen = lessons.find((l) => {
      const st = stateOf(l.id);
      return !st.read && !st.hasQuiz;
    });
    let continueId = '';
    const lastId = progress.lastLesson && lessonsById[progress.lastLesson] ? progress.lastLesson : '';
    const lastState = lastId ? stateOf(lastId) : null;
    const lastVisitedOpen = lastState && !lastState.read && !lastState.hasQuiz;
    if (completedAll) {
      continueId = lastId || lessons[0].id;
    } else if (lastId && lastVisitedOpen) {
      continueId = lastId;
    } else if (nextOpen) {
      continueId = nextOpen.id;
    } else {
      continueId = lastId || lessons[0].id;
    }
    const target = lessonsById[continueId] || lessons[0];

    if (startBtn && target) {
      const firstSpan = startBtn.querySelector('span');
      if (!hasAny) {
        if (firstSpan) firstSpan.textContent = '从第 0 课开始';
        startBtn.href = `lessons/${lessons[0].id}.html`;
      } else if (completedAll) {
        if (firstSpan) firstSpan.textContent = `复习 · ${target.label}`;
        startBtn.href = `lessons/${target.id}.html`;
      } else {
        if (firstSpan) firstSpan.textContent = `继续学习 · ${target.label}`;
        startBtn.href = `lessons/${target.id}.html`;
      }
    }

    const currentlyViewing = !!(lastVisitedOpen && nextOpen && lastId !== nextOpen.id);
    if (hint) {
      if (!hasAny) {
        hint.textContent = '还没有学习记录，从第 0 课出发正好。';
      } else if (completedAll) {
        hint.textContent = course.aiEnabled
          ? '全部课程已完成，可以挑一节课重测，或让 AI 助教复盘薄弱点。'
          : '全部课程已完成，可以挑一节课重测，巩固薄弱点。';
      } else if (currentlyViewing) {
        hint.textContent = `已读 ${readCount} 节 · 已测 ${quizCount} 节 · 上次看到 ${target.label}《${target.nav}》。`;
      } else if (nextOpen) {
        hint.textContent = `已读 ${readCount} 节 · 已测 ${quizCount} 节 · 下一节建议：${nextOpen.label}《${nextOpen.nav}》。`;
      } else {
        hint.textContent = `已读 ${readCount} 节 · 已测 ${quizCount} 节。`;
      }
    }
    if (cardNote) {
      if (!hasAny) cardNote.textContent = '还没有学习记录。';
      else if (completedAll) cardNote.textContent = `已读 ${readCount} 节、完成 ${quizCount} 次章节测试，13 节全部完成。`;
      else if (currentlyViewing) cardNote.textContent = `已读 ${readCount} 节、已测 ${quizCount} 节；上次看到 ${target.label}《${target.nav}》，可以接着看。`;
      else cardNote.textContent = `已读 ${readCount} 节、已测 ${quizCount} 节；下一节建议：${nextOpen ? nextOpen.label + '《' + nextOpen.nav + '》' : '继续巩固错题'}。`;
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initHome);
  } else {
    initHome();
  }
})();
