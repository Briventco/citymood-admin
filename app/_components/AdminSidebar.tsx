"use client";

import { BarChart3, FileText, Image as ImageIcon, LayoutPanelTop, Menu, Plus, ScrollText, Settings, Tag, User, X, Megaphone } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { Logo } from "@/app/components/shell/Logo";
import type { Permissions } from "@/lib/admin/repo";
import { initials } from "@/lib/admin/text";
import type { StaffRole } from "@/lib/admin/types";
import { site } from "@/config/site";
import { signOut } from "../auth-actions";
import { Avatar } from "./ui";

// ADMIN_SPEC §4 AdminSidebar: black, logo at 72px with "NEWSROOM" in lime, a lime
// "New article" button, nav with the active item marked by a 4px lime left border
// on #1A1A18, and the signed-in user at the bottom. Below 1024px it collapses to a
// top bar with a menu button. Items a role can't use are left out (the pages
// still check the role themselves).

const NAV = [
  { href: "/articles", label: "Articles", icon: FileText, show: () => true },
  { href: "/front-page", label: "Front page", icon: LayoutPanelTop, show: (c: Permissions) => c.editor, also: (c: Permissions) => (c.ads ? [] : ["/ads"]) },
  { href: "/media", label: "Media library", icon: ImageIcon, show: () => true },
  { href: "/taxonomy", label: "Categories and tags", icon: Tag, show: (c: Permissions) => c.editor },
  { href: "/ads", label: "Ad campaigns", icon: Megaphone, show: (c: Permissions) => c.ads },
  { href: "/insights", label: "Audience insights", icon: BarChart3, show: (c: Permissions) => c.editor || c.ads },
  { href: "/staff", label: "Staff", icon: User, show: (c: Permissions) => c.admin },
  { href: "/audit", label: "Audit log", icon: ScrollText, show: (c: Permissions) => c.admin },
  { href: "/settings", label: "Settings", icon: Settings, show: (c: Permissions) => c.admin },
];

const ROLE_LABEL: Record<StaffRole, string> = { reporter: "Reporter", editor: "Editor", admin: "Admin" };

type Props = { name: string; can: Permissions };

export function AdminSidebar({ name, can }: Props) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [lastPath, setLastPath] = useState(pathname);
  // Close the mobile menu after navigating.
  if (pathname !== lastPath) {
    setLastPath(pathname);
    setOpen(false);
  }
  // The editor has its own full-screen header below 768px (quick publish).
  const inEditor = /^\/articles\/[^/]+$/.test(pathname);

  return (
    // The outer column runs the full page height; the inner panel stays in view.
    <div className={`cm-on-dark bg-cm-black text-cm-white lg:w-[232px] lg:shrink-0 ${inEditor ? "max-md:hidden" : ""}`}>
      <div className="lg:sticky lg:top-0 lg:flex lg:h-screen lg:flex-col lg:overflow-y-auto lg:pt-3 lg:pb-5">
        <div className="flex items-center gap-1 px-4 py-1 lg:py-0">
          <Link href="/articles" className="flex items-center gap-1" aria-label="CityMood Newsroom: articles">
            <Logo height={72} eager alt="" className="h-16 lg:h-[72px]" />
            <span aria-hidden="true" className="text-xs font-extrabold uppercase tracking-[0.16em] text-cm-lime">
              Newsroom
            </span>
          </Link>
          <button
            type="button"
            aria-expanded={open}
            aria-controls="admin-menu"
            onClick={() => setOpen(!open)}
            className="ml-auto inline-flex min-h-11 items-center gap-2 px-2 text-[15px] font-bold lg:hidden"
          >
            {open ? <X aria-hidden="true" className="size-5" /> : <Menu aria-hidden="true" className="size-5" />}
            {open ? "Close" : "Menu"}
          </button>
        </div>

        <div id="admin-menu" className={`${open ? "flex" : "hidden"} flex-col pb-5 lg:flex lg:flex-1 lg:pb-0`}>
          <Link
            href="/articles/new"
            className="mx-4 mt-4 mb-3 flex h-11 items-center justify-center gap-2 bg-cm-lime text-[15px] font-extrabold text-cm-black hover:outline hover:outline-2 hover:outline-cm-white"
          >
            <Plus aria-hidden="true" className="size-4" strokeWidth={2.6} />
            New article
          </Link>
          <nav aria-label="Newsroom">
            <ul className="text-[15px] font-bold">
              {NAV.filter((item) => item.show(can)).map(({ href, label, icon: Icon, also }) => {
                const active = [href, ...(also ? also(can) : [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
                return (
                  <li key={href}>
                    <Link
                      href={href}
                      aria-current={active ? "page" : undefined}
                      className={`flex h-11 items-center gap-3 text-cm-white hover:underline ${
                        active ? "border-l-4 border-cm-lime bg-cm-nav-active pl-5" : "pl-6"
                      }`}
                    >
                      <Icon aria-hidden="true" className={`size-[18px] ${active ? "text-cm-lime" : ""}`} strokeWidth={1.8} />
                      {label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          <div className="mt-6 border-t border-cm-rule-dark px-6 pt-5 lg:mt-auto">
            <div className="flex items-center gap-2.5">
              <Avatar initials={initials(name)} tone="lime" />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold">{name}</p>
                <p className="text-[13px] text-cm-meta-dark">{ROLE_LABEL[can.role]}</p>
              </div>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 text-sm">
              <a href={site.url} className="inline-flex min-h-11 items-center font-bold text-cm-white underline">
                View live site
              </a>
              <form action={signOut}>
                <button type="submit" className="inline-flex min-h-11 items-center font-bold text-cm-white underline">
                  Sign out
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
