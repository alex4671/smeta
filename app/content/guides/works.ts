import { smetaNaDemontazh } from "./smeta-na-demontazh";
import { smetaNaElektromontazh } from "./smeta-na-elektromontazh";
import { smetaNaFundament } from "./smeta-na-fundament";
import { smetaNaKrovlyu } from "./smeta-na-krovlyu";
import { smetaNaOtoplenie } from "./smeta-na-otoplenie";
import { smetaNaPlitku } from "./smeta-na-plitku";
import { smetaNaSantehniku } from "./smeta-na-santehniku";
import { smetaNaShtukaturku } from "./smeta-na-shtukaturku";
import { smetaNaVannuyu } from "./smeta-na-vannuyu";
import { smetaNaZabor } from "./smeta-na-zabor";
import type { Guide } from "./types";

/**
 * The ten work guides ("смета на <работу>") in the order the hub links them.
 * The hub and the registry both read this list, so a page cannot appear in one
 * place without the other.
 */
export const WORK_GUIDES: readonly Guide[] = [
  smetaNaPlitku,
  smetaNaShtukaturku,
  smetaNaVannuyu,
  smetaNaElektromontazh,
  smetaNaSantehniku,
  smetaNaOtoplenie,
  smetaNaKrovlyu,
  smetaNaZabor,
  smetaNaFundament,
  smetaNaDemontazh,
];
