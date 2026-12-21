import { Ionicons } from '@expo/vector-icons';
import { useAudioPlayer } from 'expo-audio';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { apiClient } from '@/src/shared/api/client';
import { palette } from '@/src/shared/theme';
import { ScreenContainer } from '@/src/shared/ui/screen-container';
import type { ReaderText } from './types';
import { ReviewOptions, ReviewSheet, useDictionaryOptions } from './dictionary-options';
import { SyncNotice } from './sync-notice';
import { Action, ui } from './ui';
import { usePlayback } from './use-playback';
import { reviewContext, shuffleLibraryWords, wordPlayback, type LibraryWord, type WordLibraryText } from './word-library';

const PAGE = 10;
type Phase = 'ready' | 'waiting' | 'revealing' | 'confirm' | 'miss';
type Answer = 'LEARNING' | 'LEARNED';
type Props = {
  text: WordLibraryText; userId: string; token: string;
  onReview: (word: LibraryWord, status: Answer) => void; onBack: () => void;
};

function RecallButton({label, up, selected, disabled, onPress}: {
  label: string; up: boolean; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  const icon = up ? 'thumbs-up' : 'thumbs-down';
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{selected, disabled}} disabled={disabled} onPress={onPress}
      style={({pressed}) => [s.icon, disabled && !selected && s.muted, pressed && s.pressed]}>
      <View style={[s.badge, up ? s.up : s.down, selected && (up ? s.yes : s.no)]}>
        <Ionicons accessible={false} name={selected ? icon : `${icon}-outline`} size={20}
          color={selected ? palette.surface : up ? palette.primaryStrong : palette.accentStrong} />
      </View>
    </Pressable>
  );
}

