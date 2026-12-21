import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { palette } from '@/src/shared/theme';
import { ui } from './ui';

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

const styles = StyleSheet.create({
  overlay: {flex: 1, backgroundColor: palette.scrim, justifyContent: 'flex-end', alignItems: 'center'},
  sheet: {width: '100%', maxWidth: 550, maxHeight: '90%', flexGrow: 0, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: palette.surface},
  content: {padding: 22, paddingBottom: 44, gap: 18},
  close: {width: 48, height: 48, justifyContent: 'center', alignItems: 'center'},
});
