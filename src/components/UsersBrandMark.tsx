import React from 'react';

interface UsersBrandMarkProps {
  className?: string;
}

/**
 * Unforgettable Users-app-only emblem: a bold Gold Key on an emerald rounded square.
 * (Admin app keeps its separate shield logo untouched.)
 */
export const UsersBrandMark: React.FC<UsersBrandMarkProps> = ({ className = 'h-7 w-7' }) => (
  <svg
    viewBox="0 0 512 512"
    fill="none"
    aria-hidden="true"
    className={`shrink-0 ${className}`}
  >
    <defs>
      <linearGradient id="eeUsersBg" x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#059669" />
        <stop offset="100%" stopColor="#064E3B" />
      </linearGradient>
      <linearGradient id="eeUsersGold" x1="120" y1="120" x2="392" y2="392" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FDE047" />
        <stop offset="55%" stopColor="#FBBF24" />
        <stop offset="100%" stopColor="#F59E0B" />
      </linearGradient>
    </defs>
    <rect width="512" height="512" rx="116" fill="url(#eeUsersBg)" />
    <g transform="translate(256 256) rotate(-45) translate(-256 -256)">
      <circle cx="174" cy="256" r="88" fill="url(#eeUsersGold)" />
      <rect x="234" y="226" width="184" height="60" rx="30" fill="url(#eeUsersGold)" />
      <rect x="312" y="266" width="34" height="66" rx="12" fill="url(#eeUsersGold)" />
      <rect x="364" y="266" width="34" height="50" rx="12" fill="url(#eeUsersGold)" />
      <circle cx="174" cy="256" r="34" fill="#057A55" />
    </g>
  </svg>
);
