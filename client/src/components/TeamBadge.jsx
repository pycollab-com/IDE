import React, { useEffect, useId, useRef, useState } from 'react';

// Marks PyCollab staff. Deliberately not a checkmark: it doesn't mean "verified".
const TEAM_BADGE_LABEL = 'PyCollab team';
const BADGE_STAR_PATH = 'M12 7.2L13.4 10.4L16.8 10.7L14.2 12.9L15 16.2L12 14.5L9 16.2L9.8 12.9L7.2 10.7L10.6 10.4Z';

const TeamBadge = ({ size = 16, style = {} }) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);
  const gradientId = useId();

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event) => {
      if (!wrapperRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <span
      ref={wrapperRef}
      className="team-badge"
      style={{ '--badge-size': `${size}px`, ...style }}
    >
      <button
        type="button"
        className="team-badge-trigger"
        aria-label={TEAM_BADGE_LABEL}
        aria-expanded={open}
        title={TEAM_BADGE_LABEL}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((current) => !current);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <defs>
            <linearGradient id={gradientId} x1="4" y1="4" x2="20" y2="20" gradientUnits="userSpaceOnUse">
              <stop offset="0" stopColor="#A9BA97" />
              <stop offset="1" stopColor="#728263" />
            </linearGradient>
          </defs>
          <circle cx="12" cy="12" r="9.25" fill={`url(#${gradientId})`} />
          <circle
            cx="12"
            cy="12"
            r="9.25"
            fill="none"
            stroke="rgba(247, 247, 242, 0.42)"
            strokeWidth="0.9"
          />
          <circle cx="12" cy="12" r="8.2" fill="none" stroke="rgba(18, 17, 19, 0.12)" strokeWidth="0.65" />
          <path d={BADGE_STAR_PATH} fill="#F7F7F2" />
        </svg>
      </button>
      {open && (
        <span className="team-badge-popover" role="status">
          {TEAM_BADGE_LABEL}
        </span>
      )}
    </span>
  );
};

export default TeamBadge;
