import {
  Alert,
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Modal,
  Paper,
  Radio,
  Stack,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import IconDownload from "@tabler/icons-react/icons/IconDownload";
import IconSignature from "@tabler/icons-react/icons/IconSignature";
import { useState } from "react";
import { useFetcher } from "react-router";

import {
  CONTRACT_CODE_LENGTH,
  CONTRACT_EMAIL_MAX,
  CONTRACT_NAME_MAX,
  type ContractStatus,
} from "../../lib/contracts/contract-status";
import { ESTIMATE_CONTRACT_CONSENT_TEXT } from "../../lib/legal/consent-text";

export type PublicContractSignature = {
  name: string;
  phone: string;
  methodLabel: string;
  signedAtLabel: string;
};

export type PublicContract = {
  id: string;
  number: string;
  documentDateLabel: string;
  status: ContractStatus;
  statusLabel: string;
  amountLabel: string;
  revisionNumber: number;
  hash: string;
  hashShort: string;
  pdfHref: string;
  canSign: boolean;
  emailAvailable: boolean;
  clientName: string | null;
  clientPhone: string | null;
  signature: PublicContractSignature | null;
  termination: { terminatedAtLabel: string; reason: string } | null;
};

type ContractActionData = {
  ok?: string;
  error?: string;
  codeSent?: boolean;
};

type PublicContractPanelProps = {
  action: string;
  contract: PublicContract;
};

const TOUCH_INPUT = { input: { minHeight: 44 } } as const;

function statusColor(status: ContractStatus): string {
  if (status === "signed") return "green";
  if (status === "terminated") return "red";
  return "blue";
}

/**
 * The customer's contract block. The button opens one modal with two ways to
 * sign: a conscious click or a one-time code by email. The email option is
 * shown only when the server can actually send: when the mailer is not
 * configured the page says so instead of pretending a code was sent, and SMS is
 * never offered because there is no SMS channel.
 */
export function PublicContractPanel({
  action,
  contract,
}: PublicContractPanelProps) {
  const codeFetcher = useFetcher<ContractActionData>();
  const signFetcher = useFetcher<ContractActionData>();
  const [opened, setOpened] = useState(false);
  const [method, setMethod] = useState<"click" | "otp">("click");
  const codeBusy = codeFetcher.state !== "idle";
  const signBusy = signFetcher.state !== "idle";
  const codeSent = codeFetcher.data?.codeSent === true;
  const signed =
    signFetcher.data?.ok !== undefined || contract.status === "signed";

  return (
    <Paper withBorder p="md" radius="md" id="contract">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Договор подряда
          </Title>
          <Group gap="xs" wrap="wrap">
            <Badge
              color={statusColor(contract.status)}
              variant="light"
              data-testid="public-contract-status"
            >
              {contract.statusLabel}
            </Badge>
            {contract.signature ? (
              <Badge color="green" variant="filled">
                Подписан {contract.signature.signedAtLabel}
              </Badge>
            ) : null}
          </Group>
        </Stack>

        <Stack gap={3}>
          <Text size="sm" fw={600}>
            № {contract.number} от {contract.documentDateLabel}
          </Text>
          <Text size="sm" c="dimmed">
            Сумма: {contract.amountLabel} · версия сметы{" "}
            {contract.revisionNumber}
          </Text>
          <Text
            size="xs"
            c="dimmed"
            style={{ overflowWrap: "anywhere" }}
            title={contract.hash}
          >
            SHA-256: {contract.hashShort}
          </Text>
        </Stack>

        {contract.signature ? (
          <Text size="sm" data-testid="public-contract-signature">
            Подписан {contract.signature.signedAtLabel} способом «
            {contract.signature.methodLabel}», {contract.signature.name}.
          </Text>
        ) : null}

        {contract.termination ? (
          <Stack gap={2} data-testid="public-contract-termination">
            <Text size="sm" fw={500}>
              Договор расторгнут {contract.termination.terminatedAtLabel}.
            </Text>
            <Text size="sm" c="dimmed" style={{ whiteSpace: "pre-wrap" }}>
              Причина: {contract.termination.reason}
            </Text>
          </Stack>
        ) : contract.signature ? null : contract.canSign ? (
          <Text size="sm" c="dimmed">
            Проверьте условия и подпишите договор простой электронной подписью.
            В доказательство сохраняются дата, IP, браузер и отпечаток
            документа.
          </Text>
        ) : (
          <Text size="sm" c="dimmed">
            Подписание по этой ссылке недоступно. Попросите исполнителя
            выпустить ссылку для согласования.
          </Text>
        )}

        <Group gap="sm" wrap="wrap">
          <Button
            component="a"
            href={contract.pdfHref}
            variant="default"
            leftSection={<IconDownload size={18} stroke={2} />}
            style={{ minHeight: 44 }}
          >
            Скачать договор
          </Button>
          {contract.canSign && !signed && !contract.termination ? (
            <Button
              leftSection={<IconSignature size={18} stroke={2} />}
              onClick={() => setOpened(true)}
              style={{ minHeight: 44 }}
            >
              Подписать договор
            </Button>
          ) : null}
        </Group>

        {signFetcher.data?.ok ? (
          <Alert color="green" title="Готово" data-testid="public-contract-ok">
            {signFetcher.data.ok}
          </Alert>
        ) : null}
        {signFetcher.data?.error && !opened ? (
          <Alert color="red">{signFetcher.data.error}</Alert>
        ) : null}

        <Modal
          opened={opened && contract.canSign && !signed}
          onClose={() => setOpened(false)}
          title="Подписание договора"
          centered
          size="md"
        >
          <Stack gap="md">
            <Radio.Group
              value={method}
              onChange={(value) => setMethod(value === "otp" ? "otp" : "click")}
              label="Способ подписания"
            >
              <Stack gap="xs" mt="xs">
                <Radio
                  value="click"
                  label="Подтвердить кликом"
                  description="Нажатие кнопки подтверждает условия. Сохраняются дата, IP, браузер и хеш документа."
                />
                <Radio
                  value="otp"
                  label="Код на email"
                  description={
                    contract.emailAvailable
                      ? "Пришлём одноразовый код на указанный адрес."
                      : "Недоступно: почтовый канал не настроен."
                  }
                  disabled={!contract.emailAvailable}
                />
              </Stack>
            </Radio.Group>

            {!contract.emailAvailable ? (
              <Alert color="yellow" title="Код на email недоступен">
                Исполнитель не настроил отправку почты, поэтому код не придёт.
                SMS мы не отправляем — подпишите договор кликом.
              </Alert>
            ) : null}

            {method === "click" ? (
              <signFetcher.Form method="post" action={action}>
                <Stack gap="md">
                  <input type="hidden" name="intent" value="sign-contract" />
                  <input type="hidden" name="method" value="click" />
                  <SignatureFields contract={contract} />
                  <Checkbox
                    name="consent"
                    value="yes"
                    required
                    label={
                      <>
                        {ESTIMATE_CONTRACT_CONSENT_TEXT}{" "}
                        <Anchor href="/legal/privacy" target="_blank" size="sm">
                          Политика конфиденциальности
                        </Anchor>
                      </>
                    }
                  />
                  {signFetcher.data?.error ? (
                    <Alert color="red">{signFetcher.data.error}</Alert>
                  ) : null}
                  <Button
                    type="submit"
                    loading={signBusy}
                    leftSection={<IconSignature size={18} stroke={2} />}
                    style={{ minHeight: 44 }}
                  >
                    Подписать кликом
                  </Button>
                </Stack>
              </signFetcher.Form>
            ) : (
              <Stack gap="md">
                <codeFetcher.Form method="post" action={action}>
                  <Stack gap="md">
                    <input type="hidden" name="intent" value="contract-code" />
                    <SignatureFields contract={contract} withCode={false} />
                    <Button
                      type="submit"
                      variant="default"
                      loading={codeBusy}
                      style={{ minHeight: 44 }}
                    >
                      Получить код
                    </Button>
                  </Stack>
                </codeFetcher.Form>

                {codeFetcher.data?.ok ? (
                  <Alert color="green">{codeFetcher.data.ok}</Alert>
                ) : null}
                {codeFetcher.data?.error ? (
                  <Alert color="red">{codeFetcher.data.error}</Alert>
                ) : null}

                {codeSent ? (
                  <signFetcher.Form method="post" action={action}>
                    <Stack gap="md">
                      <input
                        type="hidden"
                        name="intent"
                        value="sign-contract"
                      />
                      <input type="hidden" name="method" value="otp" />
                      <SignatureFields contract={contract} withCode />
                      <Checkbox
                        name="consent"
                        value="yes"
                        required
                        label={
                          <>
                            {ESTIMATE_CONTRACT_CONSENT_TEXT}{" "}
                            <Anchor
                              href="/legal/privacy"
                              target="_blank"
                              size="sm"
                            >
                              Политика конфиденциальности
                            </Anchor>
                          </>
                        }
                      />
                      {signFetcher.data?.error ? (
                        <Alert color="red">{signFetcher.data.error}</Alert>
                      ) : null}
                      <Button
                        type="submit"
                        loading={signBusy}
                        leftSection={<IconSignature size={18} stroke={2} />}
                        style={{ minHeight: 44 }}
                      >
                        Подписать с кодом
                      </Button>
                    </Stack>
                  </signFetcher.Form>
                ) : (
                  <Text size="xs" c="dimmed">
                    Нажмите «Получить код»: после письма здесь появится поле для
                    кода.
                  </Text>
                )}
              </Stack>
            )}
          </Stack>
        </Modal>
      </Stack>
    </Paper>
  );
}

function SignatureFields({
  contract,
  withCode = false,
}: {
  contract: PublicContract;
  withCode?: boolean;
}) {
  return (
    <>
      <TextInput
        name="name"
        label="Имя"
        required
        maxLength={CONTRACT_NAME_MAX}
        defaultValue={contract.clientName ?? ""}
        styles={TOUCH_INPUT}
      />
      <TextInput
        name="phone"
        label="Телефон"
        type="tel"
        required
        defaultValue={contract.clientPhone ?? ""}
        styles={TOUCH_INPUT}
      />
      <TextInput
        name="email"
        label="Электронная почта"
        description={
          withCode
            ? "Тот же адрес, на который отправлен код."
            : "Необязательно. Нужна только для кода."
        }
        type="email"
        maxLength={CONTRACT_EMAIL_MAX}
        required={withCode}
        styles={TOUCH_INPUT}
      />
      {withCode ? (
        <TextInput
          name="code"
          label="Код из письма"
          required
          inputMode="numeric"
          pattern="\d*"
          maxLength={CONTRACT_CODE_LENGTH}
          description={
            "Шесть цифр. Код действует 10 минут и подходит для одной подписи."
          }
          styles={TOUCH_INPUT}
        />
      ) : null}
    </>
  );
}
