import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addCohortTokens,
  applyAllocationIngest,
  applyStaffQuotaTokens,
  commitAllocations,
  deleteCohortToken,
  approveAllocationSuggestion,
  batchApproveAllocationSuggestions,
  certifyHodSuggestions,
  draftAllocation,
  exportAllocationDrafts,
  previewAllocationBackfill,
  applyAllocationBackfill,
  exportStaffQuotaSheet,
  assignStaffSubjects,
  getAllocationDesk,
  getStaffQuotaSheet,
  previewAllocationIngest,
  previewStaffQuotaTokens,
  reopenAllocation,
  reopenHodSuggestions,
  setAllocationSubject,
  suggestAllocation,
  saveAllocationSuggestionNote,
  listCohortTokens,
  saveAllocationChoices,
  saveAllocationConfig,
  saveAllocationFlag,
  saveStaffQuotas,
  saveStaffSubjects,
  updateCohortToken,
} from './allocation';
import { undoAllocationAudit } from './allocationAudit';
import { spectrumColours } from './allocationPure';
import { autoApplySubjectColours, getAdminRecords, saveAdminRecord } from './admin';
import { getStaffHome, getStudentHome } from './journey';
import { COLLECTIONS } from './schema';
import { getLiveSheetHeaders, listLiveSheetTabs, resyncLiveChoiceData, saveLiveSheetLink } from './liveSheet';
import { SheetGrid } from './sheetImport';
import { SheetWorkbook } from './sheetSync';
import { AllocationOp } from './store';
import { App } from './session';
import { Doc } from './util';

const COORDINATOR = 'coordinator@vsa.edu';
const SMITH = 'smith@vsa.edu';
const JANE = 'jane.doe@vsa.edu';
const MARK = 'mark.lee@vsa.edu';
const SHEET = 'https://docs.google.com/spreadsheets/d/abc123_XYZ-000000000000/edit';

function memory() {
  const docs = new Map<string, Doc>();
  const members = new Map<string, Doc>();
  const tokens = new Map<string, Doc>();
  const workspace = new Map<string, Doc>();
  const config = new Map<string, Doc>();
  const hodStatus = new Map<string, Doc>();
  const audits: Doc[] = [];
  const allocationAudits = new Map<string, Doc>();
  const lastAllocationOps: AllocationOp[][] = [];
  const key = (name: string, id: string) => `${name}\u0000${id}`;
  const copy = (row: Doc | undefined) => (row ? { ...row } : null);
  const store = {
    audits,
    lastAllocationOps,
    async get(name: string, id: string) { return copy(docs.get(key(name, id))); },
    async list(name: string) { return [...docs.keys()].filter((id) => id.startsWith(`${name}\u0000`)).map((id) => ({ ...docs.get(id)! })); },
    async set(name: string, id: string, data: Doc) { docs.set(key(name, id), { ...data }); },
    async remove(name: string, id: string) { docs.delete(key(name, id)); },
    async whereEqual(name: string, field: string, value: unknown) {
      return (await store.list(name)).filter((row) => row[field] === value);
    },
    async getMeta() { return null; },
    async listMembers(cohortId: string) { return [...members.keys()].filter((id) => id.startsWith(`${cohortId}\u0000`)).map((id) => ({ ...members.get(id)! })); },
    async getMember(cohortId: string, id: string) { return copy(members.get(`${cohortId}\u0000${id}`)); },
    async setMember(cohortId: string, id: string, data: Doc) { members.set(`${cohortId}\u0000${id}`, { ...data }); },
    async listTokens(cohortId: string) { return [...tokens.keys()].filter((id) => id.startsWith(`${cohortId}\u0000`)).map((id) => ({ ...tokens.get(id)!, id: id.split('\u0000')[1] })); },
    async setToken(cohortId: string, id: string, data: Doc) { tokens.set(`${cohortId}\u0000${id}`, { ...data, id }); },
    async getToken(cohortId: string, id: string) {
      const row = tokens.get(`${cohortId}\u0000${id}`);
      return row ? { ...row, id } : null;
    },
    async removeToken(cohortId: string, id: string) { tokens.delete(`${cohortId}\u0000${id}`); },
    async listWorkspace(cohortId: string) { return [...workspace.keys()].filter((id) => id.startsWith(`${cohortId}\u0000`)).map((id) => ({ ...workspace.get(id)!, id: id.split('\u0000')[1] })); },
    async getWorkspace(cohortId: string, id: string) { return copy(workspace.get(`${cohortId}\u0000${id}`)); },
    async setWorkspace(cohortId: string, id: string, data: Doc) { workspace.set(`${cohortId}\u0000${id}`, { ...data }); },
    async updateWorkspace(cohortId: string, id: string, data: Doc) {
      const current = workspace.get(`${cohortId}\u0000${id}`) || {};
      workspace.set(`${cohortId}\u0000${id}`, { ...current, ...data });
    },
    async getAllocationConfig(cohortId: string) { return copy(config.get(cohortId)); },
    async setAllocationConfig(cohortId: string, data: Doc) { config.set(cohortId, { ...data }); },
    async getHodStatus(cohortId: string) { return copy(hodStatus.get(cohortId)); },
    async setHodStatus(cohortId: string, data: Doc) { hodStatus.set(cohortId, { ...data }); },
    async applyAllocationOps(ops: AllocationOp[]) {
      lastAllocationOps.push(ops);
      for (const op of ops) {
        if (op.kind === 'member') await store.setMember(op.cohortId, op.id, op.data);
        else if (op.kind === 'token') await store.setToken(op.cohortId, op.id, op.data);
        else if (op.kind === 'workspace') await store.setWorkspace(op.cohortId, op.id, op.data);
        else if (op.kind === 'student') {
          const current = await store.get(COLLECTIONS.studentUsers, op.id);
          await store.set(COLLECTIONS.studentUsers, op.id, { ...(current || {}), ...op.data });
        } else await store.setAllocationConfig(op.cohortId, op.data);
      }
    },
    async addAudit(entry: Doc) { audits.push(entry); },
    async listAllocationAudits(cohortId: string) {
      return [...allocationAudits.keys()].filter((key) => key.startsWith(`${cohortId}\u0000`)).map((key) => ({ ...allocationAudits.get(key)! }));
    },
    async setAllocationAudit(cohortId: string, id: string, data: Doc) {
      allocationAudits.set(`${cohortId}\u0000${id}`, { ...data, id });
    },
    async removeAllocationAudit(cohortId: string, id: string) {
      allocationAudits.delete(`${cohortId}\u0000${id}`);
    },
  };
  return store;
}

function appFor(email = COORDINATOR): App {
  return { store: memory() as unknown as App['store'], email, timeZone: 'Asia/Hong_Kong' };
}

async function seed(app: App) {
  const store = app.store as unknown as ReturnType<typeof memory>;
  await store.set(COLLECTIONS.staffUsers, COORDINATOR, { EMAIL: COORDINATOR, DisplayName: 'Coordinator', isStaff: true, isCoordinator: true, isAdmin: true });
  await store.set(COLLECTIONS.staffUsers, SMITH, { EMAIL: SMITH, DisplayName: 'Mr. Smith', isStaff: true, isSupervisor: true });
  await store.set(COLLECTIONS.cohorts, '2026', { Cohort: '2026', SheetName: 'COHORT: 2026', Status: 'Active' });
  await store.setMember('2026', JANE, { StudentId: JANE, 'Display Name': 'Jane Doe', Surname: 'Doe', 'First Name': 'Jane', supervisorId: '', subject: '' });
  await store.setMember('2026', MARK, { StudentId: MARK, 'Display Name': 'Mark Lee', Surname: 'Lee', 'First Name': 'Mark', supervisorId: SMITH, subject: 'Art', eeActive: false });
}

