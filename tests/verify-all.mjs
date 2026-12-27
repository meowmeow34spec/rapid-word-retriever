#!/usr/bin/env node
/**
 * 빠른 단어 인출기 (NeuroRetriever) — Comprehensive Unit, Edge-Case & Headless Browser E2E Verification Suite
 *
 * Suites:
 *  1. Static Assets, JS Syntax (`node --check`), Zero External CDN Audit
 *  2. ChunkEngine Unit & Adversarial Edge-Case Tests (1/2/3-word chunking, Korean Chosung, Punctuation, Emoji, Perf)
 *  3. MemorySystem Unit & Resilience Tests (Cloze selector, Hypercorrection diff, SRS Stage 0~4, Storage fallback)
 *  4. PlaybackController Deterministic Timing & State Machine Tests (FakeClock RSVP, Cued 2-phase, Hot-swap, Revenge, Auto-4)
 *  5. Real Headless Chromium/Edge E2E via CDP (`file://` & `http://`, 1/2/3 Menu UI, Custom Speed, LTM Vault, XSS, 360x640 Mobile)
 */

import fs from "node:fs";
import os from "node:os";
import net from "node:net";
import http from "node:http";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const REQUIRED_FILES = [
  "index.html",
  "src/css/styles.css",
  "src/js/chunk-engine.js",
  "src/js/memory-system.js",
  "src/js/playback-controller.js",
  "src/js/app-ui.js"
];

let passed = 0;
let failed = 0;
const failureLog = [];

function assert(cond, suite, msg, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`  ✅ [${suite}] ${msg}`);
    return true;
  } else {
    failed += 1;
    const full = detail ? `${msg} (${detail})` : msg;
    failureLog.push(`[${suite}] ${full}`);
    console.error(`  ❌ [${suite}] ${full}`);
    return false;
  }
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/* ==========================================================================
   SUITE 1: Static Files, JS Syntax, Offline / Zero-CDN Audit
   ========================================================================== */
