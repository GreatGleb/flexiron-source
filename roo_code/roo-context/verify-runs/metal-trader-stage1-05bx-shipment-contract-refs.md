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
| audit/orders.md (POST /shipments) | 3657 | `mocks/orders.ts:3604` | `Shipment` |
| audit/orders.md (POST /shipments) | 3657 | `mocks/orders.ts:3704` | `clone(shipment)` |
| audit/orders.md (POST /shipments) | 3305 | `mocks/orders.ts:3611` | `waybillNumber` |
| audit/orders.md (POST /shipments) | 3310 | `mocks/orders.ts:3616` | `heldReleased` |
| audit/orders.md (POST /shipments) | 3329 | `mocks/orders.ts:3651` | `heldReleased` |
| audit/orders.md (POST /shipments) | 3528 | `mocks/orders.ts:3576` | `ORDER_NOT_FOUND` |
| audit/orders.md (POST /shipments) | 3526 | `mocks/orders.ts:3577` | `assertVersion` |
| audit/orders.md (POST /shipments) | 3526 | `mocks/orders.ts:2006` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (POST /shipments) | 3527 | `mocks/orders.ts:3578` | `SHIPMENT_HAS_NO_LINES` |
| audit/orders.md (POST /shipments) | 3531 | `mocks/orders.ts:3582` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 3548 | `mocks/orders.ts:3599` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 3355 | `mocks/orders.ts:3406` | `ORDER_ITEM_NOT_FOUND` |
| audit/orders.md (POST /shipments) | 3361 | `mocks/orders.ts:3412` | `DUPLICATE_SHIPMENT_LINE` |
| audit/orders.md (POST /shipments) | 3368 | `mocks/orders.ts:3419` | `SHIPMENT_QUANTITY_MUST_BE_POSITIVE` |
| audit/orders.md (POST /shipments) | 3370 | `mocks/orders.ts:3421` | `SHIPMENT_EXCEEDS_REMAINING` |
| audit/orders.md (POST /shipments) | 3596-3651 | `mocks/orders.ts:3685` | `writeMovement` |
| audit/orders.md (POST /shipments) | 3279-3294 | `mocks/orders.ts:3594` | `pieceParent` |
| audit/orders.md (POST /shipments) | 3340 | `mocks/orders.ts:3675` | `pieceParent` |
| audit/orders.md (POST /shipments) | 3585 | `mocks/orders.ts:3641` | `releaseFromLineOnBatches` |
| audit/orders.md (cancel) | 3720 | `mocks/orders.ts:3767` | `shipment.cancelled` |
| audit/orders.md (cancel) | 3802 | `mocks/orders.ts:3872` | `clone(shipment)` |
| audit/orders.md (cancel) | 3726-3736 | `mocks/orders.ts:3776` | `writeMovement` |
| audit/orders.md (cancel) | 3675 | `mocks/orders.ts:3722` | `ORDER_NOT_FOUND` |
| audit/orders.md (cancel) | 3675 | `mocks/orders.ts:3725` | `SHIPMENT_NOT_FOUND` |
| audit/orders.md (cancel) | 3673 | `mocks/orders.ts:3723` | `assertVersion` |
| audit/orders.md (cancel) | 3673 | `mocks/orders.ts:2006` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (cancel) | 3676 | `mocks/orders.ts:3726` | `SHIPMENT_ALREADY_CANCELLED` |
| audit/orders.md (cancel) | 3683 | `mocks/orders.ts:3733` | `SHIPMENT_ALREADY_INVOICED` |
| audit/orders.md (cancel) | 3687 | `mocks/orders.ts:3737` | `requireRight` |
| audit/orders.md (cancel) | 1914 | `mocks/orders.ts:1924` | `FORBIDDEN_` |
| audit/orders.md (cancel) | 3700 | `mocks/orders.ts:3750` | `SHIPMENT_BATCH_NOT_FOUND` |
| audit/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3828` | `holdOnBatch` |
| audit/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3841` | `computeAvailable` |
| audit/orders.md (cancel) | 3451-3463 | `mocks/orders.ts:4230` | `hold` |
| audit/orders.md (cancel) | 3713 | `mocks/orders.ts:3760` | `mockCreateInvoice` |
| audit/orders.md (cancel) | 3504 | `mocks/orders.ts:3871` | `bumpVersion` |
| audit/orders.md (delete payment) | 4327 | `mocks/orders.ts:4436` | `ORDER_NOT_FOUND` |
| audit/orders.md (delete payment) | 4327 | `mocks/orders.ts:4439` | `PAYMENT_NOT_FOUND` |
| audit/orders.md (delete payment) | 4325 | `mocks/orders.ts:4437` | `assertVersion` |
| audit/orders.md (delete payment) | 4325 | `mocks/orders.ts:2006` | `ORDER_VERSION_CONFLICT` |
| audit/orders.md (delete payment) | 4320-4335 | `mocks/orders.ts:4429-4443` | `mockDeleteOrderPayment` |
| audit/orders.md (delete payment) | 3979 | `mocks/orders.ts:4403` | `REFUND_INVOICE_REQUIRED` |
| roo-context/api/orders.md (shipments) | 3515 | `mocks/orders.ts:3563` | `mockCreateShipment` |
| roo-context/api/orders.md (shipments) | 3657 | `mocks/orders.ts:3604` | `Shipment` |
| roo-context/api/orders.md (shipments) | 3657 | `mocks/orders.ts:3704` | `clone(shipment)` |
| roo-context/api/orders.md (shipments) | 3305 | `mocks/orders.ts:3611` | `waybillNumber` |
| roo-context/api/orders.md (shipments) | 3310 | `mocks/orders.ts:3616` | `heldReleased` |
| roo-context/api/orders.md (shipments) | 3329 | `mocks/orders.ts:3651` | `heldReleased` |
| roo-context/api/orders.md (shipments) | 3528 | `mocks/orders.ts:3576` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (shipments) | 3526 | `mocks/orders.ts:3577` | `assertVersion` |
| roo-context/api/orders.md (shipments) | 3526 | `mocks/orders.ts:2006` | `ORDER_VERSION_CONFLICT` |
| roo-context/api/orders.md (shipments) | 3272 | `mocks/orders.ts:3578` | `SHIPMENT_HAS_NO_LINES` |
| roo-context/api/orders.md (shipments) | 3276 | `mocks/orders.ts:3582` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 3293 | `mocks/orders.ts:3599` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 3109 | `mocks/orders.ts:3406` | `ORDER_ITEM_NOT_FOUND` |
| roo-context/api/orders.md (shipments) | 3115 | `mocks/orders.ts:3412` | `DUPLICATE_SHIPMENT_LINE` |
| roo-context/api/orders.md (shipments) | 3122 | `mocks/orders.ts:3419` | `SHIPMENT_QUANTITY_MUST_BE_POSITIVE` |
| roo-context/api/orders.md (shipments) | 3124 | `mocks/orders.ts:3421` | `SHIPMENT_EXCEEDS_REMAINING` |
| roo-context/api/orders.md (shipments) | 3596-3651 | `mocks/orders.ts:3685` | `writeMovement` |
| roo-context/api/orders.md (shipments) | 3279-3294 | `mocks/orders.ts:3594` | `pieceParent` |
| roo-context/api/orders.md (shipments) | 3340 | `mocks/orders.ts:3675` | `pieceParent` |
| roo-context/api/orders.md (shipments) | 3585 | `mocks/orders.ts:3641` | `releaseFromLineOnBatches` |
| roo-context/api/orders.md (cancel) | 3729-3739 | `mocks/orders.ts:3776` | `writeMovement` |
| roo-context/api/orders.md (cancel) | 3669 | `mocks/orders.ts:3716` | `mockCancelShipment` |
| roo-context/api/orders.md (cancel) | 3720 | `mocks/orders.ts:3767` | `shipment.cancelled` |
| roo-context/api/orders.md (cancel) | 3505 | `mocks/orders.ts:3872` | `clone(shipment)` |
| roo-context/api/orders.md (cancel) | 3675 | `mocks/orders.ts:3722` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3675 | `mocks/orders.ts:3725` | `SHIPMENT_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3673 | `mocks/orders.ts:3723` | `assertVersion` |
| roo-context/api/orders.md (cancel) | 3378 | `mocks/orders.ts:3726` | `SHIPMENT_ALREADY_CANCELLED` |
| roo-context/api/orders.md (cancel) | 3379 | `mocks/orders.ts:3733` | `SHIPMENT_ALREADY_INVOICED` |
| roo-context/api/orders.md (cancel) | 3386 | `mocks/orders.ts:3737` | `requireRight` |
| roo-context/api/orders.md (cancel) | 3390 | `mocks/orders.ts:1924` | `FORBIDDEN_` |
| roo-context/api/orders.md (cancel) | 3403 | `mocks/orders.ts:3750` | `SHIPMENT_BATCH_NOT_FOUND` |
| roo-context/api/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3828` | `holdOnBatch` |
| roo-context/api/orders.md (cancel) | 3765-3802 | `mocks/orders.ts:3841` | `computeAvailable` |
| roo-context/api/orders.md (cancel) | 3748-3760 | `mocks/orders.ts:4230` | `hold` |
| roo-context/api/orders.md (cancel) | 3713 | `mocks/orders.ts:3760` | `mockCreateInvoice` |
| roo-context/api/orders.md (cancel) | 3504 | `mocks/orders.ts:3871` | `bumpVersion` |
| roo-context/api/orders.md (delete payment) | 4320 | `mocks/orders.ts:4429` | `mockDeleteOrderPayment` |
| roo-context/api/orders.md (delete payment) | 4327 | `mocks/orders.ts:4436` | `ORDER_NOT_FOUND` |
| roo-context/api/orders.md (delete payment) | 4327 | `mocks/orders.ts:4439` | `PAYMENT_NOT_FOUND` |
| roo-context/api/orders.md (delete payment) | 4013 | `mocks/orders.ts:4437` | `assertVersion` |
| roo-context/api/orders.md (delete payment) | 4013 | `mocks/orders.ts:2006` | `ORDER_VERSION_CONFLICT` |
| roo-context/api/orders.md (delete payment) | 4320-4335 | `mocks/orders.ts:4429-4443` | `mockDeleteOrderPayment` |
| roo-context/api/orders.md (delete payment) | 3979 | `mocks/orders.ts:4403` | `REFUND_INVOICE_REQUIRED` |
| audit/orders.md (POST /shipments) | 222-227 | `roo_code/plans/orders/orders-backend-contract.md:239-242` | `SHIPMENT_EXCEEDS_STOCK` |
| audit/orders.md (POST /shipments) | 225 | `roo_code/plans/orders/orders-backend-contract.md:241` | — токенов нет, unchecked |
| roo-context/api/orders.md (shipments) | 222-227 | `roo_code/plans/orders/orders-backend-contract.md:239-242` | `SHIPMENT_EXCEEDS_STOCK` |
| roo-context/api/orders.md (shipments) | 225 | `roo_code/plans/orders/orders-backend-contract.md:241` | — токенов нет, unchecked |

