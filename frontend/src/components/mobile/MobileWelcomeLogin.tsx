import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, Lock, Mail, ArrowRight, X, Monitor } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { MobileSignboardHero } from './MobileSignboardHero';

interface MobileWelcomeLoginProps {
  onSwitchToWeb?: () => void;
}

const WELCOME_SLIDES = [
  { img: '/app-apples.jpg', cap: '01/03', sub: 'Kashmir Apples · 4L & 5L Grading' },
  { img: '/app-pomegranate.jpg', cap: '02/03', sub: 'Bhagwa Pomegranate · Export Per Kg' },
  { img: '/app-oranges.jpg', cap: '03/03', sub: 'Nagpur Oranges · Cold Chain Hub' },
];

export const MobileWelcomeLogin: React.FC<MobileWelcomeLoginProps> = ({ onSwitchToWeb }) => {
  const { login } = useAuth();
  const [slideIdx, setSlideIdx] = useState(0);
  const [showSignInSheet, setShowSignInSheet] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const id = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % WELCOME_SLIDES.length);
    }, 4500);
    return () => clearInterval(id);
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsSubmitting(true);
      setError('');
      await login(email.trim(), password);
    } catch (err: any) {
      setError(err.message || 'Login failed. Please verify your SAFAL credentials.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const slide = WELCOME_SLIDES[slideIdx];

  return (
    <div className="min-h-screen safal-glass-canvas flex items-center justify-center sm:p-4">
      <div className="w-full sm:max-w-[412px] min-h-screen sm:min-h-[780px] sm:max-h-[860px] safal-glass-canvas sm:rounded-[40px] sm:border-[6px] sm:border-white/90 sm:shadow-[0_24px_60px_rgba(6,77,43,0.14)] flex flex-col justify-between overflow-hidden relative">
        {/* Top Signboard + Produce Showcase */}
        <div className="px-4 pt-5 sm:pt-7 space-y-3">
          <MobileSignboardHero />

          <div className="relative h-[240px] sm:h-[255px] rounded-[24px] overflow-hidden bg-[#EDF5EF] border border-[#DCE8DF] shadow-sm">
            <img src={slide.img} alt={slide.sub} className="w-full h-full object-cover anim-kenburns" />
            <div className="absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-black/65 via-black/15 to-transparent" />
            <span className="absolute top-3 right-3 px-2.5 py-1 rounded-full bg-white/90 text-[11px] font-['Manrope'] font-bold text-[#12472D] shadow-sm tabular-nums">
              {slide.cap}
            </span>
            <div className="absolute bottom-3 left-3.5 right-3.5 flex items-center justify-between gap-2 text-white">
              <div className="min-w-0">
                <div className="font-['Manrope'] text-[9.5px] font-extrabold tracking-wider uppercase text-white/90">
                  ACTIVE COMMODITY
                </div>
                <div className="font-editorial italic text-[15px] text-white truncate">{slide.sub}</div>
              </div>
              <span className="w-2 h-2 rounded-full bg-[#4ADE80] animate-ping shrink-0" />
            </div>
          </div>

          <div className="flex items-center justify-center gap-1.5">
            {WELCOME_SLIDES.map((_, i) => (
              <button
                key={i}
                type="button"
                onClick={() => setSlideIdx(i)}
                aria-label={`Slide ${i + 1}`}
                className={`h-1 rounded-full border-0 p-0 cursor-pointer transition-all ${
                  slideIdx === i ? 'w-7 bg-[#064D2B]' : 'w-4 bg-[#DCE8DF]'
                }`}
              />
            ))}
          </div>

          {/* 3-Card Operational Highlights */}
          <div className="grid grid-cols-3 gap-2">
            <div className="safal-glass-card rounded-2xl px-2 py-2 text-center">
              <div className="font-['Manrope'] text-xs font-extrabold text-[#064D2B]">Apples 5L/4L</div>
              <div className="text-[9.5px] font-medium text-[#6B8275] truncate">Live Stock Cut</div>
            </div>
            <div className="safal-glass-card rounded-2xl px-2 py-2 text-center">
              <div className="font-['Manrope'] text-xs font-extrabold text-[#087A3E]">Pomegranate</div>
              <div className="text-[9.5px] font-medium text-[#6B8275] truncate">Export ₹ / Kg</div>
            </div>
            <div className="safal-glass-card rounded-2xl px-2 py-2 text-center">
              <div className="font-['Manrope'] text-xs font-extrabold text-[#12472D]">PO &amp; CDs</div>
              <div className="text-[9.5px] font-medium text-[#6B8275] truncate">Manual Advance</div>
            </div>
          </div>
        </div>

        {/* Bottom Welcome Headline & Sign In CTA */}
        <div className="px-6 pb-7 pt-2 text-center space-y-3">
          <div className="space-y-1">
            <h2 className="font-editorial text-[25px] font-bold text-[#12472D] leading-[1.12]">
              Orchard Freshness,
              <br />
              <span className="italic font-semibold text-[#087A3E]">Delivered</span> at Scale
            </h2>
            <p className="text-[11.5px] text-[#6B8275] leading-relaxed max-w-[260px] mx-auto">
              Admin, Staff, Accountant, Vendor &amp; Buyer workflows in one clean app
            </p>
          </div>

          <button
            type="button"
            onClick={() => setShowSignInSheet(true)}
            className="w-full max-w-[260px] py-3.5 rounded-2xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-['Manrope'] font-bold text-sm shadow-md cursor-pointer transition inline-flex items-center justify-center gap-2"
          >
            <span>Enter SAFAL Workspace</span>
            <ArrowRight size={16} />
          </button>

          {onSwitchToWeb && (
            <div>
              <button
                type="button"
                onClick={onSwitchToWeb}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#6B8275] hover:text-[#064D2B] bg-transparent border-0 cursor-pointer"
              >
                <Monitor size={12} />
                <span>Switch to Classic Web View</span>
              </button>
            </div>
          )}
        </div>

        {/* Slide-Up Authentication Sheet (Wired directly to real useAuth().login) */}
        {showSignInSheet && (
          <div
            className="absolute inset-0 z-30 bg-[#0B1F14]/50 backdrop-blur-[1px] flex items-end"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowSignInSheet(false);
            }}
          >
            <div className="w-full safal-glass-chrome border-t border-white/95 rounded-t-[28px] px-5 pt-3 pb-7 shadow-2xl">
              <div className="w-10 h-1 bg-[#DCE8DF] rounded-full mx-auto mb-3" />
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center gap-2.5">
                  <img
                    src="/safal-globe-logo.png"
                    alt="SAFAL"
                    className="w-9 h-9 rounded-xl bg-[#EDF5EF] p-1 object-contain border border-[#DCE8DF]"
                  />
                  <div>
                    <span className="text-[10px] font-['Manrope'] font-bold uppercase tracking-wider text-[#087A3E]">
                      Authorized ERP Sign-In
                    </span>
                    <h3 className="font-editorial text-lg font-bold text-[#12472D]">SAFAL Operations Portal</h3>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowSignInSheet(false)}
                  className="w-8 h-8 rounded-full bg-[#F4FAF6] text-[#6B8275] flex items-center justify-center border-0 cursor-pointer"
                  aria-label="Close sign in"
                >
                  <X size={16} />
                </button>
              </div>

              {error && (
                <div className="mb-3 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-semibold">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-3">
                <div>
                  <label className="block text-[11px] font-bold text-[#325140] mb-1">Official Email / ID</label>
                  <div className="relative">
                    <Mail size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B8275]" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@safalexports.com"
                      className="w-full pl-10 pr-3.5 py-3 rounded-2xl bg-[#FAFDFB] border border-[#DCE8DF] text-xs font-semibold text-[#173126] outline-none focus:border-[#064D2B]"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-bold text-[#325140] mb-1">Password</label>
                  <div className="relative">
                    <Lock size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#6B8275]" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full pl-10 pr-10 py-3 rounded-2xl bg-[#FAFDFB] border border-[#DCE8DF] text-xs font-semibold text-[#173126] outline-none focus:border-[#064D2B]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#6B8275] bg-transparent border-0 cursor-pointer"
                      aria-label="Toggle password visibility"
                    >
                      {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 rounded-2xl bg-[#064D2B] hover:bg-[#087A3E] text-white font-['Manrope'] font-bold text-sm shadow-md cursor-pointer transition disabled:opacity-60"
                >
                  {isSubmitting ? 'Signing In...' : 'Sign In to SAFAL App'}
                </button>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
