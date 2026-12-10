import {
  Document,
  Image,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";

import { PDF_FONT_FAMILY } from "../pdf/pdf-fonts.server";
import { pdfSafeText } from "../pdf/pdf-safe-text";
import { SERVICE_ATTRIBUTION } from "../estimates/pdf-view";
import type { ContractPdfView } from "./contract-pdf-view";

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
  logo: { width: 120, height: 52, objectFit: "contain" },
  sellerName: { fontSize: 12, lineHeight: 1.3, fontWeight: 700 },
  sellerLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 14 },
  title: { fontSize: 18, lineHeight: 1.25, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 9, color: "#4a5058" },
  status: { fontSize: 10, lineHeight: 1.35, fontWeight: 700, marginTop: 5 },
  statusGreen: { color: "#067647" },
  statusRed: { color: "#b42318" },
  parties: { flexDirection: "row", marginBottom: 12, gap: 18 },
  party: { flexGrow: 1 },
  partyLabel: { fontSize: 8, color: "#6b7280", marginBottom: 2 },
  partyName: {
    fontSize: 10,
    lineHeight: 1.35,
    fontWeight: 700,
    marginBottom: 2,
  },
  partyLine: { fontSize: 8, color: "#4a5058", marginTop: 1 },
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
  paragraph: { fontSize: 9, marginBottom: 3 },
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
  cellName: { width: "74%" },
  cellSum: { width: "26%", textAlign: "right" },
  headText: { fontWeight: 700 },
  amountBlock: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 12,
    paddingVertical: 9,
    paddingHorizontal: 10,
    backgroundColor: "#eef0f2",
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderColor: "#c9ced6",
  },
  amountLabel: { fontSize: 11, lineHeight: 1.3, fontWeight: 700 },
  amountValue: { fontSize: 14, lineHeight: 1.25, fontWeight: 700 },
  term: { marginBottom: 6 },
  termLabel: { fontWeight: 700, marginBottom: 1 },
  termText: { color: "#4a5058" },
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
  signImages: { flexDirection: "row", alignItems: "flex-end", gap: 8 },
  signImage: {
    height: 46,
    width: 120,
    objectFit: "contain",
    marginBottom: 3,
  },
  stampImage: {
    height: 60,
    width: 60,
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
  evidence: {
    marginTop: 12,
    padding: 9,
    borderWidth: 0.5,
    borderColor: "#c9ced6",
    backgroundColor: "#f8f9fa",
  },
  evidenceTitle: { fontWeight: 700, marginBottom: 3 },
  evidenceRow: { flexDirection: "row", marginBottom: 2 },
  evidenceLabel: { width: 96, color: "#6b7280", fontSize: 7 },
  evidenceValue: { flexGrow: 1, fontSize: 7, fontWeight: 500 },
  termination: {
    marginTop: 10,
    padding: 9,
    borderWidth: 0.5,
    borderColor: "#f5c2c0",
    backgroundColor: "#fef3f2",
  },
  terminationTitle: { fontWeight: 700, color: "#b42318", marginBottom: 2 },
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
  qrImage: { width: 86, height: 86 },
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

function EvidenceRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.evidenceRow}>
      <Text style={styles.evidenceLabel}>{label}</Text>
      <Text style={styles.evidenceValue}>{value}</Text>
    </View>
  );
}