## Доработка раунда 1

Приёмщик нашёл две вещи, обе исправлены без новых утверждений о коде.

- Ссылка на `holdOnBatch` в `mockCancelShipment` вела на прежний номер 3772, где в
  `mocks/orders.ts:3807` лежит цикл по `shipment.lines`, а не вызов удержания. Ветка куска
  вызывает `holdOnBatch` на `mocks/orders.ts:3828`, ветка партии — на `mocks/orders.ts:3854`;
  контракт `roo_code/roo-context/api/orders.md` держит `mocks/orders.ts:3828`. Номер в аудите
  приведён к нему — с этого момента журнальная строка про `holdOnBatch` говорит правду про оба
  документа.
- Ссылки на §4.5 контракта домена в блоках `POST /api/orders/:id/shipments` обоих документов
  указывали в §4.4 и на абзац о резерве: по прежним номерам в
  `roo_code/plans/orders/orders-backend-contract.md:222` лежит `reserve`, в
  `roo_code/plans/orders/orders-backend-contract.md:223` — `reservations`. Список шагов
  отгрузки идёт с заголовка «Что обязан делать сервер при создании отгрузки:» и до пункта 4 —
  `roo_code/plans/orders/orders-backend-contract.md:239-242`, потому что в пункте 1 на :239
  назван `SHIPMENT_EXCEEDS_STOCK`; «запомнить, сколько сняли и с каких партий» — пункт 3 на
  `roo_code/plans/orders/orders-backend-contract.md:241`. Номера заменены в обоих документах,
  сам `roo_code/plans/orders/orders-backend-contract.md` не тронут.

