import { GAMEPAD_BUTTONS, getGamepadLookInput, getGamepadMoveInput, isGamepadButtonDown } from "./gamepad.js";
import { getMobileMoveInput, resetMobileMoveInput } from "./mobileInput.js";

const ENTER_DISTANCE = 9;
const GROUND_HEIGHT = 1.45;
const GRAVITY = 9.8;
const WORLD_LIMIT = 88;

export function createAircraftController(scene) {
    const mesh = createJet(scene);
    const input = createFlightInput();
    const motion = { active: false, speed: 0, pitch: 0, bank: 0, verticalSpeed: 0 };
    mesh.position.set(67, GROUND_HEIGHT, -69);
    mesh.rotation.y = 0;

    const observer = scene.onBeforeRenderObservable.add(() => {
        const dt = Math.min(scene.getEngine().getDeltaTime() / 1000, 1 / 20);
        updateAircraft(mesh, input, motion, dt);
    });

    return {
        mesh,
        get active() { return motion.active; },
        get speed() { return motion.speed; },
        canEnter(playerMesh) {
            return !motion.active && BABYLON.Vector3.Distance(playerMesh.position, mesh.position) <= ENTER_DISTANCE;
        },
        enter() {
            motion.active = true;
            resetMobileMoveInput();
        },
        exit(playerMesh) {
            motion.active = false;
            motion.speed = 0;
            motion.pitch = 0;
            motion.bank = 0;
            motion.verticalSpeed = 0;
            mesh.position.y = GROUND_HEIGHT;
            playerMesh.position.set(mesh.position.x - 5, 1, mesh.position.z - 5);
            playerMesh.rotation.y = mesh.rotation.y;
            resetMobileMoveInput();
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            input.dispose();
            mesh.dispose(false, true);
        },
    };
}

function updateAircraft(mesh, input, motion, dt) {
    if (!motion.active) return;

    const throttle = input.throttle;
    motion.speed = clamp(motion.speed + throttle * 9 * dt, 0, 52);
    if (throttle <= 0) motion.speed = Math.max(0, motion.speed - 1.1 * dt);

    const steering = input.steering;
    const pitchInput = input.pitch;
    motion.pitch = approach(motion.pitch, pitchInput * 0.36, 0.8 * dt);
    motion.bank = approach(motion.bank, steering * 0.62, 1.5 * dt);
    mesh.rotation.x = -motion.pitch;
    mesh.rotation.z = motion.bank;
    mesh.rotation.y += motion.bank * Math.max(motion.speed / 35, 0.12) * dt;

    const onGround = mesh.position.y <= GROUND_HEIGHT + 0.02;
    if (onGround && motion.speed > 12 && motion.pitch > 0.08) {
        motion.verticalSpeed += motion.pitch * 2.7 * dt;
    } else if (!onGround) {
        const lift = Math.max(0, motion.speed - 10) * 0.18;
        motion.verticalSpeed += (Math.sin(motion.pitch) * motion.speed * 0.72 + lift - GRAVITY * 0.82) * dt;
        motion.verticalSpeed *= Math.exp(-0.16 * dt);
    }

    const forwardX = Math.sin(mesh.rotation.y);
    const forwardZ = Math.cos(mesh.rotation.y);
    mesh.position.x = clamp(mesh.position.x + forwardX * motion.speed * dt, -WORLD_LIMIT, WORLD_LIMIT);
    mesh.position.z = clamp(mesh.position.z + forwardZ * motion.speed * dt, -WORLD_LIMIT, WORLD_LIMIT);
    mesh.position.y = clamp(mesh.position.y + motion.verticalSpeed * dt, GROUND_HEIGHT, 82);

    if (mesh.position.y <= GROUND_HEIGHT + 0.001 && motion.verticalSpeed < 0) {
        motion.verticalSpeed = 0;
        motion.pitch = Math.min(motion.pitch, 0.04);
        mesh.rotation.x = -motion.pitch;
    }
}

