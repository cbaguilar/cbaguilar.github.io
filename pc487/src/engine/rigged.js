const BONE_DEFS = [
    { name: "hips", parent: null, position: [0, 0.95, 0] },
    { name: "spine", parent: "hips", position: [0, 0.23, 0] },
    { name: "chest", parent: "spine", position: [0, 0.24, 0] },
    { name: "neck", parent: "chest", position: [0, 0.24, 0] },
    { name: "head", parent: "neck", position: [0, 0.14, 0] },
    { name: "upperArmL", parent: "chest", position: [-0.62, 0.1, 0] },
    { name: "forearmL", parent: "upperArmL", position: [0, -0.4, 0] },
    { name: "handL", parent: "forearmL", position: [0, -0.36, 0] },
    { name: "upperArmR", parent: "chest", position: [0.62, 0.1, 0] },
    { name: "forearmR", parent: "upperArmR", position: [0, -0.4, 0] },
    { name: "handR", parent: "forearmR", position: [0, -0.36, 0] },
    { name: "thighL", parent: "hips", position: [-0.22, -0.03, 0] },
    { name: "shinL", parent: "thighL", position: [0, -0.4, 0] },
    { name: "footL", parent: "shinL", position: [0, -0.4, 0] },
    { name: "thighR", parent: "hips", position: [0.22, -0.03, 0] },
    { name: "shinR", parent: "thighR", position: [0, -0.4, 0] },
    { name: "footR", parent: "shinR", position: [0, -0.4, 0] },
];

const identityRotation = new BABYLON.Quaternion(0, 0, 0, 1);
let sharedMaterial = null;

function getRiggedMaterial(scene) {
    if (!sharedMaterial || sharedMaterial.getScene() !== scene) {
        sharedMaterial = new BABYLON.StandardMaterial("riggedCharacterSkin", scene);
        sharedMaterial.diffuseColor = new BABYLON.Color3(1, 1, 1);
        sharedMaterial.specularColor = new BABYLON.Color3(0.035, 0.035, 0.035);
        sharedMaterial.useVertexColors = true;
        sharedMaterial.backFaceCulling = false;
    }
    return sharedMaterial;
}