function workbook(grids: SheetGrid[]): SheetWorkbook {
  return {
    async create() { return { spreadsheetId: 'abc123_XYZ-000000000000', url: SHEET }; },
    async read() { return grids; },
    async share() { return; },
  };
}

const workspaceGrid: SheetGrid = {
  title: 'COHORTDATA: 2026',
  rows: [
    ['StudentId', 'SubjectChoice', 'Y10 GPA', 'HL', 'Academic Flag'],
    [JANE, '{"choice1":"History","choice2":"Eng Lit"}', 'Weak', 'Bio, Chem', 'Needs Support'],
    ['missing@vsa.edu', '{"choice1":"Art"}', '', '', ''],
  ],
};

const tokenGrid: SheetGrid = {
  title: 'SUPERVISORTOKENS: 2026',
  rows: [
    ['StaffEmail', 'Quota', 'EligibleSubjects'],
    [SMITH, 2, 'History, Geography'],
  ],
};

test('a supervisor cannot open the allocation desk', async () => {
  const app = appFor(SMITH);
  await seed(app);
  await assert.rejects(getAllocationDesk(app, '2026'), /Access denied/);
});

test('ingest writes workspace rows for roster students and tops up tokens once', async () => {
  const app = appFor();
  await seed(app);
  const preview = await previewAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid, tokenGrid]) });
  assert.equal(preview.writing, 1);
  assert.equal(preview.skipped, 1);
  assert.equal(preview.removing, 0);
  assert.equal(preview.rows.find((row) => row.id === JANE)?.action, 'Add');
  assert.equal(preview.rows.find((row) => row.id === 'missing@vsa.edu')?.action, 'Skip');
  assert.match(preview.note, /does not remove/);
  assert.equal((await app.store.listWorkspace('2026')).length, 0);

  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid, tokenGrid]) });
  const jane = await app.store.getWorkspace('2026', JANE);
  assert.equal(jane?.subjectChoices.choice1, 'History');
  assert.equal(jane?.dynamicData['Y10 GPA'], 'Weak');
  const config = await app.store.getAllocationConfig('2026');
  assert.equal(config?.primaryChoiceKey, 'choice1');
  assert.equal(config?.columns?.find((column: Doc) => column.key === 'Y10 GPA')?.sortable, true);
  assert.equal(config?.columns?.find((column: Doc) => column.key === 'Y10 GPA')?.showOnCard, true);
  assert.equal(config?.columns?.find((column: Doc) => column.key === 'Y10 GPA')?.colorScale, false);
  assert.ok(config?.lastWorkspaceSync);

  const tokenPreview = await previewAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([workspaceGrid, tokenGrid]) });
  assert.equal(tokenPreview.removing, 0);
  assert.equal(tokenPreview.creating, 2);
  assert.equal(tokenPreview.rows.find((row) => row.id === SMITH)?.action, 'Add');
  assert.match(tokenPreview.note, /does not remove/);
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([workspaceGrid, tokenGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([workspaceGrid, tokenGrid]) });
  const tokens = await app.store.listTokens('2026');
  assert.equal(tokens.length, 2);
  assert.equal(tokens.every((token) => token.status === 'available'), true);
});

test('draft, publish, release, and publish again update the live roster', async () => {
  const app = appFor();
  await seed(app);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await app.store.setMember('2026', MARK, { StudentId: MARK, 'Display Name': 'Mark Lee', Surname: 'Lee', 'First Name': 'Mark', supervisorId: '', subject: '', eeActive: true });

  const first = await draftAllocation(app, '2026', JANE, SMITH, 'History');
  assert.equal(first.changed, true);
  await draftAllocation(app, '2026', MARK, SMITH, 'Geography');
  const published = await commitAllocations(app, '2026');
  assert.equal(published.published, 2);
  assert.equal((await app.store.getMember('2026', JANE))?.supervisorId, SMITH);
  assert.equal((await app.store.getMember('2026', JANE))?.subject, 'History');
  assert.equal((await app.store.listTokens('2026')).every((token) => token.status === 'committed'), true);

  await assert.rejects(draftAllocation(app, '2026', JANE, '', ''), /Unpublish/);
  await reopenAllocation(app, '2026', JANE);
  await draftAllocation(app, '2026', JANE, '', '');
  const cleared = await commitAllocations(app, '2026');
  assert.equal(cleared.cleared, 1);
  assert.equal(cleared.published, 0);
  const jane = await app.store.getMember('2026', JANE);
  assert.equal(jane?.supervisorId, '');
  assert.equal(jane?.subject, '');
  await saveAllocationConfig(app, '2026', {
    supportColumn: 'Academic Flag',
    columns: [
      { key: 'Y10 GPA', showOnCard: true, filterable: false, sortable: true },
      { key: 'HL', showOnCard: true, filterable: false, sortable: false },
      { key: 'Academic Flag', showOnCard: true, filterable: true, sortable: false },
    ],
  });
  const desk = await getAllocationDesk(app, '2026');
  assert.equal(desk.students.find((student) => student.studentId === JANE)?.flags.needsSupport, true);
  assert.equal(desk.publish.drafts, 0);
});

