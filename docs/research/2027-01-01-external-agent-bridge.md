# 🔬 Исследовательский отчёт: Внешний триггер функционала плагина Kinopoisk Enricher из headless-агентов
**Дата**: 2027-01-01 (rev.2 — поправки владельца: официальный Obsidian CLI; требование «без физического открытия») | **Тип**: Broad Fan-Out | **Статус**: Завершено

## 1. Executive Summary

ЖЁСТКОЕ требование владельца — «заэнричить любую заметку на выбор без обязательства её физического открытия» — меняет расстановку сил. Основная рекомендация: **официальный Obsidian CLI** (obsidian.md/cli, встроен в приложение 1.12.7+, у нас 1.16.2) как главный канал: `obsidian command id=<command-id>` выполняет ЛЮБые команды плагина (документация: «includes all commands registered by plugins»), `read/property:read/search` с параметрами `file=`/`path=` работают с любым файлом БЕЗ открытия, а `eval code=<js>` — параметризованный канал для вызова внутренних методов плагина. НО: команды Obsidian не принимают аргументов, а `kinopoisk-enrich-current` жёстко привязан к active file — поэтому для требования «любая заметка без открытия» нужен минимальный рефакторинг плагина (~10–15 строк): вынести логику в публичный `enrichFileByPath(path)` (пайплайн уже файл-параметризован: `processFilmSelection(film, file, …)` принимает файл) и вызывать его через `obsidian eval`. Local REST API v5.6.0 — опциональный второй канал (OpenCode-native MCP, SSE-события, токен, structured-доступ), его `POST /commands/{id}/` имеет то же ограничение active-file, а `/open/{path}` нарушает требование. Advanced URI отпадает: его `filepath+commandid` физически ОТКРЫВАЕТ заметку. obsidian-cli (Yakumm) — сторонний мёртвый инструмент, к официальному CLI отношения не имеет.

## 2. Исходная проблема, требование и критерии

- **Что исследовали**: как внешним headless-агентам (OpenCode CLI-сессии на том же macOS) вызывать команды плагина `kinopoisk-enricher` (enrich current/all-films/all-serials/all, check quota, check-updates) внутри десктоп-Obsidian вместо дублирования логики агентом.
- **ЖЁСТКОЕ требование (владелец, дословно)**: «должна быть возможность заэнричить любую заметку на выбор без обязательства её физического открытия».
- **Поправка rev.2**: «Obsidian должен быть запущен» — принимается как данность (сервер живёт внутри приложения), из ограничений убрано.
- **Кандидаты**: (1) официальный Obsidian CLI; (2) community-мосты Local REST API / Advanced URI; (3) свой localhost HTTP-сервер в плагине; (4) file-based IPC; (5) MCP/CLI-мост; (6) obsidian-cli (сторонний).
- **Критерии**: выполнение команд плагина; работа с ЛЮБЫМ файлом без открытия (чтение/запись/поиск + enrich по пути); стоимость внедрения; результат/ошибка наружу; безопасность; применимость к enrich/search.
- **Ограничения**: macOS, Obsidian 1.16.2; vault с remotely-save и obsidian-git (синк-фон для file-вариантов); команды плагина отдают результат только Notice-тостами.

## 3. Официальный Obsidian CLI — факты (проверено на 2027-01-01)

