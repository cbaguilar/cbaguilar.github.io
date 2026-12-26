const BOUNDS = { minX: -1.02, maxX: 1.02, minY: -0.06, maxY: 2.52, minZ: -0.52, maxZ: 0.68 };
const CELL = 0.068;

const BONE_SEGMENTS = [
    { name: "hips", a: [0, 0.84, 0], b: [0, 1.05, 0], r: 0.21 },
    { name: "spine", a: [0, 1.05, 0], b: [0, 1.3, 0], r: 0.21 },
    { name: "chest", a: [0, 1.3, 0], b: [0, 1.56, 0], r: 0.22 },
    { name: "neck", a: [0, 1.6, 0], b: [0, 1.82, 0.01], r: 0.088 },
    { name: "head", a: [0, 1.82, 0.01], b: [0, 2.24, 0], r: 0.24 },
    { name: "upperArmL", a: [-0.52, 1.48, 0], b: [-0.55, 1.14, 0], r: 0.11 },
    { name: "forearmL", a: [-0.55, 1.14, 0], b: [-0.53, 0.78, 0], r: 0.092 },
    { name: "handL", a: [-0.53, 0.78, 0], b: [-0.53, 0.64, 0.01], r: 0.085 },
    { name: "upperArmR", a: [0.52, 1.48, 0], b: [0.55, 1.14, 0], r: 0.11 },
    { name: "forearmR", a: [0.55, 1.14, 0], b: [0.53, 0.78, 0], r: 0.092 },
    { name: "handR", a: [0.53, 0.78, 0], b: [0.53, 0.64, 0.01], r: 0.085 },
    { name: "thighL", a: [-0.2, 0.92, 0], b: [-0.2, 0.52, 0], r: 0.152 },
    { name: "shinL", a: [-0.2, 0.52, 0], b: [-0.19, 0.14, 0], r: 0.115 },
    { name: "footL", a: [-0.19, 0.09, 0], b: [-0.19, 0.085, 0.28], r: 0.1 },
    { name: "thighR", a: [0.2, 0.92, 0], b: [0.2, 0.52, 0], r: 0.152 },
    { name: "shinR", a: [0.2, 0.52, 0], b: [0.19, 0.14, 0], r: 0.115 },
    { name: "footR", a: [0.19, 0.09, 0], b: [0.19, 0.085, 0.28], r: 0.1 },
];

const BONE_INDEX = {};
for (let i = 0; i < BONE_SEGMENTS.length; i += 1) {
    BONE_INDEX[BONE_SEGMENTS[i].name] = i;
}

function clamp01(value) {
    return Math.min(1, Math.max(0, value));
}

function smoothMin(a, b, k = 0.07) {
    const h = clamp01(0.5 + 0.5 * (b - a) / k);
    return b * (1 - h) + a * h - k * h * (1 - h);
}

function sdCapsule(px, py, pz, ax, ay, az, bx, by, bz, radius) {
    const pax = px - ax;
    const pay = py - ay;
    const paz = pz - az;
    const bax = bx - ax;
    const bay = by - ay;
    const baz = bz - az;
    const h = clamp01((pax * bax + pay * bay + paz * baz) / (bax * bax + bay * bay + baz * baz));
    const dx = pax - bax * h;
    const dy = pay - bay * h;
    const dz = paz - baz * h;
    return Math.hypot(dx, dy, dz) - radius;
}

function sdEllipsoid(px, py, pz, cx, cy, cz, rx, ry, rz) {
    const dx = (px - cx) / rx;
    const dy = (py - cy) / ry;
    const dz = (pz - cz) / rz;
    const k0 = Math.hypot(dx, dy, dz);
    return (k0 - 1) * Math.min(rx, ry, rz);
}