async function runSuite1Static() {
  console.log("\n======================================================================");
  console.log("🔍 SUITE 1: 파일 무결성 · JS 문법(node --check) · Zero-CDN 검증");
  console.log("======================================================================");

  const missing = REQUIRED_FILES.filter((rel) => !fs.existsSync(path.join(ROOT_DIR, rel)));
  assert(
    missing.length === 0,
    "STATIC",
    `필수 파일 ${REQUIRED_FILES.length}개 존재 확인`,
    missing.join(", ")
  );

  for (const rel of [
    "src/js/chunk-engine.js",
    "src/js/memory-system.js",
    "src/js/playback-controller.js",
    "src/js/app-ui.js",
    "tests/verify-all.mjs"
  ]) {
    const fullPath = path.join(ROOT_DIR, rel);
    if (!fs.existsSync(fullPath)) continue;
    const res = spawnSync(process.execPath, ["--check", fullPath], { encoding: "utf8" });
    assert(res.status === 0, "SYNTAX", `node --check 통과: ${rel}`, res.stderr || "");
  }

  const html = fs.readFileSync(path.join(ROOT_DIR, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(ROOT_DIR, "src/css/styles.css"), "utf8");
  const hasExternalUrl = /https?:\/\/(cdn|unpkg|jsdelivr|fonts\.googleapis|cdnjs)/i.test(html + css);
  assert(!hasExternalUrl, "OFFLINE", "외부 CDN 의존성 0건 (100% 오프라인 및 file:// 독립 실행 가능)");
}

/* ==========================================================================
   SUITE 2: ChunkEngine Unit & Adversarial Edge-Case Tests
   ========================================================================== */
async function runSuite2ChunkEngine() {
  console.log("\n======================================================================");
  console.log("🧩 SUITE 2: ChunkEngine 1·2·3단어 분해 · 문장 경계 · 초성 단서 · 엣지케이스");
  console.log("======================================================================");

  const ChunkEngine = require(path.join(ROOT_DIR, "src/js/chunk-engine.js"));

  // 1, 2, 3 word chunking on 6-word sentence
  const sample6 = "기억을 빠르게 인출하여 장기기억으로 단단히 고정한다.";
  const c1 = ChunkEngine.buildChunks(sample6, { chunkSize: 1 });
  const c2 = ChunkEngine.buildChunks(sample6, { chunkSize: 2 });
  const c3 = ChunkEngine.buildChunks(sample6, { chunkSize: 3 });

  assert(c1.totalWords === 6 && c1.totalChunks === 6, "CHUNK-1", "6단어 문장 -> 1단어 모드 = 6묶음");
  assert(
    c2.totalWords === 6 && c2.totalChunks === 3 && c2.chunks.every((c) => c.wordCount === 2),
    "CHUNK-2",
    "6단어 문장 -> 2단어 모드 = 3묶음 (각 2단어)"
  );
  assert(
    c3.totalWords === 6 && c3.totalChunks === 2 && c3.chunks.every((c) => c.wordCount === 3),
    "CHUNK-3",
    "6단어 문장 -> 3단어 모드 = 2묶음 (각 3단어)"
  );

  // Sentence boundary protection ON vs OFF
  const twoSents = "장기기억은 인출할수록 강해진다. 능동적 회상이 핵심이다."; // 3 words + 3 words
  const protected2 = ChunkEngine.buildChunks(twoSents, {
    chunkSize: 2,
    respectSentenceBoundaries: true
  });
  const continuous2 = ChunkEngine.buildChunks(twoSents, {
    chunkSize: 2,
    respectSentenceBoundaries: false
  });
  assert(
    protected2.totalChunks === 4 &&
      protected2.chunks.map((c) => c.wordCount).join(",") === "2,1,2,1",
    "BOUNDARY-ON",
    "문장 경계 보호 ON: 3단어+3단어를 2단어로 묶을 때 문장끼리 섞이지 않음 (2,1,2,1)"
  );
  assert(
    continuous2.totalChunks === 3 &&
      continuous2.chunks.map((c) => c.wordCount).join(",") === "2,2,2",
    "BOUNDARY-OFF",
    "문장 경계 보호 OFF: 전체 텍스트 연속 2단어 청킹 (2,2,2)"
  );

  // Non-splitting decimals, dates, numbered lists, abbreviations
  const tricky = "1. 반응속도는 0.75초였다. 2. Dr. Kim tested e.g. active recall.";
  const sents = ChunkEngine.splitSentences(tricky);
  assert(
    sents.length === 2,
    "SENT-SPLIT",
    "번호 매기기(1. / 2.) · 소수점(0.75) · 영문 약어(Dr. / e.g.) 오분할 방지",
    `실제 분할 수: ${sents.length} -> ${JSON.stringify(sents)}`
  );

  // Orphan punctuation merging
  const spacedPunct = "기억 , 인출 — 정말 ( 빠른 ) 훈련 !";
  const mergedDoc = ChunkEngine.buildChunks(spacedPunct, { chunkSize: 1 });
  assert(
    mergedDoc.totalChunks === 5 &&
      mergedDoc.chunks.every((c) => /[\p{L}\p{N}]/u.test(c.text)),
    "ORPHAN-PUNCT",
    "고립 문장부호(, — ( ) !)가 단독 1단어 청크로 노출되지 않고 인접 단어에 안전 병합됨",
    JSON.stringify(mergedDoc.chunks.map((c) => c.text))
  );

  // Empty, whitespace, zero-width, punctuation-only inputs
  for (const bad of ["", "   \n\r\t  ", "\uFEFF\u200B\u200C", "!!! ... --- ???", null, undefined]) {
    const emptyRes = ChunkEngine.buildChunks(bad, { chunkSize: 2 });
    assert(
      emptyRes.totalWords === 0 && emptyRes.totalChunks === 0,
      "EMPTY-GUARD",
      `비단어 입력 안전 방어 (${JSON.stringify(bad)})`
    );
  }

  // Single-word input in 3-word mode
  const singleRes = ChunkEngine.buildChunks("초고속", { chunkSize: 3 });
  assert(
    singleRes.totalChunks === 1 && singleRes.chunks[0].wordCount === 1,
    "SINGLE-WORD",
    "1단어 문장에서 3단어 모드 선택 시 정상 1청크 반환"
  );

  // Invalid chunkSize clamping
  assert(
    ChunkEngine.clampChunkSize(0) === 1 &&
      ChunkEngine.clampChunkSize(99) === 1 &&
      ChunkEngine.clampChunkSize("2") === 2 &&
      ChunkEngine.clampChunkSize(3) === 3,
    "CLAMP-SIZE",
    "비정상 chunkSize 입력 시 {1, 2, 3}으로 엄격 클램핑"
  );

  // Korean Chosung, 1-char Hangul, 1-char English, Multi-char English, Digits, Surrogate Emoji
  const cueKor = ChunkEngine.generateWordCues("장기기억!");
  assert(
    cueKor.chosung === "ㅈㄱㄱㅇ!" && cueKor.firstChar === "장___!",
    "CUE-KOR",
    `한글 초성/첫글자 단서 정확성 (${cueKor.chosung} / ${cueKor.firstChar})`
  );

  const cue1Kor = ChunkEngine.generateWordCues("나");
  const cue1Eng = ChunkEngine.generateWordCues("I");
  const cueEng = ChunkEngine.generateWordCues("Retrieval,");
  const cueNum = ChunkEngine.generateWordCues("2026년");
  assert(
    cue1Kor.chosung === "ㄴ" && cue1Kor.firstChar === "ㄴ" && cue1Eng.chosung === "_" && cue1Eng.firstChar === "_",
    "CUE-1CHAR",
    "1글자 단어('나', 'I') 정답 노출 누수 완벽 차단"
  );
  assert(
    cueEng.chosung === "R________," && cueNum.chosung === "####ㄴ",
    "CUE-MIX",
    `영문·숫자 복합 단서 생성 (${cueEng.chosung} / ${cueNum.chosung})`
  );

  // Emoji surrogate pair integrity check
  const emojiDoc = ChunkEngine.buildChunks("🧠기억력 🚀가속화", { chunkSize: 1 });
  const hasBrokenSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(
    JSON.stringify(emojiDoc)
  );
  assert(!hasBrokenSurrogate, "UNICODE-EMOJI", "이모지 서로게이트 페어 깨짐 0건");

  // Word index remapping across 1 <-> 2 <-> 3 chunk switching
  const idxIn3 = ChunkEngine.findChunkIndexForWord(c3.chunks, 4); // 5th word -> chunk index 1 in 3-word mode
  assert(idxIn3 === 1, "REMAP-IDX", "1단어↔3단어 모드 전환 시 현재 단어 위치 정확 매핑");

  // 6,000-word performance benchmark
  const bigSentence = Array.from({ length: 1000 }, () => "기억을 빠르게 인출하여 장기기억으로 전환한다.").join(" ");
  const t0 = performance.now();
  const bigParsed = ChunkEngine.buildChunks(bigSentence, { chunkSize: 3 });
  const elapsed = performance.now() - t0;
  assert(
    bigParsed.totalWords === 5000 && elapsed < 250,
    "PERF",
    `대용량 5,000단어 토크나이징 및 청킹 성능 (${elapsed.toFixed(1)}ms < 250ms)`
  );

  // Personal middle initials ("John F. Kennedy"), 1-syllable Korean sentences ("네. 알겠습니다."), & Korean list items ("가. 첫째.")
  const nameAndKorSents = ChunkEngine.splitSentences(
    "John F. Kennedy tested active recall. 네. 알겠습니다.\n가. 첫째 항목입니다. 나. 둘째 항목입니다."
  );
  assert(
    nameAndKorSents.length === 5 &&
      nameAndKorSents[0] === "John F. Kennedy tested active recall." &&
      nameAndKorSents[1] === "네." &&
      nameAndKorSents[2] === "알겠습니다." &&
      nameAndKorSents[3].startsWith("가. 첫째") &&
      nameAndKorSents[4].startsWith("나. 둘째"),
    "SENT-INITIAL-KOR",
    "영문 인명 이니셜(John F. Kennedy) 오분할 방지 · 1음절 한국어 문장(네.) 정상 분리 · 한글 목차(가./나.) 보존",
    JSON.stringify(nameAndKorSents)
  );

  // Unspaced CJK with internal punctuation (Japanese sentence containing "、")
  const cjkDoc = ChunkEngine.buildChunks(
    "短期記憶を長期記憶に定着させるには、能動的な想起が不可欠である。",
    { chunkSize: 2 }
  );
  assert(
    cjkDoc.totalWords >= 4 && cjkDoc.totalChunks >= 2,
    "CJK-COMMA-SEGMENT",
    `쉼표(、) 포함 무공백 CJK 문장 자동 형태소 분해 (${cjkDoc.totalWords}단어 · ${cjkDoc.totalChunks}묶음)`
  );

  // Dedicated Weak-Chunk Drill builder preserves multi-word weak chunks independently
  const drillDoc = ChunkEngine.buildDrillChunks(["해마는 이를 핵심", "전이시킨다."], 1);
  assert(
    drillDoc.totalChunks === 2 &&
      drillDoc.chunks[0].wordCount === 3 &&
      drillDoc.chunks[0].text === "해마는 이를 핵심" &&
      drillDoc.chunks[1].wordCount === 1 &&
      drillDoc.chunks[1].text === "전이시킨다.",
    "DRILL-CHUNKS",
    "취약 청크 집중 훈련 전용 빌더가 3단어/1단어 원본 단위를 훼손·이중마침표 없이 보존"
  );
}

/* ==========================================================================
   SUITE 3: MemorySystem Unit, SRS Forgetting Curve & Storage Resilience Tests
   ========================================================================== */
async function runSuite3MemorySystem() {
  console.log("\n======================================================================");
  console.log("🧠 SUITE 3: MemorySystem 빈칸 출제 · 오답 교정 · 망각곡선 SRS · 저장소 복원력");
  console.log("======================================================================");

  const ChunkEngine = require(path.join(ROOT_DIR, "src/js/chunk-engine.js"));
  const MemorySystem = require(path.join(ROOT_DIR, "src/js/memory-system.js"));

  // Cloze selector on 0, 1, and multi-chunk with priority pinned text
  assert(
    MemorySystem.selectClozeChunkIndices([]).length === 0 &&
      MemorySystem.selectClozeChunkIndices([{ text: "단어", charCount: 2, wordCount: 1 }])[0] === 0,
    "CLOZE-EDGE",
    "0청크 및 1청크 입력에서 빈칸 타겟 선택 안전 동작"
  );

  const sampleDoc = ChunkEngine.buildChunks("첫째 둘째 셋째 넷째 다섯째 여섯째 일곱째 여덟째", {
    chunkSize: 2
  });
  const clozeWithPin = MemorySystem.selectClozeChunkIndices(sampleDoc.chunks, {
    density: 0.25,
    priorityTexts: ["셋째 넷째"]
  });
  assert(
    clozeWithPin.includes(1),
    "CLOZE-PRIORITY",
    "핀 고정된 취약 청크('셋째 넷째') 최우선 빈칸 출제 보장"
  );

  // Recall evaluation & Hypercorrection diff
  const targetChunk = { text: "장기기억으로!" };
  const okNoPunct = MemorySystem.evaluateRecallAttempt(targetChunk, "장기기억으로");
  const missTypo = MemorySystem.evaluateRecallAttempt(targetChunk, "단기기억으로");
  const okEngCase = MemorySystem.evaluateRecallAttempt({ text: "Active Recall." }, "active recall");

  assert(
    okNoPunct.isCorrect === true && okEngCase.isCorrect === true,
    "EVAL-NORM",
    "문장부호 생략 및 영문 대소문자 차이 허용 채점 정상"
  );
  assert(
    missTypo.isCorrect === false &&
      missTypo.diff[0].status === "wrong" &&
      missTypo.diff[0].char === "장",
    "EVAL-DIFF",
    "오답 시 글자 단위 하이퍼코렉션 Diff 정확 추출"
  );

  // LCS prefix-omission alignment, internal middle-dot separator, & Korean postposition (조사) stem tolerance
  const prefixMiss = MemorySystem.evaluateRecallAttempt({ text: "장기기억" }, "기억");
  const korStemOk = MemorySystem.evaluateRecallAttempt({ text: "장기기억으로!" }, "장기기억");
  const kor1SylGuard = MemorySystem.evaluateRecallAttempt({ text: "사이" }, "사");
  const midDotOk = MemorySystem.evaluateRecallAttempt({ text: "초성·첫글자" }, "초성 첫글자");
  assert(
    prefixMiss.isCorrect === false &&
      prefixMiss.diff[0].status === "missing" &&
      prefixMiss.diff[2].status === "match" &&
      prefixMiss.similarity === 0.5,
    "EVAL-LCS-DIFF",
    "앞글자 누락('장기기억' vs '기억') 시 LCS 정렬로 뒷부분 일치(50%) 정확 보존"
  );
  assert(
    korStemOk.isCorrect === true &&
      korStemOk.matchedViaStem === true &&
      kor1SylGuard.isCorrect === false &&
      midDotOk.isCorrect === true,
    "EVAL-KOR-STEM",
    "2음절 이상 한국어 조사 생략('장기기억으로'<-'장기기억') 및 가운뎃점('초성·첫글자') 허용 & 1음절 오탐('사이'<-'사') 차단"
  );

  // SRS progression & forgetting curve decay
  const tNow = 1_700_000_000_000;
  const s1 = MemorySystem.computeNextSrsState({ stage: 0 }, 3, 950, tNow);
  const s2 = MemorySystem.computeNextSrsState(s1, 3, 820, s1.nextReviewAt);
  const sFast = MemorySystem.computeNextSrsState({ stage: 0 }, 4, 650, tNow);
  const sFail = MemorySystem.computeNextSrsState(s2, 1, 2800, s2.nextReviewAt);

  assert(
    s1.stage === 1 && s1.intervalMinutes === 10 && s2.stage === 2 && s2.intervalMinutes === 1440,
    "SRS-PROGRESS",
    "SRS 망각곡선 주기 승급 확인 (Stage 0 -> 10분 -> 1일)"
  );
  assert(
    sFast.stage === 2 && sFail.stage === 0 && sFail.intervalMinutes === 2,
    "SRS-FAST-AGAIN",
    "즉각 인출(Grade 4) 고속 승급 및 미인출(Grade 1) 2분 후 즉시 재인출 리셋 확인"
  );

  const retAtReview = MemorySystem.estimateRetentionPercent(s2, s2.nextReviewAt);
  assert(
    retAtReview >= 82 && retAtReview <= 88,
    "RETENTION-CURVE",
    `망각곡선 복습 시점 기억 유지율 예측 정상 (${retAtReview}% ≈ 85%)`
  );

  // Corrupted storage & throwing storage resilience
  const corruptedStorage = {
    data: { [MemorySystem.STORAGE_KEY]: "{broken_json_payload!!!" },
    getItem(k) {
      return this.data[k] ?? null;
    },
    setItem(k, v) {
      this.data[k] = v;
    }
  };
  const recoveredStore = MemorySystem.createMemoryStore(corruptedStorage);
  assert(
    recoveredStore.getState().passages.length === 0,
    "STORAGE-CORRUPT",
    "손상된 localStorage JSON 발견 시 크래시 없이 초기 상태로 복구"
  );

  const blockedStorage = {
    getItem() {
      throw new Error("SecurityError: storage disabled");
    },
    setItem() {
      throw new Error("QuotaExceededError");
    }
  };
  const fallbackStore = MemorySystem.createMemoryStore(blockedStorage);
  const savedP = fallbackStore.savePassage({
    title: "테스트 문장",
    text: "인출 연습이 장기기억을 만든다.",
    preferredChunkSize: 2,
    preferredMsPerWord: 200
  });
  fallbackStore.togglePinChunk("인출 연습이", { chunkSize: 2 });
  const backupJson = fallbackStore.exportBackupJson();

  assert(
    Boolean(savedP) &&
      fallbackStore.getState().passages.length === 1 &&
      fallbackStore.isChunkPinned("인출 연습이"),
    "STORAGE-BLOCKED",
    "localStorage 차단 환경에서 인메모리 폴백으로 문장 저장·취약 핀 정상 작동"
  );

  // Weak chunk 3-streak graduation for unpinned chunks
  fallbackStore.registerWeakChunk("장기기억을 만든다", { pinned: false });
  fallbackStore.recordWeakChunkSuccess("장기기억을 만든다");
  fallbackStore.recordWeakChunkSuccess("장기기억을 만든다");
  const grad = fallbackStore.recordWeakChunkSuccess("장기기억을 만든다");
  assert(
    grad && grad.graduated === true,
    "WEAK-GRADUATE",
    "오답 취약 청크 3회 연속 능동 회상 성공 시 자동 졸업 확인"
  );

  // Pin -> immediate Unpin of never-missed chunk must leave zero ghost weak chunks
  const pinTestStore = MemorySystem.createMemoryStore({ getItem: () => null, setItem: () => {} });
  pinTestStore.togglePinChunk("잠깐핀고정", { chunkSize: 1 });
  const afterUnpin = pinTestStore.togglePinChunk("잠깐핀고정", { chunkSize: 1 });
  assert(
    afterUnpin.pinned === false && pinTestStore.getState().weakChunks.length === 0,
    "PIN-UNPIN-CLEAN",
    "오답 이력 없는 단어 핀 고정 후 즉시 해제 시 취약 목록에 유령 항목이 남지 않음"
  );

  // JSON Import / Bad JSON handling
  const freshStore = MemorySystem.createMemoryStore( { getItem: () => null, setItem: () => {} } );
  const badImport = freshStore.importBackupJson("not-a-json");
  const goodImport = freshStore.importBackupJson(backupJson);
  assert(
    badImport.ok === false && goodImport.ok === true && goodImport.importedPassages === 1,
    "BACKUP-ROUNDTRIP",
    "JSON 백업 내보내기/가져오기 왕복 및 잘못된 파일 방어 확인"
  );

  // Full stats + settings backup roundtrip & persistence + malformed array/null guards
  const memMap = {};
  const mapStorage = {
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(memMap, k) ? memMap[k] : null;
    },
    setItem(k, v) {
      memMap[k] = String(v);
    }
  };
  const sourceStore = MemorySystem.createMemoryStore({ getItem: () => null, setItem: () => {} });
  sourceStore.updateSettings({
    chunkSize: 3,
    msPerWord: 180,
    speedScalingMode: "fixed",
    cognitivePause: false,
    respectSentenceBoundaries: false,
    cueStyle: "firstChar",
    clozeDensity: 0.65,
    orpEnabled: false,
    theme: "light",
    soundEnabled: true,
    ttsEnabled: true
  });
  sourceStore.recordSessionMetrics({
    wordsRetrieved: 420,
    recalls: 12,
    correctRecalls: 11,
    latencies: [640, 342, 510]
  });
  const fullExport = sourceStore.exportBackupJson();
  const destStore = MemorySystem.createMemoryStore(mapStorage);
  const arrayImport = destStore.importBackupJson("[]");
  const nullImport = destStore.importBackupJson("null");
  const fullRes = destStore.importBackupJson(fullExport);
  const reloadedStore = MemorySystem.createMemoryStore(mapStorage);
  const restoredStats = reloadedStore.getState().stats;
  const restoredSettings = reloadedStore.getState().settings;

  assert(
    arrayImport.ok === false &&
      nullImport.ok === false &&
      fullRes.ok === true &&
      restoredStats.fastestLatencyMs === 342 &&
      restoredStats.avgLatencyMs !== null &&
      restoredStats.totalSessions === 1 &&
      restoredStats.totalWordsRetrieved === 420 &&
      restoredStats.totalActiveRecalls === 12 &&
      restoredStats.correctActiveRecalls === 11 &&
      restoredSettings.theme === "light" &&
      restoredSettings.chunkSize === 3 &&
      restoredSettings.msPerWord === 180 &&
      restoredSettings.speedScalingMode === "fixed" &&
      restoredSettings.ttsEnabled === true,
    "BACKUP-STATS-SETTINGS-PERSIST",
    "백업 복원 시 stats(fastestLatencyMs/avgLatencyMs/세션·회상 카운터) 및 settings 영속 복원 · 배열/null 방어 검증"
  );

  // Guard against arbitrary non-backup JSON objects (e.g. package.json / {}) wiping vault + Infinity stats defense
  const unrelatedImport = destStore.importBackupJson('{"name":"unrelated-package","version":"1.0.0"}');
  const emptyObjImport = destStore.importBackupJson("{}");
  const vaultIntactAfterReject =
    destStore.getState().stats.fastestLatencyMs === 342 &&
    destStore.getState().settings.chunkSize === 3;
  const infStore = MemorySystem.createMemoryStore({ getItem: () => null, setItem: () => {} });
  const infImport = infStore.importBackupJson(
    '{"stats":{"totalSessions":1e309,"fastestLatencyMs":1e309,"avgLatencyMs":-50},"settings":{"msPerWord":1e309}}'
  );
  assert(
    unrelatedImport.ok === false &&
      emptyObjImport.ok === false &&
      vaultIntactAfterReject &&
      infImport.ok === true &&
      infStore.getState().stats.totalSessions === 0 &&
      infStore.getState().stats.fastestLatencyMs === null &&
      infStore.getState().stats.avgLatencyMs === null &&
      infStore.getState().settings.msPerWord === 250,
    "BACKUP-NONSCHEMA-INFINITY-GUARD",
    "비백업 JSON 객체(package.json/{}) 오가져오기 시 데이터 증발 원천 차단 및 Infinity/음수 통계 방어 확인"
  );

  // Frutiger Aero v2 daylight default + legacy v1 dark-slate migration + v2 explicit dark persistence
  const migMap = {
    [MemorySystem.STORAGE_KEY]: JSON.stringify({
      version: 1,
      settings: { theme: "dark", chunkSize: 2, msPerWord: 190 },
      passages: [{ id: "p_v1", title: "기존보관문장", text: "레거시 스토리지 보존 테스트" }]
    })
  };
  const migStorage = {
    getItem(k) {
      return Object.prototype.hasOwnProperty.call(migMap, k) ? migMap[k] : null;
    },
    setItem(k, v) {
      migMap[k] = String(v);
    }
  };
  const freshAeroStore = MemorySystem.createMemoryStore({ getItem: () => null, setItem: () => {} });
  const migratedStore = MemorySystem.createMemoryStore(migStorage);
  const persistedImmediatelyOnLoad =
    JSON.parse(migMap[MemorySystem.STORAGE_KEY]).version === 2 &&
    JSON.parse(migMap[MemorySystem.STORAGE_KEY]).settings.theme === "light";
  const migratedToLight =
    migratedStore.getState().version === 2 &&
    migratedStore.getState().settings.theme === "light" &&
    migratedStore.getState().settings.chunkSize === 2 &&
    migratedStore.getState().settings.msPerWord === 190 &&
    migratedStore.getState().passages.length === 1 &&
    persistedImmediatelyOnLoad;

  migratedStore.updateSettings({ theme: "dark" });
  const reloadedV2Dark = MemorySystem.createMemoryStore(migStorage);
  assert(
    freshAeroStore.getState().settings.theme === "light" &&
      migratedToLight &&
      reloadedV2Dark.getState().settings.theme === "dark",
    "AERO-DEFAULT-AND-V1-MIGRATION",
    "푸루티거 에어로 라이트 기본 테마 · v1 레거시 테마 즉시 영속 마이그레이션(문장/속도 보존) · v2 다크 선택 영속성 검증"
  );

  // Partial/null boolean settings preservation & array-payload pollution defense
  const partialRaw = JSON.stringify({
    version: null,
    settings: {
      chunkSize: 2,
      msPerWord: null,
      orpEnabled: null,
      cognitivePause: null,
      respectSentenceBoundaries: "invalid"
    }
  });
  const partialStore = MemorySystem.createMemoryStore({
    getItem: () => partialRaw,
    setItem: () => {}
  });
  partialStore.updateSettings({ orpEnabled: undefined, cognitivePause: undefined });
  const ps = partialStore.getState().settings;

  const arrSettingsStore = MemorySystem.createMemoryStore({
    getItem: () => JSON.stringify({ version: 2, settings: ["dark", 999], stats: [1, 2] }),
    setItem: () => {}
  });
  const rootArrStore = MemorySystem.createMemoryStore({
    getItem: () => "[1, 2, 3]",
    setItem: () => {}
  });
  assert(
    ps.chunkSize === 2 &&
      ps.msPerWord === 250 &&
      ps.orpEnabled === true &&
      ps.cognitivePause === true &&
      ps.respectSentenceBoundaries === true &&
      !Object.prototype.hasOwnProperty.call(arrSettingsStore.getState().settings, "0") &&
      arrSettingsStore.getState().settings.theme === "light" &&
      rootArrStore.getState().settings.theme === "light",
    "SETTINGS-PARTIAL-ARRAY-MIGRATION-HARDENING",
    "부분/null 설정에서 기본 true(ORP·인지호흡·문장경계) 보존 및 배열 페이로드 키 오염 원천 차단 검증"
  );
}

