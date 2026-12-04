# План: гейтинг entitlement + подтверждение отзыва ссылки

Составлен 2026-12-04 по коду на `5a11348` + рабочее дерево. Исполнителю читать
целиком перед правками.

## 1. Карта тарифов (entitlements.ts)

Free: variants/materials/approval/act/payments/photos = false (`:70-88`).
Start: те же false (`:90-98`). Pro: все шесть true (`:100-111`). Team/Business
наследуют Pro. Читать только через `getEntitlements` (`entitlement.server.ts:188-209`),
не через `hasProAccess`.

Маппинг документов без своей фичи:

- акты → `act`;
- счета, этапы, ручные платежи, возвраты, онлайн-оплата → `payments`;
- договоры (создание/подпись/расторжение) → `approval`;
- себестоимость, привязка материалов, факты, закупки → `materials`;
- варианты бюджета → `variants`;
- фотоотчёт → `photos`.

Политика: **чтение остаётся, запись гейтится**. Старые акты/счета/договоры/
платежи/согласования/фото остаются видимыми и скачиваемыми; на Free исчезают
формы создания и кнопки решений. Без миграций и удаления данных.

## 2. Хелпер

В `app/lib/billing/entitlement.server.ts`:

```ts
export type FeatureGate =
  | { kind: "allowed"; entitlements: Entitlements }
  | { kind: "unauthenticated" }
  | { kind: "not_entitled"; entitlements: Entitlements; feature: EntitlementFeature };

export function featureGate(e: Entitlements, f: EntitlementFeature): FeatureGate { ... }
export async function gateFeature(userId: string | null, f: EntitlementFeature, now = new Date()): Promise<FeatureGate> {
  if (userId === null) return { kind: "unauthenticated" };
  return featureGate(await getEntitlements(userId, now), f);
}
```

Добавить `FEATURE_GATE_COPY` (title/hint, «доступно на тарифе «Про»») в
`app/lib/billing/feature-copy.ts` и компонент `PlanFeatureNotice`
(`Alert` + ссылка `/billing`, `data-testid="plan-gate-<feature>"`) по образцу
`EstimatePaywall.tsx:18-40`.

## 3. Owner-редактор `_app.estimates.$id.tsx`

Loader: добавить `getEntitlements(user.id)` в `Promise.all` (`:496-538`) и вернуть
`features` рядом с `canViewMoney` (`:604-619`).

Action: после ролевой проверки (`:1201-1205`), до `switch` (`:1212`), карта
intent → фича. При `not_entitled` вернуть 402
`{ error: FEATURE_GATE_COPY[f].hint, feature: f }` через локальный `featureRequired(f)`.

| intent                                             | строки     | фича      |
| -------------------------------------------------- | ---------- | --------- |
| set-variant                                        | :1274-1296 | variants  |
| insert-price-item (kind=material)                  | :1432-1445 | materials |
| attach-material                                    | :1522-1551 | materials |
| add-material-fact / delete-material-fact           | :1901-1930 | materials |
| add/save/delete-milestone                          | :1768-1799 | payments  |
| add-payment / refund-payment / delete-payment      | :1808-1882 | payments  |
| issue-invoice / cancel-invoice                     | :1932-1959 | payments  |
| issue-act                                          | :1961-1990 | act       |
| create-contract / terminate-contract               | :1992-2035 | approval  |
| upload-photo / delete-photo / set-photo-visibility | :1717-1758 | photos    |

`save-item` (`:1358-1389`) не 402: если `!materials` — удалить `cost` из payload;
если `!variants` — удалить `variantGroup`. Остальные значения сохранять. Читать
entitlements только когда `formData.has("cost") || formData.has("variantGroup")`,
чтобы не писать `entitlement_checked` на каждый автосейв.

НЕ гейтить: create-share-link, revoke-share-link, reply-portal-message, save-meta,
save-terms, set-adjustment, разделы/позиции, ревизии, расписание, клиентов/объекты,
duplicate-estimate, PDF.

## 4. UI

- `BudgetVariantPanel` → `PlanFeatureNotice feature="variants"` (`:2520-2524`).
- `EstimateItemRow`: скрыть cost (`:466-478`), variant select (`:505-523`), блок
  материалов (`:559-620`) через пропсы `showCost/showVariant/showMaterials`.
- `EstimateMaterialFactsPanel` → notice (`:2698-2706`).
- `EstimatePaymentsPanel`: пропс `allowed`; скрыть формы `:188, 281, 450, 585, 629`,
  строки/итоги оставить.
