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
import { PDF_FONT_DIR, PDF_FONT_FAMILY } from "../pdf/pdf-fonts.server";
import { pdfSafeText } from "../pdf/pdf-safe-text";
import { SERVICE_ATTRIBUTION, type EstimatePdfView } from "./pdf-view";

/**
 * The only estimate module that lays out @react-pdf/renderer. Everything above
 * it works with the plain view model, so the layout stays replaceable and the
 * routes never depend on the PDF library.
 */
export { PDF_FONT_DIR, PDF_FONT_FAMILY };
const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
    // @react-pdf inherits lineHeight as resolved points, not as a ratio: this
    // 1.35 becomes 12.15pt for every descendant. Styles that raise fontSize
    // must therefore set their own lineHeight or they overlap the next line.
    lineHeight: 1.35,
    paddingTop: 36,
    paddingHorizontal: 40,
    paddingBottom: 52,
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 18,
  },
  logo: { width: 120, height: 52, objectFit: "contain" },
  contractorBlock: { flexGrow: 1, marginLeft: 12, textAlign: "right" },
  contractorName: { fontSize: 12, lineHeight: 1.3, fontWeight: 700 },
  contractorLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 14 },
  title: { fontSize: 18, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 9, color: "#4a5058" },
  approval: {
    fontSize: 10,
    lineHeight: 1.35,
    fontWeight: 700,
    color: "#1a7f37",
    marginTop: 5,
  },
  infoGrid: { flexDirection: "row", marginBottom: 16 },
  infoColumn: { width: "50%", paddingRight: 12 },
  infoRow: { flexDirection: "row", marginBottom: 3 },
  infoLabel: { width: 80, color: "#6b7280" },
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
  cellNumber: { width: "7%" },
  cellName: { width: "43%" },
  cellUnit: { width: "8%" },
  cellQuantity: { width: "10%", textAlign: "right" },
  cellPrice: { width: "14%", textAlign: "right" },
  cellSum: { width: "18%", textAlign: "right" },
  headText: { fontWeight: 700 },
  sectionRow: {
    flexDirection: "row",
    backgroundColor: "#f6f7f8",
    marginTop: 8,
    paddingVertical: 5,
    paddingHorizontal: 4,
  },
  sectionTitle: { fontWeight: 700 },
  sectionTotalLabel: { flexGrow: 1 },
  emptySection: {
    paddingVertical: 5,
    paddingHorizontal: 4,
    color: "#6b7280",
  },
  emptyEstimate: {
    paddingVertical: 12,
    paddingHorizontal: 8,
    color: "#6b7280",
    borderWidth: 0.5,
    borderColor: "#dde1e6",
    marginBottom: 16,
  },
  totals: { marginTop: 14, alignSelf: "flex-end", width: "55%" },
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
  noteBlock: {
    marginTop: 10,
    paddingTop: 5,
    borderTopWidth: 0.5,
    borderTopColor: "#dde1e6",
  },
  noteTitle: { fontWeight: 700, marginBottom: 2 },
  noteText: { color: "#4a5058" },
  qrBlock: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 16,
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: "#dde1e6",
  },
  qrInfo: { flexGrow: 1, paddingRight: 10 },
  qrTitle: { fontSize: 10, lineHeight: 1.35, fontWeight: 700, marginBottom: 3 },
  qrUrl: { fontSize: 6, color: "#4a5058", marginTop: 2 },
  qrHint: { fontSize: 8, color: "#4a5058", marginTop: 4 },
  qrMissing: { fontSize: 8, color: "#6b7280" },
  qrImage: { width: 94, height: 94 },
  termsPageHeader: { marginBottom: 14 },
  termsPageTitle: {
    fontSize: 16,
    lineHeight: 1.25,
    fontWeight: 700,
    marginBottom: 4,
  },
  termsGroup: { marginBottom: 9 },
  termsLabel: { fontSize: 9, fontWeight: 700, marginBottom: 2 },
  termsText: { color: "#1f2328" },
  emptyTerms: {
    paddingVertical: 10,
    paddingHorizontal: 8,
    color: "#6b7280",
    borderWidth: 0.5,
    borderColor: "#dde1e6",
    marginBottom: 14,
  },
  blockTitle: {
    fontSize: 12,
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
    marginTop: 16,
    alignItems: "flex-end",
  },
  signOffItem: { flexGrow: 1 },
  signOffImage: {
    height: 62,
    width: 150,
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
  contactsBlock: { marginTop: 16 },
  contactLine: { fontSize: 9, color: "#1f2328", marginBottom: 2 },
  pageNumber: {
    position: "absolute",
    bottom: 24,
    right: 40,
    fontSize: 8,
    color: "#6b7280",
  },
  attribution: {
    position: "absolute",
    bottom: 24,
    left: 40,
    fontSize: 8,
    color: "#6b7280",
  },
});

