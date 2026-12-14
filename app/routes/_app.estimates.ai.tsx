import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Group,
  Paper,
  SimpleGrid,
  Stack,
  Text,
  Textarea,
  TextInput,
} from "@mantine/core";
import IconArrowLeft from "@tabler/icons-react/icons/IconArrowLeft";
import IconSparkles from "@tabler/icons-react/icons/IconSparkles";
import { useState } from "react";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.estimates.ai";
import { EstimatePaywall } from "../components/EstimatePaywall";
import { VoiceInputButton } from "../components/estimate/VoiceInputButton";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import {
  getAiQuota,
  runAiDraft,
  saveAiDraft,
  type AiDraftSaveLine,
  type AiQuota,
} from "../lib/ai/ai.server";
import type { AiDraftLine } from "../lib/ai/provider";
import { requireUser } from "../lib/auth/session.server";
import { formatRub, parseRubMinor } from "../lib/utils/money";
import { formatQuantityMilli, parseQuantityMilli } from "../lib/utils/quantity";
import { lineTotalMinor } from "../lib/estimates/totals";
import { submissionPhase } from "../lib/utils/forms";

const AI_PATH = "/estimates/ai";
const DESCRIPTION_MAX = 4_000;

export function meta() {
  return [
    { title: "Собрать смету с ИИ – Смета" },
    {
      name: "description",
      content: "Черновик сметы из текста или голоса по вашему прайсу",
    },
  ];
}

export async function loader({ context }: Route.LoaderArgs) {
  const user = requireUser(context);
  const quota = await getAiQuota(user.id);

  return { quota };
}

const intentSchema = z.enum(["draft", "save"]);

export type PreviewLine = AiDraftLine & { accepted: boolean };

export type AiActionData =
  | {
      stage: "describe";
      error?: string;
      description: string;
      answers: string;
      quota: AiQuota;
    }
  | {
      stage: "questions";
      description: string;
      answers: string;
      questions: string[];
      title: string;
      quota: AiQuota;
    }
  | {
      stage: "draft";
      error?: string;
      description: string;
      answers: string;
      title: string;
      lines: PreviewLine[];
      quota: AiQuota;
      paywall?: { limit: number; used: number };
    };

function text(formData: FormData, name: string): string {
  const value = formData.get(name);

  return typeof value === "string" ? value : "";
}

function answersFrom(formData: FormData): string {
  return [0, 1, 2]
    .map((index) => text(formData, "answer" + index).trim())
    .filter((answer) => answer.length > 0)
    .join("\n");
}

function previewFromDraft(lines: readonly AiDraftLine[]): PreviewLine[] {
  return lines.map((line) => ({ ...line, accepted: true }));
}

/**
 * Rebuild the preview from a rejected save so the user's edits and choices
 * survive an empty or over-limit submission.
 */
function previewFromForm(formData: FormData): PreviewLine[] {
  const count = Math.min(
    100,
    Math.max(0, Number(text(formData, "lineCount")) || 0),
  );
  const lines: PreviewLine[] = [];

  for (let index = 0; index < count; index += 1) {
    const prefix = "line-" + index + "-";
    const kind =
      text(formData, prefix + "kind") === "material" ? "material" : "work";
    const priceItemId = text(formData, prefix + "priceItemId") || null;
    const price = parseRubMinor(text(formData, prefix + "price"));
    const quantity = parseQuantityMilli(text(formData, prefix + "quantity"));

    lines.push({
      priceItemId,
      kind,
      name: text(formData, prefix + "name"),
      unit: text(formData, prefix + "unit"),
      quantityMilli: quantity ?? 0,
      section: text(formData, prefix + "section"),
      source: priceItemId === null ? "proposed" : "price_list",
      priceMinor: priceItemId === null ? price : null,
      costMinor: 0,
      accepted: text(formData, prefix + "accepted") === "1",
    });
  }

  return lines;
}

function saveLinesFrom(formData: FormData): AiDraftSaveLine[] {
  const count = Math.min(
    100,
    Math.max(0, Number(text(formData, "lineCount")) || 0),
  );
  const lines: AiDraftSaveLine[] = [];

  for (let index = 0; index < count; index += 1) {
    const prefix = "line-" + index + "-";

    if (text(formData, prefix + "accepted") !== "1") continue;

    const quantity = parseQuantityMilli(text(formData, prefix + "quantity"));

    lines.push({
      priceItemId: text(formData, prefix + "priceItemId") || null,
      kind:
        text(formData, prefix + "kind") === "material" ? "material" : "work",
      name: text(formData, prefix + "name").trim(),
      unit: text(formData, prefix + "unit").trim(),
      quantityMilli: quantity ?? 0,
      unitPriceMinor: parseRubMinor(text(formData, prefix + "price")) ?? 0,
      section: text(formData, prefix + "section").trim() || "Работы",
    });
  }

  return lines;
}

