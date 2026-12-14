import { parseHTML } from "linkedom";
import { parse, serialize } from "parse5";
import type { Report } from "@/types/report";
import { compareClassesByPeriod } from "../class-order";
import { parseClass } from "./class";
import { parseReportHeader } from "./report-header";
import { fullyDateReport } from "./utils";

export function parseReportFromHtml(html: string): Report {
  const doc = parseReportDocument(html);
  const tableGroups = extractTableGroups(doc);

  const reportHeader = parseReportHeader(tableGroups[0][0]);
  const classes = tableGroups.map(parseClass);

  classes.sort(compareClassesByPeriod);

  return fullyDateReport({ ...reportHeader, classes });
}

export function parseReportDocument(html: string): Document {
  const browserNormalizedHtml = serialize(parse(html));
  const { document } = parseHTML(browserNormalizedHtml);
  return document as unknown as Document;
}

// A course header is identified by the same grading-method cell that parseClass
// reads. A BR is merely presentation markup and is not a course boundary.
function isClassHeader(table: HTMLTableElement): boolean {
  const rows = table.tBodies?.[0]?.rows ?? table.firstElementChild?.children;
  const method = rows?.[2]?.children[2]?.textContent?.trim().toLowerCase();
  return (
    (rows?.length ?? 0) >= 4 &&
    Boolean(rows?.[2]?.children[0]?.textContent?.trim()) &&
    Boolean(rows?.[3]?.children[0]?.textContent?.trim()) &&
    (method === "points" || method === "mixed" || method === "percent")
  );
}

export function extractTableGroups(doc: Document): HTMLTableElement[][] {
  const tables = Array.from(doc.body.querySelectorAll("table")).filter(
    (table) => !table.querySelector("table"),
  ) as HTMLTableElement[];
  const groups: HTMLTableElement[][] = [];
  for (const table of tables) {
    if (isClassHeader(table)) {
      groups.push([table]);
    } else if (groups.length) {
      groups[groups.length - 1].push(table);
    }
  }
  if (!groups.length) {
    throw new Error("The page is not a FACTS grade progress report.");
  }
  if (groups.some((group) => group.length % 2 === 0)) {
    throw new Error("FACTS_REPORT_STRUCTURE_INVALID");
  }
  return groups;
}