function createJet(scene) {
    const root = BABYLON.MeshBuilder.CreateBox("fighterJetProxy", { width: 7.4, height: 1.6, depth: 12 }, scene);
    root.visibility = 0;
    root.isPickable = false;
    const gray = makeMaterial(scene, "jetAirframe", 0.39, 0.45, 0.45);
    const dark = makeMaterial(scene, "jetTrim", 0.1, 0.13, 0.14);
    const glass = makeMaterial(scene, "jetCanopy", 0.11, 0.28, 0.34);
    const marking = makeMaterial(scene, "jetMarking", 0.82, 0.79, 0.57);

    addBox(scene, root, "jetFuselage", { width: 2.2, height: 1.45, depth: 11.2 }, [0, 0, -0.1], gray);
    const nose = BABYLON.MeshBuilder.CreateCylinder("jetNose", { diameterTop: 0.08, diameterBottom: 2.15, height: 4.3, tessellation: 12 }, scene);
    nose.parent = root;
    nose.rotation.x = Math.PI / 2;
    nose.position.set(0, -0.02, 7.35);
    nose.material = gray;

    addBox(scene, root, "jetWings", { width: 15.8, height: 0.32, depth: 4.1 }, [0, -0.03, -0.4], gray);
    addBox(scene, root, "jetTailplane", { width: 6.5, height: 0.25, depth: 2.1 }, [0, 0.45, -4.7], gray);
    addBox(scene, root, "jetFin", { width: 0.34, height: 2.8, depth: 3 }, [0, 1.4, -4.45], gray);
    const canopy = BABYLON.MeshBuilder.CreateSphere("jetCanopy", { diameter: 2, segments: 12 }, scene);
    canopy.parent = root;
    canopy.position.set(0, 0.83, 2.1);
    canopy.scaling.set(0.63, 0.68, 1.35);
    canopy.material = glass;

    for (const side of [-1, 1]) {
        const engine = BABYLON.MeshBuilder.CreateCylinder("jetEngine", { diameter: 1.05, height: 4.8, tessellation: 12 }, scene);
        engine.parent = root;
        engine.rotation.x = Math.PI / 2;
        engine.position.set(side * 0.78, -0.15, -5.9);
        engine.material = dark;
        const exhaust = BABYLON.MeshBuilder.CreateCylinder("jetExhaust", { diameterTop: 0.52, diameterBottom: 0.9, height: 0.7, tessellation: 12 }, scene);
        exhaust.parent = root;
        exhaust.rotation.x = Math.PI / 2;
        exhaust.position.set(side * 0.78, -0.15, -8.55);
        exhaust.material = marking;
        addBox(scene, root, "jetRoundel", { width: 1.65, height: 0.035, depth: 0.62 }, [side * 5.2, 0.18, -0.5], marking);
    }

    const gearMaterial = makeMaterial(scene, "jetLandingGear", 0.14, 0.15, 0.15);
    for (const [x, z] of [[-1.4, 2], [1.4, 2], [0, -3.7]]) {
        const strut = BABYLON.MeshBuilder.CreateCylinder("jetGearStrut", { diameter: 0.14, height: 1, tessellation: 8 }, scene);
        strut.parent = root;
        strut.position.set(x, -1.05, z);
        strut.material = gearMaterial;
        const wheel = BABYLON.MeshBuilder.CreateCylinder("jetGearWheel", { diameter: 0.76, height: 0.28, tessellation: 12 }, scene);
        wheel.parent = root;
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(x, -1.48, z);
        wheel.material = dark;
    }
    return root;
}

function createFlightInput() {
    const pressed = new Set();
    const mobileClimb = document.querySelector("#mobile-flight-climb");
    const mobileDive = document.querySelector("#mobile-flight-dive");
    let climb = false;
    let dive = false;
    const keydown = (event) => pressed.add(event.code);
    const keyup = (event) => pressed.delete(event.code);
    const climbDown = (event) => { event.preventDefault(); event.currentTarget.setPointerCapture?.(event.pointerId); climb = true; };
    const climbUp = () => { climb = false; };
    const diveDown = (event) => { event.preventDefault(); event.currentTarget.setPointerCapture?.(event.pointerId); dive = true; };
    const diveUp = () => { dive = false; };
    window.addEventListener("keydown", keydown);
    window.addEventListener("keyup", keyup);
    mobileClimb?.addEventListener("pointerdown", climbDown);
    mobileClimb?.addEventListener("pointerup", climbUp);
    mobileClimb?.addEventListener("pointercancel", climbUp);
    mobileDive?.addEventListener("pointerdown", diveDown);
    mobileDive?.addEventListener("pointerup", diveUp);
    mobileDive?.addEventListener("pointercancel", diveUp);

    return {
        get throttle() {
            return clamp(
                Number(pressed.has("KeyW")) - Number(pressed.has("KeyS"))
                + getMobileMoveInput().forward * 0.65
                + getGamepadMoveInput().forward,
                -1,
                1,
            );
        },
        get steering() {
            return clamp(
                Number(pressed.has("KeyD")) - Number(pressed.has("KeyA"))
                + getMobileMoveInput().right
                + getGamepadMoveInput().right,
                -1,
                1,
            );
        },
        get pitch() {
            const dpadPitch = Number(isGamepadButtonDown(GAMEPAD_BUTTONS.dpadUp))
                - Number(isGamepadButtonDown(GAMEPAD_BUTTONS.dpadDown));
            return clamp(
                Number(pressed.has("ArrowUp")) - Number(pressed.has("ArrowDown"))
                + Number(climb) - Number(dive)
                - getGamepadLookInput().y
                + dpadPitch,
                -1,
                1,
            );
        },
        dispose() {
            window.removeEventListener("keydown", keydown);
            window.removeEventListener("keyup", keyup);
            mobileClimb?.removeEventListener("pointerdown", climbDown);
            mobileClimb?.removeEventListener("pointerup", climbUp);
            mobileClimb?.removeEventListener("pointercancel", climbUp);
            mobileDive?.removeEventListener("pointerdown", diveDown);
            mobileDive?.removeEventListener("pointerup", diveUp);
            mobileDive?.removeEventListener("pointercancel", diveUp);
        },
    };
}

function addBox(scene, parent, name, size, position, material) {
    const box = BABYLON.MeshBuilder.CreateBox(name, size, scene);
    box.parent = parent;
    box.position.set(position[0], position[1], position[2]);
    box.material = material;
    return box;
}

function makeMaterial(scene, name, r, g, b) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(0.12, 0.12, 0.12);
    return material;
}

function approach(value, target, amount) {
    return value < target ? Math.min(value + amount, target) : Math.max(value - amount, target);
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}
