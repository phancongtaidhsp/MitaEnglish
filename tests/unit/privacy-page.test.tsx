// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";

describe("privacy page", () => {
  it("leaves the operator and contact as marked blanks", () => {
    render(<PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy" })).toBeInTheDocument();
    expect(screen.getByText("[Operator name — to be filled in]")).toBeInTheDocument();
    expect(screen.getByText("[Contact email — to be filled in]")).toBeInTheDocument();
  });

  it("describes immediate deletion and the session cookie", () => {
    const { container } = render(<PrivacyPage />);
    expect(container).toHaveTextContent("Deletion is immediate and permanent");
    expect(container).toHaveTextContent("vf_session");
    expect(container).toHaveTextContent("no advertising or analytics cookies");
  });
});
