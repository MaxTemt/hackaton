import { useCallback, useState } from 'react';
import {
  AudioModule,
  RecordingPresets,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { transcribe } from '../api/stt';

export type VoiceStatus = 'idle' | 'recording' | 'processing';

/** Запись с микрофона → отправка на сервер (Faster-Whisper) → готовый текст */
export function useVoiceRecorder() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const recState = useAudioRecorderState(recorder, 250);
  const [status, setStatus] = useState<VoiceStatus>('idle');

  const start = useCallback(async (): Promise<'ok' | 'denied'> => {
    const perm = await AudioModule.requestRecordingPermissionsAsync();
    if (!perm.granted) return 'denied';
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    recorder.record();
    setStatus('recording');
    return 'ok';
  }, [recorder]);

  const cancel = useCallback(async () => {
    try {
      await recorder.stop();
    } catch {}
    await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    setStatus('idle');
  }, [recorder]);

  /** Останавливает запись, отправляет на сервер и возвращает распознанный текст */
  const stopAndTranscribe = useCallback(async (): Promise<string> => {
    setStatus('processing');
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
      const uri = recorder.uri;
      if (!uri) throw new Error('NO_AUDIO');
      return await transcribe(uri);
    } finally {
      setStatus('idle');
    }
  }, [recorder]);

  return { status, durationMs: recState.durationMillis ?? 0, start, cancel, stopAndTranscribe };
}
