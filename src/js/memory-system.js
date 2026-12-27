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
      title: "🧠 인지심리학 · 장기기억 고속 안착 원리",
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
      title: "🌐 영어 직독직해 · 청킹 스피드 인출",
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
      title: "📘 전공 · 자격증 핵심 정의 암기",
      category: "시험암기",
      recommendedChunkSize: 2,
      recommendedMsPerWord: 280,
      text:
        "작동기억은 정보를 일시적으로 유지하고 조작하는 제한된 용량의 인지 체계이며 의미 단위로 청킹할 때 처리 효율이 극대화된다. " +
        "간격 반복 학습은 망각이 시작되기 직전 시점에 능동적 인출을 유도하여 기억 흔적의 저장 강도와 인출 속도를 동시에 높인다."
    },
    {
      id: "preset-speech-pitch",
      title: "🎤 면접 · 발표 핵심 스피치 각인",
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
    theme: "dark",
    soundEnabled: false,
    ttsEnabled: false
  };

  function normalizeForComparison(str) {
    if (typeof str !== "string") return "";
    const tokens = str
      .replace(/[\uFEFF\u200B-\u200D]/g, "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    const cores = tokens.map((tok) => {
      const aff = ChunkEngine.splitWordAffixes(tok);
      return (aff.coreText || tok).toLowerCase();
    });

    return cores.join(" ").trim();
  }

  /**
   * Builds a character-level diff between expected text and user attempt for Hypercorrection feedback.
   */
  function buildCharDiff(expectedStr, actualStr) {
    const expChars = Array.from(expectedStr);
    const actChars = Array.from(actualStr);
    const maxLen = Math.max(expChars.length, actChars.length);
    const diff = [];
    let matches = 0;

    for (let i = 0; i < maxLen; i++) {
      const e = i < expChars.length ? expChars[i] : null;
      const a = i < actChars.length ? actChars[i] : null;

      if (e !== null && a !== null) {
        if (e.toLowerCase() === a.toLowerCase()) {
          matches++;
          diff.push({ status: "match", char: e, actualChar: a });
        } else {
          diff.push({ status: "wrong", char: e, actualChar: a });
        }
      } else if (e !== null && a === null) {
        diff.push({ status: "missing", char: e, actualChar: "" });
      } else if (e === null && a !== null) {
        diff.push({ status: "extra", char: "", actualChar: a });
      }
    }

    const similarity = maxLen === 0 ? 1 : matches / maxLen;
    return { diff, similarity };
  }

  /**
   * Evaluates a user's typed active-recall attempt against a target chunk.
   * Accepts exact matches as well as punctuation-stripped core matches (case-insensitive for Latin).
   */
  function evaluateRecallAttempt(chunk, userInput) {
    const expectedSurface = chunk && typeof chunk.text === "string" ? chunk.text.trim() : "";
    const rawAttempt = typeof userInput === "string" ? userInput.trim() : "";

    const expectedCore = normalizeForComparison(expectedSurface);
    const attemptCore = normalizeForComparison(rawAttempt);

    const isExact = rawAttempt === expectedSurface && expectedSurface.length > 0;
    const isCorrect =
      expectedCore.length > 0
        ? attemptCore === expectedCore
        : rawAttempt === expectedSurface && expectedSurface.length > 0;

    const { diff, similarity } = buildCharDiff(
      isCorrect ? expectedSurface : expectedCore || expectedSurface,
      isCorrect ? expectedSurface : attemptCore || rawAttempt
    );

    return {
      isCorrect,
      isExact,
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
      version: 1,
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

    const now = Date.now();
    return {
      id: typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `wc_${now}_${index}`,
      text,
      normalized: norm,
      chunkSize: ChunkEngine.clampChunkSize(rec.chunkSize || 1),
      sourceTitle: typeof rec.sourceTitle === "string" ? rec.sourceTitle.slice(0, 60) : "직접 입력",
      missCount: Math.max(1, Number(rec.missCount) || 1),
      hitStreak: Math.max(0, Number(rec.hitStreak) || 0),
      pinned: Boolean(rec.pinned),
      createdAt: Number(rec.createdAt) || now,
      updatedAt: Number(rec.updatedAt) || now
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
        if (!parsed || typeof parsed !== "object") return base;

        if (parsed.settings && typeof parsed.settings === "object") {
          base.settings = {
            ...DEFAULT_SETTINGS,
            ...parsed.settings,
            chunkSize: ChunkEngine.clampChunkSize(parsed.settings.chunkSize ?? 1),
            msPerWord: Math.max(40, Math.min(5000, Number(parsed.settings.msPerWord) || 250))
          };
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

        if (parsed.stats && typeof parsed.stats === "object") {
          base.stats = {
            ...base.stats,
            totalSessions: Math.max(0, Number(parsed.stats.totalSessions) || 0),
            totalWordsRetrieved: Math.max(0, Number(parsed.stats.totalWordsRetrieved) || 0),
            totalActiveRecalls: Math.max(0, Number(parsed.stats.totalActiveRecalls) || 0),
            correctActiveRecalls: Math.max(0, Number(parsed.stats.correctActiveRecalls) || 0),
            fastestLatencyMs:
              Number(parsed.stats.fastestLatencyMs) > 0
                ? Math.round(Number(parsed.stats.fastestLatencyMs))
                : null,
            avgLatencyMs:
              Number(parsed.stats.avgLatencyMs) > 0
                ? Math.round(Number(parsed.stats.avgLatencyMs))
                : null
          };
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
      const next = { ...state.settings, ...patch };
      next.chunkSize = ChunkEngine.clampChunkSize(next.chunkSize);
      next.msPerWord = Math.max(40, Math.min(5000, Math.round(Number(next.msPerWord) || 250)));
      if (next.speedScalingMode !== "fixed") next.speedScalingMode = "proportional";
      if (!["chosung", "firstChar", "blind"].includes(next.cueStyle)) {
        next.cueStyle = "chosung";
      }
      if (next.theme !== "light") next.theme = "dark";
      state.settings = next;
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
        existing.missCount += options.isPinOnly ? 0 : 1;
        existing.hitStreak = 0;
        if (options.pinned !== undefined) existing.pinned = Boolean(options.pinned);
        existing.updatedAt = nowMs;
      } else {
        existing = sanitizeWeakChunkRecord(
          {
            id: `wc_${nowMs}_${Math.random().toString(36).slice(2, 7)}`,
            text: clean,
            chunkSize: options.chunkSize || state.settings.chunkSize,
            sourceTitle: options.sourceTitle || "인출 훈련",
            missCount: 1,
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
        if (existing.missCount <= 1 && existing.hitStreak > 0) {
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
      return state.weakChunks.map((w) => w.text).join(". ") + ".";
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
          version: 1,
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

      const payload = parsed && parsed.data && typeof parsed.data === "object" ? parsed.data : parsed;
      if (!payload || typeof payload !== "object") {
        return { ok: false, error: "백업 데이터 구조를 찾을 수 없습니다." };
      }

      const passages = Array.isArray(payload.passages)
        ? payload.passages.map((p, idx) => sanitizePassageRecord(p, idx)).filter(Boolean)
        : [];
      const weakChunks = Array.isArray(payload.weakChunks)
        ? payload.weakChunks.map((w, idx) => sanitizeWeakChunkRecord(w, idx)).filter(Boolean)
        : [];

      state.passages = passages;
      state.weakChunks = weakChunks;
      if (payload.settings && typeof payload.settings === "object") {
        updateSettings(payload.settings);
      } else {
        persist();
      }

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
