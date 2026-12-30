# Christian — PC487 player character (Blender 5.3 procedural source)

`christian_player.py` builds the whole scene from code (Blender 5.3, headless, Cycles CPU):
materials, geometry, studio, lights, cameras, the 17-bone rig, procedural weights, hero-pose renders,
a decimated two-mesh game scene, GLB export/validation, and A-pose + bent-limb game-blend check
renders. All random scatter uses fixed seeds, so the script is deterministic.

Christian is the default playable character in PC487. He is wired in through
`pc487/src/engine/christianPlayerModel.js` and is the first entry in `PLAYER_CHARACTERS` in
`pc487/src/engine/player.js`. Danny and Benji (the cousin model) remain playable via the `PC:` HUD
button / `P` key, and are also automatic fallbacks if `christian_player.glb` is missing or invalid.

## Likeness + design notes (from the reference photos + requested frog hat)

- **Face shape:** oval face with a broad, friendly jaw, full smiling cheek pads, defined cheekbones and
  a strong rounded chin with a subtle cleft. Not a round doll face and not a long narrow mask.
- **Nose:** this was the main iteration fix — the first pass read as almost flat under soft light.
  The final head has a separate smooth sculpted nose loft (narrow straight bridge, rounded bulb tip,
  distinct alae, forward projection, dark nostrils tucked underneath) so it reads in front and 3/4
  views and carves a real shadow.
- **Eyes/brows:** open almond eyes with hazel-green layered irises (dark olive outer, muted green-hazel
  mid, warm inner), soft eyelids/lash line and thick, neat dark brows sitting clearly above the frame.
- **Mouth/facial hair:** warm friendly closed-lip smile with medium lips, gently lifted corners; clean
  shaven (no dots or hair strands). The closed-lip smile is a deliberate stylized choice over the
  wide open-tooth selfies so the game face never reads uncanny at distance.
- **Glasses:** black browline "Clubmaster" frames — black acetate upper rim, thin silver lower rims,
  silver keyhole bridge, silver temples with black tips, end-piece rivets and nose pads. Lenses are
  intentionally lensless (opaque vertex-color pipeline, no alpha/glass material).
- **Hair:** dark brown/black, short faded sides and sideburns, thick swept fringe/temple locks peeking
  out under the hat brim, soft nape hair. Rounded clumps only — no camera-blocking spikes.
- **Frog bucket hat (signature piece requested by the user):** leaf-green cotton twill crown and
  downward-sloping brim with topstitch rings and panel seams, black stitched frog smile with star
  stitch ends, and two frog-eye bumps with white felt discs, stitched rims and black multi-point star
  pupils.
- **Skin/build/posture:** warm light-medium olive/tan skin, relaxed athletic-medium build and posture,
  broad hoodie shoulders, relaxed A-pose bind.
- **Outfit (photo 4, with the requested frog hat):**
  - oversized golden-tan fleece hoodie: hood down in a single leaf-shaped pouch on the upper back,
    ribbed collar/hem/cuffs, kangaroo pocket with angled welt openings, cream drawstrings, and a
    retro stacked concentric "sun rings" chest print (purple/pink/orange/yellow/teal) with wrapped
    script words *tune in / make / whole / times*;
  - slate-blue over-ear headphones resting around the neck (dark cushions, blue cups, subtle ring +
    center badge, slim headband);
  - baggy olive-grey cargo trousers with low-profile outer-thigh pockets, knee fold and elastic cuffs;
  - chunky grey/cream sneakers with thick gum/cream soles, suede + mesh panels, blue-grey accents,
    heel tabs and crisp laces;
  - thin silver chain at the neckline and a small coral-red bead bracelet with gold beads on the left
    wrist.
- **Studio:** warm cream plaster, large sage-green arch with cream inner arch and simple botanical
  line art, woven oval rug, oak floor, potted rubber plant on the right, small oak side table with
  stacked books and a tiny ceramic frog on the left. Soft warm key / cool fill / warm rim area lights,
  AgX (`AgX - Punchy`), Cycles CPU + OpenImageDenoise.

## Deliverables

