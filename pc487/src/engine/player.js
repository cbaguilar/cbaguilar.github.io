import {
    createEquippedAkMesh,
    createEquippedGunMesh,
    createEquippedRockMesh,
    createEquippedStickMesh,
    createViewmodelFistMesh,
} from "./items.js";
import { getAimTarget, isAiming } from "./aiming.js";
import { GAMEPAD_BUTTONS, consumeGamepadButton, getGamepadMoveInput, isGamepadButtonDown } from "./gamepad.js";
import { getMobileMoveInput } from "./mobileInput.js";
import { createRiggedHumanoid } from "./rigged.js";
import { loadCousinPlayerModel } from "./cousinPlayerModel.js";
import { loadDannyPlayerModel } from "./dannyPlayerModel.js";
import { loadChristianPlayerModel } from "./christianPlayerModel.js";
import { loadTimPlayerModel } from "./timPlayerModel.js";
import { loadDrakePlayerModel } from "./drakePlayerModel.js";

const PLAYER_HEIGHT = 2;
const PLAYER_HALF_HEIGHT = PLAYER_HEIGHT / 2;
const WORLD_LIMIT = 86;
const PLAYER_MODEL_PATH = "assets/models/";
const PLAYER_MODEL_FILE = "player.glb";
const WALK_CYCLE_SPEED = 9;
const SHOOT_POSE_SECONDS = 0.16;
const PLAYER_COLLISION_RADIUS = 0.48;
const JUMP_SPEED = 8.5;
const GRAVITY = 24;
const PLAYER_MAX_HEALTH = 100;
const DAMAGE_GRACE_SECONDS = 0.16;
const CROUCH_SPEED = 5.6;
const CROUCH_HEIGHT = 1.25;
const DEATH_DURATION = 3.4;
const RESPAWN_GRACE_SECONDS = 1.4;
const PUNCH_POSE_SECONDS = 0.5;
const THROW_POSE_SECONDS = 0.56;

const PLAYER_CHARACTERS = [
    {
        id: "christian",
        label: "Christian",
        shortLabel: "Christian",
        source: "christian_glb",
        aliases: ["chr", "chris", "frog", "frogboy", "froghat"],
        loader: loadChristianPlayerModel,
    },
    {
        id: "tim",
        label: "Tim",
        shortLabel: "Tim",
        source: "tim_glb",
        aliases: ["timothy", "timmy"],
        loader: loadTimPlayerModel,
    },
    {
        id: "drake",
        label: "CDL Drizzy",
        shortLabel: "CDL Drizzy",
        source: "drake_glb",
        aliases: ["drake", "drizzy", "cdldrizzy", "cdl", "aubrey"],
        loader: loadDrakePlayerModel,
    },
    {
        id: "danny",
        label: "Danny",
        shortLabel: "Danny",
        source: "danny_glb",
        aliases: ["daniel"],
        loader: loadDannyPlayerModel,
    },
    {
        id: "benji",
        label: "Benji",
        shortLabel: "Benji",
        source: "cousin_glb",
        aliases: ["cousin", "benjamin", "ben", "cousinbenjamin", "cousin_benjamin"],
        loader: loadCousinPlayerModel,
    },
];

export function getPlayerCharacters() {
    return PLAYER_CHARACTERS.map(({ id, label, shortLabel }) => ({ id, label, shortLabel }));
}

function normalizePlayerCharacterId(value) {
    const raw = String(value ?? "").trim().toLowerCase();
    if (!raw) {
        return null;
    }
    const entry = PLAYER_CHARACTERS.find((candidate) => (
        candidate.id === raw
        || candidate.label.toLowerCase() === raw
        || candidate.shortLabel.toLowerCase() === raw
        || candidate.aliases.includes(raw)
    ));
    return entry?.id ?? null;
}

function getInitialPlayerCharacterId() {
    try {
        const params = new URLSearchParams(window.location.search);
        return normalizePlayerCharacterId(params.get("player") ?? params.get("pc"));
    } catch {
        return null;
    }
}

function persistPlayerCharacterInUrl(characterId) {
    try {
        const url = new URL(window.location.href);
        if (url.searchParams.get("player") !== characterId) {
            url.searchParams.set("player", characterId);
            window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
        }
    } catch {
        // URL persistence is a convenience; ignore in restricted environments.
    }
}

