# AGENTS.md — заметки для агента (плагин @local/lspstatus)

## Что это и где живёт

Панель «LSP статус» для Web GUI DSH (аналог по стилю — `@local/expenses`).
Канонический дом: `~/.dsh/plugins/lspstatus`; в профиле
`~/.dsh/profiles/desktop` зависимость записана как
`"@local/lspstatus": "link:~/.dsh/plugins/lspstatus"` (тильдовая форма —
переносимая), симлинк в `node_modules` относительный. Активирован 2026-12-16
через `plugin_manager install_bundle`, затем `set_plugin include:lspstatus
enabled: true`.

## Известные особенности активации

- Первая попытка `install_bundle` падала по политике `minimumReleaseAge`
  (свежие `@deepseek-ai/dsh-lsp*` 0.3.0-rc.3): pnpm сам добавил их в
  `minimumReleaseAgeExclude` в `pnpm-workspace.yaml` профиля, повторный запуск
  установки прошёл. Политику руками не ослаблять.
- Сервис `config` с `resolveConfigByPackage` существует только на клиенте
  (packages/client/config); на хосте чужой конфиг читается через
  `configEditor.configuration()`, у entry в этом списке есть только `id`
  (например `include:lsp-stdio`), конфиг лежит в слое `inherited`. Поля `name`
  у entry может не быть — не полагаться на него.
- Матчинг процессов: подстрока `ngserver` входит в слово `langserver`, голый
  `includes` даёт ложные совпадения (angular находил процесс pyright) —
  используются границы слов. `/usr/bin/clangd` в `ps` виден как резолвнутый
  путь CommandLineTools — это покрыто матчем по имени.
- `inject: ['config']` на хосте заставляет entry висеть в `pending`
  (waiting for service: config) — таким было состояние до исправления на
  `configEditor`.

## Обновление и проверка

- Правки `client.js`/`locale` — обновить страницу GUI.
- Правки `index.js`/патча — `set_plugin include:lspstatus enabled: true`.
- Проверка: `plugin_manager list_bundles` (availability: profile, installed,
  enabled), `cordis_inspect` Config `listConfigs` name=`@local/lspstatus`;
  `curl http://127.0.0.1:<port>/api/lsp-status` без авторизации должен
  отвечать 401 — маршрут жив и требует аутентификацию. Контракты API DSH —
  через `dsh-doc`.
- Выводимые пути сокращаются через `os.homedir()` до `~` — только отображение;
  матчинг и проверка бинарника идут по сырым путям из конфига.

## Правка 2026-12-22 — бейдж композера

- Бейдж «🦜 LSP» — самый правый элемент dock-строки композера: обычный flex-элемент
  в потоке с `order: 1` (все родные элементы строки имеют order 0 — pills и
  счётчик контекста остаются как у DSH, бейдж уходит за них). Позиционирование
  только `position: relative` — точка привязки всплывашки.
- Наведение открывает всплывашку «LSP-вызовы сегодня»: строка на каждый
  сервер с вызовами (`id — n · %`), % считается от lsp-вызовов за сегодня,
  плюс строка «без провайдера» и итог «lsp из tool-вызовов · % · всего за всё
  время». Нативный `title` у бейджа убран (двойная подсказка), вместо него
  `aria-label`; всплывашка видна и по `:focus-visible`.
- Клик по бейджу открывает панель: `ctx.layout.selectPanel('lspstatus')`
  (id совпадает с регистрацией в `sidebar.panellist` и `main`); сервис
  `layout` добавлен в inject клиентского модуля, вызов обёрнут в try/catch.
- Изменение клиентское (client.js) — действует после обновления страницы GUI;
  версии 1.3.0 → 1.4.0. Бамп без переустановки: реестр plugin_manager покажет
  1.4.0 после следующей рекомпозиции/переустановки, файлы читаются заново
  через линк уже при следующем обновлении страницы.

## Переносимость

В коде и ресурсах нет абсолютных путей пользователя — проверять grep'ом по
`/Users/` перед коммитом. После любого `install_bundle` возвращать `~`-форму
ссылки в манифесте профиля (практика описана в `expenses/AGENTS.md`).