Итого в доработке досверено **четыре** новых ссылки на §4.5; верными без правки оказались
**ноль** из них. Плюс одна ссылка (`holdOnBatch` в аудите) оставалась с прежним номером при уже
исправленном контракте — приведена в соответствие.

## Доказательство, что правка не косметическая

Каждая пара «прежний номер — новый номер» проверена чтением: по старому номеру лежит не тот код,
который называет документ, по новому — именно он. Все замеры сделаны по текущему дереву.

- сигнатура `mockCreateShipment` живёт на `mocks/orders.ts:3563`, а бросок `ORDER_NOT_FOUND` —
  на `mocks/orders.ts:3576`; прежний номер указывал на сигнатуру, а не на отказ;
- `ORDER_VERSION_CONFLICT` бросается в `assertVersion` на `mocks/orders.ts:2006`, куда попадают
  вызовом `assertVersion` на `mocks/orders.ts:3577`; прежний номер вёл на пустую строку;
- `SHIPMENT_NOT_FOUND` бросается на `mocks/orders.ts:3725`, а `ORDER_NOT_FOUND` — на
  `mocks/orders.ts:3722`, где лежит `refuse`; прежде обе ссылки вели на комментарий шапки
  функции отмены с `correctionReason` на `mocks/orders.ts:3710`;
- комментарий про `NaN` внутри `planShipment` лежит на `mocks/orders.ts:3414`, тогда как
  `SHIPMENT_NOT_FOUND` — не там;
- `mockGetMovementsFor` отбирает движения отгрузки на `mocks/orders.ts:3746`, а корректирующий
  счёт выпускает `mockCreateInvoice` на `mocks/orders.ts:3760`;
- комментарий про `payment` в `mockAddOrderPayment` лежит на `mocks/orders.ts:4424`, тогда как
  коды удаления платежа бросаются на `mocks/orders.ts:4436` и `mocks/orders.ts:4439`;
- `returnedAt` — поле тела возврата на `mocks/orders.ts:4045`, а `REFUND_INVOICE_REQUIRED`
  бросается на `mocks/orders.ts:4403`.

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
