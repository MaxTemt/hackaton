import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';
import {
  AudioModule, RecordingPresets, setAudioModeAsync, useAudioRecorder, useAudioRecorderState,
} from 'expo-audio';
import { colors } from '../theme';

/**
 * Кнопка голосового ввода: нажали — запись, нажали ещё раз — отправка файла на бэкенд.
 * Распознавание выполняется на сервере (STT в защищённом контуре), см. backend/app/voice/stt.py.
 */
export function VoiceButton({ disabled, onRecorded }: { disabled?: boolean; onRecorded: (uri: string) => void }) {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const state = useAudioRecorderState(recorder);
  const [allowed, setAllowed] = useState<boolean | null>(null);

  useEffect(() => {
    (async () => {
      const st = await AudioModule.requestRecordingPermissionsAsync();
      setAllowed(st.granted);
      if (st.granted) await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: true });
    })();
  }, []);

  const toggle = async () => {
    if (!allowed) {
      Alert.alert('Нет доступа к микрофону', 'Разрешите доступ к микрофону в настройках или пишите текстом.');
      return;
    }
    if (state.isRecording) {
      await recorder.stop();
      if (recorder.uri) onRecorded(recorder.uri);
    } else {
      await recorder.prepareToRecordAsync();
      recorder.record();
    }
  };

  return (
    <Pressable onPress={toggle} disabled={disabled} style={[styles.btn, state.isRecording && styles.rec, disabled && { opacity: 0.4 }]}>
      <Text style={styles.icon}>{state.isRecording ? '■' : '🎤'}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  btn: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: '#EAF6EC' },
  rec: { backgroundColor: colors.danger },
  icon: { fontSize: 18, color: '#fff' },
});
