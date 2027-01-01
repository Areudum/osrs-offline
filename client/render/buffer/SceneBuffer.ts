import { finishBuild } from "../../common/utils/BuildSteps";
import { vec3 } from "gl-matrix";

import { Model, computeTextureCoords } from "../../rs/model/Model";
import { Scene } from "../../rs/scene/Scene";
import { SceneTile } from "../../rs/scene/SceneTile";
import { TextureLoader } from "../../rs/texture/TextureLoader";
import { HSL_RGB_MAP, INVALID_HSL_COLOR, packHsl } from "../../rs/util/ColorUtil";
import { clamp } from "../../common/utils/MathUtil";
import { addTerrainCell, addFarTerrainChunk, SCENERY_CHUNK_SIZE } from "../loader/FarScene";
import type { AnimationFrames } from "../AnimationFrames";
import { DrawRange, newDrawRange } from "../DrawRange";
import { InteractType } from "../InteractType";
import { LocAnimatedData } from "../loc/LocAnimatedData";
import { LocAnimatedGroup } from "../loc/LocAnimatedGroup";
import { SceneLocEntity } from "../loc/SceneLocEntity";
import { IndexList } from "./IndexList";
import { VertexBuffer } from "./VertexBuffer";
import { hdGroundMaterial } from "../../game/plugins/hd/HdGroundMaterials";
import { isHdLightSourceFace } from "../../game/plugins/hd/HdLights";
import { ACTOR_VERTEX_STRIDE, buildActorNormals } from "./ActorNormals";

export enum ContourGroundType {
    CENTER_TILE = 0,
    VERTEX = 1,
    NONE = 2,
    TERRAIN = 3, // Already positioned, with baked smooth vertex lighting.
}

export type ModelInfo = {
    // Roof undersides must occlude the sky when viewed below the eaves.
    doubleSided?: boolean;
    sceneX: number;
    sceneZ: number;
    heightOffset: number;
    level: number;
    planeCullLevel?: number; // Original physical level before bridge demotion, for roof/plane culling
    contourGround: ContourGroundType;
    priority: number;
    interactType: InteractType;
    interactId: number;
};

export type DrawCommand = {
    offset: number;
    elements: number;
    instances: ModelInfo[];
    chunk?: [number, number];
    bounds?: number[]; // Union of every baked animation frame, in model units.
};

export type SceneModel = {
    model: Model;
    // ModelData can bake contouring directly into verticesY before lighting,
    // leaving contourVerticesY unset. Keep that classification for far meshes.
    groundConforming?: boolean;
    sceneHeight: number;
    lowDetail: boolean;
    forceMerge: boolean;
} & ModelInfo;

export type ModelMergeGroup = {
    transparent: boolean;
    lowDetail: boolean;
    level: number;
    priority: number;
    planeCullLevel: number;
    models: SceneModel[];
};

/** Every draw command list of a SceneBuffer, in the order a SceneFragment stores them. */
const SCENE_COMMAND_LISTS = [
    "drawCommands",
    "drawCommandsAlpha",
    "drawCommandsLod",
    "drawCommandsLodAlpha",
    "drawCommandsInteract",
    "drawCommandsInteractAlpha",
    "drawCommandsInteractLod",
    "drawCommandsInteractLodAlpha",
] as const;

export type SceneFragment = {
    vertexBytes: Uint8Array;
    vertexCount: number;
    indices: Int32Array;
    usedTextureIds: number[];
    /** One list per SCENE_COMMAND_LISTS entry. */
    commands: DrawCommand[][];
    byteLength: number;
};

export class SceneBuffer {
    vertexBuf: VertexBuffer;
    readonly indices: IndexList;

    drawCommands: DrawCommand[] = [];
    drawCommandsAlpha: DrawCommand[] = [];

    drawCommandsLod: DrawCommand[] = [];
    drawCommandsLodAlpha: DrawCommand[] = [];

    drawCommandsInteract: DrawCommand[] = [];
    drawCommandsInteractAlpha: DrawCommand[] = [];

    drawCommandsInteractLod: DrawCommand[] = [];
    drawCommandsInteractLodAlpha: DrawCommand[] = [];

    usedTextureIds = new Set<number>();

    /**
     * Full-heightmap [level][x][y] HD ground recipe grid (0 = none), border included.
     * Populated by addTerrain; the HD terrain shader blends neighbours across tile borders.
     */
    groundMaterials?: Uint8Array[][];

    /** [level][x][y] average colour (0xRRGGBB, 0 = none) of each tile's untextured faces, for ground clutter. */
    groundColors?: Uint32Array[][];

    constructor(
        readonly textureLoader: TextureLoader,
        readonly textureIdIndexMap: Map<number, number>,
        initVertexCount: number,
        readonly smoothActor: boolean = false,
        /** A map build's buffer: its arrays are freed at once when they grow and at release() (BuildBuffers). */
        recycle: boolean = false,
    ) {
        this.vertexBuf = new VertexBuffer(initVertexCount, smoothActor ? ACTOR_VERTEX_STRIDE : VertexBuffer.STRIDE, recycle);
        this.indices = new IndexList(recycle);
    }

    /**
     * The build is done with this buffer (its vertices and indices were copied out): its packed
     * vertices and dedupe table are freed. Empty afterwards.
     */
    release(): void {
        this.vertexBuf.release();
        this.indices.release();
    }

    /** A finished build's vertices and indices in arrays of their own; the buffer is released. */
    takeGeometry(): { vertices: Uint8Array; indices: Int32Array } {
        // One at a time, each freed before the next is copied: on a busy square they are tens of MB.
        this.vertexBuf.vertexIndices.release();
        const vertices = this.vertexBuf.byteArray().slice();
        this.vertexBuf.release();
        const indices = this.indices.toArray();
        this.indices.release();
        return { vertices, indices };
    }

