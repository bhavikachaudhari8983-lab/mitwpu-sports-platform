import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/portal-page";

/** Search engines may read the public portal; never staff, portal, account, API or verification areas. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: ["/", "/tournaments", "/matches", "/events", "/api/public/tournaments/*/og"], disallow: ["/admin", "/api", "/portal", "/manager", "/score", "/desk", "/scan", "/medical", "/coach", "/status", "/registrations", "/register", "/staff", "/verify", "/*?preview=1"] }],
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
