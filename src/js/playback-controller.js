/**
 * PlaybackController — Drift-Compensated Word/Chunk Retrieval State Machine
 *
 * Supports:
 * - 1-word, 2-word, and 3-word disjoint chunk presentation with live hot-swapping
 * - Custom speed control (40ms ~ 5000ms per word / 12 ~ 1500 WPM), proportional or fixed chunk timing
 * - 4 Cognitive Modes:
 *    1) "rsvp"  : Rapid Serial Chunk Priming
 *    2) "cued"  : Two-Phase Chosung/Initial Cue -> Answer Reveal
 *    3) "cloze" : Active Recall Cloze Test (Typed + Mental Flip + Hypercorrection Revenge Queue)
 *    4) "auto4" : 4-Stage Automated Long-Term Memory Consolidation Loop
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    const ChunkEngine = require("./chunk-engine.js");
    const MemorySystem = require("./memory-system.js");
    module.exports = factory(ChunkEngine, MemorySystem);
  } else {
    root.PlaybackController = factory(root.ChunkEngine, root.MemorySystem);
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function (ChunkEngine, MemorySystem) {
  "use strict";

  const MIN_MS_PER_WORD = 40;
  const MAX_MS_PER_WORD = 5000;
  const MIN_WPM = 12;
  const MAX_WPM = 1500;

  const AUTO4_STEPS = [
    {
      step: 1,
      total: 4,
      id: "encode",
      title: "1단계 · 고속 청크 각인",
      description: "선택한 단어 묶음 단위로 전체 문장의 의미 구조를 빠르게 스캔합니다.",
      subMode: "rsvp",
      cueStyleOverride: null,
      speedMultiplier: 1.0
    },
    {
      step: 2,
      total: 4,
      id: "cued_chosung",
      title: "2단계 · 초성·첫글자 선행 인출",
      description: "초성/첫글자 단서를 보고 정답이 뜨기 전에 뇌에서 먼저 단어를 꺼냅니다.",
      subMode: "cued",
      cueStyleOverride: "chosung",
      speedMultiplier: 1.05
    },
    {
      step: 3,
      total: 4,
      id: "cued_blind",
      title: "3단계 · 무단서 블라인드 예측",
      description: "글자 단서 없이 빈칸 실루엣만 보고 다음 단어 묶음을 능동적으로 예측합니다.",
      subMode: "cued",
      cueStyleOverride: "blind",
      speedMultiplier: 1.0
    },
    {
      step: 4,
      total: 4,
      id: "cloze_verify",
      title: "4단계 · 핵심 청크 능동 회상 & 취약 리벤지",
      description: "핵심 구간을 직접 인출해 장기기억 안착을 확정하고 틀린 청크를 즉시 재각인합니다.",
      subMode: "cloze",
      cueStyleOverride: null,
      speedMultiplier: 1.0
    }
  ];

  function clampMsPerWord(ms, fallback = 250) {
    if (ms === null || ms === undefined) return fallback;
    if (typeof ms === "string" && ms.trim() === "") return fallback;
    const num = Number(ms);
    if (!Number.isFinite(num)) return fallback;
    return Math.max(MIN_MS_PER_WORD, Math.min(MAX_MS_PER_WORD, Math.round(num)));
  }

  function msToWpm(msPerWord) {
    const cleanMs = clampMsPerWord(msPerWord);
    return Math.max(MIN_WPM, Math.min(MAX_WPM, Math.round(60000 / cleanMs)));
  }

  function wpmToMs(wpm) {
    const num = Number(wpm);
    if (!Number.isFinite(num) || num <= 0) return 250;
    const clampedWpm = Math.max(MIN_WPM, Math.min(MAX_WPM, num));
    return clampMsPerWord(Math.round(60000 / clampedWpm));
  }

  /**
   * Computes exact display duration in milliseconds for a given chunk.
   */
  function computeChunkDurationMs(chunk, config = {}) {
    const msPerWord = clampMsPerWord(config.msPerWord ?? 250);
    const wordCount = chunk && chunk.wordCount ? Math.max(1, chunk.wordCount) : 1;
    const scalingMode = config.speedScalingMode === "fixed" ? "fixed" : "proportional";
    const speedMultiplier = Number(config.speedMultiplier) > 0 ? Number(config.speedMultiplier) : 1.0;

    let duration = scalingMode === "fixed" ? msPerWord : msPerWord * wordCount;
    duration = duration / speedMultiplier;

    if (config.cognitivePause) {
      if (chunk && chunk.hasTerminalPunct) {
        duration *= 1.35;
      } else if (chunk && chunk.hasClausePunct) {
        duration *= 1.18;
      }
      const avgChars = chunk && chunk.charCount ? chunk.charCount / wordCount : 0;
      if (avgChars >= 7) {
        duration *= 1.12;
      }
    }

    return Math.max(MIN_MS_PER_WORD, Math.round(duration));
  }

  function createPlaybackController(options = {}) {
    const nowFn =
      typeof options.now === "function"
        ? options.now
        : () => (typeof performance !== "undefined" && performance.now ? performance.now() : Date.now());
    const setTimerFn = typeof options.setTimeout === "function" ? options.setTimeout : setTimeout;
    const clearTimerFn = typeof options.clearTimeout === "function" ? options.clearTimeout : clearTimeout;

    const listeners = new Set();

    let config = {
      chunkSize: ChunkEngine.clampChunkSize(options.chunkSize ?? 1),
      msPerWord: clampMsPerWord(options.msPerWord ?? 250),
      speedScalingMode: options.speedScalingMode === "fixed" ? "fixed" : "proportional",
      cognitivePause: options.cognitivePause !== false,
      respectSentenceBoundaries: options.respectSentenceBoundaries !== false,
      cueStyle: ["chosung", "firstChar", "blind"].includes(options.cueStyle)
        ? options.cueStyle
        : "chosung",
      cueRatio: Math.max(0.25, Math.min(0.8, Number(options.cueRatio) || 0.55)),
      clozeDensity: Math.max(0.2, Math.min(1.0, Number(options.clozeDensity) || 0.4)),
      loopPlayback: Boolean(options.loopPlayback),
      priorityWeakTexts: Array.isArray(options.priorityWeakTexts) ? options.priorityWeakTexts : []
    };

    let rawText = "";
    let isDrillDoc = false;
    let drillCustomGrouping = false;
    let parsedDoc = ChunkEngine.buildChunks("", {
      chunkSize: config.chunkSize,
      respectSentenceBoundaries: config.respectSentenceBoundaries
    });

    let mode = "rsvp"; // "rsvp" | "cued" | "cloze" | "auto4"
    let status = "idle"; // "idle" | "playing" | "paused" | "cloze_prompt" | "cloze_rate" | "cloze_feedback" | "step_transition" | "completed"
    let subPhase = "reveal"; // "cue" | "reveal" | "cloze_hidden"
    let currentIndex = 0;

    // Auto-4 state
    let auto4StepIndex = 0;

    // Cloze & Revenge state
    let clozeTargetSet = new Set();
    let revengeQueue = []; // array of chunk objects missed during active recall
    let inRevengePhase = false;
    let revengeCursor = 0;
    let hintLevel = 0; // 0: blind, 1: chosung, 2: firstChar
    let promptStartedAt = 0;
    let lastClozeFeedback = null;

    // Session metrics
    let sessionMetrics = createFreshMetrics();

    // Concurrency & residual timing state
    let runToken = 0;
    let activeTimerId = null;
    let phaseDeadlineAt = 0;
    let remainingPhaseMs = 0;
    let remainingRevealAfterCueMs = 0;

    function createFreshMetrics() {
      return {
        chunksSeen: 0,
        wordsRetrieved: 0,
        clozeTotal: 0,
        clozeAttempted: 0,
        clozeCorrect: 0,
        revengeResolved: 0,
        latenciesMs: [],
        missedChunkTexts: []
      };
    }

    function cancelTimer() {
      runToken += 1;
      if (activeTimerId !== null) {
        clearTimerFn(activeTimerId);
        activeTimerId = null;
      }
    }

    function getEffectiveSubMode() {
      if (mode === "auto4") {
        return AUTO4_STEPS[auto4StepIndex].subMode;
      }
      return mode;
    }

    function getEffectiveCueStyle() {
      if (mode === "auto4") {
        const override = AUTO4_STEPS[auto4StepIndex].cueStyleOverride;
        if (override) return override;
      }
      return config.cueStyle;
    }

    function getEffectiveSpeedMultiplier() {
      if (mode === "auto4") {
        return AUTO4_STEPS[auto4StepIndex].speedMultiplier || 1.0;
      }
      return 1.0;
    }

    function getCurrentChunk() {
      if (inRevengePhase) {
        return revengeQueue[revengeCursor] || null;
      }
      return parsedDoc.chunks[currentIndex] || null;
    }

    function rebuildClozeTargets() {
      if (isDrillDoc) {
        clozeTargetSet = new Set(parsedDoc.chunks.map((_, idx) => idx));
        sessionMetrics.clozeTotal = clozeTargetSet.size;
        return;
      }
      const indices = MemorySystem.selectClozeChunkIndices(parsedDoc.chunks, {
        density: config.clozeDensity,
        priorityTexts: config.priorityWeakTexts
      });
      clozeTargetSet = new Set(indices);
      sessionMetrics.clozeTotal = clozeTargetSet.size;
    }

    function computeIdleSubPhase() {
      const eff = getEffectiveSubMode();
      if (eff === "cued") return "cue";
      if (eff === "cloze" && (inRevengePhase || clozeTargetSet.has(currentIndex))) {
        return "cloze_hidden";
      }
      return "reveal";
    }

    function emit(eventType = "state") {
      const snapshot = getSnapshot(eventType);
      for (const fn of listeners) {
        try {
          fn(snapshot);
        } catch (_) {
          // Listener isolation
        }
      }
      return snapshot;
    }

    function getDisplayedCueText(chunk, overrideStyle) {
      if (!chunk) return "";
      const style = overrideStyle || getEffectiveCueStyle();
      if (style === "firstChar") return chunk.cueFirstChar;
      if (style === "blind") return chunk.cueBlind;
      return chunk.cueChosung;
    }

    function getSnapshot(eventType = "state") {
      const chunk = getCurrentChunk();
      const effMode = getEffectiveSubMode();
      const effCueStyle = getEffectiveCueStyle();
      const currentDurationMs = chunk
        ? computeChunkDurationMs(chunk, {
            ...config,
            speedMultiplier: getEffectiveSpeedMultiplier()
          })
        : computeChunkDurationMs(
            { wordCount: config.chunkSize, charCount: config.chunkSize * 3 },
            config
          );

      let clozeCueText = "";
      if (chunk && (status === "cloze_prompt" || effMode === "cloze")) {
        if (hintLevel === 0) clozeCueText = chunk.cueBlind;
        else if (hintLevel === 1) clozeCueText = chunk.cueChosung;
        else clozeCueText = chunk.cueFirstChar;
      }

      const avgLatencyMs =
        sessionMetrics.latenciesMs.length > 0
          ? Math.round(
              sessionMetrics.latenciesMs.reduce((a, b) => a + b, 0) /
                sessionMetrics.latenciesMs.length
            )
          : null;

      const isClozeTarget =
        effMode === "cloze" && (inRevengePhase || clozeTargetSet.has(currentIndex));
      const isCurrentChunkMasked =
        status === "cloze_prompt" ||
        (isClozeTarget && (status === "idle" || status === "paused"));

      return {
        eventType,
        mode,
        effectiveMode: effMode,
        effectiveCueStyle: effCueStyle,
        isDrillDoc,
        status,
        subPhase,
        config: { ...config, wpm: msToWpm(config.msPerWord) },
        totalSentences: parsedDoc.totalSentences,
        totalWords: parsedDoc.totalWords,
        totalChunks: parsedDoc.totalChunks,
        currentIndex,
        currentChunk: chunk,
        currentDurationMs,
        displayedCueText: getDisplayedCueText(chunk, effCueStyle),
        clozeCueText,
        hintLevel,
        inRevengePhase,
        revengeIndex: revengeCursor,
        revengeTotal: revengeQueue.length,
        revengeRemaining: inRevengePhase ? Math.max(0, revengeQueue.length - revengeCursor) : revengeQueue.length,
        isClozeTarget,
        isCurrentChunkMasked,
        clozeTargetIndices: Array.from(clozeTargetSet),
        lastClozeFeedback,
        auto4Step: mode === "auto4" ? AUTO4_STEPS[auto4StepIndex] : null,
        sentences: parsedDoc.sentences,
        chunks: parsedDoc.chunks,
        metrics: {
          ...sessionMetrics,
          avgLatencyMs,
          accuracyPercent:
            sessionMetrics.clozeAttempted > 0
              ? Math.round((sessionMetrics.clozeCorrect / sessionMetrics.clozeAttempted) * 100)
              : null
        }
      };
    }

    function subscribe(listener) {
      if (typeof listener !== "function") return () => {};
      listeners.add(listener);
      return () => listeners.delete(listener);
    }

    function enterClozePromptForCurrentChunk() {
      cancelTimer();
      status = "cloze_prompt";
      subPhase = "cloze_hidden";
      hintLevel = 0;
      lastClozeFeedback = null;
      promptStartedAt = nowFn();
      emit("cloze_prompt");
    }

    function scheduleCurrentChunkPlayback(resumeOnly = false) {
      cancelTimer();
      const token = runToken;
      const chunk = getCurrentChunk();

      if (!chunk) {
        status = "idle";
        emit("empty");
        return;
      }

      const effMode = getEffectiveSubMode();

      // In Cloze mode, target chunks stop for active user retrieval!
      if (effMode === "cloze" && (inRevengePhase || clozeTargetSet.has(currentIndex))) {
        enterClozePromptForCurrentChunk();
        return;
      }

      status = "playing";
      const totalMs = computeChunkDurationMs(chunk, {
        ...config,
        speedMultiplier: getEffectiveSpeedMultiplier()
      });

      if (effMode === "cued") {
        let cueMs;
        let revealMs;

        if (resumeOnly && remainingPhaseMs > 0) {
          if (subPhase === "cue") {
            cueMs = remainingPhaseMs;
            revealMs = remainingRevealAfterCueMs > 0 ? remainingRevealAfterCueMs : Math.round(totalMs * (1 - config.cueRatio));
          } else {
            cueMs = 0;
            revealMs = remainingPhaseMs;
          }
        } else {
          subPhase = "cue";
          cueMs = Math.max(16, Math.round(totalMs * config.cueRatio));
          revealMs = Math.max(16, totalMs - cueMs);
        }

        remainingPhaseMs = 0;
        remainingRevealAfterCueMs = 0;

        if (subPhase === "cue" && cueMs > 0) {
          phaseDeadlineAt = nowFn() + cueMs;
          remainingRevealAfterCueMs = revealMs;
          emit("chunk_cue");

          activeTimerId = setTimerFn(() => {
            if (token !== runToken) return;
            subPhase = "reveal";
            remainingRevealAfterCueMs = 0;
            phaseDeadlineAt = nowFn() + revealMs;
            emit("chunk_reveal");

            activeTimerId = setTimerFn(() => {
              if (token !== runToken) return;
              onChunkFinished(chunk);
            }, revealMs);
          }, cueMs);
        } else {
          subPhase = "reveal";
          phaseDeadlineAt = nowFn() + revealMs;
          emit("chunk_reveal");

          activeTimerId = setTimerFn(() => {
            if (token !== runToken) return;
            onChunkFinished(chunk);
          }, revealMs);
        }
      } else {
        // RSVP or non-target context chunk in Cloze mode
        subPhase = "reveal";
        const waitMs = resumeOnly && remainingPhaseMs > 0 ? remainingPhaseMs : totalMs;
        remainingPhaseMs = 0;
        phaseDeadlineAt = nowFn() + waitMs;
        emit("chunk_show");

        activeTimerId = setTimerFn(() => {
          if (token !== runToken) return;
          onChunkFinished(chunk);
        }, waitMs);
      }
    }

    function onChunkFinished(chunk) {
      if (chunk) {
        sessionMetrics.chunksSeen += 1;
        sessionMetrics.wordsRetrieved += chunk.wordCount;
      }

      if (currentIndex + 1 < parsedDoc.totalChunks) {
        currentIndex += 1;
        scheduleCurrentChunkPlayback(false);
        return;
      }

      // Reached end of main chunks: check if Cloze mode has missed chunks in revengeQueue!
      const effMode = getEffectiveSubMode();
      if (effMode === "cloze" && !inRevengePhase && revengeQueue.length > 0) {
        inRevengePhase = true;
        revengeCursor = 0;
        enterClozePromptForCurrentChunk();
        return;
      }

      // Check if in Auto-4 consolidation pipeline and more steps remain
      if (mode === "auto4" && auto4StepIndex + 1 < AUTO4_STEPS.length) {
        advanceToNextAuto4Step();
        return;
      }

      // Check loop playback for RSVP / Cued
      if (config.loopPlayback && (mode === "rsvp" || mode === "cued") && parsedDoc.totalChunks > 0) {
        currentIndex = 0;
        scheduleCurrentChunkPlayback(false);
        return;
      }

      cancelTimer();
      status = "completed";
      subPhase = "reveal";
      emit("completed");
    }

    function advanceToNextAuto4Step() {
      cancelTimer();
      const token = runToken;
      auto4StepIndex += 1;
      currentIndex = 0;
      inRevengePhase = false;
      revengeQueue = [];
      revengeCursor = 0;
      if (AUTO4_STEPS[auto4StepIndex].subMode === "cloze") {
        rebuildClozeTargets();
      }
      status = "step_transition";
      subPhase = "reveal";
      emit("auto4_step_change");

      activeTimerId = setTimerFn(() => {
        if (token !== runToken) return;
        scheduleCurrentChunkPlayback(false);
      }, 850);
    }

    function setText(newText, resetOptions = {}) {
      cancelTimer();
      isDrillDoc = false;
      drillCustomGrouping = false;
      rawText = typeof newText === "string" ? newText : "";
      if (resetOptions.chunkSize !== undefined) {
        config.chunkSize = ChunkEngine.clampChunkSize(resetOptions.chunkSize);
      }
      if (resetOptions.msPerWord !== undefined) {
        config.msPerWord = clampMsPerWord(resetOptions.msPerWord, config.msPerWord);
      }
      if (Array.isArray(resetOptions.priorityWeakTexts)) {
        config.priorityWeakTexts = resetOptions.priorityWeakTexts;
      }

      parsedDoc = ChunkEngine.buildChunks(rawText, {
        chunkSize: config.chunkSize,
        respectSentenceBoundaries: config.respectSentenceBoundaries
      });

      currentIndex = 0;
      auto4StepIndex = 0;
      inRevengePhase = false;
      revengeQueue = [];
      revengeCursor = 0;
      hintLevel = 0;
      lastClozeFeedback = null;
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      sessionMetrics = createFreshMetrics();
      rebuildClozeTargets();

      status = "idle";
      subPhase = computeIdleSubPhase();
      return emit("text_loaded");
    }

    function startWeakDrill(weakChunkTexts, autoStart = true) {
      cancelTimer();
      const list = Array.isArray(weakChunkTexts)
        ? weakChunkTexts.map((t) => ChunkEngine.sanitizeInputText(t)).filter(Boolean)
        : [];
      isDrillDoc = true;
      drillCustomGrouping = true;
      rawText = list.join("\n");
      parsedDoc = ChunkEngine.buildDrillChunks(list, config.chunkSize);

      mode = "cloze";
      auto4StepIndex = 0;
      currentIndex = 0;
      inRevengePhase = false;
      revengeQueue = [];
      revengeCursor = 0;
      hintLevel = 0;
      lastClozeFeedback = null;
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      sessionMetrics = createFreshMetrics();
      rebuildClozeTargets();

      status = "idle";
      subPhase = computeIdleSubPhase();

      if (autoStart && parsedDoc.totalChunks > 0) {
        emit("weak_drill_started");
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("weak_drill_started");
      }
      return emit("weak_drill_loaded");
    }

    function play() {
      if (parsedDoc.totalChunks === 0) {
        status = "idle";
        return emit("empty");
      }

      if (status === "playing") {
        return getSnapshot("noop");
      }

      if (status === "cloze_prompt" || status === "cloze_rate") {
        return getSnapshot("awaiting_recall");
      }

      if (status === "cloze_feedback") {
        return confirmClozeContinue();
      }

      if (status === "step_transition") {
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("play");
      }

      if (status === "completed") {
        currentIndex = 0;
        auto4StepIndex = 0;
        inRevengePhase = false;
        revengeQueue = [];
        revengeCursor = 0;
        lastClozeFeedback = null;
        sessionMetrics = createFreshMetrics();
        rebuildClozeTargets();
        emit("restart");
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("restart");
      }

      const isResuming = status === "paused" && remainingPhaseMs > 0;
      scheduleCurrentChunkPlayback(isResuming);
      return getSnapshot("play");
    }

    function pause() {
      if (status !== "playing" && status !== "step_transition") {
        return getSnapshot("noop");
      }
      const left = Math.max(20, Math.round(phaseDeadlineAt - nowFn()));
      remainingPhaseMs = status === "playing" ? left : 0;
      cancelTimer();
      status = "paused";
      return emit("paused");
    }

    function togglePlayPause() {
      if (status === "playing" || status === "step_transition") {
        return pause();
      }
      return play();
    }

    function restart() {
      cancelTimer();
      currentIndex = 0;
      auto4StepIndex = 0;
      inRevengePhase = false;
      revengeQueue = [];
      revengeCursor = 0;
      hintLevel = 0;
      lastClozeFeedback = null;
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      sessionMetrics = createFreshMetrics();
      rebuildClozeTargets();
      status = "idle";
      subPhase = computeIdleSubPhase();
      return emit("reset");
    }

    function getUnresolvedRevengeChunks() {
      if (!inRevengePhase) {
        return revengeQueue.slice();
      }
      const unresolvedStart = status === "cloze_feedback" ? revengeCursor + 1 : revengeCursor;
      const unresolved = revengeQueue.slice(unresolvedStart);
      if (
        status === "cloze_feedback" &&
        lastClozeFeedback &&
        !lastClozeFeedback.isCorrect &&
        revengeQueue[revengeCursor] &&
        !unresolved.some((c) => c.text === revengeQueue[revengeCursor].text)
      ) {
        unresolved.push(revengeQueue[revengeCursor]);
      }
      return unresolved;
    }

    function remapRevengeQueueAfterRechunk(pendingBefore, keepRevengePhase) {
      const remapped = [];
      const seenIndices = new Set();
      for (const oldChunk of pendingBefore) {
        if (parsedDoc.totalChunks === 0 || !oldChunk) continue;
        const startW = Math.max(0, Number(oldChunk.startWordIndex) || 0);
        const endW = Math.max(startW, Number(oldChunk.endWordIndex ?? startW));
        for (const cand of parsedDoc.chunks) {
          if (cand.endWordIndex < startW) continue;
          if (cand.startWordIndex > endW) break;
          if (!seenIndices.has(cand.chunkIndex)) {
            seenIndices.add(cand.chunkIndex);
            remapped.push(cand);
          }
        }
      }
      revengeQueue = remapped;
      revengeCursor = 0;
      inRevengePhase = Boolean(keepRevengePhase && remapped.length > 0 && getEffectiveSubMode() === "cloze");
    }

    function rechunkAndRestoreState(rebuildDocFn, eventName) {
      const prevStatus = status;
      const wasInRevenge = inRevengePhase;
      const pendingRevengeBefore = getUnresolvedRevengeChunks();
      const mainChunkBefore = parsedDoc.chunks[currentIndex] || null;
      const activeChunkBefore = getCurrentChunk() || mainChunkBefore;
      const mainAnchorWordIndex = mainChunkBefore ? mainChunkBefore.startWordIndex : 0;
      const activeAnchorWordIndex = activeChunkBefore ? activeChunkBefore.startWordIndex : 0;
      const activeEndWordIndex = activeChunkBefore
        ? activeChunkBefore.endWordIndex
        : activeAnchorWordIndex;

      cancelTimer();
      rebuildDocFn();

      if (prevStatus === "completed") {
        currentIndex = 0;
        auto4StepIndex = 0;
        inRevengePhase = false;
        revengeQueue = [];
        revengeCursor = 0;
        hintLevel = 0;
        lastClozeFeedback = null;
        remainingPhaseMs = 0;
        remainingRevealAfterCueMs = 0;
        rebuildClozeTargets();
        status = "idle";
        subPhase = computeIdleSubPhase();
        return emit(eventName);
      }

      const anchorForMain = wasInRevenge ? mainAnchorWordIndex : activeAnchorWordIndex;
      currentIndex = ChunkEngine.findChunkIndexForWord(parsedDoc.chunks, anchorForMain);
      remapRevengeQueueAfterRechunk(pendingRevengeBefore, wasInRevenge);
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      lastClozeFeedback = null;
      rebuildClozeTargets();

      // Prevent answer leak if user switches chunking while actively prompted or rating a Cloze blank
      if (
        (prevStatus === "cloze_prompt" || prevStatus === "cloze_rate") &&
        getEffectiveSubMode() === "cloze" &&
        parsedDoc.totalChunks > 0
      ) {
        if (!inRevengePhase) {
          clozeTargetSet.add(currentIndex);
          sessionMetrics.clozeTotal = clozeTargetSet.size;
        }
        enterClozePromptForCurrentChunk();
        return getSnapshot(eventName);
      }

      if (prevStatus === "cloze_feedback" && parsedDoc.totalChunks > 0) {
        if (wasInRevenge) {
          if (inRevengePhase && revengeQueue.length > 0) {
            enterClozePromptForCurrentChunk();
            return getSnapshot(eventName);
          }
          if (mode === "auto4" && auto4StepIndex + 1 < AUTO4_STEPS.length) {
            advanceToNextAuto4Step();
            return getSnapshot(eventName);
          }
          status = "completed";
          subPhase = "reveal";
          return emit("completed");
        }

        const nextWordIndex = activeEndWordIndex + 1;
        if (nextWordIndex < parsedDoc.totalWords) {
          currentIndex = ChunkEngine.findChunkIndexForWord(parsedDoc.chunks, nextWordIndex);
          scheduleCurrentChunkPlayback(false);
          return getSnapshot(eventName);
        }
        if (getEffectiveSubMode() === "cloze" && revengeQueue.length > 0) {
          inRevengePhase = true;
          revengeCursor = 0;
          enterClozePromptForCurrentChunk();
          return getSnapshot(eventName);
        }
        if (mode === "auto4" && auto4StepIndex + 1 < AUTO4_STEPS.length) {
          advanceToNextAuto4Step();
          return getSnapshot(eventName);
        }
        status = "completed";
        subPhase = "reveal";
        return emit("completed");
      }

      if (
        (prevStatus === "playing" || prevStatus === "step_transition") &&
        parsedDoc.totalChunks > 0
      ) {
        scheduleCurrentChunkPlayback(false);
        return getSnapshot(eventName);
      }

      if (status !== "idle") {
        status = "paused";
      }
      subPhase = computeIdleSubPhase();
      return emit(eventName);
    }

    function seekToChunk(index) {
      if (parsedDoc.totalChunks === 0) return getSnapshot("empty");
      const wasPlaying = status === "playing" || status === "step_transition";
      cancelTimer();
      if (inRevengePhase) {
        revengeQueue = getUnresolvedRevengeChunks();
        inRevengePhase = false;
        revengeCursor = 0;
      }
      lastClozeFeedback = null;
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      currentIndex = Math.max(0, Math.min(parsedDoc.totalChunks - 1, Math.round(Number(index) || 0)));

      if (wasPlaying) {
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("seek_play");
      }

      if (getEffectiveSubMode() === "cloze" && clozeTargetSet.has(currentIndex)) {
        enterClozePromptForCurrentChunk();
        return getSnapshot("seek_cloze");
      }

      status = currentIndex === 0 && sessionMetrics.chunksSeen === 0 ? "idle" : "paused";
      subPhase = computeIdleSubPhase();
      return emit("seek");
    }

    function stepNext() {
      if (parsedDoc.totalChunks === 0) return getSnapshot("empty");
      if (status === "cloze_feedback") {
        return confirmClozeContinue();
      }
      if (inRevengePhase) {
        const remaining = revengeQueue.length - revengeCursor;
        if (remaining > 1) {
          const [deferred] = revengeQueue.splice(revengeCursor, 1);
          revengeQueue.push(deferred);
          enterClozePromptForCurrentChunk();
          return getSnapshot("revenge_next");
        }
        if (remaining === 1 && status !== "cloze_prompt") {
          enterClozePromptForCurrentChunk();
          return getSnapshot("revenge_next");
        }
        return getSnapshot("noop");
      }
      if (
        currentIndex >= parsedDoc.totalChunks - 1 &&
        getEffectiveSubMode() === "cloze" &&
        revengeQueue.length > 0
      ) {
        inRevengePhase = true;
        revengeCursor = 0;
        enterClozePromptForCurrentChunk();
        return getSnapshot("revenge_start");
      }
      const nextIdx = Math.min(parsedDoc.totalChunks - 1, currentIndex + 1);
      return seekToChunk(nextIdx);
    }

    function stepPrev() {
      if (parsedDoc.totalChunks === 0) return getSnapshot("empty");
      if (inRevengePhase) {
        if (status === "cloze_feedback") {
          const unresolved = getUnresolvedRevengeChunks();
          if (unresolved.length === 0) {
            inRevengePhase = false;
            revengeQueue = [];
            revengeCursor = 0;
            const prevMainIdx = Math.max(0, currentIndex - 1);
            return seekToChunk(prevMainIdx);
          }
          revengeQueue = unresolved;
          revengeCursor = 0;
          lastClozeFeedback = null;
        }
        const remaining = revengeQueue.length - revengeCursor;
        if (remaining > 1) {
          const lastItem = revengeQueue.pop();
          revengeQueue.splice(revengeCursor, 0, lastItem);
          enterClozePromptForCurrentChunk();
          return getSnapshot("revenge_prev");
        }
        if (remaining === 1 && status !== "cloze_prompt") {
          enterClozePromptForCurrentChunk();
          return getSnapshot("revenge_prev");
        }
        return getSnapshot("noop");
      }
      const prevIdx = Math.max(0, currentIndex - 1);
      return seekToChunk(prevIdx);
    }

    /**
     * Live hot-swaps between 1-word, 2-word, and 3-word chunking while preserving current word position!
     */
    function setChunkSize(newSize) {
      const clamped = ChunkEngine.clampChunkSize(newSize);
      if (!drillCustomGrouping && clamped === config.chunkSize && parsedDoc.chunkSize === clamped) {
        return getSnapshot("noop");
      }

      return rechunkAndRestoreState(() => {
        drillCustomGrouping = false;
        config.chunkSize = clamped;
        parsedDoc = ChunkEngine.buildChunks(rawText, {
          chunkSize: config.chunkSize,
          respectSentenceBoundaries: isDrillDoc ? true : config.respectSentenceBoundaries
        });
      }, "chunk_size_changed");
    }

    function setSpeedMs(newMsPerWord) {
      const clamped = clampMsPerWord(newMsPerWord, config.msPerWord);
      config.msPerWord = clamped;
      // Always clear residual phase duration so changing speed while paused never reuses stale wait times
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      if (status === "playing") {
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("speed_changed");
      }
      return emit("speed_changed");
    }

    function setSpeedWpm(newWpm) {
      return setSpeedMs(wpmToMs(newWpm));
    }

    function updateConfig(patch = {}) {
      const wasPlaying = status === "playing";
      const wasStepTransition = status === "step_transition";
      const wasInClozePrompt = status === "cloze_prompt";
      const needsRechunk =
        !isDrillDoc &&
        patch.respectSentenceBoundaries !== undefined &&
        Boolean(patch.respectSentenceBoundaries) !== config.respectSentenceBoundaries;

      let timingAffected = false;

      if (patch.speedScalingMode !== undefined) {
        config.speedScalingMode = patch.speedScalingMode === "fixed" ? "fixed" : "proportional";
        timingAffected = true;
      }
      if (patch.cognitivePause !== undefined) {
        config.cognitivePause = Boolean(patch.cognitivePause);
        timingAffected = true;
      }
      if (patch.cueStyle && ["chosung", "firstChar", "blind"].includes(patch.cueStyle)) {
        config.cueStyle = patch.cueStyle;
      }
      if (patch.cueRatio !== undefined) {
        config.cueRatio = Math.max(0.25, Math.min(0.8, Number(patch.cueRatio) || 0.55));
        timingAffected = true;
      }
      if (patch.clozeDensity !== undefined) {
        config.clozeDensity = Math.max(0.2, Math.min(1.0, Number(patch.clozeDensity) || 0.4));
        rebuildClozeTargets();
      }
      if (patch.loopPlayback !== undefined) {
        config.loopPlayback = Boolean(patch.loopPlayback);
      }
      if (Array.isArray(patch.priorityWeakTexts)) {
        config.priorityWeakTexts = patch.priorityWeakTexts;
        rebuildClozeTargets();
      }
      if (patch.msPerWord !== undefined) {
        config.msPerWord = clampMsPerWord(patch.msPerWord, config.msPerWord);
        timingAffected = true;
      }

      if (timingAffected || needsRechunk) {
        remainingPhaseMs = 0;
        remainingRevealAfterCueMs = 0;
      }

      if (needsRechunk) {
        return rechunkAndRestoreState(() => {
          config.respectSentenceBoundaries = Boolean(patch.respectSentenceBoundaries);
          parsedDoc = ChunkEngine.buildChunks(rawText, {
            chunkSize: config.chunkSize,
            respectSentenceBoundaries: config.respectSentenceBoundaries
          });
        }, "config_updated");
      }

      if (wasInClozePrompt && getEffectiveSubMode() === "cloze" && !inRevengePhase) {
        clozeTargetSet.add(currentIndex);
        sessionMetrics.clozeTotal = clozeTargetSet.size;
      }

      if (wasPlaying) {
        remainingPhaseMs = 0;
        remainingRevealAfterCueMs = 0;
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("config_updated");
      }

      if (status === "idle" || status === "paused") {
        subPhase = computeIdleSubPhase();
      }

      return emit("config_updated");
    }

    function setMode(newMode, autoStart = false) {
      const valid = ["rsvp", "cued", "cloze", "auto4"].includes(newMode) ? newMode : "rsvp";
      cancelTimer();
      if (isDrillDoc && valid !== "cloze") {
        isDrillDoc = false;
        drillCustomGrouping = false;
        parsedDoc = ChunkEngine.buildChunks(rawText, {
          chunkSize: config.chunkSize,
          respectSentenceBoundaries: config.respectSentenceBoundaries
        });
      }
      mode = valid;
      auto4StepIndex = 0;
      currentIndex = 0;
      inRevengePhase = false;
      revengeQueue = [];
      revengeCursor = 0;
      hintLevel = 0;
      lastClozeFeedback = null;
      remainingPhaseMs = 0;
      remainingRevealAfterCueMs = 0;
      sessionMetrics = createFreshMetrics();
      rebuildClozeTargets();

      status = "idle";
      subPhase = computeIdleSubPhase();

      if (autoStart && parsedDoc.totalChunks > 0) {
        emit("mode_started");
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("mode_started");
      }
      return emit("mode_changed");
    }

    function requestClozeHint() {
      if (status !== "cloze_prompt") return getSnapshot("noop");
      hintLevel = Math.min(2, hintLevel + 1);
      return emit("cloze_hint");
    }

    function submitTypedRecall(userInput) {
      if (status !== "cloze_prompt") return getSnapshot("noop");
      const chunk = getCurrentChunk();
      if (!chunk) return getSnapshot("empty");

      const latencyMs = Math.max(1, Math.round(nowFn() - promptStartedAt));
      const evalResult = MemorySystem.evaluateRecallAttempt(chunk, userInput);

      sessionMetrics.clozeAttempted += 1;
      sessionMetrics.latenciesMs.push(latencyMs);

      let grade = 1;
      if (evalResult.isCorrect) {
        sessionMetrics.clozeCorrect += 1;
        sessionMetrics.chunksSeen += 1;
        sessionMetrics.wordsRetrieved += chunk.wordCount;
        if (inRevengePhase) {
          sessionMetrics.revengeResolved += 1;
        }
        const perWordLatency = latencyMs / Math.max(1, chunk.wordCount);
        if (hintLevel === 0 && perWordLatency <= 1400) grade = 4;
        else if (hintLevel <= 1) grade = 3;
        else grade = 2;
      } else {
        grade = 1;
        sessionMetrics.missedChunkTexts.push(chunk.text);
        if (!inRevengePhase) {
          if (!revengeQueue.some((c) => c.text === chunk.text)) {
            revengeQueue.push(chunk);
          }
        } else {
          // Still missed during revenge: push to back of revenge queue once more (cap queue growth)
          if (revengeQueue.length < 24) {
            revengeQueue.push(chunk);
          }
        }
      }

      status = "cloze_feedback";
      subPhase = "reveal";
      lastClozeFeedback = {
        method: "typed",
        isCorrect: evalResult.isCorrect,
        isExact: evalResult.isExact,
        matchedViaStem: Boolean(evalResult.matchedViaStem),
        grade,
        latencyMs,
        hintLevel,
        expectedText: chunk.text,
        userAttempt: evalResult.userAttempt,
        diff: evalResult.diff
      };

      return emit("cloze_evaluated");
    }

    function revealMentalRecall() {
      if (status !== "cloze_prompt") return getSnapshot("noop");
      const latencyMs = Math.max(1, Math.round(nowFn() - promptStartedAt));
      status = "cloze_rate";
      subPhase = "reveal";
      lastClozeFeedback = {
        method: "mental",
        latencyMs,
        hintLevel,
        expectedText: (getCurrentChunk() || {}).text || ""
      };
      return emit("cloze_revealed");
    }

    function rateMentalRecall(gradeInput) {
      if (status !== "cloze_rate") return getSnapshot("noop");
      const chunk = getCurrentChunk();
      if (!chunk) return getSnapshot("empty");

      const grade = Math.max(1, Math.min(4, Math.round(Number(gradeInput) || 3)));
      const latencyMs = (lastClozeFeedback && lastClozeFeedback.latencyMs) || 1000;

      sessionMetrics.clozeAttempted += 1;
      sessionMetrics.latenciesMs.push(latencyMs);

      const isCorrect = grade >= 2;
      if (isCorrect) {
        sessionMetrics.clozeCorrect += 1;
        sessionMetrics.chunksSeen += 1;
        sessionMetrics.wordsRetrieved += chunk.wordCount;
        if (inRevengePhase) {
          sessionMetrics.revengeResolved += 1;
        }
      } else {
        sessionMetrics.missedChunkTexts.push(chunk.text);
        if (!inRevengePhase) {
          if (!revengeQueue.some((c) => c.text === chunk.text)) {
            revengeQueue.push(chunk);
          }
        } else if (revengeQueue.length < 24) {
          revengeQueue.push(chunk);
        }
      }

      lastClozeFeedback = {
        method: "mental",
        isCorrect,
        isExact: isCorrect,
        grade,
        latencyMs,
        hintLevel,
        expectedText: chunk.text,
        userAttempt: isCorrect ? "(능동 인출 성공)" : "(미인출 · 즉시 재각인 큐 등록)",
        diff: []
      };

      status = "cloze_feedback";
      emit("cloze_evaluated");
      // When rated Good(3) or Fast(4) in mental mode, advance smoothly right away
      if (grade >= 3) {
        return confirmClozeContinue();
      }
      return getSnapshot("cloze_feedback_hold");
    }

    function confirmClozeContinue() {
      if (status !== "cloze_feedback") return getSnapshot("noop");
      lastClozeFeedback = null;

      if (inRevengePhase) {
        if (revengeCursor + 1 < revengeQueue.length) {
          revengeCursor += 1;
          enterClozePromptForCurrentChunk();
          return getSnapshot("revenge_next");
        }
        // Finished all hypercorrection revenge items!
        inRevengePhase = false;
        revengeQueue = [];
        revengeCursor = 0;
        if (mode === "auto4" && auto4StepIndex + 1 < AUTO4_STEPS.length) {
          advanceToNextAuto4Step();
          return getSnapshot("auto4_step_change");
        }
        cancelTimer();
        status = "completed";
        subPhase = "reveal";
        return emit("completed");
      }

      // Advance from normal cloze target
      if (currentIndex + 1 < parsedDoc.totalChunks) {
        currentIndex += 1;
        scheduleCurrentChunkPlayback(false);
        return getSnapshot("cloze_continue");
      }

      if (revengeQueue.length > 0) {
        inRevengePhase = true;
        revengeCursor = 0;
        enterClozePromptForCurrentChunk();
        return getSnapshot("revenge_start");
      }

      if (mode === "auto4" && auto4StepIndex + 1 < AUTO4_STEPS.length) {
        advanceToNextAuto4Step();
        return getSnapshot("auto4_step_change");
      }

      cancelTimer();
      status = "completed";
      subPhase = "reveal";
      return emit("completed");
    }

    function destroy() {
      cancelTimer();
      listeners.clear();
    }

    return {
      subscribe,
      getSnapshot,
      setText,
      startWeakDrill,
      play,
      pause,
      togglePlayPause,
      restart,
      seekToChunk,
      stepNext,
      stepPrev,
      setChunkSize,
      setSpeedMs,
      setSpeedWpm,
      updateConfig,
      setMode,
      requestClozeHint,
      submitTypedRecall,
      revealMentalRecall,
      rateMentalRecall,
      confirmClozeContinue,
      destroy
    };
  }

  return {
    MIN_MS_PER_WORD,
    MAX_MS_PER_WORD,
    MIN_WPM,
    MAX_WPM,
    AUTO4_STEPS,
    clampMsPerWord,
    msToWpm,
    wpmToMs,
    computeChunkDurationMs,
    createPlaybackController
  };
});
