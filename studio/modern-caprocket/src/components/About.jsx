import React, { useEffect, useState } from 'react';
import { CheckCircle2, Coffee, Download, ExternalLink, CodeXml as Github, Globe, Loader2, RefreshCw, Rocket, WifiOff, X } from 'lucide-react';
import { KOFI_URL } from './TopBar.jsx';

// About CapRocket: the version, "Check for updates" and the project's links. The check itself is in the main
// process (electron/updates.cjs): it asks caprocket.site for the current release and compares versions.
const SITE_URL = 'https://caprocket.site';
const GITHUB_URL = 'https://github.com/medhachim/CapRocket';

// "2026-10-26" → "26 Oct 2026" (empty stays empty).
const day = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

function UpdateStatus({ update, checking }) {
  if (checking) return <p className="about-status"><Loader2 size={15} className="spin" /> Checking caprocket.site…</p>;
  if (!update || update.skipped) return null;
  if (update.error) return <p className="about-status error"><WifiOff size={15} /> {update.error}</p>;
  if (!update.newer) return <p className="about-status ok"><CheckCircle2 size={15} /> You have the latest version.</p>;
  const meta = [day(update.releaseDate), update.size].filter(Boolean).join(' · ');
  return (
    <div className="about-update">
      <b>CapRocket {update.latest} is available</b>
      {meta && <span className="muted">{meta}</span>}
      <div className="modal-actions">
        <button className="btn btn-primary btn-sm" onClick={() => window.api.openHelp(update.downloadUrl)}><Download size={14} /> Download {update.latest}</button>
        {update.notesUrl && <button className="btn btn-sm" onClick={() => window.api.openHelp(update.notesUrl)}><ExternalLink size={13} /> What's new</button>}
      </div>
    </div>
  );
}

export function AboutDialog({ update, onUpdate, onClose }) {
  const [version, setVersion] = useState('');
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    window.api.appVersion?.().then(setVersion).catch(() => {});
    const esc = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  const check = async () => {
    setChecking(true);
    const r = await window.api.updatesCheck(false).catch(() => ({ error: 'The check failed.' }));
    setChecking(false);
    onUpdate(r);
  };
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="about-title" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal about">
        <button className="icon-btn about-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
        <img src="./logo.png" alt="" className="about-logo" draggable={false} />
        <h3 id="about-title">Cap<b>Rocket</b></h3>
        <p className="about-version">Version {version || update?.current || '…'}</p>
        <p className="muted">Free video editor. No watermark, no account; your videos stay on your PC.</p>
        <button className="btn" onClick={check} disabled={checking}><RefreshCw size={14} className={checking ? 'spin' : ''} /> Check for updates</button>
        <UpdateStatus update={update} checking={checking} />
        <div className="about-links">
          <button className="btn btn-ghost btn-sm" onClick={() => window.api.openHelp(SITE_URL)}><Globe size={14} /> caprocket.site</button>
          <button className="btn btn-ghost btn-sm" onClick={() => window.api.openHelp(GITHUB_URL)}><Github size={14} /> GitHub</button>
          <button className="btn btn-ghost btn-sm" onClick={() => window.api.openHelp(KOFI_URL)}><Coffee size={14} /> Ko-fi</button>
        </div>
        <p className="muted small">Made with <i className="heart">♥</i> by MedHachim · open source (see the GitHub page for licenses)</p>
      </div>
    </div>
  );
}

// Shown once at startup when caprocket.site has a newer version. "Later" hides it until the next start.
export function UpdateNotice({ update, onDismiss, onAbout }) {
  if (!update?.newer) return null;
  return (
    <div className="stats-note update-note" role="dialog" aria-labelledby="update-note-title">
      <Rocket size={18} />
      <div className="stats-note-body">
        <b id="update-note-title">CapRocket {update.latest} is available</b>
        <span>You have version {update.current}. Download the new installer from caprocket.site and run it: your projects and settings stay.</span>
        <div className="stats-note-actions">
          <button className="btn btn-sm btn-primary" onClick={() => { window.api.openHelp(update.downloadUrl); onDismiss(); }}><Download size={13} /> Download</button>
          {update.notesUrl && <button className="btn btn-sm" onClick={() => window.api.openHelp(update.notesUrl)}>What's new</button>}
          <button className="btn btn-sm btn-ghost" onClick={onDismiss}>Later</button>
        </div>
      </div>
      <button className="icon-btn" aria-label="Close" onClick={onDismiss}><X size={15} /></button>
    </div>
  );
}

// Checks once at startup (a few seconds in, so it never slows the start).
export function useUpdateCheck() {
  const [update, setUpdate] = useState(null);
  useEffect(() => {
    const t = setTimeout(() => window.api.updatesCheck?.(true).then(setUpdate).catch(() => {}), 4000);
    return () => clearTimeout(t);
  }, []);
  return [update, setUpdate];
}
