"use client";
/** Root error boundary: a render error anywhere below the root layout (outside the app frame). */
import { useEffect } from "react";
import { ErrorScreen } from "@/components/error-screen";

export default function RootError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorScreen digest={error.digest} onRetry={retry} fullPage />;
}
