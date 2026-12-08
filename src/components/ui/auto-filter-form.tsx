"use client";

import { useEffect, useRef, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

/**
 * Szűrő-űrlap „Szűrés” gomb nélkül: lenyíló, jelölőnégyzet vagy dátum változásakor azonnal,
 * szöveges keresésnél gépelés után rövid szünettel frissíti a listát (az URL-paramétereken át,
 * oldal-újratöltés nélkül — a fókusz a keresőmezőben marad). Az üres mezők kimaradnak az URL-ből.
 */
export function AutoFilterForm({ action, className, children }: { action?: string; className?: string; children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const formRef = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isPending, startTransition] = useTransition();

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  function apply() {
    const form = formRef.current;
    if (!form) return;
    // Ugyanaz a mezőnév többször (pl. több bejelölt kategória) → vesszővel összefűzve: cat=rent,utility
    const values = new Map<string, string[]>();
    for (const [k, v] of new FormData(form)) {
      const s = String(v).trim();
      if (s) values.set(k, [...(values.get(k) ?? []), s]);
    }
    const params = new URLSearchParams();
    for (const [k, list] of values) params.set(k, list.join(","));
    const qs = params.toString();
    startTransition(() => router.replace(`${action ?? pathname}${qs ? `?${qs}` : ""}`, { scroll: false }));
  }

  function schedule(delay: number) {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(apply, delay);
  }

  return (
    <form
      ref={formRef}
      className={`${className ?? ""} ${isPending ? "opacity-70" : ""}`}
      aria-busy={isPending}
      onSubmit={(e) => {
        e.preventDefault();
        schedule(0);
      }}
      onChange={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        // Szövegmezőnél az onInput intézi (késleltetve); minden más azonnal
        if (t.tagName === "INPUT" && ["text", "search", ""].includes(t.type)) return;
        schedule(0);
      }}
      onInput={(e) => {
        const t = e.target as unknown as HTMLInputElement;
        if (t.tagName === "INPUT" && ["text", "search", ""].includes(t.type)) schedule(400);
      }}
    >
      {children}
    </form>
  );
}
