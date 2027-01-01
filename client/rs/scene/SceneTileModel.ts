import {
    INVALID_HSL_COLOR,
    adjustOverlayLight,
    adjustUnderlayLight,
    mixHsl,
    packHsl,
} from "../util/ColorUtil";

const TILE_SIZE = 128;
const HALF_TILE_SIZE = TILE_SIZE / 2;
const QUARTER_TILE_SIZE = TILE_SIZE / 4;
const THREE_QTR_TILE_SIZE = (TILE_SIZE * 3) / 4;

const tileShapeVertexIndices = [
    [1, 3, 5, 7],
    [1, 3, 5, 7],
    [1, 3, 5, 7],
    [1, 3, 5, 7, 6],
    [1, 3, 5, 7, 6],
    [1, 3, 5, 7, 6],
    [1, 3, 5, 7, 6],
    [1, 3, 5, 7, 2, 6],
    [1, 3, 5, 7, 2, 8],
    [1, 3, 5, 7, 2, 8],
    [1, 3, 5, 7, 11, 12],
    [1, 3, 5, 7, 11, 12],
    [1, 3, 5, 7, 13, 14],
];

const tileShapeFaces = [
    [0, 1, 2, 3, 0, 0, 1, 3],
    [1, 1, 2, 3, 1, 0, 1, 3],
    [0, 1, 2, 3, 1, 0, 1, 3],
    [0, 0, 1, 2, 0, 0, 2, 4, 1, 0, 4, 3],
    [0, 0, 1, 4, 0, 0, 4, 3, 1, 1, 2, 4],
    [0, 0, 4, 3, 1, 0, 1, 2, 1, 0, 2, 4],
    [0, 1, 2, 4, 1, 0, 1, 4, 1, 0, 4, 3],
    [0, 4, 1, 2, 0, 4, 2, 5, 1, 0, 4, 5, 1, 0, 5, 3],
    [0, 4, 1, 2, 0, 4, 2, 3, 0, 4, 3, 5, 1, 0, 4, 5],
    [0, 0, 4, 5, 1, 4, 1, 2, 1, 4, 2, 3, 1, 4, 3, 5],
    [0, 0, 1, 5, 0, 1, 4, 5, 0, 1, 2, 4, 1, 0, 5, 3, 1, 5, 4, 3, 1, 4, 2, 3],
    [1, 0, 1, 5, 1, 1, 4, 5, 1, 1, 2, 4, 0, 0, 5, 3, 0, 5, 4, 3, 0, 4, 2, 3],
    [1, 0, 5, 4, 1, 0, 1, 5, 0, 0, 4, 3, 0, 4, 5, 3, 0, 5, 2, 3, 0, 1, 2, 5],
];

type SceneTileFace = {
    isOverlay: boolean;
    vertices: [SceneTileVertex, SceneTileVertex, SceneTileVertex];
};

type SceneTileVertex = {
    x: number;
    y: number;
    z: number;
    hsl: number;
    u: number;
    v: number;
    textureId: number;
};

export class SceneTileModel {
    underlayId = 0;
    overlayId = 0;
    /** On a floor-hole pit: the rim height and the pit bottom (terrain y grows downwards). */
    floorHoleRimY?: number;
    floorHoleBottomY?: number;
    underlayHslSw: number;
    underlayHslSe: number;
    underlayHslNe: number;
    underlayHslNw: number;

    /** Whether a face has the invisible colour (it may still be drawn, with a texture). */
    hasInvisibleFace = false;

    faces: SceneTileFace[] = [];
    // Faces with an invisible overlay colour and no texture. They are never
    // rendered, but stay click-testable like every face of a drawn tile model
    // (invisible bridge decks rely on this).
    hiddenFaces: SceneTileFace[] = [];
    // This can be less than faces.length due to hidden faces
    normalFaceCount: number;

