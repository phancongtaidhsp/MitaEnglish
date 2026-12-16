import { FileInput, Plus } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PageContainer, PageHeader } from "@/components/common/page";
import { LibraryView } from "@/components/library/library-view";
import { requirePageUser } from "@/server/auth/current-user";
import { libraryFacets, listVocabulary } from "@/server/vocabulary/queries";
import { parseFilters } from "@/lib/vocabulary/filters";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vocabulary Library" };

export default async function LibraryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requirePageUser();
  const params = await searchParams;
  const filters = parseFilters(params);
  const [list, facets] = await Promise.all([listVocabulary(user, filters), libraryFacets(user)]);
  return (
    <PageContainer size="wide">
      <PageHeader
        title="Vocabulary Library"
        description={
          user.role === "ADMIN"
            ? "The shared library and your private entries, with learning status, content completeness and source."
            : "Shared library words and your own entries, with your learning status and content completeness."
        }
        actions={
          <>
            <Button asChild variant="outline">
              <Link href="/import">
                <FileInput /> Import
              </Link>
            </Button>
            <Button asChild>
              <Link href="/library/new">
                <Plus /> New entry
              </Link>
            </Button>
          </>
        }
      />
      <LibraryView list={JSON.parse(JSON.stringify(list))} facets={facets} view={params.view === "grid" ? "grid" : "list"} />
    </PageContainer>
  );
}
