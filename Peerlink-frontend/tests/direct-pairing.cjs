// Build the frontend first. To also check automatic pairing, build with VITE_SIGNALING_SERVER_URL
// pointing to a local signaling server and run with PEERLINK_TEST_SIGNALING_URL set to the same URL.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function endpoint(context, url, errors, signalingUrl) {
    const page = await context.newPage();
    const origin = new URL(url).origin;
    page.on('pageerror', error => errors.push(error.message));
    page.on('websocket', socket => {
        if (socket.url() !== signalingUrl) errors.push('Direct pairing opened an unexpected signaling socket');
        socket.on('framesent', ({ payload }) => {
            if (typeof payload !== 'string') errors.push('Direct pairing sent binary data through signaling');
            else if (!['join', 'profile_update', 'offer', 'answer', 'ice_candidate', 'sync', 'heartbeat',
                'reconnect_request', 'reconnect', 'leave'].includes(JSON.parse(payload).type)) {
                errors.push('Unexpected message type on the signaling socket');
            }
        });
    });
    await page.route(/^https?:/, route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        errors.push('Unexpected external request');
        return route.abort();
    });
    await page.addInitScript(() => {
        window.showSaveFilePicker = undefined;
        window.testPeers = [];
        navigator.mediaDevices.getUserMedia = async () => {
            const image = new Image();
            image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(window.testCameraQr);
            await image.decode();
            const canvas = document.createElement('canvas');
            canvas.width = 800;
            canvas.height = 600;
            const ctx = canvas.getContext('2d');
            ctx.imageSmoothingEnabled = false;
            const paint = () => {
                ctx.fillStyle = '#fff';
                ctx.fillRect(0, 0, 800, 600);
                ctx.drawImage(image, 200, 100, 400, 400);
            };
            const stream = canvas.captureStream(10);
            paint();
            const timer = setInterval(() => {
                if (stream.getVideoTracks()[0].readyState === 'ended') clearInterval(timer);
                else paint();
            }, 100);
            return stream;
        };
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(config) {
                super(config);
                if (config?.iceServers?.length) throw new Error('Direct pairing configured an ICE server');
                window.testPeers.push(new WeakRef(this));
            }
        };
    });
    await page.goto(url);
    return page;
}

async function copyLink(page, label, type) {
    await page.getByRole('button', { name: label, exact: true }).click();
    await page.getByRole('button', { name: 'Copied', exact: true }).waitFor();
    const value = await page.evaluate(() => navigator.clipboard.readText());
    assert.equal(new URL(value).origin, new URL(page.url()).origin);
    assert.match(new URL(value).hash, new RegExp('^#pair=' + type + '\\.[gz][A-Za-z0-9_-]+$'));
    assert.ok(value.length < 1500);
    assert.equal(await page.locator('textarea').count(), 0);
    return value;
}

async function scan(source, qrName, target, button) {
    const svg = await source.getByRole('img', { name: qrName, exact: true }).evaluate(element => new XMLSerializer().serializeToString(element));
    await target.evaluate(value => { window.testCameraQr = value; }, svg);
    await target.getByRole('button', { name: button, exact: true }).click();
}

