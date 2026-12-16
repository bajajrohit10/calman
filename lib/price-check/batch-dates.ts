/**
 * Price check: batch dates written in variant names, e.g. Zeroinfy
 * "Nov 26 (AFM May 2026 | Audit Sep 2026)" → May 2026, Sep 2026 (the leading
 * "Nov 26" is the exam attempt, not a batch); BB "AFM: Batch Started from 12th
 * May 2026, Audit: Batch Starting from 1st Sep 2026" → May 2026, Sep 2026.
 * Used to check links by batch name, never by price.
 */

const MON: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const DRX = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s'’,-]*(20\d\d|\d\d)\b/gi;
const key = (y: string, m: string) => `${2000 + (Number(y) % 100)}-${String(MON[m.toLowerCase().slice(0, 3)]).padStart(2, "0")}`;

export function ziBatchDates(variantTitle: string | null): Set<string> {
  const out = new Set<string>();
  for (const seg of (variantTitle ?? "").split(" / ")) {
    const s = seg.trim();
    for (const m of s.matchAll(DRX)) {
      // A segment that starts with a month-year is the attempt ("May 27 and onwards"),
      // unless it reads like a batch ("Dec 25 Batch", "June 2025 Recordings").
      if (m.index === 0 && !/^\s*(record|batch|live)/i.test(s.slice(m[0].length, m[0].length + 25))) continue;
      out.add(key(m[2], m[1]));
    }
  }
  return out;
}

export function vendorBatchDates(label: string | null): Set<string> {
  const out = new Set<string>();
  for (const part of (label ?? "").split(/,\s*(?=[A-Za-z .&/()-]+:)/)) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    if (/^(exam|exams|attempt)$/i.test(part.slice(0, i).trim())) continue;
    for (const m of part.slice(i + 1).matchAll(DRX)) out.add(key(m[2], m[1]));
  }
  return out;
}

/**
 * Subjects in a vendor option that name no date at all ("Audit: Batch 2 - Recorded Batch").
 * A Zeroinfy date the label doesn't carry may belong to one of these, so it is not proof
 * the link is wrong (Group 2, 16 Dec 2026: Audit "June 2026 Recorded" vs BB "Recorded Batch").
 */
export function undatedParts(label: string | null): number {
  let n = 0;
  for (const part of (label ?? "").split(/,\s*(?=[A-Za-z .&/()-]+:)/)) {
    const i = part.indexOf(":");
    if (i < 0) continue;
    if (/^(exam|exams|attempt|mode|validity|views|books)$/i.test(part.slice(0, i).trim())) continue;
    if (![...part.slice(i + 1).matchAll(DRX)].length) n++;
  }
  return n;
}

export const covers = (big: Set<string>, small: Set<string>) => small.size > 0 && [...small].every((d) => big.has(d));

export function fmtDates(ds: Set<string>): string {
  const N = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return [...ds]
    .sort()
    .map((d) => `${N[Number(d.slice(5)) - 1]} ${d.slice(0, 4)}`)
    .join(", ");
}

/** The exam attempt(s) in a Zeroinfy variant name: a month-year that starts an option ("May 27 and onwards", "Nov-26"). */
export function ziAttempts(variantTitle: string | null): string[] {
  const out: string[] = [];
  for (const seg of (variantTitle ?? "").split(" / ")) {
    const s = seg.trim();
    const m = s.match(/^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[\s'’,-]*(20\d\d|\d\d)\b/i);
    if (m && !/^\s*(record|batch|live)/i.test(s.slice(m[0].length, m[0].length + 25))) out.push(key(m[2], m[1]));
  }
  return out;
}

/** True unless the variant names an attempt that is this month or later. */
export function attemptHasPassed(variantTitle: string | null, now = new Date()): boolean {
  const a = ziAttempts(variantTitle);
  if (!a.length) return true;
  const cur = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  return a.every((x) => x < cur);
}

/**
 * Books: Zeroinfy sells "with Hard Copy" / "without Hard Copy"; on BB the same
 * choice is "With Books" / "Without Books" or "E-Book" (owner, 27 Oct 2026:
 * E-Book and without-books courses are listed on Zeroinfy as "without Hard Copy").
 */
export function ziBooks(variantTitle: string | null): "with" | "without" | null {
  const t = variantTitle ?? "";
  if (/without\s*(hard\s*copy|books?)/i.test(t)) return "without";
  if (/with\s*(hard\s*copy|books?)/i.test(t)) return "with";
  return null;
}
export function vendorBooks(label: string | null): "with" | "without" | null {
  const t = label ?? "";
  if (/without\s*(hard\s*copy|books?)|\be\s*-?\s*books?\b|no\s*books?/i.test(t)) return "without";
  if (/with\s*(hard\s*copy|books?)|hard\s*copy/i.test(t)) return "with";
  return null;
}
/** A vendor option name with the books part taken out, to compare two options that differ only in books. */
export function withoutBooksPart(label: string): string {
  return label
    .toLowerCase()
    .replace(/with(out)?\s*(hard\s*copy|e\s*-?\s*books?|books?)|\be\s*-?\s*books?\b|hard\s*copy|\(no soft copy[^)]*\)/g, "")
    .replace(/\bbooks?\s*:/g, "")
    .replace(/[\s,:]+/g, " ")
    .trim();
}
