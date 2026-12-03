import type { Metadata, Viewport } from "next";
import { ToastProvider } from "@/components/ui/toast";
import { THEME_STORAGE_KEY, VALID_THEME_IDS } from "@/lib/themes";
import "./globals.css";

export const metadata: Metadata = {
  title: "Simple Kanban — Creator Workflow & AI Board",
  description:
    "Mobile-friendly YouTube & Instagram Kanban board with 1-click copy fields, calendar scheduling, and MCP AI agent integration.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Simple Kanban",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem(${JSON.stringify(THEME_STORAGE_KEY)});var valid=${JSON.stringify([...VALID_THEME_IDS])};if(t&&valid.indexOf(t)!==-1){document.documentElement.dataset.theme=t;}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
