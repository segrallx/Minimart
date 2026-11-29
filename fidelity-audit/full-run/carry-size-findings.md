# Carry, trolley and package geometry audit

2026-11-29. Original APK 1.89.5 supplies numeric parameters. Reference video supplies pose/context checks. This audit does not claim browser verification; the main workstream owns the current Cocos build and browser playthrough.

## Confirmed defect and fix

The trolley asset correctly contains its original full attachment transform in its vertices. Its normalized-customer-root matrix is yaw 180 degrees plus translation `(0,0,3.5)`. `RenderableFactory.accessory('trolley')` previously returned an identity node containing those baked vertices. At normal scale that is correct, but `CheckoutRenderer` shrank the identity root during closing, so the whole basket contracted around the character origin and slid through the character.

Original `CustomerAgentController.PickUpBox` at `0x206fa10` obtains the trolley Transform; `0x206fa60` calls DOScale to Vector3.zero for `0.20000000298023224` seconds. The actual source trolley is Transform 9170, local agent position `(0,0,3)`. Its normalized-model pivot is `(0,0,3.5)` because StickmanParent is offset by -0.5. The DOScale therefore holds that forward pivot fixed. No explicit ease override is applied; DOTween's original default is OutQuad=6.

The factory now places the returned root at the original attachment TRS and gives the geometry a static inverse-attachment child. Every original vertex is unchanged at scale1. During closing the geometry follows `pivot + scale * (bakedVertex - pivot)`, staying forward of the character. Closing scale now uses original OutQuad instead of linear: halfway through the .2-second shrink, scale is .25. This does not change cart size, role proportions, goods, economy, timing or cart slots.

## Source verification

`audit-carry-geometry.py` reads the original Unity assets directly and emits `carry-geometry-evidence.json`.

| Asset | Comparison with original APK |
|---|---|
| Trolley mesh25 and original relative TRS | Maximum vertex error 0.0000049931 units; dimensions 4.00423 × 2.85482 × 4.39985; source geometry was already correct |
| Open PackagingBasket mesh910 with prefab-child TRS | Maximum vertex error 0.0000004985 units |
| Sealed PackagingBasket mesh538 with prefab-child TRS | Maximum vertex error 0.0000004996 units |
| Input_Item generic product prefab root | Original position0, identity rotation, scale1; MeshFilter and MeshRenderer are directly on the root |
| Player carry slot | Normalized-model `(0,2.3,1.35)`, original stack height1.2999999523 |
| Customer cart cargo | Original four slots x±.750001, y1.64, z2.690003 / 4.110003; layer increment1.5 |
| Customer sealed package slot | Original normalized-model `(-.450001,2.15,1.86)` plus original yaw90 relative to the body |

`carry-size-native.txt` records source `SwapBox`, `PickUpBox`, `Awake` and `Start` ARM64 methods. `SwapBox` only switches the original open/sealed GameObjects and hides products. The checkout spawn explicitly detaches the package and animates absolute world scale1 (`0x206f850–864`). Pickup reparents with worldPositionStays=true and follows the original local path to BoxSlot zero. There is no pickup shrink-to-small tween. Consequently this change does not reduce the original package or shift the original hand/cargo slots on a visual guess.

The package geometry is wider after rotating into its carrying orientation, and hands intentionally contact/overlap the gripping surface. Body/cart hand contact and projection overlap alone do not establish an incorrect size. Any remaining reported package intersection needs a current-renderer side view compared with these exact original endpoints; changing dimensions without that evidence would diverge from APK parameters.

## Video cross-check

See `carry-video-observations.md` and original frames `carry-video/0195.jpg`, `0255.jpg`, `0645.jpg`, `1275.jpg`, plus the 191–195-second 4fps contact sheet. The cyan player carries a high stack of individual goods; the sealed multicolor package is carried by a customer. Empty/full carts retain their basket ahead of the handle, and the package rotates between checkout and customer carry. No video-derived size multiplier was introduced.

## Verification

31 renderer/animation/checkout/cash/layout regressions pass, including 3 new `test-carry-geometry.mjs` cases. These verify all trolley vertices at scale1, every vertex through five closing scales around the correct fixed pivot, original source package/product geometry, and original hand/four-cart-slot layer heights. Existing fixed-duration .1 normal/.25 cashier transitions remain unchanged. Real browser visual verification remains with the main workstream.

## Actual HTML side-view follow-up

The main workstream captured `fidelity-audit/editor/actions/packageSide.jpg` from the actual rebuilt Chrome HTML: ordinary customer15 carrying the sealed package, camera temporarily moved to its side. This audit read that image without taking over the browser. The torso is visibly behind the package and separated from its rear lower surface; hands support the lower/rear edge. The lid reaches the face/hat region. Reference video 195/255 seconds also places the carried lid beside the customer's face and obscures parts of the front arms, so lid/face proximity is not evidence for a smaller box.

The possible half-unit normalization error was checked explicitly: body model and BoxSlot are both children of StickmanParent. Its local -0.5 offset cancels in `inverse(modelWorld) × slotWorld`; it must not be added again to the package. The trolley is outside StickmanParent and therefore correctly has a normalized 3.5 pivot, unlike the package slot.

`audit-package-body-boundary.py` places the exact original sealed mesh at the exact original normalized BoxSlot and checks original customer Carry poses against its actual triangles using ray parity. Head vertices are identified by majority original `mixamorig:Head` skin weight, not merely a rectangular body bound. The native resource data itself contains a small intersection: 6–11 head vertices across 41 idle-carry frames and 13–22 across 8 run-carry frames lie inside the closed package surface. This is a source-pose geometric contact/intersection, not a collision simulation or an assertion that every silhouette overlap is penetration. Exact per-frame counts and example positions are in `package-body-boundary.json`.

The package in the HTML side image is therefore consistent with the original large carried package, including its face-side proximity. No additional translation, scale reduction or source change was applied after this follow-up. The corrected trolley shrinking pivot remains the confirmed implementation defect fixed by this workstream.
