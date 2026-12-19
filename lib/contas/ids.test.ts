import { describe, expect, it } from "vitest";
import { ehUuid } from "./ids";

describe("id da URL", () => {
  it("aceita só uuid", () => {
    expect(ehUuid("312cfd8c-7319-476c-9617-17905a9ff784")).toBe(true);
    expect(ehUuid("nova")).toBe(false);
    expect(ehUuid("312cfd8c-7319-476c-9617-17905a9ff784' or 1=1")).toBe(false);
  });
});
