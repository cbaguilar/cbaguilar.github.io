# Cousin Player Character — Blender source

`cousin_player.py` builds a stylized player character based on the reference photos:

- dark curly top (dense ringlet/clump curls) with short faded sides and sideburns
- warm light-medium tan skin, brown eyes, thick dark brows, straight nose with defined tip, defined cheekbones/jawline, medium lips
- thin neat mustache + trimmed chin goatee grown on the sampled face surface (no floating stubble strokes)
- black crew-neck tee with white script **Dirtbags** chest print, underline and LB monogram
- light-blue loose straight jeans with cuffs and side seams
- black stripe sneakers with off-white soles
- silver pistol prop in the hero render (gameplay uses PC487's equipped weapons in his right hand)
- black/gold square smartwatch on the left wrist, small dark ink mark on right bicep

Studio set: warm plaster wall, wood floor, pink arched botanical wall panel, large potted plant, soft
key/fill/rim area lights, Cycles CPU + AgX + OpenImageDenoise.

## Run

```bash
~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --portrait --save
~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --full
~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --all --save
~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --preview
```

Outputs in `pc487/blender/renders/cousin/`:

- `cousin_portrait.png` — 760×950 head/shoulders portrait
- `cousin_fullbody.png` — 760×950 full-body pose in the studio corner
- `pc487/blender/cousin_player.blend` — editable high-res rigged scene saved with `--save`

## Rig + compact game export

The character is rigged with a 17-bone armature (`CousinPlayerRig`: hips, spine, chest, neck,
head, upperArmL/R, forearmL/R, handL/R, thighL/R, shinL/R, footL/R) matching the PC487
`rigged.js` bone names. All high-res parts are weighted and parented to the armature.

```bash
~/.local/bin/blender -b --python pc487/blender/cousin_player.py -- --export-glb
```

This poses the armature into a relaxed A-pose, bakes it as the new rest pose, decimates, and
consolidates the 625 source parts into **2 compact skinned meshes sharing one skeleton**:

| Mesh | Parts | Tris | Material |
| --- | --- | --- | --- |
| `Cousin_Character` | head/face/hair/beard, tee + Dirtbags print, jeans, sneakers, arms/hands/watch/tattoo | 25,499 | 1 vertex-colored PBR material |
| `Cousin_Pistol` | silver pistol prop (hidden in gameplay; weapon meshes come from PC487) | 1,000 | 1 vertex-colored PBR material |

Total ~26.5k tris, 967 KB GLB, 20 nodes, 2 meshes / 2 primitives, 1 skin with 17 joints,
`COLOR_0` vertex colors baked from 24 source materials.

- `pc487/assets/models/cousin_player.glb`
- `pc487/assets/models/cousin_player.meta.json`
- `pc487/blender/cousin_player_game.blend` — consolidated game-ready scene

The rest/bind pose is an A-pose with all 17 bone names matching `pc487/src/engine/rigged.js`.
At runtime `pc487/src/engine/cousinPlayerModel.js` loads the GLB as the player character,
synchronizes the skeleton with `player.js` procedural idle/walk/shoot/aim/crouch/FP animations,
and swaps the weapon socket to the cousin's right hand. The procedural rigged humanoid remains
as a fallback if the GLB fails to load.