| File | Description |
| --- | --- |
| `pc487/blender/christian_player.py` | deterministic bpy source (geometry, materials, rig, weights, studio, renders, export, QA) |
| `pc487/blender/renders/christian/christian_portrait.png` | 760×950 portrait, 18 samples (A-pose based hero portrait pose) |
| `pc487/blender/renders/christian/christian_fullbody.png` | 760×950 full-body hero shot, 18 samples |
| `pc487/blender/renders/christian/christian_game_apose.png` | 460×575 A-pose check rendered from the consolidated game scene, 8 samples |
| `pc487/blender/renders/christian/christian_game_pose.png` | 460×575 bent-limb/posed check rendered from the consolidated game scene, 8 samples |
| `pc487/blender/renders/christian/gameplay/*.png` | live kiosk screenshots (spawn/front, back hood, aim, crouch, jump, AK, first-person, cutscene lying, vehicle, respawn) |
| `pc487/blender/christian_player.blend` | high-res rigged source scene (studio + 17-bone rig + weighted parts + hidden pistol prop) |
| `pc487/blender/christian_player_game.blend` | compact game scene (rig + 2 skinned vertex-colored meshes, no studio/camera/lights) |
| `pc487/assets/models/christian_player.glb` | gameplay GLB (A-pose, Y-up, +Z forward, 2 skinned meshes, 1 skin, 17 joints, COLOR_0) |
| `pc487/assets/models/christian_player.meta.json` | tri counts, bones, weight stats, deform test, GLB validation, QA notes |
| `pc487/src/engine/christianPlayerModel.js` | Babylon loader + 17-joint pose controller adapter + weapon socket/mount calibration |

## Run

```bash
# quick previews: 520x650, 8 samples -> renders/christian/preview_*.png (not committed)
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --preview
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --preview-portrait
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --preview-full

# single final view(s) and/or save the high-res A-pose source blend
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --portrait
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --full
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --finals
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --portrait --full --save-highres

# full pipeline from scratch: finals -> high-res .blend -> game .blend -> GLB + meta -> game checks
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --all

# rebuild/export only (no finals): game .blend, GLB, meta, A-pose + posed game checks
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --export-glb

# rig/deform check only (still builds the source scene, renders nothing)
~/.local/bin/blender -b --python pc487/blender/christian_player.py -- --check-rig
```

With no arguments the script runs `--preview`. Preview PNGs, `.blend1` backups and `__pycache__` are
not committed.

## Rig

Armature: `ChristianPlayerRig` — **17 bones**, exact PC487 names:

`hips`, `spine`, `chest`, `neck`, `head`, `upperArmL`, `forearmL`, `handL`,
`upperArmR`, `forearmR`, `handR`, `thighL`, `shinL`, `footL`, `thighR`, `shinR`, `footR`

- Bind/rest pose is a **relaxed A-pose** authored directly (arms down/out ~30°, feet slightly apart,
  soles at z=0, facing -Y in Blender → +Z forward in glTF/Babylon, left = +X, right hand = `handR`).
  No hero-pose rebinding step is used.
- Heights: nominal hip joint ~0.90 m, shoulder joint ~1.42 m, eye line ~1.645 m, head height ~0.245 m,
  hair cap top ~1.80 m, hat crown top ~1.88 m, frog-eye tips ~1.918 m. Runtime wraps the GLB in an
  inner pivot at **1.06×**, giving a top-of-hat height of **~2.03 m** (head/hair ~1.91 m) with soles on
  y=0; close to `PLAYER_HEIGHT = 2` in `player.js`. At 1.03× top of hat is ~1.98 m.
- Weighting rules (all procedural, every vertex weighted, max 4 influences, normalized):
  head/face/eyes/glasses/hair/hat/frog eyes → `head`; neck → `neck`; hood roll + headphone band →
  `chest`/`neck`; hoodie torso/pocket/print/drawstrings/necklace/back hood → height blends over
  `hips`/`spine`/`chest`; headphone cups → `chest`; sleeves → `chest`→`upperArm`→`forearm` blends by
  arm parameter; cuffs/gathers → `forearm`; wrists → `forearm`/`hand`; palms/fingers/thumbs → `hand`;
  bracelet → `forearmL`/`handL`; pants pelvis/waistband/fly → `hips`; pants legs/seams/cuffs/cargo →
  `thigh`/`shin` (+ small `foot` blend at cuff + `hips` blend at hip top); sneakers → `foot`; hidden
  pistol prop → `handR`.
- Source weights are checked on the console blend; the consolidated meshes are re-normalized/limited
  to ≤4 influences after decimation. Final check:
  - `Christian_Character`: 13,364 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 3 influences.
  - `Christian_Pistol`: 470 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 1 influence.
