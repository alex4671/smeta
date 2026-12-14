import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Container,
  Group,
  Divider,
  Menu,
  Paper,
  Stack,
  Text,
  Title,
  UnstyledButton,
} from "@mantine/core";
import { useMediaQuery } from "@mantine/hooks";
import IconDots from "@tabler/icons-react/icons/IconDots";
import { randomUUID } from "node:crypto";
import { useCallback, useState } from "react";
import {
  data,
  Form,
  Link,
  redirect,
  useFetchers,
  useNavigation,
} from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates.$id";
import { AddSectionForm } from "../components/estimate/AddSectionForm";
import { AdjustmentPanel } from "../components/estimate/AdjustmentPanel";
import { BudgetVariantPanel } from "../components/estimate/BudgetVariantPanel";
import { EditorOfflineDraftProvider } from "../components/estimate/EditorOfflineDraft";
import { OfflineDraftBanner } from "../components/estimate/OfflineDraftBanner";
import { ServiceWorkerRegistration } from "../components/ServiceWorkerRegistration";
import { EstimateSections } from "../components/estimate/EstimateSections";
import { StickyEstimateSummary } from "../components/estimate/StickyEstimateSummary";
import { UndoButton } from "../components/estimate/UndoButton";
import { EstimateMetaForm } from "../components/estimate/EstimateMetaForm";
import { EstimateApprovalPanel } from "../components/estimate/EstimateApprovalPanel";
import { EstimateContractsPanel } from "../components/estimate/EstimateContractsPanel";
import { EstimatePortalMessagesPanel } from "../components/portal/EstimatePortalMessagesPanel";
import type { PortalThreadMessage } from "../components/portal/PublicPortalMessages";
import { EstimateActsPanel } from "../components/estimate/EstimateActsPanel";
import { EstimateInvoicesPanel } from "../components/estimate/EstimateInvoicesPanel";
import { EstimateMaterialFactsPanel } from "../components/estimate/EstimateMaterialFactsPanel";
import { EstimatePaymentsPanel } from "../components/estimate/EstimatePaymentsPanel";
import { EstimateSchedulePanel } from "../components/estimate/EstimateSchedulePanel";
import { EstimatePhotosPanel } from "../components/estimate/EstimatePhotosPanel";

import { EstimateVersionsPanel } from "../components/estimate/EstimateVersionsPanel";
import { DocumentTermsPanel } from "../components/estimate/DocumentTermsPanel";
import { ShareLinkPanel } from "../components/estimate/ShareLinkPanel";
import { EstimateDeleteButton } from "../components/EstimateDeleteButton";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { PlanFeatureNotice } from "../components/PlanFeatureNotice";
import { PricePackagePicker } from "../components/estimate/PricePackagePicker";
import { SaveAsPackagePanel } from "../components/estimate/SaveAsPackagePanel";
import { Notification } from "../components/Notification";
import {
  actPeriodLabel,
  parseActIssueInput,
  parseActSnapshot,
} from "../lib/acts/act";
import { getActBasis, issueAct } from "../lib/acts/acts.server";
import { requireUser } from "../lib/auth/session.server";
import { workspaceFor } from "../lib/team/workspace-context.server";
import {
  parseScheduleTaskInput,
  reminderOffsetLabel,
  schedulePhaseLabel,
  scheduleTaskKindLabel,
} from "../lib/schedule/schedule";
import {
  addScheduleTask,
  completeScheduleTask,
  deleteScheduleTask,
  listScheduleTasks,
  reopenScheduleTask,
  updateScheduleTask,
} from "../lib/schedule/schedule.server";
import { parseClientInput, parseObjectInput } from "../lib/clients/clients";
import {
  createClientForEstimate,
  createObjectForEstimate,
  listClientOptions,
  listObjectOptions,
} from "../lib/clients/clients.server";
import { appLink } from "../lib/auth/urls";
import { estimatePaywallFrom } from "../lib/estimates/access-view";
import { listEstimateApprovals } from "../lib/estimates/approval.server";
import { approvalKindLabel } from "../lib/estimates/approval";
import {
  parseContractSnapshot,
  parseContractTermination,
} from "../lib/contracts/contract";
import {
  contractHashShort,
  contractSignatureMethodLabel,
  contractStatusLabel,
  readContractStatus,
} from "../lib/contracts/contract-status";
import {
  createContract,
  listContracts,
  terminateContract,
} from "../lib/contracts/contract.server";
import {
  gateFeature,
  getEntitlements,
} from "../lib/billing/entitlement.server";
import {
  FEATURE_GATE_COPY,
  type GatedFeature,
} from "../lib/billing/feature-copy";
import { EstimateLimitError } from "../lib/estimates/estimate-access.server";
import {
  addItem,
  addSection,
  attachMaterialToItem,
  deleteEstimate,
  deleteItem,
  deleteSection,
  duplicateEstimate,
  duplicateItem,
  getEstimateForUser,
  getEstimateStatusForUser,
  getEstimateUpdatedAt,
  isAiGeneratedEstimate,
  insertPriceItemLine,
  moveItem,
  readEstimateItemValues,
  moveSection,
  renameSection,
  saveItem,
  setEstimateAdjustment,
  updateEstimateMeta,
  updateEstimateTerms,
} from "../lib/estimates/estimates.server";
import {
  computeEstimateMargin,
  parseMaterialActualInput,
} from "../lib/estimates/margin";
import {
  addMaterialActual,
  deleteMaterialActual,
  listMaterialActuals,
} from "../lib/estimates/material-actuals.server";
import { collectUnitOptions } from "../lib/estimates/history";
import { REVISION_LABEL_MAX } from "../lib/estimates/revisions";
import {
  buildDefaultInvoicePurpose,
  invoiceStatusLabel,
  parseInvoiceIssueInput,
  parseInvoiceSnapshot,
} from "../lib/invoices/invoice";
import {
  cancelInvoice,
  issueInvoice,
  listInvoices,
} from "../lib/invoices/invoices.server";
import {
  compareEstimateRevisions,
  createEstimateRevision,
  listEstimateRevisions,
  restoreEstimateRevision,
} from "../lib/estimates/revisions.server";
import { listHistorySuggestions } from "../lib/estimates/history.server";
import { emitNotification } from "../lib/notifications/outbox.server";
import { parseOwnerPortalReply } from "../lib/portal/messages";
import {
  listPortalMessages,
  replyToPortalMessage,
} from "../lib/portal/messages.server";
import {
  getEstimatePaymentForUser,
  listEstimateRefunds,
  requestEstimatePaymentRefund,
} from "../lib/payments/online.server";
import {
  addMilestone,
  addPayment,
  deleteMilestone,
  deletePayment,
  getEstimateMoney,
  updateMilestone,
} from "../lib/payments/payments.server";
import {
  milestoneDerivedStatusLabel,
  milestoneKindLabel,
  parseMilestoneInput,
  parsePaymentInput,
  paymentMethodLabel,
  paymentStatusLabel,
} from "../lib/payments/schedule";
import {
  estimateStatusLabel,
  type EstimateStatus,
} from "../lib/estimates/status";
import { moveEstimateStatus } from "../lib/estimates/status.server";
import { expireStaleOnlinePayments } from "../lib/payments/online.server";
import {
  BUDGET_VARIANTS,
  BUDGET_VARIANT_LABELS,
  budgetVariantLabel,
  isBudgetVariant,
  readVariantGroup,
  variantGroupLabel,
} from "../lib/estimates/variants";
import { setEstimateVariant } from "../lib/estimates/variants.server";
import {
  COMMON_UNITS,
  formatDateInput,
  parseAdjustmentInput,
  parseEstimateMeta,
  parseItemInput,
  parseMaterialAttachment,
  parseReorderDirection,
  parseSectionTitle,
} from "../lib/estimates/inputs";
import type { ItemNumberDraft } from "../lib/estimates/editor-types";
import { lineAppliesToVariant } from "../lib/estimates/variants";
import {
  estimateItemKindLabel,
  readEstimateItemKind,
} from "../lib/estimates/item-kind";
import {
  getShareLinkDetails,
  issueShareLink,
  revokeShareLink,
} from "../lib/estimates/share-token.server";
import {
  parseShareLinkExpiry,
  resolveShareLinkExpiry,
} from "../lib/estimates/share-view";
import { getShareViewSummary } from "../lib/estimates/share-view.server";
import { parseDocumentTerms, termsProfileHint } from "../lib/estimates/terms";
import { getProfileForUser } from "../lib/profile/profile.server";
import {
  PHOTO_MAX_BYTES,
  exceedsPhotoRequestLimit,
} from "../lib/photos/photo-file";
import {
  normalizePhotoKind,
  photoKindLabel,
  readPhotoKind,
} from "../lib/photos/photo-kind";
import {
  deletePhoto,
  listPhotosForEstimate,
  setPhotoVisibility,
  uploadPhoto,
} from "../lib/photos/photos.server";
import {
  PACKAGE_NAME_MAX,
  parsePricePackageMeta,
} from "../lib/price-list/package-inputs";
import {
  isPriceItemKind,
  priceItemKindLabel,
} from "../lib/price-list/price-items";
import {
  listPriceItems,
  priceItemBringsMaterials,
} from "../lib/price-list/price-items.server";
import {
  createPricePackageFromItems,
  createPricePackageFromSection,
  insertPricePackage,
  listPricePackages,
} from "../lib/price-list/packages.server";
import {
  computeEstimateMoney,
  materialQuantityMilli,
  type AdjustmentKind,
} from "../lib/estimates/totals";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";
import {
  formatRub,
  formatRublesInput,
  parseRubMinor,
} from "../lib/utils/money";
import { formatPercentBp } from "../lib/utils/percent";
import { formatQuantityMilli, parseQuantityMilli } from "../lib/utils/quantity";
import type { ServerDraftSnapshot } from "../lib/offline/draft";

export function meta({ loaderData }: Route.MetaArgs) {
  return [
    { title: loaderData.estimate.title + " – Смета" },
    {
      name: "description",
      content: "Редактор сметы: разделы, позиции и итог",
    },
  ];
}

function notFound(): never {
  throw new Response("Смета не найдена", {
    status: 404,
    statusText: "Not Found",
  });
}

function dateTimeLabel(value: Date): string {
  const hours = String(value.getUTCHours()).padStart(2, "0");
  const minutes = String(value.getUTCMinutes()).padStart(2, "0");

  return formatRuDate(value) + ", " + hours + ":" + minutes + " UTC";
}

function statusBadgeColor(status: EstimateStatus): string {
  switch (status) {
    case "draft":
      return "gray";
    case "sent":
      return "blue";
    case "viewed":
      return "cyan";
    case "approved":
      return "green";
    case "in_progress":
      return "indigo";
    case "completed":
      return "teal";
    case "rejected":
      return "red";
    case "archived":
      return "gray";
  }
}

function badRequest(error: string) {
  return data({ error }, { status: 400 });
}

function ok(message: string) {
  return data({ ok: message });
}

/**
 * A free account may keep reading every issued document, but a write that
 * belongs to a paid capability is refused with the feature name so the client
 * can render the same notice the loader decided to show.
 */
function featureRequired(feature: GatedFeature) {
  return data(
    { error: FEATURE_GATE_COPY[feature].hint, feature },
    { status: 402 },
  );
}

/**
 * A manual payment is a product event. It is emitted after the row is durable,
 * with the payment id as the object, so a repeated submit or a double click
 * cannot write a second notification. A notification failure never undoes the
 * payment.
 */
