# Tim — PC487 player character (Blender 5.3 procedural source)

`tim_player.py` builds the whole scene from code (Blender 5.3, headless, Cycles CPU): materials,
geometry, studio, lights, cameras, the 17-bone rig, procedural weights, hero renders, a decimated
two-mesh game scene, GLB export/validation and the A-pose + bent-limb game-blend check renders.
Random scatter uses fixed seeds so the script is deterministic.

Tim is an additional playable PC in PC487 (`?player=tim`, aliases `timothy` / `timmy`, or cycle with
the `PC:` HUD button / `P` key). **Christian remains the default/primary player.** Roster order is
Christian → Tim → Danny → Benji; if a requested GLB fails, the loader tries the remaining PCs in
order and finally keeps the procedural humanoid. Tim is wired through
`pc487/src/engine/timPlayerModel.js`.

## Likeness + design notes (from the 8 reference photos)

- **Sharp jawline (explicit priority):** the analytic head is sculpted for an angular lower face —
  high cheekbones, a slight hollow cheek plane below them, distinct gonial jaw-corner bulges, a flat
  forward lower-jaw plane, an under-jaw cut and a forward-projected, slightly squared chin with a
  subtle cleft. It is checked in front, 3/4 and profile views (the portrait camera is slightly 3/4
  and side-lit so the jaw plane and under-jaw shadow read clearly).
- **Face:** fair warm-pink skin, cool blue-grey eyes with layered iris rings, light-brown medium
  brows, a straight medium nose built as a separate smooth sculpted loft (narrow bridge, rounded tip,
  alae, dark nostrils), medium-thin rose lips and a gentle friendly closed-lip smile. Clean-shaven.
- **Hair:** Tim's signature medium-length wavy golden-brown / dirty-blonde hair, built as a wavy
  scalp shell with highlighted crests/root troughs, plus layered shingled locks around the crown,
  temples, sides and nape, broad side-swept bangs across the forehead, side curls and nape curls.
  The first previews (looped tube locks, then exposed cap, then thin vertical locks, then round
  bubbles) were rejected; the shipped version is the layered wavy/curly mop silhouette with no
  exposed cap, no noodles and no tall spikes. It frames the glasses and face without hiding the jaw.
- **Glasses:** thin dark gunmetal rectangular full-rim frames with larger rounded-rectangle lenses,
  a slim bridge, silver rivets and thin temples with dark tips; clear lenses are omitted for the
  opaque vertex-color pipeline.
- **Build/posture:** tall, slim/lanky build: narrow shoulders, lean torso, long bare legs from the
  shorts to the socks, relaxed A-pose bind and upright relaxed posture.
- **Outfit (best recognizable casual look across the Central Park, rooftop, beach and hiking-group
  photos):**
  - light-blue short-sleeve chambray button-up: open pointed collar, white pearl buttons, raised
    centre placket, left chest pocket, colour-matched side seams, softly rolled cuffs and a burgundy
    ringer-tee V insert at the open neckline;
  - black everyday backpack (worn, not a hidden prop): rounded main body, lid, padded top grab
    handle, raised front zip pocket with zip line/pull and grey patch, side bottle pocket + band,
    main zip seam, padded shoulder straps built as **full closed loops** (pack top → over the shoulder
    crest → down the chest → around the side under the arm → back into the lower pack) with
    continuous darker webbing strips, plastic strap sliders and a small metal carabiner on the left strap;
  - light stone-grey casual shorts with side pocket slashes, side seams, turned hems and low-profile
    side pockets;
  - heather-grey crew socks with two olive stripes and dark olive/charcoal trail sneakers with tan
    midsoles, gum outsoles, mesh/suede panels, laces and heel tabs;
  - thin silver necklace cord at the open collar.
- **Strap + arm iterations (live-game feedback):** the backpack shoulder straps are true closed
  loops — pack top → over the shoulder crest → down the chest → around the side under the arm → back
  into the lower pack — with continuous webbing, adjuster sliders and a carabiner, so there are no
  cut-off strap ends. The bare arms are one clean, smoothly tapering mesh per side from inside the
  rolled sleeve to the wrist (no alternating bicep/forearm rings or toy-like joints). The rolled cuff
  is a soft folded band with a thin seam.
