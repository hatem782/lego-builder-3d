# LEGO Playground — Kindergarten Builder

A self-contained 3D LEGO building toy for the browser. On open it asks for an environment (Outdoor Kindergarten Yard or Indoor Old 1st-Grade Classroom) and a baseplate size — Small (16×16), Medium (28×28), Large (40×40), or a custom width and depth in studs — then lets you pick a brick shape and colour and stack bricks layer by layer. Everything runs locally with Three.js — no build step, no backend, no external services at runtime. Builds (each with its own baseplate size and environment) are stored in `localStorage`, and each build can be exported to or imported from JSON.

- **Live URL (local):** http://localhost:8000/lego-builder/
- **Entry point:** `index.html`
- **Main logic:** `app.js` (ES module, ~1,500 lines)
- **Styling:** `styles.css`
- **3D engine:** Three.js r160, vendored under `vendor/`

---

## PWA / mobile

- Mobile-friendly: tap placement, responsive layout, and panel toggle.
- PWA files: `manifest.webmanifest`, `sw.js`, and icons in `icons/`.
- Service worker caches the local app shell for offline reload after first load (cache name/version in `sw.js`).

## 1. Quick start

From the project root (`E:\MY SIDE PROJECT\3d driver`):

```bash
python -m http.server 8000
```

Then open <http://localhost:8000/lego-builder/>.

The app must be served over HTTP. Opening `index.html` directly via `file://` will fail in most browsers because module scripts are blocked by CORS on `file://` URLs.

No install and no build are required. The app uses native ES modules with plain relative paths (`./vendor/three.module.js`, `./vendor/addons/...`), so there is no import map, no bundler, no CDN, and no environment variable to configure. Any static file host works.

### Deploying to Netlify

The folder is fully self-contained. The deploy root must contain `index.html` directly (not inside another folder).

1. **Recommended:** upload `lego-builder-netlify.zip` from the project root via Netlify Drop. Its files are stored at the zip root, so `/` serves `index.html` immediately.
2. **Or** drag the `lego-builder` folder itself into Netlify Drop, ensuring `vendor/` is included. Do not zip the folder and then drop the zip if the zip contains a top-level `lego-builder/` directory — the app would then live at `/lego-builder/` instead of `/`.
3. No build command is needed. The publish directory is the folder that directly contains `index.html`.
4. On a Git-based deploy, either set the base directory to `lego-builder` with publish directory `.`, or publish the repository root and open the site at `/lego-builder/`.

Troubleshooting:

- **Netlify 404 / "Page not found":** the deploy is nested one level too deep. Open `https://<site>.netlify.app/lego-builder/`, or redeploy the provided zip.
- **Page loads but stays blank:** open the browser console and Network tab. `index.html`, `styles.css`, `app.js`, `vendor/three.module.js`, and the four `vendor/addons/*` files must all return 200. A missing `vendor/` upload is the most common cause.
- **Old version still showing:** hard-refresh after the deploy finishes.
- **Builds missing on Netlify:** `localStorage` is per origin. The Netlify site starts with an empty library and does not share builds with `localhost`.

---

## 2. Project structure

```
lego-builder/
├─ index.html            # DOM and module entry
├─ styles.css            # Glassmorphism UI, layout, responsive rules
├─ app.js                # Scene, bricks, interaction, persistence
├─ netlify.toml          # Static-host config (publish dir, security header)
├─ README.md             # This document
└─ vendor/
   ├─ three.module.js                       # Three.js r160 core
   └─ addons/
      ├─ controls/OrbitControls.js          # Orbit / zoom / pan
      ├─ geometries/RoundedBoxGeometry.js   # Rounded brick body
      ├─ utils/BufferGeometryUtils.js       # mergeGeometries()
      └─ environments/RoomEnvironment.js    # Studio environment for reflections
```

All vendor files come from `three@0.160.0` (jsDelivr) and are served locally, so the app works offline after the first page load.

---

## 3. Feature summary

