import { buildIndex } from "./search.js";

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const money = (p) => (p == null ? "–" : p === 0 ? "Free" : "£" + (p / 100).toFixed(2));
const minText = (p) => (p == null ? "–" : p === 0 ? "None" : "£" + (p / 100).toFixed(2));

const params = new URLSearchParams(location.search);
const state = {
  q: params.get("q") ?? "",
  parish: params.get("parish") ?? localStorage.getItem("parish") ?? "",
  open: params.get("open") === "1",
  delivers: params.get("delivers") === "1",
  tab: params.get("tab") === "fees" ? "fees" : "dishes",
  sort: { key: "min", dir: 1 },
};

// ---------- Data ----------
// data.json is rebuilt by GitHub Actions; everything below runs in the browser.
let data = null; // { parishes, lastFullScrape, lastStatusScrape, restaurants }
let allRestaurants = [];
let bySlug = new Map();
let index = null;
let itemCount = 0;

const FLAG_VEG = 1, FLAG_UNAVAILABLE = 2;

async function fetchData() {
  const res = await fetch("data.json", { cache: "no-cache" });
  if (!res.ok) throw new Error(`data.json: ${res.status}`);
  return res.json();
}

function useData(d) {
  data = d;
  allRestaurants = d.restaurants.map(({ items, ...r }) => ({ ...r, url: `https://www.food.je/${r.slug}` }));
  bySlug = new Map(allRestaurants.map((r) => [r.slug, r]));
  const items = [];
  for (const r of d.restaurants) {
    for (const [category, name, description, variation, price, flags] of r.items) {
      items.push({ id: items.length, slug: r.slug, category, name, description, variation, price, vegetarian: !!(flags & FLAG_VEG), unavailable: !!(flags & FLAG_UNAVAILABLE) });
    }
  }
  itemCount = items.length;
  index = buildIndex(items, allRestaurants);
}

function passes(r) {
  if (state.open && !r.isOpen) return false;
  if (state.delivers && state.parish) {
    // Restaurants with no published parish table (e.g. multi-store chains) are kept; the UI flags them.
    const d = r.delivery[state.parish];
    if (Object.keys(r.delivery).length > 0 && (!d || d.collectionOnly)) return false;
  }
  return true;
}

/** Search hits grouped by restaurant, with size variations of the same dish merged into one row. */
function searchDishes(q) {
  const groups = new Map();
  for (const { item, score } of index.search(q.slice(0, 100))) {
    const r = bySlug.get(item.slug);
    if (!r || !passes(r)) continue;
    let g = groups.get(item.slug);
    if (!g) groups.set(item.slug, (g = { best: score, dishes: new Map() }));
    const key = `${item.category}|${item.name}`;
    let d = g.dishes.get(key);
    if (!d) {
      d = { name: item.name, description: item.description, category: item.category, vegetarian: item.vegetarian, unavailable: item.unavailable, prices: [] };
      g.dishes.set(key, d);
    }
    if (!d.prices.some((p) => p.variation === item.variation)) d.prices.push({ variation: item.variation, price: item.price });
    d.unavailable &&= item.unavailable;
  }
  const results = [...groups.entries()]
    .sort((a, b) => b[1].best - a[1].best)
    .slice(0, 80)
    .map(([slug, g]) => ({ restaurant: bySlug.get(slug), dishes: [...g.dishes.values()] }));
  return { total: results.reduce((n, g) => n + g.dishes.length, 0), results };
}

function syncUrl() {
  const p = new URLSearchParams();
  if (state.q) p.set("q", state.q);
  if (state.parish) p.set("parish", state.parish);
  if (state.open) p.set("open", "1");
  if (state.delivers && state.parish) p.set("delivers", "1");
  if (state.tab !== "dishes") p.set("tab", state.tab);
  history.replaceState(null, "", p.toString() ? "?" + p : location.pathname);
}

/** Delivery summary for a restaurant in the chosen parish. */
function deliveryLine(r) {
  if (!state.parish) return "";
  if (Object.keys(r.delivery).length === 0) return `<span class="deliv">Delivery terms not listed</span>`;
  const d = r.delivery[state.parish];
  if (!d || d.collectionOnly) return `<span class="deliv none">No delivery to ${esc(state.parish)}</span>`;
  let s = `Min ${minText(d.min)} · Fee ${money(d.fee)}`;
  if (d.freeAbove) s += ` (free over ${money(d.freeAbove)})`;
  return `<span class="deliv">${s}</span>`;
}

function statusBadge(r) {
  const extra = r.statusText.replace(/^(Open|Closed|Offline)\s*/i, "");
  return r.isOpen
    ? `<span class="badge open" title="${esc(extra)}">Open${extra ? " · " + esc(extra) : ""}</span>`
    : `<span class="badge closed">Closed</span>`;
}

