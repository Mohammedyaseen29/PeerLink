import { useState } from 'react';
import { Check, Copy, Link2, QrCode, ScanLine } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { MAX_PAIR_CODE } from '../connection/directPairing';
import { RoomScanDialog } from './RoomScanDialog';
import './room.css';

type Props = {
    active: boolean;
    connected: boolean;
    failed: boolean;
    start: (invitation?: string) => Promise<string>;
    finish: (reply: string) => Promise<void>;
    leave: () => void;
};

export function DirectPairing({ active, connected, failed, start, finish, leave }: Props) {
    const [step, setStep] = useState<'choose' | 'invite' | 'reply' | 'waiting'>('choose');
    const [code, setCode] = useState('');
    const [output, setOutput] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [scanner, setScanner] = useState(false);
    const [showQr, setShowQr] = useState(false);
    const [copied, setCopied] = useState(false);
    const outputLabel = step === 'reply' ? 'Your invitation' : 'Your reply';
    const run = async (incoming?: string) => {
        if (busy) return;
        setBusy(true); setError(''); setCopied(false);
        try {
            if (step === 'reply') {
                await finish(incoming ?? code);
                setOutput('');
                setStep('waiting');
            } else {
                const generated = await start(incoming);
                setOutput(generated);
                setStep(incoming === undefined ? 'reply' : 'waiting');
                setShowQr(new TextEncoder().encode(generated).length <= 2000);
            }
            setCode('');
        } catch (cause) { setError(cause instanceof Error ? cause.message : 'Pairing failed. Try again.'); }
        finally { setBusy(false); }
    };
    const copy = async () => {
        try { await navigator.clipboard.writeText(output); setCopied(true); }
        catch { setError('Select the code and copy it manually.'); }
    };
    return <section className="connect-card direct-pair" aria-labelledby="direct-title">
        <div className="connect-card-topline"><span className="connect-card-label"><Link2 size={16} /> Direct pairing</span></div>
        <div className="connect-card-intro">
            <h2 id="direct-title">{connected ? 'Devices paired.' : failed ? 'Connection ended.' : 'Pair nearby devices.'}</h2>
            <p>{connected ? 'Send files in either direction. Save received files before leaving this session.'
                : failed ? 'Start a new invitation with both devices on the same Wi-Fi or hotspot.'
                : 'Use the same Wi-Fi or hotspot. Exchange two codes to connect without a server.'}</p>
        </div>
        {!connected && !failed && <>
            {step === 'choose' && <div className="direct-actions">
                <button className="btn btn-primary" disabled={busy} onClick={() => void run()}>Create invitation</button>
                <button className="btn btn-secondary" disabled={busy} onClick={() => setStep('invite')}>Use an invitation</button>
            </div>}
            {output && <div className="direct-code">
                <p>{step === 'reply' ? 'On the second device, choose “Use an invitation” and scan or paste this code.' : 'Return this reply to the device that created the invitation.'}</p>
                {showQr && <QRCodeSVG value={output} size={280} level="L" marginSize={4} role="img" aria-label={outputLabel + ' QR code'} />}
                <label htmlFor="direct-output">{outputLabel}</label>
                <textarea id="direct-output" readOnly value={output} rows={2} onFocus={e => e.target.select()} spellCheck={false} />
                <div className="direct-actions">
                    <button className="btn btn-secondary" onClick={() => void copy()}>{copied ? <Check size={15} /> : <Copy size={15} />}{copied ? 'Copied' : 'Copy code'}</button>
                    {new TextEncoder().encode(output).length <= 2000 && <button className="btn btn-secondary" onClick={() => setShowQr(!showQr)}><QrCode size={15} />{showQr ? 'Hide QR' : 'Show QR'}</button>}
                </div>
            </div>}
            {(step === 'invite' || step === 'reply') && <form onSubmit={event => { event.preventDefault(); void run(code.trim()); }}>
                <label htmlFor="direct-input">{step === 'invite' ? 'Invitation from the first device' : 'Reply from the second device'}</label>
                <textarea id="direct-input" value={code} onChange={event => setCode(event.target.value)} rows={2} maxLength={MAX_PAIR_CODE} spellCheck={false} />
                <div className="direct-actions">
                    <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => setScanner(true)}><ScanLine size={16} />Scan code</button>
                    <button className="btn btn-primary" type="submit" disabled={busy || !code.trim()}>{step === 'invite' ? 'Create reply' : 'Connect devices'}</button>
                </div>
            </form>}
            {busy && <p role="status">Preparing the connection…</p>}
            {step === 'waiting' && <p role="status">Waiting for the devices to connect…</p>}
            {error && <p className="connect-input-error" role="alert">{error}</p>}
            <RoomScanDialog isOpen={scanner} onClose={() => setScanner(false)} direct={{ type: step === 'invite' ? 'offer' : 'answer', scanned: value => void run(value) }} />
        </>}
        {active && <button className="connect-leave-button" onClick={leave}>{connected ? 'Leave direct session' : 'Close pairing'}</button>}
    </section>;
}
