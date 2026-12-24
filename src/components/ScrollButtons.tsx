import { useEffect, useState } from 'react';
import { ChevronUp, ChevronDown } from 'lucide-react';

// One floating button on long pages: down to the end while at the top, back to
// the top after scrolling. A single small button covers less of the page than two.
export function ScrollButtons() {
  const [mode, setMode] = useState<'hidden' | 'down' | 'up'>('hidden');

  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const check = () => {
      const longPage = document.documentElement.scrollHeight > window.innerHeight * 1.5;
      setMode(!longPage ? 'hidden' : window.scrollY > 300 ? 'up' : 'down');
    };
    const debouncedCheck = () => {
      if (t) clearTimeout(t);
      t = setTimeout(check, 150);
    };
    check();
    window.addEventListener('scroll', debouncedCheck, { passive: true });
    window.addEventListener('resize', debouncedCheck);
    const obs = new MutationObserver(debouncedCheck);
    obs.observe(document.body, { childList: true, subtree: true });
    return () => {
      if (t) clearTimeout(t);
      window.removeEventListener('scroll', debouncedCheck);
      window.removeEventListener('resize', debouncedCheck);
      obs.disconnect();
    };
  }, []);

  if (mode === 'hidden') return null;

  const up = mode === 'up';
  const label = up ? 'Back to top' : 'Go to the end of the page';
  return (
    <button
      type="button"
      onClick={() => window.scrollTo({ top: up ? 0 : document.documentElement.scrollHeight, behavior: 'smooth' })}
      data-testid="scroll-btn"
      title={label}
      aria-label={label}
      className="fixed right-5 bottom-20 z-30 h-10 w-10 rounded-full bg-white border border-slate-300 text-slate-600 hover:text-primary-700 hover:border-primary-600 shadow-md flex items-center justify-center cursor-pointer transition-colors print:hidden"
    >
      {up ? <ChevronUp className="h-5 w-5" /> : <ChevronDown className="h-5 w-5" />}
    </button>
  );
}