    constructor(
        readonly shape: number,
        readonly rotation: number,
        readonly textureId: number,
        x: number,
        y: number,
        heightSw: number,
        heightSe: number,
        heightNe: number,
        heightNw: number,
        readonly lightSw: number,
        readonly lightSe: number,
        readonly lightNe: number,
        readonly lightNw: number,
        readonly blendUnderlayHslSw: number,
        readonly blendUnderlayHslSe: number,
        readonly blendUnderlayHslNe: number,
        readonly blendUnderlayHslNw: number,
        readonly overlayHsl: number,
        readonly overlayMinimapHsl: number,
        readonly underlayRgb: number,
        readonly overlayRgb: number,
    ) {
        this.shape = shape;
        this.rotation = rotation;

        const underlayHslSw = (this.underlayHslSw = adjustUnderlayLight(
            blendUnderlayHslSw,
            lightSw,
        ));
        const underlayHslSe = (this.underlayHslSe = adjustUnderlayLight(
            blendUnderlayHslSe,
            lightSe,
        ));
        const underlayHslNe = (this.underlayHslNe = adjustUnderlayLight(
            blendUnderlayHslNe,
            lightNe,
        ));
        const underlayHslNw = (this.underlayHslNw = adjustUnderlayLight(
            blendUnderlayHslNw,
            lightNw,
        ));

        const overlayHslSw = adjustOverlayLight(overlayHsl, lightSw);
        const overlayHslSe = adjustOverlayLight(overlayHsl, lightSe);
        const overlayHslNe = adjustOverlayLight(overlayHsl, lightNe);
        const overlayHslNw = adjustOverlayLight(overlayHsl, lightNw);

        this.underlayRgb = underlayRgb;
        this.overlayRgb = overlayRgb;

        const vertexIndices = tileShapeVertexIndices[shape];
        const vertexCount = vertexIndices.length;
        const vertexX = new Array<number>(vertexCount);
        const vertexY = new Array<number>(vertexCount);
        const vertexZ = new Array<number>(vertexCount);
        const underlayHsls = new Array<number>(vertexCount);
        const overlayHsls = new Array<number>(vertexCount);
        const tileX = x * TILE_SIZE;
        const tileY = y * TILE_SIZE;

        for (let i = 0; i < vertexCount; i++) {
            let vertexIndex = vertexIndices[i];
            if ((vertexIndex & 1) === 0 && vertexIndex <= 8) {
                vertexIndex = ((vertexIndex - rotation - rotation - 1) & 7) + 1;
            }

            if (vertexIndex > 8 && vertexIndex <= 12) {
                vertexIndex = ((vertexIndex - 9 - rotation) & 3) + 9;
            }

            if (vertexIndex > 12 && vertexIndex <= 16) {
                vertexIndex = ((vertexIndex - 13 - rotation) & 3) + 13;
            }

            let vertX = 0;
            let vertZ = 0;
            let vertY = 0;
            let vertUnderlayHsl = 0;
            let vertOverlayHsl = 0;

            if (vertexIndex === 1) {
                vertX = tileX;
                vertZ = tileY;
                vertY = heightSw;
                vertUnderlayHsl = underlayHslSw;
                vertOverlayHsl = overlayHslSw;
            } else if (vertexIndex === 2) {
                vertX = tileX + HALF_TILE_SIZE;
                vertZ = tileY;
                vertY = (heightSe + heightSw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslSe, underlayHslSw);
                vertOverlayHsl = (overlayHslSe + overlayHslSw) >> 1;
            } else if (vertexIndex === 3) {
                vertX = tileX + TILE_SIZE;
                vertZ = tileY;
                vertY = heightSe;
                vertUnderlayHsl = underlayHslSe;
                vertOverlayHsl = overlayHslSe;
            } else if (vertexIndex === 4) {
                vertX = tileX + TILE_SIZE;
                vertZ = tileY + HALF_TILE_SIZE;
                vertY = (heightNe + heightSe) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslSe, underlayHslNe);
                vertOverlayHsl = (overlayHslSe + overlayHslNe) >> 1;
            } else if (vertexIndex === 5) {
                vertX = tileX + TILE_SIZE;
                vertZ = tileY + TILE_SIZE;
                vertY = heightNe;
                vertUnderlayHsl = underlayHslNe;
                vertOverlayHsl = overlayHslNe;
            } else if (vertexIndex === 6) {
                vertX = tileX + HALF_TILE_SIZE;
                vertZ = tileY + TILE_SIZE;
                vertY = (heightNe + heightNw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslNw, underlayHslNe);
                vertOverlayHsl = (overlayHslNw + overlayHslNe) >> 1;
            } else if (vertexIndex === 7) {
                vertX = tileX;
                vertZ = tileY + TILE_SIZE;
                vertY = heightNw;
                vertUnderlayHsl = underlayHslNw;
                vertOverlayHsl = overlayHslNw;
            } else if (vertexIndex === 8) {
                vertX = tileX;
                vertZ = tileY + HALF_TILE_SIZE;
                vertY = (heightNw + heightSw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslNw, underlayHslSw);
                vertOverlayHsl = (overlayHslNw + overlayHslSw) >> 1;
            } else if (vertexIndex === 9) {
                vertX = tileX + HALF_TILE_SIZE;
                vertZ = tileY + QUARTER_TILE_SIZE;
                vertY = (heightSe + heightSw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslSe, underlayHslSw);
                vertOverlayHsl = (overlayHslSe + overlayHslSw) >> 1;
            } else if (vertexIndex === 10) {
                vertX = tileX + THREE_QTR_TILE_SIZE;
                vertZ = tileY + HALF_TILE_SIZE;
                vertY = (heightNe + heightSe) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslSe, underlayHslNe);
                vertOverlayHsl = (overlayHslSe + overlayHslNe) >> 1;
            } else if (vertexIndex === 11) {
                vertX = tileX + HALF_TILE_SIZE;
                vertZ = tileY + THREE_QTR_TILE_SIZE;
                vertY = (heightNe + heightNw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslNw, underlayHslNe);
                vertOverlayHsl = (overlayHslNw + overlayHslNe) >> 1;
            } else if (vertexIndex === 12) {
                vertX = tileX + QUARTER_TILE_SIZE;
                vertZ = tileY + HALF_TILE_SIZE;
                vertY = (heightNw + heightSw) >> 1;
                vertUnderlayHsl = mixHsl(underlayHslNw, underlayHslSw);
                vertOverlayHsl = (overlayHslNw + overlayHslSw) >> 1;
            } else if (vertexIndex === 13) {
                vertX = tileX + QUARTER_TILE_SIZE;
                vertZ = tileY + QUARTER_TILE_SIZE;
                vertY = heightSw;
                vertUnderlayHsl = underlayHslSw;
                vertOverlayHsl = overlayHslSw;
            } else if (vertexIndex === 14) {
                vertX = tileX + THREE_QTR_TILE_SIZE;
                vertZ = tileY + QUARTER_TILE_SIZE;
                vertY = heightSe;
                vertUnderlayHsl = underlayHslSe;
                vertOverlayHsl = overlayHslSe;
            } else if (vertexIndex === 15) {
                vertX = tileX + THREE_QTR_TILE_SIZE;
                vertZ = tileY + THREE_QTR_TILE_SIZE;
                vertY = heightNe;
                vertUnderlayHsl = underlayHslNe;
                vertOverlayHsl = overlayHslNe;
            } else {
                vertX = tileX + QUARTER_TILE_SIZE;
                vertZ = tileY + THREE_QTR_TILE_SIZE;
                vertY = heightNw;
                vertUnderlayHsl = underlayHslNw;
                vertOverlayHsl = overlayHslNw;
            }

