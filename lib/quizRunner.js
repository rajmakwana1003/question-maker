'use strict';

const {
  createDeviceProfile,
  decodeJwtPayload,
  maskMobile,
  isDeletedAccountError,
} = require('./g3qClient');
const {
  chooseAnswerForQuestion,
  extractServerAnswer,
  extractAnswerLabels,
  formatAnswerText,
} = require('./questionSolver');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractWeekNumber(sessionObj) {
  if (!sessionObj || sessionObj.week == null) return null;
  if (typeof sessionObj.week === 'object') {
    return Number(sessionObj.week.id) || null;
  }
  return Number(sessionObj.week) || null;
}

function buildCapturedEntry(rawQuestion, meta = {}) {
  const canonicalAnswer = extractServerAnswer(rawQuestion);
  const answerLabels =
    canonicalAnswer != null ? extractAnswerLabels(rawQuestion, canonicalAnswer) : null;
  const answerText = formatAnswerText(answerLabels, canonicalAnswer);

  return {
    id: String(rawQuestion.id || ''),
    order: rawQuestion.order != null ? Number(rawQuestion.order) : (meta.order ?? null),
    type: String(rawQuestion.type || 'single_choice'),
    department: rawQuestion.department || '',
    question: String(rawQuestion.question || rawQuestion.prompt || ''),
    options: rawQuestion.options ?? null,
    targets: rawQuestion.targets ?? rawQuestion.left ?? null,
    bg: rawQuestion.bg || null,
    backgroundStyle: rawQuestion.backgroundStyle || null,
    answer: rawQuestion.answer || null,
    canonicalAnswer,
    answerLabels,
    answerText,
    explanation: rawQuestion.explanation || '',
    selectedAnswer: meta.selectedAnswer ?? null,
    answerSource: meta.answerSource || null,
    correct: typeof meta.correct === 'boolean' ? meta.correct : null,
    timeSpentMs: meta.timeSpentMs != null ? Number(meta.timeSpentMs) : null,
    capturedAt: meta.capturedAt || new Date().toISOString(),
  };
}

function mergeCapturedQuestion(sessionRecord, entry) {
  const idx = sessionRecord.questions.findIndex((q) => String(q.id) === String(entry.id));
  if (idx >= 0) {
    const prev = sessionRecord.questions[idx];
    sessionRecord.questions[idx] = {
      ...prev,
      ...entry,
      answer: entry.answer || prev.answer || null,
      canonicalAnswer: entry.canonicalAnswer ?? prev.canonicalAnswer ?? null,
      answerLabels: entry.answerLabels || prev.answerLabels || null,
      answerText: entry.answerText || prev.answerText || '',
      explanation: entry.explanation || prev.explanation || '',
      selectedAnswer: entry.selectedAnswer ?? prev.selectedAnswer ?? null,
      correct: entry.correct !== null ? entry.correct : prev.correct,
      timeSpentMs: entry.timeSpentMs ?? prev.timeSpentMs ?? null,
    };
    return sessionRecord.questions[idx];
  }
  sessionRecord.questions.push(entry);
  return entry;
}

async function persistQuestionEverywhere(storage, sessionState, rawQuestion, meta = {}) {
  const { sessionRecord, filePaths, mobile, language, week } = sessionState;
  const entry = buildCapturedEntry(rawQuestion, meta);
  const merged = mergeCapturedQuestion(sessionRecord, entry);

  const bankResult = await storage.upsertBankQuestion(rawQuestion, {
    language,
    week,
    sessionId: sessionRecord.sessionId,
    order: entry.order,
    incrementAskedCount: Boolean(meta.logAsked),
  });

  if (meta.logAsked) {
    await storage.appendAskedLog({
      stage: meta.stage || 'answered',
      sessionId: sessionRecord.sessionId,
      mobile,
      language,
      week,
      order: merged.order,
      questionId: merged.id,
      type: merged.type,
      department: merged.department,
      question: merged.question,
      options: merged.options,
      targets: merged.targets,
      selectedAnswer: merged.selectedAnswer,
      correct: merged.correct,
      officialAnswer: merged.answer,
      answerText: merged.answerText,
      explanation: merged.explanation,
      timeSpentMs: merged.timeSpentMs,
    });
  }

  await storage.writeSessionSnapshot(filePaths, sessionRecord);
  return {
    entry: merged,
    totalUniqueQuestions: bankResult?.totalUniqueQuestions ?? null,
    bankKey: bankResult?.key ?? null,
  };
}

