import { useEffect, useRef, useState } from "react";
import { useSocketEvents } from "./useSocketEvents";
import { fingerprintCommitment, voiceSafetyCode } from "../voiceSafetyCode";

const VOICE_LEVEL_THRESHOLD = 0.028;
const VOICE_SIGNAL_THROTTLE_MS = 220;
const VOICE_RTC_CONFIG = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

const sortParticipants = (participants) =>
  participants
    .filter((participant) => participant?.sid)
    .slice()
    .sort((a, b) => (a.user_name || "").localeCompare(b.user_name || ""));

export function useVoiceCall({ socket, socketRef, socketProjectId, projectApiIdRef, resetKey }) {
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [voiceJoining, setVoiceJoining] = useState(false);
  // Bumped by leave and cleanup so a microphone prompt answered afterwards is ignored.
  const joinGenerationRef = useRef(0);
  const [voiceMuted, setVoiceMuted] = useState(false);
  const [voiceParticipants, setVoiceParticipants] = useState([]);
  const [voiceError, setVoiceError] = useState("");
  const [voicePanelOpen, setVoicePanelOpen] = useState(false);
  // sid -> code both ends read aloud to confirm nobody relays the call.
  const [voiceSafetyCodes, setVoiceSafetyCodes] = useState({});
  const localStreamRef = useRef(null);
  const peerConnectionsRef = useRef(new Map());
  // sid -> the answerer's fingerprint commitment, held by the offering side.
  const peerCommitmentsRef = useRef(new Map());
  const offeringConnectionsRef = useRef(new WeakSet());
  const remoteAudioRef = useRef(new Map());
  const speakingSampleRef = useRef({ speaking: false, lastEmitTs: 0 });
  const monitorRafRef = useRef(null);
  const analyserRef = useRef(null);
  const audioContextRef = useRef(null);
  const voiceEnabledRef = useRef(false);
  const voicePanelOpenRef = useRef(false);
  const voiceMutedRef = useRef(false);

  useEffect(() => {
    voiceEnabledRef.current = voiceEnabled;
    voicePanelOpenRef.current = voicePanelOpen;
    voiceMutedRef.current = voiceMuted;
  });

  useEffect(() => {
    syncLocalTrackState({ muted: voiceMuted });
  }, [voiceMuted]);

  useEffect(() => {
    if (!voiceEnabled) {
      setVoicePanelOpen(false);
    }
  }, [voiceEnabled]);

  useEffect(() => {
    voiceEnabledRef.current = false;
    voicePanelOpenRef.current = false;
    setVoiceParticipants([]);
    setVoiceError("");
    setVoicePanelOpen(false);
    setVoiceEnabled(false);
    setVoiceJoining(false);
    setVoiceMuted(false);
    return () => {
      joinGenerationRef.current += 1;
      const activeProjectId = projectApiIdRef.current;
      if (voiceEnabledRef.current && activeProjectId != null) {
        socketRef.current?.emit("voice_leave", { projectId: String(activeProjectId) });
      }
      clearVoiceConnections();
      stopLocalVoiceStream();
    };
  }, [resetKey]);

  const upsertVoiceParticipant = (participant) => {
    if (!participant?.sid) return;
    setVoiceParticipants((prev) => {
      const idx = prev.findIndex((entry) => entry.sid === participant.sid);
      if (idx === -1) return [...prev, participant].sort((a, b) => (a.user_name || "").localeCompare(b.user_name || ""));
      const next = [...prev];
      next[idx] = { ...next[idx], ...participant };
      return next.sort((a, b) => (a.user_name || "").localeCompare(b.user_name || ""));
    });
  };

  const forgetSafetyCode = (sid) => {
    setVoiceSafetyCodes((prev) => {
      if (!(sid in prev)) return prev;
      const { [sid]: _removed, ...rest } = prev;
      return rest;
    });
  };

  const closePeerConnection = (sid) => {
    const connection = peerConnectionsRef.current.get(sid);
    if (connection) {
      try {
        connection.onicecandidate = null;
        connection.ontrack = null;
        connection.onconnectionstatechange = null;
        connection.close();
      } catch {
        // ignore close races
      }
      peerConnectionsRef.current.delete(sid);
    }
    peerCommitmentsRef.current.delete(sid);
    forgetSafetyCode(sid);
    const remoteAudio = remoteAudioRef.current.get(sid);
    if (remoteAudio) {
      try {
        remoteAudio.pause();
        remoteAudio.srcObject = null;
      } catch {
        // ignore audio cleanup races
      }
      remoteAudioRef.current.delete(sid);
    }
  };

  const removeVoiceParticipant = (sid) => {
    if (!sid) return;
    closePeerConnection(sid);
    setVoiceParticipants((prev) => prev.filter((entry) => entry.sid !== sid));
  };

  const replaceVoiceParticipants = (participants) => {
    setVoiceParticipants(sortParticipants(participants));
  };

  const emitVoiceState = (override = {}) => {
    const socket = socketRef.current;
    if (!socket?.connected || !voiceEnabledRef.current || !socketProjectId) return;
    const muted = typeof override.muted === "boolean" ? override.muted : voiceMutedRef.current;
    const speaking = typeof override.speaking === "boolean" ? override.speaking : speakingSampleRef.current.speaking;
    socket.emit("voice_state", { projectId: socketProjectId, muted, speaking });
  };

  const stopSpeakingMonitor = () => {
    if (monitorRafRef.current) {
      cancelAnimationFrame(monitorRafRef.current);
      monitorRafRef.current = null;
    }
    analyserRef.current = null;
    if (audioContextRef.current) {
      audioContextRef.current.close().catch(() => {});
      audioContextRef.current = null;
    }
    speakingSampleRef.current = { speaking: false, lastEmitTs: 0 };
  };

  const startSpeakingMonitor = (stream) => {
    stopSpeakingMonitor();
    if (!stream) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      analyserRef.current = analyser;
      audioContextRef.current = ctx;
      const sample = new Uint8Array(analyser.fftSize);

      const loop = () => {
        if (!analyserRef.current || !voiceEnabledRef.current) return;
        analyser.getByteTimeDomainData(sample);
        let total = 0;
        for (let i = 0; i < sample.length; i += 1) {
          const centered = (sample[i] - 128) / 128;
          total += centered * centered;
        }
        const rms = Math.sqrt(total / sample.length);
        const speakingNow =
          !voiceMutedRef.current &&
          rms > VOICE_LEVEL_THRESHOLD;
        const state = speakingSampleRef.current;
        const now = performance.now();
        if (speakingNow !== state.speaking && now - state.lastEmitTs > VOICE_SIGNAL_THROTTLE_MS) {
          state.speaking = speakingNow;
          state.lastEmitTs = now;
          emitVoiceState({ speaking: speakingNow });
        }
        monitorRafRef.current = requestAnimationFrame(loop);
      };
      monitorRafRef.current = requestAnimationFrame(loop);
    } catch {
      // speaking indicators are best-effort
    }
  };

  const clearVoiceConnections = () => {
    peerConnectionsRef.current.forEach((connection) => {
      try {
        connection.onicecandidate = null;
        connection.ontrack = null;
        connection.onconnectionstatechange = null;
        connection.close();
      } catch {
        // ignore close races
      }
    });
    peerConnectionsRef.current.clear();
    peerCommitmentsRef.current.clear();
    setVoiceSafetyCodes({});
    remoteAudioRef.current.forEach((audio) => {
      try {
        audio.pause();
        audio.srcObject = null;
      } catch {
        // ignore
      }
    });
    remoteAudioRef.current.clear();
  };

  const stopLocalVoiceStream = () => {
    stopSpeakingMonitor();
    const stream = localStreamRef.current;
    if (stream) {
      stream.getTracks().forEach((track) => track.stop());
    }
    localStreamRef.current = null;
  };

  const syncLocalTrackState = (next = {}) => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const muted = typeof next.muted === "boolean" ? next.muted : voiceMutedRef.current;
    const enabled = !muted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = enabled;
    });
  };

  // Offering reveals our fingerprint, so wait until the answerer has committed to theirs.
  const offerWhenCommitted = async (targetSid, connection) => {
    if (offeringConnectionsRef.current.has(connection) || !peerCommitmentsRef.current.has(targetSid)) {
      return connection;
    }
    offeringConnectionsRef.current.add(connection);
    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);
    socketRef.current?.emit("voice_offer", {
      projectId: socketProjectId,
      toSid: targetSid,
      sdp: offer,
    });
    return connection;
  };

  const ensurePeerConnection = async (targetSid, shouldOffer = false) => {
    if (!socketProjectId) return null;
    if (!targetSid || targetSid === socketRef.current?.id) return null;
    const existing = peerConnectionsRef.current.get(targetSid);
    if (existing) return shouldOffer ? offerWhenCommitted(targetSid, existing) : existing;

    const local = localStreamRef.current;
    if (!local) return null;

    const connection = new RTCPeerConnection(VOICE_RTC_CONFIG);
    peerConnectionsRef.current.set(targetSid, connection);

    local.getTracks().forEach((track) => {
      connection.addTrack(track, local);
    });

    connection.onicecandidate = (event) => {
      if (!event.candidate) return;
      socketRef.current?.emit("voice_ice", {
        projectId: socketProjectId,
        toSid: targetSid,
        candidate: event.candidate.toJSON(),
      });
    };

    connection.ontrack = (event) => {
      const [stream] = event.streams;
      if (!stream) return;
      let audioEl = remoteAudioRef.current.get(targetSid);
      if (!audioEl) {
        audioEl = new Audio();
        audioEl.autoplay = true;
        audioEl.playsInline = true;
        remoteAudioRef.current.set(targetSid, audioEl);
      }
      audioEl.srcObject = stream;
      audioEl.play().catch(() => {});
    };

    connection.onconnectionstatechange = () => {
      if (connection.connectionState === "connected") {
        voiceSafetyCode(connection.localDescription?.sdp, connection.remoteDescription?.sdp).then((code) => {
          if (code && peerConnectionsRef.current.get(targetSid) === connection) {
            setVoiceSafetyCodes((prev) => ({ ...prev, [targetSid]: code }));
          }
        });
      }
      if (["failed", "closed", "disconnected"].includes(connection.connectionState)) {
        peerConnectionsRef.current.delete(targetSid);
        peerCommitmentsRef.current.delete(targetSid);
        forgetSafetyCode(targetSid);
      }
    };

    if (shouldOffer) {
      return offerWhenCommitted(targetSid, connection);
    }
    // An unapplied offer carries this connection's fingerprint without starting negotiation.
    const draft = await connection.createOffer();
    socketRef.current?.emit("voice_commit", {
      projectId: socketProjectId,
      toSid: targetSid,
      commit: await fingerprintCommitment(draft.sdp),
    });
    return connection;
  };

  const leaveVoiceCall = () => {
    joinGenerationRef.current += 1;
    if (socketProjectId) {
      socketRef.current?.emit("voice_leave", { projectId: socketProjectId });
    }
    clearVoiceConnections();
    stopLocalVoiceStream();
    voiceEnabledRef.current = false;
    voicePanelOpenRef.current = false;
    setVoiceEnabled(false);
    setVoiceJoining(false);
    setVoicePanelOpen(false);
    setVoiceError("");
  };

  const joinVoiceCall = async () => {
    if (voiceEnabledRef.current || voiceJoining) return;
    if (!socketProjectId) {
      setVoiceError("Project connection is still loading.");
      return;
    }
    if (!socketRef.current?.connected) {
      setVoiceError("Realtime connection is offline. Reconnect and try again.");
      return;
    }
    if (typeof RTCPeerConnection !== "function") {
      setVoiceError("This browser does not support WebRTC voice calls.");
      return;
    }
    if (!navigator?.mediaDevices?.getUserMedia) {
      setVoiceError("Microphone access is not available in this browser.");
      return;
    }
    const generation = ++joinGenerationRef.current;
    setVoiceJoining(true);
    setVoiceError("");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (generation !== joinGenerationRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      localStreamRef.current = stream;
      syncLocalTrackState({
        muted: voiceMutedRef.current,
      });
      voiceEnabledRef.current = true;
      voicePanelOpenRef.current = true;
      startSpeakingMonitor(stream);
      setVoiceEnabled(true);
      setVoicePanelOpen(true);
      socketRef.current?.emit("voice_join", { projectId: socketProjectId });
      emitVoiceState({ muted: voiceMutedRef.current, speaking: false });
    } catch (err) {
      if (generation !== joinGenerationRef.current) return;
      setVoiceError(err?.message || "Couldn't access microphone.");
      stopLocalVoiceStream();
      voiceEnabledRef.current = false;
      voicePanelOpenRef.current = false;
      setVoiceEnabled(false);
    } finally {
      setVoiceJoining(false);
    }
  };

  const toggleVoiceMute = () => {
    if (!voiceEnabledRef.current) return;
    const nextMuted = !voiceMutedRef.current;
    setVoiceMuted(nextMuted);
    syncLocalTrackState({ muted: nextMuted });
    emitVoiceState({ muted: nextMuted, speaking: false });
  };

  const handleReconnect = () => {
    setVoiceError("");
    if (voiceEnabledRef.current && localStreamRef.current) {
      clearVoiceConnections();
      socketRef.current?.emit("voice_join", { projectId: socketProjectId });
      emitVoiceState({ muted: voiceMutedRef.current, speaking: false });
    }
  };

  const handleConnectError = () => {
    if (voiceEnabledRef.current) {
      setVoiceError("Voice call paused while realtime reconnects.");
    }
  };

  const shouldCreateOfferTo = (targetSid) => {
    const mySid = socketRef.current?.id;
    if (!mySid || !targetSid) return false;
    return mySid > targetSid;
  };

  const handleVoiceState = (data) => {
    const participants = Array.isArray(data?.participants) ? data.participants : [];
    const mySid = socketRef.current?.id;
    const participantIds = new Set(participants.map((participant) => participant?.sid).filter(Boolean));

    setVoiceParticipants(sortParticipants(participants));

    if (!voiceEnabledRef.current || !mySid) return;

    participants.forEach((participant) => {
      const targetSid = participant?.sid;
      if (!targetSid || targetSid === mySid) return;
      ensurePeerConnection(targetSid, shouldCreateOfferTo(targetSid)).catch(() => {
        setVoiceError("Voice link sync failed. Leaving and rejoining usually fixes it.");
      });
    });

    peerConnectionsRef.current.forEach((_, sid) => {
      if (!participantIds.has(sid)) {
        removeVoiceParticipant(sid);
      }
    });
  };

  const handleVoiceParticipantJoined = (data) => {
    const participant = data?.participant;
    if (!participant?.sid) return;
    upsertVoiceParticipant(participant);
    if (!voiceEnabledRef.current || participant.sid === socketRef.current?.id) return;
    ensurePeerConnection(participant.sid, shouldCreateOfferTo(participant.sid)).catch(() => {
      setVoiceError("Couldn't establish voice link.");
    });
  };

  const handleVoiceParticipantLeft = (data) => {
    if (!data?.sid) return;
    removeVoiceParticipant(data.sid);
  };

  const handleVoiceParticipantState = (data) => {
    if (!data?.sid) return;
    upsertVoiceParticipant({
      sid: data.sid,
      user_id: data.userId,
      user_name: data.userName,
      muted: typeof data.muted === "boolean" ? data.muted : undefined,
      speaking: typeof data.speaking === "boolean" ? data.speaking : undefined,
    });
  };

  const handleVoiceCommit = (data) => {
    const fromSid = data?.fromSid;
    const commit = data?.commit;
    if (!fromSid || typeof commit !== "string" || !voiceEnabledRef.current) return;
    if (!shouldCreateOfferTo(fromSid)) return;
    // A new commitment means the answerer started over; so must we.
    const existing = peerConnectionsRef.current.get(fromSid);
    if (existing && offeringConnectionsRef.current.has(existing)) closePeerConnection(fromSid);
    peerCommitmentsRef.current.set(fromSid, commit);
    ensurePeerConnection(fromSid, true).catch(() => {
      setVoiceError("Failed to establish voice link.");
    });
  };

  const handleVoiceOffer = async (data) => {
    const fromSid = data?.fromSid;
    const sdp = data?.sdp;
    if (!fromSid || !sdp || !voiceEnabledRef.current) return;
    // Answer once, on the connection we committed to. An offer to the side that
    // offers, or a later one (renegotiation, ICE restart), would bring a
    // fingerprint nobody committed to.
    if (shouldCreateOfferTo(fromSid)) return;
    const connection = peerConnectionsRef.current.get(fromSid);
    if (!connection || connection.remoteDescription) return;
    try {
      await connection.setRemoteDescription(new RTCSessionDescription(sdp));
      const answer = await connection.createAnswer();
      await connection.setLocalDescription(answer);
      socketRef.current?.emit("voice_answer", {
        projectId: socketProjectId,
        toSid: fromSid,
        sdp: answer,
      });
    } catch {
      setVoiceError("Couldn't handle incoming voice offer.");
    }
  };

  const handleVoiceAnswer = async (data) => {
    const fromSid = data?.fromSid;
    const sdp = data?.sdp;
    if (!fromSid || !sdp || !voiceEnabledRef.current) return;
    const connection = peerConnectionsRef.current.get(fromSid);
    if (!connection || connection.remoteDescription) return;
    const commitment = peerCommitmentsRef.current.get(fromSid);
    if (!commitment || commitment !== (await fingerprintCommitment(sdp.sdp))) {
      closePeerConnection(fromSid);
      setVoiceError("A voice link failed its security check and was dropped.");
      return;
    }
    try {
      await connection.setRemoteDescription(new RTCSessionDescription(sdp));
    } catch {
      setVoiceError("Couldn't finalize voice connection.");
    }
  };

  const handleVoiceIce = async (data) => {
    const fromSid = data?.fromSid;
    const candidate = data?.candidate;
    if (!fromSid || !candidate || !voiceEnabledRef.current) return;
    const connection = peerConnectionsRef.current.get(fromSid);
    if (!connection) return;
    try {
      await connection.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // ICE packets can race during reconnects; safe to ignore.
    }
  };

  useSocketEvents(socket, {
    voice_state: handleVoiceState,
    voice_participant_joined: handleVoiceParticipantJoined,
    voice_participant_left: handleVoiceParticipantLeft,
    voice_participant_state: handleVoiceParticipantState,
    voice_commit: handleVoiceCommit,
    voice_offer: handleVoiceOffer,
    voice_answer: handleVoiceAnswer,
    voice_ice: handleVoiceIce,
  });

  return {
    voiceEnabled,
    voiceEnabledRef,
    voiceJoining,
    voiceMuted,
    voiceParticipants,
    voiceSafetyCodes,
    voiceError,
    voicePanelOpen,
    setVoicePanelOpen,
    joinVoiceCall,
    leaveVoiceCall,
    toggleVoiceMute,
    replaceVoiceParticipants,
    handleReconnect,
    handleConnectError,
  };
}
