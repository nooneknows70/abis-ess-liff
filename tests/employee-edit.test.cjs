'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const sourcePath = path.resolve(
  __dirname,
  '../assets/ess-20261119-employee-edit/employee-edit.js'
);
const source = fs.readFileSync(sourcePath, 'utf8');

function load(extra) {
  const context = Object.assign({
    console: {
      log: function () { throw new Error('console'); },
      info: function () { throw new Error('console'); },
      debug: function () { throw new Error('console'); },
      warn: function () { throw new Error('console'); },
      error: function () { throw new Error('console'); }
    }
  }, extra || {});
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'employee-edit.js' });
  return context;
}

function ui(extra) {
  return load(extra).ABIS_EMPLOYEE_EDIT;
}

const PIN = '482913';

function filledForm(over) {
  const api = ui();
  return api.suggestDefaults(Object.assign({
    idLetter: 'B',
    'V2員工ID': 'B11513',
    '姓名': '王小明',
    '人員類別': '廠務',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '工作地點': '新店廠',
    '直屬主管ID': 'A00001',
    '正式班別': '日班',
    '簽核路由群組': 'DEFAULT',
    '打卡號': '31511',
    scheduleAliases: '別名甲\n別名乙'
  }, over || {}));
}

test('install is a no-op unless the mode is on and the user is HR or ADMIN', async () => {
  const page = ui();
  assert.equal(page.canInstall({ permission: 'HR', mode: 'OFF' }), false);
  assert.equal(page.canInstall({ permission: 'HR', mode: 'off' }), false);
  assert.equal(page.canInstall({ permission: 'HR', mode: '' }), false);
  assert.equal(page.canInstall({ permission: 'HR', mode: 'NOPE' }), false);
  assert.equal(page.canInstall({ permission: '', mode: 'LIVE' }), false);
  assert.equal(page.canInstall({ permission: 'MANAGER', mode: 'LIVE' }), false);
  assert.equal(page.canInstall({ permission: 'HR', mode: 'LIVE' }), true);
  assert.equal(page.canInstall({ permission: 'admin', mode: 'SHADOW' }), true);

  const blocked = [];
  assert.equal(await page.install({
    permission: 'EMPLOYEE',
    call: async function (action) { blocked.push(action); return { ok: true, mode: 'LIVE' }; }
  }), false);
  assert.deepEqual(blocked, []);

  const off = [];
  assert.equal(await page.install({
    permission: 'HR',
    call: async function (action) { off.push(action); return { ok: false, code: 'FEATURE_OFF' }; }
  }), false);
  assert.deepEqual(off, ['hrEmployeeValidate']);
  assert.equal(page.snapshot().active, false);

  const ctx = load({
    rc2AccountPanelHtml_: function (panel) { return 'old:' + panel; }
  });
  const hooked = ctx.ABIS_EMPLOYEE_EDIT;
  assert.equal(await hooked.install({ permission: 'HR', mode: 'OFF' }), false);
  assert.equal(ctx.rc2AccountPanelHtml_('employeeManagement'), 'old:employeeManagement');
  assert.equal(await hooked.install({ permission: 'ADMIN', mode: 'LIVE' }), true);
  assert.match(ctx.rc2AccountPanelHtml_('employeeManagement'), /新增員工/);
  assert.match(ctx.rc2AccountPanelHtml_('employeeManagement'), /data-ee-screen="list"/);
  assert.equal(ctx.rc2AccountPanelHtml_('language'), 'old:language');
  assert.doesNotMatch(source, /prodCurrentReleaseSet|ABIS_ESS_RELEASE_MANIFEST|hrEmployeeEditDetail|hrEmployeeEditOptions|hrSetPreferredLanguage|待報到/);
});

test('a failed options probe does not install', async () => {
  const page = ui();
  assert.equal(await page.install({
    permission: 'HR',
    call: async function () { throw new Error('FEATURE_OFF'); }
  }), false);
  assert.equal(page.snapshot().active, false);
});

test('360px layout uses one column, 48px targets, and a blue primary', () => {
  const page = ui();
  const css = page.styles();
  assert.match(css, /@media \(max-width:767px\)/);
  assert.match(css, /width:100%/);
  assert.match(css, /padding:12px 16px/);
  assert.match(css, /min-height:48px !important/);
  assert.match(css, /\.ee-primary\{[^}]*background:#1565C0/);
  assert.match(css, /min-width:0/);
  assert.match(css, /max-width:100%/);
  assert.match(css, /flex-wrap:wrap/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.match(css, /font-size:clamp\(16px,4\.8vw,22px\)/);
  assert.match(css, /\.ee-pin\{[^}]*white-space:nowrap/);
  assert.match(css, /@media \(min-width:768px\)/);
  assert.match(css, /grid-template-columns:minmax\(280px,380px\)/);
  assert.match(css, /\.ee-defaults-line\{[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/);
  assert.match(css, /\.ee-name\{[^}]*text-overflow:clip/);
  assert.doesNotMatch(css.replace(/\.ee-defaults-line\{[^}]*\}/, ''), /text-overflow:\s*ellipsis/);
  const html = page.renderScreen('list', {
    rows: [{ employeeId: 'B11401', name: 'Nguyễn Thị Minh Châu', department: '廠務部', location: '新店廠', employmentStatus: '在職' }],
    chip: 'all',
    limit: 20
  });
  assert.match(html, /Nguyễn Thị Minh Châu/);
  assert.match(html, /data-ee-screen="list"/);
  assert.equal((html.match(/ee-primary/g) || []).length, 1);
  assert.doesNotMatch(html, /<table/);
  assert.match(html, /＋ 新增員工/);
});

test('names are not clipped and technical codes stay off the screen', () => {
  const page = ui();
  const detail = page.renderScreen('detail', {
    employeeId: 'B11401',
    fields: {
      '姓名': '范氏金香花',
      'V2員工ID': 'B11401',
      '在職狀態': '在職',
      '到職日': '2026-11-01',
      '登入帳號狀態': 'TEMP_PIN_REQUIRED',
      '部門': '廠務部'
    },
    audit: [{
      field: '姓名',
      before: '范氏',
      after: '范氏金香花',
      reason: '更正',
      RequestID: 'REQ-SECRET',
      BeforeStateHash: 'abc123hash',
      at: '2026-11-19T01:00:00.000Z'
    }, {
      field: 'PINHash',
      before: 'hidden-hash',
      after: 'hidden-hash-2'
    }, {
      field: '手機',
      before: '0912000111',
      after: '0912000222',
      reason: '更新'
    }],
    rows: []
  });
  assert.match(detail, /范氏金香花/);
  assert.match(detail, /尚未完成首次登入/);
  assert.doesNotMatch(detail, /TEMP_PIN_REQUIRED|PINHash|hidden-hash|REQ-SECRET|abc123hash|0912000111|0912000222/);
  assert.match(detail, /已變更…222/);
  assert.equal(page.publicError({ ok: false, code: 'ROW_VERSION_MISMATCH', errors: [{ code: 'ROW_VERSION_MISMATCH', message: PIN }] }), '資料已被他人更新，請重新載入');
  assert.doesNotMatch(page.publicError({ ok: false, code: 'SYSTEM_BUSY' }), /SYSTEM_BUSY/);
  assert.equal(page.publicError({ ok: false, code: 'CONFIRM_TOKEN_MISMATCH', message: 'CONFIRM_TOKEN_MISMATCH' }), '差異確認已過期，請重新檢視變更');
  assert.equal(page.publicError({ ok: false, code: 'HR_CONFIRM_REQUIRED' }), '此員工已有出勤、特休或薪資資料，請再確認到職日');
  assert.equal(page.publicError({ ok: false, code: 'FEATURE_OFF' }), '此功能尚未開放');
  assert.doesNotMatch(page.publicError({ ok: false, code: 'CONFIRM_TOKEN_REQUIRED', messageKey: 'employeeEdit.CONFIRM_TOKEN_REQUIRED' }), /CONFIRM_TOKEN|employeeEdit/);
  const audit = page.renderScreen('audit', {
    rows: [{ time: '2026-11-19 13:20', actorId: 'A00001', action: 'EMPLOYEE_FIELD_CHANGE', field: '姓名', before: '王', after: '王小明', reason: '更正' }]
  });
  assert.match(audit, /變更欄位/);
  assert.match(audit, /王小明/);
  assert.doesNotMatch(audit, /EMPLOYEE_FIELD_CHANGE/);
});

test('nobody can edit their own sign-off permission', () => {
  const page = ui();
  const selfHtml = page.renderScreen('edit', {
    actorId: 'a11511',
    employeeId: 'A11511',
    form: { '簽核權限': 'HR', '姓名': '范氏金香花' },
    baseline: { '簽核權限': 'HR', '姓名': '范氏金香花' },
    rows: []
  });
  assert.match(selfHtml, /不能修改自己的簽核權限/);
  assert.match(selfHtml, /data-ee-field="簽核權限"[^>]*disabled/);
  const other = page.renderScreen('edit', {
    actorId: 'A11511',
    employeeId: 'B11401',
    permission: 'HR',
    form: { '簽核權限': 'NONE', '姓名': '王小明' },
    baseline: { '簽核權限': 'NONE', '姓名': '王小明' },
    rows: []
  });
  assert.doesNotMatch(other, /data-ee-field="簽核權限"[^>]*disabled/);
  assert.match(other, /人資/);
  assert.match(other, /管理者/);
  const admin = page.renderScreen('edit', {
    actorId: 'A00001',
    employeeId: 'B11401',
    permission: 'ADMIN',
    form: { '簽核權限': 'NONE' },
    baseline: { '簽核權限': 'NONE' },
    rows: []
  });
  assert.match(admin, /無簽核權限/);
  assert.match(admin, /可簽核/);
  const changes = page.buildChanges(
    { '簽核權限': 'HR', '姓名': '范氏金香花' },
    { '簽核權限': 'ADMIN', '姓名': '王小明' },
    { actorId: 'A11511', employeeId: 'A11511', mode: 'UPDATE' }
  );
  assert.equal(changes['簽核權限'], undefined);
  assert.equal(changes['姓名'], '王小明');
  const otherChanges = page.buildChanges(
    { '簽核權限': 'NONE' },
    { '簽核權限': 'HR' },
    { actorId: 'A11511', employeeId: 'B11401', mode: 'UPDATE' }
  );
  assert.equal(otherChanges['簽核權限'], 'HR');
});

test('edit review shows the diff, requires a reason, and keeps the same request when busy', async () => {
  const page = ui();
  const preview = page.renderScreen('diff', {
    name: '王小明',
    employeeId: 'B11401',
    baseline: { '部門': '廠務部', '到職日': '2026-11-09' },
    changes: { '部門': '業務部', '到職日': '2026-11-10' },
    diff: [
      { field: '部門', before: '廠務部', after: '業務部' },
      { field: '到職日', before: '2026-11-09', after: '2026-11-10' }
    ],
    reason: { code: '', note: '' },
    warnings: [page.t('downstreamNote')]
  });
  assert.match(preview, /變更前/);
  assert.match(preview, /變更後/);
  assert.match(preview, /業務部/);
  assert.match(preview, /到職日當天不計遲到、缺卡/);
  assert.match(preview, /data-ee-action="save"[^>]*disabled/);
  assert.doesNotMatch(preview, /<table/);
  const ready = page.renderScreen('diff', {
    name: '王小明',
    employeeId: 'B11401',
    changes: { '部門': '業務部' },
    diff: [{ field: '部門', before: '廠務部', after: '業務部' }],
    reason: { code: 'CORRECTION', note: '' }
  });
  assert.doesNotMatch(ready, /data-ee-action="save"[^>]*disabled/);

  page.reset({
    mode: 'LIVE',
    actorId: 'A00001',
    employeeId: 'B11401',
    rowVersion: 'version-1',
    baseline: { '姓名': '王', 'PreferredLanguage': 'zh-TW', '簽核權限': 'NONE' },
    form: { '姓名': '王小明', 'PreferredLanguage': 'vi-VN', '簽核權限': 'NONE' },
    reason: { code: 'CORRECTION', note: '' },
    screen: 'diff'
  });
  const seen = [];
  let writes = 0;
  function respond(name, payload) {
    seen.push({ name: name, payload: payload });
    if (name === 'hrEmployeeValidate') {
      return { ok: true, confirmToken: 'tok-1', rowVersion: 'version-1', mode: 'LIVE', diff: [{ field: '姓名', before: '王', after: '王小明' }] };
    }
    writes += 1;
    if (writes === 1) return { ok: false, code: 'SYSTEM_BUSY' };
    return { ok: true, rowVersion: 'version-2' };
  }
  const first = await page.submitUpdate({ sessionToken: 'sess', call: respond });
  assert.equal(first.ok, false);
  assert.match(page.renderCurrent(), /系統忙碌，請稍後再試/);
  assert.doesNotMatch(page.renderCurrent(), /SYSTEM_BUSY/);
  const requestId = page.snapshot().requestId;
  assert.match(requestId, /^EE-/);
  const second = await page.submitUpdate({ sessionToken: 'sess', call: respond });
  assert.equal(second.ok, true);
  const updates = seen.filter(function (item) { return item.name === 'hrEmployeeUpdate'; });
  assert.equal(updates.length, 2);
  assert.equal(updates[0].payload.requestId, requestId);
  assert.equal(updates[1].payload.requestId, requestId);
  assert.equal(updates[1].payload.confirmToken, 'tok-1');
  assert.equal(updates[1].payload.expectedRowVersion, 'version-1');
  assert.equal(updates[1].payload.changes['姓名'], '王小明');
  assert.equal(updates[1].payload.changes.PreferredLanguage, 'vi-VN');
  assert.equal(seen.some(function (item) { return item.name === 'hrSetPreferredLanguage'; }), false);
});

test('language edits travel in the same employee update', async () => {
  const page = ui();
  page.reset({
    actorId: 'A00001',
    employeeId: 'B11401',
    rowVersion: 'version-9',
    baseline: { '姓名': '王', PreferredLanguage: 'zh-TW' },
    form: { '姓名': '王', PreferredLanguage: 'vi-VN' },
    reason: { code: 'CORRECTION', note: '' },
    screen: 'edit'
  });
  const seen = [];
  const result = await page.submitUpdate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      seen.push({ name: name, payload: payload });
      if (name === 'hrEmployeeValidate') {
        return { ok: true, confirmToken: 'lang-tok', rowVersion: 'version-9', mode: 'LIVE', diff: [{ field: 'PreferredLanguage', before: 'zh-TW', after: 'vi-VN' }] };
      }
      return { ok: true, rowVersion: 'version-10' };
    }
  });
  assert.equal(result.ok, true);
  assert.deepEqual(seen.map(function (item) { return item.name; }), ['hrEmployeeValidate', 'hrEmployeeUpdate']);
  assert.equal(seen[1].payload.changes.PreferredLanguage, 'vi-VN');
  assert.equal(seen[1].payload.confirmToken, 'lang-tok');
  assert.equal(seen[1].payload.reason.code, 'CORRECTION');
  assert.equal(Object.prototype.hasOwnProperty.call(seen[1].payload, 'expectedRowVersion'), true);
});

