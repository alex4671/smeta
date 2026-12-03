import { describe, expect, it } from "vitest";

import {
  DOMAIN_VERIFICATION_FILE,
  domainAliases,
  domainVerificationInstructions,
  hostMatchesDomain,
  isVerificationToken,
  normalizeCustomDomain,
  normalizeHost,
  proofMatches,
} from "../../app/lib/brand/domain";

const TOKEN = "smeta-verify-0123456789abcdef0123456789abcdef";

describe("custom domain validation", () => {
  it("normalises a bare, a trailing-dot and a pasted URL domain", () => {
    expect(normalizeCustomDomain("Example.COM")).toEqual({
      ok: true,
      domain: "example.com",
    });
    expect(normalizeCustomDomain("master.ru.")).toEqual({
      ok: true,
      domain: "master.ru",
    });
    expect(normalizeCustomDomain("https://www.master.ru/")).toEqual({
      ok: true,
      domain: "www.master.ru",
    });
  });

  it("accepts a local domain for the development check", () => {
    expect(normalizeCustomDomain("localhost")).toEqual({
      ok: true,
      domain: "localhost",
    });
    expect(normalizeCustomDomain("shop.localhost")).toEqual({
      ok: true,
      domain: "shop.localhost",
    });
  });

  it("rejects an empty, a bare label and a domain with extra parts", () => {
    for (const value of [
      "",
      "master",
      "https://master.ru/path",
      "master.ru?x=1",
      "user@master.ru",
      "master.ru:8080",
      "https://master.ru:8443/",
      "-master.ru",
      "master-.ru",
      "master..ru",
      "a".repeat(260) + ".ru",
    ]) {
      expect(normalizeCustomDomain(value).ok).toBe(false);
    }
  });

  it("keeps the apex and www spellings together", () => {
    expect(domainAliases("master.ru")).toEqual(["master.ru", "www.master.ru"]);
    expect(domainAliases("www.master.ru")).toEqual([
      "www.master.ru",
      "master.ru",
    ]);
    expect(domainAliases("shop.localhost")).toEqual(["shop.localhost"]);
  });

  it("normalises a Host header and refuses an IPv6 literal", () => {
    expect(normalizeHost("Master.RU:3100")).toBe("master.ru");
    expect(normalizeHost("master.ru.")).toBe("master.ru");
    expect(normalizeHost("::1")).toBeNull();
    expect(normalizeHost(null)).toBeNull();
  });

  it("matches a request host to the saved domain across www", () => {
    expect(hostMatchesDomain("master.ru:443", "master.ru")).toBe(true);
    expect(hostMatchesDomain("www.master.ru", "master.ru")).toBe(true);
    expect(hostMatchesDomain("master.ru", "www.master.ru")).toBe(true);
    expect(hostMatchesDomain("other.ru", "master.ru")).toBe(false);
  });
});

describe("domain ownership instructions", () => {
  it("names a TXT record and a well-known file for an https domain", () => {
    const instructions = domainVerificationInstructions("master.ru", TOKEN);

    expect(instructions).toEqual({
      dnsRecordType: "TXT",
      dnsRecordName: "_smeta.master.ru",
      dnsRecordValue: TOKEN,
      fileUrl: "https://master.ru" + DOMAIN_VERIFICATION_FILE,
      filePath: DOMAIN_VERIFICATION_FILE,
    });
  });

  it("uses http for a local development host", () => {
    expect(
      domainVerificationInstructions("shop.localhost", TOKEN).fileUrl,
    ).toBe("http://shop.localhost" + DOMAIN_VERIFICATION_FILE);
  });

  it("accepts only the generated token shape", () => {
    expect(isVerificationToken(TOKEN)).toBe(true);
    expect(isVerificationToken("smeta-verify-short")).toBe(false);
    expect(isVerificationToken("0123456789abcdef0123456789abcdef")).toBe(false);
  });

  it("compares a proof ignoring surrounding whitespace", () => {
    expect(proofMatches("  " + TOKEN + "\n", TOKEN)).toBe(true);
    expect(proofMatches(TOKEN + "x", TOKEN)).toBe(false);
  });
});
