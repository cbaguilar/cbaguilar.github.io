import { GAMEPAD_BUTTONS, getGamepadMoveInput, isGamepadButtonDown } from "./gamepad.js";
import { createMafiaPickupMesh, MAFIA_TRUCKS } from "./mafia.js";
import { mergeLocalChildrenByMaterial } from "./merge.js";
import { getMobileMoveInput } from "./mobileInput.js";

const WORLD_LIMIT = 86;
const ENTER_DISTANCE = 7;
const VEHICLE_COLLISION_RADIUS = 4.25;
const SURFACE_DAMAGE_MIN_SPEED = 9;
const SURFACE_DAMAGE_MAX_SPEED = 24;
const SURFACE_DAMAGE_COOLDOWN_SECONDS = 0.55;
const SMOKE_DAMAGE = 45;
const FIRE_DAMAGE = 74;
const DESTROYED_DAMAGE = 100;

const MAX_FORWARD_SPEED = 26;
const MAX_REVERSE_SPEED = 9;
const ENGINE_ACCELERATION = 7.2;
const BRAKE_DECELERATION = 24;
const WHEEL_BASE = 5.8;
const WHEEL_RADIUS = 0.62;
const GRAVITY_ACCEL = 7.5;

export function createVehicleController({ scene, collisionWorld, terrain = null, options = {} }) {
    const mesh = options.mesh ?? createVehicleMesh(scene);
    const ownsInput = !options.input;
    const input = options.input ?? createInputState();
    const settings = {
        maxForward: MAX_FORWARD_SPEED,
        maxReverse: MAX_REVERSE_SPEED,
        acceleration: ENGINE_ACCELERATION,
        brakeDeceleration: BRAKE_DECELERATION,
        wheelBase: WHEEL_BASE,
        wheelRadius: WHEEL_RADIUS,
        gravityAccel: GRAVITY_ACCEL,
        collisionRadius: VEHICLE_COLLISION_RADIUS,
        collisionCircleOffset: 2.75,
        collisionCircleRadius: 2.25,
        enterDistance: ENTER_DISTANCE,
        rootHeight: 0.8,
        label: "Cement truck",
        ...options.tuning,
    };
    const movement = {
        speed: 0,
        velocity: new BABYLON.Vector3(),
        steeringAngle: 0,
        wheelSpin: 0,
        rearWheelSpin: 0,
        bodyPitch: 0,
        bodyRoll: 0,
        mixerSpin: 0,
        handbrake: false,
        active: false,
        damage: 0,
        damageCooldown: 0,
        destroyed: false,
        smokeEffect: null,
        fireEffect: null,
        exploded: false,
    };

    const spawn = options.spawn ?? { x: 72, z: 23, rotationY: BABYLON.Tools.ToRadians(28) };
    mesh.position.set(spawn.x, settings.rootHeight + (terrain?.getHeightAt(spawn.x, spawn.z) ?? 0), spawn.z);
    mesh.rotation.y = spawn.rotationY;

    let terrainPoseInitialized = false;
    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;
        updateVehicle({ mesh, collisionWorld, terrain, input, movement, deltaSeconds, settings });
        if (movement.active || !terrainPoseInitialized) {
            updateVehicleTerrainPose(mesh, terrain, movement, settings.rootHeight);
            terrainPoseInitialized = true;
        }
        updateDrumSpin(mesh, movement, deltaSeconds, settings);
        updateSteeringWheelVisual(mesh, movement);
        updateTruckMirrors(mesh);
    });

    return {
        mesh,
        settings,
        get label() {
            return settings.label;
        },
        get active() {
            return movement.active;
        },
        get speed() {
            return movement.speed;
        },
        get damage() {
            return movement.damage;
        },
        get destroyed() {
            return movement.destroyed;
        },
        get handbrake() {
            return movement.handbrake;
        },
        get forward() {
            return getForward(mesh);
        },
        get velocity() {
            return movement.velocity;
        },
        applyImpactSlowdown(multiplier) {
            movement.speed *= multiplier;
            movement.velocity.scaleInPlace(multiplier);
        },
        pushBy(x, z) {
            mesh.position.x = clamp(mesh.position.x + x, -WORLD_LIMIT, WORLD_LIMIT);
            mesh.position.z = clamp(mesh.position.z + z, -WORLD_LIMIT, WORLD_LIMIT);
        },
        applyImpulse(x, z) {
            movement.velocity.x += x;
            movement.velocity.z += z;
            const forward = getForward(mesh);
            movement.speed = movement.velocity.x * forward.x + movement.velocity.z * forward.z;
        },
        applyTestDamage(amount) {
            movement.damage = clamp(movement.damage + amount, 0, DESTROYED_DAMAGE);
            updateVehicleDamageVisuals(mesh, movement.damage);

            if (movement.damage >= DESTROYED_DAMAGE) {
                destroyVehicle(mesh, movement);
            } else {
                updateVehicleDamageEffects(mesh, movement);
            }
        },
        canEnter(playerMesh) {
            return !movement.destroyed && BABYLON.Vector3.Distance(playerMesh.position, mesh.position) <= settings.enterDistance;
        },
        enter() {
            if (movement.destroyed) {
                return;
            }

            movement.active = true;
        },
        exit(playerMesh) {
            movement.active = false;
            movement.speed = 0;
            movement.velocity.setAll(0);
            movement.steeringAngle = 0;
            movement.handbrake = false;
            const exitOffset = getForward(mesh).scale(-4.8).add(getRight(mesh).scale(3.2));
            const exitX = clamp(mesh.position.x + exitOffset.x, -WORLD_LIMIT, WORLD_LIMIT);
            const exitZ = clamp(mesh.position.z + exitOffset.z, -WORLD_LIMIT, WORLD_LIMIT);
            playerMesh.position.set(exitX, 1 + (terrain?.getHeightAt(exitX, exitZ) ?? 0), exitZ);
            playerMesh.rotation.y = mesh.rotation.y;
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            movement.smokeEffect?.dispose();
            movement.fireEffect?.dispose();
            if (ownsInput) {
                input.dispose();
            }
            mesh.dispose(false, true);
        },
    };
}