test('create sends the master fields and shows the one-time PIN from google.script.run', async () => {
  const seen = [];
  const runner = {
    withSuccessHandler: function (fn) { this._ok = fn; return this; },
    withFailureHandler: function () { return this; },
    api: function (action, payload) {
      seen.push({ action: action, payload: payload });
      if (action === 'hrEmployeeValidate') {
        this._ok({
          ok: true,
          writesPerformed: 0,
          mode: 'LIVE',
          confirmToken: 'create-tok',
          rowVersion: '',
          diff: [{ field: '姓名', label: { ZH: '姓名', VI: 'Họ tên', TH: 'ชื่อ', EN: 'Name' }, before: '', after: '王小明' }],
          fields: [{ field: '簽核權限', editable: true, needsReason: true, confirm: true, readOnlyReason: '' }]
        });
        return;
      }
      this._ok({
        ok: true,
        employeeId: 'B11513',
        writesPerformed: 2,
        credential: {
          created: true,
          state: 'TEMP_PIN_REQUIRED',
          tempPin: PIN,
          tempPinEventId: 'TPIN-9F2C41A7B3D0',
          expiresAt: '2026-11-26T05:20:00.000Z',
          expiresDays: 7,
          deliveryStatus: 'HR_ONE_TIME_DISPLAY',
          displayOnce: true
        }
      });
    }
  };
  const ctx = load();
  ctx.google = { script: { run: runner } };
  ctx.sessionToken = 'sess';
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({
    mode: 'LIVE',
    screen: 'add',
    punchConfirmed: true,
    form: filledForm()
  });
  const created = await page.submitCreate();
  assert.equal(created.ok, true);
  assert.equal(seen[0].action, 'hrEmployeeValidate');
  assert.equal(seen[1].action, 'hrEmployeeCreate');
  assert.equal(seen[1].payload.sessionToken, 'sess');
  assert.equal(seen[1].payload.employeeId, 'B11513');
  assert.equal(seen[1].payload.confirmToken, 'create-tok');
  assert.equal(seen[1].payload.reason.code, 'NEW_HIRE');
  assert.equal(seen[1].payload.changes['姓名'], '王小明');
  assert.equal(seen[1].payload.changes.PreferredLanguage, 'zh-TW');
  assert.equal(seen[1].payload.changes.tempPin, undefined);
  assert.equal(seen[1].payload.changes.PINHash, undefined);
  assert.equal(seen[1].payload.changes['在職狀態'], undefined);
  assert.equal(seen[1].payload.changes['HR確認'], undefined);
  assert.equal(page.pinValue(), PIN);
  const html = page.renderCurrent();
  assert.match(html, /4 8 2 9 1 3/);
  assert.match(html, /已抄寫/);
  assert.match(html, /2026-11-26 13:20/);
  assert.match(html, /臨時 PIN（只顯示一次）/);
  assert.equal((html.match(/class="ee-primary"/g) || []).length, 1);
  assert.doesNotMatch(html, /TEMP_PIN_REQUIRED|複製|clipboard|HR_ONE_TIME_DISPLAY/);
  assert.equal(JSON.stringify(page.snapshot()).indexOf(PIN), -1);
  assert.match(source, /google\.script\.run/);
  assert.match(source, /\.api\(action, payload \|\| \{\}\)/);
});

test('已抄寫 acknowledges delivery, then the PIN is gone', async () => {
  const page = ui();
  const calls = [];
  page.reset({ mode: 'LIVE', screen: 'add', punchConfirmed: true, form: filledForm() });
  await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name) {
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'create-tok', mode: 'LIVE', diff: [] };
      return {
        ok: true,
        employeeId: 'B11513',
        writesPerformed: 2,
        credential: {
          tempPin: PIN,
          tempPinEventId: 'TPIN-9F2C41A7B3D0',
          expiresAt: '2026-11-26T05:20:00.000Z',
          displayOnce: true
        }
      };
    }
  });
  assert.match(page.renderCurrent(), new RegExp(PIN.split('').join(' ')));
  const result = await page.confirmWritten({
    sessionToken: 'sess',
    call: async function (name, payload) {
      calls.push({ name: name, payload: payload });
      return { ok: true };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(result.cleared, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, 'hrAcknowledgeTemporaryPinDelivery');
  assert.equal(calls[0].payload.employeeId, 'B11513');
  assert.equal(calls[0].payload.tempPinEventId, 'TPIN-9F2C41A7B3D0');
  assert.equal(calls[0].payload.sessionToken, 'sess');
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].payload, 'tempPin'), false);
  assert.equal(JSON.stringify(calls[0].payload).indexOf(PIN), -1);
  assert.equal(page.pinValue(), '');
  const after = page.renderCurrent();
  assert.doesNotMatch(after, new RegExp(PIN));
  assert.doesNotMatch(after, /4 8 2 9 1 3/);
  assert.equal(page.snapshot().screen === 'pin', false);
});

test('a failed acknowledgement still clears the PIN and never shows it again', async () => {
  const page = ui();
  page.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-9F2C41A7B3D0' });
  page.reset({
    mode: 'LIVE',
    screen: 'pin',
    employeeId: 'B11513',
    created: { name: '王小明', employeeId: 'B11513', hireDate: '2026-12-01', punch: '31511' }
  });
  page.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-9F2C41A7B3D0' });
  const leaked = new Error('transport ' + PIN);
  const calls = [];
  const result = await page.confirmWritten({
    sessionToken: 'sess',
    call: async function (name, payload) {
      calls.push({ name: name, payload: payload });
      throw leaked;
    }
  });
  assert.equal(result.ok, false);
  assert.equal(result.cleared, true);
  assert.equal(page.pinValue(), '');
  const html = page.renderCurrent();
  assert.match(html, /已關閉。這筆記錄沒有更新，請到帳號管理確認，或稍後再試。/);
  assert.match(html, /再試一次/);
  assert.doesNotMatch(html, new RegExp(PIN));
  assert.doesNotMatch(html, /4 8 2 9 1 3/);
  assert.doesNotMatch(html, /transport|TPIN-|SCHEMA|FEATURE_OFF/);
  const again = await page.confirmWritten({
    sessionToken: 'sess',
    call: async function (name, payload) {
      calls.push({ name: name, payload: payload });
      return { ok: false, code: 'SYSTEM_BUSY', message: PIN };
    }
  });
  assert.equal(again.ok, false);
  assert.equal(page.pinValue(), '');
  assert.doesNotMatch(page.renderCurrent(), new RegExp(PIN));
  assert.equal(calls[1].payload.employeeId, 'B11513');
  assert.equal(JSON.stringify(calls[1].payload).indexOf(PIN), -1);
  assert.equal(page.snapshot().screen, 'ack-hint');
});

test('leaving the PIN screen uses an in-app dialog and does not call confirm or alert', () => {
  const page = ui();
  page.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-1' });
  const guard = page.requestClosePin();
  assert.equal(guard.blocked, true);
  const html = page.renderCurrent();
  assert.match(html, /role="dialog"/);
  assert.match(html, /PIN 關閉後無法再查看，確定已抄寫嗎？/);
  assert.match(html, /回去抄寫/);
  assert.match(html, /我已抄寫，關閉/);
  assert.match(html, /data-ee-action="written-close"/);
  assert.doesNotMatch(source, /(?<![.\w])confirm\s*\(/);
  assert.doesNotMatch(source, /(?<![.\w])alert\s*\(/);
  assert.doesNotMatch(html, /複製/);
  assert.equal(page.pinValue(), PIN);
});

test('the PIN is not written to storage or the console', async () => {
  assert.doesNotMatch(source, /localStorage|sessionStorage|document\.cookie|indexedDB/);
  assert.doesNotMatch(source, /console\.(log|info|debug|warn|error)/);
  assert.doesNotMatch(source, /clipboard|execCommand|writeText/);
  const writes = [];
  const storage = {
    setItem: function (key, value) { writes.push(['set', key, value]); },
    getItem: function () { return null; },
    removeItem: function (key) { writes.push(['remove', key]); }
  };
  const ctx = load({
    localStorage: storage,
    sessionStorage: storage
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({ mode: 'LIVE', screen: 'add', punchConfirmed: true, form: filledForm() });
  await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name) {
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'create-tok', mode: 'LIVE' };
      return {
        ok: true,
        employeeId: 'B11513',
        writesPerformed: 2,
        credential: { tempPin: PIN, tempPinEventId: 'TPIN-1', expiresAt: '2026-11-26T05:20:00.000Z', displayOnce: true }
      };
    }
  });
  await page.confirmWritten({
    sessionToken: 'sess',
    call: async function () { return { ok: false, code: 'SYSTEM_BUSY' }; }
  });
  assert.equal(page.pinValue(), '');
  assert.deepEqual(writes, []);
  assert.equal(JSON.stringify(page.snapshot()).indexOf(PIN), -1);
});

test('shadow mode and a replay do not show a PIN', async () => {
  const page = ui();
  page.reset({ mode: 'SHADOW', screen: 'add', punchConfirmed: true, form: filledForm() });
  const shadow = await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'shadow-tok', mode: 'SHADOW', diff: [] };
      assert.equal(payload.changes.tempPin, undefined);
      assert.equal(payload.confirmToken, 'shadow-tok');
      return { ok: true, mode: 'SHADOW', writesPerformed: 0, credential: { wouldCreate: true, tempPin: PIN } };
    }
  });
  assert.equal(shadow.shadow, true);
  assert.equal(page.pinValue(), '');
  assert.match(page.renderCurrent(), /預演完成：未寫入任何資料/);
  assert.doesNotMatch(page.renderCurrent(), new RegExp(PIN));

  page.reset({ mode: 'LIVE', screen: 'add', punchConfirmed: true, form: filledForm() });
  await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name) {
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'replay-tok', mode: 'LIVE' };
      return { ok: true, replayed: true, writesPerformed: 0, credential: { created: true, displayOnce: false, tempPin: null } };
    }
  });
  assert.equal(page.pinValue(), '');
  assert.match(page.renderCurrent(), /PIN 已無法再查看/);
  assert.doesNotMatch(page.renderCurrent(), /ee-pin/);
});

test('ZH, VI, and TH are exposed; EN is prepared and not shown', () => {
  const ctx = load();
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  assert.equal(Array.from(page.exposedLangs).join(','), 'ZH,VI,TH');
  const keys = Object.keys(page.texts.ZH);
  ['VI', 'TH', 'EN'].forEach(function (lang) {
    keys.forEach(function (key) {
      assert.equal(typeof page.texts[lang][key], 'string', lang + '.' + key);
      assert.ok(page.texts[lang][key].length > 0, lang + '.' + key);
    });
    assert.equal(Object.keys(page.texts[lang]).length, keys.length);
  });
  assert.equal(page.texts.VI.employeeManagement, 'Quản lý nhân viên');
  assert.equal(page.texts.TH.employeeManagement, 'จัดการพนักงาน');
  assert.equal(page.texts.VI.punchNumber, 'Mã máy chấm công');
  assert.equal(page.texts.TH.location, 'สถานที่ทำงาน');
  assert.ok(page.draftNativeReview.keys.indexOf('addEmployee') >= 0);
  assert.equal(page.draftNativeReview.keys.indexOf('employeeManagement'), -1);
  assert.equal(Array.from(page.draftNativeReview.langs).join(','), 'VI,TH');
  assert.match(source, /DRAFT_NATIVE_REVIEW/);
  assert.match(page.draftNativeReview.note, /native speaker/);
  ctx.currentLang = 'VI';
  assert.match(page.renderScreen('list', { rows: [], limit: 20 }), /Thêm nhân viên/);
  assert.doesNotMatch(page.renderScreen('list', { rows: [], limit: 20 }), /新增員工/);
  ctx.currentLang = 'EN';
  assert.match(page.renderScreen('list', { rows: [], limit: 20 }), /新增員工/);
  assert.doesNotMatch(page.renderScreen('list', { rows: [], limit: 20 }), /Add employee/);
  ctx.currentLang = 'TH';
  assert.match(page.renderScreen('list', { rows: [], limit: 20 }), /เพิ่มพนักงาน/);
});

test('create defaults do not wipe typed values and hire-date warnings stay human', () => {
  const page = ui();
  const typed = page.suggestDefaults({ '姓名': '阮氏清梅', '人員類別': '廠務', '工作地點': '新店廠', '部門': '已填部門' });
  assert.equal(typed['姓名'], '阮氏清梅');
  assert.equal(typed['部門'], '已填部門');
  assert.equal(typed['簽核路由群組'] || '', '');
  assert.equal(typed['組織設定確認'], '待確認');
  assert.equal(typed['簽核權限'], 'NONE');
  assert.equal(page.pinExpiresBeforeHire('2026-12-20', 7, '2026-11-19'), true);
  assert.equal(page.pinExpiresBeforeHire('2026-11-20', 7, '2026-11-19'), false);
  const html = page.renderScreen('add', {
    mode: 'LIVE',
    form: typed,
    punchConfirmed: false,
    today: '2026-11-19',
    tempPinDays: 7,
    rows: []
  });
  assert.match(html, /到職日當天不計遲到、缺卡/);
  assert.match(html, /新增後會產生一組臨時 PIN/);
  assert.match(html, /新增後為在職，身分確認為待確認/);
  assert.doesNotMatch(html, /待報到/);
  assert.match(html, /aria-pressed="false"/);
  const changes = page.createChanges(Object.assign({}, typed, { PINHash: 'nope', tempPin: PIN, '例外備註': 'secret note' }));
  assert.equal(changes.PINHash, undefined);
  assert.equal(changes.tempPin, undefined);
  assert.equal(changes['例外備註'], undefined);
  assert.equal(changes['姓名'], '阮氏清梅');
});

test('add form splits basic and collapsed advanced, and detail separates label from value', () => {
  const page = ui();
  const html = page.renderScreen('add', {
    mode: 'LIVE',
    form: page.suggestDefaults({ '姓名': '阮氏清梅很長的姓名不會被切掉', '人員類別': '廠務', '到職日': '2026-12-01', '部門': '創新法人部門名稱很長' }),
    rows: [],
    today: '2026-11-19'
  });
  assert.match(html, /基本/);
  assert.match(html, /進階/);
  assert.match(html, /data-ee-field="姓名"/);
  assert.match(html, /data-ee-field="到職日"/);
  assert.match(html, /data-ee-field="直屬主管ID"/);
  assert.match(html, /data-ee-field="工作地點"/);
  assert.match(html, /data-ee-field="正式班別"/);
  assert.match(html, /data-ee-field="出勤管理類型"/);
  assert.match(html, /data-ee-field="代理人指定方式"/);
  assert.match(html, /還差：/);
  assert.match(html, /檢視變更/);
  assert.doesNotMatch(html, /data-ee-punch-confirm/);
  assert.doesNotMatch(html, /data-ee-action="review"[^>]*>確認新增/);
  assert.match(html, /<textarea class="ee-grow"[^>]*data-ee-field="姓名"/);
  assert.match(html, /<textarea class="ee-grow"[^>]*data-ee-field="部門"/);
  assert.doesNotMatch(html, /data-ee-field="特休制度"/);
  const open = page.renderScreen('add', {
    mode: 'LIVE',
    advancedOpen: true,
    form: page.suggestDefaults({}),
    rows: []
  });
  assert.match(open, /data-ee-field="正式班別"/);
  const detail = page.renderScreen('detail', {
    employeeId: 'B11520',
    fields: {
      '姓名': '新人',
      'V2員工ID': 'B11520',
      '在職狀態': '在職',
      '到職日': '2026-11-16',
      'HR確認': '待確認',
      '部門': '廠務部'
    },
    audit: [{
      field: 'LINE綁定狀態',
      before: false,
      after: 'LINE false',
      reason: 'NEW_EMPLOYEE',
      action: 'NEW_EMPLOYEE'
    }, {
      field: '部門',
      before: '廠務部',
      after: '管理部',
      reason: 'REORG'
    }, {
      field: '帳號',
      before: '',
      after: 'CREDENTIAL_INSERT_FAILED',
      reason: 'CREDENTIAL_INSERT_FAILED'
    }, {
      field: '原因',
      before: '',
      after: 'NEW_HIRE',
      reason: 'NEW_HIRE'
    }],
    rows: []
  });
  assert.match(detail, /class="ee-label"/);
  assert.match(detail, /class="ee-value"/);
  assert.match(detail, /HR確認/);
  assert.match(detail, /待確認/);
  assert.match(detail, /ee-status/);
  assert.match(detail, /否/);
  assert.match(detail, /新增員工/);
  assert.match(detail, /組織調整/);
  assert.match(detail, /帳號建立未完成/);
  assert.doesNotMatch(detail, /NEW_EMPLOYEE|NEW_HIRE|CREDENTIAL_INSERT_FAILED|REORG|LINE false/);
});

