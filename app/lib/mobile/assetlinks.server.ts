/**
 * Digital Asset Links for the Android Trusted Web Activity wrapper.
 *
 * The wrapper opens the same web product, so it owns no users, estimates or
 * business rules. This endpoint is the one server-side piece it needs: it tells
 * Android which package and signing certificate may open links for this host.
 *
 * Fingerprints come from the release keystore and from Play App Signing. They
 * are deployment values, never committed: an empty list is served until
 * ANDROID_APP_CERT_SHA256 is set, and a malformed entry is ignored (and logged)
 * instead of being turned into a valid-looking association.
 */

export const DEFAULT_ANDROID_APP_PACKAGE = "ru.smeta.app";

const PACKAGE_NAME = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;
const SHA256_FINGERPRINT = /^(?:[0-9A-Fa-f]{2}:){31}[0-9A-Fa-f]{2}$/;

export type AndroidAssetLink = {
  relation: string[];
  target: {
    namespace: "android_app";
    package_name: string;
    sha256_cert_fingerprints: string[];
  };
};

export type AssetLinksConfig = {
  packageName: string;
  fingerprints: string[];
  invalidFingerprints: string[];
  packageNameInvalid: boolean;
};

/**
 * Accepts comma-, space- or newline-separated SHA-256 fingerprints in the
 * AA:BB:... form that keytool -list -v prints. Case is normalised but the
 * colon layout is kept, because Android compares the exact string.
 */
export function parseSha256Fingerprints(raw: string | null | undefined): {
  fingerprints: string[];
  invalid: string[];
} {
  const fingerprints: string[] = [];
  const invalid: string[] = [];

  for (const entry of (raw ?? "").split(/[\s,]+/)) {
    const token = entry.trim();

    if (!token) continue;

    if (!SHA256_FINGERPRINT.test(token)) {
      invalid.push(token);
      continue;
    }

    const normalised = token.toUpperCase();

    if (!fingerprints.includes(normalised)) {
      fingerprints.push(normalised);
    }
  }

  return { fingerprints, invalid };
}

export function assetLinksConfig(
  env: Record<string, string | undefined> = process.env,
): AssetLinksConfig {
  const rawPackage = env.ANDROID_APP_PACKAGE?.trim();
  const packageNameInvalid = Boolean(
    rawPackage && !PACKAGE_NAME.test(rawPackage),
  );
  const packageName =
    rawPackage && !packageNameInvalid
      ? rawPackage
      : DEFAULT_ANDROID_APP_PACKAGE;
  const parsed = parseSha256Fingerprints(env.ANDROID_APP_CERT_SHA256);

  return {
    packageName,
    fingerprints: parsed.fingerprints,
    invalidFingerprints: parsed.invalid,
    packageNameInvalid,
  };
}

/**
 * The exact array shape Android expects. With no certificate configured the
 * result is empty, so the app is simply not associated yet; it is never filled
 * with a placeholder fingerprint that could match something else.
 */
export function buildAndroidAssetLinks({
  packageName,
  fingerprints,
}: {
  packageName: string;
  fingerprints: string[];
}): AndroidAssetLink[] {
  if (!packageName || fingerprints.length === 0) return [];

  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

/**
 * The route response. A configured list is cacheable for an hour; an empty one
 * is not cached, so setting the certificate takes effect on the next request
 * instead of waiting for a stale negative answer.
 */
export function assetLinksResponse(
  env: Record<string, string | undefined> = process.env,
): Response {
  const config = assetLinksConfig(env);

  if (config.packageNameInvalid) {
    console.error(
      "Android asset links: ANDROID_APP_PACKAGE is not a valid package name; using " +
        DEFAULT_ANDROID_APP_PACKAGE +
        ".",
    );
  }

  if (config.invalidFingerprints.length > 0) {
    console.error(
      "Android asset links: ignoring malformed SHA-256 fingerprints: " +
        config.invalidFingerprints.join(", "),
    );
  }

  const links = buildAndroidAssetLinks(config);

  return Response.json(links, {
    headers: {
      "Cache-Control": links.length > 0 ? "public, max-age=3600" : "no-store",
    },
  });
}
