import { Anchor, Box, Container, Group, Stack, Text } from "@mantine/core";
import { Link } from "react-router";

import classes from "../styles/SiteFooter.module.css";

/** Product pages reachable without an account, beyond the legal documents. */
export const PUBLIC_FOOTER_LINKS = [
  { href: "/sostavit-smetu", label: "Составить смету онлайн" },
  { href: "/shablony", label: "Шаблоны смет" },
  { href: "/smeta-na-remont", label: "Как составить смету" },
  { href: "/sravnenie-programm-dlya-smet", label: "Сравнение программ" },
  { href: "/ceny", label: "Цены по регионам" },
  { href: "/audit", label: "Проверить смету" },
  { href: "/demo", label: "Демо-редактор" },
] as const;

/**
 * One list for every public surface. The landing, the legal layout and the
 * authenticated shell render the same links, so a document cannot be published
 * without a way to reach it.
 */
export const LEGAL_FOOTER_LINKS = [
  { href: "/legal/offer", label: "Публичная оферта" },
  { href: "/legal/privacy", label: "Политика конфиденциальности" },
  { href: "/legal/refunds", label: "Правила возврата" },
  {
    href: "/legal/consents/personal-data",
    label: "Согласие на обработку данных",
  },
  { href: "/legal/consents/autopayment", label: "Согласие на автоплатежи" },
  { href: "/account", label: "Аккаунт и данные" },
] as const;

export function SiteFooter() {
  return (
    <Box
      component="footer"
      py="lg"
      style={{ borderTop: "1px solid var(--mantine-color-default-border)" }}
    >
      <Container size="lg">
        <Stack gap="sm">
          <Group gap="md" wrap="wrap">
            {[...PUBLIC_FOOTER_LINKS, ...LEGAL_FOOTER_LINKS].map((link) => (
              <Anchor
                key={link.href}
                component={Link}
                to={link.href}
                c="dimmed"
                size="sm"
                underline="hover"
                className={classes.link}
              >
                {link.label}
              </Anchor>
            ))}
            <Anchor
              href="mailto:al.kulchenko@gmail.com"
              c="dimmed"
              size="sm"
              underline="hover"
              className={classes.link}
            >
              Поддержка: al.kulchenko@gmail.com
            </Anchor>
          </Group>
          <Group justify="space-between" gap="sm" wrap="wrap">
            <Text size="sm" c="dimmed">
              Смета — сметы и КП для ремонтных бригад. Ответим в течение
              рабочего дня.
            </Text>
            <Text size="sm" c="dimmed">
              2026
            </Text>
          </Group>
        </Stack>
      </Container>
    </Box>
  );
}
