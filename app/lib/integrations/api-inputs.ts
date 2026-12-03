import {
  CLIENT_NAME_MAX,
  CLIENT_NEXT_ACTION_MAX,
  CLIENT_NOTE_MAX,
  CLIENT_PHONE_MAX,
  OBJECT_ADDRESS_MAX,
  OBJECT_NAME_MAX,
  OBJECT_NOTE_MAX,
} from "../clients/clients";
import {
  ESTIMATE_ADDRESS_MAX,
  ESTIMATE_NOTE_MAX,
  ESTIMATE_NUMBER_MAX,
  ESTIMATE_PHONE_MAX,
  ESTIMATE_TEXT_MAX,
  ESTIMATE_TITLE_MAX,
  ITEM_NAME_MAX,
  ITEM_UNIT_MAX,
  SECTION_TITLE_MAX,
} from "../estimates/inputs";

/**
 * Request-body validation for the public API.
 *
 * It is deliberately hand-written: the API needs the first bad field and a
 * sentence a human integrating against it can act on, not a library's nested
 * error tree. The limits are the editor's limits, imported rather than copied,
 * so a value accepted through the UI is accepted here and the other way round.
 */

export type ApiParseResult<T> =
  | { ok: true; value: T }
  | { ok: false; field: string; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function optionalString(
  value: unknown,
  field: string,
  max: number,
): ApiParseResult<string | null> {
  if (value === undefined || value === null) return { ok: true, value: null };

  if (typeof value !== "string") {
    return { ok: false, field, error: field + " должен быть строкой." };
  }

  const trimmed = value.trim();

  if (trimmed.length > max) {
    return {
      ok: false,
      field,
      error: field + " длиннее " + max + " символов.",
    };
  }

  return { ok: true, value: trimmed.length === 0 ? null : trimmed };
}

function requiredString(
  value: unknown,
  field: string,
  max: number,
): ApiParseResult<string> {
  if (typeof value !== "string" || value.trim().length === 0) {
    return { ok: false, field, error: "Укажите " + field + "." };
  }

  const trimmed = value.trim();

  if (trimmed.length > max) {
    return {
      ok: false,
      field,
      error: field + " длиннее " + max + " символов.",
    };
  }

  return { ok: true, value: trimmed };
}

function optionalDate(
  value: unknown,
  field: string,
): ApiParseResult<Date | null> {
  if (value === undefined || value === null || value === "") {
    return { ok: true, value: null };
  }

  if (typeof value !== "string") {
    return { ok: false, field, error: field + " должен быть датой." };
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());

  if (!match) {
    return {
      ok: false,
      field,
      error: field + " должен быть в формате ГГГГ-ММ-ДД.",
    };
  }

  const [, year, month, day] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));

  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== Number(year) ||
    date.getUTCMonth() !== Number(month) - 1 ||
    date.getUTCDate() !== Number(day)
  ) {
    return { ok: false, field, error: "Такой даты нет." };
  }

  return { ok: true, value: date };
}

function optionalId(
  value: unknown,
  field: string,
): ApiParseResult<string | null> {
  return optionalString(value, field, 200);
}

export type ApiEstimateLineInput = {
  name: string;
  unit: string;
  quantityMilli: number;
  unitPriceMinor: number;
};

export type ApiEstimateSectionInput = {
  title: string;
  items: ApiEstimateLineInput[];
};

export type ApiCreateEstimateInput = {
  title: string;
  number: string | null;
  documentDate: Date | null;
  validUntil: Date | null;
  clientId: string | null;
  objectId: string | null;
  clientName: string | null;
  clientPhone: string | null;
  objectName: string | null;
  address: string | null;
  note: string | null;
  sections: ApiEstimateSectionInput[];
};

export type ApiUpdateEstimateInput = {
  title?: string;
  number?: string | null;
  documentDate?: Date | null;
  validUntil?: Date | null;
  clientId?: string | null;
  objectId?: string | null;
  clientName?: string | null;
  clientPhone?: string | null;
  objectName?: string | null;
  address?: string | null;
  note?: string | null;
};

const MAX_SECTIONS = 50;
const MAX_LINES = 500;

function parseLine(
  value: unknown,
  index: number,
): ApiParseResult<ApiEstimateLineInput> {
  if (!isRecord(value)) {
    return {
      ok: false,
      field: "sections[" + index + "].items",
      error: "Строка сметы должна быть объектом.",
    };
  }

  const name = requiredString(value.name, "name", ITEM_NAME_MAX);
  if (!name.ok) return name;

  const unit = requiredString(value.unit, "unit", ITEM_UNIT_MAX);
  if (!unit.ok) return unit;

  const quantity = value.quantityMilli;
  if (
    typeof quantity !== "number" ||
    !Number.isSafeInteger(quantity) ||
    quantity < 0
  ) {
    return {
      ok: false,
      field: "quantityMilli",
      error: "quantityMilli — целое неотрицательное число тысячных.",
    };
  }

  const price = value.unitPriceMinor;
  if (typeof price !== "number" || !Number.isSafeInteger(price) || price < 0) {
    return {
      ok: false,
      field: "unitPriceMinor",
      error: "unitPriceMinor — целое неотрицательное число копеек.",
    };
  }

  return {
    ok: true,
    value: {
      name: name.value,
      unit: unit.value,
      quantityMilli: quantity,
      unitPriceMinor: price,
    },
  };
}

