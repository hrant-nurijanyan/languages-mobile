import { activeOccurrence, buildPlayback, DEFAULT_MODES, meaning, nextUnknownStatus, sentenceStartSample, textTokens, unknownWordEffect, wordKey } from '../model';
import { fixture, sentenceFixture } from '../testing/fixture';

describe('immutable occurrence-based reading', () => {
  it('keeps mode defaults for missing or custom effects and ignores a legacy Read effect', () => {
    for (const unknownWordEffectTypeId of [undefined, 'custom-glow']) {
      expect(unknownWordEffect({ ...DEFAULT_MODES[0], unknownWordEffectTypeId })).toBe('color_change');
      expect(unknownWordEffect({ ...DEFAULT_MODES[1], unknownWordEffectTypeId })).toBe('heartbeat');
    }
    expect(unknownWordEffect({ ...DEFAULT_MODES[2], unknownWordEffectTypeId: 'color_change' })).toBe('heartbeat');
  });
  it('plays a whole sentence first, restarts inline practice, then replays once at the exact threshold', () => {
    const mode = { ...DEFAULT_MODES[1], playbackOrder: 'sentence_first' as const, unknownWordRepetitions: 1,
      repeatSentenceWhenUnknownCountAtLeast: 2, repeatSentenceAfterWordPractice: true, sentenceRepetitions: 1 };
    const plan = buildPlayback(fixture, mode, { 'release-a:cat1': 'LEARNING', 'release-a:cat2': 'LEARNING' });
    expect(plan.map(step => [step.repetition?.kind ?? 'context', step.startSample, step.endSample])).toEqual([
      ['context', 0, 1000], ['context', 0, 450], ['word', 100, 450],
      ['context', 450, 1000], ['word', 600, 1000], ['sentence', 0, 1000],
    ]);
    expect(buildPlayback(fixture, { ...mode, repeatSentenceAfterWordPractice: false },
      { 'release-a:cat1': 'LEARNING', 'release-a:cat2': 'LEARNING' })).toEqual(plan.slice(0, -1));
  });
  it('finishes the rest of the sentence before any full replay and retains the recording tail', () => {
    const plan = buildPlayback(fixture, { ...DEFAULT_MODES[1], unknownWordRepetitions: 1,
      repeatSentenceWhenUnknownCountAtLeast: 1, sentenceRepetitions: 1 }, { 'release-a:cat1': 'LEARNING' });
    expect(plan.map(step => [step.repetition?.kind ?? 'context', step.startSample, step.endSample])).toEqual([
      ['context', 0, 450], ['word', 100, 450], ['context', 450, 900], ['sentence', 0, 900], ['context', 900, 1000],
    ]);
  });
  it('respects separately recorded sentence boundaries in practice', () => {
    const text = { ...sentenceFixture, narrationSource: 'SENTENCES' as const,
      sentences: [{ ...sentenceFixture.sentences[0], endSample: 480 },
        { ...sentenceFixture.sentences[1], startSample: 480, endSample: 1000 }],
      occurrences: sentenceFixture.occurrences.map(word => word.id === 'cat1' ? {
        ...word, learning: { ...word.learning!, cutEndSample: 490 },
      } : word.id === 'a2' ? {
        ...word, learning: { ...fixture.occurrences[1].learning!, cutStartSample: 490, cutEndSample: 650 },
      } : word),
    };
    const mode = { ...DEFAULT_MODES[1], unknownWordRepetitions: 1 };
    const steps = buildPlayback(text, mode, { 'release-a:cat1': 'LEARNING', 'release-a:a2': 'LEARNING' });
    expect(steps.find(step => step.occurrenceId === 'cat1')).toMatchObject({ endSample: 480, narrationSample: 480 });
    expect(steps.find(step => step.occurrenceId === 'a2')).toMatchObject({ startSample: 480, endSample: 650 });
    const narration = steps.filter(step => step.channel === 'narration');
    expect(narration[0].startSample).toBe(0);
    expect(narration.at(-1)?.endSample).toBe(1000);
    narration.slice(1).forEach((step, index) => expect(step.startSample).toBe(narration[index].endSample));
    const resumed = buildPlayback(text, mode, { 'release-a:a2': 'LEARNING' }, 550);
    expect(resumed[0].startSample).toBe(550);
  });
  it('preserves source punctuation and gives repeated words independent meanings', () => {
    const passage = textTokens(fixture);
    expect(passage.prefix + passage.tokens.map(token => token.leading + token.word + token.suffix).join('')).toBe(fixture.text);
    expect(meaning(fixture.occurrences[1])).toBe('կատու');
    expect(meaning(fixture.occurrences[3])).toBe('երկրորդ կատու');
    expect(wordKey('release-a', 'cat1')).not.toBe(wordKey('release-b', 'cat1'));
  });
  it('keeps a nonblank explanation only on the sentence’s final token, after punctuation', () => {
    const text = { ...sentenceFixture, sentences: sentenceFixture.sentences.map((s, i) => ({
      ...s, explanation: i ? '   ' : '  Բացատրություն  ',
    })) };
    const { tokens } = textTokens(text);
    expect(tokens.filter(t => t.note)).toEqual([expect.objectContaining({
      occurrence: expect.objectContaining({ id: 'cat1' }), suffix: '. ',
      note: { number: 1, sentence: 'A cat.', explanation: 'Բացատրություն' },
    })]);
    expect(textTokens(sentenceFixture).tokens.some(token => token.note)).toBe(false);
    expect(buildPlayback(text, DEFAULT_MODES[1], {})).toEqual(buildPlayback(sentenceFixture, DEFAULT_MODES[1], {}));
  });
  it('attaches opening marks to the next word and preserves closing marks and paragraph breaks', () => {
    const text = '"A cat!"\r\n\r\n(A “cat”?)';
    const occurrences = [...text.matchAll(/[A-Za-z]+/g)].map((match, index) => ({
      ...fixture.occurrences[index], charStart: match.index, charEnd: match.index + match[0].length,
    }));
    const passage = textTokens({ ...fixture, text, occurrences });
    expect(passage.tokens.map(({ leading, word, suffix }) => [leading, word, suffix])).toEqual([
      ['"', 'A', ' '], ['', 'cat', '!"\r\n\r\n'], ['(', 'A', ' '], ['“', 'cat', '”?)'],
    ]);
    expect(passage.prefix + passage.tokens.map(token => token.leading + token.word + token.suffix).join('')).toBe(text);
  });
  it('marks a word unknown directly and lets the learner undo that choice', () => {
    expect(nextUnknownStatus(undefined)).toBe('LEARNING');
    expect(nextUnknownStatus('NEW')).toBe('LEARNING');
    expect(nextUnknownStatus('LEARNED')).toBe('LEARNING');
    expect(nextUnknownStatus('LEARNING')).toBe('NEW');
  });
  it('uses actual half-open sample boundaries and leaves gaps unhighlighted', () => {
    expect(activeOccurrence(fixture, 200)).toBe('cat1');
    expect(activeOccurrence(fixture, 400)).toBeNull();
    expect(activeOccurrence(fixture, 700)).toBe('cat2');
  });
  it.each(DEFAULT_MODES.slice(0, 2))('seeks every word to its sentence start in $id mode', mode => {
    const states = { 'release-a:cat1': 'LEARNING' as const, 'release-a:cat2': 'LEARNING' as const };
    for (const [index, word] of sentenceFixture.occurrences.entries()) {
      const from = sentenceStartSample(sentenceFixture, word);
      expect(from).toBe(index < 2 ? 0 : 500);
      const steps = buildPlayback(sentenceFixture, mode, states, from);
      expect(steps[0]).toMatchObject({ channel: 'narration', startSample: from });
      if (index >= 2) {
        expect(steps.some(step => step.occurrenceId === 'cat1')).toBe(false);
      }
      if (mode.id !== 'introduction') expect(steps.some(step => step.occurrenceId === 'cat2')).toBe(true);
    }
  });
  it('listens to the entire original narration without requesting word audio', () => {
    const steps = buildPlayback(fixture, DEFAULT_MODES[0], {});
    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({ asset: fixture.narration, startSample: 0, endSample: 1000 });
  });
  it('practices only the chosen occurrence, not every identical spelling', () => {
    const steps = buildPlayback(fixture, DEFAULT_MODES[1], { 'release-a:cat2': 'LEARNING' });
    expect(steps.filter(s => s.occurrenceId).map(s => s.asset.id)).toEqual(Array(5).fill('audio-a'));
    expect(steps.filter(s => s.channel === 'narration').map(s => [s.startSample, s.endSample])).toEqual([[0, 1000]]);
    expect(steps.filter(s => s.occurrenceId).map(s => [s.startSample, s.endSample])).toEqual(Array(5).fill([600, 1000]));
  });
  it('never includes unselected or learned occurrences in practice', () => {
    const steps = buildPlayback(fixture, DEFAULT_MODES[1], { 'release-a:a1': 'LEARNING', 'release-a:cat1': 'LEARNED' });
    expect(steps.some(s => s.occurrenceId)).toBe(false);
  });
  it('uses the complete saved vocabulary recording for phrase drills while keeping narration boundaries', () => {
    const shared = { ...fixture, occurrences: fixture.occurrences.map(word => word.id === 'cat1' ? { ...word, text: 'bus stop', learning: {
      ...word.learning!, clipSource: 'VOCABULARY' as const, clip: { ...word.learning!.clip, id: 'shared-phrase', frameCount: 734 },
    } } : word) };
    const steps = buildPlayback(shared, DEFAULT_MODES[1], { 'release-a:cat1': 'LEARNING' });
    const drills = steps.filter(step => step.occurrenceId === 'cat1');
    expect(drills).toHaveLength(5);
    expect(drills.every(step => step.asset.id === 'shared-phrase' && step.startSample === 0 && step.endSample === 734)).toBe(true);
    expect(steps[0]).toMatchObject({ asset: fixture.narration, startSample: 0, endSample: 450 });
    expect(steps[steps.indexOf(drills.at(-1)!) + 1]).toMatchObject({ asset: fixture.narration, startSample: 450 });
    expect(steps.at(-1)).toMatchObject({ asset: fixture.narration, endSample: 1000 });
  });
  it('does not build a continuous playback plan for Reading, even with legacy repetition settings', () => {
    const mode = { ...DEFAULT_MODES[2], unknownWordRepetitions: 5, sentenceRepetitions: 2, repeatSentenceWhenUnknownCountAtLeast: 1 };
    expect(buildPlayback(fixture, mode, { 'release-a:cat1': 'LEARNING' })).toEqual([]);
  });
  it('resumes narration without replaying earlier words', () => {
    expect(buildPlayback(fixture, DEFAULT_MODES[0], {}, 500)[0].startSample).toBe(500);
    expect(buildPlayback(fixture, DEFAULT_MODES[1], { 'release-a:cat1': 'LEARNING' }, 500).some(s => s.occurrenceId)).toBe(false);
  });
  it.each([1, 3, 5, 20])('plays each practice clip exactly %i times after its natural narration occurrence', count => {
    const steps = buildPlayback(fixture, { ...DEFAULT_MODES[1], unknownWordRepetitions: count }, { 'release-a:cat1': 'LEARNING' });
    const drills = steps.filter(s => s.occurrenceId === 'cat1');
    expect(drills).toHaveLength(count);
    expect(drills.every(s => s.channel === 'drill' && s.asset.id === fixture.narration.id && s.startSample === 100 && s.endSample === 450)).toBe(true);
    expect(drills.filter(s => s.pauseBefore)).toHaveLength(1);
    expect(drills.every(s => s.pauseAfter)).toBe(true);
    expect(steps[0]).toMatchObject({ channel: 'narration', startSample: 0, endSample: 450 });
    expect(steps.slice(1, -1)).toEqual(drills);
    expect(drills.every(s => s.narrationSample === 450)).toBe(true);
    expect(steps.at(-1)).toMatchObject({ channel: 'narration', startSample: 450, endSample: 1000 });
  });
  it('keeps every original narration sample exactly once in practice', () => {
    const steps = buildPlayback(fixture, DEFAULT_MODES[1], { 'release-a:cat1': 'LEARNING', 'release-a:cat2': 'LEARNING' });
    const narration = steps.filter(s => s.channel === 'narration');
    expect(narration[0].startSample).toBe(0);
    expect(narration[narration.length - 1].endSample).toBe(fixture.narration.frameCount);
    for (let i = 1; i < narration.length; i++) expect(narration[i].startSample).toBe(narration[i - 1].endSample);
  });
  it('preserves the opening consonant when the first word in the text is selected', () => {
    const text = { ...fixture, occurrences: fixture.occurrences.map((o, i) => i ? o : {
      ...o, startSample: 30, learning: { ...fixture.occurrences[1].learning!, cutStartSample: 0, cutEndSample: 150 },
    }) };
    const steps = buildPlayback(text, DEFAULT_MODES[1], { 'release-a:a1': 'LEARNING' });
    expect(steps[0]).toMatchObject({ channel: 'narration', startSample: 0, endSample: 150 });
    expect(steps[1]).toMatchObject({ channel: 'drill', occurrenceId: 'a1', startSample: 0 });
  });
  it('does not move narration backward when starting inside a word lead-in', () => {
    const steps = buildPlayback(fixture, DEFAULT_MODES[1], { 'release-a:cat1': 'LEARNING' }, 175);
    expect(steps[0]).toMatchObject({ channel: 'narration', startSample: 175, endSample: 450 });
    expect(steps[1]).toMatchObject({ channel: 'drill', startSample: 100, narrationSample: 450 });
    expect(steps.filter(s => s.channel === 'narration')[0].startSample).toBe(175);
  });
  it('reads adjacent learning words once each before their own repeats', () => {
    const text = { ...fixture, occurrences: fixture.occurrences.map(o => o.id === 'a2' ? {
      ...o, learning: { ...fixture.occurrences[1].learning!, cutStartSample: 450, cutEndSample: 650 },
    } : o) };
    const steps = buildPlayback(text, { ...DEFAULT_MODES[1], unknownWordRepetitions: 2 }, {
      'release-a:cat1': 'LEARNING', 'release-a:a2': 'LEARNING',
    });
    expect(steps.slice(0, 7).map(s => [s.channel, s.occurrenceId ?? null, s.startSample, s.endSample])).toEqual([
      ['narration', null, 0, 450], ['drill', 'cat1', 100, 450], ['drill', 'cat1', 100, 450],
      ['narration', null, 450, 650], ['drill', 'a2', 400, 650], ['drill', 'a2', 400, 650],
      ['narration', null, 650, 1000],
    ]);
  });
});