test('publishing writes the allocated subject onto the student profile and the live views', async () => {
  const app = appFor();
  await seed(app);
  await app.store.set(COLLECTIONS.studentUsers, JANE, { StudentId: JANE, DisplayName: 'Jane Doe', subject: '' });
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await app.store.setMember('2026', MARK, { StudentId: MARK, 'Display Name': 'Mark Lee', Surname: 'Lee', 'First Name': 'Mark', supervisorId: '', subject: '', eeActive: true });

  await draftAllocation(app, '2026', JANE, SMITH, '');
  await draftAllocation(app, '2026', MARK, SMITH, 'Geography');
  const store = app.store as unknown as ReturnType<typeof memory>;
  const published = await commitAllocations(app, '2026');
  assert.equal(published.published, 2);
  const batch = store.lastAllocationOps[store.lastAllocationOps.length - 1];
  assert.ok(batch.some((op) => op.kind === 'member' && op.id === JANE && op.data.subject === 'History'));
  assert.ok(batch.some((op) => op.kind === 'student' && op.id === JANE && op.data.subject === 'History'));
  assert.equal(batch.some((op) => op.kind === 'student' && op.id === MARK), false);
  assert.equal((await app.store.getMember('2026', JANE))?.subject, 'History');
  assert.equal((await app.store.getMember('2026', MARK))?.subject, 'Geography');
  const janeUser = await app.store.get(COLLECTIONS.studentUsers, JANE);
  assert.equal(janeUser?.subject, 'History');
  assert.equal(janeUser?.DisplayName, 'Jane Doe');
  assert.equal(await app.store.get(COLLECTIONS.studentUsers, MARK), null);
  assert.equal((await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE)?.assignedSubject, 'History');

  const supervisor = await getStaffHome({ store: app.store, email: SMITH, timeZone: 'Asia/Hong_Kong' }, '2026', 'supervisor');
  const supervisorByEmail = new Map(supervisor.students.map((student) => [student.email, student.subject]));
  assert.equal(supervisorByEmail.get(JANE), 'History');
  assert.equal(supervisorByEmail.get(MARK), 'Geography');
  const janeHome = await getStudentHome({ store: app.store, email: JANE, timeZone: 'Asia/Hong_Kong' });
  assert.equal(janeHome.subject, 'History');

  await assert.rejects(draftAllocation(app, '2026', JANE, '', ''), /Unpublish/);
  await reopenAllocation(app, '2026', JANE);
  await draftAllocation(app, '2026', JANE, '', '');
  const cleared = await commitAllocations(app, '2026');
  assert.equal(cleared.cleared, 1);
  const clearBatch = store.lastAllocationOps[store.lastAllocationOps.length - 1];
  assert.ok(clearBatch.some((op) => op.kind === 'member' && op.id === JANE && op.data.subject === ''));
  assert.ok(clearBatch.some((op) => op.kind === 'student' && op.id === JANE && op.data.subject === ''));
  assert.equal((await app.store.getMember('2026', JANE))?.subject, '');
  assert.equal((await app.store.get(COLLECTIONS.studentUsers, JANE))?.subject, '');
  const afterClear = await getStaffHome({ store: app.store, email: COORDINATOR, timeZone: 'Asia/Hong_Kong' }, '2026', 'coordinator');
  assert.equal(afterClear.students.find((student) => student.email === JANE)?.subject, '');
  assert.equal(afterClear.students.find((student) => student.email === MARK)?.subject, 'Geography');
  const supervisorAfter = await getStaffHome({ store: app.store, email: SMITH, timeZone: 'Asia/Hong_Kong' }, '2026', 'supervisor');
  assert.equal(supervisorAfter.students.some((student) => student.email === JANE), false);
  assert.equal(supervisorAfter.students.find((student) => student.email === MARK)?.subject, 'Geography');
  assert.equal((await getStudentHome({ store: app.store, email: JANE, timeZone: 'Asia/Hong_Kong' })).subject, '');
});

test('staff and student views read the profile subject when the roster subject is blank', async () => {
  const app = appFor();
  await seed(app);
  await app.store.setMember('2026', JANE, { StudentId: JANE, 'Display Name': 'Jane Doe', Surname: 'Doe', supervisorId: SMITH, subject: '' });
  await app.store.set(COLLECTIONS.studentUsers, JANE, { StudentId: JANE, DisplayName: 'Jane Doe', subject: 'History' });
  const home = await getStaffHome({ store: app.store, email: SMITH, timeZone: 'Asia/Hong_Kong' }, '2026', 'supervisor');
  assert.equal(home.students.find((student) => student.email === JANE)?.subject, 'History');
  assert.equal((await getStudentHome({ store: app.store, email: JANE, timeZone: 'Asia/Hong_Kong' })).subject, 'History');
});

test('export writes the allocation sheet and records the export time', async () => {
  const app = appFor();
  await seed(app);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  let titles: string[] = [];
  const exported = await exportAllocationDrafts(app, '2026', {
    workbook: {
      async create(_title, grids) { titles = grids.map((grid) => grid.title); return { spreadsheetId: 'abc123_XYZ-000000000000', url: SHEET }; },
      async read() { return []; },
      async share() { return; },
    },
    actorEmail: COORDINATOR,
    now: new Date('2026-10-18T00:00:00.000Z'),
  });
  assert.equal(exported.title, 'EE Hub allocations 2026 2026-10-18');
  assert.deepEqual(titles, ['ALLOCATIONS 2026']);
  assert.ok((await app.store.getAllocationConfig('2026'))?.lastExport);
});

test('staff quotas top up a cohort without replacing tokens already there', async () => {
  const app = appFor();
  await seed(app);
  await app.store.set(COLLECTIONS.subjects, 'eng', { 'Subject ID': 'eng', Name: 'English', Active: true });
  await app.store.set(COLLECTIONS.subjects, 'his', { 'Subject ID': 'his', Name: 'History', Active: true });
  await saveStaffQuotas(app, [
    { email: SMITH, quota: 2, subjects: ['English', 'History'] },
    { email: COORDINATOR, quota: '', subjects: [] },
  ]);
  const saved = await app.store.get(COLLECTIONS.staffUsers, SMITH);
  assert.equal(saved?.EEQuota, 2);
  assert.deepEqual(saved?.EESubjects, ['English', 'History']);
  assert.equal(saved?.DisplayName, 'Mr. Smith');
  assert.deepEqual((await app.store.get(COLLECTIONS.staffUsers, COORDINATOR))?.EESubjects, []);

  const preview = await previewStaffQuotaTokens(app, '2026');
  assert.equal(preview.creating, 2);
  assert.equal((await app.store.listTokens('2026')).length, 0);
  await applyStaffQuotaTokens(app, '2026');
  const first = await app.store.listTokens('2026');
  assert.equal(first.length, 2);
  await draftAllocation(app, '2026', JANE, SMITH, 'English');
  await saveStaffQuotas(app, [{ email: SMITH, quota: 3, subjects: ['English'] }]);
  const again = await applyStaffQuotaTokens(app, '2026');
  assert.equal(again.creating, 1);
  const tokens = await app.store.listTokens('2026');
  assert.equal(tokens.length, 3);
  const drafted = tokens.find((token) => token.allocatedTo === JANE);
  assert.equal(drafted?.status, 'draft');
  assert.deepEqual(drafted?.eligibleSubjects, ['English', 'History']);
  const open = tokens.filter((token) => token.status === 'available');
  assert.equal(open.every((token) => token.eligibleSubjects.join(', ') === 'English'), true);

  const captured: { grid: { title: string; rows: unknown[][] } | null } = { grid: null };
  const exported = await exportStaffQuotaSheet(app, '2026', {
    workbook: {
      async create(_title, grids) { captured.grid = grids[0]; return { spreadsheetId: 'abc123_XYZ-000000000000', url: SHEET }; },
      async read() { return []; },
      async share() { return; },
    },
    actorEmail: COORDINATOR,
    now: new Date('2026-10-18T00:00:00.000Z'),
  });
  assert.equal(exported.title, 'EE Hub supervisor tokens 2026 2026-10-18');
  assert.equal(captured.grid?.title, 'SUPERVISORTOKENS 2026');
  assert.deepEqual(captured.grid?.rows[0], ['StaffEmail', 'Quota', 'EligibleSubjects']);

  const added = await addCohortTokens(app, '2026', COORDINATOR, ['English'], 1);
  assert.equal(added.created, 1);
  const extra = (await app.store.listTokens('2026')).find((token) => token.staffId === COORDINATOR);
  assert.ok(extra);
  await updateCohortToken(app, '2026', extra!.id, ['History']);
  assert.deepEqual((await app.store.getToken('2026', extra!.id))?.eligibleSubjects, ['History']);
  await deleteCohortToken(app, '2026', extra!.id);
  assert.equal(await app.store.getToken('2026', extra!.id), null);
  await commitAllocations(app, '2026');
  await assert.rejects(updateCohortToken(app, '2026', drafted!.id, ['English']), /published/);
  await assert.rejects(deleteCohortToken(app, '2026', drafted!.id), /published/);
});