function createVehicleMesh(scene) {
    const root = BABYLON.MeshBuilder.CreateBox(
        "vehicleProxy",
        {
            width: 4.8,
            height: 1.6,
            depth: 9.6,
        },
        scene,
    );
    root.visibility = 0;

    const paint = makeMaterial(scene, "truckWhitePaint", 0.87, 0.86, 0.82, 0.2);
    const chrome = makeMaterial(scene, "truckChrome", 0.68, 0.7, 0.72, 0.75);
    const darkTrim = makeMaterial(scene, "truckDarkTrim", 0.055, 0.06, 0.06, 0.12);
    const railMetal = makeMaterial(scene, "truckFrameMetal", 0.17, 0.18, 0.18, 0.15);
    const glass = makeMaterial(scene, "truckGlass", 0.05, 0.12, 0.16, 0.85);
    const tireMaterial = makeMaterial(scene, "vehicleTires", 0.018, 0.018, 0.017, 0.04);
    const rimMaterial = makeMaterial(scene, "truckWheelRims", 0.58, 0.6, 0.61, 0.55);
    const redStripe = makeMaterial(scene, "mixerRedStripe", 0.64, 0.035, 0.035, 0.25);
    const blueStripe = makeMaterial(scene, "mixerBlueStripe", 0.022, 0.075, 0.28, 0.25);
    const amberMaterial = makeMaterial(scene, "truckAmberLights", 1.0, 0.5, 0.07, 0.1);
    amberMaterial.emissiveColor = new BABYLON.Color3(0.36, 0.15, 0.01);
    const headlightMaterial = makeMaterial(scene, "truckHeadlights", 0.95, 0.93, 0.85, 0.35);
    headlightMaterial.emissiveColor = new BABYLON.Color3(0.42, 0.4, 0.32);
    const brakeLightMaterial = makeMaterial(scene, "truckBrakeLights", 0.34, 0.025, 0.02, 0.2);
    const reverseLightMaterial = makeMaterial(scene, "truckReverseLights", 0.66, 0.65, 0.58, 0.25);
    const dentMaterial = makeMaterial(scene, "truckImpactScars", 0.08, 0.07, 0.055, 0.05);

    // Chassis rails and rear mixer subframe.
    addBox(scene, root, "truckChassisRailL", { width: 0.28, height: 0.38, depth: 8.9 }, [-0.92, 0.46, 0.35], railMetal);
    addBox(scene, root, "truckChassisRailR", { width: 0.28, height: 0.38, depth: 8.9 }, [0.92, 0.46, 0.35], railMetal);
    addBox(scene, root, "rearMixerFrame", { width: 3.45, height: 0.3, depth: 5.05 }, [0, 0.68, -1.45], paint);
    addBox(scene, root, "rearFrameCross", { width: 3.9, height: 0.34, depth: 0.28 }, [0, 0.55, -4.25], paint);

    // Conventional cab and long hood.
    addBox(scene, root, "truckCabLower", { width: 3.2, height: 1.28, depth: 2.25 }, [0, 1.12, 2.28], paint);
    addBox(scene, root, "truckCabUpper", { width: 3.02, height: 0.88, depth: 1.95 }, [0, 2.16, 2.18], paint);
    addBox(scene, root, "truckCabRoof", { width: 3.05, height: 0.12, depth: 2.02 }, [0, 2.65, 2.17], paint);
    addBox(scene, root, "truckHood", { width: 2.72, height: 0.72, depth: 2.05 }, [0, 1.0, 4.42], paint);
    addBox(scene, root, "truckHoodTop", { width: 2.3, height: 0.22, depth: 1.85 }, [0, 1.42, 4.32], paint);

    const windshield = addBox(scene, root, "truckWindshield", { width: 2.62, height: 0.7, depth: 0.06 }, [0, 2.14, 3.16], glass);
    windshield.rotation.x = BABYLON.Tools.ToRadians(-7);
    addBox(scene, root, "truckSideWindowL", { width: 0.05, height: 0.62, depth: 0.95 }, [-1.53, 2.14, 2.38], glass);
    addBox(scene, root, "truckSideWindowR", { width: 0.05, height: 0.62, depth: 0.95 }, [1.53, 2.14, 2.38], glass);
    addBox(scene, root, "truckDoorLineL", { width: 0.035, height: 1.35, depth: 0.05 }, [-1.62, 1.35, 2.75], darkTrim);
    addBox(scene, root, "truckDoorLineR", { width: 0.035, height: 1.35, depth: 0.05 }, [1.62, 1.35, 2.75], darkTrim);
    addBox(scene, root, "truckDoorHandleL", { width: 0.06, height: 0.08, depth: 0.28 }, [-1.64, 1.56, 2.05], chrome);
    addBox(scene, root, "truckDoorHandleR", { width: 0.06, height: 0.08, depth: 0.28 }, [1.64, 1.56, 2.05], chrome);

    // Roof visor, marker lights, mirrors and exhaust stacks.
    const visor = addBox(scene, root, "truckRoofVisor", { width: 3.02, height: 0.1, depth: 0.5 }, [0, 2.66, 2.95], paint);
    visor.rotation.x = BABYLON.Tools.ToRadians(-12);

    for (let i = 0; i < 5; i += 1) {
        const marker = addSphere(scene, root, "truckRoofMarker", 0.14, [-1.1 + i * 0.55, 2.73, 2.78], amberMaterial);
        marker.scaling.y = 0.75;
    }

    for (const side of [-1, 1]) {
        addBox(scene, root, `truckMirrorArm${side}`, { width: 0.4, height: 0.05, depth: 0.06 }, [side * 1.82, 2.2, 3.08], darkTrim);
        addBox(scene, root, `truckMirror${side}`, { width: 0.12, height: 0.52, depth: 0.34 }, [side * 1.98, 2.05, 3.12], darkTrim);
        addCylinder(scene, root, `truckExhaust${side}`, { diameter: 0.2, height: 2.35 }, [side * 1.86, 2.05, 1.02], chrome);
        addBox(scene, root, `truckExhaustShield${side}`, { width: 0.26, height: 0.85, depth: 0.26 }, [side * 1.86, 1.75, 1.02], darkTrim);

        // Steps and fuel/battery boxes under the cab.
        addBox(scene, root, `truckStepUpper${side}`, { width: 0.46, height: 0.1, depth: 1.05 }, [side * 1.78, 0.36, 2.35], chrome);
        addBox(scene, root, `truckStepLower${side}`, { width: 0.46, height: 0.1, depth: 1.05 }, [side * 1.88, 0.05, 2.35], darkTrim);
        addBox(scene, root, `truckCabFender${side}`, { width: 0.62, height: 0.42, depth: 1.65 }, [side * 1.92, 0.75, 2.55], paint);
    }

    // Fuel tank on the left, battery/tool box on the right.
    const fuelTank = BABYLON.MeshBuilder.CreateCylinder(
        "truckFuelTank",
        { diameter: 0.74, height: 1.85, tessellation: 18 },
        scene,
    );
    fuelTank.parent = root;
    fuelTank.position.set(-1.93, 0.42, 0.95);
    fuelTank.rotation.x = Math.PI / 2;
    fuelTank.material = chrome;
    addBox(scene, root, "truckFuelTankStrapA", { width: 0.8, height: 0.08, depth: 0.12 }, [-1.93, 0.42, 0.5], darkTrim);
    addBox(scene, root, "truckFuelTankStrapB", { width: 0.8, height: 0.08, depth: 0.12 }, [-1.93, 0.42, 1.4], darkTrim);
    addBox(scene, root, "truckBatteryBox", { width: 0.72, height: 0.58, depth: 1.0 }, [1.93, 0.42, 1.25], paint);
    addBox(scene, root, "truckBatteryBoxLid", { width: 0.74, height: 0.08, depth: 1.02 }, [1.93, 0.72, 1.25], chrome);

    // Chrome grille, front bumper, fenders, headlights.
    addBox(scene, root, "truckGrilleFrame", { width: 2.12, height: 1.02, depth: 0.12 }, [0, 1.0, 5.42], chrome);
    addBox(scene, root, "truckGrilleCore", { width: 1.82, height: 0.86, depth: 0.14 }, [0, 1.0, 5.46], darkTrim);
    for (let i = 0; i < 8; i += 1) {
        addBox(scene, root, "truckGrilleBar", { width: 0.07, height: 0.82, depth: 0.06 }, [-0.77 + i * 0.22, 1.0, 5.53], chrome);
    }
    addBox(scene, root, "truckGrilleTopTrim", { width: 2.24, height: 0.1, depth: 0.18 }, [0, 1.55, 5.42], chrome);
    addBox(scene, root, "frontBumper", { width: 4.16, height: 0.4, depth: 0.42 }, [0, 0.26, 5.48], chrome);
    addBox(scene, root, "frontBumperLower", { width: 3.7, height: 0.18, depth: 0.26 }, [0, 0.01, 5.5], darkTrim);

    for (const side of [-1, 1]) {
        addBox(scene, root, `truckFrontFender${side}`, { width: 0.78, height: 0.46, depth: 1.72 }, [side * 1.94, 0.67, 4.04], paint);
        addBox(scene, root, `truckHeadlightBezel${side}`, { width: 0.42, height: 0.34, depth: 0.12 }, [side * 1.36, 0.86, 5.38], chrome);
        const light = addBox(scene, root, `truckHeadlight${side}`, { width: 0.3, height: 0.24, depth: 0.06 }, [side * 1.36, 0.86, 5.46], headlightMaterial);
        light.material = headlightMaterial;
        addBox(scene, root, `truckAmberSignal${side}`, { width: 0.24, height: 0.16, depth: 0.08 }, [side * 1.78, 0.62, 5.44], amberMaterial);
    }

    // Mirrored cab-door CEMEX-style decals.
    const doorLogoMaterial = createLogoMaterial(scene, "truckDoorLogoMaterial", 256, 96, "CEMEX", 1.0, true);
    for (const side of [-1, 1]) {
        const logo = BABYLON.MeshBuilder.CreatePlane("truckDoorLogo", { width: 1.15, height: 0.42 }, scene);
        logo.parent = root;
        logo.position.set(side * 1.64, 1.42, 2.28);
        logo.rotation.y = side * Math.PI / 2;
        logo.material = doorLogoMaterial;
        logo.isPickable = false;
    }

    // Mixer drum with a tilted axis and a spinning shell.
    const drumTilt = new BABYLON.TransformNode("mixerDrumTilt", scene);
    drumTilt.parent = root;
    drumTilt.position.set(0, 1.86, -1.42);
    drumTilt.rotation.x = -Math.PI / 2 + 0.13;

    const drumSpin = new BABYLON.TransformNode("mixerDrumSpin", scene);
    drumSpin.parent = drumTilt;

    const drumProfile = [
        { y: -2.3, r: 0.66 },
        { y: -2.0, r: 0.94 },
        { y: -1.68, r: 1.16 },
        { y: -1.12, r: 1.32 },
        { y: -0.5, r: 1.4 },
        { y: 0.4, r: 1.43 },
        { y: 1.1, r: 1.44 },
        { y: 1.82, r: 1.23 },
        { y: 2.12, r: 1.03 },
        { y: 2.3, r: 0.92 },
    ];

    for (let i = 0; i < drumProfile.length - 1; i += 1) {
        const from = drumProfile[i];
        const to = drumProfile[i + 1];
        addCylinder(
            scene,
            drumSpin,
            `mixerDrumShell${i}`,
            {
                diameterBottom: from.r * 2,
                diameterTop: to.r * 2,
                height: to.y - from.y,
                tessellation: 28,
            },
            [0, (from.y + to.y) / 2, 0],
            paint,
        );
    }
    addSphere(scene, drumSpin, "mixerDrumFrontCap", 1.32, [0, -2.32, 0], paint).scaling.set(1, 0.5, 1);
    addCylinder(scene, drumSpin, "mixerDrumRearOpening", { diameter: 1.72, height: 0.06, tessellation: 28 }, [0, 2.31, 0], darkTrim);

    // Red and blue livery bands that spin with the shell.
    addCylinder(
        scene,
        drumSpin,
        "mixerBlueBand",
        {
            diameterBottom: 2.38,
            diameterTop: 2.68,
            height: 0.58,
            tessellation: 28,
        },
        [0, -1.4, 0],
        blueStripe,
    );
    addCylinder(
        scene,
        drumSpin,
        "mixerRedBand",
        {
            diameterBottom: 2.75,
            diameterTop: 2.86,
            height: 0.62,
            tessellation: 28,
        },
        [0, -0.81, 0],
        redStripe,
    );

    // Rotating logos and rivet rows make the drum spin readable.
    const drumLogoMaterial = createLogoMaterial(scene, "mixerDrumLogoMaterial", 256, 96, "CEMEX", 1.0);
    for (const angle of [0, Math.PI * 0.52, Math.PI * 1.08, Math.PI * 1.55]) {
        const logo = BABYLON.MeshBuilder.CreatePlane("mixerDrumLogo", { width: 1.25, height: 0.46 }, scene);
        logo.parent = drumSpin;
        logo.position.set(Math.sin(angle) * 1.45, 0.42, Math.cos(angle) * 1.45);
        logo.rotation.y = angle;
        logo.material = drumLogoMaterial;
        logo.isPickable = false;
    }
    for (const angle of [Math.PI / 2, Math.PI * 1.5]) {
        for (let i = 0; i < 7; i += 1) {
            addSphere(
                scene,
                drumSpin,
                "mixerDrumRivet",
                0.075,
                [Math.sin(angle) * 1.445, -1.05 + i * 0.48, Math.cos(angle) * 1.445],
                chrome,
            );
        }
    }

    // Mixer pedestals, rollers, hopper, chute, ladder, water tank.
    addBox(scene, root, "mixerFrontPedestal", { width: 2.0, height: 0.75, depth: 0.5 }, [0, 1.1, 0.72], paint);
    addBox(scene, root, "mixerRearPedestal", { width: 2.0, height: 1.15, depth: 0.5 }, [0, 1.25, -3.05], paint);
    addBox(scene, root, "mixerFrontRoller", { width: 1.6, height: 0.22, depth: 0.32 }, [0, 1.24, 0.62], railMetal);
    addBox(scene, root, "mixerRearRoller", { width: 1.6, height: 0.22, depth: 0.32 }, [0, 1.44, -3.16], railMetal);

    const hopper = BABYLON.MeshBuilder.CreateCylinder(
        "mixerHopper",
        { diameterTop: 1.72, diameterBottom: 0.92, height: 0.95, tessellation: 4 },
        scene,
    );
    hopper.parent = root;
    hopper.position.set(0, 2.28, -3.92);
    hopper.rotation.y = Math.PI / 4;
    hopper.rotation.x = BABYLON.Tools.ToRadians(-14);
    hopper.material = paint;

    const chuteUpper = addBox(scene, root, "pourChuteUpper", { width: 1.12, height: 0.24, depth: 2.3 }, [0, 1.62, -4.95], paint);
    chuteUpper.rotation.x = BABYLON.Tools.ToRadians(-20);
    const chuteLower = addBox(scene, root, "pourChuteLower", { width: 0.92, height: 0.2, depth: 1.2 }, [0, 1.02, -6.35], paint);
    chuteLower.rotation.x = BABYLON.Tools.ToRadians(-32);
    addBox(scene, root, "pourChuteLip", { width: 0.88, height: 0.16, depth: 0.14 }, [0, 0.66, -6.9], darkTrim).rotation.x = BABYLON.Tools.ToRadians(-32);

    // Rear access ladder on the right side.
    for (const z of [-3.28, -2.72]) {
        addBox(scene, root, "mixerLadderRail", { width: 0.08, height: 2.15, depth: 0.08 }, [1.36, 1.72, z], chrome);
    }
    for (let i = 0; i < 5; i += 1) {
        addBox(scene, root, "mixerLadderRung", { width: 0.08, height: 0.07, depth: 0.56 }, [1.36, 0.78 + i * 0.38, -3.0], chrome);
    }
    addBox(scene, root, "mixerLadderTopGuard", { width: 0.08, height: 0.74, depth: 0.08 }, [1.36, 2.36, -3.28], chrome);

    const waterTank = BABYLON.MeshBuilder.CreateCylinder(
        "mixerWaterTank",
        { diameter: 0.58, height: 1.65, tessellation: 16 },
        scene,
    );
    waterTank.parent = root;
    waterTank.position.set(-1.5, 1.02, -0.05);
    waterTank.rotation.x = Math.PI / 2;
    waterTank.material = chrome;

    // Rear mudguards, tail lights, license plate and mudflaps.
    for (const side of [-1, 1]) {
        addBox(scene, root, `truckRearFender${side}`, { width: 0.98, height: 0.14, depth: 3.15 }, [side * 1.86, 0.62, -2.42], paint);
        addBox(scene, root, `truckRearMudflap${side}`, { width: 0.78, height: 0.6, depth: 0.08 }, [side * 1.9, 0.27, -3.82], darkTrim);
        addBox(scene, root, `truckTailLight${side}`, { width: 0.34, height: 0.26, depth: 0.08 }, [side * 1.38, 0.86, -4.4], brakeLightMaterial);
        addBox(scene, root, `truckReverseLight${side}`, { width: 0.22, height: 0.18, depth: 0.09 }, [side * 1.04, 0.86, -4.4], reverseLightMaterial);
    }
    addBox(scene, root, "truckLicensePlate", { width: 0.46, height: 0.24, depth: 0.04 }, [0, 0.84, -4.42], paint);
    addBox(scene, root, "rearTaillightBar", { width: 3.1, height: 0.16, depth: 0.14 }, [0, 0.62, -4.34], chrome);

    const wheelSpecs = [
        { position: [-2.0, -0.2, 4.04], steers: true, radius: WHEEL_RADIUS, width: 0.52 },
        { position: [2.0, -0.2, 4.04], steers: true, radius: WHEEL_RADIUS, width: 0.52 },
        { position: [-1.96, -0.2, -1.78], steers: false, radius: WHEEL_RADIUS, width: 0.74, dual: true },
        { position: [1.96, -0.2, -1.78], steers: false, radius: WHEEL_RADIUS, width: 0.74, dual: true },
        { position: [-1.96, -0.2, -2.96], steers: false, radius: WHEEL_RADIUS, width: 0.74, dual: true },
        { position: [1.96, -0.2, -2.96], steers: false, radius: WHEEL_RADIUS, width: 0.74, dual: true },
    ];

    const wheels = [];

    for (const spec of wheelSpecs) {
        const wheel = createWheel(scene, root, tireMaterial, rimMaterial, spec);
        wheel.root.position.set(spec.position[0], spec.position[1], spec.position[2]);
        wheel.steers = spec.steers;
        wheels.push(wheel);
    }

    const damageMarks = createDamageMarks(scene, root, dentMaterial);

    const dynamicMeshes = new Set(damageMarks);
    for (const wheel of wheels) {
        for (const child of wheel.root.getChildMeshes()) {
            dynamicMeshes.add(child);
        }
    }
    for (const child of drumSpin.getChildMeshes()) {
        dynamicMeshes.add(child);
    }
    mergeLocalChildrenByMaterial(
        root,
        root.getChildMeshes().filter((child) => !dynamicMeshes.has(child)),
        "cementTruck",
    );

    root.metadata = {
        wheels,
        bodyParts: [root],
        damageMarks,
        paintMaterial: paint,
        drumSpin,
        brakeLightMaterial,
        reverseLightMaterial,
    };

    return root;
}