export function DictionaryReview({text, userId, token, onReview, onBack}: Props) {
  const audio = usePlayback(token, userId, text.publicationId);
  const chime = useAudioPlayer(require('../../../assets/audio/recall.wav'));
  const {options, save, warning} = useDictionaryOptions(userId);
  const [settings, setSettings] = useState(false);
  const [context, setContext] = useState<LibraryWord | null>(null);
  const [answers, setAnswers] = useState<Record<string, Answer>>({});
  const [shown, setShown] = useState<Record<string, boolean>>({});
  const [phase, setPhase] = useState<Phase>('ready');
  const [order, setOrder] = useState<{shuffled: boolean; words: LibraryWord[]} | null>(null);
  const [publicationText, setPublicationText] = useState<ReaderText>();
  const [requested, setRequested] = useState('');
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(false);
  const [missElapsed, setMissElapsed] = useState(false);
  const opacity = useRef(new Animated.Value(0)).current;
  const list = useRef<ScrollView>(null);
  const positions = useRef<number[]>([]);
  const ticket = useRef(0);
  const shuffled = order?.shuffled;
  const words = order?.words ?? text.words;
  const index = words.findIndex(w => !answers[w.occurrence.id]);
  const active = words[index];
  const start = Math.floor((index < 0 ? words.length - 1 : index) / PAGE) * PAGE;
  const page = useMemo(() => words.slice(start, start + PAGE), [words, start]);
  const count = Object.keys(answers).length;
  useEffect(() => {
    const y = index === start ? 0 : positions.current[index - start] ?? 0;
    list.current?.scrollTo({y: Math.max(0, y - 96), animated: index !== start});
  }, [index, start]);
  const plans = useMemo(() => page.map(wordPlayback), [page]);
  const {preload, warm, stop} = audio;
  useFocusEffect(useCallback(() => preload(plans), [plans, preload]));
  useEffect(() => { warm(plans.slice(index - start, index - start + 3)); }, [plans, index, start, warm]);
  const fetchText = useCallback(async () => {
    const result = await apiClient.getPublication(token, text.publicationId);
    return result.manifest.texts.find(item => item.textReleaseId === text.textReleaseId);
  }, [token, text.publicationId, text.textReleaseId]);
  const source = useRef<ReturnType<typeof fetchText> | null>(null);
  useEffect(() => {
    let active = true;
    source.current = fetchText().catch(() => undefined);
    void source.current.then(value => {if(active) setPublicationText(value);});
    return () => {active = false;};
  }, [fetchText]);
  useFocusEffect(useCallback(() => () => { ticket.current++; }, []));
  function cancel() {
    ticket.current++; stop(); setPending(false); setRequested('');
  }
  async function listen(word: LibraryWord, mode: 'word' | 'sentence' | 'both') {
    const current = ++ticket.current;
    if (mode !== 'word') stop();
    setRequested(word.occurrence.id); setNotice(''); setPending(true);
    const steps = mode === 'sentence' ? [] : wordPlayback(word);
    try {
      if (mode !== 'word') {
        const publication = await (source.current ??= fetchText().catch(() => undefined));
        if (ticket.current !== current) return;
        if (publication) setPublicationText(publication);
        const sentence = publication && reviewContext(publication, word).steps;
        if (!sentence?.length) {
          source.current = null;
          setNotice('Sentence audio unavailable. Tap to try again.');
        } else if (mode === 'both') {
          // One continuous drill track avoids seeking past the word when the
          // sentence starts earlier on the original narration timeline.
          steps.push(...sentence.map((step, i) => ({...step, segmentId: undefined, channel: 'drill' as const, pauseBefore: i === 0})));
        } else steps.push(...sentence);
      }
      if (steps.length) await audio.play(steps, mode === 'both' ? 180 : 0, word.publicationId);
      else if (mode !== 'sentence') setNotice('Word audio unavailable.');
    } catch {
      if (ticket.current === current) setNotice('Could not play audio. Try again.');
    } finally {
      if (ticket.current === current) setPending(false);
    }
  }
  const finish = useCallback((word: LibraryWord, status: Answer) => {
    setAnswers(prev => ({...prev, [word.occurrence.id]: status}));
    onReview(word, status);
    setPhase('ready'); setMissElapsed(false);
  }, [onReview]);
  useEffect(() => {
    if (phase !== 'waiting') return;
    const timer = setTimeout(() => setPhase('revealing'), options.delay);
    return () => clearTimeout(timer);
  }, [phase, options.delay]);
  useEffect(() => {
    if (phase !== 'revealing') return;
    opacity.setValue(0);
    const fade = Animated.timing(opacity, {toValue: 1, duration: options.duration, useNativeDriver: Platform.OS !== 'web'});
    fade.start(({finished}) => { if (finished) setPhase('confirm'); });
    return () => fade.stop();
  }, [phase, options.duration, opacity]);
  useEffect(() => {
    if (phase !== 'miss') return;
    const timer = setTimeout(() => setMissElapsed(true), 900);
    return () => clearTimeout(timer);
  }, [phase]);
  useEffect(() => {
    if (active && phase === 'miss' && missElapsed && !pending && !audio.loading && !audio.playing && !context)
      finish(active, 'LEARNING');
  }, [active, phase, missElapsed, pending, audio.loading, audio.playing, context, finish]);
  function remember() {
    if (phase === 'confirm') return finish(active, 'LEARNED');
    if (phase !== 'ready') return;
    setPhase('waiting'); opacity.setValue(0);
    void listen(active, 'word');
    chime.volume = 0.45;
    void chime.seekTo(0).then(() => chime.play()).catch(() => {});
  }
  function miss() {
    if (phase === 'miss') return;
    setPhase('miss');
    void listen(active, options.afterMiss ? 'both' : 'word');
  }
  function changeOrder(shuffle: boolean) {
    cancel(); setShown({}); setPhase('ready'); setMissElapsed(false);
    // Keep completed words in place so shuffling cannot skip pending reviews.
    const remaining = text.words.filter(w => !answers[w.occurrence.id]);
    const done = words.filter(w => answers[w.occurrence.id]);
    setOrder({shuffled: shuffle, words: [...done, ...(shuffle ? shuffleLibraryWords(remaining) : remaining)]});
    list.current?.scrollTo({y:Math.max(0, (positions.current[count % PAGE] ?? 0) - 96), animated:false});
  }
  const busy = phase === 'miss' || phase === 'revealing' || phase === 'waiting';
  const yes = phase !== 'ready' && phase !== 'miss';
  const replay = (w: LibraryWord) => { void listen(w,'word'); };
  return <ScreenContainer>
    <View style={s.bar}>
      <Pressable accessibilityRole="button" accessibilityLabel="Back to Library" onPress={onBack} style={s.icon}>
        <Ionicons name="chevron-back" size={24} color={palette.primaryStrong} />
      </Pressable>
      <Text accessibilityRole="header" numberOfLines={1} style={s.title}>{text.title}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={shuffled ? 'Restore text order' : 'Shuffle words'}
        disabled={words.length - count < 2 || phase !== 'ready'} onPress={() => changeOrder(!shuffled)} style={s.icon}>
        <Ionicons name={shuffled ? 'list' : 'shuffle'} color={palette.primaryStrong} size={22} />
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Review settings" style={s.icon} onPress={() => setSettings(true)}>
        <Ionicons name="options-outline" color={palette.primaryStrong} size={23} />
      </Pressable>
    </View>
    <View style={s.progress}>
      <View style={s.track}><View style={[s.fill, {width: (100 * count / words.length + '%') as `${number}%`}]} /></View>
      <Text accessibilityLiveRegion="polite" style={s.counter}>{count} / {words.length}</Text>
    </View>
    {active ? <>
      <ScrollView key={start} ref={list} style={s.list} contentContainerStyle={s.rows}>
        {page.map((word, i) => {
          const id = word.occurrence.id, label = word.occurrence.text;
          const current = index === start + i, result = answers[id];
          const playing = requested === id && (audio.playing || audio.loading);
          const auto = current && phase !== 'ready';
          const visible = auto ? phase !== 'waiting' : shown[id] ?? !!result;
          return <View key={id} style={[s.row, current && s.active]}
            onLayout={event => {
              positions.current[i] = event.nativeEvent.layout.y;
            }}>
            <Pressable accessibilityRole="button" accessibilityState={{selected:current}}
              accessibilityLabel={`${playing ? audio.loading ? 'Loading' : 'Replay' : 'Play'} word ${label}`}
              accessibilityHint="Hold to open the original sentence" style={s.english}
              onPress={() => replay(word)} onLongPress={() => {
                cancel(); setContext(word);
                if (options.onHold) void listen(word, 'sentence');
              }}>
              <Text style={[s.term, current && s.bold]}>{label}</Text>
              {playing && <Ionicons name="volume-high" color={palette.primaryStrong} size={16} accessible={false} />}
            </Pressable>
            <View style={s.actions}>
              <View style={s.pair}>
                <RecallButton up label={(current && phase === 'confirm' ? 'Sure? ' : 'I remember ') + label}
                  selected={current ? yes : result === 'LEARNED'} disabled={!current || busy} onPress={remember} />
                <RecallButton up={false} label={"I don't remember " + label}
                  selected={current ? phase === 'miss' : result === 'LEARNING'} disabled={!current || phase === 'miss'} onPress={miss} />
              </View>
              {current && <Text accessibilityLiveRegion="polite" style={[s.prompt, phase === 'miss' && s.forgot]}>
                {phase === 'miss' ? 'Forgot' : phase === 'confirm' ? 'Sure?' : 'Remember'}
              </Text>}
            </View>
            <Pressable accessibilityRole="button" accessibilityState={{expanded:visible}} disabled={auto}
              accessibilityLabel={`${visible ? 'Hide' : 'Reveal'} Armenian translation for ${label}`} style={s.arm}
              onPress={() => setShown(prev => ({...prev,[id]: !visible}))}>
              {visible ? <Animated.Text style={[s.translation, current && phase === 'revealing' && {opacity}]}>
                {word.meanings.join('\n') || '—'}</Animated.Text> : <View style={[s.block,current && s.activeBlock]} />}
            </Pressable>
          </View>;
        })}
      </ScrollView>
      <Text style={s.help}>Hold a word to open its sentence</Text>
    </> : <View style={s.complete}>
      <Ionicons name="checkmark-circle" size={52} color={palette.success} />
      <Text style={ui.title}>Review complete</Text>
      <Text style={ui.subtitle}>{Object.values(answers).filter(a => a === 'LEARNED').length} recalled · {Object.values(answers).filter(a => a === 'LEARNING').length} to practice</Text>
      <Action title="Back to Library" onPress={onBack} />
    </View>}
    {(notice || audio.error || warning) ? <Text accessibilityRole="alert" style={ui.notice}>{notice || audio.error || warning}</Text> : null}
    <SyncNotice />
    {settings && <ReviewOptions options={options} save={save} close={() => setSettings(false)} />}
    {context && <ReviewSheet title={context.occurrence.text} close={() => {cancel(); setContext(null);}}>
      <Text style={s.sentence}>{publicationText ? reviewContext(publicationText, context).label : context.sentence}</Text>
      <Text style={ui.subtitle}>{context.meanings.join('\n')}</Text>
      {!!(notice || audio.error) && <Text style={ui.notice}>{notice || audio.error}</Text>}
      <Action title={audio.playing ? 'Stop sentence' : 'Play sentence'} onPress={() => audio.playing ? cancel() : void listen(context,'sentence')} />
    </ReviewSheet>}
  </ScreenContainer>;
}

