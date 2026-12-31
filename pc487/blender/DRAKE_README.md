# CDL Drizzy (Drake) — PC487 player character (Blender 5.3 procedural source)

`drake_player.py` builds the whole scene from code in Blender 5.3 (headless, Cycles CPU): materials,
geometry, studio, lights, cameras, the 17-bone rig, procedural weights, hero renders, the decimated
two-mesh game scene, GLB export/validation and the A-pose + bent-limb game-blend check renders.
Random scatter uses fixed seeds, so the script is deterministic.

CDL Drizzy is a new playable PC (`?player=drake`, aliases `drizzy` / `cdldrizzy` / `cdl` / `aubrey`,
or cycle with the `PC:` HUD button / `P` key). Roster order is Christian → Tim → **CDL Drizzy** →
Danny → Benji; **Christian remains the default/primary player**. He is wired through
`pc487/src/engine/drakePlayerModel.js`.

## Concept + likeness notes

The user asked for a player character looking like **Drake, the Toronto rapper**, working as a CDL
truck driver in a **hi-vis uniform and CEMEX hard hat** — **"CDL Drizzy"** (a play on the *BBL
Drizzy* meme). Reference lookups (2026-12-31) covered Drake's recent grooming and CEMEX branding:

- **Drake reference traits used:** medium warm-brown skin, full dark-brown eyes, thick dark brows,
  broad rounded nose, full lips, gentle confident closed-lip smile; **full, neatly lined black
  beard** with a sharp cheek line, clean neckline and connected mustache + soul patch; short
  **buzz cut / low skin fade** with a crisp hairline joining the beard through sideburns (his most
  recognizable 2023–2025 grooming baseline; the hard hat covers the crown). Accessories nod to his
  signature jewelry: chunky **gold chain with an owl medallion** (OVO), gold ear studs and a gold
  watch on the left wrist. The likeness is a respectful stylized caricature, not a photoreal scan.
- **CEMEX hard hat:** white HDPE-style construction hard hat with a raised center ridge, short
  front peak, brim lip and dark suspension rim; blue **CEMEX** wordmark and paired red/blue slash
  mark on the front. CEMEX brand colors used: corporate blue `#023185` (Pantone 281 C) and
  corporate red `#E3303D` (Pantone 185 C).
- **Hi-vis uniform:** lime-yellow ANSI-style long-sleeve work shirt with two silver reflective
  bands wrapping the torso, reflective braces over the shoulders / down chest and back, silver
  bands around upper arms and forearms, navy collar/cuffs/placket, dark V undershirt at the open
  collar, white **CEMEX** chest patch and large blue **CEMEX** back print with a red underline.
  Navy work trousers with reflective bands around both lower legs, cargo pockets, side seams, belt
  and silver buckle; **wheat nubuck work boots** with black lug outsoles, tan midsoles, dark leather
  toe/heel counters, padded collars, brass eyelets and dark laces.
- **Build/posture:** stockier, broader athletic build than Tim — wider chest/shoulders, fuller
  hoodie-free work-shirt torso, thick limbs, relaxed A-pose bind.
- **Studio:** warm limestone plaster, **CEMEX-blue arch** with cream inner arch, red/white
  mountain-ridge + lake line art (construction/earthmoving nod), oak floor, woven gray-blue rug,
  potted rubber plant, oak side table with stacked books and a vintage camera. Soft warm key /
  cool fill / warm rim area lights, AgX (`AgX - Punchy`), Cycles CPU + OpenImageDenoise.

## Deliverables