function createLogoMaterial(scene, name, width, height, text, scale, flip = false) {
    const texture = new BABYLON.DynamicTexture(`${name}Texture`, { width, height }, scene, true);
    const context = texture.getContext();
    context.clearRect(0, 0, width, height);
    if (flip) {
        context.translate(width, 0);
        context.scale(-1, 1);
    }
    context.fillStyle = "#b31822";
    context.beginPath();
    context.moveTo(width * 0.04, height * 0.8);
    context.lineTo(width * 0.13, height * 0.2);
    context.lineTo(width * 0.17, height * 0.2);
    context.lineTo(width * 0.08, height * 0.8);
    context.closePath();
    context.fill();
    context.beginPath();
    context.moveTo(width * 0.12, height * 0.8);
    context.lineTo(width * 0.21, height * 0.2);
    context.lineTo(width * 0.25, height * 0.2);
    context.lineTo(width * 0.16, height * 0.8);
    context.closePath();
    context.fill();
    context.fillStyle = "#171b24";
    context.font = `900 ${Math.round(height * 0.5 * scale)}px Arial, sans-serif`;
    context.textBaseline = "middle";
    context.textAlign = "left";
    context.fillText(text, width * 0.29, height * 0.53);
    texture.hasAlpha = true;
    texture.update();

    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseTexture = texture;
    material.useAlphaFromDiffuseTexture = true;
    material.backFaceCulling = false;
    material.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    material.emissiveColor = new BABYLON.Color3(0.08, 0.08, 0.08);
    return material;
}

function createDamageMarks(scene, root, material) {
    const marks = [
        addBox(scene, root, "frontImpactScar", { width: 2.4, height: 0.42, depth: 0.045 }, [0, 0.72, 5.55], material),
        addBox(scene, root, "leftDoorScrape", { width: 0.045, height: 0.7, depth: 1.55 }, [-1.63, 1.2, 2.3], material),
        addBox(scene, root, "rightDoorScrape", { width: 0.045, height: 0.7, depth: 1.55 }, [1.63, 1.2, 2.3], material),
        addBox(scene, root, "hoodDent", { width: 1.55, height: 0.045, depth: 0.82 }, [0.28, 1.56, 4.28], material),
    ];

    for (const mark of marks) {
        mark.setEnabled(false);
    }

    return marks;
}

