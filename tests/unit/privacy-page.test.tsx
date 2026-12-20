// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import PrivacyPage from "@/app/privacy/page";

describe("privacy page", () => {
  it("names the operator and a working contact address, with no blanks left", () => {
    const { container } = render(<PrivacyPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Privacy" })).toBeInTheDocument();
    expect(container).toHaveTextContent("run by the VocabFlow operator");
    expect(screen.getByRole("link", { name: "phancongtaicntt2@gmail.com" })).toHaveAttribute("href", "mailto:phancongtaicntt2@gmail.com");
    expect(container).not.toHaveTextContent("to be filled in");
  });

  it("describes immediate deletion and the session cookie", () => {
    const { container } = render(<PrivacyPage />);
    expect(container).toHaveTextContent("Deletion is immediate and permanent");
    expect(container).toHaveTextContent("vf_session");
    expect(container).toHaveTextContent("no advertising or analytics cookies");
  });
});
