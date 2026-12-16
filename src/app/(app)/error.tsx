"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageContainer } from "@/components/common/page";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <PageContainer size="narrow">
      <div role="alert" className="bg-card mt-10 flex flex-col items-center rounded-2xl border px-6 py-12 text-center">
        <div className="bg-destructive/10 mb-4 flex size-12 items-center justify-center rounded-full">
          <TriangleAlert className="text-destructive size-6" />
        </div>
        <h1 className="text-lg font-semibold">This page could not be loaded</h1>
        <p className="text-muted-foreground mt-1 max-w-md text-sm">
          Your learning data is safe. Try again; if the problem continues, check the server log.
        </p>
        {error.digest && <p className="text-muted-foreground mt-2 font-mono text-xs">Ref: {error.digest}</p>}
        <Button className="mt-6" onClick={reset}>
          <RotateCcw /> Try again
        </Button>
      </div>
    </PageContainer>
  );
}
