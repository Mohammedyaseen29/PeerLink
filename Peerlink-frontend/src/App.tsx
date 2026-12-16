import { checkPreviewSize, MAX_TEXT_PREVIEW_BYTES, safePreviewMime } from './previewPolicy';
import { useEffect, useRef, useState } from "react";
import { useP2P } from "./hooks/useP2P";
import {
  Header,
  RoomConnection,
  FileUploader,
  SendQueue,
  ReceiveProgress,
  ReceivedFiles,
  GroupMembers,
  FilePreviewModal,
  ChatPanel,
  SettingsModal,
} from "./components";
import { clearRoom as clearStoredRoom, deleteFile as deleteStoredFile, downloadSelectedFiles, releasePreviewUrl, type FileMetadata } from "./ProgressDB";
import { getFileMimeType } from "./utils/helpers";
import type { QueuedFile, RoomType, SignalingStatus } from "./types";
import { registerPeerLinkServiceWorker } from "./serviceWorker";
import { ArrowDown, CircleAlert, CircleCheck, Clock3, FolderDown, FolderOpen, HardDrive, Info, LoaderCircle, MessageCircle, RefreshCw, ShieldCheck, UserPlus, WifiOff, X } from "lucide-react";
import { parseNearbyInvite, parseRoomInvite } from "./utils/roomInvite";
import { BrandMark } from "./components/BrandMark";
import { isReceivedCopy } from "./utils/receivedFiles";
import { useSavedRooms } from "./hooks/useSavedRooms";
import { RecentRooms } from "./components/RecentRooms";
import { DirectPairing } from "./components/DirectPairing";
import type { ReceivedFilesHandle } from "./components/ReceivedFiles";

const NO_FILES: FileMetadata[] = [];

function getRoomStatusCopy(status: SignalingStatus, roomType: RoomType, canRetryPeer: boolean) {
  switch (status) {
    case "unsupported":
      return {
        title: "Peer transfers unavailable in this browser",
        message: roomType === "temporary"
          ? "Temporary rooms need a browser with WebRTC support. Open PeerLink in a supported browser to transfer files."
          : "Open PeerLink in a browser with WebRTC support to connect. Files already saved on this device remain available below.",
      };
    case "connecting":
      return { title: "Connecting to room", message: "Checking the room and loading saved files." };
    case "negotiating":
      return { title: "Connecting to your peer", message: "Both devices are in the room. Keep this page open while they connect." };
    case "offline":
      return { title: "Room is offline", message: "Stored files are ready to preview or download. Retry when you're ready to share." };
    case "full":
      return { title: "Room is full", message: "Rooms support up to two people. Saved files on this device remain available below." };
    case "unreachable":
      return {
        title: "Could not connect to peer",
        message: canRetryPeer
          ? "The peer is in the room, but the connection could not be established. Retry from their room member row."
          : "The peer is in the room, but the connection could not be established. Leave and reopen this room to retry.",
      };
    case "waiting":
    case "idle":
    default:
      return { title: "Waiting for your peer", message: "Share the QR code or room ID with the other device." };
  }
}

