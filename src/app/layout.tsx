import type { Metadata, Viewport } from "next";
import { Fraunces, Inter, Noto_Sans } from "next/font/google";
import { Providers } from "@/components/providers";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin", "latin-ext", "vietnamese"], display: "swap" });
const fraunces = Fraunces({ variable: "--font-fraunces", subsets: ["latin", "latin-ext", "vietnamese"], display: "swap" });
// Noto Sans covers IPA symbols (latin-ext includes IPA extensions and modifier letters).
const noto = Noto_Sans({ variable: "--font-noto", subsets: ["latin", "latin-ext", "vietnamese"], display: "swap" });

export const metadata: Metadata = {
  title: { default: "VocabFlow", template: "%s · VocabFlow" },
  description: "Personal English vocabulary learning with spaced repetition, active recall and AI tutoring.",
  applicationName: "VocabFlow",
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f4" },
    { media: "(prefers-color-scheme: dark)", color: "#1c1a18" },
  ],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${inter.variable} ${fraunces.variable} ${noto.variable}`} suppressHydrationWarning>
      <body className="min-h-dvh">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