export function createPlayerController({ scene, camera, collisionWorld, terrainWorld = null }) {
    const mesh = createPlayerMesh(scene, camera);
    const input = createInputState();
    const movement = new BABYLON.Vector3();
    const desiredDirection = new BABYLON.Vector3();
    let active = true;
    let controlsEnabled = true;
    let firstPerson = false;
    let noclip = false;
    let health = PLAYER_MAX_HEALTH;
    let damageFlash = 0;
    let damageGrace = 0;
    mesh.metadata.verticalVelocity = 0;
    mesh.metadata.grounded = true;
    mesh.metadata.jumpWasPressed = false;

    mesh.position.set(0, PLAYER_HALF_HEIGHT, 0);
    loadPlayerModel(scene, mesh);

    function resolveCharacterEntry(value) {
        const id = normalizePlayerCharacterId(value);
        return PLAYER_CHARACTERS.find((entry) => entry.id === id) ?? null;
    }

    let activeCharacterId = getInitialPlayerCharacterId() ?? PLAYER_CHARACTERS[0].id;
    let targetCharacterId = activeCharacterId;
    let characterSwitchChain = Promise.resolve();
    mesh.metadata.characterId = activeCharacterId;

    async function loadCharacterModel(requestedEntry, { initial = false } = {}) {
        const ordered = [requestedEntry, ...PLAYER_CHARACTERS.filter((entry) => entry.id !== requestedEntry.id)];
        let lastError = null;

        for (const entry of ordered) {
            const alreadyActive = !initial
                && activeCharacterId === entry.id
                && mesh.metadata.modelSource === entry.source;

            if (alreadyActive) {
                activeCharacterId = entry.id;
                mesh.metadata.characterId = entry.id;
                updateModelArmIdleRelax(mesh);
                syncPlayerVisuals(mesh);
                updatePlayerHandSocket(mesh);
                return { id: entry.id, label: entry.label, loaded: false };
            }

            try {
                const loaded = await entry.loader(scene, mesh);
                if (!loaded) {
                    throw new Error("Loader returned no model metadata.");
                }
                activeCharacterId = entry.id;
                targetCharacterId = entry.id;
                mesh.metadata.characterId = entry.id;
                updateModelArmIdleRelax(mesh);
                syncPlayerVisuals(mesh);
                updatePlayerHandSocket(mesh);
                return { id: entry.id, label: entry.label, loaded: true };
            } catch (error) {
                lastError = error;
                if (entry === requestedEntry) {
                    console.warn(`Player character "${entry.id}" failed to load; trying fallback.`, error);
                }
            }
        }

        if (lastError) {
            console.warn("All player character models failed to load; keeping current player model.", lastError);
        }
        targetCharacterId = activeCharacterId;
        return { id: activeCharacterId, label: resolveCharacterEntry(activeCharacterId)?.label ?? activeCharacterId, loaded: false };
    }

    function enqueueCharacterChange(task) {
        const run = characterSwitchChain.then(task, task);
        characterSwitchChain = run.catch(() => {});
        return run;
    }

    function setCharacter(characterId) {
        const entry = resolveCharacterEntry(characterId);
        if (!entry) {
            return Promise.resolve({ id: activeCharacterId, label: resolveCharacterEntry(activeCharacterId)?.label ?? activeCharacterId, loaded: false });
        }
        targetCharacterId = entry.id;
        return enqueueCharacterChange(async () => {
            // Use the latest requested character so rapid clicks settle on the final selection.
            const latest = resolveCharacterEntry(targetCharacterId) ?? entry;
            const result = await loadCharacterModel(latest);
            persistPlayerCharacterInUrl(result.id);
            return result;
        });
    }

    function cycleCharacter() {
        const currentId = targetCharacterId ?? activeCharacterId;
        const currentIndex = PLAYER_CHARACTERS.findIndex((entry) => entry.id === currentId);
        const next = PLAYER_CHARACTERS[(currentIndex + 1 + PLAYER_CHARACTERS.length) % PLAYER_CHARACTERS.length]
            ?? PLAYER_CHARACTERS[0];
        return setCharacter(next.id);
    }

    const ready = enqueueCharacterChange(() => loadCharacterModel(resolveCharacterEntry(activeCharacterId) ?? PLAYER_CHARACTERS[0], { initial: true }));
    ready.catch((error) => {
        console.warn("Initial player character load failed; keeping procedural player.", error);
    });

    const socketObserver = scene.onAfterRenderObservable.add(() => {
        updatePlayerHandSocket(mesh);
    });
    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;
        damageFlash = Math.max(0, damageFlash - deltaSeconds * 1.7);
        damageGrace = Math.max(0, damageGrace - deltaSeconds);
        const crouchToggle = consumeGamepadButton(GAMEPAD_BUTTONS.l3);
        if (crouchToggle && active && controlsEnabled) {
            input.toggleCrouch();
        }
        updatePlayer({ mesh, camera, collisionWorld, terrainWorld, input, movement, desiredDirection, active, controlsEnabled, noclip, deltaSeconds, firstPerson });
        if (mesh.metadata.deathRespawn) {
            respawnFromDeath();
        }
    });

    function startPlayerDeath(sourcePosition = null) {
        const previousControlsEnabled = controlsEnabled;
        let dx = 0;
        let dz = 0;
        if (sourcePosition && Number.isFinite(sourcePosition.x) && Number.isFinite(sourcePosition.z)) {
            dx = mesh.position.x - sourcePosition.x;
            dz = mesh.position.z - sourcePosition.z;
        }
        if (Math.hypot(dx, dz) < 0.01) {
            dx = -Math.sin(mesh.rotation.y);
            dz = -Math.cos(mesh.rotation.y);
        }
        const dirLength = Math.hypot(dx, dz) || 1;
        dx /= dirLength;
        dz /= dirLength;
        const jitter = (Math.random() - 0.5) * 0.3;
        const dirX = dx * Math.cos(jitter) - dz * Math.sin(jitter);
        const dirZ = dx * Math.sin(jitter) + dz * Math.cos(jitter);
        const yaw = mesh.rotation.y;
        const fx = Math.sin(yaw);
        const fz = Math.cos(yaw);
        const rx = Math.cos(yaw);
        const rz = -Math.sin(yaw);
        const forwardComponent = dirX * fx + dirZ * fz;
        const rightComponent = dirX * rx + dirZ * rz;

        controlsEnabled = false;
        mesh.metadata.controlsEnabled = false;
        if (firstPerson) {
            firstPerson = false;
            mesh.metadata.firstPerson = false;
        }
        delete mesh.metadata.deathRespawn;
        const visualRoot = mesh.metadata.root ?? mesh.metadata.fallbackModel ?? null;
        const state = {
            time: 0,
            duration: DEATH_DURATION,
            dirX,
            dirZ,
            fallPitch: -forwardComponent * 1.42,
            fallRoll: -rightComponent * 1.3,
            fall: 0,
            fallVel: 0,
            vx: dirX * 2.4,
            vz: dirZ * 2.4,
            yawSpin: (Math.random() - 0.5) * 1.1,
            phase: Math.random() * Math.PI * 2,
            previousControlsEnabled,
            visualRoot,
            baseRotation: visualRoot ? { x: visualRoot.rotation.x, y: visualRoot.rotation.y, z: visualRoot.rotation.z } : { x: 0, y: 0, z: 0 },
            baseY: visualRoot?.position?.y ?? -PLAYER_HALF_HEIGHT,
            baseScaleY: visualRoot?.scaling?.y ?? 1,
            cameraStarted: false,
        };
        mesh.metadata.death = state;
        mesh.metadata.airBlend = 0;
        mesh.metadata.landBlend = 0;
        mesh.metadata.shootPoseTime = 0;
        mesh.metadata.punchPoseTime = 0;
        mesh.metadata.throwPoseTime = 0;
        mesh.metadata.guardBlend = 0;
        mesh.metadata.recoil = 0;
        syncPlayerVisuals(mesh);
        mesh.metadata.equippedMesh?.setEnabled?.(false);
    }

    function respawnFromDeath() {
        const state = mesh.metadata.death;
        delete mesh.metadata.deathRespawn;
        if (!state) {
            return;
        }
        mesh.metadata.death = null;
        health = PLAYER_MAX_HEALTH;
        damageFlash = 0;
        damageGrace = RESPAWN_GRACE_SECONDS;
        controlsEnabled = state.previousControlsEnabled ?? true;
        mesh.metadata.controlsEnabled = controlsEnabled;
        firstPerson = false;
        mesh.metadata.firstPerson = false;
        mesh.position.set(0, PLAYER_HALF_HEIGHT, 0);
        mesh.rotation.set(0, 0, 0);
        mesh.metadata.verticalVelocity = 0;
        mesh.metadata.grounded = true;
        mesh.metadata.airBlend = 0;
        mesh.metadata.landBlend = 0;
        mesh.metadata.shootBlend = 0;
        mesh.metadata.aimBlend = 0;
        mesh.metadata.aimPitch = 0;
        mesh.metadata.aimPitchTarget = 0;
        mesh.metadata.recoil = 0;
        mesh.metadata.shootPoseTime = 0;
        mesh.metadata.punchPoseTime = 0;
        mesh.metadata.throwPoseTime = 0;
        mesh.metadata.guardBlend = 0;
        mesh.metadata.crouchBlend = 0;
        mesh.metadata.jumpWasPressed = false;
        movement.copyFromFloats(0, 0, 0);
        desiredDirection.copyFromFloats(0, 0, 0);
        input.setCrouch(false);

        const visualRoot = state.visualRoot ?? mesh.metadata.root;
        if (visualRoot) {
            const baseRotation = state.baseRotation ?? { x: 0, y: 0, z: 0 };
            visualRoot.rotation.x = baseRotation.x;
            visualRoot.rotation.y = baseRotation.y;
            visualRoot.rotation.z = baseRotation.z;
            visualRoot.position.y = state.baseY ?? -PLAYER_HALF_HEIGHT;
            visualRoot.scaling.y = state.baseScaleY ?? 1;
        }
        const controller = mesh.metadata.controller;
        if (typeof controller?.reset === "function") {
            controller.reset();
        } else {
            controller?.resetPose?.();
            controller?.flushPose?.();
        }
        syncPlayerVisuals(mesh);
        updatePlayerHandSocket(mesh);
    }

    return {
        mesh,
        ready,
        get characterId() {
            return activeCharacterId;
        },
        get pendingCharacterId() {
            return targetCharacterId;
        },
        get characters() {
            return getPlayerCharacters();
        },
        setCharacter,
        cycleCharacter,
        get active() {
            return active;
        },
        get controlsEnabled() {
            return controlsEnabled;
        },
        get isDead() {
            return Boolean(mesh.metadata.death);
        },
        get deathTime() {
            return mesh.metadata.death?.time ?? 0;
        },
        equipItem(itemId) {
            if (mesh.metadata.death) {
                return;
            }
            equipItem({ scene, playerModel: mesh.metadata, itemId });
        },
        playShootAnimation() {
            mesh.metadata.shootPoseTime = SHOOT_POSE_SECONDS;
            mesh.metadata.recoil = Math.min(1.5, (mesh.metadata.recoil ?? 0) + 1);
        },
        playPunchAnimation() {
            if (mesh.metadata.death) {
                return;
            }
            mesh.metadata.punchCount = (mesh.metadata.punchCount ?? 0) + 1;
            mesh.metadata.punchSide = mesh.metadata.punchCount % 2 === 1 ? "R" : "L";
            mesh.metadata.punchPoseTime = PUNCH_POSE_SECONDS;
            syncPlayerVisuals(mesh);
        },
        playThrowAnimation() {
            if (mesh.metadata.death) {
                return;
            }
            mesh.metadata.throwPoseTime = THROW_POSE_SECONDS;
            syncPlayerVisuals(mesh);
        },
        getMuzzlePosition() {
            return firstPerson
                ? getFirstPersonMuzzlePosition(camera)
                : getMuzzlePosition(mesh);
        },
        getThrowPosition() {
            return firstPerson
                ? getFirstPersonThrowPosition(camera)
                : getHandPosition(mesh);
        },
        get firstPerson() {
            return firstPerson;
        },
        setFirstPerson(nextFirstPerson) {
            firstPerson = Boolean(nextFirstPerson) && !mesh.metadata.death;
            mesh.metadata.firstPerson = firstPerson;
            syncPlayerVisuals(mesh);
        },
        facePoint(point) {
            facePoint(mesh, point);
        },
        setActive(nextActive) {
            active = nextActive;
            mesh.setEnabled(nextActive);
            mesh.metadata.playerActive = active;
            syncPlayerVisuals(mesh);
            movement.copyFromFloats(0, 0, 0);
            if (!nextActive) {
                mesh.metadata.verticalVelocity = 0;
                mesh.metadata.grounded = true;
            }
        },
        setControlsEnabled(nextEnabled) {
            controlsEnabled = nextEnabled;
            mesh.metadata.controlsEnabled = controlsEnabled;
            syncPlayerVisuals(mesh);
            movement.copyFromFloats(0, 0, 0);
            if (!nextEnabled) mesh.metadata.verticalVelocity = 0;
        },
        setCutscenePose(poseName) {
            applyCutscenePose(mesh, poseName);
        },
        get noclip() {
            return noclip;
        },
        get crouching() {
            return input.crouching;
        },
        get health() {
            return health;
        },
        get maxHealth() {
            return PLAYER_MAX_HEALTH;
        },
        get damageFlash() {
            return damageFlash;
        },
        applyDamage(amount, sourcePosition = null) {
            if (mesh.metadata.death || health <= 0 || damageGrace > 0) {
                return { health, died: false };
            }

            health = Math.max(0, health - Math.max(0, amount));
            damageFlash = 1;
            damageGrace = DAMAGE_GRACE_SECONDS;

            if (health > 0) {
                return { health, died: false };
            }

            startPlayerDeath(sourcePosition);
            return { health, died: true };
        },
        setNoclip(nextNoclip) {
            noclip = nextNoclip;
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            scene.onAfterRenderObservable.remove(socketObserver);
            input.dispose();
            mesh.dispose(false, true);
        },
    };
}

function facePoint(playerMesh, point) {
    const deltaX = point.x - playerMesh.position.x;
    const deltaZ = point.z - playerMesh.position.z;

    if (Math.abs(deltaX) < 0.001 && Math.abs(deltaZ) < 0.001) {
        return;
    }

    playerMesh.rotation.y = Math.atan2(deltaX, deltaZ);
}

function getMuzzlePosition(playerMesh) {
    const playerModel = playerMesh.metadata;
    const forward = new BABYLON.Vector3(Math.sin(playerMesh.rotation.y), 0, Math.cos(playerMesh.rotation.y));

    if (!playerModel?.equippedMesh) {
        return getHandPosition(playerMesh).add(forward.scale(0.35));
    }

    const muzzlePosition = playerModel.equippedMesh.getAbsolutePosition().add(forward.scale(0.55));
    muzzlePosition.y += 0.05;
    return muzzlePosition;
}

function getFirstPersonMuzzlePosition(camera) {
    const forward = camera.getForwardRay().direction.clone().normalize();
    const right = BABYLON.Vector3.Cross(BABYLON.Axis.Y, forward).normalize();
    return camera.position
        .add(forward.scale(0.65))
        .add(right.scale(0.1))
        .add(new BABYLON.Vector3(0, -0.08, 0));
}

function getFirstPersonThrowPosition(camera) {
    const forward = camera.getForwardRay().direction.clone().normalize();
    const right = BABYLON.Vector3.Cross(BABYLON.Axis.Y, forward).normalize();
    return camera.position
        .add(forward.scale(0.45))
        .add(right.scale(0.18))
        .add(new BABYLON.Vector3(0, -0.14, 0));
}

function getHandPosition(playerMesh) {
    const playerModel = playerMesh.metadata;
    const forward = new BABYLON.Vector3(Math.sin(playerMesh.rotation.y), 0, Math.cos(playerMesh.rotation.y));

    if (playerModel?.rightHandSocket) {
        const handPosition = playerModel.rightHandSocket.getAbsolutePosition().add(forward.scale(0.24));
        handPosition.y += 0.1;
        return handPosition;
    }

    return playerMesh.position.add(new BABYLON.Vector3(0, 1.1, 0)).add(forward.scale(0.45));
}