/* ==========================================================================
   SUITE 4: PlaybackController Deterministic Timing & State Machine Tests
   ========================================================================== */
function createFakeScheduler() {
  let nowMs = 1000;
  let nextId = 1;
  const tasks = new Map();

  return {
    now: () => nowMs,
    activeCount: () => tasks.size,
    setTimeout(fn, delay) {
      const id = nextId++;
      tasks.set(id, { id, runAt: nowMs + Math.max(0, delay), fn });
      return id;
    },
    clearTimeout(id) {
      tasks.delete(id);
    },
    advanceBy(deltaMs) {
      const target = nowMs + deltaMs;
      let guard = 0;
      while (guard++ < 5000) {
        let earliest = null;
        for (const t of tasks.values()) {
          if (t.runAt <= target && (!earliest || t.runAt < earliest.runAt || (t.runAt === earliest.runAt && t.id < earliest.id))) {
            earliest = t;
          }
        }
        if (!earliest) break;
        tasks.delete(earliest.id);
        nowMs = earliest.runAt;
        earliest.fn();
      }
      nowMs = target;
    }
  };
}

async function runSuite4PlaybackController() {
  console.log("\n======================================================================");
  console.log("⏱️ SUITE 4: PlaybackController 커스텀 속도 · 실시간 모드 전환 · 4단계 자동 안착");
  console.log("======================================================================");

  const PlaybackController = require(path.join(ROOT_DIR, "src/js/playback-controller.js"));

  // Speed math & clamping (including empty-string fallback protection!)
  assert(
    PlaybackController.msToWpm(250) === 240 &&
      PlaybackController.wpmToMs(240) === 250 &&
      PlaybackController.clampMsPerWord(-10) === 40 &&
      PlaybackController.clampMsPerWord(99999) === 5000 &&
      PlaybackController.clampMsPerWord("", 320) === 320,
    "SPEED-MATH",
    "ms <-> WPM 양방향 변환 · 경계값(40~5000ms) 클램핑 · 빈 문자열 기존 속도 보존 정확"
  );

  const mockChunk3 = { wordCount: 3, charCount: 9, hasTerminalPunct: false, hasClausePunct: false };
  const propMs = PlaybackController.computeChunkDurationMs(mockChunk3, {
    msPerWord: 200,
    speedScalingMode: "proportional",
    cognitivePause: false
  });
  const fixedMs = PlaybackController.computeChunkDurationMs(mockChunk3, {
    msPerWord: 200,
    speedScalingMode: "fixed",
    cognitivePause: false
  });
  assert(
    propMs === 600 && fixedMs === 200,
    "SPEED-SCALING",
    `3단어 묶음 노출 시간 계산: 단어수 비례(${propMs}ms) vs 묶음당 고정(${fixedMs}ms)`
  );

  // Deterministic RSVP playback + Pause/Resume residual timing + Hot-swap chunkSize
  const clock = createFakeScheduler();
  const ctrl = PlaybackController.createPlaybackController({
    now: clock.now,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    chunkSize: 1,
    msPerWord: 200,
    cognitivePause: false
  });

  ctrl.setText("하나 둘 셋 넷 다섯 여섯");
  ctrl.play();
  assert(
    ctrl.getSnapshot().status === "playing" && clock.activeCount() === 1,
    "RSVP-START",
    "재생 시작 시 단일 타이머 활성화"
  );

  // Advance 120ms into a 200ms word, then pause -> 80ms should remain!
  clock.advanceBy(120);
  ctrl.pause();
  assert(
    ctrl.getSnapshot().status === "paused" &&
      ctrl.getSnapshot().currentIndex === 0 &&
      clock.activeCount() === 0,
    "PAUSE-CLEAN",
    "일시정지 시 활성 타이머 0건 정리 확인"
  );

  ctrl.play(); // Resume remaining 80ms
  clock.advanceBy(70); // Total 190ms -> still on chunk 0
  const stillZero = ctrl.getSnapshot().currentIndex === 0;
  clock.advanceBy(15); // Crosses remaining 80ms -> advances to chunk 1!
  assert(
    stillZero && ctrl.getSnapshot().currentIndex === 1,
    "RESUME-RESIDUAL",
    "일시정지 후 재개 시 잔여 시간(80ms) 정확히 유지 후 다음 단어로 전환"
  );

  // Hot-swap from 1-word to 2-word and speed change mid-playback -> NO duplicate timers!
  clock.advanceBy(200); // Now at word index 2 ("셋")
  ctrl.setChunkSize(2);
  ctrl.setSpeedMs(100);
  assert(
    ctrl.getSnapshot().config.chunkSize === 2 &&
      ctrl.getSnapshot().currentChunk.text === "셋 넷" &&
      clock.activeCount() === 1,
    "HOT-SWAP",
    "재생 중 1단어->2단어 및 속도 즉시 변경 시 위치 보존 & 중복 타이머 0건"
  );

  clock.advanceBy(1000);
  assert(ctrl.getSnapshot().status === "completed", "RSVP-COMPLETE", "끝까지 재생 후 completed 도달");

  // Cued two-phase (cue -> reveal) transition test
  const cueEvents = [];
  ctrl.subscribe((s) => {
    if (s.eventType === "chunk_cue" || s.eventType === "chunk_reveal") {
      cueEvents.push(`${s.currentIndex}:${s.subPhase}`);
    }
  });
  ctrl.setMode("cued", true); // 3 chunks in 2-word mode
  clock.advanceBy(2000);
  assert(
    ctrl.getSnapshot().status === "completed" &&
      cueEvents.includes("0:cue") &&
      cueEvents.includes("0:reveal") &&
      cueEvents.includes("2:cue") &&
      cueEvents.includes("2:reveal"),
    "CUED-2PHASE",
    "초성 선행 인출 모드에서 모든 청크가 [단서 -> 정답 노출] 2단계 사이클로 정확히 전환됨"
  );

  // Cloze Active Recall + Hypercorrection Revenge Queue test
  ctrl.updateConfig({ clozeDensity: 0.5 });
  ctrl.setMode("cloze", true);
  let waitGuard = 0;
  while (ctrl.getSnapshot().status === "playing" && waitGuard++ < 30) {
    clock.advanceBy(50);
  }
  assert(ctrl.getSnapshot().status === "cloze_prompt", "CLOZE-STOP", "빈칸 타겟 도달 시 능동 회상 프롬프트 정지");

  // Switching chunkSize mid-cloze_prompt must NEVER synchronously leak into playing/reveal!
  const snapAfterSwitch3 = ctrl.setChunkSize(3);
  assert(
    snapAfterSwitch3.status === "cloze_prompt" &&
      snapAfterSwitch3.subPhase === "cloze_hidden" &&
      snapAfterSwitch3.isCurrentChunkMasked === true,
    "CLOZE-CHUNK-SWITCH-NO-LEAK",
    "빈칸 인출 대기 중 단어 묶음 단위(2->3단어) 변경 즉시(0ms) 정답 노출 없이 빈칸 상태 엄격 유지"
  );
  const snapAfterSwitch2 = ctrl.setChunkSize(2);
  assert(
    snapAfterSwitch2.status === "cloze_prompt" && snapAfterSwitch2.subPhase === "cloze_hidden",
    "CLOZE-CHUNK-SWITCH-BACK",
    "빈칸 인출 대기 중 3->2단어 재전환 시에도 즉시 빈칸 상태 유지"
  );

  const firstTargetText = ctrl.getSnapshot().currentChunk.text;
  clock.advanceBy(780); // Simulate exact 780ms thinking time
  ctrl.submitTypedRecall("틀린답변");
  assert(
    ctrl.getSnapshot().status === "cloze_feedback" &&
      ctrl.getSnapshot().lastClozeFeedback.isCorrect === false &&
      ctrl.getSnapshot().lastClozeFeedback.latencyMs === 780,
    "CLOZE-MISS-LATENCY",
    "오답 판정 및 밀리초 반응속도(780ms) 정밀 측정 확인"
  );
  ctrl.confirmClozeContinue();

  // Answer any remaining normal targets correctly until Revenge Phase triggers
  let safety = 0;
  let sawRevenge = false;
  while (ctrl.getSnapshot().status !== "completed" && safety++ < 20) {
    clock.advanceBy(1000);
    const snap = ctrl.getSnapshot();
    if (snap.inRevengePhase) sawRevenge = true;
    if (snap.status === "cloze_prompt") {
      clock.advanceBy(500);
      ctrl.submitTypedRecall(snap.currentChunk.text);
      ctrl.confirmClozeContinue();
    }
  }
  assert(
    sawRevenge &&
      ctrl.getSnapshot().status === "completed" &&
      ctrl.getSnapshot().metrics.revengeResolved >= 1,
    "CLOZE-REVENGE",
    `틀렸던 청크("${firstTargetText}")가 세션 끝 하이퍼코렉션 리벤지 큐에서 재출제 및 해결 후 완료됨`
  );

  // Auto-4 Full 4-Stage Automated Consolidation Pipeline test
  const visitedSteps = new Set();
  ctrl.subscribe((s) => {
    if (s.auto4Step) visitedSteps.add(s.auto4Step.step);
  });
  ctrl.setMode("auto4", true);
  let autoGuard = 0;
  while (ctrl.getSnapshot().status !== "completed" && autoGuard++ < 40) {
    clock.advanceBy(2500);
    const snap = ctrl.getSnapshot();
    if (snap.status === "cloze_prompt") {
      clock.advanceBy(420);
      ctrl.revealMentalRecall();
      ctrl.rateMentalRecall(4);
    }
  }
  assert(
    ctrl.getSnapshot().status === "completed" &&
      visitedSteps.has(1) &&
      visitedSteps.has(2) &&
      visitedSteps.has(3) &&
      visitedSteps.has(4),
    "AUTO4-PIPELINE",
    "4단계 장기기억 자동 안착 루프(1.각인 -> 2.초성단서 -> 3.블라인드 -> 4.능동회상) 전 단계 완주"
  );

  // Regression: Changing speed while paused must NOT reuse stale multi-second remainingPhaseMs
  ctrl.setMode("rsvp", false);
  ctrl.setChunkSize(1);
  ctrl.setSpeedMs(5000);
  ctrl.play();
  clock.advanceBy(100); // 4900ms would have remained at old speed
  ctrl.pause();
  ctrl.setSpeedMs(100); // Change speed to 100ms while paused
  ctrl.play();
  clock.advanceBy(110); // Should have advanced to chunk 1 at 100ms, NOT stuck for 4900ms!
  assert(
    ctrl.getSnapshot().currentIndex === 1,
    "PAUSE-SPEED-FRESH",
    "일시정지 중 속도 변경(5000ms->100ms) 후 재개 시 구 잔여시간(4900ms) 고착 없이 새 속도로 즉시 진행"
  );
  ctrl.pause();

  // Regression: Sub-60ms (40ms) Cued mode exact timing without 50ms floor inflation
  ctrl.updateConfig({ speedScalingMode: "fixed", cognitivePause: false });
  ctrl.setSpeedMs(40);
  ctrl.setText("고속");
  ctrl.setMode("cued", true);
  clock.advanceBy(40);
  assert(
    ctrl.getSnapshot().status === "completed",
    "CUED-40MS-EXACT",
    "초고속 40ms 초성 선행 인출 모드에서 25ms+25ms 지연 없이 정확히 40ms(22ms+18ms)에 완료"
  );

  // Regression: auto4 step_transition config/chunkSize change must NOT deadlock with 0 timers
  ctrl.setText("하나 둘. 셋 넷.");
  ctrl.setSpeedMs(100);
  ctrl.setChunkSize(2);
  ctrl.setMode("auto4", true);
  clock.advanceBy(200); // Passes 2 chunks -> enters step_transition (850ms)
  const enteredTransition = ctrl.getSnapshot().status === "step_transition";
  ctrl.updateConfig({ respectSentenceBoundaries: false });
  ctrl.setChunkSize(1);
  clock.advanceBy(1000);
  assert(
    enteredTransition &&
      (ctrl.getSnapshot().status === "playing" || ctrl.getSnapshot().auto4Step?.step >= 2),
    "AUTO4-TRANSITION-RESILIENT",
    "4단계 자동 안착 단계 전환(step_transition) 중 설정/단어수 변경 시 타이머 데드락 없이 연속 진행"
  );

  // Regression: Weak-Chunk Drill preserves 3-word weak chunk & leaves normal clozeDensity intact
  ctrl.updateConfig({ clozeDensity: 0.4 });
  ctrl.setChunkSize(1);
  const drillSnap = ctrl.startWeakDrill(["해마는 이를 핵심", "전이시킨다."], true);
  assert(
    drillSnap.status === "cloze_prompt" &&
      drillSnap.totalChunks === 2 &&
      drillSnap.currentChunk.wordCount === 3 &&
      drillSnap.config.clozeDensity === 0.4,
    "WEAK-DRILL-ISOLATION",
    "취약 청크 집중 타격 실행 시 1단어 모드에서도 3단어 취약 청크 원형 출제 및 기존 빈칸 밀도(40%) 오염 방지"
  );

  // Regression: stepNext / stepPrev / seekToChunk during inRevengePhase must NEVER discard remaining missed chunks
  ctrl.setText("하나 둘 셋 넷");
  ctrl.setChunkSize(1);
  ctrl.updateConfig({ clozeDensity: 1.0 });
  ctrl.setMode("cloze", true);

  // Miss "하나" (0), pass "둘" (1), miss "셋" (2), pass "넷" (3) -> enters inRevengePhase with ["하나", "셋"]
  ctrl.submitTypedRecall("오답");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("둘");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("오답");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("넷");
  const revStart = ctrl.confirmClozeContinue();

  const revAfterNext = ctrl.stepNext(); // Rotates "하나" -> ["셋", "하나"], current is "셋"
  const revAfterPrev = ctrl.stepPrev(); // Rotates back -> ["하나", "셋"], current is "하나"

  assert(
    revStart.inRevengePhase === true &&
      revStart.revengeRemaining === 2 &&
      revAfterNext.inRevengePhase === true &&
      revAfterNext.revengeRemaining === 2 &&
      revAfterNext.currentChunk.text === "셋" &&
      revAfterPrev.inRevengePhase === true &&
      revAfterPrev.revengeRemaining === 2 &&
      revAfterPrev.currentChunk.text === "하나",
    "REVENGE-STEP-NEXT-PREV",
    "하이퍼코렉션 리벤지 중 stepNext/stepPrev 호출 시 큐 유실 없이 미해결 오답 청크 간 순환 유지"
  );

  // Resolve "하나", leaving "셋" (revengeRemaining === 1); single remaining item resists premature skip; seekToChunk preserves "셋"
  ctrl.submitTypedRecall("하나");
  ctrl.confirmClozeContinue();
  const singleNext = ctrl.stepNext();
  const singlePrev = ctrl.stepPrev();
  const afterSeekMain = ctrl.seekToChunk(3); // Jump to main chunk 3 ("넷") while "셋" is still unresolved!
  ctrl.submitTypedRecall("넷");
  const reenteredRevenge = ctrl.confirmClozeContinue(); // Must re-enter inRevengePhase for "셋"!
  ctrl.submitTypedRecall("셋");
  const finalCompleted = ctrl.confirmClozeContinue();

  assert(
    singleNext.inRevengePhase === true &&
      singleNext.revengeRemaining === 1 &&
      singlePrev.revengeRemaining === 1 &&
      afterSeekMain.inRevengePhase === false &&
      afterSeekMain.revengeRemaining === 1 &&
      reenteredRevenge.inRevengePhase === true &&
      reenteredRevenge.currentChunk.text === "셋" &&
      finalCompleted.status === "completed",
    "REVENGE-SEEK-PRESERVE",
    "리벤지 도중 seekToChunk로 본문 이동 후 재진행 시 미해결 리벤지 청크('셋') 보존 및 재출제 후 정상 완료"
  );

  // Regression: setChunkSize / updateConfig(respectSentenceBoundaries) during inRevengePhase cloze_feedback
  ctrl.setText("하나 둘 셋. 넷 다섯 여섯.");
  ctrl.setChunkSize(2);
  ctrl.updateConfig({ clozeDensity: 1.0, respectSentenceBoundaries: true });
  ctrl.setMode("cloze", true);
  ctrl.submitTypedRecall("오답"); // Miss "하나 둘"
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("셋.");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("오답"); // Miss "넷 다섯"
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("여섯.");
  ctrl.confirmClozeContinue(); // Enters revenge with ["하나 둘", "넷 다섯"]
  ctrl.submitTypedRecall("하나 둘"); // Now in cloze_feedback on 1st revenge item; "넷 다섯" still unresolved
  const afterBoundaryInFeedback = ctrl.updateConfig({ respectSentenceBoundaries: false });
  // Resolve all remaining remapped revenge chunks, then test setChunkSize during final revenge cloze_feedback!
  while (
    ctrl.getSnapshot().inRevengePhase &&
    ctrl.getSnapshot().revengeRemaining > 1 &&
    ctrl.getSnapshot().status === "cloze_prompt"
  ) {
    ctrl.submitTypedRecall(ctrl.getSnapshot().currentChunk.text);
    ctrl.confirmClozeContinue();
  }
  ctrl.submitTypedRecall(ctrl.getSnapshot().currentChunk.text); // Final revenge item in cloze_feedback
  const completedOnFeedbackResize = ctrl.setChunkSize(1);
  assert(
    afterBoundaryInFeedback.inRevengePhase === true &&
      afterBoundaryInFeedback.status === "cloze_prompt" &&
      afterBoundaryInFeedback.revengeRemaining >= 1 &&
      completedOnFeedbackResize.status === "completed" &&
      completedOnFeedbackResize.inRevengePhase === false,
    "REVENGE-RECHUNK-FEEDBACK-COMPLETE",
    "리벤지 피드백(cloze_feedback) 중 문장경계/단어수 변경 시 잔여 오답 누락 및 본문 0번 역주행 없이 정확 전환"
  );

  // Regression: Revenge queue upsizing (2 missed 1-word -> 1 3-word) & downsizing (1 missed 3-word -> 3 1-word)
  ctrl.updateConfig({ respectSentenceBoundaries: true, clozeDensity: 1.0 });
  ctrl.setChunkSize(1);
  ctrl.setText("하나 둘 셋 넷 다섯 여섯");
  ctrl.setMode("cloze", true);
  ctrl.submitTypedRecall("오답"); // Miss word 0 ("하나")
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("둘");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("오답"); // Miss word 2 ("셋")
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("넷");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("다섯");
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("여섯");
  ctrl.confirmClozeContinue(); // Revenge has ["하나", "셋"] (words 0 and 2)
  const upsizedTo3 = ctrl.setChunkSize(3); // Collapses words 0 & 2 into single 3-word chunk "하나 둘 셋"
  ctrl.submitTypedRecall("하나 둘 셋");
  const upsizedDone = ctrl.confirmClozeContinue();

  ctrl.setChunkSize(3);
  ctrl.setText("해마는 이를 핵심 정보로 분류한다");
  ctrl.setMode("cloze", true);
  ctrl.submitTypedRecall("해마는 이를 오답"); // Miss 3-word chunk (words 0..2)
  ctrl.confirmClozeContinue();
  ctrl.submitTypedRecall("정보로 분류한다");
  ctrl.confirmClozeContinue();
  const downsizedTo1 = ctrl.setChunkSize(1); // Must keep all 3 words ("해마는", "이를", "핵심")!
  assert(
    upsizedTo3.inRevengePhase === true &&
      upsizedTo3.revengeRemaining === 1 &&
      upsizedTo3.revengeTotal === 1 &&
      upsizedTo3.currentChunk.text === "하나 둘 셋" &&
      upsizedDone.status === "completed" &&
      downsizedTo1.inRevengePhase === true &&
      downsizedTo1.revengeRemaining === 3 &&
      downsizedTo1.currentChunk.text === "해마는",
    "REVENGE-UPSIZE-DOWNSIZE-REMAP",
    "리벤지 중 1->3단어 병합(2개 오답->1묶음 완주) 및 3->1단어 분할(3단어 전수 보존) 양방향 리매핑 검증"
  );

  ctrl.destroy();
}

