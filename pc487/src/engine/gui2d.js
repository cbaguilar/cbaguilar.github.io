import { getAimLock, isAiming } from "./aiming.js";
import { riverCenterZ } from "./terrain.js";

const RADAR_RADIUS = 66;
const RADAR_WORLD_RADIUS = 56;
const RADAR_MARGIN = 26;
const COARSE_POINTER = typeof window !== "undefined" && window.matchMedia?.("(hover: none), (pointer: coarse)").matches;

export function createGui2d(sceneState) {
    const canvas = document.querySelector("#gui-2d");
    const ctx = canvas?.getContext("2d");

    if (!canvas || !ctx) {
        return { dispose() {} };
    }

    let width = 0;
    let height = 0;
    let dpr = 1;

    function resize() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        width = canvas.clientWidth || window.innerWidth;
        height = canvas.clientHeight || window.innerHeight;
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    resize();
    window.addEventListener("resize", resize);

    const observer = sceneState.scene.onBeforeRenderObservable.add(() => {
        ctx.clearRect(0, 0, width, height);

        if (sceneState.cutsceneSystem?.active) {
            return;
        }
        if (sceneState.playerController?.isDead) {
            return;
        }

        drawReticle(ctx, sceneState, width, height);
        drawPlayerHealth(ctx, sceneState, width, height);
        drawDamageOverlay(ctx, sceneState, width, height);
        if (!COARSE_POINTER) {
            drawRadar(ctx, sceneState, width, height);
            drawWeaponReadout(ctx, sceneState, width, height);
        }
    });

    return {
        dispose() {
            sceneState.scene.onBeforeRenderObservable.remove(observer);
            window.removeEventListener("resize", resize);
        },
    };
}

