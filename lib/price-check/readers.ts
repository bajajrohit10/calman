import "server-only";

/**
 * Price check, Brief 1. Reading one product's price from a vendor website.
 *
 * Four methods, one per platform found in the Brief 1 investigation:
 *
 *   edportal_feed     bbvirtuals.com, akgclasses.com, shubhamsinghal.com — one
 *                     public JSON list of every published product per project.
 *                     Gives the DEFAULT variant only.
 *   shopify_feed      fast.edu.in — the standard /products/<handle>.json.
 *   vsmart_page       vsmartacademy.com — the Remix loader JSON for the page,
 *                     all variants, prices in paise, plus auto-applied offers.
 *   letscommerce_page letscommerce.co.in — a coursePricing array embedded in
 *                     the HTML. A missing course still returns 200, so "no
 *                     table" is the failure signal, never the status code.
 *
 * Every reader returns either prices or a reason. A reader must never return a
 * number it is not sure of: a wrong "ok" is worse than an honest failure,
 * because a green tick stops anybody looking.
 *
 * Etiquette (Brief 1 ground rules): one request per read where possible, a
 * normal browser user agent, a timeout, and no attempt to get past bot
 * protection. A block is reported as a block.
 */

export type ReadMethod =
  | "edportal_feed"
  | "shopify_feed"
  | "vsmart_page"
  | "letscommerce_page"
  | "woocommerce_page"
  | "digizion_page"
  | "manual";

export type PriceBasis = "listed" | "after_auto_coupon";

export type SiteForRead = {
  website_url: string;
  read_method: ReadMethod;
  platform_key: string | null;
  price_basis: PriceBasis;
};

export type VariantPrice = {
  /** The site's own id for the option, when it has one (Vsmart). */
  id?: string;
  /** The option's parts, "Group: Value", when the site gives them (Vsmart). */
  parts?: string[];
  label: string;
  /** What the vendor charges, in rupees, on the site's price basis. */
  price: number;
  /** Struck-through price, when the site shows one. */
  mrp: number | null;
  /** How the number was arrived at, shown on the screen so it can be checked. */
  derivation?: string;
};

export type ReadResult =
  | { ok: true; title: string; variants: VariantPrice[]; notes: string[] }
  | { ok: false; reason: string };

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36";
const TIMEOUT_MS = 15_000;