test('multiple EE subjects persist on the staff record and in bulk', async () => {
  const app = appFor();
  await seed(app);
  await app.store.set(COLLECTIONS.subjects, 'eng', { 'Subject ID': 'eng', Name: 'English', Active: true });
  await app.store.set(COLLECTIONS.subjects, 'film', { 'Subject ID': 'film', Name: 'Theatre / Film', Active: true });
  await app.store.set(COLLECTIONS.subjects, 'lat', { 'Subject ID': 'lat', Name: 'Latin', Active: false });
  await app.store.set(COLLECTIONS.staffUsers, SMITH, {
    EMAIL: SMITH, DisplayName: 'Mr. Smith', isStaff: true, isSupervisor: true, EEQuota: 4, EESubjects: ['Latin'],
  });

  const legacy = await getStaffQuotaSheet(app);
  assert.deepEqual(legacy.subjects, ['English', 'Theatre / Film']);
  await app.store.set(COLLECTIONS.staffUsers, COORDINATOR, {
    EMAIL: COORDINATOR, DisplayName: 'Coordinator', isStaff: true, isCoordinator: true, isAdmin: true, EESubjects: 'English, History',
  });
  const read = await getStaffQuotaSheet(app);
  assert.deepEqual(read.staff.find((person) => person.email === COORDINATOR)?.subjects, ['English', 'History']);

  await saveStaffSubjects(app, [{ email: SMITH, subjects: ['Latin', 'Theatre / Film'] }]);
  const smith = await app.store.get(COLLECTIONS.staffUsers, SMITH);
  assert.equal(smith?.EEQuota, 4);
  assert.deepEqual(smith?.EESubjects, ['Latin', 'Theatre / Film']);
  await assert.rejects(saveStaffSubjects(app, [{ email: SMITH, subjects: ['Art'] }]), /not an active subject/);

  await assignStaffSubjects(app, [SMITH, COORDINATOR], ['English'], 'add');
  assert.deepEqual((await app.store.get(COLLECTIONS.staffUsers, SMITH))?.EESubjects, ['Latin', 'Theatre / Film', 'English']);
  await assignStaffSubjects(app, [SMITH], ['Latin'], 'remove');
  assert.deepEqual((await app.store.get(COLLECTIONS.staffUsers, SMITH))?.EESubjects, ['Theatre / Film', 'English']);

  await saveAdminRecord(app, 'staffUsers', {
    EMAIL: 'new.teacher@vsa.edu',
    DisplayName: 'New Teacher',
    isSupervisor: true,
    EESubjects: ['english', 'Theatre / Film'],
  }, '');
  const created = await app.store.get(COLLECTIONS.staffUsers, 'new.teacher@vsa.edu');
  assert.deepEqual(created?.EESubjects, ['English', 'Theatre / Film']);
  const admin = await getAdminRecords(app, 'staffUsers');
  const field = admin.schema.fields.find((item) => item.name === 'EESubjects');
  assert.equal(field?.type, 'checks');
  assert.deepEqual(field?.options, [
    { value: 'English', label: 'English' },
    { value: 'Theatre / Film', label: 'Theatre / Film' },
  ]);
});

test('interdisciplinary selection persists on workspace and publishes to the student, not the token', async () => {
  const app = appFor();
  await seed(app);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await saveAllocationChoices(app, '2026', [{ studentId: JANE, key: 'choice1', value: 'Sports, Exercise, and Health Science (SEHS)' }]);
  assert.equal((await app.store.getWorkspace('2026', JANE))?.subjectChoices.choice1, 'Sports, Exercise, and Health Science (SEHS)');
  const config = await app.store.getAllocationConfig('2026');
  await app.store.setAllocationConfig('2026', {
    ...config,
    interdisciplinaryKey: 'interdisciplinary',
    detectedChoiceKeys: ['choice1', 'choice2', 'interdisciplinary'],
  });
  await assert.rejects(
    saveAllocationChoices(app, '2026', [{ studentId: JANE, key: 'interdisciplinary', value: 'maybe' }]),
    /Yes or No/,
  );
  await saveAllocationChoices(app, '2026', [
    { studentId: JANE, key: 'interdisciplinary', value: 'Yes' },
    { studentId: JANE, key: 'interdisciplinary', value: 'Yes' },
  ]);
  assert.equal((await app.store.getWorkspace('2026', JANE))?.subjectChoices.interdisciplinary, 'Yes');

  await app.store.set(COLLECTIONS.studentUsers, JANE, { StudentId: JANE, DisplayName: 'Jane Doe', subject: '' });
  await assert.rejects(draftAllocation(app, '2026', JANE, SMITH, 'Biology', true), /does not match/);
  await draftAllocation(app, '2026', JANE, SMITH, 'History', true, 'Theatre');
  const workspace = await app.store.getWorkspace('2026', JANE);
  assert.equal(workspace?.selectedInterdisciplinary, true);
  assert.equal(workspace?.interdisciplinarySubject, 'Theatre');
  const drafted = (await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE);
  assert.equal(Object.hasOwn(drafted || {}, 'interdisciplinary'), false);
  assert.equal(Object.hasOwn(drafted || {}, 'interdisciplinarySubject'), false);
  await commitAllocations(app, '2026');
  assert.equal((await app.store.getMember('2026', JANE))?.interdisciplinary, true);
  assert.equal((await app.store.getMember('2026', JANE))?.Interdisciplinary, true);
  assert.equal((await app.store.getMember('2026', JANE))?.interdisciplinarySubject, 'Theatre');
  assert.equal((await app.store.getMember('2026', JANE))?.InterdisciplinarySubject, 'Theatre');
  assert.equal((await app.store.get(COLLECTIONS.studentUsers, JANE))?.Interdisciplinary, true);
  assert.equal((await app.store.get(COLLECTIONS.studentUsers, JANE))?.interdisciplinary, true);
  assert.equal((await app.store.get(COLLECTIONS.studentUsers, JANE))?.interdisciplinarySubject, 'Theatre');
  assert.equal((await app.store.get(COLLECTIONS.studentUsers, JANE))?.InterdisciplinarySubject, 'Theatre');
  const publishedHome = await getStudentHome({ store: app.store, email: JANE, timeZone: 'Asia/Hong_Kong' });
  assert.equal(publishedHome.interdisciplinary, true);
  assert.equal(publishedHome.interdisciplinarySubject, 'Theatre');
  assert.equal(publishedHome.subject, 'History');
  const storedToken = (await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE);
  assert.equal(Object.hasOwn(storedToken || {}, 'interdisciplinary'), false);
  const board = await listCohortTokens(app, '2026');
  const held = board.tokens.find((token) => token.allocatedTo === JANE);
  assert.equal(held?.studentName, 'Doe, Jane');
  assert.equal(held?.allocatedTo, JANE);
  assert.equal(board.summary.teachersAllocated, 1);
  assert.equal(board.summary.tokenCount, 2);
  assert.ok(board.summary.studentCount >= 1);
});

