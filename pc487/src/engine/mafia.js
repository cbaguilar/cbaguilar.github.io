import { mergeLocalChildrenByMaterial } from "./merge.js";

export const MAFIA_CAMP = {
    minX: 65,
    maxX: 88,
    minZ: 28,
    maxZ: 47,
};

export function isMafiaCampArea(x, z) {
    return x > MAFIA_CAMP.minX && x < MAFIA_CAMP.maxX && z > MAFIA_CAMP.minZ && z < MAFIA_CAMP.maxZ;
}

export const MAFIA_TRUCKS = [
    { x: 72, z: 40, rotationY: Math.PI - 0.2, paintColor: [0.035, 0.04, 0.05] },
    { x: 81, z: 40, rotationY: Math.PI - 0.2, paintColor: [0.09, 0.1, 0.115] },
];

export const MAFIA_AK_POSITION = { x: 79.8, y: 0.95, z: 33.5 };

export const MAFIA_GUARDS = [
    { name: "npcMafiaBoss", position: [76.5, 1, 34.6], rotation: 180, health: 160, boss: true, wanderRadius: 0.7 },
    { name: "npcMafiaGuardA", position: [68.9, 1, 36.0], rotation: 192, health: 110, wanderRadius: 1.0 },
    { name: "npcMafiaGuardB", position: [84.2, 1, 36.0], rotation: 168, health: 110, wanderRadius: 1.0 },
    { name: "npcMafiaGuardC", position: [76.5, 1, 39.0], rotation: 184, health: 110, wanderRadius: 1.1 },
    { name: "npcMafiaGuardD", position: [73.6, 1, 32.6], rotation: 176, health: 110, wanderRadius: 1.0 },
];

export function createAk47Mesh(scene, namePrefix = "ak47") {
    const root = new BABYLON.TransformNode(namePrefix, scene);
    const wood = makeMaterial(scene, `${namePrefix}Wood`, 0.36, 0.2, 0.085);
    const woodDark = makeMaterial(scene, `${namePrefix}Grip`, 0.22, 0.12, 0.055);
    const metal = makeMaterial(scene, `${namePrefix}Metal`, 0.07, 0.075, 0.075);
    const steel = makeMaterial(scene, `${namePrefix}Steel`, 0.26, 0.27, 0.28);

    const addPart = (name, size, position, material, rotation = null) => {
        const part = BABYLON.MeshBuilder.CreateBox(`${namePrefix}${name}`, size, scene);
        part.parent = root;
        part.position.set(position[0], position[1], position[2]);
        part.material = material;
        if (rotation) {
            part.rotation.set(rotation[0], rotation[1], rotation[2]);
        }
        return part;
    };

    addPart("Receiver", { width: 0.13, height: 0.22, depth: 0.8 }, [0, 0.08, 0.2], metal);
    addPart("ReceiverDustCover", { width: 0.15, height: 0.1, depth: 0.42 }, [0, 0.21, 0.18], steel);
    addPart("Barrel", { width: 0.055, height: 0.06, depth: 1.0 }, [0, 0.09, 1.05], metal);
    addPart("GasTube", { width: 0.06, height: 0.055, depth: 0.62 }, [0, 0.2, 0.83], steel);
    addPart("Handguard", { width: 0.15, height: 0.15, depth: 0.52 }, [0, 0.07, 0.86], wood);
    addPart("Stock", { width: 0.13, height: 0.26, depth: 0.9 }, [0, -0.03, -0.74], wood, [BABYLON.Tools.ToRadians(4), 0, 0]);
    addPart("StockButt", { width: 0.15, height: 0.34, depth: 0.08 }, [0, -0.08, -1.2], woodDark);
    addPart("PistolGrip", { width: 0.13, height: 0.36, depth: 0.16 }, [0, -0.2, -0.08], woodDark, [BABYLON.Tools.ToRadians(-18), 0, 0]);
    addPart("TriggerGuard", { width: 0.08, height: 0.16, depth: 0.16 }, [0, -0.12, 0.13], metal);
    addPart("MagazineA", { width: 0.12, height: 0.3, depth: 0.2 }, [0, -0.2, 0.31], metal, [BABYLON.Tools.ToRadians(-14), 0, 0]);
    addPart("MagazineB", { width: 0.12, height: 0.28, depth: 0.2 }, [0, -0.42, 0.4], metal, [BABYLON.Tools.ToRadians(-42), 0, 0]);
    addPart("MagazineC", { width: 0.12, height: 0.2, depth: 0.18 }, [0, -0.6, 0.54], metal, [BABYLON.Tools.ToRadians(-68), 0, 0]);
    addPart("FrontSightBase", { width: 0.06, height: 0.14, depth: 0.12 }, [0, 0.22, 1.25], metal);
    addPart("FrontSightPost", { width: 0.025, height: 0.12, depth: 0.025 }, [0, 0.33, 1.25], steel);
    addPart("RearSight", { width: 0.09, height: 0.1, depth: 0.12 }, [0, 0.24, 0.08], steel);
    addPart("MuzzleBrake", { width: 0.075, height: 0.075, depth: 0.19 }, [0, 0.09, 1.62], steel);
    mergeLocalChildrenByMaterial(root, root.getChildMeshes(), namePrefix);
    return root;
}

