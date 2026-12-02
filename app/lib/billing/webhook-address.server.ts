/**
 * The provider's notification source allowlist.
 *
 * The provider signs nothing and shares no secret, so the only check available
 * before a body is read is the peer address. This module is deliberately pure:
 * it parses the published CIDR/exact ranges and answers whether an address is
 * inside one of them. The caller supplies the address; trusted-proxy handling
 * (which forwarded hop is believable) stays in 'clientIp' and is not repeated
 * here.
 *
 * IPv4 and IPv6 are compared as bytes, so a prefix that does not end on an
 * octet boundary (/25, /27, /32 IPv6) is exact rather than approximate.
 */

export type IpAddress = {
  family: 4 | 6;
  /** 4 bytes for IPv4, 16 for IPv6. */
  bytes: number[];
};

export type IpRange = IpAddress & {
  prefixLength: number;
};

const IPV4_PART = /^(0|[1-9][0-9]{0,2})$/;
const IPV6_GROUP = /^[0-9a-f]{1,4}$/i;

function parseIpv4(value: string): number[] | null {
  const parts = value.split(".");

  if (parts.length !== 4) return null;

  const bytes: number[] = [];

  for (const part of parts) {
    if (!IPV4_PART.test(part)) return null;

    const byte = Number(part);

    if (byte > 255) return null;

    bytes.push(byte);
  }

  return bytes;
}

function parseIpv6(value: string): number[] | null {
  let text = value;

  // An embedded dotted quad is two hextets. Keeping it in the same group
  // validation below means '::ffff:203.0.113.10' and '::ffff:cb00:710a'
  // compare equal.
  if (text.includes(".")) {
    const lastColon = text.lastIndexOf(":");

    if (lastColon < 0) return null;

    const tail = parseIpv4(text.slice(lastColon + 1));

    if (!tail) return null;

    text =
      text.slice(0, lastColon + 1) +
      (((tail[0] << 8) | tail[1]) >>> 0).toString(16) +
      ":" +
      (((tail[2] << 8) | tail[3]) >>> 0).toString(16);
  }

  const compression = text.indexOf("::");

  let groups: string[];

  if (compression === -1) {
    groups = text.split(":");

    if (groups.length !== 8) return null;
  } else {
    if (text.indexOf("::", compression + 1) !== -1) return null;

    const left = text.slice(0, compression);
    const right = text.slice(compression + 2);
    const leftGroups = left === "" ? [] : left.split(":");
    const rightGroups = right === "" ? [] : right.split(":");
    const missing = 8 - leftGroups.length - rightGroups.length;

    // '::' must stand for at least one hextet; otherwise it is not a valid
    // compressed address.
    if (missing < 1) return null;

    groups = [
      ...leftGroups,
      ...Array.from({ length: missing }, () => "0"),
      ...rightGroups,
    ];
  }

  const bytes: number[] = [];

  for (const group of groups) {
    if (!IPV6_GROUP.test(group)) return null;

    const numeric = Number.parseInt(group, 16);

    bytes.push((numeric >> 8) & 0xff, numeric & 0xff);
  }

  return bytes;
}

/**
 * Parse one address as it arrives in a header. Brackets and an optional port
 * are tolerated because 'X-Real-IP' is written by different proxies.
 */
export function parseIpAddress(input: string): IpAddress | null {
  let value = input.trim();

  if (!value) return null;

  if (value.startsWith("[")) {
    const closing = value.indexOf("]");

    if (closing === -1) return null;

    value = value.slice(1, closing);
  } else {
    const colons = value.split(":").length - 1;

    // Exactly one colon plus a dot is '203.0.113.10:443', not IPv6. Raw IPv6
    // always has at least two colons, even in its shortest form.
    if (colons === 1 && value.includes(".")) {
      const [address, port, ...rest] = value.split(":");

      if (rest.length > 0 || !address || !port || !/^[0-9]{1,5}$/.test(port)) {
        return null;
      }

      value = address;
    }
  }

  const zone = value.indexOf("%");

  if (zone !== -1) value = value.slice(0, zone);

  if (value.includes(":")) {
    const bytes = parseIpv6(value);

    return bytes ? { family: 6, bytes } : null;
  }

  const bytes = parseIpv4(value);

  return bytes ? { family: 4, bytes } : null;
}

/**
 * Parse a configured entry: '185.71.76.0/27', '77.75.156.11', '2a02:5180::/32'
 * or an exact IPv6. An invalid entry is ignored rather than reaching the
 * comparison as a broad match.
 */
export function parseAddressRange(specification: string): IpRange | null {
  const value = specification.trim();

  if (!value) return null;

  const slash = value.indexOf("/");

  if (slash !== -1 && slash !== value.lastIndexOf("/")) return null;

  const addressPart = slash === -1 ? value : value.slice(0, slash);
  const prefixPart = slash === -1 ? null : value.slice(slash + 1);
  const address = parseIpAddress(addressPart);

  if (!address) return null;

  const maximum = address.family === 4 ? 32 : 128;

  let prefixLength = maximum;

  if (prefixPart !== null) {
    if (!/^[0-9]{1,3}$/.test(prefixPart)) return null;

    prefixLength = Number(prefixPart);

    if (prefixLength > maximum) return null;
  }

  return { ...address, prefixLength };
}

export function addressInRange(address: IpAddress, range: IpRange): boolean {
  if (address.family !== range.family) return false;

  let remaining = range.prefixLength;

  for (
    let index = 0;
    index < address.bytes.length && remaining > 0;
    index += 1
  ) {
    const bits = Math.min(8, remaining);
    const mask = bits === 8 ? 0xff : (0xff << (8 - bits)) & 0xff;

    if ((address.bytes[index] & mask) !== (range.bytes[index] & mask)) {
      return false;
    }

    remaining -= bits;
  }

  return true;
}

/** Whether the address is inside any of the configured ranges. */
export function isAddressAllowed(
  address: string,
  specifications: readonly string[],
): boolean {
  const parsed = parseIpAddress(address);

  if (!parsed) return false;

  for (const specification of specifications) {
    const range = parseAddressRange(specification);

    if (range && addressInRange(parsed, range)) return true;
  }

  return false;
}