| Area | What it does |
| --- | --- |
| Baseplate size | Startup chooser: Small 16×16, Medium 28×28, Large 40×40, or custom width × depth (4–64 studs each). Stored per build; the world and decorations rebuild to fit |
| Environment | Startup chooser: Outdoor Kindergarten Yard or Indoor Old 1st-Grade Classroom. Classroom has blocky walls/door/windows/light/chalkboard/desks and cubic alphabet-number blocks; yard has blocky trees/fence/slide/swing. Props scale with field size |
| Pieces | 5 built-in shapes: 2×4, 2×2, 2×1, 1×1, 3×3, plus custom sizes you add |
| Custom pieces | Enter width and height (1–28 studs); duplicates and rotated equivalents are rejected; saved with your builds |
| Colours | 12 colours: red, orange, yellow, green, lime, teal, blue, purple, pink, white, tan, black |
| Building | Click/tap to place on the baseplate or on top of existing bricks |
| Snapping | Bricks snap to the 1×1 stud grid; rotation swaps width/depth |
| Stacking | New bricks land on the highest occupied layer under their footprint |
| Erasing | Right-click any brick, or switch to the Erase tool and left-click |
| Preview | A translucent green "ghost" brick follows the cursor before you place |
| Camera | Orbit, zoom, pan, six preset views, frame-to-build, auto-orbit |
| Undo/Redo | 80-step history of brick snapshots |
| Builds | Multiple named builds saved in the browser, with Open/Copy/Delete/Rename |
| Persistence | Automatic save (debounced) to `localStorage` |
| JSON | Export the current build to a `.json` file; import a JSON file as a new build |
| Screenshot | Download a PNG of the canvas |
| Responsive | Desktop sidebar becomes a bottom sheet on narrow screens |
| Feedback | Toast notifications for save, import/export, errors, limits |

---

## 4. Controls

### Mouse and touch

| Action | Result |
| --- | --- |
| Left-click / tap | Place the selected brick (Build tool) or remove a brick (Erase tool) |
| Right-click | Remove the brick under the cursor |
| Drag | Orbit the camera |
| Scroll / pinch | Zoom |
| Middle-drag / two-finger drag | Pan (OrbitControls default, where supported) |
| Hover | Show the ghost preview at the snapped position |
| Click on empty ground (outside plate) | Nothing happens (only the plate and bricks are raycast targets) |

Click vs. drag is decided on `pointerup`: if the pointer moved more than **7 px** or was held longer than **700 ms**, the gesture is treated as a camera drag and no brick is placed. Additional simultaneous pointers cancel the press, so pinch-zoom never places bricks accidentally.

### Keyboard

| Key | Action |
| --- | --- |
| `R` | Rotate the selected piece 90° |
| `Ctrl/Cmd + Z` | Undo |
| `Ctrl/Cmd + Shift + Z` | Redo |
| `Ctrl/Cmd + Y` | Redo |
| `B` | Select the Build tool |
| `E` | Select the Erase tool |
| `F` | Frame the camera around the current build |
| `Esc` | Close the builds modal |

Keyboard shortcuts are ignored while typing in an input field (build name or the inline rename fields).

### On-screen UI

- **Top bar:** logo, build-name field (rename in place), Undo, Redo, Screenshot, Save, Builds.
- **Inventory (left):** Pieces grid with a W/H "Add" form for new sizes, Colour grid, Tool row (Build / Erase / Rotate), hint text.
- **Bottom-left:** live piece count.
- **Bottom-right:** view presets (Iso, Front, Back, Left, Right, Top) and Auto-orbit toggle.
- **Builds modal:** list of saved builds (newest first), inline rename, Open/Copy/Delete, plus New build, Import JSON, Export JSON.
- **Toasts:** short notifications near the bottom centre.

---

## 5. Coordinate system and units

`app.js` defines a small set of world constants at the top:

| Constant | Value | Meaning |
| --- | --- | --- |
| `STUD` | `1` | One stud cell = one world unit |
| `BRICK_H` | `1.2` | Vertical distance between brick layers |
| `BODY_H` | `1.16` | Height of the brick body (a small gap below the studs) |
| `GAP` | `0.045` | Per-side inset so neighbouring bricks have a visible seam |
| `STUD_R` | `0.25` | Stud radius |
| `STUD_H` | `0.16` | Stud height |
| `FIELD_MIN` / `FIELD_MAX` | `4` / `64` | Allowed baseplate width and depth in studs |
| `FIELD_DEFAULT` | `28` | Baseplate size used for new builds and legacy saves |
| `FIELD_X` / `FIELD_Y` | `28` / `28` | Live baseplate width and depth (mutable; replaced per build) |
| `CUSTOM_MAX` | `28` | Largest width or height accepted for a custom piece |
| `GROUND_Y` | `-0.72` | Grass plane height; the plate top sits at `y = 0` |

