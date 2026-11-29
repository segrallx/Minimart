# Cocos rendering composition and authored layout

Updated: 2026-11-29. Simulation rules and Editor authoring are separate modules owned by the core and authoring workstreams.

## Entry point and responsibilities

`SceneView(parent, bindings?)` assembles renderers and schedules one frame. It does not define gameplay rules, facility prices or a second level layout. The legacy diagnostic getters delegate to their owning renderer.

```mermaid
flowchart TD
    SceneView --> RenderAssets
    SceneView --> RenderSpace
    SceneView --> StaticSceneRenderer
    SceneView --> PropRenderer
    SceneView --> StockRenderer
    SceneView --> ActorRenderer
    SceneView --> CheckoutRenderer
    SceneView --> CashRenderer
    SceneView --> MarkerRenderer
    SceneView --> PuffRenderer
    RenderAssets --> RenderableFactory
    RenderableFactory --> ActorRenderer
    RenderableFactory --> StockRenderer
    RenderableFactory --> CheckoutRenderer
```

| Module | Responsibility |
|---|---|
| RenderAssets | Shared APK JSON, textures, material instances, primitive/static meshes and their ownership |
| RenderableFactory | Product/accessory/package instances using shared resources |
| RenderSpace | Original render-world → authored facility delta parents, cached per level-definition reference |
| StaticSceneRenderer | Persistent Editor native MeshRenderers and static visibility; runtime fallback only when a binding is absent |
| PropRenderer | Original nonuniform sampled crop/animal/machine animation; fixed dynamic meshes |
| ActorRenderer | Character pose interpolation, outfit/UV variant, facing, carry and package instance |
| StockRenderer | Original product/output/input slots, with the oven's original flour/egg groups |
| CheckoutRenderer | Original box states, LIFO overlapping item flights, pickup, cash-flight presentation |
| CashRenderer | One body/outline group per cashier/material, Uint32 geometry and stable buffer capacities |
| MarkerRenderer | Distinct construction/hire anchors; runtime pulse child preserves Editor TRS |
| PuffRenderer | Fixed 32-node original-mesh feedback pool |

`RenderPrimitives` contains the shared Cocos material/geometry helpers. `AnimatedMesh` updates fixed GPU meshes rather than swapping one mesh per baked frame.

## Editor binding contract

`RenderSceneBindings` is structural; rendering does not import authoring components or require a scene singleton.

```ts
new SceneView(runtimeComponent.node, levelAuthoring);
// LevelAuthoring implements:
getSourceNode(sourcePath): Node | null;
getSourceBindings?(): { node, sourcePath, sourceIndex }[];
getFacilityNode?(id): Node | null;
getFacilityDelta?(id): Mat4;
getMarkerNode?(id, kind?: 'build' | 'hire'): Node | null;
```

Ground uses sourcePath `__originalGround`. Source nodes contain native meshes with the same primitive order, UV and precomputed vertex colors as the runtime APK geometry. Static rendering keeps their native mesh and authored node TRS; it applies the original runtime materials and adds only the required silhouette children. Destroying runtime rendering restores the Editor materials and leaves authored nodes intact.

Construction and hiring can share a gameplay ID. Renderer map keys are `id` and `job:id`; the authoring lookup also receives the kind. The Editor parent owns position, rotation, scale and height. Only the separate runtime visual child pulses.

## Coordinate ownership

Let D be the column-major `facilityTransforms[id]` matrix: original render-world `(x,y,-logicalZ)` → authored render-world.

- Static native source nodes already live in the authored Editor hierarchy. Do not reset them to JSON transforms.
- Original resource product slots live under a D parent, so translation, rotation and scale apply once.
- Animated props bind each original renderer topology to its persistent source leaf. If S is the original source-world TRS and E is the authored leaf-world matrix, baked positions receive E × inverse(S). Three static inverse-scale/rotation/translation nodes retain the exact inverse even with nonuniform scaling; there is no per-frame matrix inversion. Thus both the facility wrapper and independent leaf translation/rotation/scale edits work. A missing source binding falls back to the facility D parent.
- Animated source leaves stay active as transform parents. Only the original static MeshRenderer and runtime static silhouette are hidden; unrelated locator children and chicken nests retain their visibility.
- Actors use Game's already-resolved world points directly; their Y is respected when supplied.
- Cash XYZ and cash output slots are already resolved by Game. CashRenderer converts those points with inverse(D) before using its D parent. Paper geometry therefore adopts facility rotation/scale while the monetary position is not translated twice.
- Cash landing uses `station.cashStackStep`, which core derives from the full matrix, including a rotated/scaled stack axis.
- Checkout uses the transformed original counter anchor and original prefab meshes. Native checkout detaches its box and scales to world1, so the slot's scale is not multiplied into the intrinsic basket size. Pickup endpoints remain the actor's original BoxSlot.
- Spawn points, initial cash and construction/hire anchors are independent authored points, not automatically transformed a second time by a facility matrix.

The runtime visual root is a world-identity child of the scene. A moved Level authoring root is represented by compiled matrices/points; it is not also inherited through the runtime root.

Layout is compiled once for a preview/build. `RenderSpace.refresh` returns immediately for the same level-definition reference. It does not repeatedly scan every component or decompose 31 matrices on the animation hot path. Save Editor edits and restart the preview to apply a new definition.

## Existing interfaces and interaction extension points

Diagnostics remain available through SceneView: `actors`, `stock`, `markers`, `sourceNodes`, `props`, `puffs`, `cashBatches`, `cashBillCount`, `cashFlightNotes`, `checkoutVisuals`, `slots`, `presentation`, original geometry/material maps and source-point helpers.

A separate interaction transfer renderer can use:

- `assets` for immutable original data and `factory.product(id)` / `factory.accessory('cash')` for native models.
- `space.root` for transient world-space instances.
- `actorRenderer.actors` and each actor's `node`/`carry.children` for current rendered carry transforms.
- `stockRenderer.stock` for current authored product-slot nodes.
- `feedback(event)` before the normal sync for source-transform capture.
- A post-sync step to hide the new destination carry/stock visual until the object flight reaches it; this must not modify Game inventory or economy.

No fabricated pickup/place/cash bone clip was added. The original normal five clips and nonuniform animation timestamps remain the source of character motion.

## Validation

Renderer-related regression suite: 28 tests plus the 2000-emission puff pool check passed after refactoring and the animated-leaf binding fix.

`gameplay/test-rendering-layout.mjs` adds five checks using a Cocos API harness and real APK resource data:

1. Native Editor mesh identity and authored translation/rotation/scale survive runtime initialization.
2. World-baked animations and original stock slots receive a matrix with translation, 90-degree rotation and nonuniform scale once; actor Game points are not transformed again.
3. Resolved cash vertices, stack axes and 32-bit indices stay correct, unchanged cash does not upload, and 60 animation frames make no additional binding scans.
4. Checkout anchors follow the authored facility and construction/hire markers remain distinct without overwriting author height or scale.
5. Runtime teardown restores Editor material references without destroying the native source node or mesh.

`gameplay/test-prop-authoring.mjs` additionally covers general facility/leaf transforms with nonuniform original and authored scales, an independent animated-leaf edit after initialization, untouched locator children, native renderer restoration, and default-layout cancellation back to the exact original baked pose.

The harness verifies geometry, coordinate and ownership logic; it is not a real GPU/browser performance measurement. The main workstream performs the actual Editor-save → build → browser verification.
