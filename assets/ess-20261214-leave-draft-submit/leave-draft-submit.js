/**
 * 請假草稿假別預設與可恢復送出。
 *
 * 這不是新的正式 Release Set。正式版維持 V153，本檔不進
 * ABIS_ESS_RELEASE_MANIFEST.json。後端 Index.html 必須在
 * leave-submit-hf3r1.js 之後載入本檔，行為才會生效。
 *
 * 已對齊後端 Draft PR #245（cursor/leave-submit-queue-08e6）。
 * 假別代碼：ANNUAL＝特休、PERSONAL＝事假。
 *
 * leaveDefaultType（唯讀）輸入 startDate、endDate、applicationType、
 * startTime、endTime（另帶既有 sessionToken）。輸出用
 * suggestedLeaveTypeCode 當預設。annualAvailableHours 已扣待核准預占，
 * 不減 annualReservedHours。呼叫失敗或未知 action 時不帶預設、維持空白、
 * 送出鍵不能按。不讀登入殼或 FAST4 部分首頁的 annualBalance.available。
 *
 * leaveSubmitEnqueue 業務失敗是 ok:true 且 status:"FAILED"（call 會解開
 * data，不是丟例外）。同一 requestId 已成功回同一張假單。已失敗但內容
 * 不同是 ok:false、REQUEST_PAYLOAD_CONFLICT，下一筆改用新的 requestId。
 * 同內容重試或查狀態才沿用舊 requestId。
 * leaveSubmitStatus 輸出 { requests: [...] }。省略 requestId 時後端回
 * 該員工最近 20 筆；指定且仍在佇列超過 90 秒時，後端會先跑完再回。
 * 佇列紀錄不存 session、PIN、token。
 *
 * 對齊後端 Draft PR #252（尚未部署；正式後端仍是 @198）：
 * 送出帶 async:true。新後端先寫耐久列，回 status QUEUED（另有
 * accepted、process:'leaveSubmitStatus'）。舊後端忽略這個旗標，
 * 仍直接回 SUBMITTED 或 FAILED，視為已結束，不再輪詢。
 * QUEUED／PROCESSING 立刻顯示「已送出，處理中」，送出鍵維持鎖定，
 * 用同一個 requestId 輪詢 leaveSubmitStatus（1.5s、2s、3s…）。60 秒以
 * 實際經過時間計算，逾時改顯示可離開此頁、結果會出現在假單清單，並停止
 * 新的查詢；已經送出的那一筆如實標示仍在處理。
 * 輪詢到 SUBMITTED／FAILED 用既有成功／失敗文案。重新載入沿用
 * localStorage 的同一筆要求。10 分鐘的 leaveSubmitRetryQueued 仍是後端安全網。
 *
 * 預設代理人（後端 #252）：defaultDelegateIds 最多 3 個、已驗證、有順序。
 * defaultDelegateId／defaultDelegateName 是後端選中的那一個（home 取第一個
 * 有效；proxyAvailability 有日期時取第一個不重疊的，否則第一個且
 * defaultDelegateOverlap 為真）。送出錯誤「此假別需指定代理人」同樣帶這組。
 * 沒有 defaultDelegateIds 的舊後端仍只看 defaultDelegateId。只預選
 * defaultDelegateId，且該 id 必須在候選清單裡。員工改過，或草稿還原了
 * proxyEmployeeId（含空白），都不覆蓋。若目前選的是我們自動帶入的，而
 * proxyAvailability 改選了另一個 id（前面的重疊），就改選新的並顯示提示。
 * 「此假別需指定代理人」在非同步送出時來自 leaveSubmitStatus 的 FAILED 列
 * （或包在該回應外層），不是 ok:false 的 enqueue。沒有選中的 id 就不預選、
 * 不顯示提示。proxyAvailability 的結果只對當時的日期與假別有效。
 *
 * EB-29 v4：還原草稿時，特休／事假若沒有本機手動紀錄就視為系統預設
 * （顯示提示、日期改變會重判）；使用者清成空白的假別在 @195 存不進
 * 伺服器（saveLeaveDraft 會擋 LEAVE_TYPE_REQUIRED），改存本機快照
 * abis_leave_draft_blank_v1，同版本重開時還原；後端若回
 * draft.blankLeaveTypeOk=true 則直接把空白存進伺服器。
 */
