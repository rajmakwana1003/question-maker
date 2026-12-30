'use strict';

const crypto = require('crypto');
const { extractTokenFromInput, maskMobile } = require('./g3qClient');
const { runAutoQuiz } = require('./quizRunner');

const MAX_CONCURRENCY = 50;

/**
 * Runs an async worker function across items using a bounded worker pool.
 */
async function runWithConcurrency(items, concurrency, workerFn, signal = null) {
  const limit = Math.min(Math.max(1, Number(concurrency) || 3), MAX_CONCURRENCY, Math.max(1, items.length));
  let cursor = 0;

  async function worker() {
    while (cursor < items.length) {
      if (signal?.aborted) break;
      const idx = cursor;
      cursor += 1;
      await workerFn(items[idx], idx);
    }
  }

  const workers = [];
  for (let i = 0; i < limit; i++) {
    workers.push(worker());
  }
  await Promise.all(workers);
}

/**
 * Creates a parallel multi-account quiz queue manager on top of G3QClient + Storage.
 */
function createBatchManager({ g3qClient, storage, resolveAuthTokenAndMeta }) {
  const activeBatches = new Map();

  function cleanupOldBatches() {
    const cutoff = Date.now() - 2 * 60 * 60 * 1000;
    for (const [id, b] of activeBatches.entries()) {
      if (b.finishedAt && b.finishedAt < cutoff) {
        activeBatches.delete(id);
      }
    }
  }

  function pushBatchEvent(batch, ev) {
    const stamped = { ts: Date.now(), ...ev };
    batch.events.push(stamped);
    if (batch.events.length > 500) {
      batch.events.shift();
    }
    for (const listener of batch.listeners) {
      try {
        listener(stamped);
      } catch {
        // Ignore closed SSE listener
      }
    }
  }

  function getBatchPublicState(batchId) {
    const b = activeBatches.get(batchId);
    if (!b) return null;
    return {
      batchId: b.batchId,
      status: b.status,
      startedAt: b.startedAt,
      finishedAt: b.finishedAt,
      concurrency: b.concurrency,
      language: b.language,
      pacingMode: b.pacingMode,
      autoDeleteAfter: b.autoDeleteAfter,
      total: b.total,
      completed: b.completed,
      alreadyPlayed: b.alreadyPlayed,
      failed: b.failed,
      deleted: b.deleted,
      totalUniqueQuestions: b.totalUniqueQuestions,
      items: b.items,
    };
  }

  function startBatch({
    items = [],
    concurrency = 3,
    language = 'en',
    pacingMode = 'fast',
    perQuestionDelayMs = null,
    autoDeleteAfter = false,
  }) {
    if (!Array.isArray(items) || items.length === 0) {
      const err = new Error('At least one account, cookie, or token is required to start a batch.');
      err.status = 400;
      throw err;
    }

    cleanupOldBatches();
    const batchId = crypto.randomUUID();
    const controller = new AbortController();
    const clampedConcurrency = Math.min(Math.max(1, Number(concurrency) || 3), MAX_CONCURRENCY);

    const publicItems = items.map((raw, idx) => {
      const displayLabel =
        raw?.label ||
        raw?.user?.name ||
        (raw?.mobile ? maskMobile(raw.mobile) : '') ||
        `Account #${idx + 1}`;
      return {
        index: idx,
        itemId: raw?.itemId || `item_${idx + 1}`,
        label: String(displayLabel),
        maskedMobile: raw?.mobile ? maskMobile(raw.mobile) : (raw?.user?.maskedMobile || '••••••'),
        status: 'queued',
        capturedCount: 0,
        questionCount: 15,
        score: null,
        percentage: null,
        accountDeleted: false,
        proxyUsed: null,
        message: 'Queued',
        error: null,
        durationMs: null,
      };
    });

    const batch = {
      batchId,
      status: 'running',
      startedAt: Date.now(),
      finishedAt: null,
      concurrency: clampedConcurrency,
      language: language || 'en',
      pacingMode: pacingMode === 'safe50s' ? 'safe50s' : 'fast',
      autoDeleteAfter: Boolean(autoDeleteAfter),
      total: items.length,
      completed: 0,
      alreadyPlayed: 0,
      failed: 0,
      deleted: 0,
      totalUniqueQuestions: null,
      items: publicItems,
      events: [],
      listeners: new Set(),
      controller,
    };

    activeBatches.set(batchId, batch);

    (async () => {
      try {
        await runWithConcurrency(
          items,
          clampedConcurrency,
          async (rawItem, idx) => {
            const itemState = batch.items[idx];
            const itemT0 = Date.now();
            if (controller.signal.aborted) {
              itemState.status = 'cancelled';
              itemState.message = 'Cancelled before start';
              pushBatchEvent(batch, { type: 'item_update', item: itemState, summary: getBatchPublicState(batchId) });
              return;
            }

            try {
              itemState.status = 'running';
              itemState.message = 'Authenticating & opening quiz...';
              pushBatchEvent(batch, { type: 'item_update', item: itemState, summary: getBatchPublicState(batchId) });

              let resolvedToken = rawItem?.token || '';
              let resolvedUser = rawItem?.user || null;
              let resolvedMobile = rawItem?.mobile || '';

              if (!resolvedToken && (rawItem?.cookie || rawItem?.rawInput)) {
                resolvedToken = extractTokenFromInput(rawItem.cookie || rawItem.rawInput);
              }
              if (!resolvedToken && rawItem?.accountId && typeof resolveAuthTokenAndMeta === 'function') {
                const authMeta = await resolveAuthTokenAndMeta({
                  accountId: rawItem.accountId,
                  mobile: resolvedMobile,
                  user: resolvedUser,
                });
                resolvedToken = authMeta.token || '';
                resolvedUser = authMeta.user || resolvedUser;
                resolvedMobile = resolvedMobile || authMeta.mobile || '';
              }

              if (!resolvedToken) {
                throw new Error('Missing token, cookie, or saved accountId.');
              }

              const result = await runAutoQuiz({
                client: g3qClient,
                storage,
                token: resolvedToken,
                user: resolvedUser,
                mobile: resolvedMobile,
                language: batch.language,
                pacingMode: batch.pacingMode,
                perQuestionDelayMs,
                autoDeleteAfter: batch.autoDeleteAfter,
                signal: controller.signal,
                onEvent: (ev) => {
                  if (ev.type === 'session_started') {
                    itemState.questionCount = ev.questionCount || 15;
                    itemState.proxyUsed = ev.proxyUsed || itemState.proxyUsed;
                    itemState.message = `Quiz started (${itemState.questionCount} Qs)`;
                    pushBatchEvent(batch, { type: 'item_update', item: itemState });
                  } else if (ev.type === 'question_saved') {
                    itemState.capturedCount = ev.order || itemState.capturedCount + 1;
                    itemState.proxyUsed = ev.proxyUsed || itemState.proxyUsed;
                    batch.totalUniqueQuestions = ev.totalUniqueQuestions ?? batch.totalUniqueQuestions;
                    itemState.message = `Saved Q${itemState.capturedCount}/${ev.total || itemState.questionCount}`;
                    pushBatchEvent(batch, {
                      type: 'item_update',
                      item: itemState,
                      totalUniqueQuestions: batch.totalUniqueQuestions,
                    });
                  } else if (ev.type === 'account_deleted') {
                    itemState.accountDeleted = true;
                    batch.deleted += 1;
                    itemState.message = 'Quiz saved & account deleted';
                  }
                },
              });

              itemState.durationMs = Date.now() - itemT0;
              if (result.alreadyPlayed) {
                itemState.status = 'already_played';
                itemState.message = result.message || 'Already participated this week.';
                batch.alreadyPlayed += 1;
              } else {
                const rec = result.sessionRecord || {};
                itemState.status = 'completed';
                itemState.capturedCount = Array.isArray(rec.questions) ? rec.questions.length : itemState.capturedCount;
                itemState.score = `${rec.correctCount ?? 0}/${rec.questionCount ?? itemState.questionCount}`;
                itemState.percentage = rec.percentage ?? 0;
                itemState.accountDeleted = Boolean(result.accountDeleted);
                batch.totalUniqueQuestions = result.totalUniqueQuestions ?? batch.totalUniqueQuestions;
                batch.completed += 1;
                itemState.message = result.accountDeleted
                  ? `Saved ${itemState.capturedCount} Qs & deleted (${itemState.score})`
                  : `Saved ${itemState.capturedCount} Qs (${itemState.score})`;
              }
            } catch (err) {
              itemState.durationMs = Date.now() - itemT0;
              itemState.status = controller.signal.aborted ? 'cancelled' : 'error';
              itemState.error = err.message || 'Worker failed';
              itemState.message = itemState.error;
              batch.failed += 1;
            }

            pushBatchEvent(batch, {
              type: 'item_finished',
              item: itemState,
              summary: getBatchPublicState(batchId),
            });
          },
          controller.signal
        );

        const bankAfter = await storage.getBank().catch(() => null);
        if (bankAfter?.totalUniqueQuestions != null) {
          batch.totalUniqueQuestions = bankAfter.totalUniqueQuestions;
        }
        batch.status = controller.signal.aborted ? 'cancelled' : 'completed';
        batch.finishedAt = Date.now();
        pushBatchEvent(batch, {
          type: 'batch_completed',
          summary: getBatchPublicState(batchId),
        });
      } catch (err) {
        batch.status = 'error';
        batch.finishedAt = Date.now();
        pushBatchEvent(batch, {
          type: 'batch_error',
          message: err.message || 'Batch runner failed.',
          summary: getBatchPublicState(batchId),
        });
      }
    })();

    return batch;
  }

  function cancelBatch(batchId) {
    const b = activeBatches.get(batchId);
    if (!b) return null;
    b.controller.abort();
    return b;
  }

  function getBatch(batchId) {
    return activeBatches.get(batchId) || null;
  }

  return {
    startBatch,
    getBatch,
    getBatchPublicState,
    cancelBatch,
  };
}

module.exports = {
  runWithConcurrency,
  createBatchManager,
};
