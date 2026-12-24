import { useEffect, useRef, useState } from 'react';
import { useStore } from '../model/store';
import type { Force } from '../model/types';
import type { Requisition } from '../rules/data';
import { forceTotals } from '../rules/engine';
import { UMBRA_SHOP, type UmbraBuy } from '../rules/nexus';
import RefitForm, { REFIT_NAME, RefitRow } from './RefitShop';
import RequisitionForm, { RequisitionList } from './RequisitionShop';
import UmbraForm, { UmbraList } from './UmbraShop';
import { Modal, umbraShards } from './ui';

type Pick = { req: Requisition } | { umbra: UmbraBuy } | 'refit' | null;
const keyOf = (p: Pick) => (!p ? null : p === 'refit' ? p : 'req' in p ? p.req.name : p.umbra);

/** The one place to spend: Requisition Points and Umbra Shards. Picking an item shows its form in the same window. */
export default function SpendShop({ force, onClose }: { force: Force; onClose: () => void }) {
  const { state } = useStore();
  const [sel, setSel] = useState<Pick>(null);
  const rp = forceTotals(force, state.settings).rp;
  const us = force.umbraShards;
  const shards = !!force.nexus || us > 0;
  const back = () => setSel(null);
  // One window throughout, so closing it hands focus back to the button that opened it. A form fills the footer itself.
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const picked = useRef<string | null>(null);
  // Going into an item or back removes the button that had focus: put it on the window, or on the row just left.
  useEffect(() => {
    const key = keyOf(sel);
    const from = picked.current;
    picked.current = key;
    if (key === from) return;
    const to = key ? body.current?.closest<HTMLElement>('.modal') : body.current?.querySelector<HTMLElement>(`[data-buy="${from}"]`);
    to?.focus();
  }, [sel]);
  const title = !sel ? 'Spend' : sel === 'refit' ? REFIT_NAME : 'req' in sel ? sel.req.name : UMBRA_SHOP.find((x) => x.key === sel.umbra)!.name;
  return (
    <Modal title={title} onClose={onClose} onEscape={sel ? back : undefined} wide={shards && !sel}
      footer={sel ? <div ref={setFoot} style={{ display: 'contents' }} /> : <button onClick={onClose}>Close</button>}>
      <div ref={body} style={{ display: 'contents' }}>
      {sel === 'refit' && <RefitForm force={force} onBack={back} foot={foot} />}
      {sel && sel !== 'refit' && 'req' in sel && <RequisitionForm force={force} req={sel.req} onBack={back} foot={foot} />}
      {sel && sel !== 'refit' && 'umbra' in sel && <UmbraForm force={force} buyKey={sel.umbra} onBack={back} foot={foot} />}
      {!sel && <>
      <p className="muted small" style={{ marginTop: 0 }}>You have {rp} Requisition Points (RP){shards ? ` and ${umbraShards(us)}` : ''}. Greyed items cost more than you have.</p>
      <div className={shards ? 'cols-2' : undefined}>
        <section>
          <h3>Requisition</h3>
          <RequisitionList force={force} onPick={(req) => setSel({ req })} />
        </section>
        {shards && (
          <section>
            <h3>Umbra Shards</h3>
            <UmbraList force={force} onPick={(umbra) => setSel({ umbra })} />
            {force.nexus && <RefitRow force={force} onPick={() => setSel('refit')} />}
          </section>
        )}
      </div>
      </>}
      </div>
    </Modal>
  );
}
