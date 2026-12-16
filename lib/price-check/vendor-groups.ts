/**
 * Price check: the vendors the Links screens are split by. Each group is one
 * tab ("BB Virtuals", "Vsmart"); a site belongs to the first group whose
 * pattern matches its name in Settings → Vendors. Client-safe.
 */

export type VendorGroup = { key: string; label: string; short: string; site: string; rx: RegExp };

export const VENDOR_GROUPS: VendorGroup[] = [
  { key: "bb", label: "BB Virtuals", short: "BB", site: "bbvirtuals.com", rx: /^BB\b/i },
  { key: "vsmart", label: "Vsmart Academy", short: "Vsmart", site: "vsmartacademy.com", rx: /vsmart/i },
  { key: "akg", label: "AKG Classes", short: "AKG", site: "akgclasses.com", rx: /\bAKG\b|akshansh/i },
  { key: "khatod", label: "Praveen Khatod", short: "Khatod", site: "alphaacademyindia.com", rx: /alpha academy|khatod/i },
  { key: "fast", label: "FAST Education", short: "FAST", site: "fast.edu.in", rx: /^FAST\b/i },
  { key: "lc", label: "Rishabhh Jainn", short: "Let's Commerce", site: "letscommerce.co.in", rx: /let'?s commerce|rishabhh/i },
  { key: "namit", label: "Namit Arora", short: "Namit Arora", site: "canamitarora.com", rx: /namit arora/i },
  { key: "pratik", label: "Pratik Jagati", short: "Pratik Jagati", site: "pratikjagati.com", rx: /pratik jagati/i },
];

export function groupOf(siteName: string): VendorGroup | null {
  return VENDOR_GROUPS.find((g) => g.rx.test(siteName)) ?? null;
}

export function vendorGroup(key: string | undefined | null): VendorGroup {
  return VENDOR_GROUPS.find((g) => g.key === key) ?? VENDOR_GROUPS[0];
}

/** A vendor product's page: Vsmart keeps products under /courses2/product/. */
export function productUrl(siteUrl: string, slug: string | null | undefined): string {
  const base = siteUrl.replace(/\/$/, "");
  const raw = slug ?? "";
  // WooCommerce sites: the slug is the product's whole path (e.g. "shop/ca-final/<name>").
  if (raw.includes("/")) return `${base}/${raw.split("/").map(encodeURIComponent).join("/")}/`;
  const s = encodeURIComponent(raw);
  if (/vsmartacademy\.com/i.test(siteUrl)) return `${base}/courses2/product/${s}`;
  if (/fast\.edu\.in/i.test(siteUrl)) return `${base}/products/${s}`;
  if (/letscommerce\.co\.in/i.test(siteUrl)) return `${base}/course/${s}`;
  return `${base}/product/${s}`;
}