| File | Description |
| --- | --- |
| `pc487/blender/drake_player.py` | deterministic bpy source (geometry, materials, rig, weights, studio, renders, export, QA) |
| `pc487/blender/renders/drake/drake_portrait.png` | 760×950 portrait, 18 samples |
| `pc487/blender/renders/drake/drake_fullbody.png` | 760×950 full-body hero shot, 18 samples |
| `pc487/blender/renders/drake/drake_game_apose.png` | 460×575 A-pose check from the consolidated game scene, 8 samples |
| `pc487/blender/renders/drake/drake_game_pose.png` | 460×575 bent-limb/posed check from the consolidated game scene, 8 samples |
| `pc487/blender/renders/drake/gameplay/*.png` | live kiosk screenshots (front, back CEMEX print, aim, crouch, jump, AK, first-person, cutscene lying, vehicle, respawn, closeup) |
| `pc487/blender/drake_player.blend` | high-res rigged source scene (studio + 17-bone rig + weighted parts + hidden pistol prop) |
| `pc487/blender/drake_player_game.blend` | compact game scene (rig + 2 skinned vertex-colored meshes, no studio/camera/lights) |
| `pc487/assets/models/drake_player.glb` | gameplay GLB (A-pose, Y-up, +Z forward, 2 skinned meshes, 1 skin, 17 joints, COLOR_0) |
| `pc487/assets/models/drake_player.meta.json` | tri counts, bones, weight stats, deform test, GLB validation, QA notes |
| `pc487/src/engine/drakePlayerModel.js` | Babylon loader + 17-joint pose controller adapter + weapon socket/mount calibration |

## Run

```bash
# quick previews: 520x650, 8 samples -> renders/drake/preview_*.png (not committed)
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --preview
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --preview-portrait
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --preview-full

# final view(s) / save the high-res A-pose source blend
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --portrait
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --full
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --finals
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --portrait --full --save-highres

# full pipeline: finals -> high-res .blend -> game .blend -> GLB + meta -> game checks
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --all

# rebuild/export only (no finals): game .blend, GLB, meta, A-pose + posed game checks
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --export-glb

# rig/deform check only (builds source, renders nothing)
~/.local/bin/blender -b --python pc487/blender/drake_player.py -- --check-rig
```

With no arguments the script runs `--preview`. Preview PNGs, `.blend1` backups and `__pycache__` are
not committed.

## Rig

Armature: `DrakePlayerRig` — **17 bones**, exact PC487 names:

`hips`, `spine`, `chest`, `neck`, `head`, `upperArmL`, `forearmL`, `handL`,
`upperArmR`, `forearmR`, `handR`, `thighL`, `shinL`, `footL`, `thighR`, `shinR`, `footR`

- Bind/rest pose is a **relaxed A-pose** authored directly (arms down/out ~30°, feet slightly apart,
  soles at z=0, facing -Y in Blender → +Z forward in glTF/Babylon, left = +X, right hand = `handR`).
  No hero-pose rebinding step is used.
- Heights: nominal hip joint ~0.915 m, shoulder joint ~1.432 m, eye line ~1.654 m, hard-hat top
  ~1.913 m. Runtime wraps the GLB in an inner pivot at **1.06×**, giving a top-of-hat height of
  **~2.03 m** with soles on y=0 (close to `PLAYER_HEIGHT = 2`).
- Weighting rules (procedural, every vertex weighted, max 4 influences, normalized):
  head/face/eyes/brows/nose/lips/beard/hair/hard hat/sideburns → `head`; neck → `neck`; shirt torso,
  reflective bands/braces, placket, buttons, collar, patches, CEMEX prints, tee insert, necklace and
  owl pendant → height blends over `hips`/`spine`/`chest`; sleeves → `chest`→`upperArm`→`forearm`
  blends by arm parameter; cuffs and arm/leg bands → their local `upperArm`/`forearm`; wrist skin →
  `forearm`/`hand`; hands/fingers/thumbs → `hand`; watch → `forearmL`/`handL`; trousers pelvis, belt,
  fly and loops → `hips`; trouser legs, bands, seams, pockets → `hips`/`thigh`/`shin` blends; work
  boots → `foot`; hidden pistol prop → `handR`.
- Final check:
  - `Drake_Character`: 13,353 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 3 influences.
  - `Drake_Pistol`: 472 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 1 influence.