function taipeiToday() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function taipeiDaysAgo(days) {
  const today = taipeiToday();
  const parts = today.split('-');
  const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

test('search chips use real row fields and drop filters the rows do not carry', () => {
  const page = ui();
  const today = taipeiToday();
  const real = [
    { employeeId: 'A09700', name: '甲一', company: 'ABIS', location: '新店廠', department: '廠務部', employmentStatus: '在職', personType: '廠務' },
    { employeeId: 'B11520', name: '新人', company: 'ABIS', location: '新店廠', department: '廠務部', employmentStatus: '在職', personType: '廠務', hireDate: taipeiDaysAgo(3) }
  ];
  const plain = page.renderScreen('list', { rows: real.slice(0, 1), chip: 'manager', limit: 20 });
  assert.doesNotMatch(plain, /新進人員|主管/);
  assert.match(plain, /甲一/);
  const withHire = page.renderScreen('list', { rows: real, chip: 'new', limit: 20, today: today });
  assert.match(withHire, /新進人員/);
  assert.match(withHire, /新人/);
  assert.doesNotMatch(withHire, />主管</);
  const managers = page.renderScreen('list', {
    rows: [
      { employeeId: 'A09700', name: '主管甲', isManager: 'Y', employmentStatus: '在職' },
      { employeeId: 'B09905', name: '員工乙', isManager: 'N', employmentStatus: '在職' }
    ],
    chip: 'manager',
    limit: 20
  });
  assert.match(managers, /主管/);
  assert.match(managers, /主管甲/);
  assert.doesNotMatch(managers, /員工乙/);
});

test('typing enables the review button without waiting for a host redraw', () => {
  const root = { innerHTML: '' };
  const ctx = load({
    document: {
      readyState: 'complete',
      __eeBound: true,
      addEventListener: function () {},
      getElementById: function () { return { textContent: '' }; },
      createElement: function () { return {}; },
      querySelector: function (sel) { return sel === '[data-ee-root]' ? root : null; },
      head: { appendChild: function () {} },
      activeElement: null
    }
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'edit',
    operation: 'UPDATE',
    actorId: 'A00001',
    employeeId: 'B11401',
    baseline: { '部門': '廠務部', '姓名': '王小明' },
    form: { '部門': '廠務部', '姓名': '王小明' }
  });
  page.renderCurrent();
  const before = page.renderScreen('edit', {
    actorId: 'A00001',
    employeeId: 'B11401',
    form: { '部門': '廠務部', '姓名': '王小明' },
    baseline: { '部門': '廠務部', '姓名': '王小明' },
    rows: []
  });
  assert.match(before, /data-ee-action="review"[^>]*disabled/);
  ctx.document.querySelector = function (sel) {
    if (sel === '[data-ee-root]') return root;
    return null;
  };
  page.onInput({
    target: {
      value: '業務部',
      tagName: 'INPUT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '部門' : null; }
    }
  });
  assert.match(root.innerHTML || page.renderCurrent(), /data-ee-action="review"/);
  assert.doesNotMatch(page.renderCurrent(), /data-ee-action="review"[^>]*disabled/);
});

test('opening add clears the previous employee, and an unchanged hire date drops hire warnings', async () => {
  const page = ui();
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'detail',
    employeeId: 'B11401',
    errorKey: 'required',
    fieldCatalog: [{ field: 'V2員工ID', editable: false }],
    form: { 'V2員工ID': 'B11401', '姓名': '舊人' },
    baseline: { 'V2員工ID': 'B11401', '姓名': '舊人' }
  });
  await page.handleAction('add', {}, {});
  assert.equal(page.snapshot().employeeId, '');
  const html = page.renderCurrent();
  assert.match(html, /新增員工/);
  assert.doesNotMatch(html, /data-ee-field="V2員工ID"[^>]*disabled/);
  assert.doesNotMatch(html, /舊人/);

  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'edit',
    operation: 'UPDATE',
    actorId: 'A00001',
    employeeId: 'B11401',
    rowVersion: 'v1',
    baseline: { '部門': '廠務部', '到職日': '2026-11-01', '姓名': '王小明' },
    form: { '部門': '業務部', '到職日': '2026-11-01', '姓名': '王小明' },
    reason: { code: 'REORG', note: '' }
  });
  await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        mode: 'LIVE',
        confirmToken: 'tok',
        diff: [{ field: '部門', before: '廠務部', after: '業務部' }],
        warnings: [
          { code: 'HIRE_DATE_BEFORE_TODAY' },
          { code: 'HIRE_DATE_AFFECTS_ATTENDANCE' }
        ],
        requires: { hrConfirmStep: false }
      };
    }
  });
  const diff = page.renderCurrent();
  assert.match(diff, /業務部/);
  assert.doesNotMatch(diff, /到職日早於今天/);
  assert.doesNotMatch(diff, /已經算過的出勤不會自動重算/);
  assert.doesNotMatch(diff, /role="dialog"/);
  assert.doesNotMatch(diff, /data-ee-impact/);
});

test('the diff page submits directly and still sends the confirm token', async () => {
  const page = ui();
  page.reset({
    mode: 'LIVE',
    screen: 'diff',
    operation: 'UPDATE',
    actorId: 'A00001',
    employeeId: 'B11401',
    rowVersion: 'version-1',
    baseline: { '部門': '廠務部', '到職日': '2026-11-09' },
    form: { '部門': '業務部', '到職日': '2026-11-10' },
    reason: { code: 'CORRECTION', note: '' },
    requires: { hrConfirmStep: true }
  });
  const preview = page.renderCurrent();
  assert.match(preview, /data-ee-action="save"/);
  assert.doesNotMatch(preview, /data-ee-action="save"[^>]*disabled/);
  assert.doesNotMatch(preview, /role="dialog"/);
  assert.match(preview, /此員工已有出勤、特休或薪資資料/);
  const seen = [];
  const saved = await page.submitUpdate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      seen.push({ name: name, payload: payload });
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'diff-tok', mode: 'LIVE', diff: [] };
      return { ok: true, rowVersion: 'version-2' };
    }
  });
  assert.equal(saved.ok, true);
  assert.equal(seen[1].payload.confirmToken, 'diff-tok');
  assert.equal(seen[1].payload.hrConfirmedImpact, true);
  assert.equal(seen[1].payload.reason.code, 'CORRECTION');
  assert.match(page.renderCurrent(), /已儲存/);
});

test('manager, shift, and edit transport errors use specific wording', () => {
  const page = ui();
  assert.equal(page.publicError({ ok: false, code: 'MANAGER_NOT_FOUND' }), '找不到這位主管，或主管目前不是在職');
  assert.equal(page.publicError({ ok: false, code: 'MANAGER_SELF' }), '主管不可為本人');
  assert.equal(page.publicError({ ok: false, code: 'MANAGER_CYCLE' }), '主管設定會互相循環，請改選別人');
  assert.equal(page.publicError({ ok: false, code: 'SHIFT_INVALID' }), '正式班別須為有效且已確認的班別');
  assert.match(page.publicError({ ok: false, code: 'PUNCH_SUGGESTION_CHANGED' }), /建議打卡號已變更/);
  assert.doesNotMatch(page.publicError({ ok: false, code: 'MANAGER_NOT_FOUND' }), /這是必填欄位|MANAGER_NOT_FOUND/);
  page.reset({
    mode: 'LIVE',
    screen: 'diff',
    operation: 'UPDATE',
    employeeId: 'B11401',
    baseline: { '部門': '廠務部' },
    form: { '部門': '業務部' },
    reason: { code: 'CORRECTION', note: '' },
    rowVersion: 'v1'
  });
  return page.submitUpdate({
    sessionToken: 'sess',
    call: async function () { throw new Error('transport'); }
  }).then(function () {
    const html = page.renderCurrent();
    assert.match(html, /結果不明。請重新載入這位員工後再試/);
    assert.doesNotMatch(html, /若已建立但沒看到 PIN/);
  });
});

test('detail reads work, workflow, and organization confirmation from the backend shape', async () => {
  const page = ui();
  page.reset({ active: true, mode: 'LIVE', screen: 'list' });
  const result = await page.handleAction('open', { id: 'B11520' }, {
    sessionToken: 'sess',
    call: async function (name) {
      if (name === 'hrEmployeeDetail') {
        return {
          ok: true,
          employee: {
            employeeId: 'B11520',
            name: '新人',
            employment: { employmentStatus: '在職', hireDate: '2026-11-16', department: '廠務部' },
            work: { location: '新店廠', personType: '廠務', shiftConfirmed: '待確認', formalShift: '日班' },
            organization: { organizationConfirmed: '待確認', manager1: 'A09700', isManager: 'N' },
            workflow: { hrConfirm: '待確認' },
            system: { lineBound: false, credentialState: 'TEMP_PIN_REQUIRED' }
          }
        };
      }
      if (name === 'hrEmployeeAuditList') return { ok: true, rows: [] };
      if (name === 'hrEmployeeValidate') return { ok: true, mode: 'LIVE', fields: [], rowVersion: 'rv' };
      return { ok: true };
    }
  });
  assert.equal(result.ok, true);
  const html = page.renderCurrent();
  assert.match(html, /新店廠/);
  assert.match(html, /廠務/);
  assert.match(html, /待確認/);
  assert.match(html, /HR確認/);
  assert.match(html, /否/);
  assert.doesNotMatch(html, /TEMP_PIN_REQUIRED|false/);
});

test('host reads lexical session data and installs only after login', async () => {
  const calls = [];
  let entered = 0;
  const ctx = load({
    document: {
      readyState: 'complete',
      addEventListener: function () {},
      getElementById: function () { return null; },
      createElement: function () { return {}; },
      querySelector: function () { return null; },
      head: { appendChild: function () {} }
    },
    google: {
      script: {
        run: {
          withSuccessHandler: function (fn) { this._ok = fn; return this; },
          withFailureHandler: function () { return this; },
          api: function (action) {
            calls.push(action);
            this._ok({ ok: false, code: 'FEATURE_OFF' });
          }
        }
      }
    },
    enterApp: function () { entered += 1; }
  });
  assert.deepEqual(calls, []);
  ctx.sessionToken = 'sess';
  ctx.homeData = { employee: { id: 'A09701', approvalPermission: 'HR' } };
  ctx.enterApp();
  await new Promise(function (resolve) { setTimeout(resolve, 0); });
  assert.equal(entered, 1);
  assert.deepEqual(calls, ['hrEmployeeValidate']);
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.snapshot().active, false);
});

test('in-app navigation, back, and logout go through the PIN leave guard', async () => {
  let loggedOut = 0;
  let wentHome = 0;
  let backed = 0;
  const pops = [];
  const ctx = load({
    document: {
      readyState: 'complete',
      addEventListener: function () {},
      getElementById: function () { return null; },
      createElement: function () { return {}; },
      querySelector: function () { return null; },
      head: { appendChild: function () {} }
    },
    logout: function () { loggedOut += 1; },
    showHome: function () { wentHome += 1; },
    history: {
      pushState: function () {},
      back: function () { backed += 1; }
    },
    addEventListener: function (name, fn) { if (name === 'popstate') pops.push(fn); }
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-1' });
  ctx.showHome();
  assert.equal(wentHome, 0);
  assert.equal(page.snapshot().leaveGuard, true);
  assert.match(page.renderCurrent(), /role="dialog"/);
  assert.match(page.renderCurrent(), /回去抄寫/);
  await page.handleAction('stay', {}, {});
  assert.equal(page.snapshot().leaveGuard, false);
  assert.equal(page.pinValue(), PIN);
  assert.equal(wentHome, 0);
  ctx.history.back();
  assert.equal(backed, 0);
  assert.equal(page.snapshot().leaveGuard, true);
  await page.handleAction('stay', {}, {});
  if (pops[0]) pops[0]();
  assert.equal(page.snapshot().pinHeld, true);
  assert.equal(page.snapshot().leaveGuard, true);
  await page.handleAction('stay', {}, {});
  ctx.logout();
  assert.equal(loggedOut, 0);
  assert.equal(page.snapshot().pinHeld, true);
  await page.confirmWritten({
    sessionToken: 'sess',
    call: async function () { return { ok: true }; }
  });
  assert.equal(page.snapshot().pinHeld, false);
  assert.equal(page.pinValue(), '');
  assert.equal(loggedOut, 1);
  ctx.logout();
  assert.equal(loggedOut, 2);
  assert.equal(page.snapshot().pinHeld, false);
  assert.equal(page.snapshot().active, false);
  assert.match(source, /typeof homeData !== 'undefined'/);
  assert.match(source, /typeof sessionToken !== 'undefined'/);
  assert.match(source, /typeof currentLang !== 'undefined'/);
  assert.match(source, /typeof accountPanel_ !== 'undefined'/);
});

test('logout restores a fresh install, and the host back button is guarded again', async () => {
  const calls = [];
  let backed = 0;
  const account = { innerHTML: '<div class="ee-pin">482913</div><div class="ee-modal"></div>' };
  const ctx = load({
    document: {
      readyState: 'complete',
      body: { appendChild: function () {} },
      head: { appendChild: function () {} },
      addEventListener: function () {},
      getElementById: function (id) { return id === 'account' ? account : null; },
      createElement: function () { return { id: '', textContent: '', style: {} }; },
      querySelector: function () { return null; },
      querySelectorAll: function () { return []; }
    },
    rc2AccountPanelHtml_: function (panel) { return 'old:' + panel; },
    rc2InnerBack_: function () { backed += 1; },
    logout: function () {
      ctx.rc2AccountPanelHtml_ = function (panel) { return 'restored:' + panel; };
      ctx.rc2InnerBack_ = function () { backed += 1; };
    },
    enterApp: function () {},
    google: {
      script: {
        run: {
          withSuccessHandler: function (fn) { this._ok = fn; return this; },
          withFailureHandler: function () { return this; },
          api: function (action) {
            calls.push(action);
            this._ok({ ok: true, mode: 'LIVE', writesPerformed: 0 });
          }
        }
      }
    }
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ctx.sessionToken = 'sess';
  ctx.homeData = { employee: { id: 'A09701', approvalPermission: 'HR' } };
  ctx.enterApp();
  await new Promise(function (resolve) { setTimeout(resolve, 0); });
  assert.equal(page.snapshot().active, true);
  assert.match(ctx.rc2AccountPanelHtml_('employeeManagement'), /新增員工/);
  page.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-9' });
  ctx.rc2InnerBack_ = function () { backed += 1; };
  ctx.enterApp();
  await new Promise(function (resolve) { setTimeout(resolve, 0); });
  ctx.rc2InnerBack_();
  assert.equal(backed, 0);
  assert.equal(page.snapshot().leaveGuard, true);
  assert.match(page.renderCurrent(), /role="dialog"/);
  await page.handleAction('stay', {}, {});
  ctx.logout();
  assert.equal(page.snapshot().leaveGuard, true);
  assert.equal(backed, 0);
  await page.confirmWritten({
    sessionToken: 'sess',
    call: async function () { return { ok: true }; }
  });
  assert.notEqual(account.innerHTML, '');
  assert.match(account.innerHTML, /ee-pin/);
  assert.equal(page.snapshot().active, false);
  assert.equal(page.snapshot().pinHeld, false);
  ctx.enterApp();
  await new Promise(function (resolve) { setTimeout(resolve, 0); });
  assert.equal(page.snapshot().active, true);
  assert.match(ctx.rc2AccountPanelHtml_('employeeManagement'), /新增員工/);
  assert.ok(calls.length >= 2);
});

test('diff labels are localized, create diff is compact, and hire warnings are not repeated', () => {
  const ctx = load();
  ctx.currentLang = 'VI';
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  const html = page.renderScreen('diff', {
    operation: 'CREATE',
    name: '',
    employeeId: '',
    form: { '姓名': '王小明', 'V2員工ID': 'B11513' },
    changes: { '姓名': '王小明', PreferredLanguage: 'zh-TW', '人員類別': '廠務' },
    diff: [
      { field: 'PreferredLanguage', label: 'PreferredLanguage', before: '', after: 'zh-TW' },
      { field: '人員類別', label: '人員類別', before: '', after: '廠務' },
      { field: '特休制度', label: '特休制度', before: '', after: '' },
      { field: '到職日', label: '到職日', before: '', after: '2026-12-01' }
    ],
    warnings: [page.t('firstDayNote'), page.t('hireRecalcNote')],
    requires: { hrConfirmStep: true },
    reason: { code: 'NEW_HIRE', note: '' },
    rows: []
  });
  assert.match(html, /Ngôn ngữ tài khoản/);
  assert.match(html, /Loại nhân viên/);
  assert.match(html, /Ngày vào làm/);
  assert.doesNotMatch(html, /PreferredLanguage/);
  assert.doesNotMatch(html, />人員類別</);
  assert.doesNotMatch(html, /（）/);
  assert.doesNotMatch(html, /變更前/);
  assert.equal((html.match(/Ngày vào làm không tính đi trễ/g) || []).length, 1);
  assert.match(html, /ee-warn-strong/);
  assert.match(html, /⚠/);
  assert.equal((html.match(/data-ee-action="save"/g) || []).length, 1);
  const detail = page.renderScreen('detail', {
    fields: { '姓名': '新人', 'V2員工ID': 'B11520', '在職狀態': '在職', '組織設定確認': '待確認' },
    audit: [],
    rows: []
  });
  assert.match(detail, /HR確認|Xác nhận nhân sự/);
  assert.match(detail, /Chờ xác nhận|待確認/);
  assert.match(detail, /ee-status-warn/);
  assert.doesNotMatch(html, /không tự tính lại|不會自動重算/);
});

test('textareas grow again after a rerender', () => {
  const box = {
    tagName: 'TEXTAREA',
    style: {},
    scrollHeight: 80,
    className: 'ee-grow'
  };
  const root = { innerHTML: '' };
  const ctx = load({
    document: {
      readyState: 'complete',
      __eeBound: true,
      head: { appendChild: function () {} },
      addEventListener: function () {},
      getElementById: function () { return { textContent: '' }; },
      createElement: function () { return {}; },
      querySelector: function (sel) { return sel === '[data-ee-root]' ? root : null; },
      querySelectorAll: function (sel) { return sel === '.ee-grow' ? [box] : []; }
    }
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({ active: true, mode: 'LIVE', screen: 'edit', form: { '姓名': '阮氏金鳳凰 Nguyễn Thị Kim Phượng' }, baseline: { '姓名': '阮氏金鳳凰 Nguyễn Thị Kim Phượng' } });
  page.rerender();
  assert.equal(box.style.height, '80px');
  box.scrollHeight = 80;
  box.offsetHeight = 52;
  box.clientHeight = 50;
  page.rerender();
  assert.equal(box.style.height, '82px');
});

test('logout keeps the host account containers for HR and non-HR', () => {
  function world() {
    var content = { id: 'accountContent', innerHTML: '<div id="accountPanel">host-panel</div>' };
    var account = { id: 'account', innerHTML: '<div id="accountContent"></div>' };
    var ctx = load({
      document: {
        readyState: 'complete',
        body: { appendChild: function () {} },
        head: { appendChild: function () {} },
        addEventListener: function () {},
        getElementById: function (id) {
          if (id === 'account') return account;
          if (id === 'accountContent') return content;
          return null;
        },
        createElement: function () { return { style: {} }; },
        querySelector: function () { return null; },
        querySelectorAll: function () { return []; }
      },
      logout: function () {}
    });
    return { ctx: ctx, account: account, content: content };
  }
  const employee = world();
  employee.ctx.logout();
  assert.equal(employee.ctx.document.getElementById('accountContent'), employee.content);
  assert.equal(employee.ctx.document.getElementById('account'), employee.account);
  assert.equal(employee.account.innerHTML, '<div id="accountContent"></div>');
  assert.equal(employee.content.innerHTML, '<div id="accountPanel">host-panel</div>');

  const hr = world();
  hr.ctx.ABIS_EMPLOYEE_EDIT.holdPin(PIN, { employeeId: 'B11513', tempPinEventId: 'TPIN-1' });
  hr.ctx.logout();
  assert.equal(hr.ctx.ABIS_EMPLOYEE_EDIT.snapshot().leaveGuard, true);
  return hr.ctx.ABIS_EMPLOYEE_EDIT.confirmWritten({
    sessionToken: 'sess',
    call: async function () { return { ok: true }; }
  }).then(function () {
    assert.equal(hr.ctx.document.getElementById('account'), hr.account);
    assert.equal(hr.ctx.document.getElementById('accountContent'), hr.content);
    assert.equal(hr.account.innerHTML, '<div id="accountContent"></div>');
    assert.equal(hr.content.innerHTML, '');
  });
});

test('screen changes scroll to the top and the missing-field hint follows typing', async () => {
  let top = 507;
  let created = null;
  const hint = { textContent: '', parentNode: null };
  const button = {
    disabled: true,
    parentNode: null,
    setAttribute: function () {},
    removeAttribute: function () { this.disabled = false; }
  };
  const bar = {
    insertBefore: function (node) { node.parentNode = bar; },
    removeChild: function () { hint.textContent = ''; }
  };
  button.parentNode = bar;
  hint.parentNode = bar;
  const ctx = load({
    scrollTo: function (_x, y) { top = y; },
    document: {
      readyState: 'complete',
      head: { appendChild: function () {} },
      addEventListener: function () {},
      getElementById: function () { return null; },
      createElement: function () {
        created = { className: '', textContent: '', setAttribute: function () {}, parentNode: null };
        return created;
      },
      querySelector: function (sel) {
        if (String(sel).indexOf('review') >= 0) return button;
        if (sel === '[data-ee-missing]') return created;
        return null;
      },
      querySelectorAll: function () { return []; }
    }
  });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({ active: true, screen: 'edit', operation: 'UPDATE', form: { '部門': '廠務部' }, baseline: { '部門': '廠務部' } });
  page.rerender();
  top = 507;
  await page.handleAction('add', {}, {});
  page.rerender();
  assert.equal(top, 0);

  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({
      '人員類別': '辦公室',
      '姓名': '王小明',
      '到職日': '2026-12-01',
      '直屬主管ID': 'A09700',
      'V2員工ID': 'A11521'
    })
  });
  page.onInput({
    target: {
      value: '11521',
      tagName: 'INPUT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '打卡號' : null; }
    }
  });
  assert.ok(created);
  assert.doesNotMatch(created.textContent, /打卡號/);
  assert.match(created.textContent, /部門/);
});

test('category defaults follow the backend lists and only replace system-filled fields', () => {
  const fresh = ui();
  const external = fresh.suggestDefaults({ '人員類別': '外部顧問' });
  assert.equal(external['出勤管理類型'], 'EXTERNAL');
  assert.equal(external['免打卡'], 'Y');
  assert.equal(external['簽核路由群組'], 'DEFAULT');
  assert.equal(external['代理人指定方式'], 'SUPERVISOR_ASSIGN');
  assert.equal(external['正式班別'] || '', '');
  const shown = fresh.renderScreen('add', { form: external, rows: [] });
  assert.match(shown, /data-ee-field="免打卡"/);
  assert.match(source, /FACTORY_XINDIAN/);

  const ctx = load({ SHIFT_RULES: ['夜班', '日班'] });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({ active: true, screen: 'add', operation: 'CREATE', form: {} });
  page.onInput({
    target: {
      value: '辦公室',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '人員類別' : null; }
    }
  });
  page.onInput({
    target: {
      value: '彰濱廠',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '工作地點' : null; }
    }
  });
  page.onInput({
    target: {
      value: '廠務',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '人員類別' : null; }
    }
  });
  const html = page.renderCurrent();
  assert.match(html, /value="彰濱廠" selected/);
  assert.doesNotMatch(html, /value="FACTORY" selected/);
  assert.doesNotMatch(html, /<option value="FACTORY"/);
  assert.match(html, /簽核路由群組需由 HR 選擇/);
  assert.match(html, /value="夜班"/);
  assert.doesNotMatch(html, /value="日班" selected|value="日班">/);
  page.onInput({
    target: {
      value: '外部顧問',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '人員類別' : null; }
    }
  });
  const externalHtml = page.renderCurrent();
  assert.match(externalHtml, /value="EXTERNAL" selected/);
  assert.match(externalHtml, /value="彰濱廠" selected/);
  const officeOnly = ui();
  officeOnly.reset({ active: true, screen: 'add', operation: 'CREATE', form: {} });
  officeOnly.onInput({
    target: {
      value: '辦公室',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '人員類別' : null; }
    }
  });
  officeOnly.onInput({
    target: {
      value: '外部顧問',
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? '人員類別' : null; }
    }
  });
  const cleared = officeOnly.renderCurrent();
  assert.doesNotMatch(cleared, /value="辦公室" selected/);
  assert.match(cleared, /value="EXTERNAL" selected/);
  assert.match(cleared, /value="Y" selected/);
});