export async function action({ request, context }: Route.ActionArgs) {
  const user = requireUser(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  const description = text(formData, "description").slice(0, DESCRIPTION_MAX);
  const answers = text(formData, "answers").trim() || answersFrom(formData);

  if (intent.data === "draft") {
    const result = await runAiDraft(user.id, { description, answers });

    if (!result.ok) {
      return data<AiActionData>(
        {
          stage: "describe",
          error: result.message,
          description: result.description,
          answers: result.answers,
          quota: result.quota,
        },
        { status: result.reason === "quota" ? 402 : 400 },
      );
    }

    if (result.draft.questions.length > 0 && answers.length === 0) {
      return data<AiActionData>({
        stage: "questions",
        description: result.description,
        answers: result.answers,
        questions: result.draft.questions,
        title: result.draft.title,
        quota: result.quota,
      });
    }

    return data<AiActionData>({
      stage: "draft",
      description: result.description,
      answers: result.answers,
      title: result.draft.title,
      lines: previewFromDraft(result.draft.lines),
      quota: result.quota,
    });
  }

  const title = text(formData, "title");
  const saved = await saveAiDraft(user.id, {
    title,
    lines: saveLinesFrom(formData),
  });

  if (saved.ok) throw redirect("/estimates/" + saved.estimateId);

  const lines = previewFromForm(formData);

  if (saved.reason === "limit") {
    return data<AiActionData>(
      {
        stage: "draft",
        error: "На бесплатном тарифе можно создать до трёх смет.",
        description,
        answers,
        title,
        lines,
        quota: await getAiQuota(user.id),
        paywall: {
          limit: saved.access?.limit ?? 0,
          used: saved.access?.used ?? 0,
        },
      },
      { status: 402 },
    );
  }

  return data<AiActionData>(
    {
      stage: "draft",
      error: "Оставьте хотя бы одну позицию, чтобы сохранить черновик.",
      description,
      answers,
      title,
      lines,
      quota: await getAiQuota(user.id),
    },
    { status: 400 },
  );
}

function QuotaLine({ quota }: { quota: AiQuota }) {
  return (
    <Text size="sm" c="dimmed" data-testid="ai-quota">
      ИИ-черновики в этом месяце: {quota.used} из {quota.limit}. Осталось:{" "}
      {quota.remaining}.
    </Text>
  );
}

function DescribeStep({
  actionData,
  quota,
}: {
  actionData?: AiActionData;
  quota: AiQuota;
}) {
  const navigation = useNavigation();
  const [description, setDescription] = useState(actionData?.description ?? "");
  const submitting =
    submissionPhase(navigation, { path: AI_PATH, intent: "draft" }).phase ===
    "submitting";

  return (
    <Form method="post">
      <Stack gap="md">
        <input type="hidden" name="intent" value="draft" />
        <input type="hidden" name="answers" value={actionData?.answers ?? ""} />
        <Textarea
          name="description"
          label="Опишите объект"
          description="Комнаты, площади, работы и материалы. Чем конкретнее, тем точнее черновик."
          placeholder="Например: ремонт квартиры 60 м², шпаклёвка и покраска стен 120 м², укладка плитки в санузле 12 м²."
          value={description}
          onChange={(event) => setDescription(event.currentTarget.value)}
          minRows={6}
          maxLength={DESCRIPTION_MAX}
          required
          size="sm"
          data-testid="ai-description"
        />
        <Group gap="sm" wrap="wrap" align="center">
          <VoiceInputButton
            onTranscript={(transcript) =>
              setDescription((current) =>
                current.trim().length > 0
                  ? current.trim() + " " + transcript
                  : transcript,
              )
            }
          />
        </Group>
        <Text size="xs" c="dimmed">
          Не указывайте телефон, адрес и другие персональные данные заказчика:
          для черновика достаточно объекта и работ. Описание не сохраняется на
          сервере до сохранения сметы.
        </Text>
        <QuotaLine quota={quota} />
        <Group gap="sm" wrap="wrap">
          <Button
            type="submit"
            size="sm"
            loading={submitting}
            disabled={quota.remaining <= 0}
            leftSection={<IconSparkles size={18} stroke={2} />}
          >
            Продолжить
          </Button>
          <Text size="xs" c="dimmed">
            Сначала ИИ задаст 2–3 уточняющих вопроса.
          </Text>
        </Group>
      </Stack>
    </Form>
  );
}

function QuestionsStep({
  data: payload,
}: {
  data: Extract<AiActionData, { stage: "questions" }>;
}) {
  const navigation = useNavigation();
  const submitting =
    submissionPhase(navigation, { path: AI_PATH, intent: "draft" }).phase ===
    "submitting";

  return (
    <Form method="post">
      <Stack gap="md">
        <input type="hidden" name="intent" value="draft" />
        <input type="hidden" name="description" value={payload.description} />
        <Paper withBorder p="sm" radius="md">
          <Stack gap={4}>
            <Text size="xs" c="dimmed">
              Описание
            </Text>
            <Text
              size="sm"
              style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}
            >
              {payload.description}
            </Text>
          </Stack>
        </Paper>
        {payload.questions.map((question, index) => (
          <Textarea
            key={question + index}
            name={"answer" + index}
            label={question}
            minRows={2}
            size="sm"
            data-testid={"ai-answer-" + index}
          />
        ))}
        <QuotaLine quota={payload.quota} />
        <Group gap="sm" wrap="wrap">
          <Button
            type="submit"
            size="sm"
            loading={submitting}
            leftSection={<IconSparkles size={18} stroke={2} />}
          >
            Собрать черновик
          </Button>
          <Button component={Link} to={AI_PATH} variant="default" size="sm">
            Изменить описание
          </Button>
        </Group>
      </Stack>
    </Form>
  );
}

