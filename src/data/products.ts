export type FurnitureCategory =
  | 'Sofa'
  | 'Chair'
  | 'Table'
  | 'Bed'
  | 'Bookshelf'
  | 'Lamp';

export interface FurnitureDimensions {
  /** Width in real-world meters (X axis) */
  width: number;
  /** Depth in real-world meters (Z axis) */
  depth: number;
  /** Height in real-world meters (Y axis) */
  height: number;
}

export interface Product {
  id: string;
  name: string;
  category: FurnitureCategory;
  price: number;
  dimensions: FurnitureDimensions;
  /**
   * URL to the .glb model (used by 3D preview, Android WebXR, and Scene Viewer).
   * Must be authored in real-world meters (1 unit = 1 meter) and kept under 10 MB.
   *
   * TO REPLACE WITH YOUR OWN MODELS:
   * Swap `glbUrl` below with your hosted HTTPS .glb URL or a path inside `public/models/`
   * (e.g. "/models/your-sofa.glb").
   */
  glbUrl: string;
  /**
   * URL to the .usdz model (required for iOS Safari AR Quick Look via `ios-src`).
   * Must be authored in real-world meters (metersPerUnit = 1) and kept under 10 MB.
   *
   * TO REPLACE WITH YOUR OWN MODELS:
   * Swap `usdzUrl` below with your hosted HTTPS .usdz URL or a path inside `public/models/`
   * (e.g. "/models/your-sofa.usdz").
   */
  usdzUrl: string;
  thumbnail: string;
  description: string;
  material: string;
  /** Optional swatch hint map for known glTF KHR_materials_variants names */
  variantSwatchColors?: Record<string, string>;
}

export const FURNITURE_CATEGORIES: Array<'All' | FurnitureCategory> = [
  'All',
  'Sofa',
  'Chair',
  'Table',
  'Bed',
  'Bookshelf',
  'Lamp',
];

export const PRODUCTS: Product[] = [
  {
    id: 'solis-velvet-sofa',
    name: 'Solis Three-Seater Velvet Sofa',
    category: 'Sofa',
    price: 1890,
    dimensions: { width: 2.14, depth: 0.94, height: 0.82 },
    // Local cached copy of Khronos GlamVelvetSofa.glb (3.1 MB) for instant AR loading.
    // Replace with your own sofa .glb / .usdz URLs when deploying production catalog assets.
    glbUrl: '/models/glam-velvet-sofa.glb',
    usdzUrl: '/models/velvet-sofa.usdz',
    thumbnail: '/src/assets/images/product_velvet_sofa_1795847724053.jpg',
    description:
      'Deep-seated architectural sofa upholstered in high-rub velvet with tailored bench cushions and slender matte steel legs.',
    material: 'Performance Velvet · Powder-Coated Steel',
    variantSwatchColors: {
      champagne: '#D6C8B4',
      navy: '#25334A',
      black: '#232326',
      gray: '#71717A',
      olive: '#4D5D42',
    },
  },
  {
    id: 'nord-sheen-chair',
    name: 'Nord Curved Lounge Chair',
    category: 'Chair',
    price: 680,
    dimensions: { width: 0.74, depth: 0.78, height: 0.81 },
    // Local cached copy of Khronos SheenChair.glb (4.0 MB) for instant AR loading.
    // Replace with your own chair .glb / .usdz URLs when ready.
    glbUrl: '/models/sheen-chair.glb',
    usdzUrl:
      'https://developer.apple.com/augmented-reality/quick-look/models/chair-swan/chair_swan.usdz',
    thumbnail: '/src/assets/images/product_accent_chair_1795847722807.jpg',
    description:
      'Ergonomic sculpted lounge chair wrapped in tactile woven upholstery over a curved solid timber frame.',
    material: 'Sheen Woven Fabric · Solid Oak',
    variantSwatchColors: {
      mango: '#D97724',
      peacock: '#1E5B63',
      red: '#9F2B2B',
      fabric: '#C8B9A6',
      leather: '#5C4033',
    },
  },
  {
    id: 'krono-oak-table',
    name: 'Krono Solid White Oak Dining Table',
    category: 'Table',
    price: 1450,
    dimensions: { width: 1.8, depth: 0.9, height: 0.75 },
    // Local real-world-meter placeholder .glb & .usdz (10 KB) with oak/walnut variants.
    // Replace with your detailed .glb / .usdz assets in public/models/.
    glbUrl: '/models/oak-dining-table.glb',
    usdzUrl: '/models/oak-dining-table.usdz',
    thumbnail: '/src/assets/images/product_dining_table_1795847723790.jpg',
    description:
      'Six-seater architectural dining table milled from sustainably harvested white oak with chamfered edges and brass foot ferrules.',
    material: 'Solid White Oak · Brushed Brass',
    variantSwatchColors: {
      'natural white oak': '#C2A075',
      'smoked walnut': '#573824',
    },
  },
  {
    id: 'kura-platform-bed',
    name: 'Kura Linen & Walnut Platform Bed',
    category: 'Bed',
    price: 2250,
    dimensions: { width: 1.68, depth: 2.12, height: 1.05 },
    // Local real-world-meter placeholder .glb & .usdz (10 KB) with timber/linen variants.
    glbUrl: '/models/walnut-platform-bed.glb',
    usdzUrl: '/models/walnut-platform-bed.usdz',
    thumbnail: '/src/assets/images/product_platform_bed_1795847724179.jpg',
    description:
      'Queen-size low-profile platform bed crafted from American black walnut with an angled upholstered headboard.',
    material: 'American Walnut · Belgian Linen',
    variantSwatchColors: {
      'belgian linen & walnut': '#D8CEBD',
      'charcoal wool & oak': '#45474D',
    },
  },
  {
    id: 'atelier-walnut-bookshelf',
    name: 'Atelier Open-Frame Bookshelf',
    category: 'Bookshelf',
    price: 1120,
    dimensions: { width: 1.2, depth: 0.38, height: 1.85 },
    // Local real-world-meter placeholder .glb & .usdz (15 KB) with walnut/ash variants.
    glbUrl: '/models/walnut-bookshelf.glb',
    usdzUrl: '/models/walnut-bookshelf.usdz',
    thumbnail: '/src/assets/images/product_walnut_bookshelf_1795847724825.jpg',
    description:
      'Five-tier open architectural shelving unit pairing oiled walnut planks with slim matte steel uprights.',
    material: 'Oiled Walnut · Matte Steel',
    variantSwatchColors: {
      'oiled walnut & steel': '#5C3B24',
      'natural ash & brass': '#CCB591',
    },
  },
  {
    id: 'luma-brass-lamp',
    name: 'Luma Architectural Floor Lamp',
    category: 'Lamp',
    price: 490,
    dimensions: { width: 0.42, depth: 0.42, height: 1.62 },
    // Local cached copy of Khronos LightsPunctualLamp.glb (4.2 MB) for instant AR loading.
    // Replace with your own luminaire .glb / .usdz URLs when deploying.
    glbUrl: '/models/floor-lamp.glb',
    usdzUrl: '/models/brass-floor-lamp.usdz',
    thumbnail: '/src/assets/images/product_brass_lamp_1795847724267.jpg',
    description:
      'Balanced architectural standing lamp with a weighted brushed brass base and warm diffused illumination.',
    material: 'Brushed Brass · Matte Charcoal',
  },
];

export function formatDimensionsMeters(d: FurnitureDimensions): string {
  return `${d.width.toFixed(2)} × ${d.depth.toFixed(2)} × ${d.height.toFixed(2)} m`;
}

export function formatPrice(amount: number): string {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  }).format(amount);
}
