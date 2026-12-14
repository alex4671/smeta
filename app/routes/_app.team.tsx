import {
  Anchor,
  Badge,
  Button,
  Checkbox,
  CopyButton,
  Divider,
  Group,
  NativeSelect,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
} from "@mantine/core";
import { Fragment } from "react";
import { data, Form, Link, useNavigation } from "react-router";
import { z } from "zod";

import type { Route } from "./+types/_app.team";
import { Notification } from "../components/Notification";
import { DataPanel } from "../components/layout/DataPanel";
import { EmptyState } from "../components/layout/EmptyState";
import { PageGrid } from "../components/layout/PageGrid";
import { PageHeader } from "../components/layout/PageHeader";
import { PageShell } from "../components/layout/PageShell";
import { requireSession } from "../lib/auth/session.server";
import { requireWorkspace } from "../lib/team/workspace-context.server";
import {
  changeTeamMemberRole,
  getTeamOverview,
  inviteTeamMember,
  listAssignableObjects,
  removeTeamMember,
  revokeTeamInvitation,
  setMemberObjects,
} from "../lib/team/team.server";
import {
  INVITABLE_ROLES,
  invitableRoleHint,
  invitableRoleLabel,
  invitationStateLabel,
  teamFeatureEnabled,
  teamRoleLabel,
} from "../lib/team/team";
import { formatRuDate } from "../lib/utils/dates";
import { submissionPhase } from "../lib/utils/forms";
import { sendTeamInviteEmail } from "../lib/team/invite-email.server";

export function meta() {
  return [
    { title: "Команда – Смета" },
    {
      name: "description",
      content: "Пригласите сметчика или прораба и назначьте объекты",
    },
  ];
}

function notFound(): never {
  throw new Response("Не найдено", {
    status: 404,
    statusText: "Not Found",
  });
}

const INVITE_FAILURES: Record<string, string> = {
  not_entitled: "Команда доступна на тарифе «Бригада» и выше.",
  seat_limit:
    "Все места на вашем тарифе заняты. Освободите место или смените тариф.",
  invalid_email: "Укажите корректный адрес электронной почты.",
  invalid_role: "Выберите роль сметчика или прораба.",
  self: "Нельзя пригласить собственный адрес.",
  already_member: "Этот человек уже в вашей команде.",
  already_invited: "Приглашение на этот адрес уже ждёт ответа.",
  already_in_team: "Этот аккаунт уже состоит в другой команде.",
};

function tierLabel(tier: string): string {
  switch (tier) {
    case "start":
      return "Старт";
    case "pro":
      return "Про";
    case "team":
      return "Бригада";
    case "business":
      return "Бизнес";
    default:
      return "Бесплатный";
  }
}

function activityLabel(name: string): string {
  switch (name) {
    case "invitation.created":
      return "Создано приглашение";
    case "invitation.revoked":
      return "Приглашение отозвано";
    case "invitation.accepted":
      return "Приглашение принято";
    case "member.removed":
      return "Участник удалён";
    case "member.role_changed":
      return "Роль участника изменена";
    case "member.objects_changed":
      return "Назначены объекты";
    case "estimate.created":
      return "Создана смета";
    default:
      return name;
  }
}

export async function loader({ request, context }: Route.LoaderArgs) {
  const workspace = requireWorkspace(context);

  if (workspace.role !== "owner") notFound();

  const [overview, objects] = await Promise.all([
    getTeamOverview(workspace.ownerId),
    listAssignableObjects(workspace.ownerId),
  ]);
  const enabled = teamFeatureEnabled(overview.entitlements);

  return {
    enabled,
    tier: overview.entitlements.tier,
    tierLabel: tierLabel(overview.entitlements.tier),
    seats: overview.seats,
    members: overview.members.map((member) => ({
      ...member,
      roleLabel: teamRoleLabel(member.role),
      createdAtLabel: formatRuDate(member.createdAt),
    })),
    invitations: overview.invitations
      .filter((invitation) => invitation.state === "pending")
      .map((invitation) => ({
        ...invitation,
        url: new URL(invitation.url, request.url).toString(),
        roleLabel: invitableRoleLabel(invitation.role),
        stateLabel: invitationStateLabel(invitation.state),
        createdAtLabel: formatRuDate(invitation.createdAt),
      })),
    activity: overview.activity.map((entry) => ({
      ...entry,
      actionLabel: activityLabel(entry.action),
      createdAtLabel: formatRuDate(entry.createdAt),
    })),
    objects,
  };
}

