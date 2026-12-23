import type { ReadingModeSettings } from '@/src/types/domain';
import type { ReaderAsset, ReaderChange, ReaderOccurrence, ReaderText, WordStatus } from './types';

export const wordKey = (releaseId: string, occurrenceId: string) => `${releaseId}:${occurrenceId}`;
export const changeKey = (change: ReaderChange) => `${change.kind}:${change.textReleaseId}:${change.kind === 'word' ? change.occurrenceId : ''}`;
export const meaning = (word: ReaderOccurrence) => (word.learning?.translations.find(t => t.languageCode === 'hy') ?? word.learning?.translations[0])?.translation ?? '';
export const timeLabel = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

export interface PlaybackStep {
  segmentId?: string;
  asset: ReaderAsset;
  channel?: 'narration' | 'drill';
  startSample: number;
  endSample: number;
  occurrenceId?: string;
  narrationSample: number;
  timelineOffset?: number;
  repetition?: { kind: 'word' | 'sentence'; label: string; index: number; total: number };
  pauseBefore?: boolean;
  pauseAfter?: boolean;
  preview?: true;
}

function splitOpeningMarks(gap: string, atStart = false): [string, string] {
  const marks = gap.match(/[\p{Ps}\p{Pi}]+$/u)?.[0];
  if (marks) return [gap.slice(0, -marks.length), marks];
  // A straight quote is ambiguous. Attach it to the next word when it starts
  // the passage or is separated from the previous word by whitespace.
  const quote = gap.match(/(?:^|\s)(["']+)$/u)?.[1];
  if (quote && (atStart || gap.length > quote.length)) return [gap.slice(0, -quote.length), quote];
  return [gap, ''];
}

/** Lay out the complete text as one passage while preserving every source character. */
export function textTokens(text: ReaderText) {
  const occurrences = [...text.occurrences].sort((a, b) => a.charStart - b.charStart);
  if (!occurrences.length) return { prefix: text.text, tokens: [] };
  const explained = new Map(text.sentences.flatMap((sentence, index) => {
    const explanation = sentence.explanation?.trim();
    return explanation ? [[sentence.id, { sentence: sentence.text.trim(), explanation, number: index + 1 }] as const] : [];
  }));
  const [prefix, openingMarks] = splitOpeningMarks(text.text.slice(0, occurrences[0].charStart), true);
  let leading = openingMarks;
  return {
    prefix,
    tokens: occurrences.map((occurrence, index) => {
      const next = occurrences[index + 1];
      const gap = text.text.slice(occurrence.charEnd, next?.charStart ?? text.text.length);
      const [suffix, nextLeading] = next ? splitOpeningMarks(gap) : [gap, ''];
      const token = {
        occurrence,
        leading,
        word: text.text.slice(occurrence.charStart, occurrence.charEnd),
        suffix,
        note: next?.sentenceId !== occurrence.sentenceId ? explained.get(occurrence.sentenceId) : undefined,
      };
      leading = nextLeading;
      return token;
    }),
  };
}

export const nextUnknownStatus = (status: WordStatus | undefined): WordStatus => status === 'LEARNING' ? 'NEW' : 'LEARNING';

export function activeOccurrence(text: ReaderText, sample: number) {
  return text.occurrences.find(o => sample >= o.startSample && sample < o.endSample)?.id ?? null;
}

/** Hold the preceding word through breaths and punctuation. Highlighting
 * still uses activeOccurrence, which deliberately goes blank during silence. */
export function scrollAnchor(text: ReaderText, sample: number) {
  const words = text.occurrences;
  let low = 0, high = words.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (words[mid].startSample <= sample) low = mid + 1;
    else high = mid;
  }
  return words[Math.max(0, low - 1)]?.id ?? null;
}

export type ReturnDirection = 'up' | 'down' | null;

/** A word must move clearly back into view before dismissing the control.
 * This prevents fractional scroll/layout changes at the dock from toggling it. */
export function returnDirection(previous: ReturnDirection, top: number, bottom: number, height: number): ReturnDirection {
  if (height <= 0) return null;
  if (bottom - top >= height) return bottom < 0 ? 'up' : top > height ? 'down' : null;
  if (top < -1) return 'up';
  if (bottom > height + 1) return 'down';
  const inset = Math.min(8, (height - (bottom - top)) / 2);
  if (previous === 'up' && top < inset) return 'up';
  if (previous === 'down' && bottom > height - inset) return 'down';
  return null;
}

export function sentenceStartSample(text: ReaderText, occurrence: ReaderOccurrence) {
  return text.sentences.find(sentence => sentence.id === occurrence.sentenceId)?.startSample
    ?? text.occurrences.find(word => word.sentenceId === occurrence.sentenceId)?.startSample
    ?? 0;
}

export function wordClipSteps(occurrence: ReaderOccurrence): PlaybackStep[] {
  const clip = occurrence.learning?.clip;
  if (!clip?.id || clip.frameCount <= 0) return [];
  return [{ asset: clip, channel: 'drill', startSample: 0, endSample: clip.frameCount,
    narrationSample: occurrence.startSample, occurrenceId: occurrence.id, preview: true }];
}

/** A reading tap plays one published clip, never a repetition plan. */
export function readingTapSteps(text: ReaderText, occurrence: ReaderOccurrence, status?: WordStatus): PlaybackStep[] {
  const clipSteps = status === 'LEARNING' ? wordClipSteps(occurrence) : [];
  if (clipSteps.length) return clipSteps;
  const sentence = text.sentences.find(item => item.id === occurrence.sentenceId);
  if (!sentence || sentence.endSample <= sentence.startSample) return [];
  if (text.narrationSource === 'SENTENCES' || !('id' in text.narration)) {
    return sentence.asset?.id && sentence.asset.frameCount > 0 ? [{ asset: sentence.asset, channel: 'narration', segmentId: sentence.id,
      startSample: 0, endSample: Math.min(sentence.asset.frameCount, sentence.endSample - sentence.startSample),
      narrationSample: sentence.startSample, timelineOffset: sentence.startSample, preview: true }] : [];
  }
  return text.narration.frameCount >= sentence.endSample ? [{ asset: text.narration, channel: 'narration',
    startSample: sentence.startSample, endSample: sentence.endSample, narrationSample: sentence.startSample, preview: true }] : [];
}

// Keep the server's existing settings key for the Reading button.
export const READING_MODE_ID = 'deep_learning';

export function unknownWordEffect(mode: ReadingModeSettings) {
  // Read keeps its original tap feedback. Custom effect names may not have a renderer yet.
  if (mode.id === READING_MODE_ID) return 'heartbeat';
  const effect = mode.unknownWordEffectTypeId;
  if (effect === 'heartbeat' || effect === 'color_change') return effect;
  return mode.id === 'introduction' ? 'color_change' : 'heartbeat';
}

const repeatCount = (value: number | undefined, fallback: number) =>
  value !== undefined && Number.isInteger(value) ? Math.max(1, Math.min(20, value)) : fallback;

export function buildPlayback(text: ReaderText, mode: ReadingModeSettings, states: Record<string, WordStatus>, startSample = 0): PlaybackStep[] {
  if (mode.id === READING_MODE_ID) return [];
  const narration = (start: number, end: number): PlaybackStep[] => {
    if (end <= start) return [];
    if ('id' in text.narration) return [{ asset: text.narration, channel: 'narration', startSample: start, endSample: end, narrationSample: start }];
    return text.sentences.flatMap(sentence => {
      const first = Math.max(start, sentence.startSample), last = Math.min(end, sentence.endSample);
      if (last <= first) return [];
      if (!sentence.asset) throw new Error('Sentence recording is missing. Download this lesson again.');
      return [{ asset: sentence.asset, segmentId: sentence.id, channel: 'narration' as const, startSample: first - sentence.startSample,
        endSample: last - sentence.startSample, narrationSample: first, timelineOffset: sentence.startSample }];
    });
  };
  if (mode.id === 'introduction') return narration(startSample, text.narration.frameCount);
  const steps: PlaybackStep[] = [];
  const sentenceRanges = new Map(text.narrationSource === 'SENTENCES' || !('id' in text.narration)
    ? text.sentences.map(sentence => [sentence.id, sentence]) : []);
  const lastWordBySentence = new Map(text.occurrences.map(o => [o.sentenceId, o.id]));
  // Character starts can land inside the first consonant. Keep the preceding
  // gap in isolated replays so the word's onset is not clipped.
  const wordStarts = new Map(text.occurrences.map((o, index) => [o.id,
    Math.max(sentenceRanges.get(o.sentenceId)?.startSample ?? 0,
      index === 0 ? 0 : Math.min(o.startSample, text.occurrences[index - 1].endSample)),
  ]));
  const firstStart = new Map<string, number>();
  const practiceWords = new Map<string, ReaderOccurrence[]>();
  for (const word of text.occurrences) {
    if (!firstStart.has(word.sentenceId)) firstStart.set(word.sentenceId, wordStarts.get(word.id)!);
    if (!word.learning || states[wordKey(text.textReleaseId, word.id)] !== 'LEARNING' ||
        word.endSample <= startSample || word.endSample > text.narration.frameCount) continue;
    const words = practiceWords.get(word.sentenceId) ?? [];
    words.push(word);
    practiceWords.set(word.sentenceId, words);
  }
  const wordCount = repeatCount(mode.unknownWordRepetitions, 5);
  // Older servers sent only a word count for teaching. Keep those lessons word-only.
  const replay = mode.repeatSentenceAfterWordPractice ?? (mode.sentenceRepetitions !== undefined);
  const threshold = repeatCount(mode.repeatSentenceWhenUnknownCountAtLeast, 2);
  const replays = repeatCount(mode.sentenceRepetitions, 2);
  let cursor = startSample;
  const practiceWord = (occurrence: ReaderOccurrence) => {
    if (occurrence.endSample <= cursor) return;
    const wordStart = wordStarts.get(occurrence.id)!;
    // Hear the complete word naturally before inserting its practice plays.
    // Published clip bounds include speech tails beyond character timestamps.
    // Resume at this same end boundary so context is neither skipped nor read
    // a second time, and the following word's onset stays after the drill.
    const sentence = sentenceRanges.get(occurrence.sentenceId);
    const wordEnd = Math.min(occurrence.learning!.cutEndSample, sentence?.endSample ?? text.narration.frameCount);
    // Finish the sentence's natural tail before drilling its last word.
    // The drill keeps its original cut, and the next track can trim its lead-in.
    const handoff = sentence && lastWordBySentence.get(sentence.id) === occurrence.id
      ? sentence.endSample
      : wordEnd;
    if (cursor < handoff) steps.push(...narration(cursor, handoff));
    // Explicit edits replace only the drill. Keep the original sentence handoff
    // and the in-context playback policy for older sentence publications.
    const useClip = occurrence.learning!.clipSource === 'EDITED' ||
      ('id' in text.narration && occurrence.learning!.clipSource === 'VOCABULARY');
    const source = useClip ? [{ asset: occurrence.learning!.clip, startSample: 0, endSample: occurrence.learning!.clip.frameCount,
      ...('id' in text.narration ? {} : { segmentId: occurrence.sentenceId }) }]
      : narration(wordStart, wordEnd);
    for (let i = 0; i < wordCount; i++) {
      steps.push(...source.map(step => ({ ...step, channel: 'drill' as const,
        occurrenceId: occurrence.id, narrationSample: handoff,
        repetition: { kind: 'word' as const, label: occurrence.text, index: i + 1, total: wordCount },
        pauseBefore: i === 0,
        pauseAfter: true })));
    }
    cursor = handoff;
  };
  for (const [index, sentence] of text.sentences.entries()) {
    const words = practiceWords.get(sentence.id);
    if (!words) continue;
    const range = sentenceRanges.get(sentence.id);
    const start = range?.startSample ?? firstStart.get(sentence.id) ?? sentence.startSample;
    const end = range?.endSample ?? Math.min(text.narration.frameCount,
      Math.max(sentence.endSample, words.at(-1)!.learning!.cutEndSample));
    if (end <= cursor) continue;

    // In sentence-first mode hear the uninterrupted context, then return to
    // the beginning for the same inline practice used by word-first mode.
    if (mode.playbackOrder === 'sentence_first') {
      const intro = narration(cursor, end);
      if (intro.length) intro[intro.length - 1].pauseAfter = true;
      steps.push(...intro);
      cursor = start;
    }
    words.forEach(practiceWord);
    if (!replay || words.length < threshold) continue;
    steps.push(...narration(cursor, end));
    cursor = end;
    // Replays are complete, uninterrupted sentences. Mark them as drills so
    // seeking always lands on the original pass, never inside an extra replay.
    const sentenceSteps = narration(start, end);
    for (let i = 1; i <= replays; i++) {
      steps.push(...sentenceSteps.map(step => ({ ...step, channel: 'drill' as const, pauseBefore: true,
        repetition: { kind: 'sentence' as const, label: `Sentence ${index + 1}`, index: i, total: replays } })));
    }
  }
  if (cursor < text.narration.frameCount) steps.push(...narration(cursor, text.narration.frameCount));
  return steps;
}

export const DEFAULT_MODES: ReadingModeSettings[] = [
  { id: 'introduction', displayName: 'Listen', enabled: true, order: 0 },
  { id: 'teaching', displayName: 'Practice', enabled: true, order: 1, unknownWordRepetitions: 5 },
  { id: READING_MODE_ID, displayName: 'Reading', enabled: true, order: 2 },
];