- Deform test (pose, evaluate mesh, reset): `handR` forearm bend moves hand 0.222 m; `thighL` lift
  moves left boot 0.515 m; `head` turn moves hard hat 0.053 m. Game-blend A-pose and bent-limb
  renders confirm shoulders, elbows, hips, knees, neck, face, beard and CEMEX prints survive
  decimation.

## Compact game export

`--export-glb` / `--all` applies non-armature modifiers, detaches from the rig, bakes transforms,
bakes every part's source material base color into a linear `FLOAT_COLOR` **CORNER** attribute `Col`,
decimates by budgeted groups, joins them, and re-attaches exactly **2 skinned meshes sharing one
armature**:

| Mesh | Contents | Source tris | Final tris (blend) | GLB tris | Materials |
| --- | --- | ---: | ---: | ---: | --- |
| `Drake_Character` | body + face + beard + hard hat + hi-vis shirt + trousers + work boots + chain/watch | 97,425 | **25,399** | **25,399** | 1 (`Drake_VertexColor`, COLOR_0) |
| `Drake_Pistol` | hideable compact pistol prop, skinned 100% to `handR` | 1,508 | **900** | **900** | 1 (`Drake_PistolMaterial`, COLOR_0) |
| **Total** | 2 meshes, 2 primitives, 2 materials, 1 skin, 17 joints | 98,933 | **26,299** | **26,299** | — |

- Group budgets before final join: Body 7,200 tris (head/face/eyes/nose/lips/hands/neck), Clothes
  12,200 (hi-vis shirt, reflective bands, CEMEX prints, trousers, bands, belt, work boots,
  chain/watch), Headwear 6,000 (hard hat/CEMEX branding, beard, hair, brows), Prop 900. Protected
  floors keep eyes, nostrils, lips, CEMEX wordmarks, reflective bands, hard-hat shell/ridge/logo,
  beard shell/mustache, boots and weights intact; remaining geometry receives the remaining ratio
  and groups are trimmed only on overshoot. Final blend groups: Body 7,200 / Clothes 12,199 /
  Headwear 6,000.
- Character material: `Drake_VertexColor` — Vertex Color node (`Col`) → Base Color, metallic 0.0,
  roughness 0.80, opaque, no textures. Prop material: `Drake_PistolMaterial` — metallic 0.22,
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
    `TEXCOORD_0`); tri counts 25,399 + 900 = **26,299**;
  - file size **884,440 bytes = 0.843 MB** (< 1.5 MB).
- `drake_game_apose.png` and `drake_game_pose.png` are rendered at 460×575 / 8 samples from the
  consolidated scene after `drake_player_game.blend` is saved; they show the baked vertex colors,
  decimated silhouette, and a deliberately extreme bent-arm / lifted-knee / twisted-torso /
  turned-head pose.

## Gameplay integration notes

- `pc487/src/engine/drakePlayerModel.js` imports `assets/models/drake_player.glb` and uses
  `Drake_Character` + hidden `Drake_Pistol`, exposing the same metadata contract as the other
  loaders (`root`, `fallbackModel`, `modelRoot`, `controller`, `jointNodes`, `handBone`,
  `rightHandSocket`, `usesImportedSkeleton = true`, `usesCousinSkeleton = true`,
  `modelSource = "drake_glb"`, `drakeCharacter`, `drakeProp`). The rest skeleton is a 1:1 match for
  the PC487 joint names.
- **No root rotation:** the GLB is authored facing -Y in Blender, which becomes +Z (gameplay forward)
  in Babylon; `drakePlayerRoot` has identity rotation. The imported root is parented under
  `drakePlayerModelPivot` (scale 1.06) under `drakePlayerRoot` at y = -1 relative to the player
  proxy, so soles sit on the ground when the proxy is at y = 1.
- **Pose controller:** clone of the shared world-conjugated delta controller with the same tested
  signs (`upper arms/forearms [-1,1,1]`, `thighs [1,1,-1]`, `shins [-1,1,-1]`,
  `spine/chest/head [1,1,1]`).