async function loadPlayerModel(scene, proxyMesh) {
    if (!BABYLON.SceneLoader) {
        console.warn("BabylonJS loader plugin is unavailable; using block humanoid.");
        return;
    }

    if (!(await optionalModelExists())) {
        console.info(`Optional player model not found at ${PLAYER_MODEL_PATH}${PLAYER_MODEL_FILE}; using block humanoid.`);
        return;
    }

    try {
        const result = await BABYLON.SceneLoader.ImportMeshAsync(
            "",
            PLAYER_MODEL_PATH,
            PLAYER_MODEL_FILE,
            scene,
        );

        if (result.meshes.length === 0) {
            return;
        }

        const modelRoot = new BABYLON.TransformNode("playerModelRoot", scene);
        modelRoot.parent = proxyMesh;
        modelRoot.position.set(0, -PLAYER_HALF_HEIGHT, 0);
        modelRoot.rotation.y = Math.PI;
        modelRoot.scaling.setAll(1);

        for (const importedMesh of result.meshes) {
            if (importedMesh.parent === null) {
                importedMesh.parent = modelRoot;
            }
        }

        proxyMesh.metadata.importedModelRoot = modelRoot;
        proxyMesh.metadata.fallbackModel.setEnabled(false);
        proxyMesh.metadata.animationGroups = result.animationGroups ?? [];
        proxyMesh.metadata.animationByName = new Map(proxyMesh.metadata.animationGroups.map((group) => [group.name.toLowerCase(), group]));
        proxyMesh.metadata.activeAnimation = null;
        proxyMesh.metadata.animationGroups.forEach((group) => group.stop());
    } catch (error) {
        console.warn("Failed to import optional player model; using block humanoid.", error);
    }
}

async function optionalModelExists() {
    try {
        const response = await fetch(`${PLAYER_MODEL_PATH}${PLAYER_MODEL_FILE}`, {
            method: "HEAD",
        });
        if (!response.ok) {
            return false;
        }
        // Dev servers with SPA fallbacks answer missing files with index.html; never treat
        // an HTML fallback page as a glTF binary.
        const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
        if (contentType.includes("text/html")) {
            return false;
        }
        const contentLength = Number(response.headers.get("content-length") ?? 0);
        return !contentLength || contentLength > 200;
    } catch {
        return false;
    }
}

function createPlayerMesh(scene, camera) {
    const mesh = BABYLON.MeshBuilder.CreateBox(
        "playerProxy",
        {
            width: 0.95,
            height: PLAYER_HEIGHT,
            depth: 0.75,
        },
        scene,
    );
    mesh.visibility = 0;
    mesh.metadata = createBlockHumanoid(scene, mesh, camera);

    return mesh;
}

function createBlockHumanoid(scene, parent, camera) {
    const playerRig = createRiggedHumanoid(scene, parent, {
        name: "player",
        formal: false,
        goldChain: false,
        goldWatch: false,
        eyeBags: false,
        messyHair: false,
        hat: true,
        colors: {
            skin: [0.78, 0.58, 0.42],
            jacket: [0.13, 0.3, 0.72],
            jacketDark: [0.09, 0.2, 0.49],
            pants: [0.12, 0.13, 0.16],
            shoes: [0.035, 0.035, 0.04],
            hair: [0.08, 0.045, 0.025],
            shirt: [0.8, 0.78, 0.7],
            hat: [0.48, 0.28, 0.11],
        },
    });
    const fallbackModel = playerRig.root;
    fallbackModel.position.y = -PLAYER_HALF_HEIGHT;

    const rightHandSocket = new BABYLON.TransformNode("playerRightHandSocket", scene);
    rightHandSocket.parent = parent;
    rightHandSocket.position.set(0, 0.45, 0.1);

    const viewmodelRoot = new BABYLON.TransformNode("playerViewmodelRoot", scene);
    viewmodelRoot.parent = camera;
    viewmodelRoot.position.set(0.25, -0.24, 0.6);
    viewmodelRoot.setEnabled(false);
    const viewmodelFist = createViewmodelFistMesh(scene);
    viewmodelFist.parent = viewmodelRoot;
    viewmodelFist.setEnabled(false);
    const viewmodelFistL = createViewmodelFistMesh(scene);
    viewmodelFistL.parent = viewmodelRoot;
    viewmodelFistL.setEnabled(false);

    return {
        ...playerRig,
        fallbackModel,
        handBone: playerRig.bones.handR,
        buttJigglePivot: null,
        buttMotion: { pitch: 0, roll: 0, pitchVelocity: 0, rollVelocity: 0 },
        airBlend: 0,
        landBlend: 0,
        armIdleRelaxL: 0.045,
        armIdleRelaxR: 0.045,
        punchPoseTime: 0,
        punchCount: 0,
        punchSide: "R",
        throwPoseTime: 0,
        guardBlend: 0,
        rightHandSocket,
        viewmodelRoot,
        viewmodelMesh: null,
        viewmodelFist,
        viewmodelFistL,
        firstPerson: false,
        playerActive: true,
        controlsEnabled: true,
        socketPitch: 0,
        equippedMesh: null,
        walkTime: 0,
        shootPoseTime: 0,
        aimBlend: 0,
        crouchBlend: 0,
        shootBlend: 0,
        recoil: 0,
        aimPitch: 0,
        aimPitchTarget: 0,
        importedModelRoot: null,
    };
}

function syncPlayerVisuals(playerMeshOrModel) {
    const model = playerMeshOrModel?.metadata ?? playerMeshOrModel;
    if (!model || !("viewmodelRoot" in model)) {
        return;
    }
    const firstPerson = Boolean(model.firstPerson);
    const fpOnFoot = firstPerson && model.playerActive && model.controlsEnabled;
    const showBody = !fpOnFoot;
    if (model.root) {
        model.root.setEnabled(showBody && !model.importedModelRoot);
    }
    if (model.importedModelRoot) {
        model.importedModelRoot.setEnabled(showBody);
    }
    if (model.equippedMesh) {
        model.equippedMesh.setEnabled(showBody);
    }
    if (model.viewmodelRoot) {
        const fistsActive = (model.punchPoseTime ?? 0) > 0 || (model.guardBlend ?? 0) > 0.02;
        model.viewmodelRoot.setEnabled(fpOnFoot && Boolean(model.viewmodelMesh || (fistsActive && model.viewmodelFist)));
    }
}

function updateModelArmIdleRelax(mesh) {
    const model = mesh.metadata;
    const nodes = model?.jointNodes;
    if (!nodes?.upperArmL || !nodes?.handL || !nodes?.upperArmR || !nodes?.handR) {
        model.armIdleRelaxL = 0.045;
        model.armIdleRelaxR = 0.045;
        return;
    }
    mesh.computeWorldMatrix(true);
    if (model.root) {
        model.root.computeWorldMatrix(true);
    }
    const chainOrder = [
        "hips", "spine", "chest", "neck", "head",
        "upperArmL", "forearmL", "handL",
        "upperArmR", "forearmR", "handR",
        "thighL", "shinL", "footL",
        "thighR", "shinR", "footR",
    ];
    for (const name of chainOrder) {
        nodes[name]?.computeWorldMatrix?.(true);
    }
    const proxyInverse = BABYLON.Matrix.Invert(mesh.getWorldMatrix());
    const localPoint = (node) => BABYLON.Vector3.TransformCoordinates(node.getAbsolutePosition(), proxyInverse);
    const measure = (upperNode, handNode, side) => {
        const shoulder = localPoint(upperNode);
        const hand = localPoint(handNode);
        const lateral = side === "L" ? -(hand.x - shoulder.x) : (hand.x - shoulder.x);
        const down = shoulder.y - hand.y;
        return Math.atan2(Math.max(0, lateral), Math.max(0.05, down));
    };
    const targetAngle = 0.2;
    model.armIdleRelaxL = clamp(measure(nodes.upperArmL, nodes.handL, "L") - targetAngle, 0, 0.65);
    model.armIdleRelaxR = clamp(measure(nodes.upperArmR, nodes.handR, "R") - targetAngle, 0, 0.65);
}

function updatePlayerHandSocket(playerMesh) {
    const model = playerMesh.metadata;
    if (!model?.rightHandSocket) {
        return;
    }
    if (model.root?.isEnabled()) {
        if (typeof model.updateHandSocket === "function") {
            model.updateHandSocket(playerMesh);
        } else if (model.handBone) {
            const bone = model.handBone.getAbsolutePosition();
            const root = model.root;
            model.rightHandSocket.position.set(
                root.position.x + bone.x * root.scaling.x,
                root.position.y + bone.y * root.scaling.y,
                root.position.z + bone.z * root.scaling.z,
            );
            model.rightHandSocket.rotation.x = model.socketPitch;
        }
    }
    updatePlayerViewModel(playerMesh, model);
}

