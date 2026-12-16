import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

const ensureSetupCode = vi.fn<() => Promise<string | null>>();
const getSystemSettings = vi.fn<() => Promise<unknown>>();
vi.mock("@/server/auth/setup-code", () => ({ ensureSetupCode }));
vi.mock("@/server/settings/system", () => ({ getSystemSettings }));

const { register } = await import("@/instrumentation");

describe("instrumentation register()", () => {
  const runtime = process.env.NEXT_RUNTIME;
  let errors: MockInstance<typeof console.error>;
  let logs: MockInstance<typeof console.log>;

  beforeEach(() => {
    process.env.NEXT_RUNTIME = "nodejs";
    ensureSetupCode.mockReset().mockResolvedValue(null);
    getSystemSettings.mockReset().mockResolvedValue({});
    errors = vi.spyOn(console, "error").mockImplementation(() => {});
    logs = vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env.NEXT_RUNTIME = runtime;
    vi.restoreAllMocks();
  });

  it("seeds the system AI settings (from the legacy owner's old keys) at startup", async () => {
    await register();
    expect(getSystemSettings).toHaveBeenCalledTimes(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("does nothing on the edge runtime", async () => {
    process.env.NEXT_RUNTIME = "edge";
    await register();
    expect(getSystemSettings).not.toHaveBeenCalled();
    expect(ensureSetupCode).not.toHaveBeenCalled();
  });

  it("a settings failure is logged without its message and does not stop the setup code", async () => {
    getSystemSettings.mockRejectedValue(new TypeError("sk-secret-should-not-be-logged"));
    ensureSetupCode.mockResolvedValue("ABCD-EFGH");
    await expect(register()).resolves.toBeUndefined();
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0]![0])).toContain("TypeError");
    expect(String(errors.mock.calls[0]![0])).not.toContain("sk-secret");
    expect(logs.mock.calls.map((c) => String(c[0])).join("\n")).toContain("ABCD-EFGH");
  });

  it("a setup-code failure still seeds the settings", async () => {
    ensureSetupCode.mockRejectedValue(new Error("db locked"));
    await expect(register()).resolves.toBeUndefined();
    expect(getSystemSettings).toHaveBeenCalledTimes(1);
  });
});
