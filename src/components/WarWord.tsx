import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { href } from '../route';
import { WORDS } from '../rules/words';
import { Modal } from './ui';

/** Open a section of the rules page and bring it into view; the page may take a moment to load. */
function showSection(id: string, tries = 20) {
  setTimeout(() => {
    const el = document.getElementById(id);
    if (!el) return tries > 1 ? showSection(id, tries - 1) : undefined;
    if (el.classList.contains('collapsed')) el.querySelector<HTMLButtonElement>('button.fold')?.click();
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, 100);
}

/** A war word a new player may not know: tap it to read what the word list says it means, with a link to its rule. */
export function WarWord({ say, children }: { say: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const word = WORDS.find((w) => w.say === say);
  const see = word?.see;
  // No rule section to link to: a plain tip will do.
  if (!see) return <span className="war-word" tabIndex={0} data-tip={word?.means}>{children}</span>;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    setOpen(true);
  };
  return (
    <>
      {/* A span so it wraps with the sentence; the padding makes it easy to tap without moving the lines. */}
      <span className="war-word" role="button" tabIndex={0} style={{ cursor: 'pointer', padding: '0.6em 0.2em', margin: '0 -0.2em' }} onClick={() => setOpen(true)} onKeyDown={onKey}>{children}</span>
      {open && createPortal(
        <Modal title={say} onClose={() => setOpen(false)}>
          <p>{word.means}</p>
          <p><a href={href.rules('nexus')} onClick={() => { setOpen(false); showSection(see); }}>Read the rule</a></p>
        </Modal>,
        document.body,
      )}
    </>
  );
}