function bodySdfs(px, py, pz) {
    const legL = Math.min(
        sdCapsule(px, py, pz, -0.19, 0.94, 0, -0.19, 0.52, 0, 0.148),
        sdCapsule(px, py, pz, -0.19, 0.52, 0, -0.185, 0.14, 0, 0.108),
        sdEllipsoid(px, py, pz, -0.185, 0.082, 0.09, 0.118, 0.09, 0.23),
    );
    const legR = Math.min(
        sdCapsule(px, py, pz, 0.19, 0.94, 0, 0.19, 0.52, 0, 0.148),
        sdCapsule(px, py, pz, 0.19, 0.52, 0, 0.185, 0.14, 0, 0.108),
        sdEllipsoid(px, py, pz, 0.185, 0.082, 0.09, 0.118, 0.09, 0.23),
    );
    const armL = Math.min(
        sdCapsule(px, py, pz, -0.28, 1.58, 0, -0.47, 1.49, 0, 0.114),
        sdCapsule(px, py, pz, -0.52, 1.48, 0, -0.55, 1.14, 0, 0.108),
        sdEllipsoid(px, py, pz, -0.52, 1.31, 0.015, 0.09, 0.148, 0.1),
        sdCapsule(px, py, pz, -0.55, 1.14, 0, -0.53, 0.78, 0, 0.086),
        sdEllipsoid(px, py, pz, -0.54, 1.0, 0.01, 0.076, 0.122, 0.086),
        sdEllipsoid(px, py, pz, -0.53, 0.7, 0.025, 0.082, 0.123, 0.1),
    );
    const armR = Math.min(
        sdCapsule(px, py, pz, 0.28, 1.58, 0, 0.47, 1.49, 0, 0.114),
        sdCapsule(px, py, pz, 0.52, 1.48, 0, 0.55, 1.14, 0, 0.108),
        sdEllipsoid(px, py, pz, 0.52, 1.31, 0.015, 0.09, 0.148, 0.1),
        sdCapsule(px, py, pz, 0.55, 1.14, 0, 0.53, 0.78, 0, 0.086),
        sdEllipsoid(px, py, pz, 0.54, 1.0, 0.01, 0.076, 0.122, 0.086),
        sdEllipsoid(px, py, pz, 0.53, 0.7, 0.025, 0.082, 0.123, 0.1),
    );
    const pelvis = sdEllipsoid(px, py, pz, 0, 0.93, 0, 0.265, 0.22, 0.185);
    const waist = sdEllipsoid(px, py, pz, 0, 1.15, 0, 0.25, 0.235, 0.178);
    const chest = sdEllipsoid(px, py, pz, 0, 1.41, 0, 0.335, 0.265, 0.21);
    const traps = smoothMin(
        sdCapsule(px, py, pz, -0.065, 1.66, 0, -0.31, 1.55, 0, 0.076),
        sdCapsule(px, py, pz, 0.065, 1.66, 0, 0.31, 1.55, 0, 0.076),
        0.04,
    );
    const pecs = smoothMin(
        sdEllipsoid(px, py, pz, -0.13, 1.44, 0.075, 0.145, 0.12, 0.125),
        sdEllipsoid(px, py, pz, 0.13, 1.44, 0.075, 0.145, 0.12, 0.125),
        0.03,
    );
    const abs = sdEllipsoid(px, py, pz, 0, 1.17, 0.06, 0.16, 0.23, 0.13);
    let torso = smoothMin(smoothMin(pelvis, waist, 0.07), chest, 0.07);
    torso = smoothMin(torso, pecs, 0.045);
    torso = smoothMin(torso, abs, 0.05);
    torso = smoothMin(torso, traps, 0.05);
    const neck = sdCapsule(px, py, pz, 0, 1.6, 0.005, 0, 1.84, 0.018, 0.092);
    const head = smoothMin(
        sdEllipsoid(px, py, pz, 0, 1.98, 0.005, 0.235, 0.283, 0.222),
        sdEllipsoid(px, py, pz, 0, 1.85, 0.03, 0.165, 0.128, 0.162),
        0.045,
    );
    const hair = sdEllipsoid(px, py, pz, 0, 2.12, -0.025, 0.25, 0.205, 0.228);
    return { legL, legR, armL, armR, torso, neck, head, hair };
}

function bodySdf(px, py, pz) {
    const s = bodySdfs(px, py, pz);
    let d = smoothMin(s.torso, s.neck, 0.032);
    d = smoothMin(d, s.head, 0.03);
    d = smoothMin(d, s.hair, 0.028);
    d = smoothMin(d, s.armL, 0.045);
    d = smoothMin(d, s.armR, 0.045);
    d = smoothMin(d, s.legL, 0.05);
    d = smoothMin(d, s.legR, 0.05);
    return d;
}