async function notifyPaymentReceived(
  userId: string,
  estimateId: string,
  paymentId: string,
  payment: { amountMinor: number; method: string },
): Promise<void> {
  try {
    const estimate = await getEstimateForUser(userId, estimateId);

    if (!estimate) return;

    await emitNotification({
      userId,
      eventType: "payment.received",
      objectId: "payment:" + paymentId,
      payload: {
        amountLabel: formatRub(payment.amountMinor),
        estimateTitle: estimate.title,
        estimateUrl: appLink("/estimates/" + estimateId),
        methodLabel: paymentMethodLabel(payment.method),
        occurredAt: new Date().toISOString(),
      },
    });
  } catch {
    // The payment is already recorded; a notification is a courtesy.
  }
}

function draftConflict() {
  return data(
    {
      error:
        "Смета изменилась на другом устройстве. Черновик остался на этом устройстве — выберите, что сохранить.",
      conflict: true,
    },
    { status: 409 },
  );
}

function parseBaseItem(
  raw: FormDataEntryValue | null,
): Record<string, unknown> | null {
  if (typeof raw !== "string" || raw.length === 0) return null;

  try {
    const value: unknown = JSON.parse(raw);

    return value !== null && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

async function metaBaseIsCurrent(
  userId: string,
  estimateId: string,
  rawBase: FormDataEntryValue | null,
): Promise<boolean> {
  const base = typeof rawBase === "string" ? Date.parse(rawBase) : Number.NaN;
  const current = await getEstimateUpdatedAt(userId, estimateId);

  return Number.isFinite(base) && current !== null && current.getTime() <= base;
}

async function itemBaseIsCurrent(
  userId: string,
  estimateId: string,
  sectionId: string,
  itemId: string,
  rawBase: FormDataEntryValue | null,
): Promise<boolean> {
  const base = parseBaseItem(rawBase);

  if (!base) return false;

  const current = await readEstimateItemValues(
    userId,
    estimateId,
    sectionId,
    itemId,
  );

  if (!current) return false;

  return (
    typeof base.name === "string" &&
    base.name === current.name &&
    typeof base.unit === "string" &&
    base.unit === current.unit &&
    parseQuantityMilli(base.quantity) === current.quantityMilli &&
    parseRubMinor(base.unitPrice) === current.unitPriceMinor
  );
}

function requiredId(formData: FormData, name: string): string | null {
  const value = formData.get(name);

  return typeof value === "string" && value.length > 0 ? value : null;
}

type UploadedFile = {
  size: number;
  type: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

/**
 * The multipart parser yields a File, but its constructor differs between the
 * Node and test runtimes, so the shape is checked instead of the constructor.
 */
function readUploadedFile(
  value: FormDataEntryValue | null,
): UploadedFile | null {
  if (typeof value !== "object" || value === null) return null;

  const file = value as Partial<UploadedFile>;

  return typeof file.size === "number" &&
    typeof file.type === "string" &&
    typeof file.arrayBuffer === "function"
    ? (file as UploadedFile)
    : null;
}

type PhotoTarget =
  | { ok: true; sectionId: string | null; itemId: string | null }
  | { ok: false; error: string };

/**
 * "estimate", "section:<id>" or "item:<id>". The ids are re-checked against
 * the estimate by the domain module; this only rejects a malformed field.
 */
function parsePhotoTarget(raw: FormDataEntryValue | null): PhotoTarget {
  if (raw === "estimate") {
    return { ok: true, sectionId: null, itemId: null };
  }

  if (typeof raw === "string" && raw.startsWith("section:")) {
    const sectionId = raw.slice("section:".length);

    return sectionId.length > 0
      ? { ok: true, sectionId, itemId: null }
      : { ok: false, error: "Выберите раздел." };
  }

  if (typeof raw === "string" && raw.startsWith("item:")) {
    const itemId = raw.slice("item:".length);

    return itemId.length > 0
      ? { ok: true, sectionId: null, itemId }
      : { ok: false, error: "Выберите позицию." };
  }

  return { ok: false, error: "Выберите, куда прикрепить фото." };
}

export async function loader({ params, context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const canViewMoney = workspaceFor(context, user.id).permissions.money;
  const estimate = await getEstimateForUser(user.id, params.id);

  // Another user's row and a missing row are deliberately the same answer.
  if (!estimate) notFound();

  await expireStaleOnlinePayments(user.id, params.id);

  const [
    share,
    shareViews,
    profile,
    history,
    priceList,
    packageList,
    revisionEntries,
    photoRows,
    approvalRows,
    clients,
    objects,
    money,
    invoiceRows,
    actBasis,
    refundRows,
    portalMessageRows,
    materialActualRows,
    aiGenerated,
    contractRows,
    schedule,
    entitlements,
  ] = await Promise.all([
    getShareLinkDetails(user.id, params.id),
    getShareViewSummary(user.id, params.id),
    getProfileForUser(user.id),
    listHistorySuggestions(user.id),
    listPriceItems(user.id),
    listPricePackages(user.id),
    listEstimateRevisions(user.id, params.id),
    listPhotosForEstimate(user.id, params.id),
    listEstimateApprovals(user.id, params.id),
    listClientOptions(user.id),
    listObjectOptions(user.id),
    getEstimateMoney(user.id, params.id),
    listInvoices(user.id, params.id),
    getActBasis(user.id, params.id),
    listEstimateRefunds(user.id, params.id),
    listPortalMessages(user.id, params.id),
    listMaterialActuals(user.id, params.id),
    isAiGeneratedEstimate(user.id, params.id),
    listContracts(user.id, params.id),
    listScheduleTasks(user.id, params.id),
    getEntitlements(user.id),
  ]);

  if (!money) notFound();
  if (!actBasis) notFound();
  if (!schedule) notFound();

  const materialLines = estimate.sections.flatMap((section) =>
    section.items.filter((item) => item.kind === "material"),
  );
  const materialLineById = new Map(
    materialLines.map((item) => [item.id, item] as const),
  );
  const materialMargin = computeEstimateMargin(
    estimate,
    materialActualRows.map((row) => ({
      itemId: row.itemId,
      amountMinor: row.amountMinor,
    })),
  );
  const scheduleTaskById = new Map(
    schedule.tasks.map((entry) => [entry.task.id, entry.task] as const),
  );
  const sectionTitleById = new Map(
    estimate.sections.map((section) => [section.id, section.title] as const),
  );
  const actNumberById = new Map(
    actBasis.acts.map((row) => [row.id, row.number] as const),
  );

  // A member without the money capability receives no cost, margin, payment,
  // invoice or act figures at all — not merely a hidden panel. The panels are
  // also not rendered, so a stale client cannot reach a form that would post
  // a money intent; the action refuses one anyway.
  const visibleMoney = canViewMoney
    ? money
    : {
        ...money,
        milestones: [],
        payments: [],
        allocations: [],
        summary: {
          totalMinor: 0,
          receivedMinor: 0,
          scheduledMinor: 0,
          allocatedMinor: 0,
          expectedMinor: 0,
          overdueMinor: 0,
          remainingDebtMinor: 0,
          overpaymentMinor: 0,
          discrepancyMinor: 0,
        },
      };
  const visibleMaterialMargin = canViewMoney
    ? materialMargin
    : {
        ...materialMargin,
        varianceMinor: 0,
        clientTotalMinor: 0,
        planCostMinor: 0,
        materialPlanMinor: 0,
        factCostMinor: 0,
        costMinor: 0,
        marginMinor: 0,
        lines: [],
      };

  return {
    canViewMoney,
    features: entitlements.features,
    aiGenerated,
    clients,
    objects,
    variants: BUDGET_VARIANTS.map((variant) => ({
      key: variant,
      label: BUDGET_VARIANT_LABELS[variant],
      active: estimate.activeVariant === variant,
      totalLabel: formatRub(estimate.variantTotals[variant].totalMinor),
    })),
    variantLocked:
      estimate.status === "approved" ||
      estimate.status === "in_progress" ||
      estimate.status === "completed",
    status: estimate.status,
    editingLocked: LOCKED_EDITING_STATUSES.has(estimate.status),
    statusLabel: estimateStatusLabel(estimate.status),
    statusColor: statusBadgeColor(estimate.status),
    approvals: (approvalRows ?? []).map((approval) => ({
      id: approval.id,
      kind: approval.kind as "approved" | "rejected" | "question",
      kindLabel: approvalKindLabel(
        approval.kind as "approved" | "rejected" | "question",
      ),
      createdAtLabel: dateTimeLabel(approval.createdAt),
      approvedAtLabel: approval.approvedAt
        ? dateTimeLabel(approval.approvedAt)
        : null,
      revisionNumber: approval.revisionNumber,
      variant: approval.variant,
      variantLabel: budgetVariantLabel(approval.variant),
      name: approval.name,
      phone: approval.phone,
      email: approval.email,
      comment: approval.comment,
      ipAddress: approval.ipAddress,
      userAgent: approval.userAgent,
      consentVersion: approval.consentVersion,
    })),
    contracts: contractRows.map((contract) => {
      const snapshot = parseContractSnapshot(contract.snapshot);

      return {
        id: contract.id,
        number: contract.number,
        documentDateLabel: formatRuDate(contract.documentDate),
        status: readContractStatus(contract.status),
        statusLabel: contractStatusLabel(contract.status),
        amountLabel: formatRub(snapshot?.amountMinor ?? 0),
        revisionNumber: contract.revisionNumber,
        hash: contract.contentHash,
        hashShort: contractHashShort(contract.contentHash),
        pdfHref:
          "/estimates/" + params.id + "/contracts/" + contract.id + "/pdf",
        signature:
          contract.signedAt && contract.signerName && contract.signerPhone
            ? {
                name: contract.signerName,
                phone: contract.signerPhone,
                email: contract.signerEmail,
                methodLabel: contractSignatureMethodLabel(
                  contract.signatureMethod,
                ),
                signedAtLabel: dateTimeLabel(contract.signedAt),
                ipAddress: contract.signatureIp,
                userAgent: contract.signatureUserAgent,
                consentVersion: contract.consentVersion ?? "—",
                signatureHash: contract.signatureHash,
              }
            : null,
        termination: contract.terminatedAt
          ? {
              terminatedAtLabel: dateTimeLabel(contract.terminatedAt),
              reason:
                contract.terminationReason?.trim() || "Причина не указана",
            }
          : null,
      };
    }),
    portalMessages: (portalMessageRows ?? []).map<PortalThreadMessage>(
      (message) => ({
        id: message.id,
        author: message.author,
        authorLabel:
          message.author === "owner" ? "Вы" : message.authorName || "Заказчик",
        body: message.body,
        timeLabel: dateTimeLabel(message.createdAt),
      }),
    ),
    portalMessageRequestId: randomUUID(),
    photos: (photoRows ?? []).map((photo) => {
      const kind = normalizePhotoKind(photo.kind);

      return {
        id: photo.id,
        kind,
        kindLabel: photoKindLabel(kind),
        clientVisible: photo.clientVisible,
        sizeBytes: photo.sizeBytes,
        sectionId: photo.sectionId,
        itemId: photo.itemId,
        createdAtLabel: formatRuDate(photo.createdAt),
        previewUrl: "/photos/" + photo.id,
      };
    }),
    revisions: (revisionEntries ?? []).map(
      ({ revision, snapshot, authorName }) => ({
        id: revision.id,
        number: revision.number,
        note: revision.label,
        kind:
          revision.kind === "send"
            ? ("send" as const)
            : revision.kind === "restore"
              ? ("restore" as const)
              : revision.kind === "approval"
                ? ("approval" as const)
                : ("manual" as const),
        authorName,
        createdAtLabel: formatRuDate(revision.createdAt),
        totalLabel: formatRub(snapshot.totals.totalMinor),
      }),
    ),
    // Only active positions reach the browser, so an archived one cannot be
    // inserted even by a hand-written POST.
    priceItems: priceList.map((item) => ({
      id: item.id,
      name: item.name,
      unit: item.unit,
      kind: isPriceItemKind(item.kind) ? item.kind : "work",
      kindLabel: priceItemKindLabel(
        item.kind === "material" ? "material" : "work",
      ),
      category: item.category,
      priceLabel: formatRub(item.priceMinor),
      favorite: item.favorite,
    })),
    packages: packageList.map((entry) => ({
      id: entry.id,
      name: entry.name,
      description: entry.description,
      category: entry.category,
      lines: entry.items.map((line) => ({
        id: line.id,
        name: line.name,
        unit: line.unit,
        quantityLabel: formatQuantityMilli(line.quantityMilli),
        priceLabel: formatRub(line.unitPriceMinor),
        kindLabel: estimateItemKindLabel(
          line.kind === "material" || line.kind === "free" ? line.kind : "work",
        ),
        archived: line.archived,
      })),
    })),
    // The datalists read plain rows: the count is an internal detail of the
    // selection and never reaches the page.
    itemSuggestions: history.map(({ name, unit, unitPriceMinor }) => ({
      name,
      unit,
      unitPriceMinor,
    })),
    unitOptions: collectUnitOptions(history, COMMON_UNITS),
    share: {
      active: share?.active ?? false,
      createdAt: share?.createdAt ?? null,
      expiresAtLabel: share?.expiresAt ? formatRuDate(share.expiresAt) : null,
      // A signed link is reproducible, so the editor can show it again after
      // a reload; a legacy hash-only row still has no URL to show.
      url: share?.token ? appLink("/s/" + share.token) : null,
      views: {
        count: shareViews?.count ?? 0,
        firstViewedAtLabel: shareViews?.firstViewedAt
          ? dateTimeLabel(shareViews.firstViewedAt)
          : null,
        lastViewedAtLabel: shareViews?.lastViewedAt
          ? dateTimeLabel(shareViews.lastViewedAt)
          : null,
      },
    },
    termsProfile: termsProfileHint(profile),
    estimate: {
      ...estimate,
      costMinor: canViewMoney ? estimate.costMinor : 0,
      marginMinor: canViewMoney ? estimate.marginMinor : 0,
      /**
       * Changes only when a version is restored. The editor body is keyed by
       * it so the uncontrolled inputs remount with the snapshot values; an
       * ordinary autosave keeps the same key and the focus.
       */
      restoreKey:
        revisionEntries?.find((entry) => entry.revision.kind === "restore")
          ?.revision.id ?? "live",
      documentDateInput: formatDateInput(estimate.documentDate),
      validUntilInput: formatDateInput(estimate.validUntil),
      subtotalLabel: formatRub(estimate.subtotalMinor),
      costLabel: canViewMoney ? formatRub(estimate.costMinor) : formatRub(0),
      marginLabel: canViewMoney
        ? formatRub(estimate.marginMinor)
        : formatRub(0),
      adjustmentLabel:
        estimate.adjustment.kind === "none"
          ? null
          : `${estimate.adjustment.kind === "discount" ? "Скидка" : "Наценка"} ${formatPercentBp(estimate.adjustment.basisPoints)}%`,
      adjustmentTotalLabel: formatRub(estimate.adjustmentMinor),
      totalLabel: formatRub(estimate.totalMinor),
      sections: estimate.sections.map((section) => ({
        ...section,
        totalLabel: formatRub(section.totalMinor),
        items: section.items.map((item) => ({
          ...item,
          costPriceMinor: canViewMoney ? item.costPriceMinor : 0,
          kindLabel: estimateItemKindLabel(item.kind),
          kind: readEstimateItemKind(item.kind),
          quantityInput: formatQuantityMilli(item.quantityMilli),
          unitPriceInput: formatRublesInput(item.unitPriceMinor),
          costInput: canViewMoney ? formatRublesInput(item.costPriceMinor) : "",
          costLabel: canViewMoney ? formatRub(item.costMinor) : formatRub(0),
          normInput: formatQuantityMilli(item.normQuantityMilli),
          wasteInput: formatPercentBp(item.wasteBasisPoints),
          attached: item.kind === "material" && item.parentItemId !== null,
          variantGroup: readVariantGroup(item.variantGroup),
          variantGroupLabel: variantGroupLabel(item.variantGroup),
          totalLabel: formatRub(item.totalMinor),
        })),
      })),
    },
    money: {
      todayInput: formatDateInput(new Date()),
      milestones: visibleMoney.milestones.map((milestone) => {
        const allocation = visibleMoney.allocations.find(
          (entry) => entry.id === milestone.id,
        );
        const derivedStatus = allocation?.status ?? "expected";

        return {
          id: milestone.id,
          kind: milestone.kind,
          kindLabel: milestoneKindLabel(milestone.kind),
          amountInput: formatRublesInput(milestone.amountMinor),
          amountLabel: formatRub(milestone.amountMinor),
          dueDateInput: formatDateInput(milestone.dueDate),
          dueDateLabel: formatRuDate(milestone.dueDate),
          status: milestone.status,
          derivedStatus,
          statusLabel: milestoneDerivedStatusLabel(derivedStatus),
          allocatedLabel: formatRub(allocation?.allocatedMinor ?? 0),
          remainingLabel: formatRub(
            allocation?.remainingMinor ?? milestone.amountMinor,
          ),
        };
      }),
      payments: visibleMoney.payments.map((payment) => {
        const refundedMinor = Math.max(0, payment.refundedMinor);
        const refundableMinor = Math.max(
          0,
          payment.amountMinor - refundedMinor,
        );

        return {
          id: payment.id,
          amountInput: formatRublesInput(payment.amountMinor),
          amountLabel: formatRub(payment.amountMinor),
          paidAtInput: formatDateInput(payment.paidAt),
          paidAtLabel: formatRuDate(payment.paidAt),
          method: payment.method,
          methodLabel: paymentMethodLabel(payment.method),
          status: payment.status,
          statusLabel: paymentStatusLabel(payment.status),
          comment: payment.comment,
          refundedLabel: refundedMinor > 0 ? formatRub(refundedMinor) : null,
          refundableInput: formatRublesInput(refundableMinor),
          canRefund:
            payment.method === "online" &&
            payment.status === "succeeded" &&
            payment.providerPaymentId !== null &&
            refundableMinor > 0,
        };
      }),
      refunds: (canViewMoney ? refundRows : []).map((row) => ({
        id: row.id,
        amountLabel: formatRub(row.amountMinor),
        statusLabel:
          row.status === "succeeded"
            ? "Возврат выполнен"
            : row.status === "pending"
              ? "Возврат в ожидании"
              : row.status === "failed"
                ? "Возврат не выполнен"
                : "Возврат отменён",
        createdAtLabel: formatRuDate(row.createdAt),
      })),
      summary: {
        receivedLabel: formatRub(visibleMoney.summary.receivedMinor),
        expectedLabel: formatRub(visibleMoney.summary.expectedMinor),
        overdueLabel: formatRub(visibleMoney.summary.overdueMinor),
        debtLabel: formatRub(visibleMoney.summary.remainingDebtMinor),
        scheduledLabel: formatRub(visibleMoney.summary.scheduledMinor),
        totalLabel: formatRub(visibleMoney.summary.totalMinor),
        allocatedLabel: formatRub(visibleMoney.summary.allocatedMinor),
        overpaymentLabel:
          visibleMoney.summary.overpaymentMinor > 0
            ? formatRub(visibleMoney.summary.overpaymentMinor)
            : null,
        discrepancyLabel:
          visibleMoney.summary.discrepancyMinor === 0
            ? null
            : formatRub(Math.abs(visibleMoney.summary.discrepancyMinor)),
        discrepancyKind:
          visibleMoney.summary.discrepancyMinor > 0
            ? ("over" as const)
            : ("under" as const),
      },
    },
    materialFacts: {
      todayInput: formatDateInput(new Date()),
      hasFacts: materialActualRows.length > 0,
      /** Cost minus plan; the optimistic total adds it to the plan cost. */
      varianceMinor: visibleMaterialMargin.varianceMinor,
      summary: {
        clientTotalLabel: formatRub(visibleMaterialMargin.clientTotalMinor),
        planCostLabel: formatRub(visibleMaterialMargin.planCostMinor),
        materialPlanLabel: formatRub(visibleMaterialMargin.materialPlanMinor),
        factCostLabel: formatRub(visibleMaterialMargin.factCostMinor),
        costLabel: formatRub(visibleMaterialMargin.costMinor),
        marginLabel: formatRub(visibleMaterialMargin.marginMinor),
        marginAbsLabel: formatRub(Math.abs(visibleMaterialMargin.marginMinor)),
        negative: visibleMaterialMargin.marginMinor < 0,
        factOverPlan:
          visibleMaterialMargin.factCostMinor >
          visibleMaterialMargin.materialPlanMinor,
        factVsPlanLabel: formatRub(
          Math.abs(
            visibleMaterialMargin.factCostMinor -
              visibleMaterialMargin.materialPlanMinor,
          ),
        ),
      },
      formLines: (canViewMoney ? materialLines : []).map((item) => ({
        id: item.id,
        name: item.name,
        unit: item.unit,
        variantGroupLabel: variantGroupLabel(item.variantGroup),
        includedInVariant: item.includedInVariant,
      })),
      lines: visibleMaterialMargin.lines.map((line) => {
        const item = materialLineById.get(line.itemId);

        return {
          id: line.itemId,
          name: item?.name ?? "Материал",
          unit: item?.unit ?? "",
          variantGroupLabel: variantGroupLabel(item?.variantGroup ?? null),
          includedInVariant: line.includedInVariant,
          plannedLabel: formatRub(line.plannedCostMinor),
          actualLabel: line.actualMinor > 0 ? formatRub(line.actualMinor) : "—",
          actualMinor: line.actualMinor,
          varianceLabel:
            line.actualMinor > 0
              ? formatRub(Math.abs(line.varianceMinor))
              : null,
          factOverPlan: line.actualMinor > line.plannedCostMinor,
          factUnderPlan: line.actualMinor < line.plannedCostMinor,
        };
      }),
      rows: (canViewMoney ? materialActualRows : []).map((row) => ({
        id: row.id,
        amountInput: formatRublesInput(row.amountMinor),
        amountLabel: formatRub(row.amountMinor),
        spentAtInput: formatDateInput(row.spentAt),
        spentAtLabel: formatRuDate(row.spentAt),
        supplier: row.supplier,
        comment: row.comment,
        itemLabel:
          row.itemId === null
            ? "По смете"
            : (materialLineById.get(row.itemId)?.name ?? "Материал"),
        includedInVariant:
          row.itemId === null
            ? true
            : (materialLineById.get(row.itemId)?.includedInVariant ?? false),
      })),
    },
    invoices: (canViewMoney ? invoiceRows : []).map((row) => {
      const snapshot = parseInvoiceSnapshot(row.snapshot);

      return {
        id: row.id,
        number: row.number,
        documentDateLabel: formatRuDate(row.documentDate),
        amountLabel: formatRub(row.amountMinor),
        purpose: row.purpose,
        status: row.status,
        statusLabel: invoiceStatusLabel(row.status),
        revisionNumber: snapshot?.basis.revisionNumber ?? null,
        pdfHref: "/estimates/" + params.id + "/invoices/" + row.id + "/pdf",
        canCancel: row.status === "issued",
      };
    }),
    invoiceDefaults: {
      todayInput: formatDateInput(new Date()),
      defaultPurpose: buildDefaultInvoicePurpose(estimate),
    },
    actBasis: {
      revisionNumber: actBasis.revisionNumber,
      periodStartInput: formatDateInput(
        new Date(
          Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1),
        ),
      ),
      periodEndInput: formatDateInput(new Date()),
      progress: {
        percentBasisPoints: actBasis.progress.percentBasisPoints,
        percentLabel:
          formatPercentBp(actBasis.progress.percentBasisPoints) + "%",
        closedLabel: formatRub(
          canViewMoney ? actBasis.progress.closedTotalMinor : 0,
        ),
        totalLabel: formatRub(
          canViewMoney ? actBasis.progress.documentTotalMinor : 0,
        ),
        complete: actBasis.progress.complete,
        actCount: actBasis.progress.actCount,
      },
      lines: actBasis.lines.map((line) => ({
        lineId: line.lineId,
        name: line.name,
        unit: line.unit,
        plannedQuantityMilli: line.plannedQuantityMilli,
        closedQuantityMilli: line.closedQuantityMilli,
        remainingQuantityMilli: line.remainingQuantityMilli,
        percentBasisPoints: line.percentBasisPoints,
      })),
      acts: (canViewMoney ? actBasis.acts : []).map((row) => {
        const snapshot = parseActSnapshot(row.snapshot);

        return {
          id: row.id,
          number: row.number,
          periodLabel: actPeriodLabel(row.periodStart, row.periodEnd),
          amountLabel: formatRub(row.amountMinor),
          percentLabel: formatPercentBp(row.percentBasisPoints) + "%",
          pdfHref: "/estimates/" + params.id + "/acts/" + row.id + "/pdf",
          revisionNumber: snapshot?.basis.revisionNumber ?? row.revisionNumber,
        };
      }),
    },
    schedule: {
      todayInput: formatDateInput(new Date()),
      summary: {
        total: schedule.summary.total,
        done: schedule.summary.done,
        overdue: schedule.summary.overdue,
        blocked: schedule.summary.blocked,
        nextDueLabel: schedule.summary.nextDueDate
          ? formatRuDate(schedule.summary.nextDueDate)
          : null,
      },
      sections: estimate.sections.map((section) => ({
        id: section.id,
        title: section.title,
      })),
      acts: actBasis.acts.map((row) => ({
        id: row.id,
        number: row.number,
      })),
      tasks: schedule.tasks.map(({ task, dependencyIds, phase }) => {
        const liveTitle = task.sectionId
          ? sectionTitleById.get(task.sectionId)
          : undefined;

        return {
          id: task.id,
          kind: task.kind,
          kindLabel: scheduleTaskKindLabel(task.kind),
          title: task.title,
          description: task.description,
          startDateInput: formatDateInput(task.startDate),
          startLabel: formatRuDate(task.startDate),
          dueDateInput: formatDateInput(task.dueDate),
          dueLabel: formatRuDate(task.dueDate),
          status: task.status,
          phase,
          phaseLabel: schedulePhaseLabel(phase),
          clientVisible: task.clientVisible,
          reminderDaysBefore: task.reminderDaysBefore,
          reminderLabel:
            task.reminderDaysBefore === null
              ? null
              : reminderOffsetLabel(task.reminderDaysBefore),
          sectionId: task.sectionId,
          sectionTitle: liveTitle ?? task.sectionTitle,
          sectionMissing:
            task.sectionId === null
              ? task.sectionTitle.length > 0
              : liveTitle === undefined,
          dependencyIds,
          dependencyTitles: dependencyIds
            .map((id) => scheduleTaskById.get(id)?.title ?? "")
            .filter((title) => title.length > 0),
          completedAtLabel: task.completedAt
            ? formatRuDate(task.completedAt)
            : null,
          completedActId: task.completedActId,
          completedActLabel: task.completedActId
            ? (actNumberById.get(task.completedActId) ?? null)
            : null,
        };
      }),
    },
  };
}

const intentSchema = z.enum([
  "delete",
  "start-work",
  "complete-work",
  "reopen-work",
  "save-meta",
  "save-terms",
  "set-adjustment",
  "set-variant",
  "add-section",
  "rename-section",
  "delete-section",
  "move-section",
  "add-item",
  "save-item",
  "delete-item",
  "move-item",
  "duplicate-item",
  "insert-price-item",
  "create-package-from-section",
  "create-package-from-items",
  "insert-price-package",
  "attach-material",
  "reply-portal-message",
  "duplicate-estimate",
  "create-client",
  "create-object",
  "create-share-link",
  "revoke-share-link",
  "save-revision",
  "compare-revisions",
  "restore-revision",
  "upload-photo",
  "delete-photo",
  "set-photo-visibility",
  "add-milestone",
  "save-milestone",
  "delete-milestone",
  "add-payment",
  "refund-payment",
  "add-material-fact",
  "delete-material-fact",
  "delete-payment",
  "issue-invoice",
  "cancel-invoice",
  "issue-act",
  "create-contract",
  "terminate-contract",
  "add-schedule-task",
  "save-schedule-task",
  "delete-schedule-task",
  "complete-schedule-task",
  "reopen-schedule-task",
]);

/** Intents that touch cost, margin, payments, invoices or acts. */
const MONEY_INTENTS = new Set<string>([
  "add-milestone",
  "save-milestone",
  "delete-milestone",
  "add-payment",
  "refund-payment",
  "delete-payment",
  "add-material-fact",
  "delete-material-fact",
  "issue-invoice",
  "cancel-invoice",
  "issue-act",
  "create-contract",
  "terminate-contract",
]);

/**
 * Once a customer has approved a version, its lines and prices are the
 * document they agreed to. Content writes are refused until the owner
 * duplicates the estimate as a new draft; payments, acts, photos and
 * documents stay available because they describe the same approved work.
 */
const LOCKED_EDITING_STATUSES = new Set<EstimateStatus>([
  "approved",
  "in_progress",
  "completed",
]);

const LOCKED_EDITING_INTENTS = new Set<string>([
  "save-meta",
  "save-terms",
  "set-adjustment",
  "set-variant",
  "add-section",
  "rename-section",
  "delete-section",
  "move-section",
  "add-item",
  "save-item",
  "delete-item",
  "move-item",
  "duplicate-item",
  "insert-price-item",
  "create-package-from-section",
  "create-package-from-items",
  "insert-price-package",
  "attach-material",
  "create-client",
  "create-object",
  "restore-revision",
]);

/**
 * Writes that belong to a capability. Sharing, messages, meta, terms,
 * adjustments, sections, items and revisions are deliberately absent: those
 * stay available on every plan, and already-issued documents stay readable.
 */
const FEATURE_INTENTS: Partial<Record<string, GatedFeature>> = {
  "set-variant": "variants",
  "attach-material": "materials",
  "add-material-fact": "materials",
  "delete-material-fact": "materials",
  "add-milestone": "payments",
  "save-milestone": "payments",
  "delete-milestone": "payments",
  "add-payment": "payments",
  "refund-payment": "payments",
  "delete-payment": "payments",
  "issue-invoice": "payments",
  "cancel-invoice": "payments",
  "issue-act": "act",
  "create-contract": "approval",
  "terminate-contract": "approval",
  "upload-photo": "photos",
  "delete-photo": "photos",
  "set-photo-visibility": "photos",
};

export async function action({ request, params, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const canViewMoney = workspaceFor(context, user.id).permissions.money;

  // A multipart photo body is refused from its declared size before it is
  // buffered. A request without Content-Length is still checked per file.
  if (exceedsPhotoRequestLimit(request)) {
    return data({ error: "Фото не больше 8 МБ." }, { status: 413 });
  }

  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return badRequest("Неизвестное действие.");
  }

  // A role without the money capability cannot reach these forms, and a
  // handmade POST is refused as not found rather than as a forbidden action.
  if (!canViewMoney && MONEY_INTENTS.has(intent.data)) {
    notFound();
  }

  // A capability gate is a separate question from a role: a paid owner whose
  // role may see money still gets a 402 for a feature the plan does not grant.
  const gatedFeature = FEATURE_INTENTS[intent.data];

  if (gatedFeature) {
    const gate = await gateFeature(user.id, gatedFeature);

    if (gate.kind === "not_entitled") return featureRequired(gatedFeature);
  }

  if (LOCKED_EDITING_INTENTS.has(intent.data)) {
    const status = await getEstimateStatusForUser(user.id, params.id);

    if (status === null) notFound();

    if (LOCKED_EDITING_STATUSES.has(status)) {
      // 409 stays the contract for a refused write. The body's "locked" flag
      // lets the offline layer tell this apart from a stale draft conflict.
      return data(
        {
          error:
            "Смета уже согласована. Изменения заблокированы — дублируйте смету, чтобы отправить новую версию.",
          locked: true,
        },
        { status: 409 },
      );
    }
  }

  // Inserting a catalogue position is an ordinary editor write unless it
  // brings materials (a material itself, or a work with configured materials).
  // The lookup is skipped entirely for a plan that already owns the features.
  if (intent.data === "insert-price-item") {
    const gate = await gateFeature(user.id, "materials");

    if (gate.kind === "not_entitled") {
      const priceItemId = requiredId(formData, "priceItemId");
      const bringsMaterials =
        formData.get("kind") === "material" ||
        (priceItemId !== null &&
          (await priceItemBringsMaterials(user.id, priceItemId)));

      if (bringsMaterials) return featureRequired("materials");
    }
  }

  // Only an offline sync sets this. It carries the revision the draft was
  // compared against, so a value that changed elsewhere is reported instead of
  // being overwritten. A normal autosave or no-JS POST has no guard fields.
  const guarded = formData.get("draftGuard") === "1";

  switch (intent.data) {
    case "delete": {
      if (!(await deleteEstimate(user.id, params.id))) notFound();

      throw redirect("/estimates");
    }

    case "save-meta": {
      if (
        guarded &&
        !(await metaBaseIsCurrent(
          user.id,
          params.id,
          formData.get("baseUpdatedAt"),
        ))
      ) {
        return draftConflict();
      }

      const parsed = parseEstimateMeta(formData);

      if (!parsed.ok) return badRequest(parsed.error);
      if (!(await updateEstimateMeta(user.id, params.id, parsed.value))) {
        notFound();
      }

      return ok("Реквизиты сохранены.");
    }

    case "save-terms": {
      const parsed = parseDocumentTerms(formData);

      if (!parsed.ok) return badRequest(parsed.error);
      if (!(await updateEstimateTerms(user.id, params.id, parsed.value))) {
        notFound();
      }

      return ok("Условия сохранены.");
    }

    case "set-adjustment": {
      if (
        guarded &&
        !(await metaBaseIsCurrent(
          user.id,
          params.id,
          formData.get("baseUpdatedAt"),
        ))
      ) {
        return draftConflict();
      }

      const parsed = parseAdjustmentInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);
      if (!(await setEstimateAdjustment(user.id, params.id, parsed.value))) {
        notFound();
      }

      return ok("Скидка сохранена.");
    }

    case "set-variant": {
      const variant = formData.get("variant");

      if (!isBudgetVariant(variant)) {
        return badRequest("Выберите вариант бюджета.");
      }

      const outcome = await setEstimateVariant(user.id, params.id, variant);

      if (!outcome.ok) {
        if (outcome.reason === "not_found") notFound();

        return data(
          {
            error:
              "Вариант зафиксирован согласованием. Чтобы предложить другой вариант, сохраните новую версию и отправьте её заказчику.",
          },
          { status: 409 },
        );
      }

      return ok("Вариант «" + budgetVariantLabel(variant) + "» выбран.");
    }

    case "add-section": {
      const rawTitle = formData.get("title");
      let title = "Новый раздел";

      if (typeof rawTitle === "string" && rawTitle.trim().length > 0) {
        const parsed = parseSectionTitle(formData);

        if (!parsed.ok) return badRequest(parsed.error);
        title = parsed.value;
      }

      if (!(await addSection(user.id, params.id, title))) notFound();

      return ok("Раздел добавлен.");
    }

    case "rename-section": {
      const parsed = parseSectionTitle(formData);
      const sectionId = requiredId(formData, "sectionId");

      if (!parsed.ok) return badRequest(parsed.error);
      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!(await renameSection(user.id, params.id, sectionId, parsed.value))) {
        notFound();
      }

      return ok("Название раздела сохранено.");
    }

    case "delete-section": {
      const sectionId = requiredId(formData, "sectionId");

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!(await deleteSection(user.id, params.id, sectionId))) notFound();

      return ok("Раздел удалён.");
    }

    case "move-section": {
      const sectionId = requiredId(formData, "sectionId");
      const direction = parseReorderDirection(formData.get("direction"));

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!direction) return badRequest("Неизвестное направление.");
      if (!(await moveSection(user.id, params.id, sectionId, direction))) {
        notFound();
      }

      return ok("Раздел перемещён.");
    }

    case "add-item": {
      const sectionId = requiredId(formData, "sectionId");

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!(await addItem(user.id, params.id, sectionId))) notFound();

      return ok("Позиция добавлена.");
    }

    case "save-item": {
      // Keep the stored purchase cost when the role may not see it: the form
      // has no cost field, and an omitted field means "leave it untouched".
      if (!canViewMoney) formData.delete("cost");

      // Autosave stays a plain save: a plan that lacks a capability drops the
      // field instead of failing the whole line. The read happens only when a
      // gated field is actually present, so an average keystroke does not log
      // an entitlement check.
      if (formData.has("cost") || formData.has("variantGroup")) {
        const entitlements = await getEntitlements(user.id);

        if (formData.has("cost") && !entitlements.features.materials) {
          formData.delete("cost");
        }

        if (formData.has("variantGroup") && !entitlements.features.variants) {
          formData.delete("variantGroup");
        }
      }

      const parsed = parseItemInput(formData);
      const sectionId = requiredId(formData, "sectionId");
      const itemId = requiredId(formData, "itemId");

      if (!parsed.ok) return badRequest(parsed.error);
      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!itemId) return badRequest("Не выбрана позиция.");
      if (
        guarded &&
        !(await itemBaseIsCurrent(
          user.id,
          params.id,
          sectionId,
          itemId,
          formData.get("baseItem"),
        ))
      ) {
        return draftConflict();
      }
      if (
        !(await saveItem(user.id, params.id, sectionId, itemId, parsed.value))
      ) {
        notFound();
      }

      return ok("Позиция сохранена.");
    }

    case "delete-item": {
      const sectionId = requiredId(formData, "sectionId");
      const itemId = requiredId(formData, "itemId");

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!itemId) return badRequest("Не выбрана позиция.");
      if (!(await deleteItem(user.id, params.id, sectionId, itemId))) {
        notFound();
      }

      return ok("Позиция удалена.");
    }

    case "move-item": {
      const sectionId = requiredId(formData, "sectionId");
      const itemId = requiredId(formData, "itemId");
      const direction = parseReorderDirection(formData.get("direction"));

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!itemId) return badRequest("Не выбрана позиция.");
      if (!direction) return badRequest("Неизвестное направление.");
      if (!(await moveItem(user.id, params.id, sectionId, itemId, direction))) {
        notFound();
      }

      return ok("Позиция перемещена.");
    }

    case "duplicate-item": {
      const sectionId = requiredId(formData, "sectionId");
      const itemId = requiredId(formData, "itemId");

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!itemId) return badRequest("Не выбрана позиция.");
      if (!(await duplicateItem(user.id, params.id, sectionId, itemId))) {
        notFound();
      }

      return ok("Позиция продублирована.");
    }

    case "insert-price-item": {
      const sectionId = requiredId(formData, "sectionId");
      const priceItemId = requiredId(formData, "priceItemId");

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!priceItemId) return badRequest("Не выбрана позиция прайса.");
      if (
        !(await insertPriceItemLine(user.id, params.id, sectionId, priceItemId))
      ) {
        notFound();
      }

      return ok("Позиция добавлена из прайса.");
    }

    case "create-package-from-section": {
      const sectionId = requiredId(formData, "sectionId");
      const rawName = formData.get("name");
      const name = typeof rawName === "string" ? rawName.trim() : "";

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (name.length > PACKAGE_NAME_MAX) {
        return badRequest(
          `Название пакета не длиннее ${PACKAGE_NAME_MAX} символов.`,
        );
      }

      // An empty name falls back to the section title inside the domain
      // module, so the form does not need to guess which section is selected.
      const packageId = await createPricePackageFromSection(
        user.id,
        params.id,
        sectionId,
        name,
      );

      if (!packageId) notFound();

      return ok("Раздел сохранён как пакет.");
    }

    case "create-package-from-items": {
      const parsed = parsePricePackageMeta(formData);
      const itemIds = formData
        .getAll("itemIds")
        .filter((value): value is string => typeof value === "string");

      if (!parsed.ok) return badRequest(parsed.error);
      if (itemIds.length === 0)
        return badRequest("Выберите хотя бы одну строку.");

      const packageId = await createPricePackageFromItems(
        user.id,
        params.id,
        itemIds,
        parsed.value.name,
      );

      if (!packageId) notFound();

      return ok("Выбранные строки сохранены как пакет.");
    }

    case "insert-price-package": {
      const packageId = requiredId(formData, "packageId");
      const sectionId = requiredId(formData, "sectionId");
      const rawTitle = formData.get("newSectionTitle");
      const newSectionTitle =
        typeof rawTitle === "string" ? rawTitle.trim() : "";

      if (!packageId) return badRequest("Не выбран пакет.");

      const inserted = await insertPricePackage(
        user.id,
        params.id,
        packageId,
        sectionId
          ? { sectionId }
          : {
              newSectionTitle:
                newSectionTitle.length > 0 ? newSectionTitle : "Пакет работ",
            },
      );

      if (!inserted) notFound();
      if (!inserted.ok) return badRequest("В пакете нет строк.");

      return ok("Пакет вставлен в смету.");
    }

    case "attach-material": {
      const sectionId = requiredId(formData, "sectionId");
      const itemId = requiredId(formData, "itemId");
      const materialPriceItemId = requiredId(formData, "materialPriceItemId");
      const parsed = parseMaterialAttachment(formData);

      if (!sectionId) return badRequest("Не выбран раздел.");
      if (!itemId) return badRequest("Не выбрана позиция.");
      if (!parsed.ok) return badRequest(parsed.error);
      if (!materialPriceItemId) return badRequest("Выберите материал.");

      const attached = await attachMaterialToItem(
        user.id,
        params.id,
        sectionId,
        itemId,
        materialPriceItemId,
        parsed.value,
      );

      if (!attached.ok) {
        if (attached.reason === "missing") notFound();

        return badRequest(
          "Слишком большое количество материала. Уменьшите норму.",
        );
      }

      return ok("Материал добавлен.");
    }

    case "start-work": {
      const moved = await moveEstimateStatus(user.id, params.id, "start");

      if (!moved.applied) {
        return moved.reason === "not_found"
          ? notFound()
          : data(
              { error: "Смету нельзя перевести в работу из текущего статуса." },
              { status: 409 },
            );
      }

      return ok("Смета переведена в работу.");
    }

    case "complete-work": {
      const moved = await moveEstimateStatus(user.id, params.id, "complete");

      if (!moved.applied) {
        return moved.reason === "not_found"
          ? notFound()
          : data(
              { error: "Смету нельзя завершить из текущего статуса." },
              { status: 409 },
            );
      }

      return ok("Смета завершена.");
    }

    case "reopen-work": {
      const moved = await moveEstimateStatus(user.id, params.id, "reopen");

      if (!moved.applied) {
        return moved.reason === "not_found"
          ? notFound()
          : data(
              { error: "Смету нельзя вернуть в работу из текущего статуса." },
              { status: 409 },
            );
      }

      return ok(
        "Смета возвращена в работу — можно править и отправлять заново.",
      );
    }

    case "duplicate-estimate": {
      let copyId: string | null;

      try {
        copyId = await duplicateEstimate(user.id, params.id);
      } catch (error) {
        if (error instanceof EstimateLimitError) {
          return data(
            {
              error: "На бесплатном тарифе можно создать до трёх смет.",
              paywallLimit: error.access.limit ?? 0,
              paywallUsed: error.access.used,
            },
            { status: 402 },
          );
        }

        throw error;
      }

      if (!copyId) notFound();

      throw redirect("/estimates/" + copyId);
    }

    case "create-client": {
      const parsed = parseClientInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const created = await createClientForEstimate(
        user.id,
        params.id,
        parsed.value,
      );

      if (!created.ok) notFound();

      return data({
        ok: "Клиент создан и выбран в смете.",
        warning: created.duplicate
          ? "Клиент с таким именем уже есть. Создана отдельная карточка — дубликаты не объединяются автоматически."
          : null,
      });
    }

    case "create-object": {
      const parsed = parseObjectInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const created = await createObjectForEstimate(
        user.id,
        params.id,
        parsed.value,
      );

      if (!created.ok) notFound();

      return ok("Объект создан и выбран в смете.");
    }

    case "create-share-link": {
      const expiry = parseShareLinkExpiry(formData.get("expiry"));

      if (!expiry.ok) return badRequest(expiry.error);

      const issued = await issueShareLink(user.id, params.id, {
        expiresAt: resolveShareLinkExpiry(expiry.days),
      });

      if (!issued) notFound();

      // Sharing is sending: the public page needs the sent phase before its
      // first open can move the estimate to viewed and approval can apply.
      // A rejected estimate goes back to draft first, otherwise the new link
      // would still show "Смета отклонена" and the customer could not accept.
      await moveEstimateStatus(user.id, params.id, "reopen");
      await moveEstimateStatus(user.id, params.id, "send");

      // The full URL is returned once: only the token hash is stored, so the
      // editor cannot reconstruct it after this response.
      return data({
        ok: "Ссылка создана.",
        shareUrl: appLink("/s/" + issued.token),
      });
    }

    case "revoke-share-link": {
      if (!(await revokeShareLink(user.id, params.id))) notFound();

      return ok("Ссылка отозвана.");
    }

    case "reply-portal-message": {
      const reply = parseOwnerPortalReply(formData);

      if (!reply.ok) return badRequest(reply.error);

      const saved = await replyToPortalMessage(user.id, params.id, reply.value);

      if (!saved.ok) notFound();

      return ok(
        saved.created ? "Ответ отправлен." : "Этот ответ уже сохранён.",
      );
    }

    case "save-revision": {
      const rawLabel = formData.get("label");
      const label = typeof rawLabel === "string" ? rawLabel.trim() : "";

      if (label.length > REVISION_LABEL_MAX) {
        return badRequest(
          `Название версии не длиннее ${REVISION_LABEL_MAX} символов.`,
        );
      }

      if (!(await createEstimateRevision(user.id, params.id, { label }))) {
        notFound();
      }

      return ok("Версия сохранена.");
    }

    case "compare-revisions": {
      const fromRevisionId = requiredId(formData, "fromRevisionId");
      const toRevisionId = requiredId(formData, "toRevisionId");

      if (!fromRevisionId || !toRevisionId) {
        return badRequest("Выберите две версии.");
      }

      if (fromRevisionId === toRevisionId) {
        return badRequest("Выберите две разные версии.");
      }

      const comparison = await compareEstimateRevisions(
        user.id,
        params.id,
        fromRevisionId,
        toRevisionId,
      );

      if (!comparison) notFound();

      return data({ ok: "Сравнение готово.", comparison });
    }

    case "restore-revision": {
      const revisionId = requiredId(formData, "revisionId");

      if (!revisionId) return badRequest("Выберите версию.");

      const restored = await restoreEstimateRevision(
        user.id,
        params.id,
        revisionId,
      );

      if (!restored) notFound();

      return ok(
        `Версия восстановлена. Сохранена новая версия №${restored.revision.number}.`,
      );
    }

    case "upload-photo": {
      const file = readUploadedFile(formData.get("file"));
      const kind = readPhotoKind(formData.get("kind"));
      const target = parsePhotoTarget(formData.get("target"));

      if (!file) return badRequest("Выберите файл фотографии.");
      if (!kind) return badRequest("Неизвестный тип фото.");
      if (!target.ok) return badRequest(target.error);
      if (file.size === 0) return badRequest("Выберите файл фотографии.");
      if (file.size > PHOTO_MAX_BYTES) {
        return data({ error: "Фото не больше 8 МБ." }, { status: 413 });
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await uploadPhoto(user.id, params.id, {
        declaredMime: file.type,
        bytes,
        kind,
        clientVisible: formData.get("clientVisible") === "1",
        sectionId: target.sectionId,
        itemId: target.itemId,
      });

      if (!result.ok) {
        if (result.status === 404) notFound();

        return data({ error: result.error }, { status: result.status });
      }

      return ok("Фото загружено.");
    }

    case "delete-photo": {
      const photoId = requiredId(formData, "photoId");

      if (!photoId) return badRequest("Не выбрано фото.");
      if (!(await deletePhoto(user.id, photoId))) notFound();

      return ok("Фото удалено.");
    }

    case "set-photo-visibility": {
      const photoId = requiredId(formData, "photoId");
      const visible = formData.get("visible") === "1";

      if (!photoId) return badRequest("Не выбрано фото.");
      if (!(await setPhotoVisibility(user.id, photoId, visible))) notFound();

      return ok(visible ? "Фото видно клиенту." : "Фото скрыто от клиента.");
    }

    case "add-milestone": {
      const parsed = parseMilestoneInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const added = await addMilestone(user.id, params.id, parsed.value);

      if (!added.ok) notFound();

      return ok("Этап добавлен.");
    }

    case "save-milestone": {
      const milestoneId = requiredId(formData, "milestoneId");
      const parsed = parseMilestoneInput(formData);

      if (!milestoneId) return badRequest("Не выбран этап.");
      if (!parsed.ok) return badRequest(parsed.error);

      const saved = await updateMilestone(
        user.id,
        params.id,
        milestoneId,
        parsed.value,
      );

      if (!saved.ok) notFound();

      return ok("Этап сохранён.");
    }

    case "delete-milestone": {
      const milestoneId = requiredId(formData, "milestoneId");

      if (!milestoneId) return badRequest("Не выбран этап.");
      if (!(await deleteMilestone(user.id, params.id, milestoneId))) notFound();

      return ok("Этап удалён.");
    }

    case "add-payment": {
      const parsed = parsePaymentInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const added = await addPayment(user.id, params.id, parsed.value);

      if (!added.ok) {
        if (added.reason === "not_found") notFound();

        return badRequest(
          "Платёж больше остатка (" +
            formatRub(added.remainingMinor) +
            "). Поставьте отметку «Переплата разрешена», если это намеренно.",
        );
      }

      await notifyPaymentReceived(user.id, params.id, added.id, parsed.value);

      return ok("Платёж записан.");
    }

    case "refund-payment": {
      const paymentId = requiredId(formData, "paymentId");

      if (!paymentId) return badRequest("Не указан платёж.");

      const rawAmount = String(formData.get("amount") ?? "").trim();
      let amountMinor: number | null = null;

      if (rawAmount.length > 0) {
        const parsedAmount = parseRubMinor(rawAmount);

        if (parsedAmount === null || parsedAmount <= 0) {
          return badRequest("Укажите сумму возврата больше нуля.");
        }

        amountMinor = parsedAmount;
      }

      const refund = await requestEstimatePaymentRefund({
        userId: user.id,
        estimateId: params.id,
        paymentId,
        amountMinor,
        reason: String(formData.get("reason") ?? ""),
      });

      if (!refund.ok) {
        switch (refund.reason) {
          case "not_found":
            notFound();
          case "not_refundable":
            return data(
              {
                error: "По этому платежу возврат уже оформлен или недоступен.",
              },
              { status: 409 },
            );
          case "amount":
            return badRequest(refund.error);
          case "receipt":
          case "provider":
            return data({ error: refund.error }, { status: 409 });
        }
      }

      return ok(
        refund.status === "succeeded"
          ? "Возврат выполнен."
          : "Возврат отправлен в платёжный сервис и ожидает подтверждения.",
      );
    }

    case "delete-payment": {
      const paymentId = requiredId(formData, "paymentId");

      if (!paymentId) return badRequest("Не выбран платёж.");
      const existing = await getEstimatePaymentForUser(
        user.id,
        params.id,
        paymentId,
      );

      if (!existing) notFound();
      if (existing.method === "online" || existing.providerPaymentId) {
        return badRequest("Онлайн-платёж нельзя удалить. Оформите возврат.");
      }
      if (!(await deletePayment(user.id, params.id, paymentId))) notFound();

      return ok("Платёж удалён.");
    }

    case "add-material-fact": {
      const parsed = parseMaterialActualInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const added = await addMaterialActual(user.id, params.id, parsed.value);

      if (!added.ok) {
        if (added.reason === "not_material") {
          return badRequest(
            "Факт можно записать только на материал или на смету целиком.",
          );
        }

        notFound();
      }

      return ok("Факт расхода записан.");
    }

    case "delete-material-fact": {
      const actualId = requiredId(formData, "actualId");

      if (!actualId) return badRequest("Не выбран факт расхода.");
      if (!(await deleteMaterialActual(user.id, params.id, actualId))) {
        notFound();
      }

      return ok("Факт расхода удалён.");
    }

    case "issue-invoice": {
      const parsed = parseInvoiceIssueInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const issued = await issueInvoice(user.id, params.id, parsed.value);

      // A foreign or missing revision is the same 404 as a foreign estimate.
      if (!issued.ok) notFound();

      return ok("Счёт " + issued.invoice.number + " выставлен.");
    }

    case "cancel-invoice": {
      const invoiceId = requiredId(formData, "invoiceId");

      if (!invoiceId) return badRequest("Не выбран счёт.");

      const canceled = await cancelInvoice(user.id, params.id, invoiceId);

      if (!canceled.ok) {
        if (canceled.reason === "not_found") notFound();

        return badRequest("Счёт уже отменён или оплачен.");
      }

      return ok("Счёт отменён.");
    }

    case "issue-act": {
      const parsed = parseActIssueInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const issued = await issueAct(user.id, params.id, parsed.value);

      if (!issued.ok) {
        if (issued.reason === "not_found") notFound();

        if (issued.reason === "duplicate") {
          return data(
            {
              actDuplicate: {
                number: issued.duplicate.number,
                periodLabel: actPeriodLabel(
                  issued.duplicate.periodStart,
                  issued.duplicate.periodEnd,
                ),
              },
            },
            { status: 409 },
          );
        }

        return badRequest(issued.message);
      }

      return ok("Акт " + issued.act.number + " сформирован.");
    }

    case "create-contract": {
      const created = await createContract(user.id, params.id);

      if (!created.ok) {
        if (created.reason === "not_found") notFound();

        if (created.reason === "missing_party") {
          return badRequest(
            "Заполните имя и телефон заказчика в смете и название исполнителя в профиле — без сторон договор не сформировать.",
          );
        }

        return badRequest("Не удалось сформировать договор из этой сметы.");
      }

      return ok(
        created.created
          ? "Договор " + created.contract.number + " сформирован."
          : "Договор " + created.contract.number + " уже сформирован.",
      );
    }

    case "terminate-contract": {
      const contractId = requiredId(formData, "contractId");

      if (!contractId) return badRequest("Не выбран договор.");

      const parsed = parseContractTermination(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const terminated = await terminateContract({
        userId: user.id,
        estimateId: params.id,
        contractId,
        reason: parsed.value.reason,
      });

      if (!terminated.ok) notFound();

      return ok(
        terminated.created ? "Договор расторгнут." : "Договор уже расторгнут.",
      );
    }

    case "add-schedule-task": {
      const parsed = parseScheduleTaskInput(formData);

      if (!parsed.ok) return badRequest(parsed.error);

      const added = await addScheduleTask(user.id, params.id, parsed.value);

      if (!added.ok) {
        if (added.reason === "not_found") notFound();

        return badRequest(added.message);
      }

      return ok("Этап добавлен.");
    }

    case "save-schedule-task": {
      const taskId = requiredId(formData, "taskId");
      const parsed = parseScheduleTaskInput(formData);

      if (!taskId) return badRequest("Не выбран этап.");
      if (!parsed.ok) return badRequest(parsed.error);

      const saved = await updateScheduleTask(
        user.id,
        params.id,
        taskId,
        parsed.value,
      );

      if (!saved.ok) {
        if (saved.reason === "not_found") notFound();

        return badRequest(saved.message);
      }

      return ok("Этап сохранён.");
    }

    case "delete-schedule-task": {
      const taskId = requiredId(formData, "taskId");

      if (!taskId) return badRequest("Не выбран этап.");
      if (!(await deleteScheduleTask(user.id, params.id, taskId))) notFound();

      return ok("Этап удалён.");
    }

    case "complete-schedule-task": {
      const taskId = requiredId(formData, "taskId");
      const rawActId = formData.get("actId");
      const actId =
        typeof rawActId === "string" && rawActId.trim().length > 0
          ? rawActId.trim()
          : null;

      if (!taskId) return badRequest("Не выбран этап.");

      const completed = await completeScheduleTask(
        user.id,
        params.id,
        taskId,
        actId,
      );

      if (!completed.ok) {
        if (completed.reason === "not_found") notFound();

        return badRequest(completed.message);
      }

      return ok("Этап отмечен выполненным.");
    }

    case "reopen-schedule-task": {
      const taskId = requiredId(formData, "taskId");

      if (!taskId) return badRequest("Не выбран этап.");
      if (!(await reopenScheduleTask(user.id, params.id, taskId))) notFound();

      return ok("Этап возвращён в работу.");
    }
  }
}