- **Studio:** warm limestone plaster, slate-blue arch with cream inner arch, mountain-ridge and sun
  line art (a nod to his hiking photos), oak floor, woven oval rug, potted rubber plant, oak side
  table with stacked books and a small vintage camera. Soft warm key / cool fill / warm rim area
  lights, AgX (`AgX - Punchy`), Cycles CPU + OpenImageDenoise.

## Deliverables

| File | Description |
| --- | --- |
| `pc487/blender/tim_player.py` | deterministic bpy source (geometry, materials, rig, weights, studio, renders, export, QA) |
| `pc487/blender/renders/tim/tim_portrait.png` | 760×950 portrait, 18 samples |
| `pc487/blender/renders/tim/tim_fullbody.png` | 760×950 full-body hero shot, 18 samples |
| `pc487/blender/renders/tim/tim_game_apose.png` | 460×575 A-pose check rendered from the consolidated game scene, 8 samples |
| `pc487/blender/renders/tim/tim_game_pose.png` | 460×575 bent-limb/posed check from the consolidated game scene, 8 samples |
| `pc487/blender/renders/tim/gameplay/*.png` | live kiosk screenshots (spawn, back/backpack, aim, crouch, jump, AK, first-person, cutscene lying, vehicle, respawn, closeup) |
| `pc487/blender/tim_player.blend` | high-res rigged source scene (studio + 17-bone rig + weighted parts + hidden pistol prop) |
| `pc487/blender/tim_player_game.blend` | compact game scene (rig + 2 skinned vertex-colored meshes, no studio/camera/lights) |
| `pc487/assets/models/tim_player.glb` | gameplay GLB (A-pose, Y-up, +Z forward, 2 skinned meshes, 1 skin, 17 joints, COLOR_0) |
| `pc487/assets/models/tim_player.meta.json` | tri counts, bones, weight stats, deform test, GLB validation, QA notes |
| `pc487/src/engine/timPlayerModel.js` | Babylon loader + 17-joint pose controller adapter + weapon socket/mount calibration |

## Run

```bash
# quick previews: 520x650, 8 samples -> renders/tim/preview_*.png (not committed)
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --preview
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --preview-portrait
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --preview-full

# final view(s) / save the high-res A-pose source blend
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --portrait
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --full
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --finals
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --portrait --full --save-highres

# full pipeline: finals -> high-res .blend -> game .blend -> GLB + meta -> game checks
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --all

# rebuild/export only (no finals): game .blend, GLB, meta, A-pose + posed game checks
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --export-glb

# rig/deform check only (builds source, renders nothing)
~/.local/bin/blender -b --python pc487/blender/tim_player.py -- --check-rig
```

With no arguments the script runs `--preview`. Preview PNGs, `.blend1` backups and `__pycache__` are
not committed.

## Rig

Armature: `TimPlayerRig` — **17 bones**, exact PC487 names:

`hips`, `spine`, `chest`, `neck`, `head`, `upperArmL`, `forearmL`, `handL`,
`upperArmR`, `forearmR`, `handR`, `thighL`, `shinL`, `footL`, `thighR`, `shinR`, `footR`

- Bind/rest pose is a **relaxed A-pose** authored directly (arms down/out ~30°, feet slightly apart,
  soles at z=0, facing -Y in Blender → +Z forward in glTF/Babylon, left = +X, right hand = `handR`).
  No hero-pose rebinding step is used.
- Heights: nominal hip joint ~0.915 m, shoulder joint ~1.432 m, eye line ~1.654 m, head height
  ~0.252 m, hair crest ~1.862 m. Runtime wraps the GLB in an inner pivot at **1.06×**, giving a top
  of hair of **~1.974 m** with soles on y=0 — close to `PLAYER_HEIGHT = 2`.
- Weighting rules (procedural, every vertex weighted, max 4 influences, normalized):
  head/face/eyes/glasses/hair/brows/sideburns → `head`; neck → `neck`; shirt torso/placket/buttons/
  tee insert/collar/pocket/seams/necklace → height blends over `hips`/`spine`/`chest`; backpack main
  body/pockets/lid/zip/handle/side pocket → `spine`/`chest` blend; backpack straps/webbing/buckles/
  carabiner → `torso_weights`; sleeves → `chest`→`upperArm` blend; rolled cuffs/seams → `upperArm`;
  bare arms (single tapered arm mesh) → smooth `upperArm`↔`forearm` blend around the elbow plus a
  small `forearm`→`hand` blend at the wrist; hands/fingers/thumbs → `hand`; shorts pelvis/fly →
  `hips`; shorts legs/hems/seams/pockets → `hips`→`thigh` at the top and `thigh` through the leg;
  bare legs → `thigh`↔`shin` blend around the knee, small `foot` blend at the ankle; socks → `shin`/
  `foot` blend; trail shoes → `foot`; hidden pistol prop → `handR`.