function updatePlayerViewModel(playerMesh, model) {
    if (!model.viewmodelRoot) {
        return;
    }
    const fpOnFoot = Boolean(model.firstPerson && model.playerActive && model.controlsEnabled);
    const punching = (model.punchPoseTime ?? 0) > 0;
    const throwTime = model.throwPoseTime ?? 0;
    const guard = fpOnFoot && !model.equippedMesh ? clamp(model.guardBlend ?? 0, 0, 1) : 0;
    const idleTime = model.idleTime ?? 0;

    const punchProgress = punching ? clamp(1 - model.punchPoseTime / PUNCH_POSE_SECONDS, 0, 1) : 0;
    const punchPhases = punching ? getPunchPhases(punchProgress) : { windup: 0, strike: 0, followThrough: 0, presence: 0 };
    const throwPhases = throwTime > 0 ? getThrowPhases(clamp(1 - throwTime / THROW_POSE_SECONDS, 0, 1)) : null;

    const showFists = Boolean(fpOnFoot && !model.equippedMesh && (punching || guard > 0.02));
    let fistsVisible = false;
    let rightFistPunch = 0;
    let leftFistPunch = 0;

    if (model.viewmodelFist && model.viewmodelFistL) {
        model.viewmodelFist.setEnabled(showFists);
        model.viewmodelFistL.setEnabled(showFists);
        fistsVisible = showFists;
        if (showFists) {
            const side = model.punchSide === "L" ? "L" : "R";
            const idleBob = Math.sin(idleTime * 3.1) * 0.008 * guard;
            const baseRight = { x: 0.04, y: -0.03, z: -0.04, rx: 0, ry: 0.32, rz: 0 };
            const baseLeft = { x: -0.44, y: -0.03, z: -0.04, rx: 0, ry: -0.32, rz: 0 };
            const guardRight = { x: -0.04, y: 0.14 + idleBob, z: -0.08, rx: -0.12, ry: 0.44, rz: 0 };
            const guardLeft = { x: -0.46, y: 0.14 - idleBob, z: -0.08, rx: -0.12, ry: -0.44, rz: 0 };
            let r = {
                x: lerp(baseRight.x, guardRight.x, guard),
                y: lerp(baseRight.y, guardRight.y, guard),
                z: lerp(baseRight.z, guardRight.z, guard),
                rx: lerp(baseRight.rx, guardRight.rx, guard),
                ry: lerp(baseRight.ry, guardRight.ry, guard),
                rz: 0,
            };
            let l = {
                x: lerp(baseLeft.x, guardLeft.x, guard),
                y: lerp(baseLeft.y, guardLeft.y, guard),
                z: lerp(baseLeft.z, guardLeft.z, guard),
                rx: lerp(baseLeft.rx, guardLeft.rx, guard),
                ry: lerp(baseLeft.ry, guardLeft.ry, guard),
                rz: 0,
            };
            if (punching) {
                const wind = punchPhases.windup;
                const strike = clamp(punchPhases.strike, 0, 1);
                const follow = clamp(punchPhases.followThrough, 0, 1);
                if (side === "R") {
                    l.x = lerp(l.x, guardLeft.x, punchPhases.presence);
                    l.y = lerp(l.y, guardLeft.y + idleBob, punchPhases.presence);
                    l.z = lerp(l.z, guardLeft.z, punchPhases.presence);
                    l.ry = lerp(l.ry, guardLeft.ry, punchPhases.presence);
                    r.x += 0.12 * wind;
                    r.y -= 0.02 * wind;
                    r.z -= 0.14 * wind;
                    r.ry += 0.35 * wind;
                    r.x = lerp(r.x, -0.18, strike);
                    r.y = lerp(r.y, 0.075, strike);
                    r.z = lerp(r.z, 0.15, strike);
                    r.ry = lerp(r.ry, -0.12, strike);
                    r.rx = lerp(r.rx, -0.18, strike);
                    r.x = lerp(r.x, -0.27, follow * strike);
                    r.z = lerp(r.z, 0.2, follow * strike);
                    r.ry = lerp(r.ry, -0.4, follow * strike);
                    rightFistPunch = strike;
                } else {
                    r.x = lerp(r.x, guardRight.x, punchPhases.presence);
                    r.y = lerp(r.y, guardRight.y - idleBob, punchPhases.presence);
                    r.z = lerp(r.z, guardRight.z, punchPhases.presence);
                    r.ry = lerp(r.ry, guardRight.ry, punchPhases.presence);
                    l.x -= 0.12 * wind;
                    l.y -= 0.02 * wind;
                    l.z -= 0.14 * wind;
                    l.ry -= 0.35 * wind;
                    l.x = lerp(l.x, -0.32, strike);
                    l.y = lerp(l.y, 0.075, strike);
                    l.z = lerp(l.z, 0.15, strike);
                    l.ry = lerp(l.ry, 0.12, strike);
                    l.rx = lerp(l.rx, -0.18, strike);
                    l.x = lerp(l.x, -0.23, follow * strike);
                    l.z = lerp(l.z, 0.2, follow * strike);
                    l.ry = lerp(l.ry, 0.4, follow * strike);
                    leftFistPunch = strike;
                }
            }
            model.viewmodelFist.position.set(r.x, r.y, r.z);
            model.viewmodelFist.rotation.set(r.rx, r.ry, r.rz);
            model.viewmodelFistL.position.set(l.x, l.y, l.z);
            model.viewmodelFistL.rotation.set(l.rx, l.ry, l.rz);
        }
    }

    const showViewModel = Boolean(fpOnFoot && (model.viewmodelMesh || fistsVisible));
    if (model.viewmodelRoot.isEnabled() !== showViewModel) {
        model.viewmodelRoot.setEnabled(showViewModel);
    }
    if (!showViewModel) {
        return;
    }

    // Overhand rock throw animation on the first-person rock viewmodel.
    if (model.viewmodelMesh?.name === "viewmodelrock") {
        if (throwPhases) {
            const { windup, release: rel, followThrough: fol } = throwPhases;
            let px = 0.1 * windup;
            let py = 0.42 * windup;
            let pz = -0.3 * windup;
            let prx = -0.65 * windup;
            if (rel > 0) {
                px = lerp(px, -0.16, rel);
                py = lerp(py, 0.06, rel);
                pz = lerp(pz, 0.38, rel);
                prx = lerp(prx, 0.5, rel);
            }
            if (fol > 0) {
                px = lerp(px, -0.22, fol);
                py = lerp(py, -0.18, fol);
                pz = lerp(pz, 0.26, fol);
            }
            model.viewmodelMesh.position.set(0 + px, 0.02 + py, 0.02 + pz);
            model.viewmodelMesh.rotation.set(prx, 0, 0);
        } else {
            model.viewmodelMesh.position.set(0, 0.02, 0.02);
            model.viewmodelMesh.rotation.set(0, 0, 0);
        }
    }

    const recoil = model.recoil ?? 0;
    const fistPunch = fistsVisible ? Math.max(rightFistPunch, leftFistPunch) : 0;
    const throwLean = throwPhases ? throwPhases.followThrough : 0;
    model.viewmodelRoot.position.set(
        0.25 + Math.sin(idleTime * 0.7) * 0.006 - fistPunch * 0.05,
        -0.24 + Math.sin(idleTime * 1.55) * 0.004 - recoil * 0.008 - fistPunch * 0.02 - throwLean * 0.03,
        0.6 - recoil * 0.045 - fistPunch * 0.04,
    );
    model.viewmodelRoot.rotation.set(
        -recoil * 0.07 + Math.sin(idleTime * 1.55) * 0.006 - fistPunch * 0.04 - throwLean * 0.06,
        Math.sin(idleTime * 0.7) * 0.01,
        0,
    );
}

function equipItem({ scene, playerModel, itemId }) {
    if (!playerModel?.rightHandSocket) {
        return;
    }

    if (playerModel.equippedMesh) {
        playerModel.equippedMesh.dispose(false, true);
        playerModel.equippedMesh = null;
    }
    if (playerModel.viewmodelMesh) {
        playerModel.viewmodelMesh.dispose(false, true);
        playerModel.viewmodelMesh = null;
    }

    if (!["pistol", "ak", "stick", "rock"].includes(itemId)) {
        syncPlayerVisuals(playerModel);
        return;
    }

    const item = createEquippedItemMesh(scene, itemId);
    item.parent = playerModel.rightHandSocket;
    const mount = playerModel.weaponMount?.[itemId];
    if (mount?.position) {
        item.position.set(mount.position[0], mount.position[1], mount.position[2]);
    } else {
        item.position.set(
            itemId === "pistol" ? 0.0 : 0.02,
            itemId === "rock" ? -0.34 : itemId === "pistol" ? -0.07 : -0.04,
            itemId === "rock" ? 0.08 : itemId === "pistol" ? 0.085 : itemId === "ak" ? 0.1 : 0.16,
        );
    }
    if (typeof mount?.scale === "number" && mount.scale !== 1) {
        item.scaling.scaleInPlace(mount.scale);
    }
    item.rotation.y = BABYLON.Tools.ToRadians(itemId === "pistol" || itemId === "ak" ? 4 : -18);
    item.rotation.z = BABYLON.Tools.ToRadians(itemId === "pistol" || itemId === "ak" ? 0 : -32);
    playerModel.equippedMesh = item;

    if (playerModel.viewmodelRoot) {
        const viewmodel = createViewmodelMesh(scene, itemId);
        viewmodel.parent = playerModel.viewmodelRoot;
        playerModel.viewmodelMesh = viewmodel;
    }
    syncPlayerVisuals(playerModel);
}

function createEquippedItemMesh(scene, itemId) {
    if (itemId === "pistol") return createEquippedGunMesh(scene);
    if (itemId === "ak") return createEquippedAkMesh(scene);
    if (itemId === "rock") return createEquippedRockMesh(scene);
    return createEquippedStickMesh(scene);
}

function createViewmodelMesh(scene, itemId) {
    const mesh = createEquippedItemMesh(scene, itemId);
    mesh.name = `viewmodel${itemId}`;
    mesh.isPickable = false;
    if (itemId === "pistol") {
        mesh.rotation.set(0, BABYLON.Tools.ToRadians(-5), 0);
        mesh.scaling.setAll(0.34);
        mesh.position.set(0, 0, 0.05);
    } else if (itemId === "ak") {
        mesh.rotation.set(0, BABYLON.Tools.ToRadians(-4), 0);
        mesh.scaling.setAll(0.24);
        mesh.position.set(0, -0.02, 0.12);
    } else if (itemId === "rock") {
        mesh.rotation.set(0, 0, 0);
        mesh.scaling.setAll(0.5);
        mesh.position.set(0, 0.02, 0.02);
    } else {
        mesh.rotation.set(BABYLON.Tools.ToRadians(82), 0, BABYLON.Tools.ToRadians(-12));
        mesh.scaling.setAll(0.55);
        mesh.position.set(0, 0.09, 0.2);
    }
    const liftMaterial = (material) => {
        if (!material || !material.diffuseColor || material.metadata?.viewmodelLit) return;
        material.metadata = { ...(material.metadata ?? {}), viewmodelLit: true };
        material.diffuseColor = material.diffuseColor.add(new BABYLON.Color3(0.14, 0.14, 0.15));
        material.emissiveColor = material.diffuseColor.scale(0.22);
        material.specularColor = new BABYLON.Color3(0.28, 0.28, 0.3);
    };
    if (mesh.material) liftMaterial(mesh.material);
    for (const child of mesh.getChildMeshes?.() ?? []) {
        liftMaterial(child.material);
    }
    return mesh;
}

