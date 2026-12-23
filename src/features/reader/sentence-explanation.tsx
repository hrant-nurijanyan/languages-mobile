import { Ionicons } from '@expo/vector-icons';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { controlSize, layout, palette, radii, spacing, typography } from '@/src/shared/theme';

export type SentenceNote = { sentence: string; explanation: string; number: number };
export type OpenNote = { note: SentenceNote; x: number; y: number };

const badgeSize = 30;

export function ExplanationButton({ note, wordCenterFromBottom, onOpen }: {
  note: SentenceNote; wordCenterFromBottom: number; onOpen?: (item: OpenNote) => void;
}) {
  const disabled = !onOpen;
  const marginBottom = Math.max(0, wordCenterFromBottom - badgeSize / 2);
  return <Pressable accessibilityRole="button" accessibilityLabel={`Explain sentence ${note.number}`}
    accessibilityState={{ disabled }} disabled={disabled}
    onPress={({ nativeEvent }) => onOpen?.({ note, x: nativeEvent.pageX, y: nativeEvent.pageY })}
    style={({ pressed }) => [styles.trigger, disabled && styles.disabled, pressed && styles.pressed]}>
    <View style={[styles.icon, { marginBottom }]}>
      <Ionicons name="chatbubble-ellipses-outline" size={19} color={palette.primaryStrong} accessible={false} />
    </View>
  </Pressable>;
}

export function SentenceExplanation({ item, onClose }: { item: OpenNote; onClose: () => void }) {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { note, x, y } = item;
  const top = insets.top + spacing[4];
  const bottom = height - insets.bottom - spacing[4];
  const left = insets.left + spacing[4];
  const right = width - insets.right - spacing[4];
  const cardWidth = Math.min(layout.formMaxWidth, right - left);
  // Prefer the space above the tapped line. For keyboard activation or a short
  // landscape viewport, center the reply and let the contents scroll.
  const above = y - spacing[8] - top;
  const below = bottom - y - spacing[8];
  const anchored = x > 0 && x <= width && y > top && y < bottom && Math.max(above, below) >= 240;
  const up = above >= 300 || above >= below;
  const cardLeft = anchored ? Math.min(right - cardWidth, Math.max(left, x - cardWidth / 2))
    : left + (right - left - cardWidth) / 2;
  const tip = Math.min(cardWidth - 36, Math.max(20, x - cardLeft - 8));
  return <Modal transparent visible statusBarTranslucent onRequestClose={onClose}>
    <View style={styles.layer} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <Pressable style={StyleSheet.absoluteFill} accessible={false} testID="explanation-backdrop" onPress={onClose} />
      <View pointerEvents="box-none" style={{
        position: 'absolute', left: cardLeft, width: cardWidth,
        top: anchored && !up ? y + spacing[8] : top,
        bottom: height - (anchored && up ? y - spacing[8] : bottom),
        justifyContent: !anchored ? 'center' : up ? 'flex-end' : 'flex-start',
      }}>
        <View style={styles.bubble}>
          {anchored ? <View pointerEvents="none" style={[styles.tip, { left: tip }, up ? { bottom: -7 } : { top: -7 }]} /> : null}
          <View style={styles.header}>
            <Ionicons name="chatbubble-ellipses-outline" size={18} color={palette.primary} accessible={false} />
            <Text accessibilityRole="header" style={styles.title}>Explanation</Text>
            <Pressable accessibilityRole="button" accessibilityLabel="Close explanation" onPress={onClose}
              style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
              <Ionicons name="close" size={22} color={palette.inkMuted} accessible={false} />
            </Pressable>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
            <View style={styles.quote}>
              <Text style={styles.source}>{note.sentence}</Text>
            </View>
            <Text selectable style={styles.explanation}>{note.explanation}</Text>
          </ScrollView>
        </View>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  // Keep the badge beside the punctuation and leave the spare tap area after it.
  trigger: { alignSelf: 'stretch', justifyContent: 'flex-end', alignItems: 'flex-start', paddingStart: 2,
    width: controlSize.minimumTarget, minHeight: controlSize.minimumTarget },
  icon: { width: badgeSize, height: badgeSize, borderRadius: radii.full, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.primarySoft },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.65 },
  layer: { flex: 1, backgroundColor: palette.scrim },
  bubble: { flexShrink: 1, paddingBottom: spacing[4], backgroundColor: palette.surface, borderRadius: radii['2xl'],
    boxShadow: '0px 8px 32px rgba(23, 33, 31, 0.18)' },
  tip: { position: 'absolute', width: 16, height: 16, borderRadius: 3, transform: [{ rotate: '45deg' }], backgroundColor: palette.surface },
  header: { flexDirection: 'row', alignItems: 'center', paddingLeft: spacing[5], paddingRight: spacing[1], gap: spacing[2] },
  title: { flex: 1, color: palette.primaryStrong, ...typography.label },
  close: { alignItems: 'center', justifyContent: 'center', height: controlSize.standard, width: controlSize.standard },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: spacing[5], gap: spacing[3] },
  quote: { paddingVertical: spacing[2], paddingHorizontal: spacing[3], borderLeftWidth: 3, borderLeftColor: palette.primary,
    backgroundColor: palette.surfaceMint, borderRadius: radii.md },
  source: { ...typography.body, color: palette.primaryStrong, fontWeight: '500' },
  explanation: { ...typography.bodyLarge, lineHeight: 27, color: palette.ink },
});