test('a live sheet link merges choice rows onto static auxiliary data', async () => {
  const app = appFor();
  await seed(app);
  await app.store.setMember('2026', JANE, {
    StudentId: JANE,
    'Display Name': 'Jane Doe',
    Surname: 'Doe',
    'First Name': 'Jane',
    'Student Number': '20260001',
    'Student Email': JANE,
    supervisorId: '',
    subject: '',
  });
  const sheets = workbook([
    workspaceGrid,
    {
      title: 'Choices',
      rows: [
        ['Student Number', 'Student Email', 'First choice', 'Choice 1 Score', 'Choice 2 Score', 'HL subjects', 'Mentor note'],
        ['20260001', JANE, 'Physics', 'A-', 87.5, 'Bio', 'Bring sources'],
        ['999', 'missing@vsa.edu', 'Art', '', '', '', ''],
      ],
    },
  ]);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: sheets });
  const before = await app.store.getWorkspace('2026', JANE);
  assert.equal(before?.subjectChoices.choice1, 'History');
  assert.equal(before?.dynamicData['Y10 GPA'], 'Weak');

  const supervisor = appFor(SMITH);
  await seed(supervisor);
  await assert.rejects(listLiveSheetTabs(supervisor, '2026', SHEET, { workbook: sheets }), /Access denied/);

  const tabs = await listLiveSheetTabs(app, '2026', SHEET, { workbook: sheets });
  assert.deepEqual(tabs.tabs, ['COHORTDATA: 2026', 'Choices']);
  assert.equal(tabs.spreadsheetId, 'abc123_XYZ-000000000000');
  const headers = await getLiveSheetHeaders(app, '2026', { url: SHEET }, 'Choices', { workbook: sheets });
  assert.deepEqual(headers.headers, ['Student Number', 'Student Email', 'First choice', 'Choice 1 Score', 'Choice 2 Score', 'HL subjects', 'Mentor note']);

  const link = {
    url: SHEET,
    sheetName: 'Choices',
    columnMappings: {
      core: { studentNumber: 'Student Number', studentEmail: 'Student Email' },
      subjectChoice: { primary: 'First choice', secondary: '', primaryScore: 'Choice 1 Score', secondaryScore: 'Choice 2 Score', interdisciplinary: '' },
      dashboard: { hl: 'HL subjects', support: '' },
    },
  };
  await assert.rejects(saveLiveSheetLink(app, '2026', {
    url: SHEET,
    sheetName: 'Choices',
    columnMappings: { core: { studentEmail: 'Student Email' }, subjectChoice: { primary: '' } },
  }, { workbook: sheets }), /Primary choice/);
  await assert.rejects(saveLiveSheetLink(app, '2026', {
    url: SHEET,
    sheetName: 'Choices',
    columnMappings: { subjectChoice: { primary: 'First choice' } },
  }, { workbook: sheets }), /Student Number or Student Email/);

  const saved = await saveLiveSheetLink(app, '2026', link, { workbook: sheets });
  assert.equal(saved.spreadsheetId, 'abc123_XYZ-000000000000');
  assert.equal(saved.sheetName, 'Choices');
  assert.equal(saved.liveSheetTab, 'Choices');
  assert.equal(saved.liveSheetUrl, SHEET);
  assert.equal(saved.columnMappings.subjectChoice.primary, 'First choice');
  assert.equal(saved.columnMappings.subjectChoice.primaryScore, 'Choice 1 Score');
  assert.equal(saved.columnMappings.subjectChoice.secondaryScore, 'Choice 2 Score');
  assert.equal(saved.primaryChoiceKey, 'choice1');
  assert.equal(saved.hlColumn, 'HL subjects');
  assert.equal(saved.columns.find((column) => column.key === 'Mentor note')?.source, 'live');
  assert.equal(saved.columns.find((column) => column.key === 'HL subjects')?.source, 'live');
  assert.equal(saved.columns.find((column) => column.key === 'Y10 GPA')?.source, 'static');
  assert.equal(saved.detectedDynamicKeys.includes('First choice'), true);
  assert.equal(saved.detectedDynamicKeys.includes('Student Number'), false);
  assert.equal(saved.columns.find((column) => column.key === 'First choice')?.source, 'live');

  const synced = await resyncLiveChoiceData(app, '2026', { workbook: sheets });
  assert.equal(synced.updated, 1);
  assert.equal(synced.skipped, 1);
  assert.match(synced.warnings[0], /999|not on the roster|missing@vsa.edu/);
  const jane = await app.store.getWorkspace('2026', JANE);
  assert.equal(jane?.subjectChoices.choice1, 'Physics');
  assert.equal(jane?.subjectChoices.choice2, 'Eng Lit');
  assert.equal(jane?.subjectChoices.choice1_score, 'A-');
  assert.equal(jane?.subjectChoices.choice2_score, 87.5);
  assert.equal(jane?.dynamicData['Y10 GPA'], 'Weak');
  assert.equal(jane?.dynamicData['HL subjects'], 'Bio');
  assert.equal(jane?.dynamicData['Mentor note'], 'Bring sources');
  assert.equal(jane?.dynamicData['First choice'], 'Physics');
  const syncedConfig = await app.store.getAllocationConfig('2026');
  assert.ok(syncedConfig?.lastLiveSync);
  assert.equal(syncedConfig?.lastSyncedAt, syncedConfig?.lastLiveSync);
  assert.equal(synced.lastSyncedAt, syncedConfig?.lastSyncedAt);
  const stamped = jane?.updatedAt;
  await assert.rejects(resyncLiveChoiceData(app, '2026', { workbook: sheets }), /Last synced/);
  await app.store.setAllocationConfig('2026', {
    ...syncedConfig,
    lastSyncedAt: '2000-01-01T00:00:00.000Z',
    lastLiveSync: '2000-01-01T00:00:00.000Z',
  });
  const again = await resyncLiveChoiceData(app, '2026', { workbook: sheets });
  assert.equal(again.updated, 0);
  assert.equal(again.matched, 1);
  assert.equal((await app.store.getWorkspace('2026', JANE))?.updatedAt, stamped);
  assert.notEqual((await app.store.getAllocationConfig('2026'))?.lastSyncedAt, '2000-01-01T00:00:00.000Z');

  const replacement: SheetGrid = {
    title: 'COHORTDATA: 2026',
    rows: [
      ['StudentId', 'SubjectChoice', 'Y10 GPA'],
      [JANE, '{"choice1":"Art","choice2":"Drama"}', 'Strong'],
    ],
  };
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([replacement]) });
  const afterStatic = await app.store.getWorkspace('2026', JANE);
  assert.equal(afterStatic?.subjectChoices.choice1, 'Physics');
  assert.equal(afterStatic?.subjectChoices.choice2, 'Drama');
  assert.equal(afterStatic?.subjectChoices.choice1_score, 'A-');
  assert.equal(afterStatic?.subjectChoices.choice2_score, 87.5);
  assert.equal(afterStatic?.dynamicData['Y10 GPA'], 'Strong');
  assert.equal(afterStatic?.dynamicData['HL subjects'], 'Bio');
  assert.equal(afterStatic?.dynamicData['Mentor note'], 'Bring sources');
  assert.equal(afterStatic?.dynamicData['First choice'], 'Physics');

  const config = await app.store.getAllocationConfig('2026');
  await saveAllocationConfig(app, '2026', { primaryChoiceKey: 'choice1', secondaryChoiceKey: 'choice2', columns: config?.columns || [] });
  const kept = await app.store.getAllocationConfig('2026');
  assert.equal(kept?.spreadsheetId, 'abc123_XYZ-000000000000');
  assert.equal(kept?.sheetName, 'Choices');
  assert.equal(kept?.columnMappings?.subjectChoice?.primary, 'First choice');

  const unlinked = appFor();
  await seed(unlinked);
  await assert.rejects(resyncLiveChoiceData(unlinked, '2026', { workbook: sheets }), /Link a live Google Sheet/);
});

