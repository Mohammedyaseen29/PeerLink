import { useCallback, useImperativeHandle, useMemo, useState, type Ref } from "react";
import { Archive, Check, ChevronDown, Download, Eye, File, FileAudio, FileImage, FileText, FileVideo, FolderDown, Inbox, LoaderCircle, Search, Trash2, X } from "lucide-react";
import type { DownloadFailure, FileMetadata } from "../ProgressDB";
import { formatBytes, getFileIconType, isPreviewable } from "../utils/helpers";
import { filesOnlyOnPeer } from "../utils/receivedFiles";
import "./transfer-workspace.css";
import "./received-files.css";

interface ReceivedFilesProps {
    files: FileMetadata[];
    onlineFiles: FileMetadata[];
    onDownload: (file: FileMetadata) => Promise<void>;
    onDownloadSelected: (files: readonly FileMetadata[], onFileFinished: () => void) => Promise<DownloadFailure[]>;
    onPreview: (file: FileMetadata) => void | Promise<void>;
    onDelete: (file: FileMetadata) => void;
    onClearRoom: () => void;
    previewFirst?: boolean;
    ref?: Ref<ReceivedFilesHandle>;
}
export interface ReceivedFilesHandle {
    showReceived: () => void;
}
const fileIcons = { image: FileImage, video: FileVideo, audio: FileAudio, pdf: FileText, text: FileText, archive: Archive, file: File };
type FileKind = "all" | "image" | "video" | "document" | "other";
function matchesKind(file: FileMetadata, kind: FileKind) {
    const type = getFileIconType(file.mimeType);
    return kind === "all" || (kind === "document" ? type === "pdf" || type === "text"
        : kind === "other" ? !["image", "video", "pdf", "text"].includes(type) : type === kind);
}

const isComplete = (file: FileMetadata) => file.status === "complete" && file.receivedChunks === file.totalChunks;