    vertexCount(): number {
        return this.vertexBuf.offset;
    }

    indexByteOffset(): number {
        return this.indices.length * 4;
    }

    /**
     * Apply color override blending to an HSL color value.
     * Reference: player-animation.md lines 1158-1173
     *
     * @param originalHsl Original HSL color value (packed)
     * @param model Model containing override values
     * @returns Blended HSL color value
     */
    private applyColorOverride(originalHsl: number, model: Model): number {
        if (model.overrideAmount === 0) {
            return originalHsl;
        }

        // Extract original HSL components
        const origHue = (originalHsl >> 10) & 0x3f; // 6 bits
        const origSat = (originalHsl >> 7) & 0x7; // 3 bits
        const origLum = originalHsl & 0x7f; // 7 bits

        // Override components (0-127 range)
        const overHue = model.overrideHue & 0x7f;
        const overSat = model.overrideSaturation & 0x7f;
        const overLum = model.overrideLuminance & 0x7f;

        // Blend amount (0-255, where 255 = full override, 0 = no override)
        const amount = model.overrideAmount & 0xff;

        // Blend each component based on amount
        // amount / 255 gives us the blend factor
        const blendFactor = amount / 255.0;

        // Convert override components to same scale as original
        const overHue6bit = (overHue * 63) / 127; // Convert 0-127 to 0-63
        const overSat3bit = (overSat * 7) / 127; // Convert 0-127 to 0-7
        const overLum7bit = overLum; // Already 0-127, keep as 7-bit

        // Linear blend
        const newHue = Math.round(origHue * (1 - blendFactor) + overHue6bit * blendFactor);
        const newSat = Math.round(origSat * (1 - blendFactor) + overSat3bit * blendFactor);
        const newLum = Math.round(origLum * (1 - blendFactor) + overLum7bit * blendFactor);

        // Clamp to valid ranges
        const finalHue = clamp(newHue, 0, 0x3f);
        const finalSat = clamp(newSat, 0, 0x7);
        const finalLum = clamp(newLum, 0, 0x7f);

        // Pack back into HSL value
        return (finalHue << 10) + (finalSat << 7) + finalLum;
    }

    addTerrainTile(tile: SceneTile, offsetX: number, offsetY: number): void {
        const tileModel = tile.tileModel;
        if (!tileModel) {
            return;
        }
        for (const face of tileModel.faces) {
            const groundMaterial = hdGroundMaterial(
                face.isOverlay ? tileModel.overlayId : tileModel.underlayId,
                face.isOverlay,
                face.isOverlay ? tileModel.overlayHsl : tileModel.blendUnderlayHslSw,
            );
            for (const vertex of face.vertices) {
                const textureIndex = this.textureIdIndexMap.get(vertex.textureId) ?? -1;

                if (textureIndex !== -1) {
                    this.usedTextureIds.add(vertex.textureId);
                }

                const index = this.vertexBuf.addVertex(
                    vertex.x + offsetX,
                    vertex.y,
                    vertex.z + offsetY,
                    vertex.hsl,
                    0xff,
                    // Untextured terrain never samples its cache UVs. Negative
                    // U encodes the HD recipe without changing HSL or priorities.
                    vertex.textureId === -1 ? -groundMaterial / 64 : vertex.u,
                    vertex.v,
                    textureIndex,
                );

                this.indices.push(index);
            }
        }
    }

    private heightBounds: number[][] = [];
    private rangeCache = new WeakMap<DrawCommand, DrawRange>();
    private animationBounds = new WeakMap<AnimationFrames, number[] | null>();

    setHeightBounds(scene: Scene): void {
        this.heightBounds = scene.tileHeights.map(columns => {
            let min = Infinity, max = -Infinity;
            for (const column of columns) for (const height of column) {
                min = Math.min(min, height); max = Math.max(max, height);
            }
            return [min, max];
        });
    }

    createDrawRange(command: DrawCommand): DrawRange {
        const cached = this.rangeCache.get(command);
        if (cached) return cached;
        const range = newDrawRange(command.offset, command.elements, command.instances.length);
        // Terrain ranges share identical instance data within each plane, so
        // contiguous visible chunks may be coalesced on the single-draw backend.
        if (command.instances.length === 1 && command.instances[0].contourGround === ContourGroundType.TERRAIN)
            range.batchKey = command.instances[0].level;
        range.chunk = command.chunk ?? [Math.floor(command.instances[0].sceneX / 1024) * 8, Math.floor(command.instances[0].sceneZ / 1024) * 8];
        if (command.bounds || command.elements > 0) {
            const base = command.bounds ?? this.geometryBounds(command.offset, command.elements);
            if (!base) return range;
            const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
            for (const instance of command.instances) {
                const heights = instance.contourGround < ContourGroundType.NONE ? this.heightBounds[instance.level] ?? [-16384, 16384] : [0, 0];
                const height = Math.round(instance.heightOffset / 8) * 8;
                const shift = [instance.sceneX, -height, instance.sceneZ];
                for (let axis = 0; axis < 3; axis++) {
                    bounds[axis] = Math.min(bounds[axis], (base[axis] + shift[axis] + (axis === 1 ? heights[0] : 0)) / 128 - 0.05);
                    bounds[axis + 3] = Math.max(bounds[axis + 3], (base[axis + 3] + shift[axis] + (axis === 1 ? heights[1] : 0)) / 128 + 0.05);
                }
            }
            if (bounds.every(Number.isFinite)) range.bounds = bounds;
        }
        this.rangeCache.set(command, range);
        return range;
    }

