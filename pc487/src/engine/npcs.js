import { getGamepadMoveInput } from "./gamepad.js";
import { createAk47Mesh, MAFIA_GUARDS } from "./mafia.js";
import { mergeLocalChildrenByMaterial } from "./merge.js";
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
    const skin = makeMaterial(scene, `${spec.name}Skin`, 0.76, 0.56, 0.4);
    const shirt = makeMaterial(scene, `${spec.name}Shirt`, spec.shirt[0], spec.shirt[1], spec.shirt[2]);
    const pants = makeMaterial(scene, `${spec.name}Pants`, 0.1, 0.12, 0.15);
    const shoes = makeMaterial(scene, `${spec.name}Shoes`, 0.035, 0.035, 0.04);
    const hair = makeMaterial(scene, `${spec.name}Hair`, 0.07, 0.045, 0.025);

    const root = new BABYLON.TransformNode(`${spec.name}Humanoid`, scene);
    root.parent = parent;
    root.position.y = -NPC_HALF_HEIGHT;

    const torso = addBodyBox(scene, root, `${spec.name}Torso`, { width: 0.82, height: 0.85, depth: 0.42 }, [0, 1.1, 0], shirt);
    addBodyBox(scene, root, `${spec.name}Neck`, { width: 0.28, height: 0.16, depth: 0.24 }, [0, 1.6, 0], skin);
    addBodyBox(scene, root, `${spec.name}Head`, { width: 0.56, height: 0.56, depth: 0.5 }, [0, 1.95, 0], skin);
    addBodyBox(scene, root, `${spec.name}Hair`, { width: 0.6, height: 0.16, depth: 0.54 }, [0, 2.27, -0.02], hair);

    const leftArm = createArm(scene, root, `${spec.name}LeftArm`, [-0.62, 1.16, 0], shirt, skin);
    const rightArm = createArm(scene, root, `${spec.name}RightArm`, [0.62, 1.16, 0], shirt, skin);
    const leftLeg = createLeg(scene, root, `${spec.name}LeftLeg`, [-0.22, 0.38, 0], pants, shoes);
    const rightLeg = createLeg(scene, root, `${spec.name}RightLeg`, [0.22, 0.38, 0], pants, shoes);

    return {
        root,
        torso,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
    };
}

function createMudZombieHumanoid(scene, parent, spec) {
    const model = createBlockHumanoid(scene, parent, spec);
    const eyeMaterial = makeMaterial(scene, `${spec.name}Eyes`, 0.95, 0.88, 0.22);
    const mudMaterial = makeMaterial(scene, `${spec.name}Mud`, 0.22, 0.11, 0.05);

    addBodyBox(scene, model.root, `${spec.name}LeftEye`, { width: 0.1, height: 0.08, depth: 0.04 }, [-0.14, 2, 0.27], eyeMaterial);
    addBodyBox(scene, model.root, `${spec.name}RightEye`, { width: 0.1, height: 0.08, depth: 0.04 }, [0.14, 2, 0.27], eyeMaterial);
    addBodyBox(scene, model.root, `${spec.name}MudMouth`, { width: 0.28, height: 0.06, depth: 0.04 }, [0, 1.8, 0.27], mudMaterial);
    model.root.scaling.set(1.04, 0.96, 1.04);
    model.leftArm.rotation.z = BABYLON.Tools.ToRadians(-8);
    model.rightArm.rotation.z = BABYLON.Tools.ToRadians(8);
    return model;
}