const intentSchema = z.enum([
  "invite",
  "revoke",
  "remove-member",
  "change-role",
  "assign-objects",
]);

export async function action({ request, context }: Route.ActionArgs) {
  const workspace = requireWorkspace(context);

  if (workspace.role !== "owner") notFound();

  const session = requireSession(context);
  const formData = await request.formData();
  const intent = intentSchema.safeParse(formData.get("intent"));

  if (!intent.success) {
    return data({ error: "Неизвестное действие." }, { status: 400 });
  }

  switch (intent.data) {
    case "invite": {
      const email = String(formData.get("email") ?? "");
      const role = String(formData.get("role") ?? "");
      const result = await inviteTeamMember({
        ownerId: workspace.ownerId,
        actorId: workspace.actorId,
        email,
        role,
      });

      if (!result.ok) {
        return data(
          { error: INVITE_FAILURES[result.reason] ?? "Не удалось пригласить." },
          { status: result.reason === "not_entitled" ? 402 : 400 },
        );
      }

      try {
        await sendTeamInviteEmail({
          to: result.invitation.email,
          ownerName: session.user.name || "Владелец команды",
          roleLabel: invitableRoleLabel(result.invitation.role),
          url: result.invitation.url,
          expiresAt: result.invitation.expiresAt,
        });
      } catch {
        // The link is shown on the page; a missing mailbox is not a reason to
        // lose the invitation.
      }

      return data({
        ok: "Приглашение создано.",
        inviteUrl: new URL(result.invitation.url, request.url).toString(),
      });
    }

    case "revoke": {
      const invitationId = String(formData.get("invitationId") ?? "");
      const revoked = await revokeTeamInvitation({
        ownerId: workspace.ownerId,
        actorId: workspace.actorId,
        invitationId,
      });

      if (!revoked)
        return data({ error: "Приглашение не найдено." }, { status: 404 });

      return data({ ok: "Приглашение отозвано." });
    }

    case "remove-member": {
      const userId = String(formData.get("userId") ?? "");
      const removed = await removeTeamMember({
        ownerId: workspace.ownerId,
        actorId: workspace.actorId,
        actorRole: workspace.role,
        userId,
      });

      if (!removed) {
        return data(
          { error: "Участник не найден или владельца нельзя удалить." },
          { status: 404 },
        );
      }

      return data({ ok: "Участник удалён." });
    }

    case "change-role": {
      const userId = String(formData.get("userId") ?? "");
      const role = String(formData.get("role") ?? "");
      const changed = await changeTeamMemberRole({
        ownerId: workspace.ownerId,
        actorId: workspace.actorId,
        actorRole: workspace.role,
        userId,
        role,
      });

      if (!changed)
        return data({ error: "Роль не изменена." }, { status: 400 });

      return data({ ok: "Роль изменена." });
    }

    case "assign-objects": {
      const userId = String(formData.get("userId") ?? "");
      const objectIds = formData
        .getAll("objectIds")
        .filter((value): value is string => typeof value === "string");
      const saved = await setMemberObjects({
        ownerId: workspace.ownerId,
        actorId: workspace.actorId,
        userId,
        objectIds,
      });

      if (!saved)
        return data(
          { error: "Не удалось назначить объекты." },
          { status: 400 },
        );

      return data({ ok: "Объекты назначены." });
    }
  }
}

