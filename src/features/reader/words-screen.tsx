import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { apiClient } from '@/src/shared/api/client';
import { useSession } from '@/src/shared/auth/session-context';
import { controlSize, layout, motion, palette, radii, spacing, typography } from '@/src/shared/theme';
import { ScreenContainer } from '@/src/shared/ui/screen-container';
import { wordKey } from './model';
import { flushReaderChanges, pendingReaderChanges, readerTimestamp, saveReaderChanges } from './state-store';
import { SyncNotice } from './sync-notice';
import type { WordStatus } from './types';
import { ResourceState, ui } from './ui';
import { DictionaryReview } from './dictionary-review';
import { useResource } from './use-resource';
import { buildWordLibrary, type LibraryWord } from './word-library';

type Answer = 'LEARNED' | 'LEARNING';

async function loadWords(token: string) {
  await flushReaderChanges();
  const [{ words }, { settings }] = await Promise.all([apiClient.getWords(token), apiClient.getSettings(token)]);
  return { words, settings };
}

export function WordsScreen() {
  const { token, user } = useSession();
  const router = useRouter();
  const params = useLocalSearchParams<{ textReleaseId?: string | string[] }>();
  const selectedReleaseId = Array.isArray(params.textReleaseId)
    ? params.textReleaseId[0]
    : params.textReleaseId;
  const resource = useResource(loadWords);
  const [overrides, setOverrides] = useState<Record<string, WordStatus>>({});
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
  const openText = (textReleaseId: string) => {
    router.push({ pathname: '/(tabs)/vocabulary', params: { textReleaseId } });
  };
  const closeText = () => router.replace('/(tabs)/vocabulary');

  const review = (word: LibraryWord, status: Answer) => {
    if (!user) return;
    const clientUpdatedAt = readerTimestamp();
    void saveReaderChanges(user.id, word.occurrenceIds.map(occurrenceId => ({
      kind: 'word', publicationId: word.publicationId, textReleaseId: word.textReleaseId,
      occurrenceId, status, clientUpdatedAt,
    })));
  };

  if (selectedText && resource.value && token && user && !resource.loading && !resource.error) {
    return <DictionaryReview key={user.id + ':' + selectedText.textReleaseId} text={selectedText}
      settings={resource.value.settings} token={token} userId={user.id} onReview={review} onBack={closeText} />;
  }

  return (
    <ScreenContainer scroll maxWidth={layout.tabletMaxWidth}>
      <View style={styles.screen}>
        <ResourceState {...resource}>
          {selectedReleaseId ? (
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
  pressed: { opacity: motion.pressedOpacity },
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
