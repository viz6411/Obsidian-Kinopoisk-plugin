# 🔬 Исследовательский отчёт: Внешний триггер функционала плагина Kinopoisk Enricher из headless-агентов
**Дата**: 2027-01-01 | **Тип**: Broad Fan-Out | **Статус**: Завершено

## 1. Executive Summary

Рекомендуется установить community-плагин **Local REST API (coddingtonbear) v5.6.0** — на 2027 год он покрывает задачу полностью и с запасом: умеет **выполнять любые команды Obsidian по HTTP** (`POST /commands/{commandId}/`, включая команды kinopoisk-enricher), имеет **встроенный MCP-сервер** (`/mcp/`, инструменты `command_execute`/`command_list`/`open_file`/`vault_read`/SSE-события) и **API расширений**, через который сам kinopoisk-плагин при желании сможет публиковать свои structured-роуты без написания собственного транспорта. Для OpenCode-агента минимальный канал — `curl` с Bearer-токеном (bind строго 127.0.0.1, подтверждено в исходниках), для агентно-нативного — remote MCP в конфиге OpenCode. Изменение кода kinopoisk-плагина для базового сценария **не требуется вообще**; проверка результата — перечитывание заметки через тот же API. Альтернативы: Advanced URI v2.2.1 (дешевле, но fire-and-forget без результата), свой HTTP-сервер в плагине и file-based IPC (переизобретают A, оправданы только при запрете ставить community-плагины), obsidian-cli — **непригоден** (репозиторий удалён с GitHub).

## 2. Исходная проблема и критерии

- **Что исследовали**: как внешним headless-агентам (OpenCode CLI-сессии на том же macOS) вызывать команды плагина `kinopoisk-enricher` (enrich current/all-films/all-serials/all, check quota, check updates), работающего внутри десктоп-Obsidian, вместо дублирования логики агентом (голый API + ручная правка заметок — хрупко).
- **Кандидаты**: (1) мосты-плагины Local REST API / Advanced URI; (2) встроенный localhost HTTP-сервер в самом плагине; (3) file-based IPC очередью JSON; (4) MCP/CLI-мост; (5) obsidian-cli и утилиты.
- **Ограничения проекта**: macOS, Obsidian 1.16.2 запущено; vault содержит remotely-save и obsidian-git (синхронизация — фон для file-вариантов); сторонних мостов не установлено; плагин isDesktopOnly (Electron/Node доступен); команды плагина отдают результат только UI-тостами (Notice) — headless-вызов не видит результат «из коробки».
- **Критерии**: покрытие команд плагина, стоимость внедрения (код/установка), надёжность (результат/ошибка/,long-running), безопасность (localhost-bind, токен), ограничения (нужен запущенный Obsidian), применимость к enrich/search.

## 3. Матрица сравнения (факты на 2027-01-01)

