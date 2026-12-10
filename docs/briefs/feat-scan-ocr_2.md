# Бриф scan-ocr_2 — правки по приёмке scan-ocr

## Читать
`CLAUDE.md` («Лимит контекста»), `docs/briefs/_common.md`, исходный бриф `docs/briefs/feat-scan-ocr.md` (разделы «Можно/нельзя» и «Готово, когда»), отчёт `docs/reports/feat-scan-ocr.md`. Только нужное: `grep -n`, потом `sed -n`.

## Состояние на диске
Ветка `ccr-41601d6a-740zkp-scan-ocr`, коммит 34c1990 (в неё уже влита `ccr-41601d6a-740zkp`). Ревью главного: 8,5/10. Тесты 111, typecheck и build чистые по отчёту; OCR 43/43; внешних запросов нет. Ниже — что исправить до ≥ 9.

## Где
Та же ветка `ccr-41601d6a-740zkp-scan-ocr`. `npm ci` в начале. Можно/нельзя — как в исходном брифе; дополнительно разрешено: `public/ocr/**` (лицензии), `scripts/copy-assets.mjs`, `package.json`/`package-lock.json` (только версии зависимостей OCR), свои файлы пакета.

## Что исправить
1. **Лицензии в сборке.** `scripts/copy-assets.mjs:41` кладёт в `public/ocr/` только лицензию tesseract.js. Добавить тексты лицензий tesseract.js-core (Apache-2.0) и языковых данных tessdata (Apache-2.0) — файлы или `NOTICE` рядом, чтобы они попадали в `dist/ocr/`. Проверить в `dist/ocr` после `npm run build`.
2. **Точные версии.** В `package.json` закрепить точно `tesseract.js-core` (`6.1.2`) и пакеты `@tesseract.js-data/*` (без `^`), как в брифе; обновить `package-lock.json` через `npm install`, не руками. Версию приложения не менять.
3. **Мусор и сомнительные строки.** `src/features/ocrDialog.ts` (`runOcr`): убрать `const started = Date.now(); void started;`. `src/export/exporter.ts` около `drawOcrText`: вызов `pg.translateContent(0,0)` — убрать, если тесты и выходной PDF без него те же; если нужен — комментарий, зачем.
4. **Тест поворота.** Тест позиции текста OCR, который в заголовке говорит про поворот пользователем, на деле поворот не задаёт: добавить `rot: 90` (и 270) и проверить координаты невидимого текста.
5. **«Остановить» в OCR** срабатывает только между страницами. Либо прерывать текущее распознавание (`worker.terminate()` и пересоздание), сохраняя уже распознанные страницы, либо явно написать в диалоге «остановится после текущей страницы» (строки — в конец `src/i18n.ts` под `// ---- scan-ocr ----`, `en` и `ru`). Выбрать прерывание, если укладывается в ≤ 40 строк.
6. **Размер APK.** Если в рабочей ветке `ccr-41601d6a-740zkp` уже есть `.github/workflows/android-check.yml` (делает bugs-1_2), влить её (`git merge origin/ccr-41601d6a-740zkp`), запушить и взять размер debug-APK из запуска CI (`gh api "repos/valeratim777/Free-PDF-Reader/actions/runs?branch=ccr-41601d6a-740zkp-scan-ocr&per_page=3"`, логи задания); если файла ещё нет — написать «не измерено, CI ещё не влит».
7. Отчёт `docs/reports/feat-scan-ocr.md`: раздел «scan-ocr_2» — что исправлено, цифры, известные ограничения (пометки не сдвигаются при обрезке; переведённые страницы не обрезаются и не распознаются; ядро без SIMD +3,9 МБ; QA-скрипт `.mjs`).

## Готово, когда
- В `dist/ocr/` есть лицензии tesseract.js, tesseract.js-core и tessdata; версии OCR-зависимостей закреплены точно; версия приложения прежняя.
- `npm test` зелёный, тест поворота покрывает 90 и 270; `npm run typecheck`, `npm run build` без ошибок и новых предупреждений.
- `scripts/qa/feat-scan-ocr.mjs` — OCR 43/43, внешних запросов 0; `scripts/qa/clickable.mjs` 0 проблем; `scripts/qa/smoke.mjs` 40/40.
- Отчёт дополнен; контекст сессии ≤ 250 тыс. (`bash .claude/ctx.sh`, цифра в отчёте).

## Отчёт
`send_message` главному (id — в строке «Главный» файла `docs/00_STATE.md` ветки `ccr-41601d6a-740zkp`: `git fetch -q origin ccr-41601d6a-740zkp && git show origin/ccr-41601d6a-740zkp:docs/00_STATE.md | sed -n 3p`), ≤ 12 строк: ветка, коммит, цифры, контекст, что слабо.
