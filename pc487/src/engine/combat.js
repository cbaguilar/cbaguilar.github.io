import { GAMEPAD_BUTTONS, isGamepadButtonDown } from "./gamepad.js";
import { resetAiming, setAimLock, setAimTarget, setAiming } from "./aiming.js";
import { raycastWorld, spawnBulletImpact } from "./ballistics.js";

const PISTOL_DAMAGE = 34;
const PISTOL_RANGE = 42;
const PISTOL_COOLDOWN_SECONDS = 0.32;
const STICK_DAMAGE = 18;
const STICK_RANGE = 4.4;
const STICK_COOLDOWN_SECONDS = 0.48;
const ROCK_DAMAGE = 24;
const ROCK_RANGE = 28;
const ROCK_COOLDOWN_SECONDS = 0.62;
const AIM_CONE_DOT = 0.94;
const ROCK_CONE_DOT = 0.9;
const MELEE_CONE_DOT = 0.56;
const PISTOL_AIM_ASSIST_RADIUS = 1.15;
const ROCK_AIM_ASSIST_RADIUS = 1.85;
const PUNCH_DAMAGE = 14;
const PUNCH_RANGE = 2.35;
const PUNCH_COOLDOWN_SECONDS = 0.5;
const PUNCH_CONE_DOT = 0.35;

export function createCombatSystem({ scene, playerController, vehicleController, itemSystem, npcSystem, audioSystem, onPromptChange, collisionWorld = null, terrain = null }) {
    const input = createInputState(scene.getEngine().getRenderingCanvas());
    const state = {
        cooldown: 0,
        messageTime: 0,
        shotsFired: 0,
        aimLock: null,
    };
    const reticle = document.querySelector("#aim-reticle");

    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;
        updateCombat({
            scene,
            playerController,
            vehicleController,
            itemSystem,
            npcSystem,
            audioSystem,
            input,
            state,
            onPromptChange,
            deltaSeconds,
            reticle,
            collisionWorld,
            terrain,
        });
    });

    return {
        get shotsFired() {
            return state.shotsFired;
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            input.dispose();
            resetAiming();
            reticle?.classList.remove("is-aiming", "is-locked");
        },
    };
}

