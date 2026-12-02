/**
 * The first-run checklist. Names and copy live in one place so the dashboard,
 * the tests and the domain agree on what "done" means for a new account.
 */
export const ONBOARDING_STEPS = [
  {
    id: "first-estimate",
    title: "Создайте первую смету",
    description: "С чистого листа или из готового шаблона.",
    action: "К шаблонам",
    href: "/estimates/new",
  },
  {
    id: "price-list",
    title: "Добавьте работу из прайс-листа",
    description: "Сохраните расценки один раз и вставляйте их в сметы.",
    action: "Открыть прайс",
    href: "/price-list",
  },
  {
    id: "share-link",
    title: "Отправьте ссылку заказчику",
    description: "Заказчик откроет смету с телефона без регистрации.",
    action: "К сметам",
    href: "/estimates",
  },
  {
    id: "pdf",
    title: "Скачайте PDF",
    description: "Документ с разделами, итогом и контактами исполнителя.",
    action: "К сметам",
    href: "/estimates",
  },
] as const;

export type OnboardingStepId = (typeof ONBOARDING_STEPS)[number]["id"];

export type OnboardingStepStatus = {
  id: OnboardingStepId;
  title: string;
  description: string;
  action: string;
  href: string;
  done: boolean;
};

export type OnboardingStatus = {
  steps: OnboardingStepStatus[];
  completed: number;
  total: number;
  complete: boolean;
  /** A first estimate changes the dashboard from templates to a list. */
  hasEstimates: boolean;
};