    private geometryBounds(offset: number, elements: number,
        bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]): number[] | undefined {
        const first = offset / 4;
        if (!Number.isInteger(first) || first < 0 || first + elements > this.indices.length) return undefined;
        const indices = this.indices.values;
        for (let i = first; i < first + elements; i++) {
            const vertex = indices[i] * this.vertexBuf.stride;
            const x = (this.vertexBuf.view.getUint32(vertex, true) >>> 17) - 16384;
            const y = 16384 - (this.vertexBuf.view.getUint32(vertex + 4, true) & 32767);
            const z = (this.vertexBuf.view.getUint32(vertex + 8, true) >>> 17) - 16384;
            bounds[0] = Math.min(bounds[0], x); bounds[1] = Math.min(bounds[1], y); bounds[2] = Math.min(bounds[2], z);
            bounds[3] = Math.max(bounds[3], x); bounds[4] = Math.max(bounds[4], y); bounds[5] = Math.max(bounds[5], z);
        }
        return bounds.every(Number.isFinite) ? bounds : undefined;
    }

    /**
     * A finished buffer kept apart from the one it was built in: its packed vertices, indices and
     * draw commands (offsets relative to the fragment), ready for appendFragment to rebase.
     * Draw commands carry their bounds, so a re-used fragment skips the geometry scan.
     */
    toFragment(): SceneFragment {
        const vertexBytes = this.vertexBuf.byteArray().slice();
        const indices = this.indices.toArray();
        const bounded = new Map<DrawCommand, DrawCommand>();
        const commands = SCENE_COMMAND_LISTS.map((list) => this[list].map((command) => {
            let copy = bounded.get(command);
            if (!copy) {
                copy = { ...command, bounds: command.bounds ?? (command.elements > 0
                    ? this.geometryBounds(command.offset, command.elements) : undefined) };
                bounded.set(command, copy);
            }
            return copy;
        }));
        return {
            vertexBytes,
            vertexCount: this.vertexCount(),
            indices,
            usedTextureIds: Array.from(this.usedTextureIds),
            commands,
            byteLength: vertexBytes.byteLength + indices.byteLength,
        };
    }

    /** Adds a fragment after what this buffer holds, rebasing its indices and draw commands. */
    appendFragment(fragment: SceneFragment): void {
        const vertexOffset = this.vertexCount(), indexOffset = this.indexByteOffset();
        this.vertexBuf.ensureSize(fragment.vertexCount);
        this.vertexBuf.bytes.set(fragment.vertexBytes, this.vertexBuf.byteOffset());
        this.vertexBuf.offset += fragment.vertexCount;
        this.indices.pushMoved(fragment.indices, fragment.indices.length, vertexOffset);
        for (const texture of fragment.usedTextureIds) this.usedTextureIds.add(texture);
        // A command shared by two lists (merged and interact) stays one object, as when built.
        const rebased = new Map<DrawCommand, DrawCommand>();
        SCENE_COMMAND_LISTS.forEach((list, i) => {
            for (const command of fragment.commands[i]) {
                let copy = rebased.get(command);
                if (!copy) {
                    copy = { ...command, offset: command.offset + indexOffset };
                    rebased.set(command, copy);
                }
                this[list].push(copy);
            }
        });
    }

    /**
     * A buffer for the far copy of this one's scenery: its own draw commands over the same vertices
     * and indices. Most far scenery is the near mesh unchanged (only closed props are simplified),
     * so its vertices are found again in the dedupe table, and a whole group of unchanged meshes
     * draws the near group's indices (addModelGroup). Apart, they were 45% of a busy square.
     */
    farBuffer(): SceneBuffer {
        const far: SceneBuffer = Object.create(SceneBuffer.prototype);
        Object.assign(far, new SceneBuffer(this.textureLoader, this.textureIdIndexMap, 0), {
            vertexBuf: this.vertexBuf, indices: this.indices, usedTextureIds: this.usedTextureIds,
            nearGroups: this.mergedGroups,
        });
        return far;
    }

    /** Takes the far copy's draw commands (farBuffer): what this buffer draws at a distance. */
    setFarScenery(far: SceneBuffer): void {
        this.drawCommandsLod = far.drawCommands;
        this.drawCommandsLodAlpha = far.drawCommandsAlpha;
        this.mergedGroups.clear();
    }

    /** Merged groups by key, for the far copy to draw again. */
    private readonly mergedGroups = new Map<string, { models: SceneModel[]; command: DrawCommand }>();
    private readonly nearGroups?: Map<string, { models: SceneModel[]; command: DrawCommand }>;

    private static groupKey(group: ModelMergeGroup): string {
        const first = group.models[0];
        return `${Number(group.transparent)}:${Number(group.lowDetail)}:${group.level}:${group.priority}:${group.planeCullLevel}:` +
            `${Math.floor(first.sceneX / 1024)}:${Math.floor(first.sceneZ / 1024)}`;
    }

    /** The near group's command when it draws exactly these meshes, in this order. */
    private nearCommand(group: ModelMergeGroup): DrawCommand | undefined {
        const near = this.nearGroups?.get(SceneBuffer.groupKey(group));
        if (!near || near.models.length !== group.models.length) return undefined;
        for (let i = 0; i < near.models.length; i++) {
            const a = near.models[i], b = group.models[i];
            if (a.model !== b.model || a.sceneX !== b.sceneX || a.sceneZ !== b.sceneZ || a.sceneHeight !== b.sceneHeight ||
                a.heightOffset !== b.heightOffset || a.doubleSided !== b.doubleSided || a.interactId !== b.interactId) return undefined;
        }
        return near.command;
    }

    addTerrain(scene: Scene, borderSize: number, maxLevel: number, coreSize: number = Scene.MAP_SQUARE_SIZE, worldTileOffset: number = borderSize): number {
        return finishBuild(this.addTerrainSteps(scene, borderSize, maxLevel, coreSize, worldTileOffset));
    }

    *addTerrainSteps(scene: Scene, borderSize: number, maxLevel: number, coreSize: number = Scene.MAP_SQUARE_SIZE, worldTileOffset: number = borderSize, farOnly = false): Generator<void, number> {
        this.setHeightBounds(scene);
        // The grid covers the whole scene (border included), not just the meshed core, so
        // fragments at the edge of the visible core can still sample their border neighbours.
        this.groundMaterials = buildGroundMaterialGrid(scene);
        this.groundColors = buildGroundColorGrid(scene);
        const before = this.vertexCount(), offset = -worldTileOffset * 128;
        const endX = borderSize + coreSize, endY = borderSize + coreSize;
        for (let level = 0; level < scene.levels; level++) for (let detail = farOnly ? 1 : 0; detail < 2; detail++) {
            for (let cx = borderSize; cx < endX; cx += SCENERY_CHUNK_SIZE) for (let cy = borderSize; cy < endY; cy += SCENERY_CHUNK_SIZE) {
                yield;
                const ex = Math.min(cx + SCENERY_CHUNK_SIZE, endX), ey = Math.min(cy + SCENERY_CHUNK_SIZE, endY);
                const instance: ModelInfo = { sceneX: 0, sceneZ: 0, heightOffset: 0, level,
                    contourGround: ContourGroundType.TERRAIN, priority: 0, interactType: InteractType.NONE, interactId: 0xffff };
                const chunk: [number, number] = [cx - worldTileOffset, cy - worldTileOffset];
                const start = this.indexByteOffset();
                if (detail === 0) {
                    for (let x = cx; x < ex; x++) for (let y = cy; y < ey; y++) addTerrainCell(this, scene, level, x, y, maxLevel, offset);
                } else {
                    addFarTerrainChunk(this, scene, level, cx, cy, ex, ey, maxLevel, offset);
                }
                const command: DrawCommand = { offset: start, elements: (this.indexByteOffset() - start) / 4, instances: [instance], chunk };
                if (command.elements === 0) continue;
                if (detail === 0) {
                    this.drawCommands.push(command); this.drawCommandsInteract.push(command);
                } else {
                    this.drawCommandsLod.push(command); this.drawCommandsInteractLod.push(command);
                }
            }
        }
        return this.vertexCount() - before;
    }

    addModelAnimFrame(
        model: Model,
        transparent: boolean,
        actorNormals?: Uint16Array,
        doubleSided: boolean = false,
        locId: number = -1,
    ): DrawRange {
        const count = fillModelFaces(model, this.textureLoader, transparent);

        const offset = this.indexByteOffset();
        this.addPackedFaces(model, count, undefined, true, actorNormals, doubleSided, locId);
        const elements = (this.indexByteOffset() - offset) / 4;

        return newDrawRange(offset, elements, 1);
    }

    addLocAnimatedGroups(groups: Iterable<LocAnimatedGroup>): LocAnimatedData[] {
        const locsAnimated: LocAnimatedData[] = [];

        for (const group of groups) {
            for (const loc of group.locs) {
                locsAnimated.push(this.addLocAnimated(group, loc));
            }
        }

        return locsAnimated;
    }

    addLocAnimated(group: LocAnimatedGroup, loc: SceneLocEntity): LocAnimatedData {
        const anim = group.anim;

        let cachedBounds = this.animationBounds.get(anim);
        if (cachedBounds === undefined) {
            const bounds = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
            let complete = true;
            for (const frames of [anim.frames, anim.framesAlpha]) for (const frame of frames ?? []) {
                if (!frame || (frame[1] > 0 && !this.geometryBounds(frame[0], frame[1], bounds))) complete = false;
            }
            cachedBounds = complete && bounds.every(Number.isFinite) ? bounds : null;
            this.animationBounds.set(anim, cachedBounds);
        }
        const bounds = cachedBounds ?? undefined;

        // Normal (merged)
        const drawRangeIndex = this.drawCommands.length;
        this.drawCommands.push({
            offset: 0,
            elements: 0,
            instances: [loc], bounds,
        });
        const drawRangeAlphaIndex = this.drawCommandsAlpha.length;
        if (anim.framesAlpha) {
            this.drawCommandsAlpha.push({
                offset: 0,
                elements: 0,
                instances: [loc], bounds,
            });
        }
        // Lod (merged)
        let drawRangeLodIndex = -1;
        let drawRangeLodAlphaIndex = -1;
        if (!loc.lowDetail) {
            drawRangeLodIndex = this.drawCommandsLod.length;
            this.drawCommandsLod.push({
                offset: 0,
                elements: 0,
                instances: [loc], bounds,
            });
            if (anim.framesAlpha) {
                drawRangeLodAlphaIndex = this.drawCommandsLodAlpha.length;
                this.drawCommandsLodAlpha.push({
                    offset: 0,
                    elements: 0,
                    instances: [loc], bounds,
                });
            }
        }

        // Interact (non merged)
        const drawRangeInteractIndex = this.drawCommandsInteract.length;
        this.drawCommandsInteract.push({
            offset: 0,
            elements: 0,
            instances: [loc], bounds,
        });
        const drawRangeInteractAlphaIndex = this.drawCommandsInteractAlpha.length;
        if (anim.framesAlpha) {
            this.drawCommandsInteractAlpha.push({
                offset: 0,
                elements: 0,
                instances: [loc], bounds,
            });
        }

        // Interact Lod (non merged)
        let drawRangeInteractLodIndex = -1;
        let drawRangeInteractLodAlphaIndex = -1;
        if (!loc.lowDetail) {
            drawRangeInteractLodIndex = this.drawCommandsInteractLod.length;
            this.drawCommandsInteractLod.push({
                offset: 0,
                elements: 0,
                instances: [loc], bounds,
            });
            if (anim.framesAlpha) {
                drawRangeInteractLodAlphaIndex = this.drawCommandsInteractLodAlpha.length;
                this.drawCommandsInteractLodAlpha.push({
                    offset: 0,
                    elements: 0,
                    instances: [loc], bounds,
                });
            }
        }
        return {
            drawRangeIndex,
            drawRangeAlphaIndex,

            drawRangeLodIndex,
            drawRangeLodAlphaIndex,

            drawRangeInteractIndex,
            drawRangeInteractAlphaIndex,

            drawRangeInteractLodIndex,
            drawRangeInteractLodAlphaIndex,

            anim,
            seqId: loc.entity.seqId,
            randomStart: loc.entity.seqRandomStart,
            preparedOrigin: loc.preparedOrigin,

            // Position and ID for ambient sounds
            locId: loc.interactId,
            x: loc.sceneX,
            y: loc.sceneZ,
            level: loc.level,
            rotation: loc.entity.rotation,
        };
    }

    addModelGroup(group: ModelMergeGroup): void {
        const near = this.nearCommand(group);
        if (near) {
            (group.transparent ? this.drawCommandsAlpha : this.drawCommands).push(near);
            return;
        }
        const groupOffset = this.indexByteOffset();

        for (const sceneModel of group.models) {
            const model = sceneModel.model;

            const count = fillModelFaces(model, this.textureLoader, group.transparent);

            const vertexOffset: vec3 = [
                sceneModel.sceneX,
                sceneModel.sceneHeight,
                sceneModel.sceneZ,
            ];
            if (sceneModel.heightOffset !== 0) {
                vertexOffset[1] = -sceneModel.heightOffset;
            }
            const offset = this.indexByteOffset();
            this.addPackedFaces(model, count, vertexOffset, true, undefined, sceneModel.doubleSided, sceneModel.interactId);
            const elements = (this.indexByteOffset() - offset) / 4;

            const drawCommand: DrawCommand = {
                offset: offset,
                elements: elements,
                chunk: [Math.floor(sceneModel.sceneX / 1024) * 8, Math.floor(sceneModel.sceneZ / 1024) * 8],
                instances: [
                    {
                        sceneX: 0,
                        sceneZ: 0,
                        heightOffset: 0,
                        level: group.level,
                        planeCullLevel: group.planeCullLevel,
                        contourGround: ContourGroundType.NONE,
                        priority: group.priority,
                        interactType: sceneModel.interactType,
                        interactId: sceneModel.interactId,
                    },
                ],
            };
            if (group.transparent) {
                this.drawCommandsInteractAlpha.push(drawCommand);
                if (!group.lowDetail) {
                    this.drawCommandsInteractLodAlpha.push(drawCommand);
                }
            } else {
                this.drawCommandsInteract.push(drawCommand);
                if (!group.lowDetail) {
                    this.drawCommandsInteractLod.push(drawCommand);
                }
            }
        }

        const groupElements = (this.indexByteOffset() - groupOffset) / 4;

        if (groupElements > 0) {
            const drawCommand: DrawCommand = {
                offset: groupOffset,
                elements: groupElements,
                chunk: [Math.floor(group.models[0].sceneX / 1024) * 8, Math.floor(group.models[0].sceneZ / 1024) * 8],
                instances: [
                    {
                        sceneX: 0,
                        sceneZ: 0,
                        heightOffset: 0,
                        level: group.level,
                        planeCullLevel: group.planeCullLevel,
                        contourGround: ContourGroundType.NONE,
                        priority: group.priority,
                        interactType: InteractType.NONE,
                        interactId: 0xffff,
                    },
                ],
            };

            this.mergedGroups.set(SceneBuffer.groupKey(group), { models: group.models, command: drawCommand });
            if (group.transparent) {
                this.drawCommandsAlpha.push(drawCommand);
                if (!group.lowDetail) {
                    this.drawCommandsLodAlpha.push(drawCommand);
                }
            } else {
                this.drawCommands.push(drawCommand);
                if (!group.lowDetail) {
                    this.drawCommandsLod.push(drawCommand);
                }
            }
        }
    }

    addModel(
        model: Model,
        faces: ModelFace[],
        offset?: vec3,
        reuseVertices: boolean = true,
        actorNormals?: Uint16Array,
        doubleSided: boolean = false,
        locId: number = -1,
    ): void {
        if (faces.length === 0) {
            return;
        }
        const packed = packedFaces(faces.length);
        for (let i = 0; i < faces.length; i++) {
            const face = faces[i];
            packed.index[i] = face.index;
            packed.alpha[i] = face.alpha;
            packed.priority[i] = face.priority;
            packed.renderLayer[i] = face.renderLayer ?? -1;
            packed.textureId[i] = face.textureId;
        }
        this.addPackedFaces(model, faces.length, offset, reuseVertices, actorNormals, doubleSided, locId);
    }

    /** addModel for the first `count` faces in the shared packed list (fillModelFaces, packedFaces). */
    private addPackedFaces(
        model: Model,
        count: number,
        offset?: vec3,
        reuseVertices: boolean = true,
        actorNormals?: Uint16Array,
        doubleSided: boolean = false,
        locId: number = -1,
    ): void {
        if (count === 0) {
            return;
        }
        const packed = PACKED;

        const verticesX = model.verticesX;
        let verticesY = model.verticesY;
        const verticesZ = model.verticesZ;
        const normals = this.smoothActor ? actorNormals ?? buildActorNormals(model) : undefined;

        let sceneX = 0;
        let sceneZ = 0;
        let sceneHeight = 0;
        if (offset) {
            sceneX = offset[0];
            sceneHeight = offset[1];
            sceneZ = offset[2];
            if (model.contourVerticesY) {
                verticesY = model.contourVerticesY;
            }
        }

        const facesA = model.indices1;
        const facesB = model.indices2;
        const facesC = model.indices3;

        // const modelTexCoords = computeTextureCoords(model);
        const modelTexCoords = model.uvs;

        if (model.faceTextures && !modelTexCoords) {
            throw new Error("Model has face textures but no texture coordinates");
        }

        for (let f = 0; f < count; f++) {
            const index = packed.index[f];
            const alpha = packed.alpha[f];
            const priority = packed.priority[f];
            const layer = packed.renderLayer[f];
            const renderLayer = layer < 0 ? undefined : layer;
            const textureId = packed.textureId[f];
            const textureIndex = this.textureIdIndexMap.get(textureId) ?? -1;

            let hslA = model.faceColors1[index];
            let hslB = model.faceColors2[index];
            let hslC = model.faceColors3[index];

            if (hslC === -1) {
                hslC = hslB = hslA;
            }

            // Apply color override (damage/poison/freeze tints)
            // Reference: player-animation.md lines 1158-1166
            if (model.overrideAmount !== 0) {
                hslA = this.applyColorOverride(hslA, model);
                hslB = this.applyColorOverride(hslB, model);
                hslC = this.applyColorOverride(hslC, model);
            }

            let u0: number = 0;
            let v0: number = 0;
            let u1: number = 0;
            let v1: number = 0;
            let u2: number = 0;
            let v2: number = 0;

            if (modelTexCoords) {
                const texCoordIdx = index * 6;
                u0 = modelTexCoords[texCoordIdx];
                v0 = modelTexCoords[texCoordIdx + 1];
                u1 = modelTexCoords[texCoordIdx + 2];
                v1 = modelTexCoords[texCoordIdx + 3];
                u2 = modelTexCoords[texCoordIdx + 4];
                v2 = modelTexCoords[texCoordIdx + 5];

                // emulate wrapS: PicoGL.CLAMP_TO_EDGE
                // u0 = clamp(u0, 0.00390625 * 3, 1 - 0.00390625 * 3);
                // u1 = clamp(u1, 0.00390625 * 3, 1 - 0.00390625 * 3);
                // u2 = clamp(u2, 0.00390625 * 3, 1 - 0.00390625 * 3);
            }

            // Untextured faces have no UV use in vanilla; V=-1 marks HD light-source faces.
            // locId >= 0 first: looking up -1 in the light table made a string key for every face.
            if (textureIndex === -1 && locId >= 0 && isHdLightSourceFace(locId, model, index)) v0 = v1 = v2 = -1;

            const fa = facesA[index];
            const fb = facesB[index];
            const fc = facesC[index];
            // Keep vanilla shaded colours in the original words. HD actors use
            // the unshaded colour in the fourth word, with live tint overrides.
            let baseHsl = model.faceColors?.[index] ?? (hslA & 0xffff);
            if (model.overrideAmount !== 0) baseHsl = this.applyColorOverride(baseHsl, model);
            baseHsl &= 0xffff;

            const vxa = sceneX + verticesX[fa];
            const vxb = sceneX + verticesX[fb];
            const vxc = sceneX + verticesX[fc];

            const vya = sceneHeight + verticesY[fa];
            const vyb = sceneHeight + verticesY[fb];
            const vyc = sceneHeight + verticesY[fc];

            const vza = sceneZ + verticesZ[fa];
            const vzb = sceneZ + verticesZ[fb];
            const vzc = sceneZ + verticesZ[fc];

            if (textureIndex !== -1) {
                this.usedTextureIds.add(textureId);
            }

            const index0 = this.vertexBuf.addVertex(
                vxa,
                vya,
                vza,
                hslA,
                alpha,
                u0,
                v0,
                textureIndex,
                reuseVertices,
                renderLayer ?? priority,
                renderLayer !== undefined,
                normals ? (normals[fa] << 16) | baseHsl : 0,
            );
            const index1 = this.vertexBuf.addVertex(
                vxb,
                vyb,
                vzb,
                hslB,
                alpha,
                u1,
                v1,
                textureIndex,
                reuseVertices,
                renderLayer ?? priority,
                renderLayer !== undefined,
                normals ? (normals[fb] << 16) | baseHsl : 0,
            );
            const index2 = this.vertexBuf.addVertex(
                vxc,
                vyc,
                vzc,
                hslC,
                alpha,
                u2,
                v2,
                textureIndex,
                reuseVertices,
                renderLayer ?? priority,
                renderLayer !== undefined,
                normals ? (normals[fc] << 16) | baseHsl : 0,
            );

            this.indices.pushFace(index0, index1, index2);
            // Only roofs need an underside. Reuse their packed vertices/UVs;
            // global culling still keeps actors and other scenery single-sided.
            if (doubleSided) this.indices.pushFace(index2, index1, index0);
        }
    }
}

