import { useEffect, useRef } from 'react';

// Renders the active call. Actual media requires real camera/mic permission in
// two browsers; signaling alone only produces "Ringing…".
export default function CallOverlay({ call }) {
  const localRef = useRef(null);
  const remoteRef = useRef(null);

  useEffect(() => {
    if (localRef.current && call.localStream) localRef.current.srcObject = call.localStream;
  }, [call.localStream]);

  useEffect(() => {
    if (remoteRef.current && call.remoteStream) remoteRef.current.srcObject = call.remoteStream;
  }, [call.remoteStream]);

  if (call.state === 'idle') {
    return call.notice ? (
      <div className="call-overlay" style={{ background: 'rgba(0,0,0,.72)' }}>
        <p>{call.notice}</p>
        <button className="btn" onClick={call.dismissNotice}>
          Close
        </button>
      </div>
    ) : null;
  }

  if (call.state === 'incoming') {
    return (
      <div className="call-overlay">
        <h2 style={{ margin: 0 }}>Incoming {call.video ? 'video' : 'voice'} call</h2>
        <p style={{ color: '#cbd5e1' }}>@{call.peer?.username}</p>
        <div className="call-bar">
          <button className="btn primary" onClick={call.acceptCall}>
            Accept
          </button>
          <button className="btn danger" onClick={call.declineCall}>
            Decline
          </button>
        </div>
        <p style={{ color: '#94a3b8', fontSize: '.78rem', maxWidth: 420, textAlign: 'center' }}>
          Accepting asks your browser for microphone{call.video ? ' and camera' : ''} permission.
        </p>
      </div>
    );
  }

  return (
    <div className="call-overlay">
      <h2 style={{ margin: 0 }}>
        {call.state === 'calling' ? 'Ringing…' : 'In call'} · @{call.peer?.username}
      </h2>
      <div className="call-videos">
        {call.video && <video ref={localRef} autoPlay playsInline muted />}
        {call.remoteStream && <video ref={remoteRef} className="remote" autoPlay playsInline />}
      </div>
      {!call.video && call.state === 'active' && (
        <p style={{ color: '#cbd5e1' }}>Voice call connected</p>
      )}
      <div className="call-bar">
        <button className="btn" onClick={call.toggleMute}>
          {call.muted ? 'Unmute' : 'Mute'}
        </button>
        <button className="btn danger" onClick={call.hangUp}>
          Hang up
        </button>
      </div>
      {call.notice && <p style={{ color: '#fca5a5', fontSize: '.8rem' }}>{call.notice}</p>}
    </div>
  );
}
