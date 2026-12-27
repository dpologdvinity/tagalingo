"use client";
/** Error boundary inside the signed-in frame: navigation and the stat strip stay usable. */
import { useEffect } from "react";
import { ErrorScreen } from "@/components/error-screen";

export default function AppError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return <ErrorScreen digest={error.digest} onRetry={retry} />;
}
