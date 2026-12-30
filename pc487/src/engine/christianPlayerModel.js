const JOINT_NAMES = [
    "hips", "spine", "chest", "neck", "head",
    "upperArmL", "forearmL", "handL",
    "upperArmR", "forearmR", "handR",
    "thighL", "shinL", "footL",
    "thighR", "shinR", "footR",
];

const LOGICAL_TO_ACTUAL = {
    hips: "hips", spine: "spine", chest: "chest", neck: "neck", head: "head",
    upperArmL: "upperArmL", forearmL: "forearmL", handL: "handL",
    upperArmR: "upperArmR", forearmR: "forearmR", handR: "handR",
    thighL: "thighL", shinL: "shinL", footL: "footL",
    thighR: "thighR", shinR: "shinR", footR: "footR",
};

// World-space conjugated deltas: x = pitch/forward-back, y = twist/yaw, z = sideways/roll.
const BONE_SIGN = {
    hips: [1, 1, 1],
    spine: [1, 1, 1],
    chest: [1, 1, 1],
    neck: [1, 1, 1],
    head: [1, 1, 1],
    upperArmL: [-1, 1, 1],
    forearmL: [-1, 1, 1],
    handL: [-1, 1, 1],
    upperArmR: [-1, 1, 1],
    forearmR: [-1, 1, 1],
    handR: [-1, 1, 1],
    thighL: [1, 1, -1],
    shinL: [-1, 1, -1],
    footL: [1, 1, 1],
    thighR: [1, 1, -1],
    shinR: [-1, 1, -1],
    footR: [1, 1, 1],
};

function makeController(jointNodes, restLocal, restAbs, restHipsY) {
    const state = {};
    for (const logical of Object.keys(LOGICAL_TO_ACTUAL)) {
        state[logical] = { x: 0, y: 0, z: 0 };
    }
    let hipsDrop = 0;

    function applyPose() {
        for (const logical of Object.keys(LOGICAL_TO_ACTUAL)) {
            const actual = LOGICAL_TO_ACTUAL[logical];
            const node = jointNodes[actual];
            const rest = restLocal[actual];
            const abs = restAbs[actual];
            if (!node || !rest || !abs) {
                continue;
            }
            const pose = state[logical];
            const [sx, sy, sz] = BONE_SIGN[logical] ?? [1, 1, 1];
            const delta = BABYLON.Quaternion.RotationYawPitchRoll(pose.y * sy, pose.x * sx, pose.z * sz);
            const localDelta = BABYLON.Quaternion.Inverse(abs).multiply(delta).multiply(abs);
            const q = rest.multiply(localDelta);
            if (!node.rotationQuaternion) {
                node.rotationQuaternion = q.clone();
            } else {
                node.rotationQuaternion.copyFrom(q);
            }
        }
        const hips = jointNodes.hips;
        if (hips) {
            hips.position.y = restHipsY + hipsDrop;
        }
    }

    return {
        resetPose() {
            for (const logical in state) {
                state[logical].x = 0;
                state[logical].y = 0;
                state[logical].z = 0;
            }
            hipsDrop = 0;
        },
        setHipsDrop(amount) {
            hipsDrop = amount;
        },
        add(name, x, y, z) {
            const pose = state[name];
            if (!pose) {
                return;
            }
            pose.x += x;
            pose.y += y;
            pose.z += z;
        },
        flushPose() {
            applyPose();
        },
        reset() {
            this.resetPose();
            applyPose();
        },
    };
}

