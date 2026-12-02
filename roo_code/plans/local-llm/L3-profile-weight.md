# L3 — вес металла по профилю сечения

Проект: Vue 3 + TypeScript, каталог `frontend_vue/`. Тесты — vitest. Задача — чистый модуль домена
со спекой. Интерфейс, моки, сервисы и `domain/cutting.ts` не трогать.

Ветка: `local/L3-profile-weight` от `main`. Один коммит `local: L3 — вес по профилю сечения`.

**Файлы (только эти, оба новые):**
- `frontend_vue/src/domain/profile.ts`
- `frontend_vue/src/domain/profile.spec.ts`

## Типы (объявить в `profile.ts`)

```ts
// ВРЕМЕННО (local-llm): до задачи 2 этапа 4 — потом импорт из types/product.ts и types/settings.ts
export type ProfileShape = 'round_bar' | 'square_bar' | 'hex_bar' | 'flat_bar' | 'round_tube'
  | 'rect_tube' | 'sheet' | 'angle' | 'channel' | 'beam' | 'rebar' | 'other'
export interface ProductProfile {
  shape: ProfileShape
  /** мм; t2 — вторая толщина (стенка) у beam и channel */
  dimsMm: { d?: number; a?: number; b?: number; t?: number; t2?: number }
  gradeId: string | null
  weightSource: 'formula' | 'table'
}
export type MaterialGroup = 'steel' | 'stainless' | 'aluminium' | 'copper' | 'brass' | 'titanium' | 'other'
export interface Grade { id: string; name: string; materialGroup: MaterialGroup; densityKgM3: number }
// конец ВРЕМЕННО

export type DimKey = 'd' | 'a' | 'b' | 't' | 't2'
export type ProfileFailure = 'no_formula' | 'dimension_missing' | 'no_density'
export type Result = { ok: true; value: number } | { ok: false; reason: ProfileFailure }

export const PROFILE_DIMENSIONS: Record<ProfileShape, { required: readonly DimKey[]; optional: readonly DimKey[] }>
/** Первый обязательный ключ формы (в порядке таблицы), который отсутствует или ≤ 0; иначе null. */
export function missingDimension(p: ProductProfile): DimKey | null
export function sectionAreaMm2(p: ProductProfile): Result
export function theoreticalKgPerM(p: ProductProfile, densityKgM3: number | null): Result
export function sheetKgPerM2(p: ProductProfile, densityKgM3: number | null): Result
/** кг на ОДНУ складскую единицу */
export function weightPerWarehouseUnitFromProfile(input: {
  profile: ProductProfile; densityKgM3: number | null; warehouseUomId: string
  pieceLengthM: number | null; pieceAreaM2: number | null
}): Result
export function gradeDensityKgM3(gradeId: string | null, grades: Grade[]): number | null
```

## Таблица `PROFILE_DIMENSIONS` (один в один, порядок ключей — как здесь)

| Форма | required | optional |
|---|---|---|
| `round_bar` | `d` | — |
| `square_bar` | `a` | — |
| `hex_bar` | `a` | — |
| `flat_bar` | `a`, `t` | — |
| `round_tube` | `d`, `t` | — |
| `rect_tube` | `a`, `b`, `t` | — |
| `sheet` | `t` | `a`, `b` |
| `angle` | `a`, `b`, `t` | — |
| `channel` | `a`, `b`, `t`, `t2` | — |
| `beam` | `a`, `b`, `t`, `t2` | — |
| `rebar` | `d` | — |
| `other` | — | — |

## Формулы площади сечения, мм²

| Форма | Площадь |
|---|---|
| `round_bar` | `π d²/4` |
| `square_bar` | `a²` |
| `hex_bar` (a — под ключ) | `√3/2 · a²` |
| `flat_bar` | `a·t` |
| `round_tube` (d — наружный, t — стенка) | `π (d − t) t` |
| `rect_tube` | `2t(a + b) − 4t²` |
| `angle`, `channel`, `beam`, `rebar`, `other` | `no_formula` — вес только табличный |

Лист (`sheet`) — не через площадь. У него `sectionAreaMm2` → `no_formula`, а вес на м² считает
`sheetKgPerM2`.

Порядок проверок в каждой функции:
1. формулы нет → `no_formula`;
2. нет обязательного размера → `dimension_missing`;
3. плотность `null` или ≤ 0 → `no_density`.

Функции:
- **`theoreticalKgPerM`**: кг/м = площадь мм² × 1e-6 × ρ. У `sheet` → `no_formula`.
- **`sheetKgPerM2`**: `t/1000 · ρ`. Только для `sheet`; у других форм → `no_formula`.
- **`weightPerWarehouseUnitFromProfile`** по `warehouseUomId`:
  - `'uom-m'` → кг/м;
  - `'uom-m2'` → кг/м² (лист);
  - `'uom-pcs'` → кг/м × `pieceLengthM` или, у листа, кг/м² × `pieceAreaM2`; нужного из двух
    нет → `dimension_missing`;
  - `'uom-kg'`, `'uom-t'` и любая другая единица → `no_formula`.

  Литералов единиц, кроме этих id, в модуле нет.
- Каждый итоговый вес округлять через `roundQuantity` из `src/domain/quantity.ts` (6 знаков).
  Площадь не округлять.
- **`gradeDensityKgM3`**:
  - `gradeId` равен `null` или марка не найдена → `null`;
  - иначе `densityKgM3` найденной марки.

Числа π и √3 — только в `profile.ts` (`Math.PI`, `Math.sqrt(3)`). Своё правило округления не заводить.

## Спека `profile.spec.ts`

- **Формулы:** по случаю на каждую из семи форм с формулой, круглые числа, расчёт вручную в
  комментарии. Обязательные:
  - труба 60×3, ρ 7850 → 4,22 кг/м: π·57·3 = 537,21 мм² × 7850e-6 = 4,217 → сравнить
    `toBeCloseTo(4.217, 3)`;
  - лист 3 мм, ρ 7850 → 23,55 кг/м².
- **Отказы:** нет размера, нет плотности, `no_formula` у `angle`.
- **Единицы:** `weightPerWarehouseUnitFromProfile` для `uom-m`, `uom-m2`, `uom-pcs` (пруток с
  `pieceLengthM` 6 и лист с `pieceAreaM2` 3), `uom-kg` → `no_formula`, `uom-pcs` без длины →
  `dimension_missing`.
- **Таблица:**
  - `Object.keys(PROFILE_DIMENSIONS)` — ровно 12 форм;
  - `missingDimension` у `beam` без `t2` → `'t2'`;
  - у `sheet` без `a`/`b` (только `t`) → `null`;
  - у `other` → `null`;
  - у `round_bar` с `d: 0` → `'d'`.
- **Марки:** `gradeDensityKgM3` — найдено, не найдено, `null`.

**Инверсии:**
- `(d − t)` → `(d + t)` — краснеет труба;
- убрать `− 4t²` — краснеет профильная труба.

После каждой инверсии вернуть код.

## Приёмка

Из `frontend_vue/`:
1. `npx prettier --write src/domain/profile.ts src/domain/profile.spec.ts`
2. `npx vitest run src/domain/profile.spec.ts`
3. `npm run verify` — зелёный.
4. `grep -rn "Math.PI" src --include=*.ts | grep -v spec` — только `src/domain/profile.ts` (до задачи — пусто).

`git status` — изменены только два файла. В тело коммита — итог инверсий.
