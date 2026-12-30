# Danny — stylized PC487 player character (Blender procedural source)

`danny_player.py` builds the whole scene from code in Blender 5.3 (headless, Cycles CPU):
geometry, procedural materials, warm-plaster editorial studio, lights, cameras, 17-bone rig,
bones weights, hero pose, compact game export and GLB validation. It is deterministic: all
random scatter uses fixed seeds.

## Likeness + design notes (from the 8 reference photos)

- **Face shape:** oval/oblong, tapered toward a medium chin; cheeks are full (especially in the
  smiling photo) but the jaw line and jaw corners stay defined under them. Not a round doll face.
- **Eyes/brows:** dark brown almond eyes, slightly hooded upper lids, relaxed and open with the
  irises centered toward the camera; thick near-black, fairly straight brows sitting low over the eyes.
- **Nose:** medium length, straight bridge with a soft, rounded tip and moderately broad alae
  (~4.6 cm across); checked against the side-profile photo so it is not oversized or long.
- **Mouth/facial hair:** medium lips with a warm, broad closed-lip smile (the earlier open-tooth
  test read like a ventriloquist dummy, so the final uses a natural friendly closed smile), a thin dark
  mustache resting on the upper lip, light chin/soul-patch scruff and sparse jaw scruff made from short
  hairs rooted into the skin (no floating dots).
- **Hair:** short thick dark brown/black crop with a heavy, uneven fringe swept slightly to his left,
  textured wavy top clumps and faded/short sides + sideburns (framed by the hood).
- **Skin/build:** warm light-medium tan/olive skin; athletic/stocky medium build with broad shoulders,
  thick arms and a strong neck. Upright relaxed posture.
- **Outfit:** the neon lime-green **"alien onesie"** (oversized hooded fleece jumpsuit, hood up
  with two springy **plush alien antennae** and round bulb tips on the crown, cream front zipper,
  ribbed cuffs/ankles/hem, baggy legs) from the street photo, with the requested alien antennae. Under it a charcoal
  crew-neck tee shows through the unzipped V; black sunglasses hang from the chest zip; black square
  watch on the left wrist; black/charcoal sneakers with cream midsoles and lime side stripes.
- **Prop:** his washed-black canvas backpack with brown leather patches, zipper pulls, buckles and
  padded straps, carried in the left hand by its top grab handle.
- **Smooth "GTA-style" face (rebuilt from scratch):** the final head is one clean analytic sculpted
  surface (144×104 quad grid, ~30k tris) — an oval skull displaced by smooth Gaussian fields for jaw
  width, cheekbone planes, smiling cheek pads, eye sockets, brow ridge, muzzle, chin, and an integrated
  straight nose with a rounded tip and alae. No voxel-blob lumps. Eyes (sclera, layered brown iris,
  pupil, glint), almond lids, lashes, thick brows, closed-smile lips, mustache, goatee, wavy fringe
  and hood are crisp separate pieces layered on that smooth head. The earlier blob-built, narrow/stern
  face and toothy "puppet" smile were rejected in preview iterations.
- **Studio:** warm plaster wall, terracotta arched wall panel with cream inner arch and botanical
  line art (inspired by the arch/plant light in his photos), warm oak floor, large potted plant,
  soft warm key / cool fill / warm rim area lights, AgX (`AgX - Punchy`) + OpenImageDenoise.
  The arch sits fully in frame on the left of the full-body shot; the potted plant balances the right.

## Deliverables