test('auto apply colours writes a distinct hex onto every subject', async () => {
  const app = appFor();
  await seed(app);
  await saveAdminRecord(app, 'subjects', { 'Subject ID': 'sehs', Name: 'Sports, Exercise, and Health Science', 'Short Name': 'SEHS', Active: true }, '');
  await saveAdminRecord(app, 'subjects', { 'Subject ID': 'bio', Name: 'Biology', Active: true }, '');
  const applied = await autoApplySubjectColours(app);
  assert.equal(applied.updated, 2);
  const colours = spectrumColours(2);
  const sehs = await app.store.get(COLLECTIONS.subjects, 'sehs');
  const bio = await app.store.get(COLLECTIONS.subjects, 'bio');
  assert.equal(bio?.Colour, colours[0]);
  assert.equal(sehs?.Colour, colours[1]);
  const visual = await autoApplySubjectColours(app, ['sehs', 'bio']);
  assert.equal(visual.updated, 2);
  assert.equal((await app.store.get(COLLECTIONS.subjects, 'sehs'))?.Colour, colours[0]);
  assert.equal((await app.store.get(COLLECTIONS.subjects, 'bio'))?.Colour, colours[1]);
  assert.equal(sehs?.['Short Name'], 'SEHS');
  const denied = appFor(SMITH);
  await seed(denied);
  await assert.rejects(autoApplySubjectColours(denied), /Access denied/);
});

test('a coordinator flag and note persist on the allocation workspace', async () => {
  const app = appFor();
  await seed(app);
  const saved = await saveAllocationFlag(app, '2026', JANE, true, 'Check the proposal');
  assert.equal(saved.isFlagged, true);
  assert.equal(saved.flagNote, 'Check the proposal');
  const workspace = await app.store.getWorkspace('2026', JANE);
  assert.equal(workspace?.isFlagged, true);
  assert.equal(workspace?.flagNote, 'Check the proposal');
  const desk = await getAllocationDesk(app, '2026');
  const jane = desk.students.find((student) => student.studentId === JANE);
  assert.equal(jane?.isFlagged, true);
  assert.equal(jane?.flagNote, 'Check the proposal');
  await saveAllocationFlag(app, '2026', JANE, false, '');
  const cleared = await app.store.getWorkspace('2026', JANE);
  assert.equal(cleared?.isFlagged, false);
  assert.equal(cleared?.flagNote, '');
});

test('allocation audit log records drafts and cohort token changes and undoes through a point', async () => {
  const app = appFor();
  await seed(app);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await app.store.setMember('2026', MARK, { StudentId: MARK, 'Display Name': 'Mark Lee', Surname: 'Lee', 'First Name': 'Mark', supervisorId: '', subject: '', eeActive: true });
  const store = app.store as unknown as ReturnType<typeof memory>;
  const beforeDrafts = (await store.listAllocationAudits('2026')).length;

  await draftAllocation(app, '2026', JANE, SMITH, 'History');
  await draftAllocation(app, '2026', MARK, SMITH, 'Geography');
  await addCohortTokens(app, '2026', SMITH, ['English'], 1);
  const logs = (await store.listAllocationAudits('2026')).slice().sort((left, right) => Number(left.seq) - Number(right.seq));
  const jane = logs.find((row) => row.studentId === JANE && row.action === 'Allocated');
  const mark = logs.find((row) => row.studentId === MARK && row.action === 'Allocated');
  const added = logs.find((row) => row.action === 'Token added' && row.subject === 'English');
  assert.ok(jane);
  assert.equal(jane?.studentName, 'Doe, Jane');
  assert.equal(jane?.subject, 'History');
  assert.equal(jane?.teacher, 'Mr. Smith');
  assert.equal(jane?.userName, 'Coordinator');
  assert.ok(mark);
  assert.ok(added);
  assert.equal(added?.teacher, 'Mr. Smith');

  const latest = await undoAllocationAudit(app, '2026', textId(added));
  assert.equal(latest.undone, 1);
  assert.equal((await app.store.listTokens('2026')).some((token) => (token.eligibleSubjects || []).join(', ') === 'English'), false);
  assert.equal((await app.store.listTokens('2026')).filter((token) => token.allocatedTo).length, 2);

  const afterLatest = await store.listAllocationAudits('2026');
  assert.equal(afterLatest.some((row) => row.id === added?.id), false);
  const throughJane = await undoAllocationAudit(app, '2026', textId(jane));
  assert.equal(throughJane.undone, 2);
  assert.equal((await app.store.listTokens('2026')).every((token) => token.status === 'available'), true);
  const remaining = await store.listAllocationAudits('2026');
  assert.equal(remaining.length, beforeDrafts);
  assert.equal(remaining.some((row) => row.action === 'Allocated'), false);

  const token = (await app.store.listTokens('2026'))[0];
  await updateCohortToken(app, '2026', token.id, ['History']);
  const updated = (await store.listAllocationAudits('2026')).find((row) => row.action === 'Token updated' && row.tokenId === token.id);
  assert.ok(updated);
  await undoAllocationAudit(app, '2026', textId(updated));
  const restored = (await app.store.listTokens('2026')).find((item) => item.id === token.id);
  assert.deepEqual(restored?.eligibleSubjects, token.eligibleSubjects);

  await deleteCohortToken(app, '2026', token.id);
  const removed = (await store.listAllocationAudits('2026')).find((row) => row.action === 'Token removed' && row.tokenId === token.id);
  assert.ok(removed);
  assert.equal((await app.store.listTokens('2026')).some((item) => item.id === token.id), false);
  await undoAllocationAudit(app, '2026', textId(removed));
  assert.equal((await app.store.listTokens('2026')).some((item) => item.id === token.id), true);
});

test('undo refuses a published allocation and leaves the log in place', async () => {
  const app = appFor();
  await seed(app);
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await draftAllocation(app, '2026', JANE, SMITH, 'History');
  await commitAllocations(app, '2026');
  const store = app.store as unknown as ReturnType<typeof memory>;
  const jane = (await store.listAllocationAudits('2026')).find((row) => row.studentId === JANE && row.action === 'Allocated');
  assert.ok(jane);
  await assert.rejects(undoAllocationAudit(app, '2026', textId(jane)), /Unpublish/);
  assert.equal((await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE)?.status, 'committed');
  assert.equal((await store.listAllocationAudits('2026')).some((row) => row.id === jane?.id), true);
});

