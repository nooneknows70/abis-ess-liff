'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'assets/ess-20261214-leave-draft-submit/leave-draft-submit.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'ABIS_ESS_RELEASE_MANIFEST.json'), 'utf8'));

function classListFor(node) {
  const set = new Set(String(node.className || '').split(/\s+/).filter(Boolean));
  return {
    add(name) { set.add(name); node.className = Array.from(set).join(' '); },
    remove(name) { set.delete(name); node.className = Array.from(set).join(' '); },
    toggle(name, on) { if (on) this.add(name); else this.remove(name); },
    contains(name) { return set.has(name); }
  };
}

function host() {
  const ids = Object.create(null);
  const storage = new Map();
  const state = {
    calls: [],
    saves: [],
    messages: [],
    statuses: [],
    available: 192,
    hrConfirmed: '已確認',
    partial: false,
    defaultMode: 'ok',
    forceCode: '',
    requestHours: 8,
    reserved: 0,
    defaultType: function (payload) {
      if (state.defaultMode === 'throw') {
        const err = new Error(state.defaultError || '不支援的操作');
        err.kind = 'BUSINESS';
        throw err;
      }
      const request = state.requestHours == null ? 8 : state.requestHours;
      const code = state.forceCode || (state.available > 0 && state.available + 1e-9 >= request ? 'ANNUAL' : 'PERSONAL');
      state.lastDefaultPayload = payload;
      return {
        suggestedLeaveTypeCode: code,
        suggestedLeaveTypeName: code === 'ANNUAL' ? '特休' : '事假',
        annualAvailableHours: state.available,
        annualReservedHours: state.reserved,
        requestHours: request,
        readOnly: true
      };
    },
    enqueue: function () { return { requestId: 'pending', status: 'QUEUED' }; },
    status: function () { return { items: [] }; },
    submit: function () { return { leaveId: 'LV-1', status: '待主管', hours: 8 }; },
    draft: null
  };

  function makeNode(tag) {
    const node = {
      tagName: tag,
      _id: '',
      _text: '',
      className: '',
      hidden: false,
      value: '',
      disabled: false,
      type: '',
      checked: false,
      children: [],
      options: tag === 'SELECT' || tag === 'select' ? [] : undefined,
      parentNode: null,
      nextSibling: null,
      firstChild: null,
      _listeners: {},
      style: {},
      setAttribute(name, value) { this[name] = value; },
      getAttribute(name) { return Object.prototype.hasOwnProperty.call(this, name) ? this[name] : null; },
      addEventListener(type, fn) {
        this._listeners[type] = this._listeners[type] || [];
        this._listeners[type].push(fn);
      },
      dispatchEvent(event) {
        if (!(event instanceof Event)) {
          throw new TypeError('dispatchEvent requires a real Event');
        }
        (this._listeners[event.type] || []).forEach(function (fn) { fn(event); });
        return true;
      },
      appendChild(child) {
        child.parentNode = this;
        this.children.push(child);
        this.firstChild = this.children[0] || null;
        return child;
      },
      insertBefore(child, ref) {
        child.parentNode = this;
        const index = ref ? this.children.indexOf(ref) : -1;
        if (index >= 0) this.children.splice(index, 0, child);
        else this.children.push(child);
        this.firstChild = this.children[0] || null;
        if (child.id) ids[child.id] = child;
        return child;
      },
      add(option) {
        this.options = this.options || [];
        this.options.unshift(option);
        this.firstChild = option;
      }
    };
    node.classList = classListFor(node);
    Object.defineProperty(node, 'textContent', {
      get() { return this._text; },
      set(value) {
        this._text = value == null ? '' : String(value);
        this.children = [];
        this.firstChild = null;
      }
    });
    Object.defineProperty(node, 'ownerDocument', { get: function () { return document; } });
    Object.defineProperty(node, 'id', {
      get() { return this._id; },
      set(value) {
        this._id = String(value || '');
        if (this._id) ids[this._id] = this;
      }
    });
    return node;
  }

  const body = makeNode('body');
  const head = makeNode('head');
  const app = makeNode('div');
  app.id = 'app';
  body.appendChild(app);
  const form = makeNode('section');
  form.id = 'leaveForm';
  app.appendChild(form);
  ['leaveType', 'applicationType', 'startDate', 'endDate', 'startTime', 'endTime', 'proxyId', 'handover', 'reason', 'attachmentUrl', 'submitLeaveBtn'].forEach(function (id) {
    const tag = id === 'leaveType' || id === 'applicationType' || id === 'proxyId' ? 'select' : (id === 'submitLeaveBtn' ? 'button' : 'input');
    const node = makeNode(tag);
    node.id = id;
    if (id === 'submitLeaveBtn') node.textContent = '送出假單';
    form.appendChild(node);
  });
  const emergency = makeNode('input');
  emergency.id = 'emergency';
  form.appendChild(emergency);
  const leaveList = makeNode('div');
  leaveList.id = 'leaveList';
  leaveList.innerHTML = '';
  app.appendChild(leaveList);

  const document = {
    readyState: 'complete',
    body: body,
    head: head,
    getElementById(id) { return ids[id] || null; },
    createElement: makeNode,
    addEventListener() {}
  };

  const context = {
    console: console,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    Date: Date,
    Math: Math,
    JSON: JSON,
    Number: Number,
    String: String,
    Array: Array,
    Object: Object,
    Error: Error,
    Promise: Promise,
    document: document,
    Event: Event,
    EventTarget: EventTarget,
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); }
    },
    crypto: { randomUUID: function () { return 'uuid-fixed'; } },
    currentLang: 'ZH',
    sessionToken: 'synthetic-session',
    rememberedEmployeeId: 'B09706',
    returnedEditLeaveId: '',
    mutationBusy: false,
    homeData: {
      canSubmitLeave: true,
      employee: { id: 'B09706', name: '測試' },
      leaveTypes: [
        { code: 'ANNUAL', name: '特休' },
        { code: 'PERSONAL', name: '事假' },
        { code: 'SICK', name: '病假' }
      ]
    },
    p5a108DraftId: '',
    p5a108DraftVersion: 1,
    p5a108DraftDirty: false,
    p5a108DraftTimer: null,
    p5a108DraftInFlight: false,
    p5a108DraftConflict: false,
    ABIS_LEAVE_DEFAULT_DEBOUNCE_MS: 0,
    state: state,
    message: function (text) { state.messages.push(String(text)); },
    p5a108SetDraftStatus_: function (text) { state.statuses.push(String(text)); },
    p5a108DraftText_: function (key) { return key === 'syncBeforeSubmit' ? '正在同步草稿…' : key; },
    refreshApplicationModes: function () {},
    toggleTimeFields: function () {},
    currentLeaveDraft: function () {
      return {
        leaveTypeCode: context.$('leaveType').value,
        applicationType: context.$('applicationType').value || 'FULL',
        startDate: context.$('startDate').value,
        endDate: context.$('endDate').value || context.$('startDate').value,
        startTime: context.$('startTime').value,
        endTime: context.$('endTime').value,
        proxyEmployeeId: context.$('proxyId').value,
        handover: context.$('handover').value,
        reason: context.$('reason').value,
        attachmentUrl: context.$('attachmentUrl').value,
        emergency: !!context.$('emergency').checked
      };
    },
    $: function (id) { return document.getElementById(id); },
    call: function (action, payload) {
      state.calls.push({
        action: action,
        payload: payload,
        stored: storage.get('abis_leave_submit_queue_v1') || ''
      });
      if (action === 'leaveDefaultType') return Promise.resolve().then(function () { return state.defaultType(payload); });
      if (action === 'home') {
        return Promise.resolve(state.partial ? { __fast4Partial: true, annualBalance: { available: 0, hrConfirmed: 'DEFERRED' } } : {
          annualBalance: { available: state.available, hrConfirmed: state.hrConfirmed }
        });
      }
      if (action === 'leaveSubmitEnqueue') return Promise.resolve().then(function () { return state.enqueue(payload); });
      if (action === 'leaveSubmitStatus') return Promise.resolve().then(function () { return state.status(payload); });
      if (action === 'submitLeave') return Promise.resolve().then(function () { return state.submit(payload); });
      if (action === 'proxyAvailability') return Promise.resolve().then(function () { return state.proxyAvailability ? state.proxyAvailability(payload) : {}; });
      if (action === 'homeBootstrap') return Promise.resolve().then(function () { return state.homeBootstrap ? state.homeBootstrap(payload) : {}; });
      return Promise.resolve({});
    }
  };
  context.window = context;
  context.globalThis = context;

  context.apiError_ = function (value, kind) {
    const msg = value && value.message ? value.message : String(value || 'Unknown error');
    const err = new Error(msg);
    err.kind = kind || 'BUSINESS';
    return err;
  };
  context.hf9PublicError_ = function (err) { return 'GENERIC:' + (err && err.message || ''); };
  context.currentLeaveRule = function () {
    const code = context.$('leaveType').value;
    return context.homeData.leaveTypes.find(function (item) { return item.code === code; }) || context.homeData.leaveTypes[0];
  };
  context.fillLeaveTypes = function () {
    const sel = context.$('leaveType');
    sel.options = context.homeData.leaveTypes.map(function (item) { return { value: item.code, textContent: item.name }; });
    sel.value = sel.options[0].value;
  };
  context.fillProxyCandidates = function () {
    const sel = context.$('proxyId');
    const list = (context.homeData && context.homeData.proxyCandidates) || [];
    const mode = context.homeData && context.homeData.employee && context.homeData.employee.proxyMode;
    if (mode === 'SUPERVISOR_ASSIGN') {
      sel.options = [{ value: '', textContent: '待主管' }];
      sel.value = '';
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    sel.options = [{ value: '', textContent: '請選擇' }].concat(list.map(function (item) {
      return { value: String(item.id || ''), textContent: item.name || item.id };
    }));
    sel.value = '';
  };
  context.departmentConflictInputReady = function () { return !!context.$('startDate').value; };
  context.p5a108ApplyDraftPayload_ = function (data) {
    data = data || {};
    context.$('leaveType').value = data.leaveTypeCode || context.$('leaveType').value || '';
    if (data.applicationType) context.$('applicationType').value = data.applicationType;
    context.$('startDate').value = data.startDate || '';
    context.$('endDate').value = data.endDate || data.startDate || '';
    if (Object.prototype.hasOwnProperty.call(data, 'proxyEmployeeId')) context.$('proxyId').value = data.proxyEmployeeId || '';
  };
  context.p5a108SaveDraftNow_ = async function () {
    if (context.returnedEditLeaveId || !context.p5a108DraftDirty || context.p5a108DraftInFlight || !context.sessionToken) {
      return !context.p5a108DraftConflict;
    }
    context.p5a108DraftInFlight = true;
    state.saves.push(context.currentLeaveDraft());
    context.p5a108DraftId = 'LD-1';
    context.p5a108DraftVersion += 1;
    context.p5a108DraftDirty = false;
    context.p5a108DraftInFlight = false;
    return true;
  };
  context.p5a108FlushDraft_ = async function () {
    if (!context.p5a108DraftDirty) return !context.p5a108DraftConflict;
    return context.p5a108SaveDraftNow_(false);
  };
  context.p5a108LoadDraft_ = async function () {
    if (!state.draft) return null;
    context.p5a108DraftId = state.draft.draftId;
    context.p5a108DraftVersion = state.draft.version || 1;
    context.p5a108ApplyDraftPayload_(state.draft.payload || {});
    context.p5a108DraftDirty = false;
    return state.draft;
  };
  context.submitLeave = async function () { state.calls.push({ action: 'legacy-submitLeave' }); };
  context.renderLeaves = function () {
    const node = context.$('leaveList');
    if (node && state.leaveHtml != null) node.innerHTML = state.leaveHtml;
  };
  context.HF9_UI_ROUND = {
    friendlyBoot: function () { return '登入還沒完成，請稍後再試（HF9_LOGIN_BOOT）'; }
  };

  // EB-29 v8: discard-draft stubs (the bundle's discard is one slow RPC that resets the form when it returns)
  state.busy = [];
  state.discardGate = Promise.resolve();
  state.discardOk = true;
  context.mutationBusy = false;
  context.setAreaBusy_ = function (area, busy) { state.busy.push([area, busy]); };
  context.p5a108DiscardLeaveDraft_ = async function () {
    context.mutationBusy = true;
    context.setAreaBusy_('leaveForm', true);
    await state.discardGate;
    if (state.discardOk) {
      context.p5a108DraftId = '';
      state.draft = null;
      ['startDate', 'endDate', 'startTime', 'endTime', 'handover', 'reason', 'attachmentUrl'].forEach(function (id) { context.$(id).value = ''; });
      context.fillLeaveTypes();
    }
    context.mutationBusy = false;
    context.setAreaBusy_('leaveForm', false);
  };
  // EB-29 v9: stubs for the bundle pieces the new code wraps (toast, operation panel, navigation, leave list)
  state.nav = 0;
  state.refreshLeaves = 0;
  state.withdrawGate = Promise.resolve();
  state.afterWithdraw = function () {};
  context.tr = function (key) { return key === 'noData' ? '暫無資料' : String(key); };
  context.hideAppSections = function () { state.nav += 1; };
  context.finishOperationSuccess_ = function (id, title) {
    const op = context.$('opStatus');
    if (op) { op.classList.remove('hide'); op.classList.remove('error'); op.classList.add('op-status'); op.classList.add('success'); op.textContent = String(title || ''); }
  };
  context.clearMessage = function () { const m = context.$('msg'); if (m) { m.innerHTML = ''; m.textContent = ''; } };
  (function () {
    const baseMessage = context.message;
    context.message = function (text, type) {
      baseMessage(text, type);
      const m = context.$('msg');
      if (m) { m.innerHTML = '<div class="' + (type || 'error') + '">' + String(text) + '</div>'; m.textContent = String(text); }
    };
  })();
  context.refreshLeaves = function () { state.refreshLeaves += 1; return Promise.resolve(); };
  context.withdrawLeave = async function () { await state.withdrawGate; state.afterWithdraw(); };
  // EB-29 v10: perf6 receipt + login screen stubs
  state.loginShown = 0;
  context.perf6PaintReceipt_ = function (kind) {
    let el = context.$('perf6Receipt');
    if (!el) {
      el = context.document.createElement('div');
      el.id = 'perf6Receipt';
      context.$('app').appendChild(el);
    }
    el.className = 'perf6-receipt';
    el.classList.remove('hide'); // stub classList does not follow className writes; a real browser resets it
    el.setAttribute('data-perf6-flow', kind);
    el.setAttribute('data-perf6-state', 'pending');
    el.textContent = kind === 'withdraw' ? 'ถอนแล้ว' : 'ok';
    return el;
  };
  context.showLogin = function () {
    state.loginShown += 1;
    const login = context.$('login');
    if (login) login.classList.remove('hide');
  };
  state.entered = 0;
  context.enterApp = function () { state.entered += 1; };
  context.showHome = function () { state.homeShown = (state.homeShown || 0) + 1; };
  document.defaultView = context;
  vm.createContext(context);
  vm.runInContext(source, context, { filename: 'leave-draft-submit.js' });
  return { context: context, state: state, storage: storage, document: document };
}

function settle() {
  return new Promise(function (resolve) { setTimeout(resolve, 30); });
}

test('正式 Release Set 仍是 V153，這次沒有改 manifest', function () {
  assert.equal(manifest.releaseSet, 'ABIS_ESS_PHASE1A_RC1_33_PROD_20261018_V153');
  assert.equal(manifest.prodCurrentReleaseSet, 'ABIS_ESS_PHASE1A_RC1_33_PROD_20261018_V153');
  assert.equal(manifest.candidateReleaseSet.components.some(function (item) {
    return String(item.path || '').indexOf('ess-20261214-leave-draft-submit') >= 0;
  }), false);
});

