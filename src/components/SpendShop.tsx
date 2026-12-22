import { useState } from 'react';
import { useStore } from '../model/store';
import type { Force } from '../model/types';
import type { Requisition } from '../rules/data';
import { forceTotals } from '../rules/engine';
import type { UmbraBuy } from '../rules/nexus';
import RequisitionForm, { RequisitionList } from './RequisitionShop';
import UmbraForm, { UmbraList } from './UmbraShop';
import { Modal, umbraShards } from './ui';

type Pick = { req: Requisition } | { umbra: UmbraBuy } | null;

/** The one place to spend: Requisition Points and Umbra Shards. Picking an item opens its own form. */
export default function SpendShop({ force, onClose }: { force: Force; onClose: () => void }) {
  const { state } = useStore();
  const [sel, setSel] = useState<Pick>(null);
  const rp = forceTotals(force, state.settings).rp;
  const us = force.umbraShards;
  const shards = !!force.nexus || us > 0;
  const back = () => setSel(null);
  if (sel && 'req' in sel) return <RequisitionForm force={force} req={sel.req} onBack={back} onClose={onClose} />;
  if (sel) return <UmbraForm force={force} buyKey={sel.umbra} onBack={back} onClose={onClose} />;
  return (
    <Modal title="Spend" onClose={onClose} wide={shards} footer={<button onClick={onClose}>Close</button>}>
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
          </section>
        )}
      </div>
    </Modal>
  );
}
