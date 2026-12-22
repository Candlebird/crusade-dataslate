import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import { newUnit } from '../model/factory';
import { emptyUnitBattle, type BattleInput } from '../rules/battle';
import { SCAR_TABLE } from '../rules/data';
import { DeathsStep } from './BattleWizard';

describe('death rolls', () => {
  const draw = (scars: string[]) => {
    const u = { ...newUnit({ name: 'Guard' }), scars: scars.map((name) => ({ id: name, name })) };
    const input = { units: { [u.id]: { ...emptyUnitBattle(u), destroyed: true, death: { dice: [1], outcome: 'scar' } } } } as unknown as BattleInput;
    return renderToString(<DeathsStep units={[u]} input={input} setUnit={() => undefined} />);
  };

  it('does not let a unit take a scar it already has', () => {
    const [held, free] = SCAR_TABLE.map((s) => s.name);
    const html = draw([held]);
    expect(html).toMatch(new RegExp(`value="scar:${held}" disabled=""`));
    expect(html).not.toMatch(new RegExp(`value="scar:${free}" disabled=""`));
    expect(html).toContain('(already has it)');
    expect(html).not.toContain('every battle scar');
  });

  it('says so when the unit has them all', () => {
    expect(draw(SCAR_TABLE.map((s) => s.name))).toContain('already has every battle scar');
  });
});