function addBox(scene, parent, name, size, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function addCylinder(scene, parent, name, options, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateCylinder(name, { tessellation: 16, ...options }, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function addSphere(scene, parent, name, diameter, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateSphere(name, { diameter, segments: 10 }, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function createWheel(scene, parent, tireMaterial, rimMaterial, spec) {
    const wheelRoot = new BABYLON.TransformNode("truckWheelRoot", scene);
    wheelRoot.parent = parent;

    const tire = BABYLON.MeshBuilder.CreateCylinder(
        "truckTire",
        {
            diameter: spec.radius * 2,
            height: spec.width,
            tessellation: 20,
        },
        scene,
    );
    tire.parent = wheelRoot;
    tire.rotation.z = Math.PI / 2;
    tire.material = tireMaterial;

    const rim = BABYLON.MeshBuilder.CreateCylinder(
        "truckRim",
        {
            diameter: spec.radius * 1.14,
            height: spec.width + 0.05,
            tessellation: 16,
        },
        scene,
    );
    rim.parent = wheelRoot;
    rim.rotation.z = Math.PI / 2;
    rim.material = rimMaterial;

    const hub = BABYLON.MeshBuilder.CreateCylinder(
        "truckHub",
        {
            diameter: spec.radius * 0.42,
            height: spec.width + 0.11,
            tessellation: 12,
        },
        scene,
    );
    hub.parent = wheelRoot;
    hub.rotation.z = Math.PI / 2;
    hub.material = rimMaterial;

    if (spec.dual) {
        const innerTire = BABYLON.MeshBuilder.CreateCylinder(
            "truckInnerTire",
            {
                diameter: spec.radius * 2,
                height: spec.width * 0.42,
                tessellation: 20,
            },
            scene,
        );
        innerTire.parent = wheelRoot;
        innerTire.rotation.z = Math.PI / 2;
        innerTire.position.x = -Math.sign(spec.position[0] || 1) * spec.width * 0.32;
        innerTire.material = tireMaterial;
    }

    return {
        root: wheelRoot,
        tire,
        rim,
        hub,
        steers: false,
        isRear: !spec.steers,
    };
}

function createInputState() {
    const pressed = new Set();
    const mobileBrakeButton = document.querySelector("#mobile-handbrake");
    let mobileHandbrake = false;

    function onKeyDown(event) {
        pressed.add(event.code);
    }

    function onKeyUp(event) {
        pressed.delete(event.code);
    }

    function onMobileBrakeDown(event) {
        event.preventDefault();
        mobileHandbrake = true;
        mobileBrakeButton?.classList.add("is-pressed");
        mobileBrakeButton?.setPointerCapture?.(event.pointerId);
    }

    function onMobileBrakeUp() {
        mobileHandbrake = false;
        mobileBrakeButton?.classList.remove("is-pressed");
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    mobileBrakeButton?.addEventListener("pointerdown", onMobileBrakeDown);
    mobileBrakeButton?.addEventListener("pointerup", onMobileBrakeUp);
    mobileBrakeButton?.addEventListener("pointercancel", onMobileBrakeUp);
    mobileBrakeButton?.addEventListener("pointerleave", onMobileBrakeUp);

    return {
        get throttle() {
            const keyboardThrottle = Number(pressed.has("KeyW")) - Number(pressed.has("KeyS"));
            return clamp(keyboardThrottle + getMobileMoveInput().forward + getGamepadMoveInput().forward, -1, 1);
        },
        get steering() {
            const keyboardSteering = Number(pressed.has("KeyD")) - Number(pressed.has("KeyA"));
            return clamp(keyboardSteering + getMobileMoveInput().right + getGamepadMoveInput().right, -1, 1);
        },
        get handbrake() {
            return pressed.has("Space")
                || pressed.has("KeyB")
                || mobileHandbrake
                || isGamepadButtonDown(GAMEPAD_BUTTONS.circle);
        },
        dispose() {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            mobileBrakeButton?.removeEventListener("pointerdown", onMobileBrakeDown);
            mobileBrakeButton?.removeEventListener("pointerup", onMobileBrakeUp);
            mobileBrakeButton?.removeEventListener("pointercancel", onMobileBrakeUp);
            mobileBrakeButton?.removeEventListener("pointerleave", onMobileBrakeUp);
        },
    };
}

function updateVehicle({ mesh, collisionWorld, terrain, input, movement, deltaSeconds, settings }) {
    const dt = Math.min(deltaSeconds, 0.05);
    movement.damageCooldown = Math.max(0, movement.damageCooldown - dt);
    const isDriven = movement.active;
    const handbrake = isDriven && Boolean(input.handbrake);
    movement.handbrake = handbrake;
    const throttle = isDriven ? input.throttle : 0;
    const steerInput = isDriven ? input.steering : 0;
    updateTruckLights(mesh, movement, throttle, handbrake);

    if (movement.destroyed) {
        movement.speed = 0;
        movement.velocity.setAll(0);
        updateWheelVisuals(mesh, movement);
        updateVehicleDamageEffects(mesh, movement);
        return;
    }

    if (!isDriven && Math.abs(movement.speed) < 0.02 && movement.velocity.lengthSquared() < 0.0004) {
        updateWheelVisuals(mesh, movement);
        updateVehicleDamageEffects(mesh, movement);
        return;
    }
    const forward = getForward(mesh);
    const right = getRight(mesh);

    let forwardSpeed = movement.velocity.x * forward.x + movement.velocity.z * forward.z;
    let lateralSpeed = movement.velocity.x * right.x + movement.velocity.z * right.z;

    const speedRatio = clamp(Math.abs(forwardSpeed) / settings.maxForward, 0, 1);
    const maxSteerAngle = BABYLON.Tools.ToRadians(lerp(37, 14, speedRatio));
    const steeringTarget = steerInput * maxSteerAngle;
    const steerRate = steerInput === 0
        ? BABYLON.Tools.ToRadians(95)
        : BABYLON.Tools.ToRadians(lerp(135, 62, speedRatio));
    movement.steeringAngle = approach(movement.steeringAngle, steeringTarget, steerRate * dt);

    const previousForwardSpeed = forwardSpeed;

    // Throttle, braking and engine braking.
    if (throttle > 0) {
        if (forwardSpeed < -0.25) {
            forwardSpeed = approach(forwardSpeed, 0, settings.brakeDeceleration * dt);
        } else {
            const traction = 1 - 0.55 * clamp(forwardSpeed / settings.maxForward, 0, 1);
            forwardSpeed += settings.acceleration * throttle * traction * dt;
        }
    } else if (throttle < 0) {
        if (forwardSpeed > 0.25) {
            forwardSpeed = approach(forwardSpeed, 0, settings.brakeDeceleration * -throttle * dt);
        } else {
            const reverseRatio = clamp(-forwardSpeed / settings.maxReverse, 0, 1);
            forwardSpeed += settings.acceleration * 0.72 * throttle * (1 - 0.4 * reverseRatio) * dt;
        }
    }

    if (throttle === 0) {
        forwardSpeed = approach(forwardSpeed, 0, (2.2 + Math.abs(forwardSpeed) * 0.045) * dt);
    } else {
        forwardSpeed = approach(forwardSpeed, 0, 0.35 * dt);
    }

    if (handbrake) {
        forwardSpeed = approach(forwardSpeed, 0, 18 * dt);
    }

    // Terrain slope pulls the truck downhill.
    if (terrain) {
        const gradientX = (terrain.getHeightAt(mesh.position.x + 1.2, mesh.position.z) - terrain.getHeightAt(mesh.position.x - 1.2, mesh.position.z)) / 2.4;
        const gradientZ = (terrain.getHeightAt(mesh.position.x, mesh.position.z + 1.2) - terrain.getHeightAt(mesh.position.x, mesh.position.z - 1.2)) / 2.4;
        forwardSpeed -= (gradientX * forward.x + gradientZ * forward.z) * settings.gravityAccel * dt;
        lateralSpeed -= (gradientX * right.x + gradientZ * right.z) * settings.gravityAccel * 1.2 * dt;
    }

    forwardSpeed = clamp(forwardSpeed, -settings.maxReverse, settings.maxForward);

    // Lateral grip: high normally, loose under handbrake or on steep banks.
    const slopeSteepness = terrain
        ? Math.hypot(
            terrain.getHeightAt(mesh.position.x + 1, mesh.position.z) - terrain.getHeightAt(mesh.position.x - 1, mesh.position.z),
            terrain.getHeightAt(mesh.position.x, mesh.position.z + 1) - terrain.getHeightAt(mesh.position.x, mesh.position.z - 1),
        ) / 2
        : 0;
    const offRoad = slopeSteepness > 0.18;
    const grip = handbrake ? 1.35 : offRoad ? 3.8 : 8.5;
    lateralSpeed *= Math.exp(-grip * dt);

    if (Math.abs(forwardSpeed) > 0.04 && Math.abs(movement.steeringAngle) > 0.001) {
        const yawRate = (forwardSpeed / settings.wheelBase) * Math.tan(movement.steeringAngle) * (handbrake ? 1.45 : 1);
        mesh.rotation.y += yawRate * dt;
    }

    movement.velocity.x = forward.x * forwardSpeed + right.x * lateralSpeed;
    movement.velocity.z = forward.z * forwardSpeed + right.z * lateralSpeed;
    movement.speed = forwardSpeed;

    const speedBeforeCollision = forwardSpeed;
    const previousPosition = mesh.position.clone();
    mesh.position.x = clamp(mesh.position.x + movement.velocity.x * dt, -WORLD_LIMIT, WORLD_LIMIT);
    mesh.position.z = clamp(mesh.position.z + movement.velocity.z * dt, -WORLD_LIMIT, WORLD_LIMIT);
    const resolvedPosition = collisionWorld.resolveCircleMovement(mesh.position, previousPosition, settings.collisionRadius);
    const collided = resolvedPosition.x !== mesh.position.x || resolvedPosition.z !== mesh.position.z;
    mesh.position.x = resolvedPosition.x;
    mesh.position.z = resolvedPosition.z;

    if (collided) {
        applySurfaceImpactDamage(mesh, movement, Math.abs(speedBeforeCollision));
        movement.velocity.scaleInPlace(-0.18);
        movement.speed *= -0.18;
    }

    const accelerationValue = dt > 0.0001 ? (forwardSpeed - previousForwardSpeed) / dt : 0;
    const targetPitch = clamp(-accelerationValue * 0.0055, -0.055, 0.075);
    const targetRoll = clamp(-movement.steeringAngle * Math.abs(forwardSpeed) * 0.016, -0.075, 0.075);
    const leanBlend = 1 - Math.exp(-6 * dt);
    movement.bodyPitch += (targetPitch - movement.bodyPitch) * leanBlend;
    movement.bodyRoll += (targetRoll - movement.bodyRoll) * leanBlend;

    movement.wheelSpin += (forwardSpeed / settings.wheelRadius) * dt;
    if (!handbrake) {
        movement.rearWheelSpin = movement.wheelSpin;
    }
    updateWheelVisuals(mesh, movement);
    updateVehicleDamageEffects(mesh, movement);
}

function collectTruckReflectionMeshes(scene, truckRoot) {
    return scene.meshes.filter((mesh) => (
        mesh !== truckRoot
        && !(mesh.isDescendantOf && mesh.isDescendantOf(truckRoot))
        && mesh.isEnabled()
        && mesh.isVisible !== false
        && (mesh.visibility ?? 1) > 0
        && (mesh.getTotalVertices?.() ?? 0) > 0
    ));
}

function updateTruckMirrors(mesh) {
    const scene = mesh.getScene();
    const driverEye = mesh.metadata?.driverEye;
    const probe = mesh.metadata?.mirrorProbe;
    if (probe) {
        mesh.computeWorldMatrix(true);
        if (driverEye) {
            driverEye.computeWorldMatrix(true);
            probe.position.copyFrom(driverEye.getAbsolutePosition());
        } else {
            probe.position.copyFrom(mesh.getAbsolutePosition());
        }
    }

    const interior = mesh.metadata?.interiorMirror;
    if (!interior) {
        return;
    }
    const cockpitActive = Boolean(driverEye && scene.activeCamera?.lockedTarget === driverEye);
    if (interior.texture.refreshRate !== undefined) {
        interior.texture.refreshRate = cockpitActive ? 3 : 100000;
    }
    mesh.computeWorldMatrix(true);
    interior.anchor.computeWorldMatrix(true);
    interior.normalPoint.computeWorldMatrix(true);
    const anchorPosition = interior.anchor.getAbsolutePosition();
    const normalPointPosition = interior.normalPoint.getAbsolutePosition();
    const normal = normalPointPosition.subtract(anchorPosition);
    if (normal.lengthSquared() < 0.000001) {
        return;
    }
    normal.normalize();
    interior.texture.mirrorPlane = new BABYLON.Plane(
        normal.x,
        normal.y,
        normal.z,
        -BABYLON.Vector3.Dot(normal, anchorPosition),
    );
}

function updateSteeringWheelVisual(mesh, movement) {
    const steering = mesh.metadata?.steeringWheel;
    if (!steering?.node || !steering.baseRotation) {
        return;
    }
    const target = (movement?.steeringAngle ?? 0) * 6.6;
    if (Math.abs(target - steering.angle) < 0.0005) {
        return;
    }
    steering.angle = target;
    // The exported SteeringWheelPivot has its steering axis on local -Z (the Blender
    // basis maps the wheel normal there after glTF Y-up conversion).
    steering.node.rotationQuaternion = steering.baseRotation.multiply(
        BABYLON.Quaternion.RotationAxis(BABYLON.Axis.Z, -target),
    );
}

function updateDrumSpin(mesh, movement, deltaSeconds, settings) {
    const drumSpin = mesh.metadata?.drumSpin;
    if (!drumSpin) {
        return;
    }

    const dt = Math.min(deltaSeconds, 0.05);
    const speedRatio = clamp(Math.abs(movement.speed) / settings.maxForward, 0, 1);
    const rate = movement.active && !movement.destroyed ? 1.15 + speedRatio * 2.8 : 0.5;
    movement.mixerSpin += rate * dt;
    const spinAxis = drumSpin.metadata?.spinAxis;
    if (spinAxis) {
        drumSpin.rotationQuaternion = BABYLON.Quaternion.RotationAxis(spinAxis, movement.mixerSpin);
    } else {
        drumSpin.rotation.y = movement.mixerSpin;
    }
}

function updateTruckLights(mesh, movement, throttle, handbrake) {
    const brakeMaterial = mesh.metadata?.brakeLightMaterial;
    const reverseMaterial = mesh.metadata?.reverseLightMaterial;
    const braking = handbrake || (throttle < 0 && movement.speed > 0.3);
    const reversing = throttle < 0 && movement.speed <= 0.3;

    if (brakeMaterial) {
        brakeMaterial.emissiveColor = braking
            ? new BABYLON.Color3(0.95, 0.08, 0.05)
            : new BABYLON.Color3(0.04, 0, 0);
    }
    if (reverseMaterial) {
        reverseMaterial.emissiveColor = reversing
            ? new BABYLON.Color3(0.85, 0.84, 0.78)
            : new BABYLON.Color3(0.02, 0.02, 0.02);
    }
}

function applySurfaceImpactDamage(mesh, movement, speed) {
    if (movement.damageCooldown > 0 || speed < SURFACE_DAMAGE_MIN_SPEED || movement.destroyed) {
        return;
    }

    const severity = clamp((speed - SURFACE_DAMAGE_MIN_SPEED) / (SURFACE_DAMAGE_MAX_SPEED - SURFACE_DAMAGE_MIN_SPEED), 0, 1);
    movement.damage = clamp(movement.damage + 10 + severity * 24, 0, DESTROYED_DAMAGE);
    movement.damageCooldown = SURFACE_DAMAGE_COOLDOWN_SECONDS;
    updateVehicleDamageVisuals(mesh, movement.damage);

    if (movement.damage >= DESTROYED_DAMAGE) {
        destroyVehicle(mesh, movement);
    }
}

function updateVehicleDamageVisuals(mesh, damage) {
    const damageMarks = mesh.metadata?.damageMarks ?? [];
    const visibleMarks = Math.ceil((damage / DESTROYED_DAMAGE) * damageMarks.length);

    for (let i = 0; i < damageMarks.length; i += 1) {
        damageMarks[i].setEnabled(i < visibleMarks);
    }

    const paintMaterial = mesh.metadata?.paintMaterial;
    if (paintMaterial) {
        const grime = damage / DESTROYED_DAMAGE;
        const base = mesh.metadata?.paintBaseColor;
        const color = base
            ? new BABYLON.Color3(
                Math.max(0.01, base[0] * (1 - grime * 0.35)),
                Math.max(0.01, base[1] * (1 - grime * 0.35)),
                Math.max(0.01, base[2] * (1 - grime * 0.35)),
            )
            : new BABYLON.Color3(
                0.87 - grime * 0.34,
                0.86 - grime * 0.38,
                0.82 - grime * 0.42,
            );
        if (paintMaterial.albedoColor) {
            paintMaterial.albedoColor = color;
        } else {
            paintMaterial.diffuseColor = color;
        }
    }
}

function updateVehicleDamageEffects(mesh, movement) {
    if (movement.damage >= SMOKE_DAMAGE && !movement.smokeEffect) {
        movement.smokeEffect = createSmokeEffect(mesh);
    }

    if (movement.damage >= FIRE_DAMAGE && !movement.fireEffect) {
        movement.fireEffect = createFireEffect(mesh);
    }
}

function destroyVehicle(mesh, movement) {
    movement.destroyed = true;
    movement.speed = 0;
    movement.velocity.setAll(0);
    movement.steeringAngle = 0;
    updateVehicleDamageEffects(mesh, movement);

    if (!movement.exploded) {
        movement.exploded = true;
        createExplosion(mesh);
    }
}

function createSmokeEffect(mesh) {
    const scene = mesh.getScene();
    const smoke = new BABYLON.ParticleSystem("truckSmoke", 140, scene);
    smoke.particleTexture = createParticleTexture(scene, "truckSmokeTexture", "rgba(120,120,120,0.95)");
    smoke.emitter = mesh;
    smoke.minEmitBox = new BABYLON.Vector3(-0.55, 1.7, 3.7);
    smoke.maxEmitBox = new BABYLON.Vector3(0.55, 2.1, 4.8);
    smoke.color1 = new BABYLON.Color4(0.18, 0.18, 0.18, 0.55);
    smoke.color2 = new BABYLON.Color4(0.45, 0.43, 0.39, 0.35);
    smoke.minSize = 0.65;
    smoke.maxSize = 1.9;
    smoke.minLifeTime = 0.8;
    smoke.maxLifeTime = 1.8;
    smoke.emitRate = 55;
    smoke.blendMode = BABYLON.ParticleSystem.BLENDMODE_STANDARD;
    smoke.direction1 = new BABYLON.Vector3(-0.35, 1.4, -0.15);
    smoke.direction2 = new BABYLON.Vector3(0.35, 2.2, 0.15);
    smoke.minEmitPower = 0.6;
    smoke.maxEmitPower = 1.3;
    smoke.updateSpeed = 0.018;
    smoke.start();
    return smoke;
}

function createFireEffect(mesh) {
    const scene = mesh.getScene();
    const fire = new BABYLON.ParticleSystem("truckFire", 120, scene);
    fire.particleTexture = createParticleTexture(scene, "truckFireTexture", "rgba(255,190,40,0.95)");
    fire.emitter = mesh;
    fire.minEmitBox = new BABYLON.Vector3(-0.45, 1.0, 4.2);
    fire.maxEmitBox = new BABYLON.Vector3(0.45, 1.45, 5.0);
    fire.color1 = new BABYLON.Color4(1, 0.55, 0.08, 0.9);
    fire.color2 = new BABYLON.Color4(0.9, 0.08, 0.01, 0.8);
    fire.colorDead = new BABYLON.Color4(0.08, 0.04, 0.02, 0);
    fire.minSize = 0.35;
    fire.maxSize = 1.1;
    fire.minLifeTime = 0.18;
    fire.maxLifeTime = 0.42;
    fire.emitRate = 95;
    fire.blendMode = BABYLON.ParticleSystem.BLENDMODE_ONEONE;
    fire.direction1 = new BABYLON.Vector3(-0.35, 1.8, -0.25);
    fire.direction2 = new BABYLON.Vector3(0.35, 2.8, 0.25);
    fire.minEmitPower = 0.8;
    fire.maxEmitPower = 1.7;
    fire.updateSpeed = 0.018;
    fire.start();
    return fire;
}

function createExplosion(mesh) {
    const scene = mesh.getScene();
    const flashMaterial = makeMaterial(scene, "truckExplosionFlash", 1, 0.48, 0.08);
    flashMaterial.emissiveColor = new BABYLON.Color3(1, 0.32, 0.04);
    const flash = BABYLON.MeshBuilder.CreateSphere("truckExplosionFlash", { diameter: 1.4, segments: 12 }, scene);
    flash.position.copyFrom(mesh.position).addInPlace(new BABYLON.Vector3(0, 1.2, 3.6));
    flash.material = flashMaterial;

    const debrisMaterial = makeMaterial(scene, "truckExplosionDebris", 0.05, 0.045, 0.04);
    const debris = [];

    for (let i = 0; i < 12; i += 1) {
        const piece = BABYLON.MeshBuilder.CreateBox("truckDebris", { width: 0.32, height: 0.2, depth: 0.48 }, scene);
        piece.position.copyFrom(flash.position);
        piece.material = debrisMaterial;
        piece.metadata = {
            velocity: new BABYLON.Vector3(Math.sin(i * 1.7) * 7, 3 + (i % 3), Math.cos(i * 1.7) * 7),
            spin: seededRange(i + 50, -0.25, 0.25),
        };
        debris.push(piece);
    }

    let time = 0;
    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;
        time += deltaSeconds;
        flash.scaling.setAll(1 + time * 9);
        flash.visibility = Math.max(0, 1 - time * 3.4);

        for (const piece of debris) {
            piece.position.addInPlace(piece.metadata.velocity.scale(deltaSeconds));
            piece.metadata.velocity.y -= 9.8 * deltaSeconds;
            piece.rotation.x += piece.metadata.spin;
            piece.rotation.z -= piece.metadata.spin * 0.7;
        }

        if (time > 1.4) {
            scene.onBeforeRenderObservable.remove(observer);
            flash.dispose();
            flashMaterial.dispose();
        }
    });
}

function createParticleTexture(scene, name, color) {
    const texture = new BABYLON.DynamicTexture(name, { width: 32, height: 32 }, scene, false);
    const context = texture.getContext();
    const gradient = context.createRadialGradient(16, 16, 1, 16, 16, 16);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, "rgba(0,0,0,0)");
    context.clearRect(0, 0, 32, 32);
    context.fillStyle = gradient;
    context.fillRect(0, 0, 32, 32);
    texture.update();
    return texture;
}

function updateWheelVisuals(mesh, movement) {
    const wheels = mesh.metadata?.wheels ?? [];

    for (const wheel of wheels) {
        wheel.root.rotation.y = wheel.steers ? movement.steeringAngle : 0;
        const spin = wheel.isRear ? movement.rearWheelSpin : movement.wheelSpin;
        wheel.tire.rotation.x = spin;
        wheel.rim.rotation.x = spin;
        if (wheel.hub) {
            wheel.hub.rotation.x = spin;
        }
    }
}

function getForward(mesh) {
    return new BABYLON.Vector3(Math.sin(mesh.rotation.y), 0, Math.cos(mesh.rotation.y));
}

function updateVehicleTerrainPose(mesh, terrain, movement, rootHeight = 0.8) {
    const bodyPitch = movement?.bodyPitch ?? 0;
    const bodyRoll = movement?.bodyRoll ?? 0;

    if (!terrain) {
        mesh.position.y = rootHeight;
        mesh.rotation.x = bodyPitch;
        mesh.rotation.z = bodyRoll;
        return;
    }

    const forward = getForward(mesh);
    const right = getRight(mesh);
    const halfLength = 3.6;
    const halfWidth = 1.7;
    const center = terrain.getHeightAt(mesh.position.x, mesh.position.z);
    const front = terrain.getHeightAt(mesh.position.x + forward.x * halfLength, mesh.position.z + forward.z * halfLength);
    const back = terrain.getHeightAt(mesh.position.x - forward.x * halfLength, mesh.position.z - forward.z * halfLength);
    const rightHeight = terrain.getHeightAt(mesh.position.x + right.x * halfWidth, mesh.position.z + right.z * halfWidth);
    const leftHeight = terrain.getHeightAt(mesh.position.x - right.x * halfWidth, mesh.position.z - right.z * halfWidth);

    mesh.position.y = center + rootHeight;
    mesh.rotation.x = -Math.atan2(front - back, halfLength * 2) + bodyPitch;
    mesh.rotation.z = Math.atan2(leftHeight - rightHeight, halfWidth * 2) + bodyRoll;
}

function getRight(mesh) {
    return new BABYLON.Vector3(Math.cos(mesh.rotation.y), 0, -Math.sin(mesh.rotation.y));
}

function makeMaterial(scene, name, r, g, b, specular = 0.04) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(specular, specular, specular);
    return material;
}

function approach(value, target, amount) {
    if (value < target) {
        return Math.min(value + amount, target);
    }

    return Math.max(value - amount, target);
}

function lerp(from, to, amount) {
    return from + (to - from) * amount;
}

function seededRange(seed, min, max) {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return min + (value - Math.floor(value)) * (max - min);
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}


function resolveFleetCollisions(vehicles, collisionWorld) {
    for (let i = 0; i < vehicles.length; i += 1) {
        for (let j = i + 1; j < vehicles.length; j += 1) {
            const a = vehicles[i];
            const b = vehicles[j];
            if (a.destroyed || b.destroyed) {
                continue;
            }

            const circlesA = getVehicleBodyCircles(a);
            const circlesB = getVehicleBodyCircles(b);
            let deepest = null;

            for (const ca of circlesA) {
                for (const cb of circlesB) {
                    const dx = cb.x - ca.x;
                    const dz = cb.z - ca.z;
                    const distance = Math.hypot(dx, dz);
                    const minimumDistance = ca.radius + cb.radius;
                    if (distance >= minimumDistance) {
                        continue;
                    }
                    const penetration = minimumDistance - distance;
                    if (!deepest || penetration > deepest.penetration) {
                        deepest = {
                            nx: distance > 0.0001 ? dx / distance : 1,
                            nz: distance > 0.0001 ? dz / distance : 0,
                            penetration,
                        };
                    }
                }
            }

            if (!deepest) {
                continue;
            }

            const invMassA = 1 / (a === vehicles[0] ? 3.2 : 1.5);
            const invMassB = 1 / (b === vehicles[0] ? 3.2 : 1.5);
            const totalInv = invMassA + invMassB;
            const penetration = Math.min(deepest.penetration, 1.5);

            const pushA = penetration * (invMassA / totalInv);
            const pushB = penetration * (invMassB / totalInv);
            const previousA = a.mesh.position.clone();
            const previousB = b.mesh.position.clone();
            a.pushBy(-deepest.nx * pushA, -deepest.nz * pushA);
            b.pushBy(deepest.nx * pushB, deepest.nz * pushB);

            if (collisionWorld) {
                const resolvedA = collisionWorld.resolveCircleMovement(a.mesh.position, previousA, a.settings.collisionRadius);
                a.mesh.position.x = resolvedA.x;
                a.mesh.position.z = resolvedA.z;
                const resolvedB = collisionWorld.resolveCircleMovement(b.mesh.position, previousB, b.settings.collisionRadius);
                b.mesh.position.x = resolvedB.x;
                b.mesh.position.z = resolvedB.z;
            }

            const relX = b.velocity.x - a.velocity.x;
            const relZ = b.velocity.z - a.velocity.z;
            const normalSpeed = relX * deepest.nx + relZ * deepest.nz;

            if (normalSpeed < 0) {
                const restitution = 0.28;
                const impulse = (-(1 + restitution) * normalSpeed) / totalInv;
                a.applyImpulse(-deepest.nx * impulse * invMassA, -deepest.nz * impulse * invMassA);
                b.applyImpulse(deepest.nx * impulse * invMassB, deepest.nz * impulse * invMassB);
            }
        }
    }
}

function getVehicleBodyCircles(controller) {
    const mesh = controller.mesh;
    const settings = controller.settings;
    const forward = getForward(mesh);
    const offset = settings.collisionCircleOffset ?? (settings.collisionRadius * 0.65);
    const radius = settings.collisionCircleRadius ?? (settings.collisionRadius * 0.53);
    return [
        { x: mesh.position.x + forward.x * offset, z: mesh.position.z + forward.z * offset, radius },
        { x: mesh.position.x - forward.x * offset, z: mesh.position.z - forward.z * offset, radius },
    ];
}

async function loadCementTruckGlb(scene, root) {
    if (!BABYLON.SceneLoader?.ImportMeshAsync) {
        return null;
    }

    const result = await BABYLON.SceneLoader.ImportMeshAsync("", "assets/models/", "cement_truck.glb", scene);
    const glbRoot = result.meshes[0];
    if (!glbRoot) {
        return null;
    }

    // Remove the procedural fallback visuals now that the GLB is ready.
    const oldMeshes = root.getChildMeshes(false).slice();
    for (const mesh of oldMeshes) {
        mesh.dispose(false, true);
    }
    const oldTransforms = scene.transformNodes
        .filter((node) => node !== root && typeof node.isDescendantOf === "function" && node.isDescendantOf(root))
        .reverse();
    for (const node of oldTransforms) {
        node.dispose();
    }

    const wrapper = new BABYLON.TransformNode("CementTruckModelPivot", scene);
    wrapper.parent = root;
    wrapper.rotation.y = Math.PI / 2;
    wrapper.scaling.setAll(1.1);
    wrapper.position.set(0, -0.82, 0);
    glbRoot.parent = wrapper;

    root.computeWorldMatrix(true);
    wrapper.computeWorldMatrix(true);
    glbRoot.computeWorldMatrix(true);
    for (const node of result.transformNodes) {
        node.computeWorldMatrix(true);
    }
    for (const mesh of result.meshes) {
        mesh.computeWorldMatrix(true);
    }
    root.computeWorldMatrix(true);
    const rootInverse = BABYLON.Matrix.Invert(root.getWorldMatrix());

    const wheelSpecs = [
        ["Wheel_FL", { steers: true, isRear: false }],
        ["Wheel_FR", { steers: true, isRear: false }],
        ["Wheel_RL1", { steers: false, isRear: true }],
        ["Wheel_RR1", { steers: false, isRear: true }],
        ["Wheel_RL2", { steers: false, isRear: true }],
        ["Wheel_RR2", { steers: false, isRear: true }],
    ];
    const wheels = [];
    for (const [name, spec] of wheelSpecs) {
        const node = result.transformNodes.find((item) => item.name === name) ?? scene.getTransformNodeByName(name);
        if (!node) {
            continue;
        }
        node.computeWorldMatrix(true);
        const localPosition = BABYLON.Vector3.TransformCoordinates(node.getAbsolutePosition(), rootInverse);
        const steerPivot = new BABYLON.TransformNode(`${name}_SteerPivot`, scene);
        steerPivot.parent = root;
        steerPivot.position.copyFrom(localPosition);
        const spinPivot = new BABYLON.TransformNode(`${name}_SpinPivot`, scene);
        spinPivot.parent = steerPivot;
        spinPivot.position.setAll(0);
        node.setParent(spinPivot);
        wheels.push({
            root: steerPivot,
            tire: spinPivot,
            rim: spinPivot,
            hub: null,
            steers: spec.steers,
            isRear: spec.isRear,
        });
    }

    const drumNode = result.transformNodes.find((item) => item.name === "DrumPivot") ?? scene.getTransformNodeByName("DrumPivot");
    let drumSpin = null;
    if (drumNode) {
        drumNode.computeWorldMatrix(true);
        const rootInverseForDrum = BABYLON.Matrix.Invert(root.getWorldMatrix());
        const drumLocal = BABYLON.Vector3.TransformCoordinates(drumNode.getAbsolutePosition(), rootInverseForDrum);
        // Drum axis from the Blender source (forward-up tilt), mapped into vehicle-local space.
        const spinAxis = new BABYLON.Vector3(0, 0.1678, -0.98582).normalize();
        const pivot = new BABYLON.TransformNode("CementTruckDrumSpinPivot", scene);
        pivot.parent = root;
        pivot.position.copyFrom(drumLocal);
        pivot.metadata = { spinAxis };
        drumNode.setParent(pivot);
        drumSpin = pivot;
    }

    // Driver-eye anchor exported from Blender; use its imported transform so the
    // first-person cockpit camera lines up with the modeled seat/dash/wheel exactly.
    const eyeAnchorNode = result.transformNodes.find((item) => item.name === "DriverEyeAnchor")
        ?? scene.getTransformNodeByName("DriverEyeAnchor");
    let driverEyeLocal = null;
    if (eyeAnchorNode) {
        eyeAnchorNode.computeWorldMatrix(true);
        root.computeWorldMatrix(true);
        driverEyeLocal = BABYLON.Vector3.TransformCoordinates(eyeAnchorNode.getAbsolutePosition(), rootInverse).clone();
    }
    const driverEye = new BABYLON.TransformNode("CementTruckDriverEye", scene);
    driverEye.parent = root;
    if (driverEyeLocal) {
        driverEye.position.copyFrom(driverEyeLocal);
    } else {
        driverEye.position.set(0, 1.7, 0.5);
    }
    driverEye.rotationQuaternion = BABYLON.Quaternion.Identity();

    const steeringNode = result.transformNodes.find((item) => item.name === "SteeringWheelPivot")
        ?? scene.getTransformNodeByName("SteeringWheelPivot");
    let steeringWheel = null;
    if (steeringNode) {
        if (!steeringNode.rotationQuaternion) {
            steeringNode.rotationQuaternion = BABYLON.Quaternion.FromEulerVector(steeringNode.rotation);
        }
        steeringWheel = {
            node: steeringNode,
            baseRotation: steeringNode.rotationQuaternion.clone(),
            angle: 0,
        };
    }

    for (const mesh of result.meshes) {
        mesh.isPickable = false;
    }

    tuneImportedTruckMaterials(result.meshes);

    // Live reflections:
    // - side mirrors: cube ReflectionProbe at the driver's eye (truck excluded so the cab
    //   does not block the surrounding-world reflection);
    // - interior rear-view mirror: true planar MirrorTexture rendering the whole truck +
    //   world (except the mirror pane itself) so the cab/mixer and rear window appear in it.
    const mirrorMaterial = scene.getMaterialByName("TruckMirrorGlass")
        ?? result.meshes.find((mesh) => mesh.material?.name === "TruckMirrorGlass")?.material
        ?? null;
    let mirrorProbe = null;
    if (mirrorMaterial && typeof BABYLON.ReflectionProbe === "function") {
        try {
            const probe = new BABYLON.ReflectionProbe("CementTruckMirrorProbe", 256, scene);
            const renderMeshes = collectTruckReflectionMeshes(scene, root);
            if (probe.cubeTexture) {
                probe.cubeTexture.refreshRate = 10;
                try {
                    if (probe.renderList) {
                        probe.renderList.length = 0;
                        probe.renderList.push(...renderMeshes);
                    } else {
                        probe.cubeTexture.renderList = renderMeshes;
                    }
                } catch (listError) {
                    probe.cubeTexture.renderList = renderMeshes;
                }
            }
            if (probe.refreshRate !== undefined) {
                probe.refreshRate = 10;
            }
            mirrorMaterial.reflectionTexture = probe.cubeTexture;
            if (mirrorMaterial.albedoColor) {
                mirrorMaterial.albedoColor = new BABYLON.Color3(0.78, 0.84, 0.9);
            }
            mirrorMaterial.metallic = 1.0;
            mirrorMaterial.roughness = 0.035;
            if ("environmentIntensity" in mirrorMaterial) {
                mirrorMaterial.environmentIntensity = 1.15;
            }
            mirrorProbe = probe;
        } catch (error) {
            console.warn("Cement truck mirror probe setup failed; using static mirrors.", error);
        }
    }

    let interiorMirror = null;
    const interiorMirrorMesh = result.meshes.find((mesh) => mesh.material?.name === "InteriorMirrorGlass")
        ?? result.meshes.find((mesh) => mesh.name === "Body_InteriorMirrorGlass")
        ?? null;
    const interiorAnchor = result.transformNodes.find((item) => item.name === "InteriorMirrorAnchor")
        ?? scene.getTransformNodeByName("InteriorMirrorAnchor");
    const interiorNormalPoint = result.transformNodes.find((item) => item.name === "InteriorMirrorNormalPoint")
        ?? scene.getTransformNodeByName("InteriorMirrorNormalPoint");
    if (interiorMirrorMesh && interiorAnchor && interiorNormalPoint && typeof BABYLON.MirrorTexture === "function") {
        try {
            const mirrorTexture = new BABYLON.MirrorTexture("CementTruckInteriorMirror", 384, scene, true);
            const mirrorRenderMeshes = scene.meshes.filter((mesh) => (
                mesh !== interiorMirrorMesh
                && mesh !== root
                && mesh.isEnabled()
                && mesh.isVisible !== false
                && (mesh.visibility ?? 1) > 0
                && (mesh.getTotalVertices?.() ?? 0) > 0
            ));
            try {
                if (mirrorTexture.renderList) {
                    mirrorTexture.renderList.length = 0;
                    mirrorTexture.renderList.push(...mirrorRenderMeshes);
                } else {
                    mirrorTexture.renderList = mirrorRenderMeshes;
                }
            } catch (listError) {
                mirrorTexture.renderList = mirrorRenderMeshes;
            }
            if (mirrorTexture.refreshRate !== undefined) {
                mirrorTexture.refreshRate = 3;
            }
            mirrorTexture.mirrorPlane = new BABYLON.Plane(0, -1, 0, 0);
            const interiorMirrorMat = new BABYLON.StandardMaterial("CementTruckInteriorMirrorMat", scene);
            interiorMirrorMat.diffuseColor = new BABYLON.Color3(0.02, 0.025, 0.03);
            interiorMirrorMat.specularColor = new BABYLON.Color3(0, 0, 0);
            interiorMirrorMat.backFaceCulling = false;
            interiorMirrorMat.reflectionTexture = mirrorTexture;
            interiorMirrorMat.reflectionTexture.level = 1.0;
            interiorMirrorMesh.material = interiorMirrorMat;
            interiorMirror = {
                texture: mirrorTexture,
                material: interiorMirrorMat,
                anchor: interiorAnchor,
                normalPoint: interiorNormalPoint,
            };
        } catch (error) {
            console.warn("Cement truck rear-view mirror planer setup failed; falling back to cube probe.", error);
        }
    }

    const materialByName = (name) => scene.getMaterialByName(name);
    const paintMaterial = materialByName("CemexWhitePaint");
    const brakeLightMaterial = materialByName("RedLens");
    const reverseLightMaterial = materialByName("ReverseLens");
    root.metadata = {
        ...(root.metadata ?? {}),
        wheels,
        drumSpin,
        paintMaterial,
        paintBaseColor: [0.62, 0.66, 0.69],
        brakeLightMaterial,
        reverseLightMaterial,
        damageMarks: [],
        bodyParts: [root],
        modelSource: "glb",
        modelRoot: wrapper,
        driverEye,
        steeringWheel,
        mirrorProbe,
        mirrorMaterial,
        interiorMirror,
        hasCockpit: true,
    };
    if (brakeLightMaterial?.emissiveColor) {
        brakeLightMaterial.emissiveColor = new BABYLON.Color3(0.04, 0, 0);
    }
    if (reverseLightMaterial?.emissiveColor) {
        reverseLightMaterial.emissiveColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    }
    return wrapper;
}

function tuneImportedTruckMaterials(meshes) {
    const materials = new Set();
    for (const mesh of meshes) {
        if (mesh.material) materials.add(mesh.material);
    }
    const tuning = {
        CemexWhitePaint: { albedo: [0.62, 0.66, 0.69], metallic: 0.05, roughness: 0.3 },
        CemexRedPaint: { albedo: [0.48, 0.02, 0.025], metallic: 0.04, roughness: 0.32 },
        CemexNavyPaint: { albedo: [0.015, 0.045, 0.16], metallic: 0.04, roughness: 0.32 },
        OffWhiteCompartment: { albedo: [0.55, 0.58, 0.6], metallic: 0.04, roughness: 0.36 },
        Chrome: { albedo: [0.78, 0.82, 0.86], metallic: 0.35, roughness: 0.3 },
        BrushedSteel: { albedo: [0.55, 0.58, 0.61], metallic: 0.3, roughness: 0.42 },
        WheelChrome: { albedo: [0.74, 0.78, 0.82], metallic: 0.35, roughness: 0.32 },
        BlackFrameMetal: { albedo: [0.08, 0.09, 0.1], metallic: 0.15, roughness: 0.58 },
        BlackPlastic: { albedo: [0.035, 0.036, 0.04], metallic: 0.0, roughness: 0.62 },
        BlackRubberTrim: { albedo: [0.04, 0.042, 0.045], metallic: 0.0, roughness: 0.68 },
        TireRubber: { albedo: [0.025, 0.025, 0.028], metallic: 0.0, roughness: 0.9 },
        CemexNavyInk: { albedo: [0.02, 0.05, 0.15], metallic: 0.0, roughness: 0.5 },
        GreyInk: { albedo: [0.12, 0.13, 0.15], metallic: 0.0, roughness: 0.55 },
        TintedGlass: { albedo: [0.04, 0.065, 0.085], metallic: 0.0, roughness: 0.08, alpha: 0.2 },
        TruckMirrorGlass: { albedo: [0.78, 0.84, 0.9], metallic: 1.0, roughness: 0.035 },
        InteriorMirrorGlass: { albedo: [0.78, 0.84, 0.9], metallic: 1.0, roughness: 0.02 },
        CabInterior: { albedo: [0.46, 0.39, 0.31], metallic: 0.0, roughness: 0.86 },
        CabInteriorDark: { albedo: [0.13, 0.125, 0.115], metallic: 0.0, roughness: 0.8 },
        SeatVinyl: { albedo: [0.42, 0.2, 0.09], metallic: 0.0, roughness: 0.5 },
        SeatFabric: { albedo: [0.58, 0.45, 0.33], metallic: 0.0, roughness: 0.9 },
        GaugeFace: { albedo: [0.025, 0.03, 0.035], metallic: 0.1, roughness: 0.35 },
        GaugeGlow: { albedo: [1.0, 0.62, 0.24], metallic: 0.0, roughness: 0.35, emissive: [1.0, 0.55, 0.18], emissiveIntensity: 1.8 },
        AmberLens: { metallic: 0.0, roughness: 0.25 },
        RedLens: { metallic: 0.0, roughness: 0.25 },
        ReverseLens: { metallic: 0.0, roughness: 0.3 },
        HeadlightLens: { metallic: 0.0, roughness: 0.2 },
    };
    for (const material of materials) {
        const cfg = tuning[material.name];
        material.backFaceCulling = false;
        if (!cfg) {
            continue;
        }
        if (cfg.albedo && material.albedoColor) {
            material.albedoColor = new BABYLON.Color3(cfg.albedo[0], cfg.albedo[1], cfg.albedo[2]);
        }
        if (typeof material.metallic === "number" && typeof cfg.metallic === "number") {
            material.metallic = cfg.metallic;
        }
        if (typeof material.roughness === "number" && typeof cfg.roughness === "number") {
            material.roughness = cfg.roughness;
        }
        if (typeof cfg.alpha === "number") {
            material.alpha = cfg.alpha;
            material.transparencyMode = BABYLON.Material.MATERIAL_ALPHABLEND;
            material.backFaceCulling = false;
            material.needDepthPrePass = false;
        }
        if (cfg.emissive && material.emissiveColor) {
            material.emissiveColor = new BABYLON.Color3(cfg.emissive[0], cfg.emissive[1], cfg.emissive[2]);
            if (typeof material.emissiveIntensity === "number") {
                material.emissiveIntensity = cfg.emissiveIntensity ?? 1;
            }
        }
        if (material.emissiveColor && (material.name === "RedLens" || material.name === "AmberLens" || material.name === "HeadlightLens" || material.name === "ReverseLens")) {
            material.emissiveIntensity = material.name === "ReverseLens" ? 0.35 : 1.0;
        }
    }
}

export function createVehicleFleet({ scene, collisionWorld, terrain = null }) {
    const sharedInput = createInputState();
    const cementTruck = createVehicleController({ scene, collisionWorld, terrain, options: { input: sharedInput } });
    loadCementTruckGlb(scene, cementTruck.mesh).catch((error) => {
        console.warn("Cement truck GLB failed to load; keeping procedural mixer.", error);
    });
    const pickups = MAFIA_TRUCKS.map((spec, index) => createVehicleController({
        scene,
        collisionWorld,
        terrain,
        options: {
            input: sharedInput,
            mesh: createMafiaPickupMesh(scene, spec, index),
            spawn: { x: spec.x, z: spec.z, rotationY: spec.rotationY },
            tuning: {
                maxForward: 24,
                maxReverse: 9,
                acceleration: 10.5,
                brakeDeceleration: 26,
                wheelBase: 4.5,
                wheelRadius: 0.65,
                gravityAccel: 8,
                collisionRadius: 3.2,
                collisionCircleOffset: 2.15,
                collisionCircleRadius: 1.9,
                enterDistance: 7,
                rootHeight: 0,
                label: "Mafia pickup",
            },
        },
    }));
    const vehicles = [cementTruck, ...pickups];
    let activeController = null;

    scene.onBeforeRenderObservable.add(() => {
        resolveFleetCollisions(vehicles, collisionWorld);
    });

    const fleet = {
        vehicles,
        primary: cementTruck,
        get active() {
            return Boolean(activeController?.active);
        },
        get mesh() {
            return activeController?.mesh ?? cementTruck.mesh;
        },
        get speed() {
            return (activeController ?? cementTruck).speed;
        },
        get damage() {
            return (activeController ?? cementTruck).damage;
        },
        get destroyed() {
            return (activeController ?? cementTruck).destroyed;
        },
        get handbrake() {
            return (activeController ?? cementTruck).handbrake;
        },
        get forward() {
            return (activeController ?? cementTruck).forward;
        },
        findEnterable(playerMesh) {
            let best = null;
            let bestDistance = Number.POSITIVE_INFINITY;

            for (const controller of vehicles) {
                if (controller.active || controller.destroyed || !controller.canEnter(playerMesh)) {
                    continue;
                }
                const distance = BABYLON.Vector3.Distance(playerMesh.position, controller.mesh.position);
                if (distance < bestDistance) {
                    best = controller;
                    bestDistance = distance;
                }
            }

            return best;
        },
        canEnter(playerMesh) {
            return Boolean(fleet.findEnterable(playerMesh));
        },
        enterNearest(playerMesh) {
            const controller = fleet.findEnterable(playerMesh);
            if (!controller) {
                return null;
            }
            activeController = controller;
            controller.enter();
            return controller;
        },
        enter(controller) {
            if (!controller || controller.destroyed) {
                return null;
            }
            activeController = controller;
            controller.enter();
            return controller;
        },
        exit(playerMesh) {
            if (!activeController) {
                return;
            }
            activeController.exit(playerMesh);
            activeController = null;
        },
        applyImpactSlowdown(multiplier) {
            (activeController ?? cementTruck).applyImpactSlowdown(multiplier);
        },
        applyTestDamage(amount) {
            cementTruck.applyTestDamage(amount);
        },
        dispose() {
            for (const controller of vehicles) {
                controller.dispose();
            }
            sharedInput.dispose();
        },
    };

    return fleet;
}
