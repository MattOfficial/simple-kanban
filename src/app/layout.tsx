import type { Metadata, Viewport } from "next";
import { ToastProvider } from "@/components/ui/toast";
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

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <ToastProvider>{children}</ToastProvider>
      </body>
    </html>
  );
}