- Final check:
  - `Tim_Character`: 13,238 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 3 influences.
  - `Tim_Pistol`: 470 verts, 0 unweighted, 0 non-normalized, 0 bad groups, max 1 influence.
- Deform test (pose, evaluate mesh, reset): `handR` forearm bend moves hand 0.219 m; `thighL` lift
  moves left shoe 0.514 m; `head` turn moves hair 0.050 m. The game-blend A-pose and bent-limb
  renders confirm shoulders, elbows, hips, knees, neck and face survive decimation.

## Compact game export

`--export-glb` / `--all` applies non-armature modifiers, detaches from the rig, bakes transforms,
bakes every part's source material base color into a linear `FLOAT_COLOR` **CORNER** attribute `Col`,
decimates by budgeted groups, joins them, and re-attaches exactly **2 skinned meshes sharing one
armature**:

| Mesh | Contents | Source tris | Final tris (blend) | GLB tris | Materials |
| --- | --- | ---: | ---: | ---: | --- |
| `Tim_Character` | body + face + hair + glasses + shirt + backpack + shorts + socks + trail shoes | 109,444 | **25,397** | **25,395** | 1 (`Tim_VertexColor`, COLOR_0) |
| `Tim_Pistol` | hideable compact pistol prop, skinned 100% to `handR` | 1,724 | **888** | **888** | 1 (`Tim_PistolMaterial`, COLOR_0) |
| **Total** | 2 meshes, 2 primitives, 2 materials, 1 skin, 17 joints | 111,168 | **26,285** | **26,283** | — |

- Group budgets before final join: Body 8,200 tris (head, arms, hands, legs, neck, ears), Clothes
  10,800 (glasses, shirt, backpack, shorts, socks, trail shoes), Headwear 6,400 (hair shell, locks,
  bangs, curls, brows, sideburns), Prop 900. Protected floors keep glasses, eyes, nostrils, lips,
  hair shell/chunks/bangs, backpack straps/zip/pocket, cuffs, sneaker parts and weights intact;
  remaining geometry receives the remaining ratio and groups are trimmed only on overshoot. Final
  blend groups: Body 8,200 / Clothes 10,798 / Headwear 6,399.
- Character material: `Tim_VertexColor` — Vertex Color node (`Col`) → Base Color, metallic 0.0,
  roughness 0.80, opaque, no textures. Prop material: `Tim_PistolMaterial` — metallic 0.22,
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
    `TEXCOORD_0`); tri counts 25,395 + 888 = **26,283**;
  - file size **901,844 bytes = 0.860 MB** (< 1.5 MB).
- `tim_game_apose.png` and `tim_game_pose.png` are rendered at 460×575 / 8 samples from the
  consolidated scene after `tim_player_game.blend` is saved; they show the baked vertex colors,
  decimated silhouette, and a deliberately extreme bent-arm / lifted-knee / twisted-torso /
  turned-head pose.

## Gameplay integration notes

- `pc487/src/engine/timPlayerModel.js` imports `assets/models/tim_player.glb` and uses
  `Tim_Character` + hidden `Tim_Pistol`, exposing the same metadata contract as the other loaders
  (`root`, `fallbackModel`, `modelRoot`, `controller`, `jointNodes`, `handBone`, `rightHandSocket`,
  `usesImportedSkeleton = true`, `usesCousinSkeleton = true`, `modelSource = "tim_glb"`,
  `timCharacter`, `timProp`). The rest skeleton is a 1:1 match for the PC487 joint names.
- **No root rotation:** the GLB is authored facing -Y in Blender, which becomes +Z (gameplay forward)
  in Babylon; `timPlayerRoot` has identity rotation. The imported root is parented under
  `timPlayerModelPivot` (scale 1.06) under `timPlayerRoot` at y = -1 relative to the player proxy, so
  soles sit on the ground when the proxy is at y = 1.
