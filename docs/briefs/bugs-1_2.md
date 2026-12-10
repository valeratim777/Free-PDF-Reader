# Бриф bugs-1_2 — доводка bugs-1 до приёмки (проверка APK в CI, тесты, решения по манифесту)

## Читать
`CLAUDE.md` (особенно «Лимит контекста»), `docs/briefs/_common.md`, `docs/briefs/bugs-1.md` (исходный бриф), `docs/reports/bugs-1.md` (что сделано). Читать только нужное: `grep -n`, потом `sed -n`.

## Состояние на диске
bugs-1 влит в `ccr-41601d6a-740zkp` (merge 529c5a3, код bugs-1 — b66a8d0). Перепроверено главным: `npm test` 93/93, typecheck и build чистые, `scripts/qa/clickable.mjs` 0 проблем (390 / 390+полосы / 1280), `scripts/qa/smoke.mjs` 40/40. Ревью: 8/10. Не хватает трёх вещей ниже.

## Где
Ветка этапа `ccr-41601d6a-740zkp-bugs2` (от `ccr-41601d6a-740zkp`). `npm ci` в начале.

## Можно менять / нельзя
**Можно:** новый `.github/workflows/android-check.yml`; новые `tests/bugs-*.test.ts`; `src/ui/dom.ts` — только вынести чистые функции (расчёт места меню с учётом `safeInsets`, логика снятия подсказок) без изменения поведения; `android/app/src/main/AndroidManifest.xml` и `android/app/src/main/java/**/FilesPlugin.java` — только комментарии; `docs/reports/bugs-1.md`, `docs/reports/bugs-1/**`.
**Нельзя:** всё остальное, особенно `package.json`/`package-lock.json` (новых зависимостей не добавлять — jsdom нет, тестировать чистые функции), `src/app.ts`, `src/i18n.ts`, `src/styles.css`, `src/features/scan.ts`, `src/export/**` (параллельно работает пакет scan-ocr), `apps.yml`, `pages.yml`, `CLAUDE.md`, `.claude/**`, `docs/00_STATE.md`.

## Что сделать
1. **Проверка сборки APK в CI.** `.github/workflows/android-check.yml`: `on: push` в ветки `ccr-*` (фильтр путей: `android/**`, `src/**`, `package*.json`, `capacitor.config.json`, сам файл) и `workflow_dispatch`; `ubuntu-latest`; checkout → Node 22 (`npm ci`, `npm run build`) → `npx cap sync android` → Java temurin 21 → `cd android && ./gradlew assembleDebug --no-daemon`. Без секретов, без подписи, без публикации и без выпуска. Запушить и дождаться зелёного запуска на своей ветке: `gh api "repos/valeratim777/Free-PDF-Reader/actions/runs?branch=ccr-41601d6a-740zkp-bugs2&per_page=3"` и `gh api repos/valeratim777/Free-PDF-Reader/actions/runs/<id>/jobs` (не чаще раза в 2 мин, через `sleep` в одной команде нельзя — используй фоновую команду). Упало из-за кода bugs-1 (Java, манифест) — исправить минимально в разрешённых файлах; если исправление вне разрешённых — описать и остановиться. Отказ пуша файла workflow (нет прав) — написать главному и остановиться на этом пункте.
2. **Тесты на новую логику UI.** Вынести из `src/ui/dom.ts` чистые функции (позиция меню «⋮» и диалогов с учётом системных полос/`safeInsets` и размера окна; когда снимаются подсказки — таймер 4,5 с, касание, открытие меню/диалога) и покрыть vitest в `tests/bugs-ui.test.ts`: телефон 390×844 с полосами 24/48, десктоп 1280×800 без полос, меню у нижнего края, длинное меню с прокруткой. Поведение не менять: после выноса `clickable.mjs` и `smoke.mjs` дают те же 0 проблем и 40/40.
3. **Решения главного — записать в отчёт и комментарием в манифесте:** фильтры `application/octet-stream` и `*/*`+`.pdf` оставляем осознанно (мессенджеры и почта присылают PDF как octet-stream); на не-PDF приложение показывает понятное сообщение — проверить, что это так, и сослаться на тест или шаг smoke. Случай `FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY` после убитого процесса — известное ограничение, одной строкой в отчёте и комментарием у проверки в `FilesPlugin.java`.
4. В `docs/reports/bugs-1/clickable-before.md` пометить ложные срабатывания скрипта «до» одной строкой-пояснением (не пересчитывать).

## Готово, когда
- Запуск `android-check` на ветке `ccr-41601d6a-740zkp-bugs2` зелёный (номер запуска и ссылка в отчёте).
- `npm test` зелёный, новых тестов ≥ 8 в `tests/bugs-ui.test.ts`; `npm run typecheck` и `npm run build` без ошибок и новых предупреждений.
- `scripts/qa/clickable.mjs` — 0 проблем на 390 / 390+полосы / 1280; `scripts/qa/smoke.mjs` — 40/40.
- `docs/reports/bugs-1.md` дополнен разделом «bugs-1_2» (что сделано, цифры, решения по манифесту и ограничение).
- Дифф только в разрешённых файлах; секретов нет; контекст сессии ≤ 250 тыс. (цифра в отчёте).

## Отчёт
`send_message` главному (`session_01NYZcJ8it1r3xzfjKHiMa56`), ≤ 12 строк: ветка, коммит, номер запуска CI, цифры проверок, `used_tokens`, что слабо.
