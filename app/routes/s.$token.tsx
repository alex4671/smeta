import {
  Anchor,
  Box,
  Button,
  Container,
  Divider,
  Group,
  Image,
  Paper,
  Progress,
  SimpleGrid,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconPhone from "@tabler/icons-react/icons/IconPhone";
import { randomUUID } from "node:crypto";

import { data, redirect } from "react-router";

import type { Route } from "./+types/s.$token";
import { PublicApprovalPanel } from "../components/estimate/PublicApprovalPanel";
import { PublicContractPanel } from "../components/estimate/PublicContractPanel";
import { PublicLanguageSwitcher } from "../components/portal/PublicLanguageSwitcher";
import {
  PublicPortalMessages,
  type PortalThreadMessage,
} from "../components/portal/PublicPortalMessages";
import {
  PublicSchedule,
  type PublicScheduleTask,
} from "../components/portal/PublicSchedule";
import { actPeriodLabel, type ActDocumentSource } from "../lib/acts/act";
import { getPublicActProgress } from "../lib/acts/acts.server";
import { PublicPaymentPanel } from "../components/estimate/PublicPaymentPanel";
import { PublicVariantSwitcher } from "../components/estimate/PublicVariantSwitcher";
import { clientIp, consumeShareRateLimit } from "../lib/auth/rate-limit.server";
import { appLink } from "../lib/auth/urls";
import {
  parseContractEmail,
  parseContractSignature,
  parseContractSnapshot,
} from "../lib/contracts/contract";
import {
  canSignContract,
  contractHashShort,
  contractSignatureMethodLabel,
  contractStatusLabel,
  readContractStatus,
} from "../lib/contracts/contract-status";
import {
  getLatestContractForEstimate,
  requestContractSignatureCode,
  signContract,
} from "../lib/contracts/contract.server";
import {
  localizedBudgetVariant,
  localizedMilestoneKind,
  localizedScheduleKind,
  localizedSchedulePhase,
  localizedMilestoneStatus,
  localizedPaymentStatus,
  localizedPhotoKind,
} from "../lib/i18n/domain";
import {
  isLocale,
  LOCALE_LABELS,
  LOCALES,
  localeCookieFromRequest,
  localeFromCookie,
  localeHref,
  resolveLocale,
  withLocaleQuery,
} from "../lib/i18n/locale";
import { t } from "../lib/i18n/messages";
import {
  billingConfig,
  checkoutConfigurationError,
} from "../lib/billing/config.server";
import { gateFeature } from "../lib/billing/entitlement.server";
import { allows } from "../lib/billing/entitlements";
import {
  getApprovedApprovalForRevision,
  getLatestApprovedApproval,
  recordEstimateApproval,
} from "../lib/estimates/approval.server";
import { parseApprovalSubmission } from "../lib/estimates/approval";
import { loadBrand } from "../lib/brand/brand-settings.server";
import { getEstimateForUser } from "../lib/estimates/estimates.server";
import {
  getEstimateRevisionForUser,
  getLatestEstimateRevisionRow,
} from "../lib/estimates/revisions.server";
import { revisionSnapshotToPdfSource } from "../lib/estimates/revisions";
import { pdfAccessFromEntitlements } from "../lib/estimates/pdf-access";
import {
  buildEstimatePdfView,
  SERVICE_ATTRIBUTION,
  type EstimatePdfView,
  type PdfEstimateSource,
} from "../lib/estimates/pdf-view";
import { resolveShareLinkDetails } from "../lib/estimates/share-token.server";
import { recordShareView } from "../lib/estimates/share-view.server";
import { applyPublicEstimateStatus } from "../lib/estimates/status.server";
import { BUDGET_VARIANTS, isBudgetVariant } from "../lib/estimates/variants";
import { setPublicEstimateVariant } from "../lib/estimates/variants.server";
import {
  PHOTO_KIND_ORDER,
  normalizePhotoKind,
  type PhotoKind,
} from "../lib/photos/photo-kind";
import { listClientVisiblePhotos } from "../lib/photos/photos.server";
import { notificationEmailConfigured } from "../lib/notifications/config.server";
import { emitNotification } from "../lib/notifications/outbox.server";
import {
  canPayEstimate,
  parsePublicPaymentInput,
  shareLinkAllowsPurpose,
} from "../lib/payments/online";
import {
  expireStaleOnlinePayments,
  refreshEstimateOnlinePayment,
  startOnlinePayment,
} from "../lib/payments/online.server";
import { getEstimateMoney } from "../lib/payments/payments.server";

import { parsePortalMessageSubmission } from "../lib/portal/messages";
import {
  listPortalMessagesForEstimate,
  recordCustomerPortalMessage,
} from "../lib/portal/messages.server";
import { listPublicScheduleTasks } from "../lib/schedule/schedule.server";
import { isSameOriginRequest } from "../lib/security/same-origin.server";
import { formatRuDate } from "../lib/utils/dates";
import { formatRub } from "../lib/utils/money";
import { formatPercentBp } from "../lib/utils/percent";

/**
 * The customer's read-only page behind a share link. It never reads a session:
 * the token is the only credential, and an unknown or revoked one is the same
 * 404. The page reuses the PDF view model, so the customer and the file cannot
 * disagree about a total or a line.
 *
 * Nothing here is cacheable: revocation must take effect on the next request,
 * and the URL must not be indexed or previewed by search engines.
 */

const SHARE_PAGE_HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex, nofollow",
} as const;

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    {
      title:
        loaderData.estimate.title +
        " – " +
        (loaderData.brand.active && loaderData.brand.name
          ? loaderData.brand.name
          : t(loaderData.locale, "app.name")),
    },
    {
      name: "description",
      content: t(loaderData.locale, "public.metaDescription"),
    },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

