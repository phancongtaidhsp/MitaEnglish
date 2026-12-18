import Link from "next/link";
import { Logo } from "@/components/app/logo";

export const dynamic = "force-dynamic";

/** Sign-in and sign-up: a centred card, no app navigation. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-background flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <Link href="/login" aria-label="VocabFlow" className="mb-6">
        <Logo />
      </Link>
      <main className="bg-card w-full max-w-sm rounded-2xl border p-6 shadow-[0_1px_2px_rgb(0_0_0/0.03)] sm:p-7">{children}</main>
      <p className="text-muted-foreground mt-6 max-w-sm text-center text-[12.5px]">
        English vocabulary with spaced repetition, active recall and contextual practice.{" "}
        <Link href="/privacy" className="hover:text-foreground underline underline-offset-2">
          Privacy
        </Link>
      </p>
    </div>
  );
}
