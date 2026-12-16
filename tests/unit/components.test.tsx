// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CompletenessBar, ContentStatusBadge, ExampleLine, Highlighted } from "@/components/vocab/primitives";

const wrap = (ui: React.ReactNode) => render(<TooltipProvider>{ui}</TooltipProvider>);

describe("vocabulary UI primitives", () => {
  it("highlights the target vocabulary inside a sentence", () => {
    const { container } = render(<Highlighted text="We mitigated the outage quickly." highlights={["mitigated"]} />);
    const marks = container.querySelectorAll("mark");
    expect(marks).toHaveLength(1);
    expect(marks[0]).toHaveTextContent("mitigated");
    expect(container).toHaveTextContent("We mitigated the outage quickly.");
  });

  it("toggles the Vietnamese translation independently", async () => {
    wrap(
      <ExampleLine
        en="We need to mitigate the risks."
        vi="Chúng ta cần giảm thiểu rủi ro."
        highlights={["mitigate"]}
        context="Planning"
        defaultShowVi={false}
      />,
    );
    expect(screen.queryByText("Chúng ta cần giảm thiểu rủi ro.")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show Vietnamese translation" }));
    expect(screen.getByText("Chúng ta cần giảm thiểu rủi ro.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Hide Vietnamese translation" }));
    expect(screen.queryByText("Chúng ta cần giảm thiểu rủi ro.")).not.toBeInTheDocument();
  });

  it("shows content status and completeness", () => {
    render(
      <>
        <ContentStatusBadge status="INCOMPLETE" score={62} />
        <CompletenessBar score={62} />
      </>,
    );
    expect(screen.getByText("Incomplete")).toBeInTheDocument();
    expect(screen.getByLabelText("Content completeness 62%")).toBeInTheDocument();
  });
});