test('特休餘額夠一張整日假時預設 ANNUAL，並把預設寫進草稿', async function () {
  const { context, state } = host();
  state.available = 192;
  state.draft = null;
  context.$('startDate').value = '2026-12-14';
  context.$('endDate').value = '2026-12-14';
  context.$('applicationType').value = 'FULL';
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  assert.equal(context.$('submitLeaveBtn').disabled, false);
  assert.match(context.$('leaveTypeRequiredHint').textContent, /^已預設為特休，請確認假別（特休可用 192 HR／本次 8 HR）$/);
  assert.equal(state.saves.length > 0, true);
  assert.equal(state.saves[state.saves.length - 1].leaveTypeCode, 'ANNUAL');
  assert.equal(state.lastDefaultPayload.startDate, '2026-12-14');
  assert.equal(state.lastDefaultPayload.endDate, '2026-12-14');
  assert.equal(state.lastDefaultPayload.applicationType, 'FULL');
  assert.equal(state.lastDefaultPayload.leave, undefined);
  assert.equal(state.calls.some(function (row) { return row.action === 'home'; }), false);
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.estimateRequestedHours(context.currentLeaveDraft()), 8);
});

test('特休不夠扣這張假單時改預設事假 PERSONAL', async function () {
  const { context, state } = host();
  state.available = 3;
  state.draft = {
    draftId: 'LD-blank',
    version: 2,
    payload: { leaveTypeCode: '', applicationType: 'FULL', startDate: '2026-12-14', endDate: '2026-12-14' }
  };
  context.$('leaveType').value = 'ANNUAL';
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'PERSONAL');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /已預設為事假/);
  assert.equal(state.saves[state.saves.length - 1].leaveTypeCode, 'PERSONAL');
});

test('還原空白假別時不沿用畫面上原本的假別', function () {
  const { context } = host();
  context.$('leaveType').value = 'PERSONAL';
  context.p5a108ApplyDraftPayload_({ leaveTypeCode: '', applicationType: 'FULL', startDate: '2026-12-14', endDate: '2026-12-14' });
  assert.equal(context.$('leaveType').value, '');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  assert.equal(context.$('leaveTypeRequiredHint').textContent, '請選擇假別');
});

test('leaveDefaultType 失敗或未知 action 時維持空白，不讀首頁餘額', async function () {
  const { context, state } = host();
  state.defaultMode = 'throw';
  state.available = 192;
  await context.p5a108LoadDraft_(true);
  assert.equal(state.calls.some(function (row) { return row.action === 'home'; }), false);
  assert.equal(context.$('leaveType').value, '');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  assert.equal(context.$('leaveTypeRequiredHint').textContent, '請選擇假別');
  assert.equal(state.saves.length, 0);
  await context.submitLeave();
  assert.equal(state.calls.some(function (row) { return row.action === 'leaveSubmitEnqueue' || row.action === 'submitLeave' || row.action === 'legacy-submitLeave'; }), false);
});

test('FAST4 部分首頁的 0 餘額不會被拿來預設', function () {
  const api = host().context.ABIS_LEAVE_DRAFT_SUBMIT;
  const partial = api.interpretBalance({ __fast4Partial: true, annualBalance: { available: 0, hrConfirmed: 'DEFERRED' } });
  assert.equal(partial.status, 'UNAVAILABLE');
  assert.equal(api.interpretBalance({ loginShell: true, annualBalance: { available: 0, hrConfirmed: 'DEFERRED' } }).status, 'UNAVAILABLE');
});

test('員工手動改過假別後，日期改變不會覆蓋', async function () {
  const { context, state } = host();
  state.available = 192;
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  context.$('leaveType').value = 'SICK';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  state.available = 0;
  context.$('startDate').value = '2026-12-20';
  context.$('startDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'SICK');
  assert.equal(context.$('submitLeaveBtn').disabled, false);
});

test('系統預設尚未被手動改過時，時數變多會從特休改成事假', async function () {
  const { context, state } = host();
  state.available = 192;
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  state.available = 4;
  context.$('startDate').value = '2026-12-14';
  context.$('endDate').value = '2026-12-14';
  context.$('applicationType').value = 'FULL';
  await context.ABIS_LEAVE_DRAFT_SUBMIT.recomputeIfSystem();
  assert.equal(context.$('leaveType').value, 'PERSONAL');
});

test('直接採用 suggestedLeaveTypeCode，餘額夠也不推翻後端建議', async function () {
  const { context, state } = host();
  state.defaultType = function (payload) {
    state.lastDefaultPayload = payload;
    return {
      suggestedLeaveTypeCode: 'PERSONAL',
      suggestedLeaveTypeName: '事假',
      annualAvailableHours: 192,
      annualReservedHours: 40,
      requestHours: 8,
      readOnly: true
    };
  };
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'PERSONAL');
  assert.equal(state.calls.some(function (row) { return row.action === 'home'; }), false);
});

test('假別空白不能存草稿；有假別時即使畫面沒標成 dirty 也會先同步', async function () {
  const { context, state } = host();
  context.$('leaveType').value = '';
  context.p5a108DraftDirty = true;
  assert.equal(await context.p5a108FlushDraft_(), false);
  assert.equal(state.saves.length, 0);
  context.$('leaveType').value = 'ANNUAL';
  context.p5a108DraftDirty = false;
  assert.equal(await context.p5a108FlushDraft_(), true);
  assert.equal(state.saves.length, 1);
  assert.equal(state.saves[0].leaveTypeCode, 'ANNUAL');
});

test('LEAVE_TYPE_REQUIRED 與空白假別的「假別不存在或未啟用」都顯示請選擇假別', function () {
  const { context } = host();
  const required = context.apiError_({ code: 'LEAVE_TYPE_REQUIRED', message: '請選擇假別' }, 'BUSINESS');
  assert.equal(required.code, 'LEAVE_TYPE_REQUIRED');
  assert.equal(context.hf9PublicError_(required, 'HF9_076'), '請選擇假別');
  context.$('leaveType').value = '';
  assert.equal(context.hf9PublicError_(new Error('假別不存在或未啟用'), 'HF9_076'), '請選擇假別');
  const invalid = context.apiError_({ code: 'LEAVE_TYPE_INVALID', message: '假別不存在或未啟用' }, 'BUSINESS');
  assert.equal(context.hf9PublicError_(invalid, 'HF9_076'), '假別不存在或未啟用');
  assert.equal(context.hf9PublicError_(context.apiError_({ code: 'DRAFT_INACTIVE', message: '' }, 'BUSINESS')), '請假草稿已失效，請重新載入');
  assert.equal(context.hf9PublicError_(context.apiError_({ code: 'DRAFT_VERSION_CONFLICT', message: '' }, 'BUSINESS')), '請假草稿已有較新的版本，請重新載入後再送出');
  assert.equal(context.hf9PublicError_(context.apiError_({ code: 'REQUEST_PAYLOAD_CONFLICT', message: '此送出要求已結束，請重新送出' }, 'BUSINESS')), '此送出要求已結束，請重新送出');
  assert.equal(context.hf9PublicError_(context.apiError_({ code: 'SUBMIT_FAILED', message: '特休餘額不足' }, 'BUSINESS')), '特休餘額不足');
});

test('送出先寫入本地佇列再呼叫後端，紀錄不含 session 或 PIN', async function () {
  const { context, state, storage } = host();
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-14';
  let seen = '';
  state.enqueue = function (payload) {
    seen = storage.get('abis_leave_submit_queue_v1:B09706') || '';
    assert.equal(payload.sessionToken, 'synthetic-session');
    assert.equal(payload.leave.leaveTypeCode, 'ANNUAL');
    assert.equal(payload.async, true);
    return { requestId: payload.requestId, status: 'QUEUED' };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(rec.status, 'QUEUED');
  assert.match(seen, /WEB-SUBMIT-/);
  assert.equal(seen.indexOf('synthetic-session'), -1);
  assert.equal(seen.toLowerCase().indexOf('pin'), -1);
  const stored = JSON.parse(storage.get('abis_leave_submit_queue_v1:B09706'));
  assert.equal(storage.has('abis_leave_submit_queue_v1'), false);
  assert.equal(Object.hasOwn(stored, 'sessionToken'), false);
  assert.equal(context.$('leaveSubmitQueueText').textContent, '已送出，處理中');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
});

test('重複按下送出沿用同一個 requestId，不會送出第二次', async function () {
  const { context, state } = host();
  context.$('leaveType').value = 'ANNUAL';
  let release;
  state.enqueue = function (payload) {
    return new Promise(function (resolve) {
      release = function () { resolve({ requestId: payload.requestId, status: 'QUEUED' }); };
    });
  };
  const first = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const second = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  for (var i = 0; i < 20 && state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; }).length < 1; i++) {
    await Promise.resolve();
  }
  await Promise.resolve();
  const enqueues = state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; });
  assert.equal(enqueues.length, 1);
  assert.equal(typeof release, 'function');
  release();
  const a = await first;
  const b = await second;
  assert.equal(a.requestId, b.requestId);
});

test('後端還沒有 leaveSubmitEnqueue 時改走既有 submitLeave，requestId 不變', async function () {
  const { context, state } = host();
  context.$('leaveType').value = 'PERSONAL';
  state.enqueue = function () {
    const err = new Error('不支援的操作');
    err.kind = 'BUSINESS';
    throw err;
  };
  state.submit = function (payload) {
    return { leaveId: 'LV-77', status: '待主管', hours: 8, requestId: payload.requestId };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(rec.status, 'SUBMITTED');
  assert.equal(rec.leaveId, 'LV-77');
  const enqueue = state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; }).pop();
  const submit = state.calls.filter(function (row) { return row.action === 'submitLeave'; }).pop();
  assert.equal(enqueue.payload.requestId, submit.payload.requestId);
  assert.equal(context.$('leaveSubmitQueueText').textContent, '已送出 LV-77');
});

test('關閉後再開：本地還是送出中時，用同一個 requestId 向狀態介面確認', async function () {
  const { context, state, storage } = host();
  const requestId = 'WEB-SUBMIT-reopen-1';
  storage.set('abis_leave_submit_queue_v1:B09706', JSON.stringify({
    requestId: requestId,
    draftId: 'LD-1',
    draftVersion: 2,
    leave: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '', endTime: '', proxyEmployeeId: '', handover: '', reason: '', attachmentUrl: '', emergency: false },
    status: 'SENDING',
    leaveId: '',
    errorCode: '',
    message: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    employeeId: 'B09706'
  }));
  state.status = function (payload) {
    assert.equal(payload.requestId, requestId);
    return { requests: [{ requestId: requestId, status: 'FAILED', errorCode: 'LEAVE_TYPE_REQUIRED', message: '請選擇假別' }] };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
  assert.equal(rec.status, 'FAILED');
  assert.equal(rec.message, '請選擇假別');
  assert.match(context.$('leaveSubmitQueueText').textContent, /^失敗：請選擇假別/);
});

test('業務失敗是 status FAILED，同內容重試沿用 requestId，改內容或衝突則換新的', async function () {
  const { context, state } = host();
  context.$('leaveType').value = 'ANNUAL';
  context.$('reason').value = '原內容';
  var phase = 'fail';
  state.enqueue = function (payload) {
    if (phase === 'fail') {
      return { requestId: payload.requestId, status: 'FAILED', leaveId: '', errorCode: 'SUBMIT_FAILED', message: '特休餘額不足' };
    }
    if (phase === 'conflict') {
      const err = new Error('此送出要求已結束，請重新送出');
      err.code = 'REQUEST_PAYLOAD_CONFLICT';
      err.kind = 'BUSINESS';
      throw err;
    }
    return { requestId: payload.requestId, status: 'QUEUED', leaveId: '', errorCode: '', message: '' };
  };
  const failed = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(failed.status, 'FAILED');
  assert.equal(failed.message, '特休餘額不足');
  assert.match(context.$('leaveSubmitQueueText').textContent, /失敗：特休餘額不足/);
  const same = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(same.requestId, failed.requestId);
  context.$('reason').value = '改過的內容';
  phase = 'conflict';
  const conflict = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.notEqual(conflict.requestId, failed.requestId);
  assert.equal(conflict.errorCode, 'REQUEST_PAYLOAD_CONFLICT');
  assert.equal(conflict.message, '此送出要求已結束，請重新送出');
  assert.equal(conflict.requestClosed, true);
  phase = 'ok';
  const after = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.notEqual(after.requestId, conflict.requestId);
});

test('假別空白的自動儲存不呼叫後端，也不跳錯誤', async function () {
  const { context, state } = host();
  context.$('leaveType').value = '';
  state.messages.length = 0;
  assert.equal(await context.p5a108SaveDraftNow_(true), true);
  assert.equal(state.saves.length, 0);
  assert.equal(state.messages.length, 0);
  assert.equal(state.calls.some(function (row) { return row.action === 'saveLeaveDraft'; }), false);
});

test('純函式：餘額比較、未知 action、狀態清單', function () {
  const api = host().context.ABIS_LEAVE_DRAFT_SUBMIT;
  assert.equal(api.decideDefault({ balanceStatus: 'OK', annualAvailableHours: 8, annualReservedHours: 100, requestedHours: 8, hasAnnual: true, hasPersonal: true }).code, 'ANNUAL');
  assert.equal(api.decideDefault({ balanceStatus: 'OK', annualAvailableHours: 7.5, annualReservedHours: 0, requestedHours: 8, hasAnnual: true, hasPersonal: true }).code, 'PERSONAL');
  assert.equal(api.decideDefault({ balanceStatus: 'OK', annualAvailableHours: 0, requestedHours: 8, hasAnnual: true, hasPersonal: true }).code, 'PERSONAL');
  assert.equal(api.decideDefault({ balanceStatus: 'UNAVAILABLE', annualAvailableHours: null, requestedHours: 8, hasAnnual: true, hasPersonal: true }).code, '');
  assert.equal(api.interpretBalance({ annualBalance: { available: 51.5, hrConfirmed: '已確認' } }).status, 'OK');
  assert.equal(api.interpretBalance({ annualBalance: { available: 0, hrConfirmed: '無台帳' } }).status, 'UNAVAILABLE');
  assert.equal(api.interpretBalance({ __fast4Partial: true, annualBalance: { available: 0, hrConfirmed: 'DEFERRED' } }).status, 'UNAVAILABLE');
  assert.equal(api.isUnknownAction(new Error('不支援的操作')), true);
  assert.equal(api.isUnknownAction(Object.assign(new Error('請選擇假別'), { code: 'LEAVE_TYPE_REQUIRED' })), false);
  assert.deepEqual(api.normalizeStatusList({ requests: [{ requestId: 'A', status: 'SUBMITTED' }] }).map(function (row) { return row.status; }), ['SUBMITTED']);
  assert.equal(api.CONTRACT.backendPullRequest, 245);
  assert.equal(api.CONTRACT.companionPullRequest, 252);
  assert.equal(api.CONTRACT.asyncFlag, true);
  assert.equal(api.CONTRACT.pollCapMs, 60000);
  const waits = api.pollWaits();
  const cap = waits.reduce(function (sum, n) { return sum + n; }, 0);
  assert.ok(cap >= 55000 && cap <= 60000, 'poll backoff caps near 60s, got ' + cap);
  assert.equal(api.CONTRACT.statusListField, 'requests');
  assert.equal(api.estimateRequestedHours({ applicationType: 'HOURLY', startTime: '08:00', endTime: '12:00' }), 4);
  const clean = api.sanitizeQueue({ requestId: 'R', sessionToken: 'secret', pin: '123456', leave: { leaveTypeCode: 'ANNUAL', sessionToken: 'nope' } });
  assert.equal(clean.sessionToken, undefined);
  assert.equal(clean.pin, undefined);
  assert.equal(clean.leave.sessionToken, undefined);
  assert.equal(clean.leave.leaveTypeCode, 'ANNUAL');
});


test('EB-29 v4：還原的草稿已是特休、本機沒有對應的手動紀錄時視為系統預設，顯示提示與數字，時數變多改判事假', async function () {
  const { context, state, storage } = host();
  storage.set('abis_leave_type_pick_v1', JSON.stringify({ employeeId: '', draftId: 'LD-9', source: 'manual', code: '' }));
  state.available = 40;
  state.requestHours = 8;
  state.draft = { draftId: 'LD-9', version: 9, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /已預設為特休，請確認假別/);
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 8 HR/);
  assert.equal(state.saves.length, 0, '只重新判斷、結果相同時不寫草稿');
  state.requestHours = 120;
  context.$('startDate').value = '2026-12-30';
  context.$('endDate').value = '2027-01-20';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'PERSONAL');
  assert.equal(state.lastDefaultPayload.endDate, '2027-01-20');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /已預設為事假/);
  assert.equal(state.saves[state.saves.length - 1].leaveTypeCode, 'PERSONAL');
});

