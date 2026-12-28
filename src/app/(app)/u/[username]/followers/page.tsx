/** The learners who follow this profile (public profiles only). */
import type { Metadata } from "next";
import { ConnectionsPage } from "../connections";

export const metadata: Metadata = { title: "Followers" };

export default async function Page({ params, searchParams }: PageProps<"/u/[username]/followers">) {
  const [{ username }, { page }] = await Promise.all([params, searchParams]);
  return <ConnectionsPage username={username} kind="followers" pageParam={page} />;
}