function parseSections(
  value: unknown,
): ApiParseResult<ApiEstimateSectionInput[]> {
  if (value === undefined || value === null) return { ok: true, value: [] };

  if (!Array.isArray(value)) {
    return {
      ok: false,
      field: "sections",
      error: "sections должен быть массивом.",
    };
  }

  if (value.length > MAX_SECTIONS) {
    return {
      ok: false,
      field: "sections",
      error: "Не больше " + MAX_SECTIONS + " разделов за запрос.",
    };
  }

  let lineCount = 0;
  const sections: ApiEstimateSectionInput[] = [];

  for (const [index, entry] of value.entries()) {
    if (!isRecord(entry)) {
      return {
        ok: false,
        field: "sections",
        error: "Раздел должен быть объектом.",
      };
    }

    const title = requiredString(
      entry.title ?? "Работы",
      "title",
      SECTION_TITLE_MAX,
    );
    if (!title.ok) return title;

    const rawItems = entry.items;

    if (rawItems !== undefined && !Array.isArray(rawItems)) {
      return {
        ok: false,
        field: "items",
        error: "items должен быть массивом.",
      };
    }

    const items: ApiEstimateLineInput[] = [];

    for (const rawItem of rawItems ?? []) {
      const item = parseLine(rawItem, index);

      if (!item.ok) return item;

      items.push(item.value);
    }

    lineCount += items.length;

    if (lineCount > MAX_LINES) {
      return {
        ok: false,
        field: "items",
        error: "Не больше " + MAX_LINES + " строк за запрос.",
      };
    }

    sections.push({ title: title.value, items });
  }

  return { ok: true, value: sections };
}

export function parseCreateEstimateBody(
  body: unknown,
): ApiParseResult<ApiCreateEstimateInput> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const title = requiredString(body.title, "title", ESTIMATE_TITLE_MAX);
  if (!title.ok) return title;

  const number = optionalString(body.number, "number", ESTIMATE_NUMBER_MAX);
  if (!number.ok) return number;

  const documentDate = optionalDate(body.documentDate, "documentDate");
  if (!documentDate.ok) return documentDate;

  const validUntil = optionalDate(body.validUntil, "validUntil");
  if (!validUntil.ok) return validUntil;

  const clientId = optionalId(body.clientId, "clientId");
  if (!clientId.ok) return clientId;

  const objectId = optionalId(body.objectId, "objectId");
  if (!objectId.ok) return objectId;

  const clientName = optionalString(
    body.clientName,
    "clientName",
    ESTIMATE_TEXT_MAX,
  );
  if (!clientName.ok) return clientName;

  const clientPhone = optionalString(
    body.clientPhone,
    "clientPhone",
    ESTIMATE_PHONE_MAX,
  );
  if (!clientPhone.ok) return clientPhone;

  const objectName = optionalString(
    body.objectName,
    "objectName",
    ESTIMATE_TEXT_MAX,
  );
  if (!objectName.ok) return objectName;

  const address = optionalString(body.address, "address", ESTIMATE_ADDRESS_MAX);
  if (!address.ok) return address;

  const note = optionalString(body.note, "note", ESTIMATE_NOTE_MAX);
  if (!note.ok) return note;

  const sections = parseSections(body.sections);
  if (!sections.ok) return sections;

  return {
    ok: true,
    value: {
      title: title.value,
      number: number.value,
      documentDate: documentDate.value,
      validUntil: validUntil.value,
      clientId: clientId.value,
      objectId: objectId.value,
      clientName: clientName.value,
      clientPhone: clientPhone.value,
      objectName: objectName.value,
      address: address.value,
      note: note.value,
      sections: sections.value,
    },
  };
}

export function parseUpdateEstimateBody(
  body: unknown,
): ApiParseResult<ApiUpdateEstimateInput> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const value: ApiUpdateEstimateInput = {};
  let touched = 0;

  if (body.title !== undefined) {
    const title = requiredString(body.title, "title", ESTIMATE_TITLE_MAX);
    if (!title.ok) return title;
    value.title = title.value;
    touched += 1;
  }

  for (const [field, max] of [
    ["number", ESTIMATE_NUMBER_MAX],
    ["clientName", ESTIMATE_TEXT_MAX],
    ["clientPhone", ESTIMATE_PHONE_MAX],
    ["objectName", ESTIMATE_TEXT_MAX],
    ["address", ESTIMATE_ADDRESS_MAX],
    ["note", ESTIMATE_NOTE_MAX],
  ] as const) {
    if (body[field] === undefined) continue;

    const parsed = optionalString(body[field], field, max);
    if (!parsed.ok) return parsed;
    value[field] = parsed.value;
    touched += 1;
  }

  for (const field of ["clientId", "objectId"] as const) {
    if (body[field] === undefined) continue;

    const parsed = optionalId(body[field], field);
    if (!parsed.ok) return parsed;
    value[field] = parsed.value;
    touched += 1;
  }

  for (const field of ["documentDate", "validUntil"] as const) {
    if (body[field] === undefined) continue;

    const parsed = optionalDate(body[field], field);
    if (!parsed.ok) return parsed;
    value[field] = parsed.value;
    touched += 1;
  }

  if (touched === 0) {
    return { ok: false, field: "body", error: "Нет полей для обновления." };
  }

  return { ok: true, value };
}