- **Существование**: obsidian.md/cli («Anything you can do in Obsidian you can do from the command line»); доки help.obsidian.md/cli (исходник `obsidianmd/obsidian-help`, `en/Extending Obsidian/Obsidian CLI.md`, 32.7 КБ).
- **Команды палитры/плагинов**: `obsidian commands filter=<prefix>` — список ID; `obsidian command id=<command-id>` — «Execute an Obsidian command… This includes all commands registered by plugins» → все 6 команд kinopoisk-enricher доступны. Аргументов команд НЕ принимают (только `id=`).
- **Файлы без открытия**: у `read`, `append`, `prepend`, `create`, `property:read/set/remove`, `move`, `rename`, `delete`, `wordcount`, `tasks`, `backlinks`, `tags`, `file` — параметры `file=<name>` (link-resolution) и `path=<точный путь>`; по умолчанию active file. `search query=… format=json` — поиск по vault с возвратом путей. Вывод: чтение/запись/поиск ЛЮБОГО файла без открытия — ✅ нативно.
- **eval**: `obsidian eval code=<javascript>` — «Execute JavaScript and return result» — произвольный JS в контексте приложения (доступ к `app.*`, плагинам). Единственный штатный канал передачи ПАРАМЕТРОВ (пути заметки) в логику плагина.
- **Прочее полезное**: `plugin:install id=… enable`, `plugin:reload id=…`, `dev:errors`, `dev:console` (для отладки агентами), `vault=<name>` первым параметром, `--copy`, форматы json/tsv.
- **Установка**: нужен инсталлятор 1.12.7+ (у нас 1.16.2 ✓); Settings → General → Command line interface; регистрация: macOS — симлинк `/usr/local/bin/obsidian` (admin-диалог; ручной fallback `sudo ln -sf /Applications/Obsidian.app/Contents/MacOS/obsidian-cli /usr/local/bin/obsidian`), Linux — `~/.local/bin/obsidian`.
- **Состояние в этом окружении (проверено)**: бинарь ПРИСУТСТВУЕТ в комплекте — `/Applications/Obsidian.app/Contents/MacOS/obsidian-cli` (135 КБ); запуск даёт «Command line interface is not enabled. Please turn it on in Settings > General > Advanced» → фича НЕ включена, симлинков `/usr/local/bin/obsidian` и `~/.local/bin/obsidian` нет. Активация — разовое действие в GUI (тумблер в настройках) + регистрация PATH; агентом из шелла не выполняется (GUI-тумблер).
- **Безопасность**: токен/аутентификация в доках НЕ описаны — CLI работает через локальный канал к запущенному приложению; `eval` = произвольный JS внутри приложения (уровень доверия «локальный пользователь» = shell-доступ). Для headless-агента на машине владельца приемлемо, но это strongest-примитив: использовать осознанно.

## 4. Матрица сравнения (rev.2)

| Критерий | A. Официальный Obsidian CLI **(Рекомендуется)** | B. Local REST API v5.6.0 | C. Advanced URI v2.2.1 | D. Свой HTTP-сервер в плагине | E. File-based IPC | obsidian-cli (Yakumm, сторонний) |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Статус/стоимость | Официальный, встроен в приложение; активация = GUI-тумблер + PATH; **0 community-плагинов** | Установка community-плагина + токен; 0 строк кода | Установка community-плагина; 0 строк | ~50–150 строк + токен + lifecycle | ~100–200 строк + конвенция | Репозиторий удалён (404), наследники микро/заброшены |
| Команды плагина (command id=) | ✅ `obsidian command id=kinopoisk-*` (все 6) | ✅ `POST /commands/{id}/` | ✅ `commandid=` | ✅ прямые вызовы | ✅ через свой код | ❌ |
| Любая заметка БЕЗ открытия (требование) | ⚠️ Частично: read/search/property — да; `command id=enrich-current` — привязан к active file; **решается рефакторингом + `eval`** (см. §5) | ❌ Сам: команды = active file; `/open/{path}` ОТКРЫВАЕТ файл (нарушает требование); structured-путь только через ext-API плагина | ❌ `filepath+commandid` физически ОТКРЫВАЕТ заметку — прямо против требования | ⚠️ Только с рефакторингом (свой endpoint enrich-by-path) | ✅ Параметр path в JSON-очереди нативно | — |
| Чтение/запись/поиск vault | ✅ `read/append/create/property:*/search` c `file=`/`path=`, format=json | ✅ `/vault/` CRUD, PATCH-секции, JsonLogic-поиск, SSE | ❌ (только запись через mode=) | ✅ самописно | ✅ файловый обмен | — |
| Результат/ошибка наружу | Частично: stdout команд; eval возвращает результат; тосты не видны → верификация `read`/`property:read` | Тосты не видны; верификация `/vault/` или SSE | ❌ fire-and-forget | ✅ structured JSON | ✅ result-файл | — |
| Безопасность | Локальный канал без токена (доки); eval = произвольный JS (доверие = local user) | Bearer-токен, bind 127.0.0.1, throttle, `.obsidian` закрыт (403) | Нет аутентификации | Самодел | Нет аутентификации + синк-шум | — |
| Примечания | TUI, автодополнение; `plugin:install/reload`, `dev:errors/console` — отладка агентами | Встроенный MCP `/mcp/` (command_execute/open_file/vault_read/events) — OpenCode-native remote MCP; ext-API для плагинов | Дёшев, годится только как «дёрнуть команду по активному файлу» | Переизобретает A/B | Polling-задержка, гонки; remotely-save/obsidian-git синкают очередь | Мёртв |

