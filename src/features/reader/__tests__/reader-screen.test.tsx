import React from 'react';
import { Animated, Dimensions, ScrollView, StyleSheet } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import type { AppSettings } from '@/src/types/domain';
import { ReaderScreen } from '../reader-screen';
import { DEFAULT_MODES, readingTapSteps, type PlaybackStep } from '../model';
import type { PlaybackState } from '../sentence-playback';
import { saveReaderChange } from '../state-store';
import { sentenceFixture } from '../testing/fixture';
import type { ReaderResponse } from '../types';
import { apiClient } from '@/src/shared/api/client';
import { palette } from '@/src/shared/theme';

jest.mock('expo-router', () => ({ useRouter: () => ({ replace: jest.fn() }), useFocusEffect: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: jest.requireActual('react-native').View,
  useSafeAreaInsets: () => ({ top: 20, right: 0, bottom: 16, left: 0 }),
}));
jest.mock('@/src/shared/auth/session-context', () => ({ useSession: () => mockSession }));
jest.mock('@/src/shared/api/client', () => ({ apiClient: { activateLessonVocabulary: jest.fn() } }));
jest.mock('../use-resource', () => ({ useResource: () => ({ value: mockResource, loading: false, error: null }) }));
jest.mock('../use-playback', () => ({ usePlayback: () => mockAudio }));
jest.mock('../sync-notice', () => ({ SyncNotice: () => null }));
jest.mock('../state-store', () => ({
  pendingReaderChanges: jest.fn(async () => []), saveReaderChange: jest.fn(async () => undefined),
  flushReaderChanges: jest.fn(async () => undefined), readerTimestamp: () => '2026-10-15T00:00:00.000Z',
}));

const mockSession = { token: 'test-token', user: { id: 'test-user' } };
const response: ReaderResponse = {
  publicationId: 'test-publication',
  manifest: { schemaVersion: 2, lessonId: 'test-lesson', title: 'Test', description: null, texts: [sentenceFixture] },
  words: [{ textReleaseId: 'release-a', occurrenceId: 'cat2', status: 'LEARNING', clientUpdatedAt: '' }],
  progress: [],
};
const settings: AppSettings = {
  id: 'settings', readingModes: DEFAULT_MODES,
  mainTextFontFamily: 'System', mainTextFontSize: 20,
  translationFontFamily: 'System', translationFontSize: 12, translationFontMinSize: 8, translationFontMaxSize: 12,
  translationLetterSpacingMin: -1, translationLetterSpacingMax: 0,
  wordRepetitionPauseMs: 400, createdAt: '', updatedAt: '',
};
const mockResource = { response, settings };
const mockAudio = {
  heldOccurrenceId: undefined as string | undefined,
  playing: true, loading: false, sample: 100, occurrenceId: null as string | null, repetition: undefined as PlaybackState['repetition'],
  error: null, canResume: false, setSample: jest.fn(),
  play: jest.fn(async (_steps: PlaybackStep[], _pauseMs: number, _publicationId?: string, _sample?: number) => undefined), warm: jest.fn(),
  pause: jest.fn(), stop: jest.fn(), resume: jest.fn(),
};
let renderer: ReactTestRenderer;
const scrollTo = jest.fn();
const button = (property: string, value: string) => renderer.root.findAll(node => node.props[property] === value && typeof node.props.onPress === 'function')[0];
const tapWord = (id: string) => act(async () => {
  const word = button('testID', `reader-word-${id}`);
  expect(word.props.disabled).toBe(false);
  word.props.onPress();
});
const refresh = () => act(async () => renderer.update(<ReaderScreen lessonId="test-lesson" />));

beforeEach(async () => {
  jest.useFakeTimers(); jest.clearAllMocks();
  Object.assign(mockAudio, { playing: true, loading: false, sample: 100, occurrenceId: null, heldOccurrenceId: undefined, repetition: undefined, canResume: false, error: null });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await act(async () => { renderer = create(<ReaderScreen lessonId="test-lesson" />); });
});
afterEach(async () => { await act(async () => renderer.unmount()); jest.restoreAllMocks(); jest.useRealTimers(); });

