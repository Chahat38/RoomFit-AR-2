import { useState } from 'react';
import { Box } from 'lucide-react';
import { formatDimensionsMeters, formatPrice, type Product } from '../data/products';

interface ProductCardProps {
  product: Product;
  onSelect: (product: Product) => void;
}

export function ProductCard({ product, onSelect }: ProductCardProps) {
  const [imgError, setImgError] = useState(false);

  return (
    <button
      type="button"
      onClick={() => onSelect(product)}
      className="group text-left w-full bg-white rounded-2xl border border-stone-200/80 overflow-hidden shadow-[0_1px_2px_rgba(24,24,27,0.04)] hover:shadow-[0_10px_24px_rgba(24,24,27,0.08)] hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-900 flex flex-col"
    >
      <div className="relative aspect-[4/3] w-full bg-[#F1EFEA] overflow-hidden">
        {!imgError ? (
          <img
            src={product.thumbnail}
            alt={product.name}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-300 ease-out"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-stone-100 to-stone-200 text-stone-500 p-4">
            <Box className="w-7 h-7 stroke-[1.5]" />
            <span className="text-xs font-medium text-center">{product.name}</span>
          </div>
        )}
      </div>

      <div className="p-4 sm:p-5 flex-1 flex flex-col justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-stone-500 mb-1.5">
            <span>{product.category}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatDimensionsMeters(product.dimensions)}</span>
          </div>
          <h3 className="text-base font-semibold text-stone-900 leading-snug group-hover:text-emerald-950 transition-colors">
            {product.name}
          </h3>
        </div>

        <div className="flex items-center justify-between pt-2 border-t border-stone-100">
          <span className="text-[15px] font-semibold text-stone-900 font-mono tabular-nums">
            {formatPrice(product.price)}
          </span>
          <span className="text-xs font-medium text-emerald-900 whitespace-nowrap shrink-0">
            Preview in 3D &amp; AR →
          </span>
        </div>
      </div>
    </button>
  );
}