function PreviewStep({
  data: payload,
}: {
  data: Extract<AiActionData, { stage: "draft" }>;
}) {
  const navigation = useNavigation();
  const submitting =
    submissionPhase(navigation, { path: AI_PATH, intent: "save" }).phase ===
    "submitting";

  return (
    <Form method="post">
      <Stack gap="md">
        <input type="hidden" name="intent" value="save" />
        <input type="hidden" name="description" value={payload.description} />
        <input type="hidden" name="answers" value={payload.answers} />
        <input type="hidden" name="lineCount" value={payload.lines.length} />
        <Alert
          color="yellow"
          title="Черновик, проверьте"
          data-testid="ai-draft-notice"
        >
          Проверьте каждую строку и цены. Смета сохранится как черновик и не
          будет отправлена заказчику автоматически.
        </Alert>
        <TextInput
          name="title"
          label="Название сметы"
          defaultValue={payload.title}
          maxLength={200}
          required
          size="sm"
          data-testid="ai-title"
        />
        <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
          <Text size="sm">
            Позиций в черновике: <strong>{payload.lines.length}</strong>
          </Text>
          <Text size="sm" c="dimmed">
            Снимите галочку, чтобы убрать строку.
          </Text>
        </SimpleGrid>
        <Stack gap="sm">
          {payload.lines.map((line, index) => {
            const prefix = "line-" + index + "-";
            const known = line.priceItemId !== null;
            let lineTotal: number | null = null;

            if (line.priceMinor !== null) {
              try {
                lineTotal = lineTotalMinor(line.quantityMilli, line.priceMinor);
              } catch {
                lineTotal = null;
              }
            }

            return (
              <Paper
                key={prefix}
                withBorder
                p="sm"
                radius="md"
                data-testid="ai-preview-line"
              >
                <Stack gap="sm">
                  <Group justify="space-between" align="flex-start" wrap="wrap">
                    <Group gap="sm" wrap="wrap" align="center">
                      <Checkbox
                        name={prefix + "accepted"}
                        value="1"
                        label="Оставить"
                        defaultChecked={line.accepted}
                      />
                      <Badge variant="light">
                        {line.kind === "material" ? "Материал" : "Работа"}
                      </Badge>
                      <Badge variant="outline">{line.section}</Badge>
                      {known ? (
                        <Badge color="green" variant="light">
                          Из прайса
                        </Badge>
                      ) : (
                        <Badge color="yellow" variant="light">
                          Новая позиция
                        </Badge>
                      )}
                    </Group>
                    <Stack gap={0} align="flex-end">
                      <Text fw={600}>
                        {known
                          ? formatRub(line.priceMinor ?? 0)
                          : "Цена не задана"}
                      </Text>
                      {known && lineTotal !== null ? (
                        <Text size="xs" c="dimmed">
                          за {line.unit} · итог {formatRub(lineTotal)}
                        </Text>
                      ) : null}
                    </Stack>
                  </Group>

                  <SimpleGrid
                    cols={{ base: 1, sm: known ? 2 : 3 }}
                    spacing="sm"
                  >
                    {known ? (
                      <>
                        <Text fw={500} style={{ overflowWrap: "anywhere" }}>
                          {line.name}
                        </Text>
                        <Text size="sm" c="dimmed">
                          {line.unit}
                        </Text>
                        <input
                          type="hidden"
                          name={prefix + "priceItemId"}
                          value={line.priceItemId ?? ""}
                        />
                        <input
                          type="hidden"
                          name={prefix + "kind"}
                          value={line.kind}
                        />
                        <input
                          type="hidden"
                          name={prefix + "name"}
                          value={line.name}
                        />
                        <input
                          type="hidden"
                          name={prefix + "unit"}
                          value={line.unit}
                        />
                      </>
                    ) : (
                      <>
                        <TextInput
                          name={prefix + "name"}
                          label="Название"
                          defaultValue={line.name}
                          maxLength={500}
                          required
                          size="sm"
                        />
                        <TextInput
                          name={prefix + "unit"}
                          label="Единица"
                          defaultValue={line.unit}
                          maxLength={50}
                          required
                          size="sm"
                        />
                        <TextInput
                          name={prefix + "price"}
                          label="Цена, ₽"
                          defaultValue={
                            line.priceMinor === null
                              ? ""
                              : formatRub(line.priceMinor)
                          }
                          inputMode="decimal"
                          placeholder="Укажите свою цену"
                          size="sm"
                          data-testid={"ai-new-price-" + index}
                        />
                        <input
                          type="hidden"
                          name={prefix + "kind"}
                          value={line.kind}
                        />
                        <input
                          type="hidden"
                          name={prefix + "priceItemId"}
                          value=""
                        />
                      </>
                    )}
                    <TextInput
                      name={prefix + "quantity"}
                      label="Количество"
                      defaultValue={formatQuantityMilli(line.quantityMilli)}
                      inputMode="decimal"
                      required
                      size="sm"
                      data-testid={"ai-quantity-" + index}
                    />
                    <input
                      type="hidden"
                      name={prefix + "section"}
                      value={line.section}
                    />
                  </SimpleGrid>

                  {!known ? (
                    <Text size="xs" c="dimmed">
                      Новую позицию добавим в прайс с ценой, которую вы укажете.
                      Если оставить поле пустым, строка сохранится с ценой 0.
                    </Text>
                  ) : null}
                </Stack>
              </Paper>
            );
          })}
        </Stack>
        <Group gap="sm" wrap="wrap">
          <Button type="submit" size="sm" loading={submitting}>
            Сохранить черновик
          </Button>
          <Button component={Link} to={AI_PATH} variant="default" size="sm">
            Начать заново
          </Button>
        </Group>
      </Stack>
    </Form>
  );
}

