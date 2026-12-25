import { mergeLocalChildrenByMaterial } from "./merge.js";

export const TWEAKER_SHED = {
    x: 48,
    z: -8,
    rotationY: -Math.PI / 2,
    width: 6.2,
    depth: 4.2,
};

export const SHED_SERVICE = {
    x: 45.2,
    z: -8,
    radius: 4.8,
};

export const TWEAKER_GUYS = [
    {
        name: "npcTweakerDanny",
        position: [47.7, 1, -9.55],
        rotation: -1.32,
        jacket: [0.12, 0.16, 0.3],
        pants: [0.17, 0.12, 0.08],
        tie: [0.6, 0.08, 0.06],
        tieTilt: 0.22,
        hair: [0.11, 0.07, 0.03],
        line: "Yeah yeah yeah, whatcha got? Copper? Converters? We pay cash, no questions.",
    },
    {
        name: "npcTweakerMarcus",
        position: [47.65, 1, -6.45],
        rotation: -1.82,
        jacket: [0.33, 0.3, 0.26],
        pants: [0.12, 0.13, 0.19],
        tie: [0.13, 0.24, 0.42],
        tieTilt: -0.16,
        hair: [0.05, 0.035, 0.02],
        line: "Bro I haven't slept since Tuesday, my hands are literally buzzing. Show me the goods.",
    },
    {
        name: "npcTweakerLuis",
        position: [45.25, 1, -4.25],
        rotation: -0.82,
        jacket: [0.42, 0.33, 0.19],
        pants: [0.1, 0.1, 0.12],
        tie: [0.35, 0.12, 0.38],
        tieTilt: 0.34,
        hair: [0.14, 0.09, 0.04],
        line: "Look at this suit. Fifty bucks. Designer. You got laptops? Tools? We buy anything.",
    },
];

export function isTweakerShedArea(x, z) {
    const dx = x - TWEAKER_SHED.x;
    const dz = z - TWEAKER_SHED.z;
    return Math.abs(dx) < 8 && Math.abs(dz) < 8;
}

