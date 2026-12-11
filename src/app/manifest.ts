import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Simple Kanban — Creator Workflow",
    short_name: "SimpleKanban",
    description: "YouTube & Instagram Kanban, 1-tap copy fields, Calendar & AI MCP.",
    start_url: "/",
    display: "standalone",
    background_color: "#1e2230",
    theme_color: "#5294ff",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
      {
        src: "/icon-192.png",
        sizes: "192x192",
        type: "image/png",
      },
      {
        src: "/icon-512.png",
        sizes: "512x512",
        type: "image/png",
      },
    ],
  };
}