test('a head of department suggests and certifies, and a coordinator approves', async () => {
  const HOD = 'hod@vsa.edu';
  const app = appFor();
  await seed(app);
  const store = app.store as unknown as ReturnType<typeof memory>;
  await store.set(COLLECTIONS.subjects, 'his', { 'Subject ID': 'his', Name: 'History', Department: 'Humanities', Active: true });
  await store.set(COLLECTIONS.subjects, 'bio', { 'Subject ID': 'bio', Name: 'Biology', Department: 'Science', Active: true });
  await store.set(COLLECTIONS.staffUsers, HOD, {
    EMAIL: HOD, DisplayName: 'Dr Hod', isStaff: true, isHOD: true, 'Primary Department': 'Humanities',
  });
  await store.set(COLLECTIONS.staffUsers, SMITH, {
    EMAIL: SMITH, DisplayName: 'Mr. Smith', isStaff: true, isSupervisor: true, 'Primary Department': 'Humanities', EESubjects: ['History'],
  });
  await applyAllocationIngest(app, '2026', SHEET, 'workspace', { workbook: workbook([workspaceGrid]) });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await store.setWorkspace('2026', JANE, {
    ...(await store.getWorkspace('2026', JANE) || {}),
    selectedSubject: 'History',
    suggestedStaffId: '',
    suggestedSubject: '',
    isFlagged: true,
    flagNote: 'Keep',
  });

  const hod = appFor(HOD);
  hod.store = app.store;
  await assert.rejects(draftAllocation(hod, '2026', JANE, SMITH, 'History'), /Access denied/);
  await assert.rejects(commitAllocations(hod, '2026'), /Access denied/);
  await store.setWorkspace('2026', JANE, { ...(await store.getWorkspace('2026', JANE) || {}), selectedSubject: 'Biology' });
  await assert.rejects(suggestAllocation(hod, '2026', JANE, SMITH), /outside your department/);
  await assert.rejects(saveAllocationSuggestionNote(hod, '2026', JANE, 'No'), /outside your department/);
  await store.setWorkspace('2026', JANE, { ...(await store.getWorkspace('2026', JANE) || {}), selectedSubject: 'History' });
  await assert.rejects(saveAllocationSuggestionNote(app, '2026', JANE, 'No'), /Access denied/);
  await assert.rejects(saveAllocationSuggestionNote(hod, '2026', JANE, 'x'.repeat(2001)), /2,000/);
  await saveAllocationSuggestionNote(hod, '2026', JANE, '  Good fit\nfor topic  ');
  await assert.rejects(suggestAllocation(hod, '2026', JANE, COORDINATOR), /does not match/);
  const suggested = await suggestAllocation(hod, '2026', JANE, SMITH);
  assert.equal(suggested.suggestedStaffId, SMITH);
  const saved = await store.getWorkspace('2026', JANE);
  assert.equal(saved?.suggestedSubject, 'History');
  assert.equal(saved?.selectedSubject, 'History');
  assert.equal(saved?.isFlagged, true);
  assert.equal(saved?.flagNote, 'Keep');
  assert.equal(saved?.suggestionNote, 'Good fit\nfor topic');
  await suggestAllocation(hod, '2026', JANE, '');
  assert.equal((await store.getWorkspace('2026', JANE))?.suggestionNote, 'Good fit\nfor topic');
  await suggestAllocation(hod, '2026', JANE, SMITH);

  await certifyHodSuggestions(hod, '2026');
  await assert.rejects(suggestAllocation(hod, '2026', JANE, ''), /Reopen/);
  await assert.rejects(saveAllocationSuggestionNote(hod, '2026', JANE, 'No'), /Reopen/);
  const hidden = await getAllocationDesk(hod, '2026');
  assert.deepEqual(hidden.auditLogs, []);
  assert.equal(hidden.hodStatus.byDepartment.humanities.submitted, true);
  assert.equal(hidden.students.find((student) => student.studentId === JANE)?.suggestedStaffName, 'Mr. Smith');
  assert.equal(hidden.students.find((student) => student.studentId === JANE)?.suggestionNote, 'Good fit\nfor topic');
  assert.equal(hidden.students.find((student) => student.studentId === JANE)?.token, null);

  await assert.rejects(reopenHodSuggestions(hod, '2026', 'Science'), /own department/);
  await reopenHodSuggestions(app, '2026', 'Humanities');
  await saveAllocationSuggestionNote(hod, '2026', JANE, '');
  assert.equal((await store.getWorkspace('2026', JANE))?.suggestionNote, '');
  await saveAllocationSuggestionNote(hod, '2026', JANE, 'Good fit');
  await suggestAllocation(hod, '2026', JANE, SMITH);
  const approved = await approveAllocationSuggestion(app, '2026', JANE);
  assert.equal(approved.changed, true);
  const after = await store.getWorkspace('2026', JANE);
  assert.equal(after?.suggestedStaffId, SMITH);
  assert.equal(after?.suggestedSubject, 'History');
  assert.equal(after?.selectedSubject, 'History');
  assert.equal((await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE)?.status, 'draft');
  assert.equal((await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE)?.assignedSubject, 'History');
  assert.equal((await store.get(COLLECTIONS.studentUsers, JANE)), null);

  await store.setWorkspace('2026', MARK, {
    studentId: MARK,
    subjectChoices: {},
    dynamicData: {},
    pendingClear: false,
    selectedSubject: '',
    suggestedStaffId: '',
    suggestedSubject: '',
  });
  await store.setMember('2026', MARK, { StudentId: MARK, 'Display Name': 'Mark Lee', Surname: 'Lee', 'First Name': 'Mark', supervisorId: '', subject: '', eeActive: true });
  await setAllocationSubject(app, '2026', MARK, 'history');
  assert.equal((await store.getWorkspace('2026', MARK))?.selectedSubject, 'History');
  await assert.rejects(setAllocationSubject(hod, '2026', MARK, 'History'), /Access denied/);
  const bulk = await batchApproveAllocationSuggestions(app, '2026', [JANE, MARK]);
  assert.equal(bulk.assigned.includes(JANE), false);
  assert.equal(bulk.skipped.some((row) => row.studentId === JANE && /already assigned/i.test(row.reason)), true);
  assert.equal(bulk.skipped.some((row) => row.studentId === MARK && /No suggestion/.test(row.reason)), true);
  await suggestAllocation(hod, '2026', JANE, SMITH);
  await suggestAllocation(hod, '2026', MARK, SMITH);
  await commitAllocations(app, '2026', [JANE]);
  await assert.rejects(saveAllocationSuggestionNote(hod, '2026', JANE, 'No'), /published/);
  const skipped = await batchApproveAllocationSuggestions(app, '2026', [JANE, MARK]);
  assert.equal(skipped.skipped.some((row) => row.studentId === JANE && /published/i.test(row.reason)), true);
  assert.equal(skipped.assigned.includes(MARK), true);
  assert.equal((await store.getWorkspace('2026', MARK))?.suggestedStaffId, SMITH);
  assert.equal((await store.getWorkspace('2026', MARK))?.suggestedSubject, 'History');
});