export function createTweakerShed(scene, terrain) {
    const root = new BABYLON.TransformNode("tweakerShed", scene);

    const corrugated = makeMaterial(scene, "shedCorrugatedMetal", 0.32, 0.36, 0.37, 0.18);
    const corrugatedRust = makeMaterial(scene, "shedRustyMetal", 0.38, 0.25, 0.16, 0.1);
    const wood = makeMaterial(scene, "shedWood", 0.24, 0.16, 0.09, 0.03);
    const darkWood = makeMaterial(scene, "shedDarkWood", 0.12, 0.08, 0.05, 0.02);
    const tarp = makeMaterial(scene, "shedBlueTarp", 0.13, 0.27, 0.42, 0.08);
    const crate = makeMaterial(scene, "shedCrate", 0.45, 0.34, 0.2, 0.04);
    const metal = makeMaterial(scene, "shedScrapMetal", 0.24, 0.24, 0.25, 0.35);
    const copper = makeMaterial(scene, "shedScrapCopper", 0.52, 0.26, 0.11, 0.3);
    const black = makeMaterial(scene, "shedBulbCord", 0.03, 0.03, 0.03, 0.05);
    const bulb = makeMaterial(scene, "shedBulb", 1, 0.86, 0.48, 0.1);
    bulb.emissiveColor = new BABYLON.Color3(0.9, 0.68, 0.26);

    const addPart = (name, size, position, material, rotation = null) => {
        const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
        mesh.parent = root;
        mesh.position.set(position[0], position[1], position[2]);
        mesh.material = material;
        mesh.isPickable = false;
        if (rotation) {
            mesh.rotation.set(rotation[0], rotation[1], rotation[2]);
        }
        return mesh;
    };

    // Corrugated walls: open front at local +z.
    addPart("shedBackWall", { width: 6.2, height: 2.8, depth: 0.16 }, [0, 1.4, -2.05], corrugated);
    addPart("shedSideLeft", { width: 0.16, height: 2.8, depth: 4.1 }, [-3.05, 1.4, 0], corrugated);
    addPart("shedSideRight", { width: 0.16, height: 2.8, depth: 4.1 }, [3.05, 1.4, 0], corrugatedRust);
    for (let i = -2; i <= 2; i += 1) {
        addPart("shedBackRib", { width: 0.09, height: 2.72, depth: 0.06 }, [i * 1.12, 1.4, -2.15], corrugatedRust);
    }
    for (const side of [-1, 1]) {
        for (let i = 0; i < 4; i += 1) {
            addPart("shedSideRib", { width: 0.06, height: 2.72, depth: 0.09 }, [side * 3.15, 1.4, -1.62 + i * 1.05], corrugatedRust);
        }
        addPart("shedFrontPost", { width: 0.2, height: 2.75, depth: 0.2 }, [side * 2.98, 1.38, 2.02], wood);
    }
    addPart("shedFrontBeam", { width: 6.3, height: 0.2, depth: 0.22 }, [0, 2.72, 2.02], darkWood);
    addPart("shedRoof", { width: 6.9, height: 0.15, depth: 5.2 }, [0, 2.98, -0.05], corrugatedRust, [BABYLON.Tools.ToRadians(4), 0, 0]);
    for (let i = -2; i <= 2; i += 1) {
        addPart("shedRoofRib", { width: 0.1, height: 0.09, depth: 5.15 }, [i * 1.3, 3.08, -0.05], corrugated, [BABYLON.Tools.ToRadians(4), 0, 0]);
    }
    addPart("shedRoofEdge", { width: 6.95, height: 0.22, depth: 0.14 }, [0, 2.82, 2.55], darkWood);

    // Old blue tarp hanging off one side.
    addPart("shedTarp", { width: 0.07, height: 2.1, depth: 1.45 }, [3.14, 1.45, 1.35], tarp, [0, 0, BABYLON.Tools.ToRadians(5)]);
    addPart("shedTarpTop", { width: 1.9, height: 0.07, depth: 1.5 }, [2.25, 2.7, 1.35], tarp, [0, 0, BABYLON.Tools.ToRadians(-8)]);

    // Counter / folding table at the back where the goods get inspected.
    addPart("shedTableTop", { width: 2.9, height: 0.12, depth: 1.05 }, [0.55, 0.94, -1.25], wood);
    for (const [x, z] of [[-0.75, -1.68], [1.85, -1.68], [-0.75, -0.82], [1.85, -0.82]]) {
        addPart("shedTableLeg", { width: 0.09, height: 0.9, depth: 0.09 }, [x, 0.47, z], darkWood);
    }
    addPart("shedTableScrapA", { width: 0.55, height: 0.34, depth: 0.42 }, [-0.35, 1.17, -1.22], metal);
    addPart("shedTableScrapB", { width: 0.36, height: 0.24, depth: 0.3 }, [0.38, 1.12, -1.05], copper);
    addPart("shedTableScrapC", { width: 0.5, height: 0.16, depth: 0.38 }, [1.25, 1.08, -1.35], black);
    addPart("shedCrateA", { width: 0.9, height: 0.75, depth: 0.85 }, [2.15, 0.38, -0.35], crate, [0, 0.18, 0]);
    addPart("shedCrateB", { width: 0.72, height: 0.55, depth: 0.7 }, [-2.25, 0.28, -0.55], crate, [0, -0.22, 0]);
    addPart("shedCrateC", { width: 0.66, height: 0.5, depth: 0.62 }, [-2.2, 0.78, -0.6], darkWood, [0, 0.32, 0]);

    // Hanging bulb and cord.
    addPart("shedBulbCord", { width: 0.025, height: 0.72, depth: 0.025 }, [0, 2.58, 0.05], black);
    const bulbMesh = BABYLON.MeshBuilder.CreateSphere("shedBulb", { diameter: 0.24, segments: 8 }, scene);
    bulbMesh.parent = root;
    bulbMesh.position.set(0, 2.18, 0.05);
    bulbMesh.material = bulb;
    bulbMesh.isPickable = false;
    const shedLight = new BABYLON.PointLight("shedLight", new BABYLON.Vector3(0, 2.05, 0.1), scene);
    shedLight.parent = root;
    shedLight.diffuse = new BABYLON.Color3(1, 0.76, 0.42);
    shedLight.specular = new BABYLON.Color3(0.25, 0.17, 0.08);
    shedLight.intensity = 0.55;
    shedLight.range = 8;

    // Hand-painted sign above the entrance.
    const signTexture = createShedSignTexture(scene);
    const signMaterial = new BABYLON.StandardMaterial("shedSignMaterial", scene);
    signMaterial.diffuseTexture = signTexture;
    signMaterial.specularColor = new BABYLON.Color3(0.02, 0.02, 0.02);
    signMaterial.emissiveColor = new BABYLON.Color3(0.12, 0.1, 0.06);
    signMaterial.backFaceCulling = false;
    const sign = BABYLON.MeshBuilder.CreatePlane("shedSign", { width: 4.4, height: 0.68 }, scene);
    sign.parent = root;
    sign.position.set(0, 2.36, 2.34);
    sign.material = signMaterial;
    sign.isPickable = false;

    mergeLocalChildrenByMaterial(root, root.getChildMeshes(), "tweakerShed");

    const height = terrain?.getHeightAt(TWEAKER_SHED.x, TWEAKER_SHED.z) ?? 0;
    root.position.set(TWEAKER_SHED.x, height, TWEAKER_SHED.z);
    root.rotation.y = TWEAKER_SHED.rotationY;
    root.computeWorldMatrix(true);
    root.freezeWorldMatrix?.();
    for (const child of root.getChildMeshes()) {
        child.freezeWorldMatrix?.();
    }

    const blockers = [];
    const addCollider = (name, position, size) => {
        const mesh = BABYLON.MeshBuilder.CreateBox(name, size, scene);
        mesh.position.set(position[0], height, position[2]);
        mesh.visibility = 0;
        mesh.isPickable = false;
        mesh.size = size;
        blockers.push(mesh);
    };
    // Shed was rotated -90deg, so local depth runs along world X and local width along world Z.
    addCollider("tweakerShedBackCollider", [TWEAKER_SHED.x + 2.1, 0, TWEAKER_SHED.z], { width: 0.3, depth: 6.2, height: 2.8 });
    addCollider("tweakerShedSideColliderA", [TWEAKER_SHED.x, 0, TWEAKER_SHED.z - 3.1], { width: 4.3, depth: 0.3, height: 2.8 });
    addCollider("tweakerShedSideColliderB", [TWEAKER_SHED.x, 0, TWEAKER_SHED.z + 3.1], { width: 4.3, depth: 0.3, height: 2.8 });
    addCollider("tweakerShedTableCollider", [TWEAKER_SHED.x + 1.55, 0, TWEAKER_SHED.z - 0.55], { width: 1.1, depth: 2.9, height: 1.1 });

    return { root, blockers, sign, height };
}

