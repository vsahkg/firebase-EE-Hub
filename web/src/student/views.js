import { quietServer } from '../shared/api.js';
import { docChipMarkup, paintDocChips } from '../shared/docChip.js';
import { escapeHtml } from '../shared/html.js';
import { loadingLine } from '../shared/loading.js';
import { advanceScene, sameScene } from '../shared/scene.js';
import { state } from '../shared/state.js';
import { paintStudentActivity } from './activity.js';
import {
  bindStaffStudentChrome,
  bindUnreadNotices,
  loadStudentHome,
  renderUnreadNotices,
  setStudentRepaint,
  staffStudentBar,
} from './home.js';
import { mountCalendar } from './modules/calendar.js';
import { syncChatCommentsIfOpen } from './modules/communication.js';
import { renderEssayEmbed } from './modules/document.js';
import { modules } from './modules/registry.js';
import { renderBooking } from './modules/supervisor.js';
import { bindEeStage, pageTitle, previewPage, settleVisiblePage, studentViewsForPage, titleCarouselHtml, visibleEePages } from './rotary.js';
import { paintStudentJourney } from './journey.js';

export function renderStudentSection() {
  advanceScene();
  const main = document.getElementById('main');
  main.innerHTML = loadingLine('Loading your EE...');
  const scene = state.scene;
  loadStudentHome().then(function(home) {
    if (!sameScene(scene)) return;
    paintActiveStudentView(home);
  }).catch(function(error) {
    if (!sameScene(scene)) return;
    const target = document.getElementById('main');
    if (target) target.innerHTML = '<p class="notice error">' + escapeHtml(error && error.message ? error.message : error) + '</p>';
  });
}

export function paintActiveStudentView(home) {
  const pages = visibleEePages(home && home.studentPages);
  const page = settleVisiblePage(state.eePage, pages);
  state.eePage = page;
  const main = document.getElementById('main');
  if (!main) return;
  main.classList.add('student-home', 'ee-stage-main');
  main.innerHTML = studentStageHtml(home, page, false);
  paintDocChips(home);
  mountStage(main, home, page, false);
}

export function paintStaffPreview(home) {
  const pages = visibleEePages(home && home.studentPages);
  const page = settleVisiblePage(previewPage(state.staffPreviewView), pages);
  state.staffPreviewView = String(page);
  const main = document.getElementById('main');
  if (!main) return;
  main.classList.add('student-home', 'ee-stage-main');
  main.innerHTML = studentStageHtml(home, page, true);
  mountStage(main, home, page, true);
  bindStaffStudentChrome();
}

export function studentStageHtml(home, page, staff) {
  const pages = visibleEePages(home && home.studentPages);
  const index = settleVisiblePage(staff ? previewPage(page) : page, pages);
  if (!pages.length) {
    return `${staffChrome(home)}<div class="empty"><p>Student pages are turned off.</p></div>`;
  }
  const mobile = typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 700px)').matches;
  return `${staffChrome(home)}
    ${titleCarouselHtml(index, pages)}
    <div class="ee-stage${mobile ? ' is-mobile' : ''}" data-ee-stage data-page="${index}">
      <div class="ee-page-chip" data-ee-chip aria-live="polite"><b>${index}</b> ${escapeHtml(pageTitle(index, mobile))}</div>
      <div class="ee-track" data-ee-track>
        <section class="ee-pane ee-pane-doc" data-ee-pane="doc">${documentPane(home, mobile)}</section>
        <section class="ee-pane ee-pane-journey" data-ee-pane="journey" aria-label="Journey and to-dos"><div id="ee-journey"></div></section>
        <section class="ee-pane ee-pane-cal" data-ee-pane="calendar" aria-label="Journey calendar"><div id="ee-calendar"></div></section>
        <section class="ee-pane ee-pane-meetings" data-ee-pane="meetings">${meetingsPane(home)}</section>
        <section class="ee-pane ee-pane-chat" data-ee-pane="chat">${modules.communication.render(home, { thread: true })}</section>
      </div>
    </div>`;
}

function staffChrome(home) {
  if (!home || !home.staffView) return '';
  return `<div class="ee-staff-bar">${staffStudentBar(home)}<div class="page-actions">${docChipMarkup(home)}</div></div>`;
}

function documentPane(home, omitFrame) {
  const stats = modules.document.render(home, { slot: 'primary', view: 'my-ee' });
  return `<div class="ee-doc-scroll">
      <div class="ee-home-chrome">${identityHtml(home)}${renderUnreadNotices(home && home.unreadTickets)}${returnedNotice(home)}</div>
      ${stats}
      ${renderEssayEmbed(home, { omitFrame: omitFrame })}
    </div>`;
}