            vertexX[i] = vertX;
            vertexY[i] = vertY;
            vertexZ[i] = vertZ;
            underlayHsls[i] = vertUnderlayHsl;
            overlayHsls[i] = vertOverlayHsl;
        }

        const tileFaces = tileShapeFaces[shape];
        const faceCount = tileFaces.length / 4;
        this.normalFaceCount = faceCount;

        let tileFaceIndex = 0;

        for (let i = 0; i < faceCount; i++) {
            const isOverlay = tileFaces[tileFaceIndex++] === 1;
            let a = tileFaces[tileFaceIndex++];
            let b = tileFaces[tileFaceIndex++];
            let c = tileFaces[tileFaceIndex++];

            if (a < 4) {
                a = (a - rotation) & 3;
            }

            if (b < 4) {
                b = (b - rotation) & 3;
            }

            if (c < 4) {
                c = (c - rotation) & 3;
            }

            let faceTextureId = -1;
            let hslA = 0;
            let hslB = 0;
            let hslC = 0;
            if (isOverlay) {
                hslA = overlayHsls[a];
                hslB = overlayHsls[b];
                hslC = overlayHsls[c];
                faceTextureId = textureId;
            } else {
                hslA = underlayHsls[a];
                hslB = underlayHsls[b];
                hslC = underlayHsls[c];
            }

            if (hslA === INVALID_HSL_COLOR) this.hasInvisibleFace = true;
            const isHiddenFace = hslA === INVALID_HSL_COLOR && faceTextureId === -1;

            const u0 = (vertexX[a] - tileX) / TILE_SIZE;
            const v0 = (vertexZ[a] - tileY) / TILE_SIZE;

            const u1 = (vertexX[b] - tileX) / TILE_SIZE;
            const v1 = (vertexZ[b] - tileY) / TILE_SIZE;

            const u2 = (vertexX[c] - tileX) / TILE_SIZE;
            const v2 = (vertexZ[c] - tileY) / TILE_SIZE;

            (isHiddenFace ? this.hiddenFaces : this.faces).push({
                isOverlay,
                vertices: [
                    {
                        x: vertexX[a],
                        y: vertexY[a],
                        z: vertexZ[a],
                        hsl: hslA,
                        u: u0,
                        v: v0,
                        textureId: faceTextureId,
                    },
                    {
                        x: vertexX[b],
                        y: vertexY[b],
                        z: vertexZ[b],
                        hsl: hslB,
                        u: u1,
                        v: v1,
                        textureId: faceTextureId,
                    },
                    {
                        x: vertexX[c],
                        y: vertexY[c],
                        z: vertexZ[c],
                        hsl: hslC,
                        u: u2,
                        v: v2,
                        textureId: faceTextureId,
                    },
                ],
            });
        }
    }
}

