import type { Metadata } from "next";
import Link from "next/link";
import { site } from "@/config/site";
import { requireStaff } from "@/lib/admin/session";
import { createClient } from "@/server/supabase/server";
import { Notice, PageHeader, Panel, PermissionDenied, button, pageClass } from "../../_components/ui";

export const metadata: Metadata = { title: "Audience insights" };

type InsightsPageProps = {
  searchParams: Promise<{ days?: string }>;
};

type AudienceSummary = {
  unique_devices: number;
  returning_devices: number;
  article_opens: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  mobile_devices: number;
  tablet_devices: number;
  desktop_devices: number;
};

type CategoryInsight = {
  category_slug: string;
  category_name: string;
  opens: number;
  unique_devices: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  total_affinity: number;
};

type ArticleEngagement = {
  article_id: string;
  title: string;
  slug: string;
  category_slug: string | null;
  opens: number;
  unique_devices: number;
  completed_reads: number;
  avg_engaged_seconds: number;
  avg_scroll_pct: number;
};

type TopSearch = {
  search_query: string;
  searches: number;
  unique_devices: number;
};

const PERIODS = [7, 30, 90] as const;

function formatDuration(seconds: number): string {
  const secs = Math.max(0, Math.round(seconds));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  return rem === 0 ? `${mins}m` : `${mins}m ${rem}s`;
}