function createMafiaHumanoid(scene, parent, spec) {
    const model = createBlockHumanoid(scene, parent, spec);
    const gold = makeMaterial(scene, `${spec.name}Gold`, 0.78, 0.61, 0.24);
    const black = makeMaterial(scene, `${spec.name}Black`, 0.025, 0.025, 0.03);
    const red = makeMaterial(scene, `${spec.name}Bandana`, 0.55, 0.06, 0.05);
    const root = model.root;

    addBodyBox(scene, root, `${spec.name}GoldChain`, { width: 0.42, height: 0.055, depth: 0.05 }, [0, 1.49, 0.23], gold);
    addBodyBox(scene, root, `${spec.name}GoldPendant`, { width: 0.12, height: 0.14, depth: 0.05 }, [0, 1.34, 0.24], gold);
    addBodyBox(scene, root, `${spec.name}Sunglasses`, { width: 0.44, height: 0.11, depth: 0.05 }, [0, 1.99, 0.27], black);
    addBodyBox(scene, root, `${spec.name}VestTrim`, { width: 0.86, height: 0.1, depth: 0.44 }, [0, 1.18, 0], black);

    if (spec.boss) {
        const brim = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}SombreroBrim`, { diameter: 1.18, height: 0.07, tessellation: 20 }, scene);
        brim.parent = root;
        brim.position.set(0, 2.33, 0);
        brim.scaling.z = 0.9;
        brim.material = black;
        const crown = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}SombreroCrown`, { diameterTop: 0.34, diameterBottom: 0.46, height: 0.3, tessellation: 16 }, scene);
        crown.parent = root;
        crown.position.set(0, 2.5, 0);
        crown.material = black;
        const band = BABYLON.MeshBuilder.CreateCylinder(`${spec.name}SombreroBand`, { diameter: 0.47, height: 0.065, tessellation: 16 }, scene);
        band.parent = root;
        band.position.set(0, 2.39, 0);
        band.material = gold;
    } else {
        addBodyBox(scene, root, `${spec.name}Bandana`, { width: 0.61, height: 0.14, depth: 0.57 }, [0, 2.27, 0], red);
        const tail = addBodyBox(scene, root, `${spec.name}BandanaTail`, { width: 0.16, height: 0.32, depth: 0.07 }, [0.16, 2.13, -0.3], red);
        tail.rotation.x = BABYLON.Tools.ToRadians(18);
        addBodyBox(scene, root, `${spec.name}Cap`, { width: 0.58, height: 0.16, depth: 0.56 }, [0, 2.36, 0], black);
    }

    const rifle = createAk47Mesh(scene, `${spec.name}Ak47`);
    rifle.parent = root;
    rifle.position.set(0.12, 1.22, 0.46);
    rifle.rotation.y = BABYLON.Tools.ToRadians(-16);
    rifle.rotation.z = BABYLON.Tools.ToRadians(-6);
    rifle.scaling.setAll(0.46);

    model.holdRifle = true;
    model.weapon = rifle;
    return model;
}

