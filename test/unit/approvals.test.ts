import { describe, expect, it } from "vitest";
import { ToolError } from "../../src/client/errors.js";
import { Approvals, approvalKey, requireApproval } from "../../src/core/approvals.js";

const input = (code?: string, extra: Record<string, unknown> = {}) => ({
  code,
  args: { path: "/a.txt", approvalCode: code, ...extra },
});

function thrown(fn: () => void): ToolError {
  try {
    fn();
  } catch (err) {
    if (err instanceof ToolError) return err;
    throw err;
  }
  throw new Error("expected a ToolError");
}

describe("Approvals (design §6.2.7)", () => {
  it("accepts a code once, for the same key, before it expires", () => {
    let now = 1_000;
    const a = new Approvals(60_000, () => now);
    const { code } = a.issue("k");
    expect(code).toMatch(/^approve_[0-9a-f]{12}$/);
    expect(a.consume(code, "other")).toBe(false);
    // A wrong key uses the code up.
    expect(a.consume(code, "k")).toBe(false);

    const second = a.issue("k").code;
    expect(a.consume(second, "k")).toBe(true);
    expect(a.consume(second, "k")).toBe(false);

    const late = a.issue("k").code;
    now += 60_000;
    expect(a.consume(late, "k")).toBe(false);
    expect(a.consume(undefined, "k")).toBe(false);
  });

  it("binds the key to the tool, the arguments (not the code) and the state", () => {
    const base = approvalKey("fb_delete", input(), ["s"]);
    expect(approvalKey("fb_delete", input("approve_x"), ["s"])).toBe(base);
    expect(approvalKey("fb_move", input(), ["s"])).not.toBe(base);
    expect(approvalKey("fb_delete", input(undefined, { more: 1 }), ["s"])).not.toBe(base);
    expect(approvalKey("fb_delete", input(), ["changed"])).not.toBe(base);
  });

  it("requireApproval: first call returns a code and the plan; the code then lets the same call through", () => {
    const a = new Approvals(60_000);
    const plan = [{ action: "delete", path: "/a.txt" }];
    const first = thrown(() => requireApproval(a, "fb_delete", input(), ["s"], plan));
    expect(first.kind).toBe("confirmation_required");
    const details = first.details as { approvalCode: string; plan: unknown[]; reason: string[] };
    expect(details.reason).toEqual(["approval"]);
    expect(details.plan).toEqual(plan);

    const code = details.approvalCode;
    expect(() => requireApproval(a, "fb_delete", input(code), ["s"], plan)).not.toThrow();
    const reused = thrown(() => requireApproval(a, "fb_delete", input(code), ["s"], plan));
    expect(reused.message).toMatch(/not valid/);
  });

  it("refuses a code when the state changed in between", () => {
    const a = new Approvals(60_000);
    const first = thrown(() => requireApproval(a, "fb_delete", input(), ["before"], []));
    const code = (first.details as { approvalCode: string }).approvalCode;
    const err = thrown(() => requireApproval(a, "fb_delete", input(code), ["after"], []));
    expect(err.kind).toBe("confirmation_required");
  });
});
