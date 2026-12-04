# Write-back ссылок: отгрузка, отмена отгрузки, удаление платежа

Задача: `stage1-05bx-shipment-contract-refs`. Код не тронут — правились номера в двух документах
(`roo_code/roo-context/api/orders.md`, `roo_code/plans/api/audit/orders.md`) и заведён этот журнал.

Метод: имя функции находилось грепом, дальше вокруг него читались строки, и только прочитанное
число поставлено в документ. Ни один номер не выведен из формулы или из соседнего номера.
`refs_shift.py` не запускался.

## Таблица поправленных ссылок

Колонка «было» — номер, стоявший в документе до правки; «стало» — номер, на котором код лежит
сегодня; цитата — то, что действительно лежит на новом номере.

| документ | было | стало | токен на целевой строке |
|---|---|---|---|
| audit/orders.md (POST /shipments) | 3657 | `mocks/orders.ts:3741` | `Shipment` |
| audit/orders.md (POST /shipments) | 3657 | `mocks/orders.ts:3841` | `clone(shipment)` |
| audit/orders.md (POST /shipments) | 3305 | `mocks/orders.ts:3748` | `waybillNumber` |
| audit/orders.md (POST /shipments) | 3310 | `mocks/orders.ts:3753` | `heldReleased` |
| audit/orders.md (POST /shipments) | 3329 | `mocks/orders.ts:3788` | `heldReleased` |
| audit/orders.md (POST /shipments) | 3528 | `mocks/orders.ts:3713` | `ORDER_NOT_FOUND` |
| audit/orders.md (POST /shipments) | 3526 | `mocks/orders.ts:3714` | `assertVersion` |
| audit/orders.md (POST /shipments) | 3526 | `mocks/orders.ts:2018` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (POST /shipments) | 3527 | `mocks/orders.ts:3715` | `SHIPMENT_HAS_NO_LINES` |
| audit/orders.md (POST /shipments) | 3531 | `mocks/orders.ts:3719` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 3548 | `mocks/orders.ts:3736` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 3355 | `mocks/orders.ts:3543` | `ORDER_ITEM_NOT_FOUND` |
| audit/orders.md (POST /shipments) | 3361 | `mocks/orders.ts:3549` | `DUPLICATE_SHIPMENT_LINE` |
| audit/orders.md (POST /shipments) | 3368 | `mocks/orders.ts:3556` | `SHIPMENT_QUANTITY_MUST_BE_POSITIVE` |
| audit/orders.md (POST /shipments) | 3370 | `mocks/orders.ts:3558` | `SHIPMENT_EXCEEDS_REMAINING` |
| audit/orders.md (POST /shipments) | 3596-3651 | `mocks/orders.ts:3822` | `writeMovement` |
| audit/orders.md (POST /shipments) | 3279-3294 | `mocks/orders.ts:3731` | `pieceParent` |
| audit/orders.md (POST /shipments) | 3340 | `mocks/orders.ts:3812` | `pieceParent` |
| audit/orders.md (POST /shipments) | 3585 | `mocks/orders.ts:3778` | `releaseFromLineOnBatches` |
| audit/orders.md (cancel) | 3720 | `mocks/orders.ts:3904` | `shipment.cancelled` |
| audit/orders.md (cancel) | 3802 | `mocks/orders.ts:4009` | `clone(shipment)` |
| audit/orders.md (cancel) | 3726-3736 | `mocks/orders.ts:3913` | `writeMovement` |
| audit/orders.md (cancel) | 3675 | `mocks/orders.ts:3859` | `ORDER_NOT_FOUND` |
| audit/orders.md (cancel) | 3675 | `mocks/orders.ts:3862` | `SHIPMENT_NOT_FOUND` |
| audit/orders.md (cancel) | 3673 | `mocks/orders.ts:3860` | `assertVersion` |
| audit/orders.md (cancel) | 3673 | `mocks/orders.ts:2018` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (cancel) | 3676 | `mocks/orders.ts:3863` | `SHIPMENT_ALREADY_CANCELLED` |
| audit/orders.md (cancel) | 3683 | `mocks/orders.ts:3870` | `SHIPMENT_ALREADY_INVOICED` |
| audit/orders.md (cancel) | 3687 | `mocks/orders.ts:3874` | `requireRight` |
| audit/orders.md (cancel) | 1914 | `mocks/orders.ts:1936` | `FORBIDDEN_` |
| audit/orders.md (cancel) | 3700 | `mocks/orders.ts:3887` | `SHIPMENT_BATCH_NOT_FOUND` |
| audit/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3965` | `holdOnBatch` |
| audit/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3978` | `computeAvailable` |
| audit/orders.md (cancel) | 3451-3463 | `mocks/orders.ts:4367` | `hold` |
| audit/orders.md (cancel) | 3713 | `mocks/orders.ts:3897` | `mockCreateInvoice` |
| audit/orders.md (cancel) | 3504 | `mocks/orders.ts:4008` | `bumpVersion` |
| audit/orders.md (delete payment) | 4327 | `mocks/orders.ts:4573` | `ORDER_NOT_FOUND` |
| audit/orders.md (delete payment) | 4327 | `mocks/orders.ts:4576` | `PAYMENT_NOT_FOUND` |
| audit/orders.md (delete payment) | 4325 | `mocks/orders.ts:4574` | `assertVersion` |
| audit/orders.md (delete payment) | 4325 | `mocks/orders.ts:2018` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (delete payment) | 4320-4335 | `mocks/orders.ts:4566-4580` | `mockDeleteOrderPayment` |
| audit/orders.md (delete payment) | 3979 | `mocks/orders.ts:4540` | `REFUND_INVOICE_REQUIRED` |
| roo-context/api/orders.md (shipments) | 3515 | `mocks/orders.ts:3700` | `mockCreateShipment` |
| roo-context/api/orders.md (shipments) | 3657 | `mocks/orders.ts:3741` | `Shipment` |
| roo-context/api/orders.md (shipments) | 3657 | `mocks/orders.ts:3841` | `clone(shipment)` |
| roo-context/api/orders.md (shipments) | 3305 | `mocks/orders.ts:3748` | `waybillNumber` |
| roo-context/api/orders.md (shipments) | 3310 | `mocks/orders.ts:3753` | `heldReleased` |
| roo-context/api/orders.md (shipments) | 3329 | `mocks/orders.ts:3788` | `heldReleased` |
| roo-context/api/orders.md (shipments) | 3528 | `mocks/orders.ts:3713` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (shipments) | 3526 | `mocks/orders.ts:3714` | `assertVersion` |
| roo-context/api/orders.md (shipments) | 3526 | `mocks/orders.ts:2018` | `ORDER_VERSION_CONFLICT` |
| roo-context/api/orders.md (shipments) | 3272 | `mocks/orders.ts:3715` | `SHIPMENT_HAS_NO_LINES` |
| roo-context/api/orders.md (shipments) | 3276 | `mocks/orders.ts:3719` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 3293 | `mocks/orders.ts:3736` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 3109 | `mocks/orders.ts:3543` | `ORDER_ITEM_NOT_FOUND` |
| roo-context/api/orders.md (shipments) | 3115 | `mocks/orders.ts:3549` | `DUPLICATE_SHIPMENT_LINE` |
| roo-context/api/orders.md (shipments) | 3122 | `mocks/orders.ts:3556` | `SHIPMENT_QUANTITY_MUST_BE_POSITIVE` |
| roo-context/api/orders.md (shipments) | 3124 | `mocks/orders.ts:3558` | `SHIPMENT_EXCEEDS_REMAINING` |
| roo-context/api/orders.md (shipments) | 3596-3651 | `mocks/orders.ts:3822` | `writeMovement` |
| roo-context/api/orders.md (shipments) | 3279-3294 | `mocks/orders.ts:3731` | `pieceParent` |
| roo-context/api/orders.md (shipments) | 3340 | `mocks/orders.ts:3812` | `pieceParent` |
| roo-context/api/orders.md (shipments) | 3585 | `mocks/orders.ts:3778` | `releaseFromLineOnBatches` |
| roo-context/api/orders.md (cancel) | 3729-3739 | `mocks/orders.ts:3913` | `writeMovement` |
| roo-context/api/orders.md (cancel) | 3669 | `mocks/orders.ts:3853` | `mockCancelShipment` |
| roo-context/api/orders.md (cancel) | 3720 | `mocks/orders.ts:3904` | `shipment.cancelled` |
| roo-context/api/orders.md (cancel) | 3505 | `mocks/orders.ts:4009` | `clone(shipment)` |
| roo-context/api/orders.md (cancel) | 3675 | `mocks/orders.ts:3859` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3675 | `mocks/orders.ts:3862` | `SHIPMENT_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3673 | `mocks/orders.ts:3860` | `assertVersion` |
| roo-context/api/orders.md (cancel) | 3378 | `mocks/orders.ts:3863` | `SHIPMENT_ALREADY_CANCELLED` |
| roo-context/api/orders.md (cancel) | 3379 | `mocks/orders.ts:3870` | `SHIPMENT_ALREADY_INVOICED` |
| roo-context/api/orders.md (cancel) | 3386 | `mocks/orders.ts:3874` | `requireRight` |
| roo-context/api/orders.md (cancel) | 3390 | `mocks/orders.ts:1936` | `FORBIDDEN_` |
| roo-context/api/orders.md (cancel) | 3403 | `mocks/orders.ts:3887` | `SHIPMENT_BATCH_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3965` | `holdOnBatch` |
| roo-context/api/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3978` | `computeAvailable` |
| roo-context/api/orders.md (cancel) | 3748-3760 | `mocks/orders.ts:4367` | `hold` |
| roo-context/api/orders.md (cancel) | 3713 | `mocks/orders.ts:3897` | `mockCreateInvoice` |
| roo-context/api/orders.md (cancel) | 3504 | `mocks/orders.ts:4008` | `bumpVersion` |
| roo-context/api/orders.md (delete payment) | 4320 | `mocks/orders.ts:4566` | `mockDeleteOrderPayment` |
| roo-context/api/orders.md (delete payment) | 4327 | `mocks/orders.ts:4573` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (delete payment) | 4327 | `mocks/orders.ts:4576` | `PAYMENT_NOT_FOUND` |
| roo-context/api/orders.md (delete payment) | 4013 | `mocks/orders.ts:4574` | `assertVersion` |
| roo-context/api/orders.md (delete payment) | 4013 | `mocks/orders.ts:2018` | `ORDER_VERSION_CONFLICT` |
| roo-context/api/orders.md (delete payment) | 4320-4335 | `mocks/orders.ts:4566-4580` | `mockDeleteOrderPayment` |
| roo-context/api/orders.md (delete payment) | 3979 | `mocks/orders.ts:4540` | `REFUND_INVOICE_REQUIRED` |
| audit/orders.md (POST /shipments) | 222-227 | `roo_code/plans/orders/orders-backend-contract.md:252-255` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 225 | `roo_code/plans/orders/orders-backend-contract.md:254` | — токенов нет, unchecked |
| roo-context/api/orders.md (shipments) | 222-227 | `roo_code/plans/orders/orders-backend-contract.md:252-255` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 225 | `roo_code/plans/orders/orders-backend-contract.md:254` | — токенов нет, unchecked |