/** HD ground recipe of the tile's dominant face: overlay when it has one, else underlay. */
function tileGroundMaterial(tile: SceneTile | undefined): number {
    const tileModel = tile?.tileModel;
    if (!tileModel || tile.skipRender) {
        return 0;
    }
    let underlayMaterial = 0;
    for (const face of tileModel.faces) {
        const material = hdGroundMaterial(
            face.isOverlay ? tileModel.overlayId : tileModel.underlayId,
            face.isOverlay,
            face.isOverlay ? tileModel.overlayHsl : tileModel.blendUnderlayHslSw,
        );
        if (face.isOverlay) {
            if (material > 0) return material;
        } else if (material > 0) {
            underlayMaterial = material;
        }
    }
    return underlayMaterial;
}

/**
 * [level][x][y] HD ground recipe grid over the scene's full heightmap (border included).
 * Same coordinate space as heightMapTextureData so the shader can look up tile borders.
 */
function buildGroundMaterialGrid(scene: Scene): Uint8Array[][] {
    const grid: Uint8Array[][] = new Array(Scene.MAX_LEVELS);
    for (let level = 0; level < Scene.MAX_LEVELS; level++) {
        const columns: Uint8Array[] = new Array(scene.sizeX);
        for (let x = 0; x < scene.sizeX; x++) {
            const column = new Uint8Array(scene.sizeY);
            for (let y = 0; y < scene.sizeY; y++) {
                column[y] = tileGroundMaterial(scene.tiles[level]?.[x]?.[y]);
            }
            columns[x] = column;
        }
        grid[level] = columns;
    }
    return grid;
}

