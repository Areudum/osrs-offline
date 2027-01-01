/** Base64 to bytes and back without an array of characters (Uint8Array.from(text, fn) makes one). */
export function bytesFromBase64(text: string): Int8Array<ArrayBuffer> {
    const binary = atob(text);
    const bytes = new Int8Array(binary.length);
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

export function base64FromBytes(bytes: Int8Array | Uint8Array): string {
    const unsigned = new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let binary = "";
    for (let i = 0; i < unsigned.length; i += 0x2000) binary += String.fromCharCode(...unsigned.subarray(i, i + 0x2000));
    return btoa(binary);
}
