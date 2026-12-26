/**
 * Copies of the game's own textures in other colours (custom): same picture, same movement. The forged
 * Fire cape's lava uses them, one for each tier (server/plugins/forge/forge/Look.Forge.js names the ids).
 * `ramp` runs from the texture's darkest colour to its brightest. Each copy takes a layer of the world's
 * texture array; phones may only have 256 layers, and 254 are in use with these.
 */
export type TintedTexture = { id: number; base: number; ramp: number[] };

const LAVA = 40;

export const TINTED_TEXTURES: TintedTexture[] = [
    { id: 29000, base: LAVA, ramp: [0x3a2a0c, 0x7a5c1e, 0xb88a34, 0xe0b050] }, // I: molten brass
    { id: 29001, base: LAVA, ramp: [0x5a0a04, 0xa81408, 0xe03010, 0xff6a2a] }, // II: red
    { id: 29002, base: LAVA, ramp: [0x240806, 0x4e120a, 0x9a2008, 0xf0500c] }, // III: ember
    { id: 29003, base: LAVA, ramp: [0x140605, 0x2c0d08, 0x8a2c06, 0xff8c14] }, // IV: dark crust, orange
    { id: 29004, base: LAVA, ramp: [0x0c0504, 0x1c0b06, 0xb05a04, 0xffc21c] }, // V: black crust, gold
];

const light = (rgb: number) => ((rgb >> 16) & 255) * 0.3 + ((rgb >> 8) & 255) * 0.59 + (rgb & 255) * 0.11;

/** The palette in the ramp's colours, by how light each colour is. Black stays black: it is see-through. */
export function tintPalette(palette: Int32Array | number[], ramp: number[]): void {
    const lights = Array.from(palette).filter((rgb) => rgb !== 0).map(light);
    const low = Math.min(...lights);
    const span = Math.max(...lights) - low || 1;
    for (let i = 0; i < palette.length; i++) {
        if (palette[i] === 0) continue;
        const at = ((light(palette[i]) - low) / span) * (ramp.length - 1);
        const step = Math.min(Math.floor(at), ramp.length - 2);
        const mix = (shift: number) => {
            const from = (ramp[step] >> shift) & 255;
            const to = (ramp[step + 1] >> shift) & 255;
            return Math.round(from + (to - from) * (at - step)) << shift;
        };
        palette[i] = mix(16) | mix(8) | mix(0) || 1;
    }
}
