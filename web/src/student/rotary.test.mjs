import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { pageFromSearch, stepEePage } from '../shared/eePage.js';
import { calendarShellHtml, renderMonthHtml } from './modules/calendar.js';
import { renderEssayStats } from './modules/document.js';
import {
  circularOffset,
  chatPaneOpen,
  docCommentCardHtml,
  docCommentHref,
  essayEmbedSrc,
  initialMonthWindow,
  milestoneMarks,
  settleVisiblePage,
  stepVisiblePage,
  stripOffset,
  studentViewsForPage,
  threadEntries,
  visibleEePages,
} from './rotary.js';

const home = {
  templates: [
    { milestoneId: 'm1', title: 'Subject confirmed', phase: 'p1' },
    { milestoneId: 'm2', title: 'Research question', phase: 'p2' },
  ],
  phases: [
    { phaseId: 'p1', phaseTitle: 'Start' },
    { phaseId: 'p2', phaseTitle: 'Draft' },
  ],
  actionItems: [
    { CreatorType: 'System', TemplateId: 'm1', Title: 'Subject confirmed', Status: 'Completed', DueDate: '2026-06-15', PhaseId: 'p1' },
    { CreatorType: 'System', TemplateId: 'm2', Title: 'Research question', Status: 'Pending', DueDate: '2026-12-15', PhaseId: 'p2' },
  ],
  links: { doc: 'https://docs.google.com/document/d/abc123/edit' },
};

