import MiniSearch from "minisearch";

/**
 * Words in the same group are treated as the same thing. The first word is the canonical
 * form. Mostly spelling variants, translations and UK/US differences, not broad categories,
 * so "fish" does not pull in every cod dish.
 */
const SYNONYMS = [
  ["chip", "fries", "fry", "frites"],
  ["prawn", "shrimp", "gamba", "gambas", "camarao"],
  ["aubergine", "eggplant", "brinjal", "baingan", "begun"],
  ["courgette", "zucchini"],
  ["coriander", "cilantro"],
  ["chickpea", "chana", "channa", "chole", "garbanzo"],
  ["spinach", "saag", "sag", "palak"],
  ["potato", "aloo", "alu", "batata"],
  ["cauliflower", "gobi", "gobhi"],
  ["chicken", "murgh", "murg", "frango", "pollo", "chiken"],
  ["lamb", "gosht"],
  ["mince", "keema", "kheema", "qeema", "mincemeat"],
  ["kebab", "kabab", "kebap", "kabob", "kebob"],
  ["doner", "donner", "döner", "donar"],
  ["shawarma", "shawerma", "shwarma", "schawarma"],
  ["biryani", "biriyani", "biriani", "briyani", "biryiani"],
  ["naan", "nan"],
  ["poppadom", "papadum", "poppadum", "papad", "pappadum"],
  ["dal", "dhal", "daal", "dahl", "tarka", "tadka"],
  ["bhaji", "bhajee", "bhajia", "bhajji"],
  ["jalfrezi", "jalfrazi", "jalfreezi"],
  ["rogan", "roghan"],
  ["tikka", "tika"],
  ["paneer", "panir"],
  ["chowmein", "chow-mein"],
  ["noodle", "mein", "mee"],
  ["dumpling", "gyoza", "potsticker", "momo", "dim", "wonton", "wanton"],
  ["tofu", "beancurd"],
  ["calamari", "squid", "lula"],
  ["chilli", "chili", "chile", "chillies"],
  ["jalapeno", "jalapeño", "jalapenos"],
  ["peri", "piri", "peri-peri", "piri-piri"],
  ["bolognese", "bolognaise", "bolognase", "ragu"],
  ["lasagne", "lasagna"],
  ["mozzarella", "mozarella", "mozzerella", "mozz"],
  ["parmigiana", "parmigiano", "parmesan", "parmo"],
  ["prosciutto", "parma"],
  ["pepperoni", "peperoni"],
  ["margherita", "margarita"],
  ["calzone", "calzoni"],
  ["gelato", "icecream"],
  ["dessert", "pudding", "afters"],
  ["cola", "coke", "pepsi"],
  ["ketchup", "catsup"],
  ["mayonnaise", "mayo", "aioli"],
  ["vegetarian", "veggie", "veg", "vegetable"],
  ["nugget", "goujon", "tender", "strip", "popcorn"],
  ["burger", "hamburger", "cheeseburger"],
  ["sausage", "banger", "saveloy"],
  ["omelette", "omelet"],
  ["yoghurt", "yogurt"],
  ["doughnut", "donut"],
  ["pancake", "crepe", "crêpe"],
  ["sandwich", "sarnie", "butty", "toastie", "panini", "baguette", "sub"],
  ["wrap", "burrito", "pitta", "pita", "flatbread"],
  ["bacalhau", "bacalao", "saltcod"],
  ["steak", "bife", "bistec"],
  ["katsu", "katu"],
  ["teriyaki", "teryaki", "teriaki"],
  ["satay", "sate", "saté"],
  ["pad", "phad"],
  ["tom", "tum"],
  ["haddock", "haddok"],
  ["scampi", "langoustine"],
  ["moussaka", "musaka", "mousaka"],
  ["souvlaki", "souvlakia", "suvlaki"],
  ["halloumi", "haloumi", "hallumi", "hellim"],
  ["falafel", "felafel"],
  ["hummus", "houmous", "humus", "hommus"],
  ["tzatziki", "tsatsiki", "zaziki"],
  ["guacamole", "guac"],
  ["quesadilla", "quesadila"],
  ["nachos", "nacho"],
  ["sushi", "maki", "nigiri", "uramaki", "temaki"],
];

