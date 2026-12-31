# PC487

Browser-playable BabylonJS prototype hosted under `/pc487/`.

## Local Development

From the repository root:

```bash
python3 -m http.server 8000
```

Then open:

```text
http://localhost:8000/pc487/
```

The first version is intentionally no-build: `index.html` loads BabylonJS from the CDN and the local source files use browser-native ES modules. The current prototype uses a flat world plane so movement work stays fast.

The world includes early blockout pedestrians alongside the custom player character.

## Player Character

There are five playable PCs, built as Blender-authored, A-pose-rigged, vertex-colored assets with a
shared 17-bone skeleton:

- **Christian** (default) — `assets/models/christian_player.glb` / `christianPlayerModel.js` — frog bucket hat, golden hoodie with stacked-sun-rings graphic, headphones, cargo trousers, chunky sneakers (~26.3k tris).
- **Tim** — `assets/models/tim_player.glb` / `timPlayerModel.js` — sharp jawline, wavy golden-brown hair, thin rectangular glasses, light-blue short-sleeve chambray shirt, black backpack, stone shorts, trail shoes (~26.3k tris).
- **CDL Drizzy** — `assets/models/drake_player.glb` / `drakePlayerModel.js` — stylized Drake likeness (full beard, buzz/fade, gold owl chain) in a CEMEX hard hat and lime hi-vis uniform (~26.3k tris).
- **Danny** — `assets/models/danny_player.glb` / `dannyPlayerModel.js` — neon-green alien onesie (~26k tris).
- **Benji** — `assets/models/cousin_player.glb` / `cousinPlayerModel.js` — black Dirtbags script tee, light-blue jeans, black stripe sneakers (~26.5k tris).

Each GLB has a single `*_Character` mesh (~25–26k tris, one vertex-colored material) and a separate
hidden prop slot; PC487's own equipped weapons are placed in the character's right hand. The `PC:` HUD
button / `P` key cycles Christian → Tim → CDL Drizzy → Danny → Benji without resetting inventory or the equipped gun.
`?player=christian`, `?player=tim` (alias `?player=timothy` / `?player=timmy`), `?player=drake` (aliases `drizzy`, `cdldrizzy`, `cdl`, `aubrey`), `?player=danny`, or
`?player=benji` (alias `?player=cousin` / `?player=benjamin`) picks the starting PC, and the last choice
is kept in the URL. If a GLB fails to load, the next PC in the roster is tried and the older procedural
humanoid remains the final fallback. See `pc487/blender/CHRISTIAN_README.md`, `pc487/blender/TIM_README.md`, `pc487/blender/DRAKE_README.md`,
`pc487/blender/DANNY_README.md`, `pc487/blender/cousin_README.md`, and the `*_player.meta.json` files for
Blender source/export/integration notes.

## Controls

