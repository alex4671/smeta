import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Container,
  Divider,
  Grid,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import IconPlus from "@tabler/icons-react/icons/IconPlus";
import IconTrash from "@tabler/icons-react/icons/IconTrash";
import { useEffect, useRef, useState } from "react";
import { Link, useFetcher, useNavigate } from "react-router";

import {
  serializeDemoDraft,
  type DemoDraft,
  type DemoDraftItem,
  type DemoDraftSection,
} from "../../lib/demo/draft";
import {
  clearDemoDraft,
  readDemoDraft,
  writeDemoDraft,
} from "../../lib/demo/storage";
import {
  computeEstimateDocument,
  lineTotalMinor,
} from "../../lib/estimates/totals";
import {
  formatRub,
  formatRublesInput,
  parseRubMinor,
} from "../../lib/utils/money";
import {
  formatQuantityMilli,
  parseQuantityMilli,
} from "../../lib/utils/quantity";

type ConversionKind = "save" | "share" | "pdf";

type DemoActionData =
  | { ok: true; estimateId: string }
  | { ok: false; error: string };

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

const CONVERSION_COPY: Record<
  ConversionKind,
  { title: string; description: string; cta: string }
> = {
  save: {
    title: "Сохраните смету после входа",
    description:
      "Чтобы сохранить смету и вернуться к ней с другого устройства, нужен аккаунт.",
    cta: "Сохранить смету",
  },
  share: {
    title: "Отправьте смету после входа",
    description:
      "Ссылка для заказчика создаётся для сохранённой сметы: её можно отозвать и открыть с телефона.",
    cta: "Отправить заказчику",
  },
  pdf: {
    title: "Скачайте PDF после входа",
    description:
      "PDF собирается на сервере из сохранённой сметы — с реквизитами, разделами и итогом.",
    cta: "Скачать PDF",
  },
};

function totalOf(sections: readonly DemoDraftSection[]): number | null {
  try {
    return computeEstimateDocument(
      sections.map((section) => ({
        items: section.items.map((item) => ({
          quantityMilli: item.quantityMilli,
          unitPriceMinor: item.unitPriceMinor,
        })),
      })),
    ).totalMinor;
  } catch {
    return null;
  }
}

