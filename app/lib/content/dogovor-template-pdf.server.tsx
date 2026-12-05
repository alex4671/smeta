import {
  Document,
  Page,
  StyleSheet,
  Text,
  View,
  renderToBuffer,
} from "@react-pdf/renderer";

import { PDF_FONT_FAMILY } from "../pdf/pdf-fonts.server";

/**
 * The fill-in contract behind /shablony/dogovor-podryada. It is a template,
 * not legal advice: every party-specific value is a blank line and the page
 * tells the reader to have it checked for their legal form and region.
 */
export const DOGOVOR_TEMPLATE_PDF_PATH =
  "public/templates/dogovor-podryada.pdf";

const styles = StyleSheet.create({
  page: {
    fontFamily: PDF_FONT_FAMILY,
    fontSize: 9,
    color: "#1f2328",
    // @react-pdf inherits lineHeight as resolved points, not as a ratio: this
    // value is computed against fontSize 9 for every descendant, so styles
    // that raise fontSize must set their own lineHeight or they overlap.
    lineHeight: 1.45,
    paddingTop: 42,
    paddingHorizontal: 48,
    paddingBottom: 52,
  },
  title: {
    fontSize: 15,
    lineHeight: 1.25,
    fontWeight: 700,
    textAlign: "center",
    marginBottom: 5,
  },
  subtitle: {
    fontSize: 9,
    textAlign: "center",
    color: "#4a5058",
    marginBottom: 18,
  },
  metaRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 16,
  },
  parties: {
    marginBottom: 14,
    padding: 10,
    borderWidth: 0.5,
    borderColor: "#c9ced6",
    backgroundColor: "#f8f9fa",
  },
  partyRow: { flexDirection: "row", marginBottom: 4 },
  partyLabel: { width: 92, color: "#4a5058" },
  partyValue: { flexGrow: 1 },
  sectionTitle: {
    fontSize: 10,
    lineHeight: 1.35,
    fontWeight: 700,
    marginTop: 10,
    marginBottom: 4,
  },
  paragraph: { marginBottom: 4, textAlign: "justify" },
  listItem: { flexDirection: "row", marginBottom: 3 },
  listNumber: { width: 18, color: "#4a5058" },
  listText: { flexGrow: 1 },
  note: {
    marginTop: 14,
    padding: 8,
    borderWidth: 0.5,
    borderColor: "#c9ced6",
    backgroundColor: "#fff7e6",
    fontSize: 8,
    color: "#4a5058",
  },
  signatures: {
    flexDirection: "row",
    gap: 28,
    marginTop: 28,
  },
  signature: { flexGrow: 1 },
  signatureLine: {
    borderTopWidth: 0.5,
    borderTopColor: "#6b7280",
    paddingTop: 3,
    fontSize: 8,
    color: "#4a5058",
  },
  footer: {
    position: "absolute",
    bottom: 24,
    left: 48,
    right: 48,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7.5,
    color: "#6b7280",
  },
});

function Party({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.partyRow}>
      <Text style={styles.partyLabel}>{label}</Text>
      <Text style={styles.partyValue}>{value}</Text>
    </View>
  );
}

function Section({
  title,
  paragraphs,
  items,
}: {
  title: string;
  paragraphs?: readonly string[];
  items?: readonly string[];
}) {
  return (
    <View>
      <Text style={styles.sectionTitle}>{title}</Text>
      {paragraphs?.map((paragraph) => (
        <Text style={styles.paragraph} key={paragraph}>
          {paragraph}
        </Text>
      ))}
      {items?.map((item, index) => (
        <View style={styles.listItem} key={item}>
          <Text style={styles.listNumber}>{index + 1}.</Text>
          <Text style={styles.listText}>{item}</Text>
        </View>
      ))}
    </View>
  );
}

