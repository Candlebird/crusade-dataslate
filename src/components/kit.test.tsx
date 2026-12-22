import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { GameFrame, StartBar } from './GameFrame';
import { ResultPage } from './ResultPage';
import { Panel } from './ui';

const none = () => {};
// React's server output puts comments between neighbouring pieces of text.
const html = (el: JSX.Element) => renderToString(el).replace(/<!-- -->/g, '');

beforeEach(() => vi.stubGlobal('localStorage', { getItem: () => null, setItem: none }));
afterEach(() => vi.unstubAllGlobals());

describe('GameFrame', () => {
  const end = { banks: 'You keep 40 XP.', onEnd: none };

  it('shows the start screen with its button, and nothing to end yet', () => {
    const out = html(<GameFrame title="Sortie" onBack={none} end={end} start={<p>Choose</p>} bar={<StartBar label="Set out" onStart={none} />}>play</GameFrame>);
    expect(out).toContain('Choose');
    expect(out).toContain('Set out');
    expect(out).not.toContain('End run');
    expect(out).not.toContain('play<');
  });

  it('offers Back and End run while playing', () => {
    const out = html(<GameFrame title="Sortie" onBack={none} end={end} fill><i>map</i></GameFrame>);
    expect(out).toContain('Back');
    expect(out).toContain('End run');
    expect(out).toContain('class="game-fill"');
  });

  it('shows the result alone, with its own buttons', () => {
    const out = html(
      <GameFrame title="Sortie" onBack={none} end={end} bar={<b>bar</b>} result={<ResultPage title="Victory" rewards={[{ who: 'Captain', what: '+5 XP' }]} actions={<button>Done</button>} />}>
        play
      </GameFrame>,
    );
    expect(out).toContain('Victory');
    expect(out).toContain('+5 XP');
    expect(out).toContain('Done');
    expect(out).not.toContain('End run');
    expect(out).not.toContain('<b>bar</b>');
  });
});

describe('StartBar', () => {
  it('says in words why it cannot start', () => {
    expect(html(<StartBar label="Go" onStart={none} disabled why="Pick a unit" />)).toContain('Pick a unit');
    expect(html(<StartBar label="Go" onStart={none} why="Pick a unit" />)).not.toContain('Pick a unit');
  });
});

describe('ResultPage', () => {
  it('says so when nothing was earned, and leaves rewards out of a game that has none', () => {
    expect(html(<ResultPage title="Over" rewards={[]} actions={null} />)).toContain('Nothing earned');
    expect(html(<ResultPage title="Over" actions={null} />)).not.toContain('Rewards');
  });
});

describe('Panel', () => {
  it('folds by default, and not when told not to', () => {
    expect(html(<Panel id="x" title="Log">body</Panel>)).toContain('aria-expanded');
    const plain = html(<Panel id="x" title="Log" fold={false}>body</Panel>);
    expect(plain).not.toContain('aria-expanded');
    expect(plain).toContain('body');
  });

  it('is one line when empty', () => {
    const out = html(<Panel id="x" title="Log" empty="No battles yet.">body</Panel>);
    expect(out).toContain('No battles yet.');
    expect(out).not.toContain('body');
    expect(out).not.toContain('aria-expanded');
  });
});