function pointSegmentDistance(px, py, pz, a, b) {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const apx = px - a[0];
    const apy = py - a[1];
    const apz = pz - a[2];
    const h = clamp01((apx * abx + apy * aby + apz * abz) / (abx * abx + aby * aby + abz * abz));
    return Math.hypot(apx - abx * h, apy - aby * h, apz - abz * h);
}

function computeWeights(px, py, pz) {
    const candidates = [];
    for (const segment of BONE_SEGMENTS) {
        const distance = pointSegmentDistance(px, py, pz, segment.a, segment.b);
        const normalized = Math.max(0, distance - segment.r * 0.35);
        candidates.push({ index: BONE_INDEX[segment.name], weight: 1 / Math.pow(normalized + 0.025, 4) });
    }
    candidates.sort((a, b) => b.weight - a.weight);
    const top = candidates.slice(0, 3);
    const total = top.reduce((sum, item) => sum + item.weight, 0) || 1;
    return top.map((item) => ({ index: item.index, weight: item.weight / total }));
}

function classifyRegion(px, py, pz) {
    const s = bodySdfs(px, py, pz);
    let best = "torso";
    let bestValue = s.torso;
    for (const key of ["armL", "armR", "legL", "legR", "head", "neck", "hair"]) {
        if (s[key] < bestValue) {
            bestValue = s[key];
            best = key;
        }
    }
    if (best === "hair" && s.hair > 0.035) {
        return s.head <= s.torso ? "head" : "torso";
    }
    if (best === "armL" || best === "armR") {
        const side = best === "armL" ? -1 : 1;
        const x = side * 0.53;
        const hand = sdEllipsoid(px, py, pz, x, 0.7, 0.025, 0.092, 0.132, 0.11);
        if (hand < 0.025) {
            return best === "armL" ? "handL" : "handR";
        }
    }
    if (best === "legL" || best === "legR") {
        const side = best === "legL" ? -1 : 1;
        const foot = sdEllipsoid(px, py, pz, side * 0.185, 0.082, 0.09, 0.13, 0.1, 0.24);
        if (foot < 0.03) {
            return "foot";
        }
    }
    return best;
}

