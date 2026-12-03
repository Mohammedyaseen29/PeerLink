# PeerLink

## Pair two nearby devices

Open PeerLink over HTTPS or localhost on both devices and connect them to the same Wi-Fi or hotspot. Choose **Direct pairing** on both.

1. On the first device, choose **Create invitation**.
2. On the second, choose **Use an invitation** and scan the QR code. You can also paste the invitation and choose **Create reply**.
3. Scan the reply on the first device, or paste it and choose **Connect devices**. Once both show **Devices paired**, either device can send files.

After the app loads, direct pairing uses local WebRTC candidates and exchanges connection details through the two codes. It uses no signaling server, STUN provider, TURN relay or file host. The network must allow the devices to reach each other. Download the files you want to keep before leaving this temporary session. **Online room** remains available for hosted discovery and relay-assisted connections.

## Transfer speed

Updated peers can negotiate native DEFLATE compression. The sender samples a chunk after the initial read batch and stops compressing when the saving falls below 10%. The receiver checks the expanded size and SHA-256 digest before committing the original bytes to local storage. Older peers continue to use raw frames. Progress checkpoints reflect bytes committed by the receiver.

In three Chrome loopback runs per version, the median receiver-confirmed rate for the benchmark's repetitive 8 MiB + 123 byte file rose from **0.82 to 7.10 MiB/s**. For a 4 MiB + 123 byte pseudo-random file, the raw-only and compression-capable configurations both measured **0.83 MiB/s** at the median and sent the same number of bytes. These are original-file throughput measurements on one Windows machine. Results depend on file contents, devices and network conditions.

To reproduce, run the frontend dev server and open `/speed-benchmark.html?mib=8`. Choose **Run full transfer benchmark**. Add `&pattern=random` for the incompressible fixture. The benchmark compares all stored bytes and reports compressed frame counts, wire bytes, peak queues and worker cleanup.
