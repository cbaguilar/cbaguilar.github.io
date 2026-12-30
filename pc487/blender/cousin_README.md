# Cousin Player Character — Blender source

`cousin_player.py` builds a stylized player character based on the reference photos:

- dark curly top (dense ringlet/clump curls) with short faded sides and sideburns
- warm light-medium tan skin, brown eyes, thick dark brows, straight nose with defined tip, defined cheekbones/jawline, medium lips
- thin neat mustache + trimmed chin goatee grown on the sampled face surface (no floating stubble strokes)
- black crew-neck tee with white script **Dirtbags** chest print, underline and LB monogram
- light-blue loose straight jeans with cuffs and side seams
- black stripe sneakers with off-white soles
- silver pistol in his extended left hand, right hand resting at the pocket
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

This consolidates the 625 source parts into **4 compact skinned meshes sharing one skeleton**:

| Mesh | Parts | Tris |
| --- | --- | --- |
| `Cousin_Body` | head/face/eyes/lips/ears/neck/arms/hands/watch/tattoo | 9,499 |
| `Cousin_Clothes` | Dirtbags tee + print, jeans, seams, sneakers | 8,500 |
| `Cousin_Hair` | curls/clumps, faded sides, brows, mustache, goatee | 14,500 |
| `Cousin_Pistol` | silver pistol | 1,200 |

Total ~33.7k tris, 1.1 MB GLB, 22 nodes, 4 meshes, 1 skin with 17 joints.

- `pc487/assets/models/cousin_player.glb`
- `pc487/assets/models/cousin_player.meta.json`
- `pc487/blender/cousin_player_game.blend` — consolidated game-ready scene

The bind pose is the hero stance (left arm extended holding the pistol); re-bind in an A/T-pose
before driving it from the PC487 gameplay animation/ragdoll controller.