function ContractPdfDocument({ view }: { view: ContractPdfView }) {
  const statusStyle =
    view.status === "signed"
      ? styles.statusGreen
      : view.status === "terminated"
        ? styles.statusRed
        : undefined;

  return (
    <Document
      title={"Договор подряда № " + view.number}
      author={view.brand?.name ?? view.seller.name}
      language="ru-RU"
    >
      <Page size="A4" style={styles.page} wrap>
        <View style={styles.header} wrap={false}>
          <View style={styles.seller}>
            {view.brand?.logo ? (
              <Image src={view.brand.logo} style={styles.logo} />
            ) : null}
            <Text style={styles.sellerName}>
              {view.brand?.name ?? view.seller.name}
            </Text>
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
            style={[
              styles.title,
              view.brand?.accentColor ? { color: view.brand.accentColor } : {},
            ]}
          >
            Договор подряда
          </Text>
          <Text style={styles.subtitle}>
            № {view.number} от {view.documentDateLabel}
          </Text>
          <Text style={[styles.status, statusStyle ?? {}]}>
            Статус: {view.statusLabel}
          </Text>
          <Text style={styles.subtitle}>{view.basisLabel}</Text>
        </View>

        <View style={styles.parties}>
          <View style={styles.party}>
            <Text style={styles.partyLabel}>Исполнитель</Text>
            <Text style={styles.partyName}>{view.seller.name}</Text>
            {view.seller.address ? (
              <Text style={styles.partyLine}>{view.seller.address}</Text>
            ) : null}
            {view.seller.phone ? (
              <Text style={styles.partyLine}>{view.seller.phone}</Text>
            ) : null}
            {view.seller.email ? (
              <Text style={styles.partyLine}>{view.seller.email}</Text>
            ) : null}
          </View>
          <View style={styles.party}>
            <Text style={styles.partyLabel}>Заказчик</Text>
            <Text style={styles.partyName}>{view.buyer.name}</Text>
            <Text style={styles.partyLine}>{view.buyer.phone}</Text>
            {view.estimate.objectName ? (
              <Text style={styles.partyLine}>
                Объект: {view.estimate.objectName}
              </Text>
            ) : null}
            {view.estimate.address ? (
              <Text style={styles.partyLine}>{view.estimate.address}</Text>
            ) : null}
          </View>
        </View>

        <Text style={styles.blockTitle}>1. Предмет договора</Text>
        <Text style={styles.paragraph}>{view.subject}.</Text>
        <Text style={styles.paragraph}>
          Исполнитель выполняет работы, а заказчик принимает и оплачивает их в
          порядке и на условиях настоящего договора. Состав и объём работ
          приведены в смете, которая является неотъемлемой частью договора.
        </Text>

        {view.sections.length > 0 ? (
          <>
            <View style={styles.tableHeader} wrap={false}>
              <Text style={[styles.cell, styles.cellName, styles.headText]}>
                Раздел работ
              </Text>
              <Text style={[styles.cell, styles.cellSum, styles.headText]}>
                Сумма
              </Text>
            </View>
            {view.sections.map((section) => (
              <View style={styles.row} key={section.title} wrap={false}>
                <Text style={[styles.cell, styles.cellName]}>
                  {section.title}
                </Text>
                <Text style={[styles.cell, styles.cellSum]}>
                  {section.totalLabel}
                </Text>
              </View>
            ))}
          </>
        ) : null}

        <Text style={styles.blockTitle}>
          2. Стоимость работ и порядок оплаты
        </Text>
        <View style={styles.amountBlock} wrap={false}>
          <Text style={styles.amountLabel}>Общая стоимость работ</Text>
          <Text
            style={[
              styles.amountValue,
              view.brand?.accentColor ? { color: view.brand.accentColor } : {},
            ]}
          >
            {view.amountLabel}
          </Text>
        </View>
        <Text style={styles.paragraph}>
          Вариант бюджета: {view.estimate.variantLabel}. Сумма включает работы и
          материалы, перечисленные в смете.
        </Text>
        {view.terms
          .filter((term) => term.field === "termsPayment")
          .map((term) => (
            <Text style={styles.paragraph} key={term.field}>
              {term.text}
            </Text>
          ))}

        <Text style={styles.blockTitle}>
          3. Сроки, гарантия и прочие условия
        </Text>
        {view.terms.filter((term) => term.field !== "termsPayment").length ===
        0 ? (
          <Text style={styles.paragraph}>
            Сроки и порядок приёмки стороны согласуют в смете и переписке.
          </Text>
        ) : (
          view.terms
            .filter((term) => term.field !== "termsPayment")
            .map((term) => (
              <View style={styles.term} key={term.field} wrap={false}>
                <Text style={styles.termLabel}>{term.label}</Text>
                <Text style={styles.termText}>{term.text}</Text>
              </View>
            ))
        )}

        {view.seller.requisites.length > 0 ? (
          <>
            <Text style={styles.blockTitle}>4. Реквизиты исполнителя</Text>
            {view.seller.requisites.map((item) => (
              <View style={styles.requisitesRow} key={item.label}>
                <Text style={styles.requisitesLabel}>{item.label}</Text>
                <Text style={styles.requisitesValue}>{item.value}</Text>
              </View>
            ))}
          </>
        ) : null}

        <Text style={styles.blockTitle}>5. Подписи сторон</Text>
        <View style={styles.signOff} wrap={false}>
          <View style={styles.signOffItem}>
            <View style={styles.signImages}>
              {view.seller.signature ? (
                <Image src={view.seller.signature} style={styles.signImage} />
              ) : null}
              {view.seller.stamp ? (
                <Image src={view.seller.stamp} style={styles.stampImage} />
              ) : null}
            </View>
            <Text style={styles.signOffLine}>
              Исполнитель: {view.seller.name}
            </Text>
          </View>
          <View style={styles.signOffItem}>
            <Text style={styles.partyName}>{view.buyer.name}</Text>
            <Text style={styles.signOffLine}>
              Заказчик{view.signature ? " (простая электронная подпись)" : ""}
            </Text>
          </View>
        </View>

        {view.signature ? (
          <View style={styles.evidence} wrap={false}>
            <Text style={styles.evidenceTitle}>
              Подписан простой электронной подписью
            </Text>
            <EvidenceRow label="Подписал" value={view.signature.name} />
            <EvidenceRow label="Телефон" value={view.signature.phone} />
            {view.signature.email ? (
              <EvidenceRow label="Email" value={view.signature.email} />
            ) : null}
            <EvidenceRow label="Способ" value={view.signature.methodLabel} />
            <EvidenceRow
              label="Дата и время"
              value={view.signature.signedAtLabel}
            />
            <EvidenceRow
              label="IP-адрес"
              value={view.signature.ipAddress ?? "не определён"}
            />
            <EvidenceRow
              label="Браузер"
              value={view.signature.userAgent ?? "не передан"}
            />
            <EvidenceRow
              label="Версия согласия"
              value={view.signature.consentVersion}
            />
            <EvidenceRow
              label="Версия документа"
              value={"№ " + view.estimate.revisionNumber}
            />
            <EvidenceRow
              label="SHA-256 документа"
              value={view.signature.documentHash}
            />
            {view.signature.signatureHash ? (
              <EvidenceRow
                label="SHA-256 подписи"
                value={view.signature.signatureHash}
              />
            ) : null}
          </View>
        ) : null}

        {view.termination ? (
          <View style={styles.termination} wrap={false}>
            <Text style={styles.terminationTitle}>
              Договор расторгнут {view.termination.terminatedAtLabel}
            </Text>
            <Text style={styles.paragraph}>
              Причина: {view.termination.reason}
            </Text>
            {view.signature ? (
              <Text style={styles.paragraph}>
                Подпись заказчика и доказательства, зафиксированные при
                подписании, сохранены без изменений.
              </Text>
            ) : null}
          </View>
        ) : null}

        {view.signature ? null : (
          <View style={styles.evidence} wrap={false}>
            <Text style={styles.evidenceTitle}>
              Отпечаток документа (SHA-256)
            </Text>
            <Text style={styles.evidenceValue}>{view.contentHash}</Text>
          </View>
        )}

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>Договор и смета онлайн</Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>
                  Откройте страницу по QR или ссылке, чтобы проверить договор,
                  смету и отметку о подписи.
                </Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>
                Ссылка отозвана — QR появится после выпуска новой ссылки в
                редакторе.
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
              "Страница " + pageNumber + " из " + totalPages
            }
          />
        </View>
      </Page>
    </Document>
  );
}

/** Render the contract view model into the PDF bytes the route streams. */
export function renderContractPdf(view: ContractPdfView): Promise<Buffer> {
  return renderToBuffer(<ContractPdfDocument view={pdfSafeText(view)} />);
}
