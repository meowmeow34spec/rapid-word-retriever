/**
 * MemorySystem — Cognitive Long-Term Memory (LTM) Consolidation Engine
 *
 * Implements:
 * 1. Smart Cloze Target Selection (prioritizing pinned/weak chunks & high-information words)
 * 2. Active Recall Answer Evaluator + Character-Level Hypercorrection Diff
 * 3. 5-Stage Leitner + SM-2 Forgetting-Curve Scheduler & Ebbinghaus Retention Estimator
 * 4. Weak-Chunk Revenge Bank & Resilient Storage Adapter (localStorage + In-Memory Fallback + JSON Backup)
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    const ChunkEngine = require("./chunk-engine.js");
    module.exports = factory(ChunkEngine);
  } else {
    root.MemorySystem = factory(root.ChunkEngine);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ChunkEngine) {
  "use strict";

  const STORAGE_KEY = "neuro_retriever_ltm_v1";

  const SRS_STAGES = [
    { stage: 0, name: "단기 각인", badge: "Stage 0 · 단기각인", baseIntervalMin: 0 },
    { stage: 1, name: "10분 골든타임", badge: "Stage 1 · 10분 복습", baseIntervalMin: 10 },
    { stage: 2, name: "1일 해마 공고화", badge: "Stage 2 · 1일 공고화", baseIntervalMin: 1440 },
    { stage: 3, name: "3일 피질 전이", badge: "Stage 3 · 3일 전이", baseIntervalMin: 4320 },
    { stage: 4, name: "7일+ 장기기억 안착", badge: "Stage 4 · 장기기억 안착", baseIntervalMin: 10080 }
  ];

  const STARTER_PRESETS = [
    {
      id: "preset-cog-ltm",
      title: "인지심리학 · 장기기억 안착 원리",
      category: "인지과학",
      recommendedChunkSize: 2,
      recommendedMsPerWord: 250,
      text:
        "기억은 눈으로 반복해서 읽을 때보다 스스로 떠올려 인출할 때 시냅스 연결이 세 배 더 단단해진다. " +
        "초성이나 첫 글자 단서만 보고 뇌가 다음 단어를 먼저 예측한 뒤 즉시 정답을 확인하면 해마는 이를 핵심 정보로 분류하여 장기기억으로 빠르게 전이시킨다. " +
        "망설였거나 틀린 구간을 직후에 다시 인출하는 하이퍼코렉션 루프가 망각곡선을 이기는 가장 빠른 지름길이다."
    },
    {
      id: "preset-eng-fluency",
      title: "영어 직독직해 · 청킹 스피드 인출",
      category: "영어구문",
      recommendedChunkSize: 3,
      recommendedMsPerWord: 240,
      text:
        "Active retrieval strengthens neural pathways far more effectively than passive reading. " +
        "When you train your brain to recall meaningful chunks of two or three words at custom speed, " +
        "fragile short-term impressions consolidate into effortless long-term fluency."
    },
    {
      id: "preset-exam-def",
      title: "전공 · 자격증 핵심 정의 암기",
      category: "시험암기",
      recommendedChunkSize: 2,
      recommendedMsPerWord: 280,
      text:
        "작동기억은 정보를 일시적으로 유지하고 조작하는 제한된 용량의 인지 체계이며 의미 단위로 청킹할 때 처리 효율이 극대화된다. " +
        "간격 반복 학습은 망각이 시작되기 직전 시점에 능동적 인출을 유도하여 기억 흔적의 저장 강도와 인출 속도를 동시에 높인다."
    },
    {
      id: "preset-speech-pitch",
      title: "면접 · 발표 핵심 스피치 각인",
      category: "스피치",
      recommendedChunkSize: 1,
      recommendedMsPerWord: 220,
      text:
        "복잡한 문제를 측정 가능한 핵심 단위로 분해하고 검증된 데이터로 해결책을 증명하겠습니다. " +
        "빠른 실행과 정직한 피드백 루프를 통해 목표를 끝까지 완수하겠습니다."
    }
  ];

  const DEFAULT_SETTINGS = {
    chunkSize: 1,
    msPerWord: 250,
    speedScalingMode: "proportional", // "proportional" (msPerWord * wordCount) | "fixed" (msPerWord per chunk)
    cognitivePause: true,
    respectSentenceBoundaries: true,
    cueStyle: "chosung", // "chosung" | "firstChar" | "blind"
    cueRatio: 0.55,
    clozeDensity: 0.4,
    orpEnabled: true,
    theme: "light",
    soundEnabled: false,
    ttsEnabled: false
  };

  const KOREAN_JOSA_SUFFIXES = new Set([
    "은", "는", "이", "가", "을", "를", "에", "에서", "에게", "으로", "로",
    "과", "와", "도", "만", "의", "부터", "까지", "이나", "나", "이란", "란",
    "에는", "에도", "에서는", "으로는", "로는"
  ]);

  function normalizeForComparison(str) {
    if (typeof str !== "string") return "";
    // Split internal separator punctuation (middle dots, slashes, dashes, brackets/quotes)
    // while keeping decimal points inside numbers (e.g., 0.75) intact.
    const preSplit = str
      .replace(/[\uFEFF\u200B-\u200D]/g, "")
      .replace(/[·•/\\|—–\-_()[\]{}“”‘’"'「」『』《》〈〉⟨⟩]+/gu, " ")
      .trim();

    const tokens = preSplit.split(/\s+/).filter(Boolean);
    const cores = tokens
      .map((tok) => {
        const aff = ChunkEngine.splitWordAffixes(tok);
        return (aff.coreText || "").toLowerCase();
      })
      .filter(Boolean);

    return cores.join(" ").trim();
  }

  /**
   * Checks whether user typed the bare Korean content stem(s) (>=2 Hangul syllables)
   * without trailing grammatical postpositions (조사, e.g., "장기기억" for "장기기억으로").
   */
  function isKoreanBareStemMatch(expectedCore, attemptCore) {
    if (!expectedCore || !attemptCore) return false;
    const expTokens = expectedCore.split(/\s+/).filter(Boolean);
    const attTokens = attemptCore.split(/\s+/).filter(Boolean);
    if (expTokens.length === 0 || expTokens.length !== attTokens.length) return false;

    let usedJosaTolerance = false;
    for (let i = 0; i < expTokens.length; i++) {
      const eTok = expTokens[i];
      const aTok = attTokens[i];
      if (eTok === aTok) continue;

      if (!/^[가-힣]+$/.test(eTok) || !/^[가-힣]+$/.test(aTok)) return false;
      if (aTok.length < 2 || !eTok.startsWith(aTok)) return false;

      const suffix = eTok.slice(aTok.length);
      if (!KOREAN_JOSA_SUFFIXES.has(suffix)) return false;
      usedJosaTolerance = true;
    }

    return usedJosaTolerance;
  }

  /**
   * Builds an LCS-aligned character-level diff between expected text and user attempt
   * so prefix/suffix omissions or insertions align cleanly for Hypercorrection feedback.
   */
  function buildCharDiff(expectedStr, actualStr) {
    const expChars = Array.from(expectedStr);
    const actChars = Array.from(actualStr);
    const m = expChars.length;
    const n = actChars.length;
    const maxLen = Math.max(m, n);

    if (maxLen === 0) {
      return { diff: [], similarity: 1 };
    }

    // Fallback to linear scan only for pathologically huge strings
    if (m * n > 40000) {
      const diff = [];
      let matches = 0;
      for (let i = 0; i < maxLen; i++) {
        const e = i < m ? expChars[i] : null;
        const a = i < n ? actChars[i] : null;
        if (e !== null && a !== null) {
          if (e.toLowerCase() === a.toLowerCase()) {
            matches++;
            diff.push({ status: "match", char: e, actualChar: a });
          } else {
            diff.push({ status: "wrong", char: e, actualChar: a });
          }
        } else if (e !== null) {
          diff.push({ status: "missing", char: e, actualChar: "" });
        } else if (a !== null) {
          diff.push({ status: "extra", char: "", actualChar: a });
        }
      }
      return { diff, similarity: matches / maxLen };
    }

    // LCS dynamic programming table (preferring later matches on ties so leading substitutions pair cleanly)
    const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = m - 1; i >= 0; i--) {
      const eLow = expChars[i].toLowerCase();
      for (let j = n - 1; j >= 0; j--) {
        if (eLow === actChars[j].toLowerCase()) {
          dp[i][j] = dp[i + 1][j + 1] + 1;
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
        }
      }
    }

    const anchors = [];
    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      const charsMatch = expChars[i].toLowerCase() === actChars[j].toLowerCase();
      if (charsMatch) {
        // If skipping expChars[i] yields the exact same remaining LCS length while not breaking an immediate
        // contiguous run, prefer the later match (e.g., "장기기억" vs "기억" -> aligns trailing "기억" contiguously).
        const nextAlsoContiguous =
          i + 1 < m &&
          j + 1 < n &&
          expChars[i + 1].toLowerCase() === actChars[j + 1].toLowerCase();
        if (!nextAlsoContiguous && dp[i + 1][j] === dp[i][j]) {
          i++;
          continue;
        }
        anchors.push([i, j]);
        i++;
        j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        i++;
      } else {
        j++;
      }
    }
    anchors.push([m, n]);

    const diff = [];
    let matches = 0;
    let prevE = 0;
    let prevA = 0;

    for (const [ei, aj] of anchors) {
      const expGap = expChars.slice(prevE, ei);
      const actGap = actChars.slice(prevA, aj);
      const pairCount = Math.min(expGap.length, actGap.length);

      for (let k = 0; k < pairCount; k++) {
        diff.push({ status: "wrong", char: expGap[k], actualChar: actGap[k] });
      }
      for (let k = pairCount; k < expGap.length; k++) {
        diff.push({ status: "missing", char: expGap[k], actualChar: "" });
      }
      for (let k = pairCount; k < actGap.length; k++) {
        diff.push({ status: "extra", char: "", actualChar: actGap[k] });
      }

      if (ei < m && aj < n) {
        matches++;
        diff.push({ status: "match", char: expChars[ei], actualChar: actChars[aj] });
      }

      prevE = ei + 1;
      prevA = aj + 1;
    }

    return { diff, similarity: matches / maxLen };
  }

  /**
   * Evaluates a user's typed active-recall attempt against a target chunk.
   * Accepts exact matches, punctuation/spacing-normalized core matches, and (>=2-syllable) Korean stem matches.
   */
  function evaluateRecallAttempt(chunk, userInput) {
    const expectedSurface = chunk && typeof chunk.text === "string" ? chunk.text.trim() : "";
    const rawAttempt = typeof userInput === "string" ? userInput.trim() : "";

    const expectedCore = normalizeForComparison(expectedSurface);
    const attemptCore = normalizeForComparison(rawAttempt);

    const isExact = rawAttempt === expectedSurface && expectedSurface.length > 0;
    const isCoreEqual =
      expectedCore.length > 0 && attemptCore === expectedCore;
    const expectedCompact = expectedCore.replace(/\s+/g, "");
    const attemptCompact = attemptCore.replace(/\s+/g, "");
    const isCompactEqual =
      !isCoreEqual &&
      expectedCompact.length >= 2 &&
      expectedCompact === attemptCompact;
    const matchedViaStem =
      !isCoreEqual &&
      !isCompactEqual &&
      isKoreanBareStemMatch(expectedCore, attemptCore);

    const isCorrect =
      expectedCore.length > 0
        ? isCoreEqual || isCompactEqual || matchedViaStem
        : isExact;

    const { diff, similarity } = buildCharDiff(
      isCorrect ? expectedSurface : expectedCore || expectedSurface,
      isCorrect ? expectedSurface : attemptCore || rawAttempt
    );

    return {
      isCorrect,
      isExact,
      matchedViaStem,
      expectedText: expectedSurface,
      expectedCore,
      userAttempt: rawAttempt,
      normalizedAttempt: attemptCore,
      similarity: isCorrect ? 1 : Number(similarity.toFixed(3)),
      diff
    };
  }

  /**
   * Selects target chunk indices for Active Recall Cloze testing.
   * Always prioritizes pinned/weak chunks and high-information content chunks.
   */
  function selectClozeChunkIndices(chunks, options = {}) {
    if (!Array.isArray(chunks) || chunks.length === 0) return [];
    if (chunks.length === 1) return [0];

    const density = Math.max(0.15, Math.min(1, Number(options.density) || 0.4));
    if (density >= 0.99) {
      return chunks.map((_, idx) => idx);
    }

    const weakSet = new Set(
      Array.isArray(options.priorityTexts)
        ? options.priorityTexts.map((t) => normalizeForComparison(t)).filter(Boolean)
        : []
    );

    const targetCount = Math.max(1, Math.min(chunks.length, Math.round(chunks.length * density)));
    const selected = new Set();

    // 1. Always include pinned or previously missed weak chunks first
    for (let i = 0; i < chunks.length; i++) {
      const norm = normalizeForComparison(chunks[i].text);
      if (norm && weakSet.has(norm)) {
        selected.add(i);
      }
    }

    // 2. Score remaining chunks by cognitive content richness
    const scored = chunks
      .map((chunk, idx) => {
        const hasDigits = /\p{N}/u.test(chunk.coreText || chunk.text) ? 3 : 0;
        const lengthScore = Math.min(10, chunk.charCount || 1);
        const multiWordBonus = chunk.wordCount > 1 ? 1.5 : 0;
        // Slight boost to non-first token so learner gets an opening context anchor when possible
        const anchorOffset = idx === 0 && chunks.length > 2 ? -1.5 : 1;
        return {
          idx,
          score: lengthScore + hasDigits + multiWordBonus + anchorOffset
        };
      })
      .sort((a, b) => b.score - a.score || a.idx - b.idx);

    // First pass: avoid picking immediately adjacent chunks when possible for better contextual cueing
    for (const candidate of scored) {
      if (selected.size >= targetCount) break;
      if (selected.has(candidate.idx)) continue;
      if (!selected.has(candidate.idx - 1) && !selected.has(candidate.idx + 1)) {
        selected.add(candidate.idx);
      }
    }

    // Second pass: fill up to targetCount if spacing left room
    for (const candidate of scored) {
      if (selected.size >= targetCount) break;
      selected.add(candidate.idx);
    }

    return Array.from(selected).sort((a, b) => a - b);
  }

  /**
   * Computes updated SRS consolidation state from recall grade (1..4) and retrieval latency (ms).
   *
   * Grades:
   *  1 = Again (미인출 / 오답) -> immediate re-consolidation (2 min), stage drops
   *  2 = Hard  (느린 인출)     -> short review, ease decreases slightly
   *  3 = Good  (정확 인출)     -> advances 1 stage along forgetting curve
   *  4 = Fast  (즉각 인출)     -> fast retrieval bonus; Stage 0 jumps to Stage 2 (1d) or +1 stage with ease boost
   */
  function computeNextSrsState(prev = {}, grade = 3, latencyMs = null, nowMs = Date.now()) {
    const cleanGrade = Math.max(1, Math.min(4, Math.round(Number(grade) || 3)));
    let stage = Math.max(0, Math.min(4, Number(prev.stage) || 0));
    let easeFactor = Math.max(1.3, Math.min(3.0, Number(prev.easeFactor) || 2.3));
    const prevReviews = Math.max(0, Number(prev.reviewCount) || 0);
    let intervalMinutes = Math.max(0, Number(prev.intervalMinutes) || 0);

    if (cleanGrade === 1) {
      stage = Math.max(0, stage - 2);
      easeFactor = Math.max(1.3, Number((easeFactor - 0.2).toFixed(2)));
      intervalMinutes = 2; // Re-retrieve in 2 minutes (golden hypercorrection window)
    } else if (cleanGrade === 2) {
      stage = stage === 0 ? 1 : stage;
      easeFactor = Math.max(1.3, Number((easeFactor - 0.1).toFixed(2)));
      const base = SRS_STAGES[stage].baseIntervalMin || 10;
      intervalMinutes = Math.max(5, Math.round(base * 0.6));
    } else if (cleanGrade === 3) {
      stage = Math.min(4, stage + 1);
      const base = SRS_STAGES[stage].baseIntervalMin;
      if (stage < 4 || prevReviews < 3) {
        intervalMinutes = base;
      } else {
        intervalMinutes = Math.round(Math.max(base, intervalMinutes * easeFactor));
      }
    } else if (cleanGrade === 4) {
      stage = stage === 0 ? 2 : Math.min(4, stage + 1);
      easeFactor = Math.min(3.0, Number((easeFactor + 0.12).toFixed(2)));
      const base = SRS_STAGES[stage].baseIntervalMin;
      if (stage < 4 || prevReviews < 2) {
        intervalMinutes = Math.round(base * 1.15);
      } else {
        intervalMinutes = Math.round(Math.max(base, intervalMinutes * easeFactor * 1.15));
      }
    }

    const validLatency =
      typeof latencyMs === "number" && Number.isFinite(latencyMs) && latencyMs > 0
        ? Math.round(latencyMs)
        : null;

    const prevAvg = Number(prev.avgLatencyMs) || null;
    const prevBest = Number(prev.bestLatencyMs) || null;

    let avgLatencyMs = prevAvg;
    let bestLatencyMs = prevBest;
    if (validLatency !== null) {
      avgLatencyMs =
        prevAvg === null
          ? validLatency
          : Math.round(prevAvg * 0.65 + validLatency * 0.35);
      bestLatencyMs = prevBest === null ? validLatency : Math.min(prevBest, validLatency);
    }

    const stageMeta = SRS_STAGES[stage];
    return {
      stage,
      stageName: stageMeta.name,
      stageBadge: stageMeta.badge,
      easeFactor,
      intervalMinutes,
      reviewCount: prevReviews + 1,
      lastReviewedAt: nowMs,
      nextReviewAt: nowMs + intervalMinutes * 60 * 1000,
      lastGrade: cleanGrade,
      avgLatencyMs,
      bestLatencyMs
    };
  }

  /**
   * Estimates current memory retention % (0..100) using an exponential forgetting curve R = exp(-t / S).
   */
  function estimateRetentionPercent(item, nowMs = Date.now()) {
    if (!item || !item.lastReviewedAt) return 100;
    const elapsedMin = Math.max(0, (nowMs - Number(item.lastReviewedAt)) / 60000);
    // Stability S is calibrated so retention is ~85% at scheduled nextReviewAt
    const scheduledMin = Math.max(5, Number(item.intervalMinutes) || 10);
    const stability = scheduledMin / -Math.log(0.85);
    const r = Math.exp(-elapsedMin / stability);
    return Math.max(5, Math.min(100, Math.round(r * 100)));
  }

  function isDueForReview(item, nowMs = Date.now()) {
    if (!item) return false;
    if (typeof item.nextReviewAt !== "number") return true;
    return item.nextReviewAt <= nowMs;
  }

  function createSafeStorageAdapter(externalStorage) {
    let memoryFallback = {};
    const target =
      externalStorage ||
      (typeof globalThis !== "undefined" && globalThis.localStorage ? globalThis.localStorage : null);

    return {
      getItem(key) {
        try {
          if (target && typeof target.getItem === "function") {
            return target.getItem(key);
          }
        } catch (_) {
          // SecurityError / quota blocked -> fallback
        }
        return Object.prototype.hasOwnProperty.call(memoryFallback, key)
          ? memoryFallback[key]
          : null;
      },
      setItem(key, value) {
        const str = String(value);
        memoryFallback[key] = str;
        try {
          if (target && typeof target.setItem === "function") {
            target.setItem(key, str);
          }
        } catch (_) {
          // Fallback already updated in memory
        }
      },
      removeItem(key) {
        delete memoryFallback[key];
        try {
          if (target && typeof target.removeItem === "function") {
            target.removeItem(key);
          }
        } catch (_) {
          // Ignore
        }
      }
    };
  }

  function createInitialState() {
    return {
      version: 2,
      settings: { ...DEFAULT_SETTINGS },
      passages: [],
      weakChunks: [],
      stats: {
        totalSessions: 0,
        totalWordsRetrieved: 0,
        totalActiveRecalls: 0,
        correctActiveRecalls: 0,
        fastestLatencyMs: null,
        avgLatencyMs: null
      }
    };
  }

  function sanitizePassageRecord(rec, index = 0) {
    if (!rec || typeof rec !== "object") return null;
    const text = ChunkEngine.sanitizeInputText(rec.text || "");
    if (!text) return null;
    const parsed = ChunkEngine.buildChunks(text, { chunkSize: 1 });
    if (parsed.totalWords === 0) return null;

    const stage = Math.max(0, Math.min(4, Number(rec.stage) || 0));
    const stageMeta = SRS_STAGES[stage];
    const now = Date.now();

    return {
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `p_${now}_${index}`,
      title:
        typeof rec.title === "string" && rec.title.trim()
          ? rec.title.trim().slice(0, 100)
          : text.slice(0, 32) + (text.length > 32 ? "…" : ""),
      text,
      wordCount: parsed.totalWords,
      preferredChunkSize: ChunkEngine.clampChunkSize(rec.preferredChunkSize || 1),
      preferredMsPerWord: Math.max(40, Math.min(5000, Number(rec.preferredMsPerWord) || 250)),
      stage,
      stageName: stageMeta.name,
      stageBadge: stageMeta.badge,
      easeFactor: Math.max(1.3, Math.min(3.0, Number(rec.easeFactor) || 2.3)),
      intervalMinutes: Math.max(0, Number(rec.intervalMinutes) || 0),
      reviewCount: Math.max(0, Number(rec.reviewCount) || 0),
      createdAt: Number(rec.createdAt) || now,
      lastReviewedAt: Number(rec.lastReviewedAt) || now,
      nextReviewAt: typeof rec.nextReviewAt === "number" ? rec.nextReviewAt : now,
      lastAccuracy:
        typeof rec.lastAccuracy === "number"
          ? Math.max(0, Math.min(100, Math.round(rec.lastAccuracy)))
          : null,
      avgLatencyMs: Number(rec.avgLatencyMs) > 0 ? Math.round(Number(rec.avgLatencyMs)) : null,
      bestLatencyMs: Number(rec.bestLatencyMs) > 0 ? Math.round(Number(rec.bestLatencyMs)) : null
    };
  }

  function sanitizeWeakChunkRecord(rec, index = 0) {
    if (!rec || typeof rec !== "object") return null;
    const text = ChunkEngine.sanitizeInputText(rec.text || "");
    if (!text) return null;
    const norm = normalizeForComparison(text);
    if (!norm) return null;

    const pinned = Boolean(rec.pinned);
    const rawMiss = Number(rec.missCount);
    const missCount =
      Number.isFinite(rawMiss) && rawMiss >= 0
        ? Math.round(rawMiss)
        : pinned
          ? 0
          : 1;
    if (!pinned && missCount === 0) return null;

    const now = Date.now();
    return {
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `wc_${now}_${index}`,
      text,
      normalized: norm,
      chunkSize: ChunkEngine.clampChunkSize(rec.chunkSize || 1),
      sourceTitle: typeof rec.sourceTitle === "string" ? rec.sourceTitle.slice(0, 60) : "직접 입력",
      missCount,
      hitStreak: Math.max(0, Number(rec.hitStreak) || 0),
      pinned,
      createdAt: Number(rec.createdAt) || now,
      updatedAt: Number(rec.updatedAt) || now
    };
  }

  function sanitizeSettingsRecord(baseSettings, patch = {}) {
    const safeBase =
      baseSettings && typeof baseSettings === "object" && !Array.isArray(baseSettings)
        ? baseSettings
        : {};
    const safePatch =
      patch && typeof patch === "object" && !Array.isArray(patch) ? patch : {};

    const pickDefined = (key) => {
      if (
        Object.prototype.hasOwnProperty.call(safePatch, key) &&
        safePatch[key] !== undefined &&
        safePatch[key] !== null
      ) {
        return safePatch[key];
      }
      if (
        Object.prototype.hasOwnProperty.call(safeBase, key) &&
        safeBase[key] !== undefined &&
        safeBase[key] !== null
      ) {
        return safeBase[key];
      }
      return DEFAULT_SETTINGS[key];
    };

    const pickBool = (key) => {
      if (
        Object.prototype.hasOwnProperty.call(safePatch, key) &&
        typeof safePatch[key] === "boolean"
      ) {
        return safePatch[key];
      }
      if (
        Object.prototype.hasOwnProperty.call(safeBase, key) &&
        typeof safeBase[key] === "boolean"
      ) {
        return safeBase[key];
      }
      return DEFAULT_SETTINGS[key];
    };

    const msNum = Number(pickDefined("msPerWord"));
    const ratioNum = Number(pickDefined("cueRatio"));
    const densityNum = Number(pickDefined("clozeDensity"));
    const rawCueStyle = pickDefined("cueStyle");
    const rawTheme = pickDefined("theme");
    const rawScaling = pickDefined("speedScalingMode");

    return {
      chunkSize: ChunkEngine.clampChunkSize(pickDefined("chunkSize")),
      msPerWord: Math.max(
        40,
        Math.min(5000, Math.round(Number.isFinite(msNum) && msNum > 0 ? msNum : 250))
      ),
      speedScalingMode: rawScaling === "fixed" ? "fixed" : "proportional",
      cognitivePause: pickBool("cognitivePause"),
      respectSentenceBoundaries: pickBool("respectSentenceBoundaries"),
      cueStyle: ["chosung", "firstChar", "blind"].includes(rawCueStyle)
        ? rawCueStyle
        : "chosung",
      cueRatio: Math.max(
        0.25,
        Math.min(0.8, Number.isFinite(ratioNum) && ratioNum > 0 ? ratioNum : 0.55)
      ),
      clozeDensity: Math.max(
        0.2,
        Math.min(1.0, Number.isFinite(densityNum) && densityNum > 0 ? densityNum : 0.4)
      ),
      orpEnabled: pickBool("orpEnabled"),
      theme: rawTheme === "dark" ? "dark" : "light",
      soundEnabled: pickBool("soundEnabled"),
      ttsEnabled: pickBool("ttsEnabled")
    };
  }

  function sanitizeStatsRecord(rawStats) {
    const base = createInitialState().stats;
    if (!rawStats || typeof rawStats !== "object" || Array.isArray(rawStats)) {
      return base;
    }
    const toNonNegInt = (val) => {
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
    };
    const toPosLatency = (val) => {
      const n = Number(val);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
    };
    return {
      totalSessions: toNonNegInt(rawStats.totalSessions),
      totalWordsRetrieved: toNonNegInt(rawStats.totalWordsRetrieved),
      totalActiveRecalls: toNonNegInt(rawStats.totalActiveRecalls),
      correctActiveRecalls: toNonNegInt(rawStats.correctActiveRecalls),
      fastestLatencyMs: toPosLatency(rawStats.fastestLatencyMs),
      avgLatencyMs: toPosLatency(rawStats.avgLatencyMs)
    };
  }

  /**
   * Creates a stateful MemoryStore instance with full SRS & Weak-Chunk management.
   */
  function createMemoryStore(externalStorage) {
    const adapter = createSafeStorageAdapter(externalStorage);
    let state = loadState();

    function loadState() {
      const base = createInitialState();
      const raw = adapter.getItem(STORAGE_KEY);
      if (!raw) return base;

      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return base;

        const needsV2Migration = !(Number(parsed.version) >= 2);
        if (
          parsed.settings &&
          typeof parsed.settings === "object" &&
          !Array.isArray(parsed.settings)
        ) {
          base.settings = sanitizeSettingsRecord(DEFAULT_SETTINGS, parsed.settings);
        }
        // Migrate legacy v1 dark-slate default to v2 Frutiger Aero daylight once while preserving all other settings
        if (needsV2Migration) {
          base.settings.theme = DEFAULT_SETTINGS.theme;
        }

        if (Array.isArray(parsed.passages)) {
          base.passages = parsed.passages
            .map((p, idx) => sanitizePassageRecord(p, idx))
            .filter(Boolean);
        }

        if (Array.isArray(parsed.weakChunks)) {
          base.weakChunks = parsed.weakChunks
            .map((w, idx) => sanitizeWeakChunkRecord(w, idx))
            .filter(Boolean);
        }

        if (parsed.stats && typeof parsed.stats === "object" && !Array.isArray(parsed.stats)) {
          base.stats = sanitizeStatsRecord(parsed.stats);
        }

        if (needsV2Migration) {
          adapter.setItem(STORAGE_KEY, JSON.stringify(base));
        }
      } catch (_) {
        return createInitialState();
      }
      return base;
    }

    function persist() {
      adapter.setItem(STORAGE_KEY, JSON.stringify(state));
    }

    function getState() {
      return state;
    }

    function updateSettings(patch = {}) {
      state.settings = sanitizeSettingsRecord(state.settings, patch);
      persist();
      return state.settings;
    }

    function savePassage(input = {}, nowMs = Date.now()) {
      const cleanText = ChunkEngine.sanitizeInputText(input.text || "");
      const parsed = ChunkEngine.buildChunks(cleanText, { chunkSize: 1 });
      if (!cleanText || parsed.totalWords === 0) {
        return null;
      }

      // Deduplicate by exact text if already saved
      const existing = state.passages.find((p) => p.text === cleanText);
      if (existing) {
        if (input.title && input.title.trim()) {
          existing.title = input.title.trim().slice(0, 100);
        }
        existing.preferredChunkSize = ChunkEngine.clampChunkSize(
          input.preferredChunkSize || existing.preferredChunkSize
        );
        existing.preferredMsPerWord = Math.max(
          40,
          Math.min(5000, Number(input.preferredMsPerWord) || existing.preferredMsPerWord)
        );
        persist();
        return existing;
      }

      const rec = sanitizePassageRecord(
        {
          id: `p_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
          title: input.title,
          text: cleanText,
          preferredChunkSize: input.preferredChunkSize || state.settings.chunkSize,
          preferredMsPerWord: input.preferredMsPerWord || state.settings.msPerWord,
          stage: 0,
          easeFactor: 2.3,
          intervalMinutes: 0,
          reviewCount: 0,
          createdAt: nowMs,
          lastReviewedAt: nowMs,
          nextReviewAt: nowMs
        },
        state.passages.length
      );

      if (!rec) return null;
      state.passages.unshift(rec);
      persist();
      return rec;
    }

    function removePassage(id) {
      const before = state.passages.length;
      state.passages = state.passages.filter((p) => p.id !== id);
      if (state.passages.length !== before) persist();
      return state.passages.length !== before;
    }

    function recordPassageReview(id, { grade = 3, accuracy = 100, latencyMs = null } = {}, nowMs = Date.now()) {
      const item = state.passages.find((p) => p.id === id);
      if (!item) return null;

      const srs = computeNextSrsState(item, grade, latencyMs, nowMs);
      Object.assign(item, srs, {
        lastAccuracy: Math.max(0, Math.min(100, Math.round(Number(accuracy) || 0)))
      });
      persist();
      return item;
    }

    function registerWeakChunk(chunkText, options = {}, nowMs = Date.now()) {
      const clean = ChunkEngine.sanitizeInputText(chunkText || "");
      const norm = normalizeForComparison(clean);
      if (!clean || !norm) return null;

      let existing = state.weakChunks.find((w) => w.normalized === norm);
      if (existing) {
        if (!options.isPinOnly) {
          existing.missCount += 1;
          existing.hitStreak = 0;
        }
        if (options.pinned !== undefined) existing.pinned = Boolean(options.pinned);
        existing.updatedAt = nowMs;
      } else {
        existing = sanitizeWeakChunkRecord(
          {
            id: `wc_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
            text: clean,
            chunkSize: options.chunkSize || state.settings.chunkSize,
            sourceTitle: options.sourceTitle || "인출 훈련",
            missCount: options.isPinOnly ? 0 : 1,
            hitStreak: 0,
            pinned: Boolean(options.pinned),
            createdAt: nowMs,
            updatedAt: nowMs
          },
          state.weakChunks.length
        );
        if (existing) state.weakChunks.unshift(existing);
      }
      persist();
      return existing;
    }

    function togglePinChunk(chunkText, options = {}, nowMs = Date.now()) {
      const clean = ChunkEngine.sanitizeInputText(chunkText || "");
      const norm = normalizeForComparison(clean);
      if (!clean || !norm) return { pinned: false, item: null };

      const existing = state.weakChunks.find((w) => w.normalized === norm);
      if (existing && existing.pinned) {
        existing.pinned = false;
        if (existing.missCount === 0 || existing.hitStreak >= 3) {
          state.weakChunks = state.weakChunks.filter((w) => w.id !== existing.id);
          persist();
          return { pinned: false, item: null };
        }
        persist();
        return { pinned: false, item: existing };
      }

      const item = registerWeakChunk(
        clean,
        { ...options, pinned: true, isPinOnly: true },
        nowMs
      );
      return { pinned: true, item };
    }

    function isChunkPinned(chunkText) {
      const norm = normalizeForComparison(chunkText || "");
      if (!norm) return false;
      return state.weakChunks.some((w) => w.normalized === norm && w.pinned);
    }

    function recordWeakChunkSuccess(chunkText, nowMs = Date.now()) {
      const norm = normalizeForComparison(chunkText || "");
      if (!norm) return null;
      const existing = state.weakChunks.find((w) => w.normalized === norm);
      if (!existing) return null;

      existing.hitStreak += 1;
      existing.updatedAt = nowMs;
      // Graduate unpinned weak chunks after 3 consecutive successful active recalls
      if (!existing.pinned && existing.hitStreak >= 3) {
        state.weakChunks = state.weakChunks.filter((w) => w.id !== existing.id);
        persist();
        return { graduated: true, item: existing };
      }
      persist();
      return { graduated: false, item: existing };
    }

    function removeWeakChunk(id) {
      const before = state.weakChunks.length;
      state.weakChunks = state.weakChunks.filter((w) => w.id !== id);
      if (state.weakChunks.length !== before) persist();
      return state.weakChunks.length !== before;
    }

    function buildWeakChunkDrillText() {
      if (state.weakChunks.length === 0) return "";
      return state.weakChunks.map((w) => w.text).join("\n");
    }

    function recordSessionMetrics({ wordsRetrieved = 0, recalls = 0, correctRecalls = 0, latencies = [] } = {}) {
      state.stats.totalSessions += 1;
      state.stats.totalWordsRetrieved += Math.max(0, Number(wordsRetrieved) || 0);
      state.stats.totalActiveRecalls += Math.max(0, Number(recalls) || 0);
      state.stats.correctActiveRecalls += Math.max(0, Number(correctRecalls) || 0);

      const validLat = (Array.isArray(latencies) ? latencies : []).filter(
        (v) => typeof v === "number" && Number.isFinite(v) && v > 0
      );

      for (const ms of validLat) {
        const rounded = Math.round(ms);
        state.stats.fastestLatencyMs =
          state.stats.fastestLatencyMs === null
            ? rounded
            : Math.min(state.stats.fastestLatencyMs, rounded);
        state.stats.avgLatencyMs =
          state.stats.avgLatencyMs === null
            ? rounded
            : Math.round(state.stats.avgLatencyMs * 0.7 + rounded * 0.3);
      }

      persist();
      return state.stats;
    }

    function getDuePassages(nowMs = Date.now()) {
      return state.passages.filter((p) => isDueForReview(p, nowMs));
    }

    function exportBackupJson() {
      return JSON.stringify(
        {
          app: "rapid-word-retriever",
          version: 2,
          exportedAt: new Date().toISOString(),
          data: state
        },
        null,
        2
      );
    }

    function importBackupJson(jsonStr) {
      let parsed;
      try {
        parsed = JSON.parse(jsonStr);
      } catch (_) {
        return { ok: false, error: "유효한 JSON 형식이 아닙니다." };
      }

      const payload =
        parsed && parsed.data && typeof parsed.data === "object" && !Array.isArray(parsed.data)
          ? parsed.data
          : parsed;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        return { ok: false, error: "백업 데이터 구조를 찾을 수 없습니다." };
      }

      const hasPassagesKey = Array.isArray(payload.passages);
      const hasWeakChunksKey = Array.isArray(payload.weakChunks);
      const hasStatsKey = Boolean(
        payload.stats && typeof payload.stats === "object" && !Array.isArray(payload.stats)
      );
      const hasSettingsKey = Boolean(
        payload.settings &&
          typeof payload.settings === "object" &&
          !Array.isArray(payload.settings)
      );

      if (!hasPassagesKey && !hasWeakChunksKey && !hasStatsKey && !hasSettingsKey) {
        return { ok: false, error: "백업 데이터 구조를 찾을 수 없습니다." };
      }

      const passages = hasPassagesKey
        ? payload.passages.map((p, idx) => sanitizePassageRecord(p, idx)).filter(Boolean)
        : [];
      const weakChunks = hasWeakChunksKey
        ? payload.weakChunks.map((w, idx) => sanitizeWeakChunkRecord(w, idx)).filter(Boolean)
        : [];

      state.passages = passages;
      state.weakChunks = weakChunks;
      state.stats = hasStatsKey
        ? sanitizeStatsRecord(payload.stats)
        : createInitialState().stats;
      if (hasSettingsKey) {
        state.settings = sanitizeSettingsRecord(DEFAULT_SETTINGS, payload.settings);
      }
      persist();

      return {
        ok: true,
        importedPassages: passages.length,
        importedWeakChunks: weakChunks.length
      };
    }

    return {
      getState,
      updateSettings,
      savePassage,
      removePassage,
      recordPassageReview,
      registerWeakChunk,
      togglePinChunk,
      isChunkPinned,
      recordWeakChunkSuccess,
      removeWeakChunk,
      buildWeakChunkDrillText,
      recordSessionMetrics,
      getDuePassages,
      exportBackupJson,
      importBackupJson
    };
  }

  return {
    STORAGE_KEY,
    SRS_STAGES,
    STARTER_PRESETS,
    DEFAULT_SETTINGS,
    normalizeForComparison,
    buildCharDiff,
    evaluateRecallAttempt,
    selectClozeChunkIndices,
    computeNextSrsState,
    estimateRetentionPercent,
    isDueForReview,
    createMemoryStore
  };
});
