import { Ionicons } from '@expo/vector-icons';
import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Animated, Easing, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useSession } from '@/src/shared/auth/session-context';
import { apiClient } from '@/src/shared/api/client';
import { controlSize, layout, palette, radii, spacing, typography } from '@/src/shared/theme';
import type { AppSettings, ReadingModeSettings } from '@/src/types/domain';
import { useResource } from './use-resource';
import { usePlayback } from './use-playback';
import { activeOccurrence, buildPlayback, DEFAULT_MODES, meaning, nextUnknownStatus, READING_MODE_ID, readingTapSteps, returnDirection, scrollAnchor, sentenceStartSample, textTokens, timeLabel, unknownWordEffect, wordKey, type ReturnDirection } from './model';
import { fitTranslationLabel } from './translation-fit';
import { flushReaderChanges, pendingReaderChanges, readerTimestamp, saveReaderChange } from './state-store';
import type { ReaderOccurrence, ReaderResponse, WordStatus } from './types';
import { Action, ResourceState, ui } from './ui';
import { SyncNotice } from './sync-notice';
import { resolveReaderFonts } from './font-cache';
import { ExplanationButton, SentenceExplanation, type OpenNote, type SentenceNote } from './sentence-explanation';

export function ReaderScreen({ lessonId }: { lessonId: string }) {
  const pinned = useRef<string | null>(null);
  const load = useCallback(async (token: string) => {
    const response = pinned.current ? await apiClient.getPublication(token, pinned.current) : await apiClient.getLesson(token, lessonId);
    if (![2, 3].includes(response.manifest.schemaVersion) || !response.manifest.texts.length) throw new Error('This lesson needs a published text version.');
    pinned.current = response.publicationId;
    const { settings } = await apiClient.getSettings(token);
    return { response, ...await resolveReaderFonts(settings,token) };
  }, [lessonId]);
  const resource = useResource(load);
  if (!resource.value || resource.loading || resource.error) return <SafeAreaView style={styles.safe}><View style={styles.loading}>
    <ResourceState {...resource} />
  </View></SafeAreaView>;
  return <ReadingWorkspace key={resource.value.response.publicationId} {...resource.value} />;
}

