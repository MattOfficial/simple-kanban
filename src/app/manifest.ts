import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Simple Kanban — Creator Workflow",
    short_name: "SimpleKanban",
    description: "YouTube & Instagram Kanban, 1-tap copy fields, Calendar & AI MCP.",
    start_url: "/",
    display: "standalone",
    background_color: "#0b0d12",
    theme_color: "#4f46e5",
    icons: [
      {
        src: "/icon.svg",
        sizes: "any",
        type: "image/svg+xml",
      },
    ],
  };
}
