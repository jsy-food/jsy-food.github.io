/**
 * Scrapes food.je and writes the static site to _site/ (public/ + data.json + vendored MiniSearch).
 *
 *   node src/build.ts [auto|full|status]
 *
 * auto   (default) full scrape if the last one is older than FULL_EVERY_MS, otherwise status only
 * full   listing + every menu and info page (~5 min)
 * status listing only, to update open/closed (one request)
 *
 * Previous data comes from PREV_DATA_URL (the live site's data.json, in GitHub Actions) or a local
 * _site/data.json. Restaurants whose pages fail to scrape keep their previous data.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { CONCURRENCY, pool, scrapeListing, scrapeRestaurant } from "./scraper.ts";
import { PARISHES, type Restaurant, type SiteData } from "./types.ts";

const OUT = "_site";
// Slightly under 6 h: scheduled runs drift, and we don't want to skip a full scrape by a minute.
const FULL_EVERY_MS = (6 * 60 - 15) * 60 * 1000;

const mode = process.argv[2] ?? "auto";
if (!["auto", "full", "status"].includes(mode)) {
  console.error(`unknown mode "${mode}", expected auto, full or status`);
  process.exit(1);
}

async function loadPrevious(): Promise<SiteData | null> {
  const url = process.env.PREV_DATA_URL;
  try {
    if (url) {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) { console.log(`no previous data at ${url} (${res.status})`); return null; }
      return (await res.json()) as SiteData;
    }
    if (existsSync(`${OUT}/data.json`)) return JSON.parse(readFileSync(`${OUT}/data.json`, "utf8"));
  } catch (e) {
    console.log(`could not load previous data: ${(e as Error).message}`);
  }
  return null;
}

async function fullScrape(prev: SiteData | null): Promise<SiteData> {
  const t0 = Date.now();
  const listing = await scrapeListing();
  console.log(`listing: ${listing.length} restaurants`);
  const prevBySlug = new Map(prev?.restaurants.map((r) => [r.slug, r]));
  const bySlug = new Map<string, Restaurant>();
  let failed = 0;

  await pool(listing, CONCURRENCY, async (entry) => {
    try {
      bySlug.set(entry.slug, await scrapeRestaurant(entry));
      if (bySlug.size % 20 === 0) console.log(`  ${bySlug.size}/${listing.length}`);
    } catch (e) {
      failed++;
      console.log(`  failed ${entry.slug}: ${(e as Error).message}`);
      const old = prevBySlug.get(entry.slug);
      if (old) bySlug.set(entry.slug, { ...old, ...entry });
    }
  });

  // A suspiciously short listing means food.je had a bad moment: keep everyone we knew about.
  if (listing.length <= 20) {
    for (const [slug, r] of prevBySlug) if (!bySlug.has(slug)) bySlug.set(slug, r);
  }
  if (bySlug.size === 0) throw new Error("scrape produced no restaurants, not publishing");

  console.log(`full scrape: ${bySlug.size - failed} ok, ${failed} failed in ${Math.round((Date.now() - t0) / 1000)}s`);
  const now = Date.now();
  return { version: 1, parishes: PARISHES, lastFullScrape: now, lastStatusScrape: now, restaurants: [...bySlug.values()] };
}

async function statusScrape(prev: SiteData): Promise<SiteData> {
  const listing = new Map((await scrapeListing()).map((l) => [l.slug, l]));
  let changed = 0;
  const restaurants = prev.restaurants.map((r) => {
    const l = listing.get(r.slug);
    if (!l) return r;
    if (l.isOpen !== r.isOpen) changed++;
    return { ...r, isOpen: l.isOpen, statusText: l.statusText, deals: l.deals };
  });
  console.log(`status: ${listing.size} listed, ${changed} changed open/closed`);
  return { ...prev, parishes: PARISHES, restaurants, lastStatusScrape: Date.now() };
}

const prev = await loadPrevious();
const doFull = mode === "full" || !prev || (mode === "auto" && Date.now() - prev.lastFullScrape > FULL_EVERY_MS);
if (mode === "status" && !prev) console.log("no previous data, doing a full scrape instead");
const data = doFull ? await fullScrape(prev) : await statusScrape(prev!);
data.restaurants.sort((a, b) => a.name.localeCompare(b.name));

rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/vendor`, { recursive: true });
cpSync("public", OUT, { recursive: true });
cpSync("node_modules/minisearch/dist/es/index.js", `${OUT}/vendor/minisearch.js`);
writeFileSync(`${OUT}/data.json`, JSON.stringify(data));
const items = data.restaurants.reduce((n, r) => n + r.items.length, 0);
console.log(`wrote ${OUT}/ (${data.restaurants.length} restaurants, ${items} items)`);
