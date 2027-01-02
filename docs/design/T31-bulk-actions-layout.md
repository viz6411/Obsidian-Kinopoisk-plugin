# T31 (#108) — Дизайн: раскладка блока Bulk actions (итерация 2)

Epic #106, тег `obsidian-kinopoisk-plugin:v0.13.0`.
**Итерация 2** (фидбек владельца 02.01.2027, комментарий #283 к #108): раскладка итерации 1 **сохранена** (описания на всю ширину + равнозначные кнопки Enrich films / Enrich serials / Enrich both — она принята); изменена только **позиция блока**: после «Rating refresh», перед «Behavior».

Прототип: `docs/design/t30-t32-settings-redesign-prototype-v2.html` — единый прототип ВСЕГО вида настроек (блок «Bulk actions» в общем порядке; состояния T31 — в панели контролов вне окна макета).

Процессное правило: макет утверждён владельцем ДО кода; реализация — только после явного утверждения владельцем.

## 1. Design intent

Без изменений от итерации 1: три действия не должны быть выжаты в узкую колонку с одинаковой CTA «Enrich all». Каждая строка: название действия + описание на всю ширину левой части + своя кнопка с уникальной подписью.

## 2. Позиция блока (изменение итерации 2)

Новый порядок блоков (задан владельцем, п.3 фидбека):

> Updates → Note templates → Kinopoisk API keys → Note detection → Data Mapping (маппинг проперти) → **Rating refresh → Bulk actions → Behavior**

Блок «Bulk actions» (heading и desc без изменений: «Bulk actions» / «Bulk actions for your film and serial notes») переезжает в `getSettingDefinitions()` после группы «Rating refresh» и перед «Behavior». Раскладка строк внутри — из итерации 1 (таблица ниже).

## 3. Структура строки действия (итерация 1, без изменений)

Кастомная строка (не `Setting`), flex-строка:

```
[ название действия            (justify) ]   [ кнопка ]
[ описание — на всю ширину левой части      ]
```

- Левая часть `flex: 1 1 340px`: сверху название (вес 500), под ним описание (muted, 12.5px) на всю ширину.
- Правая часть: кнопка действия. Между строками — разделитель `border-bottom` (у последней нет). При узкой ширине кнопка переносится под описание (`flex-wrap: wrap`).

Названия и подписи кнопок (уникальные, english):

| kind | Название строки | Подпись кнопки |
|---|---|---|
| film | Film notes | Enrich films |
| serial | Serial notes | Enrich serials |
| all | Film and serial notes | Enrich both |

Описания — существующие строки из кода без изменений (фикс копио v0.12.1 T21 #97 не регрессить):
- film: `Search Kinopoisk and enrich every note where "<filmProp>" == "<filmValue>" (skips notes that are not films).`
- serial: `Search Kinopoisk and enrich every note where "<serialProp>" == "<serialValue>" (skips notes that are not serials).`
- all: `Enrich every detected film and serial note in one pass (skips notes that are neither film nor serial).`

Кнопки — одинакового веса (secondary), без `setCta()`.

## 4. Состояния (5-state матрица, без изменений)

| # | Состояние | Что видит пользователь | Что может |
|---|---|---|---|
| 1 | Оба типа настроены (filmOk && serialOk) | Три строки: Film / Serial / Both | Запустить любое |
| 2 | Только film | Строки Film + Both | film / both |
| 3 | Только serial | Строки Serial + Both | serial / both |
| 4 | Детекция не настроена (!filmOk && !serialOk) | Muted-сообщение (§5), кнопок нет | Ничего |
| 5 | Выполняется | Эта кнопка disabled + «Enriching…» до резолва `enrichAllNotes(kind)`; остальные строки не блокируются | Ждать |

Видимость строк — по существующим `filmOk`/`serialOk`. Строка «all» — всегда.

## 5. UX writing (без изменений)

- Muted-сообщение (состояние 4): `Actions are disabled until note detection is configured (property names must not be empty).`
- Названия/кнопки — таблица §3. Во время выполнения: `Enriching…`.

## 6. Responsive

Настройки Obsidian — модальное фиксированной ширины. Описание слева (гибкое), кнопка справа; при нехватке ширины кнопка переносится под текст (`flex-wrap`), описание остаётся читаемой полной шириной. На мобиле — одна колонка, кнопка под описанием.

## 7. Accessibility

- Каждая строка — `role="group"` с `aria-labelledby` на название; кнопка получает `aria-describedby` на описание (имя кнопки = её видимая подпись).
- Нативные `<button>` (клавиатура/focus из коробки); во время выполнения `disabled` (исключает двойной запуск).
- Контраст — существующие токены темы. Focus order: строки сверху вниз, внутри строки — кнопка.

## 8. Компоненты: переиспользовать

Контейнер `actionContainer` и существующий imperative `render()`; стиль muted-сообщения и токены темы. Новое: только раскладка строки действия (итерация 1). Логика `enrichAllNotes` не трогается.

## 9. Границы (anti-scope-creep)

- Не менять: `enrichAllNotes()`, условия `filmOk`/`serialOk`, тексты muted-сообщения и описаний действий; heading/desc блока.
- Не вводить: прогресс-бары, отмену, подтверждение, иконки, пресеты.

## 10. Открытые решения

Нет.

## 11. Критерии приёмки UI (для tester)

1. Блок расположен после «Rating refresh» и перед «Behavior» (новый порядок блоков).
2. Три действия читаемы: описание на всю ширину, уникальные подписи кнопок (§3).
3. Видимость строк соответствует `filmOk`/`serialOk`; при обоих пустых — muted-сообщение §5.
4. Клик → `enrichAllNotes(kind)`, кнопка disabled + «Enriching…» во время выполнения, после — подпись восстановлена.
5. Копио действий не регрессит (T21 #97): харнесты `tests/task89-batch-existing-link.cjs`, `tests/task90-batch-preview-summary.cjs`, `tests/task98-batch-error-counter.cjs` зелёные; `npm run build` OK.
6. Визуальная проверка блока в настройках Obsidian по прототипу v2 (состояния 2–5).