async function pair(host, guest, mode, openReply) {
    await host.getByRole('button', { name: 'Pair offline' }).click();
    const offer = await copyLink(host, 'Copy invitation link', 'offer');
    await host.getByRole('heading', { name: 'Waiting for the reply' }).waitFor();
    assert.equal(await host.getByRole('region', { name: 'Room members' }).count(), 0);
    if (mode === 'scan') {
        await guest.getByRole('button', { name: 'Use an invitation' }).click();
        await scan(host, 'Invitation QR code', guest, 'Scan invitation');
    } else {
        await guest.goto(offer);
        await guest.getByRole('button', { name: 'Accept invitation' }).click();
        assert.equal(new URL(guest.url()).hash, '');
    }
    await guest.getByRole('heading', { name: 'Reply ready' }).waitFor();
    assert.equal(await guest.getByRole('region', { name: 'Room members' }).count(), 0);
    assert.equal(await host.evaluate(() => {
        const peer = window.testPeers.at(-1)?.deref();
        return peer?.signalingState === 'have-local-offer' && peer.remoteDescription === null;
    }), true, 'The invitation tab must still be waiting for the answer');
    if (mode === 'scan') {
        await scan(guest, 'Reply QR code', host, 'Scan reply');
    } else {
        const reply = await copyLink(guest, 'Copy reply link', 'answer');
        if (mode === 'link') {
            const replyTab = await openReply(reply);
            await replyTab.getByRole('button', { name: 'Return reply to invitation' }).click();
            await replyTab.getByText('Reply delivered. Return to your original invitation tab.').waitFor();
            assert.equal(new URL(replyTab.url()).hash, '');
            await replyTab.close();
        } else {
            await host.getByRole('button', { name: 'Paste reply link' }).click();
            const field = host.getByLabel('Reply link', { exact: true });
            assert.equal(await field.getAttribute('type'), 'password');
            await field.fill(offer);
            await host.getByRole('button', { name: 'Connect devices' }).click();
            await host.getByRole('alert').filter({ hasText: 'Use the reply link' }).waitFor();
            await host.getByRole('heading', { name: 'Waiting for the reply' }).waitFor();
            await field.fill(reply);
            await host.getByRole('button', { name: 'Connect devices' }).click();
        }
    }
    await Promise.all([host, guest].map(async page => {
        try { await page.getByRole('heading', { name: 'Devices paired.' }).waitFor({ timeout: 40000 }); }
        catch (error) {
            const state = await page.evaluate(() => {
                const peer = window.testPeers.at(-1)?.deref();
                return {
                    heading: document.querySelector('#direct-title')?.textContent,
                    scanning: Boolean(document.querySelector('dialog[open]')),
                    signaling: peer?.signalingState,
                    ice: peer?.iceConnectionState,
                };
            });
            throw new Error(`Offline pairing via ${mode} did not complete: ${JSON.stringify(state)}`, { cause: error });
        }
    }));
    await Promise.all([host, guest].map(page => page.getByRole('region', { name: 'Room members' }).getByText('Ready to receive').waitFor()));
}