test('punch suggestion is not written for an external consultant or punch-exempt person', async () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({
      '人員類別': '外部顧問',
      '姓名': '顧問',
      'V2員工ID': 'C11501',
      '到職日': '2026-12-01',
      '部門': '顧問',
      '工作地點': '辦公室',
      '正式班別': '日班'
    })
  });
  await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function () {
      return { ok: true, mode: 'LIVE', confirmToken: 'tok', punch: { suggestion: '11538' }, diff: [], writesPerformed: 0 };
    }
  });
  assert.doesNotMatch(page.renderCurrent(), /value="11538"|11538/);
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({
      '人員類別': '廠務',
      '姓名': '王小明',
      'V2員工ID': 'B11521',
      '到職日': '2026-12-01',
      '部門': '廠務部',
      '直屬主管ID': 'A09700',
      '免打卡': 'Y',
      '出勤管理類型': 'EXEMPT'
    })
  });
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return { ok: true, employeeId: 'B11521', punch: { suggestion: '11521' } };
    }
  });
  assert.doesNotMatch(page.renderCurrent(), /value="11521"/);
});

function fieldInput(page, field, value) {
  page.onInput({
    target: {
      value: value,
      tagName: 'SELECT',
      getAttribute: function (name) { return name === 'data-ee-field' ? field : null; }
    }
  });
}

const SITE_ROUTES = [
  { code: 'DEFAULT', label: '預設', site: '', legacy: false },
  { code: 'FACTORY_CHANGBIN', label: '彰濱廠', site: '彰濱', legacy: false },
  { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店', legacy: false },
  { code: 'FACTORY', label: 'FACTORY', site: '', legacy: true }
];

const SITE_SHIFTS = [
  { code: 'OFFICE_DAY', label: '辦公室日班', categories: ['辦公室'], sites: ['辦公室'], defaults: [{ category: '辦公室', site: '辦公室' }] },
  { code: 'FACTORY_XINDIAN_DAY', label: '新店日班', categories: ['廠務'], sites: ['新店廠'], defaults: [{ category: '廠務', site: '新店廠' }] },
  { code: 'FACTORY_DAY', label: '廠務日班', categories: ['廠務'], sites: ['彰濱廠'], defaults: [{ category: '廠務', site: '彰濱廠' }] },
  { code: 'FACTORY_CHANGBIN_EARLY', label: '彰濱早班', categories: ['廠務'], sites: ['彰濱廠'], defaults: [] }
];

test('routing group dropdown follows the catalog and keeps an unchanged legacy value', async () => {
  const ctx = load({ rc2AccountPanelHtml_: function () { return ''; } });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  assert.equal(await page.install({
    permission: 'HR',
    call: async function () {
      return {
        ok: true,
        mode: 'LIVE',
        fields: [
          { field: '簽核路由群組', options: SITE_ROUTES },
          { field: '正式班別', options: SITE_SHIFTS }
        ]
      };
    }
  }), true);
  await page.handleAction('add', {}, {});
  fieldInput(page, '人員類別', '廠務');
  let html = page.renderCurrent();
  assert.match(html, /<select id="ee-簽核路由群組"/);
  assert.match(html, /value="FACTORY_XINDIAN" selected/);
  assert.match(html, />新店廠</);
  assert.doesNotMatch(html, /<option value="FACTORY"/);
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_CHANGBIN" selected/);
  assert.match(html, /value="彰濱廠" selected/);
  fieldInput(page, '簽核路由群組', 'DEFAULT');
  fieldInput(page, '工作地點', '新店廠');
  html = page.renderCurrent();
  assert.match(html, /value="DEFAULT" selected/);
  assert.match(html, /value="新店廠" selected/);
  assert.doesNotMatch(html, /value="FACTORY_XINDIAN" selected/);

  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    routingGroups: SITE_ROUTES,
    employeeId: 'B11401',
    baseline: { '簽核路由群組': 'FACTORY', '人員類別': '廠務', '工作地點': '新店廠', '部門': '廠務部' },
    form: { '簽核路由群組': 'FACTORY', '人員類別': '廠務', '工作地點': '新店廠', '部門': '廠務部' }
  });
  html = page.renderCurrent();
  assert.match(html, /<option value="FACTORY" selected>廠務路線（舊值，請 HR 改為對應廠區）<\/option>/);
  const changes = page.buildChanges(
    { '簽核路由群組': 'FACTORY', '部門': '廠務部' },
    { '簽核路由群組': 'FACTORY', '部門': '品保部' },
    { mode: 'UPDATE', employeeId: 'B11401', actorId: 'A00001' }
  );
  assert.equal(changes['簽核路由群組'], undefined);
  assert.equal(changes['部門'], '品保部');
  const errors = page.validateClient(
    { '簽核路由群組': 'FACTORY', '部門': '品保部' },
    'UPDATE',
    { baseline: { '簽核路由群組': 'FACTORY', '部門': '廠務部' }, employeeId: 'B11401', actorId: 'A00001' }
  );
  assert.equal(errors.some(function (item) { return item.field === '簽核路由群組'; }), false);
});

test('shift dropdown filters by category and site and keeps a stored value', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    routingGroups: SITE_ROUTES,
    form: {}
  });
  fieldInput(page, '人員類別', '廠務');
  let html = page.renderCurrent();
  assert.match(html, /<select id="ee-正式班別"/);
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  assert.match(html, /新店廠務白班/);
  assert.doesNotMatch(html, /value="OFFICE_DAY"|彰濱廠務早班|彰濱早班/);
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_DAY" selected/);
  assert.doesNotMatch(html, /未指定（由生管排班）/);
  assert.doesNotMatch(html, /新店廠務白班|新店日班/);
  fieldInput(page, '正式班別', 'FACTORY_XINDIAN_DAY');
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);

  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    employeeId: 'B11401',
    baseline: { '正式班別': '日班', '人員類別': '廠務', '工作地點': '新店廠' },
    form: { '正式班別': '日班', '人員類別': '廠務', '工作地點': '新店廠' }
  });
  html = page.renderCurrent();
  assert.match(html, /value="日班" selected/);
  assert.match(html, /ee-shift-current/);
  assert.match(html, /目前值，不在建議清單/);
  assert.doesNotMatch(html, /日班（目前值，不在建議清單）/);
  assert.match(html, /value="FACTORY_XINDIAN_DAY"/);
  assert.equal(page.buildChanges(
    { '正式班別': '日班' },
    { '正式班別': '日班' },
    { mode: 'UPDATE', employeeId: 'B11401', actorId: 'A00001' }
  )['正式班別'], undefined);

  const empty = load({ SHIFT_RULES: ['夜班'] }).ABIS_EMPLOYEE_EDIT;
  empty.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: [],
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(empty, '人員類別', '廠務');
  html = empty.renderCurrent();
  assert.doesNotMatch(html, /id="ee-正式班別"/);
  assert.doesNotMatch(html, /請手動輸入|請先建立班別/);
  assert.doesNotMatch(html, /value="夜班"/);
  assert.equal(empty.validateClient(empty.suggestDefaults({
    'V2員工ID': 'B11501',
    '姓名': '王小明',
    '人員類別': '廠務',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '直屬主管ID': 'A00001',
    '工作地點': '新店廠',
    '簽核路由群組': 'DEFAULT',
    '打卡號': '11501'
  }), 'CREATE', {}).some(function (item) { return item.field === '正式班別'; }), false);
});

test('suggest-id punch payload prefills, skips exempt people, and respects manual and frozen', async () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({
      '人員類別': '廠務',
      '姓名': '王小明',
      '到職日': '2026-12-01',
      '部門': '廠務部',
      '直屬主管ID': 'A09700'
    })
  });
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11501',
          punch: { suggestion: '11501', reason: 'DEFAULT_ID_DIGITS', requiresManual: false, frozen: false, attempts: ['11501'] }
        }
      };
    }
  });
  assert.match(page.renderCurrent(), /value="11501"/);
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11501',
          punch: { suggestion: '11502', reason: 'DEFAULT_ID_DIGITS', requiresManual: false, frozen: false, attempts: ['11502'] }
        }
      };
    }
  });
  assert.match(page.renderCurrent(), /value="11502"/);
  fieldInput(page, '打卡號', '31511');
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11501',
          punch: { suggestion: '11503', reason: 'DEFAULT_ID_DIGITS', requiresManual: false, frozen: false, attempts: ['11503'] }
        }
      };
    }
  });
  assert.match(page.renderCurrent(), /value="31511"/);
  assert.doesNotMatch(page.renderCurrent(), /value="11503"/);

  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({ '人員類別': '廠務', '姓名': '王小明', '到職日': '2026-12-01' })
  });
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11509',
          punch: { suggestion: null, reason: 'FIRST_DIGIT_EXHAUSTED', requiresManual: true, frozen: false, attempts: [] }
        }
      };
    }
  });
  let manual = page.renderCurrent();
  assert.doesNotMatch(manual, /value="11509"/);
  assert.match(manual, /請手動輸入尚未使用的打卡號/);

  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({ '人員類別': '外部顧問', '姓名': '顧問', '到職日': '2026-12-01' })
  });
  await page.handleAction('letter', { value: 'C' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'C11501',
          punch: { suggestion: null, reason: 'PUNCH_NOT_REQUIRED', requiresManual: false, frozen: false, attempts: [] }
        }
      };
    }
  });
  const exempt = page.renderCurrent();
  assert.match(exempt, /value="C11501"/);
  assert.doesNotMatch(exempt, /value="11501"|請手動輸入尚未使用的打卡號/);

  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    form: page.suggestDefaults({
      '人員類別': '廠務',
      '姓名': '王小明',
      '到職日': '2026-12-01',
      '打卡號': '31511'
    })
  });
  fieldInput(page, '打卡號', '31511');
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11501',
          punch: { suggestion: '99999', reason: 'DEFAULT_ID_DIGITS', requiresManual: false, frozen: true, attempts: ['99999'] }
        }
      };
    }
  });
  const frozen = page.renderCurrent();
  assert.match(frozen, /value="31511"/);
  assert.doesNotMatch(frozen, /value="99999"/);
});