| File | Description |
| --- | --- |
| `pc487/blender/danny_player.py` | deterministic bpy source (geometry, materials, rig, studio, export) |
| `pc487/blender/renders/danny/danny_portrait.png` | 760×950 portrait, 18 samples |
| `pc487/blender/renders/danny/danny_fullbody.png` | 760×950 full-body hero shot, 18 samples |
| `pc487/blender/renders/danny/danny_gamecheck.png` | quick A-pose check render of the consolidated game scene |
| `pc487/blender/danny_player.blend` | high-res rigged source scene (A-pose bind, rich procedural materials, studio) |
| `pc487/blender/danny_player_game.blend` | compact game scene (rig + 2 skinned vertex-colored meshes, no studio; ~780 KB) |
| `pc487/assets/models/danny_player.glb` | gameplay-ready GLB (A-pose, Y-up, 2 skinned meshes, 1 skin, vertex colors) |
| `pc487/assets/models/danny_player.meta.json` | tri counts, bone list, weight/deform checks, GLB validation |

## Run

```bash
# quick previews: 520x650, 8 samples, ~40-50 s each, written to renders/danny/preview_*.png
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --preview

# single final view (760x950, 18 samples)
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --portrait
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --full

# full pipeline from scratch: both finals -> high-res .blend -> game .blend -> GLB + meta -> game check render
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --all

# export / re-check only (fresh build, no finals)
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --export-glb
~/.local/bin/blender -b --python pc487/blender/danny_player.py -- --check-rig
```

With no arguments the script runs `--preview`. Preview PNGs are not committed.

## PC487 Babylon.js gameplay integration

Danny is the live PC487 player character. The browser loads `pc487/assets/models/danny_player.glb`
at runtime through `pc487/src/engine/dannyPlayerModel.js`:

- finds `Danny_Character` (skinned) and hides the baked `Danny_Pistol` backpack prop because PC487
  equips its own pistol/AK/stick/rock meshes in the player's right hand;
- builds joint handles for the 17 PC487 bone names and drives them with the shared world-space
  controller used by `player.js` (idle breathing, walk/run stride, jump, over-the-shoulder aim,
  recoil/shoot, crouch + hips drop, cutscene lying/dazed, first-person body hide);
- keeps the existing `rightHandSocket` synced to `handR`, and tunes the PBR vertex-color material
  for the game's outdoor lighting;
- falls back to `cousin_player.glb`, then the procedural humanoid, if the Danny GLB cannot load.

Live Chromium checks against `python3 -m http.server 8000` → `http://localhost:8000/pc487/?smoke`
confirmed `modelSource === "danny_glb"`, the backpack prop disabled, the pistol parented to
`playerRightHandSocket`, and correct walk/aim/shoot/crouch/first-person deformation with no console
errors. The GLB stays at the compact gameplay budget (26k-tri Character + 1.1k-tri hidden prop,
0.917 MB, one material, one skin) and needs no runtime simplification.

## Rig

Armature: `DannyPlayerRig` — **17 bones**, exact PC487 names:

`hips`, `spine`, `chest`, `neck`, `head`, `upperArmL`, `upperArmR`, `forearmL`, `forearmR`,
`handL`, `handR`, `thighL`, `thighR`, `shinL`, `shinR`, `footL`, `footR`

- Character height is ~1.88 m to the hood crown and ~2.06 m to the antenna tips.
- Bind/rest pose is an **A-pose** (arms ~35° from the body, feet slightly apart, facing -Y in Blender /
  +Z forward Y-up in glTF), built from the start so the GLB needs no re-binding.
- All 583 source parts are weighted procedurally. Smooth head/face/hair/hood + antennae → `head`; neck → `neck`;
  torso/onesie hem/tee V/zipper/sunglasses → height blends across `hips`/`spine`/`chest`; sleeves and
  shoulder caps → `upperArm` with `chest` shoulder falloff and smooth elbow blend to `forearm`;
  wrists → `forearm`/`hand`; hands and fingers → `hand`; watch → `forearmL`; backpack → `handL`;
  hips/waistband/pelvis → `hips`; legs/cuffs → smooth `thigh`/`shin`/`foot` blends; shoes → `foot`.
- `--check-rig` and `--export-glb` rotate a bone and measure the evaluated mesh vertices to prove
  that the skin actually deforms (handL, backpack and legL movement is printed and stored in the meta JSON).