function createTweakerHumanoid(scene, parent, spec) {
    const guy = spec.tweakerSpec ?? {};
    const name = spec.name;
    const skin = makeMaterial(scene, `${name}Skin`, 0.74, 0.58, 0.45);
    const jacket = makeMaterial(scene, `${name}Jacket`, guy.jacket?.[0] ?? 0.2, guy.jacket?.[1] ?? 0.22, guy.jacket?.[2] ?? 0.28);
    const jacketDark = makeMaterial(scene, `${name}JacketDark`, (guy.jacket?.[0] ?? 0.2) * 0.62, (guy.jacket?.[1] ?? 0.22) * 0.62, (guy.jacket?.[2] ?? 0.28) * 0.62);
    const pants = makeMaterial(scene, `${name}Pants`, guy.pants?.[0] ?? 0.14, guy.pants?.[1] ?? 0.13, guy.pants?.[2] ?? 0.12);
    const shirt = makeMaterial(scene, `${name}Shirt`, 0.82, 0.8, 0.73);
    const tie = makeMaterial(scene, `${name}Tie`, guy.tie?.[0] ?? 0.4, guy.tie?.[1] ?? 0.1, guy.tie?.[2] ?? 0.1);
    const hair = makeMaterial(scene, `${name}Hair`, guy.hair?.[0] ?? 0.08, guy.hair?.[1] ?? 0.05, guy.hair?.[2] ?? 0.03);
    const shoe = makeMaterial(scene, `${name}Shoe`, 0.035, 0.03, 0.03);
    const black = makeMaterial(scene, `${name}Black`, 0.025, 0.025, 0.03);
    const eyeWhite = makeMaterial(scene, `${name}EyeWhite`, 0.86, 0.84, 0.78);
    const eyeBag = makeMaterial(scene, `${name}EyeBag`, 0.32, 0.22, 0.2);
    const gold = makeMaterial(scene, `${name}Gold`, 0.72, 0.56, 0.2);

    const root = new BABYLON.TransformNode(`${name}Humanoid`, scene);
    root.parent = parent;
    root.position.y = -NPC_HALF_HEIGHT;

    const torso = new BABYLON.TransformNode(`${name}TorsoRoot`, scene);
    torso.parent = root;
    torso.position.set(0, 0.95, 0);

    addBodyBox(scene, torso, `${name}JacketTorso`, { width: 0.82, height: 0.82, depth: 0.42 }, [0, 0.15, 0], jacket);
    addBodyBox(scene, torso, `${name}JacketSkirt`, { width: 0.86, height: 0.34, depth: 0.45 }, [0, -0.29, 0.01], jacketDark);
    addBodyBox(scene, torso, `${name}ShirtFront`, { width: 0.34, height: 0.46, depth: 0.045 }, [0, 0.25, 0.222], shirt);
    addBodyBox(scene, torso, `${name}CollarL`, { width: 0.14, height: 0.13, depth: 0.06 }, [-0.12, 0.42, 0.21], shirt);
    addBodyBox(scene, torso, `${name}CollarR`, { width: 0.14, height: 0.13, depth: 0.06 }, [0.12, 0.42, 0.21], shirt);
    const tieMesh = addBodyBox(scene, torso, `${name}Tie`, { width: 0.085, height: 0.44, depth: 0.045 }, [0, 0.17, 0.248], tie);
    tieMesh.rotation.z = guy.tieTilt ?? 0.15;
    addBodyBox(scene, torso, `${name}TieKnot`, { width: 0.13, height: 0.1, depth: 0.06 }, [0, 0.4, 0.242], tie);
    const lapelL = addBodyBox(scene, torso, `${name}LapelL`, { width: 0.12, height: 0.44, depth: 0.04 }, [-0.17, 0.24, 0.235], jacketDark);
    lapelL.rotation.z = -0.2;
    const lapelR = addBodyBox(scene, torso, `${name}LapelR`, { width: 0.12, height: 0.44, depth: 0.04 }, [0.17, 0.24, 0.235], jacketDark);
    lapelR.rotation.z = 0.2;
    addBodyBox(scene, torso, `${name}PocketSquare`, { width: 0.12, height: 0.055, depth: 0.03 }, [0.24, 0.33, 0.224], tie);
    addBodyBox(scene, torso, `${name}GoldChain`, { width: 0.3, height: 0.035, depth: 0.045 }, [0, 0.4, 0.245], gold);

    const leftArm = createArm(scene, torso, `${name}LeftArm`, [-0.62, 0.21, 0], jacket, skin);
    const rightArm = createArm(scene, torso, `${name}RightArm`, [0.62, 0.21, 0], jacket, skin);
    addBodyBox(scene, rightArm, `${name}GoldWatch`, { width: 0.29, height: 0.08, depth: 0.31 }, [0, -0.52, 0], gold);
    const leftLeg = createLeg(scene, root, `${name}LeftLeg`, [-0.22, 0.38, 0], pants, shoe);
    const rightLeg = createLeg(scene, root, `${name}RightLeg`, [0.22, 0.38, 0], pants, shoe);

    const headRoot = new BABYLON.TransformNode(`${name}HeadRoot`, scene);
    headRoot.parent = torso;
    headRoot.position.set(0, 0.61, 0);
    addBodyBox(scene, headRoot, `${name}Neck`, { width: 0.26, height: 0.18, depth: 0.24 }, [0, 0.02, 0], skin);
    addBodyBox(scene, headRoot, `${name}Head`, { width: 0.55, height: 0.57, depth: 0.5 }, [0, 0.39, 0], skin);
    addBodyBox(scene, headRoot, `${name}Jaw`, { width: 0.44, height: 0.22, depth: 0.46 }, [0, 0.26, 0.03], skin);
    addBodyBox(scene, headRoot, `${name}Hair`, { width: 0.59, height: 0.17, depth: 0.54 }, [0, 0.7, -0.02], hair);
    addBodyBox(scene, headRoot, `${name}HairMessyA`, { width: 0.18, height: 0.1, depth: 0.1 }, [-0.18, 0.79, 0.08], hair);
    addBodyBox(scene, headRoot, `${name}HairMessyB`, { width: 0.11, height: 0.15, depth: 0.09 }, [0.12, 0.77, -0.08], hair);
    addBodyBox(scene, headRoot, `${name}SideburnL`, { width: 0.06, height: 0.16, depth: 0.12 }, [-0.285, 0.57, 0.02], hair);
    addBodyBox(scene, headRoot, `${name}SideburnR`, { width: 0.06, height: 0.16, depth: 0.12 }, [0.285, 0.57, 0.02], hair);
    addBodyBox(scene, headRoot, `${name}EyeWhiteL`, { width: 0.11, height: 0.075, depth: 0.035 }, [-0.13, 0.42, 0.255], eyeWhite);
    addBodyBox(scene, headRoot, `${name}EyeWhiteR`, { width: 0.11, height: 0.075, depth: 0.035 }, [0.13, 0.42, 0.255], eyeWhite);
    addBodyBox(scene, headRoot, `${name}PupilL`, { width: 0.045, height: 0.055, depth: 0.025 }, [-0.13, 0.415, 0.277], black);
    addBodyBox(scene, headRoot, `${name}PupilR`, { width: 0.045, height: 0.055, depth: 0.025 }, [0.13, 0.415, 0.277], black);
    addBodyBox(scene, headRoot, `${name}EyeBagL`, { width: 0.15, height: 0.07, depth: 0.03 }, [-0.13, 0.345, 0.256], eyeBag);
    addBodyBox(scene, headRoot, `${name}EyeBagR`, { width: 0.15, height: 0.07, depth: 0.03 }, [0.13, 0.345, 0.256], eyeBag);
    const browL = addBodyBox(scene, headRoot, `${name}BrowL`, { width: 0.13, height: 0.035, depth: 0.03 }, [-0.13, 0.485, 0.258], hair);
    browL.rotation.z = -0.12;
    const browR = addBodyBox(scene, headRoot, `${name}BrowR`, { width: 0.13, height: 0.035, depth: 0.03 }, [0.13, 0.485, 0.258], hair);
    browR.rotation.z = 0.12;
    addBodyBox(scene, headRoot, `${name}Nose`, { width: 0.085, height: 0.15, depth: 0.1 }, [0, 0.35, 0.27], skin);
    addBodyBox(scene, headRoot, `${name}Mouth`, { width: 0.2, height: 0.04, depth: 0.035 }, [0, 0.22, 0.257], black);

    return {
        root,
        torso,
        headRoot,
        leftArm,
        rightArm,
        leftLeg,
        rightLeg,
        holdRifle: false,
        isTweaker: true,
    };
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
        animateHumanoid(npc.model, npc.walkTime, 0.15);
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
        updateMafiaNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange);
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
    animateHumanoid(npc.model, npc.walkTime, Math.min(speed * 12, 1));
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
        animateHumanoid(npc.model, npc.walkTime, 1.35);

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
        if (!npc.alerted) {
            npc.alerted = true;
            npc.behaviorState.noticeTimer = 0.65;
            npc.behaviorState.burstRemaining = 0;
            npc.behaviorState.shotTimer = 0;
            npc.behaviorState.burstCooldown = 0;
        }
    }
}

