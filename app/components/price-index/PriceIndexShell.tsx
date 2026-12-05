import { Button, Container, Title } from "@mantine/core";
import IconArrowUpRight from "@tabler/icons-react/icons/IconArrowUpRight";
import { Link } from "react-router";

import { MarketingShell } from "../marketing/MarketingShell";
import classes from "./PriceIndexShell.module.css";

/**
 * The public shell of the price index. It has no session, no app chrome and no
 * customer data: a visitor arrives from search, reads a market figure, and can
 * leave or start their own estimate.
 */
export function PriceIndexShell({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: React.ReactNode;
}) {
  return (
    <MarketingShell>
      <article>
        <header className={classes.hero}>
          <Container size="lg">
            <nav className={classes.breadcrumbs} aria-label="Хлебные крошки">
              <Link to="/">Смета</Link>
              <span className={classes.crumbArrow}>→</span>
              <Link to="/ceny">Индекс цен</Link>
            </nav>

            <div className={classes.eyebrow}>
              Индекс цен · обезличенные прайсы
            </div>

            <Title order={1} className={classes.title}>
              {title}
            </Title>

            <p className={classes.lead}>{intro}</p>
          </Container>
        </header>

        <section className={classes.body}>
          <Container size="lg">
            <div className={classes.grid}>
              <aside className={classes.rail}>
                <div className={classes.note}>
                  <span className={classes.railLabel}>
                    Как считается индекс
                  </span>
                  <p>
                    Цены присылают подрядчики из своих прайс-листов. Сервис
                    обезличивает данные: не публикуются ни названия бригад, ни
                    контакты, ни отдельные сметы. Показывается медиана и
                    диапазон половины цен. Если наблюдений меньше десяти или они
                    пришли меньше чем от трёх подрядчиков, вместо цифр стоит
                    «мало данных».
                  </p>
                </div>

                <div className={classes.railCta}>
                  <span className={classes.railLabel}>Своя смета</span>
                  <p>
                    Соберите смету по своим расценкам и отправьте заказчику
                    аккуратный PDF. Регистрация бесплатна.
                  </p>
                  <Button component={Link} to="/signup" size="sm" fullWidth>
                    Попробовать Смету
                  </Button>
                  <Button
                    component={Link}
                    to="/audit"
                    size="sm"
                    variant="default"
                    fullWidth
                  >
                    Проверить смету
                  </Button>
                </div>
              </aside>

              <div className={classes.content}>
                {children}

                <Link to="/ceny" className={classes.allLink}>
                  Все регионы и категории
                  <IconArrowUpRight size={15} stroke={2} />
                </Link>
              </div>
            </div>
          </Container>
        </section>
      </article>
    </MarketingShell>
  );
}