export type ApiClientInput = {
  name: string;
  phone: string | null;
  note: string;
  nextAction: string;
};

export type ApiObjectInput = {
  name: string;
  address: string | null;
  clientId: string | null;
  note: string;
};

function parseClientFields(
  body: Record<string, unknown>,
  { requireName }: { requireName: boolean },
): ApiParseResult<Partial<ApiClientInput>> {
  const value: Partial<ApiClientInput> = {};

  if (body.name !== undefined || requireName) {
    const name = requiredString(body.name, "name", CLIENT_NAME_MAX);
    if (!name.ok) return name;
    value.name = name.value;
  }

  if (body.phone !== undefined) {
    const phone = optionalString(body.phone, "phone", CLIENT_PHONE_MAX);
    if (!phone.ok) return phone;
    value.phone = phone.value;
  }

  if (body.note !== undefined) {
    const note = optionalString(body.note, "note", CLIENT_NOTE_MAX);
    if (!note.ok) return note;
    value.note = note.value ?? "";
  }

  if (body.nextAction !== undefined) {
    const nextAction = optionalString(
      body.nextAction,
      "nextAction",
      CLIENT_NEXT_ACTION_MAX,
    );
    if (!nextAction.ok) return nextAction;
    value.nextAction = nextAction.value ?? "";
  }

  return { ok: true, value };
}

export function parseCreateClientBody(
  body: unknown,
): ApiParseResult<ApiClientInput> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const parsed = parseClientFields(body, { requireName: true });
  if (!parsed.ok) return parsed;

  return {
    ok: true,
    value: {
      name: parsed.value.name ?? "",
      phone: parsed.value.phone ?? null,
      note: parsed.value.note ?? "",
      nextAction: parsed.value.nextAction ?? "",
    },
  };
}

export function parseUpdateClientBody(
  body: unknown,
): ApiParseResult<Partial<ApiClientInput>> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const parsed = parseClientFields(body, { requireName: false });
  if (!parsed.ok) return parsed;

  if (Object.keys(parsed.value).length === 0) {
    return { ok: false, field: "body", error: "Нет полей для обновления." };
  }

  return { ok: true, value: parsed.value };
}

function parseObjectFields(
  body: Record<string, unknown>,
  { requireName }: { requireName: boolean },
): ApiParseResult<Partial<ApiObjectInput>> {
  const value: Partial<ApiObjectInput> = {};

  if (body.name !== undefined || requireName) {
    const name = requiredString(body.name, "name", OBJECT_NAME_MAX);
    if (!name.ok) return name;
    value.name = name.value;
  }

  if (body.address !== undefined) {
    const address = optionalString(body.address, "address", OBJECT_ADDRESS_MAX);
    if (!address.ok) return address;
    value.address = address.value;
  }

  if (body.clientId !== undefined) {
    const clientId = optionalId(body.clientId, "clientId");
    if (!clientId.ok) return clientId;
    value.clientId = clientId.value;
  }

  if (body.note !== undefined) {
    const note = optionalString(body.note, "note", OBJECT_NOTE_MAX);
    if (!note.ok) return note;
    value.note = note.value ?? "";
  }

  return { ok: true, value };
}

export function parseCreateObjectBody(
  body: unknown,
): ApiParseResult<ApiObjectInput> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const parsed = parseObjectFields(body, { requireName: true });
  if (!parsed.ok) return parsed;

  return {
    ok: true,
    value: {
      name: parsed.value.name ?? "",
      address: parsed.value.address ?? null,
      clientId: parsed.value.clientId ?? null,
      note: parsed.value.note ?? "",
    },
  };
}

export function parseUpdateObjectBody(
  body: unknown,
): ApiParseResult<Partial<ApiObjectInput>> {
  if (!isRecord(body)) {
    return { ok: false, field: "body", error: "Ожидается JSON-объект." };
  }

  const parsed = parseObjectFields(body, { requireName: false });
  if (!parsed.ok) return parsed;

  if (Object.keys(parsed.value).length === 0) {
    return { ok: false, field: "body", error: "Нет полей для обновления." };
  }

  return { ok: true, value: parsed.value };
}