function tableHeader(view: EstimatePdfView) {
  return (
    <View style={styles.tableHeader} fixed>
      <Text style={[styles.cell, styles.cellNumber, styles.headText]}>№</Text>
      <Text style={[styles.cell, styles.cellName, styles.headText]}>
        {t(view.locale, "pdf.tableName")}
      </Text>
      <Text style={[styles.cell, styles.cellUnit, styles.headText]}>
        {t(view.locale, "pdf.tableUnit")}
      </Text>
      <Text style={[styles.cell, styles.cellQuantity, styles.headText]}>
        {t(view.locale, "pdf.tableQty")}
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

function ContractorHeader({ view }: { view: EstimatePdfView }) {
  const { contractor } = view;

  return (
    <View style={styles.header} wrap={false}>
      {contractor.logo ? (
        <Image src={contractor.logo} style={styles.logo} />
      ) : (
        <View />
      )}
      <View style={styles.contractorBlock}>
        {contractor.name ? (
          <Text
            style={
              view.accentColor
                ? [styles.contractorName, { color: view.accentColor }]
                : styles.contractorName
            }
          >
            {contractor.name}
          </Text>
        ) : null}
        {contractor.phone ? (
          <Text style={styles.contractorLine}>{contractor.phone}</Text>
        ) : null}
        {contractor.email ? (
          <Text style={styles.contractorLine}>{contractor.email}</Text>
        ) : null}
        {contractor.address ? (
          <Text style={styles.contractorLine}>{contractor.address}</Text>
        ) : null}
      </View>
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

function DocumentFooter({ view }: { view: EstimatePdfView }) {
  return (
    <>
      {view.watermark ? (
        <Text style={styles.attribution} fixed>
          {SERVICE_ATTRIBUTION}
        </Text>
      ) : null}
      <Text
        style={styles.pageNumber}
        fixed
        render={({ pageNumber, totalPages }) =>
          t(view.locale, "action.pageFooter", {
            page: pageNumber,
            total: totalPages,
          })
        }
      />
    </>
  );
}

function ContactsBlock({ view }: { view: EstimatePdfView }) {
  const { contractor } = view;
  const lines = [
    contractor.name,
    contractor.phone,
    contractor.email,
    contractor.address,
  ].filter((line): line is string => line !== null);

  return (
    <View style={styles.contactsBlock} wrap={false}>
      <Text style={styles.blockTitle}>{t(view.locale, "pdf.contacts")}</Text>
      {lines.length === 0 ? (
        <Text style={styles.emptyTerms}>
          {t(view.locale, "pdf.contactsEmpty")}
        </Text>
      ) : (
        lines.map((line, index) => (
          <Text style={styles.contactLine} key={index}>
            {line}
          </Text>
        ))
      )}
    </View>
  );
}

function EstimatePdfDocument({ view }: { view: EstimatePdfView }) {
  const locale = view.locale;
  const subtitle = [
    view.number ? `№ ${view.number}` : null,
    view.documentDateLabel
      ? t(locale, "public.from") + " " + view.documentDateLabel
      : null,
    view.validUntilLabel
      ? t(locale, "public.validUntilShort") + " " + view.validUntilLabel
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const pageTwoSubtitle = [
    view.title,
    view.number ? `№ ${view.number}` : null,
    view.documentDateLabel
      ? t(locale, "public.from") + " " + view.documentDateLabel
      : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <Document
      title={view.title}
      author={view.contractor.name ?? t(locale, "app.name")}
      language={LOCALE_TAGS[view.locale]}
    >
      <Page size="A4" style={styles.page} wrap>
        {view.hasContractor ? <ContractorHeader view={view} /> : null}

        <View style={styles.titleBlock}>
          <Text
            style={
              view.accentColor
                ? [styles.title, { color: view.accentColor }]
                : styles.title
            }
          >
            {view.title}
          </Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {view.approvalLabel ? (
            <Text style={styles.approval}>{view.approvalLabel}</Text>
          ) : null}
        </View>

        <View style={styles.infoGrid}>
          <View style={styles.infoColumn}>
            {view.clientName ? (
              <InfoRow
                label={t(locale, "public.customer")}
                value={view.clientName}
              />
            ) : null}
            {view.clientPhone ? (
              <InfoRow
                label={t(locale, "public.phone")}
                value={view.clientPhone}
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

        {view.hasSections ? (
          <View>
            {tableHeader(view)}
            {view.sections.map((section) => (
              <View key={section.number}>
                <View
                  style={
                    view.accentColor
                      ? [
                          styles.sectionRow,
                          {
                            borderLeftWidth: 3,
                            borderLeftColor: view.accentColor,
                          },
                        ]
                      : styles.sectionRow
                  }
                  minPresenceAhead={36}
                >
                  <Text style={styles.sectionTitle}>
                    {section.number}. {section.title}
                  </Text>
                </View>
                {section.items.length === 0 ? (
                  <Text style={styles.emptySection}>
                    {t(locale, "public.noItems")}
                  </Text>
                ) : (
                  section.items.map((item) => (
                    <View style={styles.row} key={item.number}>
                      <Text style={[styles.cell, styles.cellNumber]}>
                        {item.number}
                      </Text>
                      <Text style={[styles.cell, styles.cellName]}>
                        {item.name}
                      </Text>
                      <Text style={[styles.cell, styles.cellUnit]}>
                        {item.unit}
                      </Text>
                      <Text style={[styles.cell, styles.cellQuantity]}>
                        {item.quantityLabel}
                      </Text>
                      <Text style={[styles.cell, styles.cellPrice]}>
                        {item.unitPriceLabel}
                      </Text>
                      <Text style={[styles.cell, styles.cellSum]}>
                        {item.totalLabel}
                      </Text>
                    </View>
                  ))
                )}
                <View style={styles.row}>
                  <Text
                    style={[
                      styles.cell,
                      styles.sectionTotalLabel,
                      styles.headText,
                    ]}
                  >
                    {t(locale, "pdf.sectionTotal")}
                  </Text>
                  <Text style={[styles.cell, styles.cellSum, styles.headText]}>
                    {section.totalLabel}
                  </Text>
                </View>
              </View>
            ))}
          </View>
        ) : (
          <Text style={styles.emptyEstimate}>
            {t(locale, "pdf.emptyEstimate")}
          </Text>
        )}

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
            <Text style={styles.grandLabel}>{t(locale, "pdf.total")}</Text>
            <Text style={styles.grandValue}>{view.totalLabel}</Text>
          </View>
        </View>

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>
              {t(locale, "pdf.approvalOnline")}
            </Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>
                  {t(locale, "pdf.approvalHint")}
                </Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>
                {t(locale, "pdf.approvalMissing")}
              </Text>
            )}
            {view.validUntilLabel ? (
              <Text style={styles.qrHint}>
                {t(locale, "pdf.offerValid", {
                  date: view.validUntilLabel,
                })}
              </Text>
            ) : null}
          </View>
          {view.share ? (
            <Image src={view.share.qrDataUrl} style={styles.qrImage} />
          ) : null}
        </View>

        {view.note ? (
          <View style={styles.noteBlock} wrap={false}>
            <Text style={styles.noteTitle}>{t(locale, "public.note")}</Text>
            <Text style={styles.noteText}>{view.note}</Text>
          </View>
        ) : null}

        <DocumentFooter view={view} />
      </Page>

      <Page size="A4" style={styles.page} wrap>
        <View style={styles.termsPageHeader} wrap={false}>
          <Text style={styles.termsPageTitle}>
            {t(locale, "pdf.termsAndRequisites")}
          </Text>
          <Text style={styles.subtitle}>{pageTwoSubtitle}</Text>
          {view.approvalLabel ? (
            <Text style={styles.approval}>{view.approvalLabel}</Text>
          ) : null}
        </View>

        <Text style={styles.blockTitle}>{t(locale, "pdf.terms")}</Text>
        {view.hasTerms ? (
          view.terms.map((term) => (
            <View style={styles.termsGroup} key={term.field}>
              <Text style={styles.termsLabel}>{term.label}</Text>
              <Text style={styles.termsText}>{term.text}</Text>
            </View>
          ))
        ) : (
          <Text style={styles.emptyTerms}>{t(locale, "pdf.termsEmpty")}</Text>
        )}

        {view.hasRequisites ? (
          <>
            <Text style={styles.blockTitle}>{t(locale, "pdf.requisites")}</Text>
            <View>
              {view.requisites.map((item) => (
                <View style={styles.requisitesRow} key={item.field}>
                  <Text style={styles.requisitesLabel}>{item.label}</Text>
                  <Text style={styles.requisitesValue}>{item.value}</Text>
                </View>
              ))}
            </View>
          </>
        ) : null}

        <View style={styles.signOff} wrap={false}>
          <View style={styles.signOffItem}>
            {view.signature ? (
              <Image src={view.signature} style={styles.signOffImage} />
            ) : null}
            <Text style={styles.signOffLine}>
              {t(locale, "pdf.sellerSign")}
            </Text>
          </View>
          <View style={styles.signOffItem}>
            {view.stamp ? (
              <Image src={view.stamp} style={styles.signOffImage} />
            ) : null}
            <Text style={styles.signOffLine}>{t(locale, "pdf.stamp")}</Text>
          </View>
        </View>

        <ContactsBlock view={view} />
        <DocumentFooter view={view} />
      </Page>
    </Document>
  );
}

/** Render the view model into the PDF bytes the route streams. */
export function renderEstimatePdf(view: EstimatePdfView): Promise<Buffer> {
  return renderToBuffer(<EstimatePdfDocument view={pdfSafeText(view)} />);
}
