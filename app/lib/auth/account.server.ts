import { and, desc, eq, gt, isNotNull } from "drizzle-orm";
import { redirectDocument } from "react-router";
import { z } from "zod";

import { runBillingAction } from "../billing/checkout.server";
import { prepareAccountDeletion } from "../billing/subscription.server";
import { db } from "../db/db.server";
import { estimateAttachment } from "../db/estimates-schema";
import { floorPlan } from "../db/floor-plan-schema";
import {
  getNotificationPreferences,
  saveNotificationPreferences,
} from "../notifications/preferences.server";
import { leaveTeam } from "../team/team.server";
import { telegramConfig } from "../telegram/config.server";
import { issueTelegramLinkCode, unlinkTelegram } from "../telegram/link.server";
import {
  deleteStoredUserAvatar,
  isUserAvatarKey,
  saveUserAvatar,
} from "../profile/avatar.server";
import { AVATAR_MAX_BYTES, validateAvatar } from "../profile/logo";
import { deleteUploadBytes } from "../photos/storage.server";
import * as schema from "../db/schema";
import { auth, type Session } from "./auth.server";
import { callAuthApi, type AuthFailure } from "./auth-error.server";
import { audit } from "./audit.server";
import type { EmailChangePhase } from "./email-change-phase";
import { requestedEmailChange } from "./email-change-phase";
import { deliverPasswordChangedEmail } from "./email-events.server";
import { passwordIssue } from "./password-policy";
import { HOME_PATH } from "./paths";
import {
  AUTH_RATE_LIMITS,
  clientIp,
  consumeRateLimit,
  rateLimitMessage,
  rateLimitOutcome,
} from "./rate-limit.server";
import { logPhase } from "./phase-log.server";
import { authResponseHeaders } from "./session-response.server";
import { appLink } from "./urls";
import { accountVerificationPhase } from "./verification-phase";
import { emailVerificationRequired } from "./verification-policy.server";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const GENERIC_ERROR = "Что-то пошло не так. Попробуйте ещё раз.";

const intents = z.enum([
  "profile",
  "upload-avatar",
  "delete-avatar",
  "password",
  "email",
  "revoke-session",
  "revoke-others",
  "resend-verification",
  "notifications",
  "telegram-link",
  "telegram-unlink",
  "delete",
  "leave-team",
  // The billing page's "stop paying" controls also work from here; the cases
  // below delegate to the one billing flow.
  "cancel-at-period-end",
  "cancel-now",
  "remove-card",
  "resume-subscription",
]);

export type AccountActionData = {
  ok?: string;
  error?: string;
  /** Field-level messages for the password form. */
  fieldErrors?: {
    newPassword?: string;
    confirmPassword?: string;
  };
  /**
   * The email intent's success outcome. The change is not persisted: the
   * account row still holds the old address until the new one is confirmed.
   */
  phase?: EmailChangePhase;
  /** The one-time Telegram code, shown once; never read back from the DB. */
  telegramCode?: string;
};

export type AccountOutcome =
  | {
      type: "result";
      data: AccountActionData;
      status: number;
      headers?: Headers;
    }
  | { type: "redirect"; response: Response };

export type AccountSession = {
  id: string;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: Date;
  expiresAt: Date;
  isCurrent: boolean;
};

function formString(
  formData: FormData,
  name: string,
  { trim = true }: { trim?: boolean } = {},
): string {
  const value = formData.get(name);

  if (typeof value !== "string") return "";

  return trim ? value.trim() : value;
}

function result(
  data: AccountActionData,
  status = 200,
  headers?: Headers,
): AccountOutcome {
  return { type: "result", data, status, headers };
}

function blocked(limit: ReturnType<typeof consumeRateLimit>): AccountOutcome {
  return result({ error: rateLimitMessage(limit) }, 429);
}

