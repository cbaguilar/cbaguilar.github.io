const WORLD_SIZE = 180;
const CHUNK_COUNT = 3;
const CHUNK_SIZE = WORLD_SIZE / CHUNK_COUNT;
const CHUNK_SUBDIVISIONS = 64;

const FLOOR_HALF_WIDTH = 20;
const BANK_WIDTH = 6;
const BANK_HEIGHT = 8.5;
const MAMMOTH_HILL = { x: -45, z: 27, radius: 14.5, height: 7.2 };

/**
 * Center line of the Santa Ana wash. Kept in sync with the river corridor meshes.
 */
export function riverCenterZ(x) {
    return Math.sin(x * 0.055) * 13 + Math.sin(x * 0.12 + 1.7) * 5;
}

/**
 * Creates a 2.5D heightfield for the whole map. The river sits in a wide flat
 * wash with steep banks rising on either side. Gameplay areas (start bowl,
 * airbase, city, trails, traversal course) are flattened to y = 0 so existing
 * object placement and collision keep working.
 */
export function createTerrain(scene) {
    const material = new BABYLON.StandardMaterial("canyonTerrain", scene);
    material.diffuseColor = new BABYLON.Color3(1, 1, 1);
    material.specularColor = new BABYLON.Color3(0.025, 0.025, 0.02);
    material.ambientColor = new BABYLON.Color3(0.3, 0.3, 0.3);
    material.freeze();

    const meshes = [];

    for (let chunkZ = 0; chunkZ < CHUNK_COUNT; chunkZ += 1) {
        for (let chunkX = 0; chunkX < CHUNK_COUNT; chunkX += 1) {
            const originX = -WORLD_SIZE / 2 + chunkX * CHUNK_SIZE;
            const originZ = -WORLD_SIZE / 2 + chunkZ * CHUNK_SIZE;
            const ground = BABYLON.MeshBuilder.CreateGround(
                `canyonChunk${chunkX}_${chunkZ}`,
                { width: CHUNK_SIZE, height: CHUNK_SIZE, subdivisions: CHUNK_SUBDIVISIONS },
                scene,
            );
            ground.position.set(originX + CHUNK_SIZE / 2, 0, originZ + CHUNK_SIZE / 2);

            const positions = ground.getVerticesData(BABYLON.VertexBuffer.PositionKind);
            const indices = ground.getIndices();
            const colors = new Array(positions.length / 3 * 4);

            for (let i = 0; i < positions.length; i += 3) {
                const worldX = positions[i] + ground.position.x;
                const worldZ = positions[i + 2] + ground.position.z;
                const height = terrainHeightAt(worldX, worldZ);
                positions[i + 1] = height;

                const color = terrainColorAt(worldX, worldZ);
                const offset = i / 3 * 4;
                colors[offset] = color.r;
                colors[offset + 1] = color.g;
                colors[offset + 2] = color.b;
                colors[offset + 3] = 1;
            }

            const normals = [];
            BABYLON.VertexData.ComputeNormals(positions, indices, normals);

            ground.setVerticesData(BABYLON.VertexBuffer.PositionKind, positions, false);
            ground.setVerticesData(BABYLON.VertexBuffer.NormalKind, normals, false);
            ground.setVerticesData(BABYLON.VertexBuffer.ColorKind, colors, false);
            ground.material = material;
            ground.useVertexColors = true;
            ground.receiveShadows = false;
            ground.isPickable = true;
            ground.freezeWorldMatrix();
            meshes.push(ground);
        }
    }

    return {
        meshes,
        getHeightAt(x, z) {
            return terrainHeightAt(x, z);
        },
        dispose() {
            for (const mesh of meshes) {
                mesh.dispose();
            }
            material.dispose();
        },
    };
}

export function terrainHeightAt(x, z) {
    const lateral = Math.abs(z - riverCenterZ(x));
    const floorWidth = FLOOR_HALF_WIDTH + Math.sin(x * 0.043 + 0.7) * 3.2;
    const bankWidth = BANK_WIDTH + Math.sin(x * 0.061) * 1.1;
    const bankHeight = BANK_HEIGHT + Math.sin(x * 0.037 + 2.1) * 2.2;

    const wall = bankProfile(lateral, floorWidth, bankWidth);
    const plateau = Math.max(0, rollingNoise(x, z)) * 1.7 + Math.max(0, rollingNoise(x * 2.7, z * 2.7)) * 0.35;
    const height = wall * (bankHeight + plateau) + mammothHillHeight(x, z);

    return height * (1 - flattenMaskAt(x, z));
}

function mammothHillHeight(x, z) {
    const distance = Math.hypot(x - MAMMOTH_HILL.x, z - MAMMOTH_HILL.z);
    if (distance >= MAMMOTH_HILL.radius) {
        return 0;
    }
    const t = 1 - distance / MAMMOTH_HILL.radius;
    const smooth = t * t * (3 - 2 * t);
    return smooth * MAMMOTH_HILL.height;
}

function bankProfile(lateral, floorWidth, bankWidth) {
    const lower = smoothstep(floorWidth, floorWidth + bankWidth * 0.46, lateral);
    const bench = smoothstep(floorWidth + bankWidth * 0.46, floorWidth + bankWidth * 0.64, lateral);
    const upper = smoothstep(floorWidth + bankWidth * 0.64, floorWidth + bankWidth, lateral);
    return clamp01(lower * 0.56 + bench * 0.12 + upper * 0.32);
}