| Критерий | A. Local REST API v5.6.0 **(Рекомендуется)** | B. Advanced URI v2.2.1 | C. Свой HTTP-сервер в плагине | D. File-based IPC | E. MCP/CLI-мост кастомный | obsidian-cli |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| Механизм | HTTPS-сервер в приложении: `POST /commands/{id}/`, `/open/{path}`, `/vault/`, SSE-события; встроенный MCP `/mcp/` (Streamable HTTP); ext-API для чужих плагинов | `obsidian://adv-uri?vault=&filepath=&commandid=` через `open` из шелла | `http.createServer` в onload плагина, 127.0.0.1 + токен | Агент пишет request-JSON в vault, плагин поллит/слушает, пишет result-JSON | Свой stdio/HTTP MCP поверх A/B/C | — |
| Выполнение команд плагина | ✅ Да, нативно (`command_execute`, REST `/commands/`) | ✅ Да (`commandid` + `filepath` — открыть заметку и выполнить) | ✅ Да (прямые вызовы методов) | ✅ Да (через свой код плагина) | ✅ Да (через транспорт) | ❌ |
| Результат/ошибка наружу | ❌ Тосты не видны; НО: перечитать заметку через `/vault/` или подписаться на SSE-события метаданных | ❌ Fire-and-forget, результата нет | ✅ Structured JSON (пишется самим плагином) | ✅ Result-файл | ✅ | — |
| Стоимость внедрения | Установка плагина + токен; **0 строк кода** в kinopoisk-репо | Установка плагина; 0 строк | ~50–150 строк + токен в настройках + lifecycle | ~100–200 строк + конвенция агента | ~100+ строк, не нужен при A | — |
| Надёжность | Высокая: bind 127.0.0.1 (исходники `serverBinding.ts`), throttle failed auth, conditional writes, SSE | Средняя: URI-обработка асинхронна, без подтверждения | Высокая (in-process), но самописная | Средняя: polling-задержка, гонки, **шум в remotely-save/obsidian-git** | Зависит от bases | — |
| Безопасность | Bearer-токен, localhost-only, `.obsidian` закрыт (403); HTTPS 27124 self-signed (curl `-k`) или opt-in HTTP 27123 | Нет аутентификации (любой локальный процесс может дёрнуть URI) | Самодел: токен+bind+без CORS | Нет аутентификации (тот же пользователь FS) | Наследует base | — |
| Ограничения | Нужен запущенный Obsidian (сервер живёт в приложении) | То же; URI может запустить приложение, сервер — нет | То же + порт/lifecycle | То же + синк-шум | То же | Репозиторий Yakumm/obsidian-cli **удалён (404)**; наследники микро/заброшены → непригоден |
| Применимость к enrich/search | ✅ Все 6 команд; enrich-current через предварительный `/open/{path}` | ✅ Все команды; filepath+commandid для current | ✅ | ✅ | ✅ | ❌ |

Дополнительно рассмотрено и отброшено: `RAIT-09/obsidian-agent-client` (ACP) — обратное направление (агент внутри Obsidian UI), не наш кейс; сторонние MCP-серверы (MarkusPfundstein/mcp-obsidian 4.6k★, cyanheads/obsidian-mcp-server, bitbonsai/mcpvault) — README Local REST API v5.x прямо заявляет: «third-party MCP servers … no longer necessary», встроенный MCP даёт доступ к live-метаданным, active file и command palette; все сторонние ориентированы на контент vault, не на выполнение команд плагинов.

## 4. Доказательства и верификация

- Local REST API: репо `coddingtonbear/obsidian-local-rest-api`, активен (push 2026-11-27, 3341★, 3 open issues), последний релиз **5.6.0 (2026-11-27)**. Эндпоинты из README: `/commands/` GET (список), `/commands/{commandId}/` POST (выполнение), `/open/{path}` POST, `/vault/` CRUD, `/events/` SSE; MCP-инструменты: `command_list`, `command_execute`, `open_file`, `active_file_get_path`, `vault_read/write/patch`, `search_simple/query`, `tag_list`. Bind: `src/serverBinding.test.ts` — `HOST = "127.0.0.1"`, `server.listen(port, HOST, …)`; insecure-порт 27123 opt-in («Settings → Local REST API → Enable HTTP server»). Ext-API: npm `obsidian-local-rest-api` (dev-dep), `getAPI(app, manifest, 2)` → `addRoute`/`addMcpTool`/события; регистрация теряется при reload хоста. Ограничение: запись/чтение внутри `.obsidian` запрещено (403).
- Advanced URI: репо `Vinzent03/obsidian-advanced-uri`, активен (push 2026-10-18, 1237★), релиз **2.2.1 (2026-10-18)**. Docs `Actions/Commands.md`: параметр `commandid` (рекомендуется вместо `commandname`), комбинация `<commandid>, <filepath>` = «открыть файл и затем выполнить команду», параметр `confirm` для модалок. Вызов из терминала macOS: `open "obsidian://adv-uri?vault=…&filepath=…&commandid=kinopoisk-enrich-current"`.
- obsidian-cli: `api.github.com/repos/Yakumm/obsidian-cli` → **404**; поиск GitHub по `obsidian-cli in:name` — только Bip901/obsidian-cli (22★, push 2025-09) и mcky/obsidian-cli (6★, 2024), оба нерелевантны. Вывод: канал недоступен.
- OpenCode: docs opencode.ai/docs/mcp-servers — remote MCP: `mcp.servers.<name> = { type: "remote", url, headers }`, заголовки через `--header`/конфиг; подключается к Streamable HTTP (т.е. к `/mcp/` Local REST API напрямую, кастомный мост не нужен).
- Команды плагина (исходник `src/main.ts`, строки 576–632): id `kinopoisk-check-updates`, `kinopoisk-enrich-current`, `kinopoisk-enrich-all-films`, `kinopoisk-enrich-all-serials`, `kinopoisk-enrich-all`, `kinopoisk-check-quota`; результат — только `Notice`-тосты; `enrichAllNotes` итерирует все заметки с API-вызовами (long-running, квота kinopoisk).

