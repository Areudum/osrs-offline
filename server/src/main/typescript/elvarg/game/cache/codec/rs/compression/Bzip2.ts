const bzip2 = require("bzip2");

export class Bzip2 {
    static bzip2Header = new Uint8Array("BZh1".split("").map((char) => char.charCodeAt(0)));

    static decompress(compressed: Uint8Array, actualSize: number): Int8Array {
        const compressedBzip = new Uint8Array(compressed.length + 4);
        compressedBzip.set(Bzip2.bzip2Header, 0);
        compressedBzip.set(compressed, 4);

        // bzip2.simple, block by block. Its loop tests each block with `!= -1`, which turns the
        // whole block into a string every time: most of the garbage of a cache load.
        const bits = bzip2.array(compressedBzip);
        const size = bzip2.header(bits);
        const blocks: Uint8Array[] = [];
        let length = 0;
        for (let block = bzip2.decompress(bits, size); block !== -1; block = bzip2.decompress(bits, size)) {
            blocks.push(block);
            length += block.byteLength;
        }
        // A copy, as bzip2.simple made: a block is a view of a buffer the size of a full block.
        const result = new Int8Array(length);
        let offset = 0;
        for (const block of blocks) {
            result.set(block, offset);
            offset += block.byteLength;
        }
        return result;
    }
}
