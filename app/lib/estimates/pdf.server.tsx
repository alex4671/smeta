import { resolve } from "node:path";

import {
  Document,
  Font,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";

import { SERVICE_ATTRIBUTION, type EstimatePdfView } from "./pdf-view";

/**
 * The only module that imports @react-pdf/renderer. Everything above it works
 * with the plain view model, so the layout stays replaceable and the routes
 * never depend on the PDF library.
 *
 * Fonts are committed in assets/fonts and copied into the runtime image; the
 * directory can be overridden with PDF_FONT_DIR for tests or a different
 * deployment layout.
 */
export const PDF_FONT_FAMILY = "NotoSans";
export const PDF_FONT_DIR = resolve(process.env.PDF_FONT_DIR ?? "assets/fonts");

Font.register({
  family: PDF_FONT_FAMILY,
  fonts: [
    {
      src: resolve(PDF_FONT_DIR, "NotoSans-Regular.ttf"),
      fontWeight: "normal",
    },
    { src: resolve(PDF_FONT_DIR, "NotoSans-Bold.ttf"), fontWeight: "bold" },
  ],
});

// Cyrillic words are not hyphenated by the default callback, and a single very
// long word would overflow a cell. Split only words that cannot fit the widest
// column; normal words stay whole.
Font.registerHyphenationCallback((word) => {
  if (word.length <= 24) return [word];

  const chunks: string[] = [];

  for (let index = 0; index < word.length; index += 24) {
    chunks.push(word.slice(index, index + 24));
  }

  return chunks;
});

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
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
  contractorName: { fontSize: 12, fontWeight: 700 },
  contractorLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 14 },
  title: { fontSize: 18, fontWeight: 700, marginBottom: 3 },
  subtitle: { fontSize: 9, color: "#4a5058" },
  approval: { fontSize: 10, fontWeight: 700, color: "#1a7f37", marginTop: 5 },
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
  grandLabel: { fontSize: 11, fontWeight: 700 },
  grandValue: { fontSize: 11, fontWeight: 700 },
  noteBlock: {
    marginTop: 20,
    paddingTop: 8,
    borderTopWidth: 0.5,
    borderTopColor: "#dde1e6",
  },
  noteTitle: { fontWeight: 700, marginBottom: 3 },
  noteText: { color: "#4a5058" },
  qrBlock: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 16,
    marginTop: 16,
    paddingTop: 10,
    borderTopWidth: 0.5,
    borderTopColor: "#dde1e6",
  },
  qrInfo: { flexGrow: 1, paddingRight: 10 },
  qrTitle: { fontSize: 10, fontWeight: 700, marginBottom: 3 },
  qrUrl: { fontSize: 7, color: "#4a5058", marginTop: 2 },
  qrHint: { fontSize: 8, color: "#4a5058", marginTop: 4 },
  qrMissing: { fontSize: 8, color: "#6b7280" },
  qrImage: { width: 94, height: 94 },
  termsPageHeader: { marginBottom: 14 },
  termsPageTitle: { fontSize: 16, fontWeight: 700, marginBottom: 3 },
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

