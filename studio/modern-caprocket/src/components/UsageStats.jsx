import React, { useEffect, useState } from 'react';
import { BarChart3, ExternalLink, X } from 'lucide-react';

// Anonymous usage statistics (opt-in). The main process (electron/telemetry.cjs) does the sending.
const PRIVACY_URL = 'https://caprocket.site/privacy';
const WHAT = 'Only a random installation ID, the app version and whether it is an install, a daily launch or an uninstall. Never your files, projects, name or what you do in the app.';

// Asked once, the first time. Closing it counts as "No thanks".
export function StatsPrompt() {
  const [ask, setAsk] = useState(false);
  useEffect(() => {
    window.api.telemetryStatus?.().then((s) => setAsk(s.consent === null)).catch(() => {});
  }, []);
  if (!ask) return null;
  const answer = (on) => {
    setAsk(false);
    window.api.telemetrySetConsent(on);
  };
  return (
    <div className="stats-note" role="dialog" aria-labelledby="stats-note-title">
      <BarChart3 size={18} />
      <div className="stats-note-body">
        <b id="stats-note-title">Help count CapRocket users?</b>
        <span>Share anonymous usage statistics so the maintainer knows how many people use the app. {WHAT} You can change this in Settings.</span>
        <div className="stats-note-actions">
          <button className="btn btn-sm btn-primary" onClick={() => answer(true)}>Share anonymous stats</button>
          <button className="btn btn-sm" onClick={() => answer(false)}>No thanks</button>
          <button className="btn btn-sm btn-ghost link-btn" onClick={() => window.api.openHelp(PRIVACY_URL)}><ExternalLink size={13} /> Privacy policy</button>
        </div>
      </div>
      <button className="icon-btn" aria-label="Close (no statistics)" onClick={() => answer(false)}><X size={15} /></button>
    </div>
  );
}

// Settings section with the on/off switch.
export function StatsSettings() {
  const [on, setOn] = useState(null);
  useEffect(() => {
    window.api.telemetryStatus?.().then((s) => setOn(s.consent === true)).catch(() => {});
  }, []);
  if (on === null) return null;
  const toggle = async (value) => setOn((await window.api.telemetrySetConsent(value)).consent === true);
  return (
    <section className="settings-section">
      <div className="settings-title"><BarChart3 size={16} /> Anonymous usage statistics</div>
      <p className="muted">When on, CapRocket tells caprocket.site once when it is installed and at most once a day when it is used, so installations and active users can be counted. {WHAT}</p>
      <label className="stats-switch">
        <input type="checkbox" checked={on} onChange={(e) => toggle(e.target.checked)} />
        <span>{on ? 'On: sharing anonymous statistics' : 'Off: nothing is sent'}</span>
      </label>
      <button className="btn btn-ghost btn-sm link-btn" type="button" onClick={() => window.api.openHelp(PRIVACY_URL)}>
        <ExternalLink size={13} /> What is collected (privacy policy)
      </button>
    </section>
  );
}
