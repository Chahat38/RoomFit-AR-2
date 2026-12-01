/**
 * Generates real-world-meter PBR .glb (with KHR_materials_variants) and .usdz
 * placeholder furniture models in public/models/.
 *
 * Run with: node scripts/build-models.mjs
 */
import fs from 'fs';
import path from 'path';

const OUT_DIR = path.resolve(process.cwd(), 'public/models');
fs.mkdirSync(OUT_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Minimal PBR Geometry Builder (Boxes -> Merged Triangle Meshes -> GLB + USDA)
// ---------------------------------------------------------------------------

function createBoxGeometry(cx, cy, cz, sx, sy, sz) {
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;

  const faces = [
    // +X
    { n: [1, 0, 0], v: [[cx + hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz + hz]] },
    // -X
    { n: [-1, 0, 0], v: [[cx - hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz + hz], [cx - hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz - hz]] },
    // +Y
    { n: [0, 1, 0], v: [[cx - hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx + hx, cy + hy, cz - hz], [cx - hx, cy + hy, cz - hz]] },
    // -Y
    { n: [0, -1, 0], v: [[cx - hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz - hz], [cx + hx, cy - hy, cz + hz], [cx - hx, cy - hy, cz + hz]] },
    // +Z
    { n: [0, 0, 1], v: [[cx - hx, cy - hy, cz + hz], [cx + hx, cy - hy, cz + hz], [cx + hx, cy + hy, cz + hz], [cx - hx, cy + hy, cz + hz]] },
    // -Z
    { n: [0, 0, -1], v: [[cx + hx, cy - hy, cz - hz], [cx - hx, cy - hy, cz - hz], [cx - hx, cy + hy, cz - hz], [cx + hx, cy + hy, cz - hz]] },
  ];

  const positions = [];
  const normals = [];
  const indices = [];

  for (const face of faces) {
    const base = positions.length / 3;
    for (const [x, y, z] of face.v) {
      positions.push(x, y, z);
      normals.push(face.n[0], face.n[1], face.n[2]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  return { positions, normals, indices };
}

function mergeGeometries(parts) {
  const positions = [];
  const normals = [];
  const indices = [];
  let min = [Infinity, Infinity, Infinity];
  let max = [-Infinity, -Infinity, -Infinity];

  for (const part of parts) {
    const offset = positions.length / 3;
    for (let i = 0; i < part.positions.length; i += 3) {
      const x = part.positions[i];
      const y = part.positions[i + 1];
      const z = part.positions[i + 2];
      positions.push(x, y, z);
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
    normals.push(...part.normals);
    for (const idx of part.indices) {
      indices.push(idx + offset);
    }
  }

  return { positions, normals, indices, min, max };
}

/**
 * Builds a valid glTF 2.0 binary (.glb) buffer with optional KHR_materials_variants.
 * groups: Array of { name, boxes: [[cx,cy,cz,sx,sy,sz]...], materialIndex, variantMappings?: [{ variantIndex, materialIndex }] }
 * materials: Array of { name, color: [r,g,b,a], roughness, metallic }
 * variants: Array of string variant names
 */
function buildGLB({ groups, materials, variants = [] }) {
  const binChunks = [];
  let byteOffset = 0;

  const bufferViews = [];
  const accessors = [];
  const primitives = [];

  const pushBuffer = (typedArray, target) => {
    const raw = Buffer.from(typedArray.buffer, typedArray.byteOffset, typedArray.byteLength);
    const pad = (4 - (raw.length % 4)) % 4;
    const viewIndex = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: raw.length,
      target,
    });
    binChunks.push(raw);
    if (pad > 0) binChunks.push(Buffer.alloc(pad));
    byteOffset += raw.length + pad;
    return viewIndex;
  };

  for (const group of groups) {
    const merged = mergeGeometries(
      group.boxes.map(([cx, cy, cz, sx, sy, sz]) => createBoxGeometry(cx, cy, cz, sx, sy, sz))
    );

    const posArr = new Float32Array(merged.positions);
    const normArr = new Float32Array(merged.normals);
    const idxArr = new Uint16Array(merged.indices);

    const posView = pushBuffer(posArr, 34962);
    const normView = pushBuffer(normArr, 34962);
    const idxView = pushBuffer(idxArr, 34963);

    const posAccessor = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126,
      count: merged.positions.length / 3,
      type: 'VEC3',
      min: merged.min,
      max: merged.max,
    });

    const normAccessor = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126,
      count: merged.normals.length / 3,
      type: 'VEC3',
    });

    const idxAccessor = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5123,
      count: merged.indices.length,
      type: 'SCALAR',
    });

    const primitive = {
      attributes: {
        POSITION: posAccessor,
        NORMAL: normAccessor,
      },
      indices: idxAccessor,
      material: group.materialIndex,
    };

    if (variants.length > 0 && group.variantMappings?.length) {
      primitive.extensions = {
        KHR_materials_variants: {
          mappings: group.variantMappings.map((m) => ({
            variants: [m.variantIndex],
            material: m.materialIndex,
          })),
        },
      };
    }

    primitives.push(primitive);
  }

  const gltf = {
    asset: { version: '2.0', generator: 'RoomFit AR Procedural Builder' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'FurnitureRoot' }],
    meshes: [{ primitives }],
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: m.color,
        metallicFactor: m.metallic ?? 0.0,
        roughnessFactor: m.roughness ?? 0.7,
      },
    })),
    buffers: [{ byteLength: byteOffset }],
    bufferViews,
    accessors,
  };

  if (variants.length > 0) {
    gltf.extensionsUsed = ['KHR_materials_variants'];
    gltf.extensions = {
      KHR_materials_variants: {
        variants: variants.map((name) => ({ name })),
      },
    };
  }

  const jsonStr = JSON.stringify(gltf);
  const jsonBuf = Buffer.from(jsonStr, 'utf8');
  const jsonPad = (4 - (jsonBuf.length % 4)) % 4;
  const paddedJson = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);
  const binBuf = Buffer.concat(binChunks);

  const totalLength = 12 + 8 + paddedJson.length + 8 + binBuf.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // "glTF"
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(totalLength, 8);

  const jsonChunkHeader = Buffer.alloc(8);
  jsonChunkHeader.writeUInt32LE(paddedJson.length, 0);
  jsonChunkHeader.writeUInt32LE(0x4e4f534a, 4); // "JSON"

  const binChunkHeader = Buffer.alloc(8);
  binChunkHeader.writeUInt32LE(binBuf.length, 0);
  binChunkHeader.writeUInt32LE(0x004e4942, 4); // "BIN\0"

  return Buffer.concat([header, jsonChunkHeader, paddedJson, binChunkHeader, binBuf]);
}