function failureMessage(failure: AuthFailure, fallback: string) {
  if (failure.code === "INVALID_PASSWORD") {
    return "Текущий пароль указан неверно.";
  }

  if (
    failure.code === "SESSION_NOT_FRESH" ||
    failure.code === "SESSION_EXPIRED"
  ) {
    return "Войдите заново, чтобы продолжить.";
  }

  if (failure.code === "PASSWORD_ALREADY_SET") {
    return "У этого аккаунта уже есть пароль. Обновите страницу, чтобы изменить его.";
  }

  if (failure.code === "CREDENTIAL_ACCOUNT_NOT_FOUND") {
    return "У этого аккаунта ещё нет пароля. Обновите страницу, чтобы задать его.";
  }

  return fallback;
}

/**
 * Whether this account has a password credential. OAuth-only accounts do not,
 * so the account page offers "Set password" instead of "Change password" and
 * can delete without asking for a password Better Auth never stored.
 */
export async function userHasPassword(userId: string): Promise<boolean> {
  const [account] = await db
    .select({ id: schema.account.id })
    .from(schema.account)
    .where(
      and(
        eq(schema.account.userId, userId),
        eq(schema.account.providerId, "credential"),
        isNotNull(schema.account.password),
      ),
    )
    .limit(1);

  return Boolean(account);
}

/**
 * Every mutation the account page can perform, in one module. The route only
 * maps the outcome: it does not validate fields or call Better Auth itself,
 * mirroring the credential flow.
 */
