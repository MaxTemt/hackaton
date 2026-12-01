import { CONFIG } from '../config';
import { sleep } from '../utils/format';
import { agentApi } from './agentClient';

/**
 * Голос → текст.
 * Режим бэкенда: POST {API_URL}/agent/stt (multipart: file, language=ru) → { text, confidence, ... }.
 * Бэкенд передаёт аудио в stt-service (Faster-Whisper) со своим ключом.
 * Распознанный текст вставляется в поле ввода: человек проверяет его и отправляет сам.
 */
export async function transcribe(uri: string): Promise<string> {
  if (CONFIG.USE_MOCK) {
    await sleep(1100);
    return CONFIG.MOCK_STT_TEXT;
  }
  const res = await agentApi.stt(uri);
  return (res.text ?? '').trim();
}
