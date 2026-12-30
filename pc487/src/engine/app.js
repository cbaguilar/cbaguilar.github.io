import { createCombatSystem } from "./combat.js";
import { createAudioSystem } from "./audio.js";
import { createAircraftController } from "./aircraft.js";
import { getAimLock, isAiming } from "./aiming.js";
import { createCollisionWorld } from "./collision.js";
import { createCutsceneSystem } from "./cutscenes.js";
import {
    GAMEPAD_BUTTONS,
    consumeGamepadButton,
    getGamepadLookInput,
    isGamepadConnected,
    resetGamepadState,
    updateGamepad,
} from "./gamepad.js";
import { createGui2d } from "./gui2d.js";
import { createItemSystem } from "./items.js";
import { isMafiaCampArea } from "./mafia.js";
import { mergeWorldMeshesByMaterial } from "./merge.js";
import { createNpcSystem } from "./npcs.js";
import { createPlayerController } from "./player.js";
import { createVehicleFleet } from "./vehicle.js";
import { createVehicleImpactSystem } from "./vehicleImpacts.js";
import { resetMobileMoveInput } from "./mobileInput.js";
import { createTerrain, riverCenterZ } from "./terrain.js";
import { createFenceSystem, createTweakerShed, isTweakerShedArea } from "./tweakers.js";

const WORLD_SIZE = 180;
const OVERWORLD_THRESHOLD_X = 58;
const CAMERA_MODES = {
    forest: {
        radius: 7.2,
        lowerRadiusLimit: 5.8,
        upperRadiusLimit: 9.4,
        lowerBetaLimit: 72,
        upperBetaLimit: 86,
        screenOffsetX: 0.7,
    },
    overworld: {
        radius: 15,
        lowerRadiusLimit: 10,
        upperRadiusLimit: 22,
        lowerBetaLimit: 45,
        upperBetaLimit: 82,
        screenOffsetX: 0.7,
    },
    vehicle: {
        radius: 34,
        lowerRadiusLimit: 18,
        upperRadiusLimit: 52,
        lowerBetaLimit: 42,
        upperBetaLimit: 82,
        screenOffsetX: 0.7,
    },
    aircraft: {
        radius: 32,
        lowerRadiusLimit: 22,
        upperRadiusLimit: 48,
        lowerBetaLimit: 52,
        upperBetaLimit: 82,
        screenOffsetX: 0.7,
    },
    mount: {
        radius: 12,
        lowerRadiusLimit: 8,
        upperRadiusLimit: 20,
        lowerBetaLimit: 52,
        upperBetaLimit: 82,
        screenOffsetX: 0.7,
    },
    aim: {
        radius: 4.4,
        lowerRadiusLimit: 3.2,
        upperRadiusLimit: 6.4,
        lowerBetaLimit: 56,
        upperBetaLimit: 86,
        screenOffsetX: -0.85,
    },
    death: {
        radius: 5.6,
        lowerRadiusLimit: 4.2,
        upperRadiusLimit: 8.0,
        lowerBetaLimit: 40,
        upperBetaLimit: 82,
        screenOffsetX: 0,
    },
    firstPerson: {
        radius: 0.01,
        lowerRadiusLimit: 0.01,
        upperRadiusLimit: 0.01,
        lowerBetaLimit: 20,
        upperBetaLimit: 160,
        screenOffsetX: 0,
    },
};
const MAMMOTH_POSITION = { x: -45, z: 27 };
let promptHoldUntil = 0;

export function createPc487App({ canvas, havok = null }) {
    if (!canvas) {
        throw new Error("PC487 requires a canvas element.");
    }

    if (!window.BABYLON) {
        throw new Error("BabylonJS did not load.");
    }

    const engine = new BABYLON.Engine(canvas, true, {
        preserveDrawingBuffer: true,
        stencil: true,
        antialias: true,
    });

    const sceneState = createScene(engine, canvas, havok);
    const { scene } = sceneState;
    let debugVisible = false;

    function start() {
        engine.runRenderLoop(() => {
            scene.render();
        });

        window.addEventListener("resize", resize);
        sceneState.cutsceneSystem.startOpeningCutscene();
    }

    function resize() {
        engine.resize();
    }

    async function toggleDebugLayer() {
        if (!debugVisible) {
            await scene.debugLayer.show({
                embedMode: true,
                overlay: true,
            });
            debugVisible = true;
        } else {
            scene.debugLayer.hide();
            debugVisible = false;
        }

        return debugVisible;
    }

    function teleportToVehicle() {
        const playerMesh = sceneState.playerController.mesh;
        resetMobileMoveInput();

        if (sceneState.npcSystem.activeMount) {
            sceneState.npcSystem.exitMount(playerMesh);
        }

        if (sceneState.aircraftController.active) {
            sceneState.aircraftController.exit(playerMesh);
        }

        if (sceneState.vehicleController.active) {
            sceneState.vehicleController.exit(playerMesh);
        }

        const vehicleMesh = sceneState.vehicleController.mesh;
        const forward = sceneState.vehicleController.forward;
        const right = new BABYLON.Vector3(forward.z, 0, -forward.x);
        const target = vehicleMesh.position
            .subtract(forward.scale(4.6))
            .add(right.scale(2.2));

        sceneState.playerController.setActive(true);
        sceneState.vehicleFirstPerson = false;
        sceneState.pointerLockController?.exit();
        syncViewToggleButtons(sceneState.playerController.firstPerson);
        playerMesh.position.set(
            clamp(target.x, -86, 86),
            1,
            clamp(target.z, -86, 86),
        );
        playerMesh.rotation.y = vehicleMesh.rotation.y;
        sceneState.camera.lockedTarget = playerMesh;
        applyCameraMode(sceneState.camera, getPedestrianCameraMode(playerMesh));
        document.querySelector("#game-shell")?.classList.remove("is-driving", "is-aircraft");
        updateInteractionPrompt("Teleported to truck", { holdMs: 900 });
    }

    function toggleNoclip() {
        const nextNoclip = !sceneState.playerController.noclip;
        sceneState.playerController.setNoclip(nextNoclip);
        updateInteractionPrompt(nextNoclip ? "Noclip on" : "Noclip off", { holdMs: 900 });
        return nextNoclip;
    }

    function dispose() {
        window.removeEventListener("resize", resize);
        sceneState.scene.onBeforeRenderObservable.remove(sceneState.gamepadObserver);
        resetGamepadState();
        sceneState.dispose();
        sceneState.cutsceneSystem.dispose();
        sceneState.combatSystem.dispose();
        sceneState.vehicleImpactSystem.dispose();
        sceneState.vehicleAudioController.dispose();
        sceneState.traversalCourseController.dispose();
        sceneState.cameraRegionController.dispose();
        sceneState.gui2d.dispose();
        sceneState.pointerLockController?.dispose();
        sceneState.npcSystem.dispose();
        sceneState.itemSystem.dispose();
        sceneState.playerController.dispose();
        sceneState.vehicleController.dispose();
        sceneState.aircraftController.dispose();
        sceneState.terrain.dispose();
        scene.dispose();
        engine.dispose();
    }

    return {
        canvas,
        engine,
        scene,
        testControls: createTestControls(sceneState),
        get playerCharacterId() {
            return sceneState.playerController?.characterId ?? "danny";
        },
        get playerCharacters() {
            return sceneState.playerController?.characters ?? [];
        },
        get vehicleFirstPerson() {
            return Boolean(sceneState.vehicleFirstPerson);
        },
        get mouseLookLocked() {
            return Boolean(sceneState.mouseLookLocked);
        },
        setPlayerCharacter(characterId) {
            return switchPlayerCharacter(sceneState, characterId);
        },
        cyclePlayerCharacter() {
            return cyclePlayerCharacter(sceneState);
        },
        start,
        toggleDebugLayer,
        teleportToVehicle,
        toggleNoclip,
        toggleFirstPerson(next) {
            return sceneState.toggleFirstPerson ? sceneState.toggleFirstPerson(next) : false;
        },
        get firstPerson() {
            return Boolean(sceneState.playerController?.firstPerson);
        },
        dispose,
    };
}

function createScene(engine, canvas, havok = null) {
    const scene = new BABYLON.Scene(engine);
    scene.clearColor = new BABYLON.Color4(0.56, 0.72, 0.87, 1);
    scene.collisionsEnabled = true;

    // Refresh controller state before the gameplay observers run each frame.
    const gamepadObserver = scene.onBeforeRenderObservable.add(updateGamepad);

    const camera = new BABYLON.ArcRotateCamera(
        "followCamera",
        BABYLON.Tools.ToRadians(45),
        BABYLON.Tools.ToRadians(80),
        CAMERA_MODES.forest.radius,
        new BABYLON.Vector3(0, 1, 0),
        scene,
    );
    applyCameraMode(camera, "forest");
    camera.targetScreenOffset = new BABYLON.Vector2(0.7, 0);
    camera.checkCollisions = true;
    camera.collisionRadius = new BABYLON.Vector3(0.6, 0.6, 0.6);
    camera.wheelDeltaPercentage = 0.01;
    camera.panningSensibility = 70;
    camera.attachControl(canvas, true);
    camera.inputs.remove(camera.inputs.attached.keyboard);
    configureCameraPointerControls(camera, canvas);
    camera.metadata.baseMinZ = camera.minZ;
    camera.metadata.baseFov = camera.fov;

    const sun = new BABYLON.DirectionalLight(
        "sun",
        new BABYLON.Vector3(-0.45, -0.85, 0.35),
        scene,
    );
    sun.intensity = 2.2;

    const ambient = new BABYLON.HemisphericLight(
        "ambient",
        new BABYLON.Vector3(0, 1, 0),
        scene,
    );
    ambient.intensity = 0.55;
    ambient.groundColor = new BABYLON.Color3(0.22, 0.18, 0.14);

    const sceneState = {
        scene,
        camera,
        gamepadObserver,
        playerController: null,
        vehicleController: null,
        aircraftController: null,
        audioSystem: null,
        itemSystem: null,
        npcSystem: null,
        combatSystem: null,
        cutsceneSystem: null,
        vehicleImpactSystem: null,
        vehicleAudioController: null,
        cameraRegionController: null,
        collisionWorld: null,
        terrain: null,
        physicsEnabled: false,
        mammoth: null,
        tweakerShed: null,
        fenceSystem: null,
        traversalCourse: null,
        traversalCourseController: null,
        gui2d: null,
        dispose: null,
        firstPersonEye: null,
        toggleFirstPerson: null,
        vehicleFirstPerson: false,
        pointerLockController: null,
        mouseLookLocked: false,
        roads: [],
        buildings: [],
    };

    const firstPersonEye = BABYLON.MeshBuilder.CreateBox("firstPersonEye", { size: 0.01 }, scene);
    firstPersonEye.isVisible = false;
    firstPersonEye.isPickable = false;
    firstPersonEye.checkCollisions = false;
    sceneState.firstPersonEye = firstPersonEye;

    sceneState.terrain = createTerrain(scene);
    sceneState.roads = createRiverCorridor(scene);
    sceneState.mammoth = createJurupaMammoth(scene, sceneState.terrain);
    sceneState.tweakerShed = createTweakerShed(scene, sceneState.terrain);
    sceneState.buildings = [
        ...createRiparianVegetation(scene, sceneState.terrain),
        ...createMilitaryBase(scene),
        ...sceneState.mammoth.blockers,
        ...sceneState.tweakerShed.blockers,
    ];
    sceneState.traversalCourse = createTraversalCourse(scene);
    sceneState.collisionWorld = createCollisionWorld(sceneState.buildings);
    if (havok) {
        try {
            scene.enablePhysics(new BABYLON.Vector3(0, -9.81, 0), new BABYLON.HavokPlugin(true, havok));
            setupPhysicsWorld(scene, sceneState.buildings);
            sceneState.physicsEnabled = true;
        } catch (error) {
            console.warn("Havok physics setup failed; using procedural ragdolls.", error);
            sceneState.physicsEnabled = false;
        }
    }
    sceneState.audioSystem = createAudioSystem();
    const terrainWorld = {
        getHeightAt(position) {
            return Math.max(
                sceneState.terrain.getHeightAt(position.x, position.z),
                sceneState.traversalCourse.getHeightAt(position),
            );
        },
    };
    sceneState.playerController = createPlayerController({
        scene,
        camera,
        collisionWorld: sceneState.collisionWorld,
        terrainWorld,
    });
    sceneState.vehicleController = createVehicleFleet({
        scene,
        collisionWorld: sceneState.collisionWorld,
        terrain: sceneState.terrain,
    });
    sceneState.aircraftController = createAircraftController(scene, sceneState.terrain);
    sceneState.npcSystem = createNpcSystem({
        scene,
        collisionWorld: sceneState.collisionWorld,
        playerController: sceneState.playerController,
        audioSystem: sceneState.audioSystem,
        onPromptChange: updateInteractionPrompt,
        terrain: sceneState.terrain,
    });
    sceneState.itemSystem = createItemSystem({
        scene,
        playerController: sceneState.playerController,
        audioSystem: sceneState.audioSystem,
        onInventoryChange: updateInventoryHud,
        onPromptChange: updateInteractionPrompt,
    });
    sceneState.fenceSystem = createFenceSystem({
        playerController: sceneState.playerController,
        itemSystem: sceneState.itemSystem,
        npcSystem: sceneState.npcSystem,
        onCashChange: updateCashHud,
        onPromptChange: updateInteractionPrompt,
    });
    sceneState.combatSystem = createCombatSystem({
        scene,
        playerController: sceneState.playerController,
        vehicleController: sceneState.vehicleController,
        itemSystem: sceneState.itemSystem,
        npcSystem: sceneState.npcSystem,
        audioSystem: sceneState.audioSystem,
        onPromptChange: updateInteractionPrompt,
        terrain: sceneState.terrain,
        collisionWorld: sceneState.collisionWorld,
    });
    sceneState.vehicleImpactSystem = createVehicleImpactSystem({
        scene,
        vehicleController: sceneState.vehicleController,
        npcSystem: sceneState.npcSystem,
        audioSystem: sceneState.audioSystem,
        onPromptChange: updateInteractionPrompt,
        terrain: sceneState.terrain,
    });
    sceneState.vehicleAudioController = createVehicleAudioController(sceneState);
    camera.lockedTarget = sceneState.playerController.mesh;
    sceneState.cutsceneSystem = createCutsceneSystem({
        scene,
        camera,
        playerController: sceneState.playerController,
        onPromptChange: updateInteractionPrompt,
    });
    sceneState.dispose = createInteractionController(sceneState);
    sceneState.traversalCourseController = createTraversalCourseController(sceneState);
    sceneState.pointerLockController = createPointerLockController(sceneState);
    sceneState.cameraRegionController = createCameraRegionController(sceneState);
    sceneState.toggleFirstPerson = (next) => setFirstPersonView(sceneState, next);
    sceneState.cyclePlayerCharacter = () => cyclePlayerCharacter(sceneState);
    sceneState.playerController.ready?.then((result) => {
        syncPlayerCharacterUi(sceneState, result?.id ?? sceneState.playerController.characterId);
    });
    sceneState.gui2d = createGui2d(sceneState);

    return sceneState;
}