// ---------- Dishes ----------
function renderDishes() {
  const el = $("#dishes");
  if (!state.q.trim()) {
    el.innerHTML = `<p class="hint">Type a dish, ingredient or restaurant. Typos are fine.</p>`;
    return;
  }
  const res = searchDishes(state.q);

  if (res.results.length === 0) {
    el.innerHTML = `<p class="hint">Nothing found for “${esc(state.q)}”${state.open || state.delivers ? " with these filters" : ""}.</p>`;
    return;
  }
  const SHOW = 6;
  el.innerHTML = `<p class="summary">${res.total} dishes · ${res.results.length} restaurants</p>` +
    res.results.map(({ restaurant: r, dishes }) => `
      <article class="rest">
        <div class="rest-head">
          ${r.logo ? `<img src="${esc(r.logo)}" alt="" loading="lazy">` : ""}
          <div>
            <h2><a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a></h2>
            <div class="rest-meta"><span>${esc(r.parish)}</span><span>${esc(r.cuisines.join(", "))}</span>${r.deals.length ? `<span>🎁 ${esc(r.deals.join(", "))}</span>` : ""}</div>
          </div>
          <div class="badges">${statusBadge(r)}${deliveryLine(r)}</div>
        </div>
        ${dishes.map((d, i) => `
          <div class="dish${d.unavailable ? " unavail" : ""}"${i >= SHOW ? " hidden" : ""}>
            <div class="dish-name"><span class="dim">${esc(d.name)}${d.vegetarian ? `<span class="veg" title="Vegetarian">● V</span>` : ""}<span class="cat">${esc(d.category)}</span></span>${d.unavailable ? `<span class="badge unavail-badge">Unavailable</span>` : ""}</div>
            ${d.description ? `<div class="dish-desc">${esc(d.description)}</div>` : ""}
            <div class="dish-prices">${d.prices.map((p) => `<div>${p.variation ? `<small>${esc(p.variation)}</small>` : ""}${money(p.price)}</div>`).join("")}</div>
          </div>`).join("")}
        ${dishes.length > SHOW ? `<button class="more">+ ${dishes.length - SHOW} more</button>` : ""}
      </article>`).join("");
}

$("#dishes").addEventListener("click", (e) => {
  const btn = e.target.closest(".more");
  if (!btn) return;
  btn.closest(".rest").querySelectorAll(".dish[hidden]").forEach((d) => (d.hidden = false));
  btn.remove();
});

// ---------- Minimum orders ----------
let restaurants = [];

function loadFees() {
  restaurants = allRestaurants.filter(passes);
  renderFees();
}

const sortVal = (r, key) => {
  if (key === "name") return r.name.toLowerCase();
  if (key === "open") return r.isOpen ? 0 : 1;
  const parish = key.startsWith("p:") ? key.slice(2) : state.parish;
  const d = r.delivery[parish];
  if (!d || d.collectionOnly) return Infinity; // no delivery always sorts last
  const field = key.startsWith("p:") ? "min" : key;
  return d[field] ?? Infinity;
};

function sorted(list) {
  const { key, dir } = state.sort;
  return [...list].sort((a, b) => {
    const x = sortVal(a, key), y = sortVal(b, key);
    if (x === y) return a.name.localeCompare(b.name);
    if (x === Infinity) return 1;
    if (y === Infinity) return -1;
    return (x < y ? -1 : 1) * dir;
  });
}

function th(label, key, cls = "") {
  const s = state.sort.key === key;
  return `<th class="${cls}${s ? " sorted" : ""}" data-sort="${esc(key)}">${esc(label)}${s ? (state.sort.dir > 0 ? " ↑" : " ↓") : ""}</th>`;
}

