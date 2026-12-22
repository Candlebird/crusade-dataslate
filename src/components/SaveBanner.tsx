import { useState } from 'react';
import { useStore } from '../model/store';
import { localDate } from '../model/date';
import { damagedDone, useSaveHealth } from '../model/saveHealth';
import { downloadText, exportBackup } from '../model/io';
import { toast } from './ui';

/** Says when changes are not being saved on this device, and stays until they are. */
export default function SaveBanner() {
  const { current, save } = useStore();
  const { saving, damaged } = useSaveHealth();
  const [downloaded, setDownloaded] = useState(false);

  if (damaged) {
    const lost = damaged.lost.length > 1 ? `${damaged.lost.slice(0, -1).join(', ')} and ${damaged.lost[damaged.lost.length - 1]}` : damaged.lost[0];
    const close = () => {
      damagedDone();
      save();
    };
    return (
      <div className="save-banner" role="alert">
        <p className="grow">
          <b>Part of your save could not be read:</b> {lost}. Everything else is here.{' '}
          {damaged.kept || downloaded ? 'The unread save is kept, so it may still be repaired.' : 'New changes are not saved until you download the unread save.'}
        </p>
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              downloadText(`crusade-unread-save-${localDate()}.json`, damaged.raw);
              setDownloaded(true);
              if (!damaged.kept) close();
            }}
          >
            Download the unread save
          </button>
          {damaged.kept && <button onClick={close}>Close</button>}
        </div>
      </div>
    );
  }
  if (saving === 'ok') return null;
  return (
    <div className="save-banner" role="alert">
      <p className="grow">
        {saving === 'full' ? (
          <><b>Your changes are not being saved.</b> This browser's storage for the site is full. Export a backup before you close the page, then make room by removing pictures or old battles.</>
        ) : (
          <><b>Your changes are not being saved.</b> This browser isn't letting the site save. Open the site in your normal browser window, not a private one or one inside another app.</>
        )}
      </p>
      <div className="row">
        <button className="primary" onClick={() => exportBackup(current())}>Export backup</button>
        <button onClick={() => (save() ? toast('Saved.') : toast('Still not saved.', 'error'))}>Try again</button>
      </div>
    </div>
  );
}