test('EB-29 v4：還原的草稿是其他假別（只可能是員工選的）維持手動，日期改變不改判', async function () {
  const { context, state } = host();
  state.available = 0;
  state.draft = { draftId: 'LD-14', version: 14, payload: { leaveTypeCode: 'SICK', applicationType: 'FULL', startDate: '2026-12-30', endDate: '2027-01-22' } };
  await context.p5a108LoadDraft_(true);
  context.$('endDate').value = '2027-01-23';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'SICK');
  assert.equal(context.$('leaveTypeRequiredHint').hidden, true);
});

test('EB-29 v5：員工清成空白的假別在 @195 存不進伺服器時，同版本重開還原本機空白的表單，並重新套用系統預設（不被舊假別蓋回、也不維持空白）', async function () {
  const { context, state } = host();
  state.available = 40;
  state.requestHours = 8;
  state.draft = { draftId: 'LD-14', version: 14, payload: { leaveTypeCode: 'SICK', applicationType: 'FULL', startDate: '2026-12-30', endDate: '2027-01-22', reason: 'r' } };
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'SICK');
  context.$('leaveType').value = '';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  context.$('startDate').value = '2026-11-25';
  context.$('endDate').value = '2026-11-25';
  context.p5a108DraftDirty = true;
  assert.equal(await context.p5a108SaveDraftNow_(true), true);
  assert.equal(state.saves.length, 0, '@195 不接受空白假別，不呼叫 saveLeaveDraft');
  context.$('leaveType').value = 'SICK';
  context.$('startDate').value = '';
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.equal(context.$('startDate').value, '2026-11-25', '空白期間改過的日期要還原');
  assert.equal(context.$('leaveType').value, 'ANNUAL', '空白 + 有日期 → 系統預設，不是舊的 SICK');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /已預設為特休，請確認假別/);
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 8 HR/);
  assert.equal(state.lastDefaultPayload.startDate, '2026-11-25');
  assert.equal(state.saves[state.saves.length - 1].leaveTypeCode, 'ANNUAL');
  state.draft.version = 15;
  state.draft.payload.leaveTypeCode = 'SICK';
  context.$('leaveType').value = '';
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.equal(context.$('leaveType').value, 'SICK', '伺服器有更新版本（其他裝置）時以伺服器為準');
  assert.equal(context.$('startDate').value, '2026-12-30');
});

test('EB-29 v5：員工把假別清空後，只清空不改別的維持空白；一改日期就帶入系統預設（特休夠→特休，不夠→事假），並顯示 X／Y 小時', async function () {
  const { context, state } = host();
  state.available = 40;
  state.draft = { draftId: 'LD-15', version: 15, payload: { leaveTypeCode: 'SICK', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'SICK', '伺服器還原的 SICK 是員工選的，維持原樣');
  assert.equal(context.$('leaveTypeRequiredHint').hidden, true);
  context.$('leaveType').value = '';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, '', '只清空：員工可能正要自己選，不自動帶入');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  assert.equal(state.calls.some(function (row) { return row.action === 'leaveDefaultType'; }), false);
  state.requestHours = 128;
  context.$('startDate').value = '2026-12-30';
  context.$('endDate').value = '2027-01-20';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'PERSONAL');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /已預設為事假，請確認假別/);
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 128 HR/);
  assert.equal(state.saves[state.saves.length - 1].leaveTypeCode, 'PERSONAL');
  context.$('leaveType').value = '';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  state.requestHours = 8;
  context.$('startDate').value = '2026-11-26';
  context.$('endDate').value = '2026-11-26';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 8 HR/);
});

test('EB-29 v5：清空後員工自己選了假別，仍在路上的系統預設不能蓋掉；選好之後日期改變也不再改判', async function () {
  const { context, state } = host();
  state.available = 40;
  state.draft = { draftId: 'LD-15', version: 15, payload: { leaveTypeCode: 'SICK', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  context.$('leaveType').value = '';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  const original = state.defaultType;
  state.defaultType = function (payload) {
    return new Promise(function (resolve) { setTimeout(function () { resolve(original(payload)); }, 60); });
  };
  context.$('startDate').value = '2026-11-27';
  context.$('endDate').value = '2026-11-27';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(function (resolve) { setTimeout(resolve, 20); });
  context.$('leaveType').value = 'FAMILY_CARE';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(function (resolve) { setTimeout(resolve, 150); });
  assert.equal(context.$('leaveType').value, 'FAMILY_CARE');
  assert.equal(context.$('leaveTypeRequiredHint').hidden, true);
  context.$('endDate').value = '2026-11-30';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.equal(context.$('leaveType').value, 'FAMILY_CARE');
});

test('EB-29 v5：清空後想自己選，在還沒選之前剛好回來的系統預設不會把選單填回去', async function () {
  const { context, state } = host();
  state.available = 40;
  state.draft = { draftId: 'LD-16', version: 3, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  const original = state.defaultType;
  state.defaultType = function (payload) {
    return new Promise(function (resolve) { setTimeout(function () { resolve(original(payload)); }, 60); });
  };
  context.$('endDate').value = '2026-11-26';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(function (resolve) { setTimeout(resolve, 20); });
  context.$('leaveType').value = '';
  context.$('leaveType').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(function (resolve) { setTimeout(resolve, 200); });
  assert.equal(context.$('leaveType').value, '', '員工剛清空，晚到的結果作廢');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
});

test('EB-29 v4：重新判斷時 leaveDefaultType 失敗，不清掉系統帶入的假別，改顯示提醒', async function () {
  const { context, state } = host();
  state.available = 192;
  await context.p5a108LoadDraft_(true);
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  state.defaultMode = 'throw';
  state.defaultError = '公司行事曆尚未建立 2027-01-04，請聯絡HR';
  await context.ABIS_LEAVE_DRAFT_SUBMIT.recomputeIfSystem();
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  assert.match(state.statuses[state.statuses.length - 1], /無法重新判斷特休是否足夠（公司行事曆尚未建立 2027-01-04/);
});


test('EB-29 v6：送出狀態文字（已送出／失敗／送出中）依介面語言顯示，泰文與越南文不再出現中文', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const han = /[\u4e00-\u9fff]/;
  assert.equal(api.bannerText({ status: 'SUBMITTED', leaveId: 'L1' }), '已送出 L1');
  assert.equal(api.bannerText({ status: 'SENDING' }), '送出中');
  assert.equal(api.bannerText({ status: 'QUEUED' }), '已送出，處理中');
  assert.match(api.bannerText({ status: 'PROCESSING', pollPaused: true }), /假單清單/);
  ['TH', 'VI'].forEach(function (lang) {
    context.currentLang = lang;
    ['SUBMITTED', 'SENDING', 'FAILED', 'QUEUED'].forEach(function (status) {
      const text = api.bannerText({ status: status, leaveId: 'L1' });
      assert.ok(text && !han.test(text), lang + ' ' + status + ' 不應含中文：' + text);
    });
    const paused = api.bannerText({ status: 'QUEUED', pollPaused: true });
    assert.ok(paused && !han.test(paused), lang + ' still-processing 不應含中文：' + paused);
    assert.ok(!han.test(api.uiText('retryBtn')) && !han.test(api.uiText('queued')));
  });
  context.currentLang = 'TH';
  assert.match(api.bannerText({ status: 'SUBMITTED', leaveId: 'L1' }), /L1/);
});

test('EB-29 v6：改日期時 X（特休可用）維持顯示，Y（本次）先顯示計算中，等後端回來再換成新數字', async function () {
  const { context, state } = host();
  state.available = 40;
  state.requestHours = 8;
  state.draft = { draftId: 'LD-21', version: 21, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 8 HR/);
  state.requestHours = 16;
  context.$('endDate').value = '2026-11-26';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  const during = context.$('leaveTypeRequiredHint').textContent;
  assert.match(during, /特休可用 40 HR／本次 計算中/, '改日期當下就標示計算中，不顯示舊的 8 HR：' + during);
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 16 HR/);
});

test('EB-29 v6：同一份草稿再開一次時，上次判斷的 X／Y 不會先消失（不閃爍）', async function () {
  const { context, state } = host();
  state.available = 40;
  state.requestHours = 8;
  state.draft = { draftId: 'LD-22', version: 22, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /本次 8 HR/);
  const seen = [];
  const sel = context.$('leaveTypeRequiredHint');
  const timer = setInterval(function () { seen.push(sel.textContent); }, 0);
  await context.p5a108LoadDraft_(true);
  clearInterval(timer);
  seen.push(sel.textContent);
  assert.ok(seen.every(function (text) { return /特休可用 40 HR／本次 8 HR/.test(text); }), '重開過程每個時間點都有 X／Y：' + JSON.stringify(seen.slice(0, 5)));
});

test('EB-29 v6：送出狀態橫幅的插入位置是頂端返回列（rc2InnerTopbar）之後（原始碼檢查；瀏覽器實測見 DIAG_v6.md）', function () {
  const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'assets', 'ess-20261214-leave-draft-submit', 'leave-draft-submit.js'), 'utf8');
  assert.match(source, /topbar\.nextSibling : \(host\.firstChild \|\| null\)/);
  assert.equal(/host\.insertBefore\(banner, host\.firstChild \|\| null\)/.test(source), false);
});


test('EB-29 v7：改成前半班時後端算不出時數（RPC 失敗），X（特休可用）保留、Y 顯示 —，不再整段括號消失；狀態列仍說明原因', async function () {
  const { context, state } = host();
  state.available = 40;
  state.requestHours = 8;
  state.draft = { draftId: 'LD-31', version: 31, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-25' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 8 HR/);
  state.defaultMode = 'throw';
  state.defaultError = '班別半日時數尚未設定';
  state.statuses.length = 0;
  context.$('endDate').value = '2026-11-26';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 —/, '失敗時保留 X，Y 以 — 表示：' + context.$('leaveTypeRequiredHint').textContent);
  assert.match(state.statuses[state.statuses.length - 1], /班別半日時數尚未設定/);
  state.defaultMode = 'ok';
  state.requestHours = 16;
  context.$('endDate').value = '2026-11-27';
  context.$('endDate').dispatchEvent(new Event('change', { bubbles: true }));
  await settle();
  assert.match(context.$('leaveTypeRequiredHint').textContent, /特休可用 40 HR／本次 24 HR|特休可用 40 HR／本次 16 HR/);
});

