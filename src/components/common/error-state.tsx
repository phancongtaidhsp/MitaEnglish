"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";

/** Shared body for route error boundaries: reassures that data is safe and offers a retry. */
export function ErrorState({ error, retry, homeLink = false }: { error: unknown; retry: () => void; homeLink?: boolean }) {
  const digest = error instanceof Error && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div role="alert" className="bg-card mt-10 flex flex-col items-center rounded-2xl border px-6 py-12 text-center">
      <div className="bg-destructive/10 mb-4 flex size-12 items-center justify-center rounded-full">
        <TriangleAlert className="text-destructive size-6" />
      </div>
      <h1 className="text-lg font-semibold">This page could not be loaded</h1>
      <p className="text-muted-foreground mt-1 max-w-md text-sm">
        Your learning data is safe. Try again; if the problem continues, check the server log.
      </p>
      {digest && <p className="text-muted-foreground mt-2 font-mono text-xs">Ref: {digest}</p>}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button onClick={() => retry()}>
          <RotateCcw /> Try again
        </Button>
        {homeLink && (
          <Button variant="outline" asChild>
            <Link href="/">Back to dashboard</Link>
          </Button>
        )}
      </div>
    </div>
  );
}
