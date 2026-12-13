import React, { useEffect, useState } from 'react';
import { ShieldCheck, CheckCircle2, Package, Truck, MapPin } from 'lucide-react';

const OPS_PILLARS = [
  { label: 'Cold Storage', icon: ShieldCheck },
  { label: 'Quality Check', icon: CheckCircle2 },
  { label: 'Packing', icon: Package },
  { label: 'Loading', icon: Truck },
  { label: 'Global Supply', icon: MapPin },
];

export const MobileSignboardHero: React.FC = () => {
  const [opStepIdx, setOpStepIdx] = useState(0);

  useEffect(() => {
    const id = setInterval(() => {
      setOpStepIdx((prev) => (prev + 1) % OPS_PILLARS.length);
    }, 1400);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="safal-arch-bg rounded-2xl border-[1.5px] border-[#0D4E90]/35 px-2.5 py-2.5 shadow-sm overflow-hidden relative">
      <div className="flex items-stretch gap-1.5">
        {/* Left: Eat Fresh + Animated Produce Cluster */}
        <div className="w-[46px] shrink-0 flex flex-col justify-between items-start py-0.5">
          <div className="font-['Manrope'] text-[6.5px] font-bold leading-[1.15] text-[#087A3E]">
            Eat Fresh
            <br />
            Get Good Health
          </div>
          <div className="relative w-[46px] h-[52px] mt-1">
            <img
              src="/app-apples.jpg"
              alt="Kashmir Apples"
              className="w-6 h-6 rounded-full object-cover border border-white shadow-xs absolute bottom-4 left-0 anim-fruit-1"
            />
            <img
              src="/app-oranges.jpg"
              alt="Nagpur Oranges"
              className="w-6 h-6 rounded-full object-cover border border-white shadow-xs absolute bottom-5 right-0 anim-fruit-2"
            />
            <img
              src="/app-pomegranate.jpg"
              alt="Bhagwa Pomegranate"
              className="w-7 h-7 rounded-full object-cover border-2 border-white shadow-sm absolute bottom-0 left-2 anim-fruit-3"
            />
          </div>
        </div>

        {/* Center: Floating Globe + Orbit Airplane + Animated SAFAL Cinzel Wordmark + Tagline */}
        <div className="flex-1 min-w-0 flex flex-col items-center justify-center text-center">
          <div className="flex items-center justify-center gap-1.5">
            <div className="relative w-9 h-9 flex items-center justify-center shrink-0">
              <svg viewBox="0 0 60 60" className="w-9 h-9 absolute inset-0 text-[#0D4E90]/55 anim-orbit">
                <circle cx="30" cy="30" r="26" fill="none" stroke="currentColor" strokeWidth="1.3" strokeDasharray="3.5 3.5" />
                <path d="M28 2 L33 6 L28 9 L29 6 Z" fill="#0D4E90" />
              </svg>
              <img
                src="/safal-globe-logo.png"
                alt="SAFAL Globe"
                className="w-6.5 h-6.5 rounded-full bg-white p-0.5 object-contain relative z-10 anim-globe"
              />
            </div>

            <div className="text-left">
              <div className="font-safal-brand text-[20px] font-extrabold leading-none flex items-center">
                <span className="safal-wordmark-anim">SA</span>
                <span className="relative inline-block safal-wordmark-anim">
                  F
                  <svg
                    viewBox="0 0 24 16"
                    className="w-3.5 h-2.5 text-[#087A3E] absolute -top-2 -right-0.5 anim-leaf"
                    fill="currentColor"
                  >
                    <path d="M2 14 C6 3, 18 1, 22 2 C19 9, 11 14, 2 14 Z" />
                  </svg>
                </span>
                <span className="safal-wordmark-anim">AL</span>
              </div>
              <div className="font-['Manrope'] text-[6.5px] font-extrabold tracking-wide text-[#de3e3f] uppercase leading-none mt-1 whitespace-nowrap">
                EXPORT &amp; IMPORT PVT LTD
              </div>
            </div>
          </div>

          <div className="font-editorial italic text-[9.5px] text-[#325140] mt-1 whitespace-nowrap">
            — Freshness Beyond Borders —
          </div>

          <div className="mt-1.5 w-full relative overflow-hidden rounded-full bg-[#064D2B] text-white py-0.5 px-1.5 anim-shine">
            <span className="font-['Manrope'] text-[5.7px] font-bold tracking-[0.03em] uppercase relative z-10 whitespace-nowrap block">
              FRUITS IMPORT · EXPORT · WHOLESALE · COLD STORAGE
            </span>
          </div>
        </div>

        {/* Right: Animated 5 Vertical Workflow Pillars */}
        <div className="w-[82px] shrink-0 border-l border-[#DCE8DF] pl-1.5 flex flex-col justify-between gap-0.5">
          {OPS_PILLARS.map((op, i) => {
            const Icon = op.icon;
            const active = i === opStepIdx;
            return (
              <div
                key={op.label}
                className={`flex items-center gap-1 px-1 py-0.5 rounded-md transition-all duration-300 ${
                  active ? 'bg-[#064D2B] text-white shadow-2xs translate-x-0.5' : 'text-[#2D4B3B]'
                }`}
              >
                <span
                  className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shrink-0 ${
                    active ? 'bg-white/20 text-white' : 'bg-[#EDF5EF] text-[#064D2B]'
                  }`}
                >
                  <Icon size={8} />
                </span>
                <span className="text-[6.2px] font-['Manrope'] font-bold tracking-tight uppercase leading-none whitespace-nowrap">
                  {op.label}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
