import { Check, Copy, Mail, Share2 } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { WhatsAppIcon } from './WhatsAppIcon';

const actionClass = 'inline-flex items-center justify-center rounded-lg border border-emerald-300 bg-white text-emerald-950 hover:bg-emerald-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-700';
const iconActionClass = `${actionClass} h-11 w-11 shrink-0`;
const shareOptionClass = `${actionClass} min-h-10 px-3 text-sm font-semibold`;

export function BookingReferenceCard({ reference }: { reference: string }) {
  const referenceText = useRef<HTMLElement>(null);
  const shareOptionsId = useId();
  const [notice, setNotice] = useState('');
  const [shareOptionsOpen, setShareOptionsOpen] = useState(false);
  const copied = notice === 'Reference copied.';
  const CopyIcon = copied ? Check : Copy;
  const shareTitle = 'KGR Travels booking reference';
  const shareText = `${shareTitle}: ${reference}`;
  const message = encodeURIComponent(shareText);

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(reference);
      setNotice('Reference copied.');
    } catch {
      const selection = window.getSelection();
      if (!selection || !referenceText.current) {
        setNotice('Select the reference number to copy it.');
        return;
      }
      const range = document.createRange();
      range.selectNodeContents(referenceText.current);
      selection.removeAllRanges();
      selection.addRange(range);
      setNotice('Reference selected. Use your device’s Copy command.');
    }
  }

  async function shareWithDevice() {
    try {
      await navigator.share({ title: shareTitle, text: shareText });
    } catch (error) {
      if (!(error instanceof Error) || error.name !== 'AbortError') {
        setNotice('Choose WhatsApp or email to share the reference.');
      }
    }
  }

  return (
    <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0">
          Booking reference
          <strong ref={referenceText} className="block break-all font-mono select-all">{reference}</strong>
        </p>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={copyReference} aria-label="Copy reference" title={copied ? 'Reference copied' : 'Copy reference'} className={iconActionClass}>
            <CopyIcon className="h-5 w-5" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => setShareOptionsOpen((open) => !open)} aria-label="Share reference" title="Share reference" aria-expanded={shareOptionsOpen} aria-controls={shareOptionsId} className={iconActionClass}>
            <Share2 className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
      <div id={shareOptionsId} role="group" aria-label="Share booking reference" hidden={!shareOptionsOpen}>
        <div className="mt-3 flex flex-wrap gap-2 border-t border-emerald-200 pt-3">
          <a href={`https://wa.me/?text=${message}`} target="_blank" rel="noopener noreferrer" aria-label="Share via WhatsApp" title="WhatsApp" className={iconActionClass}>
            <WhatsAppIcon />
          </a>
          <a href={`mailto:?subject=${encodeURIComponent(shareTitle)}&body=${message}`} aria-label="Share via email" title="Email" className={iconActionClass}>
            <Mail className="h-5 w-5" aria-hidden="true" />
          </a>
          {typeof navigator.share === 'function' && (
            <button type="button" onClick={shareWithDevice} className={shareOptionClass}>More apps</button>
          )}
        </div>
      </div>
      <p role="status" className={notice && !copied ? 'mt-2 text-xs font-medium text-emerald-900' : 'sr-only'}>{notice}</p>
    </div>
  );
}