test('EB-29 v7：成功提示的狀態碼與時數依語言顯示（SUBMITTED 不再是英文原文，缺時數時不留空）', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const han = /[\u4e00-\u9fff]/;
  context.currentLang = 'TH';
  const th = api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', leave: { applicationType: 'FIRST_HALF' } });
  assert.equal(th.status, 'ส่งแล้ว');
  assert.equal(th.hours, 4);
  assert.ok(!han.test(th.status));
  context.currentLang = 'VI';
  assert.equal(api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', leave: {} }).status, 'Đã gửi');
  assert.equal(api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', leave: {} }).hours, '—');
  context.currentLang = 'ZH';
  assert.equal(api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', hours: 8, leave: {} }).status, '已送出');
  assert.equal(api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', serverStatus: '待主管', hours: 8, leave: {} }).status, '待主管', '後端回的業務狀態維持原樣，由 bundle 的 statusLabel 翻譯');
  assert.equal(api.submittedFake({ leaveId: 'L1', status: 'SUBMITTED', hours: 8, leave: {} }).hours, 8);
});

test('EB-29 v7：撤回確認框與檢視視窗寫死在 HTML 裡的 取消／確定撤回／關閉 依語言翻譯', function () {
  const { context, document } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  ['p4a14ConfirmCancel', 'p4a14ConfirmOk'].forEach(function (id) {
    const node = document.createElement('button');
    node.id = id;
    node.textContent = id === 'p4a14ConfirmOk' ? '確定撤回' : '取消';
    document.body.appendChild(node);
  });
  context.currentLang = 'TH';
  api.translateStaticText();
  assert.equal(context.$('p4a14ConfirmCancel').textContent, 'ยกเลิก');
  assert.equal(context.$('p4a14ConfirmOk').textContent, 'ยืนยันถอน');
  context.currentLang = 'VI';
  api.translateStaticText();
  assert.equal(context.$('p4a14ConfirmOk').textContent, 'Xác nhận rút');
  context.currentLang = 'ZH';
  api.translateStaticText();
  assert.equal(context.$('p4a14ConfirmOk').textContent, '確定撤回');
});

test('EB-29 v7：已送出超過 10 分鐘的本機紀錄不再顯示成橫幅（登入後殘留舊假單）；進行中的紀錄不受影響', function () {
  const { context, storage } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const row = function (status, ageMs) {
    return JSON.stringify({ requestId: 'R-' + status, status: status, leaveId: 'F4DD', employeeId: 'B09706', createdAt: Date.now() - ageMs, updatedAt: Date.now() - ageMs, leave: {} });
  };
  storage.set('abis_leave_submit_queue_v1:B09706', row('SUBMITTED', 60 * 60 * 1000));
  assert.equal(api.readQueue(), null);
  assert.equal(storage.has('abis_leave_submit_queue_v1:B09706'), false, '過期的已送出紀錄會被清掉');
  storage.set('abis_leave_submit_queue_v1:B09706', row('SUBMITTED', 60 * 1000));
  assert.equal(api.readQueue().status, 'SUBMITTED');
  storage.set('abis_leave_submit_queue_v1:B09706', row('QUEUED', 60 * 60 * 1000));
  assert.equal(api.readQueue().status, 'QUEUED');
});

test('EB-29 v7：登入後沒有本機紀錄時，伺服器最新一筆已完成／已撤回的假單不會被撿回來當橫幅；只接手進行中的', async function () {
  const { context, state, storage } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  state.status = function () { return { requests: [{ requestId: 'OLD', status: 'SUBMITTED', leaveId: 'F4DD' }] }; };
  storage.delete('abis_leave_submit_queue_v1');
  storage.delete('abis_leave_submit_queue_v1:B09706');
  await api.resume();
  assert.equal(storage.has('abis_leave_submit_queue_v1'), false, '已完成的舊紀錄不寫入本機');
  assert.equal(storage.has('abis_leave_submit_queue_v1:B09706'), false, '已完成的舊紀錄不寫入本機');
  const second = host();
  second.state.status = function () { return { requests: [{ requestId: 'OLD', status: 'SUBMITTED', leaveId: 'F4DD' }, { requestId: 'NEW', status: 'PROCESSING', leaveId: '' }] }; };
  await second.context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
  await settle();
  assert.equal(JSON.parse(second.storage.get('abis_leave_submit_queue_v1:B09706')).requestId, 'NEW');
  assert.equal(second.storage.has('abis_leave_submit_queue_v1'), false);
});

test('EB-29 v7：開著請假表單時 body 被改回 home-view（bundle 的 paintShell／enterApp），頂端返回列的 inner-view 會被補回；表單關閉或已登出時不動', function () {
  const { context, document } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const body = document.body;
  body.classList.add('home-view');
  assert.equal(api.ensureInnerView(), true);
  assert.equal(body.classList.contains('inner-view'), true);
  assert.equal(body.classList.contains('home-view'), false);
  assert.equal(api.ensureInnerView(), false, '已經正確時不重複動作');
  body.classList.remove('inner-view');
  body.classList.add('home-view');
  context.$('leaveForm').classList.add('hide');
  assert.equal(api.ensureInnerView(), false, '表單關閉（回首頁）時不補');
  context.$('leaveForm').classList.remove('hide');
  context.$('app').classList.add('hide');
  assert.equal(api.ensureInnerView(), false, 'app 隱藏（登出／登入頁）時不補');
  assert.equal(body.classList.contains('inner-view'), false);
});


test('EB-29 v8：放棄草稿進行中，表單先清空；此時重開（getLeaveDraft 仍回舊草稿）不會把舊日期載回來；放棄完成後假別是空白、pick 與 localStorage 都清掉', async function () {
  const { context, state, storage } = host();
  state.available = 40;
  state.draft = { draftId: 'LD-41', version: 41, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-26' } };
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.equal(context.$('leaveType').value, 'ANNUAL');
  assert.ok(storage.get('abis_leave_type_pick_v1'), '放棄前有 pick');
  let release;
  state.discardGate = new Promise(function (resolve) { release = resolve; });
  const pending = context.p5a108DiscardLeaveDraft_();
  await settle();
  assert.equal(context.$('startDate').value, '', '放棄進行中先清空日期，不再顯示舊日期');
  assert.equal(context.$('leaveType').value, '');
  const saved = state.draft;
  const reopened = await context.p5a108LoadDraft_(true);
  assert.equal(reopened, null, '放棄進行中重開：不載入伺服器上還沒作廢的舊草稿');
  assert.equal(context.$('startDate').value, '');
  state.draft = saved;
  release();
  await pending;
  await settle();
  assert.equal(context.$('leaveType').value, '', '放棄完成後假別是空白（不是 ANNUAL／PERSONAL）');
  assert.equal(storage.has('abis_leave_type_pick_v1'), false);
  assert.equal(storage.has('abis_leave_draft_blank_v1'), false);
  state.draft = null;
  state.defaultMode = 'throw'; // 後端 calculateLeave_ 對空日期丟「請假日期錯誤」
  state.defaultError = '請假日期錯誤';
  await context.p5a108LoadDraft_(true);
  await settle();
  assert.equal(context.$('leaveType').value, '', '新草稿：沒有日期時維持空白（預設要等填了日期才帶入，和第一次開表單一樣）');
});

test('EB-29 v8：放棄草稿失敗（草稿仍在）時，原本填的內容與假別會還原', async function () {
  const { context, state } = host();
  state.available = 40;
  state.draft = { draftId: 'LD-42', version: 42, payload: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-11-25', endDate: '2026-11-26', reason: '家事' } };
  await context.p5a108LoadDraft_(true);
  context.$('reason').value = '家事';
  await settle();
  state.discardOk = false;
  await context.p5a108DiscardLeaveDraft_();
  assert.equal(context.p5a108DraftId, 'LD-42');
  assert.equal(context.$('startDate').value, '2026-11-25');
  assert.equal(context.$('endDate').value, '2026-11-26');
  assert.equal(context.$('reason').value, '家事');
  assert.equal(context.$('leaveType').value, 'ANNUAL');
});

test('EB-29 v8：頁尾規則說明的「半日」等單位與全形標點在泰文／越南文改成當地文字；中文不動', function () {
  const api = host().context.ABIS_LEAVE_DRAFT_SUBMIT;
  const han = /[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef]/;
  const src = 'หน่วย：小時/半日；ขั้นต่ำ：2。สำนักงานใช้ปฏิทินบริษัท';
  const th = api.localizeRuleText(src, 'TH');
  assert.ok(!han.test(th), th);
  assert.match(th, /หน่วย: ชั่วโมง\/ครึ่งวัน; ขั้นต่ำ: 2\. สำนักงาน/);
  const vi = api.localizeRuleText('Đơn vị：整日/前半班；Tối thiểu：1。Văn phòng', 'VI');
  assert.ok(!han.test(vi), vi);
  assert.equal(api.localizeRuleText(src, 'ZH'), src);
  assert.equal(api.localizeRuleText('Unit: hours; min: 2', 'TH'), 'Unit: hours; min: 2');
});

test('EB-29 v8：我的假單（leaves）開著、body 被 bundle 改回 home-view（撤回後 call(home) → paintShell）時，補回 inner-view 讓返回列顯示', function () {
  const { context, document } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const leaves = document.createElement('section');
  leaves.id = 'leaves';
  document.getElementById('app').appendChild(leaves);
  context.$('leaveForm').classList.add('hide');
  document.body.classList.add('home-view');
  assert.equal(api.ensureInnerView(), true);
  assert.equal(document.body.classList.contains('inner-view'), true);
  assert.equal(document.body.classList.contains('home-view'), false);
  leaves.classList.add('hide');
  document.body.classList.remove('inner-view');
  document.body.classList.add('home-view');
  assert.equal(api.ensureInnerView(), false, '兩個區塊都關閉（回首頁）時不補');
});


function addNode(context, id, hidden) {
  const node = context.document.createElement('div');
  node.id = id;
  if (hidden) node.classList.add('hide');
  context.$('app').appendChild(node);
  return node;
}

test('EB-29 v9：第一次送出還在路上（後端 enqueue 很慢）時，橫幅只顯示「送出中」，不附「再試一次」按鈕；結果未知（TRANSPORT）才出現按鈕', async function () {
  const { context, state } = host();
  const buttons = [];
  const baseCreate = context.document.createElement;
  context.document.createElement = function (tag) {
    const node = baseCreate(tag);
    if (String(tag).toLowerCase() === 'button') buttons.push(node);
    return node;
  };
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-14';
  let release;
  state.enqueue = function () {
    return new Promise(function (resolve, reject) {
      release = function () {
        const err = new Error('timeout');
        err.kind = 'TRANSPORT';
        reject(err);
      };
    });
  };
  const pending = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  for (var i = 0; i < 50 && typeof release !== 'function'; i++) await Promise.resolve();
  assert.equal(typeof release, 'function');
  assert.equal(buttons.length, 0, '第一次送出進行中不應建立重試按鈕');
  assert.equal(context.$('leaveSubmitQueueText').textContent, '送出中');
  release();
  const rec = await pending;
  assert.equal(rec.status, 'SENDING');
  assert.equal(buttons.length >= 1, true, '嘗試結束但結果未知時，顯示手動重試按鈕');
  assert.equal(buttons[buttons.length - 1].id, 'leaveSubmitQueueRetry');
});

test('EB-29 v9：本機紀錄是 SENDING 但沒有請求在跑（例如重新載入後）時仍顯示重試按鈕；FAILED 一律顯示', function () {
  const { context } = host();
  const buttons = [];
  const baseCreate = context.document.createElement;
  context.document.createElement = function (tag) {
    const node = baseCreate(tag);
    if (String(tag).toLowerCase() === 'button') buttons.push(node);
    return node;
  };
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  context.localStorage.setItem('abis_leave_submit_queue_v1:B09706', JSON.stringify({ requestId: 'WEB-SUBMIT-x', status: 'SENDING', leave: {}, createdAt: Date.now(), updatedAt: Date.now(), employeeId: 'B09706' }));
  api.renderBanner({ requestId: 'WEB-SUBMIT-x', status: 'SENDING' });
  assert.equal(buttons.length, 1);
  api.renderBanner({ requestId: 'WEB-SUBMIT-x', status: 'FAILED', message: 'x' });
  assert.equal(buttons.length, 2);
  api.renderBanner({ requestId: 'WEB-SUBMIT-x', status: 'QUEUED' });
  assert.equal(buttons.length, 2, 'QUEUED 不顯示按鈕');
});

test('EB-34：換畫面立即清掉成功提示、警告與錯誤，不再等 2.5 秒，也不把進行中的面板留在下一個畫面', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const op = addNode(context, 'opStatus');
  const msg = addNode(context, 'msg');
  context.finishOperationSuccess_(1, 'เข้าสู่ระบบ');
  context.message('ถอนแล้ว', 'success');
  context.hideAppSections();
  assert.equal(op.classList.contains('hide'), true, '剛畫出的成功提示在換頁立即清除');
  assert.equal(msg.innerHTML, '');
  context.message('代理人不可用', 'warning');
  context.message('失敗', 'error');
  assert.equal(api.clearStaleNotices(Date.now()), 1);
  assert.equal(msg.innerHTML, '');
  context.finishOperationSuccess_(2, 'x');
  op.classList.remove('success');
  op.classList.add('error');
  assert.equal(api.clearStaleNotices(Date.now()), 1);
  assert.equal(op.classList.contains('hide'), true);
});

test('EB-34：hideAppSections 會呼叫清除，剛畫出的成功提示與警告都不會跟到下一個畫面', function () {
  const { context, state } = host();
  const op = addNode(context, 'opStatus');
  const msg = addNode(context, 'msg');
  context.finishOperationSuccess_(1, 'เข้าสู่ระบบ');
  context.message('請稍後', 'warning');
  context.hideAppSections();
  assert.equal(state.nav, 1, '原本的 hideAppSections 仍會執行');
  assert.equal(op.classList.contains('hide'), true);
  assert.equal(msg.innerHTML, '');
});

test('EB-29 v9：撤回後 我的假單 只剩「無資料」時，會再向 bundle 要一次正常重新整理（唯讀）；有資料或不在清單頁時不動；撤回的本機橫幅仍會清掉', async function () {
  const { context, state, storage } = host();
  context.ABIS_LEAVE_HEAL_DELAY_MS = 0;
  const leaves = addNode(context, 'leaves');
  const list = addNode(context, 'leaveList');
  list.textContent = '暫無資料';
  storage.set('abis_leave_submit_queue_v1:B09706', JSON.stringify({ requestId: 'WEB-SUBMIT-w', status: 'SUBMITTED', leaveId: '909E', leave: {}, createdAt: Date.now(), updatedAt: Date.now(), employeeId: 'B09706' }));
  await context.withdrawLeave('909E');
  await settle();
  assert.equal(state.refreshLeaves, 1);
  assert.equal(storage.has('abis_leave_submit_queue_v1:B09706'), false, '撤回的假單本機橫幅被清掉');
  // list has rows -> no refresh
  list.textContent = '909E 已撤回';
  await context.withdrawLeave('x');
  await settle();
  assert.equal(state.refreshLeaves, 1);
  // not on the list page -> no refresh
  list.textContent = '暫無資料';
  leaves.classList.add('hide');
  await context.withdrawLeave('x');
  await settle();
  assert.equal(state.refreshLeaves, 1);
});

test('EB-29 v9：這版仍不含登入／工作階段相關程式碼，Release Set 不變', function () {
  assert.doesNotMatch(source, /abis_session|localStorage\.removeItem\('abis_session|action:\s*'login'|call\('logout'/);
  assert.equal(manifest.releaseSet, 'ABIS_ESS_PHASE1A_RC1_33_PROD_20261018_V153');
});


function receiptNode(context) {
  const login = context.document.createElement('section');
  login.id = 'login';
  login.classList.add('hide');
  context.$('app').appendChild(login);
  return login;
}

test('EB-34：舊後端沒有 PERF-6 時，成功收據換頁立即隱藏、8 秒後也會自己消失；retry 保留', async function () {
  const { context } = host();
  receiptNode(context);
  context.ABIS_RECEIPT_CLEAR_MS = 40;
  context.perf6PaintReceipt_('withdraw');
  const el = context.$('perf6Receipt');
  assert.equal(el.textContent, 'ถอนแล้ว');
  context.hideAppSections();
  assert.equal(el.classList.contains('hide'), true, '剛畫出的成功收據在換頁立即隱藏');
  context.perf6PaintReceipt_('withdraw');
  assert.equal(el.classList.contains('hide'), false);
  el.setAttribute('data-perf6-state', 'retry');
  context.hideAppSections();
  assert.equal(el.classList.contains('hide'), false, 'retry 換頁保留');
  context.perf6PaintReceipt_('withdraw');
  await wait(70);
  assert.equal(el.classList.contains('hide'), true, '8 秒（測試縮短）後自動隱藏成功收據');
});

test('EB-34：登出立即清掉成功收據與警告，retry 保留，舊的 8 秒計時器不會清掉重新登入後的新收據', async function () {
  const { context, state } = host();
  receiptNode(context);
  context.ABIS_RECEIPT_CLEAR_MS = 80;
  const msg = addNode(context, 'msg');
  context.perf6PaintReceipt_('withdraw');
  const el = context.$('perf6Receipt');
  context.message('代理人不可用', 'warning');
  context.showLogin();
  assert.equal(state.loginShown, 1, '原本的 showLogin 仍會執行');
  assert.equal(el.classList.contains('hide'), true);
  assert.equal(msg.innerHTML, '');
  context.perf6PaintReceipt_('withdraw');
  el.setAttribute('data-perf6-state', 'retry');
  context.showLogin();
  assert.equal(el.classList.contains('hide'), false, 'retry 登出保留');
  context.perf6PaintReceipt_('withdraw');
  await wait(50);
  context.showLogin();
  await Promise.resolve();
  context.perf6PaintReceipt_('withdraw');
  await wait(50);
  assert.equal(el.classList.contains('hide'), false, '上一筆登入的計時器不能清掉新收據');
  await wait(50);
  assert.equal(el.classList.contains('hide'), true);
});

test('EB-34：換頁會清掉警告與錯誤的 #msg，以及進行中或失敗的 #opStatus', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const msg = addNode(context, 'msg');
  const op = addNode(context, 'opStatus');
  context.message('代理人不可用', 'warning');
  op.classList.add('error');
  op.textContent = '失敗';
  assert.equal(api.clearStaleNotices(Date.now()), 2);
  assert.equal(msg.innerHTML, '');
  assert.equal(op.classList.contains('hide'), true);
});

// ── EB34-SPECIAL-120-20261219-R5：五案歷史追溯 ID 延續性測試（保留基線逐字名稱與原始操作，於 #66 候選實碼驗證 EB-34 適用斷言與邊界；未將過時 EB-29 行為帶回產品）──
test('EB-29 v9：換畫面時清掉已過時的成功提示（#opStatus 成功面板、#msg 成功／資訊 toast）；剛產生的（送出成功後立刻開清單）與警告／錯誤／進行中的不動', function () {
  // 追溯對照（原基線 main@a30dfd9 L1131）：
  // - 保留原操作與斷言：過時成功提示（#opStatus、#msg）於 clearStaleNotices(Date.now() + 5000) 清除回傳 2 並隱藏／清空。
  // - EB-34 取代之過時斷言：不再保留 2.5 秒寬限期（hideAppSections 立即清除剛畫出提示），且警告／錯誤 #msg 與失敗／進行中 #opStatus 亦於換頁清除以免污染下一畫面。
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const op = addNode(context, 'opStatus');
  const msg = addNode(context, 'msg');
  context.finishOperationSuccess_(1, 'เข้าสู่ระบบ');
  context.message('ถอนแล้ว', 'success');
  assert.equal(op.classList.contains('hide'), false, '換頁前 #opStatus 須可見');
  assert.match(msg.innerHTML, /ถอนแล้ว/, '換頁前 #msg 成功提示須可見');
  // 原操作 1：剛畫出後立刻 hideAppSections()（EB-34：立即清除，不留 2.5 秒寬限）
  context.hideAppSections();
  assert.equal(op.classList.contains('hide'), true, 'EB-34：換頁立即隱藏 #opStatus');
  assert.equal(msg.innerHTML, '', 'EB-34：換頁立即清空 #msg');
  // 原操作 2：重畫成功提示並驗證可見前提，再呼叫 clearStaleNotices(Date.now() + 5000)（保留斷言）
  context.finishOperationSuccess_(1, 'เข้าสู่ระบบ');
  context.message('ถอนแล้ว', 'success');
  assert.equal(op.classList.contains('hide'), false, '清除前 #opStatus 須可見');
  assert.match(msg.innerHTML, /ถอนแล้ว/, '清除前 #msg 須可見');
  assert.equal(api.clearStaleNotices(Date.now() + 5000), 2);
  assert.equal(op.classList.contains('hide'), true);
  assert.equal(msg.innerHTML, '');
  // 原操作 3：警告／錯誤 #msg（EB-34：換頁一併清除，不污染下一頁）
  context.message('代理人不可用', 'warning');
  context.message('失敗', 'error');
  assert.match(msg.innerHTML, /失敗/, '清除前錯誤 #msg 須可見');
  assert.equal(api.clearStaleNotices(Date.now() + 5000), 1);
  assert.equal(msg.innerHTML, '');
  // 原操作 4：失敗／進行中 #opStatus（EB-34：換頁一併隱藏）
  context.finishOperationSuccess_(2, 'x');
  op.classList.remove('success');
  op.classList.add('error');
  assert.equal(op.classList.contains('hide'), false, '清除前錯誤 #opStatus 須可見');
  assert.equal(api.clearStaleNotices(Date.now() + 5000), 1);
  assert.equal(op.classList.contains('hide'), true);
});

test('EB-29 v9：hideAppSections（任何換畫面）會呼叫清除，已過時的成功提示不會跟到下一個畫面', function () {
  // 追溯對照（原基線 main@a30dfd9 L1159）：
  // - 保留原操作與斷言：驗證可見前提、模擬 +8000ms 後呼叫 hideAppSections()，原本的 hideAppSections 仍執行（state.nav === 1）且過時成功提示（#opStatus、#msg）被清除不會跟到下一畫面。
  const { context, state } = host();
  const op = addNode(context, 'opStatus');
  const msg = addNode(context, 'msg');
  context.finishOperationSuccess_(1, 'เข้าสู่ระบบ');
  context.message('ถอนแล้ว', 'success');
  assert.equal(op.classList.contains('hide'), false, '換頁前 #opStatus 須可見');
  assert.match(msg.innerHTML, /ถอนแล้ว/, '換頁前 #msg 須可見');
  const realNow = Date.now;
  const fake = Date.now() + 8000;
  context.Date = { now: function () { return fake; } };
  try {
    context.hideAppSections();
    assert.equal(state.nav, 1, '原本的 hideAppSections 仍會執行');
    assert.equal(op.classList.contains('hide'), true);
    assert.equal(msg.innerHTML, '');
  } finally {
    context.Date = { now: realNow };
  }
});

test('EB-29 v10：撤回後的 perf6 收據（#perf6Receipt「ถอนแล้ว」）在換畫面時，若已超過 2.5 秒就隱藏；剛畫出的不隱藏；retry 狀態不隱藏', async function () {
  // 追溯對照（原基線 main@a30dfd9 L1210）：
  // - 保留原操作與斷言：撤回收據內容「ถอนแล้ว」、延時 +6000ms 換頁隱藏、重繪後重新可見、retry 狀態換頁保留。
  // - EB-34 取代之過時斷言：剛畫出的成功收據於換頁立即隱藏（不再保留 2.5 秒），並具 8 秒（測試縮短）自動隱藏邊界。
  const { context } = host();
  receiptNode(context);
  context.ABIS_RECEIPT_CLEAR_MS = 40;
  context.perf6PaintReceipt_('withdraw');
  const el = context.$('perf6Receipt');
  assert.equal(el.textContent, 'ถอนแล้ว');
  assert.equal(el.classList.contains('hide'), false, '換頁前撤回收據須可見');
  context.hideAppSections();
  assert.equal(el.classList.contains('hide'), true, 'EB-34：剛畫出的成功收據於換頁立即隱藏');
  const realNow = Date.now;
  const baseNow = realNow();
  const later = baseNow + 6000;
  Date.now = function () { return baseNow; };
  try {
    // R5-QA-LAG-01：在基準時間重繪同一筆撤回收據，確認可見
    context.perf6PaintReceipt_('withdraw');
    assert.equal(el.textContent, 'ถอนแล้ว');
    assert.equal(el.classList.contains('hide'), false, '基準時間重繪後撤回收據須可見');
    // 之後不再重繪；只把時間推進 +6000 ms，讓同一筆收據實際變為過時
    Date.now = function () { return later; };
    assert.equal(Date.now() - baseNow, 6000);
    assert.equal(el.classList.contains('hide'), false, '延時 +6000ms 後、切頁前，過時收據仍可見');
    context.hideAppSections();
    assert.equal(el.classList.contains('hide'), true, '過時（+6000ms）的收據在換畫面時隱藏');
    context.perf6PaintReceipt_('withdraw');
    assert.equal(el.classList.contains('hide'), false, '再次重繪後收據須可見');
    el.setAttribute('data-perf6-state', 'retry');
    Date.now = function () { return later + 6000; };
    context.hideAppSections();
    assert.equal(el.classList.contains('hide'), false, 'retry 狀態保留');
  } finally {
    Date.now = realNow;
  }
  context.perf6PaintReceipt_('withdraw');
  assert.equal(el.classList.contains('hide'), false, '自動清除計時前收據須可見');
  await wait(70);
  assert.equal(el.classList.contains('hide'), true, 'EB-34：自動清除逾時後隱藏成功收據');
});

test('EB-29 v10：顯示登入畫面（登出後）時，收據一律隱藏，即使剛畫出', async function () {
  // 追溯對照（原基線 main@a30dfd9 L1237）：
  // - 保留原操作與斷言：剛畫出撤回收據後呼叫 showLogin()，原本的 showLogin 仍執行（state.loginShown === 1）且成功收據立即隱藏。
  // - EB-34 補充邊界：區分 retry 狀態於登出保留，且登出後舊的 8 秒計時器不會清掉重新登入後的新收據。
  const { context, state } = host();
  receiptNode(context);
  context.ABIS_RECEIPT_CLEAR_MS = 80;
  context.perf6PaintReceipt_('withdraw');
  const el = context.$('perf6Receipt');
  assert.equal(el.textContent, 'ถอนแล้ว');
  assert.equal(el.classList.contains('hide'), false, '登出前撤回收據須可見');
  context.showLogin();
  assert.equal(state.loginShown, 1, '原本的 showLogin 仍會執行');
  assert.equal(el.classList.contains('hide'), true, '登出後成功收據立即隱藏');
  // EB-34 邊界：retry 保留
  context.perf6PaintReceipt_('withdraw');
  assert.equal(el.classList.contains('hide'), false, 'retry 設定前收據須可見');
  el.setAttribute('data-perf6-state', 'retry');
  context.showLogin();
  assert.equal(el.classList.contains('hide'), false, 'EB-34：retry 狀態於登出後保留');
  // EB-34 邊界：新舊計時器隔離
  context.perf6PaintReceipt_('withdraw');
  assert.equal(el.classList.contains('hide'), false);
  await wait(50);
  context.showLogin();
  await Promise.resolve();
  context.perf6PaintReceipt_('withdraw');
  assert.equal(el.classList.contains('hide'), false, '重新登入後新收據須可見');
  await wait(50);
  assert.equal(el.classList.contains('hide'), false, '舊登入計時器不可清掉新收據');
  await wait(50);
  assert.equal(el.classList.contains('hide'), true, '新收據於自身計時屆滿後隱藏');
});

test('EB-29 v10：換畫面時仍不清掉警告／錯誤的 #msg 與進行中的 #opStatus（v9 行為不變）', function () {
  // 追溯對照（原基線 main@a30dfd9 L1247）：
  // - 原操作保留：建立 #msg 警告／錯誤與 #opStatus 進行中／失敗面板並驗證可見前提，再執行 clearStaleNotices(Date.now() + 9000)。
  // - EB-34 取代之過時斷言：原 v9/v10 保留警告／錯誤與進行中面板不清除；EB-34 改為換頁一併清除（回傳 2、清空 #msg、隱藏 #opStatus）以免污染下一頁，同時保留 retry 收據能力。
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  receiptNode(context);
  const msg = context.document.createElement('div');
  msg.id = 'msg';
  context.$('app').appendChild(msg);
  const op = addNode(context, 'opStatus');
  context.message('代理人不可用', 'warning');
  op.classList.add('error');
  op.textContent = '失敗';
  assert.match(msg.innerHTML, /代理人不可用/, '清除前警告 #msg 須可見');
  assert.equal(op.classList.contains('hide'), false, '清除前失敗 #opStatus 須可見');
  assert.equal(api.clearStaleNotices(Date.now() + 9000), 2);
  assert.equal(msg.innerHTML, '', 'EB-34：換頁清除警告 #msg');
  assert.equal(op.classList.contains('hide'), true, 'EB-34：換頁隱藏進行中／失敗 #opStatus');
  // 驗證 retry 能力保留
  context.perf6PaintReceipt_('withdraw');
  const receipt = context.$('perf6Receipt');
  assert.equal(receipt.classList.contains('hide'), false);
  receipt.setAttribute('data-perf6-state', 'retry');
  context.hideAppSections();
  assert.equal(receipt.classList.contains('hide'), false, '清除警告與面板時不得誤清 retry 收據');
});

test('EB-29 v10：仍不含登入／工作階段相關程式碼，Release Set 不變', function () {
  assert.doesNotMatch(source, /abis_session|localStorage\.removeItem\('abis_session|action:\s*'login'|call\('logout'/);
  assert.equal(manifest.releaseSet, 'ABIS_ESS_PHASE1A_RC1_33_PROD_20261018_V153');
});

function wait(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

test('async 送出：QUEUED 立刻顯示處理中並鎖住送出鍵，輪詢到 SUBMITTED 用既有成功文案且沿用同一個 requestId', async function () {
  const { context, state } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  context.ABIS_LEAVE_POLL_WAITS_MS = [40, 40, 40];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  let polls = 0;
  state.enqueue = function (payload) {
    assert.equal(payload.async, true);
    requestId = payload.requestId;
    return { requestId: payload.requestId, status: 'QUEUED', accepted: true, async: true, process: 'leaveSubmitStatus' };
  };
  state.status = function (payload) {
    polls += 1;
    assert.equal(payload.requestId, requestId);
    if (polls < 2) return { requests: [{ requestId: payload.requestId, status: 'PROCESSING' }] };
    return { requests: [{ requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'LV-9', hours: 8 }] };
  };
  const rec = await api.commit();
  assert.equal(rec.status, 'QUEUED');
  assert.equal(context.$('leaveSubmitQueueText').textContent, '已送出，處理中');
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  context.currentLang = 'TH';
  assert.equal(api.bannerText({ status: 'QUEUED' }), 'ส่งแล้ว กำลังดำเนินการ');
  context.currentLang = 'VI';
  assert.equal(api.bannerText({ status: 'PROCESSING' }), 'Đã gửi, đang xử lý');
  context.currentLang = 'ZH';
  await wait(200);
  const done = api.readQueue();
  assert.equal(done.status, 'SUBMITTED');
  assert.equal(done.leaveId, 'LV-9');
  assert.equal(done.requestId, requestId);
  assert.match(context.$('leaveSubmitQueueText').textContent, /^已送出 LV-9/);
  assert.equal(context.$('submitLeaveBtn').disabled, false);
  assert.equal(state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; }).length, 1);
  const after = polls;
  await wait(60);
  assert.equal(polls, after, 'SUBMITTED 之後停止輪詢');
});

test('輪詢超過上限仍是 QUEUED 時，改顯示可離開此頁並停止，送出鍵維持鎖定', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [30, 30];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let polls = 0;
  state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'QUEUED', async: true };
  };
  state.status = function (payload) {
    polls += 1;
    return { requests: [{ requestId: payload.requestId, status: 'QUEUED' }] };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(rec.status, 'QUEUED');
  assert.equal(context.$('leaveSubmitQueueText').textContent, '已送出，處理中');
  await wait(160);
  assert.match(context.$('leaveSubmitQueueText').textContent, /可以離開此頁/);
  assert.match(context.$('leaveSubmitQueueText').textContent, /假單清單/);
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue().pollPaused, true);
  const stopped = polls;
  assert.ok(stopped >= 1);
  await wait(60);
  assert.equal(polls, stopped);
});

test('重新載入沿用本機同一筆 QUEUED，輪詢到結果後才結束', async function () {
  const { context, state, storage } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [30, 30];
  context.$('leaveType').value = 'ANNUAL';
  const requestId = 'WEB-SUBMIT-reload-1';
  storage.set('abis_leave_submit_queue_v1:B09706', JSON.stringify({
    requestId: requestId,
    status: 'QUEUED',
    pollPaused: true,
    employeeId: 'B09706',
    leave: { leaveTypeCode: 'ANNUAL', applicationType: 'FULL', startDate: '2026-12-16', endDate: '2026-12-16', startTime: '', endTime: '', proxyEmployeeId: '', handover: '', reason: '', attachmentUrl: '', emergency: false },
    createdAt: Date.now(),
    updatedAt: Date.now()
  }));
  let polls = 0;
  state.status = function (payload) {
    if (payload.requestId !== requestId) return { requests: [] };
    polls += 1;
    assert.equal(Object.hasOwn(payload, 'pin'), false);
    if (polls === 1) return { requests: [{ requestId: requestId, status: 'QUEUED' }] };
    return { requests: [{ requestId: requestId, status: 'SUBMITTED', leaveId: 'LV-2', hours: 8 }] };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
  assert.equal(rec.status, 'QUEUED');
  assert.equal(rec.requestId, requestId);
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  await wait(160);
  const stored = JSON.parse(storage.get('abis_leave_submit_queue_v1:B09706'));
  assert.equal(storage.has('abis_leave_submit_queue_v1'), false);
  assert.equal(stored.status, 'SUBMITTED');
  assert.equal(stored.leaveId, 'LV-2');
  assert.equal(stored.requestId, requestId);
  assert.equal(stored.sessionToken, undefined);
  assert.match(context.$('leaveSubmitQueueText').textContent, /已送出 LV-2/);
  assert.equal(state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; }).length, 0);
});

test('舊後端忽略 async 仍直接回 SUBMITTED 或 FAILED 時，視為已結束、不輪詢', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [15];
  context.$('leaveType').value = 'PERSONAL';
  context.$('startDate').value = '2026-12-16';
  state.enqueue = function (payload) {
    assert.equal(payload.async, true);
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'LV-198', hours: 8, serverStatus: '待主管' };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(rec.status, 'SUBMITTED');
  assert.equal(rec.leaveId, 'LV-198');
  assert.match(context.$('leaveSubmitQueueText').textContent, /已送出 LV-198/);
  await wait(50);
  assert.equal(state.calls.filter(function (row) {
    return row.action === 'leaveSubmitStatus' && row.payload.requestId === rec.requestId;
  }).length, 0);
});

test('PERF-6 已負責清收據與狀態列時，LIFF 不再加 hide、也不另排 8 秒計時器', async function () {
  const { context, state } = host();
  receiptNode(context);
  context.perf6ClearSuccessReceipt_ = function () {};
  context.ABIS_RECEIPT_CLEAR_MS = 20;
  context.perf6PaintReceipt_('withdraw');
  const el = context.$('perf6Receipt');
  context.hideAppSections();
  assert.equal(state.nav, 1);
  assert.equal(el.classList.contains('hide'), false, '交給 PERF-6，LIFF 不再隱藏');
  context.showLogin();
  assert.equal(state.loginShown, 1);
  assert.equal(el.classList.contains('hide'), false);
  await wait(50);
  assert.equal(el.classList.contains('hide'), false, 'PERF-6 在場時 LIFF 不另排計時器');
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.perf6OwnsClear(), true);
  assert.doesNotMatch(source, /setTimeout\(\s*function\s*\(\)\s*\{[^}]*perf6/s);
});

test('開機失敗文案附上 __hf9BootDiag 短碼；不像短碼的內容（個資、token）不附', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  const note = context.document.createElement('p');
  note.id = 'hf9BootRetryNote';
  note.textContent = '登入還沒完成，請稍後再試（HF9_LOGIN_BOOT）';
  context.$('app').appendChild(note);
  context.__hf9BootDiag = 'HF9_LOGIN_BOOT_HOME:840';
  assert.match(context.HF9_UI_ROUND.friendlyBoot(), /HF9_LOGIN_BOOT_HOME:840$/);
  assert.equal(api.stampBootDiag(), 1);
  assert.match(note.textContent, /HF9_LOGIN_BOOT_HOME:840/);
  assert.equal(note.textContent.split('HF9_LOGIN_BOOT_HOME:840').length, 2);
  assert.equal(api.stampBootDiag(), 0);
  context.__hf9BootDiag = 'emp B09706 token';
  note.textContent = '登入還沒完成，請稍後再試（HF9_LOGIN_BOOT）';
  assert.equal(api.bootDiagCode(), '');
  assert.equal(api.stampBootDiag(), 0);
  assert.equal(note.textContent.indexOf('B09706'), -1);
  context.__hf9BootDiag = 'user@example.com';
  assert.equal(api.bootDiagCode(), '');
});