function configureCameraPointerControls(camera, canvas) {
    const pointerInput = camera.inputs.attached.pointers;
    const touchZone = document.querySelector("#camera-touch-zone");

    if (pointerInput) {
        camera.inputs.remove(pointerInput);
    }

    let dragging = false;
    let pointerId = null;
    let lastX = 0;
    let lastY = 0;

    function startDrag(event, target) {
        event.preventDefault();
        dragging = true;
        pointerId = event.pointerId;
        lastX = event.clientX;
        lastY = event.clientY;
        target.setPointerCapture(pointerId);
    }

    canvas.addEventListener("pointerdown", (event) => {
        if (event.button !== 2) {
            return;
        }
        if (document.pointerLockElement === canvas) {
            event.preventDefault();
            return;
        }

        startDrag(event, canvas);
    });

    touchZone?.addEventListener("pointerdown", (event) => {
        if (event.pointerType === "mouse") {
            return;
        }

        startDrag(event, touchZone);
    });

    function updateDrag(event) {
        if (!dragging || event.pointerId !== pointerId) {
            return;
        }

        event.preventDefault();
        const deltaX = event.clientX - lastX;
        const deltaY = event.clientY - lastY;
        lastX = event.clientX;
        lastY = event.clientY;

        camera.alpha -= deltaX / 220;
        camera.beta = clamp(camera.beta - deltaY / 260, camera.lowerBetaLimit, camera.upperBetaLimit);
    }

    canvas.addEventListener("pointermove", updateDrag);
    touchZone?.addEventListener("pointermove", updateDrag);

    function stopDrag(event) {
        if (!dragging || event.pointerId !== pointerId) {
            return;
        }

        dragging = false;
        if (event.currentTarget.hasPointerCapture(pointerId)) {
            event.currentTarget.releasePointerCapture(pointerId);
        }
        pointerId = null;
    }

    canvas.addEventListener("pointerup", stopDrag);
    canvas.addEventListener("pointercancel", stopDrag);
    touchZone?.addEventListener("pointerup", stopDrag);
    touchZone?.addEventListener("pointercancel", stopDrag);
    canvas.addEventListener("wheel", (event) => {
        event.preventDefault();
        const zoomAmount = event.deltaY * 0.012;
        camera.radius = clamp(camera.radius + zoomAmount, camera.lowerRadiusLimit, camera.upperRadiusLimit);
        if (camera.metadata) {
            camera.metadata.radiusTarget = camera.radius;
        }
    }, { passive: false });
    canvas.addEventListener("contextmenu", (event) => {
        event.preventDefault();
    });
}

function applyCameraMode(camera, modeName) {
    if (camera.metadata?.modeName === modeName) {
        return;
    }

    const mode = CAMERA_MODES[modeName];
    const screenOffsetX = mode.screenOffsetX ?? 0.7;
    camera.metadata = {
        ...(camera.metadata ?? {}),
        modeName,
        radiusTarget: mode.radius,
        screenOffsetTarget: screenOffsetX,
    };
    camera.lowerRadiusLimit = mode.lowerRadiusLimit;
    camera.upperRadiusLimit = mode.upperRadiusLimit;
    camera.lowerBetaLimit = BABYLON.Tools.ToRadians(mode.lowerBetaLimit);
    camera.upperBetaLimit = BABYLON.Tools.ToRadians(mode.upperBetaLimit);
    camera.beta = clamp(camera.beta, camera.lowerBetaLimit, camera.upperBetaLimit);
    camera.radius = clamp(camera.radius, mode.lowerRadiusLimit, mode.upperRadiusLimit);
}

function getPedestrianCameraMode(playerMesh) {
    return playerMesh.position.x >= OVERWORLD_THRESHOLD_X ? "overworld" : "forest";
}

function syncViewToggleButtons(enabled) {
    const button = document.querySelector("#view-toggle");
    if (button) {
        button.setAttribute("aria-pressed", String(enabled));
        button.textContent = enabled ? "3rd Person" : "1st Person";
    }
    const mobileButton = document.querySelector("#mobile-view");
    if (mobileButton) {
        mobileButton.setAttribute("aria-pressed", String(enabled));
        mobileButton.textContent = enabled ? "3rd" : "1st";
    }
}

function setFirstPersonView(sceneState, next, options = {}) {
    if (sceneState.cutsceneSystem?.active) {
        return sceneState.vehicleFirstPerson || sceneState.playerController.firstPerson;
    }

    const vehicle = sceneState.vehicleController;
    if (vehicle?.active) {
        const hasCockpit = Boolean(vehicle.mesh?.metadata?.driverEye);
        if (!hasCockpit) {
            if (!options.silent) {
                updateInteractionPrompt("Cockpit view is only available in the CEMEX truck", { holdMs: 1100 });
            }
            return false;
        }
        const current = Boolean(sceneState.vehicleFirstPerson);
        const enabled = typeof next === "boolean" ? next : !current;
        sceneState.vehicleFirstPerson = enabled;
        syncViewToggleButtons(enabled);
        if (enabled) {
            sceneState.pointerLockController?.request();
        } else {
            sceneState.pointerLockController?.exit();
        }
        if (!options.silent) {
            updateInteractionPrompt(enabled ? "Cockpit view (V to switch back)" : "Chase camera", { holdMs: 1100 });
        }
        return enabled;
    }

    sceneState.vehicleFirstPerson = false;
    const requested = typeof next === "boolean" ? next : !sceneState.playerController.firstPerson;
    const enabled = requested && !sceneState.playerController.isDead;
    sceneState.playerController.setFirstPerson(enabled);
    syncViewToggleButtons(enabled);
    if (enabled) {
        sceneState.pointerLockController?.request();
    } else {
        sceneState.pointerLockController?.exit();
    }
    if (!options.silent && !sceneState.playerController.isDead) {
        updateInteractionPrompt(enabled ? "First-person view (V to switch back)" : "Third-person view", { holdMs: 1100 });
    }
    return enabled;
}

function createPointerLockController(sceneState) {
    const canvas = sceneState.scene.getEngine().getRenderingCanvas();
    const sensitivity = 0.0022;
    let locked = false;
    let lockCooldownUntil = 0;

    function isTouchOnlyDevice() {
        return Boolean(
            navigator.maxTouchPoints > 0
            && window.matchMedia?.("(pointer: coarse)").matches,
        );
    }

    function isLookActive() {
        if (sceneState.cutsceneSystem?.active) {
            return false;
        }
        const player = sceneState.playerController;
        const vehicle = sceneState.vehicleController;
        if (player?.isDead) {
            return false;
        }
        if (vehicle?.active) {
            return Boolean(
                sceneState.vehicleFirstPerson
                && vehicle.mesh?.metadata?.driverEye
                && !sceneState.aircraftController?.active
                && !sceneState.npcSystem?.activeMount
            );
        }
        return Boolean(
            player?.active
            && player.firstPerson
            && player.controlsEnabled
            && !sceneState.aircraftController?.active
            && !sceneState.npcSystem?.activeMount
        );
    }

    function request() {
        if (!canvas || !isLookActive() || isTouchOnlyDevice()) {
            return;
        }
        if (performance.now() < lockCooldownUntil) {
            return;
        }
        if (document.pointerLockElement === canvas) {
            return;
        }
        if (typeof canvas.requestPointerLock !== "function") {
            return;
        }
        try {
            const result = canvas.requestPointerLock();
            if (result?.catch) {
                result.catch(() => {});
            }
        } catch {
            // Pointer lock is unavailable (e.g. synthetic event or restricted browser); drag look still works.
        }
    }

    function exit() {
        if (document.pointerLockElement) {
            try {
                document.exitPointerLock?.();
            } catch {
                // ignore
            }
        }
    }

    function onPointerLockChange() {
        const nowLocked = document.pointerLockElement === canvas;
        const wasLocked = locked;
        locked = nowLocked;
        sceneState.mouseLookLocked = locked;
        if (locked) {
            lockCooldownUntil = 0;
        } else if (wasLocked && isLookActive()) {
            updateInteractionPrompt("Mouse released - click the view to recapture", { holdMs: 1400 });
        }
    }

    function onPointerLockError() {
        lockCooldownUntil = performance.now() + 900;
        if (isLookActive()) {
            updateInteractionPrompt("Click the view to capture the mouse (or right-drag to look)", { holdMs: 1600 });
        }
    }

    function onMouseMove(event) {
        if (!locked || !isLookActive()) {
            return;
        }
        const dx = event.movementX || 0;
        const dy = event.movementY || 0;
        if (dx === 0 && dy === 0) {
            return;
        }
        const camera = sceneState.camera;
        camera.alpha -= dx * sensitivity;
        camera.beta = clamp(
            camera.beta - dy * sensitivity,
            camera.lowerBetaLimit,
            camera.upperBetaLimit,
        );
    }

    function onPointerDownCapture(event) {
        if (event.target !== canvas || event.pointerType === "touch") {
            return;
        }
        if (!isLookActive() || document.pointerLockElement === canvas) {
            return;
        }
        // First click in unlocked first-person captures the mouse instead of firing/dragging.
        if (isTouchOnlyDevice() || typeof canvas.requestPointerLock !== "function") {
            return;
        }
        if (performance.now() < lockCooldownUntil) {
            return;
        }
        request();
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();
    }

    const observer = sceneState.scene.onBeforeRenderObservable.add(() => {
        if (locked && !isLookActive()) {
            exit();
        }
    });

    document.addEventListener("pointerlockchange", onPointerLockChange);
    document.addEventListener("pointerlockerror", onPointerLockError);
    document.addEventListener("mousemove", onMouseMove, { passive: true });
    if (canvas) {
        window.addEventListener("pointerdown", onPointerDownCapture, true);
    }

    return {
        request,
        exit,
        get locked() {
            return locked;
        },
        dispose() {
            exit();
            sceneState.scene.onBeforeRenderObservable.remove(observer);
            document.removeEventListener("pointerlockchange", onPointerLockChange);
            document.removeEventListener("pointerlockerror", onPointerLockError);
            document.removeEventListener("mousemove", onMouseMove);
            if (canvas) {
                window.removeEventListener("pointerdown", onPointerDownCapture, true);
            }
        },
    };
}

function createCameraRegionController(sceneState) {
    const deathCameraTarget = new BABYLON.TransformNode("deathCameraTarget", sceneState.scene);
    let deathCameraActive = false;
    const observer = sceneState.scene.onBeforeRenderObservable.add(() => {
        const camera = sceneState.camera;

        if (sceneState.cutsceneSystem?.active) {
            if (camera.metadata?.fpActive) {
                restoreThirdPersonCameraState(sceneState);
            }
            return;
        }

        const deltaSeconds = Math.min(sceneState.scene.getEngine().getDeltaTime() / 1000, 0.05);
        const player = sceneState.playerController;

        if (player?.isDead) {
            deathCameraActive = true;
            updateDeathCamera(sceneState, camera, deathCameraTarget, deltaSeconds);
            return;
        }

        if (deathCameraActive) {
            deathCameraActive = false;
            camera.lockedTarget = player.mesh;
            if (camera.metadata) {
                camera.metadata.modeName = null;
            }
            if (typeof camera.metadata?.baseFov === "number") {
                camera.fov = camera.metadata.baseFov;
            }
        }

        if (!sceneState.aircraftController.active) {
            updateGamepadCamera(sceneState);
        }

        const vehicle = sceneState.vehicleController;
        const cockpitActive = Boolean(
            vehicle?.active
            && sceneState.vehicleFirstPerson
            && vehicle.mesh?.metadata?.driverEye
            && !sceneState.aircraftController.active
            && !sceneState.npcSystem.activeMount
        );
        if (cockpitActive) {
            if (camera.metadata?.fpActive) {
                restoreThirdPersonCameraState(sceneState);
            }
            applyCameraMode(camera, "firstPerson");
            updateVehicleCockpitCamera(sceneState, deltaSeconds);
            return;
        }
        if (camera.metadata?.vehicleFpActive) {
            camera.metadata.vehicleFpActive = false;
            camera.metadata.vehicleFpPrevYaw = null;
            camera.lockedTarget = vehicle?.active ? vehicle.mesh : sceneState.playerController.mesh;
            camera.checkCollisions = true;
            if (typeof camera.metadata.baseMinZ === "number") {
                camera.minZ = camera.metadata.baseMinZ;
            }
            if (typeof camera.metadata.baseFov === "number") {
                camera.fov = camera.metadata.baseFov;
            }
            camera.metadata.modeName = null;
        }

        const firstPersonActive = player.active
            && player.firstPerson
            && player.controlsEnabled
            && !sceneState.vehicleController.active
            && !sceneState.npcSystem.activeMount
            && !sceneState.aircraftController.active;
        const aiming = player.active
            && player.controlsEnabled
            && isAiming()
            && !sceneState.vehicleController.active
            && !sceneState.npcSystem.activeMount
            && !sceneState.aircraftController.active;

        if (firstPersonActive) {
            applyCameraMode(camera, "firstPerson");
            updateFirstPersonCamera(sceneState, deltaSeconds);
            if (aiming) {
                updateAimCameraTrack(sceneState, deltaSeconds);
            }
            return;
        }

        if (camera.metadata?.fpActive) {
            restoreThirdPersonCameraState(sceneState);
        }

        if (aiming) {
            applyCameraMode(camera, "aim");
            updateAimCameraTrack(sceneState, deltaSeconds);
        } else if (sceneState.aircraftController.active) {
            applyCameraMode(camera, "aircraft");
            updateAircraftChaseCamera(sceneState.camera, sceneState.aircraftController.mesh, deltaSeconds);
        } else if (sceneState.vehicleController.active) {
            applyCameraMode(camera, "vehicle");
        } else if (sceneState.npcSystem.activeMount) {
            applyCameraMode(camera, "mount");
        } else {
            const target = sceneState.camera.lockedTarget ?? sceneState.playerController.mesh;
            applyCameraMode(sceneState.camera, target.position.x >= OVERWORLD_THRESHOLD_X ? "overworld" : "forest");
        }

        updateCameraModeTransition(sceneState.camera, deltaSeconds);
    });

    return {
        dispose() {
            sceneState.scene.onBeforeRenderObservable.remove(observer);
        },
    };
}

function updateVehicleCockpitCamera(sceneState, deltaSeconds) {
    const camera = sceneState.camera;
    const vehicle = sceneState.vehicleController;
    const mesh = vehicle.mesh;
    const metadata = camera.metadata ?? (camera.metadata = {});
    const eye = mesh.metadata?.driverEye;
    if (!eye) {
        return;
    }

    if (!metadata.vehicleFpActive) {
        metadata.vehicleFpActive = true;
        metadata.vehicleFpPrevYaw = mesh.rotation.y;
        metadata.radiusTarget = 0.01;
        metadata.screenOffsetTarget = 0;
        camera.lockedTarget = eye;
        camera.radius = 0.01;
        camera.beta = Math.PI / 2 - 0.035;
        camera.alpha = -mesh.rotation.y - Math.PI / 2;
        camera.checkCollisions = false;
        if (typeof metadata.baseMinZ === "number") {
            camera.minZ = Math.min(metadata.baseMinZ, 0.045);
        }
    }

    // Keep the cockpit view yaw-relative to the truck while preserving free-look drag offsets.
    let deltaYaw = mesh.rotation.y - (metadata.vehicleFpPrevYaw ?? mesh.rotation.y);
    deltaYaw = Math.atan2(Math.sin(deltaYaw), Math.cos(deltaYaw));
    camera.alpha -= deltaYaw;
    metadata.vehicleFpPrevYaw = mesh.rotation.y;
    camera.lockedTarget = eye;
    camera.radius = 0.01;
    camera.checkCollisions = false;
    camera.beta = clamp(camera.beta, BABYLON.Tools.ToRadians(45), BABYLON.Tools.ToRadians(135));
    if (camera.targetScreenOffset) {
        const blend = Math.min(1, deltaSeconds * 10);
        camera.targetScreenOffset.x += (0 - camera.targetScreenOffset.x) * blend;
        camera.targetScreenOffset.y += (0 - camera.targetScreenOffset.y) * blend;
    }
    const baseFov = typeof metadata.baseFov === "number" ? metadata.baseFov : camera.fov;
    const targetFov = baseFov * 1.06;
    camera.fov += (targetFov - camera.fov) * Math.min(1, deltaSeconds * 8);
}