## 5. Требование «enrich любую заметку без открытия» — разбор каналов

1. **CLI `command id=kinopoisk-enrich-current` без допилки — ❌**: команды не принимают аргументы; метод привязан к `workspace.getActiveFile()` (main.ts:733–738: «No active file. Open a film or serial note first»). Открыть заметку = нарушить требование.
2. **CLI + минимальный рефакторинг плагина + `eval` — ✅ (рекомендуется)**: в коде пайплайн уже файл-параметризован — `processFilmSelection(film, file, filmName, noteType)` принимает файл (main.ts ~782). Рефакторинг ~10–15 строк: вынести тело `enrichCurrentFile()` после получения файла в публичный `async enrichFileByPath(path: string)` (`app.vault.getAbstractFileByPath` + guard + существующая логика), `enrichCurrentFile()` остаётся тонкой обёрткой. Вызов агента: `obsidian eval code="app.plugins.plugins['kinopoisk-enricher'].enrichFileByPath('Movies/Film.md')"` — без открытия, без UI-переключения. Альтернатива без eval не существует (нет параметризованных команд).
3. **Local REST API — ⚠️ как есть не решает**: `POST /commands/{id}/` = тот же active-file; `/open/{path}` открывает файл. Его ext-API (`addRoute`/`addMcpTool`) может дать structured `enrich-by-path` эндпоинт, но это требует установленного Local REST API и кода в плагине — больше движущихся частей ради того же, что даёт `eval` из коробки.
4. **Advanced URI — ❌ отпадает**: `filepath+commandid` переключает таб на заметку (физическое открытие) — прямо против требования.
5. **Свой HTTP-сервер / file IPC — ❌ избыточны**: решают то же, что A + 10 строк рефакторинга, ценой собственного транспорта/очереди.
6. **Batch-команды** (`enrich-all-films/serials/all`, `check-quota`, `check-updates`) не зависят от active file и доступны как через `command id=` (CLI), так и через REST `/commands/` — без ограничений.

## 6. Доказательства и верификация

- **Официальный CLI**: obsidian.md/cli (страница получена 2027-01-01); доки `obsidianmd/obsidian-help/en/Extending Obsidian/Obsidian CLI.md` (permalink: cli; разделы «Command palette» — `command id=`, «Files and folders» — `file=`/`path=`, «eval», «Troubleshooting/macOS» — симлинк + ручной `sudo ln -sf`). Требование: инсталлятор 1.12.7+.
- **Окружение (проверено shell 2027-01-01)**: `ls /usr/local/bin/obsidian` → нет; `~/.local/bin/obsidian` → нет; `command -v obsidian` → нет; `/Applications/Obsidian.app/Contents/MacOS/obsidian-cli` → есть (135920 байт, 22 дек); прямой запуск `obsidian-cli version|help|commands filter=kinopoisk` → «Command line interface is not enabled. Please turn it on in Settings > General > Advanced» (фича выключена в настройках приложения; в доках путь указан как Settings → General → Command line interface).
- **Код плагина** (`src/main.ts`, 1718 строк): команды — строки 576–632 (id `kinopoisk-check-updates`, `kinopoisk-enrich-current`, `kinopoisk-enrich-all-films`, `kinopoisk-enrich-all-serials`, `kinopoisk-enrich-all`, `kinopoisk-check-quota`); `enrichCurrentFile()` — строки ~732–738 (active file + Notice); `processFilmSelection(film, file, …)` — файл уже параметр; неоднозначный поиск → `FilmSelectionModal` (UI-модалка, ~775–790).
- **Local REST API v5.6.0** (coddingtonbear, push 2026-11-27): `/commands/{id}/`, `/vault/`, `/open/{path}`, MCP `/mcp/` (`command_execute`, `open_file`, `vault_read`, SSE), ext-API `getAPI(app, manifest, 2)`; bind 127.0.0.1 (`src/serverBinding.ts`); `.obsidian` — 403. **Advanced URI v2.2.1** (Vinzent03, релиз 2026-10-18): `docs/Actions/Commands.md` — `commandid` + `filepath` = «открывает файл и затем выполняет команду».
- **Исправление rev.1**: утверждение «obsidian-cli непригоден (репозиторий удалён)» относилось ТОЛЬКО к стороннему Yakumm/obsidian-cli (404 подтверждён); официальный Obsidian CLI существует и является рекомендуемым каналом.