test('泰文假單清單的ผู้แทน改半形冒號；中文冒號不動。撤回鈕文案仍由既有 i18n 提供', function () {
  const { context, state } = host();
  state.leaveHtml = '<span class="tiny">ผู้แทน：สมชาย</span>';
  context.currentLang = 'TH';
  context.renderLeaves([{ leaveId: 'L1' }]);
  assert.equal(context.$('leaveList').innerHTML, '<span class="tiny">ผู้แทน: สมชาย</span>');
  state.leaveHtml = '<span class="tiny">代理人：甲</span><span>ผู้แทน：X</span>';
  context.currentLang = 'ZH';
  context.renderLeaves([]);
  assert.equal(context.$('leaveList').innerHTML, '<span class="tiny">代理人：甲</span><span>ผู้แทน：X</span>');
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.uiText('confirmWithdraw'), '確定撤回');
  context.currentLang = 'TH';
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.uiText('confirmCancel'), 'ยกเลิก');
});

function useProxies(context, rows, fields) {
  context.homeData.proxyCandidates = rows;
  const extra = fields || {};
  ['defaultDelegateId', 'defaultDelegateName', 'defaultDelegateOverlap', 'defaultDelegateIds'].forEach(function (key) {
    if (Object.prototype.hasOwnProperty.call(extra, key)) context.homeData[key] = extra[key];
    else delete context.homeData[key];
  });
  context.fillProxyCandidates();
}

