/** 404 inside the signed-in frame (unknown skill, Studio for non-reviewers): keeps the navigation. */
import type { Metadata } from "next";
import { NotFoundScreen } from "@/components/not-found-screen";

export const metadata: Metadata = { title: "Page not found" };

export default function AppNotFound() {
  return <NotFoundScreen />;
}
