import { ArrowRight, Check, ChevronRight, RotateCcw } from "lucide-react";
import Link from "next/link";
import { PageContainer, PageHeader, Section } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { requirePageUser } from "@/server/auth/current-user";
import { getGrammarOverview, type GrammarLessonSummary } from "@/server/grammar/service";
import { formatDayKey } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata = { title: "Grammar" };

function status(l: GrammarLessonSummary): string {
  if (l.state === "NEW") return "Not started";
  if (l.state === "RETRY") return `Best ${l.bestPercent}% · try again`;
  if (l.state === "DUE") return `Best ${l.bestPercent}% · time to review`;
  return `Best ${l.bestPercent}% · review ${formatDayKey(l.reviewOn!)}`;
}

export default async function GrammarPage() {
  const user = await requirePageUser();
  const { groups, total, passed, next } = await getGrammarOverview(user.id);
  return (
    <PageContainer size="narrow">
      <PageHeader title="Grammar" description="Short lessons in Vietnamese with exercises, for IELTS 6.5–7.5." />
      <div className="space-y-4">
        <Section title="Your progress">
          <div className="text-[15px]">
            <span className="tabular text-3xl font-semibold">{passed}</span>
            <span className="text-muted-foreground"> / {total} lessons passed</span>
          </div>
          <Progress value={(passed / total) * 100} className="mt-3 h-2" />
          {next ? (
            <Button asChild size="lg" className="mt-4 h-auto min-h-11 max-w-full py-2 whitespace-normal">
              <Link href={`/grammar/${next.key}`}>
                {next.state === "NEW" ? "Next lesson" : next.state === "RETRY" ? "Try again" : "Review"}: {next.titleVi} <ArrowRight />
              </Link>
            </Button>
          ) : (
            <p className="text-muted-foreground mt-3 text-[13.5px]">
              You have passed every lesson. They come back here on their review day.
            </p>
          )}
        </Section>

        {groups.map((g) => (
          <Section key={g.key} title={g.title} description={g.titleVi}>
            <ul className="-mx-2">
              {g.lessons.map((l) => (
                <li key={l.key}>
                  <Link
                    href={`/grammar/${l.key}`}
                    className="hover:bg-muted/70 flex items-center gap-3 rounded-xl px-2 py-2.5 transition-colors"
                  >
                    <span className="flex size-5 shrink-0 items-center justify-center">
                      {l.state === "LEARNED" ? (
                        <Check className="text-success size-4" aria-hidden />
                      ) : l.state === "NEW" ? (
                        <span className="border-border size-3.5 rounded-full border-2" aria-hidden />
                      ) : (
                        <RotateCcw className="text-warning size-4" aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[14.5px] font-medium">{l.titleVi}</span>
                      <span className="text-muted-foreground block text-[12.5px]">
                        {l.title} · {status(l)}
                      </span>
                    </span>
                    <Badge variant="outline">{l.cefr}</Badge>
                    <ChevronRight className="text-muted-foreground size-4 shrink-0" />
                  </Link>
                </li>
              ))}
            </ul>
          </Section>
        ))}
      </div>
    </PageContainer>
  );
}
