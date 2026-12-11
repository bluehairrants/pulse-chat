import { useEffect, useMemo, useRef, useState } from 'react';

export function Avatar({ name, size = '' }) {
  const initials = useMemo(() => {
    const clean = String(name || '?').trim();
    const parts = clean.split(/[\s_@.-]+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }, [name]);
  return <span className={`avatar ${size}`}>{initials}</span>;
}

export function relativeTime(value) {
  if (!value) return '';
  const date = new Date(value);
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60) return 'now';
  if (diff < 3600) return `${Math.floor(diff / 60)}m`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`;
  if (diff < 604800) return `${Math.floor(diff / 86400)}d`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function clockTime(value) {
  if (!value) return '';
  return new Date(value).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
}

export function bytesLabel(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function Modal({ title, children, onClose, footer }) {
  useEffect(() => {
    const onKey = (event) => {
      if (event.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={title}>
      <div className="modal">
        <h2>{title}</h2>
        {children}
        {footer && <div className="row">{footer}</div>}
      </div>
    </div>
  );
}

/** File picker that converts the selection to a data URL for the JSON API. */
export function useFilePicker() {
  const inputRef = useRef(null);
  const [pending, setPending] = useState(false);

  function pick() {
    return new Promise((resolve) => {
      const input = inputRef.current;
      if (!input) return resolve(null);
      input.value = '';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) return resolve(null);
        setPending(true);
        try {
          const dataUrl = await new Promise((res, rej) => {
            const reader = new FileReader();
            reader.onloadend = () => res(reader.result);
            reader.onerror = rej;
            reader.readAsDataURL(file);
          });
          resolve({ dataUrl, name: file.name, type: file.type, size: file.size });
        } finally {
          setPending(false);
        }
      };
      input.click();
    });
  }

  const element = (
    <input
      ref={inputRef}
      type="file"
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
    />
  );

  return { pick, pending, element };
}