async function initOrResumeSession({
  client,
  storage,
  token,
  user = null,
  mobile = '',
  language = 'en',
}) {
  if (!token) throw new Error('Authorization token is required to start quiz.');
  const deviceProfile = createDeviceProfile();
  const stickyProxy = client.proxyManager?.settings?.rotationMode === 'per_session'
    ? client.proxyManager.pickNextProxy()
    : null;
  const stickyProxyId = stickyProxy?.id || null;
  const jwt = decodeJwtPayload(token);

  let resolvedUser = user;
  if (!resolvedUser) {
    resolvedUser = await client.getMe(token).catch(() => ({
      id: jwt?.id || null,
      role: jwt?.role || 'citizen',
      name: 'Candidate',
    }));
  }

  let startRes = null;
  try {
    startRes = await client.startSession(token, { language, deviceProfile, stickyProxyId });
  } catch (err) {
    const msgLower = String(err.message || '').toLowerCase();
    const looksAlready =
      err.status === 400 ||
      msgLower.includes('already') ||
      msgLower.includes('participat') ||
      msgLower.includes('completed');

    if (looksAlready) {
      const current = await client.getCurrentSession(token).catch(() => null);
      const currSession = current?.session || null;
      if (currSession && currSession.status === 'submitted') {
        const wk = extractWeekNumber(currSession) || current?.currentWeek || '';
        return {
          alreadyPlayed: true,
          message: `Account already completed Week ${wk || ''} quiz (${currSession.correctCount ?? '?'}/${currSession.questionCount ?? 15}).`,
          session: currSession,
          user: resolvedUser,
        };
      }
      if (!currSession || currSession.status !== 'in_progress') {
        throw err;
      }
      startRes = currSession;
    } else {
      throw err;
    }
  }

  const sessionId = startRes?.sessionId;
  if (!sessionId) {
    throw new Error('G3Q API did not return a valid sessionId.');
  }

  if (startRes?.status === 'submitted') {
    const wk = extractWeekNumber(startRes) || '';
    return {
      alreadyPlayed: true,
      message: `Account already completed Week ${wk || ''} quiz (${startRes.correctCount ?? '?'}/${startRes.questionCount ?? 15}).`,
      session: startRes,
      user: resolvedUser,
    };
  }

  const openRes = await client.openSession(token, sessionId, { deviceProfile, stickyProxyId }).catch(() => null);
  const sessionDetails = await client.getSession(token, sessionId, { deviceProfile, stickyProxyId }).catch(() => null);

  if (sessionDetails?.status === 'submitted') {
    const wk = extractWeekNumber(sessionDetails) || extractWeekNumber(startRes) || '';
    return {
      alreadyPlayed: true,
      message: `Account already completed Week ${wk || ''} quiz.`,
      session: sessionDetails,
      user: resolvedUser,
    };
  }

  const startedAt =
    Number(sessionDetails?.startedAt || openRes?.startedAt || startRes?.startedAt) || Date.now();
  const week = extractWeekNumber(sessionDetails) || extractWeekNumber(openRes) || extractWeekNumber(startRes);
  const questionCount = Number(sessionDetails?.questionCount || openRes?.questionCount || startRes?.questionCount) || 15;
  const quizTitle = sessionDetails?.quizTitle || openRes?.quizTitle || startRes?.quizTitle || `G3Q Quiz${week ? ` - Week ${week}` : ''}`;
  const quizSubtitle = sessionDetails?.quizSubtitle || startRes?.quizSubtitle || '';

  const maskedMob = maskMobile(mobile || resolvedUser?.mobile);
  const filePaths = storage.createSessionFilePaths(sessionId, mobile || resolvedUser?.mobile, startedAt);
  // Store strictly anonymized user summary in session files so shared question files never leak personal info
  const sessionRecord = {
    sessionId,
    quizTitle,
    quizSubtitle,
    week,
    language,
    mobile: maskedMob,
    user: {
      name: 'Candidate',
      role: resolvedUser?.role || 'citizen',
    },
    startedAt,
    startedAtIso: new Date(startedAt).toISOString(),
    completedAt: null,
    status: 'in_progress',
    questionCount,
    correctCount: null,
    wrongCount: null,
    percentage: null,
    totalTimeMs: null,
    certificateId: null,
    submitWarning: null,
    questions: [],
  };

  const answersMap = { ...(sessionDetails?.progress?.answers || {}) };
  const timingsMap = { ...(sessionDetails?.progress?.timings || {}) };
  const pendingQueue = [];

  if (Array.isArray(sessionDetails?.questions)) {
    for (const q of sessionDetails.questions) {
      if (!q || !q.id) continue;
      const qId = String(q.id);
      const existingAns = answersMap[qId];
      const existingTime = timingsMap[qId];
      await persistQuestionEverywhere(
        storage,
        { sessionRecord, filePaths, mobile: sessionRecord.mobile, language, week },
        q,
        {
          selectedAnswer: existingAns ?? null,
          timeSpentMs: existingTime ?? null,
          stage: existingAns !== undefined ? 'resumed_answered' : 'asked',
          logAsked: false,
        }
      );
      if (existingAns === undefined && existingTime === undefined) {
        pendingQueue.push(q);
      }
    }
  }

  await storage.writeSessionSnapshot(filePaths, sessionRecord);

  return {
    alreadyPlayed: false,
    sessionId,
    deviceProfile,
    stickyProxyId,
    sessionRecord,
    filePaths,
    answersMap,
    timingsMap,
    pendingQueue,
    mobile: sessionRecord.mobile,
    rawMobile: mobile || resolvedUser?.mobile || '',
    language,
    week,
    startedAt,
    questionCount,
    user: resolvedUser,
  };
}