- **Pose controller:** clone of the cousin/Danny/Christian world-conjugated delta controller
  (`hips, spine, chest, neck, head, upperArmL/R, forearmL/R, handL/R, thighL/R, shinL/R, footL/R`,
  signs `upper arms/forearms [-1,1,1]`, `thighs [1,1,-1]`, `shins [-1,1,-1]`, `spine/chest/head
  [1,1,1]`). The signs were checked empirically on this mesh across idle, walk/run, crouch, jump,
  landing, aim, fire, first-person hide/restore, cutscene poses and the death ragdoll.
- **Crouch:** native squat via `hips` drop (`-0.27 * crouch - 0.24 * land`), thigh `+0.95*crouch`,
  shin `+1.65*crouch`, foot `+0.62*crouch`; no vertical squash hack (`scaling.y` stays 1). Kiosk check:
  hips y drops to 0.663 m while both foot joints remain near ground height.
- **Weapon socket / mounts:** the socket is synced every frame to `handR`'s world position in
  proxy-local space. PC487 raises the weapon arm with negative `rightArmX` (`socketPitch`); Tim's
  loader uses `socket.rotation.x = Math.PI + 1.09 * socketPitch` so the pistol hangs down at idle and
  levels forward when aiming/firing. `model.weaponMount` holds socket-local offsets calibrated for
  Tim's slightly smaller palm (pistol `[0, 0.067, -0.004]`, AK `[0, 0.067, 0.004]`, rock
  `[0, 0.067, 0.010]` at 0.84 scale, stick `[0, 0.067, 0]`); `equipItem` in `player.js` uses
  `weaponMount.position`/`scale` when present. `handR` is the weapon hand, `handL` the support hand;
  the baked `Tim_Pistol` prop is disabled in gameplay. The visible black backpack is part of
  `Tim_Character`, not the prop slot.
- **Primary + fallback:** `PLAYER_CHARACTERS` order is Christian → Tim → Danny → Benji. Default
  `/pc487/` still spawns Christian; `?player=tim` spawns Tim. A corrupt `tim_player.glb` on
  `?player=tim` logs the loader warning and automatically falls back to `christian_glb` (17 bones,
  root enabled). The cousin files/loader are untouched and still power Benji.
- **QA-only helpers** on `window.__pc487.testControls` (`grantAk`, `applyPlayerDamage`,
  `setCutscenePose`) were already present and are only exposed under `?smoke`.

## Verification log

**Blender preview loop (Tim)**

1. Preview 1: body/outfit colors and backpack concept read, but hair looked like looped banana
   peels/turban over an exposed smooth cap, the face was too narrow/long, the burgundy neck insert
   looked like a rectangular tie bib, and the raised hand in the hero pose read as a wave.
2. Preview 2: widened/shortened the jaw and added stronger gonial corners; reworked the V-neck tee
   into a triangular insert under the collar; relaxed both hero arms; rebuilt hair as a wavy shell
   with surface locks — the locks still read as thin dreadlock noodles.
3. Preview 3/4: swirled shingled lock rows replaced the noodles, fringe was broadened, glasses
   enlarged, sleeve length/puffs and shorts width tuned, neckline simplified, and the face widened
   and shortened further.
4. Preview 5/6: tuned the hair into chunkier elongated overlapping locks with a wavy shell and
   removed antenna-like wisps; then, from live-game feedback, replaced the double ring cuffs with a
   folded sleeve band and simplified the bare arms from a bumpy variable-radius mesh into one clean,
   smoothly tapering mesh from sleeve to wrist (no toy-like joint rings). The backpack shoulder straps
   were then rebuilt as full closed loops: pack top → shoulder crest → chest → side under the arm →
   lower pack body, with continuous webbing and no cut-off ends.
5. Final renders at 760×950 / 18 samples were produced only after these passes; the high-res blend is
   saved in A-pose (identity pose matrices, 17-bone rig, studio/camera/4 lights, pistol prop hidden).

**Live kiosk checks (Firefox Wayland kiosk, 1280×800, `http://127.0.0.1:5173/pc487/`)**

- Default `?smoke&skipIntro` (no `player=` param): `characterId = christian`, source `christian_glb`;
  roster `christian, tim, danny, benji` (Christian still default/primary).
- `?smoke&skipIntro&player=tim`: `characterId = tim`, `modelSource = tim_glb`, root `timPlayerRoot`,
  17-bone skeleton, `rootRotY = 0`, proxy `[0,1,0]`, hidden prop `Tim_Pistol` disabled, ~1.97 m tall
  with soles on the ground.