- Deform test (pose, evaluate mesh, reset): `handR` forearm bend moves hand 0.224 m; `thighL` lift
  moves left shoe 0.506 m; `head` turn moves hat 0.056 m. Game checks confirm shoulders, elbows, hips,
  knees, neck and face survive decimation.

## Compact game export

`--export-glb` / `--all` applies non-armature modifiers, detaches from the rig, bakes transforms,
bakes every part's source material base color into a linear `FLOAT_COLOR` **CORNER** attribute `Col`,
decimates by budgeted groups, joins them, and re-attaches exactly **2 skinned meshes sharing one
armature**:

| Mesh | Contents | Source tris | Final tris (blend) | GLB tris | Materials |
| --- | --- | ---: | ---: | ---: | --- |
| `Christian_Character` | body + face + hair + hat + glasses + hoodie + headphones + pants + sneakers | 108,226 | **25,399** | **25,397** | 1 (`Christian_VertexColor`, COLOR_0) |
| `Christian_Pistol` | hideable compact pistol prop, skinned 100% to `handR` | 1,724 | **888** | **888** | 1 (`Christian_PistolMaterial`, COLOR_0) |
| **Total** | 2 meshes, 2 primitives, 2 materials, 1 skin, 17 joints | 109,950 | **26,287** | **26,285** | — |

- Group budgets before final join: Body 7,600 tris (head/face/eyes/nose/hands/neck), Clothes 11,400
  (glasses, print, hoodie, headphones, pants, shoes), Headwear 6,400 (hat, frog eyes, hair, brows),
  Prop 900. Protected floors keep glasses, eyes, nostrils, lips, print words, frog-eye stars, hat
  brim/seams, sneaker parts and weights intact; rest geometry receives the remaining ratio; groups
  are trimmed only if they overshoot. Final blend groups: Body 7,600 / Clothes 11,399 / Headwear 6,400.
- Character material: `Christian_VertexColor` — Vertex Color node (`Col`) → Base Color, metallic 0.0,
  roughness 0.80, opaque, no textures. Prop material: `Christian_PistolMaterial` — metallic 0.22,
  roughness 0.46. `active_color_name` / `active_color_index` / `render_color_index` point at `Col`;
  no extra slots, no UVs, no alpha/transparency, no image maps.
- Export kwargs: `export_format="GLB"`, `use_selection=True`, `export_yup=True`, `export_skins=True`,
  `export_animations=False`, `export_camera=False`, `export_lights=False`, `export_texcoords=False`,
  `export_vertex_color="ACTIVE"`, `export_active_vertex_color_when_no_material=True`,
  `export_all_vertex_colors=False`, `export_influence_nb=4`, `export_all_influences=False`.
- GLB JSON verified by the script (`validate_glb`):
  - **20 nodes** (17 joint nodes + armature + Character + Pistol), **2 meshes**, **2 primitives**
    (one each), **2 materials**, **1 skin with 17 joints**, **0 animations**, **0 textures/images**;
  - attributes on both primitives: `POSITION`, `NORMAL`, `COLOR_0`, `JOINTS_0`, `WEIGHTS_0` (no
    `TEXCOORD_0`); tri counts 25,397 + 888 = **26,285**;
  - file size **884,944 bytes = 0.844 MB** (< 1.5 MB).
- `christian_game_apose.png` and `christian_game_pose.png` are rendered at 460×575 / 8 samples from
  the consolidated scene after `christian_player_game.blend` is saved; they show the baked vertex
  colors, decimated silhouette, and a deliberately extreme bent-arm / lifted-knee / twisted-torso /
  turned-head pose.

## Gameplay integration notes

- `pc487/src/engine/christianPlayerModel.js` imports `assets/models/christian_player.glb` and uses
  `Christian_Character` + hidden `Christian_Pistol`, exposing the same metadata contract as the
  cousin/Danny loaders (`root`, `fallbackModel`, `modelRoot`, `controller`, `jointNodes`, `handBone`,
  `rightHandSocket`, `usesImportedSkeleton = true`, `usesCousinSkeleton = true`, `modelSource =
  "christian_glb"`). The rest skeleton is a 1:1 match for the PC487 joint names.
- **No root rotation:** the GLB is authored facing -Y in Blender, which becomes +Z (gameplay forward)
  in Babylon. `christianPlayerRoot` has identity rotation; the imported root is parented under
  `christianPlayerModelPivot` (scale 1.06) which sits under `christianPlayerRoot` at y = -1 below the
  player proxy, so soles sit on the ground when the proxy is at y = 1.
