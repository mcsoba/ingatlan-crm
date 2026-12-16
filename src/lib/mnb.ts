import { unstable_cache } from "next/cache";

// MNB hivatalos árfolyam-szolgáltatás (SOAP). Csak http-n érhető el (https-en 404), nyilvános adat,
// semmilyen saját adatot nem küldünk.
const MNB_URL = "http://www.mnb.hu/arfolyamok.asmx";
const SOAP_ACTION = "http://www.mnb.hu/webservices/MNBArfolyamServiceSoap/GetExchangeRates";

/** Napi EUR/HUF árfolyamok [start, end] között: dátum (YYYY-MM-DD) → Ft/€, dátum szerint rendezve. */
async function fetchEurRatesRaw(start: string, end: string): Promise<[string, number][]> {
  const body =
    '<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>' +
    `<GetExchangeRates xmlns="http://www.mnb.hu/webservices/"><startDate>${start}</startDate><endDate>${end}</endDate><currencyNames>EUR</currencyNames></GetExchangeRates>` +
    "</soap:Body></soap:Envelope>";
  const res = await fetch(MNB_URL, {
    method: "POST",
    headers: { "Content-Type": "text/xml; charset=utf-8", SOAPAction: `"${SOAP_ACTION}"` },
    body,
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`MNB: HTTP ${res.status}`);
  // A válasz belső XML-je escape-elve érkezik: &lt;Day date="…"&gt;&lt;Rate unit="1" curr="EUR"&gt;367,84&lt;/Rate&gt;
  const text = (await res.text()).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"');
  const out: [string, number][] = [];
  for (const m of text.matchAll(/<Day date="(\d{4}-\d{2}-\d{2})">\s*<Rate unit="(\d+)" curr="EUR">([\d,.]+)<\/Rate>/g)) {
    const rate = Number(m[3].replace(",", ".")) / Number(m[2] || 1);
    if (Number.isFinite(rate) && rate > 0) out.push([m[1], rate]);
  }
  if (!out.length) throw new Error("MNB: üres válasz");
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

// Ugyanarra az időszakra 6 óráig nem kérdezünk újra
const cachedRates = unstable_cache(fetchEurRatesRaw, ["mnb-eur-rates"], { revalidate: 6 * 3600 });

export type EurRates = {
  /** Az adott napi (vagy az azt megelőző utolsó) MNB árfolyam; jövőbeli napra a legutolsó ismert */
  on: (date: string) => number;
  latest: { date: string; rate: number };
};

/**
 * EUR/HUF MNB-árfolyamok egy időszakra. Hétvégén / ünnepnapon az előző munkanap árfolyama
 * érvényes, ezért az időszak előtti 2 hetet is lekérjük. Hiba esetén null (a hívó kézi árfolyamra vált).
 */
export async function loadEurRates(start: string, end: string, today: string): Promise<EurRates | null> {
  const from = new Date(Date.parse(start) - 14 * 86400000).toISOString().slice(0, 10);
  const to = end < today ? end : today;
  try {
    const rates = await cachedRates(from, to);
    const on = (date: string) => {
      // bináris keresés: az utolsó nap, ami <= date
      let lo = 0;
      let hi = rates.length - 1;
      if (date < rates[0][0]) return rates[0][1];
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (rates[mid][0] <= date) lo = mid;
        else hi = mid - 1;
      }
      return rates[lo][1];
    };
    const last = rates[rates.length - 1];
    return { on, latest: { date: last[0], rate: last[1] } };
  } catch {
    return null;
  }
}
