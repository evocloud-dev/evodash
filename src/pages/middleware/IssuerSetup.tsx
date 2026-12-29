/** Making an issuer of the cluster's own, where there is none to sign certificates. */
import React from 'react';
import { mayInstall } from '../../k8s/cloudSetup';
import { Issuer, setUpOwnIssuer } from '../../middleware/certificates';
import { EvoCloudPalette } from '../../palette';
import { Code, Loading } from '../../ui/chrome';
import { explain, MainButton, Note } from '../selfCheckout/parts';

export function IssuerSetup({
  C,
  namespace,
  made,
  onStarted,
}: {
  C: EvoCloudPalette;
  /** Where cert-manager runs. */
  namespace: string;
  /** The one made here, while it cannot sign yet. */
  made?: Issuer;
  onStarted: () => Promise<void>;
}) {
  const [isAdmin, setIsAdmin] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  React.useEffect(() => {
    let cancelled = false;
    mayInstall()
      .catch(() => false)
      .then(yes => !cancelled && setIsAdmin(yes));
    return () => {
      cancelled = true;
    };
  }, []);

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      await setUpOwnIssuer(namespace);
      await onStarted();
    } catch (err) {
      setError(explain(err));
    }
    setBusy(false);
  };
  const text: React.CSSProperties = { margin: 0, color: C.textMuted };

  return (
    <div style={{ display: 'grid', gap: '16px', fontSize: '13px', lineHeight: 1.6 }}>
      <p style={text}>
        Every certificate is signed by an <strong style={{ color: C.text }}>issuer</strong>, and
        this cluster has none yet. The button makes one that belongs to this cluster. This is done
        once.
      </p>
      <Note C={C}>
        Good for trying things out and for apps of your own. Browsers show a warning until a
        computer is set up to trust this cluster, so it is not for a public website.
      </Note>
      <p style={text}>
        A full EvoCloud setup brings its own, <Code>evoidp-issuer</Code>. If this cluster should
        have that one, ask whoever set it up instead.
      </p>
      {error && (
        <Note C={C} bad>
          {error}
        </Note>
      )}
      {made ? (
        <Loading C={C}>
          Getting it ready. This takes a few seconds.
          {made.message && ` cert-manager says: ${made.message}`}
        </Loading>
      ) : isAdmin === false ? (
        <Note C={C}>Only an admin of this cluster can do this. Send them this page.</Note>
      ) : (
        <div>
          <MainButton C={C} busy={busy} disabled={isAdmin === null} onClick={go}>
            {busy ? 'Making it' : 'Make an issuer for this cluster'}
          </MainButton>
        </div>
      )}
    </div>
  );
}