## 5. Итоговая рекомендация и шаги

**Выбор: вариант A — Local REST API v5.6.0 как транспорт; для OpenCode — два канала: (1) curl из bash (минимум трения, 0 кода), (2) remote MCP в конфиге OpenCode (агентно-нативный).**

1. **Установка** (менеджер/владелец, в UI Obsidian): Community plugins → установить и включить *Local REST API*; в Settings → Local REST API взять API key; при проблемах доверия к self-signed серту включить «Enable HTTP server» (→ `http://127.0.0.1:27123`). Токен лежит в `.obsidian/plugins/obsidian-local-rest-api/data.json` — агент читает его в рантайме; **не сохранять в Mnemosyne/память**.
2. **Канал curl (bash-инструмент агента)**: `curl -k -H "Authorization: Bearer <token>" -X POST https://127.0.0.1:27124/commands/kinopoisk-enrich-current/` — для «текущей заметки» сначала `POST /open/<path>` (или MCP `open_file`); для enrich-all — напрямую. Проверка результата: `GET /vault/<note>.md` (frontmatter/постер) или подписка на SSE-события метаданных (`/events/`). Long-running: команда в Obsidian не await-ится, POST вернётся сразу — завершение определять по перечитыванию заметки/событиям, квоту проверять командой `kinopoisk-check-quota` заранее.
3. **Канал remote MCP (OpenCode)**: `mcp.servers.obsidian = { type: "remote", url: "http://127.0.0.1:27123/mcp/", headers: { Authorization: "Bearer <token>" } }` (или https:27124 при доверии CA из `/obsidian-local-rest-api.crt`). Инструменты `command_execute`/`command_list`/`open_file`/`vault_read` закрывают сценарий без написания моста.
4. **Код kinopoisk-плагина не трогаем** (YAGNI). Опциональный future-шаг, только если понадобятся structured-ответы (JSON-статус enrich, прогресс batch): плагин регистрирует **API-расширение** Local REST API (`npm i -D obsidian-local-rest-api`, `getAPI(app, manifest, 2)` → `addRoute`/`addMcpTool`, коллбэки вызывают методы самого плагина). Учтите: при disable/reload Local REST API регистрации нужно повторять (перевешиваться в `onload`/событии хоста).
5. **Резерв**: если установка Local REST API по какой-то причине невозможна — Advanced URI как триггер (`open "obsidian://adv-uri?vault=<vault>&filepath=<note>&commandid=kinopoisk-enrich-current"`), но без результата и без аутентификации; file-based IPC — только при полном запрете community-плагинов (учитывать синк-шум remotely-save/obsidian-git).

**Подводные камни (Gotchas)**:
- Нужен запущенный Obsidian: REST/MCP-сервер живёт внутри приложения; `open obsidian://…` приложение может запустить, но сервер поднимется лишь после загрузки плагина.
- `kinopoisk-enrich-current` зависит от активного файла — всегда сначала открывать целевую заметку (`/open/{path}` / `open_file` / filepath в URI).
- Результат команд — только тосты: headless-агент обязан верифицировать состояние заметок через `/vault/` или события, а не по HTTP-ответу команды.
- `enrich-all-*` — долгая операция с лимитами kinopoisk API: сначала `kinopoisk-check-quota`, батчить осознанно.
- IDs команд стабильны (`kinopoisk-*`) — использовать `commandid`, не `commandname` (локализация).
- Self-signed TLS: curl — `-k`; для MCP-клиентов без доверия CA — insecure-порт 27123 (localhost-only, токен обязателен).
- `.obsidian` через REST недоступен (403) — очередь в конфиг-директории не шарится (и не нужна).
- Сторонние MCP-серверы для Obsidian на 2027 — легаси-путь: встроенный MCP Local REST API покрывает их функционал шире (commands, events, active file).