const layoutPassage = () => act(async () => {
  const layout = (id: string, y: number, height: number) => renderer.root.findByProps({ testID: id }).props.onLayout({ nativeEvent: { layout: { y, height } } });
  layout('reader-scroll', 0, 300);
  layout('reader-page', 20, 800);
  layout('reader-passage', 200, 400);
  layout('reader-word-a1', 0, 40);
  layout('reader-word-cat2', 220, 40);
});
const scrollPassage = (y: number) => act(async () => {
  renderer.root.findByProps({ testID: 'reader-scroll' }).props.onScroll({ nativeEvent: { contentOffset: { y } } });
});
const returnUp = () => button('accessibilityLabel', 'Scroll up to current word');
const returnDown = () => button('accessibilityLabel', 'Scroll down to current word');

it('places the explanation beside the period without shrinking its tap target', async () => {
  const original = mockResource.response;
  try {
    mockResource.response = { ...response, manifest: { ...response.manifest, texts: [{
      ...sentenceFixture, sentences: [{ ...sentenceFixture.sentences[0], explanation: 'Բացատրություն' }, sentenceFixture.sentences[1]],
    }] } };
    await refresh();
    const endWord = renderer.root.findByProps({ testID: 'reader-word-cat1' });
    expect(endWord.findAll(node => node.props.children === '.').length).toBeGreaterThan(0);
    const trigger = button('accessibilityLabel', 'Explain sentence 1');
    expect(StyleSheet.flatten(trigger.props.style({ pressed: false }))).toMatchObject({
      alignItems: 'flex-start', paddingStart: 2, width: 44, minHeight: 44,
    });
  } finally { mockResource.response = original; }
});

it.each(DEFAULT_MODES)('opens explanations only when idle in $displayName without moving or playing the passage', async mode => {
  const original = mockResource.response;
  const explain = () => button('accessibilityLabel', 'Explain sentence 2');
  const close = () => button('accessibilityLabel', 'Close explanation');
  const tap = async () => act(async () => explain().props.onPress({ nativeEvent: { pageX: 180, pageY: 460 } }));
  const explanation = 'Բացատրություն\nSecond line';
  jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
  try {
    expect(explain()).toBeUndefined();
    mockResource.response = { ...response, manifest: { ...response.manifest, texts: [{
      ...sentenceFixture, sentences: [sentenceFixture.sentences[0], { ...sentenceFixture.sentences[1], explanation }],
    }] } };
    await refresh();
    await act(async () => button('accessibilityLabel', `Mode ${mode.displayName}`).props.onPress());
    expect(button('accessibilityLabel', 'Explain sentence 1')).toBeUndefined();
    expect(explain().props.disabled).toBe(true);
    await tap();
    expect(close()).toBeUndefined();
    mockAudio.playing = false; mockAudio.loading = true; await refresh();
    expect(explain().props.disabled).toBe(true);
    await tap();
    expect(close()).toBeUndefined();
    mockAudio.loading = false; mockAudio.canResume = true; await refresh();
    jest.clearAllMocks();
    expect(explain().props.disabled).toBe(false);
    await tap();
    expect(renderer.root.findAll(node => node.props.children === 'A cat!').length).toBeGreaterThan(0);
    expect(renderer.root.findAll(node => node.props.children === explanation).length).toBeGreaterThan(0);
    await act(async () => close().props.onPress());
    expect(close()).toBeUndefined();
    await tap();
    await act(async () => button('testID', 'explanation-backdrop').props.onPress());
    expect(close()).toBeUndefined();
    expect(mockAudio.play).not.toHaveBeenCalled();
    expect(mockAudio.resume).not.toHaveBeenCalled();
    expect(mockAudio.pause).not.toHaveBeenCalled();
    expect(mockAudio.stop).not.toHaveBeenCalled();
    expect(saveReaderChange).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    await tap();
    mockAudio.playing = true; await refresh();
    expect(close()).toBeUndefined();
  } finally { mockResource.response = original; }
});

