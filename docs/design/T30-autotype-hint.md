# T30 (#107) — Дизайн: единая подсказка авто-типа в блоке «Note detection» (итерация 2)

Epic #106, тег `obsidian-kinopoisk-plugin:v0.13.0`.
**Итерация 2** (фидбек владельца 02.01.2027, комментарий #282 к #107): вместо двух подсказок (по одной на группу film/serial — модель итерации 1 отклонена) — **ОДНА общая подсказка после названия блока «Note detection»**; поля выбора поля типа и его значения — как сейчас.

Прототип: `docs/design/t30-t32-settings-redesign-prototype-v2.html` — единый прототип ВСЕГО вида настроек (блок «Note detection» в общем порядке; переключатели состояний — вне окна макета).

Процессное правило: макет утверждён владельцем ДО кода; реализация — только после явного утверждения владельцем.

## 1. Design intent

Проблема: пользователь не знает, что тип заметки определяется автоматически, если явный тип не указан, и что ручное свойство+значение приоритетны над автоопределением.

Решение итерации 2: блок «Note detection» (объединяет Film/Serial) с **одной** подсказкой под названием блока. Дублирующая подсказка на каждую из двух групп — УБРАНА (фидбек владельца).

Формулировка соответствует фактическому поведению (`detectNoteType()` ~899 → `inferNoteType()` ~920): явный frontmatter-тип (property+value совпали, case-insensitive) приоритетнее автоопределения; если не совпало — тип выводится из результата поиска Kinopoisk. Инвариант не трогаем.

## 2. Структура блока

Позиция в новом порядке блоков (итерация 2, п.3 фидбека): после «Kinopoisk API Keys», перед «Data Mapping».

```
Note detection                                    ← заголовок группы
<единая подсказка — group desc, текст §5>
Film note                                         ← подзаголовок (существующий стиль uppercase-muted)
  Property name   [ type ]                        ← строка ПОЛЕЙ БЕЗ ИЗМЕНЕНИЙ
  Expected value  [ film ]
Serial note                                       ← подзаголовок
  Property name   [ type ]
  Expected value  [ serial ]
```

- Заголовки групп «Film note detection» / «Serial note detection» и их desc — заменяются подзаголовками «Film note» / «Serial note» + единой подсказкой (терминология продукта — serial; в фидбеке владельца «Series note» = «Serial note»).
- Строки полей: name/desc/control/keys — без изменений (см. §3).

## 3. Область изменения и реализация (заметка developer)

Только `src/main.ts`, `getSettingDefinitions()` (~1894–1928).

Obsidian `SettingDefinitionGroup` НЕ поддерживает вложенные groups (`SettingGroupItem = SettingDefinition | SettingDefinitionPage`). Варианты:

- **(a) минимальный diff**: одна group `heading: "Note detection"` + `desc` = подсказка; items: пустые строки (name only) «Film note» / «Serial note» как подписи-разделители + 4 существующие control-строки.
- **(b)** если пустые строки выглядят неприемлемо в Obsidian — imperative `render` внутри одной настройки: подзаголовки в стиле существующего `createGroupHeading` + 4 `Setting`-строки с биндингом тех же ключей.

Инвариант любого варианта: ключи (`filmNoteProperty`/`filmNoteValue`/`serialNoteProperty`/`serialNoteValue`), name («Property name»/«Expected value»), desc, placeholder, defaultValue полей НЕ меняются; логика `detectNoteType()`/`inferNoteType()` не трогается.

## 4. Состояния

Статичный текст; состояний нет. Подсказка отображается всегда.

## 5. UX writing (точная строка, English)

Одна фраза (основа — формулировка итерации 1, по указанию владельца):

> Notes that don't match the property and value below get their type detected automatically from the Kinopoisk search result — a value you set here always takes precedence.

Закрывает оба требования карточки: (а) авто-тип, если явное значение не совпало; (б) ручное значение приоритетно. «below» корректно — подсказка стоит над полями.

## 6. Responsive

Текст — обычный group desc, адаптивен из коробки (Obsidian переносит строки).

## 7. Accessibility

Новых контролов нет; desc — текстовое описание группы. Доступные имена полей не меняются.

## 8. Компоненты: переиспользовать

Существующий `desc` group-настроек; подзаголовки — существующий стиль `createGroupHeading` (если вариант (b)). Новое: ничего.

## 9. Границы (anti-scope-creep)

- Не менять: логику детекции; остальные группы (порядок блоков — единственное структурное изменение, оно задано владельцем); тексты полей «Property name»/«Expected value».
- Не вводить: две подсказки, модалки, иконки-объяснения.

## 10. Открытые решения

Нет.

## 11. Критерии приёмки UI (для tester)

1. Под единым заголовком «Note detection» ровно ОДНА подсказка (§5, дословно); дублей per-group нет.
2. Поля Property name / Expected value для film и serial — без изменений (keys, desc, значения по умолчанию).
3. Логика не изменена: харнесты `tests/task82-infer-note-type.cjs`, `tests/task88-headless-autoselect.cjs` зелёные; `npm run build` OK.
4. Визуальная проверка блока в настройках Obsidian по прототипу v2 (текст переносится, не обрезается).