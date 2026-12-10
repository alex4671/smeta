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
import type { ActPdfView } from "./act";

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
    // @react-pdf inherits lineHeight as resolved points, not as a ratio: this
    // value is computed against fontSize 9 for every descendant, so styles
    // that raise fontSize must set their own lineHeight or they overlap.
    lineHeight: 1.35,
    paddingTop: 36,
    paddingHorizontal: 40,
    paddingBottom: 52,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: 14,
  },
  seller: { flexGrow: 1, paddingRight: 12 },
  logo: { width: 110, height: 46, objectFit: "contain", marginBottom: 4 },
  sellerName: { fontSize: 12, lineHeight: 1.3, fontWeight: 700 },
  sellerLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 14 },
  title: { fontSize: 18, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 9, color: "#4a5058" },
  infoGrid: { flexDirection: "row", marginBottom: 12 },
  infoColumn: { width: "50%", paddingRight: 12 },
  infoRow: { flexDirection: "row", marginBottom: 3 },
  infoLabel: { width: 82, color: "#6b7280" },
  infoValue: { flexGrow: 1, fontWeight: 500 },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: "#eef0f2",
    borderBottomWidth: 1,
    borderBottomColor: "#c9ced6",
    borderTopWidth: 1,
    borderTopColor: "#c9ced6",
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: "#dde1e6",
  },
  cell: { paddingVertical: 4, paddingHorizontal: 4 },
  cellNumber: { width: "6%" },
  cellName: { width: "36%" },
  cellUnit: { width: "7%" },
  cellPlanned: { width: "11%", textAlign: "right" },
  cellQuantity: { width: "11%", textAlign: "right" },
  cellPrice: { width: "13%", textAlign: "right" },
  cellSum: { width: "16%", textAlign: "right" },
  headText: { fontWeight: 700 },
  totals: { marginTop: 12, alignSelf: "flex-end", width: "58%" },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 3,
  },
  totalLabel: { color: "#4a5058" },
  totalValue: { fontWeight: 700 },
  grandRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 6,
    marginTop: 4,
    borderTopWidth: 1,
    borderTopColor: "#1f2328",
  },
  grandLabel: { fontSize: 11, lineHeight: 1.3, fontWeight: 700 },
  grandValue: { fontSize: 11, lineHeight: 1.3, fontWeight: 700 },
  progressBlock: {
    marginTop: 12,
    padding: 9,
    borderWidth: 0.5,
    borderColor: "#c9ced6",
    backgroundColor: "#f8f9fa",
  },
  progressTitle: { fontWeight: 700, marginBottom: 3 },
  progressText: { color: "#4a5058" },
  blockTitle: {
    fontSize: 11,
    lineHeight: 1.3,
    fontWeight: 700,
    marginTop: 14,
    marginBottom: 6,
    paddingBottom: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: "#c9ced6",
  },
  requisitesRow: {
    flexDirection: "row",
    paddingVertical: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: "#eef0f2",
  },
  requisitesLabel: { width: 140, color: "#4a5058" },
  requisitesValue: { flexGrow: 1, fontWeight: 500 },
  signOff: {
    flexDirection: "row",
    gap: 28,
    marginTop: 20,
    alignItems: "flex-end",
  },
  signOffItem: { flexGrow: 1 },
  signOffImage: {
    height: 54,
    width: 140,
    objectFit: "contain",
    marginBottom: 3,
  },
  signOffLine: {
    borderTopWidth: 0.5,
    borderTopColor: "#6b7280",
    paddingTop: 3,
    fontSize: 8,
    color: "#4a5058",
  },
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
  qrImage: { width: 90, height: 90 },
  footer: {
    position: "absolute",
    bottom: 22,
    left: 40,
    right: 40,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 8,
    color: "#6b7280",
  },
});

function tableHeader(view: ActPdfView) {
  return (
    <View style={styles.tableHeader} fixed>
      <Text style={[styles.cell, styles.cellNumber, styles.headText]}>№</Text>
      <Text style={[styles.cell, styles.cellName, styles.headText]}>
        {t(view.locale, "pdf.tableName")}
      </Text>
      <Text style={[styles.cell, styles.cellUnit, styles.headText]}>
        {t(view.locale, "pdf.tableUnit")}
      </Text>
      <Text style={[styles.cell, styles.cellPlanned, styles.headText]}>
        {t(view.locale, "act.tablePlanned")}
      </Text>
      <Text style={[styles.cell, styles.cellQuantity, styles.headText]}>
        {t(view.locale, "act.tableCompleted")}
      </Text>
      <Text style={[styles.cell, styles.cellPrice, styles.headText]}>
        {t(view.locale, "pdf.tablePrice")}
      </Text>
      <Text style={[styles.cell, styles.cellSum, styles.headText]}>
        {t(view.locale, "pdf.tableSum")}
      </Text>
    </View>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.infoRow}>
      <Text style={styles.infoLabel}>{label}</Text>
      <Text style={styles.infoValue}>{value}</Text>
    </View>
  );
}