- Hero renders use a temporary pose (left arm bent forward presenting the backpack, right arm relaxed,
  small chest/head turn) that is cleared before saving the source `.blend`, game `.blend` and GLB, so
  every saved artifact remains in the A-pose bind.

## Compact game export

`--export-glb` / `--all` decimates and merges the character into **2 skinned meshes sharing one armature**:

| Mesh | Contents | Target | Final tris |
| --- | --- | --- | --- |
| `Danny_Character` | body + face + hair + onesie + shoes merged (Body 8,296 + Clothes 8,499 + Hair 9,500 in the `.blend`) | ~25k | **25,981** (GLB) / 26,295 (blend) |
| `Danny_Pistol` | hideable `handL` prop slot: washed-black canvas backpack (no firearm appears in his photos) | ~1.1k | **1,080** |
| **Total** | one skin, 17 joints, 20 glTF nodes (17 bones + armature + 2 mesh nodes), 1 material | <30k, <2 MB | **27,061 tris, 0.917 MB** |

- The prop mesh is named `Danny_Pistol` to match the PC487 two-mesh convention; it is Danny's
  backpack prop, skinned 100% to `handL` and can be hidden by the game.
- Decimation is per source group before the final Character join. The first game pass tore the hood
  into strings because every thin shell/ring was crushed independently; the shipped allocator gives
  floor budgets to thin critical parts (hood shell/rim/seam/lining, antennae, tee V, hem, zipper,
  eyes, lips, hands) and spreads the remaining reduction proportionally, then trims the joined group
  only if it overshoots. Body 42,588 → 8,296, Clothes 38,230 → 8,499, Hair 36,462 → 9,500,
  Prop 4,628 → 1,080; Character 117,280 → 26,295 in the blend (the GLB drops 314 degenerate triangles
  from the Character on export, giving 25,981).
- Every material's base color is baked into a linear `Col` (`CORNER`, `FLOAT_COLOR`) color attribute;
  all slots are replaced by one shared vertex-color material (`Danny_VertexColor`) → 1 primitive per mesh.
- GLB export uses `export_vertex_color='ACTIVE'`, `export_active_vertex_color_when_no_material=True`,
  `export_skins=True`, `export_yup=True`, `export_animations=False`, `use_selection=True`.
- The exporter's JSON chunk is parsed back and asserted (2 meshes, 1 skin with 17 joints, 1 material,
  1 primitive per mesh, COLOR_0, JOINTS_0/WEIGHTS_0, triangle count, size); results go into
  `danny_player.meta.json`.
- Weight check on the consolidated GLB source: `Danny_Character` 14,329 verts / `Danny_Pistol` 588 verts,
  zero unweighted, zero non-normalized, zero unknown vertex groups. Deform test (rotate `forearmL` 35°,
  rotate `thighL` 25°, then reset): `handL` moves 0.193 m, the backpack moves 0.411 m, `legL` moves 0.319 m.
- `danny_gamecheck.png` is rendered at 600×750 / 12 samples from the consolidated game scene after
  the game `.blend` is saved; it shows the A-pose, vertex colors, hood, antennae, zipper, tee V,
  backpack, watch and sneakers all intact.

## Status / notes

- Final tri counts, GLB node/material counts and deform-test numbers are recorded in
  `pc487/assets/models/danny_player.meta.json` after the final `--all` run.
- Known visual notes: the style is a smooth, clean GTA-style collectible 3D likeness rather than a
  photoreal scan; the closed-lip smile is a friendlier stylized choice than the open-tooth grins in
  some photos. The alien hood is intentionally oversized and the antennae are an added request
  (they are not visible in the reference photos). The backpack is the photo prop; no firearm appears
  in Danny's photos, but the hideable handL slot keeps the pipeline-mandated `Danny_Pistol` name.
- External game code does not currently load `danny_player.glb` (the existing `cousin_player.glb`
  and `pc487/assets/models/player.glb` are separate); this drop provides the standalone model,
  metadata, source scene and renders.
