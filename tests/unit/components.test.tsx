// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { LoginForm } from "@/components/auth/login-form";
import { RegisterForm } from "@/components/auth/register-form";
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

describe("register form", () => {
  it("hides the admin setup code field on normal sign-up and shows it only when asked to", () => {
    const normal = within(render(<RegisterForm googleEnabled={false} showSetupCode={false} next="/" />).container);
    expect(normal.queryByLabelText(/Setup code/)).toBeNull();
    expect(normal.getByLabelText("Email")).toBeInTheDocument();
    const setup = within(render(<RegisterForm googleEnabled={false} showSetupCode next="/" />).container);
    expect(setup.getByLabelText(/Setup code/)).toBeInTheDocument();
    cleanup();
  });
});

describe("login form", () => {
  it("renders the Google button only when Google sign-in is configured", () => {
    const { unmount } = render(<LoginForm googleEnabled={false} next="/stats" error={null} />);
    expect(screen.getByLabelText("Email")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /google/i })).not.toBeInTheDocument();
    expect(screen.getByText("Sign in with Google or ask an administrator to reset your password.")).toBeInTheDocument();
    unmount();

    render(<LoginForm googleEnabled next="/stats" error={null} />);
    const google = screen.getByRole("link", { name: /continue with google/i });
    expect(google).toHaveAttribute("href", "/api/auth/google?next=%2Fstats");
    expect(screen.getByRole("link", { name: /create an account/i })).toHaveAttribute("href", "/register?next=%2Fstats");
  });

  it("links to the reset page only when the server can send email, and confirms a reset", () => {
    const withEmail = within(render(<LoginForm googleEnabled={false} next="/" error={null} emailEnabled passwordReset />).container);
    expect(withEmail.getByRole("link", { name: "Forgot your password?" })).toHaveAttribute("href", "/forgot-password");
    expect(withEmail.getByRole("status")).toHaveTextContent("Your password was changed. Sign in with the new password.");
    const without = within(render(<LoginForm googleEnabled={false} next="/" error={null} />).container);
    expect(without.queryByRole("link", { name: "Forgot your password?" })).toBeNull();
    expect(without.getByText(/ask an administrator to reset your password/)).toBeInTheDocument();
    cleanup();
  });

  it("confirms a deleted account after /login?deleted=1", () => {
    render(<LoginForm googleEnabled={false} next="/" error={null} accountDeleted />);
    expect(screen.getByRole("status")).toHaveTextContent("Your account and all its data were deleted.");
  });

  it("shows a failed Google sign-in", () => {
    render(<LoginForm googleEnabled next="/" error="google" />);
    expect(screen.getByText("Google sign-in failed. Please try again.")).toBeInTheDocument();
  });
});