test('collapsed system defaults show a one-line summary', () => {
  const page = ui();
  const html = page.renderScreen('diff', {
    operation: 'CREATE',
    name: '王小明',
    employeeId: 'B11521',
    systemFilled: { '簽核路由群組': true, '出勤管理類型': true, '工作地點': true, '免打卡': true },
    diff: [
      { field: '姓名', before: '', after: '王小明' },
      { field: '簽核路由群組', before: '', after: 'FACTORY' },
      { field: '出勤管理類型', before: '', after: 'NORMAL' },
      { field: '工作地點', before: '', after: '新店廠' },
      { field: '免打卡', before: '', after: 'N' }
    ],
    reason: { code: 'NEW_HIRE', note: '' },
    rows: []
  });
  assert.match(html, /<details class="ee-card ee-defaults"><summary><span class="ee-defaults-title">系統預設<\/span><span class="ee-defaults-line">廠務路線（舊值，請 HR 改為對應廠區）・新店廠・一般出勤・否<\/span><\/summary>/);
  assert.doesNotMatch(html, /<details[^>]*\sopen/);
  const css = page.styles();
  assert.match(css, /\.ee-defaults-line\{[^}]*flex:1 1 0[^}]*min-width:0[^}]*overflow:hidden[^}]*white-space:nowrap[^}]*text-overflow:ellipsis/);
  assert.match(css, /\.ee-defaults\{[^}]*contain:inline-size/);
  assert.match(css, /@media \(max-width:360px\)/);
});

function completeCreateForm(page, over) {
  const form = page.suggestDefaults(Object.assign({
    '人員類別': '廠務',
    '姓名': '王小明',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '直屬主管ID': 'A00001',
    '工作地點': '新店廠',
    'V2員工ID': 'B11501',
    '正式班別': '日班',
    '簽核路由群組': 'DEFAULT',
    scheduleAliases: '別名甲'
  }, over || {}));
  delete form['打卡號'];
  return form;
}

async function prefillPunch(page, punch) {
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: true,
        data: {
          employeeId: 'B11501',
          punch: punch || { suggestion: '11501', reason: 'DEFAULT_ID_DIGITS', requiresManual: false, frozen: false }
        }
      };
    }
  });
}

test('a system-filled punch stays filled through create review and submit', async () => {
  const ctx = load({ SHIFT_RULES: ['日班'] });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'add',
    operation: 'CREATE',
    form: completeCreateForm(page)
  });
  await prefillPunch(page);
  assert.match(page.renderCurrent(), /id="ee-打卡號"[^>]*value="11501"/);
  const seen = [];
  const review = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      seen.push({ name: name, punch: payload.changes && payload.changes['打卡號'] });
      return {
        ok: true,
        mode: 'LIVE',
        confirmToken: 'tok',
        punch: {},
        diff: [{ field: '姓名', before: '', after: '王小明' }],
        writesPerformed: 0
      };
    }
  });
  assert.equal(review.ok, true);
  assert.equal(seen[0].punch, '11501');
  const diff = page.renderCurrent();
  assert.match(diff, /確認新增/);
  assert.match(diff, /11501/);
  assert.doesNotMatch(diff, /這是必填欄位/);
  const save = await page.handleAction('save', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      seen.push({ name: name, punch: payload.changes && payload.changes['打卡號'] });
      if (name === 'hrEmployeeValidate') {
        return { ok: true, mode: 'LIVE', confirmToken: 'tok', punch: { suggestion: null }, diff: [] };
      }
      return {
        ok: true,
        employeeId: 'B11501',
        credential: { tempPin: PIN, displayOnce: true, tempPinEventId: 'TPIN-9F2C41A7B3D0', expiresAt: '2026-12-08T00:00:00.000Z' }
      };
    }
  });
  assert.equal(save.ok, true);
  assert.equal(seen[1].punch, '11501');
  assert.equal(seen[2].punch, '11501');
  assert.equal(page.snapshot().errorKey, '');
});

test('changing category or punch exemption clears a system-filled punch on the form and diff', async () => {
  const ctx = load({ SHIFT_RULES: ['日班'] });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '姓名', '王小明');
  fieldInput(page, '到職日', '2026-12-01');
  fieldInput(page, '部門', '廠務部');
  fieldInput(page, '直屬主管ID', 'A00001');
  fieldInput(page, '簽核路由群組', 'DEFAULT');
  await prefillPunch(page);
  fieldInput(page, '人員類別', '外部顧問');
  let html = page.renderCurrent();
  assert.doesNotMatch(html, /id="ee-打卡號"[^>]*value="11501"/);
  const review = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      assert.equal(payload.changes['打卡號'], undefined);
      return { ok: true, mode: 'LIVE', confirmToken: 'tok', diff: [], writesPerformed: 0 };
    }
  });
  if (review.ok) assert.doesNotMatch(page.renderCurrent(), /11501/);

  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', advancedOpen: true, form: {} });
  fieldInput(page, '人員類別', '廠務');
  await prefillPunch(page);
  fieldInput(page, '免打卡', 'Y');
  html = page.renderCurrent();
  assert.doesNotMatch(html, /id="ee-打卡號"[^>]*value="11501"/);

  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '廠務');
  await prefillPunch(page);
  fieldInput(page, '打卡號', '31511');
  fieldInput(page, '人員類別', '外部顧問');
  html = page.renderCurrent();
  assert.match(html, /id="ee-打卡號"[^>]*value="31511"/);

  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '外部顧問');
  await page.handleAction('letter', { value: 'C' }, {
    sessionToken: 'sess',
    call: async function () {
      return { ok: true, data: { employeeId: 'C11501', punch: { suggestion: '11501', requiresManual: false, frozen: false } } };
    }
  });
  fieldInput(page, '人員類別', '廠務');
  html = page.renderCurrent();
  assert.match(html, /id="ee-打卡號"[^>]*value="11501"/);
});

test('create diff summary does not overflow a 360px or 390px card', () => {
  const page = ui();
  const css = page.styles();
  assert.match(css, /\.ee-defaults-line\{[^}]*flex:1 1 0[^}]*min-width:0[^}]*overflow:hidden[^}]*text-overflow:ellipsis/);
  assert.match(css, /\.ee-defaults\{[^}]*max-width:100%[^}]*min-width:0[^}]*overflow:hidden[^}]*contain:inline-size/);
  assert.match(css, /\.ee-defaults > summary\{[^}]*min-width:0[^}]*max-width:100%[^}]*overflow:hidden/);
  assert.match(css, /@media \(max-width:390px\)/);
  assert.match(css, /@media \(max-width:360px\)/);
  assert.match(css, /overflow-x:hidden/);
  const html = page.renderScreen('diff', {
    operation: 'CREATE',
    name: 'Nguyễn Thị Minh Châu',
    employeeId: 'B11521',
    systemFilled: { '簽核路由群組': true, '正式班別': true, '打卡號': true, '工作地點': true, '出勤管理類型': true },
    diff: [
      { field: '姓名', before: '', after: 'Nguyễn Thị Minh Châu' },
      { field: '簽核路由群組', before: '', after: 'DEFAULT' },
      { field: '正式班別', before: '', after: 'Ca ngày Tân Điếm rất dài' },
      { field: '打卡號', before: '', after: '11521' },
      { field: '工作地點', before: '', after: '新店廠' },
      { field: '出勤管理類型', before: '', after: 'NORMAL' }
    ],
    reason: { code: 'NEW_HIRE', note: '' },
    rows: []
  });
  assert.match(html, /ee-defaults-line/);
  assert.match(html, /Ca ngày Tân Điếm rất dài/);
});

test('ID_DUPLICATE on create keeps the punch number and does not ask for manual entry', async () => {
  const ctx = load({ SHIFT_RULES: ['日班'] });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'add',
    operation: 'CREATE',
    form: completeCreateForm(page)
  });
  await prefillPunch(page);
  const review = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function () {
      return {
        ok: false,
        code: 'ID_DUPLICATE',
        mode: 'LIVE',
        punch: { suggestion: null, requiresManual: true },
        errors: [{ field: 'V2員工ID', code: 'ID_DUPLICATE' }]
      };
    }
  });
  assert.equal(review.ok, false);
  const html = page.renderCurrent();
  assert.match(html, /id="ee-打卡號"[^>]*value="11501"/);
  assert.match(html, /此員工編號已有人使用/);
  assert.doesNotMatch(html, /請手動輸入尚未使用的打卡號/);
});

test('fallback routing hides FACTORY for new hires and matches exact site names', async () => {
  const page = ui();
  page.reset({ active: true, screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '廠務');
  let html = page.renderCurrent();
  assert.doesNotMatch(html, /<option value="FACTORY"/);
  assert.match(html, /<option value="DEFAULT"/);
  assert.match(html, /<option value="OFFICE"/);
  assert.match(html, /簽核路由群組需由 HR 選擇/);

  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    employeeId: 'B11401',
    baseline: { '簽核路由群組': 'FACTORY', '人員類別': '廠務', '工作地點': '新店廠' },
    form: { '簽核路由群組': 'FACTORY', '人員類別': '廠務', '工作地點': '新店廠' }
  });
  html = page.renderCurrent();
  assert.match(html, /<option value="FACTORY" selected>/);

  const ctx = load({ rc2AccountPanelHtml_: function () { return ''; } });
  const catalog = ctx.ABIS_EMPLOYEE_EDIT;
  const exactRoutes = [
    { code: 'DEFAULT', label: '預設', site: '', legacy: false },
    { code: 'OFFICE', label: '辦公室', site: '辦公室', legacy: false },
    { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店廠', legacy: false },
    { code: 'FACTORY_CHANGBIN', label: '彰濱廠', site: '彰濱廠', legacy: false },
    { code: 'FACTORY', label: 'FACTORY', site: '', legacy: true }
  ];
  assert.equal(await catalog.install({
    permission: 'HR',
    call: async function () {
      return { ok: true, mode: 'LIVE', routingGroups: exactRoutes, fields: [] };
    }
  }), true);
  await catalog.handleAction('add', {}, {});
  fieldInput(catalog, '人員類別', '辦公室');
  html = catalog.renderCurrent();
  assert.match(html, /value="OFFICE" selected/);
  fieldInput(catalog, '人員類別', '廠務');
  html = catalog.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN" selected/);
  fieldInput(catalog, '工作地點', '彰濱廠');
  html = catalog.renderCurrent();
  assert.match(html, /value="FACTORY_CHANGBIN" selected/);
  assert.doesNotMatch(html, /<option value="FACTORY"/);

  const missingOffice = ui();
  missingOffice.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    routingGroups: [
      { code: 'DEFAULT', label: '預設', site: '', legacy: false },
      { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店廠', legacy: false }
    ],
    form: {}
  });
  fieldInput(missingOffice, '人員類別', '辦公室');
  html = missingOffice.renderCurrent();
  assert.doesNotMatch(html, /value="OFFICE" selected/);
  assert.match(html, /簽核路由群組需由 HR 選擇/);
});

test('blank formal shift is optional and shown as unspecified', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    form: page.suggestDefaults({ '人員類別': '廠務', '工作地點': '新店廠' })
  });
  let html = page.renderCurrent();
  assert.match(html, /<select id="ee-正式班別"/);
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  assert.doesNotMatch(html, /未指定（由生管排班）/);
  const changes = page.createChanges({ '正式班別': '', '班別確認': '已確認', '姓名': '王小明' });
  assert.equal(changes['正式班別'], undefined);
  assert.equal(changes['班別確認'], '待確認');

  const diff = page.renderScreen('diff', {
    operation: 'CREATE',
    changes: { '姓名': '王小明', '班別確認': '待確認' },
    diff: [{ field: '姓名', before: '', after: '王小明' }],
    reason: { code: 'NEW_HIRE', note: '' },
    rows: []
  });
  assert.match(diff, /正式班別/);
  assert.match(diff, /未指定（由生管排班）/);

  const detail = page.renderScreen('detail', {
    employeeId: 'B11520',
    fields: { '姓名': '王小明', '正式班別': '', '班別確認': '待確認' }
  });
  assert.match(detail, /未指定（由生管排班）/);

  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: [],
    shiftsLoaded: true,
    employeeId: 'B11401',
    baseline: { '正式班別': '日班', '部門': '廠務部' },
    form: { '正式班別': '日班', '部門': '廠務部' },
    reason: { code: 'CORRECTION', note: '' }
  });
  html = page.renderCurrent();
  assert.match(html, /日班/);
  assert.equal(page.buildChanges(
    { '正式班別': '日班', '部門': '廠務部' },
    { '正式班別': '日班', '部門': '廠務部' },
    { mode: 'UPDATE', employeeId: 'B11401', actorId: 'A00001' }
  )['正式班別'], undefined);
  fieldInput(page, '正式班別', '');
  const cleared = page.buildChanges(
    { '正式班別': '日班' },
    { '正式班別': '' },
    { mode: 'UPDATE', employeeId: 'B11401', actorId: 'A00001' }
  );
  assert.equal(cleared['正式班別'], '');
  const editDiff = page.renderScreen('diff', {
    operation: 'UPDATE',
    baseline: { '正式班別': '日班' },
    changes: { '正式班別': '' },
    diff: [{ field: '正式班別', before: '日班', after: '' }],
    reason: { code: 'CORRECTION', note: '' },
    rows: []
  });
  assert.match(editDiff, /未指定（由生管排班）/);
  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    employeeId: 'B11401',
    baseline: { '正式班別': 'FACTORY_XINDIAN_DAY', '人員類別': '廠務', '工作地點': '新店廠' },
    form: { '正式班別': 'FACTORY_XINDIAN_DAY', '人員類別': '廠務', '工作地點': '新店廠' }
  });
  html = page.renderCurrent();
  assert.match(html, /未指定（由生管排班）/);
});

test('new hires default to the site day shift and consultants stay blank', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(page, '人員類別', '辦公室');
  let html = page.renderCurrent();
  assert.match(html, /value="OFFICE_DAY" selected/);
  assert.doesNotMatch(html, /未指定（由生管排班）/);
  fieldInput(page, '人員類別', '廠務');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_DAY" selected/);
  fieldInput(page, '正式班別', 'FACTORY_CHANGBIN_EARLY');
  fieldInput(page, '工作地點', '新店廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_CHANGBIN_EARLY" selected/);
  fieldInput(page, '人員類別', '外部顧問');
  html = page.renderCurrent();
  assert.doesNotMatch(html, /value="FACTORY_XINDIAN_DAY" selected|value="OFFICE_DAY" selected|value="FACTORY_DAY" selected/);
  assert.equal(page.suggestDefaults({ '人員類別': '外部顧問', '工作地點': '新店廠' })['正式班別'] || '', '');

  const noDefault = ui();
  noDefault.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: [{ code: 'FACTORY_XINDIAN_DAY', label: '新店日班', categories: ['廠務'], sites: ['新店廠'], defaults: [] }],
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(noDefault, '人員類別', '廠務');
  html = noDefault.renderCurrent();
  assert.match(html, /id="ee-正式班別"/);
  assert.match(html, /新店廠務白班/);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), /FACTORY_XINDIAN_DAY/);
  assert.equal(noDefault.validateClient(noDefault.suggestDefaults({
    'V2員工ID': 'B11501',
    '姓名': '王小明',
    '人員類別': '廠務',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '直屬主管ID': 'A00001',
    '工作地點': '新店廠',
    '簽核路由群組': 'DEFAULT',
    '打卡號': '11501'
  }), 'CREATE', {}).some(function (item) { return item.field === '正式班別'; }), false);
  assert.equal(noDefault.createChanges({ '正式班別': 'FACTORY_XINDIAN_DAY', '班別確認': '待確認' })['班別確認'], '待確認');
});

test('clearing punch for an exempt person also removes the suggested punch hint', async () => {
  const page = ui();
  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '廠務');
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return { ok: true, data: { employeeId: 'B11501', punch: { suggestion: '11501', requiresManual: false, frozen: false } } };
    }
  });
  assert.match(page.renderCurrent(), /建議打卡號 11501/);
  fieldInput(page, '人員類別', '外部顧問');
  let html = page.renderCurrent();
  assert.doesNotMatch(html, /建議打卡號/);
  assert.doesNotMatch(html, /id="ee-打卡號"[^>]*value="11501"/);

  page.reset({ active: true, mode: 'LIVE', screen: 'add', operation: 'CREATE', advancedOpen: true, form: {} });
  fieldInput(page, '人員類別', '廠務');
  await page.handleAction('letter', { value: 'B' }, {
    sessionToken: 'sess',
    call: async function () {
      return { ok: true, data: { employeeId: 'B11501', punch: { suggestion: '11501', requiresManual: false, frozen: false } } };
    }
  });
  fieldInput(page, '免打卡', 'Y');
  html = page.renderCurrent();
  assert.doesNotMatch(html, /建議打卡號/);
});