export async function runAccountAction(
  request: Request,
  formData: FormData,
  session: Session,
): Promise<AccountOutcome> {
  const parsedIntent = intents.safeParse(formData.get("intent"));

  if (!parsedIntent.success) {
    return result({ error: "Неизвестное действие." }, 400);
  }

  const userId = session.user.id;
  const ip = clientIp(request);

  switch (parsedIntent.data) {
    case "profile": {
      const name = formString(formData, "name");

      if (name.length > 80) {
        return result({ error: "Используйте не более 80 символов." }, 400);
      }

      const limit = consumeRateLimit(
        "account:profile:" + userId,
        AUTH_RATE_LIMITS.accountSensitiveByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      const call = await callAuthApi(
        () =>
          auth.api.updateUser({
            body: { name },
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result(
          { error: failureMessage(call.failure, GENERIC_ERROR) },
          call.failure.status,
        );
      }

      audit("account.profile-updated", { userId, ip });

      return result(
        { ok: "Профиль обновлён." },
        200,
        authResponseHeaders(call.response),
      );
    }

    case "upload-avatar": {
      const file = formData.get("avatar");

      if (!file || typeof file === "string" || file.size === 0) {
        return result({ error: "Выберите файл аватара." }, 400);
      }

      if (file.size > AVATAR_MAX_BYTES) {
        return result({ error: "Аватар не больше 1 МБ." }, 400);
      }

      const bytes = new Uint8Array(await file.arrayBuffer());
      const validated = validateAvatar(bytes);

      if (!validated.ok) {
        return result({ error: validated.error }, 400);
      }

      const storageKey = await saveUserAvatar(
        userId,
        validated.mimeType,
        bytes,
      );
      const previous = session.user.image;

      try {
        const call = await callAuthApi(
          () =>
            auth.api.updateUser({
              body: { image: storageKey },
              headers: request.headers,
              asResponse: true,
            }),
          GENERIC_ERROR,
        );

        if (!call.ok) {
          await deleteStoredUserAvatar(userId, storageKey);

          return result(
            { error: failureMessage(call.failure, GENERIC_ERROR) },
            call.failure.status,
          );
        }

        await deleteStoredUserAvatar(userId, previous);
        audit("account.avatar-updated", { userId, ip });

        return result(
          { ok: "Аватар обновлён." },
          200,
          authResponseHeaders(call.response),
        );
      } catch (error) {
        await deleteStoredUserAvatar(userId, storageKey);
        throw error;
      }
    }

    case "delete-avatar": {
      const previous = session.user.image;

      if (!previous) {
        return result({ error: "Аватар не загружен." }, 400);
      }

      const call = await callAuthApi(
        () =>
          auth.api.updateUser({
            body: { image: null },
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result(
          { error: failureMessage(call.failure, GENERIC_ERROR) },
          call.failure.status,
        );
      }

      await deleteStoredUserAvatar(userId, previous);
      audit("account.avatar-deleted", { userId, ip });

      return result(
        { ok: "Аватар удалён." },
        200,
        authResponseHeaders(call.response),
      );
    }

    case "leave-team": {
      if (!(await leaveTeam(userId))) {
        return result({ error: "Вы не состоите в команде." }, 409);
      }

      audit("account.team-left", { userId, ip });

      return result({ ok: "Вы вышли из команды." }, 200);
    }

    case "password": {
      const currentPassword = formString(formData, "currentPassword", {
        trim: false,
      });
      const newPassword = formString(formData, "newPassword", {
        trim: false,
      });
      const confirmPassword = formString(formData, "confirmPassword", {
        trim: false,
      });
      // The page renders the current-password field only for accounts that
      // already have one. A crafted request cannot skip the check: with no
      // current password the set-password endpoint rejects an existing one.
      const hasPassword = currentPassword.length > 0;

      const issue = passwordIssue(newPassword);
      if (issue) return result({ error: issue }, 400);

      if (newPassword !== confirmPassword) {
        return result({ error: "Пароли не совпадают." }, 400);
      }

      const limit = consumeRateLimit(
        "account:password:" + userId,
        AUTH_RATE_LIMITS.accountSensitiveByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      const call = await callAuthApi(
        () =>
          hasPassword
            ? auth.api.changePassword({
                body: {
                  currentPassword,
                  newPassword,
                  revokeOtherSessions: true,
                },
                headers: request.headers,
                asResponse: true,
              })
            : auth.api.setPassword({
                body: { newPassword },
                headers: request.headers,
                asResponse: true,
              }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result(
          { error: failureMessage(call.failure, GENERIC_ERROR) },
          call.failure.status,
        );
      }

      await deliverPasswordChangedEmail(session.user);
      audit(hasPassword ? "account.password-changed" : "account.password-set", {
        userId,
        ip,
      });

      return result(
        {
          ok: hasPassword
            ? "Пароль обновлён. Остальные сессии завершены."
            : "Пароль задан. Теперь можно входить по электронной почте и паролю.",
        },
        200,
        authResponseHeaders(call.response),
      );
    }

    case "email": {
      const newEmail = formString(formData, "email").toLowerCase();

      if (!EMAIL_PATTERN.test(newEmail)) {
        return result(
          { error: "Укажите корректный адрес электронной почты." },
          400,
        );
      }

      if (newEmail === session.user.email.toLowerCase()) {
        return result({ error: "Это уже ваш адрес электронной почты." }, 400);
      }

      const limit = consumeRateLimit(
        "account:email:" + userId,
        AUTH_RATE_LIMITS.accountEmailByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      // The confirmation link is an email, so a provider rejection escapes
      // here the same way it does from the sign-in page.
      const call = await callAuthApi(
        () =>
          auth.api.changeEmail({
            body: { newEmail, callbackURL: appLink("/account") },
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result(
          { error: failureMessage(call.failure, GENERIC_ERROR) },
          call.failure.status,
        );
      }

      audit("account.email-change-requested", { userId, ip });

      const change = requestedEmailChange(newEmail);
      logPhase(
        "email-change",
        "current",
        "change_requested",
        change.phase,
        "applied",
      );

      return result(
        {
          ok: "Подтвердите смену адреса по ссылке в письме, отправленном на новый адрес.",
          phase: change,
        },
        200,
        authResponseHeaders(call.response),
      );
    }

    case "revoke-session": {
      const sessionId = formString(formData, "sessionId");

      if (!sessionId) {
        return result({ error: "Неизвестная сессия." }, 400);
      }

      const [row] = await db
        .select({ token: schema.session.token })
        .from(schema.session)
        .where(
          and(
            eq(schema.session.id, sessionId),
            eq(schema.session.userId, userId),
          ),
        )
        .limit(1);

      if (!row) {
        return result({ error: "Эта сессия больше не существует." }, 404);
      }

      if (row.token === session.session.token) {
        return result(
          { error: "Чтобы завершить текущую сессию, используйте «Выйти»." },
          400,
        );
      }

      const call = await callAuthApi(
        () =>
          auth.api.revokeSession({
            body: { token: row.token },
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result({ error: GENERIC_ERROR }, call.failure.status);
      }

      audit("account.session-revoked", { userId, ip, sessionId });

      return result({ ok: "Сессия завершена." });
    }

    case "revoke-others": {
      const limit = consumeRateLimit(
        "account:revoke-others:" + userId,
        AUTH_RATE_LIMITS.accountSensitiveByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      const call = await callAuthApi(
        () =>
          auth.api.revokeOtherSessions({
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result({ error: GENERIC_ERROR }, call.failure.status);
      }

      audit("account.other-sessions-revoked", { userId, ip });

      return result({ ok: "Все остальные сессии завершены." });
    }

    case "resend-verification": {
      const verification = accountVerificationPhase(session.user, {
        verificationRequired: emailVerificationRequired,
      });

      if (verification === "verified") {
        return result({ ok: "Ваша почта уже подтверждена." });
      }

      const limit = consumeRateLimit(
        "account:verification:" + userId,
        AUTH_RATE_LIMITS.resendVerificationByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      const call = await callAuthApi(
        () =>
          auth.api.sendVerificationEmail({
            body: {
              email: session.user.email,
              callbackURL: appLink("/account"),
            },
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result({ error: GENERIC_ERROR }, call.failure.status);
      }

      // The configured sendVerificationEmail callback owns the URL and the
      // delivery; this action only proves the endpoint is wired.
      audit("email.verification-resent", { userId, ip });

      return result({ ok: "Письмо для подтверждения отправлено." });
    }

    case "notifications": {
      await saveNotificationPreferences(userId, {
        emailEnabled: formData.get("email") === "on",
        telegramEnabled: formData.get("telegram") === "on",
        pushEnabled: formData.get("push") === "on",
        digestEnabled: formData.get("digest") === "on",
      });

      audit("account.notifications-updated", { userId, ip });

      return result({ ok: "Настройки уведомлений сохранены." });
    }

    case "telegram-link": {
      const limit = consumeRateLimit("account:telegram-link:" + userId, {
        limit: telegramConfig().linkCodesPerHour,
        windowMs: 60 * 60_000,
      });
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      const issued = await issueTelegramLinkCode(userId);

      audit("account.telegram-link-code", { userId, ip });

      return result({
        ok: "Код для привязки Telegram создан.",
        telegramCode: issued.formattedCode,
      });
    }

    case "telegram-unlink": {
      const removed = await unlinkTelegram(userId);

      if (removed) {
        const preferences = await getNotificationPreferences(userId);

        if (preferences.telegramEnabled) {
          await saveNotificationPreferences(userId, {
            ...preferences,
            telegramEnabled: false,
          });
        }
      }

      audit("account.telegram-unlinked", { userId, ip });

      return result({
        ok: removed ? "Telegram отвязан." : "Telegram уже не был привязан.",
      });
    }

    case "cancel-at-period-end":
    case "cancel-now":
    case "remove-card":
    case "resume-subscription": {
      return runBillingAction(request, formData, session);
    }

    case "delete": {
      const password = formString(formData, "password", { trim: false });
      const hasPassword = await userHasPassword(userId);
      const confirmed = formData.get("confirmDelete") === "yes";

      if (hasPassword && !password) {
        return result({ error: "Введите пароль, чтобы удалить аккаунт." }, 400);
      }

      if (!hasPassword && !confirmed) {
        return result(
          { error: "Подтвердите, что хотите удалить аккаунт." },
          400,
        );
      }

      const limit = consumeRateLimit(
        "account:delete:" + userId,
        AUTH_RATE_LIMITS.accountSensitiveByUser,
      );
      if (rateLimitOutcome(limit).phase === "blocked") return blocked(limit);

      // A paid subscription must not be deleted out from under a live saved
      // method. The helper refuses while access is granted, and otherwise
      // clears the method, cancels the row and revokes the consent before
      // Better Auth removes the user.
      // Collect the file keys before the cascade removes the rows that name
      // them. Deleting files first would leave rows pointing at missing files
      // if Better Auth then refused the deletion.
      const uploadKeys = await ownedUploadKeys(userId);

      const deletion = await prepareAccountDeletion(userId);

      if (!deletion.allowed) {
        return result({ error: deletion.message }, 409);
      }

      const call = await callAuthApi(
        () =>
          auth.api.deleteUser({
            body: hasPassword ? { password } : {},
            headers: request.headers,
            asResponse: true,
          }),
        GENERIC_ERROR,
      );

      if (!call.ok) {
        return result(
          { error: failureMessage(call.failure, GENERIC_ERROR) },
          call.failure.status,
        );
      }

      await deleteOwnedUploads(uploadKeys);

      audit("account.deleted", {
        userId,
        ip,
        email: session.user.email,
        uploads: uploadKeys.length,
      });

      return {
        type: "redirect",
        response: redirectDocument(HOME_PATH, {
          headers: authResponseHeaders(call.response),
        }),
      };
    }
  }
}

/**
 * Every upload file the account owns. Photo rows and floor plans keep only a
 * storage key; the rows go with the user cascade, so the keys are read first.
 */
async function ownedUploadKeys(userId: string): Promise<string[]> {
  const [photos, plans, accounts] = await Promise.all([
    db
      .select({ storageKey: estimateAttachment.storageKey })
      .from(estimateAttachment)
      .where(eq(estimateAttachment.userId, userId)),
    db
      .select({ storageKey: floorPlan.storageKey })
      .from(floorPlan)
      .where(
        and(eq(floorPlan.userId, userId), isNotNull(floorPlan.storageKey)),
      ),
    db
      .select({ image: schema.user.image })
      .from(schema.user)
      .where(eq(schema.user.id, userId))
      .limit(1),
  ]);
  const avatar = accounts[0]?.image;

  return [
    ...new Set([
      ...[...photos, ...plans]
        .map((row) => row.storageKey)
        .filter((key): key is string => Boolean(key)),
      ...(isUserAvatarKey(userId, avatar) ? [avatar] : []),
    ]),
  ];
}

/**
 * Remove the account's files after the database rows are gone. One failed
 * unlink must not turn a completed account deletion into an error page, so
 * each failure is logged and the rest still run.
 */
async function deleteOwnedUploads(keys: string[]): Promise<void> {
  const outcomes = await Promise.allSettled(
    keys.map((key) => deleteUploadBytes(key)),
  );
  const failed = outcomes.filter((outcome) => outcome.status === "rejected");

  if (failed.length > 0) {
    console.error(
      "Account deletion left upload files behind",
      failed.map((outcome) => (outcome as PromiseRejectedResult).reason),
    );
  }
}

/**
 * How many sessions the account page lists. A device that never signs out and
 * signs in from many places would otherwise grow the page (and the query)
 * without bound.
 */
const SESSION_LIST_LIMIT = 50;

const sessionColumns = {
  id: schema.session.id,
  token: schema.session.token,
  userAgent: schema.session.userAgent,
  ipAddress: schema.session.ipAddress,
  createdAt: schema.session.createdAt,
  expiresAt: schema.session.expiresAt,
};

/**
 * Active sessions for the account page. Read from the row rather than Better
 * Auth's `listSessions`, which is behind the fresh-session gate; a session
 * older than a day would otherwise make the page unusable. Tokens never leave
 * the server: revocation looks the token up by id.
 */
export async function listSessionsForUser(
  userId: string,
  currentToken: string,
): Promise<AccountSession[]> {
  const now = new Date();
  const rows = await db
    .select(sessionColumns)
    .from(schema.session)
    .where(
      and(eq(schema.session.userId, userId), gt(schema.session.expiresAt, now)),
    )
    .orderBy(desc(schema.session.createdAt))
    .limit(SESSION_LIST_LIMIT);

  // The current device must always be listed, even when it falls outside the
  // most recent window: without it the page loses its "This device" marker.
  if (!rows.some((row) => row.token === currentToken)) {
    const [current] = await db
      .select(sessionColumns)
      .from(schema.session)
      .where(
        and(
          eq(schema.session.userId, userId),
          eq(schema.session.token, currentToken),
          gt(schema.session.expiresAt, now),
        ),
      )
      .limit(1);

    if (current) rows.push(current);
  }

  return rows.map(({ token, ...row }) => ({
    ...row,
    isCurrent: token === currentToken,
  }));
}