- `WASD`: move on foot or drive.
- `J` or the mobile Jump button: jump on foot. Jumping stands you up if crouched.
- `C` (or L3 on PS4 / mobile Crouch): toggle crouch. Crouching slows you down, lowers your profile (harder for mafia AK fire to hit), and keeps your gun steady while aiming.
- `E`: enter or exit the nearby vehicle (the cement mixer now uses the Blender-authored CEMEX truck GLB, `assets/models/cement_truck.glb`, with independent steering/spinning wheels, rotating mixer drum, a fully modeled cab interior — seats, dashboard/gauges, steering wheel, pedals, door panels and see-through tinted windows — and live reflective mirrors: the exterior side mirrors use a cube reflection probe to show the road/scenery behind, while the slim interior rear-view mirror is a true planar mirror showing the actual rear cab, rear window and mixer drum behind the seats).
- `F`: pick up a nearby item.
- `P` (or the `PC: ...` HUD button): cycle the player character between Christian, Tim, CDL Drizzy, Danny, and Benji. `?player=christian`, `?player=tim`, `?player=drake`, `?player=danny`, or `?player=benji` (alias `?player=cousin`) picks the starting PC, and the last choice is remembered in the URL.
- `V` (or R3 on PS4 / the 1st Person button): toggle first-person view. On desktop, entering first-person captures the mouse Minecraft-style (Pointer Lock): moving the mouse looks around without holding a button, left click fires/aims along the crosshair, and `Esc` releases the mouse (click the view to recapture, or right-drag as fallback). On foot the camera sits at eye height. While driving the CEMEX truck, `V` / the `1st` button switches between the chase camera and a driver's-seat cockpit view showing the steering wheel, gauge cluster, dash, pedals, door panels and view through the tinted windshield/side windows; the steering wheel turns with `A/D` (rotating in the wheel plane) and the camera follows the truck through turns while mouse look / drag still works. Touch/mobile uses drag-to-look and keeps the `1st` button available while driving.
- Mafia camp east of the starting wash: two blacked-out pickups (both drivable — press `E` near one), armed guards and the boss (sombrero + gold chain). They stay calm unless you shoot them; once provoked, the camp returns fire with AK tracers and drains your health. When your health hits zero the PC ragdoll-crumples to the ground, the camera slowly pans around the body under a cinematic **WASTED / Respawning…** screen for about 3.4 seconds, then you respawn at the mudpit (guns/items kept) and the mafia resets to their guard posts. The same wasted sequence applies to the Air Force patrols and first-person deaths. Pick up the **Cuerno de Chivo** (AK-47) on the ground by the camp; it hits harder and has longer range than the pistol.
- Left click or `Space`: shoot the equipped pistol (mobile: Fire). With no weapon equipped, holding Aim squares up into a two-fist boxing guard (third-person body pose and dual first-person fists); the same fire input throws an aggressive alternating right/left punch with a reel-back wind-up, torso/hip twist, swing-out, and follow-through, dealing 14 damage at ~2.3 m reach. Punches stop at cover and can drop an NPC. Thrown rocks use an overhand wind-up, release, and follow-through animation (third-person right arm overhead plus first-person rock viewmodel), with the rock leaving the hand at release. Bullets, rock throws and NPC rifle fire are stopped by walls, buildings, trees, fences and hills, spawning a small impact spark on cover; aiming cannot lock through solid cover. Stray mafia or Air Force fire that hits another faction damages them and starts a faction firefight (for example "Mafia and Air Force are trading fire!").
- Desktop: hold the right mouse button to aim over the shoulder (drag while aiming to sweep); left click fires where the reticle points. While aiming the character strafes and locks onto a target under the reticle (reticle turns red).
- Touch: use the left joystick to move, drag the right side to orbit, and use the reticle with Fire and Jump. Tap Aim to lock the camera over the shoulder and auto-lock targets until tapped again.
- `E` near the truck (or the mobile Enter button): drive. `W/S` throttle, brake and reverse, `A/D` steer, and hold `Space` (or `B` / the mobile Brake button) for the handbrake. Steering is speed-sensitive, the truck body leans under braking/cornering, slopes pull it downhill, and the mixer drum spins faster as you drive. Left click or R2 still fires the equipped weapon from the cab. Press `V` / `1st` for the interior cockpit view (only the CEMEX truck has a modeled cab; pickup chase camera stays third-person).
- `E` near the airbase jet (or the mobile Enter button): fly it. `W/S` or the triggers control throttle, the left stick is a flight stick (pitch and roll), and the right stick is rudder. On touch, the joystick handles throttle and roll, and Climb/Dive handle pitch.

### PS4 / Standard Gamepad

Plug in or pair a DualShock 4 (or any gamepad with the standard mapping) and press a button to wake it up.

- Left stick: move on foot, throttle/steer the truck, or pitch/roll the jet like a flight stick.
- Right stick: orbit the camera on foot and in the truck; rudder in the jet.
- Cross: jump (or advance dialogue).
- Hold L2: aim over the shoulder with target lock. R2 or R1: fire the equipped weapon; R2/L2 also throttle the jet.
- Circle: handbrake while driving.
- Square: pick up items / gather rocks.
- L1: cycle weapons.
- Triangle: enter or exit a vehicle, mount, or the jet.
- D-pad up/down: pitch up or down while flying.
- Options: advance dialogue.

The **Jurupa Mammoth** — a big rusted sheet-steel mammoth sculpture with raised trunk and sweeping tusks — stands on a dry golden hilltop west of the starting wash, overlooking the river and city (it shows up as a copper diamond on the radar).

A junky metal shed west of the wash is run by three twitchy guys in cheap suits. Steal loot around the map (copper wire, catalytic converter, laptop, power drill, copper pipe, brass valves) and press `E` at the shed to fence it for cash (shown in the inventory panel). Defeated humanoid NPCs now go limp with procedural ragdoll falls, sliding and limb flailing.

A patrol drone circles low over the wash/river corridor at roughly roof height. It can be shot down with any firearm (it respawns after a few seconds).

The airbase and parked jet are in the northeast part of the map, beyond the truck. The jet is an arcade flight prototype: it can take off, climb, bank-turn, dive, and land, and exiting returns the player to the runway. Five helmeted Air Force soldiers in olive fatigues and plate vests patrol the runway, gate, apron, hangar and fuel depot with service rifles. Entering the base fence line triggers a trespass warning, then bursts of rifle fire; shooting a soldier alerts the whole base. Leaving the base for a few seconds makes them stand down and resume patrol, and dying resets them to their beats.