function updateFirstPersonCamera(sceneState, deltaSeconds) {
    const camera = sceneState.camera;
    const metadata = camera.metadata ?? (camera.metadata = {});
    const player = sceneState.playerController;
    const mesh = player.mesh;
    const model = mesh.metadata;
    const eye = sceneState.firstPersonEye;

    if (!metadata.fpActive) {
        metadata.fpActive = true;
        metadata.savedBeta = camera.beta;
        camera.beta = Math.PI / 2;
        camera.radius = 0.01;
        camera.lockedTarget = eye;
        camera.checkCollisions = false;
        if (typeof metadata.baseMinZ === "number") {
            camera.minZ = Math.min(metadata.baseMinZ, 0.05);
        }
    }

    const root = model?.fallbackModel ?? model?.root;
    const rootOffsetY = root?.position?.y ?? -1;
    const rootScaleY = root?.scaling?.y ?? 1;
    const eyeLocalY = rootOffsetY + 1.93 * rootScaleY;
    const yaw = mesh.rotation.y;
    eye.position.set(
        mesh.position.x + Math.sin(yaw) * 0.06,
        mesh.position.y + eyeLocalY,
        mesh.position.z + Math.cos(yaw) * 0.06,
    );
    camera.radius = 0.01;
    if (camera.targetScreenOffset) {
        camera.targetScreenOffset.x = 0;
        camera.targetScreenOffset.y = 0;
    }
    camera.checkCollisions = false;
    const baseFov = typeof metadata.baseFov === "number" ? metadata.baseFov : camera.fov;
    const targetFov = isAiming() ? baseFov * 0.82 : baseFov;
    camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-12 * deltaSeconds));
}

function restoreThirdPersonCameraState(sceneState) {
    const camera = sceneState.camera;
    const metadata = camera.metadata;
    if (!metadata?.fpActive) {
        return;
    }
    metadata.fpActive = false;
    metadata.modeName = null;
    metadata.radiusTarget = camera.radius;
    metadata.screenOffsetTarget = 0.7;
    camera.lowerRadiusLimit = 0.01;
    camera.upperRadiusLimit = 60;
    camera.lowerBetaLimit = BABYLON.Tools.ToRadians(15);
    camera.upperBetaLimit = BABYLON.Tools.ToRadians(165);
    camera.checkCollisions = true;
    if (typeof metadata.baseMinZ === "number") {
        camera.minZ = metadata.baseMinZ;
    }
    if (typeof metadata.baseFov === "number") {
        camera.fov = metadata.baseFov;
    }
    if (typeof metadata.savedBeta === "number") {
        camera.beta = metadata.savedBeta;
        metadata.savedBeta = null;
    }
    if (camera.lockedTarget === sceneState.firstPersonEye) {
        camera.lockedTarget = sceneState.playerController.mesh;
    }
}

function updateDeathCamera(sceneState, camera, deathTarget, deltaSeconds) {
    const mesh = sceneState.playerController.mesh;
    const state = mesh.metadata.death;
    if (!state) {
        return;
    }
    if (camera.metadata?.fpActive) {
        restoreThirdPersonCameraState(sceneState);
    }
    applyCameraMode(camera, "death");
    camera.lockedTarget = deathTarget;

    const visualRoot = state.visualRoot ?? mesh.metadata.root;
    if (visualRoot) {
        visualRoot.computeWorldMatrix(true);
        const center = BABYLON.Vector3.TransformCoordinates(
            new BABYLON.Vector3(0, 1.0, 0),
            visualRoot.getWorldMatrix(),
        );
        deathTarget.position.set(center.x, center.y + 0.08, center.z);
    } else {
        const dirX = state.dirX ?? Math.sin(mesh.rotation.y);
        const dirZ = state.dirZ ?? Math.cos(mesh.rotation.y);
        deathTarget.position.set(
            mesh.position.x + dirX * 0.92,
            mesh.position.y - 0.66,
            mesh.position.z + dirZ * 0.92,
        );
    }

    // Slow cinematic pan around the crumpled body while tilting down to show it.
    const orbitSpeed = state.time < 0.35 ? 0.3 : 0.78;
    camera.alpha += deltaSeconds * orbitSpeed;
    const targetBeta = BABYLON.Tools.ToRadians(56);
    camera.beta += (targetBeta - camera.beta) * Math.min(1, deltaSeconds * 2.1);
    const targetRadius = 5.6;
    camera.radius += (targetRadius - camera.radius) * Math.min(1, deltaSeconds * 2.2);
    if (camera.metadata) {
        camera.metadata.radiusTarget = camera.radius;
        camera.metadata.screenOffsetTarget = 0;
    }
    if (camera.targetScreenOffset) {
        camera.targetScreenOffset.x += (0 - camera.targetScreenOffset.x) * Math.min(1, deltaSeconds * 7);
        camera.targetScreenOffset.y += (0 - camera.targetScreenOffset.y) * Math.min(1, deltaSeconds * 7);
    }
    const baseFov = camera.metadata?.baseFov ?? camera.fov;
    camera.fov += (baseFov * 0.94 - camera.fov) * Math.min(1, deltaSeconds * 3);
}

function updateAimCameraTrack(sceneState, deltaSeconds) {
    const lock = getAimLock();

    if (!lock?.point || lock.npc?.defeated) {
        return;
    }

    const camera = sceneState.camera;
    const ray = camera.getForwardRay();
    const toTarget = lock.point.subtract(ray.origin);

    if (toTarget.lengthSquared() < 0.0001) {
        return;
    }

    toTarget.normalize();
    const currentYaw = Math.atan2(ray.direction.x, ray.direction.z);
    const desiredYaw = Math.atan2(toTarget.x, toTarget.z);
    const yawError = Math.atan2(Math.sin(desiredYaw - currentYaw), Math.cos(desiredYaw - currentYaw));
    const currentPitch = Math.asin(clamp(ray.direction.y, -1, 1));
    const desiredPitch = Math.asin(clamp(toTarget.y, -1, 1));
    const pitchError = desiredPitch - currentPitch;
    const blend = Math.min(1, deltaSeconds * 4.5);

    camera.alpha -= yawError * blend;
    camera.beta = clamp(camera.beta + pitchError * blend, camera.lowerBetaLimit, camera.upperBetaLimit);
}

function updateCameraModeTransition(camera, deltaSeconds) {
    const metadata = camera.metadata;

    if (!metadata) {
        return;
    }

    if (typeof metadata.radiusTarget === "number") {
        const blend = 1 - Math.exp(-8 * deltaSeconds);
        camera.radius += (metadata.radiusTarget - camera.radius) * blend;
        if (Math.abs(metadata.radiusTarget - camera.radius) < 0.01) {
            camera.radius = metadata.radiusTarget;
        }
    }

    if (typeof metadata.screenOffsetTarget === "number") {
        if (!camera.targetScreenOffset) {
            camera.targetScreenOffset = new BABYLON.Vector2(0.7, 0);
        }
        const blend = 1 - Math.exp(-10 * deltaSeconds);
        camera.targetScreenOffset.x += (metadata.screenOffsetTarget - camera.targetScreenOffset.x) * blend;
    }
}

function updateAircraftChaseCamera(camera, jet, deltaSeconds) {
    const targetAlpha = -jet.rotation.y - Math.PI / 2;
    let alphaDelta = targetAlpha - camera.alpha;
    alphaDelta = Math.atan2(Math.sin(alphaDelta), Math.cos(alphaDelta));

    const follow = Math.min(1, deltaSeconds * 3.4);
    camera.alpha += alphaDelta * follow;

    const targetBeta = BABYLON.Tools.ToRadians(68);
    camera.beta = clamp(
        camera.beta + (targetBeta - camera.beta) * Math.min(1, deltaSeconds * 1.6),
        camera.lowerBetaLimit,
        camera.upperBetaLimit,
    );
}

function updateGamepadCamera(sceneState) {
    const look = getGamepadLookInput();

    if (look.x === 0 && look.y === 0) {
        return;
    }

    const deltaSeconds = Math.min(sceneState.scene.getEngine().getDeltaTime() / 1000, 0.05);
    const camera = sceneState.camera;
    camera.alpha -= look.x * 2.4 * deltaSeconds;
    camera.beta = clamp(camera.beta - look.y * 1.6 * deltaSeconds, camera.lowerBetaLimit, camera.upperBetaLimit);
}

function createVehicleAudioController(sceneState) {
    const observer = sceneState.scene.onBeforeRenderObservable.add(() => {
        sceneState.audioSystem.updateTruckEngine({
            active: sceneState.vehicleController.active,
            speed: sceneState.vehicleController.speed,
        });
    });

    return {
        dispose() {
            sceneState.scene.onBeforeRenderObservable.remove(observer);
            sceneState.audioSystem.updateTruckEngine({ active: false, speed: 0 });
        },
    };
}

function createTraversalCourseController(sceneState) {
    const observer = sceneState.scene.onBeforeRenderObservable.add(() => {
        if (!sceneState.playerController.active || !sceneState.playerController.controlsEnabled) {
            return;
        }

        const respawnPoint = sceneState.traversalCourse.getRespawnPointIfHazard(sceneState.playerController.mesh.position);

        if (!respawnPoint) {
            return;
        }

        sceneState.playerController.mesh.position.copyFrom(respawnPoint);
        updateInteractionPrompt("Careful around the washout", { holdMs: 900 });
    });

    return {
        dispose() {
            sceneState.scene.onBeforeRenderObservable.remove(observer);
        },
    };
}

function createTestControls(sceneState) {
    return {
        grantPistol() {
            if (!sceneState.itemSystem.hasItem("pistol")) {
                sceneState.itemSystem.inventory.push({ id: "pistol", label: "Pistol" });
                sceneState.itemSystem.equipWeapon("pistol", { silent: true });
            }
        },
        grantAk() {
            if (!sceneState.itemSystem.hasItem("ak")) {
                sceneState.itemSystem.inventory.push({ id: "ak", label: "Cuerno de Chivo" });
                sceneState.itemSystem.equipWeapon("ak", { silent: true });
            }
        },
        grantStick() {
            if (!sceneState.itemSystem.hasItem("stick")) {
                sceneState.itemSystem.inventory.push({ id: "stick", label: "Stick" });
                sceneState.itemSystem.equipWeapon("stick", { silent: true });
            }
        },
        grantRocks(amount = 5) {
            sceneState.itemSystem.addRocks(amount);
        },
        cycleWeapon() {
            sceneState.itemSystem.cycleWeapon();
        },
        equipWeapon(itemId) {
            return sceneState.itemSystem.equipWeapon(itemId, { silent: true });
        },
        get activeWeaponId() {
            return sceneState.itemSystem.getActiveWeaponId();
        },
        enterVehicle() {
            sceneState.playerController.setActive(false);
            sceneState.vehicleFirstPerson = false;
            sceneState.pointerLockController?.exit();
            syncViewToggleButtons(false);
            sceneState.vehicleController.enter(sceneState.vehicleController.primary);
            sceneState.camera.lockedTarget = sceneState.vehicleController.mesh;
            applyCameraMode(sceneState.camera, "vehicle");
            document.querySelector("#game-shell")?.classList.add("is-driving");
        },
        fire() {
            window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space" }));
        },
        get shotsFired() {
            return sceneState.combatSystem.shotsFired;
        },
        damageVehicle(amount) {
            sceneState.vehicleController.applyTestDamage(amount);
        },
        enterHorse() {
            if (sceneState.vehicleController.active) {
                sceneState.vehicleController.exit(sceneState.playerController.mesh);
            }

            const mount = sceneState.npcSystem.npcs.find((npc) => npc.mountable);

            if (!mount) {
                return false;
            }

            if (!mount.defeated) {
                sceneState.npcSystem.damageNpc(mount, mount.health);
            }

            mount.velocity.copyFromFloats(0, 0, 0);
            sceneState.playerController.setActive(false);

            if (!sceneState.npcSystem.enterMount(mount)) {
                return false;
            }

            sceneState.camera.lockedTarget = mount.proxy;
            applyCameraMode(sceneState.camera, "mount");
            document.querySelector("#game-shell")?.classList.add("is-driving");
            return true;
        },
        get activeMountLabel() {
            return sceneState.npcSystem.activeMount?.mountLabel ?? "";
        },
        get playerActive() {
            return sceneState.playerController.active;
        },
        get noclip() {
            return sceneState.playerController.noclip;
        },
        get distanceToVehicle() {
            return BABYLON.Vector3.Distance(sceneState.playerController.mesh.position, sceneState.vehicleController.mesh.position);
        },
        get gamepadConnected() {
            return isGamepadConnected();
        },
        get aiming() {
            return isAiming();
        },
        get aimLockTarget() {
            return getAimLock()?.npc?.proxy?.name ?? "";
        },
        get playerHealth() {
            return sceneState.playerController.health;
        },
        damagePlayer(amount = 999, source = null) {
            const mesh = sceneState.playerController.mesh;
            const src = source
                ? new BABYLON.Vector3(source.x, source.y ?? mesh.position.y, source.z)
                : new BABYLON.Vector3(
                    mesh.position.x - Math.sin(mesh.rotation.y) * 4,
                    mesh.position.y,
                    mesh.position.z - Math.cos(mesh.rotation.y) * 4,
                );
            return sceneState.playerController.applyDamage(amount, src);
        },
        killPlayer() {
            return sceneState.playerController.applyDamage(9999, null);
        },
        get playerDead() {
            return Boolean(sceneState.playerController?.isDead);
        },
        get crouching() {
            return sceneState.playerController.crouching;
        },
        applyPlayerDamage(amount = 34) {
            return sceneState.playerController.applyDamage(amount);
        },
        setCutscenePose(poseName) {
            sceneState.playerController.setCutscenePose(poseName);
        },
    };
}

function syncPlayerCharacterUi(sceneState, characterId, pending = false) {
    const controller = sceneState?.playerController;
    const entry = controller?.characters?.find((candidate) => candidate.id === characterId)
        ?? controller?.characters?.[0]
        ?? null;
    const shortLabel = entry?.shortLabel ?? entry?.label ?? characterId ?? "Danny";
    const fullLabel = entry?.label ?? shortLabel;
    const button = document.querySelector("#player-toggle");
    if (!button) {
        return;
    }
    button.textContent = pending ? `PC: ${shortLabel}…` : `PC: ${shortLabel}`;
    button.dataset.character = characterId ?? "";
    button.title = `Switch player (P) — now ${fullLabel}`;
    button.setAttribute("aria-label", `Switch player character, currently ${fullLabel}`);
    if (!pending) {
        button.disabled = false;
    }
}