function updateCombat({ scene, playerController, vehicleController, itemSystem, npcSystem, audioSystem, input, state, onPromptChange, deltaSeconds, reticle, collisionWorld = null, terrain = null }) {
    state.cooldown = Math.max(0, state.cooldown - deltaSeconds);
    state.messageTime = Math.max(0, state.messageTime - deltaSeconds);

    const aiming = Boolean(input.aiming && playerController.active && playerController.controlsEnabled);
    setAiming(aiming);

    const activeWeapon = getActiveWeapon(itemSystem);
    if (aiming) {
        const aimWeapon = activeWeapon ?? { range: PUNCH_RANGE + 2.4, kind: "melee" };
        state.aimLock = getAimLockTarget({ scene, npcSystem, weapon: aimWeapon, currentLock: state.aimLock, collisionWorld, terrain });
        if (state.aimLock && !state.aimLock.npc.defeated) {
            state.aimLock.point = state.aimLock.npc.proxy.position.add(
                new BABYLON.Vector3(0, state.aimLock.npc.targetYOffset, 0),
            );
            setAimTarget(state.aimLock.point);
        } else {
            state.aimLock = null;
            setAimTarget(null);
        }
    } else {
        state.aimLock = null;
        setAimTarget(null);
    }

    setAimLock(state.aimLock);
    const locked = Boolean(state.aimLock && !state.aimLock.npc.defeated);
    reticle?.classList.toggle("is-aiming", aiming);
    reticle?.classList.toggle("is-locked", locked);

    const shootRequest = input.consumeShoot();

    if (!shootRequest) {
        return;
    }

    // Space is the truck handbrake while driving.
    if (vehicleController?.active && shootRequest.source === "keyboard") {
        return;
    }

    if (playerController.active && !playerController.controlsEnabled) {
        return;
    }
    if (!playerController.active && !vehicleController?.active && !npcSystem.activeMount) {
        return;
    }

    const weapon = activeWeapon;

    if (!weapon) {
        if (!playerController.active) {
            showCombatMessage(onPromptChange, state, "Find a stick or rock first");
            return;
        }
        if (state.cooldown > 0) {
            return;
        }
        performPunch({
            scene,
            playerController,
            npcSystem,
            audioSystem,
            state,
            onPromptChange,
            aiming,
            shootRequest,
            collisionWorld,
            terrain,
        });
        return;
    }

    if (state.cooldown > 0) {
        return;
    }

    if (weapon.id === "rock" && !itemSystem.consumeRock()) {
        showCombatMessage(onPromptChange, state, "Find a boulder and gather rocks");
        return;
    }

    state.cooldown = weapon.cooldown;
    state.shotsFired += 1;
    const firstPerson = Boolean(playerController.firstPerson);
    let aimPoint = null;
    if (aiming) {
        if (state.aimLock && state.aimLock.point && !state.aimLock.npc.defeated) {
            aimPoint = state.aimLock.point.clone();
        } else if (!firstPerson) {
            aimPoint = getCenterAimPoint(scene);
        }
    } else if (!firstPerson && shootRequest.pointer) {
        aimPoint = getGroundAimPoint(scene, shootRequest.pointer.x, shootRequest.pointer.y);
    }
    const shooter = getActiveShooter({ scene, playerController, vehicleController, npcSystem, weapon, aimPoint });

    shooter.animate();

    if (weapon.id === "pistol" || weapon.id === "ak") {
        audioSystem.playGunshot();
    } else if (weapon.id === "rock") {
        audioSystem.playStickSwing();
    } else if (weapon.id === "stick") {
        audioSystem.playStickSwing();
    }

    const shot = shooter.getShotVector();
    const environmentHit = raycastWorld(scene, collisionWorld, terrain, shot.origin, shot.direction, weapon.range);
    const environmentDistance = environmentHit?.distance ?? Infinity;
    const rawHit = weapon.kind === "ranged"
        ? npcSystem.findRangedTarget({
            origin: shot.origin,
            direction: shot.direction,
            range: weapon.range,
            maxMissDistance: weapon.aimAssistRadius,
        })
        : npcSystem.findTarget({
            origin: shot.origin,
            direction: shot.direction,
            range: weapon.range,
            minDot: weapon.minDot,
        });
    const hit = rawHit && rawHit.distance <= environmentDistance + 0.001 ? rawHit : null;
    const blocked = !hit && Boolean(environmentHit);

    if (weapon.id === "pistol" || weapon.id === "ak") {
        const tracerEnd = hit
            ? hit.npc.proxy.position.add(new BABYLON.Vector3(0, 0.9, 0))
            : blocked
                ? environmentHit.point
                : shot.origin.add(shot.direction.scale(weapon.range));
        createTracer(scene, shot.origin, tracerEnd, Boolean(hit));
        if (blocked) {
            spawnBulletImpact(scene, environmentHit.point);
        }
    } else if (weapon.id === "rock") {
        const projectileEnd = hit
            ? hit.npc.proxy.position.add(new BABYLON.Vector3(0, 0.75, 0))
            : blocked
                ? environmentHit.point
                : shot.origin.add(shot.direction.scale(weapon.range));
        // Let the overhand wind-up reach release before the rock leaves the hand.
        window.setTimeout(() => {
            createRockProjectile(scene, shot.origin, projectileEnd, Boolean(hit));
            if (blocked) {
                spawnBulletImpact(scene, environmentHit.point, [0.65, 0.62, 0.55]);
            }
        }, 175);
    } else {
        createStickSwing(scene, shot.origin, shot.direction, Boolean(hit));
    }

    if (!hit) {
        showCombatMessage(onPromptChange, state, blocked ? "Blocked by cover" : weapon.id === "stick" ? "Swung wide" : "Miss");
        return;
    }

    const wasDefeated = hit.npc.defeated;
    const result = npcSystem.damageNpc(hit.npc, weapon.damage, { direction: shot.direction });

    audioSystem.playHit();

    if (!wasDefeated && result.defeated) {
        audioSystem.playNpcKnockdown();
    }

    showCombatMessage(onPromptChange, state, result.defeated ? "NPC down" : `Hit NPC (${result.health} HP)`);
}

