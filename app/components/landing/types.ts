import type { LandingPricing } from "../../lib/landing/pricing";

export type LandingExample = {
  title: string;
  number: string | null;
  date: string | null;
  validUntil: string | null;
  contractor: string | null;
  contractorPhone: string | null;
  total: string;
  rows: Array<{ label: string; value: string }>;
};

export type LandingFaqEntry = {
  question: string;
  answer: string;
};

export type LandingData = {
  signedIn: boolean;
  example: LandingExample;
  pricing: LandingPricing;
  faq: LandingFaqEntry[];
};