it('keeps the passage still through narration and repetitions, even after a manual return', async () => {
  jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
  await layoutPassage();
  mockAudio.sample = 750;
  await refresh();
  expect(returnDown()).toBeDefined();
  expect(scrollTo).not.toHaveBeenCalled();
  await act(async () => returnDown().props.onPress());
  expect(scrollTo).toHaveBeenLastCalledWith({ y: 310, animated: true });
  await scrollPassage(310);
  mockAudio.occurrenceId = 'a1';
  mockAudio.repetition = { kind: 'word', label: 'A', index: 2, total: 5, occurrenceId: 'a1' };
  await refresh();
  expect(returnUp()).toBeDefined();
  mockAudio.occurrenceId = null;
  await refresh();
  expect(returnUp()).toBeDefined();
  mockAudio.repetition = undefined;
  await refresh();
  expect(returnUp()).toBeUndefined();
  expect(scrollTo).toHaveBeenCalledTimes(1);
});

it('points toward the current word and hides the arrow when the word is visible', async () => {
  mockAudio.sample = 750;
  await refresh();
  await layoutPassage();
  expect(returnDown().props.children.props.name).toBe('arrow-down');
  const style = StyleSheet.flatten(returnDown().props.style);
  expect(style).toMatchObject({ position: 'absolute', right: expect.any(Number), bottom: expect.any(Number) });
  await scrollPassage(310);
  expect(returnDown()).toBeUndefined();
  expect(returnUp()).toBeUndefined();
  await scrollPassage(500);
  expect(returnUp().props.children.props.name).toBe('arrow-up');
});

it('keeps the same target between spoken words and through trailing silence', async () => {
  await layoutPassage();
  const placeWord = (id: string, y: number) => renderer.root.findByProps({ testID: `reader-word-${id}` })
    .props.onLayout({ nativeEvent: { layout: { y, height: 40 } } });
  await act(async () => { placeWord('cat1', 180); placeWord('a2', 30); });
  for (const sample of [300, 400, 499, 720, 900, 1000]) {
    mockAudio.sample = sample;
    await refresh();
    expect(returnDown()).toBeDefined();
    expect(returnUp()).toBeUndefined();
  }
});

it('holds the arrow through small dock and scroll fluctuations until the whole word is back in view', async () => {
  mockAudio.sample = 750;
  await refresh();
  await layoutPassage();
  // The word ends at 476. Its center is visible at scrollY 170 but its bottom is under the dock.
  for (const y of [170, 176, 177, 174, 178]) {
    await scrollPassage(y);
    expect(returnDown()).toBeDefined();
  }
  await scrollPassage(190);
  expect(returnDown()).toBeUndefined();
  await scrollPassage(176);
  expect(returnDown()).toBeUndefined();
  for (const y of [465, 449, 448, 450]) {
    await scrollPassage(y);
    expect(returnUp()).toBeDefined();
  }
  await scrollPassage(430);
  expect(returnUp()).toBeUndefined();
});

it('returns to the current word on request while paused', async () => {
  jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
  mockAudio.playing = false;
  mockAudio.sample = 750;
  await refresh();
  await layoutPassage();
  await scrollPassage(500);
  expect(scrollTo).not.toHaveBeenCalled();
  await act(async () => returnUp().props.onPress());
  expect(scrollTo).toHaveBeenCalledWith({ y: 310, animated: true });
  expect(mockAudio.play).not.toHaveBeenCalled();
});

it('clears the previous text position when advancing', async () => {
  const original = mockResource.response;
  try {
    mockResource.response = { ...response, manifest: { ...response.manifest, texts: [sentenceFixture, { ...sentenceFixture, textReleaseId: 'release-b' }] } };
    await refresh();
    mockAudio.sample = 750;
    await refresh();
    await layoutPassage();
    await scrollPassage(500);
    expect(returnUp()).toBeDefined();
    await act(async () => button('accessibilityLabel', 'Complete text').props.onPress());
    expect(returnUp()).toBeUndefined();
    expect(returnDown()).toBeUndefined();
    expect(mockAudio.setSample).toHaveBeenLastCalledWith(0);
  } finally { mockResource.response = original; }
});

