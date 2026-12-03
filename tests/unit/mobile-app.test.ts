import { readFileSync } from "node:fs";

import { afterEach, describe, expect, it, vi } from "vitest";

import {
  assetLinksConfig,
  assetLinksResponse,
  buildAndroidAssetLinks,
  DEFAULT_ANDROID_APP_PACKAGE,
  parseSha256Fingerprints,
} from "../../app/lib/mobile/assetlinks.server";
import { loader as assetLinksLoader } from "../../app/routes/[.]well-known.assetlinks[.]json";

const read = (path: string) => readFileSync(path, "utf8");
const readBinary = (path: string) => readFileSync(path);

const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
const gradle = read("mobile/android/app/build.gradle.kts");
const gradleProperties = read("mobile/android/gradle.properties");
const strings = read("mobile/android/app/src/main/res/values/strings.xml");
const styles = read("mobile/android/app/src/main/res/values/styles.xml");
const pwaManifest = JSON.parse(read("public/manifest.json")) as {
  icons: { src: string; sizes: string }[];
  short_name: string;
};

const fingerprint = Array.from({ length: 32 }, () => "ab").join(":");
const normalisedFingerprint = fingerprint.toUpperCase();

function property(name: string): string {
  const match = gradleProperties.match(new RegExp("^" + name + "=(.+)$", "m"));

  return match?.[1]?.trim() ?? "";
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("Android TWA wrapper config", () => {
  it("uses the same package, name and host as the web app", () => {
    expect(DEFAULT_ANDROID_APP_PACKAGE).toBe("ru.smeta.app");
    expect(gradle).toContain('namespace = "ru.smeta.app"');
    expect(gradle).toContain('applicationId = "ru.smeta.app"');
    expect(manifest).toContain('android:label="@string/app_name"');
    expect(strings).toContain('<string name="app_name">Смета</string>');
    expect(styles).toContain('name="Theme.LauncherActivity"');
    expect(styles).toContain('parent="Theme.AppCompat.Light.NoActionBar"');
    expect(pwaManifest.short_name).toBe("Смета");

    const host = property("smetaAppHost");
    expect(host).not.toBe("");
    expect(host).not.toMatch(/localhost|127\.0\.0\.1|\s/);
    expect(manifest).toContain('android:value="https://${appHost}/"');
    expect(manifest).toContain('android:host="${appHost}"');
  });

  it("keeps version metadata in one place and a reproducible wrapper", () => {
    expect(property("smetaVersionCode")).toMatch(/^[1-9][0-9]*$/);
    expect(property("smetaVersionName")).toMatch(/^[0-9]+\.[0-9]+\.[0-9]+$/);
    expect(
      read("mobile/android/gradle/wrapper/gradle-wrapper.properties"),
    ).toContain(
      "distributionUrl=https\\://services.gradle.org/distributions/gradle-8.13-bin.zip",
    );
    expect(gradle).toContain(
      'implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")',
    );
  });

  it("reuses the PWA icons byte for byte for the launcher and splash", () => {
    const pwaIcon = readBinary("public/icons/icon-512.png");

    expect(
      readBinary(
        "mobile/android/app/src/main/res/drawable-nodpi/ic_launcher.png",
      ).equals(pwaIcon),
    ).toBe(true);
    expect(
      readBinary(
        "mobile/android/app/src/main/res/drawable-nodpi/splash.png",
      ).equals(pwaIcon),
    ).toBe(true);
    expect(manifest).toContain('android:icon="@drawable/ic_launcher"');
    expect(manifest).toContain(
      'android:name="android.support.customtabs.trusted.SPLASH_IMAGE_DRAWABLE"',
    );
    expect(
      pwaManifest.icons.some((icon) => icon.src === "/icons/icon-512.png"),
    ).toBe(true);
  });
});

describe("Android deep links", () => {
  it("opens only /estimates links and asks Android to verify them", () => {
    expect(manifest).toContain('<intent-filter android:autoVerify="true">');
    expect(manifest).toContain('android:scheme="https"');
    expect(manifest).toContain('android:pathPrefix="/estimates"');
    expect(manifest).not.toContain('android:pathPrefix="/"');
    expect(manifest).toContain(
      'android:name="com.google.androidbrowserhelper.trusted.LauncherActivity"',
    );
    expect(manifest).toContain('android:exported="true"');
  });

  it("does not add permissions or a WebView engine", () => {
    const permissions = [
      ...manifest.matchAll(/<uses-permission[^>]*android:name="([^"]+)"/g),
    ].map((match) => match[1]);

    expect(permissions).toEqual(["android.permission.INTERNET"]);
    expect(manifest).toContain('android:usesCleartextTraffic="false"');
    expect(manifest).not.toContain("android.webkit.WebView");
    expect(manifest).toContain('android:value="customtabs"');
  });
});

describe("Digital Asset Links", () => {
  it("normalises, deduplicates and rejects fingerprints", () => {
    expect(parseSha256Fingerprints(fingerprint + ", " + fingerprint)).toEqual({
      fingerprints: [normalisedFingerprint],
      invalid: [],
    });
    expect(parseSha256Fingerprints("not-a-fingerprint")).toEqual({
      fingerprints: [],
      invalid: ["not-a-fingerprint"],
    });
    expect(parseSha256Fingerprints("")).toEqual({
      fingerprints: [],
      invalid: [],
    });
  });

  it("never invents a certificate when none is configured", () => {
    expect(assetLinksConfig({})).toMatchObject({
      packageName: "ru.smeta.app",
      fingerprints: [],
      invalidFingerprints: [],
      packageNameInvalid: false,
    });
    expect(
      buildAndroidAssetLinks({ packageName: "ru.smeta.app", fingerprints: [] }),
    ).toEqual([]);
  });

  it("builds the relation Android expects", () => {
    expect(
      buildAndroidAssetLinks({
        packageName: "ru.smeta.app",
        fingerprints: [normalisedFingerprint],
      }),
    ).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "ru.smeta.app",
          sha256_cert_fingerprints: [normalisedFingerprint],
        },
      },
    ]);
  });

  it("serves an uncached empty list until a certificate exists", async () => {
    const response = assetLinksResponse({});

    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual([]);
  });

  it("serves the configured package and fingerprints with a short cache", async () => {
    const response = assetLinksResponse({
      ANDROID_APP_PACKAGE: "ru.smeta.app",
      ANDROID_APP_CERT_SHA256: fingerprint,
    });

    expect(response.headers.get("cache-control")).toBe("public, max-age=3600");
    await expect(response.json()).resolves.toMatchObject([
      {
        target: {
          package_name: "ru.smeta.app",
          sha256_cert_fingerprints: [normalisedFingerprint],
        },
      },
    ]);
  });

  it("falls back to the default package when the env value is invalid", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});

    expect(
      assetLinksConfig({ ANDROID_APP_PACKAGE: "not a package" }),
    ).toMatchObject({
      packageName: "ru.smeta.app",
      packageNameInvalid: true,
    });
    assetLinksResponse({ ANDROID_APP_PACKAGE: "not a package" });
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining("ANDROID_APP_PACKAGE"),
    );

    error.mockRestore();
  });

  it("is exposed at the well-known path", async () => {
    vi.stubEnv("ANDROID_APP_CERT_SHA256", fingerprint);
    vi.stubEnv("ANDROID_APP_PACKAGE", "ru.smeta.app");

    const response = assetLinksLoader();

    expect(response.headers.get("content-type")).toContain("application/json");
    await expect(response.json()).resolves.toHaveLength(1);
  });
});
