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
- `pc487/blender/cousin_player.blend` — editable scene saved with `--save`