it('reading disables main playback and plays only a contextual clip for unknown words or the containing sentence', async () => {
  await act(async () => button('accessibilityLabel', 'Mode Reading').props.onPress());
  expect(button('accessibilityLabel', 'Mode Reading').props.accessibilityState.selected).toBe(true);
  expect(button('accessibilityLabel', 'Mode Deep Learning')).toBeUndefined();
  expect(button('accessibilityLabel', 'Listening mode')).toBeUndefined();
  expect(button('accessibilityLabel', 'Mode Practice')).toBeDefined();
  mockAudio.playing = false; await refresh();
  jest.mocked(saveReaderChange).mockClear();
  const mainPlay = renderer.root.findAll(node => node.props.accessibilityLabel === 'Play narration' && node.props.disabled === true)[0];
  expect(mainPlay.props.disabled).toBe(true);
  await act(async () => mainPlay.props.onPress?.());
  expect(mockAudio.play).not.toHaveBeenCalled();
  await tapWord('cat2');
  const unknownClip = mockAudio.play.mock.calls.at(-1);
  expect(unknownClip?.[0]).toEqual([expect.objectContaining({ asset: sentenceFixture.occurrences[3].learning!.clip, startSample: 0, endSample: 350, preview: true })]);
  await tapWord('cat2');
  expect(mockAudio.play.mock.calls.at(-1)).toEqual(unknownClip);
  await tapWord('cat1');
  expect(mockAudio.play.mock.calls.at(-1)?.[0]).toEqual([expect.objectContaining({ asset: sentenceFixture.narration, startSample: 0, endSample: 400, preview: true })]);
  await tapWord('a2');
  expect(mockAudio.play.mock.calls.at(-1)?.[0]).toEqual([expect.objectContaining({ asset: sentenceFixture.narration, startSample: 500, endSample: 900 })]);
  expect(saveReaderChange).not.toHaveBeenCalled();
  expect(button('testID', 'reader-word-cat2').props.accessibilityState.selected).toBe(true);
  mockAudio.sample = 750; await refresh();
  expect(renderer.root.findAll(node => node.props.children === '0:01')).not.toHaveLength(0);
  await act(async () => button('accessibilityLabel', 'Mode Listen').props.onPress());
  expect(mockAudio.setSample).toHaveBeenLastCalledWith(100);
  expect(button('accessibilityLabel', 'Mode Listen').props.accessibilityState.selected).toBe(true);
});

it('reading taps remain contextual while paused/loading and missing sentence audio is harmless', async () => {
  await act(async () => button('accessibilityLabel', 'Mode Reading').props.onPress());
  mockAudio.playing = false; mockAudio.loading = true; await refresh();
  await tapWord('a1');
  expect(mockAudio.play).toHaveBeenCalledTimes(1);
  expect(mockAudio.play.mock.calls[0][0]).toHaveLength(1);
  const original = mockResource.response;
  try {
    mockResource.response = { ...response, manifest: { ...response.manifest, texts: [{ ...sentenceFixture,
      occurrences: sentenceFixture.occurrences.map(o => o.id === 'a1' ? { ...o, sentenceId: 'missing' } : o) }] } };
    await refresh();
    mockAudio.play.mockClear();
    await tapWord('a1');
    expect(mockAudio.play).not.toHaveBeenCalled();
  } finally { mockResource.response = original; }
});

it('does not move the passage to follow contextual audio in reading mode', async () => {
  jest.spyOn(ScrollView.prototype, 'scrollTo').mockImplementation(scrollTo);
  await act(async () => button('accessibilityLabel', 'Mode Reading').props.onPress());
  await layoutPassage();
  mockAudio.sample = 750; await refresh();
  expect(scrollTo).not.toHaveBeenCalled();
});