async function switchPlayerCharacter(sceneState, characterId) {
    const controller = sceneState.playerController;
    if (!controller) {
        return null;
    }
    if (sceneState.cutsceneSystem?.active) {
        updateInteractionPrompt("Can't switch characters during a cutscene", { holdMs: 1000 });
        return controller.characterId;
    }
    if (controller.isDead) {
        updateInteractionPrompt("Can't switch while wasted", { holdMs: 1000 });
        return controller.characterId;
    }
    const requested = controller.characters.find((entry) => entry.id === characterId) ?? null;
    if (requested) {
        syncPlayerCharacterUi(sceneState, requested.id, true);
        const button = document.querySelector("#player-toggle");
        if (button) {
            button.disabled = true;
        }
    }
    const result = await controller.setCharacter(characterId);
    syncPlayerCharacterUi(sceneState, result.id, false);
    updateInteractionPrompt(`Switched to ${result.label}`, { holdMs: 1300 });
    return result.id;
}

function cyclePlayerCharacter(sceneState) {
    const controller = sceneState.playerController;
    if (!controller) {
        return Promise.resolve(null);
    }
    const characters = controller.characters;
    if (!characters.length) {
        return Promise.resolve(controller.characterId);
    }
    const currentId = controller.pendingCharacterId ?? controller.characterId;
    const currentIndex = characters.findIndex((entry) => entry.id === currentId);
    const next = characters[(currentIndex + 1 + characters.length) % characters.length] ?? characters[0];
    return switchPlayerCharacter(sceneState, next.id);
}

function updateInventoryHud(snapshot) {
    const inventorySlot = document.querySelector("#inventory-slot");
    const equippedSlot = document.querySelector("#equipped-slot");

    if (!inventorySlot || !equippedSlot) {
        return;
    }

    const inventory = Array.isArray(snapshot) ? snapshot : snapshot.inventory;
    const equippedLabel = Array.isArray(snapshot) ? "Empty" : snapshot.equippedLabel;

    equippedSlot.textContent = `Equipped: ${equippedLabel ?? "Empty"}`;
    inventorySlot.textContent = inventory.length > 0
        ? inventory.map((item) => item.label).join(", ")
        : "Empty";
}

function updateInteractionPrompt(message, options = {}) {
    const prompt = document.querySelector("#interaction-prompt");

    if (!prompt) {
        return;
    }

    if (options.holdMs) {
        promptHoldUntil = performance.now() + options.holdMs;
    } else if (performance.now() < promptHoldUntil) {
        return;
    }

    prompt.textContent = message;
}

function updateCashHud(cash) {
    const cashSlot = document.querySelector("#cash-slot");
    if (cashSlot) {
        cashSlot.textContent = `Cash: $${cash}`;
    }
}

function setupPhysicsWorld(scene, blockers) {
    if (!scene.getPhysicsEngine()) {
        return;
    }

    const ground = BABYLON.MeshBuilder.CreateBox("physicsGround", { width: 260, height: 1, depth: 260 }, scene);
    ground.position.set(0, -0.5, 0);
    ground.visibility = 0;
    ground.isPickable = false;
    new BABYLON.PhysicsAggregate(ground, BABYLON.PhysicsShapeType.BOX, { mass: 0, restitution: 0.08, friction: 0.85 }, scene);

    for (const blocker of blockers) {
        if (!blocker?.size) {
            continue;
        }
        const height = blocker.size.height ?? 2;
        if (!Number.isFinite(height) || height <= 0) {
            continue;
        }
        const box = BABYLON.MeshBuilder.CreateBox("physicsBlock", {
            width: blocker.size.width ?? 1,
            depth: blocker.size.depth ?? 1,
            height,
        }, scene);
        const baseY = blocker.position?.y ?? 0;
        box.position.set(blocker.position?.x ?? 0, baseY + height / 2, blocker.position?.z ?? 0);
        box.visibility = 0;
        box.isPickable = false;
        new BABYLON.PhysicsAggregate(box, BABYLON.PhysicsShapeType.BOX, { mass: 0, restitution: 0.05, friction: 0.8 }, scene);
    }
}