function App() {
  const receiveArea = useRef<HTMLDivElement>(null);
  const receiveLibrary = useRef<ReceivedFilesHandle>(null);
  const [pairingMode, setPairingMode] = useState<'direct' | 'online'>('direct');
  const [appUpdateReady, setAppUpdateReady] = useState(false);
  const serviceWorkerRegistration = useRef<ServiceWorkerRegistration | null>(null);
  const reloadAfterControlChange = useRef(false);
  const {
    roomId,
    roomType,
    connected,
    connectionType,
    signalingStatus,
    connectionNotice,
    sendQueue,
    receivedFiles,
    onlineFiles,
    connectionFormKey,
    currentReceivings,
    members,
    selfPeerId,
    chatMessages,
    unreadCount,
    settings,
    username,
    isChatOpen,
    isSettingsOpen,
    inRoom,
    toast,
    setRoomId,
    join,
    isDirectPair, isAssistedPair, startDirectPair, finishDirectPair,
    leaveRoom,
    retryConnection,
    retryPeerConnection,
    retrySending,
    addFilesToQueue,
    pauseSending,
    resumeSending,
    removeFromQueue,
    clearAllQueue,
    downloadFile,
    clearRoom,
    deleteReceivedFile,
    openPreview,
    closePreview,
    sendChatMessage,
    updateSettings,
    setIsChatOpen,
    setIsSettingsOpen,
    generateRoomId,
    dismissToast,
    notifyError,
  } = useP2P();
  const savedRooms = useSavedRooms(receivedFiles, inRoom);
  const [savedRoomId, setSavedRoomId] = useState<string | null>(null);
  const showingSavedRoom = savedRoomId !== null && !inRoom;
  const savedRoom = savedRooms.rooms.find(room => room.roomId === savedRoomId);
  const visibleReceivedFiles = showingSavedRoom ? savedRoom?.files ?? NO_FILES : receivedFiles;
  const savedRoomHeading = useRef<HTMLHeadingElement>(null);
  const wasShowingSavedRoom = useRef(false);
  useEffect(() => {
    if (showingSavedRoom) savedRoomHeading.current?.focus();
    else if (wasShowingSavedRoom.current) document.getElementById("recent-rooms-title")?.focus();
    wasShowingSavedRoom.current = showingSavedRoom;
  }, [showingSavedRoom, savedRoomId]);
  const unsupportedBrowser = signalingStatus === "unsupported";
  const showTransferControls = !unsupportedBrowser && signalingStatus !== "full";
  const isNearby = isDirectPair || isAssistedPair;
  const showChat = inRoom ? !isNearby : pairingMode === 'online';
  const showRoomMembers = showTransferControls && members.length > 0 && (!isNearby || connected);
  const activeReceive = showTransferControls ? currentReceivings.find(file => file.status !== "failed") : undefined;
  const jumpToReceivedFiles = () => {
    receiveLibrary.current?.showReceived();
    receiveArea.current?.focus({ preventScroll: true });
    receiveArea.current?.scrollIntoView({ block: "start" });
  };
  const connectionProblem = signalingStatus === "offline" || signalingStatus === "full" || signalingStatus === "unreachable";
  const RoomStatusIcon = connectionProblem || unsupportedBrowser ? WifiOff : signalingStatus === "waiting" ? UserPlus : LoaderCircle;
  const canRetryPeer = members.some(member => member.status === "disconnected" && member.supportsReconnect === true);
  const { title: roomStatusTitle, message: roomStatusMessage } = getRoomStatusCopy(signalingStatus, roomType, canRetryPeer);
  const connectNearby = (room?: string) => {
    if (!window.isSecureContext || typeof RTCPeerConnection !== 'function') {
      notifyError('Open PeerLink over HTTPS in a browser with WebRTC support.');
      return;
    }
    join(room ?? `nearby-${crypto.randomUUID()}`, 'temporary', true);
  };
  const inRoomRef = useRef(inRoom);
  inRoomRef.current = inRoom;
  const inviteAttempted = useRef(false);

  useEffect(() => {
    let timer: number | null = null;
    const scheduleInvite = (fromNavigation = false) => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (inRoomRef.current) {
        inviteAttempted.current = true;
        return;
      }
      if (fromNavigation) inviteAttempted.current = false;
      if (inviteAttempted.current) return;

      const nearbyRoom = parseNearbyInvite(window.location.href);
      const invite = parseRoomInvite(window.location.href);
      if (!nearbyRoom && !invite) return;
      timer = window.setTimeout(() => {
        timer = null;
        if (inRoomRef.current) {
          inviteAttempted.current = true;
          return;
        }
        if (inviteAttempted.current) return;

        inviteAttempted.current = true;
        window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}`);
        if (nearbyRoom) {
          setPairingMode('direct');
          setSavedRoomId(null);
          join(nearbyRoom, 'temporary', true);
        } else if (invite) join(invite.roomId, invite.roomType);
      }, 0);
    };
    const handleNavigation = () => scheduleInvite(true);

    scheduleInvite();
    window.addEventListener("hashchange", handleNavigation);
    window.addEventListener("popstate", handleNavigation);
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      window.removeEventListener("hashchange", handleNavigation);
      window.removeEventListener("popstate", handleNavigation);
    };
  }, [inRoom, join]);

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    let disposed = false;
    let hadController = Boolean(navigator.serviceWorker.controller);
    let registration: ServiceWorkerRegistration | null = null;
    let installingWorker: ServiceWorker | null = null;
    const onWorkerStateChange = () => {
      if (installingWorker?.state === 'installed' && navigator.serviceWorker.controller) setAppUpdateReady(true);
    };
    const onUpdateFound = () => {
      installingWorker?.removeEventListener('statechange', onWorkerStateChange);
      installingWorker = registration?.installing ?? null;
      installingWorker?.addEventListener('statechange', onWorkerStateChange);
      onWorkerStateChange();
    };
    const onWindowFocus = () => { void registration?.update().catch(() => undefined); };
    const onControllerChange = () => {
      if (disposed) return;
      if (reloadAfterControlChange.current) {
        reloadAfterControlChange.current = false;
        if (!inRoomRef.current) window.location.reload();
        else setAppUpdateReady(true);
      } else if (hadController) {
        setAppUpdateReady(true);
      }
      hadController = true;
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    window.addEventListener('focus', onWindowFocus);
    void registerPeerLinkServiceWorker().then(value => {
      if (disposed) return;
      registration = value;
      serviceWorkerRegistration.current = value;
      value.addEventListener('updatefound', onUpdateFound);
      if (value.installing) onUpdateFound();
      if (value.waiting) setAppUpdateReady(true);
      void value.update().catch(() => undefined);
    }).catch(() => undefined);
    return () => {
      disposed = true;
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      window.removeEventListener('focus', onWindowFocus);
      registration?.removeEventListener('updatefound', onUpdateFound);
      installingWorker?.removeEventListener('statechange', onWorkerStateChange);
    };
  }, []);

  const [previewFile, setPreviewFile] = useState<FileMetadata | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const previewRequest = useRef(0);
  useEffect(() => () => { previewRequest.current++; }, []);
  useEffect(() => () => { if (previewUrl) void releasePreviewUrl(previewUrl); }, [previewUrl]);
  useEffect(() => () => { if (previewFile) closePreview(previewFile.fileId); }, [previewFile, closePreview]);

  const handleFilesSelect = async (files: File[]): Promise<boolean> => {
    return await addFilesToQueue(files);
  };

  const handlePreview = async (file: FileMetadata) => {
    const request = ++previewRequest.current;
    setPreviewFile(file);
    setPreviewUrl(null);
    setPreviewError(null);
    try {
      checkPreviewSize(file);
      const url = await openPreview(file);
      if (request !== previewRequest.current) { void releasePreviewUrl(url); return; }
      setPreviewUrl(url);
    } catch (error) {
      if (request === previewRequest.current) setPreviewError(error instanceof Error ? error.message : String(error));
    }
  };

  const handleQueuedPreview = (queuedFile: QueuedFile) => {
    previewRequest.current++;
    setPreviewError(null);
    const { file, id } = queuedFile;
    const mimeType = getFileMimeType(file);
    let url: string | null = null;
    try {
      checkPreviewSize({ size: file.size, mimeType });
      const end = mimeType.startsWith('text/') ? Math.min(file.size, MAX_TEXT_PREVIEW_BYTES) : file.size;
      url = URL.createObjectURL(file.slice(0, end, safePreviewMime(mimeType)));
    } catch (error) { setPreviewError(error instanceof Error ? error.message : String(error)); }
    setPreviewFile({
      fileId: `q-${id}`,
      roomId,
      name: file.name,
      path: (file as File & { webkitRelativePath?: string }).webkitRelativePath,
      size: file.size,
      mimeType,
      totalChunks: queuedFile.totalChunks,
      receivedChunks: queuedFile.totalChunks,
      status: "complete",
      createdAt: Date.now(),
    });
    setPreviewUrl(url);
  };

  const handleClosePreview = () => {
    previewRequest.current++;
    if (previewFile) closePreview(previewFile.fileId);
    setPreviewFile(null);
    setPreviewUrl(null);
    setPreviewError(null);
  };

  const handleDeleteSavedFile = async (file: FileMetadata) => {
    if (!window.confirm(`Delete "${file.name}" from this device?`)) return;
    try {
      await deleteStoredFile(file.fileId);
      await savedRooms.refresh();
      notifyError("File deleted from this device.", "success");
    } catch { notifyError("This file couldn’t be removed. Try again."); }
  };

  const handleClearSavedRoom = async () => {
    if (!savedRoomId || !window.confirm(`Delete all stored files from room "${savedRoomId}"?`)) return;
    try {
      await clearStoredRoom(savedRoomId);
      await savedRooms.refresh();
      notifyError("Stored room files deleted.", "success");
    } catch { notifyError("These files couldn’t be removed. Try again."); }
  };

  useEffect(() => {
    if (!previewFile) return;
    if (previewFile.fileId.startsWith("q-")) {
      const queuedId = previewFile.fileId.slice(2);
      if (sendQueue.some((file) => file.id === queuedId)) return;
      previewRequest.current++;
      closePreview(previewFile.fileId);
      setPreviewFile(null);
      setPreviewUrl(null);
      return;
    }
    if (previewFile.remoteFileId) {
      const local = visibleReceivedFiles.find(file => isReceivedCopy(file, previewFile));
      if (local) { void handlePreview(local); return; }
    }
    if (!onlineFiles.some(file => file.fileId === previewFile.fileId) &&
        !visibleReceivedFiles.some(file => file.fileId === previewFile.fileId)) {
      const local = visibleReceivedFiles.find(file => isReceivedCopy(file, previewFile));
      if (local) void handlePreview(local);
      else handleClosePreview();
    }
  // Close a local preview if its stored file was deleted.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleReceivedFiles, onlineFiles, sendQueue, previewFile]);

  return (
    <div className={`app-container peerlink-app${inRoom ? " has-receive-shortcut" : ""}`}>
      <div className="ambient-light" aria-hidden="true" />
      <Header
        onSettingsClick={() => setIsSettingsOpen(true)}
        onChatClick={() => setIsChatOpen(true)}
        unreadCount={unreadCount}
        connected={connected}
        username={username}
        avatar={settings.avatar}
        isChatOpen={isChatOpen}
        showChat={showChat}
      />
      <main className="main-content" id="transfer-workspace">
        {appUpdateReady && (
          <div className="room-status app-update-banner" role="status" aria-live="polite">
            <div className="room-status-icon"><RefreshCw size={20} /></div>
            <div className="room-status-copy">
              <strong>PeerLink update ready</strong>
              <span>{inRoom ? "Leave the room after transfers finish to install the update." : "Install the latest version to keep both devices on the same app version."}</span>
            </div>
            <button type="button" className="room-status-retry" disabled={inRoom} onClick={() => {
              if (inRoom) return;
              const waitingWorker = serviceWorkerRegistration.current?.waiting;
              if (waitingWorker) {
                reloadAfterControlChange.current = true;
                waitingWorker.postMessage({ type: 'SKIP_WAITING' });
              } else window.location.reload();
            }}>{inRoom ? "Leave room to update" : "Update now"}</button>
            <button type="button" className="toast-dismiss" onClick={() => setAppUpdateReady(false)} aria-label="Dismiss update notice"><X size={16} /></button>
          </div>
        )}
        {!showingSavedRoom && <header className="page-heading">
          <div className="headline-group">
            <div className="headline-kicker"><span className="kicker-line" />A DIRECT CONNECTION. A SHARED SPACE.</div>
            <h1>Make the <span>handoff.</span></h1>
            {!inRoom && savedRooms.rooms.length > 0 && <a className="recent-rooms-jump" href="#recent-rooms-title"><Clock3 size={16} />Recent rooms<span>{savedRooms.rooms.length}</span></a>}
          </div>
          <p className="intro-description">Files, folders, and a conversation.<br /> From your device, straight to theirs.</p>
        </header>}
        {showingSavedRoom ? <section className="saved-room-view" aria-label="Saved room files">
          <button type="button" className="saved-room-back" onClick={() => { handleClosePreview(); setSavedRoomId(null); }}>All recent rooms</button>
          <div className="saved-room-heading">
            <div><span className="recent-eyebrow"><HardDrive size={14} />SAVED ON THIS DEVICE</span><h2 ref={savedRoomHeading} tabIndex={-1}>{savedRoomId}</h2><p>Open the files you received here. Your peer doesn’t need to be online, and there’s no need to download them again.</p></div>
            <button type="button" className="saved-room-join" onClick={() => { handleClosePreview(); setSavedRoomId(null); join(savedRoomId, "persistent"); }}><UserPlus size={17} />Join room to share</button>
          </div>
          {savedRooms.error && <div className="recent-room-message" role="alert"><p>{savedRooms.error}</p><button type="button" onClick={() => void savedRooms.refresh()}>Try again</button></div>}
          <div className="saved-room-layout">
            <ReceivedFiles key={savedRoomId} previewFirst files={visibleReceivedFiles} onlineFiles={NO_FILES} onDownload={downloadFile} onDownloadSelected={downloadSelectedFiles} onPreview={handlePreview} onDelete={handleDeleteSavedFile} onClearRoom={handleClearSavedRoom} />
            <aside className="saved-room-note"><ShieldCheck size={24} /><strong>Already here. Just open it.</strong><p>These are your received copies, kept in this browser on this device.</p><p>Join the room when you want to send or receive more. Clearing this site’s browser data removes its saved files.</p></aside>
          </div>
        </section> : <>
        <div className="handoff-grid">
          <div className="room-column">
            {!inRoom && <div className="pairing-mode" role="group" aria-label="Connection method">
              <button className="btn btn-secondary" aria-pressed={pairingMode === 'direct'} onClick={() => setPairingMode('direct')}>Direct pairing</button>
              <button className="btn btn-secondary" aria-pressed={pairingMode === 'online'} onClick={() => setPairingMode('online')}>Online room</button>
            </div>}
            {isNearby || (!inRoom && pairingMode === 'direct') ? <DirectPairing key={connectionFormKey}
              active={isNearby} connected={connected} failed={signalingStatus === 'unreachable'} failure={connectionNotice} start={startDirectPair}
              assistedRoom={isAssistedPair ? roomId : null} status={signalingStatus}
              connectNearby={connectNearby}
              retrySetup={retryConnection}
              finish={finishDirectPair} leave={() => { handleClosePreview(); leaveRoom(); }} /> : <RoomConnection
              key={connectionFormKey}
              roomId={roomId}
              onRoomIdChange={setRoomId}
              onJoin={join}
              onLeave={() => { handleClosePreview(); leaveRoom(); }}
              onReconnect={signalingStatus === "offline" ? retryConnection : canRetryPeer ? () => {
                for (const member of members) {
                  if (member.status === "disconnected" && member.supportsReconnect) retryPeerConnection(member.peerId);
                }
              } : undefined}
              connected={connected}
              inRoom={inRoom}
              connectionType={connectionType}
              signalingStatus={signalingStatus}
              roomType={roomType}
              generateRoomId={generateRoomId}
              avatar={settings.avatar}
            />}
          </div>
          <div className="send-column">
            {showTransferControls ? <FileUploader onFilesSelect={handleFilesSelect} canSend={connected} /> : (
              <section className="unavailable-transfer glass-card"><WifiOff size={28} /><h2>{unsupportedBrowser ? "A different browser, same files." : "This room is full."}</h2><p>{unsupportedBrowser ? "Open PeerLink in a WebRTC-capable browser to share. Your saved files remain available below." : "Each room connects two devices. Leave this room to create another."}</p></section>
            )}
          </div>
        </div>
        {!inRoom && <RecentRooms rooms={savedRooms.rooms} loading={savedRooms.loading} error={savedRooms.error} onRetry={() => void savedRooms.refresh()} onOpen={id => { handleClosePreview(); setSavedRoomId(id); }} />}
        {inRoom && !isNearby && (!connected || signalingStatus === "offline") && (
          <section className={"room-status workspace-room-status " + (connectionProblem ? "room-status-offline" : unsupportedBrowser ? "room-status-local" : "")} aria-label="Connection status">
            <div className="room-status-icon" aria-hidden="true"><RoomStatusIcon size={19} className={RoomStatusIcon === LoaderCircle ? "room-status-spinner" : undefined} /></div>
            <div className="room-status-copy" role="status" aria-live="polite">
              <strong>{connected && signalingStatus === "offline" ? "Reconnecting the room service" : roomStatusTitle}</strong>
              <span>{connected && signalingStatus === "offline" ? "Your direct file connection stays active while the room reconnects." : signalingStatus === "unreachable" && connectionNotice ? connectionNotice : roomStatusMessage}</span>
            </div>
            {signalingStatus === "offline" && <div className="workspace-status-actions">
              <button type="button" className="room-status-retry" onClick={retryConnection}><RefreshCw size={15} />Retry</button>
            </div>}
          </section>
        )}
        {showRoomMembers && <GroupMembers members={members} username={username} avatar={settings.avatar} selfOnline={signalingStatus !== "offline"} onRetryPeer={retryPeerConnection} />}
        {(inRoom || savedRooms.rooms.length === 0) && <section className="activity-section" aria-labelledby="activity-title">
          <div className="activity-heading">
            <div><span className="eyebrow">THE SHARED SPACE</span><h2 id="activity-title">In the room.</h2></div>
            {showChat && <button type="button" className="activity-chat-link" onClick={() => setIsChatOpen(true)}><MessageCircle size={16} /><span>Room chat</span>{unreadCount > 0 && <span className="activity-unread">{unreadCount}</span>}</button>}
          </div>
          <div className="transfer-workspace">
            <div className="outgoing-column">
              {sendQueue.length ? <SendQueue queue={sendQueue} onPause={pauseSending} onResume={resumeSending} onRetry={retrySending} onRemove={removeFromQueue} onClearAll={clearAllQueue} onPreview={handleQueuedPreview} /> : (
                <div className="handoff-guide"><div className="guide-symbol"><BrandMark /></div><h3>A room. Two devices.<br />Everything between you.</h3><p>{showChat ? "Create a temporary room for a quick exchange, or a persistent room to keep your received files on this device." : "Pair with a nearby device to send files and folders."}</p><div className="guide-features"><span><FolderOpen size={14} />Full folders welcome</span>{showChat && <span><MessageCircle size={14} />Chat as you share</span>}</div></div>
              )}
            </div>
            <div className="incoming-column" id="room-received-files" role="region" aria-label="Incoming and received files" ref={receiveArea} tabIndex={-1}>
              {showTransferControls && currentReceivings.length > 0 && <ReceiveProgress receivings={currentReceivings} />}
              <ReceivedFiles key={roomId} ref={receiveLibrary} files={receivedFiles} onlineFiles={onlineFiles} onDownload={downloadFile} onDownloadSelected={downloadSelectedFiles} onPreview={handlePreview} onDelete={deleteReceivedFile} onClearRoom={clearRoom} />
            </div>
          </div>
        </section>}
        </>}
        <footer className="workspace-footer"><span><ShieldCheck size={14} />Encrypted in transit. No account needed.</span><span>{showingSavedRoom ? "Your received files, available in this browser." : "Keep both devices open. We’ll handle the handoff."}</span></footer>
      </main>
      {inRoom && <div className="mobile-receive-shortcut">
        <div className="mobile-receive-summary">
          <span role="status">{receivedFiles.length} {receivedFiles.length === 1 ? "file" : "files"} received</span>
          {activeReceive && <span>Receiving {activeReceive.progress}%</span>}
        </div>
        <button type="button" aria-controls="room-received-files" onClick={jumpToReceivedFiles}>
          <FolderDown size={18} aria-hidden="true" />Received files<ArrowDown size={14} aria-hidden="true" />
        </button>
      </div>}
      {toast && <div className="toast-overlay"><div className={"toast-body toast-" + toast.kind} role={toast.kind === "error" ? "alert" : "status"}>
        <span className="toast-icon">{toast.kind === "success" ? <CircleCheck size={20} /> : toast.kind === "info" ? <Info size={20} /> : <CircleAlert size={20} />}</span>
        <span className="toast-message-text">{toast.message}</span><button type="button" className="toast-dismiss" onClick={dismissToast} aria-label="Dismiss notification"><X size={16} /></button>
      </div></div>}
      {previewFile && <FilePreviewModal file={previewFile} previewUrl={previewUrl} error={previewError} onRetry={() => void handlePreview(previewFile)} onError={setPreviewError} onClose={handleClosePreview} />}
      {showChat && <ChatPanel isOpen={isChatOpen} onClose={() => setIsChatOpen(false)} messages={chatMessages} selfPeerId={selfPeerId} username={username} avatar={settings.avatar} onSendMessage={sendChatMessage} connected={connected} roomId={inRoom ? roomId : ""} members={members} />}
      <SettingsModal isOpen={isSettingsOpen} onClose={() => setIsSettingsOpen(false)} settings={settings} username={username} avatar={settings.avatar} onUpdateSettings={updateSettings} />
    </div>
  );
}

export default App;
