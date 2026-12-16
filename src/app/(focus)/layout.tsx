import { PreferencesProvider } from "@/components/preferences";
import { requirePageUser } from "@/server/auth/current-user";
import { getClientPreferences } from "@/server/preferences";

export const dynamic = "force-dynamic";

/** Distraction-free layout for learning sessions and reviews (no navigation chrome). Pages check the user themselves. */
export default async function FocusLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const prefs = await getClientPreferences(user);
  return (
    <PreferencesProvider value={prefs}>
      <div className="bg-background min-h-dvh">{children}</div>
    </PreferencesProvider>
  );
}
