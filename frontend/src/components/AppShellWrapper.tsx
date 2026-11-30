"use client";

import { usePathname } from "next/navigation";
import Header from "@/components/Header";

export default function AppShellWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isReceptionRoute = pathname?.startsWith("/reception");

  if (isReceptionRoute) {
    return <>{children}</>;
  }

  return (
    <>
      <Header />
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6 lg:p-8">
        {children}
      </main>
      <footer className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md border-t border-slate-200/80 dark:border-slate-800/80 py-4 text-center text-xs text-slate-500 dark:text-slate-400 transition-colors">
        GlimsTech AI Multi-Tenant Core SaaS • Forced PostgreSQL Row-Level Security • Real-time SSE Synchronization
      </footer>
    </>
  );
}
