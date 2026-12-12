/**
 * Local currencies for price display. Pure data and helpers, shared by the
 * Convex price action and the app. No network and no API key.
 *
 * The server fetches every currency in `LOCAL_CURRENCIES` in one
 * `/simple/price` call, so a client can only pick from this list and can
 * never make the proxy ask CoinGecko for anything else.
 */

/**
 * Fiat `vs_currencies` that CoinGecko's `/simple/price` accepts, minus USD
 * (always shown) and VEF (retired bolívar). Source:
 * https://docs.coingecko.com/docs/fiat-currencies-support
 */
export const LOCAL_CURRENCIES = [
  "aed", "amd", "aoa", "ars", "aud", "azn", "bam", "bdt", "bgn", "bhd",
  "bmd", "bob", "brl", "cad", "chf", "clp", "cny", "cop", "crc", "czk",
  "dkk", "dop", "egp", "etb", "eur", "gbp", "gel", "ghs", "gtq", "hkd",
  "hnl", "huf", "idr", "ils", "inr", "isk", "jmd", "jod", "jpy", "kes",
  "khr", "krw", "kwd", "kzt", "lbp", "lkr", "mad", "mdl", "mga", "mmk",
  "mxn", "myr", "ngn", "nok", "nzd", "pen", "pgk", "php", "pkr", "pln",
  "ron", "rub", "sar", "sek", "sgd", "svc", "thb", "try", "twd", "uah",
  "ugx", "uyu", "uzs", "vnd", "xaf", "xof", "zar", "zmw",
] as const;

export type LocalCurrency = (typeof LOCAL_CURRENCIES)[number];

const LOCAL_SET: ReadonlySet<string> = new Set(LOCAL_CURRENCIES);

export function isLocalCurrency(code: unknown): code is LocalCurrency {
  return typeof code === "string" && LOCAL_SET.has(code);
}

/** Regions that share a currency. Anything not listed uses `CURRENCY_OF_REGION` below. */
const SHARED: Partial<Record<LocalCurrency, readonly string[]>> = {
  eur: [
    "AD", "AT", "AX", "BE", "BG", "BL", "CY", "DE", "EE", "ES", "FI", "FR",
    "GF", "GP", "GR", "HR", "IE", "IT", "LT", "LU", "LV", "MC", "ME", "MF",
    "MQ", "MT", "NL", "PM", "PT", "RE", "SI", "SK", "SM", "VA", "XK", "YT",
  ],
  gbp: ["GB", "GG", "IM", "JE"],
  aud: ["AU", "CC", "CX", "KI", "NF", "NR", "TV"],
  nzd: ["NZ", "CK", "NU", "PN", "TK"],
  chf: ["CH", "LI"],
  dkk: ["DK", "FO", "GL"],
  nok: ["NO", "SJ", "BV"],
  xof: ["BF", "BJ", "CI", "GW", "ML", "NE", "SN", "TG"],
  xaf: ["CF", "CG", "CM", "GA", "GQ", "TD"],
};

/** One region, one currency. El Salvador uses USD, so `svc` is never picked by region. */
const SINGLE: Record<string, LocalCurrency> = {
  AE: "aed", AM: "amd", AO: "aoa", AR: "ars", AZ: "azn", BA: "bam",
  BD: "bdt", BH: "bhd", BM: "bmd", BO: "bob", BR: "brl", CA: "cad",
  CL: "clp", CN: "cny", CO: "cop", CR: "crc", CZ: "czk", DO: "dop",
  EG: "egp", ET: "etb", GE: "gel", GH: "ghs", GT: "gtq", HK: "hkd",
  HN: "hnl", HU: "huf", ID: "idr", IL: "ils", IN: "inr", IS: "isk",
  JM: "jmd", JO: "jod", JP: "jpy", KE: "kes", KH: "khr", KR: "krw",
  KW: "kwd", KZ: "kzt", LB: "lbp", LK: "lkr", MA: "mad", MD: "mdl",
  MG: "mga", MM: "mmk", MX: "mxn", MY: "myr", NG: "ngn", PE: "pen",
  PG: "pgk", PH: "php", PK: "pkr", PL: "pln", RO: "ron", RU: "rub",
  SA: "sar", SE: "sek", SG: "sgd", TH: "thb", TR: "try", TW: "twd",
  UA: "uah", UG: "ugx", UY: "uyu", UZ: "uzs", VN: "vnd", ZA: "zar",
  ZM: "zmw",
};

export const CURRENCY_OF_REGION: Readonly<Record<string, LocalCurrency>> = (() => {
  const map: Record<string, LocalCurrency> = { ...SINGLE };
  for (const [code, regions] of Object.entries(SHARED)) {
    for (const region of regions ?? []) map[region] = code as LocalCurrency;
  }
  return map;
})();

type ParsedLocale = { region: string | null; currency: string | null };

/** Reads the region and any `-u-cu-xxx` currency from `de-DE`, `en_IN`, `zh-Hant-TW`. */
function parseLocale(raw: string): ParsedLocale {
  const parts = raw.trim().split(/[-_@.]/).filter(Boolean);
  let region: string | null = null;
  let currency: string | null = null;
  for (let i = 1; i < parts.length; i++) {
    const part = parts[i];
    if (part.length === 1) {
      // Extensions start here. Only the Unicode currency key matters.
      if (part.toLowerCase() === "u") {
        for (let j = i + 1; j + 1 < parts.length; j++) {
          if (parts[j].length === 1) break;
          if (parts[j].toLowerCase() === "cu") {
            currency = parts[j + 1].toLowerCase();
            break;
          }
        }
      }
      break;
    }
    if (region === null && /^[A-Za-z]{2}$/.test(part)) region = part.toUpperCase();
  }
  return { region, currency };
}

/**
 * The local currency to show beside USD, or null for USD only.
 * Takes locales in order of preference. The first one that names a region
 * (or a currency) decides: USD or an unsupported currency means null.
 */
export function currencyForLocales(
  locales: readonly (string | null | undefined)[],
): LocalCurrency | null {
  for (const locale of locales) {
    if (typeof locale !== "string" || locale.length === 0) continue;
    const { region, currency } = parseLocale(locale);
    if (currency !== null) return isLocalCurrency(currency) ? currency : null;
    if (region !== null) return CURRENCY_OF_REGION[region] ?? null;
  }
  return null;
}

const SYMBOL: Partial<Record<LocalCurrency | "usd", string>> = {
  usd: "$",
  eur: "€",
  gbp: "£",
  inr: "₹",
  jpy: "¥",
  cny: "CN¥",
  krw: "₩",
  try: "₺",
  vnd: "₫",
  php: "₱",
  ngn: "₦",
  ils: "₪",
  uah: "₴",
  thb: "฿",
  brl: "R$",
  aud: "A$",
  cad: "CA$",
  nzd: "NZ$",
  hkd: "HK$",
  mxn: "MX$",
  twd: "NT$",
  rub: "₽",
  kzt: "₸",
  gel: "₾",
};

/** Prefix for an amount: a symbol where it is unambiguous, otherwise the code and a space. */
export function currencyPrefix(code: string): string {
  const lower = code.toLowerCase() as LocalCurrency | "usd";
  return SYMBOL[lower] ?? `${code.toUpperCase()} `;
}