- **Pose controller:** clone of the cousin/Danny world-conjugated delta controller
  (`hips, spine, chest, neck, head, upperArmL/R, forearmL/R, handL/R, thighL/R, shinL/R, footL/R` with
  signs `upper arms/forearms [-1,1,1]`, `thighs [1,1,-1]`, `shins [-1,1,-1]`, `spine/chest/head
  [1,1,1]`). These signs were checked empirically on this mesh across idle, walk/run, crouch, jump,
  landing, aim, fire, first-person hide/restore, cutscene poses and the death ragdoll.
- **Crouch:** native squat via `hips` drop (`-0.27 * crouch - 0.24 * land`), thigh `+0.95*crouch`,
  shin `+1.65*crouch`, foot `+0.62*crouch`; no vertical squash hack is used (`scaling.y` stays 1).
- **Weapon socket / mounts:** the socket is synced every frame to `handR`'s world position expressed
  in proxy-local space. PC487 raises the weapon arm with negative `rightArmX` (`socketPitch`); for
  this mesh `socket.rotation.x = Math.PI + 1.09 * socketPitch` (equivalent to the standard
  `-socketPitch` contract after the rest barrel flip) so the pistol hangs **down** at idle and points
  **forward** when aiming/firing. `model.weaponMount` overrides socket-local item offsets so pistol,
  AK, stick and rock sit in the right palm; `equipItem` in `player.js` uses `weaponMount.position`
  and optional `scale` when present. `handR` is the weapon hand, `handL` the support hand; the baked
  `Christian_Pistol` prop is disabled in gameplay.
- **Primary + fallback:** `PLAYER_CHARACTERS` order is Christian → Danny → Benji (id `benji`, aliases
  `cousin`, `benjamin`, `ben`, etc.). `loadCharacterModel` tries the requested entry and falls back
  through the rest; if every GLB fails, the procedural block humanoid remains. A corrupt
  `christian_player.glb` was tested and falls back to `danny_glb`.
- **Small shared-file changes:** `optionalModelExists` in `player.js` now rejects HTML responses
  from SPA-fallback dev servers (so a missing optional `player.glb` no longer logs a spurious import
  warning). QA-only helpers on `window.__pc487.testControls` (`grantAk`, `applyPlayerDamage`,
  `setCutscenePose`) were added for the automated smoke checks; they are only exposed under `?smoke`.

## Verification log

**Blender preview → critique → improve loop**

1. Preview 1: hat and friendly face read, but the nose was essentially invisible (too flat under
   front light), glasses were thick goggles covering the brows, hair was hidden under the brim, sleeves
   puffed at the shoulders, print words z-fought behind the discs, pants were too wide, and the hero
   hand hovered in front of the pocket instead of resting naturally.
2. Preview 2: thinner browline + silver lower rims, raised brows, moved glasses clear of the rebuilt
   projecting nose, raised hat 12 mm to reveal swept fringe, slimmer shoulders/sleeves, slimmer cargo
   trousers, fixed print word depth, then replaced intersecting nose blobs with one smooth dense loft.
3. Preview 3: relaxed both arms at the sides for the hero stance, shrank headphone cups/band, made
   cup plates blue instead of bullseye speakers, replaced the blobby back hood (which read like a
   teddy-bear face from behind) with a single leaf-shaped hood pouch + seam, tightened weapon mounts.
4. Finals rendered at 760×950 / 18 samples only after previews read correctly; high-res blend saved
   in A-pose (all pose bone matrix_basis identity, 17-bone rig, 342 meshes, studio/camera/4 lights,
   pistol prop hidden from renders).

**Live kiosk checks (Firefox Wayland kiosk, 1280×800, `http://127.0.0.1:5173/pc487/`)**

- Default `?smoke&skipIntro` (no `player=` param): `characterId = christian`, `modelSource =
  christian_glb`, root `christianPlayerRoot`, skeleton 17 bones, `rootRotY = 0`, proxy at `[0,1,0]`,
  baked prop disabled, `Christian_Character` bbox y = 0.001 … 2.029 m, feet on ground.
