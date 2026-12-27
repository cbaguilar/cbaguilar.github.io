import { getGamepadMoveInput } from "./gamepad.js";
import { createAk47Mesh, MAFIA_GUARDS } from "./mafia.js";
import { createMilitaryRifleMesh, isMilitaryBaseInterior, MILITARY_BASE_BOUNDS, MILITARY_SOLDIERS } from "./military.js";
import { raycastWorld, spawnBulletImpact } from "./ballistics.js";
import { mergeLocalChildrenByMaterial } from "./merge.js";
import { createRiggedHumanoid, createRiggedRagdoll, disposeRiggedRagdoll } from "./rigged.js";
import { getMobileMoveInput } from "./mobileInput.js";
import { TWEAKER_GUYS } from "./tweakers.js";

const NPC_HEIGHT = 2;
const NPC_HALF_HEIGHT = NPC_HEIGHT / 2;
const NPC_MAX_HEALTH = 100;
const NPC_COLLISION_RADIUS = 0.48;
const WALK_CYCLE_SPEED = 5.5;
const KNOCKBACK_DRAG = 4.2;
const DEFEATED_DRAG = 1.8;
const MOUNT_ENTER_DISTANCE = 4.8;
const CHARGER_AGGRO_RANGE = 24;
const CHARGER_HIT_RANGE = 1.55;
const CHARGER_WINDUP_SECONDS = 0.72;
const CHARGER_CHARGE_SECONDS = 0.58;
const CHARGER_RECOVER_SECONDS = 0.9;
const CHARGER_SPEED = 16;

const hostileFactions = new Set();

function getNpcFaction(npc) {
    if (npc?.faction) {
        return npc.faction;
    }
    if (npc?.behavior === "mafia") {
        return "mafia";
    }
    if (npc?.behavior === "military") {
        return "military";
    }
    if (npc?.behavior === "tweaker") {
        return "tweakers";
    }
    if (npc?.behavior === "charger") {
        return "zombies";
    }
    return "civilians";
}

function markFactionsHostile(factionA, factionB) {
    if (!factionA || !factionB || factionA === factionB) {
        return;
    }
    hostileFactions.add(`${factionA}|${factionB}`);
    hostileFactions.add(`${factionB}|${factionA}`);
}

function areFactionsHostile(factionA, factionB) {
    if (!factionA || !factionB || factionA === factionB) {
        return false;
    }
    return hostileFactions.has(`${factionA}|${factionB}`);
}

function clearFactionHostilities() {
    hostileFactions.clear();
}

function findHostileNpcTarget(npc, npcs, maxRange = 48) {
    const faction = getNpcFaction(npc);
    let best = null;
    for (const other of npcs) {
        if (!other || other === npc || other.defeated || other.behavior === "drone" || other.ridden) {
            continue;
        }
        if (!areFactionsHostile(faction, getNpcFaction(other))) {
            continue;
        }
        const anchor = other.proxy.position;
        const distance = Math.hypot(anchor.x - npc.proxy.position.x, anchor.z - npc.proxy.position.z);
        if (distance > maxRange) {
            continue;
        }
        if (!best || distance < best.distance) {
            best = {
                kind: "npc",
                npc: other,
                anchor,
                position: anchor.add(new BABYLON.Vector3(0, other.targetYOffset ?? 0.85, 0)),
                distance,
            };
        }
    }
    return best;
}

function selectNpcCombatTarget(npc, playerController, npcs) {
    let best = findHostileNpcTarget(npc, npcs, 48);
    const playerMesh = playerController?.mesh;
    if (npc.playerHostile && playerMesh && playerController.active && playerController.controlsEnabled) {
        const anchor = playerMesh.position;
        const distance = Math.hypot(anchor.x - npc.proxy.position.x, anchor.z - npc.proxy.position.z);
        if (!best || distance < best.distance) {
            best = {
                kind: "player",
                npc: null,
                anchor,
                position: anchor.add(new BABYLON.Vector3(0, playerController.crouching ? 0.82 : 1.15, 0)),
                distance,
            };
        }
    }
    return best;
}

function alertFactionsForWar(factionA, factionB, npcs) {
    for (const npc of npcs) {
        if (!npc || npc.defeated) {
            continue;
        }
        const faction = getNpcFaction(npc);
        if (faction !== factionA && faction !== factionB) {
            continue;
        }
        if (npc.behavior === "mafia") {
            if (!npc.alerted) {
                npc.alerted = true;
                npc.behaviorState.noticeTimer = 0.45;
                npc.behaviorState.burstRemaining = 0;
                npc.behaviorState.shotTimer = 0;
                npc.behaviorState.burstCooldown = 0.35;
            }
        } else if (npc.behavior === "military") {
            npc.militaryState.calmTimer = 0;
            if (!npc.alerted) {
                npc.alerted = true;
                npc.behaviorState.noticeTimer = 0.45;
                npc.behaviorState.burstRemaining = 0;
                npc.behaviorState.shotTimer = 0;
                npc.behaviorState.burstCooldown = 0.35;
            }
        }
    }
}

function applyCrossfireDamage(victim, damage, direction, shooter, npcs, onPromptChange = null) {
    if (!victim || victim.defeated) {
        return;
    }
    victim.health = Math.max(0, victim.health - damage);
    victim.flinchTime = 0.28;
    updateHealthBar(victim);

    const shooterFaction = getNpcFaction(shooter);
    const victimFaction = getNpcFaction(victim);
    const newlyHostile = shooterFaction !== victimFaction && !areFactionsHostile(shooterFaction, victimFaction);

    if (victim.health <= 0) {
        victim.defeated = true;
        victim.healthBar.root.setEnabled(false);
        initNpcRagdoll(victim, direction);
    }

    if (shooterFaction !== victimFaction) {
        markFactionsHostile(shooterFaction, victimFaction);
        alertFactionsForWar(shooterFaction, victimFaction, npcs);
        if (newlyHostile && typeof onPromptChange === "function") {
            const names = { mafia: "Mafia", military: "Air Force", tweakers: "Tweakers", civilians: "Civilians", zombies: "Mud zombies" };
            const a = names[shooterFaction] ?? shooterFaction;
            const b = names[victimFaction] ?? victimFaction;
            onPromptChange(`${a} and ${b} are trading fire!`, { holdMs: 2400 });
        }
    }
}

export function createNpcSystem({ scene, collisionWorld, playerController, audioSystem = null, onPromptChange = null, terrain = null }) {
    const rideInput = createRideInputState();
    let activeMount = null;
    const npcs = [
        createNpc(scene, {
            name: "npcMudZombie",
            position: [-23, NPC_HALF_HEIGHT, 4],
            rotation: 80,
            shirt: [0.16, 0.34, 0.13],
            wanderRadius: 2.8,
            wanderSpeed: 0.85,
            health: 70,
            behavior: "charger",
            modelFactory: createMudZombieHumanoid,
        }),
        createNpc(scene, {
            name: "npcWarehouseWorker",
            position: [-8, NPC_HALF_HEIGHT, -7],
            rotation: 35,
            shirt: [0.68, 0.22, 0.12],
            wanderRadius: 4.5,
            wanderSpeed: 1.7,
        }),
        createNpc(scene, {
            name: "npcDowntownPedestrian",
            position: [9, NPC_HALF_HEIGHT, -5],
            rotation: -80,
            shirt: [0.18, 0.48, 0.33],
            wanderRadius: 3.2,
            wanderSpeed: 1.25,
        }),
        createNpc(scene, {
            name: "npcRoadsidePedestrian",
            position: [-14, NPC_HALF_HEIGHT, 11],
            rotation: 130,
            shirt: [0.64, 0.5, 0.16],
            wanderRadius: 5.2,
            wanderSpeed: 1.45,
        }),
        createNpc(scene, {
            name: "npcMountedOfficer",
            position: [18, NPC_HALF_HEIGHT, 16],
            rotation: -145,
            shirt: [0.07, 0.16, 0.32],
            wanderRadius: 6.4,
            wanderSpeed: 0.92,
            collisionRadius: 1.35,
            healthBarY: 3.15,
            targetYOffset: 1.85,
            mountable: true,
            mountLabel: "Horse",
            modelFactory: createMountedOfficer,
        }),
        ...MAFIA_GUARDS.map((guard) => createNpc(scene, {
            name: guard.name,
            position: guard.position,
            rotation: guard.rotation,
            shirt: guard.boss ? [0.035, 0.035, 0.045] : [0.055, 0.06, 0.075],
            wanderRadius: guard.wanderRadius,
            wanderSpeed: 0.38,
            health: guard.health,
            healthBarY: 2.78,
            collisionRadius: 0.56,
            behavior: "mafia",
            boss: Boolean(guard.boss),
            modelFactory: createMafiaHumanoid,
        })),
        ...MILITARY_SOLDIERS.map((soldier) => {
            const start = soldier.patrol[0];
            return createNpc(scene, {
                name: soldier.name,
                position: [start[0], NPC_HALF_HEIGHT, start[1]],
                rotation: 180,
                shirt: soldier.uniform,
                uniform: soldier.uniform,
                wanderRadius: 0,
                wanderSpeed: 0,
                health: 110,
                healthBarY: 2.82,
                collisionRadius: 0.5,
                behavior: "military",
                patrol: soldier.patrol,
                patrolSpeed: soldier.speed,
                modelFactory: createMilitaryHumanoid,
            });
        }),
        createNpc(scene, {
            name: "npcDrone",
            position: [30, 3.4, 5],
            rotation: 0,
            health: 60,
            healthBarY: 1.25,
            targetYOffset: 0,
            collisionRadius: 0.9,
            behavior: "drone",
            modelFactory: createDrone,
        }),
        ...TWEAKER_GUYS.map((guy) => createNpc(scene, {
            name: guy.name,
            position: guy.position,
            rotation: (guy.rotation * 180) / Math.PI,
            shirt: guy.jacket,
            wanderRadius: 0.4,
            wanderSpeed: 0.2,
            health: 85,
            healthBarY: 2.65,
            collisionRadius: 0.5,
            behavior: "tweaker",
            tweakerSpec: guy,
            modelFactory: createTweakerHumanoid,
        })),
    ];

    const observer = scene.onBeforeRenderObservable.add(() => {
        const deltaSeconds = scene.getEngine().getDeltaTime() / 1000;

        for (const npc of npcs) {
            updateNpc(npc, collisionWorld, rideInput, playerController, deltaSeconds, npcs, audioSystem, onPromptChange, terrain);
            applyNpcFlinch(npc, deltaSeconds);
        }
    });

    return {
        npcs,
        get activeMount() {
            return activeMount;
        },
        findAvailableMount(playerMesh) {
            return findAvailableMount(npcs, playerMesh);
        },
        enterMount(npc) {
            if (!npc?.mountable || !npc.defeated || npc.ridden) {
                return false;
            }

            activeMount = npc;
            npc.ridden = true;
            npc.velocity.copyFromFloats(0, 0, 0);
            npc.ride.speed = 0;
            npc.ride.steeringAngle = 0;
            npc.model.riderRoot?.setEnabled(false);
            npc.model.playerRiderRoot?.setEnabled(true);
            return true;
        },
        exitMount(playerMesh) {
            if (!activeMount) {
                return;
            }

            const mount = activeMount;
            mount.ridden = false;
            mount.ride.speed = 0;
            mount.ride.steeringAngle = 0;
            mount.model.playerRiderRoot?.setEnabled(false);
            const exitOffset = getForward(mount.proxy).scale(-2.2).add(getRight(mount.proxy).scale(1.8));
            const exitX = clamp(mount.proxy.position.x + exitOffset.x, -86, 86);
            const exitZ = clamp(mount.proxy.position.z + exitOffset.z, -86, 86);
            playerMesh.position.set(
                exitX,
                1 + (terrain?.getHeightAt(exitX, exitZ) ?? 0),
                exitZ,
            );
            playerMesh.rotation.y = mount.proxy.rotation.y;
            activeMount = null;
        },
        findTarget({ origin, direction, range, minDot }) {
            return findNpcTarget({ npcs, origin, direction, range, minDot });
        },
        findRangedTarget({ origin, direction, range, maxMissDistance }) {
            return findRangedNpcTarget({ npcs, origin, direction, range, maxMissDistance });
        },
        damageNpc(npc, damage, options = {}) {
            return damageNpc(npc, damage, npcs, options);
        },
        hasAliveTweakers() {
            return npcs.some((npc) => npc.behavior === "tweaker" && !npc.defeated);
        },
        getTweakerLine() {
            const alive = npcs.filter((npc) => npc.behavior === "tweaker" && !npc.defeated);
            if (alive.length === 0) {
                return "Nobody here wants to buy anything";
            }
            const pick = alive[Math.floor(Math.random() * alive.length)];
            return pick.tweakerSpec?.line ?? "Bring us stolen stuff and we'll pay cash.";
        },
        celebrateTweakers() {
            for (const npc of npcs) {
                if (npc.behavior === "tweaker" && !npc.defeated) {
                    npc.tweakerState.cheerTime = 2.4;
                }
            }
        },
        applyImpulseToNpc(npc, impulse) {
            applyImpulseToNpc(npc, impulse);
        },
        dispose() {
            scene.onBeforeRenderObservable.remove(observer);
            rideInput.dispose();

            for (const npc of npcs) {
                npc.proxy.dispose(false, true);
            }
        },
    };
}