async function get(url: string, accept: string): Promise<Response> {
  return fetch(url, {
    headers: { "user-agent": UA, accept },
    redirect: "follow",
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
}

function fail(reason: string): ReadResult {
  return { ok: false, reason };
}

function describeHttp(res: Response): string {
  if (res.status === 403 || res.status === 429) {
    return `The site refused the request (HTTP ${res.status}) — likely bot protection. Mark the site blocked or manual.`;
  }
  return `The site answered HTTP ${res.status}.`;
}

/** The last path segment after a given marker, e.g. /product/<slug>. */
function slugAfter(url: URL, marker: string): string | null {
  const parts = url.pathname.split("/").filter(Boolean);
  const i = parts.indexOf(marker);
  if (i < 0 || !parts[i + 1]) return null;
  return decodeURIComponent(parts[i + 1]);
}

function sameSite(productUrl: URL, siteUrl: string): boolean {
  const strip = (h: string) => h.replace(/^www\./, "").toLowerCase();
  try {
    return strip(productUrl.hostname) === strip(new URL(siteUrl).hostname);
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------- edportal -- */

type EdportalItem = {
  id: string;
  title: string;
  url_slug: string;
  variant_id: string | null;
  selling_price: number | null;
  mrp_price: number | null;
};

const EDPORTAL_PAGE = 500;

async function readEdportal(site: SiteForRead, url: URL): Promise<ReadResult> {
  if (!site.platform_key) return fail("This site has no platform key set (e.g. 'onr' for BB).");
  const slug = slugAfter(url, "product");
  if (!slug) return fail("Paste a product URL — it should contain /product/<name>.");

  const feed =
    `https://data.edportal.in/api/v1/products/${encodeURIComponent(site.platform_key)}` +
    `/storefront/product/store-list?status__in=published&product_type__in=public&count=${EDPORTAL_PAGE}`;
  const res = await get(feed, "application/json");
  if (!res.ok) return fail(describeHttp(res));

  const body = (await res.json().catch(() => null)) as { apiSuccess?: boolean; data?: EdportalItem[] } | null;
  if (!body?.apiSuccess || !Array.isArray(body.data)) {
    return fail("The product feed did not return the expected list.");
  }

  const notes: string[] = [];
  if (body.data.length >= EDPORTAL_PAGE) {
    // The feed may be capped at the page size; a product past the cap would
    // look like "not found". Say so rather than mislead.
    notes.push(`The feed returned ${body.data.length} products — it may be cut off at ${EDPORTAL_PAGE}.`);
  }

  const item = body.data.find((p) => p.url_slug === slug);
  if (!item) {
    return fail("This product is not in the site's published list (removed, unpublished, or the URL is wrong).");
  }
  if (typeof item.selling_price !== "number") {
    return fail("The product is listed but has no selling price in the feed.");
  }

  notes.push("Default variant only — if the page has a Mode or Batch choice, other options may cost differently.");
  return {
    ok: true,
    title: item.title,
    variants: [
      {
        label: "Default variant",
        price: item.selling_price,
        mrp: typeof item.mrp_price === "number" ? item.mrp_price : null,
        derivation: "selling_price from the store feed",
      },
    ],
    notes,
  };
}

/* --------------------------------------------------------------- shopify -- */

type ShopifyProductJson = {
  product?: {
    title: string;
    options?: { name: string }[];
    variants: { id?: number; title: string; price: string; compare_at_price: string | null; option1?: string | null; option2?: string | null; option3?: string | null }[];
  };
};

async function readShopify(site: SiteForRead, url: URL): Promise<ReadResult> {
  const handle = slugAfter(url, "products");
  if (!handle) return fail("Paste a product URL — it should contain /products/<handle>.");

  const origin = new URL(site.website_url).origin;
  const res = await get(`${origin}/products/${encodeURIComponent(handle)}.json`, "application/json");
  if (res.status === 404) return fail("No such product on the vendor's store (404).");
  if (!res.ok) return fail(describeHttp(res));

  const body = (await res.json().catch(() => null)) as ShopifyProductJson | null;
  const p = body?.product;
  if (!p || !Array.isArray(p.variants) || p.variants.length === 0) {
    return fail("The product JSON had no variants.");
  }

  const variants: VariantPrice[] = [];
  for (const v of p.variants) {
    const price = Number(v.price);
    if (!Number.isFinite(price)) return fail(`Variant "${v.title}" has an unreadable price.`);
    const mrp = v.compare_at_price == null ? null : Number(v.compare_at_price);
    const names = (p.options ?? []).map((o) => o.name);
    const parts = [v.option1, v.option2, v.option3]
      .map((val, i) => (val && val !== "Default Title" ? `${names[i] ?? `Option ${i + 1}`}: ${val}` : null))
      .filter((x): x is string => !!x);
    variants.push({
      id: v.id != null ? `sh_${v.id}` : undefined,
      parts,
      label: v.title,
      price,
      mrp: mrp != null && Number.isFinite(mrp) ? mrp : null,
      derivation: "variant price from /products/<handle>.json",
    });
  }
  return { ok: true, title: p.title, variants, notes: [] };
}

/* ---------------------------------------------------------------- vsmart -- */

type VsmartLoader = {
  product?: {
    title: string;
    priceWithTax: number;
    variantProperties?: { id?: string; name: string; priceWithTax: number; stockLevel?: string; options?: { name: string; group?: { name: string } }[] }[];
    offers?: { code?: string; discountType?: string; discountAmount?: number }[] | null;
  };
};

/**
 * What Vsmart shows as the total, in rupees, from the stored paise price.
 *
 * Seen on 22 Oct 2026: stored 800000 with a fixed Rs 1,000 auto coupon showed
 * "Total amount ₹6,999"; stored 5850000 with no offer showed ₹58,499. Both fit
 * price − ₹1 − coupon. Two data points, not a documented rule — the
 * derivation string carries the arithmetic so a wrong guess is visible.
 */
const VSMART_DISPLAY_OFFSET = 1;

async function readVsmart(site: SiteForRead, url: URL): Promise<ReadResult> {
  const slug = slugAfter(url, "product");
  if (!slug) return fail("Paste a product URL — it should contain /courses2/product/<name>.");

  const origin = new URL(site.website_url).origin;
  const route = encodeURIComponent("routes/courses2.product.$productSlug");
  const res = await get(`${origin}/courses2/product/${encodeURIComponent(slug)}?_data=${route}`, "application/json");
  if (res.status === 404) return fail("No such product on Vsmart (404).");
  if (!res.ok) return fail(describeHttp(res));

  const body = (await res.json().catch(() => null)) as VsmartLoader | null;
  const p = body?.product;
  if (!p || typeof p.priceWithTax !== "number") {
    return fail("The page data had no product price (the URL may be wrong or the product removed).");
  }

  const fixedOffers = (p.offers ?? []).filter(
    (o) => o.discountType === "fixed" && typeof o.discountAmount === "number",
  );
  const coupon = fixedOffers.reduce((m, o) => Math.max(m, o.discountAmount ?? 0), 0);
  const notes: string[] = [];
  if ((p.offers ?? []).length > fixedOffers.length) {
    notes.push("The product has a non-fixed offer this reader does not apply — check the page.");
  }

  const raw = p.variantProperties?.length
    ? p.variantProperties
        .filter((v) => v.stockLevel !== "OUT_OF_STOCK")
        .map((v) => ({
          id: v.id,
          parts: (v.options ?? []).map((o) => (o.group?.name ? `${o.group.name}: ${o.name}` : o.name)),
          label: v.name,
          paise: v.priceWithTax,
        }))
    : [{ id: undefined, parts: [] as string[], label: "Default", paise: p.priceWithTax }];

  const variants: VariantPrice[] = raw.map(({ id, parts, label, paise }) => {
    const listed = paise / 100;
    if (site.price_basis === "after_auto_coupon") {
      const shown = listed - VSMART_DISPLAY_OFFSET - coupon;
      return {
        id,
        parts,
        label,
        price: shown,
        mrp: listed,
        derivation: `₹${listed} − ₹${VSMART_DISPLAY_OFFSET}${coupon ? ` − ₹${coupon} auto coupon (${fixedOffers.map((o) => o.code).join(", ")})` : ""}`,
      };
    }
    return { id, parts, label, price: listed, mrp: null, derivation: "stored price, no coupon applied" };
  });

  return { ok: true, title: p.title, variants, notes };
}

/* ----------------------------------------------------------- letscommerce -- */

type LcPricing = {
  mode?: string;
  variation?: string;
  views?: string;
  validity?: string;
  mrp?: number;
  salePrice?: number;
};

/** The JSON array that starts at `start` (an index of '['), string-aware. */
function sliceJsonArray(text: string, start: number): string | null {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "[") depth++;
    else if (c === "]" && --depth === 0) return text.slice(start, i + 1);
  }
  return null;
}

async function readLetsCommerce(site: SiteForRead, url: URL): Promise<ReadResult> {
  const slug = slugAfter(url, "course");
  if (!slug) return fail("Paste a course URL — it should contain /course/<name>.");

  const origin = new URL(site.website_url).origin;
  const res = await get(`${origin}/course/${encodeURIComponent(slug)}`, "text/html");
  if (!res.ok) return fail(describeHttp(res));
  const html = await res.text();

  // The page embeds the product object; make sure we read THIS course's table,
  // not a related course's that happens to come first.
  const own = html.indexOf(`"slug":"${slug}"`);
  if (own < 0) {
    return fail("No course data on that page — the site shows a normal page even for missing courses, so treat this as not found.");
  }
  const key = html.indexOf('"coursePricing":', own);
  const open = key < 0 ? -1 : html.indexOf("[", key);
  const arr = open < 0 ? null : sliceJsonArray(html, open);
  let rows: LcPricing[] | null = null;
  try {
    rows = arr ? (JSON.parse(arr) as LcPricing[]) : null;
  } catch {
    rows = null;
  }
  if (!rows || rows.length === 0) return fail("The course page had no readable price table.");

  // The nearest "title" before this course's slug is its own title.
  const titles = [...html.slice(Math.max(0, own - 400), own).matchAll(/"title":"([^"]+)"/g)];
  const titleMatch = titles.length ? titles[titles.length - 1] : null;
  const variants: VariantPrice[] = [];
  for (const r of rows) {
    if (typeof r.salePrice !== "number") continue;
    variants.push({
      parts: [
        r.mode ? `Mode: ${r.mode}` : null,
        r.variation ? `Variation: ${r.variation}` : null,
        r.views ? `Views: ${r.views}` : null,
        r.validity ? `Validity: ${r.validity}` : null,
      ].filter((x): x is string => !!x),
      label: [r.mode, r.variation, r.views, r.validity].filter(Boolean).join(" · ") || "Option",
      price: r.salePrice,
      mrp: typeof r.mrp === "number" ? r.mrp : null,
      derivation: "salePrice from the page's coursePricing table",
    });
  }
  if (variants.length === 0) return fail("The price table had no sale prices.");
  return { ok: true, title: titleMatch?.[1] ?? slug, variants, notes: [] };
}

/* ----------------------------------------------------------- woocommerce -- */

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

function pageTitle(html: string): string | null {
  const m = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]*)"/) ?? html.match(/<title>([^<]*)<\/title>/);
  return m ? decodeEntities(m[1]).replace(/\s+[|–-]\s+[^|–-]*$/, "").trim() || null : null;
}