async function pairAutomatically(host, guest, scanInApp) {
    await host.getByRole('button', { name: 'Show pairing QR' }).click();
    await host.getByRole('heading', { name: 'Scan to pair' }).waitFor();
    if (scanInApp) {
        await guest.getByRole('button', { name: 'Use an invitation' }).click();
        await scan(host, 'Pairing QR code', guest, 'Scan invitation');
    } else {
        await host.getByRole('button', { name: 'Copy pairing link' }).click();
        await host.getByRole('button', { name: 'Copied' }).waitFor();
        const invite = await host.evaluate(() => navigator.clipboard.readText());
        assert.match(new URL(invite).hash, /^#nearby=nearby-[a-f0-9-]{36}$/);
        await guest.goto(invite);
    }
    for (const page of [host, guest]) {
        await page.getByRole('heading', { name: 'Devices paired.' }).waitFor({ timeout: 45000 });
        assert.equal(await page.getByRole('button', { name: 'Scan reply' }).count(), 0);
        assert.equal(await page.getByRole('button', { name: /chat/i }).count(), 0);
        const candidateTypes = await page.evaluate(async () => {
            const peer = window.testPeers.at(-1)?.deref();
            const stats = await peer.getStats();
            const transport = [...stats.values()].find(report => report.selectedCandidatePairId);
            const pair = stats.get(transport.selectedCandidatePairId);
            return [stats.get(pair.localCandidateId).candidateType, stats.get(pair.remoteCandidateId).candidateType];
        });
        assert.ok(candidateTypes.every(type => type === 'host' || type === 'prflx'), candidateTypes.join(', '));
    }
}

async function transfer(sender, receiver, name, buffer, receivedCount, checkProgress = false) {
    await sender.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    const send = sender.getByRole('button', { name: 'Send selected (1)' }).click();
    const shortcut = receiver.locator('.mobile-receive-shortcut');
    if (checkProgress) await Promise.all([send, shortcut.getByText(/^Receiving \d+%$/).waitFor()]);
    else await send;
    await sender.getByText('Delivery confirmed', { exact: true }).waitFor();
    if (receivedCount !== undefined) {
        const status = receivedCount === 1 ? '1 file received' : receivedCount + ' files received';
        await shortcut.getByText(status, { exact: true }).waitFor();
        await receiver.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
        const button = shortcut.getByRole('button', { name: 'Received files' });
        assert.ok(await button.evaluate(element => {
            const rect = element.getBoundingClientRect();
            return rect.top >= 0 && rect.bottom <= window.innerHeight && rect.left >= 0 && rect.right <= window.innerWidth;
        }), 'Mobile receive shortcut must be onscreen at the top of the page');
        await button.click();
        await receiver.waitForFunction(() => {
            const area = document.querySelector('#room-received-files');
            const rect = area?.getBoundingClientRect();
            const bar = document.querySelector('.mobile-receive-shortcut');
            return document.activeElement === area && rect.top >= 0 && rect.top < bar.getBoundingClientRect().top;
        });
        assert.equal(await receiver.locator('.local-received-files .file-name').first().innerText(), name);
    }
    const downloadEvent = receiver.waitForEvent('download');
    await receiver.getByRole('button', { name: 'Download ' + name, exact: true }).click();
    const download = await downloadEvent;
    assert.equal(download.suggestedFilename(), name);
    const chunks = [];
    for await (const chunk of await download.createReadStream()) chunks.push(chunk);
    assert.deepEqual(Buffer.concat(chunks), buffer);
}

async function main() {
    const { preview } = await import('vite');
    const server = await preview({ root: path.resolve(__dirname, '..'), preview: { host: '127.0.0.1', port: 0 } });
    const browsers = [];
    try {
        for (const executablePath of [process.env.PEERLINK_CHROME, process.env.PEERLINK_SECOND_CHROMIUM || process.env.PEERLINK_CHROME]) {
            browsers.push(await chromium.launch({ headless: true, executablePath, args: ['--no-proxy-server'] }));
        }
        const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
        const errors = [];
        const contexts = await Promise.all(browsers.map(browser => browser.newContext({
            serviceWorkers: 'block', viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'],
        })));
        const [host, guest] = await Promise.all(contexts.map(context => endpoint(context, origin, errors)));
        for (const mode of ['scan', 'link', 'paste']) {
            await pair(host, guest, mode, reply => endpoint(contexts[0], reply, errors));
            if (mode !== 'paste') {
                await transfer(host, guest, 'repeated.bin', Buffer.alloc(1024 * 1024 + 37, 65));
                await transfer(guest, host, 'random.bin', randomBytes(1024 * 1024 + 123));
            }
            await Promise.all([host, guest].map(page => page.getByRole('button', { name: 'Leave direct session' }).click()));
            for (const page of [host, guest]) {
                await page.getByRole('button', { name: 'Show pairing QR' }).waitFor();
                assert.equal(page.workers().length, 0);
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('HeapProfiler.collectGarbage');
                assert.equal(await page.evaluate(() => window.testPeers.filter(ref => ref.deref()).length), 0, 'Closed peer retained after leaving');
                await cdp.detach();
            }
            console.log('PASS: ' + mode + ' pairing and cleanup');
        }
        assert.deepEqual(errors, []);
        console.log('PASS: three serverless pairing cycles, four exact downloads, no external requests or signaling sockets, workers and closed peers released.');
        const signalingUrl = process.env.PEERLINK_TEST_SIGNALING_URL;
        if (signalingUrl) {
            await Promise.all([host, guest].map(page => page.close()));
            const [first, second] = await Promise.all(contexts.map(context => endpoint(context, origin, errors, signalingUrl)));
            for (const scanInApp of [false, true]) {
                await second.setViewportSize({ width: scanInApp ? 320 : 390, height: 844 });
                await pairAutomatically(first, second, scanInApp);
                await transfer(first, second, 'first.bin', randomBytes(1024 * 1024 + 7), 1, true);
                await transfer(first, second, 'second.bin', Buffer.alloc(512 * 1024 + 7, 53), 2);
                await transfer(second, first, 'reply.bin', Buffer.alloc(1024, 65), 1);
                await Promise.all([first, second].map(page => page.getByRole('button', { name: 'Leave direct session' }).click()));
            }
            await first.getByRole('button', { name: 'Online room' }).click();
            await first.getByRole('button', { name: 'Room chat' }).waitFor();
            assert.deepEqual(errors, []);
            console.log('PASS: mobile receiving progress and shortcut, two consecutive sends plus a return send in each direct session, exact files, no relay, online-only chat.');
        }
    } finally {
        await Promise.all(browsers.map(browser => browser.close()));
        await new Promise(resolve => server.httpServer.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
