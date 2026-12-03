/**
 * Product knowledge service.
 * Reads the website's own product data (src/data/products.ts, categories.ts,
 * config/site.ts) at build time — the website is the single source of truth.
 * Adding a product to the website and redeploying this API is all it takes.
 */
import { products } from "../../../src/data/products.ts";
import { categories } from "../../../src/data/categories.ts";
import { site } from "../../../src/config/site.ts";

const NOT_LISTED = "Not listed on the website";

export interface ProductFact {
  slug: string;
  name: string;
  categories: string[];
  summary: string;
  description: string;
  highlights: string[];
  colours: string[];
  customisable: boolean;
  customisationOptions: string[];
  price: string;
  material: string;
  dimensions: string;
  availability: string;
  imageCount: number;
  pageUrl: string;
  isNew: boolean;
}

const catName = (id: string) => categories.find((c) => c.id === id)?.name ?? id;
const siteUrl = site.url.replace(/\/$/, "");

/** Optional fields: picked up automatically if they are ever added to products.ts. */
const extra = (p: object, key: string): string => {
  const v = (p as Record<string, unknown>)[key];
  return typeof v === "string" && v.trim() ? v.trim() : "";
};

export const productFacts: ProductFact[] = products.map((p) => ({
  slug: p.slug,
  name: p.name,
  categories: p.categories.map(catName),
  summary: p.shortDescription,
  description: p.description,
  highlights: p.highlights,
  colours: p.colors,
  customisable: p.customizable,
  customisationOptions: p.customizationOptions,
  price: p.price ? `${p.price} (listed price)` : "Not listed — price on request",
  material: extra(p, "material") || NOT_LISTED,
  dimensions: extra(p, "dimensions") || extra(p, "size") || NOT_LISTED,
  availability: extra(p, "availability") || NOT_LISTED,
  imageCount: p.images.length,
  pageUrl: `${siteUrl}/products/${p.slug}/`,
  isNew: !!p.isNew,
}));

export const productSlugs = new Set(productFacts.map((p) => p.slug));

/** Compact text block given to the AI with every conversation. */
export function productCatalogueText(): string {
  const lines = productFacts.map((p) =>
    [
      `### ${p.name} (slug: ${p.slug})`,
      `Categories: ${p.categories.join(", ")}`,
      `Summary: ${p.summary}`,
      `Description: ${p.description}`,
      `Highlights: ${p.highlights.join("; ")}`,
      `Colours: ${p.colours.length ? p.colours.join(", ") : "Not listed — ask us"}`,
      `Customisable: ${p.customisable ? "Yes — " + (p.customisationOptions.join("; ") || "details on request") : "Ready design (colour changes / bulk on request)"}`,
      `Price: ${p.price}`,
      `Material: ${p.material}`,
      `Dimensions: ${p.dimensions}`,
      `Availability: ${p.availability}`,
      `Page: ${p.pageUrl}`,
    ].join("\n"),
  );
  return lines.join("\n\n");
}

export const businessFacts = {
  name: site.name,
  tagline: site.tagline,
  description: site.description,
  phone: site.contact.phone,
  whatsapp: site.contact.whatsapp ? `+${site.contact.whatsapp}` : "",
  email: site.contact.email,
  location: site.contact.location,
  hours: site.contact.hours,
  websiteUrl: `${siteUrl}/`,
  catalogueUrl: `${siteUrl}/catalogue/`,
  categories: categories.map((c) => `${c.name} — ${c.description}`),
};