async function submitQuestionAnswer({
  client,
  storage,
  sessionState,
  token,
  question,
  selectedAnswer,
  timeSpentMs,
  answerSource = 'manual',
}) {
  const { sessionId, deviceProfile, stickyProxyId, sessionRecord, filePaths, answersMap, timingsMap, mobile, language, week } =
    sessionState;
  const qId = String(question.id);
  const safeTimeMs = Math.max(150, Math.round(Number(timeSpentMs) || 1200));

  const progressRes = await client.saveQuestionProgress(
    token,
    sessionId,
    qId,
    selectedAnswer,
    safeTimeMs,
    { deviceProfile, stickyProxyId }
  );

  const serverQuestion = progressRes?.question || question;
  const finalSelected = progressRes?.selectedAnswer ?? selectedAnswer;
  const finalTimeMs = Number(progressRes?.timeSpentMs ?? safeTimeMs);

  answersMap[qId] = finalSelected;
  timingsMap[qId] = finalTimeMs;

  const saved = await persistQuestionEverywhere(
    storage,
    { sessionRecord, filePaths, mobile, language, week },
    serverQuestion,
    {
      selectedAnswer: finalSelected,
      answerSource,
      correct: typeof progressRes?.correct === 'boolean' ? progressRes.correct : null,
      timeSpentMs: finalTimeMs,
      stage: 'answered',
      logAsked: true,
    }
  );

  return {
    progressRes,
    savedEntry: saved.entry,
    totalUniqueQuestions: saved.totalUniqueQuestions,
    finished: progressRes?.finished || null,
  };
}

