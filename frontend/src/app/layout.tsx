import type { Metadata } from "next";
import "./globals.css";
import AppShellWrapper from "@/components/AppShellWrapper";

export const metadata: Metadata = {
  title: "GlimsTech AI — Clinic OPD & Operations Portal",
  description: "Next.js 14+ Multi-Tenant Real-Time Clinic Operations Dashboards",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              try {
                const savedTheme = localStorage.getItem('theme');
                const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
                if (savedTheme === 'dark' || (!savedTheme && prefersDark)) {
                  document.documentElement.classList.add('dark');
                } else {
                  document.documentElement.classList.remove('dark');
                }
              } catch (e) {}
            `,
          }}
        />
      </head>
      <body className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col transition-colors duration-200">
        <AppShellWrapper>{children}</AppShellWrapper>
      </body>
    </html>
  );
}