function performPunch({ scene, playerController, npcSystem, audioSystem, state, onPromptChange, aiming, shootRequest, collisionWorld = null, terrain = null }) {
    state.cooldown = PUNCH_COOLDOWN_SECONDS;
    const mesh = playerController.mesh;
    const firstPerson = Boolean(playerController.firstPerson);

    let aimPoint = null;
    if (aiming) {
        if (state.aimLock?.point && state.aimLock.npc && !state.aimLock.npc.defeated) {
            aimPoint = state.aimLock.point.clone();
        } else if (!firstPerson) {
            aimPoint = getCenterAimPoint(scene);
        }
    } else if (!firstPerson && shootRequest.pointer) {
        aimPoint = getGroundAimPoint(scene, shootRequest.pointer.x, shootRequest.pointer.y);
    }

    if (aimPoint) {
        playerController.facePoint(aimPoint);
    }

    let direction = getForward(mesh);
    if (aimPoint && !firstPerson) {
        const dx = aimPoint.x - mesh.position.x;
        const dz = aimPoint.z - mesh.position.z;
        const length = Math.hypot(dx, dz);
        if (length > 0.001) {
            direction = new BABYLON.Vector3(dx / length, 0, dz / length);
        }
    }

    playerController.playPunchAnimation();
    audioSystem.playStickSwing?.();

    const origin = mesh.position
        .add(new BABYLON.Vector3(0, 1.22, 0))
        .add(direction.scale(0.3));
    const punchDirection = direction.clone();
    punchDirection.y = 0;
    punchDirection.normalize();

    const environmentHit = raycastWorld(scene, collisionWorld, terrain, origin, punchDirection, PUNCH_RANGE);
    const environmentDistance = environmentHit?.distance ?? Infinity;
    const rawHit = npcSystem.findTarget({
        origin,
        direction: punchDirection,
        range: PUNCH_RANGE,
        minDot: PUNCH_CONE_DOT,
    });
    const hit = rawHit && rawHit.distance <= environmentDistance + 0.001 ? rawHit : null;

    if (!hit) {
        showCombatMessage(onPromptChange, state, environmentHit ? "Blocked by cover" : "Punch missed");
        return;
    }

    const wasDefeated = hit.npc.defeated;
    const result = npcSystem.damageNpc(hit.npc, PUNCH_DAMAGE, { direction: punchDirection });
    audioSystem.playHit?.();
    if (!wasDefeated && result.defeated) {
        audioSystem.playNpcKnockdown?.();
    }
    showCombatMessage(onPromptChange, state, result.defeated ? "Knocked out!" : `Punched NPC (${result.health} HP)`);
}

function getActiveWeapon(itemSystem) {
    const activeWeaponId = itemSystem.getActiveWeaponId?.() ?? itemSystem.equippedWeaponId;

    if (activeWeaponId === "ak" && itemSystem.hasItem("ak")) {
        return {
            id: "ak",
            damage: 46,
            range: 54,
            cooldown: 0.24,
            minDot: AIM_CONE_DOT,
            kind: "ranged",
            aimAssistRadius: 2.0,
        };
    }

    if (activeWeaponId === "pistol" && itemSystem.hasItem("pistol")) {
        return {
            id: "pistol",
            damage: PISTOL_DAMAGE,
            range: PISTOL_RANGE,
            cooldown: PISTOL_COOLDOWN_SECONDS,
            minDot: AIM_CONE_DOT,
            kind: "ranged",
            aimAssistRadius: PISTOL_AIM_ASSIST_RADIUS,
        };
    }

    if (activeWeaponId === "rock" && itemSystem.hasItem("rock")) {
        return {
            id: "rock",
            damage: ROCK_DAMAGE,
            range: ROCK_RANGE,
            cooldown: ROCK_COOLDOWN_SECONDS,
            minDot: ROCK_CONE_DOT,
            kind: "ranged",
            aimAssistRadius: ROCK_AIM_ASSIST_RADIUS,
        };
    }

    if (activeWeaponId === "stick" && itemSystem.hasItem("stick")) {
        return {
            id: "stick",
            damage: STICK_DAMAGE,
            range: STICK_RANGE,
            cooldown: STICK_COOLDOWN_SECONDS,
            minDot: MELEE_CONE_DOT,
            kind: "melee",
        };
    }

    return null;
}