/** Average shaded colour of a tile's untextured faces (0xRRGGBB), or 0 when it has none. */
function tileGroundColor(tile: SceneTile | undefined): number {
    const tileModel = tile?.tileModel;
    if (!tileModel || tile.skipRender) return 0;
    let r = 0, g = 0, b = 0, count = 0;
    for (const face of tileModel.faces) {
        for (const vertex of face.vertices) {
            if (vertex.textureId !== -1 || vertex.hsl === INVALID_HSL_COLOR || vertex.hsl < 0) continue;
            const rgb = HSL_RGB_MAP[vertex.hsl & 0xffff];
            r += (rgb >> 16) & 0xff;
            g += (rgb >> 8) & 0xff;
            b += rgb & 0xff;
            count++;
        }
    }
    if (count === 0) return 0;
    // Never 0, which means "no colour".
    return ((Math.round(r / count) << 16) | (Math.round(g / count) << 8) | Math.round(b / count)) || 1;
}

/** [level][x][y] tile colour grid over the scene's full heightmap, like buildGroundMaterialGrid. */
function buildGroundColorGrid(scene: Scene): Uint32Array[][] {
    const grid: Uint32Array[][] = new Array(Scene.MAX_LEVELS);
    for (let level = 0; level < Scene.MAX_LEVELS; level++) {
        const columns: Uint32Array[] = new Array(scene.sizeX);
        for (let x = 0; x < scene.sizeX; x++) {
            const column = new Uint32Array(scene.sizeY);
            for (let y = 0; y < scene.sizeY; y++) column[y] = tileGroundColor(scene.tiles[level]?.[x]?.[y]);
            columns[x] = column;
        }
        grid[level] = columns;
    }
    return grid;
}