- `EstimateInvoicesPanel`: `allowed`; скрыть форму `:99-145`, `canCancel=false`.
- `EstimateActsPanel`: `allowed`; скрыть форму `:129-212`, прогресс оставить.
- `EstimateContractsPanel`: `allowed`; скрыть `:129-143, 187-196`, PDF оставить.
- `EstimatePhotosPanel`: `allowed`; скрыть upload/delete/toggle `:159-218`.
- Procurement: loader 403 + notice, action 402; ссылка `_app.estimates.$id.tsx:2438-2447`.
- `ShareLinkPanel`: пропс `approvalEnabled` для текста `:110-112`.

## 5. Публичная страница `s.$token.tsx`

GET всегда 200. `loadBrand(share.userId)` уже даёт entitlements (`:324-332`).

- `canDecide` = `allows(approval) && ...` (`:333-335`), вернуть `approvalEnabled`.
- `variants` = `allows(variants) ? ... : []` (`:456-463`).
- `contract.canSign` &&= `allows(approval)` (`:539-542`).
- `payment.enabled` &&= `allows(payments)`, `configError=null` (`:400-406`).
- Записи approval/acts/contracts/photos оставить.

POST: перед обработкой платных intent один раз `getEntitlements(share.userId)`:
`contract-code/sign-contract` → approval; `pay` → payments; `select-variant` →
variants; `approve/question/reject` → approval. 402 с
`action.featureUnavailable` (добавить ключ в 4 словаря). Не гейтить `message`.

`PublicApprovalPanel`: добавить `enabled`; при `!enabled` нейтральный текст
`approval.unavailable` и `data-testid="public-approval-unavailable"`.
`PublicPaymentPanel` при `enabled=false` показывает `payment.unavailableDefault`.
Платежная форма без `useFetcher` — не оставлять молчаливый 402: показать notice
или редирект с `?payment=unavailable`.

## 6. Подтверждение отзыва

UI: `ShareLinkPanel.tsx:236-250`; action `:1638-1642`, `revokeShareLink`.
Паттерн: Mantine `Modal` + `useState`, как `EstimateDeleteButton.tsx:43-77`.
Триггер «Отозвать» (оставить), заголовок «Отозвать ссылку?», кнопки «Отмена» и
«Отозвать ссылку» (44px). Текст: старая ссылка и QR перестанут работать, действие
необратимо. Ошибку показывать в модалке; после успеха loader уберёт `active`.

## 7. Тесты (обновление разрешено владельцем)

Добавить `tests/e2e/plan-helpers.ts`: `signUpOnPlan(page, "pro-monthly")` через
`signUp` + `seedSubscription` (`billing-helpers.ts:85-138`).

Засеять Pro вместо Free в: estimate-acts, estimate-approval, estimate-variants,
estimate-contract, invoice, payment-schedule, client-portal, estimate-photos,
material-facts, estimate-materials, procurement, work-schedule.
`estimate-pdf-terms` — Pro + перевернуть assert атрибуции `:173` на
`not.toContain("Сделано в Смете")`.
Не трогать free-сценарии: estimate-share, estimate-attribution, estimate-limit,
mvp-journey free-фаза.

Новый `tests/e2e/entitlement-gates.spec.ts`: Free — формы скрыты, notice видны,
прямой POST intent → 402 + `feature`; public GET 200 без кнопок, crafted POST → 402. Pro-контроль — формы и публичное согласование видны.

Отзыв: в client-portal `:192`, estimate-share `:155`, estimate-pdf-terms `:196`,
mvp-journey `:157` — клик «Отозвать» → диалог → «Отозвать ссылку». В
estimate-share добавить проверку «Отмена» сохраняет ссылку.

Unit: `tests/unit/billing-entitlements.test.ts` — добавить тесты
`gateFeature(null)` → unauthenticated, Free → not_entitled, Pro → allowed.
Доменные unit-тесты (acts/invoice/contracts/variants) не менять: гейт на маршруте.

## 8. Риски

- action всегда перепроверяет план (снимок лоадера не доверять).
- public GET не ломать; старые документы остаются.
- revoke-vs-reissue: при открытом диалоге можно отозвать новую ссылку; при
  возможности передать `shareLink.id` и обновлять по id с 409.
- `telegram` и `priceBook` остаются непроверенными — отметить в отчёте.
- roles (`canViewMoney`) и план — разные проверки, не схлопывать.

## 9. Проверка

`npm run typecheck` → `npm run test -- tests/unit/billing-entitlements.test.ts` →
`npm run test:e2e -- tests/e2e/entitlement-gates.spec.ts` →
`npm run test:e2e -- tests/e2e/estimate-share.spec.ts` → `npm run verify:fast`.
Полный `npm run verify` — лид, в конце.
