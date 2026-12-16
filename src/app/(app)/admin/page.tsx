import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/common/page";
import { SystemSettingsForm } from "@/components/admin/system-settings-form";
import { UsersTable } from "@/components/admin/users-table";
import { getAiConfig } from "@/server/ai/config";
import { spentUsd } from "@/server/ai/runtime";
import { ADMIN_PAGE_SIZE, listUsers } from "@/server/auth/admin";
import { getCurrentUser, requirePageAdmin } from "@/server/auth/current-user";
import { getSystemSettings } from "@/server/settings/system";

export const dynamic = "force-dynamic";
/** Non-admins get the 404 page; the title must not reveal the page either. */
export async function generateMetadata(): Promise<Metadata> {
  const user = await getCurrentUser();
  return { title: user?.role === "ADMIN" ? "Admin" : "Page not found" };
}

export default async function AdminPage() {
  const admin = await requirePageAdmin();
  const [users, system, ai, spent] = await Promise.all([listUsers({ page: 1 }), getSystemSettings(), getAiConfig(), spentUsd()]);
  return (
    <PageContainer size="wide">
      <PageHeader title="Admin" description="Manage users, AI access and the AI provider shared by everyone." />
      <div className="space-y-6">
        <section className="bg-card rounded-2xl border p-4 sm:p-5">
          <div className="mb-4">
            <h2 className="font-semibold">Users</h2>
            <p className="text-muted-foreground mt-0.5 text-[13px]">
              Grant AI access, disable accounts, change roles or reset a password. At least one active administrator must remain.
            </p>
          </div>
          <UsersTable initial={{ ...JSON.parse(JSON.stringify(users)), page: 1, pageSize: ADMIN_PAGE_SIZE }} currentUserId={admin.id} />
        </section>
        <SystemSettingsForm
          initial={system}
          status={{
            ready: ai.enabled,
            reason: ai.reason,
            provider: ai.provider,
            hasKey: ai.hasKey,
            envModel: process.env.OPENAI_MODEL ?? "",
            envBaseUrl: process.env.OPENAI_BASE_URL ?? "",
            effectiveModel: ai.model,
            effectiveBaseUrl: ai.baseUrl,
            dailyBudgetUsd: ai.dailyBudgetUsd,
            monthlyBudgetUsd: ai.monthlyBudgetUsd,
            spentToday: spent.today,
            spentMonth: spent.month,
          }}
        />
      </div>
    </PageContainer>
  );
}
