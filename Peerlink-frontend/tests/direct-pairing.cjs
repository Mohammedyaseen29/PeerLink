// Build the frontend first, then run this with the same Playwright setup as the other browser suites.
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

async function endpoint(browser, origin, errors) {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    page.on('pageerror', error => errors.push(error.message));
    page.on('websocket', () => errors.push('Direct pairing opened a signaling socket'));
    await page.route(/^https?:/, route => {
        if (new URL(route.request().url()).origin === origin) return route.continue();
        errors.push('Unexpected external request');
        return route.abort();
    });
    await page.addInitScript(() => {
        window.showSaveFilePicker = undefined;
        window.testPeers = [];
        window.RTCPeerConnection = class extends RTCPeerConnection {
            constructor(config) {
                super(config);
                if (config?.iceServers?.length) throw new Error('Direct pairing configured an ICE server');
                window.testPeers.push(new WeakRef(this));
            }
        };
    });
    await page.goto(origin);
    return page;
}

async function pair(host, guest) {
    await host.getByRole('button', { name: 'Create invitation' }).click();
    const offer = await host.getByLabel('Your invitation', { exact: true }).inputValue();
    await guest.getByRole('button', { name: 'Use an invitation' }).click();
    await guest.getByLabel('Invitation from the first device').fill(offer);
    await guest.getByRole('button', { name: 'Create reply' }).click();
    const reply = await guest.getByLabel('Your reply', { exact: true }).inputValue();
    const field = host.getByLabel('Reply from the second device');
    await field.fill(JSON.stringify({ ...JSON.parse(reply), room: 'direct-00000000-0000-0000-0000-000000000000' }));
    await host.getByRole('button', { name: 'Connect devices' }).click();
    await host.getByRole('alert').filter({ hasText: 'different or expired' }).waitFor();
    await field.fill(reply);
    await host.getByRole('button', { name: 'Connect devices' }).click();
    await Promise.all([host, guest].map(page => page.getByRole('heading', { name: 'Devices paired.' }).waitFor()));
}

async function transfer(sender, receiver, name, buffer) {
    await sender.locator('input[type=file]').first().setInputFiles({ name, mimeType: 'application/octet-stream', buffer });
    await sender.getByRole('button', { name: 'Send selected (1)' }).click();
    await sender.getByText('Delivery confirmed', { exact: true }).waitFor();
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
    let browser;
    try {
        browser = await chromium.launch({ headless: true, executablePath: process.env.PEERLINK_CHROME, args: ['--no-proxy-server'] });
        const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
        const errors = [];
        const [host, guest] = await Promise.all([endpoint(browser, origin, errors), endpoint(browser, origin, errors)]);
        for (let round = 0; round < 2; round++) {
            await pair(host, guest);
            await transfer(host, guest, 'repeated.bin', Buffer.alloc(1024 * 1024 + 37, 65));
            await transfer(guest, host, 'random.bin', randomBytes(1024 * 1024 + 123));
            await Promise.all([host, guest].map(page => page.getByRole('button', { name: 'Leave direct session' }).click()));
            for (const page of [host, guest]) {
                await page.getByRole('button', { name: 'Create invitation' }).waitFor();
                assert.equal(page.workers().length, 0);
                const cdp = await page.context().newCDPSession(page);
                await cdp.send('HeapProfiler.collectGarbage');
                assert.equal(await page.evaluate(() => window.testPeers.filter(ref => ref.deref()).length), 0, 'Closed peer retained after leaving');
                await cdp.detach();
            }
        }
        assert.deepEqual(errors, []);
        console.log('PASS: two serverless pairing cycles, four exact downloads, no external requests or signaling sockets, workers and closed peers released.');
    } finally {
        await browser?.close();
        await new Promise(resolve => server.httpServer.close(resolve));
    }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