export function createMafiaPickupMesh(scene, spec, index) {
    const prefix = `mafiaTruck${index}`;
    const mats = {
        paint: makeMaterial(scene, `${prefix}Paint`, ...spec.paintColor, 0.38),
        gold: makeMaterial(scene, `${prefix}GoldTrim`, 0.72, 0.57, 0.25, 0.55),
        chrome: makeMaterial(scene, `${prefix}Chrome`, 0.64, 0.66, 0.68, 0.7),
        darkTrim: makeMaterial(scene, `${prefix}DarkTrim`, 0.045, 0.045, 0.05, 0.08),
        glass: makeMaterial(scene, `${prefix}TintedGlass`, 0.025, 0.045, 0.06, 0.85),
        tire: makeMaterial(scene, `${prefix}Tires`, 0.015, 0.015, 0.014, 0.03),
        rim: makeMaterial(scene, `${prefix}Rims`, 0.2, 0.21, 0.22, 0.55),
        brake: makeMaterial(scene, `${prefix}TailLights`, 0.4, 0.025, 0.02, 0.2),
        reverse: makeMaterial(scene, `${prefix}ReverseLights`, 0.6, 0.59, 0.53, 0.25),
        lamp: makeMaterial(scene, `${prefix}Lamps`, 0.95, 0.9, 0.7, 0.35),
        amber: makeMaterial(scene, `${prefix}Amber`, 1, 0.5, 0.07, 0.15),
    };
    mats.brake.emissiveColor = new BABYLON.Color3(0.25, 0.01, 0.01);
    mats.lamp.emissiveColor = new BABYLON.Color3(0.4, 0.38, 0.28);

    const root = BABYLON.MeshBuilder.CreateBox(`${prefix}Proxy`, { width: 4.2, height: 1.8, depth: 8.6 }, scene);
    root.visibility = 0;
    root.isPickable = false;

    const addPart = (name, size, position, material) => {
        const part = BABYLON.MeshBuilder.CreateBox(`${prefix}${name}`, size, scene);
        part.parent = root;
        part.position.set(position[0], position[1], position[2]);
        part.material = material;
        return part;
    };

    addPart("Chassis", { width: 3.0, height: 0.42, depth: 7.5 }, [0, 0.62, -0.1], mats.darkTrim);
    addPart("BodyLower", { width: 3.5, height: 0.82, depth: 7.1 }, [0, 1.3, -0.15], mats.paint);
    addPart("Cab", { width: 3.32, height: 1.2, depth: 2.55 }, [0, 2.32, 0.5], mats.paint);
    addPart("CabRoof", { width: 3.36, height: 0.1, depth: 2.62 }, [0, 2.96, 0.5], mats.paint);
    addPart("Hood", { width: 3.16, height: 0.62, depth: 2.0 }, [0, 1.92, 2.9], mats.paint);
    addPart("HoodScoop", { width: 1.1, height: 0.16, depth: 1.25 }, [0, 2.27, 2.75], mats.darkTrim);
    addPart("BedFloor", { width: 3.05, height: 0.16, depth: 2.9 }, [0, 1.64, -2.38], mats.darkTrim);

    for (const side of [-1, 1]) {
        addPart(`BedSide${side}`, { width: 0.18, height: 0.82, depth: 3.0 }, [side * 1.5, 2.02, -2.38], mats.paint);
        addPart(`FenderFront${side}`, { width: 0.46, height: 0.45, depth: 1.55 }, [side * 1.83, 1.25, 2.35], mats.paint);
        addPart(`FenderRear${side}`, { width: 0.46, height: 0.45, depth: 1.7 }, [side * 1.83, 1.25, -2.1], mats.paint);
        addPart(`SideStep${side}`, { width: 0.28, height: 0.1, depth: 3.6 }, [side * 1.88, 0.52, 0.15], mats.darkTrim);
        addPart(`GoldStripe${side}`, { width: 0.025, height: 0.08, depth: 5.3 }, [side * 1.775, 1.46, -0.1], mats.gold);
        addPart(`StepCab${side}`, { width: 0.28, height: 0.1, depth: 1.1 }, [side * 1.9, 0.5, 0.65], mats.chrome);
        addPart(`TailLight${side}`, { width: 0.26, height: 0.32, depth: 0.1 }, [side * 1.38, 1.65, -3.62], mats.brake);
        addPart(`ReverseLight${side}`, { width: 0.2, height: 0.16, depth: 0.1 }, [side * 1.02, 1.65, -3.62], mats.reverse);
        addPart(`FrontAmber${side}`, { width: 0.24, height: 0.16, depth: 0.1 }, [side * 1.42, 1.2, 3.68], mats.amber);
        addPart(`Headlight${side}`, { width: 0.34, height: 0.26, depth: 0.1 }, [side * 1.08, 1.7, 3.73], mats.lamp);
        addPart(`Mirror${side}`, { width: 0.1, height: 0.34, depth: 0.28 }, [side * 1.86, 2.28, 1.56], mats.darkTrim);
        addPart(`Gooseneck${side}`, { width: 0.12, height: 0.28, depth: 0.16 }, [side * 1.43, 2.55, -0.98], mats.chrome);
    }

    addPart("Tailgate", { width: 3.18, height: 0.78, depth: 0.16 }, [0, 2.0, -3.76], mats.paint);
    addPart("RearBumper", { width: 3.85, height: 0.34, depth: 0.36 }, [0, 0.88, -3.78], mats.chrome);
    addPart("FrontBumper", { width: 3.95, height: 0.4, depth: 0.4 }, [0, 0.9, 3.82], mats.chrome);
    addPart("GrilleFrame", { width: 1.9, height: 0.72, depth: 0.12 }, [0, 1.68, 3.74], mats.chrome);
    addPart("GrilleCore", { width: 1.65, height: 0.58, depth: 0.14 }, [0, 1.68, 3.77], mats.darkTrim);
    for (let i = 0; i < 5; i += 1) {
        addPart("GrilleBar", { width: 0.07, height: 0.56, depth: 0.06 }, [-0.55 + i * 0.275, 1.68, 3.83], mats.chrome);
    }

    for (const x of [-1.15, -0.55, 0.55, 1.15]) {
        addPart("BullBarVertical", { width: 0.08, height: 0.95, depth: 0.1 }, [x, 1.42, 4.0], mats.darkTrim);
    }
    addPart("BullBarTop", { width: 2.6, height: 0.09, depth: 0.12 }, [0, 1.88, 4.0], mats.darkTrim);
    addPart("BullBarMid", { width: 2.6, height: 0.08, depth: 0.12 }, [0, 1.35, 4.0], mats.darkTrim);

    const windshield = addPart("Windshield", { width: 2.72, height: 0.68, depth: 0.06 }, [0, 2.5, 1.79], mats.glass);
    windshield.rotation.x = BABYLON.Tools.ToRadians(-10);
    for (const side of [-1, 1]) {
        addPart(`SideWindow${side}`, { width: 0.06, height: 0.58, depth: 0.92 }, [side * 1.67, 2.5, 0.75], mats.glass);
        addPart(`RearWindow${side}`, { width: 0.06, height: 0.5, depth: 0.62 }, [side * 1.67, 2.48, -0.15], mats.glass);
        addPart(`DoorSeam${side}`, { width: 0.035, height: 1.05, depth: 0.05 }, [side * 1.765, 2.2, 0.18], mats.darkTrim);
        addPart(`DoorHandle${side}`, { width: 0.05, height: 0.08, depth: 0.26 }, [side * 1.79, 2.08, -0.35], mats.chrome);
    }

    addPart("LightBarBase", { width: 2.5, height: 0.12, depth: 0.22 }, [0, 3.08, 1.25], mats.darkTrim);
    for (let i = 0; i < 4; i += 1) {
        const lamp = addPart("LightBarLamp", { width: 0.38, height: 0.2, depth: 0.2 }, [-0.9 + i * 0.6, 3.2, 1.28], mats.lamp);
        lamp.rotation.x = BABYLON.Tools.ToRadians(-8);
    }

    for (const side of [-1, 1]) {
        addPart(`RollBarLeg${side}`, { width: 0.1, height: 1.05, depth: 0.1 }, [side * 1.25, 2.24, -1.72], mats.darkTrim);
    }
    addPart("RollBarTop", { width: 2.7, height: 0.1, depth: 0.1 }, [0, 2.76, -1.72], mats.darkTrim);
    addPart("BedToolbox", { width: 2.8, height: 0.42, depth: 0.62 }, [0, 1.92, -3.32], mats.darkTrim);

    const wheels = [];
    const wheelSpecs = [
        [-1.68, 0.64, 2.35, 0.52, true],
        [1.68, 0.64, 2.35, 0.52, true],
        [-1.68, 0.68, -2.16, 0.68, false],
        [1.68, 0.68, -2.16, 0.68, false],
    ];
    for (const [x, y, z, width, steers] of wheelSpecs) {
        const wheelRoot = new BABYLON.TransformNode(`${prefix}WheelRoot`, scene);
        wheelRoot.parent = root;
        wheelRoot.position.set(x, y, z);
        const tire = BABYLON.MeshBuilder.CreateCylinder(`${prefix}Tire`, { diameter: 1.3, height: width + 0.12, tessellation: 18 }, scene);
        tire.parent = wheelRoot;
        tire.rotation.z = Math.PI / 2;
        tire.material = mats.tire;
        const rim = BABYLON.MeshBuilder.CreateCylinder(`${prefix}Rim`, { diameter: 0.68, height: width + 0.16, tessellation: 14 }, scene);
        rim.parent = wheelRoot;
        rim.position.x = Math.sign(x) * 0.03;
        rim.rotation.z = Math.PI / 2;
        rim.material = mats.rim;
        const hub = BABYLON.MeshBuilder.CreateCylinder(`${prefix}Hub`, { diameter: 0.28, height: width + 0.2, tessellation: 10 }, scene);
        hub.parent = wheelRoot;
        hub.position.x = Math.sign(x) * 0.05;
        hub.rotation.z = Math.PI / 2;
        hub.material = mats.chrome;
        wheels.push({ root: wheelRoot, tire, rim, hub, steers, isRear: !steers });
    }

    const exhaust = BABYLON.MeshBuilder.CreateCylinder(`${prefix}Exhaust`, { diameter: 0.11, height: 0.65, tessellation: 10 }, scene);
    exhaust.parent = root;
    exhaust.position.set(-1.4, 0.32, -3.7);
    exhaust.rotation.x = Math.PI / 2;
    exhaust.material = mats.chrome;
    addPart("Antenna", { width: 0.025, height: 1.2, depth: 0.025 }, [1.25, 3.35, 0.1], mats.darkTrim);

    const dynamicMeshes = new Set();
    for (const wheel of wheels) {
        for (const child of wheel.root.getChildMeshes()) {
            dynamicMeshes.add(child);
        }
    }
    mergeLocalChildrenByMaterial(
        root,
        root.getChildMeshes().filter((child) => !dynamicMeshes.has(child)),
        prefix,
    );

    root.metadata = {
        wheels,
        bodyParts: [root],
        damageMarks: [],
        paintMaterial: mats.paint,
        paintBaseColor: spec.paintColor,
        drumSpin: null,
        brakeLightMaterial: mats.brake,
        reverseLightMaterial: mats.reverse,
    };
    return root;
}

function makeMaterial(scene, name, r, g, b, specular = 0.05) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(specular, specular, specular);
    return material;
}
