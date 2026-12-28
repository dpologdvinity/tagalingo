/**
 * Shared body of the followers and following pages: a heading, a back link, one page of people and
 * Previous / Next links (`?page=`). A private profile (seen by someone else) or an unknown username is a 404.
 */
import Link from "next/link";
import { notFound } from "next/navigation";
import { PersonList } from "@/components/person-row";
import { clampPage, listConnections, type ConnectionKind } from "@/server/social";
import { requireUser } from "@/server/session";

export async function ConnectionsPage({
  username,
  kind,
  pageParam,
}: {
  username: string;
  kind: ConnectionKind;
  pageParam: string | string[] | undefined;
}) {
  const viewer = await requireUser();
  const page = clampPage(Number.parseInt(String(pageParam ?? "0"), 10));
  const result = await listConnections(viewer.id, username, kind, page);
  if (!result) notFound();
  if ("limited" in result) {
    return (
      <p
        role="alert"
        className="rounded-3xl border-2 border-dashed border-line p-8 text-center font-bold text-gumamela-fg"
      >
        {result.limited}
      </p>
    );
  }
  const { owner, page: rows } = result;
  const base = `/u/${owner.username}/${kind}` as const;
  const title = kind === "followers" ? "Followers" : "Following";
  return (
    <div className="space-y-6">
      <header>
        <Link href={`/u/${owner.username}`} className="font-bold text-lagoon-fg hover:underline">
          ← {owner.name} (@{owner.username})
        </Link>
        <h1 className="mt-2 font-display text-4xl">{title}</h1>
      </header>
      {rows.rows.length === 0 ? (
        <p className="rounded-3xl border-2 border-dashed border-line p-8 text-center text-ink-soft">
          {page > 0
            ? "No more learners here."
            : kind === "followers"
              ? "No followers yet."
              : "Not following anyone yet."}
        </p>
      ) : (
        <PersonList label={title} people={rows.rows} />
      )}
      {(page > 0 || rows.hasMore) && (
        <nav aria-label="Pages" className="flex justify-between font-bold text-lagoon-fg">
          {page > 0 ? (
            <Link href={`${base}?page=${page - 1}`} className="hover:underline">
              Previous
            </Link>
          ) : (
            <span />
          )}
          {rows.hasMore && (
            <Link href={`${base}?page=${page + 1}`} className="hover:underline">
              Next
            </Link>
          )}
        </nav>
      )}
    </div>
  );
}