function getActiveShooter({ scene, playerController, vehicleController, npcSystem, weapon, aimPoint }) {
    if (playerController.active) {
        if (aimPoint) {
            playerController.facePoint(aimPoint);
        }

        let origin = weapon.id === "rock"
            ? playerController.getThrowPosition()
            : playerController.getMuzzlePosition();
        const direction = getPlayerAimDirection({ scene, playerController, origin, aimPoint, weapon });
        playerController.facePoint(origin.add(direction));
        origin = weapon.id === "rock"
            ? playerController.getThrowPosition()
            : playerController.getMuzzlePosition();

        return {
            animate() {
                if (weapon.id === "rock") {
                    playerController.playThrowAnimation?.();
                } else {
                    playerController.playShootAnimation();
                }
            },
            getShotVector() {
                return { origin, direction };
            },
        };
    }

    if (vehicleController?.active) {
        return {
            animate() {},
            getShotVector() {
                const mesh = vehicleController.mesh;
                return getShotVectorFromMesh({
                    mesh,
                    origin: getVehicleMuzzlePosition(mesh),
                    aimPoint,
                });
            },
        };
    }

    if (npcSystem.activeMount) {
        return {
            animate() {
                npcSystem.activeMount.ride.walkTime += 0.18;
            },
            getShotVector() {
                const mesh = npcSystem.activeMount.proxy;
                return getShotVectorFromMesh({
                    mesh,
                    origin: mesh.position.add(new BABYLON.Vector3(0, 2.35, 0)).add(getForward(mesh).scale(1.45)),
                    aimPoint,
                });
            },
        };
    }

    return {
        animate() {},
        getShotVector() {
            return getShotVectorFromMesh({
                mesh: playerController.mesh,
                origin: weapon.id === "rock" ? playerController.getThrowPosition() : playerController.getMuzzlePosition(),
                aimPoint,
            });
        },
    };
}

function getPlayerAimDirection({ scene, playerController, origin, aimPoint, weapon }) {
    if (aimPoint) {
        return getShotVectorFromAimPoint({ mesh: playerController.mesh, origin, aimPoint }).direction;
    }

    if (playerController.firstPerson) {
        const fpForward = scene.activeCamera?.getForwardRay().direction.clone();
        if (fpForward && fpForward.lengthSquared() > 0.0001) {
            return fpForward.normalize();
        }
    }

    if (weapon.kind !== "ranged") {
        return getForward(playerController.mesh);
    }

    const cameraForward = scene.activeCamera?.getForwardRay().direction.clone();

    if (!cameraForward || cameraForward.lengthSquared() < 0.0001) {
        return getForward(playerController.mesh);
    }

    cameraForward.y *= 0.35;
    cameraForward.normalize();
    return cameraForward;
}

function getAimLockTarget({ scene, npcSystem, weapon, currentLock, collisionWorld = null, terrain = null }) {
    const camera = scene.activeCamera;

    if (!camera || !Array.isArray(npcSystem?.npcs)) {
        return null;
    }

    const ray = camera.getForwardRay();
    const maxRange = (weapon?.range ?? 44) + 5;
    const keepLocked = currentLock && !currentLock.npc.defeated ? currentLock.npc : null;
    let best = null;

    for (const npc of npcSystem.npcs) {
        if (!npc || npc.defeated) {
            continue;
        }

        const target = npc.proxy.position.add(new BABYLON.Vector3(0, npc.targetYOffset, 0));
        const toTarget = target.subtract(ray.origin);
        const distance = toTarget.length();

        if (distance > maxRange || distance < 0.001) {
            continue;
        }

        const dot = BABYLON.Vector3.Dot(toTarget.scale(1 / distance), ray.direction);
        const isCurrent = npc === keepLocked;
        const minDot = isCurrent ? 0.78 : 0.93;

        if (dot < minDot) {
            continue;
        }

        const occlusion = raycastWorld(scene, collisionWorld, terrain, ray.origin, ray.direction, distance);
        if (occlusion && occlusion.distance < distance - 0.05) {
            continue;
        }

        if (weapon?.kind === "melee" && distance > weapon.range + 3.5) {
            continue;
        }

        const score = (1 - dot) * 0.8 + (distance / maxRange) * 0.2 - (isCurrent ? 0.4 : 0);

        if (!best || score < best.score) {
            best = {
                npc,
                distance,
                dot,
                missDistance: Math.sqrt(Math.max(0, 1 - dot * dot)) * distance,
                score,
            };
        }
    }

    return best;
}

function getGroundAimPoint(scene, screenX, screenY) {
    const engine = scene.getEngine();
    const canvas = engine.getRenderingCanvas();
    const rect = canvas?.getBoundingClientRect();
    const renderX = rect ? (screenX - rect.left) * engine.getRenderWidth() / rect.width : screenX;
    const renderY = rect ? (screenY - rect.top) * engine.getRenderHeight() / rect.height : screenY;
    const ray = scene.createPickingRay(renderX, renderY, BABYLON.Matrix.Identity(), scene.activeCamera);
    const hit = scene.pickWithRay(ray, (mesh) => mesh.isPickable && mesh.isVisible && mesh.name !== "playerProxy");
    if (hit?.hit && hit.pickedPoint) return hit.pickedPoint.clone();
    return ray.origin.add(ray.direction.scale(42));
}