function createInputState() {
    const pressed = new Set();
    const mobileJumpButton = document.querySelector("#mobile-jump");
    const mobileCrouchButton = document.querySelector("#mobile-crouch");
    let mobileJumpPressed = false;
    let crouching = false;

    function setCrouch(value) {
        crouching = Boolean(value);
        mobileCrouchButton?.setAttribute("aria-pressed", String(crouching));
    }

    function toggleCrouch() {
        setCrouch(!crouching);
    }

    function onKeyDown(event) {
        if (event.code === "KeyC" && !event.repeat) {
            toggleCrouch();
        }
        pressed.add(event.code);
    }

    function onKeyUp(event) {
        pressed.delete(event.code);
    }

    function onMobileCrouch(event) {
        event.preventDefault();
        event.stopPropagation();
        toggleCrouch();
    }

    function onMobileJumpDown(event) {
        event.preventDefault();
        mobileJumpPressed = true;
        mobileJumpButton?.setPointerCapture?.(event.pointerId);
    }

    function onMobileJumpUp() {
        mobileJumpPressed = false;
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    mobileJumpButton?.addEventListener("pointerdown", onMobileJumpDown);
    mobileJumpButton?.addEventListener("pointerup", onMobileJumpUp);
    mobileJumpButton?.addEventListener("pointercancel", onMobileJumpUp);
    mobileCrouchButton?.addEventListener("pointerdown", onMobileCrouch);

    return {
        get forward() {
            const keyboardForward = Number(pressed.has("KeyW")) - Number(pressed.has("KeyS"));
            return clamp(keyboardForward + getMobileMoveInput().forward + getGamepadMoveInput().forward, -1, 1);
        },
        get right() {
            const keyboardRight = Number(pressed.has("KeyD")) - Number(pressed.has("KeyA"));
            return clamp(keyboardRight + getMobileMoveInput().right + getGamepadMoveInput().right, -1, 1);
        },
        get jump() {
            return pressed.has("KeyJ") || mobileJumpPressed || isGamepadButtonDown(GAMEPAD_BUTTONS.cross);
        },
        get crouching() {
            return crouching;
        },
        toggleCrouch,
        setCrouch,
        dispose() {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
            mobileJumpButton?.removeEventListener("pointerdown", onMobileJumpDown);
            mobileJumpButton?.removeEventListener("pointerup", onMobileJumpUp);
            mobileJumpButton?.removeEventListener("pointercancel", onMobileJumpUp);
            mobileCrouchButton?.removeEventListener("pointerdown", onMobileCrouch);
        },
    };
}

function updatePlayer({ mesh, camera, collisionWorld, terrainWorld, input, movement, desiredDirection, active, controlsEnabled, noclip, deltaSeconds, firstPerson = false }) {
    if (!active) {
        return;
    }

    if (mesh.metadata.death) {
        updatePlayerDeath({ mesh, collisionWorld, terrainWorld, deltaSeconds });
        return;
    }

    if (!controlsEnabled) {
        movement.copyFromFloats(0, 0, 0);
        mesh.metadata.verticalVelocity = 0;
        return;
    }

    const cameraForward = camera.getForwardRay().direction;
    cameraForward.y = 0;

    if (cameraForward.lengthSquared() < 0.0001) {
        return;
    }

    cameraForward.normalize();

    const cameraRight = BABYLON.Vector3.Cross(BABYLON.Axis.Y, cameraForward);
    cameraRight.normalize();
    const aiming = isAiming();
    const crouching = input.crouching;

    desiredDirection.copyFromFloats(0, 0, 0);
    desiredDirection.addInPlace(cameraForward.scale(input.forward));
    desiredDirection.addInPlace(cameraRight.scale(input.right));
    const inputAmount = Math.min(desiredDirection.length(), 1);

    if (firstPerson) {
        // In first person the body always follows the camera yaw; WASD strafes.
        mesh.rotation.y = Math.atan2(cameraForward.x, cameraForward.z);
    } else if (aiming) {
        // Face the aim direction and strafe with WASD, like a third-person shooter.
        const aimTarget = getAimTarget();
        if (aimTarget) {
            mesh.rotation.y = Math.atan2(aimTarget.x - mesh.position.x, aimTarget.z - mesh.position.z);
        } else {
            mesh.rotation.y = Math.atan2(cameraForward.x, cameraForward.z);
        }
    } else if (inputAmount > 0.0001) {
        desiredDirection.normalize();
        mesh.rotation.y = Math.atan2(desiredDirection.x, desiredDirection.z);
    }

    const targetSpeed = inputAmount * (crouching ? CROUCH_SPEED : aiming ? 9.5 : 13);
    const acceleration = targetSpeed > 0 ? 34 : 44;
    const targetVelocity = desiredDirection.scale(targetSpeed);
    const blend = 1 - Math.exp(-acceleration * deltaSeconds);

    movement.x += (targetVelocity.x - movement.x) * blend;
    movement.z += (targetVelocity.z - movement.z) * blend;

    const wasGrounded = mesh.metadata.grounded;
    const jumpPressed = input.jump && !mesh.metadata.jumpWasPressed;
    mesh.metadata.jumpWasPressed = input.jump;
    if (wasGrounded && jumpPressed) {
        if (input.crouching) {
            input.setCrouch(false);
        }
        mesh.metadata.verticalVelocity = JUMP_SPEED;
    }
    mesh.metadata.verticalVelocity -= GRAVITY * deltaSeconds;

    const previousPosition = mesh.position.clone();
    mesh.position.x = clamp(mesh.position.x + movement.x * deltaSeconds, -WORLD_LIMIT, WORLD_LIMIT);
    mesh.position.z = clamp(mesh.position.z + movement.z * deltaSeconds, -WORLD_LIMIT, WORLD_LIMIT);
    const resolvedPosition = noclip
        ? mesh.position
        : collisionWorld.resolveCircleMovement(mesh.position, previousPosition, PLAYER_COLLISION_RADIUS, {
            bottomY: mesh.position.y - PLAYER_HALF_HEIGHT,
            height: input.crouching ? CROUCH_HEIGHT : PLAYER_HEIGHT,
        });
    const collided = !noclip && (resolvedPosition.x !== mesh.position.x || resolvedPosition.z !== mesh.position.z);
    mesh.position.x = resolvedPosition.x;
    mesh.position.z = resolvedPosition.z;
    const groundHeight = terrainWorld?.getHeightAt(mesh.position) ?? 0;
    const fallVelocity = mesh.metadata.verticalVelocity;
    mesh.position.y += fallVelocity * deltaSeconds;
    const floorY = PLAYER_HALF_HEIGHT + groundHeight;
    if (mesh.position.y <= floorY) {
        if (!wasGrounded && fallVelocity < -2.4) {
            const impact = clamp(-fallVelocity / JUMP_SPEED, 0.35, 1.15);
            mesh.metadata.landBlend = Math.max(mesh.metadata.landBlend ?? 0, impact);
        }
        mesh.position.y = floorY;
        mesh.metadata.verticalVelocity = 0;
        mesh.metadata.grounded = true;
    } else {
        mesh.metadata.grounded = false;
    }

    if (collided) {
        movement.scaleInPlace(0.25);
    }

    let aimPitchTarget = 0;
    if (aiming) {
        const aimTarget = getAimTarget();
        if (aimTarget) {
            const dx = aimTarget.x - mesh.position.x;
            const dz = aimTarget.z - mesh.position.z;
            const dy = aimTarget.y - (mesh.position.y + 1.2);
            aimPitchTarget = Math.atan2(dy, Math.max(0.6, Math.hypot(dx, dz)));
        } else {
            const direction = camera.getForwardRay().direction;
            aimPitchTarget = Math.asin(clamp(direction.y, -1, 1));
        }
    }
    mesh.metadata.aimPitchTarget = clamp(aimPitchTarget, -0.65, 0.65);

    updateBlockHumanoid(mesh.metadata, movement, deltaSeconds, input.crouching, mesh.metadata.grounded);
    updateButtSecondaryMotion(mesh.metadata, movement, deltaSeconds);
    updateImportedAnimation(mesh.metadata, movement, mesh.metadata.grounded);
}

function updatePlayerDeath({ mesh, collisionWorld, terrainWorld, deltaSeconds }) {
    const model = mesh.metadata;
    const state = model.death;
    if (!state) {
        return;
    }
    const dt = Math.min(deltaSeconds, 0.05);
    state.time += dt;

    const floorY = PLAYER_HALF_HEIGHT + (terrainWorld?.getHeightAt(mesh.position) ?? 0);
    if (mesh.position.y > floorY + 0.002) {
        model.verticalVelocity = (model.verticalVelocity ?? 0) - GRAVITY * dt;
        mesh.position.y += model.verticalVelocity * dt;
        if (mesh.position.y <= floorY) {
            mesh.position.y = floorY;
            model.verticalVelocity = 0;
        }
    } else {
        mesh.position.y = floorY;
        model.verticalVelocity = 0;
    }
    model.grounded = true;

    const previousPosition = mesh.position.clone();
    mesh.position.x = clamp(mesh.position.x + state.vx * dt, -WORLD_LIMIT, WORLD_LIMIT);
    mesh.position.z = clamp(mesh.position.z + state.vz * dt, -WORLD_LIMIT, WORLD_LIMIT);
    if (collisionWorld?.resolveCircleMovement) {
        const resolved = collisionWorld.resolveCircleMovement(
            mesh.position,
            previousPosition,
            PLAYER_COLLISION_RADIUS,
            { bottomY: mesh.position.y - PLAYER_HALF_HEIGHT, height: 0.9 },
        );
        if (Math.abs(resolved.x - mesh.position.x) > 0.001 || Math.abs(resolved.z - mesh.position.z) > 0.001) {
            state.vx *= -0.2;
            state.vz *= -0.2;
        }
        mesh.position.x = resolved.x;
        mesh.position.z = resolved.z;
    }
    const friction = Math.exp(-4.6 * dt);
    state.vx *= friction;
    state.vz *= friction;

    state.fallVel += ((1 - state.fall) * 115 - state.fallVel * 13) * dt;
    state.fall += state.fallVel * dt;
    if (state.fall > 1.07) {
        state.fall = 1.07;
        state.fallVel *= -0.3;
    } else if (state.fall < 0) {
        state.fall = 0;
        state.fallVel = 0;
    }
    const fallAmount = clamp(state.fall, 0, 1.07);
    const fallBlend = clamp(fallAmount, 0, 1);

    const visualRoot = state.visualRoot ?? model.root;
    if (visualRoot) {
        const baseRotation = state.baseRotation ?? { x: 0, y: 0, z: 0 };
        visualRoot.rotation.x = baseRotation.x + state.fallPitch * fallAmount;
        visualRoot.rotation.z = baseRotation.z + state.fallRoll * fallAmount;
        visualRoot.rotation.y = baseRotation.y + state.yawSpin * state.time * Math.exp(-state.time * 1.4);
        visualRoot.position.y = (state.baseY ?? -PLAYER_HALF_HEIGHT) + 0.12 * fallBlend;
        visualRoot.scaling.y = 1;
    }

    const controller = model.controller;
    if (controller) {
        const t = state.time;
        const settle = Math.exp(-t * 2.6);
        const flail = Math.sin(t * 16 + state.phase) * settle;
        const flail2 = Math.cos(t * 12 + state.phase * 1.4) * settle;
        const buckle = clamp(t / 0.32, 0, 1);
        const crumple = clamp(t / 0.65, 0, 1);
        if (typeof controller.applyRagdoll === "function") {
            controller.applyRagdoll(fallBlend, t, state.phase, settle);
        } else if (typeof controller.add === "function") {
            controller.resetPose();
            controller.add("spine", -0.24 * crumple + 0.14 * flail, 0, 0.1 * flail2);
            controller.add("chest", -0.18 * crumple + 0.1 * flail2, 0.08 * flail, 0.08 * flail2);
            controller.add("neck", -0.12 * crumple, 0.08 * flail2, 0);
            controller.add("head", -0.24 * crumple - 0.1 * flail2, 0.16 * flail, 0.18 * flail2);
            controller.add("upperArmL", -0.22 - 0.28 * crumple + 0.55 * flail, 0, -0.48 - 0.26 * crumple + 0.22 * flail2);
            controller.add("upperArmR", -0.16 - 0.22 * crumple - 0.5 * flail, 0, 0.44 + 0.28 * crumple - 0.2 * flail2);
            controller.add("forearmL", -0.42 * crumple - 0.26 * flail, 0, 0);
            controller.add("forearmR", -0.38 * crumple + 0.24 * flail, 0, 0);
            controller.add("thighL", 0.3 * buckle + 0.18 * crumple + 0.16 * flail, 0, -0.16 - 0.1 * crumple);
            controller.add("thighR", 0.2 * buckle + 0.12 * crumple - 0.14 * flail, 0, 0.16 + 0.1 * crumple);
            controller.add("shinL", 0.62 * buckle + 0.25 * crumple, 0, 0);
            controller.add("shinR", 0.48 * buckle + 0.18 * crumple, 0, 0);
            controller.add("footL", 0.26 * buckle, 0, 0);
            controller.add("footR", 0.2 * buckle, 0, 0);
            controller.add("handR", 0.1, 0, 0);
            controller.setHipsDrop?.(-0.18 * crumple);
            controller.flushPose();
        }
    }

    if (model.equippedMesh?.isEnabled?.()) {
        model.equippedMesh.setEnabled(false);
    }

    if (state.time >= state.duration) {
        model.deathRespawn = true;
    }
}

function updateButtSecondaryMotion(model, movement, deltaSeconds) {
    if (!model?.buttJigglePivot || !model.fallbackModel.isEnabled()) return;
    const moveAmount = Math.min(Math.hypot(movement.x, movement.z) / 13, 1);
    const targetPitch = Math.sin(model.walkTime * 2.1) * 0.14 * moveAmount;
    const targetRoll = Math.sin(model.walkTime) * 0.055 * moveAmount;
    let remaining = Math.min(deltaSeconds, 0.1);
    while (remaining > 0) {
        const dt = Math.min(remaining, 1 / 120);
        model.buttMotion.pitchVelocity += ((targetPitch - model.buttMotion.pitch) * 68 - model.buttMotion.pitchVelocity * 14) * dt;
        model.buttMotion.rollVelocity += ((targetRoll - model.buttMotion.roll) * 58 - model.buttMotion.rollVelocity * 13) * dt;
        model.buttMotion.pitch += model.buttMotion.pitchVelocity * dt;
        model.buttMotion.roll += model.buttMotion.rollVelocity * dt;
        remaining -= dt;
    }
    model.buttJigglePivot.rotation.x = model.buttMotion.pitch;
    model.buttJigglePivot.rotation.z = model.buttMotion.roll;
}

function updateImportedAnimation(model, movement, grounded) {
    if (!model?.animationByName) return;
    const speed = Math.hypot(movement.x, movement.z);
    const desired = !grounded ? "jump" : speed > 7 ? "run" : speed > 0.25 ? "walk" : "idle";
    const next = [...model.animationByName].find(([name]) => name.includes(desired))?.[1]
        ?? [...model.animationByName].find(([name]) => name.includes("idle"))?.[1];
    if (next && next !== model.activeAnimation) {
        model.activeAnimation?.stop();
        next.start(true, 1, next.from, next.to, false);
        model.activeAnimation = next;
    }
}

function applyCutscenePose(mesh, poseName) {
    const playerModel = mesh.metadata;
    mesh.rotation.x = 0;
    mesh.rotation.z = 0;
    mesh.position.y = PLAYER_HALF_HEIGHT;

    if (playerModel) {
        playerModel.crouchBlend = 0;
        playerModel.shootBlend = 0;
        playerModel.recoil = 0;
        playerModel.aimBlend = 0;
        playerModel.aimPitch = 0;
        playerModel.aimPitchTarget = 0;
        playerModel.airBlend = 0;
        playerModel.landBlend = 0;
        playerModel.punchPoseTime = 0;
        playerModel.throwPoseTime = 0;
        playerModel.guardBlend = 0;
    }

    const controller = playerModel?.controller;
    if (playerModel?.fallbackModel) {
        playerModel.fallbackModel.position.y = -PLAYER_HALF_HEIGHT;
        playerModel.fallbackModel.scaling.y = 1;
    }
    if (!controller) {
        return;
    }
    controller.reset();

    if (poseName === "lying") {
        mesh.rotation.z = BABYLON.Tools.ToRadians(86);
        mesh.rotation.x = BABYLON.Tools.ToRadians(-4);
        mesh.position.y = 0.44;

        controller.add("spine", BABYLON.Tools.ToRadians(-8), 0, 0);
        controller.add("chest", BABYLON.Tools.ToRadians(-4), 0, 0);
        controller.add("head", BABYLON.Tools.ToRadians(-10), 0, 0);
        controller.add("upperArmL", BABYLON.Tools.ToRadians(18), 0, -0.35);
        controller.add("upperArmR", BABYLON.Tools.ToRadians(-22), 0, 0.35);
        controller.add("forearmL", -0.3, 0, 0);
        controller.add("forearmR", -0.25, 0, 0);
        controller.add("thighL", BABYLON.Tools.ToRadians(9), 0, -0.08);
        controller.add("thighR", BABYLON.Tools.ToRadians(-13), 0, 0.08);
        controller.add("shinL", 0.18, 0, 0);
        controller.add("shinR", 0.12, 0, 0);
        controller.flushPose(0);
        return;
    }

    if (poseName === "dazed") {
        controller.add("spine", BABYLON.Tools.ToRadians(7), 0, 0);
        controller.add("head", BABYLON.Tools.ToRadians(12), 0, 0);
        controller.add("upperArmL", BABYLON.Tools.ToRadians(16), 0, -0.18);
        controller.add("upperArmR", BABYLON.Tools.ToRadians(14), 0, 0.18);
        controller.add("forearmL", -0.2, 0, 0);
        controller.add("forearmR", -0.2, 0, 0);
        controller.add("thighL", BABYLON.Tools.ToRadians(-4), 0, 0);
        controller.add("thighR", BABYLON.Tools.ToRadians(4), 0, 0);
        controller.flushPose(0);
    }
}

function updateBlockHumanoid(playerModel, movement, deltaSeconds, crouching = false, grounded = true) {
    if (!playerModel) {
        return;
    }

    playerModel.shootPoseTime = Math.max(0, playerModel.shootPoseTime - deltaSeconds);
    playerModel.punchPoseTime = Math.max(0, (playerModel.punchPoseTime ?? 0) - deltaSeconds);
    playerModel.throwPoseTime = Math.max(0, (playerModel.throwPoseTime ?? 0) - deltaSeconds);
    playerModel.recoil *= Math.exp(-13 * deltaSeconds);
    if (playerModel.recoil < 0.001) {
        playerModel.recoil = 0;
    }

    const shootTarget = playerModel.shootPoseTime > 0 ? 1 : 0;
    playerModel.shootBlend += (shootTarget - playerModel.shootBlend) * (1 - Math.exp(-(shootTarget ? 26 : 12) * deltaSeconds));
    const crouchTarget = crouching ? 1 : 0;
    playerModel.crouchBlend += (crouchTarget - playerModel.crouchBlend) * (1 - Math.exp(-12 * deltaSeconds));
    playerModel.aimPitch += ((playerModel.aimPitchTarget ?? 0) - playerModel.aimPitch) * (1 - Math.exp(-10 * deltaSeconds));

    const crouch = playerModel.crouchBlend;
    if (playerModel.importedModelRoot) {
        playerModel.importedModelRoot.scaling.y = 1 - 0.24 * crouch;
    }

    // Jump/landing blend weights are updated even while the body is hidden so state stays in sync.
    const airTarget = grounded ? 0 : 1;
    playerModel.airBlend = (playerModel.airBlend ?? 0) + (airTarget - (playerModel.airBlend ?? 0)) * (1 - Math.exp(-14 * deltaSeconds));
    if (playerModel.airBlend < 0.001) playerModel.airBlend = 0;
    playerModel.landBlend = (playerModel.landBlend ?? 0) * Math.exp(-7.5 * deltaSeconds);
    if (playerModel.landBlend < 0.002) playerModel.landBlend = 0;

    const aimingUnarmed = isAiming() && !playerModel.equippedMesh;
    const guardTarget = aimingUnarmed ? 1 : 0;
    playerModel.guardBlend = (playerModel.guardBlend ?? 0) + (guardTarget - (playerModel.guardBlend ?? 0)) * (1 - Math.exp(-12 * deltaSeconds));
    if (playerModel.guardBlend < 0.001) playerModel.guardBlend = 0;

    if (!playerModel.fallbackModel.isEnabled()) {
        return;
    }

    const speed = Math.hypot(movement.x, movement.z);
    const moveAmount = Math.min(speed / 13, 1);

    playerModel.walkTime += deltaSeconds * WALK_CYCLE_SPEED * (0.25 + moveAmount);
    playerModel.idleTime = (playerModel.idleTime ?? 0) + deltaSeconds;
    const idleTime = playerModel.idleTime;
    const idleWeight = Math.max(0, 1 - moveAmount * 1.7)
        * (1 - Math.max(playerModel.shootBlend, playerModel.aimBlend) * 0.85)
        * (grounded ? 1 : 0);
    const breathe = Math.sin(idleTime * 1.55);
    const sway = Math.sin(idleTime * 0.7);
    const micro = Math.sin(idleTime * 0.42 + 0.9);

    const stride = Math.sin(playerModel.walkTime) * moveAmount;
    const counterStride = Math.sin(playerModel.walkTime + Math.PI) * moveAmount;
    const bob = Math.abs(Math.sin(playerModel.walkTime)) * 0.05 * moveAmount;
    const lean = -0.12 * moveAmount;

    let torsoX = lean - crouch * 0.2;
    let leftArmX = counterStride * 0.65;
    let rightArmX = stride * 0.65;
    let leftArmZ = -(playerModel.armIdleRelaxL ?? 0.045);
    let rightArmZ = (playerModel.armIdleRelaxR ?? 0.045);
    let leftLegX = stride * 0.48;
    let rightLegX = counterStride * 0.48;

    if (moveAmount < 0.02) {
        torsoX *= 0.8;
        leftArmX *= 0.8;
        rightArmX *= 0.8;
        leftLegX *= 0.8;
        rightLegX *= 0.8;
    }

    const shootBlend = playerModel.shootBlend;
    if (shootBlend > 0.001) {
        rightArmX = lerp(rightArmX, -1.22 - playerModel.recoil * 0.18, shootBlend);
        rightArmZ = lerp(rightArmZ, -0.16, shootBlend);
        torsoX -= 0.07 * shootBlend;
    }

    const aimingRifle = isAiming()
        && (playerModel.equippedMesh?.name === "equippedPistol" || playerModel.equippedMesh?.name === "equippedAk");
    const aimBlendTarget = aimingRifle ? 1 : 0;
    playerModel.aimBlend += (aimBlendTarget - playerModel.aimBlend) * (1 - Math.exp(-14 * deltaSeconds));

    const aimBlend = playerModel.aimBlend;
    if (aimBlend > 0.01) {
        const pitch = playerModel.aimPitch;
        const recoil = playerModel.recoil;
        const sway = Math.sin(playerModel.walkTime * 2) * moveAmount * 0.022;
        rightArmX = lerp(rightArmX, -1.44 - pitch * 0.55 - recoil * 0.2 + sway, aimBlend);
        rightArmZ = lerp(rightArmZ, -0.1, aimBlend);
        leftArmX = lerp(leftArmX, -1.34 - pitch * 0.45 - recoil * 0.08 + sway * 0.8, aimBlend);
        leftArmZ = lerp(leftArmZ, 0.16, aimBlend);
        torsoX = lerp(torsoX, -0.04 + pitch * 0.16 - recoil * 0.05 - crouch * 0.12, aimBlend);
    }

    if (idleWeight > 0.001) {
        torsoX += 0.014 * breathe * idleWeight;
        leftArmX += 0.035 * idleWeight + breathe * 0.01 * idleWeight;
        rightArmX += 0.035 * idleWeight + breathe * 0.01 * idleWeight;
        leftArmZ -= 0.006 * breathe * idleWeight;
        rightArmZ += 0.006 * breathe * idleWeight;
    }

    const air = playerModel.airBlend ?? 0;
    const land = playerModel.landBlend ?? 0;
    const verticalVelocity = playerModel.verticalVelocity ?? 0;
    const vyNorm = clamp(verticalVelocity / JUMP_SPEED, -1.3, 1.3);
    const rise = clamp(vyNorm, 0, 1);
    const fall = clamp(-vyNorm, 0, 1.2);
    const rawTuck = clamp(1 - Math.abs(vyNorm) / 0.55, 0, 1);
    const tuck = rawTuck * rawTuck * (3 - 2 * rawTuck);
    const armAimGuard = Math.max(playerModel.aimBlend ?? 0, playerModel.shootBlend ?? 0);

    if (air > 0.001) {
        torsoX += (-0.09 * rise - 0.18 * tuck + 0.05 * fall) * air;
        const armWeight = air * (1 - armAimGuard * 0.8);
        if (armWeight > 0.001) {
            // Keep the weapon hand tucked in while the free arm opens for balance.
            const rightJumpX = -0.34 - tuck * 0.22 - rise * 0.10;
            const leftJumpX = -0.30 - tuck * 0.36 - fall * 0.28;
            rightArmX = lerp(rightArmX, rightJumpX, armWeight);
            rightArmZ = lerp(rightArmZ, 0.22 + fall * 0.10, armWeight);
            leftArmX = lerp(leftArmX, leftJumpX, armWeight);
            leftArmZ = lerp(leftArmZ, -0.36 - fall * 0.30, armWeight);
        }
    }
    if (land > 0.001) {
        torsoX -= 0.22 * land;
        const armLand = land * (1 - armAimGuard * 0.85);
        if (armLand > 0.001) {
            leftArmX += 0.12 * armLand;
            rightArmX += 0.10 * armLand;
            leftArmZ -= 0.20 * armLand;
            rightArmZ += 0.16 * armLand;
        }
    }

    const guard = clamp(playerModel.guardBlend ?? 0, 0, 1);
    const punchTime = playerModel.punchPoseTime ?? 0;
    const punchPhases = punchTime > 0
        ? getPunchPhases(1 - punchTime / PUNCH_POSE_SECONDS)
        : { windup: 0, strike: 0, followThrough: 0, presence: 0 };
    const punchSide = playerModel.punchSide === "L" ? "L" : "R";
    const punchSign = punchSide === "R" ? 1 : -1;
    const throwTime = playerModel.throwPoseTime ?? 0;
    const throwPhases = throwTime > 0
        ? getThrowPhases(1 - throwTime / THROW_POSE_SECONDS)
        : { windup: 0, release: 0, followThrough: 0 };

    const guardBob = Math.sin(idleTime * 3.1) * 0.025 * guard;
    if (guard > 0.001) {
        leftArmX = lerp(leftArmX, -1.2 + guardBob, guard);
        rightArmX = lerp(rightArmX, -1.1 - guardBob, guard);
        leftArmZ = lerp(leftArmZ, 0.04, guard);
        rightArmZ = lerp(rightArmZ, -0.02, guard);
        torsoX -= 0.07 * guard;
    }

    if (punchPhases.presence > 0.001) {
        const { windup, strike, followThrough, presence } = punchPhases;
        const coil = windup * (1 - Math.min(1, strike * 1.15));
        const extend = clamp(strike, 0, 1);
        const follow = clamp(followThrough, 0, 1);
        const offGuard = Math.max(guard, presence);
        const offBob = Math.sin(idleTime * 3.1) * 0.02 * offGuard;
        if (punchSide === "R") {
            leftArmX = lerp(leftArmX, -1.15 + offBob, offGuard);
            leftArmZ = lerp(leftArmZ, 0.04, offGuard);
            rightArmX = lerp(rightArmX, 0.42, coil * 0.92);
            rightArmZ = lerp(rightArmZ, -0.02, coil * 0.92);
            rightArmX = lerp(rightArmX, -1.68, extend);
            rightArmZ = lerp(rightArmZ, -0.16 - 0.24 * follow, extend);
            if (follow > 0.001) {
                rightArmX = lerp(rightArmX, -1.28, follow * 0.48);
            }
        } else {
            rightArmX = lerp(rightArmX, -1.06 - offBob, offGuard);
            rightArmZ = lerp(rightArmZ, -0.02, offGuard);
            leftArmX = lerp(leftArmX, 0.42, coil * 0.92);
            leftArmZ = lerp(leftArmZ, 0.02, coil * 0.92);
            leftArmX = lerp(leftArmX, -1.68, extend);
            leftArmZ = lerp(leftArmZ, 0.16 + 0.24 * follow, extend);
            if (follow > 0.001) {
                leftArmX = lerp(leftArmX, -1.28, follow * 0.48);
            }
        }
        torsoX -= 0.10 * extend + 0.16 * follow - 0.08 * coil;
    }

    if (throwTime > 0) {
        const wind = clamp(throwPhases.windup, 0, 1);
        const rel = clamp(throwPhases.release, 0, 1);
        const fol = clamp(throwPhases.followThrough, 0, 1);
        torsoX += 0.18 * wind - 0.28 * rel - 0.14 * fol;
        rightArmX = lerp(rightArmX, -2.38, wind);
        rightArmZ = lerp(rightArmZ, 0.16, wind);
        rightArmX = lerp(rightArmX, -1.34, rel);
        rightArmZ = lerp(rightArmZ, -0.10, rel);
        rightArmX = lerp(rightArmX, -0.42, fol * 0.85);
        rightArmZ = lerp(rightArmZ, -0.28, fol * 0.85);
        leftArmX = lerp(leftArmX, -1.08, Math.max(wind, rel));
        leftArmZ = lerp(leftArmZ, 0.12, Math.max(wind, rel));
        leftArmX = lerp(leftArmX, -0.52, fol * 0.8);
    }

    if (playerModel.usesImportedSkeleton || playerModel.usesCousinSkeleton) {
        playerModel.fallbackModel.scaling.y = 1;
        playerModel.fallbackModel.position.y = -PLAYER_HALF_HEIGHT + bob * 0.55;
    } else {
        playerModel.fallbackModel.scaling.y = 1 - 0.34 * crouch;
        playerModel.fallbackModel.position.y = -PLAYER_HALF_HEIGHT + bob - 0.05 * crouch + (breathe * 0.005 + sway * 0.003) * idleWeight;
    }
    playerModel.socketPitch = rightArmX;

    const controller = playerModel.controller;
    if (!controller) {
        return;
    }
    controller.resetPose();
    const punchTwist = (0.42 * punchPhases.followThrough - 0.26 * punchPhases.windup) * punchSign;
    const throwTwist = -0.24 * throwPhases.windup + 0.34 * throwPhases.release + 0.16 * throwPhases.followThrough;
    const torsoTwist = punchTwist + throwTwist;
    controller.add("hips", 0, torsoTwist * 0.3, 0);
    controller.add("spine", torsoX * 0.55, sway * 0.018 * idleWeight + torsoTwist * 0.55, sway * 0.018 * idleWeight);
    controller.add("chest", torsoX * 0.45 - 0.014 * idleWeight + 0.018 * breathe * idleWeight, torsoTwist * 0.75, 0);
    controller.add("head", -playerModel.aimPitch * 0.3 * aimBlend - torsoX * 0.25 + breathe * 0.012 * idleWeight, micro * 0.1 * idleWeight - torsoTwist * 0.65, Math.sin(idleTime * 0.55) * 0.02 * idleWeight);
    controller.add("upperArmL", leftArmX, 0, leftArmZ);
    controller.add("upperArmR", rightArmX, 0, rightArmZ);
    const elbowBendL = 0.16 + Math.max(0, -leftArmX) * 0.42;
    const elbowBendR = 0.16 + Math.max(0, -rightArmX) * 0.42;
    let finalElbowL = elbowBendL;
    let finalElbowR = elbowBendR;
    if (guard > 0.001) {
        finalElbowL = lerp(finalElbowL, 2.08, guard);
        finalElbowR = lerp(finalElbowR, 2.16, guard);
    }
    if (punchPhases.presence > 0.001) {
        const windup = punchPhases.windup;
        const extend = clamp(punchPhases.strike, 0, 1);
        const presence = punchPhases.presence;
        if (punchSide === "R") {
            finalElbowL = lerp(finalElbowL, 2.05, presence);
            finalElbowR = lerp(finalElbowR, 2.25, Math.max(0, windup - extend));
            finalElbowR = lerp(finalElbowR, 0.04, extend);
        } else {
            finalElbowR = lerp(finalElbowR, 2.05, presence);
            finalElbowL = lerp(finalElbowL, 2.25, Math.max(0, windup - extend));
            finalElbowL = lerp(finalElbowL, 0.04, extend);
        }
    }
    if (throwTime > 0) {
        const wind = clamp(throwPhases.windup, 0, 1);
        const rel = clamp(throwPhases.release, 0, 1);
        const fol = clamp(throwPhases.followThrough, 0, 1);
        finalElbowR = lerp(finalElbowR, 1.55, wind);
        finalElbowR = lerp(finalElbowR, 0.06, rel);
        finalElbowR = lerp(finalElbowR, 0.34, fol * 0.9);
        finalElbowL = lerp(finalElbowL, 0.7, wind);
        finalElbowL = lerp(finalElbowL, 0.34, rel);
    }
    controller.add("forearmL", -finalElbowL, 0, -leftArmZ * 0.4);
    controller.add("forearmR", -finalElbowR, 0, -rightArmZ * 0.4);
    const crouchThigh = crouch * 0.95;
    const crouchShin = crouch * 1.65;
    const crouchFoot = crouch * 0.62;
    let thighLX = leftLegX + crouchThigh;
    let thighRX = rightLegX + crouchThigh;
    let shinLX = Math.max(0, -stride) * 0.75 + crouchShin;
    let shinRX = Math.max(0, -counterStride) * 0.75 + crouchShin;
    let footLX = crouchFoot - Math.max(0, stride) * 0.2;
    let footRX = crouchFoot - Math.max(0, counterStride) * 0.2;
    let thighLZ = -0.14 * crouch;
    let thighRZ = 0.14 * crouch;

    if (air > 0.001) {
        const airThighL = 0.30 + tuck * 0.46 + rise * 0.10 - fall * 0.10 + tuck * 0.08;
        const airThighR = 0.30 + tuck * 0.46 + rise * 0.10 - fall * 0.10 - tuck * 0.05;
        const airShinL = 0.46 + tuck * 0.82 - fall * 0.14;
        const airShinR = 0.46 + tuck * 0.82 - fall * 0.14 - tuck * 0.04;
        const airFoot = -0.16 - tuck * 0.16 - rise * 0.06;
        thighLX = lerp(thighLX, airThighL, air);
        thighRX = lerp(thighRX, airThighR, air);
        shinLX = lerp(shinLX, airShinL, air);
        shinRX = lerp(shinRX, airShinR, air);
        footLX = lerp(footLX, airFoot, air);
        footRX = lerp(footRX, airFoot, air);
        thighLZ = lerp(thighLZ, -0.06, air);
        thighRZ = lerp(thighRZ, 0.06, air);
    }
    if (land > 0.001) {
        thighLX += 0.55 * land;
        thighRX += 0.55 * land;
        shinLX += 0.95 * land;
        shinRX += 0.95 * land;
        footLX += 0.42 * land;
        footRX += 0.42 * land;
        thighLZ -= 0.05 * land;
        thighRZ += 0.05 * land;
    }
    if (guard > 0.001) {
        thighLX += 0.12 * guard;
        thighRX += 0.1 * guard;
        shinLX += 0.24 * guard;
        shinRX += 0.2 * guard;
        footLX += 0.08 * guard;
        footRX += 0.065 * guard;
        thighLZ -= 0.07 * guard;
        thighRZ += 0.07 * guard;
    }
    if (punchPhases.presence > 0.001) {
        const weight = (punchPhases.strike + punchPhases.followThrough) * 0.5;
        thighLX += 0.06 * weight;
        shinLX += 0.12 * weight;
        footLX += 0.045 * weight;
        thighRX += 0.04 * weight;
        shinRX += 0.09 * weight;
        footRX += 0.03 * weight;
        thighLZ -= 0.04 * punchPhases.presence;
        thighRZ += 0.04 * punchPhases.presence;
    }
    const throwStance = Math.max(
        throwPhases.windup * 0.55,
        throwPhases.release,
        throwPhases.followThrough,
    );
    if (throwStance > 0.001) {
        thighLX += 0.08 * throwStance;
        shinLX += 0.16 * throwStance;
        footLX += 0.06 * throwStance;
        thighRX += 0.05 * throwStance;
        shinRX += 0.1 * throwStance;
        footRX += 0.04 * throwStance;
        thighLZ -= 0.05 * throwStance;
        thighRZ += 0.05 * throwStance;
    }
    controller.add("thighL", thighLX, 0, thighLZ);
    controller.add("thighR", thighRX, 0, thighRZ);
    controller.add("shinL", shinLX, 0, 0);
    controller.add("shinR", shinRX, 0, 0);
    controller.add("footL", footLX, 0, 0);
    controller.add("footR", footRX, 0, 0);

    // Relax the weapon wrist so the hand follows the pistol instead of bending back,
    // and bring the support hand in under the grip while aiming.
    const aimNow = playerModel.aimBlend ?? 0;
    const shootNow = playerModel.shootBlend ?? 0;
    controller.add("handR", shootNow * 0.24 + aimNow * 0.44 + guard * 0.3 + (punchSide === "R" ? punchPhases.presence * 0.14 : 0) + throwPhases.release * 0.22, 0, 0);
    controller.add("handL", aimNow * 0.36 + guard * 0.3 + (punchSide === "L" ? punchPhases.presence * 0.14 : 0), 0, 0);

    if (playerModel.usesImportedSkeleton || playerModel.usesCousinSkeleton) {
        const punchDrop = Math.max(punchPhases.windup * 0.5, punchPhases.followThrough) * 0.05;
        controller.setHipsDrop?.(-0.27 * crouch - 0.24 * land - 0.05 * guard - punchDrop - 0.045 * throwStance);
    }
    controller.flushPose(0);
}

function getPunchPhases(progress) {
    const p = clamp(progress, 0, 1);
    const easeOutQuad = (t) => 1 - (1 - clamp(t, 0, 1)) ** 2;
    const easeInOutQuad = (t) => {
        const x = clamp(t, 0, 1);
        return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
    };
    const easeOutCubic = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;
    const windup = p < 0.24
        ? easeOutCubic(p / 0.24)
        : p < 0.4
            ? 1 - easeInOutQuad((p - 0.24) / 0.16)
            : 0;
    const strike = p < 0.24
        ? 0
        : p < 0.54
            ? easeOutCubic((p - 0.24) / 0.3)
            : p < 0.8
                ? 1
                : 1 - easeInOutQuad((p - 0.8) / 0.2);
    const followThrough = p < 0.24
        ? 0
        : p < 0.6
            ? easeOutCubic((p - 0.24) / 0.36)
            : p < 0.86
                ? 1
                : 1 - easeInOutQuad((p - 0.86) / 0.14);
    return {
        windup,
        strike,
        followThrough,
        release: strike,
        presence: clamp(windup + strike + followThrough, 0, 1),
    };
}

function getThrowPhases(progress) {
    const p = clamp(progress, 0, 1);
    const easeOutCubic = (t) => 1 - (1 - clamp(t, 0, 1)) ** 3;
    const easeInOutQuad = (t) => {
        const x = clamp(t, 0, 1);
        return x < 0.5 ? 2 * x * x : 1 - ((-2 * x + 2) ** 2) / 2;
    };
    const windup = p < 0.38
        ? easeOutCubic(p / 0.38)
        : p < 0.5
            ? 1 - easeInOutQuad((p - 0.38) / 0.12)
            : 0;
    const release = p < 0.38
        ? 0
        : p < 0.56
            ? easeOutCubic((p - 0.38) / 0.18)
            : p < 0.74
                ? 1
                : 1 - easeInOutQuad((p - 0.74) / 0.26);
    const followThrough = p < 0.38
        ? 0
        : p < 0.64
            ? easeOutCubic((p - 0.38) / 0.26)
            : p < 0.84
                ? 1
                : 1 - easeInOutQuad((p - 0.84) / 0.16);
    return { windup, release, followThrough };
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function lerp(from, to, amount) {
    return from + (to - from) * amount;
}
