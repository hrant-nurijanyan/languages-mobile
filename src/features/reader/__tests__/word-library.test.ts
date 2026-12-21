import { reviewContext, buildWordLibrary, shuffleLibraryWords, wordPlayback } from '../word-library';
import type { ReaderWord, WordStatus } from '../types';
import { fixture } from '../testing/fixture';

const makeWord = (
  textReleaseId: string,
  occurrenceIndex: number,
  status: WordStatus,
  lessonId = 'lesson-a',
): ReaderWord => ({
  publicationId: `publication-${lessonId}`,
  lessonId,
  lessonTitle: lessonId === 'lesson-a' ? 'Morning garden' : 'Evening walk',
  textReleaseId,
  occurrence: {
    ...fixture.occurrences[occurrenceIndex],
    id: `${textReleaseId}-${fixture.occurrences[occurrenceIndex].id}`,
  },
  sentence: fixture.text,
  status,
});

describe('word library', () => {
  it('defaults to source order regardless of the order returned by the server', () => {
    const first = makeWord('release-a', 1, 'LEARNING'), last = makeWord('release-a', 3, 'LEARNING');
    last.occurrence.text = 'garden';
    const input = [last, first];
    expect(buildWordLibrary(input)[0].words.map(row => row.occurrence)).toEqual([first.occurrence, last.occurrence]);
    expect(input).toEqual([last, first]);
  });
  it('shuffles distinct occurrences without losing their audio/meaning or mutating text order', () => {
    const input = [makeWord('release-a', 1, 'LEARNING'), makeWord('release-a', 3, 'LEARNING')];
    const original = [...input];
    const shuffled = shuffleLibraryWords(input, () => 0.999);
    expect(shuffled).toEqual([input[1], input[0]]);
    expect(input).toEqual(original);
    expect(shuffleLibraryWords([])).toEqual([]);
    expect(shuffleLibraryWords([input[0]])).toEqual([input[0]]);
    expect(wordPlayback(shuffled[0])[0].asset).toBe(input[1].occurrence.learning!.clip);
  });
  it('shows only learner-selected unknown occurrences inside their text', () => {
    const words = [
      makeWord('release-a', 1, 'LEARNING'),
      makeWord('release-a', 3, 'NEW'),
      makeWord('release-b', 1, 'LEARNED', 'lesson-b'),
    ];

    const library = buildWordLibrary(words);

    expect(library).toHaveLength(1);
    expect(library[0].title).toBe('Morning garden');
    expect(library[0].words.map(word => word.occurrence.id)).toEqual(['release-a-cat1']);
  });

  it('applies pending local choices before the server has synchronized them', () => {
    const selected = makeWord('release-a', 1, 'NEW');
    const removed = makeWord('release-a', 3, 'LEARNING');

    const library = buildWordLibrary([selected, removed], {
      'release-a:release-a-cat1': 'LEARNING',
      'release-a:release-a-cat2': 'NEW',
    });

    expect(library[0].words.map(word => word.occurrence.id)).toEqual(['release-a-cat1']);
  });

  it('merges repeated spellings within one text, retaining every meaning and review target in source order', () => {
    const last = makeWord('release-a', 3, 'LEARNING');
    last.occurrence.text = ' CAT ';
    const library = buildWordLibrary([
      last,
      makeWord('release-a', 1, 'LEARNING'),
      last,
      makeWord('release-b', 1, 'LEARNING'),
    ]);

    expect(library.map(text => text.title)).toEqual([
      'Morning garden · Text 1',
      'Morning garden · Text 2',
    ]);
    expect(library[0].words).toHaveLength(1);
    expect(library[0].words[0]).toMatchObject({
      occurrenceIds: ['release-a-cat1', 'release-a-cat2'], meanings: ['կատու', 'երկրորդ կատու'],
    });
    expect(wordPlayback(library[0].words[0])[0].asset.id).toBe('clip1');
    expect(library[1].words).toHaveLength(1);
    expect(library[0].words[0].occurrence.id).not.toBe(library[1].words[0].occurrence.id);
  });

  it('deduplicates repeated phrases without repeating identical translations', () => {
    const first = makeWord('release-a', 1, 'LEARNING');
    first.occurrence.text = "It's time";
    const second = { ...first, occurrence: { ...first.occurrence, id: 'again', text: 'it’s  TIME' } };
    expect(buildWordLibrary([first, second])[0].words).toMatchObject([
      { occurrenceIds: ['release-a-cat1', 'again'], meanings: ['կատու'] },
    ]);
  });
});

it('reassembles split context recordings through the end of the sentence', () => {
  const word = makeWord('release-a',1,'LEARNING');
  const parts = ['Title.', 'Joseph was', 'the greatest dealer,', 'by far.', 'Next.'];
  const text = {...fixture, text: parts.join(' '), narrationSource:'SENTENCES' as const,
    sentences: parts.map((value,i) => ({
      ...fixture.sentences[0], id:'s'+i, text:value, asset:{...fixture.narration,id:'clip-'+i},
      charStart:parts.slice(0,i).join(' ').length + (i ? 1 : 0), charEnd:parts.slice(0,i+1).join(' ').length,
    }))};
  word.occurrence.sentenceId = 's2';
  const result = reviewContext(text,word);
  expect(result.label).toEqual('Joseph was the greatest dealer, by far.');
  expect(result.steps.map(step => step.asset.id)).toEqual(['clip-1','clip-2','clip-3']);
});
