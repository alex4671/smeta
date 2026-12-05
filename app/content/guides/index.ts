import { aktVypolnennyhRabot } from "./akt-vypolnennyh-rabot";
import { dlyaBrigad } from "./dlya-brigad";
import { dogovorPodryada } from "./dogovor-podryada";
import { kpNaRemont } from "./kp-na-remont";
import { shablony } from "./shablony";
import { smetaNaRemont } from "./smeta-na-remont";
import { smetaPdf } from "./smeta-pdf";
import { smetaVExcel } from "./smeta-v-excel";
import { sostavitSmetu } from "./sostavit-smetu";
import { sravnenieProgramm } from "./sravnenie-programm-dlya-smet";
import type { Guide } from "./types";
import { WORK_GUIDES } from "./works";

/**
 * Every public guide, in the order a reader should meet them. The sitemap and
 * the tests read this list, so a page cannot be published without appearing in
 * both places.
 */
export const GUIDES: readonly Guide[] = [
  shablony,
  smetaVExcel,
  smetaPdf,
  kpNaRemont,
  aktVypolnennyhRabot,
  dogovorPodryada,
  smetaNaRemont,
  ...WORK_GUIDES,
  dlyaBrigad,
  sostavitSmetu,
  sravnenieProgramm,
];

export function guideBySlug(slug: string): Guide | undefined {
  return GUIDES.find((guide) => guide.slug === slug);
}
