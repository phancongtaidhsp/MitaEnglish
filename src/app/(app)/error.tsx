"use client";

import { ErrorState } from "@/components/common/error-state";
import { PageContainer } from "@/components/common/page";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <PageContainer size="narrow">
      <ErrorState error={error} retry={retry} />
    </PageContainer>
  );
}
