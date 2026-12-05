# PeerLink

## Pair two nearby devices

Open the same HTTPS PeerLink site on both devices and connect them to the same Wi-Fi or hotspot. Keep the original invitation tab open until both devices connect.

1. In **Direct pairing** on the first device, choose **Show pairing QR**.
2. Scan and open the link on the second device. PeerLink connects automatically. You can also copy the link and open it on the second device.
3. Once both devices show **Devices paired**, either device can send files.

The PeerLink room service exchanges the WebRTC handshake. Files travel directly between devices using local network candidates. Direct pairing has no chat or file relay. Download the files you want to keep before leaving this temporary session. If the service is unavailable, choose **Pair offline** and exchange an invitation and reply using the prompts on both devices. **Online room** supports chat and relay-assisted connections.

## Transfer speed

Updated peers can negotiate native DEFLATE compression. The sender samples a chunk after the initial read batch and stops compressing when the saving falls below 10%. The receiver checks the expanded size and SHA-256 digest before committing the original bytes to local storage. Older peers continue to use raw frames. Progress checkpoints reflect bytes committed by the receiver.

In three Chrome loopback runs per version, the median receiver-confirmed rate for the benchmark's repetitive 8 MiB + 123 byte file rose from **0.82 to 7.10 MiB/s**. For a 4 MiB + 123 byte pseudo-random file, the raw-only and compression-capable configurations both measured **0.83 MiB/s** at the median and sent the same number of bytes. These are original-file throughput measurements on one Windows machine. Results depend on file contents, devices and network conditions.

To reproduce, run the frontend dev server and open `/speed-benchmark.html?mib=8`. Choose **Run full transfer benchmark**. Add `&pattern=random` for the incompressible fixture. The benchmark compares all stored bytes and reports compressed frame counts, wire bytes, peak queues and worker cleanup.