**Baseplate size.** `FIELD_X` and `FIELD_Y` are module-level `let`s that describe the current plate. Each build stores its own size in `build.field = { x, y }` (normalised to `4..64`). Builds created before this field existed, or with no field, default to 28×28. On page open a size gate offers the presets and a custom entry; confirming it sets the live field, trims any bricks that no longer fit, and then creates the scene. Switching, duplicating, deleting, or importing builds applies that build's field, and if the size differs the whole world is rebuilt (`disposeGroup` → `buildWorld`) so the plate, studs, fence, decorations, camera limits, fog, and sun shadow all scale to fit.

**Grid coordinates.** A brick stores its lower-left cell `(i, j)` plus `shape` and `rot`, where `i` runs along +X (`0..FIELD_X-1`) and `j` along +Z (`0..FIELD_Y-1`) in cell units.

**World position.** The centre of a brick with footprint `fw × fd` is:

```
x = (i + fw / 2 - FIELD_X / 2) * STUD
z = (j + fd / 2 - FIELD_Y / 2) * STUD
y = layer * BRICK_H + 0.01
```

The baseplate spans `x ∈ [-FIELD_X/2, +FIELD_X/2]` and `z ∈ [-FIELD_Y/2, +FIELD_Y/2]`; a brick's top surface for layer `L` is roughly `(L + 1) * BRICK_H`.

**Rotation.** `rot` is `0` or `1`. Width and depth swap when rotated:

```
dims(shape, rot) = rot ? [depth, width] : [width, depth]
```

**Bounds.** A brick must fit entirely on the plate: `i >= 0`, `j >= 0`, `i + fw <= FIELD_X`, `j + fd <= FIELD_Y`. Layers are limited to `0..160`.

---

## 6. How placing and stacking work

On every pointer move (Build tool), the app raycasts from the camera through the pointer:

1. **Targets:** the visible brick meshes plus the baseplate mesh. Decorations and grass are not targets, so clicks outside the plate do nothing.
2. **Hit point:** the first intersection gives a world point `(px, pz)`.
3. **Grid snap:** convert to the nearest valid lower-left cell:
   ```
   i = round(px / STUD + FIELD_X / 2 - fw / 2)
   j = round(pz / STUD + FIELD_Y / 2 - fd / 2)
   i = clamp(i, 0, FIELD_X - fw)
   j = clamp(j, 0, FIELD_Y - fd)
   ```
4. **Layer selection (LEGO-style auto-stack):** look at every cell under the footprint and take the highest occupied layer + 1:
   ```
   layer = max over footprint cells of (highest layer in that column + 1)
   ```
   Using the *maximum* across the footprint makes bricks sit on top of whatever is already there, and lets a brick overhang taller neighbours instead of intersecting them. There is intentionally **no support requirement**, so bricks can bridge gaps and float — this keeps the toy forgiving for children.
5. **Validity:** the footprint must be on the plate (with half-a-stud tolerance) and `layer <= 160`.
6. **Commit:** pressing pointer up records a history snapshot, then adds the brick.

**Ghost preview.** The ghost is a separate mesh sharing the cached brick geometry with a translucent green material. It flashes to the snapped position and layer, is hidden while orbiting, and is hidden in Erase mode.

**Occupancy bookkeeping.** Two structures keep placement fast and avoid overlapping bricks:

- `occKeys` — a `Set` of `"i,j,layer"` for every cell a brick covers. `canOccupy()` rejects a brick if any of its cells is already taken.
- `colLayers` — a `Map` from `"i,j"` to the set of occupied layers in that column. `topOf()` and `layerFor()` use it to find the next free layer.

When a brick is removed, both structures are updated for its whole footprint. `clearBricks()` resets them entirely.