function createNpc(scene, spec) {
    const proxy = BABYLON.MeshBuilder.CreateBox(
        spec.name,
        {
            width: 0.95,
            height: NPC_HEIGHT,
            depth: 0.75,
        },
        scene,
    );
    proxy.visibility = 0;
    proxy.position.set(spec.position[0], spec.position[1], spec.position[2]);
    proxy.rotation.y = BABYLON.Tools.ToRadians(spec.rotation);

    const model = (spec.modelFactory ?? createBlockHumanoid)(scene, proxy, spec);
    const healthBar = createHealthBar(scene, proxy, spec.name, spec.healthBarY ?? 1.75);
    healthBar.root.setEnabled(false);

    return {
        proxy,
        model,
        healthBar,
        origin: proxy.position.clone(),
        health: spec.health ?? NPC_MAX_HEALTH,
        maxHealth: spec.health ?? NPC_MAX_HEALTH,
        defeated: false,
        behavior: spec.behavior ?? "wander",
        behaviorState: {
            phase: "idle",
            timer: 0,
            chargeDirection: new BABYLON.Vector3(),
            noticeTimer: 0,
            burstRemaining: 0,
            shotTimer: 0,
            burstCooldown: 0,
        },
        alerted: false,
        flinchTime: 0,
        ragdoll: null,
        droneState: {
            time: Math.random() * Math.PI * 2,
            crashed: false,
            respawnTimer: 0,
        },
        tweakerState: {
            seed: Math.random() * Math.PI * 2,
            time: Math.random() * 10,
            cheerTime: 0,
            respawnTimer: 0,
        },
        militaryState: {
            calmTimer: 0,
            attacked: false,
            trespassWarned: false,
        },
        patrol: spec.patrol ? spec.patrol.map(([x, z]) => ({ x, z })) : null,
        patrolIndex: spec.patrol ? 1 % spec.patrol.length : 0,
        patrolSpeed: spec.patrolSpeed ?? 1.5,
        patrolWait: spec.patrol ? 0.4 + Math.random() * 1.2 : 0,
        faction: spec.faction ?? null,
        playerHostile: false,
        warCalmTimer: 0,
        homePosition: proxy.position.clone(),
        homeRotation: proxy.rotation.y,
        collisionRadius: spec.collisionRadius ?? NPC_COLLISION_RADIUS,
        targetYOffset: spec.targetYOffset ?? 0.85,
        mountable: Boolean(spec.mountable),
        mountLabel: spec.mountLabel ?? "Mount",
        ridden: false,
        ride: {
            speed: 0,
            steeringAngle: 0,
            walkTime: 0,
        },
        velocity: new BABYLON.Vector3(),
        wanderRadius: spec.wanderRadius,
        wanderSpeed: spec.wanderSpeed,
        walkTime: Math.random() * Math.PI * 2,
        pathTime: Math.random() * Math.PI * 2,
    };
}

function createHealthBar(scene, parent, name, height) {
    const root = new BABYLON.TransformNode(`${name}HealthBar`, scene);
    root.parent = parent;
    root.position.set(0, height, 0);

    const backMaterial = makeMaterial(scene, `${name}HealthBack`, 0.08, 0.08, 0.08);
    const fillMaterial = makeMaterial(scene, `${name}HealthFill`, 0.2, 0.85, 0.18);

    const back = addBodyBox(scene, root, `${name}HealthBack`, { width: 1.08, height: 0.1, depth: 0.08 }, [0, 0, 0], backMaterial);
    const fill = addBodyBox(scene, root, `${name}HealthFill`, { width: 1, height: 0.12, depth: 0.1 }, [0, 0.01, -0.01], fillMaterial);

    return {
        root,
        back,
        fill,
        fillMaterial,
    };
}

function createBlockHumanoid(scene, parent, spec) {
    const shirt = spec.shirt ?? [0.2, 0.32, 0.48];
    return createRiggedHumanoid(scene, parent, {
        name: spec.name,
        formal: false,
        goldChain: false,
        goldWatch: false,
        eyeBags: false,
        messyHair: false,
        colors: {
            skin: [0.76, 0.56, 0.4],
            jacket: shirt,
            jacketDark: [shirt[0] * 0.68, shirt[1] * 0.68, shirt[2] * 0.68],
            pants: [0.11, 0.13, 0.17],
            shoes: [0.035, 0.03, 0.03],
            hair: [0.07, 0.045, 0.025],
            shirt,
        },
    });
}

function createMudZombieHumanoid(scene, parent, spec) {
    const shirt = spec.shirt ?? [0.16, 0.34, 0.13];
    const model = createRiggedHumanoid(scene, parent, {
        name: spec.name,
        formal: false,
        goldChain: false,
        goldWatch: false,
        eyeBags: false,
        messyHair: true,
        zombie: true,
        colors: {
            skin: [0.56, 0.45, 0.32],
            jacket: shirt,
            jacketDark: [shirt[0] * 0.65, shirt[1] * 0.65, shirt[2] * 0.65],
            pants: [0.12, 0.1, 0.08],
            shoes: [0.04, 0.035, 0.03],
            hair: [0.06, 0.045, 0.02],
            shirt: [0.22, 0.11, 0.05],
        },
    });
    model.root.scaling.set(1.04, 0.96, 1.04);
    return model;
}

function createMafiaHumanoid(scene, parent, spec) {
    const jacket = spec.boss ? [0.035, 0.035, 0.045] : [0.06, 0.065, 0.08];
    const model = createRiggedHumanoid(scene, parent, {
        name: spec.name,
        mafia: true,
        formal: false,
        goldChain: true,
        goldWatch: true,
        eyeBags: true,
        messyHair: false,
        boss: Boolean(spec.boss),
        bandana: !spec.boss,
        colors: {
            skin: [0.74, 0.56, 0.42],
            jacket,
            jacketDark: [jacket[0] * 0.65, jacket[1] * 0.65, jacket[2] * 0.65],
            pants: [0.06, 0.07, 0.09],
            shoes: [0.025, 0.025, 0.03],
            hair: [0.04, 0.03, 0.02],
            shirt: [0.085, 0.09, 0.11],
            gold: [0.78, 0.61, 0.24],
        },
    });

    const rifle = createAk47Mesh(scene, `${spec.name}Ak47`);
    rifle.parent = model.root;
    rifle.position.set(0.12, 1.22, 0.46);
    rifle.rotation.y = BABYLON.Tools.ToRadians(-16);
    rifle.rotation.z = BABYLON.Tools.ToRadians(-6);
    rifle.scaling.setAll(0.46);
    model.weapon = rifle;
    model.weaponBase = {
        position: rifle.position.clone(),
        rotation: { x: rifle.rotation.x, y: rifle.rotation.y, z: rifle.rotation.z },
    };
    model.holdRifle = true;
    model.idleStyle = "mafia";
    return model;
}

function createMilitaryHumanoid(scene, parent, spec) {
    const fatigue = spec.uniform ?? spec.shirt ?? [0.24, 0.28, 0.17];
    const model = createRiggedHumanoid(scene, parent, {
        name: spec.name,
        military: true,
        formal: false,
        goldChain: false,
        goldWatch: false,
        eyeBags: false,
        messyHair: false,
        colors: {
            skin: [0.68, 0.5, 0.36],
            jacket: fatigue,
            jacketDark: [fatigue[0] * 0.62, fatigue[1] * 0.62, fatigue[2] * 0.62],
            pants: [0.17, 0.2, 0.12],
            shoes: [0.03, 0.028, 0.025],
            hair: [0.05, 0.04, 0.025],
            shirt: [0.16, 0.18, 0.12],
            helmet: [0.2, 0.24, 0.15],
            vest: [0.11, 0.13, 0.09],
        },
    });

    const rifle = createMilitaryRifleMesh(scene, `${spec.name}Rifle`);
    rifle.parent = model.root;
    rifle.position.set(0.12, 1.22, 0.46);
    rifle.rotation.y = BABYLON.Tools.ToRadians(-16);
    rifle.rotation.z = BABYLON.Tools.ToRadians(-6);
    rifle.scaling.setAll(0.46);
    model.weapon = rifle;
    model.weaponBase = {
        position: rifle.position.clone(),
        rotation: { x: rifle.rotation.x, y: rifle.rotation.y, z: rifle.rotation.z },
    };
    model.holdRifle = true;
    model.idleStyle = "military";
    return model;
}

function createTweakerHumanoid(scene, parent, spec) {
    const guy = spec.tweakerSpec ?? {};
    const jacket = guy.jacket ?? [0.2, 0.22, 0.28];
    const pants = guy.pants ?? [0.14, 0.13, 0.12];
    const tie = guy.tie ?? [0.4, 0.1, 0.1];
    const hair = guy.hair ?? [0.08, 0.05, 0.03];
    return createRiggedHumanoid(scene, parent, {
        name: spec.name,
        tweaker: true,
        tieTilt: guy.tieTilt ?? 0.15,
        messyHair: true,
        eyeBags: true,
        goldWatch: true,
        colors: {
            skin: [0.74, 0.58, 0.45],
            jacket,
            jacketDark: [jacket[0] * 0.62, jacket[1] * 0.62, jacket[2] * 0.62],
            pants,
            shirt: [0.82, 0.8, 0.73],
            tie,
            hair,
            shoes: [0.035, 0.03, 0.03],
            eyeWhite: [0.86, 0.84, 0.78],
            eyeBag: [0.32, 0.22, 0.2],
            gold: [0.72, 0.56, 0.2],
        },
    });
}

