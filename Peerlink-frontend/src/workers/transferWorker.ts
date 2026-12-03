// One file and one bounded read batch live in this worker at a time.
let file: File | null = null;
let generation = 0;
let tryCompression = true;
const MAX_CHUNK_SIZE = 64 * 1024 - 128;
const MAX_BATCH_CHUNKS = 32;
self.onmessage = async ({ data: msg }) => {
    if (msg.type === 'load') { file = msg.file; tryCompression = true; generation++; return; }
    if (msg.type === 'clear') { file = null; generation++; return; }
    const current = generation;
    try {
        if (!file) throw new Error('No source file');
        if (typeof msg.fileId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(msg.fileId) ||
            !Number.isSafeInteger(msg.start) || msg.start < 0 || !Number.isSafeInteger(msg.count) || msg.count < 1 || msg.count > MAX_BATCH_CHUNKS ||
            !Number.isSafeInteger(msg.start + msg.count) || !Number.isSafeInteger(msg.chunkSize) || msg.chunkSize < 1 || msg.chunkSize > MAX_CHUNK_SIZE) {
            throw new Error('Invalid bounded file read request');
        }
        const totalChunks = Math.ceil(file.size / msg.chunkSize);
        if (msg.start >= totalChunks || msg.start + msg.count > totalChunks) throw new Error('File read request is outside the source file');
        const id = new TextEncoder().encode(msg.fileId);
        const block = await file.slice(msg.start * msg.chunkSize, (msg.start + msg.count) * msg.chunkSize).arrayBuffer();
        const chunks = Array.from({ length: msg.count }, (_, i) => {
            const offset = i * msg.chunkSize;
            return new Uint8Array(block, offset, Math.min(msg.chunkSize, block.byteLength - offset));
        });
        const hashes = await Promise.all(chunks.map(bytes => crypto.subtle.digest('SHA-256', bytes)));
        const packets: ArrayBuffer[] = [];
        for (const [i, bytes] of chunks.entries()) {
            let payload = bytes;
            if (msg.deflate && tryCompression && bytes.length >= 512 && typeof CompressionStream === 'function') {
                const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate'));
                const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
                if (compressed.length <= bytes.length * 0.9) payload = compressed;
                else tryCompression = false;
            }
            const packet = new ArrayBuffer(38 + id.length + payload.byteLength);
            const view = new DataView(packet);
            view.setUint16(0, id.length | (payload === bytes ? 0 : 0x8000), true);
            view.setUint32(2, msg.start + i, true);
            new Uint8Array(packet, 6, id.length).set(id);
            new Uint8Array(packet, 6 + id.length, 32).set(new Uint8Array(hashes[i]));
            new Uint8Array(packet, 38 + id.length).set(payload);
            packets.push(packet);
        }
        if (generation === current) self.postMessage({ requestId: msg.requestId, packets }, { transfer: packets });
    } catch (error) {
        if (generation === current) self.postMessage({ requestId: msg.requestId, error: String(error) });
    }
};
export {};
