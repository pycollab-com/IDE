import { motion, AnimatePresence } from "framer-motion";
import { FiChevronDown, FiMic, FiMicOff, FiVolume2 } from "react-icons/fi";

export default function VoicePanel({ voice, user, isViewerMode }) {
  const {
    voiceEnabled,
    voiceMuted,
    voiceParticipants,
    voiceSafetyCodes,
    voiceError,
    voicePanelOpen,
    setVoicePanelOpen,
    toggleVoiceMute,
  } = voice;

  return (
    <>
      <AnimatePresence>
        {!isViewerMode && voiceEnabled && voicePanelOpen && (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            className="voice-panel"
          >
            <div className="voice-panel-head">
              <span className="voice-panel-title">
                <FiVolume2 size={14} />
                Call · {voiceParticipants.length} {voiceParticipants.length === 1 ? "person" : "people"}
              </span>
              <button className="icon-btn voice-panel-close" onClick={() => setVoicePanelOpen(false)} aria-label="Hide call" title="Hide call">
                <FiChevronDown size={14} />
              </button>
            </div>
            <div className="voice-panel-controls">
              <button className={`voice-control-btn ${voiceMuted ? "active" : ""}`} onClick={toggleVoiceMute} aria-label="Mute microphone" aria-pressed={voiceMuted}>
                {voiceMuted ? <FiMic size={13} /> : <FiMicOff size={13} />}
                {voiceMuted ? "Unmute" : "Mute"}
              </button>
            </div>
            {voiceError && <div className="voice-panel-error">{voiceError}</div>}
            <div className="voice-participants">
              {voiceParticipants.map((participant) => {
                const isSelf = participant.user_id === user?.id;
                const muted = !!participant.muted;
                const speaking = !!participant.speaking && !muted;
                const safetyCode = voiceSafetyCodes[participant.sid];
                return (
                  <div key={participant.sid} className={`voice-participant ${speaking ? "speaking" : ""}`}>
                    <span className="voice-participant-name">
                      {participant.user_name || "Someone"}
                      {isSelf ? " (You)" : ""}
                      {safetyCode && (
                        <span className="voice-safety-code" title="Read this aloud; they should see the same code. A mismatch means the call is being intercepted.">
                          {safetyCode}
                        </span>
                      )}
                    </span>
                    <span className="voice-participant-state">
                      {muted ? <FiMicOff size={12} /> : <FiMic size={12} />}
                      {muted ? "Muted" : speaking ? "Speaking" : "Listening"}
                    </span>
                  </div>
                );
              })}
              {voiceParticipants.length === 0 && <div className="voice-empty">No one is in the call yet.</div>}
            </div>
            {Object.keys(voiceSafetyCodes).length > 0 && (
              <div className="voice-safety-hint">Compare codes aloud. If they differ, someone is listening in.</div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      {!isViewerMode && voiceError && !voiceEnabled && <div className="voice-inline-error">{voiceError}</div>}
    </>
  );
}
