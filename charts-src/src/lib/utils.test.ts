import { describe, expect, it } from "vitest";
import { cn } from "./utils";

describe("cn", () => {
  it("merges class names cleanly while skipping falsy values", () => {
    expect(cn("a", false && "b", undefined, null, ["c", { d: true, e: false }])).toBe("a c d");
  });
});
