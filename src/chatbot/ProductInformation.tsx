import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { products } from "../data/products";
import { categoryById } from "../data/categories";
import { site } from "../config/site";
import { ProductImage } from "../components/ProductImage";

/** Small product cards for products the assistant mentions (from the website's own data). */
export function ProductInformation({ slugs }: { slugs: string[] }) {
  const items = slugs.map((s) => products.find((p) => p.slug === s)).filter((p): p is NonNullable<typeof p> => !!p);
  if (!items.length) return null;
  return (
    <ul className="flex w-full max-w-[88%] flex-col gap-2" aria-label="Products mentioned">
      {items.map((p) => (
        <li key={p.slug}>
          <Link to={`/products/${p.slug}`} className="group flex items-center gap-3 rounded-2xl bg-white p-2 pr-3 ring-1 ring-line transition hover:ring-accent/40">
            <ProductImage src={p.images[0]} alt={p.name} className="h-14 w-14 shrink-0 rounded-xl" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-ink group-hover:text-accent">{p.name}</span>
              <span className="block truncate text-xs text-muted">{categoryById(p.categories[0])?.name}</span>
              <span className="block text-xs font-semibold text-gold-600">{p.price || site.priceOnRequest}</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted" aria-hidden="true" />
          </Link>
        </li>
      ))}
    </ul>
  );
}
