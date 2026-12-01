import { useEffect, useMemo, useState } from 'react';
import { Camera, QrCode, Search, X } from 'lucide-react';
import { LiveARCamera } from './components/LiveARCamera';
import { Onboarding } from './components/Onboarding';
import { ProductCard } from './components/ProductCard';
import { ProductViewer } from './components/ProductViewer';
import { QRFallback } from './components/QRFallback';
import {
  FURNITURE_CATEGORIES,
  PRODUCTS,
  type FurnitureCategory,
  type Product,
} from './data/products';
import {
  detectDeviceCapabilities,
  type DeviceCapabilities,
} from './utils/device';

const ONBOARDING_STORAGE_KEY = 'roomfit_ar_onboarding_seen_v1';

const DEFAULT_CAPABILITIES: DeviceCapabilities = {
  isIOS: false,
  isAndroid: false,
  isMobile: false,
  isDesktop: true,
  isSecureContext: true,
  hasWebXRSupport: false,
};

type ViewMode = 'live-ar' | 'catalog' | 'product';

export default function App() {
  const initialProductFromUrl = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const paramId = new URLSearchParams(window.location.search).get('product');
    return PRODUCTS.find((p) => p.id === paramId) ?? null;
  }, []);

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window === 'undefined') return 'live-ar';
    const viewParam = new URLSearchParams(window.location.search).get('view');
    if (viewParam === 'catalog') return 'catalog';
    return 'live-ar';
  });

  const [selectedProduct, setSelectedProduct] = useState<Product | null>(
    initialProductFromUrl
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<'All' | FurnitureCategory>('All');
  const [capabilities, setCapabilities] = useState<DeviceCapabilities>(DEFAULT_CAPABILITIES);
  const [isCatalogReady, setIsCatalogReady] = useState(false);

  const [showOnboarding, setShowOnboarding] = useState(false);
  const [showDesktopQRModal, setShowDesktopQRModal] = useState(false);

  useEffect(() => {
    let active = true;
    detectDeviceCapabilities().then((caps) => {
      if (active) setCapabilities(caps);
    });

    const timer = window.setTimeout(() => {
      if (active) setIsCatalogReady(true);
    }, 180);

    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const id = params.get('product');
      const view = params.get('view');
      const found = PRODUCTS.find((p) => p.id === id) ?? null;
      setSelectedProduct(found);
      if (view === 'catalog') {
        setViewMode('catalog');
      } else if (found && view === 'product') {
        setViewMode('product');
      } else {
        setViewMode('live-ar');
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  const dismissOnboarding = () => {
    setShowOnboarding(false);
    try {
      window.localStorage.setItem(ONBOARDING_STORAGE_KEY, '1');
    } catch {
      // Ignore storage write failures
    }
  };

  const openLiveAR = (product?: Product | null) => {
    if (product) setSelectedProduct(product);
    setViewMode('live-ar');
    const url = new URL(window.location.href);
    url.searchParams.delete('view');
    if (product) url.searchParams.set('product', product.id);
    window.history.pushState({}, '', url.toString());
  };

  const handleSelectProduct = (product: Product) => {
    setSelectedProduct(product);
    setViewMode('product');
    const url = new URL(window.location.href);
    url.searchParams.set('product', product.id);
    url.searchParams.set('view', 'product');
    window.history.pushState({ productId: product.id }, '', url.toString());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleBackToCatalog = () => {
    setSelectedProduct(null);
    setViewMode('catalog');
    const url = new URL(window.location.href);
    url.searchParams.delete('product');
    url.searchParams.set('view', 'catalog');
    window.history.pushState({}, '', url.toString());
    window.scrollTo({ top: 0, behavior: 'smooth' });

    // Show 3-step onboarding once when visiting catalog if not seen yet
    try {
      const seen = window.localStorage.getItem(ONBOARDING_STORAGE_KEY);
      if (!seen) setShowOnboarding(true);
    } catch {
      // Ignore storage errors
    }
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return PRODUCTS.filter((product) => {
      const matchesCategory =
        activeCategory === 'All' || product.category === activeCategory;
      const matchesQuery =
        !q ||
        product.name.toLowerCase().includes(q) ||
        product.category.toLowerCase().includes(q) ||
        product.material.toLowerCase().includes(q) ||
        product.description.toLowerCase().includes(q);
      return matchesCategory && matchesQuery;
    });
  }, [activeCategory, searchQuery]);

  const currentUrl = typeof window !== 'undefined' ? window.location.href : '';

  return (
    <div className="min-h-screen flex flex-col bg-[#F8F7F4] text-stone-900">
      {/* Compact 3-zone Top Navigation Bar (<= 56px height) */}
      <header className="sticky top-0 z-30 h-14 bg-[#F8F7F4]/95 backdrop-blur-md border-b border-stone-200/80">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => openLiveAR(selectedProduct)}
            className="font-display text-lg font-bold tracking-tight text-stone-900 whitespace-nowrap shrink-0 text-left focus-visible:outline-2 focus-visible:outline-emerald-900 rounded-md"
          >
            RoomFit AR
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-stone-600">
            <button
              type="button"
              onClick={() => openLiveAR(selectedProduct)}
              className={`hover:text-stone-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'live-ar' ? 'text-stone-900 font-semibold' : ''
              }`}
            >
              Live AR Camera
            </button>
            <button
              type="button"
              onClick={handleBackToCatalog}
              className={`hover:text-stone-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 ${
                viewMode === 'catalog' ? 'text-stone-900 font-semibold' : ''
              }`}
            >
              Catalog
            </button>
            <button
              type="button"
              onClick={() => setShowOnboarding(true)}
              className="hover:text-stone-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How it works
            </button>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {viewMode !== 'live-ar' ? (
              <button
                type="button"
                onClick={() => openLiveAR(selectedProduct)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-950 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-emerald-900 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-900"
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Open Back Camera</span>
              </button>
            ) : capabilities.isDesktop ? (
              <button
                type="button"
                onClick={() => setShowDesktopQRModal(true)}
                className="min-h-[40px] px-3.5 py-2 rounded-lg bg-stone-900 text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-stone-800 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-emerald-900"
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>Open on phone</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleBackToCatalog}
                className="min-h-[44px] px-3 py-2 rounded-lg text-xs font-medium text-stone-700 hover:bg-stone-200/70 transition-colors whitespace-nowrap shrink-0"
              >
                Catalog
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Non-HTTPS warning if accessed outside secure context */}
      {!capabilities.isSecureContext && (
        <div className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 text-center text-xs text-amber-950">
          HTTPS is required for live camera access and AR floor detection.
        </div>
      )}

      <main className="flex-1">
        {viewMode === 'live-ar' ? (
          <LiveARCamera
            initialProduct={selectedProduct}
            capabilities={capabilities}
            onOpenCatalog={handleBackToCatalog}
            onOpenProductDetail={handleSelectProduct}
            onOpenOnboarding={() => setShowOnboarding(true)}
          />
        ) : viewMode === 'product' && selectedProduct ? (
          <ProductViewer
            product={selectedProduct}
            capabilities={capabilities}
            onBack={handleBackToCatalog}
          />
        ) : (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6 sm:space-y-8">
            {/* Storefront Header & Search */}
            <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
              <div className="max-w-xl">
                <h1 className="text-2xl sm:text-4xl font-semibold tracking-tight text-stone-900 leading-[1.15] text-balance">
                  Try architectural furniture in your room at real scale
                </h1>
                <p className="text-sm sm:text-base text-stone-600 mt-2 leading-relaxed">
                  Open your back camera to scan the floor, or inspect dimensions and finishes in 3D before placing.
                </p>
              </div>

              {/* Search Input */}
              <div className="w-full lg:w-80 shrink-0">
                <label htmlFor="furniture-search" className="sr-only">
                  Search furniture
                </label>
                <div className="relative">
                  <Search
                    className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    id="furniture-search"
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search sofa, oak table, lamp..."
                    className="w-full min-h-[46px] pl-10 pr-10 py-2.5 rounded-xl bg-white border border-stone-200 text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:border-emerald-900 focus:ring-2 focus:ring-emerald-900/10 transition-all"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-lg text-stone-400 hover:text-stone-800"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Category Filter Controls (minimum 44px touch targets) */}
            <section aria-label="Furniture categories">
              <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0 sm:flex-wrap">
                {FURNITURE_CATEGORIES.map((category) => {
                  const isActive = activeCategory === category;
                  return (
                    <button
                      key={category}
                      type="button"
                      onClick={() => setActiveCategory(category)}
                      aria-pressed={isActive}
                      className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap shrink-0 transition-all focus-visible:outline-2 focus-visible:outline-emerald-900 ${
                        isActive
                          ? 'bg-stone-900 text-white shadow-xs'
                          : 'bg-white text-stone-700 border border-stone-200/90 hover:border-stone-400 hover:text-stone-900'
                      }`}
                    >
                      {category}
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Product Grid with Loading Skeletons */}
            {!isCatalogReady ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="bg-white rounded-2xl border border-stone-200/80 overflow-hidden"
                  >
                    <div className="aspect-[4/3] bg-stone-200/70 animate-pulse" />
                    <div className="p-5 space-y-3">
                      <div className="h-3 w-32 bg-stone-200/70 rounded animate-pulse" />
                      <div className="h-5 w-3/4 bg-stone-200/70 rounded animate-pulse" />
                      <div className="h-4 w-20 bg-stone-200/70 rounded animate-pulse pt-2" />
                    </div>
                  </div>
                ))}
              </div>
            ) : filteredProducts.length > 0 ? (
              <section
                aria-label="Furniture catalog"
                className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5 sm:gap-6"
              >
                {filteredProducts.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    onSelect={handleSelectProduct}
                  />
                ))}
              </section>
            ) : (
              <div className="rounded-2xl bg-white border border-stone-200/80 p-10 text-center max-w-md mx-auto">
                <p className="text-base font-semibold text-stone-900">
                  No matching furniture pieces
                </p>
                <p className="text-sm text-stone-600 mt-1">
                  Try another keyword or clear your active category filter.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setActiveCategory('All');
                  }}
                  className="mt-4 min-h-[44px] px-5 py-2.5 rounded-xl bg-stone-900 text-white text-sm font-medium hover:bg-stone-800 transition-colors"
                >
                  Reset filters
                </button>
              </div>
            )}

            {/* Desktop QR Banner below catalog */}
            {capabilities.isDesktop && (
              <section aria-label="Open on mobile">
                <QRFallback url={currentUrl} mode="inline" />
              </section>
            )}
          </div>
        )}
      </main>

      {viewMode !== 'live-ar' && (
        <footer className="border-t border-stone-200/80 bg-[#F8F7F4] py-6 px-4 sm:px-6 lg:px-8">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-stone-500">
            <span>RoomFit AR · True-to-scale furniture preview</span>
            <span>Supports iOS AR Quick Look &amp; Android WebXR / Scene Viewer</span>
          </div>
        </footer>
      )}

      <Onboarding open={showOnboarding} onClose={dismissOnboarding} />

      {showDesktopQRModal && (
        <QRFallback
          url={currentUrl}
          mode="modal"
          onClose={() => setShowDesktopQRModal(false)}
        />
      )}
    </div>
  );
}
