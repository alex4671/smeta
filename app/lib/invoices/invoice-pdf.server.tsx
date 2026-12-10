import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";

import { LOCALE_TAGS } from "../i18n/locale";
import { t } from "../i18n/messages";
import { PDF_FONT_FAMILY } from "../pdf/pdf-fonts.server";
import { pdfSafeText } from "../pdf/pdf-safe-text";
import { SERVICE_ATTRIBUTION } from "../estimates/pdf-view";
import type { InvoicePdfView } from "./invoice-pdf-view";

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
    // @react-pdf inherits lineHeight as resolved points, not as a ratio: this
    // value is computed against fontSize 9 for every descendant, so styles
    // that raise fontSize must set their own lineHeight or they overlap.
    lineHeight: 1.35,
    paddingTop: 40,
    paddingHorizontal: 44,
    paddingBottom: 56,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 18,
  },
  seller: { flexGrow: 1, paddingRight: 12 },
  logo: { width: 110, height: 46, objectFit: "contain", marginRight: 12 },
  sellerName: { fontSize: 12, lineHeight: 1.3, fontWeight: 700 },
  sellerLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 16 },
  title: { fontSize: 20, lineHeight: 1.25, fontWeight: 700, marginBottom: 5 },
  subtitle: { fontSize: 10, lineHeight: 1.35, color: "#4a5058" },
  status: { fontSize: 10, lineHeight: 1.35, fontWeight: 700, marginTop: 6 },
  canceled: { color: "#b42318" },
  infoGrid: { flexDirection: "row", marginBottom: 12 },
  infoColumn: { width: "50%", paddingRight: 14 },
  infoLabel: { fontSize: 8, color: "#6b7280", marginBottom: 2 },
  infoValue: {
    fontSize: 10,
    lineHeight: 1.35,
    fontWeight: 500,
    marginBottom: 6,
  },
  blockTitle: {
    fontSize: 11,
    lineHeight: 1.3,
    fontWeight: 700,
    marginTop: 12,
    marginBottom: 6,
    paddingBottom: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: "#c9ced6",
  },
  purpose: { fontSize: 10, lineHeight: 1.35, marginBottom: 6 },
  basisText: { fontSize: 9, color: "#4a5058" },
  amountTable: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 12,
    paddingVertical: 10,
    paddingHorizontal: 10,
    backgroundColor: "#eef0f2",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#c9ced6",
  },
  amountLabel: { fontSize: 11, lineHeight: 1.3, fontWeight: 700 },
  amountValue: { fontSize: 15, lineHeight: 1.25, fontWeight: 700 },
  requisitesRow: {
    flexDirection: "row",
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: "#eef0f2",
  },
  requisitesLabel: { width: 140, color: "#4a5058" },
  requisitesValue: { flexGrow: 1, fontWeight: 500 },
  paymentNote: {
    marginTop: 12,
    padding: 9,
    borderWidth: 0.5,
    borderColor: "#c9ced6",
    backgroundColor: "#f8f9fa",
  },
  paymentNoteTitle: { fontWeight: 700, marginBottom: 3 },
  paymentNoteText: { color: "#4a5058" },
  qrBlock: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: "#dde1e6",
  },
  qrInfo: { flexGrow: 1, paddingRight: 12 },
  qrTitle: { fontSize: 10, lineHeight: 1.35, fontWeight: 700, marginBottom: 3 },
  qrUrl: { fontSize: 6, color: "#4a5058", marginTop: 2 },
  qrHint: { fontSize: 8, color: "#4a5058", marginTop: 4 },
  qrMissing: { fontSize: 8, color: "#6b7280" },
  qrImage: { width: 92, height: 92 },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 44,
    right: 44,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: "#6b7280",
  },
});

function InfoBlock({
  label,
  lines,
}: {
  label: string;
  lines: Array<string | null>;
}) {
  const filled = lines.filter((line): line is string => line !== null);

  if (filled.length === 0) return null;

  return (
    <View>
      <Text style={styles.infoLabel}>{label}</Text>
      {filled.map((line, index) => (
        <Text style={styles.infoValue} key={index}>
          {line}
        </Text>
      ))}
    </View>
  );
}