**History.** Each place/erase pushes `JSON.stringify(serializeBricks())` onto a `past` stack (max 80 entries) and clears the `future` stack. Undo moves the current state into `future` and restores the popped snapshot; redo does the reverse. Loading, switching, importing, or starting a new build resets history.

---

## 7. Brick geometry and materials

Each unique shape is built once and cached in `geoCache`:

1. A `RoundedBoxGeometry` body with dimensions `(w - 2·GAP, BODY_H, d - 2·GAP)`, three rounded segments, radius `0.07`, translated so its bottom sits at `y = 0`.
2. One `CylinderGeometry` stud per stud cell (radius `0.25`, height `0.16`, 18 segments), positioned on top of the body. Studs are inset slightly (`-0.02`) so they blend into the body.
3. Because `RoundedBoxGeometry` is non-indexed, indexed cylinders are converted with `toNonIndexed()` first.
4. All parts are combined with `mergeGeometries(parts, false)` and the source geometries are disposed. The merged result has `position`, `normal`, and `uv` attributes and is cached per shape.

Measured vertex counts for the merged brick geometries:

| Shape | Vertices |
| --- | --- |
| 2×4 | 7,812 |
| 2×2 | 4,356 |
| 2×1 | 2,628 |
| 1×1 | 1,764 |
| 3×3 | 8,676 |

Materials are cached per colour (`matCache`) as `MeshPhysicalMaterial` with roughness `0.36`, clearcoat `1`, clearcoat roughness `0.12`, and environment intensity `0.55`. All bricks of the same colour share one material, and all bricks of the same shape share one geometry, so adding lots of bricks stays cheap. Every brick mesh casts and receives shadows and stores its data object in `userData.brick` for hit-testing.

The baseplate has its own rounded box plus **one instanced stud per cell** (`FIELD_X × FIELD_Y` studs, e.g. 784 on the default 28×28 plate), so the stud field is a single draw call.

---

## 8. Scene and rendering

**Renderer** (`initScene`):

- `WebGLRenderer` with antialiasing, `powerPreference: 'high-performance'`, and `preserveDrawingBuffer: true` (needed for screenshots).
- Pixel ratio capped at 2 for performance.
- sRGB output, ACES Filmic tone mapping, exposure `1.08`.
- Shadow map enabled, `PCFSoftShadowMap`.

**Camera and controls:**

- Perspective camera, FOV 42, near 0.1, far 400.
- `OrbitControls` with damping `0.075`, max polar angle `0.495π` (prevents going under the ground), auto-rotate speed `0.9`.
- Distance limits and start position scale with the plate: `minDistance = max(6, span*0.28)`, `maxDistance = max(90, span*4)`, where `span = max(FIELD_X, FIELD_Y)`. The initial camera is the scaled Iso preset aimed at `(0, 2, 0)`.

**Lighting:**

- Hemisphere light: sky `#e8f6ff`, ground `#6fb56a`, intensity `0.9`.
- Sun: warm directional light at 2.4, 2048² shadow map, bias `-0.00035`, normal bias `0.045`. Its position and orthographic shadow camera (extent `max(20, span*0.9)`, far `max(110, span*4)`) scale with the plate.
- Cool fill light at 0.5 from `(20, 16, -24)`.
- Environment map generated from `RoomEnvironment` with `PMREMGenerator`, used for reflections and clearcoat highlights.

**Sky:** a back-side sphere (radius 190) with a custom shader that blends three bands from horizon (pale blue-white) through mid blue to a deeper top blue. Fog (`#e8f7ff`) softens the horizon; near/far scale with the plate (`span*3.2` to `span*8`).

**Playground decoration.** Static scenery (`initStaticScene`: sky, lights, 400×400 grass, drifting clouds) is built once. Everything tied to the baseplate is rebuilt by `buildWorld` whenever the field changes:

- A lighter circular pad sized to the plate (`max(FIELD_X, FIELD_Y)/2 + 9`).
- Rounded baseplate at `y = -0.35` (top at 0) with `FIELD_X × FIELD_Y` instanced studs.
- A rectangular picket fence: instanced posts plus two rails, offset 1.9 units beyond each plate edge.
- Six low-poly trees with trunks and flat-shaded leaf puffs, placed just outside the plate.
- A playground slide beside the +X edge with platform, legs, steps, and a sloped ramp.
- Four glossy balls (MeshPhysicalMaterial with clearcoat) around the plate.
- Seven drifting clouds made of random icosahedron puffs; they wrap from `x > 160` back to `-160`.
- Four bushes pinned just outside the four corners.