type WooVariation = {
  variation_id: number;
  attributes: Record<string, string>;
  display_price: number;
  display_regular_price: number;
  is_in_stock?: boolean;
  is_purchasable?: boolean;
};

/**
 * WooCommerce product page (alphaacademyindia.com, canamitarora.com): the
 * variation form carries every variation with its price in
 * data-product_variations; option names come from the page's selects.
 * (The Store API is not used: on Alpha Academy it fails for some pages.)
 */
async function readWoo(site: SiteForRead, url: URL): Promise<ReadResult> {
  const origin = new URL(site.website_url).origin;
  const path = url.pathname.endsWith("/") ? url.pathname : `${url.pathname}/`;
  const res = await get(`${origin}${path}`, "text/html");
  if (res.status === 404) return fail("No such product on the site (404).");
  if (!res.ok) return fail(describeHttp(res));
  const html = await res.text();
  const title = pageTitle(html) ?? path;

  const attrName = new Map<string, string>();
  for (const m of html.matchAll(/<label[^>]+for="([^"]+)"[^>]*>([\s\S]*?)<\/label>/g)) {
    attrName.set(m[1], decodeEntities(m[2].replace(/<[^>]+>/g, "")).trim());
  }
  const valueName = new Map<string, string>();
  for (const sel of html.matchAll(/<select[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/g)) {
    for (const o of sel[2].matchAll(/<option[^>]*value="([^"]*)"[^>]*>([^<]*)/g)) {
      if (o[1]) valueName.set(`${sel[1]}|${o[1]}`, decodeEntities(o[2]).trim());
    }
  }

  const form = html.match(/data-product_variations="([^"]*)"/);
  if (!form) {
    // A simple (one-price) product: the JSON-LD offer carries the price.
    const ld = html.match(/"offers":\s*\[?\s*\{[^}]*?"price":\s*"?([\d.]+)/);
    if (!ld) return fail("No price table or product price on the page.");
    return { ok: true, title, variants: [{ id: "wc_single", parts: [], label: "Default", price: Number(ld[1]), mrp: null }], notes: [] };
  }
  let rows: WooVariation[];
  try {
    rows = JSON.parse(decodeEntities(form[1])) as WooVariation[];
  } catch {
    return fail("The page's price table could not be read.");
  }
  if (!Array.isArray(rows) || !rows.length) return fail("The product has no variations on sale.");

  const variants: VariantPrice[] = [];
  for (const r of rows) {
    if (r.is_purchasable === false || r.is_in_stock === false) continue;
    const parts = Object.entries(r.attributes ?? {}).map(([k, v]) => {
      const key = k.replace(/^attribute_/, "");
      const name = attrName.get(key) ?? key.replace(/^pa_/, "").replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
      return `${name}: ${v ? valueName.get(`${key}|${v}`) ?? v : "Any"}`;
    });
    const price = Number(r.display_price);
    if (!Number.isFinite(price)) continue;
    const reg = Number(r.display_regular_price);
    variants.push({
      id: `wc_${r.variation_id}`,
      parts,
      label: parts.join(", ") || "Default",
      price,
      mrp: Number.isFinite(reg) && reg > price ? reg : null,
      derivation: "display_price from the page's variation table",
    });
  }
  if (!variants.length) return fail("Every variation is out of stock or not on sale.");
  return { ok: true, title, variants, notes: [] };
}

/* -------------------------------------------------------------- digizion -- */

type DzOption = { id: string; title: string; combinations?: { combinationWith: string[]; pricing?: { sellingPrice?: string; mrp?: string } }[] };
type DzGroup = { rank?: string; title: string; variant_options?: DzOption[] };

/**
 * DigiZion course store (pratikjagati.com): the page data holds "variants" —
 * option groups; one group's options carry the price of every combination
 * with the other groups' option ids.
 */
async function readDigizion(site: SiteForRead, url: URL): Promise<ReadResult> {
  const slug = slugAfter(url, "product");
  if (!slug) return fail("Paste a product URL — it should contain /product/<name>.");
  const origin = new URL(site.website_url).origin;
  const res = await get(`${origin}/product/${encodeURIComponent(slug)}`, "text/html");
  if (!res.ok) return fail(describeHttp(res));
  const html = await res.text();
  if (/<title>\s*Product Not Found/i.test(html)) return fail("No such product on the site.");
  const { rscPayload } = await import("@/lib/price-check/edportal");
  const data = rscPayload(html);
  const at = data.indexOf('"variants":[');
  const arr = at < 0 ? null : sliceJsonArray(data, at + '"variants":'.length);
  let groups: DzGroup[] = [];
  try {
    groups = arr ? (JSON.parse(arr) as DzGroup[]) : [];
  } catch {
    groups = [];
  }
  if (!groups.length) return fail("The page had no option table.");

  const rank = (g: DzGroup) => Number(g.rank ?? 0);
  const ordered = [...groups].sort((a, b) => rank(a) - rank(b));
  const groupOf = new Map<string, DzGroup>();
  const optTitle = new Map<string, string>();
  for (const g of groups) for (const o of g.variant_options ?? []) {
    groupOf.set(o.id, g);
    optTitle.set(o.id, o.title);
  }
  const num = (s?: string) => (s == null ? NaN : Number(String(s).replace(/[^\d.]/g, "")));
  const variants: VariantPrice[] = [];
  for (const g of groups) for (const o of g.variant_options ?? []) for (const c of o.combinations ?? []) {
    const ids = [o.id, ...(c.combinationWith ?? [])];
    const price = num(c.pricing?.sellingPrice);
    if (!Number.isFinite(price)) continue;
    const parts = ordered
      .map((grp) => {
        const id = ids.find((i) => groupOf.get(i) === grp);
        return id != null ? `${grp.title}: ${optTitle.get(id)}` : null;
      })
      .filter((x): x is string => !!x);
    const mrp = num(c.pricing?.mrp);
    variants.push({
      id: `dz_${[...ids].sort((a, b) => Number(a) - Number(b)).join("-")}`,
      parts,
      label: parts.join(", "),
      price,
      mrp: Number.isFinite(mrp) && mrp > price ? mrp : null,
      derivation: "sellingPrice from the page's option table",
    });
  }
  if (!variants.length) return fail("The option table had no prices.");
  return { ok: true, title: pageTitle(html) ?? slug, variants, notes: [] };
}

/* ------------------------------------------------------------------ entry -- */

export async function readProductPrice(site: SiteForRead, productUrl: string): Promise<ReadResult> {
  let url: URL;
  try {
    url = new URL(productUrl.trim());
  } catch {
    return fail("That is not a valid URL.");
  }
  if (!sameSite(url, site.website_url)) {
    return fail(`That URL is not on ${new URL(site.website_url).hostname}.`);
  }

  try {
    switch (site.read_method) {
      case "edportal_feed":
        return await readEdportal(site, url);
      case "shopify_feed":
        return await readShopify(site, url);
      case "vsmart_page":
        return await readVsmart(site, url);
      case "letscommerce_page":
        return await readLetsCommerce(site, url);
      case "woocommerce_page":
        return await readWoo(site, url);
      case "digizion_page":
        return await readDigizion(site, url);
      case "manual":
        return fail("This site is set to manual — its prices are entered by hand, not read.");
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/timeout|aborted/i.test(msg)) return fail("The site did not answer within 15 seconds.");
    return fail(`Could not reach the site: ${msg}`);
  }
}