function createInteractionController(sceneState) {
    const gameShell = document.querySelector("#game-shell");
    const mobileVehicleButton = document.querySelector("#mobile-vehicle-action");
    let aircraftWasNearby = false;
    let wastedVisible = false;

    function updateWastedOverlay() {
        const player = sceneState.playerController;
        const dead = Boolean(player?.isDead);
        if (dead === wastedVisible) {
            return;
        }
        wastedVisible = dead;
        gameShell?.classList.toggle("is-wasted", dead);
        document.querySelector("#wasted-screen")?.setAttribute("aria-hidden", String(!dead));
        if (dead) {
            setFirstPersonView(sceneState, false, { silent: true });
        }
        updateMobileVehicleButton();
    }

    function enterVehicle() {
        const controller = sceneState.vehicleController.enterNearest(sceneState.playerController.mesh);
        if (!controller) {
            return;
        }
        sceneState.playerController.setActive(false);
        sceneState.vehicleFirstPerson = false;
        sceneState.pointerLockController?.exit();
        syncViewToggleButtons(false);
        sceneState.camera.lockedTarget = sceneState.vehicleController.mesh;
        applyCameraMode(sceneState.camera, "vehicle");
        gameShell?.classList.add("is-driving");
        updateMobileVehicleButton();
    }

    function enterAircraft() {
        sceneState.playerController.setActive(false);
        sceneState.aircraftController.enter();
        sceneState.camera.lockedTarget = sceneState.aircraftController.mesh;
        sceneState.camera.alpha = -sceneState.aircraftController.mesh.rotation.y - Math.PI / 2;
        applyCameraMode(sceneState.camera, "aircraft");
        gameShell?.classList.add("is-driving", "is-aircraft");
        updateMobileVehicleButton();
        updateInteractionPrompt("Jet: W/S or triggers throttle, left stick pitch/roll, right stick rudder");
    }

    function exitAircraft() {
        sceneState.aircraftController.exit(sceneState.playerController.mesh);
        sceneState.playerController.setActive(true);
        sceneState.camera.lockedTarget = sceneState.playerController.mesh;
        applyCameraMode(sceneState.camera, getPedestrianCameraMode(sceneState.playerController.mesh));
        gameShell?.classList.remove("is-driving", "is-aircraft");
        updateMobileVehicleButton();
    }

    function enterMount(mount) {
        if (!sceneState.npcSystem.enterMount(mount)) {
            return;
        }

        sceneState.playerController.setActive(false);
        sceneState.camera.lockedTarget = mount.proxy;
        applyCameraMode(sceneState.camera, "mount");
        gameShell?.classList.add("is-driving");
        updateMobileVehicleButton();
        updateInteractionPrompt(`Riding ${mount.mountLabel}`);
    }

    function exitVehicle() {
        sceneState.vehicleController.exit(sceneState.playerController.mesh);
        sceneState.vehicleFirstPerson = false;
        sceneState.pointerLockController?.exit();
        sceneState.playerController.setActive(true);
        syncViewToggleButtons(sceneState.playerController.firstPerson);
        if (sceneState.playerController.firstPerson) {
            sceneState.pointerLockController?.request();
        }
        sceneState.camera.lockedTarget = sceneState.playerController.mesh;
        applyCameraMode(sceneState.camera, getPedestrianCameraMode(sceneState.playerController.mesh));
        gameShell?.classList.remove("is-driving");
        updateMobileVehicleButton();
    }

    function exitMount() {
        sceneState.npcSystem.exitMount(sceneState.playerController.mesh);
        sceneState.playerController.setActive(true);
        sceneState.camera.lockedTarget = sceneState.playerController.mesh;
        applyCameraMode(sceneState.camera, getPedestrianCameraMode(sceneState.playerController.mesh));
        gameShell?.classList.remove("is-driving");
    }

    function useVehicleAction() {
        if (sceneState.playerController?.isDead) {
            return;
        }
        if (sceneState.aircraftController.active) {
            exitAircraft();
            return;
        }

        if (sceneState.vehicleController.active) {
            exitVehicle();
            return;
        }

        if (sceneState.npcSystem.activeMount) {
            exitMount();
            return;
        }

        if (
            sceneState.playerController.active
            && sceneState.fenceSystem?.interact(sceneState.playerController.mesh)
        ) {
            return;
        }

        if (sceneState.vehicleController.canEnter(sceneState.playerController.mesh)) {
            enterVehicle();
            return;
        }

        if (sceneState.aircraftController.canEnter(sceneState.playerController.mesh)) {
            enterAircraft();
            return;
        }

        const availableMount = sceneState.npcSystem.findAvailableMount(sceneState.playerController.mesh);

        if (availableMount) {
            enterMount(availableMount);
        }
    }

    function updateMobileVehicleButton() {
        if (!sceneState.cutsceneSystem?.active && consumeGamepadButton(GAMEPAD_BUTTONS.r3)) {
            sceneState.toggleFirstPerson?.();
        }

        if (!sceneState.cutsceneSystem?.active && consumeGamepadButton(GAMEPAD_BUTTONS.triangle)) {
            useVehicleAction();
        }

        if (!mobileVehicleButton) {
            return;
        }

        const availableMount = sceneState.playerController.active
            ? sceneState.npcSystem.findAvailableMount(sceneState.playerController.mesh)
            : null;
        const nearShed = sceneState.playerController.active
            && !sceneState.vehicleController.active
            && !sceneState.aircraftController.active
            && !sceneState.npcSystem.activeMount
            && Boolean(sceneState.fenceSystem?.isNearShed(sceneState.playerController.mesh));
        if (nearShed && !sceneState.cutsceneSystem?.active) {
            updateInteractionPrompt(sceneState.fenceSystem.promptText());
        }
        const canUseVehicle = sceneState.vehicleController.active
            || sceneState.aircraftController.active
            || sceneState.npcSystem.activeMount
            || nearShed
            || (
                sceneState.playerController.active
                && sceneState.vehicleController.canEnter(sceneState.playerController.mesh)
            )
            || (sceneState.playerController.active && sceneState.aircraftController.canEnter(sceneState.playerController.mesh))
            || Boolean(availableMount);

        const aircraftNearby = sceneState.playerController.active
            && sceneState.aircraftController.canEnter(sceneState.playerController.mesh);
        if (aircraftNearby && !aircraftWasNearby) {
            updateInteractionPrompt("Press E to fly the jet");
        }
        aircraftWasNearby = aircraftNearby;

        mobileVehicleButton.classList.toggle("is-visible", canUseVehicle);
        mobileVehicleButton.textContent = sceneState.aircraftController.active
            ? "Exit jet"
            : sceneState.vehicleController.active || sceneState.npcSystem.activeMount
            ? "Exit"
            : nearShed
                ? "Sell"
            : sceneState.aircraftController.canEnter(sceneState.playerController.mesh)
                ? "Fly jet"
            : availableMount
                ? "Ride"
                : "Enter";
    }

    function onKeyDown(event) {
        if (event.repeat) {
            return;
        }
        if (event.code === "KeyV") {
            sceneState.toggleFirstPerson?.();
            return;
        }
        if (event.code === "KeyP") {
            sceneState.cyclePlayerCharacter?.();
            return;
        }
        if (event.code !== "KeyE") {
            return;
        }

        useVehicleAction();
    }

    function onMobileVehicleAction(event) {
        event.stopPropagation();
        useVehicleAction();
        event.preventDefault();
    }

    function onGamepadConnected(event) {
        updateInteractionPrompt(`Controller connected: ${event.gamepad.id}`, { holdMs: 2200 });
    }

    function onGamepadDisconnected() {
        updateInteractionPrompt("Controller disconnected", { holdMs: 1600 });
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("gamepadconnected", onGamepadConnected);
    window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
    mobileVehicleButton?.addEventListener("pointerdown", onMobileVehicleAction);

    const observer = sceneState.scene.onBeforeRenderObservable.add(updateMobileVehicleButton);
    const wastedObserver = sceneState.scene.onBeforeRenderObservable.add(updateWastedOverlay);

    return () => {
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("gamepadconnected", onGamepadConnected);
        window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
        mobileVehicleButton?.removeEventListener("pointerdown", onMobileVehicleAction);
        sceneState.scene.onBeforeRenderObservable.remove(observer);
        sceneState.scene.onBeforeRenderObservable.remove(wastedObserver);
    };
}

function createMilitaryBase(scene) {
    const sceneStateMeshBaseline = new Set(scene.meshes);
    const blockers = [];
    const runway = makeMaterial(scene, "baseRunway", 0.19, 0.21, 0.2);
    const apron = makeMaterial(scene, "baseApron", 0.27, 0.28, 0.25);
    const concrete = makeMaterial(scene, "baseConcrete", 0.43, 0.45, 0.42);
    const olive = makeMaterial(scene, "baseHangarOlive", 0.25, 0.31, 0.27);
    const dark = makeMaterial(scene, "baseTrim", 0.1, 0.12, 0.12);
    const yellow = makeMaterial(scene, "baseRunwayMarking", 0.88, 0.77, 0.42);
    const light = makeMaterial(scene, "baseRunwayLight", 0.95, 0.82, 0.48);

    addBaseBox(scene, "militaryBasePaving", { width: 40, height: 0.08, depth: 58 }, [68, 0.015, -58], apron);
    addBaseBox(scene, "baseRunway", { width: 18, height: 0.1, depth: 52 }, [66, 0.08, -58], runway);
    addBaseBox(scene, "baseApron", { width: 20, height: 0.12, depth: 25 }, [78, 0.1, -57], concrete);
    addBaseBox(scene, "baseTaxiway", { width: 8, height: 0.08, depth: 15 }, [75, 0.08, -47], runway);

    for (let z = -79; z <= -39; z += 8) {
        addBaseBox(scene, "runwayCenterDash", { width: 0.34, height: 0.025, depth: 3.6 }, [66, 0.145, z], yellow);
    }
    for (const x of [58, 74]) {
        for (let z = -80; z <= -36; z += 6) {
            const lamp = BABYLON.MeshBuilder.CreateCylinder("runwayEdgeLamp", { diameter: 0.26, height: 0.32, tessellation: 8 }, scene);
            lamp.position.set(x, 0.26, z);
            lamp.material = light;
        }
    }
    addBaseBox(scene, "runwayThreshold", { width: 13, height: 0.025, depth: 0.55 }, [66, 0.15, -80], yellow);
    addBaseBox(scene, "runwayThresholdFar", { width: 13, height: 0.025, depth: 0.55 }, [66, 0.15, -36], yellow);

    // Hangar and tower sit east of the apron, leaving the runway and jet taxi path open.
    addBaseBox(scene, "hangarLeftWall", { width: 0.55, height: 5, depth: 14 }, [77, 2.5, -58], olive);
    addBaseBox(scene, "hangarRightWall", { width: 0.55, height: 5, depth: 14 }, [86, 2.5, -58], olive);
    addBaseBox(scene, "hangarRearWall", { width: 9, height: 5, depth: 0.55 }, [81.5, 2.5, -65], olive);
    addBaseBox(scene, "hangarRoof", { width: 10, height: 0.5, depth: 15 }, [81.5, 5.1, -58], dark);
    addBaseBox(scene, "hangarDoor", { width: 7.4, height: 4.1, depth: 0.12 }, [81.5, 2.05, -50.8], concrete);
    addBaseBox(scene, "hangarDoorStripe", { width: 7.4, height: 0.18, depth: 0.16 }, [81.5, 0.45, -50.68], yellow);
    blockers.push(createBaseCollider(scene, "hangarCollision", [81.5, 0, -58], { width: 9.5, height: 5, depth: 14 }));

    addBaseBox(scene, "controlTowerBase", { width: 4.2, height: 6.2, depth: 4.2 }, [84, 3.1, -75], concrete);
    addBaseBox(scene, "controlTowerGlass", { width: 4.8, height: 1.8, depth: 4.8 }, [84, 6.8, -75], dark);
    addBaseBox(scene, "controlTowerRoof", { width: 5.4, height: 0.35, depth: 5.4 }, [84, 7.9, -75], olive);
    addBaseBox(scene, "towerAntenna", { width: 0.12, height: 3.6, depth: 0.12 }, [84, 9.9, -75], dark);
    blockers.push(createBaseCollider(scene, "towerCollision", [84, 0, -75], { width: 4.5, height: 8.2, depth: 4.5 }));

    // Low perimeter barriers leave a marked opening aligned with the runway.
    for (const x of [51, 87]) {
        addBaseBox(scene, "basePerimeterFence", { width: 0.35, height: 2.2, depth: 54 }, [x, 1.1, -58], dark);
        blockers.push(createBaseCollider(scene, "baseFenceCollision", [x, 0, -58], { width: 0.5, height: 2.2, depth: 54 }));
    }
    for (const z of [-85, -31]) {
        const spans = z === -31 ? [[51, 59], [75, 87]] : [[51, 87]];
        for (const [start, end] of spans) {
            const width = end - start;
            const center = (start + end) / 2;
            addBaseBox(scene, "basePerimeterFence", { width, height: 2.2, depth: 0.35 }, [center, 1.1, z], dark);
            blockers.push(createBaseCollider(scene, "baseFenceCollision", [center, 0, z], { width, height: 2.2, depth: 0.5 }));
        }
    }
    addBaseBox(scene, "baseGatePostLeft", { width: 0.8, height: 3, depth: 0.8 }, [60, 1.5, -31], concrete);
    addBaseBox(scene, "baseGatePostRight", { width: 0.8, height: 3, depth: 0.8 }, [74, 1.5, -31], concrete);
    addBaseBox(scene, "baseGateArm", { width: 11, height: 0.18, depth: 0.22 }, [67, 2.65, -31], yellow).rotation.z = BABYLON.Tools.ToRadians(-8);

    addBaseBox(scene, "baseFuelStore", { width: 5, height: 2.2, depth: 3 }, [77, 1.1, -72], olive);
    blockers.push(createBaseCollider(scene, "fuelStoreCollision", [77, 0, -72], { width: 5, height: 2.2, depth: 3 }));
    addBaseBox(scene, "baseFuelStripe", { width: 5.1, height: 0.18, depth: 0.16 }, [77, 1.2, -70.42], yellow);

    const colliderSet = new Set(blockers);
    const visualMeshes = scene.meshes.filter((mesh) => !sceneStateMeshBaseline.has(mesh) && !colliderSet.has(mesh));
    mergeWorldMeshesByMaterial(visualMeshes, "militaryBase");

    return blockers;
}

function addBaseBox(scene, name, size, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function createBaseCollider(scene, name, position, size) {
    const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
    mesh.position.set(position[0], position[1], position[2]);
    mesh.visibility = 0;
    mesh.isPickable = false;
    mesh.size = size;
    return mesh;
}

function isMilitaryBaseArea(x, z) {
    return x > 49 && x < 89 && z > -88 && z < -27;
}

function isMammothArea(x, z) {
    return Math.hypot(x - MAMMOTH_POSITION.x, z - MAMMOTH_POSITION.z) < 10;
}

function isStartingClearing(x, z) {
    return x > -28 && x < 27 && z > -26 && z < 32;
}

function createRiverCorridor(scene) {
    const riverMaterial = makeMaterial(scene, "muckySantaAnaRiver", 0.36, 0.43, 0.41);
    riverMaterial.specularColor = new BABYLON.Color3(0.42, 0.46, 0.44);
    const sandMaterial = makeMaterial(scene, "riverSandbar", 0.68, 0.62, 0.47);
    const gravelMaterial = makeMaterial(scene, "dryWashGravel", 0.42, 0.39, 0.34);
    const wetSandMaterial = makeMaterial(scene, "wetRiverSand", 0.52, 0.48, 0.38);
    const trailMaterial = makeMaterial(scene, "singleTrackTrail", 0.5, 0.43, 0.31);
    const roadMaterial = makeMaterial(scene, "overworldAccessRoad", 0.1, 0.105, 0.1);
    const pieces = [];

    for (let i = 0; i < 21; i += 1) {
        const t = i / 20;
        const x = -86 + t * 172;
        const z = riverZ(x);
        const angle = riverAngle(x);
        const width = 17 + Math.sin(t * Math.PI * 4) * 2.6;

        pieces.push(addFlatBox(scene, "riverWater", { width: 12, depth: width }, [x, 0.04, z], angle, riverMaterial));
        pieces.push(addFlatBox(scene, "riverSandbarNorth", { width: 12, depth: 7.4 }, [x + 1.8, 0.058, z - width * 0.62], angle + 0.06, sandMaterial));
        pieces.push(addFlatBox(scene, "riverSandbarSouth", { width: 12, depth: 6.6 }, [x - 1.2, 0.055, z + width * 0.64], angle - 0.04, gravelMaterial));

        // Exposed mid-channel sand and gravel bars split the water into shallow braids.
        if (i % 2 === 0) {
            const midOffset = Math.sin(i * 1.7) * 3.4;
            pieces.push(addFlatBox(
                scene,
                "riverMidSandbar",
                { width: 8.4, depth: 3.0 + Math.abs(Math.sin(i * 2.1)) * 2.4 },
                [x - 1.4, 0.064, z + midOffset],
                angle + 0.24,
                i % 4 === 0 ? sandMaterial : wetSandMaterial,
            ));
        }
        if (i % 3 === 0) {
            pieces.push(addFlatBox(
                scene,
                "riverMidGravelBar",
                { width: 5.2, depth: 2.2 },
                [x + 2.5, 0.061, z - Math.sin(i * 1.7) * 2.6],
                angle - 0.22,
                gravelMaterial,
            ));
        }
    }

    for (const trail of [
        { name: "forestTrailStart", offset: -10, width: 7.5 },
        { name: "forestTrailSouth", offset: 10, width: 7 },
    ]) {
        for (let i = 0; i < 16; i += 1) {
            const t = i / 15;
            const x = -82 + t * 164;
            const z = riverZ(x) + trail.offset + Math.sin(t * 10) * 4;
            pieces.push(addFlatBox(scene, trail.name, { width: 11, depth: trail.width }, [x, 0.07, z], riverAngle(x) + Math.sin(t * 5) * 0.16, trailMaterial));
        }
    }

    pieces.push(addFlatBox(scene, "mazeExitTrail", { width: 92, depth: 7 }, [25, 0.09, 8], BABYLON.Tools.ToRadians(-12), trailMaterial));
    pieces.push(addFlatBox(scene, "overworldRoad", { width: 48, depth: 9 }, [70, 0.08, 20], BABYLON.Tools.ToRadians(18), roadMaterial));
    pieces.push(addFlatBox(scene, "cityThresholdRoad", { width: 36, depth: 7 }, [82, 0.085, 32], BABYLON.Tools.ToRadians(44), roadMaterial));

    return mergeWorldMeshesByMaterial(pieces, "riverCorridor");
}

function createRiparianVegetation(scene, terrain) {
    const riparian = getRiparianMaterials(scene);
    const trunkMaterial = riparian.cottonwoodBark;
    const sycamoreTrunkMaterial = riparian.sycamoreBark;
    const leafMaterial = riparian.cottonwoodLeaves;
    const darkLeafMaterial = riparian.willowLeaves;
    const sycamoreLeafMaterial = riparian.sycamoreLeaves;
    const scrubMaterial = riparian.sageScrub;
    const reedMaterial = riparian.riverReeds;
    const blockers = [];

    const treeWallSpecs = [
        { name: "spawnNorthWall", start: [-18, -8], end: [34, -22], count: 5 },
        { name: "spawnSouthWall", start: [-20, 18], end: [18, 30], count: 4 },
        { name: "westWall", start: [-30, -26], end: [-34, 30], count: 4 },
        { name: "centerDivider", start: [-3, -6], end: [12, 17], count: 1 },
        { name: "mudApproachWall", start: [20, 1], end: [43, -15], count: 3 },
        { name: "exitNorthWall", start: [35, -24], end: [61, -11], count: 4 },
        { name: "exitSouthWall", start: [34, 25], end: [61, 13], count: 4 },
    ];

    for (const wall of treeWallSpecs) {
        createBrushWall(scene, wall, blockers, darkLeafMaterial, scrubMaterial);
    }

    for (let i = 0; i < 26; i += 1) {
        const x = seededRange(i, -84, 84);
        const side = i % 2 === 0 ? -1 : 1;
        const z = riverZ(x) + side * seededRange(i + 100, 12, 34);

        if (
            Math.hypot(x, z) < 14
            || (x > -26 && x < 62 && z > -28 && z < 32)
            || isMilitaryBaseArea(x, z)
            || isMafiaCampArea(x, z)
            || isMammothArea(x, z)
            || isTweakerShedArea(x, z)
            || Math.hypot(x - 72, z - 23) < 7
        ) {
            continue;
        }

        const isSycamore = i % 3 === 0;
        blockers.push(createTree(scene, {
            name: `riparianTree${i}`,
            x,
            z,
            y: terrain?.getHeightAt(x, z) ?? 0,
            height: seededRange(i + 200, 4.2, 7.8),
            canopy: seededRange(i + 300, 2.2, 3.8),
            species: isSycamore ? "sycamore" : "cottonwood",
            trunkMaterial: isSycamore ? sycamoreTrunkMaterial : trunkMaterial,
            leafMaterial: isSycamore ? sycamoreLeafMaterial : leafMaterial,
        }));
    }

    for (const [index, spot] of [
        { x: -78, offset: 34, height: 15.4, canopy: 6.2 },
        { x: -62, offset: -34, height: 14.2, canopy: 5.6 },
        { x: -36, offset: 31, height: 16.6, canopy: 6.9 },
        { x: -44, offset: -36, height: 14.8, canopy: 5.8 },
        { x: 32, offset: 41, height: 15.8, canopy: 6.4 },
        { x: 48, offset: -42, height: 14.5, canopy: 5.7 },
        { x: 64, offset: 31, height: 15.2, canopy: 6.1 },
    ].entries()) {
        const z = riverZ(spot.x) + spot.offset;
        if (isMilitaryBaseArea(spot.x, z) || isMafiaCampArea(spot.x, z) || isMammothArea(spot.x, z) || isTweakerShedArea(spot.x, z)) {
            continue;
        }
        blockers.push(createTree(scene, {
            name: `westernSycamore${index}`,
            x: spot.x,
            z,
            y: terrain?.getHeightAt(spot.x, z) ?? 0,
            height: spot.height,
            canopy: spot.canopy,
            trunkScale: 1.55,
            species: "sycamore",
            trunkMaterial: sycamoreTrunkMaterial,
            leafMaterial: sycamoreLeafMaterial,
        }));
    }

    const shrubRoots = [];
    for (let i = 0; i < 24; i += 1) {
        const x = seededRange(i + 400, -88, 88);
        const z = riverZ(x) + seededRange(i + 500, -42, 42);
        if (
            Math.hypot(x, z) < 12
            || isStartingClearing(x, z)
            || isMilitaryBaseArea(x, z)
            || isMafiaCampArea(x, z)
            || isMammothArea(x, z)
            || isTweakerShedArea(x, z)
            || Math.hypot(x - 72, z - 23) < 6
        ) continue;
        const nearWater = Math.abs(z - riverZ(x)) < 16;
        const shrub = createShrub(scene, {
            name: nearWater ? `riverReed${i}` : `sageScrub${i}`,
            x,
            z,
            y: terrain?.getHeightAt(x, z) ?? 0,
            scale: seededRange(i + 600, nearWater ? 0.45 : 0.75, nearWater ? 0.9 : 1.45),
            material: nearWater ? reedMaterial : scrubMaterial,
        });
        freezeStaticNode(shrub);
        shrubRoots.push(shrub);
    }

    const vegetationVisuals = [];
    for (const root of blockers) {
        vegetationVisuals.push(...root.getChildMeshes());
    }
    for (const shrub of shrubRoots) {
        vegetationVisuals.push(...shrub.getChildMeshes());
    }
    mergeWorldMeshesByMaterial(vegetationVisuals, "riparian");
    for (const root of blockers) {
        root.computeWorldMatrix(true);
        root.freezeWorldMatrix?.();
    }

    return blockers;
}

function createJurupaMammoth(scene, terrain) {
    const root = new BABYLON.TransformNode("jurupaMammoth", scene);

    const rustTexture = createRustMetalTexture(scene, "mammothRustTexture");
    const rust = makeRustMaterial(scene, "mammothRustSteel", rustTexture, 1, 1, 1, 0.12);
    const rustDark = makeRustMaterial(scene, "mammothDarkRust", rustTexture, 0.76, 0.65, 0.56, 0.08);
    const trim = makeMaterial(scene, "mammothDarkTrim", 0.075, 0.045, 0.028, 0.06);
    trim.freeze();
    const rustLight = rust;
    const seam = trim;
    const vent = trim;

    const addPart = (name, size, position, material, rotation = null) => {
        const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
        mesh.parent = root;
        mesh.position.set(position[0], position[1], position[2]);
        mesh.material = material;
        if (rotation) {
            mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
        }
        mesh.isPickable = false;
        return mesh;
    };

    const addEllipsoid = (name, scaling, position, material, segments = 10) => {
        const mesh = BABYLON.MeshBuilder.CreateSphere(name, { diameter: 2, segments }, scene);
        mesh.parent = root;
        mesh.position.set(position[0], position[1], position[2]);
        mesh.scaling.set(scaling[0], scaling[1], scaling[2]);
        mesh.material = material;
        mesh.isPickable = false;
        return mesh;
    };

    const addSegment = (name, from, to, height, width, material) => {
        const start = new BABYLON.Vector3(from[0], from[1], from[2]);
        const end = new BABYLON.Vector3(to[0], to[1], to[2]);
        const direction = end.subtract(start);
        const length = direction.length();
        const mesh = BABYLON.MeshBuilder.CreateBox(name, { width, height, depth: length * 1.08 }, scene);
        mesh.parent = root;
        mesh.position.copyFrom(start.add(end).scale(0.5));
        const unit = direction.normalize();
        const forward = BABYLON.Axis.Z;
        const dot = clamp(BABYLON.Vector3.Dot(forward, unit), -1, 1);
        if (dot > 0.9999) {
            mesh.rotationQuaternion = BABYLON.Quaternion.Identity();
        } else if (dot < -0.9999) {
            mesh.rotationQuaternion = BABYLON.Quaternion.RotationAxis(BABYLON.Axis.X, Math.PI);
        } else {
            const axis = BABYLON.Vector3.Cross(forward, unit).normalize();
            mesh.rotationQuaternion = BABYLON.Quaternion.RotationAxis(axis, Math.acos(dot));
        }
        mesh.material = material;
        mesh.isPickable = false;
        return mesh;
    };

    // Heavy body, shoulder hump and rump.
    addEllipsoid("mammothBody", [1.45, 1.4, 2.55], [0, 3.2, -0.1], rust, 12);
    addEllipsoid("mammothBelly", [1.28, 0.78, 2.0], [0, 2.35, -0.15], rustDark, 10);
    addEllipsoid("mammothShoulder", [1.32, 1.28, 1.35], [0, 4.05, 1.0], rust, 10);
    addEllipsoid("mammothRump", [1.3, 1.33, 1.35], [0, 3.08, -1.95], rust, 10);
    addEllipsoid("mammothChest", [1.22, 1.3, 1.1], [0, 3.35, 1.85], rust, 10);

    // Subtle sheet-metal seam bands hugging the widest part of the torso.
    for (const side of [-1, 1]) {
        addPart("mammothSeamMid", { width: 0.045, height: 0.08, depth: 2.4 }, [side * 1.43, 3.15, -0.15], seam);
        addPart("mammothSeamFront", { width: 0.045, height: 1.45, depth: 0.07 }, [side * 1.14, 3.3, 1.62], seam);
        addPart("mammothSeamRear", { width: 0.045, height: 1.35, depth: 0.07 }, [side * 1.14, 3.2, -1.75], seam);
    }

    // Dark rectangular panel cutouts on the upper back.
    addPart("mammothBackVentA", { width: 0.44, height: 0.07, depth: 0.32 }, [-0.45, 5.14, 0.62], vent, [BABYLON.Tools.ToRadians(-12), 0, 0]);
    addPart("mammothBackVentB", { width: 0.36, height: 0.07, depth: 0.28 }, [0.48, 4.98, 1.0], vent, [BABYLON.Tools.ToRadians(-10), 0, 0]);
    addPart("mammothBackVentC", { width: 0.32, height: 0.07, depth: 0.24 }, [0.2, 4.56, -1.55], vent, [BABYLON.Tools.ToRadians(10), 0, 0]);

    // Four pillar legs with plates and feet.
    for (const [side, z, label] of [[-1, 1.55, "FrontL"], [1, 1.55, "FrontR"], [-1, -1.65, "RearL"], [1, -1.65, "RearR"]]) {
        const x = side * 0.98;
        addPart(`mammothLeg${label}Upper`, { width: 1.02, height: 1.4, depth: 1.08 }, [x, 1.42, z], rust);
        addPart(`mammothLeg${label}Lower`, { width: 0.9, height: 1.35, depth: 0.96 }, [x, 0.72, z], rustDark);
        addPart(`mammothLeg${label}Foot`, { width: 1.12, height: 0.32, depth: 1.28 }, [x, 0.16, z + 0.06], rustLight);
        addPart(`mammothLeg${label}Seam`, { width: 0.96, height: 0.08, depth: 1.02 }, [x, 0.78, z], seam);
        addPart(`mammothLeg${label}Plate`, { width: 0.08, height: 0.8, depth: 0.7 }, [x + side * 0.5, 1.45, z], rustLight);
    }

    // Head, forehead dome and big plate ears.
    addEllipsoid("mammothHead", [1.12, 1.15, 1.18], [0, 3.88, 3.18], rust, 10);
    addEllipsoid("mammothForehead", [0.76, 0.96, 0.72], [0, 4.92, 2.95], rust, 10);
    addPart("mammothJaw", { width: 1.5, height: 0.95, depth: 1.25 }, [0, 3.18, 3.35], rustDark);
    addPart("mammothHeadPlate", { width: 1.45, height: 0.12, depth: 1.05 }, [0, 5.78, 2.85], rust);
    addPart("mammothTeeth", { width: 0.95, height: 0.22, depth: 0.5 }, [0, 2.83, 3.75], seam);
    for (const side of [-1, 1]) {
        addPart("mammothEar", { width: 0.24, height: 1.78, depth: 1.38 }, [side * 1.34, 4.08, 2.72], rust, [0, side * 0.22, side * -0.16]);
        addPart("mammothEarEdge", { width: 0.08, height: 1.5, depth: 0.16 }, [side * 1.48, 4.05, 2.02], seam, [0, side * 0.22, side * -0.16]);
        addPart("mammothEarInner", { width: 0.06, height: 1.25, depth: 0.95 }, [side * 1.49, 4.05, 2.8], rustDark, [0, side * 0.22, side * -0.16]);
    }

    // Raised trunk in a segmented curve.
    const trunkPoints = [
        [0, 3.35, 3.85],
        [0, 3.28, 4.5],
        [0, 3.45, 5.02],
        [0, 3.95, 5.3],
        [0, 4.65, 5.38],
        [0, 5.35, 5.2],
        [0, 5.88, 4.98],
        [0, 6.25, 5.08],
        [0, 6.48, 5.32],
    ];
    const trunkThickness = [0.95, 0.88, 0.78, 0.68, 0.58, 0.48, 0.4, 0.32];
    for (let i = 0; i < trunkPoints.length - 1; i += 1) {
        const thick = trunkThickness[i];
        addSegment(`mammothTrunk${i}`, trunkPoints[i], trunkPoints[i + 1], thick, thick, i % 2 === 0 ? rust : rustDark);
    }
    addPart("mammothTrunkTip", { width: 0.36, height: 0.34, depth: 0.42 }, [0, 6.55, 5.4], rustLight);

    // Long sweeping tusks curving up and inward.
    for (const side of [-1, 1]) {
        const s = side;
        const points = [
            [s * 0.72, 3.3, 3.55],
            [s * 1.0, 3.15, 4.35],
            [s * 1.12, 3.12, 5.08],
            [s * 1.0, 3.28, 5.72],
            [s * 0.76, 3.68, 6.18],
            [s * 0.46, 4.18, 6.42],
        ];
        const thickness = [0.5, 0.44, 0.37, 0.29, 0.2];
        for (let i = 0; i < points.length - 1; i += 1) {
            addSegment(`mammothTusk${side}_${i}`, points[i], points[i + 1], thickness[i], thickness[i], rustLight);
        }
    }

    // Tail with a dark tuft.
    addSegment("mammothTail0", [0, 3.35, -2.92], [0, 2.85, -3.42], 0.28, 0.26, rustDark);
    addSegment("mammothTail1", [0, 2.85, -3.42], [0, 2.12, -3.62], 0.21, 0.2, rustDark);
    addSegment("mammothTail2", [0, 2.12, -3.62], [0, 1.55, -3.6], 0.15, 0.14, seam);
    addPart("mammothTailTuft", { width: 0.22, height: 0.42, depth: 0.24 }, [0, 1.33, -3.58], rustDark);

    // Merge all the polyhedron parts into one mesh per material group (3 total).
    root.position.set(0, 0, 0);
    root.rotation.y = 0;
    root.computeWorldMatrix(true);
    const groups = new Map();
    for (const child of root.getChildMeshes()) {
        child.computeWorldMatrix(true);
        const material = child.material;
        if (!groups.has(material)) {
            groups.set(material, []);
        }
        groups.get(material).push(child);
    }
    for (const [material, meshes] of groups) {
        const merged = BABYLON.Mesh.MergeMeshes(meshes, true, true);
        if (!merged) {
            continue;
        }
        merged.name = `jurupaMammoth_${material?.name ?? "part"}`;
        merged.parent = root;
        merged.material = material;
        merged.isPickable = false;
    }

    root.position.set(
        MAMMOTH_POSITION.x,
        terrain?.getHeightAt(MAMMOTH_POSITION.x, MAMMOTH_POSITION.z) ?? 0,
        MAMMOTH_POSITION.z,
    );
    root.rotation.y = 2.42;
    root.size = {
        width: 3.2,
        depth: 5.8,
        height: 5.0,
    };
    freezeStaticNode(root);
    return { root, blockers: [root] };
}

function createRustMetalTexture(scene, name) {
    const size = 256;
    const texture = new BABYLON.DynamicTexture(name, { width: size, height: size }, scene, true);
    const context = texture.getContext();
    const gradient = context.createLinearGradient(0, 0, size, size);
    gradient.addColorStop(0, "#9a522c");
    gradient.addColorStop(0.45, "#7e3f21");
    gradient.addColorStop(1, "#a35a32");
    context.fillStyle = gradient;
    context.fillRect(0, 0, size, size);

    let seed = 1337;
    const random = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
    };

    for (let i = 0; i < 180; i += 1) {
        const x = random() * size;
        const y = random() * size;
        const radius = 4 + random() * 22;
        const tone = random();
        context.fillStyle = tone < 0.35
            ? "rgba(82, 38, 18, 0.28)"
            : tone < 0.7
                ? "rgba(196, 112, 58, 0.24)"
                : "rgba(120, 58, 26, 0.22)";
        context.beginPath();
        context.ellipse(x, y, radius, radius * (0.4 + random() * 0.7), random() * Math.PI, 0, Math.PI * 2);
        context.fill();
    }

    context.strokeStyle = "rgba(48, 22, 10, 0.42)";
    context.lineWidth = 2;
    for (let i = 0; i < 8; i += 1) {
        const x = 16 + i * 32 + random() * 8;
        context.beginPath();
        context.moveTo(x, 0);
        context.lineTo(x + (random() - 0.5) * 8, size);
        context.stroke();
    }
    for (let i = 0; i < 8; i += 1) {
        const y = 20 + i * 31 + random() * 8;
        context.beginPath();
        context.moveTo(0, y);
        context.lineTo(size, y + (random() - 0.5) * 6);
        context.stroke();
    }
    context.fillStyle = "rgba(44, 20, 10, 0.55)";
    for (let i = 0; i < 70; i += 1) {
        context.beginPath();
        context.arc(random() * size, random() * size, 1.2 + random() * 1.2, 0, Math.PI * 2);
        context.fill();
    }
    texture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    texture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    texture.update();
    return texture;
}

function makeRustMaterial(scene, name, texture, r, g, b, specular) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseTexture = texture;
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(specular, specular, specular);
    material.freeze();
    return material;
}

