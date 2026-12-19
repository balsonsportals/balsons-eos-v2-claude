import React, { useRef } from 'react';
import { digitsOnly } from './lib/pin.js';
// Six boxes, one digit each. The PIN is masked and never stored by the page beyond this field.
export default function PinBoxes({ value, onChange, label, autoFocus, onEnter, id }) {
  const refs = useRef([]);
  const v = digitsOnly(value);
  function set(i, ch) {
    const d = digitsOnly(ch);
    if (!d) return;
    const next = (v.slice(0, i) + d + v.slice(i + 1)).slice(0, 6);
    onChange(digitsOnly(next));
    const to = Math.min(i + d.length, 5);
    if (refs.current[to]) refs.current[to].focus();
  }
  function key(i, e) {
    if (e.key === 'Backspace') { e.preventDefault(); onChange(v.slice(0, Math.max(0, v[i] ? i : i - 1))); if (!v[i] && i > 0) refs.current[i - 1].focus(); }
    else if (e.key === 'Enter' && onEnter) onEnter();
    else if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1].focus();
    else if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1].focus();
  }
  function paste(e) { e.preventDefault(); onChange(digitsOnly(e.clipboardData.getData('text'))); refs.current[Math.min(digitsOnly(e.clipboardData.getData('text')).length, 5)].focus(); }
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="pin-row" role="group" aria-label={label}>
        {[0, 1, 2, 3, 4, 5].map(i => (
          <input key={i} id={i === 0 ? id : undefined} ref={el => (refs.current[i] = el)} className={'pin-box' + (v[i] ? ' filled' : '')}
            type="password" inputMode="numeric" autoComplete="off" maxLength={1} value={v[i] || ''} autoFocus={autoFocus && i === 0}
            onChange={e => set(i, e.target.value)} onKeyDown={e => key(i, e)} onPaste={paste} onFocus={e => e.target.select()} aria-label={label + ' digit ' + (i + 1)} />
        ))}
      </div>
    </div>
  );
}