function getCenterAimPoint(scene) {
    const canvas = scene.getEngine().getRenderingCanvas();
    const rect = canvas?.getBoundingClientRect();

    if (rect) {
        return getGroundAimPoint(scene, rect.left + rect.width / 2, rect.top + rect.height / 2);
    }

    return getGroundAimPoint(
        scene,
        scene.getEngine().getRenderWidth() / 2,
        scene.getEngine().getRenderHeight() / 2,
    );
}

function getShotVectorFromMesh({ mesh, origin, aimPoint }) {
    if (aimPoint) {
        return getShotVectorFromAimPoint({ mesh, origin, aimPoint });
    }

    return {
        origin,
        direction: getForward(mesh),
    };
}

function getShotVectorFromAimPoint({ mesh, origin, aimPoint }) {
    const direction = aimPoint
        ? aimPoint.subtract(origin)
        : getForward(mesh);

    if (direction.lengthSquared() < 0.0001) {
        direction.copyFrom(getForward(mesh));
    }

    direction.normalize();

    return {
        origin,
        direction,
    };
}

function getVehicleMuzzlePosition(mesh) {
    return mesh.position
        .add(new BABYLON.Vector3(0, 1.75, 0))
        .add(getForward(mesh).scale(5.35));
}

function getForward(mesh) {
    const direction = new BABYLON.Vector3(Math.sin(mesh.rotation.y), 0, Math.cos(mesh.rotation.y));
    direction.normalize();
    return direction;
}

function createTracer(scene, start, end, hit) {
    const tracer = BABYLON.MeshBuilder.CreateTube(
        "pistolTracer",
        {
            path: [start, end],
            radius: hit ? 0.045 : 0.025,
            tessellation: 6,
        },
        scene,
    );
    const material = new BABYLON.StandardMaterial("pistolTracerMaterial", scene);
    material.emissiveColor = hit
        ? new BABYLON.Color3(1, 0.18, 0.08)
        : new BABYLON.Color3(1, 0.78, 0.24);
    material.diffuseColor = material.emissiveColor;
    tracer.material = material;

    window.setTimeout(() => {
        tracer.dispose();
        material.dispose();
    }, 85);
}

function createStickSwing(scene, origin, direction, hit) {
    const side = new BABYLON.Vector3(direction.z, 0, -direction.x).normalize();
    const center = origin.add(direction.scale(2.35));
    const start = center.add(side.scale(-1.25));
    const end = center.add(side.scale(1.25));
    const swing = BABYLON.MeshBuilder.CreateTube(
        "stickSwing",
        {
            path: [start, center.add(new BABYLON.Vector3(0, 0.25, 0)), end],
            radius: hit ? 0.055 : 0.035,
            tessellation: 6,
        },
        scene,
    );
    const material = new BABYLON.StandardMaterial("stickSwingMaterial", scene);
    material.emissiveColor = hit
        ? new BABYLON.Color3(1, 0.72, 0.18)
        : new BABYLON.Color3(0.72, 0.52, 0.25);
    material.diffuseColor = material.emissiveColor;
    swing.material = material;

    window.setTimeout(() => {
        swing.dispose();
        material.dispose();
    }, 120);
}

function createRockProjectile(scene, start, end, hit) {
    const rock = BABYLON.MeshBuilder.CreateSphere("thrownRockProjectile", {
        diameter: hit ? 0.36 : 0.28,
        segments: 7,
    }, scene);
    const material = new BABYLON.StandardMaterial("thrownRockMaterial", scene);
    material.diffuseColor = hit
        ? new BABYLON.Color3(0.48, 0.42, 0.34)
        : new BABYLON.Color3(0.34, 0.33, 0.3);
    material.specularColor = new BABYLON.Color3(0.035, 0.035, 0.035);
    rock.material = material;
    rock.position.copyFrom(start);

    const durationMs = 340;
    const arcHeight = Math.min(3.6, 1.1 + BABYLON.Vector3.Distance(start, end) * 0.08);
    const startTime = performance.now();
    const observer = scene.onBeforeRenderObservable.add(() => {
        const progress = Math.min((performance.now() - startTime) / durationMs, 1);
        BABYLON.Vector3.LerpToRef(start, end, progress, rock.position);
        rock.position.y += Math.sin(progress * Math.PI) * arcHeight;
        rock.rotation.x += 0.28;
        rock.rotation.z += 0.18;

        if (progress >= 1) {
            scene.onBeforeRenderObservable.remove(observer);
            rock.dispose();
            material.dispose();
        }
    });
}