const s = StyleSheet.create({
  bar: {flexDirection:'row', alignItems:'center', marginHorizontal:-10},
  icon: {width:48,height:48, alignItems:'center', justifyContent:'center'},
  title: {flex:1,fontSize:21,fontWeight:'700',color:palette.ink,letterSpacing:-0.4},
  progress: {flexDirection:'row',alignItems:'center',gap:14,marginBottom:12},
  track: {flex:1,height:5,backgroundColor:palette.border,borderRadius:6,overflow:'hidden'},
  fill: {height:5,backgroundColor:palette.primary},
  counter: {color:palette.inkMuted,fontWeight:'600',fontSize:13,fontVariant:['tabular-nums']},
  list: {flex:1,borderRadius:16,backgroundColor:palette.surface},
  rows: {flexGrow:1},
  row: {flexGrow:1,flexDirection:'row',alignItems:'center',minHeight:52,paddingHorizontal:10,gap:4,borderBottomWidth:StyleSheet.hairlineWidth,borderColor:palette.border},
  active: {backgroundColor:palette.surfaceMint,borderLeftWidth:4,borderLeftColor:palette.primary,paddingLeft:6},
  english: {flex:1,flexDirection:'row',gap:4,alignItems:'center',minHeight:48,paddingVertical:5},
  term: {color:palette.ink,fontSize:16,fontWeight:'500',flexShrink:1},
  bold: {fontWeight:'700',color:palette.primaryStrong},
  arm: {flex:1,alignItems:'flex-end',justifyContent:'center',minHeight:48,paddingVertical:5},
  block: {height:19,width:'79%',backgroundColor:'#E4E9E6',borderRadius:5},
  activeBlock: {backgroundColor:'#A4D5C8'},
  translation: {fontSize:15,fontWeight:'500',textAlign:'right',color:palette.primaryStrong},
  actions: {width:96, alignItems:'center'},
  pair: {flexDirection:'row'},
  badge: {width:38, height:38, borderRadius:19, alignItems:'center', justifyContent:'center'},
  up: {backgroundColor:palette.primarySoft},
  down: {backgroundColor:palette.warningSurface},
  yes: {backgroundColor:'#15803D'},
  no: {backgroundColor:palette.danger},
  muted: {opacity:0.55},
  pressed: {opacity:0.7},
  prompt: {fontSize:12, fontWeight:'600', color:palette.primaryStrong, paddingBottom:6},
  forgot: {color:palette.danger},
  help: {textAlign:'center',fontSize:13,color:palette.inkMuted,paddingVertical:11},
  sentence: {fontSize:20,lineHeight:30,color:palette.ink},
  complete: {alignItems:'center',justifyContent:'center',flex:1,gap:18},
});