function updateMafiaNpc(npc, collisionWorld, playerController, deltaSeconds, allNpcs, audioSystem, onPromptChange) {
    const dt = Math.min(deltaSeconds, 0.05);
    const bs = npc.behaviorState;
    const playerMesh = playerController?.mesh;

    if (!playerMesh) {
        return;
    }

    const toPlayer = playerMesh.position.clone().subtract(npc.proxy.position);
    toPlayer.y = 0;
    const distance = toPlayer.length();
    const playerTargetable = Boolean(playerController.active && playerController.controlsEnabled);

    if (!npc.alerted) {
        npc.walkTime += dt * 1.1;
        animateHumanoid(npc.model, npc.walkTime, 0);
        return;
    }

    if (!playerTargetable) {
        animateHumanoid(npc.model, npc.walkTime, 0);
        return;
    }

    faceDirection(npc.proxy, toPlayer);

    const moveDirection = new BABYLON.Vector3();
    if (distance > 11) {
        moveDirection.copyFrom(toPlayer).normalize();
    } else if (distance < 4.5) {
        moveDirection.copyFrom(toPlayer).normalize().scale(-1);
    } else {
        const right = new BABYLON.Vector3(toPlayer.z, 0, -toPlayer.x).normalize();
        moveDirection.copyFrom(right).scale(Math.sin(npc.walkTime * 0.9 + npc.origin.x));
        moveDirection.addInPlace(toPlayer.normalize().scale((7.5 - distance) * 0.16));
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

    animateHumanoid(npc.model, npc.walkTime, moveDirection.lengthSquared() > 0.0001 ? 0.5 : 0.1);

    bs.burstCooldown = Math.max(0, bs.burstCooldown - dt);
    if (bs.noticeTimer > 0) {
        bs.noticeTimer -= dt;
    }

    if (bs.burstCooldown <= 0 && bs.burstRemaining <= 0 && bs.noticeTimer <= 0 && distance < 28) {
        bs.burstRemaining = 3;
        bs.shotTimer = 0;
    }

    if (bs.burstRemaining > 0) {
        bs.shotTimer -= dt;
        if (bs.shotTimer <= 0 && distance < 30) {
            fireMafiaShot(npc, playerMesh, playerController, audioSystem, onPromptChange, allNpcs);
            bs.burstRemaining -= 1;
            bs.shotTimer = 0.12;
            if (bs.burstRemaining <= 0) {
                bs.burstCooldown = 0.95 + Math.random() * 0.7;
            }
        }
    }
}

function fireMafiaShot(npc, playerMesh, playerController, audioSystem, onPromptChange, allNpcs = []) {
    const scene = npc.proxy.getScene();
    const start = getMafiaMuzzlePosition(npc);
    const crouching = Boolean(playerController.crouching);
    const target = playerMesh.position.add(new BABYLON.Vector3(0, crouching ? 0.82 : 1.15, 0));
    const direction = target.subtract(start);
    direction.y += 0.05;
    if (direction.lengthSquared() < 0.001) {
        return;
    }
    direction.normalize();
    direction.x += (Math.random() - 0.5) * 0.075;
    direction.y += (Math.random() - 0.5) * 0.05;
    direction.z += (Math.random() - 0.5) * 0.075;
    direction.normalize();

    const maxRange = 34;
    const toTarget = target.subtract(start);
    const along = BABYLON.Vector3.Dot(toTarget, direction);
    const closest = start.add(direction.scale(Math.max(0, along)));
    const missDistance = BABYLON.Vector3.Distance(target, closest);
    const hit = along > 0 && along < maxRange && missDistance < (crouching ? 0.44 : 0.68);
    const end = hit ? target : start.add(direction.scale(maxRange));

    if (hit) {
        const result = playerController.applyDamage(5, npc.proxy.position);
        if (result.died) {
            resetMafiaGuards(allNpcs);
            if (typeof onPromptChange === "function") {
                onPromptChange("You got wasted — mafia reset to their spots", { holdMs: 2800 });
            }
        }
    }

    audioSystem?.playMafiaGunshot?.();
    createMafiaTracer(scene, start, end, hit);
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
        npc.flinchTime = 0;
        npc.ragdoll = null;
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

function getMafiaMuzzlePosition(npc) {
    const forward = getForward(npc.proxy);
    const right = getRight(npc.proxy);
    return npc.proxy.position.add(new BABYLON.Vector3(0, 1.34, 0))
        .add(forward.scale(0.95))
        .add(right.scale(0.18));
}

function createMafiaTracer(scene, start, end, hit) {
    const tracer = BABYLON.MeshBuilder.CreateTube(
        "mafiaAkTracer",
        { path: [start, end], radius: hit ? 0.04 : 0.025, tessellation: 5 },
        scene,
    );
    const material = new BABYLON.StandardMaterial("mafiaAkTracerMaterial", scene);
    material.emissiveColor = hit
        ? new BABYLON.Color3(1, 0.42, 0.16)
        : new BABYLON.Color3(1, 0.78, 0.3);
    material.diffuseColor = material.emissiveColor;
    tracer.material = material;
    window.setTimeout(() => {
        tracer.dispose();
        material.dispose();
    }, 75);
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
    } else if (npc.behavior === "mafia") {
        alertMafia(npc, npcs, 26);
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
        && npc.model?.leftArm
        && npc.model?.rightArm
        && npc.model?.leftLeg
        && npc.model?.rightLeg
        && npc.model?.torso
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

    npc.model.root.rotationQuaternion = null;
    npc.model.root.rotation.set(0, 0, 0);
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
    };
}

function updateRagdollNpc(npc, collisionWorld, deltaSeconds) {
    const dt = Math.min(deltaSeconds, 0.05);
    const r = npc.ragdoll;
    r.time += dt;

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
    const t = state.time;
    const seed = state.seed;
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
        model.root.position.y = -NPC_HALF_HEIGHT + Math.abs(Math.sin(t * 13)) * 0.2;
        model.torso.rotation.x = -0.08 + Math.sin(t * 15) * 0.08;
        model.torso.rotation.z = Math.sin(t * 14 + seed) * 0.12;
        model.leftArm.rotation.x = -2.05 + Math.sin(t * 18) * 0.35;
        model.leftArm.rotation.z = -0.45 + Math.sin(t * 12) * 0.2;
        model.rightArm.rotation.x = -2.05 - Math.sin(t * 17) * 0.35;
        model.rightArm.rotation.z = 0.45 - Math.sin(t * 12) * 0.2;
        model.leftLeg.rotation.x = Math.sin(t * 13) * 0.25;
        model.rightLeg.rotation.x = -Math.sin(t * 13) * 0.25;
        if (model.headRoot) {
            model.headRoot.rotation.x = -0.08;
            model.headRoot.rotation.y = Math.sin(t * 19) * 0.18;
            model.headRoot.rotation.z = Math.sin(t * 22) * 0.1;
        }
        return;
    }

    const jitter = Math.sin(t * 17 + seed) * 0.02 + Math.sin(t * 29 + seed * 1.7) * 0.01;
    model.root.position.y = -NPC_HALF_HEIGHT + Math.abs(Math.sin(t * 9 + seed)) * 0.03;
    model.torso.rotation.x = 0.07 + jitter + Math.sin(t * 6 + seed) * 0.035;
    model.torso.rotation.z = Math.sin(t * 23 + seed) * 0.03;
    model.leftArm.rotation.x = -0.48 + Math.sin(t * 9 + seed) * 0.28;
    model.leftArm.rotation.z = -0.28 + Math.sin(t * 17 + seed) * 0.14;
    model.rightArm.rotation.x = -0.6 + Math.sin(t * 11 + seed * 1.3) * 0.33;
    model.rightArm.rotation.z = 0.24 + Math.cos(t * 19 + seed) * 0.15;
    model.leftLeg.rotation.x = Math.sin(t * 14 + seed) * 0.06;
    model.rightLeg.rotation.x = Math.max(0, Math.sin(t * 6.5 + seed)) * 0.2 + Math.sin(t * 16 + seed) * 0.04;
    if (model.headRoot) {
        model.headRoot.rotation.x = 0.04 + Math.sin(t * 13 + seed) * 0.07;
        model.headRoot.rotation.y = Math.sin(t * 4.2 + seed) * 0.3 + Math.sin(t * 21 + seed) * 0.04;
        model.headRoot.rotation.z = Math.sin(t * 22 + seed) * 0.11 + Math.sin(t * 35 + seed) * 0.04;
    }
}

function applyNpcFlinch(npc, deltaSeconds) {
    if (!npc.flinchTime || npc.flinchTime <= 0 || npc.defeated) {
        return;
    }
    npc.flinchTime = Math.max(0, npc.flinchTime - deltaSeconds);
    const amount = Math.sin((npc.flinchTime / 0.28) * Math.PI);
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

function animateHumanoid(model, walkTime, moveAmount) {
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

function animateChargingWindup(npc) {
    const wiggle = Math.sin(npc.walkTime * 1.8) * 0.16;
    npc.model.root.position.y = -NPC_HALF_HEIGHT + Math.abs(Math.sin(npc.walkTime)) * 0.08;
    npc.model.torso.rotation.x = BABYLON.Tools.ToRadians(-9);
    npc.model.leftArm.rotation.x = BABYLON.Tools.ToRadians(-112) + wiggle;
    npc.model.rightArm.rotation.x = BABYLON.Tools.ToRadians(-112) - wiggle;
    npc.model.leftLeg.rotation.x = BABYLON.Tools.ToRadians(-8);
    npc.model.rightLeg.rotation.x = BABYLON.Tools.ToRadians(8);
}

function animateChargingRecover(npc) {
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