export default function AiEstimate({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const payload = (actionData as AiActionData | undefined) ?? null;
  const quota = payload?.quota ?? loaderData.quota;
  const stepTitle =
    payload === null || payload.stage === "describe"
      ? "Описание объекта"
      : payload.stage === "questions"
        ? "Уточняющие вопросы"
        : "Черновик сметы";

  return (
    <PageShell>
      <PageGrid>
        <PageHeader
          title="Собрать смету с ИИ"
          description="Опишите объект — получите черновик из своего прайса. Проверьте и сохраните: заказчику ничего не уйдёт автоматически."
          actions={
            <Button
              component={Link}
              to="/estimates"
              variant="default"
              leftSection={<IconArrowLeft size={18} stroke={2} />}
            >
              К сметам
            </Button>
          }
        />

        {payload && "error" in payload && payload.error ? (
          <Notification
            type="error"
            message={payload.error}
            resetKey={payload}
          />
        ) : null}

        {payload?.stage === "draft" && payload.paywall ? (
          <EstimatePaywall
            limit={payload.paywall.limit}
            used={payload.paywall.used}
          />
        ) : null}

        <DataPanel title={stepTitle}>
          {payload === null || payload.stage === "describe" ? (
            <DescribeStep actionData={payload ?? undefined} quota={quota} />
          ) : payload.stage === "questions" ? (
            <QuestionsStep data={payload} />
          ) : (
            <PreviewStep data={payload} />
          )}
        </DataPanel>
      </PageGrid>
    </PageShell>
  );
}
