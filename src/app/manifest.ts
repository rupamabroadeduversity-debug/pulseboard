import type { MetadataRoute } from "next";
import { BRAND } from "@/lib/brand";

/** Lets the dashboard be installed as an app on phone and desktop ("Install app" / "Add to Home Screen"). */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: BRAND.name,
    short_name: BRAND.name,
    description: BRAND.description,
    start_url: "/",
    display: "standalone",
    background_color: BRAND.colors.background,
    theme_color: BRAND.colors.background,
    icons: [
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}
