import { PageContainer, PageHeader } from "@/components/common/page";
import { AccountView } from "@/components/account/account-view";
import { getAiConfig } from "@/server/ai/config";
import { canUseAi, requirePageUser } from "@/server/auth/current-user";
import { googleConfigured } from "@/server/auth/google";
import { listUserSessions } from "@/server/auth/session";
import { prisma } from "@/server/db";
import { emailEnabled } from "@/server/email/config";

export const dynamic = "force-dynamic";
export const metadata = { title: "Account" };

export default async function AccountPage() {
  const user = await requirePageUser();
  const [row, sessions, ai] = await Promise.all([
    prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { createdAt: true, oauthAccounts: { where: { provider: "google" }, select: { id: true } } },
    }),
    listUserSessions(user.id, user.sessionId),
    getAiConfig(user),
  ]);
  return (
    <PageContainer size="narrow">
      <PageHeader title="Account" description="Your name, sign-in methods, open sessions and AI access." />
      <AccountView
        account={{
          name: user.name,
          email: user.email,
          image: user.image,
          role: user.role,
          hasPassword: user.hasPassword,
          emailVerified: user.emailVerified,
          emailEnabled: emailEnabled(),
          googleLinked: row.oauthAccounts.length > 0,
          googleEnabled: googleConfigured(),
          createdAt: row.createdAt.toISOString(),
          aiAllowed: canUseAi(user),
          aiEnabled: ai.enabled,
          aiReason: ai.reason,
        }}
        sessions={sessions.map((s) => ({ ...s, createdAt: s.createdAt.toISOString(), lastSeenAt: s.lastSeenAt.toISOString() }))}
      />
    </PageContainer>
  );
}
