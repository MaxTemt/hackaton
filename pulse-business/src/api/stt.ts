import { CONFIG } from '../config';
import { sleep } from '../utils/format';

/**
 * Голос → текст (Faster-Whisper на сервере).
 * Контракт:  POST {API_URL}/stt   multipart/form-data
 *   audio    — файл m4a
 *   language — "ru"
 * Ответ 200: { "text": "найди мой последний платёж ООО Альфа" }
 */
export async function transcribe(uri: string): Promise<string> {
  if (CONFIG.USE_MOCK) {
    await sleep(1100);
    return CONFIG.MOCK_STT_TEXT;
  }
  const form = new FormData();
  // В React Native файл передаётся объектом {uri, name, type}
  form.append('audio', { uri, name: 'voice.m4a', type: 'audio/m4a' } as unknown as Blob);
  form.append('language', 'ru');

  const res = await fetch(`${CONFIG.API_URL}/stt`, {
    method: 'POST',
    body: form,
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`STT ${res.status}`);
  const data = (await res.json()) as { text?: string };
  return (data.text ?? '').trim();
}