async function finalizeAndSubmitSession({
  client,
  storage,
  sessionState,
  token,
  finishedHint = null,
  pacingMode = 'fast',
  onEvent = null,
  signal = null,
}) {
  const { sessionId, deviceProfile, stickyProxyId, sessionRecord, filePaths, answersMap, timingsMap, startedAt } = sessionState;
  let finalData = finishedHint;

  if (!finalData) {
    if (pacingMode === 'safe50s') {
      const targetElapsed = 50050;
      const remaining = startedAt + targetElapsed - Date.now();
      if (remaining > 0 && !signal?.aborted) {
        if (onEvent) {
          onEvent({
            type: 'waiting_submit',
            waitMs: remaining,
            message: `Waiting ${(remaining / 1000).toFixed(1)}s for 50.02s safe submission window...`,
          });
        }
        await sleep(remaining);
      }
    }

    try {
      finalData = await client.submitSession(token, sessionId, {
        answers: answersMap,
        timings: timingsMap,
        startedAt,
        abandoned: false,
        deviceProfile,
        stickyProxyId,
      });
    } catch (err) {
      const msgLower = String(err.message || '').toLowerCase();
      const looksTimingReject =
        err.status === 400 &&
        (msgLower.includes('50') || msgLower.includes('fast') || msgLower.includes('time') || msgLower.includes('second'));

      if (looksTimingReject && !signal?.aborted) {
        const remaining = Math.max(0, startedAt + 50080 - Date.now());
        if (remaining > 0 && remaining <= 55000) {
          if (onEvent) {
            onEvent({
              type: 'waiting_submit',
              waitMs: remaining,
              message: `Server requested minimum quiz duration; waiting ${(remaining / 1000).toFixed(1)}s before final submit...`,
            });
          }
          await sleep(remaining);
          try {
            finalData = await client.submitSession(token, sessionId, {
              answers: answersMap,
              timings: timingsMap,
              startedAt,
              abandoned: false,
              deviceProfile,
              stickyProxyId,
            });
          } catch (retryErr) {
            sessionRecord.submitWarning = retryErr.message || 'Submit failed after timing wait; all questions are safely saved.';
          }
        } else {
          sessionRecord.submitWarning = err.message || 'Submit returned error; all asked questions are safely saved.';
        }
      } else {
        sessionRecord.submitWarning = err.message || 'Submit returned error; all asked questions are safely saved.';
      }
    }
  }

  if (finalData && (!finalData.certificateId || finalData.correctCount === undefined)) {
    const resultExtra = await client.getSessionResult(token, sessionId, { deviceProfile, stickyProxyId }).catch(() => null);
    if (resultExtra) {
      finalData = { ...resultExtra, ...finalData };
    }
  }

  const localCorrect = sessionRecord.questions.filter((q) => q.correct === true).length;
  const localWrong = sessionRecord.questions.filter((q) => q.correct === false).length;
  const answeredTotal = sessionRecord.questions.length;

  sessionRecord.status = finalData?.status || (sessionRecord.submitWarning ? 'captured_unsubmitted' : 'submitted');
  sessionRecord.completedAt = finalData?.completedAt || Date.now();
  sessionRecord.correctCount = finalData?.correctCount ?? localCorrect;
  sessionRecord.wrongCount = finalData?.wrongCount ?? localWrong;
  sessionRecord.percentage =
    finalData?.percentage ?? (answeredTotal > 0 ? Math.round((localCorrect / answeredTotal) * 100) : 0);
  sessionRecord.totalTimeMs =
    finalData?.totalTimeMs ??
    Object.values(timingsMap).reduce((sum, n) => sum + (Number(n) || 0), 0);
  sessionRecord.certificateId = finalData?.certificateId || null;

  const finalSnapshot = await storage.writeSessionSnapshot(filePaths, sessionRecord);
  await storage.incrementAccountQuizCount({
    token,
    mobile: sessionState.mobile,
    id: sessionState.user?.id,
  });

  let usage = null;
  const playMobile = sessionState.rawMobile || '';
  if (playMobile && typeof storage.recordNumberPlay === 'function') {
    usage = await storage.recordNumberPlay(playMobile).catch(() => null);
  }

  return {
    sessionRecord: finalSnapshot,
    filePaths,
    usage,
  };
}

/**
 * Automatically starts/resumes a quiz, captures all asked questions,
 * submits valid answers to reveal official answers/explanations,
 * saves every question to disk immediately, and submits the session.
 */