function identityHtml(home) {
  const student = (home && home.displayName) || 'Student';
  const supervisor = (home && (home.supervisorName || home.supervisorId)) || 'Not assigned yet';
  const subject = (home && home.subject) || 'Subject not set';
  const interdisciplinary = !!(home && home.interdisciplinary);
  const second = interdisciplinary ? String((home && home.interdisciplinarySubject) || '').trim() : '';
  const tag = interdisciplinary ? '<span class="chip">interdisciplinary</span>' : '';
  const secondHtml = second ? `<div><div class="ee-kicker">Second subject</div><div class="ee-identity-name">${escapeHtml(second)}</div></div>` : '';
  return `<section class="ee-identity" aria-label="Student and supervisor"><div class="ee-who"><div class="ee-avatar" aria-hidden="true">${escapeHtml(initials(student))}</div><div><div class="ee-kicker">Student</div><div class="ee-identity-name">${escapeHtml(student)}</div></div></div><div><div class="ee-kicker">Supervisor</div><div class="ee-identity-name">${escapeHtml(supervisor)}</div></div><div><div class="ee-kicker">EE subject</div><div class="ee-identity-name">${escapeHtml(subject)}</div></div>${tag}${secondHtml}</section>`;
}

function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length || parts[0] === 'Not') return '·';
  const last = parts.length > 1 ? parts[parts.length - 1][0] : '';
  return (parts[0][0] + last).toUpperCase();
}

function meetingsPane(home) {
  return `<div class="ee-meetings-scroll"><section class="need-module">${modules.supervisor.render(home)}</section>${renderBooking(home)}<section class="need-module">${modules.meetingNotes.render(home, { slot: 'secondary' })}</section></div>`;
}

function returnedNotice(home) {
  const returned = ((home && home.actionItems) || []).filter(function(item) {
    return item.returnedComment && item.Status !== 'Completed';
  })[0];
  if (!returned) return '';
  return `<div class="notice">Returned: ${escapeHtml(returned.Title)}. ${escapeHtml(returned.returnedComment)}</div>`;
}

function mountStage(main, home, page, staff) {
  const stage = main.querySelector('[data-ee-stage]');
  if (!stage) return;
  const docHost = main.querySelector('[data-module="document"], .ee-pane-doc');
  if (modules.document && docHost && typeof modules.document.mount === 'function') {
    modules.document.mount(docHost, home, { slot: 'primary', view: 'my-ee' });
  }
  const journey = main.querySelector('#ee-journey');
  if (journey) paintStudentJourney(home, journey);
  mountCalendar(main.querySelector('#ee-calendar'), home);
  const chat = main.querySelector('[data-ee-pane="chat"]');
  if (chat && modules.communication && typeof modules.communication.mount === 'function') {
    modules.communication.mount(chat, home, { thread: true });
  }
  const meetings = main.querySelector('[data-ee-pane="meetings"]');
  if (meetings && modules.meetingNotes && typeof modules.meetingNotes.mount === 'function') {
    modules.meetingNotes.mount(meetings, home);
  }
  paintStudentActivity(home);
  if (!staff) bindUnreadNotices(main, false);
  bindEeStage(stage, {
    page: page,
    pages: visibleEePages(home && home.studentPages),
    onPage: function(next) { publishEePage(next, home, staff); },
  });
  syncChatCommentsIfOpen(home, page);
}

function publishEePage(page, home, staff) {
  if (staff) {
    state.staffPreviewView = String(page);
  } else {
    state.eePage = page;
    const path = '/my-ee' + (page ? '?page=' + page : '');
    const current = window.location.pathname + window.location.search;
    if (current !== path && window.history && typeof window.history.replaceState === 'function') {
      window.history.replaceState({ eeHub: '/my-ee' }, '', path);
    }
    studentViewsForPage(page).forEach(function(view) {
      const pending = recordStudentViewOpen(view, home);
      if (view === 'document' && page === 0 && pending) {
        pending.then(function(wrote) {
          if (!wrote) return;
          state.activityFeed = null;
          if (document.getElementById('my-activity')) paintStudentActivity(home);
        });
      }
    });
  }
  syncChatCommentsIfOpen(home, page);
}

/** Students only. Staff previews do not write these events. Returns a promise when a write was started. */
export function recordStudentViewOpen(view, home) {
  if (!home || home.staffView) return null;
  if (!state.user || state.user.role !== 'student') return null;
  if (!state.loggedStudentViews) state.loggedStudentViews = {};
  if (state.loggedStudentViews[view]) return null;
  state.loggedStudentViews[view] = true;
  state.loggedStudentView = view;
  return quietServer('recordStudentView', [view]).then(function() {
    return true;
  }).catch(function() {
    if (state.loggedStudentViews) delete state.loggedStudentViews[view];
    return false;
  });
}

setStudentRepaint(function(home) {
  if (home && home.staffView) paintStaffPreview(home);
  else paintActiveStudentView(home);
});