function InvoicePdfDocument({ view }: { view: InvoicePdfView }) {
  const locale = view.locale;
  const basis = [
    t(locale, "act.basisEstimate", { title: view.basis.title }),
    view.basis.number ? "№ " + view.basis.number : null,
    view.basis.documentDateLabel
      ? t(locale, "public.from") + " " + view.basis.documentDateLabel
      : null,
    view.basis.revisionNumber
      ? t(locale, "act.version", { number: view.basis.revisionNumber })
      : null,
    t(locale, "act.variant", { variant: view.basis.variantLabel }),
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <Document
      title={t(locale, "invoice.documentTitle", { number: view.number })}
      author={view.brand?.name ?? view.seller.name ?? t(locale, "app.name")}
      language={LOCALE_TAGS[locale]}
    >
      <Page size="A4" style={styles.page} wrap>
        <View style={styles.header}>
          {view.brand?.logo ? (
            <Image src={view.brand.logo} style={styles.logo} />
          ) : null}
          <View style={styles.seller}>
            {view.seller.name ? (
              <Text style={styles.sellerName}>{view.seller.name}</Text>
            ) : null}
            {view.seller.requisites
              .filter((item) => item.field !== "legalName")
              .slice(0, 3)
              .map((item) => (
                <Text style={styles.sellerLine} key={item.label}>
                  {item.label}: {item.value}
                </Text>
              ))}
          </View>
        </View>

        <View style={styles.titleBlock}>
          <Text
            style={
              view.brand?.accentColor
                ? [styles.title, { color: view.brand.accentColor }]
                : styles.title
            }
          >
            {t(locale, "invoice.title")}
          </Text>
          <Text style={styles.subtitle}>
            {t(locale, "invoice.numberAndDate", {
              number: view.number,
              date: view.documentDateLabel,
            })}
          </Text>
          <Text style={[styles.status, view.canceled ? styles.canceled : {}]}>
            {t(locale, "invoice.status", { status: view.statusLabel })}
          </Text>
        </View>

        <View style={styles.infoGrid}>
          <View style={styles.infoColumn}>
            <InfoBlock
              label={t(locale, "invoice.seller")}
              lines={[view.seller.name, view.seller.address]}
            />
          </View>
          <View style={styles.infoColumn}>
            <InfoBlock
              label={t(locale, "invoice.buyer")}
              lines={[
                view.buyer.name,
                view.buyer.phone,
                view.objectName,
                view.address,
              ]}
            />
          </View>
        </View>

        <Text style={styles.blockTitle}>{t(locale, "invoice.purpose")}</Text>
        <Text style={styles.purpose}>{view.purpose}</Text>
        <Text style={styles.basisText}>
          {t(locale, "invoice.basis", { basis })}
        </Text>

        <View
          style={
            view.brand?.accentColor
              ? [
                  styles.amountTable,
                  {
                    borderTopColor: view.brand.accentColor,
                    borderBottomColor: view.brand.accentColor,
                  },
                ]
              : styles.amountTable
          }
          wrap={false}
        >
          <Text style={styles.amountLabel}>{t(locale, "invoice.amount")}</Text>
          <Text style={styles.amountValue}>{view.amountLabel}</Text>
        </View>

        {view.seller.requisites.length > 0 ? (
          <>
            <Text style={styles.blockTitle}>{t(locale, "pdf.requisites")}</Text>
            {view.seller.requisites.map((item) => (
              <View style={styles.requisitesRow} key={item.label}>
                <Text style={styles.requisitesLabel}>{item.label}</Text>
                <Text style={styles.requisitesValue}>{item.value}</Text>
              </View>
            ))}
          </>
        ) : null}

        <View style={styles.paymentNote} wrap={false}>
          <Text style={styles.paymentNoteTitle}>
            {t(locale, "invoice.paymentTitle")}
          </Text>
          <Text style={styles.paymentNoteText}>
            {t(locale, "invoice.paymentNote")}
          </Text>
        </View>

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>{t(locale, "invoice.qrTitle")}</Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>{t(locale, "invoice.qrHint")}</Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>
                {t(locale, "invoice.qrMissing")}
              </Text>
            )}
          </View>
          {view.share ? (
            <Image src={view.share.qrDataUrl} style={styles.qrImage} />
          ) : null}
        </View>

        <View style={styles.footer} fixed>
          <Text>{view.watermark ? SERVICE_ATTRIBUTION : ""}</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              t(locale, "action.pageFooter", {
                page: pageNumber,
                total: totalPages,
              })
            }
          />
        </View>
      </Page>
    </Document>
  );
}

/** Render the invoice view model into the PDF bytes the route streams. */
export function renderInvoicePdf(view: InvoicePdfView): Promise<Buffer> {
  return renderToBuffer(<InvoicePdfDocument view={pdfSafeText(view)} />);
}
