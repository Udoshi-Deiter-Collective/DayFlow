import { type JSX, useEffect, useState } from 'react';
import { authApi, type PrivacyManifestResponse } from '../api/authApi';
import { Dialog } from '../ui/Dialog';

export interface PrivacyManifestDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
}

export function PrivacyManifestDialog({ open, onClose }: PrivacyManifestDialogProps): JSX.Element {
  const [manifest, setManifest] = useState<PrivacyManifestResponse | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    setLoading(true);

    void authApi
      .getPrivacyManifest(controller.signal)
      .then((data) => {
        if (active) setManifest(data);
      })
      .catch(() => {
        if (active) setManifest(null);
      })
      .finally(() => {
        clearTimeout(timer);
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="What DayFlow collects"
      description="DF-142 live privacy manifest"
    >
      {loading ? (
        <p className="df-auth-copy">Loading privacy manifest…</p>
      ) : manifest ? (
        <div className="df-auth-stack">
          <p className="df-auth-copy">{manifest.localFirstGuarantee}</p>
          {manifest.storedWhenSignedIn && manifest.storedWhenSignedIn.length > 0 ? (
            <>
              <h3 className="df-auth-subhead">Stored when signed in</h3>
              <div className="df-auth-manifest-list">
                {manifest.storedWhenSignedIn.map((row) => (
                  <div key={row.category} className="df-auth-manifest-card">
                    <strong>{row.category}</strong>
                    <p>{row.what}</p>
                    <p className="df-auth-muted">
                      <em>Why:</em> {row.why}
                    </p>
                  </div>
                ))}
              </div>
            </>
          ) : null}
          {manifest.neverStored && manifest.neverStored.length > 0 ? (
            <>
              <h3 className="df-auth-subhead">Never stored on this server</h3>
              <ul className="df-auth-list">
                {manifest.neverStored.map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </>
          ) : null}
        </div>
      ) : (
        <div className="df-auth-stack">
          <p className="df-auth-copy">
            You are currently using DayFlow locally in this browser. Zero telemetry, zero analytics,
            and zero personal data leave your device.
          </p>
          <ul className="df-auth-list">
            <li>
              Watches, interests, tuning mode, bookmarks, and city choice stay in browser storage.
            </li>
            <li>
              When you connect to a DayFlow relay later, only your account identity, approved
              devices, and board settings are synced—never your personal signal history.
            </li>
          </ul>
        </div>
      )}
      <div className="df-auth-dialog-foot">
        <button type="button" className="df-auth-btn df-auth-btn--primary" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  );
}
