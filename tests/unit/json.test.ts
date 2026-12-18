import { describe, expect, it } from "vitest";
import { canonicalJson, sameJson } from "@/lib/json";

describe("canonicalJson", () => {
  it("ignores object key order at every level but keeps array order", () => {
    expect(sameJson({ a: 1, b: { d: [1, { y: 2, x: 1 }], c: null } }, { b: { c: null, d: [1, { x: 1, y: 2 }] }, a: 1 })).toBe(true);
    expect(sameJson([1, 2], [2, 1])).toBe(false);
    expect(canonicalJson({ b: 1, a: "x" })).toBe('{"a":"x","b":1}');
  });
});
