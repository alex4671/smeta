import {
  Alert,
  Anchor,
  Badge,
  Button,
  Divider,
  Group,
  Modal,
  Paper,
  Stack,
  Text,
  Textarea,
  Title,
} from "@mantine/core";
import IconFileText from "@tabler/icons-react/icons/IconFileText";
import IconSignature from "@tabler/icons-react/icons/IconSignature";
import { useState } from "react";
import { useFetcher } from "react-router";

import {
  CONTRACT_REASON_MAX,
  canTerminateContract,
  type ContractStatus,
} from "../../lib/contracts/contract-status";
import { PlanFeatureNotice } from "../PlanFeatureNotice";

export type EditorContractSignature = {
  name: string;
  phone: string;
  email: string | null;
  methodLabel: string;
  signedAtLabel: string;
  ipAddress: string | null;
  userAgent: string | null;
  consentVersion: string;
  signatureHash: string | null;
};

export type EditorContract = {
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
  signature: EditorContractSignature | null;
  termination: { terminatedAtLabel: string; reason: string } | null;
};

type ContractActionData = {
  ok?: string;
  error?: string;
};

type EstimateContractsPanelProps = {
  action: string;
  /** False on a plan without approval; signed contracts stay downloadable. */
  allowed: boolean;
  contracts: EditorContract[];
  /** True while an editor write is in flight; forming reads the saved rows. */
  saving: boolean;
};

function statusColor(status: ContractStatus): string {
  if (status === "signed") return "green";
  if (status === "terminated") return "red";
  return "blue";
}

/**
 * The owner's view of the contract and its signature evidence. Forming reads
 * an immutable version; signing and termination happen on the public page or
 * in this panel. Every evidence field the server stored is shown, and the
 * document hash is the same one printed on the PDF.
 */