function ActPdfDocument({ view }: { view: ActPdfView }) {
  const locale = view.locale;
  const basis = [
    t(locale, "act.basisEstimate", { title: view.basis.title }),
    view.basis.number ? "№ " + view.basis.number : null,
    view.basis.documentDateLabel
      ? t(locale, "public.from") + " " + view.basis.documentDateLabel
      : null,
    t(locale, "act.version", { number: view.basis.revisionNumber }),
    t(locale, "act.variant", { variant: view.basis.variantLabel }),
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <Document
      title={t(locale, "act.documentTitle", { number: view.number })}
      author={view.brand?.name ?? view.seller.name ?? t(locale, "app.name")}
      language={LOCALE_TAGS[locale]}
    >
      <Page size="A4" style={styles.page} wrap>
        <View style={styles.header} wrap={false}>
          <View style={styles.seller}>
            {view.brand?.logo ? (
              <Image src={view.brand.logo} style={styles.logo} />
            ) : null}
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

        <View style={styles.titleBlock} wrap={false}>
          <Text
            style={
              view.brand?.accentColor
                ? [styles.title, { color: view.brand.accentColor }]
                : styles.title
            }
          >
            {t(locale, "act.title")}
          </Text>
          <Text style={styles.subtitle}>
            {t(locale, "act.numberAndDate", {
              number: view.number,
              date: view.documentDateLabel,
            })}
          </Text>
          <Text style={styles.subtitle}>
            {t(locale, "act.period", { period: view.periodLabel })}
          </Text>
          <Text style={styles.subtitle}>
            {t(locale, "act.basis", { basis })}
          </Text>
        </View>

        <View style={styles.infoGrid}>
          <View style={styles.infoColumn}>
            {view.buyer.name ? (
              <InfoRow
                label={t(locale, "public.customer")}
                value={view.buyer.name}
              />
            ) : null}
            {view.buyer.phone ? (
              <InfoRow
                label={t(locale, "public.phone")}
                value={view.buyer.phone}
              />
            ) : null}
          </View>
          <View style={styles.infoColumn}>
            {view.objectName ? (
              <InfoRow
                label={t(locale, "public.object")}
                value={view.objectName}
              />
            ) : null}
            {view.address ? (
              <InfoRow
                label={t(locale, "public.address")}
                value={view.address}
              />
            ) : null}
          </View>
        </View>

        {tableHeader(view)}
        {view.lines.map((line) => (
          <View style={styles.row} key={line.number} wrap={false}>
            <Text style={[styles.cell, styles.cellNumber]}>{line.number}</Text>
            <Text style={[styles.cell, styles.cellName]}>{line.name}</Text>
            <Text style={[styles.cell, styles.cellUnit]}>{line.unit}</Text>
            <Text style={[styles.cell, styles.cellPlanned]}>
              {line.plannedQuantityLabel}
            </Text>
            <Text style={[styles.cell, styles.cellQuantity]}>
              {line.quantityLabel}
            </Text>
            <Text style={[styles.cell, styles.cellPrice]}>
              {line.unitPriceLabel}
            </Text>
            <Text style={[styles.cell, styles.cellSum]}>
              {line.amountLabel}
            </Text>
          </View>
        ))}

        <View style={styles.totals} wrap={false}>
          {view.adjustment ? (
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>{t(locale, "pdf.subtotal")}</Text>
              <Text style={styles.totalValue}>{view.subtotalLabel}</Text>
            </View>
          ) : null}
          {view.adjustment ? (
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>{view.adjustment.label}</Text>
              <Text style={styles.totalValue}>
                {view.adjustment.amountLabel}
              </Text>
            </View>
          ) : null}
          <View style={styles.grandRow}>
            <Text style={styles.grandLabel}>{t(locale, "act.total")}</Text>
            <Text style={styles.grandValue}>{view.totalLabel}</Text>
          </View>
        </View>

        <View style={styles.progressBlock} wrap={false}>
          <Text style={styles.progressTitle}>
            {t(locale, "act.progressTitle")}
          </Text>
          <Text style={styles.progressText}>
            {t(locale, "act.progressText", {
              percent: view.percentLabel,
              closed: view.closedTotalLabel,
              total: view.documentTotalLabel,
            })}
          </Text>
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

        <View style={styles.signOff} wrap={false}>
          <View style={styles.signOffItem}>
            {view.signature ? (
              <Image src={view.signature} style={styles.signOffImage} />
            ) : null}
            <Text style={styles.signOffLine}>
              {t(locale, "pdf.sellerSign")}
              {view.seller.name ? " · " + view.seller.name : ""}
            </Text>
          </View>
          <View style={styles.signOffItem}>
            {view.stamp ? (
              <Image src={view.stamp} style={styles.signOffImage} />
            ) : null}
            <Text style={styles.signOffLine}>
              {t(locale, "act.buyerSign")}
              {view.buyer.name ? " · " + view.buyer.name : ""}
            </Text>
          </View>
        </View>

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>{t(locale, "act.qrTitle")}</Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>{t(locale, "act.qrHint")}</Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>{t(locale, "act.qrMissing")}</Text>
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

/** Render the act view model into the PDF bytes the route streams. */
export function renderActPdf(view: ActPdfView): Promise<Buffer> {
  return renderToBuffer(<ActPdfDocument view={pdfSafeText(view)} />);
}