test('routing and shift labels follow backend language labels then the code map', async () => {
  const ctx = load({ rc2AccountPanelHtml_: function () { return ''; } });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  assert.equal(await page.install({
    permission: 'HR',
    call: async function () {
      return {
        ok: true,
        mode: 'LIVE',
        routingGroups: [
          { code: 'DEFAULT', label: '預設路線', site: '', legacy: false, labels: { zh: '預設路線', vi: 'Tuyến mặc định VI', th: 'เส้นทางเริ่มต้น TH' } },
          { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店廠', legacy: false },
          { code: 'OFFICE', label: '辦公室', site: '辦公室', legacy: false }
        ],
        shifts: [
          { code: 'FACTORY_XINDIAN_DAY', label: '新店日班', categories: ['廠務'], sites: ['新店廠'], defaults: [{ category: '廠務', site: '新店廠' }], labels: { zh: '新店日班', vi: 'Ca ngày Tân Điếm VI', th: 'กะกลางวันซินเตี้ยน TH' } },
          { code: 'OFFICE_DAY', label: '辦公室日班', categories: ['辦公室'], sites: ['辦公室'], defaults: [{ category: '辦公室', site: '辦公室' }] }
        ]
      };
    }
  }), true);
  await page.handleAction('add', {}, {});
  fieldInput(page, '人員類別', '廠務');
  ctx.currentLang = 'VI';
  let html = page.renderCurrent();
  assert.match(html, /Tuyến mặc định VI/);
  assert.match(html, /Ca ngày nhà máy Tân Điếm/);
  assert.doesNotMatch(html.replace(/<[^>]+>/g, ' '), /FACTORY_XINDIAN_DAY/);
  ctx.currentLang = 'TH';
  html = page.renderCurrent();
  assert.match(html, /เส้นทางเริ่มต้น TH/);
  assert.match(html, /กะกลางวันโรงงานซินเตี้ยน/);
  fieldInput(page, '人員類別', '辦公室');
  html = page.renderCurrent();
  assert.match(html, /กะกลางวันสำนักงาน/);
  ctx.currentLang = 'ZH';
});

test('system day shift is sent as SYSTEM_DEFAULT and shown with a system tag', async () => {
  const page = ui();
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    punchConfirmed: true,
    reason: { code: 'NEW_HIRE', note: '' },
    form: {}
  });
  const form = page.suggestDefaults({
    idLetter: 'B',
    'V2員工ID': 'B11513',
    '姓名': '王小明',
    '人員類別': '廠務',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '直屬主管ID': 'A00001',
    '簽核路由群組': 'DEFAULT',
    '打卡號': '31511',
    scheduleAliases: '別名甲'
  });
  page.setForm(form);
  let html = page.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  assert.match(html, /ee-tag">系統預設/);
  const changes = page.createChanges(form);
  assert.equal(changes['正式班別'], 'FACTORY_XINDIAN_DAY');
  assert.equal(changes['班別確認'], undefined);

  const seen = [];
  await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      seen.push({ name: name, payload: payload });
      if (name === 'hrEmployeeValidate') {
        return {
          ok: true,
          confirmToken: 'create-tok',
          mode: 'LIVE',
          warnings: [{ code: 'SHIFT_SYSTEM_DEFAULT' }],
          diff: [
            { field: '正式班別', before: '', after: 'FACTORY_XINDIAN_DAY' },
            { field: '班別確認', before: '', after: '已確認' }
          ]
        };
      }
      return { ok: true, employeeId: 'B11513', writesPerformed: 0, mode: 'SHADOW' };
    }
  });
  assert.equal(seen[0].payload.shiftSource, 'SYSTEM_DEFAULT');
  assert.equal(seen[0].payload.changes['班別確認'], undefined);
  assert.equal(seen[1].payload.shiftSource, 'SYSTEM_DEFAULT');
  html = page.renderScreen('diff', {
    operation: 'CREATE',
    form: form,
    changes: changes,
    warnings: ['正式班別採系統預設日班，之後可由生產排班調整'],
    diff: [
      { field: '正式班別', before: '', after: 'FACTORY_XINDIAN_DAY' },
      { field: '班別確認', before: '', after: '已確認' }
    ],
    reason: { code: 'NEW_HIRE', note: '' }
  });
  assert.match(html, /ee-tag">系統預設/);
  assert.match(html, /已確認（系統預設）/);
  assert.match(html, /class="ee-hint">正式班別採系統預設日班/);
  assert.doesNotMatch(html, /class="ee-warn">正式班別採系統預設日班/);

  fieldInput(page, '正式班別', 'FACTORY_DAY');
  const picked = [];
  page.reset({
    active: true,
    mode: 'LIVE',
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    punchConfirmed: true,
    reason: { code: 'NEW_HIRE', note: '' },
    form: Object.assign({}, form, { '正式班別': 'FACTORY_DAY', '工作地點': '彰濱廠' })
  });
  await page.submitCreate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      picked.push({ name: name, payload: payload });
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'create-tok', mode: 'SHADOW', diff: [] };
      return { ok: true, employeeId: 'B11513', writesPerformed: 0, mode: 'SHADOW' };
    }
  });
  assert.equal(picked[0].payload.shiftSource, 'HR');

  const detail = page.renderScreen('detail', {
    employeeId: 'B11520',
    fields: { '姓名': '王小明', '正式班別': 'FACTORY_XINDIAN_DAY', '班別確認': '已確認' },
    audit: [{ action: 'EMPLOYEE_CREATE', field: '正式班別', after: 'FACTORY_XINDIAN_DAY', reason: 'SHIFT_SYSTEM_DEFAULT' }]
  });
  assert.match(detail, /ee-tag">系統預設/);
});

test('audit reasons split concatenated codes in zh, vi, and th', () => {
  const page = ui();
  const row = { field: '正式班別', before: '', after: 'FACTORY_XINDIAN_DAY', reason: 'NEW_HIRE SHIFT_SYSTEM_DEFAULT' };
  const ctx = load({ currentLang: 'ZH' });
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(row).reason, '新增員工 系統預設白班');
  ctx.currentLang = 'VI';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(row).reason, 'Thêm nhân viên Ca ngày mặc định của hệ thống');
  ctx.currentLang = 'TH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(row).reason, 'เพิ่มพนักงาน กะกลางวันเริ่มต้นของระบบ');
  ctx.currentLang = 'ZH';
  const mixed = ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'NEW_HIRE UNKNOWN_SHIFT_CODE' });
  assert.equal(mixed.reason, '新增員工 其他異動');
  ctx.currentLang = 'VI';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'UNKNOWN_SHIFT_CODE' }).reason, 'Thay đổi khác');
  ctx.currentLang = 'TH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'UNKNOWN_SHIFT_CODE' }).reason, 'การเปลี่ยนแปลงอื่น');
  ctx.currentLang = 'ZH';
  const detail = page.renderScreen('detail', {
    employeeId: 'B11520',
    fields: { '姓名': '王小明', '正式班別': 'FACTORY_XINDIAN_DAY' },
    audit: [row]
  });
  assert.match(detail, /新增員工 系統預設白班/);
  assert.doesNotMatch(detail, /NEW_HIRE SHIFT_SYSTEM_DEFAULT/);

  const freeKnown = { field: '正式班別', reason: '新進建檔 SHIFT_SYSTEM_DEFAULT' };
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(freeKnown).reason, '新進建檔 系統預設白班');
  ctx.currentLang = 'VI';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(freeKnown).reason, '新進建檔 Ca ngày mặc định của hệ thống');
  ctx.currentLang = 'TH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(freeKnown).reason, '新進建檔 กะกลางวันเริ่มต้นของระบบ');
  ctx.currentLang = 'ZH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: '新進 建檔' }).reason, '新進 建檔');
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: '新進建檔 UNKNOWN_SHIFT_CODE' }).reason, '新進建檔 其他異動');
  ctx.currentLang = 'VI';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: '新進建檔 UNKNOWN_SHIFT_CODE' }).reason, '新進建檔 Thay đổi khác');
  ctx.currentLang = 'TH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: '新進建檔 UNKNOWN_SHIFT_CODE' }).reason, '新進建檔 การเปลี่ยนแปลงอื่น');
  ctx.currentLang = 'ZH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'NEW_HIRE SHIFT_SYSTEM_DEFAULT REORG' }).reason, '新增員工 系統預設白班 組織調整');
  const freeDetail = page.renderScreen('detail', {
    employeeId: 'B11520',
    fields: { '姓名': '王小明', '正式班別': 'FACTORY_XINDIAN_DAY' },
    audit: [freeKnown]
  });
  assert.match(freeDetail, /新進建檔 系統預設白班/);
  assert.doesNotMatch(freeDetail, /SHIFT_SYSTEM_DEFAULT/);

  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: '請 HR 確認 OK' }).reason, '請 HR 確認 OK');
    assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'HR OK' }).reason, 'HR OK');
  });
  ctx.currentLang = 'ZH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'UNKNOWN_SHIFT_CODE' }).reason, '其他異動');
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow({ field: '正式班別', reason: 'NEW_HIRE' }).reason, '新增員工');
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.auditRow(freeKnown).reason, '新進建檔 系統預設白班');
});

test('mismatched category and site still show the shift list', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(page, '人員類別', '辦公室');
  fieldInput(page, '工作地點', '新店廠');
  let html = page.renderCurrent();
  assert.match(html, /id="ee-正式班別"/);
  assert.match(html, /value="OFFICE_DAY" selected/);
  assert.match(html, /ee-tag/);
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="OFFICE_DAY" selected/);
  assert.match(html, /ee-tag/);
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '辦公室');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_DAY" selected/);
  assert.match(html, /ee-tag/);
  fieldInput(page, '人員類別', '辦公室');
  fieldInput(page, '工作地點', '辦公室');
  html = page.renderCurrent();
  assert.match(html, /value="OFFICE_DAY" selected/);
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '新店廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  fieldInput(page, '工作地點', '彰濱廠');
  html = page.renderCurrent();
  assert.match(html, /value="FACTORY_DAY" selected/);
  fieldInput(page, '人員類別', '外部顧問');
  html = page.renderCurrent();
  assert.doesNotMatch(html, /id="ee-正式班別"/);
  assert.equal(page.createChanges({ '人員類別': '辦公室', '工作地點': '新店廠', '正式班別': 'OFFICE_DAY' })['正式班別'], 'OFFICE_DAY');
});

test('shift dropdown follows category and site on create and edit', () => {
  const shifts = SITE_SHIFTS.concat([
    { code: 'OFFICE_FLEX_HALF', label: 'OFFICE_FLEX_HALF', categories: ['辦公室'], sites: ['辦公室'], defaults: [] },
    { code: 'FACTORY_NIGHT_2000_0400', label: 'FACTORY_NIGHT_2000_0400', categories: ['廠務'], sites: ['新店廠'], defaults: [] },
    { code: 'FACTORY_GRAVE', label: 'FACTORY_GRAVE', categories: ['廠務'], sites: ['彰濱廠'], defaults: [] }
  ]);
  const combos = [
    ['辦公室', '辦公室', 'OFFICE_DAY', ['OFFICE_DAY', 'OFFICE_FLEX_HALF'], ['FACTORY_DAY', 'FACTORY_XINDIAN_DAY', 'FACTORY_GRAVE']],
    ['辦公室', '新店廠', 'OFFICE_DAY', ['OFFICE_DAY', 'OFFICE_FLEX_HALF'], ['FACTORY_XINDIAN_DAY', 'FACTORY_NIGHT_2000_0400']],
    ['辦公室', '彰濱廠', 'OFFICE_DAY', ['OFFICE_DAY'], ['FACTORY_DAY', 'FACTORY_GRAVE']],
    ['廠務', '辦公室', 'FACTORY_DAY', ['FACTORY_DAY', 'FACTORY_XINDIAN_DAY', 'FACTORY_CHANGBIN_EARLY', 'FACTORY_NIGHT_2000_0400', 'FACTORY_GRAVE'], ['OFFICE_DAY']],
    ['廠務', '新店廠', 'FACTORY_XINDIAN_DAY', ['FACTORY_XINDIAN_DAY', 'FACTORY_NIGHT_2000_0400'], ['FACTORY_DAY', 'OFFICE_DAY', 'FACTORY_GRAVE']],
    ['廠務', '彰濱廠', 'FACTORY_DAY', ['FACTORY_DAY', 'FACTORY_CHANGBIN_EARLY', 'FACTORY_GRAVE'], ['FACTORY_XINDIAN_DAY', 'OFFICE_DAY']],
    ['廠務', '', 'FACTORY_DAY', ['FACTORY_DAY', 'FACTORY_XINDIAN_DAY'], ['OFFICE_DAY']]
  ];
  combos.forEach(function (combo) {
    const page = ui();
    page.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: shifts, shiftsLoaded: true, form: {} });
    const form = page.suggestDefaults({ '人員類別': combo[0], '工作地點': combo[1] });
    form['工作地點'] = combo[1];
    if (!combo[1]) form['正式班別'] = combo[2];
    page.setForm(form);
    const html = page.renderCurrent();
    assert.match(html, new RegExp('value="' + combo[2] + '" selected'));
    combo[3].forEach(function (code) { assert.match(html, new RegExp('value="' + code + '"')); });
    combo[4].forEach(function (code) { assert.doesNotMatch(html, new RegExp('value="' + code + '"')); });
    const first = html.match(/<select id="ee-正式班別"[^>]*>([\s\S]*?)<\/select>/);
    assert.ok(first);
    assert.match(first[1], new RegExp('value="' + combo[2] + '"'));
    assert.equal(page.createChanges({ '人員類別': combo[0], '工作地點': combo[1], '正式班別': combo[2] })['正式班別'], combo[2]);
  });
  ['辦公室', '新店廠', '彰濱廠'].forEach(function (site) {
    const page = ui();
    page.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: shifts, shiftsLoaded: true, form: { '人員類別': '外部顧問', '工作地點': site } });
    assert.doesNotMatch(page.renderCurrent(), /id="ee-正式班別"/);
  });
  const edit = ui();
  edit.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: shifts,
    shiftsLoaded: true,
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_DAY' },
    form: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_DAY' }
  });
  let html = edit.renderCurrent();
  assert.match(html, /value="FACTORY_DAY" selected/);
  assert.match(html, /ee-shift-full">彰濱廠務白班</);
  assert.match(html, /ee-shift-current/);
  assert.match(html, /目前值，不在建議清單/);
  assert.doesNotMatch(html, /彰濱廠務白班（目前值，不在建議清單）/);
  assert.equal(edit.buildChanges(
    { '正式班別': 'FACTORY_DAY' },
    { '正式班別': 'FACTORY_DAY' },
    { mode: 'UPDATE', employeeId: 'B11401', actorId: 'A00001' }
  )['正式班別'], undefined);
  const empty = ui();
  empty.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: [{ code: 'OFFICE_DAY', label: '辦公室日班', categories: ['辦公室'], sites: ['辦公室'], defaults: [] }], shiftsLoaded: true, form: { '人員類別': '廠務', '工作地點': '新店廠' } });
  assert.doesNotMatch(empty.renderCurrent(), /id="ee-正式班別"/);
  assert.equal(empty.validateClient({ '人員類別': '廠務', '工作地點': '新店廠', '正式班別': '' }, 'CREATE', {}).some(function (item) { return item.field === '正式班別'; }), false);
});

