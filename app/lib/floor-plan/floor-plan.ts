/**
 * The floor-plan domain: what a plan file may be, what one room is, and how
 * confirmed rooms become estimate lines.
 *
 * This module is deliberately honest about the input. A photo or a PDF is
 * stored as the contractor's reference and nothing here pretends to read its
 * geometry: rooms are typed by hand (or come from a provider that explicitly
 * says it supports them). The estimate is then built from the owner's own
 * catalogue, so no area or price is invented.
 */
import { detectPhotoMime } from "../photos/photo-file";
import { parseQuantityMilli } from "../utils/quantity";

/** One plan file: 10 MB of decoded bytes. */
export const FLOOR_PLAN_MAX_BYTES = 10 * 1024 * 1024;

/** The multipart body also carries a name and a title. */
export const FLOOR_PLAN_REQUEST_MAX_BYTES = FLOOR_PLAN_MAX_BYTES + 1024 * 1024;

/** Uploaded plans are user data and are deleted after this many days. */
export const FLOOR_PLAN_RETENTION_DAYS = 30;

export const FLOOR_PLAN_MAX_ROOMS = 50;
export const FLOOR_PLAN_MAX_OPENINGS = 50;
export const FLOOR_ROOM_NAME_MAX = 80;
export const FLOOR_PLAN_TITLE_MAX = 120;
/** Ten thousand square metres is already a building, not a flat. */
export const FLOOR_PLAN_MAX_AREA_MILLI = 10_000_000;

export const FLOOR_PLAN_FILE_HELP =
  "JPG, PNG, WEBP или PDF до 10 МБ. Это справочный файл: комнаты вводятся вручную, распознавание планировки пока недоступно — мы не имитируем компьютерное зрение.";

export type FloorPlanMimeType =
  | "image/jpeg"
  | "image/png"
  | "image/webp"
  | "application/pdf";

const MIME_TO_EXTENSION: Record<FloorPlanMimeType, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

const PDF_SIGNATURE = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-

function startsWith(bytes: Uint8Array, signature: readonly number[]): boolean {
  if (bytes.length < signature.length) return false;

  return signature.every((byte, index) => bytes[index] === byte);
}

/** The type the bytes actually are, independent of the browser's claim. */
export function detectFloorPlanMime(
  bytes: Uint8Array,
): FloorPlanMimeType | null {
  if (startsWith(bytes, PDF_SIGNATURE)) return "application/pdf";

  return detectPhotoMime(bytes);
}

export function floorPlanExtension(mimeType: FloorPlanMimeType): string {
  return MIME_TO_EXTENSION[mimeType];
}

function isFloorPlanMimeType(value: string): value is FloorPlanMimeType {
  return value in MIME_TO_EXTENSION;
}

export type FloorPlanFileValidation =
  | { ok: true; mimeType: FloorPlanMimeType; extension: string }
  | { ok: false; error: string };

/** Validate the declared type and the bytes together, then pick a suffix. */
export function validateFloorPlanFile(
  declaredType: string,
  bytes: Uint8Array,
): FloorPlanFileValidation {
  if (bytes.length === 0) {
    return { ok: false, error: "Выберите файл планировки." };
  }

  if (bytes.length > FLOOR_PLAN_MAX_BYTES) {
    return { ok: false, error: "Файл планировки не больше 10 МБ." };
  }

  const detected = detectFloorPlanMime(bytes);

  if (!detected) {
    return {
      ok: false,
      error: "Планировка должна быть JPG, PNG, WEBP или PDF.",
    };
  }

  const declared = declaredType.split(";")[0]?.trim().toLowerCase() ?? "";

  if (!isFloorPlanMimeType(declared) || declared !== detected) {
    return {
      ok: false,
      error:
        "Тип файла не совпадает с его содержимым. Загрузите JPG, PNG, WEBP или PDF.",
    };
  }

  return {
    ok: true,
    mimeType: detected,
    extension: floorPlanExtension(detected),
  };
}

export function exceedsFloorPlanRequestLimit(
  request: Request,
  limit = FLOOR_PLAN_REQUEST_MAX_BYTES,
): boolean {
  const header = request.headers.get("content-length");

  if (header === null) return false;

  const length = Number(header);

  return Number.isFinite(length) && length > limit;
}

/** A room exactly as confirmed, before it is written to the database. */
export type RoomMeasurement = {
  name: string;
  /** Integer thousandths of a square metre. */
  areaMilli: number;
  doors: number;
  windows: number;
  arches: number;
};

/** The catalogue work a room estimate line may use. No price is guessed. */
export type FloorPlanWork = {
  id: string;
  name: string;
  unit: string;
  priceMinor: number;
  costMinor: number;
  category: string;
};

export type FloorPlanEstimateItem = FloorPlanWork & {
  quantityMilli: number;
  section: string;
};

export type FloorPlanSection = {
  title: string;
  items: FloorPlanEstimateItem[];
};

export type FloorPlanEstimateDraft = {
  sections: FloorPlanSection[];
  /** Works whose unit does not map to area or openings, shown as a note. */
  skippedWorks: string[];
  lineCount: number;
};

export function cleanFloorPlanText(value: string, max: number): string {
  return value.replace(/\s+/gu, " ").trim().slice(0, max);
}

function integerOpening(value: string): number | null {
  const trimmed = value.trim();

  if (trimmed.length === 0) return 0;

  if (!/^\d+$/.test(trimmed)) return null;

  const parsed = Number(trimmed);

  if (!Number.isSafeInteger(parsed) || parsed > FLOOR_PLAN_MAX_OPENINGS) {
    return null;
  }

  return parsed;
}

export type RoomInput = {
  name: string;
  area: string;
  doors: string;
  windows: string;
  arches: string;
};