`rebuildWorld` disposes the previous world group's geometries and materials before creating the new one, so changing sizes repeatedly does not leak GPU resources.

**Render loop:**

- `renderer.setAnimationLoop(animate)` with a clamped delta (`<= 0.05 s`).
- Applies camera tweens with an ease-in-out cubic curve.
- Updates controls (damping and optional auto-rotate).
- Drifts clouds.
- Renders the scene.

---

## 9. Camera presets and framing

Preset base positions (target is `(0, 2, 0)`, except Top which targets `(0, 0, 0)`). Each is multiplied by `k = max(0.7, max(FIELD_X, FIELD_Y) / 28)` so the view still frames the plate at any size:

| Preset | Base position |
| --- | --- |
| Iso | `(30, 26, 34)` |
| Front | `(0, 16, 42)` |
| Back | `(0, 16, -42)` |
| Left | `(-42, 16, 0)` |
| Right | `(42, 16, 0)` |
| Top | `(0.01, 58, 0.01)` |

Preset changes tween for 0.65 s; user dragging cancels any active tween.

**Frame build (`F`)** computes a bounding box around all bricks, then places the camera diagonally above the centre at a distance derived from the build size, aimed slightly below the box centre. Empty builds fall back to the Iso view.

**Auto-orbit** toggles `controls.autoRotate` and highlights the button.

---

## 10. Builds, persistence, and storage schema

**Storage key:** `lego-kindergarten-v1`

**Schema:**

```json
{
  "version": 1,
  "activeId": "abc1234xyz",
  "builds": {
    "abc1234xyz": {
      "id": "abc1234xyz",
      "name": "First build",
      "field": { "x": 28, "y": 28 },
      "bricks": [
        { "shape": "4x2", "color": "red", "i": 10, "j": 10, "layer": 0, "rot": 0 }
      ],
      "createdAt": 1700000000000,
      "updatedAt": 1700000000000
    }
  },
  "customShapes": [
    { "key": "2x6", "w": 2, "d": 6 }
  ]
}
```

**Behaviour:**

- On first run, a `"First build"` is created automatically. If storage is unreadable or from another version, the app starts fresh.
- `ensureBuild()` restores the last active build, otherwise opens the most recent one, and makes sure it has a normalised `field` (default 28×28).
- Each build remembers its own `field` (`{ x, y }`, 4–64). The startup size gate is preselected to the active build's size.
- The size gate appears on every page load. Confirming a smaller size previews and then removes bricks that fall outside it (one toast reports the count); the app never silently deletes pieces.
- Opening (or deleting down to) a build with a different field rebuilds the world for that size before loading its bricks; New build inherits the current size; Copy keeps the source build's size.
- Build names are made unique on creation by appending `" 2"`, `" 3"`, and so on.
- Custom piece sizes live in `customShapes` and are rehydrated before builds load, so saved builds keep their custom bricks and the sizes remain in the Pieces grid.
- Every add/erase schedules a save 300 ms later (debounced). Save, switching builds, duplicating, importing, creating a new build, and closing the page also save immediately where relevant.
- If `localStorage` throws (blocked or full), the app warns once via a toast and continues without persistence.
- The builds modal lists builds newest-updated first. The active build row is highlighted.
- **Delete** is refused when only one build remains. Deleting the active build switches to the most recently updated remaining build.
- Undo/redo history is per session and resets when you switch or load a build.

---

## 11. JSON export and import

**Export** (Builds modal → Export JSON) downloads a file named after the sanitised build name (e.g. `My-Castle.json`) containing:

```json
{
  "app": "lego-kindergarten",
  "version": 1,
  "name": "My Castle",
  "field": { "x": 28, "y": 28 },
  "bricks": [
    { "shape": "4x2", "color": "red", "i": 10, "j": 10, "layer": 0, "rot": 0 },
    { "shape": "2x2", "color": "blue", "i": 4, "j": 4, "layer": 1, "rot": 1 }
  ],
  "exportedAt": "2026-12-13T18:00:00.000Z"
}
```

