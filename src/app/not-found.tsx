/** Root 404: unmatched URLs and `notFound()` outside the signed-in app frame. */
import type { Metadata } from "next";
import { NotFoundScreen } from "@/components/not-found-screen";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return <NotFoundScreen fullPage />;
}
