# foodje-browser

A small, no-frills site over [food.je](https://www.food.je): search every dish on every menu (typos and similar words handled) and compare minimum orders and delivery fees by parish.

It runs for free on GitHub: a scheduled GitHub Actions workflow scrapes food.je and publishes a static site to GitHub Pages. There's no server: the page downloads one `data.json` (~270 KB gzipped) and does the searching and filtering in the browser.

## Deploy on GitHub

1. Push this folder to a **public** GitHub repo (Pages and unlimited Actions minutes are free for public repos).
2. In the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Run the workflow once: **Actions → Scrape food.je and deploy → Run workflow** (or just push to `main`). The first run does a full scrape (~5 min) and the site appears at `https://<you>.github.io/<repo>/`.

After that, `.github/workflows/scrape.yml` runs every 10 minutes:

- **Open / closed**: refreshed every run from the restaurant listing (one request)
- **Menus, fees and hours**: full rescrape when the last one is about 6 hours old

Each run reads the previous `data.json` back from the live site, so no data is committed to the repo. If a restaurant's pages fail to scrape it keeps its previous data, and if the whole scrape fails nothing is deployed and the site keeps serving the last good data.

You can force a full scrape from **Run workflow** by choosing `full`.

Caveats:

- GitHub runs scheduled workflows on a best-effort basis, so runs are sometimes delayed by 10–30 minutes at busy times. Open/closed status can lag by that much.
- GitHub disables scheduled workflows in a public repo after 60 days with no repo activity. It emails you first; re-enable it from the Actions tab or push a commit.

## Run locally

Requires Node 24+.

```sh
npm install
npm run build        # scrape food.je into _site/ (full the first time, ~5 min)
npm run serve        # http://localhost:3000  (PORT=xxxx to change)
```

`npm run build -- full` forces a full scrape; `npm run build -- status` only refreshes open/closed. The preview server serves `public/` directly, so page edits show up on reload without rebuilding.

## Features

- **Dish search**: fuzzy (typo-tolerant, scaled to word length), swapped-letter correction (`frise` → fries), plural stemming, and a food synonym list (`chips/fries`, `biryani/biriyani`, `doner/donner`, `prawn/shrimp`, `aubergine/brinjal`…), see `SYNONYMS` in `public/search.js`. Exact words rank above synonyms.
- **Minimum orders**: with no parish picked, a restaurant × parish matrix (cheapest per parish highlighted). With a parish, a sortable table of min order, fee, "free over" threshold and average delivery time.
- **Filters**: open now, delivers to my parish. Your parish is remembered in the browser; filters are in the URL so you can bookmark them.

## Layout

```
.github/workflows/scrape.yml   schedule, scrape, deploy to Pages
src/build.ts                   scrape (full or status) and write _site/
src/scraper.ts                 food.je scraping (listing, menus incl. paginated categories, /info delivery tables)
src/types.ts                   data.json shape
src/serve.ts                   local preview server
public/                        index.html, style.css, app.js, search.js (MiniSearch, stemming, synonyms, typos)
```

## Notes

- Restaurants that don't publish a per-parish delivery table on food.je (e.g. multi-store chains) show as "not listed" and are kept when filtering by "delivers to me".
- The scraper is polite: 3 concurrent requests with a delay between each.
