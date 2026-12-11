import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

// Only public STUN is configured. Without a TURN server, calls fail on
// restrictive NATs/symmetric networks. That is a real limitation, not a bug in
// this code, and it is surfaced in the UI.
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/**
 * WebRTC call controller.
 *
 * "Signaling" here means the invite/answer/ICE exchange through the server. It
 * is verified by automated tests. A real audio/video call additionally needs two
 * browsers with camera+mic permission and reachable ICE candidates — that cannot
 * be proven by a signaling test.
 */
export function useCall({ socket, selfId, onError }) {
  const [state, setState] = useState('idle'); // idle | calling | incoming | active | ended
  const [peer, setPeer] = useState(null);
  const [video, setVideo] = useState(false);
  const [muted, setMuted] = useState(false);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [notice, setNotice] = useState(null);

  const pcRef = useRef(null);
  const localRef = useRef(null);
  const incomingRef = useRef(null);
  const peerRef = useRef(null);

  const cleanup = useCallback(() => {
    pcRef.current?.getSenders().forEach((sender) => {
      try {
        sender.track?.stop();
      } catch {
        /* ignore */
      }
    });
    pcRef.current?.close();
    pcRef.current = null;
    localRef.current?.getTracks().forEach((track) => track.stop());
    localRef.current = null;
    incomingRef.current = null;
    peerRef.current = null;
    setLocalStream(null);
    setRemoteStream(null);
    setPeer(null);
    setState('idle');
    setMuted(false);
    setVideo(false);
  }, []);

  const makePeerConnection = useCallback(
    (remoteUserId) => {
      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pc.onicecandidate = (event) => {
        if (event.candidate && remoteUserId) {
          api
            .signal(remoteUserId, 'call:ice', { candidate: event.candidate })
            .catch(() => {});
        }
      };
      pc.ontrack = (event) => {
        setRemoteStream(event.streams[0]);
      };
      pc.onconnectionstatechange = () => {
        if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
          setNotice(
            pc.connectionState === 'failed'
              ? 'Connection failed — a TURN server is usually required on restrictive networks.'
              : null
          );
          if (pc.connectionState !== 'disconnected') cleanup();
        }
      };
      pcRef.current = pc;
      return pc;
    },
    [cleanup]
  );

  async function ensureMedia(withVideo) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot access camera or microphone.');
    }
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: withVideo ? { width: { ideal: 640 }, height: { ideal: 480 } } : false,
    });
    localRef.current = stream;
    setLocalStream(stream);
    return stream;
  }

  const startCall = useCallback(
    async (target, { video: withVideo = false } = {}) => {
      setNotice(null);
      try {
        const stream = await ensureMedia(withVideo);
        setVideo(withVideo);
        peerRef.current = target.id;
        setPeer(target);
        setState('calling');
        const pc = makePeerConnection(target.id);
        stream.getTracks().forEach((track) => pc.addTrack(track, stream));
        const offer = await pc.createOffer({ offerToReceiveAudio: true, offerToReceiveVideo: withVideo });
        await pc.setLocalDescription(offer);
        await api.signal(target.id, 'call:invite', { sdp: offer, video: withVideo });
      } catch (err) {
        setNotice(
          err?.name === 'NotAllowedError'
            ? 'Camera/microphone permission was denied.'
            : err?.message || 'Could not start the call.'
        );
        cleanup();
        onError?.(err?.message || 'call_failed');
      }
    },
    [cleanup, makePeerConnection, onError]
  );

  const acceptCall = useCallback(async () => {
    const incoming = incomingRef.current;
    if (!incoming) return;
    try {
      const stream = await ensureMedia(incoming.video);
      setVideo(Boolean(incoming.video));
      peerRef.current = incoming.from;
      setPeer({ id: incoming.from, username: incoming.fromUsername });
      setState('active');
      const pc = makePeerConnection(incoming.from);
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      await pc.setRemoteDescription(new RTCSessionDescription(incoming.sdp));
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await api.signal(incoming.from, 'call:answer', { sdp: answer });
    } catch (err) {
      setNotice(
        err?.name === 'NotAllowedError'
          ? 'Camera/microphone permission was denied.'
          : err?.message || 'Could not accept the call.'
      );
      await api.signal(incoming.from, 'call:decline', {}).catch(() => {});
      cleanup();
    }
  }, [cleanup, makePeerConnection]);

  const declineCall = useCallback(async () => {
    const incoming = incomingRef.current;
    if (incoming) await api.signal(incoming.from, 'call:decline', {}).catch(() => {});
    cleanup();
  }, [cleanup]);

  const hangUp = useCallback(async () => {
    const target = peerRef.current;
    if (target) await api.signal(target, 'call:end', {}).catch(() => {});
    cleanup();
  }, [cleanup]);

  const toggleMute = useCallback(() => {
    const track = localRef.current?.getAudioTracks?.()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMuted(!track.enabled);
  }, []);

  // Signaling events arrive from the socket connection owned by App.
  useEffect(() => {
    if (!socket) return undefined;

    const onInvite = async (payload) => {
      if (Number(payload.from) === Number(selfId)) return;
      if (state !== 'idle') {
        await api.signal(payload.from, 'call:decline', {}).catch(() => {});
        return;
      }
      incomingRef.current = payload;
      setPeer({ id: payload.from, username: payload.fromUsername });
      setVideo(Boolean(payload.video));
      setState('incoming');
    };

    const onAnswer = async (payload) => {
      if (!pcRef.current || !payload.sdp) return;
      await pcRef.current.setRemoteDescription(new RTCSessionDescription(payload.sdp));
      setState('active');
    };

    const onIce = async (payload) => {
      if (!pcRef.current || !payload.candidate) return;
      try {
        await pcRef.current.addIceCandidate(new RTCIceCandidate(payload.candidate));
      } catch {
        /* candidate can arrive before the remote description; browsers retry */
      }
    };

    const onDecline = () => {
      setNotice('Call declined.');
      cleanup();
    };

    const onEnd = () => {
      setNotice('Call ended.');
      cleanup();
    };

    socket.on('call:invite', onInvite);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice', onIce);
    socket.on('call:decline', onDecline);
    socket.on('call:end', onEnd);
    return () => {
      socket.off('call:invite', onInvite);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice', onIce);
      socket.off('call:decline', onDecline);
      socket.off('call:end', onEnd);
    };
  }, [socket, selfId, state, cleanup]);

  useEffect(() => cleanup, [cleanup]);

  return {
    state,
    peer,
    video,
    muted,
    localStream,
    remoteStream,
    notice,
    startCall,
    acceptCall,
    declineCall,
    hangUp,
    toggleMute,
    dismissNotice: () => setNotice(null),
  };
}