export function DemoEditor({
  initialDraft,
  signedIn,
}: {
  initialDraft: DemoDraft;
  signedIn: boolean;
}) {
  const [draft, setDraft] = useState(initialDraft);
  // Restore the browser's own copy after hydration, then keep writing every
  // edit. The page promises that a reload does not lose the work, and the
  // resume card on the dashboard already reads the same key.
  const [restored, setRestored] = useState(false);
  const [conversion, setConversion] = useState<ConversionKind | null>(null);
  const nextId = useRef(0);
  const fetcher = useFetcher<DemoActionData>();
  const navigate = useNavigate();

  /* oxlint-disable react/set-state-in-effect -- restoring the browser's copy
     after hydration is a synchronisation with an external store; doing it
     during render would desync the server markup. */
  useEffect(() => {
    const saved = readDemoDraft();

    if (saved) setDraft(saved);

    setRestored(true);
  }, []);
  /* oxlint-enable react/set-state-in-effect */

  useEffect(() => {
    if (!restored) return;

    writeDemoDraft(draft);
  }, [draft, restored]);

  useEffect(() => {
    const data = fetcher.data;

    if (data?.ok) {
      clearDemoDraft();
      void navigate("/estimates/" + data.estimateId);
    }
  }, [fetcher.data, navigate]);

  const totalMinor = totalOf(draft.sections);
  const totalLabel =
    totalMinor === null ? "Сумма слишком большая" : formatRub(totalMinor);

  const patchDraft = (patch: Partial<DemoDraft>) => {
    setDraft((current) => ({ ...current, ...patch }));
  };

  const patchSection = (
    sectionId: string,
    patch: Partial<DemoDraftSection>,
  ) => {
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId ? { ...section, ...patch } : section,
      ),
    }));
  };

  const patchItem = (
    sectionId: string,
    itemId: string,
    patch: Partial<DemoDraftItem>,
  ) => {
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? {
              ...section,
              items: section.items.map((item) =>
                item.id === itemId ? { ...item, ...patch } : item,
              ),
            }
          : section,
      ),
    }));
  };

  const addItem = (sectionId: string) => {
    nextId.current += 1;

    const item: DemoDraftItem = {
      id: "item-new-" + nextId.current,
      name: "Новая позиция",
      unit: "шт.",
      quantityMilli: 0,
      unitPriceMinor: 0,
    };

    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? { ...section, items: [...section.items, item] }
          : section,
      ),
    }));
  };

  const removeItem = (sectionId: string, itemId: string) => {
    setDraft((current) => ({
      ...current,
      sections: current.sections.map((section) =>
        section.id === sectionId
          ? {
              ...section,
              items: section.items.filter((item) => item.id !== itemId),
            }
          : section,
      ),
    }));
  };

  const changeQuantity = (
    sectionId: string,
    item: DemoDraftItem,
    raw: string,
  ) => {
    const quantityMilli = parseQuantityMilli(raw);

    if (quantityMilli === null) return;

    try {
      lineTotalMinor(quantityMilli, item.unitPriceMinor);
    } catch {
      return;
    }

    patchItem(sectionId, item.id, { quantityMilli });
  };

  const changePrice = (sectionId: string, item: DemoDraftItem, raw: string) => {
    const unitPriceMinor = parseRubMinor(raw);

    if (unitPriceMinor === null) return;

    try {
      lineTotalMinor(item.quantityMilli, unitPriceMinor);
    } catch {
      return;
    }

    patchItem(sectionId, item.id, { unitPriceMinor });
  };

  const beginConversion = (kind: ConversionKind) => {
    writeDemoDraft(draft);
    setConversion(kind);
  };

  const copy = conversion ? CONVERSION_COPY[conversion] : null;
  const saving = fetcher.state !== "idle";

  return (
    <Container size="lg" py={{ base: "lg", sm: 64 }}>
      <Stack gap="lg">
        <Group justify="space-between" align="flex-start" wrap="wrap" gap="md">
          <Stack gap={4} style={{ minWidth: 0 }}>
            <Group gap="xs" wrap="wrap">
              <Title order={1} size="h3" style={{ overflowWrap: "anywhere" }}>
                Демо-редактор сметы
              </Title>
              <Badge variant="light" color="gray">
                Без регистрации
              </Badge>
            </Group>
            <Text c="dimmed" size="sm" maw={720}>
              Это настоящий редактор на примере сметы. Правьте реквизиты,
              количество и цены — итог пересчитывается сразу. Сохранение,
              отправка и PDF доступны после входа.
            </Text>
          </Stack>

          <Group gap="sm" wrap="wrap">
            <Button
              variant="default"
              onClick={() => beginConversion("save")}
              style={{ minHeight: 44 }}
            >
              Сохранить
            </Button>
            <Button
              variant="default"
              onClick={() => beginConversion("share")}
              style={{ minHeight: 44 }}
            >
              Отправить
            </Button>
            <Button
              onClick={() => beginConversion("pdf")}
              style={{ minHeight: 44 }}
            >
              Скачать PDF
            </Button>
          </Group>
        </Group>

        <Alert variant="light" color="gray" title="Что можно сделать в демо">
          Меняйте реквизиты, добавляйте и удаляйте позиции, количество и цены.
          Демо-смета хранится только в этом браузере и не попадает в базу, пока
          вы не войдёте и не сохраните её.
        </Alert>

        <Paper withBorder p="md" radius="md">
          <Group justify="space-between" gap="md" wrap="wrap">
            <Stack gap={0}>
              <Text size="sm" c="dimmed">
                Итого по смете
              </Text>
              <Text
                component="output"
                aria-label="Итого по смете"
                fw={700}
                size="xl"
                style={{ overflowWrap: "anywhere" }}
              >
                {totalLabel}
              </Text>
            </Stack>
            <Text size="sm" c="dimmed" maw={360}>
              Суммы считает тот же модуль, что и в платном редакторе: копейки не
              теряются, скидка и наценка применяются один раз.
            </Text>
          </Group>
        </Paper>

        <Paper withBorder p="md" radius="md">
          <Stack gap="md">
            <Stack gap={2}>
              <Title order={2} size="h5">
                Реквизиты документа
              </Title>
              <Text size="sm" c="dimmed">
                Заполните как в настоящей смете — эти поля перейдут в PDF после
                входа.
              </Text>
            </Stack>

            <TextInput
              label="Название сметы"
              value={draft.title}
              onChange={(event) =>
                patchDraft({ title: event.currentTarget.value })
              }
              styles={TOUCH_INPUT}
            />

            <Grid gap="md">
              <Grid.Col span={{ base: 12, sm: 6 }}>
                <TextInput
                  label="Номер"
                  value={draft.number ?? ""}
                  onChange={(event) =>
                    patchDraft({ number: event.currentTarget.value })
                  }
                  placeholder="12/2026"
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6 }}>
                <TextInput
                  label="Заказчик"
                  value={draft.clientName ?? ""}
                  onChange={(event) =>
                    patchDraft({ clientName: event.currentTarget.value })
                  }
                  placeholder="Имя или организация"
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6 }}>
                <TextInput
                  label="Телефон заказчика"
                  type="tel"
                  inputMode="tel"
                  value={draft.clientPhone ?? ""}
                  onChange={(event) =>
                    patchDraft({ clientPhone: event.currentTarget.value })
                  }
                  placeholder="+7 900 000-00-00"
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
              <Grid.Col span={{ base: 12, sm: 6 }}>
                <TextInput
                  label="Объект"
                  value={draft.objectName ?? ""}
                  onChange={(event) =>
                    patchDraft({ objectName: event.currentTarget.value })
                  }
                  placeholder="Квартира, офис, дом"
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
              <Grid.Col span={12}>
                <TextInput
                  label="Адрес"
                  value={draft.address ?? ""}
                  onChange={(event) =>
                    patchDraft({ address: event.currentTarget.value })
                  }
                  styles={TOUCH_INPUT}
                />
              </Grid.Col>
              <Grid.Col span={12}>
                <Textarea
                  label="Примечание"
                  value={draft.note ?? ""}
                  onChange={(event) =>
                    patchDraft({ note: event.currentTarget.value })
                  }
                  autosize
                  minRows={2}
                  maxRows={5}
                  styles={{ input: { minHeight: 44 } }}
                />
              </Grid.Col>
            </Grid>
          </Stack>
        </Paper>

        {draft.sections.map((section, sectionIndex) => {
          const sectionTotal = totalOf([section]);
          const sectionLabel =
            sectionTotal === null ? "—" : formatRub(sectionTotal);

          return (
            <Paper withBorder p="md" radius="md" key={section.id}>
              <Stack gap="md">
                <Group justify="space-between" gap="sm" wrap="wrap">
                  <TextInput
                    aria-label={"Раздел " + (sectionIndex + 1)}
                    value={section.title}
                    onChange={(event) =>
                      patchSection(section.id, {
                        title: event.currentTarget.value,
                      })
                    }
                    styles={TOUCH_INPUT}
                    style={{ flex: 1, minWidth: 220 }}
                  />
                  <Text fw={600} style={{ whiteSpace: "nowrap" }}>
                    Итого: {sectionLabel}
                  </Text>
                </Group>

                {section.items.length === 0 ? (
                  <Text size="sm" c="dimmed">
                    В разделе пока нет позиций.
                  </Text>
                ) : (
                  <Stack gap="sm">
                    {section.items.map((item, itemIndex) => {
                      let lineLabel = "—";

                      try {
                        lineLabel = formatRub(
                          lineTotalMinor(
                            item.quantityMilli,
                            item.unitPriceMinor,
                          ),
                        );
                      } catch {
                        lineLabel = "—";
                      }

                      return (
                        <Paper withBorder p="sm" radius="sm" key={item.id}>
                          <Stack gap="sm">
                            <Group justify="space-between" gap="xs" wrap="wrap">
                              <Text size="xs" c="dimmed">
                                Позиция {itemIndex + 1}
                              </Text>
                              <ActionIcon
                                variant="subtle"
                                color="red"
                                size="lg"
                                aria-label="Удалить позицию"
                                title="Удалить позицию"
                                onClick={() => removeItem(section.id, item.id)}
                                style={{ minHeight: 44, minWidth: 44 }}
                              >
                                <IconTrash size={18} stroke={2} />
                              </ActionIcon>
                            </Group>

                            <Grid gap="sm" align="end">
                              <Grid.Col span={{ base: 12, sm: 4 }}>
                                <TextInput
                                  label="Название"
                                  defaultValue={item.name}
                                  onChange={(event) =>
                                    patchItem(section.id, item.id, {
                                      name: event.currentTarget.value,
                                    })
                                  }
                                  styles={TOUCH_INPUT}
                                />
                              </Grid.Col>
                              <Grid.Col span={{ base: 12, sm: 2 }}>
                                <TextInput
                                  label="Единица"
                                  defaultValue={item.unit}
                                  onChange={(event) =>
                                    patchItem(section.id, item.id, {
                                      unit: event.currentTarget.value,
                                    })
                                  }
                                  styles={TOUCH_INPUT}
                                />
                              </Grid.Col>
                              <Grid.Col span={{ base: 6, sm: 2 }}>
                                <TextInput
                                  label="Количество"
                                  inputMode="decimal"
                                  defaultValue={formatQuantityMilli(
                                    item.quantityMilli,
                                  )}
                                  onChange={(event) =>
                                    changeQuantity(
                                      section.id,
                                      item,
                                      event.currentTarget.value,
                                    )
                                  }
                                  styles={TOUCH_INPUT}
                                />
                              </Grid.Col>
                              <Grid.Col span={{ base: 6, sm: 2 }}>
                                <TextInput
                                  label="Цена, ₽"
                                  inputMode="decimal"
                                  defaultValue={formatRublesInput(
                                    item.unitPriceMinor,
                                  )}
                                  onChange={(event) =>
                                    changePrice(
                                      section.id,
                                      item,
                                      event.currentTarget.value,
                                    )
                                  }
                                  styles={TOUCH_INPUT}
                                />
                              </Grid.Col>
                              <Grid.Col span={{ base: 12, sm: 2 }}>
                                <Stack gap={4}>
                                  <Text size="sm" fw={500}>
                                    Сумма
                                  </Text>
                                  <Text
                                    fw={600}
                                    style={{ overflowWrap: "anywhere" }}
                                  >
                                    {lineLabel}
                                  </Text>
                                </Stack>
                              </Grid.Col>
                            </Grid>
                          </Stack>
                        </Paper>
                      );
                    })}
                  </Stack>
                )}

                <Group>
                  <Button
                    variant="default"
                    leftSection={<IconPlus size={18} stroke={2} />}
                    onClick={() => addItem(section.id)}
                    style={{ minHeight: 44 }}
                  >
                    Добавить позицию
                  </Button>
                </Group>
              </Stack>
            </Paper>
          );
        })}

        <Paper withBorder p={{ base: "md", sm: "lg" }} radius="md">
          <Stack gap="md" align="flex-start">
            <Title order={2} size="h5">
              Готовы сохранить смету?
            </Title>
            <Text size="sm" c="dimmed" maw={640}>
              Сохранение, ссылка заказчику и PDF — после входа. Демо останется в
              этом браузере: после регистрации вы создадите смету в один клик,
              без повторного ввода.
            </Text>
            <Group gap="sm" wrap="wrap">
              <Button
                component={Link}
                to="/signup?demo=1"
                onClick={() => writeDemoDraft(draft)}
                style={{ minHeight: 44 }}
              >
                Создать аккаунт
              </Button>
              <Button
                component={Link}
                to="/login?demo=1"
                variant="default"
                onClick={() => writeDemoDraft(draft)}
                style={{ minHeight: 44 }}
              >
                Войти
              </Button>
            </Group>
          </Stack>
        </Paper>
      </Stack>

      <Modal
        opened={conversion !== null}
        onClose={() => setConversion(null)}
        title={copy?.title ?? "Сохранение сметы"}
        centered
      >
        <Stack gap="md">
          {copy ? (
            <Text size="sm" c="dimmed">
              {copy.description}
            </Text>
          ) : null}

          {signedIn ? (
            <>
              <Text size="sm">
                Вы уже вошли. Сохраним демо в ваши сметы — дальше можно сразу
                отправить ссылку или скачать PDF из редактора.
              </Text>
              <fetcher.Form
                method="post"
                action="/demo"
                onSubmit={() => writeDemoDraft(draft)}
              >
                <input type="hidden" name="intent" value="save-demo" />
                <input
                  type="hidden"
                  name="payload"
                  value={serializeDemoDraft(draft)}
                />
                <Button type="submit" loading={saving} fullWidth>
                  {copy?.cta ?? "Сохранить смету"}
                </Button>
              </fetcher.Form>
            </>
          ) : (
            <>
              <Text size="sm">
                Чтобы сохранить, отправить или скачать PDF, нужен аккаунт. Демо
                останется в этом браузере, и после входа вы создадите его в один
                клик — вводить заново не нужно.
              </Text>
              <Group gap="sm" grow>
                <Button
                  component={Link}
                  to="/signup?demo=1"
                  onClick={() => setConversion(null)}
                >
                  Создать аккаунт
                </Button>
                <Button
                  component={Link}
                  to="/login?demo=1"
                  variant="default"
                  onClick={() => setConversion(null)}
                >
                  Войти
                </Button>
              </Group>
            </>
          )}

          {fetcher.data && !fetcher.data.ok ? (
            <Alert color="red" variant="light">
              {fetcher.data.error}
            </Alert>
          ) : null}

          <Divider />
          <Text size="xs" c="dimmed">
            Карта не нужна. На бесплатном тарифе доступно три сметы.
          </Text>
        </Stack>
      </Modal>
    </Container>
  );
}
