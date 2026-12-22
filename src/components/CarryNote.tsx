import { EXPEDITION } from '../rules/downtimeData';

/** The carrying share spelled out: how many units carry, why not all, and (optionally) what that means for the finish. */
export function CarryNote({ carrying, why, example }: { carrying: number; why: string; example?: string }) {
  const full = carrying >= EXPEDITION.squadMax;
  return (
    <p className="small" style={{ margin: '0.25rem 0', ...(full ? {} : { color: 'var(--warn)' }) }}>
      {full
        ? <>Full squad: carries home everything found.</>
        : <>Carrying {carrying} of {EXPEDITION.squadMax} ({why}): only <b>{carrying}/{EXPEDITION.squadMax}</b> of the Supply, Materials, RP and Shards found comes home; the rest is left behind. XP isn't cut.{example ? ` So ${example}.` : ''}</>}
    </p>
  );
}
