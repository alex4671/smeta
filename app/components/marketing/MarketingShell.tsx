import { Button, Container } from "@mantine/core";
import { Link } from "react-router";

import { SiteFooter } from "../SiteFooter";
import "./marketing.css";
import classes from "./MarketingShell.module.css";

const NAV = [
  { to: "/shablony", label: "Шаблоны" },
  { to: "/smeta-na-remont", label: "Как составить смету" },
  { to: "/dlya-brigad", label: "Для бригад" },
  { to: "/ceny", label: "Цены" },
] as const;

/**
 * The warm paper tokens and Mantine overrides on their own. The demo editor
 * keeps its own product chrome but shares the palette of the landing.
 */
export function MarketingRoot({ children }: { children: React.ReactNode }) {
  return <div className="marketing-root">{children}</div>;
}

/**
 * The public chrome shared by every marketing page: the same announcement
 * strip, wordmark header and footer as the landing, so a visitor who arrives
 * from search cannot tell whether they landed on the homepage or a guide.
 */
export function MarketingShell({ children }: { children: React.ReactNode }) {
  return (
    <MarketingRoot>
      <a className={classes.skip} href="#main-content">
        Перейти к содержанию
      </a>

      <div className={classes.announcement}>
        <Container size="lg">
          <div className={classes.announcementInner}>
            <span>Для бригад, прорабов и ИП в отделке</span>
            <span className={classes.announcementRight}>
              3 сметы бесплатно · без карты
            </span>
          </div>
        </Container>
      </div>

      <header className={classes.header}>
        <Container size="lg">
          <div className={classes.headerInner}>
            <Link
              to="/"
              className={classes.wordmark}
              aria-label="Смета — на главную"
            >
              СМЕТА<span>®</span>
            </Link>

            <nav className={classes.nav} aria-label="Основная навигация">
              {NAV.map((item) => (
                <Link key={item.to} to={item.to}>
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className={classes.actions}>
              <Button component={Link} to="/demo" variant="default" size="sm">
                Демо
              </Button>
              <Link to="/login" className={classes.login}>
                Войти
              </Link>
              <Button component={Link} to="/signup" size="sm">
                Создать смету
              </Button>
            </div>
          </div>
        </Container>
      </header>

      <main id="main-content" className={classes.main}>
        {children}
      </main>

      <SiteFooter />
    </MarketingRoot>
  );
}