export type ModelFace = {
    index: number;
    alpha: number;
    priority: number;
    renderLayer?: number;
    textureId: number;
};

export function isModelFaceTransparent(textureLoader: TextureLoader, face: ModelFace): boolean {
    return (
        face.alpha < 0xff || (face.textureId !== -1 && textureLoader.isTransparent(face.textureId))
    );
}

function faceTransparencyToAlpha(transparency: number): number {
    const value = transparency === -1 ? 253 : transparency & 0xff;
    return clamp(256 - value, 0, 0xff);
}

export function getModelFaces(model: Model): ModelFace[] {
    const faces: ModelFace[] = [];

    const faceTransparencies = model.faceAlphas;

    const priorities = model.faceRenderPriorities;
    const renderLayers = model.faceRenderLayers;

    for (let index = 0; index < model.faceCount; index++) {
        let hslC = model.faceColors3[index];

        if (hslC === -2) {
            continue;
        }

        let textureId = -1;
        if (model.faceTextures) {
            textureId = model.faceTextures[index];
        }

        let alpha = 0xff;
        if (faceTransparencies) {
            alpha = faceTransparencyToAlpha(faceTransparencies[index]);
        }

        // Skip fully transparent faces
        if (alpha === 0) {
            continue;
        }

        let priority = 0;
        if (priorities) {
            priority = priorities[index];
        }

        faces.push({
            index,
            alpha,
            priority,
            renderLayer: renderLayers?.[index],
            textureId,
        });
    }

    return faces;
}

