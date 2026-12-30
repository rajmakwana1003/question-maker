'use strict';

(function () {
  const state = {
    step: 'mobile', // 'mobile' | 'otp' | 'signup' | 'quiz'
    mobile: '',
    maskedMobile: '',
    otpToken: '',
    otpCase: 'login',
    device: null,
    resendCountdown: 0,
    resendTimerId: null,

    signupRole: 'citizen', // 'citizen' | 'college' | 'student'
    districts: [],
    institutesLocal: [],
    institutesSearch: [],
    searchDebounceId: null,

    token: '',
    accountId: '',
    user: null,
    sessionBundle: null,
    sessionAccounts: [],
    renderedAccounts: [],
    selectedAccountKeys: new Set(),
    knownAccountKeys: new Set(),
    usage: null,
    mobileUsageDebounceId: null,

    activeRunId: null,
    eventSource: null,
    pollTimerId: null,
    capturedQuestions: [],
    questionCount: 15,

    activeBatchId: null,
    batchEventSource: null,
    batchPollTimerId: null,
    bulkOtpQueue: [],
    smsEventSource: null,
    smsWebhookConfig: null,
    triedWebhookOtps: new Set(),
    otpRequestedAt: 0,
    isWebhookAutoSubmit: false,
    autoReplayTimerId: null,
    autoLoopCompletedPlays: 0,

    interactiveId: null,
    interactiveQuestion: null,
    interactiveAnswerDraft: null,
    interactiveShownAt: 0,
  };

  const els = {
    statQuestions: document.getElementById('stat-questions'),
    statSessions: document.getElementById('stat-sessions'),
    statAccounts: document.getElementById('stat-accounts'),
    statProxies: document.getElementById('stat-proxies'),
    tabCountQuestions: document.getElementById('tab-count-questions'),
    tabCountSessions: document.getElementById('tab-count-sessions'),
    tabCountProxies: document.getElementById('tab-count-proxies'),
    pathDataDir: document.getElementById('path-data-dir'),
    pathBankFile: document.getElementById('path-bank-file'),
    privacyBannerStatus: document.getElementById('privacy-banner-status'),

    alertBox: document.getElementById('alert-box'),
    stepper: document.getElementById('stepper'),

    viewMobile: document.getElementById('view-mobile'),
    viewOtp: document.getElementById('view-otp'),
    viewSignup: document.getElementById('view-signup'),
    viewQuiz: document.getElementById('view-quiz'),

    formMobile: document.getElementById('form-mobile'),
    inputMobile: document.getElementById('input-mobile'),
    mobileUsageHint: document.getElementById('mobile-usage-hint'),
    selectLanguage: document.getElementById('select-language'),
    selectQuizMode: document.getElementById('select-quiz-mode'),
    selectPacing: document.getElementById('select-pacing'),
    chkAutoStart: document.getElementById('chk-auto-start'),
    chkAutoDelete: document.getElementById('chk-auto-delete'),
    chkAutoReplay3x: document.getElementById('chk-auto-replay-3x'),
    chkSaveExistingDirect: document.getElementById('chk-save-existing-direct'),
    btnSendOtp: document.getElementById('btn-send-otp'),
    inputCookieLogin: document.getElementById('input-cookie-login'),
    inputCookieMobile: document.getElementById('input-cookie-mobile'),
    btnCookieLogin: document.getElementById('btn-cookie-login'),
    savedAccountsList: document.getElementById('saved-accounts-list'),
    visibleAccountsCount: document.getElementById('visible-accounts-count'),
    btnAccountsSelectAll: document.getElementById('btn-accounts-select-all'),
    btnAccountsSelectNone: document.getElementById('btn-accounts-select-none'),
    selectedAccountsCount: document.getElementById('selected-accounts-count'),
    btnAccountsExportSessions: document.getElementById('btn-accounts-export-sessions'),
    btnAccountsPruneDead: document.getElementById('btn-accounts-prune-dead'),
    btnAccountsRemoveLocal: document.getElementById('btn-accounts-remove-local'),
    btnAccountsRestore: document.getElementById('btn-accounts-restore'),
    btnRunAllParallel: document.getElementById('btn-run-all-parallel'),
    btnToggleVaultMode: document.getElementById('btn-toggle-vault-mode'),
    btnRefreshAccounts: document.getElementById('btn-refresh-accounts'),

    formOtp: document.getElementById('form-otp'),
    inputOtp: document.getElementById('input-otp'),
    otpMobilePill: document.getElementById('otp-mobile-pill'),
    otpCasePill: document.getElementById('otp-case-pill'),
    otpUsagePill: document.getElementById('otp-usage-pill'),
    otpWebhookPill: document.getElementById('otp-webhook-pill'),
    otpWebhookCandidates: document.getElementById('otp-webhook-candidates'),
    chkAutoVerifyWebhook: document.getElementById('chk-auto-verify-webhook'),
    btnVerifyOtp: document.getElementById('btn-verify-otp'),
    btnResendOtp: document.getElementById('btn-resend-otp'),
    btnChangeNumber: document.getElementById('btn-change-number'),

    formSignup: document.getElementById('form-signup'),
    signupMobilePill: document.getElementById('signup-mobile-pill'),
    signupUsagePill: document.getElementById('signup-usage-pill'),
    btnRandomCurrent: document.getElementById('btn-random-current'),
    btnRandomAny: document.getElementById('btn-random-any'),
    roleTabs: document.getElementById('role-tabs'),
    signupFullname: document.getElementById('signup-fullname'),
    fieldSurname: document.getElementById('field-surname'),
    signupSurname: document.getElementById('signup-surname'),
    fieldGrade: document.getElementById('field-grade'),
    signupGrade: document.getElementById('signup-grade'),
    signupDob: document.getElementById('signup-dob'),
    signupGender: document.getElementById('signup-gender'),
    signupDistrict: document.getElementById('signup-district'),
    signupTaluka: document.getElementById('signup-taluka'),
    instituteSection: document.getElementById('institute-section'),
    instituteLabel: document.getElementById('institute-label'),
    instituteStatus: document.getElementById('institute-status'),
    signupInstituteSearch: document.getElementById('signup-institute-search'),
    signupInstitute: document.getElementById('signup-institute'),
    signupConsent: document.getElementById('signup-consent'),
    btnRegisterSubmit: document.getElementById('btn-register-submit'),
    btnSignupCancel: document.getElementById('btn-signup-cancel'),

    activeAccountSummary: document.getElementById('active-account-summary'),
    quizReadyControls: document.getElementById('quiz-ready-controls'),
    btnStartAutoQuiz: document.getElementById('btn-start-auto-quiz'),
    btnStartInteractiveQuiz: document.getElementById('btn-start-interactive-quiz'),
    btnNewNumberFromReady: document.getElementById('btn-new-number-from-ready'),
    quizProgressPanel: document.getElementById('quiz-progress-panel'),
    quizTitleDisplay: document.getElementById('quiz-title-display'),
    quizStatusText: document.getElementById('quiz-status-text'),
    quizProgressCount: document.getElementById('quiz-progress-count'),
    quizProgressBar: document.getElementById('quiz-progress-bar'),
    autoRunActions: document.getElementById('auto-run-actions'),
    btnCancelRun: document.getElementById('btn-cancel-run'),
    interactiveArena: document.getElementById('interactive-arena'),
    quizSummaryCard: document.getElementById('quiz-summary-card'),
    capturedListWrap: document.getElementById('captured-list-wrap'),
    capturedQuestionsList: document.getElementById('captured-questions-list'),
    savedFileIndicator: document.getElementById('saved-file-indicator'),

    filterSearch: document.getElementById('filter-search'),
    filterType: document.getElementById('filter-type'),
    filterLang: document.getElementById('filter-lang'),
    bankQuestionsList: document.getElementById('bank-questions-list'),
    sessionsList: document.getElementById('sessions-list'),

    accountModal: document.getElementById('account-modal'),
    accountModalTitle: document.getElementById('account-modal-title'),
    accountModalBody: document.getElementById('account-modal-body'),
    btnCloseAccountModal: document.getElementById('btn-close-account-modal'),

    sessionModal: document.getElementById('session-modal'),
    modalTitle: document.getElementById('modal-title'),
    modalBody: document.getElementById('modal-body'),
    btnCloseModal: document.getElementById('btn-close-modal'),

    selectProxyRotation: document.getElementById('select-proxy-rotation'),
    chkStrictProxy: document.getElementById('chk-strict-proxy'),
    chkEphemeralMode: document.getElementById('chk-ephemeral-mode'),
    chkFpEveryReq: document.getElementById('chk-fp-every-req'),
    btnWipeAccounts: document.getElementById('btn-wipe-accounts'),
    btnWipeUsage: document.getElementById('btn-wipe-usage'),
    textareaProxies: document.getElementById('textarea-proxies'),
    btnSaveProxies: document.getElementById('btn-save-proxies'),
    btnAddProxies: document.getElementById('btn-add-proxies'),
    btnTestProxies: document.getElementById('btn-test-proxies'),
    btnRemoveDeadProxies: document.getElementById('btn-remove-dead-proxies'),
    btnClearProxies: document.getElementById('btn-clear-proxies'),
    proxiesList: document.getElementById('proxies-list'),

    btnTabRunAccounts: document.getElementById('btn-tab-run-accounts'),
    selectBatchConcurrency: document.getElementById('select-batch-concurrency'),
    selectBatchLang: document.getElementById('select-batch-lang'),
    selectBatchPacing: document.getElementById('select-batch-pacing'),
    chkBatchAutodelete: document.getElementById('chk-batch-autodelete'),
    textareaBulkCookies: document.getElementById('textarea-bulk-cookies'),
    btnBulkImport: document.getElementById('btn-bulk-import'),
    btnBulkRun: document.getElementById('btn-bulk-run'),
    textareaBulkMobiles: document.getElementById('textarea-bulk-mobiles'),
    btnBulkSendOtp: document.getElementById('btn-bulk-send-otp'),
    btnBulkVerifyAll: document.getElementById('btn-bulk-verify-all'),
    bulkOtpRows: document.getElementById('bulk-otp-rows'),
    batchLivePanel: document.getElementById('batch-live-panel'),
    batchSummaryPills: document.getElementById('batch-summary-pills'),
    btnBatchCancel: document.getElementById('btn-batch-cancel'),
    batchItemsList: document.getElementById('batch-items-list'),

    chkSmsWebhookEnabled: document.getElementById('chk-sms-webhook-enabled'),
    webhookUrlInput: document.getElementById('webhook-url-input'),
    webhookLanHints: document.getElementById('webhook-lan-hints'),
    webhookSecretInput: document.getElementById('webhook-secret-input'),
    btnCopyWebhookUrl: document.getElementById('btn-copy-webhook-url'),
    btnCopyWebhookSecret: document.getElementById('btn-copy-webhook-secret'),
    btnCopyWebhookSample: document.getElementById('btn-copy-webhook-sample'),
    btnRotateWebhookSecret: document.getElementById('btn-rotate-webhook-secret'),
    btnTestWebhook: document.getElementById('btn-test-webhook'),
    btnClearWebhookInbox: document.getElementById('btn-clear-webhook-inbox'),
    webhookRecentList: document.getElementById('webhook-recent-list'),
  };

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showAlert(message, type = 'info') {
    if (!message) {
      els.alertBox.className = 'alert hidden';
      els.alertBox.textContent = '';
      return;
    }
    const cls = type === 'error' ? 'alert-error' : type === 'success' ? 'alert-success' : 'alert-info';
    els.alertBox.className = `alert ${cls}`;
    els.alertBox.textContent = message;
  }

  function setStep(nextStep) {
    state.step = nextStep;
    const order = ['mobile', 'otp', 'signup', 'quiz'];
    const currentIdx = order.indexOf(nextStep);
    els.stepper.querySelectorAll('.step-item').forEach((item) => {
      const idx = order.indexOf(item.dataset.step);
      item.classList.toggle('active', item.dataset.step === nextStep);
      item.classList.toggle('done', idx >= 0 && idx < currentIdx);
    });

    els.viewMobile.classList.toggle('hidden', nextStep !== 'mobile');
    els.viewOtp.classList.toggle('hidden', nextStep !== 'otp');
    els.viewSignup.classList.toggle('hidden', nextStep !== 'signup');
    els.viewQuiz.classList.toggle('hidden', nextStep !== 'quiz');
  }

  async function apiJson(url, options = {}) {
    const res = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.success === false) {
      const err = new Error(data.message || `HTTP ${res.status}`);
      err.data = data;
      throw err;
    }
    return data;
  }

  function closeLiveStreams() {
    if (state.eventSource) {
      state.eventSource.close();
      state.eventSource = null;
    }
    if (state.pollTimerId) {
      clearInterval(state.pollTimerId);
      state.pollTimerId = null;
    }
  }

  function toMaskedDisplay(raw) {
    const digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 10) return `${digits.slice(0, 2)}XXXXXX${digits.slice(-2)}`;
    return String(raw || '');
  }

  function getUsageBadgeMeta(usage) {
    if (!usage || !usage.tracked) {
      return {
        text: 'Deletes: 0 / 3 (3 left)',
        pillClass: 'pill-info',
        limitReached: false,
      };
    }
    const max = Number(usage.maxDeletes) || 3;
    const count = Number(usage.deleteCount) || 0;
    const rem = Math.max(0, max - count);
    const limitReached = Boolean(usage.limitReached || count >= max);
    return {
      text: `Deletes: ${count} / ${max} (${rem} left)${limitReached ? ' — MAX REACHED' : ''}`,
      pillClass: limitReached ? 'pill-err' : count > 0 ? 'pill-warn' : 'pill-info',
      limitReached,
    };
  }

  function applyUsageUi(usage) {
    if (usage !== undefined) {
      state.usage = usage || null;
    }
    const meta = getUsageBadgeMeta(state.usage);
    if (els.otpUsagePill) {
      els.otpUsagePill.textContent = meta.text;
      els.otpUsagePill.className = `pill ${meta.pillClass}`;
    }
    if (els.signupUsagePill) {
      els.signupUsagePill.textContent = meta.text;
      els.signupUsagePill.className = `pill ${meta.pillClass}`;
    }
    const activePill = document.getElementById('active-account-usage-pill');
    if (activePill) {
      activePill.textContent = meta.text;
      activePill.className = `pill ${meta.pillClass}`;
    }
  }

  function renderMobileUsageHint(usage) {
    if (!els.mobileUsageHint) return;
    if (!usage || !usage.tracked) {
      els.mobileUsageHint.classList.add('hidden');
      els.mobileUsageHint.textContent = '';
      return;
    }
    const max = Number(usage.maxDeletes) || 3;
    const count = Number(usage.deleteCount) || 0;
    const rem = Math.max(0, max - count);
    els.mobileUsageHint.classList.remove('hidden');
    els.mobileUsageHint.textContent = usage.limitReached
      ? `3 / 3 deletes used on ${usage.maskedMobile} (max limit reached; ${usage.playCount || 0} plays recorded).`
      : `Tracked usage for ${usage.maskedMobile}: ${count} / ${max} deletes used (${rem} remaining) • ${usage.playCount || 0} quizzes played.`;
    els.mobileUsageHint.style.color = usage.limitReached ? '#fca5a5' : '';
  }

  function resetToNewNumber() {
    closeLiveStreams();
    if (state.autoReplayTimerId) {
      clearTimeout(state.autoReplayTimerId);
      state.autoReplayTimerId = null;
    }
    state.autoLoopCompletedPlays = 0;
    state.mobile = '';
    state.maskedMobile = '';
    state.otpToken = '';
    state.device = null;
    state.token = '';
    state.accountId = '';
    state.user = null;
    state.usage = null;
    state.activeRunId = null;
    state.interactiveId = null;
    state.interactiveQuestion = null;
    state.capturedQuestions = [];
    els.inputMobile.value = '';
    els.inputOtp.value = '';
    els.signupFullname.value = '';
    els.signupSurname.value = '';
    renderMobileUsageHint(null);
    applyUsageUi(null);
    els.quizSummaryCard.classList.add('hidden');
    els.quizProgressPanel.classList.add('hidden');
    els.interactiveArena.classList.add('hidden');
    els.capturedListWrap.classList.add('hidden');
    showAlert('');
    setStep('mobile');
    els.inputMobile.focus();
  }

  function startResendTimer(seconds) {
    if (state.resendTimerId) clearInterval(state.resendTimerId);
    state.resendCountdown = Math.max(0, Number(seconds) || 0);
    const updateBtn = () => {
      if (state.resendCountdown > 0) {
        els.btnResendOtp.disabled = true;
        els.btnResendOtp.textContent = `Resend (${state.resendCountdown}s)`;
      } else {
        els.btnResendOtp.disabled = false;
        els.btnResendOtp.textContent = 'Resend OTP';
      }
    };
    updateBtn();
    if (state.resendCountdown > 0) {
      state.resendTimerId = setInterval(() => {
        state.resendCountdown -= 1;
        updateBtn();
        if (state.resendCountdown <= 0) {
          clearInterval(state.resendTimerId);
          state.resendTimerId = null;
        }
      }, 1000);
    }
  }

  async function refreshDashboardData() {
    try {
      const health = await fetch('/api/health').then((r) => r.json());
      if (health.ok) {
        els.statQuestions.textContent = String(health.totalUniqueQuestions ?? 0);
        els.statSessions.textContent = String(health.totalSessions ?? 0);
        els.statAccounts.textContent = String(health.totalAccounts ?? 0);
        els.tabCountQuestions.textContent = String(health.totalUniqueQuestions ?? 0);
        els.tabCountSessions.textContent = String(health.totalSessions ?? 0);
        els.pathDataDir.textContent = health.dataDir || '';
        els.pathBankFile.textContent = health.bankPath || '';
        if (health.privacy) {
          els.statProxies.textContent = String(health.privacy.proxyCount ?? 0);
          els.tabCountProxies.textContent = String(health.privacy.proxyCount ?? 0);
          const pText = health.privacy.proxyCount > 0
            ? `${health.privacy.proxyCount} proxies (${health.privacy.rotationMode === 'per_session' ? 'per-session' : 'every-request'})`
            : health.privacy.strictProxyOnly
            ? 'STRICT PROXY REQUIRED'
            : 'Direct (add proxies in tab)';
          const ephText = health.privacy.ephemeralAccountMode ? 'Incognito ON' : 'Encrypted Vault';
          const fpText = health.privacy.lastFingerprint ? `fp:${health.privacy.lastFingerprint.slice(0, 8)}` : 'Fresh FP';
          els.privacyBannerStatus.textContent = `${pText} • ${ephText} • ${fpText}`;
        }
      }
    } catch {
      // Ignore refresh blip
    }
    await Promise.all([
      loadBankQuestions(),
      loadSessionsList(),
      loadSavedAccounts(),
      loadProxiesPanel(),
      loadSmsWebhookConfig(),
    ]);
  }

  const SESSION_ACCOUNTS_KEY = 'qm_session_accounts_v1';

  function loadSessionAccountsFromTab() {
    try {
      const raw = window.sessionStorage?.getItem(SESSION_ACCOUNTS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      state.sessionAccounts = Array.isArray(parsed) ? parsed : [];
    } catch {
      state.sessionAccounts = [];
    }
  }

  function persistSessionAccountsToTab() {
    try {
      if (state.sessionAccounts.length === 0) {
        window.sessionStorage?.removeItem(SESSION_ACCOUNTS_KEY);
      } else {
        window.sessionStorage?.setItem(SESSION_ACCOUNTS_KEY, JSON.stringify(state.sessionAccounts.slice(0, 30)));
      }
    } catch {
      // Ignore private/restricted sessionStorage
    }
  }

  function upsertSessionAccount({
    token = '',
    accountId = '',
    user = null,
    mobile = '',
    maskedMobile = '',
    sessionBundle = null,
    usage = null,
  }) {
    if (!token && !accountId) return;
    const cleanDigits = String(mobile || '').replace(/\D/g, '');
    const rawMobile = /^\d{10}$/.test(cleanDigits) ? cleanDigits : '';
    const displayMasked =
      maskedMobile ||
      (rawMobile ? toMaskedDisplay(rawMobile) : '') ||
      user?.maskedMobile ||
      user?.mobile ||
      '••••••';
    const uid = user?.id ? String(user.id) : accountId ? String(accountId) : '';
    const prevIdx = state.sessionAccounts.findIndex(
      (a) =>
        (token && a.token && a.token === token) ||
        (uid && a.id && String(a.id) === uid)
    );
    const prev = prevIdx >= 0 ? state.sessionAccounts[prevIdx] : {};
    const entry = {
      id: uid || prev.id || `sess_${Date.now()}`,
      name: user?.name || prev.name || 'Candidate',
      role: user?.role || prev.role || 'citizen',
      district: user?.district || prev.district || null,
      taluka: user?.taluka || prev.taluka || null,
      institute: user?.institute || prev.institute || null,
      grade: user?.grade || prev.grade || null,
      maskedMobile: displayMasked,
      rawMobile: rawMobile || prev.rawMobile || '',
      token: token || prev.token || '',
      sessionBundle: sessionBundle || prev.sessionBundle || null,
      usage: usage || prev.usage || null,
      quizRunsCount: Number(user?.quizRunsCount ?? prev.quizRunsCount) || 0,
      lastLoginAt: new Date().toISOString(),
    };
    if (prevIdx >= 0) {
      state.sessionAccounts.splice(prevIdx, 1);
    }
    state.sessionAccounts.unshift(entry);
    persistSessionAccountsToTab();
  }

  function removeSessionAccount({ token = '', id = '' } = {}) {
    if (!token && !id) return;
    state.sessionAccounts = state.sessionAccounts.filter(
      (a) => !((token && a.token === token) || (id && a.id && String(a.id) === String(id)))
    );
    persistSessionAccountsToTab();
  }

  async function copyTextWithFeedback(text, btn, feedbackLabel = 'Copied ✓') {
    const orig = btn.textContent;
    try {
      await navigator.clipboard.writeText(String(text || ''));
      btn.textContent = feedbackLabel;
      setTimeout(() => {
        btn.textContent = orig;
      }, 1500);
    } catch {
      showAlert('Clipboard copy blocked — copy directly from the box.', 'error');
    }
  }

  function getAccountSelectKey(acc) {
    if (!acc) return '';
    if (acc.id) return `id:${acc.id}`;
    if (acc.token) return `tok:${acc.token}`;
    return `mob:${acc.maskedMobile || acc.name || ''}`;
  }

  function updateSelectedAccountsUi() {
    if (!els.selectedAccountsCount) return;
    const total = (state.renderedAccounts || []).length;
    const selected = (state.renderedAccounts || []).filter((a) => state.selectedAccountKeys.has(getAccountSelectKey(a))).length;
    els.selectedAccountsCount.textContent = `${selected}/${total} selected`;
  }

  async function loadSavedAccounts() {
    try {
      const res = await fetch('/api/accounts').then((r) => r.json());
      const serverAccounts = res.accounts || [];
      const isEphemeral = res.ephemeralAccountMode !== false;

      if (els.btnToggleVaultMode) {
        els.btnToggleVaultMode.textContent = isEphemeral
          ? 'Save Across Reloads: OFF'
          : 'Save Across Reloads: ON';
        els.btnToggleVaultMode.dataset.ephemeral = isEphemeral ? '1' : '0';
      }

      const merged = [];
      const seenKeys = new Set();
      for (const sAcc of state.sessionAccounts) {
        const srv = serverAccounts.find(
          (a) =>
            (sAcc.id && a.id && String(a.id) === String(sAcc.id)) ||
            (sAcc.maskedMobile && a.maskedMobile === sAcc.maskedMobile)
        );
        const combined = {
          ...(srv || {}),
          ...sAcc,
          quizRunsCount: Math.max(Number(srv?.quizRunsCount) || 0, Number(sAcc.quizRunsCount) || 0),
          persisted: Boolean(srv),
        };
        merged.push(combined);
        if (combined.id) seenKeys.add(`id:${combined.id}`);
        if (combined.token) seenKeys.add(`tok:${combined.token}`);
      }
      for (const srv of serverAccounts) {
        if (srv.id && seenKeys.has(`id:${srv.id}`)) continue;
        merged.push({ ...srv, persisted: true });
      }

      state.renderedAccounts = merged;
      const activeKeys = new Set(merged.map(getAccountSelectKey));
      for (const k of Array.from(state.selectedAccountKeys)) {
        if (!activeKeys.has(k)) state.selectedAccountKeys.delete(k);
      }

      if (els.btnAccountsRestore) {
        const undoN = Number(res.undoCount) || 0;
        els.btnAccountsRestore.classList.toggle('hidden', undoN <= 0);
        els.btnAccountsRestore.textContent = undoN > 0 ? `Undo Remove (${undoN})` : 'Undo Remove';
      }

      if (els.visibleAccountsCount) {
        els.visibleAccountsCount.textContent = String(merged.length);
      }
      els.statAccounts.textContent = String(merged.length);
      updateSelectedAccountsUi();

      if (merged.length === 0) {
        els.savedAccountsList.innerHTML = isEphemeral
          ? '<div class="muted small">No logged-in or signed-up accounts yet in this tab. Login/Sign Up above, use "Just Login &amp; Save Session", or paste a Cookie.</div>'
          : '<div class="muted small">No saved accounts yet. Enter a mobile number, Cookie, or use Firebase Auto Login &amp; Save Session.</div>';
        return;
      }

      const SOURCE_LABELS = {
        firebase_login_only: 'FB Login',
        firebase_auto: 'FB Auto',
        login_saved: 'Login Saved',
        cookie_import: 'Cookie',
      };

      els.savedAccountsList.innerHTML = merged
        .map((acc, idx) => {
          const accKey = getAccountSelectKey(acc);
          const isChecked = state.selectedAccountKeys.has(accKey) ? 'checked' : '';
          const delMeta = acc.usage ? getUsageBadgeMeta(acc.usage) : null;
          const delDisabled = Boolean(delMeta?.limitReached);
          const loc = [acc.district, acc.taluka, acc.institute].filter(Boolean).join(' • ');
          const srcLabel = SOURCE_LABELS[acc.source] || '';
          return `
            <div class="account-row">
              <label style="display:flex;align-items:flex-start;gap:8px;cursor:pointer;flex:1;min-width:180px;">
                <input type="checkbox" class="chk-saved-account" data-key="${esc(accKey)}" ${isChecked} style="margin-top:3px;" />
                <div style="min-width:0;">
                  <strong>${esc(acc.name || 'Candidate')}</strong>
                  <span class="pill">${esc(acc.role || 'citizen')}</span>
                  <span class="pill ${acc.persisted ? 'pill-ok' : 'pill-info'}">${acc.persisted ? 'Vault' : 'Session'}</span>
                  ${srcLabel ? `<span class="pill pill-info">${esc(srcLabel)}</span>` : ''}
                  ${delMeta ? `<span class="pill ${esc(delMeta.pillClass)}">${esc(acc.usage.deleteCount)}/${esc(acc.usage.maxDeletes)} Del</span>` : ''}
                  <div class="muted small">
                    ${esc(acc.maskedMobile || '••••••')}
                    ${loc ? ` • ${esc(loc)}` : ''}
                    • Quizzes: ${Number(acc.quizRunsCount) || 0}
                  </div>
                </div>
              </label>
              <div class="actions-row compact" style="margin-top:0;">
                <button type="button" class="btn btn-secondary btn-xs btn-row-cookie" data-idx="${idx}">
                  Cookie / Open
                </button>
                <button type="button" class="btn btn-primary btn-xs btn-use-account" data-idx="${idx}">
                  Play Quiz
                </button>
                <button type="button" class="btn btn-danger btn-xs btn-row-delete" data-idx="${idx}" ${delDisabled ? 'disabled title="3/3 delete limit reached"' : ''}>
                  ${delDisabled ? '3/3 Max' : 'Fast Delete'}
                </button>
              </div>
            </div>`;
        })
        .join('');

      els.savedAccountsList.querySelectorAll('.chk-saved-account').forEach((chk) => {
        chk.addEventListener('change', (e) => {
          const k = e.target.dataset.key;
          if (e.target.checked) state.selectedAccountKeys.add(k);
          else state.selectedAccountKeys.delete(k);
          updateSelectedAccountsUi();
        });
      });

      els.savedAccountsList.querySelectorAll('.btn-row-cookie').forEach((btn) => {
        btn.addEventListener('click', () => {
          const acc = merged[Number(btn.dataset.idx)];
          if (acc) openAccountCookieModal(acc);
        });
      });

      els.savedAccountsList.querySelectorAll('.btn-use-account').forEach((btn) => {
        btn.addEventListener('click', () => {
          const acc = merged[Number(btn.dataset.idx)];
          if (!acc) return;
          onAuthReady({
            token: acc.token || '',
            accountId: acc.persisted ? acc.id : '',
            user: acc,
            mobile: acc.rawMobile || acc.maskedMobile || '',
            sessionBundle: acc.sessionBundle || null,
            usage: acc.usage || undefined,
            autoStartOverride: true,
          });
        });
      });

      els.savedAccountsList.querySelectorAll('.btn-row-delete').forEach((btn) => {
        btn.addEventListener('click', () => {
          const acc = merged[Number(btn.dataset.idx)];
          if (!acc) return;
          fastDeleteAccountFromList(acc, btn);
        });
      });
    } catch {
      els.savedAccountsList.innerHTML = '';
    }
  }

  async function loadProxiesPanel() {
    try {
      const res = await fetch('/api/proxies').then((r) => r.json());
      if (!res.success) return;
      els.statProxies.textContent = String(res.count ?? 0);
      els.tabCountProxies.textContent = String(res.count ?? 0);
      if (res.settings) {
        els.selectProxyRotation.value = res.settings.rotationMode || 'every_request';
        els.chkStrictProxy.checked = Boolean(res.settings.strictProxyOnly);
        els.chkEphemeralMode.checked = Boolean(res.settings.ephemeralAccountMode);
        els.chkFpEveryReq.checked = Boolean(res.settings.freshFingerprintEveryRequest);
      }
      const list = res.proxies || [];
      if (list.length === 0) {
        els.proxiesList.innerHTML = '<div class="muted small">No proxies configured yet. Paste proxies above to route every request through rotating proxies.</div>';
        return;
      }
      els.proxiesList.innerHTML = list
        .map((p) => {
          const stClass = p.lastStatus === 'alive' ? 'pill-ok' : p.lastStatus === 'dead' ? 'pill-err' : '';
          const lat = p.lastLatencyMs != null ? `${p.lastLatencyMs}ms` : '';
          return `
            <div class="proxy-row">
              <div>
                <code>${esc(p.maskedUrl)}</code>
                ${p.lastError ? `<div class="muted small">${esc(p.lastError)}</div>` : ''}
              </div>
              <div>
                ${lat ? `<span class="pill">${esc(lat)}</span>` : ''}
                <span class="pill ${stClass}">${esc(p.lastStatus || 'untested')} (${Number(p.successCount) || 0}/${Number(p.failCount) || 0})</span>
              </div>
            </div>`;
        })
        .join('');
    } catch {
      // Ignore blip
    }
  }

  function getReadableOptLabel(rawKey, index, useNumeric = false) {
    const k = String(rawKey || '').trim();
    if (/^[a-z]$/i.test(k)) return k.toUpperCase();
    if (/^\d{1,2}$/.test(k)) return k;
    if (useNumeric) return String(index + 1);
    return String.fromCharCode(65 + (index % 26));
  }

  function extractCorrectKeySet(entry) {
    const set = new Set();
    const ans = entry.canonicalAnswer !== undefined ? entry.canonicalAnswer : entry.answer?.value;
    if (Array.isArray(ans)) {
      for (const v of ans) set.add(String(v));
    } else if (ans && typeof ans === 'object') {
      for (const v of Object.values(ans)) set.add(String(v));
    } else if (ans != null) {
      set.add(String(ans));
    }
    return set;
  }

  function renderQuestionSummaryItem(entry, indexFallback) {
    const order = entry.order || indexFallback;
    const isCorrect = entry.correct === true;
    const isWrong = entry.correct === false;
    const rawAnswerStr = entry.answerText || (entry.canonicalAnswer ? JSON.stringify(entry.canonicalAnswer) : '');
    const resultPill = isCorrect
      ? '<span class="pill pill-ok">CORRECT</span>'
      : isWrong
      ? '<span class="pill pill-err">WRONG (Answer Saved)</span>'
      : rawAnswerStr
      ? '<span class="pill pill-ok">ANSWER SAVED</span>'
      : '<span class="pill">ASKED</span>';

    const correctKeys = extractCorrectKeySet(entry);
    const isOrder = String(entry.type || '').toLowerCase() === 'drag_drop';
    let answerStr = rawAnswerStr;
    let optionsHtml = '';

    if (entry.targets && typeof entry.targets === 'object') {
      const targetEntries = Object.entries(entry.targets);
      optionsHtml += '<div class="muted small" style="margin-top:6px;"><strong>Targets:</strong> ' +
        targetEntries.map(([k, v], i) => `<strong>${esc(getReadableOptLabel(k, i, true))}.</strong> ${esc(v)}`).join(' &nbsp;|&nbsp; ') +
        '</div>';
    }
    if (entry.options && typeof entry.options === 'object') {
      const entries = Array.isArray(entry.options)
        ? entry.options.map((o, i) => [o.id || String.fromCharCode(97 + i), o.label || o])
        : Object.entries(entry.options);
      const labelByKey = new Map();
      optionsHtml += '<div class="q-options-grid">' +
        entries
          .map(([k, v], i) => {
            const text = typeof v === 'object' ? (v.label || '') : v;
            const lbl = getReadableOptLabel(k, i, isOrder);
            labelByKey.set(String(k), `${lbl}. ${text}`);
            const markCorrect = !isOrder && correctKeys.has(String(k));
            return `<div class="q-opt-chip${markCorrect ? ' is-correct' : ''}"><strong>${esc(lbl)}.</strong> ${esc(text)}${markCorrect ? ' ✓' : ''}</div>`;
          })
          .join('') +
        '</div>';

      if (correctKeys.size === 1) {
        const onlyKey = Array.from(correctKeys)[0];
        if (labelByKey.has(onlyKey)) answerStr = labelByKey.get(onlyKey);
      }
    }

    return `
      <div class="q-item">
        <div class="q-item-head">
          <div>
            <strong>Q${esc(order)}</strong>
            <span class="pill">${esc(entry.type)}</span>
            <span class="pill">ID: ${esc(entry.id)}</span>
            ${entry.language ? `<span class="pill">${esc(String(entry.language).toUpperCase())}</span>` : ''}
          </div>
          ${resultPill}
        </div>
        ${entry.department ? `<div class="muted small" style="margin-bottom:4px;">${esc(entry.department)}</div>` : ''}
        <div class="q-prompt">${esc(entry.question)}</div>
        ${optionsHtml}
        ${answerStr ? `<div class="q-answer-box"><strong>Saved Answer:</strong> ${esc(answerStr)}</div>` : ''}
        ${entry.explanation ? `<div class="q-expl"><strong>Explanation:</strong> ${esc(entry.explanation)}</div>` : ''}
      </div>
    `;
  }

  async function loadBankQuestions() {
    try {
      const params = new URLSearchParams({
        search: els.filterSearch.value.trim(),
        type: els.filterType.value,
        language: els.filterLang.value,
      });
      const res = await fetch(`/api/questions?${params.toString()}`).then((r) => r.json());
      const items = res.questions || [];
      els.statQuestions.textContent = String(res.totalUniqueQuestions ?? items.length);
      els.tabCountQuestions.textContent = String(res.totalUniqueQuestions ?? items.length);

      if (items.length === 0) {
        els.bankQuestionsList.innerHTML = '<div class="muted">No saved questions yet. Complete a quiz to automatically save all asked questions here.</div>';
        return;
      }

      els.bankQuestionsList.innerHTML = items
        .slice(0, 150)
        .map((q, idx) => renderQuestionSummaryItem(q, idx + 1))
        .join('');
    } catch {
      els.bankQuestionsList.innerHTML = '<div class="muted">Failed to load saved questions.</div>';
    }
  }

  async function loadSessionsList() {
    try {
      const res = await fetch('/api/sessions').then((r) => r.json());
      const sessions = res.sessions || [];
      els.statSessions.textContent = String(sessions.length);
      els.tabCountSessions.textContent = String(sessions.length);

      if (sessions.length === 0) {
        els.sessionsList.innerHTML = '<div class="muted">No quiz session files saved yet.</div>';
        return;
      }

      els.sessionsList.innerHTML = sessions
        .map(
          (s) => `
          <div class="q-item">
            <div class="q-item-head">
              <div>
                <strong>${esc(s.quizTitle || 'G3Q Quiz')}</strong>
                <span class="pill">${esc(String(s.language || 'en').toUpperCase())}</span>
                <span class="pill ${s.status === 'submitted' ? 'pill-ok' : 'pill-warn'}">${esc(s.status)}</span>
              </div>
              <span class="muted small">${esc(s.capturedCount)} / ${esc(s.questionCount)} questions</span>
            </div>
            <div class="muted small">
              User: <strong>${esc(s.userName)}</strong> (${esc(s.userRole)}) • Mobile: ${esc(s.mobile || 'N/A')}
              ${s.correctCount != null ? ` • Score: <strong>${esc(s.correctCount)}/${esc(s.questionCount)}</strong>` : ''}
              ${s.certificateId ? ` • Cert: <code>${esc(s.certificateId)}</code>` : ''}
            </div>
            <div class="muted small" style="margin-top:4px;">File: <code>${esc(s.fileName)}</code></div>
            <div class="actions-row compact">
              <button type="button" class="btn btn-secondary btn-xs btn-view-session" data-file="${esc(s.fileName)}" data-fmt="txt">View TXT</button>
              <button type="button" class="btn btn-secondary btn-xs btn-view-session" data-file="${esc(s.fileName)}" data-fmt="json">View JSON</button>
              <a class="btn btn-primary btn-xs" href="/api/sessions/file?name=${encodeURIComponent(s.fileName)}&format=json&download=1">Download JSON</a>
              <a class="btn btn-primary btn-xs" href="/api/sessions/file?name=${encodeURIComponent(s.fileName)}&format=txt&download=1">Download TXT</a>
            </div>
          </div>
        `
        )
        .join('');

      els.sessionsList.querySelectorAll('.btn-view-session').forEach((btn) => {
        btn.addEventListener('click', () => openSessionPreview(btn.dataset.file, btn.dataset.fmt));
      });
    } catch {
      els.sessionsList.innerHTML = '<div class="muted">Failed to load quiz session files.</div>';
    }
  }

  async function openSessionPreview(fileName, fmt) {
    els.modalTitle.textContent = `${fileName} (${fmt.toUpperCase()})`;
    els.modalBody.innerHTML = '<div class="muted">Loading file...</div>';
    els.sessionModal.classList.remove('hidden');
    try {
      const text = await fetch(
        `/api/sessions/file?name=${encodeURIComponent(fileName)}&format=${encodeURIComponent(fmt)}`
      ).then((r) => r.text());
      const pre = document.createElement('pre');
      pre.className = 'modal-pre';
      pre.textContent = text;
      els.modalBody.innerHTML = '';
      els.modalBody.appendChild(pre);
    } catch (err) {
      els.modalBody.textContent = `Could not load file: ${err.message}`;
    }
  }

  // --- SIGN UP GEOGRAPHY LOGIC ---
  async function loadDistrictsForSignup() {
    if (state.districts.length > 0) return;
    els.signupDistrict.innerHTML = '<option value="">Loading districts...</option>';
    try {
      const res = await fetch('/api/geography/districts?lang=en').then((r) => r.json());
      state.districts = res.districts || [];
      els.signupDistrict.innerHTML = state.districts
        .map((d) => `<option value="${esc(d.id)}">${esc(d.nameEn || d.name)}</option>`)
        .join('');
      onDistrictChanged();
    } catch {
      showAlert('Could not load districts list.', 'error');
    }
  }

  function onDistrictChanged() {
    const distId = els.signupDistrict.value;
    const dist = state.districts.find((d) => String(d.id) === String(distId));
    const talukas = dist?.talukas || [];
    els.signupTaluka.innerHTML = talukas
      .map((t) => `<option value="${esc(t.id)}">${esc(t.nameEn || t.name)}</option>`)
      .join('');
    loadAreaInstitutes();
  }

  function updateSignupRoleUi(role, { skipInstituteLoad = false } = {}) {
    state.signupRole = role;
    els.roleTabs.querySelectorAll('.role-tab').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.role === role);
    });
    els.fieldSurname.classList.toggle('hidden', role !== 'citizen');
    els.fieldGrade.classList.toggle('hidden', role !== 'student');
    els.instituteSection.classList.toggle('hidden', role === 'citizen');
    els.instituteLabel.textContent = role === 'college' ? 'Select College (Search or District)' : 'Select School (Search or Taluka)';
    els.signupInstituteSearch.value = '';
    state.institutesSearch = [];

    if (role === 'citizen') els.signupDob.value = '2002-01-01';
    else if (role === 'college') els.signupDob.value = '2004-04-04';
    else els.signupDob.value = '2009-04-03';

    if (role !== 'citizen' && !skipInstituteLoad) {
      loadAreaInstitutes();
    }
  }

  async function loadAreaInstitutes() {
    if (state.signupRole === 'citizen') return;
    const districtId = els.signupDistrict.value;
    const talukaId = els.signupTaluka.value;
    if (!districtId) return;
    if (state.signupRole === 'student' && !talukaId) return;

    const kind = state.signupRole === 'college' ? 'colleges' : 'schools';
    els.instituteStatus.textContent = `Loading ${kind}...`;
    els.signupInstitute.innerHTML = '<option value="">Loading...</option>';

    try {
      const url =
        kind === 'colleges'
          ? `/api/geography/institutes?kind=colleges&districtId=${encodeURIComponent(districtId)}`
          : `/api/geography/institutes?kind=schools&districtId=${encodeURIComponent(districtId)}&talukaId=${encodeURIComponent(talukaId)}`;
      const res = await fetch(url).then((r) => r.json());
      state.institutesLocal = res.items || [];
      renderInstituteDropdown();
    } catch {
      state.institutesLocal = [];
      els.instituteStatus.textContent = 'Load failed — try searching above';
      els.signupInstitute.innerHTML = '<option value="">No items loaded</option>';
    }
  }

  function renderInstituteDropdown() {
    const query = els.signupInstituteSearch.value.trim().toLowerCase();
    const list = query.length >= 2 && state.institutesSearch.length > 0
      ? state.institutesSearch
      : query
      ? state.institutesLocal.filter((i) => String(i.name || '').toLowerCase().includes(query))
      : state.institutesLocal;

    const districtMap = new Map(state.districts.map((d) => [Number(d.id), d.nameEn || d.name]));
    if (list.length === 0) {
      els.instituteStatus.textContent = 'No match found';
      els.signupInstitute.innerHTML = '<option value="">No institution matched</option>';
      return;
    }

    els.instituteStatus.textContent = `${list.length} available`;
    els.signupInstitute.innerHTML = list
      .map((inst) => {
        const distName = inst.districtId ? districtMap.get(Number(inst.districtId)) : '';
        const code = inst.aisheCode || inst.udiseCode || '';
        const label = `${inst.name}${distName ? ` — ${distName}` : ''}${code ? ` (${code})` : ''}`;
        return `<option value="${esc(inst.id)}">${esc(label)}</option>`;
      })
      .join('');
  }

  // --- AUTH STEP HANDLERS ---
  els.inputMobile.addEventListener('input', () => {
    const digits = els.inputMobile.value.replace(/\D/g, '');
    clearTimeout(state.mobileUsageDebounceId);
    if (digits.length < 10) {
      state.usage = null;
      renderMobileUsageHint(null);
      return;
    }
    state.mobileUsageDebounceId = setTimeout(async () => {
      try {
        const res = await fetch(`/api/auth/number-usage?mobile=${encodeURIComponent(digits.slice(-10))}`).then((r) => r.json());
        if (res.success && res.usage) {
          state.usage = res.usage;
          renderMobileUsageHint(res.usage);
        }
      } catch {
        // Ignore usage lookup hiccup
      }
    }, 180);
  });

  async function requestOtpForSameNumber(rawMobile, statusPrefix = '') {
    const res = await apiJson('/api/auth/otp/request', {
      method: 'POST',
      body: JSON.stringify({ mobile: rawMobile }),
    });
    state.mobile = rawMobile;
    state.maskedMobile = res.maskedMobile || res.mobile;
    state.otpToken = res.otpToken;
    state.otpCase = res.case || 'login';
    state.device = res.device || null;
    state.triedWebhookOtps.clear();
    state.otpRequestedAt = Date.now() - 3000;
    if (res.usage) applyUsageUi(res.usage);

    els.otpMobilePill.textContent = `Mobile: ${state.maskedMobile}`;
    els.otpCasePill.textContent =
      state.otpCase === 'signup' ? 'New Number → Sign Up' : 'Existing Account → Login';
    els.otpCasePill.className = `pill ${state.otpCase === 'signup' ? 'pill-warn' : 'pill-ok'}`;

    startResendTimer(res.resendSeconds || 30);
    setStep('otp');
    const fpInfo = res.device?.fingerprint ? ` • New FP: ${res.device.fingerprint.slice(0, 8)}...` : '';
    const proxyInfo = res.proxyUsed ? ` • Via: ${res.proxyUsed}` : '';
    showAlert(`${statusPrefix}${res.message || 'OTP sent!'}${fpInfo}${proxyInfo}`, statusPrefix ? 'success' : 'info');
    els.inputOtp.value = '';
    els.inputOtp.focus();
    checkRecentWebhookOtps({ autoSubmit: Boolean(els.chkAutoVerifyWebhook?.checked) });
    return res;
  }

  async function requestOtpWithCooldownRetry(rawMobile, statusPrefix = '') {
    try {
      return await requestOtpForSameNumber(rawMobile, statusPrefix);
    } catch (err) {
      const waitSec = Number(err.data?.resendSeconds) || 0;
      const isCooldown = waitSec > 0 || /wait|cooldown|resend|second/i.test(err.message || '');
      if (!isCooldown || !els.chkAutoReplay3x?.checked) throw err;
      const sec = Math.min(Math.max(waitSec || 15, 3), 60);
      showAlert(`OTP cooldown — automatically waiting ${sec}s before requesting next OTP...`, 'info');
      await new Promise((r) => {
        state.autoReplayTimerId = setTimeout(r, sec * 1000);
      });
      state.autoReplayTimerId = null;
      if (!state.mobile && !rawMobile) throw err;
      return await requestOtpForSameNumber(rawMobile, statusPrefix);
    }
  }

  if (els.chkAutoReplay3x) {
    els.chkAutoReplay3x.addEventListener('change', () => {
      if (els.chkAutoReplay3x.checked) {
        if (els.selectQuizMode?.value === 'login_only') els.selectQuizMode.value = 'auto';
        if (els.chkAutoStart) els.chkAutoStart.checked = true;
        if (els.chkAutoDelete) els.chkAutoDelete.checked = true;
      } else if (state.autoReplayTimerId) {
        clearTimeout(state.autoReplayTimerId);
        state.autoReplayTimerId = null;
      }
    });
  }

  if (els.selectQuizMode) {
    els.selectQuizMode.addEventListener('change', () => {
      const isLoginOnly = els.selectQuizMode.value === 'login_only';
      if (isLoginOnly) {
        if (els.chkAutoStart) els.chkAutoStart.checked = false;
        if (els.chkAutoDelete) els.chkAutoDelete.checked = false;
        if (els.chkAutoReplay3x) els.chkAutoReplay3x.checked = false;
      }
      if (els.btnRegisterSubmit) {
        els.btnRegisterSubmit.textContent = isLoginOnly ? 'Register & Save Session' : 'Register & Start Quiz';
      }
    });
  }

  els.formMobile.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const raw = els.inputMobile.value.trim();
    if (!raw) return;
    if (state.autoReplayTimerId) {
      clearTimeout(state.autoReplayTimerId);
      state.autoReplayTimerId = null;
    }
    state.autoLoopCompletedPlays = 0;

    els.btnSendOtp.disabled = true;
    els.btnSendOtp.textContent = 'Sending OTP...';
    try {
      await requestOtpForSameNumber(raw);
    } catch (err) {
      if (err.data?.resendSeconds > 0) startResendTimer(err.data.resendSeconds);
      showAlert(err.message, 'error');
    } finally {
      els.btnSendOtp.disabled = false;
      els.btnSendOtp.textContent = 'Send OTP';
    }
  });

  els.btnResendOtp.addEventListener('click', async () => {
    if (!state.mobile) return;
    showAlert('');
    els.btnResendOtp.disabled = true;
    try {
      const res = await apiJson('/api/auth/otp/request', {
        method: 'POST',
        body: JSON.stringify({ mobile: state.mobile }),
      });
      state.otpToken = res.otpToken;
      state.device = res.device || state.device;
      state.triedWebhookOtps.clear();
      state.otpRequestedAt = Date.now() - 3000;
      if (res.usage) applyUsageUi(res.usage);
      startResendTimer(res.resendSeconds || 30);
      const fpInfo = res.device?.fingerprint ? ` • New FP: ${res.device.fingerprint.slice(0, 8)}...` : '';
      showAlert(`${res.message || 'OTP resent.'}${fpInfo}`, 'info');
      checkRecentWebhookOtps({ autoSubmit: Boolean(els.chkAutoVerifyWebhook?.checked) });
    } catch (err) {
      if (err.data?.resendSeconds > 0) startResendTimer(err.data.resendSeconds);
      showAlert(err.message, 'error');
    }
  });

  els.btnChangeNumber.addEventListener('click', resetToNewNumber);
  els.btnSignupCancel.addEventListener('click', resetToNewNumber);

  els.formOtp.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert('');
    const otp = els.inputOtp.value.trim();
    if (!otp) return;

    els.btnVerifyOtp.disabled = true;
    els.btnVerifyOtp.textContent = 'Verifying...';
    const wasWebhookAuto = Boolean(state.isWebhookAutoSubmit);
    state.isWebhookAutoSubmit = false;
    let shouldRetryNextMsg = false;
    try {
      const isLoginOnly = els.selectQuizMode?.value === 'login_only';
      const saveExisting = Boolean(els.chkSaveExistingDirect?.checked);
      const res = await apiJson('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          otpToken: state.otpToken,
          otp,
          device: state.device,
          mobile: state.mobile,
          saveSession: isLoginOnly,
          saveExisting,
        }),
      });

      if (res.usage) applyUsageUi(res.usage);

      if (res.needsSignup) {
        state.otpToken = res.otpToken || state.otpToken;
        state.device = res.device || state.device;
        state.maskedMobile = res.maskedMobile || state.maskedMobile;
        els.signupMobilePill.textContent = `Verified: ${state.maskedMobile}`;
        applyUsageUi(state.usage);
        setStep('signup');
        // Never use previous/current details: always generate fresh random details automatically
        const okProfile = await applyRandomProfile(state.signupRole);
        if (okProfile && els.chkAutoReplay3x?.checked) {
          await submitSignupRegistration();
        }
        return;
      }

      showAlert(res.message || 'Logged in successfully!', 'success');
      await onAuthReady({
        token: res.token,
        accountId: res.account?.id || '',
        user: res.user,
        mobile: state.mobile || state.maskedMobile,
        sessionBundle: res.sessionBundle || null,
        usage: res.usage || state.usage,
        existing: Boolean(res.existing),
      });
      await refreshDashboardData();
    } catch (err) {
      if (wasWebhookAuto && state.triedWebhookOtps.size < 4 && els.chkAutoVerifyWebhook?.checked) {
        state.triedWebhookOtps.add(otp);
        shouldRetryNextMsg = true;
      }
      showAlert(err.message, 'error');
    } finally {
      els.btnVerifyOtp.disabled = false;
      els.btnVerifyOtp.textContent = 'Verify OTP';
      if (shouldRetryNextMsg) {
        setTimeout(() => checkRecentWebhookOtps({ autoSubmit: true }), 80);
      }
    }
  });

  els.roleTabs.querySelectorAll('.role-tab').forEach((btn) => {
    btn.addEventListener('click', () => updateSignupRoleUi(btn.dataset.role));
  });

  els.signupDistrict.addEventListener('change', onDistrictChanged);
  els.signupTaluka.addEventListener('change', loadAreaInstitutes);

  els.signupInstituteSearch.addEventListener('input', () => {
    const q = els.signupInstituteSearch.value.trim();
    clearTimeout(state.searchDebounceId);
    if (q.length < 2) {
      state.institutesSearch = [];
      renderInstituteDropdown();
      return;
    }
    state.searchDebounceId = setTimeout(async () => {
      const kind = state.signupRole === 'college' ? 'colleges' : 'schools';
      els.instituteStatus.textContent = 'Searching all Gujarat...';
      try {
        const res = await fetch(
          `/api/geography/institutes?kind=${encodeURIComponent(kind)}&q=${encodeURIComponent(q)}&limit=40`
        ).then((r) => r.json());
        state.institutesSearch = res.items || [];
      } catch {
        state.institutesSearch = [];
      }
      renderInstituteDropdown();
    }, 240);
  });

  function setRandomButtonsDisabled(disabled) {
    els.btnRandomCurrent.disabled = disabled;
    els.btnRandomAny.disabled = disabled;
    document.querySelectorAll('.btn-random-role').forEach((btn) => {
      btn.disabled = disabled;
    });
  }

  async function applyRandomProfile(roleParam) {
    showAlert('');
    setRandomButtonsDisabled(true);
    els.btnRandomCurrent.textContent = 'Generating...';
    try {
      await loadDistrictsForSignup();
      const res = await apiJson(`/api/auth/random-profile?role=${encodeURIComponent(roleParam)}`);
      const p = res.profile;

      updateSignupRoleUi(p.role, { skipInstituteLoad: true });
      els.signupFullname.value = p.role === 'citizen' ? p.name : p.fullName;
      els.signupSurname.value = p.role === 'citizen' ? (p.surname || '') : '';
      if (p.role === 'student' && p.grade) {
        els.signupGrade.value = String(p.grade);
      }
      els.signupDob.value = p.dateOfBirth;
      els.signupGender.value = p.gender;

      els.signupDistrict.value = String(p.districtId);
      const dist = state.districts.find((d) => String(d.id) === String(p.districtId));
      const talukas = dist?.talukas || [];
      els.signupTaluka.innerHTML = talukas
        .map((t) => `<option value="${esc(t.id)}">${esc(t.nameEn || t.name)}</option>`)
        .join('');
      els.signupTaluka.value = String(p.talukaId);

      if (p.role === 'college' || p.role === 'student') {
        state.institutesLocal = Array.isArray(p.institutes) ? p.institutes : [];
        state.institutesSearch = [];
        els.signupInstituteSearch.value = '';
        renderInstituteDropdown();
        if (p.instituteId) {
          els.signupInstitute.value = String(p.instituteId);
        } else {
          await loadAreaInstitutes();
        }
      }

      const roleLabel = p.role === 'college' ? 'College Student' : p.role === 'student' ? `School Student (Std ${p.grade})` : 'Citizen';
      const instPart = p.instituteName ? ` • ${p.instituteName}` : '';
      showAlert(
        `Generated random ${roleLabel}: ${p.fullName}${p.surname ? ' ' + p.surname : ''} • ${p.districtName} (${p.talukaName})${instPart}`,
        'info'
      );
      return true;
    } catch (err) {
      showAlert(`Could not generate random details: ${err.message}`, 'error');
      return false;
    } finally {
      setRandomButtonsDisabled(false);
      els.btnRandomCurrent.textContent = 'Random Current Category';
    }
  }

  els.btnRandomCurrent.addEventListener('click', () => applyRandomProfile(state.signupRole));
  els.btnRandomAny.addEventListener('click', () => applyRandomProfile('any'));
  document.querySelectorAll('.btn-random-role').forEach((btn) => {
    btn.addEventListener('click', () => applyRandomProfile(btn.dataset.role));
  });

  async function submitSignupRegistration() {
    showAlert('');
    if (!els.signupConsent.checked) {
      showAlert('Please check the consent box before registering.', 'error');
      return;
    }
    const isLoginOnly = els.selectQuizMode?.value === 'login_only';
    const payload = {
      otpToken: state.otpToken,
      mobile: state.mobile,
      role: state.signupRole,
      name: els.signupFullname.value.trim(),
      fullName: els.signupFullname.value.trim(),
      surname: state.signupRole === 'citizen' ? els.signupSurname.value.trim() : '',
      dateOfBirth: els.signupDob.value,
      gender: els.signupGender.value,
      grade: state.signupRole === 'student' ? els.signupGrade.value : '',
      districtId: Number(els.signupDistrict.value),
      talukaId: Number(els.signupTaluka.value),
      instituteId: state.signupRole !== 'citizen' ? Number(els.signupInstitute.value) : undefined,
      device: state.device,
      saveSession: isLoginOnly,
    };

    els.btnRegisterSubmit.disabled = true;
    els.btnRegisterSubmit.textContent = 'Registering...';
    try {
      const res = await apiJson('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showAlert(res.message || 'Account created & logged in!', 'success');
      await onAuthReady({
        token: res.token,
        accountId: res.account?.id || '',
        user: res.user,
        mobile: state.mobile,
        sessionBundle: res.sessionBundle || null,
        usage: res.usage || state.usage,
      });
      await refreshDashboardData();
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      els.btnRegisterSubmit.disabled = false;
      els.btnRegisterSubmit.textContent = els.selectQuizMode?.value === 'login_only'
        ? 'Register & Save Session'
        : 'Register & Start Quiz';
    }
  }

  els.formSignup.addEventListener('submit', async (e) => {
    e.preventDefault();
    await submitSignupRegistration();
  });

  // --- QUIZ FLOW ---
  async function onAuthReady({
    token = '',
    accountId = '',
    user,
    mobile,
    sessionBundle = null,
    usage = undefined,
    autoStartOverride = null,
    existing = false,
  }) {
    state.token = token;
    state.accountId = accountId;
    state.user = user || { name: 'Candidate', role: 'citizen' };
    state.sessionBundle = sessionBundle || null;
    if (mobile) {
      const cleanDigits = String(mobile).replace(/\D/g, '');
      if (cleanDigits.length === 10) {
        state.mobile = cleanDigits;
        state.maskedMobile = toMaskedDisplay(cleanDigits);
      } else {
        state.maskedMobile = mobile;
      }
    }
    if (usage !== undefined) applyUsageUi(usage);

    upsertSessionAccount({
      token: state.token,
      accountId: state.accountId,
      user: state.user,
      mobile: state.mobile || mobile,
      maskedMobile: state.maskedMobile,
      sessionBundle: state.sessionBundle,
      usage: state.usage,
    });
    loadSavedAccounts();

    setStep('quiz');
    renderActiveAccountSummary();

    const isExistingDirect = Boolean(existing && els.chkSaveExistingDirect?.checked && autoStartOverride !== true);
    const isLoginOnly = els.selectQuizMode?.value === 'login_only' && autoStartOverride !== true;
    const shouldAutoStart = !isLoginOnly && !isExistingDirect && (autoStartOverride !== null ? autoStartOverride : els.chkAutoStart.checked);
    if (!shouldAutoStart) {
      els.quizReadyControls.classList.remove('hidden');
      if (isLoginOnly || isExistingDirect) {
        renderLoginSavedCard({ existingDirect: isExistingDirect });
      } else {
        els.quizSummaryCard.classList.add('hidden');
      }
      return;
    }

    els.quizReadyControls.classList.add('hidden');
    if (els.selectQuizMode.value === 'interactive') {
      await startInteractiveQuiz();
    } else {
      await startAutoQuizRun();
    }
  }

  function renderLoginSavedCard({ existingDirect = false } = {}) {
    const bundle = state.sessionBundle;
    const u = state.user || {};
    els.quizProgressPanel.classList.add('hidden');
    els.interactiveArena.classList.add('hidden');
    els.capturedListWrap.classList.add('hidden');
    els.quizSummaryCard.className = 'summary-card';
    els.quizSummaryCard.classList.remove('hidden');
    els.quizSummaryCard.innerHTML = `
      <h3>${existingDirect ? 'Existing Account — Session Saved Directly ✓' : 'Session Logged In &amp; Saved ✓'}</h3>
      <p style="margin:6px 0 10px;font-size:13px;">
        <strong>${esc(u.name || 'Candidate')}</strong> (${esc(state.maskedMobile || '••••••')}) session is saved safely in <strong>Logged-In &amp; Signed-Up Accounts</strong> &amp; Encrypted Vault (no quiz run, not deleted).
      </p>
      <div class="actions-row compact">
        ${bundle ? '<button type="button" class="btn btn-primary btn-xs" id="btn-saved-copy-cookie">Copy Cookie</button>' : ''}
        ${bundle ? '<button type="button" class="btn btn-secondary btn-xs" id="btn-saved-copy-token">Copy Bearer Token</button>' : ''}
        ${bundle ? '<button type="button" class="btn btn-secondary btn-xs" id="btn-saved-copy-ls">Copy ggq:v1:session</button>' : ''}
        ${bundle ? '<button type="button" class="btn btn-success btn-xs" id="btn-saved-open-g3q">Copy Script &amp; Open quiz.g3q.ai</button>' : ''}
        <button type="button" class="btn btn-ghost btn-xs" id="btn-saved-next-number">Login Another Number</button>
      </div>
    `;
    if (bundle) {
      document.getElementById('btn-saved-copy-cookie')?.addEventListener('click', (e) => {
        copyTextWithFeedback(bundle.cookieString, e.currentTarget, 'Cookie Copied ✓');
      });
      document.getElementById('btn-saved-copy-token')?.addEventListener('click', (e) => {
        copyTextWithFeedback(bundle.token, e.currentTarget, 'Token Copied ✓');
      });
      document.getElementById('btn-saved-copy-ls')?.addEventListener('click', (e) => {
        copyTextWithFeedback(bundle.localStorageSession, e.currentTarget, 'Session Copied ✓');
      });
      document.getElementById('btn-saved-open-g3q')?.addEventListener('click', async (e) => {
        await copyTextWithFeedback(bundle.consoleLoginScript, e.currentTarget, 'Script Copied & Opened ✓');
        window.open(bundle.targetUrl || 'https://quiz.g3q.ai/', '_blank', 'noopener,noreferrer');
      });
    }
    document.getElementById('btn-saved-next-number')?.addEventListener('click', resetToNewNumber);
  }

  function renderActiveAccountSummary() {
    const u = state.user || {};
    const usageMeta = getUsageBadgeMeta(state.usage);
    const hasAuth = Boolean(state.token || state.accountId);
    els.activeAccountSummary.innerHTML = `
      <div>
        <strong>${esc(u.name || 'Candidate')}</strong>
        <span class="pill pill-info">${esc(u.role || 'citizen')}</span>
        <span class="pill ${esc(usageMeta.pillClass)}" id="active-account-usage-pill">${esc(usageMeta.text)}</span>
        <div class="muted small">
          Mobile: ${esc(state.maskedMobile || u.maskedMobile || u.mobile || '••••••')}
          ${u.district ? ` • ${esc(u.district)}` : ''}
          ${u.taluka ? ` / ${esc(u.taluka)}` : ''}
          ${u.institute ? ` • ${esc(u.institute)}` : ''}
        </div>
      </div>
      <div class="actions-row compact" style="margin-top:0;">
        ${
          hasAuth
            ? '<button type="button" class="btn btn-secondary btn-xs" id="btn-open-cookie-header">Cookie / Open</button>'
            : ''
        }
        ${
          hasAuth
            ? `<button type="button" class="btn btn-danger btn-xs" id="btn-delete-account-header" ${usageMeta.limitReached ? 'disabled title="3/3 delete limit reached for this number"' : ''}>${usageMeta.limitReached ? '3/3 Limit Reached' : 'Fast Delete'}</button>`
            : ''
        }
        <button type="button" class="btn btn-ghost btn-xs" id="btn-switch-account">Switch Number</button>
      </div>
    `;
    const cookieBtn = document.getElementById('btn-open-cookie-header');
    if (cookieBtn) {
      cookieBtn.addEventListener('click', () =>
        openAccountCookieModal({
          id: state.accountId || u.id || '',
          token: state.token || '',
          name: u.name,
          role: u.role,
          maskedMobile: state.maskedMobile || u.maskedMobile || u.mobile,
          rawMobile: state.mobile || '',
          district: u.district,
          taluka: u.taluka,
          institute: u.institute,
          sessionBundle: state.sessionBundle,
          usage: state.usage,
        })
      );
    }
    const delBtn = document.getElementById('btn-delete-account-header');
    if (delBtn) {
      delBtn.addEventListener('click', () => handleDeleteAccountAction({ requestNewOtp: false, buttonEl: delBtn }));
    }
    document.getElementById('btn-switch-account').addEventListener('click', resetToNewNumber);
  }

  function renderAccountCookieModalContent(acc, sessionData = null) {
    const bundle = sessionData?.sessionBundle || acc.sessionBundle || null;
    const u = sessionData?.user || acc;
    const liveSess = sessionData?.currentSession || null;
    const usageObj = acc.usage || (acc.rawMobile === state.mobile ? state.usage : null);
    const usageMeta = usageObj ? getUsageBadgeMeta(usageObj) : null;
    const loc = [u.district, u.taluka, u.institute, u.grade ? `Std ${u.grade}` : ''].filter(Boolean).join(' • ');
    const liveBadge = sessionData?.accountDeleted
      ? '<span class="pill pill-err">Deleted on G3Q (Pruned)</span>'
      : liveSess
      ? `<span class="pill ${liveSess.status === 'submitted' ? 'pill-warn' : 'pill-ok'}">Quiz: ${esc(liveSess.status)}</span>`
      : sessionData
      ? '<span class="pill pill-ok">Quiz: Ready to Play</span>'
      : '<span class="pill">Checking live status...</span>';

    els.accountModalTitle.textContent = `Account & Cookie — ${u.name || 'Candidate'}`;
    els.accountModalBody.innerHTML = `
      <div class="summary-card" style="margin-top:0;margin-bottom:12px;">
        <div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin-bottom:6px;">
          <strong>${esc(u.name || 'Candidate')}</strong>
          <span class="pill pill-info">${esc(u.role || 'citizen')}</span>
          ${liveBadge}
          ${usageMeta ? `<span class="pill ${esc(usageMeta.pillClass)}">${esc(usageMeta.text)}</span>` : ''}
        </div>
        <div class="muted small">
          Mobile: ${esc(acc.maskedMobile || u.maskedMobile || u.mobile || '••••••')}
          ${u.id ? ` • ID: <code>${esc(u.id)}</code>` : ''}
          ${loc ? ` • ${esc(loc)}` : ''}
        </div>
      </div>

      ${
        bundle
          ? `
        <div class="form-stack">
          <div class="field">
            <label>Session Cookie (<code>token=...; auth_token=...</code>)</label>
            <textarea class="cookie-code-box" id="modal-cookie-text" rows="3" readonly>${esc(bundle.cookieString)}</textarea>
            <div class="actions-row compact">
              <button type="button" class="btn btn-primary btn-xs" id="btn-modal-copy-cookie">Copy Cookie</button>
              <button type="button" class="btn btn-secondary btn-xs" id="btn-modal-copy-token">Copy Bearer Token</button>
              <button type="button" class="btn btn-secondary btn-xs" id="btn-modal-copy-ls">Copy ggq:v1:session</button>
            </div>
          </div>

          <div class="field">
            <label>Open Account on <code>https://quiz.g3q.ai/</code></label>
            <p class="muted small">Click <strong>Copy Script &amp; Open G3Q</strong>, then on <code>quiz.g3q.ai</code> press <code>Ctrl+Shift+J</code> (Console), paste (<code>Ctrl+V</code>), and press Enter to open this exact account.</p>
            <textarea class="cookie-code-box" id="modal-script-text" rows="4" readonly>${esc(bundle.consoleLoginScript)}</textarea>
            <div class="actions-row compact">
              <button type="button" class="btn btn-success btn-xs" id="btn-modal-open-g3q">Copy Script &amp; Open quiz.g3q.ai</button>
              <button type="button" class="btn btn-secondary btn-xs" id="btn-modal-copy-bookmarklet">Copy Bookmarklet</button>
              <button type="button" class="btn btn-ghost btn-xs" id="btn-modal-refresh-live">Refresh Live G3Q Status</button>
              <button type="button" class="btn btn-danger btn-xs" id="btn-modal-fast-delete" ${usageMeta?.limitReached ? 'disabled' : ''}>${usageMeta?.limitReached ? '3/3 Limit Reached' : 'Fast Delete Account'}</button>
            </div>
          </div>
        </div>`
          : '<div class="muted">Loading account session cookie &amp; token...</div>'
      }
    `;

    if (!bundle) return;
    document.getElementById('btn-modal-copy-cookie').addEventListener('click', (e) => {
      copyTextWithFeedback(bundle.cookieString, e.currentTarget, 'Cookie Copied ✓');
    });
    document.getElementById('btn-modal-copy-token').addEventListener('click', (e) => {
      copyTextWithFeedback(bundle.token, e.currentTarget, 'Token Copied ✓');
    });
    document.getElementById('btn-modal-copy-ls').addEventListener('click', (e) => {
      copyTextWithFeedback(bundle.localStorageSession, e.currentTarget, 'Session Copied ✓');
    });
    document.getElementById('btn-modal-copy-bookmarklet').addEventListener('click', (e) => {
      copyTextWithFeedback(bundle.bookmarkletHref, e.currentTarget, 'Bookmarklet Copied ✓');
    });
    document.getElementById('btn-modal-open-g3q').addEventListener('click', async (e) => {
      await copyTextWithFeedback(bundle.consoleLoginScript, e.currentTarget, 'Script Copied & Opened ✓');
      window.open(bundle.targetUrl || 'https://quiz.g3q.ai/', '_blank', 'noopener,noreferrer');
    });
    document.getElementById('btn-modal-refresh-live').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'Checking...';
      try {
        const liveRes = await apiJson('/api/accounts/session', {
          method: 'POST',
          body: JSON.stringify({
            token: acc.token || undefined,
            accountId: acc.id || undefined,
            inspectLive: true,
            language: els.selectLanguage.value,
          }),
        });
        renderAccountCookieModalContent(acc, liveRes);
      } catch (err) {
        showAlert(err.message, 'error');
        btn.disabled = false;
        btn.textContent = 'Refresh Live G3Q Status';
      }
    });
    document.getElementById('btn-modal-fast-delete').addEventListener('click', async (e) => {
      const ok = await fastDeleteAccountFromList(acc, e.currentTarget);
      if (ok) els.accountModal.classList.add('hidden');
    });
  }

  async function openAccountCookieModal(acc) {
    els.accountModal.classList.remove('hidden');
    renderAccountCookieModalContent(acc, null);
    try {
      const res = await apiJson('/api/accounts/session', {
        method: 'POST',
        body: JSON.stringify({
          token: acc.token || undefined,
          accountId: acc.id || undefined,
          inspectLive: true,
          language: els.selectLanguage.value,
        }),
      });
      if (res.accountDeleted) {
        removeSessionAccount({ token: acc.token, id: acc.id });
        if (state.token && ((acc.token && state.token === acc.token) || (acc.id && String(state.accountId) === String(acc.id)))) {
          state.token = '';
          state.accountId = '';
          state.user = null;
          state.sessionBundle = null;
          renderActiveAccountSummary();
        }
        renderAccountCookieModalContent(acc, res);
        showAlert(`${acc.name || 'Account'} was already deleted on G3Q — removed from Saved Accounts.`, 'info');
        await refreshDashboardData();
        return;
      }
      if (res.sessionBundle) {
        acc.sessionBundle = res.sessionBundle;
        upsertSessionAccount({
          token: res.sessionBundle.token,
          accountId: acc.id,
          user: res.user || acc,
          mobile: acc.rawMobile || '',
          maskedMobile: acc.maskedMobile || '',
          sessionBundle: res.sessionBundle,
          usage: acc.usage || null,
        });
        if (state.token && state.token === res.sessionBundle.token) {
          state.sessionBundle = res.sessionBundle;
        }
      }
      renderAccountCookieModalContent(acc, res);
    } catch (err) {
      if (!acc.sessionBundle) {
        els.accountModalBody.innerHTML = `<div class="alert alert-error">${esc(err.message)}</div>`;
      }
    }
  }

  async function fastDeleteAccountFromList(acc, buttonEl = null) {
    const origText = buttonEl ? buttonEl.textContent : '';
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = 'Deleting...';
    }
    try {
      const res = await apiJson('/api/auth/delete-account', {
        method: 'POST',
        body: JSON.stringify({
          token: acc.token || undefined,
          accountId: acc.id || undefined,
          mobile: acc.rawMobile || (acc.maskedMobile === state.maskedMobile ? state.mobile : '') || undefined,
          consentAccepted: true,
          verifyFirst: false,
          requestNewOtp: false,
        }),
      });
      removeSessionAccount({ token: acc.token, id: acc.id });
      const wasActive = Boolean(
        (state.token && acc.token && state.token === acc.token) ||
          (state.accountId && acc.id && String(state.accountId) === String(acc.id))
      );
      if (wasActive) {
        state.token = '';
        state.accountId = '';
        state.user = null;
        state.sessionBundle = null;
        if (res.usage) applyUsageUi(res.usage);
        renderActiveAccountSummary();
      } else if (res.usage && acc.rawMobile && acc.rawMobile === state.mobile) {
        applyUsageUi(res.usage);
      }
      const speedNote = res.durationMs != null ? ` in ${res.durationMs}ms` : '';
      const countNote = res.usage?.tracked ? ` (${res.usage.deleteCount}/${res.usage.maxDeletes} deletes used)` : '';
      showAlert(
        res.alreadyGone || res.removedStale
          ? `Account was already deleted on G3Q — removed stale entry cleanly${speedNote}!`
          : `Account deleted cleanly${speedNote}${countNote}!`,
        'success'
      );
      await refreshDashboardData();
      return true;
    } catch (err) {
      if (err.data?.usage && state.mobile && acc.rawMobile === state.mobile) {
        applyUsageUi(err.data.usage);
      }
      showAlert(err.message, 'error');
      if (buttonEl) {
        buttonEl.disabled = Boolean(err.data?.limitReached);
        buttonEl.textContent = err.data?.limitReached ? '3/3 Max' : origText;
      }
      return false;
    }
  }

  async function handleDeleteAccountAction({ requestNewOtp = false, buttonEl = null } = {}) {
    if (!state.token && !state.accountId) {
      showAlert('No active G3Q account session to delete.', 'error');
      return;
    }
    const origText = buttonEl ? buttonEl.textContent : '';
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = requestNewOtp ? 'Deleting & Sending OTP...' : 'Fast Deleting...';
    }
    try {
      const targetToken = state.token;
      const targetId = state.accountId || state.user?.id;
      const res = await apiJson('/api/auth/delete-account', {
        method: 'POST',
        body: JSON.stringify({
          token: targetToken || undefined,
          accountId: state.accountId || undefined,
          mobile: state.mobile || undefined,
          consentAccepted: true,
          verifyFirst: false,
          requestNewOtp: Boolean(requestNewOtp),
        }),
      });
      if (res.usage) applyUsageUi(res.usage);
      removeSessionAccount({ token: targetToken, id: targetId });
      state.token = '';
      state.accountId = '';
      state.user = null;
      state.sessionBundle = null;
      await refreshDashboardData();

      if (requestNewOtp && res.otpResult?.otpToken) {
        state.otpToken = res.otpResult.otpToken;
        state.otpCase = res.otpResult.case || 'signup';
        state.device = res.otpResult.device || null;
        state.maskedMobile = res.otpResult.maskedMobile || state.maskedMobile;
        state.triedWebhookOtps.clear();
        state.otpRequestedAt = Date.now() - 3000;
        els.otpMobilePill.textContent = `Mobile: ${state.maskedMobile}`;
        els.otpCasePill.textContent = 'Deleted → Fresh Sign Up OTP';
        els.otpCasePill.className = 'pill pill-warn';
        applyUsageUi(state.usage);
        startResendTimer(res.otpResult.resendSeconds || 30);
        setStep('otp');
        const usedStr = res.usage?.tracked ? `${res.usage.deleteCount}/${res.usage.maxDeletes} deletes used` : 'account deleted';
        const speedNote = res.durationMs != null ? ` in ${res.durationMs}ms` : '';
        const fpInfo = res.otpResult.device?.fingerprint ? ` • New FP: ${res.otpResult.device.fingerprint.slice(0, 8)}...` : '';
        showAlert(`Account deleted cleanly${speedNote} (${usedStr})! Fresh OTP sent for replay.${fpInfo}`, 'success');
        els.inputOtp.value = '';
        els.inputOtp.focus();
        checkRecentWebhookOtps({ autoSubmit: Boolean(els.chkAutoVerifyWebhook?.checked) });
        return;
      }

      if (requestNewOtp && res.otpError && els.chkAutoReplay3x?.checked && /^\d{10}$/.test(String(state.mobile || '').replace(/\D/g, '')) && (Boolean(res.deleted) || !res.usage?.limitReached)) {
        showAlert(`Account deleted! Retrying fresh OTP (${res.otpError})...`, 'info');
        try {
          await requestOtpWithCooldownRetry(state.mobile, 'Auto 3x replay: ');
          return;
        } catch (retryErr) {
          showAlert(retryErr.message, 'error');
        }
      }

      renderActiveAccountSummary();
      const usageMeta = getUsageBadgeMeta(state.usage);
      const canReplaySame = /^\d{10}$/.test(String(state.mobile || '').replace(/\D/g, '')) && !usageMeta.limitReached;
      const speedBadge = res.durationMs != null ? `<span class="pill pill-ok">Deleted in ${esc(res.durationMs)}ms</span>` : '';
      els.quizReadyControls.classList.add('hidden');
      els.quizSummaryCard.className = 'summary-card';
      els.quizSummaryCard.classList.remove('hidden');
      els.quizSummaryCard.innerHTML = `
        <h3>G3Q Account Deleted Cleanly ✓</h3>
        <p style="margin:6px 0 10px;font-size:13px;">
          ${esc(res.message || 'Account deleted on G3Q.')} •
          ${speedBadge}
          <span class="pill ${esc(usageMeta.pillClass)}">${esc(usageMeta.text)}</span>
        </p>
        ${res.otpError ? `<div class="alert alert-info" style="margin-bottom:10px;">${esc(res.otpError)}</div>` : ''}
        <div class="actions-row">
          ${canReplaySame ? '<button type="button" class="btn btn-primary btn-xs" id="btn-deleted-send-otp">Send Fresh OTP on Same Number (Play Again)</button>' : ''}
          <button type="button" class="btn btn-secondary btn-xs" id="btn-deleted-another-num">Enter Another Mobile Number</button>
        </div>
      `;
      const replayBtn = document.getElementById('btn-deleted-send-otp');
      if (replayBtn) {
        replayBtn.addEventListener('click', async () => {
          replayBtn.disabled = true;
          replayBtn.textContent = 'Sending Fresh OTP...';
          try {
            await requestOtpForSameNumber(state.mobile, 'Ready for next cycle: ');
          } catch (err) {
            showAlert(err.message, 'error');
            replayBtn.disabled = false;
            replayBtn.textContent = 'Send Fresh OTP on Same Number (Play Again)';
          }
        });
      }
      document.getElementById('btn-deleted-another-num').addEventListener('click', resetToNewNumber);
      showAlert(`${res.message || 'G3Q account deleted cleanly.'}${res.durationMs != null ? ` (${res.durationMs}ms)` : ''}`, 'success');
    } catch (err) {
      if (err.data?.usage) {
        applyUsageUi(err.data.usage);
        renderActiveAccountSummary();
      }
      showAlert(err.message, 'error');
      if (buttonEl) {
        buttonEl.disabled = Boolean(err.data?.limitReached);
        buttonEl.textContent = err.data?.limitReached ? '3/3 Limit Reached' : origText;
      }
    }
  }

  function renderCapturedList() {
    els.capturedListWrap.classList.remove('hidden');
    els.capturedQuestionsList.innerHTML = state.capturedQuestions
      .map((q, idx) => renderQuestionSummaryItem(q, idx + 1))
      .join('');
  }

  function updateProgressUi(doneCount, totalCount, statusMsg) {
    const total = Math.max(1, Number(totalCount) || 15);
    const pct = Math.min(100, Math.round((doneCount / total) * 100));
    els.quizProgressCount.textContent = `${doneCount} / ${total}`;
    els.quizProgressBar.style.width = `${pct}%`;
    if (statusMsg) els.quizStatusText.textContent = statusMsg;
  }

  async function startAutoQuizRun() {
    closeLiveStreams();
    state.capturedQuestions = [];
    els.quizReadyControls.classList.add('hidden');
    els.interactiveArena.classList.add('hidden');
    els.quizSummaryCard.classList.add('hidden');
    els.quizProgressPanel.classList.remove('hidden');
    els.autoRunActions.classList.remove('hidden');
    els.btnCancelRun.disabled = false;
    els.capturedListWrap.classList.remove('hidden');
    els.capturedQuestionsList.innerHTML = '';
    els.quizTitleDisplay.textContent = 'Starting Quiz...';
    updateProgressUi(0, 15, 'Creating quiz session on G3Q...');

    try {
      const res = await apiJson('/api/quiz/auto-run', {
        method: 'POST',
        body: JSON.stringify({
          token: state.token || undefined,
          accountId: state.accountId || undefined,
          user: state.user,
          mobile: state.mobile || state.maskedMobile,
          language: els.selectLanguage.value,
          pacingMode: els.selectPacing.value,
          autoDeleteAfter: Boolean(els.chkAutoDelete?.checked),
        }),
      });
      state.activeRunId = res.runId;
      subscribeToRunEvents(res.runId);
    } catch (err) {
      showAlert(`Could not start quiz: ${err.message}`, 'error');
      els.quizReadyControls.classList.remove('hidden');
    }
  }

  function subscribeToRunEvents(runId) {
    const es = new EventSource(`/api/quiz/run-events?runId=${encodeURIComponent(runId)}`);
    state.eventSource = es;

    es.onmessage = (msg) => {
      let ev;
      try {
        ev = JSON.parse(msg.data);
      } catch {
        return;
      }
      handleRunEvent(ev);
    };

    es.onerror = () => {
      if (state.eventSource) {
        state.eventSource.close();
        state.eventSource = null;
      }
      if (!state.pollTimerId && state.activeRunId === runId) {
        state.pollTimerId = setInterval(() => pollRunStatus(runId), 1000);
      }
    };
  }

  async function pollRunStatus(runId) {
    try {
      const data = await fetch(`/api/quiz/run-status?runId=${encodeURIComponent(runId)}`).then((r) => r.json());
      if (!data.success) return;
      state.capturedQuestions = data.capturedQuestions || [];
      state.questionCount = data.questionCount || 15;
      if (data.quizTitle) els.quizTitleDisplay.textContent = data.quizTitle;
      updateProgressUi(
        state.capturedQuestions.length,
        state.questionCount,
        data.status === 'running' ? 'Capturing questions...' : data.status
      );
      renderCapturedList();
      if (data.status !== 'running') {
        clearInterval(state.pollTimerId);
        state.pollTimerId = null;
        if (data.result) handleRunEvent(data.result);
        else if (data.error) handleRunEvent({ type: 'error', message: data.error });
      }
    } catch {
      // Keep polling briefly
    }
  }

  function handleRunEvent(ev) {
    if (ev.type === 'status') {
      els.quizStatusText.textContent = ev.message || 'Running...';
    } else if (ev.type === 'session_started') {
      state.questionCount = ev.questionCount || 15;
      els.quizTitleDisplay.textContent = ev.quizTitle || 'G3Q Quiz';
      els.savedFileIndicator.textContent = `Saving to ${ev.jsonPath ? ev.jsonPath.split(/[\\/]/).pop() : 'file'}`;
      const fpNote = ev.fingerprint ? ` • FP: ${ev.fingerprint.slice(0, 8)}...` : '';
      const pxNote = ev.proxyUsed ? ` • Via: ${ev.proxyUsed}` : '';
      updateProgressUi(state.capturedQuestions.length, state.questionCount, `Session opened${fpNote}${pxNote}`);
    } else if (ev.type === 'question_asked') {
      updateProgressUi(
        state.capturedQuestions.length,
        ev.total || state.questionCount,
        `Question ${ev.order}/${ev.total}: Asked — saving answer & explanation...`
      );
    } else if (ev.type === 'question_saved') {
      const idx = state.capturedQuestions.findIndex((q) => String(q.id) === String(ev.entry.id));
      if (idx >= 0) state.capturedQuestions[idx] = ev.entry;
      else state.capturedQuestions.push(ev.entry);
      const pxNote = ev.proxyUsed ? ` • Via: ${ev.proxyUsed}` : '';
      updateProgressUi(
        state.capturedQuestions.length,
        ev.total || state.questionCount,
        `Saved Q${ev.order}/${ev.total} to file ✓ (Bank: ${ev.totalUniqueQuestions ?? '?'} unique)${pxNote}`
      );
      renderCapturedList();
      if (ev.totalUniqueQuestions != null) {
        els.statQuestions.textContent = String(ev.totalUniqueQuestions);
        els.tabCountQuestions.textContent = String(ev.totalUniqueQuestions);
      }
    } else if (ev.type === 'waiting_submit') {
      els.quizStatusText.textContent = ev.message || 'Waiting before final submit...';
    } else if (ev.type === 'account_deleted') {
      if (ev.usage) applyUsageUi(ev.usage);
      removeSessionAccount({ token: state.token, id: state.accountId || state.user?.id });
      state.token = '';
      state.accountId = '';
      state.user = null;
      state.sessionBundle = null;
      els.quizStatusText.textContent = ev.message || 'G3Q account deleted cleanly.';
      renderActiveAccountSummary();
      loadSavedAccounts();
    } else if (ev.type === 'delete_skipped_limit' || ev.type === 'delete_failed') {
      if (ev.usage) applyUsageUi(ev.usage);
      els.quizStatusText.textContent = ev.message || 'Account delete skipped/failed; questions saved.';
      renderActiveAccountSummary();
    } else if (ev.type === 'completed') {
      closeLiveStreams();
      els.autoRunActions.classList.add('hidden');
      if (ev.usage) applyUsageUi(ev.usage);
      state.autoLoopCompletedPlays += 1;
      const rec = ev.sessionRecord || {};
      updateProgressUi(
        rec.questions?.length || state.capturedQuestions.length,
        rec.questionCount || state.questionCount,
        ev.accountDeleted
          ? 'All asked questions saved & G3Q account deleted cleanly!'
          : 'All asked questions captured & saved cleanly!'
      );
      showCompletionSummary(rec, ev);
      refreshDashboardData();
      const loopUsageMeta = getUsageBadgeMeta(ev.usage || state.usage);
      const canAutoLoop =
        Boolean(els.chkAutoReplay3x?.checked) &&
        Boolean(ev.accountDeleted) &&
        state.autoLoopCompletedPlays < 3 &&
        /^\d{10}$/.test(String(state.mobile || '').replace(/\D/g, ''));
      if (canAutoLoop) {
        const nextNum = state.autoLoopCompletedPlays + 1;
        showAlert(`Cycle ${state.autoLoopCompletedPlays}/3 saved & deleted! Starting cycle ${nextNum}/3 (requesting fresh OTP)...`, 'info');
        if (state.autoReplayTimerId) clearTimeout(state.autoReplayTimerId);
        state.autoReplayTimerId = setTimeout(async () => {
          state.autoReplayTimerId = null;
          if (!els.chkAutoReplay3x?.checked || !state.mobile) return;
          try {
            await requestOtpWithCooldownRetry(state.mobile, `Auto Cycle ${nextNum}/3: `);
          } catch (err) {
            showAlert(`Cycle ${nextNum}/3 OTP error: ${err.message}`, 'error');
          }
        }, 1200);
      } else if (els.chkAutoReplay3x?.checked && (state.autoLoopCompletedPlays >= 3 || loopUsageMeta.limitReached)) {
        showAlert(`Auto 3x Cycle Loop complete (${state.autoLoopCompletedPlays} quiz play(s), ${loopUsageMeta.text})!`, 'success');
      }
    } else if (ev.type === 'already_played') {
      closeLiveStreams();
      els.autoRunActions.classList.add('hidden');
      els.quizProgressPanel.classList.add('hidden');
      if (ev.usage) applyUsageUi(ev.usage);
      renderActiveAccountSummary();
      const usageMeta = getUsageBadgeMeta(state.usage);
      const hasRawMobile = /^\d{10}$/.test(String(state.mobile || '').replace(/\D/g, ''));
      els.quizSummaryCard.className = 'summary-card is-warn';
      els.quizSummaryCard.classList.remove('hidden');
      els.quizSummaryCard.innerHTML = `
        <h3>Already Participated This Week</h3>
        <p class="muted" style="margin:6px 0 8px;">${esc(ev.message)}</p>
        <div class="meta-pills" style="margin-bottom:10px;">
          <span class="pill ${esc(usageMeta.pillClass)}">${esc(usageMeta.text)}</span>
        </div>
        <div class="actions-row">
          ${
            hasRawMobile
              ? `<button type="button" class="btn btn-danger btn-xs" id="btn-already-delete-replay" ${usageMeta.limitReached ? 'disabled' : ''}>${usageMeta.limitReached ? '3/3 Delete Limit Reached' : 'Delete Account & Send New OTP (Play Again)'}</button>`
              : ''
          }
          <button type="button" class="btn btn-secondary btn-xs" id="btn-already-delete-only" ${usageMeta.limitReached ? 'disabled' : ''}>${usageMeta.limitReached ? '3/3 Limit Reached' : 'Delete G3Q Account Only'}</button>
          <button type="button" class="btn btn-primary btn-xs" id="btn-retry-another-num">Enter Another Mobile Number</button>
        </div>
      `;
      const replayBtn = document.getElementById('btn-already-delete-replay');
      if (replayBtn) {
        replayBtn.addEventListener('click', () => handleDeleteAccountAction({ requestNewOtp: true, buttonEl: replayBtn }));
      }
      const delOnlyBtn = document.getElementById('btn-already-delete-only');
      if (delOnlyBtn) {
        delOnlyBtn.addEventListener('click', () => handleDeleteAccountAction({ requestNewOtp: false, buttonEl: delOnlyBtn }));
      }
      document.getElementById('btn-retry-another-num').addEventListener('click', resetToNewNumber);
      if (els.chkAutoReplay3x?.checked && hasRawMobile && !usageMeta.limitReached) {
        showAlert('Account already played — auto-deleting existing account & sending fresh OTP...', 'info');
        if (state.autoReplayTimerId) clearTimeout(state.autoReplayTimerId);
        state.autoReplayTimerId = setTimeout(() => {
          state.autoReplayTimerId = null;
          if (els.chkAutoReplay3x?.checked) {
            handleDeleteAccountAction({ requestNewOtp: true, buttonEl: replayBtn });
          }
        }, 600);
      }
    } else if (ev.type === 'error') {
      closeLiveStreams();
      els.autoRunActions.classList.add('hidden');
      showAlert(ev.message || 'Quiz run stopped.', 'error');
      refreshDashboardData();
    }
  }

  function showCompletionSummary(rec, pathsInfo = {}) {
    const fileName = pathsInfo.jsonPath ? pathsInfo.jsonPath.split(/[\\/]/).pop() : '';
    const txtName = pathsInfo.txtPath ? pathsInfo.txtPath.split(/[\\/]/).pop() : '';
    const usageMeta = getUsageBadgeMeta(pathsInfo.usage || state.usage);
    const hasRawMobile = /^\d{10}$/.test(String(state.mobile || '').replace(/\D/g, ''));
    const canReplay = hasRawMobile && !usageMeta.limitReached;
    const isDeleted = Boolean(pathsInfo.accountDeleted);

    let deleteNoticeHtml = '';
    if (isDeleted) {
      deleteNoticeHtml = `<div class="alert alert-success" style="margin-bottom:10px;">Account deleted cleanly on G3Q after saving questions (${esc(usageMeta.text)}).</div>`;
    } else if (pathsInfo.deleteResult?.skippedLimit) {
      deleteNoticeHtml = `<div class="alert alert-info" style="margin-bottom:10px;">${esc(pathsInfo.deleteResult.message)}</div>`;
    } else if (pathsInfo.deleteResult?.error) {
      deleteNoticeHtml = `<div class="alert alert-error" style="margin-bottom:10px;">${esc(pathsInfo.deleteResult.error)}</div>`;
    }

    els.quizSummaryCard.className = 'summary-card';
    els.quizSummaryCard.classList.remove('hidden');
    els.quizSummaryCard.innerHTML = `
      <h3>Quiz Finished &amp; All Questions Saved ✓</h3>
      <p style="margin:6px 0 8px;font-size:13px;">
        Captured <strong>${esc(rec.questions?.length ?? state.capturedQuestions.length)}</strong> questions •
        Score: <strong>${esc(rec.correctCount ?? 0)}/${esc(rec.questionCount ?? 15)}</strong> (${esc(rec.percentage ?? 0)}%) •
        Certificate: <code>${esc(rec.certificateId || 'N/A')}</code>
      </p>
      <div class="meta-pills" style="margin-bottom:10px;">
        <span class="pill ${esc(usageMeta.pillClass)}">${esc(usageMeta.text)}</span>
      </div>
      ${deleteNoticeHtml}
      ${rec.submitWarning ? `<div class="alert alert-info" style="margin-bottom:10px;">${esc(rec.submitWarning)}</div>` : ''}
      <div class="muted small" style="margin-bottom:10px;">
        <div><strong>Session JSON:</strong> <code>${esc(pathsInfo.jsonPath || fileName)}</code></div>
        <div><strong>Session TXT:</strong> <code>${esc(pathsInfo.txtPath || txtName)}</code></div>
        <div><strong>Master Bank:</strong> <code>${esc(pathsInfo.bankPath || 'data/questions_bank.json')}</code></div>
      </div>
      <div class="actions-row">
        ${fileName ? `<a class="btn btn-secondary btn-xs" href="/api/sessions/file?name=${encodeURIComponent(fileName)}&format=json&download=1">Download Session JSON</a>` : ''}
        ${fileName ? `<a class="btn btn-secondary btn-xs" href="/api/sessions/file?name=${encodeURIComponent(fileName)}&format=txt&download=1">Download Session TXT</a>` : ''}
        ${
          isDeleted
            ? (canReplay
                ? '<button type="button" class="btn btn-primary btn-xs" id="btn-summary-replay-otp">Send Fresh OTP on Same Number (Play Again)</button>'
                : '')
            : `${
                hasRawMobile
                  ? `<button type="button" class="btn btn-danger btn-xs" id="btn-summary-delete-replay" ${usageMeta.limitReached ? 'disabled' : ''}>${usageMeta.limitReached ? '3/3 Delete Limit Reached' : 'Delete Account & Send New OTP (Play Again)'}</button>`
                  : ''
              }
              <button type="button" class="btn btn-secondary btn-xs" id="btn-summary-delete-only" ${usageMeta.limitReached ? 'disabled' : ''}>${usageMeta.limitReached ? '3/3 Limit Reached' : 'Delete G3Q Account'}</button>`
        }
        <button type="button" class="btn btn-primary btn-xs" id="btn-run-another-number">Enter Another Mobile Number</button>
      </div>
    `;
    const sumReplayOtpBtn = document.getElementById('btn-summary-replay-otp');
    if (sumReplayOtpBtn) {
      sumReplayOtpBtn.addEventListener('click', async () => {
        sumReplayOtpBtn.disabled = true;
        sumReplayOtpBtn.textContent = 'Sending Fresh OTP...';
        try {
          await requestOtpForSameNumber(state.mobile, 'Ready for next cycle: ');
        } catch (err) {
          showAlert(err.message, 'error');
          sumReplayOtpBtn.disabled = false;
          sumReplayOtpBtn.textContent = 'Send Fresh OTP on Same Number (Play Again)';
        }
      });
    }
    const sumDelReplayBtn = document.getElementById('btn-summary-delete-replay');
    if (sumDelReplayBtn) {
      sumDelReplayBtn.addEventListener('click', () => handleDeleteAccountAction({ requestNewOtp: true, buttonEl: sumDelReplayBtn }));
    }
    const sumDelOnlyBtn = document.getElementById('btn-summary-delete-only');
    if (sumDelOnlyBtn) {
      sumDelOnlyBtn.addEventListener('click', () => handleDeleteAccountAction({ requestNewOtp: false, buttonEl: sumDelOnlyBtn }));
    }
    document.getElementById('btn-run-another-number').addEventListener('click', resetToNewNumber);
  }

  els.btnCancelRun.addEventListener('click', async () => {
    if (!state.activeRunId) return;
    els.btnCancelRun.disabled = true;
    await fetch('/api/quiz/run-cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: state.activeRunId }),
    }).catch(() => {});
  });

  // --- INTERACTIVE MODE ---
  async function startInteractiveQuiz() {
    closeLiveStreams();
    state.capturedQuestions = [];
    els.quizReadyControls.classList.add('hidden');
    els.quizSummaryCard.classList.add('hidden');
    els.quizProgressPanel.classList.remove('hidden');
    els.autoRunActions.classList.add('hidden');
    els.interactiveArena.classList.remove('hidden');
    els.interactiveArena.innerHTML = '<div class="muted">Starting interactive quiz session...</div>';

    try {
      const res = await apiJson('/api/quiz/interactive/start', {
        method: 'POST',
        body: JSON.stringify({
          token: state.token || undefined,
          accountId: state.accountId || undefined,
          user: state.user,
          mobile: state.mobile || state.maskedMobile,
          language: els.selectLanguage.value,
        }),
      });

      if (res.alreadyPlayed) {
        handleRunEvent({
          type: 'already_played',
          message: res.message,
          session: res.session,
          usage: res.usage || state.usage,
        });
        return;
      }

      if (res.done) {
        handleRunEvent({
          type: 'completed',
          sessionRecord: res.sessionRecord,
          jsonPath: res.jsonPath,
          txtPath: res.txtPath,
          bankPath: res.bankPath,
          usage: res.usage || state.usage,
        });
        return;
      }

      state.interactiveId = res.interactiveId;
      state.questionCount = res.questionCount || 15;
      state.capturedQuestions = res.capturedQuestions || [];
      els.quizTitleDisplay.textContent = res.quizTitle || 'Interactive Quiz';
      els.savedFileIndicator.textContent = `Saving to ${res.jsonPath ? res.jsonPath.split(/[\\/]/).pop() : 'file'}`;
      renderCapturedList();
      renderInteractiveQuestion(res.currentQuestion, res.suggestedAnswer);
    } catch (err) {
      showAlert(`Failed to start interactive quiz: ${err.message}`, 'error');
      els.interactiveArena.classList.add('hidden');
      els.quizReadyControls.classList.remove('hidden');
    }
  }

  function renderInteractiveQuestion(q, suggestedAnswer = null) {
    state.interactiveQuestion = q;
    state.interactiveShownAt = Date.now();
    if (!q) return;

    const answeredCount = state.capturedQuestions.filter((x) => x.selectedAnswer != null).length;
    updateProgressUi(answeredCount, state.questionCount, `Question ${q.order || answeredCount + 1} of ${state.questionCount} — waiting for your answer`);

    const qType = String(q.type || '').toLowerCase();
    const optionsEntries = Array.isArray(q.options)
      ? q.options.map((o, i) => [o.id || String.fromCharCode(97 + i), o.label || o])
      : Object.entries(q.options || {});
    const targetEntries = Array.isArray(q.targets)
      ? q.targets.map((o, i) => [o.id || `L${i + 1}`, o.label || o])
      : Object.entries(q.targets || {});

    els.interactiveArena.innerHTML = '';
    const head = document.createElement('div');
    head.className = 'q-item-head';
    head.innerHTML = `
      <div>
        <strong>Question ${esc(q.order || answeredCount + 1)} / ${esc(state.questionCount)}</strong>
        <span class="pill">${esc(qType)}</span>
      </div>
      ${suggestedAnswer ? '<span class="pill pill-ok">Known from Saved Bank</span>' : ''}
    `;
    els.interactiveArena.appendChild(head);

    const promptEl = document.createElement('div');
    promptEl.className = 'q-prompt';
    promptEl.textContent = q.question || q.prompt || '';
    els.interactiveArena.appendChild(promptEl);

    const bodyWrap = document.createElement('div');
    bodyWrap.className = 'option-list';

    if (qType === 'single_choice' || qType === 'true_false' || qType === 'image_choice') {
      const defaultId = Array.isArray(suggestedAnswer) ? suggestedAnswer[0] : optionsEntries[0]?.[0] || 'a';
      state.interactiveAnswerDraft = [String(defaultId)];

      optionsEntries.forEach(([id, label]) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `option-btn ${String(state.interactiveAnswerDraft[0]) === String(id) ? 'selected' : ''}`;
        btn.innerHTML = `<span class="pill">${esc(id)}</span> <span>${esc(label)}</span>`;
        btn.addEventListener('click', () => {
          state.interactiveAnswerDraft = [String(id)];
          bodyWrap.querySelectorAll('.option-btn').forEach((b) => b.classList.remove('selected'));
          btn.classList.add('selected');
        });
        bodyWrap.appendChild(btn);
      });
    } else if (qType === 'drag_drop') {
      let seq = Array.isArray(suggestedAnswer) && suggestedAnswer.length === optionsEntries.length
        ? [...suggestedAnswer]
        : optionsEntries.map(([id]) => String(id));
      state.interactiveAnswerDraft = seq;
      const byId = new Map(optionsEntries.map(([id, lbl]) => [String(id), lbl]));

      const renderDragRows = () => {
        bodyWrap.innerHTML = '';
        seq.forEach((id, idx) => {
          const row = document.createElement('div');
          row.className = 'drag-row';
          row.innerHTML = `<div><strong>#${idx + 1}</strong> [${esc(id)}] ${esc(byId.get(id) || '')}</div>`;
          const btns = document.createElement('div');
          btns.style.display = 'flex';
          btns.style.gap = '4px';

          const up = document.createElement('button');
          up.type = 'button';
          up.className = 'btn btn-secondary btn-xs';
          up.textContent = '↑';
          up.disabled = idx === 0;
          up.addEventListener('click', () => {
            [seq[idx - 1], seq[idx]] = [seq[idx], seq[idx - 1]];
            state.interactiveAnswerDraft = [...seq];
            renderDragRows();
          });

          const down = document.createElement('button');
          down.type = 'button';
          down.className = 'btn btn-secondary btn-xs';
          down.textContent = '↓';
          down.disabled = idx === seq.length - 1;
          down.addEventListener('click', () => {
            [seq[idx], seq[idx + 1]] = [seq[idx + 1], seq[idx]];
            state.interactiveAnswerDraft = [...seq];
            renderDragRows();
          });

          btns.appendChild(up);
          btns.appendChild(down);
          row.appendChild(btns);
          bodyWrap.appendChild(row);
        });
      };
      renderDragRows();
    } else if (qType === 'drag_into_blanks') {
      const blanks = Array.from(new Set(((q.question || '').match(/\{\{([A-Za-z0-9_]+)\}\}/g) || []).map((m) => m.replace(/[\{\}]/g, ''))));
      const blankIds = blanks.length > 0 ? blanks : ['B1'];
      const draft = {};
      blankIds.forEach((bId, idx) => {
        draft[bId] = suggestedAnswer?.[bId] || optionsEntries[idx % Math.max(1, optionsEntries.length)]?.[0] || '';
      });
      state.interactiveAnswerDraft = draft;

      blankIds.forEach((bId) => {
        const row = document.createElement('div');
        row.className = 'field';
        const lbl = document.createElement('label');
        lbl.textContent = `Blank {{${bId}}}`;
        const sel = document.createElement('select');
        sel.innerHTML = optionsEntries
          .map(([wId, text]) => `<option value="${esc(wId)}" ${String(draft[bId]) === String(wId) ? 'selected' : ''}>[${esc(wId)}] ${esc(text)}</option>`)
          .join('');
        sel.addEventListener('change', () => {
          draft[bId] = sel.value;
        });
        row.appendChild(lbl);
        row.appendChild(sel);
        bodyWrap.appendChild(row);
      });
    } else if (qType === 'match_following') {
      const draft = {};
      targetEntries.forEach(([lId], idx) => {
        draft[lId] = suggestedAnswer?.[lId] || optionsEntries[idx % Math.max(1, optionsEntries.length)]?.[0] || '';
      });
      state.interactiveAnswerDraft = draft;

      targetEntries.forEach(([lId, lText]) => {
        const row = document.createElement('div');
        row.className = 'field';
        const lbl = document.createElement('label');
        lbl.textContent = `[${lId}] ${lText}`;
        const sel = document.createElement('select');
        sel.innerHTML = optionsEntries
          .map(([rId, rText]) => `<option value="${esc(rId)}" ${String(draft[lId]) === String(rId) ? 'selected' : ''}>[${esc(rId)}] ${esc(rText)}</option>`)
          .join('');
        sel.addEventListener('change', () => {
          draft[lId] = sel.value;
        });
        row.appendChild(lbl);
        row.appendChild(sel);
        bodyWrap.appendChild(row);
      });
    }

    els.interactiveArena.appendChild(bodyWrap);

    const actions = document.createElement('div');
    actions.className = 'actions-row';

    const submitBtn = document.createElement('button');
    submitBtn.type = 'button';
    submitBtn.className = 'btn btn-primary';
    submitBtn.textContent = 'Submit Answer & Save Question';
    submitBtn.addEventListener('click', async () => {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Saving...';
      try {
        const timeSpentMs = Math.max(500, Date.now() - state.interactiveShownAt);
        const res = await apiJson('/api/quiz/interactive/answer', {
          method: 'POST',
          body: JSON.stringify({
            interactiveId: state.interactiveId,
            questionId: q.id,
            selectedAnswer: state.interactiveAnswerDraft,
            timeSpentMs,
            pacingMode: els.selectPacing.value,
          }),
        });
        state.capturedQuestions = res.capturedQuestions || state.capturedQuestions;
        renderCapturedList();
        if (res.done) {
          els.interactiveArena.classList.add('hidden');
          handleRunEvent({
            type: 'completed',
            sessionRecord: res.sessionRecord,
            jsonPath: res.jsonPath,
            txtPath: res.txtPath,
            bankPath: res.bankPath,
            usage: res.usage || state.usage,
          });
        } else {
          renderInteractiveQuestion(res.nextQuestion, res.suggestedAnswer);
        }
      } catch (err) {
        showAlert(err.message, 'error');
        submitBtn.disabled = false;
        submitBtn.textContent = 'Submit Answer & Save Question';
      }
    });

    const autoBtn = document.createElement('button');
    autoBtn.type = 'button';
    autoBtn.className = 'btn btn-secondary';
    autoBtn.textContent = 'Auto-Finish Remaining Questions';
    autoBtn.addEventListener('click', async () => {
      autoBtn.disabled = true;
      try {
        const res = await apiJson('/api/quiz/interactive/auto-finish', {
          method: 'POST',
          body: JSON.stringify({
            interactiveId: state.interactiveId,
            pacingMode: els.selectPacing.value,
            autoDeleteAfter: Boolean(els.chkAutoDelete?.checked),
          }),
        });
        els.interactiveArena.classList.add('hidden');
        els.autoRunActions.classList.remove('hidden');
        els.btnCancelRun.disabled = false;
        state.activeRunId = res.runId;
        subscribeToRunEvents(res.runId);
      } catch (err) {
        showAlert(err.message, 'error');
        autoBtn.disabled = false;
      }
    });

    actions.appendChild(submitBtn);
    actions.appendChild(autoBtn);
    els.interactiveArena.appendChild(actions);
  }

  els.btnStartAutoQuiz.addEventListener('click', startAutoQuizRun);
  els.btnStartInteractiveQuiz.addEventListener('click', startInteractiveQuiz);
  els.btnNewNumberFromReady.addEventListener('click', resetToNewNumber);
  els.btnRefreshAccounts.addEventListener('click', loadSavedAccounts);

  // Library tabs & filters
  function switchLibraryTab(tab) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.tab === tab);
    });
    document.getElementById('tab-bank').classList.toggle('hidden', tab !== 'bank');
    document.getElementById('tab-sessions').classList.toggle('hidden', tab !== 'sessions');
    document.getElementById('tab-batch').classList.toggle('hidden', tab !== 'batch');
    document.getElementById('tab-firebase').classList.toggle('hidden', tab !== 'firebase');
    document.getElementById('tab-privacy').classList.toggle('hidden', tab !== 'privacy');
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchLibraryTab(btn.dataset.tab));
  });

  // --- PARALLEL BATCH RUNNER & BULK QUEUE ---
  function closeBatchStreams() {
    if (state.batchEventSource) {
      state.batchEventSource.close();
      state.batchEventSource = null;
    }
    if (state.batchPollTimerId) {
      clearInterval(state.batchPollTimerId);
      state.batchPollTimerId = null;
    }
  }

  function renderBatchSummary(summary) {
    if (!summary || !els.batchLivePanel) return;
    els.batchLivePanel.classList.remove('hidden');
    els.btnBatchCancel.disabled = summary.status !== 'running';

    const statusClass =
      summary.status === 'completed'
        ? 'pill-ok'
        : summary.status === 'error' || summary.status === 'cancelled'
        ? 'pill-err'
        : 'pill-info';

    els.batchSummaryPills.innerHTML = `
      <span class="pill ${statusClass}">Status: ${esc(String(summary.status).toUpperCase())}</span>
      <span class="pill">Workers: ${esc(summary.concurrency)}</span>
      <span class="pill pill-ok">Done: ${esc(summary.completed)}/${esc(summary.total)}</span>
      ${summary.alreadyPlayed ? `<span class="pill pill-warn">Already Played: ${esc(summary.alreadyPlayed)}</span>` : ''}
      ${summary.deleted ? `<span class="pill pill-info">Deleted: ${esc(summary.deleted)}</span>` : ''}
      ${summary.failed ? `<span class="pill pill-err">Failed: ${esc(summary.failed)}</span>` : ''}
      ${summary.totalUniqueQuestions != null ? `<span class="pill pill-ok">Bank: ${esc(summary.totalUniqueQuestions)} Qs</span>` : ''}
    `;

    els.batchItemsList.innerHTML = (summary.items || [])
      .map((it) => {
        const stCls =
          it.status === 'completed'
            ? 'pill-ok'
            : it.status === 'already_played'
            ? 'pill-warn'
            : it.status === 'error' || it.status === 'cancelled'
            ? 'pill-err'
            : 'pill-info';
        return `
          <div class="account-row">
            <div>
              <strong>${esc(it.label)}</strong>
              <span class="pill ${stCls}">${esc(it.status)}</span>
              ${it.accountDeleted ? '<span class="pill pill-info">Deleted</span>' : ''}
              ${it.durationMs != null ? `<span class="pill">${esc(it.durationMs)}ms</span>` : ''}
              <div class="muted small">${esc(it.maskedMobile || '')} • ${esc(it.message || '')}${it.proxyUsed ? ` • Via ${esc(it.proxyUsed)}` : ''}</div>
            </div>
            <div class="pill">${esc(it.capturedCount)}/${esc(it.questionCount)} Qs</div>
          </div>`;
      })
      .join('');
  }

  async function startParallelBatch(items) {
    if (!Array.isArray(items) || items.length === 0) {
      showAlert('No accounts or cookies ready to run in parallel.', 'error');
      return;
    }
    closeBatchStreams();
    switchLibraryTab('batch');
    try {
      const res = await apiJson('/api/quiz/batch-run', {
        method: 'POST',
        body: JSON.stringify({
          items,
          concurrency: Number(els.selectBatchConcurrency?.value) || 3,
          language: els.selectBatchLang?.value || els.selectLanguage.value || 'en',
          pacingMode: els.selectBatchPacing?.value || els.selectPacing.value || 'fast',
          autoDeleteAfter: Boolean(els.chkBatchAutodelete?.checked),
        }),
      });
      state.activeBatchId = res.batchId;
      renderBatchSummary(res.summary);

      const es = new EventSource(`/api/quiz/batch-events?batchId=${encodeURIComponent(res.batchId)}`);
      state.batchEventSource = es;
      let latestSummary = res.summary;

      es.onmessage = (msg) => {
        let ev;
        try {
          ev = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (ev.summary) {
          latestSummary = ev.summary;
          renderBatchSummary(latestSummary);
        } else if (ev.item && latestSummary) {
          const idx = (latestSummary.items || []).findIndex((x) => x.index === ev.item.index);
          if (idx >= 0) latestSummary.items[idx] = ev.item;
          if (ev.totalUniqueQuestions != null) latestSummary.totalUniqueQuestions = ev.totalUniqueQuestions;
          renderBatchSummary(latestSummary);
        }

        if (ev.item?.accountDeleted) {
          const origItem = items[ev.item.index];
          if (origItem) removeSessionAccount({ token: origItem.token || '', id: origItem.accountId || '' });
        }

        if (ev.type === 'batch_completed' || ev.type === 'batch_error') {
          closeBatchStreams();
          refreshDashboardData();
        }
      };

      es.onerror = () => {
        closeBatchStreams();
        if (state.activeBatchId === res.batchId) {
          state.batchPollTimerId = setInterval(async () => {
            try {
              const st = await fetch(`/api/quiz/batch-status?batchId=${encodeURIComponent(res.batchId)}`).then((r) => r.json());
              if (st.success) {
                renderBatchSummary(st);
                if (st.status !== 'running') {
                  closeBatchStreams();
                  refreshDashboardData();
                }
              }
            } catch {
              // ignore blip
            }
          }, 900);
        }
      };
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  function downloadTextFile(filename, text, mimeType = 'text/plain;charset=utf-8') {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function collectMergedAccountItems({ respectSelection = true } = {}) {
    const res = await fetch('/api/accounts').then((r) => r.json());
    const serverAccounts = res.accounts || [];
    const merged = [];
    const seenIds = new Set();

    for (const sAcc of state.sessionAccounts) {
      if (!sAcc.token && !sAcc.id) continue;
      merged.push(sAcc);
      if (sAcc.id) seenIds.add(String(sAcc.id));
    }
    for (const srv of serverAccounts) {
      if (seenIds.has(String(srv.id))) continue;
      merged.push(srv);
    }

    if (!respectSelection) return { merged, picked: merged };
    const picked = merged.filter((acc) => state.selectedAccountKeys.has(getAccountSelectKey(acc)));
    return { merged, picked };
  }

  async function runAllVisibleAccountsParallel({ requireChecked = true } = {}) {
    try {
      const { merged, picked } = await collectMergedAccountItems({ respectSelection: true });
      if (merged.length === 0) {
        switchLibraryTab('batch');
        showAlert('No logged-in accounts yet. Login/Sign Up or bulk import cookies in the Parallel Queue tab.', 'info');
        return;
      }
      const chosen = picked.length > 0 ? picked : (requireChecked ? [] : merged);
      if (chosen.length === 0) {
        showAlert('Select at least one account (or click Select All) to run parallel quizzes.', 'error');
        return;
      }
      const items = chosen.map((acc) => ({
        token: acc.token || undefined,
        accountId: acc.id || undefined,
        user: acc,
        mobile: acc.rawMobile || acc.maskedMobile || '',
        label: acc.name || acc.maskedMobile || 'Candidate',
      }));
      await startParallelBatch(items);
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  async function exportSelectedAccountsSessions() {
    const btn = els.btnAccountsExportSessions;
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Exporting...';
    }
    try {
      const { merged, picked } = await collectMergedAccountItems({ respectSelection: true });
      if (merged.length === 0) {
        showAlert('No logged-in accounts to export yet.', 'info');
        return;
      }
      if (picked.length === 0) {
        showAlert('Select at least one account (or click Select All) to export sessions.', 'error');
        return;
      }
      const accountIds = picked.map((a) => a.id).filter(Boolean);
      const tabAccounts = picked.filter((a) => a.token).map((a) => ({
        id: a.id || '',
        token: a.token,
        name: a.name,
        role: a.role,
        maskedMobile: a.maskedMobile,
        district: a.district,
        taluka: a.taluka,
        institute: a.institute,
        source: a.source || 'session',
        lastLoginAt: a.lastLoginAt,
        quizRunsCount: a.quizRunsCount,
      }));
      const res = await apiJson('/api/accounts/export-sessions', {
        method: 'POST',
        body: JSON.stringify({
          accountIds,
          tabAccounts,
          language: els.selectLanguage?.value || 'en',
        }),
      });
      if (!res.count) {
        showAlert('Selected accounts do not have exportable session tokens yet.', 'warn');
        return;
      }
      const jsonPretty = JSON.stringify(res, null, 2);
      els.accountModalTitle.textContent = `Exported Saved Sessions (${res.count})`;
      els.accountModalBody.innerHTML = `
        <div class="summary-card" style="margin-top:0;margin-bottom:12px;">
          <strong>${esc(res.count)} Saved Account Session(s) Ready</strong>
          <p class="muted small" style="margin:4px 0 0;">Copy Cookie lines to re-import into Bulk Cookie Import, or download full JSON / tokens.</p>
        </div>
        <div class="form-stack">
          <div class="field">
            <label>Cookie Lines (<code>token=...; auth_token=...</code> — compatible with Bulk Import)</label>
            <textarea class="cookie-code-box" id="export-cookies-box" rows="4" readonly>${esc(res.bulkLinesText || '')}</textarea>
            <div class="actions-row compact">
              <button type="button" class="btn btn-primary btn-xs" id="btn-export-copy-cookies">Copy Cookie Lines</button>
              <button type="button" class="btn btn-secondary btn-xs" id="btn-export-dl-cookies">Download Cookies .txt</button>
              <button type="button" class="btn btn-success btn-xs" id="btn-export-dl-json">Download Full JSON</button>
            </div>
          </div>
          <div class="field">
            <label>Bearer Tokens (One per line)</label>
            <textarea class="cookie-code-box" id="export-tokens-box" rows="3" readonly>${esc(res.tokensText || '')}</textarea>
            <div class="actions-row compact">
              <button type="button" class="btn btn-secondary btn-xs" id="btn-export-copy-tokens">Copy Bearer Tokens</button>
            </div>
          </div>
          <div class="field">
            <label>Browser <code>ggq:v1:session</code> Lines</label>
            <textarea class="cookie-code-box" id="export-ggq-box" rows="3" readonly>${esc(res.ggqLinesText || '')}</textarea>
            <div class="actions-row compact">
              <button type="button" class="btn btn-secondary btn-xs" id="btn-export-copy-ggq">Copy ggq:v1:session</button>
            </div>
          </div>
        </div>
      `;
      els.accountModal.classList.remove('hidden');
      document.getElementById('btn-export-copy-cookies')?.addEventListener('click', (e) => {
        copyTextWithFeedback(res.bulkLinesText || '', e.currentTarget, 'Cookies Copied ✓');
      });
      document.getElementById('btn-export-copy-tokens')?.addEventListener('click', (e) => {
        copyTextWithFeedback(res.tokensText || '', e.currentTarget, 'Tokens Copied ✓');
      });
      document.getElementById('btn-export-copy-ggq')?.addEventListener('click', (e) => {
        copyTextWithFeedback(res.ggqLinesText || '', e.currentTarget, 'Sessions Copied ✓');
      });
      document.getElementById('btn-export-dl-cookies')?.addEventListener('click', () => {
        downloadTextFile('g3q_saved_cookies.txt', (res.bulkLinesText || '') + '\n');
      });
      document.getElementById('btn-export-dl-json')?.addEventListener('click', () => {
        downloadTextFile('g3q_saved_sessions.json', jsonPretty, 'application/json;charset=utf-8');
      });
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  if (els.btnAccountsSelectAll) {
    els.btnAccountsSelectAll.addEventListener('click', () => {
      for (const acc of state.renderedAccounts || []) {
        state.selectedAccountKeys.add(getAccountSelectKey(acc));
      }
      document.querySelectorAll('#saved-accounts-list .chk-saved-account').forEach((chk) => {
        chk.checked = true;
      });
      updateSelectedAccountsUi();
    });
  }
  if (els.btnAccountsSelectNone) {
    els.btnAccountsSelectNone.addEventListener('click', () => {
      state.selectedAccountKeys.clear();
      document.querySelectorAll('#saved-accounts-list .chk-saved-account').forEach((chk) => {
        chk.checked = false;
      });
      updateSelectedAccountsUi();
    });
  }
  async function pruneDeadSavedAccounts() {
    const btn = els.btnAccountsPruneDead;
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Checking...';
    }
    try {
      const tabAccounts = state.sessionAccounts
        .filter((a) => a.token)
        .map((a) => ({ id: a.id || '', token: a.token, name: a.name, maskedMobile: a.maskedMobile }));
      const res = await apiJson('/api/accounts/prune-dead', {
        method: 'POST',
        body: JSON.stringify({ tabAccounts }),
      });
      const removedIdsSet = new Set((res.removedIds || []).map(String));
      const removedMaskedSet = new Set((res.removed || []).map((x) => `${x.name}|${x.maskedMobile}`));
      if (removedIdsSet.size > 0 || removedMaskedSet.size > 0) {
        state.sessionAccounts = state.sessionAccounts.filter(
          (a) =>
            !(a.id && removedIdsSet.has(String(a.id))) &&
            !removedMaskedSet.has(`${a.name || 'Candidate'}|${a.maskedMobile || ''}`)
        );
        persistSessionAccountsToTab();
      }
      await refreshDashboardData();
      showAlert(
        res.removedCount > 0
          ? `Checked ${res.checkedCount} account(s) — removed ${res.removedCount} already-deleted session(s)!`
          : `Checked ${res.checkedCount} account(s) — all are still active on G3Q.`,
        res.removedCount > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function removeSelectedLocalAccounts() {
    const btn = els.btnAccountsRemoveLocal;
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Removing...';
    }
    try {
      const { merged, picked } = await collectMergedAccountItems({ respectSelection: true });
      if (merged.length === 0) {
        showAlert('No saved accounts to remove.', 'info');
        return;
      }
      if (picked.length === 0) {
        showAlert('Select at least one account (or click Select All) to remove.', 'error');
        return;
      }
      const okConfirm = window.confirm(
        `Remove ${picked.length} selected account(s) from Question Maker's saved list?\n\nNote: Accounts stay active on G3Q, and you can undo this right away using "Undo Remove".`
      );
      if (!okConfirm) return;
      const accountIds = picked.map((a) => a.id).filter(Boolean);
      const tokens = picked.map((a) => a.token).filter(Boolean);
      const remRes = await apiJson('/api/accounts/remove', {
        method: 'POST',
        body: JSON.stringify({ accountIds, tokens }),
      });
      for (const acc of picked) {
        removeSessionAccount({ token: acc.token, id: acc.id });
        state.selectedAccountKeys.delete(getAccountSelectKey(acc));
      }
      await refreshDashboardData();
      const undoNote = remRes.undoCount > 0 ? ` (Click "Undo Remove (${remRes.undoCount})" anytime to restore.)` : '';
      showAlert(`Removed ${picked.length} account(s) from saved list.${undoNote}`, 'success');
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = orig;
      }
    }
  }

  async function restoreRemovedLocalAccounts() {
    const btn = els.btnAccountsRestore;
    const orig = btn ? btn.textContent : '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Restoring...';
    }
    try {
      const res = await apiJson('/api/accounts/restore', {
        method: 'POST',
        body: '{}',
      });
      await refreshDashboardData();
      showAlert(
        res.restoredCount > 0
          ? `Restored ${res.restoredCount} previously removed account(s) back to Saved Accounts!`
          : 'No removed accounts backup available to restore.',
        res.restoredCount > 0 ? 'success' : 'info'
      );
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        if (orig) btn.textContent = orig;
      }
    }
  }

  if (els.btnAccountsExportSessions) {
    els.btnAccountsExportSessions.addEventListener('click', exportSelectedAccountsSessions);
  }
  if (els.btnAccountsPruneDead) {
    els.btnAccountsPruneDead.addEventListener('click', pruneDeadSavedAccounts);
  }
  if (els.btnAccountsRemoveLocal) {
    els.btnAccountsRemoveLocal.addEventListener('click', removeSelectedLocalAccounts);
  }
  if (els.btnAccountsRestore) {
    els.btnAccountsRestore.addEventListener('click', restoreRemovedLocalAccounts);
  }
  if (els.btnRunAllParallel) els.btnRunAllParallel.addEventListener('click', () => runAllVisibleAccountsParallel({ requireChecked: true }));
  if (els.btnTabRunAccounts) els.btnTabRunAccounts.addEventListener('click', () => runAllVisibleAccountsParallel({ requireChecked: false }));
  if (els.btnBatchCancel) {
    els.btnBatchCancel.addEventListener('click', async () => {
      if (!state.activeBatchId) return;
      els.btnBatchCancel.disabled = true;
      await fetch('/api/quiz/batch-cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ batchId: state.activeBatchId }),
      }).catch(() => {});
    });
  }

  async function handleBulkCookieImport(andRunParallel = false) {
    const rawText = (els.textareaBulkCookies?.value || '').trim();
    if (!rawText) {
      showAlert('Paste one or more cookies / tokens first.', 'error');
      return;
    }
    const targetBtn = andRunParallel ? els.btnBulkRun : els.btnBulkImport;
    const orig = targetBtn.textContent;
    targetBtn.disabled = true;
    targetBtn.textContent = 'Importing...';
    try {
      const res = await apiJson('/api/auth/bulk-token-login', {
        method: 'POST',
        body: JSON.stringify({
          rawText,
          concurrency: Number(els.selectBatchConcurrency?.value) || 4,
          language: els.selectBatchLang?.value || els.selectLanguage.value || 'en',
        }),
      });

      const batchItems = [];
      for (const item of res.opened || []) {
        upsertSessionAccount({
          token: item.token,
          accountId: item.account?.id || item.user?.id || '',
          user: item.user,
          maskedMobile: item.maskedMobile,
          sessionBundle: item.sessionBundle,
          usage: item.usage,
        });
        batchItems.push({
          token: item.token,
          accountId: item.account?.id || '',
          user: item.user,
          mobile: item.maskedMobile,
          label: item.user?.name || item.maskedMobile,
        });
      }

      if (res.openedCount > 0) els.textareaBulkCookies.value = '';
      await refreshDashboardData();
      const failPart = res.failedCount ? ` (${res.failedCount} failed)` : '';
      showAlert(`Imported ${res.openedCount}/${res.total} accounts cleanly${failPart}.`, res.openedCount > 0 ? 'success' : 'error');

      if (andRunParallel && batchItems.length > 0) {
        await startParallelBatch(batchItems);
      }
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      targetBtn.disabled = false;
      targetBtn.textContent = orig;
    }
  }

  if (els.btnBulkImport) els.btnBulkImport.addEventListener('click', () => handleBulkCookieImport(false));
  if (els.btnBulkRun) els.btnBulkRun.addEventListener('click', () => handleBulkCookieImport(true));

  function renderBulkOtpRows() {
    if (!els.bulkOtpRows) return;
    if (state.bulkOtpQueue.length === 0) {
      els.bulkOtpRows.innerHTML = '';
      els.btnBulkVerifyAll?.classList.add('hidden');
      return;
    }
    const anyPending = state.bulkOtpQueue.some((r) => r.ok && !r.verified);
    if (els.btnBulkVerifyAll) els.btnBulkVerifyAll.classList.toggle('hidden', !anyPending);

    els.bulkOtpRows.innerHTML = state.bulkOtpQueue
      .map(
        (row, idx) => `
        <div class="account-row">
          <div>
            <strong>${esc(row.maskedMobile)}</strong>
            <span class="pill ${row.verified ? 'pill-ok' : row.ok ? 'pill-info' : 'pill-err'}">${esc(
              row.verified ? 'Ready' : row.ok ? (row.case === 'signup' ? 'New → Auto SignUp' : 'Login') : 'Failed'
            )}</span>
            ${row.usage?.tracked ? `<span class="pill">${esc(row.usage.deleteCount)}/${esc(row.usage.maxDeletes)} Del</span>` : ''}
            <div class="muted small">${esc(row.statusText || row.error || row.message || '')}</div>
          </div>
          ${
            row.ok && !row.verified
              ? `<div class="actions-row compact" style="margin-top:0;">
                   <input type="text" class="bulk-otp-input" data-idx="${idx}" placeholder="OTP" maxlength="6" style="width:82px;padding:5px 8px;" value="${esc(row.otpDraft || '')}" />
                   <button type="button" class="btn btn-success btn-xs btn-bulk-verify-one" data-idx="${idx}">Verify</button>
                 </div>`
              : ''
          }
        </div>`
      )
      .join('');

    els.bulkOtpRows.querySelectorAll('.bulk-otp-input').forEach((inp) => {
      inp.addEventListener('input', () => {
        const row = state.bulkOtpQueue[Number(inp.dataset.idx)];
        if (row) row.otpDraft = inp.value.trim();
      });
    });

    els.bulkOtpRows.querySelectorAll('.btn-bulk-verify-one').forEach((btn) => {
      btn.addEventListener('click', () => verifySingleBulkOtpRow(Number(btn.dataset.idx)));
    });
  }

  async function verifySingleBulkOtpRow(idx) {
    const row = state.bulkOtpQueue[idx];
    if (!row || !row.ok || row.verified) return;
    const otp = (row.otpDraft || '').trim();
    if (!/^\d{4,6}$/.test(otp)) {
      row.statusText = 'Enter 4-6 digit OTP first';
      renderBulkOtpRows();
      return;
    }
    row.statusText = 'Verifying...';
    renderBulkOtpRows();
    try {
      const ver = await apiJson('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({
          otpToken: row.otpToken,
          otp,
          device: row.device,
          mobile: row.rawMobile,
          saveExisting: true,
        }),
      });
      let authData = ver;
      if (ver.needsSignup) {
        row.statusText = 'New number — generating random details & signing up...';
        renderBulkOtpRows();
        const profRes = await apiJson('/api/auth/random-profile?role=any');
        const p = profRes.profile;
        authData = await apiJson('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            otpToken: ver.otpToken,
            mobile: row.rawMobile,
            role: p.role,
            name: p.name,
            fullName: p.fullName,
            surname: p.surname,
            dateOfBirth: p.dateOfBirth,
            gender: p.gender,
            grade: p.grade,
            districtId: p.districtId,
            talukaId: p.talukaId,
            instituteId: p.instituteId,
            device: ver.device,
          }),
        });
      }
      row.verified = true;
      row.statusText = `Authenticated as ${authData.user?.name || 'Candidate'} ✓`;
      upsertSessionAccount({
        token: authData.token,
        accountId: authData.account?.id || '',
        user: authData.user,
        mobile: row.rawMobile,
        maskedMobile: row.maskedMobile,
        sessionBundle: authData.sessionBundle || null,
        usage: authData.usage || row.usage || null,
      });
      renderBulkOtpRows();
      await refreshDashboardData();
    } catch (err) {
      row.statusText = err.message;
      renderBulkOtpRows();
    }
  }

  if (els.btnBulkSendOtp) {
    els.btnBulkSendOtp.addEventListener('click', async () => {
      const rawText = (els.textareaBulkMobiles?.value || '').trim();
      const rawLines = rawText.split(/[\r\n,;]+/).map((s) => s.replace(/\D/g, '')).filter((d) => d.length >= 10);
      if (rawLines.length === 0) {
        showAlert('Enter at least one 10-digit mobile number.', 'error');
        return;
      }
      const uniqueRaw = [];
      const seen = new Set();
      for (const d of rawLines) {
        const clean = d.length === 12 && d.startsWith('91') ? d.slice(2) : d.length === 11 && d.startsWith('0') ? d.slice(1) : d;
        if (/^\d{10}$/.test(clean) && !seen.has(clean)) {
          seen.add(clean);
          uniqueRaw.push(clean);
        }
      }
      els.btnBulkSendOtp.disabled = true;
      els.btnBulkSendOtp.textContent = 'Sending OTPs...';
      try {
        const res = await apiJson('/api/auth/bulk-otp-request', {
          method: 'POST',
          body: JSON.stringify({ mobiles: uniqueRaw, concurrency: 5 }),
        });
        state.bulkOtpQueue = (res.results || []).map((r, i) => ({
          ...r,
          rawMobile: uniqueRaw[i] || '',
          otpDraft: '',
          verified: false,
          statusText: r.ok ? r.message : r.error,
        }));
        renderBulkOtpRows();
        showAlert(`Sent OTP requests for ${uniqueRaw.length} numbers concurrently.`, 'info');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        els.btnBulkSendOtp.disabled = false;
        els.btnBulkSendOtp.textContent = 'Send OTP to All';
      }
    });
  }

  if (els.btnBulkVerifyAll) {
    els.btnBulkVerifyAll.addEventListener('click', async () => {
      const pendingIndices = state.bulkOtpQueue
        .map((r, i) => (r.ok && !r.verified && /^\d{4,6}$/.test(r.otpDraft || '') ? i : -1))
        .filter((i) => i >= 0);
      await Promise.all(pendingIndices.map((i) => verifySingleBulkOtpRow(i)));
    });
  }

  // Proxies & Security settings handlers
  async function savePrivacySettingsFromUi() {
    try {
      await apiJson('/api/privacy/settings', {
        method: 'POST',
        body: JSON.stringify({
          rotationMode: els.selectProxyRotation.value,
          strictProxyOnly: els.chkStrictProxy.checked,
          ephemeralAccountMode: els.chkEphemeralMode.checked,
          freshFingerprintEveryRequest: els.chkFpEveryReq.checked,
        }),
      });
      await refreshDashboardData();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  els.selectProxyRotation.addEventListener('change', savePrivacySettingsFromUi);
  els.chkStrictProxy.addEventListener('change', savePrivacySettingsFromUi);
  els.chkEphemeralMode.addEventListener('change', savePrivacySettingsFromUi);
  els.chkFpEveryReq.addEventListener('change', savePrivacySettingsFromUi);

  els.btnWipeAccounts.addEventListener('click', async () => {
    await fetch('/api/accounts', { method: 'DELETE' });
    state.sessionAccounts = [];
    persistSessionAccountsToTab();
    showAlert('Any locally saved and session account data was wiped.', 'info');
    await refreshDashboardData();
  });

  if (els.btnCookieLogin) {
    els.btnCookieLogin.addEventListener('click', async () => {
      const rawCookie = (els.inputCookieLogin?.value || '').trim();
      const optMob = (els.inputCookieMobile?.value || '').trim();
      if (!rawCookie) {
        showAlert('Paste a G3Q cookie string, ggq:v1:session JSON, or Bearer token first.', 'error');
        return;
      }
      els.btnCookieLogin.disabled = true;
      els.btnCookieLogin.textContent = 'Opening...';
      try {
        const res = await apiJson('/api/auth/token-login', {
          method: 'POST',
          body: JSON.stringify({
            cookie: rawCookie,
            mobile: optMob || undefined,
            language: els.selectLanguage.value,
          }),
        });
        els.inputCookieLogin.value = '';
        if (els.inputCookieMobile) els.inputCookieMobile.value = '';
        showAlert(res.message || 'Account opened via cookie!', 'success');
        await onAuthReady({
          token: res.token,
          accountId: res.account?.id || '',
          user: res.user,
          mobile: optMob || res.user?.mobile || '',
          sessionBundle: res.sessionBundle || null,
          usage: res.usage || undefined,
          autoStartOverride: false,
        });
        await refreshDashboardData();
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        els.btnCookieLogin.disabled = false;
        els.btnCookieLogin.textContent = 'Open Account via Cookie';
      }
    });
  }

  if (els.btnToggleVaultMode) {
    els.btnToggleVaultMode.addEventListener('click', async () => {
      const curEphemeral = els.btnToggleVaultMode.dataset.ephemeral !== '0';
      const nextEphemeral = !curEphemeral;
      try {
        await apiJson('/api/privacy/settings', {
          method: 'POST',
          body: JSON.stringify({ ephemeralAccountMode: nextEphemeral }),
        });
        // If turning vault persistence ON and active/session accounts are in tab RAM, save them into encrypted vault now!
        if (!nextEphemeral && state.sessionAccounts.length > 0) {
          for (const acc of state.sessionAccounts) {
            if (acc.token) {
              await fetch('/api/auth/token-login', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  token: acc.token,
                  mobile: acc.rawMobile || undefined,
                  language: els.selectLanguage.value,
                }),
              }).catch(() => {});
            }
          }
        }
        showAlert(
          nextEphemeral
            ? 'Save Across Reloads is OFF (tab session memory only).'
            : 'Save Across Reloads is ON (encrypted AES-256-GCM vault).',
          'info'
        );
        await refreshDashboardData();
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }

  els.btnWipeUsage.addEventListener('click', async () => {
    await fetch('/api/privacy/usage', { method: 'DELETE' });
    state.usage = null;
    renderMobileUsageHint(null);
    applyUsageUi(null);
    showAlert('Local per-number delete/play usage counters were wiped.', 'info');
    await refreshDashboardData();
  });

  async function saveProxiesAction(mode) {
    const rawText = els.textareaProxies.value;
    try {
      const res = await apiJson('/api/proxies', {
        method: 'POST',
        body: JSON.stringify({ rawText, mode }),
      });
      els.textareaProxies.value = '';
      const badNote = res.invalidLines?.length ? ` (${res.invalidLines.length} invalid lines skipped)` : '';
      showAlert(`Proxy pool updated: ${res.total} active proxies stored encrypted.${badNote}`, 'success');
      await refreshDashboardData();
    } catch (err) {
      showAlert(err.message, 'error');
    }
  }

  els.btnSaveProxies.addEventListener('click', () => saveProxiesAction('replace'));
  els.btnAddProxies.addEventListener('click', () => saveProxiesAction('add'));

  els.btnTestProxies.addEventListener('click', async () => {
    els.btnTestProxies.disabled = true;
    els.btnTestProxies.textContent = 'Testing...';
    try {
      const res = await apiJson('/api/proxies/test', { method: 'POST', body: '{}' });
      const alive = (res.results || []).filter((r) => r.lastStatus === 'alive').length;
      showAlert(`Proxy check complete: ${alive}/${(res.results || []).length} alive.`, 'info');
      await refreshDashboardData();
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      els.btnTestProxies.disabled = false;
      els.btnTestProxies.textContent = 'Test All Proxies';
    }
  });

  els.btnRemoveDeadProxies.addEventListener('click', async () => {
    els.btnRemoveDeadProxies.disabled = true;
    try {
      const res = await apiJson('/api/proxies/remove-dead', { method: 'POST', body: '{}' });
      showAlert(`Removed ${res.removed} dead proxies. ${res.total} remaining.`, 'info');
      await refreshDashboardData();
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      els.btnRemoveDeadProxies.disabled = false;
    }
  });

  els.btnClearProxies.addEventListener('click', async () => {
    await fetch('/api/proxies', { method: 'DELETE' });
    showAlert('Proxy pool cleared.', 'info');
    await refreshDashboardData();
  });

  els.filterSearch.addEventListener('input', loadBankQuestions);
  els.filterType.addEventListener('change', loadBankQuestions);
  els.filterLang.addEventListener('change', loadBankQuestions);

  els.btnCloseModal.addEventListener('click', () => {
    els.sessionModal.classList.add('hidden');
  });
  els.sessionModal.addEventListener('click', (e) => {
    if (e.target === els.sessionModal) els.sessionModal.classList.add('hidden');
  });

  if (els.btnCloseAccountModal) {
    els.btnCloseAccountModal.addEventListener('click', () => {
      els.accountModal.classList.add('hidden');
    });
  }
  if (els.accountModal) {
    els.accountModal.addEventListener('click', (e) => {
      if (e.target === els.accountModal) els.accountModal.classList.add('hidden');
    });
  }

  // --- AUTHORIZED OWN-DEVICE SMS WEBHOOK ---
  function renderSmsWebhookPanel(cfg) {
    if (!cfg) return;
    state.smsWebhookConfig = cfg;
    if (els.chkSmsWebhookEnabled) els.chkSmsWebhookEnabled.checked = Boolean(cfg.enabled);
    if (els.webhookUrlInput) els.webhookUrlInput.value = cfg.webhookUrl || '';
    if (els.webhookSecretInput) els.webhookSecretInput.value = cfg.secret || '';
    if (els.otpWebhookPill) {
      els.otpWebhookPill.textContent = cfg.enabled ? 'SMS Webhook: Listening' : 'SMS Webhook: OFF';
      els.otpWebhookPill.className = `pill ${cfg.enabled ? 'pill-info' : ''}`;
    }
    if (els.webhookLanHints) {
      const lanNote = Array.isArray(cfg.lanHintUrls) && cfg.lanHintUrls.length > 0
        ? `Wi-Fi LAN (if started with HOST=0.0.0.0): ${cfg.lanHintUrls.join(' | ')} • USB ADB: adb reverse tcp:4500 tcp:4500`
        : 'USB ADB: adb reverse tcp:4500 tcp:4500';
      els.webhookLanHints.textContent = lanNote;
    }
    if (els.webhookRecentList) {
      const items = cfg.recentOtps || [];
      if (items.length === 0) {
        els.webhookRecentList.innerHTML = '<div class="muted small">No webhook OTPs received yet.</div>';
      } else {
        els.webhookRecentList.innerHTML = items
          .map(
            (x) => `
            <div class="account-row">
              <div>
                <strong>OTP: <code>${esc(x.otp)}</code></strong>
                <span class="pill pill-info">${esc(x.maskedMobile || 'Any')}</span>
                <div class="muted small">From: ${esc(x.sender || 'SMS Forwarder')} • ${esc(new Date(x.receivedAt).toLocaleTimeString())}</div>
              </div>
            </div>`
          )
          .join('');
      }
    }
  }

  async function loadSmsWebhookConfig() {
    try {
      const res = await fetch('/api/sms-webhook/config').then((r) => r.json());
      if (res.success) renderSmsWebhookPanel(res);
    } catch {
      // Ignore blip
    }
  }

  function renderOtpCandidatePills(entries) {
    if (!els.otpWebhookCandidates) return;
    if (!Array.isArray(entries) || entries.length === 0) {
      els.otpWebhookCandidates.classList.add('hidden');
      els.otpWebhookCandidates.innerHTML = '';
      return;
    }
    els.otpWebhookCandidates.classList.remove('hidden');
    els.otpWebhookCandidates.innerHTML =
      '<span class="muted small">Last ' + entries.length + ' SMS OTPs:</span> ' +
      entries
        .map((e) => {
          const tried = state.triedWebhookOtps.has(e.otp);
          const tag = e.isG3qHint ? 'G3Q' : e.sender || 'SMS';
          return `<button type="button" class="pill ${tried ? '' : 'pill-info'} btn-pick-webhook-otp" data-otp="${esc(e.otp)}" title="Click to fill ${esc(e.otp)}">${esc(e.otp)} (${esc(tag)})${tried ? ' ✗' : ''}</button>`;
        })
        .join('');
    els.otpWebhookCandidates.querySelectorAll('.btn-pick-webhook-otp').forEach((btn) => {
      btn.addEventListener('click', () => {
        els.inputOtp.value = btn.dataset.otp || '';
        els.inputOtp.focus();
      });
    });
  }

  async function checkRecentWebhookOtps({ autoSubmit = true } = {}) {
    if (state.step !== 'otp' || !state.otpToken) return;
    try {
      const res = await fetch(
        `/api/sms-webhook/poll?mobile=${encodeURIComponent(state.mobile || '')}&afterTs=${encodeURIComponent(state.otpRequestedAt || 0)}&limit=4`
      ).then((r) => r.json());
      const entries = Array.isArray(res.otpEntries) ? res.otpEntries : (res.otpEntry ? [res.otpEntry] : []);
      renderOtpCandidatePills(entries);
      if (entries.length === 0) return;

      const nextEntry = entries.find((e) => !state.triedWebhookOtps.has(e.otp));
      if (!nextEntry) {
        if (els.otpWebhookPill) {
          els.otpWebhookPill.textContent = `Checked last ${entries.length} msgs (no new OTP)`;
          els.otpWebhookPill.className = 'pill pill-warn';
        }
        return;
      }

      els.inputOtp.value = nextEntry.otp;
      if (els.otpWebhookPill) {
        els.otpWebhookPill.textContent = `Webhook OTP: ${nextEntry.otp} (last ${entries.length} checked)`;
        els.otpWebhookPill.className = 'pill pill-ok';
      }
      if (autoSubmit && els.chkAutoVerifyWebhook?.checked && !els.btnVerifyOtp.disabled) {
        state.isWebhookAutoSubmit = true;
        els.formOtp.dispatchEvent(new Event('submit', { cancelable: true }));
      }
    } catch {
      // Ignore poll blip
    }
  }

  function handleIncomingWebhookOtp(entry) {
    if (!entry || !entry.otp) return;
    loadSmsWebhookConfig();

    // 1. Check last 4 messages for Step 2 OTP (skipping any previously failed OTPs)
    if (state.step === 'otp' && state.otpToken) {
      checkRecentWebhookOtps({ autoSubmit: true });
      return;
    }

    // 2. Check last 4 messages for matching row in Parallel Multi-Number OTP Queue
    const pendingRows = (state.bulkOtpQueue || [])
      .map((row, idx) => ({ row, idx }))
      .filter(({ row }) => row.ok && !row.verified);
    if (pendingRows.length > 0) {
      let matched = null;
      if (entry.last4) {
        matched = pendingRows.find(({ row }) => String(row.rawMobile || '').slice(-4) === entry.last4);
      } else if (pendingRows.length === 1) {
        matched = pendingRows[0];
      }
      if (matched) {
        if (!matched.row.triedOtps) matched.row.triedOtps = new Set();
        fetch(`/api/sms-webhook/poll?mobile=${encodeURIComponent(matched.row.rawMobile || '')}&limit=4`)
          .then((r) => r.json())
          .then((pollRes) => {
            const list = Array.isArray(pollRes.otpEntries) ? pollRes.otpEntries : [entry];
            const nextCand = list.find((c) => !matched.row.triedOtps.has(c.otp)) || entry;
            matched.row.triedOtps.add(nextCand.otp);
            matched.row.otpDraft = nextCand.otp;
            verifySingleBulkOtpRow(matched.idx);
          })
          .catch(() => {
            matched.row.otpDraft = entry.otp;
            verifySingleBulkOtpRow(matched.idx);
          });
      }
    }
  }

  function connectSmsWebhookEvents() {
    if (state.smsEventSource) {
      state.smsEventSource.close();
      state.smsEventSource = null;
    }
    const es = new EventSource('/api/sms-webhook/events');
    state.smsEventSource = es;
    es.onmessage = (msg) => {
      let ev;
      try {
        ev = JSON.parse(msg.data);
      } catch {
        return;
      }
      if (ev.type === 'otp_received' && ev.entry) {
        handleIncomingWebhookOtp(ev.entry);
      }
    };
    es.onerror = () => {
      es.close();
      state.smsEventSource = null;
      setTimeout(connectSmsWebhookEvents, 3000);
    };
  }

  if (els.chkSmsWebhookEnabled) {
    els.chkSmsWebhookEnabled.addEventListener('change', async () => {
      const desired = els.chkSmsWebhookEnabled.checked;
      try {
        const res = await apiJson('/api/sms-webhook/toggle', {
          method: 'POST',
          body: JSON.stringify({ enabled: desired }),
        });
        renderSmsWebhookPanel(res);
      } catch (err) {
        els.chkSmsWebhookEnabled.checked = !desired;
        showAlert(err.message, 'error');
      }
    });
  }
  if (els.btnCopyWebhookUrl) {
    els.btnCopyWebhookUrl.addEventListener('click', (e) => {
      copyTextWithFeedback(els.webhookUrlInput?.value || '', e.currentTarget, 'URL Copied ✓');
    });
  }
  if (els.btnCopyWebhookSecret) {
    els.btnCopyWebhookSecret.addEventListener('click', (e) => {
      copyTextWithFeedback(els.webhookSecretInput?.value || '', e.currentTarget, 'Secret Copied ✓');
    });
  }
  if (els.btnCopyWebhookSample) {
    els.btnCopyWebhookSample.addEventListener('click', (e) => {
      const sample = JSON.stringify(
        {
          secret: state.smsWebhookConfig?.secret || '',
          mobile: '%to%',
          sender: '%from%',
          message: '%message%',
        },
        null,
        2
      );
      copyTextWithFeedback(sample, e.currentTarget, 'Payload Copied ✓');
    });
  }
  if (els.btnRotateWebhookSecret) {
    els.btnRotateWebhookSecret.addEventListener('click', async () => {
      els.btnRotateWebhookSecret.disabled = true;
      try {
        const res = await apiJson('/api/sms-webhook/rotate-secret', { method: 'POST', body: '{}' });
        renderSmsWebhookPanel(res);
        showAlert('SMS Webhook secret rotated cleanly.', 'info');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        els.btnRotateWebhookSecret.disabled = false;
      }
    });
  }
  if (els.btnTestWebhook) {
    els.btnTestWebhook.addEventListener('click', async () => {
      try {
        const res = await apiJson('/api/sms-webhook/push', {
          method: 'POST',
          headers: { 'x-qm-webhook-secret': state.smsWebhookConfig?.secret || '' },
          body: JSON.stringify({
            mobile: state.mobile || '9876543210',
            sender: 'G3Q-TEST',
            message: 'Your G3Q verification OTP is 1234.',
          }),
        });
        showAlert(`Test webhook OTP ${res.entry?.otp} pushed & parsed cleanly!`, 'success');
      } catch (err) {
        showAlert(err.message, 'error');
      }
    });
  }
  if (els.btnClearWebhookInbox) {
    els.btnClearWebhookInbox.addEventListener('click', async () => {
      await fetch('/api/sms-webhook/inbox', { method: 'DELETE' });
      await loadSmsWebhookConfig();
      showAlert('Webhook OTP inbox cleared.', 'info');
    });
  }

  // --- FIREBASE PANEL AUTO-ENGINE ---
  const fbState = {
    panels: [],
    selectedUrls: new Set(),
    devices: [],
    selectedDeviceKeys: new Set(),
    deviceFilter: '',
    usedCount: 0,
    run: null,
    eventSource: null,
    pollTimerId: null,
    accountsRefreshTimer: null,
    renderTimerId: null,
  };

  function fbDeviceKey(d) {
    return `${d?.panelUrl || ''}|${d?.clientId || ''}|${d?.phone || ''}`;
  }

  function getFilteredFbDevices() {
    const devs = fbState.devices || [];
    const q = (fbState.deviceFilter || '').trim().toLowerCase();
    if (!q) return devs;
    return devs.filter(
      (d) =>
        String(d.phone || '').toLowerCase().includes(q) ||
        String(d.panelUrl || '').toLowerCase().includes(q) ||
        String(d.source || '').toLowerCase().includes(q)
    );
  }

  function scheduleFbAccountsRefresh() {
    if (fbState.accountsRefreshTimer) return;
    fbState.accountsRefreshTimer = setTimeout(() => {
      fbState.accountsRefreshTimer = null;
      loadSavedAccounts();
      refreshDashboardData();
    }, 700);
  }

  function scheduleFbRunRender() {
    if (fbState.renderTimerId) return;
    fbState.renderTimerId = setTimeout(() => {
      fbState.renderTimerId = null;
      renderFbRun();
    }, 100);
  }

  function closeFbStreams() {
    if (fbState.eventSource) {
      fbState.eventSource.close();
      fbState.eventSource = null;
    }
    if (fbState.pollTimerId) {
      clearInterval(fbState.pollTimerId);
      fbState.pollTimerId = null;
    }
    if (fbState.renderTimerId) {
      clearTimeout(fbState.renderTimerId);
      fbState.renderTimerId = null;
    }
  }

  function updateFbPanelsSelectedCount() {
    const selEl = document.getElementById('fb-panels-selected-count');
    if (selEl) {
      selEl.textContent = `${fbState.selectedUrls.size}/${fbState.panels.length} selected`;
    }
  }

  function renderFbPanels() {
    const listEl = document.getElementById('fb-panels-list');
    const countEl = document.getElementById('tab-count-firebase');
    const usedEl = document.getElementById('fb-used-count');
    if (countEl) countEl.textContent = String(fbState.panels.filter((p) => p.status === 'alive').length);
    if (usedEl) usedEl.textContent = `Used: ${fbState.usedCount}`;
    updateFbPanelsSelectedCount();
    if (!listEl) return;

    if (fbState.panels.length === 0) {
      listEl.innerHTML = '<div class="muted small">No Firebase panels saved yet.</div>';
      return;
    }

    listEl.innerHTML = fbState.panels
      .map((p) => {
        const checked = fbState.selectedUrls.has(p.url) ? 'checked' : '';
        const badge = p.status === 'alive' ? `${p.online} on / ${p.phones} ph` : String(p.status || 'dead').toUpperCase();
        return `
          <label class="account-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;cursor:pointer;">
            <span style="display:flex;align-items:center;gap:6px;min-width:0;">
              <input type="checkbox" class="chk-fb-panel" data-url="${esc(p.url)}" ${checked} />
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;">${esc(p.url)}</span>
            </span>
            <span class="badge ${p.status === 'alive' ? 'badge-success' : 'badge-warn'}">${esc(badge)}</span>
          </label>
        `;
      })
      .join('');

    listEl.querySelectorAll('.chk-fb-panel').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const u = e.target.dataset.url;
        if (e.target.checked) fbState.selectedUrls.add(u);
        else fbState.selectedUrls.delete(u);
        updateFbPanelsSelectedCount();
      });
    });
  }

  function updateFbExtractedSummary() {
    const sumEl = document.getElementById('fb-extracted-summary');
    if (!sumEl) return;
    const devs = fbState.devices || [];
    const onCount = devs.filter((d) => d.online).length;
    const unusedCount = devs.filter((d) => !d.used).length;
    const selCount = devs.filter((d) => fbState.selectedDeviceKeys.has(fbDeviceKey(d))).length;
    sumEl.textContent = `${devs.length} phones (${onCount} online, ${unusedCount} unused) • ${selCount} selected`;
  }

  function renderFbExtractedDevices() {
    const listEl = document.getElementById('fb-extracted-list');
    const toolbarEl = document.getElementById('fb-extracted-toolbar');
    const devs = fbState.devices || [];
    updateFbExtractedSummary();
    if (!listEl) return;
    if (devs.length === 0) {
      listEl.classList.add('hidden');
      if (toolbarEl) toolbarEl.classList.add('hidden');
      listEl.innerHTML = '';
      return;
    }
    if (toolbarEl) toolbarEl.classList.remove('hidden');
    listEl.classList.remove('hidden');

    const filtered = getFilteredFbDevices();
    const preview = filtered.slice(0, 400);
    if (filtered.length === 0) {
      listEl.innerHTML = '<div class="muted small">No extracted numbers match your filter.</div>';
      return;
    }

    listEl.innerHTML =
      preview
        .map((d) => {
          const dKey = fbDeviceKey(d);
          const isChecked = fbState.selectedDeviceKeys.has(dKey) ? 'checked' : '';
          const g3qBadge = d.priorG3qSms ? '<span class="badge badge-success">G3Q SMS</span>' : '';
          const srcBadge = d.source === 'sms' ? '<span class="badge">SMS</span>' : '<span class="badge">SIM</span>';
          const stBadge = d.online
            ? '<span class="badge badge-success">ONLINE</span>'
            : '<span class="badge">OFF</span>';
          const usedBadge = d.used ? '<span class="badge badge-warn">USED</span>' : '';
          return `
            <label class="account-item" style="display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:12px;cursor:pointer;">
              <span style="display:flex;align-items:center;gap:6px;min-width:0;">
                <input type="checkbox" class="chk-fb-device" data-key="${esc(dKey)}" ${isChecked} />
                <span style="font-family:monospace;">+91 ${esc(d.phone)}</span>
              </span>
              <span style="display:flex;align-items:center;gap:4px;">${g3qBadge}${srcBadge}${stBadge}${usedBadge}</span>
            </label>
          `;
        })
        .join('') +
      (filtered.length > preview.length
        ? `<div class="muted small" style="padding:4px 6px;">Showing first ${preview.length} of ${filtered.length} matching numbers — Select All selects all ${filtered.length}.</div>`
        : '');

    listEl.querySelectorAll('.chk-fb-device').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        const k = e.target.dataset.key;
        if (e.target.checked) fbState.selectedDeviceKeys.add(k);
        else fbState.selectedDeviceKeys.delete(k);
        updateFbExtractedSummary();
      });
    });
  }

  function renderFbRun() {
    const panel = document.getElementById('fb-live-panel');
    const statusEl = document.getElementById('fb-run-status');
    const pillsEl = document.getElementById('fb-stats-pills');
    const workersEl = document.getElementById('fb-workers-list');
    const logsEl = document.getElementById('fb-logs-box');
    const btnStart = document.getElementById('btn-fb-start');
    const btnLoginSave = document.getElementById('btn-fb-login-save');
    const btnStop = document.getElementById('btn-fb-stop');
    const r = fbState.run;
    if (!r || !panel) return;

    panel.classList.remove('hidden');
    const isRunning = r.status === 'running';
    if (btnStart) btnStart.classList.toggle('hidden', isRunning);
    if (btnLoginSave) btnLoginSave.classList.toggle('hidden', isRunning);
    if (btnStop) btnStop.classList.toggle('hidden', !isRunning);
    if (statusEl) {
      const workerCount = (r.workers || []).length || r.config?.concurrency || 0;
      statusEl.textContent = isRunning && workerCount > 0 ? `${r.status} • ${workerCount} workers` : r.status;
    }

    const st = r.stats || {};
    if (pillsEl) {
      pillsEl.innerHTML = [
        `<span class="badge">Processed: ${st.processed || 0}/${st.total || 0}</span>`,
        `<span class="badge badge-success">Success: ${st.success || 0}</span>`,
        `<span class="badge badge-success">Saved: ${st.sessionsSaved || 0}</span>`,
        `<span class="badge">Cycles: ${st.cyclesCompleted || 0}</span>`,
        `<span class="badge">Reg: ${st.registered || 0}</span>`,
        `<span class="badge">Quiz: ${st.quizCompleted || 0}</span>`,
        `<span class="badge">Del: ${st.deleted || 0}</span>`,
        `<span class="badge badge-warn">Timeout: ${st.otpTimeout || 0}</span>`,
        `<span class="badge badge-danger">Failed: ${st.failed || 0}</span>`,
      ].join(' ');
    }

    if (workersEl) {
      workersEl.innerHTML = (r.workers || [])
        .map(
          (w) => `
          <div class="account-item" style="display:flex;justify-content:space-between;align-items:center;font-size:12px;">
            <strong>W${w.workerId} ${w.phone ? esc(w.phone) : ''}</strong>
            <span class="muted">${esc(w.message || '')}</span>
          </div>`
        )
        .join('');
    }

    if (logsEl) {
      logsEl.textContent = (r.logs || [])
        .map((l) => `[${new Date(l.ts).toLocaleTimeString()}] ${l.message}`)
        .join('\n');
      logsEl.scrollTop = logsEl.scrollHeight;
    }
  }

  function connectFbStream(runId) {
    closeFbStreams();
    const es = new EventSource(`/api/firebase/run?runId=${encodeURIComponent(runId)}&stream=1`);
    fbState.eventSource = es;
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'init' && msg.state) {
          fbState.run = msg.state;
          renderFbRun();
          return;
        } else if (fbState.run) {
          if (msg.type === 'worker') {
            const idx = (fbState.run.workers || []).findIndex((w) => w.workerId === msg.worker.workerId);
            if (idx >= 0) fbState.run.workers[idx] = msg.worker;
            if (msg.stats) fbState.run.stats = msg.stats;
          } else if (msg.type === 'account_saved') {
            if (msg.stats) fbState.run.stats = msg.stats;
            scheduleFbAccountsRefresh();
          } else if (msg.type === 'stats' && msg.stats) {
            fbState.run.stats = msg.stats;
          } else if (msg.type === 'log') {
            fbState.run.logs = [...(fbState.run.logs || []), msg].slice(-120);
          } else if (msg.type === 'done') {
            fbState.run.status = msg.status;
            fbState.run.stats = msg.stats;
            closeFbStreams();
            loadSavedAccounts();
            refreshDashboardData();
            renderFbRun();
            return;
          }
        }
        scheduleFbRunRender();
      } catch {}
    };
    es.onerror = () => {
      if (fbState.eventSource) {
        fbState.eventSource.close();
        fbState.eventSource = null;
      }
      if (!fbState.pollTimerId && fbState.run?.runId === runId && fbState.run?.status === 'running') {
        fbState.pollTimerId = setInterval(async () => {
          try {
            const st = await fetch(`/api/firebase/run?runId=${encodeURIComponent(runId)}`).then((r) => r.json());
            if (st?.success && st.run) {
              fbState.run = st.run;
              if (st.usedCount != null) {
                fbState.usedCount = st.usedCount;
                renderFbPanels();
              }
              renderFbRun();
              loadSavedAccounts();
              if (st.run.status !== 'running') {
                closeFbStreams();
                refreshDashboardData();
              }
            }
          } catch {
            // Keep polling briefly on transient network hiccup
          }
        }, 1200);
      }
    };
  }

  async function loadFirebaseState() {
    try {
      const [pRes, rRes] = await Promise.all([
        fetch('/api/firebase/panels').then((r) => r.json()),
        fetch('/api/firebase/run').then((r) => r.json()),
      ]);
      if (pRes?.success) {
        fbState.panels = pRes.panels || [];
        fbState.usedCount = pRes.usedCount || 0;
        fbState.selectedUrls = new Set(fbState.panels.filter((p) => p.status === 'alive').map((p) => p.url));
        renderFbPanels();
      }
      if (rRes?.success && rRes.run) {
        fbState.run = rRes.run;
        renderFbRun();
        if (rRes.run.status === 'running') {
          connectFbStream(rRes.run.runId);
        }
      }
    } catch {}
  }

  document.getElementById('btn-fb-panels-all')?.addEventListener('click', () => {
    fbState.selectedUrls = new Set(fbState.panels.map((p) => p.url));
    renderFbPanels();
  });
  document.getElementById('btn-fb-panels-alive')?.addEventListener('click', () => {
    fbState.selectedUrls = new Set(fbState.panels.filter((p) => p.status === 'alive').map((p) => p.url));
    renderFbPanels();
  });
  document.getElementById('btn-fb-panels-invert')?.addEventListener('click', () => {
    for (const p of fbState.panels) {
      if (fbState.selectedUrls.has(p.url)) fbState.selectedUrls.delete(p.url);
      else fbState.selectedUrls.add(p.url);
    }
    renderFbPanels();
  });
  document.getElementById('btn-fb-panels-clear')?.addEventListener('click', () => {
    fbState.selectedUrls.clear();
    renderFbPanels();
  });

  document.getElementById('input-fb-dev-filter')?.addEventListener('input', (e) => {
    fbState.deviceFilter = e.target.value || '';
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-all')?.addEventListener('click', () => {
    for (const d of getFilteredFbDevices()) {
      fbState.selectedDeviceKeys.add(fbDeviceKey(d));
    }
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-unused')?.addEventListener('click', () => {
    fbState.selectedDeviceKeys = new Set(
      getFilteredFbDevices().filter((d) => !d.used).map(fbDeviceKey)
    );
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-online')?.addEventListener('click', () => {
    fbState.selectedDeviceKeys = new Set(
      getFilteredFbDevices().filter((d) => d.online).map(fbDeviceKey)
    );
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-best')?.addEventListener('click', () => {
    fbState.selectedDeviceKeys = new Set(
      getFilteredFbDevices().filter((d) => d.online && !d.used).map(fbDeviceKey)
    );
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-invert')?.addEventListener('click', () => {
    for (const d of getFilteredFbDevices()) {
      const k = fbDeviceKey(d);
      if (fbState.selectedDeviceKeys.has(k)) fbState.selectedDeviceKeys.delete(k);
      else fbState.selectedDeviceKeys.add(k);
    }
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-clear')?.addEventListener('click', () => {
    fbState.selectedDeviceKeys.clear();
    renderFbExtractedDevices();
  });
  document.getElementById('btn-fb-dev-copy')?.addEventListener('click', (e) => {
    const selectedNums = (fbState.devices || [])
      .filter((d) => fbState.selectedDeviceKeys.has(fbDeviceKey(d)))
      .map((d) => d.phone)
      .filter(Boolean);
    if (selectedNums.length === 0) {
      showAlert('No extracted phones selected to copy.', 'error');
      return;
    }
    copyTextWithFeedback(selectedNums.join('\n'), e.currentTarget, `Copied ${selectedNums.length} ✓`);
  });

  const btnFbScan = document.getElementById('btn-fb-scan');
  if (btnFbScan) {
    btnFbScan.addEventListener('click', async () => {
      const urlsText = document.getElementById('textarea-fb-panels')?.value || '';
      if (!urlsText.trim()) return showAlert('Paste at least one Firebase URL.', 'error');
      const orig = btnFbScan.textContent;
      btnFbScan.disabled = true;
      btnFbScan.textContent = 'Scanning...';
      try {
        const res = await apiJson('/api/firebase/panels', {
          method: 'POST',
          body: JSON.stringify({ action: 'scan', urlsText }),
        });
        fbState.panels = res.panels || [];
        fbState.selectedUrls = new Set(fbState.panels.filter((p) => p.status === 'alive').map((p) => p.url));
        document.getElementById('textarea-fb-panels').value = '';
        renderFbPanels();
        showAlert(`Scanned ${res.scannedCount} panel(s): ${res.aliveCount} alive.`, 'success');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btnFbScan.disabled = false;
        btnFbScan.textContent = orig;
      }
    });
  }

  const btnFbRescan = document.getElementById('btn-fb-rescan');
  if (btnFbRescan) {
    btnFbRescan.addEventListener('click', async () => {
      const orig = btnFbRescan.textContent;
      btnFbRescan.disabled = true;
      btnFbRescan.textContent = 'Rescanning...';
      try {
        const res = await apiJson('/api/firebase/panels', {
          method: 'POST',
          body: JSON.stringify({ action: 'rescan' }),
        });
        fbState.panels = res.panels || [];
        if (res.usedCount != null) fbState.usedCount = res.usedCount;
        fbState.selectedUrls = new Set(fbState.panels.filter((p) => p.status === 'alive').map((p) => p.url));
        renderFbPanels();
        showAlert(`Rescanned ${fbState.panels.length} panel(s): ${res.aliveCount ?? fbState.selectedUrls.size} alive.`, 'info');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btnFbRescan.disabled = false;
        btnFbRescan.textContent = orig;
      }
    });
  }

  const btnFbCleanDead = document.getElementById('btn-fb-clean-dead');
  if (btnFbCleanDead) {
    btnFbCleanDead.addEventListener('click', async () => {
      btnFbCleanDead.disabled = true;
      try {
        const res = await apiJson('/api/firebase/panels', {
          method: 'DELETE',
          body: JSON.stringify({ clearDead: true }),
        });
        fbState.panels = res.panels || [];
        const aliveSet = new Set(fbState.panels.map((p) => p.url));
        fbState.selectedUrls = new Set(Array.from(fbState.selectedUrls).filter((u) => aliveSet.has(u)));
        renderFbPanels();
        showAlert(`Kept ${fbState.panels.length} alive Firebase panel(s).`, 'info');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btnFbCleanDead.disabled = false;
      }
    });
  }

  async function extractFbPanelDevices({ g3qSmsOnly = false, buttonEl = null, busyLabel = 'Extracting...' } = {}) {
    const urls = Array.from(fbState.selectedUrls);
    if (urls.length === 0) return showAlert('Select at least one Firebase panel.', 'error');
    const orig = buttonEl ? buttonEl.textContent : '';
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = busyLabel;
    }
    try {
      const res = await apiJson('/api/firebase/devices', {
        method: 'POST',
        body: JSON.stringify({ urls, smsFallback: true, g3qSmsOnly }),
      });
      fbState.devices = res.devices || [];
      fbState.selectedDeviceKeys = new Set(fbState.devices.map(fbDeviceKey));
      if (g3qSmsOnly && fbState.devices.length > 0) {
        const chkIgn = document.getElementById('chk-fb-ignore-used');
        if (chkIgn) chkIgn.checked = true;
      }
      renderFbExtractedDevices();
      const warnPart = Array.isArray(res.failedPanels) && res.failedPanels.length > 0
        ? ` (${res.failedPanels.length} panel timed out)`
        : '';
      if (g3qSmsOnly) {
        showAlert(
          res.totalDevices > 0
            ? `Found ${res.totalDevices} device(s) with prior G3Q SMS (${res.onlineCount} online)! "Ignore used history" is checked — click "Just Login & Save Sessions" to recover them.${warnPart}`
            : `No prior G3Q SMS found on the selected panels${warnPart}.`,
          res.totalDevices > 0 ? 'success' : 'info'
        );
      } else {
        showAlert(`Extracted ${res.totalDevices} unique phone(s)${warnPart}.`, res.totalDevices > 0 ? 'success' : 'info');
      }
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.textContent = orig;
      }
    }
  }

  const btnFbExtract = document.getElementById('btn-fb-extract');
  if (btnFbExtract) {
    btnFbExtract.addEventListener('click', () =>
      extractFbPanelDevices({ g3qSmsOnly: false, buttonEl: btnFbExtract, busyLabel: 'Extracting...' })
    );
  }

  const btnFbRecoverG3q = document.getElementById('btn-fb-recover-g3q');
  if (btnFbRecoverG3q) {
    btnFbRecoverG3q.addEventListener('click', () =>
      extractFbPanelDevices({ g3qSmsOnly: true, buttonEl: btnFbRecoverG3q, busyLabel: 'Scanning G3Q SMS...' })
    );
  }

  const selFbQuizMode = document.getElementById('select-fb-quiz-mode');
  const selFbCycles = document.getElementById('select-fb-cycles');
  const chkFbAutoDel = document.getElementById('chk-fb-autodelete');
  if (selFbQuizMode && chkFbAutoDel && selFbCycles) {
    selFbQuizMode.addEventListener('change', () => {
      if (selFbQuizMode.value === 'none') {
        chkFbAutoDel.checked = false;
        selFbCycles.value = '1';
      }
    });
    chkFbAutoDel.addEventListener('change', () => {
      if (chkFbAutoDel.checked && Number(selFbCycles.value) <= 1 && selFbQuizMode.value !== 'none') {
        selFbCycles.value = '3';
      }
    });
    selFbCycles.addEventListener('change', () => {
      if (Number(selFbCycles.value) > 1) {
        chkFbAutoDel.checked = true;
      }
    });
  }

  async function startFirebaseEngineRun({ modeOverride = null, buttonEl = null, busyLabel = 'Starting...' } = {}) {
    const orig = buttonEl ? buttonEl.textContent : '';
    if (buttonEl) {
      buttonEl.disabled = true;
      buttonEl.textContent = busyLabel;
    }
    try {
      if (fbState.devices.length === 0 && fbState.selectedUrls.size > 0) {
        const ext = await apiJson('/api/firebase/devices', {
          method: 'POST',
          body: JSON.stringify({ urls: Array.from(fbState.selectedUrls), smsFallback: true }),
        });
        fbState.devices = ext.devices || [];
        fbState.selectedDeviceKeys = new Set(fbState.devices.map(fbDeviceKey));
        renderFbExtractedDevices();
      }
      if (fbState.devices.length === 0) {
        return showAlert('Extract devices from a Firebase panel first.', 'error');
      }

      const selectedDevs = fbState.devices.filter((d) => fbState.selectedDeviceKeys.has(fbDeviceKey(d)));
      if (selectedDevs.length === 0) {
        return showAlert('Select at least one extracted phone number (or click Select All).', 'error');
      }

      const isLoginSaveOnly = modeOverride === 'login_save';
      const uiQuizMode = document.getElementById('select-fb-quiz-mode')?.value || 'fast';
      const quizMode = isLoginSaveOnly ? 'none' : uiQuizMode;
      const cyclesVal = isLoginSaveOnly ? 1 : (Number(document.getElementById('select-fb-cycles')?.value) || 1);
      const autoDel = isLoginSaveOnly
        ? false
        : (Boolean(document.getElementById('chk-fb-autodelete')?.checked) || cyclesVal > 1);

      const res = await apiJson('/api/firebase/run', {
        method: 'POST',
        body: JSON.stringify({
          action: 'start',
          devices: selectedDevs,
          concurrency: Number(document.getElementById('input-fb-workers')?.value) || 25,
          targetSuccess: Number(document.getElementById('input-fb-target')?.value) || 0,
          otpTimeoutSec: Number(document.getElementById('input-fb-timeout')?.value) || 30,
          signupRole: document.getElementById('select-fb-role')?.value || 'college',
          quizMode,
          language: document.getElementById('select-fb-lang')?.value || 'en',
          autoDeleteAfter: autoDel,
          cyclesPerNumber: cyclesVal,
          ignoreUsed: Boolean(document.getElementById('chk-fb-ignore-used')?.checked),
          saveSession: isLoginSaveOnly || quizMode === 'none',
          saveExistingDirectly: Boolean(document.getElementById('chk-fb-save-existing')?.checked),
        }),
      });
      fbState.run = res.run;
      renderFbRun();
      connectFbStream(res.run.runId);
    } catch (err) {
      showAlert(err.message, 'error');
    } finally {
      if (buttonEl) {
        buttonEl.disabled = false;
        buttonEl.textContent = orig;
      }
    }
  }

  const btnFbStart = document.getElementById('btn-fb-start');
  if (btnFbStart) {
    btnFbStart.addEventListener('click', () =>
      startFirebaseEngineRun({ buttonEl: btnFbStart, busyLabel: 'Starting...' })
    );
  }

  const btnFbLoginSave = document.getElementById('btn-fb-login-save');
  if (btnFbLoginSave) {
    btnFbLoginSave.addEventListener('click', () =>
      startFirebaseEngineRun({
        modeOverride: 'login_save',
        buttonEl: btnFbLoginSave,
        busyLabel: 'Logging In & Saving...',
      })
    );
  }

  const btnFbStop = document.getElementById('btn-fb-stop');
  if (btnFbStop) {
    btnFbStop.addEventListener('click', async () => {
      if (!fbState.run?.runId) return;
      btnFbStop.disabled = true;
      try {
        await apiJson('/api/firebase/run', {
          method: 'POST',
          body: JSON.stringify({ action: 'stop', runId: fbState.run.runId }),
        });
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btnFbStop.disabled = false;
      }
    });
  }

  const btnFbClearUsed = document.getElementById('btn-fb-clear-used');
  if (btnFbClearUsed) {
    btnFbClearUsed.addEventListener('click', async () => {
      btnFbClearUsed.disabled = true;
      try {
        await apiJson('/api/firebase/run', {
          method: 'POST',
          body: JSON.stringify({ action: 'clear_used' }),
        });
        fbState.usedCount = 0;
        fbState.devices = fbState.devices.map((d) => ({ ...d, used: false }));
        renderFbPanels();
        renderFbExtractedDevices();
        showAlert('Cleared Firebase used numbers history.', 'info');
      } catch (err) {
        showAlert(err.message, 'error');
      } finally {
        btnFbClearUsed.disabled = false;
      }
    });
  }

  // Boot
  loadSessionAccountsFromTab();
  connectSmsWebhookEvents();
  loadFirebaseState();
  setStep('mobile');
  refreshDashboardData();
})();
