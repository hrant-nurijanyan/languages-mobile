import { buildPlayback, DEFAULT_MODES } from '../model';
import { playbackSegments, segmentAt } from '../playback-segments';
import { trackPosition } from '../playback-track';
import { sentenceFixture } from '../testing/fixture';
import type { ReaderText } from '../types';

const text: ReaderText = {
  ...sentenceFixture, narration: { kind: 'sentences', frameCount: 1000, sampleRate: 100 }, narrationSource: 'SENTENCES',
  sentences: sentenceFixture.sentences.map((sentence, index) => ({ ...sentence, startSample: index * 500, endSample: (index + 1) * 500,
    asset: { id: `sentence-${index}`, sha256: `sha-${index}`, mimeType: 'audio/wav', byteLength: 1044, sampleRate: 100, frameCount: 500 } })),
  occurrences: sentenceFixture.occurrences.map(word => ({ ...word, learning: word.learning ? { ...word.learning, clipSource: 'VOCABULARY' } : null })),
};

const deep = { ...DEFAULT_MODES[1], unknownWordRepetitions: 2,
  repeatSentenceWhenUnknownCountAtLeast: 1, sentenceRepetitions: 2 };
const selected = { 'release-a:cat2': 'LEARNING' as const };

it('plays an approved edit in full for drills without changing the surrounding sentence', () => {
  const edited: ReaderText = { ...text, occurrences: text.occurrences.map(word =>
    word.id !== 'cat2' ? word : { ...word, learning: { ...word.learning!, clipSource: 'EDITED',
      clip: { ...word.learning!.clip, id: 'replacement', frameCount: 137 } } }) };
  const steps = buildPlayback(edited, deep, selected);
  expect(playbackSegments(steps)).toHaveLength(2);
  const context = (step: typeof steps[number]) => step.repetition?.kind !== 'word';
  expect(steps.filter(context)).toEqual(buildPlayback(text, deep, selected).filter(context));
  const drills = steps.filter(step => !context(step));
  expect(drills).toHaveLength(2);
  for (const step of drills) expect(step).toMatchObject({ asset: { id: 'replacement' }, startSample: 0, endSample: 137 });
});

it.each([
  ['word_practice_first', false, ['context', 'word', 'word']],
  ['word_practice_first', true, ['context', 'word', 'word', 'sentence', 'sentence']],
  ['sentence_first', false, ['context', 'context', 'word', 'word']],
  ['sentence_first', true, ['context', 'context', 'word', 'word', 'sentence', 'sentence']],
] as const)('keeps %s and replay=%s independent in the sentence playlist', (playbackOrder, repeatSentenceAfterWordPractice, sequence) => {
  const plan = buildPlayback(text, { ...deep, playbackOrder, repeatSentenceAfterWordPractice }, selected);
  const segments = playbackSegments(plan);
  expect(segments).toHaveLength(2);
  expect(segments[0].steps).toHaveLength(1);
  expect(segmentAt(segments, 500)).toBe(1);
  expect(segments[1]).toMatchObject({ start: 500, end: 1000 });
  expect(segments[1].steps.map(step => step.repetition?.kind ?? 'context')).toEqual(sequence);
  for (const step of segments[1].steps) {
    expect(step.asset.id).toBe('sentence-1');
    if (step.repetition?.kind === 'word') {
      expect(step).toMatchObject({ startSample: 100, endSample: 500, occurrenceId: 'cat2' });
    } else {
      expect(step).toMatchObject({ startSample: 0, endSample: 500, timelineOffset: 500 });
    }
  }
});

it('counts unknown occurrences within each sentence, independently of the order and word count', () => {
  const plan = buildPlayback(text, { ...deep, playbackOrder: 'sentence_first', repeatSentenceWhenUnknownCountAtLeast: 2 },
    { ...selected, 'release-a:cat1': 'LEARNING' });
  expect(plan.filter(step => step.repetition?.kind === 'sentence')).toHaveLength(0);
  expect(plan.filter(step => step.repetition?.kind === 'word')).toHaveLength(4);
  expect(plan.filter(step => !step.repetition)).toHaveLength(4);
});

it('uses the admin replay default for migrated modes and maps the replay to global narration time', () => {
  const plan = buildPlayback(text, deep, selected);
  const replays = plan.filter(step => step.repetition?.kind === 'sentence');
  expect(replays.map(step => step.repetition)).toEqual([1, 2].map(index =>
    ({ kind: 'sentence', label: 'Sentence 2', index, total: 2 })));
  const span = { start: 0, end: 500, sourceStart: 0, sourceEnd: 500, step: replays[0] };
  expect(trackPosition({ frameCount: 500, spans: [span] }, 215)).toMatchObject({ sample: 715, occurrenceId: null });
});

it('does not replay or practice skipped sentences or learned words', () => {
  const mode = { ...deep, playbackOrder: 'sentence_first' as const };
  const plan = buildPlayback(text, mode, { 'release-a:cat1': 'LEARNING', 'release-a:cat2': 'LEARNED' }, 500);
  expect(plan).toEqual(buildPlayback(text, DEFAULT_MODES[0], {}, 500));
});

it('plays only sentence files, resumes within the correct file, and retains global progress', () => {
  const steps = buildPlayback(text, DEFAULT_MODES[0], {}, 600);
  expect(steps).toHaveLength(1);
  expect(steps[0]).toMatchObject({ asset: { id: 'sentence-1' }, startSample: 100, endSample: 500, timelineOffset: 500 });
  expect(trackPosition({ frameCount: 400, spans: [{ start: 0, end: 400, sourceStart: 100, sourceEnd: 500, step: steps[0], silence: false }] }, 150).sample).toBe(750);
  expect(buildPlayback(text, DEFAULT_MODES[0], {}).map(step => step.asset.id)).toEqual(['sentence-0', 'sentence-1']);
});

it('practices the original occurrence from its sentence, including older standalone publications', () => {
  const steps = buildPlayback(text, { ...DEFAULT_MODES[1], unknownWordRepetitions: 1 }, {
    'release-a:cat1': 'LEARNING', 'release-a:cat2': 'LEARNING',
  });
  const drills = steps.filter(step => step.repetition?.kind === 'word');
  expect(drills.map(step => step.asset.id)).toEqual(['sentence-0', 'sentence-1']);
  expect(drills[0]).toMatchObject({ startSample: 100, endSample: 450, narrationSample: 500 });
  expect(drills[1]).toMatchObject({ startSample: 100, endSample: 500, narrationSample: 1000 });
  expect(steps.some(step => step.asset.id.startsWith('clip'))).toBe(false);
  for (const step of steps) {
    expect(step.startSample).toBeGreaterThanOrEqual(0);
    expect(step.endSample).toBeLessThanOrEqual(step.asset.frameCount);
  }
  const natural = steps.filter(step => step.channel === 'narration');
  expect(natural).toHaveLength(2);
  expect(natural[0]).toMatchObject({ startSample: 0, endSample: 500 });
  expect(natural.at(-1)!.endSample + (natural.at(-1)!.timelineOffset ?? 0)).toBe(1000);
});
