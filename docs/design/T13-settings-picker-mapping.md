# T13 (#85) — Дизайн: пикер полей + маппинг на property (Data Mapping v0.12.0)

Epic #81, тег `obsidian-kinopoisk-plugin:v0.12.0`. Дизайн-спека для developer.
Прототип: `docs/design/t13-settings-prototype.html` (открывается локально в браузере).

## 1. Design intent

Проблема: секция Data Mapping сейчас рендерит **длинный список всех полей API** (19, после T12 — 22) с input на каждое, отдельно для Films и Serials. Пользователь не может «сначала выбрать нужные поля», всё свалено в один список.

Решение (утверждено владельцем): двухшаговый UX внутри каждой вкладки типа:
1. **Пикер полей** — чекбоксы «какие поля включаем» (add/remove).
2. **Маппинг** — строка `field → property` только для **выбранных** полей (существующий паттерн text + type-ahead из v0.10.0 T2).

Никакого длинного списка всех полей в шаге маппинга.

## 2. Область изменения

- Только секция «Data Mapping» в `KinopoiskSettingsTab` (`src/main.ts`): `renderMappingTabs` / `renderMappingContent` (~1612–1764) и запись в `getSettingDefinitions` (~1412–1420, imperitave `render` — оставляем как есть).
- Остальные группы настроек (Updates, detection, templates, Bulk actions, API keys, Behavior) **не трогаем**.
- Вкладка-роутер Films/Serials (`kinopoisk-mapping-tabs`) **переиспользуем как есть** (тот же стиль: две кнопки, активная на `--interactive-accent`).

## 3. Схема настроек (контракт для developer; согласуется с миграцией T19 #94)

```ts
interface KinopoiskPluginSettings {
  // ... существующие поля без изменений ...
  // Включённые поля пикера per-type. Значения — id из API_FIELDS.
  filmFields: string[];
  serialFields: string[];
}
```

Правила:
- `filmMapping` / `serialMapping` **не меняем** (хранение `fieldId → property` остаётся; enrichment и шаблоны продолжают читать их).
- Пикер управляет **видимостью строк маппинга И участием поля в enrichment**: enrichment пишет property только для полей, входящих в `filmFields`/`serialFields` (это единственное изменение поведения enrichment; developer реализует в рамках T13).
- Снятие галочки **не удаляет** запись из `filmMapping`/`serialMapping` (значение сохраняется, поле просто выключено; повторная установка галочки возвращает прежнее значение). Невосстанавливаемое удаление запрещено.
- Поле выбрано, но property пустой (`""`/отсутствует) = поле не маппится (существующая семантика «off»).

Дефолты (`DEFAULT_SETTINGS`):
- `filmFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl"]` (зеркалит дефолтный filmMapping).
- `serialFields: ["webUrl", "ratingKinopoisk", "description", "posterUrl", "seasons", "releasedSeasons"]` (зеркалит дефолтный serialMapping).