test('shift names stay localized and never show raw codes', () => {
  const codes = ['OFFICE_DAY', 'FACTORY_DAY', 'FACTORY_XINDIAN_DAY', 'FACTORY_CHANGBIN_EARLY', 'FACTORY_CHANGBIN_EARLY_0800_1600', 'FACTORY_CHANGBIN_MID_1600_0000', 'FACTORY_CHANGBIN_NIGHT_0000_0800', 'FACTORY_GRAVE', 'FACTORY_NIGHT_2000_0400', 'FACTORY_NIGHT_2030_0830', 'FACTORY_REST', 'FACTORY_CUSTOM', 'OFFICE_FLEX_HALF', 'HOURLY_FLEX'];
  const zh = {
    OFFICE_DAY: '辦公室白班',
    FACTORY_DAY: '彰濱廠務白班',
    FACTORY_XINDIAN_DAY: '新店廠務白班',
    FACTORY_CHANGBIN_EARLY: '彰濱廠務早班',
    FACTORY_CHANGBIN_EARLY_0800_1600: '彰濱廠務早班（08:00–16:00）',
    FACTORY_CHANGBIN_MID_1600_0000: '彰濱廠務中班（16:00–00:00）',
    FACTORY_CHANGBIN_NIGHT_0000_0800: '彰濱廠務夜班（00:00–08:00）',
    FACTORY_GRAVE: '彰濱廠務大夜班',
    FACTORY_NIGHT_2000_0400: '新店廠務夜班（20:00–04:00）',
    FACTORY_NIGHT_2030_0830: '新店廠務夜班（20:30–08:30）',
    FACTORY_REST: '廠務排休',
    FACTORY_CUSTOM: '廠務自訂班',
    OFFICE_FLEX_HALF: '辦公室彈性半日',
    HOURLY_FLEX: '彈性工時'
  };
  const ctx = load({ currentLang: 'ZH' });
  codes.forEach(function (code) {
    assert.equal(ctx.ABIS_EMPLOYEE_EDIT.human(code), zh[code]);
  });
  ctx.currentLang = 'VI';
  codes.forEach(function (code) {
    const shown = ctx.ABIS_EMPLOYEE_EDIT.human(code);
    assert.ok(shown && shown !== code);
    assert.doesNotMatch(shown, /OFFICE_|FACTORY_|HOURLY_/);
  });
  ctx.currentLang = 'TH';
  codes.forEach(function (code) {
    const shown = ctx.ABIS_EMPLOYEE_EDIT.human(code);
    assert.ok(shown && shown !== code);
    assert.doesNotMatch(shown, /OFFICE_|FACTORY_|HOURLY_/);
  });
  assert.match(ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_GRAVE'), /กะดึก/);
  assert.doesNotMatch(ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_GRAVE'), /กะกลางคืน/);
  assert.match(ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_NIGHT_2030_0830'), /กะกลางคืน/);
  assert.doesNotMatch(ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_NIGHT_2030_0830'), /กะดึก/);
  assert.notEqual(ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_GRAVE'), ctx.ABIS_EMPLOYEE_EDIT.human('FACTORY_CHANGBIN_NIGHT_0000_0800'));
  ctx.currentLang = 'ZH';
  assert.equal(ctx.ABIS_EMPLOYEE_EDIT.human('OFFICE_DAY'), '辦公室白班');
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    page.reset({
      active: true,
      screen: 'add',
      operation: 'CREATE',
      shifts: SITE_SHIFTS,
      shiftsLoaded: true,
      form: page.suggestDefaults({ '人員類別': '廠務', '工作地點': '新店廠' })
    });
    const visible = page.renderCurrent().replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(visible, /OFFICE_DAY|FACTORY_DAY|FACTORY_XINDIAN_DAY|FACTORY_CHANGBIN/);
    const diff = page.renderScreen('diff', {
      operation: 'CREATE',
      form: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_XINDIAN_DAY' },
      changes: { '正式班別': 'FACTORY_XINDIAN_DAY' },
      diff: [{ field: '正式班別', before: '', after: 'FACTORY_XINDIAN_DAY' }],
      reason: { code: 'NEW_HIRE', note: '' }
    }).replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(diff, /FACTORY_XINDIAN_DAY/);
    const detail = page.renderScreen('detail', {
      fields: { '姓名': '王小明', '正式班別': 'FACTORY_DAY' }
    }).replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(detail, /FACTORY_DAY/);
  });
  ctx.currentLang = 'ZH';
});



test('changing the shift removes the system default tag immediately', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    form: {}
  });
  const form = page.suggestDefaults({ '人員類別': '廠務', '工作地點': '彰濱廠' });
  page.setForm(form);
  assert.match(page.renderCurrent(), /ee-tag/);
  let removed = false;
  const tag = { parentNode: { removeChild: function () { removed = true; } } };
  page.onInput({
    target: {
      value: 'FACTORY_CHANGBIN_EARLY',
      tagName: 'SELECT',
      parentNode: { querySelector: function () { return tag; } },
      getAttribute: function (name) { return name === 'data-ee-field' ? '正式班別' : null; }
    }
  });
  assert.equal(removed, true);
  assert.equal(page.createChanges(Object.assign({}, form, { '正式班別': 'FACTORY_CHANGBIN_EARLY' }))['正式班別'], 'FACTORY_CHANGBIN_EARLY');
});

test('unknown shift codes use the same other-shift name everywhere', () => {
  const labels = { ZH: '其他班別', VI: 'Ca khác', TH: 'กะอื่น' };
  const configured = { ZH: '已設定', VI: 'Đã thiết lập', TH: 'ตั้งค่าแล้ว' };
  const ctx = load({ currentLang: 'ZH' });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    assert.match(page.renderScreen('detail', { fields: { '姓名': '王小明', '正式班別': 'LEGACY_NIGHT_X' } }), new RegExp(labels[lang]));
    const detail = page.renderScreen('detail', {
      fields: { '姓名': '王小明', '正式班別': 'LEGACY_NIGHT_X' },
      audit: [{ field: '正式班別', before: 'LEGACY_NIGHT_X', after: 'LEGACY_NIGHT_X', reason: '更正' }]
    });
    assert.match(detail, new RegExp(labels[lang]));
    assert.doesNotMatch(detail, new RegExp(configured[lang]));
    assert.doesNotMatch(detail.replace(/<[^>]+>/g, ' '), /LEGACY_NIGHT_X/);
    const audit = page.auditRow({ field: '正式班別', before: 'LEGACY_NIGHT_X', after: 'OFFICE_DAY' });
    assert.equal(audit.before, labels[lang]);
    assert.notEqual(audit.after, 'OFFICE_DAY');
    page.reset({
      active: true,
      screen: 'edit',
      operation: 'UPDATE',
      shifts: [],
      shiftsLoaded: true,
      employeeId: 'B11401',
      baseline: { '正式班別': 'LEGACY_NIGHT_X', '人員類別': '廠務', '工作地點': '新店廠' },
      form: { '正式班別': 'LEGACY_NIGHT_X', '人員類別': '廠務', '工作地點': '新店廠' }
    });
    const html = page.renderCurrent();
    assert.match(html, new RegExp(labels[lang]));
    assert.doesNotMatch(html, new RegExp(configured[lang]));
    assert.match(html, /ee-shift-full/);
    page.reset({
      active: true,
      screen: 'edit',
      operation: 'UPDATE',
      shifts: SITE_SHIFTS,
      shiftsLoaded: true,
      baseline: { '正式班別': 'LEGACY_NIGHT_X', '人員類別': '廠務', '工作地點': '新店廠' },
      form: { '正式班別': 'LEGACY_NIGHT_X', '人員類別': '廠務', '工作地點': '新店廠' }
    });
    const dropdown = page.renderCurrent();
    assert.match(dropdown, new RegExp('>' + labels[lang] + '<'));
    assert.doesNotMatch(dropdown, new RegExp(labels[lang] + '（目前值'));
    assert.match(dropdown, /ee-shift-current/);
  });
  ctx.currentLang = 'ZH';
  assert.match(page.renderScreen('detail', { fields: { '姓名': '王小明', '正式班別': '' } }), /未指定（由生管排班）/);
});

test('selected shift name and legacy marker stay fully visible under the select', () => {
  const page = ui();
  const css = page.styles();
  assert.match(css, /\.ee-shift-full,.ee-shift-current\{[^}]*white-space:normal/);
  assert.match(css, /\.ee-shift-full,.ee-shift-current\{[^}]*overflow-wrap:anywhere/);
  assert.match(css, /\.ee-shift-full,.ee-shift-current\{[^}]*max-width:100%/);
  assert.match(css, /@media \(max-width:390px\)/);
  assert.match(css, /@media \(max-width:360px\)/);
  const ctx = load({ currentLang: 'VI' });
  ctx.ABIS_EMPLOYEE_EDIT.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: SITE_SHIFTS.concat([
      { code: 'FACTORY_NIGHT_2030_0830', label: 'FACTORY_NIGHT_2030_0830', categories: ['廠務'], sites: ['新店廠'], defaults: [] }
    ]),
    shiftsLoaded: true,
    form: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_NIGHT_2030_0830' }
  });
  let html = ctx.ABIS_EMPLOYEE_EDIT.renderCurrent();
  assert.match(html, /ee-shift-full">Ca đêm nhà máy Tân Điếm \(20:30–08:30\)</);
  ctx.currentLang = 'TH';
  html = ctx.ABIS_EMPLOYEE_EDIT.renderCurrent();
  assert.match(html, /ee-shift-full">กะกลางคืนโรงงานซินเตี้ยน \(20:30–08:30\)</);
  ctx.currentLang = 'ZH';
  ctx.ABIS_EMPLOYEE_EDIT.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: SITE_SHIFTS,
    shiftsLoaded: true,
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_DAY' },
    form: { '人員類別': '廠務', '工作地點': '新店廠', '正式班別': 'FACTORY_DAY' }
  });
  html = ctx.ABIS_EMPLOYEE_EDIT.renderCurrent();
  assert.match(html, /<option value="FACTORY_DAY" selected>彰濱廠務白班<\/option>/);
  assert.match(html, /ee-shift-full">彰濱廠務白班</);
  assert.match(html, /ee-shift-current">（目前值，不在建議清單）</);
});

test('shifts without categories or sites stay in the suggested list', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: [
      { code: 'OFFICE_DAY', label: '辦公室日班', defaults: [{ category: '辦公室', site: '辦公室' }] },
      { code: 'FACTORY_XINDIAN_DAY', label: '新店日班', defaults: [{ category: '廠務', site: '新店廠' }] },
      { code: 'FACTORY_DAY', label: '廠務日班', defaults: [{ category: '廠務', site: '彰濱廠' }] }
    ],
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '新店廠');
  const html = page.renderCurrent();
  assert.match(html, /value="FACTORY_XINDIAN_DAY" selected/);
  assert.match(html, /value="OFFICE_DAY"/);
  assert.match(html, /value="FACTORY_DAY"/);
  assert.doesNotMatch(html, /ee-shift-current/);
  assert.doesNotMatch(html, /目前值，不在建議清單/);
  assert.match(html, /ee-tag/);
});

test('unknown and legacy routing names follow the routing display rule', () => {
  const other = { ZH: '其他路線', VI: 'Tuyến khác', TH: 'สายอื่น' };
  const legacy = {
    ZH: '廠務路線（舊值，請 HR 改為對應廠區）',
    VI: 'Tuyến xưởng (giá trị cũ, nhân sự hãy đổi sang khu vực tương ứng)',
    TH: 'เส้นทางโรงงาน (ค่าเดิม ฝ่ายบุคคลโปรดเปลี่ยนเป็นโรงงานที่ตรงกัน)'
  };
  const ctx = load({ currentLang: 'ZH' });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    page.reset({
      active: true,
      routingGroups: [
        { code: 'FACTORY', label: 'FACTORY', site: '', legacy: true },
        { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店廠', legacy: false }
      ],
      shifts: SITE_SHIFTS,
      shiftsLoaded: true
    });
    const detail = page.renderScreen('detail', {
      fields: { '姓名': '王小明', '簽核路由群組': 'UNKNOWN_ROUTE' },
      audit: [{ field: '簽核路由群組', before: 'FACTORY', after: 'UNKNOWN_ROUTE', reason: '更正' }]
    });
    assert.match(detail, new RegExp(other[lang]));
    assert.match(detail, new RegExp(legacy[lang].replace(/[()]/g, '\\$&')));
    assert.doesNotMatch(detail.replace(/<[^>]+>/g, ' '), /UNKNOWN_ROUTE/);
    const audit = page.auditRow({ field: '簽核路由群組', before: 'FACTORY', after: 'UNKNOWN_ROUTE' });
    assert.equal(audit.before, legacy[lang]);
    assert.equal(audit.after, other[lang]);
    const named = page.renderScreen('detail', { fields: { '姓名': '王小明', '簽核路由群組': '舊路線' } });
    assert.match(named, /舊路線/);
    const diff = page.renderScreen('diff', {
      operation: 'UPDATE',
      baseline: { '簽核路由群組': 'FACTORY' },
      changes: { '簽核路由群組': 'UNKNOWN_ROUTE' },
      diff: [{ field: '簽核路由群組', before: 'FACTORY', after: 'UNKNOWN_ROUTE' }],
      reason: { code: 'CORRECTION', note: '' },
      rows: []
    });
    assert.match(diff, new RegExp(legacy[lang].replace(/[()]/g, '\\$&')));
    assert.match(diff, new RegExp(other[lang]));
  });
  ctx.currentLang = 'ZH';
});

test('an inapplicable day shift is not prefilled', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'add',
    operation: 'CREATE',
    shifts: [
      { code: 'FACTORY_XINDIAN_DAY', label: '新店日班', categories: ['廠務'], sites: ['彰濱廠'], defaults: [{ category: '廠務', site: '新店廠' }] },
      { code: 'FACTORY_NIGHT_2030_0830', label: 'FACTORY_NIGHT_2030_0830', categories: ['廠務'], sites: ['新店廠'], defaults: [] }
    ],
    shiftsLoaded: true,
    form: {}
  });
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '新店廠');
  const html = page.renderCurrent();
  assert.doesNotMatch(html, /value="FACTORY_XINDIAN_DAY" selected/);
  assert.match(html, /未指定（由生管排班）/);
  assert.doesNotMatch(html, /ee-tag/);
  const changes = page.createChanges({ '人員類別': '廠務', '工作地點': '新店廠', '正式班別': '' });
  assert.equal(Object.prototype.hasOwnProperty.call(changes, '正式班別'), false);
  assert.equal(changes.shiftSource, undefined);
  assert.equal(changes['班別確認'], '待確認');
});

test('category day shifts prefill even when the catalog site differs', () => {
  const cases = [
    ['辦公室', '新店廠', 'OFFICE_DAY'],
    ['辦公室', '彰濱廠', 'OFFICE_DAY'],
    ['廠務', '辦公室', 'FACTORY_DAY'],
    ['廠務', '', 'FACTORY_DAY']
  ];
  cases.forEach(function (item) {
    const page = ui();
    page.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: SITE_SHIFTS, shiftsLoaded: true, form: {} });
    fieldInput(page, '人員類別', item[0]);
    fieldInput(page, '工作地點', item[1] || '辦公室');
    if (!item[1]) page.setForm({ '工作地點': '', '正式班別': 'FACTORY_DAY' });
    const html = page.renderCurrent();
    assert.match(html, new RegExp('value="' + item[2] + '" selected'));
    const first = html.match(/<select id="ee-正式班別"[^>]*>([\s\S]*?)<\/select>/);
    assert.match(first[1], new RegExp('^<option value="' + item[2] + '"'));
    assert.match(html, /ee-tag/);
  });
  const page = ui();
  page.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: SITE_SHIFTS, shiftsLoaded: true, form: {} });
  fieldInput(page, '人員類別', '辦公室');
  fieldInput(page, '工作地點', '新店廠');
  assert.equal(page.createChanges({ '人員類別': '辦公室', '工作地點': '新店廠', '正式班別': 'OFFICE_DAY' })['正式班別'], 'OFFICE_DAY');
});

test('unlabeled non-ASCII catalog values stay readable', () => {
  const page = ui();
  page.reset({
    active: true,
    routingGroups: [{ code: '特殊路線', label: '特殊路線', site: '', legacy: false }],
    shifts: [{ code: '特殊班別', label: '特殊班別', categories: ['廠務'], sites: ['新店廠'], defaults: [] }],
    shiftsLoaded: true
  });
  const detail = page.renderScreen('detail', {
    fields: { '姓名': '王小明', '簽核路由群組': '特殊路線', '正式班別': '特殊班別' }
  });
  assert.match(detail, /特殊路線/);
  assert.match(detail, /特殊班別/);
  assert.doesNotMatch(detail, /其他路線|其他班別/);
  const unknown = page.renderScreen('detail', {
    fields: { '姓名': '王小明', '簽核路由群組': 'UNKNOWN_ROUTE', '正式班別': 'nightshift' }
  });
  assert.match(unknown, /其他路線/);
  assert.match(unknown, /其他班別/);
});



