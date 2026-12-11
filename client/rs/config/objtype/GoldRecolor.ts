import { ModelData } from "../../model/ModelData";

/**
 * Gilded items (custom, server plugins/gilded): every face of the item's models in gold. A face
 * keeps its own lightness, so the model's shading and detail stay, while its hue and saturation
 * become gold's. Textured faces lose their texture and go gold at a middle light.
 *
 * OSRS HSL: (hue << 10) | (saturation << 7) | lightness, hue 0-63, saturation 0-7, lightness 0-127.
 */
const GOLD_HUE = 8;
const GOLD_SATURATION = 6;
const TEXTURED_LIGHTNESS = 70;
/** Gold looks brown when dark and white when light: the lightness is held between these. */
const MIN_LIGHTNESS = 28;
const MAX_LIGHTNESS = 110;

export function goldColour(colour: number): number {
    const lightness = Math.max(MIN_LIGHTNESS, Math.min(MAX_LIGHTNESS, colour & 127));
    return (GOLD_HUE << 10) | (GOLD_SATURATION << 7) | lightness;
}

export function gildModel(model: ModelData): void {
    const colours = model.faceColors;
    if (!colours) return;
    const textures = model.faceTextures;
    for (let face = 0; face < colours.length; face++) {
        if (textures && textures[face] !== -1) {
            textures[face] = -1;
            colours[face] = goldColour(TEXTURED_LIGHTNESS);
        } else {
            colours[face] = goldColour(colours[face]);
        }
    }
}
