export const PARISHES = [
  "St Brelade", "St Clement", "Grouville", "St Helier", "St John", "St Lawrence",
  "St Martin", "St Mary", "St Ouen", "St Peter", "St Saviour", "Trinity",
] as const;

/**
 * Per-parish delivery terms, in pence. collectionOnly=true means no delivery there.
 * An empty `delivery` map on a restaurant means food.je doesn't publish per-parish terms (unknown).
 */
export type Delivery = { min: number | null; fee: number | null; freeAbove?: number | null; collectionOnly: boolean; raw?: string };

export type MenuItem = {
  category: string;
  name: string;
  description: string;
  variation: string | null;
  price: number | null; // pence
  vegetarian: boolean;
  unavailable: boolean;
};

/** Menu items are stored as tuples to keep data.json small: [category, name, description, variation, price, flags]. */
export type ItemTuple = [string, string, string, string | null, number | null, number];
export const FLAG_VEG = 1;
export const FLAG_UNAVAILABLE = 2;

export type Restaurant = {
  slug: string;
  name: string;
  logo: string | null;
  address: string;
  parish: string;
  cuisines: string[];
  isOpen: boolean;
  statusText: string;
  hours: Record<string, string>;
  delivery: Record<string, Delivery>;
  avgDelivery: string | null;
  avgCollection: string | null;
  deals: string[];
  updatedAt: number;
  items: ItemTuple[];
};

/** The whole site's data, served as data.json. */
export type SiteData = {
  version: 1;
  parishes: readonly string[];
  lastFullScrape: number;
  lastStatusScrape: number;
  restaurants: Restaurant[];
};

export const toTuple = (i: MenuItem): ItemTuple =>
  [i.category, i.name, i.description, i.variation, i.price, (i.vegetarian ? FLAG_VEG : 0) | (i.unavailable ? FLAG_UNAVAILABLE : 0)];
