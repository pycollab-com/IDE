import { useLayoutEffect, useRef, useState } from "react";
import { FiChevronDown } from "react-icons/fi";
import HubInfoPanel from "../../components/HubInfoPanel";
import { formatPortReading } from "../hooks/useRoboticsHub";

export default function HubInfoControl({ robotics, remoteHub, canEdit, isPybricksProject }) {
  const {
    hubInfoOpen,
    setHubInfoOpen,
    roboticsHubState,
    visibleHubInfo,
    visibleTelemetryAvailable,
    visibleActivePorts,
    visibleHubTitle,
    sendHubAction,
  } = robotics;
  const { isRemoteHubGuestMode, remoteHubHost } = remoteHub;
  const hubInfoTriggerRef = useRef(null);
  const [hubInfoPopoverStyle, setHubInfoPopoverStyle] = useState(null);

  // The popover is fixed-positioned so it escapes the editor's overflow:hidden
  // clipping; anchor it under the trigger's right edge from the live rect.
  useLayoutEffect(() => {
    if (!hubInfoOpen) {
      setHubInfoPopoverStyle(null);
      return undefined;
    }
    const reposition = () => {
      const trigger = hubInfoTriggerRef.current;
      if (!trigger) return;
      const rect = trigger.getBoundingClientRect();
      setHubInfoPopoverStyle({
        top: rect.bottom + 8,
        right: Math.max(12, window.innerWidth - rect.right),
      });
    };
    reposition();
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [hubInfoOpen]);

  return (
    <div className="hub-info-control">
      <button
        ref={hubInfoTriggerRef}
        type="button"
        className={`hub-info-trigger ${hubInfoOpen ? "active" : ""}`}
        onClick={() => setHubInfoOpen((open) => !open)}
        title={visibleHubTitle || "Hub port readings are starting"}
        aria-expanded={hubInfoOpen}
      >
        <span className="hub-info-battery">
          {visibleTelemetryAvailable && Number.isFinite(visibleHubInfo?.batteryPercent)
            ? `${visibleHubInfo.batteryPercent}%`
            : visibleHubInfo?.telemetryError
              ? "Readings unavailable"
            : visibleHubInfo?.hubRunning
              ? "Readings paused"
              : "Reading…"}
        </span>
        {visibleActivePorts.slice(0, 2).map((port) => (
          <span className="hub-info-port-summary" key={port.port}>
            <strong>{port.port}</strong> {formatPortReading(port)}
          </span>
        ))}
        <FiChevronDown size={13} />
      </button>
      {hubInfoOpen && (
        <div className="hub-info-popover" style={hubInfoPopoverStyle || undefined}>
          <HubInfoPanel
            hub={visibleHubInfo}
            isRemoteGuest={isRemoteHubGuestMode}
            remoteHostName={remoteHubHost?.userName}
            onAction={
              !isRemoteHubGuestMode &&
              canEdit &&
              (isPybricksProject || roboticsHubState?.hubActionsAvailable)
                ? sendHubAction
                : undefined
            }
          />
        </div>
      )}
    </div>
  );
}
