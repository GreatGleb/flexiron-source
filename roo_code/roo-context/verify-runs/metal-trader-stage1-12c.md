# Задача 12в — поля меры товара в карточке (Р7)

Цель: `priceUomId`, `pieceLengthM`, `pieceAreaM2` вводятся в карточке товара,
`patchProduct` их пропускает, `mockPatchProduct` их сохраняет и валидирует.

## Что сделано

- `ProductCardPage.vue`: три поля с `data-test` `field-price-uom-id`,
  `field-piece-length-m`, `field-piece-area-m2`; единица цены — `CustomSelect`
  (нативного `<select>` не добавлено). Нормализация одна на оба числа —
  `measureOrNull`: пустая строка (питфолл #50) и `NaN` (питфолл #25) дают `null`,
  ноль остаётся нулём; тем же способом сравнивается «есть ли правка». Пустая
  единица цены уходит как `null` — «как единица продажи».
- `productsService.ts`: `patchProduct` принимает три ключа (`Pick<Product, …>`).
- `mocks/products.ts`: `mockPatchProduct` сохраняет три поля; числа проверяются на
  конечность и неотрицательность (`VALIDATION_ERROR`, 422), `priceUomId` — по
  справочнику единиц (`UOM_NOT_FOUND`, 422).
- `i18n/admin/products.ts`: семь ключей на три языка — `field_price_uom`,
  `field_price_uom_default`, `field_price_uom_hint`, `field_piece_length_m`,
  `field_piece_length_m_hint`, `field_piece_area_m2`, `field_piece_area_m2_hint`.
- `mocks/product-measure-fields.spec.ts`: сохранение, повторное чтение, `null`,
  отказы по коду.

## Почему поля не в `ProductForm`

`frontend_vue/src/composables/useProductCard.ts` объявляет закрытый `ProductForm`
и в outputs задачи не входит. Карточка держит три значения своими `ref`'ами и
отправляет отдельным `patchProduct` перед штатным `save()`, который затем
перезагружает товар и синхронизирует значения из ответа.

## Машинная приёмка

`cd frontend_vue && npm run verify` — код 0, весь свип:
typecheck · lint · dupes (6.31 % при пороге 10 %) · format:check · test:unit
(`97 files passed`, `1467 passed | 3 skipped`).

Первый прогон упал на `format:check` — два моих файла не проходили prettier.
`npx prettier --write src/i18n/admin/products.ts src/services/mocks/product-measure-fields.spec.ts`,
после чего `npm run format:check` — «All matched files use Prettier code style!».
Правка форматирования, не поведения; спека после неё прогнана заново — 7 passed.

Отдельно прогнано исполнителем:
- `npx vitest run src/services/mocks/product-measure-fields.spec.ts` — 7 passed
- `npx vitest run src/services/mocks/` — 32 files, 541 tests passed
- `npx vue-tsc --noEmit` — чисто

Счётчик ссылок `verify` печатает `битых 1010` по 68 документам. Своих ссылок с
номерами строк задача не вводила (места в коде названы именами в бэктиках),
поэтому рост по чужому итогу не мой; журнал этот тоже без номеров строк.

## Инверсии (Л9)

Прогнаны, код возвращён. Прогон: `npx vitest run src/services/mocks/product-measure-fields.spec.ts`.

**Инверсия 1.** В `mockPatchProduct` присваивание `pieceLengthM` заменено на
`existing.pieceLengthM` (поле молча теряется). Итог: `Tests 2 failed | 5 passed (7)`.
Имена упавших тестов дословно, как напечатал vitest:

```
× PATCH stores all three and a re-read returns the same numbers and the same priceUomId 11ms
× a cleared field arrives as null and stays null — «not set» is not zero 2ms
```

**Инверсия 2.** Проверка неизвестного `priceUomId` обёрнута в `if (false)` (условие
не выполняется). Итог: `Tests 1 failed | 6 passed (7)`. Имя упавшего теста:

```
× an unknown priceUomId is refused with UOM_NOT_FOUND, not stored 15ms
```

После возврата кода спека снова зелёная — 7 passed.