function renderFees() {
  const el = $("#fees");
  if (!restaurants.length) { el.innerHTML = `<p class="hint">No restaurants match these filters.</p>`; return; }
  const link = (r) => `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>`;
  const dot = (r) => `<span class="dot${r.isOpen ? " on" : ""}" title="${r.isOpen ? "Open" : "Closed"}"></span>`;

  if (state.parish) {
    if (!["name", "open", "min", "fee"].includes(state.sort.key)) state.sort = { key: "min", dir: 1 };
    el.innerHTML = `<p class="summary">${restaurants.length} restaurants · delivery to ${esc(state.parish)}</p>
      <div class="table-wrap"><table>
        <thead><tr>${th("Restaurant", "name")}${th("Status", "open")}${th("Min order", "min", "num")}${th("Fee", "fee", "num")}<th class="num">Free over</th><th>Avg delivery</th><th>Cuisine</th></tr></thead>
        <tbody>${sorted(restaurants).map((r) => {
          const d = r.delivery[state.parish];
          const unknown = Object.keys(r.delivery).length === 0;
          const none = !unknown && (!d || d.collectionOnly);
          return `<tr>
            <td>${dot(r)}${link(r)}</td>
            <td>${r.isOpen ? "Open" : "Closed"}</td>
            ${unknown ? `<td class="na" colspan="3">Not listed, check food.je</td>`
              : none ? `<td class="na num">Collection only</td><td class="na num">–</td><td class="na num">–</td>`
              : `<td class="num">${minText(d.min)}</td><td class="num">${money(d.fee)}</td><td class="num">${d.freeAbove ? money(d.freeAbove) : "–"}</td>`}
            <td>${esc(r.avgDelivery ?? "–")}</td>
            <td>${esc(r.cuisines.slice(0, 3).join(", "))}</td>
          </tr>`;
        }).join("")}</tbody>
      </table></div>`;
  } else {
    // All parishes: a restaurant × parish matrix of minimum orders, with the fee underneath.
    if (!(state.sort.key === "name" || state.sort.key === "open" || state.sort.key.startsWith("p:"))) state.sort = { key: "name", dir: 1 };
    const parishes = data.parishes;
    const cheapest = Object.fromEntries(parishes.map((p) => [p, Math.min(...restaurants.map((r) => {
      const d = r.delivery[p]; return d && !d.collectionOnly && d.min != null ? d.min : Infinity;
    }))]));
    el.innerHTML = `<p class="summary">${restaurants.length} restaurants · min order by parish (fee below). Pick a parish for more detail.</p>
      <div class="table-wrap"><table>
        <thead><tr>${th("Restaurant", "name")}${parishes.map((p) => th(p.replace(/^St /, "St "), "p:" + p, "num")).join("")}</tr></thead>
        <tbody>${sorted(restaurants).map((r) => `<tr>
          <td>${dot(r)}${link(r)}</td>
          ${parishes.map((p) => {
            if (Object.keys(r.delivery).length === 0) return `<td class="na num">?</td>`;
            const d = r.delivery[p];
            if (!d || d.collectionOnly) return `<td class="na num">–</td>`;
            return `<td class="num${d.min === cheapest[p] ? " best" : ""}">${minText(d.min)}<span class="fee">${money(d.fee)}</span></td>`;
          }).join("")}
        </tr>`).join("")}</tbody>
      </table></div>`;
  }
}

$("#fees").addEventListener("click", (e) => {
  const h = e.target.closest("th[data-sort]");
  if (!h) return;
  const key = h.dataset.sort;
  state.sort = state.sort.key === key ? { key, dir: -state.sort.dir } : { key, dir: 1 };
  renderFees();
});

// ---------- Wiring ----------
function refresh() {
  syncUrl();
  $("#delivers").disabled = !state.parish;
  $("#deliversWrap").title = state.parish ? "" : "Pick your parish first";
  if (state.tab === "dishes") renderDishes(); else loadFees();
}

function renderFooter() {
  const ago = (t) => {
    if (!t) return "never";
    const m = Math.round((Date.now() - t) / 60000);
    return m < 1 ? "just now" : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
  };
  $("#footer").textContent = `${allRestaurants.length} restaurants · ${itemCount} menu items · menus updated ${ago(data.lastFullScrape)} · open status ${ago(data.lastStatusScrape)}`;
}

let debounce;
$("#q").addEventListener("input", (e) => {
  state.q = e.target.value;
  if (state.tab !== "dishes") switchTab("dishes");
  clearTimeout(debounce);
  debounce = setTimeout(refresh, 180);
});
$("#clearQ").addEventListener("click", () => {
  $("#q").value = "";
  $("#q").dispatchEvent(new Event("input"));
  $("#q").focus();
});
$("#parish").addEventListener("change", (e) => {
  state.parish = e.target.value;
  localStorage.setItem("parish", state.parish);
  if (!state.parish) { state.delivers = false; $("#delivers").checked = false; }
  refresh();
});
$("#open").addEventListener("change", (e) => { state.open = e.target.checked; refresh(); });
$("#delivers").addEventListener("change", (e) => { state.delivers = e.target.checked; refresh(); });

function switchTab(tab) {
  state.tab = tab;
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $("#dishes").hidden = tab !== "dishes";
  $("#fees").hidden = tab !== "fees";
}
document.querySelector(".tabs").addEventListener("click", (e) => {
  const b = e.target.closest("button[data-tab]");
  if (!b) return;
  switchTab(b.dataset.tab);
  refresh();
});

$("#dishes").innerHTML = `<p class="hint">Loading menus…</p>`;
try {
  useData(await fetchData());
} catch (e) {
  $("#dishes").innerHTML = `<p class="hint">Couldn't load menu data. Try again in a minute.</p>`;
  throw e;
}
$("#parish").insertAdjacentHTML("beforeend", data.parishes.map((p) => `<option>${esc(p)}</option>`).join(""));
if (!data.parishes.includes(state.parish)) state.parish = "";
$("#parish").value = state.parish;
$("#q").value = state.q;
$("#open").checked = state.open;
$("#delivers").checked = state.delivers && !!state.parish;
switchTab(state.tab);
renderFooter();
refresh();
// Pick up new data from the scheduled scrape without disturbing what's on screen;
// the next search or filter change uses it.
setInterval(async () => {
  try {
    const d = await fetchData();
    if (d.lastStatusScrape !== data.lastStatusScrape || d.lastFullScrape !== data.lastFullScrape) useData(d);
  } catch {}
  renderFooter();
}, 5 * 60 * 1000);