export function headers({ errorHeaders }: Route.HeadersArgs): Headers {
  const merged = new Headers(SHARE_PAGE_HEADERS);
  const retryAfter = errorHeaders?.get("Retry-After");

  // A thrown 429 carries the wait time; the headers export is the only place
  // document headers are read, so it has to be copied through explicitly.
  if (retryAfter) merged.set("Retry-After", retryAfter);

  return merged;
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
    headers: SHARE_PAGE_HEADERS,
  });
}

function tooManyRequests(retryAfterSeconds: number): Response {
  return new Response("Слишком много запросов. Попробуйте позже.", {
    status: 429,
    headers: {
      ...SHARE_PAGE_HEADERS,
      "Content-Type": "text/plain; charset=utf-8",
      "Retry-After": String(Math.max(1, retryAfterSeconds)),
    },
  });
}

/**
 * A dialable form of the contractor's phone: keep the leading + and digits.
 * A phone with no digits has no useful link, so it yields null.
 */
function telHref(phone: string): string | null {
  const dialable = phone.replace(/[^\d+]/g, "");

  return /\d/.test(dialable) ? "tel:" + dialable : null;
}

/** "03.12.2026, 14:05 UTC" — the portal's messages are a dated thread. */
function portalTimeLabel(value: Date): string {
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");

  return formatRuDate(value) + ", " + hours + ":" + minutes + " UTC";
}

