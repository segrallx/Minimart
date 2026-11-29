# Carry / trolley reference-video observations

Source: `/Users/yikangzhuo/Downloads/MINIMART(1).mp4`, 1180×1080, 32 minutes. Read-only review; no browser or product-source modifications. APK remains the authority for numeric transforms and sizes. Video pixel ratios below are orientation-dependent sanity checks, not substitute world units.

| Video time | Evidence frame | Visible reference behavior |
|---|---|---|
| 03:15 (195s) | `carry-video/0195.jpg` | Gray-cap yellow customer left of checkout carries the sealed multicolor-striped packaging box; cyan player is behind the till with no box. Box projects forward of the customer's torso; it does not replace or enclose the body. Its visible short width is about 1.3 head widths in this orientation. Purple customer at till has a trolley: hands touch its near handle; the rectangular basket is in front, distinct from the torso. Upper empty trolley at tomato shelf is also clearly forward of its customer. |
| 04:15 (255s) | `carry-video/0255.jpg` | A second clear sealed-box carry, again a gray-cap yellow customer left of checkout. Box is held at forearm/chest height and extends ahead; hands/body remain visible on the near side. Yellow customer to the right pushes a partly filled trolley. Green customer near eggs holds one egg directly in front of hands, without cart or package. |
| 10:45 (645s) | `carry-video/0645.jpg` | Best empty-cart side view at left entrance: basket lies in front of yellow customer, handle runs between basket and hands, wheels remain under the basket, and body is behind the handle. Basket projected width is roughly 1.5–1.7 head widths, not a giant body-spanning tray. At checkout, a full cart has mixed eggs and tomato in separate basket positions, not a single hand stack. Cyan player carries tomatoes in a tall vertical stack ahead of the body. |
| 21:15 (1275s) | `carry-video/1275.jpg` | Cyan player carrying a MAX-height tomato column while supplying a machine. Stack is narrowly above/in front of the hands and head, with its center ahead of the torso; it is not a cardboard box. Neighboring shoppers show trolley variants of orientation and visible basket contents. |

`carry-video/0191-0195-contact.jpg` is a 4fps, row-major contact sheet: first frame 191.000s, then +0.250s per cell. Open packaging appears on counter around 191.5s; products pack into it; it seals around 193s; between approximately 193.5 and 194.25s it leaves the counter and rotates/moves to the customer's carrying pose, then the customer exits. Frame times are approximate to 0.25s from this sheet. The reference does not show a permanent tiny box or a box fixed in the middle of the chest during this sequence.

## Implications for APK audit

- “Player box” should be separated into **cyan player product stack** and **gray-hat customer sealed package**. Both appear in the video, with different attachments and geometry.
- Validate cart mesh's baked root transform plus its handle position before adding a runtime offset or scale. An extra translation would separate the handle from the original carrying hands; double baked transform could move the basket through the body.
- Preserve original cart dimensions and four basket slots. Empty and loaded carts should share the same basket-to-customer pose.
- Validate package prefab-root orientation/scale separately from its child mesh and the customer's BoxSlot. The source sequence visibly changes its orientation between countertop and carried endpoint.
- This review establishes visual targets; it cannot prove runtime collision or a specific transform bug without current-renderer geometry comparison. No claim that all apparent overlap is erroneous: hands must meet the handle/held object, and tall player stacks can overlap the head in projection.