/**
 * Optimized version that filters faces by transparency in a single pass.
 * Avoids double allocation: getModelFaces() + filter()
 */
export function getModelFacesFiltered(
    model: Model,
    textureLoader: TextureLoader,
    transparent: boolean,
): ModelFace[] {
    const faces: ModelFace[] = [];

    const faceTransparencies = model.faceAlphas;
    const priorities = model.faceRenderPriorities;
    const renderLayers = model.faceRenderLayers;

    for (let index = 0; index < model.faceCount; index++) {
        let hslC = model.faceColors3[index];

        if (hslC === -2) {
            continue;
        }

        let textureId = -1;
        if (model.faceTextures) {
            textureId = model.faceTextures[index];
        }

        let alpha = 0xff;
        if (faceTransparencies) {
            alpha = faceTransparencyToAlpha(faceTransparencies[index]);
        }

        // Skip fully transparent faces
        if (alpha === 0) {
            continue;
        }

        // Check transparency and filter in one pass
        const isTransparent =
            alpha < 0xff || (textureId !== -1 && textureLoader.isTransparent(textureId));
        if (isTransparent !== transparent) {
            continue;
        }

        let priority = 0;
        if (priorities) {
            priority = priorities[index];
        }

        faces.push({
            index,
            alpha,
            priority,
            renderLayer: renderLayers?.[index],
            textureId,
        });
    }

    // Translucent faces write depth, so their buffer order is their draw order. The OSRS
    // client paints a model's faces lowest priority first: the Aberrant spectre's body
    // (priority 0) comes before its glow shell and eyes (priority 1), which come first in
    // the model and would otherwise hide the body behind the shell.
    if (transparent && faces.some((face) => (face.renderLayer ?? face.priority) !== (faces[0].renderLayer ?? faces[0].priority))) {
        faces.sort((a, b) => (a.renderLayer ?? a.priority) - (b.renderLayer ?? b.priority));
    }

    return faces;
}

