import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@/src/shared/theme';
import { Action, ui } from './ui';

export const defaults = { delay: 500, duration: 250, afterMiss: true, onHold: true };
type Options = typeof defaults;

export function useDictionaryOptions(userId: string) {
  const key = 'dictionary.options.v1.' + userId;
  const [options, set] = useState(defaults);
  const [warning, warn] = useState('');
  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(key).then(value => {
      if (active && value) set({ ...defaults, ...JSON.parse(value) });
    }).catch(() => { if (active) warn('Could not load your review settings.'); });
    return () => { active = false; };
  }, [key]);
  function save(next: Options) {
    set(next);
    warn('');
    void AsyncStorage.setItem(key, JSON.stringify(next)).catch(() => warn('Settings saved for this session only.'));
  }
  return { options, save, warning };
}

export function ReviewSheet({ title, close, children }: {title: string; close: () => void; children: ReactNode}) {
  return <Modal visible transparent animationType="fade" onRequestClose={close}>
    <KeyboardAvoidingView style={styles.overlay} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable accessibilityLabel="Dismiss" style={StyleSheet.absoluteFill} onPress={close} />
      <ScrollView style={styles.sheet} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <View style={ui.spread}>
          <Text accessibilityRole="header" style={[ui.word, {flex: 1}]}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} style={styles.close}>
            <Ionicons name="close" size={24} color={palette.ink} />
          </Pressable>
        </View>
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal>;
}

export function ReviewOptions({ options, save, close }: { options: Options; save: (o: Options) => void; close: () => void }) {
  const [draft, set] = useState({ ...options, delay: String(options.delay), duration: String(options.duration) });
  const valid = [draft.delay, draft.duration].every(x => /^\d+$/.test(x) && Number(x) <= 10000);
  return <ReviewSheet title="Review settings" close={close}>
    <Text style={ui.subtitle}>Set how long to wait and how fast the Armenian translation fades in. Use 0 for instant.</Text>
    {(['delay', 'duration'] as const).map(key => {
      const label = key === 'delay' ? 'Reveal delay (ms)' : 'Fade duration (ms)';
      return <View key={key} style={ui.spread}>
        <Text style={styles.label}>{label}</Text>
        <TextInput accessibilityLabel={label} style={styles.input} keyboardType="number-pad" selectTextOnFocus
          maxLength={5} value={draft[key]} onChangeText={value => set(current => ({...current, [key]: value}))} />
      </View>;
    })}
    {!valid && <Text style={ui.notice}>Use 0 to 10,000 milliseconds for each value.</Text>}
    {(['afterMiss', 'onHold'] as const).map(key => {
      const label = key === 'afterMiss' ? 'Play sentence after a miss' : 'Play sentence on long press';
      return <View key={key} style={ui.spread}>
        <Text style={styles.label}>{label}</Text>
        <Switch accessibilityLabel={label} value={draft[key]} trackColor={{true: palette.primary}}
          onValueChange={value => set(current => ({...current, [key]: value}))} />
      </View>;
    })}
    <Action title="Save settings" disabled={!valid} onPress={() => {
      save({...draft, delay: Number(draft.delay), duration: Number(draft.duration)}); close();
    }} />
  </ReviewSheet>;
}

const styles = StyleSheet.create({
  overlay: {flex: 1, backgroundColor: palette.scrim, justifyContent: 'flex-end', alignItems: 'center'},
  sheet: {width: '100%', maxWidth: 550, maxHeight: '90%', flexGrow: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: palette.surface},
  content: {padding: 22, paddingBottom: 44, gap: 18},
  close: {width: 48, height: 48, justifyContent: 'center', alignItems: 'center'},
  label: {fontSize: 16, flex: 1, color: palette.ink},
  input: {padding: 12, minHeight: 48, width: 94, borderWidth: 1, borderColor: palette.borderStrong, borderRadius: 12, fontSize: 17, color: palette.ink},
});
