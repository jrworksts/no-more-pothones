import type { MetadataRoute } from "next";

export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: "https://nomorepotholescc.com/", changeFrequency: "daily", priority: 1 }];
}