test('routing group names stay routing names on detail, diff, and audit', () => {
  const routes = {
    ZH: '新店廠路線',
    VI: 'Tuyến nhà máy Xindian',
    TH: 'เส้นทางโรงงานซินเตี้ยน'
  };
  const other = { ZH: '其他班別', VI: 'Ca khác', TH: 'กะอื่น' };
  const ctx = load({ currentLang: 'ZH' });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    page.reset({
      active: true,
      screen: 'detail',
      routingGroups: [
        { code: 'FACTORY_XINDIAN', label: '新店廠', site: '新店廠', legacy: false },
        { code: 'FACTORY_CHANGBIN', label: '彰濱廠', site: '彰濱廠', legacy: false }
      ],
      shifts: SITE_SHIFTS,
      shiftsLoaded: true
    });
    const detail = page.renderScreen('detail', {
      fields: { '姓名': '王小明', '簽核路由群組': 'FACTORY_XINDIAN', '正式班別': 'FACTORY_XINDIAN_DAY' },
      audit: [{ field: '簽核路由群組', before: 'FACTORY_CHANGBIN', after: 'FACTORY_XINDIAN', reason: '更正' }]
    });
    assert.match(detail, new RegExp(routes[lang]));
    assert.doesNotMatch(detail, new RegExp(other[lang]));
    assert.doesNotMatch(detail.replace(/<[^>]+>/g, ' '), /FACTORY_XINDIAN(?!_DAY)|FACTORY_CHANGBIN/);
    const audit = page.auditRow({ field: '簽核路由群組', before: 'FACTORY_CHANGBIN', after: 'FACTORY_XINDIAN' });
    assert.equal(audit.after, routes[lang]);
    assert.notEqual(audit.after, other[lang]);
    const diff = page.renderScreen('diff', {
      operation: 'CREATE',
      form: { '簽核路由群組': 'FACTORY_XINDIAN', '正式班別': 'FACTORY_XINDIAN_DAY' },
      changes: { '簽核路由群組': 'FACTORY_XINDIAN', '正式班別': 'FACTORY_XINDIAN_DAY' },
      diff: [
        { field: '簽核路由群組', before: '', after: 'FACTORY_XINDIAN' },
        { field: '正式班別', before: '', after: 'FACTORY_XINDIAN_DAY' }
      ],
      systemFilled: { '簽核路由群組': true, '正式班別': true },
      reason: { code: 'NEW_HIRE', note: '' }
    });
    assert.match(diff, new RegExp(routes[lang]));
    assert.doesNotMatch(diff, new RegExp(other[lang]));
  });
  ctx.currentLang = 'ZH';
});

test('changing the shift updates the full name and clears the legacy marker', () => {
  const page = ui();
  page.reset({
    active: true,
    screen: 'edit',
    operation: 'UPDATE',
    shifts: SITE_SHIFTS.concat([
      { code: 'FACTORY_NIGHT_2030_0830', label: 'FACTORY_NIGHT_2030_0830', categories: ['廠務'], sites: ['新店廠'], defaults: [] }
    ]),
    shiftsLoaded: true,
    baseline: { '人員類別': '廠務', '工作地點': '辦公室', '正式班別': 'FACTORY_DAY' },
    form: { '人員類別': '廠務', '工作地點': '辦公室', '正式班別': 'FACTORY_DAY' }
  });
  const full = { textContent: '彰濱廠務白班', parentNode: null };
  const marker = { textContent: '（目前值，不在建議清單）', parentNode: null };
  const root = {
    querySelector: function (sel) {
      if (sel === '.ee-shift-full') return full;
      if (sel === '.ee-shift-current') return marker;
      if (sel === '.ee-tag') return null;
      return null;
    },
    removeChild: function (node) { node.parentNode = null; if (node === marker) marker.removed = true; }
  };
  full.parentNode = root;
  marker.parentNode = root;
  page.onInput({
    target: {
      value: 'FACTORY_NIGHT_2030_0830',
      tagName: 'SELECT',
      parentNode: root,
      getAttribute: function (name) { return name === 'data-ee-field' ? '正式班別' : null; }
    }
  });
  assert.equal(full.textContent, '新店廠務夜班（20:30–08:30）');
  assert.equal(marker.removed, true);
});

test('unknown ascii shift codes show the other-shift label', () => {
  const labels = { ZH: '其他班別', VI: 'Ca khác', TH: 'กะอื่น' };
  const ctx = load({ currentLang: 'ZH' });
  const page = ctx.ABIS_EMPLOYEE_EDIT;
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    ['nightshift', 'MixedShiftX', 'legacy_night_x'].forEach(function (code) {
      const detail = page.renderScreen('detail', { fields: { '姓名': '王小明', '正式班別': code } });
      assert.match(detail, new RegExp(labels[lang]));
      assert.doesNotMatch(detail.replace(/<[^>]+>/g, ' '), new RegExp(code));
      page.reset({
        active: true,
        screen: 'edit',
        operation: 'UPDATE',
        shifts: [],
        shiftsLoaded: true,
        baseline: { '正式班別': code, '人員類別': '廠務', '工作地點': '新店廠' },
        form: { '正式班別': code, '人員類別': '廠務', '工作地點': '新店廠' }
      });
      const html = page.renderCurrent();
      assert.match(html, new RegExp(labels[lang]));
      assert.doesNotMatch(html.replace(/value="[^"]*"/g, ' ').replace(/<[^>]+>/g, ' '), new RegExp(code));
    });
    const named = page.renderScreen('detail', { fields: { '姓名': '王小明', '正式班別': '日班' } });
    assert.match(named, /日班/);
  });
  ctx.currentLang = 'ZH';
});

test('create stays optional when the catalog has no day shift', async () => {
  const page = ui();
  const shifts = [{ code: 'FACTORY_NIGHT_2030_0830', label: 'FACTORY_NIGHT_2030_0830', categories: ['廠務'], sites: ['新店廠'], defaults: [] }];
  page.reset({ active: true, screen: 'add', operation: 'CREATE', shifts: shifts, shiftsLoaded: true, form: {} });
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '新店廠');
  const html = page.renderCurrent();
  assert.match(html, /未指定（由生管排班）/);
  assert.doesNotMatch(html, /value="FACTORY_NIGHT_2030_0830" selected/);
  const form = page.suggestDefaults({
    'V2員工ID': 'B11501',
    '姓名': '王小明',
    '人員類別': '廠務',
    '到職日': '2026-12-01',
    '部門': '廠務部',
    '直屬主管ID': 'A00001',
    '工作地點': '新店廠',
    '簽核路由群組': 'DEFAULT',
    '打卡號': '11501',
    '特休制度': '週年制',
    '是否主管': 'N',
    '簽核權限': 'NONE',
    '組織設定確認': '待確認',
    '出勤管理類型': 'NORMAL',
    '免打卡': 'N',
    '免請假': 'N',
    '啟用出勤異常檢查': 'Y',
    '最終需代理人': 'N',
    '代理人指定方式': 'SUPERVISOR_ASSIGN',
    '代理候選優先規則': 'N/A',
    'PreferredLanguage': 'zh-TW',
    scheduleAliases: '別名甲'
  });
  form['正式班別'] = '';
  form['班別確認'] = '待確認';
  assert.equal(page.validateClient(form, 'CREATE', {}).some(function (item) { return item.field === '正式班別'; }), false);
  assert.equal(Object.prototype.hasOwnProperty.call(page.createChanges(form), '正式班別'), false);
  assert.equal(page.createChanges(form)['班別確認'], '待確認');
  page.reset({ active: true, mode: 'SHADOW', screen: 'add', operation: 'CREATE', shifts: shifts, shiftsLoaded: true, form: form, reason: { code: 'NEW_HIRE', note: '' } });
  const sent = [];
  const result = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      sent.push(payload);
      return { ok: false, code: 'FIELD_REQUIRED', errors: [{ field: '正式班別', code: 'FIELD_REQUIRED' }], mode: 'SHADOW' };
    }
  });
  assert.equal(result.ok, true);
  assert.equal(Object.prototype.hasOwnProperty.call(sent[0].changes, '正式班別'), false);
});

test('factory schedule aliases are required and office staff do not see them', () => {
  const page = ui();
  page.reset({ active: true, screen: 'add', operation: 'CREATE', form: {} });
  fieldInput(page, '人員類別', '廠務');
  fieldInput(page, '工作地點', '新店廠');
  let html = page.renderCurrent();
  assert.match(html, /排班來源別名/);
  assert.match(html, /id="ee-scheduleAliases"/);
  const missing = page.validateClient(filledForm({ scheduleAliases: '' }), 'CREATE', {});
  assert.equal(missing.some(function (item) { return item.field === 'scheduleAliases'; }), true);
  fieldInput(page, '工作地點', '彰濱廠');
  assert.match(page.renderCurrent(), /排班來源別名/);
  fieldInput(page, '人員類別', '辦公室');
  fieldInput(page, '工作地點', '辦公室');
  html = page.renderCurrent();
  assert.doesNotMatch(html, /排班來源別名/);
  assert.equal(page.validateClient(filledForm({ '人員類別': '辦公室', '工作地點': '辦公室', scheduleAliases: '' }), 'CREATE', {}).some(function (item) { return item.field === 'scheduleAliases'; }), false);
  assert.equal(page.validateClient(filledForm({ scheduleAliases: '這是一個超過四十個字的排班來源別名這是一個超過四十個字的排班來源別名這是一個超過四十個字' }), 'CREATE', {}).some(function (item) { return item.key === 'scheduleAliasLong'; }), true);
});

test('create sends every schedule alias and shows a backend conflict', async () => {
  const page = ui();
  const form = filledForm({ scheduleAliases: '別名甲\n別名乙' });
  assert.equal(Object.prototype.hasOwnProperty.call(page.createChanges(form), 'scheduleAliases'), false);
  page.reset({ active: true, mode: 'SHADOW', screen: 'add', operation: 'CREATE', form: form, reason: { code: 'NEW_HIRE', note: '' } });
  const sent = [];
  const result = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      sent.push(payload);
      return { ok: false, code: 'SCHEDULE_ALIAS_CONFLICT', errors: [{ field: 'scheduleAliases', code: 'SCHEDULE_ALIAS_CONFLICT', message: '此別名已對到其他員工，無法儲存' }], mode: 'SHADOW' };
    }
  });
  assert.equal(Array.from(sent[0].scheduleAliases).join(','), '別名甲,別名乙');
  assert.equal(Object.prototype.hasOwnProperty.call(sent[0].changes, 'scheduleAliases'), false);
  assert.equal(result.ok, false);
  const html = page.renderCurrent();
  assert.match(html, /此別名已對到其他員工，無法儲存/);
});

test('edit can add schedule aliases without removing existing ones', async () => {
  const page = ui();
  page.reset({
    active: true,
    mode: 'SHADOW',
    screen: 'edit',
    operation: 'UPDATE',
    employeeId: 'B11401',
    rowVersion: '1',
    reason: { code: 'CORRECTION', note: '' },
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', existingScheduleAliasesKnown: true, existingScheduleAliases: [{ alias: '別名甲', source: 'XINDIAN_PRODUCTION_CONTROL' }] },
    form: { '人員類別': '廠務', '工作地點': '新店廠', scheduleAliases: '別名丙' }
  });
  const editHtml = page.renderCurrent();
  assert.match(editHtml, /別名甲/);
  assert.match(editHtml, /ee-alias-existing/);
  assert.doesNotMatch(editHtml, /<textarea[^>]*id="ee-scheduleAliases"[^>]*>別名甲/);
  assert.doesNotMatch(page.renderCurrent(), /data-ee-action="review" disabled/);
  const sent = [];
  await page.submitUpdate({
    sessionToken: 'sess',
    call: async function (name, payload) {
      sent.push({ name: name, payload: payload });
      if (name === 'hrEmployeeValidate') return { ok: true, confirmToken: 'alias-tok', mode: 'SHADOW', diff: [{ field: 'scheduleAliases', before: '別名甲', after: '別名甲、別名丙' }] };
      return { ok: true, mode: 'SHADOW', writesPerformed: 0 };
    }
  });
  const validate = sent.find(function (item) { return item.name === 'hrEmployeeValidate'; });
  assert.equal(Array.from(validate.payload.scheduleAliases).join(','), '別名丙');
  assert.equal(Object.prototype.hasOwnProperty.call(validate.payload.changes, 'scheduleAliases'), false);
});

test('schedule alias labels are shown in zh, vi, and th', () => {
  const labels = { ZH: '排班來源別名', VI: 'Bí danh nguồn lịch làm việc', TH: 'ชื่อเรียกในตารางกะ' };
  const ctx = load({ currentLang: 'ZH' });
  ['ZH', 'VI', 'TH'].forEach(function (lang) {
    ctx.currentLang = lang;
    ctx.ABIS_EMPLOYEE_EDIT.reset({ active: true, screen: 'add', operation: 'CREATE', form: { '人員類別': '廠務', '工作地點': '新店廠' } });
    assert.match(ctx.ABIS_EMPLOYEE_EDIT.renderCurrent(), new RegExp(labels[lang]));
  });
  ctx.currentLang = 'ZH';
});

test('edit blocks a factory save when known aliases stay empty', async () => {
  const page = ui();
  const baseline = { '人員類別': '辦公室', '工作地點': '辦公室', existingScheduleAliasesKnown: true, existingScheduleAliases: [] };
  page.reset({
    active: true,
    mode: 'SHADOW',
    screen: 'edit',
    operation: 'UPDATE',
    employeeId: 'A11520',
    rowVersion: '1',
    reason: { code: 'CORRECTION', note: '' },
    baseline: baseline,
    form: { '人員類別': '廠務', '工作地點': '新店廠', scheduleAliases: '' }
  });
  assert.equal(page.validateClient({ '人員類別': '廠務', '工作地點': '新店廠', scheduleAliases: '' }, 'UPDATE', { baseline: baseline }).some(function (item) { return item.key === 'scheduleAliasRequired'; }), true);
  const sent = [];
  const review = await page.handleAction('review', {}, {
    sessionToken: 'sess',
    call: async function (name, payload) {
      sent.push({ name: name, payload: payload });
      return { ok: true };
    }
  });
  assert.equal(review.ok, false);
  assert.equal(sent.length, 0);
  assert.match(page.renderCurrent(), /請填排班來源別名/);

  assert.equal(page.validateClient({ '人員類別': '廠務', '工作地點': '彰濱廠', scheduleAliases: '' }, 'UPDATE', {
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', existingScheduleAliasesKnown: true, existingScheduleAliases: [] }
  }).some(function (item) { return item.key === 'scheduleAliasRequired'; }), true);
  assert.equal(page.validateClient({ '人員類別': '廠務', '工作地點': '彰濱廠', scheduleAliases: '' }, 'UPDATE', {
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', existingScheduleAliasesKnown: true, existingScheduleAliases: [{ alias: '別名甲', source: 'XINDIAN_PRODUCTION_CONTROL' }] }
  }).some(function (item) { return item.key === 'scheduleAliasRequired'; }), true);

  assert.equal(page.validateClient({ '人員類別': '廠務', '工作地點': '新店廠', scheduleAliases: '' }, 'UPDATE', {
    baseline: { '人員類別': '廠務', '工作地點': '新店廠' }
  }).some(function (item) { return item.field === 'scheduleAliases'; }), false);
});

test('edit shows the Chinese required message when the backend returns SCHEDULE_ALIAS_REQUIRED', async () => {
  const page = ui();
  page.reset({
    active: true,
    mode: 'SHADOW',
    screen: 'edit',
    operation: 'UPDATE',
    employeeId: 'B11401',
    rowVersion: '1',
    reason: { code: 'CORRECTION', note: '' },
    baseline: { '人員類別': '廠務', '工作地點': '新店廠', '姓名': '王小明' },
    form: { '人員類別': '廠務', '工作地點': '新店廠', '姓名': '王小明改', scheduleAliases: '' }
  });
  const result = await page.submitUpdate({
    sessionToken: 'sess',
    call: async function () {
      return { ok: false, code: 'SCHEDULE_ALIAS_REQUIRED', errors: [{ field: 'scheduleAliases', code: 'SCHEDULE_ALIAS_REQUIRED', message: 'schedule alias required' }] };
    }
  });
  assert.equal(result.ok, false);
  assert.match(page.renderCurrent(), /請填排班來源別名/);
  assert.doesNotMatch(page.renderCurrent(), /schedule alias required/);
});

test('detail existingScheduleAliases are read from the employee detail response', async () => {
  const page = ui();
  page.reset({ active: true, mode: 'LIVE', screen: 'list' });
  await page.handleAction('open', { id: 'B11520' }, {
    sessionToken: 'sess',
    call: async function (name) {
      if (name === 'hrEmployeeDetail') {
        return {
          ok: true,
          employee: { employeeId: 'B11520', name: '新人', work: { location: '新店廠', personType: '廠務' } },
          existingScheduleAliases: [{ alias: '別名甲', source: 'XINDIAN_PRODUCTION_CONTROL' }]
        };
      }
      if (name === 'hrEmployeeAuditList') return { ok: true, rows: [] };
      if (name === 'hrEmployeeValidate') return { ok: true, mode: 'LIVE', fields: [], rowVersion: 'rv' };
      return { ok: true };
    }
  });
  assert.match(page.renderCurrent(), /別名甲/);
  await page.handleAction('edit', {}, {});
  const html = page.renderCurrent();
  assert.match(html, /ee-alias-existing/);
  assert.match(html, /別名甲/);
  assert.doesNotMatch(html, /id="ee-scheduleAliases"[^>]*>別名甲/);
});









