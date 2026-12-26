import {
    createEquippedAkMesh,
    createEquippedGunMesh,
    createEquippedRockMesh,
    createEquippedStickMesh,
} from "./items.js";
import { getAimTarget, isAiming } from "./aiming.js";
import { GAMEPAD_BUTTONS, consumeGamepadButton, getGamepadMoveInput, isGamepadButtonDown } from "./gamepad.js";
import { getMobileMoveInput } from "./mobileInput.js";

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

export function createPlayerController({ scene, camera, collisionWorld, terrainWorld = null }) {
    const mesh = createPlayerMesh(scene);
    const input = createInputState();
    const movement = new BABYLON.Vector3();
    const desiredDirection = new BABYLON.Vector3();
    let active = true;
    let controlsEnabled = true;
    let noclip = false;
    let health = PLAYER_MAX_HEALTH;
    let damageFlash = 0;
    let damageGrace = 0;
    mesh.metadata.verticalVelocity = 0;
    mesh.metadata.grounded = true;
    mesh.metadata.jumpWasPressed = false;

    mesh.position.set(0, PLAYER_HALF_HEIGHT, 0);
    loadPlayerModel(scene, mesh);

    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;
        damageFlash = Math.max(0, damageFlash - deltaSeconds * 1.7);
        damageGrace = Math.max(0, damageGrace - deltaSeconds);
        const crouchToggle = consumeGamepadButton(GAMEPAD_BUTTONS.l3);
        if (crouchToggle && active && controlsEnabled) {
            input.toggleCrouch();
        }
        updatePlayer({ mesh, camera, collisionWorld, terrainWorld, input, movement, desiredDirection, active, controlsEnabled, noclip, deltaSeconds });
    });

    return {
        mesh,
        get active() {
            return active;
        },
        get controlsEnabled() {
            return controlsEnabled;
        },
        equipItem(itemId) {
            equipItem({ scene, playerModel: mesh.metadata, itemId });
        },
        playShootAnimation() {
            mesh.metadata.shootPoseTime = SHOOT_POSE_SECONDS;
            mesh.metadata.recoil = Math.min(1.5, (mesh.metadata.recoil ?? 0) + 1);
        },
        getMuzzlePosition() {
            return getMuzzlePosition(mesh);
        },
        getThrowPosition() {
            return getHandPosition(mesh);
        },
        facePoint(point) {
            facePoint(mesh, point);
        },
        setActive(nextActive) {
            active = nextActive;
            mesh.setEnabled(nextActive);
            movement.copyFromFloats(0, 0, 0);
            if (!nextActive) {
                mesh.metadata.verticalVelocity = 0;
                mesh.metadata.grounded = true;
            }
        },
        setControlsEnabled(nextEnabled) {
            controlsEnabled = nextEnabled;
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
        applyDamage(amount) {
            if (health <= 0 || damageGrace > 0) {
                return { health, died: false };
            }

            health = Math.max(0, health - Math.max(0, amount));
            damageFlash = 1;
            damageGrace = DAMAGE_GRACE_SECONDS;

            if (health > 0) {
                return { health, died: false };
            }

            health = PLAYER_MAX_HEALTH;
            damageFlash = 1;
            mesh.position.set(0, PLAYER_HALF_HEIGHT, 0);
            mesh.rotation.y = 0;
            mesh.metadata.verticalVelocity = 0;
            mesh.metadata.grounded = true;
            movement.copyFromFloats(0, 0, 0);
            desiredDirection.copyFromFloats(0, 0, 0);
            input.setCrouch(false);
            return { health, died: true };
        },
        setNoclip(nextNoclip) {
            noclip = nextNoclip;
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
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
        return response.ok;
    } catch {
        return false;
    }
}

function createPlayerMesh(scene) {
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
    mesh.metadata = createBlockHumanoid(scene, mesh);

    return mesh;
}

function createBlockHumanoid(scene, parent) {
    const skin = makeMaterial(scene, "playerSkin", 0.78, 0.58, 0.42);
    const shirt = makeMaterial(scene, "playerShirt", 0.13, 0.3, 0.72);
    const pants = makeMaterial(scene, "playerPants", 0.12, 0.13, 0.16);
    const shoes = makeMaterial(scene, "playerShoes", 0.035, 0.035, 0.04);
    const hair = makeMaterial(scene, "playerHair", 0.08, 0.045, 0.025);
    const hat = makeMaterial(scene, "playerHat", 0.48, 0.28, 0.11);

    const fallbackModel = new BABYLON.TransformNode("playerBlockHumanoid", scene);
    fallbackModel.parent = parent;
    fallbackModel.position.y = -PLAYER_HALF_HEIGHT;

    const torso = addBodySphere(scene, fallbackModel, "playerTorso", 1, [0, 1.12, 0], [0.88, 0.98, 0.5], shirt, 12, 8);
    addBodySphere(scene, fallbackModel, "playerWaist", 1, [0, 0.83, 0], [0.76, 0.46, 0.46], pants, 12, 7);
    addBodyCylinder(scene, fallbackModel, "playerNeck", { diameterTop: 0.24, diameterBottom: 0.28, height: 0.2, tessellation: 10 }, [0, 1.6, 0], skin);
    addBodySphere(scene, fallbackModel, "playerHead", 1, [0, 1.94, 0], [0.57, 0.61, 0.52], skin, 14, 9);
    addBodySphere(scene, fallbackModel, "playerJaw", 1, [0, 1.78, 0.04], [0.44, 0.3, 0.42], skin, 12, 7);
    addBodySphere(scene, fallbackModel, "playerHair", 1, [0, 2.17, -0.02], [0.6, 0.34, 0.54], hair, 12, 7);
    addBodyCylinder(scene, fallbackModel, "playerHatBrim", { diameter: 0.86, height: 0.075, tessellation: 20 }, [0, 2.34, 0.03], hat).scaling.z = 0.86;
    addBodySphere(scene, fallbackModel, "playerHatCrown", 1, [0, 2.5, -0.02], [0.5, 0.3, 0.43], hat, 12, 7);

    const leftArm = createLimb(scene, fallbackModel, "playerLeftArm", [-0.58, 1.17, 0], shirt, skin);
    const rightArm = createLimb(scene, fallbackModel, "playerRightArm", [0.58, 1.17, 0], shirt, skin);
    const leftLeg = createLeg(scene, fallbackModel, "playerLeftLeg", [-0.22, 0.38, 0], pants, shoes);
    const rightLeg = createLeg(scene, fallbackModel, "playerRightLeg", [0.22, 0.38, 0], pants, shoes);
    const buttJigglePivot = new BABYLON.TransformNode("playerButtJigglePivot", scene);
    buttJigglePivot.parent = fallbackModel;
    buttJigglePivot.position.set(0, 0.79, -0.2);
    for (const side of [-1, 1]) {
        const glute = BABYLON.MeshBuilder.CreateSphere("playerSoftHip", { diameter: 0.42, segments: 10 }, scene);
        glute.parent = buttJigglePivot;
        glute.position.set(side * 0.17, -0.08, -0.035);
        glute.scaling.set(1, 0.82, 0.78);
        glute.material = pants;
    }
    const rightHandSocket = new BABYLON.TransformNode("playerRightHandSocket", scene);
    rightHandSocket.parent = rightArm;
    rightHandSocket.position.set(0, -0.74, 0.16);

    return {
        fallbackModel,
        torso,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
        buttJigglePivot,
        buttMotion: { pitch: 0, roll: 0, pitchVelocity: 0, rollVelocity: 0 },
        rightHandSocket,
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

function addBodySphere(scene, parent, name, diameter, position, scaling, material, segments = 12, rings = 8) {
    const mesh = BABYLON.MeshBuilder.CreateSphere(name, { diameter, segments, slice: 1 }, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.scaling.set(scaling[0], scaling[1], scaling[2]);
    mesh.material = material;
    return mesh;
}

function addBodyCylinder(scene, parent, name, options, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateCylinder(name, { tessellation: 12, ...options }, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function createLimb(scene, parent, name, position, sleeveMaterial, handMaterial) {
    const limbRoot = new BABYLON.TransformNode(name, scene);
    limbRoot.parent = parent;
    limbRoot.position.set(position[0], position[1], position[2]);

    const sleeve = BABYLON.MeshBuilder.CreateCylinder(`${name}Sleeve`, { diameterTop: 0.25, diameterBottom: 0.29, height: 0.56, tessellation: 10 }, scene);
    sleeve.parent = limbRoot;
    sleeve.position.set(0, -0.16, 0);
    sleeve.material = sleeveMaterial;
    const shoulder = BABYLON.MeshBuilder.CreateSphere(`${name}Shoulder`, { diameter: 0.34, segments: 10 }, scene);
    shoulder.parent = limbRoot;
    shoulder.position.set(0, 0.1, 0);
    shoulder.material = sleeveMaterial;
    const elbow = BABYLON.MeshBuilder.CreateSphere(`${name}Elbow`, { diameter: 0.24, segments: 9 }, scene);
    elbow.parent = limbRoot;
    elbow.position.set(0, -0.44, 0);
    elbow.material = sleeveMaterial;
    const hand = BABYLON.MeshBuilder.CreateSphere(`${name}Hand`, { diameter: 0.26, segments: 10 }, scene);
    hand.parent = limbRoot;
    hand.position.set(0, -0.6, 0.01);
    hand.scaling.set(0.95, 1.08, 1);
    hand.material = handMaterial;
    return limbRoot;
}

function createLeg(scene, parent, name, position, pantsMaterial, shoeMaterial) {
    const legRoot = new BABYLON.TransformNode(name, scene);
    legRoot.parent = parent;
    legRoot.position.set(position[0], position[1], position[2]);

    const pants = BABYLON.MeshBuilder.CreateCylinder(`${name}Pants`, { diameterTop: 0.32, diameterBottom: 0.28, height: 0.66, tessellation: 10 }, scene);
    pants.parent = legRoot;
    pants.position.set(0, -0.08, 0);
    pants.material = pantsMaterial;
    const knee = BABYLON.MeshBuilder.CreateSphere(`${name}Knee`, { diameter: 0.29, segments: 9 }, scene);
    knee.parent = legRoot;
    knee.position.set(0, -0.25, 0.01);
    knee.material = pantsMaterial;
    const shoe = BABYLON.MeshBuilder.CreateSphere(`${name}Shoe`, { diameter: 1, segments: 10 }, scene);
    shoe.parent = legRoot;
    shoe.position.set(0, -0.49, 0.08);
    shoe.scaling.set(0.35, 0.2, 0.52);
    shoe.material = shoeMaterial;
    return legRoot;
}

function makeMaterial(scene, name, r, g, b) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(0.025, 0.025, 0.025);
    return material;
}

function equipItem({ scene, playerModel, itemId }) {
    if (!playerModel?.rightHandSocket) {
        return;
    }

    if (playerModel.equippedMesh) {
        playerModel.equippedMesh.dispose(false, true);
        playerModel.equippedMesh = null;
    }

    if (!["pistol", "ak", "stick", "rock"].includes(itemId)) {
        return;
    }

    const item = itemId === "pistol"
        ? createEquippedGunMesh(scene)
        : itemId === "ak"
            ? createEquippedAkMesh(scene)
            : itemId === "rock"
                ? createEquippedRockMesh(scene)
                : createEquippedStickMesh(scene);
    item.parent = playerModel.rightHandSocket;
    item.position.set(0.02, itemId === "rock" ? -0.34 : -0.04, itemId === "rock" ? 0.08 : 0.16);
    item.rotation.y = BABYLON.Tools.ToRadians(itemId === "pistol" || itemId === "ak" ? 4 : -18);
    item.rotation.z = BABYLON.Tools.ToRadians(itemId === "pistol" || itemId === "ak" ? 0 : -32);
    playerModel.equippedMesh = item;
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

function updatePlayer({ mesh, camera, collisionWorld, terrainWorld, input, movement, desiredDirection, active, controlsEnabled, noclip, deltaSeconds }) {
    if (!active) {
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

    if (aiming) {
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
    mesh.position.y += mesh.metadata.verticalVelocity * deltaSeconds;
    const floorY = PLAYER_HALF_HEIGHT + groundHeight;
    if (mesh.position.y <= floorY) {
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

    updateBlockHumanoid(mesh.metadata, movement, deltaSeconds, input.crouching);
    updateButtSecondaryMotion(mesh.metadata, movement, deltaSeconds);
    updateImportedAnimation(mesh.metadata, movement, mesh.metadata.grounded);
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
    }

    if (playerModel?.fallbackModel) {
        playerModel.fallbackModel.position.y = -PLAYER_HALF_HEIGHT;
        playerModel.fallbackModel.scaling.y = 1;
        playerModel.torso.rotation.x = 0;
        playerModel.leftArm.rotation.x = 0;
        playerModel.leftArm.rotation.z = 0;
        playerModel.rightArm.rotation.x = 0;
        playerModel.rightArm.rotation.z = 0;
        playerModel.leftLeg.rotation.x = 0;
        playerModel.leftLeg.rotation.z = 0;
        playerModel.rightLeg.rotation.x = 0;
        playerModel.rightLeg.rotation.z = 0;
    }

    if (poseName === "lying") {
        mesh.rotation.z = BABYLON.Tools.ToRadians(86);
        mesh.rotation.x = BABYLON.Tools.ToRadians(-4);
        mesh.position.y = 0.44;

        if (playerModel?.fallbackModel) {
            playerModel.torso.rotation.x = BABYLON.Tools.ToRadians(-8);
            playerModel.leftArm.rotation.x = BABYLON.Tools.ToRadians(18);
            playerModel.rightArm.rotation.x = BABYLON.Tools.ToRadians(-22);
            playerModel.leftLeg.rotation.x = BABYLON.Tools.ToRadians(9);
            playerModel.rightLeg.rotation.x = BABYLON.Tools.ToRadians(-13);
        }
        return;
    }

    if (poseName === "dazed" && playerModel?.fallbackModel) {
        playerModel.torso.rotation.x = BABYLON.Tools.ToRadians(7);
        playerModel.leftArm.rotation.x = BABYLON.Tools.ToRadians(16);
        playerModel.rightArm.rotation.x = BABYLON.Tools.ToRadians(14);
        playerModel.leftLeg.rotation.x = BABYLON.Tools.ToRadians(-4);
        playerModel.rightLeg.rotation.x = BABYLON.Tools.ToRadians(4);
    }
}

function updateBlockHumanoid(playerModel, movement, deltaSeconds, crouching = false) {
    if (!playerModel) {
        return;
    }

    playerModel.shootPoseTime = Math.max(0, playerModel.shootPoseTime - deltaSeconds);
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

    if (!playerModel.fallbackModel.isEnabled()) {
        return;
    }

    const speed = Math.hypot(movement.x, movement.z);
    const moveAmount = Math.min(speed / 13, 1);

    playerModel.walkTime += deltaSeconds * WALK_CYCLE_SPEED * (0.25 + moveAmount);

    const stride = Math.sin(playerModel.walkTime) * moveAmount;
    const counterStride = Math.sin(playerModel.walkTime + Math.PI) * moveAmount;
    const bob = Math.abs(Math.sin(playerModel.walkTime)) * 0.05 * moveAmount;
    const lean = -0.12 * moveAmount;

    let torsoX = lean + crouch * 0.15;
    let leftArmX = counterStride * 0.65;
    let rightArmX = stride * 0.65;
    let leftArmZ = 0;
    let rightArmZ = 0;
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
        torsoX = lerp(torsoX, -0.04 + pitch * 0.16 - recoil * 0.05 + crouch * 0.12, aimBlend);
    }

    playerModel.fallbackModel.scaling.y = 1 - 0.34 * crouch;
    playerModel.fallbackModel.position.y = -PLAYER_HALF_HEIGHT + bob - 0.05 * crouch;
    playerModel.torso.rotation.x = torsoX;
    playerModel.leftArm.rotation.x = leftArmX;
    playerModel.rightArm.rotation.x = rightArmX;
    playerModel.leftArm.rotation.z = leftArmZ;
    playerModel.rightArm.rotation.z = rightArmZ;
    playerModel.leftLeg.rotation.x = leftLegX;
    playerModel.rightLeg.rotation.x = rightLegX;
    playerModel.leftLeg.rotation.z = -0.1 * crouch;
    playerModel.rightLeg.rotation.z = 0.1 * crouch;
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function lerp(from, to, amount) {
    return from + (to - from) * amount;
}