**Brick field meanings:**

| Field | Meaning |
| --- | --- |
| `shape` | One of `4x2`, `2x2`, `2x1`, `1x1`, `3x3` |
| `color` | One of the 12 colour keys |
| `i`, `j` | Lower-left grid cell on the build's plate (`0..field.x-1`, `0..field.y-1`) |
| `layer` | Vertical layer index, `0..160` |
| `rot` | `0` or `1` (rotated 90°) |

The optional top-level `field` records the baseplate size. When present it is normalised to `4..64` and applied (rebuilding the world) before bricks are validated, so an imported build keeps its own plate size. When absent, the current field is used.

**Import accepts either** a bare array of bricks or an object with a `bricks` array. Each entry is validated and normalised; invalid entries are skipped. If the file contains entries but none are valid, the import fails with a toast. Unknown shape keys of the form `NxM` (each dimension 1–28) are registered as new pieces automatically, so imported builds keep custom-size bricks and the new sizes appear in the Pieces grid. A valid import always creates a **new** build named from `name` (or `"Imported build"`), resets history, frames the camera, and closes the modal. The current build is saved first, so importing never destroys existing work.

---

## 12. Screenshot

The Screenshot button temporarily hides the ghost brick, stops any camera tween, renders one frame, and exports the WebGL canvas with `toDataURL('image/png')`. The file is named `<build-name>-<timestamp>.png`. `preserveDrawingBuffer: true` is required for `toDataURL` to return pixels. Only the 3D canvas is captured; HTML overlays (UI panels) are not included.

---

## 12b. PWA / offline

- `manifest.webmanifest` declares name, icons, `display: standalone`, and relative `start_url`/`scope` (`./`) so the folder works under a subpath.
- `sw.js` precaches the app shell (HTML/CSS/JS/manifest/icons + vendored Three.js modules) under a versioned cache name (`lego-playground-v1`). On activate it drops old caches and claims clients.
- Fetch strategy: cache-first for same-origin GET requests, with a network fill that refreshes the cache; navigation falls back to cached `index.html` when offline.
- Service workers require HTTPS or `localhost` (not `file://`). Bump the `CACHE` name when changing the app shell so installed/offline copies update cleanly.

## 13. UI and styling

`styles.css` implements a light, rounded "glass panel" interface:

- CSS variables for ink, muted text, cards, borders, accent red, shadows, radius.
- Top bar, inventory cards, stats pill, view bar, toasts, modal, and loader are all fixed overlays on top of a full-screen canvas.
- The inventory is 238 px wide on the left; the build name is editable inline; colour swatches show their actual LEGO colour.
- The Pieces card includes a W/H form that adds new sizes on the fly; shape previews shrink their dot grid so even 28×28 pieces fit inside a card.
- The loading overlay shows a bouncing brick and fades out after the scene starts. It stays hidden behind the startup size gate until you press **Start building**.
- The startup size gate is a centered card with four options (Small / Medium / Large / Custom), a live `W × D` custom entry, and a note that warns how many bricks would be trimmed. It is styled to match the rest of the glass UI.
- The canvas cursor is a crosshair, switching to a cell cursor in Erase mode (`body.tool-erase`).
- Responsive breakpoints:
  - `≤ 1050 px`: narrower inventory and buttons.
  - `≤ 820 px`: inventory becomes a bottom sheet (max-height 46vh), shape grid expands to 5 columns, hint and piece count hide, and the view bar/toasts move above the sheet.

---

## 14. Performance notes

- **Shared geometry:** only five merged brick geometries exist, no matter how many bricks are placed.
- **Shared materials:** one `MeshPhysicalMaterial` per colour.
- **Instancing:** the plate studs (`FIELD_X × FIELD_Y`, up to 4,096 at 64×64) and the fence posts are `InstancedMesh` objects.
- **Rebuild, not leak:** changing field size disposes the old world group's geometries and materials before building the new one.
- **Backface culling** is on by default; shadows are enabled only on objects that need them.
- **Pixel ratio cap** of 2 and a single animation loop keep GPU cost predictable.
- The history stores compact JSON snapshots rather than cloned meshes, and is capped at 80 entries.