const normalize = (s) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[’']/g, "");

function stem(w) {
  if (w.length <= 3) return w;
  if (w.endsWith("ies") && w.length > 4) return w.slice(0, -3) + "y";
  if (w.endsWith("oes") && w.length > 4) return w.slice(0, -2);
  if (/(ch|sh|x|z|ss)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

const CANON = new Map();
for (const group of SYNONYMS) {
  const canon = stem(normalize(group[0]));
  for (const w of group) CANON.set(stem(normalize(w)), canon);
}

const STOP = new Set(["and", "with", "the", "of", "a", "in", "on", "or", "for", "&"]);

const tokenize = (s) => s.split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Index the raw word (prefix matching while typing), its stem, and its canonical synonym.
function indexTerm(term) {
  const raw = normalize(term);
  const t = stem(raw);
  if (!t || STOP.has(t)) return null;
  return [...new Set([raw, t, CANON.get(t) ?? t])];
}

function queryTerm(term) {
  const t = stem(normalize(term));
  return !t || STOP.has(t) ? null : t;
}

/**
 * items: [{ id, slug, category, name, description, variation, price, vegetarian, unavailable }]
 * restaurants: [{ slug, name, ... }]
 * Returns { search(q) => [{ item, score }] }.
 */
export function buildIndex(items, restaurants) {
  const nameBySlug = new Map(restaurants.map((r) => [r.slug, r.name]));
  const ms = new MiniSearch({
    fields: ["name", "variation", "category", "description", "restaurant"],
    storeFields: [],
    extractField: (doc, field) => (field === "restaurant" ? nameBySlug.get(doc.slug) ?? "" : doc[field]),
    tokenize,
    processTerm: indexTerm,
    searchOptions: {
      processTerm: queryTerm,
      boost: { name: 4, variation: 1.5, category: 1.5, description: 1, restaurant: 0.8 },
      // Typo tolerance scales with word length: none for short words, up to 2 edits for long ones.
      fuzzy: (term) => (term.length <= 4 ? false : term.length <= 7 ? 1 : 2),
      prefix: (term) => term.length >= 3,
      weights: { fuzzy: 0.5, prefix: 0.75 },
    },
  });
  ms.addAll(items);

  // Every indexed word, so swapped letters ("frise", "chikcen") can be corrected before fuzzy matching,
  // which counts a transposition as two edits.
  const vocab = new Set();
  for (const d of items) for (const f of [d.name, d.variation ?? "", d.category, d.description, nameBySlug.get(d.slug) ?? ""]) {
    for (const tok of tokenize(f)) for (const t of indexTerm(tok) ?? []) vocab.add(t);
  }
  const vocabList = [...vocab];
  const known = (t) => vocab.has(t) || (t.length >= 3 && vocabList.some((v) => v.startsWith(t)));

  function fixTransposition(t) {
    if (t.length < 4 || known(t)) return t;
    for (let i = 0; i < t.length - 1; i++) {
      const swapped = t.slice(0, i) + t[i + 1] + t[i] + t.slice(i + 2);
      const s = stem(swapped);
      if (vocab.has(swapped) || vocab.has(s)) return s;
    }
    return t;
  }

  /** Each word becomes (word OR its canonical synonym), so exact matches outrank synonym matches. */
  function buildQuery(q, combineWith) {
    const words = tokenize(q).map((w) => fixTransposition(stem(normalize(w)))).filter((w) => w && !STOP.has(w));
    return {
      combineWith,
      queries: words.map((t) => {
        const c = CANON.get(t);
        return c && c !== t ? { combineWith: "OR", queries: [t, c] } : t;
      }),
    };
  }

  const onlyRestaurant = (r) => Object.values(r.match).every((fields) => fields.every((f) => f === "restaurant"));
  const byId = new Map(items.map((i) => [i.id, i]));

  return {
    search(q) {
      if (!q.trim()) return [];
      // Prefer results matching every word; fall back to any word.
      let res = ms.search(buildQuery(q, "AND"));
      if (res.length === 0) res = ms.search(buildQuery(q, "OR"));
      // A hit only on the restaurant name ("chip" in "Snow Hill Chip Shop") isn't a dish match,
      // unless the query is just a restaurant name.
      const dishHits = res.filter((r) => !onlyRestaurant(r));
      if (dishHits.length > 0) res = dishHits;
      return res.map((r) => ({ item: byId.get(r.id), score: r.score })).filter((r) => r.item);
    },
  };
}
