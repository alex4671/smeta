import { Anchor, Group, Text } from "@mantine/core";

import type { Locale } from "../../lib/i18n/locale";
import { t } from "../../lib/i18n/messages";

export type PublicLanguageLink = {
  locale: Locale;
  label: string;
  href: string;
  active: boolean;
};

/**
 * The customer's language switch. It is a row of real links, not a client
 * state toggle: the server renders the chosen language, the `lang` parameter
 * makes the choice shareable, and the loader remembers it in a cookie.
 */
export function PublicLanguageSwitcher({
  locale,
  languages,
}: {
  locale: Locale;
  languages: readonly PublicLanguageLink[];
}) {
  return (
    <Group gap="sm" wrap="wrap" justify="flex-end" align="center">
      <Text size="xs" c="dimmed">
        {t(locale, "public.language")}
      </Text>
      {languages.map((language) => (
        <Anchor
          key={language.locale}
          href={language.href}
          size="sm"
          fw={language.active ? 700 : 400}
          c={language.active ? undefined : "dimmed"}
          underline={language.active ? "always" : "hover"}
          aria-current={language.active ? "true" : undefined}
          data-testid={"public-language-" + language.locale}
          style={{
            minHeight: 44,
            display: "inline-flex",
            alignItems: "center",
          }}
        >
          {language.label}
        </Anchor>
      ))}
    </Group>
  );
}