it('reading tap selects a sentence asset when narration is split and ignores unavailable recordings', () => {
  const asset = { id: 'sentence-2', sha256: 'hash', mimeType: 'audio/wav', byteLength: 804, frameCount: 400, sampleRate: 100 };
  const text = { ...sentenceFixture, narration: { kind: 'sentences' as const, frameCount: 1000, sampleRate: 100 },
    narrationSource: 'SENTENCES' as const, sentences: sentenceFixture.sentences.map(s => s.id === 's2' ? { ...s, asset } : s) };
  expect(readingTapSteps(text, text.occurrences[2], 'NEW')).toEqual([expect.objectContaining({ asset, startSample: 0, endSample: 400, timelineOffset: 500 })]);
  expect(readingTapSteps(text, text.occurrences[0], 'NEW')).toEqual([]);
  expect(readingTapSteps(text, { ...text.occurrences[3], learning: { ...text.occurrences[3].learning!, clip: { ...asset, frameCount: 0 } } }, 'LEARNING'))
    .toEqual([expect.objectContaining({ asset, timelineOffset: 500 })]);
});

it('marks all unmarked lesson words once and keeps individual word controls working afterward', async () => {
  mockAudio.playing = false;
  await refresh();
  jest.mocked(apiClient.activateLessonVocabulary).mockResolvedValue({ activatedCount: 2, words: [
    { textReleaseId: 'release-a', occurrenceId: 'cat1', status: 'LEARNING', clientUpdatedAt: '' },
    { textReleaseId: 'release-a', occurrenceId: 'cat2', status: 'LEARNING', clientUpdatedAt: '' },
  ] });
  await act(async () => button('accessibilityLabel', 'Mark all lesson words as unknown').props.onPress());
  expect(apiClient.activateLessonVocabulary).toHaveBeenCalledWith('test-token', 'test-publication', expect.any(String));
  expect(button('testID', 'reader-word-cat1').props.accessibilityState.selected).toBe(true);
  expect(button('testID', 'reader-word-cat2').props.accessibilityState.selected).toBe(true);
  jest.mocked(saveReaderChange).mockClear();
  await tapWord('cat1');
  expect(button('testID', 'reader-word-cat1').props.accessibilityState.selected).toBe(false);
  expect(saveReaderChange).toHaveBeenCalledWith('test-user', expect.objectContaining({ occurrenceId: 'cat1', status: 'NEW' }));
  await refresh();
  expect(apiClient.activateLessonVocabulary).toHaveBeenCalledTimes(1);
  expect(button('testID', 'reader-word-cat1').props.accessibilityState.selected).toBe(false);
});

it('leaves word choices unchanged when bulk selection fails', async () => {
  mockAudio.playing = false; await refresh();
  jest.mocked(apiClient.activateLessonVocabulary).mockRejectedValue(new Error('Please reconnect and try again.'));
  await act(async () => button('accessibilityLabel', 'Mark all lesson words as unknown').props.onPress());
  expect(button('testID', 'reader-word-cat1').props.accessibilityState.selected).toBe(false);
  expect(renderer.root.findAll(node => node.props.accessibilityRole === 'alert').some(node => node.props.children === 'Please reconnect and try again.')).toBe(true);
});

it('uses the admin names and order while keeping reading behavior tied to its settings ID', async () => {
  const original = mockResource.settings;
  try {
    mockResource.settings = { ...settings, readingModes: settings.readingModes.map((mode, index) => ({
      ...mode, displayName: ['First listen', 'Word practice', 'Read quietly'][index], order: 2 - index,
    })) };
    await refresh();
    const modes = renderer.root.findAll(node => typeof node.props.onPress === 'function'
      && node.props.accessibilityLabel?.startsWith('Mode '));
    expect(modes.map(node => node.props.accessibilityLabel)).toEqual([
      'Mode Read quietly', 'Mode Word practice', 'Mode First listen',
    ]);
    for (const label of ['Read quietly', 'Word practice', 'First listen']) {
      expect(button('accessibilityLabel', `Mode ${label}`).findAll(node => node.props.children === label).length).toBeGreaterThan(0);
    }
    await act(async () => button('accessibilityLabel', 'Mode Read quietly').props.onPress());
    expect(button('accessibilityLabel', 'Seek narration').props.disabled).toBe(true);
    await act(async () => button('accessibilityLabel', 'Mode Word practice').props.onPress());
    await tapWord('a1');
    expect(mockAudio.play.mock.calls.at(-1)![0].some(step => step.repetition?.kind === 'word')).toBe(true);
  } finally { mockResource.settings = original; }
});

