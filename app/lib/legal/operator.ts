/**
 * The operator's details are launch-time data, not product copy. The brackets
 * are intentionally visible: a deployment that forgets to fill them should look
 * unfinished, not silently invent a legal entity.
 */
export const LEGAL_OPERATOR = {
  name: "[ИП Фамилия Имя Отчество]",
  inn: "[ИНН]",
  ogrnip: "[ОГРНИП]",
  address: "[адрес регистрации]",
  bank: "[наименование банка]",
  account: "[расчётный счёт]",
  supportEmail: "al.kulchenko@gmail.com",
} as const;

export const LEGAL_DRAFT_NOTE =
  "Черновик. Реквизиты в квадратных скобках нужно заполнить, а текст — проверить у юриста до приёма реальных платежей. Это не юридическая консультация.";
