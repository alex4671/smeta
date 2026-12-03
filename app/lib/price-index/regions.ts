/**
 * The federal subjects a contractor can choose as their region. The code is
 * the public URL segment and the value stored on the profile; the name is the
 * label shown in the profile and on the public pages.
 *
 * A fixed list is deliberate: the price index is grouped by region, and free
 * text would split «Москва» and «москва» (or a typo) into separate, thin
 * samples. A contractor who does not choose a region contributes nothing to
 * the public index.
 */
export type Region = { code: string; name: string };

export const REGIONS: readonly Region[] = [
  { code: "moskva", name: "Москва" },
  { code: "sankt-peterburg", name: "Санкт-Петербург" },
  { code: "sevastopol", name: "Севастополь" },
  { code: "adygeya", name: "Республика Адыгея" },
  { code: "altay-respublika", name: "Республика Алтай" },
  { code: "bashkortostan", name: "Республика Башкортостан" },
  { code: "buryatiya", name: "Республика Бурятия" },
  { code: "dagestan", name: "Республика Дагестан" },
  {
    code: "donetskaya-narodnaya-respublika",
    name: "Донецкая Народная Республика",
  },
  { code: "ingushetiya", name: "Республика Ингушетия" },
  {
    code: "kabardino-balkarskaya-respublika",
    name: "Кабардино-Балкарская Республика",
  },
  { code: "kalmykia", name: "Республика Калмыкия" },
  {
    code: "karachaevo-cherkesskaya-respublika",
    name: "Карачаево-Черкесская Республика",
  },
  { code: "kareliya", name: "Республика Карелия" },
  { code: "komi", name: "Республика Коми" },
  { code: "krym", name: "Республика Крым" },
  {
    code: "luganskaya-narodnaya-respublika",
    name: "Луганская Народная Республика",
  },
  { code: "mariy-el", name: "Республика Марий Эл" },
  { code: "mordoviya", name: "Республика Мордовия" },
  { code: "sakha-yakutiya", name: "Республика Саха (Якутия)" },
  {
    code: "severnaya-osetiya-alaniya",
    name: "Республика Северная Осетия — Алания",
  },
  { code: "tatarstan", name: "Республика Татарстан" },
  { code: "tyva", name: "Республика Тыва" },
  { code: "udmurtiya", name: "Удмуртская Республика" },
  { code: "khakasiya", name: "Республика Хакасия" },
  { code: "chechnya", name: "Чеченская Республика" },
  { code: "chuvashiya", name: "Чувашская Республика" },
  { code: "altayskiy-kray", name: "Алтайский край" },
  { code: "zabaykalskiy-kray", name: "Забайкальский край" },
  { code: "kamchatskiy-kray", name: "Камчатский край" },
  { code: "krasnodarskiy-kray", name: "Краснодарский край" },
  { code: "krasnoyarskiy-kray", name: "Красноярский край" },
  { code: "permskiy-kray", name: "Пермский край" },
  { code: "primorskiy-kray", name: "Приморский край" },
  { code: "stavropolskiy-kray", name: "Ставропольский край" },
  { code: "khabarovskiy-kray", name: "Хабаровский край" },
  { code: "amurskaya-oblast", name: "Амурская область" },
  { code: "arkhangelskaya-oblast", name: "Архангельская область" },
  { code: "astrakhanskaya-oblast", name: "Астраханская область" },
  { code: "belgorodskaya-oblast", name: "Белгородская область" },
  { code: "bryanskaya-oblast", name: "Брянская область" },
  { code: "vladimirskaya-oblast", name: "Владимирская область" },
  { code: "volgogradskaya-oblast", name: "Волгоградская область" },
  { code: "vologodskaya-oblast", name: "Вологодская область" },
  { code: "voronezhskaya-oblast", name: "Воронежская область" },
  { code: "ivanovskaya-oblast", name: "Ивановская область" },
  { code: "irkutskaya-oblast", name: "Иркутская область" },
  { code: "kaliningradskaya-oblast", name: "Калининградская область" },
  { code: "kaluzhskaya-oblast", name: "Калужская область" },
  { code: "kemerovskaya-oblast", name: "Кемеровская область — Кузбасс" },
  { code: "kirovskaya-oblast", name: "Кировская область" },
  { code: "kostromskaya-oblast", name: "Костромская область" },
  { code: "kurganskaya-oblast", name: "Курганская область" },
  { code: "kurskaya-oblast", name: "Курская область" },
  { code: "leningradskaya-oblast", name: "Ленинградская область" },
  { code: "lipetskaya-oblast", name: "Липецкая область" },
  { code: "magadanskaya-oblast", name: "Магаданская область" },
  { code: "moskovskaya-oblast", name: "Московская область" },
  { code: "murmanskaya-oblast", name: "Мурманская область" },
  { code: "nizhegorodskaya-oblast", name: "Нижегородская область" },
  { code: "novgorodskaya-oblast", name: "Новгородская область" },
  { code: "novosibirskaya-oblast", name: "Новосибирская область" },
  { code: "omskaya-oblast", name: "Омская область" },
  { code: "orenburgskaya-oblast", name: "Оренбургская область" },
  { code: "orlovskaya-oblast", name: "Орловская область" },
  { code: "penzenskaya-oblast", name: "Пензенская область" },
  { code: "pskovskaya-oblast", name: "Псковская область" },
  { code: "rostovskaya-oblast", name: "Ростовская область" },
  { code: "ryazanskaya-oblast", name: "Рязанская область" },
  { code: "samarskaya-oblast", name: "Самарская область" },
  { code: "saratovskaya-oblast", name: "Саратовская область" },
  { code: "sakhalinskaya-oblast", name: "Сахалинская область" },
  { code: "sverdlovskaya-oblast", name: "Свердловская область" },
  { code: "smolenskaya-oblast", name: "Смоленская область" },
  { code: "tambovskaya-oblast", name: "Тамбовская область" },
  { code: "tverskaya-oblast", name: "Тверская область" },
  { code: "tomskaya-oblast", name: "Томская область" },
  { code: "tulskaya-oblast", name: "Тульская область" },
  { code: "tyumenskaya-oblast", name: "Тюменская область" },
  { code: "ulyanovskaya-oblast", name: "Ульяновская область" },
  { code: "chelyabinskaya-oblast", name: "Челябинская область" },
  { code: "yaroslavskaya-oblast", name: "Ярославская область" },
  {
    code: "evreyskaya-avtonomnaya-oblast",
    name: "Еврейская автономная область",
  },
  { code: "nenetskiy-avtonomnyy-okrug", name: "Ненецкий автономный округ" },
  {
    code: "khanty-mansiyskiy-avtonomnyy-okrug",
    name: "Ханты-Мансийский автономный округ — Югра",
  },
  { code: "chukotskiy-avtonomnyy-okrug", name: "Чукотский автономный округ" },
  {
    code: "yamalo-nenetskiy-avtonomnyy-okrug",
    name: "Ямало-Ненецкий автономный округ",
  },
  { code: "khersonskaya-oblast", name: "Херсонская область" },
  { code: "zaporozhskaya-oblast", name: "Запорожская область" },
] as const;

const BY_CODE = new Map(REGIONS.map((region) => [region.code, region]));

/** The region for a URL/stored code, or null for anything that is not one. */
export function findRegion(code: string | null | undefined): Region | null {
  if (!code) return null;

  return BY_CODE.get(code.trim().toLowerCase()) ?? null;
}

export function isRegionCode(code: string | null | undefined): boolean {
  return findRegion(code) !== null;
}
