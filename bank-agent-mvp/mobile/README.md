# Бизнес-ассистент — Expo клиент (референсная интеграция)

Базовый фронт для проверки сквозного сценария. Основной фронтенд пишется отдельно — отсюда удобно забрать
`src/api/` (типы + клиент) и логику подтверждения из `src/screens/ChatScreen.tsx`.

```bash
npm install
cp .env.example .env          # EXPO_PUBLIC_API_URL=http://<IP компьютера>:8000
npx expo start                # Expo Go по QR; «w» — браузер
npx tsc --noEmit              # проверка типов
```

| Файл | Что внутри |
|---|---|
| `src/api/types.ts` | типы `AgentReply`, карточек, `Notice` — контракт с бэкендом |
| `src/api/client.ts` | вызовы `/agent/*`, отправка аудио multipart (native и web) |
| `src/screens/ClientPickerScreen.tsx` | выбор тестового клиента (имитация входа) |
| `src/screens/ChatScreen.tsx` | чат, быстрые ответы, опрос `/events` во время ожидания подтверждения |
| `src/components/ConfirmationCard.tsx` | карточка черновика, «Да/Нет», обратный отсчёт по `expiresAt` |
| `src/components/ResultCard.tsx` | операция, балансы, прогноз, контрагенты |
| `src/components/MessageBubble.tsx` | сообщения и блок «Источники и допущения» |
| `src/components/VoiceButton.tsx` | запись голоса (expo-audio): нажал — запись, нажал — отправка |

Голос: распознавание на бэкенде (см. `../docs/VOICE_INTEGRATION.md`). Без подключённого STT сервер вежливо
ответит «Распознавание речи не подключено» — чат текстом работает всегда.
Expo Go содержит expo-audio, отдельная сборка для MVP не нужна.
