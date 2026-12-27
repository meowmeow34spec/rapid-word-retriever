/**
 * AppUI — Accessible DOM Controller, Live Speed & Chunk Sync, SRS Vault UI,
 * Keyboard Shortcuts, Subtle Audio Feedback, and Dual-Coding TTS.
 */
(function (root) {
  "use strict";

  const ChunkEngine = root.ChunkEngine;
  const MemorySystem = root.MemorySystem;
  const PlaybackController = root.PlaybackController;

  if (!ChunkEngine || !MemorySystem || !PlaybackController) {
    return;
  }

  const MODE_LABELS = {
    rsvp: "초고속 시각 프라이밍",
    cued: "초성·첫글자 선행 인출 (생성 효과)",
    cloze: "빈칸 능동 회상 & 오답 하이퍼코렉션",
    auto4: "4단계 연속 장기기억 자동 안착"
  };

  function initApp() {
    const store = MemorySystem.createMemoryStore();
    const initialSettings = store.getState().settings;

    let activePassageId = null;
    let showContextStrip = true;
    let orpEnabled = initialSettings.orpEnabled !== false;
    let soundEnabled = Boolean(initialSettings.soundEnabled);
    let ttsEnabled = Boolean(initialSettings.ttsEnabled);
    let zenFocusEnabled = false;
    let stopwatchRafId = null;
    let clozePromptOriginPerf = 0;
    let toastTimerId = null;
    let audioCtx = null;
    let lastSpokenChunkKey = "";
    let sessionSrsRecorded = false;
    let lastAutoAdvancePerf = 0;
    let clozeAutoAdvanceTimerId = null;
    let modalReturnFocusEl = null;

    const controller = PlaybackController.createPlaybackController({
      chunkSize: initialSettings.chunkSize,
      msPerWord: initialSettings.msPerWord,
      speedScalingMode: initialSettings.speedScalingMode,
      cognitivePause: initialSettings.cognitivePause,
      respectSentenceBoundaries: initialSettings.respectSentenceBoundaries,
      cueStyle: initialSettings.cueStyle,
      cueRatio: initialSettings.cueRatio,
      clozeDensity: initialSettings.clozeDensity,
      priorityWeakTexts: getPriorityWeakTexts()
    });

    // DOM References
    const el = {
      html: document.documentElement,
      appShell: document.querySelector(".app-shell"),
      btnQuickAuto4: document.getElementById("btn-quick-auto4"),
      btnFocusToggle: document.getElementById("btn-focus-toggle"),
      btnZenUnfold: document.getElementById("btn-zen-unfold"),
      btnSoundToggle: document.getElementById("btn-sound-toggle"),
      btnTtsToggle: document.getElementById("btn-tts-toggle"),
      btnThemeToggle: document.getElementById("btn-theme-toggle"),
      btnShortcutsOpen: document.getElementById("btn-shortcuts-open"),
      btnShortcutsClose: document.getElementById("btn-shortcuts-close"),
      shortcutsModal: document.getElementById("shortcuts-modal"),

      chunkButtons: Array.from(document.querySelectorAll("[data-chunk-size]")),
      chunkSummaryBadge: document.getElementById("chunk-summary-badge"),
      modeTabs: Array.from(document.querySelectorAll("[data-mode]")),
      modeHelperBadge: document.getElementById("mode-helper-badge"),

      rsvpOptionsGroup: document.getElementById("rsvp-options-group"),
      cuedOptionsGroup: document.getElementById("cued-options-group"),
      clozeOptionsGroup: document.getElementById("cloze-options-group"),
      auto4ProgressGroup: document.getElementById("auto4-progress-group"),
      auto4StepPills: Array.from(document.querySelectorAll("#auto4-steps-pills .step-pill")),
      auto4StepDesc: document.getElementById("auto4-step-desc"),

      cueStyleBtns: Array.from(document.querySelectorAll("[data-cue-style]")),
      clozeDensityBtns: Array.from(document.querySelectorAll("[data-cloze-density]")),
      chkOrpGuide: document.getElementById("chk-orp-guide"),
      chkContextStrip: document.getElementById("chk-context-strip"),
      chkLoopPlayback: document.getElementById("chk-loop-playback"),

      stageStatusPill: document.getElementById("stage-status-pill"),
      stageSentenceCounter: document.getElementById("stage-sentence-counter"),
      stageChunkCounter: document.getElementById("stage-chunk-counter"),
      stageWordModeIndicator: document.getElementById("stage-word-mode-indicator"),
      stageLatencyBadge: document.getElementById("stage-latency-badge"),
      btnPinChunk: document.getElementById("btn-pin-chunk"),
      sentenceContextBar: document.getElementById("sentence-context-bar"),

      stageArena: document.getElementById("stage-arena"),
      arenaPhaseTag: document.getElementById("arena-phase-tag"),
      stageWordSlots: document.getElementById("stage-word-slots"),

      clozePanel: document.getElementById("cloze-interaction-panel"),
      clozePromptView: document.getElementById("cloze-prompt-view"),
      clozeWordcountLabel: document.getElementById("cloze-wordcount-label"),
      clozeLiveTimer: document.getElementById("cloze-live-timer"),
      clozeForm: document.getElementById("cloze-form"),
      clozeAnswerInput: document.getElementById("cloze-answer-input"),
      btnClozeHint: document.getElementById("btn-cloze-hint"),
      btnClozeMentalReveal: document.getElementById("btn-cloze-mental-reveal"),
      clozeRateView: document.getElementById("cloze-rate-view"),
      rateBtns: Array.from(document.querySelectorAll(".rate-btn[data-grade]")),
      clozeFeedbackView: document.getElementById("cloze-feedback-view"),
      clozeFeedbackBanner: document.getElementById("cloze-feedback-banner"),
      clozeDiffBox: document.getElementById("cloze-diff-box"),
      btnClozeContinue: document.getElementById("btn-cloze-continue"),

      completionPanel: document.getElementById("completion-panel"),
      completionTitle: document.getElementById("completion-title"),
      completionSummaryText: document.getElementById("completion-summary-text"),
      btnCompleteReplay: document.getElementById("btn-complete-replay"),
      btnCompleteNextmode: document.getElementById("btn-complete-nextmode"),
      btnCompleteSaveSrs: document.getElementById("btn-complete-save-srs"),

      chunkScrubber: document.getElementById("chunk-scrubber"),
      btnRestart: document.getElementById("btn-restart"),
      btnPrev: document.getElementById("btn-prev"),
      btnPlayPause: document.getElementById("btn-play-pause"),
      btnNext: document.getElementById("btn-next"),

      effectiveExposureBadge: document.getElementById("effective-exposure-badge"),
      speedMsSlider: document.getElementById("speed-ms-slider"),
      speedPresets: Array.from(document.querySelectorAll(".preset-chip[data-ms]")),
      speedMsInput: document.getElementById("speed-ms-input"),
      btnMsMinus: document.getElementById("btn-ms-minus"),
      btnMsPlus: document.getElementById("btn-ms-plus"),
      speedWpmInput: document.getElementById("speed-wpm-input"),
      btnWpmMinus: document.getElementById("btn-wpm-minus"),
      btnWpmPlus: document.getElementById("btn-wpm-plus"),
      scalingRadios: Array.from(document.querySelectorAll('input[name="speed-scaling"]')),
      chkCognitivePause: document.getElementById("chk-cognitive-pause"),

      editorLiveStats: document.getElementById("editor-live-stats"),
      starterPresetsRow: document.getElementById("starter-presets-row"),
      passageTitleInput: document.getElementById("passage-title-input"),
      sentenceInput: document.getElementById("sentence-input"),
      inputValidationMsg: document.getElementById("input-validation-msg"),
      chkSentenceBoundary: document.getElementById("chk-sentence-boundary"),
      btnClearInput: document.getElementById("btn-clear-input"),
      btnSavePassage: document.getElementById("btn-save-passage"),
      btnApplyPlay: document.getElementById("btn-apply-play"),
      previewEstTime: document.getElementById("preview-est-time"),
      chunkPreviewChips: document.getElementById("chunk-preview-chips"),

      btnExportJson: document.getElementById("btn-export-json"),
      inputImportJson: document.getElementById("input-import-json"),
      kpiSavedCount: document.getElementById("kpi-saved-count"),
      kpiDueCount: document.getElementById("kpi-due-count"),
      kpiFastestMs: document.getElementById("kpi-fastest-ms"),
      kpiWeakCount: document.getElementById("kpi-weak-count"),
      btnReviewDue: document.getElementById("btn-review-due"),
      btnDrillWeak: document.getElementById("btn-drill-weak"),
      weakChunksList: document.getElementById("weak-chunks-list"),
      savedPassagesList: document.getElementById("saved-passages-list"),

      toastBanner: document.getElementById("toast-banner")
    };

    function getPriorityWeakTexts() {
      return store.getState().weakChunks.map((w) => w.text);
    }

    function showToast(msg) {
      if (!el.toastBanner) return;
      el.toastBanner.textContent = msg;
      el.toastBanner.classList.remove("hidden");
      if (toastTimerId) clearTimeout(toastTimerId);
      toastTimerId = setTimeout(() => {
        el.toastBanner.classList.add("hidden");
      }, 2800);
    }

    /* ---------------- Sound & TTS Helpers ---------------- */
    function playTone(type) {
      if (!soundEnabled) return;
      try {
        const AudioContextCtor = root.AudioContext || root.webkitAudioContext;
        if (!AudioContextCtor) return;
        if (!audioCtx) audioCtx = new AudioContextCtor();
        if (audioCtx.state === "suspended") audioCtx.resume();

        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        const now = audioCtx.currentTime;

        if (type === "tick") {
          osc.type = "sine";
          osc.frequency.setValueAtTime(520, now);
          gain.gain.setValueAtTime(0.025, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.035);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now);
          osc.stop(now + 0.04);
        } else if (type === "hit") {
          osc.type = "triangle";
          osc.frequency.setValueAtTime(587.33, now);
          osc.frequency.setValueAtTime(880, now + 0.06);
          gain.gain.setValueAtTime(0.07, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now);
          osc.stop(now + 0.19);
        } else if (type === "miss") {
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(220, now);
          gain.gain.setValueAtTime(0.06, now);
          gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now);
          osc.stop(now + 0.21);
        }
      } catch (_) {
        // Ignore audio device errors
      }
    }

    function cancelSpeech(force = false) {
      lastSpokenChunkKey = "";
      try {
        const synth = root.speechSynthesis;
        if (!synth || typeof synth.cancel !== "function") return;
        if (force || ttsEnabled || synth.speaking || synth.pending) {
          synth.cancel();
        }
      } catch (_) {
        // Ignore speechSynthesis failures
      }
    }

    function isShortcutsModalOpen() {
      return Boolean(el.shortcutsModal && !el.shortcutsModal.classList.contains("hidden"));
    }

    function clearClozeAutoAdvance(revealContinueBtn = false) {
      if (clozeAutoAdvanceTimerId !== null) {
        clearTimeout(clozeAutoAdvanceTimerId);
        clozeAutoAdvanceTimerId = null;
      }
      if (revealContinueBtn && controller.getSnapshot().status === "cloze_feedback") {
        el.btnClozeContinue.classList.remove("hidden");
      }
    }

    function speakChunkIfEnabled(chunk, msPerWord) {
      if (!ttsEnabled || !chunk || !chunk.text) return;
      if (msPerWord < 120) {
        cancelSpeech();
        return; // Too fast for intelligible speech synthesis
      }
      try {
        if (!root.speechSynthesis || typeof root.SpeechSynthesisUtterance !== "function") return;
        const key = `${chunk.chunkIndex}:${chunk.text}`;
        if (key === lastSpokenChunkKey) return;
        lastSpokenChunkKey = key;

        root.speechSynthesis.cancel();
        const utter = new root.SpeechSynthesisUtterance(chunk.text);
        const hasHangul = /[가-힣]/.test(chunk.text);
        utter.lang = hasHangul ? "ko-KR" : "en-US";
        const rate = Math.max(0.85, Math.min(2.2, 260 / Math.max(120, msPerWord)));
        utter.rate = Number(rate.toFixed(2));
        root.speechSynthesis.speak(utter);
      } catch (_) {
        // Ignore speechSynthesis failures
      }
    }

    /* ---------------- Theme & Header Toggles ---------------- */
    function applyTheme(theme) {
      const clean = theme === "light" ? "light" : "dark";
      el.html.setAttribute("data-theme", clean);
      el.btnThemeToggle.textContent = clean === "dark" ? "☼ 라이트 모드" : "☾ 다크 모드";
      store.updateSettings({ theme: clean });
    }

    function applyZenFocus(nextVal, announce = false) {
      zenFocusEnabled = Boolean(nextVal);
      if (el.appShell) {
        el.appShell.setAttribute("data-zen-focus", zenFocusEnabled ? "true" : "false");
      }
      if (el.btnFocusToggle) {
        el.btnFocusToggle.setAttribute("aria-pressed", String(zenFocusEnabled));
        el.btnFocusToggle.textContent = zenFocusEnabled ? "◎ 집중 시야 ON" : "◎ 집중 시야";
      }
      const snap = controller.getSnapshot();
      if (!snap.currentChunk || snap.totalChunks === 0) {
        renderWordSlots(snap);
        renderSentenceContext(snap);
      }
      if (announce) {
        showToast(
          zenFocusEnabled
            ? "◎ 저인지부하 집중 시야 활성화 (주변 패널 숨김 · 해제: F)"
            : "전체 워크스페이스 시야로 복귀했습니다."
        );
      }
    }

    function revealEditorOnEmptyAttempt() {
      if (zenFocusEnabled) {
        applyZenFocus(false, false);
      }
      showToast("인출할 단어가 없습니다. 문장을 입력하거나 예시 프리셋을 선택해 주세요.");
      try {
        el.sentenceInput.focus();
      } catch (_) {}
    }

    function syncHeaderTogglesUI() {
      if (el.btnFocusToggle) {
        el.btnFocusToggle.setAttribute("aria-pressed", String(zenFocusEnabled));
        el.btnFocusToggle.textContent = zenFocusEnabled ? "◎ 집중 시야 ON" : "◎ 집중 시야";
      }
      el.btnSoundToggle.setAttribute("aria-pressed", String(soundEnabled));
      el.btnSoundToggle.textContent = soundEnabled ? "♪ 효과음 ON" : "♪ 효과음 OFF";

      el.btnTtsToggle.setAttribute("aria-pressed", String(ttsEnabled));
      el.btnTtsToggle.textContent = ttsEnabled ? "◈ 음성 ON" : "◈ 음성 OFF";

      el.chkOrpGuide.checked = orpEnabled;
      el.stageArena.setAttribute("data-orp", orpEnabled ? "on" : "off");
    }

    /* ---------------- Cloze Live Stopwatch ---------------- */
    function startClozeStopwatch() {
      stopClozeStopwatch();
      clozePromptOriginPerf = performance.now();
      function tick() {
        const elapsedSec = Math.max(0, (performance.now() - clozePromptOriginPerf) / 1000);
        el.clozeLiveTimer.textContent = `${elapsedSec.toFixed(2)}s`;
        stopwatchRafId = requestAnimationFrame(tick);
      }
      stopwatchRafId = requestAnimationFrame(tick);
    }

    function stopClozeStopwatch() {
      if (stopwatchRafId !== null) {
        cancelAnimationFrame(stopwatchRafId);
        stopwatchRafId = null;
      }
    }

    /* ---------------- Safe DOM Builders ---------------- */
    function buildWordNodeWithOrp(wordObj) {
      const span = document.createElement("span");
      span.className = "word-text";
      if (Array.from(wordObj.text).length >= 11) {
        span.classList.add("long-word");
      }

      const parts = wordObj.orpParts || ChunkEngine.computeOrpParts(wordObj.text);
      if (parts.before) {
        span.appendChild(document.createTextNode(parts.before));
      }
      if (parts.focal) {
        const focalEl = document.createElement("span");
        focalEl.className = "orp-char";
        focalEl.textContent = parts.focal;
        span.appendChild(focalEl);
      }
      if (parts.after) {
        span.appendChild(document.createTextNode(parts.after));
      }
      return span;
    }

    function renderWordSlots(snapshot) {
      const container = el.stageWordSlots;
      container.replaceChildren();

      const chunk = snapshot.currentChunk;
      el.stageArena.setAttribute("data-chunk-size", String(snapshot.config.chunkSize));
      const isMaskedOrCue =
        snapshot.status === "cloze_prompt" ||
        snapshot.isCurrentChunkMasked ||
        (snapshot.effectiveMode === "cued" && snapshot.subPhase === "cue");
      const showSingleOrpReticle =
        Boolean(chunk && snapshot.totalChunks > 0) &&
        snapshot.config.chunkSize === 1 &&
        chunk.words.length === 1 &&
        !isMaskedOrCue &&
        snapshot.status !== "completed";
      el.stageArena.setAttribute("data-orp-active", showSingleOrpReticle ? "true" : "false");

      if (!chunk || snapshot.totalChunks === 0) {
        const empty = document.createElement("div");
        empty.className = "word-slot empty-slot";
        empty.textContent = zenFocusEnabled
          ? "문장이 비어 있습니다 · 클릭하거나 F키로 입력창 열기"
          : "아래에 암기·인출할 문장을 입력해 주세요.";
        empty.addEventListener("click", () => {
          if (zenFocusEnabled) {
            applyZenFocus(false, false);
          }
          try {
            el.sentenceInput.focus();
          } catch (_) {}
        });
        container.appendChild(empty);
        el.arenaPhaseTag.textContent = "대기";
        el.arenaPhaseTag.className = "arena-phase-tag phase-idle";
        el.arenaPhaseTag.setAttribute("aria-hidden", "true");
        return;
      }

      // Phase Banner Tag (reserves single-line slot via .phase-idle during RSVP/reveal-idle for 0px vertical eye jump)
      if (snapshot.status === "completed") {
        el.arenaPhaseTag.className = "arena-phase-tag hidden";
        el.arenaPhaseTag.setAttribute("aria-hidden", "true");
      } else if (snapshot.inRevengePhase) {
        el.arenaPhaseTag.textContent = `✦ 오답 하이퍼코렉션 재인출 (남은 취약 묶음 ${snapshot.revengeRemaining}개)`;
        el.arenaPhaseTag.className = "arena-phase-tag revenge";
        el.arenaPhaseTag.removeAttribute("aria-hidden");
      } else if (snapshot.effectiveMode === "cued" && snapshot.subPhase === "cue") {
        const cueName =
          snapshot.effectiveCueStyle === "firstChar"
            ? "첫 글자 단서"
            : snapshot.effectiveCueStyle === "blind"
              ? "블라인드 예측"
              : "초성·이니셜 단서";
        el.arenaPhaseTag.textContent = `◈ ${cueName} · 정답 노출 전 먼저 떠올리세요!`;
        el.arenaPhaseTag.className = "arena-phase-tag";
        el.arenaPhaseTag.removeAttribute("aria-hidden");
      } else if (snapshot.effectiveMode === "cued" && snapshot.subPhase === "reveal") {
        el.arenaPhaseTag.textContent = "✓ 정답 확인 및 기억 강화";
        el.arenaPhaseTag.className = "arena-phase-tag reveal";
        el.arenaPhaseTag.removeAttribute("aria-hidden");
      } else if (snapshot.status === "cloze_prompt" || snapshot.isCurrentChunkMasked) {
        const hintDesc =
          snapshot.status !== "cloze_prompt"
            ? "빈칸 능동 회상 준비 (인출 시작을 누르세요)"
            : snapshot.hintLevel === 0
              ? "빈칸 능동 인출 중 (힌트: H)"
              : snapshot.hintLevel === 1
                ? "1차 힌트: 초성·이니셜 단서"
                : "2차 힌트: 첫 글자 단서";
        el.arenaPhaseTag.textContent = `◎ ${hintDesc}`;
        el.arenaPhaseTag.className = "arena-phase-tag";
        el.arenaPhaseTag.removeAttribute("aria-hidden");
      } else {
        el.arenaPhaseTag.textContent = "고속 각인";
        el.arenaPhaseTag.className = "arena-phase-tag phase-idle";
        el.arenaPhaseTag.setAttribute("aria-hidden", "true");
      }

      // Render 1, 2, or 3 separated word cards!
      const showSlotNumbers = snapshot.config.chunkSize > 1 || chunk.words.length > 1;

      chunk.words.forEach((w, idx) => {
        const slot = document.createElement("div");
        slot.className = "word-slot";
        slot.setAttribute("data-slot-index", String(idx + 1));

        if (showSlotNumbers) {
          const idxBadge = document.createElement("span");
          idxBadge.className = "slot-index-tag";
          idxBadge.textContent = `${idx + 1}단어`;
          slot.appendChild(idxBadge);
        }

        if (snapshot.status === "cloze_prompt" || snapshot.isCurrentChunkMasked) {
          slot.classList.add("cloze-slot");
          const cueSpan = document.createElement("span");
          cueSpan.className = "word-text";
          cueSpan.textContent =
            snapshot.hintLevel === 0
              ? w.cues.blind
              : snapshot.hintLevel === 1
                ? w.cues.chosung
                : w.cues.firstChar;
          slot.appendChild(cueSpan);
        } else if (snapshot.effectiveMode === "cued" && snapshot.subPhase === "cue") {
          slot.classList.add("cue-slot");
          const cueSpan = document.createElement("span");
          cueSpan.className = "word-text";
          const style = snapshot.effectiveCueStyle;
          cueSpan.textContent =
            style === "firstChar"
              ? w.cues.firstChar
              : style === "blind"
                ? w.cues.blind
                : w.cues.chosung;
          slot.appendChild(cueSpan);
        } else {
          slot.appendChild(buildWordNodeWithOrp(w));
        }

        container.appendChild(slot);
      });
    }

    function renderSentenceContext(snapshot) {
      if (!showContextStrip) {
        el.sentenceContextBar.classList.add("hidden");
        return;
      }
      el.sentenceContextBar.classList.remove("hidden");
      el.sentenceContextBar.replaceChildren();

      const chunk = snapshot.currentChunk;
      if (!chunk || snapshot.totalSentences === 0) {
        el.sentenceContextBar.textContent = zenFocusEnabled
          ? "집중 시야 모드 — [문장 입력 · 보관함 펼치기 (F)]를 눌러 문장을 입력하거나 프리셋을 선택하세요."
          : "문장을 입력하거나 아래 예시 프리셋을 선택해 인출 훈련을 시작하세요.";
        return;
      }

      const sent = snapshot.sentences[chunk.sentenceIndex];
      if (!sent) return;

      // Render sentence words in O(sentence length), masking target words whenever masked in Cloze mode
      const sentWords = Array.isArray(sent.words)
        ? sent.words
        : snapshot.chunks.flatMap((c) => c.words.filter((w) => w.sentenceIndex === sent.sentenceIndex));

      sentWords.forEach((w, idx) => {
        if (idx > 0) {
          el.sentenceContextBar.appendChild(document.createTextNode(" "));
        }
        const isCurrentChunkWord =
          w.globalWordIndex >= chunk.startWordIndex && w.globalWordIndex <= chunk.endWordIndex;

        if (isCurrentChunkWord) {
          const mark = document.createElement("mark");
          if (snapshot.status === "cloze_prompt" || snapshot.isCurrentChunkMasked) {
            mark.textContent =
              snapshot.hintLevel === 0
                ? "[ ? ]"
                : snapshot.hintLevel === 1
                  ? w.cues.chosung
                  : w.cues.firstChar;
          } else if (snapshot.effectiveMode === "cued" && snapshot.subPhase === "cue") {
            mark.textContent = "[단서 인출 중]";
          } else {
            mark.textContent = w.text;
          }
          el.sentenceContextBar.appendChild(mark);
        } else {
          el.sentenceContextBar.appendChild(document.createTextNode(w.text));
        }
      });
    }

    function renderClozeAndCompletionPanels(snapshot) {
      const isClozeInteractive =
        snapshot.status === "cloze_prompt" ||
        snapshot.status === "cloze_rate" ||
        snapshot.status === "cloze_feedback";

      el.clozePanel.classList.toggle("hidden", !isClozeInteractive);
      el.completionPanel.classList.toggle("hidden", snapshot.status !== "completed");

      if (!isClozeInteractive) {
        stopClozeStopwatch();
      }

      if (snapshot.status === "cloze_prompt") {
        el.clozePromptView.classList.remove("hidden");
        el.clozeRateView.classList.add("hidden");
        el.clozeFeedbackView.classList.add("hidden");

        const wc = snapshot.currentChunk ? snapshot.currentChunk.wordCount : snapshot.config.chunkSize;
        el.clozeWordcountLabel.textContent = `${wc}단어`;

        if (
          snapshot.eventType === "cloze_prompt" ||
          snapshot.eventType === "seek_cloze" ||
          snapshot.eventType === "revenge_next" ||
          snapshot.eventType === "revenge_prev" ||
          snapshot.eventType === "revenge_start" ||
          snapshot.eventType === "weak_drill_started"
        ) {
          el.clozeAnswerInput.value = "";
          startClozeStopwatch();
          if (!isShortcutsModalOpen()) {
            try {
              el.clozeAnswerInput.focus({ preventScroll: true });
            } catch (_) {}
          }
          setTimeout(() => {
            if (controller.getSnapshot().status === "cloze_prompt" && !isShortcutsModalOpen()) {
              try {
                el.clozeAnswerInput.focus({ preventScroll: true });
              } catch (_) {}
            }
          }, 15);
        }
      } else if (snapshot.status === "cloze_rate") {
        stopClozeStopwatch();
        if (document.activeElement === el.clozeAnswerInput) {
          el.clozeAnswerInput.blur();
        }
        el.clozePromptView.classList.add("hidden");
        el.clozeRateView.classList.remove("hidden");
        el.clozeFeedbackView.classList.add("hidden");
      } else if (snapshot.status === "cloze_feedback" && snapshot.lastClozeFeedback) {
        stopClozeStopwatch();
        if (document.activeElement === el.clozeAnswerInput) {
          el.clozeAnswerInput.blur();
        }
        el.clozePromptView.classList.add("hidden");
        el.clozeRateView.classList.add("hidden");
        el.clozeFeedbackView.classList.remove("hidden");

        const fb = snapshot.lastClozeFeedback;
        const sec = (fb.latencyMs / 1000).toFixed(2);
        el.clozeFeedbackBanner.className = `feedback-banner ${fb.isCorrect ? "ok" : "miss"}`;
        if (fb.isCorrect && fb.matchedViaStem) {
          el.clozeFeedbackBanner.textContent = `✓ 핵심 어근 정확 인출! (원문 어절: "${fb.expectedText}" · ${fb.latencyMs}ms)`;
        } else if (fb.isCorrect) {
          el.clozeFeedbackBanner.textContent = `✓ 정확 인출 성공! (반응속도 ${fb.latencyMs}ms · ${sec}초)`;
        } else {
          el.clozeFeedbackBanner.textContent = `✕ 하이퍼코렉션 오답 교정 — 세션 마지막에 다시 인출합니다 (${fb.latencyMs}ms)`;
        }

        const isAutoAdvancing = fb.isCorrect && fb.method === "typed";
        el.btnClozeContinue.classList.toggle("hidden", isAutoAdvancing);

        el.clozeDiffBox.replaceChildren();
        if (!fb.isCorrect && Array.isArray(fb.diff) && fb.diff.length > 0) {
          if (fb.userAttempt) {
            const attemptSpan = document.createElement("span");
            attemptSpan.textContent = `내 입력: "${fb.userAttempt}" → 정답 비교: `;
            el.clozeDiffBox.appendChild(attemptSpan);
          } else {
            const label = document.createElement("span");
            label.textContent = "정답 비교: ";
            el.clozeDiffBox.appendChild(label);
          }

          fb.diff.forEach((d) => {
            if (d.status === "extra") return;
            const ch = document.createElement("span");
            ch.className = `diff-char ${d.status}`;
            ch.textContent = d.char;
            el.clozeDiffBox.appendChild(ch);
          });
        } else {
          el.clozeDiffBox.textContent = `정답: ${fb.expectedText}`;
        }
      }

      if (snapshot.status === "completed") {
        const m = snapshot.metrics;
        const parts = [`총 ${snapshot.totalWords}단어(${snapshot.totalChunks}묶음) 인출 완료`];
        if (m.clozeAttempted > 0) {
          parts.push(`능동 회상 정답률 ${m.accuracyPercent}% (${m.clozeCorrect}/${m.clozeAttempted})`);
        }
        if (m.avgLatencyMs !== null) {
          parts.push(`평균 인출 반응속도 ${m.avgLatencyMs}ms`);
        }

        el.completionTitle.textContent =
          snapshot.mode === "auto4"
            ? "✦ 4단계 장기기억 자동 안착 코스 완주!"
            : "✦ 단어 인출 세션 완료!";
        el.completionSummaryText.textContent = parts.join(" · ");

        const nextModeLabel =
          snapshot.mode === "rsvp"
            ? "◈ 2단계: 초성·단서 인출로 심화"
            : snapshot.mode === "cued"
              ? "◎ 3단계: 빈칸 능동 회상 검증"
              : "✦ 4단계 자동 안착 루프 실행";
        el.btnCompleteNextmode.textContent = nextModeLabel;
        el.btnCompleteSaveSrs.textContent = sessionSrsRecorded
          ? "✓ 보관함 기록됨"
          : "✦ 장기기억 보관함에 기록";
      }
    }

    let renderedPreviewButtons = [];
    let activePreviewChipIndex = -1;

    function computeDocPreviewSignature(snapshot) {
      let hash = 2166136261;
      for (let i = 0; i < snapshot.chunks.length; i++) {
        const t = snapshot.chunks[i].text;
        for (let j = 0; j < t.length; j++) {
          hash ^= t.charCodeAt(j);
          hash = Math.imul(hash, 16777619);
        }
        hash ^= 124;
      }
      return [
        snapshot.totalChunks,
        snapshot.totalWords,
        snapshot.config.chunkSize,
        snapshot.config.msPerWord,
        snapshot.config.speedScalingMode,
        snapshot.config.cognitivePause ? 1 : 0,
        snapshot.config.respectSentenceBoundaries ? 1 : 0,
        snapshot.isDrillDoc ? 1 : 0,
        hash >>> 0
      ].join(":");
    }

    function updatePreviewActiveChip(currentIndex) {
      if (activePreviewChipIndex === currentIndex) return;
      if (
        activePreviewChipIndex >= 0 &&
        activePreviewChipIndex < renderedPreviewButtons.length &&
        renderedPreviewButtons[activePreviewChipIndex]
      ) {
        renderedPreviewButtons[activePreviewChipIndex].classList.remove("current");
      }
      activePreviewChipIndex = currentIndex;
      if (
        currentIndex >= 0 &&
        currentIndex < renderedPreviewButtons.length &&
        renderedPreviewButtons[currentIndex]
      ) {
        renderedPreviewButtons[currentIndex].classList.add("current");
      }
    }

    function renderChunkPreviewChips(snapshot) {
      const box = el.chunkPreviewChips;
      box.replaceChildren();
      renderedPreviewButtons = [];
      activePreviewChipIndex = -1;

      const totalEstMs = snapshot.chunks.reduce(
        (acc, c) => acc + PlaybackController.computeChunkDurationMs(c, snapshot.config),
        0
      );
      const unitLabel = snapshot.isDrillDoc
        ? `취약 청크 ${snapshot.totalChunks}개`
        : `${snapshot.config.chunkSize}단어 × ${snapshot.totalChunks}묶음`;
      el.previewEstTime.textContent = `예상 소요 ${(totalEstMs / 1000).toFixed(1)}초 (${unitLabel})`;
      el.editorLiveStats.textContent = `${snapshot.totalSentences}문장 · ${snapshot.totalWords}단어 · ${snapshot.totalChunks}묶음`;

      const maxPreview = 120;
      const slice = snapshot.chunks.slice(0, maxPreview);
      slice.forEach((c) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "preview-chunk-chip";
        if (c.chunkIndex === snapshot.currentIndex) {
          btn.classList.add("current");
          activePreviewChipIndex = c.chunkIndex;
        }
        btn.textContent = `${c.chunkIndex + 1}. ${c.words.map((w) => w.text).join(" | ")}`;
        btn.addEventListener("click", () => {
          controller.seekToChunk(c.chunkIndex);
        });
        renderedPreviewButtons.push(btn);
        box.appendChild(btn);
      });

      if (snapshot.chunks.length > maxPreview) {
        const more = document.createElement("span");
        more.className = "empty-hint";
        more.textContent = `외 ${snapshot.chunks.length - maxPreview}개 묶음 생략됨`;
        box.appendChild(more);
      }
    }

    function formatRelativeDue(nextReviewAt, nowMs = Date.now()) {
      const diffMin = Math.round((nextReviewAt - nowMs) / 60000);
      if (diffMin <= 0) return "지금 복습 도래";
      if (diffMin < 60) return `${diffMin}분 후 복습`;
      const hours = Math.round(diffMin / 60);
      if (hours < 24) return `${hours}시간 후 복습`;
      const days = Math.round(hours / 24);
      return `${days}일 후 복습`;
    }

    function renderVaultUI() {
      const st = store.getState();
      const now = Date.now();
      const dueList = store.getDuePassages(now);

      el.kpiSavedCount.textContent = String(st.passages.length);
      el.kpiDueCount.textContent = String(dueList.length);
      el.kpiFastestMs.textContent =
        st.stats.fastestLatencyMs !== null ? `${st.stats.fastestLatencyMs}ms` : "--";
      el.kpiWeakCount.textContent = String(st.weakChunks.length);

      // Weak Chunks List
      el.weakChunksList.replaceChildren();
      if (st.weakChunks.length === 0) {
        const hint = document.createElement("span");
        hint.className = "empty-hint";
        hint.textContent =
          "인출 중 헷갈리는 구간에서 [☆ 취약 핀 (P)]을 누르거나 빈칸 회상에서 틀리면 이곳에 수집됩니다.";
        el.weakChunksList.appendChild(hint);
      } else {
        st.weakChunks.forEach((wc) => {
          const chip = document.createElement("span");
          chip.className = "weak-chip";
          const txt = document.createElement("span");
          txt.textContent = `${wc.pinned ? "★ " : "✦ "}${wc.text}`;
          const delBtn = document.createElement("button");
          delBtn.type = "button";
          delBtn.setAttribute("aria-label", `${wc.text} 취약 청크 삭제`);
          delBtn.textContent = "✕";
          delBtn.addEventListener("click", () => {
            store.removeWeakChunk(wc.id);
            controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
            renderVaultUI();
            syncPinButtonState(controller.getSnapshot());
          });
          chip.appendChild(txt);
          chip.appendChild(delBtn);
          el.weakChunksList.appendChild(chip);
        });
      }

      // Saved SRS Passages List
      el.savedPassagesList.replaceChildren();
      if (st.passages.length === 0) {
        const empty = document.createElement("span");
        empty.className = "empty-hint";
        empty.textContent =
          "아직 저장된 장기기억 문장이 없습니다. 왼쪽 입력창에서 [보관함 저장]을 눌러 망각곡선 관리를 시작하세요.";
        el.savedPassagesList.appendChild(empty);
      } else {
        st.passages.forEach((p) => {
          const retention = MemorySystem.estimateRetentionPercent(p, now);
          const isDue = MemorySystem.isDueForReview(p, now);

          const card = document.createElement("div");
          card.className = "passage-item";

          const top = document.createElement("div");
          top.className = "passage-top";

          const titleEl = document.createElement("span");
          titleEl.className = "passage-title";
          titleEl.textContent = p.title;

          const badgeEl = document.createElement("span");
          badgeEl.className = `stage-badge ${isDue ? "due" : ""}`;
          badgeEl.textContent = `${p.stageBadge} · ${formatRelativeDue(p.nextReviewAt, now)}`;

          top.appendChild(titleEl);
          top.appendChild(badgeEl);

          const snippet = document.createElement("p");
          snippet.className = "passage-snippet";
          snippet.textContent = p.text.length > 95 ? p.text.slice(0, 95) + "…" : p.text;

          const retRow = document.createElement("div");
          retRow.className = "retention-row";

          const retLabel = document.createElement("span");
          retLabel.textContent = `기억 유지율 ${retention}% · ${p.wordCount}단어 (${p.preferredChunkSize}단어 단위)`;

          const track = document.createElement("div");
          track.className = "retention-track";
          const fill = document.createElement("div");
          fill.className = "retention-fill";
          fill.style.width = `${retention}%`;
          track.appendChild(fill);

          retRow.appendChild(retLabel);
          retRow.appendChild(track);

          const actions = document.createElement("div");
          actions.className = "passage-actions";

          const btnLoadRsvp = document.createElement("button");
          btnLoadRsvp.type = "button";
          btnLoadRsvp.className = "btn btn-small btn-secondary";
          btnLoadRsvp.textContent = "▶ 고속 인출";
          btnLoadRsvp.addEventListener("click", () => {
            loadPassageIntoStage(p, "rsvp", true);
          });

          const btnLoadCloze = document.createElement("button");
          btnLoadCloze.type = "button";
          btnLoadCloze.className = "btn btn-small btn-primary";
          btnLoadCloze.textContent = "◎ 능동 회상 복습";
          btnLoadCloze.addEventListener("click", () => {
            loadPassageIntoStage(p, "cloze", true);
          });

          const btnLoadAuto4 = document.createElement("button");
          btnLoadAuto4.type = "button";
          btnLoadAuto4.className = "btn btn-small btn-accent";
          btnLoadAuto4.textContent = "✦ 4단계 안착";
          btnLoadAuto4.addEventListener("click", () => {
            loadPassageIntoStage(p, "auto4", true);
          });

          const btnDel = document.createElement("button");
          btnDel.type = "button";
          btnDel.className = "btn btn-small btn-ghost";
          btnDel.textContent = "삭제";
          btnDel.addEventListener("click", () => {
            store.removePassage(p.id);
            if (activePassageId === p.id) activePassageId = null;
            renderVaultUI();
            showToast("보관함에서 문장을 삭제했습니다.");
          });

          actions.appendChild(btnLoadRsvp);
          actions.appendChild(btnLoadCloze);
          actions.appendChild(btnLoadAuto4);
          actions.appendChild(btnDel);

          card.appendChild(top);
          card.appendChild(snippet);
          card.appendChild(retRow);
          card.appendChild(actions);
          el.savedPassagesList.appendChild(card);
        });
      }
    }

    function loadPassageIntoStage(passage, targetMode = "rsvp", autoStart = false) {
      clearClozeAutoAdvance(false);
      activePassageId = passage.id;
      el.passageTitleInput.value = passage.title;
      el.sentenceInput.value = passage.text;
      loadedNormalizedText = ChunkEngine.sanitizeInputText(passage.text);
      el.inputValidationMsg.classList.add("hidden");

      store.updateSettings({
        chunkSize: passage.preferredChunkSize,
        msPerWord: passage.preferredMsPerWord
      });

      controller.setText(passage.text, {
        chunkSize: passage.preferredChunkSize,
        msPerWord: passage.preferredMsPerWord,
        priorityWeakTexts: getPriorityWeakTexts()
      });
      controller.setMode(targetMode, autoStart);
    }

    function syncPinButtonState(snapshot) {
      const chunk = snapshot.currentChunk;
      if (!chunk) {
        el.btnPinChunk.classList.remove("pinned");
        el.btnPinChunk.setAttribute("aria-pressed", "false");
        el.btnPinChunk.textContent = "☆ 취약 핀 (P)";
        return;
      }
      const pinned = store.isChunkPinned(chunk.text);
      el.btnPinChunk.classList.toggle("pinned", pinned);
      el.btnPinChunk.setAttribute("aria-pressed", String(pinned));
      el.btnPinChunk.textContent = pinned ? "★ 취약 핀 고정됨" : "☆ 취약 핀 (P)";
    }

    function syncSpeedControlsUI(snapshot) {
      const ms = snapshot.config.msPerWord;
      const wpm = snapshot.config.wpm;

      if (document.activeElement !== el.speedMsInput) {
        el.speedMsInput.value = String(ms);
      }
      if (document.activeElement !== el.speedWpmInput) {
        el.speedWpmInput.value = String(wpm);
      }
      el.speedMsSlider.value = String(Math.min(1500, Math.max(40, ms)));

      el.speedPresets.forEach((chip) => {
        chip.classList.toggle("active", Number(chip.dataset.ms) === ms);
      });

      el.scalingRadios.forEach((r) => {
        r.checked = r.value === snapshot.config.speedScalingMode;
      });
      el.chkCognitivePause.checked = Boolean(snapshot.config.cognitivePause);

      const effMs = snapshot.currentDurationMs;
      const size = snapshot.config.chunkSize;
      el.effectiveExposureBadge.replaceChildren();
      el.effectiveExposureBadge.appendChild(document.createTextNode("1단어 기준 "));
      const strong1 = document.createElement("strong");
      strong1.textContent = `${ms}ms`;
      el.effectiveExposureBadge.appendChild(strong1);
      el.effectiveExposureBadge.appendChild(
        document.createTextNode(` · 현재 ${size}단어 묶음 노출 `)
      );
      const strong2 = document.createElement("strong");
      strong2.textContent = `${effMs}ms`;
      el.effectiveExposureBadge.appendChild(strong2);
      el.effectiveExposureBadge.appendChild(document.createTextNode(` (${wpm} WPM)`));
    }

    function syncMenusAndStatusUI(snapshot) {
      // 1/2/3-Word Segmented Menu UI
      el.chunkButtons.forEach((btn) => {
        const isSelected = Number(btn.dataset.chunkSize) === snapshot.config.chunkSize;
        btn.classList.toggle("active", isSelected);
        btn.setAttribute("aria-checked", String(isSelected));
      });
      el.chunkSummaryBadge.textContent = `총 ${snapshot.totalChunks}묶음 (${snapshot.totalWords}단어)`;
      el.stageWordModeIndicator.textContent = `${snapshot.config.chunkSize}단어 따로 인출 모드`;

      // Mode Tabs
      el.modeTabs.forEach((tab) => {
        const active = tab.dataset.mode === snapshot.mode;
        tab.classList.toggle("active", active);
        tab.setAttribute("aria-selected", String(active));
      });
      el.modeHelperBadge.textContent = MODE_LABELS[snapshot.mode] || "";

      // Submode Bars
      el.rsvpOptionsGroup.classList.toggle("hidden", snapshot.mode !== "rsvp");
      el.cuedOptionsGroup.classList.toggle("hidden", snapshot.mode !== "cued");
      el.clozeOptionsGroup.classList.toggle("hidden", snapshot.mode !== "cloze");
      el.auto4ProgressGroup.classList.toggle("hidden", snapshot.mode !== "auto4");

      el.cueStyleBtns.forEach((b) => {
        b.classList.toggle("active", b.dataset.cueStyle === snapshot.config.cueStyle);
      });
      el.clozeDensityBtns.forEach((b) => {
        b.classList.toggle(
          "active",
          Math.abs(Number(b.dataset.clozeDensity) - snapshot.config.clozeDensity) < 0.02
        );
      });

      if (snapshot.mode === "auto4" && snapshot.auto4Step) {
        const currStep = snapshot.auto4Step.step;
        el.auto4StepPills.forEach((pill) => {
          const s = Number(pill.dataset.step);
          pill.classList.toggle("active", s === currStep);
          pill.classList.toggle("done", s < currStep);
        });
        el.auto4StepDesc.textContent = `${snapshot.auto4Step.title} — ${snapshot.auto4Step.description}`;
      }

      // Status Pill & Transport
      const statusMap = {
        idle: { text: "준비 완료", cls: "idle" },
        playing: { text: "고속 인출 중", cls: "playing" },
        paused: { text: "일시정지", cls: "idle" },
        cloze_prompt: { text: "능동 인출 대기", cls: "cloze" },
        cloze_rate: { text: "자가 평가", cls: "cloze" },
        cloze_feedback: { text: "피드백 확인", cls: "cloze" },
        step_transition: { text: "다음 단계 전환 중", cls: "playing" },
        completed: { text: "세션 완료", cls: "playing" }
      };
      const stMeta = statusMap[snapshot.status] || statusMap.idle;
      el.stageStatusPill.textContent = stMeta.text;
      el.stageStatusPill.className = `status-pill ${stMeta.cls}`;

      const sentNum =
        snapshot.currentChunk && snapshot.totalSentences > 0
          ? snapshot.currentChunk.sentenceIndex + 1
          : 0;
      el.stageSentenceCounter.textContent = `문장 ${sentNum} / ${snapshot.totalSentences}`;
      if (snapshot.inRevengePhase && snapshot.revengeTotal > 0) {
        el.stageChunkCounter.textContent = `리벤지 ${snapshot.revengeIndex + 1} / ${snapshot.revengeTotal}`;
      } else {
        el.stageChunkCounter.textContent =
          snapshot.totalChunks > 0
            ? `묶음 ${snapshot.currentIndex + 1} / ${snapshot.totalChunks}`
            : "묶음 0 / 0";
      }

      if (snapshot.metrics.avgLatencyMs !== null) {
        el.stageLatencyBadge.textContent = `평균 인출속도: ${snapshot.metrics.avgLatencyMs}ms`;
        el.stageLatencyBadge.classList.remove("hidden");
      } else {
        el.stageLatencyBadge.classList.add("hidden");
      }

      el.chunkScrubber.max = String(Math.max(0, snapshot.totalChunks - 1));
      el.chunkScrubber.value = String(snapshot.currentIndex);

      if (snapshot.status === "playing" || snapshot.status === "step_transition") {
        el.btnPlayPause.textContent = "❚❚ 일시정지 (Space)";
      } else if (snapshot.status === "cloze_prompt") {
        el.btnPlayPause.textContent = "◎ 정답 확인 (Space)";
      } else if (snapshot.status === "cloze_feedback") {
        el.btnPlayPause.textContent = "▶ 다음 묶음 계속 (Space)";
      } else if (snapshot.status === "paused") {
        el.btnPlayPause.textContent = "▶ 이어서 인출 (Space)";
      } else if (snapshot.status === "completed") {
        el.btnPlayPause.textContent = "↺ 다시 인출 (Space)";
      } else {
        el.btnPlayPause.textContent = "▶ 인출 시작 (Space)";
      }

      // Automatic peripheral cognitive-calm state during active retrieval phases
      const isRetrievalActive =
        snapshot.status === "playing" ||
        snapshot.status === "step_transition" ||
        snapshot.status === "cloze_prompt" ||
        snapshot.status === "cloze_rate" ||
        snapshot.status === "cloze_feedback";
      if (el.appShell) {
        el.appShell.setAttribute("data-retrieval-active", isRetrievalActive ? "true" : "false");
      }
    }

    function handleCompletionSideEffects(snapshot) {
      const m = snapshot.metrics;
      store.recordSessionMetrics({
        wordsRetrieved: m.wordsRetrieved,
        recalls: m.clozeAttempted,
        correctRecalls: m.clozeCorrect,
        latencies: m.latenciesMs
      });

      // Update SRS progress at most once per completed session if linked to a saved passage matching current text
      if (!snapshot.isDrillDoc && !sessionSrsRecorded) {
        const currentTextClean = ChunkEngine.sanitizeInputText(el.sentenceInput.value);
        const matchedPassage =
          store.getState().passages.find((p) => p.id === activePassageId && p.text === currentTextClean) ||
          store.getState().passages.find((p) => p.text === currentTextClean);

        if (matchedPassage && (snapshot.mode === "cloze" || snapshot.mode === "auto4" || m.clozeAttempted > 0)) {
          const acc = m.accuracyPercent !== null ? m.accuracyPercent : 100;
          let grade = 3;
          if (acc < 60) grade = 1;
          else if (acc < 85) grade = 2;
          else if (m.avgLatencyMs !== null && m.avgLatencyMs <= 1400 && acc === 100) grade = 4;

          store.recordPassageReview(matchedPassage.id, {
            grade,
            accuracy: acc,
            latencyMs: m.avgLatencyMs
          });
          sessionSrsRecorded = true;
          el.btnCompleteSaveSrs.textContent = "✓ 보관함 기록됨";
        }
      }

      controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
      renderVaultUI();
    }

    /* ---------------- Master Controller Subscription ---------------- */
    let lastDocPreviewSig = "";
    let lastObservedMode = controller.getSnapshot().mode;
    controller.subscribe((snapshot) => {
      const modeSwitched = snapshot.mode !== lastObservedMode;
      lastObservedMode = snapshot.mode;

      if (
        snapshot.eventType === "text_loaded" ||
        snapshot.eventType === "weak_drill_loaded" ||
        snapshot.eventType === "weak_drill_started" ||
        snapshot.eventType === "reset" ||
        snapshot.eventType === "mode_changed" ||
        snapshot.eventType === "mode_started" ||
        snapshot.eventType === "restart"
      ) {
        sessionSrsRecorded = false;
        lastSpokenChunkKey = "";
      } else if (snapshot.eventType === "completed" || snapshot.currentIndex === 0) {
        lastSpokenChunkKey = "";
      }

      if (
        modeSwitched ||
        snapshot.status === "cloze_prompt" ||
        snapshot.eventType === "paused" ||
        snapshot.eventType === "reset" ||
        snapshot.eventType === "restart" ||
        snapshot.eventType === "text_loaded" ||
        snapshot.eventType === "empty" ||
        snapshot.eventType === "weak_drill_loaded" ||
        snapshot.eventType === "mode_changed" ||
        snapshot.eventType === "mode_started" ||
        snapshot.eventType === "auto4_step_change" ||
        snapshot.eventType === "seek" ||
        snapshot.eventType === "chunk_cue"
      ) {
        cancelSpeech();
      }

      syncMenusAndStatusUI(snapshot);
      syncSpeedControlsUI(snapshot);
      syncPinButtonState(snapshot);
      renderWordSlots(snapshot);
      renderSentenceContext(snapshot);
      renderClozeAndCompletionPanels(snapshot);

      // Rebuild preview chips only when chunk structure/text/timing changes; O(1) active toggle on ticks
      const docSig = computeDocPreviewSignature(snapshot);
      if (docSig !== lastDocPreviewSig) {
        lastDocPreviewSig = docSig;
        renderChunkPreviewChips(snapshot);
      } else {
        updatePreviewActiveChip(snapshot.currentIndex);
      }

      // Audio & TTS cues
      if (snapshot.eventType === "chunk_show" || snapshot.eventType === "chunk_reveal") {
        playTone("tick");
        speakChunkIfEnabled(snapshot.currentChunk, snapshot.config.msPerWord);
      } else if (snapshot.eventType === "cloze_evaluated" && snapshot.lastClozeFeedback) {
        if (snapshot.lastClozeFeedback.isCorrect) {
          playTone("hit");
          store.recordWeakChunkSuccess(snapshot.lastClozeFeedback.expectedText);
          controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
          renderVaultUI();
        } else {
          playTone("miss");
          const sourceTitle = el.passageTitleInput.value.trim() || "인출 세션";
          store.registerWeakChunk(snapshot.lastClozeFeedback.expectedText, {
            chunkSize: snapshot.currentChunk
              ? snapshot.currentChunk.wordCount
              : snapshot.config.chunkSize,
            sourceTitle
          });
          controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
          renderVaultUI();
          syncPinButtonState(snapshot);
        }
      } else if (snapshot.eventType === "completed") {
        playTone("hit");
        handleCompletionSideEffects(snapshot);
      }
    });

    /* ---------------- Sync Editor Text Helper ---------------- */
    let loadedNormalizedText = "";
    function applyEditorTextToController(forceReset = false, isLiveTyping = false) {
      const raw = el.sentenceInput.value;
      const clean = ChunkEngine.sanitizeInputText(raw);
      const testCheck = ChunkEngine.buildChunks(clean, { chunkSize: 1 });

      if (!clean || testCheck.totalWords === 0) {
        if (!clean && isLiveTyping) {
          el.inputValidationMsg.classList.add("hidden");
        } else {
          el.inputValidationMsg.textContent =
            "인출할 단어가 없습니다. 한글이나 영어 등 단어가 포함된 문장을 입력해 주세요.";
          el.inputValidationMsg.classList.remove("hidden");
        }
        if (forceReset || isLiveTyping || loadedNormalizedText !== "") {
          activePassageId = null;
          loadedNormalizedText = "";
          controller.setText("");
        }
        return false;
      }

      el.inputValidationMsg.classList.add("hidden");
      if (forceReset || clean !== loadedNormalizedText) {
        const matchingSaved = store.getState().passages.find((p) => p.text === clean);
        activePassageId = matchingSaved ? matchingSaved.id : null;
        loadedNormalizedText = clean;
        controller.setText(clean, {
          priorityWeakTexts: getPriorityWeakTexts()
        });
      }
      return true;
    }

    /* ---------------- Event Listeners Wiring ---------------- */
    function handleChunkSizeSelect(rawSize, announceToast = false) {
      const size = ChunkEngine.clampChunkSize(rawSize);
      store.updateSettings({ chunkSize: size });
      const snap = controller.getSnapshot();
      const isSessionActive =
        snap.status === "playing" ||
        snap.status === "step_transition" ||
        snap.status === "cloze_prompt" ||
        snap.status === "cloze_rate" ||
        snap.status === "cloze_feedback" ||
        snap.status === "paused";
      if (!snap.isDrillDoc && !isSessionActive) {
        applyEditorTextToController(false);
      }
      controller.setChunkSize(size);
      if (announceToast) {
        showToast(`${size}단어 따로 인출 모드로 전환했습니다.`);
      }
    }

    // 1 / 2 / 3 Word Selection Menu UI
    el.chunkButtons.forEach((btn) => {
      btn.addEventListener("click", () => {
        handleChunkSizeSelect(btn.dataset.chunkSize, false);
      });
    });

    // 4 Cognitive Mode Tabs
    el.modeTabs.forEach((tab) => {
      tab.addEventListener("click", () => {
        clearClozeAutoAdvance(false);
        cancelSpeech();
        applyEditorTextToController(controller.getSnapshot().isDrillDoc);
        controller.setMode(tab.dataset.mode, false);
      });
    });

    el.btnQuickAuto4.addEventListener("click", () => {
      clearClozeAutoAdvance(false);
      cancelSpeech();
      if (!applyEditorTextToController(controller.getSnapshot().isDrillDoc)) {
        revealEditorOnEmptyAttempt();
        return;
      }
      controller.setMode("auto4", true);
      showToast("✦ 4단계 장기기억 자동 안착 루프를 시작합니다!");
    });

    // Submode Options
    el.cueStyleBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const cueStyle = btn.dataset.cueStyle;
        store.updateSettings({ cueStyle });
        controller.updateConfig({ cueStyle });
      });
    });

    el.clozeDensityBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const clozeDensity = Number(btn.dataset.clozeDensity);
        store.updateSettings({ clozeDensity });
        controller.updateConfig({ clozeDensity });
      });
    });

    el.chkOrpGuide.addEventListener("change", () => {
      orpEnabled = el.chkOrpGuide.checked;
      store.updateSettings({ orpEnabled });
      syncHeaderTogglesUI();
    });

    el.chkContextStrip.addEventListener("change", () => {
      showContextStrip = el.chkContextStrip.checked;
      renderSentenceContext(controller.getSnapshot());
    });

    el.chkLoopPlayback.addEventListener("change", () => {
      controller.updateConfig({ loopPlayback: el.chkLoopPlayback.checked });
    });

    // Transport Controls
    el.btnPlayPause.addEventListener("click", () => {
      const snap = controller.getSnapshot();
      if (snap.status === "cloze_prompt") {
        controller.revealMentalRecall();
        return;
      }
      if (snap.status === "cloze_feedback") {
        controller.confirmClozeContinue();
        return;
      }
      if (snap.status !== "playing" && snap.status !== "step_transition") {
        if (!applyEditorTextToController(false)) {
          revealEditorOnEmptyAttempt();
          return;
        }
      }
      controller.togglePlayPause();
    });

    el.btnRestart.addEventListener("click", () => {
      if (!applyEditorTextToController(false)) {
        revealEditorOnEmptyAttempt();
        return;
      }
      controller.restart();
    });

    el.btnPrev.addEventListener("click", () => controller.stepPrev());
    el.btnNext.addEventListener("click", () => controller.stepNext());

    el.chunkScrubber.addEventListener("input", () => {
      controller.seekToChunk(Number(el.chunkScrubber.value));
    });

    el.btnPinChunk.addEventListener("click", () => {
      const snap = controller.getSnapshot();
      if (!snap.currentChunk) return;
      const res = store.togglePinChunk(snap.currentChunk.text, {
        chunkSize: snap.config.chunkSize,
        sourceTitle: el.passageTitleInput.value.trim() || "직접 핀 고정"
      });
      controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
      syncPinButtonState(controller.getSnapshot());
      renderVaultUI();
      showToast(
        res.pinned
          ? `★ "${snap.currentChunk.text}" 취약 청크로 핀 고정됨`
          : "취약 핀 고정을 해제했습니다."
      );
    });

    // Cloze Active Recall Actions (guard Korean/CJK IME Enter composition commit)
    el.clozeAnswerInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.isComposing || e.keyCode === 229)) {
        e.preventDefault();
      }
    });

    el.clozeForm.addEventListener("submit", (e) => {
      e.preventDefault();
      clearClozeAutoAdvance(false);
      const val = el.clozeAnswerInput.value;
      if (!val.trim()) {
        // Empty Enter acts as mental reveal shortcut if user didn't type
        controller.revealMentalRecall();
        return;
      }
      const resSnap = controller.submitTypedRecall(val);
      const expectedFeedback = resSnap.lastClozeFeedback;
      if (expectedFeedback && expectedFeedback.isCorrect) {
        const docHidden = Boolean(document.hidden || document.visibilityState === "hidden");
        if (isShortcutsModalOpen() || docHidden) {
          el.btnClozeContinue.classList.remove("hidden");
          return;
        }
        clozeAutoAdvanceTimerId = setTimeout(() => {
          clozeAutoAdvanceTimerId = null;
          const liveSnap = controller.getSnapshot();
          if (
            liveSnap.status !== "cloze_feedback" ||
            liveSnap.lastClozeFeedback !== expectedFeedback
          ) {
            return;
          }
          if (
            isShortcutsModalOpen() ||
            document.hidden ||
            document.visibilityState === "hidden"
          ) {
            el.btnClozeContinue.classList.remove("hidden");
            return;
          }
          lastAutoAdvancePerf = performance.now();
          controller.confirmClozeContinue();
        }, 550);
      }
    });

    el.btnClozeHint.addEventListener("click", () => {
      controller.requestClozeHint();
      el.clozeAnswerInput.focus();
    });

    el.btnClozeMentalReveal.addEventListener("click", () => {
      controller.revealMentalRecall();
    });

    el.rateBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        controller.rateMentalRecall(Number(btn.dataset.grade));
      });
    });

    el.btnClozeContinue.addEventListener("click", () => {
      controller.confirmClozeContinue();
    });

    // Completion Overlay Actions
    el.btnCompleteReplay.addEventListener("click", () => {
      controller.restart();
      controller.play();
    });

    el.btnCompleteNextmode.addEventListener("click", () => {
      const curr = controller.getSnapshot().mode;
      const next = curr === "rsvp" ? "cued" : curr === "cued" ? "cloze" : "auto4";
      controller.setMode(next, true);
    });

    el.btnCompleteSaveSrs.addEventListener("click", () => {
      saveCurrentEditorToVault(true);
    });

    // Custom Speed Controls (Slider + Direct ms + Direct WPM + Presets + Scaling)
    function applyCustomMs(msVal) {
      const currentMs = controller.getSnapshot().config.msPerWord;
      const clamped = PlaybackController.clampMsPerWord(msVal, currentMs);
      store.updateSettings({ msPerWord: clamped });
      controller.setSpeedMs(clamped);
    }

    el.speedMsSlider.addEventListener("input", () => {
      applyCustomMs(Number(el.speedMsSlider.value));
    });

    el.speedPresets.forEach((chip) => {
      chip.addEventListener("click", () => {
        applyCustomMs(Number(chip.dataset.ms));
      });
    });

    el.speedMsInput.addEventListener("input", () => {
      const rawStr = el.speedMsInput.value.trim();
      if (!rawStr) return;
      const raw = Number(rawStr);
      if (Number.isFinite(raw) && raw >= 40 && raw <= 5000) {
        store.updateSettings({ msPerWord: Math.round(raw) });
        controller.setSpeedMs(Math.round(raw));
      }
    });

    el.speedMsInput.addEventListener("change", () => {
      const currentMs = controller.getSnapshot().config.msPerWord;
      const clamped = PlaybackController.clampMsPerWord(el.speedMsInput.value, currentMs);
      el.speedMsInput.value = String(clamped);
      applyCustomMs(clamped);
    });

    el.btnMsMinus.addEventListener("click", () => {
      applyCustomMs(controller.getSnapshot().config.msPerWord - 10);
    });

    el.btnMsPlus.addEventListener("click", () => {
      applyCustomMs(controller.getSnapshot().config.msPerWord + 10);
    });

    el.speedWpmInput.addEventListener("input", () => {
      const rawStr = el.speedWpmInput.value.trim();
      if (!rawStr) return;
      const raw = Number(rawStr);
      if (Number.isFinite(raw) && raw >= 12 && raw <= 1500) {
        const ms = PlaybackController.wpmToMs(raw);
        store.updateSettings({ msPerWord: ms });
        controller.setSpeedMs(ms);
      }
    });

    el.speedWpmInput.addEventListener("change", () => {
      const rawStr = el.speedWpmInput.value.trim();
      if (!rawStr) {
        el.speedWpmInput.value = String(controller.getSnapshot().config.wpm);
        return;
      }
      const raw = Number(rawStr);
      const ms = PlaybackController.wpmToMs(raw);
      applyCustomMs(ms);
      el.speedWpmInput.value = String(PlaybackController.msToWpm(ms));
    });

    el.btnWpmMinus.addEventListener("click", () => {
      const nextWpm = Math.max(12, controller.getSnapshot().config.wpm - 20);
      applyCustomMs(PlaybackController.wpmToMs(nextWpm));
    });

    el.btnWpmPlus.addEventListener("click", () => {
      const nextWpm = Math.min(1500, controller.getSnapshot().config.wpm + 20);
      applyCustomMs(PlaybackController.wpmToMs(nextWpm));
    });

    el.scalingRadios.forEach((radio) => {
      radio.addEventListener("change", () => {
        if (!radio.checked) return;
        const speedScalingMode = radio.value === "fixed" ? "fixed" : "proportional";
        store.updateSettings({ speedScalingMode });
        controller.updateConfig({ speedScalingMode });
      });
    });

    el.chkCognitivePause.addEventListener("change", () => {
      const cognitivePause = el.chkCognitivePause.checked;
      store.updateSettings({ cognitivePause });
      controller.updateConfig({ cognitivePause });
    });

    // Sentence Editor & Presets
    MemorySystem.STARTER_PRESETS.forEach((preset) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "chip-btn";
      btn.textContent = preset.title;
      btn.addEventListener("click", () => {
        activePassageId = null;
        el.passageTitleInput.value = preset.title;
        el.sentenceInput.value = preset.text;
        applyEditorTextToController(true);
        showToast(`"${preset.title}" 예시 문장을 불러왔습니다.`);
      });
      el.starterPresetsRow.appendChild(btn);
    });

    let inputDebounce = null;
    el.sentenceInput.addEventListener("input", () => {
      if (inputDebounce) clearTimeout(inputDebounce);
      inputDebounce = setTimeout(() => {
        const st = controller.getSnapshot().status;
        if (st !== "playing" && st !== "step_transition") {
          applyEditorTextToController(false, true);
        }
      }, 140);
    });

    el.chkSentenceBoundary.addEventListener("change", () => {
      const respectSentenceBoundaries = el.chkSentenceBoundary.checked;
      store.updateSettings({ respectSentenceBoundaries });
      controller.updateConfig({ respectSentenceBoundaries });
    });

    el.btnClearInput.addEventListener("click", () => {
      activePassageId = null;
      el.passageTitleInput.value = "";
      el.sentenceInput.value = "";
      el.inputValidationMsg.classList.add("hidden");
      loadedNormalizedText = "";
      controller.setText("");
      el.sentenceInput.focus();
    });

    el.btnApplyPlay.addEventListener("click", () => {
      if (!applyEditorTextToController(true)) return;
      controller.play();
    });

    function saveCurrentEditorToVault(recordCompletedReview = false) {
      if (!applyEditorTextToController(false)) return;
      const snap = controller.getSnapshot();
      const saved = store.savePassage({
        title: el.passageTitleInput.value.trim(),
        text: el.sentenceInput.value,
        preferredChunkSize: snap.config.chunkSize,
        preferredMsPerWord: snap.config.msPerWord
      });
      if (!saved) return;
      activePassageId = saved.id;
      if (recordCompletedReview && snap.status === "completed" && !sessionSrsRecorded) {
        const acc = snap.metrics.accuracyPercent !== null ? snap.metrics.accuracyPercent : 100;
        let grade = 3;
        if (acc < 60) grade = 1;
        else if (acc < 85) grade = 2;
        else if (snap.metrics.avgLatencyMs !== null && snap.metrics.avgLatencyMs <= 1400 && acc === 100) {
          grade = 4;
        }
        store.recordPassageReview(saved.id, {
          grade,
          accuracy: acc,
          latencyMs: snap.metrics.avgLatencyMs
        });
        sessionSrsRecorded = true;
        el.btnCompleteSaveSrs.textContent = "✓ 보관함 기록됨";
      }
      renderVaultUI();
      showToast(`✦ "${saved.title}" 장기기억 SRS 보관함에 저장 완료!`);
    }

    el.btnSavePassage.addEventListener("click", () => {
      saveCurrentEditorToVault(false);
    });

    // SRS Vault Quick Actions & JSON Backup
    el.btnReviewDue.addEventListener("click", () => {
      const due = store.getDuePassages();
      if (due.length === 0) {
        const all = store.getState().passages;
        if (all.length === 0) {
          showToast("보관함에 저장된 문장이 없습니다. 먼저 문장을 저장해 주세요!");
          return;
        }
        loadPassageIntoStage(all[0], "cloze", true);
        showToast("복습 도래 문장이 없어 가장 최근 보관 문장으로 능동 회상을 시작합니다.");
        return;
      }
      loadPassageIntoStage(due[0], "cloze", true);
      showToast(`▸ 복습 도래 문장 "${due[0].title}" 능동 회상 시작!`);
    });

    el.btnDrillWeak.addEventListener("click", () => {
      const weakTexts = store.getState().weakChunks.map((w) => w.text);
      const drillText = store.buildWeakChunkDrillText();
      if (weakTexts.length === 0 || !drillText) {
        showToast("아직 수집된 취약 청크가 없습니다. 인출 중 [☆ 취약 핀 (P)]으로 표시해 보세요!");
        return;
      }
      clearClozeAutoAdvance(false);
      cancelSpeech();
      if (
        controller.getSnapshot().status === "playing" ||
        controller.getSnapshot().status === "step_transition"
      ) {
        controller.pause();
      }
      activePassageId = null;
      el.passageTitleInput.value = "⚡ 취약 청크 집중 타격 훈련";
      el.sentenceInput.value = drillText;
      el.inputValidationMsg.classList.add("hidden");
      loadedNormalizedText = ChunkEngine.sanitizeInputText(drillText);
      controller.updateConfig({ priorityWeakTexts: getPriorityWeakTexts() });
      controller.startWeakDrill(weakTexts, true);
      showToast("⚡ 취약 청크 전수 능동 회상 모드를 시작합니다!");
    });

    el.btnExportJson.addEventListener("click", () => {
      const json = store.exportBackupJson();
      const blob = new Blob([json], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `neuro-retriever-ltm-backup.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("장기기억 백업 JSON 파일을 내보냈습니다.");
    });

    function syncRestoredSettingsToApp() {
      clearClozeAutoAdvance(true);
      sessionSrsRecorded = false;
      const currSnap = controller.getSnapshot();
      if (currSnap.status === "playing" || currSnap.status === "step_transition") {
        controller.pause();
      }
      const s = store.getState().settings;
      orpEnabled = s.orpEnabled !== false;
      soundEnabled = Boolean(s.soundEnabled);
      ttsEnabled = Boolean(s.ttsEnabled);
      cancelSpeech(true);

      applyTheme(s.theme);
      syncHeaderTogglesUI();
      el.chkSentenceBoundary.checked = s.respectSentenceBoundaries !== false;

      if (currSnap.isDrillDoc) {
        applyEditorTextToController(true);
      }

      const cleanEditorText = ChunkEngine.sanitizeInputText(el.sentenceInput.value);
      const matched = store.getState().passages.find((p) => p.text === cleanEditorText);
      activePassageId = matched ? matched.id : null;

      controller.updateConfig({
        msPerWord: s.msPerWord,
        speedScalingMode: s.speedScalingMode,
        cognitivePause: Boolean(s.cognitivePause),
        respectSentenceBoundaries: s.respectSentenceBoundaries !== false,
        cueStyle: s.cueStyle,
        cueRatio: s.cueRatio,
        clozeDensity: s.clozeDensity,
        priorityWeakTexts: getPriorityWeakTexts()
      });
      controller.setChunkSize(s.chunkSize);

      const snap = controller.getSnapshot();
      el.speedMsInput.value = String(snap.config.msPerWord);
      el.speedWpmInput.value = String(snap.config.wpm);
      syncMenusAndStatusUI(snap);
      syncSpeedControlsUI(snap);
      syncPinButtonState(snap);
      renderVaultUI();
    }

    el.inputImportJson.addEventListener("change", () => {
      const file = el.inputImportJson.files && el.inputImportJson.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const res = store.importBackupJson(String(reader.result || ""));
        if (res.ok) {
          syncRestoredSettingsToApp();
          showToast(
            `백업 복원 완료: 문장 ${res.importedPassages}개 · 취약 청크 ${res.importedWeakChunks}개`
          );
        } else {
          showToast(`가져오기 실패: ${res.error}`);
        }
        el.inputImportJson.value = "";
      };
      reader.onerror = () => {
        showToast("가져오기 실패: 파일을 읽을 수 없습니다.");
        el.inputImportJson.value = "";
      };
      reader.readAsText(file);
    });

    // Header Toggles & Modal
    if (el.btnFocusToggle) {
      el.btnFocusToggle.addEventListener("click", () => {
        applyZenFocus(!zenFocusEnabled, true);
      });
    }

    if (el.btnZenUnfold) {
      el.btnZenUnfold.addEventListener("click", () => {
        applyZenFocus(false, true);
      });
    }

    el.btnThemeToggle.addEventListener("click", () => {
      const curr = el.html.getAttribute("data-theme") === "light" ? "light" : "dark";
      applyTheme(curr === "dark" ? "light" : "dark");
    });

    el.btnSoundToggle.addEventListener("click", () => {
      soundEnabled = !soundEnabled;
      store.updateSettings({ soundEnabled });
      syncHeaderTogglesUI();
      if (soundEnabled) playTone("hit");
    });

    el.btnTtsToggle.addEventListener("click", () => {
      ttsEnabled = !ttsEnabled;
      store.updateSettings({ ttsEnabled });
      if (!ttsEnabled) {
        cancelSpeech(true);
      }
      syncHeaderTogglesUI();
    });

    function openShortcutsModal(triggerEl = el.btnShortcutsOpen) {
      const st = controller.getSnapshot().status;
      if (st === "playing" || st === "step_transition") {
        controller.pause();
      }
      clearClozeAutoAdvance(true);
      cancelSpeech();
      if (!isShortcutsModalOpen()) {
        modalReturnFocusEl =
          triggerEl && typeof triggerEl.focus === "function"
            ? triggerEl
            : el.btnShortcutsOpen;
      }
      el.shortcutsModal.classList.remove("hidden");
      el.shortcutsModal.setAttribute("aria-hidden", "false");
      if (el.appShell) {
        el.appShell.inert = true;
        el.appShell.setAttribute("aria-hidden", "true");
      }
      try {
        el.btnShortcutsClose.focus({ preventScroll: true });
      } catch (_) {}
    }

    function closeShortcutsModal() {
      el.shortcutsModal.classList.add("hidden");
      el.shortcutsModal.setAttribute("aria-hidden", "true");
      if (el.appShell) {
        el.appShell.inert = false;
        el.appShell.removeAttribute("aria-hidden");
      }
      const targetFocus =
        modalReturnFocusEl && document.contains(modalReturnFocusEl)
          ? modalReturnFocusEl
          : el.btnShortcutsOpen;
      modalReturnFocusEl = null;
      try {
        targetFocus.focus({ preventScroll: true });
      } catch (_) {}
    }

    el.btnShortcutsOpen.addEventListener("click", () => {
      openShortcutsModal(el.btnShortcutsOpen);
    });

    el.btnShortcutsClose.addEventListener("click", () => {
      closeShortcutsModal();
    });

    el.shortcutsModal.addEventListener("click", (e) => {
      if (e.target === el.shortcutsModal) {
        closeShortcutsModal();
      }
    });

    // Global Keyboard Shortcuts
    document.addEventListener("keydown", (e) => {
      // Never intercept active Korean/CJK IME composition keystrokes
      if (e.isComposing || e.keyCode === 229) return;

      const isModalOpen = !el.shortcutsModal.classList.contains("hidden");
      if (isModalOpen) {
        if (e.key === "Escape") {
          e.preventDefault();
          closeShortcutsModal();
          return;
        }
        if (e.key === "Tab") {
          const focusable = Array.from(
            el.shortcutsModal.querySelectorAll(
              'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
            )
          ).filter((node) => !node.classList.contains("hidden") && node.getClientRects().length > 0);

          if (focusable.length === 0) {
            e.preventDefault();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement;
          if (e.shiftKey) {
            if (active === first || !el.shortcutsModal.contains(active)) {
              e.preventDefault();
              last.focus({ preventScroll: true });
            }
          } else {
            if (active === last || !el.shortcutsModal.contains(active)) {
              e.preventDefault();
              first.focus({ preventScroll: true });
            }
          }
          return;
        }
        return;
      }

      if (e.key === "Escape") {
        if (document.activeElement && typeof document.activeElement.blur === "function") {
          document.activeElement.blur();
        }
        return;
      }

      // Alt+1 / Alt+2 / Alt+3 works globally to switch 1/2/3-word output mode
      if (e.altKey && !e.ctrlKey && !e.metaKey) {
        const digitMatch =
          e.code === "Digit1" || e.key === "1"
            ? 1
            : e.code === "Digit2" || e.key === "2"
              ? 2
              : e.code === "Digit3" || e.key === "3"
                ? 3
                : 0;
        if (digitMatch > 0) {
          e.preventDefault();
          handleChunkSizeSelect(digitMatch, true);
        }
        return;
      }

      // Never hijack browser/OS shortcuts like Ctrl+R, Ctrl+P, Cmd+R, Ctrl+1..4
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const tag = e.target && e.target.tagName ? e.target.tagName.toUpperCase() : "";
      const isEditable =
        tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || (e.target && e.target.isContentEditable);

      if (isEditable) return;

      const snap = controller.getSnapshot();

      if (e.code === "Space") {
        e.preventDefault();
        if (snap.status === "cloze_prompt") {
          if (performance.now() - lastAutoAdvancePerf < 280) return;
          controller.revealMentalRecall();
        } else if (snap.status === "cloze_feedback") {
          controller.confirmClozeContinue();
        } else {
          if (snap.status !== "playing" && snap.status !== "step_transition") {
            if (!applyEditorTextToController(false)) {
              revealEditorOnEmptyAttempt();
              return;
            }
          }
          controller.togglePlayPause();
        }
      } else if (e.key === "Enter" && snap.status === "cloze_feedback") {
        e.preventDefault();
        controller.confirmClozeContinue();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        controller.stepNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        controller.stepPrev();
      } else if (e.key === "[" || e.code === "BracketLeft") {
        e.preventDefault();
        applyCustomMs(snap.config.msPerWord + 15);
      } else if (e.key === "]" || e.code === "BracketRight") {
        e.preventDefault();
        applyCustomMs(snap.config.msPerWord - 15);
      } else if (e.key === "f" || e.key === "F" || e.code === "KeyF") {
        e.preventDefault();
        applyZenFocus(!zenFocusEnabled, true);
      } else if (e.key === "p" || e.key === "P" || e.code === "KeyP") {
        e.preventDefault();
        el.btnPinChunk.click();
      } else if ((e.key === "h" || e.key === "H" || e.code === "KeyH") && snap.status === "cloze_prompt") {
        e.preventDefault();
        controller.requestClozeHint();
      } else if (["1", "2", "3", "4"].includes(e.key) && snap.status === "cloze_rate") {
        e.preventDefault();
        controller.rateMentalRecall(Number(e.key));
      } else if (e.key === "r" || e.key === "R" || e.code === "KeyR") {
        e.preventDefault();
        if (!applyEditorTextToController(false)) {
          revealEditorOnEmptyAttempt();
          return;
        }
        controller.restart();
      }
    });

    // Auto-pause and silence TTS when browser tab becomes hidden
    document.addEventListener("visibilitychange", () => {
      const isDocHidden = document.hidden || document.visibilityState === "hidden";
      if (!isDocHidden) return;
      const st = controller.getSnapshot().status;
      if (st === "playing" || st === "step_transition") {
        controller.pause();
      }
      clearClozeAutoAdvance(true);
      cancelSpeech();
    });

    // Initial Boot
    applyTheme(initialSettings.theme);
    syncHeaderTogglesUI();
    el.chkSentenceBoundary.checked = initialSettings.respectSentenceBoundaries !== false;

    const firstPreset = MemorySystem.STARTER_PRESETS[0];
    el.passageTitleInput.value = firstPreset.title;
    el.sentenceInput.value = firstPreset.text;
    loadedNormalizedText = ChunkEngine.sanitizeInputText(firstPreset.text);
    controller.setText(firstPreset.text, {
      chunkSize: initialSettings.chunkSize,
      msPerWord: initialSettings.msPerWord,
      priorityWeakTexts: getPriorityWeakTexts()
    });
    renderVaultUI();

    // Expose debug/test handle cleanly on window
    root.__NeuroRetrieverApp = {
      store,
      controller,
      applyEditorTextToController
    };
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initApp);
  } else {
    initApp();
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