- **Crouch:** native squat via `hips` drop (`-0.27 * crouch - 0.24 * land`), thigh `+0.95*crouch`,
  shin `+1.65*crouch`, foot `+0.62*crouch`; no vertical squash hack (`scaling.y` stays 1).
- **Weapon socket / mounts:** socket synced every frame to `handR`'s world position in proxy-local
  space; `socket.rotation.x = Math.PI + 1.09 * socketPitch` keeps the pistol hanging down at idle
  and level forward in aim/fire. `model.weaponMount` holds socket-local palm offsets for this
  character's hand (pistol `[0, 0.072, -0.004]`, AK `[0, 0.072, 0.004]`, rock
  `[0, 0.072, 0.010]` at 0.84 scale, stick `[0, 0.072, 0]`). `handR` is the weapon hand, `handL`
  the support hand; the baked `Drake_Pistol` prop is disabled in gameplay.
- **Primary + fallback:** `PLAYER_CHARACTERS` order is Christian → Tim → CDL Drizzy → Danny → Benji.
  Default `/pc487/` still spawns Christian; `?player=drake` spawns CDL Drizzy. A corrupt
  `drake_player.glb` on `?player=drake` logs the loader warning and automatically falls back to
  `christian_glb` (17 bones, root enabled). Existing characters/loaders remain untouched.
- **QA-only helpers** on `window.__pc487.testControls` (`grantAk`, `applyPlayerDamage`,
  `setCutscenePose`) were already present and are only exposed under `?smoke`.

## Verification log

**Blender preview loop (CDL Drizzy)**

1. Preview 1: hard hat, full beard, hi-vis shirt/trousers, reflective bands, gold owl chain and work
   boots read strongly. Fixed: hard-hat center ridge covered the middle of “CEMEX”; the dark V
   undershirt looked like a square bib; beard cheek edge was stepped and eyes looked sleepy; the hero
   right arm angled outward.
2. Preview 2: shortened the hard-hat ridge so the full blue CEMEX wordmark + red/blue slash mark are
   visible; reshaped the undershirt as a V insert under the navy collar; densified the beard shell
   with a softer cheek-line taper; opened the eyes slightly and darkened the brown irises; fixed the
   right-arm aim target. Also lowered/rounded the hat ridge peak so it no longer reads as a fin.
3. Preview 3 (feedback: “Are the hands right? The face is kinda fucked”): rebuilt the beard as a
   smooth contoured strip shell with zero-thickness top/bottom boundaries (no stair-stepped cheek
   line), widened/shortened the head, freed the nose from the mustache, enlarged and opened the eyes,
   lowered/flattened the brows, compacted the palm/fingers/thumb into a relaxed curl, shrank the
   watch case/band, and brought the hero arms closer to the body.
4. Final renders at 760×950 / 18 samples were produced after previews read correctly; the high-res
   blend is saved in A-pose (identity pose matrices, 17-bone rig, studio/camera/4 lights, pistol
   prop hidden). A mirrored CEMEX back print found in the first live back-view check was fixed by
   flipping the back-text X mapping and re-exported before finals.

**Live kiosk checks (Firefox Wayland kiosk, 1280×800, `http://127.0.0.1:5173/pc487/`)**

- Default `?smoke&skipIntro` (no `player=` param): `characterId = christian`, source `christian_glb`;
  roster `christian, tim, drake, danny, benji` (Christian still default/primary).
- `?smoke&skipIntro&player=drake`: `characterId = drake`, `modelSource = drake_glb`, root
  `drakePlayerRoot`, 17-bone skeleton, `rootRotY = 0`, proxy `[0,1,0]`, hidden prop `Drake_Pistol`
  disabled, top of hard hat ~2.03 m, soles on the ground; HUD button reads `PC: CDL Drizzy`.