function showCombatMessage(onPromptChange, state, message) {
    state.messageTime = 0.9;
    onPromptChange(message, { holdMs: 900 });
}

function createInputState(canvas) {
    let shootRequest = null;
    let lastMobilePointerShootAt = 0;
    let pointerAiming = false;
    let mobileAiming = false;
    const mobileShootButton = document.querySelector("#mobile-shoot");
    const mobileAimButton = document.querySelector("#mobile-aim");

    function onAimPointerDown(event) {
        if (event.button === 2) {
            pointerAiming = true;
        }
    }

    function onAimPointerUp(event) {
        if (event.button === 2) {
            pointerAiming = false;
        }
    }

    function clearPointerAiming() {
        pointerAiming = false;
    }

    function toggleMobileAiming(event) {
        event?.preventDefault();
        mobileAiming = !mobileAiming;
        mobileAimButton?.setAttribute("aria-pressed", String(mobileAiming));
    }

    function requestMobileShoot(event) {
        event.stopPropagation();
        event.preventDefault();
        if (event.type === "click" && Date.now() - lastMobilePointerShootAt < 500) return;
        if (event.type === "pointerdown") lastMobilePointerShootAt = Date.now();
        const reticleRect = document.querySelector("#aim-reticle")?.getBoundingClientRect();
        const canvasRect = canvas?.getBoundingClientRect();
        shootRequest = reticleRect
            ? { source: "mobile", pointer: { x: reticleRect.left + reticleRect.width / 2, y: reticleRect.top + reticleRect.height / 2 } }
            : canvasRect
                ? { source: "mobile", pointer: { x: canvasRect.left + canvasRect.width / 2, y: canvasRect.top + canvasRect.height / 2 } }
            : { source: "mobile" };
    }

    function requestShoot(event) {
        if (event.type === "keydown" && event.code !== "Space") {
            return;
        }

        if (event.type === "pointerdown" && event.button !== 0) {
            return;
        }

        if (event.currentTarget === canvas && event.pointerType === "touch") {
            return;
        }

        event.preventDefault();
        shootRequest = event.type === "pointerdown"
            ? {
                source: "pointer",
                pointer: {
                    x: event.clientX,
                    y: event.clientY,
                },
            }
            : { source: "keyboard" };
    }

    window.addEventListener("keydown", requestShoot);

    if (canvas) {
        canvas.addEventListener("pointerdown", requestShoot);
        canvas.addEventListener("pointerdown", onAimPointerDown);
    }
    window.addEventListener("pointerup", onAimPointerUp);
    window.addEventListener("pointercancel", clearPointerAiming);
    window.addEventListener("blur", clearPointerAiming);

    mobileShootButton?.addEventListener("pointerdown", requestMobileShoot);
    mobileShootButton?.addEventListener("click", requestMobileShoot);
    mobileAimButton?.addEventListener("click", toggleMobileAiming);

    return {
        get aiming() {
            return pointerAiming
                || mobileAiming
                || isGamepadButtonDown(GAMEPAD_BUTTONS.l2);
        },
        consumeShoot() {
            const gamepadFire = isGamepadButtonDown(GAMEPAD_BUTTONS.r2)
                || isGamepadButtonDown(GAMEPAD_BUTTONS.r1);
            const request = shootRequest ?? (gamepadFire ? { source: "gamepad" } : null);
            shootRequest = null;
            return request;
        },
        dispose() {
            window.removeEventListener("keydown", requestShoot);
            window.removeEventListener("pointerup", onAimPointerUp);
            window.removeEventListener("pointercancel", clearPointerAiming);
            window.removeEventListener("blur", clearPointerAiming);
            mobileAimButton?.removeEventListener("click", toggleMobileAiming);

            if (canvas) {
                canvas.removeEventListener("pointerdown", requestShoot);
                canvas.removeEventListener("pointerdown", onAimPointerDown);
            }

            mobileShootButton?.removeEventListener("pointerdown", requestMobileShoot);
            mobileShootButton?.removeEventListener("click", requestMobileShoot);
        },
    };
}