/** The same shape for signature and termination evidence. */
function evidenceTimeLabel(value: Date): string {
  return portalTimeLabel(value);
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const requested = new URL(request.url).searchParams.get("lang");
  const stored = localeFromCookie(request);

  // A language switch is a normal link: the loader persists the explicit
  // choice and re-enters on the cookie-only address, so a reload and every
  // form post keep the same language without repeating the parameter.
  if (isLocale(requested) && stored !== requested) {
    const target = new URL(request.url);

    target.searchParams.delete("lang");

    throw redirect(target.pathname + target.search, {
      headers: { "Set-Cookie": localeCookieFromRequest(request)! },
    });
  }

  const locale = resolveLocale(request);
  const limit = consumeShareRateLimit("page", request, params.token);

  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);

  const share = await resolveShareLinkDetails(params.token);

  if (!share) notFound();

  const estimate = await getEstimateForUser(share.userId, share.estimateId);

  // The link cascades away with its estimate; a stray row is still a 404.
  if (!estimate) notFound();

  // Opening the shared document is the customer's first event. A repeat is a
  // no-op in the status machine and the notification outbox, so this stays
  // cheap and never writes two "viewed" notices.
  const viewed = await applyPublicEstimateStatus(share.estimateId, "view");

  if (viewed.applied) {
    try {
      await emitNotification({
        userId: share.userId,
        eventType: "estimate.viewed",
        objectId: share.estimateId,
        payload: {
          estimateTitle: estimate.title,
          estimateUrl: appLink("/estimates/" + share.estimateId),
          occurredAt: new Date().toISOString(),
        },
      });
    } catch {
      // A notification must never take the public page down.
    }
  }

  // A share link can point at one version (?revision=<id>); approval will use
  // the same lookup. Only versions of this shared estimate resolve.
  const revisionId = new URL(request.url).searchParams.get("revision");
  const latestRevision = await getLatestEstimateRevisionRow(share.estimateId);
  const latestApproved = await getLatestApprovedApproval(
    share.userId,
    share.estimateId,
  );
  let document: PdfEstimateSource = estimate;
  let progressSource: ActDocumentSource = estimate;
  let approvalForView = null;

  if (revisionId) {
    const revision = await getEstimateRevisionForUser(
      share.userId,
      share.estimateId,
      revisionId,
    );

    if (!revision) notFound();

    document = revisionSnapshotToPdfSource(revision.snapshot);
    progressSource = {
      adjustment: {
        kind: revision.snapshot.estimate.adjustmentKind,
        basisPoints:
          revision.snapshot.estimate.adjustmentKind === "none"
            ? 0
            : revision.snapshot.estimate.adjustmentBasisPoints,
      },
      activeVariant: revision.snapshot.estimate.activeVariant,
      sections: revision.snapshot.sections,
    };
    approvalForView = await getApprovedApprovalForRevision(
      share.userId,
      share.estimateId,
      revisionId,
    );
  } else if (
    latestApproved &&
    latestApproved.revisionId === latestRevision?.id
  ) {
    approvalForView = latestApproved;
  }

  // One row per opening. It carries no raw address and a failed write never
  // hides the document, so analytics cannot take the public page down.
  await recordShareView({ estimateId: share.estimateId, request });

  const [brand, photoRows, actProgress, portalRows, scheduleRows, contractRow] =
    await Promise.all([
      loadBrand(share.userId),
      listClientVisiblePhotos(share.estimateId),
      getPublicActProgress(share.estimateId, progressSource),
      listPortalMessagesForEstimate(share.estimateId),
      listPublicScheduleTasks(share.estimateId),
      getLatestContractForEstimate(share.estimateId),
    ]);
  const approvalEnabled = allows(brand.entitlements, "approval");
  const variantsEnabled = allows(brand.entitlements, "variants");
  const paymentsAllowed = allows(brand.entitlements, "payments");
  const canDecide =
    approvalEnabled &&
    (estimate.status === "sent" || estimate.status === "viewed") &&
    (!revisionId || revisionId === latestRevision?.id);
  const variantLocked =
    estimate.status === "approved" ||
    estimate.status === "in_progress" ||
    estimate.status === "completed";

  const photos = photoRows.map((photo) => {
    const kind = normalizePhotoKind(photo.kind);

    return {
      id: photo.id,
      kind,
      label: localizedPhotoKind(locale, kind),
      url: "/s/" + params.token + "/photos/" + photo.id,
    };
  });
  const photoGroups = PHOTO_KIND_ORDER.map((kind: PhotoKind) => ({
    kind,
    label: localizedPhotoKind(locale, kind),
    photos: photos.filter((photo) => photo.kind === kind),
  })).filter((group) => group.photos.length > 0);

  const contractorName = brand.profile?.displayName?.trim();
  const portalMessages: PortalThreadMessage[] = portalRows.map((message) => ({
    id: message.id,
    author: message.author,
    // The customer's own words read as "Вы"; the owner is named by the
    // contractor profile, falling back to the role.
    authorLabel:
      message.author === "owner"
        ? contractorName || t(locale, "public.ownerFallback")
        : message.authorName || t(locale, "public.you"),
    body: message.body,
    timeLabel: portalTimeLabel(message.createdAt),
  }));

  await expireStaleOnlinePayments(share.userId, share.estimateId);
  const money = await getEstimateMoney(share.userId, share.estimateId);
  const paymentParam = new URL(request.url).searchParams.get("payment");
  const selectedPayment = paymentParam
    ? await refreshEstimateOnlinePayment(
        share.userId,
        share.estimateId,
        paymentParam,
      )
    : null;
  const allocationById = new Map(
    (money?.allocations ?? []).map((entry) => [entry.id, entry] as const),
  );
  const pendingByMilestone = new Map<string, number>();

  for (const payment of money?.payments ?? []) {
    if (
      payment.method === "online" &&
      payment.status === "pending" &&
      payment.milestoneId
    ) {
      pendingByMilestone.set(
        payment.milestoneId,
        (pendingByMilestone.get(payment.milestoneId) ?? 0) +
          payment.amountMinor,
      );
    }
  }

  const configError = checkoutConfigurationError();
  const paymentsEnabled =
    paymentsAllowed &&
    configError === null &&
    canPayEstimate(estimate.status) &&
    // A version link shows an immutable document; its schedule is the live
    // one, so taking money from that page would pay for a different offer.
    revisionId === null &&
    shareLinkAllowsPurpose(share.purpose, "payment");
  const payerEmailRequired = billingConfig().fiscalMode === "provider";
  const paymentMilestones = (money?.milestones ?? [])
    .filter((milestone) => milestone.status !== "canceled")
    .map((milestone) => {
      const allocation = allocationById.get(milestone.id);
      const allocatedMinor = allocation?.allocatedMinor ?? 0;
      const remainingMinor = Math.max(
        0,
        (allocation?.remainingMinor ?? milestone.amountMinor) -
          (pendingByMilestone.get(milestone.id) ?? 0),
      );

      return {
        id: milestone.id,
        kindLabel: localizedMilestoneKind(locale, milestone.kind),
        amountLabel: formatRub(milestone.amountMinor),
        paidLabel: formatRub(allocatedMinor),
        remainingLabel: formatRub(remainingMinor),
        remainingMinor,
        dueDateLabel: formatRuDate(milestone.dueDate),
        statusLabel: localizedMilestoneStatus(
          locale,
          allocation?.status ?? "expected",
        ),
        status: allocation?.status ?? "expected",
        pending: (pendingByMilestone.get(milestone.id) ?? 0) > 0,
      };
    });

  const currentHref =
    new URL(request.url).pathname + new URL(request.url).search;
  const languageLinks = LOCALES.map((entry) => ({
    locale: entry,
    label: LOCALE_LABELS[entry],
    // Keep a revision or a payment result when the language changes.
    href: localeHref(currentHref, entry),
    active: entry === locale,
  }));
  const localeParam = withLocaleQuery("", locale);

  return {
    token: params.token,
    locale,
    languages: languageLinks,
    status: estimate.status,
    activeVariantLabel: localizedBudgetVariant(locale, document.activeVariant),
    variantLocked,
    // One link with a switcher is the chosen model: three separate links would
    // let a customer hold an old total after the owner changed an offer.
    approvalEnabled,
    variants:
      revisionId || !variantsEnabled
        ? []
        : BUDGET_VARIANTS.map((variant) => ({
            key: variant,
            label: localizedBudgetVariant(locale, variant),
            active: estimate.activeVariant === variant,
            totalLabel: formatRub(estimate.variantTotals[variant].totalMinor),
          })),
    rejectionReason: estimate.rejectionReason,
    canDecide,
    pdfHref:
      "/s/" +
      params.token +
      "/pdf" +
      (revisionId ? "?revision=" + encodeURIComponent(revisionId) : "") +
      (localeParam ? (revisionId ? "&" : "?") + "lang=" + locale : ""),
    approval:
      approvalForView?.approvedAt !== null &&
      approvalForView?.approvedAt !== undefined
        ? {
            approvedAtLabel: formatRuDate(approvalForView.approvedAt),
            revisionNumber: approvalForView.revisionNumber,
          }
        : null,
    brand: {
      name: brand.view.name,
      accentColor: brand.view.accentColor,
      active: brand.view.active,
      showServiceBrand: brand.view.showServiceBrand,
    },
    estimate: buildEstimatePdfView(
      document,
      brand.profile,
      pdfAccessFromEntitlements(brand.entitlements),
      approvalForView?.approvedAt
        ? { approvedAt: approvalForView.approvedAt }
        : null,
      null,
      locale,
    ),
    photoGroups,
    acts:
      actProgress.acts.length === 0
        ? null
        : {
            percentBasisPoints: actProgress.progress.percentBasisPoints,
            percentLabel:
              formatPercentBp(actProgress.progress.percentBasisPoints) + "%",
            closedLabel: formatRub(actProgress.progress.closedTotalMinor),
            totalLabel: formatRub(actProgress.progress.documentTotalMinor),
            complete: actProgress.progress.complete,
            items: actProgress.acts.map((row) => ({
              id: row.id,
              number: row.number,
              periodLabel: actPeriodLabel(row.periodStart, row.periodEnd),
              amountLabel: formatRub(row.amountMinor),
              percentLabel: formatPercentBp(row.percentBasisPoints) + "%",
              pdfHref:
                "/s/" +
                params.token +
                "/acts/" +
                row.id +
                "/pdf" +
                (locale === "ru" ? "" : "?lang=" + locale),
            })),
          },
    contract: contractRow
      ? (() => {
          const snapshot = parseContractSnapshot(contractRow.snapshot);
          const status = readContractStatus(contractRow.status);

          return {
            id: contractRow.id,
            number: contractRow.number,
            documentDateLabel: formatRuDate(contractRow.documentDate),
            status,
            statusLabel: contractStatusLabel(contractRow.status),
            amountLabel: formatRub(snapshot?.amountMinor ?? 0),
            revisionNumber: contractRow.revisionNumber,
            hash: contractRow.contentHash,
            hashShort: contractHashShort(contractRow.contentHash),
            pdfHref:
              "/s/" + params.token + "/contracts/" + contractRow.id + "/pdf",
            canSign:
              approvalEnabled &&
              canSignContract(contractRow.status) &&
              shareLinkAllowsPurpose(share.purpose, "approval") &&
              revisionId === null,
            emailAvailable: notificationEmailConfigured(),
            clientName: snapshot?.buyer.name ?? estimate.clientName,
            clientPhone: snapshot?.buyer.phone ?? estimate.clientPhone,
            signature:
              contractRow.signedAt &&
              contractRow.signerName &&
              contractRow.signerPhone
                ? {
                    name: contractRow.signerName,
                    phone: contractRow.signerPhone,
                    methodLabel: contractSignatureMethodLabel(
                      contractRow.signatureMethod,
                    ),
                    signedAtLabel: evidenceTimeLabel(contractRow.signedAt),
                  }
                : null,
            termination: contractRow.terminatedAt
              ? {
                  terminatedAtLabel: evidenceTimeLabel(
                    contractRow.terminatedAt,
                  ),
                  reason:
                    contractRow.terminationReason?.trim() ||
                    "Причина не указана",
                }
              : null,
          };
        })()
      : null,
    schedule: scheduleRows.map<PublicScheduleTask>((entry) => ({
      id: entry.task.id,
      title: entry.task.title,
      kindLabel: localizedScheduleKind(locale, entry.task.kind),
      startLabel: formatRuDate(entry.task.startDate),
      dueLabel: formatRuDate(entry.task.dueDate),
      phase: entry.phase,
      phaseLabel: localizedSchedulePhase(locale, entry.phase),
      dependencyTitles: entry.dependencyTitles,
    })),
    paymentMilestones,
    payment: {
      enabled: paymentsEnabled,
      // The customer gets a plain sentence; the technical configuration error
      // belongs on the owner's billing/settings page, not here.
      configError: !paymentsAllowed
        ? null
        : revisionId
          ? t(locale, "payment.lockedRevision")
          : configError
            ? t(locale, "payment.notConfigured")
            : null,
      payerEmailRequired,
      methodLabels: {
        card: t(locale, "payment.card"),
        sbp: t(locale, "payment.sbp"),
      },
      totalLabel: formatRub(money?.totalMinor ?? estimate.totalMinor),
      receivedLabel: formatRub(money?.summary.receivedMinor ?? 0),
      debtLabel: formatRub(money?.summary.remainingDebtMinor ?? 0),
      selected: selectedPayment
        ? {
            id: selectedPayment.id,
            amountLabel: formatRub(selectedPayment.amountMinor),
            status: selectedPayment.status,
            statusLabel: localizedPaymentStatus(locale, selectedPayment.status),
            paidAtLabel: formatRuDate(selectedPayment.paidAt),
            refundedLabel:
              selectedPayment.refundedMinor > 0
                ? formatRub(selectedPayment.refundedMinor)
                : null,
          }
        : null,
    },
    clientName: estimate.clientName,
    clientPhone: estimate.clientPhone,
    messages: portalMessages,
    messageRequestId: randomUUID(),
    canMessage: shareLinkAllowsPurpose(share.purpose, "message"),
  };
}

