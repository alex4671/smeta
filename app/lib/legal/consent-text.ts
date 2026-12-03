/**
 * The exact words a visitor accepts. They live in a client-safe module so the
 * consent pages and the checkbox label render the same text the journal hashes.
 */
export const AUTOPAYMENT_CONSENT_TEXT =
  "Я разрешаю регулярные автоматические списания стоимости выбранного тарифа с сохраняемой карты в начале каждого периода оплаты до отмены подписки. Первое списание происходит сегодня. Отменить подписку можно в любое время в аккаунте; после отмены будущие списания прекратятся.";

export const PERSONAL_DATA_CONSENT_TEXT =
  "Я согласен на обработку моих персональных данных для работы сервиса и оформления подписки, включая передачу данных, необходимых для проведения платежей и формирования чеков, в ЮKassa, на условиях Политики конфиденциальности.";

/**
 * The exact words the customer accepts when approving, rejecting or asking a
 * question about an estimate. The approval record stores this text and its
 * version, never a value sent by the browser.
 */
export const ESTIMATE_APPROVAL_CONSENT_VERSION = "2026-12-03";

export const ESTIMATE_APPROVAL_CONSENT_TEXT =
  "Я согласен на обработку моих персональных данных (имя, телефон и, если указан, адрес электронной почты) для рассмотрения и согласования сметы, а также подтверждаю, что ознакомился с условиями сметы и Политикой конфиденциальности.";

/**
 * The exact words the customer accepts when signing the contract of work with
 * a simple electronic signature. The evidence stores this text and its
 * version, never a value sent by the browser.
 */
export const ESTIMATE_CONTRACT_CONSENT_VERSION = "2026-12-03";

export const ESTIMATE_CONTRACT_CONSENT_TEXT =
  "Я ознакомился с условиями договора подряда и сметой, подтверждаю своё согласие с ними и подписываю договор простой электронной подписью. Я также согласен на обработку моих персональных данных (имя, телефон и, если указан, адрес электронной почты) на условиях Политики конфиденциальности.";
