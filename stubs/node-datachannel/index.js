// WebRTC is intentionally disabled in this local BitTorrent streamer.
// Providing these named exports lets webrtc-polyfill load without the native
// node-datachannel addon, while standard TCP/UDP BitTorrent works normally.
export class PeerConnection {
  constructor() { throw new Error('WebRTC peer is disabled in this app') }
}
export class RtcpReceivingSession {}
export class Video {}
export class Audio {}
export function cleanup () {}
export default { PeerConnection, RtcpReceivingSession, Video, Audio, cleanup }
