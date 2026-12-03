export const MAX_PAIR_CODE = 32 * 1024;
type PairCode = { version: 1; room: string; name: string; type: 'offer' | 'answer'; sdp: string };

export function parsePairCode(text: string, type: PairCode['type']): PairCode {
    let code: PairCode | undefined;
    if (text.length <= MAX_PAIR_CODE) {
        try { code = JSON.parse(text); } catch { /* Report a readable pairing error below. */ }
    }
    if (!code || code.version !== 1 || code.type !== type || typeof code.room !== 'string' ||
        !/^direct-[a-f0-9-]{36}$/.test(code.room) || typeof code.name !== 'string' || code.name.length > 64 ||
        typeof code.sdp !== 'string' || !code.sdp.startsWith('v=0')) {
        throw new Error(type === 'offer' ? 'Scan or paste the invitation from the first device.' : 'Scan or paste the reply from the second device.');
    }
    const lines = code.sdp.split(/\r?\n/);
    const candidates = lines.filter(line => line.startsWith('a=candidate:'));
    if (lines.filter(line => line.startsWith('m=')).length !== 1 || !lines.some(line => line.startsWith('m=application ')) ||
        !candidates.length || candidates.some(line => line.split(/\s+/)[7] !== 'host')) {
        throw new Error('Direct pairing needs a local network address. Connect both devices to the same Wi-Fi or hotspot.');
    }
    return code;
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
    const text = JSON.stringify({ version: 1, room, name, type: description.type, sdp: description.sdp });
    parsePairCode(text, description.type);
    return text;
}
