import * as cheerio from "cheerio";
import { type Delivery, type MenuItem, type Restaurant, toTuple } from "./types.ts";

const BASE = "https://www.food.je";
const UA = "Mozilla/5.0 (compatible; foodje-browser/1.0; personal menu index)";
export const CONCURRENCY = 3;
const DELAY_MS = 250;

const clean = (s: string) => s.replace(/\s+/g, " ").trim();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function get(path: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(BASE + path, { headers: { "User-Agent": UA } });
      if (!res.ok) throw new Error(`${res.status} ${path}`);
      return await res.text();
    } catch (e) {
      if (attempt >= 3) throw e;
      await sleep(1000 * attempt);
    }
  }
}

/** "£12.50" -> 1250, "Free" -> 0, otherwise null */
export function parseMoney(s: string): number | null {
  const t = clean(s);
  if (/^free$/i.test(t)) return 0;
  const m = t.match(/£\s*([\d,]+(?:\.\d{1,2})?)/);
  return m ? Math.round(parseFloat(m[1].replace(/,/g, "")) * 100) : null;
}

export type ListingEntry = { slug: string; name: string; logo: string | null; address: string; parish: string; cuisines: string[]; isOpen: boolean; statusText: string; deals: string[] };

export async function scrapeListing(): Promise<ListingEntry[]> {
  const $ = cheerio.load(await get("/jersey-takeaway"));
  const out: ListingEntry[] = [];
  $(".search_restaurant").each((_, el) => {
    const card = $(el);
    const href = card.find(".info_main h1 a").attr("href") ?? "";
    const slug = href.replace(/^\/+/, "").split(/[/?#]/)[0];
    if (!slug) return;
    const sign = card.find(".opening_sign");
    const logo = card.find(".restaurant_logo img").attr("src");
    const deals = new Set<string>();
    card.find(".deal.flag").each((_, d) => { const t = clean($(d).text()); if (t) deals.add(t); });
    out.push({
      slug,
      name: clean(card.find(".info_main h1").text()),
      logo: logo ? new URL(logo, BASE).href : null,
      address: clean(card.find(".restaurant_location .value").text()).replace(/,\s*Jersey$/, ""),
      parish: clean(card.find(".restaurant_location .parish").text()).replace(/,$/, ""),
      cuisines: clean(card.find(".cuisine .value").text()).split(",").map(clean).filter(Boolean),
      isOpen: sign.hasClass("open"),
      statusText: clean(sign.text()),
      deals: [...deals],
    });
  });
  return out;
}

function parseInfo(html: string) {
  const $ = cheerio.load(html);
  const hours: Record<string, string> = {};
  $("tr.day").each((_, tr) => {
    hours[clean($(tr).find(".name").text())] = clean($(tr).find(".times").text());
  });
  const delivery: Record<string, Delivery> = {};
  // Column order comes from the header: [parish, min_order, fee, free_above?]
  const head = $("tr.parish").first().closest("table").find("thead td");
  const col = (cls: string) => head.toArray().findIndex((td) => $(td).hasClass(cls));
  const iMin = col("min_order"), iFee = col("fee"), iFree = col("free_above");
  $("tr.parish").each((_, tr) => {
    const cells = $(tr).find("td").map((_, td) => clean($(td).text())).get() as string[];
    const parish = cells[0];
    if (!parish) return;
    const raw = cells.slice(1).filter(Boolean).join(" | ");
    // "Collection only" / "Not available" span the row as a single cell.
    if (cells.length < 3 || /collection only|not available/i.test(raw)) {
      delivery[parish] = { min: null, fee: null, collectionOnly: true, raw: raw || "No delivery" };
    } else {
      delivery[parish] = {
        min: parseMoney(cells[iMin > 0 ? iMin : 1] ?? "") ?? 0, // blank min = no minimum
        fee: parseMoney(cells[iFee > 0 ? iFee : 2] ?? ""),
        freeAbove: iFree > 0 ? parseMoney(cells[iFree] ?? "") : null,
        collectionOnly: false,
        raw,
      };
    }
  });
  return { hours, delivery };
}

function parseMenu(html: string) {
  const $ = cheerio.load(html);
  const items: MenuItem[] = [];
  const avgDelivery = clean($(".ready_time.delivery .content").text()).replace(/^Average delivery:\s*/i, "") || null;
  const avgCollection = clean($(".ready_time.collection .content").text()).replace(/^Average collection:\s*/i, "") || null;

  $("table.items").each((_, table) => {
    const cat = $(table).closest(".menu_category");
    const category = clean(cat.children(".category_title").find("h2, h3").first().text())
      || clean(cat.parents(".menu_category").first().children(".category_title").find("h2, h3").first().text());
    let current: { name: string; description: string; vegetarian: boolean; unavailable: boolean } | null = null;
    $(table).find("tr").each((_, tr) => {
      const row = $(tr);
      if (row.hasClass("item_main")) {
        current = {
          name: clean(row.find(".title").first().text()),
          description: clean(row.find(".description").first().text()),
          vegetarian: row.find(".vegetarian").length > 0,
          unavailable: row.hasClass("unavailable"),
        };
        if (!row.hasClass("variations")) {
          items.push({ ...current, category, variation: null, price: parseMoney(row.find(".item_price .value").text()) });
        }
      } else if (row.hasClass("item_variation") && current) {
        items.push({
          ...current,
          category,
          variation: clean(row.find(".variation_name").text()) || null,
          price: parseMoney(row.find(".item_price .value").text()),
          unavailable: current.unavailable || row.find(".item_price").hasClass("unavailable"),
        });
      }
    });
  });
  // The menu is paginated by top-level category; only the first is inline.
  const pages = $("#menu_category_nav a.item.link").map((_, a) => $(a).attr("href") ?? "").get()
    .map((h) => "/" + h.replace(/^\/+/, "").replace(/#.*$/, ""))
    .filter((h) => /\/menu\/\d+$/.test(h));
  return { items: items.filter((i) => i.name), avgDelivery, avgCollection, pages: [...new Set(pages)] };
}

export async function pool<T>(xs: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < xs.length) {
      const x = xs[i++];
      await fn(x);
      await sleep(DELAY_MS);
    }
  }));
}

/** One restaurant's menu (all category pages) and info page. */
export async function scrapeRestaurant(entry: ListingEntry): Promise<Restaurant> {
  const [menuHtml, infoHtml] = await Promise.all([get(`/${entry.slug}`), get(`/${entry.slug}/info`)]);
  const menu = parseMenu(menuHtml);
  const info = parseInfo(infoHtml);
  for (const page of menu.pages) {
    await sleep(DELAY_MS);
    menu.items.push(...parseMenu(await get(page)).items);
  }
  const seen = new Set<string>();
  const items = menu.items.filter((i) => {
    const k = `${i.category}|${i.name}|${i.variation}|${i.price}`;
    return seen.has(k) ? false : (seen.add(k), true);
  });
  return {
    ...entry,
    hours: info.hours,
    delivery: info.delivery,
    avgDelivery: menu.avgDelivery,
    avgCollection: menu.avgCollection,
    updatedAt: Date.now(),
    items: items.map(toTuple),
  };
}