export function ReceivedFiles({ files, onlineFiles, onDownload, onDownloadSelected, onPreview, onDelete, onClearRoom, previewFirst = false, ref }: ReceivedFilesProps) {
    const [downloading, setDownloading] = useState<Set<string>>(() => new Set());
    const [previewing, setPreviewing] = useState<string | null>(null);
    const [downloadErrors, setDownloadErrors] = useState<Record<string, string>>({});
    const [selected, setSelected] = useState<Set<string>>(() => new Set());
    const [batch, setBatch] = useState<{ finished: number; total: number } | null>(null);
    const [batchError, setBatchError] = useState("");
    const [tab, setTab] = useState<"received" | "peer" | null>(null);
    const [query, setQuery] = useState("");
    const [kind, setKind] = useState<FileKind>("all");
    const [page, setPage] = useState(0);
    const peerFiles = useMemo(() => filesOnlyOnPeer(files, onlineFiles), [files, onlineFiles]);
    const localFiles = useMemo(() => [...files].sort((a, b) =>
        (b.completedAt ?? b.createdAt) - (a.completedAt ?? a.createdAt)), [files]);
    const online = tab === "peer" ? peerFiles.length > 0 : tab === "received" ? false : files.length === 0 && peerFiles.length > 0;
    const entries = online ? peerFiles : localFiles;
    const filtered = useMemo(() => {
        const search = query.trim().toLocaleLowerCase();
        return entries.filter(file => matchesKind(file, kind) && (!search || `${file.name} ${file.path || ""} ${file.sourceName || ""}`.toLocaleLowerCase().includes(search)));
    }, [entries, query, kind]);
    const pageCount = Math.max(1, Math.ceil(filtered.length / 50));
    const visiblePage = Math.min(page, pageCount - 1);
    const visibleEntries = filtered.slice(visiblePage * 50, (visiblePage + 1) * 50);
    const totalSize = entries.reduce((sum, file) => sum + file.size, 0);
    const hasFilters = Boolean(query.trim()) || kind !== "all";
    const selectable = online ? [] : filtered.filter(isComplete);
    const selectedFiles = localFiles.filter(file => isComplete(file) && selected.has(file.fileId));
    const allSelected = selectable.length > 0 && selectable.every(file => selected.has(file.fileId));
    const someSelected = selectable.some(file => selected.has(file.fileId));
    const setFilesSelected = (files: readonly FileMetadata[], checked: boolean) => {
        setBatchError("");
        setSelected(current => {
            const next = new Set(current);
            for (const { fileId } of files) {
                if (checked) next.add(fileId);
                else next.delete(fileId);
            }
            return next;
        });
    };
    const handleDownloadSelected = async () => {
        if (batch || downloading.size || !selectedFiles.length) return;
        setBatch({ finished: 0, total: selectedFiles.length });
        setBatchError("");
        setDownloadErrors(current => {
            const next = { ...current };
            for (const { fileId } of selectedFiles) delete next[fileId];
            return next;
        });
        try {
            const failures = await onDownloadSelected(selectedFiles, () => {
                setBatch(current => current && { ...current, finished: current.finished + 1 });
            });
            const failedIds = new Set(failures.map(failure => failure.fileId));
            setFilesSelected(selectedFiles.filter(file => !failedIds.has(file.fileId)), false);
            if (failures.length) {
                setBatchError(`${failures.length} of ${selectedFiles.length} downloads failed. Failed files are still selected.`);
                setDownloadErrors(current => {
                    const next = { ...current };
                    for (const { fileId, message } of failures) next[fileId] = message;
                    return next;
                });
            }
        } catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError")) {
                setBatchError(error instanceof Error ? error.message : "Could not download the selection. Please try again.");
            }
        } finally {
            setBatch(null);
        }
    };
    const handleDownload = async (file: FileMetadata) => {
        if (batch || downloading.has(file.fileId)) return;
        setDownloading(current => new Set(current).add(file.fileId));
        setDownloadErrors(current => { const next = { ...current }; delete next[file.fileId]; return next; });
        try { await onDownload(file); }
        catch (error) { setDownloadErrors(current => ({ ...current, [file.fileId]: `Download failed: ${error instanceof Error ? error.message : "Please try again."}` })); }
        finally { setDownloading(current => { const next = new Set(current); next.delete(file.fileId); return next; }); }
    };
    const selectTab = useCallback((next: "received" | "peer") => { setTab(next); setPage(0); setQuery(""); setKind("all"); }, []);
    useImperativeHandle(ref, () => ({ showReceived: () => selectTab("received") }), [selectTab]);

    return <section className={`received-files file-library glass-card${previewFirst ? " library-preview-first" : ""}`} aria-label="Received and shared files">
        <div className="library-header">
            <div className="library-heading"><span className="library-symbol" aria-hidden="true"><FolderDown size={20} /></span><div><h3>{online ? "Files on peer" : "Received files"}</h3><p>{entries.length} {entries.length === 1 ? "file" : "files"}{entries.length > 0 && <> <span>·</span> {formatBytes(totalSize)}</>}</p></div></div>
            {!online && files.length > 0 && <button type="button" className="library-clear" disabled={!!batch} onClick={onClearRoom} aria-label="Clear stored files for this room" title="Clear saved copies in this room"><Trash2 size={15} /><span>Clear saved</span></button>}
        </div>
        {peerFiles.length > 0 && <div className="library-tabs" role="group" aria-label="File location">
            <button type="button" aria-pressed={!online} onClick={() => selectTab("received")}>Received <span>{files.length}</span></button>
            <button type="button" aria-pressed={online} onClick={() => selectTab("peer")}>On peer <span>{peerFiles.length}</span></button>
        </div>}
        <p className="library-description">{online ? "Preview files that haven’t arrived yet. Your peer must stay connected." : "Saved on this device. Ready to preview or download."}</p>
        {(entries.length > 5 || hasFilters) && <div className="library-toolbar">
            <label className="library-search"><Search size={16} aria-hidden="true" /><input type="search" aria-label="Search files" placeholder="Find a file…" value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} /></label>
            <label className="library-type"><select aria-label="Filter file type" value={kind} onChange={event => { setKind(event.target.value as FileKind); setPage(0); }}><option value="all">All types</option><option value="image">Images</option><option value="video">Videos</option><option value="document">Documents</option><option value="other">Other</option></select><ChevronDown size={14} aria-hidden="true" /></label>
        </div>}
        {!online && (selectable.length > 0 || selectedFiles.length > 0 || batchError) && <div className="library-selection">
            <label className="library-select-all">
                <input type="checkbox" checked={allSelected} disabled={!!batch || !selectable.length}
                    ref={input => { if (input) input.indeterminate = someSelected && !allSelected; }}
                    onChange={event => setFilesSelected(selectable, event.target.checked)} />
                {hasFilters ? "Select all matching" : "Select all"}
            </label>
            {selectedFiles.length > 0 && <button type="button" className="library-deselect" disabled={!!batch} onClick={() => setFilesSelected(selectedFiles, false)}>Clear selection</button>}
            <button type="button" className="library-action library-download library-batch-download" disabled={!!batch || !!downloading.size || !selectedFiles.length}
                onClick={() => void handleDownloadSelected()}>
                {batch ? <LoaderCircle size={17} className="download-spinner" /> : <Download size={17} />}
                {batch ? "Downloading…" : `Download selected${selectedFiles.length ? ` (${selectedFiles.length})` : ""}`}
            </button>
            {batch && <p className="library-batch-status" role="status">{batch.finished} of {batch.total} files processed</p>}
            {batchError && <p className="library-batch-status download-error" role="alert">{batchError}</p>}
        </div>}
        <section className={online ? "online-peer-files" : "local-received-files"} aria-label={online ? "Files available from your peer" : "Received files saved on this device"}>
            {filtered.length === 0 ? <div className="library-empty">
                {hasFilters ? <Search size={27} aria-hidden="true" /> : <Inbox size={28} aria-hidden="true" />}
                <strong>{hasFilters ? "No matching files" : "Your next handoff lands here."}</strong>
                <p>{hasFilters ? "Try another name or file type." : "Received files will appear here, ready to open or save."}</p>
                {hasFilters && <button type="button" className="library-reset" onClick={() => { setQuery(""); setKind("all"); setPage(0); }}><X size={14} />Clear filters</button>}
            </div> : <div className="files-list">
                {visibleEntries.map(file => {
                    const type = getFileIconType(file.mimeType) as keyof typeof fileIcons;
                    const Icon = fileIcons[type] || File;
                    const isDownloading = downloading.has(file.fileId);
                    const complete = isComplete(file);
                    const downloadAction = !online && <button type="button" className="library-action library-download" disabled={!!batch || isDownloading || !complete} onClick={() => void handleDownload(file)} aria-label={isDownloading ? `Downloading ${file.name}` : `Download ${file.name}`} title="Download">{isDownloading ? <LoaderCircle size={17} className="download-spinner" /> : <Download size={17} />}<span className="library-download-label">{isDownloading ? "Saving…" : "Download"}</span></button>;
                    const previewAction = isPreviewable(file.mimeType) && <button type="button" className="library-action library-preview" disabled={previewing === file.fileId || (!online && !complete)} onClick={async () => {
                        setPreviewing(file.fileId);
                        try { await onPreview(file); }
                        catch (error) { setDownloadErrors(current => ({ ...current, [file.fileId]: `Preview failed: ${error instanceof Error ? error.message : "Please try again."}` })); }
                        finally { setPreviewing(null); }
                    }} aria-label={`Preview ${file.name}`} title={previewFirst ? "Open file" : "Preview"}>{previewing === file.fileId ? <LoaderCircle size={17} className="download-spinner" /> : <Eye size={17} />}<span className="library-preview-label">{previewFirst ? "Open" : "Preview"}</span></button>;
                    return <article key={`${online ? "peer" : "local"}:${file.fileId}`} className="file-item" aria-busy={isDownloading || previewing === file.fileId}>
                        {!online && <label className="library-file-select">
                            <input type="checkbox" aria-label={`Select ${file.name}`} checked={complete && selected.has(file.fileId)} disabled={!complete || !!batch}
                                onChange={event => setFilesSelected([file], event.target.checked)} />
                        </label>}
                        <div className={`file-icon library-icon-${type}`} aria-hidden="true"><Icon size={21} /></div>
                        <div className="file-info">
                            <span className="file-name" title={file.name}>{file.name}</span>
                            <div className="library-file-meta"><span>{formatBytes(file.size)}</span>{file.sourceName && <><span aria-hidden="true">·</span><span className="file-source" title={file.sourceName}>{online ? "From" : "Received from"} {file.sourceName}</span></>}</div>
                            {file.path && <span className="file-path" title={file.path}>{file.path}</span>}
                            <span className={`file-storage-badge ${online ? "storage-peer" : complete ? "storage-complete" : "storage-partial"}`}>{online ? "On peer · not saved here" : complete ? <><Check size={12} />Saved here</> : "Partially received"}</span>
                        </div>
                        <div className="file-actions">
                            {previewFirst ? <>{previewAction}{downloadAction}</> : <>{downloadAction}{previewAction}</>}
                            {!online && <button type="button" className="library-action library-delete" disabled={!!batch} onClick={() => onDelete(file)} aria-label={`Delete ${file.name}`} title="Delete saved copy"><Trash2 size={16} /></button>}
                        </div>
                        {downloadErrors[file.fileId] && <p className="download-error" role="alert">{downloadErrors[file.fileId]}</p>}
                    </article>;
                })}
            </div>}
            {pageCount > 1 && <div className="file-pagination" aria-label={online ? "Peer file pages" : "Stored file pages"}>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage(Math.max(0, visiblePage - 1))} disabled={visiblePage === 0}>Previous</button>
                <span>Page {visiblePage + 1} of {pageCount}</span>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPage(Math.min(pageCount - 1, visiblePage + 1))} disabled={visiblePage + 1 >= pageCount}>Next</button>
            </div>}
            {filtered.length > 0 && <div className="library-list-note"><span>{hasFilters ? `${filtered.length} matching ${filtered.length === 1 ? "file" : "files"}` : online ? "Available while your peer is connected" : "Stored on this device"}</span>{filtered.length > 50 && <span>{visiblePage * 50 + 1}–{Math.min((visiblePage + 1) * 50, filtered.length)} of {filtered.length}</span>}</div>}
        </section>
    </section>;
}