test('沒有 defaultDelegateId 時不預選代理人；陣列上的同名欄位也不算', function () {
  const { context } = host();
  const list = [{ id: 'B1', name: '甲' }];
  list.defaultDelegateId = 'B1';
  useProxies(context, list);
  assert.equal(context.$('proxyId').value, '');
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readDefaultDelegate(), null);
});

test('預設 id 在候選清單裡才預選並顯示提示；不在清單、主管指派、退回修改都不覆蓋', function () {
  const { context } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], {
    defaultDelegateId: 'B9',
    defaultDelegateName: '不在清單',
    defaultDelegateOverlap: true
  });
  assert.equal(context.$('proxyId').value, '', '不在候選清單不預選');
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], {
    defaultDelegateId: 'B1',
    defaultDelegateName: '甲',
    defaultDelegateOverlap: true
  });
  assert.equal(context.$('proxyId').value, 'B1');
  assert.equal(context.$('leaveDefaultDelegateHint').textContent, '已帶入預設代理人');
  assert.equal(context.$('leaveDefaultDelegateWarn').classList.contains('hide'), true, 'home 的 overlap 不警告');
  context.currentLang = 'TH';
  api.maybeApplyDefaultDelegate();
  assert.equal(api.uiText('defaultDelegate'), 'ใส่ผู้แทนเริ่มต้นแล้ว');
  context.currentLang = 'VI';
  assert.equal(api.uiText('defaultDelegate'), 'Đã chọn người thay thế mặc định');
  assert.ok(!/[\u4e00-\u9fff]/.test(api.uiText('defaultDelegateOverlap')));
  context.homeData.employee = { id: 'B09706', proxyMode: 'SUPERVISOR_ASSIGN' };
  context.$('proxyId').value = '';
  context.fillProxyCandidates();
  assert.equal(context.$('proxyId').disabled, true);
  assert.equal(context.$('proxyId').value, '');
  const returned = host();
  returned.context.returnedEditLeaveId = 'LV-R';
  useProxies(returned.context, [{ id: 'B1', name: '甲' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  assert.equal(returned.context.$('proxyId').value, '');
});

test('員工改過的代理人，以及草稿還原的 proxyEmployeeId（含空白），不會被預設蓋掉', function () {
  const { context } = host();
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  assert.equal(context.$('proxyId').value, 'B1');
  context.$('proxyId').value = 'B2';
  context.$('proxyId').dispatchEvent(new Event('change', { bubbles: true }));
  context.fillProxyCandidates();
  assert.equal(context.$('proxyId').value, 'B2');
  const fresh = host();
  useProxies(fresh.context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  fresh.context.p5a108ApplyDraftPayload_({ leaveTypeCode: 'ANNUAL', proxyEmployeeId: 'B2', startDate: '2026-12-16' });
  fresh.context.fillProxyCandidates();
  assert.equal(fresh.context.$('proxyId').value, 'B2');
  const blank = host();
  useProxies(blank.context, [{ id: 'B1', name: '甲' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  blank.context.p5a108ApplyDraftPayload_({ leaveTypeCode: 'ANNUAL', proxyEmployeeId: '' });
  blank.context.fillProxyCandidates();
  assert.equal(blank.context.$('proxyId').value, '');
});

test('proxyAvailability 的 defaultDelegateOverlap 只加警告，不改已預選的代理人', async function () {
  const { context, state } = host();
  useProxies(context, [{ id: 'B1', name: '甲' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: false });
  assert.equal(context.$('proxyId').value, 'B1');
  state.proxyAvailability = function (payload) {
    assert.equal(payload.proxyEmployeeId, 'B1');
    return { available: true, defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: true };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: context.$('proxyId').value });
  assert.equal(context.$('proxyId').value, 'B1');
  assert.equal(context.$('leaveDefaultDelegateWarn').classList.contains('hide'), false);
  assert.match(context.$('leaveDefaultDelegateWarn').textContent, /可能已有假單/);
});

test('proxyAvailability 改選下一個不重疊的預設時，只替換我們自動帶入的；員工選的與草稿不變。沒有 defaultDelegateIds 仍可用', async function () {
  const { context, state } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }, { id: 'B3', name: '丙' }], {
    defaultDelegateIds: ['B1', 'B2', 'B3', 'B4'],
    defaultDelegateId: 'B1',
    defaultDelegateName: '甲',
    defaultDelegateOverlap: false
  });
  assert.equal(context.$('proxyId').value, 'B1');
  assert.equal(JSON.stringify(api.readDefaultDelegate().ids), JSON.stringify(['B1', 'B2', 'B3']));
  state.proxyAvailability = function () {
    return { available: true, defaultDelegateIds: ['B1', 'B2', 'B3'], defaultDelegateId: 'B2', defaultDelegateName: '乙', defaultDelegateOverlap: false };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: 'B1' });
  assert.equal(context.$('proxyId').value, 'B2');
  assert.equal(context.$('leaveDefaultDelegateHint').classList.contains('hide'), false);
  assert.equal(context.$('leaveDefaultDelegateWarn').classList.contains('hide'), true);
  context.$('proxyId').value = 'B3';
  context.$('proxyId').dispatchEvent(new Event('change', { bubbles: true }));
  state.proxyAvailability = function () {
    return { available: true, defaultDelegateIds: ['B1', 'B2'], defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: false };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: 'B3' });
  assert.equal(context.$('proxyId').value, 'B3');
  const drafted = host();
  useProxies(drafted.context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  drafted.context.p5a108ApplyDraftPayload_({ leaveTypeCode: 'ANNUAL', proxyEmployeeId: 'B2' });
  drafted.state.proxyAvailability = function () {
    return { available: true, defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: false };
  };
  await drafted.context.call('proxyAvailability', { proxyEmployeeId: 'B2' });
  assert.equal(drafted.context.$('proxyId').value, 'B2');
  const older = host();
  useProxies(older.context, [{ id: 'B1', name: '甲' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  assert.equal(older.context.$('proxyId').value, 'B1');
  assert.equal(JSON.stringify(older.context.ABIS_LEAVE_DRAFT_SUBMIT.readDefaultDelegate().ids), '[]');
});

test('非同步失敗的此假別需指定代理人從 leaveSubmitStatus 列或回應外層出現一鍵帶入', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [20];
  useProxies(context, [{ id: 'B1', name: '甲' }]);
  context.$('proxyId').value = '';
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  var requestId = '';
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function (payload) {
    if (payload.requestId !== requestId) return { requests: [] };
    return {
      defaultDelegateId: 'B1',
      defaultDelegateName: '甲',
      defaultDelegateOverlap: false,
      defaultDelegateIds: ['B1'],
      requests: [{ requestId: requestId, status: 'FAILED', message: '此假別需指定代理人' }]
    };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(rec.status, 'QUEUED');
  await wait(80);
  const btn = context.$('leaveDefaultDelegateApply');
  assert.ok(btn && !btn.classList.contains('hide'));
  btn.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(context.currentLeaveDraft().proxyEmployeeId, 'B1');
  const onRow = host();
  onRow.context.ABIS_LEAVE_POLL_WAITS_MS = [20];
  useProxies(onRow.context, [{ id: 'B2', name: '乙' }]);
  onRow.context.$('proxyId').value = '';
  onRow.context.$('leaveType').value = 'ANNUAL';
  var rowId = '';
  onRow.state.enqueue = function (payload) {
    rowId = payload.requestId;
    return { requestId: rowId, status: 'QUEUED' };
  };
  onRow.state.status = function (payload) {
    if (payload.requestId !== rowId) return { requests: [] };
    return { requests: [{ requestId: rowId, status: 'FAILED', message: '此假別需指定代理人', defaultDelegateId: 'B2', defaultDelegateName: '乙', defaultDelegateOverlap: true, defaultDelegateIds: ['B2'] }] };
  };
  await onRow.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await wait(80);
  const rowBtn = onRow.context.$('leaveDefaultDelegateApply');
  assert.ok(rowBtn && !rowBtn.classList.contains('hide'));
  assert.equal(onRow.context.$('leaveDefaultDelegateWarn').classList.contains('hide'), false);
});

test('換日期、放棄草稿或送出成功後，不再沿用上一筆 proxyAvailability；沒有選中的 id 就不預選', async function () {
  const { context, state } = host();
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], {
    defaultDelegateIds: ['B1', 'B2'],
    defaultDelegateId: 'B1',
    defaultDelegateName: '甲'
  });
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  context.$('endDate').value = '2026-12-16';
  state.proxyAvailability = function () {
    return { available: true, defaultDelegateIds: ['B1', 'B2'], defaultDelegateId: 'B2', defaultDelegateName: '乙', defaultDelegateOverlap: false };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: 'B1', leave: context.currentLeaveDraft() });
  assert.equal(context.$('proxyId').value, 'B2');
  context.$('startDate').value = '2026-12-20';
  context.$('startDate').dispatchEvent(new Event('change', { bubbles: true }));
  assert.equal(context.$('proxyId').value, 'B1');
  assert.equal(context.$('leaveDefaultDelegateWarn').classList.contains('hide'), true);
  state.proxyAvailability = function () {
    return { available: true, defaultDelegateId: 'B2', defaultDelegateName: '乙', defaultDelegateOverlap: true };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: 'B1', leave: context.currentLeaveDraft() });
  assert.equal(context.$('proxyId').value, 'B2');
  context.p5a108DraftId = 'LD-1';
  await context.p5a108DiscardLeaveDraft_();
  assert.equal(context.$('proxyId').value, 'B1');
  state.proxyAvailability = function () {
    return { available: false };
  };
  await context.call('proxyAvailability', { proxyEmployeeId: 'B1', leave: context.currentLeaveDraft() });
  assert.equal(context.$('proxyId').value, '');
  const hint = context.$('leaveDefaultDelegateHint');
  assert.ok(!hint || hint.classList.contains('hide'));
  context.fillProxyCandidates();
  assert.equal(context.$('proxyId').value, '', '已確認重疊而不合格的 id 不會再被預選');
  const sent = host();
  useProxies(sent.context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  sent.context.$('leaveType').value = 'ANNUAL';
  sent.context.$('startDate').value = '2026-12-16';
  sent.state.proxyAvailability = function () {
    return { available: true, defaultDelegateId: 'B2', defaultDelegateName: '乙', defaultDelegateOverlap: false };
  };
  await sent.context.call('proxyAvailability', { proxyEmployeeId: 'B1', leave: sent.context.currentLeaveDraft() });
  assert.equal(sent.context.$('proxyId').value, 'B2');
  sent.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'LV-1', hours: 8 };
  };
  await sent.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  sent.context.fillProxyCandidates();
  assert.equal(sent.context.$('proxyId').value, 'B1');
});

test('homeBootstrap 的預設 overlap 視為 false；送出錯誤此假別需指定代理人可一鍵寫入 proxyEmployeeId', async function () {
  const { context, state } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  state.homeBootstrap = function () {
    return { home: { defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: true, employee: { id: 'B09706' } } };
  };
  await context.call('homeBootstrap', {});
  assert.equal(api.readDefaultDelegate().overlap, false);
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }]);
  context.homeData.defaultDelegateId = undefined;
  delete context.homeData.defaultDelegateId;
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  context.$('proxyId').value = '';
  api.noteDelegateResponse({ ok: false, error: '此假別需指定代理人', defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: true });
  state.enqueue = function (payload) {
    if (!payload.leave.proxyEmployeeId) throw new Error('此假別需指定代理人');
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'LV-D', hours: 8 };
  };
  const failed = await api.commit();
  assert.equal(failed.status, 'FAILED');
  const btn = context.$('leaveDefaultDelegateApply');
  assert.equal(btn.classList.contains('hide'), false);
  assert.equal(btn.textContent, '帶入預設代理人');
  assert.equal(context.$('proxyId').value, '');
  btn.dispatchEvent(new Event('click', { bubbles: true }));
  assert.equal(context.$('proxyId').value, 'B1');
  assert.equal(context.currentLeaveDraft().proxyEmployeeId, 'B1');
  assert.match(context.$('leaveDefaultDelegateHint').textContent, /已帶入預設代理人/);
  const done = await api.commit();
  assert.equal(done.status, 'SUBMITTED');
  const sent = state.calls.filter(function (row) { return row.action === 'leaveSubmitEnqueue'; }).pop();
  assert.equal(sent.payload.leave.proxyEmployeeId, 'B1');
  const missing = host();
  useProxies(missing.context, [{ id: 'B2', name: '乙' }]);
  missing.context.$('leaveType').value = 'ANNUAL';
  missing.state.enqueue = function () {
    const err = new Error('此假別需指定代理人');
    err.defaultDelegateId = 'B9';
    err.defaultDelegateName = '不在清單';
    err.defaultDelegateOverlap = false;
    throw err;
  };
  await missing.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const hidden = missing.context.$('leaveDefaultDelegateApply');
  assert.ok(!hidden || hidden.classList.contains('hide'));
  assert.equal(missing.context.$('proxyId').value, '');
});