/** Opaque and translucent face counts of getModelFaces, without building the list. */
export function countModelFaces(model: Model, textureLoader: TextureLoader, out: Int32Array): void {
    let opaque = 0;
    let transparent = 0;
    const faceTransparencies = model.faceAlphas;
    for (let index = 0; index < model.faceCount; index++) {
        if (model.faceColors3[index] === -2) continue;
        const textureId = model.faceTextures ? model.faceTextures[index] : -1;
        const alpha = faceTransparencies ? faceTransparencyToAlpha(faceTransparencies[index]) : 0xff;
        if (alpha === 0) continue;
        if (alpha < 0xff || (textureId !== -1 && textureLoader.isTransparent(textureId))) transparent++;
        else opaque++;
    }
    out[0] = opaque;
    out[1] = transparent;
}

/**
 * The faces of one model as parallel arrays, shared and reused: a map square adds millions of
 * faces, and one object per face was most of the garbage a teleport made in the map worker.
 */
type PackedFaces = {
    index: Int32Array;
    alpha: Int32Array;
    priority: Int32Array;
    renderLayer: Int32Array; // -1: none
    textureId: Int32Array;
};
let PACKED: PackedFaces = newPackedFaces(4096);
let SORT_SCRATCH: PackedFaces = newPackedFaces(4096);

function newPackedFaces(capacity: number): PackedFaces {
    return {
        index: new Int32Array(capacity),
        alpha: new Int32Array(capacity),
        priority: new Int32Array(capacity),
        renderLayer: new Int32Array(capacity),
        textureId: new Int32Array(capacity),
    };
}

function packedFaces(capacity: number): PackedFaces {
    if (PACKED.index.length < capacity) {
        PACKED = newPackedFaces(Math.max(capacity, PACKED.index.length * 2));
    }
    return PACKED;
}

/** getModelFacesFiltered into the shared packed list; returns the face count. Same faces, same order. */
function fillModelFaces(model: Model, textureLoader: TextureLoader, transparent: boolean): number {
    const packed = packedFaces(model.faceCount);
    const faceTransparencies = model.faceAlphas;
    const priorities = model.faceRenderPriorities;
    const renderLayers = model.faceRenderLayers;
    let count = 0;
    let mixed = false;
    let firstKey = 0;
    for (let index = 0; index < model.faceCount; index++) {
        if (model.faceColors3[index] === -2) continue;
        const textureId = model.faceTextures ? model.faceTextures[index] : -1;
        const alpha = faceTransparencies ? faceTransparencyToAlpha(faceTransparencies[index]) : 0xff;
        if (alpha === 0) continue;
        const isTransparent = alpha < 0xff || (textureId !== -1 && textureLoader.isTransparent(textureId));
        if (isTransparent !== transparent) continue;
        const priority = priorities ? priorities[index] : 0;
        const layer = renderLayers ? renderLayers[index] ?? -1 : -1;
        const key = layer < 0 ? priority : layer;
        if (count === 0) firstKey = key;
        else if (key !== firstKey) mixed = true;
        packed.index[count] = index;
        packed.alpha[count] = alpha;
        packed.priority[count] = priority;
        packed.renderLayer[count] = layer;
        packed.textureId[count] = textureId;
        count++;
    }
    // As getModelFacesFiltered: translucent faces in draw order, lowest priority first (stable).
    if (transparent && mixed) {
        const order = new Int32Array(count);
        for (let i = 0; i < count; i++) order[i] = i;
        const keyOf = (i: number) => (packed.renderLayer[i] < 0 ? packed.priority[i] : packed.renderLayer[i]);
        order.sort((a, b) => keyOf(a) - keyOf(b) || a - b);
        if (SORT_SCRATCH.index.length < count) SORT_SCRATCH = newPackedFaces(packed.index.length);
        const out = SORT_SCRATCH;
        for (let i = 0; i < count; i++) {
            const from = order[i];
            out.index[i] = packed.index[from];
            out.alpha[i] = packed.alpha[from];
            out.priority[i] = packed.priority[from];
            out.renderLayer[i] = packed.renderLayer[from];
            out.textureId[i] = packed.textureId[from];
        }
        SORT_SCRATCH = packed;
        PACKED = out;
    }
    return count;
}

export function createModelInfoTextureData(drawCommands: DrawCommand[]): Uint16Array {
    const instances: ModelInfo[] = [];
    for (const cmd of drawCommands) {
        instances.push(...cmd.instances);
    }
    const instanceCount = instances.length;

    const dataLength = Math.ceil((drawCommands.length * 4 + instanceCount) / 16) * 16;
    const textureData = new Uint16Array(Math.max(dataLength, 16) * 4);
    let dataOffset = 0;
    drawCommands.forEach((cmd, index) => {
        textureData[index * 4] = drawCommands.length + dataOffset;

        dataOffset += cmd.instances.length;
    });

    instances.forEach((data, index) => {
        let offset = drawCommands.length * 4 + index * 4;

        const contourGround = data.contourGround;

        const height = data.heightOffset;
        const planeCullLevel = data.planeCullLevel ?? data.level;

        textureData[offset++] = data.sceneX | (data.level << 14);
        textureData[offset++] = data.sceneZ | (contourGround << 14);
        textureData[offset++] =
            (data.priority & 0x7) |
            ((data.interactId >> 16) << 3) |
            (data.interactType << 4) |
            (planeCullLevel << 6) |
            (Math.round(height / 8) << 8);
        textureData[offset++] = data.interactId;
    });

    return textureData;
}