it.each(DEFAULT_MODES.slice(0, 2))('jumps forward and backward without changing vocabulary in $id mode', async mode => {
  await act(async () => button('accessibilityLabel', `Mode ${mode.displayName}`).props.onPress());
  // A selected word late in the next sentence seeks to the sentence, not the word.
  await tapWord('cat2');
  const [steps, pauseMs, , from] = mockAudio.play.mock.calls.at(-1)!;
  expect(from).toBe(500);
  expect(pauseMs).toBe(400);
  expect(steps.some(step => step.repetition)).toBe(mode.id !== 'introduction');
  mockAudio.sample = 800;
  await refresh();
  // Words without translations work too, including a jump backward.
  await tapWord('a1');
  expect(mockAudio.play.mock.calls.at(-1)![3]).toBe(0);
  await tapWord('a2');
  expect(mockAudio.play.mock.calls.at(-1)![3]).toBe(500);
  expect(saveReaderChange).not.toHaveBeenCalled();
  expect(button('testID', 'reader-word-cat2').props.accessibilityState.selected).toBe(true);
});

it('accepts word taps during repetitions and while another jump is loading', async () => {
  mockAudio.repetition = { kind: 'word', label: 'cat', index: 2, total: 3 };
  await refresh();
  await tapWord('a2');
  mockAudio.playing = false; mockAudio.loading = true;
  await refresh();
  await tapWord('cat1');
  expect(mockAudio.play.mock.calls.map(call => call[3])).toEqual([500, 0]);
  expect(saveReaderChange).not.toHaveBeenCalled();
});

it('keeps paused word selection and missing-translation feedback', async () => {
  mockAudio.playing = false;
  await refresh();
  jest.mocked(saveReaderChange).mockClear();
  await tapWord('cat1');
  expect(saveReaderChange).toHaveBeenCalledWith('test-user', expect.objectContaining({ kind: 'word', occurrenceId: 'cat1', status: 'LEARNING' }));
  await tapWord('a2');
  expect(renderer.root.findAll(node => node.props.testID === 'missing-translation-a2').length).toBeGreaterThan(0);
  expect(mockAudio.play).not.toHaveBeenCalled();
});

it('turns selected words green immediately while their save is still pending', async () => {
  mockAudio.playing = false; await refresh();
  const color = () => StyleSheet.flatten(renderer.root.findAll(node => node.props.testID === 'reader-word-text-cat1')[0].props.style).color;
  expect(color()).toBe(palette.ink);
  jest.mocked(saveReaderChange).mockImplementationOnce(() => new Promise(() => undefined));
  await tapWord('cat1');
  expect(color()).toBe(palette.primaryStrong);
  expect(button('testID', 'reader-word-cat1').props.accessibilityState.selected).toBe(true);
  await tapWord('cat1');
  expect(color()).toBe(palette.ink);
});

it('holds the practice background at the next word boundary until narration resumes', async () => {
  const background = (id: string) => StyleSheet.flatten(renderer.root.findAll(
    node => node.props.testID === `reader-word-text-${id}`)[0].props.style).backgroundColor;
  mockAudio.sample = 500;
  mockAudio.heldOccurrenceId = 'cat1';
  await refresh();
  expect(background('cat1')).toBe(palette.primarySoft);
  expect(background('a2')).toBeUndefined();

  mockAudio.heldOccurrenceId = undefined;
  await refresh();
  expect(background('cat1')).toBeUndefined();
  expect(background('a2')).toBe(palette.primarySoft);
});