export function createFenceSystem({ playerController, itemSystem, npcSystem, onCashChange, onPromptChange }) {
    let cash = 0;

    function isNearShed(playerMesh) {
        return BABYLON.Vector3.Distance(playerMesh.position, new BABYLON.Vector3(SHED_SERVICE.x, 1, SHED_SERVICE.z)) <= SHED_SERVICE.radius;
    }

    function stolenCount() {
        return itemSystem.getStolenItems().length;
    }

    function promptText() {
        if (npcSystem && !npcSystem.hasAliveTweakers?.()) {
            return "The tweakers are down... no one's buying right now";
        }
        const count = stolenCount();
        if (count > 0) {
            return `Press E to sell ${count} stolen item${count === 1 ? "" : "s"} to the tweakers`;
        }
        return "Tweaker shed: steal goods around the map and bring them here to sell";
    }

    return {
        get cash() {
            return cash;
        },
        isNearShed,
        promptText,
        interact(playerMesh) {
            if (!isNearShed(playerMesh)) {
                return false;
            }
            if (npcSystem && !npcSystem.hasAliveTweakers?.()) {
                onPromptChange?.("Nobody here wants to buy anything", { holdMs: 1800 });
                return true;
            }
            const items = itemSystem.getStolenItems();
            if (items.length === 0) {
                const line = npcSystem?.getTweakerLine?.() ?? "Bring us stolen stuff and we'll pay cash.";
                onPromptChange?.(line, { holdMs: 2600 });
                return true;
            }
            const sale = itemSystem.sellStolenItems();
            cash += sale.total;
            onCashChange?.(cash);
            npcSystem?.celebrateTweakers?.();
            onPromptChange?.(`Fenced ${sale.count} stolen item${sale.count === 1 ? "" : "s"} for $${sale.total}`, { holdMs: 2800 });
            return true;
        },
    };
}

function createShedSignTexture(scene) {
    const texture = new BABYLON.DynamicTexture("shedSignTexture", { width: 512, height: 96 }, scene, true);
    const context = texture.getContext();
    context.fillStyle = "#d8c6a0";
    context.fillRect(0, 0, 512, 96);
    context.fillStyle = "#2a2118";
    context.fillRect(0, 0, 512, 8);
    context.fillRect(0, 88, 512, 8);
    context.font = "900 40px Arial, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#3b2512";
    context.fillText("CASH FOR STOLEN GOODS", 256, 42);
    context.font = "700 20px Arial, sans-serif";
    context.fillStyle = "#7a1d14";
    context.fillText("NO QUESTIONS  •  WE BUY ANYTHING", 256, 74);
    texture.uScale = -1;
    texture.uOffset = 1;
    texture.update();
    return texture;
}

function makeMaterial(scene, name, r, g, b, specular = 0.04) {
    const material = new BABYLON.StandardMaterial(name, scene);
    material.diffuseColor = new BABYLON.Color3(r, g, b);
    material.specularColor = new BABYLON.Color3(specular, specular, specular);
    material.freeze();
    return material;
}