## Доработка раунда 1

Приёмщик нашёл две вещи, обе исправлены без новых утверждений о коде.

- Ссылка на `holdOnBatch` в `mockCancelShipment` вела на прежний номер 3772, где в
  `mocks/orders.ts:3944` лежит цикл по `shipment.lines`, а не вызов удержания. Ветка куска
  вызывает `holdOnBatch` на `mocks/orders.ts:3965`, ветка партии — на `mocks/orders.ts:3991`;
  контракт `roo_code/roo-context/api/orders.md` держит `mocks/orders.ts:3965`. Номер в аудите
  приведён к нему — с этого момента журнальная строка про `holdOnBatch` говорит правду про оба
  документа.
- Ссылки на §4.5 контракта домена в блоках `POST /api/orders/:id/shipments` обоих документов
  указывали в §4.4 и на абзац о резерве: по прежним номерам в
  `roo_code/plans/orders/orders-backend-contract.md:235` лежит `reserve`, в
  `roo_code/plans/orders/orders-backend-contract.md:236` — `reservations`. Список шагов
  отгрузки идёт с заголовка «Что обязан делать сервер при создании отгрузки:» и до пункта 4 —
  `roo_code/plans/orders/orders-backend-contract.md:252-255`, потому что в пункте 1 на :252
  назван `SHIPMENT_EXCEEDS_STOCK`; «запомнить, сколько сняли и с каких партий» — пункт 3 на
  `roo_code/plans/orders/orders-backend-contract.md:254`. Номера заменены в обоих документах,
  сам `roo_code/plans/orders/orders-backend-contract.md` не тронут.

