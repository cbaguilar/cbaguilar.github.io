import { getRiggedBodyTemplate } from "./riggedBodyMesh.js";

const BONE_DEFS = [
    { name: "hips", parent: null, position: [0, 0.95, 0] },
    { name: "spine", parent: "hips", position: [0, 0.23, 0] },
    { name: "chest", parent: "spine", position: [0, 0.24, 0] },
    { name: "neck", parent: "chest", position: [0, 0.24, 0] },
    { name: "head", parent: "neck", position: [0, 0.14, 0] },
    { name: "upperArmL", parent: "chest", position: [-0.52, 0.1, 0] },
    { name: "forearmL", parent: "upperArmL", position: [0, -0.4, 0] },
    { name: "handL", parent: "forearmL", position: [0, -0.36, 0] },
    { name: "upperArmR", parent: "chest", position: [0.52, 0.1, 0] },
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
        sharedMaterial.twoSidedLighting = true;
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
    const military = Boolean(options.military);
    const zombie = Boolean(options.zombie);
    const idleStyle = options.idleStyle ?? (mafia ? "mafia" : military ? "military" : "default");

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
    const indices = [];
    const colorsData = [];
    const matricesIndices = [];
    const matricesWeights = [];
    let vertexCursor = 0;

    const BONE_INDEX = {};
    for (let i = 0; i < BONE_DEFS.length; i += 1) {
        BONE_INDEX[BONE_DEFS[i].name] = i;
    }

    function pushVertex(boneIndex, x, y, z, color) {
        positions.push(x, y, z);
        colorsData.push(color[0], color[1], color[2], 1);
        matricesIndices.push(boneIndex, 0, 0, 0);
        matricesWeights.push(1, 0, 0, 0);
        return vertexCursor++;
    }

    function addLoft(boneName, center, sections, color, radial = 10) {
        const boneIndex = BONE_INDEX[boneName] ?? 0;
        const [cx, cy, cz] = center;
        const rings = [];
        for (const section of sections) {
            const ring = [];
            for (let i = 0; i < radial; i += 1) {
                const angle = (i / radial) * Math.PI * 2;
                ring.push(pushVertex(
                    boneIndex,
                    cx + Math.cos(angle) * section.rx,
                    cy + section.y,
                    cz + Math.sin(angle) * section.rz,
                    section.color ?? color,
                ));
            }
            rings.push(ring);
        }
        for (let r = 0; r < rings.length - 1; r += 1) {
            const a = rings[r];
            const b = rings[r + 1];
            for (let i = 0; i < radial; i += 1) {
                const j = (i + 1) % radial;
                indices.push(a[i], a[j], b[j], a[i], b[j], b[i]);
            }
        }
        const bottom = sections[0];
        const top = sections[sections.length - 1];
        const bottomCenter = pushVertex(boneIndex, cx, cy + bottom.y, cz, bottom.color ?? color);
        const topCenter = pushVertex(boneIndex, cx, cy + top.y, cz, top.color ?? color);
        for (let i = 0; i < radial; i += 1) {
            const j = (i + 1) % radial;
            indices.push(bottomCenter, rings[0][j], rings[0][i]);
            indices.push(topCenter, rings[rings.length - 1][i], rings[rings.length - 1][j]);
        }
    }

    function addEllipsoid(boneName, center, radii, color, segments = 12, rings = 7) {
        const boneIndex = BONE_INDEX[boneName] ?? 0;
        const [cx, cy, cz] = center;
        const [rx, ry, rz] = radii;
        const ringStart = vertexCursor;
        for (let r = 1; r < rings; r += 1) {
            const phi = (r / rings) * Math.PI;
            const sinPhi = Math.sin(phi);
            const y = cy + Math.cos(phi) * ry;
            for (let s = 0; s < segments; s += 1) {
                const theta = (s / segments) * Math.PI * 2;
                pushVertex(
                    boneIndex,
                    cx + Math.cos(theta) * rx * sinPhi,
                    y,
                    cz + Math.sin(theta) * rz * sinPhi,
                    color,
                );
            }
        }
        const top = pushVertex(boneIndex, cx, cy + ry, cz, color);
        const bottom = pushVertex(boneIndex, cx, cy - ry, cz, color);
        for (let s = 0; s < segments; s += 1) {
            const next = (s + 1) % segments;
            indices.push(top, ringStart + s, ringStart + next);
            const bottomRing = ringStart + (rings - 2) * segments;
            indices.push(bottom, bottomRing + next, bottomRing + s);
        }
        for (let r = 0; r < rings - 2; r += 1) {
            const a = ringStart + r * segments;
            const b = a + segments;
            for (let s = 0; s < segments; s += 1) {
                const next = (s + 1) % segments;
                indices.push(a + s, b + s, b + next, a + s, b + next, a + next);
            }
        }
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
            [0, 1, 2, 3], [5, 4, 7, 6],
            [4, 0, 3, 7], [1, 5, 6, 2],
            [3, 2, 6, 7], [4, 5, 1, 0],
        ];
        const boneIndex = BONE_INDEX[boneName] ?? 0;
        for (const face of faces) {
            const base = vertexCursor;
            for (const cornerIndex of face) {
                const corner = corners[cornerIndex];
                const rx = corner[0] * cos - corner[1] * sin;
                const ry = corner[0] * sin + corner[1] * cos;
                pushVertex(boneIndex, cx + rx, cy + ry, cz + corner[2], color);
            }
            indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
        }
    }

    // Continuous body mesh generated with surface nets, skinned to the 17-bone rig.
    const template = getRiggedBodyTemplate();
    for (let v = 0; v < template.vertexCount; v += 1) {
        const px = template.positions[v * 3];
        const py = template.positions[v * 3 + 1];
        const pz = template.positions[v * 3 + 2];
        const region = template.regions[v];
        let color;
        if (region === "hair") {
            color = colors.hair;
        } else if (region === "head" || region === "neck" || region === "handL" || region === "handR") {
            color = colors.skin;
        } else if (region === "foot") {
            color = colors.shoes;
        } else if (region === "legL" || region === "legR") {
            color = colors.pants;
        } else if (region === "armL" || region === "armR") {
            color = colors.jacket;
        } else if (py < 0.86) {
            color = colors.pants;
        } else if ((formal || mafia || options.tweaker) && py < 1.04) {
            color = colors.jacketDark;
        } else {
            color = colors.jacket;
        }
        pushVertex(template.matricesIndices[v * 4], px, py, pz, color);
        const indexOffset = matricesIndices.length - 4;
        matricesIndices[indexOffset] = template.matricesIndices[v * 4];
        matricesIndices[indexOffset + 1] = template.matricesIndices[v * 4 + 1];
        matricesIndices[indexOffset + 2] = template.matricesIndices[v * 4 + 2];
        matricesIndices[indexOffset + 3] = 0;
        matricesWeights[indexOffset] = template.matricesWeights[v * 4];
        matricesWeights[indexOffset + 1] = template.matricesWeights[v * 4 + 1];
        matricesWeights[indexOffset + 2] = template.matricesWeights[v * 4 + 2];
        matricesWeights[indexOffset + 3] = 0;
    }
    for (const index of template.indices) {
        indices.push(index);
    }

    // Clothing and face details layered onto the continuous body.
    if (formal) {
        addBox("chest", [0, 1.38, 0.222], [0.3, 0.45, 0.032], colors.shirt);
        addBox("chest", [-0.105, 1.59, 0.202], [0.13, 0.125, 0.055], colors.shirt);
        addBox("chest", [0.105, 1.59, 0.202], [0.13, 0.125, 0.055], colors.shirt);
        addBox("chest", [0, 1.38, 0.24], [0.075, 0.42, 0.04], colors.tie, tieTilt);
        addBox("chest", [0, 1.585, 0.225], [0.115, 0.09, 0.05], colors.tie);
        addBox("chest", [-0.15, 1.44, 0.226], [0.105, 0.41, 0.032], colors.jacketDark, -0.2);
        addBox("chest", [0.15, 1.44, 0.226], [0.105, 0.41, 0.032], colors.jacketDark, 0.2);
        addBox("chest", [0.215, 1.53, 0.215], [0.11, 0.05, 0.028], colors.tie);
    } else if (mafia) {
        addBox("chest", [0, 1.42, 0.222], [0.24, 0.41, 0.032], colors.shirt);
    }
    if (goldChain) {
        addLoft("chest", [0, 0, 0], [
            { y: 1.55, rx: 0.16, rz: 0.21 },
            { y: 1.6, rx: 0.17, rz: 0.215 },
            { y: 1.63, rx: 0.15, rz: 0.2 },
        ], colors.gold, 12);
    }
    if (mafia) {
        addEllipsoid("chest", [0, 1.44, 0.228], [0.06, 0.085, 0.032], colors.gold, 8, 5);
    }
    if (military) {
        const vestColor = colors.vest ?? [0.11, 0.13, 0.09];
        const pouchColor = [0.085, 0.1, 0.07];
        addLoft("chest", [0, 0, 0], [
            { y: 1.3, rx: 0.332, rz: 0.224 },
            { y: 1.44, rx: 0.352, rz: 0.236 },
            { y: 1.58, rx: 0.322, rz: 0.214 },
        ], vestColor, 14);
        addBox("chest", [-0.14, 1.38, 0.224], [0.11, 0.13, 0.045], pouchColor);
        addBox("chest", [0, 1.38, 0.228], [0.11, 0.13, 0.045], pouchColor);
        addBox("chest", [0.14, 1.38, 0.224], [0.11, 0.13, 0.045], pouchColor);
        addBox("chest", [0, 1.53, 0.218], [0.3, 0.07, 0.035], [0.14, 0.16, 0.11]);
        addBox("chest", [-0.18, 1.54, 0.202], [0.07, 0.1, 0.04], pouchColor);
        addBox("chest", [0.18, 1.54, 0.202], [0.07, 0.1, 0.04], pouchColor);
    }

    // Face details sit on the front of the continuous head.
    addBox("head", [-0.105, 1.995, 0.238], [0.095, 0.068, 0.032], colors.eyeWhite);
    addBox("head", [0.105, 1.995, 0.238], [0.095, 0.068, 0.032], colors.eyeWhite);
    addBox("head", [-0.105, 1.99, 0.257], [0.04, 0.048, 0.022], colors.shoes);
    addBox("head", [0.105, 1.99, 0.257], [0.04, 0.048, 0.022], colors.shoes);
    if (eyeBags) {
        addBox("head", [-0.105, 1.92, 0.24], [0.13, 0.062, 0.026], colors.eyeBag);
        addBox("head", [0.105, 1.92, 0.24], [0.13, 0.062, 0.026], colors.eyeBag);
    }
    addBox("head", [-0.105, 2.055, 0.24], [0.11, 0.03, 0.028], colors.hair, -0.12);
    addBox("head", [0.105, 2.055, 0.24], [0.11, 0.03, 0.028], colors.hair, 0.12);
    addEllipsoid("head", [0, 1.94, 0.252], [0.04, 0.066, 0.045], colors.skin, 8, 5);
    addBox("head", [0, 1.81, 0.203], zombie ? [0.23, 0.105, 0.03] : [0.175, 0.036, 0.032], zombie ? colors.shirt : colors.shoes);
    if (zombie) {
        addEllipsoid("head", [-0.105, 1.995, 0.238], [0.055, 0.04, 0.026], [0.95, 0.88, 0.22], 8, 5);
        addEllipsoid("head", [0.105, 1.995, 0.238], [0.055, 0.04, 0.026], [0.95, 0.88, 0.22], 8, 5);
    }
    if (messyHair) {
        addBox("head", [-0.15, 2.31, 0.07], [0.15, 0.09, 0.09], colors.hair);
        addBox("head", [0.1, 2.29, -0.07], [0.09, 0.13, 0.08], colors.hair);
        addBox("head", [-0.235, 2.1, 0.02], [0.05, 0.14, 0.1], colors.hair);
        addBox("head", [0.235, 2.1, 0.02], [0.05, 0.14, 0.1], colors.hair);
    }
    if (mafia) {
        addBox("head", [0, 2.0, 0.252], [0.42, 0.115, 0.045], colors.shoes);
    }
    if (options.boss) {
        addLoft("head", [0, 0, 0], [
            { y: 2.35, rx: 0.52, rz: 0.45 },
            { y: 2.41, rx: 0.52, rz: 0.45 },
        ], [0.02, 0.02, 0.025], 18);
        addLoft("head", [0, 0, 0], [
            { y: 2.4, rx: 0.19, rz: 0.19 },
            { y: 2.64, rx: 0.16, rz: 0.16 },
        ], [0.02, 0.02, 0.025], 14);
        addLoft("head", [0, 0, 0], [
            { y: 2.42, rx: 0.215, rz: 0.215 },
            { y: 2.47, rx: 0.215, rz: 0.215 },
        ], colors.gold, 14);
    } else if (options.bandana) {
        addLoft("head", [0, 0, 0], [
            { y: 2.21, rx: 0.262, rz: 0.238 },
            { y: 2.34, rx: 0.266, rz: 0.242 },
            { y: 2.42, rx: 0.21, rz: 0.19 },
        ], [0.02, 0.02, 0.025], 12);
        addLoft("head", [0, 0, 0], [
            { y: 2.21, rx: 0.268, rz: 0.242 },
            { y: 2.31, rx: 0.268, rz: 0.242 },
        ], [0.56, 0.06, 0.05], 12);
        addBox("head", [0.14, 2.12, -0.265], [0.13, 0.27, 0.055], [0.56, 0.06, 0.05]);
    }
    if (military) {
        const helmetColor = colors.helmet ?? [0.2, 0.24, 0.15];
        const helmetRim = [helmetColor[0] * 0.7, helmetColor[1] * 0.7, helmetColor[2] * 0.7];
        addLoft("head", [0, 0, 0], [
            { y: 2.045, rx: 0.264, rz: 0.254 },
            { y: 2.07, rx: 0.274, rz: 0.264 },
            { y: 2.11, rx: 0.268, rz: 0.258 },
            { y: 2.22, rx: 0.258, rz: 0.25 },
            { y: 2.33, rx: 0.215, rz: 0.208 },
            { y: 2.39, rx: 0.12, rz: 0.115 },
        ], helmetColor, 16);
        addLoft("head", [0, 0, 0], [
            { y: 2.045, rx: 0.272, rz: 0.262 },
            { y: 2.065, rx: 0.276, rz: 0.266 },
        ], helmetRim, 16);
        addBox("head", [-0.205, 1.91, 0.02], [0.032, 0.18, 0.06], helmetRim);
        addBox("head", [0.205, 1.91, 0.02], [0.032, 0.18, 0.06], helmetRim);
    }
    if (goldWatch) {
        addLoft("forearmR", [0.535, 0, 0], [
            { y: 0.79, rx: 0.108, rz: 0.12 },
            { y: 0.86, rx: 0.108, rz: 0.12 },
        ], colors.gold, 12);
    }
    if (options.hat) {
        const hatColor = colors.hat ?? [0.48, 0.28, 0.11];
        addLoft("head", [0, 0, 0], [
            { y: 2.29, rx: 0.39, rz: 0.35 },
            { y: 2.36, rx: 0.365, rz: 0.325 },
        ], hatColor, 18);
        addLoft("head", [0, 0, 0], [
            { y: 2.335, rx: 0.205, rz: 0.195 },
            { y: 2.43, rx: 0.19, rz: 0.18 },
            { y: 2.53, rx: 0.16, rz: 0.15 },
        ], hatColor, 14);
    }

    const mesh = new BABYLON.Mesh(`${name}SkinnedMesh`, scene);
    const vertexData = new BABYLON.VertexData();
    vertexData.positions = positions;
    vertexData.indices = indices;
    vertexData.colors = colorsData;
    const computedNormals = [];
    BABYLON.VertexData.ComputeNormals(positions, indices, computedNormals);
    vertexData.normals = computedNormals;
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

    const animator = createRiggedAnimator({ scene, skeleton, bones, restPositions, options, idleStyle });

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