/**
 * The customer's one public write. The token is the credential, but the action
 * still verifies the method, the origin and a per-IP-and-token rate limit, then
 * lets the domain module build every piece of evidence from server values.
 */
export async function action({ request, params }: Route.ActionArgs) {
  const locale = resolveLocale(request);

  if (request.method.toUpperCase() !== "POST") {
    return new Response(t(locale, "action.methodNotAllowed"), {
      status: 405,
      headers: { ...SHARE_PAGE_HEADERS, Allow: "POST" },
    });
  }

  if (!isSameOriginRequest(request)) {
    return new Response(t(locale, "action.crossSite"), {
      status: 403,
      headers: SHARE_PAGE_HEADERS,
    });
  }

  const share = await resolveShareLinkDetails(params.token);

  if (!share) notFound();

  const formData = await request.formData();
  const intent = formData.get("intent");

  if (intent === "contract-code" || intent === "sign-contract") {
    const gate = await gateFeature(share.userId, "approval");

    if (gate.kind === "not_entitled") {
      return data(
        { error: t(locale, "action.featureUnavailable"), feature: "approval" },
        { status: 402 },
      );
    }

    if (!shareLinkAllowsPurpose(share.purpose, "approval")) {
      return data(
        { error: "Эта ссылка не предназначена для подписания договора." },
        { status: 403 },
      );
    }

    const contractLimit = consumeShareRateLimit(
      "action",
      request,
      params.token,
    );

    if (!contractLimit.allowed) {
      throw tooManyRequests(contractLimit.retryAfterSeconds);
    }

    const contract = await getLatestContractForEstimate(share.estimateId);

    if (!contract) notFound();

    if (intent === "contract-code") {
      const parsed = parseContractEmail(formData);

      if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

      const issued = await requestContractSignatureCode({
        userId: share.userId,
        estimateId: share.estimateId,
        contractId: contract.id,
        email: parsed.value.email,
      });

      if (!issued.ok) {
        switch (issued.reason) {
          case "not_found":
            notFound();
          case "already_signed":
            return data({ ok: "Договор уже подписан." });
          case "invalid_email":
            return data(
              { error: "Укажите корректный адрес электронной почты." },
              { status: 400 },
            );
          case "terminated":
            return data(
              { error: "Договор расторгнут, подписать его нельзя." },
              { status: 409 },
            );
          case "email_unavailable":
            return data(
              {
                error:
                  "Почтовый канал не настроен, поэтому код не отправить. Подпишите договор кликом.",
              },
              { status: 409 },
            );
          case "email_failed":
            return data(
              {
                error:
                  "Не удалось отправить письмо с кодом. Попробуйте ещё раз или подпишите кликом.",
              },
              { status: 409 },
            );
        }
      }

      return data({
        codeSent: true,
        ok: "Код отправлен на " + parsed.value.email + ". Проверьте почту.",
      });
    }

    const parsed = parseContractSignature(formData, formData.get("method"));

    if (!parsed.ok) return data({ error: parsed.error }, { status: 400 });

    const contractIp = clientIp(request);
    const signed = await signContract({
      ...parsed.value,
      userId: share.userId,
      estimateId: share.estimateId,
      contractId: contract.id,
      ipAddress: contractIp === "unknown" ? null : contractIp,
      userAgent: request.headers.get("user-agent"),
    });

    if (!signed.ok) {
      switch (signed.reason) {
        case "not_found":
          notFound();
        case "terminated":
          return data(
            { error: "Договор расторгнут, подписать его нельзя." },
            { status: 409 },
          );
        case "code_expired":
          return data(
            {
              error:
                "Код истёк. Запросите новый код или подпишите договор кликом.",
            },
            { status: 400 },
          );
        case "code_invalid":
          return data(
            { error: "Код не подошёл. Проверьте цифры и попробуйте снова." },
            { status: 400 },
          );
        case "missing_email":
          return data(
            { error: "Укажите email, на который отправлен код." },
            { status: 400 },
          );
      }
    }

    return data({
      ok: signed.created ? "Договор подписан." : "Договор уже подписан.",
    });
  }

  if (intent === "pay") {
    const gate = await gateFeature(share.userId, "payments");

    if (gate.kind === "not_entitled") {
      return data(
        { error: t(locale, "action.featureUnavailable"), feature: "payments" },
        { status: 402 },
      );
    }

    if (!shareLinkAllowsPurpose(share.purpose, "payment")) {
      return data(
        { error: t(locale, "action.linkNotForPayment") },
        { status: 403 },
      );
    }

    const paymentLimit = consumeShareRateLimit(
      "payment",
      request,
      params.token,
    );

    if (!paymentLimit.allowed) {
      throw tooManyRequests(paymentLimit.retryAfterSeconds);
    }

    const parsed = parsePublicPaymentInput(formData);

    if (!parsed.ok) {
      return data({ error: parsed.error }, { status: 400 });
    }

    const payment = await startOnlinePayment({
      userId: share.userId,
      estimateId: share.estimateId,
      milestoneId: parsed.value.milestoneId,
      amountMinor: parsed.value.amountMinor,
      method: parsed.value.method,
      payerEmail: parsed.value.payerEmail,
      returnUrl: appLink("/s/" + params.token),
    });

    if (!payment.ok) {
      switch (payment.reason) {
        case "not_found":
          notFound();
        case "status":
          return data(
            { error: t(locale, "action.estimateNotAcceptingPayment") },
            { status: 409 },
          );
        case "milestone_not_payable":
          return data(
            { error: t(locale, "action.milestoneNotPayable") },
            { status: 409 },
          );
        case "amount":
          return data({ error: payment.error }, { status: 400 });
        case "receipt":
        case "provider":
          return data({ error: payment.error }, { status: 409 });
      }
    }

    if (!payment.confirmationUrl) {
      return redirect(
        "/s/" +
          params.token +
          "?payment=" +
          payment.paymentId +
          (locale === "ru" ? "" : "&lang=" + locale),
      );
    }

    return redirect(payment.confirmationUrl);
  }

  if (intent === "message") {
    if (!shareLinkAllowsPurpose(share.purpose, "message")) {
      return data(
        { error: t(locale, "action.linkNotForMessages") },
        { status: 403 },
      );
    }

    const messageLimit = consumeShareRateLimit("action", request, params.token);

    if (!messageLimit.allowed) {
      throw tooManyRequests(messageLimit.retryAfterSeconds);
    }

    const parsed = parsePortalMessageSubmission(formData);

    if (!parsed.ok) {
      return data({ error: parsed.error }, { status: 400 });
    }

    const result = await recordCustomerPortalMessage({
      userId: share.userId,
      estimateId: share.estimateId,
      name: parsed.value.name,
      body: parsed.value.body,
      requestId: parsed.value.requestId,
    });

    if (!result.ok) {
      if (result.reason === "not_found") notFound();

      return data(
        { error: t(locale, "approval.messageFailed") },
        { status: 409 },
      );
    }

    return data({
      ok: result.created
        ? t(locale, "approval.messageSent")
        : t(locale, "approval.messageAlready"),
    });
  }

  const limit = consumeShareRateLimit("action", request, params.token);

  if (!limit.allowed) throw tooManyRequests(limit.retryAfterSeconds);

  if (!shareLinkAllowsPurpose(share.purpose, "approval")) {
    return data(
      { error: t(locale, "action.linkNotForApproval") },
      { status: 403 },
    );
  }

  if (intent === "select-variant") {
    const gate = await gateFeature(share.userId, "variants");

    if (gate.kind === "not_entitled") {
      return data(
        { error: t(locale, "action.featureUnavailable"), feature: "variants" },
        { status: 402 },
      );
    }

    const variant = formData.get("variant");

    if (!isBudgetVariant(variant)) {
      return data(
        { error: t(locale, "action.chooseVariant") },
        { status: 400 },
      );
    }

    const changed = await setPublicEstimateVariant(share.estimateId, variant);

    if (!changed.ok) {
      if (changed.reason === "not_found") notFound();

      return data(
        { error: t(locale, "action.variantLocked") },
        { status: 409 },
      );
    }

    return data({
      ok: t(locale, "action.variantChosen", {
        variant: localizedBudgetVariant(locale, variant),
      }),
    });
  }

  const approvalGate = await gateFeature(share.userId, "approval");

  if (approvalGate.kind === "not_entitled") {
    return data(
      { error: t(locale, "action.featureUnavailable"), feature: "approval" },
      { status: 402 },
    );
  }

  const submission = parseApprovalSubmission(formData.get("intent"), formData);

  if (!submission.ok) {
    return data({ error: submission.error }, { status: 400 });
  }

  const approvalIp = clientIp(request);
  const result = await recordEstimateApproval({
    ...submission.value,
    userId: share.userId,
    estimateId: share.estimateId,
    // The trusted-proxy helper returns this sentinel when no hop is present;
    // evidence stores a missing address, never the word "unknown".
    ipAddress: approvalIp === "unknown" ? null : approvalIp,
    userAgent: request.headers.get("user-agent"),
    shareToken: params.token,
  });

  if (!result.ok) {
    if (result.reason === "not_found") notFound();

    if (result.reason === "invalid_transition") {
      return data(
        { error: t(locale, "action.approvalUnavailable") },
        { status: 409 },
      );
    }

    return data({ error: t(locale, "action.approvalFailed") }, { status: 409 });
  }

  if (!result.created) {
    return data({ ok: t(locale, "action.alreadyApproved"), emailed: false });
  }

  const messages: Record<typeof submission.value.kind, string> = {
    approved: t(locale, "action.approved"),
    rejected: t(locale, "action.rejected"),
    question: t(locale, "action.question"),
  };

  return data({
    ok: messages[submission.value.kind],
    emailed: result.emailed,
  });
}