export type RoomParseResult =
  | { ok: true; room: RoomMeasurement }
  | { ok: false; error: string };

/** Validate one typed room. Unknown fields stay empty, never guessed. */
export function parseRoomInput(input: RoomInput): RoomParseResult {
  const name = cleanFloorPlanText(input.name, FLOOR_ROOM_NAME_MAX);

  if (name.length === 0) {
    return { ok: false, error: "Укажите название комнаты." };
  }

  const areaMilli = parseQuantityMilli(input.area.trim());

  if (areaMilli === null || areaMilli <= 0) {
    return {
      ok: false,
      error: 'Площадь комнаты "' + name + '" должна быть числом больше нуля.',
    };
  }

  if (areaMilli > FLOOR_PLAN_MAX_AREA_MILLI) {
    return {
      ok: false,
      error: 'Площадь комнаты "' + name + '" слишком большая.',
    };
  }

  const doors = integerOpening(input.doors);
  const windows = integerOpening(input.windows);
  const arches = integerOpening(input.arches);

  if (doors === null || windows === null || arches === null) {
    return {
      ok: false,
      error:
        'Проёмы комнаты "' +
        name +
        '" — целые числа от 0 до ' +
        FLOOR_PLAN_MAX_OPENINGS +
        ".",
    };
  }

  return {
    ok: true,
    room: { name, areaMilli, doors, windows, arches },
  };
}

function roomIsBlank(row: RoomInput): boolean {
  return (
    row.name.trim().length === 0 &&
    row.area.trim().length === 0 &&
    row.doors.trim().length === 0 &&
    row.windows.trim().length === 0 &&
    row.arches.trim().length === 0
  );
}

export type RoomsParseResult =
  | { ok: true; rooms: RoomMeasurement[] }
  | { ok: false; error: string };

/**
 * Read the repeated row fields of the rooms form. A completely empty row is
 * ignored (the page always renders a spare one); a half-filled row is an
 * error with the row number so the contractor can fix it.
 */
export function parseRoomsFromForm(formData: FormData): RoomsParseResult {
  const rawCount = formData.get("roomCount");
  const count = Number(typeof rawCount === "string" ? rawCount : "0");

  if (
    !Number.isSafeInteger(count) ||
    count < 0 ||
    count > FLOOR_PLAN_MAX_ROOMS
  ) {
    return { ok: false, error: "Слишком много комнат в одной планировке." };
  }

  const rooms: RoomMeasurement[] = [];

  for (let index = 0; index < count; index += 1) {
    const prefix = "room-" + index + "-";
    const row: RoomInput = {
      name: String(formData.get(prefix + "name") ?? ""),
      area: String(formData.get(prefix + "area") ?? ""),
      doors: String(formData.get(prefix + "doors") ?? ""),
      windows: String(formData.get(prefix + "windows") ?? ""),
      arches: String(formData.get(prefix + "arches") ?? ""),
    };

    if (roomIsBlank(row)) continue;

    const parsed = parseRoomInput(row);

    if (!parsed.ok) {
      return {
        ok: false,
        error: "Комната " + (index + 1) + ": " + parsed.error,
      };
    }

    rooms.push(parsed.room);
  }

  return { ok: true, rooms };
}

export function roomOpeningCount(room: RoomMeasurement): number {
  return room.doors + room.windows + room.arches;
}

type UnitKind = "area" | "piece";

function unitKind(unit: string): UnitKind | null {
  const normalized = unit
    .toLocaleLowerCase("ru-RU")
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (
    ["м2", "м²", "кв м", "квм", "квадратный метр", "кв метр"].includes(
      normalized,
    )
  ) {
    return "area";
  }

  if (["шт", "штука", "штук"].includes(normalized)) return "piece";

  return null;
}

/**
 * Turn confirmed rooms into estimate sections, one per room. An area-based
 * work takes the room's area; a piece-based work takes the number of its
 * openings (doors + windows + arches). Any other unit is named in the
 * skippedWorks note instead of being silently multiplied by an area.
 */
export function buildFloorPlanSections(
  rooms: readonly RoomMeasurement[],
  works: readonly FloorPlanWork[],
): FloorPlanEstimateDraft {
  const sections: FloorPlanSection[] = [];
  const skippedWorks = new Set<string>();

  for (const room of rooms) {
    const items: FloorPlanEstimateItem[] = [];

    for (const work of works) {
      const kind = unitKind(work.unit);

      if (kind === null) {
        skippedWorks.add(work.name);
        continue;
      }

      const quantityMilli =
        kind === "area" ? room.areaMilli : roomOpeningCount(room) * 1_000;

      if (quantityMilli <= 0) continue;

      items.push({
        ...work,
        quantityMilli,
        section: room.name,
      });
    }

    if (items.length > 0) sections.push({ title: room.name, items });
  }

  return {
    sections,
    skippedWorks: [...skippedWorks],
    lineCount: sections.reduce(
      (total, section) => total + section.items.length,
      0,
    ),
  };
}

/** A safe document title from the uploaded name; never the whole path. */
export function floorPlanTitleFromFileName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  const withoutExtension = base.replace(/\.[^.]+$/u, "");
  const cleaned = cleanFloorPlanText(withoutExtension, FLOOR_PLAN_TITLE_MAX);

  return cleaned.length > 0 ? cleaned : "Планировка";
}

/** The page's rule label: an area work, a piece work, or not mapped. */
export function floorPlanUnitKind(unit: string): UnitKind | null {
  return unitKind(unit);
}

/** A compact file size for the plan card: "820 КБ", "2,4 МБ". */
export function formatFloorPlanBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 КБ";

  if (bytes < 1024) return bytes + " Б";

  if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + " КБ";

  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",") + " МБ";
}