// ---------------------------------------------------------------------------
// Minimal Valid Uncompressed USDZ Builder (64-byte aligned ZIP + USDA scene)
// ---------------------------------------------------------------------------

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildUSDA({ name, groups, materials }) {
  const matDefs = materials
    .map((m, idx) => {
      const [r, g, b] = m.color;
      return `
  def Material "Mat_${idx}"
  {
    token outputs:surface.connect = </Root/Mat_${idx}/PBRShader.outputs:surface>
    def Shader "PBRShader"
    {
      uniform token info:id = "UsdPreviewSurface"
      color3f inputs:diffuseColor = (${r.toFixed(3)}, ${g.toFixed(3)}, ${b.toFixed(3)})
      float inputs:metallic = ${(m.metallic ?? 0).toFixed(2)}
      float inputs:roughness = ${(m.roughness ?? 0.7).toFixed(2)}
      token outputs:surface
    }
  }`;
    })
    .join('\n');

  let meshIdx = 0;
  const meshDefs = groups
    .map((g) =>
      g.boxes
        .map(([cx, cy, cz, sx, sy, sz]) => {
          meshIdx += 1;
          return `
  def Cube "Part_${meshIdx}"
  {
    double size = 1.0
    double3 xformOp:translate = (${cx.toFixed(4)}, ${cy.toFixed(4)}, ${cz.toFixed(4)})
    double3 xformOp:scale = (${sx.toFixed(4)}, ${sy.toFixed(4)}, ${sz.toFixed(4)})
    uniform token[] xformOpOrder = ["xformOp:translate", "xformOp:scale"]
    rel material:binding = </Root/Mat_${g.materialIndex}>
  }`;
        })
        .join('\n')
    )
    .join('\n');

  return `#usda 1.0
(
  defaultPrim = "Root"
  metersPerUnit = 1
  upAxis = "Y"
)

def Xform "Root" (
  kind = "component"
)
{
  custom string assetName = "${name}"
${matDefs}
${meshDefs}
}
`;
}

