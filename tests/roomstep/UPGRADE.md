# Проверка обновления с 4e9ca70

Используйте две изолированные рабочие копии с установленными зависимостями по их собственным lock-файлам и одинаковым проверенным кэшем public/data и public/image. В ../play-pin-baseline должен быть 4e9ca708776e4cccbd4fedbbdc900a2b3055a5f3, в текущей папке — проверяемый коммит. Для иного пути задайте PIN_BASELINE. Удалённые ключи и пользовательский профиль не нужны. Порты 54589 и 54583 должны быть свободны. Требуется установленный Chromium для Playwright.

Сборка для GitHub Pages выполняется локально с уже подготовленным контентом. На macOS перед сборкой убедитесь, что вместе с кэшем не скопировались файлы AppleDouble с именами ._*.json. Не переносите их в public. Сценарий перезапишет dist в двух тестовых копиях.

```sh
set -e
export PIN_BASELINE="${PIN_BASELINE:-../play-pin-baseline}"
export VITE_DAGGERHEART_SUPABASE_URL=http://127.0.0.1:54583
export VITE_DAGGERHEART_SUPABASE_PUBLISHABLE_KEY=local-roomstep-only
export VITE_BASE_PATH=/daggerheart-play/ SENTRY_DSN='' SITES_BUILD=0
export VITE_DAGGERHEART_IMAGE_GATEWAY_ENABLED=0 VITE_IMAGE_GATEWAY_FIXTURE=0
unset ROOMSTEP_QA_PORT ROOMSTEP_LOCAL_PREVIEW
for repo in "$PIN_BASELINE" .; do
  (
    cd "$repo"
    node node_modules/typescript/bin/tsc -b
    node node_modules/vite/bin/vite.js build
    node scripts/prepare-client-fallback.mjs
  )
done
node node_modules/@playwright/test/cli.js test --config=tests/roomstep/pin.config.ts
```

В каждом прогоне мастер открывает http://127.0.0.1:54589/daggerheart-play/ в чистом контексте, импортирует синтетическую игру и назначает PNG фоном. Тест ждёт подтверждения записи ссылки в IndexedDB до первой перезагрузки. В Chromium приложение может преобразовать PNG в WebP, поэтому сравниваются контрольные суммы сохранённого файла на столе мастера и игрока.

После проверки запуска без сети тот же сервер переключается на новый dist. Обычный прогон использует штатную перезагрузку. Второй дополнительно запрашивает проверку обновления service worker и ждёт смену контроллера. Оба проверяют старую версию при активной офлайн-копии и новый идентификатор в диагностике после отключения и перезагрузки через интерфейс. Внутри прогона данные и кэш вручную не очищаются. Игрок входит по приглашению с этого же адреса в отдельном контексте. Локальное реле использует SQL в памяти и тестовые анонимные учётные записи. После проверки серверы закрываются.