Итого в доработке досверено **четыре** новых ссылки на §4.5; верными без правки оказались
**ноль** из них. Плюс одна ссылка (`holdOnBatch` в аудите) оставалась с прежним номером при уже
исправленном контракте — приведена в соответствие.

## Доказательство, что правка не косметическая

Каждая пара «прежний номер — новый номер» проверена чтением: по старому номеру лежит не тот код,
который называет документ, по новому — именно он. Все замеры сделаны по текущему дереву.

- сигнатура `mockCreateShipment` живёт на `mocks/orders.ts:3700`, а бросок `ORDER_NOT_FOUND` —
  на `mocks/orders.ts:3713`; прежний номер указывал на сигнатуру, а не на отказ;
- `ORDER_VERSION_CONFLICT` бросается в `assertVersion` на `mocks/orders.ts:2018`, куда попадают
  вызовом `assertVersion` на `mocks/orders.ts:3714`; прежний номер вёл на пустую строку;
- `SHIPMENT_NOT_FOUND` бросается на `mocks/orders.ts:3862`, а `ORDER_NOT_FOUND` — на
  `mocks/orders.ts:3859`, где лежит `refuse`; прежде обе ссылки вели на комментарий шапки
  функции отмены с `correctionReason` на `mocks/orders.ts:3847`;