- Normal-load console: **0 errors, 0 warnings**.
- Idle front/back/side, pistol idle (hangs down), aim (`aimBlend = 1`, `reticle = is-aiming`,
  `socketPitch ≈ -1.31`, gun level forward, support hand under grip), fire (`shotsFired` +1,
  `shootBlend` ~0.8 at capture, one tracer/muzzle event), crouch/uncrouch (`crouchBlend = 1 → 0`,
  hips drop with feet staying at ground), walk and run (moved 2.2 m under W), jump/landing
  (`airBlend`, `landBlend`, grounded state restore), stick/rock/AK/pistol mounts in right palm.
- First-person: `toggleFirstPerson(true)` hides body root (`rootEnabled = false`) and shows
  `viewmodelpistol`; toggling back restores body root and hides the viewmodel.
- Cutscene poses: `lying` (body rotated, limbs intact), `dazed` (upright, leaning), standing restore;
  real plain-URL opening cutscene ran to dialogue and returned control with the character intact.
- Death/respawn: lethal damage triggers `WASTED / Respawning…` overlay (`health = 0`, `inDeath =
  true`, shell class `is-wasted`, gun hidden); after 3.4 s respawn: proxy `[0,1,0]`, rotation 0,
  `health = 100`, `crouching = false`, root enabled, pistol re-enabled, same 13,364-vert GLB mesh.
- Vehicle: `teleportToVehicle` → `E` enter (root + proxy disabled, `playerActive = false`, shell
  `is-driving`, camera target vehicle) → `E` exit (root + proxy enabled, `playerActive = true`, shell
  not driving, player placed beside truck, camera target player).
- Switcher: Christian → Danny (`danny_glb`) → Benji (`cousin_glb`) → Christian (`christian_glb`) all
  load their own 17-bone rigs without resetting inventory/equipped state.
- Fallback (Playwright Chromium route interception): corrupt `christian_player.glb` → loader warning
  → automatic fallback to `danny_glb` (17 bones, root enabled), game remains playable.
- Performance (kiosk, idle at spawn): **Christian 60.31 fps** after warm-up (first instrumented
  sample 56.65), **Danny 60.29 fps**, **Benji 60.19 fps**. Per-frame WebGL draw calls at the same
  idle view: **35 / 35 / 35** for Christian / Danny / Benji — the new character adds no draw calls
  (one visible skinned mesh + hidden prop). Later scene streaming raised every PC's count together
  (47 at the later re-check), i.e. no character-attributable growth.

Gameplay screenshots from these sessions are in `pc487/blender/renders/christian/gameplay/`
(`idle_spawn_front.png`, `idle_back_hood.png`, `aim_pistol.png`, `crouch.png`, `jump.png`,
`equip_ak.png`, `first_person.png`, `cutscene_lying.png`, `vehicle_enter.png`,
`respawn_after_wasted.png`).

## Known visual limitations

- Stylized collectible/GTA-like likeness, not a photoreal scan: smooth planar face, simplified nose,
  closed-lip smile and clean-shaven jaw. The reference smile is often a broad open-tooth grin; that
  was intentionally avoided because open-mouth/tooth geometry read uncanny in previews.
- Glasses are lensless because the shipped asset is a single opaque vertex-colored PBR material per
  mesh (no alpha/transmission). The frames and bridge read clearly; lens glare is absent.
- The baked COLOR_0 palette flattens the procedural fleece/twill/suede noise and shading detail of the
  high-res Cycles materials; the forms stay readable through silhouette and color blocking.
- The print script words are small and soften at third-person distance; the concentric rings carry
  the graphic read from afar.
- The hoodie is intentionally oversized, so shoulders/sleeves are broader than a fitted shirt; the
  behind view shows the hood pouch but hides the chest print.
- Hand meshes have no finger bones: fingers are relaxed, slightly curled shapes weighted 100% to
  `handL`/`handR`. Weapons sit in the palm and read correctly in idle/aim/fire, but fingers do not
  dynamically wrap per weapon.
- The shared PC487 death sequence is a procedural crumple/orbit camera, not authored ragdoll physics;
  in the overhead death camera the straight-splayed legs can look a little awkward for one frame,
  though the skeleton stays connected and respawn restores the model cleanly.
- Runtime uses inner scale 1.06× → top of frog eyes ~2.03 m (head/hair ~1.91 m), about 3 cm above
  `PLAYER_HEIGHT = 2`; change `inner.scaling.setAll(1.06)` in `christianPlayerModel.js` to `1.03` if
  a strict sub-2.0 m hat top is preferred. Soles remain at y=0.
