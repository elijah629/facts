import { describe, expect, test } from "bun:test";
import { extractTableGroups, parseReportDocument } from "./index";

describe("FACTS report DOM normalization", () => {
  test("gives fragments browser-style body and table bodies", () => {
    const document = parseReportDocument(
      "<table><tr><td>Grade</td></tr></table>",
    );
    const table = document.body.firstElementChild;
    expect(table?.tagName).toBe("TABLE");
    expect(table?.firstElementChild?.tagName).toBe("TBODY");
    expect(table?.textContent).toBe("Grade");
  });

  test("keeps existing table bodies", () => {
    const document = parseReportDocument(
      "<html><body><table><tbody><tr></tr></tbody></table></body></html>",
    );
    expect(document.querySelectorAll("tbody")).toHaveLength(1);
  });
});

test("groups seven courses by headers even without BR separators or with wrapper elements", () => {
  const header = (i: number) =>
    `<table><tr><td>Report</td></tr><tr><td>Student</td><td>2026-2027</td><td>Teacher</td></tr><tr><td>COURSE ${i}</td><td>Q2</td><td>POINTS</td></tr><tr><td>Course ${i}</td></tr></table>`;
  const category = "<table><tr><td>Category</td></tr></table>";
  const html = Array.from({ length: 7 }, (_, i) =>
    i === 4 ? `<div>${header(i)}</div>` : `${header(i)}${category}<br>${category}`,
  ).join("");
  const groups = extractTableGroups(parseReportDocument(html));
  expect(groups).toHaveLength(7);
  expect(groups.map((group) => group.length)).toEqual([3, 3, 3, 3, 1, 3, 3]);
});