/* ==========================================================================
   SUITE 5: Real Headless Browser E2E via Chrome DevTools Protocol (CDP)
   ========================================================================== */
function findBrowserBinary() {
  const candidates = [
    process.env.CHROME_BIN,
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium-browser",
    "/usr/bin/chromium"
  ].filter(Boolean);

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

function startStaticHttpServer(rootDir) {
  const mimeMap = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "application/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml"
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || "/").split("?")[0];
      const rel = reqUrl === "/" ? "index.html" : reqUrl.replace(/^\/+/, "");
      const filePath = path.resolve(rootDir, rel);
      if (!filePath.startsWith(rootDir) || !fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { "Content-Type": mimeMap[ext] || "application/octet-stream" });
      res.end(fs.readFileSync(filePath));
    });
    server.listen(0, "127.0.0.1", () => {
      resolve({ server, port: server.address().port });
    });
  });
}

class CdpSession {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.seq = 1;
    this.pending = new Map();
    this.consoleErrors = [];
    this.pageErrors = [];
  }

  async connect() {
    let lastErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        const ws = new WebSocket(this.wsUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener("open", resolve, { once: true });
          ws.addEventListener(
            "error",
            (ev) => reject(ev?.error || new Error(`CDP WebSocket connection failed (attempt ${attempt + 1})`)),
            { once: true }
          );
        });
        this.ws = ws;
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        await sleep(120);
      }
    }
    if (lastErr || !this.ws) {
      throw lastErr || new Error("CDP WebSocket connection failed");
    }

    this.ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method === "Runtime.exceptionThrown") {
        const desc =
          msg.params?.exceptionDetails?.exception?.description ||
          msg.params?.exceptionDetails?.text ||
          "Uncaught exception";
        this.pageErrors.push(desc);
      } else if (msg.method === "Runtime.consoleAPICalled" && msg.params?.type === "error") {
        const txt = (msg.params.args || []).map((a) => a.value ?? a.description ?? "").join(" ");
        this.consoleErrors.push(txt);
      }
    });

    await this.send("Page.enable");
    await this.send("Runtime.enable");
  }

  send(method, params = {}) {
    const id = this.seq++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || "Eval error"
      );
    }
    return res.result?.value;
  }

  close() {
    try {
      if (this.ws) this.ws.close();
    } catch (_) {}
  }
}

