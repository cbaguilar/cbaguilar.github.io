# CEMEX Cement Mixer — procedural Blender source

`cement_truck.py` builds a stylized late-1990s/2000s CEMEX front-discharge mixer truck completely
from Python (`bpy` + `bmesh`): conventional long-hood white tractor, chrome grille/bumper, red/blue
CEMEX drum livery, tinted cab glass, mirrors, exhaust stacks, chrome/white fuel and water tanks,
tandem dual rear wheels with deep-dish chrome rims, mixer pedestal, hopper, two-stage pour chute,
side ladder tower and reflective deck stripes.

The cab is a hollow shell with a full interior for first-person driving: driver + passenger seats
(vinyl/fabric, bolsters, headrests, pedestals, seatbelts), dashboard with padded top, glovebox,
center stack, vents, radio/climate controls, instrument binnacle with lit gauges/needles, tilt
steering column and separate `SteeringWheel*` mesh (animated with steering input in game), pedals,
door cards/armrests/window cranks, floor mat, headliner, sun visors and a functional rear-view
mirror mounted from the headliner. The cab back wall has a framed rear window so the rear-view
mirror can see past the seats toward the mixer drum. The exterior mirror panes use `TruckMirrorGlass`
(exported as `Body_TruckMirrorGlass`) and the interior mirror uses `InteriorMirrorGlass`
(`Body_InteriorMirrorGlass`), both aimed with `aim_mirror()` for the driver's sight line. Two
`InteriorMirrorAnchor` / `InteriorMirrorNormalPoint` empties export the interior mirror plane. The
windshield, side windows and rear window use semi-transparent tinted glass so the interior reads
from outside and the road is visible from the cockpit.

The scene includes a procedural worn-asphalt lot, concrete wall, clustered low-poly tree line, a
warm low sun, gradient sky and shallow depth of field. Cycles CPU + AgX + OpenImageDenoise is used.

## Run

```bash
# hero front 3/4 (1024×576, 24 samples, denoised)
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --hero

# rear 3/4
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --rear

# close-up of the mixer/chute/ladder side
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --detail

# first-person cab interior view (driver eye)
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --interior
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --interior-preview

# both main views + save cemex_truck.blend
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --save

# quick 800×450 preview of the hero view (add --both for rear too)
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --preview --both
```

Outputs land in `pc487/blender/renders/`:

- `cemex_front34.png` — front-left hero 3/4
- `cemex_rear34.png` — rear-left 3/4 showing drum livery, ladder, hopper and chute
- `cemex_detail_rear.png` — tighter detail view of the rear mixer assembly
- `cemex_truck.blend` — saved scene when run with `--save`

The script is deterministic aside from the seeded tree scatter metadata; rerun commands reproduce the
same truck. Model dimensions are in metres: ~9.6 m long (with chute), ~2.6 m wide, ~4.1 m tall.

## Game export (PC487)

The drivable cement mixer in the game now loads the exported GLB as a visual replacement for the
procedural mixer (keeping the existing physics, collision, damage and driving controller):

```bash
~/.local/bin/blender -b --python pc487/blender/cement_truck.py -- --export-glb
```

This writes:

- `pc487/assets/models/cement_truck.glb` — optimized game model (~61.3k triangles, 32 meshes, 37 nodes)
- `pc487/assets/models/cement_truck.meta.json` — pivots, interior driver-eye/steering anchors and source metadata

`vehicle.js` loads the GLB asynchronously, removes the procedural mesh, and rebuilds wheel steer/spin
pivots plus a tilted drum-spin pivot in vehicle-local space. It also reads the exported
`DriverEyeAnchor` and `SteeringWheelPivot` nodes: the driver anchor drives the cockpit camera and the
steering wheel pivot is rotated from `movement.steeringAngle` each frame. `TintedGlass` is tuned in
Babylon as alpha-blended see-through glass. `TruckMirrorGlass` (side mirrors) receives a 256px
`ReflectionProbe` cube map refreshed every 10 frames with truck meshes excluded, while
`InteriorMirrorGlass` becomes a true planar `MirrorTexture` (384px, refreshed while the cockpit view
is active) rendering the cab, seats, rear window, mixer drum and world behind except the mirror pane
itself. The exported mirror anchor/normal empties update the mirror plane every frame. If the
GLB is missing or fails to load, the procedural mixer remains as fallback.