function flattenMaskAt(x, z) {
    let mask = rectMask(x, z, -34, 62, -30, 34, 7);
    mask = Math.max(mask, rectMask(x, z, 47, 91, -90, -25, 5));
    mask = Math.max(mask, rectMask(x, z, 55, 92, -90, 90, 8));
    mask = Math.max(mask, rectMask(x, z, -56, -16, -17, 16, 4));

    for (const trail of [
        { offset: -10, halfWidth: 4 },
        { offset: 10, halfWidth: 4 },
    ]) {
        const trailZ = riverCenterZ(x) + trail.offset + Math.sin(((x + 82) / 164) * 10) * 4;
        mask = Math.max(mask, corridorMask(z, trailZ, trail.halfWidth, 4));
    }

    const exitTrailZ = 8 + (x - 25) * Math.tan(BABYLON.Tools.ToRadians(12));
    mask = Math.max(mask, corridorMask(z, exitTrailZ, 5, 4));

    const overworldRoadZ = 20 - (x - 70) * Math.tan(BABYLON.Tools.ToRadians(18));
    mask = Math.max(mask, corridorMask(z, overworldRoadZ, 6, 4));

    const cityRoadZ = 32 - (x - 82) * Math.tan(BABYLON.Tools.ToRadians(44));
    mask = Math.max(mask, corridorMask(z, cityRoadZ, 5, 4));

    return clamp01(mask);
}

function terrainColorAt(x, z) {
    const lateral = Math.abs(z - riverCenterZ(x));
    const floorWidth = FLOOR_HALF_WIDTH + Math.sin(x * 0.043 + 0.7) * 3.2;
    const bankWidth = BANK_WIDTH + Math.sin(x * 0.061) * 1.1;

    const height = terrainHeightAt(x, z);
    const wall = smoothstep(floorWidth + 0.5, floorWidth + 1.5, lateral);
    const plateau = smoothstep(floorWidth + bankWidth - 1.5, floorWidth + bankWidth + 4, lateral);

    const slope = Math.hypot(
        terrainHeightAt(x + 0.9, z) - terrainHeightAt(x - 0.9, z),
        terrainHeightAt(x, z + 0.9) - terrainHeightAt(x, z - 0.9),
    ) / 1.8;
    const rock = smoothstep(0.32, 0.8, slope);
    const strata = (Math.sin(height * 2.6 + Math.sin(x * 0.07) * 1.3) * 0.5 + 0.5) * wall;

    const sand = new BABYLON.Color3(0.68, 0.6, 0.44);
    const dirt = new BABYLON.Color3(0.48, 0.37, 0.25);
    const rockLight = new BABYLON.Color3(0.56, 0.47, 0.36);
    const rockDark = new BABYLON.Color3(0.35, 0.3, 0.25);
    const sage = new BABYLON.Color3(0.36, 0.44, 0.28);

    const color = lerpColor(sand, dirt, wall * (0.55 + strata * 0.45));
    lerpColorInPlace(color, rockLight, rock * 0.55);
    lerpColorInPlace(color, rockDark, rock * 0.35 * strata);
    lerpColorInPlace(color, sage, plateau * 0.85);

    const hill = mammothHillHeight(x, z);
    if (hill > 0.2) {
        const hillBlend = smoothstep(0.3, 5.2, hill);
        const dryGrass = new BABYLON.Color3(0.56, 0.46, 0.27);
        const hillRock = new BABYLON.Color3(0.5, 0.42, 0.32);
        lerpColorInPlace(color, dryGrass, hillBlend * 0.8);
        lerpColorInPlace(color, hillRock, hillBlend * rock * 0.5);
    }

    const jitter = 0.92 + hashNoise(x * 1.7, z * 1.7) * 0.16;
    color.scaleInPlace(jitter);
    return color;
}

function lerpColor(from, to, amount) {
    return new BABYLON.Color3(
        from.r + (to.r - from.r) * amount,
        from.g + (to.g - from.g) * amount,
        from.b + (to.b - from.b) * amount,
    );
}

function lerpColorInPlace(color, target, amount) {
    color.r += (target.r - color.r) * amount;
    color.g += (target.g - color.g) * amount;
    color.b += (target.b - color.b) * amount;
}

function rectMask(x, z, minX, maxX, minZ, maxZ, edge) {
    const dx = Math.max(minX - x, 0, x - maxX);
    const dz = Math.max(minZ - z, 0, z - maxZ);
    return 1 - smoothstep(0, edge, Math.hypot(dx, dz));
}

function corridorMask(z, centerZ, halfWidth, edge) {
    return 1 - smoothstep(halfWidth, halfWidth + edge, Math.abs(z - centerZ));
}

function rollingNoise(x, z) {
    return Math.sin(x * 0.06 + Math.sin(z * 0.045) * 2.1) * 0.5
        + Math.sin(z * 0.1 + Math.sin(x * 0.038) * 1.7) * 0.35
        + Math.sin((x + z) * 0.045) * 0.25;
}

function hashNoise(x, z) {
    const value = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453;
    return value - Math.floor(value);
}

function smoothstep(edge0, edge1, value) {
    const t = clamp01((value - edge0) / (edge1 - edge0));
    return t * t * (3 - 2 * t);
}

function clamp01(value) {
    return Math.min(Math.max(value, 0), 1);
}