function createRiggedAnimator({ scene, skeleton, bones, restPositions, options, idleStyle = "default" }) {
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
    let idleTime = Math.random() * 6;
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
        get idlePhase() {
            return idleTime;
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
        updateLocomotion(dt, moveAmount, holdRifle = false, grounded = true, focused = false) {
            resetPose();
            moveBlend += (Math.min(1, moveAmount) - moveBlend) * (1 - Math.exp(-10 * dt));
            walkPhase += dt * (2.2 + moveBlend * 9.2);
            idleTime += dt;
            const idleWeight = Math.max(0, 1 - moveBlend * 1.3) * (grounded ? 1 : 0);
            const calm = focused ? 0.22 : 1;
            const breathe = Math.sin(idleTime * 1.55);
            const sway = Math.sin(idleTime * 0.7);
            const micro = Math.sin(idleTime * 0.42 + 1.3);
            let hipsDrop = 0;

            if (idleWeight > 0.001) {
                if (!holdRifle) {
                    add("spine", 0.014 * breathe * idleWeight, sway * 0.022 * idleWeight, sway * 0.02 * idleWeight);
                    add("chest", -0.016 * idleWeight + 0.02 * breathe * idleWeight, micro * 0.025 * idleWeight, 0);
                    add("neck", 0, micro * 0.08 * idleWeight, 0);
                    add("head", breathe * 0.014 * idleWeight, micro * 0.13 * idleWeight, Math.sin(idleTime * 0.55) * 0.025 * idleWeight);
                    add("upperArmL", 0.035 * idleWeight + breathe * 0.012 * idleWeight, 0, -0.05 * idleWeight);
                    add("upperArmR", 0.035 * idleWeight + breathe * 0.012 * idleWeight, 0, 0.05 * idleWeight);
                    add("forearmL", -0.06 * idleWeight, 0, 0);
                    add("forearmR", -0.06 * idleWeight, 0, 0);
                    add("thighL", 0, 0, -0.02 * idleWeight);
                    add("thighR", 0, 0, 0.02 * idleWeight);
                    add("shinL", 0.025 * idleWeight, 0, 0);
                    add("shinR", 0.025 * idleWeight, 0, 0);
                } else if (idleStyle === "mafia") {
                    const weight = Math.sin(idleTime * 0.55);
                    const scan = Math.sin(idleTime * 0.4) * 0.3 + Math.sin(idleTime * 0.17 + 1.1) * 0.12;
                    const gripPulse = Math.pow(Math.max(0, Math.sin(idleTime * 0.37 + 2.2)), 10);
                    const shrug = Math.sin(idleTime * 0.52 + 0.4);
                    add("hips", 0, 0, weight * 0.045 * idleWeight * calm);
                    add("spine", 0.012 * breathe * idleWeight, sway * 0.03 * idleWeight * calm, -weight * 0.05 * idleWeight * calm);
                    add("chest", -0.015 * idleWeight + 0.022 * breathe * idleWeight, micro * 0.04 * idleWeight + gripPulse * 0.05 * idleWeight * calm, weight * 0.028 * idleWeight * calm);
                    add("neck", 0, scan * 0.18 * idleWeight * calm, 0);
                    add("head", 0.015 * breathe * idleWeight + gripPulse * 0.14 * idleWeight * calm, scan * 0.26 * idleWeight * calm, Math.sin(idleTime * 0.5) * 0.045 * idleWeight * calm);
                    add("upperArmL", (0.06 + 0.025 * Math.sin(idleTime * 0.8 + 0.4)) * idleWeight * calm + gripPulse * 0.07 * idleWeight * calm, 0, (-0.025 + shrug * 0.03) * idleWeight * calm);
                    add("upperArmR", (0.045 + 0.02 * Math.sin(idleTime * 0.8)) * idleWeight * calm, 0, (0.02 - shrug * 0.025) * idleWeight * calm);
                    add("forearmL", (-0.02 + shrug * 0.035 + gripPulse * 0.09) * idleWeight * calm, 0, gripPulse * 0.08 * idleWeight * calm);
                    add("forearmR", -0.03 * gripPulse * idleWeight * calm, 0, 0);
                    add("thighL", 0, 0, -0.015 * weight * idleWeight * calm);
                    add("thighR", 0, 0, 0.015 * weight * idleWeight * calm);
                    add("shinL", (Math.max(0, weight) * 0.075 + 0.02) * idleWeight * calm, 0, 0);
                    add("shinR", (Math.max(0, -weight) * 0.075 + 0.02) * idleWeight * calm, 0, 0);
                    hipsDrop = -Math.abs(weight) * 0.012 * idleWeight * calm;
                } else if (idleStyle === "military") {
                    const weight = Math.sin(idleTime * 0.38);
                    const scan = Math.sin(idleTime * 0.33) * 0.24 + Math.sin(idleTime * 0.13 + 2) * 0.06;
                    const shift = Math.sin(idleTime * 0.9);
                    add("hips", 0, 0, weight * 0.025 * idleWeight * calm);
                    add("spine", 0.008 * breathe * idleWeight, sway * 0.015 * idleWeight * calm, -weight * 0.025 * idleWeight * calm);
                    add("chest", -0.012 * idleWeight + 0.018 * breathe * idleWeight, micro * 0.02 * idleWeight, weight * 0.015 * idleWeight * calm);
                    add("neck", 0, scan * 0.16 * idleWeight * calm, 0);
                    add("head", 0.012 * breathe * idleWeight, scan * 0.24 * idleWeight * calm, 0);
                    add("upperArmL", 0.015 * shift * idleWeight * calm, 0, 0);
                    add("upperArmR", 0.015 * shift * idleWeight * calm, 0, 0);
                    add("shinL", 0.02 * idleWeight, 0, 0);
                    add("shinR", 0.02 * idleWeight, 0, 0);
                } else {
                    add("spine", 0.012 * breathe * idleWeight, 0, 0);
                    add("chest", -0.015 * idleWeight + 0.018 * breathe * idleWeight, 0, 0);
                    add("head", breathe * 0.012 * idleWeight, 0, 0);
                }
            }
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
                const rifleSway = Math.sin(walkPhase) * moveBlend * 0.04;
                add("upperArmR", -0.92 - recoil * 0.16, 0, -0.3);
                add("forearmR", -0.86 - recoil * 0.12, 0, 0);
                add("handR", -0.2, 0, 0);
                add("upperArmL", -0.86 + rifleSway, 0, 0.46);
                add("forearmL", -1.08 + rifleSway, 0, -0.28);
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
            applyPose(grounded ? (breathe * 0.006 + sway * 0.004) * idleWeight + hipsDrop : 0);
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
