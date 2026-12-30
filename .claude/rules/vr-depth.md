---
paths:
  - "src/systems/**/*.ts"
  - "src/scene-assets/**/*.ts"
  - "public/ui/**"
  - "public/scenes/**"
---

# No depth clashes

For anything you draw, place or move in VR, what covers what must agree with how far away each thing is. Two kinds of clash break this.

**Something further away drawn over something nearer.** Each eye sees the depth from the angle between the two views, so a menu 1.3 m away painted over a table edge 0.8 m away strains the eyes. Screenshots look fine, because they are flat.

- Give a panel, sign or label a place where nothing solid comes between it and the player's eyes, and where it doesn't pass through anything. Check from sitting and standing eye height, and from every place the player can stand. A set distance ahead of the head is not enough: seated, it can end up inside the table.
- Prefer a fixed place in the world over one that follows the head.
- The menus stand in the empty air over the table, with the depth test on in VR ([docs/start-and-menu.md](../../docs/start-and-menu.md#where-the-menus-stand)). Keep that air clear when adding to the room, and stand a new panel there with `PanelUi.stand`.
- Don't use `depthTest: false` or a high `renderOrder` to hide an overlap. Move the thing instead. Hands and held objects nearer than a panel must show in front of it.
- Drawing over the world is right only when nothing nearer can be covered (a fade to black over the whole view), or for a mark at the same depth as what it is drawn on (the pointer's dot on a panel). Say which in a comment beside it.

**Two surfaces at almost the same depth (z-fighting).** Faces of different colours that face the same way flicker unless they are at least 3 mm apart near the player, or 8 mm out in the world. Add every new model to `test/z-fighting.test.ts` ([docs/testing.md](../../docs/testing.md#z-fighting)).

Before you finish, work out the distances from the eye to the new thing and to whatever is in front of or behind it, and put a look at it from sitting and standing in the headset check. The emulator can't show either clash reliably.