function createDrone(scene, parent, spec) {
    const dark = makeMaterial(scene, `${spec.name}Body`, 0.09, 0.105, 0.12);
    const mid = makeMaterial(scene, `${spec.name}Frame`, 0.22, 0.25, 0.27);
    const rotorMat = makeMaterial(scene, `${spec.name}Rotor`, 0.035, 0.038, 0.04);
    const accent = makeMaterial(scene, `${spec.name}Accent`, 0.72, 0.11, 0.07);
    const lens = makeMaterial(scene, `${spec.name}Lens`, 0.12, 0.45, 0.55);
    lens.emissiveColor = new BABYLON.Color3(0.12, 0.42, 0.5);
    accent.emissiveColor = new BABYLON.Color3(0.42, 0.04, 0.02);

    const root = new BABYLON.TransformNode(`${spec.name}DroneRoot`, scene);
    root.parent = parent;
    root.position.y = 0;

    addBodyBox(scene, root, `${spec.name}Body`, { width: 0.82, height: 0.26, depth: 0.95 }, [0, 0, 0], dark);
    addBodyBox(scene, root, `${spec.name}TopShell`, { width: 0.58, height: 0.16, depth: 0.66 }, [0, 0.19, -0.06], mid);
    addBodyBox(scene, root, `${spec.name}Front`, { width: 0.36, height: 0.2, depth: 0.22 }, [0, -0.02, 0.52], accent);
    addBodyBox(scene, root, `${spec.name}CameraHousing`, { width: 0.2, height: 0.2, depth: 0.15 }, [0, -0.2, 0.44], dark);
    addBodyBox(scene, root, `${spec.name}CameraLens`, { width: 0.13, height: 0.13, depth: 0.06 }, [0, -0.2, 0.53], lens);
    addBodyBox(scene, root, `${spec.name}Antenna`, { width: 0.035, height: 0.46, depth: 0.035 }, [-0.26, 0.42, -0.3], mid);
    addBodyBox(scene, root, `${spec.name}AntennaTip`, { width: 0.07, height: 0.07, depth: 0.07 }, [-0.26, 0.66, -0.3], accent);

    const rotors = [];
    for (const [sx, sz] of [[-1, 1], [1, 1], [1, -1], [-1, -1]]) {
        const arm = addBodyBox(scene, root, `${spec.name}Arm`, { width: 0.78, height: 0.09, depth: 0.1 }, [sx * 0.58, 0.04, sz * 0.58], mid);
        arm.rotation.y = Math.atan2(sz, sx) * 0.36;
        const motor = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}Motor`, { diameter: 0.2, height: 0.24, tessellation: 10 }, scene);
        motor.parent = root;
        motor.position.set(sx * 0.92, 0.16, sz * 0.92);
        motor.material = dark;
        const rotorRoot = new BABYLON.TransformNode(`${spec.name}Rotor`, scene);
        rotorRoot.parent = root;
        rotorRoot.position.set(sx * 0.92, 0.31, sz * 0.92);
        addBodyBox(scene, rotorRoot, `${spec.name}RotorBladeA`, { width: 1.05, height: 0.025, depth: 0.09 }, [0, 0, 0], rotorMat);
        addBodyBox(scene, rotorRoot, `${spec.name}RotorBladeB`, { width: 0.09, height: 0.025, depth: 1.05 }, [0, 0, 0], rotorMat);
        rotors.push(rotorRoot);
    }

    for (const side of [-1, 1]) {
        addBodyBox(scene, root, `${spec.name}Skid`, { width: 0.08, height: 0.06, depth: 0.9 }, [side * 0.34, -0.3, 0], mid);
        addBodyBox(scene, root, `${spec.name}SkidLegFront`, { width: 0.06, height: 0.22, depth: 0.06 }, [side * 0.34, -0.2, 0.34], mid);
        addBodyBox(scene, root, `${spec.name}SkidLegRear`, { width: 0.06, height: 0.22, depth: 0.06 }, [side * 0.34, -0.2, -0.34], mid);
    }
    const dynamicMeshes = new Set();
    for (const rotor of rotors) {
        for (const child of rotor.getChildMeshes()) {
            dynamicMeshes.add(child);
        }
    }
    mergeLocalChildrenByMaterial(
        root,
        root.getChildMeshes().filter((child) => !dynamicMeshes.has(child)),
        spec.name,
    );
    root.scaling.setAll(1.2);

    return { root, rotors };
}

function createMountedOfficer(scene, parent, spec) {
    const horseBody = makeMaterial(scene, `${spec.name}HorseBody`, 0.28, 0.16, 0.08);
    const horseMane = makeMaterial(scene, `${spec.name}HorseMane`, 0.045, 0.03, 0.02);
    const tack = makeMaterial(scene, `${spec.name}Tack`, 0.04, 0.035, 0.03);
    const metal = makeMaterial(scene, `${spec.name}Metal`, 0.72, 0.68, 0.52);
    const skin = makeMaterial(scene, `${spec.name}Skin`, 0.76, 0.56, 0.4);
    const shirt = makeMaterial(scene, `${spec.name}Shirt`, spec.shirt[0], spec.shirt[1], spec.shirt[2]);
    const pants = makeMaterial(scene, `${spec.name}Pants`, 0.08, 0.09, 0.12);
    const hat = makeMaterial(scene, `${spec.name}Hat`, 0.58, 0.39, 0.18);
    const black = makeMaterial(scene, `${spec.name}Black`, 0.025, 0.022, 0.018);

    const root = new BABYLON.TransformNode(`${spec.name}MountedRoot`, scene);
    root.parent = parent;
    root.position.y = -NPC_HALF_HEIGHT;

    const horseRoot = new BABYLON.TransformNode(`${spec.name}Horse`, scene);
    horseRoot.parent = root;

    addBodyBox(scene, horseRoot, `${spec.name}HorseTorso`, { width: 0.95, height: 0.82, depth: 2.15 }, [0, 0.92, 0], horseBody);
    addBodyBox(scene, horseRoot, `${spec.name}HorseChest`, { width: 0.86, height: 0.95, depth: 0.55 }, [0, 1.02, 0.98], horseBody);

    const neck = addBodyBox(scene, horseRoot, `${spec.name}HorseNeck`, { width: 0.46, height: 0.95, depth: 0.36 }, [0, 1.55, 1.12], horseBody);
    neck.rotation.x = BABYLON.Tools.ToRadians(-24);
    const head = addBodyBox(scene, horseRoot, `${spec.name}HorseHead`, { width: 0.52, height: 0.48, depth: 0.68 }, [0, 1.95, 1.55], horseBody);
    head.rotation.x = BABYLON.Tools.ToRadians(-8);
    addBodyBox(scene, horseRoot, `${spec.name}HorseMuzzle`, { width: 0.44, height: 0.28, depth: 0.34 }, [0, 1.82, 1.98], horseMane);
    addBodyBox(scene, horseRoot, `${spec.name}HorseMane`, { width: 0.12, height: 0.9, depth: 0.2 }, [0, 1.57, 0.88], horseMane);
    addBodyBox(scene, horseRoot, `${spec.name}HorseTail`, { width: 0.22, height: 0.22, depth: 0.86 }, [0, 1.06, -1.36], horseMane).rotation.x = BABYLON.Tools.ToRadians(-18);

    const horseLegs = [];

    for (const [index, x] of [-0.38, 0.38].entries()) {
        for (const z of [-0.68, 0.72]) {
            const baseRotation = BABYLON.Tools.ToRadians(z > 0 ? -4 : 5);
            const leg = addBodyBox(scene, horseRoot, `${spec.name}HorseLeg${index}${z}`, { width: 0.22, height: 0.88, depth: 0.24 }, [x, 0.3, z], horseBody);
            leg.rotation.x = baseRotation;
            addBodyBox(scene, horseRoot, `${spec.name}HorseHoof${index}${z}`, { width: 0.3, height: 0.14, depth: 0.34 }, [x, -0.2, z + 0.03], black);
            horseLegs.push({
                leg,
                baseRotation,
                phase: (index === 0) === (z > 0) ? 0 : Math.PI,
            });
        }
    }

    addBodyBox(scene, horseRoot, `${spec.name}Saddle`, { width: 1.02, height: 0.18, depth: 0.82 }, [0, 1.38, -0.02], tack);
    addBodyBox(scene, horseRoot, `${spec.name}SaddleBlanket`, { width: 1.08, height: 0.08, depth: 1.05 }, [0, 1.28, -0.02], shirt);

    const riderRoot = new BABYLON.TransformNode(`${spec.name}Officer`, scene);
    riderRoot.parent = root;
    riderRoot.position.set(0, 1.22, -0.06);

    const torso = addBodyBox(scene, riderRoot, `${spec.name}OfficerTorso`, { width: 0.68, height: 0.78, depth: 0.36 }, [0, 0.75, 0], shirt);
    addBodyBox(scene, riderRoot, `${spec.name}OfficerNeck`, { width: 0.22, height: 0.12, depth: 0.18 }, [0, 1.2, 0], skin);
    addBodyBox(scene, riderRoot, `${spec.name}OfficerHead`, { width: 0.46, height: 0.46, depth: 0.4 }, [0, 1.48, 0], skin);
    addBodyBox(scene, riderRoot, `${spec.name}Badge`, { width: 0.12, height: 0.12, depth: 0.03 }, [0.2, 0.84, 0.2], metal);

    const hatBrim = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}CowboyHatBrim`, { diameter: 0.72, height: 0.06, tessellation: 20 }, scene);
    hatBrim.parent = riderRoot;
    hatBrim.position.set(0, 1.75, 0);
    hatBrim.scaling.z = 0.72;
    hatBrim.material = hat;

    const hatCrown = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}CowboyHatCrown`, { diameterTop: 0.34, diameterBottom: 0.42, height: 0.28, tessellation: 16 }, scene);
    hatCrown.parent = riderRoot;
    hatCrown.position.set(0, 1.91, 0);
    hatCrown.material = hat;

    const leftArm = createArm(scene, riderRoot, `${spec.name}OfficerLeftArm`, [-0.49, 0.78, 0.06], shirt, skin);
    const rightArm = createArm(scene, riderRoot, `${spec.name}OfficerRightArm`, [0.49, 0.78, 0.06], shirt, skin);
    const leftLeg = createLeg(scene, riderRoot, `${spec.name}OfficerLeftLeg`, [-0.24, 0.32, 0.12], pants, black);
    const rightLeg = createLeg(scene, riderRoot, `${spec.name}OfficerRightLeg`, [0.24, 0.32, 0.12], pants, black);
    leftLeg.rotation.x = BABYLON.Tools.ToRadians(42);
    rightLeg.rotation.x = BABYLON.Tools.ToRadians(42);

    addBodyBox(scene, riderRoot, `${spec.name}LeftRein`, { width: 0.04, height: 0.04, depth: 1.26 }, [-0.16, 0.76, 0.72], tack).rotation.x = BABYLON.Tools.ToRadians(18);
    addBodyBox(scene, riderRoot, `${spec.name}RightRein`, { width: 0.04, height: 0.04, depth: 1.26 }, [0.16, 0.76, 0.72], tack).rotation.x = BABYLON.Tools.ToRadians(18);

    const playerRiderRoot = createMountedPlayerRider(scene, root, spec);
    playerRiderRoot.setEnabled(false);

    return {
        root,
        torso,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
        horseRoot,
        horseLegs,
        riderRoot,
        playerRiderRoot,
    };
}

function createMountedPlayerRider(scene, parent, spec) {
    const skin = makeMaterial(scene, `${spec.name}PlayerRiderSkin`, 0.78, 0.58, 0.42);
    const shirt = makeMaterial(scene, `${spec.name}PlayerRiderShirt`, 0.13, 0.3, 0.72);
    const pants = makeMaterial(scene, `${spec.name}PlayerRiderPants`, 0.12, 0.13, 0.16);
    const shoes = makeMaterial(scene, `${spec.name}PlayerRiderShoes`, 0.035, 0.035, 0.04);
    const hair = makeMaterial(scene, `${spec.name}PlayerRiderHair`, 0.08, 0.045, 0.025);

    const riderRoot = new BABYLON.TransformNode(`${spec.name}PlayerRider`, scene);
    riderRoot.parent = parent;
    riderRoot.position.set(0, 1.36, 0);
    riderRoot.scaling.setAll(0.92);

    addBodyBox(scene, riderRoot, `${spec.name}PlayerRiderTorso`, { width: 0.68, height: 0.78, depth: 0.36 }, [0, 0.75, 0], shirt);
    addBodyBox(scene, riderRoot, `${spec.name}PlayerRiderHead`, { width: 0.46, height: 0.46, depth: 0.4 }, [0, 1.48, 0], skin);
    addBodyBox(scene, riderRoot, `${spec.name}PlayerRiderHair`, { width: 0.5, height: 0.12, depth: 0.42 }, [0, 1.75, -0.02], hair);
    createArm(scene, riderRoot, `${spec.name}PlayerRiderLeftArm`, [-0.49, 0.78, 0.06], shirt, skin);
    createArm(scene, riderRoot, `${spec.name}PlayerRiderRightArm`, [0.49, 0.78, 0.06], shirt, skin);

    const leftLeg = createLeg(scene, riderRoot, `${spec.name}PlayerRiderLeftLeg`, [-0.34, 0.28, 0.1], pants, shoes);
    const rightLeg = createLeg(scene, riderRoot, `${spec.name}PlayerRiderRightLeg`, [0.34, 0.28, 0.1], pants, shoes);
    leftLeg.rotation.x = BABYLON.Tools.ToRadians(50);
    leftLeg.rotation.z = BABYLON.Tools.ToRadians(-12);
    rightLeg.rotation.x = BABYLON.Tools.ToRadians(50);
    rightLeg.rotation.z = BABYLON.Tools.ToRadians(12);

    return riderRoot;
}

function createArm(scene, parent, name, position, sleeveMaterial, handMaterial) {
    const armRoot = new BABYLON.TransformNode(name, scene);
    armRoot.parent = parent;
    armRoot.position.set(position[0], position[1], position[2]);

    addBodyBox(scene, armRoot, `${name}Sleeve`, { width: 0.26, height: 0.58, depth: 0.28 }, [0, -0.18, 0], sleeveMaterial);
    addBodyBox(scene, armRoot, `${name}Hand`, { width: 0.25, height: 0.24, depth: 0.26 }, [0, -0.6, 0], handMaterial);

    return armRoot;
}

function createLeg(scene, parent, name, position, pantsMaterial, shoeMaterial) {
    const legRoot = new BABYLON.TransformNode(name, scene);
    legRoot.parent = parent;
    legRoot.position.set(position[0], position[1], position[2]);

    addBodyBox(scene, legRoot, `${name}Pants`, { width: 0.31, height: 0.68, depth: 0.34 }, [0, -0.08, 0], pantsMaterial);
    addBodyBox(scene, legRoot, `${name}Shoe`, { width: 0.34, height: 0.18, depth: 0.48 }, [0, -0.5, 0.06], shoeMaterial);

    return legRoot;
}

function updateNpc(npc, collisionWorld, rideInput, playerController, deltaSeconds, allNpcs = [], audioSystem = null, onPromptChange = null, terrain = null) {
    if (npc.ridden) {
        updateMountedHorse(npc, collisionWorld, rideInput, deltaSeconds, terrain);
        return;
    }

    if (npc.defeated) {
        if (npc.behavior === "drone") {
            updateDefeatedDrone(npc, deltaSeconds);
            return;
        }
        if (npc.ragdoll) {
            updateRagdollNpc(npc, collisionWorld, deltaSeconds);
            return;
        }
        integrateNpcVelocity(npc, collisionWorld, deltaSeconds, DEFEATED_DRAG);
        if (npc.mountable) {
            npc.model.riderRoot?.setEnabled(false);
            npc.model.playerRiderRoot?.setEnabled(false);
            npc.model.root.rotation.z = approach(npc.model.root.rotation.z, 0, deltaSeconds * 5);
            npc.proxy.position.y = NPC_HALF_HEIGHT;
        } else {
            npc.model.root.rotation.z = approach(npc.model.root.rotation.z, BABYLON.Tools.ToRadians(82), deltaSeconds * 4);
        }
        npc.healthBar.root.setEnabled(false);
        return;
    }

    if (npc.velocity.lengthSquared() > 0.01) {
        integrateNpcVelocity(npc, collisionWorld, deltaSeconds, KNOCKBACK_DRAG);
        npc.walkTime += deltaSeconds * WALK_CYCLE_SPEED;
        animateHumanoid(npc.model, npc.walkTime, 0.15, deltaSeconds);
        updateHealthBar(npc);
        return;
    }

    if (npc.behavior === "tweaker") {
        updateTweakerNpc(npc, playerController, deltaSeconds);
        updateHealthBar(npc);
        return;
    }

    if (npc.behavior === "drone") {
        updateDroneNpc(npc, deltaSeconds, terrain);
        updateHealthBar(npc);
        return;
    }

    if (npc.behavior === "mafia") {
        updateMafiaNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange, terrain);
        updateHealthBar(npc);
        return;
    }

    if (npc.behavior === "military") {
        updateMilitaryNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange, terrain);
        updateHealthBar(npc);
        return;
    }

    if (npc.behavior === "charger" && updateChargingNpc(npc, collisionWorld, playerController, deltaSeconds)) {
        updateHealthBar(npc);
        return;
    }

    npc.pathTime += deltaSeconds * npc.wanderSpeed;

    const nextX = npc.origin.x + Math.sin(npc.pathTime * 0.65) * npc.wanderRadius;
    const nextZ = npc.origin.z + Math.cos(npc.pathTime * 0.43) * npc.wanderRadius * 0.55;
    const deltaX = nextX - npc.proxy.position.x;
    const deltaZ = nextZ - npc.proxy.position.z;
    const speed = Math.hypot(deltaX, deltaZ);

    const previousPosition = npc.proxy.position.clone();
    npc.proxy.position.x = nextX;
    npc.proxy.position.z = nextZ;
    const resolvedPosition = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
    const collided = resolvedPosition.x !== npc.proxy.position.x || resolvedPosition.z !== npc.proxy.position.z;
    npc.proxy.position.x = resolvedPosition.x;
    npc.proxy.position.z = resolvedPosition.z;
    npc.proxy.position.y = NPC_HALF_HEIGHT;

    if (collided) {
        npc.pathTime += 1.2;
    }

    if (speed > 0.0001) {
        npc.proxy.rotation.y = Math.atan2(deltaX, deltaZ);
    }

    npc.walkTime += deltaSeconds * WALK_CYCLE_SPEED;
    animateHumanoid(npc.model, npc.walkTime, Math.min(speed * 12, 1), deltaSeconds);
    updateHealthBar(npc);
}

function updateChargingNpc(npc, collisionWorld, playerController, deltaSeconds) {
    if (!playerController?.active || !playerController.controlsEnabled) {
        npc.behaviorState.phase = "idle";
        return false;
    }

    const toPlayer = playerController.mesh.position.subtract(npc.proxy.position);
    toPlayer.y = 0;
    const distanceToPlayer = toPlayer.length();

    if (distanceToPlayer > CHARGER_AGGRO_RANGE && npc.behaviorState.phase === "idle") {
        return false;
    }

    npc.behaviorState.timer = Math.max(0, npc.behaviorState.timer - deltaSeconds);

    if (npc.behaviorState.phase === "idle") {
        npc.behaviorState.phase = "windup";
        npc.behaviorState.timer = CHARGER_WINDUP_SECONDS;
        npc.behaviorState.chargeDirection.copyFrom(toPlayer.lengthSquared() > 0.001 ? toPlayer.normalize() : getForward(npc.proxy));
    }

    if (npc.behaviorState.phase === "windup") {
        faceDirection(npc.proxy, toPlayer);
        npc.walkTime += deltaSeconds * 12;
        animateChargingWindup(npc);

        if (npc.behaviorState.timer <= 0) {
            npc.behaviorState.phase = "charge";
            npc.behaviorState.timer = CHARGER_CHARGE_SECONDS;
            npc.behaviorState.chargeDirection.copyFrom(toPlayer.lengthSquared() > 0.001 ? toPlayer.normalize() : getForward(npc.proxy));
        }
        return true;
    }

    if (npc.behaviorState.phase === "charge") {
        const previousPosition = npc.proxy.position.clone();
        const chargeDirection = npc.behaviorState.chargeDirection;
        npc.proxy.position.x = clamp(npc.proxy.position.x + chargeDirection.x * CHARGER_SPEED * deltaSeconds, -86, 86);
        npc.proxy.position.z = clamp(npc.proxy.position.z + chargeDirection.z * CHARGER_SPEED * deltaSeconds, -86, 86);
        const resolvedPosition = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
        const collided = resolvedPosition.x !== npc.proxy.position.x || resolvedPosition.z !== npc.proxy.position.z;
        npc.proxy.position.x = resolvedPosition.x;
        npc.proxy.position.z = resolvedPosition.z;
        npc.proxy.position.y = NPC_HALF_HEIGHT;
        npc.proxy.rotation.y = Math.atan2(chargeDirection.x, chargeDirection.z);
        npc.walkTime += deltaSeconds * 16;
        animateHumanoid(npc.model, npc.walkTime, 1.35, deltaSeconds);

        if (distanceToPlayer <= CHARGER_HIT_RANGE) {
            applyImpulseToNpc(npc, chargeDirection.scale(-7));
            npc.behaviorState.phase = "recover";
            npc.behaviorState.timer = CHARGER_RECOVER_SECONDS;
        } else if (collided || npc.behaviorState.timer <= 0) {
            npc.behaviorState.phase = "recover";
            npc.behaviorState.timer = CHARGER_RECOVER_SECONDS;
        }
        return true;
    }

    if (npc.behaviorState.phase === "recover") {
        npc.walkTime += deltaSeconds * 4;
        animateChargingRecover(npc);

        if (npc.behaviorState.timer <= 0) {
            npc.behaviorState.phase = distanceToPlayer <= CHARGER_AGGRO_RANGE ? "windup" : "idle";
            npc.behaviorState.timer = npc.behaviorState.phase === "windup" ? CHARGER_WINDUP_SECONDS : 0;
        }
        return true;
    }

    return false;
}


function updateDroneNpc(npc, deltaSeconds, terrain = null) {
    const dt = Math.min(deltaSeconds, 0.05);
    const state = npc.droneState;
    state.time += dt * 0.26;

    const centerX = 8;
    const centerZ = 5;
    const radiusX = 26;
    const radiusZ = 21;
    const x = centerX + Math.cos(state.time) * radiusX;
    const z = centerZ + Math.sin(state.time) * radiusZ;
    const nextX = centerX + Math.cos(state.time + 0.04) * radiusX;
    const nextZ = centerZ + Math.sin(state.time + 0.04) * radiusZ;
    const ground = terrain?.getHeightAt(x, z) ?? 0;
    const altitude = ground + 3.4 + Math.sin(state.time * 3.3) * 0.3;

    npc.proxy.position.set(x, altitude, z);
    npc.proxy.rotation.y = Math.atan2(nextX - x, nextZ - z);
    npc.origin.copyFrom(npc.proxy.position);
    npc.model.root.rotation.x = Math.sin(state.time * 2.1) * 0.045;
    npc.model.root.rotation.z = -0.14;

    for (let i = 0; i < (npc.model.rotors?.length ?? 0); i += 1) {
        npc.model.rotors[i].rotation.y += dt * (i % 2 === 0 ? 42 : -42);
    }
}

function updateDefeatedDrone(npc, deltaSeconds) {
    const dt = Math.min(deltaSeconds, 0.05);
    const state = npc.droneState;
    if (!state.crashed) {
        npc.proxy.position.y = Math.max(0.45, npc.proxy.position.y - dt * 7.5);
        npc.model.root.rotation.z += dt * 7.5;
        npc.model.root.rotation.x += dt * 4.2;
        for (const rotor of npc.model.rotors ?? []) {
            rotor.rotation.y += dt * 6;
        }
        if (npc.proxy.position.y <= 0.5) {
            state.crashed = true;
            state.respawnTimer = 7;
            createDroneBurst(npc.proxy.getScene(), npc.proxy.position);
        }
        return;
    }

    state.respawnTimer -= dt;
    if (state.respawnTimer > 0) {
        return;
    }

    npc.defeated = false;
    npc.health = npc.maxHealth;
    npc.healthBar.root.setEnabled(false);
    npc.model.root.rotation.x = 0;
    npc.model.root.rotation.z = 0;
    state.crashed = false;
    state.respawnTimer = 0;
    state.time = Math.random() * Math.PI * 2;
    npc.proxy.position.y = 3.4;
}

function createDroneBurst(scene, position) {
    const material = new BABYLON.StandardMaterial("droneBurstMaterial", scene);
    material.emissiveColor = new BABYLON.Color3(1, 0.5, 0.12);
    material.diffuseColor = material.emissiveColor;
    const flash = BABYLON.MeshBuilder.CreateSphere("droneBurstFlash", { diameter: 1.2, segments: 10 }, scene);
    flash.position.copyFrom(position);
    flash.position.y = 0.7;
    flash.material = material;
    const start = performance.now();
    const observer = scene.onBeforeRenderObservable.add(() => {
        const t = (performance.now() - start) / 320;
        flash.scaling.setAll(1 + t * 2.6);
        flash.visibility = Math.max(0, 1 - t);
        if (t >= 1) {
            scene.onBeforeRenderObservable.remove(observer);
            flash.dispose();
            material.dispose();
        }
    });
}

function alertMafia(sourceNpc, npcs, radius = 18) {
    for (const npc of npcs) {
        if (!npc || npc.behavior !== "mafia" || npc.defeated) {
            continue;
        }
        if (BABYLON.Vector3.Distance(sourceNpc.proxy.position, npc.proxy.position) > radius) {
            continue;
        }
        npc.playerHostile = true;
        if (!npc.alerted) {
            npc.alerted = true;
            npc.behaviorState.noticeTimer = 0.65;
            npc.behaviorState.burstRemaining = 0;
            npc.behaviorState.shotTimer = 0;
            npc.behaviorState.burstCooldown = 0;
        }
    }
}

function updateMafiaNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange, terrain = null) {
    const dt = Math.min(deltaSeconds, 0.05);
    const bs = npc.behaviorState;
    const target = selectNpcCombatTarget(npc, playerController, allNpcs);

    if (!npc.alerted && !target) {
        npc.model.combatFocused = false;
        npc.walkTime += dt * 1.1;
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    if (!target) {
        if (npc.alerted && !npc.playerHostile) {
            npc.warCalmTimer = (npc.warCalmTimer ?? 0) + dt;
            if (npc.warCalmTimer > 6) {
                npc.alerted = false;
                npc.warCalmTimer = 0;
            }
        } else {
            npc.warCalmTimer = 0;
        }
        npc.model.combatFocused = false;
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    npc.warCalmTimer = 0;
    npc.model.combatFocused = true;
    const toTarget = target.anchor.clone().subtract(npc.proxy.position);
    toTarget.y = 0;
    const distance = toTarget.length();
    faceDirection(npc.proxy, toTarget);

    const moveDirection = new BABYLON.Vector3();
    if (distance > 11) {
        moveDirection.copyFrom(toTarget).normalize();
    } else if (distance < 4.5) {
        moveDirection.copyFrom(toTarget).normalize().scale(-1);
    } else {
        const right = new BABYLON.Vector3(toTarget.z, 0, -toTarget.x).normalize();
        moveDirection.copyFrom(right).scale(Math.sin(npc.walkTime * 0.9 + npc.origin.x));
        moveDirection.addInPlace(toTarget.normalize().scale((7.5 - distance) * 0.16));
        if (moveDirection.lengthSquared() > 1) {
            moveDirection.normalize();
        }
    }

    const moveSpeed = 2.6;
    if (moveDirection.lengthSquared() > 0.0001) {
        const previousPosition = npc.proxy.position.clone();
        npc.proxy.position.x = clamp(npc.proxy.position.x + moveDirection.x * moveSpeed * dt, -84, 84);
        npc.proxy.position.z = clamp(npc.proxy.position.z + moveDirection.z * moveSpeed * dt, -84, 84);
        const resolved = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
        npc.proxy.position.x = resolved.x;
        npc.proxy.position.z = resolved.z;
        npc.proxy.position.y = NPC_HALF_HEIGHT;
        npc.walkTime += dt * WALK_CYCLE_SPEED * 0.45;
    }

    animateHumanoid(npc.model, npc.walkTime, moveDirection.lengthSquared() > 0.0001 ? 0.5 : 0.1, dt);

    bs.burstCooldown = Math.max(0, bs.burstCooldown - dt);
    if (bs.noticeTimer > 0) {
        bs.noticeTimer -= dt;
    }

    if (bs.burstCooldown <= 0 && bs.burstRemaining <= 0 && bs.noticeTimer <= 0 && distance < 30) {
        bs.burstRemaining = 3;
        bs.shotTimer = 0;
    }

    if (bs.burstRemaining > 0) {
        bs.shotTimer -= dt;
        if (bs.shotTimer <= 0 && distance < 32) {
            fireMafiaShot(npc, target, playerController, audioSystem, onPromptChange, allNpcs, terrain, collisionWorld);
            bs.burstRemaining -= 1;
            bs.shotTimer = 0.12;
            if (bs.burstRemaining <= 0) {
                bs.burstCooldown = 0.95 + Math.random() * 0.7;
            }
        }
    }
}

function fireMafiaShot(npc, target, playerController, audioSystem, onPromptChange, allNpcs = [], terrain = null, collisionWorld = null) {
    fireNpcShot({
        npc,
        target,
        playerController,
        audioSystem,
        onPromptChange,
        allNpcs,
        terrain,
        collisionWorld,
        damage: 5,
        maxRange: 34,
        spreadX: 0.075,
        spreadY: 0.05,
        crouchThreshold: 0.44,
        standThreshold: 0.68,
        tracerName: "mafiaAkTracer",
        hitColor: [1, 0.42, 0.16],
        missColor: [1, 0.78, 0.3],
        resetPrompt: "You got wasted — mafia reset to their spots",
    });
}

function getNpcMuzzlePosition(npc, offsetY = 1.34) {
    const forward = getForward(npc.proxy);
    const right = getRight(npc.proxy);
    return npc.proxy.position.add(new BABYLON.Vector3(0, offsetY, 0))
        .add(forward.scale(0.95))
        .add(right.scale(0.18));
}

function findNpcBulletIntercept(shooter, npcs, origin, direction, maxDistance) {
    const shooterFaction = getNpcFaction(shooter);
    let best = null;

    for (const other of npcs) {
        if (!other || other === shooter || other.defeated || other.behavior === "drone" || other.ridden) {
            continue;
        }
        if (getNpcFaction(other) === shooterFaction) {
            continue;
        }
        const center = other.proxy.position.add(new BABYLON.Vector3(0, other.targetYOffset ?? 0.85, 0));
        const toTarget = center.subtract(origin);
        const along = BABYLON.Vector3.Dot(toTarget, direction);
        if (along <= 0.2 || along >= maxDistance) {
            continue;
        }
        const closest = origin.add(direction.scale(along));
        const missDistance = BABYLON.Vector3.Distance(center, closest);
        const hitRadius = Math.max(0.58, (other.collisionRadius ?? 0.48) * 1.08);
        if (missDistance > hitRadius) {
            continue;
        }
        if (!best || along < best.along) {
            best = { npc: other, along, point: closest };
        }
    }

    return best;
}

function fireNpcShot({
    npc,
    target,
    playerController,
    audioSystem,
    onPromptChange,
    allNpcs = [],
    terrain = null,
    collisionWorld = null,
    damage,
    maxRange,
    spreadX,
    spreadY,
    crouchThreshold,
    standThreshold,
    tracerName,
    hitColor,
    missColor,
    resetPrompt,
}) {
    if (!target || (target.kind === "npc" && (!target.npc || target.npc.defeated))) {
        return;
    }
    const scene = npc.proxy.getScene();
    const start = getNpcMuzzlePosition(npc, 1.34);
    let targetPoint;
    if (target.kind === "player") {
        targetPoint = playerController.mesh.position.add(new BABYLON.Vector3(0, playerController.crouching ? 0.82 : 1.15, 0));
    } else {
        targetPoint = target.npc.proxy.position.add(new BABYLON.Vector3(0, target.npc.targetYOffset ?? 0.85, 0));
    }
    const direction = targetPoint.subtract(start);
    direction.y += 0.04;
    if (direction.lengthSquared() < 0.001) {
        return;
    }
    direction.normalize();
    direction.x += (Math.random() - 0.5) * spreadX;
    direction.y += (Math.random() - 0.5) * spreadY;
    direction.z += (Math.random() - 0.5) * spreadX;
    direction.normalize();

    const envHit = raycastWorld(scene, collisionWorld, terrain, start, direction, maxRange);
    const envDistance = envHit?.distance ?? Infinity;
    const maxDistance = Math.min(maxRange, envDistance);
    const npcHit = findNpcBulletIntercept(npc, allNpcs, start, direction, maxDistance);

    let playerHit = null;
    const playerMesh = playerController?.mesh;
    if (playerMesh && playerController.active && playerController.controlsEnabled) {
        const point = playerMesh.position.add(new BABYLON.Vector3(0, playerController.crouching ? 0.82 : 1.15, 0));
        const toPlayer = point.subtract(start);
        const along = BABYLON.Vector3.Dot(toPlayer, direction);
        if (along > 0.2 && along < maxDistance) {
            const closest = start.add(direction.scale(along));
            const missDistance = BABYLON.Vector3.Distance(point, closest);
            const threshold = playerController.crouching ? crouchThreshold : standThreshold;
            if (missDistance <= threshold) {
                playerHit = { along, point: closest };
            }
        }
    }

    const npcAlong = npcHit?.along ?? Infinity;
    const playerAlong = playerHit?.along ?? Infinity;
    let end = start.add(direction.scale(maxRange));
    let hitSomething = false;

    if (envHit && envDistance <= npcAlong && envDistance <= playerAlong) {
        end = envHit.point;
        spawnBulletImpact(scene, envHit.point);
    } else if (npcHit && npcAlong <= playerAlong) {
        end = npcHit.point;
        hitSomething = true;
        applyCrossfireDamage(npcHit.npc, damage, direction, npc, allNpcs, onPromptChange);
    } else if (playerHit) {
        end = playerHit.point;
        hitSomething = true;
        const result = playerController.applyDamage(damage, npc.proxy.position);
        if (result.died) {
            resetMafiaGuards(allNpcs);
            resetMilitarySoldiers(allNpcs);
            clearFactionHostilities();
            if (typeof onPromptChange === "function") {
                onPromptChange(resetPrompt, { holdMs: 2800 });
            }
        }
    }

    npc.model?.controller?.kickRecoil?.();
    audioSystem?.playMafiaGunshot?.();
    createNpcTracer(scene, start, end, hitSomething, tracerName, hitColor, missColor);
}

function createNpcTracer(scene, start, end, hit, tracerName, hitColor, missColor) {
    const tracer = BABYLON.MeshBuilder.CreateTube(
        tracerName,
        { path: [start, end], radius: hit ? 0.04 : 0.025, tessellation: 5 },
        scene,
    );
    const material = new BABYLON.StandardMaterial(`${tracerName}Material`, scene);
    material.emissiveColor = new BABYLON.Color3(
        hit ? hitColor[0] : missColor[0],
        hit ? hitColor[1] : missColor[1],
        hit ? hitColor[2] : missColor[2],
    );
    material.diffuseColor = material.emissiveColor;
    tracer.material = material;
    window.setTimeout(() => {
        tracer.dispose();
        material.dispose();
    }, 75);
}

function resetMafiaGuards(npcs) {
    for (const npc of npcs) {
        if (!npc || npc.behavior !== "mafia") {
            continue;
        }
        npc.proxy.position.copyFrom(npc.homePosition);
        npc.proxy.rotation.y = npc.homeRotation;
        npc.origin.copyFrom(npc.homePosition);
        npc.velocity.copyFromFloats(0, 0, 0);
        npc.health = npc.maxHealth;
        npc.defeated = false;
        npc.alerted = false;
        npc.playerHostile = false;
        npc.warCalmTimer = 0;
        npc.flinchTime = 0;
        if (npc.ragdoll?.nativeRagdoll) {
            npc.ragdoll.nativeRagdoll.dispose();
        }
        disposeRiggedRagdoll(npc.model);
        npc.ragdoll = null;
        npc.model.controller?.reset();
        npc.model.combatFocused = false;
        if (npc.model.weapon) {
            npc.model.weapon.setEnabled(true);
            if (npc.model.weaponBase) {
                npc.model.weapon.position.set(
                    npc.model.weaponBase.position.x,
                    npc.model.weaponBase.position.y,
                    npc.model.weaponBase.position.z,
                );
                npc.model.weapon.rotation.set(
                    npc.model.weaponBase.rotation.x,
                    npc.model.weaponBase.rotation.y,
                    npc.model.weaponBase.rotation.z,
                );
            }
        }
        npc.behaviorState.noticeTimer = 0;
        npc.behaviorState.burstRemaining = 0;
        npc.behaviorState.shotTimer = 0;
        npc.behaviorState.burstCooldown = 0;
        npc.healthBar.root.setEnabled(false);
        if (npc.model?.root) {
            npc.model.root.rotation.x = 0;
            npc.model.root.rotation.z = 0;
            npc.model.root.rotation.y = 0;
            npc.model.root.position.y = -NPC_HALF_HEIGHT;
        }
        if (npc.model?.torso) {
            npc.model.torso.rotation.x = 0;
            npc.model.torso.rotation.z = 0;
        }
        for (const limb of [npc.model?.leftArm, npc.model?.rightArm, npc.model?.leftLeg, npc.model?.rightLeg]) {
            limb?.rotation.set(0, 0, 0);
        }
    }
}

function integrateNpcVelocity(npc, collisionWorld, deltaSeconds, drag) {
    const previousPosition = npc.proxy.position.clone();
    npc.proxy.position.x += npc.velocity.x * deltaSeconds;
    npc.proxy.position.z += npc.velocity.z * deltaSeconds;

    const resolvedPosition = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
    const collided = resolvedPosition.x !== npc.proxy.position.x || resolvedPosition.z !== npc.proxy.position.z;
    npc.proxy.position.x = resolvedPosition.x;
    npc.proxy.position.z = resolvedPosition.z;
    npc.proxy.position.y = NPC_HALF_HEIGHT;

    if (collided) {
        npc.velocity.scaleInPlace(0.18);
    }

    if (npc.velocity.lengthSquared() > 0.001) {
        npc.proxy.rotation.y = Math.atan2(npc.velocity.x, npc.velocity.z);
    }

    const dragFactor = Math.exp(-drag * deltaSeconds);
    npc.velocity.scaleInPlace(dragFactor);
    npc.origin.x += (npc.proxy.position.x - npc.origin.x) * 0.04;
    npc.origin.z += (npc.proxy.position.z - npc.origin.z) * 0.04;
}

function updateMountedHorse(npc, collisionWorld, rideInput, deltaSeconds, terrain = null) {
    const acceleration = 11;
    const rollingDrag = 3.2;
    const brakeDrag = 12;
    const maxForward = 16;
    const maxReverse = -4.5;
    const maxSteeringAngle = BABYLON.Tools.ToRadians(42);
    const turnWheelBase = 3.2;

    const throttle = rideInput.throttle;
    const steering = rideInput.steering;
    npc.ride.steeringAngle = approach(npc.ride.steeringAngle, steering * maxSteeringAngle, BABYLON.Tools.ToRadians(130) * deltaSeconds);
    npc.ride.speed += throttle * acceleration * deltaSeconds;

    if (throttle === 0) {
        npc.ride.speed = approach(npc.ride.speed, 0, rollingDrag * deltaSeconds);
    }

    if (Math.sign(throttle) !== Math.sign(npc.ride.speed) && throttle !== 0) {
        npc.ride.speed = approach(npc.ride.speed, 0, brakeDrag * deltaSeconds);
    }

    npc.ride.speed = clamp(npc.ride.speed, maxReverse, maxForward);

    if (Math.abs(npc.ride.speed) > 0.02 && Math.abs(npc.ride.steeringAngle) > 0.001) {
        const yawRate = (npc.ride.speed / turnWheelBase) * Math.tan(npc.ride.steeringAngle);
        npc.proxy.rotation.y += yawRate * deltaSeconds;
    }

    const forward = getForward(npc.proxy);
    const previousPosition = npc.proxy.position.clone();
    npc.proxy.position.x = clamp(npc.proxy.position.x + forward.x * npc.ride.speed * deltaSeconds, -86, 86);
    npc.proxy.position.z = clamp(npc.proxy.position.z + forward.z * npc.ride.speed * deltaSeconds, -86, 86);
    const resolvedPosition = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
    const collided = resolvedPosition.x !== npc.proxy.position.x || resolvedPosition.z !== npc.proxy.position.z;
    npc.proxy.position.x = resolvedPosition.x;
    npc.proxy.position.z = resolvedPosition.z;
    const groundHeight = terrain?.getHeightAt(npc.proxy.position.x, npc.proxy.position.z) ?? 0;
    npc.proxy.position.y = NPC_HALF_HEIGHT + groundHeight;

    if (collided) {
        npc.ride.speed *= -0.18;
    }

    let slopePitch = 0;
    let slopeRoll = 0;
    if (terrain) {
        const forward = getForward(npc.proxy);
        const right = getRight(npc.proxy);
        const halfLength = 1.7;
        const halfWidth = 0.9;
        const front = terrain.getHeightAt(npc.proxy.position.x + forward.x * halfLength, npc.proxy.position.z + forward.z * halfLength);
        const back = terrain.getHeightAt(npc.proxy.position.x - forward.x * halfLength, npc.proxy.position.z - forward.z * halfLength);
        const rightHeight = terrain.getHeightAt(npc.proxy.position.x + right.x * halfWidth, npc.proxy.position.z + right.z * halfWidth);
        const leftHeight = terrain.getHeightAt(npc.proxy.position.x - right.x * halfWidth, npc.proxy.position.z - right.z * halfWidth);
        slopePitch = -Math.atan2(front - back, halfLength * 2);
        slopeRoll = Math.atan2(leftHeight - rightHeight, halfWidth * 2);
    }

    npc.origin.x = npc.proxy.position.x;
    npc.origin.z = npc.proxy.position.z;
    npc.origin.y = npc.proxy.position.y;
    npc.ride.walkTime += Math.abs(npc.ride.speed) * deltaSeconds * 3.8;
    animateHorseRide(
        npc.model,
        npc.ride.walkTime,
        Math.min(Math.abs(npc.ride.speed) / maxForward, 1),
        npc.ride.steeringAngle,
        slopePitch,
        slopeRoll,
    );
}

function animateHorseRide(model, walkTime, moveAmount, steeringAngle, slopePitch = 0, slopeRoll = 0) {
    if (!model.horseRoot) {
        return;
    }

    model.root.rotation.x = slopePitch;
    model.root.rotation.z = slopeRoll;
    model.horseRoot.rotation.y = steeringAngle * 0.12;
    model.horseRoot.position.y = Math.abs(Math.sin(walkTime)) * 0.045 * moveAmount;

    for (const horseLeg of model.horseLegs ?? []) {
        horseLeg.leg.rotation.x = horseLeg.baseRotation + Math.sin(walkTime + horseLeg.phase) * 0.42 * moveAmount;
        horseLeg.leg.rotation.z = Math.sin(walkTime + horseLeg.phase + Math.PI / 2) * 0.05 * moveAmount;
    }

    if (model.playerRiderRoot) {
        model.playerRiderRoot.rotation.z = -steeringAngle * 0.18;
        model.playerRiderRoot.position.y = 1.36 + Math.abs(Math.sin(walkTime)) * 0.035 * moveAmount;
    }
}

function findAvailableMount(npcs, playerMesh) {
    let nearestMount = null;

    for (const npc of npcs) {
        if (!npc.mountable || !npc.defeated || npc.ridden) {
            continue;
        }

        const distance = BABYLON.Vector3.Distance(playerMesh.position, npc.proxy.position);

        if (distance > MOUNT_ENTER_DISTANCE) {
            continue;
        }

        if (!nearestMount || distance < nearestMount.distance) {
            nearestMount = { npc, distance };
        }
    }

    return nearestMount?.npc ?? null;
}

function createRideInputState() {
    const pressed = new Set();

    function onKeyDown(event) {
        pressed.add(event.code);
    }

    function onKeyUp(event) {
        pressed.delete(event.code);
    }

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);

    return {
        get throttle() {
            const keyboardThrottle = Number(pressed.has("KeyW")) - Number(pressed.has("KeyS"));
            return clamp(keyboardThrottle + getMobileMoveInput().forward + getGamepadMoveInput().forward, -1, 1);
        },
        get steering() {
            const keyboardSteering = Number(pressed.has("KeyD")) - Number(pressed.has("KeyA"));
            return clamp(keyboardSteering + getMobileMoveInput().right + getGamepadMoveInput().right, -1, 1);
        },
        dispose() {
            window.removeEventListener("keydown", onKeyDown);
            window.removeEventListener("keyup", onKeyUp);
        },
    };
}

function findNpcTarget({ npcs, origin, direction, range, minDot }) {
    let bestHit = null;

    for (const npc of npcs) {
        if (npc.defeated) {
            continue;
        }

        const target = npc.proxy.position.add(new BABYLON.Vector3(0, npc.targetYOffset, 0));
        const toTarget = target.subtract(origin);
        const distance = toTarget.length();

        if (distance > range || distance < 0.001) {
            continue;
        }

        toTarget.normalize();
        const aimDot = BABYLON.Vector3.Dot(direction, toTarget);

        if (aimDot < minDot) {
            continue;
        }

        if (!bestHit || distance < bestHit.distance) {
            bestHit = {
                npc,
                distance,
                aimDot,
            };
        }
    }

    return bestHit;
}

function findRangedNpcTarget({ npcs, origin, direction, range, maxMissDistance }) {
    let bestHit = null;

    for (const npc of npcs) {
        if (npc.defeated) {
            continue;
        }

        const target = npc.proxy.position.add(new BABYLON.Vector3(0, npc.targetYOffset, 0));
        const toTarget = target.subtract(origin);
        const alongRay = BABYLON.Vector3.Dot(toTarget, direction);

        if (alongRay < 0 || alongRay > range) {
            continue;
        }

        const closestPoint = origin.add(direction.scale(alongRay));
        const missDistance = BABYLON.Vector3.Distance(target, closestPoint);

        if (missDistance > maxMissDistance) {
            continue;
        }

        if (!bestHit || missDistance < bestHit.missDistance || (missDistance === bestHit.missDistance && alongRay < bestHit.distance)) {
            bestHit = {
                npc,
                distance: alongRay,
                missDistance,
            };
        }
    }

    return bestHit;
}

function damageNpc(npc, damage, npcs = [], options = {}) {
    if (npc.defeated) {
        return {
            health: 0,
            defeated: true,
        };
    }

    npc.health = Math.max(0, npc.health - damage);
    npc.defeated = npc.health <= 0;
    updateHealthBar(npc);
    npc.flinchTime = 0.28;

    if (npc.defeated) {
        npc.healthBar.root.setEnabled(false);
        initNpcRagdoll(npc, options?.direction);
        if (npc.behavior === "mafia") {
            alertMafia(npc, npcs, 26);
        }
        if (npc.behavior === "military") {
            npc.playerHostile = true;
            npc.militaryState.attacked = true;
            alertMilitary(npc, npcs, 45, { attacked: true, playerHostile: true });
        }
    } else {
        if (npc.behavior === "mafia") {
            alertMafia(npc, npcs, 26);
        }
        if (npc.behavior === "military") {
            npc.playerHostile = true;
            npc.militaryState.attacked = true;
            alertMilitary(npc, npcs, 45, { attacked: true, playerHostile: true });
        }
    }

    return {
        health: npc.health,
        defeated: npc.defeated,
    };
}

function canRagdoll(npc) {
    return Boolean(
        !npc.mountable
        && npc.behavior !== "drone"
        && npc.model?.root
        && (
            npc.model?.controller
            || (
                npc.model?.leftArm
                && npc.model?.rightArm
                && npc.model?.leftLeg
                && npc.model?.rightLeg
                && npc.model?.torso
            )
        )
    );
}

function initNpcRagdoll(npc, direction = null) {
    if (!canRagdoll(npc)) {
        return;
    }

    let dx = direction?.x ?? 0;
    let dz = direction?.z ?? 0;
    if (Math.hypot(dx, dz) < 0.001) {
        dx = Math.sin(npc.proxy.rotation.y) * -1;
        dz = Math.cos(npc.proxy.rotation.y) * -1;
    }
    const length = Math.hypot(dx, dz) || 1;
    dx /= length;
    dz /= length;

    const yaw = npc.proxy.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = fz;
    const rz = -fx;
    const forwardComponent = dx * fx + dz * fz;
    const rightComponent = dx * rx + dz * rz;

    let nativeRagdoll = null;
    if (npc.model?.isRigged) {
        nativeRagdoll = createRiggedRagdoll(npc.model);
        if (nativeRagdoll) {
            nativeRagdoll.ragdoll();
            const rootBody = nativeRagdoll.getAggregate(-1)?.body;
            if (rootBody) {
                const impulse = new BABYLON.Vector3(dx * 22, 4.5, dz * 22);
                const point = rootBody.transformNode?.position?.clone?.() ?? BABYLON.Vector3.Zero();
                rootBody.applyImpulse(impulse, point);
            }
        }
    }

    npc.model.root.rotationQuaternion = null;
    npc.model.root.rotation.set(0, 0, 0);
    npc.model.weapon?.setEnabled(false);
    npc.ragdoll = {
        time: 0,
        fall: 0,
        fallVelocity: 0,
        targetX: forwardComponent * 1.38,
        targetZ: -rightComponent * 1.38,
        vx: dx * 3.4 + (Math.random() - 0.5) * 1.4,
        vz: dz * 3.4 + (Math.random() - 0.5) * 1.4,
        yawSpeed: (Math.random() - 0.5) * 1.1,
        limbPhase: Math.random() * Math.PI * 2,
        settled: false,
        respawnTimer: npc.behavior === "tweaker" ? 14 : 0,
        nativeRagdoll,
    };
}

function updateRagdollNpc(npc, collisionWorld, deltaSeconds) {
    const dt = Math.min(deltaSeconds, 0.05);
    const r = npc.ragdoll;
    r.time += dt;

    if (r.nativeRagdoll) {
        if (npc.behavior === "tweaker") {
            r.respawnTimer -= dt;
            if (r.respawnTimer <= 0) {
                resetTweakerNpc(npc);
            }
        }
        return;
    }

    r.fallVelocity += ((1 - r.fall) * 125 - r.fallVelocity * 15) * dt;
    r.fall += r.fallVelocity * dt;
    if (r.fall > 1.12) {
        r.fall = 1.12;
        r.fallVelocity *= -0.34;
    } else if (r.fall < 0) {
        r.fall = 0;
        r.fallVelocity *= -0.3;
    }

    const friction = Math.exp(-3.4 * dt);
    r.vx *= friction;
    r.vz *= friction;
    const previousPosition = npc.proxy.position.clone();
    npc.proxy.position.x = clamp(npc.proxy.position.x + r.vx * dt, -86, 86);
    npc.proxy.position.z = clamp(npc.proxy.position.z + r.vz * dt, -86, 86);
    const resolved = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
    if (resolved.x !== npc.proxy.position.x || resolved.z !== npc.proxy.position.z) {
        r.vx *= -0.25;
        r.vz *= -0.25;
    }
    const fall = clamp(r.fall, 0, 1.12);
    npc.proxy.position.x = resolved.x;
    npc.proxy.position.z = resolved.z;
    npc.proxy.position.y = NPC_HALF_HEIGHT + 0.28 * fall;

    const spinScale = Math.max(0, 1 - r.time * 2.4);
    npc.proxy.rotation.y += r.yawSpeed * dt * spinScale;

    const model = npc.model;
    const settle = Math.exp(-r.time * 2.2);
    const flail = Math.sin(r.time * 13 + r.limbPhase) * settle;
    const flail2 = Math.cos(r.time * 11 + r.limbPhase * 1.7) * settle;

    model.root.rotation.x = r.targetX * fall;
    model.root.rotation.z = r.targetZ * fall;
    model.root.rotation.y = 0;
    model.root.position.y = -NPC_HALF_HEIGHT + Math.sin(Math.min(1, r.time / 0.4) * Math.PI) * 0.2;

    if (model.controller) {
        model.controller.applyRagdoll(fall, r.time, r.limbPhase, settle);
    } else {
        model.torso.rotation.x = -0.08 * fall + flail * 0.1;
        model.torso.rotation.z = flail2 * 0.09;
        model.leftArm.rotation.x = -0.35 * fall + flail * 0.85;
        model.leftArm.rotation.z = -0.78 * fall - flail2 * 0.42;
        model.rightArm.rotation.x = -0.25 * fall - flail * 0.8;
        model.rightArm.rotation.z = 0.86 * fall + flail2 * 0.46;
        model.leftLeg.rotation.x = 0.3 * fall + flail * 0.5;
        model.leftLeg.rotation.z = 0.26 * fall;
        model.rightLeg.rotation.x = -0.24 * fall - flail * 0.45;
        model.rightLeg.rotation.z = -0.24 * fall;
        if (model.headRoot) {
            model.headRoot.rotation.x = 0;
            model.headRoot.rotation.y = 0;
            model.headRoot.rotation.z = 0;
        }
    }

    r.settled = r.time > 3.5;
    if (npc.behavior === "tweaker") {
        r.respawnTimer -= dt;
        if (r.respawnTimer <= 0) {
            resetTweakerNpc(npc);
        }
    }
}

function updateTweakerNpc(npc, playerController, deltaSeconds) {
    const dt = Math.min(deltaSeconds, 0.05);
    const state = npc.tweakerState;
    state.time += dt;
    const model = npc.model;
    const player = playerController?.mesh;

    if (player && playerController.active) {
        const dx = player.position.x - npc.proxy.position.x;
        const dz = player.position.z - npc.proxy.position.z;
        const distance = Math.hypot(dx, dz);
        const targetYaw = distance < 10 ? Math.atan2(dx, dz) : npc.homeRotation;
        let delta = targetYaw - npc.proxy.rotation.y;
        delta = Math.atan2(Math.sin(delta), Math.cos(delta));
        npc.proxy.rotation.y += delta * Math.min(1, dt * 4.5);
    }

    if (state.cheerTime > 0) {
        state.cheerTime = Math.max(0, state.cheerTime - dt);
    }

    if (model.controller) {
        model.controller.updateTweaker(dt, {
            time: state.time,
            seed: state.seed,
            cheerTime: state.cheerTime,
        });
        return;
    }

    // Fallback for non-rigged models.
    model.root.position.y = -NPC_HALF_HEIGHT + Math.abs(Math.sin(state.time * 9 + state.seed)) * 0.03;
    model.torso.rotation.x = 0.07 + Math.sin(state.time * 6 + state.seed) * 0.035;
    model.headRoot.rotation.z = Math.sin(state.time * 22 + state.seed) * 0.11;
}

function applyNpcFlinch(npc, deltaSeconds) {
    if (!npc.flinchTime || npc.flinchTime <= 0 || npc.defeated) {
        return;
    }
    npc.flinchTime = Math.max(0, npc.flinchTime - deltaSeconds);
    const amount = Math.sin((npc.flinchTime / 0.28) * Math.PI);
    if (npc.model?.controller) {
        npc.model.controller.applyFlinch(amount);
        npc.model.controller.flushPose(0);
        return;
    }
    const torso = npc.model?.torso;
    if (torso) {
        torso.rotation.x -= amount * 0.18;
        torso.rotation.z += Math.sin(npc.flinchTime * 55) * amount * 0.12;
    }
}

function resetTweakerNpc(npc) {
    npc.health = npc.maxHealth;
    npc.defeated = false;
    npc.alerted = false;
    npc.flinchTime = 0;
    if (npc.ragdoll?.nativeRagdoll) {
        npc.ragdoll.nativeRagdoll.dispose();
    }
    disposeRiggedRagdoll(npc.model);
    npc.ragdoll = null;
    npc.velocity.copyFromFloats(0, 0, 0);
    npc.proxy.position.copyFrom(npc.homePosition);
    npc.proxy.rotation.y = npc.homeRotation;
    npc.origin.copyFrom(npc.homePosition);
    npc.healthBar.root.setEnabled(false);
    const model = npc.model;
    if (model?.root) {
        model.root.rotation.set(0, 0, 0);
        model.root.position.y = -NPC_HALF_HEIGHT;
    }
    if (model?.torso) {
        model.torso.rotation.set(0, 0, 0);
    }
    for (const limb of [model?.leftArm, model?.rightArm, model?.leftLeg, model?.rightLeg]) {
        limb?.rotation.set(0, 0, 0);
    }
    if (model?.headRoot) {
        model.headRoot.rotation.set(0, 0, 0);
    }
    if (model?.controller) {
        model.controller.reset();
    }
    if (npc.tweakerState) {
        npc.tweakerState.cheerTime = 0;
    }
}

function applyImpulseToNpc(npc, impulse) {
    npc.velocity.x += impulse.x;
    npc.velocity.z += impulse.z;
    npc.pathTime += 1.5;

    if (impulse.lengthSquared() > 0.0001) {
        npc.proxy.rotation.y = Math.atan2(impulse.x, impulse.z);
    }
}

function getForward(mesh) {
    return new BABYLON.Vector3(Math.sin(mesh.rotation.y), 0, Math.cos(mesh.rotation.y));
}

function getRight(mesh) {
    return new BABYLON.Vector3(Math.cos(mesh.rotation.y), 0, -Math.sin(mesh.rotation.y));
}

function faceDirection(mesh, direction) {
    if (direction.lengthSquared() < 0.001) {
        return;
    }

    mesh.rotation.y = Math.atan2(direction.x, direction.z);
}

function updateHealthBar(npc) {
    const healthRatio = npc.health / npc.maxHealth;
    npc.healthBar.root.setEnabled(healthRatio < 1);
    npc.healthBar.fill.scaling.x = Math.max(0.001, healthRatio);
    npc.healthBar.fill.position.x = -0.5 * (1 - healthRatio);
    npc.healthBar.fillMaterial.diffuseColor = healthRatio > 0.45
        ? new BABYLON.Color3(0.2, 0.85, 0.18)
        : new BABYLON.Color3(0.9, 0.18, 0.1);
}

function animateHumanoid(model, walkTime, moveAmount, deltaSeconds = 1 / 60) {
    if (model.controller) {
        model.controller.updateLocomotion(deltaSeconds, moveAmount, Boolean(model.holdRifle), true, Boolean(model.combatFocused));
        updateRiflePropAnimation(model, moveAmount);
        return;
    }

    const stride = Math.sin(walkTime) * moveAmount;
    const counterStride = Math.sin(walkTime + Math.PI) * moveAmount;
    const bob = Math.abs(Math.sin(walkTime)) * 0.035 * moveAmount;

    model.root.position.y = -NPC_HALF_HEIGHT + bob;
    model.torso.rotation.x = -0.06 * moveAmount;
    model.leftArm.rotation.x = counterStride * 0.48;
    model.rightArm.rotation.x = stride * 0.48;
    model.leftLeg.rotation.x = stride * 0.36;
    model.rightLeg.rotation.x = counterStride * 0.36;

    if (model.holdRifle) {
        model.leftArm.rotation.x = -1.05;
        model.leftArm.rotation.z = 0.34;
        model.rightArm.rotation.x = -0.82;
        model.rightArm.rotation.z = -0.36;
        model.torso.rotation.x = -0.04 * moveAmount;
    }
}

function updateRiflePropAnimation(model, moveAmount) {
    if (!model.weapon || !model.weaponBase || !model.controller) {
        return;
    }
    const base = model.weaponBase;
    const t = model.controller.idlePhase ?? 0;
    const idle = Math.max(0, 1 - Math.min(1, moveAmount) * 1.6) * (model.combatFocused ? 0.25 : 1);
    if (idle <= 0.001) {
        model.weapon.position.set(base.position.x, base.position.y, base.position.z);
        model.weapon.rotation.set(base.rotation.x, base.rotation.y, base.rotation.z);
        return;
    }
    const sway = Math.sin(t * 0.55);
    const breathe = Math.sin(t * 1.55);
    const grip = Math.pow(Math.max(0, Math.sin(t * 0.37 + 2.2)), 10);
    model.weapon.position.x = base.position.x + sway * 0.012 * idle;
    model.weapon.position.y = base.position.y + sway * 0.01 * idle + breathe * 0.006 * idle - grip * 0.02 * idle;
    model.weapon.position.z = base.position.z + grip * 0.02 * idle;
    model.weapon.rotation.x = base.rotation.x + Math.sin(t * 0.8) * 0.02 * idle + grip * 0.06 * idle;
    model.weapon.rotation.y = base.rotation.y + sway * 0.03 * idle;
    model.weapon.rotation.z = base.rotation.z + sway * 0.025 * idle;
}

function alertMilitary(sourceNpc, npcs, radius = 40, { attacked = false, playerHostile = false } = {}) {
    for (const npc of npcs) {
        if (!npc || npc.behavior !== "military" || npc.defeated) {
            continue;
        }
        if (BABYLON.Vector3.Distance(sourceNpc.proxy.position, npc.proxy.position) > radius) {
            continue;
        }
        npc.militaryState.calmTimer = 0;
        if (playerHostile) {
            npc.playerHostile = true;
        }
        if (attacked) {
            npc.militaryState.attacked = true;
        }
        if (!npc.alerted) {
            npc.alerted = true;
            npc.behaviorState.noticeTimer = attacked ? 0.55 : 1.35;
            npc.behaviorState.burstRemaining = 0;
            npc.behaviorState.shotTimer = 0;
            npc.behaviorState.burstCooldown = attacked ? 0.25 : 0.8;
        }
    }
}

function updateMilitaryNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange, terrain = null) {
    const dt = Math.min(deltaSeconds, 0.05);
    const bs = npc.behaviorState;
    const ms = npc.militaryState;
    const playerMesh = playerController?.mesh;
    const playerTargetable = Boolean(playerMesh && playerController.active && playerController.controlsEnabled);
    const playerPosition = playerMesh?.position ?? new BABYLON.Vector3(0, 0, 0);
    const playerInBase = Boolean(playerMesh && isMilitaryBaseInterior(playerPosition.x, playerPosition.z));
    const hostileNpcTarget = findHostileNpcTarget(npc, allNpcs);

    if (playerTargetable && playerInBase && !npc.playerHostile) {
        ms.trespassWarned = true;
        npc.playerHostile = true;
        alertMilitary(npc, allNpcs, 90, { attacked: ms.attacked, playerHostile: true });
        if (typeof onPromptChange === "function") {
            onPromptChange("Air Force Base: restricted area — leave now!", { holdMs: 2400 });
        }
    }

    if (!npc.alerted && hostileNpcTarget) {
        ms.calmTimer = 0;
        alertMilitary(npc, allNpcs, 90, { attacked: false, playerHostile: npc.playerHostile });
    }

    if (npc.alerted) {
        if (ms.attacked || playerInBase || hostileNpcTarget) {
            ms.calmTimer = 0;
        } else {
            ms.calmTimer += dt;
        }
        if (!ms.attacked && !hostileNpcTarget && ms.calmTimer > 4.5) {
            calmMilitary(npc, allNpcs);
            return;
        }
        const target = selectNpcCombatTarget(npc, playerController, allNpcs);
        if (!target) {
            npc.model.combatFocused = true;
            animateHumanoid(npc.model, npc.walkTime, 0, dt);
            return;
        }

        npc.model.combatFocused = true;
        const toTarget = target.anchor.clone().subtract(npc.proxy.position);
        toTarget.y = 0;
        const distance = toTarget.length();
        faceDirection(npc.proxy, toTarget);

        const moveDirection = new BABYLON.Vector3();
        if (distance > 13) {
            moveDirection.copyFrom(toTarget).normalize();
        } else if (distance < 5) {
            moveDirection.copyFrom(toTarget).normalize().scale(-1);
        } else {
            const right = new BABYLON.Vector3(toTarget.z, 0, -toTarget.x).normalize();
            moveDirection.copyFrom(right).scale(Math.sin(npc.walkTime * 0.8 + npc.origin.x));
            moveDirection.addInPlace(toTarget.normalize().scale((8.5 - distance) * 0.16));
            if (moveDirection.lengthSquared() > 1) {
                moveDirection.normalize();
            }
        }

        if (moveDirection.lengthSquared() > 0.0001) {
            const moveSpeed = 2.5;
            const previousPosition = npc.proxy.position.clone();
            npc.proxy.position.x = clamp(
                npc.proxy.position.x + moveDirection.x * moveSpeed * dt,
                MILITARY_BASE_BOUNDS.minX + 0.6,
                MILITARY_BASE_BOUNDS.maxX - 0.6,
            );
            npc.proxy.position.z = clamp(
                npc.proxy.position.z + moveDirection.z * moveSpeed * dt,
                MILITARY_BASE_BOUNDS.minZ + 0.6,
                MILITARY_BASE_BOUNDS.maxZ - 0.6,
            );
            const resolved = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
            npc.proxy.position.x = resolved.x;
            npc.proxy.position.z = resolved.z;
            npc.proxy.position.y = NPC_HALF_HEIGHT;
            npc.walkTime += dt * WALK_CYCLE_SPEED * 0.45;
        }

        animateHumanoid(npc.model, npc.walkTime, moveDirection.lengthSquared() > 0.0001 ? 0.55 : 0.08, dt);
        npc.origin.copyFrom(npc.proxy.position);

        bs.burstCooldown = Math.max(0, bs.burstCooldown - dt);
        if (bs.noticeTimer > 0) {
            bs.noticeTimer -= dt;
        }

        if (bs.burstCooldown <= 0 && bs.burstRemaining <= 0 && bs.noticeTimer <= 0 && distance < 38) {
            bs.burstRemaining = 3 + (Math.random() < 0.4 ? 1 : 0);
            bs.shotTimer = 0;
        }

        if (bs.burstRemaining > 0) {
            bs.shotTimer -= dt;
            if (bs.shotTimer <= 0 && distance < 40) {
                fireMilitaryShot(npc, target, playerController, audioSystem, onPromptChange, allNpcs, terrain, collisionWorld);
                bs.burstRemaining -= 1;
                bs.shotTimer = 0.1;
                if (bs.burstRemaining <= 0) {
                    bs.burstCooldown = 1.05 + Math.random() * 0.75;
                }
            }
        }
        return;
    }

    npc.model.combatFocused = false;
    const patrol = npc.patrol;
    if (!patrol || patrol.length === 0) {
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    if (npc.patrolWait > 0) {
        npc.patrolWait = Math.max(0, npc.patrolWait - dt);
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    const waypoint = patrol[npc.patrolIndex % patrol.length];
    const dx = waypoint.x - npc.proxy.position.x;
    const dz = waypoint.z - npc.proxy.position.z;
    const waypointDistance = Math.hypot(dx, dz);

    if (waypointDistance < 0.38) {
        npc.patrolIndex = (npc.patrolIndex + 1) % patrol.length;
        npc.patrolWait = 0.9 + Math.random() * 1.8;
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    const inv = 1 / waypointDistance;
    const ux = dx * inv;
    const uz = dz * inv;
    const speed = npc.patrolSpeed;
    const previousPosition = npc.proxy.position.clone();
    npc.proxy.position.x = clamp(npc.proxy.position.x + ux * speed * dt, MILITARY_BASE_BOUNDS.minX + 0.6, MILITARY_BASE_BOUNDS.maxX - 0.6);
    npc.proxy.position.z = clamp(npc.proxy.position.z + uz * speed * dt, MILITARY_BASE_BOUNDS.minZ + 0.6, MILITARY_BASE_BOUNDS.maxZ - 0.6);
    const resolved = collisionWorld.resolveCircleMovement(npc.proxy.position, previousPosition, npc.collisionRadius);
    const moved = Math.hypot(resolved.x - previousPosition.x, resolved.z - previousPosition.z);
    npc.proxy.position.x = resolved.x;
    npc.proxy.position.z = resolved.z;
    npc.proxy.position.y = NPC_HALF_HEIGHT;
    if (moved < speed * dt * 0.3) {
        npc.patrolIndex = (npc.patrolIndex + 1) % patrol.length;
        npc.patrolWait = 0.5 + Math.random() * 0.6;
        animateHumanoid(npc.model, npc.walkTime, 0, dt);
        return;
    }

    const targetYaw = Math.atan2(ux, uz);
    let yawDelta = targetYaw - npc.proxy.rotation.y;
    yawDelta = Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta));
    npc.proxy.rotation.y += yawDelta * Math.min(1, dt * 4.5);
    npc.walkTime += dt * WALK_CYCLE_SPEED;
    animateHumanoid(npc.model, npc.walkTime, 0.55, dt);
    npc.origin.copyFrom(npc.proxy.position);
}

function calmMilitary(sourceNpc, npcs) {
    for (const npc of npcs) {
        if (!npc || npc.behavior !== "military" || npc.defeated) {
            continue;
        }
        npc.alerted = false;
        npc.playerHostile = false;
        npc.militaryState.attacked = false;
        npc.militaryState.calmTimer = 0;
        npc.militaryState.trespassWarned = false;
        npc.velocity.copyFromFloats(0, 0, 0);
        npc.model.combatFocused = false;
        npc.behaviorState.noticeTimer = 0;
        npc.behaviorState.burstRemaining = 0;
        npc.behaviorState.shotTimer = 0;
        npc.behaviorState.burstCooldown = 0;
        npc.patrolWait = 0.4 + Math.random() * 0.8;
    }
}

function fireMilitaryShot(npc, target, playerController, audioSystem, onPromptChange, allNpcs = [], terrain = null, collisionWorld = null) {
    fireNpcShot({
        npc,
        target,
        playerController,
        audioSystem,
        onPromptChange,
        allNpcs,
        terrain,
        collisionWorld,
        damage: 4,
        maxRange: 38,
        spreadX: 0.06,
        spreadY: 0.04,
        crouchThreshold: 0.38,
        standThreshold: 0.6,
        tracerName: "militaryTracer",
        hitColor: [1, 0.35, 0.2],
        missColor: [1, 0.86, 0.46],
        resetPrompt: "You got wasted — Air Force Base guards returned to patrol",
    });
}

function resetMilitarySoldiers(npcs) {
    for (const npc of npcs) {
        if (!npc || npc.behavior !== "military") {
            continue;
        }
        npc.proxy.position.copyFrom(npc.homePosition);
        npc.proxy.rotation.y = npc.homeRotation;
        npc.origin.copyFrom(npc.homePosition);
        npc.velocity.copyFromFloats(0, 0, 0);
        npc.health = npc.maxHealth;
        npc.defeated = false;
        npc.alerted = false;
        npc.playerHostile = false;
        npc.warCalmTimer = 0;
        npc.flinchTime = 0;
        npc.walkTime = Math.random() * Math.PI * 2;
        if (npc.ragdoll?.nativeRagdoll) {
            npc.ragdoll.nativeRagdoll.dispose();
        }
        disposeRiggedRagdoll(npc.model);
        npc.ragdoll = null;
        npc.model.controller?.reset();
        npc.model.combatFocused = false;
        if (npc.model.weapon) {
            npc.model.weapon.setEnabled(true);
            if (npc.model.weaponBase) {
                npc.model.weapon.position.set(
                    npc.model.weaponBase.position.x,
                    npc.model.weaponBase.position.y,
                    npc.model.weaponBase.position.z,
                );
                npc.model.weapon.rotation.set(
                    npc.model.weaponBase.rotation.x,
                    npc.model.weaponBase.rotation.y,
                    npc.model.weaponBase.rotation.z,
                );
            }
        }
        npc.behaviorState.noticeTimer = 0;
        npc.behaviorState.burstRemaining = 0;
        npc.behaviorState.shotTimer = 0;
        npc.behaviorState.burstCooldown = 0;
        npc.militaryState.attacked = false;
        npc.militaryState.calmTimer = 0;
        npc.militaryState.trespassWarned = false;
        npc.patrolIndex = npc.patrol?.length ? 1 % npc.patrol.length : 0;
        npc.patrolWait = 0.6 + Math.random() * 1.2;
        npc.healthBar.root.setEnabled(false);
        if (npc.model?.root) {
            npc.model.root.rotation.set(0, 0, 0);
            npc.model.root.position.y = -NPC_HALF_HEIGHT;
        }
    }
}

function animateChargingWindup(npc) {
    if (npc.model.controller) {
        npc.model.controller.applyWindup();
        return;
    }
    const wiggle = Math.sin(npc.walkTime * 1.8) * 0.16;
    npc.model.root.position.y = -NPC_HALF_HEIGHT + Math.abs(Math.sin(npc.walkTime)) * 0.08;
    npc.model.torso.rotation.x = BABYLON.Tools.ToRadians(-9);
    npc.model.leftArm.rotation.x = BABYLON.Tools.ToRadians(-112) + wiggle;
    npc.model.rightArm.rotation.x = BABYLON.Tools.ToRadians(-112) - wiggle;
    npc.model.leftLeg.rotation.x = BABYLON.Tools.ToRadians(-8);
    npc.model.rightLeg.rotation.x = BABYLON.Tools.ToRadians(8);
}

function animateChargingRecover(npc) {
    if (npc.model.controller) {
        npc.model.controller.applyChargeRecover();
        return;
    }
    const sag = Math.sin(npc.walkTime) * 0.05;
    npc.model.root.position.y = -NPC_HALF_HEIGHT + sag;
    npc.model.torso.rotation.x = BABYLON.Tools.ToRadians(14);
    npc.model.leftArm.rotation.x = BABYLON.Tools.ToRadians(24);
    npc.model.rightArm.rotation.x = BABYLON.Tools.ToRadians(24);
    npc.model.leftLeg.rotation.x = BABYLON.Tools.ToRadians(-12);
    npc.model.rightLeg.rotation.x = BABYLON.Tools.ToRadians(12);
}

function approach(value, target, amount) {
    if (value < target) {
        return Math.min(value + amount, target);
    }

    return Math.max(value - amount, target);
}

function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
}

function addBodyBox(scene, parent, name, size, position, material) {
    const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
    mesh.parent = parent;
    mesh.position.set(position[0], position[1], position[2]);
    mesh.material = material;
    return mesh;
}

function makeMaterial(scene, name, r, g, b) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(0.025, 0.025, 0.025);
    return material;
}
