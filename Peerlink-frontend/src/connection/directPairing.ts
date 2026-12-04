const MAX_PAIR_CODE = 32 * 1024;
export const MAX_PAIR_LINK = 48 * 1024;
type PairCode = { version: 1; room: string; name: string; type: 'offer' | 'answer'; sdp: string };
export type PairType = PairCode['type'];

export function pairLinkType(value: string, base = window.location.href): PairType | undefined {
    if (value.length > MAX_PAIR_LINK) return;
    try {
        const url = new URL(value, base);
        if (url.origin !== new URL(base).origin) return;
        return /^#pair=(offer|answer)\.[gz][A-Za-z0-9_-]+$/.exec(url.hash)?.[1] as PairType | undefined;
    } catch { return; }
}

export async function decodePairLink(value: string, type: PairType): Promise<PairCode> {
    const input = value.trim();
    // Accept an existing JSON invitation when it is pasted or scanned.
    if (input.startsWith('{')) return parsePairCode(input, type);
    if (pairLinkType(input) !== type) throw new Error(pairCodeError(type));
    try {
        const [tag, payload] = new URL(input, window.location.href).hash.slice(6).split('.');
        const bytes = Uint8Array.from(atob(payload.slice(1).replaceAll('-', '+').replaceAll('_', '/')), char => char.charCodeAt(0));
        const stream = new Blob([bytes]).stream();
        const reader = (payload[0] === 'g' ? stream.pipeThrough(new DecompressionStream('gzip')) : stream).getReader();
        const decoder = new TextDecoder('utf-8', { fatal: true });
        let text = '';
        let size = 0;
        try {
            while (true) {
                const { value: chunk, done } = await reader.read();
                if (done) break;
                size += chunk.byteLength;
                if (size > MAX_PAIR_CODE) {
                    await reader.cancel();
                    throw new Error('Pairing link is too large.');
                }
                text += decoder.decode(chunk, { stream: true });
            }
            text += decoder.decode();
        } finally { reader.releaseLock(); }
        const [room, name, sdp] = JSON.parse(text);
        return validatePairCode({ version: 1, room, name, type: tag, sdp }, type);
    } catch { throw new Error(pairCodeError(type)); }
}

async function encodePairLink(code: PairCode) {
    const text = JSON.stringify([code.room, code.name, code.sdp]);
    const bytes = new TextEncoder().encode(text);
    if (bytes.byteLength > MAX_PAIR_CODE) throw new Error('Too many local network addresses to create a pairing link.');
    const gzip = typeof CompressionStream === 'function' && typeof DecompressionStream === 'function';
    const payload = gzip
        ? new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer())
        : bytes;
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = 'pair=' + code.type + '.' + (gzip ? 'g' : 'z') +
        btoa(String.fromCharCode(...payload)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    return url.href;
}

function pairCodeError(type: PairType) {
    return type === 'offer' ? 'Use the invitation link from the first device.' : 'Use the reply link from the second device.';
}

export function parsePairCode(text: string, type: PairType): PairCode {
    let code: PairCode | undefined;
    if (text.length <= MAX_PAIR_CODE) {
        try { code = JSON.parse(text); } catch { /* Report a readable pairing error below. */ }
    }
    return validatePairCode(code, type);
}

function validatePairCode(code: unknown, type: PairType): PairCode {
    const value = code as Partial<PairCode> | undefined;
    if (!value || value.version !== 1 || value.type !== type || typeof value.room !== 'string' ||
        !/^direct-[a-f0-9-]{36}$/.test(value.room) || typeof value.name !== 'string' || value.name.length > 64 ||
        typeof value.sdp !== 'string' || !value.sdp.startsWith('v=0')) {
        throw new Error(pairCodeError(type));
    }
    const lines = value.sdp.split(/\r?\n/);
    const candidates = lines.filter(line => line.startsWith('a=candidate:'));
    if (lines.filter(line => line.startsWith('m=')).length !== 1 || !lines.some(line => line.startsWith('m=application ')) ||
        !candidates.length || candidates.some(line => line.split(/\s+/)[7] !== 'host')) {
        throw new Error('Direct pairing needs a local network address. Connect both devices to the same Wi-Fi or hotspot.');
    }
    return value as PairCode;
}

export async function localPairCode(pc: RTCPeerConnection, room: string, name: string, signal: AbortSignal) {
    await pc.setLocalDescription();
    signal.throwIfAborted();
    if (pc.iceGatheringState !== 'complete') {
        await new Promise<void>((resolve, reject) => {
            const finish = (error?: Error) => {
                clearTimeout(timer);
                pc.removeEventListener('icegatheringstatechange', update);
                signal.removeEventListener('abort', abort);
                if (error) reject(error); else resolve();
            };
            const update = () => { if (pc.iceGatheringState === 'complete') finish(); };
            const abort = () => finish(new Error('Pairing closed.'));
            const timer = window.setTimeout(() => finish(new Error('Local address discovery timed out. Try again on the same Wi-Fi.')), 15000);
            pc.addEventListener('icegatheringstatechange', update);
            signal.addEventListener('abort', abort, { once: true });
            update();
        });
    }
    signal.throwIfAborted();
    const description = pc.localDescription;
    if (!description || (description.type !== 'offer' && description.type !== 'answer')) throw new Error('Unable to create a pairing code.');
    const code = validatePairCode({ version: 1, room, name, type: description.type, sdp: description.sdp }, description.type);
    return encodePairLink(code);
}