function DogovorDocument() {
  return (
    <Document
      title="Договор подряда — шаблон"
      author="Редакция «Сметы»"
      language="ru-RU"
    >
      <Page size="A4" style={styles.page} wrap>
        <Text style={styles.title}>ДОГОВОР ПОДРЯДА № ____</Text>
        <Text style={styles.subtitle}>
          Шаблон для ремонта и отделки. Заполните пустые поля под свой объект.
        </Text>

        <View style={styles.metaRow}>
          <Text>г. ______________________</Text>
          <Text>«___» ____________ 20___ г.</Text>
        </View>

        <View style={styles.parties}>
          <Party
            label="Исполнитель"
            value="______________________________________________, ИНН ____________, адрес ______________________________, телефон ____________"
          />
          <Party
            label="Заказчик"
            value="______________________________________________, ИНН ____________, адрес ______________________________, телефон ____________"
          />
          <Party
            label="Объект"
            value="______________________________________________, адрес ______________________________________________"
          />
        </View>

        <Section
          title="1. Предмет договора"
          paragraphs={[
            "1.1. Исполнитель обязуется выполнить ремонтные работы на объекте, указанном выше, а Заказчик — принять результат и оплатить его.",
            "1.2. Перечень работ, объёмы, единицы измерения и цены определяются сметой № ____ от «___» ____________ 20___ г., которая является приложением к договору.",
            "1.3. Работы выполняются из материалов ______________________ (указать: исполнителя, заказчика, часть работ — по-отдельности).",
          ]}
        />

        <Section
          title="2. Сроки"
          paragraphs={[
            "2.1. Начало работ: «___» ____________ 20___ г.",
            "2.2. Окончание работ: «___» ____________ 20___ г.",
            "2.3. Этапы и промежуточные сроки: ______________________________________________.",
            "2.4. Срок продлевается, если заказчик задерживает материалы, доступ на объект или согласование изменений.",
          ]}
        />

        <Section
          title="3. Цена и порядок оплаты"
          paragraphs={[
            "3.1. Цена работ по договору: ____________ ₽ (______________________________________________ рублей).",
            "3.2. Аванс: ____% — ____________ ₽ — до начала работ. Аванс засчитывается в цену договора.",
            "3.3. Этапы оплаты: ______________________________________________.",
            "3.4. Остаток: ____________ ₽ — после подписания акта выполненных работ и приёмки.",
            "3.5. Изменение объёма оформляется новой версией сметы или дополнительным соглашением до начала работ.",
          ]}
        />

        <Section
          title="4. Обязанности сторон"
          items={[
            "Исполнитель выполняет работы по смете, соблюдает сроки и сообщает о скрытых работах и отклонениях.",
            "Заказчик обеспечивает доступ на объект, воду и электричество, согласует изменения и принимает этапы.",
            "Стороны письменно фиксируют изменения объёма, цены и сроков.",
          ]}
        />

        <Section
          title="5. Материалы"
          paragraphs={[
            "5.1. Материалы покупает ______________________. Чеки и накладные передаются другой стороне по запросу.",
            "5.2. Материалы заказчика принимаются по количеству и качеству при передаче. Исполнитель не отвечает за скрытые дефекты материалов.",
            "5.3. Остатки материалов и инструмент возвращаются заказчику по акту.",
          ]}
        />

        <Section
          title="6. Приёмка работ"
          paragraphs={[
            "6.1. Этап закрывается актом выполненных работ. Акт подписывается в течение ____ рабочих дней после уведомления о готовности.",
            "6.2. Замечания передаются письменно с перечнем и сроком устранения.",
            "6.3. Если заказчик не подписал акт и не прислал мотивированные замечания в срок, работы считаются принятыми в объёме акта.",
          ]}
        />

        <Section
          title="7. Ответственность"
          paragraphs={[
            "7.1. Стороны отвечают за неисполнение обязательств в соответствии с законодательством РФ и условиями договора.",
            "7.2. Исполнитель устраняет недостатки, возникшие по его вине, в согласованный срок.",
            "7.3. Споры решаются переговорами, а при недостижении согласия — в порядке, установленном законом.",
          ]}
        />

        <Section
          title="8. Прочие условия"
          paragraphs={[
            "8.1. Договор вступает в силу с подписания и действует до полного исполнения обязательств.",
            "8.2. Договор составлен в двух экземплярах, по одному для каждой стороны.",
            "8.3. Приложения: смета № ____, график платежей, ______________________________________.",
          ]}
        />

        <View style={styles.signatures} wrap={false}>
          <View style={styles.signature}>
            <Text style={styles.signatureLine}>Исполнитель</Text>
          </View>
          <View style={styles.signature}>
            <Text style={styles.signatureLine}>Заказчик</Text>
          </View>
        </View>

        <Text style={styles.note}>
          Это шаблон, а не юридическая консультация. Проверьте текст у юриста
          под свою форму (ИП, самозанятый, ООО) и регион: условия приёмки,
          ответственности и налогов зависят от ситуации. Цены и реквизиты в
          шаблоне — примеры, подставьте свои.
        </Text>

        <View style={styles.footer} fixed>
          <Text>Смета · шаблон договора подряда</Text>
          <Text
            render={({ pageNumber, totalPages }) =>
              "стр. " + pageNumber + " из " + totalPages
            }
          />
        </View>
      </Page>
    </Document>
  );
}

/** Render the template PDF bytes for the generator script. */
export function renderDogovorTemplatePdf(): Promise<Buffer> {
  return renderToBuffer(<DogovorDocument />);
}