function createTraversalCourse(scene) {
    const platformMaterial = makeMaterial(scene, "traversalPackedDirt", 0.43, 0.34, 0.2);
    const rampMaterial = makeMaterial(scene, "traversalRampDirt", 0.5, 0.41, 0.25);
    const chasmMaterial = makeMaterial(scene, "traversalChasm", 0.035, 0.032, 0.03);
    const edgeMaterial = makeMaterial(scene, "traversalEdge", 0.72, 0.62, 0.38);
    const platforms = [
        { minX: -44, maxX: -34, minZ: -10, maxZ: -3, height: 0.9 },
        { minX: -33, maxX: -22, minZ: -11, maxZ: -2, height: 2.15 },
        { minX: -30, maxX: -24, minZ: 2, maxZ: 11, height: 3.2 },
    ];
    const ramps = [
        { minX: -52, maxX: -44, minZ: -10, maxZ: -3, fromHeight: 0, toHeight: 0.9 },
        { minX: -38, maxX: -33, minZ: -11, maxZ: -2, fromHeight: 0.9, toHeight: 2.15 },
        { minX: -27, maxX: -24, minZ: -2, maxZ: 2, fromHeight: 2.15, toHeight: 3.2, axis: "z" },
    ];
    const hazards = [
        { minX: -34, maxX: -20, minZ: -1.8, maxZ: 1.9 },
        { minX: -23.8, maxX: -19, minZ: 1.9, maxZ: 12 },
    ];
    const respawnPoint = new BABYLON.Vector3(-49, 1, -6.5);

    for (const platform of platforms) {
        addRaisedBox(scene, "traversalPlatform", platform, platformMaterial);
    }

    for (const ramp of ramps) {
        addRamp(scene, ramp, rampMaterial);
    }

    for (const hazard of hazards) {
        addHazard(scene, hazard, chasmMaterial, edgeMaterial);
    }

    return {
        getHeightAt(position) {
            for (const ramp of ramps) {
                if (!pointInRect(position, ramp)) {
                    continue;
                }

                const progress = ramp.axis === "z"
                    ? (position.z - ramp.minZ) / (ramp.maxZ - ramp.minZ)
                    : (position.x - ramp.minX) / (ramp.maxX - ramp.minX);
                return ramp.fromHeight + (ramp.toHeight - ramp.fromHeight) * clamp(progress, 0, 1);
            }

            for (const platform of platforms) {
                if (pointInRect(position, platform)) {
                    return platform.height;
                }
            }

            return 0;
        },
        getRespawnPointIfHazard(position) {
            for (const hazard of hazards) {
                if (pointInRect(position, hazard)) {
                    return respawnPoint.clone();
                }
            }

            return null;
        },
    };
}

function addRaisedBox(scene, name, spec, material) {
    const height = spec.height;
    const box = BABYLON.MeshBuilder.CreateBox(name, {
        width: spec.maxX - spec.minX,
        height,
        depth: spec.maxZ - spec.minZ,
    }, scene);
    box.position.set((spec.minX + spec.maxX) / 2, height / 2, (spec.minZ + spec.maxZ) / 2);
    box.material = material;
    return box;
}

function addRamp(scene, spec, material) {
    const box = BABYLON.MeshBuilder.CreateBox("traversalRamp", {
        width: spec.maxX - spec.minX,
        height: 0.18,
        depth: spec.maxZ - spec.minZ,
    }, scene);
    box.position.set(
        (spec.minX + spec.maxX) / 2,
        (spec.fromHeight + spec.toHeight) / 2,
        (spec.minZ + spec.maxZ) / 2,
    );
    box.rotation.z = spec.axis === "z" ? 0 : -Math.atan2(spec.toHeight - spec.fromHeight, spec.maxX - spec.minX);
    box.rotation.x = spec.axis === "z" ? Math.atan2(spec.toHeight - spec.fromHeight, spec.maxZ - spec.minZ) : 0;
    box.material = material;
    return box;
}

function addHazard(scene, spec, chasmMaterial, edgeMaterial) {
    addFlatBox(scene, "traversalChasm", {
        width: spec.maxX - spec.minX,
        depth: spec.maxZ - spec.minZ,
    }, [(spec.minX + spec.maxX) / 2, 0.03, (spec.minZ + spec.maxZ) / 2], 0, chasmMaterial);

    addFlatBox(scene, "traversalChasmEdge", { width: spec.maxX - spec.minX, depth: 0.28 }, [(spec.minX + spec.maxX) / 2, 0.08, spec.minZ], 0, edgeMaterial);
    addFlatBox(scene, "traversalChasmEdge", { width: spec.maxX - spec.minX, depth: 0.28 }, [(spec.minX + spec.maxX) / 2, 0.08, spec.maxZ], 0, edgeMaterial);
}

function pointInRect(position, rect) {
    return position.x >= rect.minX
        && position.x <= rect.maxX
        && position.z >= rect.minZ
        && position.z <= rect.maxZ;
}

function createBrushWall(scene, wall, blockers, leafMaterial, scrubMaterial) {
    for (let i = 0; i < wall.count; i += 1) {
        const t = wall.count === 1 ? 0 : i / (wall.count - 1);
        const jitterX = seededRange(i + wall.name.length * 10, -1.4, 1.4);
        const jitterZ = seededRange(i + wall.name.length * 20, -1.4, 1.4);
        const x = wall.start[0] + (wall.end[0] - wall.start[0]) * t + jitterX;
        const z = wall.start[1] + (wall.end[1] - wall.start[1]) * t + jitterZ;

        blockers.push(createBrushClump(scene, {
            name: `${wall.name}Tree${i}`,
            x,
            z,
            width: seededRange(i + wall.name.length * 30, 2.8, 3.8),
            leafMaterial,
            scrubMaterial,
        }));
    }
}