export function EstimateContractsPanel({
  action,
  allowed,
  contracts,
  saving,
}: EstimateContractsPanelProps) {
  const createFetcher = useFetcher<ContractActionData>();
  const terminateFetcher = useFetcher<ContractActionData>();
  const [terminateId, setTerminateId] = useState<string | null>(null);
  const [handledResult, setHandledResult] = useState<ContractActionData | null>(
    null,
  );
  const busy = createFetcher.state !== "idle";
  const terminating = terminateFetcher.state !== "idle";
  const result = terminateFetcher.data ?? createFetcher.data;
  const target = contracts.find((contract) => contract.id === terminateId);
  // Closing after success is derived, not an effect: a new success closes the
  // modal, and opening another contract marks the previous result as handled.
  const terminateSucceeded =
    Boolean(terminateFetcher.data?.ok) &&
    terminateFetcher.data !== handledResult;
  const terminateOpened = terminateId !== null && !terminateSucceeded;
  const startTerminate = (id: string) => {
    setHandledResult(terminateFetcher.data ?? null);
    setTerminateId(id);
  };

  return (
    <Paper withBorder p="md" radius="md" id="estimate-contract">
      <Stack gap="md">
        <Stack gap={2}>
          <Title order={2} size="h5">
            Договор подряда
          </Title>
          <Text size="sm" c="dimmed">
            Договор формируется из версии сметы и подписывается заказчиком
            простой электронной подписью по публичной ссылке. Подписанный
            документ не меняется.
          </Text>
        </Stack>

        {allowed ? null : <PlanFeatureNotice feature="approval" />}

        {result?.ok ? (
          <Alert color="green" title="Готово">
            {result.ok}
          </Alert>
        ) : null}
        {result?.error ? <Alert color="red">{result.error}</Alert> : null}

        <Text size="sm" c="dimmed">
          {contracts.length === 0
            ? "Договора ещё нет. Будет использована согласованная версия сметы, иначе последняя сохранённая, иначе будет создана новая версия. В смете должны быть заполнены имя и телефон заказчика, а в профиле — название исполнителя."
            : "Договор привязан к версии сметы. Если сохранить новую версию и сформировать договор ещё раз, появится новый документ, а старый останется со своей подписью."}
        </Text>
        {allowed ? (
          <createFetcher.Form method="post" action={action}>
            <Button
              type="submit"
              name="intent"
              value="create-contract"
              loading={busy}
              disabled={saving || busy}
              leftSection={<IconFileText size={18} stroke={2} />}
              style={{ minHeight: 44 }}
            >
              {contracts.length === 0
                ? "Сформировать договор"
                : "Сформировать по последней версии"}
            </Button>
          </createFetcher.Form>
        ) : null}

        {contracts.length === 0 ? null : (
          <Stack gap="md">
            {contracts.map((contract, index) => (
              <Stack
                key={contract.id}
                gap="xs"
                data-testid="estimate-contract-row"
              >
                {index > 0 ? <Divider /> : null}
                <Group gap="xs" wrap="wrap">
                  <Badge
                    color={statusColor(contract.status)}
                    variant="light"
                    data-testid="contract-status"
                  >
                    {contract.statusLabel}
                  </Badge>
                  <Text size="sm" fw={600}>
                    № {contract.number}
                  </Text>
                  <Text size="sm" c="dimmed">
                    от {contract.documentDateLabel} · версия{" "}
                    {contract.revisionNumber}
                  </Text>
                </Group>

                <Group justify="space-between" gap="md" wrap="wrap">
                  <Text size="sm" fw={600}>
                    {contract.amountLabel}
                  </Text>
                  <Group gap="sm" wrap="wrap">
                    <Anchor
                      href={contract.pdfHref}
                      size="sm"
                      style={{
                        minHeight: 44,
                        display: "inline-flex",
                        alignItems: "center",
                      }}
                    >
                      Скачать PDF
                    </Anchor>
                    {allowed && canTerminateContract(contract.status) ? (
                      <Button
                        variant="subtle"
                        color="red"
                        size="compact-sm"
                        onClick={() => startTerminate(contract.id)}
                      >
                        Расторгнуть
                      </Button>
                    ) : null}
                  </Group>
                </Group>

                <Text
                  size="xs"
                  c="dimmed"
                  style={{ overflowWrap: "anywhere" }}
                  data-testid="contract-hash"
                  title={contract.hash}
                >
                  SHA-256: {contract.hashShort}
                </Text>

                {contract.signature ? (
                  <Stack
                    gap={2}
                    data-testid="contract-proof"
                    style={{
                      borderTop: "1px solid var(--mantine-color-gray-3)",
                    }}
                    pt="xs"
                  >
                    <Group gap="xs" wrap="wrap">
                      <Badge
                        color="green"
                        variant="light"
                        leftSection={<IconSignature size={12} stroke={2} />}
                      >
                        Подписан
                      </Badge>
                      <Text size="xs" c="dimmed">
                        {contract.signature.signedAtLabel} ·{" "}
                        {contract.signature.methodLabel}
                      </Text>
                    </Group>
                    <Text size="sm">
                      {contract.signature.name} · {contract.signature.phone}
                      {contract.signature.email
                        ? " · " + contract.signature.email
                        : ""}
                    </Text>
                    {contract.signature.ipAddress &&
                    contract.signature.ipAddress !== "unknown" ? (
                      <Text
                        size="xs"
                        c="dimmed"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        IP: {contract.signature.ipAddress}
                      </Text>
                    ) : null}
                    <Text
                      size="xs"
                      c="dimmed"
                      style={{ overflowWrap: "anywhere" }}
                    >
                      User-Agent: {contract.signature.userAgent ?? "не передан"}
                    </Text>
                    <Text size="xs" c="dimmed">
                      Согласие: версия {contract.signature.consentVersion}
                    </Text>
                    {contract.signature.signatureHash ? (
                      <Text
                        size="xs"
                        c="dimmed"
                        style={{ overflowWrap: "anywhere" }}
                      >
                        SHA-256 подписи: {contract.signature.signatureHash}
                      </Text>
                    ) : null}
                  </Stack>
                ) : null}

                {contract.termination ? (
                  <Alert color="red" title="Договор расторгнут">
                    {contract.termination.terminatedAtLabel}. Причина:{" "}
                    {contract.termination.reason}
                  </Alert>
                ) : null}
              </Stack>
            ))}
          </Stack>
        )}

        <Modal
          opened={allowed && terminateOpened}
          onClose={() => setTerminateId(null)}
          title="Расторгнуть договор"
          centered
          size="md"
        >
          <terminateFetcher.Form method="post" action={action}>
            <Stack gap="md">
              <Text size="sm" c="dimmed">
                {target
                  ? "Договор № " +
                    target.number +
                    " получит статус «Расторгнут». Подпись и доказательства останутся без изменений."
                  : ""}
              </Text>
              <input
                type="hidden"
                name="contractId"
                value={terminateId ?? ""}
              />
              <Textarea
                name="reason"
                label="Причина"
                description="Её увидит заказчик на публичной странице и в PDF."
                required
                autosize
                minRows={3}
                maxLength={CONTRACT_REASON_MAX}
              />
              <Group gap="sm" wrap="wrap">
                <Button
                  type="submit"
                  name="intent"
                  value="terminate-contract"
                  color="red"
                  loading={terminating}
                  style={{ minHeight: 44 }}
                >
                  Расторгнуть
                </Button>
                <Button
                  type="button"
                  variant="default"
                  onClick={() => setTerminateId(null)}
                  style={{ minHeight: 44 }}
                >
                  Отмена
                </Button>
              </Group>
            </Stack>
          </terminateFetcher.Form>
        </Modal>
      </Stack>
    </Paper>
  );
}
