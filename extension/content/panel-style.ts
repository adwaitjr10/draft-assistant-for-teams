// Styles for the in-page panel. Follows the system's light or dark setting.
export const panelStyle = `
  :host { all: initial; }
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  .panel {
    --brand: #4f46e5; --brand-strong: #4338ca; --brand-soft: #eef0ff; --link: #4f46e5;
    --surface: #ffffff; --surface-soft: #f6f7fb; --text: #1f2130; --muted: #646880; --border: #e3e5ef; --danger: #c4314b;
    position: fixed; top: 64px; right: 16px; z-index: 2147483647; width: 340px; max-height: calc(100vh - 16px);
    display: flex; flex-direction: column; overflow: hidden;
    font: 13px/1.45 "Segoe UI", system-ui, sans-serif; color: var(--text); background: var(--surface);
    border: 1px solid var(--border); border-radius: 14px; box-shadow: 0 12px 32px rgba(31,33,48,.2); }
  @media (prefers-color-scheme: dark) {
    .panel { --brand-soft: #2c2b4a; --link: #a5a0ff; --surface: #1f1f2b; --surface-soft: #292938; --text: #ecedf6;
      --muted: #a4a7bd; --border: #3a3b4e; --danger: #ff8b9d; box-shadow: 0 12px 32px rgba(0,0,0,.5); }
  }
  .header { display: flex; align-items: center; gap: 10px; padding: 10px 12px; flex: none;
    background: linear-gradient(120deg, #6d5df0, #3f37c9); color: #fff; cursor: grab; user-select: none; touch-action: none; }
  .panel.dragging .header { cursor: grabbing; }
  .mark { position: relative; flex: none; width: 30px; height: 30px; }
  .logo { display: block; width: 100%; height: 100%; border-radius: 8px; box-shadow: 0 0 0 1px rgba(255,255,255,.35); }
  .dot { position: absolute; right: -3px; bottom: -3px; width: 11px; height: 11px; border-radius: 50%;
    border: 2px solid #fff; background: #9aa0b5; }
  .panel[data-state="ready"] .dot { background: #22b573; }
  .panel[data-state="error"] .dot { background: #e5484d; }
  .panel[data-state="checking"] .dot { background: #f5a623; }
  .title { display: flex; flex: 1; flex-direction: column; min-width: 0; pointer-events: none; }
  .name { font-weight: 600; font-size: 14px; letter-spacing: .1px; }
  .chat-line { font-size: 11px; opacity: .88; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .icon { width: 26px; height: 26px; flex: none; background: rgba(255,255,255,.14); border: 0; border-radius: 8px;
    color: #fff; font-size: 16px; line-height: 1; cursor: pointer; padding: 0; }
  .icon:hover { background: rgba(255,255,255,.26); }

  .panel.collapsed { width: 48px; height: 48px; border-radius: 16px; border: 0; overflow: visible; background: transparent; }
  .panel.collapsed .header { position: relative; width: 48px; height: 48px; padding: 0; border-radius: 16px; background: none; }
  .panel.collapsed .mark { width: 48px; height: 48px; }
  .panel.collapsed .logo { border-radius: 14px; box-shadow: none; }
  .panel.collapsed .title, .panel.collapsed .body { display: none; }
  .panel.collapsed .icon { position: absolute; inset: 0; width: 100%; height: 100%; border-radius: 14px;
    background: transparent; color: transparent; cursor: inherit; }

  .body { display: flex; flex-direction: column; gap: 10px; padding: 14px; overflow-y: auto; }
  .row { display: flex; gap: 8px; }
  .row > * { flex: 1; }
  .row > input { flex: 2; }
  button.primary, button.secondary { font: inherit; font-weight: 600; padding: 8px 12px; border-radius: 9px; cursor: pointer; }
  button.primary { background: var(--brand); border: 1px solid var(--brand); color: #fff; }
  button.primary:hover { background: var(--brand-strong); }
  button.secondary { background: var(--surface); border: 1px solid var(--border); color: var(--text); }
  button.secondary:hover { background: var(--brand-soft); border-color: var(--brand); }
  button:disabled { opacity: .6; cursor: default; }
  button:focus-visible { outline: 2px solid var(--brand); outline-offset: 2px; }
  .panel.dropping { outline: 2px dashed var(--brand); outline-offset: -4px; }
  .attachments { display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
  .attach { position: relative; align-self: flex-start; color: var(--link); cursor: pointer; border-radius: 4px; }
  .attach:hover { text-decoration: underline; }
  .attach:focus-within { outline: 2px solid var(--brand); outline-offset: 2px; }
  .attach input { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }
  .chips { display: flex; flex-direction: column; gap: 4px; margin: 0; padding: 0; list-style: none; }
  .chips li { display: flex; align-items: center; gap: 6px; padding: 4px 8px; background: var(--brand-soft); border-radius: 8px; }
  .chips span { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chips button { flex: none; padding: 0 4px; border: 0; background: none; color: var(--muted); font: inherit; font-size: 15px; line-height: 1; cursor: pointer; }
  .setup .hint { margin: 0 0 10px; color: var(--muted); }
  .setup button { width: 100%; }
  .draft { display: flex; flex-direction: column; gap: 8px; }
  .preview, .instruction { font: inherit; color: var(--text); background: var(--surface-soft); border: 1px solid var(--border); border-radius: 9px; }
  .preview { width: 100%; padding: 10px; resize: vertical; min-height: 96px; max-height: 280px; }
  .instruction { padding: 7px 10px; min-width: 0; }
  .preview:focus, .instruction:focus { outline: 2px solid var(--brand); outline-offset: -1px; }
  .meta { font-size: 11px; color: var(--muted); }
  .note { white-space: pre-line; margin: 6px 0; padding: 6px 8px; border-radius: 8px; background: #fff4ce; color: #5c4700; font-size: 12px; }
  .sources { margin: 0; padding: 8px 10px 8px 24px; background: var(--surface-soft); border-radius: 9px;
    font: 11px ui-monospace, Menlo, monospace; max-height: 96px; overflow: auto; overflow-wrap: anywhere; }
  .status { font-size: 12px; color: var(--muted); white-space: pre-wrap; overflow-wrap: anywhere; }
  .status:empty { display: none; }
  .status.error { color: var(--danger); }
  .automation { display: flex; flex-direction: column; gap: 8px; padding: 8px 10px; border-radius: 9px; background: var(--brand-soft); font-size: 12px; }
  .automation-line { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; }
  .automation-line button { flex: none; font-weight: 600; }
  .countdown { font-size: 13px; font-weight: 600; }
  .links { display: flex; gap: 14px; font-size: 12px; border-top: 1px solid var(--border); padding-top: 10px; }
  button.link { background: none; border: 0; padding: 0; color: var(--link); cursor: pointer; font: inherit; }
  button.link:hover { text-decoration: underline; }
`;
