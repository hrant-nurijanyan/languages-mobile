import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { WordsScreen } from '../words-screen';
import { saveReaderChanges } from '../state-store';
import { fixture } from '../testing/fixture';
import type { ReaderWord } from '../types';
import type { PlaybackStep } from '../model';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }),
  useLocalSearchParams: () => mockParams,
  useFocusEffect: (callback: () => void | (() => void)) => { jest.requireActual<typeof React>('react').useEffect(callback, [callback]); },
}));
jest.mock('@/src/shared/auth/session-context', () => ({ useSession: () => mockSession }));
jest.mock('@/src/shared/api/client', () => ({ apiClient: { getWords: jest.fn() } }));
jest.mock('@/src/shared/ui/screen-container', () => ({ ScreenContainer: ({ children }: { children: React.ReactNode }) => children }));
jest.mock('../use-resource', () => ({ useResource: () => ({ value: mockResource, loading: false, error: null }) }));
jest.mock('../use-playback', () => ({ usePlayback: (...args: unknown[]) => { mockPlaybackArgs(...args); return mockAudio; } }));
jest.mock('../sync-notice', () => ({ SyncNotice: () => null }));
jest.mock('../state-store', () => ({
  pendingReaderChanges: jest.fn(async () => []), flushReaderChanges: jest.fn(async () => undefined),
  saveReaderChanges: jest.fn(async () => undefined), readerTimestamp: () => '2026-12-20T12:00:00.000Z',
}));

const mockSession = { token: 'token', user: { id: 'user' } };
let mockParams: { textReleaseId?: string } = {};
const makeWord = (id: string, index: number, release = 'release-a'): ReaderWord => ({
  publicationId: `pub-${release}`, lessonId: 'lesson', lessonTitle: 'Garden', textReleaseId: release,
  occurrence: { ...fixture.occurrences[index], id, text: id }, sentence: fixture.text, status: 'LEARNING',
});
const mockWords = [makeWord('later', 3), makeWord('first', 1), makeWord('another', 1, 'release-b')];
const mockResource = { words: mockWords };
const mockCancel = jest.fn(), mockPlaybackArgs = jest.fn();
const mockAudio = { playing: false, loading: false, error: null, play: jest.fn(async () => undefined),
  stop: jest.fn(), warm: jest.fn(), preload: jest.fn((_plans: PlaybackStep[][]) => mockCancel) };
