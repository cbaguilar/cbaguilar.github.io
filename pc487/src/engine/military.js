import { mergeLocalChildrenByMaterial } from "./merge.js";

export const MILITARY_BASE_BOUNDS = {
    minX: 52,
    maxX: 86,
    minZ: -84,
    maxZ: -33,
};

export function isMilitaryBaseInterior(x, z) {
    return x > MILITARY_BASE_BOUNDS.minX
        && x < MILITARY_BASE_BOUNDS.maxX
        && z > MILITARY_BASE_BOUNDS.minZ
        && z < MILITARY_BASE_BOUNDS.maxZ;
}

export const MILITARY_SOLDIERS = [
    {
        name: "npcSoldierGate",
        patrol: [[64.5, -34.5], [69.5, -34.5], [69.5, -39.5], [64.5, -39.5]],
        speed: 1.4,
        uniform: [0.23, 0.27, 0.17],
    },
    {
        name: "npcSoldierRunway",
        patrol: [[60.5, -45], [60.5, -60], [60.5, -77], [64.5, -81], [63, -66], [63.5, -52]],
        speed: 1.65,
        uniform: [0.25, 0.29, 0.18],
    },
    {
        name: "npcSoldierHangar",
        patrol: [[76, -46], [80, -48], [85, -46], [85, -43.5], [80, -45], [76.5, -44]],
        speed: 1.4,
        uniform: [0.22, 0.26, 0.16],
    },
    {
        name: "npcSoldierFuel",
        patrol: [[80.6, -67.5], [80.6, -79.5], [76, -82.5], [71, -82], [71, -74], [72.5, -64], [74.5, -66.5]],
        speed: 1.5,
        uniform: [0.24, 0.27, 0.19],
    },
    {
        name: "npcSoldierApron",
        patrol: [[71.5, -36.5], [71.5, -49], [71, -58], [72, -52], [72, -40]],
        speed: 1.45,
        uniform: [0.21, 0.25, 0.16],
    },
];

export function createMilitaryRifleMesh(scene, namePrefix = "militaryRifle") {
    const root = new BABYLON.TransformNode(namePrefix, scene);
    const metal = makeMaterial(scene, `${namePrefix}Metal`, 0.07, 0.075, 0.08);
    const steel = makeMaterial(scene, `${namePrefix}Steel`, 0.24, 0.25, 0.26);
    const polymer = makeMaterial(scene, `${namePrefix}Polymer`, 0.12, 0.13, 0.11);
    const dark = makeMaterial(scene, `${namePrefix}Dark`, 0.03, 0.032, 0.035);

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

    addPart("Receiver", { width: 0.11, height: 0.2, depth: 0.72 }, [0, 0.08, 0.18], metal);
    addPart("UpperReceiver", { width: 0.1, height: 0.11, depth: 0.6 }, [0, 0.2, 0.2], steel);
    addPart("Handguard", { width: 0.12, height: 0.13, depth: 0.56 }, [0, 0.09, 0.82], polymer);
    addPart("Barrel", { width: 0.045, height: 0.05, depth: 0.95 }, [0, 0.09, 1.32], metal);
    addPart("GasBlock", { width: 0.075, height: 0.11, depth: 0.12 }, [0, 0.14, 1.16], metal);
    addPart("Stock", { width: 0.1, height: 0.24, depth: 0.66 }, [0, -0.01, -0.52], polymer);
    addPart("StockPad", { width: 0.12, height: 0.28, depth: 0.07 }, [0, -0.04, -0.88], dark);
    addPart("PistolGrip", { width: 0.1, height: 0.32, depth: 0.15 }, [0, -0.19, -0.06], polymer, [BABYLON.Tools.ToRadians(-16), 0, 0]);
    addPart("TriggerGuard", { width: 0.07, height: 0.14, depth: 0.16 }, [0, -0.11, 0.12], metal);
    addPart("Magazine", { width: 0.085, height: 0.34, depth: 0.17 }, [0, -0.2, 0.33], steel, [BABYLON.Tools.ToRadians(-10), 0, 0]);
    addPart("MagazineBase", { width: 0.095, height: 0.1, depth: 0.18 }, [0, -0.37, 0.36], dark, [BABYLON.Tools.ToRadians(-18), 0, 0]);
    addPart("CarryHandle", { width: 0.075, height: 0.085, depth: 0.52 }, [0, 0.3, 0.12], metal);
    addPart("RearSight", { width: 0.09, height: 0.1, depth: 0.08 }, [0, 0.32, -0.05], steel);
    addPart("FrontSight", { width: 0.055, height: 0.17, depth: 0.06 }, [0, 0.33, 1.02], steel);
    addPart("MuzzleBrake", { width: 0.065, height: 0.065, depth: 0.18 }, [0, 0.09, 1.79], steel);
    addPart("Flashlight", { width: 0.07, height: 0.07, depth: 0.24 }, [0.09, 0.07, 0.98], dark);
    addPart("MagPouch", { width: 0.11, height: 0.16, depth: 0.1 }, [-0.09, -0.05, -0.18], polymer);

    mergeLocalChildrenByMaterial(root, root.getChildMeshes(), namePrefix);
    return root;
}

function makeMaterial(scene, name, r, g, b) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(0.035, 0.035, 0.035);
    return material;
}
