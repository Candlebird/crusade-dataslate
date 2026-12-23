import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Icon } from './Icon';
import { play, setSound, useSound, warm } from '../sound/sound';

/** Mute and volume. The same controls in Settings and in every game, kept on this device. */
export function SoundControls() {
  const { volume, muted } = useSound();
  const off = muted || volume === 0;
  return (
    <div className="sound-set">
      <button type="button" className="tap" onClick={() => { setSound(off ? { muted: false, volume: volume || 0.6 } : { muted: true }); play('pick'); }}>
        <Icon name={off ? 'l:volume-x' : 'l:volume-2'} /> {off ? 'Unmute' : 'Mute'}
      </button>
      <input type="range" min={0} max={100} step={5} aria-label="Volume" value={muted ? 0 : Math.round(volume * 100)}
        onChange={(e) => setSound({ volume: Number(e.target.value) / 100, muted: false })}
        onPointerUp={() => play('pick')} onKeyUp={(e) => { if (/^(Arrow|Page|Home|End)/.test(e.key)) play('pick'); }} />
      <span className="sound-num">{muted ? 0 : Math.round(volume * 100)}%</span>
    </div>
  );
}

/** The speaker in a game's title bar. Every game shows one, so this is also what loads the recordings. */
export function SoundButton({ className = 'ghost' }: { className?: string }) {
  const { volume, muted } = useSound();
  const [at, setAt] = useState<CSSProperties | null>(null);
  const box = useRef<HTMLSpanElement>(null);
  const open = !!at;
  useEffect(warm, []);
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setAt(null); };
    // Caught before the game's own Escape, which would leave the game.
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setAt(null); box.current?.querySelector('button')?.focus(); } };
    const gone = () => setAt(null);
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('resize', gone);
    return () => {
      window.removeEventListener('pointerdown', away, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('resize', gone);
    };
  }, [open]);
  const toggle = () => {
    if (open || !box.current) return setAt(null);
    const r = box.current.getBoundingClientRect();
    // Measured without the scrollbar, as `right` is; a narrow screen keeps the whole panel in view.
    const wide = document.documentElement.clientWidth;
    setAt({ top: r.bottom + 6, right: Math.max(8, Math.min(wide - r.right, wide - 332)) });
  };
  return (
    <span className="sound-btn" ref={box}>
      <button type="button" className={className} onClick={toggle} aria-label="Sound" aria-expanded={open} data-tip={open ? undefined : 'Sound'}>
        <Icon name={muted || volume === 0 ? 'l:volume-x' : 'l:volume-2'} />
      </button>
      {at && <div className="sound-pop" style={at}><SoundControls /></div>}
    </span>
  );
}