export default function EstimateEditor(props: Route.ComponentProps) {
  return (
    <EstimateEditorBody key={props.loaderData.estimate.restoreKey} {...props} />
  );
}

const EDITOR_TABS = [
  { key: "estimate", label: "Смета" },
  { key: "document", label: "Документ" },
  { key: "money", label: "Деньги" },
  { key: "works", label: "Работы" },
  { key: "approval", label: "Согласование" },
  { key: "access", label: "Доступ" },
] as const;

type EditorTab = (typeof EDITOR_TABS)[number]["key"];

function EstimateEditorBody({ loaderData, actionData }: Route.ComponentProps) {
  const {
    canViewMoney,
    features,
    aiGenerated,
    status,
    editingLocked,
    statusLabel,
    statusColor,
    approvals,
    contracts,
    portalMessages,
    portalMessageRequestId,
    estimate,
    itemSuggestions,
    unitOptions,
    share,
    variants,
    variantLocked,
    termsProfile,
    priceItems,
    revisions,
    photos,
    packages,
    clients,
    objects,
    money,
    materialFacts,
    invoices,
    invoiceDefaults,
    actBasis,
    schedule,
  } = loaderData;
  const paywall = estimatePaywallFrom(actionData);
  const navigation = useNavigation();
  const fetchers = useFetchers();
  const actionPath = "/estimates/" + estimate.id;
  const pdfHref = actionPath + "/pdf";
  const [tab, setTab] = useState<EditorTab>("estimate");
  const wide = useMediaQuery("(min-width: 62em)");

  // A blur save and the next click are separate requests. Reading the estimate
  // (PDF) or copying it before the save commits would use the previous row, so
  // both actions wait for every in-flight editor save to settle.
  const savingEstimate = fetchers.some((fetcher) => {
    if (fetcher.state === "idle" || !fetcher.formAction) return false;

    const path = new URL(fetcher.formAction, "http://localhost").pathname;
    const intent = fetcher.formData?.get("intent");

    return (
      path === actionPath &&
      (intent === "save-item" ||
        intent === "save-meta" ||
        intent === "save-terms" ||
        intent === "create-client" ||
        intent === "create-object" ||
        intent === "rename-section" ||
        intent === "set-adjustment" ||
        intent === "set-variant" ||
        intent === "insert-price-item" ||
        intent === "create-package-from-section" ||
        intent === "create-package-from-items" ||
        intent === "insert-price-package" ||
        intent === "attach-material" ||
        intent === "restore-revision" ||
        intent === "add-milestone" ||
        intent === "save-milestone" ||
        intent === "delete-milestone" ||
        intent === "add-payment" ||
        intent === "refund-payment" ||
        intent === "delete-payment" ||
        intent === "issue-invoice" ||
        intent === "issue-act" ||
        intent === "create-contract" ||
        intent === "terminate-contract" ||
        intent === "add-schedule-task" ||
        intent === "save-schedule-task" ||
        intent === "delete-schedule-task" ||
        intent === "complete-schedule-task" ||
        intent === "reopen-schedule-task" ||
        intent === "add-material-fact" ||
        intent === "delete-material-fact")
    );
  });
  const [drafts, setDrafts] = useState<Record<string, ItemNumberDraft>>({});
  const [adjustmentDraft, setAdjustmentDraft] = useState<{
    kind: AdjustmentKind;
    basisPoints: number;
  } | null>(null);

  const onNumbersChange = useCallback(
    (itemId: string, draft: ItemNumberDraft) => {
      setDrafts((current) => ({ ...current, [itemId]: draft }));
    },
    [],
  );

  const adjustment = adjustmentDraft ?? estimate.adjustment;
  const allItems = new Map(
    estimate.sections.flatMap((section) =>
      section.items.map((item) => [item.id, item] as const),
    ),
  );

  // The same derivation the server performs: a material follows its work's
  // current quantity, its norm and its waste. Drafts make the change visible
  // before the autosave lands; the server recomputes on write and on read.
  const quantities = new Map<string, number>();

  for (const section of estimate.sections) {
    for (const item of section.items) {
      if (item.kind === "material" && item.parentItemId) continue;

      const draft = drafts[item.id];

      quantities.set(item.id, draft?.quantityMilli ?? item.quantityMilli);
    }
  }

  for (const section of estimate.sections) {
    for (const item of section.items) {
      if (item.kind !== "material" || !item.parentItemId) continue;

      const parent = allItems.get(item.parentItemId);
      const base = parent
        ? (quantities.get(parent.id) ?? parent.quantityMilli)
        : item.quantityMilli;
      const draft = drafts[item.id];
      const norm = draft?.normQuantityMilli ?? item.normQuantityMilli;
      const waste = draft?.wasteBasisPoints ?? item.wasteBasisPoints;

      try {
        quantities.set(item.id, materialQuantityMilli(base, norm, waste));
      } catch {
        quantities.set(item.id, item.quantityMilli);
      }
    }
  }

  const helperSections = estimate.sections.map((section) => ({
    items: section.items.map((item) => {
      const draft = drafts[item.id];
      // A line from another offer stays in the editor so it can be edited, but
      // contributes nothing to this variant's optimistic total. The server
      // applies the same rule in one read; keeping the order means the line
      // labels stay aligned with the rows.
      const included = lineAppliesToVariant(
        { kind: item.kind, variantGroup: item.variantGroup },
        estimate.activeVariant,
      );

      return {
        quantityMilli: included
          ? (quantities.get(item.id) ?? item.quantityMilli)
          : 0,
        unitPriceMinor: included
          ? (draft?.unitPriceMinor ?? item.unitPriceMinor)
          : 0,
        costPriceMinor: included
          ? (draft?.costPriceMinor ?? item.costPriceMinor)
          : 0,
        clientVisible: included
          ? (draft?.clientVisible ?? item.clientVisible)
          : false,
      };
    }),
  }));

  let totals;

  try {
    totals = computeEstimateMoney(helperSections, adjustment);
  } catch {
    // A draft that overflows the safe range falls back to the server's last
    // accepted numbers instead of taking the whole page down.
    totals = computeEstimateMoney(
      estimate.sections.map((section) => ({
        items: section.items.map((item) => {
          const included = lineAppliesToVariant(
            { kind: item.kind, variantGroup: item.variantGroup },
            estimate.activeVariant,
          );

          return {
            quantityMilli: included ? item.quantityMilli : 0,
            unitPriceMinor: included ? item.unitPriceMinor : 0,
            costPriceMinor: included ? item.costPriceMinor : 0,
            clientVisible: included ? item.clientVisible : false,
          };
        }),
      })),
      estimate.adjustment,
    );
  }

  const totalLabel = formatRub(totals.totalMinor);
  const sectionTotalLabels = estimate.sections.map((_, index) =>
    formatRub(totals.sections[index]?.clientTotalMinor ?? 0),
  );
  const itemTotalLabels = estimate.sections.map((_, index) =>
    (totals.sections[index]?.lines ?? []).map((line) =>
      formatRub(line.totalMinor),
    ),
  );
  const itemQuantityInputs = estimate.sections.map((section) => {
    return section.items.map((item) =>
      formatQuantityMilli(quantities.get(item.id) ?? item.quantityMilli),
    );
  });

  // The plan follows the drafts as before; the recorded facts only move it by
  // the variance the server already knows. When the save lands, the loader
  // sends the exact plan again, so the two views converge.
  const factCostMinor = totals.costMinor + materialFacts.varianceMinor;
  const marginMinor = totals.totalMinor - factCostMinor;
  const marginNegative = marginMinor < 0;

  // The offline copy compares form strings, so it is built from the same
  // values the inputs render, not from the integer columns.
  const draftSnapshot: ServerDraftSnapshot = {
    updatedAt: new Date(estimate.updatedAt).toISOString(),
    meta: {
      title: estimate.title,
      number: estimate.number ?? "",
      documentDate: estimate.documentDateInput,
      validUntil: estimate.validUntilInput,
      clientName: estimate.clientName ?? "",
      clientPhone: estimate.clientPhone ?? "",
      objectName: estimate.objectName ?? "",
      address: estimate.address ?? "",
      note: estimate.note ?? "",
    },
    adjustment: {
      adjustmentKind: estimate.adjustment.kind,
      adjustmentPercent:
        estimate.adjustment.kind === "none"
          ? ""
          : formatPercentBp(estimate.adjustment.basisPoints),
    },
    items: Object.fromEntries(
      estimate.sections.flatMap((section) =>
        section.items.map((item) => [
          item.id,
          {
            name: item.name,
            unit: item.unit,
            quantity: item.quantityInput,
            unitPrice: item.unitPriceInput,
          },
        ]),
      ),
    ),
  };

  const duplicating =
    submissionPhase(navigation, {
      path: actionPath,
      intent: "duplicate-estimate",
    }).phase === "submitting";

  const tabs = EDITOR_TABS.filter(
    (entry) => entry.key !== "money" || canViewMoney,
  );

  return (
    <EditorOfflineDraftProvider
      estimateId={estimate.id}
      action={actionPath}
      snapshot={draftSnapshot}
    >
      <ServiceWorkerRegistration />
      <Container size="xl" py="md" className="estimate-editor-shell">
        <Box
          style={{
            display: "grid",
            gridTemplateColumns: wide
              ? "260px minmax(0, 1fr)"
              : "minmax(0, 1fr)",
            gap: 24,
            alignItems: "start",
          }}
        >
          <Box style={wide ? { position: "sticky", top: 16 } : undefined}>
            <Paper withBorder p="sm" radius="md">
              <Stack gap="sm">
                <Stack gap={4}>
                  <Title
                    order={1}
                    size="h5"
                    style={{ overflowWrap: "anywhere" }}
                  >
                    {estimate.title}
                  </Title>
                  <Group gap={6} wrap="wrap">
                    <Badge
                      color={statusColor}
                      variant="light"
                      data-testid="estimate-status"
                    >
                      {statusLabel}
                    </Badge>
                    {aiGenerated ? (
                      <Badge
                        color="grape"
                        variant="light"
                        data-testid="estimate-ai-badge"
                      >
                        ИИ-черновик · проверьте
                      </Badge>
                    ) : null}
                  </Group>
                  <Text size="xs" c="dimmed">
                    {estimate.number ? `№ ${estimate.number} · ` : null}
                    {estimate.documentDate
                      ? `Дата ${formatRuDate(estimate.documentDate)}`
                      : `Создана ${formatRuDate(estimate.createdAt)}`}
                  </Text>
                </Stack>

                <Divider />

                <Stack gap={2}>
                  <Group justify="space-between" wrap="nowrap" align="baseline">
                    <Text size="sm" c="dimmed">
                      Итого клиенту
                    </Text>
                    <Text
                      fw={700}
                      size="lg"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {totalLabel}
                    </Text>
                  </Group>
                  {adjustment.kind === "none" ? null : (
                    <Group justify="space-between" wrap="nowrap">
                      <Text size="xs" c="dimmed">
                        {adjustment.kind === "discount" ? "Скидка" : "Наценка"}{" "}
                        {formatPercentBp(adjustment.basisPoints)}%
                      </Text>
                      <Text size="xs" c="dimmed">
                        {formatRub(totals.adjustmentMinor)}
                      </Text>
                    </Group>
                  )}
                  {canViewMoney ? (
                    <>
                      <Group justify="space-between" wrap="nowrap">
                        <Text size="sm" c="dimmed">
                          Себестоимость
                        </Text>
                        <Text size="sm">{formatRub(totals.costMinor)}</Text>
                      </Group>
                      <Group justify="space-between" wrap="nowrap">
                        <Text size="sm" c={marginNegative ? "red" : "dimmed"}>
                          Маржа
                        </Text>
                        <Text
                          size="sm"
                          fw={600}
                          c={marginNegative ? "red" : undefined}
                        >
                          {formatRub(marginMinor)}
                        </Text>
                      </Group>
                    </>
                  ) : null}
                </Stack>

                <Divider />

                <Group gap="xs" wrap="wrap">
                  {status === "approved" ? (
                    <Form method="post">
                      <input type="hidden" name="intent" value="start-work" />
                      <Button type="submit" size="xs" variant="light">
                        Начать работу
                      </Button>
                    </Form>
                  ) : null}
                  {status === "in_progress" ? (
                    <Form method="post">
                      <input
                        type="hidden"
                        name="intent"
                        value="complete-work"
                      />
                      <Button type="submit" size="xs" variant="light">
                        Завершить
                      </Button>
                    </Form>
                  ) : null}
                  {status === "rejected" ? (
                    <Form method="post">
                      <input type="hidden" name="intent" value="reopen-work" />
                      <Button type="submit" size="xs" variant="light">
                        Вернуть в работу
                      </Button>
                    </Form>
                  ) : null}
                  <UndoButton compact />
                  <Form
                    method="post"
                    onSubmit={(event) => {
                      if (savingEstimate) event.preventDefault();
                    }}
                  >
                    <input
                      type="hidden"
                      name="intent"
                      value="duplicate-estimate"
                    />
                    <Button
                      type="submit"
                      size="xs"
                      variant="default"
                      aria-label="Дублировать смету"
                      loading={duplicating}
                      disabled={savingEstimate}
                    >
                      Дублировать
                    </Button>
                  </Form>
                  <Button
                    component="a"
                    href={pdfHref}
                    size="xs"
                    aria-disabled={savingEstimate || undefined}
                    aria-describedby={
                      savingEstimate ? "estimate-save-wait" : undefined
                    }
                    tabIndex={savingEstimate ? -1 : undefined}
                    title={
                      savingEstimate
                        ? "Дождитесь сохранения изменений"
                        : undefined
                    }
                    onClick={(event) => {
                      if (savingEstimate) event.preventDefault();
                    }}
                  >
                    Скачать PDF
                  </Button>
                  <Menu position="bottom-end" shadow="md" width={220}>
                    <Menu.Target>
                      <ActionIcon
                        variant="default"
                        size="lg"
                        aria-label="Действия со сметой"
                        title="Действия со сметой"
                      >
                        <IconDots size={18} stroke={2} />
                      </ActionIcon>
                    </Menu.Target>
                    <Menu.Dropdown>
                      <Menu.Item component={Link} to="/estimates">
                        К списку
                      </Menu.Item>
                      <Menu.Item component={Link} to="/estimates/ai">
                        Собрать смету с ИИ
                      </Menu.Item>
                      {canViewMoney && features.materials ? (
                        <Menu.Item
                          component={Link}
                          to={actionPath + "/procurement"}
                        >
                          Закупки
                        </Menu.Item>
                      ) : null}
                    </Menu.Dropdown>
                  </Menu>
                  <EstimateDeleteButton
                    estimateId={estimate.id}
                    title={estimate.title}
                    action={actionPath}
                  />
                </Group>

                {savingEstimate ? (
                  <Text
                    id="estimate-save-wait"
                    component="output"
                    size="xs"
                    c="dimmed"
                  >
                    Сохраняем изменения — подождите немного.
                  </Text>
                ) : null}

                <Divider />

                <Stack gap={0} component="nav" aria-label="Разделы сметы">
                  {tabs.map((entry) => (
                    <UnstyledButton
                      key={entry.key}
                      onClick={() => setTab(entry.key)}
                      aria-current={tab === entry.key ? "page" : undefined}
                      style={{
                        padding: "4px 8px",
                        borderRadius: 6,
                        fontWeight: tab === entry.key ? 600 : 400,
                        background:
                          tab === entry.key
                            ? "light-dark(var(--mantine-color-blue-0), var(--mantine-color-blue-9))"
                            : undefined,
                      }}
                    >
                      {entry.label}
                    </UnstyledButton>
                  ))}
                </Stack>
              </Stack>
            </Paper>
          </Box>

          <Stack gap="lg" style={{ minWidth: 0 }}>
            {paywall ? (
              <EstimatePaywall limit={paywall.limit} used={paywall.used} />
            ) : null}

            {actionData && "error" in actionData && !paywall ? (
              <Notification
                type="error"
                message={actionData.error}
                resetKey={actionData}
              />
            ) : null}

            <OfflineDraftBanner />

            {editingLocked ? (
              <Notification
                type="warning"
                title="Смета зафиксирована"
                message="Заказчик видит согласованную версию. Состав, цены и реквизиты заблокированы — дублируйте смету, чтобы отправить новую версию."
              />
            ) : null}

            {tab === "estimate" ? (
              <>
                {features.variants ? (
                  <BudgetVariantPanel
                    action={actionPath}
                    variants={variants}
                    locked={variantLocked}
                  />
                ) : (
                  <PlanFeatureNotice feature="variants" />
                )}

                <Box
                  component="fieldset"
                  disabled={editingLocked}
                  style={{
                    border: 0,
                    padding: 0,
                    margin: 0,
                    minWidth: 0,
                    display: "contents",
                  }}
                >
                  <EstimateSections
                    estimateId={estimate.id}
                    sections={estimate.sections}
                    suggestions={itemSuggestions}
                    unitOptions={unitOptions}
                    priceItems={priceItems}
                    showCost={canViewMoney && features.materials}
                    showVariant={features.variants}
                    showMaterials={features.materials}
                    action={actionPath}
                    sectionTotalLabels={sectionTotalLabels}
                    itemTotalLabels={itemTotalLabels}
                    itemQuantityInputs={itemQuantityInputs}
                    onNumbersChange={onNumbersChange}
                  />

                  <AddSectionForm action={actionPath} />

                  <PricePackagePicker
                    action={actionPath}
                    packages={packages}
                    sections={estimate.sections.map((section) => ({
                      id: section.id,
                      title: section.title,
                    }))}
                  />

                  <SaveAsPackagePanel
                    action={actionPath}
                    sections={estimate.sections.map((section) => ({
                      id: section.id,
                      title: section.title,
                      items: section.items.map((item) => ({
                        id: item.id,
                        name: item.name,
                        unit: item.unit,
                      })),
                    }))}
                  />
                </Box>

                <Paper withBorder p="sm" radius="md">
                  <Stack gap="xs">
                    {adjustment.kind === "none" ? null : (
                      <Group justify="space-between" gap="md" wrap="wrap">
                        <Text size="sm" c="dimmed">
                          Подытог {formatRub(totals.subtotalMinor)}
                        </Text>
                        <Text size="sm" c="dimmed">
                          {adjustment.kind === "discount"
                            ? "Скидка"
                            : "Наценка"}{" "}
                          {formatPercentBp(adjustment.basisPoints)}%{" "}
                          {formatRub(totals.adjustmentMinor)}
                        </Text>
                      </Group>
                    )}
                    <Group justify="space-between" gap="md" wrap="wrap">
                      <Text fw={600}>Итого для клиента</Text>
                      <Text
                        fw={700}
                        size="xl"
                        style={{ overflowWrap: "anywhere" }}
                        data-testid="estimate-client-total"
                      >
                        {totalLabel}
                      </Text>
                    </Group>
                    {canViewMoney ? (
                      <>
                        <Group justify="space-between" gap="md" wrap="wrap">
                          <Text c="dimmed">Себестоимость по плану</Text>
                          <Text fw={600} data-testid="estimate-plan-cost">
                            {formatRub(totals.costMinor)}
                          </Text>
                        </Group>
                        {materialFacts.hasFacts ? (
                          <Group justify="space-between" gap="md" wrap="wrap">
                            <Text c="dimmed">Себестоимость с фактом</Text>
                            <Text fw={600}>{formatRub(factCostMinor)}</Text>
                          </Group>
                        ) : null}
                        <Group justify="space-between" gap="md" wrap="wrap">
                          <Group gap="xs" wrap="wrap">
                            <Text c={marginNegative ? "red" : "dimmed"}>
                              Маржа
                            </Text>
                            {marginNegative ? (
                              <Badge color="red" variant="light">
                                Отрицательная
                              </Badge>
                            ) : null}
                          </Group>
                          <Text
                            fw={600}
                            c={marginNegative ? "red" : undefined}
                            data-testid="estimate-margin"
                          >
                            {formatRub(marginMinor)}
                          </Text>
                        </Group>
                        <Text size="xs" c="dimmed">
                          Себестоимость и маржа видны только вам. Скрытые от
                          клиента позиции входят в себестоимость, но не в итог.
                        </Text>
                      </>
                    ) : null}
                  </Stack>
                </Paper>

                <Box
                  component="fieldset"
                  disabled={editingLocked}
                  style={{
                    border: 0,
                    padding: 0,
                    margin: 0,
                    minWidth: 0,
                    display: "contents",
                  }}
                >
                  <AdjustmentPanel
                    action={actionPath}
                    kind={estimate.adjustment.kind}
                    basisPoints={estimate.adjustment.basisPoints}
                    onDraftChange={(kind, basisPoints) =>
                      setAdjustmentDraft({ kind, basisPoints })
                    }
                  />
                </Box>
              </>
            ) : null}

            {tab === "document" ? (
              <Stack gap="lg">
                <Box
                  component="fieldset"
                  disabled={editingLocked}
                  style={{
                    border: 0,
                    padding: 0,
                    margin: 0,
                    minWidth: 0,
                    display: "contents",
                  }}
                >
                  <EstimateMetaForm
                    estimate={estimate}
                    action={actionPath}
                    clients={clients}
                    objects={objects}
                  />

                  <DocumentTermsPanel
                    action={actionPath}
                    values={estimate}
                    hints={termsProfile}
                  />
                </Box>

                <EstimateVersionsPanel
                  action={actionPath}
                  revisions={revisions}
                  saving={savingEstimate}
                />
              </Stack>
            ) : null}

            {tab === "money" && canViewMoney ? (
              <Stack gap="lg">
                <EstimatePaymentsPanel
                  action={actionPath}
                  allowed={features.payments}
                  milestones={money.milestones}
                  payments={money.payments}
                  refunds={money.refunds}
                  summary={money.summary}
                  todayInput={money.todayInput}
                />

                {features.materials ? (
                  <EstimateMaterialFactsPanel
                    action={actionPath}
                    todayInput={materialFacts.todayInput}
                    hasFacts={materialFacts.hasFacts}
                    summary={materialFacts.summary}
                    formLines={materialFacts.formLines}
                    lines={materialFacts.lines}
                    rows={materialFacts.rows}
                  />
                ) : (
                  <PlanFeatureNotice feature="materials" />
                )}

                <EstimateInvoicesPanel
                  action={actionPath}
                  allowed={features.payments}
                  invoices={invoices}
                  revisions={revisions.map((revision) => ({
                    id: revision.id,
                    number: revision.number,
                    note: revision.note,
                  }))}
                  todayInput={invoiceDefaults.todayInput}
                  defaultPurpose={invoiceDefaults.defaultPurpose}
                />

                <EstimateActsPanel
                  action={actionPath}
                  allowed={features.act}
                  periodStartInput={actBasis.periodStartInput}
                  periodEndInput={actBasis.periodEndInput}
                  revisionNumber={actBasis.revisionNumber}
                  progress={actBasis.progress}
                  lines={actBasis.lines}
                  acts={actBasis.acts}
                />
              </Stack>
            ) : null}

            {tab === "works" ? (
              <Stack gap="lg">
                <EstimateSchedulePanel
                  action={actionPath}
                  tasks={schedule.tasks}
                  summary={schedule.summary}
                  sections={schedule.sections}
                  acts={schedule.acts}
                  today={schedule.todayInput}
                />

                <EstimatePhotosPanel
                  action={actionPath}
                  allowed={features.photos}
                  photos={photos}
                  sections={estimate.sections.map((section) => ({
                    id: section.id,
                    title: section.title,
                    items: section.items.map((item) => ({
                      id: item.id,
                      name: item.name,
                    })),
                  }))}
                />
              </Stack>
            ) : null}

            {tab === "approval" ? (
              <Stack gap="lg">
                <EstimateContractsPanel
                  action={actionPath}
                  allowed={features.approval}
                  contracts={contracts}
                  saving={savingEstimate}
                />

                <EstimateApprovalPanel approvals={approvals} />
              </Stack>
            ) : null}

            {tab === "access" ? (
              <Stack gap="lg">
                <ShareLinkPanel
                  action={actionPath}
                  approvalEnabled={features.approval}
                  active={share.active}
                  url={share.url}
                  expiresAtLabel={share.expiresAtLabel}
                  views={share.views}
                  title={estimate.title}
                  totalLabel={estimate.totalLabel}
                  actionData={actionData}
                />

                <EstimatePortalMessagesPanel
                  action={actionPath}
                  requestId={portalMessageRequestId}
                  messages={portalMessages}
                />
              </Stack>
            ) : null}
          </Stack>
        </Box>
      </Container>

      <StickyEstimateSummary
        totalLabel={totalLabel}
        pdfHref={pdfHref}
        saving={savingEstimate}
      />
    </EditorOfflineDraftProvider>
  );
}