/** Tile-relative [x, y] of each model vertex index, 0-1 with y pointing north. */
const TILE_VERTEX_POSITIONS: readonly (readonly [number, number])[] = [
    [0, 0],
    [0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5],
    [0.5, 0.25], [0.75, 0.5], [0.5, 0.75], [0.25, 0.5],
    [0.25, 0.25], [0.75, 0.25], [0.75, 0.75], [0.25, 0.75],
];

/**
 * The overlay part of a tile shape as triangles, resolving rotation the way the constructor does.
 * Takes the shape as stored in terrain data, which is one below the model's own shape index.
 */
export function getOverlayShapeTriangles(
    overlayShape: number,
    rotation: number,
): [number, number][][] {
    const vertices = tileShapeVertexIndices[overlayShape + 1].map((index) => {
        if ((index & 1) === 0 && index <= 8) return ((index - rotation - rotation - 1) & 7) + 1;
        if (index > 8 && index <= 12) return ((index - 9 - rotation) & 3) + 9;
        if (index > 12 && index <= 16) return ((index - 13 - rotation) & 3) + 13;
        return index;
    });
    const faces = tileShapeFaces[overlayShape + 1];
    const triangles: [number, number][][] = [];
    for (let i = 0; i < faces.length; i += 4) {
        if (faces[i] !== 1) continue;
        triangles.push(faces.slice(i + 1, i + 4).map((face) => {
            const [x, y] = TILE_VERTEX_POSITIONS[vertices[face < 4 ? (face - rotation) & 3 : face]];
            return [x, y] as [number, number];
        }));
    }
    return triangles;
}
