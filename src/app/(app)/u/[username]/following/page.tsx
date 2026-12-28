/** The learners this profile follows (public profiles only). */
import type { Metadata } from "next";
import { ConnectionsPage } from "../connections";

export const metadata: Metadata = { title: "Following" };

export default async function Page({ params, searchParams }: PageProps<"/u/[username]/following">) {
  const [{ username }, { page }] = await Promise.all([params, searchParams]);
  return <ConnectionsPage username={username} kind="following" pageParam={page} />;
}
