'use strict';

function cleanText(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

function cleanPromptForMatch(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/\{\{[^}]+\}\}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compareNaturalKey(aId, bId) {
  const aMatch = String(aId || '').match(/^([A-Za-z]*)(\d+)$/);
  const bMatch = String(bId || '').match(/^([A-Za-z]*)(\d+)$/);
  if (aMatch && bMatch && aMatch[1].toLowerCase() === bMatch[1].toLowerCase()) {
    return Number(aMatch[2]) - Number(bMatch[2]);
  }
  return String(aId || '').localeCompare(String(bId || ''));
}

function toEntries(rawVal, defaultPrefix = '') {
  if (!rawVal) return [];
  if (Array.isArray(rawVal)) {
    return rawVal.map((item, idx) => {
      const fallbackId = defaultPrefix ? `${defaultPrefix}${idx + 1}` : String.fromCharCode(97 + idx);
      if (typeof item === 'string') {
        return { id: fallbackId, label: item };
      }
      if (item && typeof item === 'object') {
        return {
          id: String(item.id || fallbackId),
          label: String(item.label ?? item.text ?? item.value ?? ''),
        };
      }
      return { id: fallbackId, label: String(item ?? '') };
    });
  }
  if (typeof rawVal === 'object') {
    return Object.entries(rawVal).map(([id, val]) => ({
      id: String(id),
      label:
        val && typeof val === 'object'
          ? String(val.label ?? val.text ?? val.value ?? '')
          : String(val ?? ''),
    }));
  }
  return [];
}

function extractBlanksFromPrompt(prompt, fallbackCount = 1) {
  const found = (String(prompt || '').match(/\{\{([A-Za-z0-9_]+)\}\}/g) || []).map((m) =>
    m.replace(/[\{\}]/g, '')
  );
  if (found.length > 0) return Array.from(new Set(found));
  const out = [];
  for (let i = 1; i <= Math.max(1, fallbackCount); i++) {
    out.push(`B${i}`);
  }
  return out;
}

function extractQuestionParts(q) {
  if (!q || typeof q !== 'object') {
    return {
      prompt: '',
      options: [],
      left: [],
      right: [],
      bank: [],
      items: [],
      blanks: [],
    };
  }

  const prompt = String(q.question || q.prompt || '');
  const qType = String(q.type || '').toLowerCase();

  let options = toEntries(q.options, '');
  const left = toEntries(q.targets || q.left, 'L');
  const right = q.right ? toEntries(q.right, 'R') : options;
  const bank = q.bank ? toEntries(q.bank, 'W') : options;
  const items = q.items ? toEntries(q.items, 'I') : options;

  if (options.length === 0) {
    if (bank.length > 0) options = bank;
    else if (items.length > 0) options = items;
    else if (right.length > 0) options = right;
    else if (left.length > 0) options = left;
  }

  let blanks = Array.isArray(q.blanks) ? q.blanks.map(String) : [];
  if (blanks.length === 0 && qType === 'drag_into_blanks') {
    const answerVal = q.answer?.value ?? q.answer;
    if (answerVal && typeof answerVal === 'object' && !Array.isArray(answerVal)) {
      blanks = Object.keys(answerVal);
    } else {
      blanks = extractBlanksFromPrompt(prompt, Math.min(3, Math.max(1, bank.length)));
    }
  }

  return { prompt, options, left, right, bank, items, blanks };
}

function normalizeQuestion(q) {
  if (!q || typeof q !== 'object') return null;
  const parts = extractQuestionParts(q);
  return {
    id: String(q.id || ''),
    order: q.order != null ? Number(q.order) : null,
    type: String(q.type || 'single_choice'),
    question: parts.prompt,
    prompt: parts.prompt,
    department: q.department || '',
    bg: q.bg || null,
    backgroundStyle: q.backgroundStyle || null,
    options: q.options || null,
    targets: q.targets || q.left || null,
    optionsList: parts.options,
    leftList: parts.left,
    rightList: parts.right,
    bankList: parts.bank,
    itemsList: parts.items,
    blanksList: parts.blanks,
    answer: q.answer || null,
    explanation: q.explanation || '',
  };
}

function extractServerAnswer(q) {
  if (!q || q.answer == null) return null;
  if (typeof q.answer === 'object' && !Array.isArray(q.answer) && 'mode' in q.answer) {
    if (q.answer.mode === 'single') {
      const valStr = String(q.answer.value ?? '').trim();
      if (!valStr) return null;
      return [valStr.length === 1 ? valStr.toLowerCase() : valStr];
    }
    if (q.answer.mode === 'multi' || q.answer.mode === 'multiple') {
      return Array.isArray(q.answer.value)
        ? q.answer.value.map((v) => String(v))
        : [String(q.answer.value)];
    }
    if (q.answer.mode === 'sequence' || q.answer.mode === 'map') {
      return q.answer.value;
    }
    return q.answer.value;
  }
  if (typeof q.answer === 'object' && !Array.isArray(q.answer) && 'value' in q.answer) {
    return q.answer.value;
  }
  return q.answer;
}

function isValidAnswerShape(q, ans) {
  if (!q || ans == null) return false;
  const t = String(q.type || '').toLowerCase();
  const parts = extractQuestionParts(q);

  if (t === 'single_choice' || t === 'true_false' || t === 'image_choice') {
    const val = Array.isArray(ans) ? (ans.length === 1 ? String(ans[0]) : '') : String(ans);
    if (!val.trim()) return false;
    if (parts.options.length === 0) return true;
    return parts.options.some((o) => String(o.id).toLowerCase() === val.trim().toLowerCase());
  }

  if (t === 'multiple_choice' || t === 'multi_choice') {
    if (!Array.isArray(ans) || ans.length === 0) return false;
    if (parts.options.length === 0) return true;
    const validIds = new Set(parts.options.map((o) => String(o.id).toLowerCase()));
    return ans.every((v) => validIds.has(String(v).toLowerCase()));
  }

  if (t === 'drag_drop') {
    if (!Array.isArray(ans) || ans.length === 0) return false;
    const validIds = new Set(parts.items.map((o) => String(o.id)));
    if (validIds.size === 0) return true;
    return (
      ans.length === validIds.size &&
      new Set(ans.map(String)).size === validIds.size &&
      ans.every((id) => validIds.has(String(id)))
    );
  }

  if (t === 'drag_into_blanks') {
    if (typeof ans !== 'object' || Array.isArray(ans)) return false;
    const validBankIds = new Set(parts.bank.map((o) => String(o.id)));
    const expectedBlanks = parts.blanks.length > 0 ? parts.blanks : Object.keys(ans);
    if (expectedBlanks.length === 0) return false;
    const vals = expectedBlanks.map((b) => ans[b]);
    if (vals.some((v) => !v)) return false;
    if (validBankIds.size > 0 && vals.some((v) => !validBankIds.has(String(v)))) return false;
    return true;
  }

  if (t === 'match_following') {
    if (typeof ans !== 'object' || Array.isArray(ans)) return false;
    const validRightIds = new Set(parts.right.map((o) => String(o.id)));
    const expectedLefts = parts.left.length > 0 ? parts.left.map((l) => String(l.id)) : Object.keys(ans);
    if (expectedLefts.length === 0) return false;
    const vals = expectedLefts.map((l) => ans[l]);
    if (vals.some((v) => !v)) return false;
    if (validRightIds.size > 0 && vals.some((v) => !validRightIds.has(String(v)))) return false;
    return true;
  }

  return true;
}

function extractAnswerLabels(q, answer) {
  if (!q || answer == null) return null;
  const parts = extractQuestionParts(q);
  const t = String(q.type || '').toLowerCase();

  if (t === 'single_choice' || t === 'true_false' || t === 'image_choice') {
    const idLow = String(Array.isArray(answer) ? answer[0] : answer).trim().toLowerCase();
    const hit = parts.options.find((o) => String(o.id).toLowerCase() === idLow);
    if (!hit) return null;
    let label = String(hit.label || '').trim();
    if (t === 'true_false') {
      if (label.toLowerCase() === 'a') label = 'True';
      else if (label.toLowerCase() === 'b') label = 'False';
    }
    return { kind: 'single', label };
  }

  if (t === 'multiple_choice' || t === 'multi_choice') {
    const arr = Array.isArray(answer) ? answer : [answer];
    const byId = new Map(parts.options.map((o) => [String(o.id).toLowerCase(), o.label]));
    const labels = arr.map((id) => byId.get(String(id).toLowerCase())).filter(Boolean);
    return labels.length > 0 ? { kind: 'multi', labels } : null;
  }

  if (t === 'drag_drop' && Array.isArray(answer)) {
    const byId = new Map(parts.items.map((o) => [String(o.id), o.label]));
    const labels = answer.map((id) => byId.get(String(id))).filter(Boolean);
    return labels.length === answer.length ? { kind: 'sequence', labels } : null;
  }

  if (t === 'drag_into_blanks' && typeof answer === 'object' && !Array.isArray(answer)) {
    const orderedBlanks = parts.blanks.length > 0 ? parts.blanks : Object.keys(answer);
    const byBankId = new Map(parts.bank.map((o) => [String(o.id), o.label]));
    const slots = orderedBlanks
      .map((bId) => {
        const wId = answer[bId];
        const text = byBankId.get(String(wId || ''));
        return text ? { blank: bId, valueId: String(wId), text } : null;
      })
      .filter(Boolean);
    return slots.length === orderedBlanks.length
      ? { kind: 'blanks', slotLabels: slots.map((s) => s.text), slots }
      : null;
  }

  if (t === 'match_following' && typeof answer === 'object' && !Array.isArray(answer)) {
    const byLeft = new Map(parts.left.map((o) => [String(o.id), o.label]));
    const byRight = new Map(parts.right.map((o) => [String(o.id), o.label]));
    const pairs = Object.entries(answer)
      .map(([lId, rId]) => [byLeft.get(String(lId)), byRight.get(String(rId))])
      .filter(([l, r]) => l && r);
    return pairs.length === Object.keys(answer).length ? { kind: 'match', pairs } : null;
  }

  return null;
}

function formatAnswerText(answerLabels, rawAnswer) {
  if (answerLabels) {
    if (answerLabels.kind === 'single') return answerLabels.label;
    if (answerLabels.kind === 'multi') return answerLabels.labels.join(', ');
    if (answerLabels.kind === 'sequence') {
      return answerLabels.labels.map((lbl, idx) => `${idx + 1}. ${lbl}`).join(' -> ');
    }
    if (answerLabels.kind === 'blanks') {
      if (Array.isArray(answerLabels.slots) && answerLabels.slots.length > 0) {
        return answerLabels.slots.map((s) => `${s.blank}: ${s.text}`).join(' | ');
      }
      return (answerLabels.slotLabels || []).join(' | ');
    }
    if (answerLabels.kind === 'match') {
      return answerLabels.pairs.map(([l, r]) => `${l} => ${r}`).join(' | ');
    }
  }
  if (rawAnswer == null) return '';
  if (Array.isArray(rawAnswer)) return rawAnswer.join(', ');
  if (typeof rawAnswer === 'object') return JSON.stringify(rawAnswer);
  return String(rawAnswer);
}

function findMatchingOption(list, targetLabel, usedIds = null) {
  const targetClean = cleanText(targetLabel);
  if (!targetClean) return null;
  for (const item of list) {
    if (usedIds && usedIds.has(String(item.id))) continue;
    if (cleanText(item.label) === targetClean) return item;
  }
  return null;
}

function remapAnswerFromLabels(q, answerLabels) {
  if (!q || !answerLabels) return null;
  const parts = extractQuestionParts(q);
  const t = String(q.type || '').toLowerCase();

  if ((t === 'single_choice' || t === 'true_false' || t === 'image_choice') && answerLabels.kind === 'single') {
    let hit = findMatchingOption(parts.options, answerLabels.label);
    if (!hit && t === 'true_false' && parts.options.length === 2) {
      const lblLow = String(answerLabels.label || '').trim().toLowerCase();
      const wantsTrue = /^(?:true|a|સાચું|સત્ય|सही|सत्य)$/i.test(lblLow);
      const wantsFalse = /^(?:false|b|ખોટું|અસત્ય|गलत|असत्य)$/i.test(lblLow);
      if (wantsTrue) hit = parts.options.find((o) => /^(?:true|a|સાચું|સત્ય|सही|सत्य)$/i.test(String(o.label).trim()));
      if (wantsFalse) hit = parts.options.find((o) => /^(?:false|b|ખોટું|અસત્ય|गलत|असत्य)$/i.test(String(o.label).trim()));
    }
    if (!hit) return null;
    const rawId = String(hit.id);
    return [rawId.length === 1 ? rawId.toLowerCase() : rawId];
  }

  if (t === 'drag_drop' && answerLabels.kind === 'sequence' && Array.isArray(answerLabels.labels)) {
    if (answerLabels.labels.length !== parts.items.length || parts.items.length === 0) return null;
    const used = new Set();
    const seq = [];
    for (const lbl of answerLabels.labels) {
      const hit = findMatchingOption(parts.items, lbl, used);
      if (!hit) return null;
      used.add(String(hit.id));
      seq.push(String(hit.id));
    }
    return isValidAnswerShape(q, seq) ? seq : null;
  }

  if (t === 'drag_into_blanks' && answerLabels.kind === 'blanks' && Array.isArray(answerLabels.slotLabels)) {
    const orderedBlanks = parts.blanks;
    if (orderedBlanks.length !== answerLabels.slotLabels.length || parts.bank.length === 0) return null;
    const used = new Set();
    const out = {};
    for (let i = 0; i < orderedBlanks.length; i++) {
      const hit = findMatchingOption(parts.bank, answerLabels.slotLabels[i], used);
      if (!hit) return null;
      used.add(String(hit.id));
      out[orderedBlanks[i]] = String(hit.id);
    }
    return isValidAnswerShape(q, out) ? out : null;
  }

  if (t === 'match_following' && answerLabels.kind === 'match' && Array.isArray(answerLabels.pairs)) {
    if (answerLabels.pairs.length !== parts.left.length || parts.left.length === 0 || parts.right.length === 0) {
      return null;
    }
    const usedL = new Set();
    const usedR = new Set();
    const out = {};
    for (const [lLbl, rLbl] of answerLabels.pairs) {
      const lHit = findMatchingOption(parts.left, lLbl, usedL);
      const rHit = findMatchingOption(parts.right, rLbl, usedR);
      if (!lHit || !rHit) return null;
      usedL.add(String(lHit.id));
      usedR.add(String(rHit.id));
      out[String(lHit.id)] = String(rHit.id);
    }
    return isValidAnswerShape(q, out) ? out : null;
  }

  return null;
}

function findKnownAnswer(q, bankQuestionsMap = {}, language = 'en') {
  if (!q || !bankQuestionsMap || typeof bankQuestionsMap !== 'object') return null;

  const qId = String(q.id || '');
  const qType = String(q.type || '').toLowerCase();
  const qPromptClean = cleanPromptForMatch(q.question || q.prompt || '');

  const candidates = [];
  const exactKey = `${qId}__${language}`;
  if (bankQuestionsMap[exactKey]) candidates.push(bankQuestionsMap[exactKey]);
  if (bankQuestionsMap[qId]) candidates.push(bankQuestionsMap[qId]);

  for (const item of Object.values(bankQuestionsMap)) {
    if (!item || typeof item !== 'object') continue;
    if (String(item.type || '').toLowerCase() !== qType) continue;
    if (cleanPromptForMatch(item.question || item.prompt || '') === qPromptClean && qPromptClean.length >= 10) {
      if (!candidates.includes(item)) candidates.push(item);
    }
  }

  for (const entry of candidates) {
    if (entry.answerLabels) {
      const remapped = remapAnswerFromLabels(q, entry.answerLabels);
      if (remapped != null && isValidAnswerShape(q, remapped)) {
        return { answer: remapped, source: 'saved_bank' };
      }
    }
    const rawAns = entry.canonicalAnswer ?? extractServerAnswer(entry);
    if (rawAns != null && isValidAnswerShape(q, rawAns)) {
      return { answer: rawAns, source: 'saved_bank' };
    }
  }

  return null;
}

function isSequentialKeys(list) {
  return (
    list.length > 0 &&
    list.every((it) => /^[A-Za-z]{1,2}\d+$/.test(String(it?.id ?? it ?? '')))
  );
}

/**
 * Generates a guaranteed shape-valid answer from the question's live keys/options.
 * Uses saved bank match first if available; otherwise chooses valid option IDs cleanly.
 */
function chooseAnswerForQuestion(q, bankQuestionsMap = {}, language = 'en') {
  const known = findKnownAnswer(q, bankQuestionsMap, language);
  if (known) return known;

  const parts = extractQuestionParts(q);
  const t = String(q?.type || '').toLowerCase();

  if (t === 'single_choice' || t === 'true_false' || t === 'image_choice' || t === 'multiple_choice' || t === 'multi_choice') {
    const firstId = parts.options[0]?.id || 'a';
    return {
      answer: [String(firstId).length === 1 ? String(firstId).toLowerCase() : String(firstId)],
      source: 'auto_valid',
    };
  }

  if (t === 'drag_drop') {
    const ordered = isSequentialKeys(parts.items)
      ? [...parts.items].sort((a, b) => compareNaturalKey(a.id, b.id))
      : [...parts.items];
    return {
      answer: ordered.map((item) => String(item.id)),
      source: 'auto_valid',
    };
  }

  if (t === 'drag_into_blanks') {
    const orderedBlanks = isSequentialKeys(parts.blanks)
      ? [...parts.blanks].sort(compareNaturalKey)
      : [...parts.blanks];
    const orderedBank = isSequentialKeys(parts.bank)
      ? [...parts.bank].sort((a, b) => compareNaturalKey(a.id, b.id))
      : [...parts.bank];
    const map = {};
    if (orderedBank.length > 0) {
      orderedBlanks.forEach((bId, idx) => {
        map[String(bId)] = String(orderedBank[idx % orderedBank.length].id);
      });
    }
    return {
      answer: map,
      source: 'auto_valid',
    };
  }

  if (t === 'match_following') {
    const orderedLeft = isSequentialKeys(parts.left)
      ? [...parts.left].sort((a, b) => compareNaturalKey(a.id, b.id))
      : [...parts.left];
    const orderedRight = isSequentialKeys(parts.right)
      ? [...parts.right].sort((a, b) => compareNaturalKey(a.id, b.id))
      : [...parts.right];
    const map = {};
    if (orderedRight.length > 0) {
      orderedLeft.forEach((lItem, idx) => {
        map[String(lItem.id)] = String(orderedRight[idx % orderedRight.length].id);
      });
    }
    return {
      answer: map,
      source: 'auto_valid',
    };
  }

  // Generic safe fallback for any unexpected type
  if (parts.options.length > 0) {
    return { answer: [String(parts.options[0].id)], source: 'auto_valid' };
  }
  return { answer: ['a'], source: 'auto_valid' };
}

module.exports = {
  cleanText,
  cleanPromptForMatch,
  compareNaturalKey,
  extractQuestionParts,
  normalizeQuestion,
  extractServerAnswer,
  isValidAnswerShape,
  extractAnswerLabels,
  formatAnswerText,
  remapAnswerFromLabels,
  findKnownAnswer,
  chooseAnswerForQuestion,
};
