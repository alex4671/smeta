/** Display names for the import states, shared by the two import screens. */

const STATE_LABELS: Record<string, string> = {
  pending: "Ожидает обработки",
  processing: "Обрабатывается",
  ready: "Предпросмотр готов",
  writing: "Идёт запись",
  completed: "Импорт завершён",
  failed: "Ошибка импорта",
};

const STATUS_LABELS: Record<string, string> = {
  ok: "Новая позиция",
  duplicate: "Дубликат",
  error: "Ошибка",
};

export function priceImportStateLabel(state: string): string {
  return STATE_LABELS[state] ?? state;
}

export function priceImportStatusLabel(status: string): string {
  return STATUS_LABELS[status] ?? status;
}