- Normal-load console: **0 errors, 0 warnings**.
- Idle front/back/side, pistol idle (hangs down), aim (`aimBlend = 1`, `reticle = is-aiming`, gun
  level forward, support hand under grip), fire (`shotsFired +1`, shoot blend active), crouch/uncrouch
  (`crouchBlend = 1 → 0`, hips drop with feet grounded), walk and run (moved 7.5 m under held W),
  jump/landing, stick/rock/AK/pistol mounts in the right palm.
- First-person: `toggleFirstPerson(true)` hides the body root and shows `viewmodelpistol`; toggling
  back restores the body root and hides the viewmodel.
- Cutscene poses: `lying` (body horizontal, limbs/hair/backpack intact), `dazed` (upright) and
  standing restore.
- Death/respawn: lethal damage triggers the `WASTED / Respawning…` overlay (`health = 0`,
  `inDeath = true`, shell class `is-wasted`); after 3.4 s respawn: proxy `[0,1,0]`, rotation 0,
  `health = 100`, `crouching = false`, root enabled, prop disabled, source still `tim_glb`, same
  13,693-vert (GLB) character intact.
- Vehicle: `teleportToVehicle` → `E` enter (root + proxy disabled, `playerActive = false`, shell
  `is-driving`, camera target `vehicleProxy`) → `E` exit (root + proxy enabled, `playerActive = true`,
  shell cleared, player placed beside the truck, camera target `playerProxy`).
- Switcher: Tim → Christian → Danny → Benji → Tim all load their own 17-bone rigs; inventory/equipped
  guns survive switching.
- Fallback (Playwright Chromium route interception): corrupt `tim_player.glb` on `?player=tim` →
  loader warning → automatic fallback to `christian_glb` (17 bones, enabled, correct roster).
- Performance (kiosk, idle at spawn, final build): **Tim 58.61 fps** steady (first instrumented load
  sample 58.99; Tim measured 58.6–60.3 fps across runs), **Christian 59.09 fps**, **Danny 60.18 fps**,
  **Benji 59.38 fps**. Per-frame WebGL draw calls at the same idle view: **35** for Tim steady state,
  35 for Christian, 35.2 avg for Danny (35–36), 35 for Benji — no character-attributable draw-call
  growth. The initial Tim load sample averaged 43.9 (39–47) while the page/world was still warming
  up, then settled to 35.

Gameplay screenshots from these sessions are in `pc487/blender/renders/tim/gameplay/`
(`idle_spawn_front.png`, `idle_back_backpack.png`, `aim_pistol.png`, `crouch.png`, `jump.png`,
`equip_ak.png`, `first_person.png`, `cutscene_lying.png`, `vehicle_enter.png`,
`respawn_after_wasted.png`, `front_closeup.png`).

## Known visual limitations

- Stylized collectible/GTA-like likeness, not a photoreal scan. The hair is an intentionally chunky,
  sculpted wavy/curly mop: it reads as tousled golden-brown wavy hair at gameplay distance, while in
  the close-up portrait the top locks look more like rounded curls than fine loose waves.
- Glasses are lensless because the shipped asset is a single opaque vertex-colored PBR material per
  mesh (no alpha/transmission); the frames and bridge read clearly, lens glare is absent.
- The baked COLOR_0 palette flattens the procedural chambray/pack/suede noise and subtle lighting of
  the high-res Cycles materials; the face reads paler and flatter in the neutral game light than in
  the studio renders.
- The bare arms are one smooth, deliberately simple tapered mesh per side (no bicep/forearm bulges or
  joint rings). This was chosen after feedback to avoid a jointed/Roblox look; they are clean but
  not anatomically detailed.
- Hands have no finger bones: fingers are relaxed, slightly curled shapes weighted 100% to
  `handL`/`handR`; weapons sit in the palm and read correctly in idle/aim/fire, but fingers do not
  dynamically wrap per weapon.
- The shorts/crotch area is simplified and the low-profile side pockets still read as small tabs in
  some views.
- The shared PC487 death sequence is a procedural crumple/orbit camera (not authored ragdoll
  physics); the model remains intact and respawn restores it cleanly.
- Runtime scale 1.06× gives top-of-hair ~1.97 m (slightly under `PLAYER_HEIGHT = 2`); change
  `inner.scaling.setAll(1.06)` in `timPlayerModel.js` to 1.075 for a 2.00 m hair crest. Soles stay
  at y=0.
