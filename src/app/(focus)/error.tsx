"use client";

import { ErrorState } from "@/components/common/error-state";

/** Session/review errors: progress is stored per item on the server, so retrying resumes where it stopped. */
export default function FocusError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto max-w-xl px-4">
      <ErrorState error={error} retry={retry} homeLink />
    </div>
  );
}