it('highlights the spoken unknown word and its translation red in Listen without pulsing', async () => {
  const animation = jest.spyOn(Animated, 'sequence');
  const color = (id: string) => StyleSheet.flatten(renderer.root.findAll(node => node.props.testID === id)[0].props.style).color;
  mockAudio.sample = 650;
  await refresh();
  expect(color('reader-word-text-cat2')).toBe(palette.primaryStrong);
  expect(color('translation-cat2')).toBe(palette.primaryStrong);

  mockAudio.sample = 700;
  await refresh();
  expect(color('reader-word-text-cat2')).toBe(palette.danger);
  expect(color('translation-cat2')).toBe(palette.danger);
  expect(animation).not.toHaveBeenCalled();

  mockAudio.playing = false;
  await refresh();
  expect(color('reader-word-text-cat2')).toBe(palette.primaryStrong);
  expect(color('translation-cat2')).toBe(palette.primaryStrong);
});

it('uses the configured effect and playback settings by ID even when the modes are renamed and reordered', async () => {
  const original = mockResource.settings;
  const animation = jest.spyOn(Animated, 'sequence').mockReturnValue({ start: jest.fn(), stop: jest.fn(), reset: jest.fn() });
  const color = (id: string) => StyleSheet.flatten(renderer.root.findAll(node => node.props.testID === id)[0].props.style).color;
  try {
    mockResource.settings = { ...settings, readingModes: [
      { ...DEFAULT_MODES[1], displayName: 'Deep Learning', order: 0, unknownWordEffectTypeId: 'color_change',
        unknownWordRepetitions: 7, playbackOrder: 'sentence_first', repeatSentenceAfterWordPractice: false,
        repeatSentenceWhenUnknownCountAtLeast: 1, sentenceRepetitions: 3 },
      { ...DEFAULT_MODES[0], displayName: 'Listen', order: 1, unknownWordEffectTypeId: 'heartbeat' },
      { ...DEFAULT_MODES[2], enabled: false },
    ] };
    await refresh();
    expect(button('accessibilityLabel', 'Mode Reading')).toBeUndefined();
    await act(async () => button('accessibilityLabel', 'Mode Deep Learning').props.onPress());
    await tapWord('cat2');
    const [steps, pauseMs] = mockAudio.play.mock.calls.at(-1)!;
    expect(pauseMs).toBe(400);
    expect(steps.filter(step => step.repetition?.kind === 'word')).toHaveLength(7);
    expect(steps.some(step => step.repetition?.kind === 'sentence')).toBe(false);
    mockAudio.occurrenceId = 'cat2';
    mockAudio.repetition = { kind: 'word', label: 'cat', index: 1, total: 7 };
    await refresh();
    expect(color('reader-word-text-cat2')).toBe(palette.danger);
    expect(color('translation-cat2')).toBe(palette.danger);
    expect(animation).not.toHaveBeenCalled();
    mockAudio.occurrenceId = null;
    mockAudio.repetition = undefined;
    mockAudio.sample = 750;
    await act(async () => button('accessibilityLabel', 'Mode Listen').props.onPress());
    expect(color('translation-cat2')).toBe(palette.primaryStrong);
    expect(animation).toHaveBeenCalledTimes(1);
  } finally { mockResource.settings = original; animation.mockRestore(); }
});

it('pulses the translation on the first natural reading in Practice', async () => {
  const start = jest.fn();
  const animation = jest.spyOn(Animated, 'sequence').mockReturnValue({ start, stop: jest.fn(), reset: jest.fn() });
  try {
    await act(async () => button('accessibilityLabel', 'Mode Practice').props.onPress());
    mockAudio.sample = 650;
    await refresh();
    expect(start).not.toHaveBeenCalled();
    mockAudio.sample = 700;
    await refresh();
    expect(start).toHaveBeenCalledTimes(1);
    mockAudio.sample = 750;
    await refresh();
    expect(start).toHaveBeenCalledTimes(1);
  } finally { animation.mockRestore(); }
});