function createBrushClump(scene, spec) {
    const root = new BABYLON.TransformNode(spec.name, scene);
    root.position.set(spec.x, 0, spec.z);
    const riparian = getRiparianMaterials(scene);
    const leafMaterial = spec.leafMaterial ?? riparian.willowLeaves;
    const scrubMaterial = spec.scrubMaterial ?? riparian.sageScrub;
    const seed = hashStringSeed(spec.name);
    const width = spec.width;

    for (let i = 0; i < 2; i += 1) {
        const trunkHeight = i === 0 ? 2.35 : 3.15;
        const trunkBottom = width * (i === 0 ? 0.12 : 0.095);
        const trunk = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}BrushTrunk${i}`, {
            diameterTop: trunkBottom * 0.42,
            diameterBottom: trunkBottom,
            height: trunkHeight,
            tessellation: 9,
        }, scene);
        trunk.parent = root;
        trunk.position.set(
            Math.cos(i * 1.7) * width * 0.1,
            trunkHeight / 2,
            Math.sin(i * 1.7) * width * 0.1,
        );
        trunk.rotation.z = seededRange(seed + i * 31, -0.09, 0.09);
        trunk.rotation.x = seededRange(seed + i * 47, -0.07, 0.07);
        trunk.material = riparian.cottonwoodBark;
        trunk.isPickable = false;
    }

    for (let i = 0; i < 2; i += 1) {
        const center = {
            x: Math.cos(i * 1.7) * width * 0.18,
            y: 2.02 + (i % 3) * 0.95,
            z: Math.sin(i * 1.7) * width * 0.18,
        };
        const clusterWidth = width * (i === 0 ? 1.0 : 0.76);
        const clusterHeight = width * (i === 0 ? 0.94 : 0.7);
        addCrossedFoliageCluster(
            scene,
            root,
            `${spec.name}Brush${i}`,
            center,
            clusterWidth,
            clusterHeight,
            i === 0 ? 3 : 2,
            i === 0 ? leafMaterial : scrubMaterial,
            seed + i * 73,
        );
    }

    const trunkHitbox = Math.max(0.55, Math.min(0.95, spec.width * 0.26));
    root.size = {
        width: trunkHitbox,
        depth: trunkHitbox,
        height: 4.2,
    };
    freezeStaticNode(root);
    return root;
}


function freezeStaticNode(root) {
    root.computeWorldMatrix(true);
    root.freezeWorldMatrix?.();
    for (const child of root.getChildMeshes?.() ?? []) {
        child.computeWorldMatrix(true);
        child.freezeWorldMatrix?.();
    }
}

function createTree(scene, spec) {
    const root = new BABYLON.TransformNode(spec.name, scene);
    root.position.set(spec.x, spec.y ?? 0, spec.z);
    const species = spec.species === "sycamore" ? "sycamore" : "cottonwood";
    const isSycamore = species === "sycamore";
    const riparian = getRiparianMaterials(scene);
    const trunkMaterial = spec.trunkMaterial ?? (isSycamore ? riparian.sycamoreBark : riparian.cottonwoodBark);
    const leafMaterial = spec.leafMaterial ?? (isSycamore ? riparian.sycamoreLeaves : riparian.cottonwoodLeaves);
    const seed = hashStringSeed(spec.name);
    const baseTrunkBottom = clamp(spec.height * 0.105, 0.55, 0.95);
    const trunkBottom = Math.min(1.75, baseTrunkBottom * (spec.trunkScale ?? 1));
    const trunkTop = trunkBottom * (isSycamore ? 0.52 : 0.58);

    const trunk = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}Trunk`, {
        diameterTop: trunkTop,
        diameterBottom: trunkBottom,
        height: spec.height,
        tessellation: 12,
    }, scene);
    trunk.parent = root;
    trunk.position.y = spec.height / 2;
    trunk.material = trunkMaterial;
    trunk.isPickable = false;

    const branchCount = isSycamore || seed % 2 === 0 ? 3 : 2;
    for (let i = 0; i < branchCount; i += 1) {
        const angle = (i / branchCount) * Math.PI * 2 + seededRange(seed + 41 + i * 13, -0.45, 0.45);
        const startHeight = spec.height * seededRange(seed + 71 + i * 11, 0.56, 0.76);
        const spread = seededRange(seed + 97 + i * 17, 0.4, 0.68) * (isSycamore ? 1.14 : 1);
        const dirX = Math.cos(angle) * spread;
        const dirZ = Math.sin(angle) * spread;
        const dirLength = Math.hypot(dirX, 1, dirZ);
        const dx = dirX / dirLength;
        const dy = 1 / dirLength;
        const dz = dirZ / dirLength;
        const branchLength = spec.height * seededRange(seed + 127 + i * 19, 0.24, 0.36);
        const branchBottom = trunkBottom * seededRange(seed + 151 + i * 23, 0.3, 0.4);
        const startX = Math.cos(angle) * trunkBottom * 0.12;
        const startZ = Math.sin(angle) * trunkBottom * 0.12;
        const branch = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}Branch${i}`, {
            diameterTop: branchBottom * 0.34,
            diameterBottom: branchBottom,
            height: branchLength,
            tessellation: 8,
        }, scene);
        branch.parent = root;
        branch.position.set(
            startX + dx * branchLength * 0.5,
            startHeight + dy * branchLength * 0.5,
            startZ + dz * branchLength * 0.5,
        );
        const up = new BABYLON.Vector3(0, 1, 0);
        const axis = BABYLON.Vector3.Cross(up, new BABYLON.Vector3(dx, dy, dz));
        const rotationAngle = Math.acos(clamp(dy, -1, 1));
        if (axis.lengthSquared() > 1e-7) {
            branch.rotationQuaternion = BABYLON.Quaternion.RotationAxis(axis.normalize(), rotationAngle);
        } else {
            branch.rotationQuaternion = BABYLON.Quaternion.Identity();
        }
        branch.material = trunkMaterial;
        branch.isPickable = false;
    }

    const canopy = spec.canopy;
    const clusters = isSycamore ? [
        { x: 0.03, y: 0.02, z: -0.02, scale: 1.08, planes: 3 },
        { x: -0.45, y: -0.05, z: 0.18, scale: 0.96, planes: 3 },
        { x: 0.42, y: 0.01, z: 0.14, scale: 0.98, planes: 2 },
        { x: 0.12, y: 0.08, z: -0.4, scale: 0.9, planes: 3 },
        { x: -0.2, y: -0.18, z: -0.32, scale: 0.86, planes: 2 },
        { x: 0.04, y: -0.15, z: 0.4, scale: 0.88, planes: 2 },
    ] : [
        { x: 0.02, y: 0.26, z: 0.02, scale: 1.06, planes: 3 },
        { x: -0.35, y: 0.05, z: 0.15, scale: 0.92, planes: 2 },
        { x: 0.34, y: 0.08, z: -0.1, scale: 0.94, planes: 3 },
        { x: 0.04, y: -0.02, z: 0.35, scale: 0.86, planes: 2 },
        { x: -0.08, y: 0.0, z: -0.33, scale: 0.88, planes: 3 },
    ];
    const baseY = spec.height * (isSycamore ? 0.83 : 0.88);

    for (let i = 0; i < clusters.length; i += 1) {
        const cluster = clusters[i];
        const center = {
            x: cluster.x * canopy + seededRange(seed + i * 37, -0.05, 0.05) * canopy,
            y: baseY + cluster.y * canopy + seededRange(seed + i * 53, -0.04, 0.04) * canopy,
            z: cluster.z * canopy + seededRange(seed + i * 61, -0.05, 0.05) * canopy,
        };
        const widthScale = isSycamore ? 1.18 : 1.12;
        const heightScale = isSycamore ? 0.94 : 1.02;
        addCrossedFoliageCluster(
            scene,
            root,
            `${spec.name}Canopy${i}`,
            center,
            canopy * cluster.scale * widthScale,
            canopy * cluster.scale * heightScale,
            cluster.planes,
            leafMaterial,
            seed + i * 101,
        );
    }

    root.size = {
        width: Math.max(0.5, trunkBottom),
        depth: Math.max(0.5, trunkBottom),
        height: spec.height + spec.canopy * 1.8,
    };
    freezeStaticNode(root);
    return root;
}

function createShrub(scene, spec) {
    const root = new BABYLON.TransformNode(spec.name, scene);
    root.position.set(spec.x, spec.y ?? 0, spec.z);
    const material = spec.material;
    const isReed = `${spec.name ?? ""}`.toLowerCase().includes("reed")
        || `${material?.name ?? ""}`.toLowerCase().includes("reed");
    const cardWidth = spec.scale * (isReed ? 1.05 : 1.2);
    const cardHeight = spec.scale * (isReed ? 1.55 : 0.9);
    const seed = hashStringSeed(spec.name ?? "shrub");
    const baseRotation = seededRange(seed + 3, 0, Math.PI);
    const planeCount = isReed ? 3 : 2;

    for (let i = 0; i < planeCount; i += 1) {
        const plane = BABYLON.MeshBuilder.CreatePlane(`${spec.name}Foliage${i}`, {
            width: cardWidth,
            height: cardHeight,
        }, scene);
        plane.parent = root;
        plane.position.y = cardHeight / 2;
        plane.rotation.y = baseRotation + (i / planeCount) * Math.PI + seededRange(seed + i * 13, -0.22, 0.22);
        plane.rotation.z = seededRange(seed + i * 17, -0.08, 0.08);
        plane.material = material;
        plane.isPickable = false;
    }

    root.size = {
        width: cardWidth,
        depth: cardWidth,
        height: cardHeight,
    };
    return root;
}

function addFlatBox(scene, name, size, position, rotationY, material) {
    const box = BABYLON.MeshBuilder.CreateBox(name, {
        width: size.width,
        height: 0.05,
        depth: size.depth,
    }, scene);
    box.position.set(position[0], position[1], position[2]);
    box.rotation.y = rotationY;
    box.material = material;
    return box;
}

const riverZ = riverCenterZ;

function riverAngle(x) {
    const dz = riverZ(x + 1) - riverZ(x - 1);
    return Math.atan2(2, dz);
}

function seededRange(seed, min, max) {
    const value = Math.sin(seed * 12.9898) * 43758.5453;
    return min + (value - Math.floor(value)) * (max - min);
}

function addCrossedFoliageCluster(scene, parent, namePrefix, center, width, height, planeCount, material, seed) {
    for (let i = 0; i < planeCount; i += 1) {
        const plane = BABYLON.MeshBuilder.CreatePlane(`${namePrefix}Plane${i}`, {
            width,
            height,
        }, scene);
        plane.parent = parent;
        plane.position.set(center.x, center.y, center.z);
        plane.rotation.y = (i / planeCount) * Math.PI + seededRange(seed + i * 17, -0.3, 0.3);
        plane.rotation.x = seededRange(seed + i * 29, -0.14, 0.14);
        plane.rotation.z = seededRange(seed + i * 43, -0.17, 0.17);
        plane.material = material;
        plane.isPickable = false;
    }
}

const riparianMaterialCache = new WeakMap();

function getRiparianMaterials(scene) {
    const cached = riparianMaterialCache.get(scene);
    if (cached) {
        return cached;
    }

    const cottonwoodBarkTexture = createRiparianBarkTexture(scene, "cottonwoodBarkTexture", paintCottonwoodBark);
    const sycamoreBarkTexture = createRiparianBarkTexture(scene, "sycamoreBarkTexture", paintSycamoreBark);
    const cottonwoodLeafTexture = createRiparianLeafTexture(scene, "cottonwoodLeafClusterTexture", {
        seed: 711,
        twigCount: 5,
        leafCount: 112,
        leafLength: [13, 25],
        leafWidth: [5.5, 10],
        centerY: 0.47,
        radiusX: 0.46,
        radiusY: 0.45,
        palette: {
            dark: ["#4d7e2b", "#578b2f", "#447024"],
            mid: ["#78ad38", "#85ba42", "#6b9f32", "#90c34c"],
            light: ["#a6ce56", "#b6da68", "#99c44c"],
            vein: "rgba(45, 82, 26, 0.62)",
            highlight: "rgba(230, 247, 174, 0.48)",
        },
    });
    const willowLeafTexture = createRiparianLeafTexture(scene, "willowLeafClusterTexture", {
        seed: 977,
        twigCount: 5,
        leafCount: 100,
        leafLength: [12, 22],
        leafWidth: [4, 7.5],
        centerY: 0.47,
        radiusX: 0.46,
        radiusY: 0.45,
        palette: {
            dark: ["#254626", "#2c522b", "#203d21"],
            mid: ["#36612f", "#406d35", "#47773a", "#31592c"],
            light: ["#568044", "#608a4b", "#4f7a3f"],
            vein: "rgba(22, 45, 21, 0.62)",
            highlight: "rgba(174, 206, 135, 0.42)",
        },
    });
    const sycamoreLeafTexture = createRiparianLeafTexture(scene, "sycamoreLeafClusterTexture", {
        seed: 1213,
        twigCount: 5,
        leafCount: 108,
        leafLength: [15, 28],
        leafWidth: [7.5, 13],
        centerY: 0.47,
        radiusX: 0.47,
        radiusY: 0.44,
        palette: {
            dark: ["#34602c", "#3c6b31", "#2f5727"],
            mid: ["#4e8237", "#5a8d3d", "#638f40", "#497a32"],
            light: ["#749f4b", "#80a954", "#6c9645"],
            vein: "rgba(35, 62, 25, 0.64)",
            highlight: "rgba(190, 218, 145, 0.4)",
        },
    });
    const scrubTexture = createRiparianLeafTexture(scene, "sageScrubLeafTexture", {
        seed: 1439,
        twigCount: 6,
        leafCount: 105,
        leafLength: [7.5, 13.5],
        leafWidth: [3.2, 6],
        centerY: 0.47,
        radiusX: 0.46,
        radiusY: 0.44,
        palette: {
            dark: ["#56694b", "#617557", "#4b5c42"],
            mid: ["#738868", "#81967a", "#697d5f", "#8ca184"],
            light: ["#9aae91", "#a6b89e", "#90a688"],
            vein: "rgba(52, 66, 46, 0.52)",
            highlight: "rgba(214, 224, 202, 0.35)",
        },
    });
    const reedTexture = createRiparianReedTexture(scene, "riverReedTexture");

    const materials = {
        cottonwoodBark: createRiparianBarkMaterial(scene, "treeTrunk", cottonwoodBarkTexture),
        sycamoreBark: createRiparianBarkMaterial(scene, "sycamoreTrunk", sycamoreBarkTexture),
        cottonwoodLeaves: createRiparianFoliageMaterial(scene, "cottonwoodLeaves", cottonwoodLeafTexture),
        willowLeaves: createRiparianFoliageMaterial(scene, "willowLeaves", willowLeafTexture),
        sycamoreLeaves: createRiparianFoliageMaterial(scene, "sycamoreLeaves", sycamoreLeafTexture),
        sageScrub: createRiparianFoliageMaterial(scene, "sageScrub", scrubTexture),
        riverReeds: createRiparianFoliageMaterial(scene, "riverReeds", reedTexture),
    };
    riparianMaterialCache.set(scene, materials);
    return materials;
}

function createRiparianBarkTexture(scene, name, painter) {
    const size = 256;
    const texture = new BABYLON.DynamicTexture(name, { width: size, height: size }, scene, true);
    const context = texture.getContext();
    context.clearRect(0, 0, size, size);
    painter(context, size);
    texture.wrapU = BABYLON.Texture.WRAP_ADDRESSMODE;
    texture.wrapV = BABYLON.Texture.WRAP_ADDRESSMODE;
    texture.uScale = 2;
    texture.vScale = 1.35;
    texture.update();
    return texture;
}

function createRiparianLeafTexture(scene, name, options) {
    const size = 256;
    const texture = new BABYLON.DynamicTexture(name, { width: size, height: size }, scene, true);
    const context = texture.getContext();
    context.clearRect(0, 0, size, size);
    paintRiparianLeafCluster(context, size, options);
    texture.hasAlpha = true;
    texture.update();
    return texture;
}

function createRiparianReedTexture(scene, name) {
    const size = 256;
    const texture = new BABYLON.DynamicTexture(name, { width: size, height: size }, scene, true);
    const context = texture.getContext();
    context.clearRect(0, 0, size, size);
    paintRiparianReeds(context, size);
    texture.hasAlpha = true;
    texture.update();
    return texture;
}

function createRiparianBarkMaterial(scene, name, texture) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseTexture = texture;
    material.diffuseColor = new BABYLON.Color3(1, 1, 1);
    material.specularColor = new BABYLON.Color3(0.025, 0.025, 0.025);
    material.freeze();
    return material;
}

function createRiparianFoliageMaterial(scene, name, texture) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseTexture = texture;
    texture.hasAlpha = true;
    material.diffuseColor = new BABYLON.Color3(1, 1, 1);
    material.specularColor = new BABYLON.Color3(0.02, 0.025, 0.015);
    material.emissiveColor = new BABYLON.Color3(0.015, 0.022, 0.01);
    material.useAlphaFromDiffuseTexture = true;
    material.backFaceCulling = false;
    material.twoSidedLighting = true;
    if (BABYLON.Material && BABYLON.Material.MATERIAL_ALPHATEST !== undefined) {
        material.transparencyMode = BABYLON.Material.MATERIAL_ALPHATEST;
        material.alphaCutOff = 0.3;
    }
    material.freeze();
    return material;
}

function createSeededRandom(seed) {
    let state = (seed >>> 0) || 1;
    return function nextRandom() {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 4294967296;
    };
}

function hashStringSeed(text) {
    let hash = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
        hash ^= text.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function paintCottonwoodBark(context, size) {
    const rand = createSeededRandom(4101);
    const base = context.createLinearGradient(0, 0, size, 0);
    base.addColorStop(0, "#6f6455");
    base.addColorStop(0.35, "#837766");
    base.addColorStop(0.68, "#675c4e");
    base.addColorStop(1, "#7a6e5d");
    context.fillStyle = base;
    context.fillRect(0, 0, size, size);

    for (let i = 0; i < 30; i += 1) {
        const x = rand() * size;
        const width = 4 + rand() * 15;
        context.fillStyle = rand() > 0.5 ? "rgba(55, 45, 35, 0.18)" : "rgba(150, 137, 117, 0.16)";
        context.fillRect(x, 0, width, size);
    }

    for (let i = 0; i < 46; i += 1) {
        const startX = rand() * size;
        const width = 1.1 + rand() * 3.2;
        const wobble = 4 + rand() * 8;
        const phase = rand() * Math.PI * 2;
        const isLight = rand() > 0.7;
        context.strokeStyle = isLight ? "rgba(174, 159, 134, 0.4)" : "rgba(41, 33, 25, 0.62)";
        context.lineWidth = width;
        context.beginPath();
        for (let y = -10; y <= size + 10; y += 12) {
            const x = startX + Math.sin(y * 0.043 + phase) * wobble + (rand() - 0.5) * 2;
            if (y === -10) {
                context.moveTo(x, y);
            } else {
                context.lineTo(x, y);
            }
        }
        context.stroke();
    }

    for (let i = 0; i < 48; i += 1) {
        const x = rand() * size;
        const y = rand() * size;
        const length = 5 + rand() * 17;
        context.strokeStyle = "rgba(34, 27, 20, 0.5)";
        context.lineWidth = 0.8 + rand() * 1.4;
        context.beginPath();
        context.moveTo(x, y);
        context.lineTo(x + length, y + (rand() - 0.5) * 4);
        context.stroke();
    }

    for (let i = 0; i < 280; i += 1) {
        context.fillStyle = rand() > 0.5 ? "rgba(30, 24, 18, 0.18)" : "rgba(184, 170, 146, 0.14)";
        context.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 2 + rand() * 8);
    }

    for (let i = 0; i < 4; i += 1) {
        const x = rand() * size;
        const y = rand() * size;
        const radius = 4 + rand() * 6;
        context.strokeStyle = "rgba(35, 27, 20, 0.55)";
        context.lineWidth = 2;
        context.beginPath();
        context.ellipse(x, y, radius, radius * 1.35, 0, 0, Math.PI * 2);
        context.stroke();
        context.fillStyle = "rgba(42, 32, 24, 0.4)";
        context.beginPath();
        context.ellipse(x, y, radius * 0.45, radius * 0.62, 0, 0, Math.PI * 2);
        context.fill();
    }
}

function paintSycamoreBark(context, size) {
    const rand = createSeededRandom(2718);
    const base = context.createLinearGradient(0, 0, size, size);
    base.addColorStop(0, "#ded5bb");
    base.addColorStop(0.5, "#cfc2a3");
    base.addColorStop(1, "#e3dac2");
    context.fillStyle = base;
    context.fillRect(0, 0, size, size);

    const patchColors = [
        "#b6a685", "#a89b7c", "#d1c5a5", "#e8dfc8", "#92856b",
        "#c4b590", "#9e987d", "#f0e7cf", "#8c7e66", "#b9ad91",
    ];
    for (let i = 0; i < 52; i += 1) {
        const x = rand() * size;
        const y = rand() * size;
        const rx = 9 + rand() * 28;
        const ry = 12 + rand() * 38;
        const points = 7 + Math.floor(rand() * 4);
        context.save();
        context.translate(x, y);
        context.rotate((rand() - 0.5) * 0.85);
        context.beginPath();
        for (let p = 0; p < points; p += 1) {
            const angle = (p / points) * Math.PI * 2;
            const wobble = 0.7 + rand() * 0.48;
            const px = Math.cos(angle) * rx * wobble;
            const py = Math.sin(angle) * ry * wobble;
            if (p === 0) {
                context.moveTo(px, py);
            } else {
                context.lineTo(px, py);
            }
        }
        context.closePath();
        context.fillStyle = patchColors[Math.floor(rand() * patchColors.length)];
        context.globalAlpha = 0.72 + rand() * 0.24;
        context.fill();
        context.globalAlpha = 0.4;
        context.strokeStyle = "rgba(88, 75, 56, 0.56)";
        context.lineWidth = 1 + rand() * 1.7;
        context.stroke();
        context.beginPath();
        context.arc(
            -rx * 0.12,
            -ry * 0.16,
            Math.min(rx, ry) * 0.45,
            Math.PI * 0.9,
            Math.PI * 1.75,
        );
        context.strokeStyle = "rgba(248, 243, 225, 0.6)";
        context.lineWidth = 1.1;
        context.stroke();
        context.restore();
    }

    for (let i = 0; i < 34; i += 1) {
        const startX = rand() * size;
        const phase = rand() * Math.PI * 2;
        context.strokeStyle = rand() > 0.35 ? "rgba(97, 84, 62, 0.4)" : "rgba(245, 239, 220, 0.42)";
        context.lineWidth = 0.8 + rand() * 1.6;
        context.beginPath();
        for (let y = rand() * size * 0.3; y < size; y += 18) {
            const x = startX + Math.sin(y * 0.068 + phase) * 4.5 + (rand() - 0.5) * 2;
            if (y < 1) {
                context.moveTo(x, y);
            } else {
                context.lineTo(x, y);
            }
            if (y > size - 30 - rand() * 40) {
                break;
            }
        }
        context.stroke();
    }

    for (let i = 0; i < 220; i += 1) {
        context.fillStyle = rand() > 0.5 ? "rgba(105, 92, 68, 0.13)" : "rgba(255, 250, 233, 0.18)";
        context.fillRect(rand() * size, rand() * size, 1 + rand() * 2, 2 + rand() * 7);
    }
}

function paintRiparianLeafCluster(context, size, options) {
    const rand = createSeededRandom(options.seed);
    const palette = options.palette;
    const centerX = size * 0.5;
    const centerY = size * options.centerY;
    const radiusX = size * options.radiusX;
    const radiusY = size * options.radiusY;
    context.lineCap = "round";

    for (let t = 0; t < options.twigCount; t += 1) {
        const spread = ((t / Math.max(1, options.twigCount - 1)) - 0.5) * Math.PI * 1.25;
        const startX = centerX + (rand() - 0.5) * size * 0.18;
        const startY = size * 0.98;
        const endX = centerX + Math.sin(spread) * radiusX * 0.86 + (rand() - 0.5) * 14;
        const endY = centerY - Math.cos(spread) * radiusY * 0.72 + (rand() - 0.5) * 14;
        context.strokeStyle = t % 2 === 0 ? "#4a3422" : "#5a422b";
        context.lineWidth = 2.2 + rand() * 1.7;
        context.beginPath();
        context.moveTo(startX, startY);
        context.quadraticCurveTo(
            startX + (endX - startX) * 0.35 + (rand() - 0.5) * 22,
            startY - size * 0.3,
            endX,
            endY,
        );
        context.stroke();

        context.strokeStyle = "#533b26";
        context.lineWidth = 1.2 + rand();
        context.beginPath();
        context.moveTo((startX + endX) * 0.5, (startY + endY) * 0.52);
        context.lineTo(
            endX + (rand() - 0.5) * radiusX * 0.55,
            endY + (rand() - 0.5) * radiusY * 0.45,
        );
        context.stroke();
    }

    const drawPass = (count, lengthMin, lengthMax, widthMin, widthMax, colors, sizeScale) => {
        for (let i = 0; i < count; i += 1) {
            const angle = rand() * Math.PI * 2;
            const radius = Math.sqrt(rand()) * 0.96;
            const x = centerX + Math.cos(angle) * radius * radiusX;
            const y = centerY + Math.sin(angle) * radius * radiusY;
            const length = (lengthMin + rand() * (lengthMax - lengthMin)) * sizeScale;
            const width = (widthMin + rand() * (widthMax - widthMin)) * sizeScale;
            const rotation = rand() * Math.PI * 2;
            const fill = colors[Math.floor(rand() * colors.length)];
            drawRiparianLeaf(context, x, y, length, width, rotation, fill, palette.vein, palette.highlight);
        }
    };

    drawPass(
        Math.floor(options.leafCount * 0.34),
        options.leafLength[0],
        options.leafLength[1],
        options.leafWidth[0],
        options.leafWidth[1],
        palette.dark,
        1.08,
    );
    drawPass(
        Math.floor(options.leafCount * 0.4),
        options.leafLength[0],
        options.leafLength[1],
        options.leafWidth[0],
        options.leafWidth[1],
        palette.mid,
        1,
    );
    drawPass(
        Math.floor(options.leafCount * 0.26),
        options.leafLength[0] * 0.9,
        options.leafLength[1] * 0.9,
        options.leafWidth[0] * 0.9,
        options.leafWidth[1] * 0.9,
        palette.light,
        0.92,
    );
}

function drawRiparianLeaf(context, x, y, length, width, rotation, fill, vein, highlight) {
    context.save();
    context.translate(x, y);
    context.rotate(rotation);
    context.beginPath();
    context.moveTo(0, -length * 0.52);
    context.bezierCurveTo(width, -length * 0.26, width * 0.86, length * 0.28, 0, length * 0.52);
    context.bezierCurveTo(-width * 0.86, length * 0.28, -width, -length * 0.26, 0, -length * 0.52);
    context.closePath();
    context.fillStyle = fill;
    context.fill();
    context.strokeStyle = "rgba(22, 38, 16, 0.38)";
    context.lineWidth = 0.9;
    context.stroke();

    context.strokeStyle = vein;
    context.lineWidth = 0.75;
    context.beginPath();
    context.moveTo(0, -length * 0.38);
    context.lineTo(0, length * 0.43);
    context.stroke();

    context.globalAlpha = 0.55;
    context.lineWidth = 0.55;
    context.beginPath();
    context.moveTo(0, -length * 0.16);
    context.lineTo(width * 0.5, -length * 0.03);
    context.moveTo(0, length * 0.04);
    context.lineTo(width * 0.46, length * 0.17);
    context.moveTo(0, -length * 0.12);
    context.lineTo(-width * 0.48, 0);
    context.moveTo(0, length * 0.08);
    context.lineTo(-width * 0.44, length * 0.2);
    context.stroke();

    context.globalAlpha = 0.45;
    context.strokeStyle = highlight;
    context.lineWidth = 0.9;
    context.beginPath();
    context.moveTo(-width * 0.24, -length * 0.25);
    context.quadraticCurveTo(-width * 0.46, 0, -width * 0.2, length * 0.28);
    context.stroke();
    context.restore();
}

function paintRiparianReeds(context, size) {
    const rand = createSeededRandom(3331);
    const bottomY = size * 0.98;
    const bladeColors = [
        "#4c6f2d", "#5b7e35", "#6c8e3d", "#7b9d47",
        "#436428", "#88a955", "#577b31", "#72983f",
    ];
    const drawPass = (count, heightMin, heightMax, widthMin, widthMax, alpha) => {
        for (let i = 0; i < count; i += 1) {
            const x = size * (0.12 + rand() * 0.76);
            const height = size * (heightMin + rand() * (heightMax - heightMin));
            const lean = (x - size * 0.5) * 0.28 + (rand() - 0.5) * 34;
            const width = widthMin + rand() * (widthMax - widthMin);
            const topY = bottomY - height;
            context.globalAlpha = alpha;
            context.beginPath();
            context.moveTo(x - width * 0.5, bottomY);
            context.quadraticCurveTo(
                x + lean * 0.32 - width * 0.36,
                bottomY - height * 0.55,
                x + lean,
                topY,
            );
            context.quadraticCurveTo(
                x + lean * 0.32 + width * 0.44,
                bottomY - height * 0.55,
                x + width * 0.5,
                bottomY,
            );
            context.closePath();
            context.fillStyle = bladeColors[Math.floor(rand() * bladeColors.length)];
            context.fill();
            context.strokeStyle = "rgba(37, 58, 24, 0.42)";
            context.lineWidth = 0.7;
            context.stroke();
            context.globalAlpha = alpha * 0.55;
            context.strokeStyle = "rgba(183, 208, 122, 0.45)";
            context.lineWidth = 0.7;
            context.beginPath();
            context.moveTo(x, bottomY - 2);
            context.quadraticCurveTo(x + lean * 0.35, bottomY - height * 0.55, x + lean * 0.9, topY + height * 0.08);
            context.stroke();
            context.globalAlpha = 1;
        }
    };

    drawPass(30, 0.42, 0.68, 4, 8, 0.88);
    drawPass(28, 0.46, 0.8, 3, 6.5, 0.96);
    drawPass(20, 0.32, 0.62, 2.5, 5.5, 0.98);

    for (let i = 0; i < 4; i += 1) {
        const x = size * (0.2 + rand() * 0.6);
        const top = size * (0.16 + rand() * 0.14);
        context.strokeStyle = "#5d6c35";
        context.lineWidth = 2.2;
        context.beginPath();
        context.moveTo(x, bottomY);
        context.lineTo(x + (rand() - 0.5) * 6, top + 20);
        context.stroke();
        context.fillStyle = i % 2 === 0 ? "#65452b" : "#775237";
        context.beginPath();
        context.ellipse(x + (rand() - 0.5) * 4, top + 10, 4.5, 14, (rand() - 0.5) * 0.15, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "rgba(50, 32, 19, 0.45)";
        context.lineWidth = 1;
        context.stroke();
    }
}

function makeMaterial(scene, name, r, g, b) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(0.04, 0.04, 0.04);
    return material;
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}
