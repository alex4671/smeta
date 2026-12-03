import {
  Alert,
  Badge,
  Button,
  Divider,
  Group,
  NativeSelect,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import { useEffect, useRef } from "react";
import { Form, useFetcher } from "react-router";

import type { EditorActionData } from "../../lib/estimates/editor-types";
import { Notification } from "../Notification";

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

type SummaryView = {
  clientTotalLabel: string;
  planCostLabel: string;
  materialPlanLabel: string;
  factCostLabel: string;
  costLabel: string;
  marginLabel: string;
  marginAbsLabel: string;
  negative: boolean;
  factOverPlan: boolean;
  factVsPlanLabel: string;
};

type FormLine = {
  id: string;
  name: string;
  unit: string;
  variantGroupLabel: string;
  includedInVariant: boolean;
};

type LineView = {
  id: string;
  name: string;
  unit: string;
  variantGroupLabel: string;
  includedInVariant: boolean;
  plannedLabel: string;
  actualLabel: string;
  actualMinor: number;
  varianceLabel: string | null;
  factOverPlan: boolean;
  factUnderPlan: boolean;
};

type ActualView = {
  id: string;
  amountInput: string;
  amountLabel: string;
  spentAtInput: string;
  spentAtLabel: string;
  supplier: string | null;
  comment: string;
  itemLabel: string;
  includedInVariant: boolean;
};

type Props = {
  action: string;
  todayInput: string;
  hasFacts: boolean;
  summary: SummaryView;
  formLines: FormLine[];
  lines: LineView[];
  rows: ActualView[];
};

function Stat({
  label,
  value,
  testId,
  negative,
}: {
  label: string;
  value: string;
  testId: string;
  negative?: boolean;
}) {
  return (
    <Paper withBorder p="sm" radius="md">
      <Stack gap={2}>
        <Text size="xs" c="dimmed">
          {label}
        </Text>
        <Text
          fw={700}
          size="lg"
          c={negative ? "red" : undefined}
          style={{ overflowWrap: "anywhere" }}
        >
          <span data-testid={testId}>{value}</span>
        </Text>
      </Stack>
    </Paper>
  );
}

function NewActualForm({
  action,
  todayInput,
  lines,
}: {
  action: string;
  todayInput: string;
  lines: FormLine[];
}) {
  const fetcher = useFetcher<EditorActionData>();
  const formRef = useRef<HTMLFormElement>(null);
  const error = fetcher.data?.error;

  useEffect(() => {
    if (fetcher.state === "idle" && fetcher.data?.ok && formRef.current) {
      const form = formRef.current;

      form.reset();
      const spentAt = form.querySelector<HTMLInputElement>(
        'input[name="spentAt"]',
      );

      if (spentAt) spentAt.value = todayInput;
    }
  }, [fetcher.state, fetcher.data, todayInput]);

  return (
    <Stack gap="sm">
      <Title order={3} size="h6">
        Записать факт расхода
      </Title>
      <Text size="sm" c="dimmed">
        Сумма, дата, поставщик и комментарий. Факт можно привязать к материалу
        или записать на смету целиком. Больше плана записать можно — это не
        блокирует работу.
      </Text>
      {error ? (
        <Notification
          type="error"
          title="Факт не записан"
          message={error}
          resetKey={fetcher.data}
        />
      ) : null}
      <form
        ref={formRef}
        method="post"
        action={action}
        onSubmit={(event) => {
          event.preventDefault();
          if (formRef.current)
            fetcher.submit(formRef.current, { method: "post" });
        }}
      >
        <input type="hidden" name="intent" value="add-material-fact" />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <NativeSelect
            label="Материал"
            name="itemId"
            defaultValue=""
            data={[
              { value: "", label: "По смете целиком" },
              ...lines.map((line) => ({
                value: line.id,
                label: line.name + (line.unit ? " · " + line.unit : ""),
              })),
            ]}
            styles={TOUCH_INPUT}
          />
          <TextInput
            label="Сумма расхода"
            name="amount"
            inputMode="decimal"
            placeholder="0"
            required
            styles={TOUCH_INPUT}
          />
          <TextInput
            label="Дата расхода"
            name="spentAt"
            type="date"
            defaultValue={todayInput}
            required
            styles={TOUCH_INPUT}
          />
          <TextInput
            label="Поставщик"
            name="supplier"
            placeholder="Необязательно"
            styles={TOUCH_INPUT}
          />
          <Textarea
            label="Комментарий к расходу"
            name="comment"
            autosize
            minRows={1}
            maxRows={3}
            placeholder="Необязательно"
            styles={TOUCH_INPUT}
          />
        </SimpleGrid>
        <Group mt="sm">
          <Button
            type="submit"
            loading={fetcher.state !== "idle"}
            style={{ minHeight: 44 }}
          >
            Записать факт
          </Button>
        </Group>
      </form>
    </Stack>
  );
}

/**
 * The owner's plan-versus-fact block: what materials were expected to cost,
 * what was actually spent, and the margin the two produce. Nothing here is
 * rendered on the public page or in the client PDF.
 */
export function EstimateMaterialFactsPanel({
  action,
  todayInput,
  hasFacts,
  summary,
  formLines,
  lines,
  rows,
}: Props) {
  return (
    <Paper withBorder p="md" radius="md" data-testid="material-facts-panel">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Факт и маржа
          </Title>
          <Text size="sm" c="dimmed">
            Плановая себестоимость берётся из позиций, фактические закупки
            записываются отдельно и не переписывают план. Себестоимость с фактом
            и маржа пересчитываются сразу; отрицательная маржа подсвечивается,
            но работу не блокирует.
          </Text>
        </Stack>

        {hasFacts ? (
          <SimpleGrid cols={{ base: 2, md: 4 }} spacing="sm">
            <Stat
              label="План по материалам"
              value={summary.materialPlanLabel}
              testId="material-facts-plan"
            />
            <Stat
              label="Факт закупок"
              value={summary.factCostLabel}
              testId="material-facts-fact"
            />
            <Stat
              label="Себестоимость с фактом"
              value={summary.costLabel}
              testId="material-facts-cost"
            />
            <Stat
              label="Маржа"
              value={summary.marginLabel}
              testId="material-facts-margin"
              negative={summary.negative}
            />
          </SimpleGrid>
        ) : null}

        {summary.negative ? (
          <Alert
            color="red"
            title="Маржа отрицательная"
            data-testid="margin-negative"
          >
            Фактические расходы больше цены для клиента на{" "}
            {summary.marginAbsLabel}. Проверьте цены материалов или цену сметы —
            запись фактов не ограничена.
          </Alert>
        ) : null}

        {summary.factOverPlan ? (
          <Alert
            color="orange"
            title="Факт больше плана по материалам"
            data-testid="fact-over-plan"
          >
            Закупки превышают план на {summary.factVsPlanLabel}. Это видно в
            марже и не блокирует работу. Плановые цены в смете не изменены.
          </Alert>
        ) : null}

        {hasFacts ? (
          <Text size="xs" c="dimmed">
            Плановая себестоимость всей сметы: {summary.planCostLabel}. Цена для
            клиента: {summary.clientTotalLabel}.
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            Фактов пока нет. Себестоимость равна плану, маржа считается по
            плановым ценам.
          </Text>
        )}

        <Divider />

        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Title order={3} size="h6">
              Материалы: план и факт
            </Title>
            <Text size="xs" c="dimmed">
              Позиций: {lines.length}
            </Text>
          </Group>

          {lines.length === 0 ? (
            <Text size="sm" c="dimmed">
              В смете нет материалов. Факт можно записать на смету целиком.
            </Text>
          ) : (
            lines.map((line) => (
              <Paper
                key={line.id}
                withBorder
                p="sm"
                radius="md"
                data-testid="material-fact-line"
              >
                <Stack gap={4}>
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                        {line.name}
                      </Text>
                      {line.unit ? (
                        <Text size="xs" c="dimmed">
                          {line.unit}
                        </Text>
                      ) : null}
                      <Badge variant="light">{line.variantGroupLabel}</Badge>
                      {line.includedInVariant ? null : (
                        <Badge variant="light" color="gray">
                          Не в выбранном варианте
                        </Badge>
                      )}
                    </Group>
                    {line.actualMinor > 0 ? (
                      <Badge
                        variant="light"
                        color={
                          line.factOverPlan
                            ? "red"
                            : line.factUnderPlan
                              ? "green"
                              : "gray"
                        }
                      >
                        {line.factOverPlan
                          ? "Факт больше плана на " + line.varianceLabel
                          : line.factUnderPlan
                            ? "Факт меньше плана на " + line.varianceLabel
                            : "Факт равен плану"}
                      </Badge>
                    ) : null}
                  </Group>
                  <Group gap="lg" wrap="wrap">
                    <Text size="sm">План: {line.plannedLabel}</Text>
                    <Text size="sm">Факт: {line.actualLabel}</Text>
                  </Group>
                </Stack>
              </Paper>
            ))
          )}
        </Stack>

        <Divider />

        <Stack gap="sm">
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Title order={3} size="h6">
              Закупки
            </Title>
            <Text size="xs" c="dimmed">
              Всего: {rows.length}
            </Text>
          </Group>

          {rows.length === 0 ? (
            <Text size="sm" c="dimmed">
              Закупок пока нет. Записанный факт сразу изменит себестоимость и
              маржу.
            </Text>
          ) : (
            rows.map((row) => (
              <Paper
                key={row.id}
                withBorder
                p="sm"
                radius="md"
                data-testid="material-fact-row"
              >
                <Stack gap={4}>
                  <Group justify="space-between" gap="sm" wrap="wrap">
                    <Group gap="xs" wrap="wrap">
                      <Text fw={600}>{row.amountLabel}</Text>
                      <Badge variant="light">{row.itemLabel}</Badge>
                      {row.includedInVariant ? null : (
                        <Badge variant="light" color="gray">
                          Не в выбранном варианте
                        </Badge>
                      )}
                    </Group>
                    <Text size="sm" c="dimmed">
                      {row.spentAtLabel}
                    </Text>
                  </Group>
                  {row.supplier ? (
                    <Text size="sm" style={{ overflowWrap: "anywhere" }}>
                      {row.supplier}
                    </Text>
                  ) : null}
                  {row.comment ? (
                    <Text
                      size="sm"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      {row.comment}
                    </Text>
                  ) : null}

                  <Form method="post" action={action}>
                    <input
                      type="hidden"
                      name="intent"
                      value="delete-material-fact"
                    />
                    <input type="hidden" name="actualId" value={row.id} />
                    <Button
                      type="submit"
                      color="red"
                      variant="subtle"
                      style={{ minHeight: 44 }}
                    >
                      Удалить факт
                    </Button>
                  </Form>
                </Stack>
              </Paper>
            ))
          )}

          <NewActualForm
            action={action}
            todayInput={todayInput}
            lines={formLines}
          />
        </Stack>
      </Stack>
    </Paper>
  );
}