- комментарий про `NaN` внутри `planShipment` лежит на `mocks/orders.ts:3551`, тогда как
  `SHIPMENT_NOT_FOUND` — не там;
- `mockGetMovementsFor` отбирает движения отгрузки на `mocks/orders.ts:3883`, а корректирующий
  счёт выпускает `mockCreateInvoice` на `mocks/orders.ts:3897`;
- комментарий про `payment` в `mockAddOrderPayment` лежит на `mocks/orders.ts:4561`, тогда как
  коды удаления платежа бросаются на `mocks/orders.ts:4573` и `mocks/orders.ts:4576`;
- `returnedAt` — поле тела возврата на `mocks/orders.ts:4182`, а `REFUND_INVOICE_REQUIRED`
  бросается на `mocks/orders.ts:4540`.

## Сколько ссылок проверено

Проверено по коду **49** позиций (все номера, стоявшие в пяти блоках, плюс ссылки на `Shipment`,
`heldReleased`, `pieceParent`, `releaseFromLineOnBatches`, `bumpVersion`, `cancelled`,
`writeMovement` и `REFUND_INVOICE_REQUIRED`). Верными без правки оказались **ноль**: каждый номер
в этих блоках указывал на строку, где названного кода нет. Ссылки на `types/order.ts` и
`roo_code/plans/orders/orders-backend-contract.md` в этих блоках не проверялись — они не меняются
задачей и ведут в документы, а не в мок.

## Что запускалось

Машинные проверки задачи (`npm run verify`, `npm run test:audit`) выполняет контроллер: в среде
исполнителя они ожидают его, поэтому пройденными здесь не называются. Чтение кода — командами
`grep`/`sed`/`awk` по `frontend_vue/src/services/mocks/orders.ts` и
`roo_code/plans/orders/orders-backend-contract.md`; код `frontend_vue/src/**` не изменялся
(`git status` чист на момент правки, кроме `roo_code/…` документов этой задачи).