export default function Team({ loaderData, actionData }: Route.ComponentProps) {
  const navigation = useNavigation();
  const inviting =
    submissionPhase(navigation, { path: "/team", intent: "invite" }).phase ===
    "submitting";

  if (!loaderData.enabled) {
    return (
      <PageShell>
        <PageGrid>
          <EmptyState
            title="Команда доступна на «Бригаде»"
            description={
              <>
                Роли сметчика и прораба, назначение объектов и журнал действий
                входят в тариф «Бригада» и выше. Сейчас у вас тариф «
                {loaderData.tierLabel}».
              </>
            }
            actions={
              <Button component={Link} to="/billing">
                Посмотреть тарифы
              </Button>
            }
          />
        </PageGrid>
      </PageShell>
    );
  }

  return (
    <PageShell>
      <PageGrid>
        <Stack gap="xs">
          <PageHeader
            title="Команда"
            description="Сметчик и прораб работают в вашем пространстве и видят только назначенные им объекты. Маржа, оплаты и настройки остаются у владельца."
          />
          <Text size="sm" c="dimmed" data-testid="team-seats">
            Занято мест: {loaderData.seats.used} из {loaderData.seats.limit}.
          </Text>
        </Stack>

        {actionData && "ok" in actionData ? (
          <Notification
            type="success"
            message={actionData.ok}
            resetKey={actionData}
          />
        ) : null}
        {actionData && "error" in actionData ? (
          <Notification
            type="error"
            message={actionData.error}
            resetKey={actionData}
          />
        ) : null}
        {actionData && "inviteUrl" in actionData && actionData.inviteUrl ? (
          <DataPanel title="Ссылка приглашения">
            <Stack gap="xs">
              <Text
                size="sm"
                data-testid="invite-url"
                style={{ overflowWrap: "anywhere", wordBreak: "break-all" }}
              >
                {String(actionData.inviteUrl)}
              </Text>
              <CopyButton value={String(actionData.inviteUrl)}>
                {({ copied, copy }) => (
                  <Button
                    variant="light"
                    size="sm"
                    onClick={copy}
                    w="fit-content"
                  >
                    {copied ? "Скопировано" : "Скопировать ссылку"}
                  </Button>
                )}
              </CopyButton>
            </Stack>
          </DataPanel>
        ) : null}

        <DataPanel title="Пригласить">
          <Form method="post">
            <Stack gap="sm">
              <input type="hidden" name="intent" value="invite" />
              <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="sm">
                <TextInput
                  label="Электронная почта"
                  name="email"
                  type="email"
                  required
                  size="sm"
                  placeholder="master@example.com"
                />
                <NativeSelect
                  label="Роль"
                  name="role"
                  size="sm"
                  defaultValue="estimator"
                  data={INVITABLE_ROLES.map((role) => ({
                    value: role,
                    label: invitableRoleLabel(role),
                  }))}
                />
              </SimpleGrid>
              <Group gap="sm" wrap="wrap">
                <Button type="submit" size="sm" loading={inviting}>
                  Пригласить
                </Button>
              </Group>
              <Text size="xs" c="dimmed">
                {INVITABLE_ROLES.map((role) => (
                  <span key={role}>
                    <strong>{invitableRoleLabel(role)}:</strong>{" "}
                    {invitableRoleHint(role)}{" "}
                  </span>
                ))}
              </Text>
            </Stack>
          </Form>
        </DataPanel>

        {loaderData.invitations.length > 0 ? (
          <DataPanel title="Ждут принятия">
            <Stack gap="sm">
              {loaderData.invitations.map((invitation, index) => (
                <Fragment key={invitation.id}>
                  {index === 0 ? null : <Divider />}
                  <Group
                    justify="space-between"
                    align="center"
                    wrap="wrap"
                    gap="sm"
                  >
                    <Stack gap={0} style={{ minWidth: 0 }}>
                      <Text
                        size="sm"
                        fw={500}
                        style={{ overflowWrap: "anywhere" }}
                      >
                        {invitation.email} · {invitation.roleLabel}
                      </Text>
                      <Text size="xs" c="dimmed">
                        {invitation.stateLabel} · до{" "}
                        {formatRuDate(invitation.expiresAt)}
                      </Text>
                    </Stack>
                    <Group gap="xs" wrap="wrap">
                      <CopyButton value={invitation.url}>
                        {({ copied, copy }) => (
                          <Button size="xs" variant="light" onClick={copy}>
                            {copied ? "Скопировано" : "Ссылка"}
                          </Button>
                        )}
                      </CopyButton>
                      <Form method="post">
                        <input type="hidden" name="intent" value="revoke" />
                        <input
                          type="hidden"
                          name="invitationId"
                          value={invitation.id}
                        />
                        <Button
                          size="xs"
                          variant="subtle"
                          color="red"
                          type="submit"
                        >
                          Отозвать
                        </Button>
                      </Form>
                    </Group>
                  </Group>
                </Fragment>
              ))}
            </Stack>
          </DataPanel>
        ) : null}

        <DataPanel title="Участники">
          {loaderData.members.length === 0 ? (
            <EmptyState
              title="Пока никого"
              description="Приглашение придёт на почту, а ссылку можно скопировать и передать вручную."
            />
          ) : (
            <Stack gap="md">
              {loaderData.members.map((member, index) => (
                <Fragment key={member.memberId}>
                  {index === 0 ? null : <Divider />}
                  <Stack gap="sm">
                    <Group justify="space-between" wrap="wrap" gap="sm">
                      <Stack gap={0} style={{ minWidth: 0 }}>
                        <Text fw={600} style={{ overflowWrap: "anywhere" }}>
                          {member.name || "Без имени"}
                        </Text>
                        <Text
                          size="xs"
                          c="dimmed"
                          style={{ overflowWrap: "anywhere" }}
                        >
                          {member.email}
                        </Text>
                      </Stack>
                      <Badge variant="light">{member.roleLabel}</Badge>
                    </Group>

                    <Group align="flex-end" wrap="wrap" gap="sm">
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value="change-role"
                        />
                        <input
                          type="hidden"
                          name="userId"
                          value={member.userId}
                        />
                        <NativeSelect
                          label="Роль"
                          name="role"
                          size="sm"
                          defaultValue={member.role}
                          data={INVITABLE_ROLES.map((role) => ({
                            value: role,
                            label: invitableRoleLabel(role),
                          }))}
                        />
                        <Button
                          type="submit"
                          variant="default"
                          size="sm"
                          mt="xs"
                        >
                          Сохранить роль
                        </Button>
                      </Form>
                      <Form method="post">
                        <input
                          type="hidden"
                          name="intent"
                          value="remove-member"
                        />
                        <input
                          type="hidden"
                          name="userId"
                          value={member.userId}
                        />
                        <Button
                          type="submit"
                          color="red"
                          variant="subtle"
                          size="sm"
                        >
                          Удалить из команды
                        </Button>
                      </Form>
                    </Group>

                    <Divider />

                    <Form method="post">
                      <input
                        type="hidden"
                        name="intent"
                        value="assign-objects"
                      />
                      <input
                        type="hidden"
                        name="userId"
                        value={member.userId}
                      />
                      <Stack gap="xs">
                        <Text size="sm" fw={500}>
                          Объекты
                        </Text>
                        {loaderData.objects.length === 0 ? (
                          <EmptyState
                            title="Пока нет объектов"
                            description="Сначала создайте объект — без него участник не увидит ни одной сметы."
                          />
                        ) : (
                          <Checkbox.Group
                            defaultValue={member.objectIds}
                            name="objectIds"
                          >
                            <Stack gap={6}>
                              {loaderData.objects.map((object) => (
                                <Checkbox
                                  key={object.id}
                                  value={object.id}
                                  label={object.name}
                                />
                              ))}
                            </Stack>
                          </Checkbox.Group>
                        )}
                        <Button
                          type="submit"
                          variant="default"
                          size="sm"
                          w="fit-content"
                        >
                          Сохранить объекты
                        </Button>
                      </Stack>
                    </Form>
                  </Stack>
                </Fragment>
              ))}
            </Stack>
          )}
        </DataPanel>

        <DataPanel title="Журнал действий">
          {loaderData.activity.length === 0 ? (
            <EmptyState
              title="Журнал пуст"
              description="Здесь появятся приглашения, роли и назначения объектов."
            />
          ) : (
            <Table.ScrollContainer minWidth={420}>
              <Table highlightOnHover>
                <Table.Thead>
                  <Table.Tr>
                    <Table.Th>Когда</Table.Th>
                    <Table.Th>Кто</Table.Th>
                    <Table.Th>Что</Table.Th>
                  </Table.Tr>
                </Table.Thead>
                <Table.Tbody>
                  {loaderData.activity.map((entry) => (
                    <Table.Tr key={entry.id}>
                      <Table.Td>
                        <Text size="sm">{entry.createdAtLabel}</Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">
                          {entry.actorName ?? "Удалённый аккаунт"}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm">{entry.actionLabel}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Table.ScrollContainer>
          )}
        </DataPanel>

        <Text size="xs" c="dimmed">
          Журнал хранит только идентификаторы и тип действия: адреса и имена
          участников остаются в карточках аккаунтов.
        </Text>

        <Anchor component={Link} to="/dashboard" size="sm">
          Назад в панель
        </Anchor>
      </PageGrid>
    </PageShell>
  );
}
