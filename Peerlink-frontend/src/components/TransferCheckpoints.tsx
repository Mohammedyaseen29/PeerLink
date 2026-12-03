import { Flag, Trophy } from 'lucide-react';

export function TransferCheckpoints({ progress, complete = false, label }: { progress: number; complete?: boolean; label: string }) {
    const value = complete ? 100 : Math.min(99, Math.max(0, progress));
    const reached = Math.floor(value / 25);
    return <div className="transfer-checkpoints">
        <div className="checkpoint-caption">
            <span role="status">{complete ? <><Trophy size={15} /> Delivery confirmed</> : <><Flag size={14} /> {reached} of 4 checkpoints</>}</span>
            <span>{Math.floor(value)}%</span>
        </div>
        <div className="checkpoint-track" role="progressbar" aria-label={label} aria-valuenow={Math.floor(value)} aria-valuemin={0} aria-valuemax={100}>
            {[0, 25, 50, 75].map(start => <span key={start}><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, (value - start) / 25))})` }} /></span>)}
        </div>
    </div>;
}