function ReadingWorkspace({ response, settings, fontNotice }: { response: ReaderResponse; settings: AppSettings; fontNotice?: string }) {
  const router = useRouter();
  const { token, user } = useSession();
  const [textIndex, setTextIndex] = useState(() => Math.max(0, response.manifest.texts.findIndex(t => !response.progress.some(p => p.textReleaseId === t.textReleaseId && p.completed))));
  const text = response.manifest.texts[textIndex];
  const [states, setStates] = useState<Record<string, WordStatus>>(() => Object.fromEntries(response.words.map(w => [wordKey(w.textReleaseId, w.occurrenceId), w.status])));
  const availableModes = useMemo(() => {
    const modes = settings.readingModes.filter(m => m.enabled).sort((a, b) => a.order - b.order);
    return modes.length ? modes : [DEFAULT_MODES[0]];
  }, [settings.readingModes]);
  const [mode, setMode] = useState<ReadingModeSettings>(() => availableModes[0]);
  const reading = mode.id === READING_MODE_ID;
  const effect = unknownWordEffect(mode);
  const audio = usePlayback(token ?? '', user?.id ?? '', response.publicationId);
  const tokenized = useMemo(() => textTokens(text), [text]);
  const activeId = audio.heldOccurrenceId ?? audio.occurrenceId ?? activeOccurrence(text, audio.sample);
  const highlightedOccurrenceId = audio.playing && !audio.heldOccurrenceId
    ? audio.repetition?.kind === 'word' ? audio.occurrenceId : activeId
    : null;
  const pulseKey = audio.repetition ? `${audio.repetition.kind}:${audio.repetition.index}:${audio.repetition.total}` : 'narration';
  const listeningSample = useRef(Math.min(text.narration.frameCount, audio.sample));
  // Contextual reading clips use the audio engine but never move narration progress.
  const position = reading ? listeningSample.current : Math.min(text.narration.frameCount, audio.sample);
  const currentWordId = audio.repetition?.occurrenceId ?? activeId ?? scrollAnchor(text, audio.sample);
  const scrollRef = useRef<ScrollView>(null);
  const wordLayouts = useRef(new Map<string, { y: number; height: number }>());
  const layoutTarget = useRef(currentWordId);
  const [, setLayoutRevision] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [scrollY, setScrollY] = useState(0);
  const [pageY, setPageY] = useState<number | null>(null);
  const [passageY, setPassageY] = useState<number | null>(null);
  useEffect(() => {
    wordLayouts.current.clear();
    setScrollY(0); setPageY(null); setPassageY(null);
  }, [text.textReleaseId]);
  useEffect(() => { layoutTarget.current = currentWordId; }, [currentWordId]);
  const layoutWord = useCallback((id: string, event: LayoutChangeEvent) => {
    const { y, height } = event.nativeEvent.layout;
    const previous = wordLayouts.current.get(id);
    if (previous?.y === y && previous.height === height) return;
    wordLayouts.current.set(id, { y, height });
    if (id === layoutTarget.current) setLayoutRevision(n => n + 1);
  }, []);
  const currentWordLayout = currentWordId ? wordLayouts.current.get(currentWordId) : undefined;
  const currentWordY = currentWordLayout && pageY !== null && passageY !== null
    ? pageY + passageY + currentWordLayout.y + currentWordLayout.height / 2 : null;
  // Word layout includes the translation lane and the row gap. Compare the
  // English line itself with the scroll viewport, which ends above the dock.
  const { fontScale } = useWindowDimensions();
  const rowGap = settings.readingRowGap ?? 4;
  const lineHeight = Math.min(passageType(settings).lineHeight * fontScale, Math.max(0, (currentWordLayout?.height ?? 0) - rowGap));
  const wordBottom = currentWordY !== null && currentWordLayout
    ? currentWordY + currentWordLayout.height / 2 - rowGap - scrollY : null;
  const [direction, setDirection] = useState<ReturnDirection>(null);
  useLayoutEffect(() => {
    setDirection(previous => wordBottom === null ? null :
      returnDirection(previous, wordBottom - lineHeight, wordBottom, viewportHeight));
  }, [wordBottom, lineHeight, viewportHeight]);
  const narrationPlan = useMemo(() => buildPlayback(text, mode, states), [mode, text, states]);
  const preloadFrom = text.sentences.find(sentence => position < sentence.endSample)?.startSample ?? 0;
  const warm = audio.warm;
  useEffect(() => {
    if (audio.playing || audio.loading) return;
    if (reading) {
      const index = text.sentences.findIndex(sentence => sentence.startSample === preloadFrom);
      const nearby = text.sentences.slice(Math.max(0, index), Math.max(0, index) + 2);
      const clips = nearby.flatMap(sentence => {
        const word = text.occurrences.find(occurrence => occurrence.sentenceId === sentence.id);
        return word ? [readingTapSteps(text, word)] : [];
      });
      const knownClip = text.occurrences.find(word => nearby.some(sentence => sentence.id === word.sentenceId) &&
        word.learning && states[wordKey(text.textReleaseId, word.id)] === 'LEARNING');
      if (knownClip) clips.push(readingTapSteps(text, knownClip, 'LEARNING'));
      warm(clips);
      return;
    }
    warm([narrationPlan], settings.wordRepetitionPauseMs, preloadFrom);
  }, [warm, reading, narrationPlan, settings.wordRepetitionPauseMs, preloadFrom, audio.playing, audio.loading, states, text]);
  const [timelineWidth, setTimelineWidth] = useState(0);
  const progressRef = useRef({ sample: 0, textReleaseId: text.textReleaseId, frameCount: text.narration.frameCount });
  const previousPlaying = useRef(false);
  const persist = useCallback((completed = false) => {
    if (!user || (reading && !completed)) return;
    const current = progressRef.current;
    return saveReaderChange(user.id, { kind: 'progress', publicationId: response.publicationId, textReleaseId: current.textReleaseId,
      lastSample: completed ? current.frameCount : Math.max(0, Math.min(current.frameCount, current.sample)), completed,
      clientUpdatedAt: readerTimestamp() });
  }, [response.publicationId, user, reading]);
  useEffect(() => { progressRef.current = { sample: position, textReleaseId: text.textReleaseId, frameCount: text.narration.frameCount }; }, [position, text]);
  useFocusEffect(useCallback(() => () => { void persist(); }, [persist]));
  useEffect(() => {
    if (previousPlaying.current && !audio.playing && !audio.loading) persist();
    previousPlaying.current = audio.playing;
  }, [audio.loading, audio.playing, persist]);
  const setSample = audio.setSample;
  useEffect(() => {
    let active = true;
    const progress = response.progress.find(p => p.textReleaseId === text.textReleaseId);
    listeningSample.current = progress?.completed ? 0 : progress?.lastSample ?? 0;
    setSample(progress?.completed ? 0 : progress?.lastSample ?? 0);
    if (user) void pendingReaderChanges(user.id).then(changes => {
      if (!active) return;
      setStates(previous => ({ ...previous, ...Object.fromEntries(changes.flatMap(c => c.kind === 'word' ? [[wordKey(c.textReleaseId, c.occurrenceId), c.status]] : [])) }));
      const saved = changes.find(c => c.kind === 'progress' && c.textReleaseId === text.textReleaseId);
      if (saved?.kind === 'progress') {
        listeningSample.current = saved.completed ? 0 : saved.lastSample;
        setSample(listeningSample.current);
      }
    });
    return () => { active = false; };
  }, [response.progress, setSample, text.textReleaseId, user]);
  const play = audio.play;
  const start = useCallback((sample: number) => {
    if (reading) return;
    const from = sample >= text.narration.frameCount - 1 ? 0 : sample;
    void play(narrationPlan, settings.wordRepetitionPauseMs, response.publicationId, from);
  }, [narrationPlan, play, reading, response.publicationId, settings.wordRepetitionPauseMs, text.narration.frameCount]);
  const seekWord = useCallback((occurrence: ReaderOccurrence) => start(sentenceStartSample(text, occurrence)), [start, text]);
  const tapReadingWord = useCallback((occurrence: ReaderOccurrence) => {
    const steps = readingTapSteps(text, occurrence, states[wordKey(text.textReleaseId, occurrence.id)]);
    if (steps.length) void play(steps, 0, response.publicationId, steps[0].narrationSample);
  }, [play, response.publicationId, states, text]);
  const selectMode = (next: ReadingModeSettings) => {
    if (next.id === mode.id && reading) return;
    if (next.id === READING_MODE_ID) listeningSample.current = position;
    audio.stop();
    if (reading) audio.setSample(listeningSample.current);
    setMode(next);
  };
  const toggleUnknown = useCallback((occurrence: ReaderOccurrence) => {
    if (!occurrence.learning || !user || audio.playing || audio.loading) return;
    const key = wordKey(text.textReleaseId, occurrence.id);
    const status = nextUnknownStatus(states[key]);
    setStates(previous => ({ ...previous, [key]: status }));
    void saveReaderChange(user.id, { kind: 'word', publicationId: response.publicationId, textReleaseId: text.textReleaseId,
      occurrenceId: occurrence.id, status, clientUpdatedAt: readerTimestamp() });
  }, [audio.loading, audio.playing, response.publicationId, states, text.textReleaseId, user]);
  const [finishing, setFinishing] = useState(false);
  const [activating, setActivating] = useState(false);
  const [openNote, setOpenNote] = useState<OpenNote | null>(null);
  const canExplain = !audio.playing && !audio.loading && !finishing && !activating;
  useEffect(() => { setOpenNote(null); }, [canExplain, mode.id, text.textReleaseId]);
  const [activationNotice, setActivationNotice] = useState('');
  const [activationError, setActivationError] = useState('');
  const unmarkedCount = response.manifest.texts.reduce((sum, item) => sum + item.occurrences.filter(o =>
    o.learning && (!states[wordKey(item.textReleaseId, o.id)] || states[wordKey(item.textReleaseId, o.id)] === 'NEW')).length, 0);
  const activateWords = async () => {
    if (!token || !user || activating || !unmarkedCount) return;
    setActivating(true); setActivationError(''); setActivationNotice(''); audio.stop();
    try {
      await flushReaderChanges();
      if ((await pendingReaderChanges(user.id)).length) throw new Error('Connect to the internet to sync your word choices, then try again.');
      const result = await apiClient.activateLessonVocabulary(token, response.publicationId, readerTimestamp());
      setStates(previous => ({ ...previous, ...Object.fromEntries(result.words.map(w => [wordKey(w.textReleaseId, w.occurrenceId), w.status])) }));
      setActivationNotice('Lesson words are marked unknown and added to your Library. You can change each word normally.');
    } catch (error) { setActivationError(error instanceof Error ? error.message : 'Unable to mark lesson words. Try again when connected.'); }
    finally { setActivating(false); }
  };
  const finish = async () => {
    if (finishing) return;
    setFinishing(true); audio.stop();
    await persist(true);
    await flushReaderChanges();
    if (textIndex + 1 < response.manifest.texts.length) { setTextIndex(i => i + 1); setFinishing(false); }
    else router.replace('/(tabs)/lessons');
  };
  return <SafeAreaView style={styles.safe}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to lessons" onPress={() => { audio.stop(); persist(); router.replace('/(tabs)/lessons'); }} style={styles.back}><Ionicons name="arrow-back" size={22} color={palette.primaryStrong} accessible={false} /></Pressable>
      <View style={styles.heading}><Text style={styles.textNumber}>TEXT {textIndex + 1} OF {response.manifest.texts.length}</Text><Text numberOfLines={2} style={styles.lessonTitle}>{response.manifest.title}</Text></View>
    </View>
    <View style={styles.scrollRegion}>
    <ScrollView key={text.textReleaseId} testID="reader-scroll" ref={scrollRef} onLayout={event => setViewportHeight(event.nativeEvent.layout.height)}
      onScroll={event => setScrollY(event.nativeEvent.contentOffset.y)} scrollEventThrottle={64} contentContainerStyle={styles.readingScroll}>
      <View testID="reader-page" onLayout={event => setPageY(event.nativeEvent.layout.y)} style={styles.page}>
        <View style={ui.spread}><Text style={ui.eyebrow}>READ & LISTEN</Text><Text style={ui.subtitle}>{timeLabel(text.narration.frameCount / text.narration.sampleRate)}</Text></View>
        <Text style={styles.instructions}>{reading ? 'Tap a word to hear its sentence, or its saved unknown-word clip.' : 'While listening, tap any word to jump to the start of its sentence. Pause to mark words you do not know and see their translations.'}</Text>
        {fontNotice?<Text accessibilityLiveRegion="polite" style={styles.instructions}>{fontNotice}</Text>:null}
        <View style={styles.markAll}>
          <Action title={activating ? 'Marking words…' : 'Mark all as unknown'} label="Mark all lesson words as unknown" secondary disabled={activating || finishing || !unmarkedCount} onPress={() => { void activateWords(); }} />
          <Text style={styles.instructions}>{unmarkedCount ? `${unmarkedCount} unmarked ${unmarkedCount === 1 ? 'word or phrase' : 'words and phrases'} in this lesson` : 'All lesson words have a saved learning status'}</Text>
        </View>
        {activationNotice ? <Text accessibilityLiveRegion="polite" style={styles.instructions}>{activationNotice}</Text> : null}
        {activationError ? <Text accessibilityRole="alert" style={ui.notice}>{activationError}</Text> : null}
        <View testID="reader-passage" onLayout={event => setPassageY(event.nativeEvent.layout.y)} style={styles.passageFlow}>
          {tokenized.prefix ? <Text style={[styles.passage, passageType(settings)]}>{tokenized.prefix}</Text> : null}
          {tokenized.tokens.map(({ suffix, note, ...token }) => {
            const [trailing, ...lines] = suffix.split(/\r\n|[\r\n\u2028\u2029]/u);
            const hasLineBreak = lines.length > 0;
            const indent = lines.pop();
            const { occurrence } = token;
            const status = states[wordKey(text.textReleaseId, occurrence.id)];
            const hasUnknownClip = status === 'LEARNING' && occurrence.learning && occurrence.learning.clip.frameCount > 0;
            const highlighted = highlightedOccurrenceId === occurrence.id;
            return (
              <Fragment key={occurrence.id}>
                <ReaderWordToken {...token} suffix={note ? trailing.trimEnd() : trailing}
                  note={note} onOpenNote={note && canExplain ? setOpenNote : undefined}
                  status={status} active={occurrence.id === activeId && audio.playing}
                  disabled={finishing || activating}
                  colorHighlight={effect === 'color_change' && highlighted}
                  pulseKey={effect === 'heartbeat' && highlighted ? pulseKey : null}
                  settings={settings} onToggle={toggleUnknown}
                  audioHint={reading ? hasUnknownClip ? 'play unknown-word clip' : 'play sentence' : 'jump to sentence'}
                  onLayout={layoutWord}
                  onSeek={reading ? tapReadingWord : audio.playing || audio.loading ? seekWord : undefined} />
                {hasLineBreak ? <View testID={`reader-line-break-${occurrence.id}`} style={styles.lineBreak}>
                  {lines.length ? <Text style={[styles.passage, passageType(settings)]}>{lines.join('\n')}{'\u200b'}</Text> : null}
                </View> : null}
                {indent ? <Text style={[styles.passage, passageType(settings)]}>{indent}</Text> : null}
              </Fragment>
            );
          })}
        </View>
        <SyncNotice />
      </View>
    </ScrollView>
    {direction && currentWordY !== null ? <Pressable
      accessibilityRole="button" accessibilityLabel={`Scroll ${direction} to current word`}
      onPress={() => scrollRef.current?.scrollTo({ y: Math.max(0, currentWordY - viewportHeight / 2), animated: true })}
      style={styles.returnControl}><Ionicons name={direction === 'up' ? 'arrow-up' : 'arrow-down'} size={22} color={palette.surface} accessible={false} /></Pressable> : null}
    </View>
    <View style={styles.dock}>
      {audio.error ? <Text accessibilityRole="alert" style={ui.notice}>{audio.error}</Text> : null}
      <View style={styles.modeRow}>{availableModes.map(item => {
        const selected = item.id === mode.id;
        return <Pressable key={item.id} accessibilityRole="button" accessibilityLabel={`Mode ${item.displayName}`} accessibilityState={{ selected }}
          onPress={() => selectMode(item)} style={[styles.mode, selected && styles.modeActive]}><Text style={[styles.modeText, selected && styles.modeActiveText]}>{item.displayName}</Text></Pressable>;
      })}</View>
      <Pressable accessibilityRole="button" accessibilityLabel="Seek narration" disabled={reading} onLayout={event => setTimelineWidth(event.nativeEvent.layout.width)}
        onPress={event => { if (!reading && timelineWidth) start(Math.round(Math.max(0, Math.min(1, event.nativeEvent.locationX / timelineWidth)) * text.narration.frameCount)); }} style={styles.timelineTouch}>
        <View style={styles.timeline}><View style={[styles.timelineFill, { width: `${position / text.narration.frameCount * 100}%` }]} /></View>
      </Pressable>
      <View style={ui.spread}>
        <Text style={styles.clock}>{timeLabel(position / text.narration.sampleRate)}</Text>
        {audio.repetition ? <View accessibilityLiveRegion="polite" style={styles.repeatStatus}>
          <Text numberOfLines={1} style={[styles.repetition, styles.repeatLabel]}>{audio.repetition.label}</Text>
          <Text numberOfLines={1} style={styles.repetition}> · {audio.repetition.kind === 'word' ? 'Play' : 'Replay'} {audio.repetition.index} of {audio.repetition.total}{audio.canResume ? ' · Paused' : ''}</Text>
        </View> : null}
        <Text style={styles.clock}>{timeLabel(text.narration.frameCount / text.narration.sampleRate)}</Text>
      </View>
      <View style={styles.controls}>
        <Action title="" icon="refresh-outline" label="Restart narration" disabled={reading} secondary onPress={() => start(0)} />
        <View style={styles.playButton}><Action title={audio.loading ? 'Cancel loading' : audio.playing ? 'Pause' : audio.canResume ? 'Resume' : 'Play'} icon={audio.loading ? 'close' : audio.playing ? 'pause' : 'play'} label={audio.loading ? 'Cancel loading audio' : audio.playing ? 'Pause narration' : 'Play narration'} disabled={reading} onPress={() => { if (reading) return; if (audio.playing || audio.loading) audio.pause(); else if (audio.canResume) void audio.resume(); else start(position); }} /></View>
        <Action title={finishing ? 'Saving…' : textIndex + 1 < response.manifest.texts.length ? 'Next text' : 'Finish'} icon={finishing ? undefined : textIndex + 1 < response.manifest.texts.length ? 'chevron-forward' : 'checkmark'} label="Complete text" disabled={finishing} secondary onPress={() => { void finish(); }} />
      </View>
    </View>
    {openNote && canExplain ? <SentenceExplanation item={openNote} onClose={() => setOpenNote(null)} /> : null}
  </SafeAreaView>;
}