export function createRiggedHumanoid(scene, parent, options = {}) {
    const name = options.name ?? "riggedHumanoid";
    const colors = {
        skin: [0.74, 0.58, 0.45],
        jacket: [0.2, 0.24, 0.32],
        jacketDark: [0.12, 0.14, 0.19],
        pants: [0.13, 0.13, 0.15],
        shoes: [0.035, 0.03, 0.03],
        shirt: [0.83, 0.81, 0.75],
        tie: [0.45, 0.08, 0.07],
        hair: [0.08, 0.05, 0.03],
        eyeWhite: [0.86, 0.84, 0.78],
        eyeBag: [0.32, 0.22, 0.2],
        gold: [0.74, 0.58, 0.22],
        ...(options.colors ?? {}),
    };
    const tieTilt = options.tieTilt ?? 0.15;
    const formal = options.formal !== false;
    const messyHair = Boolean(options.messyHair);
    const eyeBags = options.eyeBags !== false;
    const goldChain = options.goldChain !== false;
    const goldWatch = options.goldWatch !== false;
    const mafia = Boolean(options.mafia);
    const zombie = Boolean(options.zombie);

    const root = new BABYLON.TransformNode(`${name}RigRoot`, scene);
    root.parent = parent;
    root.position.y = -1;

    const skeleton = new BABYLON.Skeleton(`${name}Skeleton`, `${name}Skeleton`, scene);
    const bones = {};
    const boneByName = {};
    for (let index = 0; index < BONE_DEFS.length; index += 1) {
        const def = BONE_DEFS[index];
        const parentBone = def.parent ? bones[def.parent] : null;
        const localMatrix = parentBone
            ? BABYLON.Matrix.Translation(def.position[0], def.position[1], def.position[2])
            : BABYLON.Matrix.Translation(def.position[0], def.position[1], def.position[2]);
        const bone = new BABYLON.Bone(def.name, skeleton, parentBone, localMatrix, null, null, index);
        bones[def.name] = bone;
        boneByName[def.name] = def;
    }
    skeleton.bones = Object.values(bones);

    const positions = [];
    const normalsSource = [];
    const indices = [];
    const colorsData = [];
    const matricesIndices = [];
    const matricesWeights = [];
    let vertexCursor = 0;

    const BONE_INDEX = {};
    for (let i = 0; i < BONE_DEFS.length; i += 1) {
        BONE_INDEX[BONE_DEFS[i].name] = i;
    }

    function addBox(boneName, center, size, color, rotationZ = 0) {
        const [cx, cy, cz] = center;
        const [sx, sy, sz] = size;
        const hx = sx / 2;
        const hy = sy / 2;
        const hz = sz / 2;
        const cos = Math.cos(rotationZ);
        const sin = Math.sin(rotationZ);
        const corners = [
            [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
            [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
        ];
        const faces = [
            [0, 1, 2, 3, 0, 0, -1], [5, 4, 7, 6, 0, 0, 1],
            [4, 0, 3, 7, -1, 0, 0], [1, 5, 6, 2, 1, 0, 0],
            [3, 2, 6, 7, 0, 1, 0], [4, 5, 1, 0, 0, -1, 0],
        ];
        const boneIndex = BONE_INDEX[boneName] ?? 0;

        for (const face of faces) {
            const [a, b, c, d, nx, ny, nz] = face;
            const base = vertexCursor;
            for (const cornerIndex of [a, b, c, d]) {
                const corner = corners[cornerIndex];
                const rx = corner[0] * cos - corner[1] * sin;
                const ry = corner[0] * sin + corner[1] * cos;
                positions.push(cx + rx, cy + ry, cz + corner[2]);
                normalsSource.push(nx, ny, nz);
                colorsData.push(color[0], color[1], color[2], 1);
                matricesIndices.push(boneIndex, 0, 0, 0);
                matricesWeights.push(1, 0, 0, 0);
                vertexCursor += 1;
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }

    // Slacks and suit jacket.
    addBox("hips", [0, 0.95, 0], [0.76, 0.35, 0.4], colors.pants);
    addBox("hips", [0, 1.02, 0.01], [0.85, 0.3, 0.45], colors.jacketDark);
    addBox("spine", [0, 1.2, 0], [0.79, 0.34, 0.41], colors.jacket);
    addBox("chest", [0, 1.46, 0], [0.86, 0.42, 0.44], colors.jacket);
    if (formal) {
        addBox("chest", [0, 1.38, 0.225], [0.34, 0.48, 0.045], colors.shirt);
        addBox("chest", [-0.12, 1.62, 0.215], [0.14, 0.13, 0.06], colors.shirt);
        addBox("chest", [0.12, 1.62, 0.215], [0.14, 0.13, 0.06], colors.shirt);
        addBox("chest", [0, 1.37, 0.25], [0.085, 0.44, 0.045], colors.tie, tieTilt);
        addBox("chest", [0, 1.6, 0.24], [0.13, 0.1, 0.06], colors.tie);
        addBox("chest", [-0.17, 1.44, 0.238], [0.12, 0.44, 0.04], colors.jacketDark, -0.2);
        addBox("chest", [0.17, 1.44, 0.238], [0.12, 0.44, 0.04], colors.jacketDark, 0.2);
        addBox("chest", [0.24, 1.53, 0.228], [0.12, 0.055, 0.03], colors.tie);
    } else if (mafia) {
        addBox("chest", [0, 1.42, 0.225], [0.28, 0.44, 0.045], colors.shirt);
    }
    if (goldChain) {
        addBox("chest", [0, 1.58, 0.245], [0.3, 0.035, 0.045], colors.gold);
    }
    if (mafia) {
        addBox("chest", [0, 1.45, 0.25], [0.11, 0.13, 0.045], colors.gold);
    }

    // Neck and head.
    addBox("neck", [0, 1.66, 0], [0.26, 0.18, 0.24], colors.skin);
    addBox("head", [0, 1.94, 0], [0.55, 0.57, 0.5], colors.skin);
    addBox("head", [0, 1.81, 0.03], [0.44, 0.22, 0.46], colors.skin);
    addBox("head", [0, 2.25, -0.02], [0.59, 0.17, 0.54], colors.hair);
    if (messyHair) {
        addBox("head", [-0.18, 2.34, 0.08], [0.18, 0.1, 0.1], colors.hair);
        addBox("head", [0.12, 2.32, -0.08], [0.11, 0.15, 0.09], colors.hair);
        addBox("head", [-0.285, 2.12, 0.02], [0.06, 0.16, 0.12], colors.hair);
        addBox("head", [0.285, 2.12, 0.02], [0.06, 0.16, 0.12], colors.hair);
    }
    addBox("head", [-0.13, 1.97, 0.255], [0.11, 0.075, 0.035], colors.eyeWhite);
    addBox("head", [0.13, 1.97, 0.255], [0.11, 0.075, 0.035], colors.eyeWhite);
    addBox("head", [-0.13, 1.965, 0.277], [0.045, 0.055, 0.025], colors.shoes);
    addBox("head", [0.13, 1.965, 0.277], [0.045, 0.055, 0.025], colors.shoes);
    if (eyeBags) {
        addBox("head", [-0.13, 1.89, 0.256], [0.15, 0.07, 0.03], colors.eyeBag);
        addBox("head", [0.13, 1.89, 0.256], [0.15, 0.07, 0.03], colors.eyeBag);
    }
    addBox("head", [-0.13, 2.03, 0.258], [0.13, 0.035, 0.03], colors.hair, -0.12);
    addBox("head", [0.13, 2.03, 0.258], [0.13, 0.035, 0.03], colors.hair, 0.12);
    addBox("head", [0, 1.9, 0.27], [0.085, 0.15, 0.1], colors.skin);
    addBox("head", [0, 1.76, 0.257], zombie ? [0.26, 0.12, 0.03] : [0.2, 0.04, 0.035], zombie ? colors.shirt : colors.shoes);
    if (zombie) {
        addBox("head", [-0.13, 1.97, 0.26], [0.12, 0.085, 0.04], [0.95, 0.88, 0.22]);
        addBox("head", [0.13, 1.97, 0.26], [0.12, 0.085, 0.04], [0.95, 0.88, 0.22]);
    }
    if (mafia) {
        addBox("head", [0, 1.975, 0.285], [0.5, 0.13, 0.05], colors.shoes);
    }
    if (options.boss) {
        addBox("head", [0, 2.36, 0], [1.16, 0.07, 1.02], [0.02, 0.02, 0.025]);
        addBox("head", [0, 2.51, 0], [0.4, 0.26, 0.42], [0.02, 0.02, 0.025]);
        addBox("head", [0, 2.4, 0], [0.48, 0.06, 0.48], colors.gold);
    } else if (options.bandana) {
        addBox("head", [0, 2.27, 0], [0.61, 0.14, 0.57], [0.56, 0.06, 0.05]);
        addBox("head", [0.16, 2.13, -0.3], [0.16, 0.32, 0.07], [0.56, 0.06, 0.05]);
        addBox("head", [0, 2.36, 0], [0.58, 0.16, 0.56], [0.02, 0.02, 0.025]);
    }

    // Arms.
    for (const side of [-1, 1]) {
        const suffix = side === -1 ? "L" : "R";
        addBox(`upperArm${suffix}`, [side * 0.62, 1.33, 0], [0.26, 0.42, 0.28], colors.jacket);
        addBox(`forearm${suffix}`, [side * 0.62, 0.93, 0], [0.24, 0.38, 0.26], colors.jacket);
        addBox(`hand${suffix}`, [side * 0.62, 0.75, 0], [0.24, 0.23, 0.25], colors.skin);
        addBox(`thigh${suffix}`, [side * 0.22, 0.72, 0], [0.31, 0.42, 0.34], colors.pants);
        addBox(`shin${suffix}`, [side * 0.22, 0.33, 0], [0.28, 0.38, 0.31], colors.pants);
        addBox(`foot${suffix}`, [side * 0.22, 0.09, 0.06], [0.34, 0.18, 0.48], colors.shoes);
    }
    if (goldWatch) {
        addBox("forearmR", [0.62, 0.8, 0], [0.29, 0.08, 0.31], colors.gold);
    }

    const mesh = new BABYLON.Mesh(`${name}SkinnedMesh`, scene);
    const vertexData = new BABYLON.VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.colors = colorsData;
    vertexData.normals = normalsSource;
    vertexData.matricesIndices = matricesIndices;
    vertexData.matricesWeights = matricesWeights;
    vertexData.applyToMesh(mesh, false);
    mesh.skeleton = skeleton;
    mesh.numBoneInfluencers = 4;
    mesh.material = getRiggedMaterial(scene);
    mesh.parent = root;
    mesh.isPickable = false;

    // Rest local transforms for bones (name -> translation).
    const restPositions = {};
    for (const def of BONE_DEFS) {
        restPositions[def.name] = new BABYLON.Vector3(def.position[0], def.position[1], def.position[2]);
    }

    const animator = createRiggedAnimator({ scene, skeleton, bones, restPositions, options });

    return {
        root,
        mesh,
        skeleton,
        bones,
        controller: animator,
        isRigged: true,
        isTweaker: Boolean(options.tweaker),
    };
}

function createRiggedAnimator({ scene, skeleton, bones, restPositions, options }) {
    const eulerPose = {};
    for (const def of BONE_DEFS) {
        eulerPose[def.name] = { x: 0, y: 0, z: 0 };
    }
    let phase = options.tweaker ? Math.random() * Math.PI * 2 : 0;
    let flinch = 0;
    let crouchBlend = 0;
    let aimBlend = 0;
    let moveBlend = 0;
    let walkPhase = Math.random() * Math.PI * 2;
    let recoil = 0;

    function resetPose() {
        for (const name in eulerPose) {
            eulerPose[name].x = 0;
            eulerPose[name].y = 0;
            eulerPose[name].z = 0;
        }
    }

    function add(name, x, y, z) {
        const pose = eulerPose[name];
        if (!pose) return;
        pose.x += x;
        pose.y += y;
        pose.z += z;
    }

    function applyPose(hipsOffsetY = 0) {
        const quat = new BABYLON.Quaternion();
        for (const def of BONE_DEFS) {
            const bone = bones[def.name];
            if (!bone) continue;
            const pose = eulerPose[def.name];
            BABYLON.Quaternion.RotationYawPitchRollToRef(pose.y, pose.x, pose.z, quat);
            bone.setRotationQuaternion(quat);
            if (def.name === "hips") {
                const rest = restPositions.hips;
                bone.setPosition(new BABYLON.Vector3(rest.x, rest.y + hipsOffsetY, rest.z));
            }
        }
        skeleton.markAsDirty?.();
    }

    return {
        get phase() {
            return phase;
        },
        updateTweaker(dt, { time, seed, cheerTime, reduce = 0 }) {
            resetPose();
            const cheat = cheerTime > 0 ? 1 : 0;
            if (cheat) {
                add("hips", 0, 0, 0);
                add("spine", -0.05 + Math.sin(time * 15) * 0.08, Math.sin(time * 9 + seed) * 0.12, Math.sin(time * 14 + seed) * 0.1);
                add("chest", -0.06 + Math.sin(time * 16) * 0.06, Math.sin(time * 10 + seed) * 0.1, 0);
                add("head", -0.1, Math.sin(time * 19 + seed) * 0.18, Math.sin(time * 22 + seed) * 0.1);
                add("upperArmL", -2.08 + Math.sin(time * 18) * 0.35, 0, -0.42 + Math.sin(time * 12) * 0.2);
                add("upperArmR", -2.08 - Math.sin(time * 17) * 0.35, 0, 0.42 - Math.sin(time * 12) * 0.2);
                add("forearmL", -0.45 + Math.sin(time * 17 + seed) * 0.25, 0, 0);
                add("forearmR", -0.45 - Math.sin(time * 16 + seed) * 0.25, 0, 0);
                add("thighL", Math.sin(time * 13) * 0.22, 0, -0.1);
                add("thighR", -Math.sin(time * 13) * 0.22, 0, 0.1);
                add("shinL", Math.max(0, Math.sin(time * 13)) * 0.4, 0, 0);
                add("shinR", Math.max(0, -Math.sin(time * 13)) * 0.4, 0, 0);
                applyPose(Math.abs(Math.sin(time * 13)) * 0.16);
                return;
            }
            const jitter = Math.sin(time * 17 + seed) * 0.022 + Math.sin(time * 29 + seed * 1.7) * 0.01;
            add("spine", 0.07 + jitter + Math.sin(time * 6 + seed) * 0.035, 0, Math.sin(time * 23 + seed) * 0.03);
            add("chest", 0.03 + Math.sin(time * 7.5 + seed) * 0.025, Math.sin(time * 4 + seed) * 0.05, Math.sin(time * 21 + seed) * 0.025);
            add("neck", Math.sin(time * 13 + seed) * 0.035, Math.sin(time * 4.2 + seed) * 0.25, Math.sin(time * 22 + seed) * 0.04);
            add("head", 0.04 + Math.sin(time * 13 + seed) * 0.07, Math.sin(time * 4.2 + seed) * 0.22 + Math.sin(time * 21 + seed) * 0.04, Math.sin(time * 22 + seed) * 0.11 + Math.sin(time * 35 + seed) * 0.04);
            add("upperArmL", -0.48 + Math.sin(time * 9 + seed) * 0.28, 0, -0.25 + Math.sin(time * 17 + seed) * 0.14);
            add("forearmL", -0.5 + Math.sin(time * 11 + seed) * 0.22, 0, 0);
            add("upperArmR", -0.6 + Math.sin(time * 11 + seed * 1.3) * 0.33, 0, 0.24 + Math.cos(time * 19 + seed) * 0.15);
            add("forearmR", -0.62 + Math.sin(time * 12 + seed * 1.4) * 0.26, 0, 0);
            add("thighL", Math.sin(time * 14 + seed) * 0.05, 0, 0);
            add("thighR", Math.max(0, Math.sin(time * 6.5 + seed)) * 0.2 + Math.sin(time * 16 + seed) * 0.04, 0, 0);
            add("shinR", Math.max(0, Math.sin(time * 6.5 + seed)) * 0.12, 0, 0);
            applyPose(Math.abs(Math.sin(time * 9 + seed)) * 0.025 - flinch * 0.05);
        },
        kickRecoil() {
            recoil = 1;
        },
        updateLocomotion(dt, moveAmount, holdRifle = false, grounded = true) {
            resetPose();
            moveBlend += (Math.min(1, moveAmount) - moveBlend) * (1 - Math.exp(-10 * dt));
            walkPhase += dt * (2.2 + moveBlend * 9.2);
            if (!grounded) {
                add("thighL", -0.5, 0, 0);
                add("thighR", 0.25, 0, 0);
                add("shinL", 0.7, 0, 0);
                add("shinR", 0.5, 0, 0);
                add("upperArmL", -0.8, 0, -0.2);
                add("upperArmR", -0.8, 0, 0.2);
            } else {
                const stride = Math.sin(walkPhase) * moveBlend;
                const counter = Math.sin(walkPhase + Math.PI) * moveBlend;
                add("spine", -0.07 * moveBlend, counter * 0.06, 0);
                add("chest", 0, stride * 0.08, 0);
                add("thighL", counter * 0.58, 0, 0);
                add("thighR", stride * 0.58, 0, 0);
                add("shinL", Math.max(0, -stride) * 0.95, 0, 0);
                add("shinR", Math.max(0, -counter) * 0.95, 0, 0);
                add("footL", -Math.max(0, counter) * 0.25, 0, 0);
                add("footR", -Math.max(0, stride) * 0.25, 0, 0);
                add("upperArmL", -stride * 0.55, 0, -0.05);
                add("upperArmR", -counter * 0.55, 0, 0.05);
                add("forearmL", -0.28 - Math.max(0, stride) * 0.3, 0, 0);
                add("forearmR", -0.28 - Math.max(0, counter) * 0.3, 0, 0);
            }
            if (holdRifle) {
                recoil *= Math.exp(-13 * dt);
                if (recoil < 0.001) recoil = 0;
                const sway = Math.sin(walkPhase) * moveBlend * 0.04;
                add("upperArmR", -0.92 - recoil * 0.16, 0, -0.3);
                add("forearmR", -0.86 - recoil * 0.12, 0, 0);
                add("handR", -0.2, 0, 0);
                add("upperArmL", -0.86 + sway, 0, 0.46);
                add("forearmL", -1.08 + sway, 0, -0.28);
                add("handL", -0.12, 0, -0.2);
                add("chest", -0.04 - recoil * 0.06, 0, 0);
                add("spine", 0.02, 0, 0);
            }
            if (flinch > 0.001) {
                flinch = Math.max(0, flinch - dt * 3.5);
                const amount = Math.sin(flinch * 3.5) * 0.2;
                add("spine", -amount * 0.8, 0, 0);
                add("head", -amount * 0.5, 0, 0);
            }
            applyPose(0);
        },
        applyWindup() {
            resetPose();
            add("spine", -0.32, 0, 0);
            add("chest", -0.12, 0, 0);
            add("upperArmL", -2.0, 0, -0.25);
            add("upperArmR", -2.0, 0, 0.25);
            add("forearmL", -0.35, 0, 0);
            add("forearmR", -0.35, 0, 0);
            add("thighL", 0.16, 0, 0);
            add("thighR", -0.16, 0, 0);
            applyPose(0);
        },
        applyChargeRecover() {
            resetPose();
            add("spine", 0.25, 0, 0);
            add("chest", 0.15, 0, 0);
            add("upperArmL", 0.4, 0, -0.1);
            add("upperArmR", 0.4, 0, 0.1);
            add("forearmL", -0.3, 0, 0);
            add("forearmR", -0.3, 0, 0);
            applyPose(0);
        },
        setLocomotion(moveAmount, dt, grounded = true) {
            moveBlend += (Math.min(1, moveAmount) - moveBlend) * (1 - Math.exp(-10 * dt));
            walkPhase += dt * (2.2 + moveBlend * 9.2);
            if (!grounded) {
                add("thighL", -0.5, 0, 0);
                add("thighR", 0.25, 0, 0);
                add("shinL", 0.7, 0, 0);
                add("shinR", 0.5, 0, 0);
                add("upperArmL", -0.8, 0, -0.2);
                add("upperArmR", -0.8, 0, 0.2);
                return;
            }
            const stride = Math.sin(walkPhase) * moveBlend;
            const counter = Math.sin(walkPhase + Math.PI) * moveBlend;
            add("spine", -0.07 * moveBlend, counter * 0.06, 0);
            add("chest", 0, stride * 0.08, 0);
            add("thighL", counter * 0.58, 0, 0);
            add("thighR", stride * 0.58, 0, 0);
            add("shinL", Math.max(0, -stride) * 0.95, 0, 0);
            add("shinR", Math.max(0, -counter) * 0.95, 0, 0);
            add("footL", -Math.max(0, counter) * 0.25, 0, 0);
            add("footR", -Math.max(0, stride) * 0.25, 0, 0);
            add("upperArmL", -stride * 0.55, 0, -0.05);
            add("upperArmR", -counter * 0.55, 0, 0.05);
            add("forearmL", -0.28 - Math.max(0, stride) * 0.3, 0, 0);
            add("forearmR", -0.28 - Math.max(0, counter) * 0.3, 0, 0);
        },
        setAim(aiming, pitch, recoilAmount, crouch, dt) {
            aimBlend += ((aiming ? 1 : 0) - aimBlend) * (1 - Math.exp(-14 * dt));
            crouchBlend += ((crouch ? 1 : 0) - crouchBlend) * (1 - Math.exp(-12 * dt));
            recoil = Math.max(recoilAmount, recoil * Math.exp(-14 * dt));
            const aim = aimBlend;
            if (aim > 0.001) {
                add("spine", 0.02 * aim - pitch * 0.1 * aim, 0, 0);
                add("chest", -0.04 * aim + pitch * 0.1 * aim - recoil * 0.04, 0, 0);
                add("head", -pitch * 0.35 * aim, 0, 0);
                add("upperArmR", -1.15 * aim - pitch * 0.35 * aim - recoil * 0.12, 0, -0.16 * aim);
                add("forearmR", -0.55 * aim - pitch * 0.2 * aim - recoil * 0.1, 0, 0);
                add("handR", -0.12 * aim, 0, 0);
                add("upperArmL", -1.02 * aim - pitch * 0.3 * aim - recoil * 0.07, 0, 0.34 * aim);
                add("forearmL", -0.48 * aim, 0, -0.25 * aim);
                add("handL", -0.08 * aim, 0, -0.2 * aim);
            }
            if (crouchBlend > 0.001) {
                add("thighL", -0.85 * crouchBlend, 0, -0.1 * crouchBlend);
                add("thighR", -0.85 * crouchBlend, 0, 0.1 * crouchBlend);
                add("shinL", 1.25 * crouchBlend, 0, 0);
                add("shinR", 1.25 * crouchBlend, 0, 0);
                add("footL", -0.35 * crouchBlend, 0, 0);
                add("footR", -0.35 * crouchBlend, 0, 0);
                add("spine", 0.18 * crouchBlend, 0, 0);
            }
        },
        applyFlinch(amount) {
            flinch = Math.max(flinch, amount);
            add("spine", -0.22 * amount, 0, Math.sin(amount * 45) * 0.12);
            add("head", -0.16 * amount, 0, -Math.sin(amount * 40) * 0.1);
        },
        applyRagdoll(fall, time, limbPhase, settle) {
            resetPose();
            const flail = Math.sin(time * 13 + limbPhase) * settle;
            const flail2 = Math.cos(time * 11 + limbPhase * 1.7) * settle;
            add("spine", -0.1 * fall + flail * 0.12, 0, flail2 * 0.1);
            add("chest", -0.08 * fall, 0, flail2 * 0.08);
            add("head", -0.2 * fall, 0, -flail2 * 0.2);
            add("upperArmL", -0.35 * fall + flail * 0.85, 0, -0.78 * fall - flail2 * 0.42);
            add("upperArmR", -0.25 * fall - flail * 0.8, 0, 0.86 * fall + flail2 * 0.46);
            add("forearmL", -0.35 * fall + flail * 0.4, 0, 0);
            add("forearmR", -0.3 * fall - flail * 0.35, 0, 0);
            add("thighL", 0.3 * fall + flail * 0.5, 0, -0.2 * fall);
            add("thighR", -0.24 * fall - flail * 0.45, 0, 0.2 * fall);
            add("shinL", 0.28 * fall, 0, 0);
            add("shinR", -0.22 * fall, 0, 0);
            applyPose(0);
        },
        flushPose(hipsOffsetY = 0) {
            applyPose(hipsOffsetY);
        },
        reset() {
            flinch = 0;
            crouchBlend = 0;
            aimBlend = 0;
            moveBlend = 0;
            resetPose();
            applyPose(0);
        },
        add,
        resetPose,
    };
}

export function createRiggedRagdoll(model) {
    const scene = model?.mesh?.getScene?.();
    if (!scene || !scene.getPhysicsEngine?.() || typeof BABYLON.Ragdoll !== "function") {
        return null;
    }

    const BALL = BABYLON.PhysicsConstraintType?.BALL_AND_SOCKET ?? 1;
    const Y = BABYLON.Axis?.Y ?? new BABYLON.Vector3(0, 1, 0);
    const config = [
        { bone: "hips", width: 0.68, height: 0.36, depth: 0.42, mass: 6, joint: BALL },
        { bone: "spine", width: 0.66, height: 0.32, depth: 0.38, mass: 3, joint: BALL, boxOffset: 0.02, boneOffsetAxis: Y },
        { bone: "chest", width: 0.78, height: 0.46, depth: 0.42, mass: 4, joint: BALL, boxOffset: 0.04, boneOffsetAxis: Y },
        { bone: "neck", width: 0.22, height: 0.18, depth: 0.2, mass: 0.8, joint: BALL },
        { bone: "head", width: 0.55, height: 0.68, depth: 0.52, mass: 1.8, joint: BALL, boxOffset: 0.18, boneOffsetAxis: Y },
        { bone: "upperArmL", width: 0.24, height: 0.44, depth: 0.27, mass: 0.8, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "forearmL", width: 0.23, height: 0.4, depth: 0.25, mass: 0.7, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "handL", width: 0.23, height: 0.24, depth: 0.24, mass: 0.4, joint: BALL, boxOffset: -0.01, boneOffsetAxis: Y },
        { bone: "upperArmR", width: 0.24, height: 0.44, depth: 0.27, mass: 0.8, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "forearmR", width: 0.23, height: 0.4, depth: 0.25, mass: 0.7, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "handR", width: 0.23, height: 0.24, depth: 0.24, mass: 0.4, joint: BALL, boxOffset: -0.01, boneOffsetAxis: Y },
        { bone: "thighL", width: 0.31, height: 0.44, depth: 0.33, mass: 1.2, joint: BALL, boxOffset: -0.2, boneOffsetAxis: Y },
        { bone: "shinL", width: 0.28, height: 0.4, depth: 0.3, mass: 1, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "footL", width: 0.33, height: 0.18, depth: 0.46, mass: 0.6, joint: BALL, boxOffset: -0.03, boneOffsetAxis: Y },
        { bone: "thighR", width: 0.31, height: 0.44, depth: 0.33, mass: 1.2, joint: BALL, boxOffset: -0.2, boneOffsetAxis: Y },
        { bone: "shinR", width: 0.28, height: 0.4, depth: 0.3, mass: 1, joint: BALL, boxOffset: -0.19, boneOffsetAxis: Y },
        { bone: "footR", width: 0.33, height: 0.18, depth: 0.46, mass: 0.6, joint: BALL, boxOffset: -0.03, boneOffsetAxis: Y },
    ];

    try {
        const ragdoll = new BABYLON.Ragdoll(model.skeleton, model.mesh, config);
        model.ragdoll = ragdoll;
        return ragdoll;
    } catch (error) {
        console.warn("Havok ragdoll creation failed; using procedural fallback.", error);
        return null;
    }
}

export function disposeRiggedRagdoll(model) {
    if (model?.ragdoll) {
        model.ragdoll.dispose();
        model.ragdoll = null;
    }
}
