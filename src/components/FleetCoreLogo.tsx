import React, { useState } from 'react';
import { cn } from '../lib/utils.ts';

export const FLEETCORE_EMBLEM_DARK_SRC =
  '/src/assets/images/fleetcore_shield_dark_1797372493254.jpg';
export const FLEETCORE_EMBLEM_LIGHT_SRC =
  '/src/assets/images/fleetcore_shield_light_1797372493007.jpg';

export type FleetCoreLogoSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';
export type FleetCoreLogoSurface = 'dark' | 'light';
export type FleetCoreLogoOrientation = 'horizontal' | 'vertical';

interface FleetCoreLogoProps {
  surface?: FleetCoreLogoSurface;
  size?: FleetCoreLogoSize;
  orientation?: FleetCoreLogoOrientation;
  showWordmark?: boolean;
  wordmarkText?: string;
  wordmarkClassName?: string;
  className?: string;
  alt?: string;
}

const ICON_BOX_CLASSES: Record<FleetCoreLogoSize, string> = {
  xs: 'w-7 h-7 rounded-lg',
  sm: 'w-8 h-8 rounded-lg',
  md: 'w-9 h-9 rounded-xl',
  lg: 'w-12 h-12 rounded-xl',
  xl: 'w-14 h-14 rounded-2xl',
};

const WORDMARK_CLASSES: Record<FleetCoreLogoSize, string> = {
  xs: 'text-base',
  sm: 'text-lg',
  md: 'text-xl',
  lg: 'text-xl',
  xl: 'text-2xl',
};

function ShieldTelemetryFallbackSvg({
  surface,
  className,
}: {
  surface: FleetCoreLogoSurface;
  className?: string;
}) {
  const isLight = surface === 'light';
  return (
    <svg
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn('w-full h-full p-1', className)}
    >
      {/* Precision geometric shield body */}
      <path
        d="M32 5L54 13.5V30.5C54 44.2 44.6 54.6 32 59C19.4 54.6 10 44.2 10 30.5V13.5L32 5Z"
        fill={isLight ? '#050912' : '#0B1526'}
        stroke={isLight ? '#050912' : '#F8FAFC'}
        strokeWidth="2"
      />
      {/* Crisp white inner geometric trim */}
      <path
        d="M32 10.2L49 16.8V30.2C49 41.1 41.7 49.5 32 53.3C22.3 49.5 15 41.1 15 30.2V16.8L32 10.2Z"
        stroke="#F8FAFC"
        strokeWidth="1.6"
        strokeOpacity="0.92"
      />
      {/* Telemetry pulse waveform split in Kenyan emerald & crimson */}
      <path
        d="M12 32H21L24.5 23L29 41L32.5 28"
        stroke={isLight ? '#006B3F' : '#10B981'}
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M32.5 28L36 39L39.5 24L43 32H52"
        stroke="#BB1924"
        strokeWidth="2.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Precision route chevron */}
      <path
        d="M27.5 19L32 15.5L36.5 19"
        stroke={isLight ? '#10B981' : '#34D399'}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FleetCoreLogo({
  surface = 'dark',
  size = 'sm',
  orientation = 'horizontal',
  showWordmark = true,
  wordmarkText = 'FleetCore',
  wordmarkClassName,
  className,
  alt = 'FleetCore precision logistics shield emblem',
}: FleetCoreLogoProps) {
  const [imgFailed, setImgFailed] = useState(false);
  const src = surface === 'light' ? FLEETCORE_EMBLEM_LIGHT_SRC : FLEETCORE_EMBLEM_DARK_SRC;

  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap shrink-0 select-none',
        orientation === 'vertical' ? 'flex-col justify-center gap-2 text-center' : 'flex-row gap-2.5',
        className
      )}
    >
      <span
        className={cn(
          'relative inline-flex items-center justify-center overflow-hidden shrink-0',
          ICON_BOX_CLASSES[size],
          surface === 'light'
            ? 'bg-white border border-slate-200/90 shadow-xs'
            : 'bg-[#050912] border border-white/15 shadow-sm shadow-emerald-950/60'
        )}
      >
        {imgFailed ? (
          <ShieldTelemetryFallbackSvg surface={surface} />
        ) : (
          <img
            src={src}
            alt={alt}
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover scale-[1.32]"
          />
        )}
      </span>

      {showWordmark && (
        <span
          className={cn(
            'font-display font-extrabold tracking-tight leading-none',
            WORDMARK_CLASSES[size],
            surface === 'light' ? 'text-slate-900' : 'text-white',
            wordmarkClassName
          )}
        >
          {wordmarkText}
        </span>
      )}
    </span>
  );
}