function passageType(settings: AppSettings) {
  const fontSize = settings.mainTextFontSize;
  return {
    fontFamily: settings.mainTextFontFamily === 'System' ? undefined : settings.mainTextFontFamily,
    fontSize,
    lineHeight: Math.ceil(fontSize * (settings.mainTextLineHeight ?? 4 / 3)-0.0001),
    fontWeight: settings.mainTextFontId ? 'normal' as const : undefined,
    includeFontPadding: false,
  };
}

const ReaderWordToken = memo(function ReaderWordToken({ occurrence, word, leading, suffix, note, onOpenNote, status, active, disabled, colorHighlight, pulseKey, settings, onToggle, onSeek, onLayout, audioHint }: {
  occurrence: ReaderOccurrence;
  word: string;
  leading: string;
  suffix: string;
  note?: SentenceNote;
  onOpenNote?: (item: OpenNote) => void;
  status: WordStatus | undefined;
  active: boolean;
  disabled: boolean;
  colorHighlight: boolean;
  pulseKey: string | null;
  settings: AppSettings;
  onToggle: (occurrence: ReaderOccurrence) => void;
  onSeek?: (occurrence: ReaderOccurrence) => void;
  audioHint: string;
  onLayout: (id: string, event: LayoutChangeEvent) => void;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const missingProgress = useRef(new Animated.Value(0)).current;
  const missingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [wordWidth, setWordWidth] = useState(0);
  const [punctuationWidths, setPunctuationWidths] = useState<Partial<Record<'leading' | 'suffix', number>>>({});
  const {fontScale,width:screenWidth}=useWindowDimensions();
  const [translationMeasurement,setTranslationMeasurement]=useState<{key:string;width:number}|null>(null);
  const unknown = status === 'LEARNING';
  const highlightUnknown = unknown && colorHighlight;
  const availableTranslation = meaning(occurrence).trim();
  const translation = unknown ? availableTranslation : '';
  const translationMaxSize = settings.translationFontMaxSize ?? settings.translationFontSize;
  const translationMinSize = Math.min(translationMaxSize, settings.translationFontMinSize);
  const measureKey=`${settings.translationFontFamily}:${settings.translationFontId}:${translationMaxSize}:${fontScale}:${availableTranslation}`;
  const measuredWordWidth = wordWidth || Math.ceil(word.length * settings.mainTextFontSize * 0.56);
  const punctuationWidth = (part: 'leading' | 'suffix', value: string) => value
    ? punctuationWidths[part] ?? Math.ceil(value.length * settings.mainTextFontSize * 0.56 * fontScale) : 0;
  const measurePunctuation = (part: 'leading' | 'suffix', event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    setPunctuationWidths(previous => previous[part] === width ? previous : { ...previous, [part]: width });
  };
  const fittedTranslation = fitTranslationLabel({
    availableWidth: measuredWordWidth,
    maxFontSize: translationMaxSize,
    maxLetterSpacing: settings.translationLetterSpacingMax,
    minFontSize: translationMinSize,
    minLetterSpacing: settings.translationLetterSpacingMin,
    text: availableTranslation,
    measuredWidth:translationMeasurement?.key===measureKey?translationMeasurement.width:undefined,
    fontScale,
    maxContainerWidth: Math.max(1, Math.min(layout.readableMaxWidth, screenWidth - 2 * layout.phoneGutter)
      - punctuationWidth('leading', leading) - punctuationWidth('suffix', suffix) - (note ? controlSize.minimumTarget : 0)),
  });
  const translationLineHeight = Math.ceil((settings.translationLineHeight?translationMaxSize*settings.translationLineHeight:translationMaxSize+4)*fontScale-0.0001);
  const translationWidth = fittedTranslation.containerWidth;
  const translationFontFamily = settings.translationFontFamily === 'System' ? undefined : settings.translationFontFamily;
  useEffect(() => {
    scale.stopAnimation();
    scale.setValue(1);
    if (!pulseKey || !translation) return;
    Animated.sequence([
      Animated.timing(scale, { toValue: 1.28, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      Animated.timing(scale, { toValue: 0.94, duration: 160, easing: Easing.inOut(Easing.quad), useNativeDriver: true }),
      Animated.spring(scale, { toValue: 1, speed: 22, bounciness: 7, useNativeDriver: true }),
    ]).start();
  }, [pulseKey, scale, translation]);

  useEffect(() => () => {
    if (missingTimer.current) clearTimeout(missingTimer.current);
    missingProgress.stopAnimation();
  }, [missingProgress]);

  const showMissingTranslation = () => {
    if (missingTimer.current) clearTimeout(missingTimer.current);
    setShowMissing(true);
    missingProgress.stopAnimation();
    missingProgress.setValue(0);
    Animated.sequence([
      Animated.timing(missingProgress, { toValue: 1, duration: 140, useNativeDriver: true }),
      Animated.timing(missingProgress, { toValue: 0.82, duration: 140, useNativeDriver: true }),
      Animated.timing(missingProgress, { toValue: 1, duration: 120, useNativeDriver: true }),
    ]).start();
    missingTimer.current = setTimeout(() => {
      missingTimer.current = null;
      setShowMissing(false);
    }, 1600);
  };

  const missingScale = missingProgress.interpolate({
    inputRange: [0, 0.35, 1],
    outputRange: [1.2, 2.5, 1.85],
  });
  const missingOpacity = missingProgress.interpolate({
    inputRange: [0, 0.2, 1],
    outputRange: [0, 1, 1],
  });

  const contents = <View testID={`reader-row-gap-${occurrence.id}`} style={[styles.tokenGroup,{marginBottom:settings.readingRowGap??4}]}>
    {leading ? <Text onLayout={event => measurePunctuation('leading', event)} style={[styles.passage, passageType(settings)]}>{leading}</Text> : null}
    <View testID={`reader-translation-gap-${occurrence.id}`} style={[styles.token, {
      paddingTop: translationLineHeight + (settings.translationGap??2), minWidth: translation ? translationWidth : undefined,
    }]}>
      {availableTranslation?<View pointerEvents="none" accessible={false} accessibilityElementsHidden aria-hidden importantForAccessibility="no-hide-descendants" style={{position:'absolute',width:0,height:0,overflow:'hidden'}}>
        <View style={{position:'absolute',width:100000}}><Text key={measureKey} testID={`measure-translation-${occurrence.id}`} accessible={false} numberOfLines={1}
          onLayout={event=>{const width=event.nativeEvent.layout.width;if(width&&Number.isFinite(width))setTranslationMeasurement(old=>old?.key===measureKey&&old.width===width?old:{key:measureKey,width});}}
          style={{alignSelf:'flex-start',opacity:0,fontFamily:translationFontFamily,fontSize:translationMaxSize,fontWeight:settings.translationFontId?'normal':'700',letterSpacing:0,includeFontPadding:false}}>{availableTranslation}</Text></View>
      </View>:null}
      <View pointerEvents="none" style={[styles.translationLane, { minHeight: translationLineHeight }]}>
        {showMissing ? <Animated.Text testID={`missing-translation-${occurrence.id}`} accessibilityLiveRegion="polite" numberOfLines={1}
          accessibilityLabel={`No translation available for ${word}`}
          style={[styles.tokenTranslation, styles.missingTranslation, { fontSize: Math.max(12, fittedTranslation.fontSize), height: translationLineHeight,
            lineHeight: translationLineHeight/fontScale, opacity: missingOpacity, transform: [{ scale: missingScale }], width: fittedTranslation.containerWidth }]}>∅</Animated.Text>
          : translation ? <Animated.Text testID={`translation-${occurrence.id}`} accessibilityLiveRegion="polite" numberOfLines={1}
          style={[styles.tokenTranslation, highlightUnknown && styles.highlightUnknown, { fontFamily: translationFontFamily, fontSize: fittedTranslation.fontSize,
            minHeight: translationLineHeight, letterSpacing: fittedTranslation.letterSpacing, lineHeight: translationLineHeight/fontScale,
            fontWeight:settings.translationFontId?'normal':'700',includeFontPadding:true,
            transform: [{ scale }], width: translationWidth }]}>{translation}</Animated.Text> : null}
      </View>
      <Text testID={`reader-word-text-${occurrence.id}`} onLayout={event => {
        const width = Math.ceil(event.nativeEvent.layout.width);
        setWordWidth(previous => previous === width ? previous : width);
      }} style={[styles.passage, passageType(settings), unknown && styles.unknownWord, active && styles.currentWord, highlightUnknown && styles.highlightUnknown]}>{word}</Text>
    </View>
    {suffix ? <Text onLayout={event => measurePunctuation('suffix', event)} style={[styles.passage, passageType(settings)]}>{suffix}</Text> : null}
  </View>;

  const measure = (event: LayoutChangeEvent) => onLayout(occurrence.id, event);
  const wordButton = <Pressable testID={`reader-word-${occurrence.id}`} onLayout={note ? undefined : measure} accessibilityRole="button"
    accessibilityLabel={onSeek ? `${word}, ${audioHint}` : availableTranslation ? `${word}, ${unknown ? 'marked unknown' : 'mark as unknown'}` : `${word}, check translation`}
    accessibilityHint={onSeek ? audioHint : undefined}
    accessibilityState={{ disabled, selected: unknown }} disabled={disabled}
    onPress={() => { if (onSeek) onSeek(occurrence); else if (availableTranslation) onToggle(occurrence); else showMissingTranslation(); }}>
    {contents}
  </Pressable>;
  // Keep punctuation and the icon on one line, with independent hit targets.
  // The top-level layout stays relative to the passage for the return arrow.
  if (!note) return wordButton;
  return <View onLayout={measure} style={styles.sentenceEnd}>
    {wordButton}
    <ExplanationButton note={note} onOpen={onOpenNote}
      wordCenterFromBottom={(settings.readingRowGap ?? 4) + passageType(settings).lineHeight * fontScale / 2} />
  </View>;
});

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: palette.canvas },
  scrollRegion: { flex: 1 },
  returnControl: { position: 'absolute', bottom: spacing[4], right: layout.phoneGutter, backgroundColor: palette.primaryStrong,
    borderRadius: radii.lg, width: controlSize.standard, height: controlSize.standard, alignItems: 'center', justifyContent: 'center' },
  loading: { padding: 24 },
  header: { flexDirection: 'row', gap: spacing[3], alignItems: 'center', alignSelf: 'center', maxWidth: layout.tabletMaxWidth, width: '100%', paddingHorizontal: layout.phoneGutter, paddingVertical: spacing[4], borderBottomWidth: 1, borderBottomColor: palette.border },
  back: { minHeight: controlSize.standard, width: controlSize.standard, borderRadius: radii.lg, backgroundColor: palette.surface, alignItems: 'center', justifyContent: 'center' },
  heading: { flex: 1, gap: spacing[1] },
  textNumber: { color: palette.inkMuted, ...typography.caption },
  lessonTitle: { ...typography.cardTitle, fontSize: 18, lineHeight: 24, color: palette.ink },
  readingScroll: { paddingHorizontal: layout.phoneGutter, paddingBottom: spacing[8], flexGrow: 1 },
  page: { paddingTop: spacing[5], gap: spacing[4], width: '100%', maxWidth: layout.readableMaxWidth, alignSelf: 'center' },
  instructions: { color: palette.inkMuted, fontSize: 13, lineHeight: 20 },
  markAll: { alignItems: 'flex-start', gap: spacing[2] },
  passageFlow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end' },
  lineBreak: { width: '100%' },
  sentenceEnd: { flexDirection: 'row', alignItems: 'flex-end' },
  tokenGroup: { alignItems: 'flex-end', flexDirection: 'row', flexShrink: 0, marginBottom: 4 },
  token: { alignItems: 'center', flexShrink: 0, position: 'relative' },
  translationLane: { alignItems: 'center', left: 0, overflow: 'visible', position: 'absolute', right: 0, top: 0 },
  tokenTranslation: { color: palette.primaryStrong, fontWeight: '700', overflow: 'visible', textAlign: 'center' },
  missingTranslation: { color: palette.danger, fontSize: 12 },
  passage: { color: palette.ink, fontSize: 27, lineHeight: 44 },
  unknownWord: { color: palette.primaryStrong },
  currentWord: { backgroundColor: palette.primarySoft, color: palette.primaryStrong },
  highlightUnknown: { color: palette.danger },
  dock: { paddingHorizontal: layout.phoneGutter, paddingTop: spacing[3], paddingBottom: spacing[3], borderTopWidth: 1, borderTopColor: palette.border, backgroundColor: palette.surface, width: '100%', maxWidth: layout.tabletMaxWidth, alignSelf: 'center', gap: spacing[1] },
  modeRow: { flexDirection: 'row', backgroundColor: palette.surfaceSubtle, padding: spacing[1], borderRadius: radii.lg },
  mode: { flex: 1, minHeight: controlSize.standard, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing[1], paddingVertical: spacing[2], borderRadius: radii.md, borderWidth: 1, borderColor: 'transparent' },
  modeActive: { backgroundColor: palette.surface, borderColor: palette.borderStrong },
  modeText: { fontSize: 13, fontWeight: '600', color: palette.inkMuted, textAlign: 'center' },
  modeActiveText: { color: palette.primaryStrong },
  timelineTouch: { height: controlSize.standard, justifyContent: 'center', marginBottom: -spacing[2] },
  timeline: { height: 4, borderRadius: 2, backgroundColor: palette.border, overflow: 'hidden' },
  timelineFill: { height: 4, backgroundColor: palette.primary },
  clock: { color: palette.inkMuted, ...typography.caption, fontVariant: ['tabular-nums'] },
  repeatStatus: { flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center' },
  repeatLabel: { flexShrink: 1 },
  repetition: { color: palette.primaryStrong, ...typography.caption },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], paddingTop: spacing[2] },
  playButton: { flex: 1 },
});
