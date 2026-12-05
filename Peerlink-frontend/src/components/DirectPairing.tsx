import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, ScanLine, Share2 } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { MAX_PAIR_LINK, pairLinkType, type PairType } from '../connection/directPairing';
import { buildNearbyInviteUrl, parseNearbyInvite } from '../utils/roomInvite';
import type { SignalingStatus } from '../types';
import { RoomScanDialog } from './RoomScanDialog';
import './room.css';

type Props = {
    active: boolean;
    connected: boolean;
    failed: boolean;
    failure: string | null;
    assistedRoom: string | null;
    status: SignalingStatus;
    connectNearby: (room?: string) => void;
    retrySetup: () => void;
    start: (invitation?: string) => Promise<string>;
    finish: (reply: string) => Promise<void>;
    leave: () => void;
};

const REPLY_CHANNEL = 'peerlink-direct-reply';

export function DirectPairing({ active, connected, failed, failure, assistedRoom, status, connectNearby, retrySetup, start, finish, leave }: Props) {
    const [step, setStep] = useState<'choose' | 'invite' | 'reply' | 'waiting'>('choose');
    const [code, setCode] = useState('');
    const [output, setOutput] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [scanner, setScanner] = useState(false);
    const [copied, setCopied] = useState(false);
    const [showPaste, setShowPaste] = useState(false);
    const [incomingLink, setIncomingLink] = useState<{ url: string; type: PairType } | null>(null);
    const [forwarded, setForwarded] = useState(false);
    const running = useRef(false);
    const outputLabel = step === 'reply' ? 'Invitation' : 'Reply';

    useEffect(() => {
        const readLink = () => {
            const url = window.location.href;
            const type = pairLinkType(url);
            if (!type) return;
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
            setIncomingLink({ url, type });
            setForwarded(false);
        };
        readLink();
        window.addEventListener('hashchange', readLink);
        return () => window.removeEventListener('hashchange', readLink);
    }, []);

    const run = async (type: PairType, incoming?: string, onReplyAccepted?: () => void) => {
        if (running.current) return;
        const nearbyRoom = type === 'offer' && incoming && parseNearbyInvite(incoming);
        if (nearbyRoom) {
            connectNearby(nearbyRoom);
            return;
        }
        running.current = true;
        setBusy(true); setError(''); setCopied(false);
        try {
            if (type === 'answer') {
                await finish(incoming ?? code);
                onReplyAccepted?.();
                setOutput('');
                setStep('waiting');
            } else {
                const generated = await start(incoming);
                setOutput(generated);
                setStep(incoming === undefined ? 'reply' : 'waiting');
            }
            setCode('');
            setShowPaste(false);
            setIncomingLink(null);
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Pairing failed. Try again.'); }
        finally { running.current = false; setBusy(false); }
    };
    const runReply = useRef(run);
    runReply.current = run;
    useEffect(() => {
        if (step !== 'reply' || failed || typeof BroadcastChannel !== 'function') return;
        const channel = new BroadcastChannel(REPLY_CHANNEL);
        channel.onmessage = ({ data }) => {
            if (typeof data?.id !== 'string' || typeof data.url !== 'string' || pairLinkType(data.url) !== 'answer') return;
            void runReply.current('answer', data.url, () => {
                try { channel.postMessage({ accepted: data.id }); } catch { /* The invitation was closed. */ }
            });
        };
        return () => { channel.onmessage = null; channel.close(); };
    }, [step, failed]);

    const forwardReply = async (url: string) => {
        if (running.current) return;
        if (typeof BroadcastChannel !== 'function') {
            setError('Copy the reply link and paste it in the original invitation tab.');
            return;
        }
        running.current = true;
        setBusy(true); setError('');
        const id = crypto.randomUUID();
        const channel = new BroadcastChannel(REPLY_CHANNEL);
        try {
            const accepted = await new Promise<boolean>(resolve => {
                const timer = window.setTimeout(() => resolve(false), 3000);
                channel.onmessage = ({ data }) => {
                    if (data?.accepted !== id) return;
                    clearTimeout(timer);
                    resolve(true);
                };
                channel.postMessage({ id, url });
            });
            if (accepted) setForwarded(true);
            else setError('Open the original invitation tab. Scan the reply there or paste this link.');
        } finally { channel.close(); running.current = false; setBusy(false); }
    };

    const nearbyUrl = assistedRoom ? buildNearbyInviteUrl(assistedRoom) : null;
    const copy = async () => {
        const url = nearbyUrl || output || incomingLink?.url;
        if (!url) return;
        try { await navigator.clipboard.writeText(url); setCopied(true); }
        catch { setError('Clipboard access is unavailable. Scan the QR or use Share link.'); }
    };
    const share = async () => {
        try { await navigator.share({ title: 'PeerLink ' + (nearbyUrl ? 'pairing' : outputLabel.toLowerCase()), url: nearbyUrl || output }); }
        catch (cause) {
            if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError('Sharing is unavailable. Use Copy link.');
        }
    };
    if (assistedRoom) {
        const waiting = status === 'waiting';
        const offline = status === 'offline';
        const unavailable = status === 'unsupported' || status === 'full' || failed;
        const title = connected ? 'Devices paired.' : waiting ? 'Scan to pair' : offline ? 'Pairing service unavailable'
            : unavailable ? 'Unable to pair' : 'Connecting devices…';
        const detail = connected ? 'Send files in either direction. Save received files before leaving this session.'
            : waiting ? 'Scan the QR with the other device’s camera or open the link there. PeerLink connects automatically.'
            : offline ? 'Retry setup or close pairing to pair offline on the same network.'
            : status === 'full' ? 'Both slots in this pairing are taken. Close pairing and start again.'
            : status === 'unsupported' ? 'Open PeerLink in a browser with WebRTC support.'
            : failed ? 'Check that both devices are on the same Wi-Fi or hotspot, then try again.'
            : 'Keep both devices on the same Wi-Fi or hotspot.';
        return <section className="connect-card direct-pair" aria-labelledby="direct-title">
            <div className="connect-card-topline"><span className="connect-card-label"><Link2 size={16} /> Direct pairing</span></div>
            <div className="connect-card-intro">
                <h2 id="direct-title" aria-live="polite">{title}</h2>
                <p>{detail}</p>
            </div>
            {waiting && nearbyUrl && <div className="direct-code">
                <QRCodeSVG value={nearbyUrl} size={264} level="M" marginSize={4} role="img" aria-label="Pairing QR code" />
                <div className="direct-actions">
                    <button className="btn btn-secondary" onClick={() => void copy()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy pairing link'}</button>
                    {typeof navigator.share === 'function' && <button className="btn btn-secondary" onClick={() => void share()}><Share2 size={15} />Share link</button>}
                </div>
            </div>}
            {offline && !connected && <button className="btn btn-secondary" onClick={retrySetup}>Retry setup</button>}
            {error && <p className="connect-input-error" role="alert">{error}</p>}
            <button className="connect-leave-button" onClick={leave}>{connected ? 'Leave direct session' : 'Close pairing'}</button>
        </section>;
    }
    const scanType = step === 'reply' ? 'answer' : 'offer';
    const title = connected ? 'Devices paired.'
        : failed ? 'Connection ended.'
        : step === 'reply' ? 'Waiting for the reply'
        : step === 'waiting' ? output ? 'Reply ready' : 'Connecting devices…'
        : 'Pair nearby devices.';

    return <section className="connect-card direct-pair" aria-labelledby="direct-title">
        <div className="connect-card-topline"><span className="connect-card-label"><Link2 size={16} /> Direct pairing</span></div>
        <div className="connect-card-intro">
            <h2 id="direct-title" aria-live="polite">{title}</h2>
            <p>{connected ? 'Send files in either direction. Save received files before leaving this session.'
                : failed ? failure
                : step === 'waiting' && !output ? 'Reply accepted. Keep both tabs open while PeerLink checks the connection.'
                : 'Connect both devices to the same Wi-Fi or hotspot.'}</p>
        </div>
        {!connected && !failed && <>
            {incomingLink && <div className="direct-code">
                <p role="status">{forwarded ? 'Reply delivered. Return to your original invitation tab.'
                    : incomingLink.type === 'offer' ? 'Invitation ready. Accept it to show your reply.'
                        : 'Send this reply back to your original invitation tab.'}</p>
                {!forwarded && <div className="direct-actions">
                    <button className="btn btn-primary" disabled={busy} onClick={() => {
                        if (incomingLink.type === 'answer' && step !== 'reply') void forwardReply(incomingLink.url);
                        else void run(incomingLink.type, incomingLink.url);
                    }}>{incomingLink.type === 'offer' ? 'Accept invitation' : step === 'reply' ? 'Connect devices' : 'Return reply to invitation'}</button>
                    {incomingLink.type === 'answer' && !active && <button className="btn btn-secondary" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy reply link'}</button>}
                    <button className="btn btn-secondary" disabled={busy} onClick={() => { setIncomingLink(null); setError(''); }}>Dismiss link</button>
                </div>}
            </div>}
            {!incomingLink && step === 'choose' && <div className="direct-actions">
                <button className="btn btn-primary" disabled={busy} onClick={() => connectNearby()}>Show pairing QR</button>
                <button className="btn btn-secondary" disabled={busy} onClick={() => setStep('invite')}>Use an invitation</button>
                <button className="connect-leave-button" disabled={busy} onClick={() => void run('offer')}>Pair offline</button>
            </div>}
            {output && <div className="direct-code">
                <p>{step === 'reply' ? 'Open and accept this invitation on the second device. Then scan its reply or paste the reply link here.'
                    : 'Return this reply to the original invitation tab. Scan it there or copy the reply link and paste it there.'}</p>
                {output.length <= 2000 && <QRCodeSVG value={output} size={300} level={output.length <= 1500 ? 'M' : 'L'} marginSize={4} role="img" aria-label={outputLabel + ' QR code'} />}
                {output.length > 2000 && <p>Share or copy the link to open it on the other device.</p>}
                <div className="direct-actions">
                    <button className="btn btn-secondary" onClick={() => void copy()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy ' + outputLabel.toLowerCase() + ' link'}</button>
                    {typeof navigator.share === 'function' && <button className="btn btn-secondary" onClick={() => void share()}><Share2 size={15} />Share link</button>}
                </div>
            </div>}
            {!incomingLink && (step === 'invite' || step === 'reply') && <>
                <div className="direct-actions">
                    <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setScanner(true)}><ScanLine size={16} />{step === 'reply' ? 'Scan reply' : 'Scan invitation'}</button>
                    <button type="button" className="btn btn-secondary" disabled={busy} aria-expanded={showPaste} onClick={() => setShowPaste(!showPaste)}>
                        {step === 'reply' ? 'Paste reply link' : 'Paste invitation link'}
                    </button>
                </div>
                {showPaste && <form onSubmit={event => { event.preventDefault(); void run(scanType, code.trim()); }}>
                    <label htmlFor="direct-input">{step === 'invite' ? 'Invitation link' : 'Reply link'}</label>
                    <input id="direct-input" type="password" autoComplete="off" value={code} onChange={event => setCode(event.target.value)}
                        maxLength={MAX_PAIR_LINK} spellCheck={false} disabled={busy} />
                    <button className="btn btn-primary" type="submit" disabled={busy || !code.trim()}>{step === 'invite' ? 'Accept invitation' : 'Connect devices'}</button>
                </form>}
            </>}
            {busy && <p role="status">{step === 'reply' ? 'Checking the reply…' : 'Preparing pairing…'}</p>}
            {error && <p className="connect-input-error" role="alert">{error}</p>}
            <RoomScanDialog isOpen={scanner} onClose={() => setScanner(false)} direct={{ type: scanType, scanned: value => void run(scanType, value) }} />
        </>}
        {active && <button className="connect-leave-button" onClick={leave}>{connected ? 'Leave direct session' : failed ? 'Start over' : 'Close pairing'}</button>}
    </section>;
}