async function runSuite5BrowserE2E() {
  console.log("\n======================================================================");
  console.log("🌐 SUITE 5: 실제 헤드리스 브라우저(CDP) E2E 검증 (file:// · http:// · 반응형 · XSS)");
  console.log("======================================================================");

  const browserBin = findBrowserBinary();
  assert(Boolean(browserBin), "BROWSER-BIN", `Chromium/Edge 실행 파일 감지 (${browserBin || "없음"})`);
  if (!browserBin) return;

  const debugPort = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "neuro-retriever-cdp-"));
  const { server, port: httpPort } = await startStaticHttpServer(ROOT_DIR);

  const proc = spawn(
    browserBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--no-first-run",
      "--no-default-browser-check",
      "--allow-file-access-from-files",
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      "about:blank"
    ],
    { stdio: "ignore" }
  );

  let cdp = null;
  try {
    // Wait for CDP endpoint
    let targetWs = null;
    for (let i = 0; i < 40; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
        const list = await res.json();
        const page = list.find((t) => t.type === "page");
        if (page && page.webSocketDebuggerUrl) {
          targetWs = page.webSocketDebuggerUrl;
          break;
        }
      } catch (_) {}
      await sleep(150);
    }

    assert(Boolean(targetWs), "CDP-CONNECT", "헤드리스 브라우저 CDP WebSocket 연결 성공");
    if (!targetWs) return;

    cdp = new CdpSession(targetWs);
    await cdp.connect();

    // 1) Test direct file:// opening (zero CORS / zero script errors)
    const fileUrl = pathToFileURL(path.join(ROOT_DIR, "index.html")).href;
    await cdp.send("Page.navigate", { url: fileUrl });
    await sleep(650);

    const fileBootOk = await cdp.eval(
      `Boolean(window.__NeuroRetrieverApp && window.ChunkEngine && document.querySelectorAll('.word-slot').length >= 1)`
    );
    assert(
      fileBootOk && cdp.pageErrors.length === 0,
      "E2E-FILE-URL",
      "로컬 file:// 더블클릭 실행 시 CORS 에러 없이 모든 모듈 및 스테이지 정상 부팅",
      cdp.pageErrors.join("; ")
    );

    // 2) Test HTTP server full interactive user flow
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 860,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send("Page.navigate", { url: `http://127.0.0.1:${httpPort}/` });
    await sleep(650);

    // Input custom 6-word Korean sentence and verify 1단어 / 2단어 / 3단어 Menu UI!
    const chunkMenuResults = await cdp.eval(`(async () => {
      const input = document.getElementById("sentence-input");
      input.value = "첫째단어 둘째단어 셋째단어 넷째단어 다섯째 여섯째";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);

      document.getElementById("menu-chunk-1").click();
      const slots1 = Array.from(document.querySelectorAll("#stage-word-slots .word-slot")).map(el => el.innerText.trim());
      const total1 = window.__NeuroRetrieverApp.controller.getSnapshot().totalChunks;

      document.getElementById("menu-chunk-2").click();
      const slots2 = Array.from(document.querySelectorAll("#stage-word-slots .word-slot")).map(el => el.innerText.trim());
      const total2 = window.__NeuroRetrieverApp.controller.getSnapshot().totalChunks;

      document.getElementById("menu-chunk-3").click();
      const slots3 = Array.from(document.querySelectorAll("#stage-word-slots .word-slot")).map(el => el.innerText.trim());
      const total3 = window.__NeuroRetrieverApp.controller.getSnapshot().totalChunks;

      return { total1, slots1Len: slots1.length, total2, slots2Len: slots2.length, total3, slots3Len: slots3.length };
    })()`);

    assert(
      chunkMenuResults.total1 === 6 &&
        chunkMenuResults.slots1Len === 1 &&
        chunkMenuResults.total2 === 3 &&
        chunkMenuResults.slots2Len === 2 &&
        chunkMenuResults.total3 === 2 &&
        chunkMenuResults.slots3Len === 3,
      "E2E-123-MENU-UI",
      "메뉴 UI [1단어 / 2단어 / 3단어] 선택 시 스테이지에 각각 1개 / 2개 / 3개 분리 단어 슬롯 정확 렌더링"
    );

    // 3) Custom Speed Controls (ms input, WPM input, scaling radio, out-of-range clamp)
    const speedResults = await cdp.eval(`(() => {
      document.getElementById("chk-cognitive-pause").click(); // Turn off cognitive pause for exact ms verification
      const msInput = document.getElementById("speed-ms-input");
      const wpmInput = document.getElementById("speed-wpm-input");

      msInput.value = "150";
      msInput.dispatchEvent(new Event("input", { bubbles: true }));
      const wpmAt150 = Number(wpmInput.value);
      const durProp3 = window.__NeuroRetrieverApp.controller.getSnapshot().currentDurationMs;

      // Switch to fixed chunk duration
      const fixedRadio = document.querySelector('input[name="speed-scaling"][value="fixed"]');
      fixedRadio.checked = true;
      fixedRadio.dispatchEvent(new Event("change", { bubbles: true }));
      const durFixed3 = window.__NeuroRetrieverApp.controller.getSnapshot().currentDurationMs;

      // Custom WPM input -> updates ms
      wpmInput.value = "500";
      wpmInput.dispatchEvent(new Event("change", { bubbles: true }));
      const msAt500Wpm = Number(msInput.value);

      // Out-of-bounds negative input -> clamps to 40ms
      msInput.value = "-99";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      const clampedLowMs = Number(msInput.value);

      return { wpmAt150, durProp3, durFixed3, msAt500Wpm, clampedLowMs };
    })()`);

    assert(
      speedResults.wpmAt150 === 400 &&
        speedResults.durProp3 === 450 &&
        speedResults.durFixed3 === 150 &&
        speedResults.msAt500Wpm === 120 &&
        speedResults.clampedLowMs === 40,
      "E2E-CUSTOM-SPEED",
      "커스텀 속도 입력(150ms=400WPM, 500WPM=120ms), 비례(450ms)/고정(150ms) 전환 및 음수 방어(40ms) 완벽 작동"
    );

    // 4) Real RSVP playback + Cued Chosung mode + Active Cloze + SRS Vault save & Pin
    const ltmFlowResults = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise(r => setTimeout(r, ms));
      document.getElementById("menu-chunk-2").click();
      const msInput = document.getElementById("speed-ms-input");
      msInput.value = "60";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));

      // Pin first chunk ("첫째단어 둘째단어") and save passage to SRS Vault
      document.getElementById("btn-pin-chunk").click();
      document.getElementById("passage-title-input").value = "E2E 장기기억 검증 문장";
      document.getElementById("btn-save-passage").click();

      const savedCount = document.getElementById("kpi-saved-count").textContent.trim();
      const weakCount = document.getElementById("kpi-weak-count").textContent.trim();

      // Switch to Cued mode and observe cue slot
      document.getElementById("mode-tab-cued").click();
      const cuePreview = Array.from(document.querySelectorAll("#stage-word-slots .word-slot.cue-slot"))
        .map(el => el.innerText.replace(/\\d단어/g, "").trim());

      // Switch to Cloze mode, start, and answer typed recall
      document.getElementById("mode-tab-cloze").click();
      document.getElementById("btn-play-pause").click();
      await sleepDom(120);

      let answeredCloze = false;
      for (let i = 0; i < 6; i++) {
        const snap = window.__NeuroRetrieverApp.controller.getSnapshot();
        if (snap.status === "cloze_prompt" && snap.currentChunk) {
          const ansInput = document.getElementById("cloze-answer-input");
          ansInput.value = snap.currentChunk.text;
          document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
          answeredCloze = true;
          await sleepDom(650);
        } else {
          await sleepDom(100);
        }
      }

      return { savedCount, weakCount, cuePreview, answeredCloze };
    })()`);

    assert(
      ltmFlowResults.savedCount === "1" &&
        ltmFlowResults.weakCount === "1" &&
        ltmFlowResults.cuePreview[0] === "ㅊㅉㄷㅇ" &&
        ltmFlowResults.answeredCloze === true,
      "E2E-LTM-FLOW",
      `초성 단서 렌더링(${ltmFlowResults.cuePreview.join(", ")}), 빈칸 타이핑 능동 회상, 취약 핀 및 SRS 보관함 저장 검증`
    );

    // 5) Regression E2E: HTML5 Speed Validity, Shortcut Non-Hijack, Modal Isolation, IME Guard,
    //    Preview Live Update, Empty-Editor Reset, Weak-Drill 3-Word Graduation, SRS Idempotency & FileReader Import/Export
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 860,
      deviceScaleFactor: 1,
      mobile: false
    });

    const regressionE2E = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise(r => setTimeout(r, ms));
      const msInput = document.getElementById("speed-ms-input");
      const wpmInput = document.getElementById("speed-wpm-input");

      // A) HTML5 constraint validation on 240 WPM & 167ms preset & empty-blur safety
      wpmInput.value = "240";
      wpmInput.dispatchEvent(new Event("change", { bubbles: true }));
      const wpm240Valid = wpmInput.validity.valid && !wpmInput.validity.stepMismatch;

      document.querySelector('.preset-chip[data-ms="167"]').click();
      const ms167Valid = msInput.validity.valid && !msInput.validity.stepMismatch;

      msInput.value = "";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      const emptyBlurPreserved167 = Number(msInput.value) === 167;

      // B) Browser shortcuts Ctrl+R / Ctrl+P must NOT be hijacked
      const ctrlR = new KeyboardEvent("keydown", { key: "r", code: "KeyR", ctrlKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(ctrlR);
      const ctrlP = new KeyboardEvent("keydown", { key: "p", code: "KeyP", ctrlKey: true, bubbles: true, cancelable: true });
      document.dispatchEvent(ctrlP);
      const noShortcutHijack = !ctrlR.defaultPrevented && !ctrlP.defaultPrevented;

      // C) Shortcuts Modal blocks background shortcuts while open
      const ta = document.getElementById("sentence-input");
      ta.value = "첫째 둘째 셋째";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("mode-tab-rsvp").click();
      document.getElementById("btn-shortcuts-open").click();
      document.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
      const statusWhileModalOpen = window.__NeuroRetrieverApp.controller.getSnapshot().status;
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
      const modalClosedOnEsc = document.getElementById("shortcuts-modal").classList.contains("hidden");

      // D) Preview chips update when middle word changes & estimated time updates on cognitive pause toggle
      document.getElementById("menu-chunk-1").click();
      ta.value = "첫째 바뀐둘째 셋째.";
      window.__NeuroRetrieverApp.applyEditorTextToController(false);
      const updatedChip2 = document.querySelectorAll(".preview-chunk-chip")[1]?.textContent || "";
      const estBeforeToggle = document.getElementById("preview-est-time").textContent;
      document.getElementById("chk-cognitive-pause").click();
      const estAfterToggle = document.getElementById("preview-est-time").textContent;

      // E) Empty textarea clears stage, stats, and preview chips cleanly
      ta.value = "";
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      await sleepDom(180);
      const emptyStats = document.getElementById("editor-live-stats").textContent;
      const hasEmptySlot = Boolean(document.querySelector("#stage-word-slots .empty-slot"));

      // F) Pre-start Cloze tab masks target chunk 0 & Korean IME isComposing Enter does not prematurely submit
      ta.value = "장기기억으로!";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("mode-tab-cloze").click();
      const preStartMasked = Boolean(document.querySelector("#stage-word-slots .cloze-slot"));
      document.getElementById("btn-play-pause").click();
      const ansInput = document.getElementById("cloze-answer-input");
      const imeEnter = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", isComposing: true, bubbles: true, cancelable: true });
      ansInput.dispatchEvent(imeEnter);
      const imeEnterPrevented = imeEnter.defaultPrevented;

      // Submit Korean bare stem "장기기억" for "장기기억으로!" -> accepted!
      ansInput.value = "장기기억";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      const stemAccepted = window.__NeuroRetrieverApp.controller.getSnapshot().lastClozeFeedback?.isCorrect === true;
      await sleepDom(620); // Completes 1-chunk cloze session!

      // G) Repeated clicks on #btn-complete-save-srs must record SRS review ONLY ONCE (reviewCount === 1, not 3)
      document.getElementById("passage-title-input").value = "중복클릭방어문장";
      document.getElementById("btn-complete-save-srs").click();
      document.getElementById("btn-complete-save-srs").click();
      document.getElementById("btn-complete-save-srs").click();
      const savedEntry = window.__NeuroRetrieverApp.store.getState().passages.find(p => p.title === "중복클릭방어문장");
      const srsRecordedOnce = Boolean(savedEntry && savedEntry.reviewCount === 1 && savedEntry.stage <= 2);

      // H) Real Browser Blob Download (#btn-export-json) & Real Browser FileReader Import (#input-import-json)
      let exportedDownloadName = "";
      let exportedBlobUrl = "";
      const origClick = HTMLAnchorElement.prototype.click;
      HTMLAnchorElement.prototype.click = function () {
        exportedDownloadName = this.download;
        exportedBlobUrl = this.href;
      };
      document.getElementById("btn-export-json").click();
      HTMLAnchorElement.prototype.click = origClick;
      const exportedText = exportedBlobUrl ? await (await fetch(exportedBlobUrl)).text() : "";
      const exportedParsed = exportedText ? JSON.parse(exportedText) : null;

      const fileInput = document.getElementById("input-import-json");
      const customBackup = JSON.stringify({
        app: "rapid-word-retriever",
        version: 1,
        data: {
          passages: [{ id: "imp_1", title: "임포트복원문장", text: "파일리더 복원 성공 검증", stage: 2, reviewCount: 2 }],
          weakChunks: [{ id: "wc_imp", text: "해마 시냅스 강화", chunkSize: 3, missCount: 1, hitStreak: 2, pinned: false }]
        }
      });
      const dt = new DataTransfer();
      dt.items.add(new File([customBackup], "backup.json", { type: "application/json" }));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleepDom(120);

      const importedTitle = window.__NeuroRetrieverApp.store.getState().passages[0]?.title || "";

      // I) Multi-word Weak Chunk Drill in 1-word mode graduates 3-word weak chunk on 3rd streak!
      document.getElementById("menu-chunk-1").click();
      document.getElementById("btn-drill-weak").click();
      const drillRendered3Slots = document.querySelectorAll("#stage-word-slots .word-slot").length === 3;
      ansInput.value = "해마 시냅스 강화";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      const weakGraduated = window.__NeuroRetrieverApp.store.getState().weakChunks.length === 0;

      return {
        wpm240Valid,
        ms167Valid,
        emptyBlurPreserved167,
        noShortcutHijack,
        statusWhileModalOpen,
        modalClosedOnEsc,
        updatedChip2,
        estChanged: estBeforeToggle !== estAfterToggle,
        emptyStats,
        hasEmptySlot,
        preStartMasked,
        imeEnterPrevented,
        stemAccepted,
        srsRecordedOnce,
        exportedOk: Boolean(exportedDownloadName && exportedParsed?.app === "rapid-word-retriever"),
        importedTitle,
        drillRendered3Slots,
        weakGraduated
      };
    })()`);

    assert(
      regressionE2E.wpm240Valid && regressionE2E.ms167Valid && regressionE2E.emptyBlurPreserved167,
      "E2E-SPEED-VALIDITY",
      "커스텀 속도 숫자 입력(240WPM, 167ms) HTML5 stepMismatch 0건 및 빈칸 포커스 해제 시 기존 속도 유지"
    );
    assert(
      regressionE2E.noShortcutHijack &&
        regressionE2E.statusWhileModalOpen === "idle" &&
        regressionE2E.modalClosedOnEsc,
      "E2E-SHORTCUT-SAFETY",
      "브라우저 기본 단축키(Ctrl+R/Ctrl+P) 비간섭 및 단축키 모달 열림 중 배경 재생 차단 확인"
    );
    assert(
      regressionE2E.updatedChip2.includes("바뀐둘째") &&
        regressionE2E.estChanged &&
        regressionE2E.emptyStats === "0문장 · 0단어 · 0묶음" &&
        regressionE2E.hasEmptySlot,
      "E2E-EDITOR-PREVIEW-SYNC",
      "문장 중간 단어 수정 시 미리보기 즉시 갱신 · 인지 호흡 토글 시간 반영 · 입력 삭제 시 스테이지 초기화"
    );
    assert(
      regressionE2E.preStartMasked &&
        regressionE2E.imeEnterPrevented &&
        regressionE2E.stemAccepted &&
        regressionE2E.srsRecordedOnce,
      "E2E-CLOZE-IME-SRS",
      "빈칸 탭 시작 전 정답 마스킹 · 한글 IME 조합 중 Enter 오제출 방지 · 한국어 조사 어근 채점 · SRS 중복 승급 차단"
    );
    assert(
      regressionE2E.exportedOk &&
        regressionE2E.importedTitle === "임포트복원문장" &&
        regressionE2E.drillRendered3Slots &&
        regressionE2E.weakGraduated,
      "E2E-BACKUP-WEAKDRILL",
      "실제 브라우저 Blob JSON 다운로드 · FileReader 파일 가져오기 복원 · 3단어 취약 청크 원형 출제 및 3연속 졸업 검증"
    );

    // 5b) Targeted Regression E2E for 5 Hardening Areas:
    //     (1) #menu-chunk-1..3 & Alt+1..3 during Weak-Chunk Drill (isDrillDoc) & auto4 step_transition
    //     (2) #shortcuts-modal auto-pause during playing/step_transition & Tab/Shift+Tab focus trap
    //     (3) TTS speechSynthesis.cancel() across pause, restart, cloze_prompt, mode switch, modal, visibilitychange
    //     (4) UI Next/Prev/Preview-Chip Seek during inRevengePhase preserving revengeQueue
    //     (5) Full JSON backup import syncing stats + all settings to controller and DOM controls
    const deepHardeningE2E = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise(r => setTimeout(r, ms));
      const { store, controller } = window.__NeuroRetrieverApp;

      // (1A) Weak-Chunk Drill in cloze_prompt on 2nd item (startWordIndex === 3): #menu-chunk-2 & Alt+1 preserve cloze_prompt & anchorWordIndex!
      store.registerWeakChunk("넷째 다섯째 여섯째", { chunkSize: 3, pinned: true });
      store.registerWeakChunk("첫째 둘째 셋째", { chunkSize: 3, pinned: true }); // unshifted to index 0 -> ["첫째 둘째 셋째", "넷째 다섯째 여섯째"]
      document.getElementById("btn-drill-weak").click();
      const ansInput = document.getElementById("cloze-answer-input");
      ansInput.value = controller.getSnapshot().currentChunk.text;
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(620); // Advances to 2nd drill chunk ("넷째 다섯째 여섯째", startWordIndex === 3)

      document.getElementById("menu-chunk-2").click();
      const snapDrillMenu2 = controller.getSnapshot();
      const drillMenu2Preserved =
        snapDrillMenu2.status === "cloze_prompt" &&
        snapDrillMenu2.isCurrentChunkMasked === true &&
        snapDrillMenu2.currentChunk.startWordIndex === 3 &&
        snapDrillMenu2.currentChunk.text === "넷째 다섯째";

      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "1", code: "Digit1", altKey: true, bubbles: true, cancelable: true })
      );
      const snapDrillAlt1 = controller.getSnapshot();
      const drillAlt1Preserved =
        snapDrillAlt1.status === "cloze_prompt" &&
        snapDrillAlt1.isCurrentChunkMasked === true &&
        snapDrillAlt1.currentChunk.startWordIndex === 3 &&
        snapDrillAlt1.currentChunk.text === "넷째";

      // Clean up temporary pinned weak chunks
      for (const w of [...store.getState().weakChunks]) {
        store.removeWeakChunk(w.id);
      }

      // (1B) auto4 step_transition with unsynced textarea edit: #menu-chunk-2 & Alt+3 must NOT wipe auto4 state!
      const ta = document.getElementById("sentence-input");
      ta.value = "빠른 인출";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-2").click();
      const msInput = document.getElementById("speed-ms-input");
      msInput.value = "45";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("btn-quick-auto4").click();
      ta.value = "빠른 인출 수정중이지만미적용"; // Unsynced editor text while playing/transitioning

      let caughtStepTransition = false;
      for (let i = 0; i < 30; i++) {
        if (controller.getSnapshot().status === "step_transition") {
          caughtStepTransition = true;
          break;
        }
        await sleepDom(25);
      }
      document.getElementById("menu-chunk-1").click();
      const afterTransitionClick = controller.getSnapshot();
      const auto4PreservedOnMenuClick =
        caughtStepTransition &&
        afterTransitionClick.mode === "auto4" &&
        afterTransitionClick.auto4Step &&
        afterTransitionClick.auto4Step.step === 2;
      controller.pause();

      // (2A) Opening #shortcuts-modal while status === "playing" pauses background playback
      document.getElementById("mode-tab-rsvp").click();
      ta.value = "하나 둘 셋 넷 다섯 여섯";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      msInput.value = "300";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("btn-play-pause").click();
      const wasPlayingBeforeModal = controller.getSnapshot().status === "playing";
      document.getElementById("btn-shortcuts-open").click();
      const pausedOnModalOpen = controller.getSnapshot().status === "paused";
      const modalFocusedClose = document.activeElement === document.getElementById("btn-shortcuts-close");
      const appShellInertWhileOpen = Boolean(document.querySelector(".app-shell").inert);

      return {
        drillMenu2Preserved,
        drillAlt1Preserved,
        auto4PreservedOnMenuClick,
        wasPlayingBeforeModal,
        pausedOnModalOpen,
        modalFocusedClose,
        appShellInertWhileOpen
      };
    })()`);

    // Dispatch real browser Tab & Shift+Tab key events via CDP while #shortcuts-modal is open!
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9
    });
    const activeAfterTab = await cdp.eval(`document.activeElement && document.activeElement.id`);

    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      modifiers: 8, // Shift
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9
    });
    await cdp.send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      modifiers: 8,
      windowsVirtualKeyCode: 9,
      nativeVirtualKeyCode: 9
    });
    const activeAfterShiftTab = await cdp.eval(`document.activeElement && document.activeElement.id`);

    const modalStepTransitionAndClose = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise(r => setTimeout(r, ms));
      const { controller } = window.__NeuroRetrieverApp;
      document.getElementById("btn-shortcuts-close").click();
      const restoredFocusToOpenBtn = document.activeElement === document.getElementById("btn-shortcuts-open");
      const appShellUninertOnClose = !document.querySelector(".app-shell").inert;

      // Also verify opening modal during auto4 step_transition pauses step_transition
      const ta = document.getElementById("sentence-input");
      ta.value = "짧은 문장";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-2").click();
      const msInput = document.getElementById("speed-ms-input");
      msInput.value = "45";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("btn-quick-auto4").click();
      for (let i = 0; i < 30; i++) {
        if (controller.getSnapshot().status === "step_transition") break;
        await sleepDom(25);
      }
      document.getElementById("btn-shortcuts-open").click();
      const pausedFromTransition = controller.getSnapshot().status === "paused";
      document.getElementById("btn-shortcuts-close").click();

      return { restoredFocusToOpenBtn, appShellUninertOnClose, pausedFromTransition };
    })()`);

    assert(
      deepHardeningE2E.drillMenu2Preserved &&
        deepHardeningE2E.drillAlt1Preserved &&
        deepHardeningE2E.auto4PreservedOnMenuClick,
      "E2E-CHUNK-HOTSWAP-DRILL-AUTO4",
      "취약 청크 드릴(cloze_prompt) 및 4단계 자동 안착(step_transition) 중 1·2·3 메뉴/Alt+1..3 전환 시 위치·상태 완벽 보존",
      JSON.stringify(deepHardeningE2E)
    );

    assert(
      deepHardeningE2E.wasPlayingBeforeModal &&
        deepHardeningE2E.pausedOnModalOpen &&
        deepHardeningE2E.modalFocusedClose &&
        deepHardeningE2E.appShellInertWhileOpen &&
        activeAfterTab === "btn-shortcuts-close" &&
        activeAfterShiftTab === "btn-shortcuts-close" &&
        modalStepTransitionAndClose.restoredFocusToOpenBtn &&
        modalStepTransitionAndClose.appShellUninertOnClose &&
        modalStepTransitionAndClose.pausedFromTransition,
      "E2E-MODAL-PAUSE-FOCUSTRAP",
      "단축키 모달 열림 시 재생/단계전환 자동 일시정지 및 실제 브라우저 Tab/Shift+Tab 포커스 트랩 검증"
    );

    // (3), (4), (5): TTS cancel lifecycle, Revenge UI navigation preservation, and Backup settings+stats full sync
    const ttsRevengeBackupE2E = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise(r => setTimeout(r, ms));
      const { controller, store } = window.__NeuroRetrieverApp;

      // (3) Mock/spy speechSynthesis to deterministically count cancel() across all 6 transitions
      let cancelCount = 0;
      let speakCount = 0;
      const synthMock = {
        cancel() { cancelCount += 1; },
        speak() { speakCount += 1; }
      };
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        get: () => synthMock
      });
      if (typeof window.SpeechSynthesisUtterance !== "function") {
        window.SpeechSynthesisUtterance = function (txt) { this.text = txt; };
      }

      const ta = document.getElementById("sentence-input");
      ta.value = "첫째 둘째 셋째 넷째";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-1").click();
      document.getElementById("mode-tab-rsvp").click();
      const msInput = document.getElementById("speed-ms-input");
      msInput.value = "260";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));

      // Turn TTS ON
      const ttsBtn = document.getElementById("btn-tts-toggle");
      if (ttsBtn.getAttribute("aria-pressed") !== "true") {
        ttsBtn.click();
      }

      // Start RSVP -> speaks chunk 0, then pause -> must cancel!
      document.getElementById("btn-play-pause").click();
      const spokeOnPlay = speakCount >= 1;
      const cBeforePause = cancelCount;
      document.getElementById("btn-play-pause").click(); // Pause
      const cancelledOnPause = cancelCount > cBeforePause;

      // Restart -> must cancel!
      const cBeforeRestart = cancelCount;
      document.getElementById("btn-restart").click();
      const cancelledOnRestart = cancelCount > cBeforeRestart;

      // Switch mode -> must cancel!
      const cBeforeMode = cancelCount;
      document.getElementById("mode-tab-cloze").click();
      const cancelledOnModeSwitch = cancelCount > cBeforeMode;

      // Entering cloze_prompt -> must cancel!
      document.querySelector('[data-cloze-density="1"]').click();
      const cBeforeClozePrompt = cancelCount;
      document.getElementById("btn-play-pause").click();
      const cancelledOnClozePrompt =
        controller.getSnapshot().status === "cloze_prompt" && cancelCount > cBeforeClozePrompt;

      // Opening shortcuts modal -> must cancel!
      const cBeforeModal = cancelCount;
      document.getElementById("btn-shortcuts-open").click();
      const cancelledOnModal = cancelCount > cBeforeModal;
      document.getElementById("btn-shortcuts-close").click();

      // Hiding document (visibilitychange) -> must cancel!
      const cBeforeHide = cancelCount;
      Object.defineProperty(document, "hidden", { value: true, configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
      const cancelledOnHide = cancelCount > cBeforeHide;
      Object.defineProperty(document, "hidden", { value: false, configurable: true });

      // Turn TTS back off
      ttsBtn.click();

      // (4) UI Revenge navigation (#btn-next, #btn-prev, preview chip seekToChunk) preserves revengeQueue
      ta.value = "가나 다라 마바";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-1").click();
      document.getElementById("mode-tab-cloze").click();
      document.querySelector('[data-cloze-density="1"]').click();
      document.getElementById("btn-play-pause").click();

      const ansInput = document.getElementById("cloze-answer-input");
      // Miss "가나", miss "다라", pass "마바" -> enters inRevengePhase with 2 items
      ansInput.value = "오답1";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      document.getElementById("btn-cloze-continue").click();

      ansInput.value = "오답2";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      document.getElementById("btn-cloze-continue").click();

      ansInput.value = "마바";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(620);

      const inRevBeforeNav = controller.getSnapshot().inRevengePhase && controller.getSnapshot().revengeRemaining === 2;
      document.getElementById("btn-next").click();
      const afterUiNext = controller.getSnapshot();
      document.getElementById("btn-prev").click();
      const afterUiPrev = controller.getSnapshot();
      // Click last preview chip (index 2: "마바") -> seeks to main chunk 2 while keeping revengeRemaining === 2!
      document.querySelectorAll(".preview-chunk-chip")[2].click();
      const afterChipSeek = controller.getSnapshot();

      // (5) Import full backup with stats + custom settings via #input-import-json and verify controller + DOM sync
      const fullBackupPayload = JSON.stringify({
        app: "rapid-word-retriever",
        version: 1,
        data: {
          settings: {
            chunkSize: 3,
            msPerWord: 180,
            speedScalingMode: "fixed",
            cognitivePause: false,
            respectSentenceBoundaries: false,
            cueStyle: "firstChar",
            cueRatio: 0.55,
            clozeDensity: 0.65,
            orpEnabled: false,
            theme: "light",
            soundEnabled: true,
            ttsEnabled: false
          },
          passages: [
            { id: "p_sync", title: "설정복원검증문장", text: "백업 복원 설정 동기화 완벽 테스트", stage: 3, reviewCount: 3 }
          ],
          weakChunks: [],
          stats: {
            totalSessions: 9,
            totalWordsRetrieved: 540,
            totalActiveRecalls: 20,
            correctActiveRecalls: 19,
            fastestLatencyMs: 342,
            avgLatencyMs: 490
          }
        }
      });
      const fileInput = document.getElementById("input-import-json");
      const dt = new DataTransfer();
      dt.items.add(new File([fullBackupPayload], "full-sync.json", { type: "application/json" }));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
      await sleepDom(120);

      const syncedSnap = controller.getSnapshot();
      const backupUiSynced =
        document.documentElement.getAttribute("data-theme") === "light" &&
        syncedSnap.config.chunkSize === 3 &&
        document.getElementById("menu-chunk-3").classList.contains("active") &&
        syncedSnap.config.msPerWord === 180 &&
        document.getElementById("speed-ms-input").value === "180" &&
        document.getElementById("speed-wpm-input").value === "333" &&
        syncedSnap.config.speedScalingMode === "fixed" &&
        document.querySelector('input[name="speed-scaling"][value="fixed"]').checked === true &&
        syncedSnap.config.cognitivePause === false &&
        document.getElementById("chk-cognitive-pause").checked === false &&
        syncedSnap.config.respectSentenceBoundaries === false &&
        document.getElementById("chk-sentence-boundary").checked === false &&
        syncedSnap.config.cueStyle === "firstChar" &&
        document.querySelector('[data-cue-style="firstChar"]').classList.contains("active") &&
        Math.abs(syncedSnap.config.clozeDensity - 0.65) < 0.01 &&
        document.querySelector('[data-cloze-density="0.65"]').classList.contains("active") &&
        document.getElementById("chk-orp-guide").checked === false &&
        document.getElementById("stage-arena").getAttribute("data-orp") === "off" &&
        document.getElementById("btn-sound-toggle").getAttribute("aria-pressed") === "true" &&
        document.getElementById("kpi-fastest-ms").textContent.trim() === "342ms" &&
        store.getState().stats.totalSessions === 9;

      // Restore dark theme before Section 6 theme-toggle mobile contrast audit
      document.getElementById("btn-theme-toggle").click();

      return {
        ttsAllCancelled:
          spokeOnPlay &&
          cancelledOnPause &&
          cancelledOnRestart &&
          cancelledOnModeSwitch &&
          cancelledOnClozePrompt &&
          cancelledOnModal &&
          cancelledOnHide,
        revengeUiPreserved:
          inRevBeforeNav &&
          afterUiNext.inRevengePhase &&
          afterUiNext.revengeRemaining === 2 &&
          afterUiNext.currentChunk.text === "다라" &&
          afterUiPrev.inRevengePhase &&
          afterUiPrev.revengeRemaining === 2 &&
          afterUiPrev.currentChunk.text === "가나" &&
          !afterChipSeek.inRevengePhase &&
          afterChipSeek.revengeRemaining === 2,
        backupUiSynced
      };
    })()`);

    assert(
      ttsRevengeBackupE2E.ttsAllCancelled,
      "E2E-TTS-CANCEL-LIFECYCLE",
      "TTS 활성화 시 일시정지·재시작·빈칸진입·모드전환·모달열림·탭숨김(visibilitychange) 전 경로 speechSynthesis 즉시 취소 검증"
    );
    assert(
      ttsRevengeBackupE2E.revengeUiPreserved,
      "E2E-REVENGE-UI-NAV",
      "브라우저 리벤지 단계에서 다음/이전 버튼 및 미리보기 칩 탐색 시 오답 리벤지 큐 유실 0건 검증"
    );
    assert(
      ttsRevengeBackupE2E.backupUiSynced,
      "E2E-BACKUP-SETTINGS-STATS-SYNC",
      "JSON 백업 가져오기 시 최고 반응속도(342ms)·세션 통계 및 테마·3단어·180ms·고정배분·토글 UI/컨트롤러 완전 동기화 검증"
    );

    // 5c) Deep Reviewer Hardening E2E:
    //     - Vault passage load -> seek/pause -> #btn-play-pause resume preserves currentIndex
    //     - Weak-Chunk Drill #btn-restart preserves isDrillDoc/3-word grouping & #menu-chunk-1 keeps 100% Cloze targets
    //     - Opening #shortcuts-modal during 550ms cloze_feedback auto-advance blocks background playback/TTS
    //     - seekToChunk during 550ms inRevengePhase feedback window + 3-word collapse UI counter "리벤지 1 / 1"
    //     - Consecutive completed sessions via #btn-complete-nextmode record SRS reviews every session
    const reviewerHardeningE2E = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise((r) => setTimeout(r, ms));
      const { store, controller } = window.__NeuroRetrieverApp;

      // A) Vault load -> seek to chunk 2 -> click #btn-play-pause ("▶ 이어서 인출") must resume from chunk 2!
      const ta = document.getElementById("sentence-input");
      document.getElementById("menu-chunk-1").click();
      document.getElementById("chk-sentence-boundary").checked = true;
      document.getElementById("chk-sentence-boundary").dispatchEvent(new Event("change", { bubbles: true }));
      ta.value = "보관함 첫째 둘째 셋째 넷째 다섯째";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("passage-title-input").value = "보관함이어서인출검증";
      document.getElementById("btn-save-passage").click();
      document.querySelector("#starter-presets-row .chip-btn").click(); // Switch editor away first
      const loadRsvpBtn = document.querySelector("#saved-passages-list .passage-actions button");
      loadRsvpBtn.click();
      controller.pause();
      controller.seekToChunk(2);
      document.getElementById("btn-play-pause").click();
      const resumedVaultAt2 = controller.getSnapshot().currentIndex === 2 && controller.getSnapshot().status === "playing";
      controller.pause();

      // B) Weak-Chunk Drill #btn-restart preserves 3-word drill & #menu-chunk-1 keeps 100% (6/6) cloze targets!
      document.getElementById("menu-chunk-1").click();
      document.querySelector('[data-cloze-density="0.4"]').click();
      store.registerWeakChunk("넷째 다섯째 여섯째", { chunkSize: 3, pinned: true });
      store.registerWeakChunk("첫째 둘째 셋째", { chunkSize: 3, pinned: true });
      document.getElementById("btn-drill-weak").click();
      document.getElementById("btn-restart").click();
      const snapRestartDrill = controller.getSnapshot();
      const drillRestartIntact =
        snapRestartDrill.isDrillDoc === true &&
        snapRestartDrill.totalChunks === 2 &&
        snapRestartDrill.clozeTargetIndices.length === 2;

      document.getElementById("btn-drill-weak").click();
      document.getElementById("menu-chunk-1").click();
      const snapDrill1Word = controller.getSnapshot();
      const drill1WordAllTargets =
        snapDrill1Word.isDrillDoc === true &&
        snapDrill1Word.totalChunks === 6 &&
        snapDrill1Word.clozeTargetIndices.length === 6;
      for (const w of [...store.getState().weakChunks]) {
        store.removeWeakChunk(w.id);
      }

      // C) Opening #shortcuts-modal during 550ms cloze_feedback auto-advance window blocks background play & TTS
      let spokenBehindOpenModal = 0;
      Object.defineProperty(window, "speechSynthesis", {
        configurable: true,
        get: () => ({
          cancel() {},
          speak() {
            if (!document.getElementById("shortcuts-modal").classList.contains("hidden")) {
              spokenBehindOpenModal += 1;
            }
          }
        })
      });
      const ttsBtn = document.getElementById("btn-tts-toggle");
      if (ttsBtn.getAttribute("aria-pressed") !== "true") ttsBtn.click();

      ta.value = "짧은 빈칸정답단어수길게 이어지는맥락 하나더맥락";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-1").click();
      document.getElementById("mode-tab-cloze").click();
      document.querySelector('[data-cloze-density="0.4"]').click();
      const msInput = document.getElementById("speed-ms-input");
      msInput.value = "250";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("btn-play-pause").click();
      for (let i = 0; i < 20; i++) {
        if (controller.getSnapshot().status === "cloze_prompt") break;
        await sleepDom(60);
      }
      const ansInput = document.getElementById("cloze-answer-input");
      ansInput.value = controller.getSnapshot().currentChunk.text;
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(90);
      document.getElementById("btn-shortcuts-open").click();
      await sleepDom(560);
      const modalBlockedAutoAdvance =
        controller.getSnapshot().status === "cloze_feedback" &&
        spokenBehindOpenModal === 0 &&
        !document.getElementById("btn-cloze-continue").classList.contains("hidden");
      document.getElementById("btn-shortcuts-close").click();
      ttsBtn.click();

      // D) seekToChunk during 550ms inRevengePhase feedback window + 3-word collapse UI counter "리벤지 1 / 1"
      ta.value = "하나 둘 셋";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-1").click();
      document.getElementById("mode-tab-cloze").click();
      document.querySelector('[data-cloze-density="1"]').click();
      document.getElementById("btn-play-pause").click();
      ansInput.value = "오답"; // Miss "하나"
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      document.getElementById("btn-cloze-continue").click();
      ansInput.value = "오답"; // Miss "둘"
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      document.getElementById("btn-cloze-continue").click();
      ansInput.value = "오답"; // Miss "셋"
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      document.getElementById("btn-cloze-continue").click();
      // Now in inRevengePhase with ["하나", "둘", "셋"]. Solve "하나" and seekToChunk(2) inside 550ms window!
      ansInput.value = "하나";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(90);
      document.querySelectorAll(".preview-chunk-chip")[2].click(); // Seek to "셋" during 550ms window!
      await sleepDom(560); // Old 550ms timer must no-op; still on "셋" with ["둘", "셋"] in revengeQueue!
      ansInput.value = "셋";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(620); // Re-enters revenge with ["둘", "셋"]!
      document.getElementById("menu-chunk-3").click(); // Collapses ["둘", "셋"] into 1 3-word chunk "하나 둘 셋"
      const revengeCollapseCounterOk =
        controller.getSnapshot().inRevengePhase === true &&
        controller.getSnapshot().revengeRemaining === 1 &&
        document.getElementById("stage-chunk-counter").textContent.trim() === "리벤지 1 / 1";

      // E) Consecutive completed sessions via #btn-complete-nextmode record SRS reviews on BOTH sessions
      ta.value = "연속모드검증";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-1").click();
      document.getElementById("passage-title-input").value = "연속세션SRS검증";
      document.getElementById("btn-save-passage").click();
      msInput.value = "40";
      msInput.dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("mode-tab-cloze").click();
      document.getElementById("btn-play-pause").click();
      ansInput.value = "연속모드검증";
      document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      await sleepDom(620);
      const rev1 = store.getState().passages.find((p) => p.title === "연속세션SRS검증")?.reviewCount || 0;
      document.getElementById("btn-complete-nextmode").click(); // Runs full auto4 session
      for (let i = 0; i < 60; i++) {
        const st = controller.getSnapshot().status;
        if (st === "completed") break;
        if (st === "cloze_prompt") {
          ansInput.value = "연속모드검증";
          document.getElementById("cloze-form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        }
        await sleepDom(80);
      }
      const rev2 = store.getState().passages.find((p) => p.title === "연속세션SRS검증")?.reviewCount || 0;

      return {
        resumedVaultAt2,
        drillRestartIntact,
        drill1WordAllTargets,
        modalBlockedAutoAdvance,
        revengeCollapseCounterOk,
        consecutiveSrsOk: rev1 === 1 && rev2 === 2
      };
    })()`);

    assert(
      reviewerHardeningE2E.resumedVaultAt2 &&
        reviewerHardeningE2E.drillRestartIntact &&
        reviewerHardeningE2E.drill1WordAllTargets,
      "E2E-VAULT-RESUME-DRILL-TARGETS",
      "보관함 문장 일시정지 후 이어서 인출 위치 보존 · 취약 드릴 재시작 보존 및 1단어 전환 시 100%(6/6) 빈칸 출제 검증",
      JSON.stringify(reviewerHardeningE2E)
    );

    assert(
      reviewerHardeningE2E.modalBlockedAutoAdvance &&
        reviewerHardeningE2E.revengeCollapseCounterOk &&
        reviewerHardeningE2E.consecutiveSrsOk,
      "E2E-MODAL-FEEDBACK-TIMER-SRS",
      "550ms 피드백 타이머 중 모달 열림 배경재생/TTS 차단 · 리벤지 3단어 병합(리벤지 1 / 1) · 연속 세션 SRS 승급 검증",
      JSON.stringify(reviewerHardeningE2E)
    );

    // 6) XSS Injection Defense + Long Unbroken Token + Dark/Light Theme + 360x640 Mobile Zero-Overflow
    await cdp.eval(`(() => {
      const xssAndLong = '<img src=x onerror="window.__xss=1"> <script>window.__xss=2</script> ' + '초장문단어오버플로우방지테스트'.repeat(5);
      const input = document.getElementById("sentence-input");
      input.value = xssAndLong;
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("menu-chunk-3").click();
    })()`);
    await sleep(150);

    const xssSafe = await cdp.eval(`window.__xss === undefined`);
    assert(xssSafe, "E2E-XSS-SAFE", "HTML/스크립트 태그 문장 입력 시 XSS 실행 0건 (안전한 리터럴 텍스트 렌더링)");

    // Resize to 360x640 mobile in both Dark and Light themes + WCAG 2.1 Contrast Audit
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 640,
      deviceScaleFactor: 2,
      mobile: true
    });
    await sleep(200);

    const mobileAndContrastAudit = await cdp.eval(`(() => {
      function parseRgb(str) {
        const m = str && str.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
        return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
      }
      function relLum([r, g, b]) {
        const f = (c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      }
      function contrast(el, bgEl) {
        const fg = parseRgb(getComputedStyle(el).color);
        const bg = parseRgb(getComputedStyle(bgEl || el).backgroundColor);
        const l1 = relLum(fg);
        const l2 = relLum(bg);
        return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
      }

      const slot = document.querySelector(".word-slot");
      const wordText = document.querySelector(".word-slot .word-text");
      const activeSeg = document.querySelector(".seg-btn.active");
      const primaryBtn = document.getElementById("btn-play-pause");

      const darkOverflow = document.documentElement.scrollWidth > window.innerWidth;
      const darkWordContrast = contrast(wordText, slot);
      const darkBtnContrast = contrast(primaryBtn, primaryBtn);
      const darkSegContrast = contrast(activeSeg, activeSeg);

      document.getElementById("btn-theme-toggle").click();
      const themeAfterClick = document.documentElement.getAttribute("data-theme");
      const lightOverflow = document.documentElement.scrollWidth > window.innerWidth;
      const lightWordContrast = contrast(wordText, slot);
      const lightBtnContrast = contrast(primaryBtn, primaryBtn);

      return {
        darkOverflow,
        lightOverflow,
        themeAfterClick,
        scrollW: document.documentElement.scrollWidth,
        innerW: window.innerWidth,
        minWordContrast: Math.min(darkWordContrast, lightWordContrast),
        minBtnContrast: Math.min(darkBtnContrast, lightBtnContrast, darkSegContrast)
      };
    })()`);

    assert(
      !mobileAndContrastAudit.darkOverflow &&
        !mobileAndContrastAudit.lightOverflow &&
        mobileAndContrastAudit.themeAfterClick === "light",
      "E2E-MOBILE-360",
      `모바일(360×640) 다크/라이트 양 테마 및 초장문 단어에서 가로 스크롤 넘침 0건 (${mobileAndContrastAudit.scrollW}px <= ${mobileAndContrastAudit.innerW}px)`
    );

    assert(
      mobileAndContrastAudit.minWordContrast >= 12.0 &&
        mobileAndContrastAudit.minBtnContrast >= 4.8,
      "E2E-WCAG-CONTRAST",
      `다크/라이트 양 테마 WCAG 명도 대비 통과 (단어 슬롯 ${mobileAndContrastAudit.minWordContrast.toFixed(1)}:1 AAA, 버튼 ${mobileAndContrastAudit.minBtnContrast.toFixed(1)}:1 AA+)`
    );

    // 7) Frutiger Aero Glass Surface & Low-Cognitive-Load Focus Architecture Verification
    const aeroAndFocusAudit = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise((r) => setTimeout(r, ms));
      const { controller } = window.__NeuroRetrieverApp;

      const atmo = document.querySelector(".aero-atmosphere");
      const header = document.querySelector(".app-header");
      const stageCard = document.querySelector(".retrieval-stage-card");
      const playBtn = document.getElementById("btn-play-pause");
      const auto4Btn = document.getElementById("btn-quick-auto4");
      const orbSvg = document.querySelector(".brand-orb-svg");
      const shell = document.querySelector(".app-shell");
      const focusBtn = document.getElementById("btn-focus-toggle");
      const workspaceGrid = document.querySelector(".workspace-grid");
      const ta = document.getElementById("sentence-input");

      const atmoNonBlocking = Boolean(atmo && getComputedStyle(atmo).pointerEvents === "none");
      const headerBlur =
        getComputedStyle(header).backdropFilter || getComputedStyle(header).webkitBackdropFilter || "";
      const stageBlur =
        getComputedStyle(stageCard).backdropFilter || getComputedStyle(stageCard).webkitBackdropFilter || "";
      const hasAeroGelGradients =
        getComputedStyle(playBtn).backgroundImage.includes("linear-gradient") &&
        getComputedStyle(auto4Btn).backgroundImage.includes("linear-gradient");
      const orbRect = orbSvg ? orbSvg.getBoundingClientRect() : { width: 0, height: 0 };

      // Reset to clean 3-word sentence in RSVP mode to test automatic peripheral calm
      ta.value = "푸루티거 에어로 저인지부하 단어 인출 스테이지";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("mode-tab-rsvp").click();
      const calmIdle = shell.getAttribute("data-retrieval-active") === "false";

      document.getElementById("btn-play-pause").click();
      const calmWhilePlaying = shell.getAttribute("data-retrieval-active") === "true";
      document.getElementById("btn-play-pause").click(); // Pause
      const calmAfterPause = shell.getAttribute("data-retrieval-active") === "false";

      // Browser Ctrl+F must NOT be hijacked, and typing 'f' inside textarea must NOT toggle Zen Focus
      const ctrlF = new KeyboardEvent("keydown", {
        key: "f",
        code: "KeyF",
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      });
      document.dispatchEvent(ctrlF);
      const ctrlFNotHijacked = !ctrlF.defaultPrevented && shell.getAttribute("data-zen-focus") === "false";

      ta.focus();
      const keyFInInput = new KeyboardEvent("keydown", {
        key: "f",
        code: "KeyF",
        bubbles: true,
        cancelable: true
      });
      ta.dispatchEvent(keyFInInput);
      const inputFIgnored = shell.getAttribute("data-zen-focus") === "false";
      ta.blur();

      // Toggle Zen Focus ON via button, check 360px zero-overflow & workspace hidden, then toggle OFF via 'F' shortcut
      focusBtn.click();
      await sleepDom(40);
      const zenOnOk =
        shell.getAttribute("data-zen-focus") === "true" &&
        focusBtn.getAttribute("aria-pressed") === "true" &&
        getComputedStyle(workspaceGrid).display === "none" &&
        document.documentElement.scrollWidth <= (window.visualViewport ? window.visualViewport.width : window.innerWidth);

      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "f", code: "KeyF", bubbles: true, cancelable: true })
      );
      await sleepDom(40);
      const zenOffViaShortcut =
        shell.getAttribute("data-zen-focus") === "false" &&
        focusBtn.getAttribute("aria-pressed") === "false" &&
        getComputedStyle(workspaceGrid).display !== "none";

      return {
        atmoNonBlocking,
        hasGlassBlur: headerBlur.includes("blur") && stageBlur.includes("blur"),
        hasAeroGelGradients,
        orbRendered: orbRect.width >= 24 && orbRect.height >= 24,
        calmLifecycleOk: calmIdle && calmWhilePlaying && calmAfterPause,
        ctrlFNotHijacked,
        inputFIgnored,
        zenOnOk,
        zenOffViaShortcut
      };
    })()`);

    assert(
      aeroAndFocusAudit.atmoNonBlocking &&
        aeroAndFocusAudit.hasGlassBlur &&
        aeroAndFocusAudit.hasAeroGelGradients &&
        aeroAndFocusAudit.orbRendered,
      "E2E-AERO-GLASS-SURFACE",
      "푸루티거 에어로 반투명 프로스티드 글래스(backdrop-filter)·광택 젤 그라디언트·아쿠아 오브 SVG·배경 비간섭 검증",
      JSON.stringify(aeroAndFocusAudit)
    );

    assert(
      aeroAndFocusAudit.calmLifecycleOk &&
        aeroAndFocusAudit.ctrlFNotHijacked &&
        aeroAndFocusAudit.inputFIgnored &&
        aeroAndFocusAudit.zenOnOk &&
        aeroAndFocusAudit.zenOffViaShortcut,
      "E2E-COGNITIVE-CALM-AND-ZEN-FOCUS",
      "인출 중 주변 패널 자동 감광(인지비용 절감) · 집중 시야(버튼/F키) 전환 · Ctrl+F 및 입력창 단축키 비간섭 검증",
      JSON.stringify(aeroAndFocusAudit)
    );

    // 8) Deep Review Hardening:
    //    - Full Gradient-Stop WCAG AA Contrast (>= 4.5:1 across EVERY stop of Sapphire & Emerald Gel buttons)
    //    - Strict 320px & 360px non-inflated Zen Focus zero-overflow + Empty-Stage Zen Recovery Dock/Unfold
    //    - Windows Forced Colors (@media (forced-colors: active)) state visibility + 0px Eye-Fixation Stability
    await sleep(220);
    const gradientStopContrast = await cdp.eval(`(() => {
      function relLum([r, g, b]) {
        const f = (c) => {
          const s = c / 255;
          return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
        };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      }
      function minGradientContrast(el) {
        const cs = getComputedStyle(el);
        const fgMatch = cs.color.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/);
        const fgLum = relLum(fgMatch ? [Number(fgMatch[1]), Number(fgMatch[2]), Number(fgMatch[3])] : [255, 255, 255]);
        const stops = [...cs.backgroundImage.matchAll(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)/g)].map((m) => [
          Number(m[1]),
          Number(m[2]),
          Number(m[3])
        ]);
        if (stops.length === 0) return 0;
        let minCr = Infinity;
        for (const rgb of stops) {
          const l2 = relLum(rgb);
          const cr = (Math.max(fgLum, l2) + 0.05) / (Math.min(fgLum, l2) + 0.05);
          if (cr < minCr) minCr = cr;
        }
        return minCr;
      }
      const minPrimary = minGradientContrast(document.getElementById("btn-play-pause"));
      const minAccent = minGradientContrast(document.getElementById("btn-quick-auto4"));
      const minActiveTab = minGradientContrast(document.querySelector(".mode-tab.active"));
      return { minPrimary, minAccent, minActiveTab, minAll: Math.min(minPrimary, minAccent, minActiveTab) };
    })()`);

    assert(
      gradientStopContrast.minAll >= 4.5,
      "E2E-GEL-GRADIENT-STOP-CONTRAST",
      `푸루티거 에어로 사파이어·에메랄드 광택 젤 전 구간(0%~100% 스톱) WCAG AA 명도 대비 통과 (최소 ${gradientStopContrast.minAll.toFixed(2)}:1 >= 4.5:1)`,
      JSON.stringify(gradientStopContrast)
    );

    // Test strict 320px and 360px non-inflated viewport (mobile: false) with Zen Focus ON + Empty Stage Recovery
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 320,
      height: 760,
      deviceScaleFactor: 2,
      mobile: false
    });
    await sleep(120);
    const zen320AndRecovery = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise((r) => setTimeout(r, ms));
      const shell = document.querySelector(".app-shell");
      const focusBtn = document.getElementById("btn-focus-toggle");
      const dock = document.getElementById("zen-restore-dock");

      focusBtn.click(); // Turn Zen Focus ON at 320px
      await sleepDom(40);
      const scrollW320 = document.documentElement.scrollWidth;
      const innerW320 = window.innerWidth;
      const dockVisibleInZen = getComputedStyle(dock).display !== "none";
      const speedCols320 = getComputedStyle(document.querySelector(".speed-controls-grid")).gridTemplateColumns.trim().split(/\\s+/).length;

      // Clear input, return to Zen Focus, and press Play -> must auto-unfold Zen Focus & focus #sentence-input!
      document.getElementById("btn-zen-unfold").click();
      await sleepDom(30);
      const unfoldedViaDock = shell.getAttribute("data-zen-focus") === "false";

      document.getElementById("btn-clear-input").click();
      focusBtn.click(); // Zen Focus ON while empty
      await sleepDom(30);
      const emptyPromptMentionsUnfold = (document.querySelector(".empty-slot")?.textContent || "").includes("F");
      document.getElementById("btn-play-pause").click(); // Attempt play while empty in Zen Focus
      await sleepDom(30);
      const autoUnfoldedOnEmptyPlay =
        shell.getAttribute("data-zen-focus") === "false" &&
        document.activeElement === document.getElementById("sentence-input") &&
        !document.getElementById("input-validation-msg").classList.contains("hidden");

      return {
        noOverflow320: scrollW320 <= innerW320 && speedCols320 === 1,
        scrollW320,
        innerW320,
        dockVisibleInZen,
        unfoldedViaDock,
        emptyPromptMentionsUnfold,
        autoUnfoldedOnEmptyPlay
      };
    })()`);

    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 360,
      height: 780,
      deviceScaleFactor: 2,
      mobile: false
    });
    await sleep(100);
    const zen360StrictOk = await cdp.eval(`(() => {
      document.getElementById("btn-focus-toggle").click();
      const ok = document.documentElement.scrollWidth <= window.innerWidth;
      document.getElementById("btn-focus-toggle").click();
      return ok;
    })()`);

    assert(
      zen320AndRecovery.noOverflow320 &&
        zen360StrictOk &&
        zen320AndRecovery.dockVisibleInZen &&
        zen320AndRecovery.unfoldedViaDock &&
        zen320AndRecovery.emptyPromptMentionsUnfold &&
        zen320AndRecovery.autoUnfoldedOnEmptyPlay,
      "E2E-ZEN-320-360-OVERFLOW-AND-EMPTY-RECOVERY",
      `집중 시야 320px/360px 가로 넘침 0건(${zen320AndRecovery.scrollW320}px <= ${zen320AndRecovery.innerW320}px) · 하단 펼치기 독 · 빈 문장 재생 시 입력창 자동 복귀 검증`,
      JSON.stringify({ ...zen320AndRecovery, zen360StrictOk })
    );

    // Desktop Forced-Colors visibility + 0px Eye-Fixation stability & 1-word-only ORP reticle
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: 1280,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send("Emulation.setEmulatedMedia", {
      features: [{ name: "forced-colors", value: "active" }]
    });
    await sleep(120);
    const forcedColorsAndFixation = await cdp.eval(`(async () => {
      const sleepDom = (ms) => new Promise((r) => setTimeout(r, ms));
      const ta = document.getElementById("sentence-input");
      ta.value = "첫째 둘째 셋째 넷째";
      window.__NeuroRetrieverApp.applyEditorTextToController(true);
      document.getElementById("mode-tab-rsvp").click();
      document.getElementById("chk-orp-guide").checked = true;
      document.getElementById("chk-orp-guide").dispatchEvent(new Event("change", { bubbles: true }));
      document.getElementById("chk-loop-playback").checked = false;
      document.getElementById("chk-loop-playback").dispatchEvent(new Event("change", { bubbles: true }));
      await sleepDom(220);

      const segActiveBg = getComputedStyle(document.querySelector(".seg-btn.active")).backgroundColor;
      const segInactiveBg = getComputedStyle(document.querySelector(".seg-btn:not(.active)")).backgroundColor;
      const chkOnBg = getComputedStyle(document.getElementById("chk-orp-guide")).backgroundColor;
      const chkOffBg = getComputedStyle(document.getElementById("chk-loop-playback")).backgroundColor;
      const radioCheckedDot = getComputedStyle(
        document.querySelector('input[name="speed-scaling"]:checked'),
        "::after"
      ).backgroundColor;
      const atmoHiddenInForced = getComputedStyle(document.querySelector(".aero-atmosphere")).display === "none";

      return {
        segDistinct: segActiveBg !== segInactiveBg,
        chkDistinct: chkOnBg !== chkOffBg,
        radioDotVisible: Boolean(
          radioCheckedDot &&
            radioCheckedDot !== "transparent" &&
            !/^rgba\\([^)]*,\\s*0\\)$/.test(radioCheckedDot)
        ),
        atmoHiddenInForced
      };
    })()`);
    await cdp.send("Emulation.setEmulatedMedia", { features: [] });
    await sleep(100);

    const fixationAndReticle = await cdp.eval(`(() => {
      document.getElementById("menu-chunk-1").click();
      document.getElementById("mode-tab-rsvp").click();
      const topRsvp = document.querySelector(".word-slot").getBoundingClientRect().top;
      const reticle1Word = getComputedStyle(document.querySelector(".orp-reticle.top")).display !== "none";

      document.getElementById("mode-tab-cued").click();
      const topCued = document.querySelector(".word-slot").getBoundingClientRect().top;
      const reticleDuringCue = getComputedStyle(document.querySelector(".orp-reticle.top")).display === "none";

      document.getElementById("mode-tab-rsvp").click();
      document.getElementById("menu-chunk-2").click();
      const reticle2WordHidden = getComputedStyle(document.querySelector(".orp-reticle.top")).display === "none";

      return {
        verticalShiftPx: Math.abs(topCued - topRsvp),
        reticle1Word,
        reticleDuringCue,
        reticle2WordHidden
      };
    })()`);

    assert(
      forcedColorsAndFixation.segDistinct &&
        forcedColorsAndFixation.chkDistinct &&
        forcedColorsAndFixation.radioDotVisible &&
        forcedColorsAndFixation.atmoHiddenInForced &&
        fixationAndReticle.verticalShiftPx <= 1 &&
        fixationAndReticle.reticle1Word &&
        fixationAndReticle.reticleDuringCue &&
        fixationAndReticle.reticle2WordHidden,
      "E2E-FORCED-COLORS-AND-ZERO-FIXATION-JUMP",
      `고대비(forced-colors) 선택 상태 식별 · RSVP↔단서 전환 수직 흔들림 ${fixationAndReticle.verticalShiftPx.toFixed(1)}px · 다단어/단서 ORP 조준선 오표시 차단 검증`,
      JSON.stringify({ forcedColorsAndFixation, fixationAndReticle })
    );

    assert(
      cdp.pageErrors.length === 0 && cdp.consoleErrors.length === 0,
      "E2E-ZERO-ERRORS",
      "브라우저 런타임 예외 및 콘솔 에러 0건",
      [...cdp.pageErrors, ...cdp.consoleErrors].join("; ")
    );
  } finally {
    if (cdp) cdp.close();
    server.close();
    try {
      proc.kill();
    } catch (_) {}
    await sleep(200);
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true });
    } catch (_) {}
  }
}

/* ==========================================================================
   MAIN RUNNER
   ========================================================================== */
async function main() {
  console.log("🚀 빠른 단어 인출기 (NeuroRetriever) 전수 자동화 검증 시작...");
  await runSuite1Static();
  await runSuite2ChunkEngine();
  await runSuite3MemorySystem();
  await runSuite4PlaybackController();
  await runSuite5BrowserE2E();

  console.log("\n======================================================================");
  console.log(`📊 최종 검증 결과: 통과 ${passed}건 / 실패 ${failed}건`);
  console.log("======================================================================");

  if (failed > 0) {
    for (const f of failureLog) {
      console.error("  - " + f);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error("치명적 테스트 실행 오류:", err);
  process.exit(1);
});