it('pulses on each word and sentence replay, with no new pulse in a gap or while paused', async () => {
  const start = jest.fn();
  const animation = jest.spyOn(Animated, 'sequence').mockReturnValue({ start, stop: jest.fn(), reset: jest.fn() });
  try {
    await act(async () => button('accessibilityLabel', 'Mode Practice').props.onPress());
    mockAudio.sample = 700;
    await refresh();
    expect(start).toHaveBeenCalledTimes(1);
    mockAudio.occurrenceId = 'cat2';
    mockAudio.repetition = { kind: 'word', label: 'cat', index: 1, total: 2 };
    await refresh();
    expect(start).toHaveBeenCalledTimes(2);
    mockAudio.occurrenceId = null;
    await refresh();
    expect(start).toHaveBeenCalledTimes(2);
    mockAudio.occurrenceId = 'cat2';
    mockAudio.repetition = { ...mockAudio.repetition, index: 2 };
    await refresh();
    expect(start).toHaveBeenCalledTimes(3);
    mockAudio.occurrenceId = null;
    mockAudio.repetition = { kind: 'sentence', label: 'Sentence 2', index: 1, total: 2 };
    await refresh();
    expect(start).toHaveBeenCalledTimes(4);
    mockAudio.repetition = { ...mockAudio.repetition, index: 2 };
    await refresh();
    expect(start).toHaveBeenCalledTimes(5);
    mockAudio.playing = false;
    await refresh();
    mockAudio.sample = 750;
    await refresh();
    expect(start).toHaveBeenCalledTimes(5);
  } finally { animation.mockRestore(); }
});

it('applies reader fonts, line heights and both gaps while fitting measured translations', async () => {
  const original = mockResource.settings;
  try {
    mockResource.settings = { ...settings, mainTextFontFamily: 'reader-main', mainTextFontId: 'main', mainTextFontSize: 24, mainTextLineHeight: 1.5,
      translationFontFamily: 'reader-armenian', translationFontId: 'armenian', translationFontMaxSize: 20,
      translationLineHeight: 1.6, translationGap: 7, readingRowGap: 13 };
    await refresh();
    const node = (id: string) => renderer.root.findAll(item => item.props.testID === id)[0];
    const fontScale = Dimensions.get('window').fontScale;
    const translationHeight = Math.ceil(32 * fontScale);
    expect(StyleSheet.flatten(node('reader-word-text-cat2').props.style)).toMatchObject({ fontFamily: 'reader-main', fontSize: 24, lineHeight: 36 });
    expect(StyleSheet.flatten(node('reader-row-gap-cat2').props.style)).toMatchObject({ marginBottom: 13 });
    expect(StyleSheet.flatten(node('reader-translation-gap-cat2').props.style)).toMatchObject({ paddingTop: translationHeight + 7 });
    await act(async () => {
      node('reader-word-text-cat2').props.onLayout({ nativeEvent: { layout: { width: 80 } } });
      node('measure-translation-cat2').props.onLayout({ nativeEvent: { layout: { width: 30 } } });
    });
    expect(StyleSheet.flatten(node('translation-cat2').props.style)).toMatchObject({ fontFamily: 'reader-armenian', fontSize: 20, minHeight: translationHeight, lineHeight: translationHeight / fontScale });
  } finally {
    mockResource.settings = original;
  }
});

it('keeps the complete translation on one line above its word, even on a narrow screen', async () => {
  const node = (id: string) => renderer.root.findAll(item => item.props.testID === id)[0];
  await act(async () => {
    node('reader-word-text-cat2').props.onLayout({ nativeEvent: { layout: { width: 24 } } });
    node('measure-translation-cat2').props.onLayout({ nativeEvent: { layout: { width: 1200 } } });
  });
  const label = node('translation-cat2');
  const labelStyle = StyleSheet.flatten(label.props.style);
  expect(label.props.children).toBe('երկրորդ կատու');
  expect(label.props.numberOfLines).toBe(1);
  expect(labelStyle.height).toBeUndefined();
  expect(labelStyle.width).toBeLessThanOrEqual(Dimensions.get('window').width - 40);
  expect(StyleSheet.flatten(node('reader-translation-gap-cat2').props.style).minWidth).toBe(labelStyle.width);
  const fontScale = Dimensions.get('window').fontScale;
  expect(StyleSheet.flatten(node('reader-translation-gap-cat2').props.style).paddingTop).toBe(Math.ceil(16 * fontScale) + 2);
  expect(labelStyle.fontSize).toBeLessThan(settings.translationFontMinSize);
});
