import { PreferencesProvider } from "@/components/preferences";
import { getClientPreferences } from "@/server/preferences";

export const dynamic = "force-dynamic";

/** Distraction-free layout for learning sessions and reviews (no navigation chrome). */
export default async function FocusLayout({ children }: { children: React.ReactNode }) {
  const prefs = await getClientPreferences();
  return (
    <PreferencesProvider value={prefs}>
      <div className="bg-background min-h-dvh">{children}</div>
    </PreferencesProvider>
  );
}
