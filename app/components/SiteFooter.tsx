import { Box, Container } from "@mantine/core";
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
    <Box component="footer" className={classes.root}>
      <Container size="lg">
        <div className={classes.top}>
          <div className={classes.brand}>
            <Link
              to="/"
              className={classes.wordmark}
              aria-label="Смета — на главную"
            >
              СМЕТА<span>®</span>
            </Link>
            <p className={classes.tagline}>
              Сметы и КП для ремонтных бригад. Считайте, согласуйте и получайте
              оплату в одном процессе.
            </p>
            <a href="mailto:al.kulchenko@gmail.com" className={classes.mail}>
              al.kulchenko@gmail.com
            </a>
          </div>

          <div className={classes.twoColumns}>
            <div className={classes.column}>
              <span className={classes.label}>Продукт</span>
              {PUBLIC_FOOTER_LINKS.map((link) => (
                <Link key={link.href} to={link.href} className={classes.link}>
                  {link.label}
                </Link>
              ))}
            </div>

            <div className={classes.column}>
              <span className={classes.label}>Документы</span>
              {LEGAL_FOOTER_LINKS.map((link) => (
                <Link key={link.href} to={link.href} className={classes.link}>
                  {link.label}
                </Link>
              ))}
            </div>
          </div>
        </div>

        <div className={classes.bottom}>
          <span>© 2026 Смета. Ответим в течение рабочего дня.</span>
          <span>Смета, КП, акты и оплаты для ремонта.</span>
        </div>
      </Container>
    </Box>
  );
}
