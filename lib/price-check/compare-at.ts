/**
 * Strike-through (compare-at) to write when a price fix is applied.
 * Rule: the vendor's MRP. If the vendor shows no MRP above our new price, keep the
 * current Zeroinfy strike-through only while it is still above the new price;
 * otherwise none. Never equal to (or below) the price.
 */
export function fixCompareAt(f: { vendorMrp: number | null; compareAt: number | null; expected: number }): number | null {
  if (f.vendorMrp != null && f.vendorMrp > f.expected) return f.vendorMrp;
  if (f.compareAt != null && f.compareAt > f.expected) return f.compareAt;
  return null;
}