export async function loadChristianPlayerModel(scene, proxyMesh) {
    if (!BABYLON.SceneLoader?.ImportMeshAsync) {
        return null;
    }

    const result = await BABYLON.SceneLoader.ImportMeshAsync("", "assets/models/", "christian_player.glb", scene);
    const glbRoot = result.meshes[0];
    const characterMesh = result.meshes.find((mesh) => mesh.name === "Christian_Character")
        ?? result.meshes.find((mesh) => mesh.name.endsWith("_Character") && mesh.skeleton)
        ?? result.meshes.find((mesh) => mesh.skeleton && mesh.getTotalVertices() > 0);
    const pistolMesh = result.meshes.find((mesh) => mesh.name === "Christian_Pistol");

    if (!glbRoot || !characterMesh?.skeleton) {
        return null;
    }

    const jointNodes = {};
    for (const name of JOINT_NAMES) {
        const node = result.transformNodes.find((item) => item.name === name) ?? scene.getTransformNodeByName(name);
        if (node) {
            if (!node.rotationQuaternion) {
                node.rotationQuaternion = BABYLON.Quaternion.FromEulerVector(node.rotation);
            }
            jointNodes[name] = node;
        }
    }

    const model = proxyMesh.metadata;
    const oldRoot = model.root;

    // Keep the existing camera viewmodel, hand socket, weapon and gameplay state; swap only the visual rig.
    // The GLB is authored facing -Y in Blender, which becomes +Z (gameplay forward) in glTF/Babylon,
    // so the imported root is deliberately NOT rotated here.
    const outer = new BABYLON.TransformNode("christianPlayerRoot", scene);
    outer.parent = proxyMesh;
    outer.position.set(0, -1, 0);
    const inner = new BABYLON.TransformNode("christianPlayerModelPivot", scene);
    inner.parent = outer;
    inner.scaling.setAll(1.06);
    glbRoot.parent = inner;

    // Hide the baked-in handR pistol prop; PC487 equips its own weapon meshes.
    if (pistolMesh) {
        pistolMesh.setEnabled(false);
    }
    for (const mesh of result.meshes) {
        mesh.isPickable = false;
    }

    // Tune the vertex-colored PBR materials for the game's simple lighting.
    const seenMaterials = new Set();
    for (const mesh of result.meshes) {
        if (mesh.material && !seenMaterials.has(mesh.material)) {
            seenMaterials.add(mesh.material);
            const material = mesh.material;
            // Keep two-sided rendering so the thin baked print geometry never disappears.
            material.backFaceCulling = false;
            if (material.albedoColor) {
                material.albedoColor = new BABYLON.Color3(1, 1, 1);
            }
            if (typeof material.roughness === "number") {
                material.roughness = mesh === pistolMesh ? 0.46 : 0.80;
            }
            if (typeof material.metallic === "number") {
                material.metallic = mesh === pistolMesh ? 0.22 : 0.0;
            }
            if (material.clearCoat) {
                material.clearCoat.isEnabled = false;
            }
        }
    }

    // Rest orientation of every joint in model-local space (relative to the player proxy).
    proxyMesh.computeWorldMatrix(true);
    const proxyScale = new BABYLON.Vector3();
    const proxyQuat = new BABYLON.Quaternion();
    proxyMesh.getWorldMatrix().decompose(proxyScale, proxyQuat, new BABYLON.Vector3());
    const proxyQuatInv = BABYLON.Quaternion.Inverse(proxyQuat);

    function computeWorldChain(node) {
        const chain = [];
        let cursor = node;
        while (cursor) {
            chain.push(cursor);
            cursor = cursor.parent;
        }
        for (let i = chain.length - 1; i >= 0; i -= 1) {
            chain[i].computeWorldMatrix(true);
        }
    }

    const restLocal = {};
    const restAbs = {};
    for (const name of JOINT_NAMES) {
        const node = jointNodes[name];
        if (!node) {
            continue;
        }
        restLocal[name] = node.rotationQuaternion.clone();
        computeWorldChain(node);
        const scale = new BABYLON.Vector3();
        const worldQuat = new BABYLON.Quaternion();
        node.getWorldMatrix().decompose(scale, worldQuat, new BABYLON.Vector3());
        restAbs[name] = proxyQuatInv.multiply(worldQuat).normalize();
    }

    const restHipsY = jointNodes.hips?.position?.y ?? 0;
    const controller = makeController(jointNodes, restLocal, restAbs, restHipsY);
    controller.reset();

    // Swap the procedural fallback out now that everything is ready.
    if (oldRoot && oldRoot !== outer) {
        oldRoot.setEnabled(false);
        oldRoot.dispose(false, false);
    }

    model.root = outer;
    model.fallbackModel = outer;
    model.modelRoot = inner;
    model.mesh = characterMesh;
    model.skeleton = characterMesh.skeleton;
    model.bones = jointNodes;
    model.jointNodes = jointNodes;
    model.handBone = jointNodes.handR;
    model.controller = controller;
    model.importedModelRoot = null;
    model.modelSource = "christian_glb";
    model.usesCousinSkeleton = true;
    model.usesImportedSkeleton = true;
    model.christianProp = pistolMesh;
    model.christianCharacter = characterMesh;
    // Socket-local weapon offsets calibrated for this mesh's right palm (socket rotates with
    // the gun-arm pitch; +Y local points into the closed palm in both idle and aim poses).
    model.weaponMount = {
        pistol: { position: [0.0, 0.072, -0.004], scale: 1.0 },
        ak: { position: [0.0, 0.072, 0.004], scale: 1.0 },
        rock: { position: [0.0, 0.072, 0.010], scale: 0.82 },
        stick: { position: [0.0, 0.072, 0.0], scale: 1.0 },
    };
    model.updateHandSocket = (playerMesh) => {
        const hand = jointNodes.handR;
        if (!hand) {
            return;
        }
        hand.computeWorldMatrix(true);
        const world = hand.getAbsolutePosition();
        const proxyInv = BABYLON.Matrix.Invert(playerMesh.getWorldMatrix());
        const local = BABYLON.Vector3.TransformCoordinates(world, proxyInv);
        model.rightHandSocket.position.copyFrom(local);
        // PC487 raises the weapon arm with negative rightArmX (socketPitch). For this mesh
        // the standard -socketPitch contract would leave the pistol pointing straight up at
        // idle, so map the pitch from a 180-degree rest flip: the pistol hangs down at idle
        // (socketPitch ~ 0) and levels forward when aiming/firing (socketPitch ~ -1.3..-1.45).
        // This is the same socket behavior the -socketPitch contract gives when the gun is
        // authored barrel-down at rest; it keeps the weapon socket fixed to handR.
        model.rightHandSocket.rotation.x = Math.PI + 1.09 * (model.socketPitch ?? 0);
    };

    return model;
}