export default async function InsightsPage({ searchParams }: InsightsPageProps) {
  const { can } = await requireStaff();
  if (!can.editor && !can.ads) {
    return (
      <div className={pageClass}>
        <PermissionDenied need="Only editors, ad managers, and admins can view audience insights." />
      </div>
    );
  }

  const { days: rawDays } = await searchParams;
  const parsedDays = Number.parseInt(rawDays ?? "30", 10);
  const days = (PERIODS.includes(parsedDays as (typeof PERIODS)[number]) ? parsedDays : 30) as (typeof PERIODS)[number];

  const supabase = await createClient();
  const [summaryRes, categoryRes, articleRes, searchRes] = await Promise.all([
    supabase.rpc("get_audience_summary", { p_days: days }),
    supabase.rpc("get_category_insights", { p_days: days }),
    supabase.rpc("get_article_engagement", { p_days: days, p_limit: 12 }),
    supabase.rpc("get_top_reader_searches", { p_days: days, p_limit: 10 }),
  ]);

  const migrationMissing = Boolean(summaryRes.error && categoryRes.error);
  const summaryRow = (Array.isArray(summaryRes.data) ? summaryRes.data[0] : summaryRes.data) as
    | AudienceSummary
    | undefined;
  const categories = (categoryRes.data ?? []) as CategoryInsight[];
  const articles = (articleRes.data ?? []) as ArticleEngagement[];
  const searches = (searchRes.data ?? []) as TopSearch[];

  const uniqueDevices = Number(summaryRow?.unique_devices ?? 0);
  const returningDevices = Number(summaryRow?.returning_devices ?? 0);
  const articleOpens = Number(summaryRow?.article_opens ?? 0);
  const completedReads = Number(summaryRow?.completed_reads ?? 0);
  const avgEngaged = Number(summaryRow?.avg_engaged_seconds ?? 0);
  const returnRate = uniqueDevices > 0 ? Math.round((returningDevices / uniqueDevices) * 100) : 0;
  const completionRate = articleOpens > 0 ? Math.round((completedReads / articleOpens) * 100) : 0;

  const maxCategoryScore = Math.max(1, ...categories.map((c) => Number(c.total_affinity ?? 0)));
  const deviceBreakdown = [
    { label: "Mobile", count: Number(summaryRow?.mobile_devices ?? 0) },
    { label: "Desktop", count: Number(summaryRow?.desktop_devices ?? 0) },
    { label: "Tablet", count: Number(summaryRow?.tablet_devices ?? 0) },
  ];
  const deviceTotal = Math.max(1, deviceBreakdown.reduce((sum, item) => sum + item.count, 0));
  const publicBaseUrl = site.url.replace(/\/$/, "");

  const periodNav = (
    <nav aria-label="Time range" className="flex border border-cm-black bg-cm-white">
      {PERIODS.map((period) => {
        const active = period === days;
        return (
          <Link
            key={period}
            href={`/insights?days=${period}`}
            aria-current={active ? "page" : undefined}
            className={`inline-flex min-h-11 items-center px-4 text-sm font-bold ${
              active ? "bg-cm-lime text-cm-black" : "bg-cm-white text-cm-black hover:underline"
            }`}
          >
            {period}d
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className={pageClass}>
      <PageHeader
        title="Audience insights"
        note={`Anonymous per-device reading habits, section affinity, and searches over the last ${days} days`}
        actions={periodNav}
      />

      {migrationMissing ? (
        <Notice tone="error">
          Reader behavior tracking tables are not active in Supabase yet. Apply{" "}
          <code className="font-mono">supabase/migrations/20261207000000_reader_behavior_analytics.sql</code> to your
          Supabase project to activate Audience insights.
        </Notice>
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-px border border-cm-rule bg-cm-rule lg:grid-cols-4">
            <div className="bg-cm-white p-5">
              <p className="text-xs font-extrabold uppercase tracking-[0.1em] text-cm-meta">Active devices</p>
              <p className="mt-2 font-serif text-4xl font-semibold">{uniqueDevices}</p>
            </div>
            <div className="bg-cm-white p-5">
              <p className="text-xs font-extrabold uppercase tracking-[0.1em] text-cm-meta">Returning devices</p>
              <p className="mt-2 font-serif text-4xl font-semibold">{returningDevices}</p>
              <p className="mt-1 text-[13px] text-cm-meta">{returnRate}% return rate</p>
            </div>
            <div className="bg-cm-white p-5">
              <p className="text-xs font-extrabold uppercase tracking-[0.1em] text-cm-meta">Story opens</p>
              <p className="mt-2 font-serif text-4xl font-semibold">{articleOpens}</p>
              <p className="mt-1 text-[13px] text-cm-meta">{completionRate}% deep reads</p>
            </div>
            <div className="bg-cm-white p-5">
              <p className="text-xs font-extrabold uppercase tracking-[0.1em] text-cm-meta">Avg read time</p>
              <p className="mt-2 font-serif text-4xl font-semibold">{formatDuration(avgEngaged)}</p>
              <p className="mt-1 text-[13px] text-cm-meta">{completedReads} completed reads</p>
            </div>
          </div>

          <Panel
            id="section-affinity"
            title="What readers prefer by section"
            note="Ranked by combined reader affinity (story opens, active reading time, scroll completion, and section visits)"
          >
            {categories.length > 0 ? (
              <ul className="divide-y divide-cm-rule border-t border-cm-rule">
                {categories.map((cat) => {
                  const pct = Math.max(4, Math.round((Number(cat.total_affinity) / maxCategoryScore) * 100));
                  return (
                    <li key={cat.category_slug} className="grid gap-3 py-3.5 sm:grid-cols-[1fr_220px] sm:items-center">
                      <div>
                        <p className="font-serif text-xl font-semibold">{cat.category_name}</p>
                        <p className="mt-0.5 text-[13px] text-cm-meta">
                          {cat.opens} opens · {cat.unique_devices} devices · avg {formatDuration(Number(cat.avg_engaged_seconds))} ·{" "}
                          {cat.completed_reads} deep reads
                        </p>
                      </div>
                      <div>
                        <div className="h-3 w-full bg-cm-paper" aria-hidden="true">
                          <div className="h-full bg-cm-black" style={{ width: `${pct}%` }} />
                        </div>
                        <p className="mt-1 text-right text-xs font-bold text-cm-meta">
                          Affinity {Number(cat.total_affinity).toFixed(1)}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="border-t border-cm-rule pt-4 text-[15px] text-cm-meta">
                No section engagement recorded in this period yet.
              </p>
            )}
          </Panel>

          <Panel id="most-engaged" title="Most engaged stories" aside={`Top ${articles.length}`}>
            {articles.length > 0 ? (
              <ul className="divide-y divide-cm-rule border-t border-cm-rule">
                {articles.map((item) => (
                  <li key={item.article_id} className="grid gap-3 py-3.5 sm:grid-cols-[1fr_auto] sm:items-center">
                    <div className="min-w-0">
                      <h3 className="font-serif text-xl font-semibold">{item.title}</h3>
                      <p className="mt-0.5 text-[13px] text-cm-meta">
                        {item.opens} opens · {item.unique_devices} devices · avg {formatDuration(Number(item.avg_engaged_seconds))} ·{" "}
                        {Math.round(Number(item.avg_scroll_pct))}% avg scroll · {item.completed_reads} deep reads
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {item.category_slug && (
                        <a
                          href={`${publicBaseUrl}/${item.category_slug}/${item.slug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={button.outline}
                        >
                          View live
                        </a>
                      )}
                      <Link href={`/articles/${item.article_id}`} className={button.secondary}>
                        Edit
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="border-t border-cm-rule pt-4 text-[15px] text-cm-meta">
                No story reads recorded in this period yet.
              </p>
            )}
          </Panel>

          <div className="grid gap-6 lg:grid-cols-2">
            <Panel id="reader-searches" title="Reader searches" note="Topics readers actively searched for">
              {searches.length > 0 ? (
                <ul className="divide-y divide-cm-rule border-t border-cm-rule">
                  {searches.map((s) => (
                    <li key={s.search_query} className="flex items-center justify-between gap-4 py-3 text-[15px]">
                      <span className="font-bold">“{s.search_query}”</span>
                      <span className="text-[13px] text-cm-meta">
                        {s.searches} searches · {s.unique_devices} devices
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="border-t border-cm-rule pt-4 text-[15px] text-cm-meta">No search queries recorded yet.</p>
              )}
            </Panel>

            <Panel id="device-mix" title="Device mix" note="Active devices by form factor">
              <ul className="divide-y divide-cm-rule border-t border-cm-rule">
                {deviceBreakdown.map((item) => {
                  const pct = uniqueDevices > 0 ? Math.round((item.count / deviceTotal) * 100) : 0;
                  return (
                    <li key={item.label} className="py-3">
                      <div className="flex items-center justify-between text-sm font-bold">
                        <span>{item.label}</span>
                        <span className="text-cm-meta">
                          {item.count} ({pct}%)
                        </span>
                      </div>
                      <div className="mt-2 h-2.5 w-full bg-cm-paper" aria-hidden="true">
                        <div className="h-full bg-cm-black" style={{ width: `${pct}%` }} />
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}