## 7. Итоговая рекомендация и шаги

**Выбор: официальный Obsidian CLI как основной канал + минимальный рефакторинг плагина `enrichFileByPath` + `obsidian eval` как параметризованный вызов. Local REST API — опциональный второй канал, только если понадобятся OpenCode-native MCP-инструменты/SSE-события/токен-модель.**

1. **Активация CLI** (разово, владелец/менеджер в GUI): Obsidian → Settings → General → Command line interface (в ошибке бинаря указано «Settings > General > Advanced») → зарегистрировать PATH (macOS: симлинк `/usr/local/bin/obsidian`, admin-диалог; fallback `sudo ln -sf /Applications/Obsidian.app/Contents/MacOS/obsidian-cli /usr/local/bin/obsidian`) → перезапустить терминал. Проверка: `obsidian version`, `obsidian commands filter=kinopoisk`.
2. **Рефакторинг плагина** (отдельная атомарная задача, ~10–15 строк): публичный `enrichFileByPath(path: string): Promise<void>` (getAbstractFileByPath + guard + существующая логика после получения файла); `enrichCurrentFile()` — обёртка. Без изменения команд и UI.
3. **Рабочие паттерны агента**:
   - Enrich любой заметки без открытия: `obsidian eval code="app.plugins.plugins['kinopoisk-enricher'].enrichFileByPath('Movies/Film.md')"`.
   - Batch/quota/updates: `obsidian command id=kinopoisk-enrich-all-films` (+ `kinopoisk-check-quota` заранее — лимиты kinopoisk API).
   - Верификация без открытия: `obsidian read path="Movies/Film.md"`, `obsidian property:read name=description path="Movies/Film.md"`, `obsidian search query=… format=json`.
4. **Опционально (второй канал)**: Local REST API v5.6.0 — `plugin:install id=obsidian-local-rest-api enable` можно даже из CLI; OpenCode remote MCP `http://127.0.0.1:27123/mcp/` (insecure-порт) или `https://…:27124/mcp/` с Bearer-токеном; SSE-события метаданных для отслеживания завершения long-run. Токен в `.obsidian/plugins/obsidian-local-rest-api/data.json` — не сохранять в Mnemosyne.
5. **Advanced URI** — не используется (открывает файлы, нет результата, нет auth). **File IPC / свой HTTP-сервер** — не нужны.

**Подводные камни (Gotchas)**:
- Команды Obsidian не принимают аргументов — параметризация только через `eval` (или ext-API Local REST API, если он установлен).
- Неоднозначный поиск (несколько совпадений по имени) → `FilmSelectionModal` — интерактивная модалка; headless-вызов застрянет на ней. Митигация: логика уже предпочитает точное совпадение имени+тип; при необходимости добавить флаг «авто-выбор лучшего» в рефакторинге.
- `enrich-all-*` — long-run с лимитами API: команда не await-ится (CLI вернётся сразу); завершение проверять перечитыванием заметок; квоту — `kinopoisk-check-quota` до батча.
- `eval` = произвольный JS в приложении: сильнейший примитив, эквивалент shell-доступа; не раскрывать наружу, не логировать секреты в аргументах.
- CLI не имеет токен-аутентификации (локальный канал доверенного пользователя) — threat model «локальный процесс под тем же пользователем».
- Фича CLI сейчас ВЫКЛЮЧЕНА в настройках приложения (проверено запуском бинаря) — без активации в GUI все CLI-пути не работают; это первый шаг внедрения.
- Результат команд плагина — только Notice-тосты: headless-верификация обязательна через `read`/`property:read`/SSE.