async function runAutoQuiz({
  client,
  storage,
  token,
  user = null,
  mobile = '',
  language = 'en',
  pacingMode = 'fast',
  perQuestionDelayMs = null,
  existingSessionState = null,
  autoDeleteAfter = false,
  onEvent = null,
  signal = null,
}) {
  const emit = (ev) => {
    if (typeof onEvent === 'function') {
      try {
        onEvent(ev);
      } catch {
        // Ignore listener errors
      }
    }
  };

  const effectiveMobile = mobile || existingSessionState?.rawMobile || user?.mobile || '';

  let sessionState = existingSessionState;
  if (!sessionState) {
    emit({ type: 'status', message: 'Starting quiz session...' });
    try {
      sessionState = await initOrResumeSession({
        client,
        storage,
        token,
        user,
        mobile,
        language,
      });
    } catch (initErr) {
      if (isDeletedAccountError(initErr) && typeof storage.removeAccount === 'function') {
        await storage.removeAccount({ token, id: user?.id }).catch(() => false);
      }
      throw initErr;
    }
  }

  if (sessionState.alreadyPlayed) {
    const usage =
      effectiveMobile && typeof storage.getNumberUsage === 'function'
        ? await storage.getNumberUsage(effectiveMobile).catch(() => null)
        : null;
    emit({
      type: 'already_played',
      message: sessionState.message,
      session: sessionState.session,
      usage,
    });
    return {
      alreadyPlayed: true,
      message: sessionState.message,
      session: sessionState.session,
      usage,
    };
  }

  const { sessionId, deviceProfile, stickyProxyId, sessionRecord, filePaths, pendingQueue, questionCount } = sessionState;
  const activeLanguage = sessionState.language || language || 'en';
  const defaultDelay =
    perQuestionDelayMs != null
      ? Math.max(0, Number(perQuestionDelayMs))
      : pacingMode === 'safe50s'
      ? 3200
      : 850;

  emit({
    type: 'session_started',
    sessionId,
    quizTitle: sessionRecord.quizTitle,
    week: sessionRecord.week,
    language: activeLanguage,
    questionCount,
    fingerprint: deviceProfile?.fingerprint || null,
    proxyUsed: client.lastRequestMeta?.proxyUsed || null,
    jsonPath: filePaths.jsonPath,
    txtPath: filePaths.txtPath,
    bankPath: storage.bankPath,
  });

  const seenQuestionIds = new Set(
    sessionRecord.questions
      .filter((q) => sessionState.answersMap[String(q.id)] !== undefined)
      .map((q) => String(q.id))
  );

  let finishedHint = null;
  const maxSteps = questionCount + 5;

  for (let step = 0; step < maxSteps; step++) {
    if (signal?.aborted) {
      sessionRecord.status = 'stopped_partial';
      await storage.writeSessionSnapshot(filePaths, sessionRecord);
      throw new Error('Quiz run was cancelled by user; all asked questions so far were saved.');
    }

    let currentQ = null;
    if (pendingQueue.length > 0) {
      currentQ = pendingQueue.shift();
    } else {
      const nextRes = await client.nextQuestion(token, sessionId, { deviceProfile, stickyProxyId });
      if (nextRes?.finished) {
        finishedHint = nextRes.finished;
        break;
      }
      if (nextRes?.done || !nextRes?.question) {
        break;
      }
      currentQ = nextRes.question;
    }

    const qId = String(currentQ.id || '');
    if (!qId || seenQuestionIds.has(qId)) {
      if (seenQuestionIds.size >= questionCount) break;
      continue;
    }
    seenQuestionIds.add(qId);

    // Save asked question immediately before answering
    await persistQuestionEverywhere(
      storage,
      { sessionRecord, filePaths, mobile: sessionState.mobile, language: activeLanguage, week: sessionState.week },
      currentQ,
      { stage: 'asked', logAsked: false }
    );

    emit({
      type: 'question_asked',
      order: currentQ.order || sessionRecord.questions.length,
      total: questionCount,
      question: currentQ,
    });

    const bank = await storage.getBank();
    const { answer: selectedAnswer, source: answerSource } = chooseAnswerForQuestion(
      currentQ,
      bank.questions,
      activeLanguage
    );

    if (defaultDelay > 0) {
      await sleep(defaultDelay);
    }

    const timeSpentMs = Math.max(950, defaultDelay + 250);
    const stepResult = await submitQuestionAnswer({
      client,
      storage,
      sessionState,
      token,
      question: currentQ,
      selectedAnswer,
      timeSpentMs,
      answerSource,
    });

    emit({
      type: 'question_saved',
      order: stepResult.savedEntry.order || sessionRecord.questions.length,
      total: questionCount,
      entry: stepResult.savedEntry,
      totalUniqueQuestions: stepResult.totalUniqueQuestions,
      proxyUsed: client.lastRequestMeta?.proxyUsed || null,
      jsonPath: filePaths.jsonPath,
      txtPath: filePaths.txtPath,
      bankPath: storage.bankPath,
    });

    if (stepResult.finished) {
      finishedHint = stepResult.finished;
      break;
    }
    if (seenQuestionIds.size >= questionCount) {
      break;
    }
  }

  const finalResult = await finalizeAndSubmitSession({
    client,
    storage,
    sessionState,
    token,
    finishedHint,
    pacingMode,
    onEvent: emit,
    signal,
  });

  let usageAfterRun = finalResult.usage || null;
  if (!usageAfterRun && effectiveMobile && typeof storage.getNumberUsage === 'function') {
    usageAfterRun = await storage.getNumberUsage(effectiveMobile).catch(() => null);
  }

  let accountDeleted = false;
  let deleteResult = null;

  if (autoDeleteAfter) {
    if (usageAfterRun?.tracked && usageAfterRun.limitReached) {
      deleteResult = {
        deleted: false,
        skippedLimit: true,
        message: `Delete limit reached (${usageAfterRun.deleteCount}/${usageAfterRun.maxDeletes}) for ${usageAfterRun.maskedMobile || 'this number'}. Account kept intact; all questions saved.`,
        usage: usageAfterRun,
      };
      emit({
        type: 'delete_skipped_limit',
        message: deleteResult.message,
        usage: usageAfterRun,
      });
    } else {
      emit({
        type: 'status',
        message: 'Questions saved. Deleting G3Q account (max 3 deletes per number)...',
      });
      try {
        const delRes = await client.deleteAccount(token, {
          consentAccepted: true,
          consentVersion: 'delete-v1',
          verifyFirst: false,
        });
        const [, deletedUsage] = await Promise.all([
          typeof storage.removeAccount === 'function'
            ? storage.removeAccount({ token, id: sessionState.user?.id || user?.id }).catch(() => false)
            : Promise.resolve(false),
          !delRes?.alreadyGone && effectiveMobile && typeof storage.recordNumberDelete === 'function'
            ? storage.recordNumberDelete(effectiveMobile).catch(() => usageAfterRun)
            : Promise.resolve(usageAfterRun),
        ]);
        usageAfterRun = deletedUsage;
        accountDeleted = true;
        deleteResult = {
          deleted: true,
          alreadyGone: Boolean(delRes?.alreadyGone),
          durationMs: delRes.durationMs ?? null,
          message: delRes.message || 'G3Q account deleted cleanly after saving quiz questions.',
          proxyUsed: delRes.proxyUsed || null,
          usage: usageAfterRun,
        };
        emit({
          type: 'account_deleted',
          durationMs: deleteResult.durationMs,
          message: deleteResult.message,
          proxyUsed: deleteResult.proxyUsed,
          usage: usageAfterRun,
        });
      } catch (delErr) {
        deleteResult = {
          deleted: false,
          error: delErr.message || 'Auto-delete failed.',
          status: delErr.status || null,
          usage: usageAfterRun,
        };
        emit({
          type: 'delete_failed',
          message: `${delErr.message || 'Auto-delete failed.'} (Questions are safely saved.)`,
          status: delErr.status || null,
          usage: usageAfterRun,
        });
      }
    }
  }

  const bankAfter = await storage.getBank();
  emit({
    type: 'completed',
    sessionRecord: finalResult.sessionRecord,
    jsonPath: finalResult.filePaths.jsonPath,
    txtPath: finalResult.filePaths.txtPath,
    bankPath: storage.bankPath,
    jsonlPath: storage.jsonlPath,
    totalUniqueQuestions: bankAfter.totalUniqueQuestions,
    usage: usageAfterRun,
    accountDeleted,
    deleteResult,
  });

  return {
    alreadyPlayed: false,
    sessionRecord: finalResult.sessionRecord,
    filePaths: finalResult.filePaths,
    totalUniqueQuestions: bankAfter.totalUniqueQuestions,
    usage: usageAfterRun,
    accountDeleted,
    deleteResult,
  };
}

module.exports = {
  initOrResumeSession,
  persistQuestionEverywhere,
  submitQuestionAnswer,
  finalizeAndSubmitSession,
  runAutoQuiz,
};
