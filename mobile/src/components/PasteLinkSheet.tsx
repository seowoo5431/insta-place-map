import { useCallback, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

import { Button } from './Button';
import { colors, radius, spacing, typography } from '../styles/theme';

export interface PasteLinkSheetProps {
  visible: boolean;
  onClose: () => void;
  onSubmit: (input: { url: string; text: string }) => void;
}

/** 공유 시트를 거치지 않고 직접 링크·캡션을 붙여넣는 화면(웹의 "장소 추출"과 같은 역할). */
export function PasteLinkSheet({ visible, onClose, onSubmit }: PasteLinkSheetProps) {
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');

  const submit = useCallback(() => {
    if (!url.trim() && !text.trim()) return;
    onSubmit({ url, text });
    setUrl('');
    setText('');
  }, [onSubmit, text, url]);

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose} />
      <View style={styles.sheet}>
        <View style={styles.grabber} />
        <View style={styles.headRow}>
          <Text style={styles.title}>링크 붙여넣기</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="닫기" onPress={onClose}>
            <Ionicons name="close" size={20} color={colors.inkSoft} />
          </Pressable>
        </View>
        <TextInput
          value={url}
          onChangeText={setUrl}
          placeholder="https://www.instagram.com/reel/…"
          placeholderTextColor={colors.inkFaint}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          style={styles.input}
        />
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={'📌 캡션을 그대로 붙여넣어도 돼요\n📍성수동 어니언 성수\n팡도르 7,000원 #데이트'}
          placeholderTextColor={colors.inkFaint}
          multiline
          style={[styles.input, styles.inputMultiline]}
        />
        <Button label="초안 만들기" onPress={submit} disabled={!url.trim() && !text.trim()} icon="sparkles" fullWidth />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.lg,
    borderTopRightRadius: radius.lg,
    padding: spacing.lg,
    paddingBottom: spacing.xxl,
    gap: spacing.md,
  },
  grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: colors.line, alignSelf: 'center' },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { ...typography.title, color: colors.ink },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 11,
    fontSize: 14,
    color: colors.ink,
  },
  inputMultiline: { minHeight: 96, textAlignVertical: 'top' },
});
