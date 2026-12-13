import React, { useEffect, useState } from 'react';
import { Globe2, ShieldCheck, Sparkles, Truck } from 'lucide-react';

interface SafalLaunchSplashProps {
  onComplete: () => void;
}

const SAFAL_FRUITS = [
  { name: 'Kashmir Apples', img: '/app-apples.jpg', tag: '4L · 5L · Roll', delay: '0s' },
  { name: 'Pomegranate', img: '/app-pomegranate.jpg', tag: 'Bhagwa Export', delay: '0.12s' },
  { name: 'Oranges', img: '/app-oranges.jpg', tag: 'Nagpur Citrus', delay: '0.24s' },
  { name: 'Watermelon', img: '/app-watermelons.jpg', tag: 'Farm Fresh', delay: '0.36s' },
  { name: 'Muskmelon', img: '/app-muskmelons.jpg', tag: 'Sweet Harvest', delay: '0.48s' },
  { name: 'Bananas', img: '/app-bananas.jpg', tag: 'G9 Cavendish', delay: '0.6s' },
  { name: 'Himalayan Plums', img: '/app-plums.jpg', tag: 'Seasonal Lot', delay: '0.72s' },
];

export const SafalLaunchSplash: React.FC<SafalLaunchSplashProps> = ({ onComplete }) => {
  const [exiting, setExiting] = useState(false);

  useEffect(() => {
    const preboot = document.getElementById('safal-preboot-splash');
    if (preboot) preboot.remove();
    document.documentElement.style.backgroundColor = '';
    document.body.style.backgroundColor = '';

    const fadeTimer = setTimeout(() => setExiting(true), 3580);
    const doneTimer = setTimeout(() => onComplete(), 4000);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(doneTimer);
    };
  }, [onComplete]);

  return (
    <div
      role="dialog"
      aria-label="SAFAL App Launch"
      onClick={() => {
        setExiting(true);
        setTimeout(onComplete, 220);
      }}
      className={`safal-launch-splash fixed inset-0 z-[999999] flex items-center justify-center bg-[#02140B] transition-opacity duration-400 ease-out ${
        exiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Mobile App Frame (480px crisp vertical stage) */}
      <div
        className="relative w-full max-w-[480px] h-full sm:h-[92vh] sm:max-h-[860px] sm:rounded-[34px] overflow-hidden sm:border sm:border-emerald-400/25 shadow-[0_30px_90px_rgba(0,0,0,0.75)] flex flex-col items-center justify-between px-5 py-8 select-none"
        style={{
          background: 'linear-gradient(172deg, #031B0E 0%, #063D22 46%, #042514 82%, #02130A 100%)',
        }}
      >
        {/* Dual Volumetric Sweeping Stage Spotlights (GPU-friendly gradients, zero blur filter lag) */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -left-20 w-[340px] h-[500px] origin-top-left splash-beam-left"
          style={{
            background:
              'conic-gradient(from 132deg at 18% 0%, transparent 0deg, rgba(52, 211, 153, 0.24) 16deg, rgba(16, 185, 129, 0.06) 36deg, transparent 52deg)',
          }}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-20 -right-20 w-[340px] h-[500px] origin-top-right splash-beam-right"
          style={{
            background:
              'conic-gradient(from 200deg at 82% 0%, transparent 0deg, rgba(251, 191, 36, 0.2) 16deg, rgba(16, 185, 129, 0.08) 36deg, transparent 52deg)',
          }}
        />

        {/* Ambient Emerald Center Halo */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(circle at 50% 39%, rgba(16, 185, 129, 0.26) 0%, rgba(6, 77, 43, 0.08) 46%, transparent 74%)',
          }}
        />

        {/* Top Bar: Brand Seal & Subtle Skip */}
        <div className="relative z-10 w-full flex items-center justify-between">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/10 border border-emerald-300/25 text-[10px] font-['Manrope'] font-extrabold uppercase tracking-widest text-emerald-200 backdrop-blur-sm">
            <ShieldCheck size={12} className="text-amber-300" />
            <span>SAFAL Trade Network</span>
          </div>
          <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] font-['Manrope'] font-bold text-white/85 cursor-pointer hover:bg-white/20 transition">
            Skip →
          </span>
        </div>

        {/* Center Hero Stage: Sculpted Hexagonal Crest + Orbiting Produce Ring + Glowing Podium */}
        <div className="relative z-10 w-full flex flex-col items-center text-center my-auto py-2">
          {/* Hexagonal Frosted Crest Container with 6 Orbiting Fruit Orbs */}
          <div className="relative flex items-center justify-center w-[276px] h-[236px] mb-3 splash-crest-pop">
            {/* Rotating Dashed Golden Orbit Ring */}
            <div className="absolute w-[224px] h-[224px] rounded-full border border-dashed border-amber-300/45 splash-orbit-ring" />
            <div className="absolute w-[184px] h-[184px] rounded-full border border-emerald-300/30 animate-pulse" />

            {/* Outer Hexagonal White-Gold Crest */}
            <div
              className="relative w-[134px] h-[146px] flex items-center justify-center shadow-[0_22px_54px_rgba(0,0,0,0.55)] z-10"
              style={{
                clipPath: 'polygon(50% 0%, 96% 24%, 96% 76%, 50% 100%, 4% 76%, 4% 24%)',
                background: 'linear-gradient(155deg, #FFFFFF 0%, #E7F6EC 55%, #C9EAD6 100%)',
                padding: '5px',
              }}
            >
              <div
                className="w-full h-full flex flex-col items-center justify-center relative overflow-hidden"
                style={{
                  clipPath: 'polygon(50% 0%, 96% 24%, 96% 76%, 50% 100%, 4% 76%, 4% 24%)',
                  background: 'linear-gradient(170deg, #086336 0%, #04321B 100%)',
                }}
              >
                {/* Animated Specular Light Sweep Inside Emblem */}
                <div className="pointer-events-none absolute inset-0 bg-gradient-to-tr from-transparent via-white/30 to-transparent splash-shine-sweep" />

                <div className="w-[68px] h-[68px] rounded-2xl bg-white p-1.5 shadow-[0_8px_22px_rgba(0,0,0,0.35)] flex items-center justify-center">
                  <img
                    src="/safal-globe-logo.png"
                    alt="SAFAL Globe Logo"
                    decoding="async"
                    loading="eager"
                    className="w-full h-full object-contain"
                  />
                </div>
                <span className="mt-1.5 text-[8.5px] font-['Manrope'] font-black uppercase tracking-[0.24em] text-amber-300">
                  EST. SAFAL
                </span>
              </div>
            </div>

            {/* 6 Animated Orbiting SAFAL Fruit Medallions Around Crest */}
            <div className="absolute left-2 top-3 w-12 h-12 rounded-2xl border-2 border-white/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-slow bg-white">
              <img src="/app-apples.jpg" alt="Kashmir Apples" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
            <div className="absolute right-2 top-3 w-12 h-12 rounded-2xl border-2 border-white/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-delay bg-white">
              <img src="/app-pomegranate.jpg" alt="Pomegranate" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
            <div className="absolute -left-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full border-2 border-amber-200/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-delay bg-white">
              <img src="/app-oranges.jpg" alt="Oranges" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
            <div className="absolute -right-1 top-1/2 -translate-y-1/2 w-11 h-11 rounded-full border-2 border-emerald-200/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-slow bg-white">
              <img src="/app-watermelons.jpg" alt="Watermelons" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
            <div className="absolute left-4 bottom-2 w-11 h-11 rounded-2xl border-2 border-amber-300/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-slow bg-white">
              <img src="/app-bananas.jpg" alt="Bananas" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
            <div className="absolute right-4 bottom-2 w-11 h-11 rounded-2xl border-2 border-white/90 overflow-hidden shadow-[0_10px_24px_rgba(0,0,0,0.45)] splash-float-delay bg-white">
              <img src="/app-muskmelons.jpg" alt="Muskmelons" decoding="async" loading="eager" className="w-full h-full object-cover" />
            </div>
          </div>

          {/* Sculpted High-Contrast Hero Typography */}
          <div className="space-y-1 splash-title-rise">
            <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-amber-400/18 border border-amber-300/40 text-amber-200 text-[9.5px] font-['Manrope'] font-extrabold uppercase tracking-[0.2em]">
              <Sparkles size={10} className="text-amber-300" />
              <span>Direct Farm • Cold-Chain • Export</span>
            </div>

            <h1 className="font-editorial text-[46px] font-black tracking-[0.05em] leading-none text-white drop-shadow-[0_6px_20px_rgba(0,0,0,0.55)]">
              SAFAL
            </h1>

            <div className="font-['Manrope'] text-[18px] font-black uppercase tracking-[0.28em] text-amber-300 drop-shadow-[0_2px_10px_rgba(0,0,0,0.45)]">
              FRESH TRADE
            </div>
          </div>

          {/* Illuminated 3D Spotlight Ring Podium */}
          <div className="relative mt-3.5 w-[270px] h-[22px] flex items-center justify-center splash-podium-glow">
            <div
              className="w-full h-[14px] rounded-[999px] border-2 border-emerald-300/85 shadow-[0_0_26px_rgba(16,185,129,0.75),inset_0_0_14px_rgba(251,191,36,0.55)]"
              style={{
                background:
                  'radial-gradient(ellipse at center, rgba(251, 191, 36, 0.38) 0%, rgba(16, 185, 129, 0.3) 55%, rgba(6, 77, 43, 0.08) 100%)',
              }}
            />
            <div className="absolute -bottom-1 w-[210px] h-[8px] rounded-full bg-emerald-400/35 blur-md" />
          </div>

          {/* Smooth Flowing All-7 SAFAL Fruits Carousel Strip (GPU composited, zero backdrop blur lag) */}
          <div className="mt-4 w-full overflow-hidden ticker-mask splash-pills-fade">
            <div className="anim-ticker flex items-center gap-2.5 py-1" style={{ willChange: 'transform' }}>
              {[...SAFAL_FRUITS, ...SAFAL_FRUITS].map((fruit, idx) => (
                <div
                  key={`${fruit.name}-${idx}`}
                  className="shrink-0 flex items-center gap-2 pl-1.5 pr-3 py-1.5 rounded-2xl bg-white/14 border border-white/25 shadow-sm"
                >
                  <img
                    src={fruit.img}
                    alt={fruit.name}
                    decoding="async"
                    loading="eager"
                    className="w-8 h-8 rounded-xl object-cover border border-white/80 shrink-0"
                  />
                  <div className="text-left leading-tight">
                    <div className="text-[10.5px] font-['Manrope'] font-extrabold text-white whitespace-nowrap">
                      {fruit.name}
                    </div>
                    <div className="text-[8.5px] font-['Manrope'] font-semibold text-emerald-200 whitespace-nowrap">
                      {fruit.tag}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 2 Quick Operational Badges */}
          <div className="mt-3 flex items-center justify-center gap-2 flex-wrap splash-pills-fade">
            <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] font-['Manrope'] font-bold text-white/95 inline-flex items-center gap-1">
              <Globe2 size={11} className="text-emerald-300" /> Global Procurement
            </span>
            <span className="px-2.5 py-1 rounded-full bg-white/10 border border-white/15 text-[10px] font-['Manrope'] font-bold text-white/95 inline-flex items-center gap-1">
              <Truck size={11} className="text-amber-300" /> Live GPS Fleet
            </span>
          </div>
        </div>

        {/* Bottom Legal Name + Animated 3.0s Precision Bar */}
        <div className="relative z-10 w-full space-y-2 text-center">
          <div className="font-editorial italic text-[13px] font-bold text-emerald-100 tracking-wide">
            SAFAL Export &amp; Import Pvt Ltd
          </div>
          <div className="w-full max-w-[240px] h-1.5 mx-auto rounded-full bg-white/15 overflow-hidden border border-white/20">
            <div className="h-full rounded-full bg-gradient-to-r from-emerald-400 via-amber-300 to-emerald-300 splash-progress-fill" />
          </div>
          <div className="text-[9.5px] font-['Manrope'] font-bold uppercase tracking-[0.2em] text-emerald-200/80">
            Loading Executive Workspace...
          </div>
        </div>
      </div>
    </div>
  );
};