test('selectDelegate_ 送出的 change 是節點所在 realm 的 Event；普通物件會被嚴格拒絕', function () {
  const target = new EventTarget();
  assert.throws(function () { target.dispatchEvent({ type: 'change' }); }, TypeError);
  const { context } = host();
  const sel = context.$('proxyId');
  assert.equal(sel.ownerDocument.defaultView.Event, Event);
  assert.throws(function () { sel.dispatchEvent({ type: 'change' }); }, TypeError);
  let seen = null;
  sel.addEventListener('change', function (ev) { seen = ev; });
  useProxies(context, [{ id: 'B1', name: '甲' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  assert.equal(sel.value, 'B1');
  assert.ok(seen instanceof Event);
  assert.equal(seen.type, 'change');
  assert.equal(seen.constructor, sel.ownerDocument.defaultView.Event);
});

test('60 秒期限按實際經過時間計算；慢 RPC 不會把可離開提示往後拖', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_CAP_MS = 80;
  context.ABIS_LEAVE_POLL_WAITS_MS = [10, 10, 10, 10, 10, 10, 10, 10];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  let polls = 0;
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function (payload) {
    if (payload.requestId !== requestId) return { requests: [] };
    polls += 1;
    return new Promise(function (resolve) {
      setTimeout(function () {
        resolve({ requests: [{ requestId: payload.requestId, status: 'QUEUED' }] });
      }, 50);
    });
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await wait(200);
  assert.match(context.$('leaveSubmitQueueText').textContent, /可以離開此頁/);
  assert.ok(polls <= 2, '實際經過 80ms 後不再發起新的查詢，polls=' + polls);
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue().requestId, rec.requestId);
  const stopped = polls;
  await wait(80);
  assert.equal(polls, stopped);
});

test('狀態查詢永不回覆時，60 秒仍顯示可離開，並標示伺服器那一筆還在飛', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_CAP_MS = 40;
  context.ABIS_LEAVE_POLL_WAITS_MS = [5, 5, 5, 5];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  let polls = 0;
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function (payload) {
    if (payload.requestId !== requestId) return { requests: [] };
    polls += 1;
    return new Promise(function () {});
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await wait(80);
  assert.match(context.$('leaveSubmitQueueText').textContent, /可以離開此頁/);
  assert.match(context.$('leaveSubmitQueueText').textContent, /不會再送出新的查詢/);
  assert.equal(polls, 1);
  await wait(40);
  assert.equal(polls, 1);
  state.status = function (payload) {
    assert.equal(payload.requestId, rec.requestId);
    return { requests: [{ requestId: rec.requestId, status: 'SUBMITTED', leaveId: 'LV-R', hours: 8 }] };
  };
  context.ABIS_LEAVE_POLL_CAP_MS = 200;
  context.ABIS_LEAVE_POLL_WAITS_MS = [10];
  await context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
  await wait(40);
  const done = context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(done.requestId, rec.requestId);
  assert.equal(done.status, 'SUBMITTED');
});

test('遲到的狀態回應在換工作階段後不會寫進新的清單；恢復仍用原來的 requestId', async function () {
  const { context, state } = host();
  context.ABIS_LEAVE_POLL_CAP_MS = 400;
  context.ABIS_LEAVE_POLL_WAITS_MS = [10];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  let release = null;
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function (payload) {
    if (payload.requestId !== requestId) return { requests: [] };
    return new Promise(function (resolve) {
      release = function () {
        resolve({ requests: [{ requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'LATE', hours: 8 }] });
      };
    });
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await wait(40);
  assert.equal(typeof release, 'function');
  context.sessionToken = 'other-session';
  release();
  await wait(30);
  const queued = context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(queued.requestId, rec.requestId);
  assert.equal(queued.status, 'QUEUED');
  assert.notEqual(queued.leaveId, 'LATE');
  state.status = function (payload) {
    assert.equal(payload.requestId, rec.requestId);
    return { requests: [{ requestId: rec.requestId, status: 'SUBMITTED', leaveId: 'LV-KEEP', hours: 8 }] };
  };
  context.sessionToken = 'synthetic-session';
  context.ABIS_LEAVE_POLL_WAITS_MS = [10];
  await context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
  await wait(40);
  const done = context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(done.requestId, rec.requestId);
  assert.equal(done.leaveId, 'LV-KEEP');
});

test('登出、換人或重設表單後，舊的代理人暫存不會再被一鍵帶入', async function () {
  const { context, state } = host();
  const api = context.ABIS_LEAVE_DRAFT_SUBMIT;
  useProxies(context, [{ id: 'B1', name: '甲' }, { id: 'B2', name: '乙' }], { defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  context.$('endDate').value = '2026-12-16';
  api.noteDelegateResponse({ ok: false, error: '此假別需指定代理人', defaultDelegateId: 'B1', defaultDelegateName: '甲', defaultDelegateOverlap: false });
  context.$('startDate').value = '2026-12-20';
  context.$('startDate').dispatchEvent(new Event('change', { bubbles: true }));
  state.enqueue = function () { throw new Error('此假別需指定代理人'); };
  await api.commit();
  let btn = context.$('leaveDefaultDelegateApply');
  assert.ok(!btn || btn.classList.contains('hide'), '換日期後舊的失敗回應不再提供一鍵帶入');

  const loggedOut = host();
  useProxies(loggedOut.context, [{ id: 'B1', name: '甲' }]);
  loggedOut.context.$('leaveType').value = 'ANNUAL';
  loggedOut.context.$('startDate').value = '2026-12-16';
  loggedOut.context.ABIS_LEAVE_DRAFT_SUBMIT.noteDelegateResponse({ ok: false, error: '此假別需指定代理人', defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  loggedOut.context.showLogin();
  loggedOut.state.enqueue = function () { throw new Error('此假別需指定代理人'); };
  await loggedOut.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  btn = loggedOut.context.$('leaveDefaultDelegateApply');
  assert.ok(!btn || btn.classList.contains('hide'));

  const other = host();
  useProxies(other.context, [{ id: 'B1', name: '甲' }]);
  other.context.$('leaveType').value = 'ANNUAL';
  other.context.$('startDate').value = '2026-12-16';
  other.context.ABIS_LEAVE_DRAFT_SUBMIT.noteDelegateResponse({ ok: false, error: '此假別需指定代理人', defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  other.context.homeData.employee = { id: 'B00001', name: '另一人' };
  other.context.rememberedEmployeeId = 'B00001';
  other.state.enqueue = function () { throw new Error('此假別需指定代理人'); };
  await other.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  btn = other.context.$('leaveDefaultDelegateApply');
  assert.ok(!btn || btn.classList.contains('hide'));

  const reset = host();
  useProxies(reset.context, [{ id: 'B1', name: '甲' }]);
  reset.context.$('leaveType').value = 'ANNUAL';
  reset.context.$('startDate').value = '2026-12-16';
  reset.context.ABIS_LEAVE_DRAFT_SUBMIT.noteDelegateResponse({ ok: false, error: '此假別需指定代理人', defaultDelegateId: 'B1', defaultDelegateName: '甲' });
  reset.context.p5a108DraftId = 'LD-OLD';
  await reset.context.p5a108DiscardLeaveDraft_();
  reset.state.enqueue = function () { throw new Error('此假別需指定代理人'); };
  await reset.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  btn = reset.context.$('leaveDefaultDelegateApply');
  assert.ok(!btn || btn.classList.contains('hide'));
});

function assertQueueBannerCleared(context) {
  const banner = context.$('leaveSubmitQueueBanner');
  assert.ok(banner, 'banner exists after the first receipt');
  assert.equal(banner.classList.contains('hide'), true);
  assert.equal(banner.textContent, '');
  assert.equal(banner.children.length, 0);
  assert.doesNotMatch(String(banner.textContent || ''), /ED40|已送出/);
}

test('E001 送單後登出，E002 登入時佇列橫幅不殘留；PERF-6 在場與否都要清掉', async function () {
  for (const withPerf6 of [false, true]) {
    const { context, state } = host();
    if (withPerf6) context.perf6ClearSuccessReceipt_ = function () {};
    assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.perf6OwnsClear(), withPerf6);
    context.$('leaveType').value = 'ANNUAL';
    context.$('startDate').value = '2026-12-16';
    state.enqueue = function (payload) {
      return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'ED40', hours: 8 };
    };
    const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
    assert.equal(rec.status, 'SUBMITTED');
    assert.equal(rec.leaveId, 'ED40');
    const shown = context.$('leaveSubmitQueueText');
    assert.ok(shown);
    assert.match(shown.textContent, /ED40/);
    context.showLogin();
    assertQueueBannerCleared(context);
    context.homeData.employee = { id: 'E002', name: '乙' };
    context.rememberedEmployeeId = 'E002';
    context.sessionToken = 'session-e002';
    context.enterApp();
    assert.equal(state.entered, 1);
    assertQueueBannerCleared(context);
    await context.ABIS_LEAVE_DRAFT_SUBMIT.resume();
    assertQueueBannerCleared(context);
  }
});

function storedQueue(storage) {
  const raw = storage.get('abis_leave_submit_queue_v1:B09706');
  return raw ? JSON.parse(raw) : null;
}

async function waitUntil(predicate) {
  for (let i = 0; i < 40 && !predicate(); i++) await wait(5);
  assert.equal(predicate(), true);
}

function loginAsE002(context) {
  context.showLogin();
  context.homeData.employee = { id: 'E002', name: '乙' };
  context.rememberedEmployeeId = 'E002';
  context.sessionToken = 'session-e002';
  context.$('reason').value = 'E002-draft';
  context.localStorage.setItem('abis_leave_type_pick_v1', JSON.stringify({ source: 'user', code: 'PERSONAL' }));
  context.enterApp();
  context.perf6PaintReceipt_('withdraw');
}

function assertE002Clean(context, storage, before) {
  assertQueueBannerCleared(context);
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  assert.equal(context.$('reason').value, 'E002-draft');
  assert.equal(context.localStorage.getItem('abis_leave_type_pick_v1'), JSON.stringify({ source: 'user', code: 'PERSONAL' }));
  const receipt = context.$('perf6Receipt');
  assert.equal(receipt.textContent, 'ถอนแล้ว');
  assert.equal(receipt.classList.contains('hide'), false);
  const msg = context.$('msg');
  if (msg) assert.equal(String(msg.textContent || ''), '');
  const stored = storedQueue(storage);
  assert.ok(stored);
  assert.equal(stored.employeeId, 'B09706');
  assert.equal(stored.status, before.status);
  assert.equal(stored.leaveId || '', before.leaveId || '');
  assert.equal(stored.requestId, before.requestId);
  assert.equal(context.$('leaveSubmitQueueRetry'), null);
}

test('E001 在途回應在快速換人後不得寫入 E002；同人恢復仍有效', async function () {
  async function runLate(setup) {
    const env = host();
    const { context, state, storage } = env;
    receiptNode(context);
    addNode(context, 'msg');
    context.$('leaveType').value = 'ANNUAL';
    context.$('startDate').value = '2026-12-16';
    context.$('reason').value = 'E001-draft';
    const pending = setup(context, state);
    await waitUntil(function () { return state.armed === true; });
    const before = storedQueue(storage);
    loginAsE002(context);
    state.release();
    await pending;
    await wait(20);
    assertE002Clean(context, storage, before);
  }

  await runLate(function (context, state) {
    state.enqueue = function () {
      state.armed = true;
      return new Promise(function (resolve) {
        state.release = function () { resolve({ requestId: 'ignored', status: 'SUBMITTED', leaveId: 'LATE', hours: 8 }); };
      });
    };
    return context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  });

  await runLate(function (context, state) {
    state.enqueue = function () {
      state.armed = true;
      return new Promise(function (resolve, reject) {
        state.release = function () {
          const err = new Error('E001 failed');
          err.kind = 'BUSINESS';
          reject(err);
        };
      });
    };
    return context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  });

  await runLate(function (context, state) {
    state.enqueue = function () {
      const err = new Error('不支援的操作');
      err.kind = 'BUSINESS';
      throw err;
    };
    state.submit = function () {
      state.armed = true;
      return new Promise(function (resolve) {
        state.release = function () { resolve({ leaveId: 'LATE', status: '待主管', hours: 8 }); };
      });
    };
    return context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  });

  await runLate(function (context, state) {
    state.enqueue = function () {
      const err = new Error('不支援的操作');
      err.kind = 'BUSINESS';
      throw err;
    };
    state.submit = function () {
      state.armed = true;
      return new Promise(function (resolve, reject) {
        state.release = function () {
          const err = new Error('submit failed');
          err.kind = 'BUSINESS';
          reject(err);
        };
      });
    };
    return context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  });

  await runLate(function (context, state) {
    context.ABIS_LEAVE_POLL_WAITS_MS = [10];
    let requestId = '';
    state.enqueue = function (payload) {
      requestId = payload.requestId;
      return { requestId: requestId, status: 'QUEUED', async: true };
    };
    state.status = function (payload) {
      if (payload.requestId !== requestId) return { requests: [] };
      state.armed = true;
      return new Promise(function (resolve) {
        state.release = function () {
          resolve({ requests: [{ requestId: requestId, status: 'SUBMITTED', leaveId: 'LATE', hours: 8 }] });
        };
      });
    };
    return context.ABIS_LEAVE_DRAFT_SUBMIT.commit().then(function () { return wait(30); });
  });

  const same = host();
  same.context.$('leaveType').value = 'ANNUAL';
  same.context.$('startDate').value = '2026-12-16';
  same.context.ABIS_LEAVE_POLL_WAITS_MS = [10];
  let sameId = '';
  same.state.enqueue = function (payload) {
    sameId = payload.requestId;
    return { requestId: sameId, status: 'QUEUED', async: true };
  };
  same.state.status = function (payload) {
    if (payload.requestId !== sameId) return { requests: [] };
    same.state.armed = true;
    return new Promise(function (resolve) {
      same.state.release = function () {
        resolve({ requests: [{ requestId: sameId, status: 'SUBMITTED', leaveId: 'LV-SAME', hours: 8 }] });
      };
    });
  };
  await same.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await waitUntil(function () { return same.state.armed === true; });
  same.state.release();
  await wait(30);
  const resumed = same.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(resumed.status, 'SUBMITTED');
  assert.equal(resumed.leaveId, 'LV-SAME');
  assert.equal(resumed.requestId, sameId);
  assert.match(same.context.$('leaveSubmitQueueText').textContent, /LV-SAME/);
});

test('同一頁 E001 在途送出後換 E002，遲到回應結束時解除送出鎖定且不污染', async function () {
  const { context, state, storage } = host();
  receiptNode(context);
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  context.$('reason').value = 'E001-draft';
  state.enqueue = function () {
    state.armed = true;
    return new Promise(function (resolve) {
      state.release = function () {
        resolve({ requestId: 'ignored', status: 'SUBMITTED', leaveId: 'LATE', hours: 8 });
      };
    });
  };
  const pending = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await waitUntil(function () { return state.armed === true; });
  context.mutationBusy = true;
  assert.equal(context.$('submitLeaveBtn').disabled, true);
  const before = storedQueue(storage);
  loginAsE002(context);
  assert.equal(context.mutationBusy, false);
  state.release();
  await pending;
  await wait(20);
  assert.equal(context.mutationBusy, false);
  assert.equal(context.$('submitLeaveBtn').disabled, false);
  assertE002Clean(context, storage, before);
  state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'E002-OK', hours: 8 };
  };
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-18';
  const sent = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(sent.status, 'SUBMITTED');
  assert.equal(sent.leaveId, 'E002-OK');
  assert.equal(sent.employeeId, 'E002');
  assert.equal(context.mutationBusy, false);
});

test('E001 請求仍掛住時 E002 可另送一筆，E001 稍後結束也不清掉 E002 的送出', async function () {
  async function heldSwitch(settleOld) {
    const { context, state } = host();
    receiptNode(context);
    context.$('leaveType').value = 'ANNUAL';
    context.$('startDate').value = '2026-12-16';
    let e001Release = null;
    state.enqueue = function () {
      state.armed = true;
      return new Promise(function (resolve, reject) {
        e001Release = function () { settleOld(resolve, reject); };
      });
    };
    const e001Pending = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
    await waitUntil(function () { return state.armed === true; });
    context.mutationBusy = true;
    loginAsE002(context);
    assert.equal(context.mutationBusy, false);
    assert.equal(context.$('submitLeaveBtn').disabled, false);
    let e002Release = null;
    let e002Calls = 0;
    state.enqueue = function (payload) {
      e002Calls += 1;
      return new Promise(function (resolve) {
        e002Release = function () {
          resolve({ requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'E002-OK', hours: 8 });
        };
      });
    };
    context.$('leaveType').value = 'ANNUAL';
    context.$('startDate').value = '2026-12-18';
    const e002Pending = context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
    assert.notEqual(e002Pending, e001Pending);
    await waitUntil(function () { return typeof e002Release === 'function'; });
    assert.equal(e002Calls, 1);
    assert.equal(context.$('submitLeaveBtn').disabled, true);
    e001Release();
    await e001Pending;
    await wait(20);
    assert.equal(context.$('submitLeaveBtn').disabled, true, 'E002 自己的送出仍在進行');
    assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue().employeeId, 'E002');
    assert.notEqual(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue().leaveId, 'LATE');
    e002Release();
    const sent = await e002Pending;
    assert.equal(sent.leaveId, 'E002-OK');
    assert.equal(sent.employeeId, 'E002');
    assert.match(context.$('leaveSubmitQueueText').textContent, /E002-OK/);
    assert.doesNotMatch(context.$('leaveSubmitQueueText').textContent, /LATE/);
  }

  await heldSwitch(function (resolve) {
    resolve({ requestId: 'ignored', status: 'SUBMITTED', leaveId: 'LATE', hours: 8 });
  });
  await heldSwitch(function (resolve, reject) {
    const err = new Error('E001 failed');
    err.kind = 'BUSINESS';
    reject(err);
  });
});

test('在途送出時登出會釋放 PERF-6 閘門，沒有 perf6ReleaseGate_ 時改呼叫 PERF6_RELEASE_GATE_', async function () {
  async function logoutWhileHeld(installGate) {
    const { context, state } = host();
    context.$('leaveType').value = 'ANNUAL';
    context.$('startDate').value = '2026-12-16';
    const seen = installGate(context);
    state.enqueue = function () {
      state.armed = true;
      return new Promise(function () {});
    };
    context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
    await waitUntil(function () { return state.armed === true; });
    context.showLogin();
    assert.equal(seen.primary + seen.fallback, 1);
    return seen;
  }

  const primary = await logoutWhileHeld(function (context) {
    const seen = { primary: 0, fallback: 0 };
    context.perf6ReleaseGate_ = function () { seen.primary += 1; };
    context.PERF6_RELEASE_GATE_ = function () { seen.fallback += 1; };
    return seen;
  });
  assert.equal(primary.primary, 1);
  assert.equal(primary.fallback, 0);

  const fallback = await logoutWhileHeld(function (context) {
    const seen = { primary: 0, fallback: 0 };
    context.PERF6_RELEASE_GATE_ = function () { seen.fallback += 1; };
    return seen;
  });
  assert.equal(fallback.primary, 0);
  assert.equal(fallback.fallback, 1);
});

test('在途送出時登出會釋放 ABIS_ASYNC_BUSY_TICKETS_ 裡尚未結束的票', async function () {
  const { context, state } = host();
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  const released = [];
  context.ABIS_ASYNC_BUSY_TICKETS_ = { 'ticket-e001': true, 'ticket-held': 1 };
  context.abisAsyncReleaseBusy_ = function (ticket) {
    released.push(ticket);
    delete context.ABIS_ASYNC_BUSY_TICKETS_[ticket];
  };
  state.enqueue = function () {
    state.armed = true;
    return new Promise(function () {});
  };
  context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  await waitUntil(function () { return state.armed === true; });
  context.showLogin();
  assert.equal(released.slice().sort().join(','), 'ticket-e001,ticket-held');
  assert.equal(Object.keys(context.ABIS_ASYNC_BUSY_TICKETS_).length, 0);
});

test('SUBMITTED 橫幅會標上資料，8 秒後清掉且重畫不會再出現；換頁也立刻清掉', async function () {
  const { context, state } = host();
  context.ABIS_RECEIPT_CLEAR_MS = 40;
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'ED40', hours: 8 };
  };
  const rec = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const banner = context.$('leaveSubmitQueueBanner');
  assert.equal(banner.getAttribute('data-queue-state'), 'SUBMITTED');
  assert.equal(banner.getAttribute('data-request-id'), rec.requestId);
  assert.equal(banner.getAttribute('data-leave-id'), 'ED40');
  assert.equal(banner.getAttribute('data-emp-id'), 'B09706');
  assert.equal(banner.classList.contains('hide'), false);
  await wait(70);
  assert.equal(banner.classList.contains('hide'), true);
  assert.equal(banner.textContent, '');
  context.ABIS_LEAVE_DRAFT_SUBMIT.renderBanner(rec);
  assert.equal(banner.classList.contains('hide'), true, '已清掉的 SUBMITTED 橫幅不會被重畫');

  const nav = host();
  nav.context.$('leaveType').value = 'ANNUAL';
  nav.context.$('startDate').value = '2026-12-16';
  nav.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'NAV1', hours: 8 };
  };
  await nav.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const navBanner = nav.context.$('leaveSubmitQueueBanner');
  nav.context.hideAppSections();
  assert.equal(navBanner.classList.contains('hide'), true);
  assert.equal(navBanner.textContent, '');
  nav.context.ABIS_LEAVE_DRAFT_SUBMIT.renderBanner(nav.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue());
  assert.equal(navBanner.classList.contains('hide'), true);

  const queued = host();
  queued.context.ABIS_LEAVE_POLL_WAITS_MS = [5000];
  queued.context.$('leaveType').value = 'ANNUAL';
  queued.context.$('startDate').value = '2026-12-16';
  queued.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'QUEUED', async: true };
  };
  queued.state.status = function () { return { requests: [] }; };
  await queued.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const queuedBanner = queued.context.$('leaveSubmitQueueBanner');
  assert.equal(queuedBanner.getAttribute('data-queue-state'), 'QUEUED');
  queued.context.hideAppSections();
  assert.equal(queuedBanner.classList.contains('hide'), false, '換頁不清掉進行中的橫幅');
});

