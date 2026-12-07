import type { Metadata } from "next";
import { requireStaff } from "@/lib/admin/session";
import { hasMetaConfiguration } from "@/server/meta/config";
import { createClient } from "@/server/supabase/server";
import { Notice, PageHeader, Panel, PermissionDenied, button, pageClass } from "../../_components/ui";
import { SettingsForm } from "./SettingsForm";

export const metadata: Metadata = { title: "Site settings" };

type SettingsPageProps = {
  searchParams: Promise<{ meta?: string; count?: string }>;
};

type SocialConnection = {
  id: string;
  platform: string;
  account_name: string;
  status: string;
};

export default async function SettingsPage({ searchParams }: SettingsPageProps) {
  const { repo, can } = await requireStaff();
  if (!can.admin) {
    return (
      <div className={pageClass}>
        <PermissionDenied need="Only admins can change site settings." />
      </div>
    );
  }

  const [{ meta, count }, s, supabase] = await Promise.all([searchParams, repo.getSettings(), createClient()]);
  const connectionsRes = await supabase
    .from("social_connections")
    .select("id,platform,account_name,status")
    .order("created_at", { ascending: false });
  const connections = (connectionsRes.data ?? []) as SocialConnection[];
  const metaConfigured = hasMetaConfiguration();

  const settings = {
    newsroom_address: s.newsroom_address,
    newsroom_phone: s.newsroom_phone,
    newsroom_email: s.newsroom_email,
    corrections_email: s.corrections_email,
    facebook_url: s.facebook_url,
    instagram_url: s.instagram_url,
    tiktok_url: s.tiktok_url,
  };

  return (
    <div className={pageClass}>
      <PageHeader title="Site settings" note="Shown in the site footer and on the Contact page" />
      <div className="space-y-6">
        {meta === "connected" && (
          <Notice tone="success">
            Connected {count ? `${count} Meta social account${count === "1" ? "" : "s"}` : "Meta social publishing"}.
          </Notice>
        )}
        {meta === "failed" && (
          <Notice tone="error">Meta social connection did not complete. Check your Meta app settings and try again.</Notice>
        )}

        <SettingsForm initial={settings} />

        <Panel
          id="meta-social"
          title="Meta social publishing"
          note="Connect your Facebook Page and Instagram Business account to publish CityMood stories directly."
        >
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-cm-rule pt-4">
            <div className="text-[15px] text-cm-ink">
              {connections.length > 0 ? (
                <ul className="space-y-1">
                  {connections.map((c) => (
                    <li key={c.id}>
                      <span className="font-bold">{c.account_name}</span>{" "}
                      <span className="text-[13px] text-cm-meta">
                        ({c.platform.replace("meta_", "")} · {c.status})
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-cm-meta">
                  {metaConfigured
                    ? "No Facebook or Instagram accounts connected yet."
                    : "Configure META_APP_ID, META_APP_SECRET, META_REDIRECT_URI, META_TOKEN_ENCRYPTION_KEY, and META_WEBHOOK_VERIFY_TOKEN to enable Meta publishing."}
                </p>
              )}
            </div>
            <a href="/api/meta/connect" className={button.secondary}>
              {connections.length > 0 ? "Reconnect Meta" : "Connect Meta"}
            </a>
          </div>
        </Panel>
      </div>
    </div>
  );
}
