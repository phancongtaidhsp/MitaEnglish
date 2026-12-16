"use client";

/**
 * Last-resort boundary for errors in the root layout. It renders its own document, so it cannot rely
 * on the app's stylesheet or theme: minimal inline styles that follow the OS colour scheme.
 */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body
        style={{
          fontFamily: "system-ui, sans-serif",
          colorScheme: "light dark",
          display: "grid",
          placeItems: "center",
          minHeight: "100dvh",
          margin: 0,
        }}
      >
        <main role="alert" style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <title>VocabFlow — error</title>
          <h1 style={{ fontSize: 20 }}>VocabFlow could not start this page</h1>
          <p style={{ opacity: 0.75 }}>Your learning data is safe in the local database. Try again, or check the server log.</p>
          <button type="button" onClick={() => retry()} style={{ marginTop: 12, padding: "8px 16px", borderRadius: 8, cursor: "pointer" }}>
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