function tableHeader() {
  return (
    <View style={styles.tableHeader} fixed>
      <Text style={[styles.cell, styles.cellNumber, styles.headText]}>№</Text>
      <Text style={[styles.cell, styles.cellName, styles.headText]}>
        Наименование
      </Text>
      <Text style={[styles.cell, styles.cellUnit, styles.headText]}>Ед.</Text>
      <Text style={[styles.cell, styles.cellQuantity, styles.headText]}>
        Кол-во
      </Text>
      <Text style={[styles.cell, styles.cellPrice, styles.headText]}>Цена</Text>
      <Text style={[styles.cell, styles.cellSum, styles.headText]}>Сумма</Text>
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
          <Text style={styles.contractorName}>{contractor.name}</Text>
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
          `Страница ${pageNumber} из ${totalPages}`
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
      <Text style={styles.blockTitle}>Контакты</Text>
      {lines.length === 0 ? (
        <Text style={styles.emptyTerms}>Контакты не заполнены.</Text>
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
  const subtitle = [
    view.number ? `№ ${view.number}` : null,
    view.documentDateLabel ? `от ${view.documentDateLabel}` : null,
    view.validUntilLabel ? `действует до ${view.validUntilLabel}` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const pageTwoSubtitle = [
    view.title,
    view.number ? `№ ${view.number}` : null,
    view.documentDateLabel ? `от ${view.documentDateLabel}` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");

  return (
    <Document
      title={view.title}
      author={view.contractor.name ?? "Смета"}
      language="ru-RU"
    >
      <Page size="A4" style={styles.page} wrap>
        {view.hasContractor ? <ContractorHeader view={view} /> : null}

        <View style={styles.titleBlock}>
          <Text style={styles.title}>{view.title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          {view.approvalLabel ? (
            <Text style={styles.approval}>{view.approvalLabel}</Text>
          ) : null}
        </View>

        <View style={styles.infoGrid}>
          <View style={styles.infoColumn}>
            {view.clientName ? (
              <InfoRow label="Заказчик" value={view.clientName} />
            ) : null}
            {view.clientPhone ? (
              <InfoRow label="Телефон" value={view.clientPhone} />
            ) : null}
          </View>
          <View style={styles.infoColumn}>
            {view.objectName ? (
              <InfoRow label="Объект" value={view.objectName} />
            ) : null}
            {view.address ? (
              <InfoRow label="Адрес" value={view.address} />
            ) : null}
          </View>
        </View>

        {view.hasSections ? (
          <View>
            {tableHeader()}
            {view.sections.map((section) => (
              <View key={section.number}>
                <View style={styles.sectionRow} minPresenceAhead={36}>
                  <Text style={styles.sectionTitle}>
                    {section.number}. {section.title}
                  </Text>
                </View>
                {section.items.length === 0 ? (
                  <Text style={styles.emptySection}>Позиции не добавлены.</Text>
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
                  <Text style={[styles.cell, styles.cellName, styles.headText]}>
                    Итого по разделу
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
            В смете пока нет разделов и позиций.
          </Text>
        )}

        <View style={styles.totals} wrap={false}>
          {view.adjustment ? (
            <View style={styles.totalRow}>
              <Text style={styles.totalLabel}>Подытог</Text>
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
            <Text style={styles.grandLabel}>Итого</Text>
            <Text style={styles.grandValue}>{view.totalLabel}</Text>
          </View>
        </View>

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>Согласование онлайн</Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>
                  Откройте смету по QR или ссылке: там можно согласовать
                  документ с телефона.
                </Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>
                Ссылка для согласования не создана — QR появится после её
                выпуска в редакторе.
              </Text>
            )}
            {view.validUntilLabel ? (
              <Text style={styles.qrHint}>
                Предложение действует до {view.validUntilLabel}.
              </Text>
            ) : null}
          </View>
          {view.share ? (
            <Image src={view.share.qrDataUrl} style={styles.qrImage} />
          ) : null}
        </View>

        {view.note ? (
          <View style={styles.noteBlock} wrap={false}>
            <Text style={styles.noteTitle}>Примечание</Text>
            <Text style={styles.noteText}>{view.note}</Text>
          </View>
        ) : null}

        <DocumentFooter view={view} />
      </Page>

      <Page size="A4" style={styles.page} wrap>
        <View style={styles.termsPageHeader} wrap={false}>
          <Text style={styles.termsPageTitle}>Условия и реквизиты</Text>
          <Text style={styles.subtitle}>{pageTwoSubtitle}</Text>
          {view.approvalLabel ? (
            <Text style={styles.approval}>{view.approvalLabel}</Text>
          ) : null}
        </View>

        <Text style={styles.blockTitle}>Условия</Text>
        {view.hasTerms ? (
          view.terms.map((term) => (
            <View style={styles.termsGroup} key={term.field}>
              <Text style={styles.termsLabel}>{term.label}</Text>
              <Text style={styles.termsText}>{term.text}</Text>
            </View>
          ))
        ) : (
          <Text style={styles.emptyTerms}>
            Условия не заполнены. Добавьте их в профиле исполнителя или в смете
            — они появятся на этой странице.
          </Text>
        )}

        {view.hasRequisites ? (
          <>
            <Text style={styles.blockTitle}>Реквизиты исполнителя</Text>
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
            <Text style={styles.signOffLine}>Подпись исполнителя</Text>
          </View>
          <View style={styles.signOffItem}>
            {view.stamp ? (
              <Image src={view.stamp} style={styles.signOffImage} />
            ) : null}
            <Text style={styles.signOffLine}>Печать</Text>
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
  return renderToBuffer(<EstimatePdfDocument view={view} />);
}