type NumberedItem = EstimatePdfView["sections"][number]["items"][number];

function ItemRow({ item }: { item: NumberedItem }) {
  return (
    <Box
      py="xs"
      style={{
        borderTop: "1px solid var(--mantine-color-default-border)",
        minWidth: 0,
      }}
    >
      <Stack gap={4}>
        <Group justify="space-between" align="flex-start" wrap="wrap" gap={4}>
          <Text size="sm" fw={500} style={{ overflowWrap: "anywhere" }}>
            {item.number}. {item.name}
          </Text>
          <Text size="sm" fw={600} style={{ whiteSpace: "nowrap" }}>
            {item.totalLabel}
          </Text>
        </Group>
        <Text size="xs" c="dimmed" style={{ overflowWrap: "anywhere" }}>
          {item.quantityLabel} {item.unit} × {item.unitPriceLabel}
        </Text>
      </Stack>
    </Box>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return (
    <Group gap="xs" align="flex-start" wrap="wrap">
      <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
        {label}
      </Text>
      <Text
        size="sm"
        style={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}
      >
        {value}
      </Text>
    </Group>
  );
}

export default function PublicEstimate({ loaderData }: Route.ComponentProps) {
  const {
    token,
    locale,
    languages,
    status,
    activeVariantLabel,
    variantLocked,
    variants,
    rejectionReason,
    canDecide,
    approvalEnabled,
    pdfHref,
    approval,
    estimate,
    brand,
    photoGroups,
    acts,
    contract,
    schedule,
    paymentMilestones,
    payment,
    clientName,
    clientPhone,
    messages,
    messageRequestId,
    canMessage,
  } = loaderData;
  const { contractor } = estimate;
  const callHref = contractor.phone ? telHref(contractor.phone) : null;
  const subtitle = [
    estimate.number ? "№ " + estimate.number : null,
    estimate.documentDateLabel
      ? t(locale, "public.from") + " " + estimate.documentDateLabel
      : null,
    estimate.validUntilLabel
      ? t(locale, "public.validUntilShort") + " " + estimate.validUntilLabel
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <main id="main-content">
      <Container size="sm" py={{ base: "lg", sm: 48 }}>
        <Stack gap="lg">
          <PublicLanguageSwitcher locale={locale} languages={languages} />
          <Paper
            withBorder
            p="md"
            radius="md"
            data-testid="public-brand-card"
            style={
              brand.accentColor
                ? { borderTop: "3px solid " + brand.accentColor }
                : undefined
            }
          >
            <Stack gap="sm">
              {contractor.logo ? (
                <Image
                  src={contractor.logo}
                  alt={t(locale, "public.logoAlt")}
                  h={56}
                  w="auto"
                  fit="contain"
                  style={{ alignSelf: "flex-start" }}
                />
              ) : null}

              <Stack gap={4}>
                <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
                  {estimate.title}
                </Title>
                {subtitle ? (
                  <Text size="sm" c="dimmed">
                    {subtitle}
                  </Text>
                ) : null}
                {contractor.name ? (
                  <Text
                    size="sm"
                    fw={500}
                    style={
                      brand.accentColor
                        ? { color: brand.accentColor }
                        : undefined
                    }
                  >
                    {contractor.name}
                  </Text>
                ) : null}
              </Stack>

              <Group gap="sm" wrap="wrap">
                <Button
                  component="a"
                  href={pdfHref}
                  leftSection={<IconDownload size={18} stroke={2} />}
                  style={{ minHeight: 44 }}
                >
                  {t(locale, "public.downloadPdf")}
                </Button>
                {callHref ? (
                  <Button
                    component="a"
                    href={callHref}
                    variant="default"
                    leftSection={<IconPhone size={18} stroke={2} />}
                    style={{ minHeight: 44 }}
                  >
                    {t(locale, "public.call")}
                  </Button>
                ) : null}
              </Group>
            </Stack>
          </Paper>

          {variants.length > 0 ? (
            <PublicVariantSwitcher
              action={"/s/" + token}
              locale={locale}
              variants={variants}
              locked={variantLocked}
            />
          ) : null}

          <Paper withBorder p="md" radius="md">
            <Stack gap="sm">
              <Title order={2} size="h5">
                {t(locale, "public.document")}
              </Title>
              {estimate.number ? (
                <Field
                  label={t(locale, "public.number")}
                  value={estimate.number}
                />
              ) : null}
              {estimate.documentDateLabel ? (
                <Field
                  label={t(locale, "public.date")}
                  value={estimate.documentDateLabel}
                />
              ) : null}
              {estimate.validUntilLabel ? (
                <Field
                  label={t(locale, "public.validUntil")}
                  value={estimate.validUntilLabel}
                />
              ) : null}
              <Field
                label={t(locale, "public.budgetVariant")}
                value={activeVariantLabel}
              />
              {estimate.clientName ? (
                <Field
                  label={t(locale, "public.customer")}
                  value={estimate.clientName}
                />
              ) : null}
              {estimate.clientPhone ? (
                <Field
                  label={t(locale, "public.customerPhone")}
                  value={estimate.clientPhone}
                />
              ) : null}
              {estimate.objectName ? (
                <Field
                  label={t(locale, "public.object")}
                  value={estimate.objectName}
                />
              ) : null}
              {estimate.address ? (
                <Field
                  label={t(locale, "public.address")}
                  value={estimate.address}
                />
              ) : null}
            </Stack>
          </Paper>

          {estimate.hasSections ? (
            <Stack gap="md">
              {estimate.sections.map((section) => (
                <Paper key={section.number} withBorder p="md" radius="md">
                  <Stack gap="xs">
                    <Group
                      justify="space-between"
                      align="flex-start"
                      wrap="wrap"
                      gap={4}
                    >
                      <Title
                        order={2}
                        size="h6"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {section.number}. {section.title}
                      </Title>
                      <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                        {section.totalLabel}
                      </Text>
                    </Group>
                    {section.items.length === 0 ? (
                      <Text size="sm" c="dimmed">
                        {t(locale, "public.noItems")}
                      </Text>
                    ) : (
                      section.items.map((item) => (
                        <ItemRow key={item.number} item={item} />
                      ))
                    )}
                  </Stack>
                </Paper>
              ))}
            </Stack>
          ) : (
            <Paper withBorder p="xl" radius="md">
              <Stack gap="xs">
                <Title order={2} size="h5">
                  {t(locale, "public.emptyTitle")}
                </Title>
                <Text size="sm" c="dimmed">
                  {t(locale, "public.emptyText")}
                </Text>
              </Stack>
            </Paper>
          )}

          {photoGroups.length > 0 ? (
            <Paper withBorder p="md" radius="md">
              <Stack gap="md">
                <Title order={2} size="h5">
                  {t(locale, "public.photos")}
                </Title>
                {photoGroups.map((group) => (
                  <Stack gap="xs" key={group.kind}>
                    <Text fw={600} size="sm">
                      {group.label}
                    </Text>
                    <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="sm">
                      {group.photos.map((photo) => (
                        <Image
                          key={photo.id}
                          src={photo.url}
                          alt={group.label}
                          data-testid="public-photo"
                          radius="sm"
                          h={140}
                          w="100%"
                          fit="cover"
                        />
                      ))}
                    </SimpleGrid>
                  </Stack>
                ))}
              </Stack>
            </Paper>
          ) : null}
          {acts ? (
            <Paper withBorder p="md" radius="md" data-testid="public-progress">
              <Stack gap="sm">
                <Group justify="space-between" gap="md" wrap="wrap">
                  <Title order={2} size="h5">
                    {t(locale, "public.actsTitle")}
                  </Title>
                  <Text fw={700} data-testid="public-progress-percent">
                    {acts.percentLabel}
                  </Text>
                </Group>
                <Progress
                  value={acts.percentBasisPoints / 100}
                  color={acts.complete ? "green" : "blue"}
                  aria-hidden
                />
                <Text size="sm" c="dimmed">
                  {t(locale, "public.actsClosed", {
                    closed: acts.closedLabel,
                    total: acts.totalLabel,
                    complete: acts.complete
                      ? t(locale, "public.actsAllClosed")
                      : "",
                  })}
                </Text>
                <Divider />
                {acts.items.map((act) => (
                  <Group
                    key={act.id}
                    justify="space-between"
                    align="flex-start"
                    wrap="wrap"
                    gap="sm"
                  >
                    <Stack gap={2} style={{ minWidth: 0 }}>
                      <Text
                        size="sm"
                        fw={600}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {act.number} · {act.percentLabel}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {act.periodLabel}
                      </Text>
                    </Stack>
                    <Group gap="sm" wrap="wrap">
                      <Text size="sm" fw={600} style={{ whiteSpace: "nowrap" }}>
                        {act.amountLabel}
                      </Text>
                      <Anchor
                        href={act.pdfHref}
                        size="sm"
                        style={{
                          minHeight: 44,
                          display: "inline-flex",
                          alignItems: "center",
                        }}
                      >
                        {t(locale, "public.downloadAct")}
                      </Anchor>
                    </Group>
                  </Group>
                ))}
              </Stack>
            </Paper>
          ) : null}

          <PublicSchedule tasks={schedule} locale={locale} />

          <Paper withBorder p="md" radius="md">
            <Stack gap="xs">
              {estimate.adjustment ? (
                <>
                  <Group justify="space-between" gap="md" wrap="wrap">
                    <Text c="dimmed">{t(locale, "public.subtotal")}</Text>
                    <Text fw={600}>{estimate.subtotalLabel}</Text>
                  </Group>
                  <Group justify="space-between" gap="md" wrap="wrap">
                    <Text c="dimmed">{estimate.adjustment.label}</Text>
                    <Text fw={600}>{estimate.adjustment.amountLabel}</Text>
                  </Group>
                  <Divider />
                </>
              ) : null}
              <Group justify="space-between" gap="md" wrap="wrap">
                <Text fw={600}>{t(locale, "public.total")}</Text>
                <Text
                  fw={700}
                  size="xl"
                  style={{ overflowWrap: "anywhere" }}
                  data-testid="public-total"
                >
                  {estimate.totalLabel}
                </Text>
              </Group>
            </Stack>
          </Paper>

          <PublicPaymentPanel
            action={"/s/" + token}
            locale={locale}
            enabled={payment.enabled}
            configError={payment.configError}
            payerEmailRequired={payment.payerEmailRequired}
            methodLabels={payment.methodLabels}
            totalLabel={payment.totalLabel}
            receivedLabel={payment.receivedLabel}
            debtLabel={payment.debtLabel}
            milestones={paymentMilestones}
            selectedPayment={payment.selected}
          />

          <PublicApprovalPanel
            action={"/s/" + token}
            locale={locale}
            enabled={approvalEnabled}
            status={status}
            rejectedReason={rejectionReason}
            approval={approval}
            canDecide={canDecide}
            clientName={clientName}
            clientPhone={clientPhone}
          />

          {contract ? (
            <PublicContractPanel action={"/s/" + token} contract={contract} />
          ) : null}

          <PublicPortalMessages
            action={"/s/" + token}
            locale={locale}
            requestId={messageRequestId}
            canMessage={canMessage}
            clientName={clientName}
            messages={messages}
          />

          {estimate.note ? (
            <Paper withBorder p="md" radius="md">
              <Stack gap={4}>
                <Title order={2} size="h6">
                  {t(locale, "public.note")}
                </Title>
                <Text size="sm" style={{ whiteSpace: "pre-wrap" }}>
                  {estimate.note}
                </Text>
              </Stack>
            </Paper>
          ) : null}

          {brand.showServiceBrand ? (
            <Text size="xs" c="dimmed" ta="center">
              {SERVICE_ATTRIBUTION}
            </Text>
          ) : null}

          {estimate.hasContractor ? (
            <Paper withBorder p="md" radius="md">
              <Stack gap="sm">
                <Title order={2} size="h6">
                  {t(locale, "public.contractor")}
                </Title>
                {contractor.name ? (
                  <Field
                    label={t(locale, "public.name")}
                    value={contractor.name}
                  />
                ) : null}
                {contractor.phone && callHref ? (
                  <Group gap="xs" align="flex-start" wrap="wrap">
                    <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
                      {t(locale, "public.phone")}
                    </Text>
                    <Anchor
                      href={callHref}
                      size="sm"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {contractor.phone}
                    </Anchor>
                  </Group>
                ) : null}
                {contractor.email ? (
                  <Group gap="xs" align="flex-start" wrap="wrap">
                    <Text size="sm" c="dimmed" w={{ base: 120, sm: 140 }}>
                      {t(locale, "public.email")}
                    </Text>
                    <Anchor
                      href={"mailto:" + contractor.email}
                      size="sm"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {contractor.email}
                    </Anchor>
                  </Group>
                ) : null}
                {contractor.address ? (
                  <Field
                    label={t(locale, "public.address")}
                    value={contractor.address}
                  />
                ) : null}
              </Stack>
            </Paper>
          ) : null}
        </Stack>
      </Container>
    </main>
  );
}
