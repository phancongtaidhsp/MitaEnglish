"use client";

import { RotateCcw, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AuthError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center text-center">
      <TriangleAlert className="text-destructive mb-3 size-6" />
      <h1 className="font-semibold">This page could not be loaded</h1>
      <p className="text-muted-foreground mt-1 text-[13.5px]">Please try again in a moment.</p>
      <Button className="mt-4" onClick={() => retry()}>
        <RotateCcw /> Try again
      </Button>
    </div>
  );
}
