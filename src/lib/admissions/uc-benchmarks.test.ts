import { expect, test } from "bun:test";
import { benchmarkPosition, ucBenchmarks } from "./uc-benchmarks";

test("campus benchmarks have valid ordered ranges", () => {
  expect(new Set(ucBenchmarks.map((item) => item.slug)).size).toBe(9);
  expect(
    ucBenchmarks.every(
      ({ low, high, rate }) => low < high && rate > 0 && rate < 100,
    ),
  ).toBe(true);
  expect(benchmarkPosition(null, 4.16, 4.28)).toBe("—");
  expect(benchmarkPosition(4.159, 4.16, 4.28)).toBe("Below range");
  expect(benchmarkPosition(4.289, 4.16, 4.28)).toBe("Within range");
  expect(benchmarkPosition(4.29, 4.16, 4.28)).toBe("Above range");
});