(function (global) {
  'use strict';

  var PICK_KEY = 'abis_leave_type_pick_v1';
  var QUEUE_KEY = 'abis_leave_submit_queue_v1';
  var ANNUAL = 'ANNUAL';
  var PERSONAL = 'PERSONAL';
  var HOURS_PER_FULL_DAY = 8;
  var QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
  var SUBMITTED_SHOW_MS = 10 * 60 * 1000; // EB-29 v7: a finished submit is a notice, not a permanent banner
  var LEAVE_FIELDS = [
    'leaveTypeCode', 'applicationType', 'startDate', 'endDate', 'startTime', 'endTime',
    'proxyEmployeeId', 'handover', 'reason', 'attachmentUrl', 'emergency'
  ];
  var QUEUE_FIELDS = [
    'requestId', 'draftId', 'draftVersion', 'leave', 'status', 'leaveId', 'errorCode',
    'message', 'createdAt', 'updatedAt', 'employeeId', 'hours', 'serverStatus', 'requestClosed',
    'pollPaused'
  ];
  // Backoff after a QUEUED enqueue. A separate timer stops new polls 60s after
  // the poll started, measured by wall clock, even if a status call is still open.
  var POLL_WAITS_MS = [1500, 2000, 3000, 4000, 5000, 6000, 8000, 10000, 10000, 10000];
  var POLL_CAP_MS = 60000;
  var ERROR_TEXT = {
    LEAVE_TYPE_REQUIRED: '請選擇假別',
    LEAVE_TYPE_INVALID: '假別不存在或未啟用',
    DRAFT_INACTIVE: '請假草稿已失效，請重新載入',
    DRAFT_VERSION_CONFLICT: '請假草稿已有較新的版本，請重新載入後再送出',
    REQUEST_PAYLOAD_CONFLICT: '此送出要求已結束，請重新送出'
  };

  var pick = { source: '', code: '', draftId: '', employeeId: '' };
  var defaultSeq = 0;
  var requestSeq = 0;
  var defaultTimer = null;
  var submitFlight = null;
  // EB-29 v9: number of sendRecord_ calls currently in flight (a retry button must not be shown for them)
  var sendingNow = 0;
  // EB-29 v9: when the bundle last showed a success toast (#msg) / finished a success operation (#opStatus)
  var lastMsgAt = 0;
  var lastMsgType = '';
  var lastOpSuccessAt = 0;
  // EB-29 v10: when the perf6 receipt (#perf6Receipt) was last painted
  var lastReceiptAt = 0;
  var RECEIPT_CLEAR_MS = 8000;
  var screenGen = 0;
  var sessionGen = 0;
  var receiptTimer = 0;
  var receiptTimerGen = 0;
  var pollServerPending = false;
  var pollDeadlineTimer = 0;
  var resumeTimerIds = [];
  var dismissedTerminalRequests_ = {};
  var submitFinishNav_ = false;
  var installed = false;
  var polling = false;
  var pollGen = 0;
  // op from the click that enqueued; used when a later poll reaches SUBMITTED. Not stored.
  var pendingFinish = null;
  // Default delegate: explicit choice and a restored draft both block preselect.
  var delegateUserSet = false;
  var delegateDraftHeld = false;
  var delegateHintOn = false;
  var delegateOverlapOn = false;
  var delegateApplying = false;
  var delegateOffer = null;
  var delegateAutoId = '';
  var delegateFromHome = null;
  var delegateAvailability = null;
  var delegateRequiredStash = null;
  // EB-29 v3 state
  var lastDecision = null;       // {code, available, requested} from the last leaveDefaultType reply
  var draftLoadsPending = 0;     // p5a108LoadDraft_ calls in flight
  var draftLoadEditMark = -1;    // editSeq when the oldest pending load started
  var editSeq = 0;               // user input/change events on the leave form
  var lastStatusRefreshAt = 0;   // resumeQueue_ status throttle
  var applySkipped = false;      // a late server draft was not applied over local edits
  var defaultStartedForLoad = false; // default already requested while the draft payload was applied
  var restoreStartedForLoad = false; // EB-29 v6: restore re-check already requested while the payload was applied
  // EB-29 v4 state
  var BLANK_KEY = 'abis_leave_draft_blank_v1';
  var blankSaveOk = false;       // backend accepts a blank leaveTypeCode in saveLeaveDraft (draft.blankLeaveTypeOk)
  var userBlankApplied = false;  // the last draft apply restored a local user-cleared (blank) snapshot

  function lang_() {
    return typeof currentLang === 'string' ? currentLang : 'ZH';
  }
  function requiredText_() {
    if (lang_() === 'VI') return 'Vui lòng chọn loại nghỉ';
    if (lang_() === 'TH') return 'โปรดเลือกประเภทการลา';
    return '請選擇假別';
  }
  function placeholderText_() {
    if (lang_() === 'VI') return 'Chọn';
    if (lang_() === 'TH') return 'เลือก';
    return '請選擇';
  }
  // EB-29 v6: signature of the inputs leaveDefaultType depends on. The "本次 Y" number is only
  // shown while it still belongs to the current inputs; otherwise it reads 計算中 (X is the
  // employee's balance and stays visible).
  function defaultSig_() {
    var l = currentLeave_();
    return [l.applicationType, l.startDate, l.endDate, l.startTime, l.endTime].join('|');
  }
  function defaultHintDetail_(code) {
    var d = lastDecision;
    if (!d || d.code !== code || d.available == null) return '';
    if (d.requested == null && !d.failed) return '';
    if (d.employeeId && d.employeeId !== employeeId_()) return '';
    var a = round2_(d.available);
    var r = d.requested == null ? null : round2_(d.requested);
    var pending = d.sig !== undefined && d.sig !== defaultSig_();
    // EB-29 v7: when the last re-check failed for these inputs (e.g. a half-shift the backend
    // could not price) X stays and Y shows a dash; the status line carries the reason.
    if (lang_() === 'VI') return ' (phep nam con ' + a + ' gio / don nay ' + (pending ? 'dang tinh...' : (r == null ? '—' : r + ' gio')) + ')';
    if (lang_() === 'TH') return ' (ลาพักร้อนคงเหลือ ' + a + ' ชม. / ครั้งนี้ ' + (pending ? 'กำลังคำนวณ…' : (r == null ? '—' : r + ' ชม.')) + ')';
    return '（特休可用 ' + a + ' HR／本次 ' + (pending ? '計算中…' : (r == null ? '—' : r + ' HR')) + '）';
  }
  // EB-29 v6: UI strings of the submit queue (banner, toasts, dialogs). VI/TH reuse the
  // bundle's NET_I18N (nt) where a key exists, otherwise the local table below.
  var UI_TEXT = {
    submitted: { ZH: '已送出', VI: 'Đã gửi đơn nghỉ', TH: 'ส่งใบลาแล้ว', bundle: 'submittedLeave' },
    sending: { ZH: '送出中', VI: 'Đang gửi', TH: 'กำลังส่ง' },
    failedPrefix: { ZH: '失敗：', VI: 'Gửi thất bại: ', TH: 'ส่งไม่สำเร็จ: ' },
    failedTitle: { ZH: '失敗', VI: 'Gửi thất bại', TH: 'ส่งไม่สำเร็จ' },
    retryHint: { ZH: '請再試一次', VI: 'Vui lòng thử lại', TH: 'โปรดลองอีกครั้ง' },
    retryBtn: { ZH: '再試一次', VI: 'Thử lại', TH: 'ลองอีกครั้ง' },
    statusSubmitted: { ZH: '已送出', VI: 'Đã gửi', TH: 'ส่งแล้ว' },
    statusQueued: { ZH: '排隊中', VI: 'Đang xếp hàng', TH: 'อยู่ในคิว' },
    statusProcessing: { ZH: '處理中', VI: 'Đang xử lý', TH: 'กำลังดำเนินการ' },
    statusFailed: { ZH: '失敗', VI: 'Thất bại', TH: 'ไม่สำเร็จ' },
    confirmCancel: { ZH: '取消', VI: 'Hủy', TH: 'ยกเลิก' },
    confirmWithdraw: { ZH: '確定撤回', VI: 'Xác nhận rút', TH: 'ยืนยันถอน' },
    closeViewer: { ZH: '關閉', VI: 'Đóng', TH: 'ปิด' },
    queued: { ZH: '已排入送出。關閉或離開這個畫面後，下次打開仍看得到狀態。', VI: 'Đã đưa vào hàng đợi gửi. Có thể đóng hoặc rời trang, lần sau mở lại vẫn thấy trạng thái.', TH: 'จัดคิวส่งแล้ว ปิดหรือออกจากหน้านี้ได้ ครั้งถัดไปจะยังเห็นสถานะ' },
    // async enqueue: durable "submitted, processing" while leaveSubmitStatus is still open
    processing: { ZH: '已送出，處理中', VI: 'Đã gửi, đang xử lý', TH: 'ส่งแล้ว กำลังดำเนินการ' },
    stillProcessing: {
      ZH: '仍在處理中，可以離開此頁；結果會出現在您的假單清單。',
      VI: 'Vẫn đang xử lý. Có thể rời trang; kết quả sẽ hiện trong danh sách đơn nghỉ.',
      TH: 'ยังกำลังดำเนินการ สามารถออกจากหน้านี้ได้ ผลจะแสดงในรายการใบลา'
    },
    serverPending: {
      ZH: '伺服器仍在處理這一筆，不會再送出新的查詢。',
      VI: 'Máy chủ vẫn đang xử lý yêu cầu này và sẽ không gửi thêm lần hỏi mới.',
      TH: 'เซิร์ฟเวอร์ยังประมวลผลรายการนี้อยู่ และจะไม่ส่งคำถามใหม่'
    },
    defaultDelegate: { ZH: '已帶入預設代理人', VI: 'Đã chọn người thay thế mặc định', TH: 'ใส่ผู้แทนเริ่มต้นแล้ว' },
    defaultDelegateOverlap: { ZH: '預設代理人此時段可能已有假單', VI: 'Người thay thế mặc định có thể trùng lịch nghỉ', TH: 'ผู้แทนเริ่มต้นอาจมีวันลาซ้อนในช่วงนี้' },
    useDefaultDelegate: { ZH: '帶入預設代理人', VI: 'Chọn người thay thế mặc định', TH: 'ใช้ผู้แทนเริ่มต้น' }
  };
  function uiText_(key) {
    var row = UI_TEXT[key] || {};
    var lang = lang_();
    if (lang !== 'ZH' && row.bundle && typeof nt === 'function') {
      try {
        var fromBundle = nt(row.bundle);
        if (fromBundle && fromBundle !== row.bundle) return String(fromBundle);
      } catch (ignore) {}
    }
    return row[lang] || row.ZH || '';
  }
  function defaultHint_(code) {
    if (lang_() === 'VI') return code === PERSONAL ? 'Đã chọn sẵn nghỉ việc riêng, vui lòng xác nhận' : 'Đã chọn sẵn phép năm, vui lòng xác nhận';
    if (lang_() === 'TH') return code === PERSONAL ? 'ตั้งค่าเริ่มต้นเป็นลากิจแล้ว โปรดยืนยันประเภทการลา' : 'ตั้งค่าเริ่มต้นเป็นลาพักร้อนแล้ว โปรดยืนยันประเภทการลา';
    return code === PERSONAL ? '已預設為事假，請確認假別' : '已預設為特休，請確認假別';
  }
  function el_(id) {
    try {
      if (typeof $ === 'function') return $(id);
    } catch (ignore) {}
    return document.getElementById(id);
  }
  function token_() {
    return typeof sessionToken === 'undefined' ? '' : String(sessionToken || '');
  }
  function employeeId_() {
    var id = '';
    try {
      id = homeData && homeData.employee && homeData.employee.id || '';
    } catch (ignore) {}
    if (!id && typeof rememberedEmployeeId === 'string') id = rememberedEmployeeId;
    return String(id || '').toUpperCase();
  }
  function draftId_() {
    return typeof p5a108DraftId === 'undefined' ? '' : String(p5a108DraftId || '');
  }
  function draftVersion_() {
    return typeof p5a108DraftVersion === 'undefined' ? 0 : Number(p5a108DraftVersion || 0);
  }
  function selectedCode_() {
    var sel = el_('leaveType');
    return sel ? String(sel.value || '').trim() : '';
  }
  function round2_(n) { return Math.round(Number(n) * 100) / 100; }
  function finiteOrNull_(value) {
    var n = Number(value);
    return isFinite(n) ? n : null;
  }
  function storageGet_(key) {
    try { return localStorage.getItem(key); } catch (ignore) { return null; }
  }
  function storageSet_(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (ignore) { return false; }
  }
  function storageRemove_(key) {
    try { localStorage.removeItem(key); } catch (ignore) {}
  }

  function cloneLeave_(leave) {
    var src = leave || {};
    var out = {};
    LEAVE_FIELDS.forEach(function (key) {
      if (key === 'emergency') out[key] = !!src[key];
      else out[key] = src[key] == null ? '' : String(src[key]);
    });
    return out;
  }
  function currentLeave_() {
    if (typeof currentLeaveDraft === 'function') return cloneLeave_(currentLeaveDraft());
    return cloneLeave_({
      leaveTypeCode: selectedCode_(),
      applicationType: el_('applicationType') && el_('applicationType').value,
      startDate: el_('startDate') && el_('startDate').value,
      endDate: el_('endDate') && el_('endDate').value,
      startTime: el_('startTime') && el_('startTime').value,
      endTime: el_('endTime') && el_('endTime').value,
      proxyEmployeeId: el_('proxyId') && el_('proxyId').value,
      handover: el_('handover') && el_('handover').value,
      reason: el_('reason') && el_('reason').value,
      attachmentUrl: el_('attachmentUrl') && el_('attachmentUrl').value,
      emergency: !!(el_('emergency') && el_('emergency').checked)
    });
  }
  function sameLeave_(a, b) {
    return JSON.stringify(cloneLeave_(a)) === JSON.stringify(cloneLeave_(b));
  }
  function leaveTypeCodes_() {
    var list = homeData && homeData.leaveTypes;
    if (!Array.isArray(list)) return [];
    return list.map(function (item) { return String(item && item.code || '').trim(); }).filter(Boolean);
  }
  function optionExists_(sel, code) {
    if (!code) return false;
    if (sel && sel.options && sel.options.length) {
      for (var i = 0; i < sel.options.length; i++) {
        if (String(sel.options[i].value || '') === code) return true;
      }
      return false;
    }
    return leaveTypeCodes_().indexOf(code) >= 0;
  }
  function hourSpan_(start, end) {
    var as = String(start || '').match(/^(\d{1,2}):(\d{2})$/);
    var bs = String(end || '').match(/^(\d{1,2}):(\d{2})$/);
    if (!as || !bs) return 0;
    var a = Number(as[1]) * 60 + Number(as[2]);
    var b = Number(bs[1]) * 60 + Number(bs[2]);
    if (!(b > a)) b += 1440;
    return (b - a) / 60;
  }
  function inclusiveDays_(start, end) {
    var a = Date.parse(String(start || '') + 'T00:00:00Z');
    var b = Date.parse(String(end || start || '') + 'T00:00:00Z');
    if (!isFinite(a) || !isFinite(b) || b < a) return 0;
    return Math.round((b - a) / 86400000) + 1;
  }
  function estimateRequestedHours(leave) {
    leave = leave || {};
    var app = String(leave.applicationType || 'FULL').toUpperCase();
    if (app === 'HOURLY') {
      var hours = hourSpan_(leave.startTime, leave.endTime);
      return hours > 0 ? round2_(hours) : null;
    }
    if (app === 'FIRST_HALF' || app === 'SECOND_HALF') return 4;
    if (!leave.startDate) return null;
    var days = inclusiveDays_(leave.startDate, leave.endDate || leave.startDate);
    return days > 0 ? round2_(days * HOURS_PER_FULL_DAY) : null;
  }
  function decideDefault(input) {
    input = input || {};
    if (input.balanceStatus !== 'OK' || input.annualAvailableHours == null || !isFinite(Number(input.annualAvailableHours))) {
      return { code: '', hint: requiredText_(), reason: 'BALANCE_UNAVAILABLE' };
    }
    var available = Number(input.annualAvailableHours);
    var requested = input.requestedHours == null ? null : Number(input.requestedHours);
    var enough = available > 0 && (requested == null || !(requested > 0) || available + 1e-9 >= requested);
    if (enough && input.hasAnnual) return { code: ANNUAL, hint: defaultHint_(ANNUAL), reason: 'ANNUAL_ENOUGH' };
    if (input.hasPersonal) return { code: PERSONAL, hint: defaultHint_(PERSONAL), reason: 'ANNUAL_SHORT' };
    return { code: '', hint: requiredText_(), reason: 'NO_CANDIDATE' };
  }

  function interpretBalance_(home) {
    if (!home || home.__fast4Partial || home.loginShell) return { status: 'UNAVAILABLE', available: null, annualOffered: true };
    var bal = home.annualBalance;
    if (!bal) return { status: 'UNAVAILABLE', available: null, annualOffered: true };
    var confirmed = String(bal.hrConfirmed || '');
    if (confirmed === '無台帳' || confirmed === 'DEFERRED' || !confirmed) return { status: 'UNAVAILABLE', available: null, annualOffered: true };
    if (confirmed === '不適用') return { status: 'OK', available: 0, annualOffered: false };
    var available = finiteOrNull_(bal.available);
    if (available == null) available = finiteOrNull_(bal.remainingHours);
    if (available == null) available = finiteOrNull_(bal.requestableHours);
    if (available == null && bal['可再申請HR'] != null) available = finiteOrNull_(bal['可再申請HR']);
    if (available == null) return { status: 'UNAVAILABLE', available: null, annualOffered: true };
    return { status: 'OK', available: available, annualOffered: true };
  }

  function isUnknownAction_(err) {
    var code = String(err && (err.code || err.errorCode) || '').toUpperCase();
    if (['UNKNOWN_ACTION', 'UNKNOWN_API', 'ACTION_NOT_FOUND', 'UNSUPPORTED_ACTION', 'INVALID_ACTION'].indexOf(code) >= 0) return true;
    var msg = String(err && err.message || '');
    if (msg === '不支援的操作') return true;
    if (/UNKNOWN_ACTION|ACTION_NOT_FOUND|UNSUPPORTED_ACTION/i.test(msg)) return true;
    if (/未知(的)?(動作|操作)/.test(msg) || /unknown action/i.test(msg)) return true;
    return false;
  }
  function employeeText_(code, serverMessage) {
    var key = String(code || '').toUpperCase();
    if (key === 'SUBMIT_FAILED') {
      var submitted = String(serverMessage || '').trim();
      return submitted || '送出沒有完成，請再試一次';
    }
    if (ERROR_TEXT[key]) return ERROR_TEXT[key];
    var msg = String(serverMessage || '').trim();
    if (msg === '請選擇假別' || msg.indexOf('LEAVE_TYPE_REQUIRED') >= 0) return '請選擇假別';
    if (!key && msg.indexOf('假別不存在或未啟用') >= 0 && !selectedCode_()) return '請選擇假別';
    if (msg === '假別不存在或未啟用') return msg;
    return '';
  }
  function mapLeaveTypeError_(err) {
    return employeeText_(err && (err.code || err.errorCode), err && err.message);
  }
  function readableFailure_(message, errorCode) {
    var mapped = employeeText_(errorCode, message);
    if (mapped) return mapped;
    var text = String(message || '').trim();
    if (!text || /session|token|pin|password/i.test(text)) return '送出沒有完成，請再試一次';
    return text.slice(0, 180);
  }

  function readPick_() {
    try {
      var parsed = JSON.parse(storageGet_(PICK_KEY) || 'null');
      if (!parsed || parsed.employeeId && employeeId_() && parsed.employeeId !== employeeId_()) return null;
      return parsed;
    } catch (ignore) { return null; }
  }
  function writePick_() {
    var row = {
      employeeId: employeeId_(),
      draftId: String(pick.draftId || ''),
      source: pick.source === 'manual' ? 'manual' : (pick.source === 'system' ? 'system' : ''),
      code: String(pick.code || '')
    };
    storageSet_(PICK_KEY, JSON.stringify(row));
  }
  // EB-29 v4: a type the employee cleared to blank cannot be saved on @195
  // (saveLeaveDraft_ -> assertLeaveTypeSelected_). Keep the cleared form locally,
  // tied to the draft id and the server version it was based on.
  function blankSaveOk_() {
    return blankSaveOk || global.ABIS_LEAVE_DRAFT_BLANK_SAVE === true;
  }
  function readBlank_() {
    try {
      var snap = JSON.parse(storageGet_(BLANK_KEY) || 'null');
      if (!snap || !snap.draftId) return null;
      if (snap.employeeId && employeeId_() && snap.employeeId !== employeeId_()) return null;
      if (Date.now() - Number(snap.at || 0) > 30 * 24 * 60 * 60 * 1000) { storageRemove_(BLANK_KEY); return null; }
      return snap;
    } catch (ignore) { return null; }
  }
  function writeBlank_() {
    var id = draftId_();
    if (!id) return;
    var leave = currentLeave_();
    leave.leaveTypeCode = '';
    storageSet_(BLANK_KEY, JSON.stringify({ employeeId: employeeId_(), draftId: id, baseVersion: draftVersion_(), leave: leave, at: Date.now() }));
  }
  function clearBlank_() { storageRemove_(BLANK_KEY); }
  function userClearedType_() {
    return pick.source === 'manual' && !pick.code && !selectedCode_();
  }
  // EB-29 v5: only a real choice (manual + a code) locks the system default. A type the
  // employee cleared to blank (manual + '') is NOT a lock: v3/v4 treated it as manual, so
  // applyDefault_/scheduleDefault_/refillLeaveLists_ returned early and a blank form could
  // never get the system default again (round 5 regression).
  function manualLock_() {
    return pick.source === 'manual' && !!pick.code;
  }
  function recheckFailText_(msg) {
    var text = String(msg || '').trim();
    if (/session|token|pin|password/i.test(text)) text = '';
    text = text.slice(0, 120);
    if (lang_() === 'VI') return 'Không thể kiểm tra lại phép năm' + (text ? ' (' + text + ')' : '') + ', vui lòng xác nhận loại nghỉ';
    if (lang_() === 'TH') return 'ตรวจสอบวันลาพักร้อนใหม่ไม่ได้' + (text ? ' (' + text + ')' : '') + ' โปรดยืนยันประเภทการลา';
    return '無法重新判斷特休是否足夠' + (text ? '（' + text + '）' : '') + '，請確認假別';
  }
  function sanitizeQueue_(row) {
    var src = row || {};
    var out = {};
    QUEUE_FIELDS.forEach(function (key) {
      if (src[key] != null) out[key] = src[key];
    });
    out.leave = cloneLeave_(src.leave);
    out.requestId = String(out.requestId || '');
    out.draftId = String(out.draftId || '');
    out.draftVersion = Number(out.draftVersion || 0);
    out.status = String(out.status || '');
    out.leaveId = String(out.leaveId || '');
    out.errorCode = String(out.errorCode || '');
    out.message = String(out.message || '');
    out.employeeId = String(out.employeeId || '');
    out.requestClosed = src.requestClosed === true;
    out.pollPaused = src.pollPaused === true;
    out.createdAt = Number(out.createdAt || Date.now());
    out.updatedAt = Number(out.updatedAt || Date.now());
    delete out.sessionToken;
    delete out.pin;
    delete out.accessToken;
    delete out.idToken;
    return out;
  }
  function queueKeyFor_(emp) {
    return QUEUE_KEY + ':' + String(emp || '');
  }
  function parseQueue_(raw) {
    try {
      var parsed = JSON.parse(raw || 'null');
      return parsed && parsed.requestId ? parsed : null;
    } catch (ignore) { return null; }
  }
  function migrateLegacyQueue_(empId) {
    var emp = String(empId || '');
    if (!emp) return;
    var raw = storageGet_(QUEUE_KEY);
    if (!raw) return;
    var legacy = parseQueue_(raw);
    if (!legacy || !legacy.employeeId || String(legacy.employeeId) !== emp) return;
    var perKey = queueKeyFor_(emp);
    var existingRaw = storageGet_(perKey);
    if (existingRaw) {
      var existing = parseQueue_(existingRaw);
      if (existing && String(existing.employeeId || '') === emp && String(existing.requestId) === String(legacy.requestId) && storageGet_(QUEUE_KEY) === raw) {
        storageRemove_(QUEUE_KEY);
      }
      return;
    }
    var serialized = JSON.stringify(sanitizeQueue_(legacy));
    if (!storageSet_(perKey, serialized)) return;
    var readBack = parseQueue_(storageGet_(perKey));
    if (!readBack || String(readBack.employeeId || '') !== emp || String(readBack.requestId) !== String(legacy.requestId)) return;
    if (storageGet_(QUEUE_KEY) !== raw) return;
    storageRemove_(QUEUE_KEY);
  }
  function readQueue_() {
    try {
      var emp = employeeId_();
      if (!emp) return null;
      var parsed = parseQueue_(storageGet_(queueKeyFor_(emp)));
      if (!parsed || !parsed.requestId) return null;
      if (!parsed.employeeId || String(parsed.employeeId) !== emp) return null;
      if (Date.now() - Number(parsed.createdAt || 0) > QUEUE_TTL_MS) {
        clearQueue_();
        return null;
      }
      if (String(parsed.status || '').toUpperCase() === 'SUBMITTED'
          && Date.now() - Number(parsed.updatedAt || parsed.createdAt || 0) > SUBMITTED_SHOW_MS) {
        clearQueue_();
        return null;
      }
      return sanitizeQueue_(parsed);
    } catch (ignore) { return null; }
  }
  function clearQueue_() {
    var emp = employeeId_();
    if (emp) storageRemove_(queueKeyFor_(emp));
    var legacy = parseQueue_(storageGet_(QUEUE_KEY));
    if (legacy && emp && legacy.employeeId && String(legacy.employeeId) === emp) storageRemove_(QUEUE_KEY);
    if (el_('leaveSubmitQueueBanner')) renderBanner_(null);
  }
  function writeQueue_(row) {
    var clean = sanitizeQueue_(row);
    var emp = String(clean.employeeId || employeeId_() || '');
    if (emp) storageSet_(queueKeyFor_(emp), JSON.stringify(clean));
    else storageSet_(QUEUE_KEY, JSON.stringify(clean));
  }

  function ensureStyle_() {
    if (!document.head || document.getElementById('abisLeaveDraftSubmitStyle')) return;
    var style = document.createElement('style');
    style.id = 'abisLeaveDraftSubmitStyle';
    style.textContent = '.leave-type-required-hint{display:inline-block;margin:4px 0 4px 8px;color:#b91c1c;font-weight:700;line-height:1.4}.leave-type-required-hint.hide{display:none!important}#leaveSubmitQueueBanner{margin:8px 0;padding:10px 12px;border-radius:10px;background:#eff6ff;color:#1e3a8a;font-weight:700;line-height:1.5}#leaveSubmitQueueBanner.failed{background:#fef2f2;color:#991b1b}#leaveSubmitQueueBanner.submitted{background:#ecfdf5;color:#166534}#leaveSubmitQueueBanner.hide{display:none!important}#leaveSubmitQueueRetry{margin-left:8px}.leave-default-delegate-hint{display:inline-block;margin:4px 0 4px 8px;color:#1e3a8a;font-weight:700}.leave-default-delegate-warn{display:block;margin:4px 0;color:#92400e;font-weight:700}.leave-default-delegate-hint.hide,.leave-default-delegate-warn.hide,#leaveDefaultDelegateApply.hide{display:none!important}#leaveDefaultDelegateApply{margin-left:8px}';
    document.head.appendChild(style);
  }
  function ensurePlaceholder_(sel) {
    if (!sel || !sel.options) return;
    for (var i = 0; i < sel.options.length; i++) {
      if (String(sel.options[i].value || '') === '') return;
    }
    var opt = document.createElement('option');
    opt.value = '';
    opt.textContent = placeholderText_();
    if (typeof sel.add === 'function') sel.add(opt, sel.options[0] || null);
    else if (typeof sel.insertBefore === 'function') sel.insertBefore(opt, sel.firstChild || null);
  }
  function ensureHint_() {
    var sel = el_('leaveType');
    var hint = el_('leaveTypeRequiredHint');
    if (!hint) {
      hint = document.createElement('span');
      hint.id = 'leaveTypeRequiredHint';
      hint.className = 'leave-type-required-hint';
      hint.setAttribute('role', 'status');
      if (sel && sel.parentNode && typeof sel.parentNode.insertBefore === 'function') sel.parentNode.insertBefore(hint, sel.nextSibling || null);
      else if (document.body) document.body.appendChild(hint);
    }
    return hint;
  }
  function syncGate_() {
    ensureStyle_();
    var code = selectedCode_();
    var hint = ensureHint_();
    var btn = el_('submitLeaveBtn');
    var locked = !!submitFlight;
    if (!code) {
      if (hint) {
        hint.textContent = requiredText_();
        if (hint.classList) hint.classList.remove('hide');
        hint.hidden = false;
      }
      if (btn) btn.disabled = true;
      return;
    }
    if (hint) {
      if (pick.source === 'system' && pick.code === code) {
        hint.textContent = defaultHint_(code) + defaultHintDetail_(code);
        if (hint.classList) hint.classList.remove('hide');
        hint.hidden = false;
      } else {
        hint.textContent = '';
        if (hint.classList) hint.classList.add('hide');
        hint.hidden = true;
      }
    }
    if (btn) btn.disabled = !!locked || queueLocksButton_();
  }
  // QUEUED / PROCESSING (and a send still in flight) keep the submit button locked
  // until SUBMITTED or FAILED. Navigation is still allowed.
  function queueLocksButton_() {
    if (sendingNow > 0) return true;
    var q = readQueue_();
    if (!q) return false;
    var st = String(q.status || '').toUpperCase();
    return st === 'QUEUED' || st === 'PROCESSING' || st === 'SENDING';
  }
  function setLeaveType_(code) {
    var sel = el_('leaveType');
    if (!sel) return;
    ensurePlaceholder_(sel);
    var appEl = el_('applicationType');
    var app = appEl ? String(appEl.value || '') : '';
    sel.value = code;
    if (code && typeof refreshApplicationModes === 'function') refreshApplicationModes();
    if (app && appEl) {
      var found = false;
      if (appEl.options) {
        for (var i = 0; i < appEl.options.length; i++) if (appEl.options[i].value === app) found = true;
      }
      if (found || !appEl.options || !appEl.options.length) appEl.value = app;
    }
    if (typeof toggleTimeFields === 'function') {
      try { toggleTimeFields(); } catch (ignore) {}
    }
  }
  // EB-29 v7: the bundle's statusLabel() only knows the business statuses (待主管 ...), so a
  // raw queue status such as SUBMITTED was shown untranslated in the success toast.
  function queueStatusText_(code) {
    var c = String(code || '').toUpperCase();
    var key = { SUBMITTED: 'statusSubmitted', QUEUED: 'statusQueued', SENDING: 'statusQueued', PROCESSING: 'statusProcessing', FAILED: 'statusFailed' }[c];
    return key ? uiText_(key) : String(code || '');
  }
  function submittedFake_(rec) {
    var h = rec && rec.hours;
    if (h === undefined || h === null || h === '' || !isFinite(Number(h))) {
      var est = estimateRequestedHours(rec && rec.leave);
      h = est > 0 ? est : '—';
    }
    var status = rec && rec.serverStatus ? rec.serverStatus : queueStatusText_(rec && rec.status);
    return { leaveId: rec && rec.leaveId, status: status, hours: h };
  }
  // EB-29 v7: static dialog/button text that ships untranslated in the HTML shell.
  function translateStaticText_() {
    try {
      var pairs = [['p4a14ConfirmCancel', 'confirmCancel'], ['p4a14ConfirmOk', 'confirmWithdraw']];
      for (var i = 0; i < pairs.length; i++) {
        var node = el_(pairs[i][0]);
        if (node) node.textContent = uiText_(pairs[i][1]);
      }
      if (document.querySelector) {
        var closeBtn = document.querySelector('button[onclick="p5a110CloseViewer_()"]');
        if (closeBtn) closeBtn.textContent = uiText_('closeViewer');
      }
    } catch (ignore) {}
  }
  // EB-29 v7 (item 5): the bundle shows the inner top bar (and its back button) only while
  // body has 'inner-view' (CSS: .rc2-inner-topbar{display:none}; body.inner-view .rc2-inner-topbar
  // {display:grid}). hf9's call() wrapper runs paintShell() on every home/homeBootstrap request
  // (and retry), and enterApp() does the same: both do body.remove('inner-view') + add('home-view')
  // while the leave form is open, and rc2UpdateInnerBar_ only watches section classes, not body.
  // Result: the bar is display:none, bbox null, with no inline style. Put it back.
  function ensureInnerView_() {
    try {
      var body = document.body, app = el_('app');
      if (!body || !body.classList || !app || !app.classList || app.classList.contains('hide')) return false;
      // EB-29 v8: also the leave list. withdrawLeave() ends with call('home') -> hf9 paintShell()
      // which removes body.inner-view while 我的假單 is open (round 9: no back button after a withdraw).
      var open = false;
      ['leaveForm', 'leaves'].forEach(function (id) {
        var node = el_(id);
        if (node && node.classList && !node.classList.contains('hide')) open = true;
      });
      if (!open) return false;
      if (body.classList.contains('inner-view') && !body.classList.contains('home-view')) return false;
      body.classList.remove('home-view');
      body.classList.add('inner-view');
      if (typeof rc2UpdateInnerBar_ === 'function') rc2UpdateInnerBar_();
      return true;
    } catch (ignore) { return false; }
  }
  var innerGuard = false;
  function installInnerViewGuard_() {
    if (innerGuard || typeof MutationObserver !== 'function' || !document.body) return;
    innerGuard = true;
    new MutationObserver(function () { ensureInnerView_(); }).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  // EB-29 v8 (item 2): leaveRuleHint is built by the bundle as
  //   單位：<unit>；最小單位：<n>；證明：<x>。<calendarHint>
  // with hard-coded full-width punctuation, and <unit> is a LEAVE_RULES sheet value that
  // localizedUnit() only maps for four exact strings (e.g. 半日 is left as is).
  var RULE_TERMS = {
    TH: [['前半班', 'ครึ่งกะแรก'], ['後半班', 'ครึ่งกะหลัง'], ['半日', 'ครึ่งวัน'], ['整日', 'เต็มวัน'], ['小時', 'ชั่วโมง'], ['日', 'วัน']],
    VI: [['前半班', 'nửa ca đầu'], ['後半班', 'nửa ca sau'], ['半日', 'nửa ngày'], ['整日', 'cả ngày'], ['小時', 'giờ'], ['日', 'ngày']]
  };
  var RULE_PUNCT = [['：', ': '], ['；', '; '], ['。', '. '], ['，', ', '], ['、', ', '], ['（', ' ('], ['）', ') '], ['／', '/']];
  function localizeRuleText_(text, lang) {
    var out = String(text == null ? '' : text);
    var terms = RULE_TERMS[lang];
    if (!terms || !/[　-〿一-鿿＀-￯]/.test(out)) return out;
    var i;
    for (i = 0; i < terms.length; i++) out = out.split(terms[i][0]).join(terms[i][1]);
    for (i = 0; i < RULE_PUNCT.length; i++) out = out.split(RULE_PUNCT[i][0]).join(RULE_PUNCT[i][1]);
    return out.replace(/\s+([;:.,)])/g, '$1').replace(/\s{2,}/g, ' ').trim();
  }
  function localizeRuleHint_() {
    try {
      var node = el_('leaveRuleHint');
      if (!node || lang_() === 'ZH') return;
      var before = String(node.textContent || '');
      var after = localizeRuleText_(before, lang_());
      if (after !== before) node.textContent = after;
    } catch (ignore) {}
  }
  var discardPending = false;
  var discardSnapshot = null;
  var FORM_FIELDS = ['startDate', 'endDate', 'startTime', 'endTime', 'handover', 'reason', 'attachmentUrl'];
  function optimisticDiscardClear_() {
    discardSnapshot = { leave: currentLeave_(), pick: { source: pick.source, code: pick.code, draftId: pick.draftId, employeeId: pick.employeeId }, decision: lastDecision };
    FORM_FIELDS.forEach(function (id) { var n = el_(id); if (n) n.value = ''; });
    var type = el_('leaveType');
    if (type) type.value = '';
    lastDecision = null;
    syncGate_();
  }
  // discard finished on the server: the next form is a brand-new draft (blank type; the system
  // default comes back as soon as dates are filled in, exactly like a first-time form)
  function resetAfterDiscard_() {
    pick.source = '';
    pick.code = '';
    pick.draftId = '';
    pick.employeeId = employeeId_();
    storageRemove_(PICK_KEY);
    clearBlank_();
    lastDecision = null;
    clearTimeout(defaultTimer);
    defaultSeq += 1;
    var type = el_('leaveType');
    if (type) type.value = '';
    var proxy = el_('proxyId');
    if (proxy && delegateAutoId && !delegateUserSet && String(proxy.value || '') === delegateAutoId) proxy.value = '';
    delegateUserSet = false;
    delegateDraftHeld = false;
    delegateHintOn = false;
    delegateOverlapOn = false;
    delegateAutoId = '';
    delegateOffer = null;
    delegateRequiredStash = null;
    clearDelegateAvailability_();
    syncDelegateHint_();
    renderDelegateOffer_();
    maybeApplyDefaultDelegate_();
    syncGate_();
  }
  function restoreAfterFailedDiscard_(snap) {
    var leave = snap.leave || {};
    FORM_FIELDS.forEach(function (id) { var n = el_(id); if (n) n.value = leave[id] == null ? '' : leave[id]; });
    if (leave.leaveTypeCode) setLeaveType_(leave.leaveTypeCode);
    var app = el_('applicationType');
    if (app && leave.applicationType) app.value = leave.applicationType;
    pick = snap.pick;
    lastDecision = snap.decision;
    writePick_();
    syncGate_();
  }
  function bannerText_(rec) {
    var status = String(rec && rec.status || '').toUpperCase();
    if (status === 'SUBMITTED') return uiText_('submitted') + (rec.leaveId ? (lang_() === 'ZH' ? ' ' : ' · ') + rec.leaveId : '');
    if (status === 'FAILED') return uiText_('failedPrefix') + (rec.message || uiText_('retryHint'));
    if ((status === 'QUEUED' || status === 'PROCESSING') && rec && rec.pollPaused) {
      return uiText_('stillProcessing') + (pollServerPending ? ' ' + uiText_('serverPending') : '');
    }
    if (status === 'QUEUED' || status === 'PROCESSING') return uiText_('processing');
    return uiText_('sending');
  }
  function renderBanner_(rec) {
    ensureStyle_();
    var banner = el_('leaveSubmitQueueBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'leaveSubmitQueueBanner';
      banner.setAttribute('role', 'status');
      var host = el_('app') || el_('leaveForm') || document.body;
      var topbar = el_('rc2InnerTopbar');
      if (host && typeof host.insertBefore === 'function') host.insertBefore(banner, topbar && topbar.parentNode === host ? topbar.nextSibling : (host.firstChild || null));
      else if (document.body) document.body.appendChild(banner);
    }
    if (rec && String(rec.status || '').toUpperCase() === 'SUBMITTED') {
      var dismissEmp = String(rec.employeeId || employeeId_() || '');
      if (dismissedTerminalRequests_[dismissEmp + '|' + String(rec.requestId || '')]) rec = null;
    }
    if (!rec || !rec.status) {
      if (banner.classList) banner.classList.add('hide');
      banner.textContent = '';
      if (banner.setAttribute) {
        banner.setAttribute('data-queue-state', '');
        banner.setAttribute('data-emp-id', '');
        banner.setAttribute('data-request-id', '');
        banner.setAttribute('data-leave-id', '');
      }
      return;
    }
    if (banner.classList) banner.classList.remove('hide');
    if (banner.setAttribute) {
      banner.setAttribute('data-queue-state', String(rec.status).toUpperCase());
      banner.setAttribute('data-emp-id', String(rec.employeeId || employeeId_() || ''));
      banner.setAttribute('data-request-id', String(rec.requestId || ''));
      banner.setAttribute('data-leave-id', String(rec.leaveId || ''));
    }
    banner.className = String(rec.status).toUpperCase() === 'FAILED' ? 'failed' : (String(rec.status).toUpperCase() === 'SUBMITTED' ? 'submitted' : '');
    banner.id = 'leaveSubmitQueueBanner';
    banner.textContent = '';
    var span = document.createElement('span');
    span.id = 'leaveSubmitQueueText';
    span.textContent = bannerText_(rec);
    banner.appendChild(span);
    var status = String(rec.status).toUpperCase();
    // EB-29 v9 (item 3): the first attempt of a slow enqueue (the backend runs the whole submit inside
    // leaveSubmitEnqueue, ~40 s in round 10) rendered "กำลังส่ง" + button "ลองอีกครั้ง", which reads as
    // "กำลังส่งลองอีกครั้ง" (sending, retrying). Offer the button only for FAILED or for a SENDING record
    // that no request is working on (e.g. restored after a reload).
    if (status === 'FAILED' || (status === 'SENDING' && !sendingNow)) {
      var button = document.createElement('button');
      button.type = 'button';
      button.id = 'leaveSubmitQueueRetry';
      button.textContent = uiText_('retryBtn');
      button.addEventListener('click', function () { api.retry(); });
      banner.appendChild(button);
    }
    syncGate_();
  }

  function normalizeStatusList_(res) {
    if (!res) return [];
    if (Array.isArray(res)) return res;
    if (Array.isArray(res.requests)) return res.requests;
    if (res.requestId && res.status) return [res];
    return [];
  }
  function newRequestId_() {
    var uuid = '';
    try {
      if (global.crypto && global.crypto.randomUUID) uuid = global.crypto.randomUUID();
    } catch (ignore) {}
    requestSeq += 1;
    if (!uuid) uuid = String(Date.now()) + '-' + Math.random().toString(16).slice(2);
    return 'WEB-SUBMIT-' + Date.now() + '-' + uuid + '-' + requestSeq;
  }

  function decisionFromDefaultType_(res) {
    if (!res || typeof res !== 'object') return { code: '', hint: requiredText_(), reason: 'BALANCE_UNAVAILABLE' };
    var code = String(res.suggestedLeaveTypeCode || '').trim();
    if (code === ANNUAL || code === PERSONAL) {
      return { code: code, hint: defaultHint_(code), reason: 'BACKEND', available: finiteOrNull_(res.annualAvailableHours), requested: finiteOrNull_(res.requestHours) };
    }
    if (res.annualAvailableHours == null && res.requestHours == null) {
      return { code: '', hint: requiredText_(), reason: 'BALANCE_UNAVAILABLE' };
    }
    var codes = leaveTypeCodes_();
    return decideDefault({
      balanceStatus: 'OK',
      annualAvailableHours: Number(res.annualAvailableHours),
      requestedHours: res.requestHours == null ? null : Number(res.requestHours),
      hasAnnual: codes.indexOf(ANNUAL) >= 0,
      hasPersonal: codes.indexOf(PERSONAL) >= 0
    });
  }
  async function resolveDefault_() {
    var blank = { code: '', hint: requiredText_(), reason: 'BALANCE_UNAVAILABLE' };
    if (typeof call !== 'function') return blank;
    var leave = currentLeave_();
    try {
      var res = await call('leaveDefaultType', {
        sessionToken: token_(),
        startDate: leave.startDate,
        endDate: leave.endDate,
        applicationType: leave.applicationType,
        startTime: leave.startTime,
        endTime: leave.endTime
      });
      return decisionFromDefaultType_(res);
    } catch (err) {
      // EB-29 v4: keep the error so a restored/system type is not wiped by a failed re-check.
      return { code: '', hint: requiredText_(), reason: 'RPC_ERROR', error: err && err.message ? String(err.message) : '' };
    }
  }
  async function applyDefault_(reason) {
    if (manualLock_()) return false;
    if (typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) return false;
    if (!leaveTypeCodes_().length) {
      // EB-29 v3: lists not loaded yet (login shell). refillLeaveLists_ re-runs this.
      ensureFullHome_();
      return false;
    }
    var seq = ++defaultSeq;
    var before = selectedCode_();
    var wasCleared = userClearedType_();
    var sigAtRequest = defaultSig_();
    var decision = await resolveDefault_();
    if (seq !== defaultSeq || manualLock_()) return false;
    var sel = el_('leaveType');
    if (!sel) return false;
    ensurePlaceholder_(sel);
    if (!decision.code && before && pick.source === 'system' && optionExists_(sel, before)
        && (decision.reason === 'RPC_ERROR' || reason === 'restore')) {
      if (lastDecision && lastDecision.code === before && lastDecision.available != null
          && (!lastDecision.employeeId || lastDecision.employeeId === employeeId_())) {
        lastDecision = { code: before, available: lastDecision.available, requested: null, sig: sigAtRequest, employeeId: employeeId_(), failed: true };
      } else {
        lastDecision = null;
      }
      syncGate_();
      if (typeof p5a108SetDraftStatus_ === 'function') p5a108SetDraftStatus_(recheckFailText_(decision.error), 'warning');
      return false;
    }
    if (!decision.code || !optionExists_(sel, decision.code)) {
      sel.value = '';
      if (!wasCleared) {
        pick.source = '';
        pick.code = '';
      }
      syncGate_();
      if (typeof p5a108SetDraftStatus_ === 'function') p5a108SetDraftStatus_(requiredText_(), 'warning');
      return false;
    }
    lastDecision = { code: decision.code, available: decision.available == null ? null : decision.available, requested: decision.requested == null ? null : decision.requested, sig: sigAtRequest, employeeId: employeeId_() };
    setLeaveType_(decision.code);
    pick.source = 'system';
    pick.code = decision.code;
    pick.draftId = draftId_();
    pick.employeeId = employeeId_();
    writePick_();
    syncGate_();
    if (defaultSig_() !== sigAtRequest) scheduleDefault_('hours'); // EB-29 v7: setLeaveType_ rebuilt applicationType
    if (typeof p5a108SetDraftStatus_ === 'function') p5a108SetDraftStatus_(decision.hint || defaultHint_(decision.code), '');
    if ((before !== decision.code || reason === 'new' || reason === 'blank-draft') && typeof message === 'function') {
      message((decision.hint || defaultHint_(decision.code)) + defaultHintDetail_(decision.code), 'warning');
    }
    if (before === decision.code) return true; // EB-29 v4: re-check only (restore / same result), nothing to save
    if (typeof p5a108DraftDirty !== 'undefined') p5a108DraftDirty = true;
    if (typeof p5a108SaveDraftNow_ === 'function') {
      await p5a108SaveDraftNow_(true);
      if (seq !== defaultSeq) return true;
      pick.draftId = draftId_();
      writePick_();
    }
    return true;
  }
  function scheduleDefault_(reason) {
    if (manualLock_()) return;
    clearTimeout(defaultTimer);
    var wait = typeof ABIS_LEAVE_DEFAULT_DEBOUNCE_MS === 'number' ? ABIS_LEAVE_DEFAULT_DEBOUNCE_MS : 200;
    defaultTimer = setTimeout(function () { applyDefault_(reason || 'hours'); }, wait);
  }
  function onLeaveTypeChange_() {
    var code = selectedCode_();
    // EB-29 v5: any employee change invalidates a pending/in-flight default
    // (a late result must not refill a type the employee just cleared or chose).
    clearTimeout(defaultTimer);
    defaultSeq += 1;
    lastDecision = null;
    pick.source = 'manual';
    pick.code = code;
    pick.draftId = draftId_();
    pick.employeeId = employeeId_();
    writePick_();
    onDelegateContextChange_();
    syncGate_();
  }
  function bindEditCounter_() {
    var form = el_('leaveForm');
    if (!form || form.__abisEditCounter || !form.addEventListener) return;
    form.__abisEditCounter = true;
    var bump = function () { editSeq += 1; };
    form.addEventListener('input', bump, true);
    form.addEventListener('change', bump, true);
  }
  // Exact fields from backend #252. Absent id => nothing to do.
  // home overlap is ignored (the server always sends false). A true overlap
  // comes from proxyAvailability or the submit error and only adds a warning.
  function pickDelegateInfo_(node) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return null;
    var id = node.defaultDelegateId != null ? String(node.defaultDelegateId).trim() : '';
    if (!id) return null;
    var ids = [];
    if (Array.isArray(node.defaultDelegateIds)) {
      var i;
      for (i = 0; i < node.defaultDelegateIds.length && ids.length < 3; i++) {
        var one = node.defaultDelegateIds[i] != null ? String(node.defaultDelegateIds[i]).trim() : '';
        if (one) ids.push(one);
      }
    }
    return {
      id: id,
      name: node.defaultDelegateName != null ? String(node.defaultDelegateName).trim() : '',
      overlap: node.defaultDelegateOverlap === true,
      ids: ids
    };
  }
  function readDefaultDelegate_() {
    var info = null;
    try {
      info = pickDelegateInfo_(homeData);
      if (!info && homeData && homeData.home && typeof homeData.home === 'object') info = pickDelegateInfo_(homeData.home);
    } catch (ignore) {}
    if (!info) info = delegateFromHome;
    var avail = freshAvailability_();
    if (avail && avail.blocked) return null;
    if (avail && avail.id) {
      return {
        id: avail.id,
        name: avail.name || (info && info.id === avail.id ? info.name : '') || '',
        overlap: avail.overlap === true,
        ids: avail.ids && avail.ids.length ? avail.ids : (info && info.ids) || []
      };
    }
    if (!info) return null;
    return { id: info.id, name: info.name, overlap: false, ids: info.ids || [] };
  }
  function delegateKeyFromLeave_(leave) {
    leave = leave || {};
    return [leave.leaveTypeCode || '', leave.startDate || '', leave.endDate || '', leave.applicationType || '', leave.startTime || '', leave.endTime || ''].join('|');
  }
  function delegateAvailKey_() {
    return delegateKeyFromLeave_(currentLeave_());
  }
  function freshAvailability_() {
    if (!delegateAvailability || delegateAvailability.key !== delegateAvailKey_()) return null;
    return delegateAvailability;
  }
  function clearDelegateAvailability_() {
    delegateAvailability = null;
  }
  function dropAutoDelegate_() {
    if (delegateUserSet || delegateDraftHeld) return;
    var sel = el_('proxyId');
    if (delegateAutoId && sel && String(sel.value || '') === delegateAutoId) {
      delegateApplying = true;
      try { sel.value = ''; } finally { delegateApplying = false; }
    }
    delegateAutoId = '';
    delegateHintOn = false;
    delegateOverlapOn = false;
    syncDelegateHint_();
    renderDelegateOffer_();
  }
  function onDelegateContextChange_() {
    var key = delegateAvailKey_();
    if (delegateAvailability && delegateAvailability.key === key) return;
    clearDelegateAvailability_();
    delegateRequiredStash = null;
    delegateOffer = null;
    renderDelegateOffer_();
    if (delegateUserSet || delegateDraftHeld || !delegateAutoId) return;
    dropAutoDelegate_();
    maybeApplyDefaultDelegate_();
  }
  function clearDelegateForNewForm_() {
    clearDelegateAvailability_();
    delegateRequiredStash = null;
    delegateOffer = null;
    if (!delegateUserSet && !delegateDraftHeld) dropAutoDelegate_();
    renderDelegateOffer_();
  }
  function clearDelegateIdentity_() {
    delegateRequiredStash = null;
    delegateFromHome = null;
    clearDelegateAvailability_();
    delegateOffer = null;
    delegateAutoId = '';
    delegateHintOn = false;
    delegateOverlapOn = false;
    delegateUserSet = false;
    delegateDraftHeld = false;
    syncDelegateHint_();
    renderDelegateOffer_();
  }
  function rememberDelegateStash_(info) {
    if (!info || !info.id) { delegateRequiredStash = null; return null; }
    delegateRequiredStash = {
      id: info.id,
      name: info.name || '',
      overlap: info.overlap === true,
      ids: info.ids || [],
      employeeId: employeeId_(),
      session: token_()
    };
    return delegateRequiredStash;
  }
  function liveDelegateStash_() {
    var stash = delegateRequiredStash;
    if (!stash || !stash.id) return null;
    if (stash.session !== token_() || (stash.employeeId && employeeId_() && stash.employeeId !== employeeId_())) {
      delegateRequiredStash = null;
      return null;
    }
    return stash;
  }
  function delegateInList_(id) {
    var code = String(id || '').trim();
    if (!code) return false;
    var list = null;
    try { list = homeData && homeData.proxyCandidates; } catch (ignore) {}
    if (Array.isArray(list)) {
      var found = false;
      var i;
      for (i = 0; i < list.length; i++) {
        if (list[i] && String(list[i].id || '') === code) { found = true; break; }
      }
      if (!found) return false;
    }
    var sel = el_('proxyId');
    if (!sel || !sel.options || !sel.options.length) return false;
    for (var n = 0; n < sel.options.length; n++) {
      if (String(sel.options[n].value || '') === code) return true;
    }
    return false;
  }
  function ensureDelegateNode_(id, tag) {
    var node = el_(id);
    if (node) return node;
    node = document.createElement(tag || 'span');
    node.id = id;
    var sel = el_('proxyId');
    if (sel && sel.parentNode && typeof sel.parentNode.insertBefore === 'function') sel.parentNode.insertBefore(node, sel.nextSibling || null);
    else if (document.body) document.body.appendChild(node);
    return node;
  }
  function showNode_(node, on) {
    if (!node || !node.classList) return;
    if (on) node.classList.remove('hide');
    else node.classList.add('hide');
  }
  function syncDelegateHint_() {
    var hint = ensureDelegateNode_('leaveDefaultDelegateHint', 'span');
    var warn = ensureDelegateNode_('leaveDefaultDelegateWarn', 'span');
    if (hint && hint.classList) hint.classList.add('leave-default-delegate-hint');
    if (warn && warn.classList) warn.classList.add('leave-default-delegate-warn');
    if (hint) hint.textContent = delegateHintOn ? uiText_('defaultDelegate') : '';
    var warnOn = !!(delegateOverlapOn && (delegateHintOn || (delegateOffer && delegateOffer.overlap)));
    if (warn) warn.textContent = warnOn ? uiText_('defaultDelegateOverlap') : '';
    showNode_(hint, delegateHintOn);
    showNode_(warn, warnOn);
  }
  function renderDelegateOffer_() {
    var sel = el_('proxyId');
    var id = delegateOffer && delegateOffer.id;
    var show = !!(id && sel && !sel.disabled && delegateInList_(id) && String(sel.value || '') !== id);
    var btn = el_('leaveDefaultDelegateApply');
    if (!show) {
      if (btn && btn.classList) btn.classList.add('hide');
      return false;
    }
    if (!btn) {
      btn = ensureDelegateNode_('leaveDefaultDelegateApply', 'button');
      btn.type = 'button';
      if (btn.addEventListener && !btn.__abisDelegateOffer) {
        btn.__abisDelegateOffer = true;
        btn.addEventListener('click', function () {
          if (!delegateOffer || !selectDelegate_(delegateOffer.id)) return;
          delegateUserSet = true;
          delegateHintOn = true;
          delegateOverlapOn = !!delegateOffer.overlap;
          delegateOffer = null;
          syncDelegateHint_();
          renderDelegateOffer_();
        });
      }
    }
    btn.textContent = uiText_('useDefaultDelegate');
    if (btn.classList) btn.classList.remove('hide');
    return true;
  }
  function dispatchChange_(node) {
    if (!node || typeof node.dispatchEvent !== 'function') return;
    var view = null;
    try { view = node.ownerDocument && node.ownerDocument.defaultView; } catch (ignore) {}
    if (!view) view = global;
    var Ctor = view && view.Event;
    if (typeof Ctor !== 'function') return;
    var ev = null;
    try { ev = new Ctor('change', { bubbles: true }); } catch (ignore2) {
      try { ev = new Ctor('change'); } catch (ignore3) { ev = null; }
    }
    if (!ev) return;
    node.dispatchEvent(ev);
  }
  function selectDelegate_(id) {
    var sel = el_('proxyId');
    if (!sel || sel.disabled) return false;
    var chosen = String(id || '').trim();
    if (!chosen || !delegateInList_(chosen)) return false;
    delegateApplying = true;
    try {
      sel.value = chosen;
      dispatchChange_(sel);
    } finally {
      delegateApplying = false;
    }
    return true;
  }
  function maybeApplyDefaultDelegate_() {
    if (delegateUserSet || delegateDraftHeld) return false;
    if (typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) return false;
    var sel = el_('proxyId');
    if (!sel || sel.disabled) return false;
    if (String(sel.value || '').trim()) return false;
    var info = readDefaultDelegate_();
    if (!info || !delegateInList_(info.id)) return false;
    if (!selectDelegate_(info.id)) return false;
    delegateAutoId = info.id;
    delegateHintOn = true;
    delegateOverlapOn = !!info.overlap;
    syncDelegateHint_();
    renderDelegateOffer_();
    try { if (typeof scheduleProxyAvailabilityCheck === 'function') scheduleProxyAvailabilityCheck(); } catch (ignore) {}
    return true;
  }
  function onProxyChange_() {
    if (delegateApplying) return;
    delegateUserSet = true;
    var info = readDefaultDelegate_();
    var sel = el_('proxyId');
    if (!info || !sel || String(sel.value || '') !== info.id) {
      delegateHintOn = false;
      delegateOverlapOn = false;
    }
    syncDelegateHint_();
    renderDelegateOffer_();
  }
  function delegateRequiredText_(source) {
    source = source || {};
    var parts = [source.message, source.error];
    var i;
    for (i = 0; i < parts.length; i++) {
      var message = parts[i];
      if (message && typeof message === 'object') message = message.message || message.error || '';
      if (String(message || '').indexOf('此假別需指定代理人') >= 0) return String(message);
    }
    return '';
  }
  function delegateFieldsFrom_(row, res) {
    return pickDelegateInfo_(row) || pickDelegateInfo_(res);
  }
  function delegateStatusSource_(res, hit) {
    var info = delegateFieldsFrom_(hit, res);
    var text = delegateRequiredText_(hit) || delegateRequiredText_(res);
    var source = { message: text, error: text };
    if (info) {
      source.defaultDelegateId = info.id;
      source.defaultDelegateName = info.name;
      source.defaultDelegateOverlap = info.overlap === true;
      source.defaultDelegateIds = info.ids || [];
    }
    return source;
  }
  function isDelegateRequired_(source) {
    return delegateRequiredText_(source).indexOf('此假別需指定代理人') >= 0;
  }
  function noteDelegateCall_(action, data, payload) {
    if (!data || typeof data !== 'object') return;
    if (action === 'home' || action === 'homeBootstrap') {
      var home = data.home && typeof data.home === 'object' ? data.home : data;
      if (!home || typeof home !== 'object' || Array.isArray(home)) return;
      var fromHome = pickDelegateInfo_(home);
      var tells = Object.prototype.hasOwnProperty.call(home, 'defaultDelegateId') || Object.prototype.hasOwnProperty.call(home, 'defaultDelegateIds');
      if (fromHome) delegateFromHome = { id: fromHome.id, name: fromHome.name, overlap: false, ids: fromHome.ids || [] };
      else if (tells) {
        delegateFromHome = null;
        if (!delegateUserSet && !delegateDraftHeld && delegateAutoId) dropAutoDelegate_();
      }
      return;
    }
    if (action !== 'proxyAvailability') return;
    var key = payload && payload.leave ? delegateKeyFromLeave_(payload.leave) : delegateAvailKey_();
    if (key !== delegateAvailKey_()) return;
    var requested = payload && (payload.proxyEmployeeId || (payload.leave && payload.leave.proxyEmployeeId));
    var blocked = data.available === false ? String(requested || '') : '';
    var avail = pickDelegateInfo_(data);
    if (avail && blocked && avail.id === blocked) avail = null;
    var sel = el_('proxyId');
    var current = sel ? String(sel.value || '') : '';
    var autoFilled = !delegateUserSet && !delegateDraftHeld && !!delegateAutoId && current === delegateAutoId;
    if (!avail || !avail.id) {
      delegateAvailability = { id: '', key: key, blocked: true, overlap: false, ids: [] };
      if (autoFilled) dropAutoDelegate_();
      return;
    }
    avail.key = key;
    avail.blocked = false;
    delegateAvailability = avail;
    if (autoFilled && avail.id !== current && delegateInList_(avail.id) && selectDelegate_(avail.id)) {
      delegateAutoId = avail.id;
      delegateHintOn = true;
      delegateOverlapOn = avail.overlap === true;
      syncDelegateHint_();
      renderDelegateOffer_();
      return;
    }
    if (delegateHintOn && current === avail.id) {
      delegateOverlapOn = avail.overlap === true;
      syncDelegateHint_();
    }
  }
  function noteDelegateResponse_(res) {
    if (!res || typeof res !== 'object' || res.ok !== false) return null;
    var text = typeof res.error === 'string' ? res.error : delegateRequiredText_(res.error || res);
    if (text.indexOf('此假別需指定代理人') < 0) return null;
    var info = pickDelegateInfo_(res);
    if (!info && res.error && typeof res.error === 'object') info = pickDelegateInfo_(res.error);
    if (!info) return null;
    return rememberDelegateStash_(info);
  }
  function noteDelegateRequired_(source) {
    source = source || {};
    if (!isDelegateRequired_(source)) {
      delegateOffer = null;
      renderDelegateOffer_();
      return false;
    }
    var info = pickDelegateInfo_(source) || liveDelegateStash_();
    if (!info || !delegateInList_(info.id)) {
      delegateOffer = null;
      renderDelegateOffer_();
      return false;
    }
    delegateOffer = info;
    if (info.overlap) delegateOverlapOn = true;
    syncDelegateHint_();
    renderDelegateOffer_();
    return true;
  }
  function attachDelegateStash_(err) {
    var stash = liveDelegateStash_();
    if (!err || !stash || err.defaultDelegateId) return err;
    if (!isDelegateRequired_(err)) return err;
    try {
      err.defaultDelegateId = stash.id;
      err.defaultDelegateName = stash.name;
      err.defaultDelegateOverlap = stash.overlap;
      err.defaultDelegateIds = stash.ids;
    } catch (ignore) {}
    return err;
  }
  function installDelegateResponseHook_() {
    var g = null;
    try { g = global.google; } catch (ignore) { g = null; }
    if (!g || !g.script || !g.script.run || g.script.run.__abisDelegateHook || typeof Proxy !== 'function') return;
    var root = g.script.run;
    function wrapRun(target) {
      return new Proxy(target, {
        get: function (obj, prop) {
          var value = obj[prop];
          if (prop === 'withSuccessHandler' && typeof value === 'function') {
            return function (fn) {
              return wrapRun(value.call(obj, function (res) {
                try { noteDelegateResponse_(res); } catch (ignore) {}
                return fn(res);
              }));
            };
          }
          return typeof value === 'function' ? value.bind(obj) : value;
        }
      });
    }
    try {
      var wrapped = wrapRun(root);
      wrapped.__abisDelegateHook = true;
      g.script.run = wrapped;
    } catch (ignore) {}
  }
  function noteDraftProxy_(data) {
    if (data && Object.prototype.hasOwnProperty.call(data, 'proxyEmployeeId')) delegateDraftHeld = true;
  }
  function bindDelegate_() {
    var sel = el_('proxyId');
    if (!sel || sel.__abisDelegateBound || !sel.addEventListener) return;
    sel.__abisDelegateBound = true;
    sel.addEventListener('change', onProxyChange_);
  }

  function bindFields_() {
    bindEditCounter_();
    var type = el_('leaveType');
    if (type && !type.__abisLeaveTypeBound && type.addEventListener) {
      type.__abisLeaveTypeBound = true;
      type.addEventListener('change', onLeaveTypeChange_);
    }
    ['startDate', 'endDate', 'startTime', 'endTime', 'applicationType'].forEach(function (id) {
      var node = el_(id);
      if (!node || node.__abisLeaveHoursBound || !node.addEventListener) return;
      node.__abisLeaveHoursBound = true;
      var fire = function () {
        scheduleDefault_('hours');
        if (pick.source === 'system' && selectedCode_()) syncGate_(); // EB-29 v6: mark Y stale right away
      };
      node.addEventListener('change', fire);
      node.addEventListener('input', fire);
      node.addEventListener('change', onDelegateContextChange_);
      node.addEventListener('input', onDelegateContextChange_);
    });
    bindDelegate_();
  }

  function captureFlight_() {
    return {
      employeeId: employeeId_(),
      screenGen: screenGen,
      pollGen: pollGen,
      session: token_(),
      sessionGen: sessionGen
    };
  }
  function flightAlive_(mark, guard) {
    if (!mark) return false;
    if (mark.employeeId !== employeeId_()) return false;
    if (mark.screenGen !== screenGen || mark.pollGen !== pollGen) return false;
    if (mark.session !== token_() || mark.sessionGen !== sessionGen) return false;
    if (!guard) return true;
    if (guard.gen != null && guard.gen !== pollGen) return false;
    if (guard.pollGen != null && guard.pollGen !== pollGen) return false;
    if (guard.screenGen != null && guard.screenGen !== screenGen) return false;
    if (guard.session != null && guard.session !== token_()) return false;
    if (guard.sessionGen != null && guard.sessionGen !== sessionGen) return false;
    if (guard.employeeId != null && guard.employeeId !== employeeId_()) return false;
    return true;
  }
  // A finished enqueue bumps pollGen on purpose. Logout and enterApp also bump
  // sessionGen, so the submit completion path keys off that, not pollGen.
  function sessionAlive_(mark) {
    if (!mark) return false;
    if (mark.employeeId !== employeeId_()) return false;
    if (mark.screenGen !== screenGen) return false;
    if (mark.session !== token_() || mark.sessionGen !== sessionGen) return false;
    return true;
  }
  function cancelResumeTimers_() {
    var i;
    for (i = 0; i < resumeTimerIds.length; i++) clearTimeout(resumeTimerIds[i]);
    resumeTimerIds = [];
  }
  function scheduleResume_(delay) {
    var mark = captureFlight_();
    var timer = setTimeout(function () {
      if (!flightAlive_(mark)) return;
      resumeQueue_();
    }, delay);
    resumeTimerIds.push(timer);
    unrefTimer_(timer);
  }
  function bumpSession_() {
    sessionGen += 1;
    screenGen += 1;
    pollGen += 1;
    polling = false;
    pollServerPending = false;
    pendingFinish = null;
    clearPollDeadline_();
    cancelReceiptTimer_();
    cancelResumeTimers_();
    if (typeof p5a1LeaveSubmitHf3SetSubmitting_ === 'function') p5a1LeaveSubmitHf3SetSubmitting_(false);
    if (typeof p5a1LeaveSubmitHf3Close_ === 'function') p5a1LeaveSubmitHf3Close_({ skipHistory: true, restoreFocus: false });
    if (typeof setAreaBusy_ === 'function') setAreaBusy_('leaveForm', false);
    if (typeof mutationBusy !== 'undefined') mutationBusy = false;
    if (typeof perf6ReleaseGate_ === 'function') perf6ReleaseGate_();
    else if (typeof PERF6_RELEASE_GATE_ === 'function') PERF6_RELEASE_GATE_();
    if (typeof ABIS_ASYNC_BUSY_TICKETS_ === 'object' && ABIS_ASYNC_BUSY_TICKETS_ && typeof abisAsyncReleaseBusy_ === 'function') {
      Object.keys(ABIS_ASYNC_BUSY_TICKETS_).forEach(function (ticket) { abisAsyncReleaseBusy_(ticket); });
    }
    submitFlight = null;
    sendingNow = 0;
  }
  async function refreshStatus_(requestId, guard) {
    var flight = captureFlight_();
    if (typeof call !== 'function' || !token_()) return readQueue_();
    try {
      var payload = { sessionToken: token_() };
      if (requestId) payload.requestId = requestId;
      var res = await call('leaveSubmitStatus', payload);
      if (!flightAlive_(flight, guard)) return readQueue_();
      var items = normalizeStatusList_(res);
      var hit = null;
      for (var i = 0; i < items.length; i++) {
        // EB-29 v7: with no request id (fresh login) only adopt a request still in flight; the
        // server list is the newest 20 rows, so a finished/withdrawn one is history, not a banner.
        var itemStatus = String(items[i] && items[i].status || '').toUpperCase();
        if (requestId ? (items[i] && items[i].requestId === requestId) : (itemStatus === 'QUEUED' || itemStatus === 'PROCESSING')) { hit = items[i]; break; }
      }
      if (!hit) return readQueue_();
      var local = readQueue_() || {};
      var previous = String(local.status || '');
      local.requestId = String(hit.requestId || local.requestId || requestId || '');
      local.status = String(hit.status || local.status || '').toUpperCase();
      local.leaveId = hit.leaveId || local.leaveId || '';
      local.errorCode = String(hit.errorCode || hit.code || '');
      local.message = local.status === 'FAILED' ? readableFailure_(hit.message, local.errorCode) : String(hit.message || '');
      if (local.errorCode === 'REQUEST_PAYLOAD_CONFLICT') local.requestClosed = true;
      local.draftId = local.draftId || hit.draftId || '';
      local.draftVersion = local.draftVersion || Number(hit.draftVersion || 0);
      local.leave = local.leave || cloneLeave_(hit.leave);
      local.employeeId = local.employeeId || employeeId_();
      local.createdAt = local.createdAt || Date.now();
      local.updatedAt = Date.now();
      local.hours = hit.hours != null ? hit.hours : local.hours;
      local.serverStatus = hit.serverStatus || local.serverStatus || '';
      writeQueue_(local);
      renderBanner_(readQueue_());
      if (local.status === 'FAILED') noteDelegateRequired_(delegateStatusSource_(res, hit));
      else if (local.status === 'SUBMITTED') {
        delegateOffer = null;
        renderDelegateOffer_();
        scheduleReceiptClear_({ empId: local.employeeId || employeeId_(), requestId: local.requestId, leaveId: local.leaveId });
      }
      onTerminal_(previous, readQueue_());
      return readQueue_();
    } catch (err) {
      if (!flightAlive_(flight, guard)) return readQueue_();
      return readQueue_();
    }
  }
  // A poll (or a reload) learned the final row. startDurable_ still owns the
  // click that is in flight, so this stays quiet until that promise settles.
  function onTerminal_(previous, local) {
    if (!local) return;
    var status = String(local.status || '').toUpperCase();
    var prev = String(previous || '').toUpperCase();
    if (!status || status === prev) return;
    if (status !== 'SUBMITTED' && status !== 'FAILED') return;
    if (local.pollPaused) {
      local.pollPaused = false;
      writeQueue_(local);
      renderBanner_(local);
    }
    if (submitFlight) return;
    pendingFinish = pendingFinish && pendingFinish.requestId === local.requestId ? pendingFinish : null;
    if (status === 'SUBMITTED') {
      clearDelegateForNewForm_();
      pick.source = '';
      pick.code = '';
      storageRemove_(PICK_KEY);
      clearBlank_();
      var finish = pendingFinish;
      pendingFinish = null;
        if (finish && finish.op && typeof p5a1LeaveSubmitHf3FinishSuccess_ === 'function') {
        submitFinishNav_ = true;
        Promise.resolve(p5a1LeaveSubmitHf3FinishSuccess_(submittedFake_(local), finish.op, local.requestId, false)).catch(function () {
          if (typeof message === 'function') message(uiText_('submitted'), 'success');
        }).then(function () {
          submitFinishNav_ = false;
          if (!perf6OwnsClear_()) scheduleReceiptClear_({ empId: local.employeeId || employeeId_(), requestId: local.requestId, leaveId: local.leaveId });
        });
      } else if (typeof message === 'function') {
        message(uiText_('submitted'), 'success');
      }
    } else {
      pendingFinish = null;
      if (typeof p5a1LeaveSubmitHf3SetSubmitting_ === 'function') p5a1LeaveSubmitHf3SetSubmitting_(false);
      if (typeof mutationBusy !== 'undefined') mutationBusy = false;
      if (typeof p5a1LeaveSubmitHf3ShowError_ === 'function') p5a1LeaveSubmitHf3ShowError_(uiText_('failedTitle'), local.message || uiText_('retryHint'), '');
      if (typeof message === 'function') message(uiText_('failedPrefix') + (local.message || uiText_('retryHint')), 'warning');
    }
    syncGate_();
  }
  function pollWaits_() {
    var custom = global.ABIS_LEAVE_POLL_WAITS_MS;
    var src = Array.isArray(custom) ? custom : POLL_WAITS_MS;
    var out = [];
    var sum = 0;
    var i;
    for (i = 0; i < src.length; i++) {
      var n = Number(src[i]);
      if (!isFinite(n) || n < 0) continue;
      if (sum >= pollCapMs_()) break;
      if (sum + n > pollCapMs_()) n = pollCapMs_() - sum;
      out.push(n);
      sum += n;
    }
    return out;
  }
  function unrefTimer_(timer) {
    if (timer && typeof timer.unref === 'function') timer.unref();
  }
  function pollCapMs_() {
    var custom = global.ABIS_LEAVE_POLL_CAP_MS;
    if (typeof custom === 'number' && isFinite(custom) && custom >= 0) return custom;
    return POLL_CAP_MS;
  }
  function clearPollDeadline_() {
    if (pollDeadlineTimer) {
      clearTimeout(pollDeadlineTimer);
      pollDeadlineTimer = 0;
    }
  }
  function pausePoll_(requestId, serverPending) {
    polling = false;
    pollServerPending = !!serverPending;
    clearPollDeadline_();
    var row = readQueue_();
    if (!row || row.requestId !== requestId) return;
    var status = String(row.status || '').toUpperCase();
    if (status !== 'QUEUED' && status !== 'PROCESSING' && status !== 'SENDING') return;
    row.pollPaused = true;
    row.updatedAt = Date.now();
    writeQueue_(row);
    renderBanner_(row);
    syncGate_();
  }
  function pollSoon_(requestId) {
    if (!requestId) return;
    var row = readQueue_();
    if (row && row.requestId === requestId && row.pollPaused) {
      row.pollPaused = false;
      writeQueue_(row);
      renderBanner_(row);
    }
    pollGen += 1;
    var gen = pollGen;
    var session = token_();
    var deadline = Date.now() + pollCapMs_();
    var inflight = 0;
    polling = true;
    pollServerPending = false;
    clearPollDeadline_();
    var pollFlight = captureFlight_();
    pollDeadlineTimer = setTimeout(function () {
      pollDeadlineTimer = 0;
      if (!flightAlive_(pollFlight) || gen !== pollGen || token_() !== session) return;
      pausePoll_(requestId, inflight > 0);
    }, Math.max(0, deadline - Date.now()));
    unrefTimer_(pollDeadlineTimer);
    var waits = pollWaits_();
    var index = 0;
    var openStatus = function (next) {
      var status = String(next && next.status || '').toUpperCase();
      return status === 'QUEUED' || status === 'PROCESSING' || status === 'SENDING';
    };
    var step = function () {
      if (gen !== pollGen || token_() !== session) return;
      if (Date.now() >= deadline || index >= waits.length) {
        pausePoll_(requestId, inflight > 0);
        return;
      }
      var wait = waits[index++];
      var remain = deadline - Date.now();
      if (!(remain > 0)) { pausePoll_(requestId, inflight > 0); return; }
      if (wait > remain) wait = remain;
      var timer = setTimeout(function () {
        if (!flightAlive_(pollFlight) || gen !== pollGen || token_() !== session) return;
        if (Date.now() >= deadline) { pausePoll_(requestId, true); return; }
        inflight += 1;
        refreshStatus_(requestId, pollFlight).then(function (next) {
          inflight -= 1;
          if (!flightAlive_(pollFlight) || gen !== pollGen || token_() !== session) return;
          if (Date.now() >= deadline) {
            if (openStatus(next)) pausePoll_(requestId, false);
            else { polling = false; pollServerPending = false; clearPollDeadline_(); }
            return;
          }
          if (openStatus(next)) step();
          else { polling = false; pollServerPending = false; clearPollDeadline_(); }
        }, function () {
          inflight -= 1;
          if (!flightAlive_(pollFlight) || gen !== pollGen || token_() !== session) return;
          if (Date.now() >= deadline) pausePoll_(requestId, false);
        });
      }, wait);
      unrefTimer_(timer);
    };
    step();
  }
  function failRecord_(record, err) {
    record.status = 'FAILED';
    record.errorCode = String(err && (err.code || err.errorCode) || '');
    record.message = readableFailure_(err && err.message, record.errorCode);
    if (record.errorCode === 'REQUEST_PAYLOAD_CONFLICT') record.requestClosed = true;
    record.updatedAt = Date.now();
    writeQueue_(record);
    renderBanner_(record);
    noteDelegateRequired_(err);
    if (record.message === '請選擇假別') syncGate_();
    return record;
  }
  function applyEnqueueResult_(record, res) {
    var status = String(res && res.status || '').toUpperCase();
    if (['QUEUED', 'PROCESSING', 'SUBMITTED', 'FAILED'].indexOf(status) < 0) status = 'QUEUED';
    record.status = status;
    record.leaveId = res && res.leaveId || '';
    record.errorCode = res && (res.errorCode || res.code) || '';
    record.hours = res && res.hours;
    record.serverStatus = res && res.serverStatus || (status === 'SUBMITTED' ? (res && res.leaveStatus || '') : '');
    record.message = status === 'FAILED' ? readableFailure_(res && res.message, record.errorCode) : '';
    if (record.errorCode === 'REQUEST_PAYLOAD_CONFLICT') record.requestClosed = true;
    record.updatedAt = Date.now();
    writeQueue_(record);
    renderBanner_(record);
    if (status === 'FAILED') noteDelegateRequired_(res);
    else { delegateOffer = null; renderDelegateOffer_(); }
    if (status === 'QUEUED' || status === 'PROCESSING') pollSoon_(record.requestId);
    else {
      pollGen += 1;
      polling = false;
    }
    if (status === 'SUBMITTED') scheduleReceiptClear_({ empId: record.employeeId || employeeId_(), requestId: record.requestId, leaveId: record.leaveId });
    return record;
  }
  async function fallbackSubmit_(record) {
    var flight = captureFlight_();
    try {
      var result = await call('submitLeave', {
        sessionToken: token_(),
        leave: record.leave,
        requestId: record.requestId,
        draftId: record.draftId,
        draftVersion: record.draftVersion
      });
      if (!flightAlive_(flight)) return record;
      record.status = 'SUBMITTED';
      record.leaveId = result && result.leaveId || '';
      record.hours = result && result.hours;
      record.serverStatus = result && result.status || '';
      record.message = '';
      record.errorCode = '';
      record.updatedAt = Date.now();
      writeQueue_(record);
      renderBanner_(record);
      scheduleReceiptClear_({ empId: record.employeeId || employeeId_(), requestId: record.requestId, leaveId: record.leaveId });
      return record;
    } catch (err) {
      if (!flightAlive_(flight)) return record;
      if (err && err.kind === 'TRANSPORT') {
        record.status = 'SENDING';
        record.message = '送出中';
        record.updatedAt = Date.now();
        writeQueue_(record);
        renderBanner_(record);
        if (typeof p4a13ConfirmSubmitResult_ === 'function') {
          var recovered = await p4a13ConfirmSubmitResult_(record.requestId, null);
          if (!flightAlive_(flight)) return record;
          if (recovered && recovered.leaveId) {
            record.status = 'SUBMITTED';
            record.leaveId = recovered.leaveId;
            record.hours = recovered.hours;
            record.serverStatus = recovered.status || '';
            record.message = '';
            writeQueue_(record);
            renderBanner_(record);
          }
        }
        return record;
      }
      return failRecord_(record, err);
    }
  }
  async function sendRecord_(record) {
    var flight = captureFlight_();
    var counted = sessionAlive_(flight);
    if (counted) sendingNow++;
    try {
      return await sendRecordOnce_(record);
    } finally {
      if (counted && sessionAlive_(flight) && sendingNow > 0) sendingNow--;
      try {
        var cur = readQueue_();
        // attempt finished but still unknown (TRANSPORT): now the manual retry button is appropriate
        if (sessionAlive_(flight) && !sendingNow && cur && String(cur.status).toUpperCase() === 'SENDING') renderBanner_(cur);
      } catch (ignore) {}
    }
  }
  async function sendRecordOnce_(record) {
    var flight = captureFlight_();
    writeQueue_(record);
    renderBanner_(record);
    try {
      var result = await call('leaveSubmitEnqueue', {
        sessionToken: token_(),
        requestId: record.requestId,
        draftId: record.draftId,
        draftVersion: record.draftVersion,
        leave: record.leave,
        async: true
      });
      if (!flightAlive_(flight)) return record;
      return applyEnqueueResult_(record, result);
    } catch (err) {
      if (!flightAlive_(flight)) return record;
      if (isUnknownAction_(err)) return fallbackSubmit_(record);
      if (err && err.kind === 'TRANSPORT') {
        record.status = 'SENDING';
        record.message = '送出中';
        record.updatedAt = Date.now();
        writeQueue_(record);
        renderBanner_(record);
        await refreshStatus_(record.requestId, flight);
        if (!flightAlive_(flight)) return record;
        var cur = readQueue_() || record;
        var st = String(cur.status || '').toUpperCase();
        if (st === 'QUEUED' || st === 'PROCESSING') pollSoon_(cur.requestId);
        return cur;
      }
      return failRecord_(record, err);
    }
  }
  async function durableCommit_(ctx) {
    var flight = captureFlight_();
    var existing = readQueue_();
    if (existing && (existing.status === 'QUEUED' || existing.status === 'PROCESSING' || existing.status === 'SENDING')) {
      renderBanner_(existing);
      if (existing.status === 'SENDING') return sendRecord_(existing);
      await refreshStatus_(existing.requestId, flight);
      if (!flightAlive_(flight)) return existing;
      return readQueue_() || existing;
    }
    var leave = cloneLeave_(ctx && ctx.leave || currentLeave_());
    if (!String(leave.leaveTypeCode || '').trim()) {
      syncGate_();
      var missing = new Error('請選擇假別');
      missing.code = 'LEAVE_TYPE_REQUIRED';
      throw missing;
    }
    if (typeof p5a108FlushDraft_ === 'function') {
      var ready = await p5a108FlushDraft_();
      if (!flightAlive_(flight)) return readQueue_();
      if (!ready) {
        var syncErr = new Error(typeof p5a108DraftText_ === 'function' ? p5a108DraftText_('saveFail') : '草稿尚未同步');
        throw syncErr;
      }
      leave = cloneLeave_(currentLeave_());
    }
    existing = readQueue_();
    var reuse = !!(existing && !existing.requestClosed && existing.status === 'FAILED' && sameLeave_(existing.leave, leave));
    var record = sanitizeQueue_({
      requestId: reuse ? existing.requestId : newRequestId_(),
      draftId: draftId_(),
      draftVersion: draftVersion_(),
      leave: leave,
      status: 'SENDING',
      leaveId: '',
      errorCode: '',
      message: '',
      createdAt: reuse && existing.createdAt ? existing.createdAt : Date.now(),
      updatedAt: Date.now(),
      employeeId: employeeId_()
    });
    return sendRecord_(record);
  }
  function startDurable_(ctx) {
    if (submitFlight) return submitFlight;
    var flight = captureFlight_();
    var currentFlight = Promise.resolve().then(function () { return durableCommit_(ctx); }).then(async function (rec) {
      if (!sessionAlive_(flight)) return rec;
      if (rec && rec.status === 'SUBMITTED' && ctx && ctx.fromUser) {
        clearDelegateForNewForm_();
        pick.source = '';
        pick.code = '';
        storageRemove_(PICK_KEY);
        clearBlank_();
        var fake = submittedFake_(rec);
        submitFinishNav_ = true;
        try {
          if (typeof p5a1LeaveSubmitHf3FinishSuccess_ === 'function' && ctx.op) {
            await p5a1LeaveSubmitHf3FinishSuccess_(fake, ctx.op, rec.requestId, false);
          } else if (typeof p4a13FinishSubmitSuccess_ === 'function' && ctx.op) {
            await p4a13FinishSubmitSuccess_(fake, ctx.op, rec.requestId, false);
          }
        } finally {
          submitFinishNav_ = false;
        }
        if (!perf6OwnsClear_()) scheduleReceiptClear_({ empId: rec.employeeId || employeeId_(), requestId: rec.requestId, leaveId: rec.leaveId });
      } else if (rec && rec.status === 'FAILED') {
        if (typeof p5a1LeaveSubmitHf3SetSubmitting_ === 'function') p5a1LeaveSubmitHf3SetSubmitting_(false);
        if (typeof mutationBusy !== 'undefined') mutationBusy = false;
        if (typeof p5a1LeaveSubmitHf3ShowError_ === 'function') p5a1LeaveSubmitHf3ShowError_(uiText_('failedTitle'), rec.message || uiText_('retryHint'), '');
        if (typeof message === 'function') message(uiText_('failedPrefix') + (rec.message || uiText_('retryHint')), 'warning');
      } else if (rec && ctx && ctx.fromUser) {
        var openStatus = String(rec.status || '').toUpperCase();
        if (typeof p5a1LeaveSubmitHf3SetSubmitting_ === 'function') p5a1LeaveSubmitHf3SetSubmitting_(false);
        if (typeof mutationBusy !== 'undefined') mutationBusy = false;
        if (openStatus === 'QUEUED' || openStatus === 'PROCESSING') {
          pendingFinish = { requestId: rec.requestId, op: ctx.op || null };
        } else {
          if (typeof p5a1LeaveSubmitHf3ShowError_ === 'function') p5a1LeaveSubmitHf3ShowError_(uiText_('sending'), uiText_('queued'), '');
          if (typeof message === 'function') message(uiText_('sending'), 'warning');
        }
      }
        return rec;
      }).catch(function (err) {
        if (!sessionAlive_(flight)) return null;
        var mapped = mapLeaveTypeError_(err) || (err && err.message) || requiredText_();
        if (typeof message === 'function') message(mapped, 'warning');
        if (typeof mutationBusy !== 'undefined') mutationBusy = false;
        if (typeof p5a1LeaveSubmitHf3SetSubmitting_ === 'function') p5a1LeaveSubmitHf3SetSubmitting_(false);
        return null;
      }).finally(function () {
      if (submitFlight === currentFlight) submitFlight = null;
      if (sessionAlive_(flight) || submitFlight === null) syncGate_();
    });
    submitFlight = currentFlight;
    syncGate_();
    return submitFlight;
  }
  function retry() {
    var existing = readQueue_();
    if (!existing || existing.status === 'SUBMITTED') return Promise.resolve(existing);
    if (submitFlight) return submitFlight;
    var flight = captureFlight_();
    var currentFlight = sendRecord_(existing).finally(function () {
      if (submitFlight === currentFlight) submitFlight = null;
      if (sessionAlive_(flight) || submitFlight === null) syncGate_();
    });
    submitFlight = currentFlight;
    return submitFlight;
  }
  async function resumeQueue_() {
    var local = readQueue_();
    var flight = captureFlight_();
    if (!local) {
      var nowMs = Date.now();
      if (nowMs - lastStatusRefreshAt < 30000) {
        if (el_('leaveSubmitQueueBanner')) renderBanner_(null);
        return null;
      }
      lastStatusRefreshAt = nowMs;
      if (token_() && typeof call === 'function') await refreshStatus_('', flight);
      if (!flightAlive_(flight)) return readQueue_();
      local = readQueue_();
      if (local && (local.status === 'QUEUED' || local.status === 'PROCESSING')) pollSoon_(local.requestId);
      if (!local && el_('leaveSubmitQueueBanner')) renderBanner_(null);
      return local;
    }
    renderBanner_(local);
    await refreshStatus_(local.requestId, flight);
    if (!flightAlive_(flight)) return readQueue_();
    local = readQueue_();
    if (local && local.status === 'SENDING') return retry();
    if (local && (local.status === 'QUEUED' || local.status === 'PROCESSING')) pollSoon_(local.requestId);
    return local;
  }

  function leaveListsStale_() {
    if (!homeData || !homeData.canSubmitLeave) return false;
    var codes = leaveTypeCodes_();
    if (!codes.length) return false;
    var sel = el_('leaveType');
    if (!sel || !sel.options) return false;
    for (var i = 0; i < codes.length; i++) if (!optionExists_(sel, codes[i])) return true;
    return false;
  }
  // EB-29: a password login starts from the login shell home (leaveTypes:[],
  // proxyCandidates:[]); homeBootstrap later replaces homeData without calling
  // fillLeaveTypes/fillProxyCandidates. Refill the lists once real data exists.
  function refillLeaveLists_(reason) {
    if (!leaveListsStale_()) return false;
    var appEl = el_('applicationType');
    var proxyEl = el_('proxyId');
    var keepApp = appEl ? String(appEl.value || '') : '';
    var keepProxy = proxyEl ? String(proxyEl.value || '') : '';
    try { if (typeof fillLeaveTypes === 'function') fillLeaveTypes(); } catch (ignore) {}
    try { if (typeof fillProxyCandidates === 'function') fillProxyCandidates(); } catch (ignore) {}
    if (appEl && keepApp && optionExists_(appEl, keepApp)) appEl.value = keepApp;
    if (proxyEl && keepProxy && optionExists_(proxyEl, keepProxy)) proxyEl.value = keepProxy;
    if (typeof toggleTimeFields === 'function') { try { toggleTimeFields(); } catch (ignore) {} }
    // EB-29 v3: do not reload the draft here (a second getLeaveDraft overwrote
    // local edits and re-queued RPCs). A load still in flight applies the
    // default itself; otherwise apply it now on the restored form.
    if (leaveFormVisible_() && !draftLoadsPending && !selectedCode_() && !manualLock_()
        && !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId)) {
      applyDefault_(draftId_() ? 'blank-draft' : 'new');
    } else if (leaveFormVisible_() && !draftLoadsPending && selectedCode_() && pick.source === 'system' && !lastDecision
        && !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId)) {
      applyDefault_('restore');
    }
    syncGate_();
    return true;
  }
  // EB-29 v2: after a password login homeData is the login shell
  // (loginShell:true, leaveTypes:[], proxyCandidates:[]). The PERF3 home
  // bootstrap that should replace it is dropped as stale when the PERF7/PERF3
  // session switch bumps PERF3_LOAD_SEQ_.home after the request left, so the
  // shell can stay for the whole session. When the leave form is shown on a
  // shell, fetch the full home once (read-only 'home' API) and refill.
  var homeRefreshFlight = null;
  function needsFullHome_() {
    try {
      return !!(homeData && homeData.canSubmitLeave && (homeData.loginShell || !leaveTypeCodes_().length));
    } catch (ignore) { return false; }
  }
  function bootstrapInFlight_() {
    try {
      if (typeof PERF3_INFLIGHT_ === 'undefined' || !PERF3_INFLIGHT_) return false;
      return Object.keys(PERF3_INFLIGHT_).some(function (k) { return k.indexOf('home\n') === 0; });
    } catch (ignore) { return false; }
  }
  function waitBootstrap_(maxMs) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function tick() {
        if (!needsFullHome_()) return resolve(true);
        if (!bootstrapInFlight_() || Date.now() - started >= maxMs) return resolve(false);
        setTimeout(tick, 150);
      })();
    });
  }
  function ensureFullHome_() {
    if (!needsFullHome_() || typeof call !== 'function' || !token_()) {
      refillLeaveLists_('bootstrap');
      return Promise.resolve(false);
    }
    if (homeRefreshFlight) return homeRefreshFlight;
    var tok = token_();
    var empId = employeeId_();
    homeRefreshFlight = waitBootstrap_(12000).then(function (landed) {
      if (landed || !needsFullHome_()) return null;
      return call('home', { sessionToken: tok });
    }).then(function (fresh) {
      if (!fresh) { refillLeaveLists_('bootstrap'); return !needsFullHome_(); }
      if (!fresh || !fresh.employee || token_() !== tok) return false;
      if (empId && String(fresh.employee.id || '').toUpperCase() !== empId) return false;
      if (needsFullHome_()) homeData = fresh;
      refillLeaveLists_('bootstrap');
      try {
        var homeEl = el_('home');
        if (homeEl && homeEl.classList && !homeEl.classList.contains('hide') && typeof renderHome === 'function') renderHome();
      } catch (ignore) {}
      syncGate_();
      return true;
    }).catch(function () {
      return false;
    }).then(function (ok) {
      homeRefreshFlight = null;
      return ok;
    });
    return homeRefreshFlight;
  }
  function leaveFormVisible_() {
    var form = el_('leaveForm');
    return !!(form && form.classList && !form.classList.contains('hide'));
  }
  function watchLeaveForm_() {
    var form = el_('leaveForm');
    if (!form || form.__abisLeaveFormWatch || typeof MutationObserver !== 'function') return;
    form.__abisLeaveFormWatch = true;
    var observer = new MutationObserver(function () {
      if (!leaveFormVisible_()) return;
      refillLeaveLists_('bootstrap');
      ensureFullHome_();
    });
    observer.observe(form, { attributes: true, attributeFilter: ['class'] });
    bindEditCounter_();
  }
  // EB-29 v9 (item 1): #opStatus (finished operation panel, e.g. "เข้าสู่ระบบ 08:37:43", "ถอนใบลาแล้ว") and
  // the #msg toast are hidden by the bundle only by a 12 s timer (15 s for warnings); nothing clears them
  // when the employee moves to another view, so they followed the employee to the form / home.
  // Clear finished success notices on view change, but not one that was just created by the same flow
  // (a submit success toast is written right before the bundle opens the list).
  // Navigation and logout clear every transient status, including a success
  // notice that was just painted and a warning the employee has already left.
  // nowMs is ignored: the 2.5s grace kept a fresh receipt on the next screen.
  function clearStaleNotices_() {
    var cleared = 0;
    try {
      var op = el_('opStatus');
      if (op && op.classList && !op.classList.contains('hide')) {
        op.classList.add('hide');
        cleared++;
      }
      var msg = el_('msg');
      if (msg && (msg.innerHTML || msg.textContent)) {
        if (typeof clearMessage === 'function') clearMessage();
        else { msg.innerHTML = ''; msg.textContent = ''; }
        cleared++;
      }
    } catch (ignore) {}
    return cleared;
  }
  // EB-29 v9 (item 2): after a withdraw the bundle re-renders 我的假單 from call('myLeaves'); round 10 showed
  // only "ยังไม่มีข้อมูล" although the list had rows before. If the list still says "no data" shortly after a
  // withdraw, ask the bundle for one normal (read-only) refresh of the list.
  // EB-29 v10 / EB-34: #perf6Receipt is the success banner. On the old backend (@198)
  // this overlay owns an 8s clear and also hides it immediately on navigation or logout.
  // A receipt in state "retry" stays. When PERF-6 is loaded it owns both clears, so this
  // file does not start a second timer.
  function receiptEl_() {
    var el = el_('perf6Receipt');
    return el && el.classList ? el : null;
  }
  function hideReceipt_() {
    try {
      var el = receiptEl_();
      if (!el || el.classList.contains('hide')) return false;
      var state = el.getAttribute ? el.getAttribute('data-perf6-state') : el['data-perf6-state'];
      if (state === 'retry') return false;
      el.classList.add('hide');
      return true;
    } catch (ignore) {
      return false;
    }
  }
  function cancelReceiptTimer_() {
    if (receiptTimer) {
      clearTimeout(receiptTimer);
      receiptTimer = 0;
    }
    receiptTimerGen += 1;
  }
  function hideListReceipts_() {
    try {
      var root = el_('leaveList') || document;
      if (!root) return;
      var nodes = [];
      var i;
      if (typeof root.querySelectorAll === 'function') nodes = root.querySelectorAll('.perf6-receipt');
      else if (root.children) {
        for (i = 0; i < root.children.length; i++) {
          if (String(root.children[i].className || '').indexOf('perf6-receipt') >= 0) nodes.push(root.children[i]);
        }
      }
      for (i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        var state = node.getAttribute ? node.getAttribute('data-perf6-state') : '';
        if (state === 'retry') continue;
        if (node.classList) node.classList.add('hide');
      }
    } catch (ignore) {}
  }
  function clearTerminalBanner_(meta) {
    meta = meta || {};
    try {
      var banner = el_('leaveSubmitQueueBanner');
      if (!banner) return false;
      var state = banner.getAttribute ? banner.getAttribute('data-queue-state') : banner['data-queue-state'];
      if (state !== 'SUBMITTED') return false;
      var emp = banner.getAttribute ? banner.getAttribute('data-emp-id') : banner['data-emp-id'];
      var requestId = banner.getAttribute ? banner.getAttribute('data-request-id') : banner['data-request-id'];
      if (meta.empId && String(emp || '') !== String(meta.empId)) return false;
      if (meta.requestId && String(requestId || '') !== String(meta.requestId)) return false;
      if (requestId) dismissedTerminalRequests_[String(emp || '') + '|' + String(requestId)] = true;
      renderBanner_(null);
      return true;
    } catch (ignore) {
      return false;
    }
  }
  function clearTransientSuccess_(reason) {
    cancelReceiptTimer_();
    if (!perf6OwnsClear_()) {
      hideReceipt_();
      hideListReceipts_();
    }
    clearTerminalBanner_({ reason: reason || 'nav_or_logout' });
  }
  function scheduleReceiptClear_(meta) {
    meta = meta || {};
    // Drop any overlay timer first. Pair A then hands the single 8s clear to
    // PERF-6. Pair C, or Pair A without a working scheduler, uses one overlay timer.
    cancelReceiptTimer_();
    if (perf6OwnsClear_() && typeof perf6ScheduleReceiptClear_ === 'function') {
      try {
        perf6ScheduleReceiptClear_({
          flow: 'leaveSubmit',
          empId: meta.empId || employeeId_(),
          requestId: meta.requestId || '',
          leaveId: meta.leaveId || ''
        });
        return;
      } catch (ignore) {}
    }
    var gen = receiptTimerGen;
    var mark = screenGen;
    var session = token_();
    var emp = String(meta.empId || employeeId_() || '');
    var requestId = String(meta.requestId || '');
    var wait = typeof global.ABIS_RECEIPT_CLEAR_MS === 'number' ? global.ABIS_RECEIPT_CLEAR_MS : RECEIPT_CLEAR_MS;
    receiptTimer = setTimeout(function () {
      receiptTimer = 0;
      if (gen !== receiptTimerGen || mark !== screenGen || token_() !== session) return;
      if (emp && employeeId_() && emp !== employeeId_()) return;
      hideReceipt_();
      hideListReceipts_();
      clearTerminalBanner_({ empId: emp, requestId: requestId });
    }, wait);
    unrefTimer_(receiptTimer);
  }
  function clearScreenNow_() {
    cancelReceiptTimer_();
    hideReceipt_();
    hideListReceipts_();
    clearStaleNotices_();
  }
  // Pair A: PERF-6 owns the single 8s timer for the receipt and the terminal
  // SUBMITTED banner. Pair C (backend @198): this overlay owns that single 8s
  // fallback timer. PERF-6 loads after this file, so the check is at call time.
  function perf6OwnsClear_() {
    try {
      if (typeof perf6ClearSuccessReceipt_ === 'function') return true;
      if (typeof PERF6_RECEIPT_MS_ === 'number' && PERF6_RECEIPT_MS_ > 0) return true;
    } catch (ignore) {}
    return false;
  }
  function installReceiptWatch_() {
    // fallback for login screens shown without going through showLogin, and only
    // when PERF-6 is not the owner of the clear.
    try {
      var login = el_('login');
      if (!login || login.__abisReceiptWatch || typeof MutationObserver !== 'function') return;
      login.__abisReceiptWatch = true;
      new MutationObserver(function () {
        if (perf6OwnsClear_()) return;
        if (login.classList && !login.classList.contains('hide')) clearScreenNow_();
      }).observe(login, { attributes: true, attributeFilter: ['class'] });
    } catch (ignore) {}
  }

  function leavesListShowsNoData_() {
    var leaves = el_('leaves'), list = el_('leaveList');
    if (!leaves || !leaves.classList || leaves.classList.contains('hide') || !list) return false;
    var empty = '';
    try { if (typeof tr === 'function') empty = String(tr('noData') || ''); } catch (ignore) {}
    var text = String(list.textContent || '').trim();
    return !!empty && text === empty.trim();
  }
  function healEmptyLeaves_() {
    try {
      if (!leavesListShowsNoData_() || typeof refreshLeaves !== 'function') return false;
      var p = refreshLeaves();
      if (p && typeof p.catch === 'function') p.catch(function () {});
      return true;
    } catch (ignore) {
      return false;
    }
  }
  function scheduleHeal_() {
    var delay = typeof global.ABIS_LEAVE_HEAL_DELAY_MS === 'number' ? global.ABIS_LEAVE_HEAL_DELAY_MS : 1200;
    setTimeout(function () { healEmptyLeaves_(); }, delay);
  }

  // HF9 attempt() builds new Error(friendlyBoot()) before the outer client sees
  // the server code. Index.html stores that code on __hf9BootDiag ('CODE:ms').
  // Append it to a boot-fail string. Reject anything that is not a short code.
  function bootDiagCode_() {
    var raw = '';
    try { raw = global.__hf9BootDiag; } catch (ignore) {}
    raw = String(raw == null ? '' : raw).trim();
    if (!/^[A-Za-z0-9_:]{1,48}$/.test(raw)) return '';
    return raw;
  }
  function withBootDiag_(text) {
    var body = String(text == null ? '' : text);
    if (body.indexOf('HF9_LOGIN_BOOT') < 0) return body;
    var code = bootDiagCode_();
    if (!code || body.indexOf(code) >= 0) return body;
    return body.replace(/\s+$/, '') + ' ' + code;
  }
  function stampBootDiag_() {
    var changed = 0;
    ['hf9BootRetryNote', 'msg', 'opStatus'].forEach(function (id) {
      var node = el_(id);
      if (!node) return;
      var before = String(node.textContent || '');
      var after = withBootDiag_(before);
      if (after !== before) {
        node.textContent = after;
        changed += 1;
      }
    });
    return changed;
  }
  function installBootDiag_() {
    try {
      var round = global.HF9_UI_ROUND;
      if (round && typeof round.friendlyBoot === 'function' && !round.friendlyBoot.__abisBootDiag) {
        var baseBoot = round.friendlyBoot;
        var wrappedBoot = function () { return withBootDiag_(baseBoot.apply(this, arguments)); };
        wrappedBoot.__abisBootDiag = true;
        round.friendlyBoot = wrappedBoot;
      }
    } catch (ignore) {}
    // The bundle writes #hf9BootRetryNote from a closure, not the exported friendlyBoot.
    try {
      var home = el_('home');
      if (home && !home.__abisBootDiag && typeof MutationObserver === 'function') {
        home.__abisBootDiag = true;
        new MutationObserver(function () { stampBootDiag_(); }).observe(home, { childList: true, subtree: true, characterData: true });
      }
    } catch (ignore) {}
  }
  // Item 8: the frozen bundle prints tr('proxyLabel') plus a full-width colon.
  // PERF-6 does the same replacement after this file. Doing it here covers
  // backend @198, and repeating it is a no-op.
  function fixThaiProxyColon_() {
    if (lang_() !== 'TH') return false;
    var host = el_('leaveList');
    if (!host || host.innerHTML == null) return false;
    var html = String(host.innerHTML);
    if (html.indexOf('ผู้แทน：') < 0) return false;
    host.innerHTML = html.split('ผู้แทน：').join('ผู้แทน: ');
    return true;
  }

  function wrap(name, next) {
    var base = global[name];
    if (typeof base !== 'function') return;
    global[name] = next(base);
  }

  function install() {
    if (installed) return api;
    installed = true;
    ensureStyle_();
    installInnerViewGuard_();
    installReceiptWatch_();
    installBootDiag_();
    installDelegateResponseHook_();
    translateStaticText_();
    var saved = readPick_();
    if (saved) pick = { source: saved.source || '', code: saved.code || '', draftId: saved.draftId || '', employeeId: saved.employeeId || '' };

    wrap('call', function (base) {
      return function (action, payload) {
        var result;
        try {
          result = base.apply(this, arguments);
        } catch (err) {
          throw attachDelegateStash_(err);
        }
        if (!result || typeof result.then !== 'function') return result;
        return result.then(function (data) {
          noteDelegateCall_(action, data, payload);
          return data;
        }, function (err) {
          throw attachDelegateStash_(err);
        });
      };
    });
    wrap('apiError_', function (base) {
      return function (value, kind) {
        var err = base.apply(this, arguments);
        if (value && typeof value === 'object') {
          var code = value.code || value.errorCode || '';
          if (code) { err.code = String(code); err.errorCode = String(code); }
        }
        return err;
      };
    });
    wrap('hf9PublicError_', function (base) {
      return function (err, code) {
        var mapped = mapLeaveTypeError_(err);
        if (mapped) {
          try { console.error(code || 'LEAVE_TYPE_REQUIRED', err); } catch (ignore) {}
          syncGate_();
          return mapped;
        }
        return withBootDiag_(base.apply(this, arguments));
      };
    });
    wrap('currentLeaveRule', function (base) {
      return function () {
        if (!selectedCode_()) return null;
        return base.apply(this, arguments);
      };
    });
    wrap('renderLeaves', function (base) {
      return function () {
        var out = base.apply(this, arguments);
        try { fixThaiProxyColon_(); } catch (ignore) {}
        return out;
      };
    });
    wrap('fillProxyCandidates', function (base) {
      return function () {
        var sel = el_('proxyId');
        var keep = sel ? String(sel.value || '') : '';
        var result = base.apply(this, arguments);
        sel = el_('proxyId');
        if (sel && keep && !sel.disabled && optionExists_(sel, keep)) sel.value = keep;
        bindDelegate_();
        if (!keep) maybeApplyDefaultDelegate_();
        return result;
      };
    });
    wrap('fillLeaveTypes', function (base) {
      return function () {
        var keepSource = pick.source === 'manual' || pick.source === 'system';
        // EB-29 v4: a draft applied while the select had no options lost its value; restore it from pick.
        var prev = selectedCode_() || (keepSource && pick.code && pick.draftId && pick.draftId === draftId_() ? String(pick.code) : '');
        base.apply(this, arguments);
        var sel = el_('leaveType');
        if (!sel) return;
        ensurePlaceholder_(sel);
        var keep = keepSource && optionExists_(sel, prev) ? prev : '';
        sel.value = keep;
        if (keep && typeof refreshApplicationModes === 'function') refreshApplicationModes();
        bindFields_();
        syncGate_();
      };
    });
    wrap('departmentConflictInputReady', function (base) {
      return function () {
        if (!selectedCode_()) return false;
        return base.apply(this, arguments);
      };
    });
    wrap('p5a108ApplyDraftPayload_', function (base) {
      return function (raw) {
        // EB-29 v3: a server draft that arrives after the employee already
        // edited the form must not overwrite those edits. Keep the server
        // version number (adopted by the caller) and save the local form over it.
        if (draftLoadsPending && draftLoadEditMark >= 0 && editSeq > draftLoadEditMark) {
          if (typeof p5a108DraftDirty !== 'undefined') {
            setTimeout(function () {
              try { p5a108DraftDirty = true; } catch (ignore) {}
              if (typeof p5a108ScheduleSave_ === 'function') p5a108ScheduleSave_(true);
            }, 0);
          }
          applySkipped = true;
          syncGate_();
          return;
        }
        var data = raw || {};
        // EB-29 v4: the employee cleared the type on this draft version, which the
        // server could not store. Show that cleared form instead of the old server type.
        userBlankApplied = false;
        var snap = readBlank_();
        if (snap) {
          if (snap.draftId === draftId_() && Number(snap.baseVersion || 0) === draftVersion_()) {
            data = Object.assign({}, data, cloneLeave_(snap.leave), { leaveTypeCode: '' });
            userBlankApplied = true;
          } else if (snap.draftId !== draftId_() || draftVersion_() > Number(snap.baseVersion || 0)) {
            clearBlank_();
          }
        }
        var code = String(data.leaveTypeCode || '').trim();
        var sel = el_('leaveType');
        if (sel && !code) sel.value = '';
        noteDraftProxy_(data);
        base.call(this, data);
        sel = el_('leaveType');
        if (sel) {
          ensurePlaceholder_(sel);
          sel.value = code;
        }
        if (userBlankApplied) {
          pick.source = 'manual';
          pick.code = '';
          pick.draftId = draftId_();
          writePick_();
          lastDecision = null;
          syncGate_();
          // EB-29 v5: blank + dates -> system default (same as a blank server draft).
          // Lists not loaded yet: refillLeaveLists_ applies it once they arrive.
          if (draftLoadsPending && leaveTypeCodes_().length && !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId)) {
            defaultStartedForLoad = true;
            applyDefault_('blank-draft');
          }
          return;
        }
        if (code) {
          var stored = readPick_();
          var id = draftId_();
          var sameDraft = !!stored && (!stored.draftId || !id || stored.draftId === id);
          if (!lastDecision || lastDecision.code !== code || (lastDecision.employeeId && lastDecision.employeeId !== employeeId_())) lastDecision = null;
          if (sameDraft && stored.source === 'system' && stored.code === code) {
            pick.source = 'system';
            pick.code = code;
            pick.draftId = id || stored.draftId || '';
          } else if (sameDraft && stored.source === 'manual' && stored.code === code) {
            pick.source = 'manual';
            pick.code = code;
            pick.draftId = id || stored.draftId || '';
          } else if (code === ANNUAL || code === PERSONAL) {
            // EB-29 v4: no matching local record (other device/browser, or a later
            // local action that never reached the server). Only the system default
            // ever picks ANNUAL/PERSONAL by itself, so treat it as a system pick:
            // the hint shows and date changes re-check it. Manual choice still wins.
            pick.source = 'system';
            pick.code = code;
            pick.draftId = id;
            writePick_();
          } else {
            pick.source = 'manual';
            pick.code = code;
            pick.draftId = id;
            writePick_();
          }
          if (typeof refreshApplicationModes === 'function') refreshApplicationModes();
          if (data.applicationType && el_('applicationType')) el_('applicationType').value = data.applicationType;
          if (typeof toggleTimeFields === 'function') {
            try { toggleTimeFields(); } catch (ignore) {}
          }
        } else {
          pick.source = '';
          pick.code = '';
          pick.draftId = draftId_();
          if (draftLoadsPending && leaveTypeCodes_().length && !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId)) {
            defaultStartedForLoad = true;
            applyDefault_('blank-draft');
          }
        }
        syncGate_();
        // EB-29 v6: do not wait for the rest of the draft load (listDraftAttachments RPC)
        // before re-checking a restored system type.
        if (code && pick.source === 'system' && draftLoadsPending && leaveTypeCodes_().length
            && !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId)) {
          restoreStartedForLoad = true;
          applyDefault_('restore');
        }
      };
    });
    wrap('p5a108AdoptServerDraft_', function (base) {
      return function (draft) {
        if (draft && typeof draft === 'object' && draft.blankLeaveTypeOk === true) blankSaveOk = true;
        return base.apply(this, arguments);
      };
    });
    // EB-29 v8: discardLeaveDraft is one slow RPC (round 9: ~13s; backend takes the script lock).
    // The bundle only clears the form when it returns, so (4) reopening in the meantime reloaded the
    // still-ACTIVE server draft with the old dates, and (5) the leave type survived because
    // fillLeaveTypes (our wrapper) keeps the current selection and pick/localStorage still held it.
    wrap('p5a108DiscardLeaveDraft_', function (base) {
      return async function () {
        var hadDraft = !!draftId_();
        discardPending = true;
        discardSnapshot = null;
        var result;
        try {
          result = await base.apply(this, arguments);
        } finally {
          discardPending = false;
        }
        var snap = discardSnapshot;
        discardSnapshot = null;
        if (!draftId_()) {
          clearBlank_();
          if (hadDraft) resetAfterDiscard_();
        } else if (snap) {
          restoreAfterFailedDiscard_(snap);
        }
        return result;
      };
    });
    wrap('p5a108SaveDraftNow_', function (base) {
      return async function (silent) {
        var blankNow = !(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) && !selectedCode_();
        if (blankNow && !blankSaveOk_()) {
          // EB-29 v4: @195 rejects a blank type; keep the employee's cleared form locally.
          if (userClearedType_() && typeof p5a108DraftDirty !== 'undefined' && p5a108DraftDirty) writeBlank_();
          syncGate_();
          return !!silent;
        }
        var startedIdle = !(typeof p5a108DraftInFlight !== 'undefined' && p5a108DraftInFlight);
        var before = startedIdle ? JSON.stringify(currentLeave_()) : '';
        var result = await base.apply(this, arguments);
        if (result && startedIdle && !(typeof p5a108DraftInFlight !== 'undefined' && p5a108DraftInFlight)) {
          if (selectedCode_()) clearBlank_();
          else if (blankNow && userClearedType_()) writeBlank_();
        }
        if (typeof p5a108DraftInFlight !== 'undefined' && p5a108DraftInFlight) {
          // Another save is running; the base returned without saving. Retry after it.
          if (typeof p5a108DraftDirty !== 'undefined') p5a108DraftDirty = true;
          if (typeof p5a108ScheduleSave_ === 'function') p5a108ScheduleSave_(true);
          return result;
        }
        if (startedIdle && result && JSON.stringify(currentLeave_()) !== before
            && !(typeof p5a108DraftConflict !== 'undefined' && p5a108DraftConflict)) {
          if (typeof p5a108DraftDirty !== 'undefined') p5a108DraftDirty = true;
          if (typeof p5a108ScheduleSave_ === 'function') p5a108ScheduleSave_(true);
        }
        return result;
      };
    });
    wrap('p5a108FlushDraft_', function (base) {
      return async function () {
        if (typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) return true;
        if (typeof p5a108DraftTimer !== 'undefined') {
          clearTimeout(p5a108DraftTimer);
          p5a108DraftTimer = null;
        }
        if (typeof p5a108DraftConflict !== 'undefined' && p5a108DraftConflict) return false;
        if (!selectedCode_()) {
          syncGate_();
          return false;
        }
        var spins = 0;
        while (typeof p5a108DraftInFlight !== 'undefined' && p5a108DraftInFlight && spins < 40) {
          await new Promise(function (resolve) { setTimeout(resolve, 25); });
          spins += 1;
        }
        if (typeof p5a108DraftDirty !== 'undefined') p5a108DraftDirty = true;
        if (typeof p5a108SetDraftStatus_ === 'function' && typeof p5a108DraftText_ === 'function') {
          p5a108SetDraftStatus_(p5a108DraftText_('syncBeforeSubmit'), '');
        }
        return p5a108SaveDraftNow_(false);
      };
    });
    wrap('p5a108LoadDraft_', function (base) {
      return async function () {
        // EB-29 v8: a discard is in flight; the server still returns the old ACTIVE draft.
        if (discardPending && discardSnapshot) return null;
        if (!draftLoadsPending) draftLoadEditMark = editSeq;
        userBlankApplied = false;
        restoreStartedForLoad = false;
        draftLoadsPending += 1;
        var draft;
        try {
          draft = await base.apply(this, arguments);
        } finally {
          draftLoadsPending -= 1;
        }
        if (applySkipped) { applySkipped = false; syncGate_(); return draft; }
        if (draft && userBlankApplied) { userBlankApplied = false; defaultStartedForLoad = false; syncGate_(); return draft; }
        if (draft && !leaveTypeCodes_().length) return draft;
        if (typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) return draft;
        if (!draft) {
          pick.source = '';
          pick.code = '';
          pick.draftId = '';
          await applyDefault_('new');
          return draft;
        }
        var code = String(draft.payload && draft.payload.leaveTypeCode || '').trim();
        if (!code && defaultStartedForLoad) {
          defaultStartedForLoad = false;
          return draft;
        }
        defaultStartedForLoad = false;
        if (!code) {
          pick.source = '';
          pick.code = '';
          pick.draftId = String(draft.draftId || draftId_() || '');
          if (el_('leaveType')) el_('leaveType').value = '';
          syncGate_();
          await applyDefault_('blank-draft');
        } else if (pick.source === 'system' && selectedCode_() === code && !draftLoadsPending && !restoreStartedForLoad) {
          // EB-29 v4: re-check a restored system type against the current dates
          // (fills the hint numbers; switches the type if the balance no longer covers it).
          await applyDefault_('restore');
        }
        return draft;
      };
    });
    wrap('p5a1ApplyLineTimeoutDraft_', function (base) {
      return function (row) {
        var data = row && row.leave || {};
        var code = String(data.leaveTypeCode || '').trim();
        noteDraftProxy_(data);
        base.apply(this, arguments);
        if (el_('leaveType')) el_('leaveType').value = code;
        if (!code) {
          pick.source = '';
          pick.code = '';
          applyDefault_('blank-draft');
        }
        syncGate_();
      };
    });
    wrap('refreshApplicationModes', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        localizeRuleHint_();
        return result;
      };
    });
    wrap('setLanguage', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        translateStaticText_();
        localizeRuleHint_();
        syncDelegateHint_();
        renderDelegateOffer_();
        return result;
      };
    });
    wrap('p4a142ResetSubmittedLeaveForm_', function (base) {
      return function () {
        clearDelegateForNewForm_();
        return base.apply(this, arguments);
      };
    });
    wrap('showLeaveForm', function (base) {
      return function () {
        clearDelegateAvailability_();
        delegateRequiredStash = null;
        delegateOffer = null;
        renderDelegateOffer_();
        if (!delegateUserSet && !delegateDraftHeld) dropAutoDelegate_();
        refillLeaveLists_('open');
        var result = base.apply(this, arguments);
        ensureInnerView_();
        ensureFullHome_();
        bindFields_();
        maybeApplyDefaultDelegate_();
        syncGate_();
        scheduleResume_(5000);
        return result;
      };
    });
    wrap('enterApp', function (base) {
      return function () {
        bumpSession_();
        var result = base.apply(this, arguments);
        migrateLegacyQueue_(employeeId_());
        clearTerminalBanner_({ reason: 'nav_or_logout' });
        if (el_('leaveSubmitQueueBanner')) renderBanner_(readQueue_());
        bindFields_();
        syncGate_();
        installInnerViewGuard_();
        ensureInnerView_();
        translateStaticText_();
        // EB-29 v2: do not issue an RPC inside the login -> enterApp step; an RPC
        // there races the PERF7 login-session bind, which bumps PERF3 load seqs
        // and makes the in-flight homeBootstrap reply be dropped as stale.
        scheduleResume_(3000);
        return result;
      };
    });
    wrap('perf3ApplyBootstrap_', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        refillLeaveLists_('bootstrap');
        return result;
      };
    });
    wrap('withdrawLeave', function (base) {
      return async function (leaveId) {
        var result = await base.apply(this, arguments);
        try {
          var q = readQueue_();
          if (q && q.status === 'SUBMITTED' && q.leaveId && String(q.leaveId) === String(leaveId)) clearQueue_();
        } catch (ignore) {}
        scheduleHeal_();
        return result;
      };
    });
    wrap('message', function (base) {
      return function (text, type) {
        lastMsgAt = Date.now();
        lastMsgType = String(type || 'error');
        var shown = text;
        try { shown = withBootDiag_(text); } catch (ignore) {}
        var result = base.call(this, shown, type);
        try { stampBootDiag_(); } catch (ignore) {}
        return result;
      };
    });
    wrap('finishOperationSuccess_', function (base) {
      return function () {
        lastOpSuccessAt = Date.now();
        return base.apply(this, arguments);
      };
    });
    wrap('hideAppSections', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        // The submit-success finish calls hideAppSections only to open the leave
        // list. That internal step must not cancel the 8s timer just scheduled
        // for the receipt that is about to be painted.
        if (!submitFinishNav_) {
          clearTransientSuccess_('nav_or_logout');
          if (!perf6OwnsClear_()) clearStaleNotices_();
        }
        return result;
      };
    });
    wrap('showHome', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        clearTransientSuccess_('nav_or_logout');
        return result;
      };
    });
    wrap('showForgotPin', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        clearTransientSuccess_('nav_or_logout');
        return result;
      };
    });
    wrap('logout', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        clearTransientSuccess_('nav_or_logout');
        if (el_('leaveSubmitQueueBanner')) renderBanner_(null);
        return result;
      };
    });
    wrap('perf6PaintReceipt_', function (base) {
      return function () {
        lastReceiptAt = Date.now();
        var painted = base.apply(this, arguments);
        if (!perf6OwnsClear_()) {
          var el = receiptEl_();
          var state = el && el.getAttribute ? el.getAttribute('data-perf6-state') : '';
          if (state === 'retry') cancelReceiptTimer_();
          else scheduleReceiptClear_();
        }
        return painted;
      };
    });
    wrap('showLogin', function (base) {
      return function () {
        bumpSession_();
        clearDelegateIdentity_();
        var result = base.apply(this, arguments);
        // PERF-6 does not own #leaveSubmitQueueBanner. Hide it on logout even
        // when perf6OwnsClear_() is true, or the next employee sees this receipt.
        clearTerminalBanner_({ reason: 'nav_or_logout' });
        if (el_('leaveSubmitQueueBanner')) renderBanner_(null);
        clearTransientSuccess_('nav_or_logout');
        if (!perf6OwnsClear_()) clearStaleNotices_();
        return result;
      };
    });
    wrap('setAreaBusy_', function (base) {
      return function (areaId, busy) {
        // first busy=true of a discard that the employee confirmed: clear the form right away
        if (discardPending && !discardSnapshot && areaId === 'leaveForm' && busy) optimisticDiscardClear_();
        var result = base.apply(this, arguments);
        if (areaId === 'leaveForm' && !busy) syncGate_();
        return result;
      };
    });
    wrap('p5a114ReleaseOperationButton_', function (base) {
      return function () {
        var result = base.apply(this, arguments);
        syncGate_();
        return result;
      };
    });
    if (typeof p5a1LeaveSubmitHf3CommitNew_ === 'function') {
      global.p5a1LeaveSubmitHf3CommitNew_ = function (ctx) {
        ctx = ctx || {};
        ctx.fromUser = true;
        if (!ctx.leave) ctx.leave = currentLeave_();
        return startDurable_(ctx);
      };
    }
    if (typeof submitLeave === 'function') {
      var baseSubmit = submitLeave;
      global.submitLeave = async function () {
        if (!(typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) && !selectedCode_()) {
          syncGate_();
          if (typeof message === 'function') message(requiredText_(), 'warning');
          return;
        }
        if (typeof p5a1LeaveSubmitHf3CommitNew_ === 'function') return baseSubmit.apply(this, arguments);
        if (typeof returnedEditLeaveId !== 'undefined' && returnedEditLeaveId) return baseSubmit.apply(this, arguments);
        return startDurable_({ leave: currentLeave_(), fromUser: true, op: null });
      };
    }

    watchLeaveForm_();
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('DOMContentLoaded', function () { watchLeaveForm_(); });
    }
    bindFields_();
    if (typeof fillLeaveTypes === 'function' && homeData && homeData.canSubmitLeave) {
      try { fillLeaveTypes(); } catch (ignore) {}
    } else {
      syncGate_();
    }
    migrateLegacyQueue_(employeeId_());
    resumeQueue_();
    return api;
  }

  var api = {
    install: install,
    decideDefault: decideDefault,
    estimateRequestedHours: estimateRequestedHours,
    interpretBalance: interpretBalance_,
    bannerText: bannerText_, // EB-29 v6: exposed for tests
    clearStaleNotices: clearStaleNotices_, // EB-29 v9: exposed for tests
    healEmptyLeaves: healEmptyLeaves_,
    hideReceipt: hideReceipt_, // EB-29 v10: exposed for tests
    clearTerminalBanner: clearTerminalBanner_,
    perf6OwnsClear: perf6OwnsClear_,
    pollWaits: pollWaits_,
    stampBootDiag: stampBootDiag_,
    withBootDiag: withBootDiag_,
    bootDiagCode: bootDiagCode_,
    readDefaultDelegate: readDefaultDelegate_,
    maybeApplyDefaultDelegate: maybeApplyDefaultDelegate_,
    noteDelegateResponse: noteDelegateResponse_,
    renderBanner: renderBanner_,
    uiText: uiText_,
    submittedFake: submittedFake_, // EB-29 v7: exposed for tests
    queueStatusText: queueStatusText_,
    ensureInnerView: ensureInnerView_,
    translateStaticText: translateStaticText_,
    localizeRuleText: localizeRuleText_,
    readQueue: readQueue_,
    isUnknownAction: isUnknownAction_,
    mapLeaveTypeError: mapLeaveTypeError_,
    normalizeStatusList: normalizeStatusList_,
    sanitizeQueue: sanitizeQueue_,
    cloneLeave: cloneLeave_,
    retry: retry,
    resume: resumeQueue_,
    commit: function (ctx) { return startDurable_(ctx || { leave: currentLeave_(), fromUser: true }); },
    recomputeIfSystem: function () { return applyDefault_('hours'); },
    CONTRACT: {
      enqueueAction: 'leaveSubmitEnqueue',
      backendPullRequest: 245,
      companionPullRequest: 252,
      asyncFlag: true,
      pollCapMs: POLL_CAP_MS,
      defaultDelegateField: 'defaultDelegateId',
      statusAction: 'leaveSubmitStatus',
      statusListField: 'requests',
      defaultAction: 'leaveDefaultType',
      defaultInput: ['startDate', 'endDate', 'applicationType', 'startTime', 'endTime'],
      defaultOutput: 'suggestedLeaveTypeCode',
      doNotSubtractReservedHours: true,
      doNotUsePartialHomeBalance: true,
      unknownActionMessage: '不支援的操作',
      messages: ERROR_TEXT,
      annualCode: ANNUAL,
      personalCode: PERSONAL,
      hoursPerFullDay: HOURS_PER_FULL_DAY,
      storageKeys: [PICK_KEY, QUEUE_KEY, BLANK_KEY],
      blankDraftFlag: 'blankLeaveTypeOk'
    }
  };

  global.ABIS_LEAVE_DRAFT_SUBMIT = api;
  if (typeof document !== 'undefined' && document.getElementById) {
    if (document.readyState === 'loading' && document.addEventListener) document.addEventListener('DOMContentLoaded', function () { install(); });
    else install();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