function buildUSDZ(usdaContent, usdaFilename = 'scene.usda') {
  const data = Buffer.from(usdaContent, 'utf8');
  const filenameBuf = Buffer.from(usdaFilename, 'utf8');
  const crc = crc32(data);

  // Align payload start to 64 bytes per Apple USDZ specification using ZIP extra field
  const baseHeaderLen = 30 + filenameBuf.length;
  const remainder = (baseHeaderLen + 4) % 64;
  const padBytes = remainder === 0 ? 0 : 64 - remainder;
  const extraLen = 4 + padBytes;

  const extra = Buffer.alloc(extraLen);
  extra.writeUInt16LE(0x1986, 0); // USDZ alignment extra field signature
  extra.writeUInt16LE(padBytes, 2);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4); // version needed
  localHeader.writeUInt16LE(0, 6); // flags
  localHeader.writeUInt16LE(0, 8); // compression: STORE (uncompressed)
  localHeader.writeUInt16LE(0, 10);
  localHeader.writeUInt16LE(0, 12);
  localHeader.writeUInt32LE(crc, 14);
  localHeader.writeUInt32LE(data.length, 18);
  localHeader.writeUInt32LE(data.length, 22);
  localHeader.writeUInt16LE(filenameBuf.length, 26);
  localHeader.writeUInt16LE(extra.length, 28);

  const centralOffset = localHeader.length + filenameBuf.length + extra.length + data.length;
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(0, 8);
  centralHeader.writeUInt16LE(0, 10);
  centralHeader.writeUInt16LE(0, 12);
  centralHeader.writeUInt16LE(0, 14);
  centralHeader.writeUInt32LE(crc, 16);
  centralHeader.writeUInt32LE(data.length, 20);
  centralHeader.writeUInt32LE(data.length, 24);
  centralHeader.writeUInt16LE(filenameBuf.length, 28);
  centralHeader.writeUInt16LE(0, 30);
  centralHeader.writeUInt16LE(0, 32);
  centralHeader.writeUInt16LE(0, 34);
  centralHeader.writeUInt16LE(0, 36);
  centralHeader.writeUInt32LE(0, 38);
  centralHeader.writeUInt32LE(0, 42);

  const centralSize = centralHeader.length + filenameBuf.length;
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(centralOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([localHeader, filenameBuf, extra, data, centralHeader, filenameBuf, eocd]);
}