let renderer: ReactTestRenderer;
const buttons = () => renderer.root.findAll(node => typeof node.props.onPress === 'function');
const button = (label: string) => buttons().find(node => node.props.accessibilityLabel === label)!;
const order = () => buttons().filter(node => /^Play word /.test(node.props.accessibilityLabel ?? '')).map(node => node.props.accessibilityLabel);
const render = () => act(async () => { renderer = create(<WordsScreen />); });
const refresh = () => act(async () => renderer.update(<WordsScreen />));
beforeEach(() => {
  jest.clearAllMocks(); mockParams = { textReleaseId: 'release-a' };
  Object.assign(mockAudio, { playing: false, loading: false, error: null });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => { await act(async () => renderer?.unmount()); mockResource.words = mockWords; });

it('reveals every meaning in full and lets the learner correct one answer for all duplicates', async () => {
  const duplicate = makeWord('again', 3);
  const long = 'նրա նյարդերին ազդում էր, նյարդայնացնում էր նրան';
  duplicate.occurrence = { ...duplicate.occurrence, text: 'FIRST', learning: {
    ...duplicate.occurrence.learning!, translations: [{ languageCode: 'hy', translation: long }],
  } };
  mockResource.words = [...mockWords, duplicate];
  await render();
  expect(order()).toEqual(['Play word first', 'Play word later']);
  const meaning = () => renderer.root.findAll(node => node.props.children === `կատու\n${long}`);
  expect(meaning()).toHaveLength(0);
  await act(async () => button('Reveal Armenian translation for first').props.onPress());
  expect(meaning().length).toBeGreaterThan(0);
  expect(meaning()[0].props.numberOfLines).toBeUndefined();
  await act(async () => button('I remember first').props.onPress());
  expect(button('I remember first').props.accessibilityState.selected).toBe(true);
  expect(saveReaderChanges).toHaveBeenCalledWith('user', ['first', 'again'].map(occurrenceId =>
    expect.objectContaining({ kind: 'word', occurrenceId, textReleaseId: 'release-a', publicationId: 'pub-release-a', status: 'LEARNED' })));
  await act(async () => button('Shuffle words').props.onPress());
  expect(meaning()).toHaveLength(0);
  expect(button('I remember first').props.accessibilityState.selected).toBe(true);
  await act(async () => button("I don't remember first").props.onPress());
  expect(button('I remember first').props.accessibilityState.selected).toBe(false);
  expect(button("I don't remember first").props.accessibilityState.selected).toBe(true);
  expect(saveReaderChanges).toHaveBeenLastCalledWith('user', ['first', 'again'].map(occurrenceId =>
    expect.objectContaining({ occurrenceId, status: 'LEARNING' })));
  expect(mockAudio.play).not.toHaveBeenCalled();
});

it('opens in text order, prepares only this text, and resets revealed meanings when shuffled', async () => {
  await render();
  expect(order()).toEqual(['Play word first', 'Play word later']);
  expect(mockPlaybackArgs).toHaveBeenLastCalledWith('token', 'user', 'pub-release-a');
  expect(mockAudio.preload.mock.calls.at(-1)![0].flat().map((step: any) => step.occurrenceId)).toEqual(['first', 'later']);
  const visibleTranslation = () => renderer.root.findAll(node => node.props.children === 'կատու');
  expect(visibleTranslation()).toHaveLength(0);
  await act(async () => button('Reveal Armenian translation for first').props.onPress());
  expect(button('Hide Armenian translation for first')).toBeDefined();
  expect(visibleTranslation().length).toBeGreaterThan(0);
  await act(async () => button('Hide Armenian translation for first').props.onPress());
  expect(visibleTranslation()).toHaveLength(0);
  await act(async () => button('Reveal Armenian translation for first').props.onPress());
  await act(async () => button('Shuffle words').props.onPress());
  expect(order()).toEqual(['Play word later', 'Play word first']);
  expect(button('Reveal Armenian translation for first')).toBeDefined();
  expect(visibleTranslation()).toHaveLength(0);
  await act(async () => button('Restore text order').props.onPress());
  expect(order()).toEqual(['Play word first', 'Play word later']);
});

it('restarts the same word while it is playing and after it ends', async () => {
  await render();
  await act(async () => button('Play word first').props.onPress());
  mockAudio.playing = true; await refresh();
  await act(async () => button('Replay word first').props.onPress());
  expect(mockAudio.play).toHaveBeenCalledTimes(2);
  mockAudio.playing = false; await refresh();
  await act(async () => button('Play word first').props.onPress());
  expect(mockAudio.play).toHaveBeenCalledTimes(3);
});

it('lets a second tap retry the same word while its audio is loading', async () => {
  await render();
  await act(async () => button('Play word first').props.onPress());
  mockAudio.loading = true; await refresh();
  await act(async () => button('Loading word first').props.onPress());
  expect(mockAudio.play).toHaveBeenCalledTimes(2);
  expect(mockAudio.play.mock.calls[1]).toEqual(mockAudio.play.mock.calls[0]);
});

it('cancels preloading and resets order when switching texts', async () => {
  await render();
  await act(async () => button('Shuffle words').props.onPress());
  mockParams = { textReleaseId: 'release-b' }; await refresh();
  expect(mockCancel).toHaveBeenCalled();
  expect(mockPlaybackArgs).toHaveBeenLastCalledWith('token', 'user', 'pub-release-b');
  expect(order()).toEqual(['Play word another']);
  expect(button('Shuffle words').props.disabled).toBe(true);
  expect(button('Restore text order')).toBeUndefined();
});
