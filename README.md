# RoomFit AR

Mobile-first furniture preview web app powered by React, TypeScript, Tailwind CSS, and Google's `<model-viewer>` (`4.0.0`) for WebXR, Scene Viewer, and iOS AR Quick Look.

## Replacing Sample Models with Production GLB / USDZ Assets

All catalog products are defined in `src/data/products.ts`. Each item requires both a `.glb` file (`glbUrl` for 3D preview + Android WebXR / Scene Viewer) and a `.usdz` file (`usdzUrl` for iOS Safari AR Quick Look).

1. **Host or bundle your 3D files**:
   - Place `.glb` and `.usdz` assets inside `public/models/` (served from `/models/your-item.glb`), **or** upload them to your HTTPS CDN with CORS enabled (`Access-Control-Allow-Origin: *`).
2. **Update `src/data/products.ts`**:
   - Replace `glbUrl` with your `.glb` path/URL.
   - Replace `usdzUrl` with your `.usdz` path/URL.
   - Update `dimensions` (`width`, `depth`, `height` in meters) to match the exact bounding box of your 3D asset.
   - Update `thumbnail` with your product photography.
3. **Model Authoring Requirements**:
   - **Real-world scale**: Author models in **meters** (`1 glTF unit = 1 meter`, `metersPerUnit = 1` in USDZ) with the mesh base resting cleanly on `Y = 0` so floor placement sits flush without floating or sinking.
   - **File size**: Keep each `.glb` and `.usdz` under **10 MB** (compress textures with KTX2/WebP and meshes with Draco or Meshopt where supported).
   - **Color variants**: To enable the `"Place model in a different color"` selector automatically, export your `.glb` with the `KHR_materials_variants` extension. `<model-viewer>` reads `availableVariants` on load and renders swatches automatically.

## Deploying to Vercel

This project includes `vercel.json` pre-configured for Vite static output (`dist/`), SPA routing, `Permissions-Policy` headers (camera, gyroscope, accelerometer, WebXR), and exact MIME types for `.glb` (`model/gltf-binary`) and `.usdz` (`model/vnd.usdz+zip`).

1. **Via Vercel Git Integration**:
   - Push this repository to GitHub/GitLab/Bitbucket and import it in [Vercel](https://vercel.com/new).
   - Vercel detects Vite automatically (`npm run build` -> `dist`) and serves the app over HTTPS (required for camera & AR).
2. **Via Vercel CLI**:
   ```bash
   npm i -g vercel
   vercel --prod
   ```
