import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { apiClient } from '@/src/shared/api/client';
import { useSession } from '@/src/shared/auth/session-context';
import { controlSize, layout, motion, palette, radii, spacing, typography } from '@/src/shared/theme';
import { ScreenContainer } from '@/src/shared/ui/screen-container';
import { wordKey } from './model';
import { flushReaderChanges, pendingReaderChanges, readerTimestamp, saveReaderChanges } from './state-store';
import { SyncNotice } from './sync-notice';
import type { ReaderWord, WordStatus } from './types';
import { ResourceState, ui } from './ui';
import { usePlayback } from './use-playback';
import { useResource } from './use-resource';
import { buildWordLibrary, shuffleLibraryWords, wordPlayback, type LibraryWord } from './word-library';

type Answer = 'LEARNED' | 'LEARNING';

function RecallButton({ word, status, selected, onReview }: {
  word: LibraryWord;
  status: Answer;
  selected: boolean;
  onReview: (word: LibraryWord, status: Answer) => void;
}) {
  const remembered = status === 'LEARNED';
  const icon = remembered ? 'thumbs-up' : 'thumbs-down';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${remembered ? 'I remember' : "I don't remember"} ${word.occurrence.text}`}
      accessibilityState={{ selected }}
      onPress={() => onReview(word, status)}
      style={({ pressed }) => [styles.thumb, pressed && styles.pressed]}>
      <View style={[styles.badge, remembered ? styles.yes : styles.no, selected && (remembered ? styles.selectedYes : styles.selectedNo)]}>
        <Ionicons accessible={false} name={selected ? icon : `${icon}-outline`} size={20}
          color={selected ? palette.surface : remembered ? palette.primaryStrong : palette.accentStrong} />
      </View>
    </Pressable>
  );
}

async function loadWords(token: string) {
  await flushReaderChanges();
  return apiClient.getWords(token);
}

export function WordsScreen() {
  const { token, user } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ textReleaseId?: string | string[] }>();
  const selectedReleaseId = Array.isArray(params.textReleaseId)
    ? params.textReleaseId[0]
    : params.textReleaseId;
  const resource = useResource(loadWords);
  const { width, fontScale } = useWindowDimensions();
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [overrides, setOverrides] = useState<Record<string, WordStatus>>({});
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [requestedWord, setRequestedWord] = useState<string | null>(null);
  const [shuffled, setShuffled] = useState<{ releaseId: string; keys: string[] } | null>(null);

  useEffect(() => {
    if (!user) return;
    let active = true;
    void pendingReaderChanges(user.id).then(changes => {
      if (!active) return;
      setOverrides(Object.fromEntries(changes.flatMap(change => change.kind === 'word'
        ? [[wordKey(change.textReleaseId, change.occurrenceId), change.status]]
        : [])));
    });
    return () => { active = false; };
  }, [resource.value, user]);

  const library = useMemo(
    () => buildWordLibrary(resource.value?.words ?? [], overrides),
    [overrides, resource.value?.words],
  );
  const selectedText = library.find(text => text.textReleaseId === selectedReleaseId);
  const audio = usePlayback(token ?? '', user?.id ?? '', selectedText?.publicationId ?? '');
  const stop = audio.stop;
  useFocusEffect(useCallback(() => { setAnswers({}); }, []));
  useEffect(() => {
    setRevealed({}); setShuffled(null); setRequestedWord(null); setAnswers({}); stop();
  }, [selectedReleaseId, selectedText?.publicationId, stop, user?.id]);
  const isShuffled = shuffled?.releaseId === selectedReleaseId;
  const displayedWords = useMemo(() => {
    const words = selectedText?.words ?? [];
    if (!shuffled || shuffled.releaseId !== selectedReleaseId) return words;
    const order = new Map(shuffled.keys.map((key, index) => [key, index]));
    return [...words].sort((a, b) => (order.get(wordKey(a.textReleaseId, a.occurrence.id)) ?? Infinity)
      - (order.get(wordKey(b.textReleaseId, b.occurrence.id)) ?? Infinity));
  }, [selectedText, selectedReleaseId, shuffled]);
  const plans = useMemo(() => selectedText?.words.map(wordPlayback) ?? [], [selectedText]);
  const preload = audio.preload, warm = audio.warm;
  useFocusEffect(useCallback(() => preload(plans), [plans, preload]));
  useFocusEffect(useCallback(() => {
    const current = Math.max(0, displayedWords.findIndex(word => wordKey(word.textReleaseId, word.occurrence.id) === requestedWord));
    const nearby = [...displayedWords.slice(current), ...displayedWords.slice(0, current)].slice(0, 3);
    warm(nearby.map(wordPlayback));
  }, [displayedWords, requestedWord, warm]));

  const openText = (textReleaseId: string) => {
    router.push({ pathname: '/(tabs)/vocabulary', params: { textReleaseId } });
  };
  const closeText = () => router.replace('/(tabs)/vocabulary');

  const review = (word: LibraryWord, status: Answer) => {
    const key = wordKey(word.textReleaseId, word.occurrence.id);
    if (!user || answers[key] === status) return;
    // Keep the row in place until the next visit so a tap can be corrected.
    setAnswers(current => ({ ...current, [key]: status }));
    const clientUpdatedAt = readerTimestamp();
    void saveReaderChanges(user.id, word.occurrenceIds.map(occurrenceId => ({
      kind: 'word', publicationId: word.publicationId, textReleaseId: word.textReleaseId,
      occurrenceId, status, clientUpdatedAt,
    })));
  };

  const playWord = (word: ReaderWord) => {
    const key = wordKey(word.textReleaseId, word.occurrence.id);
    const steps = wordPlayback(word);
    if (!steps.length) return;

    setRequestedWord(key);
    void audio.play(steps, 0, word.publicationId);
  };
  const changeOrder = (shuffle: boolean) => {
    audio.stop(); setRequestedWord(null); setRevealed({});
    setShuffled(shuffle && selectedReleaseId ? { releaseId: selectedReleaseId,
      keys: shuffleLibraryWords(displayedWords).map(word => wordKey(word.textReleaseId, word.occurrence.id)) } : null);
  };

  const textWidth = Math.min(width - layout.phoneGutter * 2, layout.tabletMaxWidth);
  const translationWidth = (textWidth - reviewWidth) / 2 - 2 * spacing[2];
  return (
    <ScreenContainer scroll maxWidth={layout.tabletMaxWidth}>
      <View style={styles.screen}>
        <ResourceState {...resource}>
          {selectedReleaseId && selectedText ? (
            <>
              <Pressable
                accessibilityLabel="Back to Library"
                accessibilityRole="button"
                onPress={closeText}
                style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}>
                <Ionicons name="arrow-back" size={19} color={palette.primaryStrong} />
                <Text style={styles.backLabel}>Library</Text>
              </Pressable>

              <View style={styles.detailHeader}>
                <Text accessibilityRole="header" style={styles.detailTitle}>{selectedText.title}</Text>
                <Text style={ui.subtitle}>Tap a word to listen. Thumbs up marks it learned for your next visit. Thumbs down keeps it in practice.</Text>
              </View>

              <View style={styles.orderRow}>
                <Text accessibilityLiveRegion="polite" style={styles.orderLabel}>{isShuffled ? 'Shuffled' : 'Text order'}</Text>
                <View style={styles.orderActions}>
                  {isShuffled ? <Pressable accessibilityRole="button" accessibilityLabel="Restore text order" onPress={() => changeOrder(false)}
                    style={({ pressed }) => [styles.orderButton, pressed && styles.pressed]}>
                    <Ionicons name="list-outline" size={18} color={palette.primaryStrong} accessible={false} />
                    <Text style={styles.orderButtonLabel}>Text order</Text>
                  </Pressable> : null}
                  <Pressable accessibilityRole="button" accessibilityLabel="Shuffle words" disabled={displayedWords.length < 2}
                    onPress={() => changeOrder(true)} style={({ pressed }) => [styles.orderButton,
                      displayedWords.length < 2 && styles.disabledButton, pressed && styles.pressed]}>
                    <Ionicons name="shuffle-outline" size={18} color={palette.primaryStrong} accessible={false} />
                    <Text style={styles.orderButtonLabel}>Shuffle</Text>
                  </Pressable>
                </View>
              </View>

              {audio.error ? <Text accessibilityRole="alert" style={ui.notice}>{audio.error}</Text> : null}

              <View style={styles.wordList}>
                <View style={styles.columnHeadings}>
                  <Text style={styles.columnTitle}>English</Text>
                  <Text style={[styles.columnTitle, styles.question]}>Remember?</Text>
                  <Text style={[styles.columnTitle, styles.right]}>Armenian</Text>
                </View>
                {displayedWords.map((word, index) => {
                  const key = wordKey(word.textReleaseId, word.occurrence.id);
                  const isRevealed = !!revealed[key];
                  const isPlaying = requestedWord === key && (audio.playing || audio.loading);
                  const isLoading = isPlaying && audio.loading;
                  const translation = word.meanings.join('\n') || '—';
                  // Longer meanings get the full row. Both layouts wrap without a line limit.
                  const expanded = isRevealed && (word.meanings.length > 1 || translation.length * 11 * fontScale > translationWidth);
                  const toggle = () => setRevealed(current => ({ ...current, [key]: !current[key] }));
                  const answer = answers[key];
                  return (
                    <View
                      key={key}
                      style={index === displayedWords.length - 1 ? undefined : styles.divider}>
                      <View style={styles.wordRow}>
                        <Pressable
                          accessibilityLabel={`${isLoading ? 'Loading' : isPlaying ? 'Replay' : 'Play'} word ${word.occurrence.text}`}
                          accessibilityRole="button"
                          disabled={!word.occurrence.learning?.clip}
                          onPress={() => playWord(word)}
                          style={({ pressed }) => [styles.wordSide, pressed && styles.pressed]}>
                          <Text style={[styles.englishWord, width < 360 && styles.narrowWord, isPlaying && styles.playingWord]}>{word.occurrence.text}</Text>
                          <Ionicons name={isLoading ? 'hourglass-outline' : isPlaying ? 'volume-high' : 'volume-medium-outline'} size={17} color={isPlaying ? palette.primary : palette.inkMuted} accessible={false} />
                        </Pressable>

                        <View style={styles.answers}>
                          <RecallButton word={word} status="LEARNED" selected={answer === 'LEARNED'} onReview={review} />
                          <RecallButton word={word} status="LEARNING" selected={answer === 'LEARNING'} onReview={review} />
                        </View>
                        <Pressable
                          accessibilityLabel={`${isRevealed ? 'Hide' : 'Reveal'} Armenian translation for ${word.occurrence.text}`}
                          accessibilityRole="button"
                          accessibilityState={{ expanded: isRevealed }}
                          accessibilityValue={isRevealed && !expanded ? { text: translation } : undefined}
                          onPress={toggle}
                          style={({ pressed }) => [styles.translationSide, pressed && styles.pressed]}>
                          {isRevealed && !expanded ? <Text style={styles.translation}>{translation}</Text>
                            : <View style={styles.translationCover}>
                                <Ionicons name={expanded ? 'eye-off-outline' : 'eye-outline'} size={16} color={palette.primaryStrong} accessible={false} />
                                <Text style={styles.revealLabel}>{expanded ? 'Hide' : 'Reveal'}</Text>
                              </View>}
                        </Pressable>
                      </View>
                      {expanded ? <Text accessibilityLiveRegion="polite" style={[styles.translation, styles.fullMeaning]}>{translation}</Text> : null}
                    </View>
                  );
                })}
              </View>
              <SyncNotice />
            </>
          ) : selectedReleaseId ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyTitle}>This text is no longer in your library</Text>
              <Text style={ui.subtitle}>It may no longer contain words marked as unknown.</Text>
              <Pressable accessibilityRole="button" onPress={closeText} style={styles.returnButton}>
                <Text style={styles.returnLabel}>Return to Library</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.libraryHeader}>
                <Text accessibilityRole="header" style={ui.title}>Your texts</Text>
              </View>
              <SyncNotice />
              {!library.length ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyTitle}>No texts here yet</Text>
                  <Text style={ui.subtitle}>Words you mark as unknown while listening will appear inside their text.</Text>
                </View>
              ) : (
                <View style={styles.textList}>
                  {library.map(text => (
                    <Pressable
                      key={text.textReleaseId}
                      accessibilityLabel={`Open ${text.title}`}
                      accessibilityRole="button"
                      onPress={() => openText(text.textReleaseId)}
                      style={({ pressed }) => [styles.textCard, pressed && styles.textCardPressed]}>
                      <View style={styles.textInfo}>
                        <Text style={styles.textTitle}>{text.title}</Text>
                        <Text style={styles.wordCount}>{text.words.length} {text.words.length === 1 ? 'word' : 'words'}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={20} color={palette.primary} accessible={false} />
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}
        </ResourceState>
      </View>
    </ScreenContainer>
  );
}

const reviewWidth = controlSize.standard * 2;
const styles = StyleSheet.create({
  screen: {
    gap: spacing[6],
    paddingTop: spacing[3],
  },
  libraryHeader: {
    gap: spacing[2],
    paddingBottom: spacing[1],
  },
  textList: {
    gap: spacing[3],
  },
  textCard: {
    alignItems: 'center',
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    gap: spacing[4],
    justifyContent: 'space-between',
    minHeight: 72,
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[5],
  },
  textCardPressed: {
    backgroundColor: palette.surfaceSubtle,
    borderColor: palette.borderStrong,
  },
  textTitle: {
    color: palette.ink,
    ...typography.cardTitle,
  },
  textInfo: { flex: 1, gap: spacing[2] },
  wordCount: { color: palette.inkMuted, ...typography.caption },
  backButton: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    flexDirection: 'row',
    gap: spacing[2],
    minHeight: controlSize.standard,
    paddingRight: spacing[3],
  },
  backLabel: {
    color: palette.primaryStrong,
    fontSize: 16,
    fontWeight: '600',
  },
  pressed: {
    opacity: motion.pressedOpacity,
  },
  detailHeader: {
    gap: spacing[2],
  },
  detailTitle: {
    color: palette.ink,
    ...typography.screenTitle,
  },
  orderRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  orderLabel: { color: palette.inkMuted, ...typography.caption },
  orderActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  orderButton: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing[2], minHeight: controlSize.standard,
    paddingHorizontal: spacing[3], borderRadius: radii.md, borderWidth: 1, borderColor: palette.borderStrong, backgroundColor: palette.surface },
  orderButtonLabel: { color: palette.primaryStrong, fontSize: 14, fontWeight: '600' },
  disabledButton: { opacity: 0.45 },
  wordList: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: radii.xl,
    borderWidth: 1,
    overflow: 'hidden',
  },
  columnHeadings: { flexDirection: 'row', alignItems: 'center', backgroundColor: palette.surfaceSubtle, paddingVertical: spacing[3] },
  columnTitle: { flex: 1, color: palette.inkMuted, ...typography.caption, paddingHorizontal: spacing[2] },
  question: { flex: 0, width: reviewWidth, textAlign: 'center', paddingHorizontal: 0 },
  right: { textAlign: 'right' },
  answers: { width: reviewWidth, flexDirection: 'row', alignItems: 'center' },
  thumb: { width: controlSize.standard, height: controlSize.standard, justifyContent: 'center', alignItems: 'center' },
  badge: { width: 38, height: 38, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center' },
  yes: { backgroundColor: palette.primarySoft },
  no: { backgroundColor: palette.warningSurface },
  selectedYes: { backgroundColor: palette.primary },
  selectedNo: { backgroundColor: palette.accentStrong },
  divider: { borderBottomColor: palette.border, borderBottomWidth: 1 },
  wordRow: { flexDirection: 'row', minHeight: 76 },
  wordSide: {
    flex: 1,
    justifyContent: 'center',
    paddingLeft: spacing[2],
    paddingVertical: spacing[3],
    gap: spacing[1],
  },
  englishWord: {
    color: palette.ink,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 22,
  },
  narrowWord: { fontSize: 15 },
  playingWord: {
    color: palette.primary,
  },
  translationSide: {
    alignItems: 'flex-end',
    flex: 1,
    justifyContent: 'center',
    paddingRight: spacing[2],
    paddingVertical: spacing[3],
  },
  translation: {
    color: palette.primaryStrong,
    fontSize: 16,
    fontWeight: '600',
    lineHeight: 24,
    textAlign: 'right',
    width: '100%',
  },
  fullMeaning: { paddingHorizontal: spacing[3], paddingBottom: spacing[4] },
  revealLabel: { color: palette.primaryStrong, ...typography.caption, flexShrink: 1 },
  translationCover: {
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: spacing[1],
    paddingHorizontal: spacing[2], paddingVertical: spacing[2], maxWidth: '100%',
    backgroundColor: palette.surfaceSubtle, borderRadius: radii.md,
  },
  emptyCard: {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    borderRadius: radii.xl,
    borderWidth: 1,
    gap: spacing[2],
    padding: spacing[5],
  },
  emptyTitle: {
    color: palette.ink,
    ...typography.cardTitle,
  },
  returnButton: {
    alignSelf: 'flex-start',
    marginTop: spacing[2],
    minHeight: controlSize.standard,
    justifyContent: 'center',
    paddingVertical: spacing[2],
  },
  returnLabel: {
    color: palette.primaryStrong,
    fontSize: 15,
    fontWeight: '600',
  },
});