function drawReticle(ctx, sceneState, width, height) {
    const aiming = isAiming();
    const scene = sceneState.scene;
    const camera = scene.activeCamera;
    const time = performance.now() / 1000;
    const firstPerson = Boolean(sceneState.playerController?.firstPerson);

    if (!aiming) {
        if (firstPerson) {
            drawCrosshair(ctx, width / 2, height / 2);
            return;
        }
        const dotAlpha = COARSE_POINTER ? 0.8 : 0.45;
        ctx.save();
        ctx.fillStyle = `rgb(245 240 232 / ${dotAlpha})`;
        ctx.shadowColor = "rgb(0 0 0 / 55%)";
        ctx.shadowBlur = 4;
        ctx.beginPath();
        ctx.arc(width / 2, height / 2, COARSE_POINTER ? 3.5 : 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
    }

    const lock = getAimLock();
    if (lock?.npc && !lock.npc.defeated && lock.point && camera) {
        const screen = projectToScreen(scene, lock.point);
        if (screen) {
            const pulse = 1 + Math.sin(time * 7) * 0.06;
            const half = 24 * pulse;
            drawLockBrackets(ctx, screen.x, screen.y, half);
            drawLockHealth(ctx, lock, screen.x, screen.y, width);
            return;
        }
    }

    drawCrosshair(ctx, width / 2, height / 2);
}

function drawCrosshair(ctx, x, y) {
    ctx.save();
    ctx.strokeStyle = "rgb(255 255 255 / 92%)";
    ctx.lineWidth = 2;
    ctx.shadowColor = "rgb(0 0 0 / 55%)";
    ctx.shadowBlur = 4;
    const gap = 7;
    const length = 9;
    ctx.beginPath();
    ctx.moveTo(x - gap - length, y);
    ctx.lineTo(x - gap, y);
    ctx.moveTo(x + gap, y);
    ctx.lineTo(x + gap + length, y);
    ctx.moveTo(x, y - gap - length);
    ctx.lineTo(x, y - gap);
    ctx.moveTo(x, y + gap);
    ctx.lineTo(x, y + gap + length);
    ctx.stroke();
    ctx.fillStyle = "rgb(255 255 255 / 92%)";
    ctx.beginPath();
    ctx.arc(x, y, 1.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawLockBrackets(ctx, x, y, half) {
    const arm = half * 0.42;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = "rgb(255 82 62 / 96%)";
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.shadowColor = "rgb(255 82 62 / 60%)";
    ctx.shadowBlur = 8;

    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        ctx.beginPath();
        ctx.moveTo(sx * half, sy * (half - arm));
        ctx.lineTo(sx * half, sy * half);
        ctx.lineTo(sx * (half - arm), sy * half);
        ctx.stroke();
    }

    ctx.fillStyle = "rgb(255 82 62 / 96%)";
    ctx.beginPath();
    ctx.arc(0, 0, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
}

function drawPlayerHealth(ctx, sceneState, width, height) {
    const playerController = sceneState.playerController;
    if (!playerController) {
        return;
    }

    const ratio = Math.max(0, Math.min(1, (playerController.health ?? 100) / (playerController.maxHealth ?? 100)));
    const barWidth = COARSE_POINTER ? 150 : 164;
    const x = COARSE_POINTER ? width / 2 - barWidth / 2 : RADAR_MARGIN;
    const y = COARSE_POINTER ? 100 : height - RADAR_MARGIN - RADAR_RADIUS * 2 - 16;

    ctx.save();
    ctx.fillStyle = "rgb(10 12 12 / 68%)";
    roundRect(ctx, x - 2, y - 2, barWidth + 4, 12, 4);
    ctx.fill();
    ctx.fillStyle = ratio > 0.35 ? "rgb(104 214 92 / 95%)" : "rgb(240 84 64 / 95%)";
    roundRect(ctx, x, y, barWidth * ratio, 8, 3);
    ctx.fill();
    ctx.restore();
}

function drawDamageOverlay(ctx, sceneState, width, height) {
    const flash = sceneState.playerController?.damageFlash ?? 0;
    if (flash <= 0.01) {
        return;
    }

    const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * 0.22, width / 2, height / 2, Math.max(width, height) * 0.72);
    gradient.addColorStop(0, "rgb(160 16 10 / 0)");
    gradient.addColorStop(1, `rgb(160 16 10 / ${Math.min(0.6, flash * 0.55)})`);
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
}

function drawLockHealth(ctx, lock, x, y, width) {
    const npc = lock.npc;
    const maxHealth = Math.max(1, npc.maxHealth || 1);
    const ratio = Math.max(0, Math.min(1, (npc.health ?? maxHealth) / maxHealth));
    const barWidth = 78;
    const barX = Math.max(12 + barWidth / 2, Math.min(width - 12 - barWidth / 2, x));
    const barY = Math.max(34, y - 48);
    const label = formatNpcLabel(npc.proxy?.name ?? "");

    ctx.save();
    ctx.font = "700 11px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.fillStyle = "rgb(255 244 236 / 95%)";
    ctx.shadowColor = "rgb(0 0 0 / 70%)";
    ctx.shadowBlur = 4;
    ctx.fillText(label, barX, barY - 7);
    ctx.shadowBlur = 0;

    ctx.fillStyle = "rgb(10 12 12 / 72%)";
    roundRect(ctx, barX - barWidth / 2 - 2, barY - 2, barWidth + 4, 9, 3);
    ctx.fill();
    ctx.fillStyle = ratio > 0.35 ? "rgb(255 92 68 / 95%)" : "rgb(255 190 60 / 95%)";
    roundRect(ctx, barX - barWidth / 2, barY, barWidth * ratio, 5, 2);
    ctx.fill();
    ctx.restore();
}

function drawRadar(ctx, sceneState, width, height) {
    const cx = RADAR_MARGIN + RADAR_RADIUS;
    const cy = height - RADAR_MARGIN - RADAR_RADIUS;
    const player = sceneState.playerController.mesh;
    const scale = RADAR_RADIUS / RADAR_WORLD_RADIUS;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, RADAR_RADIUS, 0, Math.PI * 2);
    ctx.clip();

    ctx.fillStyle = "rgb(12 17 15 / 66%)";
    ctx.fillRect(cx - RADAR_RADIUS, cy - RADAR_RADIUS, RADAR_RADIUS * 2, RADAR_RADIUS * 2);

    const worldToRadar = (x, z) => ({
        x: cx + (x - player.position.x) * scale,
        y: cy - (z - player.position.z) * scale,
    });

    // Santa Ana wash corridor.
    ctx.strokeStyle = "rgb(92 104 122 / 78%)";
    ctx.lineWidth = 12;
    ctx.lineJoin = "round";
    ctx.beginPath();
    for (let x = player.position.x - RADAR_WORLD_RADIUS - 8; x <= player.position.x + RADAR_WORLD_RADIUS + 8; x += 4) {
        const point = worldToRadar(x, riverCenterZ(x));
        if (x === Math.floor(player.position.x - RADAR_WORLD_RADIUS - 8)) {
            ctx.moveTo(point.x, point.y);
        } else {
            ctx.lineTo(point.x, point.y);
        }
    }
    ctx.stroke();

    // Canyon rim hint.
    ctx.strokeStyle = "rgb(192 152 96 / 35%)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const offset of [-RADAR_WORLD_RADIUS, RADAR_WORLD_RADIUS]) {
        for (let x = player.position.x - RADAR_WORLD_RADIUS - 8; x <= player.position.x + RADAR_WORLD_RADIUS + 8; x += 4) {
            const point = worldToRadar(x, riverCenterZ(x) + offset * 0.55);
            if (x === Math.floor(player.position.x - RADAR_WORLD_RADIUS - 8)) {
                ctx.moveTo(point.x, point.y);
            } else {
                ctx.lineTo(point.x, point.y);
            }
        }
    }
    ctx.stroke();

    // NPC blips.
    const lock = getAimLock();
    for (const npc of sceneState.npcSystem?.npcs ?? []) {
        if (npc.defeated) {
            continue;
        }
        const point = worldToRadar(npc.proxy.position.x, npc.proxy.position.z);
        if (Math.hypot(point.x - cx, point.y - cy) > RADAR_RADIUS - 4) {
            continue;
        }
        const isLocked = lock?.npc === npc;
        ctx.fillStyle = isLocked ? "rgb(255 82 62 / 100%)" : "rgb(255 170 66 / 95%)";
        ctx.beginPath();
        ctx.arc(point.x, point.y, isLocked ? 4.5 : 2.8, 0, Math.PI * 2);
        ctx.fill();
    }

    // Vehicle and jet blips.
    const vehicleControllers = sceneState.vehicleController?.vehicles ?? [];
    if (vehicleControllers.length > 0) {
        vehicleControllers.forEach((controller, index) => {
            const mesh = controller.mesh;
            const point = worldToRadar(mesh.position.x, mesh.position.z);
            if (Math.hypot(point.x - cx, point.y - cy) > RADAR_RADIUS - 4) {
                return;
            }
            ctx.fillStyle = index === 0 ? "rgb(110 200 235 / 95%)" : "rgb(226 74 58 / 95%)";
            ctx.fillRect(point.x - 3, point.y - 3, 6, 6);
        });
    } else if (sceneState.vehicleController?.mesh) {
        const mesh = sceneState.vehicleController.mesh;
        const point = worldToRadar(mesh.position.x, mesh.position.z);
        if (Math.hypot(point.x - cx, point.y - cy) <= RADAR_RADIUS - 4) {
            ctx.fillStyle = "rgb(110 200 235 / 95%)";
            ctx.fillRect(point.x - 3, point.y - 3, 6, 6);
        }
    }

    const jet = sceneState.aircraftController?.mesh;
    if (jet) {
        const point = worldToRadar(jet.position.x, jet.position.z);
        if (Math.hypot(point.x - cx, point.y - cy) <= RADAR_RADIUS - 4) {
            ctx.fillStyle = "rgb(150 240 210 / 95%)";
            ctx.beginPath();
            ctx.moveTo(point.x, point.y - 4);
            ctx.lineTo(point.x + 3.5, point.y + 3);
            ctx.lineTo(point.x - 3.5, point.y + 3);
            ctx.closePath();
            ctx.fill();
        }
    }

    const mammoth = sceneState.mammoth?.root;
    if (mammoth) {
        const point = worldToRadar(mammoth.position.x, mammoth.position.z);
        if (Math.hypot(point.x - cx, point.y - cy) <= RADAR_RADIUS - 4) {
            ctx.fillStyle = "rgb(214 132 66 / 95%)";
            ctx.beginPath();
            ctx.moveTo(point.x, point.y - 4.5);
            ctx.lineTo(point.x + 4, point.y);
            ctx.lineTo(point.x, point.y + 4.5);
            ctx.lineTo(point.x - 4, point.y);
            ctx.closePath();
            ctx.fill();
        }
    }

    const shed = sceneState.tweakerShed?.root;
    if (shed) {
        const point = worldToRadar(shed.position.x, shed.position.z);
        if (Math.hypot(point.x - cx, point.y - cy) <= RADAR_RADIUS - 4) {
            ctx.fillStyle = "rgb(255 206 92 / 95%)";
            ctx.fillRect(point.x - 3.5, point.y - 3.5, 7, 7);
            ctx.fillStyle = "rgb(35 26 10 / 95%)";
            ctx.fillRect(point.x - 1.5, point.y - 1.5, 3, 3);
        }
    }

    // Player arrow at center.
    const yaw = player.rotation.y;
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const rx = fz;
    const rz = -fx;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = "rgb(255 255 255 / 97%)";
    ctx.strokeStyle = "rgb(0 0 0 / 60%)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(fx * 7.5, -fz * 7.5);
    ctx.lineTo(-fx * 4 + rx * 4.5, fz * 4 - rz * 4.5);
    ctx.lineTo(-fx * 4 - rx * 4.5, fz * 4 + rz * 4.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    ctx.save();
    ctx.strokeStyle = "rgb(245 240 232 / 28%)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, RADAR_RADIUS, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
}

function drawWeaponReadout(ctx, sceneState, width, height) {
    const weaponId = sceneState.itemSystem?.getActiveWeaponId?.() ?? "";
    if (!weaponId) {
        return;
    }

    const labels = {
        pistol: "PISTOL",
        ak: "CUERNO DE CHIVO",
        rock: `ROCK x${sceneState.itemSystem?.rockAmmo ?? 0}`,
        stick: "STICK",
    };
    const text = labels[weaponId];
    if (!text) {
        return;
    }

    const x = width - 26;
    const y = height - 28;
    ctx.save();
    ctx.font = "800 15px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "right";
    ctx.fillStyle = "rgb(245 240 232 / 92%)";
    ctx.shadowColor = "rgb(0 0 0 / 65%)";
    ctx.shadowBlur = 5;
    ctx.fillText(text, x, y);
    ctx.font = "700 10px system-ui, -apple-system, sans-serif";
    ctx.fillStyle = "rgb(245 240 232 / 60%)";
    ctx.fillText("EQUIPPED", x, y - 20);
    ctx.restore();
}

function projectToScreen(scene, point) {
    const engine = scene.getEngine();
    const camera = scene.activeCamera;
    const canvas = engine.getRenderingCanvas();
    const rect = canvas?.getBoundingClientRect();

    if (!camera || !rect) {
        return null;
    }

    const viewport = camera.viewport.toGlobal(rect.width, rect.height);
    const projected = BABYLON.Vector3.Project(
        point,
        BABYLON.Matrix.Identity(),
        scene.getTransformMatrix(),
        viewport,
    );

    if (projected.z < 0 || projected.z > 1) {
        return null;
    }

    return {
        x: Math.max(16, Math.min(rect.width - 16, projected.x)),
        y: Math.max(16, Math.min(rect.height - 16, projected.y)),
    };
}

function roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

function formatNpcLabel(name) {
    if (!name) {
        return "TARGET";
    }
    const label = name.replace(/^npc/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
    return label.toUpperCase();
}