test('essay stats show weekly edit streaks and omit the unavailable open count', () => {
  const stats = { ok: true, wordCount: 123, wordsDay: 4, wordsWeek: -2, streak: 3, weeklyStreak: 2, revisionsLoaded: true };
  const html = renderEssayStats(stats);
  assert.match(html, /<details class="doc-stats-fold">/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.match(html, /<b>2 weeks<\/b><span>Weekly streak<\/span>/);
  assert.match(html, /<b>3 days<\/b><span>Edit streak<\/span>/);
  assert.match(html, /including edits by collaborators/);
  assert.doesNotMatch(html, /Times opened/i);
  assert.match(renderEssayStats({ ...stats, weeklyStreak: 1 }), /<b>1 week<\/b><span>Weekly streak<\/span>/);
  assert.match(renderEssayStats({ ...stats, weeklyStreak: 0 }), /<b>0<\/b><span>Weekly streak<\/span>/);
  assert.match(renderEssayStats({ ...stats, weeklyStreak: null, revisionsLoaded: false }), /<b>—<\/b><span>Weekly streak<\/span>/);
});

test('the rotary wraps and the strip offsets keep 3 and 4 the same width', () => {
  assert.equal(stepEePage(4, 1), 0);
  assert.equal(stepEePage(0, -1), 4);
  assert.equal(stepVisiblePage(4, 1), 0);
  assert.equal(stepVisiblePage(1, 1, visibleEePages({ calendar: false })), 3);
  assert.equal(settleVisiblePage(2, visibleEePages({ calendar: false })), 0);
  assert.equal(circularOffset(0, 0, 5), 0);
  assert.equal(circularOffset(4, 0, 5), -1);
  assert.equal(circularOffset(3, 0, 5), -2);
  assert.equal(stripOffset(1, 'strip'), 0);
  assert.equal(stripOffset(2, 'strip'), -2 / 3);
  assert.equal(stripOffset(3, 'strip'), -5 / 3);
  assert.equal(stripOffset(4, 'strip'), 0);
  assert.equal(stripOffset(4, 'alt'), -2 / 3);
  assert.equal(stripOffset(3, 'alt'), 0);
  assert.deepEqual(studentViewsForPage(0), ['document']);
  assert.deepEqual(studentViewsForPage(1), ['journey']);
  assert.deepEqual(studentViewsForPage(4), ['document', 'supervisor']);
});

test('milestone months include the next due date and the calendar has no range controls', () => {
  const marks = milestoneMarks(home);
  assert.equal(marks.length, 2);
  assert.equal(marks[1].status, 'current');
  assert.equal(marks[1].date, '2026-12-15');
  assert.equal(marks[1].phase, 2);
  const window = initialMonthWindow(marks, new Date(2026, 9, 31));
  assert.ok(window.start <= (2026 * 12 + 11));
  assert.ok(window.end >= (2026 * 12 + 11));
  const shell = calendarShellHtml();
  const month = renderMonthHtml(2026 * 12 + 11, marks, '2026-12-15');
  assert.match(shell, /Scroll for more months/);
  assert.match(month, /Research question/);
  assert.doesNotMatch(shell + month, /Earlier|Later|<details|Range/);
});

test('calendar milestones show their owner and Hong Kong due time', () => {
  const timed = {
    ...home,
    templates: [{ ...home.templates[1], mOwner: 'supervisor' }],
    actionItems: [{ ...home.actionItems[1], DueTime: '15:30' }],
  };
  const marks = milestoneMarks(timed);
  const html = renderMonthHtml(2026 * 12 + 11, marks, '');
  assert.match(html, /milestone-owner">Supervisor/);
  assert.match(html, /15:30 HKT/);
});

test('doc comments are distinct cards and deep-link with disco', () => {
  const href = docCommentHref(home.links.doc, 'comment-9');
  assert.equal(href, 'https://docs.google.com/document/d/abc123/edit?disco=comment-9');
  assert.equal(essayEmbedSrc(home.links.doc), 'https://docs.google.com/document/d/abc123/edit?embedded=true');
  assert.equal(chatPaneOpen(4, false), true);
  assert.equal(chatPaneOpen(3, false), true);
  assert.equal(chatPaneOpen(3, true), false);
  assert.equal(chatPaneOpen(0, false), false);
  const entries = threadEntries({
    entries: [
      { kind: 'chat', at: '2026-10-01T08:00:00.000Z', authorRole: 'staff', authorName: 'Ms Sharma', body: 'See you Friday.' },
      { kind: 'chat', at: '2026-10-02T08:00:00.000Z', authorRole: 'student', body: 'Thank you.' },
      { kind: 'chat', at: '2026-10-03T08:00:00.000Z', authorRole: 'staff', authorName: 'Alex Chen', body: 'Checking the question.' },
    ],
  }, {
    links: home.links,
    docComments: [
      {
        at: '2026-10-01T12:00:00.000Z',
        author: 'Ms Sharma',
        quote: 'the river',
        body: 'Tighten this.',
        commentId: 'abc',
        replyCount: 2,
        replies: [
          { author: 'Jamie Wong', body: 'I cut it.' },
          { author: 'Ms Sharma', body: 'Better.' },
        ],
      },
      { at: '2026-10-01T13:00:00.000Z', author: 'Jamie Wong', body: 'Is this clear?', commentId: 'stu' },
    ],
  });
  assert.deepEqual(entries.map((item) => item.type), ['chat', 'doc', 'doc', 'chat', 'chat']);
  assert.equal(entries[0].mine, false);
  assert.equal(entries[0].author, 'Ms Sharma');
  assert.equal(entries[3].mine, true);
  assert.equal(entries[3].author, 'You');
  assert.equal(entries[4].body, 'Checking the question.');
  assert.equal(entries[1].href, 'https://docs.google.com/document/d/abc123/edit?disco=abc');
  assert.equal(entries[1].replyCount, 2);
  assert.equal(entries.filter((item) => item.type === 'doc').length, 2);
  const card = docCommentCardHtml(entries[1]);
  assert.match(card, /class="ee-doc-comment"/);
  assert.doesNotMatch(card, /ee-bubble/);
  assert.match(card, /Open in Google Docs/);
  assert.match(card, /disco=abc/);
  assert.match(card, /the river/);
  assert.match(card, /I cut it/);
  assert.match(card, /Better/);
  assert.equal(card.match(/<article/g).length, 1);
  const studentCard = docCommentCardHtml(entries[2]);
  assert.match(studentCard, /Jamie Wong/);
  assert.match(studentCard, /Is this clear/);
});

test('staff viewers see their own chat lines as theirs and the student by name', () => {
  const entries = threadEntries({
    entries: [
      { kind: 'doc-comment', at: '2026-10-01T07:00:00.000Z', authorRole: 'staff', authorName: 'Ms Sharma', body: 'Tighten this.', quote: 'the river', commentId: 'doc-1', docUrl: home.links.doc },
      { kind: 'chat', at: '2026-10-01T08:00:00.000Z', authorRole: 'student', authorName: 'Jamie Wong', body: 'Hello' },
      { kind: 'chat', at: '2026-10-01T09:00:00.000Z', authorRole: 'staff', authorEmail: 'Priya@vsa.example.edu', authorName: 'Priya Shah', body: 'Hi Jamie' },
      { kind: 'chat', at: '2026-10-01T10:00:00.000Z', authorRole: 'staff', authorEmail: 'alex@vsa.example.edu', authorName: 'Alex Chen', body: 'Checking in' },
    ],
  }, { ...home, displayName: 'Jamie Wong', staffView: true }, { staff: true, viewerEmail: 'priya@vsa.example.edu' });
  assert.deepEqual(entries.map((item) => item.type), ['doc', 'chat', 'chat', 'chat']);
  assert.equal(entries[0].author, 'Ms Sharma');
  assert.equal(entries[1].mine, false);
  assert.equal(entries[1].author, 'Jamie Wong');
  assert.equal(entries[2].mine, true);
  assert.equal(entries[2].author, 'You');
  assert.equal(entries[3].mine, false);
  assert.equal(entries[3].author, 'Alex Chen');
});

test('a page query is optional and invalid pages settle on the document', () => {
  assert.equal(pageFromSearch(''), null);
  assert.equal(pageFromSearch('?page=2'), 2);
  assert.equal(pageFromSearch('?page=9'), 0);
});

test('the stage markup is five panes and the embedded doc is 90vh', async () => {
  globalThis.window = {
    localStorage: { getItem() { return null; }, setItem() {} },
    matchMedia() { return { matches: false }; },
    location: { pathname: '/my-ee', search: '', hash: '' },
    history: { pushState() {}, replaceState() {} },
    addEventListener() {},
  };
  globalThis.document = { title: '', getElementById() { return null; }, addEventListener() {} };
  const views = await import('./views.js');
  const html = views.studentStageHtml(home, 0, false);
  assert.match(html, /data-ee-pane="doc"/);
  assert.match(html, /data-ee-pane="journey"/);
  assert.match(html, /data-ee-pane="calendar"/);
  assert.match(html, /data-ee-pane="meetings"/);
  assert.match(html, /data-ee-pane="chat"/);
  assert.match(html, /data-ee-carousel/);
  assert.match(html, /data-ee-prev/);
  assert.match(html, /data-open-ee-page="4"/);
  assert.match(html, /Supervisor Chat/);
  assert.match(html, /class="gdoc-frame"/);
  assert.match(html, /Working draft/);
  assert.match(html, /aria-label="Student and supervisor"/);
  assert.match(html, /<details class="doc-stats-fold">/);
  assert.doesNotMatch(html, /<details[^>]* open/);
  assert.doesNotMatch(html, /View journey/);
  assert.doesNotMatch(html, /id="my-activity"/);
  assert.doesNotMatch(html, /Essay Doc/);
  assert.doesNotMatch(html, /interdisciplinary/);
  const tagged = views.studentStageHtml(Object.assign({}, home, {
    displayName: 'Jane Doe',
    supervisorName: 'Priya Shah',
    subject: 'History',
    interdisciplinary: true,
    interdisciplinarySubject: 'Theatre',
  }), 0, false);
  assert.match(tagged, /Jane Doe/);
  assert.match(tagged, /Priya Shah/);
  assert.match(tagged, />History</);
  assert.match(tagged, />interdisciplinary</);
  assert.match(tagged, />Theatre</);
  const single = views.studentStageHtml(Object.assign({}, home, {
    displayName: 'Jane Doe',
    subject: 'History',
    interdisciplinary: false,
    interdisciplinarySubject: 'Theatre',
  }), 0, false);
  assert.doesNotMatch(single, /interdisciplinary/);
  assert.doesNotMatch(single, />Theatre</);
  assert.doesNotMatch(html, /Earlier|Later/);
  const css = fs.readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8');
  assert.match(css, /\.gdoc-frame\s*\{[^}]*height:\s*90vh/);
  assert.match(css, /\.ee-stage\.is-mobile\[data-page="0"\] \.gdoc-embed/);
  assert.match(css, /\.ee-doc-comment/);
  const calls = [];
  window.eeCall = function(method, args) {
    calls.push([method, args]);
    return Promise.resolve({
      comments: [{ at: '2026-11-01T00:00:00.000Z', author: 'Priya Shah', body: 'Look here', commentId: 't1', quote: 'river' }],
    });
  };
  document.querySelector = function() { return null; };
  const communication = await import('./modules/communication.js');
  const chatHome = Object.assign({}, home, { docComments: [] });
  await communication.syncChatCommentsIfOpen(chatHome, 0);
  assert.equal(calls.length, 0);
  await communication.syncChatCommentsIfOpen(chatHome, 4);
  assert.deepEqual(calls, [['syncEssayDocComments', []]]);
  assert.equal(chatHome.docComments[0].commentId, 't1');
  const staffHome = { staffView: true, email: 'student@vsa.example.edu', cohort: '2026', viewAs: 'supervisor', links: {} };
  await communication.syncChatCommentsIfOpen(staffHome, 3);
  assert.deepEqual(calls[1], ['syncEssayDocComments', ['student@vsa.example.edu', '2026', 'supervisor']]);
  assert.equal(staffHome.docComments[0].author, 'Priya Shah');
  window.matchMedia = function() { return { matches: true }; };
  const phone = views.studentStageHtml(home, 0, false);
  assert.match(phone, /is-mobile/);
  assert.match(phone, /Open in Google Docs/);
  assert.doesNotMatch(phone, /<iframe/);
  const staff = views.studentStageHtml(Object.assign({ staffView: true }, home), 0, true);
  assert.match(staff, /ee-staff-bar/);
  assert.match(staff, /data-ee-carousel/);
  assert.doesNotMatch(staff, /data-staff-preview/);
  const hidden = views.studentStageHtml(Object.assign({}, home, { studentPages: { calendar: false, chat: false } }), 2, false);
  assert.match(hidden, /data-page="0"/);
  assert.doesNotMatch(hidden, /data-open-ee-page="2"/);
  assert.doesNotMatch(hidden, /data-open-ee-page="4"/);
  assert.doesNotMatch(hidden, />Calendar</);
});

test('reflection notes count words and render a google doc link', async () => {
  const notes = await import('./modules/meetingNotes.js');
  assert.deepEqual(notes.noteMetrics('hello world'), { characters: 11, words: 2 });
  assert.deepEqual(notes.noteMetrics('   '), { characters: 3, words: 0 });
  const html = notes.render({
    templates: [],
    sessionNotes: [],
    reflectionNotes: [{
      noteId: 'viva-voce',
      title: 'Viva Voce',
      body: 'hello world',
      complete: true,
      date: '2026-11-01',
      docLink: 'https://docs.google.com/document/d/abc123/edit',
    }],
  }, { slot: 'secondary' });
  assert.match(html, /hello world/);
  assert.match(html, /data-reflection-chars>11</);
  assert.match(html, /data-reflection-words>2</);
  assert.match(html, /characters/);
  assert.match(html, /words/);
  assert.match(html, /Complete/);
  assert.match(html, /type="date"/);
  assert.match(html, /Open extended notes/);
  assert.match(html, /checked/);
  const unsafe = notes.render({
    reflectionNotes: [{ noteId: 'viva-voce', title: 'Viva Voce', body: '', docLink: 'javascript:alert(1)' }],
  }, { slot: 'secondary' });
  assert.equal(notes.reflectionDocHref('javascript:alert(1)'), '');
  assert.doesNotMatch(unsafe, /<a /);
  const locked = notes.render({
    staffView: true,
    reflectionNotes: [{ noteId: 'viva-voce', title: 'Viva Voce', body: 'Seen', complete: false, date: '', docLink: '' }],
  }, { slot: 'secondary' });
  assert.match(locked, /readonly/);
  assert.match(locked, /disabled/);
});