Миграция (реализует T19 #94, здесь только контракт): при load, если `filmFields`/`serialFields` отсутствуют в data.json — инициализировать из существующих ключей маппинга, отфильтрованных по текущим id `API_FIELDS` (`Object.keys(filmMapping).filter(id => API_FIELDS.some(f => f.id === id))`); legacy-ключи вне `API_FIELDS` в пикер не попадают. Идемпотентно (повторный load не меняет состояние).

## 4. Состав полей (после T12 #84)

Текущие 19 id из `API_FIELDS` + три новых из T12: `director`, `actors`, `releaseYear`.
Группировка (существующая, расширяется без новых групп):

| Группа | Поля |
|---|---|
| Core | webUrl, nameRu, nameEn, year, type, filmLength, **releaseYear** |
| Ratings | ratingKinopoisk, ratingVoteCount, ratingImdb, ratingFilmCritics, ratingMpaa |
| Text | description, shortDescription, slogan, **director** |
| Lists | countries, genres, **actors** |
| Media | posterUrl |
| Seasons (serials) | seasons, releasedSeasons — только на вкладке Serials (как сейчас) |

Labels новых полей: `Release year`, `Director`, `Actors (top 5)`. (Если T12 примет иные id/labels — следовать T12; структура спеки не меняется.)

## 5. Структура экрана (на каждый таб Films/Serials отдельно)

Порядок сверху вниз внутри `mappingContentEl`:

1. **Summary-строка** (muted): `{k} of {m} fields mapped. Leave a field empty to skip it.`
   где `m` = число выбранных полей, `k` = из них с непустым property.
2. **Пикер «Fields»** — заголовок группы в существующем стиле (12px uppercase muted, как сейчас у групп), ниже — сетка чекбоксов:
   - сетка в 2 колонки при ширине контейнера ≥ 560px, 1 колонка уже (container query или JS-проверка ширины — на developer);
   - каждая строка: чекбокс + label поля + muted-подсказка текущего маппинга `→ kp_rating` / `→ off`;
   - поля сгруппированы теми же подзаголовками групп, что и в п.4 (заголовки групп — внутри сетки, span на всю ширину);
   - переключение чекбокса: обновить `filmFields`/`serialFields` (добавить/убрать id), сохранить (`saveData`), перерендерить только контент маппинга (без full `update()` — иначе теряется фокус/скролл; допустимо перерендерить `mappingContentEl`, как сейчас `renderMappingContent`).
3. **Секция «Mapping»** — заголовок группы `Mapping`, ниже по одной строке `Setting` на каждое **выбранное** поле, в порядке групп п.4:
   - name = label поля;
   - `addText` с `PropertySuggest` (переиспользовать `PropertySuggest` + `mappedProps` из `collectPropertyNames()` — паттерн v0.10.0 T2, не изобретать новый suggest);
   - placeholder `off`, значение = текущий `mapping[id]`;
   - onChange: пустая строка → `delete mapping[id]`, иначе `mapping[id] = value` + `saveData` (существующая логика без изменений);
   - **валидация дублей** (см. §6, состояние 3).
4. **Reset to defaults** (существующая строка, расширить поведение): восстанавливает для активного типа и `filmFields`/`serialFields` (дефолты из §3), и `filmMapping`/`serialMapping` (дефолты из `DEFAULT_SETTINGS`). Desc: `Restore the default fields and mapping for this note type.`

Между пикером и маппингом — отступ как между существующими секциями (14px сверху у заголовка группы).

## 6. Состояния (5-state матрица)

| # | Состояние | Что видит пользователь | Что может | Сохраняется ли ввод |
|---|---|---|---|---|
| 1 | **Пусто / нет выбранных полей** (`filmFields`/`serialFields` = []) | Summary: `0 of 0 fields mapped. Leave a field empty to skip it.` Ниже пикер (все чекбоксы пусты), ниже секция Mapping с empty-text: `No fields selected. Tick fields above to map them.` | Включать поля в пикере | n/a |
| 2 | **Все поля выбраны** | Пикер: все чекбоксы active; Mapping: все поля типа (включая Seasons у Serials) | Всё как обычно | да |
| 3 | **Дубль property у разных полей** | Под КАЖДЫМ затронутым input — warning-строка (мuted + иконка `warning`, не только цвет): `Property "description" is already used by "Description".` Блокировка ввода НЕ вводится (существующее поведение не ломаем; сохранение разрешено) | Исправить любой из дублей | да |
| 4 | **Миграция старых filmMapping/serialMapping** (первый запуск после апдейта) | Пикер по умолчанию выведен из существующих ключей маппинга (T19):mapped-поля активны, остальные нет. Никакого отдельного баннера/экрана не нужно | Всё как обычно | старый маппинг сохранён (T19) |
| 5 | **Валидация имени property** | Пустое значение = «off» (placeholder), без ошибки. Пробелы по краям обрезаются при сохранении (trim). Дубли — состояние 3. Прочих ограничений имени не вводим (Obsidian-properties свободны; PropertySuggest подсказывает существующие) | — | да |

Дополнительные (существующие) состояния сохраняются:
- **Loading**: `Loading properties...` до резолва `collectPropertyNames()` (как сейчас).
- **Ошибка загрузки property-листа**: `Failed to load property list: {message}` + кнопка `Retry` (перезапуск `collectPropertyNames()`; раньше кнопки не было — добавляем, дёшево и закрывает recovery).
- **Disabled**: нет (настройки всегда редактируемы).

## 7. UX writing (точные строки, English — язык продукта)

- Desc секции (в `getSettingDefinitions`, существующая строка «Data Mapping»): `Choose which API fields to copy into your notes, separately for films and serials.` (без изменений).
- Summary: `{k} of {m} fields mapped. Leave a field empty to skip it.`
- Заголовки групп пикера/маппинга: существующие (`Core`, `Ratings`, `Text`, `Lists`, `Media`, `Seasons (serials)`) + новый подзаголовок секции `Fields` и `Mapping`.
- Empty mapping: `No fields selected. Tick fields above to map them.`
- Дубль property: `Property "{prop}" is already used by "{field}".`
- Reset: name `Reset to defaults`, desc `Restore the default fields and mapping for this note type.`, кнопка `Reset`.
- Retry: `Retry`.
- Loading: `Loading properties...` (без изменений).
- Ошибка: `Failed to load property list: {message}` (без изменений).

## 8. Responsive

- Настройки Obsidian — модальное фиксированной ширины; единственный адаптивный элемент — сетка пикера: 2 колонки при ≥ 560px, 1 колонка уже. Строки маппинга — существующие `Setting`-строки (адаптивны сами).
- Мобайл: пикер в 1 колонку; чекбоксы и label не обрезаются (label может переноситься).

## 9. Accessibility

- Пикер — нативные `<input type="checkbox">` + `<label>` (клавиатура/focus из коробки); focus order: табы → summary → сетка пикера (по DOM) → строки маппинга → Reset.
- Warning дубля: текст + иконка (не только цвет), связать с input через `aria-describedby`; сам input остаётся валидным.
- Чекбокс пикера: доступное имя = label поля (подсказка `→ off` — отдельный muted span, не часть label, либо `aria-label` поля без стрелки).
- Кнопки табов: существующее поведение; добавить `aria-pressed` (активный таб) — минимальное улучшение в духе ревью.
- Контраст: использовать только существующие токены темы (`--text-muted`, `--text-normal`, `--interactive-accent`, `--background-modifier-border`) — как в текущем коде.

## 10. Компоненты: переиспользовать

- `PropertySuggest` + `collectPropertyNames()` (существующие).
- Стиль табов Films/Serials (существующий `kinopoisk-mapping-tabs`).
- Стиль заголовков групп (существующий inline-стиль в `renderMappingContent`).
- `Setting` API для строк маппинга и Reset (существующий).
- Новое: только сетка чекбоксов пикера (класс `kinopoisk-field-picker`, стили в том же духе, что существующие inline-стили; без новых зависимостей).

## 11. Границы (anti-scope-creep)

- Не трогать: enrichment-логику сверх гейтинга по `filmFields`/`serialFields`, шаблоны заметок (T14), плейсхолдеры (T14), age-refresh (T18), миграцию data.json (T19 — только контракт из §3), остальные секции настроек.
- Не вводить: drag-and-drop сортировку полей, поиск в пикере, пресеты, «выбрать все/снять все» (нет запроса владельца; при 22 полях чекбоксы и так сканируются за секунду).

## 12. Открытые решения

Нет. Все развилки закрыты выше; id/labels новых полей — следовать T12 #84 при его реализации (структура спеки от этого не зависит).

## 13. Критерии приёмки UI (для tester)

1. Films-таб: пикер показывает все film-поля (без Seasons), маппинг — только выбранные; переключение галочки мгновенно отражается в списке маппинга и в `data.json`.
2. Снятие галочки не стирает значение из `filmMapping` (проверить в data.json; вернуть галочку — значение на месте).
3. Enrichment не пишет property выключенных полей.
4. Дубль property → warning под обоими input, сохранение возможно.
5. Пустой выбор → empty-text из §7.
6. Reset восстанавливает дефолтные поля И маппинг активного типа.
7. Legacy data.json (только filmMapping/serialMapping): пикер активен на ключах старого маппинга (совместно с T19).
8. Вкладки Films/Serials независимы (разные наборы полей и маппингов).