function buildTemplate() {
    const nx = Math.floor((BOUNDS.maxX - BOUNDS.minX) / CELL) + 1;
    const ny = Math.floor((BOUNDS.maxY - BOUNDS.minY) / CELL) + 1;
    const nz = Math.floor((BOUNDS.maxZ - BOUNDS.minZ) / CELL) + 1;
    const field = new Float32Array(nx * ny * nz);
    const point = (i, j, k) => [
        BOUNDS.minX + i * CELL,
        BOUNDS.minY + j * CELL,
        BOUNDS.minZ + k * CELL,
    ];

    for (let k = 0; k < nz; k += 1) {
        for (let j = 0; j < ny; j += 1) {
            for (let i = 0; i < nx; i += 1) {
                const [x, y, z] = point(i, j, k);
                field[i + nx * (j + ny * k)] = bodySdf(x, y, z);
            }
        }
    }

    const cxn = nx - 1;
    const cyn = ny - 1;
    const czn = nz - 1;
    const cellVertex = new Int32Array(cxn * cyn * czn).fill(-1);
    const positions = [];
    const regions = [];
    const corners = [
        [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
        [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
    ];
    const edges = [
        [0, 1], [2, 3], [4, 5], [6, 7],
        [0, 2], [1, 3], [4, 6], [5, 7],
        [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    const gridValue = (i, j, k) => field[i + nx * (j + ny * k)];
    const cellIndex = (i, j, k) => i + cxn * (j + cyn * k);

    for (let k = 0; k < czn; k += 1) {
        for (let j = 0; j < cyn; j += 1) {
            for (let i = 0; i < cxn; i += 1) {
                const values = corners.map(([dx, dy, dz]) => gridValue(i + dx, j + dy, k + dz));
                let inside = 0;
                for (const value of values) {
                    if (value < 0) inside += 1;
                }
                if (inside === 0 || inside === 8) {
                    continue;
                }
                let sumX = 0;
                let sumY = 0;
                let sumZ = 0;
                let count = 0;
                for (const [a, b] of edges) {
                    const va = values[a];
                    const vb = values[b];
                    if ((va < 0) === (vb < 0)) {
                        continue;
                    }
                    const t = va / (va - vb);
                    const ca = corners[a];
                    const cb = corners[b];
                    const ax = BOUNDS.minX + (i + ca[0]) * CELL;
                    const ay = BOUNDS.minY + (j + ca[1]) * CELL;
                    const az = BOUNDS.minZ + (k + ca[2]) * CELL;
                    const bx = BOUNDS.minX + (i + cb[0]) * CELL;
                    const by = BOUNDS.minY + (j + cb[1]) * CELL;
                    const bz = BOUNDS.minZ + (k + cb[2]) * CELL;
                    sumX += ax + (bx - ax) * t;
                    sumY += ay + (by - ay) * t;
                    sumZ += az + (bz - az) * t;
                    count += 1;
                }
                if (count === 0) continue;
                const index = positions.length / 3;
                const px = sumX / count;
                const py = sumY / count;
                const pz = sumZ / count;
                positions.push(px, py, pz);
                regions.push(classifyRegion(px, py, pz));
                cellVertex[cellIndex(i, j, k)] = index;
            }
        }
    }

    const indices = [];
    const addQuad = (a, b, c, d, flip) => {
        if (a < 0 || b < 0 || c < 0 || d < 0) return;
        if (flip) indices.push(a, c, b, a, d, c);
        else indices.push(a, b, c, a, c, d);
    };
    const cv = (i, j, k) => {
        if (i < 0 || j < 0 || k < 0 || i >= cxn || j >= cyn || k >= czn) return -1;
        return cellVertex[cellIndex(i, j, k)];
    };

    for (let k = 0; k < nz; k += 1) {
        for (let j = 0; j < ny; j += 1) {
            for (let i = 0; i < nx; i += 1) {
                const v0 = gridValue(i, j, k);
                const inside0 = v0 < 0;
                if (i < nx - 1 && j > 0 && k > 0 && j < ny - 1 && k < nz - 1) {
                    const v1 = gridValue(i + 1, j, k);
                    if (inside0 !== (v1 < 0)) {
                        addQuad(
                            cv(i, j - 1, k - 1), cv(i, j, k - 1), cv(i, j, k), cv(i, j - 1, k),
                            !inside0,
                        );
                    }
                }
                if (j < ny - 1 && i > 0 && k > 0 && i < nx - 1 && k < nz - 1) {
                    const v1 = gridValue(i, j + 1, k);
                    if (inside0 !== (v1 < 0)) {
                        addQuad(
                            cv(i - 1, j, k - 1), cv(i - 1, j, k), cv(i, j, k), cv(i, j, k - 1),
                            !inside0,
                        );
                    }
                }
                if (k < nz - 1 && i > 0 && j > 0 && i < nx - 1 && j < ny - 1) {
                    const v1 = gridValue(i, j, k + 1);
                    if (inside0 !== (v1 < 0)) {
                        addQuad(
                            cv(i - 1, j - 1, k), cv(i, j - 1, k), cv(i, j, k), cv(i - 1, j, k),
                            !inside0,
                        );
                    }
                }
            }
        }
    }

    const matricesIndices = [];
    const matricesWeights = [];
    for (let v = 0; v < positions.length / 3; v += 1) {
        const px = positions[v * 3];
        const py = positions[v * 3 + 1];
        const pz = positions[v * 3 + 2];
        const weights = computeWeights(px, py, pz);
        while (weights.length < 3) weights.push({ index: 0, weight: 0 });
        matricesIndices.push(weights[0].index, weights[1].index, weights[2].index, 0);
        matricesWeights.push(weights[0].weight, weights[1].weight, weights[2].weight, 0);
    }

    return {
        positions,
        indices,
        matricesIndices,
        matricesWeights,
        regions,
        vertexCount: positions.length / 3,
    };
}

let cachedTemplate = null;

export function getRiggedBodyTemplate() {
    if (!cachedTemplate) {
        cachedTemplate = buildTemplate();
    }
    return cachedTemplate;
}
