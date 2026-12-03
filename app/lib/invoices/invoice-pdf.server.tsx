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
import { SERVICE_ATTRIBUTION } from "../estimates/pdf-view";
import type { InvoicePdfView } from "./invoice-pdf-view";

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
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
  sellerName: { fontSize: 12, fontWeight: 700 },
  sellerLine: { fontSize: 8, color: "#4a5058", marginTop: 2 },
  titleBlock: { marginBottom: 16 },
  title: { fontSize: 20, fontWeight: 700, marginBottom: 4 },
  subtitle: { fontSize: 10, color: "#4a5058" },
  status: { fontSize: 10, fontWeight: 700, marginTop: 6 },
  canceled: { color: "#b42318" },
  infoGrid: { flexDirection: "row", marginBottom: 12 },
  infoColumn: { width: "50%", paddingRight: 14 },
  infoLabel: { fontSize: 8, color: "#6b7280", marginBottom: 2 },
  infoValue: { fontSize: 10, fontWeight: 500, marginBottom: 6 },
  blockTitle: {
    fontSize: 11,
    fontWeight: 700,
    marginTop: 12,
    marginBottom: 6,
    paddingBottom: 3,
    borderBottomWidth: 0.5,
    borderBottomColor: "#c9ced6",
  },
  purpose: { fontSize: 10, marginBottom: 6 },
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
  amountLabel: { fontSize: 11, fontWeight: 700 },
  amountValue: { fontSize: 15, fontWeight: 700 },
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
  qrTitle: { fontSize: 10, fontWeight: 700, marginBottom: 3 },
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
  const basis = [
    "Смета «" + view.basis.title + "»",
    view.basis.number ? "№ " + view.basis.number : null,
    view.basis.documentDateLabel ? "от " + view.basis.documentDateLabel : null,
    view.basis.revisionNumber ? "версия № " + view.basis.revisionNumber : null,
    "вариант: " + view.basis.variantLabel,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");

  return (
    <Document
      title={"Счёт № " + view.number}
      author={view.brand?.name ?? view.seller.name ?? "Смета"}
      language="ru-RU"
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
            style={[
              styles.title,
              view.brand?.accentColor
                ? { color: view.brand.accentColor }
                : undefined,
            ]}
          >
            Счёт на оплату
          </Text>
          <Text style={styles.subtitle}>
            № {view.number} от {view.documentDateLabel}
          </Text>
          <Text style={[styles.status, view.canceled ? styles.canceled : {}]}>
            Статус: {view.statusLabel}
          </Text>
        </View>

        <View style={styles.infoGrid}>
          <View style={styles.infoColumn}>
            <InfoBlock
              label="Поставщик"
              lines={[view.seller.name, view.address]}
            />
          </View>
          <View style={styles.infoColumn}>
            <InfoBlock
              label="Покупатель"
              lines={[view.buyer.name, view.buyer.phone, view.objectName]}
            />
          </View>
        </View>

        <Text style={styles.blockTitle}>Назначение платежа</Text>
        <Text style={styles.purpose}>{view.purpose}</Text>
        <Text style={styles.basisText}>Основание: {basis}</Text>

        <View
          style={[
            styles.amountTable,
            view.brand?.accentColor
              ? {
                  borderTopColor: view.brand.accentColor,
                  borderBottomColor: view.brand.accentColor,
                }
              : undefined,
          ]}
          wrap={false}
        >
          <Text style={styles.amountLabel}>Сумма к оплате</Text>
          <Text style={styles.amountValue}>{view.amountLabel}</Text>
        </View>

        {view.seller.requisites.length > 0 ? (
          <>
            <Text style={styles.blockTitle}>Реквизиты исполнителя</Text>
            {view.seller.requisites.map((item) => (
              <View style={styles.requisitesRow} key={item.label}>
                <Text style={styles.requisitesLabel}>{item.label}</Text>
                <Text style={styles.requisitesValue}>{item.value}</Text>
              </View>
            ))}
          </>
        ) : null}

        <View style={styles.paymentNote} wrap={false}>
          <Text style={styles.paymentNoteTitle}>Порядок оплаты</Text>
          <Text style={styles.paymentNoteText}>
            Оплата переводом на расчётный счёт исполнителя по реквизитам выше.
            Онлайн-оплата пока не подключена: QR ведёт на страницу сметы, а не
            на платёжную форму.
          </Text>
        </View>

        <View style={styles.qrBlock} wrap={false}>
          <View style={styles.qrInfo}>
            <Text style={styles.qrTitle}>Смета онлайн</Text>
            {view.share ? (
              <>
                <Text style={styles.qrHint}>
                  Откройте страницу сметы по QR или ссылке, чтобы проверить
                  состав и реквизиты.
                </Text>
                <Text style={styles.qrUrl}>{view.share.url}</Text>
              </>
            ) : (
              <Text style={styles.qrMissing}>
                Ссылка на смету отозвана — QR появится после выпуска новой
                ссылки в редакторе.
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

/** Render the invoice view model into the PDF bytes the route streams. */
export function renderInvoicePdf(view: InvoicePdfView): Promise<Buffer> {
  return renderToBuffer(<InvoicePdfDocument view={view} />);
}
