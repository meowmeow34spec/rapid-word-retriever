/**
 * ChunkEngine — Sentence Tokenizer, 1/2/3-Word Disjoint Chunker, ORP Focal Splitter,
 * and Korean Chosung / Multilingual Retrieval Cue Generator.
 *
 * Zero external dependencies. Works identically in browsers (file:// & https://) and Node.js.
 */
(function (root, factory) {
  if (typeof module !== "undefined" && module.exports) {
    module.exports = factory();
  } else {
    root.ChunkEngine = factory();
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const CHOSUNG_LIST = [
    "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ",
    "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"
  ];

  const ABBREVIATIONS = new Set([
    "mr.", "mrs.", "ms.", "dr.", "prof.", "sr.", "jr.", "vs.", "etc.",
    "e.g.", "i.e.", "fig.", "no.", "st.", "mt.", "inc.", "ltd.", "co.", "corp.",
    "p.", "pp.", "vol.", "ch.", "sec.", "al.", "cf.", "ed.", "est.", "approx.", "dept.", "univ.",
    "jan.", "feb.", "mar.", "apr.", "jun.", "jul.", "aug.", "sep.", "sept.", "oct.", "nov.", "dec.",
    "u.s.", "u.s.a.", "u.k.", "ph.d.", "m.d.", "b.a.", "m.a."
  ]);

  const COMMON_SENT_STARTERS = new Set([
    "the", "a", "an", "this", "that", "these", "those", "it", "he", "she", "we", "they", "you", "i",
    "in", "on", "at", "by", "for", "with", "from", "to", "if", "when", "while", "after", "before",
    "however", "therefore", "moreover", "but", "and", "or", "so", "yet", "then", "there", "here"
  ]);

  const WORD_CHAR_RE = /[\p{L}\p{N}]/u;
  const LETTER_RE = /\p{L}/u;
  const DIGIT_RE = /\p{N}/u;
  const OPENING_PUNCT_RE = /^[(\[{“‘"'「『《〈⟨]+$/u;
  const LEADING_PUNCT_RE = /^[(\[{“‘"'「『《〈⟨]+/u;
  const TRAILING_PUNCT_RE = /[)\]}”’"'」』》〉⟩.,?!;:，。？！；：…~·]+$/u;
  const TERMINAL_PUNCT_RE = /[.?!。？！…]/u;
  const CLAUSE_PUNCT_RE = /[,;:，；：—–]/u;
  const CJK_CHAR_GLOBAL_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu;
  const HANGUL_RE = /[\p{Script=Hangul}]/u;

  function clampChunkSize(size) {
    const n = Number(size);
    if (n === 2) return 2;
    if (n === 3) return 3;
    return 1;
  }

  function sanitizeInputText(raw) {
    if (typeof raw !== "string") return "";
    return raw
      .replace(/[\uFEFF\u200B-\u200D]/g, "")
      .replace(/\r\n?/g, "\n")
      .trim();
  }

  function hasSubstantiveChar(token) {
    return WORD_CHAR_RE.test(token);
  }

  /**
   * Splits a paragraph into sentences while avoiding false splits on:
   * - decimals & dates (3.14, 2026.12.27)
   * - numbered list markers at start of sentence (1. 첫째, 2. 둘째)
   * - common English abbreviations (Dr., e.g., i.e., U.S.A.)
   */
  function splitParagraphIntoSentences(paragraph) {
    const trimmed = paragraph.trim();
    if (!trimmed) return [];

    const rawTokens = trimmed.split(/\s+/).filter(Boolean);
    if (rawTokens.length === 0) return [];

    const sentences = [];
    let current = [];

    for (let i = 0; i < rawTokens.length; i++) {
      const tok = rawTokens[i];
      current.push(tok);

      const isLast = i === rawTokens.length - 1;
      if (isLast) {
        sentences.push(current.join(" "));
        current = [];
        break;
      }

      // Check whether tok ends with sentence-ending punctuation (optionally followed by closing quotes/brackets)
      const strippedClosing = tok.replace(/[)\]}”’"'」』》〉⟩]+$/u, "");
      if (!/[.?!。？！…]$/u.test(strippedClosing)) {
        continue;
      }

      // Guard 1: List item marker at beginning of a sentence (e.g., "1.", "2.", "A.", "가.")
      if (current.length === 1) {
        if (/^(\d+|[A-Za-z])\.$/u.test(strippedClosing)) {
          continue;
        }
        // Korean official list markers (가. 나. 다. ...) — never match 1-syllable sentences like "네.", "예.", "응."
        if (
          (i === 0 && /^[가나다라마바사아자차카타파하]\.$/u.test(strippedClosing)) ||
          /^[가나다라마바사자차카타파하]\.$/u.test(strippedClosing)
        ) {
          continue;
        }
      }

      // Guard 2: Known English abbreviations or multi-period initials like "U.S.A."
      const lower = strippedClosing.toLowerCase();
      if (ABBREVIATIONS.has(lower) || /^(?:[a-z]\.){2,}$/i.test(strippedClosing)) {
        continue;
      }

      // Guard 3: Single uppercase initial inside personal names (e.g., "John F. Kennedy", "J. R. R. Tolkien")
      if (/^[A-Z]\.$/.test(strippedClosing)) {
        const prevTok = current.length >= 2 ? current[current.length - 2].replace(LEADING_PUNCT_RE, "") : "";
        const nextTok = (rawTokens[i + 1] || "").replace(LEADING_PUNCT_RE, "");
        const nextCoreLower = nextTok.replace(TRAILING_PUNCT_RE, "").toLowerCase();
        const prevIsCapitalized = /^[A-Z]/.test(prevTok);
        const nextIsProperCandidate =
          /^[A-Z]/.test(nextTok) && !COMMON_SENT_STARTERS.has(nextCoreLower);
        if (prevIsCapitalized && nextIsProperCandidate) {
          continue;
        }
      }
      sentences.push(current.join(" "));
      current = [];
    }

    if (current.length > 0) {
      sentences.push(current.join(" "));
    }

    return sentences;
  }

  function splitSentences(text) {
    const clean = sanitizeInputText(text);
    if (!clean) return [];

    const paragraphs = clean.split(/\n+/).map((p) => p.trim()).filter(Boolean);
    const allSentences = [];

    for (const para of paragraphs) {
      const sents = splitParagraphIntoSentences(para);
      for (const s of sents) {
        if (s) allSentences.push(s);
      }
    }
    return allSentences;
  }

  /**
   * Optional sub-segmentation for unspaced Japanese/Chinese runs (>=6 CJK chars without spaces,
   * even when containing internal CJK commas/punctuation like "、").
   * Korean & space-delimited Latin tokens remain untouched as natural eojeol/words.
   */
  function expandUnspacedCjkTokens(rawTokens) {
    const out = [];
    const canSegment = typeof Intl !== "undefined" && typeof Intl.Segmenter === "function";
    let segmenter = null;

    for (const tok of rawTokens) {
      if (canSegment && !HANGUL_RE.test(tok)) {
        const cjkMatches = tok.match(CJK_CHAR_GLOBAL_RE);
        if (cjkMatches && cjkMatches.length >= 6) {
          if (!segmenter) {
            segmenter = new Intl.Segmenter("ja", { granularity: "word" });
          }
          const segs = Array.from(segmenter.segment(tok))
            .map((s) => s.segment.trim())
            .filter(Boolean);
          if (segs.length > 1) {
            out.push(...segs);
            continue;
          }
        }
      }
      out.push(tok);
    }
    return out;
  }

  /**
   * Merges orphan punctuation-only tokens (e.g., ",", "!", "—", "(") onto neighboring words
   * so 1-word mode never flashes a standalone comma or bracket.
   */
  function mergeOrphanPunctuation(rawTokens) {
    const expanded = expandUnspacedCjkTokens(rawTokens);
    const merged = [];
    let pendingPrefix = "";

    for (let i = 0; i < expanded.length; i++) {
      const tok = expanded[i];
      if (!hasSubstantiveChar(tok)) {
        if (OPENING_PUNCT_RE.test(tok) || merged.length === 0) {
          pendingPrefix += tok;
        } else {
          // Attach orphan dash/comma/closing-punct cleanly to previous token
          const needsSpace = /^[—–-]+$/u.test(tok);
          merged[merged.length - 1] += (needsSpace ? " " : "") + tok;
        }
      } else {
        merged.push(pendingPrefix + tok);
        pendingPrefix = "";
      }
    }

    if (pendingPrefix && merged.length > 0) {
      merged[merged.length - 1] += pendingPrefix;
    }

    return merged;
  }

  /**
   * Decomposes a word into { prefixPunct, coreText, suffixPunct } safely across UTF-16 code points.
   */
  function splitWordAffixes(wordText) {
    const chars = Array.from(wordText);
    let start = 0;
    let end = chars.length;

    while (start < end && !WORD_CHAR_RE.test(chars[start])) {
      start++;
    }
    while (end > start && !WORD_CHAR_RE.test(chars[end - 1])) {
      end--;
    }

    return {
      prefixPunct: chars.slice(0, start).join(""),
      coreChars: chars.slice(start, end),
      coreText: chars.slice(start, end).join(""),
      suffixPunct: chars.slice(end).join(""),
      allChars: chars,
      coreStartIndex: start
    };
  }

  /**
   * Computes Optimal Recognition Point (ORP) code-point index & split parts { before, focal, after }.
   */
  function computeOrpParts(wordText) {
    const { allChars, coreChars, coreStartIndex } = splitWordAffixes(wordText);
    if (allChars.length === 0) {
      return { orpIndex: 0, before: "", focal: "", after: "" };
    }
    if (coreChars.length === 0) {
      return {
        orpIndex: 0,
        before: "",
        focal: allChars[0],
        after: allChars.slice(1).join("")
      };
    }

    const len = coreChars.length;
    let offsetInCore = 0;
    if (len <= 1) offsetInCore = 0;
    else if (len <= 4) offsetInCore = 1;
    else if (len <= 8) offsetInCore = 2;
    else if (len <= 12) offsetInCore = 3;
    else offsetInCore = 4;

    // For compact Hangul syllables (typically 2-5 syllables), slightly tighter center feels natural
    const firstCp = coreChars[0].codePointAt(0);
    const isHangul = firstCp >= 0xac00 && firstCp <= 0xd7a3;
    if (isHangul) {
      if (len === 2) offsetInCore = 0;
      else if (len === 3 || len === 4) offsetInCore = 1;
      else if (len >= 5) offsetInCore = 2;
    }

    const orpIndex = Math.min(allChars.length - 1, coreStartIndex + offsetInCore);
    return {
      orpIndex,
      before: allChars.slice(0, orpIndex).join(""),
      focal: allChars[orpIndex],
      after: allChars.slice(orpIndex + 1).join("")
    };
  }

  function extractHangulChosung(char) {
    const cp = char.codePointAt(0);
    if (cp >= 0xac00 && cp <= 0xd7a3) {
      const idx = Math.floor((cp - 0xac00) / 588);
      return CHOSUNG_LIST[idx];
    }
    return null;
  }

  /**
   * Generates three graduated retrieval cues for a single word:
   * - chosung: Hangul -> 초성 (ㄱㅇㅇ), English >=2 chars -> first letter + underscores (r________),
   *            1-char English -> "_", digits -> "#"
   * - firstChar: First core character + underscores (기__ / r________), 1-char Hangul -> 초성 (ㄴ)
   * - blind: Length-preserving silhouette blocks (▢▢▢)
   */
  function generateWordCues(wordText) {
    const { prefixPunct, coreChars, suffixPunct } = splitWordAffixes(wordText);
    if (coreChars.length === 0) {
      return { chosung: wordText, firstChar: wordText, blind: "▢" };
    }

    const chosungChars = coreChars.map((ch, idx) => {
      const cho = extractHangulChosung(ch);
      if (cho) return cho;

      const cp = ch.codePointAt(0);
      // Hangul compatibility vowels -> middle dot
      if (cp >= 0x314f && cp <= 0x3163) return "·";
      // Hangul compatibility consonants -> keep
      if (cp >= 0x3131 && cp <= 0x314e) return ch;

      if (LETTER_RE.test(ch)) {
        if (idx === 0 && coreChars.length >= 2) return ch;
        return "_";
      }
      if (DIGIT_RE.test(ch)) {
        return "#";
      }
      return ch;
    });

    let firstCharCore = "";
    if (coreChars.length === 1) {
      const cho = extractHangulChosung(coreChars[0]);
      firstCharCore = cho || "_";
    } else {
      const tail = coreChars
        .slice(1)
        .map((ch) => (WORD_CHAR_RE.test(ch) ? "_" : ch))
        .join("");
      firstCharCore = coreChars[0] + tail;
    }

    const silhouetteLen = Math.max(1, Math.min(coreChars.length, 8));
    const blindCore = "▢".repeat(silhouetteLen);

    return {
      chosung: prefixPunct + chosungChars.join("") + suffixPunct,
      firstChar: prefixPunct + firstCharCore + suffixPunct,
      blind: prefixPunct + blindCore + suffixPunct
    };
  }

  /**
   * Builds structured sentences, words, and 1/2/3-word chunks from arbitrary input text.
   *
   * @param {string} rawText
   * @param {object} [options]
   * @param {1|2|3} [options.chunkSize=1]
   * @param {boolean} [options.respectSentenceBoundaries=true]
   */
  function buildChunks(rawText, options = {}) {
    const chunkSize = clampChunkSize(options.chunkSize);
    const respectSentenceBoundaries = options.respectSentenceBoundaries !== false;

    const rawSentences = splitSentences(rawText);
    const sentences = [];
    const allWords = [];

    for (let sIdx = 0; sIdx < rawSentences.length; sIdx++) {
      const rawSent = rawSentences[sIdx];
      const mergedTokens = mergeOrphanPunctuation(rawSent.split(/\s+/).filter(Boolean));
      if (mergedTokens.length === 0) continue;

      const realSentIndex = sentences.length;
      const sentenceWords = [];

      for (let wIdx = 0; wIdx < mergedTokens.length; wIdx++) {
        const tokenText = mergedTokens[wIdx];
        const affixes = splitWordAffixes(tokenText);
        const orp = computeOrpParts(tokenText);
        const cues = generateWordCues(tokenText);

        const wordObj = {
          text: tokenText,
          coreText: affixes.coreText,
          prefixPunct: affixes.prefixPunct,
          suffixPunct: affixes.suffixPunct,
          charLength: affixes.coreChars.length,
          globalWordIndex: allWords.length,
          sentenceIndex: realSentIndex,
          sentenceWordIndex: wIdx,
          isSentenceStart: wIdx === 0,
          isSentenceEnd: wIdx === mergedTokens.length - 1,
          orpIndex: orp.orpIndex,
          orpParts: orp,
          cues
        };

        allWords.push(wordObj);
        sentenceWords.push(wordObj);
      }

      sentences.push({
        sentenceIndex: realSentIndex,
        text: sentenceWords.map((w) => w.text).join(" "),
        words: sentenceWords,
        wordCount: sentenceWords.length,
        startWordIndex: sentenceWords[0].globalWordIndex,
        endWordIndex: sentenceWords[sentenceWords.length - 1].globalWordIndex
      });
    }

    const chunks = [];

    function pushChunkFromSlice(wordSlice) {
      if (!wordSlice || wordSlice.length === 0) return;
      const first = wordSlice[0];
      const last = wordSlice[wordSlice.length - 1];
      const joinedText = wordSlice.map((w) => w.text).join(" ");
      const coreJoined = wordSlice.map((w) => w.coreText).filter(Boolean).join(" ");
      const charCount = wordSlice.reduce((sum, w) => sum + w.charLength, 0);

      chunks.push({
        chunkIndex: chunks.length,
        words: wordSlice,
        wordCount: wordSlice.length,
        text: joinedText,
        coreText: coreJoined,
        cueChosung: wordSlice.map((w) => w.cues.chosung).join("  "),
        cueFirstChar: wordSlice.map((w) => w.cues.firstChar).join("  "),
        cueBlind: wordSlice.map((w) => w.cues.blind).join("  "),
        startWordIndex: first.globalWordIndex,
        endWordIndex: last.globalWordIndex,
        sentenceIndex: first.sentenceIndex,
        endSentenceIndex: last.sentenceIndex,
        isSentenceStart: first.isSentenceStart,
        isSentenceEnd: last.isSentenceEnd,
        hasTerminalPunct: TERMINAL_PUNCT_RE.test(last.suffixPunct || last.text),
        hasClausePunct: CLAUSE_PUNCT_RE.test(joinedText),
        charCount
      });
    }

    if (respectSentenceBoundaries) {
      let cursor = 0;
      for (const sent of sentences) {
        const sentWords = allWords.slice(cursor, cursor + sent.wordCount);
        cursor += sent.wordCount;
        for (let i = 0; i < sentWords.length; i += chunkSize) {
          pushChunkFromSlice(sentWords.slice(i, i + chunkSize));
        }
      }
    } else {
      for (let i = 0; i < allWords.length; i += chunkSize) {
        pushChunkFromSlice(allWords.slice(i, i + chunkSize));
      }
    }

    return {
      chunkSize,
      respectSentenceBoundaries,
      totalSentences: sentences.length,
      totalWords: allWords.length,
      totalChunks: chunks.length,
      sentences,
      words: allWords,
      chunks
    };
  }

  /**
   * Builds a dedicated 1-chunk-per-item document for Weak-Chunk Drills, preserving each weak
   * chunk's exact single- or multi-word grouping without chopping or adding artificial punctuation.
   */
  function buildDrillChunks(chunkTexts, fallbackChunkSize = 1) {
    const items = Array.isArray(chunkTexts) ? chunkTexts : [];
    const sentences = [];
    const allWords = [];
    const chunks = [];

    for (let idx = 0; idx < items.length; idx++) {
      const clean = sanitizeInputText(items[idx]);
      if (!clean) continue;
      const mergedTokens = mergeOrphanPunctuation(clean.split(/\s+/).filter(Boolean));
      if (mergedTokens.length === 0) continue;

      const sentIdx = sentences.length;
      const wordSlice = [];

      for (let wIdx = 0; wIdx < mergedTokens.length; wIdx++) {
        const tokenText = mergedTokens[wIdx];
        const affixes = splitWordAffixes(tokenText);
        const orp = computeOrpParts(tokenText);
        const cues = generateWordCues(tokenText);

        const wordObj = {
          text: tokenText,
          coreText: affixes.coreText,
          prefixPunct: affixes.prefixPunct,
          suffixPunct: affixes.suffixPunct,
          charLength: affixes.coreChars.length,
          globalWordIndex: allWords.length,
          sentenceIndex: sentIdx,
          sentenceWordIndex: wIdx,
          isSentenceStart: wIdx === 0,
          isSentenceEnd: wIdx === mergedTokens.length - 1,
          orpIndex: orp.orpIndex,
          orpParts: orp,
          cues
        };

        allWords.push(wordObj);
        wordSlice.push(wordObj);
      }

      const joinedText = wordSlice.map((w) => w.text).join(" ");
      const coreJoined = wordSlice.map((w) => w.coreText).filter(Boolean).join(" ");
      const charCount = wordSlice.reduce((sum, w) => sum + w.charLength, 0);
      const first = wordSlice[0];
      const last = wordSlice[wordSlice.length - 1];

      sentences.push({
        sentenceIndex: sentIdx,
        text: joinedText,
        words: wordSlice,
        wordCount: wordSlice.length,
        startWordIndex: first.globalWordIndex,
        endWordIndex: last.globalWordIndex
      });

      chunks.push({
        chunkIndex: chunks.length,
        words: wordSlice,
        wordCount: wordSlice.length,
        text: joinedText,
        coreText: coreJoined,
        cueChosung: wordSlice.map((w) => w.cues.chosung).join("  "),
        cueFirstChar: wordSlice.map((w) => w.cues.firstChar).join("  "),
        cueBlind: wordSlice.map((w) => w.cues.blind).join("  "),
        startWordIndex: first.globalWordIndex,
        endWordIndex: last.globalWordIndex,
        sentenceIndex: sentIdx,
        endSentenceIndex: sentIdx,
        isSentenceStart: true,
        isSentenceEnd: true,
        hasTerminalPunct: TERMINAL_PUNCT_RE.test(last.suffixPunct || last.text),
        hasClausePunct: CLAUSE_PUNCT_RE.test(joinedText),
        charCount
      });
    }

    return {
      chunkSize: clampChunkSize(fallbackChunkSize),
      respectSentenceBoundaries: true,
      totalSentences: sentences.length,
      totalWords: allWords.length,
      totalChunks: chunks.length,
      sentences,
      words: allWords,
      chunks
    };
  }

  /**
   * Maps a global word index to the chunk containing that word after changing chunkSize (1 <-> 2 <-> 3).
   */
  function findChunkIndexForWord(chunks, globalWordIndex) {
    if (!Array.isArray(chunks) || chunks.length === 0) return 0;
    const target = Math.max(0, Number(globalWordIndex) || 0);
    for (let i = 0; i < chunks.length; i++) {
      const c = chunks[i];
      if (target >= c.startWordIndex && target <= c.endWordIndex) {
        return i;
      }
    }
    return chunks.length - 1;
  }

  return {
    CHOSUNG_LIST,
    clampChunkSize,
    sanitizeInputText,
    splitSentences,
    mergeOrphanPunctuation,
    splitWordAffixes,
    computeOrpParts,
    generateWordCues,
    buildChunks,
    buildDrillChunks,
    findChunkIndexForWord
  };
});
