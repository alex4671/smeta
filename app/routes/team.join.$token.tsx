import {
  Alert,
  Anchor,
  Button,
  Container,
  Group,
  Paper,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { data, Form, Link, redirect } from "react-router";

import type { Route } from "./+types/team.join.$token";
import { Notification } from "../components/Notification";
import { optionalSession } from "../lib/auth/session.server";
import {
  acceptTeamInvitation,
  findInvitationByToken,
} from "../lib/team/team.server";
import { invitableRoleLabel, invitationStateLabel } from "../lib/team/team";
import { formatRuDate } from "../lib/utils/dates";

export function meta() {
  return [
    { title: "Приглашение в команду – Смета" },
    { name: "robots", content: "noindex, nofollow" },
  ];
}

const FAILURES: Record<string, string> = {
  not_found: "Приглашение не найдено. Попросите владельца создать новое.",
  email_mismatch:
    "Приглашение выписано на другой адрес. Войдите под адресом, на который оно пришло.",
  not_entitled:
    "Владелец больше не на тарифе «Бригада», поэтому команда недоступна.",
  seat_limit: "В команде владельца не осталось свободных мест.",
  already_in_team: "Этот аккаунт уже состоит в другой команде.",
  not_pending: "Приглашение уже принято, отозвано или истекло.",
};

function invitationNext(token: string): string {
  return "/team/join/" + token;
}

export async function loader({ request, params }: Route.LoaderArgs) {
  const invitation = await findInvitationByToken(params.token);

  if (!invitation) {
    throw new Response("Приглашение не найдено", {
      status: 404,
      statusText: "Not Found",
    });
  }

  const session = await optionalSession(request);
  const emailMatches =
    session !== null &&
    session.user.email.trim().toLowerCase() === invitation.email;

  return {
    invitation: {
      ownerName: invitation.ownerName,
      invitedEmail: invitation.email,
      roleLabel: invitableRoleLabel(invitation.role),
      state: invitation.state,
      stateLabel: invitationStateLabel(invitation.state),
      expiresAtLabel: formatRuDate(invitation.expiresAt),
    },
    signedIn: session !== null,
    emailMatches,
    next: invitationNext(params.token),
  };
}

export async function action({ request, params }: Route.ActionArgs) {
  const session = await optionalSession(request);

  if (!session) {
    throw redirect(
      "/login?next=" + encodeURIComponent(invitationNext(params.token)),
    );
  }

  const result = await acceptTeamInvitation({
    token: params.token,
    userId: session.user.id,
    userEmail: session.user.email,
  });

  if (!result.ok) {
    return data(
      { error: FAILURES[result.reason] ?? "Не удалось принять приглашение." },
      { status: result.reason === "not_found" ? 404 : 400 },
    );
  }

  throw redirect("/dashboard");
}

export default function JoinTeam({
  loaderData,
  actionData,
}: Route.ComponentProps) {
  const { invitation, signedIn, emailMatches, next } = loaderData;
  const canAccept = signedIn && emailMatches && invitation.state === "pending";

  return (
    <Container size="sm" py={{ base: "xl", sm: 80 }}>
      <Paper withBorder p="xl" radius="md">
        <Stack gap="md">
          <Stack gap={4}>
            <Title order={1} size="h3">
              Приглашение в команду
            </Title>
            <Text c="dimmed">
              {invitation.ownerName} приглашает вас с ролью «
              {invitation.roleLabel}».
            </Text>
            <Text size="sm" c="dimmed">
              {invitation.stateLabel} · действует до {invitation.expiresAtLabel}
            </Text>
          </Stack>

          {actionData?.error ? (
            <Notification
              type="error"
              message={actionData.error}
              resetKey={actionData}
            />
          ) : null}

          {invitation.state !== "pending" ? (
            <Alert color="gray" title="Приглашение больше не действует">
              {invitation.stateLabel}. Попросите владельца команды создать новое
              приглашение.
            </Alert>
          ) : null}

          {!signedIn ? (
            <Stack gap="sm">
              <Text size="sm">
                Войдите или создайте аккаунт с адресом, на который пришло
                приглашение. После входа вы вернётесь на эту страницу.
              </Text>
              <Group wrap="wrap">
                <Button
                  component={Link}
                  to={"/login?next=" + encodeURIComponent(next)}
                >
                  Войти
                </Button>
                <Button
                  component={Link}
                  variant="default"
                  to={"/signup?next=" + encodeURIComponent(next)}
                >
                  Создать аккаунт
                </Button>
              </Group>
            </Stack>
          ) : null}

          {signedIn && !emailMatches ? (
            <Alert color="red" title="Другой адрес">
              Это приглашение выписано на {invitation.invitedEmail}. Войдите под
              этим адресом или попросите новое приглашение.
            </Alert>
          ) : null}

          {canAccept ? (
            <Form method="post">
              <Button type="submit" fullWidth>
                Принять приглашение
              </Button>
            </Form>
          ) : null}

          {signedIn && invitation.state === "accepted" ? (
            <Anchor component={Link} to="/dashboard">
              Перейти в панель управления
            </Anchor>
          ) : null}
        </Stack>
      </Paper>
    </Container>
  );
}