test('E002 寫入自己的佇列不會蓋掉 E001 未完成的請求，E002 也讀不到 E001 的列', async function () {
  const { context, state, storage } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [5000];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function () { return { requests: [] }; };
  await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  context.showLogin();
  context.homeData.employee = { id: 'E002', name: '乙' };
  context.rememberedEmployeeId = 'E002';
  context.sessionToken = 'session-e002';
  context.enterApp();
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  context.$('leaveType').value = 'PERSONAL';
  context.$('startDate').value = '2026-12-18';
  state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'E002-Q', hours: 8 };
  };
  const sent = await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(sent.employeeId, 'E002');
  const e001 = JSON.parse(storage.get('abis_leave_submit_queue_v1:B09706'));
  assert.equal(e001.requestId, requestId);
  assert.equal(e001.status, 'QUEUED');
  assert.equal(e001.employeeId, 'B09706');
  context.homeData.employee = { id: 'B09706', name: '測試' };
  context.rememberedEmployeeId = 'B09706';
  const restored = context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(restored.requestId, requestId);
  assert.equal(restored.status, 'QUEUED');
});

test('SUBMITTED 在 PERF-6 接手時不另排 overlay 計時器；舊後端只排一個 8 秒計時器', async function () {
  function watchReceiptTimers(context, waitMs) {
    const delays = [];
    const real = context.setTimeout;
    context.setTimeout = function (fn, ms) {
      if (ms === waitMs) delays.push(ms);
      return real(fn, ms);
    };
    return delays;
  }

  const pairA = host();
  receiptNode(pairA.context);
  pairA.context.ABIS_RECEIPT_CLEAR_MS = 40;
  pairA.context.perf6ClearSuccessReceipt_ = function () {};
  let scheduled = 0;
  pairA.context.perf6ScheduleReceiptClear_ = function (meta) {
    scheduled += 1;
    assert.equal(meta.flow, 'leaveSubmit');
    assert.equal(meta.leaveId, 'PAIR-A');
  };
  const pairATimers = watchReceiptTimers(pairA.context, 40);
  pairA.context.$('leaveType').value = 'ANNUAL';
  pairA.context.$('startDate').value = '2026-12-16';
  pairA.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'PAIR-A', hours: 8 };
  };
  await pairA.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(pairA.context.ABIS_LEAVE_DRAFT_SUBMIT.perf6OwnsClear(), true);
  assert.equal(scheduled, 1);
  assert.equal(pairATimers.length, 0);

  const pairC = host();
  receiptNode(pairC.context);
  pairC.context.ABIS_RECEIPT_CLEAR_MS = 40;
  const pairCActive = new Set();
  const pairCTimeout = pairC.context.setTimeout;
  const pairCClear = pairC.context.clearTimeout;
  pairC.context.setTimeout = function (fn, ms) {
    const id = pairCTimeout(fn, ms);
    if (ms === 40) pairCActive.add(id);
    return id;
  };
  pairC.context.clearTimeout = function (id) {
    pairCActive.delete(id);
    return pairCClear(id);
  };
  pairC.context.$('leaveType').value = 'ANNUAL';
  pairC.context.$('startDate').value = '2026-12-16';
  pairC.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'PAIR-C', hours: 8 };
  };
  await pairC.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(pairC.context.ABIS_LEAVE_DRAFT_SUBMIT.perf6OwnsClear(), false);
  assert.equal(pairCActive.size, 1);
  pairC.context.perf6PaintReceipt_('leave');
  const banner = pairC.context.$('leaveSubmitQueueBanner');
  const receipt = pairC.context.$('perf6Receipt');
  assert.equal(banner.classList.contains('hide'), false);
  assert.equal(receipt.classList.contains('hide'), false);
  await wait(70);
  assert.equal(banner.classList.contains('hide'), true);
  assert.equal(banner.textContent, '');
  assert.equal(receipt.classList.contains('hide'), true);
});

test('Pair C 送出成功時內部 hideAppSections 不取消 8 秒計時器，之後 showHome 仍立刻清掉', async function () {
  const { context, state } = host();
  receiptNode(context);
  context.ABIS_RECEIPT_CLEAR_MS = 40;
  const active = new Set();
  const realTimeout = context.setTimeout;
  const realClear = context.clearTimeout;
  context.setTimeout = function (fn, ms) {
    const id = realTimeout(fn, ms);
    if (ms === 40) active.add(id);
    return id;
  };
  context.clearTimeout = function (id) {
    active.delete(id);
    return realClear(id);
  };
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  const list = context.$('leaveList');
  list.querySelectorAll = function (selector) {
    if (selector !== '.perf6-receipt') return [];
    return list.children.filter(function (child) { return String(child.className || '').indexOf('perf6-receipt') >= 0; });
  };
  context.p5a1LeaveSubmitHf3FinishSuccess_ = async function () {
    context.hideAppSections();
    const node = context.document.createElement('div');
    node.className = 'perf6-receipt';
    node.classList.add('perf6-receipt');
    context.$('leaveList').appendChild(node);
    context.__listReceipt = node;
  };
  state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'PAIR-C2', hours: 8 };
  };
  await context.ABIS_LEAVE_DRAFT_SUBMIT.commit({ leave: context.currentLeaveDraft(), fromUser: true, op: {} });
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.perf6OwnsClear(), false);
  assert.equal(active.size, 1, '送出成功後仍只有一個 8 秒計時器');
  const banner = context.$('leaveSubmitQueueBanner');
  const listReceipt = context.__listReceipt;
  assert.equal(banner.classList.contains('hide'), false);
  assert.equal(listReceipt.classList.contains('hide'), false);
  await wait(70);
  assert.equal(banner.classList.contains('hide'), true);
  assert.equal(banner.textContent, '');
  assert.equal(listReceipt.classList.contains('hide'), true);

  const nav = host();
  nav.context.$('leaveType').value = 'ANNUAL';
  nav.context.$('startDate').value = '2026-12-16';
  nav.state.enqueue = function (payload) {
    return { requestId: payload.requestId, status: 'SUBMITTED', leaveId: 'NAV2', hours: 8 };
  };
  await nav.context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  const navBanner = nav.context.$('leaveSubmitQueueBanner');
  nav.context.showHome();
  assert.equal(navBanner.classList.contains('hide'), true);
  assert.equal(navBanner.textContent, '');
});

test('E002 讀佇列時不會 getItem 到 E001 留在共用舊鍵上的未完成請求', async function () {
  const { context, state, storage } = host();
  context.ABIS_LEAVE_POLL_WAITS_MS = [5000];
  context.$('leaveType').value = 'ANNUAL';
  context.$('startDate').value = '2026-12-16';
  let requestId = '';
  state.enqueue = function (payload) {
    requestId = payload.requestId;
    return { requestId: requestId, status: 'QUEUED', async: true };
  };
  state.status = function () { return { requests: [] }; };
  await context.ABIS_LEAVE_DRAFT_SUBMIT.commit();
  assert.equal(storage.has('abis_leave_submit_queue_v1'), false);
  const e001 = JSON.parse(storage.get('abis_leave_submit_queue_v1:B09706'));
  assert.equal(e001.requestId, requestId);
  assert.equal(e001.status, 'QUEUED');
  storage.set('abis_leave_submit_queue_v1', JSON.stringify(e001));
  context.showLogin();
  context.homeData.employee = { id: 'E002', name: '乙' };
  context.rememberedEmployeeId = 'E002';
  context.sessionToken = 'session-e002';
  const seen = [];
  const realGet = context.localStorage.getItem;
  context.localStorage.getItem = function (key) {
    const value = realGet(key);
    seen.push({ key: key, value: value });
    return value;
  };
  assert.equal(context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  assert.equal(seen.some(function (row) { return row.key === 'abis_leave_submit_queue_v1' && String(row.value || '').indexOf(requestId) >= 0; }), false);
  assert.equal(seen.some(function (row) { return row.key === 'abis_leave_submit_queue_v1'; }), false);
  const kept = JSON.parse(storage.get('abis_leave_submit_queue_v1:B09706'));
  assert.equal(kept.requestId, requestId);
  assert.equal(kept.status, 'QUEUED');
});

test('舊鍵遷移在寫入失敗、身分不明或別人先登入時都不會弄丟原本的未完成請求', async function () {
  const quota = host();
  const legacy = {
    requestId: 'WEB-SUBMIT-legacy-1',
    status: 'SENDING',
    employeeId: 'B09706',
    leave: {},
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  quota.storage.set('abis_leave_submit_queue_v1', JSON.stringify(legacy));
  const realSet = quota.context.localStorage.setItem;
  quota.context.localStorage.setItem = function (key, value) {
    if (key === 'abis_leave_submit_queue_v1:B09706') {
      const err = new Error('quota');
      err.name = 'QuotaExceededError';
      throw err;
    }
    return realSet(key, value);
  };
  quota.context.enterApp();
  assert.equal(quota.storage.has('abis_leave_submit_queue_v1'), true);
  assert.equal(JSON.parse(quota.storage.get('abis_leave_submit_queue_v1')).requestId, 'WEB-SUBMIT-legacy-1');
  assert.equal(quota.storage.has('abis_leave_submit_queue_v1:B09706'), false);

  const unknown = host();
  unknown.storage.set('abis_leave_submit_queue_v1', JSON.stringify({
    requestId: 'WEB-SUBMIT-unknown',
    status: 'QUEUED',
    leave: {},
    createdAt: Date.now(),
    updatedAt: Date.now()
  }));
  unknown.context.enterApp();
  assert.equal(unknown.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  assert.equal(unknown.storage.has('abis_leave_submit_queue_v1'), true);
  assert.equal(unknown.storage.has('abis_leave_submit_queue_v1:B09706'), false);
  unknown.context.homeData.employee = { id: '', name: '' };
  unknown.context.rememberedEmployeeId = '';
  unknown.context.enterApp();
  assert.equal(unknown.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  assert.equal(JSON.parse(unknown.storage.get('abis_leave_submit_queue_v1')).requestId, 'WEB-SUBMIT-unknown');

  const order = host();
  order.context.ABIS_LEAVE_POLL_WAITS_MS = [5000];
  const e001 = {
    requestId: 'WEB-SUBMIT-e001',
    status: 'QUEUED',
    employeeId: 'B09706',
    leave: { leaveTypeCode: 'ANNUAL', startDate: '2026-12-16' },
    createdAt: Date.now(),
    updatedAt: Date.now()
  };
  order.storage.set('abis_leave_submit_queue_v1', JSON.stringify(e001));
  order.context.showLogin();
  order.context.homeData.employee = { id: 'E002', name: '乙' };
  order.context.rememberedEmployeeId = 'E002';
  order.context.sessionToken = 'session-e002';
  order.state.status = function () { return { requests: [] }; };
  order.state.enqueue = function () { throw new Error('E002 must not send E001 request'); };
  order.context.enterApp();
  assert.equal(order.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue(), null);
  assert.equal(order.context.$('leaveSubmitQueueBanner') == null || order.context.$('leaveSubmitQueueBanner').classList.contains('hide'), true);
  assert.equal(JSON.parse(order.storage.get('abis_leave_submit_queue_v1')).requestId, 'WEB-SUBMIT-e001');
  assert.equal(order.storage.has('abis_leave_submit_queue_v1:E002'), false);
  order.context.homeData.employee = { id: 'B09706', name: '測試' };
  order.context.rememberedEmployeeId = 'B09706';
  order.context.sessionToken = 'synthetic-session';
  order.context.enterApp();
  const recovered = order.context.ABIS_LEAVE_DRAFT_SUBMIT.readQueue();
  assert.equal(recovered.requestId, 'WEB-SUBMIT-e001');
  assert.equal(recovered.status, 'QUEUED');
  assert.equal(order.storage.has('abis_leave_submit_queue_v1'), false);
  assert.equal(JSON.parse(order.storage.get('abis_leave_submit_queue_v1:B09706')).requestId, 'WEB-SUBMIT-e001');
});