- Normal-load console: **0 errors, 0 warnings**.
- Live views: idle front/back/side — hard-hat CEMEX logo, hi-vis lime shirt, reflective bands,
  navy trousers, wheat boots, gold chain/owl pendant, watch, beard and correct (unmirrored) blue
  **CEMEX** back print; pistol idle (hangs down), aim (`aimBlend = 1`, `reticle = is-aiming`), fire
  (`shotsFired +1`), crouch/uncrouch (`crouchBlend = 1 → 0`, hips drop, feet grounded), walk/run,
  jump/landing, stick/rock/AK/pistol mounts in the right hand.
- First-person: body hidden, `viewmodelpistol` shown; exiting restores the body.
- Cutscene poses: `lying` and `dazed` keep beard, hat, uniform and limbs intact.
- Death/respawn: lethal damage triggers the `WASTED` overlay; after 3.4 s respawn: proxy `[0,1,0]`,
  rotation 0, `health = 100`, `crouching = false`, root enabled, prop disabled, source still
  `drake_glb`.
- Vehicle: teleport near truck → `E` enter hides character (`playerActive = false`, root/proxy
  disabled, shell `is-driving`, camera target `vehicleProxy`) → `E` exit restores character beside
  truck (shell cleared, camera target `playerProxy`).
- Switcher: CDL Drizzy → Christian → Tim → Danny → Benji → CDL Drizzy all load their own 17-bone
  rigs; inventory/equipped guns survive switching.
- Fallback (Playwright Chromium route interception): corrupt `drake_player.glb` on `?player=drake` →
  loader warning → automatic fallback to `christian_glb` (17 bones, enabled).
- Performance (kiosk, idle at spawn, final build): **CDL Drizzy 60.30 fps** steady (first sample
  60.16), **Christian 60.05 fps**, **Tim 60.09 fps**, **Danny 60.12 fps**, **Benji 60.14 fps**.
  Per-frame WebGL draw calls at the same idle view: **35** for CDL Drizzy (both samples), 35.2 avg
  for Christian (35–37), 35 for Danny, 35 for Benji — no character-attributable draw-call growth
  (one transient Tim sample showed 47 while the dynamic world was streaming).

Gameplay screenshots from these sessions are in `pc487/blender/renders/drake/gameplay/`.

## Known visual limitations

- Stylized public-figure likeness/caricature, not a photoreal portrait. The face relies on Drake's
  most recognizable grooming (full lined black beard + buzz/fade + warm brown skin + gold owl chain)
  under the hard hat and hi-vis uniform; without those cues the smooth stylized face reads as a
  generic bearded character.
- Beard is a single smooth sculpted dark shape with a clean mustache rather than individual hair
  detail; the cheek line is clean and softly feathered, not a hard barber line.
- Hard-hat CEMEX wordmark and slash mark are simplified geometry wrapped on the front dome; the
  back CEMEX print is a small wrapped text mesh and softens at long third-person distance.
- Hi-vis lime is intentionally bright; baked vertex colors strip the procedural cloth noise and
  lighting variation from the high-res materials (reflective bands remain silver-grey, not true
  retroreflective).
- Gloves are omitted so the hands/watch/chain read; long hi-vis sleeves use the same simple puffy
  work-shirt silhouette as the other procedural characters, with soft elbow blends rather than
  tailored folds.
- Work boots use rounded stylized toe volumes and simple cards/laces, not detailed welt stitching.
- Hands were deliberately compacted with relaxed curled fingers after the first final render;
  there are no finger bones, so weapons sit in the palm but fingers do not wrap per weapon.
- The shared PC487 death sequence uses the procedural crumple/orbit camera; the model stays intact
  and respawn restores it cleanly.
- Runtime scale 1.06× gives top-of-hard-hat ~2.03 m (slightly over `PLAYER_HEIGHT = 2`); set
  `inner.scaling.setAll(1.045)` in `drakePlayerModel.js` for ~2.00 m. Soles stay at y=0.