// ---------------------------------------------------------------------------
// 1. Oak Dining Table (1.80m W x 0.90m D x 0.75m H)
// ---------------------------------------------------------------------------
const diningTableSpec = {
  name: 'OakDiningTable',
  variants: ['Natural White Oak', 'Smoked Walnut'],
  materials: [
    { name: 'WhiteOak', color: [0.76, 0.63, 0.46, 1.0], roughness: 0.58, metallic: 0.0 },
    { name: 'SmokedWalnut', color: [0.34, 0.22, 0.14, 1.0], roughness: 0.52, metallic: 0.0 },
    { name: 'DarkBrass', color: [0.28, 0.24, 0.18, 1.0], roughness: 0.35, metallic: 0.75 },
  ],
  groups: [
    {
      name: 'WoodFrameAndTop',
      materialIndex: 0,
      variantMappings: [
        { variantIndex: 0, materialIndex: 0 },
        { variantIndex: 1, materialIndex: 1 },
      ],
      boxes: [
        // Main tabletop (1.80 x 0.042 x 0.90) centered at y = 0.729
        [0, 0.729, 0, 1.80, 0.042, 0.90],
        // Apron rails underneath
        [0, 0.675, 0.36, 1.56, 0.065, 0.032],
        [0, 0.675, -0.36, 1.56, 0.065, 0.032],
        [0.78, 0.675, 0, 0.032, 0.065, 0.72],
        [-0.78, 0.675, 0, 0.032, 0.065, 0.72],
        // Four solid legs resting at y = 0
        [-0.79, 0.354, -0.36, 0.068, 0.708, 0.068],
        [0.79, 0.354, -0.36, 0.068, 0.708, 0.068],
        [-0.79, 0.354, 0.36, 0.068, 0.708, 0.068],
        [0.79, 0.354, 0.36, 0.068, 0.708, 0.068],
      ],
    },
    {
      name: 'LegFerrules',
      materialIndex: 2,
      boxes: [
        [-0.79, 0.012, -0.36, 0.072, 0.024, 0.072],
        [0.79, 0.012, -0.36, 0.072, 0.024, 0.072],
        [-0.79, 0.012, 0.36, 0.072, 0.024, 0.072],
        [0.79, 0.012, 0.36, 0.072, 0.024, 0.072],
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 2. Walnut & Linen Platform Bed (1.68m W x 2.12m D x 1.05m H)
// ---------------------------------------------------------------------------
const platformBedSpec = {
  name: 'WalnutPlatformBed',
  variants: ['Belgian Linen & Walnut', 'Charcoal Wool & Oak'],
  materials: [
    { name: 'WalnutWood', color: [0.33, 0.21, 0.13, 1.0], roughness: 0.55, metallic: 0.0 },
    { name: 'PaleOak', color: [0.75, 0.62, 0.45, 1.0], roughness: 0.6, metallic: 0.0 },
    { name: 'BelgianLinen', color: [0.85, 0.81, 0.74, 1.0], roughness: 0.92, metallic: 0.0 },
    { name: 'CharcoalWool', color: [0.27, 0.28, 0.30, 1.0], roughness: 0.9, metallic: 0.0 },
    { name: 'IvoryBedding', color: [0.95, 0.94, 0.90, 1.0], roughness: 0.88, metallic: 0.0 },
  ],
  groups: [
    {
      name: 'TimberFrame',
      materialIndex: 0,
      variantMappings: [
        { variantIndex: 0, materialIndex: 0 },
        { variantIndex: 1, materialIndex: 1 },
      ],
      boxes: [
        // Four corner legs resting at y = 0
        [-0.79, 0.11, -1.01, 0.06, 0.22, 0.06],
        [0.79, 0.11, -1.01, 0.06, 0.22, 0.06],
        [-0.79, 0.11, 1.01, 0.06, 0.22, 0.06],
        [0.79, 0.11, 1.01, 0.06, 0.22, 0.06],
        // Low-profile platform rails
        [0, 0.28, 0, 1.68, 0.14, 2.12],
      ],
    },
    {
      name: 'UpholsteredHeadboard',
      materialIndex: 2,
      variantMappings: [
        { variantIndex: 0, materialIndex: 2 },
        { variantIndex: 1, materialIndex: 3 },
      ],
      boxes: [
        [0, 0.68, -1.01, 1.68, 0.74, 0.10],
      ],
    },
    {
      name: 'MattressAndPillows',
      materialIndex: 4,
      boxes: [
        // Mattress
        [0, 0.44, 0.04, 1.54, 0.22, 1.98],
        // Folded duvet top layer
        [0, 0.49, 0.26, 1.58, 0.18, 1.48],
        // Back pillows
        [-0.38, 0.64, -0.78, 0.66, 0.22, 0.24],
        [0.38, 0.64, -0.78, 0.66, 0.22, 0.24],
        // Accent front pillow
        [0, 0.61, -0.60, 0.56, 0.18, 0.18],
      ],
    },
  ],
};

// ---------------------------------------------------------------------------
// 3. Architectural Walnut Bookshelf (1.20m W x 0.38m D x 1.85m H)
// ---------------------------------------------------------------------------
const bookshelfSpec = {
  name: 'ArchitecturalBookshelf',
  variants: ['Oiled Walnut & Steel', 'Natural Ash & Brass'],
  materials: [
    { name: 'OiledWalnut', color: [0.36, 0.23, 0.14, 1.0], roughness: 0.52, metallic: 0.0 },
    { name: 'NaturalAsh', color: [0.80, 0.71, 0.57, 1.0], roughness: 0.6, metallic: 0.0 },
    { name: 'MatteSteel', color: [0.13, 0.13, 0.15, 1.0], roughness: 0.45, metallic: 0.8 },
    { name: 'BrushedBrass', color: [0.72, 0.58, 0.31, 1.0], roughness: 0.32, metallic: 0.88 },
    { name: 'CeramicBookTone', color: [0.86, 0.83, 0.77, 1.0], roughness: 0.75, metallic: 0.0 },
    { name: 'SageVolumeTone', color: [0.34, 0.42, 0.36, 1.0], roughness: 0.75, metallic: 0.0 },
  ],
  groups: [
    {
      name: 'WoodShelves',
      materialIndex: 0,
      variantMappings: [
        { variantIndex: 0, materialIndex: 0 },
        { variantIndex: 1, materialIndex: 1 },
      ],
      boxes: [
        [0, 0.09, 0, 1.16, 0.032, 0.36],
        [0, 0.52, 0, 1.16, 0.032, 0.36],
        [0, 0.95, 0, 1.16, 0.032, 0.36],
        [0, 1.38, 0, 1.16, 0.032, 0.36],
        [0, 1.81, 0, 1.16, 0.032, 0.36],
      ],
    },
    {
      name: 'FrameUprights',
      materialIndex: 2,
      variantMappings: [
        { variantIndex: 0, materialIndex: 2 },
        { variantIndex: 1, materialIndex: 3 },
      ],
      boxes: [
        // 6 vertical posts resting at y = 0
        [-0.585, 0.925, -0.17, 0.03, 1.85, 0.03],
        [-0.585, 0.925, 0.17, 0.03, 1.85, 0.03],
        [-0.18, 0.925, -0.17, 0.026, 1.85, 0.03],
        [-0.18, 0.925, 0.17, 0.026, 1.85, 0.03],
        [0.585, 0.925, -0.17, 0.03, 1.85, 0.03],
        [0.585, 0.925, 0.17, 0.03, 1.85, 0.03],
      ],
    },
    {
      name: 'StyledBooksAndVessels',
      materialIndex: 4,
      boxes: [
        [-0.42, 1.53, 0.02, 0.04, 0.27, 0.20],
        [-0.37, 1.52, 0.02, 0.035, 0.25, 0.20],
        [-0.32, 1.54, 0.02, 0.042, 0.28, 0.20],
        [0.08, 0.62, 0.0, 0.14, 0.17, 0.14],
        [0.24, 1.07, 0.02, 0.22, 0.05, 0.24],
      ],
    },
    {
      name: 'AccentBooks',
      materialIndex: 5,
      boxes: [
        [0.32, 1.09, 0.02, 0.04, 0.26, 0.20],
        [0.37, 1.08, 0.02, 0.038, 0.24, 0.20],
      ],
    },
  ],
};

const generatedModels = [
  { slug: 'oak-dining-table', spec: diningTableSpec },
  { slug: 'walnut-platform-bed', spec: platformBedSpec },
  { slug: 'walnut-bookshelf', spec: bookshelfSpec },
];

for (const { slug, spec } of generatedModels) {
  const glb = buildGLB(spec);
  fs.writeFileSync(path.join(OUT_DIR, `${slug}.glb`), glb);
  const usda = buildUSDA(spec);
  const usdz = buildUSDZ(usda);
  fs.writeFileSync(path.join(OUT_DIR, `${slug}.usdz`), usdz);
  console.log(`Generated ${slug}.glb (${glb.length} bytes) + ${slug}.usdz (${usdz.length} bytes)`);
}

// Also generate clean real-world-scale fallback USDZ files for the Khronos GLB products
// (Sofa & Lamp) so every product has a guaranteed local HTTP-200 ios-src USDZ endpoint
const extraUsdzSpecs = [
  {
    slug: 'velvet-sofa',
    spec: {
      name: 'VelvetSofa',
      materials: [
        { name: 'EmeraldVelvet', color: [0.09, 0.31, 0.22, 1.0], roughness: 0.85, metallic: 0.0 },
        { name: 'MatteBlack', color: [0.12, 0.12, 0.13, 1.0], roughness: 0.45, metallic: 0.7 },
      ],
      groups: [
        {
          materialIndex: 0,
          boxes: [
            [0, 0.28, 0.02, 2.14, 0.28, 0.90],
            [0, 0.56, -0.34, 2.14, 0.52, 0.22],
            [-0.96, 0.46, 0.02, 0.22, 0.36, 0.90],
            [0.96, 0.46, 0.02, 0.22, 0.36, 0.90],
          ],
        },
        {
          materialIndex: 1,
          boxes: [
            [-0.95, 0.07, -0.35, 0.04, 0.14, 0.04],
            [0.95, 0.07, -0.35, 0.04, 0.14, 0.04],
            [-0.95, 0.07, 0.35, 0.04, 0.14, 0.04],
            [0.95, 0.07, 0.35, 0.04, 0.14, 0.04],
          ],
        },
      ],
    },
  },
  {
    slug: 'brass-floor-lamp',
    spec: {
      name: 'BrassFloorLamp',
      materials: [
        { name: 'BrushedBrass', color: [0.74, 0.60, 0.33, 1.0], roughness: 0.32, metallic: 0.88 },
        { name: 'OpalGlass', color: [0.98, 0.96, 0.90, 1.0], roughness: 0.25, metallic: 0.0 },
      ],
      groups: [
        {
          materialIndex: 0,
          boxes: [
            [0, 0.02, 0, 0.34, 0.04, 0.34],
            [0, 0.82, 0, 0.035, 1.56, 0.035],
            [0.10, 1.48, 0, 0.24, 0.028, 0.028],
          ],
        },
        {
          materialIndex: 1,
          boxes: [[0.20, 1.46, 0, 0.26, 0.26, 0.26]],
        },
      ],
    },
  },
];

for (const { slug, spec } of extraUsdzSpecs) {
  const usda = buildUSDA(spec);
  const usdz = buildUSDZ(usda);
  fs.writeFileSync(path.join(OUT_DIR, `${slug}.usdz`), usdz);
  console.log(`Generated ${slug}.usdz (${usdz.length} bytes)`);
}