test('allocation draft export ingests selected subject, suggestion, and the draft token', async () => {
  const app = appFor();
  await seed(app);
  const store = app.store as unknown as ReturnType<typeof memory>;
  await store.set(COLLECTIONS.subjects, 'his', { 'Subject ID': 'his', Name: 'History', Active: true });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await draftAllocation(app, '2026', JANE, SMITH, 'History');
  await store.setWorkspace('2026', JANE, {
    ...(await store.getWorkspace('2026', JANE) || {}),
    selectedSubject: 'History',
    suggestedStaffId: SMITH,
    suggestedSubject: 'History',
    isFlagged: true,
    flagNote: 'keep',
  });
  let grids: SheetGrid[] = [];
  await exportAllocationDrafts(app, '2026', {
    workbook: {
      async create(_title, created) { grids = created; return { spreadsheetId: 'abc123_XYZ-000000000000', url: SHEET }; },
      async read() { return []; },
      async share() { return; },
    },
    actorEmail: COORDINATOR,
    now: new Date('2026-10-18T00:00:00.000Z'),
  });
  assert.equal(grids[0].title, 'ALLOCATIONS 2026');
  const headers = grids[0].rows[0];
  const jane = grids[0].rows.find((row) => row[0] === JANE);
  assert.ok(jane);
  assert.equal(jane?.[2], 'Draft');
  assert.equal(jane?.[5], 'History');
  assert.equal(jane?.[6], SMITH);
  const flagAt = headers.indexOf('IsFlagged');
  const noteAt = headers.indexOf('FlagNote');
  const clearAt = headers.indexOf('PendingClear');
  assert.ok(flagAt > 9 && noteAt > flagAt && clearAt > noteAt);
  assert.equal(jane?.[flagAt], true);
  assert.equal(jane?.[noteAt], 'keep');
  assert.equal(jane?.[clearAt], false);
  await draftAllocation(app, '2026', JANE, '', '');
  await store.setWorkspace('2026', JANE, {
    ...(await store.getWorkspace('2026', JANE) || {}),
    selectedSubject: '',
    suggestedStaffId: '',
    suggestedSubject: '',
  });
  const preview = await previewAllocationIngest(app, '2026', SHEET, 'drafts', { workbook: workbook(grids) });
  assert.equal(preview.kind, 'drafts');
  assert.equal(preview.writing, 1);
  assert.equal((await store.getWorkspace('2026', JANE))?.selectedSubject, '');
  await applyAllocationIngest(app, '2026', SHEET, 'drafts', { workbook: workbook(grids) });
  const restored = await store.getWorkspace('2026', JANE);
  assert.equal(restored?.selectedSubject, 'History');
  assert.equal(restored?.suggestedStaffId, SMITH);
  assert.equal(restored?.suggestedSubject, 'History');
  assert.equal(restored?.isFlagged, true);
  assert.equal(restored?.flagNote, 'keep');
  assert.equal(restored?.pendingClear, false);
  if (jane) {
    jane[flagAt] = 'no';
    jane[noteAt] = '';
    jane[clearAt] = 'yes';
  }
  await applyAllocationIngest(app, '2026', SHEET, 'drafts', { workbook: workbook(grids) });
  const edited = await store.getWorkspace('2026', JANE);
  assert.equal(edited?.isFlagged, false);
  assert.equal(edited?.flagNote, '');
  assert.equal(edited?.pendingClear, true);
  assert.equal(edited?.selectedSubject, 'History');
  const drafted = (await app.store.listTokens('2026')).find((token) => token.allocatedTo === JANE);
  assert.equal(drafted?.status, 'draft');
  assert.equal(drafted?.assignedSubject, 'History');
  assert.equal(drafted?.staffId, SMITH);
});

test('backfill copies draft tokens into empty selected subjects once', async () => {
  const app = appFor();
  await seed(app);
  const store = app.store as unknown as ReturnType<typeof memory>;
  await store.set(COLLECTIONS.subjects, 'his', { 'Subject ID': 'his', Name: 'History', Active: true });
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await draftAllocation(app, '2026', JANE, SMITH, 'History');
  await assert.rejects(previewAllocationBackfill(appFor(SMITH), '2026'), /Access denied/);
  const preview = await previewAllocationBackfill(app, '2026');
  assert.equal(preview.writing, 1);
  assert.equal((await store.getWorkspace('2026', JANE))?.selectedSubject, '');
  const applied = await applyAllocationBackfill(app, '2026');
  assert.equal(applied.writing, 1);
  const filled = await store.getWorkspace('2026', JANE);
  assert.equal(filled?.selectedSubject, 'History');
  assert.equal(filled?.suggestedStaffId, SMITH);
  assert.equal(filled?.suggestedSubject, 'History');
  const token = (await app.store.listTokens('2026')).find((item) => item.allocatedTo === JANE);
  assert.equal(token?.status, 'draft');
  assert.equal(token?.staffId, SMITH);
  const again = await applyAllocationBackfill(app, '2026');
  assert.equal(again.writing, 0);
});

test('selecting and clearing a subject is recorded in the allocation audit log', async () => {
  const app = appFor();
  await seed(app);
  const store = app.store as unknown as ReturnType<typeof memory>;
  await store.set(COLLECTIONS.subjects, 'his', { 'Subject ID': 'his', Name: 'History', Active: true });
  await store.set(COLLECTIONS.subjects, 'bio', { 'Subject ID': 'bio', Name: 'Biology', Active: true });
  const selected = await setAllocationSubject(app, '2026', JANE, 'history');
  assert.equal(selected.selectedSubject, 'History');
  const picked = (await store.listAllocationAudits('2026')).find((row) => row.action === 'Selected subject' && row.studentId === JANE);
  assert.equal(picked?.subject, 'History');
  assert.equal(picked?.beforeSelectedSubject, '');
  await setAllocationSubject(app, '2026', JANE, 'History');
  assert.equal((await store.listAllocationAudits('2026')).filter((row) => row.action === 'Selected subject').length, 1);
  await store.setWorkspace('2026', JANE, {
    ...(await store.getWorkspace('2026', JANE) || {}),
    suggestedStaffId: SMITH,
    suggestedSubject: 'History',
  });
  const cleared = await setAllocationSubject(app, '2026', JANE, '', true);
  assert.equal(cleared.selectedSubject, '');
  assert.equal(cleared.suggestedStaffId, '');
  const clearLog = (await store.listAllocationAudits('2026')).find((row) => row.action === 'Cleared subject' && row.studentId === JANE);
  assert.equal(clearLog?.subject, 'History');
  assert.equal(clearLog?.beforeSuggestedStaffId, SMITH);
  await undoAllocationAudit(app, '2026', textId(clearLog));
  const restored = await store.getWorkspace('2026', JANE);
  assert.equal(restored?.selectedSubject, 'History');
  assert.equal(restored?.suggestedStaffId, SMITH);
  assert.equal(restored?.suggestedSubject, 'History');
  await applyAllocationIngest(app, '2026', SHEET, 'tokens', { workbook: workbook([tokenGrid]) });
  await draftAllocation(app, '2026', JANE, SMITH, 'History');
  await assert.rejects(setAllocationSubject(app, '2026', JANE, 'Biology'), /Confirm clearing/);
  const changed = await setAllocationSubject(app, '2026', JANE, 'Biology', true);
  assert.equal(changed.selectedSubject, 'Biology');
  assert.equal(changed.tokenCleared, true);
  assert.equal((await store.getWorkspace('2026', JANE))?.suggestedStaffId, '');
  assert.equal((await store.getWorkspace('2026', JANE))?.suggestedSubject, '');
  assert.equal((await app.store.listTokens('2026')).some((token) => token.allocatedTo === JANE), false);
  await undoAllocationAudit(app, '2026', textId(picked));
  assert.equal((await store.getWorkspace('2026', JANE))?.selectedSubject, '');
  assert.equal((await app.store.listTokens('2026')).some((token) => token.allocatedTo === JANE), false);
});

function textId(row: Doc | undefined): string {
  return String(row?.id || '');
}