Practical ceiling: hundreds to low thousands of bricks are comfortable on typical hardware; each brick still costs draw calls because they are individual meshes (not instanced). Layers are capped at 160.

---

## 15. Validation performed

The app was checked without relying on visual inspection:

- `node --check` on the module source: no syntax errors.
- Node test importing the actual vendored files: all five brick geometries merge successfully with `position`, `normal`, and `uv`; `RoomEnvironment` constructs correctly.
- Headless Chrome (SwiftShader) with DevTools Protocol automation:
  - Page boots, WebGL context exists, canvas is sized, loader is removed.
  - Scene renders (hundreds of distinct colours sampled from the framebuffer).
  - 5 shape cards, 12 swatches, 6 view buttons, 2 tools render.
  - Selecting 3×3 + red and clicking places a brick; undo → 0, redo → 1.
  - Screenshot downloads a real `data:image/png`.
  - Export produces valid JSON with the placed brick; import recreates a two-brick build as a new build.
  - Rename persists; Escape closes the modal; New build clears the scene; auto-orbit toggles; view preset changes the framebuffer.
  - Custom pieces: adding 2×6, rejecting 6×2 as a duplicate, rejecting decimals, persisting across reload, placing the new piece, and auto-registering a 3×4 shape from imported JSON all pass.
  - Baseplate size: the gate opens preselected to Medium; choosing Small sets the live field to 16×16 (256 studs), placement still works, and the size persists across reload; importing a 40×40 build applies a 1,600-stud plate; reopening and choosing Small warns that the out-of-bounds brick will be removed, then removes it and saves 16×16; choosing Custom 20×12 produces a 240-stud rectangular plate. Zero runtime errors throughout.
  - No uncaught exceptions or `console.error` output.
- Clean-room deploy check: the packaged deploy folder served from a fresh web root returns 200 for `index.html`, `app.js`, and all vendor modules; boot, scene render, and brick placement pass with no errors.

---

## 16. Known limits and ideas for extension

**Limits**

- Baseplate size is per build and chosen from 4×4 up to 64×64 studs; twelve colours; five built-in shapes, plus custom piece sizes up to 28×28.
- The size gate appears on every load; the active build's size is preselected, but you must confirm to start.
- Bricks can float or bridge gaps (no support/collision requirement beyond overlap).
- A brick occupies whole cells; there is no sub-stud offset or slope tile.
- Importing always creates a new build; it never merges or overwrites.
- Undo history does not survive a page reload or build switch.
- Clouds are randomised on each load.
- Screenshot captures the canvas only, not the UI.

**Common edits**

| Change | Where |
| --- | --- |
| Size presets or allowed field range | `SIZE_PRESETS`, `FIELD_MIN`/`FIELD_MAX` in `app.js` (and the gate buttons in `index.html`) |
| Brick height or stud look | `BRICK_H`, `BODY_H`, `STUD_R`, `STUD_H`, `GAP` |
| Add a shape | Use the Pieces W/H form (saved automatically); built-ins are defined in `SHAPES` |
| Add or recolour a brick colour | `COLORS` and `COLOR_ORDER` |
| Add a camera preset | `VIEW_BASE` and a matching `data-view` button in `index.html` |
| Change persistence key/version | `STORE_KEY` and the `version` checks |
| Scene decorations | `initStaticScene` (static: sky, lights, grass, clouds) or `buildWorld` plus `buildFence`, `addTrees`, `addSlide`, `addBalls`, `addBushes` |
| Max stack height | The `160` checks in `computePlacement` and `normalizeBrick`, plus history limits if needed |
| Autosave delay | `saveActiveSoon` (300 ms) |
| Undo depth | `snapshot()` (`past.length > 80`) |

---

## 17. Dependencies

- [Three.js](https://threejs.org/) r160 (`0.160.0`), including `OrbitControls`, `RoundedBoxGeometry`, `BufferGeometryUtils`, and `RoomEnvironment`.
- All assets are local. The only network requirement is the initial page load from your local HTTP server (or any static host).
- No frameworks, bundlers, or package manager are used at runtime.
